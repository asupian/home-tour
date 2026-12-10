// Shared primitives for furniture builders. All positions: (x, z) = centre, y = BOTTOM of the part.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const HAS_DOM = typeof document !== 'undefined';
const matCache = new Map();

/** Cached MeshStandardMaterial. opts: {rough, metal, opacity, emissive, emissiveIntensity, side, map, flat} */
export function M(color, opts = {}) {
  const key = color + JSON.stringify({ ...opts, map: opts.map ? opts.map.uuid : 0, bumpMap: opts.bumpMap ? opts.bumpMap.uuid : 0, roughMap: opts.roughMap ? opts.roughMap.uuid : 0 });
  if (matCache.has(key)) return matCache.get(key);
  const phys = opts.sheen || opts.clearcoat;
  const m = new (phys ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({
    color: new THREE.Color(color), roughness: opts.rough ?? 0.8, metalness: opts.metal ?? 0,
    map: opts.map || null, flatShading: !!opts.flat, side: opts.side ?? THREE.FrontSide,
  });
  if (opts.opacity !== undefined && opts.opacity < 1) { m.transparent = true; m.opacity = opts.opacity; }
  if (opts.emissive) { m.emissive = new THREE.Color(opts.emissive); m.emissiveIntensity = opts.emissiveIntensity ?? 1; }
  if (opts.alphaTest) m.alphaTest = opts.alphaTest;
  if (opts.bumpMap) { m.bumpMap = opts.bumpMap; m.bumpScale = opts.bump ?? 1; }
  if (opts.roughMap) { m.roughnessMap = opts.roughMap; m.roughness = Math.min(1, m.roughness / 0.84); }
  if (opts.sheen) { m.sheen = opts.sheen; m.sheenRoughness = opts.sheenRough ?? 0.5; m.sheenColor = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55); }
  if (opts.clearcoat) { m.clearcoat = opts.clearcoat; m.clearcoatRoughness = opts.clearcoatRough ?? 0.25; }
  matCache.set(key, m);
  return m;
}

function canvasTex(key, w, h, draw, repeat) {
  if (!HAS_DOM) return null;
  const k = 'tex:' + key;
  if (matCache.has(k)) return matCache.get(k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  matCache.set(k, t);
  return t;
}

function grayTex(key, S, draw, repeat) { const t = canvasTex('g:' + key, S, S, draw, repeat); if (t) t.colorSpace = THREE.NoColorSpace; return t; }
const weaveBump = () => grayTex('weave2', 512, (g, w, h) => { g.fillStyle = '#6e6e6e'; g.fillRect(0, 0, w, h); const r = rnd(41), c = 8;   // plain weave: threads pass over and under
  for (let j = 0; j < h / c; j++) for (let i = 0; i < w / c; i++) { const over = (i + j) % 2 === 0, x = i * c, y = j * c, v = 150 + r() * 70; const gr = over ? g.createLinearGradient(x, y, x, y + c) : g.createLinearGradient(x, y, x + c, y); gr.addColorStop(0, 'rgb(70,70,70)'); gr.addColorStop(0.5, `rgb(${v},${v},${v})`); gr.addColorStop(1, 'rgb(70,70,70)'); g.fillStyle = gr; if (over) g.fillRect(x - 1, y + 0.5, c + 2, c - 1); else g.fillRect(x + 0.5, y - 1, c - 1, c + 2); }
  for (let i = 0; i < 5000; i++) { const v = r() < 0.5 ? 30 : 230; g.fillStyle = `rgba(${v},${v},${v},${r() * 0.18})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1); } }, [4, 4]);
const grainRough = () => grayTex('grainR', 256, (g, w, h) => { g.fillStyle = '#d2d2d2'; g.fillRect(0, 0, w, h); const r = rnd(78); for (let i = 0; i < 220; i++) { const v = Math.round(150 + r() * 105); g.strokeStyle = `rgba(${v},${v},${v},${0.15 + r() * 0.3})`; g.lineWidth = 0.5 + r() * 2.5; const y = r() * h; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 8, w * 0.7, y + (r() - 0.5) * 8, w, y + (r() - 0.5) * 5); g.stroke(); } }, [1, 1]);
const smudge = () => grayTex('smudge', 256, (g, w, h) => { g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, w, h); const r = rnd(23); for (let i = 0; i < 260; i++) { const x = r() * w, y = r() * h, rad = 5 + r() * 40, v = Math.round(150 + r() * 105), gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(${v},${v},${v},0.3)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); } }, [1, 1]);
const grainBump = () => grayTex('grain', 256, (g, w, h) => { g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); const r = rnd(77); for (let i = 0; i < 260; i++) { const v = r() < 0.5 ? 40 : 215; g.strokeStyle = `rgba(${v},${v},${v},${0.1 + r() * 0.25})`; g.lineWidth = 0.4 + r() * 1.2; const y = r() * h; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 8, w * 0.7, y + (r() - 0.5) * 8, w, y + (r() - 0.5) * 5); g.stroke(); } }, [1, 1]);
const hideBump = () => grayTex('hide', 256, (g, w, h) => { g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, w, h); const r = rnd(19); for (let i = 0; i < 1500; i++) { const x = r() * w, y = r() * h; g.strokeStyle = `rgba(30,30,30,${0.15 + r() * 0.3})`; g.lineWidth = 0.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 9, y + (r() - 0.5) * 9); g.stroke(); } }, [4, 4]);
function rnd(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const WOODS = { oak: '#c9a777', lightoak: '#dcc39a', walnut: '#6b4a32', maple: '#e3c9a0', black: '#1c1b1a', white: '#efece6', pine: '#d9b47c', teak: '#9a6a3f', espresso: '#3a2a20' };
/** Wood material with a procedural grain map (browser) or flat colour (node). tone: key of WOODS or a hex colour. */
export function wood(tone = 'oak', opts = {}) {
  const color = WOODS[tone] || tone;
  const map = canvasTex('wood2' + color, 512, 512, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const r = rnd(color.length * 977 + 13);
    for (let i = 0; i < 420; i++) {
      g.strokeStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + r() * 0.06})`;
      g.lineWidth = 0.4 + r() * 1.8; const y = r() * h; g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 10, w * 0.7, y + (r() - 0.5) * 10, w, y + (r() - 0.5) * 6); g.stroke();
    }
  });
  return M(map ? '#ffffff' : color, { rough: opts.rough ?? 0.5, map, bumpMap: grainBump(), bump: 0.35, roughMap: grainRough(), clearcoat: 0.18, clearcoatRough: 0.45, ...opts });
}
/** Woven / boucle style fabric. */
export function fabric(color = '#e9e4da', opts = {}) {
  const map = canvasTex('fab' + color, 128, 128, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const r = rnd(color.length * 313 + 7);
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.07})`; g.fillRect(r() * w, r() * h, 1.5, 1.5); }
  }, [3, 3]);
  return M(map ? '#ffffff' : color, { rough: opts.rough ?? 0.92, map, bumpMap: weaveBump(), bump: 1.6, sheen: 0.7, sheenRough: 0.55, ...opts });
}
export function leather(color = '#b07a4a', opts = {}) { return M(color, { rough: 0.46, bumpMap: hideBump(), bump: 0.5, sheen: 0.25, sheenRough: 0.35, clearcoat: 0.12, clearcoatRough: 0.5, ...opts }); }
const METALS = { brass: ['#b8923f', 0.35], black: ['#1b1b1d', 0.5], chrome: ['#d9dcdf', 0.15], steel: ['#9aa0a6', 0.35], white: ['#f2f2f0', 0.4], gold: ['#c9a44a', 0.3] };
export function metal(kind = 'black') { const [c, r] = METALS[kind] || [kind, 0.4]; return M(c, { rough: r, metal: kind === 'white' ? 0.2 : 0.9, roughMap: smudge() }); }
export function ceramic(color = '#f1efe9') { return M(color, { rough: 0.3, clearcoat: 0.6, clearcoatRough: 0.12, roughMap: smudge() }); }
export function glassMat(tint = '#dfeef0', opacity = 0.3) { return M(tint, { rough: 0.05, metal: 0.1, opacity }); }
export function stone(color = '#e9e6e1') {
  const map = canvasTex('stone' + color, 256, 256, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const r = rnd(4242);
    for (let i = 0; i < 26; i++) { g.strokeStyle = `rgba(90,90,100,${0.05 + r() * 0.12})`; g.lineWidth = 0.4 + r() * 1.6; g.beginPath(); let x = r() * w, y = r() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.3) * 60; y += (r() - 0.5) * 50; g.lineTo(x, y); } g.stroke(); }
  });
  return M(map ? '#ffffff' : color, { rough: 0.22, map, clearcoat: 0.5, clearcoatRough: 0.1 });
}
/** Woven basket material. */
export function wicker(color = '#b8925c') {
  const map = canvasTex('wick' + color, 64, 64, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.10)'; g.fillRect(x, y, 8, 8); }
  }, [6, 4]);
  return M(map ? '#ffffff' : color, { rough: 0.9, map });
}
/** Leaf material: double sided. In the browser `shape` selects an alpha-cut leaf outline: 'ovate' | 'fiddle' | 'monstera' | 'paddle' | 'lance' | 'small'. */
export function leafMat(color = '#3f6b3a', shape = 'ovate') {
  const map = canvasTex('leaf' + shape + color, 128, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = color; g.beginPath();
    const cx = w / 2;
    if (shape === 'lance') { g.moveTo(cx, 4); g.quadraticCurveTo(w * 0.72, h * 0.5, cx, h - 4); g.quadraticCurveTo(w * 0.28, h * 0.5, cx, 4); }
    else if (shape === 'paddle') { g.moveTo(cx, 6); g.bezierCurveTo(w * 1.02, h * 0.2, w * 0.95, h * 0.8, cx, h - 4); g.bezierCurveTo(w * 0.05, h * 0.8, -w * 0.02, h * 0.2, cx, 6); }
    else if (shape === 'fiddle') { g.moveTo(cx, 6); g.bezierCurveTo(w * 1.1, h * 0.1, w * 0.95, h * 0.5, w * 0.7, h * 0.62); g.bezierCurveTo(w * 0.85, h * 0.8, w * 0.7, h * 0.95, cx, h - 4); g.bezierCurveTo(w * 0.3, h * 0.95, w * 0.15, h * 0.8, w * 0.3, h * 0.62); g.bezierCurveTo(w * 0.05, h * 0.5, -w * 0.1, h * 0.1, cx, 6); }
    else { g.moveTo(cx, 6); g.bezierCurveTo(w * 1.05, h * 0.25, w * 0.9, h * 0.75, cx, h - 4); g.bezierCurveTo(w * 0.1, h * 0.75, -w * 0.05, h * 0.25, cx, 6); }
    g.fill();
    if (shape === 'monstera') { g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 5; i++) { const y = h * (0.2 + i * 0.14); for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * w * 0.34, y, w * 0.2, h * 0.028, s * 0.5, 0, 7); g.fill(); g.beginPath(); g.ellipse(cx + s * w * 0.16, y + h * 0.05, w * 0.05, h * 0.02, 0, 0, 7); g.fill(); } } g.globalCompositeOperation = 'source-over'; }
    g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, 8); g.lineTo(cx, h - 6); g.stroke();
    g.lineWidth = 1; for (let i = 1; i < 8; i++) { const y = h * i / 8; g.beginPath(); g.moveTo(cx, y); g.lineTo(cx + w * 0.4, y - h * 0.05); g.moveTo(cx, y); g.lineTo(cx - w * 0.4, y - h * 0.05); g.stroke(); }
  });
  if (map) { map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping; }
  return M(map ? '#ffffff' : color, { rough: 0.6, side: THREE.DoubleSide, map, alphaTest: map ? 0.5 : undefined });
}

function place(mesh, x, y, z, h) { mesh.position.set(x, y + h / 2, z); return mesh; }
/** Box: w (x) × h (y) × d (z); (x,z) centre, y bottom. */
export function box(mat, w, h, d, x = 0, y = 0, z = 0) { return place(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat), x, y, z, h); }
/** Rounded box (soft cushions, modern casework). r is clamped to fit. */
export function rbox(mat, w, h, d, r = 0.03, x = 0, y = 0, z = 0) {
  const rr = Math.max(0.001, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  return place(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, rr), mat), x, y, z, h);
}
/** Vertical cylinder / cone frustum: radius r (bottom), rTop (top, default r). */
export function cyl(mat, r, h, x = 0, y = 0, z = 0, rTop = r, seg = 28) { return place(new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, seg), mat), x, y, z, h); }
/** Cylinder between two points (legs, arms, stems). */
export function rod(mat, r, a, b, seg = 10) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}
export function sphere(mat, r, x = 0, y = 0, z = 0, sy = 1) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), mat); m.scale.y = sy; m.position.set(x, y + r * sy, z); return m; }
/** Ellipse-footprint slab (oval tables, rugs): w × d footprint, thickness h. */
export function ellipse(mat, w, h, d, x = 0, y = 0, z = 0) { const m = cyl(mat, 0.5, h, x, y, z, 0.5, 48); m.scale.set(w, 1, d); return m; }
/** Flat vertical panel facing +Z (art, mirrors, screens). */
export function panel(mat, w, h, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y + h / 2, z); return m; }
/** A leaf quad: length len, width wid, base at origin, growing along +Y; add to a pivot and rotate. */
export function leaf(mat, len, wid, bend = 0.25) {
  const g = new THREE.PlaneGeometry(wid, len, 1, 4); g.translate(0, len / 2, 0);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getY(i) / len; p.setZ(i, -bend * len * t * t); }
  g.computeVertexNormals(); return new THREE.Mesh(g, mat);
}
export function group(...children) { const g = new THREE.Group(); for (const c of children.flat()) if (c) g.add(c); return g; }
/** Four legs at the corners of a w × d rectangle inset by `inset`. */
export function legs4(mat, w, d, h, t = 0.04, inset = 0.03, round = false) {
  const out = []; const x = w / 2 - inset - t / 2, z = d / 2 - inset - t / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(round ? cyl(mat, t / 2, h, sx * x, 0, sz * z) : box(mat, t, h, t, sx * x, 0, sz * z));
  return out;
}
/** Deterministic random generator for organic shapes. */
export { rnd };

const _b = new THREE.Box3(), _s = new THREE.Vector3(), _c = new THREE.Vector3();
/** Recentres the group (footprint centred, base on y = 0), applies a small corrective scale so the bounding box equals `size`, and sets shadow flags. */
export function finalize(g, size) {
  const inner = new THREE.Group(); while (g.children.length) inner.add(g.children[0]); g.add(inner);
  inner.updateMatrixWorld(true); _b.setFromObject(inner); _b.getSize(_s); _b.getCenter(_c);
  if (_s.x > 1e-6 && _s.y > 1e-6 && _s.z > 1e-6) {
    inner.scale.set(size.w / _s.x, size.h / _s.y, size.d / _s.z);
    inner.position.set(-_c.x * inner.scale.x, -_b.min.y * inner.scale.y, -_c.z * inner.scale.z);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = !(o.material && o.material.transparent && o.material.opacity < 0.5); o.receiveShadow = true; } });
  g.userData.size = { ...size };
  return g;
}
