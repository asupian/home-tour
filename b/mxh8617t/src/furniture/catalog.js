// Furniture catalog: registry of parametric item builders.
// Convention for every builder: origin at the centre of the footprint, y = 0 at the base,
// width along X, depth along Z, height along Y, front faces +Z. Units are metres.
import * as THREE from 'three';
import { M, finalize } from './parts.js';

const CATALOG = new Map();

/** def: {type, label, category, size:{w,d,h}, mount:'floor'|'wall'|'surface'|'ceiling', colors?:{name:hex}, build(size, opts) -> THREE.Group} */
export function register(def) {
  if (!def || !def.type || typeof def.build !== 'function') throw new Error('bad catalog def');
  CATALOG.set(def.type, { mount: 'floor', category: 'Other', colors: {}, ...def });
  return def;
}

export function getDef(type) { return CATALOG.get(type) || null; }

export function listCatalog() {
  return [...CATALOG.values()].map(({ type, label, category, size, mount, colors }) =>
    ({ type, label, category, size: { ...size }, mount, colors: { ...colors } }));
}

export function placeholder(size, label = '?') {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(size.w, size.h, size.d), M('#9a9a9a', { rough: 0.9, opacity: 0.85 }));
  m.position.y = size.h / 2;
  g.add(m);
  g.userData.placeholder = true;
  g.userData.label = label;
  return finalize(g, size);
}

function cleanSize(size, fallback) {
  const s = { ...fallback, ...(size || {}) };
  for (const k of ['w', 'd', 'h']) {
    const v = Number(s[k]);
    s[k] = Number.isFinite(v) && v > 0 ? v : (fallback[k] || 0.5);
  }
  return s;
}

/** Build a model. Unknown type or a throwing builder returns a grey placeholder box, never throws. */
export function buildItem(type, size, opts = {}) {
  const def = CATALOG.get(type);
  const s = cleanSize(size, def ? def.size : { w: 0.6, d: 0.6, h: 0.6 });
  if (!def) return placeholder(s, type);
  try {
    const g = def.build(s, { ...def.colors, ...opts });
    g.userData.type = type;
    return finalize(g, s);
  } catch (err) {
    if (typeof console !== 'undefined') console.warn('builder failed', type, err);
    return placeholder(s, type);
  }
}
