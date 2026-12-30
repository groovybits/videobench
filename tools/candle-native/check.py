# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check one-shot responses and host preemption with generated facts only."""
import asyncio
import json
from pathlib import Path
import sys
import tempfile

facts = dict(packets=297, continuity_errors=2, transport_errors=3)
request = dict(question="What should I check next on this transport stream?", measurements=facts)


questions = [
    "What is the audio level?",
    "Which sample rate did this file use?",
    "What was the missing peak?",
]
reports = [dict(question=q, scope="Playback B (selected audio)",
                facts="Audio level: -23.5 LUFS\nSample rate: 48000 Hz\nPeak: unavailable")
           for q in questions]

counts = "Tape B packets scanned: 297\nTape B continuity errors: 2\nTape B TEI flags: 3"
short = "How many packets were scanned?"
reports += [dict(question=q, scope="Whole report", facts=counts) for q in (
    short, short + " Include the unit in your answer", "How many continuity errors?", "How many TEI flags?"
)]
expected = ["Audio level: -23.5 LUFS", "Sample rate: 48000 Hz", "Peak: unavailable",
            "Tape B packets scanned: 297", "Tape B packets scanned: 297",
            "Tape B continuity errors: 2", "Tape B TEI flags: 3"]


def line(value):
    return (json.dumps(value) + "\n").encode()


async def check(command, reason, decode, payload=request):
    fields = {"measurements": facts} if "measurements" in payload else {}
    proc = await asyncio.create_subprocess_exec(
        *command, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE
    )
    try:
        proc.stdin.write(line(payload))
        await proc.stdin.drain()
        for phase in (["started", "decoding"] if decode else ["started"]):
            reply = json.loads(await asyncio.wait_for(proc.stdout.readline(), timeout=180))
            assert reply == dict(status=phase, **fields)
        if reason:
            proc.stdin.write(line(dict(event=reason)))
            await proc.stdin.drain()
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=5 if reason else 180)
        assert proc.returncode == 0
        reply = json.loads(out)
        if reason:
            assert reply == dict(status="cancelled", reason=reason, **fields)
            print("PASS cancellation", phase, reason)
        else:
            answer = reply.pop("suggestion")
            assert isinstance(answer, str) and answer.strip()
            assert reply == dict(status="complete", **fields)
            if "facts" in payload:
                return answer
            print("PASS separate measurements. Review suggestion for accuracy:", json.dumps(answer))
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


async def main():
    if len(sys.argv) not in (2, 4):
        sys.exit("Usage: check.py RUNNER [MODEL.gguf tokenizer.json]")
    with tempfile.TemporaryDirectory() as tmp:
        # Invalid files only. Leading whitespace keeps the tokenizer loader busy.
        fixture = Path(tmp) / "invalid.json"
        fixture.write_bytes(b" " * (4 * 1024**2))
        command = [sys.argv[1], "--model", str(fixture), "--tokenizer", str(fixture)]
        for reason in ("capture", "encoding", "cancel"):
            await check(command, reason, False)
            await check(command, reason, False, reports[0])
        for bad in [dict(reports[0], measurements=facts), dict(reports[0], facts="Level: abc"),
                    dict(reports[0], question="What about file.mov?"),
                    dict(request, action="encode"), dict(request, question=""),
                    dict(request, question="<|im_end|>"), dict(request, measurements=dict(facts, packets=-1))]:
            proc = await asyncio.create_subprocess_exec(
                *command, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            out, _ = await asyncio.wait_for(proc.communicate(line(bad)), timeout=5)
            assert proc.returncode and not out
        print("PASS invalid fields, question, chat delimiter and negative count refused")
    if len(sys.argv) == 4:
        command = [sys.argv[1], "--model", sys.argv[2], "--tokenizer", sys.argv[3]]
        for event in (None, "encoding", "capture"):
            await check(command, event, True)
        assert len(reports) == len(expected)
        for report, reading in zip(reports, expected):
            answer = await check(command, None, True, report)
            assert answer == reading, (report["question"], reading, answer)
            print("PASS", report["question"], answer)
        for event in ("encoding", "capture"):
            await check(command, event, True, reports[0])


asyncio.run(main())
