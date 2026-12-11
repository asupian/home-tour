// Site: decks with railings, patio, motor court and spa. (Neighbours, trees, hillside and the valley outlook were removed at the user's request.)
import { mergeStatic } from './merge.js';
import * as THREE from 'three';
import { Buckets, prism, rectPoly } from './house.js';
import { mat } from './materials.js';
import { pointInPolygon as pip } from './geom.js';
import { buildDriveway } from './frontage.js';

export function terrainHeight(site, y, x = 0) {
  const t = site.terrain; let z = t[0][1];
  for (let i = 0; i < t.length - 1; i++) { if (y >= t[i][0]) { const k = Math.min(1, (y - t[i][0]) / (t[i + 1][0] - t[i][0])); z = t[i][1] + (t[i + 1][1] - t[i][1]) * k; } }
  if (y > t[t.length - 1][0]) z = t[t.length - 1][1] - (y - t[t.length - 1][0]) * 0.45;
  return z + Math.sin(x * 0.21) * 0.25 * Math.min(1, Math.max(0, (Math.abs(x) - 7) / 6));
}

function railing(B, poly, z, skip, kind, gaps) {
  const h = 1.07;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.3) continue;
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n = [d[1], -d[0]];
    if (skip((a[0] + b[0]) / 2 + n[0] * 0.3, (a[1] + b[1]) / 2 + n[1] * 0.3) || (gaps || []).some(r => (a[0] + b[0]) / 2 > r[0] && (a[0] + b[0]) / 2 < r[2] && (a[1] + b[1]) / 2 > r[1] && (a[1] + b[1]) / 2 < r[3])) continue;
    const q = (u, v) => [a[0] + d[0] * u - n[0] * v, a[1] + d[1] * u - n[1] * v];
    const bar = (name, u0, u1, v0, v1, z0, z1) => prism(B, [q(u0, v0), q(u1, v0), q(u1, v1), q(u0, v1)], { zb: z + z0, zt: z + z1, side: name, top: name, bottom: name, seg: 0 });
    if (kind === 'solid') { bar('stucco', 0, len, 0, 0.12, 0, 1.0); bar('fascia', -0.01, len + 0.01, -0.01, 0.13, 1.0, 1.04); continue; }
    if (kind === 'wood') {   // redwood posts and cap with steel cables (inspection photos of the lower and garden decks)
      const np = Math.max(1, Math.ceil(len / 1.8));
      for (let k = 0; k <= np; k++) { const u = Math.min(len - 0.09, Math.max(0, k * len / np - 0.045)); bar('deckWood', u, u + 0.09, 0.0, 0.09, -0.16, h); }
      bar('deckWood', -0.02, len + 0.02, -0.03, 0.12, h, h + 0.04);
      for (let k = 1; k <= 9; k++) bar('steel', 0, len, 0.042, 0.048, k * h / 10 - 0.003, k * h / 10 + 0.003);
      continue;
    }
    const posts = Math.max(1, Math.ceil(len / 1.5));
    for (let k = 0; k <= posts; k++) { const u = Math.min(len - 0.05, Math.max(0, k * len / posts - 0.025)); bar('blackMetal', u, u + 0.05, 0.02, 0.07, 0, h); }
    bar('fascia', 0, len, 0.005, 0.085, h, h + 0.04);
    for (let k = 1; k <= 9; k++) bar('steel', 0, len, 0.042, 0.048, k * h / 10 - 0.003, k * h / 10 + 0.003);
  }
}

// A square bar between two points given in plan coordinates [x, y, z]: braces, stringers and sloped rails.
function strut(g, a, b, size, name) {
  const A = new THREE.Vector3(a[0], a[2], -a[1]), Bv = new THREE.Vector3(b[0], b[2], -b[1]), len = A.distanceTo(Bv);
  const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], len, size[1]), mat(name)); m.position.copy(A).add(Bv).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), Bv.clone().sub(A).normalize()); m.castShadow = true; m.receiveShadow = true; m.userData = { kind: 'site', material: name }; m.name = 'site:strut'; g.add(m); return m;
}
/** Small garden plants drawn as what they are (photo 08), not as leaf-card bushes: the tree system's smallest leaf card is 0.45 m, so anything under a metre came out as a round blob.
 *  kinds: rosette (stiff or arching blades from one point: yucca, sago, senecio), spikes (thin stems with coloured flower tips: lavender), stalks (bare stems with a dark rosette on top: aeonium). */
function bedPlants(list, z0) {
  const grp = new THREE.Group(); grp.name = 'site:plants'; let seed = 20261209; const R = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const mats = new Map(), M = c => mats.get(c) || mats.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, side: THREE.DoubleSide })).get(c);   // one material per colour, so the merge below can join plants
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.18, 0.6, 0, -0.5, 0, 0, 0.18, 0.6, 0, -0.18, 0.6, 0, -0.18, 0.6, 0, 0.18, 0.6, 0, 0, 1, 0], 3)); tri.computeVertexNormals();
  const add = (o, geo, m, pos, rx, ry, sc) => { const piv = new THREE.Group(); piv.rotation.y = ry; const me = new THREE.Mesh(geo, m); me.rotation.x = rx; me.scale.set(...sc); piv.position.set(...pos); piv.add(me); me.castShadow = me.receiveShadow = true; me.userData = { kind: 'scenery', noPick: true }; o.add(piv); return me; };
  for (const q of list) {
    const o = new THREE.Group(), h = q.h, w = q.w ?? h; o.position.set(q.at[0], z0, -q.at[1]); let base = 0;
    if (q.pot) { const pm = new THREE.Mesh(new THREE.CylinderGeometry(q.pot[0], q.pot[0] * 0.85, q.pot[1], 16), M(q.potColor || '#e9e6df')); pm.position.y = q.pot[1] / 2; pm.castShadow = true; pm.userData = { kind: 'scenery', noPick: true }; o.add(pm); base = q.pot[1] - 0.03; }
    if (q.kind === 'rosette') {
      const m = M(q.color), m2 = M(q.color2 || q.color), n = q.n || 30, up = q.up ?? 0.15, out = q.out ?? 1.25;   // blade lean from vertical: up … out (radians)
      for (let i = 0; i < n; i++) { const t = up + (out - up) * Math.pow(R(), 0.8), L = Math.max(h, w / 2) * (0.75 + R() * 0.3) * (q.even ? 1 : 0.6 + 0.4 * Math.cos(t) + 0.3 * Math.sin(t)); add(o, tri, i % 3 ? m : m2, [0, base + (q.stem || 0), 0], t, R() * 6.283, [q.blade || 0.05, Math.min(L, h / Math.max(0.2, Math.cos(t))), 1]); }
      if (q.stem) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, q.stem, 8), M('#6b5a46')); st.position.y = q.stem / 2; o.add(st); }
    } else if (q.kind === 'spikes') {
      const m = M(q.color), mf = M(q.flower || '#6a55a8'), n = q.n || 28, cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 5).translate(0, 0.5, 0);
      for (let i = 0; i < n; i++) { const t = R() * 0.45, az = R() * 6.283, L = h * (0.55 + R() * 0.45), s = add(o, cyl, m, [(R() - 0.5) * w * 0.4, base, (R() - 0.5) * w * 0.4], t, az, [0.012, L * 0.72, 0.012]); const f = new THREE.Mesh(cyl, mf); f.position.y = 1; f.scale.set(2.4, 0.39, 2.4); f.castShadow = true; f.userData = s.userData; s.add(f); }
      for (let i = 0; i < n; i++) add(o, tri, m, [0, base, 0], 0.5 + R() * 0.8, R() * 6.283, [0.04, h * 0.45, 1]);   // foliage at the foot
    } else if (q.kind === 'stalks') {
      const m = M(q.color || '#8a8a72'), mh = M(q.head || '#3b3a2c'), n = q.n || 5, cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 6).translate(0, 0.5, 0), ball = new THREE.SphereGeometry(0.5, 10, 6);
      for (let i = 0; i < n; i++) { const t = 0.08 + R() * 0.45, L = h * (0.55 + 0.45 * (i + 1) / n), s = add(o, cyl, m, [(R() - 0.5) * w * 0.5, base, (R() - 0.5) * w * 0.5], t, i / n * 6.283 + R(), [0.022, L, 0.022]); const hd = new THREE.Mesh(ball, mh); hd.position.y = 1; hd.scale.set(6.5, 0.07 / L, 6.5); hd.castShadow = true; hd.userData = s.userData; s.add(hd); }
    }
    grp.add(o);
  }
  grp.updateWorldMatrix(true, true); const nested = []; grp.traverse(o => { if (o.isMesh) for (const ch of o.children) if (ch.isMesh) nested.push(ch); }); for (const ch of nested) grp.attach(ch);   // a flower on its stem: a mesh with a child is not merged
  mergeStatic(grp);   // one mesh per colour (was one per blade: ~260 draw calls)
  return grp;
}

export function buildSite(site, model) {
  const g = new THREE.Group(); g.name = 'site'; g.userData.kind = 'site';
  const B = new Buckets(), hz = (x, y) => terrainHeight(site, y, x);
  const decks = [];
  for (const d of site.decks || []) {
    const lv = model.levels[d.level]; let poly = d.polygon;
    if (typeof poly === 'string') { const [, l, k] = poly.split(':'); poly = model.levels[l].rooms.get(k).polygon; }
    const z = d.elevation;
    prism(B, poly, { zb: z - 0.16, zt: z, side: d.finish === 'wood' ? 'deckWood' : 'fascia', top: d.finish === 'wood' ? 'deckWood' : d.finish === 'membrane' ? 'deckCoat' : 'deck', bottom: 'fascia', seg: 0 });
    const inHouse = (x, y) => { if (!lv) return false; const r = lv.roomAt(x, y); return (r && !r.outdoor) || lv.wallPolys.some(w => pip([x, y], w)); };
    railing(B, poly, z, inHouse, d.railing, d.railGaps);
    if (d.posts !== false) for (const p of poly) { const gz = hz(p[0], p[1]); if (z - gz > 0.6 && !inHouse(p[0], p[1] - 0.3)) prism(B, [[p[0] - 0.07, p[1] - 0.07], [p[0] + 0.07, p[1] - 0.07], [p[0] + 0.07, p[1] + 0.07], [p[0] - 0.07, p[1] + 0.07]], { zb: gz - 0.3, zt: z - 0.16, side: d.finish === 'wood' ? 'deckWood' : 'fascia', seg: 0 });
      if (d.braces && z - gz > 1.6 && !inHouse(p[0], p[1] - 0.3)) { const cx = poly.reduce((t, q) => t + q[0], 0) / poly.length, sx = Math.sign(cx - p[0]) || 1; strut(g, [p[0], p[1], z - 1.25], [p[0] + sx * 1.05, p[1], z - 0.2], [0.09, 0.09], 'deckWood'); strut(g, [p[0], p[1], z - 1.25], [p[0], p[1] - 1.05, z - 0.2], [0.09, 0.09], 'deckWood'); } }
    for (const k of d.struts || []) strut(g, [k[0], k[1], z - (k[2] ?? 2.3)], [k[0], k[1] + (k[3] ?? 2.1), z - 0.16], [0.1, 0.1], 'blackMetal');   // black steel knee struts under the cantilevered decks
    if (lv) { lv.floorPolys.push(poly); (lv.decks ||= []).push({ id: d.id, polygon: poly, z: z - lv.elevation }); }
    decks.push(poly);
  }
  if (site.spa) { const s = site.spa, r = s.rect, z = s.elevation; prism(B, rectPoly(r), { zb: z, zt: z + s.height - 0.06, side: 'deckWood', top: 'deckWood', seg: 0, holes: [rectPoly([r[0] + 0.15, r[1] + 0.15, r[2] - 0.15, r[3] - 0.15])] }); prism(B, rectPoly([r[0] - 0.02, r[1] - 0.02, r[2] + 0.02, r[3] + 0.02]), { zb: z + s.height - 0.06, zt: z + s.height, side: 'white', top: 'white', bottom: 'white', seg: 0, holes: [rectPoly([r[0] + 0.3, r[1] + 0.3, r[2] - 0.3, r[3] - 0.3])] }); prism(B, rectPoly([r[0] + 0.15, r[1] + 0.15, r[2] - 0.15, r[3] - 0.15]), { zb: z, zt: z + s.height - 0.08, top: 'water', seg: 0 }); }
  if (site.patio) { const p = site.patio, z = p.elevation; prism(B, p.polygon, { zb: z - 0.2, zt: z, side: 'concrete', top: 'paving', seg: 0 });
    const xs = p.polygon.map(q => q[0]), ys = p.polygon.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys);
    if (p.walls) for (const w of p.walls) prism(B, rectPoly(w.rect), { zb: z - 0.3, zt: z + (w.h ?? p.wallHeight), side: w.mat || 'stucco', top: w.top || w.mat || 'stucco', seg: 0 });
    else for (const r of [[x0, y0, x1 - 1.1, y0 + 0.15], [x0, y0, x0 + 0.15, Math.max(...ys)]]) prism(B, rectPoly(r), { zb: z - 0.3, zt: z + p.wallHeight, side: 'stucco', top: 'fascia', seg: 0 });
    for (const w of p.plates || []) prism(B, rectPoly(w.rect), { zb: z + w.z0, zt: z + w.z1, side: w.mat, top: w.mat, bottom: w.mat, seg: 0 });
    for (const b of p.beds || []) prism(B, b.polygon || rectPoly(b.rect), { zb: z - 0.05, zt: z + 0.04, side: b.mat || 'soil', top: b.mat || 'soil', seg: 0 });
    if (p.plants) g.add(bedPlants(p.plants, z + 0.04)); }   // planted beds: dark mulch just above the paving (the plants are in data/trees.json)
  if (site.motorCourt) g.add(buildDriveway(site));   // measured slab: slope, joints, drains, paver landing (frontage.js)
  // side stair: galvanized diamond-plate treads between steel stringers, picket rail on the open side, concrete landing and column at the top
  if (site.sideStair) { const t = site.sideStair, xo = t.open === 'x0' ? t.x0 : t.x1;
    const runs = t.runs || [{ y0: t.yTop - 1.3, y1: t.yTop, z0: t.zTop, z1: t.zTop }, { y0: t.yTop, y1: t.yBottom, z0: t.zTop, z1: t.zBottom }, { y0: t.yBottom, y1: t.yBottom + 1.0, z0: t.zBottom, z1: t.zBottom, mat: 'deckWood' }];
    for (const r of runs) {
      if (Math.abs(r.z0 - r.z1) < 0.01) prism(B, rectPoly([r.x0 ?? t.x0, r.y0, r.x1 ?? t.x1, r.y1]), { zb: r.z0 - (r.thick ?? 0.5), zt: r.z0, side: r.mat || 'concrete', top: r.mat || 'concrete', seg: 0 });
      else { const n = Math.round((r.z0 - r.z1) / 0.18), rise = (r.z0 - r.z1) / n, go = (r.y1 - r.y0) / n, m = r.mat || 'galv';
        for (let k = 0; k < n; k++) { const y = r.y0 + k * go, z = r.z0 - (k + 1) * rise; prism(B, rectPoly([t.x0 + 0.04, y, t.x1 - 0.04, y + go + 0.02]), { zb: z - 0.03, zt: z, side: m, top: m, bottom: m, seg: 0 }); prism(B, rectPoly([t.x0 + 0.04, y - 0.008, t.x1 - 0.04, y]), { zb: z, zt: z + rise, side: m, top: m, seg: 0 }); }
        for (const x of [t.x0 + 0.02, t.x1 - 0.02]) strut(g, [x, r.y0, r.z0 - 0.12], [x, r.y1, r.z1 - 0.12], [0.04, 0.3], m); }
      if (r.rail === false) continue;
      strut(g, [xo, r.y0, r.z0 + 0.95], [xo, r.y1, r.z1 + 0.95], [0.05, 0.05], 'galv');
      const np = Math.max(2, Math.round((r.y1 - r.y0) / 0.12)); for (let k = 0; k <= np; k++) { const q = k / np, y = r.y0 + (r.y1 - r.y0) * q, z = r.z0 + (r.z1 - r.z0) * q; strut(g, [xo, y, z], [xo, y, z + 0.95], k % 8 === 0 || k === np ? [0.05, 0.05] : [0.016, 0.016], 'galv'); }
    }
    for (const c of t.columns || []) prism(B, rectPoly(c.rect), { zb: c.z0, zt: c.z1, side: c.mat || 'stucco', top: c.mat || 'stucco', seg: 0 }); }
  // side paths: stepped concrete following the slope, so the side passage, its gate and steps have ground under them
  for (const q of site.paths || []) { const n = Math.ceil((q.y1 - q.y0) / 0.5), dy = (q.y1 - q.y0) / n; for (let i = 0; i < n; i++) { const ya = q.y0 + i * dy, top = Math.round(hz((q.x0 + q.x1) / 2, ya + dy / 2) / 0.17) * 0.17; prism(B, rectPoly([q.x0, ya, q.x1, ya + dy]), { zb: top - 0.6, zt: top, side: 'concrete', top: 'concrete', seg: 0 }); } }
  // side gates: timber frame with a slatted leaf
  for (const q of site.gates || []) { const [x0, x1] = q.x, y = q.y, z = q.z ?? (q.axis === 'y' ? hz(y, (x0 + x1) / 2) : hz((x0 + x1) / 2, y)), hh = q.h ?? 2.0, gm = q.mat || 'gateWood', rp2 = r => q.axis === 'y' ? rectPoly([Math.min(r[1], r[3]), r[0], Math.max(r[1], r[3]), r[2]]) : rectPoly(r);
    for (const x of [x0, x1 - 0.1]) prism(B, rp2([x, y - 0.05, x + 0.1, y + 0.05]), { zb: z - 0.2, zt: z + hh, side: gm, top: gm, seg: 0 });
    prism(B, rp2([x0 - 0.12, y - 0.07, x1 + 0.12, y + 0.07]), { zb: z + hh, zt: z + hh + 0.14, side: gm, top: gm, bottom: gm, seg: 0 });
    if (q.leaf !== false) { const lw = x1 - x0 - 0.24, nS = Math.round(lw / 0.1); for (let i = 0; i < nS; i++) prism(B, rp2([x0 + 0.12 + i * lw / nS + 0.006, y - 0.012, x0 + 0.12 + (i + 1) * lw / nS - 0.006, y + 0.012]), { zb: z + 0.06, zt: z + 1.75, side: gm, top: gm, bottom: gm, seg: 0 });
      for (const zz of [0.3, 1.5]) prism(B, rp2([x0 + 0.12, y + 0.012, x1 - 0.12, y + 0.05]), { zb: z + zz, zt: z + zz + 0.09, side: gm, top: gm, bottom: gm, seg: 0 }); } }
  // deck steps: solid redwood treads between two levels
  for (const q of site.steps || []) { const rise = (q.zTop - q.zBottom) / q.n; for (let i = 1; i < q.n; i++) { const y0 = q.y + (i - 1) * q.go * q.dir, y1 = y0 + q.go * q.dir; prism(B, rectPoly([q.x0, Math.min(y0, y1), q.x1, Math.max(y0, y1)]), { zb: q.zBottom - 0.16, zt: q.zTop - i * rise, side: 'deckWood', top: 'deckWood', seg: 0 }); }
    for (const x of [q.x0, q.x1]) { const ya = q.y, yb = q.y + (q.n - 1) * q.go * q.dir; strut(g, [x, ya, q.zTop + 0.95], [x, yb, q.zBottom + 0.95], [0.12, 0.04], 'deckWood'); strut(g, [x, ya, q.zTop - 0.1], [x, ya, q.zTop + 0.95], [0.09, 0.09], 'deckWood'); strut(g, [x, yb, q.zBottom - 0.1], [x, yb, q.zBottom + 0.95], [0.09, 0.09], 'deckWood'); } }
  // privacy fences: horizontal redwood slats on posts
  for (const q of site.fences || []) { const [ax, ay] = q.from, [bx, by] = q.to, len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len, hh = q.h ?? 1.8, nS = Math.round(hh / 0.15);
    for (let i = 0; i < nS; i++) strut(g, [ax, ay, q.z + 0.08 + i * hh / nS + 0.065], [bx, by, q.z + 0.08 + i * hh / nS + 0.065], [0.02, 0.13], 'deckWood');
    for (let u = 0; u <= len + 0.01; u += len / Math.max(1, Math.round(len / 1.8))) strut(g, [ax + ux * u, ay + uy * u, q.z - 0.3], [ax + ux * u, ay + uy * u, q.z + hh + 0.1], [0.09, 0.09], 'deckWood'); }
  // loose bars: half-timber trim and the like
  for (const q of site.bars || []) strut(g, q.a, q.b, q.size || [0.12, 0.12], q.mat || 'fascia');
  // stepped redwood planters / benches on the lower deck (inspection photo)
  for (const q of site.planters || []) prism(B, rectPoly(q.rect), { zb: q.z, zt: q.z + q.h, side: 'deckWood', top: 'deckWood', seg: 0 });
  B.meshes('site', 'site', g);

  model.siteGroup = g; model.group.add(g);
  mergeStatic(g, o => o.name === 'site:strut');   // ~160 struts and stair rails, one mesh per material (merge.js)
  return g;
}
