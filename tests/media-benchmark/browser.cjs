'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { join } = require('node:path');
const { saveDiagnostics } = require('../media-fixtures/diagnostics.cjs');

function installPageProbe() {
  const longTasks = PerformanceObserver.supportedEntryTypes.includes('longtask') ? [] : null;
  if (longTasks) {
    new PerformanceObserver(list => longTasks.push(...list.getEntries().map(e => ({
      at: e.startTime, ms: e.duration,
    })))).observe({ type: 'longtask', buffered: true });
  }
  window.benchmark = {
    longTasks,
    frames: [],
    qoe: [],
    start(element, isMoviHls) {
      this.element = element;
      element.addEventListener('ended', () => { this.endedAt = performance.now(); }, { once: true });
      this.presentationProbe = isMoviHls ? 'adaptive canvas draw after native frame callback' : 'player frame callback';
      element.addEventListener('movi-qoe', event => {
        this.qoe.push(event.detail);
        if (event.detail.type === 'error' && event.detail.fatal) this.mediaError = event.detail.message;
      });
      const record = (now, frame) => {
        if (frame.width > 0 && frame.height > 0) {
          this.frames.push({
            at: frame.presentationTime ?? now, mediaTime: frame.mediaTime,
            width: frame.width, height: frame.height, clock: element.currentTime,
          });
        }
      };
      const capture = (now, frame) => {
        record(now, frame);
        element.requestVideoFrameCallback(capture);
      };
      if (!isMoviHls) {
        element.requestVideoFrameCallback(capture);
        return;
      }

      // Movi's adaptive wrapper draws synchronously from an internal video rVFC
      // into its visible canvas. Its element rVFC bridge covers the queued
      // progressive renderer, so require a real draw in that native callback.
      const canvas = element.shadowRoot.querySelector('canvas');
      let draw = null;
      for (const [prototype, method] of [
        [WebGLRenderingContext.prototype, 'drawArrays'], [WebGL2RenderingContext.prototype, 'drawArrays'],
        [CanvasRenderingContext2D.prototype, 'drawImage'],
      ]) {
        const original = prototype[method];
        prototype[method] = function (...args) {
          const result = original.apply(this, args);
          if (draw && this.canvas === canvas && canvas.style.display !== 'none') draw.painted = true;
          return result;
        };
      }
      const nativeCallback = HTMLVideoElement.prototype.requestVideoFrameCallback;
      HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
        return nativeCallback.call(this, (now, frame) => {
          draw = { painted: false };
          try {
            callback(now, frame);
            if (draw.painted) record(performance.now(), { ...frame, presentationTime: performance.now() });
          } finally {
            draw = null;
          }
        });
      };
    },
    mark() {
      return performance.now();
    },
  };
}

async function measureNetwork(cdp, url) {
  const requests = [];
  const byId = new Map();
  let wallOffset;
  cdp.on('Network.requestWillBeSent', event => {
    wallOffset ??= event.wallTime * 1000 - event.timestamp * 1000;
    const record = {
      url: event.request.url, at: event.timestamp, cached: false,
    };
    byId.set(event.requestId, record);
    requests.push(record);
  });
  cdp.on('Network.responseReceived', event => {
    const record = byId.get(event.requestId);
    if (record) record.cached ||= Boolean(event.response.fromDiskCache || event.response.fromServiceWorker);
  });
  cdp.on('Network.requestServedFromCache', event => {
    const record = byId.get(event.requestId);
    if (record) record.cached = true;
  });
  await cdp.send('Network.enable');
  return firstFrameEpoch => {
    if (!firstFrameEpoch || wallOffset === undefined) return null;
    const cut = (firstFrameEpoch - wallOffset) / 1000;
    const before = requests.filter(record => record.at <= cut && record.url.startsWith(url + '/'));
    const media = before.filter(record => record.url.startsWith(url + '/media/'));
    return {
      requests: before.length, mediaRequests: media.length, cachedRequests: before.filter(record => record.cached).length,
      externalRequests: requests.filter(record => /^https?:/.test(record.url) && !record.url.startsWith(url + '/'))
        .map(record => record.url),
    };
  };
}

async function readPerformance(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}

async function readProcessCpu(browserCdp) {
  const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo');
  return new Map(processInfo.map(process => [process.id, process.cpuTime]));
}

async function prepare(page, item, lane, url, directory) {
  const movi = lane.player === 'movi';
  if (movi) {
    await page.waitForFunction(() => Boolean(customElements.get('movi-player')));
    await page.locator('movi-player').evaluate((element, { config, hls }) => {
      if (config === 'forced-software') element.sw = true;
      if (config === 'automatic-fallback') element.setAttribute('sw', 'auto');
      window.benchmark.start(element, hls);
      document.querySelector('input[type=file]').addEventListener('change', event => {
        element.src = event.target.files[0];
      });
    }, { config: lane.config, hls: item.file.endsWith('.m3u8') });
  } else {
    await page.getByRole('button', { name: 'Open video', exact: true }).waitFor();
    await page.locator('video').evaluate(element => window.benchmark.start(element));
    if (!item.local) {
      await page.getByRole('button', { name: 'Open URL', exact: true }).click();
      await page.getByRole('textbox', { name: 'Video URL' }).fill(`${url}/media/${item.delivery}/${item.file}`);
    }
  }
  if (item.local) {
    const input = page.getByLabel(movi ? 'Open benchmark media' : 'Open video files');
    await input.evaluate(element => element.addEventListener('change', () => {
      window.benchmark.sourceStart = performance.now();
    }, { capture: true, once: true }));
    return () => input.setInputFiles(join(directory, item.file));
  }
  if (movi) {
    return () => page.locator('movi-player').evaluate((player, source) => {
      window.benchmark.sourceStart = performance.now();
      player.src = source;
    }, `${url}/media/${item.delivery}/${item.file}`);
  }
  const submit = page.getByRole('button', { name: 'Add video URL' });
  await submit.evaluate(element => element.form.addEventListener('submit', () => {
    window.benchmark.sourceStart = performance.now();
  }, { capture: true, once: true }));
  return () => submit.click();
}

async function measureSeek(page, target, timeout) {
  // A seek before the video moves belongs to its startup, and is not what a viewer waits for.
  // Larger steps than this are the player's own, to take a picture for the playlist.
  await page.waitForFunction(() => window.benchmark.frames.some(({ mediaTime }, i, frames) =>
    i && mediaTime > frames[i - 1].mediaTime && mediaTime < frames[i - 1].mediaTime + 0.5), undefined, { timeout });
  const mark = await page.evaluate(seconds => {
    const probe = window.benchmark;
    const time = probe.mark();
    probe.element.currentTime = seconds;
    return time;
  }, target);
  try {
    await page.waitForFunction(({ mark, target }) => window.benchmark.frames
      .some(frame => frame.at >= mark && Math.abs(frame.mediaTime - target) <= 0.25), { mark, target }, { timeout });
    return await page.evaluate(({ mark, target }) => window.benchmark.frames
      .find(frame => frame.at >= mark && Math.abs(frame.mediaTime - target) <= 0.25).at - mark, { mark, target });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    return null;
  }
}

async function switchAudio(page, movi, timeout) {
  try {
    let start;
    let acknowledged;
    if (movi) {
      await page.waitForFunction(() => document.querySelector('movi-player').audioTracks.length >= 2, undefined, { timeout });
      const resetAt = await page.locator('movi-player').evaluate(element => {
        const main = Array.from(element.audioTracks).find(track => /^main$/i.test(track.label) || /^(eng|en)$/i.test(track.language));
        if (!main || main.enabled) return null;
        const at = performance.now();
        main.enabled = true;
        return at;
      });
      if (resetAt !== null) {
        // Warm Movi sessions can remember the previous selection. Time the same
        // Main-to-Alternate transition after Main has resumed.
        await page.waitForFunction(at => Array.from(document.querySelector('movi-player').audioTracks)
          .some(track => (/^main$/i.test(track.label) || /^(eng|en)$/i.test(track.language)) && track.enabled)
          && window.benchmark.frames.some(frame => frame.at >= at), resetAt, { timeout });
      }
      start = await page.locator('movi-player').evaluate(element => {
        const alternate = Array.from(element.audioTracks).find(track => /alternate/i.test(track.label) || /^(spa|es)$/i.test(track.language));
        if (!alternate || alternate.enabled) return null;
        const start = performance.now();
        alternate.enabled = true;
        return start;
      });
      if (start === null) return null;
      await page.waitForFunction(() => Array.from(document.querySelector('movi-player').audioTracks)
        .some(track => (/alternate/i.test(track.label) || /^(spa|es)$/i.test(track.language)) && track.enabled), undefined, { timeout });
      acknowledged = await page.evaluate(() => performance.now());
    } else {
      const radio = page.getByRole('radio', { name: /alternate/i });
      await page.getByRole('button', { name: 'Audio track', exact: true }).click({ timeout });
      await radio.waitFor({ state: 'visible', timeout });
      await radio.evaluate(element => element.addEventListener('click', () => {
        window.benchmark.audioMark = performance.now();
      }, { once: true }));
      await radio.click({ timeout });
      await page.waitForFunction(() => [...document.querySelectorAll('[role=radio][aria-checked=true]')]
        .some(element => element.getAttribute('id') === 'audio-1'), undefined, { timeout });
      ({ start, acknowledged } = await page.evaluate(() => ({
        start: window.benchmark.audioMark, acknowledged: performance.now(),
      })));
    }
    await page.waitForFunction(at => window.benchmark.frames.some(frame => frame.at >= at), acknowledged, { timeout });
    return await page.evaluate(({ start, acknowledged }) => window.benchmark.frames
      .find(frame => frame.at >= acknowledged).at - start, { start, acknowledged });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    return null;
  }
}

/** What the Lightbird player recorded about itself, or null for a build without diagnostics. */
async function readDiagnostics(page) {
  const report = await saveDiagnostics(page, 5000, 1000).catch(error => {
    console.warn(`No player diagnostics: ${error.message.split('\n')[0]}`);
    return null;
  });
  const session = report?.sessions.at(-1);
  if (!session) return null;
  const { path, quality, metrics, unavailable } = session;
  return { engine: path?.engine ?? null, audioDecoder: path?.audioDecoder ?? null, quality, ...metrics, unavailable };
}

function measureFrameGaps(frames, start, end, endedAt) {
  if (!(end > start)) return null;
  const gaps = frames.slice(1).map((frame, i) => frame.at - frames[i].at);
  if (endedAt == null || endedAt > end) gaps.push(end - (frames.at(-1)?.at ?? start));
  const stalls = gaps.filter(ms => ms > 250);
  return { count: stalls.length, ms: stalls.reduce((sum, ms) => sum + ms, 0) };
}

const { watchDecoders } = require('./estimates.cjs');

async function runTrial(context, { lane, item, origin, directory, timeout, soak, cache, browserCdp, reportTransfers }) {
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const cdp = await context.newCDPSession(page);
  const reportNetwork = await measureNetwork(cdp, origin);
  const reportDecoders = await watchDecoders(cdp);
  await cdp.send('Performance.enable');
  const heap = [];
  const sampleHeap = async () => {
    heap.push((await readPerformance(cdp)).JSHeapUsedSize);
  };
  let heapSample;
  const sampler = setInterval(() => {
    heapSample ??= sampleHeap().catch(() => {}).finally(() => { heapSample = undefined; });
  }, 200);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const movi = lane.player === 'movi';
  let start;
  let steadyStart;
  let steadyEnd;
  let before;
  let after;
  let cpuBefore;
  let cpuAfter;
  let seekMs = null;
  let audioSwitchMs = null;
  let outcome = 'ok';
  let detail = null;
  try {
    if (cache === 'warm') {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb,local_storage,cookies' });
    }
    const response = await page.goto(origin + (movi ? '/benchmark-movi' : '/'), { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw new Error(`Player document HTTP ${response?.status()}`);
    const load = await prepare(page, item, lane, origin, directory);
    [before, cpuBefore] = await Promise.all([readPerformance(cdp), readProcessCpu(browserCdp)]);
    start = await page.evaluate(() => window.benchmark.mark());
    await load();
    if (!movi) {
      await page.waitForFunction(() => {
        const video = window.benchmark.element;
        return video.error || video.readyState >= 2;
      });
      await page.evaluate(() => {
        const video = window.benchmark.element;
        if (video.error) throw new Error(`MediaError ${video.error.code}: ${video.error.message}`);
        void video.play().catch(() => {});
      });
    }
    await page.waitForFunction(stock => window.benchmark.frames.length > 0 || (stock && window.benchmark.mediaError),
      lane.config === 'stock');
    const mediaError = await page.evaluate(() => !window.benchmark.frames.length && window.benchmark.mediaError);
    if (mediaError) throw new Error(mediaError);
    if (item.seek) seekMs = await measureSeek(page, item.seek, timeout);
    if (item.audioSwitch) audioSwitchMs = await switchAudio(page, movi, timeout);
    steadyStart = await page.evaluate(() => performance.now());
    await delay(soak);
    steadyEnd = await page.evaluate(() => performance.now());
    [after, cpuAfter] = await Promise.all([readPerformance(cdp), readProcessCpu(browserCdp)]);
  } catch (error) {
    outcome = error.name === 'TimeoutError' ? 'timeout' : 'error';
    detail = error.message.split('\n')[0];
  }
  try {
    const snapshot = await page.evaluate(() => {
      const probe = window.benchmark;
      const element = probe?.element;
      const quality = element?.getVideoPlaybackQuality?.();
      return {
        epoch: performance.timeOrigin, isolated: crossOriginIsolated,
        sourceStart: probe?.sourceStart, presentationProbe: probe?.presentationProbe,
        softwareAttribute: element?.getAttribute('sw') ?? null,
        softwarePrompt: element?.shadowRoot?.querySelector('[part~="error-software-button"]')?.checkVisibility() ?? false,
        frames: probe?.frames || [], longTasks: probe?.longTasks ?? null, endedAt: probe?.endedAt,
        qoe: probe?.qoe || [], quality: quality && {
          total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames,
        },
        readyState: element?.readyState ?? null, clock: element?.currentTime ?? null,
      };
    }).catch(() => null);
    // Opens a dialog, so it comes after everything that is measured.
    const diagnostics = movi || !snapshot ? null : await readDiagnostics(page);
    start = snapshot?.sourceStart ?? start;
    const first = snapshot?.frames.find(frame => frame.at >= start);
    const steady = snapshot?.frames.filter(frame => frame.at >= steadyStart && frame.at <= steadyEnd) || [];
    const gaps = snapshot ? measureFrameGaps(steady, steadyStart, steadyEnd, snapshot.endedAt) : null;
    if (outcome === 'ok' && steady.length < 2) {
      outcome = 'no-sustained-frames';
      detail = 'Fewer than two presented frames in the steady playback window';
    }
    const tasks = Number.isFinite(start) ? snapshot?.longTasks?.filter(task => task.at >= start) : null;
    const qoe = snapshot?.qoe || [];
    const frameEpoch = first && snapshot.epoch + first.at;
    return {
      case: item.name, lane: lane.name, cache, outcome, detail, pageErrors: errors,
      isolated: snapshot?.isolated ?? null, readyState: snapshot?.readyState ?? null,
      clockSeconds: snapshot?.clock ?? null, firstFrameMs: first ? first.at - start : null,
      navigationToFrameMs: first?.at ?? null, width: first?.width ?? null, height: first?.height ?? null,
      presentationProbe: snapshot?.presentationProbe ?? null,
      network: frameEpoch ? { ...reportNetwork(frameEpoch), ...reportTransfers(frameEpoch) } : null,
      seekMs, audioSwitchMs, steadyMs: steadyEnd !== undefined ? steadyEnd - steadyStart : null,
      presentedInWindow: steady.length, frameGapsOver250Ms: gaps?.count ?? null,
      gapMs: gaps?.ms ?? null,
      framesReported: snapshot?.quality?.total ?? null, dropsReported: snapshot?.quality?.dropped ?? null,
      mainThreadTaskMs: after && before ? (after.TaskDuration - before.TaskDuration) * 1000 : null,
      chromiumCpuMs: cpuAfter && cpuBefore ? [...cpuAfter].reduce((total, [pid, seconds]) =>
        total + Math.max(0, seconds - (cpuBefore.get(pid) ?? 0)) * 1000, 0) : null,
      peakJsHeapBytes: heap.length ? Math.max(...heap) : null,
      longTaskCount: tasks?.length ?? null, longTaskMs: tasks?.reduce((sum, task) => sum + task.ms, 0) ?? null,
      mediaClockLeadMs: steady.length ? steady.map(frame => (frame.clock - frame.mediaTime) * 1000) : [],
      avDriftMs: null, peakWasmBytes: null, peakRendererBytes: null,
      diagnostics,
      decoders: movi ? null : reportDecoders(),
      decoder: qoe.findLast(event => event.type === 'heartbeat')?.decoder ?? null,
      softwareAttribute: snapshot?.softwareAttribute ?? null, softwarePrompt: snapshot?.softwarePrompt ?? false,
      fallbacks: qoe.filter(event => event.type === 'decode_fallback').map(event => event.codec),
    };
  } finally {
    clearInterval(sampler);
    await page.close();
  }
}

async function identifyBrowser(browser, browserCdp, origin) {
  const { gpu, modelName } = await browserCdp.send('SystemInfo.getInfo');
  return {
    chromium: browser.version(), origin, modelName, gpu: gpu.devices, gpuFeatures: gpu.featureStatus,
  };
}

module.exports = { identifyBrowser, runTrial, readDiagnostics, installPageProbe, measureNetwork, measureFrameGaps };
