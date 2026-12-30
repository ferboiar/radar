// docker exec radar node test/block.mjs bloquear|desbloquear|estado IP
import '../src/plain-user.js';
import { openSession, dropSession } from '../src/auth.js';
import { pool } from '../src/db.js';

const B = `http://127.0.0.1:${process.env.PORT ?? 8120}/api`;
const J = { 'content-type': 'application/json' };
const [, , action, value] = process.argv;
const token = await openSession('prueba automática');
const H = { ...J, cookie: `radar=${token}` };
const opt = { bloquear: ['POST', { value, duration: '4h', reason: 'prueba del bouncer' }], desbloquear: ['DELETE', { value }] }[action];
if (opt) console.log(action, await (await fetch(B + '/blocks', { method: opt[0], headers: H, body: JSON.stringify(opt[1]) })).text());
const b = await (await fetch(B + '/blocks', { headers: H })).json();
console.log(JSON.stringify({ blocks: b.blocks, enforced: b.enforced, router: b.router }));
await dropSession(token);
await pool.end();