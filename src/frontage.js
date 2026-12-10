// Driveway and street frontage, measured on the listing photos (site.json motorCourt and street; data/NOTES.md "Driveway and
// street"). The driveway belongs to the lot and is always drawn (site.js); the gravel shoulder, the asphalt and the rock bed
// belong to the surroundings and hide with "Trees and surroundings" (scenery.js).
import * as THREE from 'three';

const P = (x, y, z) => new THREE.Vector3(x, z, -y);      // plan (x, y, height) -> three.js world
const clamp01 = t => Math.max(0, Math.min(1, t));
const HAS_DOM = () => typeof document !== 'undefined';
function rnd(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Driveway surface height (above the main floor) at plan y: it falls from the street lip to the trench drain at the garage. */
export function drivewayZ(mc, y) {
  const g = mc?.grade; if (!g) return mc?.elevation ?? 0;
  return g.z[0] + (g.z[1] - g.z[0]) * clamp01((y - g.y[0]) / (g.y[1] - g.y[0]));
}

/** Street-frontage surface height at plan y (gravel shoulder, crowned asphalt, far shoulder); null outside the frontage band. */
export function streetZ(site, y) {
  const s = site?.street; if (!s) return null;
  const sh = s.shoulder, a = s.asphalt, f = s.farShoulder;
  if (y > sh.y[1] || y < f.y[0]) return null;
  if (y >= sh.y[0]) return sh.z[0] + (sh.z[1] - sh.z[0]) * (y - sh.y[0]) / (sh.y[1] - sh.y[0]);
  if (y >= a.y[0]) { const mid = (a.y[0] + a.y[1]) / 2, half = (a.y[1] - a.y[0]) / 2, q = (y - mid) / half; return a.edgeZ + (a.crownZ - a.edgeZ) * (1 - q * q); }
  return f.z;
}

// ---------------------------------------------------------------------------------------------------------------------------
// canvas textures (browser only)

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texOf(c, srgb, repeat) {
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / repeat, 1 / repeat); }
  return t;
}
// Dots are blended straight into the pixel buffer: one getImageData/putImageData instead of tens of thousands of fillRect calls (~10x faster).
function speckle(g, w, h, n, r, a, light = 0.5, s0 = 0.6, s1 = 2.2) {
  const W = g.canvas.width, H = g.canvas.height, img = g.getImageData(0, 0, W, H), d = img.data;
  for (let i = 0; i < n; i++) { const v = r() < light ? 255 : 0; let al = r() * a; const sz = s0 + r() * (s1 - s0), x = r() * w, y = r() * h;
    const q = Math.max(1, Math.round(sz)); if (sz < 1) al *= sz * sz;
    for (let yy = y | 0, ye = Math.min(H, (y | 0) + q); yy < ye; yy++) for (let xx = x | 0, xe = Math.min(W, (x | 0) + q); xx < xe; xx++) { const k = (yy * W + xx) * 4; d[k] += (v - d[k]) * al; d[k + 1] += (v - d[k + 1]) * al; d[k + 2] += (v - d[k + 2]) * al; } }
  g.putImageData(img, 0, 0);
}

/** The driveway as one picture over its bounding box: broom finish, diamond score joints, trench drain, grate, tree well, lip. */
function drivewayMaps(mc, box, ppm) {
  const [x0, y0, x1, y1] = box, W = Math.round((x1 - x0) * ppm), H = Math.round((y1 - y0) * ppm);
  const c = canvas(W, H), b = canvas(W, H), g = c.getContext('2d'), h = b.getContext('2d'), r = rnd(1046);
  const X = x => (x - x0) * ppm, Y = y => (y1 - y) * ppm;            // canvas rows run from the garage (top) to the street
  g.fillStyle = mc.color || '#b7b4ad'; g.fillRect(0, 0, W, H); h.fillStyle = '#808080'; h.fillRect(0, 0, W, H);
  // slow mottling and broom strokes across the slope
  for (let i = 0; i < 60; i++) { const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1), v = r() < 0.5 ? 0 : 255; g.save(); g.translate(r() * W, r() * H); g.scale(ppm * (0.4 + r() * 1.2), ppm * (0.3 + r() * 0.8)); gr.addColorStop(0, `rgba(${v},${v},${v},0.06)`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore(); }
  for (let y = 0; y < H; y += 1.5) { const a = 0.025 + r() * 0.04, v = r() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(0, y, W, 0.8); h.fillStyle = `rgba(${v},${v},${v},${a * 2.5})`; h.fillRect(0, y, W, 0.8); }
  speckle(g, W, H, W * H / 18, r, 0.12); speckle(h, W, H, W * H / 10, r, 0.35);
  // score joints: lines u + v = n and u - v = n in lattice units, intersections at integer and half-integer points
  const j = mc.joints;
  if (j) {
    const [ox, oy] = j.origin, line = (sx, sy, ex, ey) => { for (const [ctx, col, w] of [[g, 'rgba(70,66,60,0.55)', 1.6], [h, 'rgba(0,0,0,0.9)', 2.2]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(X(sx), Y(sy)); ctx.lineTo(X(ex), Y(ey)); ctx.stroke(); } };
    const span = Math.ceil(Math.max(x1 - x0, y1 - y0) / Math.min(j.dx, j.dy)) + 3;
    for (let n = -span * 2; n <= span * 2; n++) {
      // u + v = n: from (u, v) = (n + t, -t); u - v = n: (n + t, t)
      const L = span * 2;
      line(ox + (n - L) * j.dx, oy + L * j.dy, ox + (n + L) * j.dx, oy - L * j.dy);
      line(ox + (n - L) * j.dx, oy - L * j.dy, ox + (n + L) * j.dx, oy + L * j.dy);
    }
    for (let a = -span; a <= span; a++) for (let k = -span; k <= span; k++) for (const half of [0, 0.5]) {   // small pale caps where joints cross (photo 03)
      const x = ox + (a + half) * j.dx, y = oy + (k + half) * j.dy; if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      g.fillStyle = 'rgba(232,228,218,0.85)'; g.beginPath(); g.arc(X(x), Y(y), 0.035 * ppm, 0, 7); g.fill();
    }
  }
  for (const d of mc.drains || []) {
    if (d.kind === 'trench') {
      const [ax, ay] = d.from, [bx, by] = d.to, w = d.w * ppm;
      g.fillStyle = '#2a2a29'; g.fillRect(X(ax), Y(ay) - w / 2, X(bx) - X(ax), w);
      g.fillStyle = 'rgba(150,150,145,0.55)'; for (let x = X(ax) + 2; x < X(bx); x += 0.05 * ppm) g.fillRect(x, Y(ay) - w / 2 + 1, 0.012 * ppm, w - 2);
      h.fillStyle = '#000'; h.fillRect(X(ax), Y(ay) - w / 2, X(bx) - X(ax), w);
    } else if (d.kind === 'grate') {
      const [gx0, gy0, gx1, gy1] = d.rect;
      g.fillStyle = '#353331'; g.fillRect(X(gx0), Y(gy1), X(gx1) - X(gx0), Y(gy0) - Y(gy1));
      g.fillStyle = 'rgba(20,20,20,0.9)'; for (let y = Y(gy1) + 3; y < Y(gy0) - 2; y += 0.04 * ppm) g.fillRect(X(gx0) + 3, y, X(gx1) - X(gx0) - 6, 0.018 * ppm);
      h.fillStyle = '#202020'; h.fillRect(X(gx0), Y(gy1), X(gx1) - X(gx0), Y(gy0) - Y(gy1));
    }
  }
  if (mc.treeWell) { const [tx, ty] = mc.treeWell.at, R = mc.treeWell.r * ppm; g.fillStyle = '#3d3329'; g.beginPath(); g.arc(X(tx), Y(ty), R, 0, 7); g.fill(); h.fillStyle = '#303030'; g.beginPath(); h.beginPath(); h.arc(X(tx), Y(ty), R, 0, 7); h.fill(); }
  // pale broom-free lip along the street edge
  const front = mc.grade ? mc.grade.y[1] : y0; g.fillStyle = 'rgba(235,232,224,0.35)'; g.fillRect(0, Y(front) - 0.12 * ppm, W, 0.14 * ppm);
  return { map: texOf(c, true), bumpMap: texOf(b, false) };
}

function gravelMap(base, S, seed, coarse = 1) {
  // stones scattered around the base colour (darker and lighter by up to ~40%), so a dark bed stays dark and pale gravel stays pale.
  // Drawn into the pixel buffer directly (an ellipse per stone), which keeps the 512 px street gravel to ~20 ms.
  const c = canvas(S, S), g = c.getContext('2d'), r = rnd(seed), b0 = new THREE.Color(base); g.fillStyle = base; g.fillRect(0, 0, S, S);
  const img = g.getImageData(0, 0, S, S), d = img.data, n = S * S / (3 * coarse), br = b0.r * 255, bg = b0.g * 255, bb = b0.b * 255;
  for (let i = 0; i < n; i++) { const k = 0.6 + r() * 0.8, t = (r() - 0.5) * 0.06 * 255, al = 0.45 + r() * 0.5, rad = (1.2 + r() * 2.6) * coarse * 0.5, cx = r() * S, cy = r() * S, e = 0.6 + r() * 0.4;
    const cr = Math.min(255, br * k + t), cg = Math.min(255, bg * k), cb = Math.max(0, Math.min(255, bb * k - t)), rx = rad, ry = rad * e;
    for (let yy = Math.floor(cy - ry); yy <= cy + ry; yy++) { const dy = (yy + 0.5 - cy) / ry, w2 = 1 - dy * dy; if (w2 <= 0) continue; const hw = rx * Math.sqrt(w2), py = ((yy % S) + S) % S;
      for (let xx = Math.round(cx - hw); xx < cx + hw; xx++) { const q = (py * S + ((xx % S) + S) % S) * 4; d[q] += (cr - d[q]) * al; d[q + 1] += (cg - d[q + 1]) * al; d[q + 2] += (cb - d[q + 2]) * al; } } }
  g.putImageData(img, 0, 0); return c;
}
function asphaltMap(base, S, seed) {
  const c = canvas(S, S), g = c.getContext('2d'), r = rnd(seed); g.fillStyle = base; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 30; i++) { const v = r() < 0.5 ? 0 : 255, gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); g.save(); g.translate(r() * S, r() * S); g.scale(S * (0.05 + r() * 0.2), S * (0.04 + r() * 0.12)); gr.addColorStop(0, `rgba(${v},${v},${v},0.07)`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore(); }
  speckle(g, S, S, S * S / 4, r, 0.22, 0.55, 0.5, 1.6);
  for (let i = 0; i < 5; i++) { g.strokeStyle = 'rgba(25,25,25,0.35)'; g.lineWidth = 0.8 + r(); let x = r() * S, y = r() * S; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (r() - 0.5) * S * 0.08; y += (r() - 0.3) * S * 0.06; g.lineTo(x, y); } g.stroke(); }
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------------
// meshes

/** A strip along plan x: y0..y1 split into ny bands, x across [xa, xb] in nx steps; z = zf(y). UVs in metres. */
function strip(xa, xb, y0, y1, nx, ny, zf) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const x = xa + (xb - xa) * i / nx, y = y0 + (y1 - y0) * j / ny, w = P(x, y, zf(y)); pos.push(w.x, w.y, w.z); uv.push(x, y); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + nx + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/** The driveway slab: sloped top (one picture over it), concrete edges, and the paver landing to the side path. */
export function buildDriveway(site, { detail = true } = {}) {
  const mc = site.motorCourt, grp = new THREE.Group(); grp.name = 'site:driveway'; grp.userData = { kind: 'site' };
  if (!mc?.polygon?.length) return grp;
  const poly = mc.polygon, xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // top
  const contour = poly.map(p => new THREE.Vector2(p[0], p[1])), tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const pos = [], uv = [], idx = [];
  for (const [x, y] of poly) { const w = P(x, y, drivewayZ(mc, y)); pos.push(w.x, w.y, w.z); uv.push((x - box[0]) / (box[2] - box[0]), (y - box[1]) / (box[3] - box[1])); }
  const clockwise = THREE.ShapeUtils.isClockWise(contour);
  for (const t of tris) clockwise ? idx.push(t[0], t[1], t[2]) : idx.push(t[0], t[2], t[1]);
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); tg.setIndex(idx); tg.computeVertexNormals();
  if (tg.attributes.normal.getY(0) < 0) { idx.reverse(); tg.setIndex(idx); tg.computeVertexNormals(); }
  const m = new THREE.MeshStandardMaterial({ color: HAS_DOM() ? '#ffffff' : (mc.color || '#b7b4ad'), roughness: 0.88 }); m.userData.outdoor = true; m.envMapIntensity = 2.2; m.name = 'driveway';
  if (HAS_DOM()) { const t = drivewayMaps(mc, box, detail ? 150 : 80); m.map = t.map; m.bumpMap = t.bumpMap; m.bumpScale = 0.5; }
  const top = new THREE.Mesh(tg, m); top.receiveShadow = true; top.name = 'site:driveway'; top.userData = { kind: 'site', material: 'concrete' }; grp.add(top);
  // edges: the slab's faces down to below the gravel
  const ep = [], eu = [], ei = [], side = new THREE.MeshStandardMaterial({ color: '#a9a69f', roughness: 0.9 }); side.userData.outdoor = true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], za = drivewayZ(mc, a[1]), zb = drivewayZ(mc, b[1]), o = ep.length / 3, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [p, z, u] of [[a, za, 0], [b, zb, len], [b, zb - 0.3, len], [a, za - 0.3, 0]]) { const w = P(p[0], p[1], z); ep.push(w.x, w.y, w.z); eu.push(u, z); }
    ei.push(o, o + 1, o + 2, o, o + 2, o + 3, o, o + 2, o + 1, o, o + 3, o + 2);     // both faces: the polygon's winding varies
  }
  const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3)); eg.setAttribute('uv', new THREE.Float32BufferAttribute(eu, 2)); eg.setIndex(ei); eg.computeVertexNormals();
  const edge = new THREE.Mesh(eg, side); edge.receiveShadow = true; edge.name = 'site:driveway-edge'; edge.userData = { kind: 'site' }; grp.add(edge);
  // paver landing to the side path
  if (mc.pavers) {
    const [px0, py0, px1, py1] = mc.pavers.rect, zf = () => drivewayZ(mc, py1) + 0.005, pg = strip(px0, px1, py0, py1, 1, 1, zf);
    const pm = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }); pm.userData.outdoor = true; pm.envMapIntensity = 2.2;
    if (HAS_DOM()) {
      const S = 256, c = canvas(S, S), g = c.getContext('2d'), r = rnd(7), n = 4; g.fillStyle = '#5f605d'; g.fillRect(0, 0, S, S);
      for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { const l = 0.92 + r() * 0.16, col = new THREE.Color(mc.pavers.color || '#8f918d').multiplyScalar(l); g.fillStyle = '#' + col.getHexString(); g.fillRect(i * S / n + 2, k * S / n + 2, S / n - 4, S / n - 4); }
      speckle(g, S, S, 3000, r, 0.15); pm.map = texOf(c, true, (mc.pavers.size || 0.3) * n);
    } else pm.color.set(mc.pavers.color || '#8f918d');
    const pv = new THREE.Mesh(pg, pm); pv.receiveShadow = true; pv.name = 'site:pavers'; pv.userData = { kind: 'site' }; grp.add(pv);
  }
  return grp;
}

/** Gravel shoulder, crowned asphalt, far shoulder, the dark gravel border and the boulders in the bed by the driveway. */
export function buildStreet(site, { lite = false } = {}) {
  const s = site.street, grp = new THREE.Group(); grp.name = 'scenery:street'; grp.userData = { kind: 'scenery', noPick: true };
  if (!s) return grp;
  const [ex0, ex1] = s.extent || [-60, 60], zf = y => streetZ(site, y) ?? 0, S = lite ? 256 : 512;
  const mk = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.name = 'scenery:' + name; m.userData = { kind: 'scenery', noPick: true }; grp.add(m); return m; };
  const outdoor = m => { m.userData.outdoor = true; m.envMapIntensity = 2.2; return m; };
  const gravel = outdoor(new THREE.MeshStandardMaterial({ color: HAS_DOM() ? '#ffffff' : s.shoulder.color, roughness: 1 }));
  if (HAS_DOM()) { gravel.map = texOf(gravelMap(s.shoulder.color, S, 3), true, 1.6); gravel.bumpMap = texOf(gravel.map.image, false, 1.6); gravel.bumpScale = 0.6; }   // the stones' own light and dark make the bump: no second picture
  const asphalt = outdoor(new THREE.MeshStandardMaterial({ color: HAS_DOM() ? '#ffffff' : s.asphalt.color, roughness: 0.92 }));
  if (HAS_DOM()) asphalt.map = texOf(asphaltMap(s.asphalt.color, S, 5), true, 3.2);
  const nx = lite ? 24 : 60;
  // shoulder: under the street wall and the slab's lip it simply runs on below them
  mk(strip(Math.max(ex0, -40), Math.min(ex1, 40), s.shoulder.y[0], s.shoulder.y[1], nx / 2, 2, zf), gravel, 'shoulder');
  mk(strip(ex0, ex1, s.asphalt.y[0], s.asphalt.y[1], nx, lite ? 4 : 8, zf), asphalt, 'asphalt');
  mk(strip(ex0, ex1, s.farShoulder.y[0], s.farShoulder.y[1], nx, 1, zf), gravel, 'far-shoulder');
  // the bed right of the driveway: dark gravel strip and boulders
  if (s.border) { const [bx0, by0, bx1, by1] = s.border.rect, bm = outdoor(new THREE.MeshStandardMaterial({ color: HAS_DOM() ? '#ffffff' : s.border.color, roughness: 1 })); if (HAS_DOM()) bm.map = texOf(gravelMap(s.border.color, 128, 9, 0.8), true, 0.8); mk(strip(bx0, bx1, by0, by1, 1, 2, y => Math.max(zf(Math.min(y, s.shoulder.y[1])), drivewayZ(site.motorCourt, y)) - 0.01), bm, 'border'); }
  if (s.bed) { const [qx0, qy0, qx1, qy1] = s.bed.rect, qm = outdoor(new THREE.MeshStandardMaterial({ color: HAS_DOM() ? '#ffffff' : s.bed.color, roughness: 1 })); if (HAS_DOM()) qm.map = texOf(gravelMap(s.bed.color, 128, 13, 1.4), true, 1.2); mk(strip(qx0, qx1, qy0, qy1, 2, 3, y => Math.max(zf(Math.min(y, s.shoulder.y[1])), drivewayZ(site.motorCourt, y)) - 0.02), qm, 'bed'); }
  if (s.rocks?.length) {
    const r = rnd(4), pos = [], nor = [], idx = [];
    for (const [x, y, rad] of s.rocks) {
      const g = new THREE.IcosahedronGeometry(rad, lite ? 0 : 1), p = g.attributes.position, z0 = (streetZ(site, y) ?? drivewayZ(site.motorCourt, y)) - rad * 0.25;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 0.4, r() * 6.3, r() * 0.4)), v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiply(new THREE.Vector3(1.1 + r() * 0.25, 0.62 + r() * 0.12, 0.95 + r() * 0.25)).applyQuaternion(q); const w = P(x, y, z0); p.setXYZ(i, v.x + w.x, v.y + w.y, v.z + w.z); }
      g.computeVertexNormals(); const o = pos.length / 3; pos.push(...p.array); nor.push(...g.attributes.normal.array);
      const gi = g.index ? Array.from(g.index.array) : [...Array(p.count).keys()]; idx.push(...gi.map(i => i + o)); g.dispose();
    }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); rg.setIndex(idx);
    const rm = outdoor(new THREE.MeshStandardMaterial({ color: '#7d7468', roughness: 0.95, flatShading: true }));
    const rocks = mk(rg, rm, 'rocks'); rocks.castShadow = true;
  }
  return grp;
}
