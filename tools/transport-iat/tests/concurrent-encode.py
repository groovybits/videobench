#!/usr/bin/env python3
"""Prove live RTP progress while encoding an earlier stopped two-program take.

Run from the checkout root on macOS:
  python3 tools/transport-iat/tests/concurrent-encode.py BINARY OLD.ts OLD.json OLD_SHA256 OUTPUT_DIRECTORY
OLD_SHA256 must be the independently retained digest of OLD.ts from the original
recording. OUTPUT_DIRECTORY must be a new path inside the checkout. Requires ffmpeg, ffprobe,
Swift and the native dependencies used by stopped-receipt/check.sh.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import re

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('record', Path(__file__).with_name('record.py'))
record = importlib.util.module_from_spec(spec)
spec.loader.exec_module(record)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    if len(sys.argv) != 6 or not __debug__:
        sys.exit(__doc__)
    binary, old, receipt = (Path(p).resolve(strict=True) for p in sys.argv[1:4])
    expected_hash = sys.argv[4].lower()
    output = Path(sys.argv[5]).resolve()
    try:
        output.relative_to(ROOT)
    except ValueError:
        raise ValueError('output must be inside the checkout')
    if not re.fullmatch(r'[0-9a-f]{64}', expected_hash):
        raise ValueError('OLD_SHA256 must be a retained 64-digit SHA-256')
    report = json.loads(receipt.read_text())
    if report['stop'] != 'stopped' or report['recording']['state'] != 'saved' or report['recording']['complete_bytes'] != old.stat().st_size:
        raise ValueError('old receipt must describe a saved stopped recording of this size')
    old_hash = sha256(old)
    if old_hash != expected_hash:
        raise ValueError('old recording does not match retained SHA-256')
    output.mkdir()
    encoded = output / 'old-202.mp4'
    log = output / 'encode-progress.txt'
    new = output / 'new.ts'
    new_receipt = output / 'new.json'
    original_drain = record.drain
    state = {'proc': None, 'observations': []}
    def drain(stream, reports):
        try:
            for line in stream:
                report = json.loads(line)
                if report['stop'] == 'progress' and report['recording']['complete_bytes'] > 0:
                    if state['proc'] is None:
                        state['log'] = log.open('w')
                        state['proc'] = subprocess.Popen([
                            'ffmpeg', '-nostdin', '-v', 'error', '-n', '-re', '-i', str(old),
                            '-map', '0:p:202:v:0', '-map', '0:p:202:a:0', '-c:v', 'libx264',
                            '-preset', 'veryfast', '-c:a', 'aac', '-progress', 'pipe:1', str(encoded)
                        ], stdout=state['log'])
                    proc = state['proc']
                    status = proc.poll()
                    if status is not None and status != 0:
                        raise RuntimeError('old take encode failed: %s' % status)
                    if status is None:
                        rows = log.read_text().splitlines()
                        frames = [int(row[6:]) for row in rows if row.startswith('frame=')]
                        if frames and proc.poll() is None:
                            obs = (report['accepted'], report['iat']['intervals'], report['recording']['complete_bytes'], frames[-1])
                            state['observations'].append(obs)
                            print('concurrent accepted=%d intervals=%d bytes=%d encoded_frames=%d' % obs, flush=True)
                reports.put(line)
        except Exception as exc:
            state['error'] = exc
        finally:
            reports.put(None)
    record.drain = drain
    try:
        try:
            record.multiprogram_case(binary, new, new_receipt, large=True)
        except Exception:
            if state.get('error'):
                raise RuntimeError('progress reader failed') from state['error']
            raise
        observations = state['observations']
        if not any(all(b > a for a, b in zip(first, last))
                   for first in observations for last in observations):
            raise AssertionError('capture, analysis and encode did not all advance while encode was active')
        proc = state['proc']
        if proc is None or proc.wait(timeout=180) != 0:
            raise AssertionError('old take encode failed')
        state['log'].close()
        subprocess.run(['python3', str(ROOT / 'desktop/macos/tests/stopped-receipt/verify-encode.py'), str(old), str(encoded)], check=True, timeout=180)
        if sha256(old) != old_hash:
            raise AssertionError('old recording changed')
        env = dict(os.environ, PROGRAM_202='1', ENCODE_202='1', KEEP_REVIEW=str(output / 'review.mp4'))
        subprocess.run(['sh', str(ROOT / 'desktop/macos/tests/stopped-receipt/check.sh'), str(new_receipt), str(new)], cwd=ROOT, env=env, check=True, timeout=180)
        subprocess.run(['python3', str(ROOT / 'desktop/macos/tests/stopped-receipt/verify.py'), str(new), str(output / 'review.mp4'), '--program', '202'], check=True, timeout=180)
        print('PASS overlapping encode and recording; stopped new take opened and encoded to B')
    finally:
        proc = state['proc']
        if proc is not None and proc.poll() is None:
            proc.kill()
            proc.wait()
        if state.get('log') and not state['log'].closed:
            state['log'].close()
        record.drain = original_drain


if __name__ == '__main__':
    main()
