import {reactor} from './software-runtime.js';

function readDimensions({codec, codedWidth, codedHeight}) {
    if (typeof codec !== 'string' || !/^av01(?:\..+)?$/.test(codec))
        throw new DOMException('SoftwareDecoder requires AV1.', 'NotSupportedError');
    const dimensions = [codedWidth, codedHeight];
    if (!dimensions.every(value => Number.isSafeInteger(value) && value > 0 && value % 2 === 0) ||
        codedWidth * codedHeight * 1.5 > 0x7fffffff)
        throw new TypeError('SoftwareDecoder requires supported, positive, even coded dimensions.');
    return dimensions;
}

function memoryView(exports, pointer, size) {
    const buffer = exports.memory.buffer;
    if (!Number.isInteger(pointer) || pointer <= 0 || size > buffer.byteLength - pointer)
        throw new DOMException('Invalid software decoder buffer.', 'EncodingError');
    return new Uint8Array(buffer, pointer, size);
}

export class SoftwareDecoder {
    #exports;
    #output;
    #error;
    #state = 'unconfigured';
    #width;
    #height;
    #failure;

    constructor({output, error}) {
        if (typeof output !== 'function' || typeof error !== 'function')
            throw new TypeError('SoftwareDecoder requires output and error callbacks.');
        this.#output = output;
        this.#error = error;
    }

    static async create(init) {
        const decoder = new SoftwareDecoder(init);
        decoder.#exports = await reactor('read');
        return decoder;
    }

    static async isConfigSupported(config) {
        try {
            const dimensions = readDimensions(config);
            const exports = await reactor('read');
            try {
                return {supported: exports.begin(...dimensions) === 1, config};
            } finally {
                exports.finish();
            }
        } catch {
            return {supported: false, config};
        }
    }

    get state() { return this.#state; }
    get decodeQueueSize() { return 0; }

    configure(config) {
        if (!this.#exports || this.#state === 'closed')
            throw new DOMException('SoftwareDecoder is unavailable.', 'InvalidStateError');
        const dimensions = readDimensions(config);
        if (this.#state === 'configured') {
            this.#state = 'unconfigured';
            this.#exports.finish();
        }
        try {
            if (this.#exports.begin(...dimensions) !== 1)
                throw new DOMException('SoftwareDecoder could not start.', 'NotSupportedError');
        } catch (error) {
            this.close();
            throw error;
        }
        [this.#width, this.#height] = dimensions;
        this.#state = 'configured';
    }

    decode(chunk) {
        this.#requireConfigured();
        const exports = this.#exports;
        const size = chunk.byteLength;
        if (!Number.isInteger(size) || size <= 0 || size > 0x7fffffff)
            throw new TypeError('SoftwareDecoder requires a nonempty compressed chunk of supported size.');

        let frame;
        try {
            chunk.copyTo(memoryView(exports, exports.reserve(size), size));
            const expected = this.#width * this.#height * 1.5;
            // The reactor checks format and color before returning the I420 byte count.
            if (exports.decode(size) !== expected)
                throw new DOMException('SoftwareDecoder could not decode limited BT.709 I420.', 'EncodingError');
            const pixels = memoryView(exports, exports.result(), expected);
            const init = {
                format: 'I420', codedWidth: this.#width, codedHeight: this.#height,
                timestamp: chunk.timestamp,
                colorSpace: {primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false},
            };
            if (chunk.duration != null) init.duration = chunk.duration;
            frame = new VideoFrame(pixels, init);
        } catch (error) {
            this.#failure = error;
            try {
                this.close();
            } finally {
                this.#error(error);
            }
            return;
        }
        this.#output(frame);
    }

    async flush() {
        this.#requireConfigured();
    }

    close() {
        if (this.#state === 'closed') return;
        const exports = this.#exports;
        this.#state = 'closed';
        this.#exports = undefined;
        exports?.finish();
    }

    #requireConfigured() {
        if (this.#failure) throw this.#failure;
        if (this.#state !== 'configured')
            throw new DOMException('SoftwareDecoder is not configured.', 'InvalidStateError');
    }
}
