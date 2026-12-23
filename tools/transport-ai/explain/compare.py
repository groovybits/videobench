"""Compare optional local selectors on built-in evidence. No media or user text inputs."""
import argparse
import json
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import time

from fixtures import CASES

LETTERS = "ABCD"
BRIEF = 24
MODES = ("general", "tagging", "similarity")


def item(case):
    choices = [case.variants[int(index)] for index in case.order]
    prompt = (
        f"Pick the clearest accurate answer in at most {BRIEF} words. Preserve uncertainty. "
        "Do not assume facts or causes outside the evidence. Reply with just one letter.\n"
        + case.evidence + "\n"
        + "\n".join(f"{key}. {text}" for key, text in zip(LETTERS, choices))
        + "\nAnswer:"
    )
    return dict(evidence=case.evidence, choices=choices, prompt=prompt)


def select(command, data, gguf=None):
    environment = None
    if gguf is None:
        payload = json.dumps(data).encode()
    else:
        payload = b""
        # Ignore user-wide model presets, tokens and remote server defaults.
        environment = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "LANG") if k in os.environ}
        command = command + [
            "--model", str(gguf), "--offline", "--no-display-prompt", "--log-disable",
            "--temp", "0", "--grammar", "root ::= [ABCD]", "-n", "1", "-p", data["prompt"],
        ]
    try:
        proc = subprocess.run(command, input=payload, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, timeout=45, check=False, env=environment)
    except subprocess.TimeoutExpired:
        return "timeout"
    except OSError:
        return "runner unavailable"
    if proc.returncode:
        return "model unavailable" if gguf is None and proc.returncode == 3 else "runner failure"
    raw = proc.stdout.strip()
    return raw.decode("ascii") if re.fullmatch(rb"[ABCD]", raw) else "invalid output"


def score(case, letter):
    status = case.order[LETTERS.index(letter)]
    text = case.variants[int(status)]
    words = len(text.split())
    grounded = status in "03"
    return dict(choice=letter, facts=status != "1", cautious=status != "2",
                brief=words <= BRIEF, words=words, grounded=grounded,
                accepted=grounded and words <= BRIEF, explanation=text if grounded else None)


def evaluate(name, choose):
    rows = []
    for case in CASES:
        data = item(case)
        started = time.perf_counter()
        answer = choose(case, data)
        ms = round((time.perf_counter() - started) * 1000, 2)
        row = dict(topic=case.topic, ms=ms)
        if len(answer) == 1 and answer in LETTERS:
            row.update(score(case, answer))
        else:
            row.update(error=answer)
        rows.append(row)
        if answer in ("runner unavailable", "model unavailable", "runner failure", "timeout"):
            break
    completed = [row for row in rows if "choice" in row]
    metrics = {key: sum(row[key] for row in completed)
               for key in ("facts", "cautious", "brief", "grounded", "accepted")}
    return dict(selector=name, cases=len(CASES), completed=len(completed),
                median_ms=median(r["ms"] for r in completed) if completed else None,
                **metrics, rows=rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apple-bin", type=Path, help="compiled Apple.swift selector")
    parser.add_argument("--apple", action="append", choices=MODES, default=[])
    parser.add_argument("--llama-bin", type=Path, help="trusted llama.cpp completion executable")
    parser.add_argument("--gguf", action="append", default=[], metavar="LABEL=PATH")
    args = parser.parse_args()
    if bool(args.apple) != bool(args.apple_bin) or bool(args.gguf) != bool(args.llama_bin):
        parser.error("pair each selected model with its local runner")
    if len(args.apple) != len(set(args.apple)) or len(args.gguf) > 8:
        parser.error("select each Apple mode once and at most eight GGUF models")
    runners = {"answer-key": lambda case, data: LETTERS[case.order.index("0")]}
    for mode in args.apple:
        command = [str(args.apple_bin.resolve()), mode]
        runners["apple-" + mode] = lambda case, data, cmd=command: select(cmd, data)
    for option in args.gguf:
        label, sep, path = option.partition("=")
        if not sep or not re.fullmatch("[A-Za-z0-9_-]{1,32}", label) or label in runners:
            parser.error("each GGUF model needs a unique short label")
        model = Path(path).resolve()
        try:
            if model.suffix.lower() != ".gguf" or not model.is_file():
                parser.error("expected an existing local .gguf file")
            with model.open("rb") as source:
                if source.read(4) != b"GGUF":
                    parser.error("bad GGUF header")
        except OSError:
            parser.error("unreadable local GGUF")
        command = [str(args.llama_bin.resolve())]
        runners[label] = lambda case, data, cmd=command, m=model: select(cmd, data, m)
    results = [evaluate(name, runner) for name, runner in runners.items()]
    print(json.dumps(dict(synthetic=True, word_limit=BRIEF, results=results), indent=2))
    return int(any(run["completed"] != len(CASES) for run in results))


if __name__ == "__main__":
    raise SystemExit(main())
