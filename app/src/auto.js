// Bloqueo automático: convierte en bloqueos reales las detecciones de CrowdSec, que siguen en simulación.
// Así se activa, se ajusta y se para desde la web, sin reiniciar CrowdSec ni tocar el router.
import { pool } from './db.js';
import { parseTarget, refuseBlock } from './net.js';
import { LEVELS, DURATIONS, PREFIX, read } from './settings.js';
import { allowlist } from './publicip.js';
import * as cs from './crowdsec.js';
import * as zones from './zones.js';
import * as gate from './gate.js';
import { cutting, holding } from './lists.js';
import { lastDay } from './detections.js';
import { entryOf, mainEntry } from '../public/entries.js';

const inside = (ip, value) => {
  const [a, b] = [parseTarget(ip), parseTarget(value)];
  return !!(a && b && b.start <= a.start && a.end <= b.end);
};

// Una IP cuenta sus detecciones desde la última vez que se bloqueó o desbloqueó: si alguien la
// desbloquea a mano no vuelve a caer por lo de antes, solo por actividad nueva.
export function choose(detections, { need, active, audit, allow }) {
  const byIp = new Map();
  // Índice: comparar cada detección con todo el historial pararía la web con muchas direcciones.
  const exact = new Map();
  const ranges = [];
  for (const a of audit) {
    if (String(a.target).includes('/')) ranges.push(a);
    else exact.set(a.target, Math.max(exact.get(a.target) ?? 0, +new Date(a.ts)));
  }
  for (const d of detections) {
    const since = +new Date(d.created);
    if (!d.value || exact.get(d.value) >= since || ranges.some((a) => +new Date(a.ts) >= since && inside(d.value, a.target))) continue;
    const e = byIp.get(d.value) ?? { ip: d.value, n: 0, names: new Set() };
    e.n++;
    e.names.add(d.scenario.split('/').pop());
    byIp.set(d.value, e);
  }
  return [...byIp.values()]
    .filter((e) => e.n >= need && !active.some((b) => inside(e.ip, b.value)) && !refuseBlock(e.ip, allow))
    .sort((a, b) => b.n - a.n);
}

export async function candidates(level, known = null) {
  const [detections, active, audit, loaded, router] = await Promise.all([
    // De la copia de cada minuto: pedírselas a CrowdSec obliga a traer también los registros de cada una, y tarda segundos.
    // La copia de desarrollo no la guarda.
    PREFIX ? cs.detections() : lastDay(), known ?? cs.activeBlocks(),
    pool.query("select ts, target from audit where ts > now()-interval '24 hours'").then((r) => r.rows),
    zones.active(), zones.applied(),
  ]);
  // Lo protegido se lee al final, por si ha cambiado mientras CrowdSec respondía.
  const allow = await allowlist();
  const entries = (await read('entries')).list;
  // Solo se omite lo que ya cae por su zona si el router confirma que la tiene puesta.
  const zoned = router.ok ? loaded : [];
  // Lo que ya cae por su país u operador no necesita otro bloqueo. Y lo que entra por donde Radar no puede cortar, no cuenta.
  // Tampoco lo que ya corta una lista en esa misma entrada, si quien corta confirma que está al día.
  const [listed, door] = await Promise.all([cutting(), gate.status()]);
  const main = mainEntry(entries)?.id;
  const working = (id) => (id === main ? router.ok : !!door?.ok);
  const held = (ip, id) => working(id) && holding(ip, listed).some((l) => l.entries.some((e) => e.id === id));
  return choose(detections.filter((d) => {
    const e = entryOf(d.source, entries);
    return e.guard && (!d.value || (!zones.find(d.value, zoned) && !held(d.value, e.id)));
  }), { need: LEVELS[level], active, audit, allow });
}

const MAX_ACTIVE = 5000; // muy por debajo de lo que admite el router
export async function run({ level, duration }) {
  const active = await cs.activeBlocks();
  const room = MAX_ACTIVE - active.length;
  const found = (await candidates(level, active)).slice(0, Math.max(0, Math.min(500, room)));
  if (!found.length) return 0;
  const reason = (e) => `Automático: ${e.n === 1 ? '1 detección' : `${e.n} detecciones`} (${[...e.names].join(', ')})`;
  await cs.addBlocks(found.map((e) => ({ value: e.ip, duration: DURATIONS[duration], reason: reason(e) })));
  await pool.query(
    `insert into audit(actor,action,target,duration,reason) select 'automático','bloquear',t,$1,r from unnest($2::text[],$3::text[]) x(t,r)`,
    [duration, found.map((e) => e.ip), found.map(reason)]);
  return found.length;
}
