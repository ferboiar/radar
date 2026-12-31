// Solo el manual, para leerlo antes de instalar nada: no necesita base de datos ni contraseña.
//   docker run --rm -p 8130:8120 radar node src/manual.js
import './plain-user.js';
import express from 'express';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manual } from './manual-pages.js';
import { graph } from './assets.js';
import { variables } from '../public/themes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +(process.env.PORT ?? 8120);
const app = express().disable('x-powered-by');
app.use((_, res, next) => {
  res.set({ 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff' });
  next();
});
app.get('/', (_, res) => res.redirect('/manual'));
app.get('/theme.css', async (_, res) => {
  const vars = Object.entries(variables('default', {})).map(([k, v]) => `${k}:${v}`).join(';');
  res.type('css').send(`${await fs.readFile(path.join(root, 'public/themes/default.css'), 'utf8')}\n:root{${vars}}\n`);
});
app.use(manual);
const scripts = graph('manual.js', (f) => readFileSync(path.join(root, 'public', f), 'utf8'));
for (const f of ['style.css', 'manual.css', 'icon.svg', 'licencia.txt', 'avisos.txt', ...scripts]) app.get(`/${f}`, (_, res) => res.sendFile(path.join(root, 'public', f)));
for (const d of ['fonts', 'capturas']) app.use(`/${d}`, express.static(path.join(root, 'public', d)));
const server = app.listen(PORT, () => console.log(`manual en el puerto ${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
