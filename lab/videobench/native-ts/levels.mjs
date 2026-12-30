// Narrow AVC delivery contract for the two progressive square-pixel
// rasters and 3–12 Mb/s targets. A level ceiling constrains the signalled
// bitstream. This is not a decoder buffer or HRD conformance test.
export const ceilings = Object.freeze([31,32,40,42]);
export function minLevel(height,ticks){
    if(![720,1080].includes(height) || ![3753.75,3750,3600,3003,3000,1800,1501.5,1500].includes(ticks))
        throw Error('Check the H.264 frame size and rate.');
    return height===720 ? (ticks>=3000?31:32) : (ticks>=3000?40:42);
}
export function limit(ticks,chosen){
    if(chosen===undefined)return ticks<=1800?42:40;
    if(!ceilings.includes(chosen))throw Error('Choose Auto or a listed H.264 level.');
    return chosen;
}
export function validLevel(actual,height,ticks,chosen){
    return (ceilings.includes(actual)||actual===41) && actual>=minLevel(height,ticks) && actual<=limit(ticks,chosen);
}
export function avcCodec(profile,ticks,chosen){
    if(profile!==77 && profile!==100)throw Error('Choose High or Main profile.');
    return 'avc1.'+(profile===77?'4d00':'6400')+limit(ticks,chosen).toString(16);
}
