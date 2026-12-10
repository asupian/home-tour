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

const J = async p => { const r = await fetch(p); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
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
  // Phone quality steps (STEP_KEY, kept in this browser): 0 = 'mid' with full-size textures, 1 = 'mid' with half-size textures, 2 = 'lite2', 3 = 'lite'.
  // A phone starts at 0 and moves down a step when a load did not finish (the Claude app showed "Couldn't load" at step 0: its page
  // viewer ran out of memory) or when it cannot keep up. BOOT_KEY marks a load in progress; it is cleared once the house has been on screen 8 s.
  const STEP_KEY = 'home3d.viewStep', BOOT_KEY = 'home3d.viewBooting', phone = detectTier() === 'lite';
  const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del: k => { try { localStorage.removeItem(k); } catch { /* blocked */ } } };
  let step = Math.min(3, Math.max(0, parseInt(ls.get(STEP_KEY) || '0', 10) || 0));
  // BAD_KEY: the best step that has failed here (crashed while loading, or too slow even at the lowest moving sharpness): never go back to it or above.
  // ROOM_KEY: last visit ran at full moving sharpness with time to spare, so this visit tries one step up (unless that step is known bad).
  const BAD_KEY = 'home3d.viewBad', ROOM_KEY = 'home3d.viewRoom', SCALE_KEY = 'home3d.viewScale';
  let bad = parseInt(ls.get(BAD_KEY) ?? '-1', 10); if (!(bad >= -1)) bad = -1;
  if (phone && ls.get(BOOT_KEY) === '1' && step < 3) { bad = Math.max(bad, step); ls.set(BAD_KEY, String(bad)); ls.set(STEP_KEY, String(++step)); ls.del(SCALE_KEY); }   // the last load died part-way
  else if (phone && ls.get(ROOM_KEY) === '1' && step > 0 && step - 1 > bad) { ls.set(STEP_KEY, String(--step)); ls.del(SCALE_KEY); }
  ls.del(ROOM_KEY);
  if (phone && !ls.set(BOOT_KEY, '1')) step = Math.max(step, 1);                            // nothing can be remembered here: play safe
  const tier = !phone ? 'full' : step === 3 ? 'lite' : step === 2 ? 'lite2' : 'mid'; document.body.classList.add('tier-' + tier); setDetail(tier === 'full' || (tier === 'mid' && step === 0));
  const light = tier === 'full' ? 'full' : 'lite';   // what the lamp, plant and hillside code is told
  const goLite = () => { if (step >= 3 || !ls.set(STEP_KEY, String(step + 1))) return; ls.set(BAD_KEY, String(Math.max(bad, step))); ls.del(BOOT_KEY); ls.del(SCALE_KEY); location.reload(); };
  const vp = createViewport(document.getElementById('view'), tier);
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
  const stops = []; for (const f of FLOORS) for (const s of f.stops) { const p = plan(f, s); if (p) stops.push({ ...p, name: s.name, floor: f.name }); }

  // ---- the page: room name with Back / Next, a row of floors, a row of rooms, a Walk button ----
  const ui = document.getElementById('ui'), bar = el('div', 'v-bar'), top = el('div', 'v-top'), floorsRow = el('div', 'v-floors'), roomsRow = el('div', 'v-rooms');
  const prev = el('button', 'v-step', '‹'), next = el('button', 'v-step', '›'), title = el('div', 'v-title'), hint = el('div', 'v-hint', 'Drag to look around'), walkBtn = el('button', 'v-walk', 'Hold to walk');
  prev.setAttribute('aria-label', 'Previous room'); next.setAttribute('aria-label', 'Next room');
  top.append(prev, title, next); bar.append(floorsRow, roomsRow); ui.append(top, hint, walkBtn, bar);
  let cur = -1, shownFloor = null;
  // an upright phone sees a narrow slice of the room: open the lens up
  const wide = () => { const c = vp.persp, f = c.aspect < 0.8 ? 92 : c.aspect < 1.2 ? 80 : 68; if (c.fov !== f) { c.fov = f; c.updateProjectionMatrix(); vp.requestRender(4); } };
  window.addEventListener('resize', () => setTimeout(wide, 50));
  function drawRooms(floor) {
    shownFloor = floor; roomsRow.replaceChildren(); for (const b of floorsRow.children) b.classList.toggle('on', b.textContent === floor);
    stops.forEach((s, i) => { if (s.floor !== floor) return; const b = el('button', 'v-room' + (i === cur ? ' on' : ''), s.name); b.onclick = () => go(i); roomsRow.append(b); });
  }
  function go(i) {
    cur = (i + stops.length) % stops.length; const s = stops[cur];
    V.standAt(s.level, s.x, s.y, s.yaw, -0.1); wide();
    title.replaceChildren(el('small', '', s.floor), el('span', '', s.name)); drawRooms(s.floor);
    roomsRow.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  for (const f of FLOORS) { if (!stops.some(s => s.floor === f.name)) continue; const b = el('button', 'v-floor', f.name); b.onclick = () => go(stops.findIndex(s => s.floor === f.name)); floorsRow.append(b); }
  prev.onclick = () => go(cur - 1); next.onclick = () => go(cur + 1);
  const walkOn = on => e => { e.preventDefault(); V.walk.stick[1] = on ? -1 : 0; walkBtn.classList.toggle('on', on); vp.requestRender(); };
  walkBtn.addEventListener('pointerdown', walkOn(true)); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) walkBtn.addEventListener(t, walkOn(false));
  walkBtn.addEventListener('contextmenu', e => e.preventDefault());
  vp.renderer.domElement.addEventListener('pointerdown', () => hint.classList.add('gone'), { once: true });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); } }, true);   // Escape would leave the walk view; this page has no other view

  go(0);
  // Tap the room name three times: a line of numbers about this device's picture settings, for fault-finding from a screenshot.
  { const diag = el('div', 'v-diag'); diag.hidden = true; ui.append(diag); let taps = 0, tapT = 0;
    const fill = () => { const r = vp.renderer, c = r.domElement, gl = r.getContext(), g = vp.gov; diag.textContent = `step ${phone ? step : '-'} · ${tier} · bad ${bad} · screen ${window.devicePixelRatio}x · drawn ${r.getPixelRatio().toFixed(2)}x · ${c.width}×${c.height} px for ${c.clientWidth}×${c.clientHeight} · moving ${g ? g.scale.toFixed(2) + ' @ ' + g.p75.toFixed(0) + ' ms' : '-'} · AO ${vp.gtao ? 'on' : 'off'} · tex ${r.capabilities.maxTextureSize} · ${gl.getParameter(gl.VERSION)}`; };
    top.style.pointerEvents = 'auto'; title.addEventListener('click', () => { const t = Date.now(); taps = t - tapT < 600 ? taps + 1 : 1; tapT = t; if (taps >= 3) { taps = 0; diag.hidden = !diag.hidden; if (!diag.hidden) fill(); } });
    setInterval(() => { if (!diag.hidden) fill(); }, 1000); }
  if (phone) setTimeout(() => ls.del(BOOT_KEY), 8000);
  if (phone) {
    // the moving sharpness tunes itself from measured frame times (governor.js); what it learns is kept for the next visit
    vp.gov = createGovernor({ start: parseFloat(ls.get(SCALE_KEY)), onScale: k => ls.set(SCALE_KEY, k.toFixed(3)), onRoom: () => ls.set(ROOM_KEY, '1'), onHopeless: goLite });
    vp.renderer.domElement.addEventListener('webglcontextlost', goLite);
  }
  document.getElementById('boot').classList.add('done'); vp.requestRender(10);
  // the hillside, trees and the view from the deck load after the first picture
  try { ctx.scenery = await (await import('./scenery.js')).createScenery(ctx); vp.requestRender(6); } catch (e) { console.warn('scenery unavailable', e); }
  return ctx;
}

startViewer().catch(err => { console.error(err); const b = document.getElementById('boot'); if (b) b.querySelector('.boot-sub').textContent = 'Could not load: ' + err.message; });
