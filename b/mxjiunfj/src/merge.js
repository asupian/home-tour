// Fewer draw calls: merge the static meshes under one root that share a material into one mesh each. A furniture piece is built
// from 10-30 small parts (legs, rails, cushions), and the deck struts are one mesh each; drawn one by one (twice a frame: the
// picture and the ambient-occlusion pass) they cost ~3,000 draw calls and ~11 ms of CPU a frame. Merged, a piece is a handful.
// Only plain meshes are merged: one material, same attributes, same shadow flags, layers and render order. Instanced, skinned,
// multi-material, hidden or flagged (userData.noMerge) meshes, lines and lights stay as they are.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const sig = g => Object.keys(g.attributes).sort().map(k => { const a = g.attributes[k]; return `${k}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array.constructor.name}`; }).join(',') + (g.index ? '|i' : '|n') + (Object.keys(g.morphAttributes).length ? '|m' : '');

/** Merge mergeable meshes under root (in root's own frame). filter(mesh) may restrict which meshes take part.
 *  Returns how many meshes were replaced by how many. */
export function mergeStatic(root, filter = null) {
  root.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), groups = new Map();
  root.traverse(o => {
    if (!o.isMesh || o === root || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.material || !o.geometry?.attributes.position) return;
    if (o.userData.noMerge || o.children.length || (filter && !filter(o))) return;   // (geometry groups only matter with an array of materials)
    for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return;
    if (o.matrixWorld.determinant() * root.matrixWorld.determinant() < 0) return;   // mirrored: its triangles would turn inside out
    const key = [o.material.uuid, o.castShadow, o.receiveShadow, o.layers.mask, o.renderOrder, o.frustumCulled, sig(o.geometry)].join('#');
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(o);
  });
  let before = 0, after = 0; const m = new THREE.Matrix4();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map(o => { m.multiplyMatrices(inv, o.matrixWorld); const g = o.geometry.clone(); g.applyMatrix4(m); return g; });
    const merged = mergeGeometries(geos, false); for (const g of geos) g.dispose(); if (!merged) continue;
    const src = list[0], mesh = new THREE.Mesh(merged, src.material);
    Object.assign(mesh, { castShadow: src.castShadow, receiveShadow: src.receiveShadow, renderOrder: src.renderOrder, frustumCulled: src.frustumCulled, name: src.name });
    mesh.layers.mask = src.layers.mask; mesh.userData = { ...src.userData, merged: list.length };
    for (const o of list) o.removeFromParent();
    root.add(mesh); before += list.length; after++;
  }
  // groups left empty by the merge go too
  const empty = []; root.traverse(o => { if (o !== root && o.isGroup && !o.children.length) empty.push(o); }); for (const o of empty) o.removeFromParent();
  return { before, after };
}
