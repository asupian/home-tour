// Builds the house shell from the Zillow plan geometry (house.json) and the height/finish data (levels.json).
// Everything is converted to the main level's frame: plan (x, y) in metres, three.js position = (x, height, -y).
import * as THREE from 'three';
import { mat } from './materials.js';
import { pointInPolygon as pip, polygonArea, polygonCentroid, wallSegmentsFromPolygons } from './geom.js';

export const V = (x, y, z) => new THREE.Vector3(x, z, -y);
const sArea = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; };
export const rectPoly = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const inRect = (x, y, [x0, y0, x1, y1], t = 0) => x >= x0 - t && x <= x1 + t && y >= y0 - t && y <= y1 + t;

/** Triangle soup grouped by material name. */
export class Buckets {
  constructor() { this.m = new Map(); }
  get(name) { let b = this.m.get(name); if (!b) this.m.set(name, b = { p: [], uv: [] }); return b; }
  tri(name, a, b, c, ua, ub, uc) { const k = this.get(name); k.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); k.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]); }
  quad(name, a, b, c, d, ua, ub, uc, ud) { this.tri(name, a, b, c, ua, ub, uc); this.tri(name, a, c, d, ua, uc, ud); }
  meshes(kind, level, group) {
    for (const [name, k] of this.m) {
      if (!k.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(k.p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(k.uv, 2));
      g.computeVertexNormals();
      const m = mat(name), mesh = new THREE.Mesh(g, m);
      mesh.userData = { kind, level, material: name }; mesh.name = `${level}:${kind}:${name}`;
      mesh.castShadow = !m.userData.noShadow; mesh.receiveShadow = true;
      if (m.transparent) mesh.renderOrder = 2;
      group.add(mesh);
    }
    return group;
  }
}

function ring(poly, ccw, seg) {
  const q = [];
  for (const p of poly) { const l = q[q.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 1e-5) q.push([p[0], p[1]]); }
  if (q.length > 1 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 1e-5) q.pop();
  if ((sArea(q) > 0) !== ccw) q.reverse();
  if (!seg) return q;
  const out = [];
  for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / seg)); for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  return out;
}
const fz = v => (typeof v === 'function' ? v : () => v);

/** Horizontal-ish polygon surface at height zfn(x, y). up = true faces the sky. */
export function cap(B, name, outer, holes, zfn, up = true, swapUV = false) {
  const v2 = p => new THREE.Vector2(p[0], p[1]);
  let tris; try { tris = THREE.ShapeUtils.triangulateShape(outer.map(v2), holes.map(h => h.map(v2))); } catch { return; }
  const all = [outer, ...holes].flat(), z = fz(zfn), uv = p => (swapUV ? [p[1], p[0]] : [p[0], p[1]]);
  for (const t of tris) {
    let [a, b, c] = [all[t[0]], all[t[1]], all[t[2]]];
    const ar = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(ar) < 1e-10) continue;
    if ((ar > 0) !== up) [b, c] = [c, b];
    B.tri(name, V(a[0], a[1], z(a[0], a[1])), V(b[0], b[1], z(b[0], b[1])), V(c[0], c[1], z(c[0], c[1])), uv(a), uv(b), uv(c));
  }
}

/** Vertical extrusion of a plan polygon between zb and zt (numbers or functions of x, y).
 *  side(mx, my, nx, ny) -> material name for each face (or null to skip); top / bottom: material names. */
export function prism(B, poly, { holes = [], zb = 0, zt, side = null, top = null, bottom = null, seg = 0.4, flip = false, swapUV = false }) {
  const zbF = fz(zb), ztRaw = fz(zt), ztF = (x, y) => Math.max(ztRaw(x, y), zbF(x, y));
  const outer = ring(poly, true, seg), hs = holes.map(h => ring(h, false, seg));
  if (outer.length < 3) return;
  let tall = 0; for (const p of outer) tall = Math.max(tall, ztF(p[0], p[1]) - zbF(p[0], p[1]));
  if (tall < 2e-3) return;
  if (side) for (const r of [outer, ...hs]) {
    let dist = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const a0 = zbF(a[0], a[1]), a1 = ztF(a[0], a[1]), b0 = zbF(b[0], b[1]), b1 = ztF(b[0], b[1]);
      if (a1 - a0 > 1e-4 || b1 - b0 > 1e-4) {
        const nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
        const m = typeof side === 'function' ? side((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, flip ? -nx : nx, flip ? -ny : ny) : side;
        if (m) {
          const P = [V(a[0], a[1], a0), V(b[0], b[1], b0), V(b[0], b[1], b1), V(a[0], a[1], a1)], U = [[dist, a0], [dist + len, b0], [dist + len, b1], [dist, a1]];
          if (flip) B.quad(m, P[1], P[0], P[3], P[2], U[1], U[0], U[3], U[2]); else B.quad(m, P[0], P[1], P[2], P[3], U[0], U[1], U[2], U[3]);
        }
      }
      dist += len;
    }
  }
  if (top) cap(B, top, outer, hs, ztF, true, swapUV);
  if (bottom) cap(B, bottom, outer, hs, zbF, false, swapUV);
}
export function abox(B, name, x0, y0, x1, y1, z0, z1) {
  if (x1 < x0) [x0, x1] = [x1, x0]; if (y1 < y0) [y0, y1] = [y1, y0]; if (z1 < z0) [z0, z1] = [z1, z0];
  prism(B, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { zb: z0, zt: z1, side: name, top: name, bottom: name, seg: 0 });
}
/** Keeps the part of a polygon where a*x + b*y <= c. */
export function clipHalf(poly, a, b, c) {
  const out = [], f = p => a * p[0] + b * p[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp <= 1e-9) out.push(p);
    if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out.length >= 3 && Math.abs(sArea(out)) > 1e-4 ? out : null;
}

const evalPlane = (pl, x, y) => pl.h + pl.grad[0] * (x - pl.p[0]) + pl.grad[1] * (y - pl.p[1]);
const planeAt = (pl, x, y) => (pl.rect && !inRect(x, y, pl.rect) ? Infinity : evalPlane(pl, x, y));

function normalise(name, hl, cfg) {
  const o = cfg.offset || [0, 0], sp = p => [p[0] + o[0], p[1] + o[1]], sr = r => [r[0] + o[0], r[1] + o[1], r[2] + o[0], r[3] + o[1]];
  const spl = pl => ({ ...pl, p: sp(pl.p), ...(pl.rect ? { rect: sr(pl.rect) } : {}) });
  const sets = {}; for (const [k, v] of Object.entries(cfg.planeSets || {})) sets[k] = v.map(spl);
  const dflt = cfg.defaultCeiling ?? 2.45;
  const expand = planes => (typeof planes === 'string' ? sets[planes] || [] : (planes || []).flatMap(p => (typeof p === 'string' ? sets[p] || [] : [spl(p)])));
  const rooms = new Map();
  for (const hr of hl.rooms) {
    const c = (cfg.rooms || {})[hr.key] || {}, polygon = hr.polygon.map(sp);
    const none = c.ceiling === 'none';
    let planes = !none && c.ceiling && c.ceiling.planes ? expand(c.ceiling.planes) : [];
    if (!planes.length) planes = [{ p: [0, 0], h: dflt, grad: [0, 0] }];
    const ceilingAt = (x, y) => { let m = Infinity; for (const pl of planes) m = Math.min(m, planeAt(pl, x, y)); return Number.isFinite(m) ? m : dflt; };
    rooms.set(hr.key, { key: hr.key, id: hr.id, level: name, name: c.name || hr.key, polygon, center: polygonCentroid(polygon), area: polygonArea(polygon), solid: !!c.solid, solidH: c.h ?? 99, outdoor: !!c.outdoor, stair: !!c.stair,
      floor: c.solid ? 'none' : (c.floor || cfg.floor || 'maple'), ceilingNone: none, finish: (c.ceiling && c.ceiling.finish) || cfg.ceilingFinish || 'plaster', planes, ceilingAt });
  }
  const openings = [];
  for (const d of hl.doors) openings.push({ kind: 'door', key: d.key, rect: sr(d.rect), axis: d.axis, type: 'slab', h: 2.03, ...((cfg.doors || {})[d.key] || {}) });
  for (const w of hl.windows) openings.push({ kind: 'window', key: w.key, rect: sr(w.rect), axis: w.axis, sill: cfg.sill ?? 0.9, head: cfg.head ?? 2.1, ...((cfg.windows || {})[w.key] || {}) });
  const extras = (cfg.extraOpenings || []).map(e => ({ type: 'slab', h: 2.03, sill: cfg.sill ?? 0.9, head: cfg.head ?? 2.1, ...e, rect: sr(e.rect) }));
  // Zillow draws the open ends of a stair as hairline "walls" (about 3 cm): they are plan lines, not partitions.
  const stairBoxes = [...rooms.values()].filter(r => ((cfg.rooms || {})[r.key] || {}).stair).map(r => { const xs = r.polygon.map(p => p[0]), ys = r.polygon.map(p => p[1]); return [Math.min(...xs) - 0.12, Math.min(...ys) - 0.12, Math.max(...xs) + 0.12, Math.max(...ys) + 0.12]; });
  const thin = poly => { const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); return Math.min(x1 - x0, y1 - y0) < 0.05 && stairBoxes.some(b => x0 >= b[0] && x1 <= b[2] && y0 >= b[1] && y1 <= b[3]); };
  let wallPolys = hl.walls.map(w => w.polygon.map(sp)).filter(p => !thin(p));
  openings.push(...extras);
  // Zillow wall outlines run straight through doors and windows: cut every opening out of the wall it sits in.
  for (const e of openings) {
    const [x0, y0, x1, y1] = e.rect, ax = e.axis === 'x';
    if (Math.min(x1 - x0, y1 - y0) > 0.25) {          // a window in a diagonal wall: the rect is its bounding box
      const c = [(x0 + x1) / 2, (y0 + y1) / 2], len = Math.hypot(x1 - x0, y1 - y0);
      wallPolys = wallPolys.flatMap(poly => {
        if (!pip(c, poly)) return [poly];
        let best = 0, d = [1, 0]; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > best) { best = l; d = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; } }
        e.dir = d; e.len = len; e.T = Math.max(0.1, Math.abs(sArea(poly)) / best);
        const k = d[0] * c[0] + d[1] * c[1];
        return [clipHalf(poly, d[0], d[1], k - len / 2), clipHalf(poly, -d[0], -d[1], -(k + len / 2))].filter(Boolean);
      });
      if (e.dir) continue;
    }
    wallPolys = wallPolys.flatMap(poly => {
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity; for (const p of poly) { bx0 = Math.min(bx0, p[0]); by0 = Math.min(by0, p[1]); bx1 = Math.max(bx1, p[0]); by1 = Math.max(by1, p[1]); }
      const hit = ax ? (bx0 < x1 - 0.01 && bx1 > x0 + 0.01 && by0 < y1 + 0.06 && by1 > y0 - 0.06 && (by1 - by0) < 0.6) : (by0 < y1 - 0.01 && by1 > y0 + 0.01 && bx0 < x1 + 0.06 && bx1 > x0 - 0.06 && (bx1 - bx0) < 0.6);
      if (!hit) return [poly];
      return (ax ? [clipHalf(poly, 1, 0, x0), clipHalf(poly, -1, 0, -x1)] : [clipHalf(poly, 0, 1, y0), clipHalf(poly, 0, -1, -y1)]).filter(Boolean);
    });
  }
  return {
    name, cfg, label: cfg.label || name, elevation: cfg.elevation || 0, offset: o, slab: cfg.slab ?? 0.3, dflt, rooms, openings, wallPolys,
    footprint: (hl.footprint || []).map(sp),
    spaces: (hl.spaces || []).map(s => ({ ...s, level: name, x: s.x + o[0], y: s.y + o[1], polygon: s.polygon ? s.polygon.map(sp) : null })),
    beams: (cfg.beams || []).map(b => ({ ...b, from: sp(b.from), to: sp(b.to) })),
    skylights: (cfg.skylights || []).map(s => ({ ...s, rect: sr(s.rect) })),
    exteriorFinish: (cfg.exteriorFinish || []).map(f => ({ ...f, rect: sr(f.rect) })),
    fills: (cfg.fills || []).map(f => ({ ...f, rect: sr(f.rect) })),
  };
}

function ceilingPieces(room) {
  const P = room.planes, lines = [];
  for (const pl of P) if (pl.rect) { const [x0, y0, x1, y1] = pl.rect; lines.push([1, 0, x0], [1, 0, x1], [0, 1, y0], [0, 1, y1]); }
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const a = P[i].grad[0] - P[j].grad[0], b = P[i].grad[1] - P[j].grad[1];
    if (Math.hypot(a, b) < 1e-6) continue;
    lines.push([a, b, P[j].h - P[j].grad[0] * P[j].p[0] - P[j].grad[1] * P[j].p[1] - P[i].h + P[i].grad[0] * P[i].p[0] + P[i].grad[1] * P[i].p[1]]);
  }
  let pieces = [room.polygon];
  for (const [a, b, c] of lines) pieces = pieces.flatMap(p => [clipHalf(p, a, b, c), clipHalf(p, -a, -b, -c)].filter(Boolean));
  return pieces.map(poly => {
    const c = polygonCentroid(poly); let best = P[0], bh = Infinity;
    for (const pl of P) { const h = planeAt(pl, c[0], c[1]); if (h < bh) { bh = h; best = pl; } }
    return { poly, h: (x, y) => evalPlane(best, x, y) };
  });
}

const SAMPLES = [[0, 0]]; for (const r of [0.12, 0.26]) for (let k = 0; k < 8; k++) SAMPLES.push([r * Math.cos(k * Math.PI / 4), r * Math.sin(k * Math.PI / 4)]);

function buildLevel(lv, all, roofThk) {
  const g = new THREE.Group(); g.name = lv.name; g.position.y = lv.elevation; g.userData = { kind: 'level', level: lv.name };
  const ceilingGroup = new THREE.Group(); ceilingGroup.name = lv.name + ':ceilings'; g.add(ceilingGroup);
  const doorGroup = new THREE.Group(); doorGroup.name = lv.name + ':doors'; g.add(doorGroup);
  const W = new Buckets(), F = new Buckets(), C = new Buckets(), Bm = new Buckets(), O = new Buckets(), D = new Buckets();
  const rooms = [...lv.rooms.values()], interior = rooms.filter(r => !r.solid && !r.outdoor), solids = rooms.filter(r => r.solid);
  const roomAt = (x, y) => { for (const r of interior) if (pip([x, y], r.polygon)) return r; return null; };
  const roomAtAny = (x, y) => { for (const r of rooms) if (!r.solid && pip([x, y], r.polygon)) return r; return null; };
  const covers = Object.values(all).filter(o => o.elevation > lv.elevation).map(o => ({ cap: o.elevation - o.slab - lv.elevation, o, open: [...o.rooms.values()].filter(r => r.floor === 'none' && !r.solid) })).sort((a, b) => a.cap - b.cap);
  const capAt = (x, y) => { for (const c of covers) if (c.o.footprint.length && pip([x, y], c.o.footprint) && !c.open.some(r => pip([x, y], r.polygon))) return c.cap; return null; };
  // walls stop under the floor above even where it is a stairwell: the walls of that floor carry on from there (a wall of the level below
  // rising to the floor after next showed its cut top inside the open stair, panos 48, 50)
  const capWallAt = (x, y) => { for (const c of covers) if (c.o.footprint.length && pip([x, y], c.o.footprint)) return c.cap; return null; };
  const wallTop = (x, y) => {
    let best = -Infinity;
    for (const [dx, dy] of SAMPLES) { const r = roomAt(x + dx, y + dy); if (!r) continue; const c = capWallAt(x + dx, y + dy); best = Math.max(best, c !== null ? c : r.ceilingAt(x + dx, y + dy)); }
    return best === -Infinity ? lv.dflt : best;
  };
  const mkSide = (skipTall, minCeil = null) => (mx, my, nx, ny) => {
    const qx = mx + nx * 0.08, qy = my + ny * 0.08;
    for (const r of rooms) if (!r.outdoor && pip([qx, qy], r.polygon) && (minCeil == null || r.solid || r.ceilingAt(qx, qy) > minCeil)) return 'plaster';
    if (minCeil != null) for (const o of Object.values(all)) if (o.elevation > lv.elevation) for (const r of o.rooms.values()) if (!r.outdoor && pip([qx, qy], r.polygon)) return 'plaster';
    for (const o of lv.openings) if (inRect(qx, qy, o.rect, 0.03)) return 'plaster';
    for (const w of lv.wallPolys) if (pip([qx, qy], w)) return 'plaster';
    if (!skipTall) for (const o of Object.values(all)) if (o.elevation < lv.elevation) for (const r of o.rooms.values()) if (!r.outdoor && !r.solid && pip([qx, qy], r.polygon) && (r.stair || r.ceilingNone || o.elevation + r.ceilingAt(qx, qy) > lv.elevation + 1.5)) return 'plaster';   // faces a tall room below (the living-room vault)
    for (const z of lv.exteriorFinish || []) if (inRect(qx, qy, z.rect, 0)) return z.mat;
    return 'stucco';
  };
  const sideMat = mkSide(false), sideMatOut = mkSide(true);
  // height (above this floor) to which a wall face looks into a taller room of the level below; above it the face is outdoors
  const tallBelow = poly => { let t = null; for (const p of poly) for (const [dx, dy] of [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]) { const qx = p[0] + dx, qy = p[1] + dy; if (rooms.some(r => !r.outdoor && pip([qx, qy], r.polygon))) continue;
    for (const o of Object.values(all)) if (o.elevation < lv.elevation) for (const r of o.rooms.values()) if (!r.outdoor && !r.solid && pip([qx, qy], r.polygon)) { const c = o.elevation + r.ceilingAt(qx, qy) - lv.elevation; if (c > 0.3) t = Math.max(t ?? 0, c); } } return t; };
  const slab = lv.slab;

  // Zillow draws deck edges as wall outlines; a wall that touches no indoor room is a railing line (site.js builds the railing), not a wall.
  const indoorNear = (x, y) => SAMPLES.some(([dx, dy]) => roomAt(x + dx, y + dy));
  // A deck edge that only touches the house at one end (the main deck's east end, a cable railing in pano 38) is a railing too:
  // judge a long outline wall that borders an outdoor room by points along its length, not by its end points.
  const outdoorAt = (x, y) => rooms.some(r => r.outdoor && pip([x, y], r.polygon));
  const alongWall = poly => { const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), h = x1 - x0 >= y1 - y0;
    return { len: Math.max(x1 - x0, y1 - y0), pts: [0.2, 0.35, 0.5, 0.65, 0.8].map(t => (h ? [x0 + t * (x1 - x0), (y0 + y1) / 2] : [(x0 + x1) / 2, y0 + t * (y1 - y0)])) }; };
  const railLine = poly => { const a = alongWall(poly); return a.len > 1 && a.pts.some(p => SAMPLES.some(([dx, dy]) => outdoorAt(p[0] + dx, p[1] + dy))) && !a.pts.some(p => indoorNear(p[0], p[1])); };
  lv.freeWalls = lv.wallPolys.filter(poly => !poly.some(p => indoorNear(p[0], p[1])) || railLine(poly));
  // Zillow outlines a low pier or half wall as a ring of thin walls around a solid: that ring is part of the pier, so it stops at the pier's height.
  const ringCap = poly => { for (const r of solids) { if (r.solidH > 90) continue; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of r.polygon) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } if (poly.every(p => p[0] > x0 - 0.14 && p[0] < x1 + 0.14 && p[1] > y0 - 0.14 && p[1] < y1 + 0.14)) return r.solidH; } return null; };
  lv.wallCap = ringCap;
  for (const poly of lv.wallPolys) if (!lv.freeWalls.includes(poly)) { const cap = ringCap(poly); const tb = cap == null ? tallBelow(poly) : null;
    if (tb != null && tb < 3.2) { prism(W, poly, { zb: -slab, zt: tb + 0.2, side: sideMat, seg: 0 }); prism(W, poly, { zb: tb + 0.2, zt: wallTop, side: sideMatOut, top: 'cut' }); }
    else { // a wall between a high room and a low one shows above the low room's roof: that band is outdoors (photos 03, 47)
      let lo = Infinity, hi = -Infinity; if (cap == null) for (const p of poly) { hi = Math.max(hi, wallTop(p[0], p[1])); for (const [dx, dy] of [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]) { const r = roomAt(p[0] + dx, p[1] + dy); if (r && !r.solid && !r.outdoor) lo = Math.min(lo, r.ceilingAt(p[0] + dx, p[1] + dy)); } }
      if (hi - lo > 0.7 && lo > 1.8) { prism(W, poly, { zb: -slab, zt: lo + 0.22, side: sideMat, seg: 0 }); prism(W, poly, { zb: lo + 0.22, zt: wallTop, side: mkSide(false, lo + 0.3), top: 'cut' }); }
      else prism(W, poly, { zb: -slab, zt: cap == null ? wallTop : (x, y) => Math.min(cap, wallTop(x, y)), side: sideMat, top: cap == null ? 'cut' : 'plaster' }); } }
  for (const f of lv.fills) prism(W, rectPoly(f.rect), { zb: f.z0, zt: f.z1 ?? wallTop, side: sideMat, top: 'cut' });
  for (const r of solids) prism(W, r.polygon, { zb: -slab, zt: (x, y) => Math.min(r.solidH, wallTop(x, y)), side: sideMat, top: r.solidH < 90 ? 'plaster' : 'cut' });
  for (const r of interior) if (r.floor !== 'none') prism(F, r.polygon, { zb: -slab, zt: 0, side: 'plaster', top: r.floor, seg: 0 });

  // ceilings, skylights, beams
  for (const r of interior) {
    if (r.ceilingNone) continue;
    const name = r.finish === 'wood' ? 'woodCeiling' : 'ceilingWhite';
    for (const pc of ceilingPieces(r)) {
      const holes = lv.skylights.filter(s => pip([(s.rect[0] + s.rect[2]) / 2, (s.rect[1] + s.rect[3]) / 2], pc.poly));
      cap(C, name, ring(pc.poly, true, 0), holes.map(s => ring(rectPoly(s.rect), false, 0)), pc.h, false);
      for (const s of holes) {
        prism(C, rectPoly(s.rect), { zb: pc.h, zt: (x, y) => pc.h(x, y) + roofThk + 0.03, side: 'ceilingWhite', flip: true, seg: 0 });
        cap(O, 'glass', ring(rectPoly(s.rect), true, 0), [], (x, y) => pc.h(x, y) + roofThk + 0.03, true);
      }
    }
  }
  for (const b of lv.beams) {
    const dx = b.to[0] - b.from[0], dy = b.to[1] - b.from[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len * b.w / 2, ny = dx / len * b.w / 2;
    // the ceiling the beam hangs from is looked up along its length: its midpoint may fall inside a wall (the fireplace wall)
    const along = []; for (let i = 0; i <= 16; i++) { const t = i / 16, x = b.from[0] + dx * t, y = b.from[1] + dy * t, r = roomAt(x, y); if (r && !r.outdoor) along.push({ t, r }); }
    const cf = (x, y) => { const here = roomAt(x, y); if (here && !here.outdoor) return here.ceilingAt(x, y); if (!along.length) return lv.dflt; const t = ((x - b.from[0]) * dx + (y - b.from[1]) * dy) / (len * len); let best = along[0]; for (const a of along) if (Math.abs(a.t - t) < Math.abs(best.t - t)) best = a; return best.r.ceilingAt(x, y); };
    prism(Bm, [[b.from[0] - nx, b.from[1] - ny], [b.to[0] - nx, b.to[1] - ny], [b.to[0] + nx, b.to[1] + ny], [b.from[0] + nx, b.from[1] + ny]], { zb: (x, y) => cf(x, y) - b.d, zt: (x, y) => cf(x, y) + 0.01, side: 'beam', bottom: 'beam', seg: 0.3 });
  }

  // openings
  for (const o of lv.openings) {
    const [x0, y0, x1, y1] = o.rect, ax = o.axis === 'x';
    let Lr, T, org, d, n;
    if (o.dir) { d = o.dir; n = [-d[1], d[0]]; Lr = o.len; T = o.T; org = [(x0 + x1) / 2 - d[0] * Lr / 2, (y0 + y1) / 2 - d[1] * Lr / 2]; }
    else if (ax) { d = [1, 0]; n = [0, 1]; Lr = x1 - x0; T = y1 - y0; org = [x0, (y0 + y1) / 2]; }
    else { d = [0, 1]; n = [1, 0]; Lr = y1 - y0; T = x1 - x0; org = [(x0 + x1) / 2, y0]; }
    const pt = (u, v) => [org[0] + d[0] * u + n[0] * v, org[1] + d[1] * u + n[1] * v];
    const S = (B, name, u0, u1, v0, v1, z0, z1) => prism(B, [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)], { zb: Math.min(z0, z1), zt: Math.max(z0, z1), side: name, top: name, bottom: name, seg: 0 });
    const rp = [pt(0, -T / 2), pt(Lr, -T / 2), pt(Lr, T / 2), pt(0, T / 2)], mid = pt(Lr / 2, 0);
    const sideRoom = s => { const q = pt(Lr / 2, s * (T / 2 + 0.15)); return roomAtAny(q[0], q[1]); };
    const side = { '-1': sideRoom(-1), 1: sideRoom(1) }, inside = [-1, 1].filter(s => side[s] && !side[s].outdoor);
    o.rooms = [side[-1] ? side[-1].key : null, side[1] ? side[1].key : null]; o.exterior = inside.length < 2;
    o.center = mid; o.len = Lr; o.thick = T; o.along = d; o.out = inside.length === 1 ? [-n[0] * inside[0], -n[1] * inside[0]] : null;
    const glazing = (z0, z1, fm, f, panes) => {
      const d = 0.07;
      S(O, fm, 0, f, -d / 2, d / 2, z0, z1); S(O, fm, Lr - f, Lr, -d / 2, d / 2, z0, z1); S(O, fm, f, Lr - f, -d / 2, d / 2, z1 - f, z1); S(O, fm, f, Lr - f, -d / 2, d / 2, z0, z0 + f);
      for (let i = 1; i < panes; i++) { const u = Lr * i / panes; S(O, fm, u - f * 0.4, u + f * 0.4, -d / 2, d / 2, z0 + f, z1 - f); }
      S(O, 'glass', f, Lr - f, -0.004, 0.004, z0 + f, z1 - f);
    };
    const header = z => {
      if (o.upper) { prism(W, rp, { zb: z, zt: o.upper.sill, side: sideMat, bottom: 'plaster', top: 'trimWood', seg: 0 }); glazing(o.upper.sill, o.upper.head, 'frameWhite', 0.045, Lr > 1.2 ? 2 : 1); z = o.upper.head; }
      prism(W, rp, { zb: z, zt: wallTop, side: sideMat, bottom: 'plaster', top: 'cut' });
    };
    if (o.kind === 'window') {
      prism(W, rp, { zb: -slab, zt: o.sill, side: sideMat, top: o.void ? 'plaster' : 'trimWood', seg: 0 });
      if (!o.void) glazing(o.sill, o.head, 'frameWhite', 0.045, Lr > 1.5 ? Math.round(Lr / 0.9) : 1);
      if (!o.void) for (const s of inside) S(O, 'trimWood', -0.03, Lr + 0.03, s > 0 ? T / 2 : -T / 2 - 0.035, s > 0 ? T / 2 + 0.035 : -T / 2, o.sill - 0.035, o.sill + 0.003);
      header(o.head);
      continue;
    }
    const h = o.h, type = o.type;
    const fl = inside.map(s => side[s].floor).find(f => f && f !== 'none') || 'concrete';
    prism(F, rp, { zb: -slab, zt: 0, side: sideMat, top: fl, seg: 0 });
    header(h);
    const casing = fm => {
      S(O, fm, 0, 0.02, -T / 2, T / 2, 0, h); S(O, fm, Lr - 0.02, Lr, -T / 2, T / 2, 0, h); S(O, fm, 0.02, Lr - 0.02, -T / 2, T / 2, h - 0.02, h);
      for (const s of inside) { const a = s > 0 ? T / 2 : -T / 2 - 0.015, b = a + 0.015; S(O, fm, -0.07, 0, a, b, 0, h + 0.07); S(O, fm, Lr, Lr + 0.07, a, b, 0, h + 0.07); S(O, fm, 0, Lr, a, b, h, h + 0.07); }
    };
    if (type === 'slab') {
      casing('doorWhite');
      let s = o.swing === 'a' ? -1 : o.swing === 'b' ? 1 : 0;
      if (!s) { if (inside.length === 2) { const [a, b] = [side[-1], side[1]], small = a.area <= b.area ? -1 : 1; s = Math.min(a.area, b.area) < 2.5 ? -small : small; } else s = inside[0] || 1; }
      const w = Lr - 0.05, u = o.hinge === 'end' ? Lr - 0.06 : 0.02, v0 = s > 0 ? T / 2 : -T / 2 - w;
      S(D, o.color || 'doorWhite', u, u + 0.04, v0, v0 + w, 0.01, h - 0.025);
      const hv = s > 0 ? v0 + w - 0.1 : v0 + 0.1; S(D, 'blackMetal', u - 0.05, u + 0.09, hv - 0.008, hv + 0.008, 0.93, 0.95);
      o.swing = s > 0 ? 'b' : 'a';
    } else if (type === 'entry') {
      casing('trimWood'); S(D, 'entryDoor', 0.02, Lr - 0.02, -0.025, 0.025, 0.01, h - 0.02); S(D, 'blackMetal', Lr - 0.13, Lr - 0.1, -0.07, 0.07, 0.9, 1.12);
    } else if (type === 'french' || type === 'glass') {
      S(O, 'trimWood', 0, 0.05, -0.06, 0.06, 0, h); S(O, 'trimWood', Lr - 0.05, Lr, -0.06, 0.06, 0, h); S(O, 'trimWood', 0.05, Lr - 0.05, -0.06, 0.06, h - 0.05, h);
      const n = type === 'french' && Lr > 1.1 ? 2 : 1, lw = (Lr - 0.1) / n;
      // exterior doors are wood inside and white-clad outside (photos 44, 48)
      const so = inside.length === 1 ? -inside[0] : 0, W2 = (B, u0, u1, a, b, z0, z1) => S(B, 'frameWhite', u0, u1, so > 0 ? a : -b, so > 0 ? b : -a, z0, z1);
      if (so) { W2(O, -0.04, 0.05, 0.06, 0.07, 0, h + 0.04); W2(O, Lr - 0.05, Lr + 0.04, 0.06, 0.07, 0, h + 0.04); W2(O, 0.05, Lr - 0.05, 0.06, 0.07, h - 0.05, h + 0.04); }
      for (let i = 0; i < n; i++) {
        const u0 = 0.05 + i * lw, u1 = u0 + lw, t = 0.022;
        S(D, 'trimWood', u0, u0 + 0.09, -t, t, 0.015, h - 0.055); S(D, 'trimWood', u1 - 0.09, u1, -t, t, 0.015, h - 0.055);
        S(D, 'trimWood', u0 + 0.09, u1 - 0.09, -t, t, h - 0.155, h - 0.055); S(D, 'trimWood', u0 + 0.09, u1 - 0.09, -t, t, 0.015, 0.23);
        S(O, 'glass', u0 + 0.09, u1 - 0.09, -0.004, 0.004, 0.23, h - 0.155);
        if (so) { W2(D, u0, u0 + 0.09, t, t + 0.006, 0.015, h - 0.055); W2(D, u1 - 0.09, u1, t, t + 0.006, 0.015, h - 0.055); W2(D, u0 + 0.09, u1 - 0.09, t, t + 0.006, h - 0.155, h - 0.055); W2(D, u0 + 0.09, u1 - 0.09, t, t + 0.006, 0.015, 0.23); }
        const hu = n === 2 ? (i === 0 ? u1 - 0.06 : u0 + 0.03) : u1 - 0.06; S(D, 'blackMetal', hu, hu + 0.03, -0.06, 0.06, 0.95, 1.1);
      }
    } else if (type === 'glasswall') {
      glazing(0, h, o.frame || 'frameWhite', 0.05, Math.max(2, Math.round(Lr / 0.9)));
    } else if (type === 'pocket') {
      casing('doorWhite');   // door slides into the wall: only the cased opening shows (ADU, panos 02-04)
    } else if (type === 'slider') {
      casing('doorWhite'); S(D, 'doorWhite', 0.02, Lr / 2 + 0.02, -0.03, -0.008, 0.01, h - 0.02); S(D, 'doorWhite', Lr / 2 - 0.02, Lr - 0.02, 0.008, 0.03, 0.01, h - 0.02);
    } else if (type === 'garage') {
      for (let i = 0; i < 4; i++) S(D, 'garageDoor', 0, Lr, -0.03, 0.03, i * h / 4 + 0.006, (i + 1) * h / 4 - 0.006);
      S(D, 'fascia', 0, Lr, -0.02, 0.02, 0, h);
      if (Lr > 4) S(O, 'stucco', Lr / 2 - 0.07, Lr / 2 + 0.07, -0.05, 0.05, 0, h);   // two doors with a narrow pier between (photo 04)
    }
  }

  W.meshes('wall', lv.name, g); F.meshes('floor', lv.name, g); O.meshes('window', lv.name, g);
  C.meshes('ceiling', lv.name, ceilingGroup); Bm.meshes('beam', lv.name, ceilingGroup); D.meshes('door', lv.name, doorGroup);

  const floorRooms = rooms.filter(r => !r.solid && r.floor !== 'none');
  return {
    name: lv.name, label: lv.label, group: g, ceilingGroup, doorGroup, elevation: lv.elevation, floorY: lv.elevation, slab, defaultCeiling: lv.dflt,
    rooms: lv.rooms, spaces: lv.spaces, openings: lv.openings, footprint: lv.footprint, wallPolys: lv.wallPolys, wallCap: lv.wallCap, freeWalls: lv.freeWalls, skylights: lv.skylights,
    floorPolys: [...floorRooms.map(r => r.polygon), ...lv.openings.filter(o => o.kind === 'door').map(o => rectPoly(o.rect))],
    wallSegments: wallSegmentsFromPolygons([...lv.wallPolys, ...solids.map(r => r.polygon), ...lv.openings.filter(o => o.kind === 'window').map(o => rectPoly(o.rect))]),
    roomAt: roomAtAny, wallTop,
    ceilingAt: (x, y) => { const r = roomAt(x, y); if (!r) return lv.dflt; const c = capAt(x, y); return c !== null ? Math.min(c, r.ceilingAt(x, y)) : r.ceilingAt(x, y); },
  };
}

/** buildHouse(house.json, levels.json) -> {group, levels:{name: levelModel}, roofGroup, order:[names top to bottom], bounds} */
export function buildHouse(house, data) {
  const group = new THREE.Group(); group.name = 'house';
  const norm = {}; for (const name of Object.keys(data.levels)) if (house.levels[name]) norm[name] = normalise(name, house.levels[name], data.levels[name]);
  const roofThk = (data.roof && data.roof.thickness) || 0.3;
  const levels = {};
  for (const name of Object.keys(norm)) { levels[name] = buildLevel(norm[name], norm, roofThk); group.add(levels[name].group); }
  const order = Object.keys(levels).sort((a, b) => levels[b].elevation - levels[a].elevation);
  return { group, levels, order, data, roofGroup: null };
}
