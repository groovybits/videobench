#!/usr/bin/env python3
"""Replay the two independent RC1 sources offline, with the release scoring rules."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from unittest.mock import patch

BENCHMARK = "813973fc0d29c54159e30312e58c1667c53cb984"
MANIFEST = "ca90c4240bbd1fc394e74e7280d4007877cd8e987251910564bae891b960af49"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def measure(folder, expected):
    """Use the original coordinates even on a reverse input run."""
    require({p.name for p in folder.iterdir()} == {"run.json"} |
            {name + ".json" for name in expected}, "Incomplete review or extra files")
    totals = {d: Counter() for d in ("forward", "reverse")}
    order_changes = 0
    for name in expected:
        row = json.loads((folder / (name + ".json")).read_bytes())
        require(row["split"] == "reserve" and row["source"] + "." + row["case"] == name,
                "Wrong split or case")
        truth = set(map(tuple, row["unique"]))
        require(len(truth) == len(row["unique"]), "Duplicate truth")
        eligible = {j for _, j in truth}
        maps = []
        for order, counts in totals.items():
            seq = row["maps"][order]["regional"]
            pairs = set(map(tuple, seq))
            maps.append(pairs)
            require(len(pairs) == len(seq), "Duplicate pair")
            correct = len(truth & pairs)
            wrong = sum(j in eligible for _, j in pairs - truth)
            extras = len(pairs - truth) - wrong
            scored = row["scores"][order]["regional"]
            require((len(truth), correct, len(seq)) ==
                    (scored["eligible"], scored["correct"], scored["accepted"]),
                    "Eligibility or score mismatch")
            counts.update(cases=1, eligible=len(truth), correct=correct, wrong=wrong,
                          extras=extras, missed=len(truth) - correct - wrong,
                          empty=int(bool(truth) and not pairs), target_cases=int(bool(truth)))
        order_changes += len(maps[0] ^ maps[1])
    return dict(**totals, order_changes=order_changes)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for option in ("benchmark", "build", "cache", "out"):
        ap.add_argument("--" + option, required=True, type=Path)
    ap.add_argument("--floor-gib", type=int, default=16)
    args = ap.parse_args()
    require(args.floor_gib >= 0, "Negative floor")
    root = args.benchmark.resolve(strict=True)

    def git(*cmd):
        return subprocess.check_output(["git", "-C", root, *cmd], text=True).strip()

    require(git("rev-parse", "HEAD:benchmark") == BENCHMARK and
            not git("status", "--porcelain", "--", "."), "Use the pinned, clean benchmark")
    require(hashlib.sha256((root / "sources.json").read_bytes()).hexdigest() == MANIFEST,
            "Source manifest changed")
    sys.path.insert(0, str(root / "experiments/beta3"))
    import release_replay as rr

    bench = rr.bench
    rows = [r for r in bench.SOURCES if r["split"] == "reserve"]
    require(len(rows) == 2 and {r["id"] for r in rows} == {"coastguard", "hall_monitor"},
            "Expected two independent sources")
    names = [r["id"] + "." + case for r in rows for case in rr.cases(r)]
    require(len(names) == len(set(names)) == 68, "Wrong independent scope")
    tools = {"regional": [(args.build / k).resolve(strict=True) for k in ("framealign", "ffmpeg")]}
    fingerprint = bench.fingerprint
    meta = dict(tree=BENCHMARK, manifest=MANIFEST, python=platform.python_version(),
                numpy=bench.np.__version__, runner=rr.m.sha(Path(__file__)),
                encoders=[fingerprint(Path(shutil.which(k))) for k in ("ffmpeg", "ffprobe")],
                matchers=[fingerprint(p) for p in tools["regional"]])
    args.out = args.out.resolve()
    args.out.mkdir(exist_ok=True)
    folder = args.out / "independent"
    args.source = None
    for row in rows:
        require(row["other"] != row["id"] and row["other"] in {r["id"] for r in rows},
                "Foreign source outside independent review")
        rr.m.source(row, args.cache, args.out, True, args.floor_gib * 2**30)
    with patch.object(bench, "recipes", rr.cases):
        rr.batch(args, tools, folder, rows, meta)
    require(meta["matchers"] == [fingerprint(p) for p in tools["regional"]], "Changed build")
    print(json.dumps(measure(folder, names), sort_keys=True))


if __name__ == "__main__":
    main()
