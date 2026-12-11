// Lighting: arc lamp, floor lamps, table lamps, Nelson-style bubble pendants, wall lights, spot and reading lamps,
// the cube lamp, the cactus candelabra, and the baby-monitor floor stand (not a light).
// Every lamp sets userData.light = { x, y, z, color, power } (bulb position in the model's own frame) for night mode,
// and its shade / bulb / lens parts use emissive materials (glow, bulb) so they read as lit.
import * as THREE from 'three';
import { register } from './catalog.js';
import { M, wood, metal, ceramic, fabric, cyl, rod, sphere, rnd } from './parts.js';
import { TAU, clamp, lerp, tag, styleOf, palette, vg, bev, lathe, leg, hoop, ribbed, ringsGeometry } from './tables.js';

const LIGHT = '#ffd9a8', GLOW = '#fff2d6';
/** Translucent shade skin that reads as softly lit. */
const glow = (color, k = 0.6, o = {}) => M(color, { rough: 0.9, emissive: GLOW, emissiveIntensity: k, ...o });
/** Bulb / diffuser. */
const bulb = () => M('#fff6e0', { rough: 0.6, emissive: GLOW, emissiveIntensity: 1.1 });
const powder = (color, rough = 0.42) => M(color, { rough, metal: 0.25 });
const setLight = (g, x, y, z, power) => { g.userData.light = { x, y, z, color: LIGHT, power }; return g; };
/** Holder for round lamps: build at diameter w, squash Z to reach depth d. */
function roundGroup(g, w, d) { const s = new THREE.Group(); s.scale.z = d / w; g.add(s); return s; }
/** Weighted disc foot with an eased edge and a low dome. */
function discBase(mat, r, t, x = 0, z = 0) {
  const e = Math.min(0.004, t / 3);
  return lathe(mat, [[0, 0], [r - e, 0], [r, e], [r, t - e], [r - e, t], [r * 0.3, t + Math.min(0.006, t * 0.4)], [0, t + Math.min(0.006, t * 0.4)]], 32, x, 0, z);
}
/** Tube of radius r along a smooth path through pts ([x, y, z]); ends open (hide them in sockets or joints). */
function pipe(mat, pts, r, seg = 32, rad = 10) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal');
  return new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, rad, false), mat);
}
/** Group whose local +Y is turned to point along dir, placed at p (for spot heads: build along +Y, lens at the +Y end). */
function aim(p, dir) {
  const o = new THREE.Group(); o.position.set(...p);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()); return o;
}
/** Half-extents of a cylinder (radius r, length L, unit axis u) along X, Y, Z. */
const cylExt = (r, L, u) => u.map(k => L / 2 * Math.abs(k) + r * Math.sqrt(Math.max(0, 1 - k * k)));
/**
 * Cylindrical spot head along local +Y, centred on the origin: powder-coated can with a rounded back,
 * a dark lens ring and a lit lens at the +Y end. r radius, L length.
 */
function spotHead(body, lensColor, r, L) {
  const h = new THREE.Group(), e = Math.min(r * 0.12, L * 0.06, 0.005), ring = M(lensColor, { rough: 0.45, metal: 0.4 });
  h.add(lathe(body, [[0, -L / 2], [r - e, -L / 2], [r - e * 0.3, -L / 2 + e * 0.3], [r, -L / 2 + e], [r, L / 2 - 0.0012], [r * 0.9, L / 2]], 28));
  h.add(cyl(ring, r * 0.9, 0.0035, 0, L / 2 - 0.004, 0, r * 0.88, 24));                      // dark baffle ring
  h.add(cyl(bulb(), r * 0.52, 0.002, 0, L / 2 - 0.0028, 0, r * 0.52, 20));                   // lens
  return h;
}
/** Canvas texture (browser only; null under node). */
const texCache = new Map();
function canvasTex(key, w, h, draw, repeat) {
  if (typeof document === 'undefined') return null;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  t.repeat.set(repeat[0], repeat[1]); texCache.set(key, t); return t;
}
/** Open-weave rattan: honey strands around a hex lattice of round holes (alpha cut-outs). nu × nv cells over the UV square. */
function rattan(color, nu, nv) {
  const map = canvasTex(`rattan${color}:${nu}:${nv}`, 128, 222, (g, W, H) => {
    const r = rnd(97);
    g.fillStyle = color; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 140; i++) {                                                          // cane strands, two diagonal directions
      const lt = r() < 0.5, k = 0.06 + r() * 0.12, x = r() * W * 2 - W / 2, dir = r() < 0.5 ? 1 : -1;
      g.strokeStyle = lt ? `rgba(255,236,200,${k})` : `rgba(60,30,10,${k})`; g.lineWidth = 2 + r() * 5;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + dir * H * 0.58, H); g.stroke();
    }
    const holes = [[0, 0], [W, 0], [0, H], [W, H], [W / 2, H / 2]], hr = W * 0.36;
    for (const [x, y] of holes) {                                                            // shaded rim, then the hole
      const gr = g.createRadialGradient(x, y, hr * 0.85, x, y, hr * 1.35);
      gr.addColorStop(0, 'rgba(40,20,5,0.35)'); gr.addColorStop(1, 'rgba(40,20,5,0)'); g.fillStyle = gr; g.fillRect(x - hr * 1.5, y - hr * 1.5, hr * 3, hr * 3);
    }
    g.globalCompositeOperation = 'destination-out';
    for (const [x, y] of holes) { g.beginPath(); for (let j = 0; j < 6; j++) { const a = j / 6 * TAU + Math.PI / 6; g.lineTo(x + hr * Math.cos(a), y + hr * 1.08 * Math.sin(a)); } g.closePath(); g.fill(); }
    g.globalCompositeOperation = 'source-over';
  }, [nu, nv]);
  // Blended alpha rather than a hard cut-out: far away the mipmapped holes fade to a see-through weave instead of closing up.
  if (!map) return [M(color, { rough: 0.85, side: THREE.DoubleSide })];
  const out = M('#ffffff', { rough: 0.85, map, alphaTest: 0.04, opacity: 0.999 }), inn = M('#d8d0c4', { rough: 0.9, map, alphaTest: 0.04, opacity: 0.999, side: THREE.BackSide });
  return [inn, out];
}

// ───────────────────────────── arc lamp ─────────────────────────────

const ARC = {
  type: 'arc-lamp', label: 'Arc floor lamp', category: 'Lighting', mount: 'floor',
  size: { w: 1.3, d: 0.4, h: 1.95 },
  colors: { body: '#f2f2f0', shade: '#f2f2f0' },
  build(size, opts) {
    // Owners' white overreach lamp: weighted disc foot at -X, one continuous tube rising and sweeping over to a dome shade at +X.
    const g = new THREE.Group(), c = palette(ARC, opts), { w, d, h } = size, body = powder(c.body);
    const Rs = d / 2, kx = Math.min(1, 0.35 * w / Rs);                                           // shade only narrows in X if the lamp is absurdly short
    const rb = clamp(0.38 * d, 0.03, Math.min(0.2, 0.2 * w)), bt = clamp(0.014 * h, 0.012, 0.035);
    const xb = -w / 2 + rb, xs = w / 2 - Rs * kx, tr = clamp(0.0075 * h, 0.005, 0.016);
    g.add(discBase(body, rb, bt, xb));
    // pole: straight stem, then a quarter-and-a-bit ellipse over to the shade
    const span = xs - xb, rx = 0.6 * span, ry = Math.min(rx, 0.32 * h), ys = h - tr - ry;
    const endPhi = Math.acos(clamp((span - rx) / rx, -1, 1)), rings = [], N1 = 14, N2 = 10;
    const ringAt = (cx, cy, nx, ny) => { const out = []; for (let j = 0; j < 8; j++) { const q = j / 8 * TAU, co = Math.cos(q) * tr; out.push([cx + nx * co, cy + ny * co, -Math.sin(q) * tr]); } return out; };
    rings.push(ringAt(xb, bt, -1, 0));
    const phis = [];
    for (let i = 0; i <= N1; i++) phis.push(Math.PI - i / N1 * Math.PI / 2);
    for (let i = 1; i <= N2; i++) phis.push(Math.PI / 2 - i / N2 * (Math.PI / 2 - endPhi));
    for (const p of phis) {
      let nx = Math.cos(p) / rx, ny = Math.sin(p) / ry; const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
      rings.push(ringAt(xb + rx + rx * Math.cos(p), ys + ry * Math.sin(p), nx, ny));
    }
    g.add(new THREE.Mesh(ringsGeometry(rings, { capBottom: false, capTop: false }), body));
    // shade hanging from the tip
    const yt = ys + ry * Math.sin(endPhi), neck = clamp(0.018 * h, 0.012, 0.04), Hd = clamp(0.85 * Rs, 0.03, 0.32), y0 = yt - neck - Hd;
    const shadeMat = M(c.shade, { rough: 0.42, metal: 0.25, side: THREE.DoubleSide });
    const prof = [[Rs * 0.985, 0], [Rs, Hd * 0.05]];
    for (let i = 1; i <= 8; i++) { const a = i / 8 * Math.PI / 2 * 0.93; prof.push([Rs * Math.cos(a), Hd * 0.05 + Hd * 0.95 * Math.sin(a) / Math.sin(Math.PI / 2 * 0.93)]); }
    const sg = new THREE.Group();
    sg.position.set(xs, y0, 0); sg.scale.x = kx;
    sg.add(tag(lathe(shadeMat, prof, 32), 'shade'));
    const rTop = prof[prof.length - 1][0];
    sg.add(cyl(body, rTop * 1.02, neck * 0.6, 0, Hd - 0.001, 0, rTop * 0.7, 16));
    sg.add(cyl(bulb(), Rs * 0.9, 0.004, 0, Hd * 0.28, 0, Rs * 0.9, 32));                          // diffuser
    g.add(sg);
    g.add(sphere(body, tr * 1.7, xs, yt - tr * 1.7, 0));                                          // swivel knuckle
    return setLight(g, xs, y0 + Hd * 0.3, 0, 1100);
  },
};
register(ARC);

// ───────────────────────────── floor lamp ─────────────────────────────

const FLOOR = {
  type: 'floor-lamp', label: 'Floor lamp', category: 'Lighting', mount: 'floor',
  size: { w: 0.42, d: 0.42, h: 1.55 },
  colors: { shade: '#23272c', stem: '#c79a63' },
  styles: ['drum', 'tripod', 'torchiere'],
  styleColors: { tripod: { shade: '#efe9dc', stem: '#8a5a3a' }, torchiere: { shade: '#f3eee4', stem: '#b8923f' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(FLOOR, opts), c = palette(FLOOR, opts, style);
    const { w, d, h } = size, R = w / 2, s = roundGroup(g, w, d);
    if (style === 'tripod') {
      // Three tapered timber legs meeting at a brass hub under a linen drum.
      const Hs = clamp(0.72 * w, 0.06, 0.3 * h), y0 = h - Hs, rTop = 0.86 * R, legMat = wood(c.stem), brass = metal('brass');
      const linen = fabric(c.shade, { emissive: GLOW, emissiveIntensity: 0.35, side: THREE.DoubleSide });
      s.add(tag(lathe(linen, [[R, y0], [rTop, h]], 32), 'shade'));
      const tr = clamp(0.008 * w, 0.002, 0.0035);
      s.add(hoop(M(c.shade, { rough: 0.8 }), R - tr, R - tr, y0 + tr, tr, 32, 4));
      s.add(hoop(M(c.shade, { rough: 0.8 }), rTop - tr, rTop - tr, h - tr, tr, 32, 4));
      const yH = y0 - clamp(0.03 * h, 0.02, 0.06), hubR = clamp(0.085 * w, 0.015, 0.04), rf = R - clamp(0.05 * w, 0.012, 0.03);
      const lr = clamp(0.0095 * h, 0.007, 0.018);
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + i * TAU / 3, cs = Math.cos(a), sn = Math.sin(a);
        s.add(leg(legMat, [hubR * 0.75 * cs, yH, hubR * 0.75 * sn], [rf * cs, 0, rf * sn], lr, lr * 0.7));
      }
      s.add(cyl(brass, hubR, clamp(0.022 * h, 0.015, 0.04), 0, yH - 0.004, 0, hubR * 0.85, 20));
      s.add(cyl(brass, hubR * 0.3, y0 + Hs * 0.3 - yH, 0, yH, 0, hubR * 0.3, 12));                 // socket stem
      const br = clamp(0.16 * w, 0.015, 0.045);
      s.add(sphere(bulb(), br, 0, y0 + Hs * 0.3, 0, 1.25));
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3; s.add(rod(brass, 0.0016, [0, y0 + Hs * 0.3 + br, 0], [(R - 0.004) * Math.cos(a) * 0.985, y0 + Hs * 0.12, (R - 0.004) * Math.sin(a) * 0.985], 5)); }
      return setLight(g, 0, y0 + Hs * 0.45, 0, 800);
    }
    if (style === 'torchiere') {
      // Slim brass stem with a collar, carrying an upturned alabaster bowl.
      const brass = metal(c.stem), Hb = clamp(0.3 * w, 0.03, 0.2), yb = h - Hb, rb = 0.62 * R, bt = clamp(0.014 * h, 0.01, 0.03);
      const sr = clamp(0.0075 * h, 0.005, 0.014);
      s.add(discBase(brass, rb, bt));
      s.add(cyl(brass, sr, yb - bt + 0.002, 0, bt, 0, sr, 16));
      s.add(lathe(brass, [[sr, 0], [sr * 1.8, 0.004], [sr * 1.8, 0.02], [sr, 0.026]], 16, 0, lerp(bt, yb, 0.55), 0));
      s.add(lathe(brass, [[sr, 0], [sr * 2.2, Hb * 0.12], [0.3 * R, Hb * 0.3], [0.32 * R, Hb * 0.36]], 24, 0, yb - Hb * 0.12, 0));
      const prof = [];
      for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; prof.push([lerp(0.12 * R, R, Math.sin(a)), Hb * (1 - Math.cos(a))]); }
      s.add(tag(lathe(glow(c.shade, 0.5, { rough: 0.5, side: THREE.DoubleSide }), prof, 32, 0, yb, 0), 'shade'));
      return setLight(g, 0, h - Hb * 0.4, 0, 1300);
    }
    // Owners' lamp: slim oak pole on a dark disc foot under a smoked-glass mushroom shade (wider than tall, rounded
    // shoulder and lip, small cap on top), with a pull chain.
    const cap = clamp(0.012 * h, 0.008, 0.02), Hs = clamp(0.57 * w, 0.04, 0.34 * h), y0 = h - cap - Hs, dark = metal('black');
    const rb = 0.66 * R, bt = clamp(0.014 * h, 0.01, 0.03), sr = clamp(0.011 * h, 0.006, 0.02), brass = metal('brass');
    s.add(discBase(dark, rb, bt));
    s.add(vg(cyl(wood(c.stem), sr, y0 + Hs * 0.45 - bt, 0, bt, 0, sr, 16)));
    s.add(cyl(brass, sr * 1.35, clamp(0.012 * h, 0.008, 0.024), 0, y0 - clamp(0.012 * h, 0.008, 0.024), 0, sr * 1.35, 16));   // collar under the shade
    const fb = 0.14 * Hs, sh = 0.42 * Hs, prof = [[R - fb * 1.3, 0]];
    for (let i = 1; i <= 4; i++) { const a = i / 4 * Math.PI / 2; prof.push([R - fb * (1 - Math.sin(a)) * 1.3, fb * (1 - Math.cos(a))]); }
    prof.push([R * 0.995, lerp(fb, Hs - sh, 0.5)]);
    for (let i = 0; i <= 7; i++) { const a = i / 7 * Math.PI / 2; prof.push([R - sh * 1.05 * (1 - Math.cos(a)), Hs - sh + sh * Math.sin(a)]); }
    prof.push([0.14 * R, Hs], [0, Hs]);
    const glass = M(c.shade, { rough: 0.08, metal: 0.25, clearcoat: 1, clearcoatRough: 0.04, side: THREE.DoubleSide });
    s.add(tag(lathe(glass, prof, 48, 0, y0, 0), 'shade'));
    s.add(cyl(dark, 0.14 * R, cap, 0, h - cap, 0, 0.1 * R, 16));                                 // top cap
    s.add(cyl(bulb(), R * 0.9, 0.004, 0, y0 + fb * 0.8, 0, R * 0.9, 32));                        // frosted diffuser
    const ch = metal('brass'), cx = 0.32 * R, yc = y0 - clamp(0.075 * h, 0.04, 0.13);
    s.add(rod(ch, 0.0009, [cx, y0 + fb * 0.8, 0], [cx, yc, 0], 4));                              // pull chain
    s.add(sphere(ch, 0.004, cx, yc - 0.008, 0, 1.6));
    return setLight(g, 0, y0 + Hs * 0.35, 0, 900);
  },
};
register(FLOOR);

// ───────────────────────────── table lamp ─────────────────────────────

const TABLE = {
  type: 'table-lamp', label: 'Table lamp', category: 'Lighting', mount: 'surface',
  size: { w: 0.34, d: 0.34, h: 0.58 },
  colors: { base: '#e6e0d4', shade: '#efe9dc' },
  styles: ['gourd', 'stick', 'globe'],
  styleColors: { stick: { base: '#eeeeec', shade: '#ecebe7' }, globe: { base: '#6b6b66', shade: '#a87a4f' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(TABLE, opts), c = palette(TABLE, opts, style), { w, d, h } = size, R = w / 2, s = roundGroup(g, w, d);
    if (style === 'stick') {
      // Slim stick lamp: straight white linen drum on one thin nickel rod, standing on a white ceramic egg over a
      // small round plate (opts.foot 'disc' drops the egg for a plain weighted disc). opts.stem: rod colour.
      const nickel = M(opts.stem || '#c6c7cb', { rough: 0.22, metal: 0.95 }), Hs = clamp(0.78 * w, 0.04, 0.5 * h), y0 = h - Hs, rTop = 0.975 * R;
      const pr = clamp(0.2 * w, 0.02, 0.09), pt = clamp(0.008 * h, 0.004, 0.01), sr = clamp(0.0095 * h, 0.003, 0.007);
      let yTopFoot;
      if (opts.foot === 'disc') { s.add(discBase(nickel, pr, pt * 2.2)); yTopFoot = pt * 2.2; }
      else {
        s.add(discBase(M('#3a3a3a', { rough: 0.4, metal: 0.6 }), pr, pt));
        const ex = clamp(0.15 * w, 0.015, 0.06), ey = clamp(0.2 * h, 0.03, 0.14), egg = [[0, 0]];
        for (let i = 0; i <= 12; i++) { const t = -Math.PI / 2 + i / 12 * Math.PI, k = 1 - 0.1 * Math.sin(t); egg.push([ex * Math.cos(t) * k, ey * (0.5 + 0.5 * Math.sin(t))]); }
        s.add(lathe(ceramic(c.base), egg, 32, 0, pt * 0.6, 0)); yTopFoot = pt * 0.6 + ey;
      }
      s.add(cyl(nickel, sr, h - 0.004 - yTopFoot + 0.002, 0, yTopFoot - 0.002, 0, sr, 12));       // the stick, up to the spider hub
      const ys = y0 + Hs * 0.3;
      s.add(cyl(nickel, sr * 2.6, clamp(0.07 * Hs, 0.012, 0.03), 0, ys - 0.03, 0, sr * 2.4, 16)); // socket
      const br = clamp(0.16 * R, 0.01, 0.03);
      s.add(sphere(bulb(), br, 0, ys, 0, 1.3));
      const linen = fabric(c.shade, { emissive: GLOW, emissiveIntensity: 0.35, side: THREE.DoubleSide });
      s.add(tag(lathe(linen, [[R, y0], [rTop, h]], 40), 'shade'));
      const tr = clamp(0.008 * w, 0.0012, 0.003), trim = M(c.shade, { rough: 0.8 });
      s.add(hoop(trim, R - tr, R - tr, y0 + tr, tr, 40, 4));
      s.add(hoop(trim, rTop - tr, rTop - tr, h - tr, tr, 40, 4));
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.5; s.add(rod(nickel, 0.0012, [0, h - 0.005, 0], [(rTop - tr) * Math.cos(a), h - 0.004, (rTop - tr) * Math.sin(a)], 5)); }
      s.add(cyl(nickel, sr * 1.8, 0.004, 0, h - 0.007, 0, sr * 1.8, 12));                          // spider hub
      return setLight(g, 0, ys + br, 0, 450);
    }
    if (style === 'globe') {
      // Egg-shaped open-weave rattan shade sitting almost on a low grey disc; the bulb shows through the holes.
      const bt = clamp(0.055 * h, 0.008, 0.03), br0 = clamp(0.26 * w, 0.03, 0.1), gap = clamp(0.012 * h, 0.003, 0.01);
      s.add(discBase(M(c.base, { rough: 0.45, metal: 0.5 }), br0, bt));
      const Hs = h - bt - gap, y0 = bt + gap, f0 = -Math.acos(0.42), f1 = Math.acos(0.12), B = Hs / (Math.sin(f1) - Math.sin(f0)), prof = [];
      const rad = f => Math.pow(Math.cos(f), 0.7) * (1 - 0.05 * Math.sin(f)), rmax = Math.max(...Array.from({ length: 41 }, (_, i) => rad(lerp(f0, f1, i / 40))));
      for (let i = 0; i <= 20; i++) { const f = lerp(f0, f1, i / 20); prof.push([R * rad(f) / rmax, y0 + B * (Math.sin(f) - Math.sin(f0))]); }   // full-shouldered globe
      const pitch = 0.02, L = B * 2.3;
      rattan(c.shade, Math.max(8, Math.round(TAU * R / pitch / 2) * 2), Math.max(4, Math.round(L / (pitch * 1.73)))).forEach((m, i) => {
        const sh = tag(lathe(m, prof, 48), 'shade'); sh.renderOrder = i; s.add(sh);                  // inside face first, then the outside
      });
      const cane = M(c.shade, { rough: 0.8 });
      s.add(hoop(cane, prof[0][0], prof[0][0], prof[0][1], clamp(0.012 * R, 0.002, 0.004), 40, 5));      // bound rims
      s.add(hoop(cane, prof[20][0], prof[20][0], prof[20][1], clamp(0.012 * R, 0.002, 0.004), 40, 5));
      const yc = y0 + B * (0 - Math.sin(f0)), brr = clamp(0.2 * R, 0.012, 0.035);
      s.add(cyl(M(c.base, { rough: 0.45, metal: 0.5 }), 0.009, yc - brr - bt, 0, bt, 0, 0.009, 12));   // socket post
      s.add(sphere(bulb(), brr, 0, yc - brr, 0, 1.2));
      return setLight(g, 0, yc, 0, 450);
    }
    // Glazed gourd base, brass neck, tapered linen drum with a finial.
    const brass = metal('brass'), fin = clamp(0.035 * h, 0.008, 0.026), Hs = clamp(0.4 * h, 0.04, 0.95 * w), yTop = h - fin, y0 = yTop - Hs;
    const yB = y0 - clamp(0.02 * h, 0.004, 0.016), k = clamp(w / 0.34, 0.4, 2), rTop = 0.78 * R;
    const pts = [[0.36, 0], [0.4, 0.03], [0.52, 0.16], [0.6, 0.33], [0.52, 0.52], [0.3, 0.7], [0.19, 0.84], [0.17, 0.93], [0.2, 1]].map(p => new THREE.Vector2(p[0] * R, p[1] * yB));
    const body = new THREE.SplineCurve(pts).getPoints(24).map(p => [p.x, clamp(p.y, 0, yB)]);
    s.add(lathe(ceramic(c.base), [[0, 0], ...body], 32));
    const nr = 0.085 * R;
    s.add(cyl(brass, 0.22 * R, 0.006 * k, 0, yB - 0.001, 0, 0.2 * R, 20));                        // cap on the ceramic
    s.add(cyl(brass, nr, y0 + Hs * 0.42 - yB, 0, yB, 0, nr, 12));                                  // neck and socket
    const br = clamp(0.17 * R, 0.008, 0.035);
    s.add(sphere(bulb(), br, 0, y0 + Hs * 0.4, 0, 1.3));
    const linen = fabric(c.shade, { emissive: GLOW, emissiveIntensity: 0.35, side: THREE.DoubleSide });
    s.add(tag(lathe(linen, [[R, y0], [rTop, yTop]], 32), 'shade'));
    const tr = clamp(0.012 * w, 0.0015, 0.0035), trim = M(c.shade, { rough: 0.8 });
    s.add(hoop(trim, R - tr, R - tr, y0 + tr, tr, 32, 4));
    s.add(hoop(trim, rTop - tr, rTop - tr, yTop - tr, tr, 32, 4));
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; s.add(rod(brass, 0.0014 * k, [0, yTop - 0.004, 0], [(rTop - tr) * Math.cos(a), yTop - 0.004, (rTop - tr) * Math.sin(a)], 5)); }  // spider
    s.add(lathe(brass, [[0, 0], [0.3 * fin, 0], [0.3 * fin, 0.25 * fin], [0.5 * fin, 0.55 * fin], [0.36 * fin, 0.9 * fin], [0, fin]], 12, 0, yTop - 0.004 + 0.004, 0)); // finial
    return setLight(g, 0, y0 + Hs * 0.45, 0, 500);
  },
};
register(TABLE);

// ───────────────────────────── bubble pendant ─────────────────────────────

const BUBBLE_SHAPES = {
  saucer: { ratio: 0.4, open: 0.2, cap: 0.07, p: 1.5, ribs: 32, sag: 0.03 },
  ball: { ratio: 0.86, open: 0.3, cap: 0.1, p: 1, ribs: 28, sag: 0.034 },
  cigar: { ratio: 1.8, open: 0.42, cap: 0.18, p: 0.92, ribs: 20, sag: 0.045 },
};

const BUBBLE = {
  type: 'bubble-pendant', label: 'Bubble pendant', category: 'Lighting', mount: 'ceiling',
  size: { w: 0.62, d: 0.62, h: 1.1 },
  colors: { shade: '#f6f2e8' },
  shapes: ['saucer', 'ball', 'cigar'],
  build(size, opts) {
    // Nelson-style bubble: taut white skin sagging between wire ribs, steel ring at the open bottom, cord up to a ceiling canopy.
    // y = 0 is the bottom of the shade; the cord rises to y = h.
    const g = new THREE.Group(), shape = styleOf(BUBBLE, opts, 'shape'), c = palette(BUBBLE, opts), { w, d, h } = size;
    const S = BUBBLE_SHAPES[shape], R = w / 2, sz = d / w, steel = metal('steel');
    const ringR = clamp(0.006 * w, 0.002, 0.005), canH = clamp(0.03 * h, 0.012, 0.03);
    const Hs = Math.min(S.ratio * w, h - canH - clamp(0.1 * h, 0.03, 0.12) - ringR);
    const p0 = -Math.acos(S.open), p1 = Math.acos(S.cap), Y = p => Math.sign(p) * Math.pow(Math.abs(Math.sin(p)), S.p), Y0 = Y(p0), Y1 = Y(p1);
    const prof = [], N = 9;
    for (let i = 0; i <= 2 * N; i++) { const p = i <= N ? lerp(p0, 0, i / N) : lerp(0, p1, (i - N) / N); prof.push([R * Math.cos(p), ringR + Hs * (Y(p) - Y0) / (Y1 - Y0)]); }
    g.add(tag(ribbed(glow(c.shade, 0.6), prof, S.ribs, -S.sag * R, 3, sz), 'shade'));
    const s = new THREE.Group(); s.scale.z = sz; g.add(s);
    const ro = S.open * R, rc = S.cap * R, yTop = ringR + Hs;
    s.add(hoop(steel, ro, ro, ringR, ringR, 32, 6));                                              // bottom ring
    s.add(cyl(bulb(), ro * 0.97, 0.003, 0, ringR + Hs * 0.04, 0, ro * 0.97, 24));                 // lit opening
    for (const a of [0, Math.PI / 2]) s.add(rod(steel, ringR * 0.45, [-ro * Math.cos(a), ringR, -ro * Math.sin(a)], [ro * Math.cos(a), ringR, ro * Math.sin(a)], 5));
    s.add(cyl(steel, rc * 1.04, clamp(0.02 * w, 0.006, 0.016), 0, yTop - 0.002, 0, rc * 0.8, 16)); // top cap
    const cr = clamp(0.003 * w, 0.0012, 0.003), canR = clamp(0.1 * w, 0.025, 0.07);
    s.add(cyl(M('#e9e6df', { rough: 0.6 }), cr, h - canH - yTop + 0.002, 0, yTop, 0, cr, 8));     // cord
    s.add(lathe(powder('#f2f2f0'), [[canR * 0.35, 0], [canR * 0.8, canH * 0.3], [canR, canH * 0.8], [canR, canH], [0, canH]], 24, 0, h - canH, 0));
    return setLight(g, 0, ringR + Hs / 2, 0, 1200);
  },
};
register(BUBBLE);

// ───────────────────────────── wall lights ─────────────────────────────
// Wall pieces: the back (-Z) sits on the wall, y = 0 is the bottom edge (elev).

const PICTURE = {
  type: 'picture-light', label: 'Picture light', category: 'Lighting', mount: 'wall',
  size: { w: 0.3, d: 0.14, h: 0.08 },
  colors: { body: '#b8923f' },
  styles: ['bar', 'spot'],
  styleColors: { spot: { body: '#eeeeea' } },
  build(size, opts) {
    const g = new THREE.Group(), style = styleOf(PICTURE, opts), c = palette(PICTURE, opts, style), { w, d, h } = size;
    if (style === 'spot') {
      // Single plug-in spotlight: upright rectangular wall plate, a short round arm, and an upright can aimed straight down
      // with a dark lens ring underneath.
      const body = powder(c.body, 0.55), pw = 0.62 * w, pd = clamp(0.17 * d, 0.012, 0.04), hr = 0.49 * w;
      g.add(bev(body, pw, h, pd, 0, 0, -d / 2 + pd / 2, Math.min(0.004, pd / 3), 2));
      const hz = d / 2 - hr, hy0 = 0.08 * h, Hh = h - hy0 - 0.03 * h, ar = clamp(0.12 * w, 0.006, 0.02), ay = hy0 + Hh * 0.62;
      g.add(rod(body, ar, [0, ay, -d / 2 + pd - 0.002], [0, ay, hz - hr * 0.9], 16));
      const head = spotHead(body, opts.lens || '#2e2e2e', hr, Hh); head.rotation.x = Math.PI; head.position.set(0, hy0 + Hh / 2, hz); g.add(head);
      return setLight(g, 0, hy0, hz, 350);
    }
    // Brass bar picture light: small round backplate low on the wall, a swan-neck arm, and a long half-round hood
    // over a lit strip, aimed back down at the picture.
    const brass = metal(c.body), hr = clamp(0.22 * h, 0.008, 0.03), hz = d / 2 - hr, hy = h - hr, pr = clamp(0.35 * h, 0.012, 0.035);
    const plate = cyl(brass, pr, 0.008, 0, 0, 0, pr * 0.92, 24); plate.rotation.x = Math.PI / 2; plate.position.set(0, pr, -d / 2 + 0.004); g.add(plate);
    g.add(pipe(brass, [[0, pr, -d / 2 + 0.008], [0, pr + 0.2 * (hy - pr), -d / 2 + 0.35 * d], [0, hy - 0.3 * hr, hz - 0.6 * hr], [0, hy - 0.5 * hr, hz]], clamp(0.06 * h, 0.003, 0.006), 20, 8));
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(hr, hr, w, 20, 1, true, Math.PI / 2, Math.PI), M(c.body, { rough: 0.35, metal: 0.9, side: THREE.DoubleSide }));
    hood.rotation.z = Math.PI / 2; hood.position.set(0, hy, hz); g.add(hood);
    for (const sx of [-1, 1]) { const e = cyl(brass, hr, 0.003, 0, 0, 0, hr, 20); e.rotation.z = Math.PI / 2; e.position.set(sx * (w / 2 - 0.0015), hy, hz); g.add(e); }
    const strip = cyl(bulb(), hr * 0.35, w * 0.92, 0, 0, 0, hr * 0.35, 10); strip.rotation.z = Math.PI / 2; strip.position.set(0, hy - hr * 0.2, hz); g.add(strip);
    return setLight(g, 0, hy - hr, hz, 300);
  },
};
register(PICTURE);

const WALLSPOT = {
  type: 'wall-spotlight', label: 'Wall spotlight bar', category: 'Lighting', mount: 'wall',
  size: { w: 0.5, d: 0.14, h: 0.16 },
  colors: { body: '#f2f2f0' },
  build(size, opts) {
    // Square white bar on the wall with n cylindrical spot heads (opts.heads, default 3) on short swivel stems,
    // each tipped forward and down; dark lens rings (opts.lens).
    const g = new THREE.Group(), c = palette(WALLSPOT, opts), { w, d, h } = size, body = powder(c.body, 0.55);
    const n = Math.max(1, Math.round(opts.heads || 3)), bs = clamp(0.25 * h, 0.012, 0.035), by = h - bs;
    g.add(bev(body, w, bs, bs, 0, by, -d / 2 + bs / 2, Math.min(0.003, bs / 4), 2));
    for (const sx of [-1, 1]) g.add(bev(body, 0.004, bs * 0.9, bs * 0.9, sx * (w / 2 - 0.002), by + bs * 0.05, -d / 2 + bs / 2, 0.0015));   // end caps
    const r = clamp(0.3 * h, 0.01, 0.04), L = clamp(0.86 * h, 0.03, 0.12), sp = (w - 2 * r) / n;
    const tilt = 0.55, yaws = n === 3 ? [-0.25, 0.05, 0.3] : Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * 0.15);
    for (let i = 0; i < n; i++) {
      const yaw = yaws[i], u = [Math.sin(yaw) * Math.cos(tilt), -Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)], [ex, ey, ez] = cylExt(r, L, u);
      const x = clamp(-w / 2 + r + sp * (i + 0.5), -w / 2 + ex, w / 2 - ex), cy = ey, cz = d / 2 - ez;
      const hd = aim([x, cy, cz], u); hd.add(spotHead(body, opts.lens || '#3a3a3a', r, L)); g.add(hd);
      const back = [x - u[0] * L * 0.1, cy + r * 0.95, cz - u[2] * L * 0.1];                      // knuckle on top of the can
      g.add(sphere(body, r * 0.32, back[0], back[1] - r * 0.32, back[2]));
      g.add(rod(body, r * 0.22, [x, by + bs / 2, -d / 2 + bs * 0.9], back, 10));
    }
    return setLight(g, 0, h * 0.35, d / 2 - r, 600);
  },
};
register(WALLSPOT);

const SCONCE = {
  type: 'wall-sconce', label: 'Swing-arm sconce', category: 'Lighting', mount: 'wall',
  size: { w: 0.22, d: 0.42, h: 0.34 },
  colors: { body: '#b8923f', shade: '#f3efe6' },
  build(size, opts) {
    // Plug-in swing-arm wall lamp: rounded rectangular backplate, a hinge knuckle, a pair of slim parallel rods rising
    // from a low pivot out to a short post under the shade, and a white drum shade about as tall as it is wide.
    const g = new THREE.Group(), c = palette(SCONCE, opts), { w, d, h } = size, R = w / 2, m = M(c.body, { rough: 0.28, metal: 0.6 });
    const Hs = Math.min(0.98 * w, 0.64 * h), y0 = h - Hs, rTop = 0.94 * R, zs = d / 2 - R;
    const pw = 0.56 * w, ph = Math.min(0.46 * h, y0 + 0.4 * Hs), pd = clamp(0.04 * d, 0.008, 0.02), zp = -d / 2 + pd;
    g.add(bev(m, pw, ph, pd, 0, 0, -d / 2 + pd / 2, Math.min(0.005, pd / 3), 2));
    const kr = clamp(0.045 * w, 0.006, 0.014), zk = zp + kr * 1.2;
    g.add(cyl(m, kr, ph * 0.7, 0, ph * 0.15, zk, kr, 16));                                         // hinge knuckle
    g.add(cyl(m, kr * 1.2, ph * 0.06, 0, ph * 0.12, zk, kr * 1.2, 16)); g.add(cyl(m, kr * 1.2, ph * 0.06, 0, ph * 0.82, zk, kr * 1.2, 16));
    const ar = clamp(0.022 * w, 0.003, 0.006), yp0 = Math.max(0.5 * ph, y0 - 0.12 * Hs), sp = clamp(0.06 * w, 0.006, 0.016), ya = ph * 0.22;
    g.add(cyl(m, kr * 1.3, ar * 3, 0, ya - ar * 1.5, zk, kr * 1.3, 16));                         // pivot block
    for (const sx of [-1, 1]) g.add(rod(m, ar, [sx * sp, ya, zk + kr], [sx * sp * 0.4, yp0, zs], 10));
    g.add(cyl(m, sp * 0.7, ar * 2.4, 0, yp0 - ar * 1.2, zs, sp * 0.7, 12));                       // yoke under the post
    const ys = y0 + 0.32 * Hs;
    g.add(cyl(m, ar * 1.3, ys - yp0 + 0.004, 0, yp0 - 0.004, zs, ar * 1.3, 12));                  // post
    g.add(sphere(m, ar * 2, 0, yp0 - ar * 2, zs));
    g.add(cyl(m, ar * 3, 0.03, 0, ys - 0.03, zs, ar * 2.8, 16));                                   // socket
    const br = clamp(0.16 * R, 0.01, 0.028); g.add(sphere(bulb(), br, 0, ys, zs, 1.3));
    const s = new THREE.Group(); s.position.z = zs; g.add(s);
    const linen = fabric(c.shade, { emissive: GLOW, emissiveIntensity: 0.35, side: THREE.DoubleSide });
    s.add(tag(lathe(linen, [[R, y0], [rTop, h]], 40), 'shade'));
    const tr = clamp(0.01 * w, 0.0012, 0.003), trim = M(c.shade, { rough: 0.8 });
    s.add(hoop(trim, R - tr, R - tr, y0 + tr, tr, 40, 4)); s.add(hoop(trim, rTop - tr, rTop - tr, h - tr, tr, 40, 4));
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.5; s.add(rod(m, 0.0012, [0, ys + br * 2.5, 0], [(rTop - tr) * Math.cos(a), h - 0.004, (rTop - tr) * Math.sin(a)], 5)); }
    return setLight(g, 0, ys + br, zs, 450);
  },
};
register(SCONCE);

// ───────────────────────────── cube lamp ─────────────────────────────

const CUBE = {
  type: 'cube-lamp', label: 'Cube lamp', category: 'Lighting', mount: 'surface',
  size: { w: 0.25, d: 0.25, h: 0.6 },
  colors: { shade: '#f6f2e8', base: '#eeeeea' },
  build(size, opts) {
    // Square white box shade (open underneath, lit) sitting straight on a narrower white lacquered block base.
    const g = new THREE.Group(), c = palette(CUBE, opts), { w, d, h } = size;
    const Hs = 0.47 * h, yb = h - Hs, k = 0.55, t = clamp(0.012 * w, 0.0015, 0.004);
    g.add(bev(M(c.base, { rough: 0.32, clearcoat: 0.4, clearcoatRough: 0.2 }), k * w, yb, k * d, 0, 0, 0, clamp(0.02 * w, 0.002, 0.006), 2));
    const linen = fabric(c.shade, { emissive: GLOW, emissiveIntensity: 0.38 }), e = Math.min(0.004, t);
    g.add(tag(bev(linen, w, t, d, 0, h - t, 0, e / 2), 'shade'));                                   // top panel
    for (const sx of [-1, 1]) g.add(bev(linen, t, Hs - t, d, sx * (w / 2 - t / 2), yb, 0, e / 2));
    for (const sz of [-1, 1]) g.add(bev(linen, w - 2 * t, Hs - t, t, 0, yb, sz * (d / 2 - t / 2), e / 2));
    g.add(bev(bulb(), w - 2 * t - 0.002, 0.003, d - 2 * t - 0.002, 0, yb + 0.004, 0, 0.001));       // diffuser seen from below
    g.add(cyl(M(c.base, { rough: 0.4 }), 0.01, Hs * 0.3, 0, yb, 0, 0.01, 12));
    g.add(sphere(bulb(), clamp(0.12 * w, 0.012, 0.03), 0, yb + Hs * 0.3, 0, 1.3));
    return setLight(g, 0, yb + Hs * 0.5, 0, 450);
  },
};
register(CUBE);

// ───────────────────────────── spot and reading floor lamps ─────────────────────────────

const SPOTFLOOR = {
  type: 'spot-floor-lamp', label: 'Spotlight floor lamp', category: 'Lighting', mount: 'floor',
  size: { w: 0.32, d: 0.32, h: 1.78 },
  colors: { body: '#f2f2f0' },
  build(size, opts) {
    // Slim white pole on a round weighted foot, with n cylindrical spot heads (opts.heads, default 3) clamped on at
    // staggered heights near the top, the top one sitting on the pole end; black lens rings (opts.lens).
    const g = new THREE.Group(), c = palette(SPOTFLOOR, opts), { w, d, h } = size, s = roundGroup(g, w, w), body = powder(c.body, 0.55);
    const n = Math.max(1, Math.round(opts.heads || 3)), rb = 0.48 * w, bt = clamp(0.012 * h, 0.01, 0.025), pr = clamp(0.0074 * h, 0.006, 0.014);
    const r = clamp(0.125 * w, 0.02, 0.045), L = clamp(0.42 * w, 0.06, 0.15), lens = opts.lens || '#1a1a1a';
    s.add(discBase(body, rb, bt));
    const yTopHead = h - r * 1.05, poleTop = yTopHead - r * 0.9;
    s.add(cyl(body, pr, poleTop - bt + 0.002, 0, bt - 0.002, 0, pr, 14));
    s.add(cyl(body, pr * 1.6, 0.012, 0, poleTop - 0.006, 0, pr * 1.4, 14));
    const yaws = [-0.6, 2.1, 0.9, 3.6], tilts = [0.2, 0.45, 0.35, 0.5];
    for (let i = 0; i < n; i++) {
      const yaw = yaws[i % 4], tl = tilts[i % 4], u = [Math.sin(yaw) * Math.cos(tl), -Math.sin(tl), Math.cos(yaw) * Math.cos(tl)];
      if (i === 0) {                                                                                // the top head pivots on the pole end
        const hd = aim([0, yTopHead, 0], u); hd.add(spotHead(body, lens, r, L)); s.add(hd);
        s.add(sphere(body, pr * 1.4, 0, poleTop - pr * 0.4, 0)); continue;
      }
      const y = yTopHead - i * clamp(0.11 * h, 0.12, 0.24), off = pr + r * 1.25, hx = Math.sin(yaw) * off, hz = Math.cos(yaw) * off;
      s.add(cyl(body, pr * 1.7, 0.03, 0, y - 0.015, 0, pr * 1.7, 14));                              // clamp collar
      s.add(rod(body, pr * 0.6, [0, y, 0], [hx * 0.85, y, hz * 0.85], 8));
      const hd = aim([hx, y, hz], u); hd.add(spotHead(body, lens, r, L)); s.add(hd);
    }
    return setLight(g, 0, yTopHead, 0, 800);
  },
};
register(SPOTFLOOR);

const READING = {
  type: 'reading-lamp', label: 'Reading floor lamp', category: 'Lighting', mount: 'floor',
  size: { w: 0.26, d: 0.42, h: 1.5 },
  colors: { body: '#f2f2f0' },
  build(size, opts) {
    // White pole on a round foot at the back, a straight horizontal arm reaching forward from an elbow at the top,
    // and a cylinder head hanging from the arm end, aimed down and a little forward.
    const g = new THREE.Group(), c = palette(READING, opts), { w, d, h } = size, body = powder(c.body, 0.55);
    const rb = w / 2, bt = clamp(0.012 * h, 0.01, 0.025), zp = -d / 2 + rb, pr = clamp(0.0086 * h, 0.006, 0.015);
    g.add(discBase(body, rb, bt, 0, zp));
    const ar = pr * 0.8, ya = h - ar * 1.6, r = clamp(0.2 * w, 0.025, 0.06), L = clamp(0.6 * w, 0.08, 0.18), tilt = 0.35;
    const u = [0, -Math.cos(tilt), Math.sin(tilt)], [, ey, ez] = cylExt(r, L, u), hz = d / 2 - ez, hy = ya - r * 0.6 - ey * 0.55;
    g.add(cyl(body, pr, ya - bt, 0, bt, zp, pr, 14));
    g.add(sphere(body, pr * 1.6, 0, ya - pr * 1.6, zp));                                            // elbow
    g.add(cyl(body, pr * 1.1, h - ya - pr * 0.2, 0, ya + pr * 0.2, zp, pr * 0.9, 12));               // top knob
    const ze = hz - u[2] * L * 0.15;
    g.add(rod(body, ar, [0, ya, zp], [0, ya, ze], 12));                                              // arm
    g.add(sphere(body, ar * 1.5, 0, ya - ar * 1.5, ze));
    const top = [0, hy - u[1] * L / 2, hz - u[2] * L / 2];
    g.add(rod(body, ar * 0.7, [0, ya, ze], top, 8));
    const hd = aim([0, hy, hz], u); hd.add(spotHead(body, opts.lens || '#cfcfcb', r, L)); g.add(hd);
    return setLight(g, 0, hy + u[1] * L / 2, hz + u[2] * L / 2, 600);
  },
};
register(READING);

// ───────────────────────────── cactus candelabra ─────────────────────────────

// Arms as fractions of the piece: x across the width from the trunk, j the height where the arm leaves the trunk,
// t the height of its bulb top. 'cactus5' is the owners' asymmetric five-light lamp; 'cactus3' a symmetric three-light one.
const CANDELABRA_ARMS = {
  cactus5: { trunk: 1, arms: [{ x: -0.53, j: 0.15, t: 0.73, z: 0.25 }, { x: -0.4, j: 0.31, t: 0.85, z: -0.3 }, { x: 0.11, j: 0.42, t: 0.67, z: 0.5 }, { x: 0.3, j: 0.18, t: 0.88, z: -0.2 }] },
  cactus3: { trunk: 1, arms: [{ x: -0.42, j: 0.3, t: 0.78 }, { x: 0.42, j: 0.3, t: 0.78 }] },
};
/** Low-poly ball (bulbs, knuckles): y is the bottom, like parts.sphere. */
const ball = (mat, r, x, y, z, sy = 1, ws = 14, hs = 9) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), mat); m.scale.y = sy; m.position.set(x, y + r * sy, z); return m; };

const CANDELABRA = {
  type: 'candelabra-lamp', label: 'Cactus candelabra lamp', category: 'Lighting', mount: 'surface',
  size: { w: 0.32, d: 0.12, h: 0.5 },
  colors: { body: '#b8923f' },
  styles: ['cactus5', 'cactus3'],
  build(size, opts) {
    // Saguaro candelabra in brushed brass: round stepped foot, a central trunk, side arms that leave the trunk and bend
    // up in a U to staggered heights, each tube capped by a socket cup and a small clear globe bulb.
    const g = new THREE.Group(), style = styleOf(CANDELABRA, opts), c = palette(CANDELABRA, opts), { w, d, h } = size, A = CANDELABRA_ARMS[style];
    const brass = M(c.body, { rough: 0.32, metal: 0.9 }), tr = clamp(0.0165 * h, 0.004, 0.014);
    const fr = d / 2, ft = clamp(0.025 * h, 0.008, 0.02);
    g.add(lathe(brass, [[0, 0], [fr - 0.002, 0], [fr, 0.002], [fr, ft * 0.55], [fr * 0.82, ft * 0.65], [fr * 0.78, ft], [tr * 1.8, ft], [tr * 1.6, ft * 1.6], [0, ft * 1.6]], 40));
    const gr = clamp(0.027 * h, 0.006, 0.022), cupH = gr * 0.8;
    const glass = M('#f4f1e8', { rough: 0.05, metal: 0.1, opacity: 0.5, emissive: GLOW, emissiveIntensity: 0.25 });
    const lamp = (x, z, top) => {                                                                    // top: bulb top height
      const yt = top - cupH - gr * 1.75;
      g.add(cyl(brass, tr * 1.15, cupH, x, yt - 0.001, z, tr * 1.35, 16));                          // socket cup
      g.add(ball(glass, gr, x, yt + cupH - gr * 0.25, z));                                           // globe bulb
      g.add(ball(bulb(), gr * 0.28, x, yt + cupH + gr * 0.45, z, 1.4, 8, 6));                       // filament glow
      return yt;
    };
    const yT = lamp(0, 0, A.trunk * h);
    g.add(cyl(brass, tr, yT - ft, 0, ft, 0, tr, 16));
    for (const a of A.arms) {
      // each arm's plane is turned a little about the trunk (a.z, radians) so the lamp reads in the round
      const xa = a.x * w, rr = Math.abs(xa), ca = Math.cos(a.z || 0), sa = Math.sin(a.z || 0), P = (u, y) => [u * ca, y, -u * sa];
      const yj = a.j * h, yt = lamp(xa * ca, -xa * sa, a.t * h), pts = [];
      for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.PI / 2; pts.push(P(xa * Math.sin(t), yj + rr * 0.9 * (1 - Math.cos(t)) - rr * 0.08 * Math.sin(2 * t))); }
      const yv = yj + rr * 0.9;
      if (yt > yv + 0.01) pts.push(P(xa, (yv + yt) / 2), P(xa, yt));
      g.add(pipe(brass, pts, tr, 40, 10));
    }
    return setLight(g, 0, A.trunk * h * 0.8, 0, 350);
  },
};
register(CANDELABRA);

// ───────────────────────────── baby-monitor floor stand ─────────────────────────────

const MONITOR = {
  type: 'monitor-stand', label: 'Baby monitor floor stand', category: 'Kids', mount: 'floor',
  size: { w: 0.3, d: 0.3, h: 1.04 },
  colors: { body: '#f2f2f0' },
  build(size, opts) {
    // Not a lamp (Nanit Pro camera on its floor stand): flat round white base, a thin segmented pole near the back,
    // bending forward at the top in a goose-neck to a round camera puck facing down, black glass face. No light.
    const g = new THREE.Group(), c = palette(MONITOR, opts), { w, d, h } = size, body = powder(c.body, 0.5);
    const s = roundGroup(g, w, w), bt = clamp(0.02 * h, 0.012, 0.03), pr = clamp(0.042 * w, 0.008, 0.016);
    const cr = 0.145 * w, ct = clamp(0.4 * cr * 2 * 0.5, 0.015, 0.03), reach = 0.67 * w, zp = w / 2 - cr - reach;
    s.add(discBase(body, w / 2, bt));
    s.add(cyl(body, pr * 2.2, 0.03, 0, bt, zp, pr * 1.6, 16));                                        // socket on the base
    const bendR = clamp(0.5 * reach, 0.05, 0.15), yb = h - pr - bendR, pts = [[0, bt + 0.02, zp], [0, yb * 0.5, zp], [0, yb, zp]];
    for (let i = 1; i <= 8; i++) { const a = i / 8 * Math.PI / 2; pts.push([0, yb + bendR * Math.sin(a), zp + bendR * (1 - Math.cos(a))]); }
    const zc = zp + reach, yc = h - pr - bendR * 0.55 - ct;
    pts.push([0, h - pr - bendR * 0.06, zp + bendR + (reach - bendR) * 0.6], [0, yc + ct + 0.006, zc]);
    s.add(pipe(body, pts, pr, 64, 12));
    const seam = M('#c9c9c6', { rough: 0.6 });
    for (const f of [0.34, 0.62]) s.add(cyl(seam, pr * 1.04, 0.002, 0, yb * f, zp, pr * 1.04, 14));      // segment joints
    s.add(bev(body, pr * 2.6, 0.035, pr * 2.6, 0, yb * 0.55, zp - pr * 0.4, 0.003));                    // cable clip
    const cam = new THREE.Group(); cam.position.set(0, yc, zc); cam.rotation.x = 0.12; s.add(cam);
    cam.add(lathe(body, [[0, 0], [cr * 0.92, 0], [cr, ct * 0.15], [cr, ct * 0.8], [cr * 0.85, ct], [0, ct]], 32));
    cam.add(cyl(M('#151515', { rough: 0.08, metal: 0.3, clearcoat: 1, clearcoatRough: 0.05 }), cr * 0.78, 0.002, 0, -0.0015, 0, cr * 0.78, 28));
    cam.add(cyl(M('#050505', { rough: 0.05 }), cr * 0.2, 0.002, 0, -0.0025, 0, cr * 0.2, 16));         // lens
    return g;
  },
};
register(MONITOR);
