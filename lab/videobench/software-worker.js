import {unpackHEVC} from './software-hevc.js';
import {reactor} from './software-runtime.js';
let e;
self.onmessage=async({data:{settings,planes,key,timestamp}})=>{
    try {
        const {width,height,framerate:rate,bitrate}=settings;
        const hevc=settings.codec.startsWith('hvc1.');
        if(!e) {
            const den=Number.isInteger(rate)?1:(Math.abs(rate*1001-Math.round(rate*1001))<.00001?1001:100000);
            e=await reactor(hevc?'hevc':'av1');
            if(!e.begin(width,height,Math.round(rate*den),den,Math.round(bitrate/1000)))
                throw Error('Software codec refused these settings');
        }
        if(planes.length!==width*height*1.5) throw Error('Wrong input dimensions');
        new Uint8Array(e.memory.buffer,e.planes(),planes.length).set(planes);
        const n=e.push(key?1:0);
        if(n<=0||n>4194304) throw Error('Invalid local packet size');
        const bytes=new Uint8Array(e.memory.buffer,e.result(),n).slice();
        const packet=hevc?unpackHEVC(bytes,width,height):{data:bytes,key};
        self.postMessage({...packet,timestamp},[packet.data.buffer]);
    } catch(err) {
        self.postMessage({error:err.message||String(err)});
    }
};

