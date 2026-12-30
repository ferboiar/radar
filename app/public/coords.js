// Coordenadas tal como se copian de un mapa: «43.2630, -2.9350», «43,2630 -2,9350» o 43°15'46.8"N 2°56'06"W.
export function parseCoords(text) {
  const s = String(text ?? '').trim().replace(/^\(|\)$/g, '');
  const dms = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:["″”]|'')\s*)?([NSEWO])/gi)];
  let lat;
  let lon;
  if (dms.length === 2) {
    const n = (v) => +String(v ?? 0).replace(',', '.');
    for (const [, d, m, sec, side] of dms) {
      const v = (n(d) + n(m) / 60 + n(sec) / 3600) * (/[SWO]/i.test(side) ? -1 : 1);
      if (/[NS]/i.test(side)) lat = v;
      else lon = v;
    }
  } else {
    const m = /^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(s) ?? /^(-?\d{1,3},\d+)\s*[,;\s]\s*(-?\d{1,3},\d+)$/.exec(s);
    if (m) [lat, lon] = [m[1], m[2]].map((v) => +v.replace(',', '.'));
  }
  return valid(lat, lon) ? { lat: +lat.toFixed(6), lon: +lon.toFixed(6) } : null;
}
export const valid = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
