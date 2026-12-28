# Matched playback benchmark

Chromium 151.0.7922.34 on win32 10.0.26300 x64. Samples per cache state and workload 3. Steady window 1200 ms.

- lightbird-baseline · fae72e741ba259e546a19db15c61d39aa9aa1763
- lightbird-candidate · 88591939327939268f2baa3c98e1992b075882fc
- movi-stock · movi-player@0.4.1 (eaaa3088aba65454176a180ece2a2ef2af513fa3)
- movi-auto-fallback · movi-player@0.4.1 (eaaa3088aba65454176a180ece2a2ef2af513fa3)
- movi-software · movi-player@0.4.1 (eaaa3088aba65454176a180ece2a2ef2af513fa3)

Times are milliseconds. Start is load to first presented frame. Bytes count same-origin response bodies received before that frame.
Steady trials presented at least two frames in the steady window. Each percentile uses trials that recorded that metric. Start includes trials that presented a first frame even if they failed to sustain playback.

| Workload | Build | Cache | Steady/attempts | Start p50 / p95 / SD (n) | Pre-frame KiB p50 (n) | Seek p50 / p95 (n) | Audio switch p50 / p95 (n) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| native-mp4 | lightbird-baseline | cold | 3/3 | 86.4 / 232.2 / 78.7 (3) | 1238.1 (3) | — / — (0) | — / — (0) |
| native-mp4 | lightbird-baseline | warm | 3/3 | 91.9 / 120.8 / 19.1 (3) | 124.1 (3) | — / — (0) | — / — (0) |
| native-mp4 | lightbird-candidate | cold | 3/3 | 102.7 / 103.5 / 15.5 (3) | 1238.1 (3) | — / — (0) | — / — (0) |
| native-mp4 | lightbird-candidate | warm | 3/3 | 80.1 / 132.1 / 29.0 (3) | 124.1 (3) | — / — (0) | — / — (0) |
| native-mp4 | movi-stock | cold | 3/3 | 354.5 / 421.9 / 35.8 (3) | 12182.4 (3) | — / — (0) | — / — (0) |
| native-mp4 | movi-stock | warm | 3/3 | 330.6 / 342.7 / 8.5 (3) | 12182.4 (3) | — / — (0) | — / — (0) |
| native-webm | lightbird-candidate | cold | 2/3 | 84.7 / 92.1 / 6.7 (3) | 1221.5 (3) | — / — (0) | — / — (0) |
| native-webm | lightbird-candidate | warm | 3/3 | 71.7 / 75.6 / 5.5 (3) | 107.5 (3) | — / — (0) | — / — (0) |
| native-webm | movi-stock | cold | 3/3 | 390.1 / 410.1 / 14.0 (3) | 12165.8 (3) | — / — (0) | — / — (0) |
| native-webm | movi-stock | warm | 3/3 | 379.4 / 405.2 / 13.8 (3) | 12165.8 (3) | — / — (0) | — / — (0) |
| native-webm | lightbird-baseline | cold | 3/3 | 80.6 / 86.1 / 7.8 (3) | 1221.5 (3) | — / — (0) | — / — (0) |
| native-webm | lightbird-baseline | warm | 3/3 | 76.9 / 77.4 / 3.2 (3) | 107.5 (3) | — / — (0) | — / — (0) |
| local-mkv-tracks | movi-stock | cold | 3/3 | 342.4 / 368.1 / 18.0 (3) | 12058.3 (3) | — / — (0) | 57.1 / 60.0 (3) |
| local-mkv-tracks | movi-stock | warm | 3/3 | 364.2 / 368.2 / 8.7 (3) | 12058.3 (3) | — / — (0) | — / — (0) |
| local-mkv-tracks | lightbird-baseline | cold | 3/3 | 130.6 / 209.9 / 51.0 (3) | 1120.7 (3) | — / — (0) | 234.6 / 258.6 (3) |
| local-mkv-tracks | lightbird-baseline | warm | 3/3 | 121.8 / 135.0 / 18.3 (3) | 0.0 (3) | — / — (0) | 235.7 / 315.5 (3) |
| local-mkv-tracks | lightbird-candidate | cold | 3/3 | 109.2 / 148.0 / 24.1 (3) | 1230.2 (3) | — / — (0) | 245.9 / 250.1 (3) |
| local-mkv-tracks | lightbird-candidate | warm | 3/3 | 98.9 / 127.3 / 14.9 (3) | 63.6 (3) | — / — (0) | 231.8 / 254.0 (3) |
| remote-mkv | lightbird-baseline | cold | 3/3 | 78.8 / 81.0 / 5.6 (3) | 1241.3 (3) | — / — (0) | — / — (0) |
| remote-mkv | lightbird-baseline | warm | 3/3 | 81.0 / 81.9 / 1.3 (3) | 127.3 (3) | — / — (0) | — / — (0) |
| remote-mkv | lightbird-candidate | cold | 3/3 | 83.8 / 93.4 / 5.6 (3) | 1241.3 (3) | — / — (0) | — / — (0) |
| remote-mkv | lightbird-candidate | warm | 3/3 | 82.5 / 103.5 / 11.2 (3) | 127.3 (3) | — / — (0) | — / — (0) |
| remote-mkv | movi-stock | cold | 3/3 | 356.4 / 366.5 / 14.1 (3) | 12185.6 (3) | — / — (0) | — / — (0) |
| remote-mkv | movi-stock | warm | 3/3 | 369.5 / 374.0 / 8.2 (3) | 12185.6 (3) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-software | cold | 3/3 | 342.6 / 342.8 / 1.8 (3) | 12058.3 (3) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-software | warm | 3/3 | 322.4 / 330.0 / 6.7 (3) | 12058.3 (3) | — / — (0) | — / — (0) |
| local-mkv-legacy | lightbird-baseline | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | lightbird-baseline | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | lightbird-candidate | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | lightbird-candidate | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-stock | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-stock | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-auto-fallback | cold | 3/3 | 348.3 / 408.7 / 36.4 (3) | 12058.3 (3) | — / — (0) | — / — (0) |
| local-mkv-legacy | movi-auto-fallback | warm | 3/3 | 420.6 / 507.3 / 88.3 (3) | 12058.3 (3) | — / — (0) | — / — (0) |
| long-gop-seek | movi-stock | cold | 3/3 | 325.0 / 348.2 / 12.3 (3) | 12504.1 (3) | 89.6 / 101.7 (3) | — / — (0) |
| long-gop-seek | movi-stock | warm | 3/3 | 313.8 / 358.8 / 24.3 (3) | 12504.1 (3) | 92.5 / 94.0 (3) | — / — (0) |
| long-gop-seek | lightbird-baseline | cold | 3/3 | 86.8 / 91.2 / 3.3 (3) | 1559.8 (3) | 19.1 / 19.3 (3) | — / — (0) |
| long-gop-seek | lightbird-baseline | warm | 3/3 | 83.8 / 86.3 / 5.6 (3) | 445.8 (3) | 21.0 / 21.9 (3) | — / — (0) |
| long-gop-seek | lightbird-candidate | cold | 3/3 | 65.6 / 78.4 / 7.5 (3) | 1559.8 (3) | 19.7 / 19.8 (3) | — / — (0) |
| long-gop-seek | lightbird-candidate | warm | 3/3 | 81.1 / 100.5 / 15.0 (3) | 445.8 (3) | 19.1 / 20.2 (2) | — / — (0) |
| paced-progressive | lightbird-baseline | cold | 3/3 | 587.0 / 589.9 / 6.6 (3) | 1146.0 (3) | — / — (0) | — / — (0) |
| paced-progressive | lightbird-baseline | warm | 2/3 | 604.3 / 605.5 / 18.9 (3) | 32.0 (3) | — / — (0) | — / — (0) |
| paced-progressive | lightbird-candidate | cold | 3/3 | 593.8 / 598.9 / 9.7 (3) | 1146.0 (3) | — / — (0) | — / — (0) |
| paced-progressive | lightbird-candidate | warm | 3/3 | 582.7 / 586.6 / 4.8 (3) | 32.0 (3) | — / — (0) | — / — (0) |
| paced-progressive | movi-stock | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| paced-progressive | movi-stock | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| live-hls | lightbird-candidate | cold | 3/3 | 281.8 / 292.8 / 47.6 (3) | 1636.7 (3) | — / — (0) | — / — (0) |
| live-hls | lightbird-candidate | warm | 3/3 | 265.2 / 271.2 / 47.5 (3) | 21.4 (3) | — / — (0) | — / — (0) |
| live-hls | movi-stock | cold | 3/3 | 200.6 / 212.9 / 8.7 (3) | 12222.9 (3) | — / — (0) | — / — (0) |
| live-hls | movi-stock | warm | 3/3 | 202.4 / 257.7 / 29.5 (3) | 12222.9 (3) | — / — (0) | — / — (0) |
| live-hls | lightbird-baseline | cold | 3/3 | 295.2 / 297.1 / 6.4 (3) | 1687.0 (3) | — / — (0) | — / — (0) |
| live-hls | lightbird-baseline | warm | 3/3 | 272.1 / 272.4 / 2.6 (3) | 21.4 (3) | — / — (0) | — / — (0) |
| 4k-h264-high | movi-stock | cold | 3/3 | 833.8 / 1250.6 / 253.0 (3) | 20494.4 (3) | — / — (0) | — / — (0) |
| 4k-h264-high | movi-stock | warm | 3/3 | 764.9 / 972.2 / 121.7 (3) | 20494.4 (3) | — / — (0) | — / — (0) |
| 4k-h264-high | lightbird-baseline | cold | 2/3 | 265.4 / 370.7 / 117.0 (2) | 4154.0 (2) | — / — (0) | — / — (0) |
| 4k-h264-high | lightbird-baseline | warm | 2/3 | 370.7 / 541.0 / 189.2 (2) | 3392.0 (2) | — / — (0) | — / — (0) |
| 4k-h264-high | lightbird-candidate | cold | 2/3 | 287.1 / 387.1 / 111.1 (2) | 4762.0 (2) | — / — (0) | — / — (0) |
| 4k-h264-high | lightbird-candidate | warm | 3/3 | 236.2 / 480.6 / 152.8 (3) | 3648.0 (3) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-software | cold | 1/3 | 6508.4 / 6750.2 / 268.7 (2) | 17998.4 (2) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-software | warm | 2/3 | 6198.2 / 6293.9 / 106.4 (2) | 17998.4 (2) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | lightbird-baseline | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | lightbird-baseline | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | lightbird-candidate | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | lightbird-candidate | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-stock | cold | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-stock | warm | 0/3 | — / — / — (0) | — (0) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-auto-fallback | cold | 2/3 | 6215.3 / 6548.2 / 212.1 (3) | 17998.4 (3) | — / — (0) | — / — (0) |
| 4k-hevc-main10 | movi-auto-fallback | warm | 2/3 | 6416.2 / 6594.1 / 180.8 (3) | 17998.4 (3) | — / — (0) | — / — (0) |

The JSON and CSV contain individual trials, failure reasons and the remaining counters.
