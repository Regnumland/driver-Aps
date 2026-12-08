// Екран «Сьогодні» (адміністратор і керівник проєкту): кільце «на зміні», що потребує уваги,
// стрічка дня з позначкою «зараз» і команда. Дані — наживо; логіка — today-calc.js.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { buildToday } from './today-calc.js';
import { COLORS } from './calendar-calc.js';
import { visibleHolidays, KINDS } from './holiday-calc.js';
import { headText, scopeText, kindIcon } from './holidays.js';
import { startOfDay, hm, breakMs } from './time.js';
import { editedShift } from './shift-edit.js';
import { openProfile } from './profile.js';
import { avatarEl } from './photo.js';
import { svg, iconText } from './icons.js';
import { statusText } from './tasks.js';
import { choosing, currentOf, typeById, typeName } from './work-calc.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const DAY = 86400000;
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long' });
const hhmm = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

let me = null, running = false, unsub = null, stopS = null, stopK = null, timer = null, dayFor = 0;
let shifts = [], mileage = [];
// Вибраний проєкт ('' — усі); пам'ятається на цьому пристрої
const PKEY = 'driver-today-project';
let projId = (() => { try { return localStorage.getItem(PKEY) || ''; } catch { return ''; } })();
function pickProject(id) {
  projId = id;
  try { localStorage.setItem(PKEY, id); } catch { /* немає доступу */ }
  render();
}
let openTab = () => {};

export function initToday(opts) { openTab = opts.openTab; }

function subscribe() {
  stopS?.(); stopK?.();
  const today0 = +startOfDay();
  dayFor = today0;
  // Зміни з запасом у 3 дні — щоб побачити тих, хто давно забув натиснути «Закінчити»
  stopS = cloud.watchAllShifts(today0 - 3 * DAY, today0 + DAY, (l) => { shifts = l; render(); }, (e) => console.error(e));
  stopK = cloud.watchAllMileage(today0, today0 + DAY, (l) => { mileage = l; render(); }, (e) => console.error(e));
}

export function startToday(profile) {
  if (running) return;
  running = true;
  me = { uid: profile.uid, name: profile.name, role: profile.role };
  subscribe();
  unsub = feed.subscribe(() => render());
  timer = setInterval(() => { if (+startOfDay() !== dayFor) subscribe(); render(); }, 30000);
}

export function stopToday() {
  if (!running) return;
  running = false;
  unsub?.(); stopS?.(); stopK?.(); clearInterval(timer);
  unsub = stopS = stopK = null;
}

const greet = (h) => (h < 5 ? T('Доброї ночі, {0}') : h < 12 ? T('Добрий ранок, {0}') : h < 18 ? T('Добрий день, {0}') : T('Добрий вечір, {0}'));

function ring(pct, inner) {
  const r = el('div', 'td-ring');
  r.style.setProperty('--p', Math.max(0, Math.min(100, pct)) + '%');
  const i = el('div', 'td-ring-in');
  i.append(...inner);
  r.append(i);
  return r;
}

function av(name, photo, state) {
  const w = el('span', 'td-av st-' + state);
  w.append(avatarEl(name, photo, 'sm'));
  return w;
}

function openPerson(uid) {
  const u = feed.state.users.find((x) => x.id === uid);
  if (!u) return;
  $('todayView').hidden = true;
  openProfile(uid, (id) => feed.state.users.find((x) => x.id === id) || { name: u.name },
    (id, role, ask) => { if (!ask || confirm(ask)) cloud.setUserRole(id, role).catch((e) => console.error(e)); },
    () => { $('todayView').hidden = false; $('pageTitle').textContent = T('Сьогодні'); render(); });
}

// Закінчити зміну за людину, яка забула натиснути «Закінчити» (з позначкою «виправив керівник»)
function finishFor(a) {
  if (!confirm(T('Закінчити зміну «{0}» зараз? Біля зміни буде позначка «виправив керівник».', a.name))) return;
  const s = a.shift, now = Date.now();
  const f = { start: s.start, end: now, breakMin: Math.round(breakMs(s, now) / 60000), note: s.note || '' };
  cloud.putShift(editedShift(s, f, { uid: me.uid, name: me.name }, now)).catch((e) => alert(T('Не вдалося: ') + (e?.message || e)));
}

function attCard(a) {
  const c = el('div', 'td-att-card ' + a.level);
  const head = el('div', 'td-att-head');
  if (a.type === 'task') {
    const ico = el('span', 'td-ico');
    ico.innerHTML = svg('alarm');
    head.append(ico, el('div', '', ''));
    head.lastChild.append(el('b', '', `${a.event.title}${a.event.time ? ' · ' + a.event.time : ''}`),
      el('small', 'muted', feed.state.projects.find((p) => p.id === a.event.project)?.name || ''));
    c.append(head, el('p', '', T('Ще ніхто не взяв завдання')));
    const b = el('button', 'pill warn', T('Потрібен водій'));
    b.type = 'button';
    b.addEventListener('click', () => openTab('calendar', a.event.date, a.event.project));
    c.append(b);
    return c;
  }
  head.append(av(a.name, a.photo, a.type === 'long' ? 'bad' : 'on'), el('div', ''));
  head.lastChild.append(el('b', '', a.name), el('small', 'muted', a.type === 'long' ? T('на зміні {0} год', a.hours) : T('на зміні')));
  c.append(head);
  if (a.type === 'long') {
    c.append(el('p', '', T('Мабуть, забув натиснути «Закінчити»')));
    const b = iconText(el('button', 'pill red'), 'stop', T('Закінчити за нього'));
    b.type = 'button';
    b.addEventListener('click', () => finishFor(a));
    c.append(b);
  } else {
    c.append(el('p', '', T('Км за сьогодні не вписано')));
    const b = el('button', 'pill warn', T('Відкрити'));
    b.type = 'button';
    b.addEventListener('click', () => openPerson(a.uid));
    c.append(b);
  }
  return c;
}

const TL_ICO = { start: ['play', 'g'], end: ['stop', 's'], break: ['coffee', 'a'], switch: ['repeat', 'b'], task: ['userCheck', 'v'], monthly: ['repeat', 'v'], event: ['calendar', 'b'] };
// Назва виду роботи (з налаштувань; видалений — з запису зміни)
const kindName = (g) => typeName(typeById(feed.state.workTypes, g.t)) || g.n || T('Інше');
function tlItem(it) {
  const row = el('div', 'td-tl-item' + (it.past ? ' past' : ''));
  row.append(el('div', 'td-tl-time', it.at == null ? '—' : timeFmt.format(it.at)));
  let [ico, col] = TL_ICO[it.type];
  const card = el('div', 'td-tl-card');
  let pill = null;
  if (it.type === 'start') {
    card.append(el('b', '', T('{0} почав(ла) зміну', it.name)), el('small', 'muted', [it.plate, it.kind && choosing(feed.state.workTypes) ? kindName(it.kind) : ''].filter(Boolean).join(' · ')));
    if (it.noKm) pill = el('span', 'pill warn', T('км ще не вписано'));
  } else if (it.type === 'end') {
    card.append(el('b', '', T('{0} закінчив(ла) зміну', it.name)), el('small', 'muted', hm(it.ms)));
  } else if (it.type === 'switch') {
    const t = typeById(feed.state.workTypes, it.kind.t);
    if (t?.icon) ico = t.icon;
    card.append(el('b', '', T('{0} → {1}', it.name, kindName(it.kind))));
  } else if (it.type === 'break') {
    card.append(el('b', '', T('{0} — перерва', it.name)));
    if (it.open) pill = el('span', 'pill warn', T('ще на перерві'));
  } else {
    const e = it.event;
    const proj = feed.state.projects.find((p) => p.id === e.project)?.name || '';
    card.append(el('b', '', e.title), el('small', 'muted', [proj, e.people ? T('{0} люд.', e.people) : ''].filter(Boolean).join(' · ')));
    if (it.type === 'task') {
      const s = e.status || 'open';
      if (s === 'open') { col = 'r'; ico = 'alarm'; pill = el('span', 'pill red', T('Потрібен водій')); }
      else if (s === 'done') pill = el('span', 'pill ok', '✓ ' + statusText(e));
      else pill = el('span', 'pill vio', statusText(e));
    }
    card.addEventListener('click', () => openTab('calendar', e.date, e.project));
    card.classList.add('link');
  }
  if (pill) card.append(pill);
  const dot = el('div', 'td-tl-dot');
  const i = el('span', 'td-tl-ico c-' + col);
  i.innerHTML = svg(ico);
  dot.append(i, el('span', 'td-tl-line'));
  row.append(dot, card);
  return row;
}

const PILL = { on: ['ok', T('у дорозі')], break: ['warn', '☕ ' + T('перерва')], done: ['off', T('закінчив(ла)')], off: ['off', '🏖 ' + T('вихідний')], idle: ['off', T('ще не почав(ла)')], holiday: ['red', T('свято')] };
function teamRow(t) {
  const row = el('div', 'td-person');
  row.tabIndex = 0;
  const state = t.long ? 'bad' : t.state === 'on' ? 'on' : t.state === 'break' ? 'brk' : 'idle';
  const info = el('div', 'td-person-info');
  let sub;
  if (t.active) {
    const from = t.active.start < +startOfDay() ? shortFmt.format(t.active.start) : timeFmt.format(t.active.start);
    // Вид роботи, що йде зараз (коли у фірми їх кілька)
    const kind = choosing(feed.state.workTypes) && t.state !== 'break' ? ' · ' + kindName(currentOf(t.active, feed.state.workTypes)) : '';
    sub = (t.state === 'break' ? T('перерва') : T('з {0}', from)) + kind + (t.plate ? ' · ' + t.plate : '');
  }
  else if (t.state === 'off') sub = t.off?.title || T('вихідний');
  else if (t.state === 'holiday') sub = t.hol.title;
  else if (t.state === 'done') sub = T('сьогодні {0}', hm(t.hours));
  else sub = t.lastDone ? T('востаннє {0}', dayFmt.format(t.lastDone.start)) : T('ще не почав(ла)');
  info.append(el('b', '', t.name + (t.kind === 'emp' ? ' · ' + T('працівник') : '')), el('small', 'muted', sub));
  const right = el('div', 'td-person-right');
  let [cls, txt] = PILL[t.state];
  if (t.long) { cls = 'red'; txt = T('забув закінчити?'); } else if (t.noKm && t.active) { cls = 'warn'; txt = T('км ⚠'); } else if (t.onHoliday) { cls = 'vio'; txt = T('працює у свято'); }
  if (t.state === 'holiday' && t.hol.kind === 'closed') { cls = 'warn'; txt = T('не працюємо'); }
  right.append(el('span', 'pill ' + cls, txt), el('div', 'td-hours', t.hours >= 60000 ? hhmm(t.hours) : '—'));
  row.append(av(t.name, t.photo, state), info, right);
  row.addEventListener('click', () => openPerson(t.uid));
  row.addEventListener('keydown', (e) => { if (e.key === 'Enter') openPerson(t.uid); });
  return row;
}

export function render() {
  if (!running || $('todayView').hidden) return;
  const st = feed.state;
  const projects = st.projects;
  // Вибраного проєкту немає в списку (ще вантажиться, видалили, змінився доступ) — показуємо всі, вибір не стираємо
  const project = projects.find((p) => p.id === projId) || null;
  const sel = project ? project.id : '';
  const holidays = visibleHolidays(st.holidays, { uid: me.uid, role: me.role, projects });
  const base = { users: st.users, shifts, mileage, events: st.events, now: Date.now(), holidays, projects, types: st.workTypes };
  const d = buildToday({ ...base, project });
  const view = $('todayView');
  const now = new Date();
  // Привітання
  const head = el('div', 'td-head');
  head.append(el('div', 'td-date', dateFmt.format(now)), el('div', 'td-hi', greet(now.getHours()).replace('{0}', (me.name || '').split(' ')[0])));
  // Кільце і підсумки
  const hero = el('section', 'card td-hero');
  const pct = d.stats.total ? Math.round(d.stats.onShift / d.stats.total * 100) : 0;
  const big = el('div', 'td-big');
  big.append(String(d.stats.onShift), el('span', '', '/' + d.stats.total));
  hero.append(ring(pct, [big, el('div', 'td-cap', T('на зміні'))]));
  const facts = el('div', 'td-facts');
  const fact = (label, value, warn) => { const f = el('div'); f.append(el('div', 'td-cap', label), el('div', 'td-val' + (warn ? ' warn' : ''), value)); return f; };
  facts.append(fact(T('Годин сьогодні'), hhmm(d.stats.hours)));
  facts.append(fact(T('Завдання'), d.stats.tasksDone + d.stats.tasksOpen ? T('{0} виконано · {1} вільне', d.stats.tasksDone, d.stats.tasksOpen) : T('немає'), d.stats.tasksOpen > 0));
  facts.append(fact(T('Вихідний'), d.stats.off.length ? d.stats.off.join(', ') : T('ніхто')));
  hero.append(facts);
  // Потребує уваги
  const left = el('div', 'td-left'), rightCol = el('div', 'td-right');
  left.append(hero);
  if (d.attention.length) {
    const h = el('h2', 'td-h');
    h.append(el('span', '', T('Потребує уваги')), el('span', 'warn', String(d.attention.length)));
    const att = el('div', 'td-att');
    att.append(...d.attention.map(attCard));
    left.append(h, att);
  }
  // Команда
  const th = el('h2', 'td-h');
  th.append(el('span', '', T('Команда')), el('span', '', String(d.team.length)));
  const team = el('section', 'card td-team');
  if (d.team.length) team.append(...d.team.map(teamRow));
  else team.append(el('p', 'muted', project ? T('У цьому проєкті ще немає водіїв.') : T('Ще немає жодного водія. Натисни «Додати водія».')));
  left.append(th, team);
  // Стрічка дня
  const lh = el('h2', 'td-h');
  lh.append(el('span', '', T('Стрічка дня')), el('span', '', T('зараз {0}', timeFmt.format(now))));
  const tl = el('div', 'td-tl');
  let nowShown = false;
  for (const it of d.timeline) {
    if (!it.past && !nowShown) { tl.append(nowMark()); nowShown = true; }
    tl.append(tlItem(it));
  }
  if (!nowShown) tl.append(nowMark());
  if (!d.timeline.length) tl.append(el('p', 'muted td-empty', T('Сьогодні ще нічого не сталося.')));
  rightCol.append(lh, tl);
  const grid = el('div', 'td-grid');
  grid.append(left, rightCol);
  const chips = projects.length > 1 ? projectChips(projects, base, sel) : null;
  const was = view.querySelector('.td-projects')?.scrollLeft;
  view.replaceChildren(...[head, ...d.stats.special.map(specialBanner), chips, grid].filter(Boolean));
  if (chips) {
    // Гортання кнопок лишається, де було; вперше — щоб було видно вибраний проєкт (лише вбік, сторінка не стрибає)
    if (was != null) chips.scrollLeft = was;
    else {
      const on = chips.querySelector('.chip.on');
      if (on && on.offsetLeft + on.offsetWidth > chips.clientWidth) chips.scrollLeft = on.offsetLeft - 16;
    }
  }
}

// Плашка вгорі: «Сьогодні свято — Різдво» / «Сьогодні не працюємо» / «Сьогодні короткий день — до 14:00» / «Сьогодні зарплата»
function specialBanner(h) {
  const box = el('div', 'td-special k-' + h.kind);
  box.style.setProperty('--c', KINDS[h.kind].color);
  const tile = el('span', 'td-special-ico');
  tile.append(kindIcon(h.kind));
  const text = el('div');
  const title = h.kind === 'holiday' ? T('Сьогодні свято — {0}', h.title)
    : h.kind === 'closed' ? T('Сьогодні не працюємо — {0}', h.title)
      : h.kind === 'short' ? T('Сьогодні короткий день — до {0}', h.until)
        : h.kind === 'pay' ? T('Сьогодні зарплата') : T('Сьогодні аванс');
  text.append(el('b', '', title), el('small', '', [h.kind === 'short' ? h.title : '', scopeText(h), h.note || ''].filter(Boolean).join(' · ') || headText(h)));
  box.append(tile, text);
  return box;
}

// Ряд кнопок «Усі · Проєкт…» з кількістю людей на зміні
function projectChips(projects, base, sel) {
  const box = el('div', 'td-projects');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', T('Проєкт'));
  const chip = (id, name, color, on) => {
    const b = el('button', 'chip' + (sel === id ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(sel === id));
    if (color) { const dot = el('span', 'dot'); dot.style.background = color; b.append(dot); }
    b.append(name);
    b.append(el('span', 'td-cnt' + (on ? ' on' : ''), String(on)));
    b.addEventListener('click', () => pickProject(id));
    return b;
  };
  box.append(chip('', T('Усі'), null, buildToday(base).stats.onShift));
  for (const p of projects) box.append(chip(p.id, p.name, COLORS[p.color] || COLORS[0], buildToday({ ...base, project: p }).stats.onShift));
  return box;
}

function nowMark() {
  const n = el('div', 'td-now');
  n.append(el('span', 'td-now-line'), el('span', 'td-now-pill', T('ЗАРАЗ')));
  return n;
}
