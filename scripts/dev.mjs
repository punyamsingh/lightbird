// `pnpm dev` without the build chatter: the web server's address, then warnings
// and errors. `pnpm turbo dev` runs the same tasks with Turbo's own output.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';

const turbo = createRequire(import.meta.url).resolve('turbo/bin/turbo');
const env = {
  ...process.env,
  npm_config_reporter: 'silent', // no "> package@version dev" banners
  TURBO_NO_UPDATE_NOTIFIER: '1',
  // Output goes through a pipe below, which would otherwise turn colors off.
  ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: '1' } : {}),
};

// Turbo's own status lines. Anything not listed here is shown.
const NOISE = [
  /^\s*• (turbo |Packages in scope|Running |Remote caching)/,
  /^\S+:dev: cache bypass, force executing \w+$/,
  /^(\S+:dev:)?\s*$/,
  /^web:dev: Copied /, // the assets copied by predev
];

function run(args, onLine) {
  const child = spawn(process.execPath, [turbo, ...args, '--ui=stream'], {
    env,
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    createInterface({ input: from }).on('line', (line) => onLine(line, to));
  }
  return new Promise((resolve) => child.on('close', (code) => resolve(code ?? 1)));
}

// Ctrl+C reaches turbo too. Stay alive until it has stopped the dev servers.
let stopping = false;
process.on('SIGINT', () => { stopping = true; });

// The watchers read each other's types, so every package is built before they start.
console.log('Building packages...');
const buildLog = [];
const built = await run(
  ['build', '--filter=./packages/*', '--output-logs=errors-only'],
  (line) => buildLog.push(line),
);
if (built !== 0) {
  if (!stopping) console.error(buildLog.join('\n'));
  process.exit(built);
}

const code = stopping ? 0 : await run(['dev', '--only', '--env-mode=loose', ...process.argv.slice(2)], (line, to) => {
  // eslint-disable-next-line no-control-regex
  const plain = line.replace(/\x1b\[[0-9;]*m/g, '');
  if (!NOISE.some((pattern) => pattern.test(plain))) to.write(`${line}\n`);
});
process.exit(stopping ? 0 : code);
