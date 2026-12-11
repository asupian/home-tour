// Beds. Convention as in catalog.js: origin at the footprint centre, y = 0 at the floor, width X, depth Z,
// height Y, front +Z, metres. `bed`: length is the DEPTH, headboard at -Z. `kids-floor-bed` and `daybed` lie
// along X like a sofa, with the open / access side at the front (+Z).
import * as THREE from 'three';
import { register } from './catalog.js';
import { M, wood, fabric, box, rnd } from './parts.js';
import { clamp, lerp, tint, spans, chosen, bounds, soft, pad, block, pillow, place, leg, piping, button, bolster } from './seating.js';

const DARK = '#1f1d1c';
const HAS_DOM = typeof document !== 'undefined';
const texCache = new Map();
/** Cached canvas texture (browser only; null under node, where materials fall back to flat colour). */
function canvasTex(key, W, H, draw, repeat, color = true) {
  if (!HAS_DOM) return null;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  draw(c.getContext('2d'), W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  texCache.set(key, t);
  return t;
}
/** Long-pile faux fur: fine strand bump on a soft, very rough, sheeny white. */
function fur(color) {
  const bump = canvasTex('fur', 256, 256, (g, W, H) => {
    g.fillStyle = '#777'; g.fillRect(0, 0, W, H); const r = rnd(93);
    for (let i = 0; i < 2600; i++) { const x = r() * W, y = r() * H, l = 4 + r() * 12, a = r() * 6.3, v = r() < 0.5 ? 40 : 220; g.strokeStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.3})`; g.lineWidth = 0.8 + r() * 1.4; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.6 + 3, y + Math.sin(a) * l * 0.6, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  }, [3, 3], false);
  return M(color, { rough: 1, bumpMap: bump, bump: 3, sheen: 1, sheenRough: 0.8 });
}
/** Curly tuft alpha map for fur shells: each tuft's grey level is its pile height, so higher shells keep fewer, taller tufts. */
const tuftMap = () => canvasTex('tufts', 256, 256, (g, W, H) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H); const r = rnd(311); g.lineCap = 'round';
  for (let i = 0; i < 1300; i++) {
    const x = r() * W, y = r() * H, l = 9 + r() * 22, a = r() * 6.3, bend = (r() - 0.5) * 2.4, v = Math.round(60 + r() * 195);
    g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 2 + r() * 3.5; g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a + bend) * l * 0.7, y + Math.sin(a + bend) * l * 0.7, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
}, [3, 3], false);
/** Shaggy long-pile look for a baked mesh: `n` alpha-cut shells pushed out along the normals (drooping a little), each
 *  keeping only the taller tufts, a shade lighter toward the tips. Gives a ragged, tufted silhouette for ~n x the mesh's triangles. */
function furShells(mesh, color, len, n = 3) {
  const map = tuftMap(), out = [];
  if (!map) return out;
  for (let i = 1; i <= n; i++) {
    const f = i / n, geo = mesh.geometry.clone(), p = geo.attributes.position, nr = geo.attributes.normal;
    for (let j = 0; j < p.count; j++) p.setXYZ(j, p.getX(j) + nr.getX(j) * len * f, p.getY(j) + nr.getY(j) * len * f - len * 0.35 * f * f, p.getZ(j) + nr.getZ(j) * len * f);
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(tint(color, -0.3 * (1 - f) - 0.04)), roughness: 1, alphaMap: map, alphaTest: 0.12 + 0.62 * f, side: THREE.DoubleSide });
    const s = new THREE.Mesh(geo, m); s.position.copy(mesh.position); s.quaternion.copy(mesh.quaternion); s.scale.copy(mesh.scale); out.push(s);
  }
  return out;
}
/** Matte powder-coated steel (bed rails, feet). */
const steel = c => M(c, { rough: 0.55, metal: 0.45 });
/** Flat profile `pts` ([[x, y], ...] in the XY plane, closed) extruded `t` along +Z from z0, with a soft rounded edge. */
function slabXY(mat, pts, t, z0, e = 0.004, segs = 2, holes = []) {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const hp of holes) s.holes.push(new THREE.Path(hp.map(([x, y]) => new THREE.Vector2(x, y))));
  const b = Math.min(e, t / 2 - 1e-4);
  const geo = new THREE.ExtrudeGeometry(s, { depth: t - 2 * b, bevelEnabled: b > 1e-4, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: segs, curveSegments: 6 });
  geo.translate(0, 0, z0 + b);
  // world-scale planar UVs so the weave / grain has the same density as everywhere else
  const p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + p.getZ(i)) / 0.6, p.getY(i) / 0.6);
  return new THREE.Mesh(geo, mat);
}
/** Rectangle w x h (bottom at y0, centred on x = 0) with rounded TOP corners of radius r: [[x, y], ...]. */
function archRect(w, h, y0, r, k = 6) {
  const hw = w / 2, rr = Math.min(r, hw, h), pts = [[-hw, y0], [hw, y0]];
  for (let i = 0; i <= k; i++) { const a = i / k * Math.PI / 2; pts.push([hw - rr + rr * Math.cos(a), y0 + h - rr + rr * Math.sin(a)]); }
  for (let i = 0; i <= k; i++) { const a = Math.PI / 2 + i / k * Math.PI / 2; pts.push([-hw + rr + rr * Math.cos(a), y0 + h - rr + rr * Math.sin(a)]); }
  return pts;
}

/* ================================================================== bed == */
const BED = { frame: '#3b3b3d', bedding: '#f4f2ee' };
// upholstered / wood / none / wingback: staging looks. panel: plain tall upholstered slab with soft top corners and an
// inset welt line (owners' charcoal queen). low-wood: low timber headboard, dark top rail over a paler panel (owners' full bed).
const HEADBOARDS = ['upholstered', 'wood', 'none', 'wingback', 'panel', 'low-wood'];
register({
  type: 'bed', label: 'Bed (queen)', category: 'Beds', size: { w: 1.6, d: 2.15, h: 1.1 }, mount: 'floor', colors: BED,
  options: { headboard: HEADBOARDS, style: ['platform', 'surround', 'rail'], shams: ['plain', 'fur'], railFinish: ['metal', 'wood'], duvet: ['plain', 'soft'] },
  build({ w, d, h }, opts) {
    const g = new THREE.Group();
    const hb = HEADBOARDS.includes(opts.headboard) ? opts.headboard : 'upholstered', surround = opts.style === 'surround';
    // style 'rail': slim open frame (side rails ~3-4 in tall) on short legs, mattress dropped in; the duvet hangs over the rails
    const railed = opts.style === 'rail' && !surround, lowWood = hb === 'low-wood', woody = hb === 'wood' || lowWood;
    const frameC = woody ? (chosen(opts, BED, 'frame') || (lowWood ? '#7a5f45' : '#7a5a3c')) : opts.frame;
    const frameM = woody ? wood(frameC) : fabric(frameC, { rough: 1 });
    const linen = fabric(opts.bedding), sheet = fabric(tint(opts.bedding, -0.05)), dark = M(DARK, { rough: 0.6 });

    // mattress footprint and pillows
    const lip = surround ? clamp(w * 0.075, 0.04, 0.15) : clamp(w * 0.022, 0.01, 0.04);
    const mw = w - 2 * lip, nP = clamp(Math.round(mw / 0.78), 1, 4), cols = spans(-mw / 2, mw / 2, nP, 0.02);
    const pw = cols[0][1], pT = clamp(pw * 0.24, 0.05, 0.17);
    let matTop, pTall, backRow = null;
    if (hb === 'none') {                                              // no headboard: the propped pillows are the highest point
      pTall = clamp(Math.min(pw * 0.62, h * 0.5), 0.08, 0.48);
      backRow = cols.map(() => pillow(sheet, pw, pTall, pT, { tilt: 1.22 }));
      matTop = Math.max(h * 0.3, h - bounds(backRow[0]).getSize(new THREE.Vector3()).y + 0.012);
    } else {
      matTop = lowWood ? clamp(h * 0.62, 0.18, 0.7) : clamp(h * 0.5, 0.18, 0.62);   // a low headboard shows only ~14 in over the bed
      pTall = clamp(Math.min(pw * 0.62, (h - matTop) * (lowWood ? 1.05 : 0.82)), 0.08, 0.48);
    }
    let matT = clamp(matTop * 0.5, 0.06, 0.28);
    const hbT = hb === 'none' ? 0 : lowWood ? clamp(d * 0.022, 0.03, 0.05) : hb === 'panel' ? clamp(d * 0.042, 0.035, 0.1) : clamp(d * 0.04, 0.035, surround ? 0.14 : 0.09);
    const zHead = -d / 2 + hbT;

    // base: slim platform on recessed legs, or a deep upholstered surround sitting on the floor
    const zBase0 = hb === 'none' ? -d / 2 : -d / 2 + hbT * 0.5;
    let fTop, railTop = 0, railH = 0;
    if (railed) {
      const wd = (opts.railFinish || (lowWood ? 'wood' : 'metal')) === 'wood';
      const railC = typeof opts.rail === 'string' ? opts.rail : wd ? frameC : '#141416', railM = wd ? wood(railC) : steel(railC);
      const legH = wd ? clamp(matTop * 0.29, 0.06, 0.2) : clamp(matTop * 0.26, 0.06, 0.2);
      railH = wd ? clamp(matTop * 0.17, 0.05, 0.11) : clamp(matTop * 0.12, 0.04, 0.085);
      railTop = legH + railH;
      // a soft duvet's drape hangs to the very edge of the footprint, so tuck the rails in under it
      const ri = opts.duvet === 'soft' ? 0.04 : 0.004, rt = wd ? 0.026 : 0.03, z0 = zHead + 0.002, z1 = d / 2 - (ri - 0.004), len = z1 - z0, xr = w / 2 - ri - rt / 2;
      for (const sx of [-1, 1]) g.add(soft(railM, rt, railH, len, 0.003, sx * xr, legH, (z0 + z1) / 2, 1));            // side rails
      g.add(soft(railM, w - 0.008, railH, rt, 0.003, 0, legH, z1 - rt / 2, 1));                                          // foot rail
      g.add(soft(railM, w - 0.008 - 2 * rt, railH * 0.8, rt, 0.003, 0, legH + railH * 0.2, z0 + rt / 2, 1));            // head rail
      g.add(block(dark, w - 0.06, 0.02, len - 0.06, 0, railTop - 0.05, (z0 + z1) / 2));                                  // slat deck
      // legs: four corners, a pair mid-way down the sides, one under the centre rail
      const lr = wd ? 0.02 : 0.019, legM = wd ? railM : steel(railC), xs = w / 2 - ri - (wd ? lr + 0.01 : rt / 2);
      const spots = [[-xs, z1 - lr - 0.005], [xs, z1 - lr - 0.005], [-xs, (z0 + z1) / 2], [xs, (z0 + z1) / 2], [0, (z0 + z1) / 2]];
      if (!lowWood) spots.push([-xs, z0 + lr + 0.01], [xs, z0 + lr + 0.01]);                                            // the low-wood posts are the head legs
      for (const [x, z] of spots) {
        if (x === 0) { g.add(block(railM, 0.03, railH * 0.6, len - 0.04, 0, legH + railH * 0.2, (z0 + z1) / 2)); g.add(leg(legM, [0, 0, z], [0, legH + railH * 0.25, z], lr * 0.8, lr * 0.8, { square: true })); continue; }
        g.add(wd ? leg(legM, [x, 0, z], [x, legH + 0.01, z], lr * 0.62, lr, { square: true }) : leg(legM, [x, 0, z], [x, legH + 0.01, z], lr, lr, { square: true }));
      }
      // the mattress drops ~1.5 in into the frame, so whatever is above that is mattress
      matT = clamp(matTop - (railTop - 0.035), 0.08, 0.5);
      fTop = railTop;
    } else if (surround) {
      const plinth = clamp(h * 0.012, 0.006, 0.014), len = d / 2 - zBase0;
      fTop = matTop - matT * 0.45;
      g.add(soft(frameM, w, fTop - plinth, len, clamp((fTop - plinth) * 0.3, 0.015, 0.07), 0, plinth, zBase0 + len / 2, 3));
      g.add(box(dark, w - 0.1, plinth, len - 0.1, 0, 0, zBase0 + len / 2));
    } else {
      const legH = clamp(matTop * 0.24, 0.02, 0.14), edge = clamp(w * 0.012, 0.006, 0.02), len = d / 2 - edge - zBase0;
      fTop = matTop - matT + Math.min(0.03, matT * 0.2);
      g.add(soft(frameM, w - 2 * edge, fTop - legH, len, Math.min(0.02, (fTop - legH) * 0.3), 0, legH, zBase0 + len / 2));
      const lr = clamp(w * 0.014, 0.012, 0.026), inX = clamp(w * 0.06, 0.04, 0.1), inZ = clamp(d * 0.05, 0.04, 0.12), legMat = woody ? frameM : dark;
      const xsL = w > 1.3 ? [-1, 0, 1] : [-1, 1], zsL = d > 1.6 ? [0, 0.5, 1] : [0, 1];
      for (const sx of xsL) for (const tz of zsL) {
        if (sx === 0 && tz !== 0.5 && zsL.length === 3) continue;                          // centre support only mid-span
        const x = sx * (w / 2 - edge - inX), z = lerp(zBase0 + inZ, d / 2 - edge - inZ, tz);
        g.add(leg(legMat, [x, 0, z], [x, legH + 0.01, z], lr * 0.78, lr, { square: woody }));
      }
    }

    // headboard
    if (hb === 'panel') {
      // one plain upholstered slab, softly rounded top corners, a welt line set ~1.5 in in from the edge, on two dark feet
      const y0 = railed ? Math.max(0.03, railTop - railH - 0.06) : 0.03, r = clamp(w * 0.05, 0.03, 0.09), e = Math.min(0.018, hbT * 0.3);
      g.add(slabXY(fabric(frameC, { rough: 1, sheen: 0.3, sheenRough: 0.8 }), archRect(w, h - y0, y0, r), hbT, -d / 2, e, 3));   // low sheen keeps a dark weave dark
      const ins = clamp(w * 0.024, 0.02, 0.045), wt = 0.005, yw = Math.max(y0 + ins, matTop - 0.02);
      const outer = archRect(w - 2 * ins, h - ins - yw, yw, Math.max(0.01, r - ins * 0.6)), inner = archRect(w - 2 * ins - 2 * wt, h - ins - yw - wt, yw, Math.max(0.008, r - ins * 0.6 - wt));
      inner.reverse();
      g.add(slabXY(fabric(tint(frameC, -0.18), { rough: 1 }), outer, 0.004, -d / 2 + hbT - 0.0015, 0.0012, 1, [inner]));
      for (const sx of [-1, 1]) g.add(block(steel('#141416'), 0.04, y0 + 0.01, hbT * 0.6, sx * (w / 2 - 0.06), 0, -d / 2 + hbT / 2));
    } else if (lowWood) {
      // two square posts running to the floor (they are the head legs), a dark top rail, a paler inset panel, a lower rail
      const postW = clamp(w * 0.03, 0.035, 0.05), capH = clamp(h * 0.08, 0.05, 0.09), zc = -d / 2 + hbT / 2;
      for (const sx of [-1, 1]) g.add(soft(frameM, postW, h - 0.004, hbT, 0.004, sx * (w / 2 - postW / 2), 0, zc, 1));
      g.add(soft(frameM, w - 2 * postW + 0.006, capH, hbT * 0.92, 0.005, 0, h - capH, zc, 1));
      const yLow = Math.max(0.04, (railed ? railTop : fTop) - 0.04), lowH = clamp(h * 0.07, 0.04, 0.08);
      g.add(soft(frameM, w - 2 * postW + 0.006, lowH, hbT * 0.85, 0.004, 0, yLow, zc, 1));
      const panelC = typeof opts.panel === 'string' ? opts.panel : '#c9b9a4';
      g.add((block(wood(panelC), w - 2 * postW + 0.004, h - capH - yLow - lowH + 0.004, hbT * 0.45, 0, yLow + lowH - 0.002, zc - hbT * 0.12)));
    } else if (hb === 'upholstered' || hb === 'wingback') {
      const y0 = 0, wing = hb === 'wingback', wingT = wing ? clamp(w * 0.045, 0.035, 0.09) : 0, slabW = w - 2 * wingT + (wing ? 0.02 : 0);
      g.add(soft(frameM, slabW, h - y0, hbT, Math.min(hbT * 0.42, surround ? 0.06 : 0.04), 0, y0, -d / 2 + hbT / 2, surround ? 3 : 2));
      const visH = h - matTop;
      if (wing) {
        const wingD = Math.min(clamp(d * 0.11, 0.1, 0.28), d * 0.4);
        for (const sx of [-1, 1]) {
          g.add(pad(frameM, wingT, h - y0, wingD, { r: wingT * 0.42, k: 2, my: 2, mz: 2, shape: (p, u, v, t) => { p.z -= wingD * 0.34 * ((v + 1) / 2) * Math.pow((t + 1) / 2, 2); } },
            sx * (w / 2 - wingT / 2), y0, -d / 2 + wingD / 2));
        }
        // deep-buttoned panel, diamond pattern
        const rows = clamp(Math.round((visH - 0.12) / 0.17), 1, 3), nCol = clamp(Math.round((slabW - 0.1) / 0.21), 2, 7), br = clamp(w * 0.008, 0.006, 0.013);
        for (let r = 0; r < rows; r++) {
          const y = matTop + visH * (0.36 + (rows > 1 ? (0.5 * r) / (rows - 1) : 0.25)), odd = r % 2, n = nCol - odd;
          for (const [x] of spans(-slabW / 2 + 0.05, slabW / 2 - 0.05, nCol, 0).slice(0, n)) g.add(button(frameM, br, x + (odd ? (slabW - 0.1) / nCol / 2 : 0), y, zHead + br * 0.1, 'z'));
        }
      } else {
        // tailored vertical panels standing slightly proud of the slab
        const nPan = clamp(Math.round(w / 0.55), 1, 5), mar = clamp(w * 0.03, 0.02, 0.06), pt = Math.min(0.024, hbT * 0.5);
        const py0 = Math.max(0.02, matTop - Math.min(0.08, matTop * 0.3)), ph = h - mar - py0;
        if (ph > 0.06) for (const [x, pwid] of spans(-w / 2 + mar, w / 2 - mar, nPan, clamp(w * 0.008, 0.005, 0.014))) g.add(soft(frameM, pwid, ph, pt, pt * 0.48, x, py0, zHead + pt * 0.12, 1));
      }
    } else if (woody) {
      const postW = clamp(w * 0.032, 0.03, 0.06), capH = clamp(h * 0.035, 0.02, 0.04), groove = M(tint(frameC, -0.4), { rough: 0.8 });
      for (const sx of [-1, 1]) g.add(soft(frameM, postW, h - capH + 0.004, hbT * 0.9, 0.005, sx * (w / 2 - postW / 2), 0, -d / 2 + hbT / 2, 1));
      g.add(soft(frameM, w, capH, hbT, Math.min(0.01, capH * 0.4), 0, h - capH, -d / 2 + hbT / 2, 1));
      const y0 = Math.max(0.04, fTop - 0.06), panelH = h - capH - y0 + 0.004, pT = hbT * 0.5, zP = -d / 2 + hbT * 0.5;
      g.add(soft(frameM, w - 2 * postW + 0.01, panelH, pT, 0.004, 0, y0, zP, 1));
      const planks = clamp(Math.round((h - capH - matTop) / 0.15), 1, 6);
      for (let i = 1; i < planks; i++) g.add(box(groove, w - 2 * postW - 0.004, 0.004, 0.003, 0, lerp(matTop, h - capH, i / planks), zP + pT / 2));
    }

    // mattress, duvet with a turned-down band, pillows
    const mz0 = zHead + 0.004, mz1 = surround ? d / 2 - lip : d / 2 - clamp(d * 0.016, 0.01, 0.035), ml = mz1 - mz0;
    g.add(pad(sheet, mw, matT, ml, { r: clamp(matT * 0.22, 0.012, 0.06), k: 2, mx: 2, mz: 2, crown: Math.min(0.008, matT * 0.06) }, 0, matTop - matT, (mz0 + mz1) / 2));
    const dT = clamp(matT * 0.16, 0.015, 0.045);
    const drop = surround ? Math.min(matT * 0.3, matTop - fTop - 0.004) : railed ? matTop - railTop + railH * 0.55 : clamp(matT * 0.82, 0.03, 0.24);
    const dz0 = mz0 + ml * (railed ? 0.2 : 0.27), dz1 = surround ? mz1 + Math.min(0.012, lip * 0.2) : d / 2, dw = surround ? mw + Math.min(0.03, lip * 0.4) : w, dl = dz1 - dz0;
    // a railed bed's duvet hangs well down the sides: give the drop soft vertical folds that open toward the hem
    const fold = railed ? Math.min(0.012, drop * 0.05) : 0;
    if (opts.duvet === 'soft') {
      // owners' queen: a lofty duvet with a fat rounded shoulder, a drape that flares and folds toward the hem, foot
      // corners that hang lower than the sides, and a gently rumpled top; no turned-down band
      const H = drop + dT, R = Math.min(0.085, H * 0.42), cd = Math.min(0.05, drop * 0.3), fl = Math.min(0.012, drop * 0.05), fo = Math.min(0.008, drop * 0.04);
      const sm = (a, b, x) => { const q = clamp((x - a) / (b - a), 0, 1); return q * q * (3 - 2 * q); };
      g.add(pad(linen, dw, H + cd, dl, { r: R, k: 3, mx: 12, mz: 14, my: 3, crown: Math.min(0.03, dT * 0.8),
        shape: (p, u, v, t) => {
          if (t > 0) p.y += dT * 0.45 * t * (0.55 * Math.sin(u * 4.3 + 0.6) * Math.cos(v * 3.1 - 0.4) + 0.45 * Math.sin(u * 9.7 + v * 7.3));
          const hang = Math.pow(clamp((0.55 - t) / 1.55, 0, 1), 1.3), side = sm(0.82, 1, Math.abs(u)), foot = sm(0.82, 1, v);
          p.x += Math.sign(u) * side * hang * (fl + fo * Math.sin(v * 11.3 + u * 2.1));
          p.z += foot * hang * (fl + fo * Math.sin(u * 9.7 + 0.8));
          if (t < 0) p.y -= cd * side * foot * -t;
        } }, 0, matTop - drop - cd, (dz0 + dz1) / 2));
    } else {
    g.add(pad(linen, dw, drop + dT, dl, { r: railed ? Math.min(0.05, drop * 0.25) : Math.min(0.035, dT * 0.9), k: 2, mx: railed ? 12 : 4, mz: railed ? 16 : 6, my: railed ? 2 : 1, crown: Math.min(0.018, dT * 0.5),
      shape: (p, u, v, t) => {
        if (t > 0) p.y += dT * 0.14 * t * Math.sin(u * 5.3 + 0.6) * Math.cos(v * 4.1 - 0.4);
        if (fold && t < 0.6) {
          const k = Math.pow((0.6 - t) / 1.6, 1.4);
          if (Math.abs(u) > 0.9) p.x += Math.sign(u) * fold * k * (0.6 + Math.sin(v * 13.7 + u * 2.1));
          if (v > 0.9) p.z += fold * k * (0.6 + Math.sin(u * 11.3 + 0.8));
          if (t < -0.85) p.y += fold * 0.8 * Math.sin(u * 9.1 + v * 12.7);
        }
      } }, 0, matTop - drop, (dz0 + dz1) / 2));
    const bandD = clamp(d * 0.13, 0.08, 0.3), bandT = clamp(dT * 0.8, 0.012, 0.034);
    g.add(soft(linen, dw - 0.012, bandT, bandD, bandT * 0.48, 0, matTop + dT - bandT * 0.45, dz0 + bandD / 2 + 0.012));
    }

    if (hb === 'none') {
      let zFront = 0;
      backRow.forEach((p, i) => { g.add(place(p, { x: cols[i][0], maxY: h, minZ: -d / 2 + Math.min(0.03, d * 0.015) })); zFront = bounds(p).max.z; });
      for (const [x] of cols) g.add(place(pillow(linen, pw * 0.96, pTall * 0.92, pT, { tilt: 1.5 }), { x, minY: matTop - 0.008, minZ: zFront - pT * 0.5 }));
    } else {
      const furry = opts.shams === 'fur', shamM = furry ? fur(tint(opts.bedding, -0.28)) : linen;
      for (const [x] of cols) {
        g.add(place(pillow(sheet, pw, pTall, pT, { tilt: 0.36 }), { x, minY: matTop - 0.012, minZ: zHead + 0.004 }));
        // faux-fur shams: squarer, plumper, with a lumpy pile
        const lump = furry ? { geo: { shape: (p, u, v, t) => { p.y += pT * 0.06 * Math.sin(u * 7.1 + v * 3.3) * Math.cos(v * 6.2 - u * 2.1) * (Math.abs(t) > 0.2 ? 1 : 0.3); } } } : {};
        const sw = furry ? Math.min(pw * 0.9, pTall * 1.05) : pw * 0.95, st = furry ? pT * 1.25 : pT;
        const sham = place(pillow(shamM, sw, pTall * 0.9, st, { tilt: furry ? 0.42 : 0.62, ...lump }), { x, minY: matTop - 0.01, minZ: zHead + pT * 1.1 });
        g.add(sham);
        // fur shells cost the sham's triangles once per shell: keep them all under ~1.8k so wide beds stay in budget
        const shamTris = sham.geometry.index ? sham.geometry.index.count / 3 : 288, nSh = clamp(Math.floor(1800 / (cols.length * shamTris)), 1, 3);
        if (furry) for (const sh of furShells(sham, tint(opts.bedding, 0.25), clamp(st * 0.3, 0.012, 0.035), nSh)) g.add(sh);
      }
    }
    return g;
  },
});

/* ================================================================== Montessori floor bed == */
const KIDS = { frame: '#d9b47c', bedding: '#f4f2ee', quilt: '#c44a3d' };
register({
  type: 'kids-floor-bed', label: 'Kids floor bed (Montessori)', category: 'Beds', size: { w: 2.02, d: 1.08, h: 0.46 }, mount: 'floor', colors: KIDS,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), s = opts.opening === 'left' ? -1 : 1;
    const pine = wood(opts.frame), sheet = fabric(opts.bedding), quiltM = fabric(opts.quilt, { rough: 0.9 });
    const post = clamp(Math.min(w, d) * 0.045, 0.02, 0.05), br = Math.min(0.005, post * 0.12);
    const boardH = clamp(h * 0.26, 0.04, 0.13), boardT = clamp(post * 0.45, 0.012, 0.022), railH = clamp(h * 0.08, 0.02, 0.038), railT = clamp(post * 0.5, 0.012, 0.024);
    const yRail = h - railH, slatW = clamp(w * 0.016, 0.022, 0.036), slatT = clamp(post * 0.3, 0.008, 0.014);
    const xP = w / 2 - post / 2, zP = d / 2 - post / 2, gapW = Math.min(clamp(w * 0.4, 0.3, 0.9), w * 0.45);   // entry gap, ~32 in on a twin
    const xGap = s * (w / 2 - post - gapW - post / 2);                       // post that closes the front rail; the opening is beyond it

    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(soft(pine, post, h, post, br, sx * xP, 0, sz * zP, 1));
    g.add(soft(pine, post, h, post, br, xGap, 0, zP, 1));
    // runs: [from, to, fixed coordinate, axis] — rail + slats between the posts; base boards go all the way round
    const runs = [
      { a: -w / 2 + post, b: w / 2 - post, at: -zP, axis: 'x' },
      { a: -d / 2 + post, b: d / 2 - post, at: -xP, axis: 'z' },
      { a: -d / 2 + post, b: d / 2 - post, at: xP, axis: 'z' },
      { a: Math.min(-s * (w / 2 - post), xGap - s * post / 2), b: Math.max(-s * (w / 2 - post), xGap - s * post / 2), at: zP, axis: 'x' },
    ];
    const along = (run, c, len, hgt, thick, y) => (run.axis === 'x' ? soft(pine, len, hgt, thick, 0.003, c, y, run.at, 1) : soft(pine, thick, hgt, len, 0.003, run.at, y, c, 1));
    for (const run of runs) {
      const len = run.b - run.a, mid = (run.a + run.b) / 2;
      g.add(along(run, mid, len + 0.006, railH, railT, yRail));
      const n = Math.max(1, Math.round(len / 0.12) - 1);                     // ~1.25 in slats, ~3.5 in gaps
      for (let i = 1; i <= n; i++) {
        const c = lerp(run.a, run.b, i / (n + 1)), y0 = boardH - 0.012, hgt = yRail + 0.004 - y0;
        g.add(run.axis === 'x' ? block(pine, slatW, hgt, slatT, c, y0, run.at) : block(pine, slatT, hgt, slatW, run.at, y0, c));
      }
    }
    g.add(soft(pine, w - 2 * post + 0.006, boardH, boardT, 0.003, 0, 0, -zP, 1));
    g.add(soft(pine, w - 2 * post + 0.006, boardH, boardT, 0.003, 0, 0, zP, 1));
    for (const sx of [-1, 1]) g.add(soft(pine, boardT, boardH, d - 2 * post + 0.006, 0.003, sx * xP, 0, 0, 1));

    // slatted deck, mattress, patchwork quilt; pillows and a folded blanket at the head, the end away from the opening
    const inW = w - 2 * post - 0.02, inD = d - 2 * post - 0.02, deckY = clamp(h * 0.06, 0.01, 0.03), matT = clamp(h * 0.42, 0.05, 0.19);
    g.add(block(pine, inW + 0.01, 0.012, inD + 0.01, 0, deckY - 0.012, 0));
    g.add(pad(sheet, inW, matT, inD, { r: Math.min(0.04, matT * 0.3), k: 2, mx: 2, mz: 2, crown: Math.min(0.008, matT * 0.08) }, 0, deckY, 0));
    const top = deckY + matT, qw = inW * 0.66, qd = inD - 0.01, qT = clamp(matT * 0.25, 0.012, 0.035), qx = s * (inW / 2 - qw / 2 - inW * 0.07);
    // patchwork quilt: one canvas map of muted cotton squares (flat colour under node), draped over the room-side edge
    const qMap = canvasTex('patch3' + opts.quilt, 256, 256, (c, W, H) => {
      // deep, busy cotton print as in the photo: mostly reds and maroons, dark teal, navy, olive and ochre, little cream
      const Q = opts.quilt, pal = [Q, Q, Q, tint(Q, -0.35), tint(Q, -0.5), '#cfc2a6', '#1f4f54', '#9a6c26', '#1c2944', '#3a4f2e', '#5a1820', tint(Q, 0.12)], r = rnd(71), n = 5, q = W / n, pick = () => pal[Math.floor(r() * pal.length)];
      // ~12 cm blocks, each pieced from a 3 x 3 grid of squares and half-square triangles
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const bg = pick(), fg = pick(), e = q / 3;
        c.fillStyle = bg; c.fillRect(i * q, j * q, q, q);
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
          const x = i * q + a * e, y = j * q + b * e, k = r();
          c.fillStyle = (a + b) % 2 ? fg : r() < 0.5 ? bg : pick();
          if (k < 0.45) c.fillRect(x, y, e, e); else if (k < 0.8) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + e, y + e); c.lineTo(x, y + e); c.fill(); }
        }
      }
      for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '20,10,10' : '235,225,205'},${0.12 + r() * 0.2})`; c.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 3); }   // small print
      c.strokeStyle = 'rgba(220,205,180,0.3)'; c.lineWidth = 1.2;
      for (let i = 0; i <= n; i++) { c.beginPath(); c.moveTo(i * q, 0); c.lineTo(i * q, H); c.stroke(); c.beginPath(); c.moveTo(0, i * q); c.lineTo(W, i * q); c.stroke(); }
    }, [1, 1]);
    const patch = qMap ? M('#e4e0dc', { rough: 1, map: qMap, sheen: 0.12, sheenRough: 0.8 }) : quiltM;
    g.add(pad(patch, qw, qT + 0.02, qd, { r: Math.min(0.012, qT * 0.45), k: 2, mx: 6, mz: 4, shape: (p, u, v, t) => { if (t > 0) p.y += qT * 0.25 * Math.sin(u * 6.1 + 1.2) * Math.cos(v * 5.3); } }, qx, top - 0.02, 0));
    g.add(soft(patch, qw, matT * 0.75, 0.008, 0.003, qx, top - matT * 0.75, inD / 2 + 0.004, 1));
    const pwid = Math.min(inD * 0.46, 0.5), pdep = Math.min(0.32, inW * 0.16), pth = clamp(matT * 0.7, 0.04, 0.11), xh = -s * (inW / 2 - pdep / 2 - 0.02);
    g.add(place(pillow(sheet, pwid, pdep, pth, { tilt: Math.PI / 2 - 0.06, yaw: Math.PI / 2 + 0.05 }), { x: xh, minY: top - 0.008, z: -inD / 2 + pwid / 2 + 0.01 }));
    g.add(place(pillow(fabric(tint(opts.bedding, -0.02)), pwid * 0.9, pdep * 0.95, pth * 0.9, { tilt: Math.PI / 2 - 0.1, yaw: Math.PI / 2 - 0.08 }), { x: xh + s * 0.02, minY: top - 0.008, z: inD / 2 - pwid * 0.45 - 0.02 }));
    const bw = Math.min(0.3, inW * 0.15), bx = xh + s * (pdep / 2 + bw / 2 + 0.03);
    g.add(soft(fabric('#2f4a6b'), bw, 0.035, Math.min(0.32, inD * 0.34), 0.012, bx, top + qT - 0.004, -inD * 0.12, 2));   // folded blanket
    return g;
  },
});

/* ================================================================== daybed == */
const DAYBED = { fabric: '#d8d2c6', legs: '#6b4a32' };
register({
  type: 'daybed', label: 'Daybed', category: 'Beds', size: { w: 2.05, d: 0.95, h: 0.8 }, mount: 'floor', colors: DAYBED,
  build({ w, d, h }, opts) {
    const g = new THREE.Group();
    const fab = fabric(opts.fabric), light = fabric(tint(opts.fabric, 0.3)), welt = fabric(tint(opts.fabric, -0.15)), legM = wood(opts.legs);
    const legH = clamp(h * 0.17, 0.03, 0.14), panelT = clamp(d * 0.075, 0.04, 0.085), deckH = clamp(h * 0.16, 0.05, 0.13);
    const matT = clamp(h * 0.22, 0.06, 0.19), seatTop = legH + deckH + matT - 0.01, armTop = Math.max(seatTop + 0.05, h * 0.9);
    const pr = Math.min(panelT * 0.42, 0.035), innerW = w - 2 * panelT, innerD = d - panelT;

    g.add(soft(fab, w, h - legH, panelT, pr, 0, legH, -d / 2 + panelT / 2));                                        // back panel
    for (const sx of [-1, 1]) g.add(soft(fab, panelT, armTop - legH, innerD + 0.01, pr, sx * (w / 2 - panelT / 2), legH, panelT / 2 - 0.005));
    g.add(soft(fab, innerW + 0.01, deckH, innerD - 0.004, 0.015, 0, legH, panelT / 2 - 0.004, 1));
    const mw = innerW - 0.012, md = innerD - 0.012, mr = Math.min(matT * 0.3, 0.045), crown = Math.min(0.012, matT * 0.1), zM = panelT / 2;
    g.add(pad(light, mw, matT, md, { r: mr, k: 2, mx: 4, mz: 2, crown }, 0, seatTop - matT, zM));
    g.add(piping(welt, mw - mr * 0.55, md - mr * 0.55, seatTop - crown - mr * 0.28, { z: zM, corner: mr }));
    g.add(piping(welt, mw - mr * 0.55, md - mr * 0.55, seatTop - matT + mr * 0.28, { z: zM, corner: mr }));

    // bolsters against the arms, loose cushions along the back
    const br = clamp((armTop - seatTop) * 0.42, 0.03, 0.1), bLen = md * 0.9;
    if (armTop - seatTop > 0.07) for (const sx of [-1, 1]) {
      const b = bolster(light, br, bLen, 'z');
      b.position.set(sx * (innerW / 2 - br - 0.004), seatTop + br - 0.008, zM);
      g.add(b);
    }
    const span = innerW - 4 * br - 0.04, ph = clamp((h - seatTop) * 0.95, 0.08, 0.46), n = clamp(Math.round(span / 0.58), 1, 6), pt = clamp(ph * 0.3, 0.05, 0.14);
    if (span > 0.2) for (const [x, cw] of spans(-span / 2, span / 2, n, 0.02)) {
      g.add(place(pillow(fab, Math.min(cw, ph * 1.25), ph, pt, { tilt: 0.3 }), { x, minY: seatTop - 0.012, minZ: -d / 2 + panelT - 0.004 }));
    }

    const lr = clamp(w * 0.01, 0.012, 0.021), inset = clamp(w * 0.03, 0.035, 0.08), splay = Math.min(0.025, legH * 0.22);
    for (const sx of (w > 1.7 ? [-1, 0, 1] : [-1, 1])) for (const sz of [-1, 1]) {
      g.add(leg(legM, [sx * (w / 2 - inset), 0, sz * (d / 2 - inset)], [sx * (w / 2 - inset - splay), legH + 0.01, sz * (d / 2 - inset - splay)], lr * 0.6, lr));
    }
    return g;
  },
});
