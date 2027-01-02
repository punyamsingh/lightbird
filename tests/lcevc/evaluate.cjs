'use strict';

/**
 * Plays LCEVC streams with Shaka Player and V-Nova's decoder in real browsers, and measures what the
 * enhancement gains and costs. See README.md. LightBird does not ship this decoder.
 */

const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const { parseArgs } = require('node:util');
const { chromium, firefox } = require('playwright');

const { values: options } = parseArgs({ options: {
  decoder: { type: 'string' },
  browser: { type: 'string', default: 'msedge' },
  only: { type: 'string', default: 'quality,failures,lightbird' },
  cache: { type: 'string' },
  runs: { type: 'string', default: '3' },
  stream: { type: 'string', default: 'dual' },
  out: { type: 'string' },
} });
if (!options.decoder) throw new Error('--decoder must name an unpacked lcevc_dec.js package');
if (!options.cache) throw new Error('--cache must name a folder outside the repository for the parts of the streams');
mkdirSync(options.cache, { recursive: true });

const ROOT = resolve(__dirname, '../..');
const SHAKA = join(ROOT, 'packages/lightbird/node_modules/shaka-player');
const EMBED = join(ROOT, 'packages/web-component/dist/embed');
const MP4BOX = 'https://cdn.jsdelivr.net/npm/mp4box';
const UPSTREAM = {
  vnova: 'https://d3mfda3gpj3dw1.cloudfront.net/',
  dual: 'https://s3.eu-west-1.amazonaws.com/origin-prod-lon-v-nova.com/lcevcDualTrack/',
  akamai: 'https://dash.akamaized.net/akamai/bbb_30fps/',
};
/** All but `hevc` show Big Buck Bunny, with 30 frames a second. `height` picks a quality. */
const STREAMS = {
  /** The enhancement inside the video track. Test patterns are part of this clip. */
  embedded: { path: 'vnova/vn9s0p86SVbJorX6/master.mpd' },
  /** The enhancement as a track of its own, without and with test patterns. */
  dual: { path: 'dual/1080p30_4Mbps_no_dR/master.mpd' },
  dualPatterns: { path: 'dual/1080p30_4Mbps_with_dR/master.mpd' },
  hevc: { path: 'vnova/vnCTVqNpUs9400xP/master.mpd', height: 1080 },
  plain576: { path: 'akamai/bbb_30fps.mpd', height: 576 },
  plain720: { path: 'akamai/bbb_30fps.mpd', height: 720 },
  plain1080: { path: 'akamai/bbb_30fps.mpd', height: 1080 },
  reference: { path: 'akamai/bbb_30fps.mpd', height: 2160 },
};
const wait = ms => new Promise(done => setTimeout(done, ms));
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const round = (value, digits = 2) => Number(value.toFixed(digits));

const page = decoder => `<!doctype html><meta charset="utf-8"><title>LCEVC</title>
<style>body{margin:0;background:#000}#box{position:relative;width:1920px;height:1080px}
video,canvas{position:absolute;inset:0;width:100%;height:100%}</style>
<div id="box"><video muted playsinline></video><canvas></canvas></div>
<script src="/shaka.js"></script>${decoder ? '<script src="/decoder/lcevc_dec.min.js"></script>' : ''}`;

async function load(url, range, file) {
  if (existsSync(file + '.json')) return { ...JSON.parse(readFileSync(file + '.json', 'utf8')), body: readFileSync(file) };
  const answer = await fetch(url, { headers: range ? { range } : {} });
  const body = Buffer.from(await answer.arrayBuffer());
  const head = { url, status: answer.status, type: answer.headers.get('content-type'), range: answer.headers.get('content-range') };
  if (answer.ok) {
    writeFileSync(file, body);
    writeFileSync(file + '.json', JSON.stringify(head));
  }
  return { ...head, body };
}

/** Serves the page, the decoder, LightBird's standalone files and the streams, whose parts it loads once. */
async function startServer() {
  const cache = new Map();
  const requests = [];
  const upstream = (url, range) => {
    const key = `${url} ${range}`;
    if (!cache.has(key)) {
      cache.set(key, load(url, range, join(options.cache, createHash('sha1').update(key).digest('hex'))).catch(error => { cache.delete(key); throw error; }));
    }
    return cache.get(key);
  };
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    requests.push(pathname);
    const local = pathname === '/shaka.js' ? join(SHAKA, 'dist/shaka-player.dash-es2021.js')
      : pathname.startsWith('/decoder/') ? join(options.decoder, 'dist', pathname.slice(9))
        : pathname.startsWith('/embed/') ? join(EMBED, pathname.slice(7)) : null;
    if (local) {
      if (!existsSync(local)) return response.writeHead(404).end();
      return response.setHeader('Content-Type', local.endsWith('.wasm') ? 'application/wasm' : 'text/javascript').end(readFileSync(local));
    }
    const [, host, path] = /^\/(\w+)\/(.+)$/.exec(pathname) ?? [];
    if (UPSTREAM[host]) {
      const answer = await upstream(UPSTREAM[host] + path, request.headers.range).catch(() => null);
      if (!answer) return response.writeHead(502).end();
      response.writeHead(answer.status, {
        'Cache-Control': 'no-store', 'Content-Type': answer.type ?? 'application/octet-stream', ...answer.range && { 'Content-Range': answer.range },
      });
      return response.end(answer.body);
    }
    response.setHeader('Content-Type', 'text/html').end(pathname === '/plain' ? page(false) : pathname === '/blank' ? '<!doctype html><title>LightBird</title>' : page(true));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Starts a stream and resolves at its first frame. */
async function open(tab, server, name, { enhance = false, start = 60, scaling = true, play = true, path = '/' } = {}) {
  await tab.goto(server.url + (enhance ? path : '/plain'));
  return tab.evaluate(async ([url, height, enhance, start, scaling, play]) => {
    const video = document.querySelector('video');
    const canvas = document.querySelector('canvas');
    const player = new shaka.Player();
    Object.assign(window, { video, canvas, player, errors: [], scaled: 0 });
    player.addEventListener('error', ({ detail }) => errors.push(`${detail.code}`));
    if (height) player.configure({ restrictions: { minHeight: height, maxHeight: height } });
    if (enhance) {
      player.configure({ lcevc: { enabled: true, drawLogo: false, dynamicPerformanceScaling: scaling } });
      player.attachCanvas(canvas);
    } else canvas.remove();
    const began = performance.now();
    const shown = new Promise(done => video.requestVideoFrameCallback(() => done(performance.now() - began)));
    try {
      await player.attach(video);
      await player.load(url, start);
      if (play) await video.play();
    } catch (error) {
      errors.push(String(error.code ?? error));
    }
    const firstFrame = await Promise.race([shown, new Promise(done => setTimeout(() => done(null), 15000))]);
    window.decoder = () => window.LCEVCdec?.instance;
    decoder()?.on?.('performance-dropped', () => { scaled++; });
    let firstEnhanced = null;
    while (enhance && play && performance.now() - began < (firstFrame ?? 0) + 4000) {
      if (decoder()?.isLcevcPresentlyDecoded) { firstEnhanced = performance.now() - began; break; }
      await new Promise(done => requestAnimationFrame(done));
    }
    return { firstFrame: firstFrame && Math.round(firstFrame), firstEnhanced: firstEnhanced && Math.round(firstEnhanced), decoded: `${video.videoWidth}x${video.videoHeight}`, errors };
  }, [`${server.url}/${STREAMS[name].path}`, STREAMS[name].height, enhance, start, scaling, play]);
}

/** Until the next seconds have loaded. */
const buffered = (tab, seconds = 4) => tab.waitForFunction(ahead => {
  const element = window.video ?? window.player.mediaElement;
  const { buffered: ranges, currentTime } = element;
  return Array.from({ length: ranges.length }, (_, i) => ranges.start(i) <= currentTime + 0.1 && ranges.end(i) >= currentTime + ahead).includes(true);
}, seconds, { timeout: 20000 }).then(() => true, () => false);

/**
 * Reads the CPU and GPU time that the browser with this process has used. Windows only. One
 * PowerShell stays open, because starting it takes longer than what is measured.
 */
function startUsage(pid) {
  const shell = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', '-'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: shell.stdout });
  const script = `$all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,KernelModeTime,UserModeTime; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | ? { $ids -contains $_.ParentProcessId } | % ProcessId) | sort -Unique) } while ($ids.Count -gt $n); $cpu = ($all | ? { $ids -contains $_.ProcessId } | % { $_.KernelModeTime + $_.UserModeTime } | measure -Sum).Sum; $gpu = Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine | ? { $_.Name -match '^pid_(\\d+)_' -and $ids -contains [int]$Matches[1] }; $sum = { param($kind) [int64]($gpu | ? { $_.Name -match $kind } | measure RunningTime -Sum).Sum }; "$cpu $(& $sum 'engtype_3D') $(& $sum 'engtype_Video ?Decode')"\n`;
  return {
    read: async () => {
      const answer = once(lines, 'line');
      shell.stdin.write(script);
      const [cpu, gpu3d, gpuDecode] = (await answer)[0].split(' ').map(Number);
      return { at: performance.now(), cpu, gpu3d, gpuDecode };
    },
    close: () => shell.stdin.end(),
  };
}

const SECONDS = 6;
/** Plays one stream alone for a while. */
async function measure(browser, usage, server, name, settings) {
  const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const result = await open(tab, server, name, settings);
  // What starting costs is not part of it.
  await wait(1000);
  const counts = () => tab.evaluate(() => {
    const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
    return { total: totalVideoFrames, dropped: droppedVideoFrames, late: window.decoder()?.totalDroppedFrames ?? 0, time: video.currentTime };
  });
  const before = await usage.read();
  const from = await counts();
  await wait(SECONDS * 1000);
  const to = await counts();
  const after = await usage.read();
  const state = await tab.evaluate(() => ({ scaled, enhanced: !!decoder()?.isLcevcPresentlyDecoded, errors }));
  await tab.close();
  const elapsed = (after.at - before.at) / 1000;
  const share = key => round((after[key] - before[key]) / 1e7 / elapsed * 100, 1);
  return {
    ...result, ...state, cpuPercentOfCore: share('cpu'),
    gpu3dPercent: share('gpu3d'), gpuDecodePercent: share('gpuDecode'),
    frames: to.total - from.total, dropped: to.dropped - from.dropped, decoderDropped: to.late - from.late, playedSeconds: round(to.time - from.time),
  };
}

const MODES = {
  base: [options.stream, {}],
  enhanced: [options.stream, { enhance: true }],
  plain1080: ['plain1080', {}],
};
async function playback(browser, pid, server) {
  const usage = startUsage(pid);
  await usage.read();
  // Fills the memory of the server, so the network has no part in the numbers.
  for (const [name, settings] of Object.values(MODES)) {
    const tab = await browser.newPage();
    await open(tab, server, name, settings);
    await buffered(tab, SECONDS + 2);
    await tab.close();
  }
  const runs = Object.fromEntries(Object.keys(MODES).map(mode => [mode, []]));
  for (let run = 0; run < Number(options.runs); run++) {
    for (const [mode, [name, settings]] of Object.entries(MODES)) runs[mode].push(await measure(browser, usage, server, name, settings));
  }
  usage.close();
  const numbers = ['firstFrame', 'firstEnhanced', 'cpuPercentOfCore', 'gpu3dPercent', 'gpuDecodePercent', 'frames', 'dropped', 'decoderDropped'];
  return Object.fromEntries(Object.entries(runs).map(([mode, list]) => [mode, {
    median: Object.fromEntries(numbers.filter(key => list.every(run => run[key] !== null)).map(key => [key, median(list.map(run => run[key]))])), runs: list,
  }]));
}

/** V-Nova's clip is two frames ahead of the other one, and the decoder can be a little behind. */
const FIRST = 4;
const FRAMES = [35.5, 62, 95, 130, 171, 220, 300, 400];
/** How close the picture is to the 4K version of the film, at the size of the page. */
async function quality(browser, server) {
  const shots = {};
  const queue = [
    ['reference', 'reference', {}], ['base', options.stream, {}], ['plain576', 'plain576', {}], ['plain720', 'plain720', {}], ['plain1080', 'plain1080', {}],
  ];
  const take = async ([label, name, settings]) => {
    const began = performance.now();
    const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    shots[label] = { opened: await open(tab, server, name, { ...settings, start: FRAMES[0] - 1 }), frames: [], active: [] };
    const seek = time => tab.evaluate(async at => {
      video.pause();
      video.currentTime = at;
      await new Promise(done => video.addEventListener('seeked', done, { once: true }));
      await new Promise(done => setTimeout(done, 400));
    }, time);
    const shoot = async () => (await tab.screenshot()).toString('base64');
    /** Pictures that do not depend on the decoder are taken once. */
    const once = async (key, take) => {
      if (settings.enhance) return take();
      const file = join(options.cache, `${label}-${options.stream}-${options.browser}-${key}.png`);
      if (!existsSync(file)) writeFileSync(file, Buffer.from(await take(), 'base64'));
      return readFileSync(file, 'base64');
    };
    const afterPlaying = async time => {
      // The enhancement is often not back for many seconds after a seek, but it is soon after the start.
      if (settings.enhance) await open(tab, server, name, { ...settings, start: time - 6 });
      else await seek(time - 1);
      shots[label].active.push(await tab.evaluate(async at => {
        await video.play();
        await new Promise(done => video.requestVideoFrameCallback(function check(_now, { mediaTime }) {
          if (mediaTime < at - 0.01) video.requestVideoFrameCallback(check);
          else done();
        }));
        const active = !!window.decoder()?.isLcevcPresentlyDecoded;
        video.pause();
        await new Promise(done => setTimeout(done, 400));
        return active;
      }, time));
      return shoot();
    };
    const afterSeek = async time => { await seek(time); return shoot(); };
    for (const time of FRAMES) {
      if (label === 'reference') {
        // The frame that plays when the others stop is not exactly known.
        const near = [];
        for (let i = -FIRST; i <= 3; i++) near.push(await once(`${time}-${i}`, () => afterSeek(time + (i + 0.5) / 30)));
        shots[label].frames.push(near);
      } else shots[label].frames.push(await (label === 'enhancedAfterSeek' ? afterSeek(time + 0.5 / 30) : once(time, () => afterPlaying(time))));
    }
    await tab.close();
    console.error(`quality: ${label} in ${Math.round((performance.now() - began) / 1000)} s`);
  };
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await take(queue.shift()); }));
  // One by one: beside other tabs the decoder falls behind and leaves the enhancement out.
  for (const label of ['enhanced', 'enhancedAfterSeek']) await take([label, options.stream, { enhance: true, scaling: false }]);
  const { reference, ...others } = shots;
  const tab = await browser.newPage();
  const scores = [];
  for (const [i, near] of reference.frames.entries()) {
    scores.push(await tab.evaluate(compare, [Object.fromEntries(Object.entries(others).map(([label, { frames }]) => [label, frames[i]])), near]));
  }
  await tab.close();
  return Object.fromEntries(Object.entries(others).map(([label, { opened, active }]) => {
    const frames = scores.map(({ [label]: { offset, ...score } }) => ({ ...score, offset: offset - FIRST }));
    return [label, {
      decoded: opened.decoded, errors: opened.errors, enhancedPictures: active, psnr: round(mean(frames.map(({ psnr }) => psnr))), ssim: round(mean(frames.map(({ ssim }) => ssim)), 4),
      detail: median(frames.map(({ detail }) => detail)), frames,
    }];
  }));
}

/** Runs in the page. Brightness only, against the nearest of several reference frames. */
async function compare([shots, references]) {
  const luma = async base64 => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    // The clips of Akamai have their size and the time in the picture.
    for (const top of [100, 636]) context.clearRect(508, top, 904, 72);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    const values = new Float32Array(width * height);
    for (let i = 0; i < values.length; i++) values[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
    return { values, width, height };
  };
  const psnrOf = (a, b) => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
    return 10 * Math.log10(255 ** 2 / (sum / (a.length - 2 * 904 * 72)));
  };
  /** How much each point differs from the ones around it. Below the text in the picture. */
  const detailOf = (values, width) => {
    let sum = 0;
    for (let y = 720; y < 1070; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        sum += Math.abs(4 * values[i] - values[i - 1] - values[i + 1] - values[i - width] - values[i + width]);
      }
    }
    return sum;
  };
  const near = await Promise.all(references.map(luma));
  const scores = {};
  for (const [label, shot] of Object.entries(shots)) {
    const { values: a, width, height } = await luma(shot);
    const psnrs = near.map(({ values }) => psnrOf(a, values));
    const offset = psnrs.indexOf(Math.max(...psnrs));
    const b = near[offset].values;
    let total = 0;
    let windows = 0;
    for (let y = 0; y + 8 <= height; y += 4) {
      for (let x = 0; x + 8 <= width; x += 4) {
        if (x > 500 && x < 1412 && ((y > 92 && y < 172) || (y > 628 && y < 708))) continue;
        let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (let j = y; j < y + 8; j++) {
          for (let k = j * width + x, end = k + 8; k < end; k++) { sa += a[k]; sb += b[k]; saa += a[k] * a[k]; sbb += b[k] * b[k]; sab += a[k] * b[k]; }
        }
        const ma = sa / 64, mb = sb / 64;
        total += ((2 * ma * mb + 6.5025) * (2 * (sab / 64 - ma * mb) + 58.5225))
          / ((ma * ma + mb * mb + 6.5025) * (saa / 64 - ma * ma + sbb / 64 - mb * mb + 58.5225));
        windows++;
      }
    }
    scores[label] = {
      psnr: Number(psnrs[offset].toFixed(2)), ssim: Number((total / windows).toFixed(4)), detail: Number((detailOf(a, width) / detailOf(b, width)).toFixed(2)), offset,
    };
  }
  return scores;
}

/**
 * Counts pictures with test patterns: squares that the enhancement changed far more than detail can. The
 * picture without it is the same frame with the canvas hidden.
 */
async function patterns(browser, server) {
  const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await open(tab, server, options.stream, { enhance: true, scaling: false, start: 60 });
  const look = async () => {
    await wait(350);
    const enhanced = (await tab.screenshot({ type: 'jpeg', quality: 90 })).toString('base64');
    await tab.evaluate(() => { canvas.style.opacity = '0'; });
    const base = (await tab.screenshot({ type: 'jpeg', quality: 90 })).toString('base64');
    await tab.evaluate(() => { canvas.style.opacity = ''; });
    return tab.evaluate(async shots => {
      const [a, b] = await Promise.all(shots.map(async shot => {
        const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${shot}`)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      }));
      let marked = 0;
      for (let y = 0; y + 32 <= 1080; y += 32) {
        for (let x = 0; x < 1920; x += 32) {
          let sum = 0;
          for (let j = y; j < y + 32; j++) for (let i = x; i < x + 32; i++) sum += Math.abs(a[(j * 1920 + i) * 4 + 1] - b[(j * 1920 + i) * 4 + 1]);
          if (sum / 1024 > 40) marked++;
        }
      }
      return Number((marked / (33 * 60) * 100).toFixed(1));
    }, [enhanced, base]);
  };
  const seek = time => tab.evaluate(async at => {
    video.pause();
    video.currentTime = at;
    await new Promise(done => video.addEventListener('seeked', done, { once: true }));
  }, time);
  const play = async ms => { await tab.evaluate(() => video.play()); await wait(ms); await tab.evaluate(() => video.pause()); };
  const results = { playedOn: [], afterSeek: [], afterSeekAndPlay: [] };
  for (let i = 0; i < 10; i++) { await play(700); results.playedOn.push(await look()); }
  for (const time of [62, 65, 71, 76, 83, 88, 95, 99, 104, 110]) {
    await seek(time);
    results.afterSeek.push(await look());
    await play(700);
    results.afterSeekAndPlay.push(await look());
  }
  await tab.screenshot({ path: join(options.cache, `patterns-${options.browser}-${options.stream}.png`) });
  await tab.close();
  return Object.fromEntries(Object.entries(results).map(([when, percents]) => [when, { pictures: percents.length, marked: percents.filter(value => value > 1).length, percentOfPicture: percents }]));
}

/** How many of the 8 seconds after a seek show the picture without the enhancement. */
async function seeking(browser, server) {
  const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await open(tab, server, options.stream, { enhance: true, start: 60 });
  await wait(2000);
  const results = {};
  for (const [label, times] of Object.entries({ loaded: [62, 61], notLoaded: [130, 220, 300, 171] })) {
    results[label] = [];
    for (const time of times) {
      results[label].push(await tab.evaluate(async at => {
        video.currentTime = at;
        await new Promise(done => video.addEventListener('seeked', done, { once: true }));
        const began = performance.now();
        let without = 0;
        for (let last = began, now = began; now - began < 8000; last = now) {
          await new Promise(done => requestAnimationFrame(done));
          now = performance.now();
          if (!decoder().isLcevcPresentlyDecoded) without += now - last;
        }
        return Number((without / 1000).toFixed(1));
      }, time));
    }
  }
  await tab.close();
  return results;
}

/** What is left of playback when a part of the decoder is missing. */
async function failures(browser, server) {
  const cases = {
    nothingWrong: [], noScript: ['**/lcevc_dec.min.js'], noWasm: ['**/*.wasm'], noWebGL: [],
    // Playwright does not see what a worker loads in Firefox, so it cannot block that there.
    ...options.browser !== 'firefox' && { noCdn: [`${MP4BOX}**`] },
  };
  const results = {};
  for (const [label, blocked] of Object.entries(cases)) {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
    const outside = new Set();
    context.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(server.url)) outside.add(request.url()); });
    for (const pattern of blocked) await context.route(pattern, route => route.abort());
    if (label === 'noWebGL') await context.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : getContext.call(this, kind, ...rest); };
    });
    const tab = await context.newPage();
    const thrown = [];
    tab.on('pageerror', error => thrown.push(error.message.slice(0, 150)));
    const result = await open(tab, server, 'embedded', { enhance: true });
    if (result.firstFrame) await buffered(tab);
    const from = await tab.evaluate(() => video.currentTime);
    const plays = await tab.waitForFunction(time => video.currentTime > time + 1, from, { timeout: 6000 }).then(() => true, () => false);
    const after = await tab.evaluate(() => {
      const top = document.elementFromPoint(300, 150);
      return { enhanced: !!decoder()?.isLcevcPresentlyDecoded, onTop: top?.tagName, canvasShown: canvas.width > 300 && getComputedStyle(canvas).display !== 'none', canvasClass: canvas.className };
    });
    after.plays = plays;
    const shot = (await tab.screenshot()).toString('base64');
    after.picture = await tab.evaluate(async base64 => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let sum = 0;
      for (let i = 1; i < data.length; i += 4) sum += data[i];
      return Math.round(sum / (data.length / 4)) > 8;
    }, shot);
    await context.close();
    results[label] = { ...result, ...after, thrown: [...new Set(thrown)], outside: [...outside] };
  }
  return results;
}

/** What LightBird as it is makes of these streams, and whether it asks for a decoder. */
async function lightbird(browser, server) {
  const streams = { embedded: 'embedded', dual: 'dual' };
  return Object.fromEntries(await Promise.all(Object.entries(streams).map(async ([label, name]) => {
    const tab = await browser.newPage();
    const asked = [];
    tab.on('request', request => asked.push(request.url()));
    await tab.goto(`${server.url}/blank`);
    await tab.evaluate(async ([script, src]) => {
      await import(script);
      await customElements.whenDefined('lightbird-player');
      const player = document.createElement('lightbird-player');
      window.errors = [];
      player.addEventListener('error', ({ detail }) => errors.push(detail?.code ?? 'error'));
      Object.assign(player, { muted: true, autoplay: true, src });
      document.body.append(player);
      window.player = player;
    }, ['/embed/lightbird-player.js', `${server.url}/${STREAMS[name].path}`]);
    await buffered(tab);
    await wait(3000);
    const result = await tab.evaluate(() => {
      const { mediaElement: video } = player;
      return { plays: video.currentTime > 2, decoded: `${video.videoWidth}x${video.videoHeight}`, levels: player.qualityLevels?.map(({ name: text }) => text), errors };
    });
    await tab.close();
    return [label, { ...result, decoderRequests: asked.filter(url => /lcevc_dec|liblcevc|mp4box/.test(url)).length, enhancementSegments: asked.filter(url => /video=\d+.*dash/.test(decodeURIComponent(url))).map(url => /video=\d+/.exec(decodeURIComponent(url))[0]).filter((id, i, all) => all.indexOf(id) === i) }];
  })));
}

(async () => {
  const server = await startServer();
  const launched = options.browser === 'firefox' ? await firefox.launchServer({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
    : await chromium.launchServer({ channel: options.browser, args: ['--autoplay-policy=no-user-gesture-required'] });
  const browser = await (options.browser === 'firefox' ? firefox : chromium).connect(launched.wsEndpoint());
  const report = {
    browser: `${options.browser} ${browser.version()}`,
    shaka: JSON.parse(readFileSync(join(SHAKA, 'package.json'), 'utf8')).version,
    decoder: JSON.parse(readFileSync(join(options.decoder, 'package.json'), 'utf8')).version,
  };
  const cases = { quality, failures, lightbird };
  const names = options.only.split(',');
  try {
    Object.assign(report, Object.fromEntries(await Promise.all(names.filter(name => cases[name]).map(async name => [name, await cases[name](browser, server)]))));
    // By themselves, because anything beside them would be in the numbers.
    if (names.includes('patterns')) report.patterns = await patterns(browser, server);
    if (names.includes('seeking')) report.seeking = await seeking(browser, server);
    if (names.includes('playback')) report.playback = await playback(browser, launched.process().pid, server);
  } finally {
    await browser.close();
    await launched.close();
    server.close();
  }
  if (options.out) writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 1));
})();
