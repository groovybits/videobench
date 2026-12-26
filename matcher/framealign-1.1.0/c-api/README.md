# Using libframealign from C

The matching core accepts decoded thumbnail arrays in memory. Building it needs Rust 1.75 or newer, a native linker and GNU Make. Testing also needs a C11 compiler and pkg-config. The installed header is C99-compatible. The library has no FFmpeg, CLI, Python or network requirement at runtime.

## Build and install

Run from the source root on macOS or Linux. Use a dedicated prefix without whitespace. The commands leave system directories alone.

```sh
make -C c-api check
prefix="$PWD/target/local"
make -C c-api install PREFIX="$prefix"
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
pkg-config --modversion libframealign
cc -std=c99 c-api/drop.c $(pkg-config --cflags --libs libframealign) \
   -Wl,-rpath,"$prefix/lib" -o "$prefix/drop"
"$prefix/drop"
```

The [C example](drop.c) and [Rust example](drop.rs) generate the same 12 pictures and remove picture 5 from the candidate. The test compares all 11 triples. Row 5 should read `6 5 0`. The test also links a second C program against the archive and the shared library to check layouts, bounds, valid empty maps, callbacks, regional calls and audio symbols.

The package includes the [header](include/framealign/framealign.h), a static archive, an ABI-major shared library, the linker symlink and `libframealign.pc`. Set `LIBDIR` or `INCLUDEDIR` to override installation directories. A packager can stage files with `DESTDIR` while retaining the final `PREFIX` in pkg-config metadata. For static linking use an archive-only library directory and `pkg-config --static --libs libframealign`. The private link dependencies come from the Rust compiler. With both formats installed the linker can still choose the shared object.

To remove the library files use `make -C c-api uninstall PREFIX="$prefix"` with the same overrides. This leaves the example executable and directories intact.

## Compatibility and safety

* Package 1.1.0 provides ABI 1.0. The package version follows Cargo. The binary interface has a separate version. Check that `framealign_abi_version() >> 16` equals the required major and the low 16 bits are at least the required minor. Version 1.0 is the initial installed interface. Probe the functions required by a client at link time. Older source-only builds predate this package and version symbol.
* Within a major, maintain the calling conventions, field order, types, size, alignment, flag assignments, error codes and ownership of existing entry points. Add new symbols for new records or incompatible call signatures. A breaking replacement requires a new ABI major and shared library identity. Function suffixes select call signatures independently. Matching decisions can change between package releases.
* See the header for units and buffer lengths. All counts are native `size_t`. Do not pack structures or store them as a file format. Allocate and initialize outputs before the call. Independent callers may use disjoint writable storage, with shared read-only inputs. The caller must verify physical lengths, alignment, lifetime and non-overlap. Pointer and count checks cannot prove these properties.
* Batch returns zero for no correspondence. Negative results distinguish invalid arguments, comparison errors and caught panics. Regional and observation APIs have their own error conventions. No result should be consumed on failure. Unwind handling cannot catch process aborts, invalid memory accesses or allocation aborts. Callbacks must return normally.
* Ordinary matches use each input index at most once. A client that explicitly requests rate mapping must handle frame reuse, larger buffers and different coverage accounting. Keep review hints outside scoring.
