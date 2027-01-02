// Temporary: what one output weighs and needs. Prints a SIZE line for each file.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const out = process.argv[2];
const size = (data) => ({ raw: data.length, gzip: gzipSync(data, { level: 9 }).length, brotli: brotliCompressSync(data).length });

/** Functions that test the state of Asyncify: global.get, i32.const 2, i32.eq or i32.ne. */
function asyncified(b) {
  let p = 8;
  const u = () => { let r = 0; let s = 0; let x; do { x = b[p++]; r += (x & 127) * 2 ** s; s += 7; } while (x & 128); return r; };
  while (p < b.length) {
    const id = b[p++];
    const end = u() + p;
    if (id === 10) {
      const result = { functions: u(), code: 0, paused: 0, pausedCode: 0 };
      for (let i = 0; i < result.functions; i++) {
        const length = u();
        result.code += length;
        for (let k = p; k < p + length - 4; k++) {
          if (b[k] === 0x23 && b[k + 2] === 0x41 && b[k + 3] === 2 && (b[k + 4] === 0x46 || b[k + 4] === 0x47)) {
            result.paused++;
            result.pausedCode += length;
            break;
          }
        }
        p += length;
      }
      return result;
    }
    p = end;
  }
}

const sizes = {};
for (const name of ['plain', 'slim'].filter((n) => existsSync(`${out}/${n}.wasm`))) {
  const wasm = readFileSync(`${out}/${name}.wasm`);
  const module = await WebAssembly.compile(wasm);
  sizes[name] = {
    wasm: size(wasm), js: size(readFileSync(`${out}/${name}.mjs`)),
    sha256: createHash('sha256').update(wasm).digest('hex'),
    imports: WebAssembly.Module.imports(module).length, ...asyncified(wasm),
  };
  console.log(`SIZE ${process.env.VARIANT} ${name} ${JSON.stringify(sizes[name])}`);
}
writeFileSync(`${out}/sizes.json`, JSON.stringify(sizes));
