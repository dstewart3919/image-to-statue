import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as I from './imaging.js';

const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// ---------- parameters (mirrors the form) ----------
const P = {
  source: 'ai', relief: 14, detail: 30, smooth: 10, invert: false,
  cut: 'auto', cutLevel: 35, round: 20,
  size: 120, base: 2, meshRes: 256, texRes: 1024, back: 'flat',
  rough: 55, metal: 35, view: 'textured',
};
const S = {
  name: 'sample-robot', bitmap: null, w: 0, h: 0, rgba: null, lum: null, hasAlpha: false, border: null,
  depthRaw: null, depthAI: null, ai: 'idle', token: 0, isSample: true,
  mask: null, H: null, mesh: null, ao: null, rough: null, metal: null, slope: 1, cutUsed: 'alpha', cutNote: '',
};

// ---------- viewer ----------
const stage = $('stage'), canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.75;
const key = new THREE.DirectionalLight(0xffffff, 2.4);
scene.add(key);
const camera = new THREE.PerspectiveCamera(28, 1, 1, 5000);
const controls = new OrbitControls(camera, canvas);
controls.enablePan = true;
controls.addEventListener('change', render);
const holder = new THREE.Group();
scene.add(holder);

const tex = { base: null, normal: null, orm: null };
const texCanvas = { base: document.createElement('canvas'), normal: document.createElement('canvas'), orm: document.createElement('canvas') };
const frontMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1 });
const bodyMat = new THREE.MeshStandardMaterial({ color: 0x7c828c, roughness: 0.72, metalness: 0.1 });
const clayMat = new THREE.MeshStandardMaterial({ color: 0x8d939c, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const wireMat = new THREE.MeshBasicMaterial({ color: 0x1d2a55, wireframe: true, transparent: true, opacity: 0.35 });
let solid = null, wire = null, framed = false;

function render() { renderer.render(scene, camera); }
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  render();
}
new ResizeObserver(resize).observe(stage);

function frame(size) {
  const r = 0.5 * Math.hypot(size[0], size[1], size[2]);
  const vf = THREE.MathUtils.degToRad(camera.fov) / 2, hf = Math.atan(Math.tan(vf) * camera.aspect);
  const dist = (r / Math.sin(Math.min(vf, hf))) * 1.02;
  const az = THREE.MathUtils.degToRad(-32), el = THREE.MathUtils.degToRad(12);
  const cz = size[2] / 2;
  controls.target.set(0, 0, cz);
  camera.position.set(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, cz + Math.cos(az) * Math.cos(el) * dist);
  camera.near = dist / 50; camera.far = dist * 10;
  camera.updateProjectionMatrix();
  controls.minDistance = dist * 0.25; controls.maxDistance = dist * 3;
  controls.update();
  key.position.set(-dist * 0.7, dist * 0.9, dist);
}

function applyView() {
  if (!solid) return;
  solid.material = P.view === 'textured' ? [frontMat, bodyMat] : [clayMat, clayMat];
  if (wire) wire.visible = P.view === 'wire';
  render();
}

let revealRun = 0;
function reveal() {
  const run = ++revealRun;
  if (reduceMotion) { holder.scale.z = 1; render(); return; }
  const t0 = performance.now(), dur = 1100;
  const tick = (now) => {
    if (run !== revealRun) return;
    const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
    holder.scale.z = 0.03 + 0.97 * e;
    render();
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setMesh(mesh) {
  if (solid) { solid.geometry.dispose(); holder.remove(solid); holder.remove(wire); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  const { front, back, walls } = mesh.groups;
  if (P.back === 'mirror') { g.addGroup(front[0], front[1] + back[1], 0); g.addGroup(walls[0], walls[1], 1); }
  else { g.addGroup(front[0], front[1], 0); g.addGroup(back[0], back[1] + walls[1], 1); }
  g.computeVertexNormals();
  solid = new THREE.Mesh(g, [frontMat, bodyMat]);
  wire = new THREE.Mesh(g, wireMat);
  holder.add(solid, wire);
  applyView();
}

function setTextures(w, h, base, normal, ao, rough, metal) {
  const put = (c, data) => { c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); };
  put(texCanvas.base, base);
  put(texCanvas.normal, normal);
  const orm = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { orm[i * 4] = ao[i]; orm[i * 4 + 1] = rough[i]; orm[i * 4 + 2] = metal[i]; orm[i * 4 + 3] = 255; }
  put(texCanvas.orm, orm);
  for (const k of ['base', 'normal', 'orm']) {
    if (tex[k]) tex[k].dispose();
    const t = new THREE.CanvasTexture(texCanvas[k]);
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.name = k;
    tex[k] = t;
  }
  tex.base.colorSpace = THREE.SRGBColorSpace;
  frontMat.map = tex.base; frontMat.normalMap = tex.normal;
  frontMat.aoMap = tex.orm; frontMat.roughnessMap = tex.orm; frontMat.metalnessMap = tex.orm;
  frontMat.needsUpdate = true;
}

// ---------- status ----------
function status(text, progress) {
  const el = $('status');
  el.textContent = text || '';
  el.hidden = !text;
  const bar = $('bar');
  if (progress == null) bar.hidden = true;
  else { bar.hidden = false; bar.style.setProperty('--p', Math.round(progress * 100) + '%'); }
}
let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

// ---------- image in ----------
function rasterise() {
  const bw = S.bitmap.width, bh = S.bitmap.height;
  const k = Math.min(1, P.texRes / Math.max(bw, bh));
  const w = Math.max(32, Math.round(bw * k)), h = Math.max(32, Math.round(bh * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(S.bitmap, 0, 0, w, h);
  S.w = w; S.h = h;
  S.rgba = ctx.getImageData(0, 0, w, h).data;
  S.lum = I.luminance(S.rgba, w * h);
  S.hasAlpha = I.alphaCoverage(S.rgba, w * h) > 0.01;
  S.border = I.borderStats(S.rgba, w, h);
  S.depthAI = S.depthRaw ? I.resizeFloat(S.depthRaw.data, S.depthRaw.w, S.depthRaw.h, w, h) : null;
}

async function decode(blob) {
  try { return await createImageBitmap(blob); } catch { /* fall through */ }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

async function openImage(blob, name, sampleDepth) {
  let bmp;
  try { bmp = await decode(blob); }
  catch { toast('That file could not be read as an image. Try a PNG, JPEG or WebP.'); return; }
  const token = ++S.token;
  S.bitmap = bmp;
  S.name = (name || 'image').replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, '-').slice(0, 60) || 'image';
  S.isSample = !!sampleDepth;
  S.depthRaw = sampleDepth || null;
  S.ai = sampleDepth ? 'ready' : 'idle';
  framed = false;
  $('sampleTag').hidden = !S.isSample;
  rasterise();
  await rebuild(true);
  if (!sampleDepth && P.source === 'ai') runDepth(token);
}

// ---------- AI depth ----------
let worker = null;
function runDepth(token) {
  S.ai = 'loading';
  status('Loading depth model', 0);
  const L = 518, k = L / Math.max(S.bitmap.width, S.bitmap.height);
  const tw = Math.max(14, Math.round((S.bitmap.width * k) / 14) * 14), th = Math.max(14, Math.round((S.bitmap.height * k) / 14) * 14);
  const c = document.createElement('canvas');
  c.width = tw; c.height = th;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, tw, th);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(S.bitmap, 0, 0, tw, th);
  const rgba = ctx.getImageData(0, 0, tw, th).data;
  const fail = (why) => {
    if (token !== S.token) return;
    S.ai = 'failed';
    status('');
    $('aiNote').textContent = 'AI depth could not run in this view, so depth is taken from brightness. ' + (why || '');
    $('aiNote').hidden = false;
  };
  try {
    if (!worker) worker = new Worker(new URL('depth-worker.js', document.baseURI), { type: 'module' });
  } catch (e) { fail(String(e.message || e)); return; }
  worker.onerror = (e) => { worker = null; fail(e.message); };
  worker.onmessage = async (e) => {
    const m = e.data;
    if (m.type === 'progress') { if (token === S.token) status('Loading depth model · about 45 MB, first time only', m.value); }
    else if (m.type === 'stage') { if (token === S.token) status(m.value + '…'); }
    else if (m.type === 'error') fail(m.message);
    else if (m.type === 'done' && m.id === token && token === S.token) {
      S.depthRaw = { data: m.depth, w: m.width, h: m.height };
      S.depthAI = I.resizeFloat(m.depth, m.width, m.height, S.w, S.h);
      S.ai = 'ready';
      $('aiNote').hidden = true;
      await rebuild(true);
    }
  };
  worker.postMessage({ type: 'run', id: token, base: document.baseURI, width: tw, height: th, rgba }, [rgba.buffer]);
}

// ---------- build ----------
function makeMask() {
  const { w, h, rgba } = S, n = w * h;
  let mode = P.cut;
  if (mode === 'auto') {
    if (S.hasAlpha) mode = 'alpha';
    else if (S.border.spread < 26) mode = 'backdrop';
    else if (P.source === 'ai' && S.depthAI) mode = 'depth';
    else mode = 'none';
  }
  if (mode === 'depth' && !S.depthAI) mode = 'none';
  let m;
  if (mode === 'alpha') { m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0; }
  else if (mode === 'backdrop') m = I.maskFromBackdrop(rgba, w, h, 8 + P.cutLevel * 1.4);
  else if (mode === 'depth') {
    const full = new Uint8Array(n).fill(1), d = I.normalise(S.depthAI, full, 0.005, 0.995), thr = (P.cutLevel / 100) * 0.8;
    m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = d[i] > thr ? 1 : 0;
  } else m = new Uint8Array(n).fill(1);
  if (mode === 'alpha' || mode === 'backdrop') {
    // pull the cut line in by a pixel so no backdrop fringe survives
    const e = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      e[i] = m[i] & m[i - 1] & m[i + 1] & m[i - w] & m[i + w];
    }
    m = e;
  }
  if (mode !== 'none') I.dropSpecks(m, w, h, 0.01);
  let count = 0;
  for (let i = 0; i < n; i++) count += m[i];
  S.cutNote = { alpha: 'Using the image’s own transparency', backdrop: 'Plain backdrop removed', depth: 'Far pixels removed by depth', none: 'Whole image kept' }[mode];
  if (count < n * 0.004) { m.fill(1); mode = 'none'; S.cutNote = 'Nothing was left after the cut, so the whole image is kept. Lower the cut level.'; }
  S.cutUsed = mode;
  return m;
}

let building = false, queued = null;
async function rebuild(withReveal) {
  if (building) { queued = queued || withReveal; return; }
  building = true;
  try {
    if (S.ai !== 'loading') status('Building…');
    await nextFrame(); await nextFrame();
    const { w, h, rgba, lum } = S, long = Math.max(w, h);
    const mask = makeMask();
    const useAI = P.source === 'ai' && S.depthAI;
    const depth = useAI ? S.depthAI : I.boxBlur(lum, w, h, Math.round(long / 40), 2);
    const H = I.buildHeight({ depth, lum, mask, w, h, smooth: P.smooth / 100, detail: P.detail / 100, invert: P.invert, round: P.round / 100 });
    const mesh = I.buildMesh({ H, mask, w, h, N: P.meshRes, sizeMM: P.size, reliefMM: P.relief, baseMM: P.base, mirrored: P.back === 'mirror' });
    const slope = P.relief / mesh.stats.mmPerPx;
    const resid = I.meshHeightField(mesh.grid, w, h);
    for (let i = 0; i < resid.length; i++) resid[i] = H[i] - resid[i];
    const nDetail = I.normalMap(I.boxBlur(resid, w, h, 1, 1), mask, w, h, slope);
    const ao = I.ambientOcclusion(H, mask, w, h, slope / long);
    const { rough, metal } = I.surfaceGuess(rgba, lum, mask, w, h, P.rough / 100, P.metal / 100);
    const base = I.bleedColour(rgba, mask, w, h, 3);
    Object.assign(S, { mask, H, mesh, ao, rough, metal, slope });
    setTextures(w, h, base, nDetail, ao, rough, metal);
    setMesh(mesh);
    if (!framed) { frame(mesh.stats.size); framed = true; }
    drawThumbs();
    readout();
    if (withReveal) reveal(); else { holder.scale.z = 1; render(); }
    if (S.ai !== 'loading') status('');
  } catch (err) {
    console.error(err);
    status('');
    toast('The model could not be built: ' + (err.message || err));
  } finally {
    building = false;
    if (queued !== null) { const q = queued; queued = null; rebuild(q); }
  }
}

let timer = 0;
function schedule() { clearTimeout(timer); timer = setTimeout(() => rebuild(false), 220); }

function readout() {
  const st = S.mesh.stats, f = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1));
  $('dims').textContent = `${f(st.size[0])} × ${f(st.size[1])} × ${f(st.size[2])} mm`;
  $('tris').textContent = st.triangles >= 1000 ? (st.triangles / 1000).toFixed(0) + 'k triangles' : st.triangles + ' triangles';
  $('vol').textContent = (st.volumeMM3 / 1000).toFixed(1) + ' cm³';
  $('cutNote').textContent = S.cutNote;
  $('depthNote').textContent = P.source === 'ai'
    ? (S.ai === 'ready' ? 'Depth Anything V2 Small, run in your browser' : S.ai === 'loading' ? 'Brightness for now, AI depth is on its way' : 'Brightness (AI depth unavailable)')
    : 'Bright areas rise, dark areas sink';
  $('cutLevelRow').hidden = !(S.cutUsed === 'backdrop' || S.cutUsed === 'depth');
}

// ---------- map thumbnails and full-size maps ----------
const MAPS = ['basecolor', 'height', 'normal', 'ao', 'roughness', 'metallic'];
function drawThumbs() {
  const { w, h } = S, k = 168 / Math.max(w, h), tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
  const Ht = I.resizeFloat(S.H, w, h, tw, th);
  const nrm = I.normalMap(Ht, null, tw, th, S.slope * (tw / w));
  for (const name of MAPS) {
    const c = $('map-' + name);
    c.width = tw; c.height = th;
    const img = new ImageData(tw, th), d = img.data;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const si = Math.min(h - 1, Math.floor((y + 0.5) / k)) * w + Math.min(w - 1, Math.floor((x + 0.5) / k)), j = (y * tw + x) * 4;
      if (name === 'basecolor') { d[j] = S.rgba[si * 4]; d[j + 1] = S.rgba[si * 4 + 1]; d[j + 2] = S.rgba[si * 4 + 2]; d[j + 3] = S.mask[si] ? 255 : 0; continue; }
      if (name === 'normal') { d[j] = nrm[j]; d[j + 1] = nrm[j + 1]; d[j + 2] = nrm[j + 2]; d[j + 3] = 255; continue; }
      const v = name === 'height' ? Ht[y * tw + x] * 255 : name === 'ao' ? S.ao[si] : name === 'roughness' ? S.rough[si] : S.metal[si];
      d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255;
    }
    c.getContext('2d').putImageData(img, 0, 0);
  }
}

async function pngBytes(w, h, fill) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const img = new ImageData(w, h);
  fill(img.data);
  c.getContext('2d').putImageData(img, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  c.width = c.height = 1;
  return new Uint8Array(await blob.arrayBuffer());
}
const grey = (src, scale) => (d) => { for (let i = 0; i < src.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = src[i] * scale; d[i * 4 + 3] = 255; } };

async function mapPng(name) {
  const { w, h } = S, n = w * h;
  switch (name) {
    case 'basecolor': return pngBytes(w, h, (d) => { d.set(S.rgba); for (let i = 0; i < n; i++) d[i * 4 + 3] = S.mask[i] ? 255 : 0; });
    case 'height': return pngBytes(w, h, grey(S.H, 255));
    case 'normal': return pngBytes(w, h, (d) => d.set(I.normalMap(S.H, S.mask, w, h, S.slope)));
    case 'ao': return pngBytes(w, h, grey(S.ao, 1));
    case 'roughness': return pngBytes(w, h, grey(S.rough, 1));
    case 'metallic': return pngBytes(w, h, grey(S.metal, 1));
    case 'mask': return pngBytes(w, h, grey(S.mask, 255));
    case 'orm': return pngBytes(w, h, (d) => { for (let i = 0; i < n; i++) { d[i * 4] = S.ao[i]; d[i * 4 + 1] = S.rough[i]; d[i * 4 + 2] = S.metal[i]; d[i * 4 + 3] = 255; } });
  }
  return null;
}

// ---------- saving ----------
let downloadsReady = null;
function downloads() {
  if (!downloadsReady) {
    downloadsReady = window.claude && window.claude.use
      ? Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 15000))]).catch(() => null)
      : Promise.resolve(null);
  }
  return downloadsReady;
}
async function save(filename, blob) {
  const dl = await downloads();
  if (dl) {
    try { await dl.save({ filename, data: blob }); toast('Saved ' + filename); }
    catch (e) {
      const code = e && e.code;
      toast(code === 'declined' ? 'Save cancelled.'
        : code === 'host_unavailable' ? 'This app cannot save files. Open this page in a browser or on a computer to save.'
        : code === 'too_large' ? 'That file is too large to save here. Try a lower mesh detail.'
        : code === 'rate_limited' ? 'A save is already waiting for your answer.'
        : 'Saving is not available in this view.');
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  if (window.claude) toast('Saving is not available in this view.');
}

async function glbBytes() {
  const g = solid.geometry.clone();
  g.scale(0.001, 0.001, 0.001); // glTF is in metres
  const fm = frontMat.clone(); fm.name = 'relief_pbr';
  const bm = bodyMat.clone(); bm.name = 'body';
  const mesh = new THREE.Mesh(g, [fm, bm]);
  mesh.name = S.name;
  const out = await new GLTFExporter().parseAsync(mesh, { binary: true });
  g.dispose(); fm.dispose(); bm.dispose();
  return new Uint8Array(out);
}

function readme() {
  const st = S.mesh.stats;
  return [
    `${S.name}: relief model made from one image`,
    '',
    `${S.name}.glb   Textured model (metres, +Y up, relief faces +Z). Base colour, normal and occlusion/roughness/metallic maps are embedded.`,
    `${S.name}.stl   Closed solid for slicers (millimetres). The ${P.back === 'mirror' ? 'model is mirrored front to back' : 'flat back sits on Z = 0'}.`,
    'maps/           The same surface as flat textures, for a plane with parallax or displacement:',
    '  basecolor.png   image colour, transparent outside the cut-out',
    '  height.png      8-bit height, white = closest',
    '  height16.png    16-bit height (when the browser could write it)',
    '  normal.png      tangent-space normal, OpenGL convention (green up). Flip green for DirectX/Unreal.',
    '  ao.png, roughness.png, metallic.png, orm.png (R = occlusion, G = roughness, B = metallic), mask.png',
    '',
    `Size ${st.size.map((v) => v.toFixed(1)).join(' x ')} mm, ${st.triangles} triangles, ${(st.volumeMM3 / 1000).toFixed(1)} cm3.`,
    `Relief ${P.relief} mm, base ${P.base} mm. Depth from ${P.source === 'ai' && S.ai === 'ready' ? 'Depth Anything V2 Small (Apache-2.0)' : 'image brightness'}.`,
    'This is the shape seen from one direction: the side facing away from the camera is not reconstructed.',
    'The normal map inside the GLB holds only detail finer than the mesh; maps/normal.png holds the whole relief.',
    'Roughness and metallic are estimates from colour, not measurements.',
  ].join('\n');
}

async function savePack() {
  const btn = $('savePack');
  if (!S.mesh || btn.disabled) return;
  btn.disabled = true;
  status('Packing files…');
  try {
    await nextFrame();
    const enc = new TextEncoder(), files = [];
    files.push({ name: `${S.name}.glb`, data: await glbBytes() });
    files.push({ name: `${S.name}.stl`, data: I.stlBinary(S.mesh, S.name) });
    for (const m of [...MAPS, 'orm', 'mask']) files.push({ name: `maps/${m}.png`, data: await mapPng(m) });
    const h16 = await I.png16(S.H, S.w, S.h);
    if (h16) files.push({ name: 'maps/height16.png', data: h16 });
    files.push({ name: 'README.txt', data: enc.encode(readme()) });
    const blob = await I.zip(files);
    status('');
    await save(`${S.name}-relief-pack.zip`, blob);
  } catch (e) {
    console.error(e);
    toast('The pack could not be made: ' + (e.message || e));
  } finally { status(''); btn.disabled = false; }
}

// ---------- wiring ----------
function bind() {
  for (const id of ['relief', 'detail', 'smooth', 'cutLevel', 'round', 'size', 'base', 'rough', 'metal']) {
    const el = $(id), out = $(id + 'Out');
    const show = () => { if (out) out.textContent = el.value + (out.dataset.unit || ''); };
    el.value = P[id]; show();
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      if (!isFinite(v)) return;
      P[id] = I.clamp(v, parseFloat(el.min), parseFloat(el.max));
      show();
      if (id === 'size') framed = false;
      schedule();
    });
  }
  for (const id of ['cut', 'meshRes', 'texRes']) {
    const el = $(id);
    el.value = String(P[id]);
    el.addEventListener('change', () => {
      P[id] = id === 'cut' ? el.value : parseInt(el.value, 10);
      if (id === 'texRes') rasterise();
      schedule();
    });
  }
  $('invert').addEventListener('change', (e) => { P.invert = e.target.checked; schedule(); });
  for (const name of ['source', 'back', 'view']) {
    for (const el of document.querySelectorAll(`input[name="${name}"]`)) {
      el.checked = el.value === P[name];
      el.addEventListener('change', () => {
        if (!el.checked) return;
        P[name] = el.value;
        if (name === 'view') return applyView();
        if (name === 'source' && P.source === 'ai' && S.ai === 'idle') runDepth(S.token);
        if (name === 'back') framed = false;
        schedule();
      });
    }
  }
  $('file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) openImage(f, f.name);
    e.target.value = '';
  });
  $('sampleBtn').addEventListener('click', loadSample);
  $('savePack').addEventListener('click', savePack);
  for (const name of MAPS) {
    $('tile-' + name).addEventListener('click', async () => {
      if (!S.mesh) return;
      const bytes = await mapPng(name);
      save(`${S.name}-${name}.png`, new Blob([bytes], { type: 'image/png' }));
    });
  }
  $('recentre').addEventListener('click', () => { frame(S.mesh.stats.size); render(); });
  const over = (e) => { e.preventDefault(); stage.classList.add('drop'); };
  stage.addEventListener('dragover', over);
  stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
  stage.addEventListener('drop', (e) => {
    e.preventDefault(); stage.classList.remove('drop');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) openImage(f, f.name);
  });
  addEventListener('paste', (e) => {
    for (const it of e.clipboardData ? e.clipboardData.items : []) {
      if (it.type.startsWith('image/')) { const f = it.getAsFile(); if (f) openImage(f, 'pasted-image'); break; }
    }
  });
}

async function loadSample() {
  try {
    const [img, dep] = await Promise.all([fetch('sample.png').then((r) => r.blob()), fetch('sample-depth.json').then((r) => r.json())]);
    const bin = atob(dep.data), d = new Float32Array(bin.length / 2);
    for (let i = 0; i < d.length; i++) d[i] = (bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) / 65535;
    await openImage(img, 'sample-robot.png', { data: d, w: dep.w, h: dep.h });
  } catch (e) {
    console.error(e);
    status('');
    toast('The sample could not be loaded. Open an image of your own to start.');
  }
}

bind();
resize();
loadSample();
window.__relief = { S, P, I, rebuild, glbBytes, mapPng };
