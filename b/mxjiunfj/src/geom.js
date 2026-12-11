// 2D plan geometry helpers. Points are [x, y]; items are {x, y, rot (deg CCW), size:{w, d}} with w along local x, d along local y.
const RAD = Math.PI / 180;

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a) / 2;
}

export function polygonCentroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const f = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1]; a += f; cx += (poly[j][0] + poly[i][0]) * f; cy += (poly[j][1] + poly[i][1]) * f; }
  if (Math.abs(a) < 1e-9) return poly[0] ? [...poly[0]] : [0, 0];
  return [cx / (3 * a), cy / (3 * a)];
}

export function bbox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

/** Corners of an item's footprint, counter-clockwise. */
export function obbCorners(it) {
  const c = Math.cos(it.rot * RAD), s = Math.sin(it.rot * RAD), hw = it.size.w / 2, hd = it.size.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, y]) => [it.x + x * c - y * s, it.y + x * s + y * c]);
}

function axesOf(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l > 1e-9) out.push([-dy / l, dx / l]); }
  return out;
}
function project(poly, ax) { let lo = Infinity, hi = -Infinity; for (const p of poly) { const v = p[0] * ax[0] + p[1] * ax[1]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; }
function convexOverlap(a, b, eps = 1e-9) {
  for (const ax of [...axesOf(a), ...axesOf(b)]) { const [a0, a1] = project(a, ax), [b0, b1] = project(b, ax); if (a1 <= b0 + eps || b1 <= a0 + eps) return false; }
  return true;
}

export function obbOverlap(a, b) { return convexOverlap(obbCorners(a), obbCorners(b)); }

function segSeg(p, q, r, s) {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (Math.abs(d) < 1e-12) return false;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

/** True when the item's footprint intersects an arbitrary (possibly concave) polygon with positive area. */
export function obbPolygonOverlap(it, poly) {
  const c = obbCorners(it);
  for (let i = 0; i < 4; i++) for (let j = 0; j < poly.length; j++) if (segSeg(c[i], c[(i + 1) % 4], poly[j], poly[(j + 1) % poly.length])) return true;
  if (pointInPolygon([it.x, it.y], poly)) return true;
  return poly.length > 0 && pointInPolygon(poly[0], c) && convexOverlap(c, poly.length <= 8 ? poly : [poly[0], poly[1], poly[2]]);
}

function ptSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Clear distance between two item footprints (0 when they touch or overlap). */
export function gapBetween(a, b) {
  const A = obbCorners(a), B = obbCorners(b);
  if (convexOverlap(A, B)) return 0;
  let m = Infinity;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { m = Math.min(m, ptSeg(A[i], B[j], B[(j + 1) % 4]), ptSeg(B[j], A[i], A[(i + 1) % 4])); }
  return m;
}

/** Distance from an item footprint to a polygon's boundary (0 on overlap). */
export function gapToPolygon(it, poly) {
  if (obbPolygonOverlap(it, poly)) return 0;
  const A = obbCorners(it); let m = Infinity;
  for (let j = 0; j < poly.length; j++) { const p = poly[j], q = poly[(j + 1) % poly.length]; for (let i = 0; i < 4; i++) m = Math.min(m, ptSeg(A[i], p, q), ptSeg(p, A[i], A[(i + 1) % 4])); }
  return m;
}

/** Long edges of wall polygons as segments [[x1,y1],[x2,y2]] for snapping. */
export function wallSegmentsFromPolygons(polys, minLen = 0.3) {
  const out = [];
  for (const poly of polys) for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= minLen) out.push([a, b]); }
  return out;
}

function snapOnce(it, segs, tol, skipAngle) {
  let best = null;
  for (const [a, b] of segs) {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy); if (len < 1e-6) continue;
    const ang = Math.atan2(dy, dx) / RAD;
    if (skipAngle !== undefined && Math.abs(((ang - skipAngle) % 180 + 270) % 180 - 90) < 20) continue;      // parallel to the wall already used
    let rot = Math.round((it.rot - ang) / 90) * 90 + ang;
    if (Math.abs(rot - it.rot) > 20) rot = it.rot;
    const n = [-dy / len, dx / len], u = [dx / len, dy / len], th = (rot - ang) * RAD;
    const eN = Math.abs(it.size.w / 2 * Math.sin(th)) + Math.abs(it.size.d / 2 * Math.cos(th));
    const eU = Math.abs(it.size.w / 2 * Math.cos(th)) + Math.abs(it.size.d / 2 * Math.sin(th));
    const s = (it.x - a[0]) * n[0] + (it.y - a[1]) * n[1], along = (it.x - a[0]) * u[0] + (it.y - a[1]) * u[1];
    if (along < -eU * 0.5 || along > len + eU * 0.5) continue;
    const gap = Math.abs(s) - eN;
    if (gap > tol || gap < -Math.min(0.25, eN)) continue;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { gap, rot, ang, x: it.x - n[0] * Math.sign(s || 1) * gap, y: it.y - n[1] * Math.sign(s || 1) * gap };
  }
  return best;
}

/** If a face of the item is within `tol` of a wall face, returns the pose moved flush and squared to that wall (and to a second, perpendicular wall when in a corner). Otherwise returns the pose unchanged. */
export function snapToWalls(it, segs, tol = 0.15) {
  const first = snapOnce(it, segs, tol);
  if (!first) return { x: it.x, y: it.y, rot: it.rot, snapped: false };
  const moved = { ...it, x: first.x, y: first.y, rot: first.rot };
  const second = snapOnce(moved, segs, tol, first.ang);
  const r = second ? { x: second.x, y: second.y, rot: first.rot } : { x: first.x, y: first.y, rot: first.rot };
  r.rot = ((Math.round(r.rot * 1000) / 1000 % 360) + 360) % 360;
  r.x = Math.round(r.x * 1e6) / 1e6; r.y = Math.round(r.y * 1e6) / 1e6; r.snapped = true;
  return r;
}

/** p when it lies on any floor polygon, otherwise the last valid point (which may be null). */
export function clampToFloor(p, floorPolys, last) {
  for (const poly of floorPolys) if (pointInPolygon(p, poly)) return p;
  return last;
}
