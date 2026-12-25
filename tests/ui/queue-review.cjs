// From the repository root with a locally built tapedeck on PATH:
// python3 -IB tests/queue/restart.py --engine podman --tapedeck tapedeck --output /tmp/vb-recovery
// node tests/ui/queue-review.cjs /tmp/vb-recovery
// VIDEOBENCH_WEBKIT=1 node tests/ui/queue-review.cjs /tmp/vb-recovery --decode
// --open-only checks the receipt only. Default also includes model ranking. Use generated media only.
const run=require('./local-player.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(process.argv[2]);
const openOnly=process.argv[3]==='--open-only';
const decodeOnly=process.argv[3]==='--decode';
const receipt=JSON.parse(fs.readFileSync(path.join(root,'receipt.json')));
assert.equal(receipt.jobs.length,4);
assert.deepEqual(receipt.jobs.map(j=>j.id),['VB01','VB02','VB03','VB04']);
assert.deepEqual(receipt.jobs.map(j=>j.attempts).sort(),[1,1,1,2]);
run(async p=>{
    const q=id=>p.locator('#'+id);
    p.setDefaultTimeout(18000);
    const open=async()=>{
        const b=q('show-tapes');
        await b.click();
    };
    const choose=async (dir,folder)=>{
        if(folder)await q('library-folder').setInputFiles(dir);
        else await q('library-files').setInputFiles(['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>path.join(dir,n)));
    };
    const base=p.url().split('#')[0];
    for(const mode of openOnly || decodeOnly?['standard']:['standard','tinybert']) {
        if(mode==='tinybert'){
            await q('options-open').click();
            await q('gsi-install').click();
            await q('gsi-download').filter({hasText:/Saved in this browser/}).waitFor({state:'attached'});
            await q('options-close').click();
        }
        for(const [i,j] of receipt.jobs.entries()) {
            await p.goto(base);await p.reload();
            await open();
            const dir=path.join(root,j.id);
            await choose(dir,i===0);
            await q('tape-window').waitFor({state:'hidden'});
            await q('tape-review').locator('summary').click();
            const card=await q('tape-review').innerText();
            assert(card.includes(j.id+' · open')&&card.includes('4 variants')&&card.includes('2 attempts'));
            assert.equal(await q('start-a').inputValue(),'1');
            assert.equal(await q('start-b').inputValue(),'0');
            assert.equal(await q('span').inputValue(),'5');
            if(!i) {
                await open();
                const files=['A.mp4','B.mp4','Tape.json','Review.json'].map(n=>path.join(n==='B.mp4'?path.join(root,'VB02'):dir,n));
                await q('library-files').setInputFiles(files);
                await q('tape-message').filter({hasText:/Could not open/}).waitFor();
                await q('close-tapes').click();
                assert.equal(await q('tape-review').innerText(),card);
            }
            if(openOnly){
                console.log(j.id,i?'file selection':'folder selection','receipt and cues restored, no decode requested');
                continue;
            }
            await q('compare').click();
            await q('results').waitFor({timeout:45000});
            await q('tab-gsi').click();
            assert.equal(await q('count').textContent(),'120',
                [j.id,await q('status').textContent(),await q('unpaired-a').textContent(),await q('unpaired-b').textContent()].join(' · '));
            assert.match(await q('status').textContent(),/Local FFmpeg decoder/);
            if(!await q('gi-review').evaluate(d=>d.open))await p.locator('#gi-review summary').click();
            if(mode==='tinybert')await q('gi-model').selectOption('tinybert');
            await q('gi-read').click();
            await q('gi-plan-toggle').click();
            const coverage=await q('gi-coverage').textContent();
            const status=await q('gi-status').textContent();
            assert.equal(coverage,'120 pairs · A 0 of 120 unpaired · B 0 of 120 unpaired');
            assert.equal(await q('gi-notes').locator('li').count(),1);
            assert.equal(status,mode==='tinybert'?'One finding. TinyBERT was not needed to rank it.':
                'Based on the available measurements. No model or upload needed.');
            assert((await q('gi-measured').innerText()).length>0);
            console.log(j.id,mode,coverage,status.slice(0,95));
            await q('deck-more').locator('summary').click(); await q('clear').click();
            assert(await q('tape-review').isHidden());
        }
    }
    if(openOnly || decodeOnly)return;
    // Each silent MP4 comparison produces only one finding. Scan two real TS remuxes
    // of the recovered master and encode to exercise local ranking of two findings.
    const recovered=receipt.jobs.find(j=>j.attempts===2);
    for(const side of ['a','b']){
        const movie=path.join(root,recovered.id,side.toUpperCase()+'.mp4');
        const buffer=execFileSync('ffmpeg',['-v','error','-nostdin','-i',movie,'-map','0:v:0',
            '-c','copy','-f','mpegts','pipe:1'],{maxBuffer:8*1024*1024});
        assert.equal(buffer.length%188,0);
        await q('ts-scan-'+side).setInputFiles({name:side+'.ts',mimeType:'video/mp2t',buffer});
        await q('report-mux-'+side).filter({hasText:(buffer.length/188).toLocaleString('en-US')+' packets'}).waitFor({state:'attached'});
    }
    await q('tab-gsi').click();
    if(!await q('gi-review').evaluate(d=>d.open))await p.locator('#gi-review summary').click();
    await q('gi-model').selectOption('tinybert');
    await q('gi-read').click();
    await q('gi-status').filter({hasText:/First check selected by TinyBERT · (WebAssembly|WebGPU)/}).waitFor();
    const notes=await q('gi-notes').locator('li').allTextContents();
    assert.equal(notes.length,2);
    for(const side of ['A','B'])assert(notes.some(text=>text.includes('Deck '+side+' · ')));
    console.log(recovered.id,'two transport findings',await q('gi-status').textContent());
});
