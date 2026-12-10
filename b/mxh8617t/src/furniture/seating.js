// Seating: sofas, lounge and dining chairs, stools, benches, ottomans.
// Builder convention (see catalog.js): origin at the footprint centre, y = 0 at the floor, width along X,
// depth along Z, height along Y, front faces +Z, metres. Every part is derived from `size`.
import * as THREE from 'three';
import { register } from './catalog.js';
import { M, wood, fabric, leather, metal, wicker, box, rbox, cyl, legs4 } from './parts.js';

/* ================================================================== local modelling helpers ==
   parts.js gives boxes, fixed-tessellation rounded boxes and straight rods. Soft furniture needs a
   little more: crowned cushions, leaning pillows, bent tubes, splayed legs with flat-cut ends.
   Everything here returns meshes whose rotation is BAKED into the geometry, so bounding boxes are
   vertex-exact (finalize() measures the loose box of rotated meshes otherwise). */

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
const UV_TILE = 0.6;                       // metres per texture tile, so weave / grain density is the same on every part
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);
const v3 = p => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2]));

/** Lighter (f > 0) or darker (f < 0) version of a hex colour. */
export function tint(hex, f) {
  const c = new THREE.Color(hex).lerp(new THREE.Color(f < 0 ? '#000000' : '#ffffff'), Math.abs(f));
  return '#' + c.getHexString();
}
/** A colour option counts only once the user moved it off the type default; until then the style's own default applies. */
export function chosen(opts, defaults, key) {
  const v = opts[key];
  return typeof v === 'string' && v.toLowerCase() !== String(defaults[key]).toLowerCase() ? v : null;
}
/** n equal segments between lo and hi separated by `gap` -> [[centre, size], ...] */
export function spans(lo, hi, n, gap = 0) {
  const size = (hi - lo - gap * (n - 1)) / n, out = [];
  for (let i = 0; i < n; i++) out.push([lo + size / 2 + i * (size + gap), size]);
  return out;
}

/** Smooth normals across coincident vertices (cube-face seams, lathe seams). */
function smoothNormals(geo) {
  const pos = geo.attributes.position, idx = geo.index, acc = new Map(), keys = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) keys[i] = `${Math.round(pos.getX(i) * 2e4)},${Math.round(pos.getY(i) * 2e4)},${Math.round(pos.getZ(i) * 2e4)}`;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const tris = (idx ? idx.count : pos.count) / 3;
  for (let t = 0; t < tris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1).sub(a); c.fromBufferAttribute(pos, i2).sub(a);
    b.cross(c);                                                   // area-weighted face normal
    for (const i of [i0, i1, i2]) { let n = acc.get(keys[i]); if (!n) acc.set(keys[i], n = new THREE.Vector3()); n.add(b); }
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { a.copy(acc.get(keys[i]) || AY).normalize(); out[i * 3] = a.x; out[i * 3 + 1] = a.y; out[i * 3 + 2] = a.z; }
  geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return geo;
}

/** World-scale UVs for BoxGeometry-ordered faces (px, nx, py, ny, pz, nz); U runs along the longer in-plane axis
 *  so wood grain follows the part and cloth weave has the same density everywhere. */
function boxUV(geo, nx, ny, nz, dims) {
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  let i0 = 0;
  for (const [a, b, count] of [[2, 1, (nz + 1) * (ny + 1)], [2, 1, (nz + 1) * (ny + 1)], [0, 2, (nx + 1) * (nz + 1)], [0, 2, (nx + 1) * (nz + 1)], [0, 1, (nx + 1) * (ny + 1)], [0, 1, (nx + 1) * (ny + 1)]]) {
    const swap = dims[b] > dims[a];
    for (let i = i0; i < i0 + count; i++) {
      const pa = pos.getComponent(i, a) / UV_TILE, pb = pos.getComponent(i, b) / UV_TILE;
      uv.setXY(i, swap ? pb : pa, swap ? pa : pb);
    }
    i0 += count;
  }
}

function axisTable(half, r, k, m) {
  const b = half - r, out = [];
  for (let j = k; j >= 1; j--) out.push(-(b + r * Math.tan((j / k) * Math.PI / 4)));
  for (let i = 0; i <= m; i++) out.push(-b + (2 * b * i) / m);
  for (let j = 1; j <= k; j++) out.push(b + r * Math.tan((j / k) * Math.PI / 4));
  return out;
}

/** Rounded-box "pad" geometry, w × h × d overall and centred on the origin.
 *  o.r edge radius · o.k segments per rounded edge (1 bevel, 2 soft, 3 plush) · o.mx/my/mz extra spans on the flats
 *  o.crown dome on the top (o.both: top and bottom, i.e. a pillow) · o.pinch pulls the sides in between the corners
 *  o.bend bows the pad in plan (z += bend·u², ends towards +Z) · o.tufts {pts:[[x,z]..], depth, radius} button dimples
 *  o.shape(p, u, v, t) free-form hook, u/v/t in -1..1 along x/z/y. Triangles: 4·(nx·ny + ny·nz + nx·nz), n = 2k + m. */
export function padGeo(w, h, d, o = {}) {
  const k = o.k ?? 2, mx = o.mx ?? 1, my = o.my ?? 1, mz = o.mz ?? 1, both = !!o.both;
  const crown = Math.min(o.crown ?? 0, h * (both ? 0.3 : 0.4));
  const bend = clamp(o.bend ?? 0, -d * 0.6, d * 0.6), pinch = o.pinch ?? 0, tufts = o.tufts || null;
  const hx = w / 2, hy = (h - crown * (both ? 2 : 1)) / 2, hz = (d - Math.abs(bend)) / 2;
  const r = Math.max(1e-4, Math.min(o.r ?? 0.02, hx * 0.999, hy * 0.999, hz * 0.999));
  const tx = axisTable(hx, r, k, mx), ty = axisTable(hy, r, k, my), tz = axisTable(hz, r, k, mz);
  const nx = tx.length - 1, ny = ty.length - 1, nz = tz.length - 1;
  const geo = new THREE.BoxGeometry(1, 1, 1, nx, ny, nz);
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const bx = hx - r, by = hy - r, bz = hz - r, deformed = crown > 0 || bend !== 0 || pinch > 0 || !!tufts || !!o.shape;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const X = tx[Math.round((pos.getX(i) + 0.5) * nx)], Y = ty[Math.round((pos.getY(i) + 0.5) * ny)], Z = tz[Math.round((pos.getZ(i) + 0.5) * nz)];
    const ix = clamp(X, -bx, bx), iy = clamp(Y, -by, by), iz = clamp(Z, -bz, bz);
    let dx = X - ix, dy = Y - iy, dz = Z - iz;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    p.set(ix + dx * r, iy + dy * r, iz + dz * r);
    nor.setXYZ(i, dx, dy, dz);
    if (deformed) {
      const u = clamp(p.x / hx, -1, 1), v = clamp(p.z / hz, -1, 1), t = clamp(p.y / hy, -1, 1);
      if (crown > 0) p.y += crown * Math.pow(Math.max(0, 1 - u * u), 0.6) * Math.pow(Math.max(0, 1 - v * v), 0.6) * (both ? t : (t + 1) / 2);
      if (tufts) for (const [qx, qz] of tufts.pts) p.y -= tufts.depth * Math.exp(-((p.x - qx) ** 2 + (p.z - qz) ** 2) / (tufts.radius ** 2)) * Math.max(0, t);
      if (pinch > 0) { p.x *= 1 - pinch * (1 - v * v); p.z *= 1 - pinch * (1 - u * u); }
      if (bend !== 0) p.z += bend * u * u;
      if (o.shape) o.shape(p, u, v, t);
    }
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  if (deformed) {                                   // re-centre and make the overall size exactly w × h × d
    geo.computeBoundingBox();
    const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
    const sx = s.x > 1e-9 ? w / s.x : 1, sy = s.y > 1e-9 ? h / s.y : 1, sz = s.z > 1e-9 ? d / s.z : 1;
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, (pos.getX(i) - c.x) * sx, (pos.getY(i) - c.y) * sy, (pos.getZ(i) - c.z) * sz);
    // BoxGeometry splits every quad along the same diagonal, which creases a dome lopsidedly:
    // re-split each bent quad along the diagonal that keeps the surface convex.
    const ix = geo.index.array, n = new THREE.Vector3(), q = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < ix.length; i += 6) {
      const quad = [ix[i], ix[i + 1], ix[i + 4], ix[i + 2]];                    // a, b, c, d (BoxGeometry emits a,b,d + b,c,d)
      n.set(0, 0, 0);
      quad.forEach((vi, j) => { q[j].fromBufferAttribute(pos, vi); n.x += nor.getX(vi); n.y += nor.getY(vi); n.z += nor.getZ(vi); });
      const lift = (q[0].x + q[2].x - q[1].x - q[3].x) * n.x + (q[0].y + q[2].y - q[1].y - q[3].y) * n.y + (q[0].z + q[2].z - q[1].z - q[3].z) * n.z;
      if (lift > 1e-6) { ix[i] = quad[0]; ix[i + 1] = quad[1]; ix[i + 2] = quad[2]; ix[i + 3] = quad[0]; ix[i + 4] = quad[2]; ix[i + 5] = quad[3]; }
    }
    smoothNormals(geo);
  }
  boxUV(geo, nx, ny, nz, [w, h, d]);
  geo.boundingBox = null; geo.boundingSphere = null;
  return geo;
}

/** Rounded box, bottom at y. seg 1 = bevelled (108 tris), 2 = soft (300), 3 = plush (588). */
export function soft(mat, w, h, d, r = 0.02, x = 0, y = 0, z = 0, seg = 2) {
  const m = new THREE.Mesh(padGeo(w, h, d, { r, k: seg }), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}
/** Cushion / pad (see padGeo options), bottom at y. */
export function pad(mat, w, h, d, o = {}, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(padGeo(w, h, d, o), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

/** Plain sharp-edged box (slats, thin boards) with grain-aligned UVs, bottom at y. 12 triangles. */
export function block(mat, w, h, d, x = 0, y = 0, z = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  boxUV(geo, 1, 1, 1, [w, h, d]);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

/** Bake the transforms of a detached mesh / group into its geometry (identity transforms afterwards). */
export function bake(obj) {
  obj.updateMatrixWorld(true);
  const meshes = [];
  obj.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) m.geometry.applyMatrix4(m.matrixWorld);
  obj.traverse(o => { o.position.set(0, 0, 0); o.quaternion.identity(); o.scale.set(1, 1, 1); o.updateMatrix(); });
  obj.updateMatrixWorld(true);
  return obj;
}
/** Rotate about the object's own origin (lean about X, then yaw about Y) and bake. */
export function turned(obj, rx = 0, ry = 0, rz = 0) { obj.rotation.set(rx, ry, rz, 'YXZ'); return bake(obj); }
/** Translate a (baked) object so the given faces of its bounding box land on target planes.
 *  t: {minX|maxX|x, minY|maxY|y, minZ|maxZ|z} — x/y/z mean the box centre. */
export function place(obj, t = {}) {
  bake(obj);
  const b = new THREE.Box3().setFromObject(obj);
  const off = (lo, hi, min, max, c) => (min !== undefined ? min - lo : max !== undefined ? max - hi : c !== undefined ? c - (lo + hi) / 2 : 0);
  obj.position.set(off(b.min.x, b.max.x, t.minX, t.maxX, t.x), off(b.min.y, b.max.y, t.minY, t.maxY, t.y), off(b.min.z, b.max.z, t.minZ, t.maxZ, t.z));
  obj.updateMatrixWorld(true);
  return obj;
}
export const bounds = obj => { obj.updateMatrixWorld(true); return new THREE.Box3().setFromObject(obj); };

const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
/** Stand up a pad that was modelled lying flat (thickness along Y, height along Z): lean back by `tilt`
 *  (radians from vertical), yaw about Y; `spin` turns it in its own plane first. Baked, centred on the origin. */
export function upright(mesh, tilt = 0, yaw = 0, spin = 0) {
  mesh.position.set(0, 0, 0);
  mesh.quaternion.setFromAxisAngle(AY, yaw).multiply(_qa.setFromAxisAngle(AX, Math.PI / 2 - tilt)).multiply(_qb.setFromAxisAngle(AY, spin));
  return bake(mesh);
}
/** Loose knife-edge pillow, wide × tall × thick, leaning back by o.tilt and yawed by o.yaw (288 tris). */
export function pillow(mat, wide, tall, thick, o = {}) {
  const geo = padGeo(wide, thick, tall, { r: thick * 0.2, k: 1, mx: 4, mz: 4, both: true, crown: thick * 0.29, pinch: 0.035, ...(o.geo || {}) });
  return upright(new THREE.Mesh(geo, mat), o.tilt ?? 0, o.yaw ?? 0, o.spin ?? 0);
}

/** Replace the corners of a polyline with short quadratic fillets. `rad` = setback (number, array or fn of index). */
export function roundPath(pts, rad, segs = 3, closed = false) {
  const P = pts.map(v3), n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const cur = P[i];
    if (!closed && (i === 0 || i === n - 1)) { out.push(cur.clone()); continue; }
    const d1 = P[(i - 1 + n) % n].clone().sub(cur), d2 = P[(i + 1) % n].clone().sub(cur), l1 = d1.length(), l2 = d2.length();
    const rr = typeof rad === 'function' ? rad(i) : Array.isArray(rad) ? rad[i] : rad;
    const t = Math.min(rr, l1 * 0.45, l2 * 0.45);
    if (!(t > 1e-5)) { out.push(cur.clone()); continue; }
    const a = cur.clone().addScaledVector(d1, t / l1), b = cur.clone().addScaledVector(d2, t / l2);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      out.push(a.clone().multiplyScalar((1 - u) * (1 - u)).addScaledVector(cur, 2 * u * (1 - u)).addScaledVector(b, u * u));
    }
  }
  return out;
}
/** Affine map (per axis) that sends the extents of `points` onto lim = {x:[lo,hi], y:[lo,hi], z:[lo,hi]} (axes optional). */
export function fitMap(points, lim) {
  const b = new THREE.Box3().setFromPoints(points), f = {};
  for (const ax of ['x', 'y', 'z']) {
    const span = b.max[ax] - b.min[ax];
    if (lim[ax] && span > 1e-9) { const s = (lim[ax][1] - lim[ax][0]) / span; f[ax] = [s, lim[ax][0] - b.min[ax] * s]; } else f[ax] = [1, 0];
  }
  return p => p.set(p.x * f.x[0] + f.x[1], p.y * f.y[0] + f.y[1], p.z * f.z[0] + f.z[1]);
}

/** Tube swept along a polyline (parallel-transport frames). radius: number or fn(0..1).
 *  o.radial (8) · o.closed · o.normal: first frame normal (a ring vertex sits exactly on it). */
export function tubeGeo(points, radius, o = {}) {
  const radial = o.radial ?? 8, closed = !!o.closed, P = points.map(v3), n = P.length;
  const rAt = typeof radius === 'function' ? radius : () => radius;
  const T = P.map((_, i) => {
    const a = closed ? P[(i - 1 + n) % n] : P[Math.max(0, i - 1)], b = closed ? P[(i + 1) % n] : P[Math.min(n - 1, i + 1)];
    return b.clone().sub(a).normalize();
  });
  const N = o.normal ? v3(o.normal) : new THREE.Vector3(Math.abs(T[0].y) < 0.9 ? 0 : 1, Math.abs(T[0].y) < 0.9 ? 1 : 0, 0);
  const B = new THREE.Vector3(), q = new THREE.Quaternion(), pos = [], nor = [], uv = [], idx = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) { N.applyQuaternion(q.setFromUnitVectors(T[i - 1], T[i])); run += P[i].distanceTo(P[i - 1]); }
    N.addScaledVector(T[i], -N.dot(T[i])).normalize();
    B.crossVectors(T[i], N);
    const r = rAt(n > 1 ? i / (n - 1) : 0);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const ux = N.x * c + B.x * s, uy = N.y * c + B.y * s, uz = N.z * c + B.z * s;
      pos.push(P[i].x + ux * r, P[i].y + uy * r, P[i].z + uz * r); nor.push(ux, uy, uz); uv.push(run / UV_TILE, j / radial);
    }
  }
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = i * radial, b = ((i + 1) % n) * radial;
    for (let j = 0; j < radial; j++) { const j2 = (j + 1) % radial; idx.push(a + j, a + j2, b + j, a + j2, b + j2, b + j); }
  }
  if (!closed) for (const [ring, sign] of [[0, -1], [n - 1, 1]]) {      // flat end caps
    const base = pos.length / 3, t = T[ring];
    for (let j = 0; j < radial; j++) { const k = (ring * radial + j) * 3; pos.push(pos[k], pos[k + 1], pos[k + 2]); nor.push(t.x * sign, t.y * sign, t.z * sign); uv.push(0, 0); }
    pos.push(P[ring].x, P[ring].y, P[ring].z); nor.push(t.x * sign, t.y * sign, t.z * sign); uv.push(0, 0);
    for (let j = 0; j < radial; j++) { const j2 = (j + 1) % radial; if (sign > 0) idx.push(base + radial, base + j, base + j2); else idx.push(base + radial, base + j2, base + j); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}
export function tube(mat, points, radius, o) { return new THREE.Mesh(tubeGeo(points, radius, o), mat); }

/** Straight round strut between two points, optionally tapered (r0 at a, r1 at b). Baked. */
export function strut(mat, a, b, r0, r1 = r0, seg = 8) {
  const va = v3(a), vb = v3(b), len = va.distanceTo(vb), geo = new THREE.CylinderGeometry(r1, r0, len, seg), uv = geo.attributes.uv;
  const girth = 2 * Math.PI * Math.max(r0, r1);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getY(i) * len) / UV_TILE, (uv.getX(i) * girth) / UV_TILE);     // grain along the strut
  const m = new THREE.Mesh(geo, mat);
  m.quaternion.setFromUnitVectors(AY, vb.clone().sub(va).normalize());
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  return bake(m);
}
/** Rectangular bar (wx × wz section, lightly bevelled) between two points. Baked. */
export function bar(mat, a, b, wx, wz, r = 0.003) {
  const va = v3(a), vb = v3(b), m = new THREE.Mesh(padGeo(wx, va.distanceTo(vb), wz, { r, k: 1 }), mat);
  m.quaternion.setFromUnitVectors(AY, vb.clone().sub(va).normalize());
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  return bake(m);
}
/** Leg from `foot` (bottom centre, radius r0) to `top` (radius r1), sheared rather than rotated so both ends
 *  are cut flat like a real splayed leg and the foot sits exactly on its y. o.square: four-sided, r = half width. */
export function leg(mat, foot, top, r0, r1 = r0, o = {}) {
  const H = top[1] - foot[1], seg = o.square ? 4 : (o.seg ?? 10), k = o.square ? Math.SQRT2 : 1;
  let geo = new THREE.CylinderGeometry(r1 * k, r0 * k, H, seg, 1, false, o.square ? Math.PI / 4 : 0);
  const sx = (top[0] - foot[0]) / H, sz = (top[2] - foot[2]) / H, girth = 2 * Math.PI * Math.max(r0, r1);
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + H / 2;
    pos.setXYZ(i, pos.getX(i) + foot[0] + sx * y, y + foot[1], pos.getZ(i) + foot[2] + sz * y);
    const nx = nor.getX(i), nz = nor.getZ(i), ny = nor.getY(i) - sx * nx - sz * nz, l = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / l, ny / l, nz / l);
    uv.setXY(i, y / UV_TILE, (uv.getX(i) * girth) / UV_TILE);          // grain runs along the leg
  }
  if (o.square) { geo = geo.toNonIndexed(); geo.computeVertexNormals(); }
  return new THREE.Mesh(geo, mat);
}
/** Surface of revolution about Y from a [[radius, y], ...] profile (bottom to top); sx/sz stretch it to an ellipse. */
export function lathe(mat, profile, seg = 24, sx = 1, sz = 1) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y)), seg), uv = geo.attributes.uv;
  const k = (sx + sz) / 2;                                               // mean radial stretch
  let run = 0, rMax = 0;
  profile.forEach(([r, y], i) => { rMax = Math.max(rMax, r); if (i) run += Math.hypot((r - profile[i - 1][0]) * k, y - profile[i - 1][1]); });
  const girth = 2 * Math.PI * rMax * k;                                  // world-scale UVs, like every other part
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * girth) / UV_TILE, (uv.getY(i) * run) / UV_TILE);
  if (sx !== 1 || sz !== 1) geo.scale(sx, 1, sz);
  return new THREE.Mesh(geo, mat);
}
/** Bolster: cylinder with softly rounded ends lying along `axis` ('x' | 'z'), centred on the origin. */
export function bolster(mat, r, len, axis = 'z', seg = 16) {
  const e = Math.min(r * 0.45, len * 0.25), prof = [[0, -len / 2]];
  for (const a of [0, 30, 60, 90]) prof.push([r - e + e * Math.sin(a * Math.PI / 180), -len / 2 + e - e * Math.cos(a * Math.PI / 180)]);
  for (const a of [90, 60, 30, 0]) prof.push([r - e + e * Math.sin(a * Math.PI / 180), len / 2 - e + e * Math.cos(a * Math.PI / 180)]);
  prof.push([0, len / 2]);
  const m = lathe(mat, prof, seg);
  if (axis === 'z') m.geometry.rotateX(Math.PI / 2); else m.geometry.rotateZ(Math.PI / 2);
  return m;
}
/** Welt / piping: a thin closed tube round a w × d rectangle at height y. */
export function piping(mat, w, d, y, o = {}) {
  const r = o.r ?? 0.005, hx = w / 2, hz = d / 2, c = Math.max(0.004, Math.min(o.corner ?? 0.03, hx * 0.8, hz * 0.8));
  const m = tube(mat, roundPath([[-hx, y, -hz], [hx, y, -hz], [hx, y, hz], [-hx, y, hz]], c, 3, true), r, { radial: 4, closed: true, normal: [0, 1, 0] });
  m.position.set(o.x ?? 0, 0, o.z ?? 0);
  return m;
}
/** Small upholstery button / rivet, flattened along `axis`. */
export function button(mat, r, x, y, z, axis = 'y') {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 4), mat);
  m.scale[axis] = 0.45;
  m.position.set(x, y, z);
  return m;
}
/** Recessed glides / block feet at the corners of a w × d rectangle centred on (cx, cz). */
function glides(mat, w, d, hgt, cx = 0, cz = 0, s = 0.05) {
  const out = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(box(mat, s, hgt, s, cx + sx * (w / 2 - s / 2), 0, cz + sz * (d / 2 - s / 2)));
  return out;
}
const DARK = '#24211f';

/** Fine rattan / cane weave (browser: soft over-under strands; node: flat colour). World-scale UVs expected. */
function caneMat(color) {
  const key = 'cane' + color;
  if (_prints.has(key)) return _prints.get(key);
  let map = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'), base = new THREE.Color(color), S = 16;
    const rgb = k => { const q = base.clone().multiplyScalar(k); return `rgb(${Math.min(255, q.r * 255) | 0},${Math.min(255, q.g * 255) | 0},${Math.min(255, q.b * 255) | 0})`; };
    x.fillStyle = rgb(0.62); x.fillRect(0, 0, 256, 256);
    for (let j = 0; j < 256 / S; j++) for (let i = 0; i < 256 / S; i++) {
      const over = ((i + (j >> 1)) % 2) === 0, px = i * S, py = j * S;      // 2/2 basket weave
      const gr = over ? x.createLinearGradient(px, py, px, py + S) : x.createLinearGradient(px, py, px + S, py);
      gr.addColorStop(0, rgb(0.86)); gr.addColorStop(0.5, rgb(1.12)); gr.addColorStop(1, rgb(0.86));
      x.fillStyle = gr;
      if (over) x.fillRect(px + 0.5, py + 1.5, S - 1, S - 3); else x.fillRect(px + 1.5, py + 0.5, S - 3, S - 1);
    }
    map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(2.5, 2.5);
  }
  const m = M(map ? '#ffffff' : color, { rough: 0.85, map });
  _prints.set(key, m);
  return m;
}

/** Procedural print for a throw pillow (browser only; plain colour in node). Small seeded motifs on a ground. */
const _prints = new Map();
function printMat(ground, inks, seed = 7) {
  const key = ground + inks.join('') + seed;
  if (_prints.has(key)) return _prints.get(key);
  let map = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'); let st = seed >>> 0; const r = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 4294967296);
    x.fillStyle = ground; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 70; i++) {            // paisley-ish teardrops and dots
      const px = r() * 256, py = r() * 256, sz = 6 + r() * 18, a = r() * 6.28;
      x.save(); x.translate(px, py); x.rotate(a); x.fillStyle = inks[Math.floor(r() * inks.length)];
      x.beginPath(); x.ellipse(0, 0, sz, sz * 0.55, 0, 0, 6.28); x.fill();
      x.fillStyle = ground; x.beginPath(); x.ellipse(sz * 0.2, 0, sz * 0.45, sz * 0.22, 0, 0, 6.28); x.fill();
      x.restore();
    }
    map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(2, 2);
  }
  const m = fabric(ground, { rough: 0.9 }).clone();
  if (map) { m.map = map; m.color.set('#ffffff'); }
  _prints.set(key, m);
  return m;
}

/* ================================================================== sofa == */
const SOFA = { fabric: '#cfc8ba', legs: '#6b4a32' };
register({
  type: 'sofa', label: 'Sofa (3-seat)', category: 'Seating', size: { w: 2.2, d: 0.95, h: 0.82 }, mount: 'floor', colors: SOFA,
  build({ w, d, h }, opts) {
    if (opts.style === 'soderhamn') return soderhamn({ w, d, h }, { ...opts, chaise: 'none' });   // IKEA SÖDERHAMN, straight: three seat sections, no chaise
    const g = new THREE.Group();
    const fab = fabric(opts.fabric), welt = fabric(tint(opts.fabric, -0.16)), legM = wood(opts.legs);
    const legH = clamp(h * 0.17, 0.04, 0.15), armW = clamp(w * 0.065, 0.06, 0.15);
    const seatTop = clamp(h * 0.54, legH + 0.1, 0.46), cushT = clamp(h * 0.19, 0.05, 0.16);
    const deckH = Math.max(0.03, seatTop - cushT - legH), backT = clamp(d * 0.15, 0.06, 0.15);
    const armTop = clamp(h * 0.76, seatTop + 0.04, seatTop + 0.2), innerW = w - 2 * armW;
    const n = clamp(Math.round(innerW / 0.66), 1, 6);

    for (const sx of [-1, 1]) g.add(soft(fab, armW, armTop - legH, d, Math.min(armW * 0.38, 0.045), sx * (w / 2 - armW / 2), legH, 0));
    g.add(soft(fab, innerW + 0.02, deckH, d - 0.02, 0.015, 0, legH, -0.005, 1));
    g.add(soft(fab, innerW + 0.02, armTop - legH, backT, Math.min(backT * 0.35, 0.04), 0, legH, -d / 2 + backT / 2));

    const z0 = -d / 2 + backT, z1 = d / 2 - 0.004, seatD = z1 - z0, zc = (z0 + z1) / 2;
    const cr = Math.min(cushT * 0.3, 0.04), crown = Math.min(0.016, cushT * 0.15);
    const bt = clamp(d * 0.17, 0.06, 0.17), tilt = 0.2, rise = h - seatTop + 0.012;
    const bh = Math.max(0.06, (rise - bt * Math.sin(tilt)) / Math.cos(tilt));
    for (const [x, cw] of spans(-innerW / 2, innerW / 2, n, 0.006)) {
      g.add(pad(fab, cw, cushT, seatD, { r: cr, k: 2, mx: 2, mz: 2, crown }, x, seatTop - cushT, zc));
      g.add(piping(welt, cw - cr * 0.55, seatD - cr * 0.55, seatTop - crown - cr * 0.28, { x, z: zc, corner: cr }));
      const bc = upright(new THREE.Mesh(padGeo(cw - 0.004, bt, bh, { r: Math.min(bt * 0.3, 0.045), k: 2, mx: 2, mz: 2, both: true, crown: bt * 0.1 }), fab), tilt);
      g.add(place(bc, { x, maxY: h, minZ: -d / 2 + backT * 0.45 }));
    }

    const lr = clamp(w * 0.01, 0.013, 0.022), inset = clamp(w * 0.03, 0.04, 0.09), splay = Math.min(0.03, legH * 0.25);
    for (const sx of (w > 2.5 ? [-1, 0, 1] : [-1, 1])) for (const sz of [-1, 1]) {
      g.add(leg(legM, [sx * (w / 2 - inset), 0, sz * (d / 2 - inset)], [sx * (w / 2 - inset - splay), legH + 0.01, sz * (d / 2 - inset - splay)], lr * 0.6, lr));
    }
    return g;
  },
});

/* ================================================================== sectional == */
const SECTIONAL = { fabric: '#f2efe8' };
register({
  type: 'sectional', label: 'Sectional sofa (chaise)', category: 'Seating', size: { w: 2.8, d: 1.65, h: 0.84 }, mount: 'floor', colors: SECTIONAL,
  build({ w, d, h }, opts) {
    if (opts.style === 'soderhamn') return soderhamn({ w, d, h }, opts);
    const g = new THREE.Group(), s = opts.chaise === 'left' ? -1 : 1;
    const fab = fabric(opts.fabric), dark = M(DARK, { rough: 0.7 });
    const footH = clamp(h * 0.05, 0.015, 0.045);
    const sofaD = Math.min(d, clamp(d * 0.6, 0.55, 1.05));
    const armW = clamp(w * 0.055, 0.06, 0.17), innerW = w - 2 * armW;
    const seatTop = clamp(h * 0.52, 0.16, 0.46), cushT = clamp(h * 0.2, 0.06, 0.17);
    const deckH = Math.max(0.03, seatTop - cushT - footH), backT = clamp(sofaD * 0.15, 0.06, 0.16);
    const armTop = clamp(h * 0.74, seatTop + 0.04, seatTop + 0.2), backTop = clamp(h * 0.8, armTop, armTop + 0.06);
    const chaiseW = Math.min(clamp(innerW * 0.36, 0.5, 1.0), innerW * 0.6), runW = innerW - chaiseW - 0.006;
    const n = clamp(Math.round(runW / 0.78), 1, 6);
    const zSofa = -d / 2 + sofaD / 2, xCh = s * (innerW / 2 - chaiseW / 2);      // chaise sits at the +s end, inside the arm

    for (const sx of [-1, 1]) g.add(soft(fab, armW, armTop - footH, sofaD, Math.min(armW * 0.4, 0.06), sx * (w / 2 - armW / 2), footH, zSofa));
    g.add(soft(fab, innerW + 0.02, deckH, sofaD - 0.02, 0.018, 0, footH, zSofa - 0.004, 1));
    g.add(soft(fab, innerW + 0.02, backTop - footH, backT, Math.min(backT * 0.38, 0.045), 0, footH, -d / 2 + backT / 2));
    g.add(...glides(dark, w - 0.1, sofaD - 0.1, footH, 0, zSofa));
    if (d - sofaD > 0.05) {
      const len = d - sofaD + 0.06;
      g.add(soft(fab, chaiseW - 0.004, deckH, len, 0.018, xCh, footH, d / 2 - 0.012 - len / 2, 1));
      for (const sx of [-1, 1]) g.add(box(dark, 0.05, footH, 0.05, xCh + sx * (chaiseW / 2 - 0.08), 0, d / 2 - 0.09));
    }

    const cr = Math.min(cushT * 0.3, 0.045), crown = Math.min(0.018, cushT * 0.15), z0 = -d / 2 + backT;
    const pt = clamp(sofaD * 0.2, 0.08, 0.2), tilt = 0.21, rise = h - seatTop + 0.02;
    const ph = Math.max(0.08, (rise - pt * Math.sin(tilt)) / Math.cos(tilt));
    // run seats from the open end towards the chaise (mirrored for a left chaise), then the long chaise cushion
    const cushions = spans(-innerW / 2, innerW / 2 - chaiseW - 0.006, n, 0.006).map(([x, cw]) => [s * x, cw, -d / 2 + sofaD]).concat([[xCh, chaiseW, d / 2]]);
    let pillowFront = z0;
    for (const [x, cw, zf] of cushions) {
      const cd = zf - z0;
      g.add(pad(fab, cw, cushT, cd, { r: cr, k: 2, mx: 2, mz: cd > 1.2 ? 4 : 2, crown }, x, seatTop - cushT, z0 + cd / 2));
      const bp = pillow(fab, cw - 0.03, ph, pt, { tilt });                       // loose back pillow, slip-cover style
      g.add(place(bp, { x, maxY: h, minZ: -d / 2 + backT * 0.3 }));
      pillowFront = bounds(bp).max.z;
    }
    // two scatter cushions in quieter tones of the same cloth
    const ts = clamp(h * 0.52, 0.2, 0.46), tt = clamp(ts * 0.3, 0.06, 0.14);
    const t1 = pillow(fabric(tint(opts.fabric, -0.12)), ts, ts, tt, { tilt: 0.42, yaw: s * 0.22 });
    g.add(place(t1, { x: -s * (innerW / 2 - ts * 0.62), minY: seatTop - 0.012, minZ: pillowFront - tt * 1.25 }));
    const t2 = pillow(fabric(tint(opts.fabric, -0.26)), ts * 0.86, ts * 0.86, tt, { tilt: 0.5, yaw: -s * 0.3 });
    g.add(place(t2, { x: xCh - s * chaiseW * 0.08, minY: seatTop - 0.012, minZ: pillowFront - tt * 1.2 }));
    return g;
  },
});

/* ================================================================== modular boucle sofa == */
const MODULAR = { fabric: '#e4ddd0' };
register({
  type: 'modular-sofa', label: 'Modular sofa (boucle, L-shape)', category: 'Seating', size: { w: 2.9, d: 1.95, h: 0.66 }, mount: 'floor', colors: MODULAR,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), s = opts.chaise === 'left' ? -1 : 1;
    const boucle = fabric(opts.fabric, { rough: 1 }), dark = M(DARK, { rough: 0.8 });
    const modD = Math.min(d, clamp(d * 0.5, 0.7, 1.05));
    const nMain = clamp(Math.round(w / 0.98), 1, 6);
    const retLen = d - modD, nRet = retLen > 0.25 ? clamp(Math.round(retLen / 0.98), 1, 4) : 0;
    const retW = Math.min(modD, w * 0.5);
    const plinth = clamp(h * 0.025, 0.008, 0.018), seatH = clamp(h * 0.6, 0.15, 0.42), sink = Math.min(0.03, seatH * 0.1);
    const backT = Math.min(clamp(modD * 0.29, 0.12, 0.3), retW * 0.5), backH = h - seatH + sink;
    const R = clamp(seatH * 0.27, 0.025, 0.1), Rb = Math.min(backT, backH) * 0.42, gap = 0.008;
    const blocks = nMain * 2 + nRet * 2 + 2, seg = blocks <= 11 ? 3 : 2;       // stay inside the triangle budget

    const zMain = -d / 2 + modD / 2;
    const main = spans(-w / 2, w / 2, nMain, gap);
    for (const [x, mw] of main) {
      g.add(soft(boucle, mw, seatH - plinth, modD, R, x, plinth, zMain, seg));
      g.add(box(dark, mw - 0.08, plinth, modD - 0.08, x, 0, zMain));
      g.add(soft(boucle, mw, backH, backT, Rb, x, seatH - sink, -d / 2 + backT / 2, seg));                 // rear back bolster
    }
    const xRet = s * (w / 2 - retW / 2), xSide = s * (w / 2 - backT / 2);
    const ret = nRet ? spans(-d / 2 + modD + gap, d / 2, nRet, gap) : [];
    for (const [z, len] of ret) {
      g.add(soft(boucle, retW, seatH - plinth, len, R, xRet, plinth, z, seg));
      g.add(box(dark, retW - 0.08, plinth, len - 0.08, xRet, 0, z));
      g.add(soft(boucle, backT, backH, len, Rb, xSide, seatH - sink, z, seg));                              // side back along the return
    }
    // corner: the back turns along the return side; the open end gets a low arm bolster
    const sideLen = modD - backT - gap;
    if (sideLen > 0.1) {
      if (nRet) g.add(soft(boucle, backT, backH, sideLen, Rb, xSide, seatH - sink, -d / 2 + backT + gap + sideLen / 2, seg));
      g.add(soft(boucle, backT, backH * 0.86, sideLen, Rb, -xSide, seatH - sink, -d / 2 + backT + gap + sideLen / 2, seg));
    }
    // styling: two lumbar cushions and a ball cushion, all below the back line
    const lh = Math.min(backH - sink - 0.02, 0.3), lw = clamp(lh * 1.7, 0.2, 0.52), lt = clamp(lh * 0.4, 0.05, 0.12);
    if (lh > 0.08) {
      const zP = -d / 2 + backT - 0.01, innerSpan = w - 2 * backT;
      const p1 = pillow(fabric('#6f5f52'), lw, lh, lt, { tilt: 0.3, yaw: s * 0.12 });
      g.add(place(p1, { x: -s * innerSpan * 0.2, minY: seatH - 0.008, minZ: zP }));
      const p2 = pillow(fabric('#2f2c2b'), lw * 0.9, lh, lt, { tilt: 0.34, yaw: -s * 0.2 });
      g.add(place(p2, { x: s * innerSpan * 0.16, minY: seatH - 0.008, minZ: zP }));
      const br = Math.min(lh * 0.42, 0.12);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(br, 14, 10), boucle);
      ball.position.set(xSide - s * (backT / 2 + br * 0.9), seatH + br - 0.012, nRet ? ret[ret.length - 1][0] - ret[ret.length - 1][1] * 0.1 : zMain + modD * 0.1);
      g.add(ball);
    }
    return g;
  },
});

/* ================================================================== accent armchair == */
const ARMCHAIR = { fabric: '#8d9197', legs: '#5b4130' };
register({
  type: 'armchair', label: 'Accent armchair', category: 'Seating', size: { w: 0.76, d: 0.8, h: 0.8 }, mount: 'floor', colors: ARMCHAIR,
  build({ w, d, h }, opts) {
    if (opts.style === 'shell') return shellArmchair({ w, d, h }, opts);
    const g = new THREE.Group(), metalLegs = opts.style === 'metal';
    const fab = fabric(opts.fabric, { rough: 0.9 }), welt = fabric(tint(opts.fabric, -0.18));
    const legM = metalLegs ? metal(chosen(opts, ARMCHAIR, 'legs') || 'brass') : wood(opts.legs), tip = metal('brass');
    const legH = clamp(h * 0.27, 0.05, 0.24), seatTop = clamp(h * 0.53, legH + 0.08, 0.45), cushT = clamp(h * 0.14, 0.04, 0.12);
    const shellH = Math.max(0.03, seatTop - cushT - legH);
    const armT = clamp(w * 0.11, 0.04, 0.09), backT = clamp(d * 0.13, 0.05, 0.1);
    const armRear = clamp(h * 0.84, seatTop + 0.06, h - 0.02), armFront = clamp(seatTop + (h - seatTop) * 0.4, seatTop + 0.03, armRear);

    // arms slope down from the back towards the front
    const armD = d - 0.035, armH = armRear - legH, drop = (armRear - armFront) / armH;
    for (const sx of [-1, 1]) {
      g.add(pad(fab, armT, armH, armD, { r: armT * 0.42, k: 2, mz: 3, shape: (p, u, v, t) => { p.y -= armH * drop * Math.pow((v + 1) / 2, 1.3) * (t + 1) / 2; } },
        sx * (w / 2 - armT / 2), legH, -d / 2 + armD / 2));
    }
    const innerW = w - 2 * armT;
    g.add(soft(fab, innerW + 0.02, shellH, d - 0.06, 0.02, 0, legH, -0.01, 1));
    const z0 = -d / 2 + backT * 0.7, seatD = d / 2 - z0, cr = Math.min(cushT * 0.32, 0.04), crown = Math.min(0.02, cushT * 0.2);
    g.add(pad(fab, innerW - 0.006, cushT, seatD, { r: cr, k: 2, mx: 2, mz: 2, crown }, 0, seatTop - cushT, z0 + seatD / 2));
    g.add(piping(welt, innerW - 0.006 - cr * 0.55, seatD - cr * 0.55, seatTop - crown - cr * 0.28, { z: z0 + seatD / 2, corner: cr }));

    // curved back wrapping between the arms
    const tilt = 0.17, bendAmt = Math.min(0.05, d * 0.07), rise = h - seatTop + 0.03;
    const bh = Math.max(0.08, (rise - backT * Math.sin(tilt)) / Math.cos(tilt));
    const back = pad(fab, innerW + 0.02, bh, backT + bendAmt, { r: backT * 0.45, k: 2, mx: 4, my: 2, bend: bendAmt });
    g.add(place(turned(back, -tilt), { x: 0, maxY: h, minZ: -d / 2 + 0.003 }));

    const lr = metalLegs ? clamp(w * 0.012, 0.006, 0.01) : clamp(w * 0.024, 0.011, 0.02);
    const inset = clamp(w * 0.12, 0.04, 0.11), splay = Math.max(0, Math.min(legH * 0.2, inset - lr * 1.7 - 0.004, 0.05));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const top = [sx * (w / 2 - inset), legH + 0.008, sz * (d / 2 - inset)], foot = [sx * (w / 2 - inset + splay), 0, sz * (d / 2 - inset + splay)];
      if (metalLegs) {
        g.add(leg(legM, foot, top, lr, lr, { seg: 8 }));
        g.add(cyl(legM, lr * 1.7, Math.min(0.006, legH * 0.1), foot[0], 0, foot[2], lr * 1.7, 10));
      } else {
        const mid = foot.map((v, i) => lerp(v, top[i], 0.16));
        g.add(leg(tip, foot, mid, lr * 0.52, lr * 0.6));                         // brass ferrule
        g.add(leg(legM, mid, top, lr * 0.6, lr));
      }
    }
    return g;
  },
});

/* ================================================================== strap rocker == */
const ROCKER = { frame: '#1c1b1a', cushion: '#f3f0e9' };
register({
  type: 'rocker', label: 'Strap rocking chair', category: 'Seating', size: { w: 0.76, d: 0.92, h: 0.74 }, mount: 'floor', colors: ROCKER,
  build({ w, d, h }, opts) {
    const g = new THREE.Group();
    const frameM = wood(opts.frame, { rough: 0.45 }), strapM = leather(tint(opts.frame, 0.05), { rough: 0.65 }), cushM = fabric(opts.cushion, { rough: 1 });
    const tr = clamp(w * 0.028, 0.01, 0.022), xs = w / 2 - tr;
    // side frame: one closed loop — rocker runner, front post, sloping arm rail, raked rear post — as [z, y] fractions
    const ctrl = [[-0.43, 0.13], [-0.3, 0.045], [-0.1, 0], [0.12, 0], [0.34, 0.045], [0.5, 0.13], [0.4, 0.7], [-0.5, 1]];
    const P = ctrl.map(([z, y]) => new THREE.Vector3(0, y * h, z * d));
    const unit = Math.min(d, h * 1.2);
    const loop = roundPath(P, [0.07, 0.1, 0.1, 0.1, 0.1, 0.06, 0.08, 0.06].map(v => v * unit), 4, true);
    const map = fitMap(loop, { y: [tr, h - tr], z: [-d / 2 + tr, d / 2 - tr] });
    loop.forEach(map); P.forEach(map);
    for (const sx of [-1, 1]) g.add(tube(frameM, loop.map(p => new THREE.Vector3(sx * xs, p.y, p.z)), tr, { radial: 8, closed: true, normal: [1, 0, 0] }));

    const R0 = P[0], F0 = P[5], F1 = P[6], R1 = P[7];
    const zFront = y => lerp(F0.z, F1.z, clamp((y - F0.y) / (F1.y - F0.y), 0, 1));
    const zRear = y => lerp(R0.z, R1.z, clamp((y - R0.y) / (R1.y - R0.y), 0, 1));
    const railY = z => lerp(F1.y, R1.y, clamp((z - F1.z) / (R1.z - F1.z), 0, 1));
    const railZ = y => lerp(F1.z, R1.z, clamp((y - F1.y) / (R1.y - F1.y), 0, 1));
    const seatY = clamp(h * 0.36, F0.y + tr, h * 0.5), rr = tr * 0.72;
    const top = loop.reduce((a, p) => (p.y > a.y ? p : a), loop[0]);

    for (const sx of [-1, 1]) g.add(strut(frameM, [sx * xs, seatY, zRear(seatY)], [sx * xs, seatY, zFront(seatY)], rr));
    g.add(strut(frameM, [-xs, seatY, zFront(seatY)], [xs, seatY, zFront(seatY)], rr));
    g.add(strut(frameM, [-xs, seatY, zRear(seatY)], [xs, seatY, zRear(seatY)], rr));
    g.add(strut(frameM, [-xs, top.y, top.z], [xs, top.y, top.z], tr * 0.9));
    g.add(strut(frameM, [-xs, P[1].y, P[1].z], [xs, P[1].y, P[1].z], rr));

    // woven leather straps: sides (between seat rail and arm rail) and back (between the rear posts)
    const sw = clamp(h * 0.062, 0.02, 0.048), pitch = sw * 1.45, st = 0.003, MAXS = 12;
    const rows = [], yLo = seatY + sw * 0.95, yHi = R1.y - tr - sw * 0.6;
    for (let y = yLo; y < yHi; y += Math.max(pitch, (yHi - yLo) / MAXS)) rows.push(y);
    for (const sx of [-1, 1]) {
      for (const y of rows) {
        const a = zRear(y) + tr * 0.3, b = (y < F1.y - sw * 0.4 ? zFront(y) : railZ(y + sw * 0.5)) - tr * 0.3;
        if (b - a > sw) g.add(box(strapM, st, sw, b - a, sx * (xs - 0.002), y - sw / 2, (a + b) / 2));
      }
      const za = zRear(seatY) + sw * 0.9, zb = zFront(seatY) - sw * 0.9, nV = clamp(Math.round((zb - za) / pitch) + 1, 2, MAXS);
      for (let i = 0; i < nV; i++) {
        const z = lerp(za, zb, i / (nV - 1)), yTop = Math.min(railY(z), lerp(R0.y, R1.y, 1)) - tr * 0.2;
        if (yTop - seatY > sw) g.add(box(strapM, st, yTop - seatY, sw, sx * (xs + 0.002), seatY, z));
      }
    }
    for (const y of rows) g.add(box(strapM, 2 * xs, sw, st, 0, y - sw / 2, zRear(y) + 0.002));
    const nB = clamp(Math.round((2 * xs - 2 * sw) / pitch) + 1, 2, MAXS), yB = R1.y - tr * 1.2;
    for (let i = 0; i < nB; i++) {
      const x = lerp(-xs + sw, xs - sw, i / (nB - 1));
      g.add(bar(strapM, [x, seatY, zRear(seatY) - 0.002], [x, yB, zRear(yB) - 0.002], sw, st, 0.001));
    }

    // deep boucle seat and back cushions
    const cw = 2 * (xs - tr) - 0.012, cushT = clamp(h * 0.26, 0.06, 0.2);
    const sz0 = zRear(seatY) + tr, sz1 = Math.min(d / 2 - tr * 0.4, zFront(seatY) + tr * 2.2), seatBase = seatY + rr * 0.6;
    g.add(pad(cushM, cw, cushT, sz1 - sz0, { r: cushT * 0.42, k: 2, mx: 2, mz: 2, crown: Math.min(0.02, cushT * 0.15) }, 0, seatBase, (sz0 + sz1) / 2));
    const bt = clamp(d * 0.17, 0.06, 0.16), tilt = 0.24, yTopB = h - Math.max(0.004, tr * 0.3), rise = yTopB - (seatBase + cushT - 0.03);
    const bh = Math.max(0.08, (rise - bt * Math.sin(tilt)) / Math.cos(tilt));
    const bc = upright(new THREE.Mesh(padGeo(cw - 0.01, bt, bh, { r: bt * 0.42, k: 2, mx: 2, mz: 2, both: true, crown: bt * 0.08 }), cushM), tilt);
    g.add(place(bc, { x: 0, maxY: yTopB, minZ: R1.z + tr * 0.6 }));
    return g;
  },
});

/* ================================================================== bench == */
const BENCH = { fabric: '#f2efe8', base: '#7b5335' };
register({
  type: 'bench', label: 'Upholstered bench', category: 'Seating', size: { w: 1.5, d: 0.45, h: 0.46 }, mount: 'floor', colors: BENCH,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), style = ['curved', 'legs'].includes(opts.style) ? opts.style : 'plinth';
    const fab = fabric(opts.fabric, { rough: 1 }), welt = fabric(tint(opts.fabric, -0.14)), woodM = wood(opts.base);

    if (style === 'curved') {
      // crescent bench with slab ends and bolster arms (staging, foot of the bed)
      const endT = clamp(w * 0.05, 0.04, 0.1), br = clamp(h * 0.17, 0.025, 0.1), seatTop = h - 2 * br + 0.012, footH = clamp(h * 0.03, 0.006, 0.015);
      const cushT = clamp(seatTop * 0.3, 0.04, 0.13), baseT = clamp(seatTop * 0.27, 0.035, 0.12);
      const bend = -Math.min(d * 0.24, w * 0.09), slabD = d - Math.abs(bend), span = w - 2 * endT + 0.02;
      // the two bowed slabs are d deep overall: ends at the back, centre at the front
      g.add(pad(fab, span, baseT, d, { r: baseT * 0.4, k: 2, mx: 8, bend }, 0, seatTop - cushT - baseT + 0.004, 0));
      g.add(pad(fab, span, cushT, d, { r: cushT * 0.45, k: 2, mx: 8, bend, crown: Math.min(0.01, cushT * 0.1) }, 0, seatTop - cushT, 0));
      const endH = h - br * 0.7 - footH, zEnd = -d / 2 + slabD / 2;
      for (const sx of [-1, 1]) {
        g.add(soft(fab, endT, endH, slabD, Math.min(endT * 0.42, 0.035), sx * (w / 2 - endT / 2), footH, zEnd));
        for (const sz of [-1, 1]) g.add(box(woodM, endT * 0.6, footH, endT * 0.6, sx * (w / 2 - endT / 2), 0, zEnd + sz * (slabD / 2 - endT * 0.6)));
        const b = bolster(fab, br, slabD * 0.96, 'z');
        b.position.set(sx * (w / 2 - endT - br * 0.92), h - br, zEnd);
        g.add(b);
      }
      return g;
    }

    if (style === 'plinth') {
      // owners': thick rounded boucle slab on a thin walnut tray, two slatted pedestal blocks set in from the ends
      const cushT = clamp(h * 0.27, 0.04, 0.14), cr = cushT * 0.46, crown = Math.min(0.012, cushT * 0.1);
      g.add(pad(fab, w, cushT, d, { r: cr, k: 2, mx: 6, mz: 2, crown, pinch: 0.006 }, 0, h - cushT, 0));
      const slabT = clamp(h * 0.085, 0.015, 0.04), yTray = h - cushT - slabT + 0.003, plinthH = yTray + 0.002;
      g.add(soft(woodM, w - 0.012, slabT, d - 0.012, 0.005, 0, yTray, 0, 1));
      const bw = clamp(w * 0.23, 0.1, 0.4), bd = Math.min(d - 0.06, Math.max(d * 0.82, d - 0.1)), inset = clamp(w * 0.135, 0.03, 0.24);
      const centres = w > 2.2 ? [-1, 0, 1] : [-1, 1], reeds = Math.max(4, Math.round(bw / 0.03));
      for (const c of centres) {
        const xc = c * (w / 2 - inset - bw / 2);
        for (const [x, rw] of spans(xc - bw / 2, xc + bw / 2, reeds, 0.004)) g.add(soft(woodM, rw, plinthH, bd, Math.min(rw * 0.4, 0.01), x, 0, 0, 1));
        g.add(box(M('#1a120c', { rough: 0.95 }), bw - 0.01, plinthH - 0.01, bd - 0.012, xc, 0.004, 0));      // dark core between the slats
      }
      return g;
    }

    const cushT = clamp(h * 0.26, 0.04, 0.13), cr = cushT * 0.38, crown = Math.min(0.012, cushT * 0.12);
    g.add(pad(fab, w, cushT, d, { r: cr, k: 2, mx: 4, mz: 2, crown }, 0, h - cushT, 0));
    g.add(piping(welt, w - cr * 0.55, d - cr * 0.55, h - crown - cr * 0.28, { corner: cr }));
    g.add(piping(welt, w - cr * 0.55, d - cr * 0.55, h - cushT + cr * 0.28, { corner: cr }));

    if (style === 'legs') {
      const apron = clamp(h * 0.1, 0.025, 0.05), legH = h - cushT - apron + 0.004, lr = clamp(d * 0.045, 0.012, 0.021);
      g.add(soft(woodM, w - 0.05, apron, d - 0.05, 0.006, 0, h - cushT - apron + 0.002, 0, 1));
      const inset = clamp(w * 0.05, 0.035, 0.09), splay = Math.min(0.03, legH * 0.1), ins = Math.min(inset, d * 0.2);
      const xsL = w > 2.1 ? [-1, 0, 1] : [-1, 1];
      for (const sx of xsL) for (const sz of [-1, 1]) {
        g.add(leg(woodM, [sx * (w / 2 - inset), 0, sz * (d / 2 - ins)], [sx * (w / 2 - inset - splay), legH, sz * (d / 2 - ins - splay * 0.6)], lr * 0.6, lr));
      }
      const sy = legH * 0.32, sxp = w / 2 - inset - splay * 0.3;
      for (const sx of xsL) g.add(strut(woodM, [sx * sxp, sy, -(d / 2 - ins - 0.004)], [sx * sxp, sy, d / 2 - ins - 0.004], lr * 0.55));
      g.add(strut(woodM, [-sxp, sy, 0], [sxp, sy, 0], lr * 0.55));
      return g;
    }

    return g;
  },
});

/* ================================================================== tufted ottoman == */
const OTTOMAN = { fabric: '#8f7f6b', frame: '#1b1b1d' };
register({
  type: 'ottoman', label: 'Ottoman (metal legs)', category: 'Seating', size: { w: 0.75, d: 0.75, h: 0.4 }, mount: 'floor', colors: OTTOMAN,
  build({ w, d, h }, opts) {
    const g = new THREE.Group();
    const fab = fabric(opts.fabric, { rough: 1 }), welt = fabric(tint(opts.fabric, -0.18)), met = metal(chosen(opts, OTTOMAN, 'frame') || 'black');
    const cushT = clamp(h * 0.32, 0.04, 0.14), cr = cushT * 0.42, crown = Math.min(0.022, cushT * 0.2);
    const nx = Math.max(1, Math.round(w / 0.8)), nz = Math.max(1, Math.round(d / 0.8)), tuftD = Math.min(0.022, cushT * 0.2);
    const pts = [];
    for (const [x] of spans(-w / 2, w / 2, nx)) for (const [z] of spans(-d / 2, d / 2, nz)) pts.push([x, z]);
    g.add(pad(fab, w, cushT, d, { r: cr, k: 2, mx: 6, mz: 6, crown, tufts: { pts, depth: tuftD, radius: Math.min(w, d) * 0.11 } }, 0, h - cushT, 0));
    for (const [x, z] of pts) g.add(button(welt, clamp(Math.min(w, d) * 0.018, 0.006, 0.014), x, h - tuftD * 0.9, z));
    g.add(piping(welt, w - cr * 0.55, d - cr * 0.55, h - crown - cr * 0.28, { corner: cr }));

    // slim steel tray, hairline legs and cross braces
    const lr = clamp(Math.min(w, d) * 0.012, 0.005, 0.009), rimH = clamp(h * 0.06, 0.012, 0.024), rimIn = clamp(w * 0.03, 0.012, 0.025);
    const yRim = h - cushT - rimH * 0.55, fw = w - 2 * rimIn, fd = d - 2 * rimIn, ft = 0.006;
    for (const sz of [-1, 1]) g.add(box(met, fw, rimH, ft, 0, yRim, sz * (fd / 2 - ft / 2)));
    for (const sx of [-1, 1]) g.add(box(met, ft, rimH, fd, sx * (fw / 2 - ft / 2), yRim, 0));
    const splay = Math.min(rimIn * 0.55, 0.012), tx = fw / 2 - lr, tz = fd / 2 - lr;
    const at = (sx, sz, y) => { const t = y / yRim; return [sx * (tx + splay * (1 - t)), y, sz * (tz + splay * (1 - t))]; };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      g.add(leg(met, at(sx, sz, 0), [sx * tx, yRim + rimH * 0.5, sz * tz], lr, lr, { seg: 8 }));
      g.add(cyl(met, lr * 1.6, Math.min(0.005, h * 0.02), sx * (tx + splay), 0, sz * (tz + splay), lr * 1.6, 10));
    }
    const yHi = yRim * 0.86, yLo = yRim * 0.2;
    for (const sx of [-1, 1]) {
      g.add(strut(met, at(sx, -1, yHi), at(sx, 1, yLo), lr * 0.55, lr * 0.55, 6));
      g.add(strut(met, at(sx, 1, yHi), at(sx, -1, yLo), lr * 0.55, lr * 0.55, 6));
    }
    return g;
  },
});

/* ================================================================== Moroccan leather pouf == */
const POUF = { leather: '#9a6238', stitch: '#efe6d8' };
register({
  type: 'pouf', label: 'Leather pouf', category: 'Seating', size: { w: 0.55, d: 0.55, h: 0.32 }, mount: 'floor', colors: POUF,
  build({ w, d, h }, opts) {
    // Moroccan pouf: gored side panels with arched tops, a star of petals on the domed top, contrast stitching
    const g = new THREE.Group();
    const hide = leather(opts.leather, { rough: 0.6 }), deep = leather(tint(opts.leather, -0.22), { rough: 0.6 }), stitch = M(opts.stitch, { rough: 0.9 });
    const panels = clamp(Math.round(opts.panels || 12), 6, 16), nu = panels * 4, nv = 16, medT = Math.min(0.004, h * 0.02), hb = h - medT * 0.75, e = 2 / 3.4;
    // squashed drum: superellipse profile, each panel bulging a little between its seams
    const surf = (theta, phi, pinchAmt = 0.045) => {
      const sn = Math.sin(phi), cs = Math.cos(phi), r = Math.pow(Math.abs(sn), e);
      const seam = Math.pow(0.5 - 0.5 * Math.cos(panels * theta), 2.2);
      const k = r * (1 - pinchAmt * sn * sn * seam);
      return [k * Math.cos(theta) * w / 2, (0.5 - 0.5 * Math.sign(cs) * Math.pow(Math.abs(cs), e)) * hb, k * Math.sin(theta) * d / 2];
    };
    const pos = [], uv = [], idx = [], girth = Math.PI * (w + d) / 2;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      pos.push(...surf((i / nu) * Math.PI * 2, (j / nv) * Math.PI));
      uv.push((i / nu) * girth / UV_TILE, (j / nv) * (h + (w + d) / 2) / UV_TILE);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, dd = c + 1;
      idx.push(a, c, b, b, c, dd);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    g.add(new THREE.Mesh(smoothNormals(geo), hide));

    // stitching: seams up the wall, an arch over each panel, petals of the top star running in to the medallion
    const sr = clamp(Math.min(w, d) * 0.005, 0.0016, 0.003), phiAt = rr => Math.asin(Math.pow(rr, 1 / e));
    const phiLo = phiAt(0.86), phiS = Math.PI - phiAt(0.975), phiA = Math.PI - phiAt(0.66), phiM = Math.PI - phiAt(0.2);
    const lift = (p, k = 1) => [p[0] * (1 + 0.004 * k), p[1] + sr * 0.3, p[2] * (1 + 0.004 * k)];
    for (let s = 0; s < panels; s++) {
      const t0 = (s / panels) * Math.PI * 2, t1 = ((s + 1) / panels) * Math.PI * 2, tm = (t0 + t1) / 2;
      const seam = []; for (let i = 0; i <= 8; i++) seam.push(lift(surf(t0, lerp(phiLo, phiS, i / 8), 0.03)));
      g.add(tube(stitch, seam, sr, { radial: 3 }));
      const arch = []; for (let i = 0; i <= 8; i++) { const f = i / 8, a = Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2)); arch.push(lift(surf(lerp(t0, t1, f), lerp(phiS, phiA, a), 0.03))); }
      g.add(tube(stitch, arch, sr, { radial: 3 }));
      const ray = []; for (let i = 0; i <= 5; i++) ray.push(lift(surf(t0, lerp(phiS, phiM, i / 5), 0.02)));
      g.add(tube(stitch, ray, sr, { radial: 3 }));
    }
    const ring = []; for (let i = 0; i < 36; i++) { const p = surf((i / 36) * Math.PI * 2, phiLo, 0.03); ring.push([p[0], p[1] - sr * 0.5, p[2]]); }
    g.add(tube(stitch, ring, sr, { radial: 3, closed: true, normal: [0, 1, 0] }));
    const med = cyl(deep, 1, medT, 0, h - medT, 0, 1, 20);
    med.scale.set(0.2 * w / 2, 1, 0.2 * d / 2);
    g.add(med);
    return g;
  },
});

/* ================================================================== dining chair == */
const DINING = { fabric: '#22335e', frame: '#b8923f' };
register({
  type: 'dining-chair', label: 'Dining chair', category: 'Seating', size: { w: 0.54, d: 0.58, h: 0.82 }, mount: 'floor', colors: DINING,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), style = opts.style || 'velvet-brass';
    const seatTop = clamp(h * 0.57, 0.15, 0.48);
    const fabC = chosen(opts, DINING, 'fabric'), frameC = chosen(opts, DINING, 'frame');
    if (style === 'velvet-loop') return loopChair({ w, d, h }, opts);

    if (style === 'strap') {
      // chunky pale-oak frame, basket-woven leather seat, wide leather back band (staging)
      const woodM = frameC ? wood(frameC) : wood('lightoak'), strapM = leather(fabC || '#1d1c1b', { rough: 0.7 }), rivet = metal('brass');
      const st = 0.004, post = clamp(w * 0.075, 0.022, 0.045), xp = w / 2 - st - post / 2, br = Math.min(0.005, post * 0.12);
      const railH = clamp(h * 0.055, 0.025, 0.05), railT = post * 0.62, yRail = seatTop - 0.004 - railH;
      for (const sx of [-1, 1]) {
        g.add(soft(woodM, post, seatTop + post * 0.5, post, br, sx * xp, 0, d / 2 - post / 2, 1));
        g.add(soft(woodM, post, h, post, br, sx * xp, 0, -d / 2 + post / 2, 1));
        g.add(soft(woodM, railT, railH, d - 2 * post + 0.01, 0.003, sx * xp, yRail, 0, 1));
        g.add(soft(woodM, railT * 0.75, railH * 0.7, d - 2 * post + 0.01, 0.003, sx * xp, clamp(h * 0.16, 0.05, 0.14), 0, 1));
      }
      for (const sz of [-1, 1]) g.add(soft(woodM, 2 * xp - post + 0.01, railH, railT, 0.003, 0, yRail, sz * (d / 2 - post / 2), 1));
      g.add(soft(woodM, 2 * xp - post + 0.01, railH * 0.7, railT * 0.75, 0.003, 0, clamp(h * 0.27, 0.07, 0.22), d / 2 - post / 2, 1));
      g.add(soft(woodM, 2 * xp - post + 0.01, railH * 0.7, railT * 0.75, 0.003, 0, clamp(h * 0.22, 0.06, 0.18), -d / 2 + post / 2, 1));
      // weave: Z straps on top, X straps just below, small tiles lift the X straps at alternate crossings
      const sw = clamp(w * 0.1, 0.025, 0.055), x0 = -xp + post * 0.55, x1 = xp - post * 0.55, z0 = -d / 2 + post * 1.05, z1 = d / 2 - post * 1.05;
      const nU = Math.max(2, Math.round((x1 - x0) / (sw * 1.42))), nV = Math.max(2, Math.round((z1 - z0) / (sw * 1.42)));
      const us = spans(x0, x1, nU, ((x1 - x0) - nU * sw) / Math.max(1, nU - 1)), vs = spans(z0, z1, nV, ((z1 - z0) - nV * sw) / Math.max(1, nV - 1));
      const lenZ = d - post * 0.7, lenX = 2 * xp + post * 0.3, lift = 0.0015;
      for (const [x] of us) g.add(box(strapM, sw, 0.003, lenZ, x, seatTop - lift - 0.003, 0));
      for (const [z] of vs) g.add(box(strapM, lenX, 0.003, sw, 0, seatTop - 2 * lift - 0.003, z));
      us.forEach(([x], i) => vs.forEach(([z], j) => { if ((i + j) % 2) g.add(box(strapM, sw * 1.3, 0.003, sw, x, seatTop - 0.003, z)); }));
      // back band wraps the rear posts, fixed with brass rivets
      const bandH = clamp(h * 0.19, 0.06, 0.17), yBand = h - bandH - clamp(h * 0.035, 0.01, 0.03), zBand = -d / 2 + post + st / 2, sag = Math.min(0.018, post * 0.5);
      const bandGeo = new THREE.BoxGeometry(2 * xp + post, bandH, st, 8, 1, 1), bp = bandGeo.attributes.position, hw = xp + post / 2;
      for (let i = 0; i < bp.count; i++) bp.setZ(i, bp.getZ(i) - sag * (1 - Math.pow(Math.abs(bp.getX(i)) / hw, 2.2)));
      bandGeo.computeVertexNormals();
      const band = new THREE.Mesh(bandGeo, strapM);
      band.position.set(0, yBand + bandH / 2, zBand);
      g.add(band);
      for (const sx of [-1, 1]) {
        g.add(box(strapM, st, bandH, post + st, sx * (w / 2 - st / 2), yBand, -d / 2 + (post + st) / 2));
        for (const fy of [0.25, 0.75]) g.add(button(rivet, clamp(post * 0.14, 0.003, 0.006), sx * xp, yBand + bandH * fy, zBand + st / 2, 'z'));
      }
      return g;
    }

    if (style === 'wood') {
      // Scandinavian timber chair: tapered legs, curved crest and mid rails, slim seat pad
      const woodM = frameC ? wood(frameC) : wood('oak'), padM = fabric(fabC || '#e6dfd2'), lr = clamp(w * 0.036, 0.011, 0.019);
      const seatT = clamp(h * 0.035, 0.015, 0.03), padT = clamp(h * 0.04, 0.015, 0.035), sd = d * 0.84, zs = d / 2 - sd / 2;
      g.add(soft(woodM, w, seatT, sd, Math.min(0.012, seatT * 0.45), 0, seatTop - padT - seatT + 0.004, zs));
      g.add(pad(padM, w - 0.03, padT, sd - 0.03, { r: padT * 0.45, k: 2, mx: 2, mz: 2, crown: Math.min(0.008, padT * 0.25) }, 0, seatTop - padT, zs));
      const yS = seatTop - padT - seatT * 0.5, xf = w / 2 - lr * 2.2, xr = w / 2 - lr * 1.6, zf = d / 2 - lr * 2.4;
      const foot = sx => [sx * (xf + lr * 0.9), 0, zf + lr * 1.1];
      for (const sx of [-1, 1]) g.add(leg(woodM, foot(sx), [sx * xf, yS, zf], lr * 0.62, lr));
      // crest rail first: it fixes where the back posts must end
      const crestH = clamp(h * 0.09, 0.03, 0.08), crestT = clamp(d * 0.04, 0.014, 0.024), bow = Math.min(0.04, d * 0.07), tilt = 0.14;
      const crest = place(turned(pad(woodM, 2 * xr + lr * 2, crestH, crestT + bow, { r: Math.min(0.008, crestT * 0.4), k: 1, mx: 6, bend: bow }), -tilt), { x: 0, maxY: h, minZ: -d / 2 });
      g.add(crest);
      const cb = bounds(crest), zTop = cb.max.z - crestT * 0.5, yTop = h - crestH * 0.35, zSeat = -d / 2 + (d - sd) + lr * 1.2, zFootR = -d / 2 + lr;
      const postPath = sx => roundPath([[sx * xr, 0, zFootR], [sx * xr, h * 0.02, zFootR], [sx * xr, yS, zSeat], [sx * xr, yTop, zTop]], h * 0.12, 4);
      for (const sx of [-1, 1]) g.add(tube(woodM, postPath(sx), t => lr * (0.62 + 0.38 * Math.sin(Math.PI * clamp(t * 1.15, 0, 1))), { radial: 8, normal: [1, 0, 0] }));
      const zPost = y => lerp(zSeat, zTop, clamp((y - yS) / (yTop - yS), 0, 1));
      const yMid = lerp(seatTop, h, 0.42), midH = crestH * 0.6;
      const mid = turned(pad(woodM, 2 * xr, midH, crestT * 0.8 + bow * 0.8, { r: Math.min(0.006, crestT * 0.3), k: 1, mx: 6, bend: bow * 0.8 }), -tilt);
      g.add(place(mid, { x: 0, y: yMid, maxZ: zPost(yMid) + crestT * 0.4 }));
      const ySt = clamp(h * 0.2, 0.05, 0.19), fz = lerp(zf + lr * 1.1, zf, ySt / yS), rz = lerp(zFootR, zSeat, ySt / yS), fx = lerp(xf + lr * 0.9, xf, ySt / yS);
      for (const sx of [-1, 1]) g.add(strut(woodM, [sx * xr, ySt, rz], [sx * fx, ySt, fz], lr * 0.5));
      g.add(strut(woodM, [-(fx + xr) / 2, ySt, (fz + rz) / 2], [(fx + xr) / 2, ySt, (fz + rz) / 2], lr * 0.5));
      return g;
    }

    // 'velvet-brass' (owners'): velvet seat and back pad carried in a slim brass tube frame with open arms
    const velvet = fabric(opts.fabric, { rough: 0.82 }), welt = fabric(tint(opts.fabric, -0.25), { rough: 0.82 }), brass = metal(frameC || 'brass');
    const tr = clamp(w * 0.021, 0.006, 0.012), fr = tr * 1.25, xs = w / 2 - fr, cushT = clamp(h * 0.1, 0.03, 0.085), armY = Math.min(seatTop + clamp(h * 0.24, 0.06, 0.21), h * 0.86);
    const zF = d / 2 - fr, zR = -d / 2 + fr, stub = h * 0.02;
    const kink = [0, seatTop - cushT * 0.5, zR + d * 0.13], topP = [0, h - clamp(h * 0.09, 0.02, 0.08), zR + d * 0.03];
    const zUp = y => lerp(kink[2], topP[2], clamp((y - kink[1]) / (topP[1] - kink[1]), 0, 1));
    const zLow = y => lerp(zR, kink[2], clamp(y / kink[1], 0, 1));
    const A = [0, armY, zF - d * 0.1], zFrontLeg = y => lerp(zF, A[2], clamp(y / armY, 0, 1));
    for (const sx of [-1, 1]) {
      const X = sx * xs;
      g.add(tube(brass, roundPath([[X, 0, zF], [X, stub, zF], [X, armY, A[2]], [X, armY + h * 0.012, zUp(armY + h * 0.012)]], h * 0.07, 5), tr, { radial: 8, normal: [1, 0, 0] }));
      g.add(tube(brass, roundPath([[X, 0, zR], [X, stub, zR], [X, kink[1], kink[2]], [X, topP[1], topP[2]]], h * 0.1, 5), tr, { radial: 8, normal: [1, 0, 0] }));
      for (const z of [zF, zR]) g.add(cyl(brass, fr, Math.min(0.004, h * 0.01), X, 0, z, fr, 12));
    }
    const yU = seatTop - cushT - tr * 0.6, rr = tr * 0.8;
    g.add(strut(brass, [-xs, yU, zFrontLeg(yU)], [xs, yU, zFrontLeg(yU)], rr));
    g.add(strut(brass, [-xs, yU, zLow(yU)], [xs, yU, zLow(yU)], rr));
    for (const sx of [-1, 1]) g.add(strut(brass, [sx * (xs - tr * 2.2), yU, zLow(yU)], [sx * (xs - tr * 2.2), yU, zFrontLeg(yU)], rr));
    const sw = 2 * (xs - tr) - 0.008, sz0 = zLow(yU) - tr * 0.5, sz1 = zFrontLeg(seatTop) + tr * 0.4, cr = Math.min(cushT * 0.36, 0.03), crown = Math.min(0.012, cushT * 0.2);
    g.add(pad(velvet, sw, cushT, sz1 - sz0, { r: cr, k: 2, mx: 2, mz: 2, crown }, 0, seatTop - cushT, (sz0 + sz1) / 2));
    g.add(piping(welt, sw - cr * 0.55, sz1 - sz0 - cr * 0.55, seatTop - crown - cr * 0.28, { z: (sz0 + sz1) / 2, corner: cr, r: 0.004 }));
    const bt = clamp(d * 0.085, 0.025, 0.055), tilt = Math.atan2(kink[2] - topP[2], topP[1] - kink[1]), bow = Math.min(0.03, d * 0.05);
    const rise = h - (seatTop + clamp(h * 0.09, 0.02, 0.085)), bh = Math.max(0.06, (rise - bt * Math.sin(tilt)) / Math.cos(tilt));
    const back = pad(velvet, sw, bh, bt + bow, { r: bt * 0.45, k: 2, mx: 4, my: 2, bend: bow });
    g.add(place(turned(back, -tilt), { x: 0, maxY: h, minZ: -d / 2 + 0.003 }));
    return g;
  },
});

/* ================================================================== counter stool == */
const STOOL = { seat: '#ddd6c8', frame: '#1b1b1d' };
register({
  type: 'counter-stool', label: 'Counter stool', category: 'Seating', size: { w: 0.44, d: 0.44, h: 0.66 }, mount: 'floor', colors: STOOL,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), style = opts.style || 'boucle-round';
    const seatC = chosen(opts, STOOL, 'seat'), frameC = chosen(opts, STOOL, 'frame');

    if (style === 'black-wood') {
      // owners' IKEA INGOLF-type bar stool: square splayed legs, flat seat, rear legs carry on up as back posts,
      // bowed top rail with an X brace under it, front footrest and lower side / back stretchers
      const woodM = wood(frameC || '#2a2420', { rough: 0.48 });
      const seatTop = clamp(h * 0.675, 0.2, 0.72), hw = clamp(w * 0.048, 0.012, 0.022), hf = hw * 0.8, seatT = clamp(h * 0.03, 0.016, 0.032);
      const padT = seatC ? clamp(h * 0.03, 0.012, 0.03) : 0, yS = seatTop - padT - seatT;
      const splay = Math.min(0.03, w * 0.06), seatD = Math.min(d * 0.78, d - 0.04);
      const zFrontTop = d / 2 - splay - hw, zRearTop = zFrontTop - seatD + 2 * hw + 0.01, xt = w / 2 - splay - hw;
      const zFootR = Math.max(-d / 2 + hf, zRearTop - splay * 1.4);
      const foot = (sx, sz) => [sx * (w / 2 - hf), 0, sz > 0 ? d / 2 - hf : zFootR];
      const topOf = (sx, sz) => [sx * xt, yS, sz > 0 ? zFrontTop : zRearTop];
      const at = (sx, sz, y) => { const f = foot(sx, sz), t = topOf(sx, sz), k = clamp(y / yS, 0, 1); return [lerp(f[0], t[0], k), y, lerp(f[2], t[2], k)]; };
      for (const sx of [-1, 1]) g.add(leg(woodM, foot(sx, 1), [sx * xt, yS + seatT * 0.5, zFrontTop], hf, hw, { square: true }));
      for (const sx of [-1, 1]) g.add(leg(woodM, foot(sx, -1), [sx * xt, yS + seatT * 0.5, zRearTop], hf, hw, { square: true }));
      // seat: a flat board with softened edges, slightly wider than the leg frame
      const sWide = Math.min(w - 0.004, 2 * (xt + hw) + 0.02), sDeep = seatD;
      g.add(soft(woodM, sWide, seatT, sDeep, Math.min(0.012, seatT * 0.45), 0, yS, (zFrontTop + zRearTop) / 2 + 0.002));
      if (seatC) g.add(pad(fabric(seatC), sWide - 0.02, padT + 0.004, sDeep - 0.02, { r: padT * 0.45, k: 2, mx: 2, mz: 2, crown: padT * 0.25 }, 0, seatTop - padT - 0.004, (zFrontTop + zRearTop) / 2));
      // back: posts rake back from the seat to the rear of the footprint
      const rake = h - seatTop;
      if (rake > 0.08) {
        const bow = Math.min(0.025, d * 0.05), railH = clamp(rake * 0.24, 0.03, 0.08), railT = hw * 0.9;
        const zTopP = -d / 2 + railT + bow, xTopP = xt + hw * 0.3;
        for (const sx of [-1, 1]) g.add(leg(woodM, [sx * xt, yS + seatT * 0.5, zRearTop], [sx * xTopP, h - railH * 0.3, zTopP + railT * 0.3], hw, hw * 0.85, { square: true }));
        const k = y => clamp((y - yS) / (h - yS), 0, 1), zPost = y => lerp(zRearTop, zTopP, k(y)), xPost = y => lerp(xt, xTopP, k(y));
        const top = pad(woodM, 2 * xTopP + hw * 1.6, railH, railT + bow, { r: 0.006, k: 2, mx: 6, bend: bow });
        g.add(place(top, { x: 0, maxY: h, minZ: -d / 2 }));
        const yLow = seatTop + rake * 0.2, lowH = railH * 0.45;
        g.add(place(pad(woodM, 2 * xPost(yLow), lowH, railT * 0.8 + bow * 0.6, { r: 0.004, k: 1, mx: 6, bend: bow * 0.6 }), { x: 0, y: yLow, maxZ: zPost(yLow) + railT * 0.4 }));
        // X brace between the low rail and the top rail
        const yA = yLow + lowH * 0.4, yB = h - railH * 0.9, xa = xPost(yA) - hw, xb = xPost(yB) - hw;
        for (const sx of [-1, 1]) g.add(bar(woodM, [-sx * xa, yA, zPost(yA) + bow * 0.3], [sx * xb, yB, zPost(yB) + bow * 0.3], hw * 1.1, hw * 0.55, 0.002));
      }
      // stretchers: the front one is the footrest; the sides and back sit lower
      const yFoot = clamp(h * 0.25, yS * 0.2, yS * 0.5), yLowS = clamp(h * 0.15, yS * 0.12, yS * 0.35), bh = hw * 1.25, bt = hw * 0.9;
      const rail = (a, b, y, hh, tt) => g.add(bar(woodM, a, b, tt, hh, 0.002));
      rail(at(-1, 1, yFoot), at(1, 1, yFoot), yFoot, bh, bt * 1.2);
      rail(at(-1, -1, yFoot), at(1, -1, yFoot), yFoot, bh, bt);
      for (const sx of [-1, 1]) rail(at(sx, -1, yLowS), at(sx, 1, yLowS), yLowS, bh, bt);
      return g;
    }

    // 'boucle-round' (staging): thick round boucle seat on a forged black frame with a foot ring
    const boucle = fabric(opts.seat, { rough: 1 }), met = metal(frameC || 'black');
    const st = clamp(h * 0.15, 0.04, 0.1), er = 0.16, ey = st * 0.42, crown = Math.min(0.012, st * 0.14), yS = h - st - crown;
    const prof = [[0, 0], [1 - er, 0]];
    for (const a of [30, 60]) prof.push([1 - er + er * Math.sin(a * Math.PI / 180), ey - ey * Math.cos(a * Math.PI / 180)]);
    prof.push([1, ey], [1, st - ey]);
    for (const a of [30, 60]) prof.push([1 - er + er * Math.cos(a * Math.PI / 180), st - ey + ey * Math.sin(a * Math.PI / 180)]);
    prof.push([1 - er, st], [0.5, st + crown * 0.78], [0, st + crown]);
    const seat = lathe(boucle, prof, 28, w / 2, d / 2);
    seat.position.y = yS;
    g.add(seat);
    const plateT = Math.min(0.012, h * 0.02), plate = cyl(met, 1, plateT, 0, yS - plateT * 0.7, 0, 1, 20);
    plate.scale.set(0.8 * w / 2, 1, 0.8 * d / 2);
    g.add(plate);
    const lr = clamp(Math.min(w, d) * 0.022, 0.005, 0.01), kTop = 0.7, kFoot = 0.86, yRing = clamp(h * 0.27, 0.05, 0.22);
    const ell = (k, y, n = 24) => { const o = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; o.push([Math.cos(a) * k * w / 2, y, Math.sin(a) * k * d / 2]); } return o; };
    g.add(tube(met, ell(lerp(kFoot, kTop, yRing / yS) + lr * 2 / Math.min(w, d), yRing), lr * 0.85, { radial: 6, closed: true, normal: [0, 1, 0] }));
    g.add(tube(met, ell(kTop + lr * 2 / Math.min(w, d), yS - plateT * 2.4), lr * 0.7, { radial: 6, closed: true, normal: [0, 1, 0] }));
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * Math.PI / 2, cx = Math.cos(a) * w / 2, cz = Math.sin(a) * d / 2;
      g.add(leg(met, [cx * kFoot, 0, cz * kFoot], [cx * kTop, yS - plateT * 0.5, cz * kTop], lr, lr * 0.85, { seg: 8 }));
      g.add(cyl(met, lr * 1.5, Math.min(0.006, h * 0.012), cx * kFoot, 0, cz * kFoot, lr * 1.5, 10));
    }
    return g;
  },
});

/* ================================================================== leather desk chair == */
const DESK_CHAIR = { leather: '#b57f4e', base: '#1b1b1d' };
register({
  type: 'desk-chair', label: 'Desk chair (leather swivel)', category: 'Seating', size: { w: 0.62, d: 0.62, h: 0.9 }, mount: 'floor', colors: DESK_CHAIR,
  build({ w, d, h }, opts) {
    if (opts.style === 'shell') return shellDeskChair({ w, d, h }, opts);
    const g = new THREE.Group();
    const hide = leather(opts.leather, { rough: 0.55 }), welt = leather(tint(opts.leather, -0.25), { rough: 0.55 });
    const met = metal(chosen(opts, DESK_CHAIR, 'base') || 'black'), chrome = metal('chrome');
    const cr = clamp(Math.min(w, d) * 0.045, 0.012, 0.03), ww = cr * 1.1;                       // caster wheel radius / width
    // The star is as big as the footprint allows. Normally its casters set the width and the front; on a very
    // wide chair the seat sets the width, on a very deep one the seat front sets the depth.
    const C18 = Math.cos(Math.PI / 10), S18 = Math.sin(Math.PI / 10), C36 = Math.cos(Math.PI / 5);
    const Rx = (w / 2 - (S18 * ww / 2 + C18 * cr)) / C18, Rz = (d - 2.2 * cr) / (1 + C36);
    const R = Math.max(0.03, Math.min(Rx, Rz)), sw = Rx > Rz + 1e-6 ? w : w * 0.8;
    const zs0 = -d / 2 + d * 0.13;
    let zs1 = zs0 + d * 0.74, z0 = d / 2 - cr - R;                                             // seat front; hub position
    if (z0 > (zs0 + zs1) / 2 + (zs1 - zs0) * 0.1) { zs1 = d / 2; z0 = (zs0 + zs1) / 2; }
    const sd = zs1 - zs0, zs = (zs0 + zs1) / 2;
    const seatTop = clamp(h * 0.53, 0.2, 0.5), cushT = clamp(h * 0.1, 0.035, 0.09);
    const hubY = cr * 2 + clamp(h * 0.04, 0.012, 0.04), hubR = clamp(w * 0.055, 0.015, 0.035);

    // five-star base with casters; one spoke points to the front
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 + i * Math.PI * 2 / 5, cx = Math.cos(a), cz = Math.sin(a);
      g.add(strut(met, [cx * hubR * 0.4, hubY, z0 + cz * hubR * 0.4], [cx * R, cr * 2 + cr * 0.25, z0 + cz * R], hubR * 0.62, cr * 0.42, 8));
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, ww, 12), met);
      wheel.geometry.rotateZ(Math.PI / 2);                                                    // axle along X
      wheel.rotation.y = Math.PI / 2 - a;                                                     // axle tangent to the star
      wheel.position.set(cx * R, cr, z0 + cz * R);
      g.add(bake(wheel));
      g.add(cyl(met, cr * 0.34, cr * 1.5, cx * R, cr * 0.9, z0 + cz * R, cr * 0.34, 8));
    }
    g.add(cyl(met, hubR, hubY * 0.5 + 0.01, 0, hubY * 0.62, z0, hubR * 0.9, 16));
    const yMech = seatTop - cushT - clamp(h * 0.03, 0.012, 0.03), colH = yMech - hubY;
    g.add(cyl(met, hubR * 0.78, colH * 0.55, 0, hubY, z0, hubR * 0.7, 14));
    g.add(cyl(chrome, hubR * 0.42, colH * 0.5, 0, hubY + colH * 0.5, z0, hubR * 0.42, 12));

    g.add(soft(met, Math.min(sw * 0.5, 0.3), seatTop - cushT - yMech + 0.004, sd * 0.55, 0.006, 0, yMech, zs, 1));
    const scr = Math.min(cushT * 0.4, 0.035), crown = Math.min(0.015, cushT * 0.2);
    g.add(pad(hide, sw, cushT, sd, { r: scr, k: 2, mx: 2, mz: 3, crown }, 0, seatTop - cushT, zs));
    g.add(piping(welt, sw - scr * 0.55, sd - scr * 0.55, seatTop - crown - scr * 0.28, { z: zs, corner: scr, r: 0.004 }));

    // channel-quilted back, bowed round the sitter and leaning back
    const tilt = 0.2, bt = clamp(d * 0.085, 0.025, 0.055), bow = Math.min(0.05, d * 0.08), gapY = clamp(h * 0.07, 0.02, 0.07);
    const rise = h - seatTop - gapY, bhTot = Math.max(0.1, (rise - (bt + bow) * Math.sin(tilt)) / Math.cos(tilt));
    const nCh = clamp(Math.round(bhTot / 0.11), 2, 5), backG = new THREE.Group();
    for (const [y, ch] of spans(0, bhTot, nCh, 0)) backG.add(pad(hide, sw * 0.94, ch * 1.03, bt + bow, { r: Math.min(bt * 0.48, ch * 0.3), k: 2, mx: 4, bend: bow }, 0, y - ch / 2, 0));
    g.add(place(turned(backG, -tilt), { x: 0, maxY: h, minZ: -d / 2 }));
    const bb = bounds(backG), zBar = bb.min.z + (bt + bow) * 0.25 + bhTot * 0.35 * Math.sin(tilt);
    g.add(tube(met, roundPath([[0, yMech + 0.006, zs - sd * 0.1], [0, yMech + 0.006, zBar + bt * 0.2], [0, seatTop + gapY + bhTot * 0.45, zBar - bhTot * 0.12 * Math.sin(tilt)]], h * 0.07, 4), clamp(w * 0.022, 0.006, 0.014), { radial: 8, normal: [1, 0, 0] }));
    return g;
  },
});

/* ================================================================== SÖDERHAMN-style chaise sofa ==
   Owners' IKEA SÖDERHAMN loveseat + chaise (sectional style 'soderhamn'): a low slipcovered L. Thin slab
   armrests as tall as the back frame, big loose back cushions rising above the frame, deep bullnose seat
   cushions, the whole frame floating on hidden black feet over a dark shadow gap. One seat module plus the
   chaise module (its armrest runs the full chaise length; the chaise foot is open). */
function soderhamn({ w, d, h }, opts) {
  const g = new THREE.Group(), s = opts.chaise === 'left' ? -1 : 1;
  const fab = fabric(opts.fabric, { rough: 1 }), dark = M('#1e1e1e', { rough: 0.6 });
  const armW = clamp(w * 0.031, 0.035, 0.08), innerW = w - 2 * armW;
  const straight = opts.chaise === 'none', nMod = straight ? 3 : 2;
  const mainD = straight ? d : Math.min(d, clamp(d * 0.66, 0.55, 1.05));
  const footH = clamp(h * 0.085, 0.03, 0.08), frameTop = clamp(h * 0.83, 0.3, 0.75);
  const seatTop = clamp(h * 0.5, 0.2, 0.46), cushT = clamp(h * 0.18, 0.07, 0.17);
  const deckTop = seatTop - cushT, backT = clamp(mainD * 0.19, 0.08, 0.22);
  const modW = innerW / nMod, xCh = s * (innerW - modW) / 2, xMain = -s * (innerW - modW) / 2, zBack = -d / 2, xs = straight ? [xMain, 0, xCh] : [xMain, xCh];
  const chaise = !straight && d - mainD > 0.05;

  // shadow-gap plinth: black feet / rails set well in from every edge
  const pin = clamp(footH * 1.5, 0.05, 0.12);
  g.add(box(dark, w - 2 * pin, footH, mainD - 2 * pin, 0, 0, zBack + mainD / 2));
  if (chaise) g.add(box(dark, modW - 2 * pin + armW, footH, d - mainD + pin, xCh - s * armW / 2, 0, zBack + mainD + (d - mainD - pin) / 2 - pin / 2));
  // frame: slab armrests (the chaise one runs the full length), back frame, upholstered deck under the cushions
  const yA = footH * 0.55, armR = armW * 0.48;
  for (const sx of [-1, 1]) {
    const len = sx === s && chaise ? d : mainD;
    g.add(pad(fab, armW, frameTop - yA, len, { r: armR, k: 2, mz: 3, pinch: 0.01 }, sx * (w / 2 - armW / 2), yA, zBack + len / 2));
  }
  g.add(pad(fab, innerW + 0.02, frameTop - yA - 0.004, backT, { r: Math.min(backT * 0.3, 0.05), k: 2, mx: 4 }, 0, yA, zBack + backT / 2));
  const deckR = 0.02;
  g.add(pad(fab, innerW + 0.01, deckTop - footH + 0.01, mainD - backT - 0.01, { r: deckR, k: 1 }, 0, footH, zBack + backT + (mainD - backT - 0.025) / 2));
  if (chaise) g.add(pad(fab, modW, deckTop - footH + 0.01, d - mainD + 0.02, { r: deckR, k: 1 }, xCh, footH, d / 2 - 0.012 - (d - mainD + 0.02) / 2));

  // seat cushions: one per module, deep bullnose front, relaxed slipcover crown
  const cr = cushT * 0.47, crown = Math.min(0.025, cushT * 0.17), z0 = zBack + backT;
  const seats = xs.map(x => [x, x === xCh && chaise ? d / 2 : zBack + mainD]);
  for (const [x, zf] of seats) {
    const cd = zf - z0;
    g.add(pad(fab, modW - 0.008, cushT, cd, { r: cr, k: 2, mx: 3, mz: cd > 1.1 ? 4 : 2, crown, pinch: 0.018 }, x, deckTop, z0 + cd / 2));
  }
  // big loose back cushions resting on the seat and against the frame, tops well above it
  const pt = clamp(mainD * 0.21, 0.09, 0.22), tilt = 0.26, rise = h - seatTop + 0.035;
  const ph = Math.max(0.1, (rise - pt * Math.sin(tilt)) / Math.cos(tilt));
  let front = z0;
  for (const x of xs) {
    const bp = pillow(fab, modW - 0.03, ph, pt, { tilt, geo: { r: pt * 0.3, k: 2, crown: pt * 0.3, pinch: 0.05 } });
    g.add(place(bp, { x, maxY: h, minZ: zBack + backT * 0.25 }));
    front = Math.max(front, bounds(bp).max.z);
  }
  // throw pillows (owners' styling): two cream on the chaise side, a navy lumbar, lilac faux fur, cream knit
  const top = h - 0.015, yS = seatTop - 0.035, ts = clamp(h * 0.52, 0.2, 0.46), tt = clamp(ts * 0.3, 0.06, 0.15);
  const throws = [
    ['#e4ddcf', 0.8, ts, ts, 0.42, 0.3, { rough: 0.75 }], ['#d8cfbf', 0.46, ts * 0.96, ts * 0.96, 0.4, -0.15, { rough: 1 }],
    ['#28304d', -0.02, ts * 1.1, ts * 0.62, 0.62, 0.18, { rough: 0.9 }],
    ['#9c8f9f', -0.48, ts, ts, 0.38, -0.25, { rough: 1, sheen: 1, sheenRough: 0.8 }], ['#e9e3d7', -0.8, ts * 0.92, ts * 0.92, 0.4, 0.28, { rough: 1 }],
  ];
  for (const [col, fx, tw, th, tl, yaw, mo] of throws) {
    const mat = col === '#28304d' ? printMat(col, ['#d9ccb4', '#b8706f', '#7f93b5', '#e6dfd2']) : fabric(col, mo);
    const p = pillow(mat, tw, th, tt, { tilt: tl, yaw: s * yaw, geo: { crown: tt * 0.36, pinch: 0.07 } });
    place(p, { x: s * fx * (innerW / 2 - tw * 0.42), minY: yS, minZ: front - tt * 0.6 });
    const over = bounds(p).max.y - top;
    if (over > 0) p.position.y -= over;
    g.add(p);
  }
  return g;
}

/* ================================================================== mid-century shell armchair ==
   Owners' grey lounge chair (armchair style 'shell'): a tall winged back with a rounded top that curves
   round the sides and flows down into low padded arms, a loose seat cushion on a slim upholstered
   platform, four splayed tapered wood legs with brass tips. */
function shellArmchair({ w, d, h }, opts) {
  const g = new THREE.Group();
  const fab = fabric(opts.fabric, { rough: 0.95 }), welt = fabric(tint(opts.fabric, -0.18), { rough: 0.95 });
  const legM = wood(opts.legs), tip = metal('brass');
  const legH = clamp(h * 0.23, 0.04, 0.21), seatTop = clamp(h * 0.515, legH + 0.08, 0.46), cushT = clamp(h * 0.13, 0.04, 0.12);
  const platT = Math.max(0.03, seatTop - cushT - legH), armTop = clamp(h * 0.7, seatTop + 0.06, h - 0.1);
  const armT = clamp(w * 0.115, 0.04, 0.1), backT = clamp(d * 0.1, 0.04, 0.09), tilt = 0.2;
  const wing = Math.min(0.09, d * 0.11);

  // winged back: a bowed slab, widest across the top with rounded shoulders, narrowing towards the seat
  const yB0 = legH + 0.01, rise = h - yB0, bh = Math.max(0.15, (rise - (backT + wing) * Math.sin(tilt)) / Math.cos(tilt));
  const R = Math.min(w * 0.3, bh * 0.45), wb = w * 0.9, sh = new THREE.Shape();
  sh.moveTo(-wb / 2, 0); sh.lineTo(wb / 2, 0); sh.lineTo(w / 2, bh - R);
  sh.quadraticCurveTo(w / 2, bh, w / 2 - R, bh); sh.lineTo(-w / 2 + R, bh); sh.quadraticCurveTo(-w / 2, bh, -w / 2, bh - R); sh.closePath();
  const back = new THREE.Mesh(bentSlab(sh, backT, wing, w / 2), fab);
  g.add(place(turned(back, -tilt), { x: 0, maxY: h, minZ: -d / 2 }));
  const bb = bounds(back);

  // arms: thin upholstered wings in side profile. Each one sweeps up at the rear in a concave curve into the side of
  // the back (so arm and back read as one shell), runs forward sloping gently down, ends in a rounded nose, thins
  // toward the front and flares out at its top front corner.
  // the side panels splay outward as they rise (a tulip-like front view), most at the front tip
  const aT = clamp(w * 0.085, 0.035, 0.075), spl = Math.min(0.05, w * 0.065), flare = Math.min(0.025, w * 0.035);
  const xA = w / 2 - spl - flare - aT * 0.5 - 0.004, innerW = 2 * (xA - aT / 2) + 0.01;
  const zFront = d / 2 - 0.004, zBackAt = y => bb.max.z - (y - bb.min.y) * Math.tan(tilt);   // front face of the back at its (winged) sides
  const yHigh = lerp(armTop, h, 0.84), zB = zBackAt(yHigh) - backT * 0.2, zF = zFront - 0.008, topF = armTop - clamp(h * 0.03, 0.01, 0.03);
  const rN = Math.min(0.05, (topF - legH) * 0.3), reach = Math.min((zF - zB) * 0.45, 0.2), yLow = legH + 0.004;
  const prof = new THREE.Shape();
  const zFb = zF - Math.min(0.05, d * 0.07);                                                      // the front edge leans forward to the tip
  prof.moveTo(zBackAt(yLow) - backT * 0.8, yLow); prof.lineTo(zFb - rN, yLow);
  prof.quadraticCurveTo(zFb, yLow, zFb + (zF - zFb) * 0.15, yLow + rN); prof.lineTo(zF - rN * 0.1, topF - rN * 1.2);
  prof.quadraticCurveTo(zF + rN * 0.1, topF, zF - rN * 1.1, topF);
  prof.bezierCurveTo(lerp(zF, zB, 0.45), topF - 0.012, zB + reach * 0.7, armTop - 0.004, zB + reach * 0.3, lerp(armTop, yHigh, 0.35));
  prof.bezierCurveTo(zB + reach * 0.08, lerp(armTop, yHigh, 0.7), zB + reach * 0.02, yHigh - 0.02, zB - backT * 0.25, yHigh);
  prof.lineTo(zBackAt(yHigh) - backT * 0.9, yHigh - 0.02); prof.closePath();
  for (const sx of [-1, 1]) {
    const geo = bentSlab(prof, aT, 0, 1, 8); geo.rotateY(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), t = clamp((z - zB) / (zF - zB), 0, 1), up = clamp((y - legH) / (armTop - legH), 0, 1);
      pos.setX(i, sx * xA + x * lerp(1, 0.6, t * up) + sx * (spl * Math.pow(up, 1.6) + flare * t * t * up * up));
    }
    smoothNormals(geo);
    g.add(new THREE.Mesh(geo, fab));
  }

  // seat platform and loose cushion between the arms
  const zRear = bb.min.z + (h - seatTop) * Math.tan(tilt) + backT * 0.3;
  const zPlat = bb.min.z + (h - legH) * Math.tan(tilt) + backT * 0.3;                             // keep the platform's rear foot inside the raked back
  g.add(soft(fab, innerW + 0.04, platT, zFront - zPlat, 0.025, 0, legH, (zFront + zPlat) / 2 - 0.004, 2));
  const z0 = zRear + backT * 0.6, seatD = zFront - z0, cr = Math.min(cushT * 0.45, 0.05), crown = Math.min(0.025, cushT * 0.24);
  g.add(pad(fab, innerW - 0.008, cushT, seatD, { r: cr, k: 2, mx: 2, mz: 2, crown }, 0, seatTop - cushT, z0 + seatD / 2));
  g.add(piping(welt, innerW - 0.008 - cr * 0.55, seatD - cr * 0.55, seatTop - crown - cr * 0.28, { z: z0 + seatD / 2, corner: cr, r: 0.004 }));

  // splayed tapered legs with brass ferrules
  const lr = clamp(w * 0.022, 0.011, 0.019), inset = clamp(w * 0.11, 0.05, 0.1), splay = Math.min(legH * 0.28, inset - lr * 1.5);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const top = [sx * (w / 2 - inset), legH + 0.006, sz * (d / 2 - inset - (sz < 0 ? 0.02 : 0))];
    const foot = [top[0] + sx * splay * 0.7, 0, top[2] + sz * splay];
    const mid = foot.map((v, i) => lerp(v, top[i], 0.14));
    g.add(leg(tip, foot, mid, lr * 0.5, lr * 0.58));
    g.add(leg(legM, mid, top, lr * 0.58, lr));
  }
  return g;
}

/** Upholstered slab from a 2D outline (x across, y up), `thick` deep with a soft rounded edge, bowed in plan so
 *  its ends come forward by `bend` at |x| = half. Front faces +Z. World-scale UVs, smoothed normals. */
function bentSlab(shape, thick, bend = 0, half = 1, seg = 10) {
  const bev = thick * 0.42;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.002, thick - 2 * bev), bevelEnabled: true, bevelThickness: bev, bevelSize: bev * 0.9, bevelSegments: 3, curveSegments: seg });
  geo.translate(0, 0, -(thick - 2 * bev) / 2);
  geo.computeBoundingBox();                          // the bevel grows the outline: bring it back to the shape's extents
  const sb = new THREE.Box2().setFromPoints(shape.getPoints()), gb = geo.boundingBox, sc = new THREE.Vector2(), gc = new THREE.Vector3();
  sb.getCenter(sc); gb.getCenter(gc);
  geo.translate(-gc.x, -gc.y, 0); geo.scale((sb.max.x - sb.min.x) / (gb.max.x - gb.min.x), (sb.max.y - sb.min.y) / (gb.max.y - gb.min.y), 1); geo.translate(sc.x, sc.y, 0);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); pos.setZ(i, pos.getZ(i) + bend * Math.min(1, (x / half) ** 2));
    uv.setXY(i, uv.getX(i) / UV_TILE, uv.getY(i) / UV_TILE);
  }
  return smoothNormals(geo);
}

/* ================================================================== velvet dining armchair, open brass loops ==
   Owners' navy dining armchairs (dining-chair style 'velvet-loop'): a thick square seat cushion and a separate
   tall back pad carried on a slim brass tube frame; each arm is an open loop that runs forward from the back
   pad at arm height, drops at the front and returns under the seat; four straight splayed legs. */
/** Cotton velvet: fully matte pile whose sheen keeps the cloth's own hue (a white sheen greys a deep navy out). Cached per colour. */
const velvetCache = new Map();
function velvetMat(color) {
  if (velvetCache.has(color)) return velvetCache.get(color);
  const m = fabric(color, { rough: 1, sheen: 0.6, sheenRough: 0.55, bump: 0.8 }).clone();
  if (m.sheenColor) m.sheenColor = new THREE.Color(tint(color, 0.3));
  velvetCache.set(color, m);
  return m;
}
function loopChair({ w, d, h }, opts) {
  const g = new THREE.Group();
  const velvet = velvetMat(opts.fabric);
  const brass = metal(opts.frame);
  const tr = clamp(w * 0.017, 0.005, 0.01), splayX = clamp(w * 0.085, 0.015, 0.055), splayZ = clamp(d * 0.07, 0.012, 0.045);
  const seatTop = clamp(h * 0.565, 0.18, 0.5), cushT = clamp(h * 0.12, 0.04, 0.105), yRail = seatTop - cushT - tr;
  const armY = Math.min(seatTop + clamp(h * 0.2, 0.06, 0.19), h * 0.84);
  const xs = w / 2 - splayX - tr, zF = d / 2 - splayZ - tr, zR = -d / 2 + splayZ + tr;

  // back pad: tall, slightly reclined, its back face near the rear of the footprint
  const bt = clamp(d * 0.13, 0.03, 0.08), tilt = 0.12, bw = 2 * xs - tr * 2;
  const bh = clamp(h - seatTop - clamp(h * 0.035, 0.01, 0.04), 0.08, h * 0.5);
  const back = upright(new THREE.Mesh(padGeo(bw, bt, bh, { r: bt * 0.4, k: 2, mx: 3, mz: 3, both: true, crown: bt * 0.08, pinch: 0.01 }), velvet), tilt);
  place(back, { x: 0, maxY: h, minZ: -d / 2 + splayZ * 0.3 });
  g.add(back);
  const bb = bounds(back), zBackFront = y => bb.max.z - (y - bb.min.y) * Math.tan(tilt) * 0.9;

  // seat cushion on a rectangular tube frame
  const sz0 = zBackFront(seatTop) - bt * 0.3, sz1 = zF + tr * 1.5, sw = 2 * xs - tr * 2.4, cr = Math.min(cushT * 0.4, 0.035), crown = Math.min(0.012, cushT * 0.15);
  g.add(pad(velvet, sw, cushT, sz1 - sz0, { r: cr, k: 2, mx: 2, mz: 2, crown }, 0, seatTop - cushT, (sz0 + sz1) / 2));
  const zRailR = Math.max(zR, sz0 - tr);
  g.add(tube(brass, roundPath([[-xs, yRail, zRailR], [xs, yRail, zRailR], [xs, yRail, zF], [-xs, yRail, zF]], tr * 3, 3, true), tr, { radial: 8, closed: true, normal: [0, 1, 0] }));

  // open arm loops: back pad -> forward at arm height -> down the front -> back under the seat
  const zArmF = zF + tr * 0.5, rad = clamp(h * 0.05, 0.012, 0.045);
  for (const sx of [-1, 1]) {
    const X = sx * xs;
    g.add(tube(brass, roundPath([[X, armY, zBackFront(armY) - bt * 0.4], [X, armY, zArmF], [X, yRail + tr * 0.2, zF - d * 0.07], [X, yRail + tr * 0.2, zRailR + d * 0.12]], rad, 5), tr, { radial: 8, normal: [1, 0, 0] }));
    // back posts behind the pad, up from the rear rail
    const zRearAt = y => bb.min.z + (bb.max.y - y) * Math.tan(tilt) + tr * 0.3, yLo = bb.min.y + bt * 0.6, yTopP = lerp(bb.min.y, bb.max.y, 0.7), xp = sx * (bw / 2 - bt * 0.6);
    g.add(tube(brass, roundPath([[xp, yRail, zRailR], [xp, yLo, zRearAt(yLo)], [xp, yTopP, zRearAt(yTopP)]], 0.02, 3), tr * 0.85, { radial: 6, normal: [1, 0, 0] }));
  }
  // four straight legs splaying out from the seat frame corners, with small glides
  const fr = tr * 1.15;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const top = [sx * (xs - tr * 0.5), yRail, sz > 0 ? zF - tr * 0.5 : zRailR + tr * 0.5], foot = [sx * (w / 2 - fr), 0, sz * (d / 2 - fr)];
    g.add(leg(brass, foot, top, tr, tr, { seg: 8 }));
    g.add(cyl(brass, fr, Math.min(0.004, h * 0.008), foot[0], 0, foot[2], fr, 10));
  }
  return g;
}

/** Sweep a soft slab section along a spine in the x = 0 plane. sec(t) -> {w, th, dish}: width across X, thickness,
 *  and how far the side edges curl towards the front face. The spine's first and last rings are rounded off. */
function shellGeo(spine, sec, o = {}) {
  const n1 = o.across ?? 8, kc = o.round ?? 4, pos = [], uv = [], idx = [];
  let P = spine.map(v3);
  if (o.samples) {                                   // resample evenly by arc length
    const L = [0]; for (let i = 1; i < P.length; i++) L.push(L[i - 1] + P[i].distanceTo(P[i - 1]));
    const out = []; let k = 0;
    for (let i = 0; i < o.samples; i++) {
      const s = (L[L.length - 1] * i) / (o.samples - 1);
      while (k < L.length - 2 && L[k + 1] < s) k++;
      out.push(P[k].clone().lerp(P[k + 1], (s - L[k]) / Math.max(1e-9, L[k + 1] - L[k])));
    }
    P = out;
  }
  const n = P.length;
  const T = P.map((_, i) => P[Math.min(n - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize());
  const ring = (c, t, nrm, sc = 1, thk = 1) => {
    const { w, th, dish } = sec(t), hw = (w * sc) / 2, r = (th * thk) / 2, out = [];
    const edge = a => dish * Math.pow(Math.abs(a) / Math.max(hw, 1e-6), 2);
    for (let i = 0; i <= n1; i++) { const a = lerp(-(hw - r), hw - r, i / n1); out.push([a, edge(a) + r]); }
    for (let j = 1; j < kc; j++) { const q = Math.PI / 2 - (j / kc) * Math.PI; out.push([hw - r + r * Math.cos(q), edge(hw - r) + r * Math.sin(q)]); }
    for (let i = n1; i >= 0; i--) { const a = lerp(-(hw - r), hw - r, i / n1); out.push([a, edge(a) - r]); }
    for (let j = 1; j < kc; j++) { const q = -Math.PI / 2 - (j / kc) * Math.PI; out.push([-(hw - r) + r * Math.cos(q), edge(hw - r) + r * Math.sin(q)]); }
    return out.map(([a, b]) => new THREE.Vector3(a, 0, 0).addScaledVector(nrm, b).add(c));
  };
  const rings = [], X = new THREE.Vector3(1, 0, 0);
  let run = 0;
  const caps = o.cap ?? 0.5;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), N = new THREE.Vector3().crossVectors(X, T[i]).normalize();
    if (i > 0) run += P[i].distanceTo(P[i - 1]);
    if (i === 0) rings.push([ring(P[0].clone().addScaledVector(T[0], -sec(0).th * caps * 0.6), 0, N, 0.96, 0.45), run]);
    rings.push([ring(P[i], t, N), run]);
    if (i === n - 1) rings.push([ring(P[i].clone().addScaledVector(T[i], sec(1).th * caps * 0.6), 1, N, 0.96, 0.45), run]);
  }
  const m = rings[0][0].length;
  rings.forEach(([pts, rr]) => pts.forEach(p => { pos.push(p.x, p.y, p.z); uv.push(p.x / UV_TILE, rr / UV_TILE); }));
  for (let r = 0; r < rings.length - 1; r++) for (let j = 0; j < m; j++) {
    const a = r * m + j, b = r * m + (j + 1) % m, c = a + m, e = b + m;
    idx.push(a, b, c, b, e, c);
  }
  for (const [r, flip] of [[0, true], [rings.length - 1, false]]) {        // flat fans close the two ends
    const base = pos.length / 3, cen = rings[r][0].reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / m);
    pos.push(cen.x, cen.y, cen.z); uv.push(0, 0);
    for (let j = 0; j < m; j++) { const a = r * m + j, b = r * m + (j + 1) % m; if (flip) idx.push(base, b, a); else idx.push(base, a, b); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, rings: rings.map(r => r[0]) };
}

/* ================================================================== leather shell task chair ==
   Owners' armless tan swivel chair (desk-chair style 'shell'): one moulded, padded leather shell — a seat that
   rolls into a raked, slightly cupped back which widens towards its rounded top — with vertical stitched seams,
   on a black gas column and a five-spoke wire star with twin-wheel casters. */
function shellDeskChair({ w, d, h }, opts) {
  const g = new THREE.Group();
  const hide = leather(opts.leather, { rough: 0.5 }), seamM = leather(tint(opts.leather, -0.3), { rough: 0.6 });
  const met = metal(chosen(opts, DESK_CHAIR, 'base') || 'black'), chrome = metal('chrome');
  const cr = clamp(Math.min(w, d) * 0.04, 0.012, 0.028), ww = cr * 1.5;
  const C18 = Math.cos(Math.PI / 10), C36 = Math.cos(Math.PI / 5);
  const R0 = Math.max(0.03, Math.min((w / 2 - cr * 1.3) / C18, (d - 2.4 * cr) / (1 + C36)));
  const seatTop = clamp(h * 0.5, 0.2, 0.5), th = clamp(h * 0.05, 0.02, 0.055), seatW = Math.min(w * 0.82, 0.52);
  const hubY = cr * 2.2 + clamp(h * 0.03, 0.01, 0.035), hubR = clamp(w * 0.04, 0.014, 0.03);

  // star: thin round spokes that kink down to the casters. Built once to measure, then sized so the casters
  // touch the footprint's sides (or its front and back, whichever binds first).
  const sr = clamp(w * 0.014, 0.006, 0.011);
  const star = (R, z0) => {
    const sg = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 + i * Math.PI * 2 / 5, cx = Math.cos(a), cz = Math.sin(a), at = k => [cx * k, 0, z0 + cz * k];
      const p0 = at(hubR * 0.5), p1 = at(R * 0.72), p2 = at(R);
      sg.add(tube(met, roundPath([[p0[0], hubY + sr * 0.5, p0[2]], [p1[0], hubY - sr * 0.4, p1[2]], [p2[0], cr * 2.25, p2[2]]], R * 0.12, 3), sr, { radial: 6 }));
      // twin-wheel caster: swivel stem, hood, two wheels
      const yaw = Math.PI / 2 - a;
      const wheels = new THREE.Group();
      for (const sx of [-1, 1]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, ww * 0.42, 12), met); wh.geometry.rotateZ(Math.PI / 2); wh.position.set(sx * ww * 0.27, cr, -cr * 0.35); wheels.add(wh); }
      const hood = new THREE.Mesh(new THREE.BoxGeometry(ww * 0.16, cr * 1.1, cr * 1.5), met); hood.position.set(0, cr * 1.35, -cr * 0.2); wheels.add(hood);
      wheels.rotation.y = yaw; wheels.position.set(p2[0], 0, p2[2]);
      sg.add(bake(wheels));
      sg.add(cyl(met, sr * 0.8, cr * 0.3, p2[0], cr * 1.9, p2[2], sr * 0.8, 6));
    }
    return sg;
  };
  const probe = bounds(star(R0, 0)), cx = probe.max.x - C18 * R0, cf = probe.max.z - R0, cb = -probe.min.z - C36 * R0;
  const R = Math.max(0.03, Math.min((w / 2 - cx) / C18, (d - cf - cb) / (1 + C36))), z0 = d / 2 - cf - R;
  g.add(star(R, z0));
  g.add(cyl(met, hubR, hubY * 0.35, 0, hubY - hubY * 0.2, z0, hubR * 0.85, 14));
  // column: black shroud, chrome piston, tilt block and paddle under the seat
  const yMech = seatTop - th * 1.6, colH = yMech - hubY;
  g.add(cyl(met, hubR * 0.85, colH * 0.55, 0, hubY, z0, hubR * 0.75, 14));
  g.add(cyl(chrome, hubR * 0.42, colH * 0.5, 0, hubY + colH * 0.5, z0, hubR * 0.42, 12));
  g.add(soft(met, Math.min(seatW * 0.32, 0.15), th * 0.7, Math.min(0.15, d * 0.24), 0.005, 0, yMech - th * 0.1, z0, 1));
  g.add(strut(met, [seatW * 0.18, yMech + th * 0.2, z0], [seatW * 0.42, yMech + th * 0.05, z0 + 0.02], sr * 0.5));

  // the shell: spine from the seat front, back over a rolled junction, then up the raked back
  const zFront = Math.min(d / 2 - 0.005, z0 + d * 0.38), seatD = Math.min(d * 0.72, 0.47), zJ = zFront - seatD, tilt = 0.2;
  const yS = seatTop - th / 2, backH = h - seatTop, rJ = clamp(backH * 0.22, 0.04, 0.12);
  const ctrl = [[zFront + th * 0.1, yS - th * 0.6], [zFront - th * 0.6, yS - 0.002], [zFront - seatD * 0.35, yS], [zJ + rJ, yS - 0.004],
    [zJ - rJ * Math.sin(tilt) * 0.2, yS + rJ * 0.9], [zJ - backH * 0.5 * Math.sin(tilt), yS + backH * 0.5], [zJ - (backH - th * 0.4) * Math.sin(tilt), h - th * 0.7]];
  const spine = roundPath(ctrl.map(([z, y]) => [0, y, z]), [0, th * 0.5, 0, rJ, rJ * 0.6, 0, 0], 4);
  const total = spine.reduce((a, p, i) => a + (i ? p.distanceTo(spine[i - 1]) : 0), 0);
  const tJ = (() => { let acc = 0; for (let i = 1; i < spine.length; i++) { acc += spine[i].distanceTo(spine[i - 1]); if (spine[i].y > yS + rJ) return acc / total; } return 0.5; })();
  const backTopW = Math.min(seatW * 0.97, w * 0.78), waist = seatW * 0.8;
  const sec = t => {
    if (t <= tJ * 0.75) return { w: seatW * (1 - 0.06 * Math.pow(t / (tJ * 0.75), 2)), th, dish: th * 0.25 };
    const u = clamp((t - tJ * 0.75) / (1 - tJ * 0.75), 0, 1);
    const wv = u < 0.2 ? lerp(seatW * 0.94, waist, u / 0.2) : lerp(waist, backTopW, Math.sin(Math.min(1, (u - 0.2) / 0.55) * Math.PI / 2));
    // truly rounded top corners: a quarter circle of radius rc in the back's own plane over the last rc of the spine
    const sTop = (1 - t) * total, e = Math.max(0, rc - sTop), cut = rc - Math.sqrt(Math.max(0, rc * rc - e * e));
    return { w: Math.max(wv * 0.3, wv - 2 * cut), th: th * 0.85, dish: th * lerp(0.3, 0.7, u) };
  };
  const rc = Math.min(backTopW * 0.2, backH * 0.3);
  const { geo, rings } = shellGeo(spine, sec, { across: 8, round: 4, samples: 52, cap: 0.15 });
  const shell = new THREE.Mesh(geo, hide);
  g.add(shell);
  // stitched seams down the back (centre and two sides), on both faces
  const m = rings[0].length, n1 = 8, kc = 4, sides = [Math.round(n1 / 2), 1, n1 - 1];
  const backRings = rings.slice(Math.floor(rings.length * tJ) + 1, rings.length - 1 - Math.ceil(rc / (total / 51)));   // seams stop where the corners round off
  for (const j of sides) for (const face of [0, 1]) {
    const k = face ? (n1 + kc + (n1 - j)) % m : j;
    const pts = backRings.map(r => r[k].clone());
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    g.add(tube(seamM, pts.map(p => p.clone().lerp(c, 0).add(new THREE.Vector3(0, 0, face ? -0.0012 : 0.0012))), 0.0018, { radial: 3 }));
  }
  // stretch the back so the shell's top lands exactly on h, then fit it into the footprint behind / above the base
  const parts = g.children.filter(c => c === shell || c.material === seamM);
  shell.geometry.computeBoundingBox();
  const kY = (h - yS) / Math.max(1e-6, shell.geometry.boundingBox.max.y - yS);
  const fit = new THREE.Matrix4().makeTranslation(0, yS, 0).multiply(new THREE.Matrix4().makeScale(1, kY, 1)).multiply(new THREE.Matrix4().makeTranslation(0, -yS, 0));
  for (const c of parts) { c.geometry.applyMatrix4(fit); c.geometry.computeBoundingBox(); }
  shell.geometry.computeVertexNormals();
  const sMin = Math.min(...parts.map(c => c.geometry.boundingBox.min.z)), baseMin = bounds(g.children[0]).min.z;
  const dz = baseMin <= -d / 2 + 1e-4 ? Math.max(0, -d / 2 - sMin) : -d / 2 - sMin;     // the shell's back fills any depth the star leaves
  for (const c of parts) c.position.z += dz;
  return g;
}

/* ================================================================== rattan bench (moved from extras.js) ==
   'classic' (default; the staging entry bench): exactly the old look — round legs, a woven slab and a seat pad.
   'apron' (owners'): a long low bench, square timber legs, woven rattan apron panels framed by thin rails on
   the sides and ends, a wood-edged woven top under a folded throw, open below for storage boxes. */
const RATTAN = { frame: '#b8925c', cushion: '#e9e4da', weave: '#c1a98e' };
register({
  type: 'rattan-bench', label: 'Rattan bench', category: 'Seating', size: { w: 1.2, d: 0.45, h: 0.45 }, mount: 'floor', colors: RATTAN,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), weaveC = chosen(opts, RATTAN, 'weave');
    if (opts.style !== 'apron') {
      g.add(...legs4(wood(opts.frame), w, d, h - 0.1, 0.035, 0.02, true));
      g.add(box(wicker(weaveC || opts.frame), w, 0.05, d, 0, h - 0.1, 0));
      g.add(rbox(fabric(opts.cushion), w - 0.04, 0.05, d - 0.04, 0.02, 0, h - 0.05, 0));
      return g;
    }
    const woodM = wood(opts.frame, { rough: 0.6 }), cane = caneMat(weaveC || RATTAN.weave), throwM = fabric(opts.cushion, { rough: 1 });
    const lw = clamp(Math.min(w, d) * 0.1, 0.025, 0.05), throwT = clamp(h * 0.06, 0.012, 0.035), topT = clamp(h * 0.065, 0.02, 0.04);
    const yTop = h - throwT - topT, apronH = clamp(h * 0.3, 0.06, 0.2), yAp = yTop - apronH, railH = clamp(apronH * 0.12, 0.008, 0.02);
    // legs run up to the top frame
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(soft(woodM, lw, yTop + 0.002, lw, 0.003, sx * (w / 2 - lw / 2), 0, sz * (d / 2 - lw / 2), 1));
    // top: wood edge frame round a woven panel
    g.add(soft(woodM, w, topT, d, Math.min(0.006, topT * 0.3), 0, yTop, 0, 1));
    g.add(block(cane, w - 2 * lw, 0.002, d - 2 * lw, 0, yTop + topT, 0));
    // apron: woven panels set just behind the leg faces, rails above and below
    const inset = 0.004;
    for (const sz of [-1, 1]) {
      g.add(block(cane, w - 2 * lw, apronH, 0.008, 0, yAp, sz * (d / 2 - inset - 0.004)));
      g.add(block(woodM, w - 2 * lw, railH, lw * 0.6, 0, yAp - railH * 0.5, sz * (d / 2 - lw * 0.3 - 0.001)));
    }
    for (const sx of [-1, 1]) {
      g.add(block(cane, 0.008, apronH, d - 2 * lw, sx * (w / 2 - inset - 0.004), yAp, 0));
      g.add(block(woodM, lw * 0.6, railH, d - 2 * lw, sx * (w / 2 - lw * 0.3 - 0.001), yAp - railH * 0.5, 0));
    }
    // a folded throw lying along the top, hanging a little over the front edge
    const tw = w * 0.86, td = d * 0.9;
    g.add(pad(throwM, tw, throwT, td, { r: throwT * 0.45, k: 2, mx: 3, mz: 2, crown: throwT * 0.15, pinch: 0.01 }, -w * 0.03, h - throwT, (d - td) / 2 - 0.001));
    return g;
  },
});

/* ================================================================== kids' chair (moved from extras.js) ==
   Plain solid-pine toddler chair: square legs, the back legs carry on up as posts joined by a flat top rail,
   a board seat with an apron under it and low side stretchers. */
const KIDS_CHAIR = { wood: '#d8bd94' };
register({
  type: 'kids-chair', label: "Kids' chair", category: 'Kids', size: { w: 0.3, d: 0.3, h: 0.55 }, mount: 'floor', colors: KIDS_CHAIR,
  build({ w, d, h }, opts) {
    const g = new THREE.Group(), woodM = wood(opts.wood, { rough: 0.55 });
    const p = clamp(Math.min(w, d) * 0.105, 0.016, 0.04), seatTop = clamp(h * 0.5, 0.1, 0.48), seatT = clamp(h * 0.035, 0.012, 0.024);
    const yS = seatTop - seatT, apH = clamp(h * 0.08, 0.02, 0.05), railH = clamp(h * 0.16, 0.03, 0.11), xL = w / 2 - p / 2, zL = d / 2 - p / 2;
    for (const sx of [-1, 1]) {
      g.add(soft(woodM, p, yS, p, 0.002, sx * xL, 0, zL, 1));                     // front legs stop under the seat
      g.add(soft(woodM, p, h, p, 0.002, sx * xL, 0, -zL, 1));                     // back legs run up as posts
    }
    g.add(soft(woodM, w, seatT, d - p * 0.5, Math.min(0.004, seatT * 0.3), 0, yS, p * 0.25, 1));
    for (const sz of [-1, 1]) g.add(block(woodM, w - 2 * p, apH, p * 0.6, 0, yS - apH, sz * (zL - p * 0.1)));
    for (const sx of [-1, 1]) g.add(block(woodM, p * 0.6, apH, d - 2 * p, sx * (xL - p * 0.1), yS - apH, 0));
    // back: flat top rail flush with the post tops, a slimmer rail lower down
    g.add(block(woodM, w - 2 * p + 0.002, railH, p * 0.6, 0, h - railH - 0.002, -zL));
    g.add(block(woodM, w - 2 * p + 0.002, railH * 0.45, p * 0.55, 0, lerp(seatTop, h - railH, 0.35), -zL));
    const ySt = clamp(h * 0.14, 0.03, 0.1);
    for (const sx of [-1, 1]) g.add(block(woodM, p * 0.6, p * 0.7, d - 2 * p, sx * xL, ySt, 0));
    return g;
  },
});
