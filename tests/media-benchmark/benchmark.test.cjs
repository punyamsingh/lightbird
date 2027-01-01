'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { measureNetwork, measureFrameGaps } = require('./browser.cjs');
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
