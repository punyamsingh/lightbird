'use strict';

const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { join } = require('node:path');

const core = join(__dirname, '..', '..', 'packages', 'lightbird');

/** The code of this checkout that estimates support, as a script that sets `decodeSupport`. */
function bundleDecodeSupport() {
  const fromCore = createRequire(join(core, 'package.json'));
  const { buildSync } = createRequire(fromCore.resolve('tsup'))('esbuild');
  return buildSync({
    entryPoints: [join(core, 'src', 'support', 'decode-support.ts')],
    bundle: true, write: false, format: 'iife', globalName: 'decodeSupport', target: 'es2022',
  }).outputFiles[0].text;
}

/** What FFmpeg says about a file, in the form that it has for MKV. Streams of other containers also have an ID. */
function describeInput(path) {
  const { stderr } = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-nostdin', '-hide_banner', '-i', path], { encoding: 'utf8' });
  return stderr.replace(/(Stream #\d+:\d+)\[0x[\da-f]+\]/g, '$1');
}

/** Asks the browser about each workload before anything plays. `estimates` has a `DecodeSupport` for each. */
async function estimateSupport(browser, origin, directory, cases) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-lightbird-benchmark': 'candidate' } });
  try {
    const page = await context.newPage();
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(bundleDecodeSupport() + '; window.decodeSupport = decodeSupport;');
    const estimates = {};
    for (const { name, file } of cases) {
      const log = describeInput(join(directory, name === 'live-hls' ? 'hls/high/0.ts' : file));
      const estimate = await page.evaluate(text => window.decodeSupport.assessDecodeSupport(text), log);
      if (!estimate.video && !estimate.audio.length) throw new Error(`FFmpeg lists no streams for ${name}`);
      estimates[name] = estimate;
    }
    // No device plays this. A browser that says yes here answers without knowing.
    const beyondAnyDevice = await page.evaluate(() => navigator.mediaCapabilities.decodingInfo({
      type: 'file', video: { contentType: 'video/webm; codecs="vp09.00.61.08"', width: 7680, height: 4320, bitrate: 1e9, framerate: 960 },
    }));
    return { estimates, beyondAnyDevice: { smooth: beyondAnyDevice.smooth, powerEfficient: beyondAnyDevice.powerEfficient } };
  } finally {
    await context.close();
  }
}

/** Chromium's own record of the decoders that it opened in a page. Call the result to read it. */
async function watchDecoders(cdp) {
  const players = new Map();
  cdp.on('Media.playerPropertiesChanged', ({ playerId, properties }) => {
    const player = players.get(playerId) ?? {};
    for (const { name, value } of properties) player[name] = value;
    players.set(playerId, player);
  });
  await cdp.send('Media.enable');
  return () => {
    const seen = [...players.values()];
    const values = name => [...new Set(seen.map(player => player[name]).filter(value => value && value !== 'null'))];
    const platform = values('kIsPlatformVideoDecoder');
    return {
      video: values('kVideoDecoderName').join(', ') || null,
      audio: values('kAudioDecoderName').join(', ') || null,
      hardware: platform.length === 1 ? platform[0] === 'true' : null,
    };
  };
}

/** The same limit as the warnings have for a picture that is not smooth. */
const SMOOTH_DROP_RATIO = 0.2;

/** Whether a prediction came true, or why that cannot be said. */
function verdict(expected, observed, missing) {
  if (expected === null) return 'no estimate';
  if (observed === null) return missing;
  return expected === observed ? 'agrees' : 'differs';
}
const expectation = ({ status }) => status === 'unknown' ? null : status === 'supported';

/**
 * Sets what the browser promised about a workload against what the trials of a Lightbird build saw.
 * `decoders` has what `watchDecoders` read in each trial. A track without an estimate is left out.
 */
function compareEstimate({ video, audio }, { steady, attempts, dropRatio, decoders }) {
  const played = steady > 0;
  const hardware = [...new Set(decoders.map(decoder => decoder.hardware).filter(value => value !== null))];
  const rows = [];
  if (video) {
    rows.push(
      { what: 'picture', expected: expectation(video), observed: steady === attempts || !played ? played : null, missing: 'mixed trials' },
      { what: 'smooth', expected: video.smooth, observed: played && dropRatio.n ? dropRatio.p50 <= SMOOTH_DROP_RATIO : null, missing: 'not played' },
      // A decoder in hardware is the nearest thing to power that Chromium shows. It decodes small
      // pictures in software on purpose, so that alone does not refute the promise.
      { what: 'power efficient', expected: video.powerEfficient, observed: hardware.length === 1 ? hardware[0] : null, missing: 'decoder not shown', refuted: 'not confirmed' },
    );
  }
  if (audio.length) {
    const named = decoders.some(decoder => decoder.audio);
    // Without a picture that plays, a missing audio decoder says nothing about the sound.
    rows.push({ what: 'sound', expected: expectation(audio[0]), observed: named ? true : played ? false : null, missing: 'not played' });
  }
  return rows.map(({ missing, refuted = 'differs', ...row }) => {
    const result = verdict(row.expected, row.observed, missing);
    return { ...row, result: result === 'differs' && row.expected ? refuted : result };
  });
}

module.exports = { bundleDecodeSupport, compareEstimate, estimateSupport, watchDecoders };
