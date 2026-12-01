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

$('mExportBtn').addEventListener('click', async () => {
  if (!range) return;
  const { exportTeam } = await import('./export.js');
  const label = period === 'custom'
    ? `${dateLong.format(range[0])} – ${dateLong.format(range[1] - 1)}`
    : { day: T('сьогодні'), week: T('цей тиждень'), month: T('цей місяць') }[period];
  exportTeam(shifts, users, range[0], range[1], label, mileage);
});

// ---------- Додати водія ----------
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');

function genPassword() {
  // Без схожих символів (0/O, 1/l/I), щоб легко продиктувати
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const rnd = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(rnd, (n) => abc[n % abc.length]).join('');
}

let onDriverCreated = null;

// onCreated(uid, name) — напр., щоб одразу додати нового водія до проєкту
// role: 'driver' або 'hr' (кадровик)
let newRole = 'driver';
// Керівник проєкту додає людину одразу у свій проєкт (вибір проєкту, якщо їх кілька)
let toProject = false;
export function openAddDriver(onCreated = null, title = T('Новий водій'), role = 'driver') {
  onDriverCreated = onCreated;
  newRole = role;
  const projs = feed.state.projects;
  toProject = isLeadUser() && !onCreated;
  $('dProjLabel').hidden = !toProject || projs.length < 2;
  $('dProject').replaceChildren(...projs.map((p) => Object.assign(el('option', '', p.name), { value: p.id })));
  $('dTitle').textContent = title;
  $('driverForm').reset();
  $('dPass').value = genPassword();
  $('dFields').hidden = false;
  $('dDone').hidden = true;
  $('dSubmit').hidden = false;
  $('dSubmit').disabled = false;
  $('dErr').textContent = '';
  $('driverDlg').showModal();
  $('dName').focus();
}

$('addDriverBtn').addEventListener('click', () => (staff() === 'emp' ? openAddDriver(null, T('Новий працівник'), 'emp') : openAddDriver()));
$('addHrBtn').addEventListener('click', () => openAddDriver(null, T('Новий кадровик'), 'hr'));
$('addLeadBtn').addEventListener('click', () => openAddDriver(null, T('Новий керівник проєкту'), 'lead'));
$('dGen').addEventListener('click', () => { $('dPass').value = genPassword(); });
$('dCancel').addEventListener('click', () => $('driverDlg').close());
$('dCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('dCreds').textContent);
    $('dCopy').textContent = T('Скопійовано ✓');
  } catch {
    $('dCopy').textContent = T('Виділи текст і скопіюй вручну');
  }
});

$('driverForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('dName').value.trim();
  const email = $('dEmail').value.trim().toLowerCase();
  const pass = $('dPass').value.trim();
  if (!name) { $('dErr').textContent = T('Введи ім\'я та прізвище.'); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('dErr').textContent = T('Перевір email.'); return; }
  if (pass.length < 6) { $('dErr').textContent = T('Пароль — щонайменше 6 символів.'); return; }
  const proj = toProject ? feed.state.projects.find((p) => p.id === $('dProject').value) || feed.state.projects[0] : null;
  if (toProject && !proj) { $('dErr').textContent = T('Тебе ще не призначили на жоден проєкт. Попроси адміністратора.'); return; }
  $('dSubmit').disabled = true;
  $('dErr').textContent = T('Додаю…');
  try {
    const uid = await cloud.createDriver(name, email, pass, newRole);
    $('dDoneText').textContent = newRole === 'lead' ? T('Керівника проєкту додано. Передай дані для входу й признач його на проєкт у вкладці «Проєкти»:')
      : newRole === 'hr' ? T('Кадровика додано. Передай дані для входу:')
      : newRole === 'emp' ? T('Працівника додано. Передай йому дані для входу:') : T('Водія додано. Передай йому дані для входу:');
    onDriverCreated?.(uid, name);
    // Керівник проєкту: людина одразу в його проєкті (водій — у members, працівник — у emps)
    if (proj) {
      const key = { emp: 'emps', hr: 'hr' }[newRole] || 'members';
      await cloud.putProject({ ...proj, [key]: [...new Set([...(proj[key] || []), uid])], names: { ...(proj.names || {}), [uid]: name.slice(0, 60) } });
    }
    $('dErr').textContent = '';
    $('dCreds').textContent = T('Driver-Aps\n{0}\nEmail: {1}\nПароль: {2}', APP_URL, email, pass);
    $('dCopy').textContent = T('Скопіювати');
    $('dFields').hidden = true;
    $('dDone').hidden = false;
    $('dSubmit').hidden = true;
  } catch (err) {
    console.error(err);
    $('dErr').textContent = err?.code?.startsWith('auth/') ? cloud.authError(err) : T('Помилка: ') + (err?.message || err);
    $('dSubmit').disabled = false;
  }
});

// Змінити тип: водій ↔ працівник. Проєкти переносимо: водій — у members (календар, оголошення),
// працівник — у emps (лише у списку проєкту)
async function changeKind(uid, name, kind) {
  const text = kind === 'emp'
    ? T('Зробити «{0}» працівником? Бачитиме лише «Мій час», «Кілометраж» і «Налаштування»; календаря й оголошень проєктів не буде. У проєктах — у списку «Працівники».', name)
    : T('Зробити «{0}» водієм? Бачитиме календар, завдання й оголошення своїх проєктів.', name);
  if (!confirm(text)) return;
  try {
    await cloud.setUserKind(uid, kind);
    for (const p of feed.state.projects) {
      const inM = (p.members || []).includes(uid), inE = (p.emps || []).includes(uid);
      if (kind === 'emp' && inM) await cloud.putProject({ ...p, members: p.members.filter((x) => x !== uid), emps: [...new Set([...(p.emps || []), uid])] });
      if (!kind && inE) await cloud.putProject({ ...p, emps: p.emps.filter((x) => x !== uid), members: [...new Set([...(p.members || []), uid])] });
    }
  } catch (e) {
    showError(e);
  }
}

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
    l.append(el('div', 'dname', u.name || T('Без імені')), el('div', 'n', u.email || ''));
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
  const hr = users.filter((u) => u.kind === 'hr').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  $('hrEmpty').hidden = hr.length > 0;
  $('hrList').replaceChildren(...hr.map((u) => {
    const off = u.role === 'disabled';
    const li = el('li', 'pend' + (off ? ' off' : ''));
    const l = el('div');
    const projs = feed.state.projects.filter((p) => (p.hr || []).includes(u.id)).map((p) => p.name);
    const nr = el('div', 'd-name-row');
    nr.append(avatarEl(u.name, u.photo, 'sm'), el('div', 'dname', u.name || T('Без імені')));
    l.append(nr, el('div', 'n', u.email || ''));
    l.append(el('div', off ? 'badge off' : 'badge', off ? T('Доступ закрито') : projs.length ? T('Проєкти: ') + projs.join(', ') : T('Ще не додана до проєкту')));
    const b = el('button', 'btn small ' + (off ? 'start' : 'danger'), off ? T('Відкрити доступ') : T('Закрити доступ'));
    b.type = 'button';
    b.addEventListener('click', () => (off ? setRole(u.id, 'hr') : setRole(u.id, 'disabled', T('Закрити доступ для «{0}»?', u.name))));
    li.append(l, b);
    return li;
  }));
}

// Керівники проєктів (бачить адміністратор): список, їхні проєкти, доступ
function renderLeads() {
  const ls = users.filter((u) => u.kind === 'lead').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  $('leadEmpty').hidden = ls.length > 0;
  $('leadList').replaceChildren(...ls.map((u) => {
    const off = u.role === 'disabled';
    const li = el('li', 'pend' + (off ? ' off' : ''));
    const l = el('div');
    const projs = feed.state.projects.filter((p) => (p.leads || []).includes(u.id)).map((p) => p.name);
    const nr = el('div', 'd-name-row');
    nr.append(avatarEl(u.name, u.photo, 'sm'), el('div', 'dname', u.name || T('Без імені')));
    l.append(nr, el('div', 'n', u.email || ''));
    l.append(el('div', off ? 'badge off' : 'badge', off ? T('Доступ закрито') : projs.length ? T('Проєкти: ') + projs.join(', ') : T('Ще не призначено на проєкт')));
    const b = el('button', 'btn small ' + (off ? 'start' : 'danger'), off ? T('Відкрити доступ') : T('Закрити доступ'));
    b.type = 'button';
    b.addEventListener('click', () => (off ? setRole(u.id, 'lead') : setRole(u.id, 'disabled', T('Закрити доступ для «{0}»?', u.name))));
    li.append(l, b);
    return li;
  }));
}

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
  $('cntDrivers').textContent = users.filter((u) => (u.role === 'driver' || u.role === 'disabled') && !u.kind).length || '';
  $('cntEmp').textContent = users.filter((u) => u.kind === 'emp').length || '';
  $('cntHr').textContent = users.filter((u) => u.kind === 'hr').length || '';
  $('cntLead').textContent = users.filter((u) => u.kind === 'lead').length || '';
  const now = Date.now();
  // «Водії» — водії фірми (і хто має зміни без профілю); «Працівники» — на своїх авто
  const emp = staff() === 'emp';
  const rows = summarizeByDriver(shifts, users, range[0], range[1], now).filter((r) => (r.kind === 'emp') === emp);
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
    let status = T('Не на зміні'), cls = 'badge';
    if (off) {
      status = T('Доступ закрито'); cls = 'badge off';
    } else if (r.active) {
      status = r.onBreak ? T('Перерва · з {0}', timeFmt.format(r.active.start)) : T('● У дорозі з {0}', timeFmt.format(r.active.start));
      cls = 'badge ' + (r.onBreak ? 'pause' : 'on');
    }
    const badge = el('div', cls, status);
    if (r.active && r.onBreak) iconText(badge, 'coffee', status);
    left.append(badge);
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
    const openIt = () => {
      $('managerView').hidden = true;
      openProfile(
        r.uid,
        (id) => users.find((u) => u.id === id) || { name: r.name, email: r.email, role: r.role },
        setRole,
        () => { $('managerView').hidden = false; $('pageTitle').textContent = T('Персонал'); render(); },
      );
    };
    li.addEventListener('click', openIt);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } });
    list.append(li);
  }
}
