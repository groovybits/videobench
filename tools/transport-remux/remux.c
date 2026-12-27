// SPDX-License-Identifier: LGPL-2.1-or-later
#include "remux.h"
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <libavformat/avformat.h>
#include <libavutil/common.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>

enum { MAX_AUDIO_TRACKS = 3 };

typedef struct {
    int (*requested)(void *);
    void *opaque;
    int stopped;
} Cancellation;

static int check_cancel(Cancellation *c)
{
    if (!c->stopped && c->requested && c->requested(c->opaque))
        c->stopped = 1;
    return c->stopped ? AVERROR_EXIT : 0;
}

typedef struct {
    const uint8_t *source;
    uint8_t *dest;
    size_t limit, pos;
    Cancellation *cancel;
} Buffer;

static int read_bytes(void *opaque, uint8_t *dst, int n)
{
    Buffer *b = opaque;
    if (check_cancel(b->cancel) < 0) return AVERROR_EXIT;
    if (b->pos == b->limit) return AVERROR_EOF;
    size_t count = FFMIN((size_t)n, b->limit - b->pos);
    memcpy(dst, b->source + b->pos, count);
    b->pos += count;
    return (int)count;
}

static int64_t seek_bytes(void *opaque, int64_t off, int whence)
{
    Buffer *b = opaque;
    if (check_cancel(b->cancel) < 0) return AVERROR_EXIT;
    whence &= ~AVSEEK_FORCE;
    if (whence == AVSEEK_SIZE) return b->limit;
    int64_t base = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? (int64_t)b->pos :
                   whence == SEEK_END ? (int64_t)b->limit : -1;
    if (base < 0 || off < -base || off > (int64_t)b->limit - base)
        return AVERROR(EINVAL);
    b->pos = base + off;
    return base + off;
}

static int write_bytes(void *opaque, const uint8_t *src, int n)
{
    Buffer *b = opaque;
    if (check_cancel(b->cancel) < 0) return AVERROR_EXIT;
    if ((size_t)n > b->limit - b->pos) return AVERROR(ENOSPC);
    memcpy(b->dest + b->pos, src, n);
    b->pos += n;
    return n;
}

static AVIOContext *make_io(Buffer *b)
{
    uint8_t *buf = av_malloc(32768);
    if (!buf) return NULL;
    AVIOContext *io = avio_alloc_context(buf, 32768, !!b->dest, b,
        b->source ? read_bytes : NULL, b->dest ? write_bytes : NULL,
        b->source ? seek_bytes : NULL);
    if (!io) av_free(buf);
    return io;
}

static void release_io(AVIOContext **io)
{
    if (*io) av_freep(&(*io)->buffer);
    avio_context_free(io);
}

static int deny_open(AVFormatContext *ctx, AVIOContext **io, const char *url,
                     int flags, AVDictionary **opts)
{
    (void)ctx; (void)io; (void)url; (void)flags; (void)opts;
    return AVERROR(EPERM);
}

#define TRY(expr) do { rc = (expr); if (rc < 0) goto end; } while (0)
#define VALID(cond) do { if (!(cond)) { rc = AVERROR_INVALIDDATA; goto end; } } while (0)

int vb_mp4_to_ts(const uint8_t *mp4, size_t length, uint8_t *ts,
                 size_t capacity, size_t *written)
{
    return vb_mp4_to_ts_cancelable(mp4, length, ts, capacity, written, NULL, NULL);
}

int vb_mp4_to_ts_cancelable(const uint8_t *mp4, size_t length, uint8_t *ts,
                            size_t capacity, size_t *written,
                            int (*should_cancel)(void *), void *opaque)
{
    if (!written) return AVERROR(EINVAL);
    *written = 0;
    if (!mp4 || !ts || !capacity || length < 16 || length > 256u*1024*1024 ||
        capacity > 512u*1024*1024 || memcmp(mp4 + 4, "ftyp", 4))
        return AVERROR(EINVAL);
    if (memcmp(mp4 + 8, "iso", 3) && memcmp(mp4 + 8, "mp41", 4) &&
        memcmp(mp4 + 8, "mp42", 4) && memcmp(mp4 + 8, "avc1", 4))
        return AVERROR_INVALIDDATA;
    Cancellation cancel = {should_cancel, opaque, 0};
    if (check_cancel(&cancel) < 0) return AVERROR_EXIT;
    Buffer in = {mp4, NULL, length, 0, &cancel}, out = {NULL, ts, capacity, 0, &cancel};
    AVIOContext *reader = make_io(&in), *writer = make_io(&out);
    AVFormatContext *src = avformat_alloc_context(), *dst = NULL;
    AVPacket *pkt = av_packet_alloc();
    int rc = AVERROR(ENOMEM), video = -1;
    int64_t seen[1 + MAX_AUDIO_TRACKS] = {0};
    if (!src || !reader || !writer || !pkt) goto end;
    src->max_streams = 1 + MAX_AUDIO_TRACKS;
    src->pb = reader;
    src->flags |= AVFMT_FLAG_CUSTOM_IO;
    src->io_open = deny_open;
    const AVInputFormat *mov = av_find_input_format("mov");
    VALID(mov);
    TRY(avformat_open_input(&src, NULL, mov, NULL));
    TRY(check_cancel(&cancel));
    VALID(src->nb_streams >= 1 && src->nb_streams <= FF_ARRAY_ELEMS(seen) && !src->nb_chapters);
    for (unsigned i = 0; i < src->nb_streams; i++) {
        const AVStream *st = src->streams[i];
        const AVCodecParameters *p = st->codecpar;
        VALID(st->nb_frames > 0 && st->time_base.num > 0 && st->time_base.den > 0 &&
              !(st->disposition & AV_DISPOSITION_ATTACHED_PIC) && p->extradata && p->extradata_size > 0 &&
              !av_packet_side_data_get(p->coded_side_data, p->nb_coded_side_data,
                                       AV_PKT_DATA_DISPLAYMATRIX) &&
              !av_dict_get(st->metadata, "rotate", NULL, 0));
        if (p->codec_type == AVMEDIA_TYPE_VIDEO) {
            /* Accept only indexed sample entries with out-of-band headers.
             * FFmpeg's Annex B filters validate their parameter arrays. */
            const int avc = p->codec_id == AV_CODEC_ID_H264 &&
                            p->codec_tag == MKTAG('a','v','c','1') &&
                            p->extradata_size >= 7;
            const int hevc = p->codec_id == AV_CODEC_ID_HEVC &&
                             p->codec_tag == MKTAG('h','v','c','1') &&
                             p->extradata_size > 23 && p->extradata[22] > 0;
            VALID(video < 0 && (avc || hevc) && p->extradata[0] == 1);
            video = i;
        } else {
            VALID(p->codec_type == AVMEDIA_TYPE_AUDIO && p->codec_id == AV_CODEC_ID_AAC &&
                  p->codec_tag == MKTAG('m','p','4','a'));
        }
    }
    VALID(video >= 0);
    TRY(avformat_alloc_output_context2(&dst, NULL, "mpegts", NULL));
    dst->pb = writer;
    dst->io_open = deny_open;
    /* The TS muxer requests AVC or HEVC Annex B framing and wraps raw AAC in ADTS. */
    dst->flags |= AVFMT_FLAG_CUSTOM_IO | AVFMT_FLAG_AUTO_BSF;
    dst->avoid_negative_ts = AVFMT_AVOID_NEG_TS_MAKE_NON_NEGATIVE;
    dst->max_delay = 0;
    TRY(av_opt_set_int(dst->priv_data, "mpegts_service_id", 101, 0));
    TRY(av_opt_set_int(dst->priv_data, "mpegts_pmt_start_pid", 4096, 0));
    TRY(av_opt_set_int(dst->priv_data, "pcr_period", 20, 0));
    TRY(av_dict_set(&dst->metadata, "service_name", "VideoBench", 0));
    TRY(av_dict_set(&dst->metadata, "service_provider", "Perception Studio", 0));
    /* Keep input stream indices intact even when audio precedes the video. */
    int next_audio_pid = 257;
    for (unsigned i = 0; i < src->nb_streams; i++) {
        AVStream *track = avformat_new_stream(dst, NULL);
        if (!track) { rc = AVERROR(ENOMEM); goto end; }
        track->id = (int)i == video ? 256 : next_audio_pid++;
        track->time_base = (AVRational){1,90000};
        TRY(avcodec_parameters_copy(track->codecpar, src->streams[i]->codecpar));
        track->codecpar->codec_tag = 0;
        const AVDictionaryEntry *lang = av_dict_get(src->streams[i]->metadata, "language", NULL, 0);
        if (lang) TRY(av_dict_set(&track->metadata, "language", lang->value, 0));
    }
    TRY(avformat_write_header(dst, NULL));
    while ((rc = av_read_frame(src, pkt)) >= 0) {
        TRY(check_cancel(&cancel));
        unsigned idx = pkt->stream_index;
        VALID(idx < dst->nb_streams && pkt->size > 0 && !(pkt->flags & AV_PKT_FLAG_CORRUPT) &&
              pkt->pts != AV_NOPTS_VALUE && pkt->dts != AV_NOPTS_VALUE &&
              !av_packet_get_side_data(pkt, AV_PKT_DATA_ENCRYPTION_INFO, NULL) &&
              !av_packet_get_side_data(pkt, AV_PKT_DATA_NEW_EXTRADATA, NULL));
        av_packet_rescale_ts(pkt, src->streams[idx]->time_base, dst->streams[idx]->time_base);
        pkt->pos = -1;
        TRY(av_interleaved_write_frame(dst, pkt));
        TRY(writer->error);
        seen[idx]++;
    }
    if (rc != AVERROR_EOF) goto end;
    TRY(check_cancel(&cancel));
    /* A short read can also end with EOF. Require every indexed sample. */
    for (unsigned i = 0; i < dst->nb_streams; i++)
        VALID(seen[i] == src->streams[i]->nb_frames);
    TRY(av_write_trailer(dst));
    avio_flush(writer);
    TRY(writer->error);
    VALID(out.pos && !(out.pos % 188));
    TRY(check_cancel(&cancel));
    *written = out.pos;
end:
    /* A demuxer may translate an interrupted read into EOF or invalid data. */
    if (cancel.stopped) rc = AVERROR_EXIT;
    cancel.requested = NULL;
    av_packet_free(&pkt);
    avformat_free_context(dst);
    avformat_close_input(&src);
    release_io(&reader);
    release_io(&writer);
    if (rc < 0 && out.pos) memset(ts, 0, out.pos);
    return rc;
}
