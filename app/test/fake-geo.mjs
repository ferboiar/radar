// Para ver la interfaz en local: una carpeta propia con la base del mes pasado y un DB-IP simulado que tarda unos segundos.
import fs from 'node:fs';
import path from 'node:path';
import { mini, serve, zip } from './mini-geo.mjs';
import { monthOf, before } from '../src/geo-files.js';

const DIR = process.env.GEO_DIR;
const month = monthOf(new Date());
fs.mkdirSync(DIR, { recursive: true });
for (const k of ['city', 'asn']) fs.writeFileSync(path.join(DIR, `${k}.mmdb`), mini(k, `${before(month)}-01T03:00:00Z`));
const files = { [`city-${month}`]: zip(mini('city', `${month}-01T03:00:00Z`, { fat: 6e6 })), [`asn-${month}`]: zip(mini('asn', `${month}-01T03:00:00Z`, { fat: 1e6 })) };
await serve(files, { port: +new URL(process.env.RADAR_GEO_URL).port, chunk: 5e5, pause: 250 });
