// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports.
// A disposable, single-job reactor. No pointers or bytes shared across jobs.
#include "remux.h"
#include <errno.h>
#include <stdlib.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define MIB (1024u * 1024u)
static uint8_t *source, *transport;
static size_t size, length;
static int started;

EXPORT(reserve) uint8_t *reserve(size_t n)
{
    if (source || n < 16 || n > 64 * MIB) return NULL;
    size = n;
    return source = malloc(n);
}

EXPORT(convert) int convert(void)
{
    if (!source || started) return -1;
    started = 1;
    size_t cap = size + size / 2 + MIB;
    if (cap > 96 * MIB) cap = 96 * MIB;
    transport = malloc(cap);
    if (!transport) return -2;
    int err = vb_mp4_to_ts(source, size, transport, cap, &length);
    if (err < 0) {
        length = 0;
        if (err == -ENOMEM) return -2;
        if (err == -ENOSPC) return -3;
        return -4;
    }
    return (int)length;
}

EXPORT(result) const uint8_t *result(void)
{
    return length ? transport : NULL;
}
