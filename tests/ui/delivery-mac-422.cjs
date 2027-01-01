// SPDX-License-Identifier: LGPL-2.1-or-later
// Isolate the shared form and bridge boundary without a browser or a native process.
'use strict';
const assert=require('node:assert/strict');
const bench=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../lab/videobench/bench.js'),'utf8');
function section(start,end) {
    const a=bench.indexOf(start), b=bench.indexOf(end,a);
    assert(a>=0 && b>a,start);
    return bench.slice(a,b);
}
const {deliveryArgs,deliveryQuickCopy,deliveryToBReason,nativeDeliveryMovies}=Function([
    section('function deliveryArgs(', '// END DELIVERY ARGS'),
    section('function deliveryQuickCopy(', '// The Mac saves the delivery'),
    section('function deliveryToBReason(', '// Use the scoring reader'),
    section('function nativeDeliveryMovies(', '// A paused or offscreen'),
    'return {deliveryArgs,deliveryQuickCopy,deliveryToBReason,nativeDeliveryMovies}'
].join('\n'))();
const support=Function('capabilities','args',section('function needs(args)', 'async function checkMac()')+
    'return unavailable(needs(args))');
const change=Function('c','profile','pixel','field','desktop',`
    const fmt='mp4',pro=false,x=true,codec={},wrapper={},changed={profile,pixel,codec}[field];
    ${section('if(changed===profile && !pro', 'if ([wrapper,codec].includes(changed))')}
    return [profile.value,pixel.value];
`);
const dispatch=Function('desktop','settings',`return (async()=>{
    const directTS=false,reviewAV1=false,reviewFromB=false;
    ${section("const request={op:directTS?",'pendingNative=true;')}
    return f;
})()`);
const pixel='yuv422p10le';
const part=(name,base64)=>({name,base64,mime:'video/mp4',modified:123,size:3});
const reply={...part('Sample (4-2-2 playback).mp4','AAAA'),original:part('Sample.mp4','AQID')};

async function check() {
    for (const [codec,profile,video] of [['h264','high422','libx264'],['hevc','main422-10','libx265']]) {
        const settings={container:'mp4',codec,pixel,profile,scan:'progressive',audio:'aac'};
        for (const field of ['pixel','codec','profile'])
            assert.deepEqual(change(codec,{value:field==='profile'?profile:'auto'},{value:pixel},field,true),[profile,pixel]);
        const args=deliveryArgs(settings);
        assert.equal(args[args.indexOf('-profile:v')+1],profile);
        assert.equal(args[args.indexOf('-pix_fmt')+1],pixel);
        const caps={encoders:[video,'aac'],pixelFormats:{[video]:[pixel]}};
        assert.equal(support(caps,args),'');
        assert(support({...caps,encoders:['aac']},args));
        assert(support({...caps,pixelFormats:{[video]:['yuv420p']}},args));
        assert(support({...caps,pixelFormats:{}},args));
        assert.throws(()=>deliveryQuickCopy(settings),/8-bit/);
        assert.equal(deliveryToBReason(settings),'');
        assert.equal(deliveryToBReason({...settings,scan:'deinterlace',audio:'none'}),'');
        for (const patch of [{scan:'tff'},{audio:'ac3'},{container:'ts'},{container:'hls'},
            {container:'mov'},{profile:'auto'},{pixel:'yuv422p'}])
            assert(deliveryToBReason({...settings,...patch}));
        const response=await dispatch({postMessage(request){
            assert.deepEqual(request,{op:'encodeDeliveryToB',settings});
            return reply;
        }},settings);
        const {movie,original}=nativeDeliveryMovies(response,settings);
        assert.deepEqual([...await movie.bytes()],[0,0,0]);
        assert.deepEqual([...await original.bytes()],[1,2,3]);
        for (const original of [undefined,{...reply.original,name:'Other.mp4'}])
            assert.throws(()=>nativeDeliveryMovies({...reply,original},settings),/mismatched/);
        assert.equal(deliveryToBReason({...settings,pixel:'yuv420p',profile:'auto'}),'');
    }
    assert.deepEqual(change('h264',{value:'high422'},{value:'yuv420p'},'profile',true),['high422','yuv422p']);
    assert.equal(deliveryToBReason({container:'mp4',codec:'hevc',profile:'main10',pixel:'yuv420p10le',scan:'progressive',audio:'aac'}),'');
    console.log('Mac 4:2:2 settings, bridge, original bytes, browser rejection and prior settings passed');
}
check().catch(error=>{console.error(error);process.exitCode=1;});

// A single native A-to-B choice must enter the delivery editor, never the
// variant writer. Other decks, browser mode and paired jobs retain their path.
function checkRoutingAndDownload() {
    const route=Function('desktop','standard','variants','workerRecipe',`
        const proposal=null,plan={checked:false},engine={value:'browser'};
        ${section('function standalone422()', 'function openDelivery()')}
        return standalone422();
    `);
    const v={pixel_format:{value:'yuv422p10le'}};
    for (const [mac,standard,variants,worker,expected] of [
        [true,true,[v],false,true],[false,true,[v],false,false],
        [true,false,[v],false,false],[true,true,[v,v],false,false],
        [true,true,[v],true,false],[true,true,[{pixel_format:{value:'yuv420p'}}],false,false]
    ]) assert.equal(route(mac,()=>standard,variants,()=>worker),expected);

    const movie=new File(['review'],'Result (4-2-2 playback).mp4');
    const original=new File(['exact'],'Result.mp4');
    const files={b:movie};
    const download=Function('review422Originals','files',`
        const recordings={},localFiles={b:files.b},fromURL={},packetOnly={},savedB=false,
            hlsSegments=new Set(),desktop=true,savedVideoOnly=()=>false,review422Note='review';
        ${section('function streamClip(', 'let downloadRevision=')}
        return streamClip;
    `)(new WeakMap([[movie,original]]),files);
    const state={source:movie,file:movie,side:'b',cancel:new AbortController()};
    assert.equal(download(state).file,original);
    files.b=null;
    assert.equal(download(state).file,undefined);
    const save=Function('movie','original','saveCopy',`
        const save={};
        ${section('save.onclick=()=>saveCopy(original || movie)', 'done.append(save)')}
        return save.onclick();
    `);
    assert.equal(save(movie,original,file=>file),original);
    console.log('Standalone routing and download identity passed');
}
checkRoutingAndDownload();
