// Comprueba que una base recién descargada es lo que dice ser y que contesta. Lo lanza geo-files.js.
import fs from 'node:fs';
import { Reader } from 'mmdb-lib';

const [kind, file] = process.argv.slice(2);
const r = new Reader(fs.readFileSync(file));
const { databaseType, buildEpoch } = r.metadata;
if (!(kind === 'city' ? /city/i : /asn/i).test(databaseType)) throw new Error(`no es la base esperada: ${databaseType}`);
const known = (d) => (kind === 'city' ? /^[A-Z]{2}$/.test(d?.country?.iso_code ?? '') : d?.autonomous_system_number > 0);
// Una IP de cada bloque público: casi todas tienen que tener dueño.
const blocks = Array.from({ length: 222 }, (_, i) => i + 1).filter((n) => n !== 10 && n !== 127);
const hits = blocks.filter((n) => known(r.get(`${n}.1.1.1`))).length;
if (hits < blocks.length / 2) throw new Error(`solo contesta a ${hits} de ${blocks.length}`);
console.log(JSON.stringify({ build: buildEpoch, hits }));
