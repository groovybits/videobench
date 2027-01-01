#include <aom/aom_decoder.h>
#include <aom/aomdx.h>
#include <stdlib.h>
#include <string.h>

#define MAX_COMPRESSED (4 * 1024 * 1024)

static aom_codec_ctx_t codec;
static unsigned char *input, *output;
static int initialized, width, height, capacity, reserved, valid;

void finish(void) {
  if (initialized) aom_codec_destroy(&codec);
  initialized = 0;
  free(input);
  free(output);
  input = output = NULL;
  width = height = capacity = reserved = valid = 0;
}

int begin(int w, int h) {
  aom_codec_dec_cfg_t cfg = {0};
  finish();
  if (w <= 0 || h <= 0 || w > 1280 || h > 720 || (w & 1) || (h & 1))
    return 0;
  output = malloc((size_t)w * (size_t)h * 3 / 2);
  if (!output) return 0;
  cfg.threads = 1;
  cfg.w = (unsigned int)w;
  cfg.h = (unsigned int)h;
  cfg.allow_lowbitdepth = 1;
  if (aom_codec_dec_init(&codec, aom_codec_av1_dx(), &cfg, 0) != AOM_CODEC_OK) {
    finish();
    return 0;
  }
  initialized = 1;
  width = w;
  height = h;
  return 1;
}

unsigned char *reserve(int bytes) {
  unsigned char *p;
  valid = 0;
  reserved = 0;
  if (!initialized || bytes <= 0 || bytes > MAX_COMPRESSED) return NULL;
  if (bytes > capacity) {
    p = realloc(input, (size_t)bytes);
    if (!p) return NULL;
    input = p;
    capacity = bytes;
  }
  reserved = bytes;
  return input;
}

unsigned char *result(void) { return valid ? output : NULL; }

int decode(int bytes) {
  aom_codec_iter_t iter = NULL;
  aom_image_t *img;
  unsigned char *dst;
  int plane, row;
  valid = 0;
  if (!initialized || !input || bytes <= 0 || bytes > reserved ||
      bytes > MAX_COMPRESSED) return -1;
  if (aom_codec_decode(&codec, input, (size_t)bytes, NULL) != AOM_CODEC_OK)
    return -1;
  img = aom_codec_get_frame(&codec, &iter);
  if (!img || img->d_w != (unsigned)width || img->d_h != (unsigned)height ||
      img->fmt != AOM_IMG_FMT_I420 || img->bit_depth != 8 ||
      img->x_chroma_shift != 1 || img->y_chroma_shift != 1 ||
      img->cp != AOM_CICP_CP_BT_709 || img->tc != AOM_CICP_TC_BT_709 ||
      img->mc != AOM_CICP_MC_BT_709 || img->range != AOM_CR_STUDIO_RANGE)
    return -1;
  dst = output;
  for (plane = 0; plane < 3; ++plane) {
    int pw = plane ? width / 2 : width;
    int ph = plane ? height / 2 : height;
    if (!img->planes[plane] || img->stride[plane] < pw) return -1;
    for (row = 0; row < ph; ++row) {
      memcpy(dst, img->planes[plane] + (size_t)row * (size_t)img->stride[plane],
             (size_t)pw);
      dst += pw;
    }
  }
  if (aom_codec_get_frame(&codec, &iter)) return -1;
  valid = 1;
  return width * height * 3 / 2;
}
