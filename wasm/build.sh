#!/usr/bin/env bash
# Builds wasm/dist/engine.{mjs,wasm}. Run inside the image named in versions.env.
set -euo pipefail

root=$(cd "$(dirname "$0")" && pwd)
source "$root/versions.env"
work=${WORK_DIR:-$root/.build}
mkdir -p "$work" "$root/dist"

if [ ! -f "$work/ffmpeg/configure" ]; then
  git init -q "$work/ffmpeg"
  git -C "$work/ffmpeg" fetch -q --depth 1 https://github.com/FFmpeg/FFmpeg.git "$FFMPEG_COMMIT"
  git -C "$work/ffmpeg" checkout -q FETCH_HEAD
fi
test "$(git -C "$work/ffmpeg" rev-parse HEAD)" = "$FFMPEG_COMMIT"

demuxers=matroska,mov,mpegts,mpegps,mpegvideo,avi,asf,flv,ogg,wav,flac,mp3,aac,ac3,eac3,dts,dtshd,truehd
decoders=ac3,eac3,dca,truehd,mlp,aac,aac_latm,mp3,mp2,opus,vorbis,flac,alac
decoders+=,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,pcm_bluray
# Video that no browser decodes: DivX, Xvid, the older Microsoft variants, and that of DVDs and TV recordings.
decoders+=,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4v3,mpeg1video,mpeg2video
# Subtitles that are pictures: those of Blu-ray, DVD and television.
decoders+=,pgssub,dvdsub,dvbsub
parsers=h264,hevc,av1,vp8,vp9,mpeg4video,mpegvideo,vc1,aac,aac_latm,ac3,dca,mlp,mpegaudio,opus,vorbis,flac,dvdsub,dvbsub

# The paths keep build machine names out of the binary.
flags="-Os -flto -msimd128 -DNDEBUG -ffile-prefix-map=$work=. -ffile-prefix-map=$root=."

cd "$work/ffmpeg"
# No --enable-gpl and no --enable-nonfree: the result stays under the LGPL.
emconfigure ./configure \
  --prefix="$work/install" \
  --enable-cross-compile --target-os=none --arch=x86_32 \
  --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --disable-everything --disable-all --disable-autodetect \
  --disable-asm --disable-runtime-cpudetect --disable-pthreads \
  --disable-programs --disable-doc --disable-debug --disable-network \
  --enable-avcodec --enable-avformat --enable-swresample --enable-zlib \
  --enable-demuxer="$demuxers" --enable-decoder="$decoders" --enable-parser="$parsers" \
  --enable-bsf=extract_extradata \
  --extra-cflags="$flags -sUSE_ZLIB=1" --extra-ldflags="$flags -sUSE_ZLIB=1" \
  > "$work/configure.log" || { tail -40 "$work/configure.log" ffbuild/config.log; exit 1; }
grep -q '^License: LGPL version 2.1 or later' "$work/configure.log"
emmake make -j"$(nproc)" install > "$work/make.log" 2>&1 || { tail -60 "$work/make.log"; exit 1; }

cd "$root"
link=(engine.c $flags -Wall -Werror
  -I"$work/install/include" -L"$work/install/lib" -lavformat -lavcodec -lswresample -lavutil -sUSE_ZLIB=1
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEngine -sENVIRONMENT=web,worker,node
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=65536 -sSTACK_SIZE=1048576
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=16777216 -sFILESYSTEM=0 -sMALLOC=emmalloc
  -sEXPORTED_FUNCTIONS=_main,_malloc,_free
  -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8,HEAP32,HEAPF32,HEAPF64
  # Equal functions stay apart. Merged ones have one name, which could be that of one that never waits.
  -sBINARYEN_EXTRA_PASSES=--skip-pass=duplicate-function-elimination)
# Linked twice: once for the names of its functions, then with those that never wait for a read left out
# of Asyncify. That makes the file smaller and decoding faster. See never-waits.mjs.
emcc "${link[@]}" -o "$work/named.mjs" --emit-symbol-map
for library in avformat avcodec swresample avutil; do
  emnm --defined-only "$work/install/lib/lib$library.a" > "$work/lib$library.names"
done
node never-waits.mjs "$work" "$work/named.mjs.symbols" "$work/never-waits.txt"
# Warns about every function of the list that the linker has already dropped.
emcc "${link[@]}" -o dist/engine.mjs -sASYNCIFY_REMOVE=@"$work/never-waits.txt" 2> "$work/link.log" \
  || { tail -60 "$work/link.log"; exit 1; }

cp "$work/ffmpeg/COPYING.LGPLv2.1" dist/COPYING.LGPLv2.1
cp THIRD_PARTY_NOTICES.txt dist/
# The linker marks the .wasm executable, which git would report as a change.
chmod 644 dist/*
# The version of the zlib that -sUSE_ZLIB downloads is fixed by the image.
zlib=$(sed -n "s/^VERSION = '\(.*\)'$/\1/p" "$(dirname "$(command -v emcc)")/tools/ports/zlib.py")
test -n "$zlib"
node manifest.mjs "$demuxers" "$decoders" "$parsers" "$(emcc -dumpversion)" "$zlib"
