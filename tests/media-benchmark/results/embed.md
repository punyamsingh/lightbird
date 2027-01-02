# Start of an MP4 on a plain page

Made by `tests/media-benchmark/embed.cjs` on 2027-01-02 with Chromium 151.0.7922.34 on AMD Ryzen 7 4800H with Radeon Graphics, win32 10.0.26300.
Versions: @lightbird/player 3.22.0 at 9e5f30f, movi-player 0.4.1. 5 samples each, in turns, with an empty cache. The times are medians.

Each page has one script and one player element with `src`, `autoplay` and `muted`. The MP4 has VP9 video of 8 seconds
(19.8 KB), which Chromium plays itself. Files are served with gzip. CDNs often use Brotli, which is smaller.

## Files of each entry

| Entry | File | Raw | Gzip |
| --- | --- | --- | --- |
| LightBird, classic script | `/lightbird/lightbird-player.global.js` | 46.9 KB | 15.3 KB |
| LightBird, module | `/lightbird/lightbird-player.js` | 46.5 KB | 15.1 KB |
| LightBird package with a bundler | `/app/app.js` | 42.1 KB | 13.3 KB |
|  | `/app/chunk-EK7ODJWE.js` | 0.5 KB | 0.3 KB |
| Movi full, classic script | `/movi/element.global.js` | 12.35 MB | 3.65 MB |
| Movi full, module | `/movi/element.js` | 12.19 MB | 3.65 MB |
| Movi slim, classic script | `/movi/element.slim.global.js` | 5.08 MB | 1.21 MB |
|  | `/movi/movi.wasm` | 5.65 MB | 2.24 MB |
| Movi slim, module | `/movi/element.slim.js` | 4.93 MB | 1.20 MB |
|  | `/movi/movi.wasm` | 5.65 MB | 2.24 MB |
| Movi full, browser first | `/movi/element.global.js` | 12.35 MB | 3.65 MB |
| Movi slim, browser first | `/movi/element.slim.global.js` | 5.08 MB | 1.21 MB |

## Times

Compile is the time to parse and compile scripts, on any thread, without WebAssembly. Run is the time to execute them at
the top level. Both are from separate runs over loopback, because tracing slows the page down. The parser works while the
file arrives, so a little waiting is included.

| Entry | Compile | Run | First frame, 10 Mbit/s, 40 ms | First frame, loopback |
| --- | --- | --- | --- | --- |
| LightBird, classic script | 1.4 ms | 0.9 ms | 233 ms (217 to 247) | 48 ms (41 to 83) |
| LightBird, module | 1.5 ms | 6.1 ms | 250 ms (224 to 261) | 48 ms (41 to 106) |
| LightBird package with a bundler | 1.6 ms | 5.3 ms | 294 ms (289 to 334) | 56 ms (46 to 146) |
| Movi full, classic script | 161.1 ms | 355.5 ms | 4304 ms (4095 to 4671) | 1246 ms (1093 to 1571) |
| Movi full, module | 166.7 ms | 338.1 ms | 3978 ms (3822 to 4178) | 886 ms (696 to 1229) |
| Movi slim, classic script | 98.0 ms | 284.4 ms | 3926 ms (3830 to 4364) | 925 ms (694 to 1412) |
| Movi slim, module | 92.8 ms | 246.6 ms | 3784 ms (3634 to 4083) | 850 ms (591 to 1457) |
| Movi full, browser first | 166.6 ms | 393.2 ms | 3783 ms (3695 to 4472) | 730 ms (645 to 1204) |
| Movi slim, browser first | 95.4 ms | 258.8 ms | 1685 ms (1607 to 1882) | 603 ms (505 to 1115) |

## Requests before the first frame, at 10 Mbit/s, 40 ms

### LightBird, classic script

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/lightbird-script.html` | 0 ms | 73 ms | 0.4 KB |
| `/lightbird/lightbird-player.global.js` | 77 ms | 151 ms | 15.5 KB |
| `/clip.mp4` | 168 ms | 230 ms | 20.0 KB |
| **First frame** | **233 ms** |  |  |

### LightBird, module

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/lightbird-module.html` | 0 ms | 60 ms | 0.4 KB |
| `/lightbird/lightbird-player.js` | 66 ms | 139 ms | 15.3 KB |
| `/clip.mp4` | 159 ms | 247 ms | 20.0 KB |
| **First frame** | **250 ms** |  |  |

### LightBird package with a bundler

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/lightbird-package.html` | 0 ms | 70 ms | 0.4 KB |
| `/app/app.js` | 75 ms | 148 ms | 13.5 KB |
| `/app/chunk-EK7ODJWE.js` | 151 ms | 211 ms | 0.5 KB |
| `/clip.mp4` | 221 ms | 292 ms | 20.0 KB |
| **First frame** | **294 ms** |  |  |

### Movi full, classic script

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-full-script.html` | 0 ms | 70 ms | 0.4 KB |
| `/movi/element.global.js` | 79 ms | 3178 ms | 3.65 MB |
| `https://fonts.googleapis.com/css2` | 3868 ms | blocked or cancelled |  |
| HEAD `/clip.mp4` | 3896 ms | blocked or cancelled |  |
| `/clip.mp4` | 3965 ms | blocked or cancelled |  |
| **First frame** | **4304 ms** |  |  |

### Movi full, module

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-full-module.html` | 0 ms | 69 ms | 0.4 KB |
| `/movi/element.js` | 74 ms | 3154 ms | 3.65 MB |
| `https://fonts.googleapis.com/css2` | 3605 ms | blocked or cancelled |  |
| HEAD `/clip.mp4` | 3625 ms | blocked or cancelled |  |
| `/clip.mp4` | 3702 ms | blocked or cancelled |  |
| **First frame** | **3978 ms** |  |  |

### Movi slim, classic script

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-slim-script.html` | 0 ms | 69 ms | 0.4 KB |
| `/movi/element.slim.global.js` | 74 ms | 1158 ms | 1.21 MB |
| `/movi/movi.wasm` | 1598 ms | 3524 ms | 2.24 MB |
| `https://fonts.googleapis.com/css2` | 1604 ms | blocked or cancelled |  |
| HEAD `/clip.mp4` | 3550 ms | blocked or cancelled |  |
| `/clip.mp4` | 3628 ms | blocked or cancelled |  |
| **First frame** | **3926 ms** |  |  |

### Movi slim, module

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-slim-module.html` | 0 ms | 59 ms | 0.4 KB |
| `/movi/element.slim.js` | 64 ms | 1133 ms | 1.20 MB |
| `/movi/movi.wasm` | 1516 ms | 3431 ms | 2.24 MB |
| `https://fonts.googleapis.com/css2` | 1527 ms | blocked or cancelled |  |
| HEAD `/clip.mp4` | 3456 ms | blocked or cancelled |  |
| `/clip.mp4` | 3528 ms | blocked or cancelled |  |
| **First frame** | **3784 ms** |  |  |

### Movi full, browser first

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-full-native.html` | 0 ms | 73 ms | 0.4 KB |
| `/movi/element.global.js` | 79 ms | 3173 ms | 3.65 MB |
| `https://fonts.googleapis.com/css2` | 3680 ms | blocked or cancelled |  |
| `/clip.mp4` | 3707 ms | 3780 ms | 20.0 KB |
| **First frame** | **3783 ms** |  |  |

### Movi slim, browser first

| Request | Starts | Ends | Received |
| --- | --- | --- | --- |
| `/movi-slim-native.html` | 0 ms | 64 ms | 0.4 KB |
| `/movi/element.slim.global.js` | 68 ms | 1137 ms | 1.21 MB |
| `https://fonts.googleapis.com/css2` | 1601 ms | blocked or cancelled |  |
| `/clip.mp4` | 1618 ms | 1682 ms | 20.0 KB |
| **First frame** | **1685 ms** |  |  |

## Limits

- One computer, headless Chromium, and one short clip. The numbers compare the entries. They do not predict other devices.
- By default Movi plays every file with its own engine, also this MP4, and so loads it at the start. "Browser first" is its
  option `engine="native wasm"`. LightBird always gives an MP4 to the browser, and loads its engine for other files. The
  comparison says nothing about those.
- Movi asks Google Fonts for a stylesheet. The browser of the test reaches no other site, so this request fails at once.
- The LightBird package was bundled with esbuild. Other bundlers give other sizes.
