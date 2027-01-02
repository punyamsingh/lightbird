'use strict';

const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { compareEstimate } = require('./estimates.cjs');

function quantile(sorted, p) {
  const index = (sorted.length - 1) * p;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n: 0, p50: null, p95: null, sd: null, min: null, max: null };
  const mean = sorted.reduce((sum, value) => sum + value, 0) / n;
  const variance = sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / n;
  return { n, p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), sd: Math.sqrt(variance), min: sorted[0], max: sorted.at(-1) };
}

const metrics = {
  firstFrameMs: row => row.firstFrameMs,
  navigationToFrameMs: row => row.navigationToFrameMs,
  requestsBeforeFrame: row => row.network?.requests,
  mediaRequestsBeforeFrame: row => row.network?.mediaRequests,
  bytesBeforeFrame: row => row.network?.bytes,
  mediaBytesBeforeFrame: row => row.network?.mediaBytes,
  seekMs: row => row.seekMs,
  audioSwitchMs: row => row.audioSwitchMs,
  mainThreadTaskMs: row => row.mainThreadTaskMs,
  chromiumCpuMs: row => row.chromiumCpuMs,
  longTaskCount: row => row.longTaskCount,
  longTaskMs: row => row.longTaskMs,
  peakJsHeapBytes: row => row.peakJsHeapBytes,
  peakWasmBytes: row => row.peakWasmBytes,
  peakRendererBytes: row => row.peakRendererBytes,
  framesPerSecond: row => row.steadyMs ? row.presentedInWindow * 1000 / row.steadyMs : null,
  frameGapsPerSecond: row => row.steadyMs && Number.isFinite(row.frameGapsOver250Ms)
    ? row.frameGapsOver250Ms * 1000 / row.steadyMs : null,
  frameGapMs: row => row.gapMs,
  dropRatio: row => row.framesReported ? row.dropsReported / row.framesReported : null,
  mediaClockLeadMs: row => distribution(row.mediaClockLeadMs).p50,
  avDriftMs: row => row.avDriftMs,
  selfStartupMs: row => row.diagnostics?.startupMs,
  selfStallMs: row => row.diagnostics?.stallMs,
  selfSeekMs: row => row.diagnostics?.seekP50Ms,
};

function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = [row.case, row.lane, row.cache].join('/');
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const [first] = group;
    return {
      case: first.case, lane: first.lane, cache: first.cache, attempts: group.length,
      steady: group.filter(row => row.outcome === 'ok').length,
      outcomes: Object.fromEntries([...new Set(group.map(row => row.outcome))]
        .map(outcome => [outcome, group.filter(row => row.outcome === outcome).length])),
      decoders: group.map(row => row.decoders).filter(Boolean),
      paths: [...new Set(group.filter(row => row.diagnostics?.engine).map(({ diagnostics }) =>
        `${diagnostics.engine} / ${diagnostics.audioDecoder ?? 'unreported'}`))],
      ...Object.fromEntries(Object.entries(metrics).map(([metric, get]) => [metric, distribution(group.map(get))])),
    };
  });
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function makeCsv(rows) {
  const headers = ['case', 'lane', 'cache', 'sample', 'outcome', 'detail', 'width', 'height', ...Object.keys(metrics)];
  return [
    headers.join(','),
    ...rows.map(row => headers.map(key => csvCell(metrics[key] ? metrics[key](row) : row[key])).join(',')),
  ].join('\n') + '\n';
}

function display(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '—';
}

const answer = value => value === null ? '—' : value ? 'yes' : 'no';

/** What the browser promised about each workload, next to what the newest build saw of it. */
function estimateLines({ estimates, beyondAnyDevice }, groups) {
  const rows = groups.filter(({ lane, cache, case: name }) =>
    lane === 'lightbird-candidate' && cache === 'cold' && estimates?.[name]).flatMap(group => {
    const names = key => [...new Set(group.decoders.map(decoder => decoder[key]).filter(Boolean))].join(', ') || '—';
    return compareEstimate(estimates[group.case], group).map(({ what, expected, observed, result }) =>
      `| ${group.case} | ${what} | ${answer(expected)} | ${answer(observed)} | ${what === 'sound' ? names('audio') : names('video')} | ${result} |`);
  });
  if (!rows.length) return [];
  const defaults = [beyondAnyDevice?.smooth && 'smooth', beyondAnyDevice?.powerEfficient && 'power efficient'].filter(Boolean);
  return ['', '## Estimates against playback', '',
    'The estimate comes from the APIs of the browser, before anything plays. The observation is from the cold trials of the candidate. '
      + 'Smooth means that at most a fifth of the frames was dropped. Power use is not measured: the observation is whether the decoder is in hardware.', '',
    ...defaults.length ? [`This browser also says ${defaults.map(word => `"${word}"`).join(' and ')} about 8K at 960 frames a second, which no device plays. That answer is a default here: the profile is new, and has no playback to go by.`, ''] : [],
    '| Workload | Question | Estimate | Observed | Decoder | Result |',
    '| --- | --- | --- | --- | --- | --- |', ...rows];
}

function makeMarkdown(metadata, groups) {
  const lines = [
    '# Matched playback benchmark', '',
    `Chromium ${metadata.browser.chromium} on ${metadata.environment.os} ${metadata.environment.arch}. `
      + `Samples per cache state and workload ${metadata.settings.samples}. Steady window ${metadata.settings.soakMs} ms.`,
    '',
    ...metadata.builds.map(build => `- ${build.name} · ${build.id}`),
    '',
    'Times are milliseconds. Start is load to first presented frame. Bytes count same-origin response bodies received before that frame.',
    'Steady trials presented at least two frames in the steady window. Each percentile uses trials that recorded that metric. Start includes trials that presented a first frame even if they failed to sustain playback.',
    '',
    '| Workload | Build | Cache | Steady/attempts | Start p50 / p95 / SD (n) | Pre-frame KiB p50 (n) | Seek p50 / p95 (n) | Audio switch p50 / p95 (n) |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const group of groups) {
    const { firstFrameMs, bytesBeforeFrame, seekMs, audioSwitchMs } = group;
    lines.push(`| ${group.case} | ${group.lane} | ${group.cache} | ${group.steady}/${group.attempts} `
      + `| ${display(firstFrameMs.p50)} / ${display(firstFrameMs.p95)} / ${display(firstFrameMs.sd)} (${firstFrameMs.n}) `
      + `| ${display(bytesBeforeFrame.p50 === null ? null : bytesBeforeFrame.p50 / 1024)} (${bytesBeforeFrame.n}) `
      + `| ${display(seekMs.p50)} / ${display(seekMs.p95)} (${seekMs.n}) `
      + `| ${display(audioSwitchMs.p50)} / ${display(audioSwitchMs.p95)} (${audioSwitchMs.n}) |`);
  }
  const recorded = groups.filter(group => group.paths?.length);
  if (recorded.length) {
    lines.push('', '## Player diagnostics', '',
      'What the Lightbird player recorded about itself. Startup begins when the player starts to load, after the page has handled the file or address.', '',
      '| Workload | Build | Cache | Engine / audio decoder | Startup p50 (n) | Stalls p50 (n) | Seek p50 (n) |',
      '| --- | --- | --- | --- | ---: | ---: | ---: |');
    for (const { paths, selfStartupMs, selfStallMs, selfSeekMs, ...group } of recorded) {
      lines.push(`| ${group.case} | ${group.lane} | ${group.cache} | ${paths.join(', ')} `
        + [selfStartupMs, selfStallMs, selfSeekMs].map(({ p50, n }) => `| ${display(p50)} (${n}) `).join('') + '|');
    }
  }
  lines.push(...estimateLines(metadata, groups));
  lines.push('', 'The JSON and CSV contain individual trials, failure reasons and the remaining counters.', '');
  return lines.join('\n');
}

async function writeReport(directory, metadata, rows) {
  const groups = summarize(rows);
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'results.json'), JSON.stringify({ metadata, groups, trials: rows }, null, 2) + '\n'),
    writeFile(join(directory, 'samples.csv'), makeCsv(rows)),
    writeFile(join(directory, 'summary.md'), makeMarkdown(metadata, groups)),
  ]);
}

module.exports = { distribution, metrics, quantile, summarize, makeCsv, makeMarkdown, writeReport };
