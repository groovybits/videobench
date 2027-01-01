export class SoftwareEncoder extends EventTarget {
    #output;
    #error;
    #state = 'unconfigured';
    #worker;
    #settings;
    #queue = [];
    #active;
    #submitted = 0;
    #completed = 0;
    #flushes = [];
    #dequeueScheduled = false;

    ondequeue = null;

    constructor({output, error}) {
        super();
        if (typeof output !== 'function' || typeof error !== 'function')
            throw new TypeError('SoftwareEncoder requires output and error callbacks.');
        this.#output = output;
        this.#error = error;
    }

    get state() { return this.#state; }
    get encodeQueueSize() { return this.#queue.length + Number(!!this.#active); }

    configure(settings) {
        if (this.#state !== 'unconfigured')
            throw new DOMException('SoftwareEncoder can only be configured once.', 'InvalidStateError');
        if (!(globalThis.videoBenchHLSZip===true &&
            typeof globalThis.webkit?.messageHandlers?.videoBenchRecord?.postMessage==='function' &&
            !!globalThis.document?.querySelector('meta[name="videobench-software"][content="apple"]')) &&
            !document.querySelector('meta[name="videobench-software"][content="trial"]') &&
            !document.querySelector('meta[name="videobench-software"][content="web"]'))
            throw new DOMException('The software encoder is disabled.', 'NotSupportedError');

        const {codec, width, height} = settings;
        if (typeof codec !== 'string' || !/^(hvc1|av01)\..+/.test(codec))
            throw new DOMException('SoftwareEncoder requires hvc1 or av01.', 'NotSupportedError');
        if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value % 2 === 0))
            throw new TypeError('SoftwareEncoder requires positive, even dimensions.');

        this.#settings = structuredClone(settings);
        const worker = new Worker(new URL('./software-worker.js', import.meta.url), {type:'module'});
        worker.onmessage = event => this.#receive(event.data);
        worker.onerror = event => {
            event.preventDefault();
            this.#fail(new Error(event.message || 'The software encoder worker failed.'));
        };
        worker.onmessageerror = () => this.#fail(new Error('Could not read the software encoder worker response.'));
        this.#worker = worker;
        this.#state = 'configured';
    }

    encode(frame, {keyFrame = false} = {}) {
        this.#requireConfigured();
        const {width, height} = this.#settings;
        const rect = frame.visibleRect;
        const color = frame.colorSpace;
        if (frame.format !== 'I420' || rect?.width !== width || rect?.height !== height ||
            rect.x % 2 !== 0 || rect.y % 2 !== 0 ||
            color?.primaries !== 'bt709' || color.transfer !== 'bt709' ||
            color.matrix !== 'bt709' || color.fullRange !== false)
            throw new DOMException('SoftwareEncoder requires matching limited BT.709 I420 frames.', 'NotSupportedError');

        const copy = frame.clone();
        this.#queue.push({
            frame: copy, key: Boolean(keyFrame), timestamp: copy.timestamp,
            duration: copy.duration, id: ++this.#submitted,
        });
        this.#pump();
    }

    flush() {
        if (this.#state !== 'configured')
            return Promise.reject(new DOMException('SoftwareEncoder is not configured.', 'InvalidStateError'));
        return new Promise((resolve, reject) => {
            if (this.#completed === this.#submitted) resolve();
            else this.#flushes.push({id: this.#submitted, resolve, reject});
        });
    }

    close() {
        this.#shutdown(new DOMException('SoftwareEncoder was closed.', 'AbortError'));
    }

    #requireConfigured() {
        if (this.#state !== 'configured')
            throw new DOMException('SoftwareEncoder is not configured.', 'InvalidStateError');
    }

    #pump() {
        if (this.#state !== 'configured' || this.#active || !this.#queue.length) return;
        const item = this.#queue.shift();
        this.#active = item;
        void this.#copyAndPost(item).catch(error => this.#fail(error));
    }

    async #copyAndPost(item) {
        const {frame, key, timestamp} = item;
        const {width, height} = this.#settings;
        const lumaSize = width * height;
        const chromaSize = lumaSize / 4;
        let planes;
        try {
            planes = new Uint8Array(lumaSize + 2 * chromaSize);
            await frame.copyTo(planes, {rect: frame.visibleRect, layout: [
                {offset: 0, stride: width},
                {offset: lumaSize, stride: width / 2},
                {offset: lumaSize + chromaSize, stride: width / 2},
            ]});
        } finally {
            frame.close();
        }
        if (this.#active !== item) return;
        this.#worker.postMessage({settings: this.#settings, planes, key, timestamp}, [planes.buffer]);
    }

    #receive(message) {
        if (this.#state !== 'configured') return;
        const item = this.#active;
        let chunk, metadata;
        try {
            if (typeof message?.error === 'string') throw new Error(message.error);
            if (!item || !(message?.data instanceof Uint8Array) || !message.data.length ||
                message.timestamp !== item.timestamp || typeof message.key !== 'boolean')
                throw new Error('Invalid software encoder frame response.');

            const {data, key, timestamp, description, colorSpace} = message;
            const {codec, width, height} = this.#settings;
            if (description !== undefined) {
                if (!(description instanceof Uint8Array) || !description.length)
                    throw new Error('Invalid software encoder decoder description.');
                metadata = {decoderConfig: {codec, codedWidth: width, codedHeight: height, description}};
                if (colorSpace !== undefined) metadata.decoderConfig.colorSpace = colorSpace;
            } else if (item.id === 1 && codec.startsWith('hvc1.')) {
                throw new Error('The first software HEVC frame is missing its hvcC description.');
            }
            const init = {type: key ? 'key' : 'delta', timestamp, data};
            if (item.duration != null) init.duration = item.duration;
            chunk = new EncodedVideoChunk(init);
        } catch (error) {
            this.#fail(error);
            return;
        }

        this.#call(this.#output, chunk, metadata);
        if (this.#active !== item) return;
        this.#active = undefined;
        this.#completed = item.id;
        while (this.#flushes[0]?.id <= this.#completed) this.#flushes.shift().resolve();
        this.#scheduleDequeue();
        this.#pump();
    }

    #scheduleDequeue() {
        if (this.#dequeueScheduled) return;
        this.#dequeueScheduled = true;
        queueMicrotask(() => {
            this.#dequeueScheduled = false;
            if (this.#state !== 'configured') return;
            const event = new Event('dequeue');
            this.dispatchEvent(event);
            if (this.#state === 'configured' && typeof this.ondequeue === 'function')
                this.#call(this.ondequeue, new Event('dequeue'));
        });
    }

    #fail(error) {
        if (this.#state === 'closed') return;
        this.#shutdown(error);
        this.#call(this.#error, error);
    }

    #shutdown(reason) {
        if (this.#state === 'closed') return;
        this.#state = 'closed';
        this.#worker?.terminate();
        this.#worker = undefined;
        // The in-flight copy owns its clone until copyTo settles.
        this.#active = undefined;
        for (const {frame} of this.#queue) frame.close();
        this.#queue = [];
        for (const {reject} of this.#flushes) reject(reason);
        this.#flushes = [];
    }

    #call(callback, ...args) {
        try {
            callback.apply(this, args);
        } catch (error) {
            globalThis.reportError(error);
        }
    }
}

// WKWebView can supply packed I420 from the movie reader without WebCodecs.
// Keep one request outstanding and transfer only a private copy of the planes.
export async function withAV1Packets(settings,signal,consume) {
    signal.throwIfAborted();
    const worker=new Worker(new URL('./software-worker.js',import.meta.url),{type:'module'});
    try {
        return await consume(async (bytes,timestamp,key)=>{
            signal.throwIfAborted();
            let abort,timer;
            try {
                return await new Promise((resolve,reject)=>{
                    abort=()=>reject(signal.reason);
                    signal.addEventListener('abort',abort,{once:true});
                    const fail=()=>reject(Error('Local AV1 encoding failed.'));
                    worker.onerror=worker.onmessageerror=fail;
                    timer=setTimeout(fail,30000);
                    worker.onmessage=({data:packet})=>{
                        if (packet?.error) return reject(Error(packet.error));
                        if (packet?.timestamp!==timestamp || packet.key!==key ||
                            !(packet.data instanceof Uint8Array)) return fail();
                        const data=packet.data;
                        resolve({type:key?'key':'delta',byteLength:data.length,copyTo:dest=>dest.set(data)});
                    };
                    const planes=bytes.slice();
                    worker.postMessage({settings,planes,key,timestamp},[planes.buffer]);
                });
            } finally {
                clearTimeout(timer);
                signal.removeEventListener('abort',abort);
            }
        });
    } finally { worker.terminate(); }
}
