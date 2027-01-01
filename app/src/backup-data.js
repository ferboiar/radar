// Qué lleva cada parte de una copia y cómo se vuelve a poner.
//   config   Lo elegido en Ajustes. Con contraseña en la copia, también las claves: Telegram, router y reputación.
//   blocks   IP, redes, países y operadores bloqueados.
//   history  Intentos, totales, IP con sus notas, detecciones e historial de cambios.
// De lo que diga el fichero no se fía nadie: cada ajuste pasa por la misma revisión que al guardarlo desde la web, y de las tablas solo
// se usan las columnas que existen.
import * as config from './config.js';
import { pool, getState, setState } from './db.js';
import { PREFIX, isSection, clean, read } from './settings.js';
import * as cs from './crowdsec.js';
import * as zones from './zones.js';
import { parseTarget, formatTarget, refuseBlock } from './net.js';

const { Invalid } = config;
const BATCH = 5000;
export const TABLES = ['ips', 'ip_ports', 'daily', 'events', 'audit', 'detections', 'lists_seen'];
const OWN_ID = ['events', 'audit']; // su número lo pone la base de datos: al recuperar se numeran otra vez, detrás de los de ahora
const SECTION = `${PREFIX}settings.`;
const HERE = ['containers', 'start']; // son de este servidor y no de quien lo usa

// --- Copiar ---
async function* configLines(secrets) {
  const { rows } = await pool.query('select substr(key, $2::int + 1) section, value from state where left(key, $2::int) = $1 order by key', [SECTION, SECTION.length]);
  yield { k: 'settings', v: Object.fromEntries(rows.filter((r) => !HERE.includes(r.section)).map((r) => [r.section, r.value])) };
  const input = { ...(config.sourceFrom() === 'file' && { source: config.source() }), senders: config.senders() };
  yield { k: 'input', v: input };
  if (secrets) yield { k: 'secrets', v: { telegram: config.telegram(), router: config.router(), reputation: config.reputation() } };
}
async function* blockLines(made) {
  const until = (b) => new Date(+made + cs.seconds(b.duration) * 1000).toISOString();
  yield { k: 'blocks', v: (await cs.activeBlocks()).map((b) => ({ value: b.value, until: until(b), reason: b.reason })) };
  yield { k: 'zones', v: await zones.list() };
}
const columnsOf = async (db, table) => (await db.query(
  `select attname name, format_type(atttypid, atttypmod) type from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attnum`, [table])).rows
  .filter((c) => !(OWN_ID.includes(table) && c.name === 'id'));
// Todas las tablas a la vez, como estaban en el mismo instante, aunque sigan llegando intentos.
async function* historyLines(onRows) {
  const c = await pool.connect();
  try {
    await c.query('begin isolation level repeatable read read only');
    const { rows: [t] } = await c.query(`select ${TABLES.map((x) => `(select count(*) from ${x})::bigint ${x}`)}`);
    const total = TABLES.reduce((n, x) => n + t[x], 0);
    let done = 0;
    for (const table of TABLES) {
      const cols = await columnsOf(c, table);
      yield { k: 'table', name: table, cols: cols.map((x) => x.name), n: t[table] };
      await c.query(`declare copia no scroll cursor for select ${cols.map((x) => `"${x.name}"::text`)} from ${table}${OWN_ID.includes(table) ? ' order by id' : ''}`);
      for (;;) {
        const { rows } = await c.query({ text: `fetch ${BATCH} from copia`, rowMode: 'array' });
        if (!rows.length) break;
        yield { k: 'rows', v: rows };
        onRows((done += rows.length), total);
      }
      await c.query('close copia');
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
// Si CrowdSec no responde, la copia sigue sin los bloqueos y lo dice: es mejor que quedarse sin ninguna.
export async function* linesOf(parts, { made = new Date(), secrets = false, onRows = () => {}, missing = () => {} } = {}) {
  if (parts.includes('config')) yield* configLines(secrets);
  if (parts.includes('blocks')) {
    const all = [];
    try {
      for await (const x of blockLines(made)) all.push(x);
    } catch (e) {
      missing('blocks', e);
    }
    yield* all;
  }
  if (parts.includes('history')) yield* historyLines(onRows);
}

// --- Mirar ---
// Lo que se cuenta de una copia antes de recuperarla. Al recorrerla entera se sabe además que está bien.
export async function summary(lines) {
  let head = null;
  const has = { config: null, blocks: null, history: null };
  let table = null;
  for await (const x of lines) {
    if (x.k === 'head') head = x;
    else if (x.k === 'settings') has.config = { sections: Object.keys(x.v ?? {}).length, secrets: [] };
    else if (x.k === 'secrets' && has.config) has.config.secrets = [x.v?.telegram?.token && 'telegram', x.v?.router?.key && 'router', Object.keys(x.v?.reputation ?? {}).length && 'reputation'].filter(Boolean);
    else if (x.k === 'blocks') has.blocks = { ips: Array.isArray(x.v) ? x.v.length : 0, zones: 0 };
    else if (x.k === 'zones' && has.blocks) has.blocks.zones = Array.isArray(x.v) ? x.v.length : 0;
    else if (x.k === 'table') {
      table = x.name;
      if (TABLES.includes(table)) (has.history ??= {})[table] = 0;
    } else if (x.k === 'rows' && has.history?.[table] !== undefined && Array.isArray(x.v)) has.history[table] += x.v.length;
  }
  return { head, has };
}

// --- Recuperar ---
const attempt = (what, fn, wrong) => {
  try {
    const v = fn();
    if (v) config.save(what, v);
  } catch (e) {
    if (!(e instanceof Invalid)) throw e;
    wrong.push(what); // lo que ya no vale se deja como está
  }
};
export async function restoreConfig({ settings = {}, input = {}, secrets = null }) {
  const now = new Set((await pool.query('select key from state where left(key, $2::int) = $1', [SECTION, SECTION.length])).rows.map((r) => r.key.slice(SECTION.length)));
  const c = await pool.connect();
  try {
    await c.query('begin');
    for (const [section, v] of Object.entries(settings)) {
      if (HERE.includes(section) || !v || typeof v !== 'object') continue;
      // La programación de ahora se respeta: puede que este sea otro servidor.
      if (section === 'backup' && now.has('backup')) continue;
      if (section === 'tune') await setState(c, SECTION + section, v); // tune.js revisa lo suyo cada vez que lo lee
      else if (isSection(section)) await setState(c, SECTION + section, clean(section, v));
    }
    // Lo que entonces no estaba cambiado vuelve a lo inicial.
    for (const s of now) if (!(s in settings) && !HERE.includes(s) && s !== 'backup') await c.query('delete from state where key=$1', [SECTION + s]);
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  const wrong = [];
  attempt('source', () => input.source && config.cleanSource(input.source), wrong);
  attempt('senders', () => Array.isArray(input.senders) && config.cleanSenders(input.senders), wrong);
  if (secrets) {
    attempt('telegram', () => secrets.telegram?.token && config.cleanTelegram(secrets.telegram), wrong);
    attempt('router', () => /^[\x21-\x7e]{16,200}$/.test(secrets.router?.key ?? '') && { key: secrets.router.key }, wrong);
    attempt('reputation', () => {
      const keys = config.REPUTATION.filter((n) => secrets.reputation?.[n]).map((n) => [n, config.cleanKey(secrets.reputation[n], n)]);
      return keys.length > 0 && Object.fromEntries(keys);
    }, wrong);
  }
  return { wrong };
}

// Se añade lo que falte y siga vigente. Lo que está bloqueado ahora no se toca: recuperar una copia no desprotege.
// undone: se deshace un desbloqueo. Entonces cada IP lleva su línea en el historial, con lo que le queda.
export async function restoreBlocks({ blocks = [], zones: old = [] }, allow, undone = null) {
  const why = undone ?? 'Recuperado de una copia';
  const now = Date.now();
  const active = new Set((await cs.activeBlocks()).map((b) => b.value));
  const left = (until) => Math.floor((Date.parse(until) - now) / 1000);
  const list = [];
  let skipped = 0;
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const t = parseTarget(b?.value);
    if (!t || !(left(b.until) >= 60) || refuseBlock(b.value, allow)) { skipped++; continue; }
    const value = formatTarget(t);
    if (active.has(value)) continue;
    active.add(value);
    list.push({ value, isRange: t.prefix < 32, duration: `${Math.min(left(b.until), 10 * 365 * 86400)}s`, reason: String(b.reason ?? '').replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, 200) || why });
  }
  for (let i = 0; i < list.length; i += 500) await cs.addBlocks(list.slice(i, i + 500));
  // Se apunta antes de seguir: si los países fallan, estos ya están puestos.
  if (list.length && undone) {
    await pool.query("insert into audit(actor,action,target,duration,reason) select 'admin','bloquear',t,d,$3 from unnest($1::text[],$2::text[]) x(t,d)", [list.map((b) => b.value), list.map((b) => `${Math.max(1, Math.round(parseInt(b.duration, 10) / 3600))}h`), why]);
  } else if (list.length) await pool.query("insert into audit(actor,action,target,reason,items) values('admin','bloquear',$1,$2,$3)", [list.length === 1 ? list[0].value : `varios:${list.length} IP y redes`, why, list.map((b) => b.value)]);
  const back = await zones.bring(old);
  return { ips: list.length, zones: back.length, skipped, back };
}

// Primero se carga todo en tablas temporales, con Radar funcionando. Solo al final, y de una vez, ocupan el sitio de las de ahora:
// si algo falla no ha cambiado nada.
export async function restoreHistory(lines, { onRows = () => {}, total = 0 } = {}) {
  if (PREFIX) throw new Invalid('Es una copia de desarrollo: comparte la base de datos con el Radar de verdad y no puede cambiarla.');
  const c = await pool.connect();
  let done = 0;
  try {
    const seen = new Map();
    let table = null;
    for await (const x of lines) {
      if (x.k === 'table') {
        table = null;
        if (!TABLES.includes(x.name) || seen.has(x.name) || !Array.isArray(x.cols)) continue;
        const known = await columnsOf(c, x.name);
        const use = x.cols.map((name, i) => ({ i, col: known.find((k) => k.name === name) })).filter((u) => u.col);
        if (!use.length) continue;
        const names = use.map((u) => `"${u.col.name}"`);
        await c.query(`create temp table copia_${x.name} as select ${names} from ${x.name} with no data`);
        table = { use, insert: `insert into copia_${x.name}(${names}) select ${use.map((u, n) => `c${n}::${u.col.type}`)} from unnest(${use.map((_, n) => `$${n + 1}::text[]`)}) x(${use.map((_, n) => `c${n}`)})` };
        seen.set(x.name, names);
      } else if (x.k === 'rows' && table) {
        if (!Array.isArray(x.v) || !x.v.every(Array.isArray)) throw new Invalid('La copia está dañada o incompleta. Prueba con otra.');
        await c.query(table.insert, table.use.map((u) => x.v.map((r) => r[u.i] ?? null)));
        onRows((done += x.v.length), total);
      }
    }
    if (!seen.size) throw new Invalid('Esa copia no lleva el historial.');
    onRows(total, total);
    for (let i = 1; ; i++) {
      try {
        await c.query('begin');
        await c.query("set local lock_timeout = '60s'");
        await c.query(`truncate ${[...seen.keys()]}`);
        for (const [name, names] of seen) await c.query(`insert into ${name}(${names}) select ${names} from copia_${name}`);
        await c.query('commit');
        break;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        if (!['40P01', '55P03'].includes(e.code) || i >= 3) throw e; // el colector estaba guardando: se vuelve a probar
      }
    }
    for (const name of seen.keys()) await c.query(`analyze ${name}`);
    return Object.fromEntries((await c.query(`select ${[...seen.keys()].map((x) => `(select count(*) from ${x})::bigint ${x}`)}`)).rows.flatMap(Object.entries));
  } finally {
    c.release(true); // con la conexión se van las tablas temporales
  }
}
export async function pick(lines, parts) {
  const out = {};
  for await (const x of lines) {
    if (['settings', 'input', 'secrets'].includes(x.k) && parts.includes('config')) out[x.k] = x.v;
    if (['blocks', 'zones'].includes(x.k) && parts.includes('blocks')) out[x.k] = x.v;
  }
  return out;
}
