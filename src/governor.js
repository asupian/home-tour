// Keeps testing sharpness against speed on the view-only page (Andry, 2026-12-09: "maximize quality ... while maintaining imperceptible lag").
// The still picture is always full sharpness. While the view moves it is drawn at `scale` of that, and `scale` is tuned from the measured
// time between moving frames: over 20 ms (under 50 a second) at the 75th percentile it comes down by as much as the overshoot says;
// with time to spare it creeps back up. viewport.js reads `scale` when a move starts, so nothing pops mid-drag.
export const MIN_SCALE = 0.45;
/** start: first scale. onScale(k): scale changed. onRoom(): smooth at full sharpness for a good while. onHopeless(): too slow even at MIN_SCALE. */
export function createGovernor({ start = 0.8, onScale = () => {}, onRoom = () => {}, onHopeless = () => {} } = {}) {
  let gaps = [], burst = 0, fast = 0, hopeless = 0;
  const gov = { scale: Math.min(1, Math.max(MIN_SCALE, start || 0.8)), p75: 0, sample(gap) {
    if (gap > 250) { burst = 0; return; } if (++burst <= 3) return;   // a pause, then the first frames of a move (they pay for the change of sharpness)
    gaps.push(gap); if (gaps.length < 24) return;
    const g = gaps.sort((x, y) => x - y)[17]; gaps = []; gov.p75 = g; let k = gov.scale;
    if (g > 20) { k *= Math.max(0.75, Math.sqrt(18 / g)); fast = 0; } else if (g < 17.6) { k *= 1.06; fast++; } else fast = 0;
    k = Math.min(1, Math.max(MIN_SCALE, k));
    if (g > 30 && gov.scale <= MIN_SCALE + 0.001) { if (++hopeless > 4) { hopeless = 0; onHopeless(); return; } } else hopeless = 0;   // under ~33 a second at the lowest sharpness
    if (k !== gov.scale) { gov.scale = k; onScale(k); }
    if (k >= 1 && fast > 8) { fast = 0; onRoom(); }
  } };
  return gov;
}
