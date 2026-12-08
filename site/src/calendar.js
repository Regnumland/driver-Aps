// Вкладка «Календар»: події проєктів (медкомісія, інструктаж, перевезення…).
// Водій бачить і додає події лише своїх проєктів; керівник — усіх.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { iconText, svgFit } from './icons.js';
import { STATUS, statusOf, statusText, actions } from './tasks.js';
import { startOfMonth } from './time.js';
import { dayKey } from './mileage-calc.js';
import { iconText as repText } from './icons.js';
import { COLORS, monthGrid, eventsByDate, upcoming, keyToDate, peopleText, MAX_PEOPLE, isMonthly, isOff, MAX_OFF_DAYS } from './calendar-calc.js';
import { KINDS, visibleHolidays, holidaysByDate, expandHolidays, blocksProject } from './holiday-calc.js';
import { initHolidays, openHoliday, holidayItem, headText, scopeText, canAddHoliday } from './holidays.js';
import { initAddMenu, openAddMenu, kindField } from './addmenu.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let user = null;      // { uid, name, role }
let projects = [];
let events = [];
let month = startOfMonth();
let selected = dayKey(Date.now());
let filter = '';      // '' — усі проєкти
let unsub = null;
let editing = null;

const isManager = () => user?.role === 'manager';
// Ті, хто веде проєкт: бачать, хто з водіїв виконав щомісячне нагадування
const isBoss = () => ['manager', 'hr', 'lead'].includes(user?.role);
let done = [], doneFor = '', stopDone = null;
const projById = (id) => projects.find((p) => p.id === id);
const colorOf = (id) => COLORS[projById(id)?.color ?? 0] || COLORS[0];
const visible = () => events.filter((e) => projById(e.project) && (!filter || e.project === filter));
// Особливі дні (неробочі, зарплата), які видно цьому користувачу з вибраним проєктом
const allHol = () => feed.state.holidays;
const visHol = () => (user ? visibleHolidays(allHol(), { uid: user.uid, role: user.role, projects, filter }) : []);
// Значок події в клітинці: вид події, колір — проєкту (вихідний — сірий)
function evIcon(e) {
  if (isOff(e)) return ['umbrella', 'var(--muted)'];
  if (isMonthly(e)) return ['repeat', colorOf(e.project)];
  const s = statusOf(e);
  return [s ? STATUS[s].icon : 'calendar', colorOf(e.project)];
}
const icon = (name, color) => { const t = document.createElement('template'); t.innerHTML = svgFit(name); const n = t.content.firstChild; n.style.color = color; return n; };

function showError(e) {
  console.error(e);
  $('calNote').hidden = false;
  $('calNote').className = 'err center';
  $('calNote').textContent = e?.code === 'permission-denied'
    ? T('⚠ Немає доступу до календаря. Керівнику: онови правила Firestore (site/firestore.rules).')
    : T('⚠ Помилка: ') + (e?.message || e);
}

// ---------- Відкрити / закрити вкладку ----------
// Дані — зі спільної підписки (feed.js): проєкти й події вже завантажені для сповіщень
export function startCalendar() {
  unsub?.();
  unsub = feed.subscribe((st) => {
    user = st.user;
    projects = st.projects;
    events = st.events;
    if (filter && !projById(filter)) filter = '';
    if ($('calendarView').hidden) return;
    render();
    if (st.error) showError(st.error);
  });
  render();
}

export function stopCalendar() {
  unsub?.(); unsub = null;
  stopDone?.(); stopDone = null; doneFor = ''; done = [];
  $('evDlg').open && $('evDlg').close();
}

// Відкрити конкретний день (зі сповіщення)
export function showDate(key, projectId) {
  selected = key;
  month = startOfMonth(keyToDate(key));
  if (projectId && projects.length > 1) filter = projectId;
  render();
}

// ---------- Відображення ----------
function render() {
  const noProj = !user || !projects.length;
  $('calNote').hidden = !noProj;
  $('calNote').className = 'muted center';
  if (!user) $('calNote').textContent = T('Календар працює після входу в обліковий запис.');
  else if (!projects.length) {
    $('calNote').textContent = isManager()
      ? T('Ще немає проєктів. Створи проєкт у вкладці «Проєкти» і додай до нього водіїв.')
      : T('Тебе ще не додано до жодного проєкту. Попроси керівника.');
  }
  $('calAdd').disabled = noProj && !canAddHoliday(); // без проєктів адміністратор може додати свято чи зарплату для всієї фірми
  renderProjects();
  renderGrid();
  renderLegend();
  renderSpecial();
  renderDay();
  renderUpcoming();
}

// Водії проєкту (без кадрів)
const teamNames = (p) => (p.members || []).map((uid) => p.names?.[uid]).filter(Boolean);

function renderProjects() {
  const box = $('calProjects');
  box.replaceChildren();
  box.hidden = !projects.length;
  const chip = (id, name, color, names) => {
    const b = el('button', 'chip' + (filter === id ? ' on' : ''));
    b.type = 'button';
    if (color) { const dot = el('span', 'dot'); dot.style.background = color; b.append(dot); }
    b.append(name);
    if (names) b.title = names;
    b.addEventListener('click', () => { filter = id; render(); });
    return b;
  };
  if (projects.length > 1) box.append(chip('', T('Усі')));
  for (const p of projects) {
    const names = teamNames(p).join(', ');
    box.append(chip(projects.length > 1 ? p.id : '', p.name, COLORS[p.color] || COLORS[0], names));
  }
  // Хто на проєкті (коли вибрано один)
  const one = filter ? projById(filter) : projects.length === 1 ? projects[0] : null;
  if (one) {
    const names = teamNames(one);
    box.append(iconText(el('p', 'cal-team muted ih'), 'users', names.length ? names.join(', ') : T('Водіїв ще не додано')));
    const hr = (one.hr || []).map((uid) => one.names?.[uid]).filter(Boolean);
    if (hr.length) box.append(iconText(el('p', 'cal-team muted ih'), 'idcard', T('Кадри: ') + hr.join(', ')));
  }
}

function renderGrid() {
  $('calMonth').textContent = cap(monthFmt.format(month));
  const today = dayKey(Date.now());
  const days = monthGrid(month);
  const map = eventsByDate(visible(), days[0].key, days.at(-1).key);
  const hmap = holidaysByDate(visHol(), days[0].key, days.at(-1).key, allHol());
  const grid = $('calGrid');
  grid.replaceChildren();
  for (const d of days) {
    const list = map.get(d.key) || [];
    const hs = hmap.get(d.key) || [];
    const b = el('button', 'cal-d' + (d.inMonth ? '' : ' out') + (d.weekend ? ' we' : '') + (d.key === today ? ' today' : '') + (d.key === selected ? ' sel' : '') + (list.length ? ' has' : '') + (hs.length ? ' ' + KINDS[hs[0].kind].cls : ''));
    b.type = 'button';
    b.append(el('span', 'n', String(d.day)));
    // Значки однакового розміру: спершу особливий день, далі події; у клітинці — два, решта — «+N»
    const marks = [...hs.map((h) => [KINDS[h.kind].icon, KINDS[h.kind].color]), ...list.map(evIcon)];
    const dots = el('span', 'dots');
    for (const [n, c] of marks.slice(0, 2)) dots.append(icon(n, c));
    if (marks.length > 2) dots.append(el('em', '', '+' + (marks.length - 2)));
    b.append(dots);
    const hText = hs.map((h) => headText(h)).join(', ');
    b.setAttribute('aria-label', `${cap(dayFmt.format(keyToDate(d.key)))}${hText ? ', ' + hText : ''}${list.length ? T(', подій: {0}', list.length) : ''}`);
    b.addEventListener('click', () => {
      selected = d.key;
      if (!d.inMonth) month = startOfMonth(keyToDate(d.key));
      render();
    });
    b.addEventListener('dblclick', () => { if (!$('calAdd').disabled) openAddMenu(); });
    grid.append(b);
  }
}

// Вихідний у списку: «Андрій Коваль — вихідний» · дати · причина
function offItem(e, withDate) {
  const li = el('li', 'cal-ev off-ev');
  li.tabIndex = 0;
  const top = el('div', 'ev-top');
  if (withDate) top.append(el('span', 'ev-date', cap(shortFmt.format(keyToDate(e.date)))));
  top.append(iconText(el('b', 'ev-what ih'), 'umbrella', T('{0} — вихідний', e.byName || T('Водій'))));
  li.append(top);
  const meta = [];
  if (e.dateTo && e.dateTo > (e.base || e.date)) meta.push(T('з {0} по {1}', shortFmt.format(keyToDate(e.base || e.date)), shortFmt.format(keyToDate(e.dateTo))));
  if (projects.length > 1 || isManager()) meta.push(projById(e.project)?.name || '');
  if (meta.length) li.append(el('div', 'ev-meta', meta.filter(Boolean).join(' · ')));
  if (e.title) li.append(el('div', 'ev-note', e.title));
  const open = () => openOff(e);
  li.addEventListener('click', open);
  li.addEventListener('keydown', (k) => { if (k.key === 'Enter') open(); });
  return li;
}

function item(e, withDate) {
  if (isOff(e)) return offItem(e, withDate);
  const li = el('li', 'cal-ev');
  li.style.setProperty('--c', colorOf(e.project));
  li.tabIndex = 0;
  const top = el('div', 'ev-top');
  if (withDate) top.append(el('span', 'ev-date', cap(shortFmt.format(keyToDate(e.date)))));
  if (e.time) top.append(el('span', 'ev-time', e.time));
  top.append(el('b', 'ev-what', e.title));
  li.append(top);
  const meta = [];
  if (e.people) meta.push(peopleText(e.people));
  if (projects.length > 1 || isManager()) meta.push(projById(e.project)?.name || '');
  if (e.byName) meta.push(T('додав(ла): ') + e.byName);
  const m = el('div', 'ev-meta', meta.filter(Boolean).join(' · '));
  if (e.people) iconText(m, 'users', meta.filter(Boolean).join(' · '));
  if (isMonthly(e)) li.append(repText(el('div', 'ev-rep'), 'repeat', T('щомісяця, {0} числа', Number((e.base || e.date).slice(8)))));
  li.append(m);
  if (isMonthly(e) && !withDate && isBoss() && e.date <= dayKey(Date.now())) { const b = doneBox(e); if (b) li.append(b); }
  if (e.note) li.append(el('div', 'ev-note', e.note));
  const tb = taskBar(e, user, render);
  if (tb) li.append(tb);
  const open = () => openEvent(e);
  li.addEventListener('click', open);
  li.addEventListener('keydown', (k) => { if (k.key === 'Enter') open(); });
  return li;
}

// Статус завдання і кнопки водія («Беру» → «Забрав людей» → «Виконано»)
// me = { uid, name, role }; after() — перемалювати після натискання
export function taskBar(e, me, after) {
  const s = statusOf(e);
  if (!s) return null;
  const bar = el('div', 'task-bar');
  bar.append(iconText(el('span', 'task-st ' + STATUS[s].cls), STATUS[s].icon, statusText(e)));
  const { main, undo } = actions(e, me?.uid, me?.name || '', me?.role);
  const run = (a) => (ev) => {
    ev.stopPropagation();
    if (a.ask && !confirm(a.ask)) return;
    Object.assign(e, a.patch);          // одразу на екрані; база підтвердить у фоні
    after?.();
    cloud.patchEvent(e.id, a.patch).catch((err) => { console.error(err); alert(T('Не вдалося зберегти: ') + (err?.message || err)); });
  };
  if (main) {
    const b = iconText(el('button', 'btn small start task-go'), main.icon, main.label);
    b.type = 'button';
    b.addEventListener('click', run(main));
    bar.append(b);
  }
  if (undo) {
    const u = el('button', 'btn link task-undo', undo.label);
    u.type = 'button';
    u.addEventListener('click', run(undo));
    bar.append(u);
  }
  return bar;
}

// Хто виконав щомісячні нагадування вибраного дня (підписка лише на цей день)
function watchDone(list) {
  const need = isBoss() && selected <= dayKey(Date.now()) && list.some(isMonthly);
  const key = need ? selected + '|' + projects.map((p) => p.id).join(',') : '';
  if (key === doneFor) return;
  stopDone?.(); stopDone = null; done = []; doneFor = key;
  if (!need) return;
  stopDone = cloud.watchDoneOn(selected, projects.map((p) => p.id), isManager(),
    (l) => { done = l; if (!$('calendarView').hidden) renderDay(); }, (e) => console.warn(e));
}

// «Зробили 2 з 5» + хто так (з часом), хто ще ні — для водіїв проєкту (без працівників)
function doneBox(e) {
  const p = projById(e.project);
  if (!p) return null;
  const users = feed.state.users;
  const off = new Set(users.filter((u) => u.role === 'disabled').map((u) => u.id));
  const emps = new Set(p.emps || []);
  const who = (p.members || []).filter((u) => !off.has(u) && !emps.has(u));
  const nameOf = (uid) => users.find((u) => u.id === uid)?.name || p.names?.[uid] || '…';
  const got = new Map(done.filter((d) => d.event === e.id && d.date === e.date).map((d) => [d.uid, d]));
  const box = el('div', 'done-box');
  box.append(el('div', 'nt-sum' + (who.length && who.every((u) => got.has(u)) ? ' all' : ''), T('Зробили {0} з {1}', who.filter((u) => got.has(u)).length, who.length)));
  const chips = el('div', 'nt-chips');
  for (const u of who.filter((x) => got.has(x))) chips.append(iconText(el('span', 'pchip ok'), 'check', `${got.get(u).name || nameOf(u)} · ${timeFmt.format(got.get(u).at)}`));
  for (const u of who.filter((x) => !got.has(x))) chips.append(el('span', 'pchip wait', T('{0} · ще ні', nameOf(u))));
  box.append(chips);
  return box;
}

function renderDay() {
  $('calDayTitle').textContent = cap(dayFmt.format(keyToDate(selected)));
  const list = eventsByDate(visible(), selected, selected).get(selected) || [];
  const hs = holidaysByDate(visHol(), selected, selected, allHol()).get(selected) || [];
  watchDone(list);
  $('calDayList').replaceChildren(...hs.map(holidayItem), ...list.map((e) => item(e, false)));
  $('calDayEmpty').hidden = list.length + hs.length > 0;
}

// Що означають значки (один раз)
function renderLegend() {
  const box = $('calLegend');
  if (box.childElementCount) return;
  const L = [['calendar', T('Подія')], ['alarm', T('Потрібен водій')], ['userCheck', T('Взяв')], ['car', T('В дорозі')], ['checkCircle', T('Виконано')],
    ['repeat', T('Щомісяця')], ['umbrella', T('Вихідний')], ['party', T('Свято')], ['ban', T('Не працюємо')], ['clock', T('Короткий день')], ['cash', T('Зарплата')]];
  const color = { party: KINDS.holiday.color, ban: KINDS.closed.color, clock: KINDS.short.color, cash: KINDS.pay.color };
  for (const [n, t] of L) { const s = el('span'); s.append(icon(n, color[n] || 'var(--muted)'), t); box.append(s); }
}

// «Особливі дні грудня»: свята, неробочі, короткі дні, зарплата — по рядку на кожен (дні підряд — одним рядком)
function renderSpecial() {
  const from = dayKey(+month), to = dayKey(+new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const groups = [];
  for (const h of expandHolidays(visHol(), from, to, allHol()).sort((a, b) => a.date.localeCompare(b.date))) {
    const g = groups.find((x) => x.h.id === h.id && !x.pay);
    if (g) g.to = h.date; else groups.push({ h, from: h.date, to: h.date, pay: h.kind === 'pay' || h.kind === 'advance' });
  }
  groups.sort((a, b) => a.from.localeCompare(b.from));
  const box = $('calSpecial');
  box.hidden = !groups.length;
  if (!groups.length) { box.replaceChildren(); return; }
  const rows = groups.map(({ h, from: f, to: t }) => {
    const r = el('button', 'hd-row');
    r.type = 'button';
    const n = (k) => String(Number(k.slice(8)));
    const label = el('span', 'hd-row-text', [headText(h), scopeText(h)].filter(Boolean).join(' · '));
    const ic = icon(KINDS[h.kind].icon, KINDS[h.kind].color);
    r.append(el('span', 'hd-row-d', f === t ? n(f) : `${n(f)}–${n(t)}`), ic, label);
    r.addEventListener('click', () => { selected = f; render(); });
    return r;
  });
  box.replaceChildren(el('b', 'hd-row-h', T('Особливі дні: {0}', monthFmt.format(month).replace(/\s*\d{4}.*$/, ''))), ...rows);
}

function renderUpcoming() {
  const list = upcoming(visible(), dayKey(Date.now()));
  $('calUpList').replaceChildren(...list.map((e) => item(e, true)));
  $('calUpEmpty').hidden = list.length > 0;
}

// ---------- Навігація ----------
function shiftMonth(n) {
  month = new Date(month.getFullYear(), month.getMonth() + n, 1);
  // Вибраний день — сьогодні, якщо це поточний місяць, інакше 1-ше число
  const today = dayKey(Date.now());
  selected = today.slice(0, 7) === dayKey(+month).slice(0, 7) ? today : dayKey(+month);
  render();
}
$('calPrev').addEventListener('click', () => shiftMonth(-1));
$('calNext').addEventListener('click', () => shiftMonth(1));
$('calToday').addEventListener('click', () => { month = startOfMonth(); selected = dayKey(Date.now()); render(); });

// ---------- Діалог події ----------
// Змінити чи видалити подію: адміністратор, кадри й керівник цього проєкту — будь-яку; водій — лише свою
function canEditEvent(e) {
  if (!e || !user) return true;
  if (user.role === 'manager' || e.by === user.uid) return true;
  const p = projById(e.project);
  if (isOff(e)) return user.role === 'lead' && (p?.leads || []).includes(user.uid); // чужий вихідний — не кадри
  return (user.role === 'hr' && (p?.hr || []).includes(user.uid)) || (user.role === 'lead' && (p?.leads || []).includes(user.uid));
}

// kind — для нового запису з «+ Додати»: 'event' | 'task' | 'monthly' (вид замість галочок «Потрібен водій» / «Щомісяця»)
let newKind = null; // вид нового запису з «+ Додати» (event | task | monthly)
function openEvent(e, kind = null) {
  if (!e && !kind) kind = 'event';
  editing = e || null;
  // Чужа подія для водія — лише перегляд (правила бази теж не дозволять змінити)
  const can = canEditEvent(e);
  for (const x of $('evForm').querySelectorAll('input, select, textarea, #evQuick button')) {
    if (can) { if (x.dataset.ro) { x.disabled = false; delete x.dataset.ro; } } else if (!x.disabled) { x.disabled = true; x.dataset.ro = '1'; }
  }
  const own = projects;
  const sel = $('evProject');
  sel.replaceChildren(...own.map((p) => Object.assign(el('option', '', p.name), { value: p.id })));
  sel.value = e?.project || filter || own[0]?.id || '';
  $('evProjLabel').hidden = false; // завжди видно, у який проєкт іде подія (і кому прийде нагадування)
  $('evTitle').textContent = e ? T('Подія') : T('Нова подія');
  $('evDate').value = e?.base || e?.date || selected; // щомісячна — дата першого разу
  $('evTime').value = e?.time || '';
  $('evWhat').value = e?.title || '';
  $('evPeople').value = e?.people ?? '';
  $('evNote').value = e?.note || '';
  $('evNeed').checked = e ? !!e.need : kind === 'task';
  $('evRepeat').checked = e ? isMonthly(e) : kind === 'monthly';
  $('evRepeatBox').hidden = !!(e && statusOf(e) && statusOf(e) !== 'open');
  syncRepeat();
  // Новий запис: вид вибрано в «Що додаємо» — галочки не потрібні
  kindField($('evKindBox'), e ? null : kind, 'evDlg');
  // Галочку «Потрібен водій» видно завжди (крім щомісячного нагадування): «Подія» без неї водії не можуть узяти
  newKind = e ? null : kind;
  $('evNeedBox').hidden = !e && kind === 'monthly';
  if (!e) $('evRepeatBox').hidden = true;
  if (!e) $('evTitle').textContent = kind === 'task' ? T('Потрібен водій') : kind === 'monthly' ? T('Щомісячне нагадування') : T('Нова подія');
  if (e && statusOf(e) && statusOf(e) !== 'open') $('evNeed').disabled = true; // взяте завдання не перетворити на подію
  if (!can) $('evNeed').disabled = true;
  $('evBy').textContent = [e?.byName && T('Додав(ла): {0}', e.byName), e?.editedByName && T('змінив(ла): {0}', e.editedByName)].filter(Boolean).join(' · ');
  $('evSave').hidden = !can;
  $('evRo').hidden = can;
  $('evDel').hidden = !e || !can;
  $('evErr').textContent = '';
  $('evDlg').showModal();
  if (!e) $('evWhat').focus();
}

// Щомісячне нагадування — не завдання «Потрібен водій» (його не беруть, воно просто нагадує)
function syncRepeat() {
  const rep = $('evRepeat').checked;
  if (rep) $('evNeed').checked = false;
  $('evNeed').disabled = rep;
  $('evNeedBox').classList.toggle('off', rep);
}
$('evRepeat').addEventListener('change', syncRepeat);
// Новий запис: галочка «Потрібен водій» перемикає вид «Подія» ↔ «Потрібен водій» (поле «Що додаємо» і заголовок)
$('evNeed').addEventListener('change', () => {
  if (!newKind || newKind === 'monthly') return;
  newKind = $('evNeed').checked ? 'task' : 'event';
  kindField($('evKindBox'), newKind, 'evDlg');
  $('evTitle').textContent = newKind === 'task' ? T('Потрібен водій') : T('Нова подія');
});

$('calAdd').addEventListener('click', () => openAddMenu());
// «Що додаємо?» → вікно
initAddMenu({
  open: (k) => {
    if (k === 'off') openOff(null);
    else if (['holiday', 'closed', 'short'].includes(k)) openHoliday(null, 'off', selected, k);
    else if (k === 'pay' || k === 'advance') openHoliday(null, 'pay', selected, k);
    else openEvent(null, k);
  },
}, () => ({ firm: canAddHoliday() }));
initHolidays({ after: (key) => { if (key) { selected = key; month = startOfMonth(keyToDate(key)); } render(); } });

// ---------- Вихідний: «мене не буде» ----------
// Записується в усі проєкти людини (одна подія на проєкт, з однаковим createdAt — це «один вихідний»).
let offEditing = null;
const offSiblings = (e) => events.filter((x) => isOff(x) && x.by === e.by && x.createdAt === e.createdAt);

function openOff(e) {
  offEditing = e || null;
  const can = !e || canEditEvent(e);
  $('offTitle').textContent = e ? T('{0} — вихідний', e.byName || T('Водій')) : T('Мене не буде');
  kindField($('offKindBox'), e ? null : 'off', 'offDlg');
  $('offFrom').value = e ? (e.base || e.date) : selected;
  $('offTo').value = e?.dateTo || '';
  $('offReason').value = e?.title === T('Вихідний') ? '' : (e?.title || '');
  for (const id of ['offFrom', 'offTo', 'offReason']) $(id).disabled = !can;
  $('offSave').hidden = !can;
  $('offDel').hidden = !e || !can;
  $('offRo').hidden = can;
  $('offHint').hidden = !can;
  $('offErr').textContent = '';
  $('offDlg').showModal();
  if (!e) $('offReason').focus();
}
$('offCancel').addEventListener('click', () => $('offDlg').close());
$('offDel').addEventListener('click', () => {
  if (!offEditing || !confirm(T('Видалити вихідний?'))) return;
  for (const x of offSiblings(offEditing)) { events = events.filter((y) => y.id !== x.id); cloud.removeEvent(x.id).catch(showError); }
  render();
  $('offDlg').close();
});
$('offForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const err = (t) => { $('offErr').textContent = t; };
  const from = $('offFrom').value, to = $('offTo').value || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return err(T('Вкажи дату.'));
  if (to && to < from) return err(T('«По» має бути не раніше за «З».'));
  if (to && (keyToDate(to) - keyToDate(from)) / 86400000 >= MAX_OFF_DAYS) return err(T('Не більше {0} днів за раз.', MAX_OFF_DAYS));
  const reason = $('offReason').value.trim().replace(/\s+/g, ' ').slice(0, 80);
  const now = Date.now();
  const base = offEditing ? offSiblings(offEditing) : projects.map((p) => ({ project: p.id }));
  if (!base.length) return err(T('Тебе ще не додано до жодного проєкту. Попроси керівника.'));
  const createdAt = offEditing?.createdAt || now;
  for (const b of base) {
    const e = {
      id: b.id || newId(), project: b.project, date: from, time: '', title: reason || T('Вихідний'), people: null, note: '',
      by: offEditing?.by || user.uid, byName: offEditing?.byName || user.name || '', createdAt, need: false, off: true,
    };
    if (to && to > from) e.dateTo = to;
    if (offEditing) Object.assign(e, { editedBy: user.uid, editedByName: user.name || '', editedAt: now });
    events = events.filter((x) => x.id !== e.id).concat({ ...e, updatedAt: now });
    cloud.putEvent(e).catch(showError);
  }
  selected = from;
  month = startOfMonth(keyToDate(from));
  render();
  $('offDlg').close();
});
$('evCancel').addEventListener('click', () => $('evDlg').close());
for (const b of $('evQuick').querySelectorAll('button')) {
  b.addEventListener('click', () => { $('evWhat').value = b.textContent; $('evPeople').focus(); });
}
$('evDel').addEventListener('click', () => {
  if (!editing || !confirm(T('Видалити подію «{0}»?', editing.title))) return;
  const id = editing.id;
  events = events.filter((x) => x.id !== id);
  render();
  cloud.removeEvent(id).catch(showError);
  $('evDlg').close();
});

$('evForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const err = (t) => { $('evErr').textContent = t; };
  const project = $('evProject').value;
  const date = $('evDate').value;
  const title = $('evWhat').value.trim().replace(/\s+/g, ' ');
  const pRaw = String($('evPeople').value).replace(/\s/g, '');
  const people = pRaw === '' ? null : Number(pRaw);
  if (!project) return err(T('Вибери проєкт.'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err(T('Вкажи дату.'));
  if (!title) return err(T('Напиши, що за подія (напр. «Медкомісія»).'));
  if (people != null && !(Number.isInteger(people) && people >= 1)) return err(T('Кількість людей — ціле число, наприклад 5.'));
  // У машині 8 місць для пасажирів (стара подія з більшою кількістю лишається, поки її не змінюють)
  if (people > MAX_PEOPLE && people !== editing?.people) {
    return err(T('У машині лише {0} місць для пасажирів (9-те — водій). Якщо людей більше — додай ще одну поїздку.', MAX_PEOPLE));
  }
  // Завдання на неробочий день — перепитати
  const nw = $('evNeed').checked && !$('evRepeat').checked && (!editing || editing.date !== date) ? blocksProject(allHol(), project, date) : null;
  if (nw && !confirm(T('{0} — неробочий день («{1}»). Все одно додати завдання?', cap(dayFmt.format(keyToDate(date))), nw.title))) return;
  const now = Date.now();
  const e = {
    id: editing?.id || newId(),
    project, date, time: $('evTime').value || '', title, people,
    note: $('evNote').value.trim(),
    by: editing?.by || user.uid,
    byName: editing?.byName || user.name || '',
    createdAt: editing?.createdAt || now,
    need: $('evRepeat').checked ? false : $('evNeed').checked,
  };
  if ($('evRepeat').checked) e.repeat = 'month';
  // Стан завдання не змінюється при редагуванні тексту
  for (const k of ['status', 'driver', 'driverName', 'takenAt', 'startedAt', 'doneAt']) if (editing && k in editing) e[k] = editing[k];
  // Нова подія: статус «вільне» за замовчуванням (поля status/driver не потрібні)
  if (editing) Object.assign(e, { editedBy: user.uid, editedByName: user.name || '', editedAt: now });
  if (editing && editing.project !== project) {
    // Проєкт змінено: нова подія в іншому проєкті, стару видаляємо
    cloud.removeEvent(editing.id).catch(showError);
    Object.assign(e, { id: newId(), by: user.uid, byName: user.name || '', createdAt: now, status: 'open', driver: null, driverName: '', takenAt: null, startedAt: null, doneAt: null });
    delete e.editedBy; delete e.editedByName; delete e.editedAt;
  }
  events = events.filter((x) => x.id !== e.id && x.id !== editing?.id).concat({ ...e, updatedAt: now });
  selected = date;
  month = startOfMonth(keyToDate(date));
  render();
  cloud.putEvent(e).catch(showError);
  $('evDlg').close();
});
