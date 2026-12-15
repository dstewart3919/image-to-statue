// Bundles the page scripts and copies the ONNX Runtime WebAssembly binary next to them.
// Run from the repository root: npm run build
import { build } from 'esbuild';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(root, p);
const common = { bundle: true, format: 'esm', minify: true, target: 'es2020', absWorkingDir: root, logLevel: 'info' };

await build({ ...common, entryPoints: ['src/app.js'], outfile: 'app.js' });
await build({ ...common, entryPoints: ['src/depth-worker.js'], outfile: 'depth-worker.js' });

copyFileSync(at('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'), at('ort-wasm.wasm'));

// The worker checks the runtime's exact size, so the two must change together after an onnxruntime-web upgrade.
const size = statSync(at('ort-wasm.wasm')).size;
const expected = Number((/WASM_BYTES = (\d+)/.exec(readFileSync(at('src/depth-worker.js'), 'utf8')) || [])[1]);
if (size !== expected) {
  console.error(`ort-wasm.wasm is ${size} bytes but src/depth-worker.js has WASM_BYTES = ${expected}. Update the constant, then build again.`);
  process.exit(1);
}
console.log(`ort-wasm.wasm copied (${size} bytes)`);
