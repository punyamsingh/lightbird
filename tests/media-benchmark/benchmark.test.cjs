'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { measureNetwork, measureFrameGaps } = require('./browser.cjs');
const { bundleDecodeSupport, compareEstimate, watchDecoders } = require('./estimates.cjs');
const { summarizeTransfers } = require('./origin.cjs');
const { distribution, summarize, makeCsv, makeMarkdown } = require('./report.cjs');

test('counts only same-origin bytes observed before the presented frame', async () => {
  const cdp = new EventEmitter();
  cdp.send = async () => {};
  const origin = 'http://127.0.0.1:9010';
  const report = await measureNetwork(cdp, origin);
  cdp.emit('Network.requestWillBeSent', { requestId: '1', timestamp: 10, wallTime: 1010, request: { url: origin + '/media/range/native.mp4' } });
  cdp.emit('Network.requestWillBeSent', { requestId: '2', timestamp: 10.15, wallTime: 1010.15, request: { url: origin + '/cached.js' } });
  cdp.emit('Network.requestServedFromCache', { requestId: '2' });
  cdp.emit('Network.requestWillBeSent', { requestId: '3', timestamp: 10.18, wallTime: 1010.18, request: { url: 'https://example.com/pixel' } });
  cdp.emit('Network.requestWillBeSent', { requestId: '4', timestamp: 10.4, wallTime: 1010.4, request: { url: origin + '/too-late.js' } });
  assert.deepEqual(report(1010200), {
    requests: 2, mediaRequests: 1, cachedRequests: 1,
    externalRequests: ['https://example.com/pixel'],
  });
  assert.equal(report(null), null);
  assert.deepEqual(summarizeTransfers([
    { at: 1010100, bytes: 400, media: true },
    { at: 1010150, bytes: 500, media: false },
    { at: 1010300, bytes: 900, media: true },
  ], 1010200), { bytes: 900, mediaBytes: 400 });
});

test('counts a stall through the end of the window unless playback ended', () => {
  const frames = [{ at: 10 }, { at: 50 }];
  assert.deepEqual(measureFrameGaps(frames, 0, 1200), { count: 1, ms: 1150 });
  assert.deepEqual(measureFrameGaps(frames, 0, 1200, 65), { count: 0, ms: 0 });
  assert.deepEqual(measureFrameGaps([...frames, { at: 1100 }], 0, 1200), { count: 1, ms: 1050 });
  assert.equal(measureFrameGaps([], undefined, undefined), null);
});

test('keeps timeouts, zero counts and unavailable samples distinct in summaries and CSV', () => {
  const base = { case: 'local-mkv', lane: 'baseline', cache: 'cold', mediaClockLeadMs: [] };
  const failed = { ...base, sample: 1, outcome: 'timeout', detail: 'No "frame", timed out', firstFrameMs: null };
  const fast = { ...base, sample: 2, outcome: 'ok', firstFrameMs: 10, seekMs: 0 };
  const slow = { ...base, sample: 3, outcome: 'no-sustained-frames', firstFrameMs: 30, seekMs: 20 };
  assert.deepEqual(distribution([undefined, null, 10, 30]), { n: 2, p50: 20, p95: 29, sd: 10, min: 10, max: 30 });
  const [group] = summarize([failed, fast, slow]);
  assert.equal(group.attempts, 3);
  assert.equal(group.steady, 1);
  assert.equal(group.firstFrameMs.n, 2);
  assert.equal(group.peakWasmBytes.n, 0);
  assert.equal(group.seekMs.min, 0);
  const csv = makeCsv([failed, fast, slow]);
  assert.match(csv, /timeout,"No ""frame"", timed out"/);
  assert.equal(csv.trim().split('\n').length, 4);
  const markdown = makeMarkdown({ browser: {}, environment: {}, settings: {}, builds: [] }, [group]);
  assert.match(markdown, /1\/3 \| 20\.0 \/ 29\.0 \/ 10\.0 \(2\)/);
  assert.match(markdown, /— \/ — \(0\)/);
  assert.doesNotMatch(markdown, /Player diagnostics/);
});

test('reports what the player recorded about itself next to the path it took', () => {
  const row = (lane, diagnostics) => ({ case: 'local-mkv', lane, cache: 'cold', outcome: 'ok', mediaClockLeadMs: [], diagnostics });
  const recorded = { engine: 'native', audioDecoder: 'media-engine', startupMs: 40, stallMs: 0, seekP50Ms: null };
  const groups = summarize([row('baseline', null), row('candidate', recorded), row('candidate', { ...recorded, startupMs: 60 })]);
  assert.deepEqual(groups.map(({ paths }) => paths), [[], ['native / media-engine']]);
  const markdown = makeMarkdown({ browser: {}, environment: {}, settings: {}, builds: [] }, groups);
  assert.match(markdown, /\| local-mkv \| candidate \| cold \| native \/ media-engine \| 50\.0 \(2\) \| 0\.0 \(2\) \| — \(0\) \|/);
  assert.equal(markdown.match(/\| baseline \|/g).length, 1);
});

const support = (status, smooth = null, powerEfficient = null) => ({ status, smooth, powerEfficient });
const hardware = { video: 'D3D11VideoDecoder', hardware: true, audio: 'FFmpegAudioDecoder' };
const results = (estimate, seen) => Object.fromEntries(compareEstimate(estimate, {
  steady: 2, attempts: 2, dropRatio: { n: 2, p50: 0 }, decoders: [hardware, hardware], ...seen,
}).map(({ what, result }) => [what, result]));

test('sets each promise of the browser against what was played', () => {
  const estimate = { video: support('supported', true, true), audio: [support('supported')] };
  assert.deepEqual(results(estimate, {}), { picture: 'agrees', smooth: 'agrees', 'power efficient': 'agrees', sound: 'agrees' });
  assert.deepEqual(results(estimate, { dropRatio: { n: 2, p50: 0.5 }, decoders: [{ video: 'Dav1dVideoDecoder', hardware: false, audio: null }] }),
    { picture: 'agrees', smooth: 'differs', 'power efficient': 'not confirmed', sound: 'differs' });
  const unsupported = { video: support('unsupported'), audio: [support('unsupported')] };
  assert.deepEqual(results(unsupported, { steady: 0, dropRatio: { n: 0, p50: null }, decoders: [] }),
    { picture: 'agrees', smooth: 'no estimate', 'power efficient': 'no estimate', sound: 'not played' });
  assert.equal(results(unsupported, {}).picture, 'differs');
});

test('claims nothing about what the browser did not say or show', () => {
  const unknown = { video: support('unknown'), audio: [] };
  assert.deepEqual(results(unknown, {}), { picture: 'no estimate', smooth: 'no estimate', 'power efficient': 'no estimate' });
  const estimate = { video: support('supported', true, true), audio: [] };
  assert.deepEqual(results(estimate, { steady: 1, decoders: [hardware, { ...hardware, hardware: false }] }),
    { picture: 'mixed trials', smooth: 'agrees', 'power efficient': 'decoder not shown' });
  assert.deepEqual(Object.keys(results({ video: null, audio: [support('supported')] }, {})), ['sound']);
});

test('reads the decoders that Chromium opened', async () => {
  const cdp = new EventEmitter();
  cdp.send = async () => {};
  const report = await watchDecoders(cdp);
  assert.deepEqual(report(), { video: null, audio: null, hardware: null });
  const properties = values => Object.entries(values).map(([name, value]) => ({ name, value }));
  cdp.emit('Media.playerPropertiesChanged', { playerId: '1', properties: properties({ kVideoDecoderName: 'FFmpegVideoDecoder', kIsPlatformVideoDecoder: 'false' }) });
  cdp.emit('Media.playerPropertiesChanged', { playerId: '1', properties: properties({ kVideoDecoderName: 'D3D11VideoDecoder', kIsPlatformVideoDecoder: 'true' }) });
  cdp.emit('Media.playerPropertiesChanged', { playerId: '1', properties: properties({ kAudioDecoderName: 'null' }) });
  assert.deepEqual(report(), { video: 'D3D11VideoDecoder', audio: null, hardware: true });
});

test('lists the estimates in the report, and leaves the table out without them', () => {
  const row = { case: 'native-mp4', lane: 'lightbird-candidate', cache: 'cold', outcome: 'ok', mediaClockLeadMs: [],
    framesReported: 100, dropsReported: 1, decoders: hardware };
  const metadata = { browser: {}, environment: {}, settings: {}, builds: [] };
  const groups = summarize([row, { ...row, cache: 'warm' }, { ...row, lane: 'lightbird-baseline' }]);
  const estimates = { 'native-mp4': { video: support('supported', true, false), audio: [] } };
  const markdown = makeMarkdown({ ...metadata, estimates }, groups);
  assert.match(markdown, /\| native-mp4 \| smooth \| yes \| yes \| D3D11VideoDecoder \| agrees \|/);
  assert.match(markdown, /\| native-mp4 \| power efficient \| no \| yes \| D3D11VideoDecoder \| differs \|/);
  assert.equal(markdown.match(/\| native-mp4 \| picture/g).length, 1);
  assert.doesNotMatch(markdown, /default here/);
  const guess = beyondAnyDevice => makeMarkdown({ ...metadata, estimates, beyondAnyDevice }, groups);
  assert.match(guess({ smooth: true, powerEfficient: false }), /says "smooth" about 8K/);
  assert.match(guess({ smooth: true, powerEfficient: true }), /says "smooth" and "power efficient" about 8K/);
  assert.doesNotMatch(guess({ smooth: false, powerEfficient: false }), /default here/);
  assert.doesNotMatch(makeMarkdown(metadata, groups), /Estimates against playback/);
});

test('bundles the code that the player estimates with', () => {
  assert.match(bundleDecodeSupport(), /assessDecodeSupport/);
});
