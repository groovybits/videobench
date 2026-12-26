#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Score the two public Alpine Light deck downloads in the actual Mac player."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import runpy
import tempfile

MAC = Path(__file__).resolve().parents[2]
BACKGROUND = MAC/'tests/background'
SMOKE = runpy.run_path(str(BACKGROUND/'run.py'))
ALPINE = ['c32c9d84d0374209db8d740a7d4ad75e2f64e2bde7dffeea792608a42eca1a25',
          '7995e2e01947676e74471ac1789ab9c3ee73656b6f64b2718fdbeb7f429818e2']


def entry():
    # Reuse the native file panels and authorizations. A VMAF job is independent
    # of capture.isActive, so leave the test window visible as it scores.
    launch = (BACKGROUND/'Launch.swift').read_text()
    changes = [
        ('.now() + 55', '.now() + 175'),
        ('if phase != "source" { waitForActivity() }', ''),
        ('guard orderedOut, controller.window?.isVisible == false, payload["hidden"] as? Bool == true,',
         'guard controller.window?.isVisible == true,'),
        ('PASS: hidden native excerpts, activity released', 'PASS: Mac VMAF report exported'),
        (r'print("Test app frontmost before hiding: \(activeBeforeHide), at completion: \(NSApp.isActive)")', ''),
    ]
    for old, new in changes:
        if launch.count(old) != 1:
            raise ValueError('Review the background launcher before running the VMAF check.')
        launch = launch.replace(old, new)
    return launch


def driver():
    picker, found, _ = (BACKGROUND/'page.js').read_text().partition("if (phase==='excerpt') {")
    if not found or 'send({pick:side})' not in picker:
        raise ValueError('Review the background picker before running the VMAF check.')
    return picker + r"""
el('tab-vmaf').click();
el('vmaf-inspect').click();
const view=el('vmaf-view'), run=el('vmaf-run'), readings=el('vmaf-readings');
if (!view.open || run.disabled || run.hidden || !readings.hidden || el('vmaf-assume').checked)
    throw Error('VMAF unavailable after file selection');
run.click();
const until=performance.now()+165000;
while (performance.now()<until && !['success','error'].includes(el('vmaf-feedback').dataset.state))
    await wait(100);
const message=el('vmaf-state').textContent;
if (el('vmaf-feedback').dataset.state!=='success' || readings.hidden || !message.includes('Both file digests match'))
    throw Error('VMAF did not finish successfully. '+message);
const working=readings.querySelector('.vm-working')?.textContent || '';
if (!working.replace(/\s/g,'').includes('A640×360·B320×180→640×360') ||
    !/bicubic/i.test(working) || !working.includes('Limited BT.709 assumed for A and B'))
    throw Error('Missing target or resize method. '+working);
const coverage=Array.from(readings.querySelectorAll('.vm-coverage span'),s=>s.textContent);
const models=Array.from(readings.querySelectorAll('.vm-models button b'),b=>b.textContent);
if (coverage.length!==2 || models.length!==3 || el('vmaf-json').hidden)
    throw Error('Missing per-deck coverage, models or export');
// Capture the generated report blob before the system save panel opens.
const create=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
let saved;
try {
    URL.createObjectURL=blob=>{
        if (blob.type==='application/json') saved=blob;
        return create.call(URL,blob);
    };
    HTMLAnchorElement.prototype.click=function(){
        if (this.download!=='quality.json') throw Error('Unexpected download');
    };
    el('vmaf-json').click();
} finally {
    HTMLAnchorElement.prototype.click=click;
    URL.createObjectURL=create;
}
if (!saved || saved.size>4194304) throw Error('Missing or oversized VMAF report');
const report=JSON.parse(await saved.text());
send({phase,csv:JSON.stringify({report,coverage,models,working})});
return true;
"""


def verify(payload):
    report = payload['report']
    if report['engine'] != 'videobench-mac-vmaf/2' or report['source_sha256'] != ALPINE:
        raise ValueError('Expected the native report for both original Alpine files.')
    working = report['working']
    if (working['target'] != [640, 360] or working['sources'] != [[640, 360], [320, 180]]
            or working['kernel'] != 'bicubic' or working['assumed709'] != [True, True]):
        raise ValueError('Unexpected preparation or missing color assumptions.')
    alignment = report['alignment']
    pairs = alignment['pairs']
    count = len(pairs)
    if not (alignment['reference_count'] == alignment['candidate_count'] == 192
            and 64 < count == len(report['frames']) <= 192):
        raise ValueError('Missing original frames or incomplete scoring run.')
    previous = -1
    for i, (a, b, distance) in enumerate(pairs):
        if not previous < a == b < 192 or not 0 <= distance <= 64 or report['frames'][i]['frameNum'] != i:
            raise ValueError(f'Misordered, repeated or shifted Alpine pair {i}.')
        previous = a
    expected = [f'{deck} · {count}/192 scored · {192-count} unpaired' for deck in 'AB']
    if payload['coverage'] != expected:
        raise ValueError('Displayed coverage disagrees with the native pair map.')
    for label, displayed in zip(('neg','v1','legacy'), payload['models'], strict=True):
        mean = sum(f['metrics'][label] for f in report['frames']) / count
        if not math.isclose(float(displayed), mean, rel_tol=0, abs_tol=.005001):
            raise ValueError(f'Unexpected displayed {label} score.')
    print(f'PASS Alpine Light · {count}/192 pairs · {192-count} unpaired on each deck · zero shifts')
    print(payload['working'])
    print('NEG, v1, legacy', *payload['models'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, default=MAC/'build/VideoBench.app')
    parser.add_argument('--reference', required=True, type=Path)
    parser.add_argument('--encode', required=True, type=Path)
    args = parser.parse_args()
    clips = [args.reference.resolve(), args.encode.resolve()]
    for path, expected in zip(clips, ALPINE):
        if not path.is_file() or path.stat().st_size > 256*1024**2 or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            parser.error('Use the original Alpine Light 360p and 180p MP4 downloads, in that order.')
    with tempfile.TemporaryDirectory(prefix='picture-score-') as directory:
        root = Path(directory).resolve()
        launcher, page, report = root/'Launch.swift', root/'page.js', root/'result.json'
        launcher.write_text(entry())
        page.write_text(driver())
        exe = SMOKE['build'](args.app, root, entry=launcher)
        SMOKE['run'](exe, *clips, report, page, '0', '0', timeout=180)
        verify(json.loads(report.read_text()))
