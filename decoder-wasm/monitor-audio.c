// SPDX-License-Identifier: LGPL-2.1-or-later
// Included at the end of adapter.c. Audio has independent demux and decoder state.
#ifndef VIDEOBENCH_MONITOR_AUDIO_C
#define VIDEOBENCH_MONITOR_AUDIO_C

#include "libavutil/channel_layout.h"
#include "libavutil/mathematics.h"
#include "libavutil/samplefmt.h"

#define MONITOR_MAX_SAMPLES 1536
#define MONITOR_LIMIT_US (300 * INT64_C(1000000))
#define MONITOR_TS_CLOCK ((AVRational){1, 90000})

static struct {
    AVFormatContext *format;
    AVIOContext *io;
    AVCodecContext *decoder;
    AVPacket *packet;
    AVFrame *frame;
    uint8_t *input;
    int size, position, reads, packets, failure, draining, ended;
    int stride, sync, input_start, input_size;
    int program, video_pid, audio_pid, video_index, audio_index, pictures;
    int sample_rate, channel_count, source_channels, samples;
    int64_t origin_us, anchor_us, anchor_samples, time_us, next_us;
    int16_t pcm[2 * MONITOR_MAX_SAMPLES];
} monitor;

// The raw TS header carries scrambling and transport-error bits that need not
// survive demuxing. Check each read block on packet boundaries, even after seeks.
static int monitor_fill(void) {
    int block = CHUNK / monitor.stride * monitor.stride;
    int begin = monitor.position / block * block;
    int count = FFMIN(block, monitor.size - begin);
    if (++monitor.reads > 65536 || read_at(begin, monitor.input, count) != count)
        return AVERROR(EIO);
    for (int at = monitor.sync; at < count; at += monitor.stride) {
        const uint8_t *header = monitor.input + at;
        if (header[0] != 0x47 || count - at < 4) return AVERROR_INVALIDDATA;
        int pid = ((header[1] & 0x1f) << 8) | header[2];
        if ((pid == monitor.audio_pid || pid == monitor.video_pid) &&
            ((header[1] & 0x80) || (header[3] & 0xc0)))
            return AVERROR_INVALIDDATA;
    }
    monitor.input_start = begin;
    monitor.input_size = count;
    return 0;
}

static int monitor_read(void *opaque, uint8_t *out, int count) {
    (void)opaque;
    if (monitor.failure) return monitor.failure;
    if (monitor.position == monitor.size) return AVERROR_EOF;
    if (count <= 0) return monitor.failure = AVERROR(EIO);
    int offset = monitor.position - monitor.input_start;
    if (offset < 0 || offset >= monitor.input_size) {
        int result = monitor_fill();
        if (result < 0) return monitor.failure = result;
        offset = monitor.position - monitor.input_start;
    }
    count = FFMIN(count, monitor.input_size - offset);
    memcpy(out, monitor.input + offset, count);
    monitor.position += count;
    return count;
}

static int64_t monitor_seek(void *opaque, int64_t at, int whence) {
    (void)opaque;
    whence &= ~AVSEEK_FORCE;
    if (whence == AVSEEK_SIZE) return monitor.size;
    if (at < -monitor.size || at > monitor.size) return AVERROR(EINVAL);
    if (whence == SEEK_CUR) at += monitor.position;
    else if (whence == SEEK_END) at += monitor.size;
    else if (whence != SEEK_SET) return AVERROR(EINVAL);
    if (at < 0 || at > monitor.size) return AVERROR(EINVAL);
    return monitor.position = (int)at;
}

EXPORT(monitor_close) int monitor_close(void) {
    av_frame_free(&monitor.frame);
    av_packet_free(&monitor.packet);
    avcodec_free_context(&monitor.decoder);
    avformat_close_input(&monitor.format);
    if (monitor.io) av_freep(&monitor.io->buffer);
    avio_context_free(&monitor.io);
    av_freep(&monitor.input);
    memset(&monitor, 0, sizeof(monitor));
    return 0;
}

static int monitor_select(int *vi, int *ai) {
    for (unsigned i = 0; i < monitor.format->nb_programs; ++i) {
        const AVProgram *program = monitor.format->programs[i];
        if (program->program_num != monitor.program) continue;
        *vi = *ai = -1;
        for (unsigned j = 0; j < program->nb_stream_indexes; ++j) {
            unsigned index = program->stream_index[j];
            const AVStream *stream = monitor.format->streams[index];
            if (stream->id == monitor.video_pid) {
                if (*vi >= 0) return 0;
                *vi = (int)index;
            }
            if (stream->id == monitor.audio_pid) {
                if (*ai >= 0) return 0;
                *ai = (int)index;
            }
        }
        return *vi >= 0 && *ai >= 0;
    }
    return 0;
}

static int monitor_ac3_51(enum AVCodecID codec, const AVChannelLayout *layout) {
    return codec == AV_CODEC_ID_AC3 && layout->nb_channels == 6 &&
           layout->order == AV_CHANNEL_ORDER_NATIVE &&
           (layout->u.mask == AV_CH_LAYOUT_5POINT1 || layout->u.mask == AV_CH_LAYOUT_5POINT1_BACK);
}

static int monitor_start(void) {
    // Recognize aligned 188-byte TS, 192-byte M2TS and 204-byte TS.
    static const int strides[] = {188, 192, 204};
    uint8_t prefix[5 * 204];
    if (monitor.size < (int)sizeof(prefix)) return AVERROR_INVALIDDATA;
    if (read_at(0, prefix, sizeof(prefix)) != sizeof(prefix)) return AVERROR(EIO);
    for (unsigned i = 0; i < sizeof(strides) / sizeof(strides[0]); ++i) {
        int stride = strides[i], sync = stride == 192 ? 4 : 0;
        int j = 0;
        while (j < 5 && prefix[sync + j * stride] == 0x47) ++j;
        if (j != 5 || monitor.size % stride) continue;
        if (monitor.stride) return AVERROR_INVALIDDATA;
        monitor.stride = stride;
        monitor.sync = sync;
    }
    if (!monitor.stride) return AVERROR_INVALIDDATA;

    monitor.format = avformat_alloc_context();
    monitor.input = av_malloc(CHUNK);
    if (!monitor.format || !monitor.input) return AVERROR(ENOMEM);
    uint8_t *buffer = av_malloc(CHUNK);
    if (!buffer) return AVERROR(ENOMEM);
    monitor.io = avio_alloc_context(buffer, CHUNK, 0, NULL, monitor_read, NULL, monitor_seek);
    if (!monitor.io) {
        av_free(buffer);
        return AVERROR(ENOMEM);
    }
    AVFormatContext *format = monitor.format;
    format->pb = monitor.io;
    format->io_open = deny_open;
    format->flags |= AVFMT_FLAG_CUSTOM_IO;
    format->max_streams = 32;
    format->probesize = 2 * 1024 * 1024;
    format->max_probe_packets = 128;
    format->max_analyze_duration = 1000000;
    format->skip_estimate_duration_from_pts = 1;
    const AVInputFormat *ts = av_find_input_format("mpegts");
    if (!ts) return AVERROR(ENOSYS);
    AVDictionary *options = NULL;
    int result = av_dict_set(&options, "scan_all_pmts", "1", 0);
    if (result >= 0) result = avformat_open_input(&monitor.format, NULL, ts, &options);
    av_dict_free(&options);
    if (result < 0) return result;

    int vi, ai;
    int probed = 0;
    if (!monitor_select(&vi, &ai)) {
        // A later PMT may still be pending when the demuxer finishes its header.
        result = avformat_find_stream_info(format, NULL);
        if (result < 0) return result;
        probed = 1;
        if (!monitor_select(&vi, &ai)) return AVERROR_STREAM_NOT_FOUND;
    }
    for (unsigned i = 0; i < format->nb_streams; ++i)
        if ((int)i != vi && (int)i != ai) format->streams[i]->discard = AVDISCARD_ALL;
    const AVStream *video_stream = format->streams[vi];
    const AVStream *audio_stream = format->streams[ai];
    enum AVCodecID signaled = audio_stream->codecpar->codec_id;
    if (video_stream->codecpar->codec_id != AV_CODEC_ID_MPEG2VIDEO ||
        (signaled != AV_CODEC_ID_MP2 && signaled != AV_CODEC_ID_MP3 && signaled != AV_CODEC_ID_AC3))
        return AVERROR(ENOSYS);

    // Broadcast MPEG audio can be signaled generically in the PMT. Let
    // libavformat's MPEG audio parser resolve the layer before choosing a decoder.
    if (!probed) {
        result = avformat_find_stream_info(format, NULL);
        if (result < 0) return result;
    }
    if (!monitor_select(&monitor.video_index, &monitor.audio_index) ||
        monitor.video_index != vi || monitor.audio_index != ai)
        return AVERROR_INVALIDDATA;
    const AVCodecParameters *params = audio_stream->codecpar;
    if (video_stream->codecpar->codec_id != AV_CODEC_ID_MPEG2VIDEO ||
        (params->codec_id != AV_CODEC_ID_MP2 && params->codec_id != AV_CODEC_ID_AC3) ||
        (params->ch_layout.nb_channels > 2 && !monitor_ac3_51(params->codec_id, &params->ch_layout)) ||
        av_cmp_q(video_stream->time_base, MONITOR_TS_CLOCK) ||
        av_cmp_q(audio_stream->time_base, MONITOR_TS_CLOCK))
        return AVERROR(ENOSYS);
    const AVCodec *decoder = avcodec_find_decoder(params->codec_id);
    if (!decoder) return AVERROR(ENOSYS);
    monitor.decoder = avcodec_alloc_context3(decoder);
    monitor.packet = av_packet_alloc();
    monitor.frame = av_frame_alloc();
    if (!monitor.decoder || !monitor.packet || !monitor.frame) return AVERROR(ENOMEM);
    result = avcodec_parameters_to_context(monitor.decoder, params);
    if (result < 0) return result;
    monitor.decoder->thread_count = 1;
    monitor.decoder->pkt_timebase = MONITOR_TS_CLOCK;
    monitor.decoder->max_samples = FFMAX(2, params->ch_layout.nb_channels) * MONITOR_MAX_SAMPLES;
    monitor.decoder->err_recognition = AV_EF_CRCCHECK | AV_EF_EXPLODE;
    return avcodec_open2(monitor.decoder, decoder, NULL);
}

EXPORT(monitor_open) int monitor_open(int size, int program, int videoPID, int audioPID) {
    if (monitor.size || size <= 0 || size > 256 * 1024 * 1024 ||
        program <= 0 || program > 0xffff || videoPID == audioPID ||
        videoPID < 0x10 || videoPID >= 0x1fff || audioPID < 0x10 || audioPID >= 0x1fff)
        return AVERROR(EINVAL);
    monitor.size = size;
    monitor.program = program;
    monitor.video_pid = videoPID;
    monitor.audio_pid = audioPID;
    monitor.origin_us = monitor.anchor_us = AV_NOPTS_VALUE;
    av_max_alloc(64 * 1024 * 1024);
    int result = monitor_start();
    if (monitor.failure) result = monitor.failure;
    if (result < 0) monitor_close();
    return result;
}

static int monitor_clock(int64_t pts, int64_t *us) {
    // Keep the integer microseconds exactly representable by the browser.
    const int64_t max_ticks = INT64_C(9007199254740991) * 9 / 100;
    if (pts < -max_ticks || pts > max_ticks) return AVERROR_INVALIDDATA;
    *us = av_rescale_q(pts, MONITOR_TS_CLOCK, AV_TIME_BASE_Q);
    if (monitor.origin_us == AV_NOPTS_VALUE || *us < monitor.origin_us)
        monitor.origin_us = *us;
    return 0;
}

static int16_t monitor_float_sample(float sample) {
    if (sample != sample) return 0;
    if (sample >= 1.0f) return INT16_MAX;
    if (sample <= -1.0f) return INT16_MIN;
    float scaled = sample * 32768.0f;
    int rounded = (int)(scaled + (scaled < 0 ? -0.5f : 0.5f));
    return (int16_t)FFMIN(rounded, INT16_MAX);
}

// Stereo listening copy only. Both accepted native masks order planes as
// FL, FR, FC, LFE, then left/right side or back. Omit LFE and normalize
// each row for unity gain with correlated full-scale inputs.
static void monitor_mix_51(const AVFrame *audio, int samples) {
    const float *left = (const float *)audio->extended_data[0];
    const float *right = (const float *)audio->extended_data[1];
    const float *center = (const float *)audio->extended_data[2];
    const float *sl = (const float *)audio->extended_data[4];
    const float *sr = (const float *)audio->extended_data[5];
    const float gain = 0.70710678f;
    const float scale = 1.0f / (1.0f + 2.0f * gain);
    for (int i = 0; i < samples; ++i) {
        monitor.pcm[2 * i] = monitor_float_sample(scale * (left[i] + gain * (center[i] + sl[i])));
        monitor.pcm[2 * i + 1] = monitor_float_sample(scale * (right[i] + gain * (center[i] + sr[i])));
    }
}

static int monitor_output(void) {
    const AVFrame *audio = monitor.frame;
    const AVChannelLayout mono = AV_CHANNEL_LAYOUT_MONO, stereo = AV_CHANNEL_LAYOUT_STEREO;
    int channels = audio->ch_layout.nb_channels, rate = audio->sample_rate;
    int samples = audio->nb_samples;
    if ((audio->flags & AV_FRAME_FLAG_CORRUPT) || audio->decode_error_flags ||
        samples <= 0 || samples > MONITOR_MAX_SAMPLES || rate <= 0 || rate > 48000)
        return AVERROR_INVALIDDATA;
    if (channels > 2) {
        if (!monitor_ac3_51(monitor.decoder->codec_id, &audio->ch_layout) ||
            audio->format != AV_SAMPLE_FMT_FLTP)
            return AVERROR(ENOSYS);
    } else if (av_channel_layout_compare(&audio->ch_layout, &mono) &&
               av_channel_layout_compare(&audio->ch_layout, &stereo)) {
        return AVERROR(ENOSYS);
    }
    if (monitor.sample_rate && (monitor.sample_rate != rate || monitor.source_channels != channels))
        return AVERROR(ENOSYS);

    int64_t start_us;
    if (audio->pts != AV_NOPTS_VALUE) {
        int result = monitor_clock(audio->pts, &start_us);
        if (result < 0) return result;
        monitor.anchor_us = start_us;
        monitor.anchor_samples = 0;
    } else {
        if (monitor.anchor_us == AV_NOPTS_VALUE) return AVERROR_INVALIDDATA;
        start_us = monitor.anchor_us + av_rescale(monitor.anchor_samples, AV_TIME_BASE, rate);
    }
    // Allow 90 kHz timestamp rounding at boundaries, while rejecting overlaps.
    if (monitor.sample_rate && start_us < monitor.next_us - 12) return AVERROR_INVALIDDATA;
    int64_t remaining = MONITOR_LIMIT_US - (start_us - monitor.origin_us);
    if (remaining <= 0) return 0;
    samples = (int)FFMIN(samples, av_rescale_rnd(remaining, rate, AV_TIME_BASE, AV_ROUND_DOWN));
    if (!samples) return 0;

    if (channels == 6) {
        monitor_mix_51(audio, samples);
    } else switch (audio->format) {
    case AV_SAMPLE_FMT_S16:
        memcpy(monitor.pcm, audio->extended_data[0], samples * channels * sizeof(int16_t));
        break;
    case AV_SAMPLE_FMT_S16P:
    case AV_SAMPLE_FMT_FLTP:
        for (int c = 0; c < channels; ++c) {
            const uint8_t *plane = audio->extended_data[c];
            for (int i = 0; i < samples; ++i)
                monitor.pcm[i * channels + c] = audio->format == AV_SAMPLE_FMT_S16P
                    ? ((const int16_t *)plane)[i] : monitor_float_sample(((const float *)plane)[i]);
        }
        break;
    default:
        return AVERROR(ENOSYS);
    }
    monitor.anchor_samples += samples;
    monitor.time_us = start_us;
    monitor.next_us = monitor.anchor_us + av_rescale(monitor.anchor_samples, AV_TIME_BASE, rate);
    monitor.sample_rate = rate;
    monitor.source_channels = channels;
    monitor.channel_count = FFMIN(channels, 2);
    monitor.samples = samples;
    return (int)(uintptr_t)monitor.pcm;
}

EXPORT(monitor_time_us) double monitor_time_us(void) { return (double)monitor.time_us; }
EXPORT(monitor_rate) int monitor_rate(void) { return monitor.sample_rate; }
EXPORT(monitor_channels) int monitor_channels(void) { return monitor.channel_count; }
EXPORT(monitor_source_channels) unsigned monitor_source_channels(void) { return monitor.source_channels; }
EXPORT(monitor_samples) int monitor_samples(void) { return monitor.samples; }

EXPORT(monitor_next) int monitor_next(void) {
    monitor.samples = 0;
    if (!monitor.decoder) return AVERROR(EINVAL);
    if (monitor.failure) return monitor.failure;
    if (monitor.ended) return 0;
    for (;;) {
        int result = avcodec_receive_frame(monitor.decoder, monitor.frame);
        if (!result) {
            result = monitor_output();
            av_frame_unref(monitor.frame);
            if (monitor.samples) return result;
            if (result < 0) return monitor.failure = result;
            monitor.ended = 1;
            return 0;
        }
        if (result == AVERROR_EOF) {
            monitor.ended = 1;
            return 0;
        }
        if (result != AVERROR(EAGAIN) || monitor.draining) return monitor.failure = result;
        if (++monitor.packets > 65536) return monitor.failure = AVERROR_INVALIDDATA;
        result = av_read_frame(monitor.format, monitor.packet);
        if (monitor.failure) {
            av_packet_unref(monitor.packet);
            return monitor.failure;
        }
        if (result == AVERROR_EOF) {
            monitor.draining = 1;
            result = avcodec_send_packet(monitor.decoder, NULL);
        } else if (result >= 0) {
            const AVPacket *pkt = monitor.packet;
            int index = pkt->stream_index, vi, ai;
            if (!monitor_select(&vi, &ai) || vi != monitor.video_index || ai != monitor.audio_index)
                result = AVERROR_INVALIDDATA;
            else if (index == vi && ++monitor.pictures >= MAX_FRAMES)
                monitor.ended = 1;
            else if ((index == vi || index == ai) && (pkt->flags & AV_PKT_FLAG_CORRUPT))
                result = AVERROR_INVALIDDATA;
            else if (index == vi && pkt->pts != AV_NOPTS_VALUE) {
                int64_t ignored;
                result = monitor_clock(pkt->pts, &ignored);
            } else if (index == ai) {
                if (monitor.format->streams[ai]->codecpar->codec_id != monitor.decoder->codec_id ||
                    av_packet_get_side_data(pkt, AV_PKT_DATA_ENCRYPTION_INFO, NULL))
                    result = AVERROR_INVALIDDATA;
                else
                    result = avcodec_send_packet(monitor.decoder, pkt);
            }
        }
        av_packet_unref(monitor.packet);
        if (result < 0) return monitor.failure = result;
        if (monitor.ended) return 0;
    }
}

#endif
