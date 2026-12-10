// Length formatting and parsing. Internal unit is metres.
const IN = 0.0254;
export const MIN_LEN = 0.02, MAX_LEN = 15;

function halfInches(m) { return Math.round(m / IN * 2) / 2; }
function inchText(v) { const whole = Math.floor(v); return v - whole ? (whole ? `${whole} 1/2` : '1/2') : `${whole}`; }

/** 1.905 -> 6' 3"  ·  metric -> "1.91 m". Imperial rounds to the nearest half inch. */
export function formatLength(m, system = 'imperial') {
  if (!Number.isFinite(m)) return '—';
  if (system === 'metric') return m < 1 ? `${Math.round(m * 100)} cm` : `${m.toFixed(2)} m`;
  const total = halfInches(Math.abs(m)), ft = Math.floor(total / 12), inch = total - ft * 12;
  const sign = m < 0 ? '-' : '';
  return ft ? `${sign}${ft}' ${inchText(inch)}"` : `${sign}${inchText(inch)}"`;
}

/** Inches only, for furniture: 75" W × 36" D × 30" H (or cm in metric). */
export function formatDims(size, system = 'imperial') {
  const f = v => system === 'metric' ? `${Math.round(v * 100)} cm` : `${inchText(halfInches(v))}"`;
  return `${f(size.w)} W × ${f(size.d)} D × ${f(size.h)} H`;
}

export function formatArea(m2, system = 'imperial') {
  return system === 'metric' ? `${m2.toFixed(1)} m²` : `${Math.round(m2 * 10.7639)} sq ft`;
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const FRAC = String.raw`(?:\s+(\d+)\/(\d+))?`;
const RE = {
  ftin: new RegExp(String.raw`^${NUM}\s*(?:'|ft|feet|foot)\s*(?:${NUM}${FRAC}\s*(?:"|in|inch|inches|”)?)?$`, 'i'),
  inch: new RegExp(String.raw`^${NUM}${FRAC}\s*(?:"|in|inch|inches|”)$`, 'i'),
  m: new RegExp(String.raw`^${NUM}\s*m$`, 'i'),
  cm: new RegExp(String.raw`^${NUM}\s*cm$`, 'i'),
  mm: new RegExp(String.raw`^${NUM}\s*mm$`, 'i'),
  bare: new RegExp(String.raw`^${NUM}${FRAC}$`),
};

/** Returns metres, or null when the text is not a length between 2 cm and 15 m. Bare numbers are inches (imperial) or cm (metric). */
export function parseLength(text, system = 'imperial') {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/[’′]/g, "'").replace(/[″]/g, '"');
  if (!t) return null;
  const frac = (n, d) => (n && d && +d ? +n / +d : 0);
  let m = null, r;
  if ((r = RE.ftin.exec(t))) m = (+r[1] * 12 + (r[2] ? +r[2] : 0) + frac(r[3], r[4])) * IN;
  else if ((r = RE.inch.exec(t))) m = (+r[1] + frac(r[2], r[3])) * IN;
  else if ((r = RE.m.exec(t))) m = +r[1];
  else if ((r = RE.cm.exec(t))) m = +r[1] / 100;
  else if ((r = RE.mm.exec(t))) m = +r[1] / 1000;
  else if ((r = RE.bare.exec(t))) m = system === 'metric' ? +r[1] / 100 : (+r[1] + frac(r[2], r[3])) * IN;
  if (m === null || !Number.isFinite(m) || m < MIN_LEN || m > MAX_LEN) return null;
  return Math.round(m * 1e5) / 1e5;
}
