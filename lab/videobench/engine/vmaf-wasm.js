// SPDX-License-Identifier: LGPL-2.1-or-later
// One isolated single-threaded module per set of full-resolution matched pairs.
const fields=['neg','v1','legacy','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi','cambi_source','cambi_full_reference'];
export async function createScorer(wasmBytes,width,height) {
    if (![width,height].every(n=>Number.isInteger(n) && n%2===0) ||
        Math.max(width,height)<320 || Math.max(width,height)>1920 ||
        Math.min(width,height)<180 || Math.min(width,height)>1080)
        throw new RangeError('Use an even scoring grid from 320×180 to 1920×1080 in either orientation.');
    const limit=Math.min(4096,Math.floor(943718400/(width*height)));
    const {instance}=await WebAssembly.instantiate(wasmBytes);
    let e=instance.exports;
    e._initialize();
    const ptr=e.start(width,height);
    if (ptr<=0) throw new Error('Could not start VMAF ('+ptr+').');
    const bytes=width*height*3/2;
    let count=0;
    return {
        add(a,b) {
            if (!e || count>=limit || ![a,b].every(p=>p instanceof Uint8Array && p.byteLength===bytes))
                throw new RangeError('Expected up to '+limit+' complete I420 pairs.');
            const pixels=new Uint8Array(e.memory.buffer,ptr,2*bytes);
            pixels.set(a);
            pixels.set(b,bytes);
            if (e.add()!==0) {e=null; throw new Error('VMAF rejected the picture pair.');}
            count++;
        },
        finish() {
            if (!e || count===0) throw new Error('Expected a complete, unscored batch.');
            try {
                if (e.flush()!==0) throw new Error('VMAF flush failed.');
                const rows=[];
                for (let frameNum=0; frameNum<count; frameNum++) {
                    const metrics={};
                    fields.forEach((key,i)=>{
                        const value=e.score(frameNum,i);
                        if (!Number.isFinite(value)) throw new Error('Missing VMAF feature '+key+'.');
                        metrics[key]=value;
                    });
                    metrics.vmaf=metrics.neg;
                    rows.push({frameNum,metrics});
                }
                if (e.close()!==0) throw new Error('VMAF cleanup failed.');
                return rows;
            } finally {e=null;}
        }
    };
}
