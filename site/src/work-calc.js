// Види роботи (довіз людей, медкомісія / бадання, …) — чиста логіка без DOM (tests/work.test.mjs).
//
// Налаштування фірми — settings/company.workTypes, список у порядку показу:
//   { id, name, hint, color, icon, def, off, preset }
//   name   — назва від адміністратора; '' — назва готового шаблону (preset) мовою людини
//   hint   — підпис під назвою (напр., «бадання» — як кажуть у Польщі), необов'язково
//   color  — номер кольору (0–7), icon — назва значка з ICONS
//   def    — «за замовчуванням»: з нього починається зміна; рівно один серед активних
//   off    — сховано: не вибирається, але старі зміни й звіти його бачать (історія не ламається)
// Документа ще немає (адміністратор нічого не налаштовував) — типові види DEFAULT_TYPES.
//
// Зміна: segs — моменти перемикання [{ t: id виду, n: назва на той момент, at: мс }].
//   Відрізок виду триває до наступного перемикання або до кінця зміни; перший — з початку зміни.
//   Зміна без segs (записана до появи видів роботи) — уся «за замовчуванням».
//   Перерви віднімаються від того відрізка, на який припали.
import { workInRange } from './time.js';
import { T } from './i18n.js';

export const MAX_TYPES = 20;   // разом зі схованими
export const MAX_ACTIVE = 12;
export const MAX_SEGS = 40;    // перемикань за зміну (так само обмежують правила бази)
export const MERGE_MS = 60000; // перемкнув і за хвилину передумав — виправляємо, а не додаємо відрізок
export const STALE_MS = 36 * 3600e3; // зміна йде довше — схоже, забули закінчити: не перемикаємо
export const ICONS = ['users', 'pulse', 'car', 'road', 'clock', 'wrench', 'box', 'userCheck', 'idcard', 'fuel'];
export const COLOR_COUNT = 8;

// Готові шаблони: назва перекладається мовою кожної людини, доки адміністратор її не змінить.
// Медкомісія: «бадання» (пол. badania) — підписом, бо так її називають водії в Польщі
const PRESET_NAMES = { transport: T('Довіз людей'), medical: T('Медкомісія') };
const PRESET_HINTS = { medical: T('бадання') };

// Типові види роботи для фірми, де ще нічого не налаштовано
export const DEFAULT_TYPES = [
  { id: 'transport', preset: 'transport', name: '', hint: '', icon: 'users', color: 0, def: true },
  { id: 'medical', preset: 'medical', name: '', hint: '', icon: 'pulse', color: 5 },
];

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

// Список із бази → охайний: без сміття й повторів, до MAX_TYPES, рівно один «за замовчуванням» серед активних.
// list === undefined / null (документа немає) — типові види.
export function normTypes(list) {
  if (list == null) return DEFAULT_TYPES.map((t) => ({ ...t }));
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const x of list) {
    if (out.length >= MAX_TYPES) break;
    if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || x.id.length > 40 || seen.has(x.id)) continue;
    seen.add(x.id);
    const t = {
      id: x.id,
      name: clean(x.name, 40),
      hint: clean(x.hint, 40),
      icon: ICONS.includes(x.icon) ? x.icon : 'clock',
      color: Number.isInteger(x.color) && x.color >= 0 && x.color < COLOR_COUNT ? x.color : 0,
    };
    if (PRESET_NAMES[x.preset]) t.preset = x.preset;
    if (x.off === true) t.off = true;
    if (x.def === true && !t.off) t.def = true;
    out.push(t);
  }
  const act = out.filter((t) => !t.off);
  const def = act.find((t) => t.def) || act[0];
  for (const t of out) if (t !== def) delete t.def;
  if (def) def.def = true;
  return out;
}

export const typeName = (t) => (t ? t.name || PRESET_NAMES[t.preset] || T('Без назви') : '');
export const typeHint = (t) => (t ? t.hint || (t.name ? '' : PRESET_HINTS[t.preset] || '') : '');
export const activeTypes = (types) => (types || []).filter((t) => !t.off);
export const defaultType = (types) => { const a = activeTypes(types); return a.find((t) => t.def) || a[0] || null; };
export const typeById = (types, id) => (types || []).find((t) => t.id === id) || null;
// Вибір виду роботи має сенс, коли активних видів щонайменше два
export const choosing = (types) => activeTypes(types).length >= 2;

// Доступ людини до видів роботи (users/{uid}.workTypes — список id; немає — «усі види»).
// Недоступні види лишаються в списку, але сховані (off) — щоб старі зміни й звіти бачили їхні назви.
// Якщо жоден з дозволених уже не активний (вид сховали чи видалили) — як «усі», щоб людина могла працювати.
export function allowedTypes(types, ids) {
  if (!Array.isArray(ids) || !ids.length) return types;
  if (!activeTypes(types).some((t) => ids.includes(t.id))) return types;
  const out = types.map((t) => (ids.includes(t.id) ? { ...t } : { ...t, off: true }));
  for (const t of out) if (t.off) delete t.def;
  const act = out.filter((t) => !t.off);
  if (!act.some((t) => t.def)) act[0].def = true;
  return out;
}
// Скільки людей має доступ до виду: { [id]: кількість }; хто без списку — до всіх
export function accessCounts(types, people) {
  const out = {};
  for (const t of activeTypes(types)) out[t.id] = people.filter((u) => !Array.isArray(u.workTypes) || !u.workTypes.length || u.workTypes.includes(t.id)).length;
  return out;
}
// Галочки на сторінці людини: перемкнули вид → новий список (null — «усі види»).
// Останній дозволений вид не знімається; усі активні відмічені — це знову «усі види».
export function toggleAccess(types, ids, id) {
  const act = activeTypes(types).map((t) => t.id);
  const cur = Array.isArray(ids) && ids.length ? ids.filter((x) => act.includes(x)) : act;
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  if (!next.length) return Array.isArray(ids) && ids.length ? ids : null;
  return act.every((x) => next.includes(x)) ? null : act.filter((x) => next.includes(x));
}

// «довіз людей» — у табелі пишуть з малої літери (як водії в месенджері); абревіатури («ZUS») не чіпаємо
export function lowerFirst(s) {
  const t = String(s || '');
  return t.length > 1 && t[0] !== t[0].toLowerCase() && t[1] === t[1].toLowerCase() ? t[0].toLowerCase() + t.slice(1) : t;
}

const okSeg = (g) => g && typeof g === 'object' && typeof g.t === 'string' && g.t && Number.isFinite(g.at);

// Моменти перемикання зміни — охайно: за часом, перший = початок зміни, без повторів підряд,
// після кінця зміни — відкинуто. Зміна без segs — один відрізок «за замовчуванням».
export function switchesOf(s, types = []) {
  const raw = Array.isArray(s.segs) ? s.segs.filter(okSeg) : [];
  if (!raw.length) return [{ t: defaultType(types)?.id || '', n: '', at: s.start }];
  const end = s.end ?? Infinity;
  const out = [];
  for (const g of [...raw].sort((a, b) => a.at - b.at)) {
    const at = Math.max(g.at, s.start);
    if (out.length && at >= end) break;
    while (out.length && out[out.length - 1].at >= at) out.pop(); // той самий момент — діє пізніший запис
    if (out.length && out[out.length - 1].t === g.t) continue;
    out.push({ t: g.t, n: typeof g.n === 'string' ? g.n.slice(0, 60) : '', at });
  }
  out[0].at = s.start;
  return out;
}

// Відрізки видів роботи: [{ t, n, a, b }] — від перемикання до наступного (або кінця зміни / «зараз»)
export function typeSpans(s, types = [], now = Date.now()) {
  const sw = switchesOf(s, types);
  const end = s.end ?? now;
  return sw.map((g, i) => ({ t: g.t, n: g.n, a: g.at, b: Math.min(sw[i + 1]?.at ?? end, end) })).filter((x) => x.b > x.a);
}

// Робочий час зміни (без перерв) по видах у [from, to): Map(id → мс)
export function workByType(s, types = [], from = -Infinity, to = Infinity, now = Date.now()) {
  const m = new Map();
  for (const sp of typeSpans(s, types, now)) {
    const ms = workInRange({ start: sp.a, end: sp.b, breaks: s.breaks || [] }, from, to, now);
    if (ms > 0) m.set(sp.t, (m.get(sp.t) || 0) + ms);
  }
  return m;
}

// [[id, мс], …] — у порядку налаштувань (видалені / невідомі — у кінці)
export function sortByType(entries, types = []) {
  const idx = (id) => { const i = (types || []).findIndex((t) => t.id === id); return i < 0 ? 1e6 : i; };
  return [...entries].sort((a, b) => idx(a[0]) - idx(b[0]));
}

export function addTimes(total, m) {
  for (const [k, v] of m) total.set(k, (total.get(k) || 0) + v);
  return total;
}

// Разом по видах для кількох змін
export const totalsByType = (shifts, types = [], from = -Infinity, to = Infinity, now = Date.now()) =>
  shifts.reduce((acc, s) => addTimes(acc, workByType(s, types, from, to, now)), new Map());

// Вид, що йде зараз, і з якого моменту
export function currentOf(s, types = []) {
  const sw = switchesOf(s, types);
  return sw[sw.length - 1];
}

// Що показати під зміною в історії: [{ id, ms }] у порядку налаштувань (вид з часом від хвилини).
// Зміна коротша за хвилину — її види без часу (ms 0). Зміна без видів — «за замовчуванням», якщо у фірми є вибір.
export function shiftKinds(s, types = [], now = Date.now()) {
  const typed = Array.isArray(s.segs) && s.segs.some(okSeg);
  if (!typed && !choosing(types)) return [];
  const per = sortByType([...workByType(s, types, -Infinity, Infinity, now)].filter(([, ms]) => ms >= 60000), types);
  if (per.length) return per.map(([id, ms]) => ({ id, ms }));
  return [...new Set(switchesOf(s, types).map((g) => g.t))].filter(Boolean).map((id) => ({ id, ms: 0 }));
}

// Початок зміни з видом id
export const startSegs = (id, types, at) => [{ t: id, n: typeName(typeById(types, id)), at }];

// Перемкнути зміну, що йде, на вид id о now → новий segs (або null — змінювати нічого).
// Перемкнув і за хвилину передумав (або щойно почав зміну) — виправляємо останній відрізок, а не додаємо новий.
export function switchTo(s, id, types, now = Date.now()) {
  const t = typeById(types, id);
  if (!t || t.off) return null;
  const sw = switchesOf(s, types).map((g) => ({ t: g.t, n: g.n || typeName(typeById(types, g.t)), at: g.at }));
  const last = sw[sw.length - 1];
  if (last.t === id) return null;
  if (now - last.at < MERGE_MS) {
    if (sw.length > 1) {
      sw.pop();
      if (sw[sw.length - 1].t !== id) sw.push({ t: id, n: typeName(t), at: last.at });
    } else sw[0] = { t: id, n: typeName(t), at: s.start };
  } else sw.push({ t: id, n: typeName(t), at: Math.max(now, last.at + 1) });
  return sw.length > MAX_SEGS ? null : sw;
}

// Початок / кінець зміни змінили — перемикання лише всередині зміни, перше — з початку
export function fitSegs(segs, start, end) {
  if (!Array.isArray(segs) || !segs.some(okSeg)) return segs;
  return switchesOf({ start, end, segs }, []).map((g) => ({ t: g.t, n: g.n, at: g.at }));
}

// Назви видів для звітів: з налаштувань; для видалених — з самих змін (n), інакше «Інше»
export function typeLookup(types = [], shifts = []) {
  const m = new Map(types.map((t, i) => [t.id, { id: t.id, name: typeName(t), color: t.color, icon: t.icon, order: i }]));
  for (const s of shifts) {
    for (const g of Array.isArray(s.segs) ? s.segs : []) {
      if (okSeg(g) && !m.has(g.t)) m.set(g.t, { id: g.t, name: (typeof g.n === 'string' && g.n) || T('Інше'), color: 7, icon: 'clock', order: 1000 + m.size });
    }
  }
  return m;
}

// Колонки видів для звіту: активні види (коли є вибір) і всі, що мають час; у порядку налаштувань.
// Менше двох — розбивка не потрібна ([]).
export function reportTypes(totals, types = [], shifts = []) {
  const look = typeLookup(types, shifts);
  const ids = new Set([...(choosing(types) ? activeTypes(types).map((t) => t.id) : []), ...[...totals].filter(([, ms]) => ms > 0).map(([id]) => id)]);
  const list = [...ids].map((id) => look.get(id) || { id, name: T('Інше'), color: 7, icon: 'clock', order: 9999 }).sort((a, b) => a.order - b.order);
  return list.length >= 2 ? list : [];
}

// «2 год», «45 хв», «2 год 30 хв»
export function shortHours(ms) {
  const m = Math.round(ms / 60000), h = Math.floor(m / 60), r = m % 60;
  if (!h) return T('{0} хв', r);
  return r ? T('{0} год {1} хв', h, r) : T('{0} год', h);
}
