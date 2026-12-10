// Walk-mode ground: every surface a person can stand on (floors, decks, stairs, landings, the courtyard and
// the side stair) with its height, so walking onto a stair carries the walker up or down to the next floor.
import { pointInPolygon } from './geom.js';
import { drivewayZ, streetZ } from './frontage.js';

const rectPoly = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const STEP = 0.45;           // tallest change in height one move may take (a riser is ~0.19 m)

/**
 * model: built house (levels, order, data.stairs, data.landings); site: site.json; canStand(lv, x, y): the level's own
 * floor-and-wall test. Returns { surfaces, at(x, y, z), step(pos, nx, ny), levelFor(z) }.
 */
export function createWalkNav(model, site, canStand) {
  const levels = model.order.map(n => model.levels[n]), S = [];
  const ramp = (id, rect, axis, a0, a1, z0, z1, grow = 0) => S.push({ id, kind: 'stair', poly: rectPoly([rect[0] - (axis === 'x' ? grow : 0), rect[1] - (axis === 'y' ? grow : 0), rect[2] + (axis === 'x' ? grow : 0), rect[3] + (axis === 'y' ? grow : 0)]),
    h: (x, y) => { const t = Math.min(1, Math.max(0, ((axis === 'x' ? x : y) - a0) / (a1 - a0 || 1))); return z0 + (z1 - z0) * t; } });
  const flat = (id, poly, z) => S.push({ id, kind: 'flat', poly, h: () => z });

  for (const s of model.data?.stairs || []) { const [x0, , x1] = s.rect, fwd = s.dir === '+x'; ramp('stair:' + s.id, s.rect, 'x', fwd ? x0 : x1, fwd ? x1 : x0, s.z0, s.z1, 0.12); }
  for (const l of model.data?.landings || []) flat('landing:' + l.id, rectPoly(l.rect), l.z);
  const st = site?.sideStair;
  if (st) (st.runs || []).forEach((r, i) => { const rect = [r.x0 ?? st.x0, Math.min(r.y0, r.y1), r.x1 ?? st.x1, Math.max(r.y0, r.y1)]; if (r.z0 === r.z1) flat('side:' + i, rectPoly([rect[0] - 0.15, rect[1] - 0.2, rect[2] + 0.15, rect[3] + 0.2]), r.z0); else ramp('side:' + i, rect, 'y', r.y0, r.y1, r.z0, r.z1, 0.05); });
  for (const q of site?.steps || []) { const y1 = q.y + q.n * q.go * q.dir; ramp('steps', [q.x0, Math.min(q.y, y1), q.x1, Math.max(q.y, y1)], 'y', q.y, y1, q.zTop, q.zBottom, 0.1); }
  if (site?.patio?.polygon) flat('patio', site.patio.polygon, site.patio.elevation ?? 0);
  if (site?.motorCourt?.polygon) S.push({ id: 'driveway', kind: 'flat', poly: site.motorCourt.polygon, h: (x, y) => drivewayZ(site.motorCourt, y) });
  if (site?.street) { const t = site.street, [x0, x1] = t.extent || [-60, 60]; S.push({ id: 'street', kind: 'flat', poly: rectPoly([x0, t.farShoulder.y[0], x1, t.shoulder.y[1]]), h: (x, y) => streetZ(site, y) ?? 0 }); }
  for (const d of site?.decks || []) if (Array.isArray(d.polygon)) flat('deck:' + d.id, d.polygon, d.elevation);
  const inner = S.filter(s => s.id.startsWith('stair:') || s.id.startsWith('landing:'));
  // a level's floor gives way where one of the house stairs occupies that storey (the stair wells are open)
  const stairAt = (x, y, elev) => inner.some(s => { if (!pointInPolygon([x, y], s.poly)) return false; const h = s.h(x, y); return h > elev - 2.6 && h < elev + 0.3; });
  /** Every surface under (x, y): [{id, z, level?}] */
  function all(x, y) {
    const out = [];
    for (const s of S) if (pointInPolygon([x, y], s.poly)) out.push({ id: s.id, kind: s.kind, z: s.h(x, y) });
    for (const lv of levels) if (!stairAt(x, y, lv.elevation) && canStand(lv, x, y)) out.push({ id: 'floor:' + lv.name, kind: 'floor', z: lv.elevation, level: lv.name });
    return out;
  }
  /** The surface under (x, y) nearest in height to z, within one step; null if there is none. */
  function at(x, y, z, reach = STEP) { let best = null; for (const s of all(x, y)) { const d = Math.abs(s.z - z); if (d <= reach && (!best || d < Math.abs(best.z - z))) best = s; } return best; }
  /** The floor a height belongs to: the nearest level at or just below it. */
  function levelFor(z) { let best = levels[0]; for (const lv of levels) if (Math.abs(lv.elevation - z) < Math.abs(best.elevation - z)) best = lv; return best.name; }
  // walls of a level stop the walker while their height is near that level's floor (stairs start and end between walls)
  function walled(x, y, z) { for (const lv of levels) { if (z < lv.elevation - 0.25 || z > lv.elevation + 0.6) continue; for (const [dx, dy] of [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) for (const w of lv.wallPolys || []) if (pointInPolygon([x + dx, y + dy], w)) return true; } return false; }
  /** Try to move from pos {x, y, z} to (nx, ny). Returns the new {x, y, z, level, id} or null if blocked. */
  function step(pos, nx, ny) {
    const s = at(nx, ny, pos.z); if (!s) return null;
    if (s.kind !== 'floor' && walled(nx, ny, s.z)) return null;
    return { x: nx, y: ny, z: s.z, id: s.id, level: s.level || levelFor(s.z) };
  }
  return { surfaces: S, all, at, step, levelFor };
}
