/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* A standalone C99 client. Remove reference picture 5 and print the map. */
#include <framealign/framealign.h>
#include <stdio.h>
#include <string.h>

int main(void)
{
    uint8_t a[12][FRAMEALIGN_FRAME_BYTES], b[11][FRAMEALIGN_FRAME_BYTES];
    int64_t time[12];
    FrameAlignPair pairs[11] = {{0}};
    uint32_t seed = 23;
    int n;

    if (framealign_abi_version() >> 16 != FRAMEALIGN_ABI_MAJOR)
        return 1;
    for (int i = 0; i < 12; i++) {
        time[i] = 40000 * i;
        memset(a[i], 128, sizeof(a[i]));
        for (int j = 0; j < 1024; j++) {
            seed = seed * 1664525u + 1013904223u;
            a[i][j] = seed >> 24;
        }
        if (i != 5)
            memcpy(b[i - (i > 5)], a[i], sizeof(a[i]));
    }
    n = framealign_batch_v1(&a[0][0], 12, &b[0][0], 11, time, time, 0, pairs, 11);
    if (n < 0)
        return 1;
    for (int i = 0; i < n; i++)
        printf("%u %u %u\n", (unsigned)pairs[i].reference,
               (unsigned)pairs[i].candidate, (unsigned)pairs[i].distance);
    return 0;
}
