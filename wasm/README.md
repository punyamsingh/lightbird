# FFmpeg engine

A small FFmpeg build that lists the tracks and chapters of a media file, returns
its packets, seeks, and decodes audio that browsers cannot, such as AC-3, E-AC-3,
DTS and TrueHD. It also decodes DivX, Xvid, MPEG-1 and MPEG-2 video, and the picture
subtitles of Blu-ray, DVD and television. It asks JavaScript
for the bytes it needs, so a file is never copied whole.

Large decoders that few files need are add-ons: modules of their own, which the player downloads only for
such files. The first is `wmv`, for Windows Media and VC-1. An add-on has only decoders. The engine still reads the file.

- `engine.c`: the C functions. The comments describe the contract.
- `decoders.h`: the functions that decode video and audio, which the engine and the add-ons share.
- `addon.c`: an add-on. `lb_source` takes what `lb_params` of the engine gives for a stream, and returns what the
  functions of `decoders.h` want in place of an engine.
- `build.sh`, `versions.env`: the build, with FFmpeg and the compiler pinned.
- `never-waits.mjs`: run by the build. It lists the functions that never wait for a read, so that they
  get no code for it. That keeps the file smaller and decoding faster.
- `dist/`: the committed build. `manifest.json` lists versions, formats, sizes and licenses.
- `THIRD_PARTY_NOTICES.txt`: the licenses of what is linked in besides FFmpeg.
- `engine.test.mjs`: how to call the engine from JavaScript, and what it promises.

## Change it

Any machine with Docker:

```sh
source wasm/versions.env
docker run --rm -v "$PWD:/src" -w /src "$EMSDK_IMAGE" bash wasm/build.sh
node --test wasm/engine.test.mjs   # needs ffmpeg on PATH, or FFMPEG
```

Commit `dist/` with the change. Without Docker, open a pull request with the source
change: the FFmpeg engine workflow fails because `dist/` is out of date, and its
`ffmpeg-engine` artifact holds the files to commit. The workflow builds the engine
again for every change here and fails unless the result matches `dist/` exactly.

## Add an add-on

Measure the decoder inside the engine first. Up to 30 KB gzip goes into the engine, and more into an add-on.
Put it in an existing one when the same files need it. In `build.sh`, add its decoders, a call of `libraries` and `addon`,
and `name=decoders` at the end of the call of `manifest.mjs`. That writes its codecs to `manifest.json`, where the player finds the add-on. The plan is in
`memory-bank/plans/15-engine-addons.md`.

`lb_params` gives an FFmpeg struct as it is in memory, so an engine and its add-ons must come from one build. The checksums
in `manifest.json` see to that. Pages on plain HTTP cannot check those, so the block begins with its size and the version of FFmpeg.
`lb_source` returns 0 when the version is another one or the block is too short. It cannot tell apart two builds of the same version.

## Data layout

JavaScript reads these structs by byte offset. Pointers and counts are 32-bit. When a change here or
to a function breaks callers, raise `ENGINE_INTERFACE` in `versions.env` and in
`packages/lightbird/src/engine/engine-module.ts`. The package then refuses older engine files
that an app still serves, with an error that names them.

| `Engine` (packet) | Offset | `AudioDecoder` (samples) | Offset |
| --- | --- | --- | --- |
| `pts`, `dts`, `duration`: double, seconds | 0, 8, 16 | `pts`: double, seconds | 0 |
| `data`, `size` | 24, 28 | `samples`, `channels`, `rate` | 8, 12, 16 |
| `stream`, `key` | 32, 36 | `planes`: up to 8 pointers | 20 |

| `VideoDecoder` (picture) | Offset |
| --- | --- |
| `pts`: double, seconds | 0 |
| `width`, `height` | 8, 12 |
| `strides`: 3 integers, then `planes`: 3 pointers | 16, 28 |

| `SubtitleDecoder` (screen) | Offset | `SubtitlePicture` | Offset |
| --- | --- | --- | --- |
| `start`, `end`: double, seconds. `end` is NaN when only the next screen ends it | 0, 8 | `x`, `y`, `width`, `height` | 0, 4, 8, 12 |
| `width`, `height` of the screen, 0 when unknown | 16, 20 | `stride` | 16 |
| `pictures`: how many | 24 | `pixels`, `colours`: pointers. 256 colours of blue, green, red and alpha | 20, 24 |

## License

FFmpeg is used under the LGPL 2.1 or later (`dist/COPYING.LGPLv2.1`). The build
enables no GPL or nonfree parts, and `build.sh` stops if that changes. To use a
modified FFmpeg, change `versions.env` or the sources and build again. Serve the new
`manifest.json` with it: the player checks the files against the manifest next to them.
The other parts are listed in `dist/THIRD_PARTY_NOTICES.txt`.
