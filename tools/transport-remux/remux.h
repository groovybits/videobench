// SPDX-License-Identifier: LGPL-2.1-or-later
#ifndef VB_TRANSPORT_REMUX_H
#define VB_TRANSPORT_REMUX_H

#include <stddef.h>
#include <stdint.h>

/* Caller owns three non-overlapping buffers. Zero on success, negative
 * AVERROR on failure. Only the first *written bytes are valid output. */
int vb_mp4_to_ts(const uint8_t *mp4, size_t length, uint8_t *ts,
                 size_t capacity, size_t *written);

/* Poll should_cancel(opaque) synchronously on the calling thread. A nonzero
 * result aborts with AVERROR_EXIT and clears any emitted bytes. The callback
 * may be NULL. Neither it nor opaque is retained after the call. */
int vb_mp4_to_ts_cancelable(const uint8_t *mp4, size_t length, uint8_t *ts,
                            size_t capacity, size_t *written,
                            int (*should_cancel)(void *), void *opaque);
#endif
