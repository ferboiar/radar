// Escribe por la salida uno de los ficheros de la puerta, con los puertos de Ajustes:
//   docker exec radar node src/gate-files.js stream.conf
import './plain-user.js';
import { file } from './gate.js';
import { read } from './settings.js';
import { pool } from './db.js';

try {
  process.stdout.write(await file(process.argv[2], await read('gate')));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
