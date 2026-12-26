/* SPDX-License-Identifier: LGPL-2.1-or-later */
#ifndef FRAMEALIGN_FRAMEALIGN_H
#define FRAMEALIGN_FRAMEALIGN_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Compare the major for equality and require at least the needed minor. */
#define FRAMEALIGN_ABI_MAJOR 1
#define FRAMEALIGN_ABI_MINOR 0
#define FRAMEALIGN_ABI_VERSION ((FRAMEALIGN_ABI_MAJOR << 16) | FRAMEALIGN_ABI_MINOR)
uint32_t framealign_abi_version(void);

#define FRAMEALIGN_MAX_FRAMES 2048
#define FRAMEALIGN_FRAME_BYTES 3072
#define FRAMEALIGN_UNKNOWN_TIME INT64_MIN
#define FRAMEALIGN_MAX_REGIONAL_PIXELS 134217728
#define FRAMEALIGN_AUDIO_RATE 48000
#define FRAMEALIGN_MAX_SAMPLES (12 * FRAMEALIGN_AUDIO_RATE)

enum FrameAlignFlag {
    FRAMEALIGN_RELOCK           = 1 << 0,
    FRAMEALIGN_TEXTURE          = 1 << 1,
    FRAMEALIGN_BLEND_GUARD      = 1 << 2,
    FRAMEALIGN_CONTEXT          = 1 << 3,
    FRAMEALIGN_GUARD_REPLAYS    = 1 << 4,
    FRAMEALIGN_GUARD_CHROMA     = 1 << 5,
    FRAMEALIGN_FILE_RECOVERY    = 1 << 6,
    FRAMEALIGN_CADENCE_RECOVERY = 1 << 7,
    FRAMEALIGN_CLI_DEFAULTS     = 1 << 8,
    FRAMEALIGN_RATE_MAP         = 1 << 9
};

enum FrameAlignBatchError {
    FRAMEALIGN_INVALID = -1, /* bad arguments, flags or capacity */
    FRAMEALIGN_FAILED  = -2, /* comparison returned an error */
    FRAMEALIGN_PANIC   = -3  /* caught Rust unwind, not a process abort */
};

/* Zero-based indexes. Distance is a matching cost, not a probability. */
typedef struct FrameAlignPair {
    uint32_t reference, candidate, distance;
    uint32_t left_step, right_step, run;
} FrameAlignPair;

typedef struct FrameAlignSceneMark {
    uint32_t id, start, end;      /* half-open frame interval */
    int32_t repeat_of, peer;      /* -1 if absent */
    uint32_t recurring;
} FrameAlignSceneMark;

typedef struct FrameAlignGapHint {
    uint32_t reference, candidate, distance, tier, scene_peer, scope;
    uint32_t left_step, right_step, run, phase_milli, center_sad, ring_sad;
} FrameAlignGapHint;

/* All calls are synchronous. The caller owns every allocation. Supply aligned,
 * initialized arrays valid for the entire call. Inputs are immutable. Writable
 * arrays must be exclusive and disjoint from every other array. Zero-initialize
 * outputs before use. Only read results after success. No pointer is retained.
 *
 * For batch calls, a and b contain na and nb packed thumbnails respectively.
 * Each picture is three 32 x 32 byte planes in full-range gray, Cb, Cr order.
 * Supply one signed microsecond timestamp per picture, INT64_MIN if unknown.
 * Each count is in [1, FRAMEALIGN_MAX_FRAMES]. Only the optional outputs
 * described below may be NULL. Output capacity is in pairs, at least min(na,nb)
 * and at most FRAMEALIGN_MAX_FRAMES. Return the number of pairs, including zero
 * for no correspondence, or a FrameAlignBatchError. No input index is reused
 * unless RATE_MAP is set.
 *
 * Flags 0 selects the ordinary profile. RELOCK excludes FILE_RECOVERY. Use
 * CLI_DEFAULTS alone without marks or hints. CADENCE_RECOVERY requires bits
 * 1..5 and exactly one of RELOCK or FILE_RECOVERY. RATE_MAP requires
 * FILE_RECOVERY, excludes CADENCE_RECOVERY and needs capacity >= max(na,nb).
 * Reserved bits must be zero.
 */
int32_t framealign_batch_v1(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                           const int64_t *apos, const int64_t *bpos, uint32_t flags,
                           FrameAlignPair *out, size_t capacity);

/* Supply both mark arrays (na and nb entries) or neither. */
int32_t framealign_batch_v2(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                           const int64_t *apos, const int64_t *bpos, uint32_t flags,
                           FrameAlignPair *out, size_t capacity,
                           FrameAlignSceneMark *left, FrameAlignSceneMark *right);

/* Optional hints[capacity] are for review only. Stop at tier 0 or capacity. */
int32_t framealign_batch_v3(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                           const int64_t *apos, const int64_t *bpos, uint32_t flags,
                           FrameAlignPair *out, size_t capacity,
                           FrameAlignSceneMark *left, FrameAlignSceneMark *right,
                           FrameAlignGapHint *hints);

typedef struct FrameAlignDeck {
    const uint8_t *pictures;   /* packed 8-bit planar YUV 4:2:0, no padding */
    const uint8_t *thumbnails;
    const int64_t *times;
    size_t count;
    const float *pcm;          /* optional mono 48 kHz, NULL for no audio */
    size_t samples;
    int64_t origin;            /* first audio timestamp in microseconds */
} FrameAlignDeck;

enum FrameAlignCounter {
    FRAMEALIGN_REGIONAL_ADDED, FRAMEALIGN_REPLAY_VETOES,
    FRAMEALIGN_DETAIL_VETOES, FRAMEALIGN_AUDIO_ANCHORS,
    FRAMEALIGN_PRIOR_VETOES, FRAMEALIGN_SUPPORT_VETOES,
    FRAMEALIGN_PHASE_VETOES, FRAMEALIGN_INITIAL_WITHHELD
};

typedef uint32_t FrameAlignStatsV1[7];
typedef uint32_t FrameAlignStatsV2[8];

/* Two decks, same even dimensions >= 32, up to MAX_REGIONAL_PIXELS per
 * deck (width * height * count). Timestamps must be known and strictly
 * increasing. Supply PCM on both decks or neither, only when shared_clock
 * is zero. Supply a known PCM origin and at most FRAMEALIGN_MAX_SAMPLES.
 * Capacity must equal min(counts). Use bits 1..5 plus exactly one recovery
 * mode (RELOCK or FILE_RECOVERY), optionally CADENCE_RECOVERY. shared_clock
 * is 0 or 1. Stats required. v1 omits INITIAL_WITHHELD. Return count or -1. */
int32_t framealign_regional_v1(const FrameAlignDeck decks[2], size_t width, size_t height,
                              uint32_t flags, FrameAlignPair *out, size_t capacity,
                              FrameAlignSceneMark *left, FrameAlignSceneMark *right,
                              FrameAlignGapHint *hints, FrameAlignStatsV1 stats,
                              uint32_t shared_clock);
int32_t framealign_regional_v2(const FrameAlignDeck decks[2], size_t width, size_t height,
                              uint32_t flags, FrameAlignPair *out, size_t capacity,
                              FrameAlignSceneMark *left, FrameAlignSceneMark *right,
                              FrameAlignGapHint *hints, FrameAlignStatsV2 stats,
                              uint32_t shared_clock);

/* Synchronous JSON byte spans are valid only during the callback. No NUL
 * terminator is implied. Do not unwind, longjmp or modify input buffers.
 * Supply a non-null sink and an opaque context (may be NULL). Map indices
 * must be in bounds and nondecreasing, with no duplicate pairs. Return 0
 * on success or -1 on failure. Only events permits NULL for empty arrays. */
typedef void (*FrameAlignSink)(void *ctx, const uint8_t *bytes, int32_t length);
int32_t framealign_events_v1(const uint8_t *a, size_t na, const uint8_t *b, size_t nb,
                            const int64_t *apos, const int64_t *bpos,
                            const FrameAlignPair *map, size_t count,
                            void *ctx, FrameAlignSink sink);
/* One scan byte per timestamp, 'P', 'T', 'B' or '?'. */
int32_t framealign_clock_runs_v1(const int64_t *apos, const uint8_t *ascan, size_t na,
                                const int64_t *bpos, const uint8_t *bscan, size_t nb,
                                const FrameAlignPair *map, size_t count,
                                void *ctx, FrameAlignSink sink);

typedef struct FrameAlignAudio {
    int32_t lag;               /* candidate minus reference in samples */
    uint32_t overlap;
    double correlation, rms_difference, gain_db;
} FrameAlignAudio;

typedef struct FrameAlignAnchor {
    uint32_t reference, candidate;
} FrameAlignAnchor;

/* Non-null mono 48 kHz arrays, each at most FRAMEALIGN_MAX_SAMPLES.
 * audio returns 1 for a verified interval, 0 otherwise. anchors returns
 * a sample-pair count or -1. Delay estimates use microseconds, INT64_MIN
 * when unavailable. Supply the low/high video delay and number of pairs. */
int32_t framealign_audio_v1(const float *a, size_t na, const float *b, size_t nb,
                           FrameAlignAudio *out);
int32_t framealign_anchors_v1(const float *a, size_t na, const float *b, size_t nb,
                             FrameAlignAnchor *out, size_t capacity);
int64_t framealign_delay_us(int32_t lag, int64_t a, int64_t b);
int64_t framealign_av_us(int64_t audio, int64_t low, int64_t high, size_t count);

#ifdef __cplusplus
}
#endif
#endif
