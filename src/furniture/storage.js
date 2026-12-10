// Storage: sideboard, media console, dresser, bookshelf, ladder shelf, toy shelf, picture ledge, and the owners'
// small pieces moved here from extras.js: etagere, book tower, shoe rack, utility cart, hamper, toy basket, learning tower.
// Parametric casework: door, drawer, shelf, tier, bin and frame counts all follow the requested size.
import * as THREE from 'three';
import { register } from './catalog.js';
import { M, wood, metal, stone, fabric, wicker, box, cyl, rod, rnd } from './parts.js';
import { tube, roundPath } from './seating.js';
import {
  clamp, lerp, tag, shade, lacquer, styleOf, palette, vg, bev, loft, ringsGeometry, rrectOutline, plate,
  leg, profileX, reededWall, ribbon, pull, fronts, notchPull, hoop,
} from './tables.js';

/** Open-fronted case between y0 and y1, z from zb to zf: top, bottom, sides, back. Returns the opening. */
function carcass(g, topMat, mat, backMat, w, zb, zf, y0, y1, pt) {
  const cd = zf - zb, zc = (zf + zb) / 2;
  g.add(bev(topMat, w, pt, cd, 0, y1 - pt, zc, 0.004, 2));
  g.add(bev(mat, w, pt, cd, 0, y0, zc, 0.004));
  for (const s of [-1, 1]) g.add(vg(bev(mat, pt, y1 - y0 - 2 * pt + 0.002, cd - 0.003, s * (w / 2 - pt / 2), y0 + pt - 0.001, zc, 0.003)));
  g.add(box(backMat, w - 2 * pt, y1 - y0 - 2 * pt, 0.006, 0, y0 + pt, zb + 0.007));
  return { x0: -(w / 2 - pt), x1: w / 2 - pt, y0: y0 + pt, y1: y1 - pt, zb, zf, zc, cd };
}
/** Short tapered, slightly splayed legs under a case whose underside is at lh; a middle pair once the case gets long. */
function shortLegs(g, mat, w, zb, zf, lh) {
  const rT = clamp(0.2 * lh, 0.012, 0.026), rB = rT * 0.6, sp = clamp(0.12 * lh, 0.004, 0.02);
  const ix = clamp(0.045 * w, 0.025, 0.09), iz = clamp(0.12 * (zf - zb), 0.02, 0.06);
  const fx = w / 2 - ix;
  for (const sx of [-1, 0, 1]) {
    if (sx === 0 && w <= 1.95) continue;
    g.add(leg(mat, [sx * (fx - sp), lh + 0.002, zf - iz - sp], [sx * fx, 0, zf - iz], rT, rB));
    g.add(leg(mat, [sx * (fx - sp), lh + 0.002, zb + iz + sp], [sx * fx, 0, zb + iz], rT, rB));
  }
}
/** Powder-coated metal. */
const powder = (color, rough = 0.45) => M(color, { rough, metal: 0.25 });
const HAS_DOM = typeof document !== 'undefined';
const texCache = new Map();
/** Cached canvas texture (browser only; null under node, where materials keep a flat colour). */
function canvasTex(key, W, H, draw, o = {}) {
  if (!HAS_DOM) return null;
  if (texCache.has(key)) return texCache.get(key);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  draw(cv.getContext('2d'), W, H);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = o.data ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 8;
  t.wrapS = t.wrapT = o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  if (o.repeat) t.repeat.set(o.repeat[0], o.repeat[1]);
  texCache.set(key, t);
  return t;
}

// ───────────────────────────── sideboard ─────────────────────────────

const SIDEBOARD = {
  type: 'sideboard', label: 'Sideboard', category: 'Storage', mount: 'floor',
  size: { w: 1.6, d: 0.42, h: 0.76 },
  colors: { body: '#d4b083', top: '#d4b083', pulls: '#2b2622' },
  styles: ['oak-slab', 'fluted', 'stockholm'],
  styleColors: { stockholm: { body: '#d9a066', top: '#d9a066' }, fluted: { body: '#d8b47f', top: '#e7e1d6', pulls: '#7a6444' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(SIDEBOARD, opts), c = palette(SIDEBOARD, opts, style);
    const { w, d, h } = size, body = wood(c.body), pm = metal(c.pulls);
    if (style === 'fluted') {
      // Staging credenza: reeded timber wrapping two big-radius front corners, flush slab doors between, pale stone top.
      const ov = 0.012, fd = clamp(0.024 * d, 0.004, 0.01), ib = ov + fd;
      const tt = clamp(0.036 * h, 0.016, 0.03), ph = clamp(0.085 * h, 0.03, 0.07);
      const R = clamp(Math.min(0.8 * d, 0.2 * w), ib + 0.02, d - ib - 0.03);
      g.add(tag(plate(stone(c.top), rrectOutline(w, d, [R, R, 0.003, 0.003], 8), tt, h - tt, 'soft', Math.min(0.008, tt / 3)), 'top'));
      const zb = -d / 2 + 0.002, zfb = d / 2 - ib, bw = w - 2 * ib, bd = zfb - zb, zc = (zfb + zb) / 2, Rb = R - ib, hw = bw / 2;
      const ring = (o, ins, y, dz) => o(ins).map(([x, z]) => [x, y, z + dz]);
      const core = rrectOutline(bw, bd, [Rb, Rb, 0.002, 0.002], 8);
      g.add(loft(body, [ring(core, 0.0006, ph, zc), ring(core, 0.0006, h - tt, zc)], { capBottom: false, capTop: false, uv: 'y' }));
      const plinth = rrectOutline(bw - 0.06, bd - 0.03, [Math.max(Rb - 0.03, 0.004), Math.max(Rb - 0.03, 0.004), 0.002, 0.002], 8);
      g.add(loft(wood(shade(c.body, 0.7)), [ring(plinth, 0, 0, zc - 0.015), ring(plinth, 0, ph + 0.001, zc - 0.015)], { capBottom: false, capTop: false, uv: 'y' }));
      // reeded ends
      const fr = clamp(0.05 * w, 0.02, 0.12), xd = hw - Rb - fr, zA = zfb - Rb, pitch = clamp(0.055 * d, 0.012, 0.023);
      const right = [[hw, zb], [hw, zA]], left = [[-xd, zfb]];
      for (let i = 1; i <= 12; i++) { const a = i / 12 * Math.PI / 2; right.push([hw - Rb + Rb * Math.cos(a), zA + Rb * Math.sin(a)]); }
      right.push([xd, zfb]);
      for (let i = 0; i <= 12; i++) { const a = Math.PI / 2 + i / 12 * Math.PI / 2; left.push([-(hw - Rb) + Rb * Math.cos(a), zA + Rb * Math.sin(a)]); }
      left.push([-hw, zb]);
      const groove = wood(shade(c.body, 0.42));
      for (const path of [right, left]) {
        g.add(ribbon(groove, path, ph, h - tt));                                                  // dark line between reeds
        g.add(reededWall(body, path, ph, h - tt, pitch, fd, 4, 0.8));
      }
      // doors
      const zd = zfb + fd - 0.002, n = Math.max(2, Math.round(2 * xd / 0.45)), y0 = ph + 0.003, y1 = h - tt - 0.003;
      const doorMat = wood(c.body);
      const pulls = (x, y, fw, fh, z, i) => {
        const side = i % 2 === 0 ? 1 : -1, len = clamp(0.24 * fh, 0.05, 0.2);
        return pull(pm, len, x + side * (fw / 2 - clamp(0.07 * fw, 0.012, 0.03)), y + fh * 0.66, z, true, 0.012, 0.006);
      };
      const made = fronts(doorMat, -xd, xd, y0, y1, zd, n, 1, pulls, { name: 'door', vertical: true, th: 0.016 });
      made[0].position.z = zfb + 0.0018; made[0].scale.z = 0.5;           // the shadow-gap panel sits on the core, not behind it
      for (const m of made) g.add(m);
    } else if (style === 'stockholm') {
      // Owners' IKEA STOCKHOLM 2025 sideboard: a plain oak-veneer box, four flush push-to-open doors with fine seams inside
      // a thin case edge, standing on a separate solid-oak base frame (square legs set well in from the ends, rails under the case).
      const lh = clamp(0.19 * h, 0.06, 0.18), pt = clamp(0.022 * h, 0.014, 0.02), zb = -d / 2, zf = d / 2;
      const o = carcass(g, wood(c.top), body, wood(shade(c.body, 0.8)), w, zb, zf, lh, h, pt);
      const n = Math.max(2, Math.round(w / 0.4));
      for (const m of fronts(body, o.x0, o.x1, o.y0, o.y1, zf - 0.001, n, 1, null, { name: 'door', vertical: true, th: 0.018, gap: 0.0025, r: 0.0012 })) g.add(m);
      const lm = wood(typeof opts.legs === 'string' ? opts.legs : shade(c.body, 0.66));
      const lw = clamp(0.045 * lh + 0.026, 0.026, 0.042), ix = clamp(0.12 * w, 0.06, 0.24), iz = clamp(0.06 * d, 0.012, 0.03), rh = clamp(0.25 * lh, 0.025, 0.045);
      const lx = w / 2 - ix - lw / 2, lz = d / 2 - iz - lw / 2;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(vg(bev(lm, lw, lh + 0.002, lw, sx * lx, 0, sz * lz, 0.003)));
      for (const sz of [-1, 1]) g.add(bev(lm, 2 * lx, rh, lw * 0.7, 0, lh - rh, sz * lz, 0.002));          // long rails under the case
      for (const sx of [-1, 1]) g.add(bev(lm, lw * 0.7, rh, 2 * lz, sx * lx, lh - rh, 0, 0.002));          // end rails
    } else {
      // Staging sideboard: light oak slab doors hung inside a mitred case, on short turned legs.
      const stand = 0.014, set = 0.002, zb = -d / 2, zf = d / 2 - stand + set;
      const lh = clamp(0.17 * h, 0.05, 0.15), pt = clamp(0.028 * h, 0.014, 0.024);
      const o = carcass(g, wood(c.top), body, wood(shade(c.body, 0.82)), w, zb, zf, lh, h, pt);
      const n = Math.max(2, Math.round(w / 0.4));
      const pulls = (x, y, fw, fh, z, i) => {
        const side = i % 2 === 0 ? 1 : -1, len = clamp(0.2 * fh, 0.05, 0.16);
        return pull(pm, len, x + side * (fw / 2 - clamp(0.09 * fw, 0.014, 0.04)), y + fh * 0.64, z, true, stand, 0.006);
      };
      for (const m of fronts(body, o.x0, o.x1, o.y0, o.y1, zf - set, n, 1, pulls, { name: 'door', vertical: true, th: 0.019 })) g.add(m);
      shortLegs(g, wood(shade(c.body, 0.78)), w, zb, zf, lh);
    }
    return g;
  },
};
register(SIDEBOARD);

// ───────────────────────────── media console ─────────────────────────────

const MEDIA = {
  type: 'media-console', label: 'Media console', category: 'Storage', mount: 'floor',
  size: { w: 1.6, d: 0.4, h: 0.5 },
  colors: { body: '#cfa977', legs: '#a8845a' },
  styles: ['slot', 'oak-doors'],
  build(size, opts) {
    const g = new THREE.Group(), c = palette(MEDIA, opts), { w, d, h } = size, body = wood(c.body);
    if (styleOf(MEDIA, opts) === 'oak-doors') {
      // Owners' light-oak TV console: a case with a softened top edge and frame-and-panel ends, a row of flush handle-less
      // doors with fine vertical seams over a slim bottom rail, on four darker square tapered legs set in from the ends.
      const tt = clamp(0.05 * h, 0.018, 0.03), lh = clamp(0.2 * h, 0.06, 0.13), sw = clamp(0.08 * h, 0.03, 0.045), yT = h - tt;
      const lm = wood(c.legs), zb = -d / 2 + 0.004, zf = d / 2 - 0.012, cd = zf - zb, zc = (zf + zb) / 2, xe = w / 2 - 0.006;
      g.add(tag(bev(body, w, tt, d, 0, yT, 0, 0.008, 3), 'top'));
      for (const sx of [-1, 1]) {
        const x = sx * (xe - sw / 2), inner = cd - 2 * sw;
        for (const z of [zf - sw / 2, zb + sw / 2]) g.add(vg(bev(body, sw, yT - lh + 0.001, sw, x, lh, z, 0.003)));   // end-frame stiles
        g.add(bev(body, sw * 0.9, 0.045, inner + 0.004, x, yT - 0.045, zc, 0.002));                                    // end-frame rails
        g.add(bev(body, sw * 0.9, 0.04, inner + 0.004, x, lh, zc, 0.002));
        g.add(vg(box(wood(shade(c.body, 0.9)), sw * 0.5, yT - 0.045 - lh - 0.04, inner, x, lh + 0.04, zc)));        // recessed end panel
      }
      const x0 = -xe + sw, x1 = -x0;
      g.add(bev(body, x1 - x0 + 0.004, 0.016, cd - 0.01, 0, lh, zc - 0.004, 0.002));                           // case bottom
      g.add(box(wood(shade(c.body, 0.8)), x1 - x0, yT - lh, 0.008, 0, lh, zb + 0.006));                        // back
      g.add(bev(body, x1 - x0 + 0.004, 0.024, 0.02, 0, lh, zf - 0.01, 0.002));                                 // front bottom rail
      const n = clamp(Math.round((x1 - x0) / 0.42), 2, 6);
      for (const m of fronts(body, x0, x1, lh + 0.024, yT - 0.002, zf + 0.002, n, 1, null, { name: 'door', vertical: true, th: 0.018, gap: 0.0025, r: 0.0012 })) g.add(m);
      const lw = clamp(0.08 * h, 0.03, 0.045), lx = w / 2 - clamp(0.07 * w, 0.06, 0.16), lz = d / 2 - clamp(0.12 * d, 0.03, 0.06);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(leg(lm, [sx * lx, lh + 0.002, sz * lz], [sx * lx, 0, sz * lz], lw / 2, lw * 0.36, { square: true }));
      return g;
    }
    // Default: low light-timber case, an open shelf slot over a row of handle-less drawers.
    const lh = clamp(0.24 * h, 0.05, 0.16), pt = clamp(0.04 * h, 0.012, 0.022);
    const o = carcass(g, body, body, wood(shade(c.body, 0.8)), w, -d / 2, d / 2, lh, h, pt);
    const hi = o.y1 - o.y0, so = clamp(0.36 * hi, 0.05, 0.17), sb = pt * 0.85, yS = o.y1 - so - sb;
    g.add(bev(body, o.x1 - o.x0 + 0.002, sb, d - 0.014, 0, yS, -0.003, 0.003));                  // shelf under the open slot
    const n = clamp(Math.round(w / 0.55), 2, 6);
    for (let i = 1; i < n; i++) g.add(vg(bev(body, sb, so + 0.002, d - 0.03, lerp(o.x0, o.x1, i / n), yS + sb - 0.001, -0.008, 0.003)));
    for (const m of fronts(body, o.x0, o.x1, o.y0, yS, d / 2 - 0.003, n, 1, notchPull)) g.add(m);
    shortLegs(g, wood(c.legs), w, -d / 2, d / 2, lh);
    return g;
  },
};
register(MEDIA);

// ───────────────────────────── dresser ─────────────────────────────

const DRESSER = {
  type: 'dresser', label: 'Dresser', category: 'Storage', mount: 'floor',
  size: { w: 1.5, d: 0.48, h: 0.85 },
  colors: { body: '#8a5f3f', front: '#8a5f3f', pulls: '#b8923f' },
  styles: ['classic', 'malm'],
  build(size, opts) {
    const g = new THREE.Group(), c = palette(DRESSER, opts), { w, d, h } = size;
    if (styleOf(DRESSER, opts) === 'malm') {
      // Owners' IKEA MALM chest: white foil box, a thin top laid over the sides, a plinth set back ~1 in, and full-width
      // handle-less drawer fronts; the fronts' top edges are bevelled back, which reads as a dark grip line over each drawer.
      const foil = lacquer(c.body, 0.55), face = lacquer(c.front, 0.5), st = clamp(0.022 * w, 0.014, 0.02);
      const tt = clamp(0.022 * h, 0.014, 0.02), ph = clamp(0.06 * h, 0.03, 0.06), zb = -d / 2, zf = d / 2 - 0.018, zc = (zf + zb) / 2;
      g.add(tag(bev(foil, w, tt, d, 0, h - tt, 0, 0.0025, 1), 'top'));
      for (const sx of [-1, 1]) g.add(vg(bev(foil, st, h - tt + 0.001, zf - zb, sx * (w / 2 - st / 2), 0, zc, 0.002)));
      g.add(box(foil, w - 2 * st, ph, 0.016, 0, 0, zf - 0.03));                                                   // recessed plinth
      g.add(box(lacquer(shade(c.body, 0.85), 0.7), w - 2 * st, h - tt - ph, 0.006, 0, ph, zb + 0.005));
      const rows = clamp(Math.round((h - tt - ph) / 0.235), 1, 8), y0 = ph + 0.002, y1 = h - tt - 0.002;
      const lip = (x, y, fw, fh, z) => box(lacquer(shade(c.front, 0.62), 0.6), fw - 0.002, 0.0035, 0.002, x, y + fh - 0.0035, z + 0.0005);
      for (const m of fronts(face, -w / 2 + 0.0005, w / 2 - 0.0005, y0, y1, d / 2, 1, rows, lip, { gap: 0.006, th: 0.018, r: 0.0015 })) g.add(m);
      return g;
    }
    const body = wood(c.body), pm = metal(c.pulls);
    const stand = 0.02, set = 0.002, zb = -d / 2, zf = d / 2 - stand + set;
    const lh = clamp(0.16 * h, 0.06, 0.16), pt = clamp(0.026 * h, 0.014, 0.024);
    const o = carcass(g, body, body, wood(shade(c.body, 0.8)), w, zb, zf, lh, h, pt);
    const cols = clamp(Math.round(w / 0.75), 1, 4), rows = clamp(Math.round((o.y1 - o.y0) / 0.21), 2, 7);
    const pulls = (x, y, fw, fh, z) => {
      const len = clamp(0.22 * fw, 0.05, 0.2), py = y + fh / 2;
      return fw > 0.9 ? [pull(pm, len * 0.7, x - fw * 0.25, py, z, false, stand, 0.007), pull(pm, len * 0.7, x + fw * 0.25, py, z, false, stand, 0.007)]
        : pull(pm, len, x, py, z, false, stand, 0.007);
    };
    for (const m of fronts(wood(c.front), o.x0, o.x1, o.y0, o.y1, zf - set, cols, rows, pulls)) g.add(m);
    shortLegs(g, wood(shade(c.body, 0.85)), w, zb, zf, lh);
    return g;
  },
};
register(DRESSER);

// ───────────────────────────── bookshelf ─────────────────────────────

const BOOKSHELF = {
  type: 'bookshelf', label: 'Bookshelf', category: 'Storage', mount: 'floor',
  size: { w: 0.8, d: 0.3, h: 1.8 },
  colors: { body: '#cfab7c' },
  build(size, opts) {
    const g = new THREE.Group(), c = palette(BOOKSHELF, opts), { w, d, h } = size, body = wood(c.body);
    const pt = clamp(0.012 * h, 0.014, 0.022), kick = clamp(0.045 * h, 0.03, 0.08), iw = w - 2 * pt;
    for (const s of [-1, 1]) g.add(vg(bev(body, pt, h, d, s * (w / 2 - pt / 2), 0, 0, 0.003)));  // sides run floor to top
    g.add(bev(body, iw + 0.002, pt, d - 0.002, 0, h - pt, -0.001, 0.003));
    g.add(bev(body, iw + 0.002, pt, d - 0.004, 0, kick, -0.002, 0.003));                         // bottom shelf
    g.add(bev(body, iw + 0.002, kick + 0.002, 0.016, 0, 0, d / 2 - 0.028, 0.002));               // recessed kick board
    g.add(box(wood(shade(c.body, 0.86)), iw, h - kick - pt, 0.006, 0, kick, -d / 2 + 0.006));    // back panel
    const y0 = kick + pt, y1 = h - pt, sbt = clamp(0.9 * pt, 0.012, 0.02);
    const bays = clamp(Math.round(w / 0.85), 1, 5);
    for (let i = 1; i < bays; i++) g.add(vg(bev(body, pt * 0.9, y1 - y0 + 0.002, d - 0.016, -iw / 2 + i * iw / bays, y0 - 0.001, -0.004, 0.003)));
    const asked = Number(opts.shelves);
    const ns = Number.isFinite(asked) && opts.shelves !== null && opts.shelves !== '' ? clamp(Math.round(asked), 0, 14) : Math.max(1, Math.round((h - kick - pt) / 0.36) - 1);
    for (let i = 1; i <= ns; i++) {
      const y = lerp(y0, y1, i / (ns + 1)) - sbt / 2;
      g.add(tag(bev(body, iw - 0.002, sbt, d - 0.022, 0, y, -0.005, 0.003), 'shelf'));           // set back a hair like a real loose shelf
    }
    return g;
  },
};
register(BOOKSHELF);

// ───────────────────────────── ladder shelf ─────────────────────────────

const LADDER = {
  type: 'ladder-shelf', label: 'Ladder plant shelf', category: 'Storage', mount: 'floor',
  size: { w: 0.6, d: 0.38, h: 1.75 },
  colors: { frame: '#efece6', shelf: '#c9a777' },
  build(size, opts) {
    // Owners' tall narrow plant shelf: slim metal ladder frame (upright back, raked front), timber tiers that deepen toward the floor.
    const g = new THREE.Group(), c = palette(LADDER, opts), { w, d, h } = size, fm = powder(c.frame), sm = wood(c.shelf);
    const tb = clamp(0.012 * h, 0.012, 0.022), xs = w / 2 - tb / 2, topD = clamp(0.36 * d, 0.06, 0.2);
    const zFront = y => lerp(d / 2, -d / 2 + topD, y / h);                                        // front face of the raked post
    for (const s of [-1, 1]) {
      g.add(bev(fm, tb, h, tb, s * xs, 0, -d / 2 + tb / 2, 0.002));
      g.add(leg(fm, [s * xs, h, -d / 2 + topD - tb / 2], [s * xs, 0, d / 2 - tb / 2], tb / 2, tb / 2, { square: true }));
      g.add(bev(fm, tb * 0.9, tb, topD - tb, s * xs, h - tb, -d / 2 + topD / 2, 0.002));
    }
    g.add(bev(fm, w - 2 * tb + 0.002, tb, tb * 0.9, 0, h - tb, -d / 2 + tb / 2, 0.002));
    const n = clamp(Math.round(h / 0.37), 2, 8), yb = clamp(0.08 * h, 0.05, 0.16), yt = h - clamp(0.17 * h, 0.1, 0.32);
    const sbt = clamp(0.01 * h, 0.012, 0.02), lipH = clamp(0.03 * h, 0.025, 0.06);
    for (let i = 0; i < n; i++) {
      const y = lerp(yb, yt, i / (n - 1)), dep = zFront(y) + d / 2 - 0.004;
      g.add(tag(bev(sm, w - 2 * tb - 0.004, sbt, dep, 0, y, -d / 2 + 0.002 + dep / 2, 0.003), 'shelf'));
      for (const s of [-1, 1]) g.add(bev(fm, tb * 0.7, 0.012, dep - tb, s * xs, y - 0.012, -d / 2 + tb / 2 + (dep - tb) / 2 + 0.002, 0.0015));
      g.add(bev(fm, w - 2 * tb + 0.002, 0.007, 0.007, 0, y + sbt + lipH, -d / 2 + tb / 2, 0.0015)); // gallery rail keeps pots off the wall
    }
    return g;
  },
};
register(LADDER);

// ───────────────────────────── toy shelf ─────────────────────────────

/** Soft open-topped bin, centred on the origin. */
function tray(mat, w, h, d, wall = 0.006, r = 0.014) {
  const o = rrectOutline(w, d, r, 2), ring = (ins, y) => o(ins).map(([x, z]) => [x, y, z]);
  return new THREE.Mesh(ringsGeometry([ring(0, -h / 2), ring(0, h / 2), ring(wall, h / 2), ring(wall, -h / 2 + wall)]), mat);
}

/** TROFAST-style plastic box: slightly tapered tub with an outward rim flange that rides in the frame's grooves. Bottom-centred. */
function tub(mat, w, h, d) {
  const t = 0.004, fl = 0.007, taper = Math.min(0.012, 0.06 * h), r = 0.02;
  const o = rrectOutline(w - 2 * fl, d - 0.004, r, 3), ring = (ins, y) => o(ins).map(([x, z]) => [x, y, z]);
  return new THREE.Mesh(ringsGeometry([ring(taper, 0), ring(0, h - 0.012), ring(-fl, h - 0.01), ring(-fl, h), ring(t, h), ring(t + taper, t)]), mat);
}
/**
 * IKEA TROFAST-style frame: light pine side panels with box grooves, flat tops, open back, a low front rail at the floor.
 * opts.cols = [{ top: fraction of h, n: box count, kind: 's' | 'm' | 'l', color }, ...] left to right; columns share the
 * size equally and a panel between two columns rises to the taller one. Default: one column of six shallow white boxes.
 */
function trofast(g, size, opts, c, pine) {
  const { w, d, h } = size, st = clamp(0.035 * d, 0.012, 0.018), cols = Array.isArray(opts.cols) && opts.cols.length ? opts.cols : [{ top: 1, n: 6, kind: 's', color: '#eeeeea' }];
  const nc = cols.length, cw = w / nc, tops = cols.map(k => clamp(Number(k.top) || 1, 0.15, 1) * h);
  tops[tops.indexOf(Math.max(...tops))] = h;                                                       // the tallest column sets the height
  const rail = clamp(0.04 * h, 0.02, 0.035), groove = wood(shade(c.frame, 0.55)), boxes = [];
  // opts.open = 'left' | 'right': that end has no side panel of its own, because it butts against the next frame's panel
  // (one physical frame split over two ids, e.g. hw-073 + hw-074). Columns then share the width left after the panels.
  const open = opts.open === 'left' || opts.open === 'right' ? opts.open : null, has = k => !(open === 'left' && k === 0) && !(open === 'right' && k === nc);
  const px = [], cx = [];                                                                          // panel centres, column [xa, xb]
  if (open) {
    const iwq = (w - nc * st) / nc; let x = -w / 2;
    for (let k = 0; k <= nc; k++) { if (has(k)) { px[k] = x + st / 2; x += st; } if (k < nc) { cx[k] = [x, x + iwq]; x += iwq; } }
  } else {
    for (let k = 0; k <= nc; k++) px[k] = k === 0 ? -w / 2 + st / 2 : k === nc ? w / 2 - st / 2 : -w / 2 + k * cw;
    for (let k = 0; k < nc; k++) cx[k] = [-w / 2 + k * cw + (k === 0 ? st : st / 2), -w / 2 + (k + 1) * cw - (k === nc - 1 ? st : st / 2)];
  }
  for (let k = 0; k <= nc; k++) {                                                                  // side panels
    if (!has(k)) continue;
    const ph = Math.max(tops[k - 1] || 0, tops[k] || 0);
    g.add(vg(bev(pine, st, ph, d, px[k], 0, 0, 0.002)));
  }
  cols.forEach((col, k) => {
    const [xa, xb] = cx[k], iw = xb - xa, xm = (xa + xb) / 2;
    g.add(tag(bev(pine, iw + 0.002, st, d, xm, tops[k] - st, 0, 0.002), 'top'));
    g.add(bev(pine, iw + 0.002, rail, st, xm, 0, d / 2 - st / 2 - 0.006, 0.002));                  // floor rail at the front
    g.add(bev(pine, iw + 0.002, rail, st, xm, 0, -d / 2 + st / 2, 0.002));
    g.add(bev(pine, iw + 0.002, 0.012, d - 2 * st, xm, 0.004, 0, 0.002));                           // bottom
    const n = clamp(Math.round(Number(col.n) || 1), 1, 12), y0 = rail + 0.004, y1 = tops[k] - st, slot = (y1 - y0) / n;
    const kind = col.kind === 'm' || col.kind === 'l' ? col.kind : 's', bh = Math.min({ s: 0.1, m: 0.23, l: 0.36 }[kind], slot * 0.9);   // real box heights
    const mat = M(typeof col.color === 'string' ? col.color : [c.bin1, c.bin2, c.bin3][k % 3], { rough: 0.38, clearcoat: 0.2, clearcoatRough: 0.4 });
    for (let i = 0; i < n; i++) {
      const yb = y1 - (i + 1) * slot + (slot - bh) * 0.8;                                      // boxes hang from their rims near the slot top
      const m = tag(tub(mat, iw - 0.006, bh, d - 0.02), 'bin');
      m.position.set(xm, yb, 0.004);
      boxes.push(m);
      for (const s of [-1, 1]) g.add(box(groove, 0.002, 0.008, d - 0.03, xm + s * (iw / 2 + 0.0005), yb + bh - 0.012, 0)); // runner groove
    }
  });
  for (const m of boxes) g.add(m);
  return g;
}

const TOY = {
  type: 'toy-shelf', label: 'Toy bin shelf', category: 'Storage', mount: 'floor',
  size: { w: 0.86, d: 0.32, h: 0.62 },
  colors: { frame: '#d9b47c', bin1: '#3f8f8c', bin2: '#9aa0a6', bin3: '#e07b39' },
  styles: ['raked', 'trofast'],
  build(size, opts) {
    const g = new THREE.Group(), c = palette(TOY, opts), { w, d, h } = size, pine = wood(c.frame);
    if (styleOf(TOY, opts) === 'trofast') return trofast(g, size, opts, c, pine);
    // Default: pine cheeks with a raked front, dowel rails, tiers of tilted fabric bins.
    const st = clamp(0.02 * w, 0.01, 0.018), fh = clamp(0.3 * h, 0.06, 0.24), td = clamp(0.36 * d, 0.05, 0.16);
    const cheek = [[-d / 2, 0], [d / 2, 0], [d / 2, fh], [-d / 2 + td, h], [-d / 2, h]];
    for (const s of [-1, 1]) { const xa = s > 0 ? w / 2 - st : -w / 2; g.add(vg(profileX(pine, cheek, xa, xa + st, 0.002))); }
    const iw = w - 2 * st;
    g.add(bev(pine, iw + 0.002, st, td, 0, h - st, -d / 2 + td / 2, 0.003));                      // top shelf
    g.add(bev(pine, iw + 0.002, clamp(0.09 * h, 0.025, 0.06), 0.012, 0, clamp(0.03 * h, 0.01, 0.03), -d / 2 + 0.007, 0.002));
    const nt = clamp(Math.round(h / 0.2), 1, 5), al = 0.42, ca = Math.cos(al), sa = Math.sin(al), rr = clamp(0.012 * h, 0.005, 0.009);
    const A = [d / 2 - 0.09 * d, fh - 0.07 * fh], B = [-d / 2 + td + 0.05 * d, h - st - 0.08 * h];  // (z, y) of each tier's front rim
    const dz = (B[0] - A[0]) / nt, dy = (B[1] - A[1]) / nt;
    const bh = clamp(Math.min(0.9 * (dz * sa + dy * ca), (A[1] - 2 * rr - 0.01) / ca), 0.02, 0.14);
    const cols = clamp(Math.round(iw / 0.27), 1, 8), gapX = clamp(0.01 * w, 0.004, 0.01), bw = (iw - (cols + 1) * gapX) / cols;
    const tints = [c.bin1, c.bin2, c.bin3];
    for (let i = 0; i < nt; i++) {
      const fz = A[0] + dz * i, fy = A[1] + dy * i;
      const bd = clamp((fz + d / 2 - 0.012 - bh * sa) / ca, 0.03, 0.3);
      const at = (u, v) => [fz - ca * u + sa * v, fy + sa * u + ca * v];                          // u back along the bin, v out of its rim
      for (const k of [0.18, 0.82]) { const [z, y] = at(k * bd, -(bh + rr)); g.add(rod(pine, rr, [-iw / 2 - 0.001, y, z], [iw / 2 + 0.001, y, z], 8)); }
      const [cz, cy] = at(bd / 2, -bh / 2), fm = fabric(tints[i % 3]);
      for (let j = 0; j < cols; j++) {
        const m = tag(tray(fm, bw, bh, bd, clamp(0.05 * bh, 0.003, 0.006), clamp(0.12 * bh, 0.005, 0.014)), 'bin');
        m.position.set(-iw / 2 + gapX + bw / 2 + j * (bw + gapX), cy, cz);
        m.rotation.x = al;
        g.add(m);
      }
    }
    return g;
  },
};
register(TOY);

// ───────────────────────────── picture ledge ─────────────────────────────

const ART = [['#c8805e', '#ecd9c0'], ['#73899a', '#d7dfe3'], ['#d6ae62', '#f1e6c8'], ['#6c8468', '#dfe6d2'], ['#b59ac0', '#ebe2ee'], ['#3f5876', '#e3c9a4']];
const FRAME_H = [1, 0.7, 0.86, 0.6, 0.92, 0.66, 0.8], FRAME_ASPECT = [0.76, 1.32, 0.8, 1.25, 0.72, 1, 1.4];

/** Painted prints for the owners' frames, drawn once per kind (flat colour blocks under node). */
const ARTS = {
  blot: { base: '#f3efe8', draw(g, W, H) {                 // pink-red watercolour blot, two soft lobes
    for (const [x, y, r, a] of [[0.42, 0.46, 0.2, 0.55], [0.58, 0.46, 0.2, 0.55], [0.5, 0.6, 0.16, 0.6], [0.5, 0.4, 0.1, 0.5]]) {
      const gr = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * W); gr.addColorStop(0, `rgba(178,52,56,${a + 0.3})`); gr.addColorStop(0.7, `rgba(205,95,92,${a})`); gr.addColorStop(1, 'rgba(230,170,160,0)');
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    g.fillStyle = 'rgba(120,40,40,0.5)'; g.fillRect(W * 0.49, H * 0.52, W * 0.02, H * 0.2);
  } },
  horizon: { base: '#e9e6e0', draw(g, W, H) {              // dark blue-grey hills strip under a pale sky
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#d9d6d0'); gr.addColorStop(0.5, '#c8c3bd'); gr.addColorStop(1, '#b9b2aa'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = '#4a5160'; g.beginPath(); g.moveTo(0, H * 0.62); for (let i = 0; i <= 16; i++) g.lineTo(W * i / 16, H * (0.5 + 0.08 * Math.sin(i * 1.7) + 0.04 * Math.sin(i * 4.1))); g.lineTo(W, H); g.lineTo(0, H); g.fill();
    g.fillStyle = '#2f3542'; g.fillRect(0, H * 0.78, W, H * 0.22);
  } },
  coast: { base: '#5f8fc4', draw(g, W, H) {                 // bright coastal painting: sky, sea, yellow headland, red flowers
    g.fillStyle = '#cfe0ea'; g.fillRect(0, 0, W, H * 0.25); g.fillStyle = '#e8c85a'; g.fillRect(0, H * 0.22, W, H * 0.1);
    g.fillStyle = '#3f7fc0'; g.fillRect(0, H * 0.3, W, H * 0.35); g.fillStyle = '#6fb0d8'; g.fillRect(0, H * 0.42, W, H * 0.08);
    g.fillStyle = '#e9c34a'; g.beginPath(); g.moveTo(0, H * 0.55); g.quadraticCurveTo(W * 0.5, H * 0.5, W, H * 0.7); g.lineTo(W, H); g.lineTo(0, H); g.fill();
    const r = rnd(7); for (let i = 0; i < 40; i++) { g.fillStyle = ['#d23b2f', '#e8603a', '#3d8a4a', '#f0e6c8'][Math.floor(r() * 4)]; g.beginPath(); g.arc(r() * W * 0.7, H * (0.72 + r() * 0.28), 3 + r() * 6, 0, 7); g.fill(); }
  } },
  desert: { base: '#ece2cf', draw(g, W, H) {                // ochre / orange desert strip
    g.fillStyle = '#eadfca'; g.fillRect(0, 0, W, H); g.fillStyle = '#d49a4a'; g.fillRect(0, H * 0.45, W, H * 0.3);
    g.fillStyle = '#b8742e'; g.fillRect(0, H * 0.62, W, H * 0.13); g.fillStyle = '#e6c07a'; g.fillRect(0, H * 0.4, W, H * 0.06);
  } },
};
const artMat = kind => { const a = ARTS[kind] || ARTS.horizon, t = canvasTex('art:' + kind, 128, 128, (g, W, H) => { g.fillStyle = a.base; g.fillRect(0, 0, W, H); a.draw(g, W, H); }, { clamp: true }); return t ? M('#ffffff', { rough: 0.85, map: t }) : M(a.base, { rough: 0.85 }); };

/**
 * Owners' IKEA MOSSLANDA ledge: a white shelf with a front lip and a back plate, carrying exactly the frames listed.
 * opts.frames = [{ at: centre as a fraction of w, w, h: frame size (any unit; the tallest, or opts.tallest, reaches the top of the box),
 *   frame: hex, finish: 'wood' | 'paint', fw: moulding width (same unit), mat: mat border (same unit), art: kind }, ...]
 */
function ledgeWithFrames(size, opts, c) {
  const g = new THREE.Group(), { w, d, h } = size, lm = lacquer(c.ledge, 0.6);
  const plate = clamp(0.15 * h, 0.03, 0.065), bt = clamp(0.14 * plate, 0.006, 0.012), lip = clamp(0.012 * w, 0.008, 0.016), y0 = plate - bt;
  g.add(bev(lm, w, plate, 0.012, 0, 0, -d / 2 + 0.006, 0.002));                                    // back plate against the wall
  g.add(bev(lm, w, bt, d, 0, y0, 0, 0.002));                                                         // shelf
  g.add(bev(lm, w, bt + lip, 0.012, 0, y0 - 0.002, d / 2 - 0.006, 0.0025));                         // front lip
  const T = clamp(0.16 * d, 0.012, 0.022), zw = -d / 2 + 0.012, zB = d / 2 - 0.012 - T - 0.002, yTop = y0 + bt;
  const list = opts.frames.slice(0, 8), maxH = Math.max(Number(opts.tallest) || 0, ...list.map(f => Number(f.h) || 1));   // opts.tallest: a smaller set keeps its scale
  let Hmax = h - yTop;                                                                               // tallest frame: top-front corner lands on h
  for (let k = 0; k < 6; k++) { const sn = clamp((zB - zw) / Hmax, 0, 0.9), co = Math.sqrt(1 - sn * sn); Hmax = (h - yTop - T * sn) / co; }
  const k = Hmax / maxH, matBoard = M('#f6f5f1', { rough: 0.92 });
  list.forEach((f, i) => {
    const Hf = (Number(f.h) || maxH) * k, Wf = Math.min((Number(f.w) || 1) * k, w * 0.9), mw = clamp((Number(f.fw) || 0.7) * k, 0.006, 0.04);
    const mb = clamp((f.mat !== undefined ? Number(f.mat) || 0 : 2) * k, 0, Math.min(Wf, Hf) * 0.4), al = Math.asin(clamp((zB - zw) / Hf, 0, 0.9));
    const fr = new THREE.Group(), outer = new THREE.Shape(), hole = new THREE.Path();
    outer.moveTo(-Wf / 2, 0); outer.lineTo(Wf / 2, 0); outer.lineTo(Wf / 2, Hf); outer.lineTo(-Wf / 2, Hf); outer.closePath();
    hole.moveTo(-Wf / 2 + mw, mw); hole.lineTo(-Wf / 2 + mw, Hf - mw); hole.lineTo(Wf / 2 - mw, Hf - mw); hole.lineTo(Wf / 2 - mw, mw); hole.closePath();
    outer.holes.push(hole);
    const b = Math.min(0.002, mw / 4), fg = new THREE.ExtrudeGeometry(outer, { depth: T - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 });
    fg.translate(0, 0, b);
    const tone = typeof f.frame === 'string' ? f.frame : c.frame;
    fr.add(tag(new THREE.Mesh(fg, f.finish === 'wood' ? wood(tone, { rough: 0.45 }) : lacquer(tone, 0.4)), 'frame'));
    fr.add(box(matBoard, Wf - 2 * mw + 0.001, Hf - 2 * mw + 0.001, 0.003, 0, mw - 0.0005, T * 0.45));
    const aw = Wf - 2 * mw - 2 * mb, ah = Hf - 2 * mw - 2 * mb;
    if (aw > 0.01 && ah > 0.01) fr.add(box(artMat(f.art), aw, ah, 0.001, 0, mw + mb, T * 0.45 + 0.0022));
    fr.add(box(M('#ffffff', { rough: 0.05, opacity: 0.12 }), Wf - 2 * mw, Hf - 2 * mw, 0.002, 0, mw, T * 0.82));   // glazing glint
    fr.position.set(-w / 2 + clamp(Number(f.at) || (i + 0.5) / list.length, 0, 1) * w, yTop, zB);
    fr.rotation.x = -al;
    g.add(fr);
  });
  return g;
}

const LEDGE = {
  type: 'picture-ledge', label: 'Picture ledge', category: 'Storage', mount: 'wall',
  size: { w: 1.15, d: 0.1, h: 0.36 },
  colors: { ledge: '#f4f2ee', frame: '#1e1e1e' },
  build(size, opts) {
    if (Array.isArray(opts.frames)) return ledgeWithFrames(size, opts, palette(LEDGE, opts));
    // Default: thin channel shelf with a few small frames leaning back against the wall.
    const g = new THREE.Group(), c = palette(LEDGE, opts), { w, d, h } = size, lm = lacquer(c.ledge, 0.5);
    const bt = clamp(0.1 * d, 0.006, 0.014), lip = clamp(0.06 * h, 0.01, 0.03), backH = clamp(0.1 * h, 0.015, 0.05);
    g.add(bev(lm, w, bt, d, 0, 0, 0, 0.002));
    g.add(bev(lm, w, lip + 0.001, bt, 0, bt - 0.001, d / 2 - bt / 2, 0.002));
    g.add(bev(lm, w, backH + 0.001, bt, 0, bt - 0.001, -d / 2 + bt / 2, 0.002));
    const n = clamp(Math.round(w / 0.3), 1, 8), margin = clamp(0.03 * w, 0.01, 0.05), slot = (w - 2 * margin) / n;
    const T = clamp(0.2 * d, 0.008, 0.02), y0 = bt, zw = -d / 2 + 0.0006, zB = d / 2 - bt - 0.003 - T;
    let Hmax = h - y0;                                                                             // tallest frame: its top-front corner lands exactly on h
    for (let k = 0; k < 6; k++) { const s = clamp((zB - zw) / Hmax, 0, 0.9), co = Math.sqrt(1 - s * s); Hmax = (h - y0 - T * s) / co; }
    const frameTones = [c.frame, '#b98d5e', '#f1eee8', c.frame, '#8a5a3a', '#f1eee8'], white = M('#f6f4ef', { rough: 0.9 });
    for (let i = 0; i < n; i++) {
      const Hf = Hmax * FRAME_H[i % FRAME_H.length], Wf = Math.min(Hf * FRAME_ASPECT[i % FRAME_ASPECT.length], slot - Math.min(0.03, slot * 0.15));
      const mw = clamp(0.07 * Math.min(Wf, Hf), 0.004, 0.02), al = Math.asin(clamp((zB - zw) / Hf, 0, 0.9));
      const f = new THREE.Group();
      const outer = new THREE.Shape();
      outer.moveTo(-Wf / 2, 0); outer.lineTo(Wf / 2, 0); outer.lineTo(Wf / 2, Hf); outer.lineTo(-Wf / 2, Hf); outer.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-Wf / 2 + mw, mw); hole.lineTo(-Wf / 2 + mw, Hf - mw); hole.lineTo(Wf / 2 - mw, Hf - mw); hole.lineTo(Wf / 2 - mw, mw); hole.closePath();
      outer.holes.push(hole);
      const b = Math.min(0.0015, mw / 4);
      const fg = new THREE.ExtrudeGeometry(outer, { depth: T - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 });
      fg.translate(0, 0, b);
      const tone = frameTones[i % frameTones.length];
      f.add(tag(new THREE.Mesh(fg, tone === c.frame || tone === '#f1eee8' ? lacquer(tone, 0.5) : wood(tone)), 'frame'));
      f.add(box(white, Wf - 2 * mw + 0.001, Hf - 2 * mw + 0.001, 0.003, 0, mw, T * 0.55));       // mat board
      const mm = 0.17 * Math.min(Wf, Hf), aw = Wf - 2 * mw - 2 * mm, ah = Hf - 2 * mw - 2 * mm, [ink, paper] = ART[i % ART.length];
      f.add(box(M(paper, { rough: 0.85 }), aw, ah, 0.001, 0, mw + mm, T * 0.55 + 0.002));
      f.add(box(M(ink, { rough: 0.85 }), aw, ah * (0.34 + 0.12 * (i % 3)), 0.001, 0, mw + mm, T * 0.55 + 0.0028));
      f.position.set(-w / 2 + margin + slot * (i + 0.5), y0, zB);
      f.rotation.x = -al;
      g.add(f);
    }
    return g;
  },
};
register(LEDGE);

// ═════════════ owners' small storage, moved here from extras.js (same type names and colour keys) ═════════════

/** (z, y) outline with optional (z, y) holes, extruded along X from x0 to x1 with a hairline bevel (side panels). */
function sidePanel(mat, pts, holes, x0, x1, b = 0.0015) {
  const T = x1 - x0, bb = Math.min(b, T / 2 - 1e-4), s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  for (const hp of holes) s.holes.push(new THREE.Path(hp.map(p => new THREE.Vector2(p[0], p[1]))));
  const geo = new THREE.ExtrudeGeometry(s, { depth: T - 2 * bb, bevelEnabled: true, bevelThickness: bb, bevelSize: bb, bevelOffset: -bb, bevelSegments: 1, curveSegments: 5 });
  geo.rotateY(-Math.PI / 2);
  geo.translate(x1 - bb, 0, 0);
  const p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getY(i) / 0.6, (p.getZ(i) + p.getX(i)) / 0.6);   // grain runs up the panel
  return new THREE.Mesh(geo, mat);
}
/** Rounded slot (stadium) outline centred on (z, y), long along z: [[z, y], ...] wound for a hole. */
function slot(z, y, len, hgt, k = 6) {
  const r = hgt / 2, a = len / 2 - r, out = [];
  for (let i = 0; i <= k; i++) { const t = -Math.PI / 2 + i / k * Math.PI; out.push([z + a + r * Math.cos(t), y + r * Math.sin(t)]); }
  for (let i = 0; i <= k; i++) { const t = Math.PI / 2 + i / k * Math.PI; out.push([z - a + r * Math.cos(t), y + r * Math.sin(t)]); }
  return out;
}

// ───────────────────────────── etagere ─────────────────────────────

const ETAGERE = {
  type: 'etagere', label: 'Plant shelf (étagère)', category: 'Storage', mount: 'floor',
  size: { w: 0.48, d: 0.33, h: 1.73 },
  colors: { frame: '#b8925e', shelf: '#f0efec' },
  build(size, opts) {
    // Owners' stagger shelf: slim brass-tone posts at the corners and down the middle, white shelves alternating
    // between the left and right bays, a full-width shelf at the top and near the floor.
    const g = new THREE.Group(), c = palette(ETAGERE, opts), { w, d, h } = size;
    const pm = M(c.frame, { rough: 0.32, metal: 0.75 }), sm = lacquer(c.shelf, 0.45);
    const pp = clamp(0.04 * w, 0.014, 0.024), st = clamp(0.011 * h, 0.014, 0.02), yb = clamp(0.06 * h, 0.04, 0.12);
    for (const x of [-w / 2 + pp / 2, 0, w / 2 - pp / 2]) for (const z of [d / 2 - pp / 2, -d / 2 + pp / 2]) g.add(bev(pm, pp, h, pp, x, 0, z, 0.002));
    const shelf = (x, sw, y) => g.add(tag(bev(sm, sw, st, d, x, y, 0, 0.003), 'shelf'));
    shelf(0, w, yb); shelf(0, w, h - st);
    const n = Math.max(1, Math.round((h - 0.3) / 0.75)), span = h - st - yb, bw = w / 2 + pp / 2, bx = w / 4 - pp / 4;
    for (let k = 1; k <= n; k++) shelf(-bx, bw, yb + span * k / (n + 1));
    for (let k = 0; k < n; k++) shelf(bx, bw, yb + span * (k + 0.5) / (n + 1));
    for (const x of [-w / 2 + pp / 2, 0, w / 2 - pp / 2]) for (const z of [d / 2 - pp / 2, -d / 2 + pp / 2]) g.add(box(M('#2a2a2a', { rough: 0.8 }), pp * 0.9, 0.004, pp * 0.9, x, 0, z));  // glides
    return g;
  },
};
register(ETAGERE);

// ───────────────────────────── book tower ─────────────────────────────

const BOOK_TONES = ['#b6483b', '#2f6f73', '#d9c9a3', '#39465e', '#c98b3a', '#efeae0', '#6d8f4e', '#e0b0a0', '#244a6b'];
const BOOK_TOWER = {
  type: 'book-tower', label: 'Book tower', category: 'Storage', mount: 'floor',
  size: { w: 0.41, d: 0.41, h: 0.94 },
  colors: { body: '#f0efeb' },
  build(size, opts) {
    // Owners' rotating kids' bookcase: square white tiers, each split by a cross into four cubbies that open on all four
    // faces, books in every cubby, the whole stack on a round turntable base.
    const g = new THREE.Group(), c = palette(BOOK_TOWER, opts), { w, d, h } = size, bm = lacquer(c.body, 0.5), r = rnd(5);
    const baseH = clamp(0.05 * h, 0.025, 0.06), bt = clamp(0.014 * Math.min(w, d), 0.008, 0.014);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.42 * Math.min(w, d), 0.44 * Math.min(w, d), baseH * 0.6, 32), bm);
    disc.position.y = baseH * 0.3; g.add(disc);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.36 * Math.min(w, d), 0.36 * Math.min(w, d), baseH * 0.4, 32), M('#9a9a96', { rough: 0.5, metal: 0.4 }));
    ring.position.y = baseH * 0.6 + baseH * 0.2; g.add(ring);
    const n = clamp(Math.round((h - baseH) / 0.29), 1, 6), th = (h - baseH) / n;
    for (let i = 0; i <= n; i++) g.add(bev(bm, w, bt, d, 0, i === n ? h - bt : baseH + i * th, 0, 0.002));
    for (let i = 0; i < n; i++) {
      const y0 = baseH + i * th + bt, ih = th - bt - (i === n - 1 ? bt : 0);
      g.add(bev(bm, w - 0.002, ih, bt, 0, y0, 0, 0.0015));
      g.add(bev(bm, bt, ih, d - 0.002, 0, y0, 0, 0.0015));
      // books: each quadrant opens to one face (front/right/back/left in turn), a row of spines facing out
      [[1, 1, 'z'], [-1, 1, 'x'], [-1, -1, 'z'], [1, -1, 'x']].forEach(([sx, sz, face]) => {
        const qw = w / 2 - bt / 2 - 0.004, qd = d / 2 - bt / 2 - 0.004, alongX = face === 'z', run = alongX ? qw : qd, deep = (alongX ? qd : qw) * 0.7;
        let t = 0.003;
        while (t < run * (0.55 + 0.35 * r())) {
          const bth = 0.014 + r() * 0.016, bh = ih * (0.6 + r() * 0.3), m = M(BOOK_TONES[Math.floor(r() * BOOK_TONES.length)], { rough: 0.75 });
          const a = (bt / 2 + t + bth / 2), out = (alongX ? qd : qw) + bt / 2 - deep / 2 + 0.002;
          if (alongX) g.add(box(m, bth, bh, deep, sx * a, y0, sz * out)); else g.add(box(m, deep, bh, bth, sx * out, y0, sz * a));
          t += bth + 0.001;
        }
      });
    }
    return g;
  },
};
register(BOOK_TOWER);

// ───────────────────────────── shoe rack ─────────────────────────────

const SHOE = {
  type: 'shoe-rack', label: 'Shoe rack', category: 'Storage', mount: 'floor',
  size: { w: 0.66, d: 0.33, h: 0.53 },
  colors: { wood: '#654a39', top: '#5a5048' },
  build(size, opts) {
    // Owners' entry shoe bench: a thick weathered top to sit on, side panels of three vertical planks, two slatted shelves.
    const g = new THREE.Group(), c = palette(SHOE, opts), { w, d, h } = size;
    const wm = wood(c.wood, { rough: 0.8, clearcoat: 0 }), tm = wood(c.top, { rough: 0.85, clearcoat: 0 }), gap = M(shade(c.wood, 0.35), { rough: 0.9 });
    const tt = clamp(0.065 * h, 0.022, 0.038), sp = clamp(0.03 * w, 0.016, 0.024), ph = h - tt, ov = clamp(0.02 * w, 0.006, 0.016);
    g.add(tag(bev(tm, w, tt, d, 0, ph, 0, 0.004, 2), 'top'));
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - sp / 2 - ov), pw = (d - 2 * ov) / 3;
      for (let k = 0; k < 3; k++) g.add(vg(bev(wm, sp, ph + 0.001, pw - 0.003, x, 0, -d / 2 + ov + pw * (k + 0.5), 0.002)));
      g.add(box(gap, sp * 0.6, ph, d - 2 * ov - 0.006, x, 0, 0));                                           // dark seams between planks
    }
    const iw = w - 2 * sp - 2 * ov, slats = clamp(Math.round(d / 0.09), 2, 6), sd = (d - 0.03) / slats;
    for (const y of [clamp(0.14 * h, 0.04, 0.09), clamp(0.52 * h, 0.2, 0.32)]) {
      for (let k = 0; k < slats; k++) g.add(tag(bev(wm, iw + 0.002, 0.016, sd - 0.008, 0, y, -d / 2 + 0.015 + sd * (k + 0.5), 0.002), 'shelf'));
    }
    g.add(vg(bev(wood(shade(c.wood, 0.7), { rough: 0.85, clearcoat: 0 }), iw + 0.002, ph, 0.01, 0, 0, -d / 2 + ov + 0.006, 0.002)));   // plank back
    return g;
  },
};
register(SHOE);

// ───────────────────────────── utility cart ─────────────────────────────

const CART = {
  type: 'utility-cart', label: '3-tier rolling cart', category: 'Storage', mount: 'floor',
  size: { w: 0.445, d: 0.356, h: 0.787 },
  colors: { body: '#f0efeb', top: '#c8ad8a' },
  options: { board: [true, false] },
  build(size, opts) {
    // Owners' RÅSKOG-style cart: three deep steel tubs hung between two looped tube end frames, on four casters,
    // with a loose wooden board on the top tub (opts.board false leaves it off).
    const g = new THREE.Group(), c = palette(CART, opts), { w, d, h } = size, sm = powder(c.body, 0.42);
    const r = clamp(0.022 * Math.min(w, d), 0.007, 0.011), cH = clamp(0.075 * h, 0.04, 0.065), board = opts.board !== false;
    const bT = board ? clamp(0.024 * h, 0.014, 0.022) : 0, rim = h - bT, td = clamp(0.13 * h, 0.06, 0.11);
    const zf = d / 2 - r, zb = -d / 2 + r, yTop = rim - r;
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - r);
      g.add(tube(sm, roundPath([[x, cH, zf], [x, yTop, zf], [x, yTop, zb], [x, cH, zb]], 0.035, 4, true), r, { radial: 8, closed: true }));
    }
    const tw = w - 4 * r - 0.008, tdp = d - 0.02, y0 = cH + 0.05, pitch = (rim - td - y0) / 2;
    for (let i = 0; i < 3; i++) {
      const m = tag(tub(sm, tw, td, tdp), 'shelf');
      m.position.set(0, y0 + i * pitch, 0);
      g.add(m);
      for (const sx of [-1, 1]) for (const z of [zf - 0.03, zb + 0.03]) g.add(box(M('#c9c9c5', { rough: 0.4, metal: 0.6 }), sx * 0 + 2 * r + 0.006, 0.008, 0.008, sx * (tw / 2 + r + 0.002), y0 + i * pitch + td - 0.024, z));  // hanger bolts
    }
    if (board) g.add(tag(bev(wood(c.top, { rough: 0.7 }), tw + 0.004, bT, tdp, 0, rim, 0, 0.003, 2), 'top'));
    const grey = M('#8c8c8c', { rough: 0.6 }), rw = cH * 0.36;
    for (const sx of [-1, 1]) for (const sz of [1, -1]) {
      const x = sx * (w / 2 - 0.01), z = sz * (d / 2 - rw - 0.012);                                 // casters tucked inside the footprint
      g.add(cyl(grey, 0.009, cH - 2 * rw + 0.004, x, 2 * rw - 0.004, z));                             // swivel stem
      g.add(box(grey, 0.018, 0.012, 0.03, x, 2 * rw - 0.006, z + sz * 0.004));
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(rw, rw, 0.016, 16), M('#5a5a5a', { rough: 0.7 }));
      wheel.rotation.z = Math.PI / 2; wheel.position.set(x, rw, z + sz * 0.008); g.add(wheel);
    }
    return g;
  },
};
register(CART);

// ───────────────────────────── hamper ─────────────────────────────

const HAMPER = {
  type: 'hamper', label: 'Pop-up hamper', category: 'Storage', mount: 'floor',
  size: { w: 0.36, d: 0.36, h: 0.53 },
  colors: { body: '#15161a' },
  build(size, opts) {
    // Owners' pop-up laundry hamper: a floppy square mesh tube on a sprung wire ring. Only the corners hold any shape:
    // the walls slump between them, bulge out low down where the laundry sits, pinch in at the waist, and the whole bag
    // leans and twists a little. Fine translucent mesh with a dark pile of clothes showing through; fabric binding on
    // every edge and a strap loop handle on each side at the top.
    const g = new THREE.Group(), c = palette(HAMPER, opts), { w, d, h } = size;
    const net = canvasTex('mesh2', 256, 256, (x, W, H) => {
      // alpha map: bright threads, dim (half see-through) holes. UV 'y' runs ~1.6/m up and ~3/m round: ~4 mm cells
      x.fillStyle = '#7a7a7a'; x.fillRect(0, 0, W, H); x.strokeStyle = '#ffffff'; x.lineWidth = 1.6;
      for (let i = 0; i < 96; i++) { const p = (i + 0.5) * W / 96; x.beginPath(); x.moveTo(p, 0); x.lineTo(p, H); x.stroke(); }
      for (let i = 0; i < 64; i++) { const p = (i + 0.5) * H / 64; x.beginPath(); x.moveTo(0, p); x.lineTo(W, p); x.stroke(); }
    }, { repeat: [1, 1], data: true });
    const mesh = new THREE.MeshStandardMaterial({ color: new THREE.Color(c.body), roughness: 0.95, side: THREE.DoubleSide, transparent: true, opacity: net ? 1 : 0.85, alphaMap: net || null, depthWrite: false });
    const bind = fabric(shade(c.body, 0.7), { rough: 1, sheen: 0.15 }), hl = clamp(0.06 * h, 0.02, 0.04), hb = h - hl, br = clamp(0.016 * w, 0.004, 0.008);
    const N = 40, T = [0, 0.06, 0.16, 0.3, 0.45, 0.6, 0.74, 0.86, 0.95, 1], dip = clamp(0.08 * hb, 0.02, 0.045);
    const ringAt = t => {
      // plan shape: squarish at the floor, rounder at the top; sides sag in (negative = bulge out) by height
      const pw = lerp(7, 3.2, t), sag = -0.07 * Math.exp(-Math.pow((t - 0.12) / 0.14, 2)) + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.15)) - 0.02 * t;
      const sc = 1 - 0.05 * Math.sin(Math.PI * t) - 0.04 * t, lean = 0.05 * t * t, twist = 0.07 * t * t, out = [];
      for (let i = 0; i < N; i++) {
        const a = i / N * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a), m = Math.pow(Math.pow(Math.abs(cs), pw) + Math.pow(Math.abs(sn), pw), 1 / pw);
        const mid = Math.abs(Math.cos(2 * a));                                                         // 0 at the corners, 1 mid-side
        const wob = 1 + 0.018 * Math.sin(a * 3 + t * 7.3) * Math.sin(Math.PI * t) + 0.012 * Math.sin(a * 7 - t * 11);
        const k = sc * (1 - sag * mid) * wob / m;
        // the rim slumps between the corner peaks, and one side (+x) has flopped lower than the other
        const y = t * hb - (t > 0.8 ? Math.pow((t - 0.8) / 0.2, 2) : 0) * (dip * mid + 0.35 * dip * (1 + cs) * 0.5 + 0.15 * dip * (1 - sn));
        const px = cs * k, pz = sn * k, ct = Math.cos(twist), st = Math.sin(twist);
        out.push([px * ct - pz * st + lean, y, px * st + pz * ct]);
      }
      return out;
    };
    const rings = T.map(ringAt);
    // fit the slumped bag exactly into the footprint
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const rg of rings) for (const [x, , z] of rg) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (const rg of rings) for (const p of rg) { p[0] = -w / 2 + br + (p[0] - x0) / (x1 - x0) * (w - 2 * br); p[2] = -d / 2 + br + (p[2] - z0) / (z1 - z0) * (d - 2 * br); }
    g.add(new THREE.Mesh(ringsGeometry(rings, { capBottom: true, capTop: false, uv: 'y' }), mesh));
    // the laundry inside: a lumpy dark pile filling the lower half
    const pile = new THREE.IcosahedronGeometry(1, 3), pp = pile.attributes.position, rr = rnd(57), ph = hb * 0.55;
    for (let i = 0; i < pp.count; i++) { const x = pp.getX(i), y = pp.getY(i), z = pp.getZ(i), n = 1 + 0.12 * Math.sin(x * 5.1 + z * 3.7) + 0.1 * Math.sin(y * 6.3 - x * 2.9); pp.setXYZ(i, x * n, y * n, z * n); }
    pile.computeVertexNormals();
    const pm = new THREE.Mesh(pile, fabric(shade(c.body, 2.4), { rough: 1 }));
    pile.computeBoundingBox(); pm.scale.set((w - 2 * br) * 0.36, ph / 2, (d - 2 * br) * 0.36); pm.position.set(0.01 * w, 0.006 - pile.boundingBox.min.y * ph / 2, 0); g.add(pm);
    g.add(tube(bind, rings[rings.length - 1].map(p => new THREE.Vector3(...p)), br, { radial: 6, closed: true }));
    g.add(tube(bind, rings[0].map(p => new THREE.Vector3(p[0], br, p[2])), br, { radial: 6, closed: true }));
    for (let q = 0; q < 4; q++) { const i = q * N / 4 + N / 8, pts = rings.map(rg => new THREE.Vector3(...rg[i])); pts[0].y = br; g.add(tube(bind, pts, br * 0.9, { radial: 6 })); }
    // handles: a strap loop rising from the rim at the middle of each x side
    const top = rings[rings.length - 1];
    for (const i0 of [0, N / 2]) {
      const p = top[i0], sx = Math.sign(p[0]), x = p[0] - sx * br, hw = clamp(0.16 * d, 0.03, 0.07), yb = p[1] - 0.01, lean = -sx * 0.01;
      g.add(tube(bind, roundPath([[x, yb, p[2] - hw], [x + lean, h - br, p[2] - hw * 0.6], [x + lean, h - br, p[2] + hw * 0.6], [x, yb, p[2] + hw]], hw * 0.6, 4), br, { radial: 6 }));
    }
    return g;
  },
};
register(HAMPER);

// ───────────────────────────── toy basket ─────────────────────────────

const BASKET = {
  type: 'toy-basket', label: 'Toy basket', category: 'Storage', mount: 'floor',
  size: { w: 0.46, d: 0.46, h: 0.33 },
  colors: { body: '#b9a27c', pattern: '#222222' },
  build(size, opts) {
    // Owners' seagrass belly basket: tight coil weave, a black zigzag band dyed into it, a rolled rim.
    const g = new THREE.Group(), c = palette(BASKET, opts), { w, d, h } = size, R = w / 2, rr = clamp(0.03 * R, 0.006, 0.012);
    const wall = 0.008, top = h - rr;
    const out = [[0, 0], [0.78 * R, 0], [0.86 * R, 0.08 * h], [0.95 * R, 0.32 * h], [0.985 * R, 0.55 * h], [R - rr, top]];
    const prof = [...out, [R - rr - wall, top], [0.975 * R - wall, 0.55 * h], [0.94 * R - wall, 0.32 * h], [0.84 * R - wall, 0.09 * h], [0.76 * R - wall, wall], [0, wall]];
    const L = [0]; for (let i = 1; i < prof.length; i++) L.push(L[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    const seg = 48, geo = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), seg), uv = geo.attributes.uv;
    for (let i = 0; i <= seg; i++) for (let j = 0; j < prof.length; j++) uv.setXY(i * prof.length + j, i / seg, L[j] / L[L.length - 1]);
    const vRim = L[out.length - 1] / L[L.length - 1], vOut0 = L[1] / L[L.length - 1];
    const map = canvasTex('basket' + c.body + c.pattern, 512, 512, (x, W, H) => {
      x.fillStyle = c.body; x.fillRect(0, 0, W, H);
      const rows = 90, cols = 96, rh = H / rows, cw = W / cols;
      for (let rI = 0; rI < rows; rI++) {
        const v = 1 - (rI + 0.5) / rows, onWall = v > vOut0 + 0.02 && v < vRim - 0.04, band = onWall && v > vOut0 + (vRim - vOut0) * 0.12 && v < vOut0 + (vRim - vOut0) * 0.9;
        for (let cI = 0; cI < cols; cI++) {
          const zig = (cI + Math.abs((rI % 16) - 8)) % 8 < 4;                                  // dense black zigzag stripes
          x.fillStyle = band && zig ? c.pattern : (cI + rI) % 2 ? shade(c.body, 0.9) : shade(c.body, 1.06);
          x.fillRect(cI * cw, rI * rh, cw - 0.6, rh - 0.6);                                         // one wrapped stitch
        }
        x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(0, rI * rh + rh - 1, W, 1);                       // groove between coils
      }
    }, { repeat: [1, 1] });
    const mat = map ? M('#ffffff', { rough: 0.95, map, bumpMap: map, bump: 1.5, side: THREE.DoubleSide }) : M(c.body, { rough: 0.95, side: THREE.DoubleSide });
    const body = new THREE.Mesh(geo, mat); body.scale.z = d / w; g.add(body);
    const rim = hoop(wicker(shade(c.body, 0.92)), R - rr - wall / 2, (R - rr - wall / 2) * d / w, top, rr + wall / 2, 64, 8);
    g.add(rim);
    return g;
  },
};
register(BASKET);

// ───────────────────────────── learning tower ─────────────────────────────

const TOWER = {
  type: 'learning-tower', label: 'Toddler learning tower', category: 'Kids', mount: 'floor',
  size: { w: 0.46, d: 0.51, h: 0.89 },
  colors: { wood: '#c9a77c' },
  build(size, opts) {
    // Owners' kitchen helper: two A-frame birch side panels splayed wider at the floor, each with a hand-hold slot and
    // a big window around the standing cage; a standing platform, a lower step, and round safety rungs front and back.
    const g = new THREE.Group(), c = palette(TOWER, opts), { w, d, h } = size, wm = wood(c.wood, { rough: 0.6, clearcoat: 0.05 });
    const t = clamp(0.04 * w, 0.014, 0.02), dt = 0.6 * d, platY = clamp(0.42 * h, 0.2, 0.45), stepY = clamp(0.17 * h, 0.08, 0.2);
    const zAt = (y, s) => s * lerp(d / 2, dt / 2, y / h);                                            // splayed front / back edge
    const outline = [[-d / 2, 0], [d / 2, 0], [dt / 2, h], [-dt / 2, h]];
    const win = (y0, y1, m) => { const p = [[zAt(y0, -1) + m, y0], [zAt(y0, 1) - m, y0], [zAt(y1, 1) - m, y1], [zAt(y1, -1) + m, y1]]; return roundPath(p.map(([z, y]) => [z, y, 0]), 0.03, 3, true).map(v => [v.x, v.y]).reverse(); };
    const holes = [win(platY + 0.05, h - 0.06, 0.05), slot(0, (stepY + platY) / 2 + 0.01, 0.12 * d + 0.05, 0.035)];
    for (const sx of [-1, 1]) { const x0 = sx > 0 ? w / 2 - t : -w / 2; g.add(sidePanel(wm, outline, holes, x0, x0 + t)); }
    const iw = w - 2 * t + 0.002;
    const pd = 2 * zAt(platY, 1) - 0.03, sd = Math.min(0.2 * d, 0.12);
    g.add(tag(bev(wm, iw, 0.018, pd, 0, platY, 0, 0.003), 'platform'));
    g.add(tag(bev(wm, iw, 0.018, sd, 0, stepY, zAt(stepY, 1) - sd / 2 - 0.01, 0.003), 'step'));
    g.add(bev(wm, iw, 0.05, 0.016, 0, platY - 0.05, -zAt(platY, 1) + 0.02, 0.002));                     // back apron under the platform
    const rr = clamp(0.03 * w, 0.01, 0.016);
    for (const y of [h - 0.035, platY + 0.5 * (h - platY)]) for (const s of [-1, 1]) {
      const z = zAt(y, s) - s * 0.03;
      g.add(rod(wm, rr, [-w / 2 + t * 0.5, y, z], [w / 2 - t * 0.5, y, z], 12));
    }
    g.add(rod(wm, rr, [-w / 2 + t * 0.5, 0.06, zAt(0.06, -1) + 0.03], [w / 2 - t * 0.5, 0.06, zAt(0.06, -1) + 0.03], 12));   // floor stretcher at the back
    return g;
  },
};
register(TOWER);
