// SPDX-License-Identifier: LGPL-2.1-or-later
// Short-lived local preview for trusted, generated AVC controls. One job only.
import {readTrack,decodeWindow,paint} from './avc-clock.js?v=studio1813';
import {plan} from './avc-bounded.js?v=studio1813';

async function read({file,start,end,width,height,capacity,displayWidth,displayHeight}) {
    if (!(file instanceof Blob) || !globalThis.VideoDecoder || !globalThis.OffscreenCanvas)
        throw Error('unsupported');
    const track = await readTrack(file);
    const {codedWidth:w,codedHeight:h} = track.config;
    if ((track.turn%2 ? h : w) !== displayWidth || (track.turn%2 ? w : h) !== displayHeight)
        throw Error('display dimensions');
    const budget = plan(track.rows,start,end,width,height);
    if (budget.count < 3 || budget.count > capacity) throw Error('preview capacity');
    const ctx = new OffscreenCanvas(width,height).getContext('2d',{alpha:false,willReadFrequently:true});
    if (!ctx) throw Error('canvas');
    const batch = await decodeWindow(file,track,start,end,frame=>{
        paint(ctx,frame,track.turn);
        return {timeUs:frame.timestamp,interrupted:false,image:ctx.getImageData(0,0,width,height)};
    });
    if (batch.first !== budget.first || batch.last !== budget.last ||
        batch.issued !== budget.last-budget.first+1 || batch.peak > 24 ||
        batch.result.length !== budget.count || batch.bytes !== budget.compressed)
        throw Error('incomplete decoder pass');
    return batch.result;
}
self.onmessage = async event => {
    self.onmessage = null;
    try {
        const rows = await read(event.data);
        self.postMessage(rows,rows.map(r=>r.image.data.buffer));
    } catch {
        // No partial pictures or filenames escape a failed attempt.
        self.postMessage(null);
    }
};
