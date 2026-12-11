// Kids: adjustable wooden high chair, balance bike, three-wheel scooter and the toddler trike-stroller (Hawthorne flyer p.4 / p.10).
// Builder convention (see catalog.js): origin at footprint centre, y = 0 at the base, front faces +Z, metres.
// The bike and scooter roll towards +Z, so their length is the DEPTH and the handlebar spans the WIDTH.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { register } from './catalog.js';
import { M, wood, metal, fabric, box, cyl, rod, rbox, sphere } from './parts.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- local helpers

function shade(hex, k) { const c = new THREE.Color(hex); c.multiplyScalar(k); return '#' + c.getHexString(); }
/** Light rounded box (300 triangles at seg 2). (x, z) centre, y bottom. */
function rb(mat, w, h, d, r, x = 0, y = 0, z = 0, seg = 2) {
  const rr = Math.max(0.0005, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, rr), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}
/** Round tube through points (smooth Catmull-Rom). */
function tube(mat, pts, r, seg = 16, radial = 8) {
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => V3(...p)), false, 'centripetal'), seg, r, radial, false), mat);
}
/** Cylinder with its axis along X (axles, hubs, grips), centred on (x, y, z). */
function xcyl(mat, r, len, x, y, z, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.rotation.z = Math.PI / 2; m.position.set(x, y, z);
  return m;
}
/** Solid of revolution about the X axis from a [radius, x] profile. */
function xlathe(mat, profile, seg = 28) {
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(Math.max(1e-5, p[0]), p[1])), seg), mat);
  m.rotation.z = -Math.PI / 2;
  return m;
}
/** Closed shape from polygon corners [x, y, fillet]. */
function filletShape(pts) {
  const n = pts.length, shape = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const [x, y, r = 0] = pts[i], [px, py] = pts[(i + n - 1) % n], [nx, ny] = pts[(i + 1) % n];
    const d1 = Math.hypot(x - px, y - py), d2 = Math.hypot(nx - x, ny - y), rr = Math.min(r, d1 * 0.45, d2 * 0.45);
    const ax = x + ((px - x) / d1) * rr, ay = y + ((py - y) / d1) * rr, bx = x + ((nx - x) / d2) * rr, by = y + ((ny - y) / d2) * rr;
    if (i === 0) shape.moveTo(ax, ay); else shape.lineTo(ax, ay);
    if (rr > 1e-5) shape.quadraticCurveTo(x, y, bx, by);
  }
  shape.closePath();
  return shape;
}
/** Extrusion of a filleted polygon along its local +Z, with softly eased edges. */
function plate(pts, thick, bevel = 0.002) {
  const b = Math.min(bevel, thick / 2 - 1e-4);
  const g = new THREE.ExtrudeGeometry(filletShape(pts), { depth: thick - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, steps: 1, curveSegments: 6 });
  g.translate(0, 0, b);
  return g;
}

// ---------------------------------------------------------------- high chair

/** Tripp-Trapp-style chair: two L-shaped side frames (floor runner + back-leaning upright), sliding seat and foot plates, two curved back rails. */
function buildHighChair({ w, d, h }, o) {
  const g = new THREE.Group();
  const beech = wood(o.wood, { rough: 0.5 }), steel = metal('steel');
  const t = clamp(w * 0.066, 0.014, 0.04);                    // side frame thickness
  const beta = Math.atan2(d * 0.6, h), s = Math.tan(beta);    // uprights lean back: top sits 60 % of the depth behind the toe
  const rh = clamp(h * 0.058, 0.02, 0.06);                    // runner height
  const wp = clamp(h * 0.062, 0.022, 0.065), uw = wp / Math.cos(beta);   // upright width: across the grain / measured horizontally
  const zf = d / 2, zb = -d / 2, Lf = h / Math.cos(beta);
  const zc = y => zf - uw / 2 - s * y;                        // centre line of the upright at height y
  const inner = w - 2 * t;                                    // clear width between the frames
  // upright, modelled along its own length so the grain runs with it; ends are cut level with the floor and the top
  const ax = V3(0, Math.cos(beta), -Math.sin(beta)), px = V3(0, Math.sin(beta), Math.cos(beta));
  const upright = plate([[0, 0, 0.004], [uw * Math.sin(beta), -wp, 0.004], [Lf + uw * Math.sin(beta), -wp, wp * 0.3], [Lf, 0, wp * 0.3]], t);
  upright.applyMatrix4(new THREE.Matrix4().makeBasis(ax, px, V3(1, 0, 0)));
  const runner = plate([[zb, 0, rh * 0.2], [zf - uw + 0.003, 0, 0], [zf - uw + 0.003 - s * rh, rh, 0], [zb, rh, rh * 0.55]], t);
  runner.applyMatrix4(new THREE.Matrix4().makeBasis(V3(0, 0, 1), V3(0, 1, 0), V3(-1, 0, 0)));
  for (const sx of [-1, 1]) {
    const x0 = sx * (w / 2 - t / 2);
    const u = new THREE.Mesh(upright, beech); u.position.set(x0 - t / 2, 0, zf); g.add(u);
    const r = new THREE.Mesh(runner, beech); r.position.set(x0 + t / 2, 0, 0); g.add(r);
  }
  // seat and foot plates slide in grooves in the uprights and cantilever forward
  const slot = Math.min(0.006, t * 0.3), pt = clamp(h * 0.016, 0.008, 0.016), pw = inner + 2 * slot;
  const slabAt = (y, zBack, zFront, rFront) => {
    const dz = zFront - zBack;
    const geo = plate([[-pw / 2, 0, 0.006], [pw / 2, 0, 0.006], [pw / 2, dz, rFront], [-pw / 2, dz, rFront]], pt);
    geo.rotateX(Math.PI / 2);                               // outline y -> +z, thickness downwards
    const m = new THREE.Mesh(geo, beech); m.position.set(0, y, zBack); return m;
  };
  const ys = h * 0.63, yf = h * 0.34, sd = d * 0.5, fd = d * 0.56;
  g.add(slabAt(ys, zc(ys) - sd * 0.42, Math.min(zf, zc(ys) + sd * 0.58), sd * 0.16));
  g.add(slabAt(yf, zc(yf) - fd * 0.48, Math.min(zf, zc(yf) + fd * 0.52), fd * 0.14));
  // curved back rails between the tops of the uprights, bowed away from the child
  const bh = clamp(h * 0.085, 0.03, 0.09), bt = clamp(w * 0.03, 0.008, 0.016), sag = inner * 0.09, n = 12;
  const front = [], back = [];
  for (let i = 0; i <= n; i++) { const u = (i / n) * 2 - 1, x = u * pw / 2, y = sag * (1 - u * u); front.push([x, y - bt / 2]); back.unshift([x, y + bt / 2]); }
  const railGeo = new THREE.ExtrudeGeometry(new THREE.Shape([...front, ...back].map(p => new THREE.Vector2(p[0], p[1]))), { depth: bh - 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelOffset: -0.002, bevelSegments: 2 });
  railGeo.translate(0, 0, 0.002); railGeo.rotateX(-Math.PI / 2);   // outline y -> -z (bowed back), height upwards
  for (const yy of [h - bh - h * 0.03, h - 2 * bh - h * 0.095]) {
    const m = new THREE.Mesh(railGeo, beech); m.position.set(0, yy, zc(yy + bh / 2) + bt * 0.2); m.rotation.x = -beta * 0.6; g.add(m);
  }
  // threaded steel tie rods with barrel nuts, and a wooden stretcher between the runners
  for (const yy of [ys - h * 0.07, yf - h * 0.07]) {
    g.add(rod(steel, clamp(t * 0.14, 0.002, 0.005), [-(w / 2 - t * 0.5), yy, zc(yy)], [w / 2 - t * 0.5, yy, zc(yy)], 8));
    for (const sx of [-1, 1]) g.add(xcyl(steel, clamp(t * 0.26, 0.004, 0.009), 0.003, sx * (w / 2 + 0.0005), yy, zc(yy), 12));
  }
  g.add(rb(beech, inner + 2 * slot, rh * 0.72, clamp(d * 0.05, 0.012, 0.03), 0.004, 0, rh * 0.14, zb + d * 0.11));
  return g;
}

// ---------------------------------------------------------------- wheels

/** Moulded mag wheel with a foam / rubber tyre, in the YZ plane (axle along X), centred on the origin. */
function magWheel(R, tw, tyreMat, rimMat, capMat, spokes = 5, seg = 32) {
  const g = new THREE.Group();
  const tr = tw / 2;
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(R - tr, tr, seg > 24 ? 10 : 8, seg), tyreMat); tyre.rotation.y = Math.PI / 2; g.add(tyre);
  const rr = R - tw * 0.98;                                                   // rim seat
  g.add(xlathe(rimMat, [[rr - tw * 0.2, -tw * 0.36], [rr + tw * 0.1, -tw * 0.4], [rr + tw * 0.16, 0], [rr + tw * 0.1, tw * 0.4], [rr - tw * 0.2, tw * 0.36], [rr - tw * 0.3, 0], [rr - tw * 0.2, -tw * 0.36]], seg));
  const hubR = R * 0.2;
  g.add(xlathe(rimMat, [[0, -tw * 0.5], [hubR * 0.7, -tw * 0.5], [hubR, -tw * 0.3], [hubR, tw * 0.3], [hubR * 0.7, tw * 0.5], [0, tw * 0.5]], 18));
  for (let i = 0; i < spokes; i++) {                                           // tapered blade spokes
    const a = (i / spokes) * Math.PI * 2, len = rr - tw * 0.2 - hubR * 0.8;
    const sp = new THREE.Mesh(new RoundedBoxGeometry(tw * 0.34, len, R * 0.2, 1, tw * 0.12), rimMat);
    const pivot = new THREE.Group(); pivot.rotation.x = a; sp.position.y = hubR * 0.8 + len / 2; pivot.add(sp); g.add(pivot);
  }
  for (const sx of [-1, 1]) g.add(xcyl(capMat, R * 0.055, tw * 0.12, sx * tw * 0.56, 0, 0, 10));   // axle nuts
  return g;
}

// ---------------------------------------------------------------- balance bike

function buildBalanceBike({ w, d, h }, o) {
  const g = new THREE.Group();
  const paint = M(o.frame, { rough: 0.34, metal: 0.25 }), black = M('#1a1a1c', { rough: 0.55 }), rubber = M('#131313', { rough: 0.95 }), steel = metal('steel');
  const R = clamp(Math.min(d * 0.18, h * 0.29), 0.03, 0.4);          // 12 in wheels at the default size
  const tw = R * 0.3, fx = tw / 2 + R * 0.07;                         // tyre width; half spacing of fork blades / stays
  const zF = d / 2 - R, zR = -d / 2 + R;
  for (const z of [zF, zR]) { const wh = magWheel(R, tw, rubber, black, steel); wh.position.set(0, R, z); g.add(wh); }
  // steering axis leans back 18 deg and passes through the front axle
  const th = 0.31, up = V3(0, Math.cos(th), -Math.sin(th)), axle = V3(0, R, zF);
  const P = k => axle.clone().addScaledVector(up, k).toArray();
  const tr = clamp(R * 0.1, 0.006, 0.03);                             // frame tube radius
  const kCrown = R + tw * 0.5 + tr * 1.2, kHead = kCrown + clamp(h * 0.16, 0.02, 0.2), kTop = (h - tr * 1.36 - R) / Math.cos(th);
  for (const sx of [-1, 1]) {                                          // fork blades with dropouts
    g.add(rod(paint, tr * 0.72, [sx * fx, R, zF], [sx * fx, ...P(kCrown).slice(1)], 8));
    g.add(xcyl(paint, tr * 1.15, tr * 0.7, sx * fx, R, zF, 10));
  }
  g.add(rod(paint, tr * 0.9, [-fx - tr * 0.6, ...P(kCrown).slice(1)], [fx + tr * 0.6, ...P(kCrown).slice(1)], 8));   // fork crown
  g.add(rod(paint, tr * 1.28, P(kCrown + tr * 0.6), P(kHead), 12));                                                   // head tube
  g.add(rod(steel, tr * 1.36, P(kHead), P(kHead + tr * 0.9), 12));                                                    // headset clamp
  g.add(rod(black, tr * 0.8, P(kHead + tr * 0.8), P(kTop), 10));                                                      // steerer / stem
  // handlebar: straight bar, foam pad, rubber grips with flanged ends
  const bar = P(kTop), by = bar[1], bz = bar[2];
  g.add(xcyl(black, tr * 0.72, w * 0.96, 0, by, bz, 10));
  g.add(xcyl(M('#222224', { rough: 0.9 }), tr * 1.5, w * 0.34, 0, by, bz, 14));
  for (const sx of [-1, 1]) { g.add(xcyl(rubber, tr * 1.05, w * 0.22, sx * w * 0.385, by, bz, 12)); g.add(xcyl(rubber, tr * 1.35, w * 0.02, sx * w * 0.49, by, bz, 12)); }
  // frame: one beam sweeping from the head tube down to the seat cluster, twin stays on to the rear axle
  const head = P((kCrown + kHead) / 2 + tr * 0.5), J = [0, R * 1.22, lerp(zR, zF, 0.36)];
  g.add(tube(paint, [head, [0, lerp(head[1], J[1], 0.5), lerp(head[2], J[2], 0.5)], J], tr * 1.3, 14, 10));   // Strider-style straight main tube
  for (const sx of [-1, 1]) {
    g.add(tube(paint, [J, [sx * fx * 0.8, lerp(J[1], R, 0.45), lerp(J[2], zR, 0.5)], [sx * fx, R, zR]], tr * 0.8, 10, 8));
    g.add(xcyl(paint, tr * 1.15, tr * 0.7, sx * fx, R, zR, 10));
    g.add(rb(M('#2a2a2c', { rough: 0.9 }), tr * 1.6, tr * 0.7, R * 0.42, tr * 0.3, sx * (fx + tr * 0.5), R * 1.02, lerp(J[2], zR, 0.62), 1));   // integrated footrests
  }
  // seat tube, quick-release clamp, post and saddle
  const seatDir = V3(0, Math.cos(0.2), -Math.sin(0.2)), Jv = V3(...J), ySaddle = clamp(h * 0.68, R * 1.5, h - 0.02);
  const clampPt = Jv.clone().addScaledVector(seatDir, R * 0.5), top = Jv.clone().addScaledVector(seatDir, (ySaddle - J[1]) / Math.cos(0.2));
  g.add(rod(paint, tr * 1.1, Jv.clone().addScaledVector(seatDir, -tr).toArray(), clampPt.toArray(), 10));
  g.add(rod(steel, tr * 1.3, clampPt.toArray(), clampPt.clone().addScaledVector(seatDir, tr * 0.9).toArray(), 10));
  g.add(rod(black, tr * 0.78, clampPt.toArray(), top.toArray(), 8));
  const saddle = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), M('#161617', { rough: 0.7 }));
  saddle.scale.set(R * 0.3, R * 0.11, R * 0.62); saddle.position.set(0, top.y + R * 0.06, top.z + R * 0.1); saddle.rotation.x = 0.06; g.add(saddle);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), M('#161617', { rough: 0.7 }));
  nose.scale.set(R * 0.17, R * 0.095, R * 0.4); nose.position.set(0, top.y + R * 0.055, top.z + R * 0.5); g.add(nose);
  return g;
}

// ---------------------------------------------------------------- scooter

function buildScooter({ w, d, h }, o) {
  const g = new THREE.Group();
  const body = M(o.body, { rough: 0.42 }), dark = M('#33363b', { rough: 0.6 }), alu = o.stem ? M(o.stem, { rough: 0.3, metal: 0.55 }) : M('#c9ccd1', { rough: 0.32, metal: 0.85 });
  // opts.stem: anodised column colour (default bare aluminium); opts.wheel: PU wheel colour (translucent look); opts.grip: grip colour
  const tyre = o.wheel ? M(o.wheel, { rough: 0.22, clearcoat: 0.6, clearcoatRough: 0.2 }) : M(shade(o.body, 1.12), { rough: 0.3 }), grip = M(o.grip || shade(o.body, 0.85), { rough: 0.85 });
  const Rf = clamp(Math.min(d * 0.105, h * 0.09), 0.012, 0.12), Rr = Rf * 0.74;          // front pair, single rear
  const wt = Rf * 0.42, wtr = Rf * 0.6;
  const zF = d / 2 - Rf, zR = -d / 2 + Rr + Rf * 0.12;
  const wheel = (R, t) => {
    const k = new THREE.Group();
    k.add(xlathe(tyre, [[R * 0.5, -t / 2], [R * 0.86, -t / 2], [R, -t * 0.22], [R, t * 0.22], [R * 0.86, t / 2], [R * 0.5, t / 2]], 24));
    k.add(xlathe(dark, [[0, -t * 0.56], [R * 0.42, -t * 0.56], [R * 0.56, -t * 0.4], [R * 0.56, t * 0.4], [R * 0.42, t * 0.56], [0, t * 0.56]], 16));
    k.add(xcyl(alu, R * 0.14, t * 1.24, 0, 0, 0, 8));
    return k;
  };
  const xw = w / 2 - wt * 0.62;
  for (const sx of [-1, 1]) { const k = wheel(Rf, wt); k.position.set(sx * xw, Rf, zF); g.add(k); }
  const rear = wheel(Rr, wtr); rear.position.set(0, Rr, zR); g.add(rear);
  // lean-to-steer front truck
  g.add(rb(dark, 2 * xw - wt * 1.2, Rf * 0.5, Rf * 0.62, Rf * 0.14, 0, Rf * 0.75, zF, 2));
  // low deck: moulded platform tapering to the tail, with a grip insert
  const dy = Rf * 1.08, dt = clamp(Rf * 0.34, 0.006, 0.03), dw = clamp(w * 0.44, 0.03, 2 * xw - wt * 1.5), z0 = zR + Rr * 0.9, z1 = zF - Rf * 0.5, dl = z1 - z0;
  const deck = plate([[-dw * 0.36, 0, dw * 0.3], [dw * 0.36, 0, dw * 0.3], [dw * 0.5, dl * 0.45, dl * 0.2], [dw * 0.46, dl, dw * 0.3], [-dw * 0.46, dl, dw * 0.3], [-dw * 0.5, dl * 0.45, dl * 0.2]], dt, dt * 0.25);
  deck.rotateX(Math.PI / 2);
  const dm = new THREE.Mesh(deck, body); dm.position.set(0, dy, z0); g.add(dm);
  const pad = plate([[-dw * 0.26, dl * 0.08, dw * 0.2], [dw * 0.26, dl * 0.08, dw * 0.2], [dw * 0.36, dl * 0.45, dl * 0.15], [dw * 0.33, dl * 0.8, dw * 0.2], [-dw * 0.33, dl * 0.8, dw * 0.2], [-dw * 0.36, dl * 0.45, dl * 0.15]], 0.0016, 0.0005);
  pad.rotateX(Math.PI / 2);
  const pm = new THREE.Mesh(pad, M(shade(o.body, 0.5), { rough: 0.95 })); pm.position.set(0, dy + 0.0014, z0); g.add(pm);
  // tail: stays to the rear axle and the step-on brake fender
  for (const sx of [-1, 1]) g.add(rb(body, dt * 0.7, dt * 1.1, Rr * 1.5, dt * 0.25, sx * (wtr * 0.5 + dt * 0.55), Rr - dt * 0.4, zR + Rr * 0.45, 1));
  const fender = new THREE.Mesh(new THREE.CylinderGeometry(Rr * 1.22, Rr * 1.22, wtr * 1.5, 14, 1, true, 1.25, 2.0), M(o.body, { rough: 0.42, side: THREE.DoubleSide }));
  fender.rotation.z = Math.PI / 2; fender.position.set(0, Rr, zR); g.add(fender);                   // arc from over the wheel round to the tail
  // neck and steering column, raked back a touch
  const rake = 0.05, cz = zF - Rf * 0.25, colR = clamp(Rf * 0.21, 0.004, 0.02), yTop = h - colR * 1.76;
  const at = y => [0, y, cz - (y - dy) * Math.tan(rake)];
  g.add(rb(body, dw * 0.62, Rf * 0.9, Rf * 1.5, Rf * 0.25, 0, dy - dt * 0.5, cz - Rf * 0.2, 2));
  g.add(rod(body, colR * 1.9, at(dy + Rf * 0.3), at(dy + Rf * 1.6), 12));
  const mid = lerp(dy, yTop, 0.56);
  g.add(rod(alu, colR * 1.18, at(dy + Rf * 1.5), at(mid), 12));
  g.add(rod(body, colR * 1.6, at(mid - colR * 1.2), at(mid + colR * 2.2), 12));                    // height clamp collar
  g.add(rod(alu, colR, at(mid), at(yTop), 10));
  // T-bar with grips
  const [, ty, tz] = at(yTop);
  g.add(rb(body, colR * 3.4, colR * 3, colR * 3, colR, 0, ty - colR * 1.5, tz, 1));
  g.add(xcyl(alu, colR * 0.9, w * 0.7, 0, ty, tz, 10));
  for (const sx of [-1, 1]) { g.add(xcyl(grip, colR * 1.35, w * 0.27, sx * w * 0.355, ty, tz, 12)); g.add(xcyl(grip, colR * 1.75, w * 0.02, sx * w * 0.49, ty, tz, 12)); }
  return g;
}

// ---------------------------------------------------------------- trike-stroller (moved from extras.js)

/** Doona Liki-style folding trike: one pedal front wheel on a curved swan-neck fork, two small rear wheels, a padded bucket
 *  seat inside a looping safety arc, and a single telescopic push bar rising behind to a T handle. Rolls towards +Z. */
function buildTrike({ w, d, h }, o) {
  const g = new THREE.Group();
  const frame = M(o.frame, { rough: 0.45, metal: 0.35 }), shell = M(shade(o.frame, 0.8), { rough: 0.6 }), pad = fabric(o.fabric, { rough: 0.95 });
  const rubber = M(o.tyre || '#1e1e1e', { rough: 0.92 }), rim = M(shade(o.frame, 0.75), { rough: 0.5 }), steel = metal('steel');
  const Rf = clamp(Math.min(h * 0.1, d * 0.11), 0.04, 0.14), Rr = Rf * 0.66, tw = Rf * 0.42, twr = Rr * 0.55;
  const zF = d / 2 - Rf, zR = -d / 2 + d * 0.27, xr = w / 2 - twr / 2;
  const fw = magWheel(Rf, tw, rubber, rim, steel, 6, 24); fw.position.set(0, Rf, zF); g.add(fw);
  for (const sx of [-1, 1]) {
    const rw = magWheel(Rr, twr, rubber, rim, steel, 5, 20); rw.position.set(sx * xr, Rr, zR); g.add(rw);
    g.add(xcyl(M('#d8342c', { rough: 0.4 }), Rf * 0.17, 0.003, sx * (tw * 0.6 + 0.002), Rf, zF, 14));   // red / yellow hub reflectors
    g.add(xcyl(M('#f2c230', { rough: 0.4 }), Rf * 0.09, 0.004, sx * (tw * 0.6 + 0.003), Rf, zF, 10));
  }
  const tr = clamp(h * 0.016, 0.008, 0.022);
  // pedals on the front axle
  for (const sx of [-1, 1]) {
    const x = sx * (tw * 0.6 + tr * 1.2), a = sx > 0 ? 0.9 : 0.9 + Math.PI, L = Rf * 0.5, px = [x, Rf + Math.sin(a) * L, zF + Math.cos(a) * L];
    g.add(rod(frame, tr * 0.45, [x, Rf, zF], px, 8));
    g.add(box(M('#2a2a2c', { rough: 0.8 }), Rf * 0.4, tr * 0.9, Rf * 0.28, x + sx * Rf * 0.2, px[1] - tr * 0.45, px[2]));
  }
  // fork blades and the swan neck rising to the safety arc
  const crown = [0, Rf * 2.15, zF - Rf * 0.22];
  for (const sx of [-1, 1]) g.add(tube(frame, [[sx * (tw * 0.6 + tr * 0.6), Rf, zF], [sx * (tw * 0.6 + tr * 0.6), Rf * 1.7, zF - Rf * 0.1], [sx * tr, crown[1], crown[2]]], tr * 0.7, 10, 8));
  const yArc = h * 0.545, ys = h * 0.33, zs = lerp(zR, zF, 0.28), sdp = d * 0.3, sw = Math.min(w * 0.64, 0.34);
  const arcF = [0, yArc, zs + sdp * 0.78];
  g.add(tube(frame, [crown, [0, lerp(crown[1], yArc, 0.45), crown[2] + Rf * 0.05], [0, lerp(crown[1], yArc, 0.85), arcF[2] + Rf * 0.25], arcF], tr * 1.25, 16, 10));
  // safety arc: a U from one side of the seat, round the front, to the other
  const arc = []; for (let i = 0; i <= 10; i++) { const t = (i / 10) * Math.PI; arc.push([Math.cos(t) * sw * 0.62, yArc - Math.sin(t) * 0.0 + Math.sin(t) * h * 0.012, zs - sdp * 0.15 + Math.sin(t) * (sdp * 0.93)]); }
  g.add(tube(frame, arc, tr * 0.85, 24, 8));
  for (const sx of [-1, 1]) g.add(rod(frame, tr * 0.7, [sx * sw * 0.62, yArc, zs - sdp * 0.15], [sx * sw * 0.5, ys + 0.04, zs - sdp * 0.2], 8));
  // main beam: crown down under the seat and back to the rear axle housing
  const under = [0, Math.max(Rr * 2.2, ys - h * 0.12), zs];
  g.add(tube(frame, [crown, [0, lerp(crown[1], under[1], 0.6), lerp(crown[2], zs, 0.5)], under, [0, Rr * 1.5, lerp(zs, zR, 0.7)], [0, Rr * 1.25, zR]], tr * 1.35, 18, 10));
  g.add(xcyl(frame, tr * 0.75, 2 * xr, 0, Rr, zR, 10));                                                     // rear axle
  g.add(rb(shell, sw * 0.5, Rr * 0.7, Rr * 1.4, Rr * 0.2, 0, Rr * 0.85, zR, 1));                         // axle housing
  g.add(rb(shell, sw * 0.55, tr * 0.9, Rf * 1.1, tr * 0.4, 0, Rf * 1.95, zF - Rf * 0.9, 1));             // folding footrest
  // bucket seat: dark shell with the olive pad, a tall reclined back and side wings
  const seatBase = new THREE.Group(); seatBase.position.set(0, ys, zs); g.add(seatBase);
  seatBase.add(rb(shell, sw, h * 0.03, sdp, 0.012, 0, -h * 0.03, 0, 1));
  seatBase.add(rb(pad, sw * 0.9, h * 0.05, sdp * 0.95, 0.02, 0, -h * 0.005, sdp * 0.02, 2));
  const back = new THREE.Group(); back.position.set(0, 0, -sdp / 2); back.rotation.x = -0.28; seatBase.add(back);
  const bh = h * 0.4;
  back.add(rb(shell, sw, bh, h * 0.025, 0.014, 0, 0, -h * 0.02, 1));
  back.add(rb(pad, sw * 0.86, bh * 0.92, h * 0.05, 0.022, 0, h * 0.02, h * 0.012, 2));
  for (const sx of [-1, 1]) {
    back.add(rb(pad, sw * 0.12, bh * 0.55, sdp * 0.5, 0.02, sx * sw * 0.44, h * 0.02, sdp * 0.22, 2));     // side wings
  }
  // telescopic push bar and T handle
  const yb = h - Math.max(0.012, tr * 1.1), zb = -d / 2 + tr * 1.1;
  const p0 = [0, ys + h * 0.02, zs - sdp / 2 - h * 0.05];
  g.add(rod(frame, tr * 0.95, p0, [0, lerp(p0[1], yb, 0.55), lerp(p0[2], zb, 0.55)], 12));
  g.add(rod(M(shade(o.frame, 1.15), { rough: 0.35, metal: 0.6 }), tr * 0.72, [0, lerp(p0[1], yb, 0.5), lerp(p0[2], zb, 0.5)], [0, yb, zb], 10));
  g.add(rod(frame, tr * 0.95, under, p0, 10));
  g.add(xcyl(frame, tr * 0.9, w * 0.34, 0, yb, zb, 10));
  for (const sx of [-1, 1]) g.add(xcyl(M('#1a1a1a', { rough: 0.9 }), tr * 1.15, w * 0.12, sx * w * 0.12, yb, zb, 12));
  return g;
}

/** The old generic pushchair (kept as style 'pram'). */
function buildPram(s, o) {
  const f = M(o.frame, { rough: 0.4, metal: 0.6 }), fb = fabric(o.fabric), g = new THREE.Group();
  for (const x of [-1, 1]) {
    for (const z of [-0.35, 0.38]) { const wl = cyl(M('#1a1a1a'), z < 0 ? 0.14 : 0.1, 0.045, 0, 0, 0); wl.rotation.z = Math.PI / 2; wl.position.set(x * (s.w / 2 - 0.03), z < 0 ? 0.14 : 0.1, z * s.d); g.add(wl); }
    g.add(rod(f, 0.012, [x * (s.w / 2 - 0.06), 0.14, -0.35 * s.d], [x * (s.w / 2 - 0.08), s.h - 0.02, -s.d / 2 + 0.02]), rod(f, 0.012, [x * (s.w / 2 - 0.06), 0.1, 0.38 * s.d], [x * (s.w / 2 - 0.08), s.h * 0.55, -0.1 * s.d]));
  }
  g.add(rod(f, 0.014, [-(s.w / 2 - 0.08), s.h - 0.02, -s.d / 2 + 0.02], [s.w / 2 - 0.08, s.h - 0.02, -s.d / 2 + 0.02]));
  g.add(rbox(fb, s.w * 0.62, 0.3, s.d * 0.42, 0.05, 0, s.h * 0.38, 0.02));
  const back = rbox(fb, s.w * 0.62, s.h * 0.4, 0.07, 0.03, 0, s.h * 0.5, -s.d * 0.2); back.rotation.x = -0.3; g.add(back);
  g.add(sphere(fb, s.w * 0.33, 0, s.h * 0.62, -s.d * 0.12, 0.8));
  g.add(box(fb, s.w * 0.6, 0.12, s.d * 0.4, 0, 0.2, 0));
  return g;
}

// ---------------------------------------------------------------- registry

register({ type: 'high-chair', label: 'Wooden high chair', category: 'Kids', mount: 'floor', size: { w: 0.46, d: 0.49, h: 0.79 }, colors: { wood: '#d8bd94' }, build: buildHighChair });
register({ type: 'balance-bike', label: 'Balance bike', category: 'Kids', mount: 'floor', size: { w: 0.4, d: 0.85, h: 0.56 }, colors: { frame: '#e8621a' }, build: buildBalanceBike });
register({ type: 'scooter', label: 'Kids scooter', category: 'Kids', mount: 'floor', size: { w: 0.26, d: 0.56, h: 0.68 }, colors: { body: '#2f6fd0' }, build: buildScooter });
register({ type: 'stroller', label: 'Trike stroller', category: 'Kids', mount: 'floor', size: { w: 0.5, d: 0.935, h: 1.024 }, colors: { fabric: '#6b6a52', frame: '#3a3c3e' }, options: { style: ['trike', 'pram'] }, build: (s, o) => (o.style === 'pram' ? buildPram(s, { ...o, fabric: o.fabric, frame: o.frame }) : buildTrike(s, o)) });
