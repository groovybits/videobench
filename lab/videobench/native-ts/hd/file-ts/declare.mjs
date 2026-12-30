// Private experiment, called only for the verified progressive limited-range I420 path.
import {sps} from './guard.mjs';
const full=t=>t?.range==='limited'&&t.primaries===1&&t.transfer===1&&t.matrix===1;
export function prove(r) {
 if(!full(r?.source)||!full(r?.container)||!full(r?.merged))throw Error('No complete original color proof');
}
// No shifting or re-escaping. Reject unsupported headers. The normal output checker always runs.
export function declare(data,r){
 prove(r);
 let count=0;
 const starts=[];
 for(let i=2;i<data.length;i++)if(data[i]===1&&!data[i-1]&&!data[i-2]){
    if(starts.length===256)throw Error('NAL budget');
    starts.push(i+1);
 }
 for(const [i,start] of starts.entries()){
   if((data[start]&31)!==7)continue;
   let end=starts[i+1]?starts[i+1]-3:data.length;
   while(end>start&&data[end-1]===0)end--;
   const b=data.subarray(start,end);
   let bit;
   const current=sps(b,false,(off,a,t,m,range)=>{
     if(!range&&a===2&&t===2&&m===2)bit=off+8;
   });
   if(full(current))continue;
   if(!Number.isInteger(bit))throw Error('Scope requires explicit unspecified fields on limited output');
   const c=b.slice();
   for(let j=0;j<24;j++){
     const k=bit+j,mask=128>>(k%8);
     c[k>>3]=j%8===7?c[k>>3]|mask:c[k>>3]&~mask;
   }
   for(const a of [b,c])for(let j=2;j<a.length;j++)
     if(!a[j-2]&&!a[j-1]&&a[j]<=3)throw Error('Escape handling outside this test');
   if(!full(sps(c)))throw Error('Tag verification failed');
   b.set(c);
   count++;
 }
 return count;
}
