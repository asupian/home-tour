// View modes (single level, plan, walk-through), level isolation, wall cut, camera moves, saved views.
import * as THREE from 'three';
import { slideStep } from './slide.js';
import { createWalkNav } from './walknav.js';
import { bbox, pointInPolygon } from './geom.js';
import { formatLength } from './units.js';

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const VIEWS_KEY = 'home3d.views';

export function createViews(ctx) {
  const { vp, model, bus, lighting } = ctx, levels = model.levels, byHeight = [...model.order].sort((a, b) => levels[b].elevation - levels[a].elevation);
  const v = { mode: 'level', level: 'main', roof: true, exterior: false, cut: null, doors: true, labels: false, order: byHeight, saved: [], drag: 'turn' };
  try { v.saved = JSON.parse(localStorage.getItem(VIEWS_KEY) || '[]'); } catch { v.saved = []; }
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
  const levelBox = name => { const lv = levels[name], pts = [...lv.floorPolys.flat(), ...lv.wallPolys.flat()]; return bbox(pts); };

  // ---- visibility ----------------------------------------------------------------------------------------------
  const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), caps = {}; let clipped = [];
  function structureMaterials() { const s = new Set(); model.group.traverse(o => { if (!o.isMesh) return; let p = o; while (p) { if (p.userData.kind === 'items') return; p = p.parent; } for (const m of [].concat(o.material)) s.add(m); }); return [...s]; }
  function capFor(name) {
    if (caps[name]) return caps[name]; const lv = levels[name], shapes = lv.wallPolys.map(p => new THREE.Shape(p.map(q => new THREE.Vector2(q[0], q[1]))));
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shapes).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2b2826 })); m.userData.noPick = true; m.visible = false; lv.group.add(m); return (caps[name] = m);
  }
  function applyCut() {
    for (const m of clipped) { m.clippingPlanes = null; m.needsUpdate = true; } clipped = [];
    for (const c of Object.values(caps)) c.visible = false;
    if (v.cut == null || v.mode === 'walk') return;
    const lv = levels[v.level]; clipPlane.constant = lv.elevation + v.cut;
    for (const m of structureMaterials()) { m.clippingPlanes = [clipPlane]; m.needsUpdate = true; clipped.push(m); }
    const cap = capFor(v.level); cap.position.y = v.cut - 0.002; cap.visible = true;
  }
  function apply() {
    const act = levels[v.level], iso = (v.mode === 'level' && !v.exterior) || v.mode === 'plan';   // Exterior: every level, the ceilings and the roof
    for (const name of model.order) { const lv = levels[name], above = lv.elevation > act.elevation + 0.01; lv.group.visible = !(iso && above); lv.ceilingGroup.visible = v.mode === 'walk' ? true : iso ? name !== v.level : v.roof; lv.doorGroup.visible = v.doors; }
    if (model.roofGroup) model.roofGroup.visible = v.mode === 'walk' ? true : !iso && v.roof;
    applyCut(); updateLabels(); vp.invalidateShadows?.(); lighting.setFocusLevel?.(v.level); lighting.setOpen?.(v.mode !== 'walk' && (iso || !v.roof)); ctx.itemsView?.updateLamps(); vp.requestRender(4);
  }

  // ---- room labels ---------------------------------------------------------------------------------------------
  const roomLabels = [];
  function updateLabels() {
    for (const l of roomLabels) l.remove(); roomLabels.length = 0;
    if (!ctx.labels || !(v.labels || v.mode === 'plan')) return;
    const lv = levels[v.level], seen = new Set();
    const add = (name, poly, x, y, dims) => { if (!poly || seen.has(name + x.toFixed(1))) return; seen.add(name + x.toFixed(1)); const b = bbox(poly), w = b[2] - b[0], d = b[3] - b[1]; if (w * d < 2.2) return; const text = ctx.units.system === 'metric' || !dims ? `${formatLength(w, ctx.units.system)} × ${formatLength(d, ctx.units.system)}` : dims.replace(/ x /g, ' × '); const l = ctx.labels.add(new THREE.Vector3(x, lv.elevation + 0.05, -y), '', 'room'); l.el.innerHTML = `<b></b><span></span>`; l.el.firstChild.textContent = name; l.el.lastChild.textContent = text; roomLabels.push(l); };
    for (const s of lv.spaces || []) if (s.polygon) add(s.label, s.polygon, s.x, s.y, s.dims);
    for (const r of lv.rooms.values()) if (!r.solid && !(lv.spaces || []).some(s => s.room === r.id || s.room === r.key)) add(r.name, r.polygon, r.center[0], r.center[1], null);
  }
  /** Name of the space at a plan point ("Kitchen", "Bedroom 2", "Main deck"…). */
  ctx.roomLabelAt = (level, x, y) => { const lv = levels[level]; if (!lv) return null; const s = (lv.spaces || []).filter(s => s.polygon && pointInPolygon([x, y], s.polygon)).sort((a, b) => Math.abs(bbox(a.polygon)[2] - bbox(a.polygon)[0]) - Math.abs(bbox(b.polygon)[2] - bbox(b.polygon)[0]))[0]; if (s) return s.label; const r = lv.roomAt(x, y); if (r) return r.name; for (const d of lv.decks || []) if (pointInPolygon([x, y], d.polygon || d)) return d.name || 'Deck'; return null; };

  // ---- camera moves --------------------------------------------------------------------------------------------
  let anim = null;
  function flyTo(pos, target, dur = 0.8, done) {
    const cam = vp.persp, c = vp.controls; if (vp.camera !== cam) { if (pos) cam.position.copy(pos); c.target.copy(target); done?.(); return; }
    anim = { p0: cam.position.clone(), t0: c.target.clone(), p1: pos ? pos.clone() : cam.position.clone().add(target.clone().sub(c.target)), t1: target.clone(), t: 0, dur, done };
  }
  vp.onFrame.push(dt => {
    if (!anim) return; anim.t = Math.min(1, anim.t + dt / anim.dur); const k = ease(anim.t);
    vp.persp.position.lerpVectors(anim.p0, anim.p1, k); vp.controls.target.lerpVectors(anim.t0, anim.t1, k); if (v.mode === 'walk') vp.persp.lookAt(vp.controls.target); vp.requestRender();
    if (anim.t >= 1) { const d = anim.done; anim = null; d?.(); }
  });
  vp.renderer.domElement.addEventListener('pointerdown', () => { if (anim && v.mode !== 'walk') anim = null; });
  function frameLevel(dur = 0.9) {
    const lv = levels[v.level], b = levelBox(v.level), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, diag = Math.hypot(b[2] - b[0], b[3] - b[1]);
    const target = new THREE.Vector3(cx, lv.elevation + 0.6, -cy), dir = vp.persp.position.clone().sub(vp.controls.target); if (dir.lengthSq() < 1e-4) dir.set(-0.6, 0.7, 0.8); dir.normalize(); if (dir.y < 0.45) { dir.y = 0.62; dir.normalize(); }
    const dist = diag * 1.05; flyTo(target.clone().addScaledVector(dir, dist), target, dur);
  }
  /** Whole house in view: every level's outline, from its lowest floor to the roof. */
  function frameHouse(dur = 0.9) {
    const bs = model.order.map(levelBox), b = [Math.min(...bs.map(q => q[0])), Math.min(...bs.map(q => q[1])), Math.max(...bs.map(q => q[2])), Math.max(...bs.map(q => q[3]))];
    const els = model.order.map(n => levels[n].elevation), lo = Math.min(...els), hi = Math.max(...els) + 3, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const target = new THREE.Vector3(cx, (lo + hi) / 2, -cy), dir = vp.persp.position.clone().sub(vp.controls.target); if (dir.lengthSq() < 1e-4) dir.set(-0.6, 0.5, 0.8); dir.normalize(); if (dir.y < 0.25) { dir.y = 0.35; dir.normalize(); }
    const r = Math.hypot(b[2] - b[0], b[3] - b[1], hi - lo) / 2, vf = vp.persp.fov * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * vp.persp.aspect);   // fit a sphere round the house in the narrower field
    flyTo(target.clone().addScaledVector(dir, r / Math.sin(Math.min(vf, hf) / 2) * 1.05), target, dur);
  }
  /** Exterior on: the whole house with its roof in Level view (from Plan or Walk it switches to Level). It and the wall cut exclude each other. */
  function setExterior(on) {
    on = !!on; if (on === v.exterior && (!on || v.mode === 'level')) return;
    v.exterior = on; if (on) v.cut = null; if (on && v.mode !== 'level') setMode('level'); else apply();
    if (v.mode === 'level') (on ? frameHouse : frameLevel)(); emit('viewopt', { key: 'exterior', value: on });
  }
  function fitPlan() {
    const lv = levels[v.level], b = levelBox(v.level), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, o = vp.ortho, w = b[2] - b[0] + 3, h = b[3] - b[1] + 3, asp = vp.size.x / Math.max(1, vp.size.y), half = Math.max(h / 2, w / 2 / asp);
    o.top = half; o.bottom = -half; o.left = -half * asp; o.right = half * asp; o.zoom = 1; o.up.set(0, 0, -1); o.position.set(cx, lv.elevation + 80, -cy); vp.controls.target.set(cx, lv.elevation, -cy); o.lookAt(vp.controls.target); o.updateProjectionMatrix();
  }
  function focusPoint(p, dist) { const c = vp.controls, off = vp.camera.position.clone().sub(c.target), d = Math.min(off.length(), dist || 7.5); if (vp.camera.isOrthographicCamera) { const delta = p.clone().sub(c.target); delta.y = 0; vp.camera.position.add(delta); c.target.add(delta); vp.requestRender(); return; } if (v.mode === 'walk') return; flyTo(p.clone().addScaledVector(off.normalize(), d), p.clone(), 0.6); }
  function focusItem(id) { const it = ctx.store.get(id); if (!it || !it.level) return; if (levels[it.level].group.visible === false || it.level !== v.level) setLevel(it.level, { frame: false }); const lv = levels[it.level]; focusPoint(new THREE.Vector3(it.x, lv.elevation + (it.elev || 0) + it.size.h / 2, -it.y), Math.max(2.6, Math.max(it.size.w, it.size.d, it.size.h) * 2.6)); }
  function flyToRoom(level, key) {
    const lv = levels[level]; if (!lv) return; const s = (lv.spaces || []).find(s => s.id === key || s.label === key), r = lv.rooms.get(key) || [...lv.rooms.values()].find(r => r.id === key || r.name === key);
    const poly = s?.polygon || r?.polygon; if (!poly) return; if (level !== v.level) setLevel(level, { frame: false });
    const b = bbox(poly), c = [s ? s.x : r.center[0], s ? s.y : r.center[1]], diag = Math.hypot(b[2] - b[0], b[3] - b[1]);
    if (v.mode === 'walk') { placeWalker(c[0], c[1]); return; }
    if (v.mode === 'plan') { focusPoint(new THREE.Vector3(c[0], lv.elevation, -c[1])); vp.ortho.zoom = Math.min(6, Math.max(1, (vp.ortho.top - vp.ortho.bottom) / (diag * 1.6))); vp.ortho.updateProjectionMatrix(); return; }
    const t = new THREE.Vector3(c[0], lv.elevation + 0.5, -c[1]), dir = vp.persp.position.clone().sub(vp.controls.target).normalize(); if (dir.y < 0.5) { dir.y = 0.7; dir.normalize(); }
    flyTo(t.clone().addScaledVector(dir, Math.max(5, diag * 1.25)), t, 0.8);
  }

  // ---- walk-through --------------------------------------------------------------------------------------------
  const walk = { yaw: 0, pitch: 0, keys: new Set(), x: 0, y: 0, z: 0, eye: 1.62, look: null };
  const dom = vp.renderer.domElement;
  function canStand(lv, x, y) {
    const onFloor = lv.floorPolys.some(p => pointInPolygon([x, y], p)) || lv.openings.some(o => o.kind !== 'window' && o.along && Math.abs((x - o.center[0]) * o.along[0] + (y - o.center[1]) * o.along[1]) < o.len / 2 - 0.12 && Math.abs(-(x - o.center[0]) * o.along[1] + (y - o.center[1]) * o.along[0]) < (o.thick || 0.15) / 2 + 0.3);
    if (!onFloor) return false; const r = 0.2;
    for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) for (const w of lv.wallPolys) if (pointInPolygon([x + dx, y + dy], w)) return false;
    for (const rm of lv.rooms.values()) if (rm.solid && pointInPolygon([x, y], rm.polygon)) return false;
    return true;
  }
  const nav = createWalkNav(model, ctx.site, canStand); walk.nav = nav;
  function placeWalker(x, y) { const lv = levels[v.level], here = nav.at(x, y, lv.elevation, 0.3); if (here) { walk.x = x; walk.y = y; walk.z = here.z; syncWalker(); return; } walk.z = lv.elevation; if (!canStand(lv, x, y)) { const r = [...lv.rooms.values()].filter(r => !r.solid && !r.outdoor && !r.stair).sort((a, b) => b.area - a.area)[0]; if (r) { x = r.center[0]; y = r.center[1]; } } walk.x = x; walk.y = y; syncWalker(); }
  function syncWalker() { const lv = levels[v.level], cam = vp.persp; cam.position.set(walk.x, walk.z + walk.eye, -walk.y); const cp = Math.cos(walk.pitch); cam.lookAt(cam.position.x + Math.sin(walk.yaw) * cp, cam.position.y + Math.sin(walk.pitch), cam.position.z - Math.cos(walk.yaw) * cp); vp.controls.target.set(cam.position.x + Math.sin(walk.yaw) * cp * 2, cam.position.y + Math.sin(walk.pitch) * 2, cam.position.z - Math.cos(walk.yaw) * cp * 2); lighting.setProbePos?.(cam.position); vp.requestRender(); }
  const turn = (dx, dy, k = 0.0023) => { walk.yaw += dx * k; walk.pitch = Math.max(-1.35, Math.min(1.35, walk.pitch - dy * k)); syncWalker(); };
  document.addEventListener('mousemove', e => { if (v.mode === 'walk' && document.pointerLockElement === dom) turn(e.movementX, e.movementY); });
  dom.addEventListener('pointerdown', e => { if (v.mode !== 'walk' || ctx.activeTool) return; if (e.pointerType === 'mouse' && dom.requestPointerLock && !document.pointerLockElement) { try { const p = dom.requestPointerLock(); p?.catch?.(() => {}); } catch { /* unsupported */ } } walk.look = { x: e.clientX, y: e.clientY }; });
  dom.addEventListener('pointermove', e => { if (v.mode !== 'walk' || !walk.look || document.pointerLockElement === dom) return; turn(-(e.clientX - walk.look.x), -(e.clientY - walk.look.y), 0.004); walk.look = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', () => { walk.look = null; });
  const typing = e => { const t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
  window.addEventListener('keydown', e => { if (v.mode !== 'walk' || typing(e)) return; const k = e.key.toLowerCase(); if (k === 'escape') { setMode('level'); return; } if (k === 'pageup' || k === 'e') { stepLevel(1); return; } if (k === 'pagedown' || k === 'q') { stepLevel(-1); return; } if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) { walk.keys.add(k); e.preventDefault(); } });
  window.addEventListener('keyup', e => walk.keys.delete(e.key.toLowerCase())); window.addEventListener('blur', () => walk.keys.clear());
  // W/A/S/D slide the overview across the ground (not in Walk, which has its own; not while typing or with ⌘/Ctrl/⌥). slide.js
  const slideKeys = new Set(), SLIDE = new Set(['w', 'a', 's', 'd']), _dir = new THREE.Vector3(), _up = new THREE.Vector3();
  window.addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (k === 'shift') { slideKeys.add(k); return; } if (!SLIDE.has(k) || v.mode === 'walk' || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); slideKeys.add(k); vp.requestRender(); });
  window.addEventListener('keyup', e => slideKeys.delete(e.key.toLowerCase())); window.addEventListener('blur', () => slideKeys.clear());
  vp.onFrame.push(dt => {
    if (v.mode === 'walk' || anim || !vp.controls.enabled || ![...slideKeys].some(k => SLIDE.has(k))) return;
    const cam = vp.camera, c = vp.controls; cam.getWorldDirection(_dir); _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const dist = cam.isOrthographicCamera ? (cam.top - cam.bottom) / cam.zoom : cam.position.distanceTo(c.target);
    const [dx, dz] = slideStep({ dir: _dir.toArray(), up: _up.toArray(), keys: slideKeys, dt, dist }); if (!dx && !dz) return;
    c.target.x += dx; c.target.z += dz; cam.position.x += dx; cam.position.z += dz; c.update(); vp.requestRender();
  });
  function stepLevel(d) { const i = byHeight.indexOf(v.level) - d; if (i < 0 || i >= byHeight.length) return; const x = walk.x, y = walk.y; setLevel(byHeight[i], { frame: false }); placeWalker(x, y); }
  /** On-screen joystick input for touch: dx, dy in −1..1. */
  walk.stick = [0, 0];
  vp.onFrame.push(dt => {
    if (v.mode !== 'walk' || anim) return; const K = walk.keys; let f = (K.has('w') || K.has('arrowup') ? 1 : 0) - (K.has('s') || K.has('arrowdown') ? 1 : 0) - walk.stick[1], s = (K.has('d') ? 1 : 0) - (K.has('a') ? 1 : 0) + walk.stick[0];
    const rot = (K.has('arrowright') ? 1 : 0) - (K.has('arrowleft') ? 1 : 0); if (rot) turn(rot * dt * 700, 0);
    if (!f && !s) return; const L = Math.hypot(f, s), sp = (K.has('shift') ? 3.2 : 1.5) * dt / Math.max(1, L), lv = levels[v.level];
    const dx = (Math.sin(walk.yaw) * f + Math.cos(walk.yaw) * s) * sp, dy = (Math.cos(walk.yaw) * f - Math.sin(walk.yaw) * s) * sp;
    // stairs, landings and the outside steps carry the walker between floors
    const n = nav.step(walk, walk.x + dx, walk.y + dy) || nav.step(walk, walk.x + dx, walk.y) || nav.step(walk, walk.x, walk.y + dy); if (!n) return;
    walk.x = n.x; walk.y = n.y; walk.z = n.z;
    if (n.level !== v.level && Math.abs(n.z - levels[n.level].elevation) < 0.3) { walk.auto = true; setLevel(n.level, { frame: false }); walk.auto = false; }
    syncWalker();
  });

  // ---- left-drag: turn or pan. The Pan button makes dragging slide the view; holding Space does it for one drag. ----
  let spaceHeld = false;
  const applyDrag = () => { const c = vp.controls, pan = v.mode === 'plan' || v.drag === 'pan' || spaceHeld; c.mouseButtons.LEFT = pan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; c.mouseButtons.RIGHT = pan && v.mode !== 'plan' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN; c.touches.ONE = pan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE; dom.style.cursor = pan && v.mode !== 'walk' ? 'grab' : ''; };
  function setDrag(d) { v.drag = d === 'pan' ? 'pan' : 'turn'; applyDrag(); emit('viewopt', { key: 'drag', val: v.drag }); }
  window.addEventListener('keydown', e => { if (e.code !== 'Space' || typing(e) || v.mode === 'walk') return; e.preventDefault(); if (!spaceHeld) { spaceHeld = true; applyDrag(); } });
  window.addEventListener('keyup', e => { if (e.code === 'Space' && spaceHeld) { spaceHeld = false; applyDrag(); } });
  window.addEventListener('blur', () => { if (spaceHeld) { spaceHeld = false; applyDrag(); } });
  // Shift + drag pans, over pieces too (interact.js; ⌥-drag draws the selection box, Andry 2026-12-11): show the hand while Shift is down, the closed hand while dragging
  const shiftPan = on => dom.classList.toggle('pan-key', !!on && v.mode !== 'walk');
  window.addEventListener('keydown', e => { if (e.key === 'Shift' && !typing(e)) shiftPan(true); });
  window.addEventListener('keyup', e => { if (e.key === 'Shift') shiftPan(false); });
  window.addEventListener('pointermove', e => { if (dom.classList.contains('pan-key') !== (e.shiftKey && v.mode !== 'walk') && !e.buttons) shiftPan(e.shiftKey); });   // Shift pressed or let go while another window had the keys
  window.addEventListener('blur', () => shiftPan(false));
  // ---- modes ---------------------------------------------------------------------------------------------------
  const orbitState = { pos: null, target: null };
  function setMode(mode, { silent } = {}) {
    if (mode === 'orbit') mode = 'level';   // the dollhouse view was removed; old saved views open as Level
    if (!['level', 'plan', 'walk'].includes(mode) || mode === v.mode) return; const prev = v.mode, c = vp.controls;
    if (prev === 'walk') { if (document.pointerLockElement === dom) document.exitPointerLock?.(); vp.persp.fov = 50; vp.persp.near = 0.08; vp.persp.updateProjectionMatrix(); walk.keys.clear(); }
    if (prev === 'plan') { vp.setCamera(vp.persp); c.enableRotate = true; }
    if (prev === 'level' && (mode === 'plan' || mode === 'walk')) { orbitState.pos = vp.persp.position.clone(); orbitState.target = c.target.clone(); }
    v.mode = mode; c.enabled = mode !== 'walk'; anim = null;
    if (mode === 'plan') { fitPlan(); vp.setCamera(vp.ortho); c.enableRotate = false; }
    else if (mode === 'walk') { const t = c.target, f = vp.persp.getWorldDirection(new THREE.Vector3()); walk.yaw = Math.atan2(f.x, -f.z); walk.pitch = 0; vp.persp.fov = 68; vp.persp.near = 0.05; vp.persp.updateProjectionMatrix(); placeWalker(t.x, -t.z); }
    else if (prev === 'plan' || prev === 'walk') { if (orbitState.pos) { vp.persp.position.copy(orbitState.pos); c.target.copy(orbitState.target); } frameLevel(0.6); }
    else frameLevel(0.7);
    if (mode !== 'walk') lighting.setProbePos?.(null);
    applyDrag(); apply(); if (!silent) emit('mode', { mode });
  }
  function setLevel(name, { frame = true } = {}) {
    if (!levels[name]) return; const changed = name !== v.level; v.level = name; apply();
    if (v.mode === 'plan') fitPlan(); else if (v.mode === 'walk') { if (!walk.auto) placeWalker(walk.x, walk.y); } else if (frame) frameLevel();
    if (changed) emit('level', { level: name });
  }
  const set = (k, val) => { if (k === 'exterior') return setExterior(val); v[k] = val; if (k === 'cut' && val != null) v.exterior = false; apply(); emit('viewopt', { key: k, value: val }); };

  // ---- saved views, stills, tour -------------------------------------------------------------------------------
  const persist = () => { try { localStorage.setItem(VIEWS_KEY, JSON.stringify(v.saved)); } catch { /* storage full or blocked */ } };
  function saveView(name) { const cam = vp.camera; v.saved.push({ name: String(name || `View ${v.saved.length + 1}`).slice(0, 40), mode: v.mode, level: v.level, pos: cam.position.toArray(), target: vp.controls.target.toArray(), zoom: cam.zoom, yaw: walk.yaw, pitch: walk.pitch, roof: v.roof, exterior: v.exterior }); persist(); emit('views'); }
  function removeView(i) { v.saved.splice(i, 1); persist(); emit('views'); }
  function applyView(i) {
    const s = v.saved[i]; if (!s) return; v.roof = s.roof !== false; v.exterior = !!s.exterior; setMode(s.mode); if (s.level !== v.level) setLevel(s.level, { frame: false }); anim = null;
    if (s.mode === 'walk') { walk.x = s.pos[0]; walk.y = -s.pos[2]; walk.z = s.pos[1] - walk.eye; walk.yaw = s.yaw || 0; walk.pitch = s.pitch || 0; syncWalker(); }
    else if (s.mode === 'plan') { vp.ortho.position.fromArray(s.pos); vp.controls.target.fromArray(s.target); vp.ortho.zoom = s.zoom || 1; vp.ortho.updateProjectionMatrix(); vp.controls.update(); }
    else flyTo(new THREE.Vector3().fromArray(s.pos), new THREE.Vector3().fromArray(s.target), 0.9);
    apply(); emit('mode', { mode: v.mode }); emit('level', { level: v.level });
  }
  /** PNG of the current view at `scale`× the on-screen resolution. Returns a data URL. */
  function capture(scale = 2) {
    const r = vp.renderer, pr = vp.basePixelRatio(); vp.setPixelRatio(Math.min(4, pr * scale)); r.shadowMap.needsUpdate = true; vp.renderNow(); const url = r.domElement.toDataURL('image/png'); vp.setPixelRatio(pr); vp.requestRender(); return url;
  }
  let tour = null;
  function stopTour() { if (!tour) return; tour = null; document.body.classList.remove('presenting'); emit('tour', { on: false }); }
  function startTour() {
    const stops = []; for (const name of ['main', 'upper', 'lower', 'adu']) { const lv = levels[name]; if (!lv) continue; const list = (lv.spaces || []).filter(s => s.polygon && s.dims).map(s => ({ poly: s.polygon, c: [s.x, s.y] })); for (const s of list) { const b = bbox(s.poly); if ((b[2] - b[0]) * (b[3] - b[1]) < 9) continue; let best = null; for (const p of s.poly) { const q = [p[0] + (s.c[0] - p[0]) * 0.22, p[1] + (s.c[1] - p[1]) * 0.22]; if (!canStand(lv, q[0], q[1])) continue; const d = Math.hypot(q[0] - s.c[0], q[1] - s.c[1]); if (!best || d > best.d) best = { q, d }; } if (best) stops.push({ level: name, from: best.q, to: s.c }); } }
    if (!stops.length) return; setMode('walk'); document.body.classList.add('presenting'); tour = { stops, i: -1, t: 99 }; emit('tour', { on: true });
  }
  vp.onFrame.push(dt => {
    if (!tour || v.mode !== 'walk') { if (tour && v.mode !== 'walk') stopTour(); return; } tour.t += dt;
    if (tour.t > 9) { tour.t = 0; tour.i = (tour.i + 1) % tour.stops.length; const s = tour.stops[tour.i]; if (s.level !== v.level) setLevel(s.level, { frame: false }); walk.x = s.from[0]; walk.y = s.from[1]; walk.z = levels[s.level].elevation; tour.yaw0 = Math.atan2(s.to[0] - s.from[0], s.to[1] - s.from[1]); walk.pitch = -0.06; }
    walk.yaw = tour.yaw0 + Math.sin((tour.t / 9 - 0.5) * 1.6) * 0.42; syncWalker();
  });
  window.addEventListener('keydown', e => { if (tour && e.key === 'Escape') stopTour(); });

  /** Stand at a plan point on a level and face a compass-free heading (yaw: 0 looks toward +y). Used by the view-only page (viewer.js). */
  function standAt(level, x, y, yaw = 0, pitch = 0) { stopTour(); if (v.mode !== 'walk') setMode('walk', { silent: true }); if (level !== v.level) { walk.auto = true; setLevel(level, { frame: false }); walk.auto = false; } placeWalker(x, y); walk.yaw = yaw; walk.pitch = pitch; syncWalker(); vp.requestRender(6); }
  Object.assign(v, { standAt, setDrag, setMode, setLevel, set, apply, flyTo, flyToRoom, focusPoint, focusItem, frameLevel, frameHouse, setExterior, toggleRoof: b => set('roof', !!b), setWallCut: m => set('cut', m == null ? null : +m), saveView, applyView, removeView, capture, startTour, stopTour, touring: () => !!tour, walk, updateLabels, canStand });
  bus.addEventListener('units', updateLabels);
  apply(); return v;
}
