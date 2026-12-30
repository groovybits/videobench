// No storage handle and no encoder or output sink at inspection time.
import {inspectInWorker} from './source.mjs';
self.onmessage=async({data})=>{
    self.onmessage=null;
    try{
        const {decision}=await inspectInWorker(data.movie,data.module,data.output,
            percent=>postMessage({kind:'checking',percent}),
            percent=>postMessage({kind:'timing',percent}),{probe:true,binary:data.binary});
        postMessage({decision});
    }catch(e){postMessage({choices:e?.choices,error:e?.message||'Source inspection failed.'})}
};
