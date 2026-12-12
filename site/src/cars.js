// Вкладка «Машини» (керівник) і картка «Моя машина» у водія (вкладка «Кілометраж»).
// Номер, модель, хто їздить, страховка, техогляд, наступне ТО — з нагадуваннями.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { carKm, driverCar, carState, carStateCounts, carUsable, CAR_STATES } from './car-calc.js';
import { avatarEl } from './photo.js';
import { iconText } from './icons.js';
import { COLORS } from './calendar-calc.js';
import { T, LOCALE } from './i18n.js';
import { toast } from './people-ui.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const num = new Intl.NumberFormat(LOCALE);
const shortFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const DAY = 86400000;

let st = feed.state, unsub = null, stopKm = null, kmEntries = [], editing = null;
let filter = ''; // '' — усі, pid — проєкт, '-' — без проєкту
let lead = false; // керівник проєкту: лише машини своїх проєктів, і машина — завжди в проєкті
// Машини, якими керує цей користувач
const myCarsList = () => (lead ? st.cars.filter((c) => st.projects.some((p) => p.id === c.project)) : st.cars);

const drivers = () => st.users.filter((u) => u.role === 'driver' && u.kind !== 'hr').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
// Кого можна закріпити за машиною: водії й працівники, а ще керівники проєктів (вони теж їздять службовими).
// Керівник проєкту бачить керівників своїх проєктів (і себе) — імена з проєкту; адміністратор — усіх
function driverChoices() {
  const out = new Map(drivers().map((u) => [u.id, (u.name || u.email) + (u.kind === 'emp' ? T(' · працівник') : '')]));
  const leadName = (id) => {
    const u = st.users.find((x) => x.id === id);
    if (u?.role === 'deleted' || u?.role === 'disabled') return null;
    return u?.name || st.projects.map((p) => p.names?.[id]).find(Boolean) || (id === st.user?.uid ? st.user.name : null);
  };
  const ids = new Set([...st.projects.flatMap((p) => p.leads || []),
    ...st.users.filter((u) => u.kind === 'lead' && u.role === 'lead').map((u) => u.id), ...(lead && st.user ? [st.user.uid] : [])]);
  for (const id of ids) {
    const n = !out.has(id) && leadName(id);
    if (n) out.set(id, n + T(' · керівник проєкту'));
  }
  return [...out].sort((a, b) => a[1].localeCompare(b[1], 'uk'));
}
// Ім'я того, хто закріплений (і для керівника проєкту, який не бачить профілів інших керівників)
const nameOfDriver = (id) => st.users.find((x) => x.id === id)?.name || st.projects.map((p) => p.names?.[id]).find(Boolean)
  || (id === st.user?.uid ? st.user.name : '');

// Натиснув на номер — скопіювати «НОМЕР — хто на ній» (нікого — лише номер)
async function copyCar(c, who) {
  const text = who.length ? `${c.plate} — ${who.join(', ')}` : c.plate;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    try { document.execCommand('copy'); } catch { /* не вийшло */ }
    t.remove();
  }
  toast(T('Скопійовано'), text);
}
const kmOf = (c) => carKm(kmEntries, c);

// ---------- Статус машини (див. car-calc.js) ----------
export const ST_NAME = { active: T('Їздить'), idle: T('Чекає водія'), broken: T('Зламана'), gone: T('Віддана') };
export const ST_MANY = { active: T('їздять'), idle: T('чекають'), broken: T('ремонт'), gone: T('віддані') };
const sinceFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const logFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit' });
const keyDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
let stFilter = ''; // '' — усі статуси, інакше лише такі машини
// «Машини» з «Сьогодні»: одразу лише машини з цим статусом
export function showCarState(s) { stFilter = CAR_STATES.includes(s) ? s : ''; filter = ''; }
const stDot = () => el('span', 'st-dot');
// Хто і коли поставив статус: «з 09.12, 14:20 · Денис»
function stSince(t) {
  if (!t?.at) return '';
  return [T('з {0}', sinceFmt.format(t.at)), t.byName].filter(Boolean).join(' · ');
}
// Рядок під статусом: що сталося / куди віддали (і до якого дня)
function stNote(c) {
  const t = c.st, s = carState(c);
  if (!t || !['broken', 'gone'].includes(s)) return null;
  const text = [t.note, s === 'gone' && t.until ? T('до {0}', dayFmt.format(keyDate(t.until))) : ''].filter(Boolean).join(' · ');
  if (!text) return null;
  return iconText(el('p', 'st-note'), s === 'broken' ? 'wrench' : 'out', text);
}
// Лічильники в один рядок: «● 1 їздять · ● 2 чекають · …» (нулі не показуємо)
function renderStates(cars) {
  const box = $('carStates');
  const n = carStateCounts(cars);
  const shown = CAR_STATES.filter((x) => n[x]);
  box.hidden = cars.length < 1;
  if (stFilter && !n[stFilter]) stFilter = '';
  box.replaceChildren(...shown.map((x) => {
    const b = el('button', 'st-' + x + (stFilter === x ? ' on' : ''));
    b.type = 'button';
    b.append(stDot(), el('b', '', String(n[x])), el('small', '', ST_MANY[x]));
    b.setAttribute('aria-pressed', String(stFilter === x));
    b.addEventListener('click', () => { stFilter = stFilter === x ? '' : x; render(); });
    return b;
  }));
}

function showError(e) {
  console.error(e);
  $('carErr').textContent = e?.code === 'permission-denied'
    ? T('⚠ Немає доступу. Онови апку (правила бази оновлюються разом з нею).')
    : T('⚠ Помилка: ') + (e?.message || e);
}

// ---------- Керівник: вкладка «Машини» ----------
export function startCars(profile) {
  stopCars();
  lead = profile?.role === 'lead';
  $('carErr').textContent = '';
  // Пробіг: останні показники водіїв за 120 днів
  stopKm = cloud.watchAllMileage(Date.now() - 120 * DAY, Date.now() + DAY, (list) => { kmEntries = list; render(); }, (e) => console.error(e));
  unsub = feed.subscribe((s) => { st = s; render(); });
}
export function stopCars() {
  unsub?.(); unsub = null;
  stopKm?.(); stopKm = null;
  if ($('carDlg').open) $('carDlg').close();
}

// Номерний знак (білий, із синьою смужкою PL)
export function plate(text) {
  const p = el('span', 'plate');
  p.append(el('span', 'plate-ua', 'PL'), el('b', '', text));
  return p;
}

const projOf = (c) => (c.project ? st.projects.find((p) => p.id === c.project) : null);

// Фільтр угорі: Усі · Струмет · Млешна · Без проєкту
function renderFilter() {
  const box = $('carFilter');
  const used = new Set(myCarsList().map((c) => c.project || '-'));
  const chip = (id, name, color, n) => {
    const b = el('button', 'chip' + (filter === id ? ' on' : ''));
    b.type = 'button';
    if (color) { const dot = el('span', 'dot'); dot.style.background = color; b.append(dot); }
    b.append(name + (n != null ? ` · ${n}` : ''));
    b.addEventListener('click', () => { filter = id; render(); });
    return b;
  };
  const chips = [chip('', T('Усі'), null, myCarsList().length)];
  for (const p of st.projects) if (used.has(p.id)) chips.push(chip(p.id, p.name, COLORS[p.color] || COLORS[0], myCarsList().filter((c) => c.project === p.id).length));
  if (used.has('-') && used.size > 1) chips.push(chip('-', T('Без проєкту'), null, myCarsList().filter((c) => !c.project).length));
  box.replaceChildren(...chips);
  box.hidden = myCarsList().length < 2 || used.size < 2;
  if (box.hidden) filter = '';
}

function render() {
  if ($('carsView').hidden) return;
  renderFilter();
  const inProj = myCarsList().filter((c) => !filter || (filter === '-' ? !c.project : c.project === filter));
  renderStates(inProj);
  const cars = inProj.filter((c) => !stFilter || carState(c) === stFilter)
    .sort((a, b) => a.plate.localeCompare(b.plate, 'uk'));
  $('carEmpty').hidden = myCarsList().length > 0;
  $('carList').replaceChildren(...cars.map((c) => {
    const k = kmOf(c);
    const li = el('li', 'card car car-st st-' + carState(c));
    const pr = projOf(c);
    if (pr) li.style.setProperty('--c', COLORS[pr.color] || COLORS[0]);
    li.tabIndex = 0;
    const head = el('div', 'car-head');
    const pl = plate(c.plate);
    pl.classList.add('plate-copy');
    pl.title = T('Натисни — скопіювати номер');
    head.append(pl, el('b', 'car-model', c.model || ''));
    const p = projOf(c);
    if (p) {
      const tag = el('span', 'car-proj');
      tag.style.setProperty('--c', COLORS[p.color] || COLORS[0]);
      tag.append(el('span', 'dot'), p.name);
      head.append(tag);
    }
    li.append(head);
    // Статус: плашка, з якого часу і хто; для зламаної / відданої — що сталося
    const sr = el('div', 'st-row');
    const pill = el('span', 'st-pill');
    pill.append(stDot(), ST_NAME[carState(c)]);
    sr.append(pill, el('span', 'st-since', stSince(c.st)));
    li.append(sr);
    const sn = stNote(c);
    if (sn) li.append(sn);
    const who = el('div', 'car-who');
    // Працівники з доступом до машини (галочки «Доступ працівникам») — теж видно на картці
    const acc = (c.access || []).filter((id) => id !== c.driver).map((id) => st.users.find((x) => x.id === id))
      .filter((u) => u && u.role !== 'deleted');
    if (c.driver) {
      const u = st.users.find((x) => x.id === c.driver);
      const n = nameOfDriver(c.driver) || c.driverName;
      who.append(avatarEl(n, u?.photo, 'sm'), el('span', '', n || '…'));
    } else if (acc.length) {
      who.append(avatarEl(acc[0].name, acc[0].photo, 'sm'), el('span', '', acc.map((u) => u.name).join(', ')));
    } else who.append(el('span', 'muted', T('Водія не закріплено')));
    if (k) {
      const by = st.users.find((x) => x.id === k.uid)?.name;
      const km = el('span', 'car-km', T('{0} км', num.format(k.km)));
      km.title = T('Вписано {0}{1}', shortFmt.format(k.at), by ? ' · ' + by : '');
      who.append(km);
    }
    li.append(who);
    pl.addEventListener('click', (e) => {
      e.stopPropagation();
      copyCar(c, c.driver ? [nameOfDriver(c.driver) || c.driverName].filter(Boolean) : acc.map((u) => u.name));
    });
    if (c.driver && acc.length) li.append(el('p', 'muted small-text car-acc', T('Доступ: {0}', acc.map((u) => u.name).join(', '))));
    if (c.note) li.append(el('p', 'muted small-text car-note', c.note));
    li.addEventListener('click', () => openCar(c));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') openCar(c); });
    return li;
  }));
}

// З пошуку в бічному меню: відкрити картку машини (вкладку «Машини» уже відкрито)
export function openCarById(id) {
  const c = feed.state.cars.find((x) => x.id === id);
  if (c) openCar(c);
}

function openCar(c) {
  editing = c || null;
  iconText($('carTitle'), 'car', c ? T('Машина {0}', c.plate) : T('Нова машина'));
  $('carPlate').value = c?.plate || '';
  $('carModel').value = c?.model || '';
  const sel = $('carDriver');
  const choices = driverChoices();
  // Закріплений, якого немає в списку (напр., інший керівник поза моїми проєктами) — лишаємо як є
  if (c?.driver && !choices.some(([id]) => id === c.driver)) choices.unshift([c.driver, nameOfDriver(c.driver) || c.driverName || '…']);
  sel.replaceChildren(Object.assign(el('option', '', T('— без водія —')), { value: '' }),
    ...choices.map(([id, n]) => Object.assign(el('option', '', n), { value: id })));
  sel.value = c?.driver || '';
  const ps = $('carProject');
  ps.replaceChildren(...(lead ? [] : [Object.assign(el('option', '', T('— без проєкту —')), { value: '' })]),
    ...st.projects.map((p) => Object.assign(el('option', '', p.name), { value: p.id })));
  // Нова машина з відкритим фільтром проєкту — одразу в цей проєкт
  ps.value = c ? (c.project || '') : (filter && filter !== '-' ? filter : lead ? st.projects[0]?.id || '' : '');
  $('carNote').value = c?.note || '';
  // Працівники, яким можна їздити на цій машині
  const emps = st.users.filter((u) => u.kind === 'emp' && u.role === 'driver').sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  $('carAccessBox').hidden = !emps.length;
  $('carAccess').replaceChildren(...emps.map((u) => {
    const lab = el('label', 'check');
    lab.append(Object.assign(el('input'), { type: 'checkbox', value: u.id, checked: (c?.access || []).includes(u.id) }), el('span', '', u.name || u.email));
    return lab;
  }));
  renderKmNow();
  $('carDel').hidden = !c;
  // Статус і його історія
  pickSt = carState(c);
  $('carStNote').value = c?.st?.note || '';
  $('carUntil').value = c?.st?.until || '';
  syncSt();
  stopLog?.(); stopLog = null;
  $('carLogBox').hidden = true;
  if (c) stopLog = cloud.watchCarLog(c.id, renderLog, (e) => console.warn(e));
  $('carErrDlg').textContent = '';
  $('carDlg').showModal();
  if (!c) $('carPlate').focus();
}

function renderKmNow() {
  const k = editing ? carKm(kmEntries, { ...editing, driver: $('carDriver').value || null }) : null;
  const by = k && st.users.find((x) => x.id === k.uid)?.name;
  $('carKmNow').textContent = k ? T('Зараз на одометрі: {0} км ({1}{2})', num.format(k.km), shortFmt.format(k.at), by ? T(', вписав {0}', by) : '') : '';
}
$('carDriver').addEventListener('change', () => {
  renderKmNow();
  // Закріпили водія — машина «Їздить»; зняли — «Чекає водія» (зламану й віддану не чіпаємо)
  if ($('carDriver').value && pickSt === 'idle') { pickSt = 'active'; syncSt(); }
  else if (!$('carDriver').value && pickSt === 'active') { pickSt = 'idle'; syncSt(); }
  const d = $('carDriver').value;
  const p = d && st.projects.filter((x) => (x.members || []).includes(d));
  if (!$('carProject').value && p?.length === 1) $('carProject').value = p[0].id;
});
$('carAdd').addEventListener('click', () => openCar(null));
$('carCancel').addEventListener('click', () => $('carDlg').close());
$('carDlg').addEventListener('close', () => { stopLog?.(); stopLog = null; });

// Вибір статусу у вікні машини
let pickSt = 'idle', stopLog = null;
function syncSt() {
  for (const b of $('carSt').querySelectorAll('button')) {
    b.classList.toggle('on', b.dataset.s === pickSt);
    b.setAttribute('aria-checked', String(b.dataset.s === pickSt));
  }
  const more = ['broken', 'gone'].includes(pickSt);
  $('carStMore').hidden = !more;
  $('carStNoteLabel').textContent = pickSt === 'gone' ? T('Куди / кому віддали') : T('Що сталося');
  $('carStNote').placeholder = pickSt === 'gone' ? T('Напр.: на завод Млешна, Олег Савчук') : T('Напр.: гальма, на СТО Bosch Service');
  $('carUntilBox').hidden = pickSt !== 'gone';
}
$('carSt').addEventListener('click', (e) => { const b = e.target.closest('button[data-s]'); if (b) { pickSt = b.dataset.s; syncSt(); } });
function renderLog(list) {
  $('carLogBox').hidden = !list.length;
  $('carLog').replaceChildren(...list.map((x) => {
    const li = el('li', 'st-' + x.s);
    const txt = el('span');
    const head = el('b', '', ST_NAME[x.s] || x.s);
    txt.append(head);
    const extra = [x.note, x.s === 'gone' && x.until ? T('до {0}', dayFmt.format(keyDate(x.until))) : ''].filter(Boolean).join(' · ');
    if (extra) txt.append(' — ' + extra);
    txt.append(el('small', '', [logFmt.format(x.at), x.byName].filter(Boolean).join(' · ')));
    li.append(stDot(), txt);
    return li;
  }));
}
// Новий статус для збереження — лише якщо щось змінилось (інакше лишаємо як був)
function newSt(old) {
  const note = ['broken', 'gone'].includes(pickSt) ? $('carStNote').value.trim().slice(0, 120) : '';
  const until = pickSt === 'gone' && $('carUntil').value ? $('carUntil').value : null;
  if (old && carState({ st: old }) === pickSt && (old.note || '') === note && (old.until || null) === until) return old;
  if (!old && pickSt === 'idle') return null;
  return { s: pickSt, at: Date.now(), by: st.user?.uid || null, byName: (st.user?.name || '').slice(0, 60), note, until, auto: false };
}
$('carDel').addEventListener('click', () => {
  if (!editing || !confirm(T('Видалити машину {0}?', editing.plate))) return;
  cloud.removeCar(editing.id).catch(showError);
  $('carDlg').close();
});

$('carForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = (t) => { $('carErrDlg').textContent = t; };
  const plateV = $('carPlate').value.toUpperCase().replace(/\s+/g, '');
  if (!plateV) return err(T('Впиши номер машини.'));
  if (st.cars.some((c) => c.id !== editing?.id && c.plate === plateV)) return err(T('Машина з таким номером уже є.'));
  const driver = $('carDriver').value || null;
  // Одна машина — один водій: якщо водій уже на іншій машині, попереджаємо
  const other = driver && st.cars.find((c) => c.id !== editing?.id && c.driver === driver);
  if (other && !confirm(T('Цей водій уже закріплений за {0}. Закріпити і за цією?', other.plate))) return;
  const dn = driver ? (nameOfDriver(driver) || (driver === editing?.driver ? editing.driverName : '')) : '';
  cloud.putCar({
    id: editing?.id || newId(),
    plate: plateV,
    model: $('carModel').value.trim().slice(0, 40),
    driver, driverName: (dn || '').slice(0, 60),
    project: $('carProject').value || null,
    access: [...$('carAccess').querySelectorAll('input:checked')].map((x) => x.value),
    note: $('carNote').value.trim().slice(0, 200),
    ...(() => { const t = newSt(editing?.st || null); return t ? { st: t } : {}; })(),
    createdAt: editing?.createdAt || Date.now(),
  }).catch(showError);
  $('carDlg').close();
});

// ---------- Працівник на своєму авто (kind 'emp') ----------
// Його машина — у профілі (users/{uid}.myCar), а в записах кілометражу car = 'own_<uid>'.
export const personalCar = (uid, myCar) => (myCar?.plate ? { id: 'own_' + uid, plate: myCar.plate, model: myCar.model || '', personal: true } : null);
let emp = null, personal = null;
export function setEmpCar(uid, myCar) {
  emp = uid || null;
  personal = uid ? personalCar(uid, myCar) : null;
}
export const getPersonal = () => personal;
// Машини, з яких вибирає цей користувач: водій — машини фірми; працівник — своя (першою) і лише ті
// машини фірми, до яких керівник дав йому доступ (або закріпив за ним)
export const canUse = (c, uid) => c.driver === uid || (c.access || []).includes(uid);
export const myCars = () => (emp
  ? [...(personal ? [personal] : []), ...feed.state.cars.filter((c) => canUse(c, emp))]
  : feed.state.cars);

// ---------- Вибір машини, на якій водій їде (кілометраж зранку) ----------
// Свої (закріплені) і звична — першими. onPick(id) — натиснув номер.
// list — з яких машин вибирати (усталено — усі доступні цій людині)
// Зламану чи віддану не пропонуємо (якщо її вже вибрано сьогодні — лишаємо, щоб було видно)
export function carChips(box, selected, uid, onPick, list = myCars()) {
  const cars = [...list].filter((c) => carUsable(c) || c.id === selected).sort((a, b) => (b.id === selected) - (a.id === selected)
    || !!b.personal - !!a.personal || (b.driver === uid) - (a.driver === uid) || a.plate.localeCompare(b.plate));
  box.hidden = !cars.length;
  box.replaceChildren(...cars.map((c) => {
    const b = el('button', 'car-chip' + (c.id === selected ? ' on' : ''));
    b.type = 'button';
    b.append(plate(c.plate));
    if (c.model || c.personal) b.append(el('small', '', [c.model, c.personal ? T('своя') : ''].filter(Boolean).join(' · ')));
    b.setAttribute('aria-pressed', String(c.id === selected));
    b.addEventListener('click', () => onPick(c.id));
    return b;
  }));
}
export const carById = (id) => (personal && personal.id === id ? personal : feed.state.cars.find((c) => c.id === id) || null);

// «Машина: [номер] модель · сьогодні» — для профілю водія (у керівника і в налаштуваннях водія)
export function driverCarEl(uid, entries, self = false, own = null) {
  const r = driverCar(own ? [...feed.state.cars, own] : feed.state.cars, entries, uid);
  if (!r) return null;
  const box = el('div', 'p-car');
  box.append(iconText(el('span', 'muted small-text ih'), 'car', T('Машина:')), plate(r.car.plate));
  if (r.car.model) box.append(el('span', 'p-car-model', r.car.model));
  const how = { today: self ? T('сьогодні') : T('сьогодні їде'), last: T('востаннє {0}', shortFmt.format(r.at)), assigned: T('закріплена') }[r.how];
  box.append(el('span', 'p-car-how ' + r.how, r.car.personal && r.how === 'assigned' ? T('своя') : how));
  return box;
}

// ---------- Водій: «Моя машина» у вкладці «Кілометраж» ----------
// Машина, на якій він їде сьогодні (або звична / закріплена)
let todayCar = null;
export function renderMyCar(uid, entries, carId) {
  todayCar = carId;
  if (emp) return renderOwnCar(uid);
  const box = $('myCar');
  const c = carById(carId) || feed.state.cars.find((x) => x.driver === uid);
  box.hidden = !c;
  if (!c) return;
  const k = carKm([...entries.map((e) => ({ ...e, uid })), ...feed.state.carKm.filter((e) => e.uid !== uid)], c);
  box.className = 'card my-car';
  const head = el('div', 'car-head');
  head.append(plate(c.plate), el('b', 'car-model', c.model || T('Моя машина')));
  box.replaceChildren(head);
  // Статус машини і «Машина зламалась» (сповіщення адміністратору й керівнику проєкту)
  const s = carState(c);
  if (s === 'broken' || s === 'gone') {
    const sr = el('div', 'st-row st-' + s);
    const pill = el('span', 'st-pill');
    pill.append(stDot(), ST_NAME[s]);
    sr.append(pill, el('span', 'st-since', stSince(c.st)));
    box.append(sr);
    const sn = stNote(c);
    if (sn) { sn.classList.add('st-' + s); box.append(sn); }
  }
  if (s !== 'broken' && s !== 'gone') {
    const rb = iconText(el('button', 'btn small danger del-btn broke-btn'), 'wrench', T('Машина зламалась'));
    rb.type = 'button';
    rb.addEventListener('click', () => askBroken(c));
    box.append(rb);
  }
  if (k) box.append(el('p', 'muted small-text my-car-km', T('Останній показник: {0} км ({1}{2})', num.format(k.km), shortFmt.format(k.at), k.uid && k.uid !== uid ? T(', вписав інший водій') : '')));
}

// Водій: «Машина зламалась» → сервер ставить статус і повідомляє адміністратора й керівника проєкту
let brokeCar = null;
function askBroken(c) {
  brokeCar = c;
  $('brokeTitle').textContent = T('Машина {0} зламалась?', c.plate);
  $('brokeNote').value = '';
  $('brokeErr').textContent = '';
  $('brokeGo').disabled = false;
  $('brokeDlg').showModal();
  $('brokeNote').focus();
}
$('brokeCancel').addEventListener('click', () => $('brokeDlg').close());
$('brokeGo').addEventListener('click', async () => {
  if (!brokeCar) return;
  $('brokeGo').disabled = true;
  $('brokeErr').textContent = T('Надсилаю…');
  try {
    await cloud.reportCar(brokeCar.id, $('brokeNote').value.trim().slice(0, 120));
    $('brokeDlg').close();
    toast(T('Повідомлено'), T('{0} — адміністратор і керівник проєкту отримали сповіщення', brokeCar.plate));
  } catch (e) {
    console.error(e);
    $('brokeErr').textContent = cloud.inviteError(e);
    $('brokeGo').disabled = false;
  }
});

// Оновлювати картку водія, коли змінилась машина
feed.subscribe((s) => { st = s; if (!$('mileageView').hidden && s.user) document.dispatchEvent(new CustomEvent('cars-changed')); });

// Працівник: «Моя машина» — вписати / змінити свою машину (номер і модель)
function renderOwnCar(uid, editing = false) {
  const box = $('myCar');
  box.hidden = false;
  box.className = 'card my-car own-car';
  if (personal && !editing) {
    // Сьогодні на машині фірми — показуємо її (зі своєю машиною нижче)
    const today = carById(todayCar);
    if (today && !today.personal) {
      const h = el('div', 'car-head');
      h.append(plate(today.plate), el('b', 'car-model', today.model || ''), el('span', 'p-car-how today', T('машина фірми · сьогодні')));
      box.replaceChildren(h);
      const own = el('p', 'muted small-text my-car-km');
      own.append(T('Своя машина: {0}{1} ', personal.plate, personal.model ? ' · ' + personal.model : ''));
      const ch = el('button', 'btn link inline-link', T('змінити'));
      ch.type = 'button';
      ch.addEventListener('click', () => renderOwnCar(uid, true));
      own.append(ch);
      box.append(own);
      return;
    }
    const head = el('div', 'car-head');
    head.append(plate(personal.plate), el('b', 'car-model', personal.model || T('Моя машина')));
    const ch = el('button', 'btn small', T('Змінити'));
    ch.type = 'button';
    ch.addEventListener('click', () => renderOwnCar(uid, true));
    head.append(ch);
    box.replaceChildren(head);
    return;
  }
  const f = el('form', 'own-car-form');
  f.noValidate = true;
  f.append(iconText(el('h2', 'ih'), 'car', T('Моя машина')),
    el('p', 'muted small-text', T('Впиши свою машину — кілометраж записуватиметься на неї.')));
  const pl = Object.assign(el('input'), { placeholder: T('Номер, напр. WX12345'), maxLength: 12, value: personal?.plate || '', autocomplete: 'off' });
  pl.setAttribute('autocapitalize', 'characters');
  const md = Object.assign(el('input'), { placeholder: T('Марка, модель (Dacia Jogger)'), maxLength: 40, value: personal?.model || '', autocomplete: 'off' });
  const err = el('p', 'err');
  const btn = el('button', 'btn start', T('Зберегти машину'));
  f.append(pl, md, err, btn);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const car = { plate: pl.value.toUpperCase().replace(/\s+/g, ''), model: md.value.trim().slice(0, 40) };
    if (!car.plate) { err.textContent = T('Впиши номер машини.'); return; }
    setEmpCar(uid, car);
    cloud.setMyCar(uid, car).catch((x) => { console.error(x); err.textContent = T('Не вдалося зберегти: ') + (x?.message || x); });
    document.dispatchEvent(new CustomEvent('cars-changed'));
    document.dispatchEvent(new CustomEvent('own-car-changed'));
  });
  box.replaceChildren(f);
  if (editing) pl.focus();
}
