// SPDX-License-Identifier: LGPL-2.1-or-later
// Experiment only. Never infer the missing picture from the size of a cut.
// A 1:N gap has two possible endpoints. Require a unique pixel minimum in
// both decks and a complete bidirectional realignment on the adjacent side.
export async function retryEdge([a,b],baseline,compare,signal) {
    const margin=16, limit=300;
    const output=[];
    const steady=frames=>{
        const first=frames[0].timeUs;
        const dt=(frames.at(-1).timeUs-first)/(frames.length-1);
        return dt>0 && frames.every(({timeUs,interrupted},i)=>!interrupted &&
            Number.isSafeInteger(timeUs) && (!i || timeUs>frames[i-1].timeUs) &&
            Math.abs(timeUs-first-i*dt)<=1) ? dt : NaN;
    };
    // Equal-size RGBA only. Ignore alpha. Never reward an empty or tied region.
    function cost({image:x},{image:y}) {
        if(!x.width || !x.height || x.width!==y.width || x.height!==y.height ||
            x.data.length!==4*x.width*x.height || y.data.length!==x.data.length) return NaN;
        let sum=0;
        for(let i=0;i<x.data.length;i+=4) for(let c=0;c<3;c++) sum+=(x.data[i+c]-y.data[i+c])**2;
        return sum;
    }
    const better=(p,seq,index,error)=>seq.every((v,i)=>i===index || cost(p,v)>2*error);
    const probe=(x,y)=>compare([x,y],{a:x[0].timeUs,b:y[0].timeUs},signal);
    const complete=rows=>rows.length===margin+1 && rows.every((r,i)=>
        r.reference===i && r.candidate===i && Number.isFinite(r.distance) && r.distance>=0);
    for(const [k,p] of baseline.entries()) {
        signal.throwIfAborted();
        output.push(p);
        const q=baseline[k+1];
        if(!q || k+1<margin || k+margin>=baseline.length) continue;
        const n=q.reference-p.reference-1, m=q.candidate-p.candidate-1;
        if(Math.min(n,m)!==1 || Math.max(n,m)<=1 || Math.max(n,m)+2*margin>limit) continue;
        const start=baseline[k+1-margin], end=baseline[k+margin];
        const xs=a.slice(start.reference,end.reference+1), ys=b.slice(start.candidate,end.candidate+1);
        if(xs.length!==n+2*margin || ys.length!==m+2*margin ||
            !(Math.abs(steady(xs)-steady(ys))<=1)) continue;
        const candidates=[];
        for(const left of [true,false]) {
            const i=left?margin:margin+n-1, j=left?margin:margin+m-1;
            const error=cost(xs[i],ys[j]);
            if(Number.isFinite(error) && better(xs[i],ys,j,error) && better(ys[j],xs,i,error))
                candidates.push({left,i,j});
        }
        if(candidates.length!==1) continue;
        const [{left,i,j}]=candidates;
        const window=seq=>left?seq.slice(0,margin+1):seq.slice(-margin-1);
        const x=window(xs), y=window(ys);
        const forward=await probe(x,y);
        signal.throwIfAborted();
        if(!complete(forward)) continue;
        const reverse=await probe(y,x);
        signal.throwIfAborted();
        if(!complete(reverse) || forward.some((r,t)=>r.distance!==reverse[t].distance)) continue;
        const anchors=left?forward.slice(0,margin):forward.slice(1);
        const first=left?k+1-margin:k+1;
        if(!anchors.every((r,t)=>baseline[first+t].reference===baseline[first].reference+t &&
            baseline[first+t].candidate===baseline[first].candidate+t &&
            baseline[first+t].distance===r.distance)) continue;
        output.push({...forward[left?margin:0],reference:start.reference+i,candidate:start.candidate+j});
    }
    signal.throwIfAborted();
    return output;
}
