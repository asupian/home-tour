// Keeps three.js objects in step with the ItemStore. One holder group per placed item, parented to its level.
import * as THREE from 'three';
import { buildItem, getDef } from './furniture/index.js';
import { castRay } from './pick.js';
import { mergeStatic } from './merge.js';

export function createItemsView(ctx) {
  const { model, store, vp, tier } = ctx, objs = new Map(), group = new THREE.Group(); group.name = 'items-root';
  for (const name of model.order) { const g = new THREE.Group(); g.name = name + ':items'; g.userData.kind = 'items'; model.levels[name].group.add(g); model.levels[name].itemGroup = g; }
  const mountOf = it => it.mount || getDef(it.type)?.mount || 'floor';
  const keyOf = it => `${it.type}|${it.size.w.toFixed(4)}|${it.size.d.toFixed(4)}|${it.size.h.toFixed(4)}|${JSON.stringify(it.opts || {})}`;
  const view = { group, objs, mountOf, live: false };
  // a piece's parts that share a material are drawn as one mesh (merge.js): ~1,400 furniture meshes became a few hundred
  const build = it => { const c = buildItem(it.type, it.size, it.opts || {}); mergeStatic(c); return c; };
  const disposeObj = o => o.traverse(m => { if (m.isMesh && m.geometry && !m.geometry.userData.shared) m.geometry.dispose(); });

  function drop(id) { const r = objs.get(id); if (!r) return; r.holder.removeFromParent(); disposeObj(r.holder); objs.delete(id); }
  function sync(it) {
    const lv = it.level ? model.levels[it.level] : null;
    if (!lv) return drop(it.id);
    let r = objs.get(it.id);
    if (!r) { const holder = new THREE.Group(); holder.userData.itemId = it.id; r = { holder, key: null, child: null, built: null }; objs.set(it.id, r); }
    if (r.holder.parent !== lv.itemGroup) lv.itemGroup.add(r.holder);
    const key = keyOf(it);
    if (key !== r.key) {
      const sizeOnly = r.child && r.key && r.key.split('|')[0] === it.type && r.key.split('|')[4] === key.split('|')[4];
      if (view.live && sizeOnly) { r.child.scale.set(it.size.w / r.built.w, it.size.h / r.built.h, it.size.d / r.built.d); r.stale = true; }
      else { if (r.child) { r.holder.remove(r.child); disposeObj(r.child); } r.child = build(it); r.built = { ...it.size }; r.holder.add(r.child); r.key = key; r.stale = false; }
    } else if (r.stale && !view.live) { r.holder.remove(r.child); disposeObj(r.child); r.child = build(it); r.built = { ...it.size }; r.holder.add(r.child); r.stale = false; }
    if (r.ghost && r.ghostOn !== r.child) ghostify(r);
    r.holder.position.set(it.x, it.elev || 0, -it.y); r.holder.rotation.y = (it.rot || 0) * Math.PI / 180; r.holder.visible = it.visible !== false;
  }
  function refresh(ids) {
    if (!ids || !ids.length) { const live = new Set(store.all().map(i => i.id)); for (const id of [...objs.keys()]) if (!live.has(id)) drop(id); for (const it of store.all()) sync(it); }
    else for (const id of ids) { const it = store.get(id); if (it) sync(it); else drop(id); }
    updateLamps(); vp.invalidateShadows?.(); vp.requestRender(3);
  }
  store.addEventListener('change', e => refresh(e.detail.reason === 'undo' || e.detail.reason === 'redo' || e.detail.reason === 'load' ? null : e.detail.ids));

  // Ghosts: a piece a set drop re-placed, drawn see-through (35 %, no shadow) until the move is accepted. Materials are shared, so
  // each ghost material is a cached see-through copy of the original.
  const ghostMats = new Map(), ghostOf = m => { let g = ghostMats.get(m); if (!g) { g = m.clone(); g.transparent = true; g.opacity = 0.35 * (m.opacity ?? 1); g.depthWrite = false; ghostMats.set(m, g); } return g; };
  function ghostify(r) {
    r.holder.traverse(m => { if (!m.isMesh) return;
      if (r.ghost) { if (!m.userData.solid) { m.userData.solid = m.material; m.userData.cast = m.castShadow; } m.material = Array.isArray(m.userData.solid) ? m.userData.solid.map(ghostOf) : ghostOf(m.userData.solid); m.castShadow = false; }
      else if (m.userData.solid) { m.material = m.userData.solid; m.castShadow = m.userData.cast; delete m.userData.solid; delete m.userData.cast; } });
    r.ghostOn = r.ghost ? r.child : null;
  }
  view.setGhost = (id, on) => { const r = objs.get(id); if (!r || !!r.ghost === !!on) return; r.ghost = !!on; ghostify(r); vp.invalidateShadows?.(); vp.requestRender(2); };
  view.refresh = refresh;
  view.objectFor = id => objs.get(id)?.holder || null;
  /** First visible item under a ray: {id, point, normal, distance} or null. */
  view.itemAt = (ray, skipId) => {
    const roots = model.order.map(n => model.levels[n]).filter(lv => lv.group.visible).map(lv => lv.itemGroup);
    const hit = castRay(ray, roots, m => { let o = m; while (o && !o.userData.itemId) o = o.parent; return !!o && o.userData.itemId !== skipId; });
    if (!hit) return null; let o = hit.object; while (o && !o.userData.itemId) o = o.parent;
    return { id: o.userData.itemId, point: hit.point, distance: hit.distance, normal: hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0) };
  };

  // Lamp items light up at night: a small fixed pool of lights goes to the lamps nearest the view target.
  const pool = []; for (let i = 0; i < (tier === 'full' ? 4 : 1); i++) { const l = new THREE.PointLight(0xffd9a8, 0, 6, 1.8); l.userData.kind = 'lamp'; vp.scene.add(l); pool.push(l); }
  let lampsOn = false; const _p = new THREE.Vector3();
  function updateLamps() {
    const lamps = [];
    if (lampsOn) for (const [id, r] of objs) { const L = r.child?.userData.light, it = store.get(id); if (!L || !it || it.visible === false || !model.levels[it.level]?.group.visible) continue; r.holder.updateWorldMatrix(true, false); _p.set(L.x, L.y, L.z).applyMatrix4(r.holder.matrixWorld); lamps.push({ p: _p.clone(), power: L.power || 60, d: _p.distanceTo(vp.controls.target) }); }
    lamps.sort((a, b) => a.d - b.d);
    pool.forEach((l, i) => { const s = lamps[i]; if (s) { l.position.copy(s.p); l.intensity = s.power * 0.09; } else l.intensity = 0; });
  }
  (model.lampHooks ||= []).push(on => { lampsOn = !!on; updateLamps(); });
  view.updateLamps = updateLamps;
  refresh(); return view;
}
