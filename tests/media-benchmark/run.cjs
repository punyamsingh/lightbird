'use strict';

const { execFileSync } = require('node:child_process');
const { hash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { arch, cpus, platform, release, totalmem } = require('node:os');
const { join, resolve } = require('node:path');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright');
const { withFixtures } = require('../media-fixtures/server.cjs');
const { checkMovi, openOrigin } = require('./origin.cjs');
const { identifyBrowser, installPageProbe, runTrial } = require('./browser.cjs');
const { estimateSupport } = require('./estimates.cjs');
const { writeReport } = require('./report.cjs');

const workloads = [
  { name: 'native-mp4', file: 'native.mp4' },
  { name: 'native-webm', file: 'native.webm' },
  { name: 'local-mkv-tracks', file: 'benchmark-tracks.mkv', local: true, audioSwitch: true },
  { name: 'local-mkv-dolby', file: 'benchmark-dolby.mkv', local: true, seek: 6 },
  { name: 'remote-mkv', file: 'tracks.mkv' },
  { name: 'local-mkv-legacy', file: 'audio-with-unsupported-video.mkv', local: true, software: true },
  { name: 'long-gop-seek', file: 'long-gop.mp4', seek: 9.5 },
  { name: 'paced-progressive', file: 'long-gop.mp4', delivery: 'slow' },
  { name: 'live-hls', file: 'live/master.m3u8' },
  { name: '4k-h264-high', file: 'uhd-h264.mp4' },
  { name: '4k-hevc-main10', file: 'uhd-hevc.mp4', software: true },
].map(item => ({ delivery: 'range', ...item }));

function tool(name, args) {
  return execFileSync(process.env[name.toUpperCase()] || name, args, { encoding: 'utf8' });
}

async function describeFixtures(directory, cases) {
  const files = [...new Set(cases.flatMap(item => item.name === 'live-hls'
    ? ['hls/master.m3u8', ...['low', 'high'].flatMap(level => [`hls/${level}/index.m3u8`, `hls/${level}/0.ts`])]
    : [item.file]))];
  return Promise.all(files.map(async name => {
    const path = join(directory, name);
    const contents = await readFile(path);
    const streams = name.endsWith('.m3u8') ? null : JSON.parse(tool('ffprobe', [
      '-v', 'error', '-of', 'json', '-show_entries', 'stream=codec_name,profile,width,height,channels,r_frame_rate:stream_tags=title,language', path,
    ])).streams;
    return { name, size: contents.length, sha256: hash('sha256', contents), streams };
  }));
}

function options() {
  const { values } = parseArgs({
    options: {
      baseline: { type: 'string' }, 'baseline-id': { type: 'string' },
      candidate: { type: 'string' }, 'candidate-id': { type: 'string' },
      movi: { type: 'string' }, out: { type: 'string', default: 'out/media-benchmark' },
      cases: { type: 'string' }, samples: { type: 'string', default: '3' },
      'timeout-ms': { type: 'string', default: '10000' }, 'soak-ms': { type: 'string', default: '1200' },
      headed: { type: 'boolean' },
    },
  });
  for (const key of ['baseline', 'baseline-id', 'candidate', 'candidate-id']) {
    if (!values[key]) throw new Error(`--${key} is required. See tests/media-benchmark/README.md`);
  }
  for (const key of ['baseline', 'candidate']) {
    const url = new URL(values[key]);
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/') {
      throw new Error(`--${key} must point to a loopback HTTP origin`);
    }
  }
  for (const key of ['samples', 'timeout-ms', 'soak-ms']) {
    if (!/^\d+$/.test(values[key]) || !Number.isSafeInteger(Number(values[key])) || Number(values[key]) < 1) {
      throw new Error(`--${key} must be a positive integer`);
    }
  }
  const chosen = values.cases?.split(',') || workloads.map(item => item.name);
  const cases = chosen.map(name => {
    const item = workloads.find(workload => workload.name === name);
    if (!item) throw new Error(`Unknown workload: ${name}`);
    return item;
  });
  return {
    baseline: values.baseline, candidate: values.candidate, movi: values.movi && resolve(values.movi), out: resolve(values.out),
    baselineId: values['baseline-id'], candidateId: values['candidate-id'], cases,
    samples: Number(values.samples), timeout: Number(values['timeout-ms']), soak: Number(values['soak-ms']),
    headed: Boolean(values.headed),
  };
}

async function main() {
  const config = options();
  const moviId = config.movi && await checkMovi(config.movi);
  const allBuilds = [
    { name: 'lightbird-baseline', player: 'baseline', id: config.baselineId, config: 'stock' },
    { name: 'lightbird-candidate', player: 'candidate', id: config.candidateId, config: 'stock' },
    { name: 'movi-stock', player: 'movi', id: moviId, config: 'stock' },
    { name: 'movi-auto-fallback', player: 'movi', id: moviId, config: 'automatic-fallback' },
    { name: 'movi-software', player: 'movi', id: moviId, config: 'forced-software' },
  ];
  // Without --movi only the two Lightbird builds are compared.
  const builds = config.movi ? allBuilds : allBuilds.slice(0, 2);
  let liveEpoch = null;
  await withFixtures(async (fixture, directory) => {
    const origin = await openOrigin({
      ...config, fixture, onLiveRequest: () => { liveEpoch ??= performance.now(); },
    });
    try {
      const browser = await chromium.launch({
        headless: !config.headed,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
      });
      try {
        const browserCdp = await browser.newBrowserCDPSession();
        const metadata = {
          schema: 1, startedAt: new Date().toISOString(), builds,
          browser: await identifyBrowser(browser, browserCdp, origin.url),
          environment: { os: `${platform()} ${release()}`, arch: arch(), cpu: cpus()[0]?.model,
            logicalCpus: cpus().length, memoryBytes: totalmem(), ffmpeg: tool('ffmpeg', ['-version']).split(/\r?\n/)[0] },
          settings: {
            samples: config.samples, timeoutMs: config.timeout, soakMs: config.soak, headed: config.headed,
            viewport: { width: 1280, height: 720 }, compression: 'identity',
            cold: 'fresh Chromium browser context', warm: 'second fresh page in the same context with player storage cleared',
            mediaCache: 'no-store', network: { range: 'unthrottled loopback', slow: '4096 bytes per 60 ms per request' },
          },
          workloads: config.cases, fixtures: await describeFixtures(directory, config.cases),
          ...await estimateSupport(browser, origin.url, directory, config.cases),
          unavailable: {
            avDriftMs: 'The tested entry points do not expose synchronized audio output and video presentation timestamps',
            peakWasmBytes: 'Worker and main-thread decoder memory lack a common counter',
            peakRendererBytes: 'The page CDP session exposes JS heap, not renderer process RSS',
            powerUse: 'Chromium names the decoder and says whether it is in hardware, but measures no power',
            lightbirdSoftware: 'The tested Lightbird builds expose no forced software video decoder',
          },
        };
        const rows = [];
        for (const [caseIndex, item] of config.cases.entries()) {
          const lanes = item.software ? builds : builds.slice(0, 3);
          for (let sample = 1; sample <= config.samples; sample++) {
            for (let offset = 0; offset < lanes.length; offset++) {
              const lane = lanes[(offset + caseIndex + sample - 1) % lanes.length];
              const context = await browser.newContext({
                viewport: metadata.settings.viewport,
                extraHTTPHeaders: { 'x-lightbird-benchmark': lane.player },
              });
              try {
                await context.addInitScript(installPageProbe);
                for (const cache of ['cold', 'warm']) {
                  liveEpoch = null;
                  const row = await runTrial(context, { ...config, lane, item, origin: origin.url, directory, cache, browserCdp,
                    reportTransfers: origin.startTransferSample() });
                  rows.push({ sample, ...row });
                  console.log(`${item.name} ${lane.name} ${cache} #${sample} ${row.outcome}`
                    + (row.firstFrameMs === null ? ` · ${row.detail}` : ` · ${row.firstFrameMs.toFixed(0)} ms`));
                }
              } finally {
                await context.close();
              }
            }
          }
          await writeReport(config.out, metadata, rows);
        }
        if (!rows.some(row => row.outcome === 'ok')) throw new Error('No trial presented sustained frames. Inspect the exported failures.');
        console.log(`Wrote ${rows.length} trials to ${config.out}`);
      } finally {
        await browser.close();
      }
    } finally {
      await origin.close();
    }
  }, { benchmark: true, now: () => liveEpoch === null ? 0 : performance.now() - liveEpoch });
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
