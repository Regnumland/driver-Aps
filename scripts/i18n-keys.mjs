// Збирає всі тексти, що перекладаються: T('…') і plural(n, '…') у site/src, тексти й атрибути
// index.html, блоки data-th, а також functions/messages.js (пуш-сповіщення).
// Використовують: tests/i18n.test.mjs і `node scripts/i18n-keys.mjs` (показує, чого бракує).
import * as acorn from 'acorn';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CYR = /[А-Яа-яІіЇїЄєҐґ]/;
const norm = (s) => s.replace(/\s+/g, ' ').trim();

export function keysFromJs(src, file = '') {
  const keys = new Map(); // ключ → де знайдено
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  const bad = [];
  (function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && ['T', 'plural'].includes(n.callee.name)) {
      const a = n.arguments[n.callee.name === 'T' ? 0 : 1];
      if (a?.type === 'Literal' && typeof a.value === 'string') keys.set(a.value.trim(), `${file}:${n.loc.start.line}`);
      else bad.push(`${file}:${n.loc.start.line}`);
    }
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v);
    }
  })(ast);
  return { keys, bad };
}

const ATTRS = ['placeholder', 'title', 'aria-label', 'data-short'];
export function keysFromHtml(html) {
  const keys = new Map();
  const blocks = new Set();
  let s = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  // Блоки з розміткою: перекладаються цілими за id
  s = s.replace(/<(\w+)([^>]*\bdata-th="([^"]+)"[^>]*)>[\s\S]*?<\/\1>/g, (m, tag, attrs, id) => { blocks.add('#' + id); return `<${tag}${attrs.replace(/\bdata-th="[^"]+"/, '')}></${tag}>`; });
  for (const m of s.matchAll(/>([^<]+)</g)) {
    const t = norm(m[1].replace(/&nbsp;/g, ' '));
    if (CYR.test(t)) keys.set(t, 'index.html');
  }
  for (const a of ATTRS) {
    for (const m of s.matchAll(new RegExp(`\\s${a}="([^"]*)"`, 'g'))) if (CYR.test(m[1])) keys.set(norm(m[1]), 'index.html');
  }
  return { keys, blocks };
}

export function collect() {
  const all = new Map();
  const bad = [];
  const dir = path.join(root, 'site/src');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'i18n.js')) {
    const r = keysFromJs(fs.readFileSync(path.join(dir, f), 'utf8'), 'site/src/' + f);
    for (const [k, v] of r.keys) all.set(k, v);
    bad.push(...r.bad);
  }
  const fn = path.join(root, 'functions/messages.js');
  if (fs.existsSync(fn)) {
    const r = keysFromJs(fs.readFileSync(fn, 'utf8'), 'functions/messages.js');
    for (const [k, v] of r.keys) all.set(k, v);
    bad.push(...r.bad);
  }
  const h = keysFromHtml(fs.readFileSync(path.join(root, 'site/index.html'), 'utf8'));
  for (const [k, v] of h.keys) if (!all.has(k)) all.set(k, v);
  for (const b of h.blocks) all.set(b, 'index.html');
  return { keys: all, bad };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { keys, bad } = collect();
  const { STRINGS } = await import('../i18n/strings.mjs').catch(() => ({ STRINGS: [] }));
  const have = new Set(STRINGS.map((r) => r[0]));
  const missing = [...keys.keys()].filter((k) => !have.has(k));
  console.log(`Ключів: ${keys.size}, без перекладу: ${missing.length}`);
  for (const k of missing) console.log(JSON.stringify(k), '  //', keys.get(k));
  if (bad.length) console.log('T() не з рядком:', bad.join(', '));
}
