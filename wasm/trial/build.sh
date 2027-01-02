#!/usr/bin/env bash
# Temporary: builds one output to wasm/out/$VARIANT. KIND is full or pack.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
source "$root/versions.env"
work=$root/.build
out=$root/out/$VARIANT
mkdir -p "$work" "$out"

git init -q "$work/ffmpeg"
git -C "$work/ffmpeg" fetch -q --depth 1 https://github.com/FFmpeg/FFmpeg.git "$FFMPEG_COMMIT"
git -C "$work/ffmpeg" checkout -q FETCH_HEAD
test "$(git -C "$work/ffmpeg" rev-parse HEAD)" = "$FFMPEG_COMMIT"

[ "${ARCH:-}" = wasm ] && arch=(--arch=wasm --enable-simd128) || arch=(--arch=x86_32 --disable-asm)
flags="-${OPT:-Os} -flto -msimd128 -DNDEBUG -ffile-prefix-map=$work=. -ffile-prefix-map=$root=."
zlib=-sUSE_ZLIB=1
parts=(--enable-avcodec)
[ -z "$DECODERS" ] || parts+=(--enable-decoder="$DECODERS")
if [ "$KIND" = pack ]; then
  zlib=
else
  parts+=(--enable-avformat --enable-zlib --enable-demuxer="$DEMUXERS" --enable-parser="$PARSERS" --enable-bsf=extract_extradata)
fi
libs="-lavcodec -lavutil"
case "$KIND:$PACK" in
  full:*) parts+=(--enable-swresample); libs="-lavformat -lavcodec -lswresample -lavutil" ;;
  pack:*audio*) parts+=(--enable-swresample); libs="-lavcodec -lswresample -lavutil" ;;
esac

cd "$work/ffmpeg"
emconfigure ./configure \
  --prefix="$work/install" \
  --enable-cross-compile --target-os=none "${arch[@]}" \
  --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --disable-everything --disable-all --disable-autodetect \
  --disable-runtime-cpudetect --disable-pthreads \
  --disable-programs --disable-doc --disable-debug --disable-network \
  "${parts[@]}" \
  --extra-cflags="$flags $zlib" --extra-ldflags="$flags $zlib" \
  > "$work/configure.log" || { tail -40 "$work/configure.log" ffbuild/config.log; exit 1; }
grep -q '^License: LGPL version 2.1 or later' "$work/configure.log"
emmake make -j"$(nproc)" install > "$work/make.log" 2>&1 || { tail -60 "$work/make.log"; exit 1; }

cd "$root"
node trial/source.mjs "$KIND" "$PACK"
common=($flags -Wall -I"$work/install/include" -L"$work/install/lib" $libs $zlib
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEngine -sENVIRONMENT=web,worker,node
  -sSTACK_SIZE=1048576 -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0 -sMALLOC=emmalloc
  -sEXPORTED_FUNCTIONS=_main,_malloc,_free)
if [ "$KIND" = pack ]; then
  emcc pack.c -o "$out/plain.mjs" "${common[@]}" -sINITIAL_HEAP=1048576 \
    -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAP32,HEAPF32,HEAPF64
else
  common+=(-sINITIAL_MEMORY=16777216 -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=65536
    -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8,HEAP32,HEAPF32,HEAPF64)
  common+=(-sBINARYEN_EXTRA_PASSES=--skip-pass=duplicate-function-elimination)
  emcc full.c -o "$work/named.mjs" "${common[@]}" --emit-symbol-map
  for lib in "$work"/install/lib/*.a; do emnm --defined-only "$lib" > "$work/$(basename "$lib" .a).names" 2> /dev/null; done
  sed -i "s/'engine.c'/'full.c'/; s/lb_(audio|video)_/lb_(audio|video|subtitle)_/" never-waits.mjs
  node never-waits.mjs "$work" "$work/named.mjs.symbols" "$work/remove.txt"
  emcc full.c -o "$out/plain.mjs" "${common[@]}" -sASYNCIFY_REMOVE=@"$work/remove.txt" 2> "$work/slim.log" \
    || { tail -40 "$work/slim.log"; exit 1; }
fi
chmod 644 "$out"/*
node trial/sizes.mjs "$out"
