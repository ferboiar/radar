// Un rclone de mentira: el «destino» es una carpeta de este equipo (RADAR_FAKE_CLOUD). Entiende las órdenes que usa Radar y falla como el
// auténtico cuando se le pide: equipo «no-existe», contraseña «mala», carpeta compartida «otra». Las cuentas se conectan contra un servicio
// inventado, que da siempre el mismo código.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = process.env.RADAR_FAKE_CLOUD;
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const die = (text) => { console.error(`2026/12/31 10:00:00 ERROR : ${text}`); process.exit(1); };
const verb = args[0];
const words = [];
for (let i = 1; i < args.length; i++) {
  if (['--config', '--contimeout', '--timeout', '--retries', '--low-level-retries', '--stats', '--stats-log-level', '--head'].includes(args[i])) i++;
  else if (!args[i].startsWith('--')) words.push(args[i]);
}
const conf = () => Object.fromEntries(fs.readFileSync(flag('--config'), 'utf8').split('\n').slice(1).map((l) => l.split(' = ')).filter((x) => x.length === 2));
const plain = (v) => Buffer.from(v ?? '', 'base64url').toString();
// destino:carpeta/fichero → en qué carpeta de verdad cae. Cada destino tiene la suya.
function real(p) {
  if (!p.startsWith('destino:')) return p;
  const c = conf();
  if (c.host === 'no-existe' || /no-existe/.test(c.url ?? '')) die('Failed to create file system: couldn\'t connect SMB: dial tcp: lookup no-existe: no such host');
  if (plain(c.pass) === 'mala') die('couldn\'t initialize SMB: response error: The attempted logon is invalid. This is either due to a bad username or authentication information.');
  const rest = p.slice(8);
  if (c.type === 'smb' && rest.split('/')[0] === 'otra') die('response error: {Network Name Not Found} The specified share name cannot be found on the remote server.');
  if (/^llena/.test(rest) || /\/llena\//.test(rest)) if (verb === 'copyto' && words[1] === p && !/prueba/.test(p)) die('Post "https://nube": 507 Insufficient Storage');
  return path.join(ROOT, c.type, ...rest.split('/'));
}
if (verb === 'obscure') {
  console.log(Buffer.from(fs.readFileSync(0, 'utf8').trim()).toString('base64url'));
} else if (verb === 'lsjson') {
  const d = real(words[0]);
  if (!fs.existsSync(d)) die('error listing: directory not found');
  console.log(JSON.stringify(fs.readdirSync(d, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => ({ Path: f.name, Name: f.name, Size: fs.statSync(path.join(d, f.name)).size, IsDir: false }))));
} else if (verb === 'copyto') {
  const [from, to] = words.map(real);
  if (!fs.existsSync(from)) die('object not found');
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const { size } = fs.statSync(from);
  const slow = args.includes('--use-json-log') && +(process.env.RADAR_FAKE_SLOW ?? 0);
  for (let i = 1; slow && i <= 4; i++) {
    console.error(JSON.stringify({ level: 'notice', msg: 'Transferred', stats: { bytes: Math.round((size * i) / 4), totalBytes: size } }));
    await new Promise((r) => setTimeout(r, slow / 4));
  }
  fs.copyFileSync(from, to);
} else if (verb === 'cat') {
  const f = real(words[0]);
  if (!fs.existsSync(f)) die('object not found');
  const b = fs.readFileSync(f);
  process.stdout.write(flag('--head') ? b.subarray(0, +flag('--head')) : b);
} else if (verb === 'deletefile') {
  const f = real(words[0]);
  if (!fs.existsSync(f)) die('object not found');
  fs.rmSync(f);
} else if (verb === 'authorize') {
  const state = crypto.randomBytes(8).toString('hex');
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1:53682');
    if (u.pathname === '/auth') return res.writeHead(307, { location: `https://ejemplo.net/permiso?servicio=${words[0]}&state=${state}` }).end();
    res.end('listo');
    if (u.searchParams.get('state') !== state || u.searchParams.get('code') !== 'bueno') { console.error('Failed to configure token: invalid_state'); process.exitCode = 1; return void setTimeout(() => process.exit(1), 20); }
    const token = { access_token: 'permiso', token_type: 'Bearer', refresh_token: 'otro', expiry: '2099-01-01T00:00:00Z' };
    const out = words[1] ? Buffer.from(JSON.stringify({ token: JSON.stringify(token) })).toString('base64url') : JSON.stringify(token);
    console.log(`Paste the following into your remote machine --->\n${out}\n<---End paste`);
    setTimeout(() => process.exit(0), 20);
  }).listen(53682, '127.0.0.1', () => console.error(`2026/12/31 10:00:00 NOTICE: Please go to the following link: http://127.0.0.1:53682/auth?state=${state}`));
} else die(`unknown command "${verb}"`);
