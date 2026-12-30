// SPDX-License-Identifier: LGPL-2.1-or-later
// Single-use sequential decoder. Its only import is a caller-bounded file slice.
#include <stdint.h>
#include <string.h>
#include <errno.h>
#include <stdio.h>
#include "libavformat/avformat.h"
#include "libavcodec/avcodec.h"
#include "libavutil/pixdesc.h"
#include "libavutil/mem.h"

#define EXPORT(name) __attribute__((export_name(#name)))
#define CHUNK (128*1024)
#define MAX_FRAMES 4096

__attribute__((import_module("env"), import_name("read_at")))
extern int read_at(int offset, uint8_t *dest, int count);

static AVFormatContext *fmt;
static AVIOContext *io;
static AVCodecContext *codec;
static AVPacket *packet;
static AVFrame *frame;
static AVStream *track;
static uint8_t *pixels;
static int bytes, pos, reads, failure, video, draining, frames, assume, assumed;
static int w, h, chroma, depth, hlg, scale, source_fmt, packets;
static int rotation, sd43;
static const int32_t identity[] = {65536,0,0,0,65536,0,0,0,1073741824};
static int32_t transform[9];
static int64_t time_us;

static int read_cb(void *opaque, uint8_t *out, int n) {
    if (failure) return AVERROR(EIO);
    if (pos == bytes) return AVERROR_EOF;
    if (n <= 0 || ++reads > 65536) {
        failure = -11;
        return AVERROR(EIO);
    }
    n = FFMIN(CHUNK, FFMIN(n, bytes-pos));
    if (read_at(pos, out, n) != n) {
        failure = -12;
        return AVERROR(EIO);
    }
    pos += n;
    return n;
}
static int64_t seek_cb(void *opaque, int64_t at, int whence) {
    whence &= ~AVSEEK_FORCE;
    if (whence == AVSEEK_SIZE) return bytes;
    if (at < -bytes || at > bytes) return AVERROR(EINVAL);
    if (whence == SEEK_CUR) at += pos;
    else if (whence == SEEK_END) at += bytes;
    else if (whence != SEEK_SET) return AVERROR(EINVAL);
    if (at < 0 || at > bytes) return AVERROR(EINVAL);
    return pos = (int)at;
}
static int deny_open(AVFormatContext *s, AVIOContext **pb, const char *name,
                     int flags, AVDictionary **options) {
    return AVERROR(EPERM);
}
EXPORT(video_close) void video_close(void) {
    av_frame_free(&frame);
    av_packet_free(&packet);
    avcodec_free_context(&codec);
    avformat_close_input(&fmt);
    if (io) av_freep(&io->buffer);
    avio_context_free(&io);
    av_freep(&pixels);
    track = NULL;
    bytes = w = h = depth = chroma = hlg = assumed = rotation = sd43 = 0;
}
EXPORT(video_width) int video_width(void) {return rotation % 180 ? h : w;}
EXPORT(video_height) int video_height(void) {return rotation % 180 ? w : h;}
EXPORT(video_rotation) int video_rotation(void) {return rotation;}
EXPORT(video_depth) int video_depth(void) {return depth;}
EXPORT(video_chroma) int video_chroma(void) {return chroma;}
EXPORT(video_hlg) int video_hlg(void) {return hlg;}
EXPORT(video_assumed) int video_assumed(void) {return assumed;}
EXPORT(video_time_us) double video_time_us(void) {return (double)time_us;}
EXPORT(video_codec) const char *video_codec(void) {return codec ? codec->codec->name : "";}
EXPORT(video_count_hint) int video_count_hint(void) {
    return track && track->nb_frames > 0 ? (int)FFMIN(INT32_MAX,track->nb_frames) : 0;
}
EXPORT(video_output_scale) int video_output_scale(int divisor) {
    if (!track || frames || (divisor != 1 && divisor != 2 && divisor != 3 && divisor != 6) ||
        w % (2 * divisor) || h % (2 * divisor))
        return -5;
    scale = divisor;
    return 0;
}
// ISO display matrices use row vectors. Accept only an exact quarter turn
// about the origin or the same turn translated to the upright picture bounds.
static int orientation(const AVPacketSideData *matrix) {
    if (matrix && matrix->size != sizeof(transform)) return -13;
    if (matrix) memcpy(transform, matrix->data, sizeof(transform));
    else memcpy(transform, identity, sizeof(transform));
    const int32_t *m = transform;
    if (m[2] || m[5] || m[8] != (1 << 30)) return -13;
    const int one = 1 << 16;
    if (m[0] == one && !m[1] && !m[3] && m[4] == one) rotation = 0;
    else if (!m[0] && m[1] == one && m[3] == -one && !m[4]) rotation = 90;
    else if (m[0] == -one && !m[1] && !m[3] && m[4] == -one) rotation = 180;
    else if (!m[0] && m[1] == -one && m[3] == one && !m[4]) rotation = 270;
    else return -13;
    int x = rotation == 90 ? h : rotation == 180 ? w : 0;
    int y = rotation == 270 ? w : rotation == 180 ? h : 0;
    if ((m[6] || m[7]) && (m[6] != x * one || m[7] != y * one)) return -13;
    return 0;
}
static int changed_matrix(const uint8_t *data, size_t length) {
    return length != sizeof(transform) || memcmp(data,transform,sizeof(transform)) != 0;
}
static int nonsquare(AVRational ratio) {
    return ratio.num && ratio.num != ratio.den;
}
// The only non-square preview here is a signalled 4:3 SD MPEG-2 TS.
static int sar_8_9(AVRational sar) {
    return sar.num > 0 && sar.den > 0 && 9LL*sar.num == 8LL*sar.den;
}
EXPORT(video_sd43) int video_sd43(void) { return sd43; }
static int start(int preview) {
    av_log_set_level(AV_LOG_QUIET);
    av_max_alloc(64*1024*1024);
    fmt = avformat_alloc_context();
    if (!fmt) return -11;
    uint8_t *buffer = av_malloc(CHUNK);
    if (!buffer) return -11;
    io = avio_alloc_context(buffer, CHUNK, 0, NULL, read_cb, NULL, seek_cb);
    if (!io) { av_free(buffer); return -11; }
    fmt->pb = io;
    fmt->io_open = deny_open;
    fmt->flags |= AVFMT_FLAG_CUSTOM_IO;
    fmt->max_streams = 32;
    fmt->probesize = 2*1024*1024;
    fmt->max_analyze_duration = 1000000;
    fmt->skip_estimate_duration_from_pts = 1;
    if (avformat_open_input(&fmt, NULL, NULL, NULL) < 0) return -2;
    if (avformat_find_stream_info(fmt,NULL) < 0) return -3;
    for (unsigned i=0; i<fmt->nb_streams; ++i) {
        AVStream *st = fmt->streams[i];
        if (st->codecpar->codec_type == AVMEDIA_TYPE_VIDEO && !(st->disposition & AV_DISPOSITION_ATTACHED_PIC)) {
            if (track) return -3;
            track = st;
            video = (int)i;
        } else st->discard = AVDISCARD_ALL;
    }
    if (!track) return -3;
    const AVCodecParameters *params = track->codecpar;
    const AVCodec *decoder = avcodec_find_decoder(params->codec_id);
    if (!decoder) return -4;
    w=params->width;
    h=params->height;
    const AVPacketSideData *matrix = av_packet_side_data_get(params->coded_side_data,params->nb_coded_side_data,
                                                               AV_PKT_DATA_DISPLAYMATRIX);
    int small=FFMIN(w,h), large=FFMAX(w,h);
    if (small<180 || large<320 || small>2160 || large>3840 || (w|h)&1 || large>4*small) return -5;
    if (orientation(matrix)<0) return -13;
    if (nonsquare(track->sample_aspect_ratio) || nonsquare(params->sample_aspect_ratio)) {
        if (!preview || strcmp(fmt->iformat->name,"mpegts") || rotation ||
            params->codec_id != AV_CODEC_ID_MPEG2VIDEO || w!=720 || h!=480 ||
            (track->sample_aspect_ratio.num && !sar_8_9(track->sample_aspect_ratio)) ||
            (params->sample_aspect_ratio.num && !sar_8_9(params->sample_aspect_ratio))) return -14;
        sd43=1;
    }
    if (params->field_order != AV_FIELD_UNKNOWN && params->field_order != AV_FIELD_PROGRESSIVE) return -6;
    if (track->time_base.num<=0 || track->time_base.den<=0) return -9;
    codec = avcodec_alloc_context3(decoder);
    frame = av_frame_alloc();
    packet = av_packet_alloc();
    if (!codec || !frame || !packet || avcodec_parameters_to_context(codec,params)<0) return -11;
    codec->thread_count = 1;
    codec->max_pixels = 4096*2304; // allow codec padding, check visible size on every frame
    codec->pkt_timebase = track->time_base;
    codec->err_recognition |= AV_EF_EXPLODE;
    if (avcodec_open2(codec,decoder,NULL)<0) return -4;
    return 0;
}
static int open_video(int size, int assume709, int preview) {
    if (bytes || size<=0 || size>256*1024*1024) return -1;
    bytes=size;
    assume=assume709 == 1;
    reads=pos=failure=frames=draining=packets=0;
    scale=1;
    time_us=0;
    int result=start(preview);
    if (failure) result=failure;
    if (result<0) video_close();
    return result;
}

// Scoring, clock verification and encoding always use the strict entry.
EXPORT(video_open) int video_open(int size, int assume709) {
    return open_video(size,assume709,0);
}
EXPORT(video_open_ts_preview) int video_open_ts_preview(int size) {
    return open_video(size,1,1);
}

static int combine(int frame_value, int source_value, int unknown) {
    if (frame_value == unknown) return source_value;
    if (source_value == unknown || source_value == frame_value) return frame_value;
    return -1;
}
static int metadata(void) {
    const AVCodecParameters *par = track->codecpar;
    AVFrameSideData *matrix = av_frame_get_side_data(frame,AV_FRAME_DATA_DISPLAYMATRIX);
    if (frame->width!=w || frame->height!=h) return -5;
    if (matrix && changed_matrix(matrix->data,matrix->size)) return -13;
    if (sd43 ? !sar_8_9(frame->sample_aspect_ratio) : nonsquare(frame->sample_aspect_ratio)) return -14;
    if ((frame->flags & AV_FRAME_FLAG_INTERLACED) || frame->repeat_pict) return -6;
    int r=combine(frame->color_range,par->color_range,AVCOL_RANGE_UNSPECIFIED);
    int m=combine(frame->colorspace,par->color_space,AVCOL_SPC_UNSPECIFIED);
    int p=combine(frame->color_primaries,par->color_primaries,AVCOL_PRI_UNSPECIFIED);
    int t=combine(frame->color_trc,par->color_trc,AVCOL_TRC_UNSPECIFIED);
    int is_hlg = r==AVCOL_RANGE_MPEG && m==AVCOL_SPC_BT2020_NCL &&
                 p==AVCOL_PRI_BT2020 && t==AVCOL_TRC_ARIB_STD_B67;
    if (sd43) {
        if (r!=AVCOL_RANGE_MPEG || m!=AVCOL_SPC_SMPTE170M ||
            p!=AVCOL_PRI_SMPTE170M || t!=AVCOL_TRC_SMPTE170M) return -7;
    } else if (!is_hlg) {
        if ((r!=AVCOL_RANGE_MPEG && r!=AVCOL_RANGE_UNSPECIFIED) ||
            (m!=AVCOL_SPC_BT709 && m!=AVCOL_SPC_UNSPECIFIED) ||
            (p!=AVCOL_PRI_BT709 && p!=AVCOL_PRI_UNSPECIFIED) ||
            (t!=AVCOL_TRC_BT709 && t!=AVCOL_TRC_UNSPECIFIED)) return -7;
        if (r==AVCOL_RANGE_UNSPECIFIED || m==AVCOL_SPC_UNSPECIFIED ||
            p==AVCOL_PRI_UNSPECIFIED || t==AVCOL_TRC_UNSPECIFIED) {
            if (!assume) return -8;
            assumed=1;
        }
    }
    if (frames && hlg != is_hlg) return -7;
    hlg=is_hlg;
    const AVPixFmtDescriptor *desc = av_pix_fmt_desc_get(frame->format);
    if (!desc || (frames && source_fmt!=frame->format) || desc->nb_components!=3 ||
        !(desc->flags & AV_PIX_FMT_FLAG_PLANAR) ||
        desc->flags & (AV_PIX_FMT_FLAG_RGB|AV_PIX_FMT_FLAG_BE|AV_PIX_FMT_FLAG_HWACCEL) ||
        desc->log2_chroma_w>1 || desc->log2_chroma_h>desc->log2_chroma_w) return -4;
    source_fmt=frame->format;
    depth=desc->comp[0].depth;
    chroma = !desc->log2_chroma_w ? 444 : desc->log2_chroma_h ? 420 : 422;
    for (int c=0; c<3; ++c) {
        const AVComponentDescriptor *comp=desc->comp+c;
        if (!frame->data[c] || comp->plane!=c || depth<8 || depth>16 ||
            comp->depth!=depth || comp->step!=(depth>8?2:1) || comp->offset || comp->shift) return -4;
    }
    int64_t when = frame->best_effort_timestamp;
    if (when==AV_NOPTS_VALUE) return -9;
    int64_t us = av_rescale_q(when,track->time_base,AV_TIME_BASE_Q);
    if (us < -9007199254740991LL || us > 9007199254740991LL || (frames && us-time_us<8332)) return -9;
    time_us=us;
    return 0;
}
static void plane(uint8_t *dest, const uint8_t *src, int stride, int dw, int dh, int sx, int sy) {
    int step=depth>8?2:1, divisor=sx*sy*(1<<(depth-8));
    // Walk source rows once. Write each box average directly to its upright
    // position, including chroma, without allocating another full-size plane.
    int start=0, dx=1, dy=dw;
    if (rotation==90) { start=dh-1; dx=dh; dy=-1; }
    if (rotation==180) { start=dw*dh-1; dx=-1; dy=-dw; }
    if (rotation==270) { start=(dw-1)*dh; dx=-dh; dy=1; }
    for (int y=0; y<dh; ++y) {
        const uint8_t *row=src+y*sy*stride;
        int at=start+y*dy;
        if (sx==1 && sy==1 && step==1) {
            if (!rotation) memcpy(dest+at,row,dw);
            else for (int x=0; x<dw; ++x) dest[at+x*dx]=row[x];
            continue;
        }
        for (int x=0; x<dw; ++x) {
            unsigned sum=0;
            for (int j=0; j<sy; ++j) {
                const uint8_t *p=row+j*stride+x*sx*step;
                if (step==1) {
                    for (int i=0; i<sx; ++i) sum+=p[i];
                } else {
                    for (int i=0; i<sx; ++i) sum+=p[2*i]+256*p[2*i+1];
                }
            }
            dest[at+x*dx]=(uint8_t)FFMIN(255,(sum+divisor/2)/divisor);
        }
    }
}
static int output(void) {
    if (frames>=MAX_FRAMES) return -11;
    if ((frame->flags & AV_FRAME_FLAG_CORRUPT) || frame->decode_error_flags) return -10;
    int check=metadata();
    if (check<0) return check;
    int dw=w/scale, dh=h/scale, area=dw*dh;
    if (!pixels) pixels=av_malloc(area*3/2);
    if (!pixels) return -11;
    plane(pixels,frame->data[0],frame->linesize[0],dw,dh,scale,scale);
    for (int k=1; k<3; ++k)
        plane(pixels+area+(k-1)*area/4,frame->data[k],frame->linesize[k],dw/2,dh/2,
              scale*(chroma==444?2:1),scale*(chroma==420?1:2));
    ++frames;
    return (int)(uintptr_t)pixels;
}
EXPORT(video_next) int video_next(void) {
    if (!codec) return -1;
    if (failure) return failure;
    for (;;) {
        int result=avcodec_receive_frame(codec,frame);
        if (result==0) {
            result=output();
            av_frame_unref(frame);
            return result<0 ? (failure=result) : result;
        }
        if (result==AVERROR_EOF) return frames ? 0 : (failure=-10);
        if (result!=AVERROR(EAGAIN) || draining) return failure=-10;
        do {
            av_packet_unref(packet);
            if (++packets>65536) return failure=-11;
            result=av_read_frame(fmt,packet);
            if (failure) return failure;
        } while (result>=0 && packet->stream_index!=video);
        if (result==AVERROR_EOF) draining=1;
        else if (result<0 || (packet->flags&AV_PKT_FLAG_CORRUPT)) return failure=-10;
        if (!draining) {
            size_t length;
            const uint8_t *matrix=av_packet_get_side_data(packet,AV_PKT_DATA_DISPLAYMATRIX,&length);
            if (matrix && changed_matrix(matrix,length)) return failure=-13;
        }
        result=avcodec_send_packet(codec,draining?NULL:packet);
        av_packet_unref(packet);
        if (result<0) return failure=-10;
    }
}
