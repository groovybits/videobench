// SPDX-License-Identifier: LGPL-2.1-or-later
// Registry presence alone cannot prove hardware availability.
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/avstring.h>
#include <libavutil/avutil.h>
#if HAVE_AVFILTER
#include <libavfilter/avfilter.h>
#endif

static void string(const char *s) {
    if (!s) { fputs("null", stdout); return; }
    const uint8_t *p = (const uint8_t *)s, *end = p + strlen(s);
    putchar('"');
    while (p < end) {
        const uint8_t *start = p;
        int32_t ch;
        if (av_utf8_decode(&ch, &p, end, 0) < 0) fputs("\\ufffd", stdout);
        else if (ch < 32 || ch == '"' || ch == '\\') printf("\\u%04x", (unsigned)ch);
        else fwrite(start, 1, (size_t)(p - start), stdout);
    }
    putchar('"');
}

static void version(unsigned v) {
    printf("\"%u.%u.%u\"", v >> 16, (v >> 8) & 255, v & 255);
}

static void item(int *first, const char *name) {
    if (!*first) putchar(',');
    *first = 0;
    string(name);
}

static void protocols(int output) {
    void *it = NULL;
    const char *name;
    int first = 1;
    putchar('[');
    while ((name = avio_enum_protocols(&it, output))) item(&first, name);
    putchar(']');
}

int main(void) {
    fputs("{\"schema\":\"videobench.libav-inventory.v1\",\"ffmpeg_version\":", stdout);
    string(av_version_info());
    fputs(",\"versions\":{\"libavcodec\":", stdout); version(avcodec_version());
    fputs(",\"libavformat\":", stdout); version(avformat_version());
    fputs(",\"libavutil\":", stdout); version(avutil_version());
    fputs(",\"libavfilter\":", stdout);
#if HAVE_AVFILTER
    version(avfilter_version());
#else
    fputs("null", stdout);
#endif
    fputs("},\"codecs\":[", stdout);
    void *it = NULL;
    const AVCodec *codec;
    int first = 1;
    while ((codec = av_codec_iterate(&it))) {
        if (!first) putchar(',');
        first = 0;
        fputs("{\"name\":", stdout); string(codec->name);
        fputs(",\"kind\":", stdout);
        string(av_codec_is_encoder(codec) ? "encode" : "decode");
        fputs(",\"media_type\":", stdout); string(av_get_media_type_string(codec->type));
        printf(",\"codec_id\":%d,\"experimental\":%s}", (int)codec->id,
               (codec->capabilities & AV_CODEC_CAP_EXPERIMENTAL) ? "true" : "false");
    }
    fputs("],\"protocols\":{\"input\":", stdout); protocols(0);
    fputs(",\"output\":", stdout); protocols(1);
    // Preserve comma-separated aliases exactly as registered.
    fputs("},\"demuxers\":[", stdout);
    const AVInputFormat *input;
    it = NULL; first = 1;
    while ((input = av_demuxer_iterate(&it))) item(&first, input->name);
    fputs("],\"muxers\":[", stdout);
    const AVOutputFormat *output;
    it = NULL; first = 1;
    while ((output = av_muxer_iterate(&it))) item(&first, output->name);
    fputs("],\"filters\":", stdout);
#if HAVE_AVFILTER
    const AVFilter *filter;
    it = NULL; first = 1;
    putchar('[');
    while ((filter = av_filter_iterate(&it))) item(&first, filter->name);
    putchar(']');
#else
    fputs("null", stdout);
#endif
    puts("}");
    return fflush(stdout) || ferror(stdout);
}
