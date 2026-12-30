'use strict';

const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { parseArgs } = require('node:util');
const { metrics, quantile } = require('./report.cjs');

/**
 * A metric regressed when the candidate's median is above the baseline's by more than the
 * tolerance: the larger of `floor` and `relative` times the baseline median. How the numbers were
 * chosen is in docs/performance-gates.md.
 */
const GATES = {
  firstFrameMs: { label: 'First frame', floor: 50, relative: 0.25, applies: () => true },
  seekMs: { label: 'Seek', floor: 35, relative: 0.25, applies: workload => Boolean(workload.seek) },
  dropRatio: { label: 'Dropped frames', floor: 0.03, relative: 0, applies: () => true },
};

/**
 * Workloads steady enough to gate. The recorded run played the legacy MKV and 4K HEVC in no
 * attempt, and first frames of 4K H.264 ranged from 148 to 560 ms with failures in between.
 */
const GATED_CASES = ['native-mp4', 'native-webm', 'local-mkv-tracks', 'remote-mkv',
  'long-gop-seek', 'paced-progressive', 'live-hls'];

/** Usable samples each build needs per check, and the share of attempts that may lack the metric. */
const MIN_SAMPLES = 8;
const MAX_MISSING = 0.2;

function judge(name, baselineRows, candidateRows, minSamples) {
  const { floor, relative } = GATES[name];
  const measure = rows => {
    const samples = rows.map(row => {
      const value = metrics[name](row);
      return Number.isFinite(value) ? value : null;
    });
    const usable = samples.filter(value => value !== null).sort((a, b) => a - b);
    const n = usable.length;
    return {
      samples, n, median: n ? quantile(usable, 0.5) : null,
      // The range of the middle half, which a few outliers do not widen.
      spread: n ? quantile(usable, 0.75) - quantile(usable, 0.25) : null,
    };
  };
  const baseline = measure(baselineRows);
  const candidate = measure(candidateRows);
  const reasons = [];
  for (const [build, { samples, n }] of Object.entries({ baseline, candidate })) {
    if (n < minSamples) reasons.push(`${build} has ${n} usable samples of ${samples.length}, needs ${minSamples}`);
    else if (samples.length - n > samples.length * MAX_MISSING) {
      reasons.push(`${build} lacks the metric in ${samples.length - n} of ${samples.length} attempts`);
    }
  }
  if (reasons.length) return { baseline, candidate, tolerance: null, status: 'inconclusive', reason: reasons.join('; ') };
  const tolerance = Math.max(floor, relative * baseline.median);
  if (candidate.median - baseline.median > tolerance) return { baseline, candidate, tolerance, status: 'regression', reason: null };
  // About two standard errors of the difference between the medians. Noise above the tolerance
  // could hide a regression of that size.
  const noise = 1.86 * Math.hypot(baseline.spread / Math.sqrt(baseline.n), candidate.spread / Math.sqrt(candidate.n));
  if (noise > tolerance) {
    return { baseline, candidate, tolerance, status: 'inconclusive', reason: `noise of ${show(name, noise)} is more than the tolerance` };
  }
  return { baseline, candidate, tolerance, status: 'pass', reason: null };
}

/**
 * Compares the baseline and candidate trials of one `results.json`.
 *
 * @returns {{ status: 'pass' | 'regression' | 'inconclusive', checks: object[] }}
 */
function compare({ metadata, trials }, { cases = GATED_CASES, minSamples = MIN_SAMPLES } = {}) {
  const checks = cases.flatMap(name => {
    const workload = metadata.workloads.find(item => item.name === name);
    // What to expect comes from the workload, so that a metric nobody recorded is noticed.
    const expected = Object.keys(GATES).filter(metric => GATES[metric].applies(workload ?? {}));
    return ['cold', 'warm'].flatMap(cache => {
      const rows = lane => trials.filter(row => row.case === name && row.cache === cache && row.lane === lane);
      return expected.map(metric => ({
        case: name, cache, metric,
        ...judge(metric, rows('lightbird-baseline'), rows('lightbird-candidate'), minSamples),
      }));
    });
  });
  const has = status => checks.some(check => check.status === status);
  let status = 'pass';
  if (has('regression')) status = 'regression';
  else if (!checks.length || has('inconclusive')) status = 'inconclusive';
  return { status, checks };
}

const show = (metric, value) => {
  if (value === null) return '—';
  return metric === 'dropRatio' ? `${(value * 100).toFixed(1)}%` : `${value.toFixed(1)} ms`;
};

function makeReport({ metadata }, { status, checks }, options = {}) {
  const { cases = GATED_CASES, minSamples = MIN_SAMPLES } = options;
  const [baseline, candidate] = ['baseline', 'candidate'].map(player => metadata.builds.find(build => build.player === player)?.id);
  const { browser, environment, settings } = metadata;
  const order = ['regression', 'inconclusive', 'pass'];
  const rows = [...checks].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return [
    `# Playback comparison: ${status}`, '',
    `- Baseline ${baseline}`,
    `- Candidate ${candidate}`,
    `- Chromium ${browser.chromium}, ${environment.os} ${environment.arch}, ${environment.cpu}, ${environment.logicalCpus} logical CPUs`,
    `- ${settings.samples} samples per build and cache state, ${settings.soakMs} ms steady window, ${settings.timeoutMs} ms timeout`,
    '',
    'A check fails when the candidate median exceeds the baseline median by more than the tolerance: '
      + Object.values(GATES).map(({ label, floor, relative }) => `${label.toLowerCase()} ${floor < 1
        ? `${floor * 100} percentage points` : `the larger of ${floor} ms and ${relative * 100}%`}`).join(', ')
      + `. It is inconclusive with fewer than ${minSamples} usable samples per build, when more than ${MAX_MISSING * 100}% of attempts lack the metric, or when the samples are too noisy for the tolerance.`,
    '',
    '| Result | Workload | Cache | Metric | Baseline median | Candidate median | Change | Tolerance |',
    '| --- | --- | --- | --- | ---: | ---: | ---: | ---: |',
    ...rows.map(({ metric, ...check }) => {
      const both = check.baseline.median !== null && check.candidate.median !== null;
      return `| ${check.status} | ${check.case} | ${check.cache} | ${GATES[metric].label} | ${show(metric, check.baseline.median)} `
        + `| ${show(metric, check.candidate.median)} | ${show(metric, both ? check.candidate.median - check.baseline.median : null)} `
        + `| ${show(metric, check.tolerance)} |`;
    }),
    '', '## Raw samples', '', 'In the order they were taken. A dash is an attempt without the metric.', '',
    ...rows.flatMap(({ metric, ...check }) => [
      `- ${check.status}: ${check.case}, ${check.cache}, ${GATES[metric].label.toLowerCase()}${check.reason ? ` (${check.reason})` : ''}`,
      ...['baseline', 'candidate'].map(build =>
        `  - ${build}: ${check[build].samples.map(value => show(metric, value)).join(', ') || 'no attempts'}`),
    ]),
    '', '## Reproduce', '',
    'Build and serve both commits as tests/media-benchmark/README.md describes, then run this from the candidate checkout on the same kind of machine:', '',
    '```sh',
    `pnpm benchmark:media --baseline http://127.0.0.1:9015 --baseline-id ${baseline} --candidate http://127.0.0.1:9016 --candidate-id ${candidate} `
      + `--cases ${cases.join(',')} --samples ${settings.samples} --soak-ms ${settings.soakMs} --timeout-ms ${settings.timeoutMs}${settings.headed ? ' --headed' : ''} --out out/media-benchmark`,
    `pnpm benchmark:compare --cases ${cases.join(',')} --results out/media-benchmark/results.json`,
    '```', '',
  ].join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      results: { type: 'string', default: 'out/media-benchmark/results.json' },
      cases: { type: 'string', default: GATED_CASES.join(',') },
    },
  });
  const path = resolve(values.results);
  if (!existsSync(path)) throw new Error(`No results at ${path}. Run pnpm benchmark:media first`);
  const results = JSON.parse(readFileSync(path, 'utf8'));
  const options = { cases: values.cases.split(',') };
  const outcome = compare(results, options);
  const report = makeReport(results, outcome, options);
  writeFileSync(join(dirname(path), 'comparison.md'), report);
  console.log(report);
  process.exitCode = { pass: 0, regression: 1, inconclusive: 2 }[outcome.status];
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error);
    process.exitCode = 2;
  }
}

module.exports = { GATED_CASES, GATES, MIN_SAMPLES, compare, makeReport };
