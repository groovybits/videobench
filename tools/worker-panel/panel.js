// SPDX-License-Identifier: LGPL-2.1-or-later
// This page is served only when one local sweep is explicitly attached.
const byId = id => document.getElementById(id);
const stages = {
    queued:'Queued', retry:'Waiting to retry', reading:'Reading master', encoding:'Encoding',
    checking:'Checking frames', loading:'Checking output', publishing:'Saving output',
    done:'Complete', failed:'Failed', cancelled:'Cancelled',
};
const rows = new Map();
let timer, busy = false;

function notice(text, error = false) {
    byId('notice').classList.toggle('error', error);
    byId('notice').textContent = text;
}

function pixelFormat(format) {
    return format.replace(/^yuv(4)([24])([024])p(10le)?$/, (_, y, u, v, ten) =>
        [y, u, v].join(':') + (ten ? ' 10-bit' : ' 8-bit'));
}

function showCapabilities(local) {
    const panel = byId('capabilities');
    if (!local || !panel.hidden) return;
    const describe = formats => !formats ? 'Could not verify' :
        formats.length ? formats.map(pixelFormat).join(' · ') : 'No compatible formats';
    byId('avc').textContent = 'H.264 · ' + describe(local.video.libx264);
    byId('hevc').textContent = 'HEVC · ' + describe(local.video.libx265);
    byId('av1').textContent = 'AV1 · ' + describe(local.video.libsvtav1);
    byId('audio').textContent = (local.aac ? 'AAC listed' : 'AAC unverified') + ' · ' +
        (local.ffprobe ? 'FFprobe found' : 'FFprobe unverified');
    const checks = Object.entries(local.encoders);
    const passed = checks.filter(([,e]) => e.test === 'passed').map(([key]) => key);
    byId('tested').textContent = passed.length ? 'MP4 test passed · ' + passed.join(', ') : 'No MP4 test passed.';
    const failed = checks.filter(([,e]) => e.test === 'failed').map(([key]) => key);
    const missing = checks.filter(([,e]) => e.test === 'unavailable').map(([key]) => key);
    byId('hardware').textContent = [
        failed.length && 'Test failed · ' + failed.join(', '),
        missing.length && 'Unavailable · ' + missing.join(', '),
    ].filter(Boolean).join('. ');
    panel.hidden = false;
}

function draw(job) {
    const spec = job.settings;
    if (!rows.has(job.id)) {
        const row = byId('slot').content.firstElementChild.cloneNode(true);
        row.querySelector('h2').textContent = job.id;
        row.querySelector('progress').setAttribute('aria-label', job.id + ' progress');
        row.querySelector('.spec').textContent = [
            ({libx264:'H.264', libx265:'HEVC', libsvtav1:'AV1'})[spec.codec || 'libx264'] || spec.codec,
            spec.crf != null ? 'CRF ' + spec.crf : spec.bitrate_kbps + ' kb/s',
            spec.preset, spec.width ? spec.width + '×' + spec.height : '', spec.fps ? spec.fps + ' fps' : '',
            pixelFormat(spec.pixel_format || 'yuv420p'),
            spec.max_gop ? 'Max GOP ' + spec.max_gop : '',
            spec.max_b_frames != null ? 'Max B-frames ' + spec.max_b_frames : '',
            spec.audio_kbps ? 'AAC ' + spec.audio_kbps + ' kb/s' : 'Video only',
        ].filter(Boolean).join(' · ');
        byId('jobs').append(row);
        rows.set(job.id, row);
    }
    const row = rows.get(job.id);
    row.dataset.state = job.state;
    const action = row.querySelector('.action');
    const stage = job.expired ? 'Worker timed out' : stages[job.stage] || job.state;
    row.querySelector('.stage').textContent = stage;
    row.querySelector('progress').value = job.progress;
    row.querySelector('.percent').textContent = job.progress + '%';
    row.querySelector('.info').textContent = [
        job.worker, job.attempts ? 'Attempt ' + job.attempts : '', job.frame ? job.frame + ' frames' : '',
    ].filter(Boolean).join(' · ');
    row.querySelector('.reason').textContent = job.expired ? 'Waiting for a worker to reclaim the job.' : job.reason || '';
    action.hidden = job.state === 'done' || job.stage === 'publishing';
    if (action.hidden) return;
    const retry = ['failed','cancelled'].includes(job.state);
    action.textContent = retry ? 'Retry' : 'Cancel';
    action.setAttribute('aria-label', action.textContent + ' ' + job.id);
    action.onclick = () => update(retry ? 'retry' : 'cancel', job);
}

async function update(action = 'status', job) {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    const polling = action === 'status';
    const controls = () => document.querySelectorAll('button');
    controls().forEach(button => button.disabled = true);
    const headers = {'X-VideoBench':'1'};
    if (!polling) {
        headers['X-Variant-Attempt'] = String(job.attempts);
        notice((action === 'cancel' ? 'Cancelling ' : 'Requeuing ') + job.id + '…');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
        const url = '/_variants/' + action + (job ? '/' + job.id : '');
        const response = await fetch(url, {method:'POST', mode:'same-origin', referrerPolicy:'origin',
            credentials:'omit', redirect:'error', cache:'no-store', signal:controller.signal, headers});
        if (response.status === 409) {
            const {error} = await response.json();
            notice(error === 'stale' ? 'The job changed before the request. Refreshing…' :
                'The queue was replaced. Restart the local monitor to connect.', true);
            return;
        }
        if (!response.ok) throw new Error();
        const {jobs, seconds, attempt_limit, local_capabilities} = await response.json();
        showCapabilities(local_capabilities);
        const done = jobs.filter(j => j.state === 'done').length;
        const active = jobs.filter(j => j.state === 'running' && !j.expired).length;
        const progress = Math.floor(jobs.reduce((sum,j) => sum + j.progress, 0) / jobs.length);
        byId('count').textContent = done + ' / ' + jobs.length + ' done';
        byId('total').value = progress;
        byId('summary').textContent = [seconds === 'end' ? 'Through end' : seconds + ' seconds',
            active + ' active', 'Automatic attempt limit ' + attempt_limit].join(' · ');
        jobs.forEach(draw);
        if (!polling) notice(job.id + (action === 'cancel' ? ' cancelled.' : ' queued for retry.'));
        else if (done === jobs.length) notice('All variants finished. Ready to verify and export to TapeDeck.');
        else if (jobs.some(j => j.state === 'failed')) notice('Check failed variants before retrying.', true);
        else if (active) notice('Encoding in progress. This page updates automatically.');
        else if (jobs.some(j => j.state === 'queued' || j.expired)) notice('Waiting for workers. Start them on this queue if they are stopped.');
        else notice('Some variants were cancelled. Retry them to finish this experiment.');
    } catch {
        notice('Connection interrupted. Displayed values may be stale. Checking again…', true);
    } finally {
        clearTimeout(timeout);
        busy = false;
        controls().forEach(button => button.disabled = false);
        timer = setTimeout(update, document.hidden ? 10000 : polling ? 1500 : 3000);
    }
}
byId('refresh').onclick = () => { notice('Refreshing…'); update(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
update();
