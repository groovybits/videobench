// SPDX-License-Identifier: LGPL-2.1-or-later
import {createTextScan} from './text-packets.js?v=studio074';

// A Mac recording is read through the deck's original-file grant. Request
// exactly one chunk at a time. A deck change terminates this worker.
function nativeChunk() {
    return new Promise(resolve=>{
        self.onmessage=event=>resolve(event.data);
        self.postMessage({next:true});
    });
}
self.onmessage=async({data:{file,size,head,track}})=>{
    try {
        const scan=await createTextScan(track);
        let update=0;
        for (let offset=0;offset<size;) {
            const bytes=new Uint8Array(file?await file.slice(offset,offset+524288).arrayBuffer():await nativeChunk());
            if (bytes.length<=head || offset+bytes.length>size) throw Error('Recording changed. Reload that tape.');
            scan.push(bytes.subarray(head));
            head=0;
            offset+=bytes.length;
            if (offset>=update) {
                self.postMessage({progress:Math.floor(100*offset/size)});
                update=offset+4194304;
            }
        }
        self.postMessage({result:scan.finish()});
    } catch (error) {
        self.postMessage({error:error.message||'Could not read this program.'});
    }
};
