// Pure image -> height -> PBR maps -> solid mesh functions. No DOM in here.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Separable box blur with clamped edges; `passes` of 2 approximates a Gaussian. */
export function boxBlur(src, w, h, r, passes = 2) {
  r = Math.max(0, Math.round(r));
  const a = Float32Array.from(src);
  if (!r) return a;
  const b = new Float32Array(a.length);
  const acc = new Float64Array(w);
  const inv = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += a[o + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        b[o + x] = sum * inv;
        sum += a[o + Math.min(x + r + 1, w - 1)] - a[o + Math.max(x - r, 0)];
      }
    }
    acc.fill(0);
    for (let k = -r; k <= r; k++) {
      const o = clamp(k, 0, h - 1) * w;
      for (let x = 0; x < w; x++) acc[x] += b[o + x];
    }
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) a[o + x] = acc[x] * inv;
      const oa = Math.min(y + r + 1, h - 1) * w, os = Math.max(y - r, 0) * w;
      for (let x = 0; x < w; x++) acc[x] += b[oa + x] - b[os + x];
    }
  }
  return a;
}

/** Blur that ignores pixels outside the mask, and extrapolates a little past its edge. */
export function maskedBlur(src, m, w, h, r, passes = 2) {
  if (r < 1) return Float32Array.from(src);
  const n = src.length, t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = src[i] * m[i];
  const num = boxBlur(t, w, h, r, passes), den = boxBlur(m, w, h, r, passes);
  for (let i = 0; i < n; i++) num[i] = den[i] > 1e-4 ? num[i] / den[i] : src[i];
  return num;
}

export function bilinear(src, w, h, x, y) {
  x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0, fy = y - y0;
  const a = src[y0 * w + x0], b = src[y0 * w + x1], c = src[y1 * w + x0], d = src[y1 * w + x1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

export function resizeFloat(src, sw, sh, dw, dh) {
  const out = new Float32Array(dw * dh);
  const sx = sw / dw, sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const fy = (y + 0.5) * sy - 0.5;
    for (let x = 0; x < dw; x++) out[y * dw + x] = bilinear(src, sw, sh, (x + 0.5) * sx - 0.5, fy);
  }
  return out;
}

export function luminance(rgba, n) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  return out;
}

/** Value at percentile p (0..1) of src where mask is set. */
export function percentile(src, m, p) {
  let lo = Infinity, hi = -Infinity, count = 0;
  for (let i = 0; i < src.length; i++) if (m[i]) { const v = src[i]; if (v < lo) lo = v; if (v > hi) hi = v; count++; }
  if (!count || hi <= lo) return count ? lo : 0;
  const B = 2048, hist = new Uint32Array(B), s = (B - 1) / (hi - lo);
  for (let i = 0; i < src.length; i++) if (m[i]) hist[((src[i] - lo) * s) | 0]++;
  let target = p * count, c = 0;
  for (let b = 0; b < B; b++) { c += hist[b]; if (c >= target) return lo + b / s; }
  return hi;
}

/** Normalise to 0..1 between two in-mask percentiles. */
export function normalise(src, m, pLo = 0.01, pHi = 0.995) {
  const lo = percentile(src, m, pLo), hi = percentile(src, m, pHi), d = hi - lo || 1;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = clamp((src[i] - lo) / d, 0, 1);
  return out;
}

// ---------- cut-out ----------

export function alphaCoverage(rgba, n) {
  let t = 0;
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] < 128) t++;
  return t / n;
}

/** Mean colour and spread of the image border: a low spread means a plain backdrop. */
export function borderStats(rgba, w, h) {
  const px = [];
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.01));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x < band || y < band || x >= w - band || y >= h - band) px.push(y * w + x);
    else if (x === band && y >= band && y < h - band) x = w - band - 1;
  }
  const mean = [0, 0, 0];
  for (const i of px) for (let c = 0; c < 3; c++) mean[c] += rgba[i * 4 + c];
  for (let c = 0; c < 3; c++) mean[c] /= px.length;
  let v = 0;
  for (const i of px) for (let c = 0; c < 3; c++) v += (rgba[i * 4 + c] - mean[c]) ** 2;
  return { mean, spread: Math.sqrt(v / px.length) };
}

/** Flood the backdrop in from the image border. tol is an RGB distance. */
export function maskFromBackdrop(rgba, w, h, tol) {
  const n = w * h, bg = new Uint8Array(n), { mean } = borderStats(rgba, w, h);
  const stack = new Int32Array(n);
  let sp = 0;
  const tolSeed = (tol * 1.5) ** 2, tolG = tol * tol, tolL = (tol * 0.22) ** 2, tolFar = (tol * 2.2) ** 2;
  const distMean = (i) => {
    const r = rgba[i * 4] - mean[0], g = rgba[i * 4 + 1] - mean[1], b = rgba[i * 4 + 2] - mean[2];
    return r * r + g * g + b * b;
  };
  const push = (i) => { bg[i] = 1; stack[sp++] = i; };
  for (let x = 0; x < w; x++) { for (const i of [x, (h - 1) * w + x]) if (!bg[i] && distMean(i) <= tolSeed) push(i); }
  for (let y = 0; y < h; y++) { for (const i of [y * w, y * w + w - 1]) if (!bg[i] && distMean(i) <= tolSeed) push(i); }
  const visit = (j, i) => {
    if (bg[j]) return;
    const dm = distMean(j);
    if (dm <= tolG) return push(j);
    if (dm > tolFar) return;
    const r = rgba[j * 4] - rgba[i * 4], g = rgba[j * 4 + 1] - rgba[i * 4 + 1], b = rgba[j * 4 + 2] - rgba[i * 4 + 2];
    if (r * r + g * g + b * b <= tolL) push(j);
  };
  while (sp) {
    const i = stack[--sp], x = i % w, y = (i / w) | 0;
    if (x > 0) visit(i - 1, i);
    if (x < w - 1) visit(i + 1, i);
    if (y > 0) visit(i - w, i);
    if (y < h - 1) visit(i + w, i);
  }
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = bg[i] ? 0 : 1;
  return m;
}

/** Label 4-connected regions; returns sizes and a label per cell (0 = empty). */
function components(m, w, h) {
  const n = w * h, label = new Int32Array(n), sizes = [0], stack = new Int32Array(n);
  let next = 0;
  for (let s = 0; s < n; s++) {
    if (!m[s] || label[s]) continue;
    next++;
    let sp = 0, size = 0;
    stack[sp++] = s; label[s] = next;
    while (sp) {
      const i = stack[--sp], x = i % w, y = (i / w) | 0;
      size++;
      if (x > 0 && m[i - 1] && !label[i - 1]) { label[i - 1] = next; stack[sp++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !label[i + 1]) { label[i + 1] = next; stack[sp++] = i + 1; }
      if (y > 0 && m[i - w] && !label[i - w]) { label[i - w] = next; stack[sp++] = i - w; }
      if (y < h - 1 && m[i + w] && !label[i + w]) { label[i + w] = next; stack[sp++] = i + w; }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

/** Drop specks smaller than `frac` of the largest piece. Mutates and returns m. */
export function dropSpecks(m, w, h, frac) {
  const { label, sizes } = components(m, w, h);
  let big = 0;
  for (let i = 1; i < sizes.length; i++) if (sizes[i] > big) big = sizes[i];
  const min = big * frac;
  for (let i = 0; i < m.length; i++) if (m[i] && sizes[label[i]] < min) m[i] = 0;
  return m;
}

/** Chamfer distance (in pixels) from each inside pixel to the nearest outside pixel or image edge. */
export function distanceInside(m, w, h) {
  const d = new Float32Array(w * h), BIG = 1e9;
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? BIG : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

// ---------- height ----------

/**
 * Combine a coarse depth field with fine brightness detail, the way a parallax
 * height map is authored, then round the silhouette down to the base.
 * Returns height 0..1 (1 = closest to the viewer).
 */
export function buildHeight({ depth, lum, mask, w, h, smooth, detail, invert, round }) {
  const n = w * h, long = Math.max(w, h);
  const mf = Float32Array.from(mask);
  let base = normalise(depth, mask);
  if (invert) for (let i = 0; i < n; i++) base[i] = 1 - base[i];
  base = maskedBlur(base, mf, w, h, Math.round(smooth * long * 0.02), 2);
  const H = base;
  if (detail > 0) {
    const fine = maskedBlur(lum, mf, w, h, 1, 1);
    const coarse = maskedBlur(lum, mf, w, h, Math.max(2, Math.round(long / 48)), 2);
    const k = detail * 0.5 * (invert ? -1 : 1);
    for (let i = 0; i < n; i++) H[i] += (fine[i] - coarse[i]) * k;
  }
  const R = round * long * 0.06;
  if (R >= 1) {
    const d = distanceInside(mask, w, h);
    for (let i = 0; i < n; i++) {
      const e = 1 - clamp(d[i] / R, 0, 1);
      H[i] *= Math.sqrt(1 - e * e);
    }
  }
  const top = percentile(H, mask, 0.999) || 1;
  for (let i = 0; i < n; i++) H[i] = mask[i] ? clamp(H[i] / top, 0, 1) : 0;
  return H;
}

// ---------- maps ----------

/** Tangent-space normal map (OpenGL, +Y up) from a height field. slope = relief / pixel size. */
export function normalMap(H, mask, w, h, slope) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const yu = Math.max(y - 1, 0) * w, yd = Math.min(y + 1, h - 1) * w, o = y * w;
    for (let x = 0; x < w; x++) {
      const i = o + x, j = i * 4;
      let nx = 0, ny = 0;
      if (!mask || mask[i]) {
        nx = -(H[o + Math.min(x + 1, w - 1)] - H[o + Math.max(x - 1, 0)]) * 0.5 * slope;
        ny = (H[yd + x] - H[yu + x]) * 0.5 * slope;
      }
      const l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      out[j] = (nx * l * 0.5 + 0.5) * 255;
      out[j + 1] = (ny * l * 0.5 + 0.5) * 255;
      out[j + 2] = (l * 0.5 + 0.5) * 255;
      out[j + 3] = 255;
    }
  }
  return out;
}

/** Cavity ambient occlusion: how far a pixel sits below its surroundings at three scales. */
export function ambientOcclusion(H, mask, w, h, reliefRatio) {
  const n = w * h, long = Math.max(w, h), mf = Float32Array.from(mask);
  const occ = new Float32Array(n);
  for (const div of [160, 56, 18]) {
    const r = Math.max(1, Math.round(long / div));
    const b = maskedBlur(H, mf, w, h, r, 2);
    const k = (reliefRatio * long) / r * 0.55;
    for (let i = 0; i < n; i++) { const d = b[i] - H[i]; if (d > 0) occ[i] += d * k; }
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = mask[i] ? 255 * (1 - clamp(occ[i], 0, 0.85)) : 255;
  return out;
}

/** Roughness and metalness guessed from colour: bright highlights read smoother, saturated paint reads less metallic. */
export function surfaceGuess(rgba, lum, mask, w, h, rough0, metal0) {
  const n = w * h, mf = Float32Array.from(mask);
  const soft = maskedBlur(lum, mf, w, h, 2, 1);
  const rough = new Uint8Array(n), metal = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
    rough[i] = 255 * clamp(rough0 + (0.5 - soft[i]) * 0.35 + Math.abs(lum[i] - soft[i]) * 0.6, 0.04, 1);
    metal[i] = 255 * clamp(metal0 * (1 - 0.7 * sat) * 1.15, 0, 1);
  }
  return { rough, metal };
}

/** Bleed subject colours out past the cut line so texture filtering never picks up backdrop. */
export function bleedColour(rgba, mask, w, h, r) {
  const n = w * h, mf = Float32Array.from(mask), out = new Uint8ClampedArray(n * 4);
  const ch = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) ch[i] = rgba[i * 4 + c];
    const wide = maskedBlur(ch, mf, w, h, r * 4, 1), near = maskedBlur(ch, mf, w, h, r, 2);
    const den = boxBlur(mf, w, h, r, 2);
    for (let i = 0; i < n; i++) out[i * 4 + c] = mask[i] ? ch[i] : den[i] > 0.02 ? near[i] : wide[i];
  }
  for (let i = 0; i < n; i++) out[i * 4 + 3] = 255;
  return out;
}

// ---------- mesh ----------

/**
 * Turn the height field into a closed solid: a displaced front, a back
 * (flat for printing or mirrored), and walls along the cut line.
 * Units are millimetres; +Z is the relief direction, the flat back sits at Z = 0.
 */
export function buildMesh({ H, mask, w, h, N, sizeMM, reliefMM, baseMM, mirrored }) {
  const long = Math.max(w, h);
  const nx = Math.max(2, Math.round((N * w) / long)), ny = Math.max(2, Math.round((N * h) / long));
  const cw = w / nx, ch = h / ny, cell = Math.min(cw, ch);
  const mf = Float32Array.from(mask);
  const mb = boxBlur(mf, w, h, Math.max(1, Math.round(cell * 0.5)), 2);

  // which cells are solid
  const inside = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    inside[j * nx + i] = bilinear(mb, w, h, (i + 0.5) * cw - 0.5, (j + 0.5) * ch - 0.5) >= 0.5 ? 1 : 0;
  }
  // two cells touching only at a corner would pinch the solid to zero width there: fill the gap
  for (let iter = 0, changed = true; changed && iter < 16; iter++) {
    changed = false;
    for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
      const a = (j - 1) * nx + i - 1, b = a + 1, c = j * nx + i - 1, d = c + 1;
      if (inside[a] && inside[d] && !inside[b] && !inside[c]) { inside[b] = inside[c] = 1; changed = true; }
      else if (inside[b] && inside[c] && !inside[a] && !inside[d]) { inside[a] = inside[d] = 1; changed = true; }
    }
  }
  dropSpecks(inside, nx, ny, 0.003);

  const cellIn = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && inside[j * nx + i] === 1;
  const NX = nx + 1, NY = ny + 1;
  const px = new Float32Array(NX * NY), py = new Float32Array(NX * NY), nodeH = new Float32Array(NX * NY);
  const used = new Uint8Array(NX * NY);
  const Hs = maskedBlur(H, mf, w, h, Math.max(1, Math.round(cell * 0.35)), 1);
  const limit = cell * 0.35, step = Math.max(1, cell * 0.5);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i;
    let x = i * cw, y = j * ch;
    const c = (cellIn(i - 1, j - 1) ? 1 : 0) + (cellIn(i, j - 1) ? 1 : 0) + (cellIn(i - 1, j) ? 1 : 0) + (cellIn(i, j) ? 1 : 0);
    used[k] = c > 0 ? 1 : 0;
    // slide rim nodes onto the true cut line so the silhouette is not a staircase
    if (c > 0 && c < 4 && i > 0 && j > 0 && i < nx && j < ny) {
      const x0 = x, y0 = y;
      for (let it = 0; it < 2; it++) {
        const m = bilinear(mb, w, h, x - 0.5, y - 0.5);
        const gx = (bilinear(mb, w, h, x - 0.5 + step, y - 0.5) - bilinear(mb, w, h, x - 0.5 - step, y - 0.5)) / (2 * step);
        const gy = (bilinear(mb, w, h, x - 0.5, y - 0.5 + step) - bilinear(mb, w, h, x - 0.5, y - 0.5 - step)) / (2 * step);
        const g2 = gx * gx + gy * gy;
        if (g2 < 1e-8) break;
        x += ((0.5 - m) * gx) / g2; y += ((0.5 - m) * gy) / g2;
        const dx = x - x0, dy = y - y0, dl = Math.hypot(dx, dy);
        if (dl > limit) { x = x0 + (dx / dl) * limit; y = y0 + (dy / dl) * limit; }
      }
    }
    px[k] = x; py[k] = y;
    nodeH[k] = clamp(bilinear(Hs, w, h, x - 0.5, y - 0.5), 0, 1);
  }

  // count
  let nf = 0, cells = 0, walls = 0;
  const fid = new Int32Array(NX * NY).fill(-1);
  for (let k = 0; k < NX * NY; k++) if (used[k]) fid[k] = nf++;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inside[j * nx + i]) {
    cells++;
    if (!cellIn(i - 1, j)) walls++;
    if (!cellIn(i + 1, j)) walls++;
    if (!cellIn(i, j - 1)) walls++;
    if (!cellIn(i, j + 1)) walls++;
  }
  const nv = nf * 2 + walls * 4, nt = cells * 4 + walls * 2;
  const positions = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
  const logical = new Uint32Array(nv), index = new Uint32Array(nt * 3);
  // scale so the subject itself, not the picture frame, measures sizeMM on its longest side
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < NX * NY; k++) if (used[k]) {
    if (px[k] < x0) x0 = px[k]; if (px[k] > x1) x1 = px[k];
    if (py[k] < y0) y0 = py[k]; if (py[k] > y1) y1 = py[k];
  }
  if (!nf) { x0 = y0 = 0; x1 = w; y1 = h; }
  const s = sizeMM / Math.max(x1 - x0, y1 - y0, 1), ox = (x0 + x1) / 2, oy = (y0 + y1) / 2;
  const zf = mirrored ? baseMM / 2 : baseMM;
  for (let k = 0; k < NX * NY; k++) {
    const f = fid[k];
    if (f < 0) continue;
    const X = (px[k] - ox) * s, Y = (oy - py[k]) * s, Z = zf + nodeH[k] * reliefMM;
    const u = px[k] / w, v = 1 - py[k] / h, b = nf + f;
    positions.set([X, Y, Z], f * 3); positions.set([X, Y, mirrored ? -Z : 0], b * 3);
    uvs.set([u, v], f * 2); uvs.set([u, v], b * 2);
    logical[f] = f; logical[b] = b;
  }
  let t = 0;
  const tri = (a, b, c) => { index[t++] = a; index[t++] = b; index[t++] = c; };
  // front
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inside[j * nx + i]) {
    const ka = j * NX + i, kb = ka + 1, kd = ka + NX, kc = kd + 1;
    const a = fid[ka], b = fid[kb], c = fid[kc], d = fid[kd];
    if (Math.abs(nodeH[ka] - nodeH[kc]) <= Math.abs(nodeH[kb] - nodeH[kd])) { tri(a, d, c); tri(a, c, b); }
    else { tri(a, d, b); tri(d, c, b); }
  }
  const frontEnd = t;
  // back: same triangles, opposite winding
  for (let q = 0; q < frontEnd; q += 3) tri(nf + index[q], nf + index[q + 2], nf + index[q + 1]);
  const backEnd = t;
  // walls
  let wv = nf * 2;
  const wall = (ku, kv) => {
    const uf = fid[ku], vf = fid[kv], ids = [vf, uf, nf + uf, nf + vf];
    for (let q = 0; q < 4; q++) {
      const src = ids[q];
      positions.set(positions.subarray(src * 3, src * 3 + 3), (wv + q) * 3);
      uvs.set(uvs.subarray(src * 2, src * 2 + 2), (wv + q) * 2);
      logical[wv + q] = src;
    }
    tri(wv, wv + 1, wv + 2); tri(wv, wv + 2, wv + 3);
    wv += 4;
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (inside[j * nx + i]) {
    const ka = j * NX + i, kb = ka + 1, kd = ka + NX, kc = kd + 1;
    if (!cellIn(i - 1, j)) wall(ka, kd);
    if (!cellIn(i, j + 1)) wall(kd, kc);
    if (!cellIn(i + 1, j)) wall(kc, kb);
    if (!cellIn(i, j - 1)) wall(kb, ka);
  }

  // signed volume and bounds
  let vol = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let q = 0; q < index.length; q += 3) {
    const a = index[q] * 3, b = index[q + 1] * 3, c = index[q + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    vol += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  for (let v = 0; v < nf * 2; v++) {
    const X = positions[v * 3], Y = positions[v * 3 + 1], Z = positions[v * 3 + 2];
    if (X < minX) minX = X; if (X > maxX) maxX = X;
    if (Y < minY) minY = Y; if (Y > maxY) maxY = Y;
    if (Z < minZ) minZ = Z; if (Z > maxZ) maxZ = Z;
  }
  return {
    positions, uvs, index, logical,
    groups: { front: [0, frontEnd], back: [frontEnd, backEnd - frontEnd], walls: [backEnd, t - backEnd] },
    grid: { nx, ny, nodeH },
    stats: { triangles: nt, volumeMM3: vol / 6, size: [maxX - minX, maxY - minY, maxZ - minZ], empty: cells === 0, mmPerPx: s },
  };
}

/** Height of the mesh surface at every texel, so the normal map can carry only what the geometry does not. */
export function meshHeightField(grid, w, h) {
  const { nx, ny, nodeH } = grid, out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = ((y + 0.5) / h) * ny;
    for (let x = 0; x < w; x++) out[y * w + x] = bilinear(nodeH, nx + 1, ny + 1, ((x + 0.5) / w) * nx, gy);
  }
  return out;
}

/** Count mesh edges that are not shared by exactly two oppositely wound triangles (0 = watertight). */
export function openEdges(mesh) {
  const { index, logical } = mesh, seen = new Map();
  for (let q = 0; q < index.length; q += 3) for (let e = 0; e < 3; e++) {
    const a = logical[index[q + e]], b = logical[index[q + ((e + 1) % 3)]];
    const key = a < b ? a * 4294967296 + b : b * 4294967296 + a, dir = a < b ? 1 : -1;
    const cur = seen.get(key);
    if (cur === undefined) seen.set(key, dir);
    else if (cur === -dir) seen.set(key, 0);
    else seen.set(key, 99);
  }
  let bad = 0;
  for (const v of seen.values()) if (v !== 0) bad++;
  return bad;
}

// ---------- files ----------

export function stlBinary(mesh, name) {
  const { positions: p, index } = mesh, nt = index.length / 3;
  const buf = new ArrayBuffer(84 + nt * 50), dv = new DataView(buf);
  const head = `${name} - relief solid, millimetres`.slice(0, 79);
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 127);
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let q = 0; q < index.length; q += 3) {
    const a = index[q] * 3, b = index[q + 1] * 3, c = index[q + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    o += 12;
    for (const k of [a, b, c]) {
      dv.setFloat32(o, p[k], true); dv.setFloat32(o + 4, p[k + 1], true); dv.setFloat32(o + 8, p[k + 2], true);
      o += 12;
    }
    o += 2;
  }
  return new Uint8Array(buf);
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(u8, crc = 0) {
  crc = ~crc >>> 0;
  for (let i = 0; i < u8.length; i++) crc = CRC[(crc ^ u8[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

async function pump(u8, format) {
  const cs = new CompressionStream(format);
  const out = new Response(new Blob([u8]).stream().pipeThrough(cs));
  return new Uint8Array(await out.arrayBuffer());
}

/** Zip archive. Entries that are not already compressed are deflated where the browser can. */
export async function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), raw = f.data, crc = crc32(raw);
    let data = raw, method = 0;
    if (!/\.(png|jpg|glb)$/i.test(f.name) && typeof CompressionStream !== 'undefined') {
      try { const d = await pump(raw, 'deflate-raw'); if (d.length < raw.length) { data = d; method = 8; } } catch { /* store */ }
    }
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint16(8, method, true); head.setUint16(10, 0, true); head.setUint16(12, 0x21, true);
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, raw.length, true);
    head.setUint16(26, name.length, true); head.setUint16(28, 0, true);
    parts.push(new Uint8Array(head.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, method, true); cen.setUint16(12, 0, true); cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, raw.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  let csize = 0;
  for (const c of central) csize += c.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

/** 16-bit greyscale PNG, for height maps that need more than 256 steps. Null if the browser cannot deflate. */
export async function png16(H, w, h) {
  if (typeof CompressionStream === 'undefined') return null;
  const raw = new Uint8Array(h * (1 + w * 2));
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0;
    for (let x = 0; x < w; x++) { const v = Math.round(clamp(H[y * w + x], 0, 1) * 65535); raw[o++] = v >> 8; raw[o++] = v & 255; }
  }
  const idat = await pump(raw, 'deflate');
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 16; ihdr[9] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
