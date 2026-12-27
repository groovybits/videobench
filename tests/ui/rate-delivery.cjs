// SPDX-License-Identifier: LGPL-2.1-or-later
// Run from the repository root with Node, local Playwright, ffmpeg and ffprobe.
// Pass an optional directory for PNGs. No app startup, external requests or media playback.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync,readFileSync,unlinkSync,rmdirSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {chromium,webkit} = require('playwright');
const read = name => readFileSync(join('lab/videobench',name),'utf8');
const shots = process.argv[2];
function generate(temp,side) {
    const a=side==='a', file=join(temp,side+'.mp4');
    const tone=(hz,d)=>['-f','lavfi','-i','sine=frequency='+hz+':sample_rate=48000:duration='+d];
    execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=25:d=2',
        ...tone(a?440:550,2),...tone(880,1),'-f','srt','-i','pipe:0','-map','0:v','-map','1:a',
        ...(a?['-map','2:a']:[]),'-map','3:s','-c:v','libx264','-threads:v','1','-preset','ultrafast',
        '-crf',a?'16':'35','-c:a','aac','-b:a',a?'128k':'64k',...(a?['-b:a:1','48k']:[]),'-c:s','mov_text',file],
        {input:'1\n00:00:00,000 --> 00:00:02,000\n'+(a?'Test A':'Example B')+'\n\n'});
    const {streams,format}=JSON.parse(execFileSync('ffprobe',['-v','error','-ignore_editlist','1',
        '-show_entries','stream=id,codec_type,codec_tag_string,bit_rate:format=duration','-of','json',file]));
    assert.deepEqual(streams.map(s=>s.codec_type),a?['video','audio','audio','subtitle']:['video','audio','subtitle']);
    const cells=streams.map(s=>{
        const rate=Number(s.bit_rate);
        assert(rate>0);
        const value=rate<1000?rate+' b/s':rate<1e6?(rate/1e3).toFixed(1)+' kb/s':(rate/1e6).toFixed(2)+' Mb/s';
        return [value,s.codec_tag_string+' · #'+Number(s.id)];
    });
    return {file,duration:Number(format.duration),cells};
}

const source=read('index.html');
const css=[...source.matchAll(/<link rel="stylesheet" href="\.\/([\w.-]+\.css)/g)].map(m=>read(m[1])).join('\n');
assert(css.includes('.rate-table') && css.includes('#text-delivery'));
const denyNetwork=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
const html='<!doctype html><meta charset="utf-8">'+denyNetwork+'<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+
    css.replace(/url\([^)]+\)/g,'none')+'</style>'+source.slice(source.indexOf('<body')).replace(/ src="[^"]*"/g,'');
assert(!/<script\b/i.test(html));
function piece(text,start,end) {
    const i=text.indexOf(start), j=text.indexOf(end,i+1);
    assert(i>=0 && j>i,start);
    return text.slice(i,j).replace(/^export /gm,'');
}
// Include only the rate parser, rate view, and service table renderer.
// Synthetic precomputed findings exercise both normal and missing-service layouts.
const rates=read('console.js'), text=read('tape-text.js');
const code=[
    piece(rates,'const sides =','const ms ='),piece(rates,'function add(','function key('),
    piece(rates,'// BEGIN TRACK BITRATES','// END TRACK BITRATES'),
    piece(rates,'function streamRates(','// Keep all charts mounted.'),
    piece(text,'const el=id','const seconds='),
    'const jobs={}; const compareServices=()=>window.findings;',
    piece(text,'function delivery()','function rebuild(')
].join('\n');

async function inspect(page,selector,label) {
    const panel=page.locator(selector);
    await panel.evaluate(e=>e.scrollIntoView({block:'center'}));
    if(shots) await panel.screenshot({path:join(shots,label+'.png')});
    const geometry=await panel.evaluate(e=>{
        const r=e.getBoundingClientRect(), problems=[];
        if(r.width<=0 || r.left< -1 || r.right>innerWidth+1) problems.push('panel width');
        for(const p of [e,...e.querySelectorAll('.rate-tracks, small, td, th[scope=row], p, summary')]){
            if(p.scrollWidth>p.clientWidth+1 || p.scrollHeight>p.clientHeight+1) problems.push('scroll '+p.tagName+' '+p.className);
        }
        for(const p of e.querySelectorAll('small, td, th[scope=row], p, summary')){
            const range=document.createRange();
            range.selectNodeContents(p);
            const cell=p.getBoundingClientRect(), lines=[...range.getClientRects()].filter(x=>x.width>0);
            if(!lines.length || lines.some(x=>x.left<Math.max(r.left,cell.left)-1 ||
                x.right>Math.min(r.right,cell.right)+1 || x.top<r.top-1 || x.bottom>r.bottom+1))
                problems.push('clipped '+p.textContent);
        }
        const note=e.querySelector(':scope > small');
        return {panelWidth:Math.round(r.width),pageOverflow:document.documentElement.scrollWidth-innerWidth,
            noteHeight:note?.clientHeight,problems};
    });
    console.log(label,JSON.stringify(geometry));
    assert.deepEqual(geometry.problems,[]);
    assert(geometry.pageOverflow<=1);
}
async function run(browser,width,a,b) {
    const name=browser.browserType().name()+'-'+width;
    // WebKit's simulated network outage can also block local Blob reads.
    // No navigation, deny all resource loads via CSP, and abort any request below.
    const page=await browser.newPage({offline:browser.browserType()!==webkit,serviceWorkers:'block',viewport:{width,height:width===390?844:900}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{errors.push(route.request().url());return route.abort()});
    try {
        await page.setContent(html);
        await page.addScriptTag({content:code});
        await page.locator('#a').setInputFiles(a.file);
        await page.locator('#b').setInputFiles(b.file);
        await page.evaluate(durations=>{
            const get=id=>document.getElementById(id);
            get('bay-report').hidden=true;
            get('bay-streams').hidden=false;
            get('bay-streams').querySelector('.idle').hidden=true;
            const files={a:get('a').files[0],b:get('b').files[0]};
            const metadata=Object.values(files).map((file,i)=>({bytes:file.size,duration:durations[i]}));
            streamRates(get('streams-panel'),{metadata,sequences:[[0],[0]]},files,new AbortController().signal);
        },[a.duration,b.duration]);
        const table=page.locator('#file-rates .rate-table');
        await page.waitForFunction(()=>document.querySelector('.rate-tracks .rate-note'));
        const hasTable=await table.isVisible();
        if (!hasTable) {
            console.log(name,'Unavailable rates',await page.locator('#streams-panel').innerText(),errors);
            console.log(name,await page.evaluate(async()=>Promise.all(['a','b'].map(async side=>{
                const file=document.getElementById(side).files[0];
                try {return [side,file.size,(await file.slice(0,16).arrayBuffer()).byteLength]}
                catch (err) {return [side,file.size,err.message]}
            }))));
        } else {
            assert.deepEqual(await table.locator('thead th').allTextContents(),['Layer','A','B','B vs A']);
            const rows=await table.locator('tbody tr').evaluateAll(lines=>lines.map(row=>
                [...row.cells].slice(0,3).map(cell=>[cell.firstChild.textContent,...[...cell.children].map(c=>c.innerText)])));
            assert.deepEqual(rows,[[['Video 1'],a.cells[0],b.cells[0]],[['Audio 1'],a.cells[1],b.cells[1]],
                [['Audio 2'],a.cells[2],['—']],[['Text 1'],a.cells[3],b.cells[2]]]);
            assert.match(await page.locator('.rate-tracks .rate-note').innerText(),/Track averages use each track’s duration/);
            console.log(name,JSON.stringify(rows));
            await inspect(page,'#file-rates',name+'-rates');
        }
        await page.evaluate(()=>{
            const get=id=>document.getElementById(id);
            get('bay-streams').hidden=true;
            get('bay-ts').hidden=false;
            get('ts-panel-overview').hidden=true;
            get('ts-panel-captions').hidden=false;
            get('tape-text').hidden=false;
            window.findings=[
                {service:'CC1',a:'2 cues · 1 clear',b:'2 cues · 1 clear',state:'same',note:'Same cues and clears.'},
                {service:'Page 888',a:'1 cue · 1 clear',b:'—',state:'missing',note:'No service found on B.'}
            ];
            delivery();
        });
        await page.locator('#tape-text > summary').click();
        await page.locator('#text-delivery-status').click();
        const coverage=page.locator('#text-delivery > small');
        await coverage.waitFor();
        const message=await coverage.innerText();
        assert.match(message,/Checks cues and clears in the two selected programs only\./);
        assert.match(message,/Review timing and placement above\./);
        assert.match(message,/Other renditions and player rendering are unchecked\./);
        assert.equal(await page.locator('#text-delivery-rows tr').count(),2);
        console.log(name,message);
        await inspect(page,'#text-delivery',name+'-coverage');
        assert(hasTable,'Missing track bitrate table');
        assert.deepEqual(errors,[]);
        console.log('PASS',name);
    } finally {await page.close()}
}
(async()=>{
    const dir=mkdtempSync(join(tmpdir(),'vb-ui-'));
    try {
        const a=generate(dir,'a'), b=generate(dir,'b');
        const engine=process.env.VIDEOBENCH_WEBKIT==='1'?webkit:chromium;
        const browser=await engine.launch(engine===webkit?{}:{executablePath:process.env.CHROME_PATH,
            args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
        try {
            console.log(engine.name(),browser.version());
            for(const width of [1200,390]) {
                try {await run(browser,width,a,b)} catch(err) {console.error(width,err); process.exitCode=1}
            }
        } finally {await browser.close()}
    } finally {
        for(const side of ['a','b']) {
            try {unlinkSync(join(dir,side+'.mp4'))} catch(err) {if(err.code!=='ENOENT') throw err}
        }
        rmdirSync(dir);
    }
})().catch(err=>{console.error(err);process.exitCode=1});
