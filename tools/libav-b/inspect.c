#include "inspect.h"
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/mem.h>
#include <libavutil/pixdesc.h>

enum { BLOCK = 32768, MAX_PACKETS = 100000 };
typedef struct {
    VBReadAt read_at;
    void *opaque;
    int64_t size, pos, remaining;
    int failed, cancelled;
    VBCancel cancel;
    void *context;
} Source;

static int interrupted(void *ctx)
{
    Source *s = ctx;
    if (!s->cancelled && s->cancel && s->cancel(s->context)) s->cancelled = 1;
    return s->cancelled;
}

static int read_bytes(void *ctx, uint8_t *dst, int count)
{
    Source *s = ctx;
    if (interrupted(s)) return AVERROR_EXIT;
    if (s->pos == s->size) return AVERROR_EOF;
    if (count > BLOCK) count = BLOCK;
    if (count > s->size - s->pos) count = (int)(s->size - s->pos);
    if (count > s->remaining) count = (int)s->remaining;
    int n = count > 0 ? s->read_at(s->opaque, s->pos, dst, count) : 0;
    if (n <= 0 || n > count) {
        s->failed = 1;
        return AVERROR(EIO);
    }
    s->pos += n;
    s->remaining -= n;
    return n;
}

static int64_t seek_bytes(void *ctx, int64_t offset, int whence)
{
    Source *s = ctx;
    if (interrupted(s)) return AVERROR_EXIT;
    whence &= ~AVSEEK_FORCE;
    if (whence == AVSEEK_SIZE) return s->size;
    int64_t base;
    switch (whence) {
    case SEEK_SET: base = 0; break;
    case SEEK_CUR: base = s->pos; break;
    case SEEK_END: base = s->size; break;
    default: return AVERROR(EINVAL);
    }
    if (offset < -base || offset > s->size - base) return AVERROR(EINVAL);
    return s->pos = base + offset;
}

static int deny_open(AVFormatContext *f, AVIOContext **pb, const char *url,
                     int flags, AVDictionary **options)
{
    (void)f; (void)pb; (void)url; (void)flags; (void)options;
    return AVERROR(EPERM);
}

/* The MOV demuxer also accepts QuickTime, 3GP and image containers. */
static int mp4_brand(const char *brand)
{
    static const char *const brands[] = {
        "isom", "mp41", "mp42", "avc1", "av01", "M4V ", "dash", "cmfc", "cmfs"
    };
    if (strlen(brand) != 4) return 0;
    if (!strncmp(brand, "iso", 3) && brand[3] >= '2' && brand[3] <= '9') return 1;
    for (size_t i = 0; i < sizeof brands / sizeof brands[0]; ++i)
        if (!strcmp(brand, brands[i])) return 1;
    return 0;
}

static int supported(enum AVCodecID id)
{
    return id == AV_CODEC_ID_H264 || id == AV_CODEC_ID_HEVC ||
           id == AV_CODEC_ID_AV1 || id == AV_CODEC_ID_MPEG2VIDEO;
}

static int stereo(const AVChannelLayout *layout)
{
    const AVChannelLayout lr = AV_CHANNEL_LAYOUT_STEREO;
    return av_channel_layout_compare(layout, &lr) == 0;
}

static int audio_samples(const AVFrame *frame, const AVStream *st, int rate)
{
    if (frame->format != AV_SAMPLE_FMT_FLTP || !stereo(&frame->ch_layout) ||
        !frame->data[1] || frame->sample_rate != rate || frame->nb_samples <= 0)
        return -1;
    int count = frame->nb_samples;
    if (!st) return count;
    /* Only MOV/MP4 has a declared timeline. TS duration may be estimated. */
    int64_t ticks = frame->duration;
    if (st->start_time != AV_NOPTS_VALUE && st->duration > 0 &&
        frame->pts != AV_NOPTS_VALUE && frame->pts >= st->start_time) {
        uint64_t elapsed = (uint64_t)frame->pts - (uint64_t)st->start_time;
        if (elapsed >= (uint64_t)st->duration) return 0;
        int64_t left = st->duration - (int64_t)elapsed;
        if (ticks <= 0 || left < ticks) ticks = left;
    }
    if (ticks > 0) {
        int64_t n = av_rescale_q(ticks, st->time_base, (AVRational){1, rate});
        if (n < 0) return -1;
        if (n < count) count = (int)n;
    }
    return count;
}

static const char *decode(AVFormatContext *f, AVCodecContext *dec, int index,
                          AVPacket *pkt, AVFrame *frame, Source *src,
                          VBOnFrame emit, uint64_t limit, VBPicture *out,
                          VBOnAudio pcm, const AVStream *timeline)
{
    unsigned streams = f->nb_streams;
    const int rate = dec->sample_rate;
    int seen = 0, packets = 0;
    for (;;) {
        if (interrupted(src)) return "cancelled";
        if (++packets > MAX_PACKETS) return pcm ? "packet limit before audio" : "packet limit before picture";
        int rc = av_read_frame(f, pkt);
        int flush = rc == AVERROR_EOF;
        if (src->failed || f->pb->error || streams != f->nb_streams ||
            (!flush && (rc < 0 || (pkt->flags & AV_PKT_FLAG_CORRUPT))))
            return "invalid packet or input";
        if (!flush && pkt->stream_index != index) {
            av_packet_unref(pkt);
            continue;
        }
        if (interrupted(src)) return "cancelled";
        rc = avcodec_send_packet(dec, flush ? NULL : pkt);
        av_packet_unref(pkt);
        if (rc < 0) return "packet decode failed";

        /* Exhaust output before sending again, including delayed EOF frames. */
        for (;;) {
            if (interrupted(src)) return "cancelled";
            rc = avcodec_receive_frame(dec, frame);
            if (!flush && rc == AVERROR(EAGAIN)) break;
            if (flush && rc == AVERROR_EOF) return seen ? NULL :
                (pcm ? "no decoded samples" : "no valid first picture");
            if (rc < 0 || !frame->data[0] || frame->decode_error_flags ||
                (frame->flags & AV_FRAME_FLAG_CORRUPT)) return pcm ? "invalid decoded audio" : "invalid decoded picture";
            if (out) {
                out->width = frame->width;
                out->height = frame->height;
                return NULL;
            }
            int action;
            if (pcm) {
                int count = audio_samples(frame, timeline, rate);
                if (count < 0) return "unsupported decoded audio";
                if (!count) {
                    av_frame_unref(frame);
                    continue;
                }
                VBAudioFrame block = {
                    .plane = {(const float *)frame->data[0], (const float *)frame->data[1]},
                    .samples = count, .sample_rate = rate, .pts = frame->pts,
                    .num = dec->pkt_timebase.num, .den = dec->pkt_timebase.den
                };
                if (interrupted(src)) return "cancelled";
                action = pcm(src->context, &block);
            } else {
                VBFrame view = {
                    .width = frame->width, .height = frame->height,
                    .pixel_format = av_get_pix_fmt_name(frame->format),
                    .pts = frame->pts,
                    .num = dec->pkt_timebase.num, .den = dec->pkt_timebase.den
                };
                if (!view.pixel_format) return "unknown pixel format";
                for (int i = 0; i < 4; ++i) {
                    view.plane[i] = frame->data[i];
                    view.stride[i] = frame->linesize[i];
                }
                if (interrupted(src)) return "cancelled";
                action = emit(src->context, &view);
            }
            av_frame_unref(frame);
            if (action < 0) return pcm ? "audio callback failed" : "picture callback failed";
            if (action > 0 || (limit && !--limit)) return NULL;
            seen = 1;
            packets = 0;
        }
    }
}

static const char *run(Source src, const char *video, int width, int height,
                       const char *audio, VBPicture *out, VBOnFrame emit, uint64_t limit,
                       VBOnAudio pcm)
{
    if (interrupted(&src)) return "cancelled";
    const char *error = "allocation failed";
    AVFormatContext *f = avformat_alloc_context();
    AVCodecContext *dec = NULL;
    AVFrame *frame = av_frame_alloc();
    AVPacket *pkt = av_packet_alloc();
    AVDictionary *opts = NULL;
    uint8_t *buf = av_malloc(BLOCK);
    AVIOContext *io = buf ? avio_alloc_context(buf, BLOCK, 0, &src,
                                               read_bytes, NULL, seek_bytes) : NULL;
    if (!io) av_free(buf);
    if (!io || !f || !frame || !pkt) goto done;
    f->pb = io;
    f->interrupt_callback = (AVIOInterruptCB){interrupted, &src};
    f->flags |= AVFMT_FLAG_CUSTOM_IO;
    f->io_open = deny_open;
    if (av_dict_set(&opts, "format_whitelist", "mov,mpegts", 0) < 0 ||
        av_dict_set(&opts, "protocol_whitelist", "", 0) < 0) goto done;
    error = "invalid or unsupported input";
    if (avformat_open_input(&f, NULL, NULL, &opts) < 0) goto done;
    const char *container = "mpegts";
    if (strcmp(f->iformat->name, "mpegts")) {
        const AVDictionaryEntry *brand = av_dict_get(f->metadata, "major_brand", NULL, 0);
        if (!brand || !mp4_brand(brand->value)) goto done;
        container = "mp4";
    }
    if (avformat_find_stream_info(f, NULL) < 0) goto done;
    unsigned streams = f->nb_streams;
    int index = -1;
    const char *sound = "none";
    int audio_index = -1;
    error = "ambiguous or invalid tracks";
    for (unsigned i = 0; i < streams; ++i) {
        AVStream *st = f->streams[i];
        AVCodecParameters *p = st->codecpar;
        if (p->codec_type == AVMEDIA_TYPE_VIDEO) {
            if (index >= 0 || (st->disposition & AV_DISPOSITION_ATTACHED_PIC)) goto done;
            index = (int)i;
        } else if (p->codec_type == AVMEDIA_TYPE_AUDIO) {
            if (audio_index >= 0 || !avcodec_descriptor_get(p->codec_id)) goto done;
            audio_index = (int)i;
            sound = avcodec_get_name(p->codec_id);
        } else if (p->codec_type == AVMEDIA_TYPE_UNKNOWN) goto done;
    }
    error = "no video";
    if (index < 0) goto done;
    AVCodecParameters *p = f->streams[index]->codecpar;
    error = "unsupported or unexpected video codec";
    if (!supported(p->codec_id) || (video && strcmp(video, avcodec_get_name(p->codec_id)))) goto done;
    error = "unexpected audio";
    if (audio && strcmp(audio, sound)) goto done;
    const AVStream *timeline = NULL;
    if (pcm) {
        error = "expected one stereo AAC track";
        if (audio_index < 0) goto done;
        index = audio_index;
        AVStream *st = f->streams[index];
        p = st->codecpar;
        if (p->codec_id != AV_CODEC_ID_AAC || !stereo(&p->ch_layout) ||
            p->sample_rate <= 0 || st->time_base.num <= 0 || st->time_base.den <= 0)
            goto done;
        if (!strcmp(container, "mp4")) timeline = st;
    }
    error = "decoder unavailable";
    const AVCodec *codec = avcodec_find_decoder(p->codec_id);
    if (!codec || !(dec = avcodec_alloc_context3(codec)) ||
        avcodec_parameters_to_context(dec, p) < 0) goto done;
    dec->err_recognition = AV_EF_EXPLODE;
    dec->thread_count = 1;
    dec->pkt_timebase = f->streams[index]->time_base;
    if (pcm) dec->max_samples = 8192;
    else if (!out) dec->max_pixels = 8192LL * 4320;
    if (avcodec_open2(dec, codec, NULL) < 0) goto done;
    VBPicture pic = {container, avcodec_get_name(dec->codec_id), sound, 0, 0};
    error = decode(f, dec, index, pkt, frame, &src, emit, limit, out ? &pic : NULL, pcm, timeline);
    if (out && !error) {
        if (pic.width != width || pic.height != height) error = "unexpected picture dimensions";
        else *out = pic;
    }
done:
    av_dict_free(&opts);
    av_packet_free(&pkt);
    av_frame_free(&frame);
    avcodec_free_context(&dec);
    avformat_close_input(&f);
    if (io) av_freep(&io->buffer);
    avio_context_free(&io);
    return src.cancelled ? "cancelled" : error;
}

const char *vb_inspect(VBReadAt read_at, void *opaque, int64_t size,
                       const char *video, int width, int height,
                       const char *audio, VBPicture *out)
{
    if (!out) return "missing output";
    *out = (VBPicture){0};
    if (!read_at || size <= 0 || !video || width <= 0 || height <= 0)
        return "invalid arguments";
    Source src = {.read_at = read_at, .opaque = opaque, .size = size,
                  .remaining = 128 * 1024 * 1024};
    return run(src, video, width, height, audio, out, NULL, 1, NULL);
}

const char *vb_stream(VBReadAt read_at, void *opaque, int64_t size,
                      VBOnFrame on_frame, VBCancel cancel, void *context,
                      uint64_t max_frames)
{
    if (!read_at || size <= 0 || !on_frame) return "invalid arguments";
    /* Allow a full pass plus probe/seek overhead without buffering the file. */
    const int64_t extra = 128 * 1024 * 1024;
    Source src = {.read_at = read_at, .opaque = opaque, .size = size,
                  .remaining = size > INT64_MAX - extra ? INT64_MAX : size + extra,
                  .cancel = cancel, .context = context};
    return run(src, NULL, 0, 0, NULL, NULL, on_frame, max_frames, NULL);
}

const char *vb_audio(VBReadAt read_at, void *opaque, int64_t size,
                      VBOnAudio on_audio, VBCancel cancel, void *context,
                      uint64_t max_frames)
{
    if (!read_at || size <= 0 || !on_audio) return "invalid arguments";
    /* Allow a full pass plus probe/seek overhead without buffering the file. */
    const int64_t extra = 128 * 1024 * 1024;
    Source src = {.read_at = read_at, .opaque = opaque, .size = size,
                  .remaining = size > INT64_MAX - extra ? INT64_MAX : size + extra,
                  .cancel = cancel, .context = context};
    return run(src, NULL, 0, 0, NULL, NULL, NULL, max_frames, on_audio);
}
