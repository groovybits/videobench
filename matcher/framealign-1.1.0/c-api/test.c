/* SPDX-License-Identifier: LGPL-2.1-or-later */
#include <framealign/framealign.h>
#include <assert.h>
#include <stdio.h>
#include <string.h>

#define LAYOUT(T, size, base) \
    _Static_assert(sizeof(T) == (size), #T " size"); \
    _Static_assert(_Alignof(T) == _Alignof(base), #T " alignment")
#define FIELD(T, member, byte) \
    _Static_assert(offsetof(T, member) == (byte), #T "." #member)

LAYOUT(FrameAlignPair, 24, uint32_t);
FIELD(FrameAlignPair, reference, 0);
FIELD(FrameAlignPair, candidate, 4);
FIELD(FrameAlignPair, distance, 8);
FIELD(FrameAlignPair, left_step, 12);
FIELD(FrameAlignPair, right_step, 16);
FIELD(FrameAlignPair, run, 20);
LAYOUT(FrameAlignSceneMark, 24, uint32_t);
FIELD(FrameAlignSceneMark, id, 0);
FIELD(FrameAlignSceneMark, start, 4);
FIELD(FrameAlignSceneMark, end, 8);
FIELD(FrameAlignSceneMark, repeat_of, 12);
FIELD(FrameAlignSceneMark, peer, 16);
FIELD(FrameAlignSceneMark, recurring, 20);
LAYOUT(FrameAlignGapHint, 48, uint32_t);
FIELD(FrameAlignGapHint, reference, 0);
FIELD(FrameAlignGapHint, candidate, 4);
FIELD(FrameAlignGapHint, distance, 8);
FIELD(FrameAlignGapHint, tier, 12);
FIELD(FrameAlignGapHint, scene_peer, 16);
FIELD(FrameAlignGapHint, scope, 20);
FIELD(FrameAlignGapHint, left_step, 24);
FIELD(FrameAlignGapHint, right_step, 28);
FIELD(FrameAlignGapHint, run, 32);
FIELD(FrameAlignGapHint, phase_milli, 36);
FIELD(FrameAlignGapHint, center_sad, 40);
FIELD(FrameAlignGapHint, ring_sad, 44);
LAYOUT(FrameAlignStatsV1, 28, uint32_t);
LAYOUT(FrameAlignStatsV2, 32, uint32_t);
LAYOUT(FrameAlignAudio, 32, double);
FIELD(FrameAlignAudio, lag, 0);
FIELD(FrameAlignAudio, overlap, 4);
FIELD(FrameAlignAudio, correlation, 8);
FIELD(FrameAlignAudio, rms_difference, 16);
FIELD(FrameAlignAudio, gain_db, 24);
LAYOUT(FrameAlignAnchor, 8, uint32_t);
FIELD(FrameAlignAnchor, reference, 0);
FIELD(FrameAlignAnchor, candidate, 4);
#if UINTPTR_MAX == UINT64_MAX
LAYOUT(FrameAlignDeck, 56, uint64_t);
FIELD(FrameAlignDeck, pictures, 0);
FIELD(FrameAlignDeck, thumbnails, 8);
FIELD(FrameAlignDeck, times, 16);
FIELD(FrameAlignDeck, count, 24);
FIELD(FrameAlignDeck, pcm, 32);
FIELD(FrameAlignDeck, samples, 40);
FIELD(FrameAlignDeck, origin, 48);
#endif

static void record(void *ctx, const uint8_t *bytes, int32_t length)
{
    int *records = ctx;
    assert(length > 1 && bytes[0] == '{' && bytes[length - 1] == '}');
    ++*records;
}

int main(void)
{
    uint8_t flat[2 * FRAMEALIGN_FRAME_BYTES];
    int64_t time[] = { FRAMEALIGN_UNKNOWN_TIME, 40000 };
    const uint8_t scan[] = "P?";
    FrameAlignPair map[2] = {{0}};
    FrameAlignSceneMark left[2] = {{0}}, right[2] = {{0}};
    FrameAlignGapHint hints[2] = {{0}};
    FrameAlignStatsV1 first = {0};
    FrameAlignStatsV2 second = {0};
    FrameAlignDeck deck = { flat, flat, time, 2, NULL, 0, FRAMEALIGN_UNKNOWN_TIME };
    FrameAlignDeck decks[2] = { deck, deck };
    const uint32_t regional = FRAMEALIGN_RELOCK | FRAMEALIGN_TEXTURE |
        FRAMEALIGN_BLEND_GUARD | FRAMEALIGN_CONTEXT | FRAMEALIGN_GUARD_REPLAYS |
        FRAMEALIGN_GUARD_CHROMA;
    const uint32_t rate = FRAMEALIGN_RATE_MAP | FRAMEALIGN_FILE_RECOVERY;
    const float silence[2] = {0};
    FrameAlignAnchor anchor = {0};
    FrameAlignAudio hit = {0};
    int calls = 0;

    assert(framealign_abi_version() == FRAMEALIGN_ABI_VERSION);
    memset(flat, 128, sizeof(flat));
    assert(framealign_batch_v1(flat, 2, flat, 2, time, time, 0, map, 2) == 0);
    assert(framealign_batch_v1(NULL, 2, flat, 2, time, time, 0, map, 2) == FRAMEALIGN_INVALID);
    assert(framealign_batch_v1(flat, 0, flat, 2, time, time, 0, map, 2) == FRAMEALIGN_INVALID);
    assert(framealign_batch_v1(flat, 2, flat, 2, time, time, 0, map, 1) == FRAMEALIGN_INVALID);
    assert(framealign_batch_v1(flat, 2, flat, 1, time, time, rate, map, 1) == FRAMEALIGN_INVALID);
    assert(framealign_batch_v1(flat, 2, flat, 1, time, time, rate, map, 2) == 0);
    assert(framealign_batch_v2(flat, 2, flat, 2, time, time, 0, map, 2, left, NULL) == FRAMEALIGN_INVALID);
    assert(framealign_batch_v2(flat, 2, flat, 2, time, time, 0, map, 2, left, right) == 0);
    assert(left[0].start == 0 && left[1].end == 2 && right[1].end == 2);
    hints[0].tier = 10;
    assert(framealign_batch_v3(flat, 2, flat, 2, time, time, 0, map, 2, NULL, NULL, hints) == 0);
    assert(!hints[0].tier);
    assert(framealign_regional_v2(decks, 32, 32, regional, map, 2, NULL, NULL, NULL, second, 0) == -1);
    time[0] = 0;
    assert(framealign_regional_v1(decks, 32, 32, regional, map, 2, NULL, NULL, NULL, first, 0) == 0);
    assert(framealign_regional_v2(decks, 32, 32, regional, map, 2, left, right, hints, second, 0) == 0);
    assert(!memcmp(first, second, sizeof(first)));
    assert(framealign_regional_v2(decks, SIZE_MAX, 32, regional, map, 2, left, right, hints, second, 0) == -1);
    assert(framealign_clock_runs_v1(time, scan, 2, time, scan, 2, map, 0, &calls, record) == 0);
    assert(calls > 0);
    assert(framealign_events_v1(flat, 2, flat, 2, time, time, NULL, 0, &calls, record) == 0);
    assert(framealign_events_v1(flat, 2, flat, 2, time, time, map, 2, &calls, record) == -1);
    assert(framealign_events_v1(flat, 2, flat, 2, time, time, map, 0, &calls, NULL) == -1);
    assert(framealign_audio_v1(silence, 2, silence, 2, &hit) == 0);
    assert(framealign_anchors_v1(silence, 2, silence, 2, &anchor, 1) == 0);
    assert(framealign_delay_us(48, -100, 0) == 1100);
    assert(framealign_av_us(1100, 50, 150, 3) == 1000);
    puts("C ABI layout, bounds, profiles and callbacks passed");
    return 0;
}
