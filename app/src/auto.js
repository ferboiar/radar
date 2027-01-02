// Bloqueo automático: convierte en bloqueos reales las detecciones de CrowdSec, que siguen en simulación.
// Así se activa, se ajusta y se para desde la web, sin reiniciar CrowdSec ni tocar el router.
import { pool } from './db.js';
import { parseTarget, refuseBlock } from './net.js';
import { LEVELS, DURATIONS, STEPS, PREFIX, read } from './settings.js';
import { allowlist } from './publicip.js';
import * as cs from './crowdsec.js';
import * as zones from './zones.js';
import * as gate from './gate.js';
import { cutting, holding } from './lists.js';
import { lastDay } from './detections.js';
import { entryOf, mainEntry } from '../public/entries.js';
import { UNDONE } from '../public/history.js';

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
    pool.query("select ts, target from audit where ts > now()-interval '24 hours' union all select ts, unnest(items) from audit where ts > now()-interval '24 hours' and action in ('caducar','proteger')").then((r) => r.rows),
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

const FORGET = 90 * 86400e3; // desde que acabó el último bloqueo
// Cuántas veces seguidas la ha bloqueado Radar por su cuenta. rows: lo anotado de esa IP, de lo más antiguo a lo más nuevo.
// Desbloquearla a mano, a ella o a su red, es decir que fue un error: se empieza de cero. Si eso se deshace, sigue como estaba.
export function streak(rows, now = Date.now()) {
  let was = { n: 0, end: 0 };
  let is = was;
  for (const a of rows) {
    const ts = +new Date(a.ts);
    if (a.action === 'desbloquear') [was, is] = [is, { n: 0, end: 0 }];
    else if (a.reason === UNDONE) { if (!is.n) is = was; } else if (a.actor === 'automático') {
      is = { n: ts - is.end > FORGET ? 1 : is.n + 1, end: ts + cs.seconds(STEPS[a.duration] ?? DURATIONS[a.duration] ?? '0s') * 1000 };
    }
  }
  return now - is.end > FORGET ? 0 : is.n;
}
export async function streaks(ips) {
  if (!ips.length) return new Map();
  const { rows } = await pool.query(`select ts,actor,action,target,duration,reason from audit
    where (target = any($1::text[]) and ((actor='automático' and action='bloquear') or action='desbloquear' or reason=$2)) or (action='desbloquear' and target ~ '^[0-9.]+/[0-9]+$') order by id`, [ips, UNDONE]);
  const ranges = rows.filter((a) => a.target.includes('/'));
  const own = Map.groupBy(rows, (a) => a.target);
  return new Map(ips.map((ip) => {
    const over = ranges.filter((a) => inside(ip, a.target));
    const mine = own.get(ip) ?? [];
    return [ip, streak(over.length ? [...mine, ...over].sort((a, b) => a.ts - b.ts) : mine)];
  }));
}
// El plazo de la vez que toque. times: las que ya lleva. Lo que no está en la escalera (1 año) no se alarga.
const LADDER = Object.keys(STEPS);
export const lasting = (duration, times) => (duration in STEPS ? LADDER[Math.min(LADDER.indexOf(duration) + times, LADDER.length - 1)] : duration);

const MAX_ACTIVE = 5000; // muy por debajo de lo que admite el router
export async function run({ level, duration, grow = false }) {
  const active = await cs.activeBlocks();
  const room = MAX_ACTIVE - active.length;
  const found = (await candidates(level, active)).slice(0, Math.max(0, Math.min(500, room)));
  if (!found.length) return 0;
  const past = grow && duration in STEPS ? await streaks(found.map((e) => e.ip)) : new Map();
  const times = (e) => past.get(e.ip) ?? 0;
  const length = (e) => lasting(duration, times(e));
  const reason = (e) => `Automático${times(e) ? `, ${times(e) + 1}.ª vez` : ''}: ${e.n === 1 ? '1 detección' : `${e.n} detecciones`} (${[...e.names].join(', ')})`;
  await cs.addBlocks(found.map((e) => ({ value: e.ip, duration: STEPS[length(e)] ?? DURATIONS[duration], reason: reason(e) })));
  await pool.query(
    `insert into audit(actor,action,target,duration,reason) select 'automático','bloquear',t,d,r from unnest($1::text[],$2::text[],$3::text[]) x(t,d,r)`,
    [found.map((e) => e.ip), found.map(length), found.map(reason)]);
  return found.length;
}
