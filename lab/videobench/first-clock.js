// Source clocks can have different origins. Observe arrival and progression of each track,
// never subtract the two timestamps or rewrite media to match a browser's wall clock.
export function armClocks(stream,observe=()=>{}){
    const slots=[];
    let ended=false,cut=null,timer;
    const now=()=>performance.now();
    const opened=now();
    const trace=(type,info={})=>observe({kind:'clock',type,opened,at:now(),...info});
    const close=()=>{
        if(ended)return;
        ended=true;clearTimeout(timer);
        for(const slot of slots){
            slot.clone.stop();
            slot.reader?.cancel().catch(()=>{});
        }
    };
    const unmeasured=reason=>{
        trace('unavailable',{reason});close();
        return {ready:Promise.resolve('unmeasured'),start(){},close}
    };
    if(typeof MediaStreamTrackProcessor!=='function')return unmeasured('no-processor');
    try{
        for(const original of stream.getTracks()){
            const slot={clone:original.clone(),kind:original.kind};
            slots.push(slot);
            slot.reader=new MediaStreamTrackProcessor({track:slot.clone,maxBufferSize:1}).readable.getReader();
        }
    }catch{return unmeasured('unsupported-track')}
    if(!slots.length)return unmeasured('no-track');
    async function listen(s){
        let count=0,last=-Infinity;
        while(!ended){
            const {value,done}=await s.reader.read();
            if(done||!value)throw Error('Input stopped.');
            try{
                if(ended)return;
                const stamp=value.timestamp,at=now();
                if(!Number.isSafeInteger(stamp)||stamp<last)throw Error('Non-monotonic source time.');
                if(stamp===last||s.clone.muted)continue;
                last=stamp;count++;
                if(count===1||count===3||cut!==null){
                    trace(count===1?'first':count===3?'advancing':'post-start',
                        {media:s.kind,stamp,received:at,count,duration:value.duration??null,cut});
                }
                if(count===3)s.accept('ready');
                if(cut!==null){s.post=true;break}
            }finally{value.close()}
        }
        if(slots.every(t=>t.post))close();
    }
    const ready=Promise.all(slots.map(s=>new Promise(resolve=>{
        s.accept=resolve;
        listen(s).catch(()=>{if(!ended)trace('unavailable',{reason:'read-failed',media:s.kind});resolve('failed')})
    })));
    const result=Promise.race([ready.then(list=>list.every(x=>x==='ready')?'ready':'failed'),
        new Promise(resolve=>{timer=setTimeout(()=>resolve('timeout'),2500)})]);
    return {ready:result,
        start(){
            if(ended)return;
            clearTimeout(timer);
            cut=now();trace('record',{cut});
            timer=setTimeout(close,500);
        },close};
}
