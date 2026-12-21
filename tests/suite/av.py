"""Re-run the frozen A/V comparison on the release checkouts. No input media required."""
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    if not __debug__:
        raise SystemExit('Enable Python assertions')
    checks = Path(os.environ['ph']) / 'crate-test'
    args = [os.environ[name] for name in ('filter', 'cli', 'ff')]
    python = [sys.executable, '-B']
    subprocess.run([*python, '-m', 'unittest', 'test_beta_cases'], cwd=checks, check=True)
    report = json.loads(subprocess.check_output([*python, 'beta_eval.py', *args], cwd=checks))
    assert not report['smoke'] and len(report['cases']) == 24
    assert report['manifest_sha256'] == (checks / 'beta_cases.sha256').read_text().strip()
    assert sum(len(r['forward']['cuts']) for r in report['cases']) == 28
    for row in report['cases']:
        assert not any(row['order_differences'].values()), row['case']
        assert row['forward'] == row['reverse'], row['case']
        for cut in row['forward']['cuts']:
            for delay in cut['delay_ticks'].values():
                assert delay is None or 0 <= delay < cut['until']-cut['at']
    for direction in report['overall'].values():
        for arm, data in direction['scores'].items():
            assert data['eligible'] == data['correct'] + data['missed'] == 1888
            assert data['wrong_time'] == 0, arm
    print(json.dumps(report['overall']['forward'], sort_keys=True), flush=True)
    subprocess.run([*python, 'check_file_holdout.py', *args], cwd=checks, check=True)


if __name__ == '__main__':
    main()
