// Baseboards: a thin painted board along every interior wall face. Small, but rooms read as built rather than modelled.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat } from './materials.js';
import { pointInPolygon, obbCorners } from './geom.js';

export function buildTrim(model, { height = 0.095, thick = 0.014 } = {}) {
  for (const name of model.order) {
    const lv = model.levels[name], geos = [], rooms = [...lv.rooms.values()].filter(r => !r.solid && !r.outdoor), fixed = (lv.fixed || []).map(f => obbCorners({ ...f, size: { w: f.size.w + 0.1, d: f.size.d + 0.1 } }));
    const indoor = (x, y) => rooms.some(r => pointInPolygon([x, y], r.polygon));
    for (const [a, b] of lv.wallSegments) {
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 0.12) continue; const n = [-dy / L, dx / L], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      for (const s of [1, -1]) {
        const p = [mid[0] + n[0] * s * 0.06, mid[1] + n[1] * s * 0.06]; if (!indoor(p[0], p[1])) continue;
        const q = [mid[0] + n[0] * s * 0.2, mid[1] + n[1] * s * 0.2]; if (fixed.some(f => pointInPolygon(q, f))) continue;
        const g = new THREE.BoxGeometry(L, height, thick); g.rotateY(Math.atan2(dy, dx)); g.translate(mid[0] + n[0] * s * thick / 2, height / 2, -(mid[1] + n[1] * s * thick / 2)); geos.push(g);
      }
    }
    if (!geos.length) continue;
    const m = new THREE.Mesh(mergeGeometries(geos, false), mat('doorWhite')); m.castShadow = false; m.receiveShadow = true; m.userData = { kind: 'trim', level: name, material: 'doorWhite', noPick: true }; m.name = name + ':baseboards'; lv.group.add(m); lv.trim = m;
  }
}
