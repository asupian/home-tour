// Focus on the house: surroundings step back so the house reads first (Andry, 2026-12-09: "make it so that the neighbors house
// and terrain disappear / become translucent in certain zoom and/or angles to dynamically focus on the house").
//  - In the way: a neighbour's house or a hillside tree between the camera and the house turns see-through (to 15%), any zoom.
//  - Zoomed in: past the lot everything steps back; the ground, street and plants past the lot go entirely (the house sits on
//    its lot like an architect's model, a "diorama island"); neighbours and trees stay at 15%. Zooming out brings it all back.
// See-through is a dither (a fine screen-door pattern, no sorting, no extra pass); sun shadows are unchanged. Off in Walk mode.
import * as THREE from 'three';

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How zoomed in the view is, 0 (context) to 1 (focus), from the camera's distance to what it looks at. */
export const ZOOM_NEAR = 30, ZOOM_FAR = 60;
export function focusZoom(dist) { return smooth(ZOOM_FAR, ZOOM_NEAR, dist); }

/** Plan-frame distance (m) from (x, y) to the lot box [x0, y0, x1, y1]: 0 inside. */
export function lotDistance(lot, x, y) { const dx = Math.max(lot[0] - x, 0, x - lot[2]), dy = Math.max(lot[1] - y, 0, y - lot[3]); return Math.hypot(dx, dy); }

/** Whether plan-frame point W (three.js world) is in front of the house box seen from the camera C (the ray C->W reaches the box,
 *  W before the box's far side). The shader does the same per pixel, softened over three box sizes. */
export function inTheWay(C, W, bmin, bmax, margin = 0) {
  const d = new THREE.Vector3().subVectors(W, C), L = d.length(); d.divideScalar(L || 1);
  let a = -Infinity, b = Infinity;
  for (const k of ['x', 'y', 'z']) { const inv = 1 / (d[k] || 1e-9), t0 = (bmin[k] - margin - C[k]) * inv, t1 = (bmax[k] + margin - C[k]) * inv; a = Math.max(a, Math.min(t0, t1)); b = Math.min(b, Math.max(t0, t1)); }
  return b >= Math.max(a, 0) && L < b;
}

export const FOCUS_U = { fBoxMin: { value: new THREE.Vector3() }, fBoxMax: { value: new THREE.Vector3() }, fLot: { value: new THREE.Vector4() }, fZoom: { value: 0 }, fWay: { value: 0 } };

const GLSL = `
uniform vec3 fBoxMin, fBoxMax; uniform vec4 fLot; uniform float fZoom, fWay; varying vec3 vFocusW;
float fHit(vec3 o, vec3 d, float L, float m) {
  vec3 inv = 1.0 / (d + sign(d) * 1e-6 + vec3(1e-9)), t0 = (fBoxMin - m - o) * inv, t1 = (fBoxMax + m - o) * inv, tn = min(t0, t1), tf = max(t0, t1);
  float a = max(max(tn.x, tn.y), tn.z), b = min(min(tf.x, tf.y), tf.z);
  return (b >= max(a, 0.0) && L < b) ? 1.0 : 0.0;
}
float focusKeep() {
  float fade = 0.0;
#ifdef FOCUS_WAY
  vec3 d = vFocusW - cameraPosition; float L = length(d); d /= L;
  fade = fWay * (fHit(cameraPosition, d, L, 0.6) + fHit(cameraPosition, d, L, 2.5) + fHit(cameraPosition, d, L, 5.0)) / 3.0;
#endif
#ifdef FOCUS_ISLAND
  vec2 p = vec2(vFocusW.x, -vFocusW.z), q = max(max(fLot.xy - p, p - fLot.zw), 0.0);
  fade = max(fade, fZoom * smoothstep(0.0, 7.0, length(q)));
#endif
  return 1.0 - fade * (1.0 - FOCUS_KEEP);
}`;

/** Let a material step back for focus. way: fade when in front of the house; island: fade past the lot when zoomed in;
 *  keep: what is left at full fade (0 = gone). Composes with an existing onBeforeCompile. */
export function focusMaterial(m, { way = false, island = true, keep = 0.2 } = {}) {
  if (!m || m.userData.focus) return m; m.userData.focus = true;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey?.bind(m);
  m.defines = { ...(m.defines || {}), FOCUS_KEEP: keep.toFixed(3), ...(way ? { FOCUS_WAY: '' } : {}), ...(island ? { FOCUS_ISLAND: '' } : {}) };
  m.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(m, sh, r);
    Object.assign(sh.uniforms, FOCUS_U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFocusW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 fw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nfw = instanceMatrix * fw;\n#endif\nvFocusW = (modelMatrix * fw).xyz; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (focusKeep() < 0.999 && focusKeep() <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;');
  };
  m.customProgramCacheKey = () => (prevKey ? prevKey() : '') + `|focus${way ? 'W' : ''}${island ? 'I' : ''}${keep}`;
  m.needsUpdate = true;
  return m;
}

/**
 * Drive the focus uniforms every frame: the house box (three.js world), the lot box (plan [x0, y0, x1, y1]) and how far in the
 * camera is. Returns { zoom() } for other effects (the panorama backdrop fades with it).
 */
export function createFocus({ vp, mode: getMode, houseBox, lot }) {
  FOCUS_U.fBoxMin.value.copy(houseBox.min); FOCUS_U.fBoxMax.value.copy(houseBox.max); FOCUS_U.fLot.value.set(...lot);
  const tanHalf = () => Math.tan((vp.persp?.fov ?? 45) * Math.PI / 360);
  const update = () => {
    const mode = getMode?.(), cam = vp.camera, on = mode !== 'walk';
    let dist = cam.position.distanceTo(vp.controls.target);
    if (cam.isOrthographicCamera) dist = (cam.top - cam.bottom) / cam.zoom / 2 / tanHalf();   // plan: the persp distance showing as much
    const z = on ? focusZoom(dist) : 0, w = on ? 1 : 0;
    if (z !== FOCUS_U.fZoom.value || w !== FOCUS_U.fWay.value) { FOCUS_U.fZoom.value = z; FOCUS_U.fWay.value = w; vp.requestRender(); }
  };
  vp.onFrame.push(update); update();
  return { zoom: () => FOCUS_U.fZoom.value };
}
