// Переклади: i18n/strings.mjs (рядок = [uk, ru, pl, en, ne, hi]) →
//   site/i18n/<мова>.js — словник для апки (завантажується лише вибрана мова);
//   functions/i18n.js — лише тексти пуш-сповіщень (functions/messages.js).
// Запуск: npm run build:i18n. tests/i18n.test.mjs перевіряє, що все перекладено й згенеровано.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS, LANG_IDS } from '../i18n/strings.mjs';
import { keysFromJs } from './i18n-keys.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = '// Згенеровано з i18n/strings.mjs (npm run build:i18n) — не редагуй вручну.\n';

export function buildFiles() {
  const out = {};
  const fnKeys = keysFromJs(fs.readFileSync(path.join(root, 'functions/messages.js'), 'utf8')).keys;
  const fnDict = {};
  LANG_IDS.forEach((id, i) => {
    if (id === 'uk') return;
    const dict = {};
    for (const row of STRINGS) dict[row[0]] = row[i];
    out[`site/i18n/${id}.js`] = HEAD + 'export default ' + JSON.stringify(dict, null, 0).replace(/","/g, '",\n"').replace(/^\{/, '{\n') + ';\n';
    fnDict[id] = Object.fromEntries(STRINGS.filter((r) => fnKeys.has(r[0])).map((r) => [r[0], r[i]]));
  });
  out['functions/i18n.js'] = HEAD + 'export const DICT = ' + JSON.stringify(fnDict, null, 1) + ';\n';
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.join(root, 'site/i18n'), { recursive: true });
  for (const [f, text] of Object.entries(buildFiles())) {
    fs.writeFileSync(path.join(root, f), text);
    console.log('✓', f);
  }
}
