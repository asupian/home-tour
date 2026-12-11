// Trees and surroundings. The listing's real trees (data/trees.json) are modelled — trunk, limbs and leaf clusters shaped to each
// tree's measured height and spread, coloured from the photos — and cast sun shadows. The view out (data/surround.json) is modelled
// ground and the measured street frontage (frontage.js) near the house, with the main-deck 360° photo projected from where it was
// taken onto modelled far terrain, so the valley, Oakland and the bay sit at their true bearings. Neighbouring houses are plain massing
// and the hillside is instanced trees (neighbors.js); where the deck photo shows them, the photo wins (on a flat backdrop at the
// east house's distance). Trees and the measured skyline count
// in sun hours. Everything here can be hidden at once ("Trees and surroundings" in Layers).
import * as THREE from 'three';
import { terrainHeight } from './site.js';
import { pointInPolygon } from './geom.js';
import { buildStreet, streetZ } from './frontage.js';
import { buildNeighbors } from './neighbors.js';
import { FOCUS_U, focusMaterial, createFocus } from './focus.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

// The ambient-occlusion pass redraws the scene solid (no alpha test, no discard): the photo backdrop and leaf cards would come out
// as black sheets and halos. Objects registered here sit out its depth/normal renders.
// AO_OFF_AT_PANO: solid objects that dissolve where the deck photo shows (neighbours, hillside trees). They take part in AO (left
// out, they were shaded with the creases of the hill behind them), except with the camera by the deck, where the photo stands in.
const NO_AO = new Set(), AO_OFF_AT_PANO = new Set(), PANO_AT = { p: null };
if (GTAOPass && !GTAOPass.prototype.__sceneryNoAO) {
  const orig = GTAOPass.prototype._renderOverride;
  GTAOPass.prototype._renderOverride = function (...args) { const hid = [], atPano = PANO_AT.p && this.camera && this.camera.position.distanceTo(PANO_AT.p) < 6;
    for (const o of atPano ? [...NO_AO, ...AO_OFF_AT_PANO] : NO_AO) if (o.visible) { o.visible = false; hid.push(o); } try { return orig.apply(this, args); } finally { for (const o of hid) o.visible = true; } };
  GTAOPass.prototype.__sceneryNoAO = true;
}

const RAD = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerpTable = (tab, x) => { if (x <= tab[0][0]) return tab[0][1]; for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [x0, y0] = tab[i - 1], [x1, y1] = tab[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return tab[tab.length - 1][1]; };
const P = (x, y, z) => new THREE.Vector3(x, z, -y);            // plan (x, y, height) -> three.js world

export function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
export function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; }

/** Compass bearing (degrees) of a plan direction, given the bearing of plan +y. */
export const bearingOf = (dx, dy, bearingDeg) => (((bearingDeg + Math.atan2(dx, dy) / RAD) % 360) + 360) % 360;

/** Panorama pixel (column, row) seen in plan direction (dx, dy, up). */
export function panoPixel(pano, dx, dy, up) {
  const rel = Math.atan2(dx, dy), el = Math.atan2(up, Math.hypot(dx, dy));
  let col = pano.plusYCol + rel / (2 * Math.PI) * pano.width; col = ((col % pano.width) + pano.width) % pano.width;
  return { col, row: (0.5 - el / Math.PI) * pano.height };
}

/** Skyline elevation (degrees) at a compass bearing from the measured profile, or null where the panorama does not see. */
export function horizonAt(profile, bearing) {
  if (!profile || !profile.length) return null;
  const b = ((bearing % 360) + 360) % 360, lo = profile[0][0], hi = profile[profile.length - 1][0];
  if (b < lo - 2 || b > hi + 2) return null;
  return lerpTable(profile, b);
}

/** Ground height (relative to the main floor) of the modelled terrain near the house. carve: [{poly, z}] — under decks and inside
 *  the house the ground is kept below z (the lower floors are dug into the slope). */
// beyond the far shoulder the ground stays just under it for 2 m, then rises: a ground triangle spanning the shoulder's edge
// must not cut up through it (it showed as a toothed edge along the street)
// Across the street the ground rises at the measured grade (u.rise) next to the road and eases off into a hill about u.hill m above it
// (it used to rise straight on to 240 m: a bare wall seen from the deck and the sides).
const uphillZ = (u, y) => { const d = Math.max(0, u.streetY[0] - 2 - y), H = u.hill || 130; return u.streetZ - 0.04 + H * (1 - Math.exp(-d * u.rise / H)); };
export function groundZ(site, sur, x, y, carve = null) {
  const u = sur.terrain.uphill, sz = streetZ(site, y); let z;
  if (sz !== null) z = sz - 0.04;                                         // just under the gravel and asphalt
  else if (y < u.streetY[1]) z = uphillZ(u, y);
  else z = terrainHeight(site, y, x) - (y < 0 ? 0.12 : 0.04);   // just under paving, patio and deck footings
  if (carve) for (const c of carve) if (z > c.z && (pointInPolygon([x, y], c.poly) || pointInPolygon([x + 0.6, y], c.poly) || pointInPolygon([x - 0.6, y], c.poly) || pointInPolygon([x, y + 0.6], c.poly) || pointInPolygon([x, y - 0.6], c.poly))) z = c.z;
  return z;
}

/** Ground height anywhere: the near terrain, blending past 45 m into the far model — rising uphill across the street, falling downhill
 *  along the valley profile measured from the panorama camera. */
export function surroundZ(site, sur, x, y, carve = null) {
  const r = Math.hypot(x, y), near = groundZ(site, sur, x, y, carve);
  if (r < 45) return near;
  // The street is level along plan x, so the hillside's contours run along x: the far ground follows the slope by y alone (uphill
  // across the street, the valley profile downhill). It used to fall away by distance from the deck, 35 m down at 80 m to either
  // side, which stood the land across the street up as a cliff. Out past 45 m, slow ridges and gullies (up to +/-22 m, growing with
  // distance) so the hill does not read as one plane.
  const u = sur.terrain.uphill, cam = sur.pano.camera, valley = lerpTable(sur.far.ground, Math.max(0, y - cam[1])) - 1.2;
  // (relief only up the hill: downhill the deck photo is projected onto this ground, and bumps there poked through it)
  const s = smooth(4, -20, y), relief = smooth(-10, -40, y) * ((valueNoise(x, y, 140, 21) - 0.5) * 2 * Math.min(22, (r - 45) * 0.06) + (valueNoise(x, y, 47, 23) - 0.5) * Math.min(6, (r - 45) * 0.03));
  const far = uphillZ(u, y) * s + valley * (1 - s) + relief;
  const k = smooth(45, 85, r); return near * (1 - k) + far * k;
}

/** Distance from the panorama camera to the modelled surface along plan direction (dx, dy) at elevation el (radians). */
export function panoDepth(site, sur, dx, dy, el) {
  const cam = sur.pano.camera, bearing = bearingOf(dx, dy, sur.bearingDeg), wall = Math.min(3200, lerpTable(sur.far.farWall, bearing));
  const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, t = Math.tan(el), lift = r => 0.5 + 0.004 * r;   // a little above the modelled ground, so the photo wins
  if (el >= 0) return wall / Math.cos(el);
  let prev = 0;
  for (let r = 0.5; r < wall; r = r < 20 ? r + 0.5 : r < 120 ? r + 2 : r < 1500 ? r + 15 : r + 60) {
    const z = cam[2] + r * t, g = surroundZ(site, sur, cam[0] + ux * r, cam[1] + uy * r) + lift(r);
    if (z <= g) { let a = prev, b = r; for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (cam[2] + m * t <= surroundZ(site, sur, cam[0] + ux * m, cam[1] + uy * m) + lift(m)) b = m; else a = m; } return b / Math.cos(el); }
    prev = r;
  }
  return wall / Math.cos(el);
}

// ---------------------------------------------------------------------------------------------------------------------------
// textures (canvas; only in the browser)

const hasDOM = () => typeof document !== 'undefined';
function canvas(S) { const c = document.createElement('canvas'); c.width = c.height = S; return c; }
const hex2 = (h, f = 1, r = null) => { const c = new THREE.Color(h); if (r) { const j = (r() - 0.5) * 0.16; c.offsetHSL(j * 0.15, 0, j); } c.multiplyScalar(f); return `rgb(${Math.min(255, c.r * 255) | 0},${Math.min(255, c.g * 255) | 0},${Math.min(255, c.b * 255) | 0})`; };

/** 2x2 atlas of leaf clusters (twig + leaves) in the tree's photo-sampled colours. kind: ovate | lanceolate | pinnate | lobed | frond. */
function leafAtlas(kind, palette, S, seed) {
  const c = canvas(S), g = c.getContext('2d'), r = rng(seed), half = S / 2;
  // Palettes are photo clusters, dark to light. The darkest is mostly the shade between leaves, which the renderer adds
  // itself (shadows, occlusion), so the albedo leans to the lit clusters: shares about 14 / 23 / 29 / 34 % for four colours.
  const pick = () => palette[Math.min(palette.length - 1, (palette.length * Math.pow(r(), 0.7)) | 0)];
  const leaf = (x, y, ang, len, wid, col) => { g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.45, -wid, len, 0); g.quadraticCurveTo(len * 0.45, wid, 0, 0); g.fill(); g.restore(); };
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * half, oy = (cell >> 1) * half, cx = ox + half / 2, cy = oy + half / 2;
    g.save(); g.beginPath(); g.rect(ox + 1, oy + 1, half - 2, half - 2); g.clip();
    if (kind === 'frond') {           // one arching palm frond per cell, rachis along the cell diagonal
      g.strokeStyle = hex2(palette[1], 0.9); g.lineWidth = S / 160; g.beginPath(); g.moveTo(ox + 4, cy); g.lineTo(ox + half - 4, cy); g.stroke();
      for (let i = 0; i < 46; i++) { const t = i / 46, x = ox + 6 + t * (half - 12), l = half * (0.22 + 0.2 * Math.sin(t * Math.PI)); for (const s of [-1, 1]) leaf(x, cy, s * (0.9 + r() * 0.3), l, S / 260, hex2(palette[1 + ((r() * (palette.length - 1)) | 0)], 1, r)); }
      g.restore(); continue;
    }
    const twigs = kind === 'pinnate' ? 4 : 6, n = kind === 'lanceolate' ? 130 : kind === 'lobed' ? 110 : kind === 'pinnate' ? 8 : 70;
    g.strokeStyle = hex2('#4a3b2c'); g.lineCap = 'round';
    const tips = [];
    for (let t = 0; t < twigs; t++) { const a = r() * Math.PI * 2, L = half * (0.25 + r() * 0.2); g.lineWidth = S / 300; g.beginPath(); g.moveTo(cx, cy); const tx = cx + Math.cos(a) * L, ty = cy + Math.sin(a) * L; g.lineTo(tx, ty); g.stroke(); tips.push([tx, ty, a]); }
    for (let i = 0; i < n; i++) {
      const [tx, ty, ta] = tips[(r() * tips.length) | 0], k = r(), x = cx + (tx - cx) * k + (r() - 0.5) * half * 0.12, y = cy + (ty - cy) * k + (r() - 0.5) * half * 0.12;
      const col = hex2(pick(), 0.85 + 0.3 * r(), r);
      if (kind === 'pinnate') {         // compound leaf: rachis and paired leaflets
        const a = ta + (r() - 0.5) * 1.2, L = half * 0.34; g.strokeStyle = col; g.lineWidth = S / 500; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
        for (let j = 1; j <= 7; j++) { const px = x + Math.cos(a) * L * j / 7.5, py = y + Math.sin(a) * L * j / 7.5; for (const s of [-1, 1]) leaf(px, py, a + s * 1.05, half * 0.075, half * 0.018, hex2(pick(), 0.85 + 0.3 * r(), r)); }
        leaf(x + Math.cos(a) * L, y + Math.sin(a) * L, a, half * 0.08, half * 0.018, col);
      } else if (kind === 'lanceolate') leaf(x, y, r() * Math.PI * 2, half * 0.11, half * 0.014, col);
      else if (kind === 'lobed') { g.fillStyle = col; const s = half * 0.022; for (let j = 0; j < 3; j++) { g.beginPath(); g.arc(x + (r() - 0.5) * s * 2, y + (r() - 0.5) * s * 2, s * (0.8 + r() * 0.5), 0, Math.PI * 2); g.fill(); } }
      else leaf(x, y, r() * Math.PI * 2, half * 0.12, half * 0.04, col);
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function barkTexture(colors, S, seed) {
  const c = canvas(S), g = c.getContext('2d'), r = rng(seed);
  g.fillStyle = colors[1]; g.fillRect(0, 0, S, S);
  for (let i = 0; i < S * 1.5; i++) { g.fillStyle = hex2(colors[(r() * colors.length) | 0], 0.8 + r() * 0.4); const x = r() * S, w = 1 + r() * S / 40, h = S * (0.05 + r() * 0.3); g.fillRect(x, r() * S, w, h); g.fillRect(x - S, r() * S, w, h); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function groundTexture(palette, S, seed) {
  const c = canvas(S), g = c.getContext('2d'), r = rng(seed);
  g.fillStyle = palette[2]; g.fillRect(0, 0, S, S);
  const dab = (x, y, rad, col) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.fillStyle = col; g.beginPath(); g.arc(x + ox, y + oy, rad, 0, Math.PI * 2); g.fill(); } };
  g.globalAlpha = 0.45;   // soft, low-contrast patches: reads as dry grass and scrub, not camouflage, from the air
  for (let i = 0; i < 900; i++) dab(r() * S, r() * S, S * (0.004 + r() * 0.03), hex2(palette[(r() * palette.length) | 0], 0.85 + r() * 0.3));
  g.globalAlpha = 1;
  for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '20,18,10' : '235,225,190'},${r() * 0.18})`; g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}


// ---------------------------------------------------------------------------------------------------------------------------
// trees

/** Tube along points with per-point radius; ring of `seg` vertices; UV v runs along the length in metres. */
function tube(pts, radii, seg, out) {
  const base = out.pos.length / 3, up = new THREE.Vector3(0, 1, 0), t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3(); let along = 0;
  for (let i = 0; i < pts.length; i++) {
    t.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
    n.crossVectors(Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up, t).normalize(); b.crossVectors(t, n);
    if (i) along += pts[i].distanceTo(pts[i - 1]);
    for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI * 2, cx = Math.cos(a), sy = Math.sin(a); const nx = n.x * cx + b.x * sy, ny = n.y * cx + b.y * sy, nz = n.z * cx + b.z * sy;
      out.pos.push(pts[i].x + nx * radii[i], pts[i].y + ny * radii[i], pts[i].z + nz * radii[i]); out.nor.push(nx, ny, nz); out.uv.push(k / seg, along / 1.2); }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < seg; k++) { const a = base + i * (seg + 1) + k, c = a + seg + 1; out.idx.push(a, c, a + 1, a + 1, c, c + 1); }
}
const curve = (a, b, bend, n) => { const pts = []; for (let i = 0; i <= n; i++) { const t = i / n, p = a.clone().lerp(b, t); p.addScaledVector(bend, Math.sin(t * Math.PI)); pts.push(p); } return pts; };

/**
 * Geometry for one tree (pure: no textures). Returns { wood: {pos,nor,uv,idx}, leaves: {pos,nor,uv,col,idx}, crown: {center, radii}, cards }.
 * Positions are three.js world coordinates. groundAt(x, y) gives the ground height where the tree's ground is not fixed.
 */
/** keepOut(x, y, z, pad) -> true inside the house or over a deck (plan metres): no leaf or limb is put there, as a real crown
 *  growing against a building has none. The random sequence is the same with or without it, so the rest of the tree does not change. */
export function treeGeometry(tree, groundAt, tier = 'full', keepOut = null) {
  const blocked = (p, pad) => !!keepOut && keepOut(p.x, -p.z, p.y, pad);
  const through = pts => !!keepOut && pts.some((q, i) => blocked(q, 0.3) || (i > 0 && [0.25, 0.5, 0.75].some(t => blocked(pts[i - 1].clone().lerp(q, t), 0.3))));   // a limb that passes through the building at any point
  const r = rng(hashStr(tree.id)), lite = tier === 'lite', [bx, by] = tree.base, gz = tree.ground ?? groundAt(bx, by);
  const H = tree.height, cr = tree.crown, off = cr.offset || [0, 0], shape = cr.shape || 'round';
  const a = cr.spread[0] / 2, b = cr.spread[1] / 2, c = Math.max(0.4, (H - cr.base) / 2);
  const center = P(bx + off[0], by + off[1], gz + cr.base + c);
  const wood = { pos: [], nor: [], uv: [], idx: [] }, leaves = { pos: [], nor: [], uv: [], col: [], idx: [] };
  const seg = lite ? 5 : 8, r0 = (tree.trunkDia || 0.25) / 2;
  // trunk(s)
  const nT = tree.trunks || 1, fork = tree.form === 'palm' ? H - 0.3 : Math.min(tree.fork ?? cr.base + 0.3, H * 0.6), lean = tree.lean || [0, 0];
  const forks = [];
  for (let i = 0; i < nT; i++) {
    const ang = nT === 1 ? 0 : i / nT * Math.PI * 2 + r() * 0.8, spread = nT === 1 ? 0 : 0.25 + r() * 0.2;
    const base = P(bx + (nT > 1 ? Math.cos(ang) * 0.08 : 0), by + (nT > 1 ? Math.sin(ang) * 0.08 : 0), gz - 0.15);
    const top = P(bx + lean[0] * fork + Math.cos(ang) * spread * fork * 0.5, by + lean[1] * fork + Math.sin(ang) * spread * fork * 0.5, gz + fork);
    const pts = curve(base, top, new THREE.Vector3((r() - 0.5) * 0.25, 0, (r() - 0.5) * 0.25).multiplyScalar(fork * 0.35), lite ? 4 : 7);
    tube(pts, pts.map((_, k) => r0 * (1.25 - 0.55 * k / (pts.length - 1)) * (k === 0 ? 1.15 : 1)), seg, wood); forks.push({ p: top, r: r0 * 0.7 });
  }
  // limbs reaching into the crown
  const inCrown = (u, v, w) => center.clone().add(new THREE.Vector3(u * a, w * c, -v * b));
  if (tree.form !== 'palm') {
    const limbs = lite ? 3 : 4 + ((r() * 3) | 0);
    for (const f of forks) for (let i = 0; i < Math.max(2, Math.round(limbs / nT)); i++) {
      const ang = r() * Math.PI * 2, end = inCrown(Math.cos(ang) * (0.45 + r() * 0.35), Math.sin(ang) * (0.45 + r() * 0.35), -0.1 + r() * 0.7);
      const pts = curve(f.p, end, new THREE.Vector3(0, 0.15 * f.p.distanceTo(end), 0), lite ? 3 : 5), limbIn = through(pts);
      if (!limbIn) tube(pts, pts.map((_, k) => f.r * (0.8 - 0.65 * k / (pts.length - 1))), lite ? 4 : 6, wood);
      if (!lite && H > 4) for (let j = 0; j < 2; j++) { const mid = pts[2 + ((r() * 2) | 0)], ang2 = ang + (r() - 0.5) * 2, e2 = inCrown(Math.cos(ang2) * (0.6 + r() * 0.3), Math.sin(ang2) * (0.6 + r() * 0.3), r() * 0.8);
        const p2 = curve(mid, e2, new THREE.Vector3(0, 0.1 * mid.distanceTo(e2), 0), 3); if (!limbIn && !through(p2)) tube(p2, p2.map((_, k) => f.r * (0.32 - 0.26 * k / 3)), 4, wood); }
    }
  }
  // leaf cards
  const quad = (p, nrm, size, cell, shade, spin, along = null, width = size) => {
    if (blocked(p, Math.max(size, width) * 0.75)) return;   // a card is flat and turned any way: keep its whole reach outside
    let t1 = along ? along.clone().addScaledVector(nrm, -along.dot(nrm)).normalize() : new THREE.Vector3().crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const t2 = new THREE.Vector3().crossVectors(nrm, t1), cs = Math.cos(spin), sn = Math.sin(spin), u = t1.clone().multiplyScalar(cs).addScaledVector(t2, sn).multiplyScalar(size / 2), v = t2.clone().multiplyScalar(cs).addScaledVector(t1, -sn).multiplyScalar(width / 2);
    const i0 = leaves.pos.length / 3, sn2 = p.clone().sub(center).divide(new THREE.Vector3(a, c, b)).normalize().lerp(nrm, 0.35).normalize();
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { leaves.pos.push(p.x + u.x * su + v.x * sv, p.y + u.y * su + v.y * sv, p.z + u.z * su + v.z * sv); leaves.nor.push(sn2.x, sn2.y, sn2.z); leaves.col.push(shade, shade, shade); }
    const cu = (cell % 2) * 0.5, cv = (cell >> 1) * 0.5; leaves.uv.push(cu, cv, cu + 0.5, cv, cu + 0.5, cv + 0.5, cu, cv + 0.5);
    leaves.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  };
  let cards = 0;
  if (tree.form === 'palm') {
    const top = forks[0].p, n = lite ? 9 : 14;
    for (let i = 0; i < n; i++) {     // arching fronds: strips of 4 bent cards
      const ang = i / n * Math.PI * 2 + r() * 0.3, L = a * (0.85 + r() * 0.3), droop = 0.25 + r() * 0.5; let prev = top.clone();
      for (let k = 1; k <= 4; k++) { const t = k / 4, p = top.clone().add(new THREE.Vector3(Math.cos(ang) * L * t, (0.5 * t - droop * t * t) * L, Math.sin(ang) * L * t)); const mid = prev.clone().add(p).multiplyScalar(0.5);
        const dir = p.clone().sub(prev).normalize(), side = new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang)), nrm = new THREE.Vector3().crossVectors(dir, side).normalize();
        quad(mid, nrm.y < 0 ? nrm.negate() : nrm, prev.distanceTo(p) * 1.15, i % 4, 0.85 + 0.15 * r(), 0, dir, L * 0.5); prev = p; cards++; }
    }
  } else {
    const vol = 4 / 3 * Math.PI * a * b * c, size = Math.max(0.45, Math.min(1.5, 0.42 + 0.075 * H)) * (tree.leaf === 'lanceolate' ? 0.9 : 1);
    const n = Math.round(Math.min(1500, 60 + vol * 10 / (size * size)) * (lite ? 0.33 : 1));
    for (let i = 0; i < n; i++) {
      let u, v, w; do { u = r() * 2 - 1; v = r() * 2 - 1; w = r() * 2 - 1; } while (u * u + v * v + w * w > 1);
      const len = Math.hypot(u, v, w) || 1, f = 0.42 + 0.58 * Math.pow(r(), 0.45); u = u / len * f; v = v / len * f; w = w / len * f;
      if (shape === 'umbrella') w = w * 0.7 + 0.12;
      if (shape === 'column') { u *= 0.85; v *= 0.85; }
      const p = inCrown(u, v, w), out = new THREE.Vector3(u, w, -v).normalize();
      const nrm = out.clone().lerp(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), 0.55).normalize();
      const shade = (0.55 + 0.45 * f) * (0.85 + 0.25 * r()) * (0.85 + 0.15 * (w + 1) / 2);
      quad(p, nrm, size * (0.8 + r() * 0.45), (r() * 4) | 0, shade, r() * Math.PI * 2); cards++;
    }
  }
  return { wood, leaves, crown: { center, radii: new THREE.Vector3(a, c, b) }, ground: gz, cards };
}

/** solids: [{ poly, z0, z1 }] (plan polygons with a height range) -> keepOut(x, y, z, pad) for treeGeometry. */
export function makeKeepOut(solids) {
  const boxes = solids.map(s => { const xs = s.poly.map(p => p[0]), ys = s.poly.map(p => p[1]); return { ...s, b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  return (x, y, z, pad = 0) => boxes.some(s => z > s.z0 - pad && z < s.z1 + pad && x > s.b[0] - pad && x < s.b[2] + pad && y > s.b[1] - pad && y < s.b[3] + pad
    && [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad], [pad * 0.7, pad * 0.7], [-pad * 0.7, pad * 0.7], [pad * 0.7, -pad * 0.7], [-pad * 0.7, -pad * 0.7]].some(([dx, dy]) => pointInPolygon([x + dx, y + dy], s.poly)));
}

const toGeometry = (d, colors) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2)); if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3)); g.setIndex(d.idx); g.computeBoundingSphere(); return g; };

// ---------------------------------------------------------------------------------------------------------------------------
// the projected panorama: each surface takes its colour along the direction from the camera that took it

const PROJ_GLSL = `
uniform sampler2D panoMap; uniform vec3 panoPos; uniform vec4 panoCrop; uniform vec3 panoSize;   // crop: c0, r0, c1, r1; size: width, height, plusYCol
vec4 panoSample(vec3 worldPos) {
  vec3 d = worldPos - panoPos; float dx = d.x, dy = -d.z;
  float rel = atan(dx, dy), el = atan(d.y, length(vec2(dx, dy)));
  float col = panoSize.z + rel / 6.28318530718 * panoSize.x; col = mod(col, panoSize.x);
  float row = (0.5 - el / 3.14159265359) * panoSize.y;
  vec2 uv = vec2((col - panoCrop.x) / (panoCrop.z - panoCrop.x), 1.0 - (row - panoCrop.y) / (panoCrop.w - panoCrop.y));
  // sample unconditionally (mip selection needs smooth uv derivatives; inside a branch they break at the crop edge and
  // pull a blurred, partly opaque texel: a faint line across the sky), then mask what lies outside the crop
  vec4 t = texture2D(panoMap, uv);
  return (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec4(0.0) : t;
}`;

// Leaf cards: normals follow the crown (a card lights like the part of the crown it sits in, on both faces), tilted up as
// most leaves are (else a high sun lights only the crown's cap), and leaves are
// thin: a leaf facing away from the sun passes about 60% of it through, so a backlit crown glows as in the photos instead of
// going black. The shadow map still applies, so leaves inside the crown stay shaded.
const SUN_VIEW = { value: new THREE.Vector3(0, 1, 0) };
// Trees use the cheap matte (Lambert) shader, which skips the sky environment map. Two flat colours put its share back,
// set once a frame from the sky colour x environment strength: a diffuse fill (scaled by the leaf colour) and the sky's
// sheen on the leaves (added on top, the grey-blue haze crowns have from above). Same look, none of the per-pixel cost.
export const SKY_TUNE = { fill: 0.1, sheen: 0.055 };   // matched to the old full shader on the yard trees, midday
const SKY_FILL = { value: new THREE.Color(0, 0, 0) }, SKY_SHEEN = { value: new THREE.Color(0, 0, 0) };
function skyFill(m) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r); sh.uniforms.skyFill = SKY_FILL; sh.uniforms.skySheen = SKY_SHEEN;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 skyFill, skySheen;')
      .replace('#include <lights_fragment_end>', 'irradiance += skyFill;\n#include <lights_fragment_end>')
      .replace('#include <opaque_fragment>', 'outgoingLight += skySheen;\n#include <opaque_fragment>');
  };
  return m;
}
function leafShading(m) {
  m.onBeforeCompile = sh => {
    sh.uniforms.sunView = SUN_VIEW;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 sunView;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize(normalize(vNormal) + 0.55 * (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);   // leaves tilt up
        { float nl = dot(normal, sunView);
          if (nl < 0.0) {   // tilt toward the sun so that N.L = 0.6 |N.L|, keeping the sideways part (unit length)
            float c = -0.6 * nl; vec3 p = normal - nl * sunView; float pl = length(p);
            p = pl > 1e-4 ? p / pl : normalize(cross(sunView, vec3(0.0, 0.0, 1.0)));
            normal = p * sqrt(1.0 - c * c) + c * sunView;
          } }`);
  };
  return m;
}

// Shadow caster for leaf cards: a dithered share of the leaf pixels lets sun through, as the gaps in a real crown do,
// so crowns cast dappled shade and do not black out their own far side.
function leafDepth(map, open) {
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42, side: THREE.DoubleSide });
  dm.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
      if (fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) < ${open.toFixed(2)}) discard;`);
  };
  dm.customProgramCacheKey = () => 'leafDepth' + open;
  return dm;
}

function projUniforms(pano, tex) {
  const [cx, cy, cz] = pano.camera;
  return { panoMap: { value: tex }, panoPos: { value: P(cx, cy, cz) }, panoCrop: { value: new THREE.Vector4(...pano.crop) }, panoSize: { value: new THREE.Vector3(pano.width, pano.height, pano.plusYCol) } };
}

/** Horizontal distance from the panorama camera to the nearest backdrop facade along (dx, dy) at elevation el, or null.
 *  Facades stand in for a neighbouring house the deck photo shows: not built, only a surface at its distance for the photo. */
export function facadeHit(facades, cam, dx, dy, el) {
  let best = null;
  for (const f of facades || []) {
    const [x0, y0, x1, y1] = f.rect; let t0 = -Infinity, t1 = Infinity;
    for (const [o, d, a, b] of [[cam[0], dx, x0, x1], [cam[1], dy, y0, y1]]) {
      if (Math.abs(d) < 1e-9) { if (o < a || o > b) { t0 = Infinity; break; } continue; }
      const ta = (a - o) / d, tb = (b - o) / d; t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (!(t0 <= t1) || t0 <= 0) continue;
    const z = cam[2] + Math.tan(el) * t0; if (z < f.z[0] || z > f.z[1]) continue;
    if (best === null || t0 < best) best = t0;
  }
  return best;
}

function buildFarDome(site, sur, tex, tier) {
  const pano = sur.pano, [C0, R0, C1, R1] = pano.crop, nc = tier === 'lite' ? 120 : 240, nr = tier === 'lite' ? 34 : 68, cam = pano.camera, camW = P(...cam);
  const pos = [], fade = [], idx = [], [f0, f1] = sur.far.nearFade, cut = pano.facadeCut;
  for (let j = 0; j <= nr; j++) for (let i = 0; i <= nc; i++) {
    const col = C0 + (C1 - C0) * i / nc, row = R0 + (R1 - R0) * j / nr, rel = (col - pano.plusYCol) / pano.width * 2 * Math.PI, el = (0.5 - row / pano.height) * Math.PI;
    const dx = Math.sin(rel), dy = Math.cos(rel); let h = panoDepth(site, sur, dx, dy, el) * Math.cos(el), wall = false;
    if (cut && pointInPolygon([col, row], cut)) { const f = facadeHit(pano.facades, cam, dx, dy, el); if (f !== null && f < h) { h = f; wall = true; } }
    const x = cam[0] + dx * h, y = cam[1] + dy * h, z = cam[2] + Math.tan(el) * h;
    const w = P(x, y, z); pos.push(w.x, w.y, w.z); fade.push(el > 0 || wall ? 1 : smooth(f0, f1, h));
  }
  for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) { const a = j * (nc + 1) + i, b = a + nc + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('fade', new THREE.Float32BufferAttribute(fade, 1)); g.setIndex(idx); g.computeBoundingSphere();
  const m = new THREE.ShaderMaterial({
    uniforms: { ...projUniforms(pano, tex), tint: { value: new THREE.Color(1, 1, 1) }, gain: { value: 1.0 }, expo: { value: 1 }, fZoom: FOCUS_U.fZoom },
    vertexShader: `attribute float fade; varying float vFade; varying vec3 vWorld; void main(){ vFade = fade; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${PROJ_GLSL}
      uniform vec3 tint; uniform float gain, expo, fZoom; varying float vFade; varying vec3 vWorld;
      // The output pass tone-maps everything with ACES. The photo is already a finished picture, so undo that curve first:
      // after tone mapping these pixels come out as the photo (times the time-of-day tint), not as a flattened copy of it.
      // Inverted on brightness only, keeping each pixel's hue: per channel, the curve's matrices push pale blue haze into
      // negative red (a cyan band). Grey maps to grey through both ACES matrices, so for grey this is exact.
      // (Capped at 0.8, about sRGB 231: past that the inverse climbs steeply and bright haze would trip the bloom pass.)
      vec3 invACES(vec3 y) {
        float Y = dot(y, vec3(0.2126, 0.7152, 0.0722)), z = min(Y, 0.8);
        float A = 1.0 - 0.983729 * z, B = 0.0245786 - 0.432951 * z, C = -(0.000090537 + 0.238081 * z);
        float v = (-B + sqrt(max(B * B - 4.0 * A * C, 0.0))) / (2.0 * A);
        return y * (v * 0.6 / expo / max(Y, 1e-4));
      }
      void main(){ vec4 t = panoSample(vWorld);
        // seen from away from where the photo was taken, a pixel lands off by about (eye offset / its depth) radians:
        // show it only while that stays under ~3.5-7 degrees (rooms by the deck: all of it; from the air: the far view)
        float err = length(cameraPosition - panoPos) / max(length(vWorld - panoPos), 1.0);
        float a = t.a * vFade * (1.0 - smoothstep(0.06, 0.12, err)) * (1.0 - fZoom); if (a < 0.02) discard;   // zoomed in on the house: the backdrop steps back with the ground (focus.js)
        gl_FragColor = vec4(invACES(t.rgb * tint * gain), a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, m); mesh.onBeforeRender = r => { m.uniforms.expo.value = r.toneMappingExposure; }; mesh.name = 'scenery:far-view'; mesh.renderOrder = -5; mesh.frustumCulled = false; mesh.userData = { kind: 'sky', noPick: true };
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------------------

/** Smooth value noise in [0, 1] (plan metres, `cell` metres per lattice step), fixed by `seed`. */
export function valueNoise(x, y, cell, seed = 1) {
  const h = (i, j) => { let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const u = x / cell, v = y / cell, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, a = fu * fu * (3 - 2 * fu), b = fv * fv * (3 - 2 * fv);
  return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
}

/** What the ground is at a plan point, as blend weights: [scrub (vs dry grass), leaf litter, tile-variation mix], each 0-1.
 *  From the photos: green scrub and olives on the downhill slope below the decks (pano 38, photo 44); dry grass with patches of
 *  brush on the side yards and the hill across the street (pano 38's east slope, photo 44's top); litter under each tree's crown. */
export function groundZones(x, y, trees = []) {
  const n = 0.6 * valueNoise(x, y, 9, 3) + 0.4 * valueNoise(x, y, 3.2, 5);
  let base = y > 6 ? 0.25 + 0.6 * smooth(6, 16, y) : y < -22.7 ? 0.28 : 0.32;   // downhill slope / across the street / side yards
  base = Math.max(base, 0.62 * Math.max(smooth(-38, -50, y), smooth(28, 40, Math.abs(x))));   // the wooded hill and neighbours' yards: shrubby floor under trees
  const scrub = smooth(0.38, 0.62, base + (n - 0.5) * 0.9);
  let litter = 0;
  for (const t of trees) { const R = Math.max(...(t.crown?.spread || [4])) / 2 + 0.5, d = Math.hypot(x - t.base[0], y - t.base[1]); if (d < R) litter = Math.max(litter, 0.75 * (1 - d / R) ** 0.7); }
  return [scrub, litter, valueNoise(x, y, 11, 7)];
}

/** Grass tufts (three crossed blade cards) where the ground is dry grass, and low photo-textured shrub clumps where it is scrub,
 *  scattered on a jittered grid by a fixed seed; off the house, decks, paving, the street and tree trunks. Returns [tufts, clumps]. */
export function groundCover(site, carve, trees, groundAt, near, sur) {
  const r = rng(4242), out = [], polys = [site.patio?.polygon, site.motorCourt?.polygon, ...carve.map(c => c.poly)].filter(Boolean);
  const boxes = polys.map(p => { const xs = p.map(q => q[0]), ys = p.map(q => q[1]); return [Math.min(...xs) - 0.4, Math.min(...ys) - 0.4, Math.max(...xs) + 0.4, Math.max(...ys) + 0.4]; });
  const paved = (x, y) => polys.some((p, i) => { const b = boxes[i]; return x > b[0] && x < b[2] && y > b[1] && y < b[3] && (pointInPolygon([x, y], p) || pointInPolygon([x + 0.3, y], p) || pointInPolygon([x - 0.3, y], p) || pointInPolygon([x, y + 0.3], p) || pointInPolygon([x, y - 0.3], p)); });
  const clear = (x, y) => streetZ(site, y) === null && !(y > -12.2 && y < -11.2) && !paved(x, y) && !near(x, y);
  const tufts = [], clumps = [], R = 25, ext = sur.terrain?.extent || [-60, -60, 60, 62];
  for (let gy = -R; gy <= R; gy += 0.42) for (let gx = -R; gx <= R; gx += 0.42) {
    const x = gx + (r() - 0.5) * 0.4, y = gy + (r() - 0.5) * 0.4, d = Math.hypot(x, y); if (d > R || x < ext[0] || x > ext[2]) continue;
    const [scrub] = groundZones(x, y, trees), patch = valueNoise(x, y, 1.6, 21);   // grass grows in loose patches, not evenly
    if (r() < (1 - scrub) * smooth(0.25, 0.7, patch) * smooth(R, R - 4, d) && clear(x, y)) tufts.push([x, y]);
  }
  // shrubs: clusters of 2-5 overlapping clumps where the ground is scrub, 30 m out on the downhill side
  // near (to 33 m): every 1.6 m; beyond, down the slope to 55 m where the panorama takes over: every 3 m, bigger and fewer
  for (const [step, d0, d1, big] of [[1.6, 0, 33, 1], [3, 31, 55, 1.9]]) for (let gy = -d1; gy <= d1; gy += step) for (let gx = -d1; gx <= d1; gx += step) {
    const x = gx + (r() - 0.5) * step * 0.9, y = gy + (r() - 0.5) * step * 0.9, d = Math.hypot(x, y); if (d < d0 || d > d1 || (d0 && y < 4)) continue;
    const [scrub] = groundZones(x, y, trees); if (r() > scrub * 0.95 * smooth(d1, d1 - 5, d)) continue;
    const n = 2 + (r() * 4 | 0); for (let i = 0; i < n; i++) { const a = r() * 6.283, o = (0.3 + r() * 0.8) * big, cx = x + Math.cos(a) * o, cy = y + Math.sin(a) * o; if (clear(cx, cy)) clumps.push([cx, cy, (0.35 + r() * 0.75 * (1 - i / n * 0.5)) * big]); }
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), col = new THREE.Color();
  if (tufts.length) {
    // three cards crossing at 60 degrees, normals straight up so they light like the ground they grow from
    const pos = [], uv = [], nor = [], idx = [];
    for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3, cx = Math.cos(a) * 0.5, cz = Math.sin(a) * 0.5, o = pos.length / 3;
      pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz); uv.push(0, 0, 1, 0, 1, 1, 0, 1); for (let i = 0; i < 4; i++) nor.push(0, 1, 0); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ map: bladeTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 }); m.userData.outdoor = true;
    const mesh = new THREE.InstancedMesh(g, m, tufts.length);
    tufts.forEach(([x, y], i) => { const h = 0.14 + r() * 0.26, w = 0.22 + r() * 0.3; q.setFromEuler(e.set((r() - 0.5) * 0.25, r() * Math.PI, (r() - 0.5) * 0.25)); m4.compose(P(x, y, groundAt(x, y) - 0.03), q, sc.set(w, h, w)); mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.setHSL(0.1 + r() * 0.1, 0.12 + r() * 0.2, 0.36 + r() * 0.18)); });
    mesh.receiveShadow = true; mesh.name = 'scenery:grass'; mesh.userData = { kind: 'scenery', noPick: true }; out.push(mesh); NO_AO.add(mesh);
  }
  if (clumps.length) {
    // lumpy, flattened spheres carrying the scrub photo (shrub canopy seen from above) with a bump from it; they cast shadows, which
    // gives the slope its depth. Three shapes, so neighbours do not match.
    const map = foliageTexture(['#494f1a', '#5b6028', '#686c33', '#75793e', '#868a4d'], 512, 31);   // the scrub tile's colour clusters
    const depth = leafDepth(map, 0.2);
    const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 }); m.userData.outdoor = true;   // diffuse only, front faces only: leaves are matte, and a screen full of shrubs costs ~40 ms less than with the full PBR shader
        for (let v = 0; v < 3; v++) {
      const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, uv = [], s1 = 1 + v * 1.7, s2 = 2.3 + v;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.22 * Math.sin(x * 3.1 * s1 + z * 2.3) * Math.cos(y * 2.7 - x * 1.9 * s1) + 0.12 * Math.sin(z * 6.3 * s2 + y * 5.1) * Math.sin(x * 5.7 + v);
        p.setXYZ(i, x * k, (y < -0.15 ? -0.15 : y) * k, z * k); uv.push(x * 1.1 + v * 0.31, z * 1.1 + y * 0.6 + v * 0.17); }
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
      const mine = clumps.filter((_, i) => i % 3 === v); if (!mine.length) continue;
      const mesh = new THREE.InstancedMesh(g, m, mine.length); mesh.customDepthMaterial = depth;
      mine.forEach(([x, y, w], i) => { const h = w * (0.55 + r() * 0.35); q.setFromEuler(e.set((r() - 0.5) * 0.2, r() * Math.PI * 2, (r() - 0.5) * 0.2)); m4.compose(P(x, y, groundAt(x, y) - 0.1), q, sc.set(w, h, w * (0.8 + r() * 0.4))); mesh.setMatrixAt(i, m4);
        mesh.setColorAt(i, col.setRGB(0.78 + r() * 0.22, 0.8 + r() * 0.2, 0.72 + r() * 0.2)); });
      mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'scenery:shrubs'; mesh.userData = { kind: 'scenery', noPick: true }; out.push(mesh); NO_AO.add(mesh);   // the AO pass would draw every clump again
    }
  }
  return out;
}

/** Tileable leaf texture with gaps (alpha), so a clump's outline and holes are leafy rather than a smooth ball. */
function foliageTexture(palette, S, seed) {
  const c = canvas(S), g = c.getContext('2d'), r = rng(seed);
  for (let i = 0; i < 2600; i++) { const x = r() * S, y = r() * S, ang = r() * 6.283, len = 14 + r() * 16, wid = len * (0.2 + r() * 0.15), col = palette[Math.min(palette.length - 1, (palette.length * Math.pow(r(), 0.8)) | 0)];
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { if (x + ox < -40 || x + ox > S + 40 || y + oy < -40 || y + oy > S + 40) continue;
      g.save(); g.translate(x + ox, y + oy); g.rotate(ang); g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.45, -wid, len, 0); g.quadraticCurveTo(len * 0.45, wid, 0, 0); g.fill(); g.restore(); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

/** Alpha card of dry grass blades: tapered curved strokes in straw, olive and grey-green (the dry slope in pano 38). */
function bladeTexture() {
  const c = canvas(256), g = c.getContext('2d'), r = rng(77), cols = ['#c9b78a', '#b3a36e', '#9c9460', '#d6c89c', '#8a8a58', '#a39a74'];
  for (let i = 0; i < 130; i++) { const x = 16 + r() * 224, h = 90 + r() * 160, lean = (r() - 0.5) * 80, w = 1.2 + r() * 2.2;
    g.fillStyle = cols[(r() * cols.length) | 0]; g.beginPath(); g.moveTo(x - w, 256); g.quadraticCurveTo(x + lean * 0.3, 256 - h * 0.6, x + lean, 256 - h); g.quadraticCurveTo(x + lean * 0.3 + w * 0.3, 256 - h * 0.6, x + w, 256); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/** Where the modelled ground must stay low: under each level's footprint (the lower floors are dug into the slope), the decks and the spa. */
export function carveList(model, site) {
  const carve = [];
  for (const lv of Object.values(model.levels)) if (lv.footprint?.length) carve.push({ poly: lv.footprint, z: lv.elevation - 0.35 });
  for (const d of site.decks || []) { let poly = d.polygon; if (typeof poly === 'string') { const [, l, k] = poly.split(':'); poly = model.levels[l]?.rooms.get(k)?.polygon; } if (poly) carve.push({ poly, z: d.elevation - 0.3 }); }
  if (site.spa) { const q = site.spa.rect; carve.push({ poly: [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]], z: site.spa.elevation - 0.3 }); }
  return carve;
}

export async function createScenery(ctx) {
  const { vp, model, site, bus, tier } = ctx, lite = tier === 'lite';
  const at = p => new URL('../' + p, import.meta.url).href;   // beside this script's folder, wherever the page itself is served from (the shared copy lives in a build folder)
  const get = p => fetch(at(p), { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const [treesData, sur, horizon] = await Promise.all([get('data/trees.json'), get('data/surround.json'), get('data/horizon.json')]);
  if (!treesData || !sur) throw new Error('scenery data missing');
  const group = new THREE.Group(); group.name = 'scenery'; group.userData = { kind: 'scenery', noPick: true };
  const occluder = new THREE.Group(); occluder.name = 'scenery:occluders'; occluder.visible = false;   // invisible stand-ins for sun hours
  const carve = carveList(model, site);
  const S = lite ? 256 : 512, groundAt = (x, y) => groundZ(site, sur, x, y, carve);
  const outdoor = m => { m.userData.outdoor = true; return m; };

  // ground: one polar mesh, fine near the house and coarse far out
  {
    const rings = [], segs = lite ? 96 : 180; for (let r = 0; r < 1800;) { rings.push(r); r += r < 30 ? (lite ? 1.5 : 0.75) : r < 90 ? (lite ? 3 : 1.5) : r < 300 ? 12 : 90; }
    const pos = [], uv = [], zone = [], idx = [];
    for (let i = 0; i < rings.length; i++) for (let k = 0; k <= segs; k++) {
      const a = k / segs * Math.PI * 2, x = Math.cos(a) * rings[i], y = Math.sin(a) * rings[i], z = surroundZ(site, sur, x, y, carve);
      pos.push(x, z, -y); uv.push(x / 7, y / 7); zone.push(...groundZones(x, y, treesData.trees));
    }
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < segs; k++) { const a = i * (segs + 1) + k, b = a + segs + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('zone', new THREE.Float32BufferAttribute(zone, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = outdoor(new THREE.MeshStandardMaterial({ roughness: 1 }));
    const [dryTex, scrubTex] = await Promise.all(['dry', 'scrub'].map(k => new THREE.TextureLoader().loadAsync(at(`assets/scenery/ground-${k}${lite ? '-lite' : ''}.webp`)).catch(() => null)));
    if (dryTex && scrubTex) {
      for (const t of [dryTex, scrubTex]) { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
      m.map = dryTex; m.userData.tScrub = { value: scrubTex };
      // photo tiles cut from pano 38 (tools/build_ground.py): dry grass and scrub blended by zone; each sampled twice (a second,
      // rotated, larger copy) and mixed by a slow noise so the repeat does not show; leaf litter darkens and browns under trees
      m.onBeforeCompile = sh => {
        sh.uniforms.tScrub = m.userData.tScrub;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 zone;\nvarying vec3 vZone;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvZone = zone;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tScrub;\nvarying vec3 vZone;').replace('#include <map_fragment>', `
          const mat2 ROT = mat2(0.8, -0.6, 0.6, 0.8);
          vec2 q = vMapUv, q2 = ROT * q * 0.43 + vec2(0.31, 0.67);
          vec3 dry = mix(texture2D(map, q).rgb, texture2D(map, q2).rgb, vZone.z);
          vec3 scr = mix(texture2D(tScrub, q * 1.4).rgb, texture2D(tScrub, q2 * 1.4 + 0.5).rgb, vZone.z);
          // from afar scrub is a canopy of separate shrubs: big dark gaps between them (a very large, slow sample of the tile)
          float gap = smoothstep(0.18, 0.42, texture2D(tScrub, q * 0.09 + 0.2).g);
          scr *= mix(0.55, 1.08, gap);
          vec3 gc = mix(dry, scr, vZone.x);
          gc = mix(gc, gc * vec3(0.62, 0.55, 0.47), vZone.y);
          // the photo already holds the sun's light: as a surface colour it is darker and a little greyer, and scrub darker still
          // (its shadowed depth between the shrubs); a slow noise varies it by +/-12% so a slope does not read as one flat colour
          gc *= mix(0.74, 0.6, vZone.x) * (0.88 + 0.24 * vZone.z);
          gc = mix(vec3(dot(gc, vec3(0.299, 0.587, 0.114))), gc, 0.85);
          diffuseColor.rgb *= gc;`);
      };
      m.customProgramCacheKey = () => 'ground-zones';
    } else m.map = groundTexture(treesData.fill.palette.concat(['#8a7d5c', '#a3946c']), S, 11);   // offline: the painted fallback
    const mesh = new THREE.Mesh(g, m); mesh.name = 'scenery:ground'; mesh.receiveShadow = true; mesh.userData = { kind: 'scenery', noPick: true }; group.add(mesh);
    // street frontage: gravel shoulder, asphalt, the bed by the driveway (measured; frontage.js)
    group.add(buildStreet(site, { lite }));
  }

  // far view: the deck panorama projected onto the far terrain
  let farMesh = null;
  const tl = new THREE.TextureLoader();
  const panoTex = await tl.loadAsync(at(lite && !ctx.sharpPano ? sur.pano.imageLite : sur.pano.image)).catch(() => null);
  if (panoTex) { panoTex.colorSpace = THREE.SRGBColorSpace; panoTex.anisotropy = 8; farMesh = buildFarDome(site, sur, panoTex, tier); group.add(farMesh); NO_AO.add(farMesh); }

  // trees
  const sun = ctx.lighting?.sun;
  let hemi = null;
  const sunToView = (r, sc, cam) => {
    if (sun) SUN_VIEW.value.copy(sun.position).sub(sun.target.position).normalize().transformDirection(cam.matrixWorldInverse);
    hemi ||= sc.children.find(o => o.isHemisphereLight) || null;
    const k = hemi && sc.environment ? sc.environmentIntensity : 0;
    if (hemi) { SKY_FILL.value.copy(hemi.color).multiplyScalar(k * SKY_TUNE.fill); SKY_SHEEN.value.copy(hemi.color).multiplyScalar(k * SKY_TUNE.sheen); }
  };
  const trees = [];
  // foliage stays out of the building: inside a level's outline (from just under its floor to its ceiling, the roof for the top one) and over the decks
  const solids = [];
  { const lvs = Object.values(model.levels).filter(l => l.footprint?.length), top = Math.max(...lvs.map(l => l.elevation));
    for (const l of lvs) solids.push({ poly: l.footprint, z0: l.elevation - 0.5, z1: l.elevation + (l.elevation === top ? 5.2 : 3.6) });
    for (const d of site.decks || []) { let poly = d.polygon; if (typeof poly === 'string') { const [, ln, k] = poly.split(':'); poly = model.levels[ln]?.rooms.get(k)?.polygon; } if (poly) solids.push({ poly, z0: (d.elevation ?? 0) - 0.4, z1: (d.elevation ?? 0) + 2.3 }); } }
  const keepOut = makeKeepOut(solids);
  const leafMats = new Map(), barkMats = new Map();
  for (const t of treesData.trees) {
    const geo = treeGeometry(t, groundAt, tier, keepOut), key = t.leaf + '|' + t.palette.join(',');
    if (!leafMats.has(key)) {
      const map = leafAtlas(t.leaf, t.palette, S, hashStr(key));
      // diffuse only: layered leaf cards under the full PBR shader (every interior light, window portals) cost ~25 ms a frame at 2x
      const m = outdoor(new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true }));
      skyFill(leafShading(m));
      const dm = leafDepth(map, t.leaf === 'pinnate' ? 0.5 : 0.35);
      leafMats.set(key, { m, dm });
    }
    const bkey = t.bark.join(','); if (!barkMats.has(bkey)) barkMats.set(bkey, skyFill(outdoor(new THREE.MeshLambertMaterial({ map: barkTexture(t.bark, lite ? 64 : 128, hashStr(bkey)) }))));
    const g = new THREE.Group(); g.name = 'tree:' + t.id; g.userData = { kind: 'scenery', noPick: true, tree: t.id };
    const wood = new THREE.Mesh(toGeometry(geo.wood), barkMats.get(bkey)); wood.castShadow = wood.receiveShadow = true;
    const { m, dm } = leafMats.get(key), lv = new THREE.Mesh(toGeometry(geo.leaves, true), m); lv.customDepthMaterial = dm; lv.castShadow = lv.receiveShadow = true; lv.onBeforeRender = sunToView;
    for (const o of [wood, lv]) o.userData = { kind: 'scenery', noPick: true };
    g.add(wood, lv); group.add(g); NO_AO.add(lv);
    // sun-hours stand-ins: crown at 85% (light gets through the edges) and the trunk
    const cp = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial()); cp.position.copy(geo.crown.center); cp.scale.copy(geo.crown.radii).multiplyScalar(0.85); occluder.add(cp);
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(t.trunkDia / 2, t.trunkDia / 2, t.crown.base + 0.3, 6), new THREE.MeshBasicMaterial()); tr.position.copy(P(t.base[0], t.base[1], geo.ground + (t.crown.base + 0.3) / 2)); occluder.add(tr);
    trees.push({ t, g, shown: true, center: geo.crown.center, radius: Math.max(geo.crown.radii.x, geo.crown.radii.y, geo.crown.radii.z) });
  }

  // fill planting: low shrubs scattered by a fixed seed on the slope and side yards, off decks, stairs, paths and trunks
  {
    const f = treesData.fill, r = rng(f.seed), n = lite ? f.lite : f.count, blocked = [];
    for (const lv of Object.values(model.levels)) { blocked.push(...lv.floorPolys, ...lv.wallPolys); if (lv.footprint?.length) blocked.push(lv.footprint); }
    for (const d of site.decks || []) if (Array.isArray(d.polygon)) blocked.push(d.polygon);
    const near = (x, y) => blocked.some(p => pointInPolygon([x, y], p) || pointInPolygon([x + 0.9, y], p) || pointInPolygon([x - 0.9, y], p) || pointInPolygon([x, y + 0.9], p) || pointInPolygon([x, y - 0.9], p))
      || treesData.trees.some(t => Math.hypot(t.base[0] - x, t.base[1] - y) < 1.6) || (site.sideStair && x > site.sideStair.x0 - 0.8 && x < site.sideStair.x1 + 0.8 && y > site.sideStair.yTop - 1 && y < site.sideStair.yBottom + 3)
      || (site.paths || []).some(q => x > q.x0 - 0.6 && x < q.x1 + 0.6 && y > q.y0 && y < q.y1);
    let made = 0, tries = 0, merged = { wood: { pos: [], nor: [], uv: [], idx: [] }, leaves: { pos: [], nor: [], uv: [], col: [], idx: [] } };
    while (made < n && tries++ < n * 40) {
      const z = f.zones[(r() * f.zones.length) | 0], x = z[0] + r() * (z[2] - z[0]), y = z[1] + r() * (z[3] - z[1]); if (near(x, y)) continue;
      const h = f.height[0] + r() * (f.height[1] - f.height[0]), w = h * (0.9 + r() * 0.6);
      const sh = { id: 'fill' + made, form: 'shrub', leaf: 'lanceolate', base: [x, y], ground: null, height: h, crown: { spread: [w, w * (0.8 + r() * 0.3)], base: 0.15, offset: [0, 0], shape: 'round' }, trunks: 1, trunkDia: 0.05, palette: f.palette, bark: ['#3b3222', '#4a3727', '#63594c'] };
      const geo = treeGeometry(sh, groundAt, 'lite', keepOut);
      for (const k of ['wood', 'leaves']) { const src = geo[k], dst = merged[k], o = dst.pos.length / 3; dst.pos.push(...src.pos); dst.nor.push(...src.nor); dst.uv.push(...src.uv); if (src.col) dst.col.push(...src.col); dst.idx.push(...src.idx.map(i => i + o)); }
      made++;
    }
    if (made) {
      const map = leafAtlas('lanceolate', f.palette, S, 99), m = outdoor(new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true }));
      skyFill(leafShading(m));
      const lv = new THREE.Mesh(toGeometry(merged.leaves, true), m); lv.customDepthMaterial = leafDepth(map, 0.35);
      lv.castShadow = lv.receiveShadow = true; lv.onBeforeRender = sunToView; lv.name = 'scenery:fill'; lv.userData = { kind: 'scenery', noPick: true }; group.add(lv); NO_AO.add(lv);
    }
    // ground cover (full tier only): grass tufts on the dry ground and low shrub clumps on the scrub, within ~25 m of the house,
    // so the slope has depth at eye level. Instanced: two draw calls in all.
    if (!lite) group.add(...groundCover(site, carve, treesData.trees, groundAt, near, sur));
    // neighbours' houses and the wooded hillside (neighbors.js): a few lit windows after dusk
    const hood = buildNeighbors({ sur, lite, groundAt: (x, y) => surroundZ(site, sur, x, y, carve), foliage: foliageTexture, noise: valueNoise });
    for (const m of hood.meshes) { group.add(m); AO_OFF_AT_PANO.add(m); } PANO_AT.p = P(...sur.pano.camera);
    (model.lampHooks ||= []).push((on, day) => hood.setDay(day)); hood.setDay(smooth(-3, 9, ctx.lighting?.state?.alt ?? 45));

  }

  // measured skyline as a far ring for sun hours (the hill east of the deck hides the early sun)
  // the neighbouring houses shade the driveway and patio in winter: invisible boxes for sun hours only (surround.json shade; never drawn)
  for (const b of sur.shade || []) { const [x0, y0, x1, y1] = b.rect, [z0, z1] = b.z, m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0), new THREE.MeshBasicMaterial());
    m.position.copy(P((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)); m.name = 'shade:' + b.id; occluder.add(m); }
  const profile = horizon && horizon.profile;
  if (profile && profile.length > 1) {
    const R = 450, cam = sur.pano.camera, pos = [], idx = [];
    for (const [b, el] of profile) { const rel = (b - sur.bearingDeg) * RAD, x = cam[0] + Math.sin(rel) * R, y = cam[1] + Math.cos(rel) * R, top = cam[2] + Math.tan(el * RAD) * R; const lo = P(x, y, -400), hi = P(x, y, top); pos.push(lo.x, lo.y, lo.z, hi.x, hi.y, hi.z); }
    for (let i = 0; i < profile.length - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); occluder.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  }

  vp.scene.add(group);
  ctx.lighting?.sun?.shadow?.camera?.layers.enable(1);

  // focus (focus.js): zoomed in, the ground, street and plants past the lot go and neighbours and trees step back to 15%;
  // a neighbour's house or hillside tree between the camera and the house turns see-through at any zoom. Off in Walk.
  {
    const houseBox = new THREE.Box3().setFromObject(model.group);
    const rule = n => /^scenery:(neighbour|woods)/.test(n) ? { way: true, island: true, keep: 0.15 } : /^scenery:(ground|street|grass|shrubs|fill)$/.test(n) ? { island: true, keep: 0 } : n.startsWith('tree:') ? { island: true, keep: 0.15 } : null;
    for (const top of group.children) { const opt = rule(top.name); if (opt) top.traverse(o => { if (o.material) for (const m of [].concat(o.material)) focusMaterial(m, opt); }); }
    createFocus({ vp, mode: () => ctx.views?.mode, houseBox, lot: sur.focus?.lot || [-10.5, -12.5, 9.5, 22] });
  }

  // trees that stand between the camera and the house hide when looking down into a level (not in Walk); none in Plan
  const seg = new THREE.Line3(), tmp = new THREE.Vector3();
  vp.onFrame.push(() => {
    if (!group.visible) return; const mode = ctx.views && ctx.views.mode, cam = vp.camera.position, target = vp.controls.target; let changed = false;
    seg.set(cam, target);
    for (const tr of trees) {
      let show = true;
      if (mode === 'plan') show = false;
      else if (mode !== 'walk') { seg.closestPointToPoint(tr.center, true, tmp); show = tmp.distanceTo(tr.center) > tr.radius + 0.8 || cam.distanceTo(tr.center) > cam.distanceTo(target) + tr.radius; }
      if (tr.shown !== show) { tr.shown = show; tr.g.traverse(o => o.layers.set(show ? 0 : 1)); changed = true; }   // layer 1: still casts its shadow
    }
    if (changed) vp.requestRender();
  });

  // daylight tint of the photo backdrop
  const tint = () => {
    if (!farMesh) return; const alt = ctx.lighting?.state?.alt ?? 45, day = smooth(-4, 8, alt), gold = smooth(20, 2, alt) * smooth(-6, 1, alt);
    const c = farMesh.material.uniforms.tint.value; c.setRGB(0.025, 0.03, 0.05).lerp(new THREE.Color(1, 1, 1), day); c.multiply(new THREE.Color(1, 1, 1).lerp(new THREE.Color(1.1, 0.9, 0.74), gold * 0.7));
  };
  bus.addEventListener('time', () => { tint(); vp.requestRender(); }); tint();

  const LSK = 'home3d.scenery';
  const api = {
    group, occluder, trees: trees.map(x => x.t), horizon: profile || [], visible: true,
    horizonAt: b => horizonAt(profile, b),
    setVisible(v) {
      api.visible = group.visible = !!v; try { localStorage.setItem(LSK, v ? '1' : '0'); } catch { /* blocked */ }
      ctx.lighting?.setHorizon?.(v && profile ? b => horizonAt(profile, b) : null);
      vp.invalidateShadows?.(); ctx.tools?.sunhours?.invalidate?.(); bus.dispatchEvent(new CustomEvent('viewopt')); vp.requestRender(4);
    },
  };
  let start = true; try { start = localStorage.getItem(LSK) !== '0'; } catch { /* blocked */ }
  api.setVisible(start);
  return api;
}
