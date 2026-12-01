import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { collect } from '../scripts/i18n-keys.mjs';
import { buildFiles } from '../scripts/build-i18n.mjs';
import { STRINGS, LANG_IDS } from '../i18n/strings.mjs';
import { T, plural, LANGS } from '../site/src/i18n.js';
import { lang } from '../functions/messages.js';

const { keys, bad } = collect();
const rows = new Map(STRINGS.map((r) => [r[0], r]));
const holes = (s) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(',');

test('мови в апці й у таблиці перекладів — ті самі', () => {
  assert.deepEqual(LANGS.map((l) => l.id), LANG_IDS);
});

test('кожен текст апки перекладено на всі мови', () => {
  const missing = [...keys.keys()].filter((k) => !rows.has(k));
  assert.deepEqual(missing, [], 'немає перекладу (npm run i18n:missing)');
  assert.deepEqual(bad, [], 'T() / plural() мають отримувати рядок, а не змінну');
});

test('у таблиці немає зайвих і повторених рядків', () => {
  const seen = new Set(), dup = [];
  for (const r of STRINGS) { if (seen.has(r[0])) dup.push(r[0]); seen.add(r[0]); }
  assert.deepEqual(dup, []);
  assert.deepEqual(STRINGS.map((r) => r[0]).filter((k) => !keys.has(k)), [], 'рядок більше ніде не використовується');
});

test('переклади заповнені, підстановки {0}… збігаються, форми множини правильні', () => {
  for (const r of STRINGS) {
    assert.equal(r.length, LANG_IDS.length, r[0]);
    r.forEach((v, i) => assert.ok(typeof v === 'string' && v.trim(), `${LANG_IDS[i]}: ${r[0]}`));
    if (r[0].startsWith('#')) {
      const icons = (s) => [...s.matchAll(/data-i="(\w+)"/g)].map((m) => m[1]).join(',');
      const want = icons(fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8').match(new RegExp(`data-th="${r[0].slice(1)}"[^>]*>([\\s\\S]*?)</(li|p)>`))[1]);
      r.slice(1).forEach((v, i) => assert.equal(icons(v), want, `${LANG_IDS[i + 1]}: ${r[0]} — іконки`));
      continue;
    }
    r.slice(1).forEach((v, i) => assert.equal(holes(v), holes(r[0]), `${LANG_IDS[i + 1]}: ${r[0]}`));
    if (r[0].includes('|')) {
      r.forEach((v, i) => assert.equal(v.split('|').length, ['uk', 'ru', 'pl'].includes(LANG_IDS[i]) ? 3 : 2, `${LANG_IDS[i]}: ${r[0]}`));
    }
  }
});

test('згенеровані файли перекладів актуальні (npm run build:i18n)', () => {
  for (const [f, text] of Object.entries(buildFiles())) {
    assert.equal(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), text, f);
  }
});

test('T(): українська — як у коді, підстановки й пробіли на краях', () => {
  assert.equal(T('Почато о {0}', '07:15'), 'Почато о 07:15');
  assert.equal(T(' · перерви {0}', '5 хв'), ' · перерви 5 хв');
  assert.equal(plural(1, 'день|дні|днів'), 'день');
  assert.equal(plural(3, 'день|дні|днів'), 'дні');
  assert.equal(plural(11, 'день|дні|днів'), 'днів');
  assert.equal(plural(21, 'день|дні|днів'), 'день');
});

test('пуш-сповіщення: текст мовою отримувача', () => {
  assert.equal(lang('pl').T('⛽ Впиши кілометраж за сьогодні'), '⛽ Wpisz dzisiejszy przebieg');
  assert.equal(lang('en').T('🚐 Потрібен водій: {0}', 'Medical'), '🚐 Driver needed: Medical');
  assert.equal(lang('xx').T('Водій'), 'Водій'); // невідома мова — українською
  assert.match(lang('pl').when({ date: '2026-12-01', time: '07:00' }), /o 07:00/);
  assert.equal(lang('ne').T('Водій'), 'Водій'); // мов, яких немає, — українською
});
