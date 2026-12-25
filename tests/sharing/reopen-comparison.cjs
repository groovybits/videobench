// Generated media, a loopback player and simulated storage permissions only.
// The chart link carries measurements. A reviewer enters the author's cues
// by hand, analyzes the two downloaded files and saves a separate local result.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const run = require('../ui/local-player.cjs');

const share = 'https://review.invalid/share/';
const folder = 'https://storage.invalid/review/';
const html = readFileSync(join(__dirname, '../../tools/share.html'));
const cues = 'A starts at 0.125 s, B at 0.25 s. Compare 1.25 s.';
const control = (page, id) => page.locator('#' + id);

async function manual(page) {
    await control(page, 'options-open').click();
    await control(page, 'auto-preview').uncheck();
    await control(page, 'options-close').click();
}

async function setCues(page) {
    await control(page, 'start-a').fill('0.125');
    await control(page, 'start-b').fill('0.25');
    await control(page, 'span').fill('1.25');
}

async function analyze(page, vote) {
    await control(page, 'compare').click();
    await control(page, 'results').waitFor({timeout: 45000});
    assert.match(await control(page, 'sampling-note').textContent(), /Local file decode/);
    // The different start points initially put playback on an unpaired picture.
    await control(page, 'show-gaps').uncheck();
    await control(page, 'tab-ratings').click();
    const note = page.locator('#ratings .ratings > .ratings-note');
    await note.filter({hasText: 'automatically'}).waitFor();
    const votes = page.locator('#ratings .ratings-history li');
    assert.equal(await votes.count(), 0);
    if (vote) {
        await page.locator('#ratings .ratings-scale button').nth(3).click();
        await note.filter({hasText: 'Saved on this device'}).waitFor();
        assert.equal(await votes.count(), 1);
    }
    await control(page, 'tab-report').click();
}

async function csv(page) {
    const [job] = await Promise.all([page.waitForEvent('download'), control(page, 'download').click()]);
    const data = readFileSync(await job.path());
    const [header, ...rows] = data.toString().trim().split(/\r?\n/);
    assert.match(header, /a_time_us,b_time_us,b_minus_a_us/);
    assert.match(header, /a_capture_warning,b_capture_warning/);
    assert.equal(rows.length, Number(await control(page, 'count').textContent()));
    assert(rows.length > 8);
    return data;
}

async function save(page) {
    await control(page, 'saved-results').click();
    await control(page, 'keep-result').click();
    await control(page, 'saved-note').filter({hasText: 'Saved in this browser'}).waitFor();
    await control(page, 'saved-close').click();
}

async function miss(page) {
    await control(page, 'saved-results').click();
    await control(page, 'open-result').click();
    await control(page, 'saved-note').filter({hasText: 'No saved result matches'}).waitFor();
    await control(page, 'saved-close').click();
    assert.equal(await control(page, 'count').textContent(), '');
}

run(async (author, fixture) => {
    // A MOV reference selects the same local decoder on both browsers.
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-n', '-i', fixture('a.mp4'), '-c', 'copy', fixture('a.mov')]);
    const clips = new Map(['a.mov', 'b.mp4'].map(name => [folder + name, readFileSync(fixture(name))]));
    const select = (page, deck, name, buffer) => control(page, deck).setInputFiles({
        name, buffer, mimeType: name.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'
    });
    await manual(author);
    await select(author, 'a', 'author-source.mov', clips.get(folder + 'a.mov'));
    await select(author, 'b', 'author-copy.mp4', clips.get(folder + 'b.mp4'));
    await setCues(author);
    await analyze(author, true);
    await save(author);
    const original = await csv(author);
    const player = author.url();
    const issues = [], grants = new Set();
    const browser = author.context().browser();
    async function isolated(role) {
        const context = await browser.newContext({serviceWorkers: 'block'});
        context.setDefaultTimeout(10000);
        context.on('page', page => page.on('pageerror', error => issues.push(error.message)));
        await context.route('**/*', route => {
            const req = route.request(), url = req.url();
            if (req.method() === 'GET' && url === share)
                return route.fulfill({contentType: 'text/html; charset=utf-8', body: html});
            if (role === 'reviewer') {
                if (new URL(url).origin === new URL(player).origin &&
                    (req.method() === 'GET' || (req.method() === 'POST' && !req.postData() &&
                        new URL(url).pathname.startsWith('/_queue/')))) return route.continue();
                if (req.method() === 'GET' && url === folder)
                    return route.fulfill({contentType: 'text/html', body: '<title>Generated clips</title>'});
                if (req.method() === 'GET' && clips.has(url))
                    return grants.has(url)
                        ? route.fulfill({contentType: 'application/octet-stream', body: clips.get(url)})
                        : route.fulfill({status: 403, body: 'Denied'});
            }
            issues.push(req.method() + ' ' + url);
            return route.abort();
        });
        return context;
    }

    const writer = await isolated('writer');
    const post = await writer.newPage();
    await post.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: {writeText: async text => { window.copied = text; }}
    }));
    await post.goto(share);
    await control(post, 'csv').setInputFiles({name: 'author-pairs.csv', mimeType: 'text/csv', buffer: original});
    await control(post, 'name').filter({hasText: 'Your comparison'}).waitFor();
    const edit = control(post, 'post');
    await edit.fill(cues + '\n' + await edit.inputValue());
    await control(post, 'media').fill(folder);
    await control(post, 'recreate').check();
    await control(post, 'includeResult').check();
    await control(post, 'copyPost').click();
    const copied = await post.evaluate(() => window.copied);
    assert(copied.includes(cues));
    assert.match(copied, /Load the same clips in A and B/);
    assert.doesNotMatch(copied, /author-|ratings|votes/i);
    const link = new URL(copied.match(/^View the result (\S+)$/m)[1]);
    const media = copied.match(/^View media (\S+)$/m)[1];
    assert.equal(media, folder);
    const summary = await control(post, 'summary').textContent();
    const warnings = await control(post, 'warnings').textContent();
    await writer.close();

    const reviewer = await isolated('reviewer');
    const chart = await reviewer.newPage();
    await chart.goto(share + link.hash);
    await control(chart, 'readonly').waitFor();
    assert.equal(await control(chart, 'summary').textContent(), summary);
    assert.equal(await control(chart, 'warnings').textContent(), warnings);
    assert(await control(chart, 'editor').isHidden());
    const storage = await reviewer.newPage();
    await storage.goto(media);
    async function download(name, expected) {
        const [response, status] = await Promise.all([
            storage.waitForResponse(folder + name),
            storage.evaluate(async file => (await fetch(file, {cache: 'no-store'})).status, name)
        ]);
        assert.equal(status, expected);
        const body = await response.body();
        if (expected === 403) assert.equal(body.toString(), 'Denied');
        else assert(body.equals(clips.get(folder + name)));
        return body;
    }
    const page = await reviewer.newPage();
    await page.goto(player);
    await manual(page);
    grants.add(folder + 'a.mov');
    const a = await download('a.mov', 200);
    await select(page, 'a', 'reference.mov', a);
    await download('b.mp4', 403);
    await control(page, 'saved-results').click();
    assert(await control(page, 'open-result').isDisabled());
    assert.match(await control(page, 'saved-note').textContent(), /Choose a local reference and encode/);
    await control(page, 'saved-close').click();
    grants.add(folder + 'b.mp4');
    const b = await download('b.mp4', 200);
    await select(page, 'b', 'copy.mp4', b);
    assert.equal(await control(page, 'span').inputValue(), '');
    await setCues(page);
    await miss(page); // The author's saved result belongs to a different browser context.
    await analyze(page, false);
    assert((await csv(page)).equals(original), 'Reviewer pair timings, scores or flags differ');
    await control(page, 'timeline').fill('4');
    await save(page);

    // A grant and a filename can outlive a revision. The report belongs
    // to the original bytes, even when the replacement has the same length.
    const revision = Buffer.from(b);
    revision[revision.length - 2] ^= 1;
    clips.set(folder + 'b.mp4', revision);
    const replacement = await download('b.mp4', 200);
    assert(!replacement.equals(b));
    await page.reload();
    await manual(page);
    await select(page, 'a', 'reference.mov', a);
    await select(page, 'b', 'copy.mp4', replacement);
    await setCues(page);
    await miss(page);

    // Revocation blocks new reads but cannot recall a downloaded copy.
    grants.clear();
    await download('a.mov', 403);
    await download('b.mp4', 403);
    await page.reload();
    await manual(page);
    await select(page, 'a', 'copy.mp4', b);
    await select(page, 'b', 'reference.mov', a);
    await setCues(page);
    await miss(page);
    await select(page, 'a', 'renamed.mov', a);
    await select(page, 'b', 'renamed.mp4', b);
    await setCues(page);
    await control(page, 'span').fill('1');
    await miss(page);
    await control(page, 'span').fill('1.25');
    await control(page, 'saved-results').click();
    await control(page, 'open-result').click();
    await control(page, 'results-drawer').waitFor({state: 'hidden'});
    assert.equal(await control(page, 'timeline').inputValue(), '4');
    assert((await csv(page)).equals(original), 'Reopened report differs');
    await reviewer.close();
    assert.deepEqual(issues, []);
    console.log('PASS generated Share chart, simulated grants and withdrawal, separate ratings, changed revision rejected and original reopened');
}, 'video');
