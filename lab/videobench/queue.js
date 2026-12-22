// Scheduling only. Local file objects and URLs never enter a queue request.
const home = document.querySelector('meta[name="videobench-queue"]').content === 'home';
const el = id => document.getElementById(id);
const mode = el('queue-mode'), info = el('queue-info');
const slots = el('slots'), runtime = el('runtime');
export class QueueError extends Error {}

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
            ' ghcr.io/groovybits/videobench:0.2.0-beta.4';
    }
    el('launch').textContent = command;
    el('setup-instructions').textContent = hint;
}
runtime.addEventListener('change', setup);
slots.addEventListener('change', setup);
setup();
mode.textContent = home ? 'Home server' : navigator.locks ? 'One comparison per browser' : 'One comparison per tab';
info.textContent = home
    ? 'This server coordinates comparisons. Video and results stay in each browser.'
    : 'Video stays in this browser. Each comparison occupies a slot until the report is ready. ' +
      (navigator.locks ? 'Other tabs on this site wait their turn.' : 'Cross-tab queues need Web Locks support.');

function wait(signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, 1000);
        signal.addEventListener('abort', abort, {once:true});
    });
}

async function request(action, ticket) {
    const headers = {'X-VideoBench':'1'};
    if (ticket) headers['X-Job'] = ticket;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 5000);
    try {
        const response = await fetch('/_queue/' + action, {
            method:'POST', mode:'same-origin', credentials:'omit', redirect:'error',
            // WebKit otherwise sends Origin: null, which the loopback queue
            // must reject. Only send the local origin back to itself.
            cache:'no-store', referrerPolicy:'origin', keepalive:action === 'release',
            headers, signal:timeout.signal,
        });
        if (response.status === 429) throw new QueueError('The home queue is full. Try again when a slot opens.');
        if (response.status === 410) throw new QueueError('This queue ticket expired. Start the comparison again.');
        if (response.ok) {
            const state = await response.json();
            if (Number.isInteger(state.limit) && state.limit >= 1 && state.limit <= 4 &&
                Number.isInteger(state.position) && state.position >= 0 &&
                (action === 'release' || /^[A-Za-z0-9_-]{32}$/.test(state.ticket))) return state;
        }
    } catch (error) {
        if (error instanceof QueueError) throw error;
    } finally {
        clearTimeout(timer);
    }
    throw new QueueError('Lost the home queue. Check that the VideoBench server is running and retry.');
}

// All analysis, including decode, happens inside the grant. A heartbeat
// fails closed if the home server goes away. No automatic unqueued retries.
async function shared(controller, queued, work) {
    const {signal} = controller;
    signal.throwIfAborted();
    let state = await request('join');
    const ticket = state.ticket;
    let timer, finished = false;
    const renew = async () => {
        try {
            const next = await request('poll', ticket);
            if (finished) return;
            if (next.ticket !== ticket || next.position !== 0)
                throw new QueueError('Lost this comparison slot. Retry the comparison.');
            timer = setTimeout(renew, 5000);
        } catch (error) {
            if (!finished) controller.abort(error);
        }
    };
    try {
        if (mode.textContent === 'Home server') {
            slots.value = String(state.limit);
            setup();
        }
        mode.textContent = 'Home server · ' + state.limit + (state.limit === 1 ? ' slot' : ' slots');
        while (state.position) {
            queued(state.position);
            await wait(signal);
            state = await request('poll', ticket);
            if (state.ticket !== ticket) throw new QueueError('The queue changed. Retry the comparison.');
        }
        signal.throwIfAborted();
        timer = setTimeout(renew, 5000);
        return await work();
    } finally {
        finished = true;
        clearTimeout(timer);
        // A closed tab or disconnected client also expires at the server.
        await request('release', ticket).catch(() => {});
    }
}

export async function schedule(controller, queued, work) {
    if (home) return shared(controller, queued, work);
    if (!navigator.locks) return work();
    // Web Locks are scoped to the browser profile and origin, with no network I/O.
    const pending = setTimeout(() => queued(0), 120);
    try {
        return await navigator.locks.request('ensomnia-videobench-comparison',
            {signal:controller.signal}, async () => {
                clearTimeout(pending);
                return work();
            });
    } finally {
        clearTimeout(pending);
    }
}
