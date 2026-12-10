// Solar position (NOAA approximations, good to a fraction of a degree) and the site-frame sun vector.
const RAD = Math.PI / 180;

/** Sun position for a JS Date at latitude/longitude (east positive). azimuth: degrees clockwise from north. */
export function sunPosition(date, lat, lon) {
  const jd = date.getTime() / 86400000 + 2440587.5, T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos((125.04 - 1934.136 * T) * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const y = Math.tan(eps * RAD / 2) ** 2;
  const eqTime = 4 / RAD * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD)
    - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const solarMin = (((utcMin + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const ha = (solarMin / 4 - 180) * RAD, la = lat * RAD;
  const cosZen = Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha);
  const altitude = Math.asin(Math.max(-1, Math.min(1, cosZen))) / RAD;
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(decl) * Math.cos(la)) / RAD + 180;
  return { azimuth: ((az % 360) + 360) % 360, altitude };
}

/** Unit vector [x,y,z] (world: X = plan x, Y up, Z = -plan y) pointing toward the sun. site.bearingDeg = compass direction of plan +y. */
export function sunDirection(date, site) {
  const { azimuth, altitude } = sunPosition(date, site.lat, site.lon);
  const a = (azimuth - site.bearingDeg) * RAD, h = altitude * RAD;
  return [Math.cos(h) * Math.sin(a), Math.sin(h), -Math.cos(h) * Math.cos(a)];
}

function tzOffsetMinutes(utcMs, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(utcMs));
  const g = k => +parts.find(p => p.type === k).value;
  return (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(utcMs / 1000) * 1000) / 60000;
}

/** The instant at which the wall clock in `tz` reads dateStr (YYYY-MM-DD) and `hours` (decimal, e.g. 13.5). */
export function zonedDate(dateStr, hours, tz = 'America/Los_Angeles') {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, 0, 0) + Math.round(hours * 3600) * 1000;
  let t = wall - tzOffsetMinutes(wall, tz) * 60000;
  t = wall - tzOffsetMinutes(t, tz) * 60000;
  return new Date(t);
}

/** Sunrise and sunset (decimal local hours) on a date, by scanning. */
export function sunTimes(dateStr, site) {
  let rise = null, set = null, prev = null;
  for (let h = 0; h <= 24; h += 1 / 12) {
    const alt = sunPosition(zonedDate(dateStr, h, site.timezone), site.lat, site.lon).altitude;
    if (prev !== null) { if (prev < 0 && alt >= 0 && rise === null) rise = h; if (prev >= 0 && alt < 0) set = h; }
    prev = alt;
  }
  return { rise: rise ?? 6, set: set ?? 18 };
}
