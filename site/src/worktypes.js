// Види роботи: налаштування адміністратора (Налаштування → «Види роботи») і спільне для показу
// (колір, значок, плитки). Логіка — work-calc.js; збережено — settings/company.workTypes.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { COLORS } from './calendar-calc.js';
import { svg } from './icons.js';
import { ICONS, MAX_TYPES, MAX_ACTIVE, typeName, typeHint, activeTypes, normTypes, typeById, typeLookup, shortHours, shiftKinds, accessCounts } from './work-calc.js';
import { T } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });

// Колір виду: --c — основний (значок, позначки), --c2 — темніший (заливка вибраної плитки, щоб білий текст читався)
const DARK = ['#2563eb', '#0d9488', '#d97706', '#7c3aed', '#db2777', '#059669', '#ea580c', '#dc2626'];
export function paint(node, t) {
  const i = Number.isInteger(t?.color) && COLORS[t.color] ? t.color : 0;
  node.style.setProperty('--c', COLORS[i]);
  node.style.setProperty('--c2', DARK[i]);
  return node;
}
export function typeIcon(t, cls = 'wt-ico') {
  const s = paint(el('span', cls), t);
  s.innerHTML = svg(t?.icon || 'clock');
  return s;
}

// Рядок під зміною в історії: значок і назва виду роботи («Довіз людей»); кілька видів — ще й час кожного
export function shiftTypesEl(s, types, now = Date.now()) {
  const kinds = shiftKinds(s, types, now);
  if (!kinds.length) return null;
  const look = typeLookup(types, [s]);
  const box = el('div', 'n wt-line');
  for (const k of kinds) {
    const t = typeById(types, k.id) || { color: 7, icon: look.get(k.id)?.icon || 'clock' };
    const c = paint(el('span', 'wt-chip'), t);
    c.append(typeIcon(t, 'wt-mini'), `${look.get(k.id)?.name || T('Інше')}${kinds.length > 1 && k.ms ? ' ' + shortHours(k.ms) : ''}`);
    box.append(c);
  }
  return box;
}

// ---------- Налаштування (лише адміністратор) ----------
let me = null;
export function showWorkTypes(p) {
  me = p;
  $('sWork').hidden = p?.role !== 'manager';
  $('sWorkMsg').textContent = '';
  render();
}
feed.subscribe(() => { if (me && !$('settingsView').hidden) render(); });

const msg = (text, ok) => { $('sWorkMsg').textContent = text; $('sWorkMsg').className = 'msg ' + (ok ? 'ok' : 'err'); };
const copyAll = () => feed.state.workTypes.map((t) => ({ ...t }));
const newId = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clean = (v) => v.trim().replace(/\s+/g, ' ').slice(0, 40);

function render() {
  if (me?.role !== 'manager') return;
  const all = feed.state.workTypes;
  const act = activeTypes(all), off = all.filter((t) => t.off);
  $('sWorkCur').textContent = act.length >= 2 ? String(act.length) : T('вимкнено');
  // хто працює змінами (водії, працівники, керівники проєктів) і скільки з них має доступ до кожного виду
  const people = feed.state.users.filter((u) => u.role === 'driver' || u.role === 'lead');
  const counts = accessCounts(all, people);
  $('sWorkList').replaceChildren(...act.map((t, i) => row(t, i, people.length, counts[t.id])));
  $('sWorkNote').hidden = act.length >= 2;
  $('sWorkOffBox').hidden = !off.length;
  $('sWorkOffTitle').textContent = T('Сховані ({0})', off.length);
  $('sWorkOff').replaceChildren(...off.map(offRow));
  $('sWorkAdd').disabled = act.length >= MAX_ACTIVE || all.length >= MAX_TYPES;
}

function row(t, i, total = 0, has = total) {
  const li = el('li', 'wt-row');
  const txt = el('span', 'wt-txt');
  const access = total && has < total ? T('доступ: {0} з {1}', has, total) : '';
  txt.append(el('b', '', typeName(t)), el('small', 'muted', [t.def ? T('за замовчуванням') : '', typeHint(t), access].filter(Boolean).join(' · ')));
  li.append(typeIcon(t), txt);
  if (i > 0) {
    const up = el('button', 'wt-btn', '↑');
    up.type = 'button';
    up.title = T('Вище');
    up.setAttribute('aria-label', T('Вище'));
    up.addEventListener('click', (e) => { e.stopPropagation(); moveUp(t.id); });
    li.append(up);
  }
  const ed = el('button', 'wt-btn');
  ed.type = 'button';
  ed.innerHTML = svg('pencil');
  ed.setAttribute('aria-label', T('Змінити'));
  li.append(ed);
  li.tabIndex = 0;
  li.addEventListener('click', () => openType(t.id));
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter') openType(t.id); });
  return li;
}

function offRow(t) {
  const li = el('li', 'wt-row off');
  const txt = el('span', 'wt-txt');
  txt.append(el('b', '', typeName(t)), el('small', 'muted', T('у звітах лишається')));
  const back = el('button', 'btn small', T('Повернути'));
  back.type = 'button';
  back.addEventListener('click', () => {
    const all = copyAll();
    if (activeTypes(all).length >= MAX_ACTIVE) { msg(T('Не більше {0} видів роботи.', MAX_ACTIVE)); return; }
    delete all.find((x) => x.id === t.id).off;
    save(all);
  });
  li.append(typeIcon(t), txt, back);
  return li;
}

function moveUp(id) {
  const all = copyAll();
  const act = activeTypes(all);
  const k = act.findIndex((t) => t.id === id);
  if (k < 1) return;
  const a = all.indexOf(act[k - 1]), b = all.indexOf(act[k]);
  [all[a], all[b]] = [all[b], all[a]];
  save(all);
}

function save(list) {
  if (!me) return;
  const next = normTypes(list);
  msg(T('Зберігаю…'), true);
  // Не чекаємо сервера: список оновиться одразу (без інтернету — збережеться пізніше)
  cloud.putWorkTypes(next, me.uid).then(() => msg(T('✓ Збережено.'), true), (e) => {
    console.error(e);
    msg(e?.code === 'permission-denied' ? T('Немає доступу — онови апку.') : T('Не вдалося: ') + (e?.message || e));
  });
}

// ---------- Вікно «Вид роботи» ----------
let editing = null;
const pick = { color: 0, icon: 'clock' };

function freeColor(all) {
  const used = new Set(activeTypes(all).map((t) => t.color));
  for (let i = 0; i < COLORS.length; i++) if (!used.has(i)) return i;
  return all.length % COLORS.length;
}

function renderPicks() {
  $('wtColors').replaceChildren(...COLORS.map((c, i) => {
    const b = el('button', 'sw' + (i === pick.color ? ' on' : ''));
    b.type = 'button';
    b.style.background = c;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(i === pick.color));
    b.setAttribute('aria-label', T('Колір {0}', i + 1));
    b.addEventListener('click', () => { pick.color = i; renderPicks(); });
    return b;
  }));
  $('wtIcons').replaceChildren(...ICONS.map((n) => {
    const b = paint(el('button', 'wt-icopick' + (n === pick.icon ? ' on' : '')), { color: pick.color });
    b.type = 'button';
    b.innerHTML = svg(n);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(n === pick.icon));
    b.addEventListener('click', () => { pick.icon = n; renderPicks(); });
    return b;
  }));
}

function openType(id) {
  const all = feed.state.workTypes;
  const t = id ? all.find((x) => x.id === id) : null;
  editing = t ? t.id : null;
  $('wtTitle').textContent = t ? T('Вид роботи') : T('Новий вид роботи');
  $('wtName').value = t ? typeName(t) : '';
  $('wtHint').value = t ? typeHint(t) : '';
  pick.color = t ? t.color : freeColor(all);
  pick.icon = t ? t.icon : 'clock';
  $('wtDef').checked = !!t?.def;
  $('wtDef').disabled = !!t?.def; // інший вид стає «за замовчуванням» — у його вікні
  $('wtHide').hidden = !t || !!t.def;
  $('wtErr').textContent = '';
  renderPicks();
  $('wtDlg').showModal();
  if (!t) $('wtName').focus();
}

$('sWorkAdd').addEventListener('click', () => openType(null));
$('wtCancel').addEventListener('click', () => $('wtDlg').close());
$('wtHide').addEventListener('click', () => {
  const all = copyAll();
  const t = all.find((x) => x.id === editing);
  if (!t || t.def) return;
  if (!confirm(T('Сховати «{0}»? Водії більше не зможуть його вибрати; у звітах старі години лишаться.', typeName(t)))) return;
  t.off = true;
  save(all);
  $('wtDlg').close();
});
$('wtForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = clean($('wtName').value), hint = clean($('wtHint').value);
  if (!name) { $('wtErr').textContent = T('Вкажи назву.'); return; }
  const all = copyAll();
  if (all.some((x) => x.id !== editing && !x.off && typeName(x).toLowerCase() === name.toLowerCase())) { $('wtErr').textContent = T('Такий вид роботи вже є.'); return; }
  let t = all.find((x) => x.id === editing);
  if (!t) {
    if (activeTypes(all).length >= MAX_ACTIVE || all.length >= MAX_TYPES) { $('wtErr').textContent = T('Не більше {0} видів роботи.', MAX_ACTIVE); return; }
    t = { id: newId() };
    all.push(t);
  }
  // Готовий шаблон без змін — назва й підпис лишаються перекладними (кожен бачить своєю мовою)
  const base = t.preset ? { preset: t.preset, name: '' } : null;
  t.name = base && name === typeName(base) ? '' : name;
  t.hint = base && !t.name && hint === typeHint(base) ? '' : hint;
  t.color = pick.color;
  t.icon = pick.icon;
  if ($('wtDef').checked) { for (const x of all) delete x.def; t.def = true; }
  save(all);
  $('wtDlg').close();
});
