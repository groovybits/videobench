// SPDX-License-Identifier: LGPL-2.1-or-later
// Optional shape hints from synthetic training. Never used for scoring or loss attribution.
const labels=['localized','recurrent','distributed'];
// Packed float32 input: features [5], W1 [5×8], b1 [8], W2 [8×3], b2 [3].
const weights=[
    -0.127383471,0.955855131,0.74851644,0.973995447,0.594617724,1.54712129,-0.126831681,-0.534305394,
    1.28044677,5.15271902,-0.718170881,0.725263059,1.49945021,2.71576095,-1.30558121,0.189613208,
    -2.12983751,-4.56525564,-1.30847239,1.81338465,1.06724179,0.932475686,2.17804289,-0.121517889,
    -0.13977775,0.0688839778,0.42943424,-0.111196622,-0.927403629,-2.23008752,2.0317204,-0.0532361232,
    1.6785773,1.53611505,1.74595284,-1.1377306,-1.51047468,-1.26091146,0.961505949,-0.207505196,
    -0.419936717,0.191198006,0.635428965,1.11648738,-0.384049624,-0.791778088,1.34111083,0.100000001,
    2.62416697,-3.53534985,-0.528643489,
    2.41569853,-2.90746045,-1.11118221,
    1.34712589,-0.00774024427,-2.15133929,
    -1.81905746,1.86669016,2.0851965,
    -0.107263416,-1.76102269,3.03185105,
    -1.01476789,-3.25940418,1.40235317,
    -1.1074543,2.3180573,-0.800899625,
    -0.467107296,0.110467553,-0.800238729,
    -0.657629788,1.11744356,-0.508957922,
];

/* Embedded 1-page fallback. Rebuild this kernel with WASI SDK 27, base64 the output.
clang --target=wasm32 -Oz -x c - -nostdlib -Wl,--strip-all,--no-entry,--export=score,--initial-memory=65536,-z,stack-size=1024 -o -
void score(float *x) {
    float h[8];
    for(int i=0;i<8;i++) {
        float s=x[45+i];
        for(int k=0;k<5;k++)s+=x[k]*x[5+k*8+i];
        h[i]=s>0?s:0;
    }
    for(int j=0;j<3;j++) {
        float s=x[77+j];
        for(int i=0;i<8;i++)s+=h[i]*x[53+i*3+j];
        x[80+j]=s;
    }
}
*/
const kernel='AGFzbQEAAAABBQFgAX8AAwIBAAUDAQABBgcBfwFBgBALBxICBm1lbW9yeQIABXNjb3JlAAAKrAIBqQIDBX8BfQJ/I4CAgIAAQSBrIQEgAEEUaiECIABBtAFqIQNBACEEA0ACQCAEQQhHDQAgAEHUAWohAiAAQbQCaiEDQQAhBAJAA0AgBEEDRg0BIAMgBEECdCIFaioCACEGQQAhByACIQgDQAJAIAdBIEcNACAAIAVqQcACaiAGOAIAIAJBBGohAiAEQQFqIQQMAgsgASAHaioCACAIKgIAlCAGkiEGIAhBDGohCCAHQQRqIQcMAAsLCw8LIAMgBEECdCIFaioCACEGQQAhByACIQgDQAJAIAdBFEcNACABIAVqIAZDAAAAACAGQwAAAABeGzgCACACQQRqIQIgBEEBaiEEDAILIAAgB2oqAgAgCCoCAJQgBpIhBiAIQSBqIQggB0EEaiEHDAALCws=';

async function wasm(x) {
    const {instance:{exports:{score,memory}}}=await WebAssembly.instantiate(
        Uint8Array.from(atob(kernel),c=>c.charCodeAt(0)));
    const data=new Float32Array(memory.buffer,4096,83);
    data.set(x);
    score(data.byteOffset);
    return Array.from(data.subarray(80));
}

const shader=`
@group(0) @binding(0) var<storage,read> x: array<f32>;
@group(0) @binding(1) var<storage,read_write> out: array<f32>;
@compute @workgroup_size(3)
fn classify(@builtin(local_invocation_index) j:u32) {
    var logit=x[77u+j];
    for(var i=0u; i<8u; i++) {
        var s=x[45u+i];
        for(var k=0u; k<5u; k++) { s+=x[k]*x[5u+k*8u+i]; }
        logit+=max(s,0.0)*x[53u+i*3u+j];
    }
    out[j]=logit;
}`;

async function gpu(x) {
    const adapter=await navigator.gpu.requestAdapter();
    if(!adapter) return null;
    const device=await adapter.requestDevice();
    try {
        const module=device.createShaderModule({code:shader});
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'classify'}});
        const u=GPUBufferUsage;
        const input=device.createBuffer({size:x.byteLength,usage:u.STORAGE|u.COPY_DST});
        const result=device.createBuffer({size:12,usage:u.STORAGE|u.COPY_SRC});
        const read=device.createBuffer({size:12,usage:u.MAP_READ|u.COPY_DST});
        device.queue.writeBuffer(input,0,x);
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
            entries:[input,result].map((buffer,binding)=>({binding,resource:{buffer}}))});
        const commands=device.createCommandEncoder(), pass=commands.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(1);
        pass.end();
        commands.copyBufferToBuffer(result,0,read,0,12);
        device.queue.submit([commands.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const logits=Array.from(new Float32Array(read.getMappedRange()));
        read.unmap();
        return logits;
    } finally { device.destroy(); }
}

export async function triageTransport(input,backend='auto') {
    const {packets,errors}=input??{};
    if(!['auto','webgpu','wasm'].includes(backend) || !Number.isSafeInteger(packets) ||
        packets<960 || packets>Math.floor(256*1024*1024/188) ||
        !Array.isArray(errors) || errors.length!==96) return null;
    let first=-1,last=0,active=0,total=0,peak=0,rolling=0;
    for(let i=0;i<96;i++) {
        const n=errors[i];
        if(!Number.isSafeInteger(n) || n<0 || n>packets) return null;
        if(n) { if(!active) first=i; last=i; active++; }
        total+=n;
        rolling+=n-(i>=4?errors[i-4]:0);
        peak=Math.max(peak,rolling);
    }
    if(!total) return {label:'clear',backend:'observed',total};
    if(total<4) return null;
    const x=new Float32Array([Math.min(1,Math.log2(total+1)/8),active/96,
        (last-first)/95,Math.max(...errors)/total,peak/total,...weights]);
    let logits;
    if(backend!=='wasm' && globalThis.navigator?.gpu) {
        try { logits=await gpu(x); } catch { /* Optional acceleration. */ }
    }
    if(logits) backend='webgpu';
    else {
        if(backend==='webgpu') return null;
        try { logits=await wasm(x); } catch { return null; }
        backend='wasm';
    }
    if(!logits.every(Number.isFinite)) return null;
    const max=Math.max(...logits), exp=logits.map(x=>Math.exp(x-max));
    const sum=exp.reduce((a,b)=>a+b,0), probabilities=exp.map(x=>x/sum);
    const label=Math.max(...probabilities)>=.8?labels[logits.indexOf(max)]:'uncertain';
    return {label,backend,total,logits,probabilities};
}
// Let an optional, already-installed browser model prioritize verified notes.
// Its free text is never displayed, executed or used as measurement data.
export async function prioritizeNotes(items, engine=globalThis.LanguageModel, external) {
    if (!engine || items.length<2 || external?.aborted) return null;
    const controller=new AbortController(), {signal}=controller;
    const stop=()=>controller.abort();
    external?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,10000);
    // Some hosts ignore AbortSignal during device checks and session setup.
    // Leave their late results outside the next review and dispose the session.
    const canceled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
    async function rank() {
        let session;
        const dispose=()=>{
            try { session?.destroy?.(); } catch {}
            session=null;
        };
        try {
            if(await engine.availability()!=='available' || signal.aborted)return null;
            session=await engine.create({signal});
            if (signal.aborted)return null;
            signal.addEventListener('abort',dispose,{once:true});
            const choices=items.map((_,i)=>String(i));
            const text=await session.prompt(
                'For a video engineer, choose the most important observation to check first. Prioritize missing evidence and timing faults before quality. Return its id.\n'+
                items.map((item,i)=>i+' '+item).join('\n'),
                {signal,responseConstraint:{type:'object',properties:{id:{type:'string',enum:choices}},required:['id'],additionalProperties:false}});
            const {id}=JSON.parse(text);
            return !signal.aborted && choices.includes(id)?Number(id):null;
        } catch { return null; }
        finally {
            signal.removeEventListener('abort',dispose);
            dispose();
        }
    }
    try { return await Promise.race([rank(),canceled]); }
    finally { clearTimeout(timer);external?.removeEventListener('abort',stop); }
}

// This local phrase matcher can only propose four switches. It does not
// execute text, contact a service or take a publishing action.
export function suggestedChecks(text,online=false,current={mux:true,ai:true,audio:true,vmaf:false}) {
    const words=String(text).toLowerCase().replaceAll('’',"'");
    if (words.length>240 || /\b(?:send|post|publish|erase|remove|upload|download|delete|trim|cut|move|encode to)\b/.test(words))return null;
    const checks={mux:false,audio:false,vmaf:false,ai:false};
    let known=false, live=online || /\b(?:live|realtime|real-time|streaming input)\b/.test(words);
    const rules=[
        ['mux',/\b(?:transport|packets?|pid[s]?|ts|mpegts|continuity|pcr|broadcast|mux|multicast|rtp|udp|srt|scte-?35|transmission|captions?)\b/],
        ['audio',/\b(?:audio|sync|drift|sound|lip|lipsync|loudness|volume|music|speech|a\/v|av sync)\b/],
        ['vmaf',/\b(?:vmaf|compression|quality|picture quality|distortion|banding|sharpness|blockiness)\b/],
        ['ai',/\b(?:patterns?|gsi|ai|bursts?|cluster[s]?)\b/]
    ];
    const all=/\b(?:everything|all(?: (?:the )?(?:checks|analyzers|options|tests))?|full (?:analysis|check|report))\b/;
    const requested=words.replace(/\b(?:everything|all(?: checks)?) but\b/g,'everything except');
    for (const phrase of requested.split(/[,.;]|\b(?:but|then)\b|(?=\b(?:no|without|skip|avoid|except|disable|exclude|don't|do not|not)\b)/)) {
        const off=/\b(?:off|no|skip|avoid|without|except|disable|exclude|don't|do not|not)\b/.test(phrase);
        if (off && !known && rules.some(([,re])=>re.test(phrase))) {
            for (const key of Object.keys(checks)) checks[key]=!!current[key];
        }
        if (all.test(phrase)) {
            known=true;
            for (const k of Object.keys(checks)) checks[k]=!off;
        }
        if (/\b(?:fast|quick|alignment|frames?|cadence|gaps?|jitter|drops?|freeze|basic|motion|stutters?|jerky|judder|skips?|pictures?|timing|matches|missing frames)\b/.test(phrase))known=true;
        for (const [k,re] of rules) if (re.test(phrase)) {
            known=true;
            checks[k]=!off;
            if(k==='ai' && !off)checks.mux=true;
        }
    }
    if (!known) return null;
    if (live) checks.audio=checks.vmaf=false;
    if (!checks.mux) checks.ai=false;
    return {checks,live};
}
