#!/usr/bin/env bash
# Builds wasm/dist: the engine, and the add-ons next to it. Run inside the image named in versions.env.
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

# Decoders that few files need. Each add-on is downloaded with the first such file, and the names are also
# those that the player looks for, so they have to be those of the codecs.
wmv_decoders=wmv1,wmv2,wmv3,vc1,wmav1,wmav2,wmapro

# The paths keep build machine names out of the binary.
flags="-Os -flto -msimd128 -DNDEBUG -ffile-prefix-map=$work=. -ffile-prefix-map=$root=."

# Builds the libraries of one output, in a folder of its own: libraries <name> <flags> <configure options>
libraries() {
  local build=$work/$1 flags=$2
  mkdir -p "$build"
  cd "$build"
  # No --enable-gpl and no --enable-nonfree: the result stays under the LGPL.
  emconfigure "$work/ffmpeg/configure" \
    --prefix="$build/install" \
    --enable-cross-compile --target-os=none --arch=x86_32 \
    --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
    --disable-everything --disable-all --disable-autodetect \
    --disable-asm --disable-runtime-cpudetect --disable-pthreads \
    --disable-programs --disable-doc --disable-debug --disable-network \
    --enable-avcodec --enable-swresample "${@:3}" \
    --extra-cflags="$flags" --extra-ldflags="$flags" \
    > configure.log || { tail -40 configure.log ffbuild/config.log; exit 1; }
  grep -q '^License: LGPL version 2.1 or later' configure.log
  emmake make -j"$(nproc)" install > make.log 2>&1 || { tail -60 make.log; exit 1; }
}

# Before two builds ask for it at the same time.
embuilder build zlib > /dev/null
(libraries engine "$flags -sUSE_ZLIB=1" --enable-avformat --enable-zlib \
  --enable-demuxer="$demuxers" --enable-decoder="$decoders" --enable-parser="$parsers" --enable-bsf=extract_extradata) &
engine=$!
(libraries wmv "$flags" --enable-decoder="$wmv_decoders") &
wmv=$!
wait "$engine"
wait "$wmv"

cd "$root"
common=($flags -Wall -Werror -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEngine -sENVIRONMENT=web,worker,node
  -sSTACK_SIZE=1048576 -sALLOW_MEMORY_GROWTH=1 -sFILESYSTEM=0 -sMALLOC=emmalloc -sEXPORTED_FUNCTIONS=_main,_malloc,_free)
link=(engine.c "${common[@]}"
  -I"$work/engine/install/include" -L"$work/engine/install/lib" -lavformat -lavcodec -lswresample -lavutil -sUSE_ZLIB=1
  -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=65536 -sINITIAL_MEMORY=16777216
  -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8,HEAP32,HEAPF32,HEAPF64
  # Equal functions stay apart. Merged ones have one name, which could be that of one that never waits.
  -sBINARYEN_EXTRA_PASSES=--skip-pass=duplicate-function-elimination)
# Linked twice: once for the names of its functions, then with those that never wait for a read left out
# of Asyncify. That makes the file smaller and decoding faster. See never-waits.mjs.
emcc "${link[@]}" -o "$work/named.mjs" --emit-symbol-map
for library in avformat avcodec swresample avutil; do
  emnm --defined-only "$work/engine/install/lib/lib$library.a" > "$work/lib$library.names"
done
node never-waits.mjs "$work" "$work/named.mjs.symbols" "$work/never-waits.txt"
# Warns about every function of the list that the linker has already dropped.
emcc "${link[@]}" -o dist/engine.mjs -sASYNCIFY_REMOVE=@"$work/never-waits.txt" 2> "$work/link.log" \
  || { tail -60 "$work/link.log"; exit 1; }

# An add-on waits for nothing, so it is linked once and without Asyncify.
addon() {
  emcc addon.c "${common[@]}" -I"$work/$1/install/include" -L"$work/$1/install/lib" -lavcodec -lswresample -lavutil \
    -sINITIAL_HEAP=1048576 -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP32,HEAPF32,HEAPF64 -o "dist/$1.mjs"
}
addon wmv

cp "$work/ffmpeg/COPYING.LGPLv2.1" dist/COPYING.LGPLv2.1
cp THIRD_PARTY_NOTICES.txt dist/
# The linker marks the .wasm executable, which git would report as a change.
chmod 644 dist/*
# The version of the zlib that -sUSE_ZLIB downloads is fixed by the image.
zlib=$(sed -n "s/^VERSION = '\(.*\)'$/\1/p" "$(dirname "$(command -v emcc)")/tools/ports/zlib.py")
test -n "$zlib"
node manifest.mjs "$demuxers" "$decoders" "$parsers" "$(emcc -dumpversion)" "$zlib" "wmv=$wmv_decoders"
