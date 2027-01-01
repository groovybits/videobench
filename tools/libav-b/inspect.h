#ifndef VB_INSPECT_H
#define VB_INSPECT_H
#include <stdint.h>

/* Return bytes copied (1..count), or <=0 on failure. Source stays with caller. */
typedef int (*VBReadAt)(void *opaque, int64_t offset, uint8_t *dst, int count);
typedef struct {
    const char *container, *video, *audio; /* static strings, "none" if silent */
    int width, height;
} VBPicture;

/* Exactly one video and at most one audio. NULL audio skips codec expectation.
   Returns NULL on success, a static error otherwise. */
const char *vb_inspect(VBReadAt read_at, void *opaque, int64_t size,
                       const char *video, int width, int height,
                       const char *audio, VBPicture *out);

/* Borrowed until the callback returns. Planes start at visible row zero.
   Advance by signed stride bytes. Pixel format is the libavutil name.
   PTS is in stream ticks (INT64_MIN if absent), seconds = pts * num / den. */
typedef struct {
    const uint8_t *plane[4];
    int stride[4];
    int width, height;
    const char *pixel_format;
    int64_t pts;
    int num, den;
} VBFrame;

/* Return zero to continue, positive to finish successfully, negative to fail. */
typedef int (*VBOnFrame)(void *context, const VBFrame *frame);
/* Optional. Nonzero requests cancellation, including during input probing. */
typedef int (*VBCancel)(void *context);

/* Synchronous, decoder output order. Same track restrictions as vb_inspect.
   max_frames == 0 drains through EOF. NULL on success, static error on
   failure (including "cancelled"). Already delivered frames remain emitted. */
const char *vb_stream(VBReadAt read_at, void *opaque, int64_t size,
                      VBOnFrame on_frame, VBCancel cancel, void *context,
                      uint64_t max_frames);
/* Borrowed native-rate FL/FR planes. samples is the count per channel.
   PTS and callback return conventions match vb_stream. */
typedef struct {
    const float *plane[2];
    int samples, sample_rate;
    int64_t pts;
    int num, den;
} VBAudioFrame;
typedef int (*VBOnAudio)(void *context, const VBAudioFrame *frame);

/* Same input and cancellation rules as vb_stream, requiring one stereo AAC
   track. max_frames counts emitted PCM blocks, zero drains to EOF.
   libavcodec applies skip/discard once. MP4 output is capped at declared
   frame duration and stream end when known, rounded to nearest sample.
   TS retains all decoder samples. No inferred delay or silence insertion. */
const char *vb_audio(VBReadAt read_at, void *opaque, int64_t size,
                     VBOnAudio on_audio, VBCancel cancel, void *context,
                     uint64_t max_frames);
#endif
