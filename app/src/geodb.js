// Las bases de geolocalización abiertas, para el colector. Si se cambian por otras más nuevas, las vuelve a abrir solo.
import fs from 'node:fs';
import path from 'node:path';
import maxmind from 'maxmind';
import { DIR } from './geo-files.js';

const open = { city: null, asn: null };
const stamps = { city: '', asn: '' };
const stampOf = (kind) => {
  try {
    const s = fs.statSync(path.join(DIR, `${kind}.mmdb`));
    return `${s.ino}.${s.size}.${s.mtimeMs}`;
  } catch {
    return '';
  }
};
// Dice si ha abierto alguna. Si la nueva no se puede abrir, sigue con la que tenía.
export async function load() {
  let fresh = false;
  for (const kind of Object.keys(open)) {
    const stamp = stampOf(kind);
    if (stamp === stamps[kind]) continue;
    stamps[kind] = stamp;
    if (!stamp) continue;
    try {
      open[kind] = await maxmind.open(path.join(DIR, `${kind}.mmdb`));
      fresh = true;
    } catch (e) {
      console.error(`la base ${kind}.mmdb no se puede abrir: ${e.message}`);
    }
  }
  return fresh;
}
export const missing = () => Object.keys(open).filter((k) => !open[k]);
export const build = () => open.city?.metadata.buildEpoch ?? null;

export function geo(ip) {
  const c = open.city?.get(ip);
  const a = open.asn?.get(ip);
  return {
    cc: c?.country?.iso_code ?? null,
    country: c?.country?.names?.es ?? c?.country?.names?.en ?? null,
    city: c?.city?.names?.es ?? c?.city?.names?.en ?? null,
    lat: c?.location?.latitude ?? null,
    lon: c?.location?.longitude ?? null,
    asn: a?.autonomous_system_number <= 2147483647 ? a.autonomous_system_number : null,
    org: a?.autonomous_system_organization ?? null,
  };
}
