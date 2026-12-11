// Item store: every placed or unplaced piece of furniture, with undo/redo and change events.
// item: {id, type, name, layer:'staging'|'mine'|'new', level, room, x, y, elev, rot, size:{w,d,h}, opts, visible, locked, estimated, note?}
const MIN = 0.02, MAX = 15, LAYERS = ['staging', 'mine', 'new'];
const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const okLen = v => Number.isFinite(v) && v >= MIN && v <= MAX;

function clean(raw, defaults) {
  const s = raw.size && typeof raw.size === 'object' ? raw.size : {}, d = defaults || { w: 0.6, d: 0.6, h: 0.6 };
  const dim = k => { const n = Number(s[k]); return okLen(n) ? n : Math.min(MAX, Math.max(MIN, n > 0 && Number.isFinite(n) ? n : d[k])); };
  const it = { ...raw, type: String(raw.type || 'unknown'), name: String(raw.name || raw.type || 'Item'), layer: LAYERS.includes(raw.layer) ? raw.layer : 'new', level: raw.level ?? null, room: raw.room ?? null,
    x: num(raw.x), y: num(raw.y), elev: num(raw.elev), rot: num(raw.rot), size: { w: dim('w'), d: dim('d'), h: dim('h') }, opts: raw.opts && typeof raw.opts === 'object' ? { ...raw.opts } : {},
    visible: raw.visible !== false, locked: !!raw.locked, estimated: !!raw.estimated };
  return it;
}

export class ItemStore extends EventTarget {
  constructor({ sizeFor } = {}) { super(); this.items = new Map(); this.undoStack = []; this.redoStack = []; this.tx = null; this.seq = 1; this.sizeFor = sizeFor || (() => null); this.onHeld = null; this._own = false; }
  /** A held transaction (a dropped set whose ghosts wait for Enter / Esc): onHeld settles it. Any other edit calls it first,
   *  so that edit becomes its own undo step instead of joining the held one. Edits inside own(fn) belong to the held step. */
  _settle() { if (this.onHeld && !this._own) { const f = this.onHeld; this.onHeld = null; f(); } }
  /** Settle a held step now (callers that check `tx === null` to own a transaction call this first). */
  settle() { this._settle(); }
  own(fn) { const o = this._own; this._own = true; try { return fn(); } finally { this._own = o; } }
  _id() { let id; do { id = 'i' + (this.seq++).toString(36) + Math.random().toString(36).slice(2, 6); } while (this.items.has(id)); return id; }
  _snap() { return JSON.stringify([...this.items.values()]); }
  _restore(s) { this.items = new Map(JSON.parse(s).map(i => [i.id, i])); }
  _record(before) { if (this.tx !== null) return; this.undoStack.push(before); if (this.undoStack.length > 200) this.undoStack.shift(); this.redoStack.length = 0; }
  _emit(ids, reason) { this.dispatchEvent(new CustomEvent('change', { detail: { ids, reason } })); }
  /** Group several updates (a drag) into one undo step. */
  begin() { this._settle(); if (this.tx === null) this.tx = this._snap(); }
  commit() { if (this.tx === null) return; const b = this.tx; this.tx = null; if (b !== this._snap()) this._record(b); }
  add(raw) { this._settle(); const before = this._snap(), it = clean(raw, this.sizeFor(raw.type)); it.id = raw.id && !this.items.has(raw.id) ? String(raw.id) : this._id(); this.items.set(it.id, it); this._record(before); this._emit([it.id], 'add'); return it.id; }
  get(id) { return this.items.get(id) || null; }
  all() { return [...this.items.values()]; }
  byLayer(layer) { return this.all().filter(i => i.layer === layer); }
  /** Returns false (and changes nothing) when the patch holds an invalid size or position. */
  update(id, patch) {
    this._settle(); const it = this.items.get(id); if (!it || !patch) return false;
    const next = { ...it, ...patch };
    if (patch.size) { next.size = { ...it.size, ...patch.size }; for (const k of ['w', 'd', 'h']) if (!okLen(Number(next.size[k]))) return false; next.size = { w: +next.size.w, d: +next.size.d, h: +next.size.h }; if (patch.estimated === undefined) next.estimated = false; }
    for (const k of ['x', 'y', 'elev', 'rot']) if (k in patch && !Number.isFinite(Number(patch[k]))) return false; else if (k in patch) next[k] = Number(patch[k]);
    if (patch.opts) next.opts = { ...it.opts, ...patch.opts };
    next.id = id; const before = this._snap(); this.items.set(id, next); this._record(before); this._emit([id], 'update'); return true;
  }
  remove(id) { this._settle(); if (!this.items.has(id)) return false; const before = this._snap(); this.items.delete(id); this._record(before); this._emit([id], 'remove'); return true; }
  /** target: an id, or {layer, level?, room?}. */
  setVisible(target, visible) {
    this._settle();
    const ids = typeof target === 'string' ? [target] : this.all().filter(i => (!target.layer || i.layer === target.layer) && (target.level === undefined || i.level === target.level) && (target.room === undefined || i.room === target.room) && (target.purchased === undefined || !!i.purchased === target.purchased)).map(i => i.id);
    const before = this._snap(); let n = 0;
    for (const id of ids) { const it = this.items.get(id); if (it && it.visible !== !!visible) { this.items.set(id, { ...it, visible: !!visible }); n++; } }
    if (n) { this._record(before); this._emit(ids, 'visible'); } return n;
  }
  duplicate(id) { const it = this.items.get(id); if (!it) return null; const c = JSON.parse(JSON.stringify(it)); delete c.id; c.x += 0.4; c.y += 0.4; c.locked = false; c.name = it.name; return this.add(c); }
  /** An open transaction (begin without commit) is committed first, so it becomes the step that is undone. */
  undo() { this.commit(); if (!this.undoStack.length) return false; this.redoStack.push(this._snap()); this._restore(this.undoStack.pop()); this._emit([], 'undo'); return true; }
  redo() { this.commit(); if (!this.redoStack.length) return false; this.undoStack.push(this._snap()); this._restore(this.redoStack.pop()); this._emit([], 'redo'); return true; }
  toJSON() { return { version: 1, items: JSON.parse(this._snap()) }; }
  /** Replaces everything. Broken entries are repaired or dropped, never thrown on. */
  loadJSON(obj, { keepHistory = false } = {}) {
    this._settle(); const list = obj && Array.isArray(obj.items) ? obj.items : [], before = this._snap(); this.items = new Map();
    for (const raw of list) { if (!raw || typeof raw !== 'object') continue; const it = clean(raw, this.sizeFor(raw.type)); it.id = raw.id && !this.items.has(String(raw.id)) ? String(raw.id) : this._id(); this.items.set(it.id, it); }
    if (keepHistory) this._record(before); else { this.undoStack.length = 0; this.redoStack.length = 0; }
    this._emit([], 'load');
  }
}
