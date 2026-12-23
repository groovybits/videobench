// SPDX-License-Identifier: LGPL-2.1-or-later
// Closed WASI reactor. No ambient file descriptors, paths, process or clock.
// FFmpeg receives bytes only through the explicit env.read_at callback.
#include <stdint.h>
#define API(name) __imported_wasi_snapshot_preview1_##name
#define DENY(name,args) int API(name) args { return 8; } // WASI EBADF
DENY(fd_close,(int a))
DENY(fd_fdstat_get,(int a,int b))
DENY(fd_fdstat_set_flags,(int a,int b))
DENY(fd_prestat_get,(int a,int b))
DENY(fd_prestat_dir_name,(int a,int b,int c))
DENY(fd_read,(int a,int b,int c,int d))
DENY(fd_write,(int a,int b,int c,int d))
DENY(fd_seek,(int a,int64_t b,int c,int d))
DENY(path_create_directory,(int a,int b,int c))
DENY(path_open,(int a,int b,int c,int d,int e,int64_t f,int64_t g,int h,int i))
int API(environ_sizes_get)(uint32_t *n,uint32_t *size) { *n=0; *size=0; return 0; }
int API(environ_get)(int x,int y) { return 0; }
// Disable ambient clocks.
int API(clock_time_get)(int id,int64_t precision,uint64_t *out) { *out=0; return 0; }
_Noreturn void API(proc_exit)(int code) { __builtin_trap(); }

DENY(poll_oneoff,(int a,int b,int c,int d))
