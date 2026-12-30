// SPDX-License-Identifier: LGPL-2.1-or-later
// Derived from ../opfs/file-output.mjs. The supervisor already allocated
// a fresh exclusive file. The worker can close it but never unlinks it.
import {MAX_STANDALONE_BYTES} from './long-hls.mjs';
import {writerProfile} from './profile.mjs';

const packet=188, maxWrite=32768, maxTotal=MAX_STANDALONE_BYTES;

function check(ok,text) { if(!ok) throw Error(text); }

export async function createFileOutput(getMemory,{withAudio,channels,audioRate,handle,signal,cancelled=()=>false}={}) {
    check(typeof getMemory==='function' && typeof withAudio==='boolean' &&
        typeof cancelled==='function','Missing memory, audio choice or cancellation check.');
    check(handle instanceof FileSystemFileHandle &&
        typeof FileSystemSyncAccessHandle==='function','Worker file output unavailable.');
    const meter=writerProfile(withAudio,channels,audioRate), scratch=new Uint8Array(maxWrite+packet-1);
    function active() {
        signal?.throwIfAborted();
        if(cancelled()) throw new DOMException('Cancelled during transport output.','AbortError');
    }
    active();
    let writer,disposePromise,fault,state='opening';
    let staged=0,tail=0,peakCarry=0,calls=0,writes=0,largest=0,unaligned=0;

    function shutdown() {
        if(!writer)return;
        const closing=writer;
        writer=null;
        closing.close();
    }
    async function discard() {
        state='closed';
        signal?.removeEventListener('abort',stop);
        shutdown();
    }
    function close() {
        if(!disposePromise){
            disposePromise=discard();
            // Only the parent removes the stage, including after a terminated worker.
            disposePromise.catch(()=>{});
        }
        return disposePromise;
    }
    function abort(reason=new DOMException('Cancelled.','AbortError')) {
        fault??=reason;
        return close();
    }
    function stop(){abort(signal.reason);}
    try {
        active();
        writer=await handle.createSyncAccessHandle();
        check(writer.getSize()===0,'Refusing a nonempty stage.');
        active();
        state='open';
        signal?.addEventListener('abort',stop,{once:true});
    } catch(error) {
        await abort(error);throw error;
    }

    // libavformat invokes this synchronously. Never retain a Wasm view between
    // writes. Assemble at most 187 bytes from the preceding write and one chunk.
    function write(ptr,length) {
        if(state!=='open' || fault)return -1;
        try {
            active();
            check(Number.isInteger(ptr) && ptr>=0 && ptr<=0xffffffff &&
                Number.isInteger(length) && length>0 && length<=maxWrite &&
                staged+tail+length<=maxTotal,'Invalid output pointer, size or total.');
            const memory=getMemory();
            check(memory instanceof WebAssembly.Memory,'Missing output memory.');
            const buffer=memory.buffer;
            check(ptr<=buffer.byteLength-length,'Write exceeds Wasm memory.');
            scratch.set(new Uint8Array(buffer,ptr,length),tail);
            const count=tail+length;
            const whole=count-count%packet;
            if(whole) {
                const part=scratch.subarray(0,whole);
                meter.inspect(part);
                active();
                const written=writer.write(part,{at:staged});
                check(written===whole,'Incomplete OPFS write.');
                writes++;staged+=whole;
            }
            tail=count-whole;
            if(tail && whole)scratch.copyWithin(0,whole,count);
            calls++;if(length%packet)unaligned++;
            largest=Math.max(largest,length);peakCarry=Math.max(peakCarry,tail);
            active();
            return length;
        }catch(error){
            abort(error);
            return -1;
        }
    }
    function stats(){
        return {bytes:staged,carry:tail,peakCarry,calls,unaligned,writes,largest,
            bufferBytes:scratch.byteLength};
    }
    async function finish(rc,result,denials) {
        if(fault){await close();throw fault;}
        check(state==='open','Output is no longer open.');
        state='finishing';
        try {
            active();
            check(rc===0 && denials===0,'The remux failed or requested external I/O.');
            check(tail===0,'Truncated final TS packet.');
            check(result===staged && result>0 && result%packet===0,'Transport length mismatch.');
            const receipt=meter.finish();
            check(receipt.packets*packet===result,'Transport packet count mismatch.');
            writer.flush();
            check(writer.getSize()===result,'Flushed file size mismatch.');
            shutdown();
            const file=await handle.getFile();
            active();
            check(!fault && state==='finishing' && file.size===result,'Output is no longer available.');
            state='ready';
            return {file,...stats(),...receipt};
        }catch(error){
            await abort(error);throw error;
        }
    }
    return {write,finish,close,abort,stats,get error(){return fault;},get name(){return handle.name;}};
}
