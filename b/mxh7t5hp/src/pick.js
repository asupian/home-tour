// Ray helpers shared by interaction and tools. Hidden subtrees are never hit.
import * as THREE from 'three';
const _rc = new THREE.Raycaster(), _v = new THREE.Vector2();

export function rayFromEvent(vp, e) {
  const r = vp.renderer.domElement.getBoundingClientRect();
  _v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  _rc.setFromCamera(_v, vp.camera); return _rc.ray.clone();
}
export function visibleMeshes(root, filter) {
  const out = [];
  (function walk(o) { if (!o.visible) return; if (o.isMesh && (!filter || filter(o))) out.push(o); for (const c of o.children) walk(c); })(root);
  return out;
}
/** First hit of a ray against visible meshes under the given roots. filter(mesh) -> bool. */
export function castRay(ray, roots, filter, far = 400) {
  _rc.ray.copy(ray); _rc.near = 0; _rc.far = far;
  const list = []; for (const r of [].concat(roots)) if (r) list.push(...visibleMeshes(r, filter));
  const hits = _rc.intersectObjects(list, false);
  return hits.length ? hits[0] : null;
}
/** Hit on the visible building structure (walls, floors, ceilings, decks…), ignoring glass. */
export function pickStructure(ctx, ray) {
  return castRay(ray, [ctx.model.group], m => m.userData.material !== 'glass' && m.userData.kind !== 'helper' && !m.userData.noPick);
}
/** Where a ray meets the horizontal plane at three.js height h. Returns Vector3 or null. */
export function rayOnPlane(ray, h) {
  if (Math.abs(ray.direction.y) < 1e-6) return null;
  const t = (h - ray.origin.y) / ray.direction.y; if (t <= 0) return null;
  return ray.origin.clone().addScaledVector(ray.direction, t);
}
