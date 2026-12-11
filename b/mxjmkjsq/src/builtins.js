// Fixed fittings: kitchen, fireplace, baths, laundry, closets, stairs and light fixtures. Positions are in the main frame.
// Convention (same as furniture): (x, y) = centre of the footprint, rot in degrees CCW, front faces -y at rot 0, so the back (+v) goes against the wall.
import * as THREE from 'three';
import { Buckets, prism, V } from './house.js';
import { mat } from './materials.js';

const RAD = Math.PI / 180;
const ell = (cx, cy, rx, ry, n = 20) => Array.from({ length: n }, (_, i) => [cx + rx * Math.cos(i / n * 2 * Math.PI), cy + ry * Math.sin(i / n * 2 * Math.PI)]);

function frame(b) {
  const c = Math.cos(b.rot * RAD), s = Math.sin(b.rot * RAD);
  const pt = (u, v) => [b.x + u * c - v * s, b.y + u * s + v * c];
  const poly = (B, name, pts, z0, z1, o = {}) => prism(B, pts.map(p => pt(p[0], p[1])), { zb: z0, zt: z1, side: name, top: o.top === undefined ? name : o.top, bottom: o.bottom === undefined ? name : o.bottom, holes: (o.holes || []).map(h => h.map(p => pt(p[0], p[1]))), seg: 0 });
  const L = (B, name, u0, u1, v0, v1, z0, z1, o) => poly(B, name, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], z0, z1, o);
  return { pt, poly, L };
}

function doorsAndPulls(f, B, w, d, z0, z1, { n, drawers = false, pull = 'blackMetal' } = {}) {
  const k = n || Math.max(1, Math.round(w / 0.5)), dw = w / k, fv = -d / 2;
  for (let i = 1; i < k; i++) f.L(B, 'black', -w / 2 + i * dw - 0.002, -w / 2 + i * dw + 0.002, fv - 0.001, fv + 0.01, z0, z1);
  for (let i = 0; i < k; i++) {
    const u = -w / 2 + (i + 0.5) * dw;
    if (drawers) for (const zz of [z0 + (z1 - z0) * 0.3, z0 + (z1 - z0) * 0.7]) { f.L(B, pull, u - 0.07, u + 0.07, fv - 0.025, fv, zz - 0.006, zz + 0.006); f.L(B, 'black', u - dw / 2 + 0.004, u + dw / 2 - 0.004, fv - 0.001, fv + 0.01, z0 + (z1 - z0) * 0.5 - 0.002, z0 + (z1 - z0) * 0.5 + 0.002); }
    else if (pull) { const pu = i % 2 ? u - dw / 2 + 0.05 : u + dw / 2 - 0.05, zc = z1 > 1.5 ? Math.min(z1 - 0.9, 1.1) : z1 - 0.12; f.L(B, pull, pu - 0.006, pu + 0.006, fv - 0.025, fv, zc - 0.07, zc + 0.07); }
  }
}

// a triangle facing away from `inside` (plan x, y, z points)
function face(B, m, a, b, c, inside) {
  const A = V(...a), Bv = V(...b), Cv = V(...c), I = V(...inside), n = Bv.clone().sub(A).cross(Cv.clone().sub(A)), out = A.clone().add(Bv).add(Cv).multiplyScalar(1 / 3).sub(I);
  if (n.dot(out) >= 0) B.tri(m, A, Bv, Cv, [0, 0], [1, 0], [0.5, 1]); else B.tri(m, A, Cv, Bv, [0, 0], [0.5, 1], [1, 0]);
}
// an eight-sided bar between two plan points [x, y, z] (handrails)
function tube(B, m, a, b, r, n = 8) {
  const A = V(...a), Bv = V(...b), ax = Bv.clone().sub(A).normalize(), ref = Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const e1 = ref.clone().cross(ax).normalize(), e2 = ax.clone().cross(e1).normalize(), len = A.distanceTo(Bv);
  const ring = (P, i) => P.clone().addScaledVector(e1, r * Math.cos(i / n * 2 * Math.PI)).addScaledVector(e2, r * Math.sin(i / n * 2 * Math.PI));
  for (let i = 0; i < n; i++) { const p0 = ring(A, i), p1 = ring(Bv, i), p2 = ring(Bv, i + 1), p3 = ring(A, i + 1), nrm = p1.clone().sub(p0).cross(p3.clone().sub(p0)), mid = p0.clone().add(p2).multiplyScalar(0.5), out = mid.clone().sub(A).sub(ax.clone().multiplyScalar(mid.clone().sub(A).dot(ax)));
    const U = [[i / n, 0], [i / n, len], [(i + 1) / n, len], [(i + 1) / n, 0]];
    if (nrm.dot(out) >= 0) B.quad(m, p0, p1, p2, p3, ...U); else B.quad(m, p0, p3, p2, p1, U[0], U[3], U[2], U[1]); }
}

const KINDS = {
  'cabinet-base'(b, B, f) {
    const { w, d, h } = b.size, body = b.opts.color || 'cabinetGrey', top = b.opts.top || 'quartz';
    f.L(B, 'black', -w / 2, w / 2, -d / 2 + 0.06, d / 2, 0, 0.1); f.L(B, body, -w / 2, w / 2, -d / 2, d / 2, 0.1, h - 0.04);
    f.L(B, top, -w / 2 - 0.005, w / 2 + 0.005, -d / 2 - 0.025, d / 2, h - 0.04, h);
    doorsAndPulls(f, B, w, d, 0.11, h - 0.05, { drawers: !!b.opts.drawers, n: b.opts.n });
    if (b.opts.waterfall) { const sg = b.opts.waterfall === 'x-' ? -1 : 1; f.L(B, top, Math.min(sg * w / 2, sg * (w / 2 + 0.04)), Math.max(sg * w / 2, sg * (w / 2 + 0.04)), -d / 2 - 0.025, d / 2, 0, h); }   // stone end panel (main kitchen sink run, photos 07, 29)
    if (b.opts.sink !== undefined) { const u = b.opts.sink; if (b.opts.undermount) f.L(B, 'black', u - 0.28, u + 0.28, -0.2, 0.16, h, h + 0.002); else { f.L(B, 'steel', u - 0.36, u + 0.36, -0.2, 0.2, h - 0.002, h + 0.003); f.L(B, 'black', u - 0.33, u + 0.33, -0.17, 0.17, h + 0.003, h + 0.004); } f.L(B, b.opts.faucet || 'blackMetal', u - 0.015, u + 0.015, 0.22, 0.25, h, h + 0.32); f.L(B, b.opts.faucet || 'blackMetal', u - 0.015, u + 0.015, 0.05, 0.25, h + 0.3, h + 0.33); }
    if (b.opts.backsplash) f.L(B, top, -w / 2, w / 2, d / 2 - 0.012, d / 2, h, h + b.opts.backsplash);
  },
  'cabinet-tall'(b, B, f) { const { w, d, h } = b.size, body = b.opts.color || 'cabinetGrey'; f.L(B, 'black', -w / 2, w / 2, -d / 2 + 0.06, d / 2, 0, 0.1); f.L(B, body, -w / 2, w / 2, -d / 2, d / 2, 0.1, h); doorsAndPulls(f, B, w, d, 0.11, h - 0.01, { n: b.opts.n }); if (b.opts.split) f.L(B, 'black', -w / 2 + 0.004, w / 2 - 0.004, -d / 2 - 0.001, -d / 2 + 0.01, b.opts.split - 0.002, b.opts.split + 0.002); },   // split: height of the joint between lower and upper doors
  'cabinet-wall'(b, B, f) { const { w, d, h } = b.size, z = b.z ?? 1.45; f.L(B, b.opts.color || 'cabinetGrey', -w / 2, w / 2, -d / 2, d / 2, z, z + h); doorsAndPulls(f, B, w, d, z + 0.01, z + h - 0.01, { n: b.opts.n, pull: null }); },   // the upper cabinets are handleless (photos 06, 07); a pull used to be drawn below the cabinet
  fridge(b, B, f) { const { w, d, h } = b.size; f.L(B, 'steel', -w / 2, w / 2, -d / 2, d / 2, 0.02, h); f.L(B, 'black', -0.002, 0.002, -d / 2 - 0.001, -d / 2 + 0.01, 0.75, h); f.L(B, 'black', -w / 2, w / 2, -d / 2 - 0.001, -d / 2 + 0.01, 0.74, 0.745); for (const s of [-1, 1]) f.L(B, 'chrome', s * 0.05 - 0.012, s * 0.05 + 0.012, -d / 2 - 0.05, -d / 2, 0.95, 1.6); f.L(B, 'chrome', -0.3, 0.3, -d / 2 - 0.05, -d / 2, 0.62, 0.645); },
  range(b, B, f) { const { w, d, h } = b.size; f.L(B, 'steel', -w / 2, w / 2, -d / 2, d / 2, 0.04, h); f.L(B, 'black', -w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.03, d / 2 - 0.03, h, h + 0.012); f.L(B, 'black', -w / 2 + 0.07, w / 2 - 0.07, -d / 2 - 0.004, -d / 2, 0.2, 0.66); f.L(B, 'chrome', -w / 2 + 0.06, w / 2 - 0.06, -d / 2 - 0.05, -d / 2 - 0.03, 0.72, 0.745); for (let i = 0; i < 5; i++) { const u = -w / 2 + 0.1 + i * (w - 0.2) / 4; f.poly(B, 'black', ell(u, -d / 2 - 0.012, 0.022, 0.012, 10), 0.8, 0.845); } for (const [u, v] of [[-0.19, -0.14], [0.19, -0.14], [-0.19, 0.16], [0.19, 0.16]]) f.poly(B, 'blackMetal', ell(u, v, 0.09, 0.09, 14), h + 0.012, h + 0.03); },
  island(b, B, f) { // waterfall island: stone top and ends, seating overhang at the front
    const { w, d, h } = b.size, t = 0.05, oh = b.opts.overhang ?? 0.3, body = b.opts.color || 'cabinetWood';
    // opts.cantilever: the top sails that far past the cabinet at the -x end, which then has no stone end panel (main kitchen, photo 06)
    const cl = b.opts.cantilever || 0, x0 = cl ? -w / 2 + cl : -w / 2 + t;
    f.L(B, 'quartz', -w / 2, w / 2, -d / 2, d / 2, h - t, h); if (!cl) f.L(B, 'quartz', -w / 2, -w / 2 + t, -d / 2, d / 2, 0, h - t); f.L(B, 'quartz', w / 2 - t, w / 2, -d / 2, d / 2, 0, h - t);
    f.L(B, 'black', x0, w / 2 - t, -d / 2 + oh + 0.05, d / 2 - 0.05, 0, 0.1); f.L(B, body, x0, w / 2 - t, -d / 2 + oh, d / 2, 0.1, h - t);
    const c = Math.cos(180 * RAD); const back = { ...b, rot: b.rot + 180 }, fb = frame(back); doorsAndPulls(fb, B, w - 2 * t, d, 0.11, h - t - 0.01, {}); void c;
    if (b.opts.sink !== undefined) { const u = b.opts.sink, v = d / 2 - 0.33; f.L(B, 'steel', u - 0.38, u + 0.38, v - 0.2, v + 0.2, h - 0.001, h + 0.003); f.L(B, 'black', u - 0.35, u + 0.35, v - 0.17, v + 0.17, h + 0.003, h + 0.004); f.L(B, 'blackMetal', u - 0.015, u + 0.015, v - 0.27, v - 0.24, h, h + 0.36); f.L(B, 'blackMetal', u - 0.015, u + 0.015, v - 0.27, v - 0.06, h + 0.34, h + 0.37); }
  },
  vanity(b, B, f) {
    const { w, d, h } = b.size, body = b.opts.color || 'cabinetWood';
    f.L(B, 'black', -w / 2, w / 2, -d / 2 + 0.05, d / 2, 0, 0.09); f.L(B, body, -w / 2, w / 2, -d / 2, d / 2, 0.09, h - 0.03); f.L(B, b.opts.top || 'quartz', -w / 2 - 0.005, w / 2 + 0.005, -d / 2 - 0.015, d / 2, h - 0.03, h);
    if (b.opts.splash) f.L(B, b.opts.splash, -w / 2, w / 2, d / 2 - 0.012, d / 2, h, h + 0.11);   // one row of tile behind the counter
    doorsAndPulls(f, B, w, d, 0.1, h - 0.04, { drawers: w < 1.1, n: Math.max(2, Math.round(w / 0.45)) });
    const sinks = b.opts.sinks || 1; for (let i = 0; i < sinks; i++) { const u = sinks === 1 ? (b.opts.sinkAt || 0) : (i ? 1 : -1) * w / 4, tap = b.opts.taps || 'blackMetal';
      if (b.opts.sink === 'rect') { f.L(B, 'porcelain', u - 0.28, u + 0.28, -0.2, 0.17, h, h + 0.014); f.L(B, 'cut', u - 0.23, u + 0.23, -0.16, 0.08, h + 0.014, h + 0.015); }   // drop-in basin
      else { f.poly(B, 'porcelain', ell(u, 0, 0.22, 0.15), h, h + 0.012); f.poly(B, 'cut', ell(u, 0, 0.19, 0.12), h + 0.012, h + 0.013); } f.L(B, tap, u - 0.012, u + 0.012, d / 2 - 0.09, d / 2 - 0.065, h, h + 0.18); f.L(B, tap, u - 0.012, u + 0.012, d / 2 - 0.2, d / 2 - 0.065, h + 0.16, h + 0.185); }
    const mh = b.opts.mirror ?? 0.8; if (mh) { f.L(B, b.opts.frame || 'blackMetal', -w / 2 + 0.08, w / 2 - 0.08, d / 2 - 0.022, d / 2, 1.08, 1.08 + mh); if (b.opts.lightBar) { f.L(B, 'lightOn', -w * 0.3, w * 0.3, d / 2 - 0.09, d / 2 - 0.03, 1.08 + mh + 0.14, 1.08 + mh + 0.2); f.L(B, b.opts.frame || 'blackMetal', -0.06, 0.06, d / 2 - 0.03, d / 2, 1.08 + mh + 0.13, 1.08 + mh + 0.21); } f.L(B, 'mirror', -w / 2 + 0.095, w / 2 - 0.095, d / 2 - 0.026, d / 2 - 0.022, 1.095, 1.065 + mh); }
  },
  toilet(b, B, f) { f.L(B, 'porcelain', -0.19, 0.19, 0.16, 0.36, 0.36, 0.78); f.L(B, 'porcelain', -0.2, 0.2, 0.15, 0.37, 0.78, 0.8); f.poly(B, 'porcelain', ell(0, -0.06, 0.13, 0.2), 0, 0.2); f.poly(B, 'porcelain', ell(0, -0.08, 0.185, 0.25), 0.2, 0.4); f.L(B, 'porcelain', -0.14, 0.14, 0.05, 0.2, 0, 0.4); f.poly(B, 'white', ell(0, -0.08, 0.19, 0.255), 0.4, 0.425); f.L(B, 'chrome', 0.1, 0.16, 0.14, 0.16, 0.7, 0.72); },
  tub(b, B, f) { const { w, d, h } = b.size, t = 0.07; f.poly(B, 'porcelain', [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]], 0, h, { holes: [[[-w / 2 + t, -d / 2 + t], [w / 2 - t, -d / 2 + t], [w / 2 - t, d / 2 - t], [-w / 2 + t, d / 2 - t]]], bottom: null }); f.L(B, 'porcelain', -w / 2 + t, w / 2 - t, -d / 2 + t, d / 2 - t, 0, 0.1); f.L(B, 'blackMetal', w / 2 - 0.2, w / 2 - 0.17, d / 2 - 0.03, d / 2, h + 0.15, h + 0.3); if (b.opts.tile !== false) { f.L(B, 'tileWall', -w / 2, w / 2, d / 2 - 0.008, d / 2, h, 2.2); for (const s of b.opts.ends || [-1, 1]) f.L(B, 'tileWall', s * w / 2 - (s > 0 ? 0.008 : 0), s * w / 2 + (s > 0 ? 0 : 0.008), -d / 2, d / 2, h, 2.2); f.L(B, 'blackMetal', w / 2 - 0.2, w / 2 - 0.05, -0.02, 0.02, 2.0, 2.03); } },
  shower(b, B, f) { // glass on the front (and on `glassSides`), tile on the others
    const { w, d } = b.size, hh = 2.05, tile = b.opts.tile || 'tileWall', metal = b.opts.metal || 'blackMetal';
    if (b.opts.bench) { f.L(B, tile, -w / 2, w / 2, d / 2 - 0.4, d / 2, 0.38, 0.47); f.L(B, tile, -w / 2, w / 2, d / 2 - 0.12, d / 2, 0.03, 0.38); for (const z of [1.25, 1.55]) f.L(B, metal, -w / 2, w / 2, d / 2 - 0.1, d / 2 - 0.008, z, z + 0.012); }
    f.L(B, b.opts.floor || 'tileDark', -w / 2, w / 2, -d / 2, d / 2, 0, 0.03); f.L(B, 'white', -w / 2, w / 2, -d / 2, -d / 2 + 0.05, 0.03, 0.08);
    f.L(B, tile, -w / 2, w / 2, d / 2 - 0.008, d / 2, 0.03, 2.3); for (const s of [-1, 1]) { if ((b.opts.glassSides || []).includes(s)) f.L(B, 'glass', s * w / 2 - 0.005, s * w / 2 + 0.005, -d / 2, d / 2, 0.08, hh); else f.L(B, tile, s * w / 2 - (s > 0 ? 0.008 : 0), s * w / 2 + (s > 0 ? 0 : 0.008), -d / 2, d / 2, 0.03, 2.3); }
    f.L(B, 'glass', -w / 2, w / 2, -d / 2 + 0.02, -d / 2 + 0.03, 0.08, hh); f.L(B, metal, -w / 2, w / 2, -d / 2 + 0.01, -d / 2 + 0.04, hh, hh + 0.03); f.L(B, metal, 0.02, 0.04, -d / 2 - 0.03, -d / 2 + 0.02, 0.95, 1.25);
    f.L(B, metal, w / 2 - 0.25, w / 2 - 0.05, d / 2 - 0.32, d / 2 - 0.12, 2.03, 2.05); f.L(B, metal, w / 2 - 0.16, w / 2 - 0.14, d / 2 - 0.23, d / 2 - 0.008, 2.05, 2.07);
  },
  washer(b, B, f) { const { w, d, h } = b.size; f.L(B, b.opts.color || 'white', -w / 2, w / 2, -d / 2, d / 2, 0.02, h); f.poly(B, 'black', ell(0, 0, 0.2, 0.2, 18).map(p => [p[0], -d / 2 - 0.012 + 0 * p[1]]), 0, 0); f.L(B, 'black', -0.21, 0.21, -d / 2 - 0.015, -d / 2, h * 0.28, h * 0.72); f.L(B, 'black', -w / 2 + 0.04, w / 2 - 0.04, -d / 2 - 0.003, -d / 2, h - 0.12, h - 0.04); },
  counter(b, B, f) { const { w, d, h } = b.size; f.L(B, b.opts.top || 'quartz', -w / 2, w / 2, -d / 2, d / 2, h - 0.04, h); },
  hearth(b, B, f) { const { w, d, h } = b.size; f.L(B, 'plaster', -w / 2 + 0.03, w / 2 - 0.03, -d / 2 + 0.04, d / 2, 0, h - 0.09); f.L(B, 'hearth', -w / 2, w / 2, -d / 2, d / 2, h - 0.09, h); },
  firebox(b, B, f) { const { w, d, h } = b.size, z = b.z ?? 0.42; f.L(B, 'black', -w / 2, w / 2, -d / 2, d / 2, z, z + h); f.L(B, 'blackMetal', -w / 2 - 0.03, w / 2 + 0.03, -d / 2 - 0.006, d / 2 + 0.006, z - 0.03, z); f.L(B, 'blackMetal', -w / 2 - 0.03, w / 2 + 0.03, -d / 2 - 0.006, d / 2 + 0.006, z + h, z + h + 0.03); for (const s of [-1, 1]) f.L(B, 'blackMetal', s * (w / 2 + 0.015) - 0.015, s * (w / 2 + 0.015) + 0.015, -d / 2 - 0.006, d / 2 + 0.006, z, z + h); f.L(B, 'fire', -w / 2 + 0.12, w / 2 - 0.12, -0.07, 0.07, z + 0.02, z + 0.12); },
  shelf(b, B, f) { const { w, d } = b.size, z = b.z ?? 1.2; f.L(B, b.opts.color || 'trimWood', -w / 2, w / 2, -d / 2, d / 2, z, z + (b.size.h || 0.04)); },
  'closet-rod'(b, B, f) { const { w, d } = b.size; f.L(B, 'white', -w / 2, w / 2, -d / 2, d / 2, 1.75, 1.77); f.L(B, 'chrome', -w / 2, w / 2, -0.015, 0.015, 1.64, 1.67); },
  // head of an arched doorway: a plaster block whose underside is a half-round, springing at z (entry, photo 05)
  archhead(b, B, f) { const { w, d, h } = b.size, z = b.z ?? 1.9, r = w / 2, n = 48, m = b.opts.color || 'plaster';
    for (let i = 0; i < n; i++) { const u0 = -r + i * w / n, u1 = u0 + w / n, um = Math.min(Math.abs(u0), Math.abs(u1)), a = Math.sqrt(Math.max(0, r * r - um * um)) * ((b.opts.rise ?? r) / r); f.L(B, m, u0, u1, -d / 2, d / 2, z + a, z + h); } },
  wedge(b, B, f) {   // a block whose top slopes from h0 at the front (-v) to h at the back (+v): plaster buttresses
    const { w, d, h } = b.size, z = b.z ?? 0, h0 = b.opts.h0 ?? 0, c = Math.cos(b.rot * RAD), s = Math.sin(b.rot * RAD), name = b.opts.color || 'plaster';
    prism(B, [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(p => f.pt(p[0], p[1])), { zb: z, zt: (x, y) => z + h0 + (h - h0) * Math.min(1, Math.max(0, (-(x - b.x) * s + (y - b.y) * c + d / 2) / d)), side: name, top: name, bottom: name, seg: 0 });
  },
  block(b, B, f) { const { w, d, h } = b.size, z = b.z ?? 0; f.L(B, b.opts.color || 'plaster', -w / 2, w / 2, -d / 2, d / 2, z, z + h); },
  // Stair guard of wide vertical boards (panos 45-51). u runs along the guard (rot 0: +x), -w/2..w/2. opts.top / opts.bottom are
  // [[u, z], ...] profiles (level-relative z, linear between points): top is the top of the rail or cap, bottom the foot of the boards.
  // rail 'round' (a round handrail on the boards) or 'cap' (a flat board on top); zMax clips everything (the floor above);
  // stringer: depth of a solid band under the boards; solid: one panel, no gaps (a plastered stair side).
  slatguard(b, B, f) {
    const { w, d } = b.size, o = b.opts, m = o.color || 'stairFir', zMax = o.zMax ?? 99, c = Math.cos(b.rot * RAD), s = Math.sin(b.rot * RAD);
    const lerp = pr => u => { if (u <= pr[0][0]) return pr[0][1]; for (let i = 1; i < pr.length; i++) if (u <= pr[i][0]) { const [u0, z0] = pr[i - 1], [u1, z1] = pr[i]; return z0 + (z1 - z0) * (u - u0) / (u1 - u0); } return pr[pr.length - 1][1]; };
    const topU = lerp(o.top), botU = lerp(o.bottom), uOf = (x, y) => (x - b.x) * c + (y - b.y) * s;
    const r = o.railR ?? 0.032, capH = o.capH ?? 0.045, capW = o.capW ?? 0.14, under = o.rail === 'cap' ? capH : o.rail === 'round' ? 2 * r - 0.01 : 0;
    const boardTop = (x, y) => Math.min(zMax, topU(uOf(x, y)) - under), boardBot = (x, y) => Math.min(zMax, botU(uOf(x, y)));
    if (o.solid) f.L(B, m, -w / 2, w / 2, -d / 2, d / 2, boardBot, boardTop);
    else { const bw = o.board ?? 0.19, gap = o.gap ?? 0.035, n = Math.max(1, Math.round((w + gap) / (bw + gap))), step = (w + gap) / n;
      for (let i = 0; i < n; i++) f.L(B, m, -w / 2 + i * step, -w / 2 + (i + 1) * step - gap, -d / 2, d / 2, boardBot, boardTop); }
    if (o.stringer) f.L(B, m, -w / 2, w / 2, -d / 2 - 0.01, d / 2 + 0.01, (x, y) => boardBot(x, y) - o.stringer, boardBot);
    if (o.rail === 'cap') f.L(B, m, -w / 2, w / 2, -capW / 2, capW / 2, (x, y) => Math.min(zMax, topU(uOf(x, y)) - capH), (x, y) => Math.min(zMax, topU(uOf(x, y))));
    if (o.rail === 'round') { // the rail runs until it meets the floor above
      const pts = o.top.map(([u, z]) => [u, z - r]).filter(([u]) => u >= -w / 2 - 1e-6 && u <= w / 2 + 1e-6), seg = [];
      for (let i = 1; i < pts.length; i++) { let [u0, z0] = pts[i - 1], [u1, z1] = pts[i]; if (z0 + r > zMax) break; if (z1 + r > zMax) { u1 = u0 + (u1 - u0) * (zMax - r - z0) / (z1 - z0); z1 = zMax - r; } seg.push([u0, z0, u1, z1]); }
      for (const [u0, z0, u1, z1] of seg) tube(B, m, [...f.pt(u0, 0), z0], [...f.pt(u1, 0), z1], r);
    }
  },
  // square post with a low pyramid top (newels, panos 48, 50)
  post(b, B, f) { const { w, d, h } = b.size, m = b.opts.color || 'stairFir', z0 = b.z ?? 0, k = b.opts.cap ?? 0.05;
    f.L(B, m, -w / 2, w / 2, -d / 2, d / 2, z0, z0 + h, { top: null });
    const C = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => f.pt(u, v)), apex = [b.x, b.y, z0 + h + k];
    for (let i = 0; i < 4; i++) { const p = C[i], q = C[(i + 1) % 4]; face(B, m, [p[0], p[1], z0 + h], [q[0], q[1], z0 + h], apex, [b.x, b.y, z0 + h - 1]); } },
  guard(b, B, f) { const { w, d, h } = b.size; f.L(B, 'glass', -w / 2, w / 2, -0.006, 0.006, 0.08, h); f.L(B, 'blackMetal', -w / 2, w / 2, -d / 2, d / 2, h, h + 0.04); for (const s of [-1, 1]) f.L(B, 'blackMetal', s * w / 2 - 0.02, s * w / 2 + 0.02, -d / 2, d / 2, 0, h); },
  // wall of recessed niches: plaster face with wood-lined cavities (ADU bedroom, photo 33; ADU bath, photo 35)
  nichewall(b, B, f) { const { w, d, h } = b.size, N = b.opts.niches || [], srt = a => [...new Set(a.map(v => +v.toFixed(3)))].sort((p, q) => p - q);
    const us = srt([-w / 2, w / 2, ...N.flatMap(n => [n[0], n[1]])]), zs = srt([0, h, ...N.flatMap(n => [n[2], n[3]])]);
    f.L(B, b.opts.liner || 'nicheWood', -w / 2, w / 2, d / 2 - 0.02, d / 2, 0, h);
    for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) { const u = (us[i] + us[i + 1]) / 2, z = (zs[j] + zs[j + 1]) / 2;
      if (N.some(n => u > n[0] && u < n[1] && z > n[2] && z < n[3])) continue; f.L(B, 'plaster', us[i], us[i + 1], -d / 2, d / 2 - 0.02, zs[j], zs[j + 1]); }
    for (const n of N) { f.L(B, b.opts.liner || 'nicheWood', n[0], n[1], -d / 2 + 0.01, d / 2 - 0.02, n[2], n[2] + 0.012); } },
  banquette(b, B, f) { const { w, d, h } = b.size, cu = b.opts.cushion || cu; f.L(B, b.opts.color || 'cabinetWood', -w / 2, w / 2, -d / 2, d / 2, 0, 0.42); f.L(B, cu, -w / 2, w / 2, -d / 2, d / 2 - 0.1, 0.42, 0.5); f.L(B, cu, -w / 2, w / 2, d / 2 - 0.1, d / 2, 0.42, h); },
};

function stairs(model, group) {
  const data = model.data, per = {};
  const bucket = lv => (per[lv] ||= new Buckets());
  for (const s of data.stairs || []) {
    const lv = model.levels[s.levels[0]]; if (!lv) continue;
    const B = bucket(lv.name), [x0, y0, x1, y1] = s.rect, n = s.risers, rise = (s.z1 - s.z0) / n, up = rise > 0, len = x1 - x0, run = len / (n - 1), fwd = s.dir === '+x';
    const e = lv.elevation, wood = lv.name === 'lower' ? 'oak' : 'maple';
    for (let i = 0; i < n - 1; i++) {
      const a = fwd ? x0 + i * run : x1 - (i + 1) * run, top = up ? s.z0 + (i + 1) * rise : s.z0 + (i + 1) * rise, zt = up ? top : top, under = Math.min(zt, zt - Math.abs(rise)) - 0.18;
      prism(B, [[a, y0], [a + run, y0], [a + run, y1], [a, y1]], { zb: under - e, zt: zt - e - 0.035, side: 'plaster', bottom: 'plaster', seg: 0 });
      const nose = fwd === up ? -0.02 : 0.02;
      prism(B, [[a + Math.min(0, nose), y0], [a + run + Math.max(0, nose), y0], [a + run + Math.max(0, nose), y1], [a + Math.min(0, nose), y1]], { zb: zt - e - 0.035, zt: zt - e, side: wood, top: wood, bottom: wood, seg: 0 });
    }
    model.stairs = (model.stairs || []).concat([{ ...s, run, rise }]);
  }
  for (const l of data.landings || []) { const lv = model.levels.lower || Object.values(model.levels)[0], B = bucket(lv.name); prism(B, [[l.rect[0], l.rect[1]], [l.rect[2], l.rect[1]], [l.rect[2], l.rect[3]], [l.rect[0], l.rect[3]]], { zb: l.z - 0.2 - lv.elevation, zt: l.z - lv.elevation, side: 'plaster', top: 'oak', bottom: 'plaster', seg: 0 }); }
  for (const [name, B] of Object.entries(per)) { const g = new THREE.Group(); g.name = name + ':stairs'; g.userData.kind = 'builtin'; B.meshes('builtin', name, g); model.levels[name].group.add(g); model.levels[name].builtinGroup = g; }
}

function lightFixture(b) {
  const g = new THREE.Group(), o = b.opts || {}, z = b.z ?? 2.3;
  const glow = mat('lightOn');
  if (b.type === 'pendant') { // paper globe on a cord
    // Shapes are the George Nelson bubble lamps in the listing photos (06, 07, 10: saucer over the table, ball over the island; 01, 12: ball, pear
    // and cigar clustered in the living room). z is the centre of the shade; H its height. Profiles are [radius, height] in units of r and H / 2.
    const r = (b.size && b.size.w / 2) || 0.22, shape = o.shape || 'globe';
    const PROFILE = {
      saucer: [[0.14, 1], [0.5, 0.86], [0.82, 0.5], [0.97, 0.16], [1, 0], [0.97, -0.16], [0.82, -0.5], [0.5, -0.86], [0.14, -1]],
      ball: [[0.2, 1], [0.55, 0.86], [0.85, 0.55], [1, 0.1], [0.97, -0.25], [0.8, -0.62], [0.5, -0.9], [0.2, -1]],
      pear: [[0.16, 1], [0.34, 0.82], [0.55, 0.5], [0.8, 0.1], [0.97, -0.28], [1, -0.5], [0.88, -0.78], [0.55, -0.95], [0.2, -1]],
      cigar: [[0.2, 1], [0.55, 0.9], [0.85, 0.62], [1, 0.2], [1, -0.2], [0.85, -0.62], [0.55, -0.9], [0.2, -1]],
    }[shape];
    const H = o.h ?? (shape === 'saucer' ? r * 0.76 : shape === 'cigar' ? r * 3.6 : shape === 'pear' ? r * 2.2 : shape === 'ball' ? r * 1.65 : r * 2 * (o.squash ?? 0.8));
    const m = PROFILE ? new THREE.Mesh(new THREE.LatheGeometry(PROFILE.map(([pr, ph]) => new THREE.Vector2(pr * r, ph * H / 2)).reverse(), 32), glow)
      : new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), glow);
    if (!PROFILE) m.scale.y = o.squash ?? 0.8; m.position.y = z; g.add(m);
    if (PROFILE) for (const sgn of [1, -1]) { const cap = new THREE.Mesh(new THREE.CylinderGeometry(PROFILE[0][0] * r, PROFILE[0][0] * r, 0.004, 20), sgn > 0 ? mat('white') : glow); cap.position.y = z + sgn * H / 2; g.add(cap); }
    const drop = (o.drop ?? 1.2), cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, drop, 6), mat('black')); cord.position.y = z + H / 2 + drop / 2; g.add(cord);
  } else if (b.type === 'recessed') { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.01, 16), glow); m.position.y = z - 0.006; g.add(m); }
  else if (b.type === 'sconce') { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 12), glow); m.position.y = z; g.add(m); }
  else if (b.type === 'flush') { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 20), glow); m.position.y = z - 0.035; g.add(m); }
  g.traverse(o2 => { if (o2.isMesh) { o2.castShadow = false; o2.receiveShadow = false; } });
  g.position.set(b.x, 0, -b.y);
  return g;
}

/** buildBuiltins(list, model, tier) -> adds a `builtinGroup` to every level and fills model.fixtureLights. */
export function buildBuiltins(list, model, tier = 'full') {
  stairs(model);
  const per = {}; model.fixtureLights = []; model.builtins = list;
  const maxLights = tier === 'lite' ? 5 : 16; const lights = list.filter(b => b.kind === 'light' && b.power).sort((a, b) => (b.power || 0) - (a.power || 0)).slice(0, maxLights);
  for (const b of list) {
    const lv = model.levels[b.level]; if (!lv) continue;
    lv.builtinGroup ||= (() => { const g = new THREE.Group(); g.name = lv.name + ':builtins'; g.userData.kind = 'builtin'; lv.group.add(g); return g; })();
    if (b.kind === 'light') {
      const fx = lightFixture(b); fx.userData = { kind: 'builtin', level: lv.name }; (b.ceiling === false ? lv.builtinGroup : lv.ceilingGroup).add(fx);
      if (lights.includes(b)) { const p = new THREE.PointLight(b.color || 0xffdfb8, 0, b.range || 7, 1.8); p.position.set(b.x, (b.z ?? 2.3) - 0.12, -b.y); p.userData = { power: b.power, kind: 'fixture' }; lv.group.add(p); model.fixtureLights.push(p); }
      continue;
    }
    const fn = KINDS[b.kind]; if (!fn) { console.warn('unknown builtin', b.kind); continue; }
    const B = (per[lv.name] ||= new Buckets()); const bb = { rot: 0, opts: {}, ...b, size: { w: 1, d: 0.6, h: 0.9, ...(b.size || {}) } };
    try { fn(bb, B, frame(bb)); } catch (e) { console.warn('builtin failed', b.kind, e); }
  }
  for (const [name, B] of Object.entries(per)) B.meshes('builtin', name, model.levels[name].builtinGroup);
  // solid footprints that furniture should not overlap
  for (const b of list) { const lv = model.levels[b.level]; if (!lv || b.kind === 'light' || b.kind === 'shelf' || b.kind === 'cabinet-wall' || b.kind === 'closet-rod') continue; (lv.fixed ||= []).push({ x: b.x, y: b.y, rot: b.rot || 0, size: { w: b.size?.w ?? 1, d: b.size?.d ?? 0.6, h: b.size?.h ?? 0.9 }, kind: b.kind, z: b.z || 0 }); }   // z: the bottom (an arch head over a doorway starts at 1.9 m)
  return model;
}
