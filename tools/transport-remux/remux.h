#ifndef VB_TRANSPORT_REMUX_H
#define VB_TRANSPORT_REMUX_H

#include <stddef.h>
#include <stdint.h>

/* Caller owns three non-overlapping buffers. Zero on success, negative
 * AVERROR on failure. Only the first *written bytes are valid output. */
int vb_mp4_to_ts(const uint8_t *mp4, size_t length, uint8_t *ts,
                 size_t capacity, size_t *written);
#endif
