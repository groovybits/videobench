#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run the audio ABI against synthetic TS using native FFmpeg (with libmp3lame)."""
import json
from pathlib import Path
import shlex
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
HARNESS = r"""
#include "adapter.c"
#include "monitor-audio.c"
#include <assert.h>
#include <stdlib.h>

static FILE *input;
static int length, short_read;

int read_at(int offset, uint8_t *dest, int count) {
    assert(offset >= 0 && count > 0 && count <= CHUNK && offset <= length - count);
    if (short_read && count > 5 * 204) return count - 1;
    assert(!fseek(input, offset, SEEK_SET));
    return (int)fread(dest, 1, count, input);
}

// AC-3 streams can decode to the same layout regardless of encoder input.
// Exercise both native plane orders and ambiguous metadata directly.
static void check_mix(AVChannelLayout layout) {
    monitor.decoder = avcodec_alloc_context3(NULL);
    AVFrame *frame = monitor.frame = av_frame_alloc();
    assert(monitor.decoder && frame);
    frame->sample_rate = 48000;
    frame->nb_samples = 7;
    frame->format = AV_SAMPLE_FMT_FLTP;
    frame->pts = 0;
    frame->ch_layout = layout;
    assert(!av_frame_get_buffer(frame, 0));
    for (int c = 0; c < 6; ++c) {
        float *plane = (float *)frame->extended_data[c];
        for (int i = 0; i < 6; ++i) plane[i] = i == c ? 0.5f : 0;
        plane[6] = -0.5f;
    }
    monitor.decoder->codec_id = AV_CODEC_ID_MP2;
    assert(monitor_output() == AVERROR(ENOSYS));
    monitor.decoder->codec_id = AV_CODEC_ID_AC3;
    frame->ch_layout = (AVChannelLayout){ .order = AV_CHANNEL_ORDER_UNSPEC, .nb_channels = 6 };
    assert(monitor_output() == AVERROR(ENOSYS));
    frame->ch_layout = layout;
    assert(monitor_output() == (int)(uintptr_t)monitor.pcm);
    assert(monitor_source_channels() == 6 && monitor_channels() == 2 && monitor_samples() == 7);
    const int16_t expected[] = {
        6786, 0, 0, 6786, 4799, 4799, 0, 0, 4799, 0, 0, 4799, -16384, -16384
    };
    assert(!memcmp(monitor.pcm, expected, sizeof(expected)));
    assert(!monitor_close() && !monitor_source_channels());
}

int main(int argc, char **argv) {
    if (argc == 1) {
        check_mix((AVChannelLayout)AV_CHANNEL_LAYOUT_5POINT1);
        check_mix((AVChannelLayout)AV_CHANNEL_LAYOUT_5POINT1_BACK);
        return 0;
    }
    assert(argc == 6);
    av_log_set_level(AV_LOG_QUIET);
    input = fopen(argv[1], "rb");
    assert(input && !fseek(input, 0, SEEK_END));
    length = (int)ftell(input);
    int program = atoi(argv[2]), video = atoi(argv[3]), audio = atoi(argv[4]);
    short_read = !strcmp(argv[5], "short");
    assert(monitor_open(256 * 1024 * 1024 + 1, program, video, audio) < 0);
    int result = monitor_open(length, program, video, audio);
    if (result < 0) {
        if (!argv[5][0]) fprintf(stderr, "monitor_open: %s\n", av_err2str(result));
        assert(argv[5][0]);
        short_read = 0;
        int reopened = monitor_open(length, program, video, audio);
        assert(!strcmp(argv[5], "short") ? reopened == 0 : reopened == result);
        assert(!monitor_close());
        return 0;
    }

    assert(monitor_open(length, program, video, audio) < 0);
    int chunks = 0;
    for (;;) {
        result = monitor_next();
        int count = monitor_samples();
        if (!count) break;
        // On native hosts the ABI's 32-bit address can truncate a pointer.
        assert(result == (int)(uintptr_t)monitor.pcm);
        int channels = monitor_channels(), peaks[2] = {0, 0};
        assert(++chunks <= 13000 && count <= MONITOR_MAX_SAMPLES);
        assert(channels == 1 || channels == 2);
        for (int s = 0; s < count; ++s) {
            for (int c = 0; c < channels; ++c) {
                int magnitude = abs(monitor.pcm[s * channels + c]);
                if (magnitude > peaks[c]) peaks[c] = magnitude;
            }
        }
        printf("%.0f %d %d %d %d %d %u\n", monitor_time_us(),
               monitor_rate(), channels, count, peaks[0], peaks[1], monitor_source_channels());
    }
    if (result < 0) {
        if (!argv[5][0]) fprintf(stderr, "monitor_next: %s\n", av_err2str(result));
        assert(argv[5][0] && monitor_next() == result);
    } else {
        assert(!argv[5][0] && chunks && monitor_next() == 0);
    }
    assert(!monitor_close() && !monitor_close());
    assert(monitor_samples() == 0 && monitor_rate() == 0 && monitor_channels() == 0);
    assert(monitor_next() < 0);
    fclose(input);
    return 0;
}
"""


def run(*args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True, timeout=40).stdout


def fixture(path):
    run(
        "ffmpeg", "-nostdin", "-v", "error",
        "-itsoffset", "0.18", "-f", "lavfi", "-i", "color=s=64x64:r=25:d=1.2",
        "-itsoffset", "0.38", "-f", "lavfi", "-i", "sine=r=44100:d=0.9",
        "-f", "lavfi", "-i",
        "aevalsrc=0.1*sin(2*PI*440*t)|0.4*sin(2*PI*930*t):s=48000:d=0.8",
        "-f", "lavfi", "-i", "sine=d=0.9",
        "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "0:v", "-map", "3:a", "-map", "1:a",
        "-c:v", "mpeg2video", "-bf", "2", "-c:a:0", "mp2", "-c:a:1", "ac3", "-c:a:2", "aac",
        "-c:a:3", "mp2",
        "-program", "program_num=42:st=0:st=1:st=2:st=4", "-program", "program_num=77:st=3:st=5",
        "-f", "mpegts", str(path),
    )


def probe(path, pid):
    output = run(
        "ffprobe", "-v", "error", "-select_streams", f"i:{pid}",
        "-show_frames", "-show_entries", "frame=pts,nb_samples", "-of", "json", str(path),
    )
    return json.loads(output)["frames"]


def long_fixture(path, rate, duration):
    run("ffmpeg", "-nostdin", "-v", "error",
        "-f", "lavfi", "-i", f"color=s=16x16:r={rate}:d={duration}",
        "-f", "lavfi", "-i", f"sine=r=32000:d={duration}",
        "-c:v", "mpeg2video", "-c:a", "mp2", "-b:a", "32k", "-muxdelay", "0", str(path))


def read_chunks(harness, path, program, video, audio):
    return [tuple(map(int, row.split())) for row in
            run(str(harness), str(path), str(program), str(video), str(audio), "").splitlines()]


def main():
    with tempfile.TemporaryDirectory(prefix="monitor-test-") as temp:
        root = Path(temp)
        source = root / "monitor.c"
        source.write_text(HARNESS)
        harness = root / "monitor"
        libs = shlex.split(run("pkg-config", "--cflags", "--libs", "libavformat", "libavcodec", "libavutil"))
        run("cc", "-std=c11", "-O2", "-Werror", "-Wno-attributes",
            "-I", str(ROOT), str(source), *libs, "-o", str(harness))
        run(str(harness))

        path = root / "multi.ts"
        fixture(path)
        first_video_us = round(int(probe(path, 256)[0]["pts"]) * 100 / 9)
        for pid, rate, channels in ((257, 44100, 1), (258, 48000, 2)):
            rows = read_chunks(harness, path, 42, 256, pid)
            expected = probe(path, pid)
            assert len(rows) == len(expected)
            offset = rows[0][0] - first_video_us
            assert (offset > 100_000 if pid == 257 else offset < -100_000)
            for (pts_us, hz, ch, count, _, _, source_ch), frame in zip(rows, expected):
                assert source_ch == channels
                assert (pts_us, hz, ch, count) == (
                    round(int(frame["pts"]) * 100 / 9), rate, channels, frame["nb_samples"])
            assert max(row[4] for row in rows) > 2000
            if channels == 2:
                assert max(row[5] for row in rows) > 2 * max(row[4] for row in rows)

        for program, video, audio in ((1, 256, 257), (77, 259, 257), (42, 259, 257),
                                      (42, 256, 259), (42, 256, 260), (42, 256, 261)):
            run(str(harness), str(path), str(program), str(video), str(audio), "reject")
        assert read_chunks(harness, path, 77, 259, 261)
        run(str(harness), str(path), "42", "256", "257", "short")

        data = bytearray(path.read_bytes())
        baseline = read_chunks(harness, path, 42, 256, 257)
        for prefix, suffix in ((4, 0), (0, 16)):
            framed = root / f"packets-{188 + prefix + suffix}.ts"
            framed.write_bytes(b"".join(
                bytes(prefix) + data[i:i + 188] + bytes(suffix) for i in range(0, len(data), 188)
            ))
            assert read_chunks(harness, framed, 42, 256, 257) == baseline

        for i in range(0, len(data), 188):
            pid = ((data[i + 1] & 0x1f) << 8) | data[i + 2]
            if pid == 257:
                data[i + 3] |= 0x80
        scrambled = root / "scrambled.ts"
        scrambled.write_bytes(data)
        run(str(harness), str(scrambled), "42", "256", "257", "reject")
        assert read_chunks(harness, scrambled, 42, 256, 258)

        surround = root / "surround.ts"
        run("ffmpeg", "-nostdin", "-v", "error",
            "-f", "lavfi", "-i", "color=s=64x64:r=25:d=0.5",
            "-f", "lavfi", "-i", "aevalsrc=0|0|0.5*sin(2*PI*440*t)|0|0|0:c=5.1:s=48000:d=0.5",
            "-c:v", "mpeg2video", "-c:a", "ac3", str(surround))
        rows = read_chunks(harness, surround, 1, 256, 257)
        assert rows and all(row[1:4] == (48000, 2, 1536) and row[6] == 6 for row in rows)
        assert max(row[4] for row in rows) > 4000 and all(row[4] == row[5] for row in rows)

        for codec, layout in (("ac3", "5.0"), ("eac3", "stereo"), ("libmp3lame", "stereo")):
            unsupported = root / f"{codec}.ts"
            run("ffmpeg", "-nostdin", "-v", "error",
                "-f", "lavfi", "-i", "color=s=64x64:r=25:d=0.5",
                "-f", "lavfi", "-i", f"anullsrc=cl={layout}:r=48000:d=0.5",
                "-c:v", "mpeg2video", "-c:a", codec, str(unsupported))
            run(str(harness), str(unsupported), "1", "256", "257", "reject")

        for video_rate, duration, limit in ((50, 85, 4096 / 50), (10, 302, 300)):
            long_path = root / f"cap-{video_rate}.ts"
            long_fixture(long_path, video_rate, duration)
            rows = read_chunks(harness, long_path, 1, 256, 257)
            elapsed = (rows[-1][0] - rows[0][0]) / 1_000_000 + rows[-1][3] / rows[-1][1]
            assert abs(elapsed - limit) < 0.2, (elapsed, limit)

    print("monitor audio native regression passed")


if __name__ == "__main__":
    main()
