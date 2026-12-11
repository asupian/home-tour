// A light at intensity 0 is still a light to three.js: every pixel of every lit material loops over it. The house keeps 28 point
// lights at 0 in daylight (ceiling fixtures, table-lamp pool, bounce fills), which doubled the GPU time of a frame. Each group
// is hidden while all of it is off. A whole group at once, so while lamps are on the light count stays the same and the
// shaders are not rebuilt as single lamps fade in and out (a rebuild is a visible hitch).
const KINDS = new Set(['fixture', 'lamp', 'fill']);

/** lights: point lights tagged userData.kind. Sets `visible` per kind: false when every light of that kind is at 0. */
export function gateLights(lights) {
  const lit = new Map();
  for (const l of lights) { const k = l.userData?.kind; if (!KINDS.has(k)) continue; lit.set(k, (lit.get(k) || false) || l.intensity > 0); }
  for (const l of lights) { const k = l.userData?.kind; if (lit.has(k)) l.visible = lit.get(k); }
}
