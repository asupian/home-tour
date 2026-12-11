// Named architectural materials with procedural (canvas) colour and bump maps. UVs are in metres.
import * as THREE from 'three';

const HAS_DOM = typeof document !== 'undefined';
const cache = new Map();
let HI = false;
/** Full-quality tier: finer wood textures. Call before the first mat(). */
export function setDetail(hi) { HI = !!hi; }
const cfg = { stucco: '#687480', trim: '#1f2124', roofing: '#3a3d42' };
export function setPalette(p) { Object.assign(cfg, p); for (const k of ['stucco', 'fascia', 'roofing', 'garageDoor']) cache.delete(k); }

function rnd(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function shade(hex, f) { const c = new THREE.Color(hex); c.offsetHSL(0, 0, f); return '#' + c.getHexString(); }

function maps(S, draw, tile, aniso = 8) {
  if (!HAS_DOM) return {};
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const c = mk(), b = mk(), g = c.getContext('2d'), h = b.getContext('2d');
  h.fillStyle = '#808080'; h.fillRect(0, 0, S, S);
  draw(g, h, S);
  // phones: keep half the resolution (drawn full size, then scaled, so the pattern is the same): a quarter of the memory
  const half = c => { if (HI || S < 256) return c; const d = document.createElement('canvas'); d.width = d.height = S / 2; const x = d.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, S / 2, S / 2); return d; };
  const t = c => { const x = new THREE.CanvasTexture(c); x.wrapS = x.wrapT = THREE.RepeatWrapping; x.repeat.set(1 / tile, 1 / tile); x.anisotropy = aniso; return x; };
  const map = t(half(c)); map.colorSpace = THREE.SRGBColorSpace;
  return { map, bumpMap: t(half(b)) };
}

/** Soft round dabs that wrap at the edges, so the texture tiles without a seam. */
function dabs(g, S, n, r0, r1, a, r, tone = () => (r() < 0.5 ? 0 : 255)) {
  for (let i = 0; i < n; i++) { const x = r() * S, y = r() * S, rad = r0 + r() * (r1 - r0), v = Math.round(tone()), al = a * (0.4 + r() * 0.6);
    for (const ox of (x < rad ? [0, S] : x > S - rad ? [0, -S] : [0])) for (const oy of (y < rad ? [0, S] : y > S - rad ? [0, -S] : [0])) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad); gr.addColorStop(0, `rgba(${v},${v},${v},${al})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2); } }
}
// Gloss is never even on a real surface: footpaths on a floor, wiped patches on a counter, fingerprints on steel.
let wearCanvas = null;
function wear(tile) {
  if (!HAS_DOM) return null;
  if (!wearCanvas) { const S = 512, c = wearCanvas = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), r = rnd(91); g.fillStyle = '#dcdcdc'; g.fillRect(0, 0, S, S);
    dabs(g, S, 70, 40, 150, 0.22, r, () => 150 + r() * 105); dabs(g, S, 500, 6, 28, 0.14, r, () => 140 + r() * 115);
    for (let i = 0; i < 900; i++) { const v = Math.round(150 + r() * 105); g.strokeStyle = `rgba(${v},${v},${v},${0.05 + r() * 0.1})`; g.lineWidth = 0.5 + r() * 1.5; const x = r() * S, y = r() * S, a = r() * 6.3, l = 6 + r() * 40; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); } }
  const t = new THREE.CanvasTexture(wearCanvas); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / tile, 1 / tile); t.anisotropy = 8; return t;
}
/** Hand-finished plaster / painted drywall: fine roller stipple over slow trowel undulation. */
function plasterTex(color) { return (g, h, S) => { const r = rnd(21); g.fillStyle = color; g.fillRect(0, 0, S, S); dabs(g, S, 60, S / 12, S / 4, 0.018, r); noise(g, S, S * 6, 0.02, r);
  dabs(h, S, 40, S / 10, S / 3.5, 0.22, r, () => 40 + r() * 175); dabs(h, S, S * 9, 1.6, 4.5, 0.4, r, () => 60 + r() * 150);
  for (let i = 0; i < 26; i++) { h.strokeStyle = `rgba(${r() < 0.5 ? 70 : 185},${r() < 0.5 ? 70 : 185},${r() < 0.5 ? 70 : 185},0.1)`; h.lineWidth = 2 + r() * 5; h.beginPath(); h.arc(r() * S, r() * S, S * (0.15 + r() * 0.4), r() * 6.3, r() * 6.3 + 0.5 + r()); h.stroke(); } }; }
/** Sprayed or rolled paint on joinery: faint orange peel. */
function paint(color) { return (g, h, S) => { const r = rnd(33); g.fillStyle = color; g.fillRect(0, 0, S, S); dabs(h, S, S * 7, 2, 5, 0.3, r, () => 70 + r() * 120); }; }
function quartzTex(color) { return (g, h, S) => { const r = rnd(45); g.fillStyle = color; g.fillRect(0, 0, S, S); dabs(g, S, 50, S / 10, S / 3, 0.035, r, () => 150 + r() * 105); noise(g, S, S * 12, 0.07, r);
  for (let i = 0; i < 7; i++) { g.strokeStyle = `rgba(120,112,100,${0.05 + r() * 0.07})`; g.lineWidth = 0.6 + r() * 1.6; let x = r() * S, y = r() * S; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 9; k++) { x += (r() - 0.3) * S * 0.14; y += (r() - 0.5) * S * 0.1; g.lineTo(x, y); } g.stroke(); } }; }
function brushed(color) { return (g, h, S) => { const r = rnd(57); g.fillStyle = color; g.fillRect(0, 0, S, S);
  for (let i = 0; i < S * 5; i++) { const y = r() * S, v = r() < 0.5 ? 0 : 255, a = 0.006 + r() * 0.016; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(0, y, S, 0.6 + r()); h.fillStyle = `rgba(${v},${v},${v},${a * 4})`; h.fillRect(0, y, S, 0.6 + r()); } }; }

function noise(g, S, n, a, r) { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * a})`; const s = 1 + r() * 2.5; g.fillRect(r() * S, r() * S, s, s); } }

/** Boards running along U (horizontal rows) or V (columns). rows = boards per tile. */
function boards(color, rows, { vertical = false, vary = 0.05, joints = true, groove = 0.35, knots = 0, seed = 1 } = {}) {
  return (g, h, S) => {
    const r = rnd(seed), bw = S / rows;
    if (vertical) { g.translate(S, 0); g.rotate(Math.PI / 2); h.translate(S, 0); h.rotate(Math.PI / 2); }
    for (let i = 0; i < rows; i++) {
      const y = i * bw; let x = -r() * S * 0.6;
      while (x < S) {
        const len = joints ? S * (0.35 + r() * 0.55) : S * 2;
        g.fillStyle = shade(color, (r() - 0.5) * 2 * vary); g.fillRect(x, y, len, bw);
        for (let k = 0, kn = Math.round(9 * S / 1024); k < kn; k++) { if (S > 1024 && r() < 0.5) { const yy = y + r() * bw, v = r() < 0.5 ? 60 : 200; h.fillStyle = `rgba(${v},${v},${v},0.25)`; h.fillRect(x, yy, len, 1); } g.strokeStyle = `rgba(${r() < 0.6 ? '90,60,30' : '255,255,255'},${0.03 + r() * 0.06})`; g.lineWidth = 0.6 + r(); const yy = y + r() * bw; g.beginPath(); g.moveTo(x, yy); g.bezierCurveTo(x + len * 0.3, yy + (r() - 0.5) * bw * 0.5, x + len * 0.7, yy + (r() - 0.5) * bw * 0.5, x + len, yy + (r() - 0.5) * bw * 0.3); g.stroke(); }
        if (r() < knots) { const kx = x + r() * len, ky = y + bw * (0.3 + r() * 0.4), kr = bw * (0.08 + r() * 0.1); g.fillStyle = 'rgba(90,55,25,0.55)'; g.beginPath(); g.ellipse(kx, ky, kr * 1.6, kr, 0, 0, 7); g.fill(); }
        if (joints) { g.fillStyle = `rgba(40,25,10,${groove * 0.7})`; g.fillRect(x + len - 1, y, 1.5, bw); h.fillStyle = '#505050'; h.fillRect(x + len - 1, y, 2, bw); }
        x += len;
      }
      g.fillStyle = `rgba(40,25,10,${groove})`; g.fillRect(0, y, S, Math.max(1.2, S / 700)); h.fillStyle = '#303030'; h.fillRect(0, y, S, Math.max(2, S / 400));
    }
    g.setTransform(1, 0, 0, 1, 0, 0); h.setTransform(1, 0, 0, 1, 0, 0);
  };
}
function speckle(color, n = 9000, a = 0.06, bump = 0.5) { return (g, h, S) => { const r = rnd(7); g.fillStyle = color; g.fillRect(0, 0, S, S); noise(g, S, n, a, r); if (bump) noise(h, S, n, bump, rnd(11)); }; }
/** Courtyard concrete (photo 08): slabs scored on the diagonal, a small dark stone diamond set where the joints cross. One tile = one diamond. */
function diamondPaving(color, joint, inlay) {
  return (g, h, S) => { const r = rnd(8); g.fillStyle = color; g.fillRect(0, 0, S, S); noise(g, S, 6000, 0.05, r);
    for (const [ctx, col, w] of [[g, joint, 2.5], [h, '#303030', 3.5]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(0, S / 2); ctx.lineTo(S / 2, 0); ctx.lineTo(S, S / 2); ctx.lineTo(S / 2, S); ctx.closePath(); ctx.stroke(); }
    const d = S * 0.03; g.fillStyle = inlay; for (const [x, y] of [[0, S / 2], [S / 2, 0], [S, S / 2], [S / 2, S]]) { g.beginPath(); g.moveTo(x - d * 1.7, y); g.lineTo(x, y - d); g.lineTo(x + d * 1.7, y); g.lineTo(x, y + d); g.closePath(); g.fill(); } };
}
function grid(color, nx, ny, grout = '#b9b5ae', vary = 0.02) {
  return (g, h, S) => { const r = rnd(5), w = S / nx, t = S / ny; g.fillStyle = grout; g.fillRect(0, 0, S, S); h.fillStyle = '#404040'; h.fillRect(0, 0, S, S);
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { g.fillStyle = shade(color, (r() - 0.5) * 2 * vary); g.fillRect(i * w + 1.5, j * t + 1.5, w - 3, t - 3); h.fillStyle = '#808080'; h.fillRect(i * w + 2, j * t + 2, w - 4, t - 4); }
    noise(g, S, 3000, 0.03, r); };
}
function shingles(color) { return (g, h, S) => { const r = rnd(3), rows = 10, rh = S / rows; g.fillStyle = color; g.fillRect(0, 0, S, S);
  for (let j = 0; j < rows; j++) { let x = -r() * 40; while (x < S) { const w = S / 8 * (0.7 + r() * 0.6); g.fillStyle = shade(color, (r() - 0.5) * 0.07); g.fillRect(x, j * rh, w - 1, rh - 1); x += w; } g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, j * rh + rh - 2, S, 2); h.fillStyle = '#303030'; h.fillRect(0, j * rh + rh - 3, S, 3); }
  noise(g, S, 12000, 0.08, r); noise(h, S, 12000, 0.4, r); }; }

const DEFS = {
  maple: () => ({ rough: 0.4, bump: 0.004, wear: 3.3, ...maps(HI ? 2048 : 1024, boards('#e3cba6', 24, { vary: 0.035, groove: 0.22, seed: 2 }), 2, 16) }),
  oak: () => ({ rough: 0.46, bump: 0.004, wear: 3.3, ...maps(HI ? 2048 : 1024, boards('#cfae80', 16, { vary: 0.05, groove: 0.28, seed: 4 }), 2, 16) }),
  woodCeiling: () => ({ rough: 0.62, bump: 0.012, ...maps(HI ? 2048 : 1024, boards('#dcb479', 14, { vertical: true, vary: 0.05, joints: false, groove: 0.5, knots: 0.9, seed: 6 }), 2, 16) }),
  beam: () => ({ rough: 0.6, bump: 0.003, ...maps(256, boards('#c9995c', 8, { vary: 0.04, joints: false, groove: 0.3, seed: 8 }), 0.32) }),
  trimWood: () => ({ rough: 0.5, ...maps(256, boards('#bd8d58', 3, { vary: 0.03, joints: false, groove: 0.05, seed: 9 }), 0.4) }),
  entryDoor: () => ({ rough: 0.5, ...maps(256, boards('#8a5a35', 5, { vertical: true, vary: 0.04, joints: false, groove: 0.4, seed: 10 }), 0.9) }),
  deckCoat: () => ({ rough: 0.9, bump: 0.004, ...maps(512, speckle('#b9b6ad', 14000, 0.05, 0.3), 1.5) }),   // grey waterproof coating on the main deck (2025 inspection photos)
  galv: () => ({ color: '#aeb3b6', rough: 0.55, metal: 0.75 }),      // galvanized steel side stair
  gateWood: () => ({ rough: 0.85, bump: 0.01, ...maps(256, boards('#a98a62', 4, { vary: 0.06, joints: false, groove: 0.3, seed: 21 }), 0.6) }),
  deckWood: () => ({ rough: 0.75, bump: 0.01, ...maps(512, boards('#7b4f33', 14, { vary: 0.05, joints: true, groove: 0.6, seed: 13 }), 2) }),     // stained redwood, lower decks (photos 37-40, 44)
  deck: () => ({ rough: 0.8, bump: 0.01, ...maps(512, boards('#8f867d', 14, { vary: 0.04, joints: false, groove: 0.6, seed: 12 }), 2) }),
  plaster: () => ({ color: '#f2eee7', rough: 0.9, bump: 0.006, ...maps(HI ? 1024 : 512, plasterTex('#f2eee7'), 1.7) }),
  ceilingWhite: () => ({ color: '#f7f5f0', rough: 0.94, bump: 0.005, ...maps(512, plasterTex('#f7f5f0'), 1.9) }),
  stucco: () => ({ rough: 0.97, bump: 0.02, ...maps(512, speckle(cfg.stucco, 26000, 0.09, 0.7), 1.5) }),
  tile: () => ({ wear: 2.3, rough: 0.35, bump: 0.004, ...maps(512, grid('#d8d4cc', 2, 4), 1.2) }),
  tileDark: () => ({ wear: 2.3, rough: 0.4, bump: 0.004, ...maps(512, grid('#5d6163', 2, 2, '#4a4d4f'), 1.2) }),
  tileTerracotta: () => ({ wear: 1.7, rough: 0.3, bump: 0.003, ...maps(512, grid('#cf9f7f', 2, 12, '#b98868', 0.012), 0.9) }),   // primary-bath shower (photo 21)
  doorYellow: () => ({ color: '#e2b21c', rough: 0.45 }),     // ADU entry door (photo 31)
  cabinetGreige: () => ({ color: '#d9ccba', rough: 0.5 }),     // bath 2 vanity (photo 24)
  graphite: () => ({ color: '#3b3d40', rough: 0.3, metal: 0.6 }),   // washer and dryer (photo 30)
  nicheWood: () => ({ color: '#b8956a', rough: 0.6 }),
  stairFir: () => ({ color: '#d29f69', rough: 0.55 }),     // stair guards, posts and handrails: clear fir (panos 45-51)      // wood-lined wall niches, ADU (photos 33, 35)
  sinkBlue: () => ({ color: '#2f5f8f', rough: 0.25 }),
  cabinetCream: () => ({ color: '#ebe3d0', rough: 0.45 }),    // upper bath vanity (photo 28)
  tilePink: () => ({ wear: 2.0, rough: 0.45, bump: 0.004, ...maps(512, grid('#d9b9a6', 4, 4, '#efe6dc', 0.03), 0.8) }),   // upper bath floor (photo 28)
  tileSlatWood: () => ({ rough: 0.55, bump: 0.004, ...maps(256, boards('#c9a47c', 14, { vertical: true, vary: 0.03, joints: false, groove: 0.12, seed: 31 }), 0.6) }),   // fluted wood-look tile, ADU shower (photo 36)
  brass: () => ({ color: '#b8935a', rough: 0.3, metal: 1 }),   // ADU bath hardware (photos 35, 36)
  leather: () => ({ color: '#8a4b32', rough: 0.6 }),
  barnWood: () => ({ rough: 0.7, bump: 0.008, ...maps(256, boards('#c9a57c', 7, { vary: 0.07, joints: false, groove: 0.3, seed: 31 }), 1.3) }),
  tileWall: () => ({ wear: 1.7, rough: 0.25, bump: 0.003, ...maps(512, grid('#efede8', 4, 8, '#d9d6cf', 0.012), 0.8) }),
  concrete: () => ({ rough: 0.85, bump: 0.006, ...maps(512, speckle('#a3a29d', 16000, 0.07, 0.4), 2) }),
  hearth: () => ({ wear: 1.3, rough: 0.6, bump: 0.004, ...maps(256, speckle('#55585b', 8000, 0.08, 0.3), 1) }),
  carpet: () => ({ rough: 1, bump: 0.01, ...maps(256, speckle('#cbc4b8', 22000, 0.09, 0.8), 0.6) }),
  roofing: () => ({ rough: 0.95, bump: 0.015, ...maps(512, shingles(cfg.roofing), 1.6) }),
  laminateGreige: () => ({ color: '#d8cfc4', rough: 0.4 }),   // upper bath counter (photo 28)
  tilePeach: () => ({ rough: 0.35, bump: 0.003, ...maps(256, grid('#e2bfae', 4, 1, '#efe6dc', 0.03), 0.45) }),   // its one-row tile splash
  quartz: () => ({ color: '#eeebe5', rough: 0.22, wear: 1.9, ...maps(512, quartzTex('#eeebe5'), 1.4) }),
  cabinetWhite: () => ({ color: '#eceae5', rough: 0.45, bump: 0.0012, wear: 1.6, ...maps(256, paint('#eceae5'), 0.22) }),
  cabinetGrey: () => ({ color: '#3d444b', rough: 0.45, bump: 0.0012, wear: 1.6, ...maps(256, paint('#3d444b'), 0.22) }),
  cabinetWood: () => ({ rough: 0.5, ...maps(256, boards('#d9bf97', 4, { vertical: true, vary: 0.02, joints: false, groove: 0.04, seed: 14 }), 1) }),
  steel: () => ({ color: '#b9bcbf', rough: 0.32, metal: 0.9, bump: 0.0004, wear: 0.9, ...maps(512, brushed('#b9bcbf'), 0.3) }),
  blackMetal: () => ({ color: '#1c1d1f', rough: 0.45, metal: 0.7, wear: 0.8 }),
  chrome: () => ({ color: '#e3e5e7', rough: 0.12, metal: 1, wear: 0.6 }),
  frameWhite: () => ({ color: '#eeece7', rough: 0.5, bump: 0.0012, ...maps(256, paint('#eeece7'), 0.22) }),
  doorWhite: () => ({ color: '#f1efea', rough: 0.5, bump: 0.0014, wear: 1.2, ...maps(256, paint('#f1efea'), 0.22) }),
  garageDoor: () => ({ color: shade(cfg.stucco, -0.04), rough: 0.7 }),
  fascia: () => ({ color: cfg.trim, rough: 0.8 }),
  cut: () => ({ color: '#33353a', rough: 0.9 }),
  white: () => ({ color: '#f4f2ee', rough: 0.5 }),
  stuccoLight: () => ({ rough: 0.97, bump: 0.02, ...maps(512, speckle('#d6d6d2', 26000, 0.05, 0.7), 1.5) }),
  porcelain: () => ({ color: '#f7f6f3', rough: 0.15, wear: 1.1 }),
  black: () => ({ color: '#141414', rough: 0.6 }),
  soil: () => ({ color: '#5b5346', rough: 1 }),
  paving: () => ({ rough: 0.9, bump: 0.005, ...maps(512, diamondPaving('#a6a5a0', '#807e79', '#4a524f'), 1.9) }),   // was a square 0.8 m grid
  mulch: () => ({ color: '#2a2623', rough: 1 }),
  water: () => ({ color: '#3f7f8f', rough: 0.08, metal: 0.2, opacity: 0.85 }),
  mirror: () => ({ color: '#e9eef0', rough: 0.03, metal: 1 }),
  glass: () => ({ color: '#d5e6ea', rough: 0.03, metal: 0, opacity: 0.16, glass: true }),
  glassFrost: () => ({ color: '#eef3f3', rough: 0.4, opacity: 0.45, glass: true }),
  fire: () => ({ color: '#1a1512', rough: 0.9, emissive: '#ff7a2a', emissiveIntensity: 0.0 }),
  lightOn: () => ({ color: '#fff6e5', rough: 0.6, emissive: '#ffe2b0', emissiveIntensity: 0.6 }),
};

const OUTDOOR = new Set(['stucco', 'roofing', 'paving', 'deck', 'deckWood', 'deckCoat', 'doorYellow', 'galv', 'gateWood', 'fascia', 'garageDoor', 'soil', 'water']);
export function mat(name) {
  if (cache.has(name)) return cache.get(name);
  const d = (DEFS[name] || (() => ({ color: name.startsWith('#') ? name : '#ff00ff' })))();
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(d.map ? '#ffffff' : (d.color || '#ffffff')), roughness: d.rough ?? 0.8, metalness: d.metal ?? 0, map: d.map || null, flatShading: !!d.flat });
  if (d.bumpMap && d.bump) { m.bumpMap = d.bumpMap; m.bumpScale = d.bump * 100; }
  if (d.wear) { const w = wear(d.wear); if (w) { m.roughnessMap = w; m.roughness = Math.min(1, (d.rough ?? 0.8) / 0.84); } }
  if (d.opacity !== undefined) { m.transparent = true; m.opacity = d.opacity; }
  if (d.glass) { m.depthWrite = false; m.side = THREE.DoubleSide; m.envMapIntensity = 1.6; }
  if (d.side2) m.side = THREE.DoubleSide;
  if (d.vertex) m.vertexColors = true;
  if (d.emissive) { m.emissive = new THREE.Color(d.emissive); m.emissiveIntensity = d.emissiveIntensity; }
  if (OUTDOOR.has(name)) { m.envMapIntensity = 2.2; m.userData.outdoor = true; }          // outdoors the whole sky lights a surface; indoors it comes through the windows
  m.name = name; m.userData.noShadow = !!d.glass;
  cache.set(name, m);
  return m;
}
export const MATERIAL_NAMES = Object.keys(DEFS);
