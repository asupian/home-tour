// W/A/S/D slide the overview (Level, Exterior, Plan; the shared tour's Dollhouse) across the ground: W along the view, A/D sideways.
// Pure, so it runs under node. Andry 2026-12-11: "make it so that I can wasd move in dollhouse mode".

/** dir, up: the camera's forward and up vectors [x, y, z] (three.js, y up); keys: Set of lower-case keys held ('w','a','s','d','shift');
 *  dt: seconds; dist: camera to its target (m), so a far view slides faster. Returns the ground step [dx, dz]. */
export function slideStep({ dir, up, keys, dt, dist }) {
  const f = (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0), s = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
  if (!f && !s) return [0, 0];
  let fx = dir[0], fz = dir[2]; if (Math.hypot(fx, fz) < 0.2) { fx = up[0]; fz = up[2]; }   // looking straight down: the screen's top is forward
  const L = Math.hypot(fx, fz) || 1; fx /= L; fz /= L;
  const speed = Math.max(1.5, 0.3 * dist) * (keys.has('shift') ? 2.5 : 1) * dt / Math.hypot(f, s);
  return [(fx * f - fz * s) * speed, (fz * f + fx * s) * speed];   // right hand of forward (fx, fz) is (-fz, fx)
}
