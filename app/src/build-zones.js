// Saca de las bases del mapa (DB-IP) qué redes son de cada país y de cada operador, y lo deja en la tabla
// «zones». Tarda unos 20 segundos y usa bastante memoria: por eso es un programa aparte, que lanza zones.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Reader } from 'mmdb-lib';
import { pool, setState, migrate } from './db.js';
import { toCidrs } from './net.js';

const [dir, stamp] = process.argv.slice(2);
try { os.setPriority(10); } catch { /* sin permiso para bajar la prioridad */ }

export function walk(buf, keyOf) {
  const r = new Reader(buf);
  const { nodeCount, recordSize, searchTreeSize } = r.metadata;
  const child = {
    24: (n, b) => buf.readUIntBE(n * 6 + b * 3, 3),
    28: (n, b) => {
      const o = n * 7;
      return b ? ((buf[o + 3] & 15) << 24) | (buf[o + 4] << 16) | (buf[o + 5] << 8) | buf[o + 6] : ((buf[o + 3] >> 4) << 24) | (buf[o] << 16) | (buf[o + 1] << 8) | buf[o + 2];
    },
    32: (n, b) => buf.readUInt32BE(n * 8 + b * 4),
  }[recordSize];
  const keys = new Map();
  const out = new Map();
  const visit = (n, ip, depth) => {
    if (n < nodeCount) {
      visit(child(n, 0), ip, depth + 1);
      visit(child(n, 1), ip + 2 ** (31 - depth), depth + 1);
      return;
    }
    if (n === nodeCount) return;
    let key = keys.get(n);
    if (key === undefined) keys.set(n, (key = keyOf(r.decoder.decodeFast(n - nodeCount + searchTreeSize).value) ?? null));
    if (key === null) return;
    const list = out.get(key) ?? out.set(key, []).get(key);
    const end = ip + 2 ** (32 - depth) - 1;
    if (list.length && list.at(-1) + 1 === ip) list[list.length - 1] = end;
    else list.push(ip, end);
  };
  visit(r.ipv4StartNodeNumber, 0, 0);
  return out;
}

async function store(c, kind, zones) {
  const rows = [...zones].map(([key, ranges]) => {
    const bin = Buffer.alloc(ranges.length * 4);
    let ips = 0;
    for (let i = 0; i < ranges.length; i++) {
      bin.writeUInt32BE(ranges[i], i * 4);
      ips += i % 2 ? ranges[i] + 1 : -ranges[i];
    }
    return [String(key), toCidrs(ranges).length, ips, bin];
  });
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);
    await c.query('insert into zones(kind,key,nets,ips,ranges) select $1,* from unnest($2::text[],$3::int[],$4::bigint[],$5::bytea[])', [kind, ...[0, 1, 2, 3].map((k) => part.map((r) => r[k]))]);
  }
  return rows.length;
}

if (process.argv[1]?.endsWith('build-zones.js')) {
  await migrate();
  const c = await pool.connect();
  await c.query('begin');
  await c.query('delete from zones');
  const cc = await store(c, 'cc', walk(fs.readFileSync(path.join(dir, 'city.mmdb')), (d) => d.country?.iso_code));
  const asn = await store(c, 'asn', walk(fs.readFileSync(path.join(dir, 'asn.mmdb')), (d) => d.autonomous_system_number));
  await setState(c, 'zones.build', { stamp });
  await c.query('commit');
  c.release();
  console.log(`zonas: ${cc} países y ${asn} operadores`);
  await pool.end();
  process.exit(0);
}
