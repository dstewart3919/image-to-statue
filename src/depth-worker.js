// Runs Depth Anything V2 Small (Apache-2.0) with ONNX Runtime Web, off the main thread.
import * as ort from 'onnxruntime-web/wasm';

let session = null;

const MODEL_BYTES = 27258801, MODEL_CHARS = 36345068, WASM_BYTES = 14848852;
const TOTAL = MODEL_CHARS + WASM_BYTES;
let loaded = 0;

async function stream(url, label, onChunk) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${label} (${res.status})`);
  const tick = (chunk) => {
    onChunk(chunk);
    loaded += chunk.length;
    postMessage({ type: 'progress', value: Math.min(1, loaded / TOTAL) });
  };
  if (!res.body) { tick(new Uint8Array(await res.arrayBuffer())); return; }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    tick(value);
  }
}

// The model weights ship as base64 text in two parts; decode them as they stream in.
const B64 = new Uint8Array(256);
for (let i = 0; i < 64; i++) B64['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;

async function init(base) {
  if (session) return;
  loaded = 0;
  const wasm = new Uint8Array(WASM_BYTES);
  let wo = 0;
  await stream(new URL('ort-wasm.wasm', base).href, 'the inference runtime', (c) => { wasm.set(c, wo); wo += c.length; });
  const model = new Uint8Array(MODEL_BYTES);
  let o = 0, acc = 0, bits = 0;
  const decode = (c) => {
    for (let i = 0; i < c.length; i++) {
      const ch = c[i];
      if (ch === 61 || ch === 10 || ch === 13) continue;
      acc = ((acc << 6) | B64[ch]) & 0xffffff; bits += 6;
      if (bits >= 8) { bits -= 8; model[o++] = (acc >> bits) & 255; }
    }
  };
  await stream(new URL('depth-model-1.txt', base).href, 'the depth model', decode);
  await stream(new URL('depth-model-2.txt', base).href, 'the depth model', decode);
  if (o !== MODEL_BYTES || wo !== WASM_BYTES) throw new Error('The depth model did not download completely. Check the connection and try again.');
  postMessage({ type: 'stage', value: 'Starting depth model' });
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasm.buffer;
  session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'run') {
      await init(m.base);
      postMessage({ type: 'stage', value: 'Estimating depth' });
      const { width: w, height: h, rgba } = m;
      const n = w * h;
      const x = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) {
        x[i] = (rgba[i * 4] / 255 - MEAN[0]) / STD[0];
        x[n + i] = (rgba[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
        x[2 * n + i] = (rgba[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
      }
      const input = new ort.Tensor('float32', x, [1, 3, h, w]);
      const out = await session.run({ [session.inputNames[0]]: input });
      const t = out[session.outputNames[0]];
      const dims = t.dims;
      const depth = new Float32Array(t.data);
      postMessage({ type: 'done', id: m.id, depth, width: dims[dims.length - 1], height: dims[dims.length - 2] }, [depth.buffer]);
    }
  } catch (err) {
    postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) });
  }
};
