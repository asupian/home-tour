// Tables: coffee, side, dining, counter, desk, nightstand.
// Also exports the fine-detail helpers (light bevelled boxes, shaped slabs, tapered legs, reeded walls,
// pulls) that storage.js and lamps.js reuse. Everything is derived from `size`; nothing is scaled to fit.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { register } from './catalog.js';
import { M, wood, metal, stone, box, rnd } from './parts.js';

// ───────────────────────────── shared helpers ─────────────────────────────

export const TAU = Math.PI * 2;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const tag = (mesh, name) => { mesh.name = name; return mesh; };
/** Scale a hex colour's brightness (darker legs, back panels, shadow gaps). */
export function shade(hex, k) { const c = new THREE.Color(hex); c.multiplyScalar(k); return '#' + c.getHexString(); }
/** Near-black matte fill behind doors and drawer fronts so the reveals read as shadow gaps. */
export const voidMat = () => M('#15110e', { rough: 0.95 });
/** Lacquer / painted finish. */
export const lacquer = (color, rough = 0.42) => M(color, { rough });

export const styleOf = (def, opts, key = 'style') => { const list = def[key + 's']; return list.includes(opts[key]) ? opts[key] : list[0]; };
/** Resolved colours: a non-default style swaps in its own palette for any colour still at the type default. */
export function palette(def, opts, style) {
  const out = {}, sc = (def.styleColors && def.styleColors[style]) || {};
  for (const k of Object.keys(def.colors)) { const v = opts[k]; out[k] = (v === undefined || v === def.colors[k]) && sc[k] ? sc[k] : (v ?? def.colors[k]); }
  return out;
}

/** Swap UVs so a wood map's grain runs up the part (legs, doors, side panels). */
export function vg(mesh) { const uv = mesh.geometry.attributes.uv; if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i)); return mesh; }

/** Light bevelled box, 108 triangles (parts.rbox is 972). (x, z) centre, y bottom, like parts.box. */
export function bev(mat, w, h, d, x = 0, y = 0, z = 0, r = 0.004, seg = 1) {
  const rr = Math.max(0.0004, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, rr), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

function setUV(g, mode) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  g.computeBoundingBox();
  const b = g.boundingBox, sx = Math.max(b.max.x - b.min.x, 1e-6), sz = Math.max(b.max.z - b.min.z, 1e-6);
  for (let i = 0; i < p.count; i++) {
    if (mode === 'y') { uv[2 * i] = p.getY(i) * 1.6; uv[2 * i + 1] = (p.getX(i) + p.getZ(i)) * 3; }   // grain runs up the part
    else { uv[2 * i] = (p.getX(i) - b.min.x) / sx; uv[2 * i + 1] = (p.getZ(i) - b.min.z) / sz; }       // one un-tiled sheet seen from above
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * Geometry lofted through stacked rings. Every ring is [[x, y, z], ...] with the same point count, wound +X -> +Z
 * (x = cos a, z = sin a), listed bottom to top. Faces come out facing away from the ring centre.
 * opts: capBottom, capTop (fan caps), hardCaps (caps get their own vertices = crisp ends), flat (faceted), uv 'plan' | 'y'.
 */
export function ringsGeometry(rings, o = {}) {
  const { capBottom = true, capTop = true, hardCaps = false, flat = false, uv = 'plan' } = o;
  const n = rings[0].length, pos = [], idx = [];
  for (const ring of rings) for (const p of ring) pos.push(p[0], p[1], p[2]);
  for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < n; i++) {
    const a = r * n + i, b = r * n + (i + 1) % n;
    idx.push(a, a + n, b, b, a + n, b + n);
  }
  const cap = (ringIndex, top) => {
    const ring = rings[ringIndex];
    let base = ringIndex * n;
    if (hardCaps) { base = pos.length / 3; for (const p of ring) pos.push(p[0], p[1], p[2]); }
    const c = pos.length / 3;
    let cx = 0, cy = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cy += p[1]; cz += p[2]; }
    pos.push(cx / n, cy / n, cz / n);
    for (let i = 0; i < n; i++) { const a = base + i, b = base + (i + 1) % n; if (top) idx.push(c, b, a); else idx.push(c, a, b); }
  };
  if (capBottom) cap(0, false);
  if (capTop) cap(rings.length - 1, true);
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  setUV(g, uv);
  return g;
}
export function loft(mat, rings, o) { return new THREE.Mesh(ringsGeometry(rings, o), mat); }

/** Superellipse outline: n = 2 is an ellipse, 5-8 a soft "squircle" with gently bowed sides. Returns inset -> [[x, z], ...]. */
export function ovalOutline(w, d, n = 2, seg = 48) {
  return (inset = 0) => {
    const a = Math.max(w / 2 - inset, 1e-4), b = Math.max(d / 2 - inset, 1e-4), pts = [];
    for (let i = 0; i < seg; i++) {
      const s = i / seg * TAU, phi = n > 2.01 ? s + 0.14 * Math.sin(4 * s) : s;   // crowd samples into the corners
      const c = Math.cos(phi), sn = Math.sin(phi);
      const rho = n === 2 ? 1 : Math.pow(Math.pow(Math.abs(c), n) + Math.pow(Math.abs(sn), n), -1 / n);
      pts.push([a * rho * c, b * rho * sn]);
    }
    return pts;
  };
}
/** Rounded rectangle outline. r: one radius or [frontRight, frontLeft, backLeft, backRight]. k arc steps per corner. */
export function rrectOutline(w, d, r = 0.02, k = 5) {
  return (inset = 0) => {
    const hw = Math.max(w / 2 - inset, 1e-4), hd = Math.max(d / 2 - inset, 1e-4), pts = [];
    const rr = (Array.isArray(r) ? r : [r, r, r, r]).map(v => clamp(v - inset, 0.0004, Math.min(hw, hd)));
    const cs = [[hw - rr[0], hd - rr[0], rr[0]], [-(hw - rr[1]), hd - rr[1], rr[1]], [-(hw - rr[2]), -(hd - rr[2]), rr[2]], [hw - rr[3], -(hd - rr[3]), rr[3]]];
    cs.forEach(([cx, cz, rad], q) => { for (let i = 0; i <= k; i++) { const a = (q + i / k) * Math.PI / 2; pts.push([cx + rad * Math.cos(a), cz + rad * Math.sin(a)]); } });
    return pts;
  };
}
function edgeProfile(t, edge, e) {
  e = Math.min(e, t / 2 - 1e-4);
  let p;
  if (edge === 'knife') { const u = Math.min(t * 1.5, 0.05), s = Math.min(0.006, t / 4); p = [[u, 0], [0.0012, t - s], [0, t - s * 0.5], [0.0015, t]]; }
  else if (edge === 'bullnose') { const r = t / 2; p = []; for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + i / 6 * Math.PI; p.push([r - r * Math.cos(a), r + r * Math.sin(a)]); } }
  else if (edge === 'soft') {
    p = [];
    for (let i = 0; i <= 3; i++) { const a = i / 3 * Math.PI / 2; p.push([e - e * Math.sin(a), e - e * Math.cos(a)]); }
    for (let i = 0; i <= 3; i++) { const a = i / 3 * Math.PI / 2; p.push([e - e * Math.cos(a), t - e + e * Math.sin(a)]); }
  } else p = [[e, 0], [0, e], [0, t - e], [e, t]];
  p.push([p[p.length - 1][0] + 0.004, t]);   // keeps the eased edge's shading off the flat top
  return p;
}
/** Slab of thickness t with a shaped edge ('bevel' | 'soft' | 'knife' | 'bullnose') following outline(inset). y = underside. */
export function plate(mat, outline, t, y = 0, edge = 'bevel', e = 0.004) {
  const rings = edgeProfile(t, edge, e).map(([ins, py]) => outline(ins).map(([x, z]) => [x, y + py, z]));
  return new THREE.Mesh(ringsGeometry(rings), mat);
}

function circleSec(c, r, seg) { const out = []; for (let i = 0; i < seg; i++) { const a = i / seg * TAU; out.push([c[0] + r * Math.cos(a), c[2] + r * Math.sin(a)]); } return out; }
/** Chamfered rectangle section, half-length hl along direction `ang`, half-width hw across it, centred on c = [x, y, z]. */
export function rectSec(c, hl, hw, ang = 0, ch = Math.min(hl, hw) * 0.16) {
  const loc = [[hl, -hw + ch], [hl, hw - ch], [hl - ch, hw], [-hl + ch, hw], [-hl, hw - ch], [-hl, -hw + ch], [-hl + ch, -hw], [hl - ch, -hw]];
  const co = Math.cos(ang), si = Math.sin(ang);
  return loc.map(([u, v]) => [c[0] + u * co - v * si, c[2] + u * si + v * co]);
}
/**
 * Tapered leg from `bot` up to `top` ([x, y, z]) whose ends are cut level, so a splayed leg stands flat on the floor.
 * Round by default (rTop / rBot radii); square: chamfered square section (rTop / rBot are half-widths).
 */
export function leg(mat, top, bot, rTop, rBot, o = {}) {
  const { seg = 12, square = false } = o;
  const sec = (c, r) => (square ? rectSec(c, r, r, 0) : circleSec(c, r, seg));
  const ring = (c, r) => sec(c, r).map(([x, z]) => [x, c[1], z]);
  return new THREE.Mesh(ringsGeometry([ring(bot, rBot), ring(top, rTop)], { hardCaps: !square, flat: square, uv: 'y' }), mat);
}
/** Four mirrored legs: tops at (±tx, yTop, ±tz), feet at (±fx, 0, ±fz). */
export function legs(mat, tx, tz, fx, fz, yTop, rTop, rBot, o) {
  const out = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(leg(mat, [sx * tx, yTop, sz * tz], [sx * fx, 0, sz * fz], rTop, rBot, o));
  return out;
}

/** Surface of revolution from an outside profile [[r, y], ...] listed bottom to top. Keep seg a multiple of 4. */
export function lathe(mat, pts, seg = 32, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(Math.max(p[0], 0), p[1])), seg), mat);
  m.position.set(x, y, z);
  return m;
}

/** Prism from a (z, y) outline extruded along X from x0 to x1, with a hairline bevel (side panels, trestle feet). */
export function profileX(mat, pts, x0, x1, b = 0.0015) {
  const T = x1 - x0, bb = Math.min(b, T / 2 - 1e-4);
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))),
    { depth: T - 2 * bb, bevelEnabled: true, bevelThickness: bb, bevelSize: bb, bevelOffset: -bb, bevelSegments: 1, curveSegments: 1 });
  g.rotateY(-Math.PI / 2);
  g.translate(x1 - bb, 0, 0);
  return new THREE.Mesh(g, mat);
}

/** Thin tube following a horizontal ellipse (semi-axes a, b) centred at height y. */
export function hoop(mat, a, b, y, r = 0.006, seg = 48, rad = 6) {
  const pos = [], idx = [];
  for (let i = 0; i < seg; i++) {
    const p = i / seg * TAU, c = Math.cos(p), s = Math.sin(p);
    let nx = b * c, nz = a * s;
    const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
    for (let j = 0; j < rad; j++) { const q = j / rad * TAU, o = Math.cos(q) * r; pos.push(a * c + nx * o, y + Math.sin(q) * r, b * s + nz * o); }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < rad; j++) {
    const A = i * rad + j, B = ((i + 1) % seg) * rad + j, C = i * rad + (j + 1) % rad, D = ((i + 1) % seg) * rad + (j + 1) % rad;
    idx.push(A, C, B, C, D, B);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  setUV(g, 'plan');
  return new THREE.Mesh(g, mat);
}

/**
 * Ribbed surface of revolution; ribs are separated by crisp lines. profile = [[r, y], ...] bottom to top.
 * depth < 0: concave flutes between sharp arrises (columns, bubble-lamp skins). depth > 0: convex reeds.
 * Either way the outermost surface sits exactly on the profile radius. Keep `ribs` a multiple of 4. sz squashes Z.
 */
export function ribbed(mat, profile, ribs = 24, depth = -0.01, k = 4, sz = 1) {
  const rMax = Math.max(...profile.map(p => p[0])), rows = profile.length, pos = [], uv = [], idx = [];
  for (let r = 0; r < ribs; r++) {
    const base = pos.length / 3;
    for (let j = 0; j <= k; j++) {
      const f = j / k, a = (r + f - (depth > 0 ? 0.5 : 0)) / ribs * TAU, c = Math.cos(a), s = Math.sin(a);
      const o = depth < 0 ? depth * Math.sin(Math.PI * f) : depth * (Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2)) - 1);
      for (let i = 0; i < rows; i++) {
        const pr = profile[i][0], rr = pr + o * (pr / rMax);
        pos.push(rr * c, profile[i][1], rr * s * sz);
        uv.push((r + f) / ribs * 3, i / (rows - 1));
      }
    }
    for (let j = 0; j < k; j++) for (let i = 0; i + 1 < rows; i++) {
      const A = base + j * rows + i, B = A + rows, C = A + 1, D = B + 1;
      idx.push(A, C, B, B, C, D);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

/**
 * Reeded (half-round ribbed) vertical wall along a plan polyline pts = [[x, z], ...] travelling +X -> +Z,
 * so the ribs stand out on the outside. Rib count follows the path length. fill < 1 leaves a groove between
 * ribs (put a dark `ribbon` behind it); depth 0 with one rib is a plain ribbon.
 */
export function reededWall(mat, pts, y0, y1, pitch = 0.02, depth = 0.008, k = 4, fill = 1) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = L[L.length - 1], n = Math.max(1, Math.round(total / pitch));
  const segN = [];
  for (let i = 0; i + 1 < pts.length; i++) { const tx = pts[i + 1][0] - pts[i][0], tz = pts[i + 1][1] - pts[i][1], l = Math.hypot(tx, tz) || 1; segN.push([tz / l, -tx / l]); }
  const vN = pts.map((_, i) => { const a = segN[Math.max(0, i - 1)], b = segN[Math.min(segN.length - 1, i)], x = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; });
  const at = s => {
    let i = 1;
    while (i < L.length - 1 && L[i] < s) i++;
    const t = clamp((s - L[i - 1]) / Math.max(L[i] - L[i - 1], 1e-9), 0, 1);
    const nx = lerp(vN[i - 1][0], vN[i][0], t), nz = lerp(vN[i - 1][1], vN[i][1], t), nl = Math.hypot(nx, nz) || 1;
    return [lerp(pts[i - 1][0], pts[i][0], t), lerp(pts[i - 1][1], pts[i][1], t), nx / nl, nz / nl];
  };
  const pos = [], uv = [], idx = [], lift = depth > 0 ? Math.min(0.0005, depth / 4) : 0;
  for (let r = 0; r < n; r++) {
    const base = pos.length / 3;
    for (let j = 0; j <= k; j++) {
      const f = j / k, s = (r + (1 - fill) / 2 + fill * f) / n * total, [x, z, nx, nz] = at(s);
      const off = lift + (depth - lift) * Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
      pos.push(x + nx * off, y0, z + nz * off, x + nx * off, y1, z + nz * off);
      uv.push(0, s * 4, (y1 - y0) * 1.4, s * 4);
    }
    for (let j = 0; j < k; j++) { const a = base + 2 * j, b = a + 2; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}
/** Plain vertical wall following a plan polyline (same winding rule as reededWall). */
export function ribbon(mat, pts, y0, y1) { return reededWall(mat, pts, y0, y1, 1e9, 0, Math.max(1, pts.length - 1) * 2); }

/** Curved wall segment: outer radius R, thickness th, plan angles a0..a1 (x = cos, z = sin), from y0 to y1. */
export function arcPanel(mat, R, th, a0, a1, y0, y1, seg = 10) {
  const sec = [];
  for (let i = 0; i <= seg; i++) { const a = lerp(a0, a1, i / seg); sec.push([R * Math.cos(a), R * Math.sin(a)]); }
  for (let i = seg; i >= 0; i--) { const a = lerp(a0, a1, i / seg); sec.push([(R - th) * Math.cos(a), (R - th) * Math.sin(a)]); }
  return loft(mat, [sec.map(([x, z]) => [x, y0, z]), sec.map(([x, z]) => [x, y1, z])], { capBottom: false, capTop: false, uv: 'y' });
}

/** C-shaped bar pull standing off a +Z face; (x, y, z) is the centre of its footprint on that face. */
export function pull(mat, len, x, y, z, vertical = false, stand = 0.022, th = 0.008) {
  const u = len / 2, s = new THREE.Shape(), b = 0.001;
  s.moveTo(-u, 0); s.lineTo(-u, stand); s.lineTo(u, stand); s.lineTo(u, 0); s.lineTo(u - th, 0);
  s.lineTo(u - th, stand - th); s.lineTo(-u + th, stand - th); s.lineTo(-u + th, 0); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: th - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -(th / 2 - b));
  g.rotateX(Math.PI / 2);                 // stand-off -> +Z, bar thickness -> Y
  if (vertical) g.rotateZ(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  return m;
}
/** Small turned knob on a +Z face. */
export function knob(mat, r, x, y, z) {
  const g = new THREE.LatheGeometry([[0.42 * r, 0], [0.38 * r, 0.7 * r], [0.95 * r, 1.0 * r], [r, 1.3 * r], [0.75 * r, 1.6 * r], [0, 1.68 * r]].map(p => new THREE.Vector2(p[0], p[1])), 12);
  g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  return m;
}

/** Holder for round pieces: build at diameter w, squash Z to reach depth d. */
function roundGroup(g, w, d) { const s = new THREE.Group(); s.scale.z = d / w; g.add(s); return s; }

// Local canvas textures (parts.js keeps its own cache private). Browser only: in node they return null and the
// material falls back to its flat colour.
const HAS_DOM = typeof document !== 'undefined';
const texCache = new Map();
function canvasMap(key, w, h, draw) {
  if (!HAS_DOM) return null;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  texCache.set(key, t);
  return t;
}
/**
 * Polished Carrara-like marble with cloudy grey drifts and busy branching veins, painted once over a plan-mapped
 * top (aspect = width / depth of the slab, so veins are not stretched). `veins` is the vein colour.
 */
function marble(color, veins = '#8d96a0', aspect = 2, seed = 7) {
  const W = 1024, H = Math.round(clamp(1024 / aspect, 256, 1024));
  const map = canvasMap(`marble${color}${veins}${H}${seed}`, W, H, (g, w, h) => {
    const r = rnd(seed * 7919 + 17), v = new THREE.Color(veins), rgb = a => `rgba(${Math.round(v.r * 255)},${Math.round(v.g * 255)},${Math.round(v.b * 255)},${a})`;
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const blob = (x, y, rad, al) => { const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, rgb(al)); gr.addColorStop(1, rgb(0)); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); };
    for (let i = 0; i < 140; i++) blob(r() * w, r() * h, 40 + r() * 140, 0.07 + r() * 0.14);   // broad grey clouding
    // mottled drifts: clusters of small soft specks that read as the busy, smoky grey of Carrara
    for (let i = 0; i < 150; i++) {
      const cx = r() * w, cy = r() * h, sx = 20 + r() * 110, sy = 10 + r() * 60, n = 60 + Math.floor(r() * 140), al = 0.08 + r() * 0.2;
      for (let k = 0; k < n; k++) {
        const u = (r() + r() + r() - 1.5) * sx, v = (r() + r() + r() - 1.5) * sy;
        blob(cx + u, cy + v, 2 + r() * 7, al * (0.5 + r()));
      }
    }
    // fine veins: short-stepped, wiggly, branching hairlines
    const vein = (x, y, ang, len, lw, al, depth) => {
      const n = Math.max(8, Math.round(len / 6));
      g.lineCap = 'round'; g.lineJoin = 'round';
      let pts = [[x, y]];
      for (let k = 0; k < n; k++) {
        ang += (r() - 0.5) * 0.55; x += Math.cos(ang) * 6; y += Math.sin(ang) * 6; pts.push([x, y]);
        if (depth < 2 && r() < 0.05) vein(x, y, ang + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.9), len * (0.2 + r() * 0.3), lw * 0.7, al * 0.85, depth + 1);
      }
      g.strokeStyle = rgb(al); g.lineWidth = lw; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.stroke();
    };
    g.filter = 'blur(1.5px)';
    for (let i = 0; i < 10; i++) vein(r() * w, r() * h, -0.5 + r(), w * (0.3 + r() * 0.5), 3 + r() * 5, 0.08 + r() * 0.08, 1);
    g.filter = 'blur(0.4px)';
    for (let i = 0; i < 12; i++) vein(r() * w, r() * h, -0.7 + r() * 1.4, w * (0.15 + r() * 0.35), 0.6 + r() * 0.9, 0.1 + r() * 0.15, 0);
    g.filter = 'none';
    for (let i = 0; i < 6000; i++) { g.fillStyle = rgb(r() * 0.08); g.fillRect(r() * w, r() * h, 1.5, 1.5); }
  });
  return M(map ? '#ffffff' : color, { rough: 0.2, map, clearcoat: 0.6, clearcoatRough: 0.08 });
}
/** Flat band ring (a strap bent to a plan outline): outer outline(0), wall th thick, from y0 up hgt. */
function band(mat, outline, th, y0, hgt) {
  const o = outline(0), i = outline(th);
  const s = new THREE.Shape(o.map(([x, z]) => new THREE.Vector2(x, -z)));
  s.holes.push(new THREE.Path(i.map(([x, z]) => new THREE.Vector2(x, -z)).reverse()));
  const b = Math.min(0.0012, th / 3, hgt / 3);
  const geo = new THREE.ExtrudeGeometry(s, { depth: hgt - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0 + b, 0);
  return new THREE.Mesh(geo, mat);
}
/** Stadium (racetrack) outline: straight long sides, round ends. */
const stadium = (w, d, k = 10) => rrectOutline(w, d, Math.min(w, d) / 2 * 0.999, k);

// ───────────────────────────── coffee table ─────────────────────────────

const COFFEE = {
  type: 'coffee-table', label: 'Coffee table', category: 'Tables', mount: 'floor',
  size: { w: 1.2, d: 0.75, h: 0.4 },
  colors: { top: '#ece9e3', base: '#1b1b1d' },
  styles: ['slab', 'wood'],
  styleColors: { wood: { top: '#b08a5e', base: '#a37e54' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(COFFEE, opts), c = palette(COFFEE, opts, style);
    const { w, d, h } = size;
    if (style === 'wood') {
      const top = wood(c.top), base = wood(c.base);
      const t = clamp(0.026 + 0.008 * w, 0.03, 0.045), yU = h - t;
      g.add(tag(bev(top, w, t, d, 0, yU, 0, 0.006, 2), 'top'));
      const lt = clamp(0.021 * Math.sqrt(w / 1.2) + 0.002, 0.018, 0.028), lb = lt * 0.7;
      const inset = clamp(0.035 * w, 0.02, 0.05), lx = w / 2 - inset - lt, lz = d / 2 - inset - lt;
      for (const m of legs(base, lx, lz, lx, lz, yU, lt, lb, { square: true })) g.add(m);
      const ah = clamp(0.15 * h, 0.04, 0.07), at = 0.018, set = 0.006;
      for (const s of [-1, 1]) {
        g.add(bev(base, 2 * lx, ah, at, 0, yU - ah, s * (lz + lt - set - at / 2), 0.003));
        g.add(bev(base, at, ah, 2 * lz, s * (lx + lt - set - at / 2), yU - ah, 0, 0.003));
      }
      const ys = clamp(0.27 * h, 0.06, 0.15);                       // magazine shelf
      g.add(bev(top, 2 * lx + lb, 0.018, 2 * lz + lb, 0, ys, 0, 0.004));
    } else {
      // Staging piece: thick pale stone slab with softly bowed sides, carried in two black flat-bar sled loops
      // whose ends clip over the top edge.
      const steel = metal(c.base), bt = 0.012, tab = 0.004;
      const bw = clamp(0.042 * w, 0.035, 0.065);
      const t = clamp(0.045 + 0.02 * Math.min(w, d), 0.05, 0.08);
      const topY = h - tab, sd = d - 2 * (bt + 0.0015);
      g.add(tag(plate(stone(c.top), ovalOutline(w, sd, 7, 64), t, topY - t, 'soft', Math.min(0.012, t / 4)), 'top'));
      const tabL = clamp(0.05 * d, 0.025, 0.045);
      for (const sx of [-1, 1]) {
        const x = sx * 0.3 * w;
        g.add(bev(steel, bw, bt, d - 2 * bt + 0.002, x, 0, 0, 0.002));                         // floor runner
        g.add(bev(steel, bw, bt, d - 2 * bt + 0.002, x, topY - t - bt, 0, 0.002));             // rail under the slab
        for (const sz of [-1, 1]) {
          g.add(bev(steel, bw, h, bt, x, 0, sz * (d / 2 - bt / 2), 0.002));                    // upright strap
          g.add(bev(steel, bw, tab, tabL, x, h - tab, sz * (d / 2 - bt - tabL / 2 + 0.001), 0.0015)); // clip over the slab edge
        }
      }
    }
    return g;
  },
};
register(COFFEE);

// ───────────────────────────── oval coffee table ─────────────────────────────

const OVAL = {
  type: 'oval-coffee-table', label: 'Oval marble coffee table', category: 'Tables', mount: 'floor',
  size: { w: 1.2, d: 0.65, h: 0.42 },
  colors: { top: '#e9e7e3', base: '#b8923f' },
  build(size, opts) {
    // Owners' table: a racetrack (stadium) slab of busy grey-veined Carrara on a slim brushed-brass frame: a flat strap
    // racetrack under the top, the same racetrack as a floor runner, joined by four slender round posts.
    const g = new THREE.Group(), c = palette(OVAL, opts);
    const { w, d, h } = size;
    const t = clamp(0.017 + 0.007 * w, 0.02, 0.03), brass = metal(c.base);
    g.add(tag(plate(marble(c.top, opts.veins || '#8d96a0', w / d), stadium(w, d, 12), t, h - t, 'soft', Math.min(0.007, t / 3)), 'top'));
    const Wb = 0.8 * w, Db = Math.min(0.78 * d, Wb), st = clamp(0.005 * w / 1.2, 0.004, 0.007);
    const ah = clamp(0.07 * h, 0.018, 0.035), fh = clamp(0.06 * h, 0.015, 0.03), ring = stadium(Wb, Db, 10);
    g.add(band(brass, ring, st, h - t - ah, ah));                                              // strap under the slab
    g.add(band(brass, ring, st, 0, fh));                                                      // floor runner
    const pr = clamp(0.009 * w / 1.2 + 0.002, 0.007, 0.013), px = Wb / 2 - Db / 2, pz = Db / 2 - st - pr * 0.6;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      g.add(leg(brass, [sx * px, h - t - ah + 0.002, sz * pz], [sx * px, fh - 0.002, sz * pz], pr, pr, { seg: 12 }));
    return g;
  },
};
register(OVAL);

// ───────────────────────────── side table ─────────────────────────────

const SIDE = {
  type: 'side-table', label: 'Side table', category: 'Tables', mount: 'floor',
  size: { w: 0.5, d: 0.5, h: 0.55 },
  colors: { top: '#3d2b20', base: '#3d2b20' },
  styles: ['drum', 'pedestal', 'marble-brass', 'tooth', 'tripod', 'peg', 'hourglass', 'stem', 'wire'],
  styleColors: {
    pedestal: { top: '#f3f1ec', base: '#8a5a3a' }, 'marble-brass': { top: '#e9e6e1', base: '#b8923f' }, tooth: { top: '#b9813f', base: '#b9813f' }, tripod: { top: '#9a6438', base: '#b07a45' },
    peg: { top: '#5a3a24', base: '#5a3a24' }, hourglass: { top: '#6b4a32', base: '#6b4a32' }, stem: { top: '#f2f2f0', base: '#b8964f' }, wire: { top: '#eef0ee', base: '#eef0ee' },
  },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(SIDE, opts), c = palette(SIDE, opts, style);
    const { w, d, h } = size, R = w / 2, s = roundGroup(g, w, d);
    if (style === 'peg') {
      // Owners' low mid-century tripod table: a thin walnut disc with an undercut edge on three splayed, tapered peg legs.
      const m = wood(c.base), tt = clamp(0.08 * h, 0.022, 0.03), yU = h - tt;
      s.add(tag(plate(wood(c.top), ovalOutline(w, w, 2, 56), tt, yU, 'bevel', tt * 0.3), 'top'));
      const rr = 0.68 * R, cl = clamp(0.03 * h, 0.012, 0.02);                                     // cleat ring the legs are let into
      s.add(plate(m, ovalOutline(2 * rr + 0.06, 2 * rr + 0.06, 2, 36), cl, yU - cl + 0.001, 'bevel', 0.003));
      const rT = clamp(0.04 * R + 0.01, 0.016, 0.024), rB = rT * 0.6, rf = R - rB - 0.004;
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + i * TAU / 3, cs = Math.cos(a), sn = Math.sin(a);
        s.add(leg(m, [(rr - 0.004) * cs, yU - 0.002, (rr - 0.004) * sn], [rf * cs, 0, rf * sn], rT, rB, { seg: 12 }));
      }
      return g;
    }
    if (style === 'hourglass') {
      // Owners' turned walnut tables: disc top over an inverted cone that pinches to a waist, then flares to a conical foot.
      // opts.shape 'tall' (the second, slimmer table): smaller bevelled top, higher waist, foot as wide as the footprint.
      const tall = opts.shape === 'tall', wm = wood(c.base, { rough: 0.55 });
      const rTop = R, tt = clamp((tall ? 0.05 : 0.042) * h + 0.006, 0.02, 0.032), yU = h - tt;
      s.add(tag(plate(wood(c.top, { rough: 0.55 }), ovalOutline(2 * rTop, 2 * rTop, 2, 48), tt, yU, tall ? 'bevel' : 'soft', tall ? tt * 0.45 : 0.006), 'top'));
      // foot radius rf, waist radius rw at height yw, shoulder radius rs under the top; both cones are gently concave.
      const hg = (rf, rw, yw, rs) => {
        const p = [[0, 0], [rf - 0.003, 0], [rf, 0.003], [rf, 0.008]];
        for (let i = 1; i <= 6; i++) { const u = i / 6, e = 1 - Math.pow(1 - u, 1.15); p.push([lerp(rf, rw, e), lerp(0.008, yw, u)]); }
        p.push([0, yw]);
        const q = [[0, yw - 0.001], [rw, yw - 0.001]];                                          // upper cone, its own turning
        for (let i = 1; i <= 6; i++) { const u = i / 6, e = Math.pow(u, 1.15); q.push([lerp(rw, rs, e), lerp(yw, yU - 0.003, u)]); }
        q.push([rs, yU + 0.001], [0, yU + 0.001]);
        return [p, q];
      };
      const prof = tall
        ? hg(0.56 * R, 0.25 * R, 0.74 * h, 0.5 * R)
        : hg(0.56 * R, 0.22 * R, 0.38 * h, 0.7 * R);
      for (const pr of prof) s.add(vg(lathe(wm, pr, 40)));
      return g;
    }
    if (style === 'stem') {
      // Owners' martini table: thin white disc on a slim brass column and a low round brass foot.
      const brass = metal(c.base), tt = clamp(0.04 * w, 0.016, 0.022), yU = h - tt;
      s.add(tag(plate(lacquer(c.top, 0.35), ovalOutline(w, w, 2, 56), tt, yU, 'soft', 0.005), 'top'));
      const rc = clamp(0.028 * w, 0.009, 0.016), rb = clamp(0.62 * R, 0.08, 0.2), bh = 0.012;
      s.add(lathe(brass, [[0, 0], [rb - 0.003, 0], [rb, 0.003], [rb, bh - 0.003], [rb - 0.006, bh], [rc + 0.01, bh + 0.004], [0, bh + 0.004]], 40));
      s.add(lathe(brass, [[rc, bh], [rc, yU - 0.008], [rc + 0.012, yU - 0.002], [rc + 0.03, yU - 0.002], [rc + 0.03, yU + 0.001], [0, yU + 0.001]], 20));
      return g;
    }
    if (style === 'wire') {
      // Owners' small white metal plant stand: a shallow tray top with a raised rim on three thin rod legs and a low ring.
      const pm = metal(c.base), tm = M(c.top, { rough: 0.45, metal: 0.2 }), rimH = 0.016, yU = h - rimH;
      s.add(tag(lathe(tm, [[0, 0], [R - 0.006, 0], [R, 0.004], [R, rimH], [R - 0.004, rimH], [R - 0.004, 0.005], [0, 0.005]], 40, 0, yU, 0), 'top'));
      const rl = clamp(0.016 * w, 0.004, 0.007), rT = R - 0.03, rF = R - rl - 0.001, yL = clamp(0.3 * h, 0.08, 0.2), rL = lerp(rF, rT, yL / yU);
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + i * TAU / 3, cs = Math.cos(a), sn = Math.sin(a);
        s.add(leg(pm, [rT * cs, yU + 0.002, rT * sn], [rF * cs, 0, rF * sn], rl, rl, { seg: 8 }));
      }
      s.add(hoop(pm, rL, rL, yL, rl * 0.9, 40, 6));
      return g;
    }
    if (style === 'tooth') {
      // Carved solid-wood block: the top 45% is solid, below it each face has an inverted-V notch, leaving four corner "roots".
      // Built on a w × w square; roundGroup scales it to the depth.
      const m = wood(c.top, { rough: 0.7 }), yB = 0.55 * h, tt = Math.min(0.03, (h - yB) / 3), cw = 0.5 * w;
      s.add(tag(bev(m, w, tt, w, 0, h - tt, 0, 0.004, 2), 'top'));
      s.add(bev(m, w, h - yB - tt + 0.002, w, 0, yB, 0, 0.004, 2));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x0 = sx * w / 2, z0 = sz * w / 2;
        s.add(leg(m, [x0 - sx * cw / 2, yB + 0.002, z0 - sz * cw / 2], [x0 - sx * cw * 0.2, 0, z0 - sz * cw * 0.2], cw / 2, cw * 0.2, { square: true }));
      }
      return g;
    }
    if (style === 'tripod') {
      // Cabo: thick round teak top on three flat splayed legs meeting under the centre.
      const m = wood(c.base), tt = clamp(0.07 * h, 0.025, 0.035);
      g.add(tag(plate(wood(c.top), ovalOutline(w, d, 2, 48), tt, h - tt, 'soft', 0.008), 'top'));
      for (let i = 0; i < 3; i++) { const a = Math.PI / 2 + i * TAU / 3, cs = Math.cos(a), sn = Math.sin(a);
        g.add(leg(m, [0.04 * cs, h - tt, 0.04 * sn], [0.9 * R * cs, 0, 0.9 * (d / 2) * sn], 0.028, 0.02, { square: true })); }
      return g;
    }
    if (style === 'pedestal') {
      // Owners' small round pedestal tables: thin top on a turned stem that flares into a weighted foot.
      const t = clamp(0.04 * w, 0.016, 0.024), yT = h - t, k = Math.min(1, h / 0.5, w / 0.45), stemMat = wood(c.base);
      s.add(tag(plate(lacquer(c.top), ovalOutline(w, w, 2, 48), t, yT, 'knife'), 'top'));
      const rb = 0.6 * R, yF = 0.05 * k, yN = yT - 0.012 * k;
      s.add(lathe(stemMat, [[0, 0], [rb - 0.006 * k, 0], [rb, 0.006 * k], [rb, 0.014 * k], [rb * 0.8, 0.027 * k], [0.05 * k, yF], [0, yF]], 32));       // weighted foot
      s.add(lathe(stemMat, [[0.05 * k, yF - 0.004 * k], [0.024 * k, 0.12 * k], [0.016 * k, yT * 0.5], [0.018 * k, yT - 0.07 * k], [0.03 * k, yN]], 24)); // turned stem
      s.add(lathe(metal('black'), [[0.03 * k, yN - 0.001], [0.07 * k, yN + 0.003 * k], [0.07 * k, yT + 0.001]], 24));                                    // mounting plate under the top
    } else if (style === 'marble-brass') {
      const t = clamp(0.04 * w, 0.016, 0.022), yT = h - t, brass = metal(c.base), tr = clamp(0.012 * w, 0.004, 0.007);
      s.add(tag(plate(stone(c.top), ovalOutline(w, w, 2, 48), t, yT, 'bevel', 0.004), 'top'));
      const rT = 0.6 * R, rB = 0.86 * R, yR = yT - tr - 0.002, yL = clamp(0.3 * h, 0.06, 0.2), rL = lerp(rB, rT, yL / yR);
      s.add(hoop(brass, rT, rT, yR, tr, 40, 6));
      s.add(hoop(brass, rL, rL, yL, tr * 0.85, 40, 6));
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + i * TAU / 3, cs = Math.cos(a), sn = Math.sin(a);
        s.add(leg(brass, [rT * cs, yT, rT * sn], [rB * cs, 0, rB * sn], tr * 1.35, tr, { seg: 8 }));
      }
    } else {
      // Staging piece: dark timber drum, three curved staves between a top and a base disc.
      const tm = wood(c.top), bm = wood(c.base), tt = clamp(0.05 * h, 0.02, 0.03);
      s.add(tag(plate(tm, ovalOutline(w, w, 2, 40), tt, h - tt, 'soft', Math.min(0.007, tt / 3)), 'top'));
      s.add(plate(bm, ovalOutline(w - 0.016, w - 0.016, 2, 40), tt, 0, 'soft', Math.min(0.007, tt / 3)));
      const Rw = R - 0.014, th = clamp(0.04 * w, 0.012, 0.022), span = 1.32;
      for (let i = 0; i < 3; i++) { const mid = Math.PI / 6 + i * TAU / 3; s.add(arcPanel(bm, Rw, th, mid - span / 2, mid + span / 2, tt - 0.002, h - tt + 0.002, 10)); }
    }
    return g;
  },
};
register(SIDE);

// ───────────────────────────── round dining table ─────────────────────────────

const ROUND = {
  type: 'round-dining-table', label: 'Round dining table', category: 'Tables', mount: 'floor',
  size: { w: 1.5, d: 1.5, h: 0.75 },
  colors: { top: '#a8663c', base: '#5b3a27' },
  styles: ['wood-pedestal', 'marble-pedestal'],
  styleColors: { 'marble-pedestal': { top: '#ebe6dd', base: '#e4ddd0' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(ROUND, opts), c = palette(ROUND, opts, style);
    const { w, d, h } = size, R = w / 2, s = roundGroup(g, w, d);
    if (style === 'marble-pedestal') {
      // Staging piece: thin pale marble disc on a fluted, gently tapering plaster column.
      const t = clamp(0.018 + 0.005 * w, 0.02, 0.03), pm = M(c.base, { rough: 0.62 });
      s.add(tag(plate(stone(c.top), ovalOutline(w, w, 2, 64), t, h - t, 'soft', Math.min(0.009, t / 3)), 'top'));
      const rb = 0.34 * R, rt = 0.25 * R, ph = clamp(0.045 * h, 0.02, 0.04), ct = clamp(0.025 * h, 0.012, 0.02), yT = h - t - ct;
      s.add(plate(pm, ovalOutline(2 * rb + 0.07 * w / 1.5, 2 * rb + 0.07 * w / 1.5, 2, 48), ph, 0, 'soft', Math.min(0.008, ph / 3)));
      const prof = [];
      for (let i = 0; i <= 5; i++) { const u = i / 5; prof.push([lerp(rb, rt, Math.pow(u, 0.85)), lerp(ph, yT, u)]); }
      s.add(ribbed(pm, prof, 32, -clamp(0.04 * rb, 0.004, 0.014), 4));
      s.add(plate(pm, ovalOutline(2 * rt + 0.1 * w / 1.5, 2 * rt + 0.1 * w / 1.5, 2, 48), ct, yT, 'bevel', 0.003));
    } else {
      // Owners' table: warm timber top with an undercut edge on a "mikado" base: four flat, darker boards, each running
      // from a foot near the rim up across the centre to the underside on the far side, so they cross low like two X's.
      const t = clamp(0.02 + 0.007 * w, 0.024, 0.036), mt = clamp(0.02 * h, 0.01, 0.018), yT = h - t - mt;
      const base = wood(c.base), k = clamp(w / 1.5, 0.6, 1.4);
      s.add(tag(plate(wood(c.top), ovalOutline(w, w, 2, 64), t, h - t, 'knife'), 'top'));
      const rf = 0.62 * R, rt = 0.68 * R, twist = 2.9;
      s.add(plate(base, ovalOutline(2 * rt + 0.1 * k, 2 * rt + 0.1 * k, 2, 40), mt, yT, 'bevel', 0.003));   // hidden mounting cleat
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + i * Math.PI / 2;
        const F = [rf * Math.cos(a), 0, rf * Math.sin(a)], T = [rt * Math.cos(a + twist), yT + 0.001, rt * Math.sin(a + twist)];
        const mid = [lerp(F[0], T[0], 0.45), 0.45 * yT, lerp(F[2], T[2], 0.45)], dir = Math.atan2(T[2] - F[2], T[0] - F[0]);
        const ring = (p, hl, hw) => rectSec(p, hl * k, hw * k, dir, 0.004).map(([x, z]) => [x, p[1], z]);
        s.add(loft(base, [ring(F, 0.045, 0.024), ring(mid, 0.055, 0.03), ring(T, 0.05, 0.026)], { flat: true, uv: 'y' }));
      }
    }
    return g;
  },
};
register(ROUND);

// ───────────────────────────── rectangular dining table ─────────────────────────────

const RECT = {
  type: 'rect-dining-table', label: 'Dining table', category: 'Tables', mount: 'floor',
  size: { w: 1.8, d: 0.95, h: 0.75 },
  colors: { top: '#b48c60', base: '#a88055' },
  styles: ['trestle', 'four-leg', 'iron'],
  styleColors: { iron: { top: '#3b3a38', base: '#1d1c1b' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(RECT, opts), c = palette(RECT, opts, style);
    const { w, d, h } = size;
    if (style === 'iron') {
      // Shutter 79": a thin charcoal slab on four slim forged-iron legs, set in from the ends, slightly thicker at the top.
      const t = 0.03, yU = h - t, iron = metal(c.base), r = 0.014, ix = clamp(0.11 * w, 0.12, 0.24), iz = clamp(0.1 * d, 0.06, 0.11);
      g.add(tag(bev(stone(c.top), w, t, d, 0, yU, 0, 0.004, 2), 'top'));
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) g.add(leg(iron, [sx * (w / 2 - ix), yU, sz * (d / 2 - iz)], [sx * (w / 2 - ix + 0.012), 0, sz * (d / 2 - iz + 0.01)], r * 1.15, r * 0.85, { seg: 10 }));
        g.add(bev(iron, 0.02, 0.025, d - 2 * iz, sx * (w / 2 - ix), yU - 0.025, 0, 0.003));      // cross rail under the top
      }
      return g;
    }
    const top = wood(c.top), base = wood(c.base);
    const t = clamp(0.03 + 0.006 * w, 0.032, 0.05), yU = h - t;
    g.add(tag(bev(top, w, t, d, 0, yU, 0, 0.005, 2), 'top'));
    if (style === 'four-leg') {
      const lt = clamp(0.03 + 0.003 * w, 0.028, 0.04), lb = lt * 0.68, inset = clamp(0.02 * w, 0.015, 0.04);
      const lx = w / 2 - inset - lt, lz = d / 2 - inset - lt;
      for (const m of legs(base, lx, lz, lx, lz, yU, lt, lb, { square: true })) g.add(m);
      const ah = clamp(0.12 * h, 0.05, 0.1), at = 0.022, set = 0.008;
      for (const s of [-1, 1]) {
        g.add(bev(base, 2 * lx, ah, at, 0, yU - ah, s * (lz + lt - set - at / 2), 0.003));
        g.add(bev(base, at, ah, 2 * lz, s * (lx + lt - set - at / 2), yU - ah, 0, 0.003));
      }
    } else {
      const xT = w / 2 - clamp(0.17 * w, 0.14, 0.42), pw = clamp(0.042 * w, 0.045, 0.085);
      const fl = clamp(0.8 * d, 0.2, d - 0.04), fh = clamp(0.1 * h, 0.04, 0.08), pd = clamp(0.24 * d, 0.08, 0.26);
      const cl = clamp(0.84 * d, 0.2, d - 0.03), chh = clamp(0.085 * h, 0.035, 0.07), sh = pd / 2 + Math.min(0.03, fl * 0.06);
      for (const sx of [-1, 1]) {
        const x = sx * xT, x0 = x - pw / 2 - 0.006, x1 = x + pw / 2 + 0.006;
        g.add(profileX(base, [[-fl / 2, 0], [fl / 2, 0], [fl / 2, fh * 0.45], [sh, fh], [-sh, fh], [-fl / 2, fh * 0.45]], x0, x1, 0.003));
        g.add(vg(bev(base, pw, yU - chh - fh + 0.004, pd, x, fh - 0.002, 0, 0.005)));
        g.add(profileX(base, [[-cl / 2, yU], [-cl / 2, yU - chh * 0.45], [-sh, yU - chh], [sh, yU - chh], [cl / 2, yU - chh * 0.45], [cl / 2, yU]], x0, x1, 0.003));
      }
      const sy = clamp(0.3 * h, 0.1, 0.32), shh = clamp(0.12 * h, 0.05, 0.1), st = clamp(0.4 * pw, 0.022, 0.038), proud = clamp(0.03 * w, 0.025, 0.06);
      g.add(bev(base, 2 * xT + pw + 2 * proud, shh, st, 0, sy, 0, 0.004));                       // stretcher with through tenons
      const peg = wood(shade(c.base, 0.72));
      for (const sx of [-1, 1]) g.add(bev(peg, 0.014, shh + 0.04, st * 0.6, sx * (xT + pw / 2 + proud * 0.45), sy - 0.02, 0, 0.002));
    }
    return g;
  },
};
register(RECT);

// ───────────────────────────── counter-height table ─────────────────────────────

const COUNTER = {
  type: 'counter-table', label: 'Counter-height table', category: 'Tables', mount: 'floor',
  size: { w: 1.2, d: 0.75, h: 0.91 },
  colors: { top: '#1f1e1d', base: '#1c1b1a' },
  styles: ['bar', 'island'],
  styleColors: { island: { top: '#d6ad84', base: '#9a9da0' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(COUNTER, opts), c = palette(COUNTER, opts, style);
    const { w, d, h } = size;
    if (style === 'island') {
      // Owners' kitchen island (STENSTORP-like): thick oiled butcher-block top over a brushed-steel frame on four square
      // legs, a wood-fronted drawer with a steel knob in the +X end apron, an open steel shelf near the floor, and a
      // seating overhang on the +Z (stool) side.
      const top = wood(c.top, { rough: 0.62, clearcoat: 0.05 }), steel = M(c.base, { rough: 0.32, metal: 0.55 }), t = clamp(0.03 + 0.005 * w, 0.032, 0.042), yU = h - t;
      g.add(tag(bev(top, w, t, d, 0, yU, 0, 0.004, 2), 'top'));
      const strip = wood(shade(c.top, 0.9), { rough: 0.62 }), ns = Math.max(3, Math.round(d / 0.045));
      for (let i = 1; i < ns; i++) g.add(box(strip, w - 0.004, 0.0006, 0.0016, 0, h - 0.0003, -d / 2 + i * d / ns)); // block seams
      const ov = clamp(0.3 * d, 0.12, 0.3), ox = clamp(0.03 * w, 0.02, 0.05), oz = 0.025;
      const x0 = -w / 2 + ox, x1 = w / 2 - ox, z0 = -d / 2 + oz, z1 = d / 2 - ov, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, bw = x1 - x0, bd = z1 - z0;
      const lt = clamp(0.035 * h / 0.9, 0.03, 0.045), ah = clamp(0.1 * h, 0.07, 0.11);
      for (const x of [x0 + lt / 2, x1 - lt / 2]) for (const z of [z0 + lt / 2, z1 - lt / 2]) g.add(vg(bev(steel, lt, yU, lt, x, 0, z, 0.003)));
      for (const z of [z0 + 0.0075, z1 - 0.0075]) g.add(bev(steel, bw - 2 * lt + 0.004, ah, 0.015, cx, yU - ah, z, 0.002));   // long aprons
      g.add(bev(steel, 0.015, ah, bd - 2 * lt + 0.004, x0 + 0.0075, yU - ah, cz, 0.002));                                      // -X end apron
      const dx = x1 - 0.008;                                                                                                  // +X end: drawer
      g.add(box(voidMat(), 0.004, ah, bd - 2 * lt, dx - 0.012, yU - ah, cz));
      g.add(tag(bev(wood(c.top, { rough: 0.62 }), 0.018, ah - 0.006, bd - 2 * lt - 0.006, dx - 0.001, yU - ah + 0.003, cz, 0.003), 'drawer'));
      const kn = knob(steel, 0.012, 0, 0, 0); kn.rotation.y = Math.PI / 2; kn.position.set(dx + 0.008, yU - ah / 2, cz); g.add(kn);
      const ys = clamp(0.13 * h, 0.08, 0.16), sh = 0.022;                                                                      // low shelf with a turned-up lip
      g.add(bev(steel, bw - 2 * lt + 0.004, 0.004, bd - 2 * lt + 0.004, cx, ys, cz, 0.0015));
      for (const z of [z0 + lt, z1 - lt]) g.add(bev(steel, bw - 2 * lt + 0.004, sh, 0.004, cx, ys, z + (z < cz ? 0.002 : -0.002), 0.0015));
      for (const x of [x0 + lt, x1 - lt]) g.add(bev(steel, 0.004, sh, bd - 2 * lt, x + (x < cx ? 0.002 : -0.002), ys, cz, 0.0015));
      return g;
    }
    const top = wood(c.top, { rough: 0.5 }), base = wood(c.base, { rough: 0.5 });
    const t = clamp(0.026 + 0.008 * w, 0.028, 0.045), yU = h - t;
    g.add(tag(bev(top, w, t, d, 0, yU, 0, 0.005, 2), 'top'));
    const lt = clamp(0.028 + 0.003 * w, 0.024, 0.036), lb = lt * 0.85, inset = clamp(0.03 * w, 0.015, 0.045);
    const lx = w / 2 - inset - lt, lz = d / 2 - inset - lt;
    for (const m of legs(base, lx, lz, lx, lz, yU, lt, lb, { square: true })) g.add(m);
    const ah = clamp(0.085 * h, 0.04, 0.085), at = 0.02, set = 0.006;
    const y1 = clamp(0.22 * h, 0.1, 0.24), y2 = clamp(0.31 * h, 0.14, 0.34), rh = clamp(0.035 * h, 0.02, 0.036), rt = 0.02;
    for (const s of [-1, 1]) {
      g.add(bev(base, 2 * lx, ah, at, 0, yU - ah, s * (lz + lt - set - at / 2), 0.003));        // aprons
      g.add(bev(base, at, ah, 2 * lz, s * (lx + lt - set - at / 2), yU - ah, 0, 0.003));
      g.add(bev(base, 2 * lx, rh, rt, 0, y1, s * lz, 0.004));                                   // foot rails front and back
      g.add(bev(base, rt, rh, 2 * lz, s * lx, y2, 0, 0.004));                                   // side stretchers, a step higher
    }
    return g;
  },
};
register(COUNTER);

// ───────────────────────────── desk ─────────────────────────────

/**
 * Grid of inset fronts (drawers or doors) filling a +Z opening, with even reveals over a dark shadow gap.
 * pullFn(x, yBottom, fw, fh, zFace, col, row) may return a mesh or meshes. Fronts are named o.name ('drawer' by default).
 */
export function fronts(mat, x0, x1, y0, y1, zFace, cols, rows, pullFn, o = {}) {
  const { gap = 0.003, th = 0.018, name = 'drawer', vertical = false, r = 0.0025 } = o;
  const out = [], fw = (x1 - x0 - (cols + 1) * gap) / cols, fh = (y1 - y0 - (rows + 1) * gap) / rows;
  out.push(box(voidMat(), x1 - x0, y1 - y0, 0.003, (x0 + x1) / 2, y0, zFace - th - 0.004));
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = x0 + gap + fw / 2 + i * (fw + gap), y = y0 + gap + j * (fh + gap);
    const m = tag(bev(mat, fw, fh, th, x, y, zFace - th / 2, r), name);
    out.push(vertical ? vg(m) : m);
    if (pullFn) for (const p of [].concat(pullFn(x, y, fw, fh, zFace, i, j) || [])) out.push(p);
  }
  return out;
}
/** Routed finger notch at the top edge of a front (handle-less drawers). */
export function notchPull(x, y, fw, fh, z) {
  const nw = clamp(0.16 * fw, 0.035, 0.11), nh = clamp(0.2 * fh, 0.007, 0.016);
  return bev(voidMat(), nw, nh, 0.004, x, y + fh - nh + 0.0006, z - 0.0014, 0.0015);
}

const DESK = {
  type: 'desk', label: 'Desk', category: 'Tables', mount: 'floor',
  size: { w: 1.2, d: 0.6, h: 0.88 },
  colors: { body: '#7a4f33', legs: '#6e452c' },
  styles: ['midcentury', 'simple', 'tub'],
  styleColors: { tub: { body: '#efefec', legs: '#efefec' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(DESK, opts), c = palette(DESK, opts, style);
    const { w, d, h } = size, body = wood(c.body), legMat = wood(c.legs);
    if (style === 'tub') {
      // Owners' white side table: thin top with rounded edges on four flat board legs, a white plastic tub slung under the
      // top on side rails (dark inside), and a low shelf.
      const m = lacquer(c.body, 0.4), lm = lacquer(c.legs, 0.4), tt = clamp(0.028 * h, 0.018, 0.024), yU = h - tt;
      g.add(tag(bev(m, w, tt, d, 0, yU, 0, 0.007, 2), 'top'));
      const lw = clamp(0.055 * w, 0.03, 0.045), lth = 0.018, lx = w / 2 - lw / 2, lz = d / 2 - lth / 2 - 0.004;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(bev(lm, lw, yU + 0.001, lth, sx * lx, 0, sz * lz, 0.004));
      const ah = 0.04;
      for (const sz of [-1, 1]) g.add(bev(m, w - 2 * lw + 0.004, ah, 0.016, 0, yU - ah, sz * lz, 0.002));          // aprons under the top
      const tubTop = yU - clamp(0.17 * h, 0.06, 0.13), tubH = clamp(0.18 * h, 0.09, 0.15), rail = 0.022;
      for (const sx of [-1, 1]) g.add(bev(m, 0.016, rail, 2 * lz - lth + 0.004, sx * (lx - lw / 2 + 0.008), tubTop - rail, 0, 0.002));   // side rails
      const pl = M(c.body, { rough: 0.35, clearcoat: 0.3 }), tw = w - 2 * lw - 0.012, td = 2 * lz - lth - 0.02, wt = 0.004;
      g.add(bev(pl, tw + 0.016, 0.008, td + 0.012, 0, tubTop - 0.008, 0, 0.003));                                  // tub rim
      for (const sz of [-1, 1]) g.add(bev(pl, tw - 0.01, tubH, wt, 0, tubTop - tubH, sz * (td / 2 - 0.006), 0.0015));
      for (const sx of [-1, 1]) g.add(bev(pl, wt, tubH, td - 0.012, sx * (tw / 2 - 0.006), tubTop - tubH, 0, 0.0015));
      g.add(bev(pl, tw - 0.01, wt, td - 0.012, 0, tubTop - tubH, 0, 0.0015));                                     // floor
      g.add(box(voidMat(), tw - 0.024, 0.002, td - 0.026, 0, tubTop - 0.012, 0));                                 // dark interior seen past the rim
      const ys = clamp(0.14 * h, 0.06, 0.14);
      g.add(tag(bev(m, w - 2 * lw + 0.004, 0.016, 2 * lz - lth + 0.002, 0, ys, 0, 0.002), 'shelf'));
      return g;
    }
    if (style === 'simple') {
      // Plain writing desk: the top is the full height (no gallery), one pencil drawer.
      const t = clamp(0.022 + 0.005 * w, 0.024, 0.034), yU = h - t;
      g.add(tag(bev(body, w, t, d, 0, yU, 0, 0.005, 2), 'top'));
      const lt = clamp(0.022 + 0.004 * w, 0.02, 0.03), lb = lt * 0.62, inset = clamp(0.02 * w, 0.012, 0.03);
      const lx = w / 2 - inset - lt, lz = d / 2 - inset - lt;
      for (const m of legs(legMat, lx, lz, lx, lz, yU, lt, lb, { square: true })) g.add(m);
      const ah = clamp(0.1 * h, 0.05, 0.085), at = 0.02, set = 0.006, zf = lz + lt - set;
      g.add(bev(body, 2 * lx, ah, at, 0, yU - ah, -(zf - at / 2), 0.003));
      for (const s of [-1, 1]) g.add(bev(body, at, ah, 2 * lz, s * (lx + lt - set - at / 2), yU - ah, 0, 0.003));
      const dwid = clamp(0.42 * w, 0.2, 0.6), railW = lx - dwid / 2;                             // front apron split around the drawer
      for (const s of [-1, 1]) g.add(bev(body, railW, ah, at, s * (dwid / 2 + railW / 2), yU - ah, zf - at / 2, 0.003));
      const brass = metal('brass');
      for (const m of fronts(body, -dwid / 2, dwid / 2, yU - ah, yU, zf, 1, 1, (x, y, fw, fh, z) => knob(brass, 0.009, x, y + fh / 2, z))) g.add(m);
    } else {
      // Owners' walnut desk: low gallery shelf with sloped cheeks, a drawer case hung under the top, splayed tapered legs.
      const gh = clamp(0.15 * h, 0.07, 0.16), yTop = h - gh, tt = clamp(0.02 + 0.004 * w, 0.02, 0.028);
      g.add(tag(bev(body, w, tt, d, 0, yTop - tt, 0, 0.005, 2), 'top'));
      const ch = clamp(0.13 * h, 0.06, 0.12), yC = yTop - tt - ch, st = 0.018, ins = 0.012;
      const cw = w - 2 * ins, cd = d - 2 * ins, zf = d / 2 - ins;
      for (const s of [-1, 1]) g.add(bev(body, st, ch, cd, s * (cw / 2 - st / 2), yC, 0, 0.003));
      g.add(bev(body, cw - 2 * st, ch, 0.014, 0, yC, -(cd / 2 - 0.007), 0.002));
      g.add(bev(body, cw - 2 * st + 0.002, 0.012, cd - 0.004, 0, yC, 0, 0.002));
      // opts.drawers: a count, or relative widths left to right (e.g. [1.4, 1, 1, 1.4]).
      const wts = Array.isArray(opts.drawers) ? opts.drawers : Array(clamp(Math.round(opts.drawers || w / 0.6), 1, 6)).fill(1);
      const tot = wts.reduce((a, b) => a + b, 0), span = cw - 2 * st;
      let xa = -(cw / 2 - st);
      for (const wt of wts) { const xb = xa + span * wt / tot; for (const m of fronts(body, xa, xb, yC + 0.012, yC + ch, zf - 0.004, 1, 1, notchPull)) g.add(m); xa = xb; }
      // gallery
      const zb = -d / 2, sd = clamp(0.3 * d, 0.08, 0.2), cdp = clamp(0.62 * d, sd + 0.04, d - 0.05), ct = 0.016, bt = 0.014;
      g.add(bev(body, w - 2 * ct + 0.002, gh, bt, 0, yTop, zb + bt / 2, 0.002));
      for (const s of [-1, 1]) {
        const xa = s > 0 ? w / 2 - ct : -w / 2;
        const cheek = [[zb, yTop], [zb + cdp, yTop]];
        for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; cheek.push([zb + sd + (cdp - sd) * Math.cos(a), yTop + gh * 0.12 + gh * 0.88 * Math.sin(a)]); }
        cheek.push([zb, yTop + gh]);
        g.add(profileX(body, cheek, xa, xa + ct, 0.002));                                             // cheek with a rounded front
      }
      const sht = 0.013;
      g.add(bev(body, w - 2 * ct + 0.002, sht, sd - bt, 0, yTop + gh - sht, zb + bt + (sd - bt) / 2, 0.002));
      const nc = clamp(Math.round(w / 0.42), 2, 6);
      for (let i = 1; i < nc; i++) g.add(bev(body, 0.012, gh - sht + 0.002, sd - bt - 0.008, -w / 2 + ct + i * (w - 2 * ct) / nc, yTop, zb + bt + (sd - bt - 0.008) / 2, 0.002));
      // legs
      // square tapered legs set inside the case ends, splayed out more to the sides than front-to-back
      const rT = clamp(0.017 + 0.003 * w, 0.016, 0.024), rB = rT * 0.6, spx = clamp(0.065 * h, 0.03, 0.065), spz = spx * 0.45;
      const fx = w / 2 - rB - 0.004, fz = d / 2 - rB - 0.012;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(leg(legMat, [sx * (fx - spx), yC + 0.002, sz * (fz - spz)], [sx * fx, 0, sz * fz], rT, rB, { square: true }));
    }
    return g;
  },
};
register(DESK);

// ───────────────────────────── nightstand ─────────────────────────────

const NIGHT = {
  type: 'nightstand', label: 'Nightstand', category: 'Tables', mount: 'floor',
  size: { w: 0.5, d: 0.4, h: 0.6 },
  colors: { body: '#7a4f33', front: '#f3f0ea' },
  styles: ['midcentury', 'drum', 'open'],
  styleColors: { drum: { body: '#2e2723', front: '#2e2723' }, open: { body: '#ecebe7', front: '#ecebe7' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(NIGHT, opts), c = palette(NIGHT, opts, style);
    const { w, d, h } = size;
    if (style === 'open') {
      // Owners' white open nightstand: flat top, an open middle shelf about 9 in down, a low bottom shelf, four slim square legs.
      const m = lacquer(c.body, 0.45), tt = clamp(0.045 * h, 0.02, 0.028), yU = h - tt, lt = clamp(0.07 * w, 0.026, 0.034);
      g.add(tag(bev(m, w, tt, d, 0, yU, 0, 0.004, 2), 'top'));
      const lx = w / 2 - 0.006 - lt / 2, lz = d / 2 - 0.006 - lt / 2;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(bev(m, lt, yU + 0.001, lt, sx * lx, 0, sz * lz, 0.003));
      const ah = clamp(0.07 * h, 0.03, 0.05), at = 0.016;
      for (const sz of [-1, 1]) g.add(bev(m, 2 * lx - lt + 0.002, ah, at, 0, yU - ah, sz * (lz + lt / 2 - at / 2 - 0.002), 0.002));
      for (const sx of [-1, 1]) g.add(bev(m, at, ah, 2 * lz - lt + 0.002, sx * (lx + lt / 2 - at / 2 - 0.002), yU - ah, 0, 0.002));
      const st = 0.016, sw = 2 * lx - lt + 0.004, sd = 2 * lz - lt + 0.004;
      const yMid = clamp(yU - 0.23 * h / 0.61, yU * 0.45, yU - ah - 0.08), yLow = clamp(0.21 * h, 0.06, yMid - 0.12);
      for (const y of [yMid, yLow]) {
        g.add(tag(bev(m, sw, st, sd, 0, y, 0, 0.002), 'shelf'));
        g.add(bev(m, sw, 0.03, at, 0, y - 0.03 + st, lz - lt / 2 + at / 2 - 0.004, 0.002));          // front lip rail
      }
      return g;
    }
    if (style === 'drum') {
      // Staging piece: dark round drum on a recessed plinth, one curved door with a slim bronze pull.
      const s = roundGroup(g, w, d), R = w / 2, body = wood(c.body), tt = clamp(0.04 * h, 0.016, 0.026);
      const ph = clamp(0.05 * h, 0.02, 0.035), Rb = R - 0.007, e = Math.min(0.008, ph / 2);
      s.add(tag(plate(wood(c.front), ovalOutline(w, w, 2, 48), tt, h - tt, 'soft', Math.min(0.007, tt / 3)), 'top'));
      s.add(vg(lathe(body, [[0, 0], [Rb - 0.03, 0], [Rb - 0.03, ph], [Rb - e, ph], [Rb, ph + e], [Rb, h - tt + 0.001]], 48)));
      const dark = voidMat(), bronze = metal('#7a6444'), y0 = ph + 0.012, y1 = h - tt - 0.006, half = 0.62;
      for (const a of [Math.PI / 2 - half, Math.PI / 2 + half]) {                                 // door seams
        const m = box(dark, 0.003, y1 - y0, 0.004, (Rb - 0.0012) * Math.cos(a), y0, (Rb - 0.0012) * Math.sin(a));
        m.rotation.y = Math.PI / 2 - a; s.add(m);
      }
      const ap = Math.PI / 2 - half + 0.14, pl = clamp(0.24 * h, 0.06, 0.16);
      const p = pull(bronze, pl, 0, 0, 0, true, 0.018, 0.007);
      p.position.set(Rb * Math.cos(ap), (y0 + y1) / 2 + (y1 - y0) * 0.12, Rb * Math.sin(ap) - 0.001); p.rotation.y = Math.PI / 2 - ap; s.add(p);
    } else {
      // Owners' nightstand: slim walnut case around one white drawer, on long splayed tapered legs.
      const body = wood(c.body), pt = clamp(0.035 * w, 0.014, 0.02);
      const chh = clamp((opts.caseFrac || 0.34) * h, 0.1, 0.42), yC = h - chh;
      g.add(tag(bev(body, w, pt, d, 0, h - pt, 0, 0.005, 2), 'top'));
      g.add(bev(body, w, pt, d, 0, yC, 0, 0.005, 2));
      for (const s of [-1, 1]) g.add(vg(bev(body, pt, chh - 2 * pt + 0.002, d - 0.004, s * (w / 2 - pt / 2), yC + pt - 0.001, 0, 0.003)));
      g.add(box(wood(shade(c.body, 0.8)), w - 2 * pt, chh - 2 * pt, 0.006, 0, yC + pt, -d / 2 + 0.006));
      const rows = clamp(Math.round((chh - 2 * pt) / 0.17), 1, 4), brass = metal('brass'), kr = clamp(0.018 * w, 0.005, 0.009);
      // opts.pull 'notch': the owners' piece has a rectangular cut-out at the top centre of its drawer instead of a knob.
      const pf = opts.pull === 'notch' ? notchPull : (x, y, fw, fh, z) => knob(brass, kr, x, y + fh / 2, z);
      for (const m of fronts(lacquer(c.front), -(w / 2 - pt), w / 2 - pt, yC + pt, h - pt, d / 2 - 0.018, 1, rows, pf)) g.add(m);
      const rT = clamp(0.036 * w, 0.012, 0.022), rB = rT * 0.55, sp = clamp(0.07 * (h - chh), 0.012, 0.05);
      const fx = w / 2 - rB - 0.008, fz = d / 2 - rB - 0.008;
      for (const m of legs(body, fx - sp, fz - sp, fx, fz, yC + 0.002, rT, rB)) g.add(m);
    }
    return g;
  },
};
register(NIGHT);

// ───────────────────────────── kids' table ─────────────────────────────

/** Light teal board with scattered small white doodles (the owners' printed toddler-table top). */
function doodleTop(color) {
  const map = canvasMap('doodle' + color, 512, 512, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const r = rnd(311);
    for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.05})`; g.fillRect(r() * w, r() * h, 2, 2); }
    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.fillStyle = 'rgba(255,255,255,0.7)'; g.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const x = r() * w, y = r() * h, s = 6 + r() * 12, k = Math.floor(r() * 4); g.lineWidth = 1.5 + r() * 1.5; g.beginPath();
      if (k === 0) g.arc(x, y, s / 2, 0, TAU);                                                   // bubble
      else if (k === 1) { g.moveTo(x - s, y); g.quadraticCurveTo(x, y - s, x + s, y); }            // arc
      else if (k === 2) { for (let j = 0; j < 5; j++) { const a = j / 5 * TAU; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * s / 1.5, y + Math.sin(a) * s / 1.5); } } // star
      else { g.ellipse(x, y, s * 0.7, s * 0.3, r() * 3, 0, TAU); }                                 // dash
      g.stroke();
    }
  });
  return M(map ? '#ffffff' : color, { rough: 0.6, map });
}

const KIDS = {
  type: 'kids-table', label: "Kids' table", category: 'Kids', mount: 'floor',
  size: { w: 0.76, d: 0.5, h: 0.5 },
  colors: { top: '#7fb0bb', legs: '#d8c3a0' },
  build(size, opts) {
    // Owners' toddler table: a light-teal printed top set inside a slightly raised natural-pine rim, on four pine legs.
    const g = new THREE.Group(), c = palette(KIDS, opts), { w, d, h } = size;
    const pine = wood(c.legs, { rough: 0.6 }), rw = clamp(0.042 * w, 0.025, 0.035), rh = clamp(0.08 * h, 0.03, 0.045), lip = 0.006;
    for (const sz of [-1, 1]) g.add(bev(pine, w, rh, rw, 0, h - rh, sz * (d / 2 - rw / 2), 0.004));                  // long rails
    for (const sx of [-1, 1]) g.add(vg(bev(pine, rw, rh, d - 2 * rw + 0.002, sx * (w / 2 - rw / 2), h - rh, 0, 0.004)));   // end rails
    const tt = 0.014;
    g.add(tag(bev(doodleTop(c.top), w - 2 * rw + 0.002, tt, d - 2 * rw + 0.002, 0, h - lip - tt, 0, 0.002), 'top'));
    const lt = clamp(0.055 * w, 0.032, 0.045), lx = w / 2 - rw * 0.35 - lt / 2, lz = d / 2 - rw * 0.35 - lt / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(vg(bev(pine, lt, h - rh + 0.002, lt, sx * lx, 0, sz * lz, 0.008)));
    return g;
  },
};
register(KIDS);
