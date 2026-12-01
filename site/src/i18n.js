// Мови апки. Українська — основна: тексти в коді пишемо українською, а T('…') повертає
// переклад вибраною мовою (site/i18n/<мова>.js; джерело перекладів — i18n/strings.mjs,
// згенерувати файли: npm run build:i18n). Немає перекладу — лишається українською.
// Зміна мови зберігається на цьому пристрої й у профілі (пуш-сповіщення приходять тією ж мовою)
// і перезапускає апку.
export const LANGS = [
  { id: 'uk', name: 'Українська', locale: 'uk-UA' },
  { id: 'ru', name: 'Русский', locale: 'ru-RU' },
  { id: 'pl', name: 'Polski', locale: 'pl-PL' },
  { id: 'en', name: 'English', locale: 'en-GB' },
];
const KEY = 'driver-lang';

function saved() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
export const LANG = LANGS.some((l) => l.id === saved()) ? saved() : 'uk';
export const CHOSEN = LANG === saved(); // людина сама вибирала мову на цьому пристрої
// Дати й числа
export const LOCALE = LANGS.find((l) => l.id === LANG).locale;

let dict = {};
if (LANG !== 'uk') {
  try { dict = (await import(`../i18n/${LANG}.js`)).default; } catch (e) { console.error(e); }
}

// T('Привіт, {0}!', name) — переклад; пробіли на краях ключа зберігаються
export function T(key, ...args) {
  let s = key;
  if (LANG !== 'uk') {
    const core = key.trim();
    const tr = dict[core];
    if (tr != null) s = key.slice(0, key.indexOf(core)) + tr + key.slice(key.indexOf(core) + core.length);
  }
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[i] ?? '')) : s;
}

// Множина: plural(5, 'день|дні|днів') → «днів». У перекладі — форми мови через «|»
// (англійська: однина|множина; польська, російська: як українська).
const FORMS = { uk: ['one', 'few', 'many'], ru: ['one', 'few', 'many'], pl: ['one', 'few', 'many'] };
const rules = new Intl.PluralRules(LOCALE);
export function plural(n, forms) {
  const list = T(forms).split('|');
  const order = FORMS[LANG] || ['one', 'other'];
  const i = order.indexOf(rules.select(n));
  return list[i >= 0 ? i : list.length - 1] ?? list[list.length - 1];
}

// Зміна мови: зберегти й перезапустити (усі тексти, дати й числа — новою мовою)
export function setLang(id, { reload = true } = {}) {
  if (!LANGS.some((l) => l.id === id)) return;
  try { localStorage.setItem(KEY, id); } catch { /* немає доступу */ }
  if (reload && id !== LANG) location.reload();
}

// ---------- Переклад статичної розмітки (index.html) ----------
// Текстові вузли й атрибути шукаються в словнику (без пробілів на краях).
// Блоки з розміткою всередині речення — data-th="id": перекладається весь HTML за ключем «#id».
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-short'];
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const has = (s) => /[А-Яа-яІіЇїЄєҐґ]/.test(s);

export function translateDom(root) {
  if (LANG === 'uk' || !root) return;
  for (const el of root.querySelectorAll('[data-th]')) {
    const tr = dict['#' + el.dataset.th];
    if (tr != null) el.innerHTML = tr;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('script,style,[data-th]') || !has(n.data)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const core = norm(n.data);
    const tr = dict[core];
    if (tr == null) continue;
    const lead = /^\s/.test(n.data) ? ' ' : '', tail = /\s$/.test(n.data) ? ' ' : '';
    n.data = lead + tr + tail;
  }
  for (const a of ATTRS) {
    for (const el of root.querySelectorAll(`[${a}]`)) {
      const v = el.getAttribute(a);
      if (has(v) && dict[norm(v)] != null) el.setAttribute(a, dict[norm(v)]);
    }
  }
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = LANG;
  translateDom(document.body);
}
