// Loads every furniture module so its types register with the catalog.
// extras.js goes first: its old Hawthorne builders are fallbacks, and a type re-registered by a later file replaces them
// (the furniture rebuild, 2026-12-09, moves each one into the file that owns its kind: see docs/audit/MODEL_BRIEF.md).
import './extras.js';
import './seating.js'; import './beds.js'; import './tables.js'; import './storage.js'; import './lamps.js';
import './decor.js'; import './kids.js'; import './plants.js';
export { register, getDef, listCatalog, buildItem, placeholder } from './catalog.js';
