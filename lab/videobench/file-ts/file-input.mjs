// One explicitly selected local file per dedicated worker. The caller owns
// the Wasm instance. A native AVIO wrapper translates 0 to AVERROR_EOF.
export const MAX_READ = 32768;
// Keep media offsets in 32-bit MP4 tables. This is the original file
// budget, independent of the transport writer and temporary ZIP budget.
export const MAX_SOURCE_BYTES = 8192 * 1024 * 1024;
export const SOURCE_LIMIT_TEXT = '8 GiB';
const AVSEEK_SIZE = 0x10000, AVSEEK_FORCE = 0x20000;
const MAX_OFFSET = BigInt(Number.MAX_SAFE_INTEGER);

// A private view of one reviewed local MP4. Keep a rebuilt index and two
// integers per omitted chunk, never a Blob and browser handle per packet.
// Logical offsets include the header. Skip totals include only removed media.
export class TrackProjection {
    #source;
    #head;
    #skips;
    constructor(source,head,skips) {
        if (!(source instanceof File) || !(head instanceof Blob) || head.size<=0 ||
            head.size>=source.size || source.size>3584*1024*1024 ||
            !(skips instanceof Uint32Array) || !skips.length || skips.length%2)
            throw Error('Invalid track projection.');
        let prior=-1,removed=0;
        for(let i=0;i<skips.length;i+=2){
            const at=skips[i],sum=skips[i+1];
            if(at<head.size || at<=prior || sum<=removed || at+sum>source.size)
                throw Error('Invalid track offsets.');
            prior=at;removed=sum;
        }
        this.#source=source;
        this.#head=head;
        this.#skips=skips;
        this.size=source.size-removed;
        if(this.size<=head.size)throw Error('Empty track projection.');
        Object.freeze(this);
    }
    // Table and color inspectors can ask for header bytes only.
    slice(start,end) {
        if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start<0 || start>=end || end>this.#head.size)throw Error('Invalid header read.');
        return this.#head.slice(start,end);
    }
    readBuffer(reader,start,end) {
        if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 ||
            start>=end || end>this.size || end-start>MAX_READ*8)throw Error('Invalid track read.');
        const out=new Uint8Array(end-start);
        let pos=start;
        if(pos<this.#head.size){
            const stop=Math.min(end,this.#head.size);
            const bytes=reader.readAsArrayBuffer(this.slice(pos,stop));
            if(bytes.byteLength!==stop-pos)throw Error('Short index read.');
            out.set(new Uint8Array(bytes));
            pos=stop;
        }
        const skips=this.#skips;
        // Find first omission strictly after pos, including seeks directly
        // onto the boundary. Read across nearby gaps in one bounded page.
        function after(offset){
            let low=0,high=skips.length/2;
            while(low<high){
                const mid=(low+high)>>>1;
                if(skips[2*mid]<=offset)low=mid+1;else high=mid;
            }
            return low*2;
        }
        const last=after(end-1);
        const through=end+(last?skips[last-1]:0);
        let next=after(pos),base=0,block;
        while(pos<end){
            if(next<skips.length && skips[next]===pos)next+=2;
            const off=pos+(next?skips[next-1]:0);
            if(!block || off>=base+block.length){
                base=off;
                const limit=Math.min(base+8*MAX_READ,through);
                block=new Uint8Array(reader.readAsArrayBuffer(this.#source.slice(base,limit)));
                if(block.length!==limit-base)throw Error('Short source read.');
            }
            const stop=next<skips.length?Math.min(end,skips[next]):end;
            const count=Math.min(stop-pos,base+block.length-off);
            if(count<=0 || off<base)throw Error('Invalid projected interval.');
            out.set(block.subarray(off-base,off-base+count),pos-start);
            pos+=count;
        }
        return out.buffer;
    }
}

export function createFileInput(file, getMemory) {
    const projected=file instanceof TrackProjection;
    if ((!projected && !(file instanceof File)) || !Number.isSafeInteger(file.size) || file.size < 0 ||
        typeof getMemory !== 'function') throw new TypeError('Choose a local file with a supported size.');
    if (typeof FileReaderSync !== 'function') throw new Error('Local reads need a dedicated file worker.');
    const size = file.size;
    let cursor = 0, reader = new FileReaderSync();

    function destination(ptr, count) {
        const memory = getMemory();
        if (!(memory instanceof WebAssembly.Memory)) throw new TypeError('Missing Wasm memory.');
        return new Uint8Array(memory.buffer, ptr, count);
    }

    // Stateless, exact byte range. Check the destination before file I/O.
    // Never retain a view across a read or an intervening memory.grow().
    function readExact(ptr, offset, count) {
        if (!reader || !Number.isInteger(ptr) || ptr < 0 || ptr > 0xffffffff ||
            !Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(count) ||
            count <= 0 || count > MAX_READ || offset > size - count) return -1;
        try {
            destination(ptr, count);
            const bytes = projected ? file.readBuffer(reader,offset,offset+count) : reader.readAsArrayBuffer(file.slice(offset, offset + count));
            if (!reader || !(bytes instanceof ArrayBuffer) || bytes.byteLength !== count) return -1;
            destination(ptr, count).set(new Uint8Array(bytes));
            return count;
        } catch {
            return -1;
        }
    }

    // Reduce synchronous Blob round trips during the two sequential scans.
    // Keep one bounded page per reader. The codec still requests at most
    // MAX_READ. Independent validation and re-encoding each have a fresh reader.
    let page=null, start=0;
    const pageSize=8*MAX_READ;
    function read(ptr, count) {
        if (!reader || !Number.isInteger(count) || count <= 0 || count > MAX_READ) return -1;
        if (cursor === size) return 0;
        if (!Number.isInteger(ptr) || ptr<0 || ptr>0xffffffff) return -1;
        const n=Math.min(count,size-cursor);
        try {
            destination(ptr,n);
            if (!page || cursor<start || cursor+n>start+page.length) {
                const end=Math.min(size,cursor+pageSize);
                const raw=projected ? file.readBuffer(reader,cursor,end) : reader.readAsArrayBuffer(file.slice(cursor,end));
                if (!(raw instanceof ArrayBuffer) || raw.byteLength!==end-cursor) return -1;
                start=cursor;
                page=new Uint8Array(raw);
            }
            destination(ptr,n).set(page.subarray(cursor-start,cursor-start+n));
            cursor+=n;
            return n;
        } catch { return -1; }
    }

    // i64 uses BigInt at the WebAssembly boundary. Convert only a checked
    // position to Number, which Blob.slice requires. A failed seek is atomic.
    function seek(offset, whence) {
        if (!reader || typeof offset !== 'bigint' || offset < -MAX_OFFSET || offset > MAX_OFFSET ||
            !Number.isInteger(whence) || whence < 0 || whence > 0x7fffffff) return -1n;
        const mode = whence & ~AVSEEK_FORCE;
        if (mode === AVSEEK_SIZE) return BigInt(size);
        if (mode !== 0 && mode !== 1 && mode !== 2) return -1n;
        const pos = BigInt(mode === 0 ? 0 : mode === 1 ? cursor : size) + offset;
        if (pos < 0n || pos > BigInt(size)) return -1n;
        cursor = Number(pos);
        return pos;
    }

    function close() {
        page = null;
        reader = null;
        file = null;
    }

    return { read, seek, readExact, close, get position() { return cursor; } };
}
