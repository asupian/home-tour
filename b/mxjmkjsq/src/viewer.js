// View-only page (view.html): the same house and furniture, no tools and nothing that can be moved or saved.
// Room buttons put you in a room; drag to look around; hold Walk to step forward.
import * as THREE from 'three';
import { detectTier } from './quality.js';
import { createViewport } from './viewport.js';
import { buildHouse } from './house.js';
import { buildRoof } from './roof.js';
import { buildBuiltins } from './builtins.js';
import { buildSite } from './site.js';
import { setPalette, setDetail } from './materials.js';
import { createLighting } from './lighting.js';
import { zonedDate } from './sun.js';
import { ItemStore } from './items.js';
import { getDef } from './furniture/index.js';
import { createItemsView } from './itemsview.js';
import { createViews } from './views.js';
import { buildTrim } from './trim.js';
import { pointInPolygon, bbox } from './geom.js';
import { createGovernor } from './governor.js';

const J = async p => { const r = await fetch(new URL('../' + p, import.meta.url)); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// One entry per place a visitor can go. space = the room's label in house.json; at/look override the automatic standing point.
const FLOORS = [
  { name: 'Main floor', level: 'main', stops: [
    { name: 'Living room', space: 'Living Room' }, { name: 'Kitchen & dining', space: 'Kitchen' }, { name: 'Deck', space: 'Balcony' },
    { name: "Sky's room", space: 'Bedroom' }, { name: 'Bathroom', space: 'Bathroom' }, { name: 'Entry', space: 'Foyer' }, { name: 'Courtyard', at: [-5.6, -9.4], look: [-2.4, -6.2] }] },
  { name: 'Upstairs', level: 'upper', stops: [{ name: 'Guest room', space: 'Bedroom' }, { name: 'Guest bathroom', space: 'Bathroom' }] },
  { name: 'Downstairs', level: 'lower', stops: [{ name: 'Primary bedroom', space: 'Primary Bedroom' }, { name: 'Office', space: 'Office' }, { name: 'Bathroom', space: 'Bathroom' }, { name: 'Laundry', space: 'Laundry Room' }] },
  { name: 'Apartment', level: 'adu', stops: [{ name: 'Living room', space: 'Living Room' }, { name: 'Bedroom', space: 'Bedroom' }, { name: 'Bathroom', space: 'Bathroom' }] },
];

export async function startViewer() {
  const [house, levels, site, builtins, layout] = await Promise.all(['house', 'levels', 'site', 'builtins', 'shared-layout'].map(n => J(`data/${n}.json`)));
  // Phones get the middle setting 'mid' (quality.js): sharp picture, full-size textures, soft shadows, corner shading at rest; light plant and lamp counts.
  // (Full desktop quality on phones was tried first, 2026-12-09: Andry found it "quite laggy".) Computers get 'full'.
  // Phone quality ladder (STEP_KEY, kept in this browser), best first. Each row: graphics setting, sharpness of the still picture (times the
  // screen's own pixels, never above the screen), full-size textures or not.
  //   0 full x2.5 | 1 full x2 | 2 mid x2.5 | 3 mid x2 | 4 mid x2 half textures | 5 lite2 x2 | 6 lite x1.5
  // (x3 is gone: at three times the pixels an iPhone ran out of memory while loading, 2026-12-09.)
  // A phone starts at step START, the best one seen to load and run smoothly on an iPhone, and climbs from there (starting at the top crashed while loading). It moves DOWN a step when a load does not finish (BOOT_KEY marks a load in progress and is cleared once the house
  // has been on screen 8 s; the Claude app's page viewer ran out of memory on an early version) or when it is too slow even at the lowest moving
  // sharpness; such a step is remembered as bad (BAD_KEY) and never retried. It moves UP a step on the next visit after running smoothly at
  // full moving sharpness with effects on (ROOM_KEY). Andry, 2026-12-09: "Up quality until lag is just about to be perceptible".
  const LADDER = [['full', 2.5, true], ['full', 2, true], ['mid', 2.5, true], ['mid', 2, true], ['mid', 2, false], ['lite2', 2, false], ['lite', 1.5, false]], START = 2, LAST = LADDER.length - 1;
  const STEP_KEY = 'home3d.q4.step', BOOT_KEY = 'home3d.q4.booting', BAD_KEY = 'home3d.q4.bad', ROOM_KEY = 'home3d.q4.room', SCALE_KEY = 'home3d.q4.scale', phone = detectTier() === 'lite';
  const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del: k => { try { localStorage.removeItem(k); } catch { /* blocked */ } } };
  const num = (k, d) => { const v = parseInt(ls.get(k) ?? '', 10); return Number.isFinite(v) ? v : d; };
  let step = Math.min(LAST, Math.max(0, num(STEP_KEY, START))), bad = Math.max(-1, num(BAD_KEY, -1));
  if (phone && ls.get(BOOT_KEY) === '1' && step < LAST) { bad = Math.max(bad, step); ls.set(BAD_KEY, String(bad)); ls.set(STEP_KEY, String(++step)); ls.del(SCALE_KEY); }   // the last load died part-way
  else if (phone && ls.get(ROOM_KEY) === '1' && step > 0 && step - 1 > bad) { ls.set(STEP_KEY, String(--step)); ls.del(SCALE_KEY); }
  ls.del(ROOM_KEY);
  if (phone && !ls.set(BOOT_KEY, '1')) step = Math.max(step, 4);                            // nothing can be remembered here: play safe
  const [tier, stillPR, fullTex] = phone ? LADDER[step] : LADDER[0]; document.body.classList.add('tier-' + tier); setDetail(fullTex);
  const light = tier === 'full' ? 'full' : 'lite';   // what the lamp, plant and hillside code is told
  const goLite = () => { if (step >= LAST || !ls.set(STEP_KEY, String(step + 1))) return; ls.set(BAD_KEY, String(Math.max(bad, step))); ls.del(BOOT_KEY); ls.del(SCALE_KEY); location.reload(); };
  const vp = createViewport(document.getElementById('view'), tier);
  if (phone) vp.setPixelRatio(Math.min(window.devicePixelRatio || 1, stillPR));
  setPalette({ stucco: levels.exteriorColor, trim: levels.trimColor, roofing: levels.roof?.color });
  const model = buildHouse(house, levels); buildRoof(model); buildBuiltins(builtins, model, light); buildSite(site, model); buildTrim(model); vp.scene.add(model.group);
  const lighting = createLighting(vp.scene, vp.renderer, model, site, tier); lighting.onChange = () => { vp.invalidateShadows?.(); vp.requestRender(); };
  const bus = new EventTarget(), store = new ItemStore({ sizeFor: t => getDef(t)?.size || null });
  const ctx = { vp, model, site, lighting, tier: light, sharpPano: tier !== 'lite', THREE, bus, store, units: { system: 'imperial' }, tools: {}, activeTool: null, time: { dateStr: '2026-06-21', hours: 10 }, viewOnly: true };
  window.__app = ctx;
  ctx.itemsView = createItemsView(ctx);
  ctx.views = createViews(ctx);
  store.loadJSON({ version: 1, items: layout.items });
  lighting.setTime(zonedDate(ctx.time.dateStr, ctx.time.hours, site.timezone)); ctx.itemsView.updateLamps?.();
  const V = ctx.views, nav = V.walk.nav;

  // ---- where to stand in a room: the clear spot farthest from the middle, looking back across the room ----
  const blockers = level => store.all().filter(i => i.level === level && i.visible !== false && (i.elev || 0) < 1.2 && i.size.h > 0.25).map(i => { const r = (i.rot || 0) * Math.PI / 180; return { x: i.x, y: i.y, c: Math.cos(r), s: Math.sin(r), w: i.size.w / 2 + 0.3, d: i.size.d / 2 + 0.3 }; });
  const hits = (B, x, y) => B.some(b => { const dx = x - b.x, dy = y - b.y; return Math.abs(dx * b.c + dy * b.s) < b.w && Math.abs(-dx * b.s + dy * b.c) < b.d; });
  function plan(floor, stop) {
    const lv = model.levels[floor.level], z = lv.elevation;
    if (stop.at) return { level: floor.level, x: stop.at[0], y: stop.at[1], yaw: Math.atan2(stop.look[0] - stop.at[0], stop.look[1] - stop.at[1]) };
    const sp = (lv.spaces || []).find(s => s.label === stop.space && s.polygon); if (!sp) return null;
    const B = blockers(floor.level), b = bbox(sp.polygon), ok = (x, y) => !!nav.at(x, y, z, 0.3) && !hits(B, x, y);
    let best = null;
    for (let x = b[0] + 0.3; x < b[2] - 0.2; x += 0.2) for (let y = b[1] + 0.3; y < b[3] - 0.2; y += 0.2) {
      if (!pointInPolygon([x, y], sp.polygon) || !ok(x, y) || ![[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].every(([dx, dy]) => nav.at(x + dx, y + dy, z, 0.3))) continue;
      const d = Math.hypot(x - sp.x, y - sp.y); if (d < 0.5) continue;
      const ux = (sp.x - x) / d, uy = (sp.y - y) / d; if ([0.4, 0.8, 1.2, 1.6].some(t => t < d && hits(B, x + ux * t, y + uy * t))) continue;   // nothing right in front of you
      if (!best || d > best.d) best = { x, y, d };
    }
    if (!best) best = { x: sp.x, y: sp.y };
    const look = stop.look || [sp.x, sp.y];
    return { level: floor.level, x: best.x, y: best.y, yaw: Math.atan2(look[0] - best.x, look[1] - best.y) };
  }
  const stops = []; for (const f of FLOORS) for (const s of f.stops) { const p = plan(f, s); if (p) stops.push({ ...p, name: s.name, floor: f.name, space: s.space || null }); }

  // ---- the page: room name with Back / Next, a row of floors, a row of rooms, a Walk button ----
  const ui = document.getElementById('ui'), bar = el('div', 'v-bar'), top = el('div', 'v-top'), floorsRow = el('div', 'v-floors'), roomsRow = el('div', 'v-rooms');
  const prev = el('button', 'v-step', '‹'), next = el('button', 'v-step', '›'), title = el('div', 'v-title'), hint = el('div', 'v-hint', 'Drag to look around'), walkBtn = el('button', 'v-walk', 'Hold to walk'), modeBtn = el('button', 'v-mode', 'Dollhouse view');
  prev.setAttribute('aria-label', 'Previous room'); next.setAttribute('aria-label', 'Next room');
  top.append(prev, title, next); bar.append(floorsRow, roomsRow); ui.append(top, hint, walkBtn, modeBtn, bar);
  let cur = -1, shownFloor = null;
  // an upright phone sees a narrow slice of the room: open the lens up
  const wide = () => { if (V.mode !== 'walk') return; const c = vp.persp, f = c.aspect < 0.8 ? 92 : c.aspect < 1.2 ? 80 : 68; if (c.fov !== f) { c.fov = f; c.updateProjectionMatrix(); vp.requestRender(4); } };
  window.addEventListener('resize', () => setTimeout(wide, 50));
  function drawRooms(floor) {
    shownFloor = floor; roomsRow.replaceChildren(); for (const b of floorsRow.children) b.classList.toggle('on', b.textContent === floor);
    stops.forEach((s, i) => { if (s.floor !== floor) return; const b = el('button', 'v-room' + (i === cur ? ' on' : ''), s.name); b.onclick = () => go(i); roomsRow.append(b); });
  }
  function go(i) {
    cur = (i + stops.length) % stops.length; const s = stops[cur];
    if (doll) { if (V.mode !== 'level') V.setMode('level', { silent: true }); if (s.space) V.flyToRoom(s.level, s.space); else V.setLevel(s.level); }
    else { V.standAt(s.level, s.x, s.y, s.yaw, -0.1); wide(); }
    title.replaceChildren(el('small', '', s.floor), el('span', '', s.name)); drawRooms(s.floor);
    roomsRow.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  for (const f of FLOORS) { if (!stops.some(s => s.floor === f.name)) continue; const b = el('button', 'v-floor', f.name); b.onclick = () => { const i = stops.findIndex(s => s.floor === f.name); if (!doll) return go(i); cur = i; V.setLevel(f.level); title.replaceChildren(el('small', '', 'Dollhouse'), el('span', '', f.name)); drawRooms(f.name); roomsRow.querySelector('.on')?.classList.remove('on'); }; floorsRow.append(b); }
  // Dollhouse view (Andry, 2026-12-09): look down into one whole floor with the ceiling off; drag spins it, pinch zooms, a room button flies to that room.
  let doll = false;
  modeBtn.onclick = () => {
    doll = !doll; document.body.classList.toggle('doll', doll); modeBtn.textContent = doll ? 'Walk inside' : 'Dollhouse view'; hint.textContent = doll ? (matchMedia('(pointer: fine)').matches ? 'Drag to spin · scroll to zoom · W A S D to move' : 'Drag to spin · pinch to zoom') : 'Drag to look around'; hint.classList.remove('gone'); setTimeout(() => hint.classList.add('gone'), 2500);
    if (!doll) return go(cur);
    const st = stops[cur]; V.setMode('level', { silent: true }); { const c = vp.persp; c.fov = c.aspect < 0.8 ? 72 : 50; c.updateProjectionMatrix(); }   // an upright phone needs a wider lens to fit a floor
    V.setLevel(st.level); V.frameLevel(0.6); title.replaceChildren(el('small', '', 'Dollhouse'), el('span', '', st.floor)); roomsRow.querySelector('.on')?.classList.remove('on');
  };
  prev.onclick = () => go(cur - 1); next.onclick = () => go(cur + 1);
  const walkOn = on => e => { e.preventDefault(); V.walk.stick[1] = on ? -1 : 0; walkBtn.classList.toggle('on', on); vp.requestRender(); };
  walkBtn.addEventListener('pointerdown', walkOn(true)); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) walkBtn.addEventListener(t, walkOn(false));
  walkBtn.addEventListener('contextmenu', e => e.preventDefault());
  vp.renderer.domElement.addEventListener('pointerdown', () => hint.classList.add('gone'), { once: true });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); } }, true);   // Escape would leave the walk view; this page has no other view

  go(0); modeBtn.click();   // open in the dollhouse view (Andry, 2026-12-09)
  // Tap the room name three times: a line of numbers about this device's picture settings, for fault-finding from a screenshot.
  { const diag = el('div', 'v-diag'); diag.hidden = true; ui.append(diag); let taps = 0, tapT = 0;
    const fill = () => { const r = vp.renderer, c = r.domElement, gl = r.getContext(), g = vp.gov; diag.textContent = `step ${phone ? step : '-'} · ${tier} · bad ${bad} · screen ${window.devicePixelRatio}x · drawn ${r.getPixelRatio().toFixed(2)}x · ${c.width}×${c.height} px for ${c.clientWidth}×${c.clientHeight} · moving ${g ? g.scale.toFixed(2) + (g.steady ? '+fx' : '') + ' @ ' + g.p75.toFixed(0) + ' ms' : '-'} · AO ${vp.gtao ? 'on' : 'off'} · tex ${r.capabilities.maxTextureSize} · ${gl.getParameter(gl.VERSION)}`; };
    top.style.pointerEvents = 'auto'; title.addEventListener('click', () => { const t = Date.now(); taps = t - tapT < 600 ? taps + 1 : 1; tapT = t; if (taps >= 3) { taps = 0; diag.hidden = !diag.hidden; if (!diag.hidden) fill(); } });
    setInterval(() => { if (!diag.hidden) fill(); }, 1000); }
  if (phone) setTimeout(() => ls.del(BOOT_KEY), 8000);
  if (phone) {
    // the moving sharpness tunes itself from measured frame times (governor.js); what it learns is kept for the next visit
    vp.gov = createGovernor({ start: parseFloat(ls.get(SCALE_KEY)) || 1, onScale: k => ls.set(SCALE_KEY, k.toFixed(3)), onRoom: () => ls.set(ROOM_KEY, '1'), onHopeless: goLite,
      onSteady: on => { vp.steady = on; } });   // corner shading and lamp glow stay on while the view moves, when the phone has the speed for it
    vp.renderer.domElement.addEventListener('webglcontextlost', goLite);
  }
  document.getElementById('boot').classList.add('done'); vp.requestRender(10);
  // the hillside, trees and the view from the deck load after the first picture
  try { ctx.scenery = await (await import('./scenery.js')).createScenery(ctx); vp.requestRender(6); } catch (e) { console.warn('scenery unavailable', e); }
  return ctx;
}

startViewer().catch(err => { console.error(err); const b = document.getElementById('boot'); if (b) b.querySelector('.boot-sub').textContent = 'Could not load: ' + err.message; });
