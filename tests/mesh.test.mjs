// Checks the geometry and file writers in src/imaging.js. Run with: npm test
import assert from 'node:assert/strict';
import { inflateRawSync, inflateSync } from 'node:zlib';
import * as I from '../src/imaging.js';

// A deliberately awkward cut-out: a ring with a hole, two squares that meet at a corner,
// a one-pixel-thick diagonal line and 2% salt-and-pepper noise.
function awkwardShape(w, h, seed) {
  const mask = new Uint8Array(w * h), H = new Float32Array(w * h);
  let s = seed;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = Math.hypot(x - w * 0.35, y - h * 0.4);
    let m = r < w * 0.25 && r >= w * 0.08 ? 1 : 0;
    if (x > w * 0.55 && x < w * 0.75 && y > h * 0.55 && y < h * 0.75) m = 1;
    if (x > w * 0.75 && x < w * 0.95 && y > h * 0.75 && y < h * 0.95) m = 1;
    if (Math.abs(x - y) < 3) m = 1;
    if (rnd() < 0.02) m = 1 - m;
    mask[i] = m;
    H[i] = m ? 0.5 + 0.5 * Math.sin(x * 0.05) * Math.cos(y * 0.07) : 0;
  }
  return { mask, H };
}

for (const [w, h, N, mirrored, seed] of [[300, 240, 64, false, 1], [300, 240, 128, true, 2], [512, 640, 256, false, 3], [200, 200, 512, false, 4]]) {
  const { mask, H } = awkwardShape(w, h, seed);
  const mesh = I.buildMesh({ H, mask, w, h, N, sizeMM: 120, reliefMM: 14, baseMM: 2, mirrored });
  assert.equal(I.openEdges(mesh), 0, `open edges in ${w}x${h} at mesh detail ${N}`);
  assert.ok(mesh.stats.volumeMM3 > 0, 'faces point outward (positive volume)');
  assert.ok(Math.abs(Math.max(mesh.stats.size[0], mesh.stats.size[1]) - 120) < 1e-3, 'subject longest side equals sizeMM');
  console.log(`ok  ${w}x${h} at detail ${N}${mirrored ? ', mirrored' : ''}: ${mesh.stats.triangles} triangles, watertight`);
}

// A full rectangle at constant height has a volume we can work out by hand.
const w = 100, h = 80;
const plate = I.buildMesh({ H: new Float32Array(w * h).fill(0.5), mask: new Uint8Array(w * h).fill(1), w, h, N: 32, sizeMM: 100, reliefMM: 10, baseMM: 2, mirrored: false });
assert.equal(I.openEdges(plate), 0);
assert.ok(Math.abs(plate.stats.volumeMM3 - 100 * 80 * 7) < 0.5, `plate volume ${plate.stats.volumeMM3}, expected 56000`);
console.log('ok  flat plate volume 56000 mm³');

// A flat height field gives the straight-up normal colour.
const flat = I.normalMap(new Float32Array(16).fill(0.3), null, 4, 4, 50);
assert.deepEqual([...flat.slice(0, 4)], [128, 128, 255, 255]);
console.log('ok  normal map of a flat field');

// STL: header count and size agree with the triangle count.
const stl = I.stlBinary(plate, 'plate');
const tris = new DataView(stl.buffer).getUint32(80, true);
assert.equal(tris, plate.stats.triangles);
assert.equal(stl.length, 84 + tris * 50);
console.log(`ok  binary STL, ${tris} triangles`);

// Zip: every entry inflates back to its original bytes with a matching CRC.
const text = new TextEncoder().encode('relief\n'.repeat(50));
const entries = [{ name: 'plate.stl', data: stl }, { name: 'notes.txt', data: text }];
const zip = new Uint8Array(await (await I.zip(entries)).arrayBuffer());
const dv = new DataView(zip.buffer);
let o = 0;
for (const want of entries) {
  assert.equal(dv.getUint32(o, true), 0x04034b50, 'local file header');
  const method = dv.getUint16(o + 8, true), crc = dv.getUint32(o + 14, true), size = dv.getUint32(o + 18, true);
  const nameLen = dv.getUint16(o + 26, true), extra = dv.getUint16(o + 28, true);
  const name = new TextDecoder().decode(zip.subarray(o + 30, o + 30 + nameLen));
  const body = zip.subarray(o + 30 + nameLen + extra, o + 30 + nameLen + extra + size);
  const raw = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
  assert.equal(name, want.name);
  assert.deepEqual(raw, want.data);
  assert.equal(crc, I.crc32(want.data));
  o += 30 + nameLen + extra + size;
}
assert.equal(dv.getUint32(zip.length - 22, true), 0x06054b50, 'end of central directory');
assert.equal(dv.getUint16(zip.length - 12, true), entries.length);
console.log(`ok  zip of ${entries.length} entries (${stl.length} byte STL stored in ${zip.length} bytes)`);

// 16-bit PNG: header says 16-bit greyscale and the first pixel holds 0.5.
const png = await I.png16(new Float32Array(w * h).fill(0.5), w, h);
assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
const pv = new DataView(png.buffer);
assert.equal(pv.getUint32(16), w);
assert.equal(pv.getUint32(20), h);
assert.equal(png[24], 16, 'bit depth');
assert.equal(png[25], 0, 'greyscale');
const idatLen = pv.getUint32(33);
assert.equal(new TextDecoder().decode(png.subarray(37, 41)), 'IDAT');
const pixels = inflateSync(png.subarray(41, 41 + idatLen));
assert.equal(pixels.length, h * (1 + w * 2));
assert.equal((pixels[1] << 8) | pixels[2], 32768);
console.log('ok  16-bit greyscale PNG');
