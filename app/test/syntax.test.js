import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// Las pruebas en vivo no las carga nadie hasta que hacen falta: que al menos se puedan leer.
test('las pruebas en vivo se pueden ejecutar', () => {
  const dir = new URL('.', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.mjs'))) {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', f], { cwd: dir, stdio: 'pipe' }), f);
  }
});
