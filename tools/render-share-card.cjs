// SPDX-License-Identifier: LGPL-2.1-or-later
// Render the link card from the loaded public player. No local clips or live URLs.
// Run from a checkout with Playwright. Set CHROME_BIN to use an installed browser.
const {chromium} = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../lab');
const url = 'https://bench.example.org';
const output = path.join(root, 'groovyvideobench-preview-v2.jpg');

async function demo(browser) {
    const page = await browser.newPage({viewport:{width:1440, height:900}, deviceScaleFactor:2,
                                        serviceWorkers:'block'});
    await page.route('**/*', route => {
        const u = new URL(route.request().url());
        if (u.origin !== url || !u.pathname.startsWith('/lab/')) return route.abort();
        const src = path.resolve(root, u.pathname.slice(5) + (u.pathname.endsWith('/') ? 'index.html' : ''));
        if (!src.startsWith(root + path.sep) || !fs.existsSync(src)) return route.abort();
        return route.fulfill({path:src});
    });
    await page.goto(url + '/lab/videobench/');
    await page.click('#demo');
    await page.waitForSelector('#timeline[max="23"]');
    await page.locator('#timeline').press('Home');
    for (let i=0; i<12; i++) await page.locator('#timeline').press('ArrowRight');
    for (let i=0; i<24; i++) await page.locator('#split').press('ArrowRight');
    await page.click('#tab-scopes');
    await page.mouse.move(1, 1);
    await page.evaluate(async () => {
        document.activeElement?.blur();
        window.scrollTo(0, 0);
        await document.fonts.ready;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const shot = await page.screenshot({animations:'disabled'});
    await page.close();
    return shot;
}

// A compact arrangement of deck, monitor and scope views from the same demo frame.
// Coordinates are in the 640 x 400 reference layout, rendered at 4.5x for detail.
function layout(shot) {
    function panel(x, y, width, height, destWidth) {
        const k = destWidth / width;
        return `<div class="viewport" style="width:${destWidth}px;height:${height*k}px;
            background-size:${640*k}px ${400*k}px;background-position:-${x*k}px -${y*k}px"></div>`;
    }
    return `<!doctype html><html lang="en"><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;color:#f9f9f4;font-family:Arial,sans-serif;overflow:hidden;background:#08141b}
    main{width:1200px;height:630px;overflow:hidden;position:relative;text-align:center;
        background:radial-gradient(ellipse at 51% 69%,#26494b 0%,#11242d 52%,#071119 92%)}
    main:before{position:absolute;inset:0;content:"";opacity:.29;pointer-events:none;
        background:linear-gradient(90deg,#80e4d324 1px,transparent 1px),linear-gradient(#80e4d324 1px,transparent 1px);
        background-size:36px 36px;mask-image:linear-gradient(90deg,black,transparent 41%,transparent 59%,black)}
    .brand{position:relative;display:flex;align-items:center;justify-content:center;gap:10px;padding-top:20px;
        font-weight:700;letter-spacing:-.85px;font-size:25px}
    .brand:before,.brand:after{content:"";width:138px;height:1px;background:linear-gradient(90deg,transparent,#80e4d390);margin:0 10px}
    .brand:after{transform:scaleX(-1)}
    .brand svg{width:30px;height:30px}
    span{color:#8decd5}
    h1{margin:0;font-size:74px;font-weight:800;line-height:1.13;letter-spacing:-4.4px}
    em{color:#ffbd88;letter-spacing:-5px}
    p{margin:0;font-size:34px;font-weight:500;letter-spacing:-1px;line-height:42px;color:#e7f0f1}
    section{position:absolute;top:200px;left:0;width:100%;display:flex;align-items:stretch;justify-content:center;gap:12px}
    article{border-radius:12px;overflow:hidden;border:1px solid #070d12;box-shadow:0 10px 26px #0009,inset 0 2px #80929c,inset 0 -3px #0b1216;
        display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:linear-gradient(105deg,#434f58,#263138 52%,#39454c)}
    .tapes{gap:5px;padding:6px 8px;background:#1a232a}
    .tapes .viewport{border-radius:5px;box-shadow:0 2px 3px 1px #04080c}
    .screen{padding:12px 14px}
    .screen .viewport{border-radius:8px}
    .meter{padding:8px;background:linear-gradient(#2b3a42,#162026)}
    .viewport{background-image:url('data:image/png;base64,${shot.toString('base64')}');background-repeat:no-repeat}
    footer{position:absolute;bottom:30px;display:flex;align-items:center;justify-content:center;gap:27px;width:100%;
        font-size:27px;letter-spacing:-.7px;font-weight:bold}
    footer b{background:#79dfc8;box-shadow:0 0 12px #7ae5d78c;border-radius:9px;width:8px;height:8px}
    </style><main>
    <div class="brand">${fs.readFileSync(path.join(root,'assets/mark.svg'),'utf8')}<div>Ensomnia <span>Labs</span></div></div>
    <h1><em>Groovy</em>Video<span>Bench</span></h1>
    <p>Compare encodes, frame by frame.</p>
    <section>
        <article class="tapes">${panel(16,69,134,72,259)}${panel(16,197.5,134,72,259)}</article>
        <article class="screen">${panel(170,90,206,118,528)}</article>
        <article class="meter">${panel(399,50,223,246,259)}</article>
    </section>
    <footer>Frame alignment<b></b>A/B wipe<b></b>Video scopes<b></b>A/V sync</footer>
    </main></html>`;
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined,
        args:['--disable-background-networking','--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const shot = await demo(browser);
        const page = await browser.newPage({viewport:{width:1200,height:630},deviceScaleFactor:2});
        await page.setContent(layout(shot));
        await page.screenshot({path:output,type:'jpeg',quality:93});
        if (process.argv[2]) await page.screenshot({path:process.argv[2],scale:'css'});
    } finally {
        await browser.close();
    }
})().catch(e => {console.error(e);process.exitCode=1;});
