"""Offline native regression. Requires clang, pkg-config and FFmpeg including headers."""
from pathlib import Path
import subprocess
import tempfile

here = Path(__file__).resolve().parent
source = r'''
#include <assert.h>
#include <stdlib.h>
#include "adapter.c"

static uint8_t input[16*1024*1024];
int read_at(int offset, uint8_t *dest, int count) {
    memcpy(dest,input+offset,count);
    return count;
}

// Independent reference: reconstruct every line, then average each box.
static void check_plane(AVFrame *frame, int c, int parity, int n, int offset) {
    int width=w/(c?2:1), height=h/(c?2:1);
    for (int y=0; y<height; y+=n)
        for (int x=0; x<width; x+=n) {
            int total=0;
            for (int j=y; j<y+n; ++j)
                for (int i=x; i<x+n; ++i)
                    for (int d=-1; d<=1; d+=2) {
                        int line=(j%2==parity) ? j : j+d;
                        if (line<0 || line>=height) line=j-d;
                        total+=frame->data[c][line*frame->linesize[c]+i];
                    }
            assert(pixels[offset++]==(total+n*n)/(2*n*n));
        }
}

// Exercise refusal paths on the first held picture, before the second field.
static void refusals(void) {
    AVRational rate=codec->framerate, sar=frame->sample_aspect_ratio;
    codec->framerate=(AVRational){0,1};
    assert(field_clock()==-9);
    codec->framerate=rate;
    assert(field_clock()==-9); // duplicate PTS
    frame->repeat_pict=1;
    assert(metadata()==-6);
    frame->repeat_pict=0;
    frame->flags^=AV_FRAME_FLAG_TOP_FIELD_FIRST;
    assert(metadata()==-6);
    frame->flags^=AV_FRAME_FLAG_TOP_FIELD_FIRST;
    frame->flags^=AV_FRAME_FLAG_INTERLACED;
    assert(metadata()==-6);
    frame->flags^=AV_FRAME_FLAG_INTERLACED;
    frame->sample_aspect_ratio=(AVRational){7,9};
    assert(metadata()==-14);
    frame->sample_aspect_ratio=sar;
    frame->flags|=AV_FRAME_FLAG_CORRUPT;
    assert(output()==-10);
    frame->flags&=~AV_FRAME_FLAG_CORRUPT;
    int range=frame->color_range;
    frame->color_range=AVCOL_RANGE_JPEG;
    assert(metadata()==-7);
    frame->color_range=range;
}

int main(int argc, char **argv) {
    int size=fread(input,1,sizeof input,stdin);
    assert(argc==9 && size>0 && size<sizeof input);
    int width=atoi(argv[1]), height=atoi(argv[2]), order=atoi(argv[3]);
    int ticks=atoi(argv[4]), dar=atoi(argv[5]), matrix=atoi(argv[6]);
    int guessed=atoi(argv[7]), error=atoi(argv[8]);
    int ret=video_open(size,1);
    if (!ret) ret=video_next();
    if (order || dar) assert(ret<0);
    else assert(ret>0);
    video_close();
    for (int n=1; n<=6; n++) {
        if (width%(2*n) || height%(2*n) || (n!=1 && n!=2 && n!=3 && n!=6)) continue;
        ret=video_open_ts_preview(size);
        if (!ret) {
            assert(video_width()==width && video_height()==height);
            assert(!video_output_scale(n));
            ret=video_next();
        }
        if (error) { assert(ret==error); video_close(); continue; }
        int count=0, area=width*height/n/n;
        int64_t origin=0;
        AVFrame *ref=NULL;
        while (ret>0) {
            assert(video_field_order()==order && video_dar_num()==dar);
            assert(video_dar_den()==(dar==4?3:dar==16?9:0));
            assert(video_sd43()==(dar==4 && width==720 && height==480));
            assert(video_sd_matrix()==matrix && video_assumed()==guessed);
            if (order) {
                int parity=(order-1)^(count%2);
                if (!count) {
                    origin=frame->pts;
                    refusals();
                }
                int64_t half_ticks=2*origin+count*ticks;
                assert(video_time_us()==(half_ticks*50+4)/9);
                assert(parity ? pixels[0]>160 : pixels[0]<80);
                if (count<2) {
                    if (!count) ref=av_frame_clone(frame);
                    check_plane(ref,0,parity,n,0);
                    check_plane(ref,1,parity,n,area);
                    check_plane(ref,2,parity,n,area+area/4);
                }
            }
            ++count;
            ret=video_next();
        }
        av_frame_free(&ref);
        if (ret || count!=(order?8:4))
            fprintf(stderr,"ret %d count %d order %d rate %d/%d\n",ret,count,field_order,
                    codec?codec->framerate.num:0,codec?codec->framerate.den:0);
        assert(!ret && count==(order?8:4));
        video_close();
        assert(!video_field_order() && !video_dar_num() && !video_sd_matrix());
    }
}
'''

with tempfile.TemporaryDirectory(dir=here) as tmp:
    exe = Path(tmp) / "fields"
    flags = subprocess.check_output(["pkg-config", "--cflags", "--libs", "libavformat",
                                     "libavcodec", "libavutil"], text=True).split()
    # Native pointers may truncate to negative wasm offsets. Inspect pixels directly.
    adapter = (here / "adapter.c").read_text().replace("(int)(uintptr_t)pixels", "1")
    source = source.replace('#include "adapter.c"', adapter)
    subprocess.run(["clang", "-O2", "-Wno-unknown-attributes", "-I", str(here),
                    "-x", "c", "-", "-o", str(exe), *flags], input=source, text=True, check=True)

    def check(w, h, order, rate, dar, color, error=0):
        print(w, h, order, rate, dar, color, flush=True)
        pattern = (f"nullsrc=s={w}x{h}:r={rate},"
                   "geq=lum='32+160*mod(Y,2)+mod(Y+X,32)':"
                   "cb='64+96*mod(Y,2)+mod(X,32)':cr='170-90*mod(Y,2)+mod(Y,32)'")
        opts = ["-flags", "+ildct+ilme", "-vf", "setfield=tff" if order==1 else "setfield=bff"] if order else []
        if dar:
            opts += ["-aspect", "4:3" if dar == 4 else "16:9"]
        if color:
            opts += ["-colorspace", color, "-color_primaries", color, "-color_trc",
                     "5" if color == "bt470bg" else color]
            trc = "5" if color == "bt470bg" else color
            pattern += f",setparams=colorspace={color}:color_primaries={color}:color_trc={trc}"
        data = subprocess.check_output(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", pattern,
                                        "-frames:v", "4", "-c:v", "mpeg2video", "-threads", "1",
                                        "-bf", "2", *opts, "-f", "mpegts", "-"])
        args = [w, h, order, 3600 if rate == "25" else 3003, dar,
                int(h<720 and color!="bt709"), int(not color), error]
        subprocess.run([exe, *map(str, args)], input=data, check=True)

    ntsc = "30000/1001"
    check(720, 480, 2, ntsc, 4, "smpte170m")
    check(720, 480, 1, ntsc, 16, "")
    check(720, 576, 1, "25", 4, "bt470bg")
    check(720, 576, 2, "25", 16, "")
    check(1440, 1080, 2, "25", 16, "bt709")
    check(1920, 1080, 1, ntsc, 0, "bt709")
    check(720, 480, 0, ntsc, 4, "smpte170m")
    check(720, 576, 0, "25", 0, "bt709")
    check(720, 576, 1, "30", 4, "", -9)
