// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {existsSync, mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {chromium} = require('playwright');

async function run() {
    const repo = resolve(__dirname, '../..');
    const scratch = mkdtempSync(join(tmpdir(), 'compact-evidence-'));
    const fixtures = join(scratch, 'generated');
    let browser;
    try {
        execFileSync(process.execPath, ['--test', 'tests/cue-picture.mjs'], {
            cwd:repo, env:{...process.env, VIDEOBENCH_CUE_FIXTURES:fixtures}, stdio:'inherit'
        });
        browser = await chromium.launch({executablePath:process.env.CHROME_PATH,
            args:['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']});
        const page = await browser.newPage({viewport:{width:320,height:820},serviceWorkers:'block'});
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror', error=>errors.push(error.message));
        const origin = 'http://127.0.0.1';
        await page.route('**/*', route=>{
            const url = new URL(route.request().url());
            const path = join(repo, 'lab', url.pathname);
            if (url.origin===origin && route.request().method()==='GET' &&
                url.pathname.startsWith('/videobench/') && /\.[a-z0-9]+$/i.test(url.pathname) && existsSync(path))
                return route.fulfill({path});
            return route.abort();
        });
        await page.goto(origin+'/videobench/index.html');
        const q = selector=>page.locator(selector);
        const press = key=>page.keyboard.press(key);
        const focused = selector=>page.evaluate(s=>document.activeElement.matches(s), selector);
        async function tabTo(selector) {
            for (let i=0;i<40 && !await focused(selector);i++) await press('Tab');
            assert(await focused(selector), 'Tab could not reach '+selector);
        }
        async function read(name) {
            await q('#ts-file').setInputFiles(join(fixtures,name));
            await q('#ts-status').filter({hasText:'Report only'}).waitFor();
            await q('#ts-a').setInputFiles(join(fixtures,'reference.ts'));
            await q('#ts-b').setInputFiles(join(fixtures,'candidate.ts'));
            await q('#ts-status').filter({hasText:'Both recordings match'}).waitFor();
        }
        const selection = ()=>Promise.all(['#ts-mode','#ts-position'].map(s=>q(s).inputValue()));
        const cue = '#ts-open-scte35';
        const sei = '#ts-report-sei button';
        await q('#tab-ts').focus();
        await press('Enter');
        await tabTo('#ts-tab-overview');
        await press('End');
        await press('ArrowLeft');
        await tabTo(cue);
        await press('Enter');
        await read('cue.json');
        await press('Escape');
        assert(await focused(cue));
        await press('Space');
        assert(await focused('#ts-cues > summary'));
        await tabTo('#ts-cues article button:not(:disabled)');
        await press('Enter');
        assert.deepEqual(await selection(),['pairs','1']);
        await press('Escape');
        await q('#ts-tab-scte35').focus();
        await press('ArrowRight');
        await tabTo(sei);
        await q('#ts-sei').evaluate(panel=>{panel.hidden=true;});
        await press('Enter');
        assert.deepEqual(await selection(),['pairs','1']);
        assert.equal(await q('#ts-view').isVisible(),false);
        await q('#ts-sei').evaluate(panel=>{panel.hidden=false;});
        await press('Space');
        assert(await focused('#ts-sei > summary'));
        assert.deepEqual(await selection(),['1/1/1','0']);
        await q(sei).evaluate(button=>{window.staleEvidenceAction=button.onclick;});
        await read('wrong-program.json');
        await page.evaluate(()=>window.staleEvidenceAction());
        assert.deepEqual(await selection(),['pairs','0']);
        await press('Escape');
        assert.equal(await q(sei).count(),0);
        await q('#ts-tab-sei').focus();
        await press('ArrowLeft');
        await tabTo(cue);
        await press('Enter');
        assert(await q('#ts-cues button').filter({hasText:'Cue and picture program evidence unavailable'}).isDisabled());
        assert.deepEqual(await selection(),['pairs','0']);
        assert.deepEqual(errors,[]);
        console.log('PASS compact keyboard cue and SEI actions with generated transport evidence');
    } finally {
        try { await browser?.close(); }
        finally { rmSync(scratch,{recursive:true,force:true}); }
    }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
