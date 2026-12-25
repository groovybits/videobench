// Run with node tests/sharing/recipient-access.cjs. Real share UI, synthetic
// report and in-memory recipient permissions. No server, account or clipboard.
'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {chromium, webkit} = require('playwright');

const share = 'https://review.invalid/share/';
const html = readFileSync(join(__dirname, '../../tools/share.html'));
const media = 'https://storage.invalid/review/card.png';
const report = Buffer.from([
    'a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,hash_distance,preview_rgb_mse,preview_psnr_db,' +
        'a_capture_warning,b_capture_warning,a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial',
    '1,1,5000,0,-5000,0,0,Inf,1,0,0,0,0,0,0,0',
    '2,2,45000,45000,0,0,0,Inf,1,0,0,0,0,0,0,0',
    '3,3,85000,87000,2000,0,0,Inf,1,0,0,0,0,0,0,0'
].join('\r\n'));

async function check(browser) {
    let png, now = 0, allowedUntil = 0;
    const issues = [];
    async function open(role) {
        // WebKit's offline mode fails before route interception. Both engines
        // only navigate to .invalid URLs, with every request fulfilled or aborted.
        const page = await browser.newPage({offline: browser.browserType() !== webkit, serviceWorkers: 'block'});
        page.setDefaultTimeout(6000);
        page.on('pageerror', error => issues.push(error.message));
        await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
            value: {writeText: async text => { window.copied = text; }}
        }));
        await page.context().route('**/*', route => {
            const request = route.request();
            if (request.method() === 'GET' && request.isNavigationRequest()) {
                if (request.url() === share)
                    return route.fulfill({contentType: 'text/html; charset=utf-8', body: html});
                if (request.url() === media && role !== 'author') {
                    if (role === 'reviewer' && now < allowedUntil)
                        return route.fulfill({contentType: 'image/png', body: png});
                    return route.fulfill({status: 403, contentType: 'text/plain', body: 'Denied'});
                }
            }
            issues.push(request.url());
            return route.abort();
        });
        return page;
    }

    const author = await open('author');
    await author.goto(share);
    await author.locator('#csv').setInputFiles({name: 'private.csv', mimeType: 'text/csv', buffer: report});
    await author.locator('#summary').filter({hasText: '3 matched preview pairs'}).waitFor();
    const image = await author.locator('#download').getAttribute('href');
    assert.match(image, /^data:image\/png;base64,/);
    png = Buffer.from(image.split(',')[1], 'base64');

    // Only the media URL should leave this edited, measurement-bearing draft.
    const copyMedia = author.getByRole('button', {name: 'Copy media link only'});
    const field = author.locator('#media'), editor = author.locator('#post');
    assert(await copyMedia.isDisabled());
    await field.fill(media + '?temporary=example');
    assert(await copyMedia.isDisabled());
    await editor.fill('Review this chart\n' + await editor.inputValue());
    await field.fill(media);
    await author.locator('#recreate').check();
    await author.locator('#includeResult').check();
    const post = await editor.inputValue();
    assert.equal(await author.evaluate(() => window.copied), undefined);
    await copyMedia.click();
    const mediaLink = await author.evaluate(() => window.copied);
    assert.equal(mediaLink, media);
    assert.equal(await author.locator('#feedback').innerText(), 'Media link copied.');
    assert.equal(await editor.inputValue(), post);
    await author.locator('#copyPost').click();
    assert.equal(await author.evaluate(() => window.copied), post);
    const link = post.match(/^View the result (\S+)$/m)?.[1];
    assert.equal(link, 'https://ensomnia.net/lab/share/#v1.3.-5000.2000.1.-5000.0.2000');
    await author.locator('#includeResult').uncheck();
    const draft = await editor.inputValue();
    assert.doesNotMatch(draft, /#v1/);
    assert.match(draft, /3 matched preview pairs.*-5 to \+2 ms/);

    // Denied clipboard access and silent form restoration must not leak a draft
    // or a stale URL into the manual copy field.
    await author.evaluate(() => {navigator.clipboard.writeText = async () => {throw Error('Denied');};});
    await copyMedia.click();
    await author.locator('#manual').waitFor();
    assert.equal(await author.locator('#manual').inputValue(), media);
    assert.equal(await editor.inputValue(), draft);
    await field.evaluate(input => {input.value += '#private';});
    await copyMedia.click();
    assert(await copyMedia.isDisabled() && await author.locator('#mediaError').isVisible());
    assert(await author.locator('#fallback').isHidden());
    assert.equal(await author.locator('#manual').inputValue(), '');
    assert.equal(await editor.inputValue(), draft);
    await author.close();

    const reviewer = await open('reviewer'), visitor = await open('signed-out');
    async function read(page, status) {
        const response = await page.goto(mediaLink);
        assert.equal(response.status(), status);
        const body = await response.body();
        if (status === 200) {
            assert(body.equals(png), 'Delivered chart differs from the generated PNG');
            assert.deepEqual(await page.locator('img').evaluate(img => [img.naturalWidth, img.naturalHeight]), [1200, 675]);
        } else {
            assert.equal(body.toString(), 'Denied');
        }
    }
    // These are fresh requests. A downloaded PNG stays with the recipient.
    await read(reviewer, 403);
    allowedUntil = 10;
    await read(reviewer, 200);
    await read(visitor, 403);
    now = 10;                        // Grant expires at the boundary.
    await read(reviewer, 403);
    allowedUntil = 20;
    await read(reviewer, 200);
    allowedUntil = 0;                // Revoke before the new expiry.
    await read(reviewer, 403);

    // The optional result travels in the fragment. Storage cannot revoke it.
    await visitor.goto(share + new URL(link).hash);
    await visitor.locator('#readonly').waitFor();
    assert(await visitor.locator('#editor').isHidden());
    assert.match(await visitor.locator('#summary').innerText(), /3 matched preview pairs.*-5 to \+2 ms/);
    assert.equal(await visitor.locator('#warnings').innerText(), 'Capture warning on A');
    await visitor.locator('#copyLink').click();
    assert.equal(await visitor.evaluate(() => window.copied), link);
    assert.deepEqual(issues, []);
}

(async () => {
    const browser = process.env.VIDEOBENCH_WEBKIT === '1'
        ? await webkit.launch({executablePath: process.env.WEBKIT_PATH})
        : await chromium.launch({executablePath: process.env.CHROME_PATH,
            args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        await check(browser);
        console.log('PASS offline CSV to PNG, media-only copy and fallback, simulated recipient permissions, expiry, revocation and independent result link');
    } finally {
        await browser.close();
    }
})().catch(error => {console.error(error); process.exitCode = 1;});
