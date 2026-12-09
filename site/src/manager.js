// Панель керівника: усі водії, хто зараз у дорозі, підсумки за період, Excel,
// додавання водіїв, підтвердження й закриття доступу.
import { hm, startOfDay, startOfWeek, startOfMonth } from './time.js';
import { summarizeByDriver } from './report.js';
import { kmForDriver, hasOdoOn } from './mileage-calc.js';
import { LONG_SHIFT } from './shift-edit.js';
import * as cloud from './cloud.js';
import { openProfile, refreshProfile } from './profile.js';
import { iconText } from './icons.js';
import { avatarEl } from './photo.js';
import * as feed from './feed.js';
import { T, LOCALE } from './i18n.js';
import { showInvite, inviteBox, loginOf } from './invite-ui.js';
import { changeKind, askRemove, restorePerson } from './people-ui.js';
import { isGone, removeState, restoreState, goneOf } from './people-calc.js';

const $ = (id) => document.getElementById(id);
const DAY = 24 * 3600e3;

let running = false;
let period = 'day';
let users = [];
let shifts = [];
let range = null;
let stopUsers = null, stopShifts = null, timer = null;
let mileage = [], stopMileageW = null;
let unsubFeed = null;
let role = 'manager'; // 'manager' — адміністратор, 'lead' — керівник проєкту (лише свої проєкти)
const isLead = () => role === 'lead';
const isLeadUser = () => feed.state.user?.role === 'lead';
const kmFmt = new Intl.NumberFormat(LOCALE);

const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const dateLong = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
const isoDay = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };

function computeRange() {
  const now = new Date();
  if (period === 'day') { const f = startOfDay(now); return [+f, +f + DAY]; }
  if (period === 'week') { const f = startOfWeek(now); const t = new Date(f); t.setDate(t.getDate() + 7); return [+f, +t]; }
  if (period === 'month') { const f = startOfMonth(now); const t = new Date(f); t.setMonth(t.getMonth() + 1); return [+f, +t]; }
  const f = $('pFrom').value ? startOfDay(new Date($('pFrom').value + 'T00:00')) : startOfMonth(now);
  const t = $('pTo').value ? startOfDay(new Date($('pTo').value + 'T00:00')) : startOfDay(now);
  t.setDate(t.getDate() + 1);
  return [+f, Math.max(+t, +f + DAY)];
}

function showError(e) {
  console.error(e);
  $('mErr').textContent = e?.code === 'permission-denied'
    ? T('Немає доступу. У Firebase Console у users/{твій uid} має бути role: "manager".')
    : T('Помилка: ') + (e?.message || e);
}

function subscribe() {
  stopShifts?.();
  range = computeRange();
  shifts = [];
  // Зміни, що почались до 24 год раніше, теж можуть заходити в період (нічні зміни)
  stopShifts = cloud.watchAllShifts(range[0] - DAY, range[1], (list) => { shifts = list; $('mErr').textContent = ''; render(); }, showError);
  // Кілометраж: пробіг періоду рахується до першого показника після нього — беремо з запасом
  stopMileageW?.();
  mileage = [];
  stopMileageW = cloud.watchAllMileage(range[0], range[1] + 40 * DAY, (list) => { mileage = list; render(); }, (e) => console.error(e));
  render();
}

export function startManager(profile) {
  if (running) return;
  running = true;
  role = profile?.role || 'manager';
  // Керівник проєкту: без вкладок «Кадри» й «Керівники» і без підтвердження нових користувачів
  // Керівник проєкту: без вкладки «Керівники» (кадри свого проєкту — бачить і додає)
  document.querySelector('#staffSeg [data-s=lead]').hidden = isLead();
  if (isLead() && staff() === 'lead') setStaff('drivers');
  if (!$('pFrom').value) {
    $('pFrom').value = isoDay(startOfMonth());
    $('pTo').value = isoDay(new Date());
  }
  stopUsers = cloud.watchUsers((list) => { users = list; render(); refreshProfile(); }, showError);
  unsubFeed = feed.subscribe(() => { if (running) { renderHr(); renderLeads(); } });
  subscribe();
  timer = setInterval(render, 30000);
}

export function stopManager() {
  if (!running) return;
  running = false;
  unsubFeed?.(); unsubFeed = null;
  stopUsers?.(); stopShifts?.(); stopMileageW?.(); clearInterval(timer);
  stopMileageW = null;
  stopUsers = stopShifts = null;
}

for (const b of document.querySelectorAll('#period button')) {
  b.addEventListener('click', () => {
    period = b.dataset.p;
    for (const x of document.querySelectorAll('#period button')) x.classList.toggle('on', x === b);
    $('customRange').hidden = period !== 'custom';
    if (running) subscribe();
  });
}
for (const id of ['pFrom', 'pTo']) $(id).addEventListener('change', () => { if (running) subscribe(); });

// ---------- Додати людину (запрошення посиланням) ----------
let onDriverCreated = null;

// onCreated(uid, name) — напр., щоб одразу додати нового водія до проєкту
// role: 'driver', 'emp' (працівник), 'hr' (кадровик), 'lead' (керівник проєкту)
let newRole = 'driver';
// Одразу в проєкт: керівник проєкту — у свій (вибір, якщо їх кілька); адміністратор — за бажанням
let toProject = false;
// «Хто це: водій / працівник» — коли людину додають із «Персоналу»
let pickKind = false;
export function openAddDriver(onCreated = null, title = T('Новий водій'), role = 'driver') {
  onDriverCreated = onCreated;
  newRole = role;
  const projs = feed.state.projects;
  const lead = isLeadUser();
  toProject = !onCreated && (lead || projs.length > 0);
  $('dProjLabel').hidden = !toProject || (lead && projs.length < 2);
  const opts = projs.map((p) => Object.assign(el('option', '', p.name), { value: p.id }));
  if (!lead) opts.unshift(Object.assign(el('option', '', T('— без проєкту —')), { value: '' }));
  $('dProject').replaceChildren(...opts);
  pickKind = !onCreated && (role === 'driver' || role === 'emp');
  $('dKindBox').hidden = !pickKind;
  $('dTitle').textContent = title;
  $('driverForm').reset();
  if (pickKind) setKind(role);
  $('dSubmit').disabled = false;
  $('dErr').textContent = '';
  $('driverDlg').showModal();
  $('dName').focus();
}

function setKind(k) {
  newRole = k;
  for (const b of $('dKind').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.k === k);
    b.setAttribute('aria-checked', String(b.dataset.k === k));
  }
  $('dKindHint').textContent = k === 'emp'
    ? T('Працівник бачить лише «Мій час», «Кілометраж» і «Налаштування».')
    : T('Водій бачить календар, завдання й оголошення свого проєкту.');
  $('dTitle').textContent = k === 'emp' ? T('Новий працівник') : T('Новий водій');
}
$('dKind').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (b && pickKind) setKind(b.dataset.k); });

$('addDriverBtn').addEventListener('click', () => (staff() === 'emp' ? openAddDriver(null, T('Новий працівник'), 'emp') : openAddDriver()));
$('addHrBtn').addEventListener('click', () => openAddDriver(null, T('Новий кадровик'), 'hr'));
$('addLeadBtn').addEventListener('click', () => openAddDriver(null, T('Новий керівник проєкту'), 'lead'));
$('dCancel').addEventListener('click', () => $('driverDlg').close());

$('driverForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('dName').value.trim().replace(/\s+/g, ' ');
  const email = $('dEmail').value.trim().toLowerCase();
  if (!name) { $('dErr').textContent = T('Введи ім\'я та прізвище.'); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('dErr').textContent = T('Перевір email.'); return; }
  const lead = isLeadUser();
  const picked = feed.state.projects.find((p) => p.id === $('dProject').value);
  // Керівник проєкту — завжди у свій проєкт; адміністратор — у вибраний («без проєкту» — нікуди)
  const proj = !toProject ? null : lead ? picked || feed.state.projects[0] : picked || null;
  if (toProject && lead && !proj) { $('dErr').textContent = T('Тебе ще не призначили на жоден проєкт. Попроси адміністратора.'); return; }
  $('dSubmit').disabled = true;
  $('dErr').textContent = T('Створюю запрошення…');
  try {
    const r = await cloud.createPerson(name, email, newRole);
    onDriverCreated?.(r.uid, name);
    // Одразу в проєкті: водій — у members, працівник — у emps, кадри — у hr, керівник — у leads
    if (proj) {
      const key = { emp: 'emps', hr: 'hr', lead: 'leads' }[newRole] || 'members';
      await cloud.putProject({ ...proj, [key]: [...new Set([...(proj[key] || []), r.uid])], names: { ...(proj.names || {}), [r.uid]: name.slice(0, 60) } });
    }
    $('dErr').textContent = '';
    $('driverDlg').close();
    showInvite({ name, token: r.token, login: r.login });
  } catch (err) {
    console.error(err);
    $('dErr').textContent = cloud.inviteError(err);
    $('dSubmit').disabled = false;
  }
});

// Адміністратор: водія (працівника) — у керівники проєкту. У проєктах, де людина працює,
// вона переходить зі списку водіїв / працівників у керівники цих проєктів.
async function makeLead(uid, name) {
  const projs = feed.state.projects.filter((p) => (p.members || []).includes(uid) || (p.emps || []).includes(uid));
  const text = T('Зробити «{0}» керівником проєкту? Бачитиме людей, години й кілометраж лише своїх проєктів.', name)
    + (projs.length ? T(' Керуватиме проєктами: {0}.', projs.map((p) => p.name).join(', ')) : T(' Признач проєкт у вкладці «Проєкти».'));
  if (!confirm(text)) return;
  try {
    await cloud.makeLead(uid);
    for (const p of projs) {
      await cloud.putProject({ ...p, members: p.members.filter((x) => x !== uid), emps: (p.emps || []).filter((x) => x !== uid), leads: [...new Set([...(p.leads || []), uid])] });
    }
  } catch (e) {
    showError(e);
  }
}

function setRole(uid, role, ask) {
  if (ask && !confirm(ask)) return;
  cloud.setUserRole(uid, role).catch(showError);
}

function renderPending() {
  const pending = users.filter((u) => u.role === 'pending');
  $('pendingBox').hidden = pending.length === 0;
  const ul = $('pendingList');
  ul.replaceChildren();
  for (const u of pending) {
    const li = el('li', 'pend');
    const l = el('div');
    l.append(el('div', 'dname', u.name || T('Без імені')), el('div', 'n', loginOf(u)));
    const btns = el('span', 'actions');
    const ok = el('button', 'btn small start', T('Підтвердити'));
    ok.type = 'button';
    ok.addEventListener('click', () => setRole(u.id, 'driver'));
    const no = el('button', 'btn small danger', T('Відхилити'));
    no.type = 'button';
    no.addEventListener('click', () => setRole(u.id, 'disabled', T('Відхилити {0}? Доступу не буде.', u.email)));
    btns.append(no, ok);
    li.append(l, btns);
    ul.append(li);
  }
}

const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });

// Кадри: список, проєкти, доступ
function renderHr() {
  const hr = users.filter((u) => u.kind === 'hr' && !isGone(u)).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  $('hrEmpty').hidden = hr.length > 0;
  $('hrList').replaceChildren(...hr.map((u) => {
    const off = u.role === 'disabled';
    const li = el('li', 'pend' + (off ? ' off' : ''));
    const l = el('div');
    const projs = feed.state.projects.filter((p) => (p.hr || []).includes(u.id)).map((p) => p.name);
    const nr = el('div', 'd-name-row');
    nr.append(avatarEl(u.name, u.photo, 'sm'), el('div', 'dname', u.name || T('Без імені')));
    l.append(nr, el('div', 'n', loginOf(u)));
    l.append(el('div', off ? 'badge off' : 'badge', off ? T('Доступ закрито') : projs.length ? T('Проєкти: ') + projs.join(', ') : T('Ще не додана до проєкту')));
    const inv = inviteBox(u);
    if (inv) l.append(inv);
    const b = el('button', 'btn small ' + (off ? 'start' : 'danger'), off ? T('Відкрити доступ') : T('Закрити доступ'));
    b.type = 'button';
    b.addEventListener('click', () => (off ? setRole(u.id, 'hr') : setRole(u.id, 'disabled', T('Закрити доступ для «{0}»?', u.name))));
    li.append(l, actsWithDelete(u, b));
    return li;
  }));
}

// Керівники проєктів (бачить адміністратор): список, їхні проєкти, доступ
function renderLeads() {
  const ls = users.filter((u) => u.kind === 'lead' && !isGone(u)).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  $('leadEmpty').hidden = ls.length > 0;
  $('leadList').replaceChildren(...ls.map((u) => {
    const off = u.role === 'disabled';
    const li = el('li', 'pend' + (off ? ' off' : ''));
    const l = el('div');
    const projs = feed.state.projects.filter((p) => (p.leads || []).includes(u.id)).map((p) => p.name);
    const nr = el('div', 'd-name-row');
    nr.append(avatarEl(u.name, u.photo, 'sm'), el('div', 'dname', u.name || T('Без імені')));
    l.append(nr, el('div', 'n', loginOf(u)));
    l.append(el('div', off ? 'badge off' : 'badge', off ? T('Доступ закрито') : projs.length ? T('Проєкти: ') + projs.join(', ') : T('Ще не призначено на проєкт')));
    const inv = inviteBox(u);
    if (inv) l.append(inv);
    const b = el('button', 'btn small ' + (off ? 'start' : 'danger'), off ? T('Відкрити доступ') : T('Закрити доступ'));
    b.type = 'button';
    b.addEventListener('click', () => (off ? setRole(u.id, 'lead') : setRole(u.id, 'disabled', T('Закрити доступ для «{0}»?', u.name))));
    li.append(l, actsWithDelete(u, b));
    return li;
  }));
}

// «Закрити доступ» + «Видалити» (кадри, керівники проєктів)
function actsWithDelete(u, accessBtn) {
  const acts = el('span', 'actions');
  acts.append(accessBtn);
  const st = removeState(feed.state.user, u);
  if (st) {
    const d = iconText(el('button', 'btn small danger del-btn'), 'trash', T('Видалити'));
    d.type = 'button';
    if (st === 'other-lead') { d.disabled = true; d.title = T('Людина працює й у проєкті іншого керівника — видалити її може адміністратор.'); }
    d.addEventListener('click', () => askRemove(u));
    acts.append(d);
  }
  return acts;
}

// Сторінка людини (і видаленої — історія лишається)
function openPerson(id, fallback = {}) {
  $('managerView').hidden = true;
  openProfile(
    id,
    (x) => users.find((u) => u.id === x) || fallback,
    setRole,
    () => { $('managerView').hidden = false; $('pageTitle').textContent = T('Персонал'); render(); },
  );
}

// «Видалені · N» унизу вкладки: хто, коли, хто видалив; натиснув — історія; «Повернути»
let goneOpen = false;
const goneDay = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const goneDayY = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
const goneDate = (t) => (new Date(t).getFullYear() === new Date().getFullYear() ? goneDay : goneDayY).format(t);
const goneWhen = (u) => [u.deletedAt ? T('видалено {0}', goneDate(u.deletedAt)) : '', u.deletedByName || ''].filter(Boolean).join(' · ');
function renderGone() {
  const list = goneOf(users, staff());
  $('goneBox').hidden = !list.length;
  if (!list.length) return;
  $('goneTitle').textContent = T('Видалені · {0}', list.length);
  $('goneSub').textContent = goneOpen ? T('Їхні зміни й кілометраж — у звітах і Excel') : `${list[0].name || ''} · ${goneWhen(list[0])}`;
  $('goneHead').setAttribute('aria-expanded', String(goneOpen));
  $('goneBox').classList.toggle('open', goneOpen);
  $('goneList').hidden = !goneOpen;
  if (!goneOpen) return;
  $('goneList').replaceChildren(...list.map((u) => {
    const li = el('li', 'gone-row');
    const who = el('button', 'gone-who');
    who.type = 'button';
    const txt = el('span', 'gone-name');
    txt.append(el('b', '', u.name || T('Без імені')), el('small', '', goneWhen(u)));
    who.append(avatarEl(u.name, null, 'sm'), txt);
    who.title = T('Історія змін');
    who.addEventListener('click', () => openPerson(u.id, u));
    li.append(who);
    if (restoreState(feed.state.user, u) === 'ok') {
      const r = iconText(el('button', 'btn small'), 'undo', T('Повернути в апку'));
      r.type = 'button';
      r.addEventListener('click', () => restorePerson(u));
      li.append(r);
    }
    return li;
  }));
}
$('goneHead').addEventListener('click', () => { goneOpen = !goneOpen; renderGone(); });

// Персонал: «Водії» або «Кадри» (вибір пам'ятає цей пристрій)
const STAFF_KEY = 'driver-staff-tab';
const staff = () => $('managerView').dataset.staff;
export function setStaff(s) {
  $('managerView').dataset.staff = s;
  for (const b of document.querySelectorAll('#staffSeg button')) b.classList.toggle('on', b.dataset.s === s);
  try { localStorage.setItem(STAFF_KEY, s); } catch { /* немає доступу */ }
  $('addDriverText').textContent = s === 'emp' ? T('Додати працівника') : T('Додати водія');
  $('empHint').hidden = s !== 'emp';
  if (running) render();
}
for (const b of document.querySelectorAll('#staffSeg button')) b.addEventListener('click', () => setStaff(b.dataset.s));
try { const v = localStorage.getItem(STAFF_KEY); if (['hr', 'emp', 'lead'].includes(v)) setStaff(v); } catch { /* немає доступу */ }

function render() {
  if (!running || !range) return;
  renderPending();
  renderHr();
  renderLeads();
  renderGone();
  const live = users.filter((u) => !isGone(u));
  $('cntDrivers').textContent = live.filter((u) => (u.role === 'driver' || u.role === 'disabled') && !u.kind).length || '';
  $('cntEmp').textContent = live.filter((u) => u.kind === 'emp').length || '';
  $('cntHr').textContent = live.filter((u) => u.kind === 'hr').length || '';
  $('cntLead').textContent = live.filter((u) => u.kind === 'lead').length || '';
  const now = Date.now();
  // «Водії» — водії фірми (і хто має зміни без профілю); «Працівники» — на своїх авто
  const emp = staff() === 'emp';
  // Видалені — лише в «Видалених» унизу (їхні зміни — у звітах)
  const rows = summarizeByDriver(shifts, users, range[0], range[1], now).filter((r) => r.role !== 'deleted' && (r.kind === 'emp') === emp);
  const list = $('drivers');
  list.replaceChildren();
  $('mEmpty').hidden = rows.length > 0;
  $('mEmpty').textContent = emp ? T('Ще немає жодного працівника. Натисни «Додати працівника».') : T('Ще немає жодного водія. Натисни «Додати водія».');

  const onShift = rows.filter((r) => r.active).length;
  const total = rows.reduce((a, r) => a + r.total, 0);
  const periodLabel = period === 'custom'
    ? `${dateLong.format(range[0])} – ${dateLong.format(range[1] - 1)}`
    : { day: T('сьогодні'), week: T('цей тиждень'), month: T('цей місяць') }[period];
  $('mSummary').textContent = T('{0}: {1} · у дорозі зараз: {2}', periodLabel, hm(total), onShift);

  for (const r of rows) {
    const off = r.role === 'disabled';
    const li = el('li', 'driver card' + (off ? ' off' : ''));
    const head = el('div', 'row');
    const left = el('div', 'd-left');
    const nameRow = el('div', 'd-name-row');
    nameRow.append(avatarEl(r.name, users.find((u) => u.id === r.uid)?.photo, 'sm'), el('div', 'dname', r.name));
    left.append(nameRow);
    // Запрошено, але ще не увійшов — плашка й «Надіслати ще раз» / «Скасувати»
    const inv = inviteBox(users.find((u) => u.id === r.uid));
    if (inv) left.append(inv);
    let status = T('Не на зміні'), cls = 'badge';
    if (off) {
      status = T('Доступ закрито'); cls = 'badge off';
    } else if (r.active) {
      status = r.onBreak ? T('Перерва · з {0}', timeFmt.format(r.active.start)) : T('● У дорозі з {0}', timeFmt.format(r.active.start));
      cls = 'badge ' + (r.onBreak ? 'pause' : 'on');
    }
    const badge = el('div', cls, status);
    if (r.active && r.onBreak) iconText(badge, 'coffee', status);
    if (!inv) left.append(badge); // запрошений ще не входив — «Не на зміні» зайве
    // Зміна триває підозріло довго — мабуть, забув натиснути «Закінчити»
    if (!off && r.active && now - r.active.start > LONG_SHIFT) {
      left.append(iconText(el('div', 'badge warn ih'), 'warn', T('{0} год без зупинки — забув закінчити?', Math.floor((now - r.active.start) / 3600e3))));
    }
    // Сьогодні працював, а кілометраж на початок дня не вписав
    const today = +startOfDay(now);
    if (!off && today >= range[0] && today < range[1]
      && shifts.some((s) => s.uid === r.uid && (s.start >= today || s.end == null))
      && !hasOdoOn(mileage.filter((e) => e.uid === r.uid), today)) {
      left.append(iconText(el('div', 'badge warn ih'), 'gauge', T('Км за сьогодні не вписано')));
    }
    const right = el('div', 'dtotal');
    right.append(el('b', '', hm(r.total)), el('span', 'muted', T('{0} змін(и)', r.count)));
    const mine = mileage.filter((e) => e.uid === r.uid);
    if (mine.length) right.append(iconText(el('span', 'dkm'), 'car', T('{0} км', kmFmt.format(kmForDriver(mileage, r.uid, range[0], range[1])))));
    head.append(left, right);
    li.append(head);

    // Тип: водій ↔ працівник — прямо зі списку
    if (r.role === 'driver' || r.role === 'disabled') {
      const toEmp = r.kind !== 'emp';
      const kb = el('button', 'btn small kind-btn', toEmp ? T('→ у працівники') : T('→ у водії'));
      kb.type = 'button';
      kb.title = toEmp ? T('Зробити працівником (свій час і кілометраж, без календаря)') : T('Зробити водієм (календар, завдання, оголошення проєктів)');
      kb.addEventListener('click', (ev) => { ev.stopPropagation(); changeKind(r.uid, r.name, toEmp ? 'emp' : ''); });
      kb.addEventListener('keydown', (ev) => ev.stopPropagation());
      const acts = el('div', 'kind-acts');
      acts.append(kb);
      // У керівники проєкту — лише адміністратор
      if (!isLead() && r.role === 'driver' && users.some((u) => u.id === r.uid)) {
        const lb = el('button', 'btn small kind-btn lead-btn', T('→ у керівники'));
        lb.type = 'button';
        lb.title = T('Зробити керівником проєкту (веде лише свої проєкти)');
        lb.addEventListener('click', (ev) => { ev.stopPropagation(); makeLead(r.uid, r.name); });
        lb.addEventListener('keydown', (ev) => ev.stopPropagation());
        acts.append(lb);
      }
      left.append(acts);
    }
    li.append(el('span', 'chev', '›'));
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.setAttribute('aria-label', T('Відкрити сторінку водія {0}', r.name));
    const openIt = () => openPerson(r.uid, { name: r.name, email: r.email, role: r.role });
    li.addEventListener('click', openIt);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } });
    list.append(li);
  }
}
