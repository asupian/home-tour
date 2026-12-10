// Plants: procedural house plants grown from the requested size (taller plant = longer stems and more leaves,
// never stretched leaves). Builder convention (see catalog.js): origin at footprint centre, y = 0 at the base, metres.
//
// How a plant is built
//  - Each species is a `grow(S, E, o, g)` function: S = requested size (drives leaf size and counts, so they stay
//    stable), E = design envelope (drives where things reach). `fitPlant` regrows the plant with a corrected envelope
//    until its real bounding box matches the request, so `finalize` has almost nothing left to correct.
//  - Leaves come from one template geometry per size class and are baked into a single mesh per material
//    (one draw call for a whole crown) with a per-leaf vertex tint.
//  - Options: planter 'basket' | 'ceramic' | 'none' (opts.planter or opts.planterStyle), colours leaf / planter
//    (opts.planter may also carry the planter colour, or use opts.planterColor), opts.seed varies the individual.
import * as THREE from 'three';
import { register } from './catalog.js';
import { M, wood, ceramic, wicker, glassMat, leafMat, rnd, box, rbox, cyl, rod } from './parts.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V3(0, 1, 0), XA = V3(1, 0, 0);
const GOLDEN = 2.399963;                       // phyllotaxis angle, 137.5 deg
const rgb = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scaleRgb = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const nearest = (classes, f) => classes.reduce((best, k, i) => (Math.abs(k - f) < Math.abs(classes[best] - f) ? i : best), 0);

// ---------------------------------------------------------------- geometry kit

const _v = V3(), _n = V3();
/** Collects transformed copies of template geometries into one indexed mesh with a per-instance vertex tint. */
class Batch {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.count = 0; }
  add(geo, matrix = null, tint = null) {
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv, col = geo.attributes.color, base = this.count;
    for (let k = 0; k < pos.count; k++) {
      _v.fromBufferAttribute(pos, k); _n.fromBufferAttribute(nor, k);
      if (matrix) { _v.applyMatrix4(matrix); _n.transformDirection(matrix); }
      this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z);
      this.u.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0);
      const r = tint ? tint[0] : 1, g = tint ? tint[1] : 1, b = tint ? tint[2] : 1;
      if (col) this.c.push(col.getX(k) * r, col.getY(k) * g, col.getZ(k) * b); else this.c.push(r, g, b);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) this.i.push(base + geo.index.getX(k));
    else for (let k = 0; k < pos.count; k++) this.i.push(base + k);
    this.count += pos.count;
    return this;
  }
  mesh(material) {
    if (!this.count) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return new THREE.Mesh(g, material);
  }
}
function addBatch(g, batch, material) { const m = batch.mesh(material); if (m) g.add(m); return m; }

/** Textured leaf template: a quad grid growing along +Y, upper face +Z, base at the origin (same layout as parts.leaf,
 *  with more segments). bend droops the tip towards -Z, fold raises the margins into a V, wave ruffles the margins,
 *  u0..u1 crops the alpha-cut leaf texture to its outline, flipV puts the wide end of the texture at the stalk. */
function leafTemplate(len, wid, { bend = 0.2, fold = 0.1, wave = 0, waves = 2.5, tip = 0, u0 = 0, u1 = 1, flipV = false, segL = 5, segW = 2, base = 0 } = {}) {
  const g = new THREE.PlaneGeometry(wid, len, segW, segL);
  g.translate(0, len / 2 - base * len, 0);                                       // base: share of the blade behind the stalk (heart leaves)
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), t = p.getY(i) / len, a = Math.abs(x) / (wid / 2);
    let z = -bend * len * t * t - tip * len * Math.pow(Math.max(0, t), 4) + fold * Math.abs(x) * (1 - 0.4 * Math.abs(t));
    if (wave) z += wave * wid * a * Math.sin(t * Math.PI * waves + (x > 0 ? 0 : 1.7));
    p.setZ(i, z);
    uv.setXY(i, lerp(u0, u1, uv.getX(i)), flipV ? 1 - uv.getY(i) : uv.getY(i));
  }
  g.computeVertexNormals();
  return g;
}

/** Modelled blade (no texture needed): outline from profile(t) = half-width fraction, bent along a circular arc of `arc`
 *  radians towards -Z (negative cups upwards), channelled by `fold`, twisted by `twist`. colorFn(t, a) -> linear rgb. */
function bladeTemplate(len, wid, { profile, arc = 0.3, fold = 0.15, twist = 0, segL = 5, segW = 2, colorFn = null } = {}) {
  const pos = [], uv = [], col = [], idx = [], ds = len / segL;
  let cy = 0, cz = 0;
  for (let j = 0; j <= segL; j++) {
    const t = j / segL, th = arc * t, tw = twist * t;
    if (j > 0) { const tm = arc * (t - 0.5 / segL); cy += Math.cos(tm) * ds; cz -= Math.sin(tm) * ds; }
    const hw = (wid / 2) * Math.max(0.02, profile(t));
    for (let i = 0; i <= segW; i++) {
      const a = (i / segW) * 2 - 1, lx = a * hw, ln = fold * Math.abs(lx);
      const rx = lx * Math.cos(tw) - ln * Math.sin(tw), rn = lx * Math.sin(tw) + ln * Math.cos(tw);
      pos.push(rx, cy + rn * Math.sin(th), cz + rn * Math.cos(th));
      uv.push(a * 0.5 + 0.5, t);
      if (colorFn) col.push(...colorFn(t, a));
    }
  }
  for (let j = 0; j < segL; j++) for (let i = 0; i < segW; i++) {
    const a = j * (segW + 1) + i, b = a + 1, c = a + segW + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Sweeps a cross-section along a polyline with parallel-transport frames.
 *  section(t) -> [[u, v, hard?], ...] closed loop in the frame plane (u along N, v along B). */
function frames(pts) {
  const n = pts.length, out = [];
  let N = null, len = 0;
  for (let i = 0; i < n; i++) {
    const T = (i === 0 ? pts[1].clone().sub(pts[0]) : i === n - 1 ? pts[n - 1].clone().sub(pts[n - 2]) : pts[i + 1].clone().sub(pts[i - 1])).normalize();
    if (!N) N = V3().crossVectors(T, Math.abs(T.y) < 0.95 ? UP : XA).normalize();
    N = N.clone().addScaledVector(T, -N.dot(T)).normalize();
    if (i > 0) len += pts[i].distanceTo(pts[i - 1]);
    out.push({ P: pts[i], T, N, B: V3().crossVectors(T, N), len, t: n > 1 ? i / (n - 1) : 0 });
  }
  return out;
}
/** Round tube with radius r0 -> r1 (or rFn(t)). Open ended. u runs along the length in metres (for bark grain). */
function tubeGeo(pts, r0, r1, radial = 6, rFn = null) {
  const fr = frames(pts), pos = [], nor = [], uv = [], idx = [];
  for (const f of fr) {
    const r = rFn ? rFn(f.t) : lerp(r0, r1, f.t);
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2, cx = Math.cos(a), sx = Math.sin(a);
      _n.copy(f.N).multiplyScalar(cx).addScaledVector(f.B, sx);
      pos.push(f.P.x + _n.x * r, f.P.y + _n.y * r, f.P.z + _n.z * r); nor.push(_n.x, _n.y, _n.z); uv.push(f.len * 3, k / radial);
    }
  }
  for (let i = 0; i < fr.length - 1; i++) for (let k = 0; k < radial; k++) {
    const a = i * (radial + 1) + k, b = a + 1, c = a + radial + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
const smooth = (pts, n) => new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(n);
function bezier2(a, c, b, n) {
  const out = [];
  for (let i = 0; i <= n; i++) { const t = i / n, k = 1 - t; out.push(V3(k * k * a.x + 2 * k * t * c.x + t * t * b.x, k * k * a.y + 2 * k * t * c.y + t * t * b.y, k * k * a.z + 2 * k * t * c.z + t * t * b.z)); }
  return out;
}
/** Position + tangent at arc-length fraction s of a polyline. */
function pathAt(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  return {
    total,
    at(s) {
      const d = clamp(s, 0, 1) * total; let i = 1;
      while (i < pts.length - 1 && cum[i] < d) i++;
      const f = (d - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
      return { p: pts[i - 1].clone().lerp(pts[i], f), t: pts[i].clone().sub(pts[i - 1]).normalize() };
    },
  };
}
function perpFrame(T) { const n = V3().crossVectors(T, Math.abs(T.y) < 0.95 ? UP : XA).normalize(); return [n, V3().crossVectors(T, n)]; }
/** Matrix that plants a template (grows +Y, upper face +Z) at pos, pointing along dir, its upper face turned to faceHint. */
function leafMatrix(pos, dir, faceHint, scale = 1, roll = 0) {
  const y = dir.clone().normalize();
  let x = V3().crossVectors(y, faceHint);
  if (x.lengthSq() < 1e-8) x.crossVectors(y, Math.abs(y.y) < 0.9 ? UP : XA);
  x.normalize();
  let z = V3().crossVectors(x, y);
  if (roll) { const c = Math.cos(roll), s = Math.sin(roll), x2 = x.clone().multiplyScalar(c).addScaledVector(z, s); z = z.clone().multiplyScalar(c).addScaledVector(x, -s); x = x2; }
  return new THREE.Matrix4().makeBasis(x.multiplyScalar(scale), y.multiplyScalar(scale), z.multiplyScalar(scale)).setPosition(pos);
}
function latheMesh(mat, profile, seg = 28) { return new THREE.Mesh(new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(Math.max(1e-5, p[0]), p[1])), seg), mat); }

// ---------------------------------------------------------------- materials

const matCache = new Map();
/** The shared alpha-cut leaf material, cloned once per colour/shape so it can take per-leaf vertex tints. */
function foliageMat(color, shape, rough) {
  const key = `leaf|${shape}|${color}|${rough}`;
  if (!matCache.has(key)) { const m = leafMat(color, shape).clone(); m.vertexColors = true; if (rough !== undefined) m.roughness = rough; matCache.set(key, m); }
  return matCache.get(key);
}
/** White base: the colour comes entirely from vertex colours (modelled blades, banded leaves, mottled stems). */
function paintMat(rough = 0.6, doubleSided = true) {
  const key = `paint|${rough}|${doubleSided}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: rough, vertexColors: true, side: doubleSided ? THREE.DoubleSide : THREE.FrontSide }));
  return matCache.get(key);
}
const barkMat = color => wood(color, { rough: 0.92 });
const soilMat = () => M('#30241b', { rough: 1 });

// ---------------------------------------------------------------- canvas textures (browser only; node gets flat colours)

const HAS_DOM = typeof document !== 'undefined';
const texCache = new Map();
/** Cached CanvasTexture. Tiled textures repeat once per UV unit (the meshes carry UVs in tile units). */
function canvasTex(key, w, h, draw, { color = true, tiled = false } = {}) {
  if (!HAS_DOM) return null;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.wrapS = t.wrapT = tiled ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texCache.set(key, t);
  return t;
}
/** sRGB 0..255 triples for canvas painting. */
const hexS = h => { let s = String(h).replace('#', ''); if (s.length === 3) s = s.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) || 0); };
const mixS = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const mulS = (a, k) => a.map(v => v * k);
const cs = (a, al = 1) => `rgba(${a.map(v => Math.round(clamp(v, 0, 255))).join(',')},${al})`;

// Leaf space: X across the blade (-1..1), Y from the stalk end (0) to the tip (1).
const toPx = (w, h) => (X, Y) => [2 + (X * 0.5 + 0.5) * (w - 4), 2 + (1 - Y) * (h - 4)];
function tracePath(g, pts, P) { g.beginPath(); pts.forEach(([x, y], i) => { const [a, b] = P(x, y); if (i) g.lineTo(a, b); else g.moveTo(a, b); }); g.closePath(); }
/** Outline from a half-width profile hw(t) (0..1). waveL/waveR ruffle the two margins. */
function profileOutline(hw, n = 64, wave = null) {
  const R = [], L = [];
  for (let i = 0; i <= n; i++) { const t = i / n, x = hw(t); R.push([x * (1 + (wave ? wave(t, 1) : 0)), t]); L.push([-x * (1 + (wave ? wave(t, -1) : 0)), t]); }
  return [...R, ...L.reverse().slice(1, -1)];
}
/** Heart outline (a cardioid, its cusp the stalk sinus). Returns the outline, the stalk point's Y and a raw -> leaf-space map. */
function cordate({ tip = 0, notch = 0.03, tipPow = 24 } = {}) {
  const rFn = th => ((1 + Math.cos(th)) / 2 + notch) * (1 + tip * Math.pow(Math.max(0, Math.cos(th)), tipPow));
  const raw = [];
  for (let i = 0; i <= 120; i++) { const th = -Math.PI + (i / 120) * 2 * Math.PI, r = rFn(th); raw.push([Math.sin(th) * r, Math.cos(th) * r]); }
  const xm = Math.max(...raw.map(p => Math.abs(p[0]))), y0 = Math.min(...raw.map(p => p[1])), y1 = Math.max(...raw.map(p => p[1]));
  const N = (x, y) => [x / xm, (y - y0) / (y1 - y0)];
  return { pts: raw.map(p => N(p[0], p[1])), ya: -y0 / (y1 - y0), N, rFn };
}
/** Fills the blade, shades it lighter along the midrib and darker at the margins, mottles it, and leaves the clip on. */
function paintBlade(g, w, h, outline, { base, light, dark, seed = 1, mottle = 60 }) {
  const P = toPx(w, h), r = rnd(seed);
  g.clearRect(0, 0, w, h);
  g.save(); tracePath(g, outline, P); g.fillStyle = cs(base); g.fill(); g.clip();
  const gr = g.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0, cs(dark, 0.55)); gr.addColorStop(0.32, cs(base, 0)); gr.addColorStop(0.5, cs(light, 0.14)); gr.addColorStop(0.68, cs(base, 0)); gr.addColorStop(1, cs(dark, 0.55));
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  const gv = g.createLinearGradient(0, h, 0, 0); gv.addColorStop(0, cs(light, 0.12)); gv.addColorStop(0.5, cs(base, 0)); gv.addColorStop(1, cs(dark, 0.18));
  g.fillStyle = gv; g.fillRect(0, 0, w, h);
  for (let i = 0; i < mottle; i++) {
    const x = r() * w, y = r() * h, rad = (0.03 + r() * 0.12) * w;
    const gg = g.createRadialGradient(x, y, 0, x, y, rad), c = r() < 0.5 ? light : dark;
    gg.addColorStop(0, cs(c, 0.06 + r() * 0.08)); gg.addColorStop(1, cs(c, 0));
    g.fillStyle = gg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return { P, r };
}
function stroke(g, P, pts, width, color, alpha = 1) {
  g.strokeStyle = cs(color, alpha); g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); pts.forEach(([x, y], i) => { const [a, b] = P(x, y); if (i) g.lineTo(a, b); else g.moveTo(a, b); }); g.stroke();
}
/** Pinnate side veins leaving the midrib towards the tip. */
function sideVeins(g, P, hw, { pairs = 8, from = 0.08, to = 0.9, rise = 0.12, reach = 0.92, width = 1.2, color, alpha = 0.5, curve = 0.05 }) {
  for (let i = 0; i < pairs; i++) {
    const y = lerp(from, to, (i + 0.5) / pairs);
    for (const s of [-1, 1]) {
      const pts = [];
      for (let k = 0; k <= 6; k++) { const u = k / 6, yy = y + rise * u + curve * u * u; pts.push([s * hw(Math.min(1, yy)) * reach * u, Math.min(0.995, yy)]); }
      stroke(g, P, pts, width, color, alpha);
    }
  }
}
const pal = (hex, { lift = '#a8c47a', vein = '#cfd9a8', deep = 0.72 } = {}) => {
  const b = hexS(hex);
  return { base: b, light: mixS(b, hexS(lift), 0.35), dark: mulS(b, deep), vein: mixS(b, hexS(vein), 0.62) };
};

// The leaf textures. Each returns a CanvasTexture (or null in node) and is cached by key.
const LEAF = {
  /** Monstera deliciosa, mature: heart blade with deep pinnate splits and a row of holes beside the midrib. */
  monstera(hex, v = 0) {
    const young = v === 1;
    return canvasTex(`L-mon|${hex}|${v}`, young ? 256 : 512, young ? 256 : 512, (g, w, h) => {
      const C = cordate({ tip: 0.12, notch: 0.035 }), c = pal(hex, { vein: '#b9c98f', deep: 0.66 }), r = rnd(31 + v * 17);
      const { P } = paintBlade(g, w, h, C.pts, { ...c, seed: 5 + v });
      const ns = young ? 3 : 8, th0 = young ? 0.75 : 0.36, th1 = young ? 2.1 : 2.45, slope = 0.75;     // vein angle: inner end lower than the margin
      const at = (s, th, k = 1) => { const rr = C.rFn(th) * k; return [s * Math.sin(th) * rr, Math.cos(th) * rr]; };
      const inner = M => [0, M[1] - Math.abs(M[0]) * slope];
      const curve = (M, E, bow, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const u = i / n, dx = E[0] - M[0], dy = E[1] - M[1], L = Math.hypot(dx, dy); return [lerp(M[0], E[0], u) - (dy / L) * bow * Math.sin(Math.PI * u), lerp(M[1], E[1], u) + (dx / L) * bow * Math.sin(Math.PI * u)]; });
      // side veins (one per segment, between the splits) and the midrib
      for (const s of [-1, 1]) for (let i = 0; i < ns + 1; i++) {
        const M = at(s, lerp(th0, th1, (i + 0.0) / ns) - 0.5 * (th1 - th0) / ns, 0.96), E = inner(M);
        if (M[1] < -0.05) continue;
        stroke(g, P, curve(E, M, s * -0.03, 6).map(q => C.N(...q)), w * 0.007, c.vein, 0.45);
      }
      stroke(g, P, [C.N(0, -0.02), C.N(0, 0.5), C.N(0, 1.08)], w * 0.02, c.vein, 0.45);
      stroke(g, P, [C.N(0, -0.02), C.N(0, 0.5), C.N(0, 1.08)], w * 0.008, mixS(c.vein, [235, 240, 210], 0.3), 0.3);
      g.restore();
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
      for (const s of [-1, 1]) for (let i = 0; i < ns; i++) {                     // the splits run in from the margin between the veins
        const th = lerp(th0, th1, (i + 0.5 + (r() - 0.5) * 0.2) / ns), M = at(s, th, 1.06), I = inner(at(s, th)), d = young ? 0.3 + 0.25 * r() : 0.68 + 0.24 * r();
        const E = [lerp(M[0], I[0], d), lerp(M[1], I[1], d)], wm = young ? 0.018 : 0.026 + 0.018 * r(), wi = young ? 0.006 : 0.009;
        const mid = curve(M, E, s * -0.035, 10), side = (k) => mid.map((q, j) => { const u = j / 10, a = mid[Math.min(10, j + 1)], b = mid[Math.max(0, j - 1)], tx = a[0] - b[0], ty = a[1] - b[1], L = Math.hypot(tx, ty), ww = lerp(wm, wi, Math.pow(u, 0.7)); return [q[0] - (ty / L) * ww * k, q[1] + (tx / L) * ww * k]; });
        tracePath(g, [...side(1), ...side(-1).reverse()].map(q => C.N(...q)), P); g.fill();
        const [ex, ey] = P(...C.N(...E)); g.beginPath(); g.arc(ex, ey, wi * w * 0.5, 0, 7); g.fill();
      }
      if (!young) for (const s of [-1, 1]) for (let i = 0; i < ns - 1; i++) {      // windows near the midrib
        if (r() < 0.3) continue;
        const th = lerp(th0, th1, (i + 1) / ns), M = at(s, th), I = inner(M), f = 0.2 + 0.12 * r();
        const cx = lerp(I[0], M[0], f), cy = lerp(I[1], M[1], f), ang = Math.atan2(M[1] - I[1], M[0] - I[0]);
        const [px, py] = P(...C.N(cx, cy)), [qx, qy] = P(...C.N(cx + Math.cos(ang) * 0.05, cy + Math.sin(ang) * 0.05));
        g.beginPath(); g.ellipse(px, py, Math.hypot(qx - px, qy - py) * (0.6 + 0.5 * r()), w * 0.008, Math.atan2(qy - py, qx - px), 0, 7); g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    });
  },
  /** Ficus lyrata: violin blade, broad rounded tip, wavy margin, pale lime midrib and arching veins. */
  fiddle(hex) {
    return canvasTex(`L-fid|${hex}`, 256, 384, (g, w, h) => {
      const hw = t => clamp(0.1 + 0.9 * Math.pow(Math.sin(Math.PI * Math.pow(t, 1.45)), 0.62) * (1 - 0.1 * Math.exp(-Math.pow((t - 0.4) / 0.09, 2))), 0, 1) * (t > 0.985 ? 0.7 : 1);
      const out = profileOutline(hw, 72, (t, s) => 0.035 * Math.sin(t * Math.PI * 9 + (s > 0 ? 0 : 1.9)) * Math.min(1, t * 3));
      const c = pal(hex, { vein: '#b8cc7a', lift: '#8fae5a' });
      const { P } = paintBlade(g, w, h, out, { ...c, seed: 11 });
      sideVeins(g, P, hw, { pairs: 8, from: 0.08, to: 0.86, rise: 0.12, reach: 0.9, width: w * 0.008, color: c.vein, alpha: 0.6, curve: 0.04 });
      stroke(g, P, [[0, 0], [0, 0.5], [0, 0.97]], w * 0.03, c.vein, 0.85);
      g.restore();
    });
  },
  /** Ficus benghalensis 'Audrey': oval blade with a blunt tip, matte, cream midrib and pale side veins. */
  audrey(hex) {
    return canvasTex(`L-aud|${hex}`, 128, 256, (g, w, h) => {
      const hw = t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.92)), 0.62);
      const c = pal(hex, { vein: '#e3e4cc', lift: '#93a87e' });
      const { P } = paintBlade(g, w, h, profileOutline(hw, 48), { ...c, seed: 17, mottle: 30 });
      sideVeins(g, P, hw, { pairs: 7, from: 0.1, to: 0.86, rise: 0.1, reach: 0.88, width: w * 0.014, color: c.vein, alpha: 0.55, curve: 0.04 });
      stroke(g, P, [[0, 0], [0, 0.98]], w * 0.03, hexS('#cfd1b6'), 0.6);
      g.restore();
    });
  },
  /** Narrow ficus (elastica trained as a tree): long elliptic blade with a short point, pale midrib. */
  elliptic(hex) {
    return canvasTex(`L-ell|${hex}`, 128, 256, (g, w, h) => {
      const hw = t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.85)), 0.75) * (t > 0.86 ? Math.pow((1 - t) / 0.14, 0.35) : 1);
      const c = pal(hex, { vein: '#c4ccb0', lift: '#7f9a6c' });
      const { P } = paintBlade(g, w, h, profileOutline(hw, 48), { ...c, seed: 23, mottle: 30 });
      sideVeins(g, P, hw, { pairs: 10, from: 0.08, to: 0.86, rise: 0.06, reach: 0.9, width: w * 0.008, color: c.vein, alpha: 0.3, curve: 0.02 });
      stroke(g, P, [[0, 0], [0, 0.99]], w * 0.026, mixS(c.base, hexS('#a9b294'), 0.55), 0.5);
      g.restore();
    });
  },
  /** Strelitzia: oblong paddle, dense parallel side veins, torn along the veins (v = 1 is a well-torn old leaf). */
  paddle(hex, v = 0) {
    return canvasTex(`L-pad|${hex}|${v}`, 256, 512, (g, w, h) => {
      const hw = t => (t < 0.14 ? Math.pow(Math.sin((t / 0.14) * Math.PI / 2), 0.55) : t > 0.8 ? Math.pow(Math.cos(((t - 0.8) / 0.2) * Math.PI / 2), 0.5) : 1) * (0.94 + 0.06 * Math.sin(t * Math.PI));
      const c = pal(hex, { vein: '#c5d2a8', lift: '#8aa577' }), r = rnd(41 + v * 13);
      const { P } = paintBlade(g, w, h, profileOutline(hw, 64), { ...c, seed: 3 + v });
      for (let i = 0; i < 46; i++) {                                              // fine parallel veins
        const y = lerp(0.04, 0.92, i / 45);
        for (const s of [-1, 1]) stroke(g, P, [[0, y], [s * hw(Math.min(1, y + 0.16)) * 0.98, Math.min(0.99, y + 0.16)]], 1, i % 3 ? c.dark : c.vein, i % 3 ? 0.18 : 0.22);
      }
      stroke(g, P, [[0, 0], [0, 0.99]], w * 0.03, c.vein, 0.85);
      g.restore();
      g.globalCompositeOperation = 'destination-out'; g.strokeStyle = '#000'; g.lineCap = 'round';
      const tears = v === 1 ? 7 : 2;
      for (let i = 0; i < tears; i++) {
        const s = r() < 0.5 ? -1 : 1, y = lerp(0.25, 0.85, r()), d = lerp(0.35, 0.95, r()), yy = Math.min(0.99, y + 0.16);
        const a = [s * hw(yy) * 1.05, yy + 0.008], b = [s * hw(yy) * (1 - d), yy - 0.16 * d];
        g.lineWidth = 1.5 + 2.5 * r(); g.beginPath(); g.moveTo(...P(...a)); g.lineTo(...P(...b)); g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    });
  },
  /** Golden pothos: heart blade with a short point, glossy green streaked with cream-yellow (v picks a pattern). */
  heart(hex, v = 0) {
    return canvasTex(`L-hrt|${hex}|${v}`, 128, 160, (g, w, h) => {
      const C = cordate({ tip: 0.22, notch: 0.06, tipPow: 18 }), c = pal(hex, { vein: '#b8c98a', lift: '#7fae55' }), r = rnd(61 + v * 7);
      const { P } = paintBlade(g, w, h, C.pts, { ...c, seed: 7 + v, mottle: 24 });
      const yel = hexS('#d2c87e'), n = v === 2 ? 3 : 5 + v * 4;
      for (let i = 0; i < n; i++) {                                               // variegation streaks along the veins
        const s = r() < 0.5 ? -1 : 1, y0 = 0.1 + r() * 0.75, x1 = s * (0.3 + r() * 0.7), y1 = y0 + 0.12 + r() * 0.2;
        stroke(g, P, [C.N(s * 0.02, y0 - 0.15), C.N(x1 * 0.35, lerp(y0, y1, 0.55) - 0.15), C.N(x1 * 0.62, y1 - 0.15)], 0.8 + r() * 2.2, mixS(yel, c.base, 0.2 + r() * 0.3), 0.3 + r() * 0.4);
      }
      for (let i = 0; i < v; i++) {                                               // a marbled patch or two
        const [px, py] = P(...C.N((r() - 0.5) * 0.9, 0.05 + r() * 0.6)), rad = w * (0.05 + r() * 0.1);
        const gg = g.createRadialGradient(px, py, 0, px, py, rad); gg.addColorStop(0, cs(yel, 0.28)); gg.addColorStop(1, cs(yel, 0)); g.fillStyle = gg; g.fillRect(px - rad, py - rad, rad * 2, rad * 2);
      }
      stroke(g, P, [C.N(0, 0), C.N(0, 0.5), C.N(0, 1)], w * 0.025, c.vein, 0.6);
      g.restore();
    });
  },
  /** Peace lily: glossy lanceolate blade, sunken pale midrib, many fine side veins. */
  lance(hex) {
    return canvasTex(`L-lan|${hex}`, 128, 384, (g, w, h) => {
      const hw = t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.6) * (t > 0.88 ? Math.pow((1 - t) / 0.12, 0.35) : 1);
      const c = pal(hex, { vein: '#8fae7a', lift: '#5e8a55', deep: 0.6 });
      const { P } = paintBlade(g, w, h, profileOutline(hw, 64), { ...c, seed: 29, mottle: 30 });
      sideVeins(g, P, hw, { pairs: 18, from: 0.05, to: 0.9, rise: 0.1, reach: 0.95, width: 1, color: c.dark, alpha: 0.45, curve: 0.03 });
      stroke(g, P, [[0, 0], [0, 0.99]], w * 0.05, c.dark, 0.5);
      stroke(g, P, [[0, 0], [0, 0.99]], w * 0.022, c.vein, 0.8);
      g.restore();
    });
  },
};
/** Textured, alpha-cut leaf material with per-leaf vertex tints. */
function texLeafMat(kind, hex, rough = 0.5, v = 0) {
  const key = `tl|${kind}|${hex}|${rough}|${v}`;
  if (!matCache.has(key)) {
    const map = LEAF[kind](hex, v);
    matCache.set(key, new THREE.MeshStandardMaterial({ color: map ? '#ffffff' : hex, map, alphaTest: map ? 0.5 : 0, side: THREE.DoubleSide, vertexColors: true, roughness: rough }));
  }
  return matCache.get(key);
}

// Planter surfaces. Each tile is one UV unit; the lathe meshes carry UVs in tiles so the pattern keeps its real scale.
const TILE = { weave: [0.09, 0.045], chevron: [0.19, 0.19], emboss: [0.14, 0.14], speck: [0.12, 0.12], braid: [0.035, 1] };
function weaveTex(hex, bump) {
  return canvasTex(`T-weave|${hex}|${bump}`, 256, 128, (g, w, h) => {
    const r = rnd(97), base = hexS(hex), rows = 6, seg = 3, rh = h / rows, sw = w / seg;
    g.fillStyle = bump ? '#303030' : cs(mulS(base, 0.58)); g.fillRect(0, 0, w, h);
    for (let j = 0; j < rows; j++) for (let i = -1; i < seg; i++) {
      const x = i * sw + (j % 2) * sw * 0.5 + 2, y = j * rh + 1, ww = sw - 4, hh = rh - 2, k = 0.85 + 0.25 * r();
      const gr = g.createLinearGradient(0, y, 0, y + hh), c = bump ? [200, 200, 200] : mulS(base, k);
      gr.addColorStop(0, cs(mulS(c, 0.72))); gr.addColorStop(0.45, cs(mixS(c, [255, 245, 225], bump ? 0 : 0.1))); gr.addColorStop(1, cs(mulS(c, 0.66)));
      g.fillStyle = gr; g.beginPath(); g.roundRect(x, y, ww, hh, hh / 2); g.fill();
      if (!bump) for (let f = 0; f < 3; f++) { g.strokeStyle = cs(mulS(c, 0.75), 0.35); g.lineWidth = 0.7; const fy = y + hh * (0.3 + 0.2 * f); g.beginPath(); g.moveTo(x + 4, fy); g.lineTo(x + ww - 4, fy + (r() - 0.5)); g.stroke(); }
    }
    for (let i = 0; i < seg * 2; i++) {                                           // stakes peeking between the strands
      const x = (i + 0.5) * sw * 0.5 - 2;
      g.fillStyle = bump ? 'rgba(90,90,90,0.9)' : cs(mulS(base, 0.75), 0.9);
      for (let j = 0; j < rows; j++) if ((i + j) % 2) g.fillRect(x, j * rh, 4, rh);
    }
  }, { color: !bump, tiled: true });
}
function chevronTex(hex, bump) {
  return canvasTex(`T-chev|${hex}|${bump}`, 256, 256, (g, w, h) => {
    const r = rnd(83), base = hexS(hex), cols = 4, cw = w / cols, step = 32;
    g.fillStyle = bump ? '#181818' : cs(mulS(base, 0.35)); g.fillRect(0, 0, w, h);
    for (let c = 0; c < cols; c++) for (let y = -step; y < h + step; y += step / 2) {
      const flip = (c % 2) ? 1 : -1, x0 = c * cw, k = 0.78 + 0.4 * r(), col = bump ? [210, 210, 210] : mulS(base, k);
      const half = (y / (step / 2)) % 2 ? 0 : 1;                                 // alternate left / right strands, interlocking
      const a = half ? [x0 + 3, y] : [x0 + cw / 2, y + flip * step * 0.45], b = half ? [x0 + cw / 2, y + flip * step * 0.45] : [x0 + cw - 3, y];
      g.lineCap = 'round';
      g.strokeStyle = cs(mulS(col, 0.55)); g.lineWidth = step * 0.5; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
      g.strokeStyle = cs(col); g.lineWidth = step * 0.36; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
      g.strokeStyle = cs(mixS(col, [255, 240, 215], bump ? 0.3 : 0.18)); g.lineWidth = step * 0.12; g.beginPath(); g.moveTo(a[0], a[1] - 3); g.lineTo(b[0], b[1] - 3); g.stroke();
      if (!bump) for (let f = 0; f < 2; f++) { g.strokeStyle = cs(mulS(col, 0.7), 0.4); g.lineWidth = 0.8; g.beginPath(); g.moveTo(a[0], a[1] + (f - 0.5) * 6); g.lineTo(b[0], b[1] + (f - 0.5) * 6); g.stroke(); }
    }
  }, { color: !bump, tiled: true });
}
function braidTex(hex) {
  return canvasTex(`T-braid|${hex}`, 64, 64, (g, w, h) => {
    const base = hexS(hex); g.fillStyle = cs(mulS(base, 0.4)); g.fillRect(0, 0, w, h);
    g.lineCap = 'round';
    for (const [x0, k] of [[-16, 0.95], [16, 1.08], [48, 0.9]]) {
      g.strokeStyle = cs(mulS(base, k * 0.7)); g.lineWidth = 22; g.beginPath(); g.moveTo(x0, h + 6); g.lineTo(x0 + 32, -6); g.stroke();
      g.strokeStyle = cs(mulS(base, k * 1.05)); g.lineWidth = 12; g.beginPath(); g.moveTo(x0 + 2, h + 6); g.lineTo(x0 + 34, -6); g.stroke();
    }
  }, { tiled: true });
}
function embossTex(hex, bump) {
  return canvasTex(`T-emb|${hex}|${bump}`, 256, 256, (g, w, h) => {
    const r = rnd(57), base = hexS(hex);
    g.fillStyle = bump ? '#606060' : cs(base); g.fillRect(0, 0, w, h);
    const sprig = (x, y, ang, len, dx, dy) => {                                   // a curving stem with paired leaves, drawn raised
      const pts = []; for (let k = 0; k <= 8; k++) { const u = k / 8, a = ang + Math.sin(u * 3) * 0.5; pts.push([x + Math.cos(a) * len * u, y + Math.sin(a) * len * u]); }
      const ink = (c, off, lw) => { g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px + off, py + off) : g.moveTo(px + off, py + off))); g.stroke(); };
      const leafAt = (px, py, a, sz, c, off) => { g.fillStyle = c; g.beginPath(); g.ellipse(px + off + Math.cos(a) * sz, py + off + Math.sin(a) * sz, sz, sz * 0.38, a, 0, 7); g.fill(); };
      const pass = (c, off) => { ink(c, off, 2.4); pts.forEach(([px, py], i) => { if (i % 2 || i === 0) return; const a = ang + Math.sin((i / 8) * 3) * 0.5; for (const s of [-1, 1]) leafAt(px, py, a + s * 0.9, 9 + r() * 3, c, off); }); };
      if (bump) { pass('rgba(30,30,30,0.9)', 2); pass('rgba(225,225,225,1)', 0); }
      else { pass(cs(mulS(base, 0.8), 0.55), 2); pass(cs(mixS(base, [255, 255, 255], 0.25)), 0); }
    };
    for (let i = 0; i < 9; i++) { const x = (i % 3) * w / 3 + r() * 30, y = Math.floor(i / 3) * h / 3 + r() * 30; for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) sprig(x + ox, y + oy, -1.2 + r() * 2.4, 70 + r() * 30); }
  }, { color: !bump, tiled: true });
}
function speckTex(hex, kind) {
  return canvasTex(`T-speck|${hex}|${kind}`, 128, 128, (g, w, h) => {
    const r = rnd(kind === 'terracotta' ? 71 : 73), base = hexS(hex);
    g.fillStyle = cs(base); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { const x = r() * w, y = r() * h, rad = 6 + r() * 26, c = r() < 0.5 ? mulS(base, 0.86) : mixS(base, [255, 250, 240], 0.2); const gg = g.createRadialGradient(x, y, 0, x, y, rad); gg.addColorStop(0, cs(c, 0.35)); gg.addColorStop(1, cs(c, 0)); g.fillStyle = gg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    for (let i = 0; i < (kind === 'concrete' ? 900 : 250); i++) { g.fillStyle = cs(r() < 0.5 ? mulS(base, 0.6) : mixS(base, [255, 255, 255], 0.5), 0.5); g.fillRect(r() * w, r() * h, 1, 1); }
  }, { tiled: true });
}
const surfCache = new Map();
/** Planter surface materials (node: flat colour). */
function surfaceMat(kind, hex) {
  const key = `${kind}|${hex}`;
  if (surfCache.has(key)) return surfCache.get(key);
  let m;
  if (kind === 'wicker') m = new THREE.MeshStandardMaterial({ color: HAS_DOM ? '#ffffff' : hex, map: weaveTex(hex, false), bumpMap: weaveTex(hex, true), bumpScale: 2.2, roughness: 0.92 });
  else if (kind === 'chevron') m = new THREE.MeshStandardMaterial({ color: HAS_DOM ? '#ffffff' : hex, map: chevronTex(hex, false), bumpMap: chevronTex(hex, true), bumpScale: 3.5, roughness: 0.95 });
  else if (kind === 'braid') m = new THREE.MeshStandardMaterial({ color: HAS_DOM ? '#ffffff' : hex, map: braidTex(hex), roughness: 0.95 });
  else if (kind === 'embossed') m = new THREE.MeshStandardMaterial({ color: HAS_DOM ? '#ffffff' : hex, map: embossTex(hex, false), bumpMap: embossTex(hex, true), bumpScale: 4, roughness: 0.62 });
  else if (kind === 'terracotta' || kind === 'concrete') m = new THREE.MeshStandardMaterial({ color: HAS_DOM ? '#ffffff' : hex, map: speckTex(hex, kind), roughness: 0.95 });
  else if (kind === 'matte') m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72 });
  else if (kind === 'plastic') m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.45 });
  else m = ceramic(hex);
  surfCache.set(key, m);
  return m;
}
/** Lathe with UVs in tiles: u around (a whole number of tiles), v along the profile's length. */
function latheT(mat, profile, seg = 32, tile = null) {
  const pts = profile.map(p => new THREE.Vector2(Math.max(1e-5, p[0]), p[1]));
  const geo = new THREE.LatheGeometry(pts, seg);
  if (tile) {
    const uv = geo.attributes.uv, n = pts.length, cum = [0];
    for (let j = 1; j < n; j++) cum.push(cum[j - 1] + pts[j].distanceTo(pts[j - 1]));
    const Rm = Math.max(...profile.map(p => p[0])), tu = Math.max(1, Math.round((2 * Math.PI * Rm) / tile[0]));
    for (let i = 0; i <= seg; i++) for (let j = 0; j < n; j++) uv.setXY(i * n + j, (i / seg) * tu, cum[j] / tile[1]);
  }
  return new THREE.Mesh(geo, mat);
}

// ---------------------------------------------------------------- planters

const KINDS = ['basket', 'ceramic', 'none', 'wicker', 'chevron', 'ribbed', 'embossed', 'shoulder', 'terracotta', 'concrete'];
const NATURAL = { basket: '#b8925c', ceramic: '#f1efe9', none: '#30241b', glass: '#4a4f55', wicker: '#b48a5a', chevron: '#6b5440', ribbed: '#a9bab2', embossed: '#e6e1d8', shoulder: '#e8e8e6', terracotta: '#be8961', concrete: '#8a9194' };
const isHex = v => typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v);
/** opts.planter is either a kind or (from the colour picker) a hex colour; planterStyle / planterColor are unambiguous. */
function planterOpts(o, def, kinds = KINDS) {
  let kind = def.kind, color = null;
  if (kinds.includes(o.planter)) kind = o.planter; else if (isHex(o.planter)) color = o.planter;
  if (kinds.includes(o.planterStyle)) kind = o.planterStyle;
  if (isHex(o.planterColor)) color = o.planterColor;
  if (!color || (kind !== def.kind && color.toLowerCase() === def.color.toLowerCase())) color = kind === def.kind ? def.color : NATURAL[kind];
  return { kind, color };
}
const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);
/** Adds the planter to g and returns where the soil sits: { soilY, soilR, R, H }.
 *  opts.potW / opts.potH (metres) fix the planter's real diameter and height; otherwise the species picks them from the size.
 *  opts.taper = base / rim radius, opts.nursery = a black grower's pot rim showing inside a basket. */
function pot(g, o, R, H) {
  R = o.potW ? clamp(num(o.potW, 0) / 2, 0.01, 0.6) : R;
  H = o.potH ? clamp(num(o.potH, 0), 0.01, 1.2) : H;
  let soilY, soilR;
  const nursery = (rin, top) => {                                                // black plastic grower's pot rim just inside
    g.add(latheMesh(M('#161616', { rough: 0.5 }), [[rin, top - 0.05], [rin, top - 0.004], [rin - 0.003, top], [rin - 0.006, top - 0.003], [rin - 0.006, top - 0.05]], 28));
    return rin - 0.006;
  };
  if (o.kind === 'basket') {
    // Seagrass belly basket: coiled ribs swelling to a belly, rolled rim, two rope handles, grower's pot inside.
    const coils = clamp(Math.round(H / 0.027), 5, 15), amp = clamp((H / coils) * 0.17, 0.0015, 0.006);
    const rad = t => R * (0.72 + 0.28 * Math.sin(Math.PI * (0.05 + 0.8 * t))) - amp;
    const prof = [[0, 0], [rad(0) * 0.9, 0]];
    for (let k = 0; k <= 2 * coils; k++) { const t = k / (2 * coils); prof.push([rad(t) + (k % 2 ? amp : -amp * 0.5), 0.004 + t * (H - 0.012)]); }
    const rt = rad(1), wall = clamp(R * 0.07, 0.006, 0.016);
    soilY = H - Math.max(0.03, H * 0.1); soilR = rt - wall - 0.006;
    prof.push([rt + amp, H - 0.005], [rt - wall * 0.2, H], [rt - wall * 0.8, H - 0.003], [rt - wall, H - 0.02], [rt - wall, soilY - 0.02]);
    g.add(latheMesh(wicker(o.color), prof, 28));
    for (const sx of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.TorusGeometry(R * 0.2, clamp(R * 0.04, 0.003, 0.009), 6, 12, Math.PI), wicker(o.color));
      h.rotation.y = Math.PI / 2; h.position.set(sx * (rt - wall * 0.4), H - 0.006, 0); g.add(h);
    }
    const rin = rt - wall - 0.003;
    g.add(latheMesh(M('#1b1b1c', { rough: 0.6 }), [[rin, soilY - 0.02], [rin, H - 0.012], [rin - 0.004, H - 0.009], [rin - 0.006, H - 0.014], [rin - 0.006, soilY - 0.02]], 28));
  } else if (o.kind === 'ceramic') {
    // Glazed cylinder, slightly tapered, soft lip, shadow-gap foot.
    const rb = R * num(o.taper, 0.86), lip = clamp(R * 0.07, 0.003, 0.014), foot = clamp(H * 0.035, 0.003, 0.012);
    soilY = H - Math.max(0.02, H * 0.09); soilR = R - lip - 0.001;
    g.add(latheMesh(ceramic(o.color), [[0, 0], [rb * 0.9, 0], [rb * 0.92, foot], [rb, foot * 1.6], [R - lip * 0.15, H - lip * 0.9], [R, H - lip * 0.45], [R - lip * 0.25, H], [R - lip * 0.75, H - lip * 0.1], [R - lip, H - lip * 0.8], [R - lip, soilY - 0.015]], 36));
  } else if (o.kind === 'wicker') {
    // Round woven tub: tight horizontal weave, straight or gently tapered sides, rolled rim, no handles.
    const rb = R * num(o.taper, 0.92), rr = clamp(R * 0.05, 0.005, 0.014), wall = rr * 1.3;
    const prof = [[0, 0], [rb - rr, 0], [rb - rr * 0.2, rr * 0.4], [rb, rr * 1.2]];
    for (let k = 1; k <= 6; k++) { const t = k / 6; prof.push([lerp(rb, R - rr * 0.2, Math.pow(t, 1.15)), lerp(rr * 1.2, H - rr * 1.6, t)]); }
    for (let k = 0; k <= 6; k++) { const a = -Math.PI / 2 + (k / 6) * Math.PI * 1.15; prof.push([R - rr * 0.9 + Math.cos(a) * rr, H - rr + Math.sin(a) * rr]); }
    soilY = H - Math.max(0.03, H * 0.09); soilR = R - wall - 0.008;
    prof.push([R - wall - 0.002, H - rr * 2.2], [R - wall - 0.002, soilY - 0.02]);
    g.add(latheT(surfaceMat('wicker', o.color), prof, 40, TILE.weave));
    if (o.nursery) soilR = nursery(R - wall - 0.004, H - 0.012) - 0.002;
  } else if (o.kind === 'chevron') {
    // Tall water-hyacinth basket: chunky chevron weave, gently bellied, braided rope rim, grower's pot inside.
    const rad = t => R * (0.86 + 0.14 * Math.sin(Math.PI * (0.1 + 0.85 * t)));
    const rope = clamp(R * 0.075, 0.007, 0.02), wall = clamp(R * 0.06, 0.008, 0.016), top = H - rope * 1.6;
    const prof = [[0, 0], [rad(0) * 0.92, 0], [rad(0), 0.012]];
    for (let k = 1; k <= 10; k++) { const t = k / 10; prof.push([rad(t), lerp(0.012, top, t)]); }
    prof.push([rad(1) - wall, top], [rad(1) - wall, top - 0.06]);
    g.add(latheT(surfaceMat('chevron', o.color), prof, 40, TILE.chevron));
    const ring = new THREE.TorusGeometry(rad(1) - wall * 0.45, rope, 8, 48), uv = ring.attributes.uv, tu = Math.round((2 * Math.PI * rad(1)) / TILE.braid[0]);
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * tu);
    const rim = new THREE.Mesh(ring, surfaceMat('braid', o.color)); rim.rotation.x = Math.PI / 2; rim.position.y = top + rope * 0.6; g.add(rim);
    soilY = top - 0.035; soilR = rad(1) - wall - 0.008;
    if (o.nursery !== false) soilR = nursery(rad(1) - wall - 0.004, top - 0.022) - 0.002;
  } else if (o.kind === 'ribbed') {
    // Glazed cylinder wrapped in raised horizontal ribs, rounded foot, plain rolled lip.
    const n = clamp(Math.round(num(o.ribs, 11)), 4, 18), rb = R * 0.94, foot = clamp(H * 0.07, 0.008, 0.03), lip = clamp(R * 0.06, 0.006, 0.014), amp = clamp(R * 0.035, 0.003, 0.009);
    const prof = [[0, 0.004], [rb * 0.82, 0], [rb * 0.93, foot * 0.35], [rb - amp * 0.3, foot]];
    const y0 = foot, y1 = H - lip * 2.2;
    for (let k = 0; k <= n * 3; k++) { const t = k / (n * 3), ph = (k % 3) / 3; prof.push([rb + (ph ? amp * 0.5 : -amp * 0.5), lerp(y0, y1, t)]); }
    prof.push([R - lip * 0.2, H - lip * 1.4], [R, H - lip * 0.6], [R - lip * 0.5, H], [R - lip * 1.1, H - lip * 0.4], [R - lip * 1.2, H - lip * 2]);
    soilY = H - Math.max(0.025, H * 0.08); soilR = R - lip * 1.2 - 0.002;
    prof.push([soilR + 0.002, soilY - 0.015]);
    g.add(latheMesh(ceramic(o.color), prof, 24));
  } else if (o.kind === 'embossed') {
    // White barrel, a little wider at the rim, all-over raised leaf-and-vine relief, flat rim.
    const rb = R * 0.84, rim = clamp(R * 0.06, 0.006, 0.016);
    const prof = [[0, 0], [rb * 0.92, 0], [rb, 0.012]];
    for (let k = 1; k <= 8; k++) { const t = k / 8; prof.push([lerp(rb, R, t) + R * 0.06 * Math.sin(Math.PI * t * 0.9), lerp(0.012, H - 0.004, t)]); }
    prof.push([R - rim, H], [R - rim, H - 0.05]);
    soilY = H - Math.max(0.03, H * 0.09); soilR = R - rim - 0.002;
    g.add(latheT(surfaceMat('embossed', o.color), prof, 40, TILE.emboss));
  } else if (o.kind === 'shoulder') {
    // Matte ceramic, tapered, softly rounded shoulder, flat rim.
    const rb = R * 0.76, rim = clamp(R * 0.06, 0.006, 0.014);
    const prof = [[0, 0], [rb * 0.94, 0], [rb, 0.01]];
    for (let k = 1; k <= 7; k++) { const t = k / 7; prof.push([lerp(rb, R, Math.sin(t * Math.PI / 2)), lerp(0.01, H * 0.8, t)]); }
    for (let k = 1; k <= 4; k++) { const a = (k / 4) * Math.PI / 2; prof.push([R - (R * 0.07) * (1 - Math.cos(a)), H * 0.8 + H * 0.2 * Math.sin(a)]); }
    prof.push([R * 0.93 - rim, H], [R * 0.93 - rim, H - 0.04]);
    soilY = H - Math.max(0.03, H * 0.08); soilR = R * 0.93 - rim - 0.002;
    g.add(latheMesh(surfaceMat('matte', o.color), prof, 36));
  } else if (o.kind === 'terracotta') {
    // Clay flower pot: tapered body, thick rim band, matching saucer.
    const sH = clamp(H * 0.1, 0.004, 0.03), rb = R * 0.72, band = H * 0.22, rr = R * 0.92;
    g.add(latheT(surfaceMat('terracotta', o.color), [[0, 0], [R * 0.98, 0], [R * 1.04, sH], [R * 0.99, sH], [R * 0.9, sH * 0.4], [0, sH * 0.4]], 32, TILE.speck));
    soilY = H - Math.max(0.006, H * 0.1); soilR = rr * 0.9;
    g.add(latheT(surfaceMat('terracotta', o.color), [[0, sH], [rb, sH], [lerp(rb, rr, 0.75) * 0.97, H - band], [R, H - band], [R, H], [rr * 0.92, H], [rr * 0.9, soilY - 0.005]], 32, TILE.speck));
  } else if (o.kind === 'concrete') {
    const rb = R * num(o.taper, 0.84), lip = clamp(R * 0.08, 0.002, 0.01);
    soilY = H - Math.max(0.006, H * 0.1); soilR = R - lip - 0.001;
    g.add(latheT(surfaceMat('concrete', o.color), [[0, 0], [rb * 0.95, 0], [rb, 0.003], [R, H], [R - lip, H], [R - lip, soilY - 0.005]], 32, TILE.speck));
  } else {
    // No planter: just the root ball, so the plant can stand in a built-in bed or another vessel.
    soilR = R * 0.62; soilY = clamp(H * 0.08, 0.008, 0.03);
    g.add(latheMesh(soilMat(), [[soilR * 1.05, 0], [soilR, soilY * 0.6], [soilR * 0.8, soilY * 0.95]], 20));
  }
  const dome = Math.min(0.012, soilR * 0.08);
  g.add(latheMesh(soilMat(), [[soilR, soilY - dome * 0.6], [soilR * 0.92, soilY], [soilR * 0.5, soilY + dome * 0.7], [0, soilY + dome]], 20));
  return { soilY, soilR, R, H };
}

/** Regrows the plant with a corrected envelope until its real bounding box matches the requested size. */
function fitPlant(size, make) {
  let E = { w: size.w, d: size.d, h: size.h }, g = null;
  const box = new THREE.Box3(), s = V3();
  for (let i = 0; i < 5; i++) {
    g = make(E);
    box.setFromObject(g).getSize(s);
    const ex = size.w / s.x, ey = size.h / s.y, ez = size.d / s.z;
    if (i === 4 || Math.max(Math.abs(ex - 1), Math.abs(ey - 1), Math.abs(ez - 1)) < 0.01) break;
    g.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
    E = { w: clamp(E.w * ex, size.w * 0.3, size.w * 3), d: clamp(E.d * ez, size.d * 0.3, size.d * 3), h: clamp(E.h * ey, size.h * 0.3, size.h * 3) };
  }
  return g;
}
const leafTint = (r, lo = 0.8, hi = 1.12) => { const k = lerp(lo, hi, r()); return [k, k, k]; };

// ---------------------------------------------------------------- fiddle-leaf fig

/** Ficus lyrata, standard form: bare trunk, a few ascending limbs, big violin-shaped leaves spiralling up each limb. */
function growFiddle(S, E, o, g) {
  const r = rnd(1009 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, wmin = Math.min(S.w, S.d);
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.23, 0.04, 0.3), clamp(E.h * 0.18, 0.05, 0.5));
  const L = clamp(num(o.leafL, 0.33 * Math.sqrt(wmin / 0.9)), 0.06, 0.44);     // mature leaf length
  const K = [0.64, 0.82, 1];
  const tmpl = K.map(k => leafTemplate(L * k, L * k * 0.66, { bend: 0.2, fold: 0.12, wave: 0.02, segL: 5, segW: 2 }));
  const bark = new Batch(), stalks = new Batch(), leaves = new Batch();
  const tr = clamp(0.0115 * S.h, 0.004, 0.035), sway = S.h * 0.022;
  const base = V3(0, P.soilY - 0.015, 0), forkY = o.fork ? clamp(H * num(o.fork, 0.5), P.soilY + 0.05, H * 0.85) : P.soilY + (H - P.soilY) * 0.5;
  const fork = V3((r() - 0.5) * sway * 2, forkY, (r() - 0.5) * sway * 2);
  const trunk = smooth([base, V3((r() - 0.5) * sway * 2.4, lerp(base.y, forkY, 0.36), (r() - 0.5) * sway * 2.4), V3(fork.x + (r() - 0.5) * sway, lerp(base.y, forkY, 0.74), fork.z + (r() - 0.5) * sway), fork], 12);
  bark.add(tubeGeo(trunk, 0, 0, 8, t => tr * (1 + 0.5 * Math.pow(1 - t, 8)) * lerp(1, 0.8, t)));
  const leafy = (pts, s0) => {
    const path = pathAt(pts), n = Math.max(3, Math.round((path.total * (1 - s0) * num(o.density, 1)) / (L * 0.085)));
    for (let j = 0; j < n; j++) {
      const u = (j + 0.5) / n, age = 1 - u, { p, t } = path.at(lerp(s0, 1, u));
      const [N, B] = perpFrame(t), psi = j * GOLDEN + r() * 0.6;
      const R = N.multiplyScalar(Math.cos(psi)).addScaledVector(B, Math.sin(psi));
      const alpha = lerp(0.4, 1.3, Math.pow(age, 0.8)) + (r() - 0.5) * 0.3;     // young leaves stand up, old ones splay
      const D = t.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(R, Math.sin(alpha));
      D.y -= age * 0.32; D.normalize();
      const f = (age < 0.16 ? lerp(0.52, 1, age / 0.16) : lerp(1, 0.86, (age - 0.16) / 0.84)) * (0.9 + 0.2 * r());
      const k = nearest(K, f), pb = p.clone().addScaledVector(D, L * 0.11 * f);
      stalks.add(tubeGeo([p, pb], L * 0.012, L * 0.009, 4));
      const out = V3(D.x, 0, D.z); if (out.lengthSq() > 1e-6) out.normalize();
      const bright = lerp(0.76, 1.1, r()), tint = age < 0.14 ? [bright * 1.16, bright * 1.2, bright * 0.86] : [bright, bright, bright];
      leaves.add(tmpl[k], leafMatrix(pb, D, UP.clone().addScaledVector(out, -0.55), f / K[k], (r() - 0.5) * 0.5), tint);
    }
  };
  const nb = S.h < 1.25 ? 2 : S.h < 2.5 ? 3 : 4, phi0 = r() * Math.PI * 2;
  for (let b = 0; b < nb; b++) {
    const phi = phi0 + (b * Math.PI * 2) / nb + (r() - 0.5) * 0.6, reach = 0.36 + 0.14 * r();
    const end = V3(Math.cos(phi) * rx * reach, H - L * (0.52 + 0.28 * r()), Math.sin(phi) * rz * reach);
    const limb = bezier2(fork, V3(lerp(fork.x, end.x, 0.9), lerp(fork.y, end.y, 0.28), lerp(fork.z, end.z, 0.9)), end, 10);
    bark.add(tubeGeo(limb, tr * 0.64, tr * 0.3, 6));
    leafy(limb, 0.26);
    if (S.h >= 1.4) {                                                           // each limb forks once more on taller trees
      const phi2 = phi + (b % 2 ? 1 : -1) * (0.85 + 0.5 * r()), from = limb[4];
      const end2 = V3(Math.cos(phi2) * rx * (0.36 + 0.12 * r()), end.y - L * (0.25 + 0.55 * r()), Math.sin(phi2) * rz * (0.36 + 0.12 * r()));
      const twig = bezier2(from, V3(lerp(from.x, end2.x, 0.85), lerp(from.y, end2.y, 0.3), lerp(from.z, end2.z, 0.85)), end2, 8);
      bark.add(tubeGeo(twig, tr * 0.42, tr * 0.24, 5));
      leafy(twig, 0.18);
    }
  }
  addBatch(g, bark, barkMat('#6b5a4a')); addBatch(g, stalks, M('#5d6b3c', { rough: 0.7 })); addBatch(g, leaves, texLeafMat('fiddle', o.leaf, 0.4));
}

// ---------------------------------------------------------------- bird of paradise

/** Strelitzia: stiff, near-vertical stalks fanning from the base, each ending in a long cupped paddle that arches back. */
function growBird(S, E, o, g) {
  const r = rnd(3001 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.21, 0.04, 0.3), clamp(E.h * 0.2, 0.05, 0.5));
  const Lb = clamp(0.6 * Math.pow(S.h / 1.8, 0.7), 0.14, 0.95);
  const n = clamp(Math.round(11 * Math.pow((S.w * S.d * S.h) / (0.9 * 0.9 * 1.8), 0.45)), 4, 22);
  const K = [1, 0.85, 0.7];
  const tmpl = K.map(k => leafTemplate(Lb * k, Lb * k * 0.36, { bend: 0.22, tip: 0.12, fold: 0.3, wave: 0.02, segL: 6, segW: 4 }));
  const stems = new Batch(), leaves = new Batch(), torn = new Batch();
  const clumps = [0, 1, 2].map(c => { const a = r() * 0.6 + (c * Math.PI * 2) / 3; return V3(Math.cos(a) * P.soilR * 0.4, 0, Math.sin(a) * P.soilR * 0.4); });
  const pr0 = clamp(0.011 * Math.sqrt(S.h / 1.8), 0.003, 0.018);
  for (let i = 0; i < n; i++) {
    const q = (i + 0.5) / n;                                   // 0 = newest, central, tallest ... 1 = oldest, outermost
    const phi = i * GOLDEN + (r() - 0.5) * 0.5, radial = V3(Math.cos(phi), 0, Math.sin(phi));
    const f = lerp(1, 0.72, q) * (0.92 + 0.16 * r()), k = nearest(K, f), len = Lb * f;
    const lean = lerp(0.1, 0.62, Math.pow(q, 1.1)) + (r() - 0.5) * 0.12;          // blade angle from vertical
    const tipY = P.soilY + (H - P.soilY) * lerp(1, 0.6, Math.pow(q, 1.2));
    const rho = lerp(0.06, 0.5, q) * (0.9 + 0.2 * r());
    const pb = V3(radial.x * rx * rho, Math.max(P.soilY + 0.03, tipY - len * Math.cos(lean) * 0.94), radial.z * rz * rho);
    const cl = clumps[i % 3], b0 = V3(cl.x + radial.x * P.soilR * 0.12 * r(), P.soilY - 0.012, cl.z + radial.z * P.soilR * 0.12 * r());
    const D = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(radial, Math.sin(lean));
    const stalk = bezier2(b0, V3(lerp(b0.x, pb.x, 0.3), lerp(b0.y, pb.y, 0.62), lerp(b0.z, pb.z, 0.3)), pb, 8);
    stems.add(tubeGeo(stalk, pr0 * 1.25 * Math.sqrt(f), pr0 * 0.62 * Math.sqrt(f), 6));
    // the stalk runs on up the back of the blade as its midrib
    const mid = [0.02, 0.2, 0.38, 0.56].map(t => pb.clone().addScaledVector(D, len * t).addScaledVector(radial, len * 0.22 * t * t + pr0 * 0.4));
    stems.add(tubeGeo(mid, pr0 * 0.6 * Math.sqrt(f), pr0 * 0.12, 4));
    const bright = lerp(0.8, 1.1, r());
    (q > 0.55 && r() < 0.7 ? torn : leaves).add(tmpl[k], leafMatrix(pb, D, UP.clone().multiplyScalar(0.5).addScaledVector(radial, -0.85), f / K[k], (r() - 0.5) * 0.35), [bright, bright, bright]);
  }
  // a new leaf still rolled into a spear at the heart of the plant
  const top = V3((r() - 0.5) * rx * 0.1, P.soilY + (H - P.soilY) * 0.84, (r() - 0.5) * rz * 0.1);
  stems.add(tubeGeo(smooth([V3(0, P.soilY - 0.01, 0), V3(top.x * 0.4, lerp(P.soilY, top.y, 0.5), top.z * 0.4), top], 8), 0, 0, 6, t => pr0 * (t < 0.55 ? 1 : lerp(1.6, 0.1, (t - 0.55) / 0.45))));
  addBatch(g, stems, M('#5b7448', { rough: 0.55 })); addBatch(g, leaves, texLeafMat('paddle', o.leaf, 0.45, 0)); addBatch(g, torn, texLeafMat('paddle', o.leaf, 0.45, 1));
}

// ---------------------------------------------------------------- rubber tree

/** Ficus elastica: upright stems, thick glossy oval leaves spiralling alternately, a red sheath at every growing tip. */
function growRubber(S, E, o, g) {
  if (o.style === 'tree') return growFicusTree(S, E, o, g, FICUS_TREE);
  const r = rnd(4001 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, wmin = Math.min(S.w, S.d);
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.24, 0.04, 0.3), clamp(E.h * 0.18, 0.05, 0.46));
  const L = clamp(0.26 * Math.sqrt(wmin / 0.8), 0.08, 0.36), K = [0.6, 0.8, 1];
  const tmpl = K.map(k => leafTemplate(L * k, L * k * 0.5, { bend: 0.18, tip: 0.08, fold: 0.16, u0: 0.12, u1: 0.88, segL: 4, segW: 2 }));
  const bark = new Batch(), stalks = new Batch(), leaves = new Batch(), tips = new Batch();
  const tr = clamp(0.011 * S.h, 0.004, 0.032), sway = S.h * 0.018;
  const sheath = new THREE.ConeGeometry(L * 0.035, L * 0.32, 5); sheath.translate(0, L * 0.16, 0);
  const leafy = (pts, s0) => {
    const path = pathAt(pts), n = Math.max(3, Math.round((path.total * (1 - s0)) / (L * 0.2)));
    for (let j = 0; j < n; j++) {
      const u = (j + 0.5) / n, age = 1 - u, { p, t } = path.at(lerp(s0, 1, u));
      const [N, B] = perpFrame(t), psi = j * GOLDEN + r() * 0.4;
      const R = N.multiplyScalar(Math.cos(psi)).addScaledVector(B, Math.sin(psi));
      const alpha = lerp(0.55, 1.35, Math.pow(age, 0.7)) + (r() - 0.5) * 0.25;
      const D = t.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(R, Math.sin(alpha));
      D.y -= age * 0.5; D.normalize();                                          // heavy old leaves hang
      const f = (age < 0.12 ? lerp(0.5, 1, age / 0.12) : lerp(1, 0.84, (age - 0.12) / 0.88)) * (0.9 + 0.2 * r());
      const k = nearest(K, f), pb = p.clone().addScaledVector(D, L * 0.15 * f);
      stalks.add(tubeGeo([p, pb], L * 0.014, L * 0.01, 4));
      const out = V3(D.x, 0, D.z); if (out.lengthSq() > 1e-6) out.normalize();
      leaves.add(tmpl[k], leafMatrix(pb, D, UP.clone().addScaledVector(out, -0.5), f / K[k], (r() - 0.5) * 0.4), leafTint(r, 0.74, 1.1));
    }
    const end = path.at(1);
    tips.add(sheath, leafMatrix(end.p, end.t, XA), [1, 1, 1]);
  };
  const base = V3(0, P.soilY - 0.015, 0), top = V3((r() - 0.5) * sway * 2, H - L * 0.62, (r() - 0.5) * sway * 2);
  const main = smooth([base, V3((r() - 0.5) * sway * 2.5, lerp(base.y, top.y, 0.33), (r() - 0.5) * sway * 2.5), V3((r() - 0.5) * sway * 2.5, lerp(base.y, top.y, 0.68), (r() - 0.5) * sway * 2.5), top], 14);
  bark.add(tubeGeo(main, 0, 0, 8, t => tr * (1 + 0.45 * Math.pow(1 - t, 8)) * lerp(1, 0.42, t)));
  const nl = S.h < 0.9 ? 0 : S.h < 1.5 ? 2 : S.h < 2.6 ? 3 : 4;
  leafy(main, nl ? 0.42 : 0.2);
  const phi0 = r() * Math.PI * 2;
  for (let b = 0; b < nl; b++) {
    const from = main[Math.round(lerp(4, 7, nl > 1 ? b / (nl - 1) : 0.5))], phi = phi0 + (b * Math.PI * 2) / nl + (r() - 0.5) * 0.7, reach = 0.46 + 0.14 * r();
    const end = V3(Math.cos(phi) * rx * reach, H - L * 0.6 - (H - P.soilY) * (0.06 + 0.2 * r()), Math.sin(phi) * rz * reach);
    const limb = bezier2(from, V3(lerp(from.x, end.x, 0.85), lerp(from.y, end.y, 0.3), lerp(from.z, end.z, 0.85)), end, 10);
    bark.add(tubeGeo(limb, tr * 0.5, tr * 0.24, 6));
    leafy(limb, 0.22);
  }
  addBatch(g, bark, barkMat('#8a7b68')); addBatch(g, stalks, M('#55633a', { rough: 0.6 }));
  addBatch(g, leaves, foliageMat(o.leaf, 'ovate', 0.34)); addBatch(g, tips, M('#a4463a', { rough: 0.5 }));
}

// ---------------------------------------------------------------- dracaena

const lance = t => (t < 0.32 ? lerp(0.42, 1, Math.sin((t / 0.32) * Math.PI / 2)) : Math.pow(Math.cos(((t - 0.32) / 0.68) * Math.PI / 2), 0.8));
/** Dracaena fragrans type: bare ringed canes of staggered height, each crowned by a dense rosette of arching lance leaves. */
function growDracaena(S, E, o, g) {
  if (o.style === 'compacta') return growCompacta(S, E, o, g);
  const r = rnd(5003 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, wmin = Math.min(S.w, S.d);
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.3, 0.04, 0.3), clamp(E.h * 0.2, 0.05, 0.46));
  const L = clamp(num(o.leafL, 0.36 * Math.pow(wmin / 0.6, 0.6)), 0.04, 0.62), W = L * clamp(num(o.leafW, 0.12), 0.05, 0.3);   // leafW: blade width / length
  const leafRgb = rgb(o.leaf), edge = isHex(o.stripe) ? rgb(o.stripe) : null;                     // stripe: a paler band along each margin ('Lemon Lime')
  const paint = (t, a) => scaleRgb(edge && Math.abs(a) > 0.6 ? mixRgb(leafRgb, edge, 0.4) : leafRgb, (0.8 + 0.25 * t) * (1 + 0.1 * (1 - Math.abs(a))));
  const ARC = [1.25, 0.75, 0.3], K = [1, 0.7];
  const tmpl = ARC.map(arc => K.map(k => bladeTemplate(L * k, W * Math.sqrt(k), { profile: lance, arc, fold: 0.3, segL: 5, segW: edge ? 4 : 2, colorFn: paint })));
  const bark = new Batch(), leaves = new Batch();
  const nc = o.canes ? clamp(Math.round(num(o.canes, 1)), 1, 5) : S.h < 0.8 ? 1 : S.h < 1.2 ? 2 : 3, FR = [1, 0.7, 0.46, 0.84, 0.58];
  const cr = clamp(0.014 * S.h, 0.005, 0.03), N = clamp(Math.round(30 * Math.sqrt(S.h / 1.6)), 12, 46), phi0 = r() * Math.PI * 2;
  for (let c = 0; c < nc; c++) {
    const phi = phi0 + (c * Math.PI * 2) / nc, off = nc > 1 ? P.soilR * 0.42 : 0, out = V3(Math.cos(phi), 0, Math.sin(phi));
    const base = V3(out.x * off, P.soilY - 0.015, out.z * off), topY = P.soilY + (H - P.soilY - L * 0.72) * FR[c] + L * 0.1 * c;
    const tip = V3(base.x + out.x * (topY - P.soilY) * 0.05 * (nc > 1 ? 1 : 0), Math.max(P.soilY + 0.03, topY), base.z + out.z * (topY - P.soilY) * 0.05 * (nc > 1 ? 1 : 0));
    const cane = smooth([base, base.clone().lerp(tip, 0.5).add(V3((r() - 0.5) * cr, 0, (r() - 0.5) * cr)), tip], 6);
    bark.add(tubeGeo(cane, cr, cr * 0.82, 7));
    const path = pathAt(cane), rl = Math.min(L * 0.8, (tip.y - P.soilY) * 0.55) / Math.max(1e-6, path.total);
    for (let j = 0; j < N; j++) {
      const s = j / (N - 1), { p } = path.at(1 - (1 - s) * rl), psi = j * GOLDEN + r() * 0.3;
      const R = V3(Math.cos(psi), 0, Math.sin(psi));
      const alpha = lerp(1.8, 0.12, Math.pow(s, 0.8)) + (r() - 0.5) * 0.22;          // from the cane axis: skirt hangs, heart stands
      const D = UP.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(R, Math.sin(alpha));
      const f = (s > 0.85 ? lerp(1, 0.5, (s - 0.85) / 0.15) : lerp(0.84, 1, s / 0.85)) * (0.9 + 0.2 * r());
      const k = nearest(K, f), a = s < 0.36 ? 0 : s < 0.72 ? 1 : 2, bright = lerp(0.82, 1.12, r()) * (s > 0.85 ? 1.15 : 1);
      leaves.add(tmpl[a][k], leafMatrix(p.clone().addScaledVector(R, cr * 0.7), D, UP.clone().addScaledVector(R, -0.4), f / K[k], (r() - 0.5) * 0.3), [bright, bright, bright]);
    }
  }
  addBatch(g, bark, barkMat('#a39479')); addBatch(g, leaves, paintMat(0.45));
}

// ---------------------------------------------------------------- euphorbia

/** Winged, toothed succulent stem (star section, hard ridges). Returns geometry + the ridge teeth for thorns and leaves. */
function ribbedStem(pts, R, ribs, phase, cRidge, cValley) {
  const fr = frames(pts), pos = [], col = [], idx = [], teeth = [], cols = 4 * ribs;
  const tipT = 1 - clamp((R * 1.6) / Math.max(1e-6, fr[fr.length - 1].len), 0.02, 0.4);           // rounded growing tip
  fr.forEach((f, i) => {
    const dome = f.t > tipT ? Math.sqrt(Math.max(0.002, 1 - Math.pow((f.t - tipT) / (1 - tipT), 2))) : 1, grow = lerp(0.82, 1, Math.min(1, f.t * 4));
    const ro = R * dome * grow * (i % 2 ? 1.08 : 0.9), ri = R * dome * grow * 0.4;
    const at = (a, rad) => f.P.clone().addScaledVector(f.N, Math.cos(a) * rad).addScaledVector(f.B, Math.sin(a) * rad);
    for (let k = 0; k < ribs; k++) {
      const a0 = phase + (k / ribs) * Math.PI * 2, a1 = a0 + Math.PI / ribs, a2 = a0 + (Math.PI * 2) / ribs;
      const ridge = at(a0, ro), valley = at(a1, ri), next = at(a2, ro);
      for (const [v, c] of [[ridge, cRidge], [valley, cValley], [valley, cValley], [next, cRidge]]) { pos.push(v.x, v.y, v.z); col.push(c[0], c[1], c[2]); }
      if (i % 2 && f.t < tipT) teeth.push({ p: ridge, out: ridge.clone().sub(f.P).normalize(), up: f.T, t: f.t });
    }
  });
  for (let i = 0; i < fr.length - 1; i++) for (let s = 0; s < 2 * ribs; s++) {
    const a = i * cols + s * 2, b = a + 1, c = a + cols, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
  g.setIndex(idx); g.computeVertexNormals();
  return { geo: g, teeth };
}
/** Euphorbia trigona / ingens habit: a ribbed column with arms that kick out and then climb parallel to it. */
function growEuphorbia(S, E, o, g) {
  const r = rnd(6007 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, wmin = Math.min(S.w, S.d);
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.4, 0.035, 0.3), clamp(E.h * 0.2, 0.04, 0.42));
  const Rs = clamp(0.03 * Math.sqrt(S.h / 1.3), 0.01, 0.055), tooth = clamp(0.036 * Math.sqrt(S.h / 1.3), 0.012, 0.06);
  const body = rgb(o.leaf), cRidge = scaleRgb(body, 0.82), cValley = mixRgb(body, [0.62, 0.72, 0.5], 0.42);
  const stems = new Batch(), bits = new Batch();
  const leafG = bladeTemplate(tooth * 1.05, tooth * 0.42, { profile: t => Math.sin(Math.PI * Math.pow(t, 0.7)) * 0.9 + 0.1, arc: 0.5, fold: 0.3, segL: 2, segW: 1 });
  const thornG = new THREE.BufferGeometry();
  thornG.setAttribute('position', new THREE.Float32BufferAttribute([-tooth * 0.1, 0, 0, tooth * 0.1, 0, 0, 0, tooth * 0.28, 0], 3));
  thornG.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const leafC = mixRgb(body, [0.45, 0.62, 0.3], 0.5), thornC = [0.3, 0.17, 0.1];
  const stem = (path, R, ribs) => {
    const len = pathAt(path).total, rings = Math.max(4, Math.round(len / (tooth * 0.5)) | 1);
    const { geo, teeth } = ribbedStem(smooth(path, rings), R, ribs, r() * 6.28, cRidge, cValley);
    stems.add(geo);
    for (const th of teeth) {
      const dir = th.out.clone().addScaledVector(th.up, 0.55).normalize();
      if (th.t > 0.5) bits.add(leafG, leafMatrix(th.p, dir, th.up, 0.8 + 0.5 * r(), (r() - 0.5) * 0.8), scaleRgb(leafC, 0.85 + 0.3 * r()));
      else bits.add(thornG, leafMatrix(th.p, th.out, th.up, 1, (r() - 0.5) * 1.2), thornC);
    }
  };
  const base = V3(0, P.soilY - 0.01, 0), top = V3((r() - 0.5) * Rs, H, (r() - 0.5) * Rs);
  stem([base, base.clone().lerp(top, 0.5).add(V3((r() - 0.5) * Rs * 0.6, 0, (r() - 0.5) * Rs * 0.6)), top], Rs, 4);
  const n = clamp(Math.round(7 * (S.h / 1.3) * Math.sqrt(wmin / 0.4)), 2, 10), Ra = Rs * 0.78, span = H - P.soilY;
  for (let a = 0; a < n; a++) {
    const phi = a * GOLDEN + (r() - 0.5) * 0.4, out = V3(Math.cos(phi), 0, Math.sin(phi));
    const ya = P.soilY + span * lerp(0.1, 0.6, (a + r()) / n), k = lerp(0.5, 1, r());
    const ex = out.x * Math.max(Rs, rx - Ra * 1.1) * k, ez = out.z * Math.max(Rs, rz - Ra * 1.1) * k, reach = Math.hypot(ex, ez);
    const topA = Math.min(H * 0.97, ya + reach + (H - ya - reach) * lerp(0.45, 0.95, r()));
    stem([V3(0, ya, 0), V3(ex * 0.72, ya + reach * 0.22, ez * 0.72), V3(ex, ya + reach * 0.85, ez), V3(ex, lerp(ya + reach, topA, 0.55), ez), V3(ex, topA, ez)], Ra, r() < 0.5 ? 3 : 4);
  }
  addBatch(g, stems, paintMat(0.55, false)); addBatch(g, bits, paintMat(0.6, true));
}

// ---------------------------------------------------------------- olive tree

/** Olea europaea standard: slender crooked trunk, open branching, hundreds of narrow grey-green leaves in opposite pairs. */
function growOlive(S, E, o, g) {
  const r = rnd(7001 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.2, 0.04, 0.3), clamp(E.h * 0.14, 0.04, 0.42));
  const Ll = clamp(0.062 * Math.pow(S.h / 1.9, 0.35), 0.028, 0.085);
  const lens = t => Math.sin(Math.PI * Math.pow(t, 0.8)) * 0.95 + 0.05;
  const tmpl = [0.5, 0.2].map(arc => bladeTemplate(Ll, Ll * 0.2, { profile: lens, arc, fold: 0.3, segL: 2, segW: 1 }));
  const bark = new Batch(), leaves = new Batch();
  const top = rgb(o.leaf), silver = mixRgb(top, [0.62, 0.68, 0.6], 0.6);
  const tr = clamp(0.011 * S.h, 0.004, 0.032), forkY = P.soilY + (H - P.soilY) * 0.42, sway = S.h * 0.02;
  const C = V3(0, (forkY + H) / 2 + (H - forkY) * 0.03, 0), cr = V3(rx * 0.97, (H - forkY) * 0.5, rz * 0.97);
  const inside = p => Math.pow((p.x - C.x) / cr.x, 2) + Math.pow((p.y - C.y) / cr.y, 2) + Math.pow((p.z - C.z) / cr.z, 2);
  const fork = V3((r() - 0.5) * sway * 2, forkY, (r() - 0.5) * sway * 2), base = V3(0, P.soilY - 0.015, 0);
  bark.add(tubeGeo(smooth([base, V3((r() - 0.5) * sway * 3, lerp(base.y, forkY, 0.4), (r() - 0.5) * sway * 3), V3(fork.x + (r() - 0.5) * sway * 2, lerp(base.y, forkY, 0.75), fork.z + (r() - 0.5) * sway * 2), fork], 10), 0, 0, 8, t => tr * (1 + 0.5 * Math.pow(1 - t, 8)) * lerp(1, 0.78, t)));
  const spots = [];                                                              // leaf placements, thinned afterwards to the budget
  const spray = (pts, from) => {
    const path = pathAt(pts), n = Math.max(2, Math.round((path.total * (1 - from)) / (Ll * 0.34)));
    for (let j = 0; j < n; j++) {
      const { p, t } = path.at(lerp(from, 1, (j + 0.6) / n)), [N, B] = perpFrame(t), side = j % 2 ? N : B;
      for (const sg of [-1, 1]) spots.push([p, t.clone().multiplyScalar(0.62).addScaledVector(side, sg * 0.78).add(V3((r() - 0.5) * 0.3, -0.18 - 0.25 * r(), (r() - 0.5) * 0.3)).normalize(), r()]);
    }
    const end = path.at(1);
    spots.push([end.p, end.t.clone().add(V3((r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4)).normalize(), r()]);
  };
  const maxDepth = S.h < 1.0 ? 2 : 3;
  const branch = (p0, dir, len, rad, depth) => {
    const [N, B] = perpFrame(dir), wob = (r() - 0.5) * 0.5, wob2 = (r() - 0.5) * 0.5;
    const p2 = p0.clone().addScaledVector(dir, len).addScaledVector(UP, depth > 1 ? -len * 0.12 * r() : len * 0.08);
    const m = inside(p2); if (m > 0.86) p2.lerp(C, clamp(1 - Math.sqrt(0.86 / m), 0, 0.8));          // stay inside the crown
    const p1 = p0.clone().lerp(p2, 0.5).addScaledVector(N, wob * len * 0.3).addScaledVector(B, wob2 * len * 0.3);
    const pts = smooth([p0, p1, p2], depth >= 2 ? 4 : 6);
    bark.add(tubeGeo(pts, rad, rad * 0.6, depth >= 3 ? 3 : depth === 2 ? 4 : 6));
    if (depth >= 2) spray(pts, depth === 2 ? 0.25 : 0.05);
    if (depth >= maxDepth) return;
    const kids = depth === 1 ? 3 : 2 + (r() < 0.5 ? 1 : 0), a0 = r() * 6.28, d2 = pts[pts.length - 1].clone().sub(pts[pts.length - 2]).normalize(), [N2, B2] = perpFrame(d2);
    for (let k = 0; k < kids; k++) {
      const a = a0 + (k * Math.PI * 2) / kids + (r() - 0.5) * 0.6, sp = 0.5 + 0.45 * r();
      const cd = d2.clone().multiplyScalar(Math.cos(sp)).addScaledVector(N2, Math.sin(sp) * Math.cos(a)).addScaledVector(B2, Math.sin(sp) * Math.sin(a)).addScaledVector(UP, 0.12).normalize();
      branch(pts[pts.length - 1], cd, len * (0.6 + 0.22 * r()), rad * 0.58, depth + 1);
    }
    if (depth === 1) for (let k = 0; k < 2; k++) {                                // side shoots along the limb fill the middle
      const at = pts[2 + k * 2], a = r() * 6.28, cd = dir.clone().multiplyScalar(0.5).addScaledVector(N, Math.cos(a) * 0.8).addScaledVector(B, Math.sin(a) * 0.8).normalize();
      branch(at, cd, len * 0.55, rad * 0.45, 2);
    }
  };
  const nl = S.h < 1.2 ? 3 : 4, phi0 = r() * 6.28, crownR = Math.min(rx, rz);
  for (let b = 0; b < nl; b++) {
    const phi = phi0 + (b * Math.PI * 2) / nl + (r() - 0.5) * 0.5, tilt = 0.5 + 0.3 * r();
    const dir = V3(Math.cos(phi) * Math.sin(tilt) * (rx / crownR), Math.cos(tilt), Math.sin(phi) * Math.sin(tilt) * (rz / crownR)).normalize();
    branch(fork, dir, (H - forkY) * (0.36 + 0.1 * r()), tr * 0.62, 1);
  }
  branch(fork, V3((r() - 0.5) * 0.2, 1, (r() - 0.5) * 0.2).normalize(), (H - forkY) * 0.42, tr * 0.55, 1);   // leader
  const cap = 1400, stride = Math.max(1, spots.length / cap);
  for (let q = 0; q < spots.length; q += stride) {
    const [p, d, v] = spots[Math.floor(q)], k = 0.78 + 0.34 * v;
    leaves.add(tmpl[v < 0.5 ? 0 : 1], leafMatrix(p, d, UP, 0.8 + 0.4 * v, (v - 0.5) * 1.2), scaleRgb(v > 0.72 ? silver : top, k));
  }
  addBatch(g, bark, barkMat('#8d6f52')); addBatch(g, leaves, paintMat(0.62));
}

// ---------------------------------------------------------------- snake plant

/** Sansevieria trifasciata 'Laurentii': stiff, upright, channelled swords with silvery cross-bands and a yellow margin. */
function growSnake(S, E, o, g) {
  const r = rnd(8009 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.36, 0.03, 0.3), clamp(E.h * 0.26, 0.04, 0.42));
  const n = clamp(Math.round(14 * Math.sqrt((S.w * S.d) / 0.16)), 5, 30), Hl = H - P.soilY;
  const Wl = clamp(0.066 * Math.sqrt(S.h / 0.9), 0.022, 0.1);
  const sword = t => (t < 0.3 ? lerp(0.5, 1, Math.sin((t / 0.3) * Math.PI / 2)) : t < 0.7 ? lerp(1, 0.9, (t - 0.3) / 0.4) : 0.9 * Math.pow((1 - t) / 0.3, 0.72));
  const dark = rgb(o.leaf), pale = mixRgb(dark, [0.5, 0.6, 0.48], 0.7), edge = [0.62, 0.55, 0.16];
  const K = [1, 0.88, 0.76, 0.62, 0.48];
  const tmpl = K.map((k, i) => {
    const ph = r() * 20, sign = i % 2 ? 1 : -1;
    const paint = (t, a) => {
      if (Math.abs(a) > 0.95 && t > 0.04) return edge;
      const w = Math.sin(t * 34 * k + ph) * 0.6 + Math.sin(t * 71 * k + ph * 1.7 + a) * 0.4;        // irregular cross-banding
      return scaleRgb(mixRgb(dark, pale, clamp(w * 1.4, 0, 1)), 0.85 + 0.2 * t);
    };
    return bladeTemplate(Hl * k, Wl * lerp(0.82, 1, k), { profile: sword, arc: 0.1 + 0.12 * r(), fold: 0.32, twist: sign * (0.35 + 0.5 * r()), segL: 12, segW: 4, colorFn: paint });
  });
  const leaves = new Batch();
  const nc = n < 9 ? 1 : n < 18 ? 2 : 3, centres = [];
  for (let c = 0; c < nc; c++) { const a = r() * 6.28 + (c * Math.PI * 2) / nc; centres.push(nc > 1 ? V3(Math.cos(a) * P.soilR * 0.42, 0, Math.sin(a) * P.soilR * 0.42) : V3()); }
  for (let i = 0; i < n; i++) {
    const c = centres[i % nc], q = (Math.floor(i / nc) + 0.5) / Math.ceil(n / nc);          // 0 = heart of the rosette (tallest)
    const phi = i * GOLDEN + r() * 0.5, radial = V3(Math.cos(phi), 0, Math.sin(phi));
    const k = clamp(Math.floor(q * K.length + (r() - 0.5) * 1.2), 0, K.length - 1), len = Hl * K[k];
    const b = V3(c.x + radial.x * P.soilR * 0.3 * q, P.soilY - 0.012, c.z + radial.z * P.soilR * 0.3 * q);
    const reach = Math.min(Math.abs(rx / (radial.x || 1e-6)), Math.abs(rz / (radial.z || 1e-6)));  // how far the envelope lets this leaf fan
    const lean = Math.asin(clamp(((reach * lerp(0.35, 0.98, q) - Math.hypot(b.x, b.z)) / len), 0.02, 0.6)) * (0.8 + 0.3 * r());
    const D = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(radial, Math.sin(lean));
    leaves.add(tmpl[k], leafMatrix(b, D, radial.clone().multiplyScalar(-1).addScaledVector(UP, 0.2), 0.95 + 0.1 * r(), (r() - 0.5) * 1.4));
  }
  addBatch(g, leaves, paintMat(0.5));
}

// ---------------------------------------------------------------- small pot

/** Windowsill pot: an echeveria rosette, or a bushy kitchen herb. */
const SMALL = { orchid: growOrchid, spider: growSpider, row: growPotRow, kalanchoe: growKalanchoe, aloe: growAloe };
function growSmallPot(S, E, o, g) {
  if (SMALL[o.style]) return SMALL[o.style](S, E, o, g, rnd(9101 + o.seed * 7919));
  const r = rnd(9001 + o.seed * 7919), herb = o.style === 'herb';
  const H = E.h, rmin = Math.min(E.w, E.d) / 2;
  const P = pot(g, o, rmin * (herb ? 0.72 : 0.84), E.h * (herb ? 0.45 : 0.6));
  const leaves = new Batch(), stems = new Batch();
  if (!herb) {
    const base = rgb(o.leaf), blush = mixRgb(base, [0.75, 0.42, 0.45], 0.55), n = 38, Lr = rmin * 1.0, K = [1, 0.72, 0.46];
    const room = Math.max(0.005, H - P.soilY), e0 = clamp(Math.atan2(room * 0.45, Lr), 0.1, 0.75);   // open flat or cup up to fill the height
    const spat = t => (t < 0.7 ? lerp(0.34, 1, Math.pow(t / 0.7, 0.8)) : Math.pow(Math.max(0, (1 - t) / 0.3), 0.55));
    const tmpl = K.map(k => bladeTemplate(Lr * k, Lr * k * 0.5, { profile: spat, arc: -0.55, fold: 0.42, segL: 4, segW: 2, colorFn: (t, a) => scaleRgb(mixRgb(base, blush, Math.pow(t, 3)), 0.8 + 0.3 * t) }));
    for (let j = 0; j < n; j++) {
      const s = j / (n - 1), psi = j * GOLDEN, radial = V3(Math.cos(psi), 0, Math.sin(psi));
      const elev = lerp(e0, 1.4, Math.pow(s, 1.15)), f = lerp(1, 0.28, Math.pow(s, 0.9)), k = nearest(K, f);
      const D = radial.clone().multiplyScalar(Math.cos(elev)).addScaledVector(UP, Math.sin(elev));
      const p = V3(radial.x * Lr * 0.03, P.soilY + Lr * 0.04 + room * 0.4 * s, radial.z * Lr * 0.03);
      leaves.add(tmpl[k], leafMatrix(p, D, UP.clone().addScaledVector(radial, -0.6), f / K[k]), leafTint(r, 0.9, 1.1));
    }
    stems.add(tubeGeo([V3(0, P.soilY - 0.004, 0), V3(0, P.soilY + Lr * 0.04 + room * 0.4, 0)], Lr * 0.09, Lr * 0.05, 6));
    addBatch(g, stems, M('#8a9a7c', { rough: 0.7 })); addBatch(g, leaves, paintMat(0.5));
    return;
  }
  const color = o.leaf.toLowerCase() === '#7fa08a' ? '#4d8a3a' : o.leaf;                 // herbs read as fresh green by default
  const Lh = clamp(rmin * 0.62, 0.012, 0.075), K = [1, 0.7, 0.45], span = H - P.soilY;
  const tmpl = K.map(k => leafTemplate(Lh * k, Lh * k * 0.72, { bend: 0.3, fold: 0.22, wave: 0.03, u0: 0.12, u1: 0.88, segL: 3, segW: 2 }));
  const ns = clamp(Math.round(7 * (rmin / 0.07)), 4, 14);
  for (let i = 0; i < ns; i++) {
    const phi = i * GOLDEN + r(), q = (i + 0.5) / ns, radial = V3(Math.cos(phi), 0, Math.sin(phi));
    const b = V3(radial.x * P.soilR * 0.55 * q, P.soilY - 0.004, radial.z * P.soilR * 0.55 * q);
    const tip = V3(radial.x * (rmin - Lh * 0.7) * q, P.soilY + span * lerp(0.9, 0.55, q) - Lh * 0.35, radial.z * (rmin - Lh * 0.7) * q);
    const pts = bezier2(b, V3(lerp(b.x, tip.x, 0.3), lerp(b.y, tip.y, 0.7), lerp(b.z, tip.z, 0.3)), tip, 5), path = pathAt(pts);
    stems.add(tubeGeo(pts, Lh * 0.035, Lh * 0.02, 4));
    const nodes = Math.max(2, Math.round(path.total / (Lh * 0.5)));
    for (let j = 0; j < nodes; j++) {
      const u = (j + 1) / nodes, { p, t } = path.at(u), [N, B] = perpFrame(t), side = j % 2 ? N : B, f = lerp(1, 0.5, Math.pow(u, 2)) * (0.85 + 0.3 * r()), k = nearest(K, f);
      for (const sg of [-1, 1]) {
        const D = t.clone().multiplyScalar(0.45).addScaledVector(side, sg * 0.9).normalize();
        leaves.add(tmpl[k], leafMatrix(p, D, UP.clone().addScaledVector(t, 0.6), f / K[k], (r() - 0.5) * 0.5), leafTint(r, 0.82, 1.15));
      }
    }
    for (let j = 0; j < 3; j++) { const a = j * 2.1 + r(), D = pathAt(pts).at(1).t.clone().addScaledVector(V3(Math.cos(a), 0, Math.sin(a)), 0.7).normalize(); leaves.add(tmpl[2], leafMatrix(tip, D, UP, 0.8 + 0.4 * r()), [1.1, 1.15, 0.95]); }
  }
  addBatch(g, stems, M('#5f8a45', { rough: 0.7 })); addBatch(g, leaves, foliageMat(color, 'ovate', 0.55));
}

// ---------------------------------------------------------------- branch vase

const VASE_KINDS = ['glass', 'ceramic', 'basket', 'none'];
/** Smoked-glass vase (waisted, on a copper foot) holding tall, bare, corkscrewing willow branches. */
function growBranchVase(S, E, o, g) {
  const r = rnd(9901 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const Rv = clamp(Math.min(E.w, E.d) * 0.19, 0.02, 0.16), Hv = clamp(E.h * 0.3, 0.04, 0.42), r0 = Rv * 0.6, wall = clamp(Rv * 0.04, 0.0015, 0.004);
  if (o.kind !== 'none') {
    const outer = [[0, 0], [r0 * 0.88, 0], [r0, Hv * 0.035], [r0, Hv * 0.4], [r0 * 1.06, Hv * 0.47], [Rv * 0.86, Hv * 0.56], [Rv * 0.98, Hv * 0.63], [Rv, Hv * 0.7], [Rv, Hv - wall], [Rv - wall * 0.5, Hv]];
    const innerP = [[Rv - wall, Hv - wall], [Rv - wall, Hv * 0.7], [Rv * 0.98 - wall, Hv * 0.635], [Rv * 0.86 - wall, Hv * 0.565], [r0 * 1.06 - wall, Hv * 0.475], [r0 - wall, Hv * 0.4], [r0 - wall, Hv * 0.05], [0, Hv * 0.05]];
    const mat = o.kind === 'glass' ? glassMat(o.color, 0.42) : o.kind === 'basket' ? wicker(o.color) : ceramic(o.color);
    g.add(latheMesh(mat, [...outer, ...innerP], 36));
    if (o.kind === 'glass') g.add(latheMesh(M('#b07a4f', { rough: 0.28, metal: 0.9 }), [[0, -0.0004], [r0 * 0.88 + 0.0006, -0.0004], [r0 + 0.0006, Hv * 0.035], [r0 + 0.0006, Hv * 0.2], [r0 - wall * 0.5, Hv * 0.2]], 36));   // copper foot
  }
  const branch = rgb(o.branch || o.leaf), pale = [0.56, 0.53, 0.47];
  const twigs = new Batch();
  const curl = (pts, amp, turns, tint, r0b, r1b, radial) => {                  // corkscrew the path the way curly willow grows
    const fr = frames(pts), ph = r() * 6.28, ph2 = r() * 6.28, out = fr.map(f => {
      const k = amp * Math.pow(f.t, 0.7), a = f.t * turns * Math.PI * 2;
      const p = f.P.clone().addScaledVector(f.N, Math.sin(a + ph) * k).addScaledVector(f.B, Math.sin(a * 0.63 + ph2) * k);
      p.x = clamp(p.x, -rx, rx); p.z = clamp(p.z, -rz, rz); p.y = Math.min(p.y, H);
      return p;
    });
    twigs.add(tubeGeo(out, r0b, r1b, radial), null, tint);
    return out;
  };
  const n = clamp(Math.round(6 * Math.sqrt((S.w * S.h) / 0.45)), 3, 10), br = clamp(0.0042 * Math.sqrt(S.h / 0.9), 0.0015, 0.008);
  for (let i = 0; i < n; i++) {
    const phi = i * GOLDEN + r() * 0.8, out = V3(Math.cos(phi), 0, Math.sin(phi)), q = (i + 0.5) / n;
    const foot = V3(-out.x * r0 * 0.5 * r(), o.kind === 'none' ? 0.004 : Hv * 0.06, -out.z * r0 * 0.5 * r());
    const mouth = V3(out.x * Rv * 0.6 * (0.4 + 0.6 * r()), Hv * 1.02, out.z * Rv * 0.6 * (0.4 + 0.6 * r()));
    const rho = lerp(0.3, 0.97, q), tipY = lerp(H * 0.98, H * 0.5, Math.pow(q, 1.6)) * (0.92 + 0.08 * r());
    const tip = V3(out.x * rx * rho, tipY, out.z * rz * rho);
    const spine = smooth([foot, mouth, mouth.clone().lerp(tip, 0.45).add(V3(0, (tipY - Hv) * 0.12, 0)), tip], 26);
    const tint = i % 3 === 2 ? pale : scaleRgb(branch, 0.8 + 0.4 * r());
    const main = curl(spine, H * 0.035, 3 + 2.5 * r(), tint, br, br * 0.22, 5);
    const side = 3 + Math.floor(r() * 3);
    for (let s = 0; s < side; s++) {
      const at = 9 + Math.floor(r() * 15), from = main[at], t = main[at + 1].clone().sub(main[at - 1]).normalize(), [N, B] = perpFrame(t), a = r() * 6.28, sp = 0.55 + 0.5 * r();
      const dir = t.clone().multiplyScalar(Math.cos(sp)).addScaledVector(N, Math.sin(sp) * Math.cos(a)).addScaledVector(B, Math.sin(sp) * Math.sin(a));
      const len = H * (0.1 + 0.16 * r()) * (1.15 - at / 26), end = from.clone().addScaledVector(dir, len).add(V3(0, len * 0.15, 0));
      const tw = curl(smooth([from, from.clone().lerp(end, 0.5).addScaledVector(N, len * 0.12 * (r() - 0.5)), end], 8), len * 0.06, 1.5 + r(), tint, br * 0.42, br * 0.12, 4);
      for (let u = 0; u < 2; u++) {                                            // fine tip twigs
        const f2 = tw[3 + u * 3], d2 = dir.clone().add(V3((r() - 0.5) * 1.6, 0.5 * r(), (r() - 0.5) * 1.6)).normalize(), e2 = f2.clone().addScaledVector(d2, len * (0.25 + 0.3 * r()));
        e2.x = clamp(e2.x, -rx, rx); e2.z = clamp(e2.z, -rz, rz); e2.y = Math.min(e2.y, H);
        twigs.add(tubeGeo([f2, f2.clone().lerp(e2, 0.5).add(V3(0, len * 0.02, 0)), e2], br * 0.18, br * 0.07, 3), null, tint);
      }
    }
  }
  addBatch(g, twigs, paintMat(0.85, false));
}

// ---------------------------------------------------------------- shared leaf placement

const ellR = (rx, rz, d) => 1 / Math.sqrt(Math.pow(d.x / rx, 2) + Math.pow(d.z / rz, 2) + 1e-12);   // envelope radius along a horizontal direction

// ---------------------------------------------------------------- ficus trees (Audrey, tree-trained elastica)

/** A ficus standard grown to fill its crown. One pale trunk runs to a fork (or on up as a leader); a few limbs rise and
 *  arch out to the crown's shell; side shoots reach every part of the crown, so it reads as a full mass of leaves, not a
 *  few sticks; oval leaves cluster towards the shoot tips, the outer and lower ones hanging. sp.prof(t) is the crown's
 *  radius (share of the half-width) from t = 0 (crown bottom, sp.crown share of the plant above the soil) to 1 (top). */
function growFicusTree(S, E, o, g, sp) {
  const r = rnd(sp.seed + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.2, 0.04, 0.3), clamp(E.h * 0.2, 0.05, 0.5));
  const L = clamp(num(o.leafL, sp.L * Math.pow(S.h / sp.h0, 0.3)), 0.03, 0.4), K = [0.6, 0.8, 1];
  const tmpl = K.map(k => leafTemplate(L * k, L * k * sp.ratio, { bend: sp.bend || 0.16, fold: sp.cup, wave: 0.008, segL: 3, segW: 2 }));
  const bark = new Batch(), stalks = new Batch(), leaves = new Batch();
  const tr = clamp(sp.trunkR * Math.pow(S.h / sp.h0, 0.8), 0.004, 0.04), sway = S.h * 0.006;
  const y0 = P.soilY + (H - P.soilY) * sp.crown, y1 = H - L * 0.45;                 // where the leaf bases may sit
  const forkY = clamp(P.soilY + (H - P.soilY) * num(o.fork, sp.fork), P.soilY + 0.08, y1 - 0.1);
  const ex = Math.max(0.04, rx - L * 0.55), ez = Math.max(0.04, rz - L * 0.55);
  const lean = V3(sp.lean[0] * ex * 0.35, 0, sp.lean[1] * ez * 0.35);
  const ax = y => { const t = clamp((y - P.soilY) / (H - P.soilY), 0, 1); return V3(lean.x * t * t, y, lean.z * t * t); };   // the crown's (leaning) axis
  const shell = (y, dir, k) => { const c = ax(y), e = ellR(ex, ez, dir) * sp.prof(clamp((y - y0) / (y1 - y0), 0, 1)) * k; return V3(c.x + dir.x * e, y, c.z + dir.z * e); };
  // trunk
  const base = V3(0, P.soilY - 0.02, 0), topY = sp.leader ? y1 - L * 0.3 : forkY;
  const tk = [0, 0.3, 0.62, 1].map((t, i) => { const p = ax(lerp(base.y, topY, t)); if (i && i < 3) p.add(V3((r() - 0.5) * sway * 2, 0, (r() - 0.5) * sway * 2)); return p; });
  tk[0] = base;
  const trunk = smooth(tk, 16);
  bark.add(tubeGeo(trunk, 0, 0, 7, t => tr * (1 + 0.4 * Math.pow(1 - t, 10)) * lerp(1, sp.leader ? 0.3 : 0.75, t)));
  const skel = trunk.filter(p => p.y > lerp(P.soilY, forkY, 0.55)).map(p => ({ p, rad: tr * 0.6 }));
  // limbs: rise from the fork (or along the leader), then arch out to the shell
  const paths = [], nb = sp.limbs, phi0 = r() * Math.PI * 2;
  for (let b = 0; b < nb; b++) {
    const phi = phi0 + (b * Math.PI * 2) / nb + (r() - 0.5) * 0.6, dir = V3(Math.cos(phi), 0, Math.sin(phi));
    const from = sp.leader ? trunk[Math.round(lerp(trunk.length * 0.55, trunk.length * 0.85, (b + r() * 0.5) / nb))] : V3(0, 0, 0).copy(trunk[trunk.length - 1]);
    const ty = lerp(Math.max(y0, from.y + 0.08), y1, lerp(sp.limbEnd[0], sp.limbEnd[1], r()));
    const end = shell(ty, dir, 0.8 + 0.15 * r());
    const c1 = V3(lerp(from.x, end.x, sp.limbOut), lerp(from.y, ty, 0.75 + 0.2 * r()) + sp.droop * (ty - from.y) * 0.4, lerp(from.z, end.z, sp.limbOut));
    const pts = bezier2(from, c1, end, 12);
    bark.add(tubeGeo(pts, tr * sp.limbR, tr * sp.limbR * 0.35, 5));
    pts.slice(2).forEach(p => skel.push({ p, rad: tr * sp.limbR * 0.6 }));
    paths.push({ pts, s0: 0.45, w: 0.6 });
  }
  // side shoots: one to each of a spread of points in the crown, from the nearest bit of skeleton below it
  const nt = Math.max(4, Math.round(sp.shoots * Math.pow((S.h * S.w) / (sp.h0 * sp.w0), 0.5)));
  for (let i = 0; i < nt; i++) {
    const t = clamp((i + 0.15 + 0.7 * r()) / nt, 0, 1), y = lerp(y0, y1, Math.pow(t, sp.tPow || 1)), dir = V3(Math.cos(i * GOLDEN * 1.7 + r()), 0, Math.sin(i * GOLDEN * 1.7 + r()));
    const T = shell(y, dir, lerp(sp.fill, 1, Math.sqrt(r())));
    let best = null, bd = 1e9;
    for (const s of skel) { const d = s.p.distanceTo(T) + Math.max(0, s.p.y - T.y + 0.05) * 4; if (d < bd) { bd = d; best = s; } }
    const O = best.p, len = O.distanceTo(T);
    if (len < L * 0.4) continue;
    const C = O.clone().lerp(T, 0.5).add(V3(0, len * sp.bow, 0));
    const pts = bezier2(O, C, T, 4);
    bark.add(tubeGeo(pts, Math.min(best.rad, tr * 0.28), tr * 0.1, 3));
    paths.push({ pts, s0: 0.2, w: 1 });
  }
  // leaves, spaced by length, bunched towards the tips
  const total = paths.reduce((a, p) => a + pathAt(p.pts).total * (1 - p.s0) * p.w, 0), n = Math.round(sp.n * Math.pow((S.h * S.w) / (sp.h0 * sp.w0), 0.6)), gap = total / n;
  for (const pth of paths) {
    const path = pathAt(pth.pts), m = Math.max(1, Math.round((path.total * (1 - pth.s0) * pth.w) / gap));
    for (let j = 0; j < m; j++) {
      const age = (j + 0.5 * r()) / m, u = 1 - Math.pow(age, 1.35) * (1 - pth.s0), { p, t } = path.at(u);
      const out = V3(p.x - lean.x, 0, p.z - lean.z); if (out.lengthSq() < 1e-6) out.set(1, 0, 0); out.normalize();
      const [N, B] = perpFrame(t), psi = j * GOLDEN * 1.3 + r() * 1.2, R = N.multiplyScalar(Math.cos(psi)).addScaledVector(B, Math.sin(psi));
      const alpha = lerp(sp.spread[0], sp.spread[1], Math.pow(age, 0.7)) + (r() - 0.5) * 0.35;
      const D = t.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(R, Math.sin(alpha)).addScaledVector(out, sp.outward);
      const low = clamp(1 - (p.y - y0) / Math.max(1e-6, y1 - y0), 0, 1);        // low leaves hang more
      D.y -= sp.hang * (0.4 + 0.6 * age) * (0.7 + 0.6 * low) * (0.6 + 0.8 * r()); D.normalize();
      const f = (age < 0.12 ? lerp(0.55, 1, age / 0.12) : lerp(1, 0.86, (age - 0.12) / 0.88)) * (0.86 + 0.28 * r());
      const k = nearest(K, f), pb = p.clone().addScaledVector(D, L * sp.stalk * f);
      if (!sp.noStalk) stalks.add(tubeGeo([p, pb], L * 0.012, L * 0.009, 3));
      const face = UP.clone().multiplyScalar(0.3 + 0.7 * r()).addScaledVector(out, 0.2 + 0.8 * r()).add(V3((r() - 0.5) * 0.6, 0, (r() - 0.5) * 0.6));
      const tint = age < 0.1 ? [1.1, 1.14, 0.92] : leafTint(r, sp.tint[0], sp.tint[1]);
      leaves.add(tmpl[k], leafMatrix(pb, D, face, f / K[k], (r() - 0.5) * 0.6), tint);
    }
  }
  addBatch(g, bark, barkMat(sp.bark)); addBatch(g, stalks, M(sp.stalkColor, { rough: 0.7 })); addBatch(g, leaves, texLeafMat(sp.tex, o.leaf, sp.rough));
}
const AUDREY = {
  // vase-shaped crown from just under the fork, widest two-thirds of the way up
  standard: { seed: 7301, tex: 'audrey', rough: 0.72, L: 0.15, ratio: 0.62, cup: 0.22, h0: 1.83, w0: 1.07, trunkR: 0.017, fork: 0.44, crown: 0.36,
    prof: t => 0.68 + 0.32 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.75)), limbs: 4, limbR: 0.5, limbOut: 0.2, limbEnd: [0.55, 0.95], droop: 0, shoots: 34, fill: 0.5, bow: 0.22,
    n: 225, hang: 0.45, spread: [0.6, 1.25], outward: 0.35, stalk: 0.2, lean: [0, 0], tint: [0.66, 1.0], bark: '#a8a397', stalkColor: '#8f9a6a', leader: false },
  // slim young standard: a leader with three or four side limbs, a rounded crown from about halfway up
  young: { seed: 7309, tex: 'audrey', rough: 0.72, L: 0.13, ratio: 0.6, cup: 0.2, h0: 1.47, w0: 0.71, trunkR: 0.0115, fork: 0.52, crown: 0.46,
    prof: t => 0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.8)), limbs: 4, limbR: 0.5, limbOut: 0.3, limbEnd: [0.35, 0.85], droop: 0, shoots: 22, fill: 0.5, bow: 0.2,
    n: 135, hang: 0.45, spread: [0.6, 1.25], outward: 0.35, stalk: 0.2, lean: [0, 0], tint: [0.66, 1.0], bark: '#a29e93', stalkColor: '#8f9a6a', leader: true },
};
function growAudrey(S, E, o, g) { growFicusTree(S, E, o, g, AUDREY[o.form === 'young' ? 'young' : 'standard']); }
/** Ficus trained as a tall bushy tree: thin pale stem forking low, long limbs arching out into a wide, top-heavy crown of
 *  dark elliptic leaves that hang at the tips. */
const FICUS_TREE = { seed: 4401, tex: 'elliptic', rough: 0.42, L: 0.2, ratio: 0.5, cup: 0.25, bend: 0.22, h0: 1.98, w0: 0.86, trunkR: 0.0127, fork: 0.3, crown: 0.24,
  prof: t => 0.42 + 0.58 * Math.sin(Math.PI * Math.min(1, 0.05 + t * 0.68)), limbs: 5, limbR: 0.5, limbOut: 0.55, limbEnd: [0.6, 0.95], droop: 0.25, shoots: 40, fill: 0.5, bow: 0.3, tPow: 0.85,
  n: 240, hang: 0.9, spread: [0.55, 1.2], outward: 0.45, stalk: 0.14, noStalk: true, lean: [0.5, 0], tint: [0.6, 0.94], bark: '#8f9492', stalkColor: '#6f7a58', leader: false };
// ---------------------------------------------------------------- monstera

/** Monstera deliciosa, mature: a few huge split leaves on long petioles from 3-4 crowns, juveniles low down, aerial roots. */
const MON_C = cordate({ tip: 0.1, notch: 0.035 });
function growMonstera(S, E, o, g) {
  const r = rnd(2003 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, wmin = Math.min(S.w, S.d);
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.17, 0.04, 0.3), clamp(E.h * 0.28, 0.05, 0.46));
  const Lm = clamp(num(o.leafL, (o.mound ? 0.46 : 0.56) * Math.pow(wmin / 1.2, 0.6)), 0.06, 0.66);
  const n = clamp(Math.round((o.mound ? 30 : 22) * Math.pow((S.w * S.d * S.h) / (1.42 * 1.22 * 1.42), 0.4)), 6, 34), nj = Math.max(1, Math.round(n * 0.22)), nm = n - nj;
  const K = [1, 0.84, 0.7], KJ = [0.42, 0.3];
  const mk = (k, ratio) => leafTemplate(Lm * k, Lm * k * ratio, { bend: 0.2, tip: 0.06, fold: -0.08, wave: 0.012, waves: 3, base: MON_C.ya, segL: 6, segW: 4 });
  const tm = K.map(k => mk(k, 0.95)), tj = KJ.map(k => mk(k, 0.86));
  const stems = new Batch(), roots = new Batch(), leaves = new Batch(), young = new Batch();
  const nc = S.w > 0.6 ? 4 : 3, crowns = [];
  for (let c = 0; c < nc; c++) { const a = (c / nc) * Math.PI * 2 + r(), d = P.soilR * (0.2 + 0.25 * r()); crowns.push(V3(Math.cos(a) * d, P.soilY - 0.01, Math.sin(a) * d)); }
  for (const c of crowns) {                                                       // short thick stems at the soil, aerial roots off them
    const top = c.clone().add(V3((r() - 0.5) * 0.04, 0.05 + 0.07 * r(), (r() - 0.5) * 0.04));
    stems.add(tubeGeo([c.clone().add(V3(0, -0.02, 0)), top], 0.016, 0.012, 6));
    if (r() < 0.75) {
      const out = V3(c.x, 0, c.z).normalize(), end = V3(out.x * P.soilR * 0.95, P.soilY - 0.01, out.z * P.soilR * 0.95);
      roots.add(tubeGeo(bezier2(top, top.clone().addScaledVector(out, P.soilR * 0.4).add(V3(0, 0.03, 0)), end, 6), 0.0045, 0.003, 4));
    }
  }
  const leaf = (i, q, juvenile) => {
    const phi = i * GOLDEN + (r() - 0.5) * 0.6, radial = V3(Math.cos(phi), 0, Math.sin(phi)), env = ellR(rx, rz, radial);
    const tall = !juvenile && i < 2;                                              // a couple of petioles rise above the rest
    const hq = tall ? 1 : (i * 0.618034 + 0.37) % 1;                              // junction height share: leaves at every level, a mound not an umbrella
    const f = juvenile ? lerp(0.42, 0.3, r()) : (0.84 + 0.16 * Math.sin(Math.PI * hq)) * (0.9 + 0.2 * r());
    const pitch = juvenile ? 0.3 + 0.4 * r() : tall ? -0.75 + 0.3 * r() : (hq < 0.45 ? lerp(1.05, 0.6, hq / 0.45) : lerp(-0.2, -0.8, (hq - 0.45) / 0.55)) + (r() - 0.5) * 0.35;
    const len = Lm * f, reachH = len * (1 - MON_C.ya) * Math.cos(pitch);
    const y = juvenile ? P.soilY + (0.04 + 0.12 * r()) * (H - P.soilY) : P.soilY + (H - P.soilY) * (tall ? 0.6 + 0.06 * r() : lerp(0.32, 0.6, hq) * (0.94 + 0.12 * r()));
    const rho = juvenile ? env * (0.2 + 0.15 * r()) : Math.max(P.soilR * 0.4, env * lerp(0.98, 0.6, hq) - reachH * 0.9);
    const pb = V3(radial.x * rho, y, radial.z * rho), cr = crowns[i % nc];
    const hk = juvenile ? 0.3 : lerp(0.35, 0.1, hq), vk = lerp(0.8, 0.96, hq);
    const pr = clamp(0.0065 * (Lm / 0.5) * Math.sqrt(f), 0.002, 0.009);
    stems.add(tubeGeo(bezier2(cr, V3(lerp(cr.x, pb.x, hk), lerp(cr.y, pb.y, vk), lerp(cr.z, pb.z, hk)), pb, 9), pr, pr * 0.7, 5));
    const yaw = (r() - 0.5) * 0.9, hd = V3(Math.cos(phi + yaw), 0, Math.sin(phi + yaw));      // blades turned every which way
    const D = hd.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(UP, -Math.sin(pitch));
    const fresh = !juvenile && (i === 0 || r() < 0.1), bright = lerp(0.62, 0.95, r());
    const tint = fresh ? [bright * 1.25, bright * 1.3, bright * 0.92] : [bright, bright, bright * 0.98];
    const k = juvenile ? nearest(KJ, f) : nearest(K, f), face = UP.clone().multiplyScalar(pitch < 0 ? 0.2 : 0.7).addScaledVector(hd, 0.4 + 0.6 * r());
    (juvenile ? young : leaves).add(juvenile ? tj[k] : tm[k], leafMatrix(pb, D, face, f / (juvenile ? KJ[k] : K[k]), (r() - 0.5) * 0.9), tint);
  };
  for (let i = 0; i < nm; i++) leaf(i, (i + 0.5) / nm, false);
  for (let i = 0; i < nj; i++) leaf(nm + i, 1, true);
  addBatch(g, stems, M('#2a3f24', { rough: 0.7 })); addBatch(g, roots, M('#5a4532', { rough: 0.9 }));
  addBatch(g, leaves, texLeafMat('monstera', o.leaf, 0.55, 0)); addBatch(g, young, texLeafMat('monstera', o.leaf, 0.55, 1));
}

// ---------------------------------------------------------------- dracaena 'Janet Craig Compacta'

/** Compact dracaena: two or three bare canes of different heights, each a tight column of short whorled strap leaves. */
function growCompacta(S, E, o, g) {
  const r = rnd(5101 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.38, 0.04, 0.3), clamp(E.h * 0.24, 0.05, 0.46));
  const L = clamp(0.17 * Math.pow(S.h / 1.6, 0.5), 0.04, 0.28), W = L * 0.36;
  const leafRgb = rgb(o.leaf), paint = (t, a) => scaleRgb(leafRgb, (0.72 + 0.3 * t) * (1 + 0.12 * (1 - Math.abs(a))));
  const ARC = [1.3, 0.85, 0.4], K = [1, 0.75];
  const tmpl = ARC.map(arc => K.map(k => bladeTemplate(L * k, W * Math.sqrt(k), { profile: t => (t < 0.1 ? lerp(0.5, 1, t / 0.1) : t > 0.7 ? Math.pow((1 - t) / 0.3, 0.6) : 1), arc, fold: 0.12, segL: 3, segW: 2, colorFn: paint })));
  const bark = new Batch(), leaves = new Batch();
  const nc = S.h < 0.7 ? 1 : S.h < 1.1 ? 2 : 3, FR = [1, 0.89, 0.67], phi0 = r() * Math.PI * 2, cr = clamp(0.0127 * Math.sqrt(S.h / 1.6), 0.004, 0.02);
  const colR = Math.min(rx, rz) * 0.52;                                           // radius of one leaf column
  for (let c = 0; c < nc; c++) {
    const phi = phi0 + (c * Math.PI * 2) / nc, out = V3(Math.cos(phi), 0, Math.sin(phi)), off = nc > 1 ? Math.min(P.soilR * 0.5, Math.min(rx, rz) - colR) : 0;
    const top = P.soilY + (H - P.soilY) * FR[c] - L * 0.55, lean = (rx - colR) * 0.7;
    const base = V3(out.x * off * 0.6, P.soilY - 0.015, out.z * off * 0.6), tip = V3(out.x * (off + lean), Math.max(P.soilY + 0.1, top), out.z * (off + lean));
    const cane = smooth([base, base.clone().lerp(tip, 0.5).add(V3((r() - 0.5) * cr * 2, 0, (r() - 0.5) * cr * 2)), tip], 6);
    bark.add(tubeGeo(cane, cr, cr * 0.75, 6));
    const leafy0 = Math.min(0.6, (0.2 + 0.1 * r()) / Math.max(0.2, tip.y - P.soilY)), path = pathAt(cane);
    const N = clamp(Math.round(185 * (tip.y - P.soilY) / 1.2), 18, 175);
    for (let j = 0; j < N; j++) {
      const s = j / (N - 1), { p } = path.at(lerp(leafy0, 1, s)), psi = j * GOLDEN + r() * 0.3, R = V3(Math.cos(psi), 0, Math.sin(psi));
      const alpha = (s > 0.93 ? lerp(0.4, 0.08, (s - 0.93) / 0.07) : lerp(1.0, 0.42, s)) + (r() - 0.5) * 0.2;
      const D = UP.clone().multiplyScalar(Math.cos(alpha)).addScaledVector(R, Math.sin(alpha));
      const f = (s > 0.9 ? lerp(1, 0.55, (s - 0.9) / 0.1) : lerp(0.85, 1, s)) * (0.88 + 0.24 * r());
      const k = nearest(K, f), a = s < 0.3 ? 0 : s < 0.85 ? 1 : 2, bright = lerp(0.8, 1.12, r()) * (s > 0.92 ? 1.18 : 1);
      leaves.add(tmpl[a][k], leafMatrix(p.clone().addScaledVector(R, cr * 0.8), D, UP.clone().addScaledVector(R, -0.5), f / K[k], (r() - 0.5) * 0.4), [bright, bright * (s > 0.92 ? 1.06 : 1), bright]);
    }
  }
  addBatch(g, bark, barkMat('#6e6455')); addBatch(g, leaves, paintMat(0.32));
}

// ---------------------------------------------------------------- peace lily

const spatheProfile = t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.8) * (t > 0.8 ? Math.pow((1 - t) / 0.2, 0.5) : 1);
/** Spathiphyllum: a clump of long-stalked glossy lance leaves arching out, white hooded spathes on taller stalks. */
function growPeaceLily(S, E, o, g) {
  const r = rnd(8101 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.24, 0.04, 0.3), clamp(E.h * 0.22, 0.05, 0.36));
  const top = H - (H - P.soilY) * 0.18;                                           // the spathes stand above the leaves
  const Lb = clamp(0.4 * Math.pow(S.h / 1.12, 0.6), 0.06, 0.52), K = [1, 0.82, 0.64];
  const tmpl = K.map(k => leafTemplate(Lb * k, Lb * k * 0.42, { bend: 0.42, tip: 0.14, fold: 0.12, wave: 0.012, segL: 6, segW: 2 }));
  const n = clamp(Math.round(26 * Math.sqrt((S.w * S.d) / (0.66 * 0.66))), 8, 36);
  const stems = new Batch(), leaves = new Batch(), white = new Batch(), cream = new Batch();
  for (let i = 0; i < n; i++) {                                                   // a fountain: inner leaves stand tall, outer ones arch out over the rim
    const q = (i + 0.5) / n, phi = i * GOLDEN + (r() - 0.5) * 0.5, radial = V3(Math.cos(phi), 0, Math.sin(phi)), env = ellR(rx, rz, radial);
    const f = lerp(1, 0.78, q) * (0.88 + 0.24 * r()), k = nearest(K, f), len = Lb * f;
    const lean = lerp(0.2, 1.2, Math.pow(q, 0.9)) + (r() - 0.5) * 0.3, yaw = (r() - 0.5) * 0.7, side = V3(Math.cos(phi + yaw), 0, Math.sin(phi + yaw));
    const D = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(side, Math.sin(lean));
    const rp = env * lerp(0.22, 0.62, Math.pow(q, 0.8)) * (0.85 + 0.3 * r());
    const yp = Math.min(P.soilY + (top - P.soilY) * lerp(0.42, 0.16, Math.pow(q, 0.8)) * (0.85 + 0.3 * r()), top - len * Math.cos(lean) * 0.8);
    const pb = V3(radial.x * rp, Math.max(P.soilY + 0.04, yp), radial.z * rp), b0 = V3(radial.x * P.soilR * 0.25 * r(), P.soilY - 0.01, radial.z * P.soilR * 0.25 * r());
    stems.add(tubeGeo(bezier2(b0, V3(lerp(b0.x, pb.x, 0.3), lerp(b0.y, pb.y, 0.7), lerp(b0.z, pb.z, 0.3)), pb, 7), 0.0045, 0.003, 4));
    leaves.add(tmpl[k], leafMatrix(pb, D, UP.clone().multiplyScalar(0.6).addScaledVector(radial, -1), f / K[k], (r() - 0.5) * 0.6), leafTint(r, 0.78, 1.08));
  }
  const ns = clamp(Math.round(3 * Math.sqrt(S.h / 1.12)), 1, 5), hoodL = clamp(0.13 * Math.pow(S.h / 1.12, 0.5), 0.03, 0.16);
  const hood = bladeTemplate(hoodL, hoodL * 0.66, { profile: spatheProfile, arc: -0.35, fold: 0.42, segL: 6, segW: 4 });
  const spadix = new THREE.CylinderGeometry(hoodL * 0.05, hoodL * 0.07, hoodL * 0.42, 6); spadix.translate(0, hoodL * 0.21, 0);
  for (let i = 0; i < ns; i++) {
    const phi = (i / ns) * Math.PI * 2 + r(), out = V3(Math.cos(phi), 0, Math.sin(phi)), y = H - hoodL * 0.97 - (i ? (H - P.soilY) * 0.12 * r() : 0);
    const tip = V3(out.x * Math.min(rx, rz) * (0.12 + 0.3 * r()), y, out.z * Math.min(rx, rz) * (0.12 + 0.3 * r())), b0 = V3(0, P.soilY - 0.01, 0);
    const stalk = bezier2(b0, V3(tip.x * 0.2, lerp(b0.y, y, 0.6), tip.z * 0.2), tip, 9);
    stems.add(tubeGeo(stalk, 0.0035, 0.0025, 4));
    const D = UP.clone().addScaledVector(out, 0.25).normalize();
    white.add(hood, leafMatrix(tip, D, out, 1, (r() - 0.5) * 0.3), [1, 1, 1]);
    cream.add(spadix, leafMatrix(tip.clone().addScaledVector(out, hoodL * 0.1).add(V3(0, hoodL * 0.08, 0)), UP.clone().addScaledVector(out, 0.3).normalize(), out, 1), [1, 1, 1]);
  }
  addBatch(g, stems, M('#3c5a34', { rough: 0.5 })); addBatch(g, leaves, texLeafMat('lance', o.leaf, 0.42));
  addBatch(g, white, M('#f3f3ee', { rough: 0.55, side: THREE.DoubleSide })); addBatch(g, cream, M('#e6dcb5', { rough: 0.8 }));
}

// ---------------------------------------------------------------- pothos

const HEART_C = cordate({ tip: 0.22, notch: 0.06, tipPow: 18 });
function heartTemplates(L, K) { return K.map(k => leafTemplate(L * k, L * k * 0.74, { bend: 0.18, fold: 0.14, wave: 0.01, base: HEART_C.ya, segL: 3, segW: 2 })); }
/** Leaves along a vine: alternate, short stalks, blades turned outward (from `centre`) and hanging a little. */
function vineLeaves(pts, { L, K, tmpl, batches, stalks, r, every, sizeFn, hang = 0.35, centre = null, s0 = 0, stalk = true }) {
  const path = pathAt(pts), n = Math.max(1, Math.round((path.total * (1 - s0)) / every));
  for (let j = 0; j < n; j++) {
    const u = (j + 0.5) / n, { p, t } = path.at(lerp(s0, 1, u)), [N, B] = perpFrame(t), side = j % 2 ? 1 : -1;
    let out = centre ? V3(p.x - centre.x, 0, p.z - centre.z) : N.clone().multiplyScalar(side);
    if (out.lengthSq() < 1e-6) out = N.clone(); out.normalize();
    const lat = V3().crossVectors(t, out).normalize().multiplyScalar(side);
    const D = out.clone().multiplyScalar(0.75).addScaledVector(lat, 0.5).addScaledVector(t, 0.25).add(V3(0, -hang, 0)).normalize();
    const f = sizeFn(u, p) * (0.85 + 0.3 * r()), k = nearest(K, f), pb = p.clone().addScaledVector(D, L * 0.12 * f);
    if (stalk) stalks.add(tubeGeo([p, pb], Math.min(0.0018, L * 0.022), Math.min(0.0014, L * 0.017), 3));
    const b = batches[Math.floor(r() * batches.length)];
    b.add(tmpl[k], leafMatrix(pb, D, out.clone().addScaledVector(UP, 0.5), f / K[k], (r() - 0.5) * 0.7), leafTint(r, 0.6, 0.94));
  }
}
const pothosMats = hex => [0, 1, 2].map(v => texLeafMat('heart', hex, 0.58, v));
/** A light-wood mid-century plant stand: a ring for the pot, four slim splayed legs, a cross-rail. Returns the ring height. */
function plantStand(g, hs, Rt, Rf, color) {
  const m = wood(color, { rough: 0.6 }), legR = clamp(Rt * 0.09, 0.008, 0.014);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(Rt, legR * 0.9, 6, 32), m); ring.rotation.x = Math.PI / 2; ring.position.y = hs - legR; g.add(ring);
  const feet = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a), foot = V3(c * Rf, 0, s * Rf);
    feet.push(foot); g.add(rod(m, legR, [c * Rt, hs, s * Rt], [foot.x, foot.y, foot.z], 8));
  }
  const yr = hs * 0.35, at = k => { const f = feet[k], tt = yr / hs; return [lerp(f.x, f.x * Rt / Rf, tt), yr, lerp(f.z, f.z * Rt / Rf, tt)]; };
  g.add(rod(m, legR * 0.8, at(0), at(2), 8), rod(m, legR * 0.8, at(1), at(3), 8));
  return hs;
}
/** Golden pothos as a bushy trailing mound, in a pot on the floor or (opts.stand) raised on a wooden stand, vines spilling down. */
function growPothos(S, E, o, g) {
  const r = rnd(9301 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2, stand = o.stand === true || o.stand === 'true';
  const hs = stand ? clamp(num(o.standH, H * 0.43), 0.1, H * 0.6) : 0, pg = new THREE.Group();
  const P = pot(pg, o, clamp(Math.min(E.w, E.d) * (stand ? 0.2 : 0.16), 0.04, 0.2), clamp(H * (stand ? 0.16 : 0.2), 0.05, 0.25));
  pg.position.y = hs; g.add(pg);
  if (stand) plantStand(g, hs, P.R + 0.006, Math.min(rx, rz) * 0.8, o.standColor || '#cdb892');
  const soilY = P.soilY + hs, L = clamp(0.125 * Math.pow(S.h / 1.1, 0.4), 0.03, 0.16), K = [1, 0.75, 0.5], tmpl = heartTemplates(L, K);
  const vines = new Batch(), stalks = new Batch(), lb = [new Batch(), new Batch(), new Batch()], all = [];
  const mound = Math.max(0.05, H - soilY - L * 0.45), floorY = stand ? 0.03 : 0.006, C = V3(0, soilY, 0);
  const ns = clamp(Math.round(26 * Math.sqrt(S.w / 0.7)), 8, 30);
  for (let i = 0; i < ns; i++) {
    const q = (i + 0.5) / ns, phi = i * GOLDEN + r() * 0.4, ex = V3(Math.cos(phi), 0, Math.sin(phi)), er = ellR(rx, rz, ex);
    const s0 = V3(ex.x * P.soilR * 0.4 * r(), soilY - 0.005, ex.z * P.soilR * 0.4 * r());
    if (q < 0.55) {                                                               // the mound: stems up and over
      const peak = V3(ex.x * er * lerp(0.05, 0.4, q * 1.8), soilY + mound * lerp(1, 0.55, q * 1.8) * (0.9 + 0.1 * r()), ex.z * er * lerp(0.05, 0.4, q * 1.8));
      const end = V3(ex.x * er * (0.72 + 0.26 * r()), soilY + mound * lerp(0.4, -0.1, r()) - (stand ? P.H * 0.9 * r() : 0), ex.z * er * (0.72 + 0.26 * r()));
      all.push({ pts: smooth([s0, peak, V3(lerp(peak.x, end.x, 0.65), lerp(peak.y, end.y, 0.25), lerp(peak.z, end.z, 0.65)), end], 8), s0: 0.1, hang: 0.25, w: 1.6 });
    } else {                                                                      // trailers: over the rim and down
      const rim = V3(ex.x * P.R * 1.08, soilY + 0.02, ex.z * P.R * 1.08), endY = lerp(floorY, soilY * 0.6, r() * r());
      const end = V3(ex.x * er * lerp(0.62, 0.95, r()), endY, ex.z * er * lerp(0.62, 0.95, r()));
      const mid = V3(lerp(rim.x, end.x, 0.55), lerp(rim.y, endY, 0.45), lerp(rim.z, end.z, 0.55));
      all.push({ pts: smooth([s0, rim, mid, end], 10), s0: 0.08, hang: 0.55, w: 0.9, trail: true });
    }
  }
  const wl = all.reduce((a, v) => a + pathAt(v.pts).total * v.w, 0), nLeaves = clamp(Math.round((stand ? 290 : 185) * Math.pow((S.w * S.h) / (0.71 * 1.12), 0.5)), stand ? 30 : 110, 300), every = wl / nLeaves;
  for (const v of all) {
    vines.add(tubeGeo(v.pts, Math.min(0.003, L * 0.03), Math.min(0.002, L * 0.02), 3));
    vineLeaves(v.pts, { L, K, tmpl, batches: lb, stalks, r, every: every / v.w, hang: v.hang, centre: C, s0: v.s0, stalk: !v.trail, sizeFn: (u, p) => lerp(0.6, 1, clamp((p.y - floorY) / (H - floorY), 0, 1)) * (u > 0.92 ? 0.6 : 1) });
  }
  addBatch(g, vines, M('#56703c', { rough: 0.7 })); addBatch(g, stalks, M('#56703c', { rough: 0.7 }));
  const mats = pothosMats(o.leaf); lb.forEach((b, i) => addBatch(g, b, mats[i]));
}
/** Golden pothos trained up three tan poles tied by a crossbar: leafy columns, a full mound on top, long vines trailing to the floor. */
function growPothosPole(S, E, o, g) {
  const r = rnd(9401 + o.seed * 7919);
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.19, 0.04, 0.22), clamp(H * 0.2, 0.05, 0.3));
  const poleTop = H - (H - P.soilY) * 0.14, poleR = clamp(0.0127 * Math.sqrt(S.h / 1.17), 0.004, 0.016), ring = clamp(P.soilR * 0.55, 0.02, 0.1);
  const poleM = wood(o.pole || '#b08d60', { rough: 0.85 }), poles = [];
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + (k * Math.PI * 2) / 3, b = V3(Math.cos(a) * ring, P.soilY - 0.06, Math.sin(a) * ring);
    poles.push(b); g.add(cyl(poleM, poleR, poleTop - b.y, b.x, b.y, b.z, poleR * 0.9, 10));
  }
  for (let k = 0; k < 3; k++) { const a = poles[k], b = poles[(k + 1) % 3], y = P.soilY + 0.05; g.add(rod(poleM, poleR * 0.55, [a.x, y, a.z], [b.x, y, b.z], 6)); }
  const L = clamp(0.165 * Math.pow(S.h / 1.17, 0.4), 0.04, 0.22), K = [1, 0.75, 0.55], tmpl = heartTemplates(L, K);
  const vines = new Batch(), stalks = new Batch(), lb = [new Batch(), new Batch(), new Batch()], all = [], C = V3(0, 0, 0);
  for (const b of poles) for (let v = 0; v < 3; v++) {                            // climbing vines spiral up each pole
    const pts = [], ph = r() * 6.28, turns = 1.2 + r() * 0.6, rr = poleR + 0.008;
    for (let k = 0; k <= 12; k++) { const t = k / 12, a = ph + t * turns * Math.PI * 2; pts.push(V3(b.x + Math.cos(a) * rr, lerp(P.soilY, poleTop - 0.02, t), b.z + Math.sin(a) * rr)); }
    all.push({ pts, s0: 0.1, hang: 0.05, w: 2.6 });
  }
  const crownY = poleTop - 0.04, nm = 17, nt = clamp(Math.round(5 * Math.sqrt(S.w / 0.76)), 3, 8);
  for (let i = 0; i < nm; i++) {                                                  // the mound: short vines arch out and over from the pole tops
    const phi = i * GOLDEN + r() * 0.5, ex = V3(Math.cos(phi), 0, Math.sin(phi)), er = ellR(rx, rz, ex);
    const s = poles[i % 3].clone().setY(crownY - 0.12 * r()), peak = V3(ex.x * er * 0.3, H - L * 0.5 - 0.05 * r(), ex.z * er * 0.3);
    const end = V3(ex.x * er * (0.7 + 0.28 * r()), lerp(crownY, P.soilY + 0.1, 0.15 + 0.6 * r()), ex.z * er * (0.7 + 0.28 * r()));
    all.push({ pts: smooth([s, peak, V3(lerp(peak.x, end.x, 0.7), lerp(peak.y, end.y, 0.3), lerp(peak.z, end.z, 0.7)), end], 8), s0: 0.05, hang: 0.3, w: 2.2 });
  }
  for (let i = 0; i < nt; i++) {                                                  // long trailers hang back down to the floor
    const phi = (i / nt) * Math.PI * 2 + r() * 0.6, ex = V3(Math.cos(phi), 0, Math.sin(phi)), er = ellR(rx, rz, ex);
    const s = poles[i % 3].clone().setY(crownY - 0.1 * r()), over = V3(ex.x * er * 0.55, crownY + 0.02, ex.z * er * 0.55);
    const end = V3(ex.x * er * (0.72 + 0.25 * r()), lerp(0.01, P.soilY, r() * r()), ex.z * er * (0.72 + 0.25 * r()));
    all.push({ pts: smooth([s, over, V3(ex.x * er * 0.68, lerp(crownY, end.y, 0.45), ex.z * er * 0.68), end], 10), s0: 0.25, hang: 0.65, w: 0.9 });
  }
  const wl = all.reduce((a, v) => a + pathAt(v.pts).total * v.w, 0), nLeaves = clamp(Math.round(285 * Math.pow((S.w * S.h) / (0.76 * 1.17), 0.5)), 30, 300), every = wl / nLeaves;
  for (const v of all) {
    vines.add(tubeGeo(v.pts, 0.0032, 0.002, 3));
    vineLeaves(v.pts, { L, K, tmpl, batches: lb, stalks, r, every: every / v.w, hang: v.hang, centre: C, s0: v.s0, sizeFn: (u, p) => lerp(0.5, 1, clamp(p.y / H, 0, 1)) * (u > 0.94 ? 0.65 : 1) });
  }
  addBatch(g, vines, M('#56703c', { rough: 0.7 })); addBatch(g, stalks, M('#56703c', { rough: 0.7 }));
  const mats = pothosMats(o.leaf); lb.forEach((b, i) => addBatch(g, b, mats[i]));
}

// ---------------------------------------------------------------- small pots: orchid, spider plant, tiny pots on a tray, kalanchoe, aloe

const strap = t => (t < 0.1 ? lerp(0.6, 1, t / 0.1) : t > 0.8 ? Math.pow((1 - t) / 0.2, 0.6) : 1);
const oblong = t => (t < 0.15 ? lerp(0.55, 1, Math.sin((t / 0.15) * Math.PI / 2)) : t > 0.75 ? Math.pow(Math.cos(((t - 0.75) / 0.25) * Math.PI / 2), 0.55) : 1);
/** Phalaenopsis: a few broad waxy leaves over the rim of a white cylinder, two wiry spikes arching out to a pink bloom. */
function growOrchid(S, E, o, g, r) {
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.d, 0.16) * 0.5, 0.02, 0.1), clamp(H * 0.29, 0.03, 0.18));
  const base = rgb(o.leaf), paint = (t, a) => scaleRgb(base, (0.66 + 0.18 * t) * (1 - 0.1 * Math.abs(a)));
  const L = clamp(P.R * 2.9, 0.06, 0.26), leaves = new Batch(), stems = new Batch(), bloom = new Batch();
  const tl = [0.8, 1.1].map(arc => bladeTemplate(L, L * 0.42, { profile: oblong, arc, fold: 0.3, segL: 7, segW: 2, colorFn: paint })), za = clamp(Math.asin(clamp(rz / L, 0, 1)), 0.15, 1.1);
  for (let i = 0; i < 5; i++) {                                                   // two-ranked: alternately left and right
    const side = i % 2 ? 1 : -1, a = (i % 4 < 2 ? 1 : -1) * za * (0.6 + 0.4 * r()), out = V3(side * Math.cos(a), 0, Math.sin(a)).normalize();
    const D = out.clone().multiplyScalar(0.9).addScaledVector(UP, 0.3 - i * 0.03).normalize(), f = lerp(0.8, 1, r()) * (i > 2 ? 0.88 : 1);
    leaves.add(tl[i % 2], leafMatrix(V3(0, P.soilY + 0.004 + i * 0.005, (r() - 0.5) * 0.01), D, UP, f, (r() - 0.5) * 0.3), leafTint(r, 0.85, 1.08));
  }
  const petal = bladeTemplate(0.035, 0.032, { profile: t => Math.sin(Math.PI * Math.pow(t, 0.8)), arc: -0.3, fold: 0.1, segL: 3, segW: 2 });
  const bud = new THREE.SphereGeometry(0.008, 6, 4);
  const spike = (pts, flower) => {
    stems.add(tubeGeo(pts, 0.0022, 0.0015, 4));
    const tip = pts[pts.length - 1], T = tip.clone().sub(pts[pts.length - 2]).normalize();
    if (!flower) { bloom.add(bud, new THREE.Matrix4().makeScale(1, 1.4, 1).setPosition(tip), [1, 1, 1]); return; }
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2, d = T.clone().multiplyScalar(0.2).add(V3(Math.cos(a), Math.sin(a) * 0.8, 0.6).normalize()).normalize(); bloom.add(petal, leafMatrix(tip, d, V3(0, 0, 1), 0.75 + 0.2 * r()), [1, 1, 1]); }
  };
  // one spike stands almost straight up on the left, the other climbs and loops over to the right like a question mark
  spike(smooth([V3(-0.006, P.soilY, 0), V3(-rx * 0.08, lerp(P.soilY, H, 0.5), 0), V3(-rx * 0.2, H - 0.01, rz * 0.1)], 12), false);
  spike(smooth([V3(0.006, P.soilY, 0), V3(rx * 0.12, lerp(P.soilY, H, 0.62), -rz * 0.1), V3(rx * 0.5, H - 0.005, -rz * 0.2), V3(rx * 0.86, lerp(P.soilY, H, 0.86), 0), V3(rx * 0.97, lerp(P.soilY, H, 0.74), rz * 0.2)], 20), true);
  addBatch(g, leaves, paintMat(0.3)); addBatch(g, stems, M('#6f6a55', { rough: 0.7 }));
  addBatch(g, bloom, M('#d98aa8', { rough: 0.55, side: THREE.DoubleSide }));
}
/** Chlorophytum 'Vittatum': a fountain of arching strap leaves, green-edged with a cream centre stripe, over a squat basket. */
function growSpider(S, E, o, g, r) {
  const H = E.h, rx = E.w / 2, rz = E.d / 2;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.24, 0.02, 0.12), clamp(H * 0.42, 0.03, 0.15));
  const green = rgb(o.leaf), cream = rgb('#eef0dc');
  const paint = (t, a) => { const c = Math.abs(a) < 0.25 ? cream : green; return scaleRgb(c, 0.8 + 0.2 * t); };
  const Lc = clamp((H - P.soilY) * 1.3, 0.04, 0.4), Lo = clamp(Math.max(rx, rz) * 1.25, 0.04, 0.4), L = Math.max(Lc, Lo), leaves = new Batch();
  const ARC = [0.7, 1.6, 2.5], tm = ARC.map(arc => bladeTemplate(L, L * 0.065, { profile: strap, arc, fold: 0.25, twist: 0.3, segL: 7, segW: 4, colorFn: paint }));
  const n = clamp(Math.round(44 * Math.sqrt((S.w * S.d) / (0.356 * 0.356))), 12, 52);
  for (let i = 0; i < n; i++) {
    const q = (i + 0.5) / n, phi = i * GOLDEN + r() * 0.3, radial = V3(Math.cos(phi), 0, Math.sin(phi));
    const lean = lerp(0.08, 1.25, Math.pow(q, 0.8)) + (r() - 0.5) * 0.15, D = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(radial, Math.sin(lean));
    const a = q < 0.3 ? 0 : q < 0.7 ? 1 : 2, f = (lerp(Lc, Lo, q) / L) * lerp(0.82, 1, r());
    leaves.add(tm[a], leafMatrix(V3(radial.x * P.soilR * 0.15, P.soilY + 0.006, radial.z * P.soilR * 0.15), D, radial.clone().multiplyScalar(-1).addScaledVector(UP, 0.3), f, (r() - 0.5) * 0.4), leafTint(r, 0.85, 1.08));
  }
  addBatch(g, leaves, paintMat(0.55));
}
/** Small succulents filling a radius R and height Hh: an echeveria rosette, a ribbed globe/column cactus, or a stiff aloe rosette. */
function miniSucculent(b, kind, x, y, z, R, Hh, r, col, Rz = R) {
  const sx = R / Math.max(R, Rz), sz = Rz / Math.max(R, Rz); R = Math.max(R, Rz);
  if (kind === 'cactus') {
    const ribs = 10, prof = [], Rc = Math.min(R, Hh * 0.6), cap = Math.min(Rc, Hh * 0.5);
    for (let k = 0; k <= 10; k++) { const y = (k / 10) * Hh; prof.push([Math.max(1e-4, y > Hh - cap ? Rc * Math.sqrt(Math.max(0, 1 - Math.pow((y - (Hh - cap)) / cap, 2))) : y < cap * 0.5 ? Rc * Math.sqrt(Math.max(0.2, 1 - Math.pow((cap * 0.5 - y) / (cap * 0.5), 2))) : Rc), y]); }
    const geo = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), ribs * 2), pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) { const seg = Math.round((Math.atan2(pos.getZ(i), pos.getX(i)) / (Math.PI * 2)) * ribs * 2), k = seg % 2 ? 0.86 : 1; pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); }
    geo.computeVertexNormals();
    const c = new THREE.Color().setRGB(...col), cols = []; for (let i = 0; i < pos.count; i++) cols.push(c.r, c.g, c.b);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    b.add(geo, new THREE.Matrix4().makeTranslation(x, y - Hh * 0.04, z), leafTint(r, 0.88, 1.1));
    return;
  }
  const spiky = kind === 'aloe', n = spiky ? 16 : 18;
  const Lr = spiky ? Math.hypot(R, Hh) * 0.95 : R * 1.02, e0 = spiky ? Math.acos(clamp(R / Lr, 0, 1)) : clamp(Math.atan2(Hh * 0.35, R), 0.15, 0.8), e1 = spiky ? Math.asin(clamp(Hh / Lr, 0.3, 0.99)) : 1.35;
  const prof = spiky ? (t => (t < 0.15 ? lerp(0.6, 1, t / 0.15) : Math.pow((1 - t) / 0.85, 0.9))) : (t => (t < 0.7 ? lerp(0.4, 1, t / 0.7) : Math.pow((1 - t) / 0.3, 0.6)));
  const tm = bladeTemplate(Lr, Lr * (spiky ? 0.22 : 0.5), { profile: prof, arc: spiky ? 0.12 : -0.4, fold: 0.45, segL: 3, segW: 2, colorFn: (t, a) => scaleRgb(col, 0.8 + 0.35 * t) });
  for (let j = 0; j < n; j++) {
    const s = j / (n - 1), psi = j * GOLDEN, radial = V3(Math.cos(psi) * sx, 0, Math.sin(psi) * sz).normalize();
    const elev = lerp(e0, e1, Math.pow(s, spiky ? 0.8 : 1.1)), f = lerp(1, spiky ? 0.6 : 0.3, Math.pow(s, 0.9));
    const D = radial.clone().multiplyScalar(Math.cos(elev)).addScaledVector(UP, Math.sin(elev));
    b.add(tm, leafMatrix(V3(x, y + s * Hh * 0.08, z), D, UP.clone().addScaledVector(radial, -0.6), f), leafTint(r, 0.88, 1.12));
  }
}
/** A row of tiny pots (square or terracotta) on a light-wood tray, or a pair of little white pots. */
function growPotRow(S, E, o, g, r) {
  const W = E.w, D = E.d, H = E.h, kind = o.pots || 'terracotta', tray = o.tray !== undefined ? o.tray !== false && o.tray !== 'false' : kind !== 'white';
  const n = clamp(Math.round(num(o.count, kind === 'white' ? 2 : 4)), 1, 8), ty = tray ? clamp(H * 0.1, 0.004, 0.012) : 0;
  if (tray) {
    const tm = wood('#c9b292', { rough: 0.7 }), lip = 0.005;
    g.add(box(tm, W, ty * 0.5, D, 0, 0, 0));
    for (const s of [-1, 1]) { g.add(box(tm, W, ty, lip, 0, 0, s * (D / 2 - lip / 2))); g.add(box(tm, lip, ty, D, s * (W / 2 - lip / 2), 0, 0)); }
  }
  const pitch = (W - 0.01) / n, pw = Math.min(pitch * 0.92, D - 0.01), ph = clamp(Math.min(H * (kind === 'white' ? 0.55 : 0.6), pw * (kind === 'white' ? 0.85 : 1.05)), 0.02, 0.09);
  const plants = new Batch(), sticks = new Batch(), sCol = rgb(o.leaf);
  const potMat = kind === 'square' ? null : kind === 'white' ? ceramic('#ecebe6') : surfaceMat('terracotta', '#be8961');
  const SQ = ['#4f5c53', '#262b29', '#6a786a', '#323a35'], HF = [1, 0.7, 0.85, 0.6];
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + 0.005 + pitch * (i + 0.5), y0 = ty * 0.5, kindP = ['cactus', 'echeveria', 'aloe', 'cactus', 'echeveria'][(i + (o.seed || 0)) % 5];
    let soilY = y0 + ph * 0.88, soilR = pw * 0.42;
    if (kind === 'square') {
      const pm = M(SQ[i % SQ.length], { rough: 0.55 }), wl = pw * 0.08, c = Math.SQRT1_2 * pw;           // a 4-sided lathe is a square pot
      const sq = latheMesh(pm, [[0, 0], [c * 0.94, 0], [c, ph * 0.06], [c, ph], [c - wl * 1.41, ph], [c - wl * 1.41, ph * 0.8]], 4); sq.rotation.y = Math.PI / 4; sq.position.set(x, y0, 0); g.add(sq);
      g.add(box(soilMat(), pw - wl * 2, 0.002, pw - wl * 2, x, soilY - 0.002, 0));
    } else {
      const R = pw / 2, rb = R * (kind === 'white' ? 0.9 : 0.74);
      g.add(latheT(potMat, [[0, 0], [rb, 0], [R * 0.95, ph * 0.78], [R, ph * 0.8], [R, ph], [R * 0.9, ph], [R * 0.88, ph * 0.88]], 20, kind === 'white' ? null : TILE.speck).translateX(x).translateY(y0));
      g.add(latheMesh(soilMat(), [[R * 0.88, ph * 0.87], [0, ph * 0.89]], 16).translateX(x).translateY(y0));
      soilR = R * 0.85;
    }
    const room = Math.max(0.01, H - soilY);
    if (kind === 'white' && i === 0) {                                            // a thin leafless stick plant
      for (let k = 0; k < 10; k++) { const a = r() * 6.28, top = V3(x + Math.cos(a) * soilR * 0.9, H - (k ? room * 0.35 * r() : 0), Math.sin(a) * soilR * 0.9); sticks.add(tubeGeo(bezier2(V3(x + Math.cos(a) * soilR * 0.2, soilY, Math.sin(a) * soilR * 0.2), V3(x + (top.x - x) * 0.3, lerp(soilY, top.y, 0.5), top.z * 0.3), top, 6), 0.0018, 0.0011, 3)); }
    } else {
      const Rp = Math.min(soilR * 1.05, pw * 0.5), Hh = room * (i === 0 ? 1 : HF[i % 4]) * (kindP === 'echeveria' && kind !== 'white' ? 0.6 : 1);
      miniSucculent(plants, kindP, x, soilY, 0, Rp, kindP === 'cactus' ? Math.min(Hh, Rp * 1.6) : Hh, r, kindP === 'cactus' ? mixRgb(sCol, [0.1, 0.2, 0.09], 0.65) : mixRgb(sCol, kindP === 'echeveria' ? [0.45, 0.55, 0.5] : [0.2, 0.32, 0.18], 0.35));
    }
  }
  addBatch(g, plants, paintMat(0.6)); addBatch(g, sticks, M('#7d9a5c', { rough: 0.7 }));
}
/** Kalanchoe in a clay pot on its saucer: a tight clump of fleshy round leaves under clusters of small yellow flowers. */
function growKalanchoe(S, E, o, g, r) {
  const H = E.h;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.45, 0.02, 0.1), clamp(H * 0.48, 0.03, 0.12));
  const room = H - P.soilY, leafC = rgb(o.leaf), L = clamp(room * 0.3, 0.008, 0.04);
  // fleshy, cupped, scalloped round leaves in opposite pairs, packed into a dome
  const tl = bladeTemplate(L * 1.1, L * 0.95, { profile: t => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.5) * (1 + 0.06 * Math.sin(t * 28)), arc: -0.45, fold: 0.28, segL: 4, segW: 2, colorFn: (t, a) => scaleRgb(leafC, 0.85 + 0.3 * t) });
  const leaves = new Batch(), stems = new Batch(), flowers = new Batch(), flower = new THREE.IcosahedronGeometry(1, 0);
  const ns = 9;
  for (let s = 0; s < ns; s++) {
    const a = s * GOLDEN, q = s / ns, rr = P.soilR * (0.15 + 0.6 * Math.sqrt(q));
    const top = V3(Math.cos(a) * rr * 1.25, P.soilY + room * lerp(0.62, 0.42, q) * (0.9 + 0.2 * r()), Math.sin(a) * rr * 1.25);
    const pts = [V3(Math.cos(a) * rr * 0.3, P.soilY, Math.sin(a) * rr * 0.3), top]; stems.add(tubeGeo(pts, 0.0022, 0.0016, 3));
    const pairs = 4;
    for (let k = 0; k < pairs; k++) {
      const u = lerp(0.2, 0.98, k / (pairs - 1)), p = pts[0].clone().lerp(top, u), ang = a + k * Math.PI / 2 + r() * 0.4, side = V3(Math.cos(ang), 0, Math.sin(ang));
      for (const sg of [-1, 1]) leaves.add(tl, leafMatrix(p, side.clone().multiplyScalar(sg).addScaledVector(UP, lerp(0.1, 0.8, u)).normalize(), UP, lerp(1, 0.7, u) * (0.85 + 0.3 * r()), (r() - 0.5) * 0.4), leafTint(r, 0.8, 1.1));
    }
    if (s < 6) for (let k = 0; k < 7; k++) { const fs = clamp(room * 0.045, 0.002, 0.006), p = top.clone().add(V3((r() - 0.5) * fs * 5, room * 0.16 + r() * fs * 2, (r() - 0.5) * fs * 5)); p.y = Math.min(p.y, H - fs); flowers.add(flower, new THREE.Matrix4().makeScale(fs, fs * 0.6, fs).setPosition(p), [1, 1, 1]); }
  }
  addBatch(g, leaves, paintMat(0.38)); addBatch(g, stems, M('#5f7a45', { rough: 0.7 })); addBatch(g, flowers, M('#e9cf4a', { rough: 0.5 }));
}
/** Haworthia / small aloe: a stiff spiky rosette in a tapered concrete pot. */
function growAloe(S, E, o, g, r) {
  const H = E.h;
  const P = pot(g, o, clamp(Math.min(E.w, E.d) * 0.4, 0.02, 0.1), clamp(H * 0.56, 0.03, 0.14));
  const b = new Batch(); miniSucculent(b, 'aloe', 0, P.soilY - 0.003, 0, E.w / 2, H - P.soilY, r, rgb(o.leaf), E.d / 2);
  addBatch(g, b, paintMat(0.45));
}

// ---------------------------------------------------------------- registry

function plant({ type, label, size, leaf, planter, planterColor = NATURAL[planter], mount = 'floor', grow, kinds = KINDS, colors = null, options = {} }) {
  const def = { kind: planter, color: planterColor };
  register({
    type, label, category: 'Plants', mount, size,
    colors: colors || { leaf, planter: planterColor },
    options: { planter: kinds, ...options },
    build(S, opts) {
      const o = { ...opts, ...planterOpts(opts, def, kinds), leaf: isHex(opts.leaf) ? opts.leaf : leaf, seed: Number.isFinite(+opts.seed) ? Math.abs(Math.round(+opts.seed)) % 9973 : 0 };
      return fitPlant(S, E => { const g = new THREE.Group(); grow(S, E, o, g); return g; });
    },
  });
}

plant({ type: 'fiddle-leaf-fig', label: 'Fiddle-leaf fig', size: { w: 0.9, d: 0.9, h: 2.0 }, leaf: '#3c6234', planter: 'basket', grow: growFiddle });
plant({ type: 'monstera', label: 'Monstera', size: { w: 1.1, d: 1.1, h: 1.2 }, leaf: '#35602f', planter: 'basket', grow: growMonstera });
plant({ type: 'bird-of-paradise', label: 'Bird of paradise', size: { w: 0.9, d: 0.9, h: 1.8 }, leaf: '#44703a', planter: 'ceramic', grow: growBird });
plant({ type: 'rubber-tree', label: 'Rubber tree', size: { w: 0.8, d: 0.8, h: 1.9 }, leaf: '#2c4a2a', planter: 'basket', grow: growRubber, options: { style: ['bush', 'tree'] } });
plant({ type: 'dracaena', label: 'Dracaena', size: { w: 0.6, d: 0.6, h: 1.6 }, leaf: '#2f5a2c', planter: 'ceramic', grow: growDracaena, options: { style: ['cane', 'compacta'] } });
plant({ type: 'euphorbia', label: 'Euphorbia (candelabra)', size: { w: 0.4, d: 0.4, h: 1.3 }, leaf: '#33553a', planter: 'ceramic', grow: growEuphorbia });
plant({ type: 'olive-tree', label: 'Olive tree', size: { w: 0.9, d: 0.9, h: 1.9 }, leaf: '#5f7352', planter: 'ceramic', planterColor: '#2b2b2c', grow: growOlive });
plant({ type: 'snake-plant', label: 'Snake plant', size: { w: 0.4, d: 0.4, h: 0.9 }, leaf: '#2f5233', planter: 'ceramic', grow: growSnake });
plant({ type: 'small-pot', label: 'Small potted plant', size: { w: 0.14, d: 0.14, h: 0.17 }, leaf: '#7fa08a', planter: 'ceramic', mount: 'surface', grow: growSmallPot, options: { style: ['succulent', 'herb', 'orchid', 'spider', 'row', 'kalanchoe', 'aloe'], pots: ['terracotta', 'square', 'white'] } });
plant({ type: 'branch-vase', label: 'Vase with branches', size: { w: 0.5, d: 0.45, h: 0.9 }, leaf: '#7a6453', planter: 'glass', mount: 'surface', grow: growBranchVase, kinds: VASE_KINDS, colors: { branch: '#7a6453', planter: NATURAL.glass } });
plant({ type: 'ficus-audrey', label: "Ficus 'Audrey'", size: { w: 1.07, d: 1.02, h: 1.83 }, leaf: '#4a6248', planter: 'wicker', planterColor: '#d2a97c', grow: growAudrey, options: { form: ['standard', 'young'] } });
plant({ type: 'peace-lily', label: 'Peace lily', size: { w: 0.66, d: 0.66, h: 1.12 }, leaf: '#22382a', planter: 'ceramic', planterColor: '#dddbd5', grow: growPeaceLily });
plant({ type: 'pothos-pole', label: 'Pothos on moss poles', size: { w: 0.76, d: 0.66, h: 1.17 }, leaf: '#3f6a38', planter: 'ceramic', planterColor: '#c9c9c4', grow: growPothosPole, colors: { leaf: '#3f6a38', planter: '#c9c9c4', pole: '#b08d60' } });
plant({ type: 'pothos', label: 'Trailing pothos', size: { w: 0.71, d: 0.56, h: 1.12 }, leaf: '#4d7148', planter: 'ceramic', grow: growPothos, options: { stand: [false, true] } });
