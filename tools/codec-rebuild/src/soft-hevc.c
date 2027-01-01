/* Single-instance wasm32 WASI reactor. Link with -mexec-model=reactor
 * -Wl,--export=begin,--export=planes,--export=push,--export=result,--export=finish
 */
#include <kvazaar.h>
#include <limits.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static const kvz_api *api;
static kvz_config *config;
static kvz_encoder *encoder;
static unsigned char *input, *output;
static size_t capacity;
static int64_t pts;

void finish(void)
{
    if (encoder) api->encoder_close(encoder);
    if (config) api->config_destroy(config);
    free(input);
    free(output);
    encoder = NULL;
    config = NULL;
    input = output = NULL;
    capacity = pts = 0;
}

int begin(int w, int h, int fpsNumerator, int fpsDenominator, int kbps)
{
    finish();
    if (w <= 0 || h <= 0 || ((w | h) & 1) ||
        (int64_t)w * h > INT_MAX / 2 || fpsNumerator <= 0 ||
        fpsDenominator <= 0 || kbps <= 0 || kbps > INT_MAX / 1000)
        return 0;

    api = kvz_api_get(8);
    if (!api || !(config = api->config_alloc()) || !api->config_init(config))
        goto fail;
    if (!api->config_parse(config, "preset", "ultrafast")) goto fail;
    config->width = w;
    config->height = h;
    config->framerate_num = fpsNumerator;
    config->framerate_denom = fpsDenominator;
    config->framerate = (double)fpsNumerator / fpsDenominator;
    config->target_bitrate = kbps * 1000;
    if (!api->config_parse(config, "rc-algorithm", "lambda")) goto fail;
    config->threads = 0;
    config->wpp = 0;
    config->owf = 0;
    config->tiles_width_count = config->tiles_height_count = 1;
    config->gop_len = 0;
    config->gop_lowdelay = 0;
    config->intra_period = 120;
    config->vps_period = 1;
    config->source_scan_type = 0;
    config->vui.fullrange = 0;
    config->vui.colorprim = 1;
    config->vui.transfer = 1;
    config->vui.colormatrix = 1;

    input = malloc((size_t)w * h * 3 / 2);
    if (input && (encoder = api->encoder_open(config))) return 1;
fail:
    finish();
    return 0;
}

unsigned char *planes(void) { return input; }
unsigned char *result(void) { return output; }

int push(int key)
{
    if (!encoder) return -1;
    // Starting a new sequence forces an IDR with fresh parameter sets.
    if (key && pts) {
        api->encoder_close(encoder);
        encoder = api->encoder_open(config);
        pts = 0;
        if (!encoder) return -1;
    }
    const int w = config->width, h = config->height;
    // Kvazaar reads full minimum coding units, including outside the display crop.
    const int pw = (w+7)&~7, ph = (h+7)&~7;
    kvz_picture *pic = api->picture_alloc(pw, ph);
    if (!pic) return -1;
    const unsigned char *src = input;
    for (int p = 0; p < 3; ++p) {
        int shift = p != 0;
        const int width = w >> shift, rows = h >> shift;
        for (int y = 0; y < (ph >> shift); ++y) {
            uint8_t *dst = pic->data[p] + y * (pic->stride >> shift);
            memcpy(dst, src + (y < rows ? y : rows-1) * width, width);
            memset(dst+width, dst[width-1], (pw >> shift)-width);
        }
        src += width * rows;
    }
    pic->pts = pts++;
    kvz_data_chunk *chunks = NULL;
    uint32_t size = 0;
    int ok = api->encoder_encode(encoder, pic, &chunks, &size, NULL, NULL, NULL);
    api->picture_free(pic);
    int count = -1;
    if (!ok || !size || size > INT_MAX) goto done;
    if (size > capacity) {
        unsigned char *buf = realloc(output, size);
        if (!buf) goto done;
        output = buf;
        capacity = size;
    }
    uint32_t offset = 0;
    for (kvz_data_chunk *c = chunks; c; c = c->next) {
        if (c->len > size - offset) goto done;
        memcpy(output + offset, c->data, c->len);
        offset += c->len;
    }
    if (offset == size) count = (int)size;
done:
    if (chunks) api->chunk_free(chunks);
    return count;
}
