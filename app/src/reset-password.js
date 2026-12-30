// Si se olvida la contraseña: docker exec radar node src/reset-password.js
// Cierra todas las sesiones y da un código para elegir otra al abrir Radar.
import './plain-user.js';
import { pool } from './db.js';
import { resetPassword, newCode } from './auth.js';
import { dbFrom } from './config.js';

const code = await newCode();
await resetPassword();
if (dbFrom() === 'file') console.log('AVISO: se ha restablecido en la base elegida en Ajustes. Si no la reconoces, ejecuta antes «node src/reset-config.js db».');
console.log(`Hecho. Abre Radar y elige otra contraseña con este código: ${code}`);
await pool.end();
