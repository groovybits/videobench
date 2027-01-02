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
static int mpeg_preview, dar_num, dar_den, field_order, sd_matrix, pending, frame_ticks;
static int64_t second_us, last_pts;
static int preview_color[4];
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
    mpeg_preview = dar_num = dar_den = field_order = sd_matrix = pending = frame_ticks = 0;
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
EXPORT(video_sd43) int video_sd43(void) { return sd43; }
EXPORT(video_dar_num) int video_dar_num(void) { return dar_num; }
EXPORT(video_dar_den) int video_dar_den(void) { return dar_den; }
EXPORT(video_field_order) int video_field_order(void) { return field_order; }
EXPORT(video_sd_matrix) int video_sd_matrix(void) { return sd_matrix; }

static int sd_grid(void) {
    return (w==720 || w==704) && (h==480 || h==576);
}
static int hd_grid(void) {
    return (w==1920 || w==1440 || w==1280) && h==1080;
}
static int matches_dar(AVRational sar, int num, int den) {
    return sar.num>0 && sar.den>0 && (int64_t)w*sar.num*den==(int64_t)h*sar.den*num;
}
static int display_order(enum AVFieldOrder order) {
    if (order==AV_FIELD_TT || order==AV_FIELD_BT) return 1;
    if (order==AV_FIELD_BB || order==AV_FIELD_TB) return 2;
    return order==AV_FIELD_PROGRESSIVE ? 0 : -1;
}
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
    mpeg_preview=preview && !strcmp(fmt->iformat->name,"mpegts") &&
                 params->codec_id==AV_CODEC_ID_MPEG2VIDEO;
    if (mpeg_preview && (w>1920 || h>1080 || rotation)) return -5;
    AVRational stream_sar=track->sample_aspect_ratio, sar=params->sample_aspect_ratio;
    if (nonsquare(stream_sar) || nonsquare(sar)) {
        if (!mpeg_preview) return -14;
        if (!sar.num) sar=stream_sar;
        if (sd_grid() && matches_dar(sar,4,3)) {
            dar_num=4; dar_den=3;
            sd43=w==720 && h==480;
        } else if ((sd_grid() || hd_grid()) && matches_dar(sar,16,9)) {
            dar_num=16; dar_den=9;
        } else return -14;
        if (stream_sar.num && !matches_dar(stream_sar,dar_num,dar_den)) return -14;
    }
    if (params->field_order != AV_FIELD_UNKNOWN && params->field_order != AV_FIELD_PROGRESSIVE) {
        if (!mpeg_preview || (!sd_grid() && !hd_grid())) return -6;
        field_order=display_order(params->field_order);
        if (field_order<0) return -6;
    }
    if (track->time_base.num<=0 || track->time_base.den<=0) return -9;
    codec = avcodec_alloc_context3(decoder);
    frame = av_frame_alloc();
    packet = av_packet_alloc();
    if (!codec || !frame || !packet || avcodec_parameters_to_context(codec,params)<0) return -11;
    codec->thread_count = 1;
    codec->max_pixels = mpeg_preview ? 1920*1088 : 4096*2304; // allow codec padding, check visible size on every frame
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
// MPEG-TS uses a 90 kHz clock. Keep half ticks until the final rounding
// so a 3003-tick frame never accumulates field or microsecond drift.
static int field_clock(void) {
    AVRational rate=codec->framerate;
    if (track->time_base.num!=1 || track->time_base.den!=90000 ||
        rate.num<=0 || rate.den<=0 || frame->pts==AV_NOPTS_VALUE ||
        frame->pts!=frame->best_effort_timestamp) return -9;
    int ticks=rate.num==25LL*rate.den ? 3600 :
              1001LL*rate.num==30000LL*rate.den ? 3003 : 0;
    if (!ticks || (frame_ticks && ticks!=frame_ticks) ||
        (h==480 && ticks!=3003) || (h==576 && ticks!=3600)) return -9;
    int64_t pts=frame->pts;
    // Limit ticks to the exact integer range of JS microseconds.
    const int64_t max_ticks=9007199254740991LL*9/100;
    if (pts < -max_ticks || pts > max_ticks || (frames && pts-last_pts<ticks)) return -9;
    second_us=av_rescale(2*pts+ticks,50,9);
    if (second_us>9007199254740991LL) return -9;
    frame_ticks=ticks;
    last_pts=pts;
    time_us=av_rescale(pts,100,9);
    return 0;
}
static int metadata(void) {
    const AVCodecParameters *par = track->codecpar;
    AVFrameSideData *matrix = av_frame_get_side_data(frame,AV_FRAME_DATA_DISPLAYMATRIX);
    if (frame->width!=w || frame->height!=h) return -5;
    if (matrix && changed_matrix(matrix->data,matrix->size)) return -13;
    if (dar_num ? !matches_dar(frame->sample_aspect_ratio,dar_num,dar_den)
                : nonsquare(frame->sample_aspect_ratio)) return -14;
    int order=(frame->flags & AV_FRAME_FLAG_INTERLACED) ?
              ((frame->flags & AV_FRAME_FLAG_TOP_FIELD_FIRST) ? 1 : 2) : 0;
    if (frame->repeat_pict || (order && !mpeg_preview)) return -6;
    if (mpeg_preview) {
        if (codec->coded_width<w || codec->coded_width>1920 ||
            codec->coded_height<h || codec->coded_height>1088) return -5;
        if ((frames || par->field_order!=AV_FIELD_UNKNOWN) && order!=field_order) return -6;
        if (order && !sd_grid() && !hd_grid()) return -6;
        if (frame->format!=AV_PIX_FMT_YUV420P) return -4;
        field_order=order;
    }
    int r=combine(frame->color_range,par->color_range,AVCOL_RANGE_UNSPECIFIED);
    int m=combine(frame->colorspace,par->color_space,AVCOL_SPC_UNSPECIFIED);
    int p=combine(frame->color_primaries,par->color_primaries,AVCOL_PRI_UNSPECIFIED);
    int t=combine(frame->color_trc,par->color_trc,AVCOL_TRC_UNSPECIFIED);
    int is_hlg = r==AVCOL_RANGE_MPEG && m==AVCOL_SPC_BT2020_NCL &&
                 p==AVCOL_PRI_BT2020 && t==AVCOL_TRC_ARIB_STD_B67;
    if (mpeg_preview) {
        int tags[]={r,m,p,t};
        if (frames && memcmp(tags,preview_color,sizeof tags)) return -7;
        memcpy(preview_color,tags,sizeof tags);
        if (is_hlg) return -7;
    }
    // An explicit BT.601 matrix can also describe rescaled SD content.
    // Infer a missing matrix only on the established SD playback grids.
    int tagged_sd = m==AVCOL_SPC_SMPTE170M || m==AVCOL_SPC_BT470BG;
    if (mpeg_preview && (sd_grid() || tagged_sd)) {
        if ((r!=AVCOL_RANGE_MPEG && r!=AVCOL_RANGE_UNSPECIFIED) ||
            (m!=AVCOL_SPC_SMPTE170M && m!=AVCOL_SPC_BT470BG &&
             m!=AVCOL_SPC_BT709 && m!=AVCOL_SPC_UNSPECIFIED) ||
            (p!=AVCOL_PRI_SMPTE170M && p!=AVCOL_PRI_BT470BG &&
             p!=AVCOL_PRI_BT709 && p!=AVCOL_PRI_UNSPECIFIED) ||
            (t!=AVCOL_TRC_SMPTE170M && t!=AVCOL_TRC_GAMMA28 &&
             t!=AVCOL_TRC_BT709 && t!=AVCOL_TRC_UNSPECIFIED)) return -7;
        sd_matrix=m!=AVCOL_SPC_BT709;
        if (r==AVCOL_RANGE_UNSPECIFIED || m==AVCOL_SPC_UNSPECIFIED ||
            p==AVCOL_PRI_UNSPECIFIED || t==AVCOL_TRC_UNSPECIFIED) assumed=1;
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
    if (field_order) return field_clock();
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
// Bob each plane before box reduction. A native line has weight two,
// a missing line uses its two same-field neighbours (clamped at edges).
// Merge adjacent contributions to read each contributing row once per box.
static void field_plane(uint8_t *dest, const uint8_t *src, int stride,
                        int dw, int dh, int parity) {
    const int n=scale, divisor=2*n*n, last=dh*n-2+parity;
    if (n==1) {
        for (int y=0; y<dh; ++y, dest+=dw) {
            if ((y&1)==parity) {
                memcpy(dest,src+y*stride,dw);
                continue;
            }
            const uint8_t *a=src+FFMAX(parity,y-1)*stride;
            const uint8_t *b=src+FFMIN(last,y+1)*stride;
            for (int x=0; x<dw; ++x) dest[x]=(a[x]+b[x]+1)/2;
        }
        return;
    }
    for (int y=0; y<dh; ++y) {
        // At most four unique same-parity rows span a six-line box.
        const uint8_t *rows[4];
        int weights[4], count=0;
        for (int j=y*n; j<(y+1)*n; ++j) {
            int missing=(j&1)!=parity;
            for (int k=-missing; k<=missing; k+=2) {
                int line=FFMAX(parity,FFMIN(last,j+k));
                const uint8_t *row=src+line*stride;
                if (!count || rows[count-1]!=row) {
                    rows[count]=row;
                    weights[count++]=0;
                }
                weights[count-1]+=2-missing;
            }
        }
        for (int x=0; x<dw; ++x) {
            unsigned sum=0;
            for (int j=0; j<count; ++j) {
                const uint8_t *p=rows[j]+x*n;
                unsigned horizontal=0;
                for (int i=0; i<n; ++i) horizontal+=p[i];
                sum+=weights[j]*horizontal;
            }
            *dest++=(sum+divisor/2)/divisor;
        }
    }
}
static int output_field(int second) {
    int dw=w/scale, dh=h/scale, area=dw*dh;
    int parity=(field_order-1)^second;
    for (int k=0; k<3; ++k)
        field_plane(pixels+(k ? area+(k-1)*area/4 : 0),frame->data[k],frame->linesize[k],
                    k ? dw/2 : dw,k ? dh/2 : dh,parity);
    pending=!second;
    if (second) time_us=second_us;
    ++frames;
    return (int)(uintptr_t)pixels;
}
static int output(void) {
    if (frames>=MAX_FRAMES) return -11;
    if ((frame->flags & AV_FRAME_FLAG_CORRUPT) || frame->decode_error_flags) return -10;
    int check=metadata();
    if (check<0) return check;
    if (field_order && frames>MAX_FRAMES-2) return -11;
    int dw=w/scale, dh=h/scale, area=dw*dh;
    if (!pixels) pixels=av_malloc(area*3/2);
    if (!pixels) return -11;
    if (field_order) return output_field(0);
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
    if (pending) {
        int result=output_field(1);
        av_frame_unref(frame);
        return result;
    }
    for (;;) {
        int result=avcodec_receive_frame(codec,frame);
        if (result==0) {
            result=output();
            if (!pending) av_frame_unref(frame);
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

#include "monitor-audio.c"
