// Вкладка «Проєкти».
//   Керівник: створити проєкт, одразу додати до нього нових або наявних водіїв і кадровиків,
//             змінити, видалити.
//   Кадри:    лише перегляд своїх проєктів — хто з водіїв на проєкті (лише імена).
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { dayKey } from './mileage-calc.js';
import { COLORS, nextColor } from './calendar-calc.js';
import { openAddDriver } from './manager.js';
import { iconText } from './icons.js';
import { plate } from './cars.js';
import { T } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let projects = [], users = [], events = [], cars = [], role = '';
let unsub = null;
let editing = null, color = 0;
let extra = new Map(); // нові водії, створені з діалогу проєкту (ще не в списку users)

const nameOf = (uid, p) => users.find((u) => u.id === uid)?.name || extra.get(uid) || p?.names?.[uid] || '';
const byName = (a, b) => (a.role === 'disabled') - (b.role === 'disabled') || (a.name || '').localeCompare(b.name || '', 'uk');
const drivers = () => users.filter((u) => (u.role === 'driver' || u.role === 'disabled') && !u.kind).sort(byName);
const hrStaff = () => users.filter((u) => u.kind === 'hr' && u.role !== 'deleted').sort(byName);
const empStaff = () => users.filter((u) => u.kind === 'emp' && u.role !== 'deleted').sort(byName);
// Працівники проєкту — окремо (emps): лише у списку проєкту, без календаря й оголошень проєкту
// (календар, завдання й оголошення проєкту — лише для водіїв і кадрів у members / hr)
const empIds = (p) => new Set(p.emps || []);
const leadStaff = () => users.filter((u) => u.kind === 'lead' && u.role !== 'deleted').sort(byName);
const isManager = () => role === 'manager';
// Керівник проєкту: свої проєкти — склад водіїв і працівників (назву, кадри й керівників змінює адміністратор)
const isLead = () => role === 'lead';
const canEdit = () => isManager() || isLead();

function showError(e) {
  console.error(e);
  $('projErr').textContent = e?.code === 'permission-denied'
    ? T('⚠ Немає доступу. Онови правила Firestore (site/firestore.rules) у Firebase Console.')
    : T('⚠ Помилка: ') + (e?.message || e);
}

export function startProjects() {
  unsub?.();
  $('projErr').textContent = '';
  unsub = feed.subscribe((st) => {
    projects = st.projects; users = st.users; events = st.events; cars = st.cars || []; role = st.user?.role || '';
    if (st.error) showError(st.error);
    render();
  });
}
export function stopProjects() {
  unsub?.(); unsub = null;
  $('projDlg').open && $('projDlg').close();
}

async function save(p) {
  const names = Object.fromEntries([...p.members, ...(p.hr || []), ...(p.emps || []), ...(p.leads || [])].map((uid) => [uid, nameOf(uid, p).slice(0, 60)]));
  if (!isLead()) return cloud.putProject({ ...p, names }).catch(showError);
  // Керівник проєкту: правила бази дозволяють додавати людей по одному — зберігаємо кроками
  const old = projects.find((x) => x.id === p.id);
  if (!old) return;
  const has = (list, u) => (list || []).includes(u);
  let cur = { ...old, names, members: old.members.filter((u) => has(p.members, u)), emps: (old.emps || []).filter((u) => has(p.emps, u)), hr: (old.hr || []).filter((u) => has(p.hr, u)) };
  try {
    await cloud.putProject(cur); // спершу — хто вибув
    for (const u of p.members.filter((x) => !has(cur.members, x))) {
      cur = { ...cur, members: [...cur.members, u] };
      await cloud.putProject(cur);
    }
    for (const u of (p.emps || []).filter((x) => !has(cur.emps, x))) {
      cur = { ...cur, emps: [...cur.emps, u] };
      await cloud.putProject(cur);
    }
    for (const u of (p.hr || []).filter((x) => !has(cur.hr, x))) {
      cur = { ...cur, hr: [...cur.hr, u] };
      await cloud.putProject(cur);
    }
  } catch (e) { showError(e); }
}

function render() {
  if ($('projectsView').hidden) return;
  const today = dayKey(Date.now());
  $('projAdd').hidden = !isManager(); // нові проєкти — лише адміністратор
  const list = $('projList');
  list.replaceChildren();
  for (const p of projects) {
    const li = el('li', 'card driver proj');
    li.dataset.pid = p.id;
    li.style.setProperty('--c', COLORS[p.color] || COLORS[0]);
    li.tabIndex = 0;
    const head = el('div', 'proj-head');
    head.append(el('span', 'proj-dot'), el('b', 'dname', p.name));
    li.append(head);
    // Водії проєкту — «чипами»; імена актуальні з профілів
    // Водії — так само, як «Кадри» і «Машини»: підпис і чипи
    const team = el('div', 'proj-team proj-drv');
    team.append(iconText(el('span', 'muted small-text ih'), 'users', T('Водії:')));
    const es = empIds(p);
    const drv = (p.members || []).filter((uid) => !es.has(uid));
    for (const uid of drv) {
      const off = users.find((u) => u.id === uid)?.role === 'disabled';
      team.append(el('span', 'pchip' + (off ? ' off' : ''), nameOf(uid, p) || '…'));
    }
    if (!drv.length) team.append(el('span', 'muted small-text', T('Водіїв ще не додано')));
    li.append(team);
    if (es.size) {
      const er = el('div', 'proj-team proj-emp');
      er.append(iconText(el('span', 'muted small-text ih'), 'user', T('Працівники:')));
      for (const uid of p.emps) {
        const off = users.find((u) => u.id === uid)?.role === 'disabled';
        er.append(el('span', 'pchip emp' + (off ? ' off' : ''), nameOf(uid, p) || '…'));
      }
      li.append(er);
    }
    if (p.leads?.length) {
      const ld = el('div', 'proj-team proj-lead');
      ld.append(iconText(el('span', 'muted small-text ih'), 'userCheck', T('Керівники:')));
      for (const uid of p.leads) ld.append(el('span', 'pchip lead', nameOf(uid, p) || '…'));
      li.append(ld);
    }
    if (p.hr?.length) {
      const hr = el('div', 'proj-team proj-hr');
      hr.append(iconText(el('span', 'muted small-text ih'), 'idcard', T('Кадри:')));
      for (const uid of p.hr) hr.append(el('span', 'pchip hr', nameOf(uid, p) || '…'));
      li.append(hr);
    }
    // Машини проєкту (бачить керівник)
    const pc = cars.filter((c) => c.project === p.id).sort((a, b) => a.plate.localeCompare(b.plate));
    if (pc.length) {
      const row = el('div', 'proj-cars');
      row.append(iconText(el('span', 'muted small-text ih'), 'car', T('Машини:')));
      for (const c of pc) row.append(plate(c.plate));
      li.append(row);
    }
    const ahead = events.filter((e) => e.project === p.id && e.date >= today).length;
    const foot = el('div', 'row proj-foot');
    foot.append(iconText(el('span', 'badge ih'), 'calendar', ahead ? T('Подій попереду: {0}', ahead) : T('Подій попереду немає')));
    const add = iconText(el('button', 'btn small'), 'userPlus', T('Водій'));
    add.type = 'button';
    add.title = T('Створити нового водія одразу в цьому проєкті');
    add.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openAddDriver((uid, name) => {
        extra.set(uid, name);
        save({ ...p, members: [...new Set([...(p.members || []), uid])] });
      }, T('Новий водій · {0}', p.name));
    });
    if (canEdit()) foot.append(add);
    li.append(foot);
    if (!canEdit()) { li.classList.add('static'); list.append(li); continue; }
    li.addEventListener('click', () => openProject(p));
    li.addEventListener('keydown', (k) => { if (k.key === 'Enter' && k.target === li) openProject(p); });
    list.append(li);
  }
  $('projEmpty').hidden = projects.length > 0;
  $('projEmptyText').textContent = isManager()
    ? T('Ще немає жодного проєкту. Створи перший — наприклад, «Струмет», — і додай до нього водіїв.')
    : T('Тебе ще не додано до жодного проєкту. Попроси керівника.');
  showFocus();
}

// З пошуку в бічному меню: прокрутити до проєкту й коротко підсвітити (коли картка вже намальована)
let focusId = null;
export function focusProject(id) {
  focusId = id;
  showFocus();
}
function showFocus() {
  if (!focusId) return;
  const li = $('projList').querySelector(`[data-pid="${CSS.escape(focusId)}"]`);
  if (!li) return;
  focusId = null;
  li.scrollIntoView({ block: 'center', behavior: 'smooth' });
  li.classList.add('found');
  setTimeout(() => li.classList.remove('found'), 1800);
}

// ---------- Діалог проєкту ----------
function renderSwatches() {
  const box = $('projColors');
  box.replaceChildren(...COLORS.map((c, i) => {
    const b = el('button', 'sw' + (i === color ? ' on' : ''));
    b.type = 'button';
    b.style.background = c;
    b.setAttribute('aria-label', T('Колір {0}', i + 1));
    b.addEventListener('click', () => { color = i; renderSwatches(); });
    return b;
  }));
}

function driverRow(uid, name, checked, off) {
  const lab = el('label', 'check');
  const cb = Object.assign(el('input'), { type: 'checkbox', value: uid, checked });
  lab.append(cb, el('span', '', name));
  if (off) lab.append(el('small', 'muted', T(' (доступ закрито)')));
  return lab;
}

function openProject(p) {
  editing = p || null;
  color = p ? p.color : nextColor(projects);
  $('projTitle').textContent = p ? T('Проєкт') : T('Новий проєкт');
  $('projName').value = p?.name || '';
  renderSwatches();
  // Керівник проєкту: назва й колір — лише для перегляду; керівників не бачить (кадри — веде сам)
  $('projName').disabled = isLead();
  $('projColors').classList.toggle('locked', isLead());

  $('projLeadsBox').hidden = isLead();
  const ls = leadStaff();
  $('projLeads').replaceChildren(...ls.map((u) => driverRow(u.id, u.name || u.email, !!p?.leads?.includes(u.id), u.role === 'disabled')));
  $('projNoLeads').hidden = ls.length > 0;
  const box = $('projDrivers');
  const ds = drivers();
  box.replaceChildren(...ds.map((u) => driverRow(u.id, u.name || u.email, !!p?.members?.includes(u.id), u.role === 'disabled')));
  $('projNoDrivers').hidden = ds.length > 0;
  const hs = hrStaff();
  $('projHr').replaceChildren(...hs.map((u) => driverRow(u.id, u.name || u.email, !!p?.hr?.includes(u.id), u.role === 'disabled')));
  $('projNoHr').hidden = hs.length > 0;
  const em = empStaff();
  $('projEmps').replaceChildren(...em.map((u) => driverRow(u.id, u.name || u.email, !!p?.emps?.includes(u.id), u.role === 'disabled')));
  $('projNoEmps').hidden = em.length > 0;
  $('projDel').hidden = !p || !isManager();
  $('projDlgErr').textContent = '';
  $('projDlg').showModal();
  if (!p) $('projName').focus();
}

$('projAdd').addEventListener('click', () => openProject(null));
$('projCancel').addEventListener('click', () => $('projDlg').close());

// Створити нового водія прямо з проєкту — він одразу з галочкою
$('projNewDriver').addEventListener('click', () => {
  const pname = $('projName').value.trim();
  openAddDriver((uid, name) => {
    extra.set(uid, name);
    $('projDrivers').prepend(driverRow(uid, name, true, false));
    $('projNoDrivers').hidden = true;
  }, pname ? T('Новий водій · {0}', pname) : T('Новий водій'));
});

// Новий кадровик прямо з проєкту
$('projNewHr').addEventListener('click', () => {
  openAddDriver((uid, name) => {
    extra.set(uid, name);
    $('projHr').prepend(driverRow(uid, name, true, false));
    $('projNoHr').hidden = true;
  }, T('Новий кадровик'), 'hr');
});

// Новий працівник прямо з проєкту
$('projNewEmp').addEventListener('click', () => {
  openAddDriver((uid, name) => {
    extra.set(uid, name);
    $('projEmps').prepend(driverRow(uid, name, true, false));
    $('projNoEmps').hidden = true;
  }, T('Новий працівник'), 'emp');
});

// Новий керівник проєкту (лише адміністратор)
$('projNewLead').addEventListener('click', () => {
  openAddDriver((uid, name) => {
    extra.set(uid, name);
    $('projLeads').prepend(driverRow(uid, name, true, false));
    $('projNoLeads').hidden = true;
  }, T('Новий керівник проєкту'), 'lead');
});

$('projDel').addEventListener('click', async () => {
  if (!editing) return;
  const n = events.filter((e) => e.project === editing.id).length;
  if (!confirm(T('Видалити проєкт «{0}»{1}? Водії залишаться у фірмі. Це не можна скасувати.', editing.name, n ? T(' і всі його події ({0})', n) : ''))) return;
  const id = editing.id;
  $('projDlg').close();
  cloud.removeProject(id).catch(showError);
});

$('projForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = $('projName').value.trim().replace(/\s+/g, ' ');
  if (!name) { $('projDlgErr').textContent = T('Напиши назву проєкту.'); return; }
  if (projects.some((p) => p.id !== editing?.id && p.name.toLowerCase() === name.toLowerCase())) {
    $('projDlgErr').textContent = T('Проєкт з такою назвою вже є.'); return;
  }
  const members = [...new Set([...$('projDrivers').querySelectorAll('input:checked')].map((c) => c.value))];
  const hr = [...new Set([...$('projHr').querySelectorAll('input:checked')].map((c) => c.value))];
  const emps = [...new Set([...$('projEmps').querySelectorAll('input:checked')].map((c) => c.value))];
  const leads = [...new Set([...$('projLeads').querySelectorAll('input:checked')].map((c) => c.value))];
  if (isLead()) {
    save({ ...editing, members, emps, hr });
  } else {
    save({ id: editing?.id || newId(), name, members, hr, emps, leads, color, createdAt: editing?.createdAt || Date.now() });
  }
  $('projDlg').close();
});
