// Особливі дні в календарі: вікно «Неробочий день» / «Зарплата», запис у списку дня, рядки «Особливі дні місяця».
// Логіка днів — holiday-calc.js; дані — feed.state.holidays.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { svgFit } from './icons.js';
import { KINDS, isPay, canManage, checkHoliday, expandHolidays } from './holiday-calc.js';
import { keyToDate } from './calendar-calc.js';
import { kindField } from './addmenu.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const shortFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const wdFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let after = () => {};
export function initHolidays(opts) { after = opts.after; }

const st = () => feed.state;
const projOf = (id) => st().projects.find((p) => p.id === id);
const me = () => st().user;
// Проєкти, для яких цей користувач може додати неробочий день
const myProjects = () => (me()?.role === 'manager' ? st().projects : st().projects.filter((p) => (p.leads || []).includes(me()?.uid)));
export const canAddHoliday = () => me()?.role === 'manager' || (me()?.role === 'lead' && myProjects().length > 0);
export const canAddPay = canAddHoliday; // керівник проєкту — для свого проєкту

// Значок виду (однакового розміру з іншими значками календаря)
export function kindIcon(kind, cls = '') {
  const s = el('span', 'hd-i ' + cls);
  s.innerHTML = svgFit(KINDS[kind].icon);
  s.style.color = KINDS[kind].color;
  return s;
}

// Ім'я людини: з профілів (адміністратор, керівник) або з проєкту
const nameOf = (uid, p) => st().users.find((u) => u.id === uid)?.name || p?.names?.[uid] || '…';

// Для кого: «уся фірма» / назва проєкту / імена
export function scopeText(h) {
  if (h.scope === 'all') return T('уся фірма');
  const p = projOf(h.project);
  if (h.scope === 'project') return p?.name || '';
  const names = (h.people || []).map((u) => nameOf(u, p));
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
}

// Головний текст: «Свято: Різдво» / «Не працюємо: …» / «Короткий день — до 14:00» / «Зарплата»
export function headText(h) {
  if (h.kind === 'holiday') return T('Свято: {0}', h.title);
  if (h.kind === 'closed') return T('Не працюємо: {0}', h.title);
  if (h.kind === 'short') return T('Короткий день — до {0}', h.until);
  return h.kind === 'pay' ? T('Зарплата') : T('Аванс');
}

// Подробиці: дати, повтор, перенесення, для кого, нотатка
export function metaText(h, withBy = false) {
  const m = [];
  if (h.dateTo && h.dateTo > (h.base || h.date)) m.push(T('з {0} по {1}', shortFmt.format(keyToDate(h.base || h.date)), shortFmt.format(keyToDate(h.dateTo))));
  if (h.kind === 'short' && h.title) m.push(h.title);
  if (isPay(h) && h.repeat === 'month') m.push(T('щомісяця, {0} числа', Number((h.base || h.date).slice(8))));
  if (h.planned) m.push(T('перенесено з {0}', shortFmt.format(keyToDate(h.planned))));
  m.push(scopeText(h));
  if (h.note) m.push(h.note);
  if (withBy && h.byName) m.push(T('додав(ла): ') + h.byName);
  return m.filter(Boolean).join(' · ');
}

// Запис у списку дня
export function holidayItem(h) {
  const li = el('li', 'cal-ev hd-ev k-' + h.kind);
  li.style.setProperty('--c', KINDS[h.kind].color);
  const top = el('div', 'ev-top');
  const b = el('b', 'ev-what hd-what');
  b.append(kindIcon(h.kind), el('span', '', headText(h)));
  top.append(b);
  li.append(top, el('div', 'ev-meta', metaText(h, true)));
  if (canManage(h, me(), st().projects)) {
    li.tabIndex = 0;
    li.classList.add('link');
    const open = () => openHoliday(h);
    li.addEventListener('click', open);
    li.addEventListener('keydown', (k) => { if (k.key === 'Enter') open(); });
  }
  return li;
}

// ---------- Вікно ----------
let editing = null, mode = 'off', kind = 'holiday', scope = 'all', people = new Set();

const OFF_KINDS = ['holiday', 'closed', 'short'], PAY_KINDS = ['pay', 'advance'];
function setSeg(box, attr, value) {
  for (const b of box.querySelectorAll('button')) {
    const on = b.dataset[attr] === value;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  }
}

function sync() {
  const pay = mode === 'pay';
  setSeg($('hdKinds'), 'k', kind);
  setSeg($('hdScope'), 's', scope);
  for (const b of $('hdKinds').querySelectorAll('button')) b.hidden = !(pay ? PAY_KINDS : OFF_KINDS).includes(b.dataset.k);
  $('hdTitle').textContent = pay ? T('Зарплата') : T('Неробочий день');
  $('hdIco').replaceChildren(kindIcon(pay ? 'pay' : kind === 'short' ? 'short' : kind === 'closed' ? 'closed' : 'holiday'));
  $('hdNameBox').hidden = pay;
  $('hdToBox').hidden = pay;
  $('hdFromLbl').textContent = pay ? T('Дата') : T('З');
  $('hdUntilBox').hidden = kind !== 'short';
  $('hdRepeatBox').hidden = !pay;
  $('hdMoveBox').hidden = !pay;
  $('hdNoteBox').hidden = !pay;
  $('hdPreview').hidden = !pay;
  if (pay) preview();
  const day = Number(($('hdFrom').value || '').slice(8)) || 1;
  $('hdRepeatText').textContent = T('Щомісяця, {0} числа', day);
  $('hdNotifyText').textContent = T('Надіслати сповіщення — одразу й напередодні ввечері');
  // «Уся фірма» — лише адміністратор
  $('hdScope').querySelector('[data-s=all]').hidden = me()?.role !== 'manager';
  $('hdProjBox').hidden = scope === 'all';
  renderPeople();
  const p = projOf($('hdProj').value);
  $('hdHint').textContent = pay ? T('Суми не показуються — лише день виплати.')
    : scope === 'all' ? T('Побачать усі: у календарі й на «Сьогодні». Якщо створювати завдання на цей день — програма попередить.')
      : scope === 'project' ? T('Побачать водії, кадри й керівник проєкту «{0}».', p?.name || '')
        : T('Лише для вибраних людей: вони, кадри й керівник проєкту.');
}

// «Найближчі виплати: сб, 12 груд. · …» — на які дні справді припаде (з перенесенням чи без)
function preview() {
  const date = $('hdFrom').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { $('hdPreview').textContent = ''; return; }
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const draft = { id: '_', kind, date, scope, project: $('hdProj').value, repeat: $('hdRepeat').checked ? 'month' : undefined, move: $('hdMove').checked };
  const from = today; // від сьогодні: перенесена виплата може бути раніше за вибрану дату
  const to = date > today ? date : today;
  const days = expandHolidays([draft], from, `${Number(to.slice(0, 4)) + 1}${to.slice(4)}`, st().holidays.concat(draft))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, $('hdRepeat').checked ? 3 : 1)
    .map((h) => wdFmt.format(keyToDate(h.date)) + (h.planned ? ' ' + T('(перенесено з {0})', shortFmt.format(keyToDate(h.planned))) : ''));
  $('hdPreview').textContent = days.length ? T('Найближчі виплати: {0}', days.join(' · ')) : T('Ця дата вже минула.');
}

// Люди вибраного проєкту: водії й працівники
function renderPeople() {
  const box = $('hdPeople');
  box.hidden = scope !== 'people';
  if (box.hidden) return;
  const p = projOf($('hdProj').value);
  const ids = [...new Set([...(p?.members || []), ...(p?.emps || [])])];
  const off = new Set(st().users.filter((u) => u.role === 'disabled').map((u) => u.id));
  box.replaceChildren(...ids.filter((u) => !off.has(u)).map((uid) => {
    const b = el('button', 'chip' + (people.has(uid) ? ' on' : ''), (people.has(uid) ? '✓ ' : '') + nameOf(uid, p));
    b.type = 'button';
    b.disabled = $('hdName').disabled;
    b.addEventListener('click', () => { if (people.has(uid)) people.delete(uid); else people.add(uid); renderPeople(); });
    return b;
  }));
  if (!ids.length) box.append(el('p', 'muted small-text', T('У цьому проєкті ще немає водіїв.')));
}

// h — існуючий день (або null — новий); m — 'off' | 'pay'; key — день, з якого відкрили;
// k — вид нового запису з «+ Додати» (тоді вгорі поле «Що додаємо», без перемикача виду)
export function openHoliday(h, m = 'off', key = '', k = null) {
  editing = h ? (st().holidays.find((x) => x.id === h.id) || h) : null;
  const src = editing;
  mode = src ? (isPay(src) ? 'pay' : 'off') : m;
  kind = src?.kind || k || (mode === 'pay' ? 'pay' : 'holiday');
  kindField($('hdKindBox'), src ? null : kind, 'hdDlg');
  $('hdKinds').hidden = !src; // існуючий — вид можна змінити перемикачем
  $('hdKindsLbl').hidden = !src;
  const projects = myProjects();
  scope = src?.scope || (me()?.role === 'manager' ? 'all' : 'project');
  people = new Set(src?.people || []);
  $('hdProj').replaceChildren(...(me()?.role === 'manager' ? st().projects : projects).map((p) => Object.assign(el('option', '', p.name), { value: p.id })));
  $('hdProj').value = src?.project || projects[0]?.id || '';
  $('hdName').value = src && !isPay(src) ? src.title : '';
  $('hdFrom').value = src ? src.date : key;
  $('hdTo').value = src?.dateTo || '';
  $('hdUntil').value = src?.until || '14:00';
  $('hdRepeat').checked = src ? src.repeat === 'month' : true;
  $('hdMove').checked = !!src?.move; // за замовчуванням — саме в той день, який вибрали (хоч у суботу)
  $('hdNote').value = src?.note || '';
  $('hdNotify').checked = src ? !!src.notify : true;
  const can = !src || canManage(src, me(), st().projects);
  for (const x of $('hdForm').querySelectorAll('input, select, #hdKinds button, #hdScope button')) x.disabled = !can;
  $('hdSave').hidden = !can;
  $('hdDel').hidden = !src || !can;
  $('hdRo').hidden = can;
  $('hdBy').textContent = [src?.byName && T('Додав(ла): {0}', src.byName), src?.editedByName && T('змінив(ла): {0}', src.editedByName)].filter(Boolean).join(' · ');
  $('hdErr').textContent = '';
  sync();
  $('hdDlg').showModal();
  if (!src && mode === 'off') $('hdName').focus();
}

$('hdKinds').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) { kind = b.dataset.k; sync(); } });
$('hdScope').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) { scope = b.dataset.s; sync(); } });
$('hdProj').addEventListener('change', () => { people = new Set(); sync(); });
$('hdFrom').addEventListener('change', sync);
for (const id of ['hdRepeat', 'hdMove']) $(id).addEventListener('change', sync);
$('hdCancel').addEventListener('click', () => $('hdDlg').close());
$('hdDel').addEventListener('click', () => {
  if (!editing || !confirm(isPay(editing) ? T('Видалити день виплати?') : T('Видалити неробочий день «{0}»?', editing.title))) return;
  feed.state.holidays = feed.state.holidays.filter((x) => x.id !== editing.id);
  cloud.removeHoliday(editing.id).catch((e) => { console.error(e); alert(T('Не вдалося: ') + (e?.message || e)); });
  $('hdDlg').close();
  after();
});

$('hdForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const pay = mode === 'pay';
  const f = {
    kind, scope,
    title: pay ? '' : $('hdName').value.trim().replace(/\s+/g, ' ').slice(0, 60),
    date: $('hdFrom').value,
    ...(!pay && $('hdTo').value && $('hdTo').value !== $('hdFrom').value ? { dateTo: $('hdTo').value } : {}),
    ...(kind === 'short' ? { until: $('hdUntil').value } : {}),
    ...(pay && $('hdRepeat').checked ? { repeat: 'month' } : {}),
    ...(pay ? { move: $('hdMove').checked } : {}),
    ...(pay && $('hdNote').value.trim() ? { note: $('hdNote').value.trim().slice(0, 80) } : {}),
    ...(scope !== 'all' ? { project: $('hdProj').value } : {}),
    ...(scope === 'people' ? { people: [...people].filter((u) => {
      const p = projOf($('hdProj').value);
      return (p?.members || []).includes(u) || (p?.emps || []).includes(u);
    }) } : {}),
    notify: $('hdNotify').checked,
  };
  const err = checkHoliday(f);
  if (err) { $('hdErr').textContent = err; return; }
  const now = Date.now(), u = me();
  const h = {
    id: editing?.id || newId(), ...f,
    by: editing?.by || u.uid, byName: editing?.byName || u.name || '', createdAt: editing?.createdAt || now,
    ...(editing ? { editedBy: u.uid, editedByName: u.name || '' } : {}),
  };
  feed.state.holidays = feed.state.holidays.filter((x) => x.id !== h.id).concat({ ...h, updatedAt: now });
  cloud.putHoliday(h).catch((e) => { console.error(e); alert(T('Не вдалося зберегти: ') + (e?.message || e)); });
  $('hdDlg').close();
  after(h.date);
});
