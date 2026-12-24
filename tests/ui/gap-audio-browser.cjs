// Optional Chrome/AAC check. Use the existing synthetic fixture, keep its
// audio bytes, and remove ten pictures on the deck we choose to listen to.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const localPlayer = require('./local-player.cjs');

async function observe() {
    const ctx = new AudioContext();
    await ctx.resume();
    window.probe = {ctx, tracks:[]};
    window.Audio = class extends Audio {
        constructor(...args) {
            super(...args);
            const meter = ctx.createAnalyser(), silent = ctx.createGain();
            silent.gain.value = 0;
            meter.fftSize = 512;
            ctx.createMediaElementSource(this).connect(meter).connect(silent).connect(ctx.destination);
            const record = {seeks:[], pauses:[], samples:[]};
            probe.tracks.push(record);
            this.addEventListener('seeking',()=>record.seeks.push(this.currentTime));
            this.addEventListener('pause',()=>record.pauses.push(this.currentTime));
            const data = new Float32Array(meter.fftSize);
            const measure = () => {
                if (this.paused) return;
                meter.getFloatTimeDomainData(data);
                const rms = Math.sqrt(data.reduce((s,v)=>s+v*v,0)/data.length);
                record.samples.push({t:this.currentTime, rms, gap:!document.getElementById('gap-badge').hidden});
                requestAnimationFrame(measure);
            };
            this.addEventListener('play',()=>requestAnimationFrame(measure));
        }
    };
}

localPlayer(async (page,file)=>{
    const q = id=>page.locator('#'+id);
    execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-i',file('sound-a.mp4'),
        '-vf',"select='not(between(n,12,21))',setpts=N/(24*TB)",
        '-c:v','libx264','-crf','14','-threads','1','-c:a','copy',file('gap.mp4')]);
    await page.goto(page.url()+'#avc-preview');
    for (const side of ['a','b']) {
        await page.reload();
        await q('avc-control').check();
        for (const slot of ['a','b']) await q(slot).setInputFiles(file(slot===side?'gap.mp4':'sound-a.mp4'));
        await q('compare').click();
        await q('results').waitFor({timeout:30000});
        assert(await q('show-gaps').isChecked());
        assert.equal(await q('review-timeline').getAttribute('max'),'48');
        assert.equal(await q('count').textContent(),'38');
        await page.evaluate(observe);
        await q('sound-'+side).click();
        await q('play').click();
        await page.waitForFunction(()=>probe.tracks[0]?.samples.at(-1)?.t>1.25);
        const tracks = await page.evaluate(()=>probe.tracks);
        assert.equal(tracks.length,1,'unexpected second decoder');
        const [{seeks, pauses, samples}] = tracks;
        assert.deepEqual(seeks.filter(t=>t>.15),[],'unexpected seek after startup');
        assert.deepEqual(pauses,[]);
        const window = samples.filter(s=>s.t>.35 && s.t<1.22);
        const inGap = window.filter(s=>s.gap).length;
        assert(inGap>3 && window.some(s=>!s.gap && s.t>1),'missing gap or rejoin');
        const minRMS = Math.min(...window.map(s=>s.rms));
        assert(minRMS>.005,'silent decoder during playback');
        await q('play').click();

        // Seek directly to a position with no picture on the chosen deck.
        await q('review-timeline').evaluate(el=>{el.value='17';el.dispatchEvent(new Event('input'))});
        assert.match(await q('position').textContent(),/Unpaired/);
        await q('play').click();
        await page.waitForFunction(()=>probe.tracks[1]?.samples.some(s=>s.gap && s.t>.66 && s.rms>.005));
        const cue = await page.evaluate(()=>probe.tracks[1].seeks[0]);
        assert(cue>.65 && cue<.85,'manual cue missed the gap');
        await q('play').click();
        await page.evaluate(()=>probe.ctx.close());
        console.log('PASS unpaired picture playback',side,{inGap,minRMS,seeks,pauses,cue});
    }
});
