#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
#
# Rebuilds bz2.wasm: libbzip2's decompressor (bzip2-1.0.6 license, https://sourceware.org/bzip2/)
# plus bz2.c, compiled with zig's clang and wasi-libc. Needs curl and zig 0.17.x. The output is
# committed, so this only runs when bzip2, bz2.c or the flags change.
set -eu

BZIP2_VERSION=1.0.8
BZIP2_SHA256=ab5a03176ee106d3f0fa90e381da478ddae405918153cca248e682cd0c4a2269

case "$(zig version)" in
  0.17.*) ;;
  *) echo "zig 0.17.x required, found $(zig version)" >&2; exit 1 ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl -sSfL -o "$work/bzip2.tar.gz" "https://sourceware.org/pub/bzip2/bzip2-$BZIP2_VERSION.tar.gz"
echo "$BZIP2_SHA256  $work/bzip2.tar.gz" | shasum -a 256 -c - >/dev/null
tar xzf "$work/bzip2.tar.gz" -C "$work"
lib="$work/bzip2-$BZIP2_VERSION"

zig cc -target wasm32-wasi -mexec-model=reactor -O3 -msimd128 -mbulk-memory \
  -Wl,--export=__heap_base -Wl,--export-memory -Wl,-z,stack-size=131072 -Wl,--strip-all \
  -DBZ_NO_STDIO -DNDEBUG \
  -I"$lib" \
  "$here/bz2.c" "$lib/decompress.c" "$lib/huffman.c" "$lib/crctable.c" "$lib/randtable.c" \
  "$lib/bzlib.c" \
  -o "$here/bz2.wasm"

shasum -a 256 "$here/bz2.wasm"
