// Neighbouring houses and the wooded hillside around the lot (data/surround.json "neighbors").
// Houses are plain massing: walls, a hip or gable roof, dark window bands (a few lit after dusk). The two next door follow the
// sun-hours boxes measured from photos 03, 47 and 48; the rest stand at a typical lot spacing (no photo looks along the street or
// uphill). Trees are instanced: a trunk and two or three leafy blobs each, so a few hundred cost a handful of draw calls.
// Where the deck panorama is on screen (standing on the main deck) it already shows the real neighbours and trees: there these
// models dissolve out on the same rule the photo fades in by, so nothing shows twice.
import * as THREE from 'three';

const P = (x, y, z) => new THREE.Vector3(x, z, -y);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

/** Each house part placed on the ground: {id, x0, y0, x1, y1, base, eave, top, wall, roof, hip, photo}. base sits below the lowest
 *  ground under the part (hillside houses step down the slope: the downhill face is taller). */
export function houseParts(houses, groundAt) {
  const out = [];
  for (const h of houses || []) for (const p of h.parts) {
    const [x0, y0, x1, y1] = p.rect, gs = [];
    for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) gs.push(groundAt(x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy));
    const mean = gs.reduce((a, b) => a + b, 0) / gs.length, eave = p.eave ?? mean + p.above;
    out.push({ id: h.id, x0, y0, x1, y1, base: Math.min(...gs) - 0.4, eave, top: eave + p.roof, wall: h.wall, roof: h.roofColor, hip: h.hip !== false, photo: !!h.photo });
  }
  return out;
}

/** Trees on the hillside: [{x, y, pine, h, r}] on a jittered grid with clearings, off the street, our lot and the houses. */
export function woodsLayout(parts, woods, { lite = false, noise = () => 1, seed = 1046 } = {}) {
  const r = rng(seed), out = [], R = lite ? woods.radiusLite : woods.radius, step = lite ? woods.stepLite : woods.step;
  const inHouse = (x, y) => parts.some(p => x > p.x0 - 2 && x < p.x1 + 2 && y > p.y0 - 2 && y < p.y1 + 2);
  for (let gy = -R; gy <= R; gy += step) for (let gx = -R; gx <= R; gx += step) {
    const x = gx + (r() - 0.5) * step * 0.9, y = gy + (r() - 0.5) * step * 0.9, pine = r() < woods.pine, a = r(), b = r();
    if (Math.hypot(x, y) > R) continue;
    if (y > -24 && y < -10.4) continue;                       // the street, its shoulders and the front walls
    if (x > -10 && x < 9.6 && y > -11) continue;              // our own lot: its real trees are modelled (trees.json)
    if (y > 8 && Math.abs(x) < 26) continue;                  // straight down the slope: the deck photo and the measured garden
    if (inHouse(x, y) || noise(x, y) < 0.36) continue;        // houses, and clearings
    out.push(pine ? { x, y, pine, h: 14 + a * 10, r: 2.3 + b * 1.4 } : { x, y, pine, h: 7 + a * 5, r: 3 + b * 2.2 });
  }
  // beyond, a sparser ring up the hill and along it (not down the valley: the deck photo and its haze are there)
  const RF = lite ? 0 : woods.radiusFar || 0, SF = woods.stepFar || 15;
  for (let gy = -RF; gy <= RF; gy += SF) for (let gx = -RF; gx <= RF; gx += SF) {
    const x = gx + (r() - 0.5) * SF * 0.9, y = gy + (r() - 0.5) * SF * 0.9, pine = r() < woods.pine, a = r(), b = r(), d = Math.hypot(x, y);
    if (d <= R || d > RF || (y > -24 && y < -10.4) || (y > 0 && Math.abs(x) < 80) || noise(x, y) < 0.36) continue;
    out.push(pine ? { x, y, pine, h: 16 + a * 10, r: 2.8 + b * 1.6 } : { x, y, pine, h: 8 + a * 5, r: 3.6 + b * 2.4 });
  }
  return out;
}

const HANDOFF_GLSL = `
uniform vec3 hPanoPos; uniform vec4 hPanoBox; uniform vec3 hPanoSize; uniform vec2 hNear;
varying vec3 vHandW;
#ifdef HAND_WALL
varying float vHandWall;
#endif
float handoffPhoto() {
  vec3 d = vHandW - hPanoPos; float h = length(d.xz);
  float rel = atan(d.x, -d.z), el = atan(d.y, h);
  float col = mod(hPanoSize.z + rel / 6.28318530718 * hPanoSize.x, hPanoSize.x), row = (0.5 - el / 3.14159265359) * hPanoSize.y;
  float inside = step(hPanoBox.x, col) * step(col, hPanoBox.y) * step(hPanoBox.z, row) * step(row, hPanoBox.w);
  float err = length(cameraPosition - hPanoPos) / max(length(d), 1.0);
  float nearOk = smoothstep(hNear.x, hNear.y, h);
#ifdef HAND_WALL
  nearOk = max(nearOk, vHandWall);   // the photo's backdrop facades stand in for this house at any distance
#endif
  return inside * (1.0 - smoothstep(0.06, 0.12, err)) * nearOk;
}`;

/** Make a material dissolve where the deck photo is shown (see the header). */
function handoff(m, U, wall = false) {
  if (wall) m.defines = { ...(m.defines || {}), HAND_WALL: '' };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vHandW;\n#ifdef HAND_WALL\nattribute float handWall; varying float vHandWall;\n#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n{ vec4 hw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nhw = instanceMatrix * hw;\n#endif\nvHandW = (modelMatrix * hw).xyz; }\n#ifdef HAND_WALL\nvHandWall = handWall;\n#endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${HANDOFF_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (handoffPhoto() > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`);
  };
  m.customProgramCacheKey = () => 'handoff' + (wall ? '-wall' : '');
  m.userData.outdoor = true;
  return m;
}

/** Walls, roofs and window bands for the parts, as flat arrays (positions in three's frame). */
export function houseGeometry(parts, groundAt, seed = 7) {
  const r = rng(seed), C = new THREE.Color();
  const walls = { pos: [], col: [], wall: [] }, roofs = { pos: [], col: [], wall: [] }, glass = { pos: [], wall: [] }, lit = { pos: [], wall: [] };
  const quad = (o, a, b, c, d) => { for (const v of [a, b, c, a, c, d]) o.pos.push(v.x, v.y, v.z); };
  const tri = (o, a, b, c) => { for (const v of [a, b, c]) o.pos.push(v.x, v.y, v.z); };
  const paint = (o, n, hex, k, w, grad = null) => { for (let i = 0; i < n; i++) { C.set(hex).multiplyScalar(k * (grad ? grad[i % grad.length] : 1)); o.col.push(C.r, C.g, C.b); o.wall.push(w); } };
  const GRAD = [0.74, 0.74, 1, 0.74, 1, 1];   // quad vertex order a b c a c d: bottom edge a, b; top c, d (weathering and ground bounce)
  for (const p of parts) {
    const { x0, y0, x1, y1, base, eave } = p, w = p.photo ? 1 : 0, tone = 0.92 + r() * 0.16;
    // four walls, each facing out; [a, b] runs along the face with the outside on its right
    const faces = [[[x0, y0], [x1, y0], 'street'], [[x1, y0], [x1, y1], 'side'], [[x1, y1], [x0, y1], 'view'], [[x0, y1], [x0, y0], 'side']];
    for (const [[ax, ay], [bx, by], kind] of faces) {
      quad(walls, P(ax, ay, base), P(bx, by, base), P(bx, by, eave), P(ax, ay, eave)); paint(walls, 6, p.wall, 0.84 * tone * (kind === 'side' ? 0.9 : 1), w, GRAD);
      // window bands, storey by storey from the eaves down while above the ground at that face
      const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len, nx = uy, ny = -ux, off = 0.05;
      const frac = kind === 'view' ? 0.55 : kind === 'street' ? 0.28 : 0.16, g = groundAt((ax + bx) / 2 + nx * 1.5, (ay + by) / 2 + ny * 1.5);
      const n = Math.max(1, Math.round(len * frac / 2.6)), ww = len * frac / n - 0.35;
      if (ww < 0.5) continue;
      for (let k = 0; k < 4; k++) {
        const head = eave - 0.6 - k * 2.9, sill = head - (kind === 'view' ? 1.7 : 1.2);
        if (sill < g + 0.5 || sill < base + 0.3) break;
        for (let i = 0; i < n; i++) {
          if (kind !== 'view' && r() < 0.25) continue;
          const c = len / 2 + ((i + 0.5) / n - 0.5) * len * frac + (r() - 0.5) * 0.3, s0 = c - ww / 2, s1 = c + ww / 2;
          const A = [ax + ux * s0 + nx * off, ay + uy * s0 + ny * off], B = [ax + ux * s1 + nx * off, ay + uy * s1 + ny * off];
          const o2 = r() < 0.3 ? lit : glass; quad(o2, P(A[0], A[1], sill), P(B[0], B[1], sill), P(B[0], B[1], head), P(A[0], A[1], head)); for (let j = 0; j < 6; j++) o2.wall.push(w);
        }
      }
    }
    // roof with a 0.45 m overhang: hip (ridge inset by half the short side) or gable (ridge end to end, gable ends in wall colour)
    const o = 0.45, X0 = x0 - o, X1 = x1 + o, Y0 = y0 - o, Y1 = y1 + o, along = X1 - X0 >= Y1 - Y0, top = p.top, rk = 0.9 + r() * 0.2;
    const a = P(X0, Y0, eave), b = P(X1, Y0, eave), c = P(X1, Y1, eave), d = P(X0, Y1, eave);
    if (along) {
      const ym = (Y0 + Y1) / 2, ins = p.hip ? (Y1 - Y0) / 2 : 0, r0 = P(X0 + ins, ym, top), r1 = P(X1 - ins, ym, top);
      quad(roofs, a, b, r1, r0); quad(roofs, c, d, r0, r1); paint(roofs, 12, p.roof, rk, w);
      if (p.hip) { tri(roofs, b, c, r1); tri(roofs, d, a, r0); paint(roofs, 6, p.roof, rk * 0.92, w); }
      else { tri(walls, b, c, r1); tri(walls, d, a, r0); paint(walls, 6, p.wall, 0.84 * tone * 0.9, w); }
    } else {
      const xm = (X0 + X1) / 2, ins = p.hip ? (X1 - X0) / 2 : 0, r0 = P(xm, Y0 + ins, top), r1 = P(xm, Y1 - ins, top);
      quad(roofs, b, c, r1, r0); quad(roofs, d, a, r0, r1); paint(roofs, 12, p.roof, rk, w);
      if (p.hip) { tri(roofs, a, b, r0); tri(roofs, c, d, r1); paint(roofs, 6, p.roof, rk * 0.92, w); }
      else { tri(walls, a, b, r0); tri(walls, c, d, r1); paint(walls, 6, p.wall, 0.84 * tone * 0.9, w); }
    }
  }
  return { walls, roofs, glass, lit };
}

function bufferGeo(o) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(o.pos, 3));
  if (o.col) g.setAttribute('color', new THREE.Float32BufferAttribute(o.col, 3));
  if (o.wall) g.setAttribute('handWall', new THREE.Float32BufferAttribute(o.wall, 1));
  g.computeVertexNormals(); g.computeBoundingSphere(); return g;
}

/** Leafy blob: a lumpy icosahedron with uvs for a tiling foliage texture (as the scrub clumps, rounder). */
function blobGeometry(v) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, uv = [], s1 = 1 + v * 1.3;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.2 * Math.sin(x * 3.1 * s1 + z * 2.3) * Math.cos(y * 2.7 - x * 1.9) + 0.1 * Math.sin(z * 6.3 + y * 5.1 * s1);
    p.setXYZ(i, x * k, y * k, z * k); uv.push(x * 0.9 + v * 0.31, z * 0.9 + y * 0.7 + v * 0.17); }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); return g;
}

/**
 * Build the meshes. groundAt: plan (x, y) -> ground height; pano: surround.json pano; far: surround.json far; helpers from
 * scenery.js: foliage(palette, size, seed) -> canvas texture, noise(x, y, cell, seed).
 * Returns { meshes, setDay(day) } — setDay lights a share of the windows after dusk.
 */
export function buildNeighbors({ sur, groundAt, lite, foliage, noise }) {
  const N = sur.neighbors; if (!N) return { meshes: [], setDay() {} };
  const pano = sur.pano, [c0, c1] = pano.keepCols || [pano.crop[0], pano.crop[2]];
  const U = { hPanoPos: { value: P(...pano.camera) }, hPanoBox: { value: new THREE.Vector4(c0, c1, pano.crop[1], pano.crop[3]) }, hPanoSize: { value: new THREE.Vector3(pano.width, pano.height, pano.plusYCol) }, hNear: { value: new THREE.Vector2(...sur.far.nearFade) } };
  const meshes = [], tag = (m, name, cast = false) => { m.name = name; m.castShadow = cast; m.receiveShadow = true; m.userData = { kind: 'scenery', noPick: true }; meshes.push(m); return m; };

  const parts = houseParts(N.houses, groundAt), G = houseGeometry(parts, groundAt);
  tag(new THREE.Mesh(bufferGeo(G.walls), handoff(new THREE.MeshLambertMaterial({ vertexColors: true }), U, true)), 'scenery:neighbours', true);
  tag(new THREE.Mesh(bufferGeo(G.roofs), handoff(new THREE.MeshLambertMaterial({ vertexColors: true }), U, true)), 'scenery:neighbour-roofs', true);
  const glassMat = handoff(new THREE.MeshStandardMaterial({ color: 0x34404b, roughness: 0.08, metalness: 0, envMapIntensity: 1.4 }), U, true);
  const litMat = handoff(new THREE.MeshBasicMaterial({ color: 0x1d242b }), U, true);
  tag(new THREE.Mesh(bufferGeo(G.glass), glassMat), 'scenery:neighbour-windows'); const litMesh = tag(new THREE.Mesh(bufferGeo(G.lit), litMat), 'scenery:neighbour-windows-lit');
  const dayCol = new THREE.Color(0x34404b), nightCol = new THREE.Color(0xffb766).multiplyScalar(0.55);
  const setDay = day => { litMat.color.copy(nightCol).lerp(dayCol, smooth(0.05, 0.5, day)); };

  // trees: oaks (round, dark green) and pines/eucalyptus (tall, blue-green); the ones within 40 m cast shadows
  const trees = woodsLayout(parts, N.woods, { lite, noise: (x, y) => noise(x, y, 26, 9) });
  const r = rng(77), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), col = new THREE.Color();
  const kinds = [{ pine: false, pal: ['#26301a', '#323f22', '#3e4c29', '#4b5a31', '#5a6a3b'], seed: 41 }, { pine: true, pal: ['#223024', '#2c3c2e', '#364836', '#425442', '#55654f'], seed: 43 }];
  const blobs = [blobGeometry(0), blobGeometry(1)];
  for (const K of kinds) {
    // solid crowns: the leaf texture over its darkest colour (with gaps it read as black scribbles closer than ~30 m)
    const leaf = foliage(K.pal, lite ? 256 : 512, K.seed), cv = document.createElement('canvas'); cv.width = cv.height = leaf.image.width;
    const g2 = cv.getContext('2d'); g2.fillStyle = K.pal[0]; g2.fillRect(0, 0, cv.width, cv.height); g2.drawImage(leaf.image, 0, 0); leaf.dispose();
    const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4;
    const mat = handoff(new THREE.MeshLambertMaterial({ map }), U);
    for (const near of [true, false]) {
      const list = []; for (const t of trees) if (t.pine === K.pine && (Math.hypot(t.x, t.y) < 40) === near) {
        const z = groundAt(t.x, t.y), n = t.pine ? 3 : 2;
        for (let i = 0; i < n; i++) {
          if (t.pine) list.push([t.x + (r() - 0.5) * 1.2, t.y + (r() - 0.5) * 1.2, z + t.h - t.r * (0.9 + i * 0.85), t.r * [0.8, 1, 0.9][i], t.r * 1.05]);   // overlapping: one ragged column, not stacked balls
          else { const a = r() * 6.283, o = i ? t.r * 0.55 : 0; list.push([t.x + Math.cos(a) * o, t.y + Math.sin(a) * o, z + t.h - t.r * (i ? 1.1 : 0.85), t.r * (i ? 0.72 : 1), t.r * (i ? 0.55 : 0.72)]); }
        }
      }
      if (!list.length) continue;
      blobs.forEach((g, v) => {
        const mine = list.filter((_, i) => i % 2 === v); if (!mine.length) return;
        const mesh = new THREE.InstancedMesh(g, mat, mine.length);
        mine.forEach(([x, y, z, w, h], i) => { q.setFromEuler(e.set((r() - 0.5) * 0.25, r() * 6.283, (r() - 0.5) * 0.25)); m4.compose(P(x, y, z), q, sc.set(w, h, w * (0.85 + r() * 0.3))); mesh.setMatrixAt(i, m4); mesh.setColorAt(i, col.setRGB(0.8 + r() * 0.25, 0.82 + r() * 0.22, 0.75 + r() * 0.2)); });
        mesh.computeBoundingSphere(); tag(mesh, `scenery:woods-${K.pine ? 'pine' : 'oak'}${near ? '-near' : ''}`, near);
      });
    }
  }
  const trunkGeo = new THREE.CylinderGeometry(0.7, 1, 1, 5, 1, true); trunkGeo.translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, handoff(new THREE.MeshLambertMaterial({ color: 0x4d4034 }), U), trees.length);
  trees.forEach((t, i) => { const z = groundAt(t.x, t.y), top = t.h - t.r * (t.pine ? 2.6 : 1.2), w = t.pine ? 0.3 : 0.26; m4.compose(P(t.x, t.y, z - 0.3), q.identity(), sc.set(w, top + 0.3, w)); trunks.setMatrixAt(i, m4); });
  trunks.computeBoundingSphere(); tag(trunks, 'scenery:woods-trunks');
  return { meshes, setDay, counts: { houses: N.houses.length, parts: parts.length, trees: trees.length } };
}
