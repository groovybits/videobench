import {mountQuality} from './quality.js?v=studio1815';
import {mountFilters} from './filters.js?v=beta10';

// Bring saved links from the previous guide to the current report viewer.
function openSavedReportLink() {
    if (location.hash !== '#signals-panel') return;
    location.replace('#measurements-panel');
}
window.addEventListener('hashchange', openSavedReportLink);
openSavedReportLink();

const el = id => document.getElementById(id);
const slots = el('slots'), runtime = el('runtime');
function setup() {
    const jobs = Number(slots.value);
    const tool = runtime.value.toLowerCase();
    let hint = 'From a terminal, run the command below. Open http://127.0.0.1:8080/ when ready.';
    let command;
    if (tool === 'python') {
        hint = 'From the VideoBench source folder, run this command with Python 3.11 or later.';
        command = 'python3 tools/serve.py --open --jobs ' + jobs;
    } else if (tool.endsWith('compose')) {
        hint = 'In the folder containing compose.registry.yaml, run this command in a POSIX shell. Open http://127.0.0.1:8080/.';
        command = 'VIDEOBENCH_JOBS=' + jobs + ' ' + tool + ' -f compose.registry.yaml up -d';
    } else {
        command = tool + ' run --rm -p 127.0.0.1:8080:8080 -e VIDEOBENCH_JOBS=' + jobs +
            ' ghcr.io/groovybits/videobench:1.8.32';
    }
    el('launch').textContent = command;
    el('setup-instructions').textContent = hint;
}
runtime.addEventListener('change', setup);
slots.addEventListener('change', setup);
setup();

mountQuality(el('quality-panel'));
mountFilters(el('filters-panel'));
function jump(){
    const target = el(location.hash.slice(1));
    if (!target) return;
    if (target.tagName==='DETAILS') target.open=true;
    target.scrollIntoView({block:'start'});
}
window.addEventListener('hashchange',jump);
jump();
