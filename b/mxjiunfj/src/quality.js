// Graphics tier: 'full' on desktop, 'lite' on phones. ?lite=1 / ?full=1 force it.
export function detectTier(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return 'full';
  const q = new URLSearchParams(win.location.search);
  if (q.has('lite')) return 'lite';
  if (q.has('full')) return 'full';
  const coarse = win.matchMedia && win.matchMedia('(pointer: coarse)').matches;
  const small = Math.max(win.screen.width, win.screen.height) < 1100;
  return coarse && small ? 'lite' : 'full';
}
export const TIERS = {
  full: { shadowMap: 4096, pixelRatio: 2, ao: true, fillLights: 8, antialias: true, softShadows: true, portals: 8, probe: 128 },
  // phones on the view-only page (viewer.js): sharp picture, soft shadows and corner shading once the view rests, but none of the per-pixel extras that cost speed while turning
  mid: { shadowMap: 2048, pixelRatio: 2.5, ao: true, fillLights: 3, antialias: true, softShadows: true, portals: 0, probe: 64 },
  // one notch above lite (viewer.js step 2): sharper picture and soft shadows, still no corner shading or bounced light
  lite2: { shadowMap: 2048, pixelRatio: 2, ao: false, fillLights: 3, antialias: true, softShadows: true, portals: 0, probe: 0 },
  lite: { shadowMap: 1024, pixelRatio: 1.5, ao: false, fillLights: 3, antialias: true, softShadows: false, portals: 0, probe: 0 },
};
