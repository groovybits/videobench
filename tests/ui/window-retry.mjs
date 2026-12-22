// SPDX-License-Identifier: LGPL-2.1-or-later
// Test only. A window boundary and a nearby edit can leave two holes with
// too few anchors between them. Recheck both with the same total context.
// Never infer a match from an offset or replace an accepted pair.
export async function retryEdit(sequences,baseline,compare,signal,shiftContext=false) {
    const margin=16, cap=300, output=[];
    const period=seq=>(seq.at(-1).timeUs-seq[0].timeUs)/(seq.length-1);
    function steady(seq) {
        const dt=period(seq);
        return seq.every(({timeUs,interrupted},i)=>!interrupted && Number.isSafeInteger(timeUs) &&
            (!i || timeUs>seq[i-1].timeUs) && Math.abs(timeUs-seq[0].timeUs-dt*i)<=1);
    }
    const adjacent=(p,q)=>q.reference===p.reference+1 && q.candidate===p.candidate+1;
    const same=(p,q)=>p.reference===q.reference && p.candidate===q.candidate &&
        p.distance===q.distance;
    function runAt(start,count) {
        if(start<0 || start+count>baseline.length) return false;
        for(let i=start+1;i<start+count;i++) if(!adjacent(baseline[i-1],baseline[i])) return false;
        return true;
    }
    for(let k=0;k<baseline.length;k++) {
        signal.throwIfAborted();
        const p=baseline[k];
        output.push(p);
        if (!baseline[k+1] || adjacent(p,baseline[k+1])) continue;
        let before=Math.min(k+1,margin);
        // An earlier cut can leave fewer than 16 consecutive matches.
        // In the optional experiment keep at least half on this side.
        if (shiftContext) while(before>8 && !runAt(k-before+1,before)) before--;
        const after=2*margin-before;
        if (k+1<margin && Math.min(baseline[0].reference,baseline[0].candidate)!==0) continue;
        const first=k-before+1;
        if(!runAt(first,before)) continue;
        const {reference:left,candidate:right}=baseline[first];
        let next=k+1;
        while(next+after<=baseline.length && next-first<cap && !runAt(next,after)) next++;
        if(next+after>baseline.length || next-first>=cap) continue;
        const last=baseline[next+after-1];
        const n=last.reference+1-left,m=last.candidate+1-right;
        if(Math.max(n,m)>cap || Math.min(n,m)<=next+after-first) continue;
        const a=sequences[0].slice(left,left+n), b=sequences[1].slice(right,right+m);
        if (a.length!==n || b.length!==m || !steady(a) || !steady(b) ||
            Math.abs(period(a)-period(b))>1) continue;
        const probe=(x,y)=>compare([x,y],{a:x[0].timeUs,b:y[0].timeUs},signal);
        const prior=baseline.slice(first,next+after);
        const forward=await probe(a,b);
        if(forward.length<=prior.length) continue;
        signal.throwIfAborted();
        const reverse=await probe(b,a);
        if (forward.length!==reverse.length ||
            !forward.every(({reference,candidate,distance},i)=>
                Number.isSafeInteger(reference) && reference>=0 && reference<n &&
                Number.isSafeInteger(candidate) && candidate>=0 && candidate<m &&
                Number.isFinite(distance) && distance>=0 && (!i ||
                    (reference>forward[i-1].reference && candidate>forward[i-1].candidate))) ||
            !forward.every(({reference,candidate,distance},i)=>reverse[i].candidate===reference &&
                reverse[i].reference===candidate && reverse[i].distance===distance)) continue;
        // A smaller comparison can also change a previous decision. In that
        // case reject the entire retry, including any apparent new matches.
        const previous=new Map(prior.map(row=>[row.reference,row]));
        const recovered=[];
        let retained=0;
        for (const row of forward) {
            const item={...row,reference:left+row.reference,candidate:right+row.candidate};
            const old=previous.get(item.reference);
            if(old && !same(old,item)) break;
            if(old) retained++;
            recovered.push(old??item);
        }
        if(retained!==prior.length || recovered.length!==forward.length) continue;
        output.push(...recovered.slice(before,-after));
        k=next-1;
    }
    signal.throwIfAborted();
    return output;
}
