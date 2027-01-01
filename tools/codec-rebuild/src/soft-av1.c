#include <aom/aom_encoder.h>
#include <aom/aomcx.h>
#include <limits.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static aom_codec_ctx_t codec;
static aom_image_t image;
static unsigned char *input;
static unsigned char *output;
static int initialized;
static int64_t timestamp;

void finish(void) {
  if (initialized) aom_codec_destroy(&codec);
  initialized = 0;
  free(input);
  free(output);
  input = NULL;
  output = NULL;
  timestamp = 0;
}

int begin(int w, int h, int fpsNumerator, int fpsDenominator, int kbps) {
  aom_codec_enc_cfg_t cfg;
  size_t pixels;
  finish();
  if (w <= 0 || h <= 0 || (w & 1) || (h & 1) || fpsNumerator <= 0 ||
      fpsDenominator <= 0 || kbps <= 0 || (size_t)w > SIZE_MAX / (size_t)h)
    return 0;
  pixels = (size_t)w * (size_t)h;
  if (pixels > SIZE_MAX - pixels / 2) return 0;
  input = malloc(pixels + pixels / 2);
  if (!input || !aom_img_wrap(&image, AOM_IMG_FMT_I420, (unsigned)w,
                               (unsigned)h, 1, input)) goto fail;
  if (aom_codec_enc_config_default(aom_codec_av1_cx(), &cfg,
                                   AOM_USAGE_REALTIME) != AOM_CODEC_OK) goto fail;
  cfg.g_w = (unsigned)w;
  cfg.g_h = (unsigned)h;
  cfg.g_timebase.num = fpsDenominator;
  cfg.g_timebase.den = fpsNumerator;
  cfg.g_threads = 1;
  cfg.g_lag_in_frames = 0;
  cfg.rc_target_bitrate = (unsigned)kbps;
  cfg.rc_end_usage = AOM_CBR;
  cfg.rc_superres_mode = AOM_SUPERRES_NONE;
  if (aom_codec_enc_init(&codec, aom_codec_av1_cx(), &cfg, 0) != AOM_CODEC_OK)
    goto fail;
  initialized = 1;
  if (aom_codec_control(&codec, AOME_SET_CPUUSED, 8) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_ENABLE_SUPERRES, 0) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_FILM_GRAIN_TEST_VECTOR, 0) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_COLOR_PRIMARIES, 1) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_TRANSFER_CHARACTERISTICS, 1) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_MATRIX_COEFFICIENTS, 1) != AOM_CODEC_OK ||
      aom_codec_control(&codec, AV1E_SET_COLOR_RANGE, 0) != AOM_CODEC_OK)
    goto fail;
  return 1;
fail:
  finish();
  return 0;
}

unsigned char *planes(void) { return input; }
unsigned char *result(void) { return output; }

int push(int key) {
  aom_codec_iter_t iter = NULL;
  const aom_codec_cx_pkt_t *packet;
  size_t size = 0;
  free(output);
  output = NULL;
  if (!initialized || timestamp == INT64_MAX) return -1;
  if (aom_codec_encode(&codec, &image, timestamp++, 1,
                       key ? AOM_EFLAG_FORCE_KF : 0) != AOM_CODEC_OK) return -1;
  while ((packet = aom_codec_get_cx_data(&codec, &iter)) != NULL) {
    if (packet->kind != AOM_CODEC_CX_FRAME_PKT) continue;
    if (size || !packet->data.frame.sz || packet->data.frame.sz > INT_MAX) goto fail;
    size = packet->data.frame.sz;
    output = malloc(size);
    if (!output) goto fail;
    memcpy(output, packet->data.frame.buf, size);
  }
  return size ? (int)size : -1;
fail:
  free(output);
  output = NULL;
  return -1;
}
