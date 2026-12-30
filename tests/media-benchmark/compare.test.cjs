'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { GATED_CASES, compare, makeReport } = require('./compare.cjs');
const recorded = require('./results/results.json');

// The spread of ten steady attempts, around medians like those of the recorded run.
const spread = [-9, -6, -4, -2, 0, 1, 3, 5, 8, 60];

/** Results of ten attempts per build and cache state. `change` edits the candidate's trials. */
function results(change = row => row) {
  const trials = GATED_CASES.flatMap(name => ['cold', 'warm'].flatMap(cache =>
    ['lightbird-baseline', 'lightbird-candidate'].flatMap(lane => spread.map((offset, i) => {
      const row = {
        case: name, lane, cache, sample: i + 1, outcome: 'ok', firstFrameMs: 90 + offset,
        seekMs: name === 'long-gop-seek' ? 20 + offset / 10 : null, framesReported: 84, dropsReported: i % 5 ? 0 : 1,
      };
      return lane === 'lightbird-candidate' ? change(row) : row;
    }))));
  return { metadata: recorded.metadata, trials };
}

const flagged = ({ checks }, status) => checks.filter(check => check.status === status)
  .map(check => `${check.case} ${check.cache} ${check.metric}`);

test('an unchanged pair passes every check', () => {
  const outcome = compare(results());
  assert.equal(outcome.status, 'pass');
  // First frame and dropped frames of seven workloads and the one seek, cold and warm.
  assert.equal(outcome.checks.length, 30);
  assert.deepEqual(outcome.checks.map(check => check.baseline.samples), outcome.checks.map(check => check.candidate.samples));
});

test('a slower first frame, a slower seek and dropped frames each fail their own check', () => {
  const only = (name, edit) => compare(results(row => row.case === name && row.cache === 'warm' ? { ...row, ...edit(row) } : row));
  const start = only('native-mp4', row => ({ firstFrameMs: row.firstFrameMs + 60 }));
  assert.equal(start.status, 'regression');
  assert.deepEqual(flagged(start, 'regression'), ['native-mp4 warm firstFrameMs']);
  const seek = only('long-gop-seek', row => ({ seekMs: row.seekMs + 40 }));
  assert.equal(seek.status, 'regression');
  assert.deepEqual(flagged(seek, 'regression'), ['long-gop-seek warm seekMs']);
  const drops = only('native-webm', row => ({ dropsReported: row.dropsReported + 4 }));
  assert.equal(drops.status, 'regression');
  assert.deepEqual(flagged(drops, 'regression'), ['native-webm warm dropRatio']);
});

test('differences within the tolerance and improvements pass', () => {
  assert.equal(compare(results(row => ({ ...row, firstFrameMs: row.firstFrameMs + 45 }))).status, 'pass');
  assert.equal(compare(results(row => ({ ...row, firstFrameMs: row.firstFrameMs - 60 }))).status, 'pass');
  // The tolerance grows with a slow baseline: a quarter of about 590 ms.
  const slow = results();
  for (const row of slow.trials) row.firstFrameMs += row.lane === 'lightbird-candidate' ? 600 : 500;
  assert.equal(compare(slow).status, 'pass');
});

test('too few samples and missing metrics are inconclusive', () => {
  // The recorded run took three samples per build.
  const few = compare(recorded);
  assert.equal(few.status, 'inconclusive');
  assert(few.checks.every(check => check.status === 'inconclusive'));
  assert.match(few.checks[0].reason, /3 usable samples of 3, needs 8/);

  const without = compare(results(row => ({ ...row, seekMs: null })));
  assert.equal(without.status, 'inconclusive');
  assert.deepEqual(flagged(without, 'inconclusive'), ['long-gop-seek cold seekMs', 'long-gop-seek warm seekMs']);

  // A candidate that fails to start must not pass on its remaining attempts.
  const failing = results(row => row.case === 'live-hls' && row.sample > 7 ? { ...row, outcome: 'timeout', firstFrameMs: null } : row);
  assert.equal(compare(failing).status, 'inconclusive');
  const many = results();
  many.trials.push(...many.trials.filter(row => row.lane === 'lightbird-candidate').map(row => ({ ...row, firstFrameMs: null })));
  const { checks } = compare(many);
  assert.match(checks[0].reason, /candidate lacks the metric in 10 of 20 attempts/);

  const gone = results();
  gone.trials = gone.trials.filter(row => row.case !== 'native-mp4');
  assert.equal(compare(gone).status, 'inconclusive');
  assert.equal(compare(results(), { cases: [] }).status, 'inconclusive');
  assert.equal(compare(results(row => ({ ...row, framesReported: 0, dropsReported: 0 }))).status, 'inconclusive');
});

test('samples too noisy for the tolerance cannot pass', () => {
  const noisy = results();
  for (const row of noisy.trials) {
    if (row.case === 'native-mp4' && row.cache === 'cold' && row.lane === 'lightbird-baseline') row.firstFrameMs += row.sample % 2 * 200;
  }
  const outcome = compare(noisy);
  assert.equal(outcome.status, 'inconclusive');
  assert.deepEqual(flagged(outcome, 'inconclusive'), ['native-mp4 cold firstFrameMs']);
  assert.match(outcome.checks[0].reason, /^noise of \d+\.\d ms is more than the tolerance$/);
});

test('a regression is reported even when other checks are inconclusive', () => {
  const mixed = compare(results(row => ({ ...row, seekMs: null, firstFrameMs: row.firstFrameMs + 80 })));
  assert.equal(mixed.status, 'regression');
});

test('the report has the raw samples, medians, tolerance and how to run it again', () => {
  const run = results(row => row.case === 'native-mp4' ? { ...row, firstFrameMs: row.sample === 3 ? null : row.firstFrameMs + 100 } : row);
  const report = makeReport(run, compare(run));
  assert.match(report, /^# Playback comparison: regression/);
  assert.match(report, /\| regression \| native-mp4 \| cold \| First frame \| 90\.5 ms \| 191\.0 ms \| 100\.5 ms \| 50\.0 ms \|/);
  assert.match(report, /- baseline: 81\.0 ms, 84\.0 ms, 86\.0 ms/);
  assert.match(report, /- candidate: 181\.0 ms, 184\.0 ms, —, 188\.0 ms/);
  assert.match(report, /pnpm benchmark:media .*--baseline-id fae72e7\w+ .*--candidate-id 8859193\w+/);
  assert.match(report, /pnpm benchmark:compare/);
});
