// SPDX-License-Identifier: MPL-2.0

// Decompress-only bzip2 for wasm (built by build.sh). libbzip2 allocates its state and one block
// per call, which come from a static arena, so the JS side owns the rest of linear memory for
// staging input and output.

#include <stddef.h>

#include "bzlib.h"

// The state is about 64 KB, the largest block 900,000 32-bit words
static _Alignas(16) unsigned char arena[3600000 + (1 << 17)];
static size_t arenaUsed;

void* malloc(size_t size) {
  size_t start = arenaUsed;
  if (size > sizeof(arena) - start) {
    return NULL;
  }
  arenaUsed = (start + size + 15) & ~(size_t)15;
  return arena + start;
}
void free(void* ptr) { (void)ptr; }

void bz_internal_error(int code) {
  (void)code;
  __builtin_trap();
}

// Decompresses src into dst. Returns the decompressed size, or -1 on any error (corrupt input,
// dst too small).
__attribute__((export_name("decompress"))) int decompress(char* dst, unsigned dstCapacity, char* src, unsigned srcSize) {
  arenaUsed = 0;
  unsigned size = dstCapacity;
  return BZ2_bzBuffToBuffDecompress(dst, &size, src, srcSize, 0, 0) == BZ_OK ? (int)size : -1;
}
