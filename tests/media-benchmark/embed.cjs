'use strict';

/**
 * Measures how an MP4 starts on a page without a framework: with the standalone files of
 * `@lightbird/player`, with the same package behind a bundler, and with the full and the slim build of
 * Movi. Writes sizes, script times, first frames and the order of the requests. See README.md.
 *
 * node tests/media-benchmark/embed.cjs --movi /path/to/package [--samples 5] [--entries name,name] [--out folder]
 */

const { execFileSync } = require('node:child_process');
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');
const { cpus, platform, release, tmpdir } = require('node:os');
const { extname, join, resolve } = require('node:path');
const { parseArgs, promisify } = require('node:util');
const { gzip } = require('node:zlib');
const { chromium } = require('playwright');
const { readRecording } = require('../../scripts/stream-server.cjs');
const { checkMovi } = require('./origin.cjs');

const PLAYER = resolve(__dirname, '../../packages/web-component');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.mp4': 'video/mp4' };
/** A home connection with the round trip of a CDN, and no limit at all. */
const NETWORKS = {
  '10 Mbit/s, 40 ms': { offline: false, latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 },
  loopback: null,
};
const SCRIPT_EVENTS = {
  compile: /^v8\.(compile|compileModule|parseOnBackground)$/,
  run: /^(EvaluateScript|v8\.evaluateModule)$/,
};

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The package as an app gets it that imports it: one entry, and chunks that load when they are needed. */
async function bundlePackage(folder) {
  const { build } = createRequire(createRequire(join(PLAYER, 'package.json')).resolve('tsup'))('esbuild');
  await build({
    stdin: { contents: "import '@lightbird/player'", resolveDir: join(PLAYER, '../../apps/web') },
    bundle: true, splitting: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022',
    outdir: folder, entryNames: 'app', logLevel: 'error', external: ['node:*'],
  });
}

/** Everything in memory and compressed beforehand, so that the disk and the compressor take no part. */
async function load(folders) {
  const files = new Map();
  const compress = promisify(gzip);
  await Promise.all(Object.entries(folders).map(async ([name, { folder, only }]) => {
    for (const file of await readdir(folder, { recursive: true })) {
      if (!/\.(js|mjs|wasm)$/.test(file) || only && !only.includes(file)) continue;
      const raw = await readFile(join(folder, file));
      files.set(`/${name}/${file.replaceAll('\\', '/')}`, { raw, packed: await compress(raw, { level: 9 }) });
    }
  }));
  return files;
}

async function serve(files, pages, video) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    response.setHeader('Content-Type', TYPES[extname(pathname)] ?? TYPES['.html']);
    response.setHeader('Cache-Control', 'no-store');
    if (pathname === '/clip.mp4') {
      const [, from = '0', to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
      const end = Math.min(to ? Number(to) : Infinity, video.length - 1);
      response.setHeader('Accept-Ranges', 'bytes');
      response.setHeader('Content-Length', end - from + 1);
      if (request.headers.range) response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${video.length}` });
      return response.end(request.method === 'HEAD' ? undefined : video.subarray(Number(from), end + 1));
    }
    if (pages[pathname]) return response.end(pages[pathname]);
    const file = files.get(pathname);
    if (!file) return response.writeHead(404).end();
    response.setHeader('Content-Encoding', 'gzip');
    response.setHeader('Content-Length', file.packed.length);
    return response.end(request.method === 'HEAD' ? undefined : file.packed);
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Runs in the page before its own scripts. */
function watchFirstFrame(tag) {
  const watch = () => {
    const element = document.querySelector(tag);
    if (!element) return false;
    void customElements.whenDefined(tag).then(() => {
      const follow = source => {
        const frame = (now, { width, height, presentationTime }) => {
          if (width && height) window.firstFrame ??= presentationTime ?? now;
          else source.requestVideoFrameCallback(frame);
        };
        source.requestVideoFrameCallback(frame);
      };
      if (!element.requestVideoFrameCallback) return follow(element.mediaElement);
      follow(element);
      // Movi passes on the frames of its own engine, but not those of the browser.
      const followed = new Set();
      const look = () => {
        for (const video of element.shadowRoot?.querySelectorAll('video') ?? []) {
          if (!followed.has(video)) { followed.add(video); follow(video); }
        }
        if (!window.firstFrame) requestAnimationFrame(look);
      };
      look();
    });
    return true;
  };
  const observer = new MutationObserver(() => { if (watch()) observer.disconnect(); });
  observer.observe(document, { childList: true, subtree: true });
}

/**
 * Elapsed time of the scripts, by kind, or null when the trace has lost some. Not the thread time, which
 * would leave out the wait for the network: Chromium often does not report it for the parser.
 */
async function readScriptTimes(cdp) {
  const events = [];
  const collect = ({ value }) => events.push(...value);
  cdp.on('Tracing.dataCollected', collect);
  const done = new Promise(finish => { cdp.once('Tracing.tracingComplete', finish); });
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', collect);
  const scripts = events.filter(({ ph, dur }) => ph === 'X' && dur > 0);
  // Every entry is parsed while it loads, and then runs.
  if (!['v8.parseOnBackground', SCRIPT_EVENTS.run].every(wanted => scripts.some(({ name }) => name.search(wanted) === 0))) return null;
  const sum = pattern => scripts.filter(({ name }) => pattern.test(name)).reduce((total, { dur }) => total + dur / 1000, 0);
  return { compile: sum(SCRIPT_EVENTS.compile), run: sum(SCRIPT_EVENTS.run) };
}

/** `traced` measures the scripts. It slows the page down, so such a trial does not count for the first frame. */
async function trial(browser, url, lane, { network, traced = false }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const cdp = await browser.newBrowserCDPSession();
  try {
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    await client.send('Network.enable');
    if (network) await client.send('Network.emulateNetworkConditions', network);
    const requests = new Map();
    client.on('Network.requestWillBeSent', ({ requestId, request, timestamp }) => {
      if (/^http/.test(request.url)) requests.set(requestId, { path: request.url.replace(url, '').replace(/\?.*/, ''), method: request.method, start: timestamp, bytes: 0 });
    });
    client.on('Network.loadingFinished', ({ requestId, encodedDataLength, timestamp }) => {
      const request = requests.get(requestId);
      if (request) Object.assign(request, { bytes: encodedDataLength, end: timestamp });
    });
    client.on('Network.loadingFailed', ({ requestId }) => {
      const request = requests.get(requestId);
      if (request) request.failed = true;
    });
    await page.addInitScript(watchFirstFrame, lane.tag);
    if (traced) await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['v8', 'devtools.timeline'] } });
    await page.goto(`${url}/${lane.name}.html`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.firstFrame, undefined, { timeout: 20000 });
    const firstFrame = await page.evaluate(() => window.firstFrame);
    if (traced) return await readScriptTimes(cdp);
    const [{ start }] = requests.values();
    return {
      firstFrame,
      requests: [...requests.values()].map(({ path, method, bytes, failed, ...times }) => ({
        path, method, bytes, failed, start: (times.start - start) * 1000, end: times.end === undefined ? null : (times.end - start) * 1000,
      })).filter(request => request.start <= firstFrame),
    };
  } catch (error) {
    throw new Error(`${lane.title} showed no frame`, { cause: error });
  } finally {
    await cdp.detach();
    await context.close();
  }
}

async function measureScripts(browser, url, lane) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const times = await trial(browser, url, lane, { traced: true });
    if (times) return times;
    console.warn(`${lane.title}: incomplete trace, attempt ${attempt} of 3`);
  }
  throw new Error(`${lane.title}: no complete trace`);
}

const kb = bytes => bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(2)} MB`;
const ms = value => `${Math.round(value)} ms`;
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');

function report({ environment, lanes, results, scripts }) {
  const networks = Object.keys(results[lanes[0].name]);
  const spread = (lane, network) => {
    const values = results[lane.name][network].map(({ firstFrame }) => firstFrame);
    return `${ms(median(values))} (${Math.round(Math.min(...values))} to ${Math.round(Math.max(...values))})`;
  };
  const waterfalls = lanes.map(lane => {
    const samples = results[lane.name][networks[0]];
    const typical = samples.find(({ firstFrame }) => firstFrame === median(samples.map(sample => sample.firstFrame)));
    return `### ${lane.title}\n\n${table(['Request', 'Starts', 'Ends', 'Received'], [
      ...typical.requests.map(({ path, method, start, end, bytes, failed }) => {
        const done = end !== null && end <= typical.firstFrame;
        return [`${method === 'GET' ? '' : `${method} `}\`${path}\``, ms(start), failed ? 'blocked or cancelled' : done ? ms(end) : 'after the first frame', done ? kb(bytes) : ''];
      }),
      ['**First frame**', `**${ms(typical.firstFrame)}**`, '', ''],
    ])}`;
  });
  return `# Start of an MP4 on a plain page

Made by \`tests/media-benchmark/embed.cjs\` on ${environment.date} with ${environment.browser} on ${environment.cpu}, ${environment.os}.
Versions: ${environment.versions}. ${environment.samples} samples each, in turns, with an empty cache. The times are medians.

Each page has one script and one player element with \`src\`, \`autoplay\` and \`muted\`. The MP4 has VP9 video of 8 seconds
(${kb(environment.videoBytes)}), which Chromium plays itself. Files are served with gzip. CDNs often use Brotli, which is smaller.

## Files of each entry

${table(['Entry', 'File', 'Raw', 'Gzip'], lanes.flatMap(({ title, files }) => files.map(({ path, raw, packed }, i) => [i ? '' : title, `\`${path}\``, kb(raw), kb(packed)])))}

## Times

Compile is the time to parse and compile scripts, on any thread, without WebAssembly. Run is the time to execute them at
the top level. Both are from separate runs over loopback, because tracing slows the page down. The parser works while the
file arrives, so a little waiting is included.

${table(['Entry', 'Compile', 'Run', ...networks.map(network => `First frame, ${network}`)], lanes.map(lane => [
    lane.title, ...['compile', 'run'].map(key => `${median(scripts[lane.name].map(sample => sample[key])).toFixed(1)} ms`), ...networks.map(network => spread(lane, network)),
  ]))}

## Requests before the first frame, at ${networks[0]}

${waterfalls.join('\n\n')}

## Limits

- One computer, headless Chromium, and one short clip. The numbers compare the entries. They do not predict other devices.
- By default Movi plays every file with its own engine, also this MP4, and so loads it at the start. "Browser first" is its
  option \`engine="native wasm"\`. LightBird always gives an MP4 to the browser, and loads its engine for other files. The
  comparison says nothing about those.
- Movi asks Google Fonts for a stylesheet. The browser of the test reaches no other site, so this request fails at once.
- The LightBird package was bundled with esbuild. Other bundlers give other sizes.
`;
}

async function main() {
  const { values } = parseArgs({ options: { movi: { type: 'string' }, samples: { type: 'string', default: '5' }, entries: { type: 'string' }, out: { type: 'string', default: 'out/media-benchmark' } } });
  if (!/^[1-9]\d*$/.test(values.samples)) throw new Error('--samples must be a positive integer');
  const movi = values.movi && resolve(values.movi);
  if (movi) await checkMovi(movi);
  const { version } = JSON.parse(await readFile(join(PLAYER, 'package.json'), 'utf8'));
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: PLAYER, encoding: 'utf8' }).trim();
  const video = readRecording('renewal-video.mp4');
  const clip = Buffer.concat([video.init, ...video.segments]);
  const bundle = await mkdtemp(join(tmpdir(), 'lightbird-embed-'));
  let server;
  let browser;
  try {
    await bundlePackage(bundle);
    const files = await load({
      lightbird: { folder: join(PLAYER, 'dist/embed') }, app: { folder: bundle },
      ...movi && { movi: { folder: join(movi, 'dist'), only: ['element.js', 'element.global.js', 'element.slim.js', 'element.slim.global.js', 'movi.wasm'] } },
    });
    const lanes = [
      ['lightbird-script', 'LightBird, classic script', 'lightbird-player', '/lightbird/lightbird-player.global.js'],
      ['lightbird-module', 'LightBird, module', 'lightbird-player', '/lightbird/lightbird-player.js', true],
      ['lightbird-package', 'LightBird package with a bundler', 'lightbird-player', '/app/app.js', true],
      ...movi ? [
        ['movi-full-script', 'Movi full, classic script', 'movi-player', '/movi/element.global.js'],
        ['movi-full-module', 'Movi full, module', 'movi-player', '/movi/element.js', true],
        ['movi-slim-script', 'Movi slim, classic script', 'movi-player', '/movi/element.slim.global.js', false, 'wasmurl="/movi/movi.wasm"'],
        ['movi-slim-module', 'Movi slim, module', 'movi-player', '/movi/element.slim.js', true, 'wasmurl="/movi/movi.wasm"'],
        ['movi-full-native', 'Movi full, browser first', 'movi-player', '/movi/element.global.js', false, 'engine="native wasm"'],
        ['movi-slim-native', 'Movi slim, browser first', 'movi-player', '/movi/element.slim.global.js', false, 'engine="native wasm" wasmurl="/movi/movi.wasm"'],
      ] : [],
    ].filter(([name]) => !values.entries || values.entries.split(',').includes(name)).map(([name, title, tag, entry, module, attributes = '']) => ({ name, title, tag, entry, module, attributes }));
    const pages = Object.fromEntries(lanes.map(({ name, tag, entry, module, attributes }) => [`/${name}.html`, `<!doctype html><meta charset="utf-8">`
      + `<script ${module ? 'type="module" ' : ''}src="${entry}"></script>`
      + `<${tag} src="/clip.mp4" autoplay muted controls ${attributes} style="display:block;width:640px;height:360px"></${tag}>`]));
    server = await serve(files, pages, clip);
    const launch = async () => {
      await browser?.close();
      browser = await chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
      });
      await trial(browser, server.url, lanes[0], {});
    };
    /** Runs `measure` for each entry and sample, and starts every round with another entry. */
    const inTurns = async measure => {
      await launch();
      for (let sample = 0; sample < Number(values.samples); sample++) {
        for (let turn = 0; turn < lanes.length; turn++) await measure(lanes[(turn + sample) % lanes.length]);
      }
    };
    const results = Object.fromEntries(lanes.map(({ name }) => [name, Object.fromEntries(Object.keys(NETWORKS).map(network => [network, []]))]));
    const scripts = Object.fromEntries(lanes.map(({ name }) => [name, []]));
    await inTurns(async lane => {
      for (const [name, network] of Object.entries(NETWORKS)) results[lane.name][name].push(await trial(browser, server.url, lane, { network }));
    });
    await inTurns(async lane => { scripts[lane.name].push(await measureScripts(browser, server.url, lane)); });
    for (const lane of lanes) {
      const requested = new Set(Object.values(results[lane.name]).flat().flatMap(({ requests }) => requests.map(({ path }) => path)));
      lane.files = [...requested].filter(path => files.has(path)).map(path => ({ path, raw: files.get(path).raw.length, packed: files.get(path).packed.length }));
    }
    const environment = {
      date: new Date().toISOString().slice(0, 10), browser: `Chromium ${browser.version()}`, cpu: cpus()[0].model.trim(), os: `${platform()} ${release()}`,
      versions: [`@lightbird/player ${version} at ${commit}`, movi && 'movi-player 0.4.1'].filter(Boolean).join(', '), samples: Number(values.samples), videoBytes: clip.length,
    };
    const out = resolve(values.out);
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'embed.json'), `${JSON.stringify({ environment, lanes, results, scripts }, null, 1)}\n`);
    await writeFile(join(out, 'embed.md'), report({ environment, lanes, results, scripts }));
    console.log(`Wrote ${join(out, 'embed.md')}`);
  } finally {
    await browser?.close();
    server?.close();
    await rm(bundle, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
