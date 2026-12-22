// Generated unrotated AVC fixtures only. The server has no route for user inputs.
export async function readTrack(file,signal) {
    signal.throwIfAborted();
    const worker=new Worker('/worker.mjs',{type:'module'});
    let abort, timer;
    try {
        const table=await new Promise((resolve,reject)=>{
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            timer=setTimeout(()=>reject(Error('index timeout')),10000);
            worker.onmessage=event=>resolve(event.data);
            worker.onerror=event=>reject(Error(event.message));
            worker.postMessage(file);
        });
        signal.throwIfAborted();
        if(table.skip) throw Error(table.skip==='track layout'?'video tracks':table.skip);
        const {packets,scale,codec,description,width,height,total}=table;
        const seen=new Set();
        const rows=packets.map(([offset,size,dts,pts,key])=>{
            const us=Math.round(pts*1e6/scale);
            if(!Number.isSafeInteger(us) || us<0 || seen.has(us) || !Number.isSafeInteger(offset) ||
               !Number.isSafeInteger(size) || offset<0 || size<1 || size>1024*1024 || offset+size>file.size)
                throw Error('packet bounds or timestamp');
            seen.add(us);
            return {offset,size,us,key};
        });
        if(!seen.has(0) || !rows[0]?.key) throw Error('nonzero or open start');
        return {rows,turn:0,config:{codec,description,codedWidth:width,codedHeight:height},indexBytes:total};
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        worker.terminate();
    }
}
