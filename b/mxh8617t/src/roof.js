// Roof slabs, skylight openings and chimneys from levels.json `roof` (main-level frame, heights above the main floor).
import * as THREE from 'three';
import { Buckets, prism, abox, rectPoly } from './house.js';
import { pointInPolygon as pip } from './geom.js';

export function buildRoof(model) {
  const roof = model.data.roof || {}, g = new THREE.Group(); g.name = 'roof'; g.userData = { kind: 'roofGroup' };
  const R = new Buckets(), sky = [];
  for (const lv of Object.values(model.levels)) for (const s of lv.skylights) sky.push(s.rect);
  for (const pc of roof.pieces || []) {
    const pl = pc.plane, t = pc.thickness ?? roof.thickness ?? 0.3;
    const h = (x, y) => pl.h + pl.grad[0] * (x - pl.p[0]) + pl.grad[1] * (y - pl.p[1]);
    const holes = sky.filter(r => pip([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], pc.polygon)).map(r => rectPoly([r[0] - 0.012, r[1] - 0.012, r[2] + 0.012, r[3] + 0.012]));
    prism(R, pc.polygon, { holes, zb: (x, y) => h(x, y) + 0.02, zt: (x, y) => h(x, y) + t, side: 'fascia', top: 'roofing', bottom: 'fascia', seg: 0.5, swapUV: true });
  }
  for (const c of roof.chimneys || []) abox(R, c.mat || 'stucco', c.rect[0], c.rect[1], c.rect[2], c.rect[3], c.z0, c.z1);
  // roof monitor: a stucco box near the ridge with a window front and back and a flat metal cap (photos 03, 44, 47)
  for (const c of roof.monitors || []) { const [x0, y0, x1, y1] = c.rect, wz0 = c.z1 - 0.95, wz1 = c.z1 - 0.3, wx0 = (x0 + x1) / 2 - 0.55, wx1 = (x0 + x1) / 2 + 0.55;
    abox(R, 'stucco', x0, y0, x1, y1, c.z0, c.z1); abox(R, 'fascia', x0 - 0.12, y0 - 0.12, x1 + 0.12, y1 + 0.12, c.z1, c.z1 + 0.1);
    for (const y of [y0 - 0.02, y1 + 0.005]) { abox(R, 'frameWhite', wx0 - 0.06, y - 0.01, wx1 + 0.06, y + 0.025, wz0 - 0.06, wz1 + 0.06); abox(R, 'glass', wx0, y - 0.015, wx1, y + 0.03, wz0, wz1); } }
  R.meshes('roof', 'roof', g);
  model.roofGroup = g; model.group.add(g);
  return g;
}
