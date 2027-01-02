# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise the standalone Mac importer against the verified synthetic matrix."""
import argparse
from array import array
from collections import Counter
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
SOURCES = ("SelectedFile", "MovieReader", "VMAFJob", "TransportMovie")


def command(args, timeout=60):
    run = subprocess.run(args, check=True, capture_output=True, timeout=timeout)
    return run.stdout


def diagnostic(error):
    if isinstance(error, subprocess.CalledProcessError):
        detail = (error.stderr or b"").decode(errors="replace").strip()
        return f"{Path(error.cmd[0]).name} exited {error.returncode}: {detail[-1800:]}"
    if isinstance(error, subprocess.TimeoutExpired):
        return f"{Path(error.cmd[0]).name} timed out after {error.timeout}s"
    return str(error)


def finding(kind, check, reason):
    return dict(kind=kind, check=check, reason=reason)


def expect(result, check, actual, expected):
    if actual != expected:
        result["findings"].append(finding("product", check, f"got {actual!r}, expected {expected!r}"))


def compare_series(result, check, actual, expected, tolerance):
    expect(result, check + " count", len(actual), len(expected))
    for i, (a, b) in enumerate(zip(actual, expected)):
        if a is None or abs(a - b) > tolerance:
            result["findings"].append(finding(
                "product", check, f"index {i}: got {a!r}, expected {b:.6f} ± {tolerance:g}"))
            break


def digest(path):
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def fixture(reference, case):
    name = case["file"]
    if Path(name).name != name or not name.endswith(".ts"):
        raise ValueError("invalid synthetic fixture filename")
    path = reference.parent / name
    if path.stat().st_size != case["bytes"] or digest(path) != case["sha256"]:
        raise ValueError(f"reference size or SHA-256 mismatch for {name}")
    return path


def ratio(value):
    return Fraction(value.replace(":", "/"))


def decode(ffmpeg, path, selector, *args):
    return command([ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                    "-threads", "2", "-i", path, "-map", f"0:{selector}", *args, "-"])


def verify_audio(result, case, path, review, ffmpeg, audio, packets, video_start):
    codec = case["audio_codec"]
    expect(result, "review audio track count", len(audio), int(codec is not None))
    if not codec or len(audio) != 1:
        return
    track = audio[0]
    actual_codec = track["codec_name"]
    expect(result, "review audio codec", actual_codec, "aac" if codec == "mp2" else codec)
    channels = case["audio_channels"]
    expect(result, "review audio channels", track.get("channels"), channels)
    expect(result, "review audio sample rate", track.get("sample_rate"), "48000")

    actual = [p - video_start for p in packets.get(track["index"], [])]
    source_offset = case["decoded_audio_offset_ms"] / 1000
    if codec == "mp2":
        # MP2 contributes 1152 samples per packet. An extra AAC packet primes
        # the encoder before the first packet on the source sample clock.
        count = 1 + (len(case["audio_pts"]) * 1152 + 1023) // 1024
        expected = [source_offset + (i - 1) * 1024 / 48000 for i in range(count)]
    else:
        expected = [p - case["video_pts"][0] for p in case["audio_pts"]]
    compare_series(result, "audio packet PTS relative to video (s)", actual, expected, .001)
    index = int(codec == "mp2")
    if len(actual) > index:
        offset_ms = actual[index] * 1000
        result["audio_offset_ms"] = round(offset_ms, 3)
        result["reference_audio_offset_ms"] = case["decoded_audio_offset_ms"]
        result["nominal_audio_offset_ms"] = case["expected_audio_offset_ms"]
        compare_series(result, "nominal playback audio offset (ms)", [offset_ms],
                       [case["expected_audio_offset_ms"]], 40)

    if codec in ("aac", "ac3") and actual_codec == codec:
        args = ("-c:a", "copy", "-f", "adts" if codec == "aac" else "ac3")
        expect(result, "selected audio payload preserved",
               decode(ffmpeg, path, case["audio_selector"], *args)
               == decode(ffmpeg, review, "a:0", *args), True)

    samples = array("h")
    samples.frombytes(decode(ffmpeg, review, "a:0", "-ar", "48000", "-c:a", "pcm_s16le", "-f", "s16le"))
    if sys.byteorder != "little":
        samples.byteswap()
    tones = []
    if track.get("channels") == channels:
        for i in range(channels):
            channel = samples[4800 * channels + i:48000 * channels:channels]
            hz = None
            if len(channel) >= 40000 and max(map(abs, channel)) >= 100:
                hz = sum(a <= 0 < b for a, b in zip(channel, channel[1:])) * 48000 / len(channel)
            tones.append(hz)
        compare_series(result, "decoded audio tone per channel (Hz)", tones, case["audio_tones_hz"], 5)
    result["decoded_tones_hz"] = tones


def verify_review(result, case, native, path, review, tools):
    ffmpeg, ffprobe = tools
    data = json.loads(command([ffprobe, "-v", "error", "-protocol_whitelist", "file",
        "-show_entries", "stream=index,codec_type,codec_name,channels,sample_rate,width,height,"
        "display_aspect_ratio,field_order:packet=stream_index,pts_time", "-of", "json", review]))
    streams = data.get("streams", [])
    videos = [s for s in streams if s["codec_type"] == "video"]
    expect(result, "review video track count", len(videos), 1)
    if len(videos) != 1:
        return
    video = videos[0]
    expect(result, "review video codec", video.get("codec_name"), "h264")
    expect(result, "review output scan", video.get("field_order"), "progressive")
    expect(result, "review coded raster", (video.get("width"), video.get("height")),
           (case["width"], case["height"]))
    expect(result, "review DAR", video.get("display_aspect_ratio"), case["display_aspect_ratio"])
    packets = {}
    for packet in data.get("packets", []):
        if "pts_time" not in packet:
            result["findings"].append(finding("product", "review PTS", "Packet has no PTS"))
            continue
        packets.setdefault(packet["stream_index"], []).append(float(packet["pts_time"]))
    video_pts = packets.get(video["index"], [])
    if video_pts:
        if native["timesUs"]:
            compare_series(result, "MovieReader absolute PTS (s)",
                           [t / 1e6 for t in native["timesUs"]], video_pts, .000012)
        expected = expected_video_pts(case)
        compare_series(result, "review video PTS relative to first picture (s)",
                       [t - video_pts[0] for t in video_pts], expected, .000008)
        verify_audio(result, case, path, review, ffmpeg,
                     [s for s in streams if s["codec_type"] == "audio"], packets, video_pts[0])
    else:
        result["findings"].append(finding("product", "review PTS", "No video packet timestamps"))


def expected_video_pts(case):
    pts = case["video_pts"]
    second_field = float(1 / (2 * ratio(case["rate"])))
    offsets = (0,) if case["field_order"] == "progressive" else (0, second_field)
    return [t - pts[0] + offset for t in pts for offset in offsets]


def verify_case(result, case, path, output, executable, tools):
    request = dict(program=case["selected_program"], videoPID=int(case["selected_video_pid"], 16),
                   audioPID=int(case["selected_audio_pid"], 16) if case["selected_audio_pid"] else None,
                   audioCodec=case.get("audio_codec"), height=case.get("height", 480),
                   reject=case["expected"] == "reject")
    native = json.loads(command([executable, path, output, json.dumps(request)], timeout=180))
    result["findings"].extend(native["findings"])
    if request["reject"]:
        if not result["findings"]:
            expect(result, "MPEG-1 unsupported-track rejection", native["rejected"], True)
        result["rejected"] = native["rejected"]
        return
    for key in ("program", "videoPID", "audioPID"):
        result[key] = native.get(key)
        if "program" in native:
            expect(result, "selected " + key, native.get(key), request[key])

    downloaded = output / path.name
    if downloaded.is_file():
        result["download_sha256"] = digest(downloaded)
        expect(result, "original TS download digest", result["download_sha256"], case["sha256"])
    if native.get("displayHeight"):
        width, height = native["displayWidth"], native["displayHeight"]
        dar = ratio(case["display_aspect_ratio"])
        result["display_dimensions"] = [width, height]
        compare_series(result, "MovieReader display width from DAR (pixels)", [width], [float(height * dar)], .5)

    expected = expected_video_pts(case)
    result["decoded_frames"] = len(native["timesUs"])
    result["expected_frames"] = len(expected)
    if native["timesUs"]:
        start = native["timesUs"][0]
        compare_series(result, "MovieReader relative PTS (s)",
                       [(t - start) / 1e6 for t in native["timesUs"]], expected, .000008)
        # The verified centers advance three columns per field in temporal
        # order. Swapping field parity exchanges adjacent centers.
        compare_series(result, f"decoded motion ({case['field_order']}) in marker columns",
                       native["centers"], case["decoded_motion_centers"], 1.25)
    elif not result["findings"]:
        result["findings"].append(finding("product", "MovieReader", "No decoded frames"))
    review = output / "review.mp4"
    if review.is_file():
        verify_review(result, case, native, path, review, tools)


def build(directory):
    executable = directory / "importer"
    command(["xcrun", "swiftc", "-target", f"{platform.machine()}-apple-macos14.0",
             "-module-cache-path", directory / "swift-cache",
             *(Path("Sources") / f"{name}.swift" for name in SOURCES),
             HERE / "main.swift", "-o", executable], timeout=180)
    return executable


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--smoke", action="store_true", help="verify reference inventory and fixture digests only")
    parser.add_argument("--anamorphic", action="store_true", help="use the six narrow HD and SD inputs")
    args = parser.parse_args()
    report_path = args.report.resolve()
    reference = args.reference.resolve()
    report = dict(schema="videobench.mac-mpeg2-matrix.v1",
                  mode="fixture-smoke" if args.smoke else "native-import",
                  architecture=platform.machine(), macos=platform.mac_ver()[0],
                  findings=[], cases={})
    report_path.parent.mkdir(parents=True, exist_ok=True)

    def save():
        counts = Counter(case["status"] for case in report["cases"].values())
        report["counts"] = dict(passed=counts["PASS"], failed=counts["FAIL"], pending=counts["PENDING"])
        with tempfile.NamedTemporaryFile(mode="w", dir=report_path.parent, delete=False) as stream:
            json.dump(report, stream, indent=2, allow_nan=False)
            stream.write("\n")
        Path(stream.name).replace(report_path)

    try:
        manifest = json.loads(reference.read_text())
        cases = manifest["cases"]
        inventory = Counter((c["expected"], c["video_codec"]) for c in cases.values())
        wanted = {("play", "mpeg2video"): 23, ("reject", "mpeg1video"): 1}
        if args.anamorphic:
            wanted = {("play", "mpeg2video"): 6}
            if set(cases) != {"1440x1080i25-tff", "1440x1080i25-bff",
                              "1440x1080i2997-tff", "1440x1080i2997-bff",
                              "704x480i-4x3-bff", "704x576i-16x9-tff"}:
                raise ValueError("unexpected anamorphic fixture IDs")
        if (manifest["schema"] != "videobench.mpeg2-playback.v1"
                or inventory != wanted
                or len({c["file"] for c in cases.values()}) != sum(wanted.values())):
            raise ValueError(f"expected the verified matrix {wanted}")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        report["findings"].append(finding("fixture", "reference", diagnostic(error)))
        save()
        return 2

    for name, case in cases.items():
        report["cases"][name] = dict(status="PENDING", expected=case["expected"], findings=[])
    save()
    with tempfile.TemporaryDirectory(prefix="mpeg2-matrix-", dir=report_path.parent) as work:
        work = Path(work)
        setup_error = None
        if not args.smoke:
            try:
                executable = build(work)
            except (OSError, subprocess.SubprocessError) as error:
                setup_error = finding("harness", "build native probe", diagnostic(error))
            else:
                try:
                    tools = command([executable, "--tools"]).decode().splitlines()
                    if len(tools) != 2:
                        raise ValueError("expected the importer's FFmpeg and FFprobe paths")
                    report["tools"] = [command([tool, "-version"]).decode().splitlines()[0] for tool in tools]
                except (OSError, ValueError, IndexError, subprocess.SubprocessError) as error:
                    setup_error = finding("environment", "resolve importer tools", diagnostic(error))

        for name, case in cases.items():
            result = report["cases"][name]
            try:
                path = fixture(reference, case)
            except (OSError, ValueError, KeyError, TypeError) as error:
                result["findings"].append(finding("fixture", "verify input", diagnostic(error)))
            else:
                if setup_error:
                    result["findings"].append(setup_error)
                elif not args.smoke:
                    try:
                        with tempfile.TemporaryDirectory(dir=work) as output:
                            verify_case(result, case, path, Path(output), executable, tools)
                    except subprocess.TimeoutExpired as error:
                        result["findings"].append(finding("environment", "process timeout", diagnostic(error)))
                    except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError) as error:
                        result["findings"].append(finding("harness", "run probe or inspect output", diagnostic(error)))
            result["status"] = "FAIL" if result["findings"] else "PASS"
            save()

    counts = report["counts"]
    print(f"{report['mode']}: {counts['passed']} PASS, {counts['failed']} FAIL; {report_path}")
    if not counts["failed"]:
        return 0
    return 2 if any(f["kind"] != "product" for case in report["cases"].values()
                    for f in case["findings"]) else 1


if __name__ == "__main__":
    sys.exit(run())
