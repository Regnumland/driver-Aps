import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const site = new URL('../site/', import.meta.url);
const read = (f) => readFileSync(new URL(f, site), 'utf8');

test('усі файли з кешу service workera існують', () => {
  const list = read('sw.js').match(/const FILES = \[(.*?)\]/s)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  for (const f of list) if (f !== './') assert.ok(existsSync(new URL(f, site)), `немає ${f}`);
});

// Новий файл апки, забутий у FILES, не відкриється без інтернету
test('кожен файл апки (src, push) — у кеші service workera', () => {
  const list = new Set(read('sw.js').match(/const FILES = \[(.*?)\]/s)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1)));
  for (const dir of ['src', 'push']) {
    for (const f of readdirSync(new URL(dir + '/', site))) if (/\.(js|png)$/.test(f)) assert.ok(list.has(`${dir}/${f}`), `немає в FILES: ${dir}/${f}`);
  }
});

test('маніфест коректний', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.ok(m.icons.length > 0);
});

// GitHub не прочитає налаштування публікації, якщо в однорядковому run: є «: » (двокрапка з пробілом) —
// тоді жоден крок не запускається («No jobs were run»)
test('налаштування публікації (deploy.yml) читаються: без «: » в однорядкових командах', () => {
  const yml = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  for (const [i, line] of yml.split('\n').entries()) {
    const m = /^\s*(?:-\s+)?run:\s+(?![|>])(.*)$/.exec(line);
    if (m) assert.doesNotMatch(m[1], /: /, `deploy.yml, рядок ${i + 1}: ${line.trim()}`);
  }
});
