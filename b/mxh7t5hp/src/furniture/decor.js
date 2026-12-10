// Decor: screen, mirrors, wall art, rugs and the small appliances seen in the Hawthorne flyer.
// Builder convention (see catalog.js): origin at footprint centre, y = 0 at the base, front faces +Z, metres.
// Wall-mounted pieces are thin in Z with their back on the wall side (-Z).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { register } from './catalog.js';
import { M, wood, fabric, leather, metal, box, cyl, rod, rnd } from './parts.js';

const HAS_DOM = typeof document !== 'undefined';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const V2 = (x, y) => new THREE.Vector2(x, y);

// ---------------------------------------------------------------- local helpers

const texCache = new Map();
/** Cached canvas texture (browser only; returns null in Node so materials fall back to flat colour). */
function canvasTex(key, w, h, draw, { repeat = null, wrap = true } = {}) {
  if (!HAS_DOM) return null;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  texCache.set(key, t);
  return t;
}

/** Hex colour scaled in brightness (k < 1 darker, k > 1 lighter). */
function shade(hex, k) { const c = new THREE.Color(hex); c.multiplyScalar(k); return '#' + c.getHexString(); }

/** Light rounded box (seg 2 = 300 triangles; the shared rbox uses 972). (x, z) centre, y bottom. */
function rb(mat, w, h, d, r, x = 0, y = 0, z = 0, seg = 2) {
  const rr = Math.max(0.0005, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, rr), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}
function ball(mat, r, x, y, z, ws = 10, hs = 8) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), mat); m.position.set(x, y, z); return m; }
function lathe(mat, profile, seg = 32) { return new THREE.Mesh(new THREE.LatheGeometry(profile.map(p => V2(Math.max(1e-5, p[0]), p[1])), seg), mat); }
function torus(mat, R, r, radial = 6, tubular = 32) { return new THREE.Mesh(new THREE.TorusGeometry(R, r, radial, tubular), mat); }

function dedupe(pts) {
  const out = [];
  for (const p of pts) if (!out.length || out[out.length - 1].distanceTo(p) > 1e-6) out.push(p);
  if (out.length > 1 && out[0].distanceTo(out[out.length - 1]) < 1e-6) out.pop();
  return out;
}
function ccw(pts) { const p = dedupe(pts); return THREE.ShapeUtils.isClockWise(p) ? p.reverse() : p; }
/** Rounded rectangle outline centred on (cx, cy), counter-clockwise. */
function rrectPts(w, h, r, cx = 0, cy = 0, seg = 5) {
  r = clamp(r, 0, Math.min(w, h) / 2 - 1e-5);
  const pts = [];
  const corners = [[w / 2 - r, -h / 2 + r, -Math.PI / 2], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, Math.PI / 2], [-w / 2 + r, -h / 2 + r, Math.PI]];
  for (const [x, y, a0] of corners) {
    if (r < 1e-5) { pts.push(V2(cx + x, cy + y)); continue; }
    for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI / 2; pts.push(V2(cx + x + Math.cos(a) * r, cy + y + Math.sin(a) * r)); }
  }
  return dedupe(pts);
}
function ellipsePts(rx, ry, cx = 0, cy = 0, n = 64) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push(V2(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry)); }
  return pts;
}
/** Offsets a counter-clockwise outline inwards by `dist` (negative = outwards), mitring corners. */
function insetPts(pts, dist) {
  const n = pts.length, out = [];
  const normal = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
  for (let i = 0; i < n; i++) {
    const p = pts[i], n1 = normal(pts[(i + n - 1) % n], p), n2 = normal(p, pts[(i + 1) % n]);
    let mx = n1[0] + n2[0], my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    const k = dist / Math.max(0.35, mx * n1[0] + my * n1[1]);
    out.push(V2(p.x + mx * k, p.y + my * k));
  }
  return out;
}
/** Extrudes an outline (with optional holes) along +Z from 0 to `depth`. `bevel` eases the front and back edges without growing the outline. */
function extrude(outer, holes, depth, bevel = 0, bevelSegments = 2) {
  const b = Math.max(0, Math.min(bevel, depth / 2 - 1e-4));
  const shape = new THREE.Shape(outer);
  for (const h of holes || []) shape.holes.push(new THREE.Path(h));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(1e-4, depth - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments, steps: 1, curveSegments: 4 });
  geo.translate(0, 0, b);
  return geo;
}
/** Same, laid flat: outline in the XZ plane (outline y -> -z), thickness rising from y = 0. */
function slab(outer, holes, thick, bevel = 0) { const g = extrude(outer, holes, thick, bevel); g.rotateX(-Math.PI / 2); return g; }

/** Skin through closed rings of Vector3 (all the same length). */
function loft(rings, capFirst = false) {
  const n = rings[0].length, pos = [], uv = [], idx = [];
  rings.forEach((ring, i) => { for (let j = 0; j <= n; j++) { const p = ring[j % n]; pos.push(p.x, p.y, p.z); uv.push(j / n, i / (rings.length - 1)); } });
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const a = i * (n + 1) + j, b = a + 1, c = a + n + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  if (capFirst) {
    const c0 = pos.length / 3, ctr = rings[0].reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / n);
    pos.push(ctr.x, ctr.y, ctr.z); uv.push(0.5, 0.5);
    for (let j = 0; j < n; j++) { const p = rings[0][j]; pos.push(p.x, p.y, p.z); uv.push(0.5 + p.x, 0.5 + p.z); }
    for (let j = 0; j < n; j++) idx.push(c0, c0 + 1 + ((j + 1) % n), c0 + 1 + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const nor = g.attributes.normal;                       // weld the normals across the u seam
  for (let i = 0; i < rings.length; i++) {
    const a = i * (n + 1), b = a + n;
    const v = new THREE.Vector3(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize();
    nor.setXYZ(a, v.x, v.y, v.z); nor.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}
const MIRROR = () => M('#dfe7ea', { rough: 0.03, metal: 1 });

// ---------------------------------------------------------------- TV

function buildTV({ w, d, h }, o) {
  const g = new THREE.Group();
  const stand = o.stand === true || o.stand === 'true' || o.stand === 1 || o.style === 'stand';
  const lift = stand ? clamp(h * 0.085, 0.025, 0.09) : 0;       // gap under the panel when it sits on its foot
  const ph = h - lift;
  const T = stand ? Math.min(d, 0.065) : d;                      // thickness of the set itself
  const glassT = Math.min(0.002, T * 0.1);
  const sl = clamp(T * 0.45, 0.003, 0.03);                       // slim edge: glass + bezel sandwich
  const bz = clamp(w * 0.005, 0.003, 0.012), chin = bz * 1.9;
  const zf = T / 2 - glassT;                                     // front of the bezel
  const shell = M('#0f0f11', { rough: 0.42, metal: 0.55 });
  g.add(rb(shell, w, ph, sl, 0.004, 0, lift, zf - sl / 2));
  const hd = T - glassT - sl;                                    // rear electronics housing, lower two thirds
  if (hd > 0.002) g.add(rb(M('#19191b', { rough: 0.78 }), w * 0.66, ph * 0.6, hd + 0.004, Math.min(0.02, hd * 0.6), 0, lift + ph * 0.07, -T / 2 + (hd + 0.004) / 2));
  // glossy screen, proud of the bezel by the glass thickness
  g.add(box(M('#050608', { rough: 0.07, metal: 0.4 }), w - 2 * bz, ph - bz - chin, glassT, 0, lift + chin, zf + glassT / 2));
  g.add(box(M('#2c2d31', { rough: 0.3, metal: 0.8 }), w * 0.03, chin * 0.32, glassT * 0.6, 0, lift + chin * 0.34, zf + glassT * 0.3));
  if (stand) {
    const foot = metal('black'), bt = clamp(h * 0.012, 0.005, 0.012), nd = Math.min(0.028, Math.max(0.006, hd));
    g.add(rb(foot, w * 0.4, bt, d, 0.004, 0, 0, 0));                                             // floor plate uses the full depth
    g.add(rb(foot, w * 0.1, lift + ph * 0.2, nd, 0.004, 0, bt * 0.5, -T / 2 + nd / 2));          // neck into the rear housing
    g.add(rb(foot, w * 0.16, bt * 1.6, Math.min(d, T + 0.04), 0.003, 0, bt * 0.6, 0));           // raised boss where the neck lands
  }
  return g;
}

// ---------------------------------------------------------------- mirrors

function buildFloorMirror({ w, d, h }, o) {
  const g = new THREE.Group();
  const t = clamp(Math.min(w, h) * 0.03, 0.01, Math.min(0.035, d * 0.6));      // frame depth
  // Lean: solve the tilt so the leaning slab exactly fills depth d and height h.
  const f = a => (h - t * Math.sin(a)) * Math.tan(a) + t * Math.cos(a) - d;
  let lo = 0, hi = 0.5;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; }
  const th = (lo + hi) / 2, L = (h - t * Math.sin(th)) / Math.cos(th);
  const fw = clamp(w * 0.022, 0.01, 0.03);                                     // frame face width
  const tilt = new THREE.Group(); tilt.rotation.x = -th;                       // top leans back to the wall (-Z)
  const fr = new THREE.Mesh(extrude(rrectPts(w, L, 0.005, 0, L / 2), [rrectPts(w - 2 * fw, L - 2 * fw, 0.002, 0, L / 2)], t, Math.min(0.0025, t * 0.2)), o.finish === 'painted' ? M(o.frame, { rough: 0.42, metal: 0.1 }) : M(o.frame, { rough: 0.3, metal: 0.7 }));   // 'painted': powder-coated frame
  fr.position.z = -t; tilt.add(fr);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * fw + 0.004, L - 2 * fw + 0.004), MIRROR());
  glass.position.set(0, L / 2, -Math.min(0.006, t * 0.3)); tilt.add(glass);
  tilt.add(box(M('#35353a', { rough: 0.9 }), w - 0.006, L - 0.006, t * 0.5, 0, 0.003, -t * 0.74));   // backing board
  g.add(tilt);
  return g;
}

const PEBBLE = [[0.0, 0.50], [0.07, 0.83], [0.30, 1.0], [0.60, 0.94], [0.86, 0.74], [1.0, 0.46], [0.90, 0.20], [0.64, 0.04], [0.32, 0.0], [0.07, 0.17]];
/** Mirror outline in real units: x in [-w/2, w/2], y in [0, h], counter-clockwise. */
function mirrorOutline(style, w, h) {
  if (style === 'round') return ellipsePts(w / 2, h / 2, 0, h / 2, 72);
  if (style === 'arch') {
    const ry = Math.min(w / 2, h * 0.6), pts = [V2(-w / 2, 0), V2(w / 2, 0)];
    for (let i = 0; i <= 28; i++) { const a = (i / 28) * Math.PI; pts.push(V2(Math.cos(a) * w / 2, h - ry + Math.sin(a) * ry)); }
    return ccw(pts);
  }
  // pebble: asymmetric organic outline, full and round on the left, tapering to a blunt nose on the right
  const curve = new THREE.CatmullRomCurve3(PEBBLE.map(p => new THREE.Vector3(p[0], p[1], 0)), true, 'centripetal');
  const raw = curve.getPoints(88).slice(0, 88), bb = new THREE.Box2().setFromPoints(raw.map(p => V2(p.x, p.y)));
  return ccw(raw.map(p => V2(((p.x - bb.min.x) / (bb.max.x - bb.min.x) - 0.5) * w, ((p.y - bb.min.y) / (bb.max.y - bb.min.y)) * h)));
}
const MIRROR_STYLES = ['pebble', 'arch', 'round', 'crescent'];
/** Wall mirror. opts: style, frame (colour), finish 'metal' (thin gilt band, default) | 'wood' (thick rounded solid-wood rim), rim (face width, m).
 *  'crescent' is a round mirror whose wood ring swells from a thin top to a deep lip at the bottom (the owners' entry mirror). */
function buildWallMirror({ w, d, h }, o) {
  const g = new THREE.Group();
  const style = MIRROR_STYLES.includes(o.style) ? o.style : 'pebble';
  const woody = o.finish === 'wood' || style === 'crescent';
  const fw = Number(o.rim) > 0 ? Number(o.rim) : woody ? clamp(Math.min(w, h) * 0.034, 0.012, 0.04) : clamp(Math.min(w, h) * 0.02, 0.006, 0.018);
  const outer = mirrorOutline(style === 'crescent' ? 'round' : style, w, h);
  const inner = style === 'crescent' ? ellipsePts(w / 2 - 2 * fw, h / 2 - 2 * fw, 0, h / 2 + fw, 72) : insetPts(outer, fw);
  const bev = woody ? Math.min(fw * 0.42, d * 0.4) : Math.min(0.003, d * 0.18);
  const mat = woody ? wood(o.frame, { rough: 0.42, clearcoat: 0.08 }) : M(o.frame, { rough: 0.28, metal: 0.9 });
  const frame = new THREE.Mesh(extrude(outer, [inner], d, bev, woody ? 4 : 2), mat);
  frame.position.z = -d / 2; g.add(frame);
  const glass = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(insetPts(inner, -Math.min(0.004, bev * 0.6 + 0.0015))), 4), MIRROR());
  glass.position.z = woody ? -d / 2 + d * 0.45 : d / 2 - Math.min(0.006, d * 0.25); g.add(glass);
  const back = new THREE.Mesh(extrude(insetPts(inner, -fw * 0.5), null, d * (woody ? 0.4 : 0.5)), M('#2c2c2e', { rough: 0.9 }));
  back.position.z = -d / 2 + 0.0004; g.add(back);
  if (style === 'crescent') {                                                  // the deep bottom of the ring reads as a little ledge
    const lw = w * 0.36, lt = Math.min(0.006, fw * 0.3), ly = h / 2 + fw - (h / 2 - 2 * fw) + lt * 0.2;
    const ledge = new THREE.Mesh(new THREE.CylinderGeometry(lw / 2, lw / 2, lt, 24, 1, false, 0, Math.PI), mat);
    ledge.scale.set(Math.min(1, (d * 0.55) / (lw / 2)), 1, 1); ledge.rotation.y = -Math.PI / 2; ledge.position.set(0, ly, -d / 2 + d * 0.45);
    g.add(ledge);
  }
  return g;
}

// ---------------------------------------------------------------- geometric mirror (moved from extras.js)

/** Brushed / antiqued brass: horizontal brush streaks over soft mottling. Tints with the material colour. */
function brassMat(hex, { rough = 0.36, metal: mt = 0.85 } = {}) {
  const map = canvasTex('brass', 256, 256, (c, W, H) => {
    const r = rnd(612); c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 46; i++) {
      const x = r() * W, y = r() * H, rad = 20 + r() * 70, a = r() * 0.16, col = r() < 0.55 ? '40,40,40' : '255,255,255';
      for (const ox of [-W, 0, W]) { const gr = c.createRadialGradient(x + ox, y, 0, x + ox, y, rad); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); c.fillStyle = gr; c.fillRect(x + ox - rad, y - rad, 2 * rad, 2 * rad); }
    }
    for (let i = 0; i < 1300; i++) { const y = r() * H, x = r() * W, l = 30 + r() * 220; c.fillStyle = `rgba(${r() < 0.5 ? '20,20,20' : '255,255,255'},${0.03 + r() * 0.1})`; c.fillRect(x, y, l, 0.5 + r() * 1.3); c.fillRect(x - W, y, l, 0.5 + r() * 1.3); }
  }, { repeat: [3, 3] });
  return M(hex, { rough, metal: mt, map });
}
/** One sheet of clear mirror in a thin brass edge, with two brass-tinted triangles cut into the right-hand corners and a
 *  hairline seam across the middle. opts: frame (edge colour), tint (triangle colour), top [fraction along the top edge where the
 *  top triangle starts, fraction down the right edge where it ends], bottom [fraction along the bottom edge, fraction up the right edge], seam. */
function buildGeoMirror({ w, d, h }, o) {
  const g = new THREE.Group();
  const fw = clamp(Math.min(w, h) * 0.016, 0.004, 0.012);
  const a = w / 2 - fw, y0 = fw, y1 = h - fw;
  const [tx, ty] = Array.isArray(o.top) ? o.top : [0.2, 0.4], [bx, by] = Array.isArray(o.bottom) ? o.bottom : [0.06, 0.45];
  const xt = lerp(-a, a, tx), yt = lerp(y1, y0, ty), xb = lerp(-a, a, bx), yb = lerp(y0, y1, by);
  const edge = brassMat(o.frame, { rough: 0.3, metal: 0.9 });
  const frame = new THREE.Mesh(extrude(rrectPts(w, h, 0, 0, h / 2), [rrectPts(2 * a, y1 - y0, 0, 0, h / 2)], d, Math.min(0.0015, d * 0.1)), edge);
  frame.position.z = -d / 2; g.add(frame);
  g.add(box(M('#2a2a2c', { rough: 0.9 }), w - 0.004, h - 0.004, d * 0.55, 0, 0.002, -d / 2 + d * 0.275 + 0.0004));   // backing board
  const zg = d / 2 - Math.min(0.004, d * 0.2);
  const sheet = (pts, mat, dz = 0) => { const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(ccw(pts.map(p => V2(...p)))), 1), mat); m.position.z = zg + dz; g.add(m); };
  sheet([[-a, y0], [xb, y0], [a, yb], [a, yt], [xt, y1], [-a, y1]], MIRROR());
  const tint = brassMat(o.tint, { rough: 0.3, metal: 0.92 });
  sheet([[xb, y0], [a, y0], [a, yb]], tint, 0.0004); sheet([[xt, y1], [a, yt], [a, y1]], tint, 0.0004);
  // bevelled joints: a hairline of edge metal along each diagonal and a faint seam across the glass
  const line = (x1, yA, x2, yB, mat, t) => { const L = Math.hypot(x2 - x1, yB - yA), m = new THREE.Mesh(new THREE.BoxGeometry(L, t, 0.0012), mat); m.position.set((x1 + x2) / 2, (yA + yB) / 2, zg + 0.0006); m.rotation.z = Math.atan2(yB - yA, x2 - x1); g.add(m); };
  line(xb, y0, a, yb, edge, 0.0022); line(xt, y1, a, yt, edge, 0.0022);
  const ys = lerp(y0, y1, Number.isFinite(o.seam) ? o.seam : 0.53);
  if (ys > yb && ys < yt) line(-a, ys, a, ys, M('#9aa3a6', { rough: 0.2, metal: 0.6 }), 0.0014);
  return g;
}

// ---------------------------------------------------------------- wall art

const SEPIA = [[12, 10, 8], [66, 49, 36], [146, 118, 89], [212, 194, 166], [247, 241, 230]];
function sepia(b) {
  const t = clamp(b, 0, 1) * (SEPIA.length - 1), i = Math.min(SEPIA.length - 2, Math.floor(t)), f = t - i;
  return SEPIA[i].map((v, k) => Math.round(v + (SEPIA[i + 1][k] - v) * f));
}
/** Black-and-white (warm sepia) lion portrait in profile, facing left, lit from the front. */
function drawLion(c, W, H) {
  const r = rnd(7741);
  c.fillStyle = '#0a0908'; c.fillRect(0, 0, W, H);
  // Framed tight, as in the owners' print: the head fills the panel, nose near the left edge, mane running off the right and bottom.
  const s = Math.min(W / 0.75, H) * 1.09, ox = 0.12 * W - 0.09 * s, oy = (H - s) / 2 + 0.01 * H, px = s / 1024;
  const X = u => ox + u * s, Y = v => oy + v * s;                              // lion space: u 0..0.75, v 0..1
  const F = [0.30, 0.42];                                                      // centre of the face
  const light = (u, v) => clamp(1.08 - 1.55 * Math.hypot(u - 0.25, (v - 0.36) * 0.8), 0, 1);
  const hair = (u, v, ang, len, wob, b, a, lw) => {
    const [R, G, B] = sepia(b), dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
    c.strokeStyle = `rgba(${R},${G},${B},${a})`; c.lineWidth = Math.max(0.6, lw * px);
    c.beginPath(); c.moveTo(X(u), Y(v));
    c.bezierCurveTo(X(u + dx * len * 0.33 + nx * wob), Y(v + dy * len * 0.33 + ny * wob), X(u + dx * len * 0.66 - nx * wob * 0.7), Y(v + dy * len * 0.66 - ny * wob * 0.7), X(u + dx * len), Y(v + dy * len));
    c.stroke();
  };
  c.lineCap = 'round';
  // Mane: hair grows away from the face and falls. Dark broad underlayer first, fine light strands on top.
  const mane = (count, lwMin, lwMax, bGain, aMin, aMax, rMin, rMax) => {
    for (let i = 0; i < count; i++) {
      const th = lerp(-2.05, 2.55, r()), rho = lerp(rMin, rMax, Math.pow(r(), 0.8));
      const u = F[0] + Math.cos(th) * rho * 0.95, v = F[1] + Math.sin(th) * rho * 1.12;
      if (u < -0.05 || u > 0.8 || v < -0.05 || v > 1.05) { r(); r(); r(); r(); continue; }
      let dx = Math.cos(th), dy = Math.sin(th) + 0.55 + rho * 1.3;                 // outward, then gravity takes over
      if (th < -0.6) dx += 0.9;                                                    // crown sweeps back over the skull
      const ang = Math.atan2(dy, dx) + (r() - 0.5) * 0.5;
      const b = light(u, v) * bGain * (0.55 + 0.6 * r());
      hair(u, v, ang, lerp(0.06, 0.2, r()), (r() - 0.5) * 0.045, b, lerp(aMin, aMax, r()), lerp(lwMin, lwMax, r()));
    }
  };
  mane(1700, 3, 8, 0.42, 0.3, 0.6, 0.1, 0.66);
  mane(3000, 0.9, 2.4, 0.8, 0.3, 0.7, 0.12, 0.64);
  // Ear, half buried in the mane
  c.fillStyle = `rgb(${sepia(0.42)})`; c.beginPath(); c.ellipse(X(0.405), Y(0.232), 0.05 * s, 0.058 * s, -0.25, 0, 7); c.fill();
  c.fillStyle = 'rgba(20,14,10,0.85)'; c.beginPath(); c.ellipse(X(0.402), Y(0.243), 0.03 * s, 0.038 * s, -0.25, 0, 7); c.fill();
  for (let i = 0; i < 90; i++) { const a = lerp(-2.9, 0.2, r()); hair(0.405 + Math.cos(a) * 0.046, 0.232 + Math.sin(a) * 0.054, a + 2.2 + r() * 0.8, 0.03 + r() * 0.03, 0.004, 0.55 + r() * 0.4, 0.6, 1.3); }
  // Face mass
  const face = new Path2D();
  const q = (cx, cy, x, y) => face.quadraticCurveTo(X(cx), Y(cy), X(x), Y(y));
  face.moveTo(X(0.345), Y(0.205));
  q(0.27, 0.245, 0.228, 0.325); q(0.2, 0.37, 0.165, 0.42); q(0.125, 0.455, 0.1, 0.487); q(0.086, 0.51, 0.104, 0.535);
  q(0.116, 0.56, 0.118, 0.585); q(0.114, 0.605, 0.13, 0.617); q(0.124, 0.645, 0.146, 0.672); q(0.19, 0.715, 0.27, 0.708);
  q(0.365, 0.69, 0.4, 0.58); q(0.44, 0.42, 0.415, 0.29); q(0.395, 0.215, 0.345, 0.205);
  face.closePath();
  const grad = c.createRadialGradient(X(0.17), Y(0.47), 0.02 * s, X(0.25), Y(0.45), 0.33 * s);
  grad.addColorStop(0, `rgb(${sepia(0.74)})`); grad.addColorStop(0.45, `rgb(${sepia(0.55)})`); grad.addColorStop(1, `rgb(${sepia(0.2)})`);
  c.fillStyle = grad; c.fill(face);
  c.save(); c.clip(face);
  const soft = (u, v, rad, rgba, sx = 1) => {
    c.save(); c.translate(X(u), Y(v)); c.scale(sx, 1);
    const gr = c.createRadialGradient(0, 0, 0, 0, 0, rad * s); gr.addColorStop(0, rgba); gr.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'));
    c.fillStyle = gr; c.fillRect(-rad * s, -rad * s, 2 * rad * s, 2 * rad * s); c.restore();
  };
  soft(0.278, 0.398, 0.07, 'rgba(20,14,9,0.8)');           // eye socket
  soft(0.215, 0.455, 0.05, 'rgba(24,16,11,0.55)', 1.6);    // dark run from the eye down the side of the nose
  soft(0.345, 0.63, 0.14, 'rgba(16,11,7,0.7)');            // under the cheekbone
  soft(0.2, 0.635, 0.05, 'rgba(18,12,8,0.5)', 2.2);        // shadow under the lip
  soft(0.38, 0.3, 0.1, 'rgba(18,12,8,0.45)');              // temple falling away from the light
  soft(0.155, 0.572, 0.05, 'rgba(250,246,238,0.5)', 1.3);  // whisker pad
  soft(0.19, 0.405, 0.035, 'rgba(244,236,222,0.4)', 0.8);  // bridge of the nose
  soft(0.275, 0.3, 0.06, 'rgba(240,230,212,0.4)', 1.4);    // brow
  soft(0.3, 0.5, 0.07, 'rgba(236,226,206,0.3)');           // cheek
  for (let i = 0; i < 5200; i++) {                          // short facial fur, running back and up from the nose
    const u = lerp(0.09, 0.44, r()), v = lerp(0.2, 0.72, r());
    const ang = Math.atan2(v - 0.62, u - 0.03) - 0.5 + (r() - 0.5) * 0.6;
    hair(u, v, ang, 0.01 + r() * 0.022, 0.002, clamp(light(u, v) * (0.35 + 0.85 * r()), 0, 0.95), 0.18 + r() * 0.3, 0.8 + r() * 0.9);
  }
  c.restore();
  // Eye
  c.fillStyle = '#0d0907'; c.beginPath(); c.moveTo(X(0.228), Y(0.403));
  c.quadraticCurveTo(X(0.258), Y(0.362), X(0.3), Y(0.374)); c.quadraticCurveTo(X(0.27), Y(0.407), X(0.228), Y(0.403)); c.fill();
  c.fillStyle = `rgb(${sepia(0.56)})`; c.beginPath(); c.arc(X(0.262), Y(0.3865), 0.0108 * s, 0, 7); c.fill();
  c.fillStyle = '#050403'; c.beginPath(); c.arc(X(0.2605), Y(0.3865), 0.0056 * s, 0, 7); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.95)'; c.beginPath(); c.arc(X(0.2575), Y(0.3825), 0.0024 * s, 0, 7); c.fill();
  c.strokeStyle = 'rgba(10,7,5,0.92)'; c.lineWidth = 5 * px; c.beginPath(); c.moveTo(X(0.224), Y(0.404)); c.quadraticCurveTo(X(0.254), Y(0.358), X(0.305), Y(0.372)); c.stroke();
  c.strokeStyle = 'rgba(236,226,206,0.5)'; c.lineWidth = 2 * px; c.beginPath(); c.moveTo(X(0.236), Y(0.409)); c.quadraticCurveTo(X(0.268), Y(0.414), X(0.298), Y(0.386)); c.stroke();
  // Nose, mouth, chin
  c.fillStyle = '#17100c'; c.beginPath(); c.moveTo(X(0.094), Y(0.486)); c.quadraticCurveTo(X(0.118), Y(0.466), X(0.14), Y(0.48));
  c.quadraticCurveTo(X(0.136), Y(0.52), X(0.118), Y(0.54)); c.quadraticCurveTo(X(0.09), Y(0.538), X(0.094), Y(0.486)); c.fill();
  c.strokeStyle = 'rgba(120,96,74,0.6)'; c.lineWidth = 1.6 * px; c.beginPath(); c.moveTo(X(0.1), Y(0.489)); c.quadraticCurveTo(X(0.118), Y(0.474), X(0.134), Y(0.483)); c.stroke();
  c.strokeStyle = 'rgba(12,8,6,0.9)'; c.lineWidth = 4.5 * px; c.beginPath(); c.moveTo(X(0.114), Y(0.54)); c.quadraticCurveTo(X(0.116), Y(0.588), X(0.136), Y(0.616));
  c.bezierCurveTo(X(0.17), Y(0.632), X(0.21), Y(0.622), X(0.25), Y(0.632)); c.stroke();
  c.fillStyle = 'rgba(14,9,6,0.8)'; c.beginPath(); c.moveTo(X(0.134), Y(0.617)); c.quadraticCurveTo(X(0.19), Y(0.652), X(0.25), Y(0.634)); c.quadraticCurveTo(X(0.19), Y(0.63), X(0.134), Y(0.617)); c.fill();
  c.fillStyle = 'rgba(30,20,14,0.45)';
  for (let row = 0; row < 4; row++) for (let k = 0; k < 6; k++) { c.beginPath(); c.arc(X(0.14 + k * 0.0145 + row * 0.004), Y(0.553 + row * 0.0125 + k * 0.003), 0.0017 * s, 0, 7); c.fill(); }
  for (let i = 0; i < 10; i++) hair(0.14 + r() * 0.07, 0.556 + r() * 0.04, 2.5 + r() * 0.55, 0.1 + r() * 0.08, 0.012, 0.95, 0.45, 0.8);     // whiskers
  for (let i = 0; i < 220; i++) hair(lerp(0.135, 0.26, r()), lerp(0.648, 0.705, r()), 1.3 + r() * 0.65, 0.03 + r() * 0.07, 0.004, 0.66 + r() * 0.34, 0.5, 1.3);   // chin tuft
  // Fine strands breaking over the forehead, cheek and jaw so the face sits inside the mane
  for (let i = 0; i < 2200; i++) {
    const th = lerp(-1.75, 2.3, r()), rr = 0.105 + r() * 0.08;
    const u = F[0] + Math.cos(th) * rr * (th > 1.2 ? 0.75 : 0.95) + 0.035, v = F[1] + Math.sin(th) * rr * 1.75;
    const ang = Math.atan2(Math.sin(th) + 0.7, Math.cos(th) + (th < -0.6 ? 0.9 : 0.15)) + (r() - 0.5) * 0.45;
    hair(u, v, ang, 0.05 + r() * 0.1, (r() - 0.5) * 0.03, light(u, v) * (0.7 + 0.5 * r()), 0.3 + r() * 0.35, 0.9 + r() * 1.4);
  }
  // Fall-off into the black ground
  const vg = (x0, y0, x1, y1, a) => { const gr = c.createLinearGradient(X(x0), Y(y0), X(x1), Y(y1)); gr.addColorStop(0, 'rgba(10,9,8,0)'); gr.addColorStop(1, `rgba(10,9,8,${a})`); c.fillStyle = gr; c.fillRect(0, 0, W, H); };
  vg(0.42, 0.5, 0.8, 0.5, 0.6); vg(0.3, 0.75, 0.3, 1.05, 0.7); vg(0.3, 0.16, 0.3, 0.0, 0.9); vg(0.12, 0.5, -0.02, 0.5, 0.75);
}

/** Staging piece: four plaster panels with charcoal, grey and taupe circle segments (pano 33, living room). */
function drawAbstract(c, W, H) {
  const r = rnd(9127), ground = '#efeae1';
  c.fillStyle = ground; c.fillRect(0, 0, W, H);
  const seam = [0, 0.31, 0.5, 0.78, 1];
  const segment = (x0, v0, v1, bulge, color) => {                // chord on the left edge of its panel, bulging right
    const a = (v1 - v0) * H / 2, b = bulge * W, R = (a * a + b * b) / (2 * b), cx = x0 * W + b - R, cy = (v0 + v1) * H / 2;
    const phi = b <= a ? Math.asin(a / R) : Math.PI - Math.asin(a / R);
    c.save(); c.shadowColor = 'rgba(40,30,20,0.28)'; c.shadowBlur = W * 0.008; c.shadowOffsetX = W * 0.003; c.shadowOffsetY = W * 0.002;
    c.fillStyle = color; c.beginPath(); c.arc(cx, cy, R, -phi, phi); c.closePath(); c.fill(); c.restore();
  };
  segment(seam[0] + 0.004, 0.04, 0.96, 0.285, '#2e3036');
  segment(seam[1] + 0.004, 0.05, 0.93, 0.13, '#7d7973');
  segment(seam[2] + 0.004, 0.02, 0.98, 0.2, '#a99d8b');
  // right-hand panel: taupe ground cut by a pale quarter disc
  c.fillStyle = '#a99d8b'; c.fillRect(seam[3] * W, 0, 0.22 * W, H);
  c.fillStyle = ground; c.fillRect((seam[3] + 0.075) * W, 0.4 * H, 0.2 * W, 0.6 * H);
  c.save(); c.beginPath(); c.rect(seam[3] * W, 0, 0.22 * W, H); c.clip();
  c.shadowColor = 'rgba(40,30,20,0.25)'; c.shadowBlur = W * 0.008; c.shadowOffsetX = -W * 0.003;
  c.fillStyle = ground; c.beginPath(); c.moveTo(W, 0.42 * H); c.arc(W + 0.01 * W, 0.42 * H, 0.2 * W, Math.PI, Math.PI * 1.5); c.lineTo(W * 1.02, 0.42 * H); c.fill(); c.restore();
  for (let i = 1; i < 4; i++) { c.fillStyle = 'rgba(60,50,40,0.22)'; c.fillRect(seam[i] * W - 1, 0, 2, H); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(seam[i] * W + 1, 0, 1, H); }
  for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.05})`; c.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 2); }   // plaster tooth
}

/** Owners' pastel sunset over the coast, in a white mat. */
function drawLandscape(c, W, H) {
  const r = rnd(4410);
  c.fillStyle = '#f6f3ee'; c.fillRect(0, 0, W, H);
  const m = Math.min(W, H) * 0.085, x0 = m, y0 = m, w = W - 2 * m, h = H - 2 * m, hz = y0 + h * 0.56;
  c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
  const sky = c.createLinearGradient(0, y0, 0, hz);
  [[0, '#7fa9d9'], [0.35, '#bfa8dc'], [0.68, '#f5a596'], [0.9, '#fbc07e'], [1, '#fde0a2']].forEach(([t, col]) => sky.addColorStop(t, col));
  c.fillStyle = sky; c.fillRect(x0, y0, w, hz - y0);
  const sun = c.createRadialGradient(x0 + w * 0.63, hz, 0, x0 + w * 0.63, hz, w * 0.3);
  sun.addColorStop(0, 'rgba(255,250,224,0.98)'); sun.addColorStop(0.12, 'rgba(255,232,170,0.8)'); sun.addColorStop(1, 'rgba(255,214,160,0)');
  c.fillStyle = sun; c.fillRect(x0, y0, w, hz - y0);
  for (let i = 0; i < 16; i++) {                              // cloud streaks
    const cy = y0 + (0.12 + r() * 0.72) * (hz - y0), cx = x0 + r() * w, rw = w * (0.1 + r() * 0.2), rh = h * (0.008 + r() * 0.018);
    c.fillStyle = ['rgba(255,170,150,0.5)', 'rgba(255,214,190,0.55)', 'rgba(190,160,214,0.45)', 'rgba(255,238,214,0.6)'][i % 4];
    c.beginPath(); c.ellipse(cx, cy, rw, rh, -0.05, 0, 7); c.fill();
  }
  const sea = c.createLinearGradient(0, hz, 0, y0 + h);
  sea.addColorStop(0, '#f4b990'); sea.addColorStop(0.14, '#8fb9d2'); sea.addColorStop(0.6, '#5596b8'); sea.addColorStop(1, '#40809f');
  c.fillStyle = sea; c.fillRect(x0, hz, w, y0 + h - hz);
  for (let i = 0; i < 60; i++) {                              // sun glitter on the water
    const t = r(), cy = hz + t * t * h * 0.36, half = w * (0.012 + t * 0.07) * (0.4 + r());
    c.fillStyle = `rgba(255,236,196,${0.55 - t * 0.4})`; c.fillRect(x0 + w * 0.63 + (r() - 0.5) * w * 0.16 * (0.3 + t) - half, cy, 2 * half, Math.max(1, h * 0.004));
  }
  const ridge = (base, amp, col, seed, from, to) => {         // headlands
    const q = rnd(seed), wl = hz + base * h; c.fillStyle = col; c.beginPath(); c.moveTo(x0 + from * w, wl);
    for (let i = 0; i <= 24; i++) { const t = i / 24, x = x0 + lerp(from, to, t) * w; c.lineTo(x, wl - Math.pow(Math.sin(t * Math.PI), 0.7) * amp * h * (0.72 + q() * 0.4)); }
    c.lineTo(x0 + to * w, wl); c.closePath(); c.fill();
  };
  ridge(0.012, 0.06, '#b49cc6', 11, -0.2, 0.5);
  ridge(0.05, 0.13, '#7d73a3', 12, -0.3, 0.36);
  ridge(0.02, 0.05, '#c3a7c4', 13, 0.74, 1.25);
  c.fillStyle = '#ecd9bf'; c.beginPath(); c.moveTo(x0, y0 + h); c.lineTo(x0, y0 + h * 0.86); c.quadraticCurveTo(x0 + w * 0.45, y0 + h * 0.84, x0 + w, y0 + h * 0.95); c.lineTo(x0 + w, y0 + h); c.fill();   // beach
  c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = Math.max(1.5, h * 0.006);
  for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(x0, y0 + h * (0.855 - i * 0.03)); c.quadraticCurveTo(x0 + w * 0.45, y0 + h * (0.835 - i * 0.035), x0 + w, y0 + h * (0.945 - i * 0.04)); c.stroke(); }   // foam lines
  for (let i = 0; i < 5000; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '90,70,110'},${r() * 0.05})`; c.fillRect(x0 + r() * w, y0 + r() * h, 2 + r() * 5, 1 + r() * 2); }   // brush tooth
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,0.12)'; c.lineWidth = 1.5; c.strokeRect(x0, y0, w, h);
}
function drawBlank(c, W, H) {
  const r = rnd(31); c.fillStyle = '#f2efe9'; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 12000; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.045})`; c.fillRect(r() * W, r() * H, 2, 2); }
}

/** Painterly helper: lays thousands of short oriented strokes whose colour comes from field(u, v) -> [r, g, b] (0..255). */
function strokes(c, W, H, field, { n = 14000, len = [0.008, 0.03], wid = [1.5, 5], jit = 18, seed = 1, angle = () => 0, x0 = 0, y0 = 0, w = W, h = H, alpha = [0.55, 0.95] } = {}) {
  const r = rnd(seed); c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const u = r(), v = r(), col = field(u, v); if (!col) continue;
    const j = (r() - 0.5) * jit, L = lerp(len[0], len[1], r()) * Math.max(w, h), a = angle(u, v) + (r() - 0.5) * 0.5;
    c.strokeStyle = `rgba(${clamp(Math.round(col[0] + j), 0, 255)},${clamp(Math.round(col[1] + j), 0, 255)},${clamp(Math.round(col[2] + j), 0, 255)},${lerp(alpha[0], alpha[1], r())})`;
    c.lineWidth = lerp(wid[0], wid[1], r()) * W / 1024;
    const x = x0 + u * w, y = y0 + v * h, dx = Math.cos(a) * L / 2, dy = Math.sin(a) * L / 2;
    c.beginPath(); c.moveTo(x - dx, y - dy); c.lineTo(x + dx, y + dy); c.stroke();
  }
}
const hex3 = hx => { const n = parseInt(hx.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix3 = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
function ramp(stops, t) {
  t = clamp(t, 0, 1); let i = 0; while (i < stops.length - 2 && t > stops[i + 1][0]) i++;
  const [t0, c0] = stops[i], [t1, c1] = stops[i + 1]; return mix3(hex3(c0), hex3(c1), clamp((t - t0) / (t1 - t0 || 1), 0, 1));
}

/** Owners' oil-pastel coast (primary bedroom): candy sunset sky, blue sea with surf, a dark headland on the left,
 *  a sandy slope and a yellow sun-flower bottom right, inside a narrow white border. */
function drawCoast(c, W, H) {
  c.fillStyle = '#f7f5f0'; c.fillRect(0, 0, W, H);
  const m = Math.min(W, H) * 0.035, x0 = m, y0 = m, w = W - 2 * m, h = H - 2 * m;
  const shore = u => 0.6 + 0.32 * u, cliff = (u, v) => u < 0.34 - (v - 0.58) * 0.5 && v > 0.52 + u * 0.35;
  const sky = [[0, '#9fb3e2'], [0.1, '#c9a9d8'], [0.2, '#f0a3b0'], [0.3, '#f7b08a'], [0.38, '#f6c39c'], [0.43, '#e9b7c4']];
  const field = (u, v) => {
    if (Math.hypot((u - 0.86) * w / h, v - 0.86) < 0.055) return hex3('#f2c24a');
    if (cliff(u, v)) { const t = (v - 0.55) / 0.45; return mix3(hex3(u < 0.12 ? '#3f3240' : '#5c4448'), hex3('#6f8a54'), (Math.sin(u * 40 + v * 23) * 0.5 + 0.5) * 0.35 * (1 - t)); }
    if (v < 0.43) return ramp(sky, v);
    const sv = shore(u);
    if (v < sv) {
      const t = (v - 0.43) / (sv - 0.43), foam = Math.sin(u * 91 + v * 57) * Math.sin(u * 37 - v * 113) > 0.55 - t * 0.5 || Math.abs(v - (sv - 0.02)) < 0.022;
      return foam ? hex3(t > 0.6 ? '#f6f6f8' : '#dfe4f2') : ramp([[0, '#b3b7df'], [0.3, '#86a8d6'], [0.7, '#6f9cc8'], [1, '#7fb0d0']], t);
    }
    const t = (v - sv) / (1 - sv + 1e-3); return mix3(hex3('#d9bf92'), hex3(u > 0.6 ? '#c9a56f' : '#93a868'), Math.min(1, t * 1.3) * 0.6);
  };
  c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
  c.fillStyle = '#d9b3b8'; c.fillRect(x0, y0, w, h);
  strokes(c, W, H, field, { n: 9000, len: [0.03, 0.08], wid: [8, 16], jit: 26, seed: 41, x0, y0, w, h, angle: (u, v) => v < 0.43 ? 0.08 : v < shore(u) ? 0.2 : -0.9, alpha: [0.9, 1] });
  strokes(c, W, H, field, { n: 22000, len: [0.012, 0.045], wid: [3, 8], seed: 42, jit: 44, x0, y0, w, h, angle: (u, v) => v < 0.43 ? 0.02 : v < shore(u) ? 0.3 : -1.0 });
  c.fillStyle = 'rgba(40,28,32,0.85)'; c.beginPath(); c.ellipse(x0 + w * 0.56, y0 + h * 0.13, w * 0.012, h * 0.008, 0, 0, 7); c.fill();   // a dark gull
  c.restore();
}
const ART = { lion: [drawLion, '#161412'], abstract: [drawAbstract, '#d9d2c5'], landscape: [drawLandscape, '#e9c9b9'], blank: [drawBlank, '#f2efe9'], coast: [drawCoast, '#d8a9a8'] };

/** Framed art. opts: style, frame (colour), float (floater frame: thin metal-look lip, a dark shadow gap and the stretched print inside it). */
function buildWallArt({ w, d, h }, o) {
  const g = new THREE.Group();
  const style = ART[o.style] ? o.style : 'lion', [draw, flat] = ART[style];
  const float = o.float === true || o.float === 'true';
  const fw = float ? clamp(Math.min(w, h) * 0.011, 0.005, 0.012) : clamp(Math.min(w, h) * 0.02, 0.008, 0.028);
  const gap = float ? clamp(Math.min(w, h) * 0.008, 0.004, 0.009) : 0;
  const aw = w - 2 * fw - 2 * gap, ah = h - 2 * fw - 2 * gap;
  const ratio = clamp(Math.round((aw / ah) * 20) / 20, 0.3, 3.4);               // quantised so resizing reuses textures
  const cw = ratio >= 1 ? 1024 : Math.round(1024 * ratio), ch = ratio >= 1 ? Math.round(1024 / ratio) : 1024;
  const map = canvasTex(`art:${style}:${ratio}`, cw, ch, draw, { wrap: false });
  const fmat = float ? M(o.frame, { rough: 0.34, metal: 0.55 }) : M(o.frame, { rough: 0.5, metal: 0.05 });
  const frame = new THREE.Mesh(extrude(rrectPts(w, h, 0, 0, h / 2), [rrectPts(w - 2 * fw, h - 2 * fw, 0, 0, h / 2)], d, Math.min(float ? 0.001 : 0.002, d * 0.15)), fmat);
  frame.position.z = -d / 2; g.add(frame);
  const zf = d / 2 - Math.min(float ? 0.003 : 0.007, d * 0.25);
  const art = new THREE.Mesh(new THREE.PlaneGeometry(aw + (float ? 0 : 0.003), ah + (float ? 0 : 0.003)), M(map ? '#ffffff' : flat, { rough: 0.9, map }));
  art.position.set(0, h / 2, zf); g.add(art);
  if (float) {
    g.add(box(M(flat, { rough: 0.9 }), aw, ah, d * 0.8, 0, fw + gap, zf - d * 0.4 - 0.0003));                      // canvas wrapped round its stretcher
    g.add(box(M('#141414', { rough: 0.95 }), w - 2 * fw + 0.002, h - 2 * fw + 0.002, d * 0.15, 0, fw - 0.001, -d / 2 + d * 0.075 + 0.0004));   // shadow gap floor
  } else g.add(box(M('#d8d2c6', { rough: 0.95 }), w - 0.004, h - 0.004, d * 0.55, 0, 0.002, -d / 2 + d * 0.275 + 0.0004));   // stretcher / backing
  return g;
}

// ---------------------------------------------------------------- framed prints (moved from extras.js)

/** Blue watercolour botanical: loose leaf washes on white paper (owners' small print on the dining-corner ledge). */
function drawBotanical(c, W, H) {
  const r = rnd(5531); c.fillStyle = '#f6f6f2'; c.fillRect(0, 0, W, H);
  const blues = ['rgba(70,104,150,A)', 'rgba(104,140,178,A)', 'rgba(40,62,104,A)', 'rgba(130,166,190,A)', 'rgba(96,140,150,A)'];
  c.strokeStyle = 'rgba(60,88,120,0.55)'; c.lineWidth = W * 0.004; c.beginPath(); c.moveTo(W * 0.5, H * 0.92); c.bezierCurveTo(W * 0.46, H * 0.6, W * 0.56, H * 0.38, W * 0.5, H * 0.1); c.stroke();
  for (let i = 0; i < 60; i++) {
    const t = r(), y = lerp(H * 0.08, H * 0.9, t), side = r() < 0.5 ? -1 : 1, x = W * (0.5 + side * (0.04 + r() * 0.26)), L = W * (0.14 + r() * 0.22), a = side * (0.5 + r() * 0.8) - Math.PI / 2;
    const col = blues[i % 5];
    for (let k = 0; k < 3; k++) {
      c.fillStyle = col.replace('A', (0.12 + r() * 0.2).toFixed(2));
      c.save(); c.translate(x + (r() - 0.5) * W * 0.02, y + (r() - 0.5) * H * 0.02); c.rotate(a + Math.PI / 2); c.beginPath(); c.ellipse(0, 0, L * 0.5, L * 0.17, 0, 0, 7); c.fill(); c.restore();
    }
  }
  for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.04})`; c.fillRect(r() * W, r() * H, 2, 2); }
}
/** Pale sage map print: a green land mass with contour lines on cream, a compass rose top right (primary bedroom). */
function drawMap(c, W, H) {
  const r = rnd(8812); c.fillStyle = '#ecebdd'; c.fillRect(0, 0, W, H);
  const cx = W * 0.48, cy = H * 0.5, R = Math.min(W, H) * 0.5;
  const blob = k => { c.beginPath(); for (let i = 0; i <= 48; i++) { const a = (i / 48) * Math.PI * 2, rr = R * k * (1 + 0.16 * Math.sin(a * 3 + 1) + 0.08 * Math.sin(a * 7 + 2)); const x = cx + Math.cos(a) * rr * 1.05, y = cy + Math.sin(a) * rr * 1.2; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath(); };
  [[1, '#b4c1a9'], [0.8, '#a2b398'], [0.6, '#93a68c'], [0.4, '#869b80'], [0.2, '#7a9276']].forEach(([k, col]) => { blob(k); c.fillStyle = col; c.fill(); c.strokeStyle = 'rgba(70,90,70,0.14)'; c.lineWidth = W * 0.002; c.stroke(); });
  for (let i = 0; i < 160; i++) { const x = r() * W, y = r() * H, rr = W * (0.03 + r() * 0.12), gr = c.createRadialGradient(x, y, 0, x, y, rr), a = r() * 0.16; gr.addColorStop(0, r() < 0.6 ? `rgba(110,140,105,${a})` : `rgba(236,235,221,${a})`); gr.addColorStop(1, 'rgba(110,140,105,0)'); c.fillStyle = gr; c.fillRect(x - rr, y - rr, 2 * rr, 2 * rr); }   // watercolour mottling
  c.fillStyle = 'rgba(50,60,50,0.7)'; c.beginPath(); c.arc(cx - W * 0.04, cy - H * 0.03, W * 0.012, 0, 7); c.fill();
  for (let i = 0; i < 40; i++) { c.strokeStyle = 'rgba(80,100,80,0.18)'; c.lineWidth = 1; c.beginPath(); const y = r() * H; c.moveTo(0, y); c.lineTo(W, y + (r() - 0.5) * 30); c.stroke(); }
  const rx = W * 0.82, ry = H * 0.14, rr = W * 0.08; c.strokeStyle = 'rgba(70,90,70,0.7)'; c.lineWidth = W * 0.003; c.beginPath(); c.arc(rx, ry, rr, 0, 7); c.stroke(); c.beginPath(); c.arc(rx, ry, rr * 0.7, 0, 7); c.stroke();
  c.fillStyle = 'rgba(70,90,70,0.75)'; for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; c.beginPath(); c.moveTo(rx + Math.cos(a) * rr * 1.1, ry + Math.sin(a) * rr * 1.1); c.lineTo(rx + Math.cos(a + 0.4) * rr * 0.2, ry + Math.sin(a + 0.4) * rr * 0.2); c.lineTo(rx + Math.cos(a - 0.4) * rr * 0.2, ry + Math.sin(a - 0.4) * rr * 0.2); c.fill(); }
  c.fillStyle = 'rgba(70,90,70,0.5)'; for (let i = 0; i < 3; i++) c.fillRect(W * 0.1, H * (0.9 + i * 0.025), W * (0.3 - i * 0.08), H * 0.008);
}
/** Pale grey line drawing under a short title, on white (hallway). */
function drawLinework(c, W, H) {
  const r = rnd(3301); c.fillStyle = '#f4f3ef'; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(110,110,104,0.7)'; c.fillRect(W * 0.22, H * 0.07, W * 0.56, H * 0.018); c.fillStyle = 'rgba(130,130,124,0.5)'; c.fillRect(W * 0.32, H * 0.105, W * 0.36, H * 0.01);
  c.strokeStyle = 'rgba(120,120,114,0.55)'; c.lineWidth = Math.max(1, W * 0.0025);
  for (let i = 0; i < 26; i++) { const x = W * (0.15 + r() * 0.7), y = H * (0.2 + r() * 0.65), rr = W * (0.03 + r() * 0.14); c.beginPath(); c.arc(x, y, rr, r() * 6, r() * 6 + 1 + r() * 3); c.stroke(); }
  for (let i = 0; i < 30; i++) { c.beginPath(); const x = W * (0.12 + r() * 0.76), y = H * (0.2 + r() * 0.66); c.moveTo(x, y); c.quadraticCurveTo(x + (r() - 0.5) * W * 0.3, y + (r() - 0.5) * H * 0.2, x + (r() - 0.5) * W * 0.4, y + (r() - 0.5) * H * 0.25); c.stroke(); }
  c.fillStyle = 'rgba(130,130,124,0.45)'; for (let i = 0; i < 4; i++) c.fillRect(W * 0.3, H * (0.9 + i * 0.018), W * (0.4 - (i % 2) * 0.1), H * 0.006);
}
/** Colourful ink-and-wash illustration, busy edge to edge: sky-blue band, orange and ochre peaks, a turquoise lake,
 *  pink / lilac / white blossom and black ink line-work (dining corner). */
function drawSketch(c, W, H) {
  const r = rnd(7212); c.fillStyle = '#f5f3f0'; c.fillRect(0, 0, W, H);
  const peak = u => 0.14 + 0.13 * Math.abs(((u * 5.3) % 1) - 0.5) * 2 + 0.03 * Math.sin(u * 23);
  const cell = (u, v, a, b) => { const x = Math.sin(Math.floor(u * a) * 12.9898 + Math.floor(v * b) * 78.233) * 43758.5453; return x - Math.floor(x); };
  const field = (u, v) => {
    if (v < 0.09) return hex3('#a9cde0');
    if (v < 0.36 && v > peak(u)) return hex3(['#e47f2c', '#f0b040', '#b9652f', '#f3c98a', '#ffffff'][Math.floor(cell(u, v, 26, 30) * 5)]);
    if (v < 0.36) return hex3('#cfe2ec');
    if (((u - 0.58) / 0.3) ** 2 + ((v - 0.52) / 0.09) ** 2 < 1) return hex3(cell(u, v, 40, 60) < 0.85 ? '#2fb0d8' : '#ffffff');
    const k = cell(u, v, 18, 24); return hex3(k < 0.3 ? '#e48fb8' : k < 0.48 ? '#a98fd0' : k < 0.7 ? '#f6f1f3' : k < 0.86 ? '#7c7886' : '#d2c2e6');
  };
  strokes(c, W, H, field, { n: 12000, len: [0.012, 0.035], wid: [5, 11], jit: 18, seed: 71, angle: (u, v) => v < 0.36 ? -1.2 : 0.4 });
  c.strokeStyle = 'rgba(18,18,22,0.85)'; c.lineCap = 'round';
  for (let i = 0; i < 700; i++) { const x = W * r(), y = H * (0.1 + r() * 0.88); c.lineWidth = W * (0.001 + r() * 0.0025); c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + (r() - 0.5) * W * 0.04, y + (r() - 0.5) * H * 0.03, x + (r() - 0.5) * W * 0.05, y + (r() - 0.5) * H * 0.04); c.stroke(); }
  c.lineWidth = W * 0.002; c.beginPath(); for (let i = 0; i <= 60; i++) { const u = i / 60; i ? c.lineTo(u * W, peak(u) * H) : c.moveTo(0, peak(0) * H); } c.stroke();
}
/** Soft beige photographic print with a faint lighter band (hallway by the fridge). */
function drawBeige(c, W, H) {
  const r = rnd(4471), gr = c.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#d6c8af'); gr.addColorStop(0.45, '#cbb99c'); gr.addColorStop(0.7, '#d8cbb4'); gr.addColorStop(1, '#bfad90');
  c.fillStyle = gr; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '60,40,20' : '255,250,240'},${r() * 0.05})`; c.fillRect(r() * W, r() * H, 2, 2); }
}
const PRINTS = { botanical: drawBotanical, map: drawMap, linework: drawLinework, sketch: drawSketch, beige: drawBeige };

/** Framed print. Default ('block'): the staging look, a frame with a white mat and a flat print block in `print`.
 *  opts.art picks a drawn print instead (botanical | map | linework | sketch | beige); frameW and matW set the frame face and mat widths (m). */
function buildFramedPrint({ w, d, h }, o) {
  const g = new THREE.Group();
  const art = PRINTS[o.art] ? o.art : 'block';
  const fmat = M(o.frame, { rough: 0.48, metal: 0.04 });
  if (art === 'block') {
    const mw = w * 0.9, mh = h * 0.92;
    const frame = new THREE.Mesh(extrude(rrectPts(w, h, 0, 0, h / 2), [rrectPts(mw, mh, 0, 0, h / 2)], d, Math.min(0.0015, d * 0.12)), fmat);
    frame.position.z = -d / 2; g.add(frame);
    g.add(box(M('#e9e6df', { rough: 0.95 }), w - 0.004, h - 0.004, d * 0.6, 0, 0.002, -d / 2 + d * 0.3 + 0.0004));
    const zm = d / 2 - Math.min(0.003, d * 0.15);
    const mat = new THREE.Mesh(new THREE.PlaneGeometry(mw + 0.002, mh + 0.002), M('#fbfaf7', { rough: 0.9 })); mat.position.set(0, h / 2, zm); g.add(mat);
    const pr = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.62, h * 0.66), M(o.print, { rough: 0.9 })); pr.position.set(0, h / 2, zm + 0.0008); g.add(pr);
    return g;
  }
  const fw = Number(o.frameW) > 0 ? Number(o.frameW) : clamp(Math.min(w, h) * 0.04, 0.008, 0.02);
  const mw = Number(o.matW) >= 0 && o.matW !== undefined ? Number(o.matW) : clamp(Math.min(w, h) * 0.1, 0.02, 0.08);
  const iw = w - 2 * fw, ih = h - 2 * fw, aw = Math.max(0.02, iw - 2 * mw), ah = Math.max(0.02, ih - 2 * mw);
  const frame = new THREE.Mesh(extrude(rrectPts(w, h, 0, 0, h / 2), [rrectPts(iw, ih, 0, 0, h / 2)], d, Math.min(0.002, d * 0.15, fw * 0.25)), fmat);
  frame.position.z = -d / 2; g.add(frame);
  g.add(box(M('#e9e6df', { rough: 0.95 }), w - 0.004, h - 0.004, d * 0.5, 0, 0.002, -d / 2 + d * 0.25 + 0.0004));
  const zm = d / 2 - Math.min(0.005, d * 0.22);
  const matC = o.mat || '#f6f5f2';
  if (mw > 0.001) {                                                              // mat board with a bevelled window
    const mat = new THREE.Mesh(extrude(rrectPts(iw + 0.002, ih + 0.002, 0, 0, h / 2), [rrectPts(aw, ah, 0, 0, h / 2)], 0.0018, 0.0006), M(matC, { rough: 0.95 }));
    mat.position.z = zm - 0.0018; g.add(mat);
  }
  const ratio = clamp(Math.round((aw / ah) * 20) / 20, 0.3, 3.4), cw = ratio >= 1 ? 1024 : Math.round(1024 * ratio), ch = ratio >= 1 ? Math.round(1024 / ratio) : 1024;
  const map = canvasTex(`print:${art}:${ratio}`, cw, ch, PRINTS[art], { wrap: false });
  const pr = new THREE.Mesh(new THREE.PlaneGeometry(aw + 0.001, ah + 0.001), M(map ? '#ffffff' : (o.print || '#cccccc'), { rough: 0.9, map }));
  pr.position.set(0, h / 2, zm - 0.0019); g.add(pr);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(iw, ih), M('#ffffff', { rough: 0.05, metal: 0.1, opacity: 0.07 }));   // faint glazing sheen
  glass.position.set(0, h / 2, zm + 0.0004); glass.castShadow = false; g.add(glass);
  return g;
}

// ---------------------------------------------------------------- rugs

/** Neutral woven-pile map: the material colour tints it, so one texture serves every rug colour. UVs are in metres. */
function pileMat(color, k = 1) {
  const map = canvasTex('pile', 256, 256, (c, w, h) => {
    const r = rnd(5150); c.fillStyle = '#f4f4f4'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) { c.fillStyle = `rgba(0,0,0,${0.035 + r() * 0.04})`; c.fillRect(0, y, w, 1.4); }                 // weft rows
    for (let i = 0; i < 7000; i++) { c.fillStyle = `rgba(${r() < 0.6 ? '0,0,0' : '255,255,255'},${r() * 0.1})`; c.fillRect(r() * w, r() * h, 1 + r() * 2.5, 1 + r() * 1.5); }
  }, { repeat: [3.2, 3.2] });
  return M(k === 1 ? color : shade(color, k), { rough: 1, map });
}
/** Faded, distressed abstract pattern in a light grey over an ivory field, with pile noise; one map spans the whole rug. */
function distressedMat(color, ink) {
  const map = canvasTex('rug-distressed:' + color + ink, 1024, 1024, (c, W, H) => {
    const r = rnd(2207); c.fillStyle = color; c.fillRect(0, 0, W, H);
    const [R, G, B] = hex3(ink);
    c.lineCap = 'round';
    for (let i = 0; i < 140; i++) {                                              // soft cloudy wash
      const x = r() * W, y = r() * H, rr = W * (0.03 + r() * 0.14), gr = c.createRadialGradient(x, y, 0, x, y, rr), a = 0.2 + r() * 0.4;
      gr.addColorStop(0, `rgba(${R},${G},${B},${a})`); gr.addColorStop(1, `rgba(${R},${G},${B},0)`); c.fillStyle = gr; c.fillRect(x - rr, y - rr, 2 * rr, 2 * rr);
    }
    for (let i = 0; i < 900; i++) {                                              // broken, abraded motif fragments
      const x = r() * W, y = r() * H, L = W * (0.01 + r() * 0.05), a = Math.floor(r() * 4) * Math.PI / 4;
      c.strokeStyle = `rgba(${R},${G},${B},${0.15 + r() * 0.3})`; c.lineWidth = W * (0.002 + r() * 0.006);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); c.stroke();
    }
    for (let i = 0; i < 14; i++) {                                               // ghosted medallion arcs
      const x = W * (0.2 + r() * 0.6), y = H * (0.2 + r() * 0.6), rr = W * (0.05 + r() * 0.2);
      c.strokeStyle = `rgba(${R},${G},${B},${0.06 + r() * 0.1})`; c.lineWidth = W * (0.004 + r() * 0.01);
      c.beginPath(); c.arc(x, y, rr, r() * 6, r() * 6 + 1 + r() * 2.5); c.stroke();
    }
    for (let i = 0; i < 16000; i++) { c.fillStyle = color; c.globalAlpha = 0.2 + r() * 0.5; c.fillRect(r() * W, r() * H, 1 + r() * 8, 1 + r() * 2); }   // wear: the field shows through
    c.globalAlpha = 1;
    for (let y = 0; y < H; y += 3) { c.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.025})`; c.fillRect(0, y, W, 1); }                                   // weft rows
    for (let i = 0; i < 30000; i++) { c.fillStyle = `rgba(${r() < 0.6 ? '0,0,0' : '255,255,255'},${r() * 0.07})`; c.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r()); }
  }, { wrap: false });
  return M(map ? '#ffffff' : color, { rough: 1, map });
}
/** Planar UVs over the rug's footprint so one picture covers it once. */
function footprintUV(geo, w, d) {
  const p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, 0.5 - p.getZ(i) / d);
  uv.needsUpdate = true; return geo;
}
/** Area rug. Default: a bound edge, plain field and a tone-on-tone inlay line (staging rugs).
 *  opts.pattern 'distressed' (with opts.ink): a faded vintage-wash pattern edge to edge and a narrow serged edge. */
function buildRug({ w, d, h }, o) {
  const g = new THREE.Group();
  if (o.pattern === 'distressed') {
    const b = clamp(Math.min(w, d) * 0.006, 0.006, 0.014), r = 0.008, bev = Math.min(0.002, h * 0.25);
    g.add(new THREE.Mesh(slab(rrectPts(w, d, r), [rrectPts(w - 2 * b, d - 2 * b, Math.max(0, r - b))], h * 0.9, bev), pileMat(o.rug, 0.86)));
    g.add(new THREE.Mesh(footprintUV(slab(rrectPts(w - 2 * b, d - 2 * b, Math.max(0, r - b)), null, h, 0), w, d), distressedMat(o.rug, o.ink || '#a9a9a6')));
    return g;
  }
  const b = clamp(Math.min(w, d) * 0.045, 0.02, 0.1), r = Math.min(0.02, b * 0.5), bev = Math.min(0.003, h * 0.3);
  const gap = b * 0.55, lw = Math.min(0.012, b * 0.3), rr = k => rrectPts(w - 2 * k, d - 2 * k, Math.max(0, r - k * 0.5));
  const field = rr(b), line = rr(b + gap), core = rr(b + gap + lw);
  g.add(new THREE.Mesh(slab(rrectPts(w, d, r), [field], h * 0.86, bev), pileMat(o.rug, 0.84)));          // bound edge, a touch lower and darker
  g.add(new THREE.Mesh(slab(field, [line], h, 0), pileMat(o.rug)));
  g.add(new THREE.Mesh(slab(line, [core], h * 0.93), pileMat(o.rug, 0.9)));                              // tone-on-tone inlay line
  g.add(new THREE.Mesh(slab(core, null, h, 0), pileMat(o.rug)));
  return g;
}
function buildRoundRug({ w, d, h }, o) {
  const g = new THREE.Group();
  const b = clamp(Math.min(w, d) * 0.045, 0.02, 0.1), bev = Math.min(0.003, h * 0.3), n = 72;
  const ring = k => ellipsePts(w / 2 - k, d / 2 - k, 0, 0, n);
  const gap = b * 0.55, lw = Math.min(0.012, b * 0.3);
  g.add(new THREE.Mesh(slab(ring(0), [ring(b)], h * 0.86, bev), pileMat(o.rug, 0.84)));
  g.add(new THREE.Mesh(slab(ring(b), [ring(b + gap)], h, 0), pileMat(o.rug)));
  g.add(new THREE.Mesh(slab(ring(b + gap), [ring(b + gap + lw)], h * 0.93), pileMat(o.rug, 0.9)));
  g.add(new THREE.Mesh(slab(ring(b + gap + lw), null, h, 0), pileMat(o.rug)));
  return g;
}

// ---------------------------------------------------------------- fans, purifier, cart

/** Low domed disc foot; scaled so an uneven footprint becomes an ellipse. */
function discBase(mat, w, d, t) {
  const R = Math.min(w, d) / 2;
  const m = lathe(mat, [[0, 0], [R * 0.985, 0], [R, t * 0.2], [R, t * 0.55], [R * 0.97, t * 0.8], [R * 0.6, t * 0.95], [R * 0.12, t], [0, t]], 40);
  m.scale.set(w / (2 * R), 1, d / (2 * R));
  return m;
}
function buildFan({ w, d, h }, o) {
  const g = new THREE.Group();
  const body = M(o.body, { rough: 0.42 }), dark = M('#3b3d41', { rough: 0.6 });
  if (o.style === 'tower') {
    // Slim oscillating tower: weighted disc foot, column with a slatted outlet, gloss control cap.
    const R = Math.min(w, d) / 2, bt = clamp(h * 0.032, 0.012, 0.04), rc = R * 0.56, top = h - bt * 0.4;
    g.add(discBase(body, w, d, bt));
    const col = lathe(body, [[rc * 0.9, bt * 0.8], [rc, bt + 0.012], [rc, top - 0.02], [rc * 0.97, top - 0.006], [rc * 0.86, top], [0, top]], 36);
    g.add(col);
    const gh = (top - bt) * 0.74, gy = bt + (top - bt) * 0.13, arc = Math.PI * 0.62;
    const grille = new THREE.Mesh(new THREE.CylinderGeometry(rc + 0.0012, rc + 0.0012, gh, 20, 1, true, -arc / 2, arc), dark);
    grille.position.y = gy + gh / 2; g.add(grille);
    const n = 11;
    for (let i = 0; i < n; i++) { const a = lerp(-arc / 2, arc / 2, i / (n - 1)) * 0.94; g.add(box(body, 0.0035, gh, 0.0035, Math.sin(a) * (rc + 0.003), gy, Math.cos(a) * (rc + 0.003))); }
    for (const yy of [gy - 0.004, gy + gh]) { const band = new THREE.Mesh(new THREE.CylinderGeometry(rc + 0.004, rc + 0.004, 0.004, 20, 1, true, -arc / 2, arc), body); band.position.y = yy + 0.002; g.add(band); }
    g.add(cyl(M('#18191b', { rough: 0.15, metal: 0.3 }), rc * 0.72, 0.0015, 0, top, 0, rc * 0.72, 28));
    for (let i = 0; i < 4; i++) g.add(cyl(M('#c9ccd0', { rough: 0.3, metal: 0.6 }), rc * 0.07, 0.0012, (i - 1.5) * rc * 0.28, top + 0.0015, rc * 0.12, rc * 0.07, 10));
    return g;
  }
  // Pedestal air circulator (owners'): disc foot, slim pole, drum head with a ring-and-spoke guard.
  const bt = clamp(h * 0.024, 0.01, 0.03);
  g.add(discBase(body, w, d, bt));
  const hr = clamp(Math.min(w * 0.42, h * 0.135), 0.03, 0.22), hd = clamp(d * 0.6, 0.03, hr * 1.5), hy = h - hr * 1.03;
  const pz = -hd * 0.12, pr = clamp(hr * 0.085, 0.006, 0.016);
  g.add(cyl(body, pr * 1.9, bt * 1.6, 0, bt * 0.8, pz, pr * 1.2, 20));
  g.add(cyl(body, pr, hy - hr * 0.8 - bt, 0, bt, pz, pr, 16));
  g.add(cyl(body, pr * 1.5, hr * 0.3, 0, hy - hr * 1.12, pz, pr * 2.4, 16));                          // yoke under the drum
  const head = new THREE.Group(); head.position.set(0, hy, 0); head.rotation.x = -0.1;               // aimed a little upward
  const z0 = -hd / 2, z1 = hd / 2;
  const drum = lathe(body, [[0, z0], [hr * 0.5, z0], [hr * 0.86, z0 + hd * 0.08], [hr, z0 + hd * 0.26], [hr, z1 - 0.01], [hr * 0.985, z1], [hr * 0.91, z1], [hr * 0.89, z1 - 0.012], [0, z1 - 0.012]], 40);
  drum.rotation.x = Math.PI / 2; head.add(drum);
  const recess = new THREE.Mesh(new THREE.CircleGeometry(hr * 0.89, 36), dark); recess.position.z = z1 - 0.011; head.add(recess);
  for (const k of [0.3, 0.45, 0.6, 0.75]) { const t = torus(body, hr * k, hr * 0.016, 5, 36); t.position.z = z1 - 0.005; head.add(t); }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; head.add(rod(body, hr * 0.011, [Math.cos(a) * hr * 0.2, Math.sin(a) * hr * 0.2, z1 - 0.004], [Math.cos(a) * hr * 0.9, Math.sin(a) * hr * 0.9, z1 - 0.004], 5)); }
  const cap = lathe(body, [[0, 0], [hr * 0.2, 0], [hr * 0.22, 0.004], [hr * 0.16, 0.009], [0, 0.011]], 24); cap.rotation.x = Math.PI / 2; cap.position.z = z1 - 0.008; head.add(cap);
  const motor = lathe(body, [[0, 0], [hr * 0.34, 0], [hr * 0.4, hd * 0.06], [hr * 0.5, hd * 0.16]], 24); motor.rotation.x = Math.PI / 2; motor.position.z = z0 - hd * 0.08; head.add(motor);
  g.add(head);
  return g;
}

function buildPurifier({ w, d, h }, o) {
  const g = new THREE.Group();
  const dark = M('#2d2f33', { rough: 0.55 }), r = Math.min(w, d) * 0.09;
  const plinth = clamp(h * 0.02, 0.005, 0.014), capH = clamp(h * 0.075, 0.015, 0.05), gapH = capH * 0.22;
  const bodyH = h - plinth - capH - gapH;
  // Perforated intake: dots grow towards the floor. One texture column = 4 dots; v spans the body height.
  const tile = clamp(Math.min(w, d) * 0.095, 0.02, 0.05), asp = Math.round(((tile / 128) / (bodyH / 1024)) * 10) / 10;   // keeps the holes round
  const map = canvasTex('perf:' + asp, 128, 1024, (c, W, H) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    const pitchY = 32 * 0.87 / asp, rows = Math.floor((H * 0.7) / pitchY);
    for (let j = 0; j < rows; j++) {
      const t = j / (rows - 1), y = H - 6 - j * pitchY, rad = lerp(10.5, 3.2, Math.pow(t, 0.9));
      c.fillStyle = `rgba(54,56,60,${lerp(0.95, 0.75, t)})`;
      for (let k = -1; k < 5; k++) { c.beginPath(); c.ellipse((k + (j % 2 ? 0.5 : 0)) * 32 + 16, y, rad, rad / asp, 0, 0, 7); c.fill(); }
    }
  });
  const geo = slab(rrectPts(w, d, r, 0, 0, 6), null, bodyH, 0);
  const pos = geo.attributes.position, uv = geo.attributes.uv, nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(nor.getY(i)) > 0.5) { uv.setXY(i, 0.01, 0.99); continue; }        // caps: plain
    const along = Math.abs(nor.getZ(i)) > Math.abs(nor.getX(i)) ? pos.getX(i) : pos.getZ(i);
    uv.setXY(i, along / tile, pos.getY(i) / bodyH);
  }
  const body = new THREE.Mesh(geo, M(o.body, { rough: 0.5, map })); body.position.y = plinth; g.add(body);
  g.add(new THREE.Mesh(slab(rrectPts(w * 0.93, d * 0.93, r * 0.9), null, plinth + 0.002), dark));                         // recessed plinth
  const gap = new THREE.Mesh(slab(rrectPts(w * 0.9, d * 0.9, r * 0.9), null, gapH + 0.004), M('#18191b', { rough: 0.8 })); gap.position.y = plinth + bodyH - 0.002; g.add(gap);
  const cap = new THREE.Mesh(slab(rrectPts(w * 0.985, d * 0.985, r, 0, 0, 6), null, capH, Math.min(0.006, capH * 0.3)), dark); cap.position.y = h - capH; g.add(cap);
  // outlet grille: concentric ribs sunk into the lid
  const gr = Math.min(w, d) * 0.4;
  const well = new THREE.Mesh(new THREE.CircleGeometry(gr, 40), M('#151618', { rough: 0.7 })); well.rotation.x = -Math.PI / 2; well.scale.set(w / Math.min(w, d), d / Math.min(w, d), 1); well.position.y = h + 0.0004; g.add(well);
  for (let i = 1; i <= 7; i++) {
    const t = torus(M('#3d4046', { rough: 0.45 }), gr * (i / 7.4), gr * 0.022, 4, 36); t.rotation.x = Math.PI / 2; t.scale.set(w / Math.min(w, d), d / Math.min(w, d), 1); t.position.y = h; g.add(t);
  }
  // handle recesses on both flanks and a status ring on the front
  const hw = d * 0.26, hh = clamp(h * 0.035, 0.01, 0.025), hyy = plinth + bodyH * 0.86;
  for (const sx of [-1, 1]) g.add(rb(M('#1b1c1e', { rough: 0.7 }), 0.004, hh, hw, 0.0015, sx * (w / 2 - 0.0012), hyy, 0, 1));
  const ring = torus(M('#aab4c2', { rough: 0.4 }), Math.min(w, d) * 0.075, 0.0016, 4, 28); ring.position.set(-w * 0.27, plinth + bodyH * 0.84, d / 2 + 0.0004); g.add(ring);
  return g;
}

function buildLaundryCart({ w, d, h }, o) {
  const g = new THREE.Group();
  const steel = M(o.frame, { rough: 0.36, metal: 0.85 }), canvas = fabric(o.bag, { side: THREE.DoubleSide });
  const tr = clamp(Math.min(w, d) * 0.02, 0.004, 0.011);                        // frame tube radius
  const cr = clamp(h * 0.042, 0.012, 0.04);                                     // caster radius
  const yb = cr * 2 + tr + 0.008, yt = h - tr - 0.006;                          // base rail and top rail centre heights
  const x1 = w / 2 - tr - 0.003, z1 = d / 2 - tr - 0.003;                       // rails sit just inside the hem
  const rect = y => {
    const c = [[-x1, y, -z1], [x1, y, -z1], [x1, y, z1], [-x1, y, z1]];
    for (let i = 0; i < 4; i++) { g.add(rod(steel, tr, c[i], c[(i + 1) % 4], 8)); g.add(ball(steel, tr, ...c[i], 8, 6)); }
  };
  rect(yb); rect(yt);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(rod(steel, tr, [sx * x1, yb, sz * z1], [sx * x1, yt, sz * z1], 8));
  const nw = Math.max(2, Math.round(w / 0.13));                                 // wire shelf under the bag
  for (let i = 1; i < nw; i++) { const x = lerp(-x1, x1, i / nw); g.add(rod(steel, tr * 0.5, [x, yb, -z1], [x, yb, z1], 6)); }
  g.add(rod(steel, tr * 0.5, [-x1, yb, 0], [x1, yb, 0], 6));
  // swivel casters
  const rubber = M('#2a2a2c', { rough: 0.8 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * (x1 - cr * 0.3), cz = sz * (z1 - cr * 0.3), off = cr * 0.35;
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, cr * 0.62, 18), rubber); wheel.rotation.z = Math.PI / 2; wheel.position.set(cx, cr, cz - sz * off); g.add(wheel);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(cr * 0.45, cr * 0.45, cr * 0.7, 10), steel); hub.rotation.z = Math.PI / 2; hub.position.copy(wheel.position); g.add(hub);
    for (const s2 of [-1, 1]) g.add(box(steel, cr * 0.1, cr * 1.25, cr * 0.9, cx + s2 * cr * 0.4, cr * 0.85, cz - sz * off * 0.5));
    g.add(box(steel, cr * 0.95, cr * 0.12, cr * 1.1, cx, cr * 2.0, cz - sz * off * 0.4));
    g.add(cyl(steel, tr * 0.8, yb - cr * 2.05, cx, cr * 2.05, cz, tr * 0.8, 8));
  }
  // canvas bag hung inside the top rail, tapering and sagging towards the floor
  const bx = x1 - tr - 0.002, bz = z1 - tr - 0.002, cornerR = Math.min(bx, bz) * 0.22;
  const bagBottom = Number(o.bagDepth) > 0 ? Math.max(yb + 0.03, h - clamp(Number(o.bagDepth), 0.1, 1) * h) : yb + Math.max(0.03, (yt - yb) * 0.14);
  const ringAt = (y, k, belly) => rrectPts(2 * bx * k, 2 * bz * k, cornerR * k, 0, 0, 3).map(p => new THREE.Vector3(p.x * (1 + belly * (1 - Math.abs(p.y) / (bz * k)) * 0.5), y, -p.y * (1 + belly * (1 - Math.abs(p.x) / (bx * k)) * 0.5)));
  const rings = [];
  for (let i = 0; i <= 5; i++) { const t = i / 5; rings.push(ringAt(lerp(bagBottom, yt, t), lerp(0.84, 1, Math.pow(t, 0.7)), Math.sin(t * Math.PI) * 0.035)); }
  rings.unshift(ringAt(bagBottom - 0.012, 0.74, 0));
  rings.push(ringAt(h - 0.001, 1, 0));
  g.add(new THREE.Mesh(loft(rings, true), canvas));
  // hem folded over the top rail, bound in a darker tape
  const hem = (yA, yB, grow) => { const rr = [yA, yB].map(y => rrectPts(2 * (x1 + tr + grow), 2 * (z1 + tr + grow), cornerR + tr, 0, 0, 3).map(p => new THREE.Vector3(p.x, y, -p.y))); return loft(rr); };
  g.add(new THREE.Mesh(hem(yt - clamp(h * 0.07, 0.02, 0.07), h - 0.001, 0.0015), canvas));
  const lid = rrectPts(2 * (x1 + tr + 0.0015), 2 * (z1 + tr + 0.0015), cornerR + tr, 0, 0, 3), lidIn = rrectPts(2 * bx - 0.004, 2 * bz - 0.004, cornerR, 0, 0, 3);
  const top = new THREE.Mesh(slab(lid, [lidIn], 0.001), canvas); top.position.y = h - 0.001; g.add(top);
  const tape = new THREE.Mesh(hem(yt - clamp(h * 0.07, 0.02, 0.07) - 0.006, yt - clamp(h * 0.07, 0.02, 0.07) + 0.004, 0.0028), fabric(shade(o.bag, 0.5), { side: THREE.DoubleSide })); g.add(tape);
  if (o.handles === 'rope') {                                                  // a rope loop through two grommets on each long side
    const rope = fabric(o.rope || '#e9e4d8', { rough: 1 }), grom = M('#b9b9b4', { rough: 0.3, metal: 0.9 }), hx = w * 0.17, yg = h - clamp(h * 0.05, 0.015, 0.05), sag = clamp(h * 0.1, 0.03, 0.1);
    for (const sz of [-1, 1]) {
      const zf = sz * (z1 + tr + 0.004);
      const pts = [[-hx, yg, zf], [-hx * 0.75, yg - sag * 0.7, zf + sz * 0.006], [0, yg - sag, zf + sz * 0.01], [hx * 0.75, yg - sag * 0.7, zf + sz * 0.006], [hx, yg, zf]].map(q => new THREE.Vector3(...q));
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, clamp(h * 0.007, 0.003, 0.006), 6), rope));
      for (const sx of [-1, 1]) { const gm = torus(grom, 0.007, 0.0022, 6, 14); gm.position.set(sx * hx, yg, zf - sz * 0.001); g.add(gm); }
    }
  } else {
    // two leather pull straps on the front
    const strap = leather('#8a5a36'), sl = clamp(h * 0.16, 0.04, 0.16);
    for (const sx of [-1, 1]) {
      g.add(box(strap, 0.022, sl, 0.003, sx * w * 0.12, h - 0.005 - sl, z1 + tr + 0.0032));
      g.add(cyl(M('#c9a44a', { rough: 0.3, metal: 0.9 }), 0.004, 0.002, sx * w * 0.12, h - 0.03, z1 + tr + 0.0048, 0.004, 8).rotateX(Math.PI / 2));
    }
  }
  return g;
}

// ---------------------------------------------------------------- wall shelves (moved from extras.js)

/** Wall shelf. style 'cloud' (default): a board with three disc 'clouds' behind it; 'ledge': a shallow picture ledge, board plus
 *  a front lip and a low back rail; 'lip': a deeper board with a tall front lip rounded at the top corners. */
function buildWallShelf({ w, d, h }, o) {
  const g = new THREE.Group(), m = M(o.body, { rough: 0.62 });
  if (o.style === 'ledge') {
    const t = clamp(h * 0.32, 0.006, 0.02), lt = clamp(d * 0.1, 0.004, 0.012);
    g.add(rb(m, w, t, d, 0.002, 0, 0, 0, 2));                                                   // board
    g.add(rb(m, w, h, lt, 0.0015, 0, 0, d / 2 - lt / 2, 2));                                    // front lip
    g.add(rb(m, w, h * 0.85, lt * 0.9, 0.0015, 0, 0, -d / 2 + lt * 0.45, 2));                   // back rail against the wall
    return g;
  }
  if (o.style === 'lip') {                                                                     // curved tray: the lip sweeps out from the wall in a shallow arc
    const t = clamp(h * 0.16, 0.006, 0.02), lt = clamp(d * 0.08, 0.004, 0.01), n = 24;
    const front = k => { const pts = []; for (let i = 0; i <= n; i++) { const u = i / n * 2 - 1, x = u * (w / 2 - k), z = -d / 2 + (d - k) * Math.pow(1 - Math.pow(Math.abs(u), 3.2), 0.5); pts.push(V2(x, -Math.max(-d / 2 + k * 0.5, z))); } return pts; };
    const outline = k => ccw([V2(-(w / 2 - k), d / 2 - k * 0.5 + 1e-4), ...front(k).reverse().map(p => V2(-p.x, p.y)).reverse(), V2(w / 2 - k, d / 2 - k * 0.5 + 1e-4)]);
    const boardGeo = slab(outline(0), null, t, Math.min(0.002, t * 0.3));
    g.add(new THREE.Mesh(boardGeo, m));
    const outer = front(0), inner = front(lt);
    const lip = ccw([...outer, ...inner.slice().reverse()]);
    g.add(new THREE.Mesh(slab(lip, null, h, Math.min(0.0025, lt * 0.4)), m));
    return g;
  }
  g.add(rb(m, w, Math.min(0.02, h * 0.15), d, 0.006, 0, Math.min(0.02, h * 0.15), 0, 3));
  for (const [x, r] of [[-0.3, 0.3], [0, 0.42], [0.3, 0.32]]) { const c = cyl(m, h * r * 1.6, 0.015, 0, 0, 0, h * r * 1.6, 28); c.rotation.x = Math.PI / 2; c.position.set(x * w * 0.7, h * 0.45, -d / 2 + 0.008); g.add(c); }
  return g;
}

// ---------------------------------------------------------------- speaker on a stand (moved from extras.js)

/** Grille: fine perforations on a light ground (tints with the material colour). */
function grilleMat(hex) {
  const map = canvasTex('grille', 128, 128, (c, W, H) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H); c.fillStyle = 'rgba(90,90,90,0.55)';
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) { c.beginPath(); c.arc((i + (j % 2) * 0.5) * 8 + 2, j * 8 + 4, 1.6, 0, 7); c.fill(); }
  }, { repeat: [14, 14] });
  return M(hex, { rough: 0.85, map });
}
/** Squircle ring (|x/a|^n + |y/b|^n = 1) at depth z. */
function squircle(a, b, z, n = 2.8, seg = 28) {
  const out = [];
  for (let i = 0; i < seg; i++) { const t = (i / seg) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); out.push(new THREE.Vector3(Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * a, Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * b, z)); }
  return out;
}
/** Sonos Era 300 style speaker on its floor stand: thin round base, slim pole, a small cradle, and the hourglass speaker
 *  (wide rounded faces front and back, pinched waist) lying level with a perforated grille on the front face. */
function buildSpeakerStand({ w, d, h }, o) {
  const g = new THREE.Group();
  const body = M(o.body, { rough: 0.55 }), satin = M(shade(o.body, 0.97), { rough: 0.4 });
  const R = Math.min(w, d) / 2, bt = clamp(h * 0.014, 0.008, 0.018);
  const sw = Math.min(w * 0.81, 0.4), sh = Math.min(sw * 0.615, h * 0.2), sd = Math.min(d * 0.95, sw * 0.71), yc = h - sh / 2;
  // base disc with a softly rounded rim, scaled to an ellipse if the footprint is not square
  const base = lathe(satin, [[0, 0], [R - 0.004, 0], [R, 0.003], [R, bt - 0.004], [R - 0.005, bt], [R * 0.2, bt + 0.001], [0, bt + 0.001]], 48);
  base.scale.set(w / (2 * R), 1, d / (2 * R)); g.add(base);
  const pr = clamp(h * 0.0135, 0.008, 0.02), yCr = h - sh - clamp(sh * 0.08, 0.004, 0.014);
  g.add(cyl(body, pr * 1.6, 0.02, 0, bt, 0, pr, 20));                               // collar where the pole meets the base
  g.add(cyl(body, pr, yCr - bt - 0.01, 0, bt + 0.01, 0, pr, 20));
  g.add(cyl(body, pr * 1.3, yc - yCr, 0, yCr, 0, pr * 2.6, 20));                   // cradle flaring up under the waist
  // speaker: an hourglass lying on its side, its axis along X: oval ends that flare out, a pinched waist, recessed grilles in both ends
  const rings = [], n = 12, ring = (a, b, x) => squircle(a, b, 0, 2.3, 28).map(p => new THREE.Vector3(x, p.y, p.x)).reverse();
  for (let i = 0; i <= n; i++) {
    const t = i / n, k = Math.pow(Math.sin(t * Math.PI), 1.3), e = Math.min(t, 1 - t) / 0.07, roll = e < 1 ? 1 - 0.1 * (1 - Math.sin(e * Math.PI / 2)) : 1;
    rings.push(ring(sd / 2 * (1 - 0.15 * k) * roll, sh / 2 * (1 - 0.13 * k) * roll, lerp(-sw / 2, sw / 2, t)));
  }
  const shell = new THREE.Mesh(loft(rings), body); shell.position.y = yc; g.add(shell);
  const gr = grilleMat(shade(o.body, 0.97)), lip = M(shade(o.body, 0.8), { rough: 0.8 });
  for (const sx of [-1, 1]) {
    const pts = squircle(sd / 2 * 0.86, sh / 2 * 0.86, 0, 2.3, 28).map(p => V2(p.x, p.y));
    const recess = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(squircle(sd / 2 * 0.9, sh / 2 * 0.9, 0, 2.3, 28).map(p => V2(p.x, p.y))), 1), lip);
    recess.rotation.y = sx * Math.PI / 2; recess.position.set(sx * (sw / 2 - 0.0045), yc, 0); g.add(recess);
    const face = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(pts), 1), gr);
    face.rotation.y = sx * Math.PI / 2; face.position.set(sx * (sw / 2 - 0.004), yc, 0); g.add(face);
  }
  g.add(rb(M(shade(o.body, 0.9), { rough: 0.5 }), sw * 0.18, 0.002, sd * 0.2, 0.0008, 0, yc + sh / 2 * 0.76 - 0.001, 0, 1));   // touch controls in the dip on top
  return g;
}

// ---------------------------------------------------------------- registry

register({ type: 'tv', label: 'TV (65 in)', category: 'Decor', mount: 'wall', size: { w: 1.45, d: 0.06, h: 0.83 }, colors: {}, options: { stand: [false, true] }, build: buildTV });
register({ type: 'floor-mirror', label: 'Leaning floor mirror', category: 'Decor', mount: 'floor', size: { w: 1.0, d: 0.25, h: 2.0 }, colors: { frame: '#e9e9e6' }, options: { finish: ['metal', 'painted'] }, build: buildFloorMirror });
register({ type: 'wall-mirror', label: 'Wall mirror', category: 'Decor', mount: 'wall', size: { w: 0.95, d: 0.03, h: 0.62 }, colors: { frame: '#c9a44a' }, options: { style: MIRROR_STYLES }, build: buildWallMirror });
register({ type: 'wall-art', label: 'Framed wall art', category: 'Decor', mount: 'wall', size: { w: 0.9, d: 0.04, h: 1.2 }, colors: { frame: '#151515' }, options: { style: Object.keys(ART) }, build: buildWallArt });
register({ type: 'rug', label: 'Area rug', category: 'Decor', mount: 'floor', size: { w: 2.4, d: 1.7, h: 0.012 }, colors: { rug: '#d9d4c9' }, build: buildRug });
register({ type: 'round-rug', label: 'Round rug', category: 'Decor', mount: 'floor', size: { w: 1.8, d: 1.8, h: 0.012 }, colors: { rug: '#d9d4c9' }, build: buildRoundRug });
register({ type: 'tower-fan', label: 'Pedestal / tower fan', category: 'Decor', mount: 'floor', size: { w: 0.34, d: 0.34, h: 1.1 }, colors: { body: '#f2f2f0' }, options: { style: ['pedestal', 'tower'] }, build: buildFan });
register({ type: 'air-purifier', label: 'Air purifier', category: 'Decor', mount: 'floor', size: { w: 0.38, d: 0.38, h: 0.58 }, colors: { body: '#f4f4f2' }, build: buildPurifier });
register({ type: 'geo-mirror', label: 'Geometric gold mirror', category: 'Decor', mount: 'wall', size: { w: 0.61, d: 0.03, h: 0.914 }, colors: { frame: '#c2a874', tint: '#b09660' }, build: buildGeoMirror });
register({ type: 'framed-print', label: 'Framed print', category: 'Decor', mount: 'wall', size: { w: 0.4, d: 0.03, h: 0.5 }, colors: { frame: '#f1efea', print: '#8aa08f' }, options: { art: ['block', ...Object.keys(PRINTS)] }, build: buildFramedPrint });
register({ type: 'wall-shelf', label: 'Wall shelf', category: 'Storage', mount: 'wall', size: { w: 0.6, d: 0.14, h: 0.24 }, colors: { body: '#f4f2ee' }, options: { style: ['cloud', 'ledge', 'lip'] }, build: buildWallShelf });
register({ type: 'speaker-stand', label: 'Speaker on stand', category: 'Decor', mount: 'floor', size: { w: 0.32, d: 0.32, h: 1.118 }, colors: { body: '#f2f2f0' }, build: buildSpeakerStand });
register({ type: 'laundry-cart', label: 'Laundry cart', category: 'Decor', mount: 'floor', size: { w: 0.62, d: 0.45, h: 0.82 }, colors: { bag: '#ece8dd', frame: '#2a2a2c' }, build: buildLaundryCart });

/* ================================================================== soft props and the ADU branch light == */
// Throw blanket: a folded slab draped over the foot of a bed, with a few soft ridges and a fringe along one end.
function buildThrow({ w, d, h }, opts) {
  const g = new THREE.Group(), fab = fabric(opts.fabric || '#8a6a4f', { rough: 1 }), r = rnd(57);
  const rb = (ww, hh, dd, x, y, z, ry) => { const m = new THREE.Mesh(new RoundedBoxGeometry(ww, hh, dd, 3, Math.min(hh, ww, dd) * 0.45), fab); m.position.set(x, y + hh / 2, z); m.rotation.y = ry; return m; };
  g.add(rb(w, h * 0.55, d, 0, 0, 0, 0));
  for (let i = 0; i < 4; i++) g.add(rb(w * (0.82 + r() * 0.14), h * 0.5, d * 0.2, (r() - 0.5) * w * 0.04, h * 0.5, (-0.36 + i * 0.24) * d, (r() - 0.5) * 0.05));
  for (let i = 0; i < 14; i++) g.add(box(fab, w * 0.012, h * 0.3, d * 0.06, (-0.47 + i * 0.94 / 13) * w, 0, d * 0.47));
  return g;
}
// Accent pillow: a square cushion, plump in the middle, leaning back a few degrees.
function buildPillow({ w, d, h }, opts) {
  const g = new THREE.Group(), fab = fabric(opts.fabric || '#6b4f3a', { rough: 1 }), welt = fabric(opts.trim || opts.fabric || '#6b4f3a');
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 14), fab); body.scale.set(w, h, d * 0.9); body.position.y = h / 2;
  const geo = body.geometry.clone(), p = geo.attributes.position;      // square the silhouette: push the sphere towards a pillow shape
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), k = 1 / Math.pow(Math.pow(Math.abs(x * 2), 6) + Math.pow(Math.abs(y * 2), 6) + 1e-9, 1 / 6); const rr = Math.hypot(x, y) * 2; const f = lerp(1, Math.min(k, 1.6), Math.min(1, rr)); p.setX(i, x * f); p.setY(i, y * f); }
  geo.computeVertexNormals(); body.geometry = geo;
  const tilt = new THREE.Group(); tilt.add(body);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const c = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), welt); c.position.set(sx * w * 0.47, h / 2 + sy * h * 0.47, 0); tilt.add(c); }
  tilt.rotation.x = -0.22; g.add(tilt);
  return g;
}
// Branch chandelier: slender wood sticks fanning out from a ceiling stem, small warm bulbs at some tips (ADU living, photo 31).
function buildBranchLight({ w, d, h }, opts) {
  const g = new THREE.Group(), wd = M(opts.wood || '#b8946a', { rough: 0.7 }), bulb = M('#fff3d6', { emissive: '#ffd9a0', emissiveIntensity: 1.6, rough: 0.4 }), r = rnd(31);
  g.add(cyl(metal('brass'), 0.05, 0.02, 0, h - 0.02, 0, 0.05, 16)); g.add(rod(wd, 0.008, [0, h * 0.35, 0], [0, h - 0.02, 0], 6));
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2 + r() * 0.4, len = 0.55 + r() * 0.45, y0 = h * (0.3 + r() * 0.25), y1 = h * (0.02 + r() * 0.5);
    const b = [Math.cos(a) * w / 2 * len, y1, Math.sin(a) * d / 2 * len], o = [Math.cos(a + 2.6) * w * 0.12 * r(), y0, Math.sin(a + 2.6) * d * 0.12 * r()];
    g.add(rod(wd, 0.007, o, b, 6));
    if (i % 3 === 0) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), bulb); s.position.set(b[0], b[1], b[2]); g.add(s); }
  }
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.add(rod(wd, 0.007, [0, h * 0.35, 0], [x * w / 2, h * 0.012, z * d / 2], 6));   // tips that fix the footprint
  return g;
}
register({ type: 'throw-blanket', label: 'Throw blanket', category: 'Decor', mount: 'surface', size: { w: 1.5, d: 0.6, h: 0.06 }, colors: { fabric: '#8a6a4f' }, build: buildThrow });
register({ type: 'accent-pillow', label: 'Accent pillow', category: 'Decor', mount: 'surface', size: { w: 0.5, d: 0.2, h: 0.45 }, colors: { fabric: '#6b4f3a' }, build: buildPillow });
register({ type: 'branch-chandelier', label: 'Branch chandelier', category: 'Decor', mount: 'ceiling', size: { w: 1.7, d: 1.1, h: 0.5 }, colors: { wood: '#b8946a' }, build: buildBranchLight });
