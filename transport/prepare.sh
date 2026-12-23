#!/usr/bin/env bash
# Stage only pinned, tracked upstream source. No downloads or system installs.
set -euo pipefail
pin=c0dbb901915c175ed24d37019e729dbde360cacd
dvb=74cbf1e9c946cc7fbe08cf8708c2c28c8e4d8880
sub=rust/libltntstools-sys/libdvbpsi
here=$(cd "$(dirname "$0")" && pwd -P)
dest="$here/vendor/libltntstools"
stamp="$dest/.bench-pins"
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ ! -L "$here/vendor" && ! -L "$dest" ]] || fail "Expected regular vendor directories"
if [[ -e "$dest" ]]; then
    [[ -f "$stamp" && $(cat "$stamp") == "$pin $dvb" &&
       -f "$dest/rust/libltntstools-sys/Cargo.toml" && -f "$dest/$sub/configure.ac" ]] ||
        fail "Incomplete or mismatched vendor tree. Move it aside before preparing again."
    exit 0
fi
checkout=${LIBLTNTSTOOLS:-"$here/vendor/sources/libltntstools"}
psi=${LIBDVBPSI:-"$checkout/$sub"}
[[ -d "$checkout" ]] || fail "Set LIBLTNTSTOOLS to a local Git checkout with libdvbpsi initialized. See BUILD.md."
export GIT_NO_LAZY_FETCH=1
git -C "$checkout" cat-file -e "$pin^{commit}" || fail "Missing pinned libltntstools commit $pin"
[[ $(git -C "$checkout" rev-parse "$pin:$sub") == "$dvb" ]] || fail "Unexpected libdvbpsi gitlink"
git -C "$psi" cat-file -e "$dvb^{commit}" || fail "Missing pinned libdvbpsi. Initialize the submodule or set LIBDVBPSI."
mkdir -p "$here/vendor"
staged=$(mktemp -d "$here/vendor/staging.XXXXXXXX")
git -C "$checkout" archive --format=tar "$pin" | tar -xf - -C "$staged"
mkdir -p "$staged/$sub"
git -C "$psi" archive --format=tar "$dvb" | tar -xf - -C "$staged/$sub"
printf '%s %s\n' "$pin" "$dvb" > "$staged/.bench-pins"
mv "$staged" "$dest"
