// Tareas de fondo: avisos y bloqueo automático. Solo en la web desplegada (RADAR_JOBS=on).
import { pool, getState, setState } from './db.js';
import { read, PREFIX } from './settings.js';
import * as telegram from './telegram.js';
import * as detections from './detections.js';
import * as auto from './auto.js';
import { portKey } from './exposure.js';
import { ZONE } from './zone.js';
import * as gate from './gate.js';
import * as lists from './lists.js';
import * as version from './version.js';
import { sourcesOf } from './entryview.js';
import { mainEntry, gateEntry, entryOf } from '../public/entries.js';
import { ruleName } from '../public/rules.js';

const KEY = `${PREFIX}jobs`;
const nf = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });
const time = (d) => new Date(d).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const regions = new Intl.DisplayNames(['es'], { type: 'region' });
const country = (cc) => (cc ? regions.of(cc) : 'país desconocido');
const port = (p) => (p.dport ? `${p.dport}/${p.proto}` : p.proto);

// --- Decisiones, separadas del envío para poder probarlas ---
export function silence({ now, routerAt, sent, minutes }) {
  if (!routerAt) return null;
  const quiet = now - new Date(routerAt) > minutes * 60e3;
  if (quiet && !sent) return 'silent';
  return !quiet && sent ? 'back' : null;
}
export function isPeak({ last10, day, hours, factor, min = 100 }) {
  if (hours < 3) return false; // sin historial no hay con qué comparar
  return last10 >= Math.max(min, factor * (day / (hours * 6)));
}
export const weeklyDue = (now, lastDay) => now.getDay() === 1 && now.getHours() >= 9 && lastDay !== now.toDateString();

// Antes solo se vigilaba el router y se guardaba un sí o un no: pasa a ser el de su entrada.
export const perEntry = (v, main) => (v && typeof v === 'object' ? { ...v } : v && main ? { [main.id]: v } : {});

// Solo se puede echar de menos a quien da señales de continuo: el router, cada 5 minutos, y el filtro del proxy, cada
// pocos segundos. Un registro de visitas callado no dice nada: puede que nadie haya entrado.
export async function silentJob(st, { minutes, entries }, list) {
  const main = mainEntry(list);
  const chosen = entries ?? [main?.id];
  const told = perEntry(st.silent, main);
  st.silent = Object.fromEntries(Object.entries(told).filter(([id]) => chosen.includes(id)));
  const [router, collector, door] = await Promise.all([getState('router'), getState('collector'), gate.status()]);
  const alive = collector && Date.now() - collector.updated < 5 * 60e3;
  const proxy = gateEntry(list);
  for (const { e, at, who, hint } of [
    { e: main, at: router?.value?.at, who: 'el router', hint: alive ? 'El colector de Radar funciona: revisa el router o la conexión con él.' : 'El colector de Radar tampoco responde: revisa sus contenedores.' },
    { e: proxy !== main && proxy, at: door?.at, who: 'el proxy inverso', hint: 'Si está parado, por ahí no entra nadie. Si funciona, puede que no esté aplicando los bloqueos.' },
  ]) {
    if (!e || !chosen.includes(e.id)) continue;
    const what = silence({ now: Date.now(), routerAt: at, sent: !!st.silent[e.id], minutes });
    if (what === 'silent') {
      await telegram.send(`🔴 <b>${telegram.esc(e.name)}: ${who} no da señales</b>\nÚltima vez: ${time(at)}.\n${hint}`);
      st.silent[e.id] = true;
    } else if (what === 'back') {
      await telegram.send(`🟢 <b>${telegram.esc(e.name)}: ${who} vuelve a dar señales</b>`);
      delete st.silent[e.id];
    }
  }
}

// El primer informe solo sirve de referencia: avisa de lo que se abra a partir de entonces.
// Solo el router informa de sus puertos.
export async function exposureJob(st, list) {
  const now = (await getState('exposure'))?.value;
  if (!now) return;
  // Lo cerrado solo se recuerda como conocido si ya se conocía: un puerto abierto y cerrado entre dos
  // revisiones no debe quedar silenciado.
  const keys = [...now.ports.map(portKey), ...(now.gone ?? []).map(portKey).filter((k) => st.exposed?.includes(k))];
  const fresh = st.exposed ? now.ports.filter((p) => !st.exposed.includes(portKey(p))) : [];
  if (fresh.length && st.exposedAt && Date.now() - new Date(st.exposedAt) < 10 * 60e3) return; // se reintenta luego
  if (fresh.length) {
    const name = (p) => `• <b>${p.from}${p.to > p.from ? `-${p.to}` : ''}</b> ${p.proto === 'ALL' ? 'TCP y UDP' : p.proto}${p.dest ? `, redirigido a ${telegram.esc(p.dest.ip)}` : ', en el propio router'}`;
    await telegram.send(`🟠 <b>${telegram.esc(mainEntry(list)?.name ?? 'Router')}: se ha abierto un puerto a Internet</b>\n${fresh.slice(0, 15).map(name).join('\n')}${fresh.length > 15 ? `\n… y ${fresh.length - 15} más` : ''}\nSi no lo has abierto tú, revísalo.`);
    st.exposedAt = new Date();
  }
  st.exposed = keys;
}

// Cada entrada se compara consigo misma: en el router se cuentan intentos y en las demás, detecciones de CrowdSec.
export async function peakJob(st, { factor }, list) {
  const main = mainEntry(list);
  st.peak = perEntry(st.peak, main);
  const waiting = (e) => st.peak[e.id] && Date.now() - new Date(st.peak[e.id]) < 3 * 3600e3;
  if (main && !waiting(main)) await mainPeak(st, factor, main);
  const others = list.filter((e) => e !== main && !waiting(e));
  if (!others.length) return;
  const { rows } = await pool.query(`
    select coalesce(source,'') source, count(*) filter (where created > now()-interval '10 minutes')::int last10, count(*) filter (where created <= now()-interval '10 minutes')::int as day
    from detections where created > now()-interval '1450 minutes' group by 1`);
  for (const e of others) {
    const mine = rows.filter((r) => entryOf(r.source, list).id === e.id);
    const sum = (k) => mine.reduce((n, r) => n + r[k], 0);
    const [last10, day] = [sum('last10'), sum('day')];
    if (!isPeak({ last10, day, hours: 24, factor, min: 10 })) continue;
    const { rows: [top] } = await pool.query("select host(ip) ip, max(cc) cc, max(org) org, count(*)::int n from detections where created > now()-interval '10 minutes' and coalesce(source,'') = any($1::text[]) group by ip order by n desc limit 1", [mine.map((r) => r.source)]);
    await telegram.send(`📈 <b>${telegram.esc(e.name)}: pico de detecciones</b>\n${nf.format(last10)} en los últimos 10 minutos; en el último día, ${nf.format(day)}.${top ? `\n${topIp(top)}` : ''}`);
    st.peak[e.id] = new Date();
  }
}
const topIp = (r) => `La que más: <code>${r.ip}</code> (${telegram.esc(country(r.cc))}${r.org ? ', ' + telegram.esc(r.org) : ''}), ${nf.format(r.n)}.`;
async function mainPeak(st, factor, main) {
  const { rows: [r] } = await pool.query(`
    select count(*) filter (where ts > now()-interval '10 minutes')::int last10,
           count(*) filter (where ts <= now()-interval '10 minutes')::int as day,
           extract(epoch from now()-interval '10 minutes'-min(ts))/3600 as hours
    from events where ts > now()-interval '1450 minutes'`);
  if (!isPeak({ last10: r.last10, day: r.day, hours: +r.hours || 0, factor })) return;
  const since = "from events e where ts > now()-interval '10 minutes'";
  const [ip, p] = await Promise.all([
    pool.query(`select host(e.ip) ip, i.cc, i.org, count(*)::int n from events e join ips i using (ip) where e.ts > now()-interval '10 minutes' group by 1,2,3 order by n desc limit 1`),
    pool.query(`select proto, dport, count(*)::int n ${since} group by 1,2 order by n desc limit 1`),
  ]);
  const usual = Math.round(r.day / (r.hours * 6));
  await telegram.send(`📈 <b>${telegram.esc(main.name)}: pico de intentos de acceso</b>\n${nf.format(r.last10)} en los últimos 10 minutos; lo habitual son ${nf.format(usual)}.\n${topIp(ip.rows[0])}\nPuerto más buscado: ${telegram.esc(port(p.rows[0]))}.`);
  st.peak[main.id] = new Date();
}

// Solo de las que bloquean: una que solo se observa no hace daño a nadie.
export async function listsJob(st, sources = lists.sources) {
  const now = (await sources()).filter((l) => l.on && l.cut.length);
  const told = st.lists ?? [];
  const old = now.filter((l) => l.stale);
  const fresh = old.filter((l) => !told.includes(l.id));
  if (fresh.length) {
    await telegram.send(`🟠 <b>${fresh.length === 1 ? 'Una lista de bloqueo no se actualiza' : 'Hay listas de bloqueo que no se actualizan'}</b>\n${fresh.map((l) => `• <b>${telegram.esc(l.name)}</b>, desde el ${time(l.at)}`).join('\n')}\n${fresh.length === 1 ? 'Sigue' : 'Siguen'} bloqueando con lo último que se descargó. En Ajustes, Protección, Listas puedes volver a intentarlo, cambiar su dirección o ${fresh.length === 1 ? 'quitarla' : 'quitarlas'}.`);
  }
  st.lists = old.map((l) => l.id);
}

// Una sola vez por cada versión nueva.
export async function versionJob(st, news = version.news) {
  const [r] = await news();
  if (!r || st.version === r.v) return;
  await telegram.send(`🆕 <b>Hay una versión nueva de Radar, la ${telegram.esc(r.v)}</b>\n${r.title ? `${telegram.esc(r.title)}.\n` : ''}Las novedades y el botón para actualizar están en el propio Radar.`);
  st.version = r.v;
}

const lines = (rows, f) => rows.map((r) => `• ${f(r)}: ${nf.format(r.n)}`).join('\n') || '• Sin datos';
const byIp = (r) => `<code>${r.ip}</code> (${telegram.esc(country(r.cc))})`;
// Primero lo común y después, una parte por entrada.
export async function weeklyText(list) {
  const main = mainEntry(list);
  const { rows: [a] } = await pool.query("select count(*) filter (where action='bloquear')::int n, count(*) filter (where action='bloquear' and actor='automático')::int auto from audit where ts > now()-interval '7 days'");
  const parts = [];
  for (const e of list) parts.push(`${ICON[e.color] ?? '▪️'} <b>${telegram.esc(e.name)}</b>\n${e === main ? await mainWeek() : await otherWeek(e, list)}`);
  return `📊 <b>Resumen semanal</b>\nBloqueos: ${nf.format(a.n)}${a.auto ? ` (${nf.format(a.auto)} automáticos)` : ''}.\n\n${parts.join('\n\n')}`;
}
const ICON = { 1: '🔵', 2: '🟠', 3: '🟣' };
async function mainWeek() {
  const week = `day > (now() at time zone '${ZONE}')::date-8 and day < (now() at time zone '${ZONE}')::date`;
  const before = `day > (now() at time zone '${ZONE}')::date-15 and day <= (now() at time zone '${ZONE}')::date-8`;
  const q = (sql) => pool.query(sql).then((r) => r.rows);
  const [[t], [b], ips, ports, countries] = await Promise.all([
    q(`select coalesce(sum(total),0)::bigint n, count(distinct ip)::int ips from daily where ${week}`),
    q(`select coalesce(sum(total),0)::bigint n, count(distinct day)::int days from daily where ${before}`),
    q(`select host(d.ip) ip, i.cc, sum(d.total)::bigint n from daily d join ips i using (ip) where ${week} group by 1,2 order by n desc limit 3`),
    q(`select proto, dport, sum(total)::bigint n from daily where ${week} group by 1,2 order by n desc limit 3`),
    q(`select i.cc, sum(d.total)::bigint n from daily d join ips i using (ip) where ${week} group by 1 order by n desc limit 3`),
  ]);
  const change = b.days === 7 && b.n ? Math.round((t.n / b.n - 1) * 100) : null;
  return `${nf.format(t.n)} intentos de ${nf.format(t.ips)} IP${change === null ? '' : `, un ${Math.abs(change)} % ${change < 0 ? 'menos' : 'más'} que la semana anterior`}.\n<i>IP más insistentes</i>\n${lines(ips, byIp)}\n<i>Puertos más buscados</i>\n${lines(ports, (r) => telegram.esc(port(r)))}\n<i>Países</i>\n${lines(countries, (r) => telegram.esc(country(r.cc)))}`;
}
async function otherWeek(e, list) {
  const day = `(created at time zone '${ZONE}')::date`;
  const today = `(now() at time zone '${ZONE}')::date`;
  const args = [await sourcesOf(e, list)];
  const from = `from detections where coalesce(source,'') = any($1::text[]) and ${day} > ${today}-8 and ${day} < ${today}`;
  const q = (sql) => pool.query(sql, args).then((r) => r.rows);
  const [[t], ips, what] = await Promise.all([
    q(`select count(*)::int n, count(distinct ip)::int ips ${from}`),
    q(`select host(ip) ip, max(cc) cc, count(*)::int n ${from} group by ip order by n desc limit 3`),
    q(`select scenario, count(*)::int n ${from} group by 1 order by n desc limit 3`),
  ]);
  if (!t.n) return 'CrowdSec no ha detectado nada.';
  return `${nf.format(t.n)} ${t.n === 1 ? 'detección' : 'detecciones'} de ${nf.format(t.ips)} IP.\n<i>IP más insistentes</i>\n${lines(ips, byIp)}\n<i>Qué han hecho</i>\n${lines(what, (r) => telegram.esc(ruleName(r.scenario)))}`;
}

// Hace una tarea y anota su fallo. Una tarea apagada no conserva errores: ya no hay nada que arreglar.
// Una encendida a la que aún no le toca (due) sí: el fallo sigue pendiente hasta que salga bien.
export async function step(st, name, { on, due = true }, fn) {
  if (!on) {
    if (st.errors) delete st.errors[name];
    return;
  }
  if (!due) return;
  try {
    await fn();
    if (st.errors) delete st.errors[name];
  } catch (e) {
    console.error(`${name}: ${e.message}`);
    (st.errors ??= {})[name] = { at: new Date(), message: e.message };
  }
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const st = (await getState(KEY))?.value ?? {};
    const [alerts, block, { list }, feeds] = await Promise.all([read('alerts'), read('auto'), read('entries'), read('lists')]);
    if (!alerts.silent.on) st.silent = {};
    if (!alerts.exposure.on) delete st.exposed;
    if (!alerts.lists.on || !feeds.auto) delete st.lists; // si se han parado a propósito, no hay de qué avisar
    const bot = telegram.configured();
    await step(st, 'silent', { on: bot && alerts.silent.on }, () => silentJob(st, alerts.silent, list));
    await step(st, 'peak', { on: bot && alerts.peak.on }, () => peakJob(st, alerts.peak, list));
    await step(st, 'exposure', { on: bot && alerts.exposure.on }, () => exposureJob(st, list));
    await step(st, 'lists', { on: bot && alerts.lists.on && feeds.auto }, () => listsJob(st));
    await step(st, 'version', { on: bot && alerts.version.on }, () => versionJob(st));
    await step(st, 'weekly', { on: bot && alerts.weekly.on, due: weeklyDue(new Date(), st.weekly) }, async () => {
      await telegram.send(await weeklyText(list));
      st.weekly = new Date().toDateString();
    });
    // La copia de desarrollo comparte la base de datos y su CrowdSec es de mentira.
    await step(st, 'detections', { on: !PREFIX }, detections.sync);
    await step(st, 'auto', { on: block.on }, async () => {
      const n = await auto.run(block);
      if (n) console.log(`bloqueo automático: ${n} IP`);
    });
    await setState(pool, KEY, st);
  } catch (e) {
    console.error('tareas:', e.message);
  } finally {
    running = false;
  }
}
export function start() {
  setInterval(tick, 60e3).unref();
  setTimeout(tick, 5e3).unref();
}
export const jobErrors = async () => (await getState(KEY))?.value.errors ?? {};
