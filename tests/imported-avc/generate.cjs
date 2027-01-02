// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdirSync, readFileSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const count = 24, packet = 188, program = 202, pid = 512, alternate = 256, clockPID = 513;
const output = join(__dirname, '../../.test-imported-avc');
const file = bytes => new File([bytes], 'import.ts', {type: 'video/mp2t'});
const source = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...args, '-c:v', 'libx264', '-threads:v', '1', '-bf', '2', '-x264-params', 'b-adapt=0:slices=1',
    '-f', 'mpegts', 'pipe:1']);

function probe(bytes, ...args) {
    return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_programs',
        ...args, '-of', 'json', 'pipe:0'], {input: bytes}));
}

// Put PCR on a dedicated PID so the video-PID fault leaves the program clock intact.
function separatePCR(bytes) {
    const pmtPID = 4096;
    const packets = [];
    for (let i = 0; i < bytes.length; i += packet) {
        const ts = bytes.subarray(i, i + packet);
        const stream = ts.readUInt16BE(1) & 8191;
        if (stream === pmtPID) {
            assert.equal(ts[3] & 0x30, 0x10);
            assert.equal(ts[4], 0);
            const start = 5, end = start + 3 + (ts.readUInt16BE(start + 1) & 4095);
            assert(end <= packet && (ts.readUInt16BE(start + 8) & 8191) === pid);
            ts.writeUInt16BE(0xe000 | clockPID, start + 8);
            let crc = -1;
            for (const byte of ts.subarray(start, end - 4)) {
                crc ^= byte << 24;
                for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
            }
            ts.writeUInt32BE(crc >>> 0, end - 4);
        }
        if (stream === pid && (ts[3] & 32) && ts[4] >= 7 && (ts[5] & 16)) {
            assert.equal(ts[5] & ~0x50, 0, 'Expected PCR and optional random-access flag');
            const pcr = Buffer.alloc(packet, 255);
            pcr.set([0x47, clockPID >> 8, clockPID & 255, 0x20, 183, 0x10]);
            pcr.set(ts.subarray(6, 12), 6);
            ts[5] &= ~16;
            ts.fill(255, 6, 12);
            packets.push(pcr);
        }
        packets.push(ts);
    }
    return Buffer.concat(packets);
}

// Same source, multiplex, picture selection and inserted fault as imported-mux-event.cjs.
function generate(twoEvents, withAAC) {
    const aac = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
        '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-profile:a', 'aac_low'];
    // The alternate video or dedicated PID carries PCR.
    const mux = withAAC ? separatePCR(source(...aac, '-mpegts_service_id', '202', '-streamid', '0:512',
        '-streamid', '1:514')) :
        source('-map', '0:v', '-map', '0:v', '-streamid', '0:512', '-streamid', '1:256',
        ...(twoEvents ? ['-g', '24', '-sc_threshold', '0'] : []),
        '-program', 'program_num=202:st=0:st=1');
    const reference = withAAC ? mux : source('-mpegts_service_id', '101');
    const {packets} = probe(mux, '-show_packets', '-select_streams', 'v:0');
    const pictures = packets.map(p => ({pts: Number(p.pts), offset: Number(p.pos), key: p.flags.includes('K')}))
        .sort((a, b) => a.pts - b.pts);
    assert.equal(pictures.length, count);
    if (twoEvents) assert.deepEqual(pictures.flatMap((p, i) => p.key ? [i] : []), [0]);
    const faultAt = offset => {
        assert.equal(mux.readUInt16BE(offset + 1) & 8191, pid);
        assert(mux[offset + 1] & 64);
        // Adaptation only, unchanged CC, invalid PCR reserved bits. All PES bytes are preserved.
        const fault = Buffer.alloc(packet, 255);
        fault.set([0x47, pid >> 8, pid & 255, 0x20 | (mux[offset + 3] & 15), 183, 0x10, 0, 0, 0, 0, 0, 0]);
        return fault;
    };
    if (twoEvents) {
        const ordered = pictures.map((p, sample) => ({...p, sample})).sort((a, b) => a.offset - b.offset);
        const binAt = offset => Math.floor(offset * 96 / (mux.length + 2 * packet));
        const events = [];
        const chunks = [];
        let start = 0;
        for (const [i, {offset, pts, sample}] of ordered.entries()) {
            if (sample < 4 || sample > count - 3 || ordered[i + 1]?.offset <= offset + 2 * packet) continue;
            const at = offset + (events.length + 1) * packet;
            const bin = binAt(at);
            if (binAt(at - packet) !== bin || events[0]?.bin === bin) continue;
            events.push({at, pts, sample, bin});
            chunks.push(mux.subarray(start, offset + packet), faultAt(offset));
            start = offset + packet;
            if (events.length === 2) break;
        }
        assert.equal(events.length, 2, 'Expected two picture-adjacent detections in separate meter sections');
        const damaged = Buffer.concat([...chunks, mux.subarray(start)]);
        return {reference, damaged, ...events[0], secondEvent: events[1]};
    }
    const bin = offset => Math.floor(offset * 96 / (mux.length + packet));
    const sample = pictures.findIndex(({offset}, i) => i >= 8 && bin(offset) === bin(offset + packet) &&
        !pictures.some(other => other.offset === offset + packet));
    assert(sample >= 8);
    const {pts, offset} = pictures[sample];
    const at = offset + packet;
    const damaged = Buffer.concat([mux.subarray(0, at), faultAt(offset), mux.subarray(at)]);
    let priming;
    if (withAAC) {
        const audio = probe(mux, '-show_packets', '-select_streams', 'a:0');
        assert.equal(audio.programs[0].streams[0].codec_name, 'aac');
        const audioPTS = Number(audio.packets[0].pts);
        assert.equal(pictures[0].pts - audioPTS, 1920, 'Expected 1024 AAC priming samples at 48 kHz');
        priming = {audioPTS, picturePTS: pictures.map(p => p.pts)};
    }
    return {reference, damaged, at, sample, pts, priming};
}

function checkProgram(bytes, number, pcr, videoPIDs) {
    const {programs} = probe(bytes);
    assert.deepEqual(programs.map(p => [p.program_id, p.pcr_pid,
        p.streams.filter(s => s.codec_name === 'h264').map(s => Number(s.id))]),
    [[number, pcr, videoPIDs]]);
}

async function verify({reference, damaged, at, sample, pts, secondEvent, priming}, arrivalOnly, switchOnly, cancelOnly) {
    const {createPacketMeter, selectTransportVideo, verifiedImportedAVCMap} =
        await import('../../lab/videobench/transport-picture.js');
    const {setPacketPictureContext} = await import('../../lab/videobench/packet-finding.js?v=studio023');
    const {mountPacketMonitor, transportClock} = await import('../../lab/videobench/transport.js');
    const decoder = new WebAssembly.Module(readFileSync(
        require.resolve('../../lab/videobench/engine/decoder.wasm')));

    async function map(input, program, pid, singleVideoInput = false) {
        const selected = singleVideoInput ? input : await selectTransportVideo(input, program, pid);
        if (!singleVideoInput) {
            const {skippedPackets, omittedSEI, tail} = selected.transportTrim;
            assert.deepEqual([skippedPackets, omittedSEI, tail], [0, 0, 0]);
        }
        const video = new Uint8Array(await selected.arrayBuffer());
        const e = new WebAssembly.Instance(decoder, {env: {read_at(offset, dest, size) {
            new Uint8Array(e.memory.buffer, dest, size).set(video.subarray(offset, offset + size));
            return size;
        }}}).exports;
        e._initialize();
        assert.equal(e.video_open_ts_preview(video.length), 0);
        const decodedTimes = [];
        try {
            let next;
            while ((next = e.video_next()) > 0) decodedTimes.push(e.video_time_us());
            assert.equal(next, 0);
        } finally { e.video_close(); }
        assert.equal(decodedTimes.length, count);
        const evidence = await verifiedImportedAVCMap(input, {program, pid, decodedTimes, singleVideoInput});
        assert.equal(evidence?.picturePackets.length, count);
        return {input, selected, evidence, originUs: decodedTimes[0], times: decodedTimes.map(t => t - decodedTimes[0])};
    }

    checkProgram(reference, priming ? program : 101, priming ? clockPID : 256, priming ? [pid] : [256]);
    checkProgram(damaged, program, priming ? clockPID : alternate, priming ? [pid] : [pid, alternate]);
    const scan = bytes => {
        const meter = createPacketMeter(bytes.length);
        meter.push(bytes);
        return meter.finish();
    };
    assert.equal(scan(reference).errors.reduce((a, b) => a + b, 0), 0);
    const report = scan(damaged);
    const expected = [{at, sample, pts}, ...(secondEvent ? [secondEvent] : [])];
    assert.equal(report.errors.reduce((a, b) => a + b, 0), expected.length);
    const events = report.firstFaults.filter(Boolean);
    assert.deepEqual(events.map(e => [e.packet, e.pid, e.kind]),
        expected.map(e => [e.at / packet, pid, 'invalid']));

    const a = await map(file(reference), priming ? program : 101, priming ? pid : 256, true);
    const variant = file(damaged);
    const b = await map(variant, program, pid, Boolean(priming));
    const control = priming || arrivalOnly || switchOnly || cancelOnly ? null : await map(variant, program, alternate);
    assert.deepEqual(b.times, a.times);
    if (control) assert.deepEqual(control.times, a.times);
    for (const event of expected) {
        assert.deepEqual(b.evidence.picturePackets[event.sample].slice(1), [event.pts, event.at - packet]);
        assert.equal(b.times[event.sample], Math.round(event.pts * 100 / 9) - Math.round(b.evidence.picturePackets[0][1] * 100 / 9));
    }

    // Use the production monitor and known pairs so the test can run without a browser.
    class Element extends EventTarget {
        children = [];
        dataset = {};
        style = {};
        width = 960;
        clientWidth = 960;
        height = 112;
        get firstElementChild() { return this.children[0] ?? null; }
        append(...nodes) {
            for (const node of nodes) node.parentNode = this;
            this.children.push(...nodes);
        }
        replaceChildren(...nodes) {
            for (const child of this.children) child.parentNode = null;
            this.children = [];
            this.append(...nodes);
        }
        after(node) { this.next = node; }
        click() { this.clicked = true; this.dispatchEvent(new Event('click')); this.onclick?.(); }
        focus() { document.activeElement = this; }
        scrollIntoView() {}
        querySelector() { return new Element(); }
        contains(node) { return this.children.includes(node); }
        setAttribute() {}
        removeAttribute() {}
        getContext() { return {fillRect(){}, strokeRect(){}, fillText(){}}; }
    }
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id, new Element());
        return elements.get(id);
    }
    globalThis.document = {createElement: () => new Element(), addEventListener() {},
        getElementById: id => id === 'ts-arrival-file' && !arrivalOnly ? null : element(id)};
    globalThis.Option = Element;
    if (arrivalOnly) {
        globalThis.window = new EventTarget();
        element('ts-arrival-report').hidden = true;
        element('ts-arrivals').open = false;
    }

    const matched = {
        sequences: [a, b].map(deck => deck.times.map(timeUs => ({timeUs}))),
        metadata: [{decoded: true}, {decoded: true}],
        pairs: b.times.map((_, i) => ({reference: i, candidate: i})),
    };
    if (switchOnly) {
        const output = new File([source('-vf', 'hflip', '-mpegts_service_id', '101')],
            'generated-b.ts', {type: 'video/mp2t'});
        const generated = await map(output, 101, 256, true);
        return verifySwitch({a, b, generated, matched, sample, element, transportClock,
            mountPacketMonitor, setPacketPictureContext});
    }
    let result = matched;
    let importedClock;
    if (priming) {
        // Feed the real decode origin and relative timestamps through the import verifier used by the bench.
        const recording = {file: variant, video: variant, selection: {file: variant, program, pid}};
        const metadata = {originUs: b.originUs};
        const clocks = new WeakMap();
        const verifyClock = runInNewContext(
            benchSection('async function verifyImportedPacketClock(', 'function appleMovieB()') +
            '\nverifyImportedPacketClock',
            {recordings: {b: recording}, files: {b: variant}, completeTSDecodes: new WeakSet([metadata]),
                verifiedImportedAVCMap, transportClock, importedPacketClocks: clocks});
        const samples = matched.sequences[1];
        const toUs = ticks => Math.round(ticks * 100 / 9);
        assert.equal(metadata.originUs, toUs(priming.picturePTS[0]));
        assert.deepEqual(samples.map(s => metadata.originUs + s.timeUs), priming.picturePTS.map(toUs));
        metadata.originUs = toUs(priming.audioPTS);
        await verifyClock('b', recording, recording.selection, variant, {metadata, samples});
        assert.equal(clocks.has(metadata), false, 'AAC priming PTS cannot anchor decoded AVC pictures');
        metadata.originUs = b.originUs;
        await verifyClock('b', recording, recording.selection, variant, {metadata, samples});
        importedClock = clocks.get(metadata)?.clock;
        assert.equal(importedClock?.shift, priming.picturePTS[0]);
        assert.deepEqual(importedClock.locate(samples[sample], matched.metadata[1]),
            {pts, byte: at - packet, packet: at / packet - 1});
    }
    function context(side, deck) {
        const clock = side === 'b' && priming ? importedClock :
            transportClock(deck.evidence, {rebaseAbsolutePTS: true});
        assert(clock);
        setPacketPictureContext(result, {clock, file: deck.input}, side);
    }
    context('a', a);
    context('b', b);
    const seeks = [], muxReadings = {};
    const monitor = mountPacketMonitor(null, {
        getResult: () => result,
        onReading(side, reading) { muxReadings[side] = reading; },
        seek(index) { seeks.push(index); monitor.update(index); }
    });
    await monitor.scan('a', a.input);
    await monitor.scan('b', b.input);
    monitor.follow('b', {program, pid});
    if (cancelOnly) return verifyCancellation({monitor, element, muxReadings, seeks, at, sample, pts});
    if (arrivalOnly) {
        // Same monitor action as Report → B · TS, with no receiver report.
        const detail = monitor.inspect('b', 'mux');
        assert.match(element('ts-spacing').textContent, /\d+\.\d ms max/);
        assert.match(detail.textContent, /Packet arrival timing requires a receiver report/);
        assert.doesNotMatch(detail.textContent, /peak IAT|RTP sequence gaps/i);
        assert.equal(monitor.timing('b'), null);
        assert.equal(element('ts-arrivals').open, false);
        assert.equal(element('ts-arrival-report').hidden, true);
        assert.deepEqual(seeks, [sample]);
        return {packet: at / packet, pair: sample + 1, arrivalTiming: 'unavailable'};
    }
    assert.equal(monitor.finding('a', 'mux'), null);
    const mapView = element('ts-meter-note').next;
    const playhead = () => mapView.children.find(node => node.type === 'range').value;
    assert.equal(playhead(), '1');
    if (secondEvent) {
        const detail = element('ts-finding');
        function detection(event) {
            const button = element('ts-scan-tr290').children.flatMap(row => row.children).find(node =>
                node.type === 'button' && node.textContent.startsWith(`Packet ${event.at / packet} ·`));
            assert(button, 'Expected an action for each displayed detection');
            return button;
        }
        function open(event) {
            detection(event).click();
            assert.equal(document.activeElement, detail);
            assert.equal(element('ts-tab-pids').clicked, true);
            assert.equal(element('ts-section').value, String(Math.floor(event.at * 96 / damaged.length)));
            assert.match(detail.textContent, new RegExp(`packet ${event.at / packet} · byte ${event.at} · PID ${pid} · malformed data`));
            return detail.textContent;
        }
        for (const event of [...expected].reverse()) {
            monitor.update(0);
            assert.match(open(event), new RegExp(`nearest mapped sample ${event.sample + 1} .*PTS ${event.pts}`));
            assert.equal(playhead(), String(event.sample + 1));
            assert(mapView.children.some(node => node.textContent?.trim() ===
                `Sample ${event.sample + 1} · PTS ${event.pts} · Packet ${event.at / packet - 1} · Byte ${event.at - packet}`));
        }
        result = {...matched, pairs: matched.pairs.filter(pair => pair.candidate !== secondEvent.sample)};
        context('a', a);
        context('b', b);
        monitor.update(0);
        assert.match(open(secondEvent), /Unpaired\. No counterpart/);
        assert.equal(playhead(), '1');
        const staleDetection = detection(secondEvent);
        await monitor.scan('b', file(reference));
        assert.equal(monitor.finding('b', 'mux'), null);
        staleDetection.click();
        assert.equal(detail.hidden, true);
        assert.equal(detail.textContent, '');
        assert.equal(playhead(), '1');
        assert(mapView.children.some(node => node.textContent?.startsWith('A · Program 101')));
        assert.deepEqual(seeks, [secondEvent.sample, sample]);
        return {gops: 1, events: expected.map(e => ({packet: e.at / packet, sample: e.sample + 1,
            pts90k: e.pts, seconds: (b.times[e.sample] / 1e6).toFixed(3)})),
            unpaired: 'held Pair 1', replacement: 'stale detection ignored; A map retained'};
    }
    assert(mapView.children.some(node => node.textContent ===
        `Selected TS pictures · ${count}/${count} pairs located`));
    const incident = monitor.finding('b', 'mux');
    assert.deepEqual([incident.kind, incident.pid, incident.packet, incident.byte, incident.pair],
        ['invalid', pid, at / packet, at, sample]);
    const render = runInNewContext([
        benchSection('function openFinding(', '// Keep a local answer'),
        benchSection('function reportLine(', '// Only aggregate counters'),
        benchSection('function renderMuxLine(', 'function reportTransport('),
        'renderMuxLine'
    ].join('\n'), {$: element, document, desktop: null, task: null, meter: monitor,
        muxReadings, receiverSummary: () => null, refreshGuide() {}});
    const row = side => {
        render(side, muxReadings[side]);
        return element('report-mux-'+side).children[0];
    };
    assert.match(row('a').textContent, /0 CC · 0 TEI · 0 CRC · 0 malformed$/);
    const linkedRow =
        `0 CC · 0 TEI · 0 CRC · 1 malformed · Detection at packet ${at / packet}` +
        ` · Picture packet ${incident.picture.packet} · PTS ${incident.picture.pts} (90 kHz)` +
        ` · Program ${program} · Video PID ${pid}`;
    assert(row('b').textContent.endsWith(linkedRow));
    const inspect = () => {
        row('b').click();
        const detail = element('ts-finding');
        assert.equal(detail.hidden, false);
        assert.equal(document.activeElement, detail);
        return detail.textContent;
    };
    assert.match(inspect(), new RegExp('nearest mapped sample ' + (sample + 1) +
        ' .*Pair ' + (sample + 1) + ' gives context only'));
    assert.deepEqual(seeks, [sample]);
    assert.equal(playhead(), String(sample + 1));
    assert(mapView.children.some(node => node.textContent?.trim() ===
        `Sample ${sample + 1} · PTS ${pts} · Packet ${at / packet - 1} · Byte ${at - packet}`));

    if (!priming) {
        monitor.update(3);
        result = null;
        monitor.update(3);
        assert.match(row('b').textContent, /Picture comparison unmeasured/);
        assert.match(inspect(), /Picture comparison unmeasured/);

        result = {...matched, sequences: [matched.sequences[0],
            matched.sequences[1].map(s => ({...s, timeUs: s.timeUs + 1}))]};
        context('a', a);
        context('b', b);
        monitor.update(3);
        assert.match(row('b').textContent, /No mapped picture in this interval/);
        assert.match(inspect(), /No mapped picture in this interval/);
        assert.equal(playhead(), '4');
        assert.deepEqual(seeks, [sample]);
    }

    // A mapped sample without a partner must never jump to a neighboring pair.
    result = {...matched, pairs: matched.pairs.filter(pair => pair.candidate !== sample)};
    context('a', a);
    context('b', b);
    monitor.update(3);
    const stream = element('ts-stream');
    if (!priming) {
        stream.value = String(alternate);
        stream.onchange();
        assert.equal(stream.value, String(alternate));
    }
    assert.match(row('b').textContent, /Picture jump unavailable \(PID 512\) · Unpaired\. No counterpart/);
    const unpaired = inspect();
    assert.match(unpaired, /Unpaired\. No counterpart/);
    assert.match(unpaired, new RegExp(`at packet ${at / packet - 1} · PTS ${pts}`));
    assert.equal(stream.value, String(pid));
    assert.equal(playhead(), '4');
    if (priming) {
        assert.deepEqual(seeks, [sample]);
        return {audioPTS: priming.audioPTS, videoOriginPTS: importedClock.shift, eventPacket: at / packet,
            picturePacket: at / packet - 1, picturePTS: pts, pair: sample + 1, unpaired: 'held Pair 4'};
    }
    result = matched;
    monitor.follow('b', {program, pid: alternate});
    monitor.update(3);
    assert.match(inspect(), /No verified picture map for the current selection/);
    context('b', control);
    monitor.update(3);
    const invalidRow = row('b').textContent;
    assert.match(invalidRow, /Picture jump unavailable \(PID 512\) · Outside the selected video PID/);
    assert(invalidRow.endsWith(`Detection at packet ${at / packet} · Byte ${at}.`));
    assert.doesNotMatch(invalidRow, /Picture packet|PTS/);
    assert.match(inspect(), /Outside the selected video PID/);
    assert.equal(playhead(), '4');
    assert.deepEqual(seeks, [sample]);
    monitor.follow('b', {program, pid});
    context('b', b);
    monitor.update(3);
    assert(row('b').textContent.endsWith(linkedRow));
    assert.match(inspect(), new RegExp('nearest mapped sample ' + (sample + 1) + '\\b'));
    assert.deepEqual(seeks, [sample, sample]);
    assert.equal(playhead(), String(sample + 1));
    return {
        bytes: [reference.length, damaged.length], mappedSamples: count,
        event: {program, pid, packet: at / packet, byte: at, kind: 'malformed'},
        picture: {sample: sample + 1, packet: at / packet - 1, byte: at - packet, pts90k: pts,
            seconds: (b.times[sample] / 1e6).toFixed(3)},
        alternateVideoPID: alternate,
    };
}

function benchSection(start, end) {
    const bench = readFileSync(join(__dirname, '../../lab/videobench/bench.js'), 'utf8');
    const from = bench.indexOf(start), to = bench.indexOf(end, from);
    assert(from >= 0 && to > from, start);
    return bench.slice(from, to);
}

function verifyCancellation({monitor, element, muxReadings, seeks, at, sample, pts}) {
    const receipt = element('receipt');
    const report = element('report-mux-b');
    const detail = element('ts-finding');
    const map = element('ts-meter-note').next;
    const cursor = () => map.children.find(node => node.type === 'range');
    runInNewContext([
        benchSection('function openFinding(', '// Keep a local answer'),
        benchSection('function reportLine(', '// Only aggregate counters'),
        benchSection('function renderMuxLine(', 'function reportTransport('),
        'const side = "b", chooser = $(side);',
        benchSection("    const choosing='Opening file picker", "    zone.addEventListener('dragover'"),
        "renderMuxLine('b', muxReadings.b);"
    ].join('\n'), {
        $: element, document, receipt, meter: monitor, task: null, desktop: null, muxReadings,
        refreshGuide() {}, receiverSummary: () => null,
        feedback(text) { receipt.textContent = text; receipt.hidden = false; },
        select() { assert.fail('A cancelled picker must preserve the selected deck source'); }
    });

    assert.match(report.children[0].textContent, /0 CC · 0 TEI · 0 CRC · 1 malformed/);
    report.children[0].click();
    assert.equal(cursor().value, String(sample + 1));
    const finding = detail.textContent;
    assert.match(finding, new RegExp(`Deck B .*packet ${at / packet} · byte ${at} · PID ${pid} .*Program ${program}`));

    const picker = element('b');
    picker.click();
    assert.equal(receipt.textContent, 'Opening file picker for deck B…');
    assert.equal(receipt.hidden, false);
    picker.dispatchEvent(new Event('cancel'));
    assert.equal(receipt.hidden, true);
    assert.equal(detail.textContent, finding);
    assert.equal(cursor().value, String(sample + 1));
    assert.deepEqual(seeks, [sample]);

    // Move away from the event, then reopen the Report row against the same source.
    element('ts-side-a').click();
    cursor().valueAsNumber = 1;
    cursor().oninput();
    assert.equal(cursor().value, '1');
    assert.equal(detail.hidden, true);
    report.children[0].click();
    assert.equal(document.activeElement, detail);
    assert.equal(detail.textContent, finding);
    assert.equal(element('ts-program').value, String(program));
    assert.equal(element('ts-stream').value, String(pid));
    assert.equal(cursor().value, String(sample + 1));
    assert.deepEqual(seeks, [sample, 0, sample]);
    assert(map.children.some(node => node.textContent?.trim() ===
        `Sample ${sample + 1} · PTS ${pts} · Packet ${at / packet - 1} · Byte ${at - packet}`));
    return {program, pid, eventPacket: at / packet, picturePacket: at / packet - 1, pair: sample + 1};
}

async function verifySwitch({a, b, generated, matched, sample, element, transportClock,
    mountPacketMonitor, setPacketPictureContext}) {
    const section = benchSection;
    const clean = transportClock(generated.evidence, {rebaseAbsolutePTS: true});
    const imported = transportClock(b.evidence, {rebaseAbsolutePTS: true});
    assert(clean && imported);
    const muxReadings = {}, seeks = [], sides = ['a', 'b'];
    const retained = {id: 1, file: generated.input, program: 101, pid: 256};
    const files = {a: a.input, b: null}, recordings = {b: null};
    const importedPacketClocks = new WeakMap();
    const packetIndexes = new WeakMap([[generated.input, {file: a.input, output: generated.input,
        packetClock: clean, times: [null, generated.times]}]]);
    const state = {
        result: null, completed: null, task: null, sides, files, localFiles: files, recordings,
        importedPacketClocks, packetIndexes, activeSchedule: () => null, sameComparison: () => true,
        setPacketPictureContext
    };
    const getResult = runInNewContext([
        section('function importedPacketContext(', 'const meter = mountPacketMonitor'),
        '(' + section('() => {\n        const r=recordings.b', '},\n    seek: i =>') + '})'
    ].join('\n'), state);
    let scan;
    function selected(file, track, video = file) {
        files.b = video;
        recordings.b = {file, video, selection: {file, program: track.program, pid: track.pid}};
        monitor.follow('b', track);
    }
    const monitor = mountPacketMonitor(null, {
        getResult,
        onReading(side, reading) {
            muxReadings[side] = reading;
            actions.renderMuxLine(side, reading);
        },
        seek(index) { seeks.push(index); monitor.update(index); }
    });
    const actions = runInNewContext([
        section('function openFinding(', '// Keep a local answer'),
        section('function reportLine(', '// Only aggregate counters'),
        section('function renderMuxLine(', 'function reportTransport('),
        section('    function load(side,id)', '    function keep(side)'),
        'const side = "b", select = $("tape-take-b");',
        section('            select.onchange=()=>{\n                if (select.disabled',
            '\n        }\n    }'),
        '({renderMuxLine})'
    ].join('\n'), {
        $: element, document, desktop: null, task: null, meter: monitor, muxReadings,
        receiverSummary: () => null, refreshGuide() {},
        items: [retained], forSide: () => ({file: b.input}),
        same: (item, current) => item.file === current.file,
        interruptPreview: () => false, player: {stop() {}},
        // The browser deck owner is represented at the scan boundary.
        scanRecording(side, file, {preferred}) {
            assert.equal(side, 'b');
            assert.equal(preferred, retained);
            state.result = state.completed = files.b = recordings.b = null;
            monitor.reset(side);
            scan = monitor.scan(side, file).then(() => selected(file, preferred));
        }
    });
    await monitor.scan('a', a.input);
    const install = await monitor.prepareDelivery('b', generated.input, false);
    install();
    selected(generated.input, retained);
    assert.equal(muxReadings.b.invalid, 0);
    await monitor.scan('b', b.input);
    const playback = b.selected;
    selected(b.input, {program, pid}, playback);
    state.result = matched;
    state.completed = {files: {...files}};
    importedPacketClocks.set(matched.metadata[1], {side: 'b', clock: imported, file: b.input,
        recording: recordings.b, selection: recordings.b.selection, video: playback, times: b.times});
    monitor.update(0);
    const report = element('report-mux-b'), detail = element('ts-finding');
    const map = element('ts-meter-note').next;
    const cursor = () => map.children.find(node => node.type === 'range');
    report.children[0].click();
    assert.match(detail.textContent, /PID 512.*Pair .* gives context only/);
    assert.deepEqual(seeks, [sample]);
    const oldCursor = cursor();
    assert.equal(oldCursor.value, String(sample + 1));

    const picker = element('tape-take-b');
    picker.value = String(retained.id);
    picker.selectedOptions = [{disabled: false}];
    picker.onchange();
    assert(scan, 'B take must return through the TS scan path');
    await scan;
    assert.equal(detail.hidden, true);
    assert.equal(detail.textContent, '');
    assert.equal(map.hidden, true);
    assert.match(report.children[0].textContent, /0 CC · 0 TEI · 0 CRC · 0 malformed/);
    assert.equal(element('ts-program').value, '101');
    assert.equal(element('ts-stream').value, '256');
    state.result = {...matched, sequences: [matched.sequences[0], generated.times.map(timeUs => ({timeUs}))],
        metadata: [matched.metadata[0], {fileDecode: true, wholeMovie: true,
            decoded: generated.times.length, retained: generated.times.length}]};
    state.completed = {files: {...files}};
    monitor.update(0);
    assert(map.children.some(node => node.textContent?.includes('B · Program 101 · Video PID 256')));
    assert.equal(cursor().value, '1');
    oldCursor.valueAsNumber = sample + 1;
    oldCursor.oninput();
    report.children[0].click();
    assert.equal(detail.hidden, true);
    assert.equal(cursor().value, '1');
    cursor().valueAsNumber = 2;
    cursor().oninput();
    assert.deepEqual(seeks, [sample, 1]);
    return {importedPair: sample + 1, generatedProgram: 101, generatedPID: 256, generatedPair: 2};
}

async function main() {
    const twoEvents = process.argv.includes('--check-two-events');
    const withAAC = process.argv.includes('--check-aac-priming');
    const clips = generate(twoEvents, withAAC);
    const arrivalOnly = process.argv.includes('--check-arrival');
    const switchOnly = process.argv.includes('--check-switch');
    const cancelOnly = process.argv.includes('--check-cancel');
    const proof = await verify(clips, arrivalOnly, switchOnly, cancelOnly);
    // Run with --check to exercise navigation without writing the fixture files.
    if (!withAAC && !twoEvents && !arrivalOnly && !switchOnly && !cancelOnly && !process.argv.includes('--check')) {
        mkdirSync(output, {recursive: true});
        for (const [name, bytes] of [['reference.ts', clips.reference], ['packet-event.ts', clips.damaged]]) {
            const path = join(output, name);
            writeFileSync(path, bytes);
            console.log(path);
        }
    }
    console.log(JSON.stringify(proof));
}
module.exports = {source, verify};
if (require.main === module) {
    main().catch(error => { console.error(error); process.exitCode = 1; });
}
