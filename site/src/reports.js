// Вкладка «Excel» (адміністратор і керівник проєкту): звіт за період — підсумок на екрані й файл Excel.
// Керівник проєкту бачить лише людей своїх проєктів (так само обмежують і правила бази).
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { startOfDay, startOfWeek, startOfMonth, workInRange } from './time.js';
import { summarizeByDriver } from './report.js';
import { dailyReport, timesheet, timesheetText } from './daily-calc.js';
import { typeLookup, choosing, sortByType } from './work-calc.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const DAY = 86400000;
const dateLong = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit' });
const num = new Intl.NumberFormat(LOCALE);
const hhmm = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const keyToMs = (k) => { const [y, m, d] = k.split('-').map(Number); return +new Date(y, m - 1, d); };
const PREVIEW_ROWS = 40;

let running = false, me = null, period = 'm0', range = null, person = null;
const monthName = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
let shifts = [], mileage = [], stopS = null, stopK = null, unsub = null;

// Період: [from, to)
function periodRange() {
  const tomorrow = +startOfDay(new Date(Date.now() + DAY));
  // m0 — цей місяць (до сьогодні включно), m1 — минулий, m2 — позаминулий (повністю)
  const mm = /^m(\d)$/.exec(period);
  if (mm) {
    const n = Number(mm[1]), m = startOfMonth();
    const a = +new Date(m.getFullYear(), m.getMonth() - n, 1), b = +new Date(m.getFullYear(), m.getMonth() - n + 1, 1);
    return [a, Math.min(b, tomorrow)];
  }
  if (period === 'week') return [+startOfWeek(), tomorrow];
  if (period === 'custom') {
    const a = $('rpFrom').value, b = $('rpTo').value;
    if (!a || !b || b < a) return null;
    return [keyToMs(a), +startOfDay(new Date(keyToMs(b) + 36 * 3600e3))];
  }
  return [+startOfMonth(), tomorrow];
}

function subscribe() {
  stopS?.(); stopK?.();
  shifts = []; mileage = [];
  range = periodRange();
  if (!range) { render(); return; }
  // Зміни, що почались до періоду, теж можуть заходити в нього (нічна зміна) — з запасом у добу
  stopS = cloud.watchAllShifts(range[0] - DAY, range[1], (l) => { shifts = l; render(); }, (e) => console.error(e));
  // Кілометраж — з запасом після періоду: пробіг останнього дня = ранок наступного − ранок цього
  stopK = cloud.watchAllMileage(range[0], range[1] + 40 * DAY, (l) => { mileage = l; render(); }, (e) => console.error(e));
  render();
}

// Назви кнопок місяців: «Грудень 2026», «Листопад 2026», «Жовтень 2026»
function monthButtons() {
  const m = startOfMonth();
  for (const b of document.querySelectorAll('#rpPeriod [data-p^=m]')) {
    const n = Number(b.dataset.p.slice(1));
    b.textContent = cap(monthName.format(new Date(m.getFullYear(), m.getMonth() - n, 1))).replace(/\s*р\.$/, '');
  }
}

export function startReports(profile) {
  if (running) return;
  running = true;
  monthButtons();
  me = { uid: profile.uid, role: profile.role };
  if (!$('rpFrom').value) { $('rpFrom').value = isoDay(+startOfMonth()); $('rpTo').value = isoDay(Date.now()); }
  unsub = feed.subscribe(() => render());
  subscribe();
}

export function stopReports() {
  if (!running) return;
  running = false;
  unsub?.(); stopS?.(); stopK?.();
  unsub = stopS = stopK = null;
}

// Проєкти й люди, які бачить цей користувач; project — вибраний (або null — усі свої)
function scope() {
  const st = feed.state;
  const projects = st.projects; // керівнику проєкту — лише ті, де він керівник
  const sel = $('rpProject');
  const cur = sel.value;
  sel.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: me.role === 'manager' ? T('Усі проєкти') : T('Усі мої проєкти') }),
    ...projects.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.name })));
  sel.value = projects.some((p) => p.id === cur) ? cur : '';
  $('rpProjBox').hidden = projects.length < 2;
  const project = projects.find((p) => p.id === sel.value) || (projects.length === 1 && me.role !== 'manager' ? projects[0] : null);
  // Керівник проєкту: лише люди його проєктів (навіть якщо вибрано «усі»); видалені з апки —
  // за проєктами, де вони працювали (їхні години лишаються у звітах)
  const ps = project ? [project] : projects;
  const ids = new Set(ps.map((p) => p.id));
  const allowed = me.role === 'manager' && !project ? null
    : new Set([...ps.flatMap((p) => [...(p.members || []), ...(p.emps || [])]),
      ...st.users.filter((u) => u.role === 'deleted' && (u.goneProjects || []).some((id) => ids.has(id))).map((u) => u.id)]);
  const users = allowed ? st.users.filter((u) => allowed.has(u.id)) : st.users;
  return { projects, project, allowed, users };
}

function data() {
  const st = feed.state;
  const sc = scope();
  const keep = (uid) => !sc.allowed || sc.allowed.has(uid);
  const sh = shifts.filter((s) => keep(s.uid));
  const km = mileage.filter((e) => keep(e.uid));
  const inRange = sh.filter((s) => workInRange(s, range[0], range[1]) > 0 || (s.end == null && s.start < range[1]));
  const people = summarizeByDriver(inRange, sc.users, range[0], range[1]);
  const daily = dailyReport({ people: people.map((r) => ({ uid: r.uid, name: r.name })), shifts: inRange, mileage: km,
    events: st.events, holidays: st.holidays, projects: sc.projects, from: range[0], to: range[1], types: st.workTypes });
  return { ...sc, sh, km, people, daily };
}

// Клітинки підсумку з підписом колонки (на телефоні таблиця стає картками — підпис над числом)
const COLS = [T('Днів'), T('Годин'), T('Км'), T('Вихідних'), T('У свята')];
const cells = (vals) => vals.map((v, i) => { const td = el('td', 'n', v); td.dataset.l = COLS[i]; return td; });

const label = () => (range ? `${dateLong.format(range[0])} – ${dateLong.format(range[1] - 1)}` : '');

// «Довіз людей 22:30 · Бадання 8:00» — коли в людини (чи за день) щонайменше два види роботи
function kindsText(byType, look) {
  const parts = sortByType([...(byType || [])].filter(([, ms]) => ms >= 60000), feed.state.workTypes);
  return parts.length > 1 ? parts.map(([id, ms]) => `${look.get(id)?.name || T('Інше')} ${hhmm(ms)}`).join(' · ') : '';
}

export function render() {
  if (!running || $('reportsView').hidden) return;
  $('rpRange').hidden = period !== 'custom';
  $('rpLabel').textContent = label();
  const body = $('rpBody'), daysBody = $('rpDays');
  if (!range) { body.replaceChildren(); daysBody.replaceChildren(); $('rpDownload').disabled = true; $('rpEmpty').hidden = false; $('rpEmpty').textContent = T('Вкажи період: «Від» і «До».'); return; }
  const d = data();
  $('rpScope').textContent = me.role === 'manager'
    ? (d.project ? T('Лише люди проєкту «{0}».', d.project.name) : T('Усі водії й працівники фірми.'))
    : T('Лише твої працівники: {0}.', (d.project ? [d.project] : d.projects).map((p) => p.name).join(', ') || '—');
  // Підсумок по людях
  const t = (uid) => d.daily.totals.get(uid) || { days: 0, work: 0, driven: 0, offDays: 0, holidayDays: 0 };
  const look = typeLookup(feed.state.workTypes, d.sh);
  const gone = (r) => r.role === 'disabled' || r.role === 'deleted';
  const shown = d.people.filter((r) => t(r.uid).days || t(r.uid).driven || t(r.uid).offDays || !gone(r));
  body.replaceChildren(...shown.map((r) => {
    const x = t(r.uid), tr = el('tr', (gone(r) ? 'off ' : '') + 'link' + (person === r.uid ? ' on' : ''));
    tr.tabIndex = 0;
    const pick = () => { person = person === r.uid ? null : r.uid; render(); if (person) $('rpSheet').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', (k) => { if (k.key === 'Enter') pick(); });
    const nm = el('td', 'nm', r.name);
    if (r.role === 'deleted') nm.append(el('span', 'rp-gone', T('видалено')));
    const kinds = kindsText(x.byType, look);
    if (kinds) nm.append(el('small', 'rp-kinds muted', kinds));
    tr.append(nm, ...cells([x.days ? String(x.days) : '—', x.work ? hhmm(x.work) : '—', x.driven ? num.format(x.driven) : '—',
      x.offDays ? String(x.offDays) : '—', x.holidayDays ? String(x.holidayDays) : '—']));
    return tr;
  }));
  const sum = (k) => shown.reduce((a, r) => a + t(r.uid)[k], 0);
  const foot = el('tr', 'sum');
  foot.append(el('td', 'nm', T('Разом')), ...cells([String(sum('days')), hhmm(sum('work')), num.format(sum('driven')), String(sum('offDays')), String(sum('holidayDays'))]));
  $('rpFoot').replaceChildren(foot);
  $('rpEmpty').hidden = shown.length > 0;
  $('rpEmpty').textContent = T('За цей період немає даних.');
  // По днях — перші рядки (весь список — у файлі)
  const rows = [...d.daily.rows].sort((a, b) => b.day - a.day || a.name.localeCompare(b.name, 'uk'));
  // Рядок: дата · працівник — години · км; нижче позначки
  daysBody.replaceChildren(...rows.slice(0, PREVIEW_ROWS).map((r) => {
    const li = el('li');
    const top = el('div', 'rp-d-top');
    const who = el('div', 'rp-d-who');
    who.append(el('span', 'rp-d-date', dayFmt.format(r.day)), el('b', '', r.name));
    const val = el('div', 'rp-d-val');
    val.append(el('span', '', r.work ? hhmm(r.work) : '—'), el('small', 'muted', r.driven != null ? `${num.format(r.driven)} км` : ''));
    top.append(who, val);
    li.append(top);
    const kinds = kindsText(r.byType, look);
    if (kinds) li.append(el('div', 'rp-d-marks rp-kinds muted', kinds));
    if (r.marks.length) li.append(el('div', 'rp-d-marks muted', r.marks.slice(0, 3).join(' · ')));
    return li;
  }));
  $('rpMore').hidden = rows.length <= PREVIEW_ROWS;
  $('rpMore').textContent = T('…і ще {0} рядків — у файлі Excel.', rows.length - PREVIEW_ROWS);
  $('rpDaysBox').hidden = !rows.length;
  $('rpDownload').disabled = false;
  renderSheet(d);
}

// Табель вибраної людини
function sheetOf(d) {
  const r = d.people.find((x) => x.uid === person);
  if (!r) return null;
  const types = feed.state.workTypes;
  // Види роботи в табелі — коли у фірми їх кілька або в змінах уже є перемикання
  const mine = d.sh.filter((s) => s.uid === person);
  const ts = timesheet(mine, range[0], range[1], Date.now(), choosing(types) || mine.some((s) => s.segs?.length) ? types : null);
  return { r, ts, text: timesheetText(ts, r.name) };
}
function renderSheet(d) {
  const sh = person ? sheetOf(d) : null;
  $('rpSheet').hidden = !sh;
  if (!sh) return;
  $('rpSheetTitle').textContent = T('Табель: {0}', sh.r.name);
  $('rpSheetText').textContent = sh.ts.days.length ? sh.text : T('За цей період змін немає.');
  $('rpCopy').hidden = !sh.ts.days.length;
}
$('rpSheetClose').addEventListener('click', () => { person = null; render(); });
$('rpCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('rpSheetText').textContent); $('rpCopy').textContent = T('Скопійовано ✓'); } catch { /* немає доступу */ }
  setTimeout(() => { $('rpCopy').textContent = T('Копіювати текст'); }, 2000);
});
$('rpOne').addEventListener('click', async () => {
  if (!range || !person) return;
  const d = data();
  const { exportTeam } = await import('./export.js');
  exportTeam(d.sh, d.users, range[0], range[1], label(), d.km,
    { projects: d.projects, events: feed.state.events, holidays: feed.state.holidays, project: d.project, only: person, types: feed.state.workTypes });
});

for (const b of document.querySelectorAll('#rpPeriod button')) {
  b.addEventListener('click', () => {
    period = b.dataset.p;
    for (const x of document.querySelectorAll('#rpPeriod button')) x.classList.toggle('on', x === b);
    if (running) subscribe();
  });
}
for (const id of ['rpFrom', 'rpTo']) $(id).addEventListener('change', () => { if (running) subscribe(); });
$('rpProject').addEventListener('change', render);
$('rpDownload').addEventListener('click', async () => {
  if (!range) return;
  const d = data();
  const { exportTeam } = await import('./export.js');
  exportTeam(d.sh, d.users, range[0], range[1], label(), d.km,
    { projects: d.projects, events: feed.state.events, holidays: feed.state.holidays, project: d.project, types: feed.state.workTypes });
});
