'use strict';

/**
 * Checks in a real browser what a page can change in the custom element and in the React player: how
 * the parts look, what shows during a wait and after a failure, and who does fullscreen. The custom
 * element is the one of `examples/custom-ui.html`.
 *
 * Run after building the packages. Needs Playwright's Chromium. Wired into CI via
 * `.github/workflows/test.yml`. An argument runs only the checks with that text in their name.
 */

const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { extname, join, resolve } = require('node:path');
const { chromium } = require('playwright');
const { buildReactPage } = require('./react-page.cjs');
const { runChecks } = require('./run-checks.cjs');
const { readRecording } = require('./stream-server.cjs');

const PACKAGE = resolve(__dirname, '../packages/web-component');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp4': 'video/mp4', '.m3u8': 'application/vnd.apple.mpegurl' };
const video = readRecording('renewal-video.mp4');
const MEDIA = {
  'clip.mp4': Buffer.concat([video.init, ...video.segments]),
  'init.mp4': video.init,
  'stream.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,CODECS="vp09.00.10.08"\nmedia.m3u8',
  'media.m3u8': ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MAP:URI="init.mp4"',
    ...video.durations.flatMap((seconds, i) => [`#EXTINF:${seconds},`, `${i}.m4s`]), '#EXT-X-ENDLIST'].join('\n'),
  ...Object.fromEntries(video.segments.map((bytes, i) => [`${i}.m4s`, bytes])),
};
const CAPTION = 'rgb(255, 0, 255)';

/** Both players, in a page that does what `?own` and `?take` say. `#stage` is the part that the page can make fill the window. */
const REACT_PAGE = `
  import { createElement as h, useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { FeatureFlagsProvider, LightBirdPlayer, PlayerControls } from './dist/index.js';
  const asked = new URLSearchParams(location.search);
  window.requests = [];
  const own = {
    icons: { play: h('b', { className: 'own-icon' }, 'P') },
    renderLoading: ({ text }) => h('div', { className: 'own-loading' }, 'One moment'),
    renderError: ({ error, retry }) => h('div', { className: 'own-error' }, error.code, retry && h('button', { onClick: retry }, 'Again')),
  };
  function Page() {
    const [wide, setWide] = useState(false);
    window.setWide = setWide;
    const take = { fullscreen: wide, onFullscreenRequest: request => {
      window.requests.push(request.fullscreen);
      request.preventDefault();
      setWide(request.fullscreen);
    } };
    return h('div', { id: 'stage', className: wide ? 'wide' : '' }, h(FeatureFlagsProvider, null,
      h(LightBirdPlayer, { ...(asked.has('own') && own), ...(asked.has('take') && take) })));
  }
  /** The control bar alone, as it is for a live stream. */
  const Live = () => h('div', { id: 'stage', className: 'lb-player', style: { position: 'relative', background: '#000' } }, h(PlayerControls, {
    liveWindow: { start: 0, edge: 100, target: 100, canSeek: true }, progress: 50, duration: Infinity, volume: 1, playbackRate: 1, zoom: 1,
    filters: { brightness: 100, contrast: 100, saturate: 100, hue: 0 }, subtitles: [], activeSubtitle: '-1', audioTracks: [], activeAudioTrack: '0',
  }));
  const root = createRoot(document.querySelector('main'));
  root.render(h(asked.has('live') ? Live : Page));
  window.removePlayer = () => root.unmount();`;
const ELEMENT_PAGE = `
  const asked = new URLSearchParams(location.search);
  const stage = document.querySelector('#stage');
  window.requests = [];
  stage.innerHTML = '<lightbird-player controls>' + (asked.has('own') ? '<div slot="loading" class="own-loading">One moment</div>'
    + '<div slot="error" class="own-error"><span></span><button>Again</button></div><b slot="icon-play" class="own-icon">P</b>' : '') + '</lightbird-player>';
  const player = stage.firstChild;
  player.addEventListener('loadstatechange', () => {
    const text = player.querySelector('.own-error span');
    if (text) text.textContent = player.loadState.error?.code ?? '';
  });
  player.querySelector('.own-error button')?.addEventListener('click', () => player.retry());
  window.setWide = wide => { stage.classList.toggle('wide', wide); player.reportFullscreen(wide); };
  if (asked.has('take')) player.addEventListener('fullscreenrequest', event => {
    window.requests.push(event.detail.fullscreen);
    event.preventDefault();
    window.setWide(event.detail.fullscreen);
  });
  window.removePlayer = () => player.remove();`;
const html = (body, style = '') => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Player</title><style>${style}
  body { margin: 0 } lightbird-player { height: 100% } #stage { width: 640px; height: 360px } #stage.wide { position: fixed; inset: 0; width: auto; height: auto }
  html.styled { --lb-timeline-height: 9px; --lb-timeline-track: rgb(1, 2, 3); --lb-icon-size: 27px;
    --lb-caption-color: ${CAPTION}; --lb-caption-background: ${CAPTION} }
  html.styled lightbird-player::part(play-button), html.styled .lb-play-button { background: rgb(4, 5, 6) }</style>${body}</html>`;

/** What is on screen and what is read out. Runs in the page. */
function look() {
  const element = document.querySelector('lightbird-player')?.shadowRoot;
  const root = element ?? document;
  const shows = node => !!node && node.checkVisibility() && node.getBoundingClientRect().width > 1;
  const all = selector => [...root.querySelectorAll(selector)];
  const active = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
  return {
    ownLoading: shows(document.querySelector('.own-loading')),
    ownError: shows(document.querySelector('.own-error')) ? document.querySelector('.own-error').textContent : '',
    // The words and pictures of the player itself.
    usual: shows(root.querySelector(element ? '.lb-spinner' : '.animate-spin'))
      || all(element ? '.lb-loading p, [part=error]' : '[role=alert], .lb-buffering').some(node => node.textContent && shows(node)),
    said: all('[role=status], [role=alert], [aria-live]').filter(node => node.checkVisibility()).map(node => node.innerText.trim()).filter(Boolean),
    // Only a control that shows counts.
    focus: active?.matches('button, input') && active.checkVisibility() ? active.getAttribute('aria-label') ?? active.textContent.trim() : null,
    fullscreen: all('button[aria-label="Exit fullscreen"]').length === 1,
    browser: !!document.fullscreenElement,
  };
}

/** Counts the pixels of a picture that have the colour of the captions. */
const countCaption = async (page, png) => page.evaluate(async base64 => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 250 && data[i + 1] < 5 && data[i + 2] > 250) count++;
  return count;
}, png.toString('base64'));

async function main() {
  const { script, style } = await buildReactPage(REACT_PAGE);
  const pages = {
    '/element.html': html('<div id="stage"></div><script src="/player/lightbird-player.global.js"></script><script src="/element.js"></script>'),
    '/element.js': ELEMENT_PAGE,
    '/react.html': html('<main></main><script type="module" src="/react.js"></script>', style),
    '/react.js': script,
  };
  /** Media under `/media/<gate>/` waits, or is missing, until its gate opens. */
  const gates = new Map();
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const [, folder, gate, file] = /^\/(media)\/([\w-]+)\/(.+)$/.exec(pathname) ?? [];
    let body = pages[pathname];
    if (pathname === '/frame.html') body = html(`<iframe src="${searchParams.get('of')}" style="width: 700px; height: 420px"></iframe>`);
    if (pathname === '/example.html') {
      body = readFileSync(join(PACKAGE, 'examples/custom-ui.html'), 'utf8').replace(/https:\/\/cdn[^"]+\/dist\/embed/, '/player')
        .replace(/https:\/\/media\.w3\.org[^"]+/, '/media/example/clip.mp4');
    }
    if (pathname.startsWith('/player/')) {
      const path = join(PACKAGE, 'dist/embed', pathname.slice(8));
      if (existsSync(path)) body = readFileSync(path);
    }
    if (folder) {
      const state = gates.get(gate);
      if (state?.mode === 'wait') await state.opened;
      if (state?.mode !== 'missing') body = MEDIA[file];
    }
    const bytes = Buffer.from(body ?? '');
    // A page in a frame is on another origin.
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Content-Type', TYPES[extname(pathname)] ?? 'application/octet-stream');
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range) ?? [];
    if (body === undefined || from === undefined || Number(from) >= bytes.length) return response.writeHead(body === undefined ? 404 : 200).end(bytes);
    const end = Math.min(to ? Number(to) : Infinity, bytes.length - 1);
    response.writeHead(206, { 'Content-Range': `bytes ${from}-${end}/${bytes.length}` }).end(bytes.subarray(Number(from), end + 1));
  });
  await new Promise(done => { server.listen(0, done); });
  const { port } = server.address();
  const site = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  }).catch(error => {
    server.close();
    throw error;
  });

  let gateCount = 0;
  function closeGate(mode) {
    const name = `gate-${gateCount++}`;
    const state = { mode };
    state.opened = new Promise(done => { state.open = () => { state.mode = 'open'; done(); }; });
    gates.set(name, state);
    return { open: state.open, src: file => `${site}/media/${name}/${file}` };
  }
  const clip = `${site}/media/open/clip.mp4`;
  const checks = [];
  const add = (name, run) => {
    if (process.argv[2] && !name.includes(process.argv[2])) return;
    checks.push([name, async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      try {
        await run(context);
      } finally {
        await context.close();
      }
      console.log(`  ok ${name}`);
    }]);
  };
  async function goto(context, path, options) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.messages = [];
    page.on('console', message => page.messages.push(message.text()));
    await page.goto(site + path, options);
    return page;
  }
  /** Shows a caption in the element, from its Subtitles menu. */
  const chooseCaption = async page => {
    await page.evaluate(() => {
      const src = URL.createObjectURL(new Blob(['WEBVTT\n\n00:00.000 --> 01:00.000\nA line of text'], { type: 'text/vtt' }));
      document.querySelector('lightbird-player').subtitles = [{ src, label: 'English', srclang: 'en' }];
    });
    await page.getByRole('button', { name: 'Subtitles', exact: true }).click();
    await page.getByRole('button', { name: 'English' }).click();
    // No caption shows before the video has played or moved.
    await page.evaluate(() => { document.querySelector('lightbird-player').currentTime = 1; });
    await page.waitForFunction(() => {
      const [track] = document.querySelector('lightbird-player').mediaElement.textTracks;
      return track.mode === 'showing' && track.activeCues?.length;
    });
  };
  /** The same for the video of the React player, which opens subtitles from files. */
  const addCaption = page => page.evaluate(() => {
    const track = document.querySelector('video').addTextTrack('captions', 'English', 'en');
    track.addCue(new VTTCue(0, 1000, 'A line of text'));
    track.mode = 'showing';
  });
  const sees = (frame, expected) => frame.waitForFunction(`(({ ${Object.keys(expected).join(', ')} }) => ${
    Object.entries(expected).map(([key, value]) => `${key} === ${JSON.stringify(value)}`).join(' && ')})((${look})())`)
    .catch(async cause => { throw new Error(`expected ${JSON.stringify(expected)}, saw ${JSON.stringify(await frame.evaluate(look))}`, { cause }); });

  for (const [kind, path, open] of [
    ['web component', '/element.html', (frame, src) => frame.evaluate(url => { document.querySelector('lightbird-player').src = url; }, src)],
    ['React player', '/react.html', async (frame, src) => {
      await frame.getByRole('button', { name: 'Open URL', exact: true }).click();
      await frame.getByRole('textbox', { name: 'Video URL' }).fill(src);
      await frame.getByRole('button', { name: 'Add video URL' }).click();
    }],
  ]) {
    const check = (name, run) => add(`${kind}: ${name}`, run);
    const button = (frame, name) => frame.getByRole('button', { name, exact: true });
    const hasPicture = frame => frame.waitForFunction(() => (document.querySelector('lightbird-player')?.shadowRoot ?? document).querySelector('video')?.readyState >= 2);
    const start = async (context, query = '', src = clip) => {
      const page = await goto(context, path + query);
      await open(page, src);
      if (src === clip) await hasPicture(page);
      return page;
    };

    check('the fullscreen of the browser follows each way in and out', async context => {
      const page = await start(context);
      await button(page, 'Fullscreen').click();
      await sees(page, { fullscreen: true, browser: true });
      await button(page, 'Exit fullscreen').click();
      await sees(page, { fullscreen: false, browser: false, focus: 'Fullscreen' });
      await button(page, 'Fullscreen').click();
      await sees(page, { fullscreen: true });
      await page.evaluate(() => document.exitFullscreen());
      await sees(page, { fullscreen: false, focus: 'Fullscreen' });
      await button(page, 'Fullscreen').click();
      await sees(page, { browser: true });
      // As when a route changes.
      await page.evaluate(() => window.removePlayer());
      await sees(page, { browser: false });
    });

    check('a refused fullscreen changes nothing', async context => {
      const page = await goto(context, `/frame.html?of=${encodeURIComponent(`http://localhost:${port}${path}`)}`);
      const frame = await (await page.waitForSelector('iframe')).contentFrame();
      await frame.waitForLoadState();
      await open(frame, clip);
      await hasPicture(frame);
      await button(frame, 'Fullscreen').click();
      for (const end = Date.now() + 5000; !page.messages.some(text => text.includes('Fullscreen unavailable'));) {
        assert(Date.now() < end, 'the console says nothing');
        await page.waitForTimeout(50);
      }
      await sees(frame, { fullscreen: false, browser: false, focus: 'Fullscreen' });
      assert(await button(frame, 'Fullscreen').isEnabled());
    });

    check('the video fullscreen of an iPhone', async context => {
      await context.addInitScript(() => {
        delete Element.prototype.requestFullscreen;
        const change = (active, type) => function () {
          this.webkitDisplayingFullscreen = active;
          this.dispatchEvent(new Event(type));
        };
        HTMLVideoElement.prototype.webkitEnterFullscreen = change(true, 'webkitbeginfullscreen');
        HTMLVideoElement.prototype.webkitExitFullscreen = change(false, 'webkitendfullscreen');
      });
      const page = await start(context);
      await button(page, 'Fullscreen').click();
      await sees(page, { fullscreen: true, browser: false });
      // The viewer closes it there.
      await page.evaluate(() => (document.querySelector('lightbird-player')?.shadowRoot ?? document).querySelector('video').webkitExitFullscreen());
      await sees(page, { fullscreen: false, focus: 'Fullscreen' });
    });

    check('a fullscreen of the page', async context => {
      const page = await start(context, '?take');
      const requests = () => page.evaluate(() => window.requests);
      await button(page, 'Fullscreen').click();
      await sees(page, { fullscreen: true, browser: false });
      const size = await page.evaluate(() => {
        const { width, height } = (document.querySelector('lightbird-player') ?? document.querySelector('.lb-player')).getBoundingClientRect();
        return [width, height];
      });
      assert.deepEqual(size, [1280, 720], 'the player fills the window');
      // The first Escape closes the menu, and the second one leaves.
      // The React player folds its settings into another menu next to the playlist.
      const menu = kind === 'web component' ? 'Settings' : 'More controls';
      await button(page, menu).click();
      await page.keyboard.press('Escape');
      await sees(page, { fullscreen: true, focus: menu });
      assert.deepEqual(await requests(), [true]);
      await page.keyboard.press('Escape');
      await sees(page, { fullscreen: false });
      assert.deepEqual(await requests(), [true, false]);
      // The page leaves by itself, and then takes the player away.
      await button(page, 'Fullscreen').click();
      await sees(page, { fullscreen: true });
      await page.evaluate(() => { document.activeElement.blur(); window.setWide(false); });
      await sees(page, { fullscreen: false, focus: 'Fullscreen' });
      await page.evaluate(() => { window.setWide(true); window.requests.length = 0; });
      await sees(page, { fullscreen: true });
      await page.evaluate(() => window.removePlayer());
      await page.keyboard.press('Escape');
      assert.deepEqual(await requests(), []);
    });

    check('content of the page during a wait', async context => {
      const gate = closeGate('wait');
      const page = await start(context, '?own', gate.src('clip.mp4'));
      await sees(page, { ownLoading: true, usual: false });
      assert.deepEqual((await page.evaluate(look)).said, ['Loading video...'], 'one live region speaks');
      gate.open();
      await hasPicture(page);
      await sees(page, { ownLoading: false, usual: false });
    });

    check('content of the page after a failure', async context => {
      const gate = closeGate('missing');
      const page = await start(context, '?own', gate.src('stream.m3u8'));
      await sees(page, { ownError: 'unavailableAgain', ownLoading: false, usual: false });
      const { said } = await page.evaluate(look);
      assert.equal(said.filter(text => /unavailable/.test(text)).length, 1, said.join());
      gate.open();
      // With the keyboard: the React player leaves the focus alone after a click.
      for (let i = 0; i < 40 && (await page.evaluate(look)).focus !== 'Again'; i++) await page.keyboard.press('Tab');
      await sees(page, { focus: 'Again' });
      await page.keyboard.press('Enter');
      await hasPicture(page);
      await sees(page, { ownError: '', usual: false });
      const { focus } = await page.evaluate(look);
      assert(focus && focus !== 'Again', `the focus is lost: ${focus}`);
    });

    check('nothing is left after the player is removed during a wait', async context => {
      const page = await start(context, '?own', closeGate('wait').src('clip.mp4'));
      await sees(page, { ownLoading: true });
      const left = await page.evaluate(async () => {
        const root = document.querySelector('lightbird-player')?.shadowRoot;
        window.removePlayer();
        await new Promise(done => setTimeout(done, 700));
        return {
          page: document.querySelectorAll('.own-loading, .own-error, [role=status], [role=alert], [role=dialog], [role=menu]').length,
          player: root ? [root.querySelectorAll('[part=controls]').length, root.querySelector('slot[name=loading]').hidden, root.querySelector('.lb-loading p').textContent] : [0, true, ''],
        };
      });
      assert.deepEqual(left, { page: 0, player: [0, true, ''] });
    });

    check('parts, properties, icons and captions of the browser', async context => {
      // Without this file, the element leaves captions to the browser.
      await context.route('**/captions.js', route => route.abort());
      const page = await start(context, '?own');
      const read = () => page.evaluate(() => {
        const root = document.querySelector('lightbird-player')?.shadowRoot ?? document;
        const styleOf = selector => getComputedStyle(root.querySelector(selector));
        const timeline = root.querySelector('[part=timeline], .lb-timeline-track');
        return {
          play: styleOf('[part~=play-button], .lb-play-button').backgroundColor,
          track: getComputedStyle(timeline).backgroundImage + getComputedStyle(timeline).backgroundColor,
          height: timeline.getBoundingClientRect().height,
          icon: root.querySelector('button[aria-label=Fullscreen] svg').getBoundingClientRect().width,
        };
      });
      const own = page.locator('.own-icon');
      assert(await own.isVisible(), 'the icon of the page shows');
      assert.equal(await button(page, 'Play').count(), 1, 'and the button keeps its name');

      // A cue that the browser draws. Without a colour of the page, it looks as if the player had no rule for it.
      const before = await read();
      await (kind === 'web component' ? chooseCaption(page) : addCaption(page));
      await page.evaluate(() => {
        const root = document.querySelector('lightbird-player')?.shadowRoot ?? document;
        for (const bar of root.querySelectorAll('.lb-controls, [part=controls]')) bar.style.visibility = 'hidden';
      });
      const takeCaption = async () => {
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        return page.screenshot();
      };
      await page.waitForTimeout(300);
      const withRule = await takeCaption();
      /** Takes the rule out, or puts it back. */
      const switchRule = disabled => page.evaluate(off => {
        const root = document.querySelector('lightbird-player')?.shadowRoot ?? document;
        const rules = [...root.styleSheets].flatMap(sheet => [...sheet.cssRules]);
        const rule = window.cueRule ??= rules.find(({ selectorText, cssText }) => /video::cue/.test(selectorText) && cssText.includes('--lb-caption-color'));
        window.cueText ??= rule.style.cssText;
        rule.style.cssText = off ? '' : window.cueText;
      }, disabled);
      await switchRule(true);
      assert((await takeCaption()).equals(withRule), 'captions stay as they are');
      await switchRule(false);
      assert.equal(await countCaption(page, await page.screenshot()), 0);

      await page.evaluate(() => document.documentElement.classList.add('styled'));
      await page.waitForFunction(() => {
        const root = document.querySelector('lightbird-player')?.shadowRoot ?? document;
        return getComputedStyle(root.querySelector('[part~=play-button], .lb-play-button')).backgroundColor === 'rgb(4, 5, 6)';
      });
      const after = await read();
      assert.match(after.track, /rgb\(1, 2, 3\)/);
      assert.deepEqual([after.height, after.icon], [9, 27], JSON.stringify({ before, after }));
      assert(before.height < 9 && before.icon < 27, JSON.stringify(before));
      assert(await countCaption(page, await page.screenshot()) > 500, 'captions take the colours of the page');
    });
  }

  add('web component: captions that the player draws take the colours of the page', async context => {
    // The player draws them once the viewer has set something, here the size.
    await context.addInitScript(() => localStorage.setItem('lightbird-captions', JSON.stringify({ look: 'default', size: 150, position: null, restyle: false })));
    const page = await goto(context, '/element.html');
    await page.evaluate(src => {
      document.documentElement.classList.add('styled');
      document.querySelector('lightbird-player').src = src;
    }, clip);
    await page.waitForFunction(() => document.querySelector('lightbird-player').mediaElement.readyState >= 2);
    await chooseCaption(page);
    await page.waitForFunction(() => document.querySelector('lightbird-player').shadowRoot.querySelector('.lb-captions')?.textContent === 'A line of text');
    assert(await countCaption(page, await page.screenshot()) > 500);
  });

  add('React player: the timeline of a live stream takes the properties of the page', async context => {
    const page = await goto(context, '/react.html?live');
    const slider = page.getByRole('slider', { name: 'Live seek position' });
    const { width } = await slider.boundingBox();
    assert.equal(await countCaption(page, await page.screenshot()), 0);
    await page.evaluate(color => {
      document.documentElement.style.cssText = `--lb-timeline-height: 9px; --lb-timeline-color: ${color}; --lb-timeline-track: rgb(1, 2, 3)`;
    }, CAPTION);
    const played = await countCaption(page, await page.screenshot());
    // Half of it, less the handle.
    assert(Math.abs(played - width / 2 * 9) < 120, `${played} pixels of ${width} x 9`);
  });

  add('example custom-ui.html: its loading, error and fullscreen', async context => {
    const gate = { mode: 'wait' };
    gate.opened = new Promise(done => { gate.fail = () => { gate.mode = 'missing'; done(); }; });
    gates.set('example', gate);
    // The video holds up the load event of the page.
    const page = await goto(context, '/example.html', { waitUntil: 'domcontentloaded' });
    await page.getByText('Fetching your film').waitFor();
    gate.fail();
    await page.getByText('This film does not play here.').waitFor();
    gates.set('example', { mode: 'open' });
    await page.evaluate(() => player.retry());
    await page.waitForFunction(() => player.mediaElement.readyState >= 2);
    await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
    await page.waitForFunction(() => player.fullscreen && stage.getBoundingClientRect().width === innerWidth);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !player.fullscreen && !stage.classList.contains('wide'));
  });

  try {
    assert(checks.length, `no check has "${process.argv[2]}" in its name`);
    await runChecks(checks, 3);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

main().catch(error => {
  console.error(error.message, error.cause ?? '');
  process.exitCode = 1;
});
