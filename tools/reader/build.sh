#!/bin/sh
# Builds the camera's arithmetic twice: once for every browser with SIMD, once for those that also have relaxed SIMD.
# Needs zig 0.13, for example from `pip download ziglang==0.13.0`; name the program in ZIG if it is not on the path.
set -e
here=$(cd "$(dirname "$0")" && pwd)
to=${1:-$here/../../public/reader}
mkdir -p "$to"
build() {
  out=$1
  shift
  "${ZIG:-zig}" cc -target wasm32-freestanding -O3 -msimd128 "$@" -fno-lto -nostdlib -Wall -Wextra \
    -Wl,--no-entry -Wl,--export-memory -Wl,--export=__heap_base -Wl,--strip-all -Wl,-z,stack-size=65536 -o "$to/$out" "$here/reader.c"
}
build reader.wasm
build reader-relaxed.wasm -mrelaxed-simd
ls -l "$to"/reader*.wasm
