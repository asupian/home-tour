// Keeps testing sharpness against speed on the view-only page (Andry, 2026-12-09: "maximize quality ... while maintaining imperceptible lag").
// The still picture is always full sharpness. While the view moves it is drawn at `scale` of that, and `scale` is tuned from the measured
// time between moving frames: over 20 ms (under 50 a second) at the 75th percentile it comes down by as much as the overshoot says;
// with time to spare it creeps back up. viewport.js reads `scale` when a move starts, so nothing pops mid-drag.
export const MIN_SCALE = 0.45;
// Order of spending spare speed: first full moving sharpness, then the still-picture effects (corner shading, lamp glow) kept on while moving
// (`steady`), then onRoom() so the page can try a better setting next visit. Giving back is the reverse: effects first, then sharpness.
/** start: first scale. onScale(k): scale changed. onSteady(on): effects while moving. onRoom(): smooth with everything on. onHopeless(): too slow even at MIN_SCALE. */
export function createGovernor({ start = 0.8, onScale = () => {}, onSteady = () => {}, onRoom = () => {}, onHopeless = () => {} } = {}) {
  let gaps = [], burst = 0, fast = 0, hopeless = 0, steadyFails = 0;
  const gov = { scale: Math.min(1, Math.max(MIN_SCALE, start || 0.8)), p75: 0, steady: false, sample(gap) {
    if (gap > 250) { burst = 0; return; } if (++burst <= 3) return;   // a pause, then the first frames of a move (they pay for the change of sharpness)
    gaps.push(gap); if (gaps.length < 24) return;
    const g = gaps.sort((x, y) => x - y)[17]; gaps = []; gov.p75 = g; let k = gov.scale;
    if (g > 20 && gov.steady) { gov.steady = false; steadyFails++; fast = 0; onSteady(false); return; }   // the effects cost too much here: drop them before any sharpness
    if (g > 20) { k *= Math.max(0.75, Math.sqrt(18 / g)); fast = 0; } else if (g < 17.6) { k *= 1.06; fast++; } else fast = 0;
    k = Math.min(1, Math.max(MIN_SCALE, k));
    if (g > 30 && gov.scale <= MIN_SCALE + 0.001) { if (++hopeless > 4) { hopeless = 0; onHopeless(); return; } } else hopeless = 0;   // under ~33 a second at the lowest sharpness
    if (k !== gov.scale) { gov.scale = k; onScale(k); }
    if (k >= 1 && fast > 6) { fast = 0; if (!gov.steady && steadyFails < 2) { gov.steady = true; onSteady(true); } else onRoom(); }
  } };
  return gov;
}
