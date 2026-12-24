// SPDX-License-Identifier: LGPL-2.1-or-later
// TinyBERT dense projections only. One worker owns the device and runs one
// projection at a time. The caller can restart inference on CPU on any error.
const maxTokens = 7 * 96;
const channels = [128, 384, 512];
const maxBytes = maxTokens * 512 * Float32Array.BYTES_PER_ELEMENT;

// Each workgroup computes eight tokens by sixteen output channels. Load 64
// adjacent input channels per tile, sharing them across all sixteen outputs.
// All supported channel counts are multiples of 64. Only tokens need padding.
const shader = `
@group(0) @binding(0) var<storage,read> xs: array<vec4<f32>>;
@group(0) @binding(1) var<storage,read> weights: array<vec4<f32>>;
@group(0) @binding(2) var<storage,read> bias: array<f32>;
@group(0) @binding(3) var<storage,read_write> ys: array<f32>;
var<workgroup> xTile: array<vec4<f32>,128>;
var<workgroup> wTile: array<vec4<f32>,256>;

@compute @workgroup_size(16,8)
fn dense(@builtin(global_invocation_id) id: vec3<u32>,
         @builtin(local_invocation_id) lane: vec3<u32>,
         @builtin(workgroup_id) group: vec3<u32>) {
    let cols = arrayLength(&bias);
    let stride = arrayLength(&weights) / cols;
    let rows = arrayLength(&xs) / stride;
    let slot = lane.y * 16u + lane.x;
    let channel = group.x * 16u + lane.y;
    var sums = vec4<f32>(0.0);
    for (var k = 0u; k < stride; k += 16u) {
        if (id.y < rows) {
            xTile[slot] = xs[id.y * stride + k + lane.x];
        }
        wTile[slot] = weights[channel * stride + k + lane.x];
        wTile[slot + 128u] = weights[(channel + 8u) * stride + k + lane.x];
        workgroupBarrier();
        for (var j = 0u; j < 16u; j++) {
            sums += xTile[lane.y * 16u + j] * wTile[lane.x * 16u + j];
        }
        workgroupBarrier();
    }
    if (id.y < rows) {
        ys[id.y * cols + id.x] = dot(sums, vec4<f32>(1.0)) + bias[id.x];
    }
}`;

export async function createAccelerator() {
    const adapter = await globalThis.navigator?.gpu?.requestAdapter();
    if (!adapter) throw Error('WebGPU unavailable.');
    const device = await adapter.requestDevice();
    const layers = new Map();
    let closed = false, busy = false;
    function destroy() {
        if (closed) return;
        closed = true;
        layers.clear();
        device.destroy();
    }
    device.lost.then(destroy);
    device.addEventListener('uncapturederror', destroy);

    try {
        const module = device.createShaderModule({code: shader});
        const pipeline = await device.createComputePipelineAsync({
            layout: 'auto', compute: {module, entryPoint: 'dense'}
        });
        const layout = pipeline.getBindGroupLayout(0);
        const u = GPUBufferUsage;
        const storage = size => device.createBuffer({size, usage: u.STORAGE | u.COPY_DST});
        const x = storage(maxBytes);
        const y = device.createBuffer({size: maxBytes, usage: u.STORAGE | u.COPY_SRC});
        const read = device.createBuffer({size: maxBytes, usage: u.MAP_READ | u.COPY_DST});

        // Four immutable weight/bias pairs per encoder layer. Bound the cache
        // even if the caller replaces a model or runs a separate parity probe.
        function parameters(weights, bias) {
            const cached = layers.get(weights);
            if (cached && cached.bias === bias) return cached;
            if (cached || layers.size === 8) {
                const key = cached ? weights : layers.keys().next().value;
                const old = layers.get(key);
                old.w.destroy();
                old.b.destroy();
                layers.delete(key);
            }
            const w = storage(weights.byteLength), b = storage(bias.byteLength);
            device.queue.writeBuffer(w, 0, weights);
            device.queue.writeBuffer(b, 0, bias);
            const layer = {w, b, bias};
            layers.set(weights, layer);
            return layer;
        }

        async function dense(input, weights, bias) {
            if (closed || busy) throw Error('WebGPU accelerator unavailable.');
            if (![input, weights, bias].every(a => a instanceof Float32Array)) {
                throw TypeError('Expected float32 projection data.');
            }
            const cols = bias.length, width = weights.length / cols, rows = input.length / width;
            if (!channels.includes(cols) || !channels.includes(width) ||
                !Number.isInteger(rows) || rows < 1 || rows > maxTokens) {
                throw RangeError('Unexpected projection dimensions.');
            }
            busy = true;
            try {
                const size = rows * cols * Float32Array.BYTES_PER_ELEMENT;
                const {w, b} = parameters(weights, bias);
                device.queue.writeBuffer(x, 0, input);
                const group = device.createBindGroup({layout, entries: [
                    {binding: 0, resource: {buffer: x, size: input.byteLength}},
                    {binding: 1, resource: {buffer: w}},
                    {binding: 2, resource: {buffer: b}},
                    {binding: 3, resource: {buffer: y, size}}
                ]});
                const commands = device.createCommandEncoder();
                const pass = commands.beginComputePass();
                pass.setPipeline(pipeline);
                pass.setBindGroup(0, group);
                pass.dispatchWorkgroups(cols / 16, Math.ceil(rows / 8));
                pass.end();
                commands.copyBufferToBuffer(y, 0, read, 0, size);
                device.queue.submit([commands.finish()]);
                await read.mapAsync(GPUMapMode.READ, 0, size);
                if (closed) throw Error('WebGPU device lost.');
                const output = new Float32Array(read.getMappedRange(0, size)).slice();
                read.unmap();
                return output;
            } catch (error) {
                destroy();
                throw error;
            } finally {
                busy = false;
            }
        }
        dense.destroy = destroy;
        return dense;
    } catch (error) {
        destroy();
        throw error;
    }
}
