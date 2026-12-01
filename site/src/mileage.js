// Вкладка «Кілометраж»: показник одометра щоранку, заправки, підсумки місяця, історія, Excel.
import * as cloud from './cloud.js';
import { startOfDay, startOfMonth } from './time.js';
import { iconText } from './icons.js';
import { odoRows, summary, previousOdo, dayKey, drivenText, defaultCar, withCarKm, kmForDriver } from './mileage-calc.js';
import { renderMyCar, carChips, carById, myCars } from './cars.js';
import * as feed from './feed.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });

const LOCAL_KEY = 'driver-mileage-v1'; // режим без входу (Firebase не налаштований)
const num = new Intl.NumberFormat(LOCALE);
const num2 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const dateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long' });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const km = (v) => T('{0} км', num.format(v));
const kmDiff = (v) => `${v >= 0 ? '+' : '−'}${km(Math.abs(v))}`;


let user = null;        // { uid, name } або null (локальний режим)
let entries = [];
let stop = null;
let month = startOfMonth(); // вибраний місяць: від нього залежать підсумки, історія й Excel
let editing = null;     // запис у діалозі
let carSel = null;      // машина, на якій водій їде сьогодні (id)
// Свої записи + показники машин від інших водіїв
const allKm = () => (user ? withCarKm(entries, feed.state.carKm, user.uid) : entries);

// ---------- Сховище ----------
function loadLocal() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; } }
function saveLocal() { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(entries)); } catch { /* немає місця */ } }

function put(e) {
  if (!user) {
    entries = entries.filter((x) => x.id !== e.id).concat(e);
    saveLocal(); render();
    return;
  }
  // Одразу на екрані; Firebase підтвердить у фоні (працює й без інтернету)
  entries = entries.filter((x) => x.id !== e.id).concat(e);
  render();
  cloud.putMileage(user.uid, e).catch(showError);
}
function remove(id) {
  entries = entries.filter((x) => x.id !== id);
  render();
  if (!user) { saveLocal(); return; }
  cloud.removeMileage(id).catch(showError);
}
function showError(e) {
  console.error(e);
  $('odoMsg').className = 'msg err';
  $('odoMsg').textContent = e?.code === 'permission-denied'
    ? T('⚠ Немає доступу до бази. Онови правила Firestore (site/firestore.rules).')
    : T('⚠ Помилка збереження: ') + (e?.message || e);
}

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const odoId = (at) => `odo_${user?.uid || 'local'}_${dayKey(at)}`; // один показник на день

// ---------- Відкрити / закрити вкладку ----------
export function startMileage(profile) {
  stopMileage();
  user = profile ? { uid: profile.uid, name: profile.name } : null;
  if (!user) { entries = loadLocal(); render(); return; }
  entries = [];
  full = false;
  render();
  stop = cloud.watchMileage(user.uid, (list) => { entries = list; render(); }, showError);
}
export function stopMileage() { stop?.(); stop = null; }

// Спершу — лише останні ~4 місяці (економія читань з бази). Старіші місяці чи «Excel за весь час» —
// дочитуємо всю історію (раз за відкриття вкладки).
let full = false;
function loadAll() {
  if (full || !user) return Promise.resolve();
  full = true;
  stop?.();
  return new Promise((done) => {
    stop = cloud.watchMileage(user.uid, (list) => { entries = list; render(); done(); }, (e) => { showError(e); done(); }, { all: true });
  });
}
const beyondWindow = (ms) => ms < Date.now() - cloud.WINDOW.mileage + 31 * 86400000;

// ---------- Кілометраж сьогодні ----------
$('odoForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = Math.round(Number(String($('odoInput').value).replace(/\s/g, '').replace(',', '.')));
  if (!Number.isFinite(v) || v <= 0) { msg(T('Впиши кілометраж числом, наприклад 184520.'), false); return; }
  const today = +startOfDay();
  const car = carById(carSel);
  if (myCars().length && !car) { msg(T('Вибери машину, на якій їдеш сьогодні.'), false); return; }
  const prev = previousOdo(allKm(), today, car ? car.id : undefined);
  if (prev && v < prev.km && !confirm(T('Це менше, ніж попередній запис{0} ({1} за {2}). Зберегти все одно?', car ? T(' на {0}', car.plate) : '', km(prev.km), dateFmt.format(prev.at)))) return;
  if (prev && v - prev.km > 3000 && !confirm(T('Від попереднього запису +{0}. Точно правильно?', km(v - prev.km)))) return;
  const existing = entries.find((x) => x.id === odoId(today));
  put({ id: odoId(today), type: 'odo', at: today, km: v, liters: null, amount: null, note: existing?.note || '', ...(car ? { car: car.id, plate: car.plate } : {}) });
  msg(T('✓ Збережено: {0}{1}', km(v), car ? ' · ' + car.plate : ''), true);
});

function msg(t, ok) { $('odoMsg').textContent = t; $('odoMsg').className = 'msg ' + (ok ? 'ok' : 'err'); }

// ---------- Діалог запису (кілометраж за інший день або заправка) ----------
const toLocalInput = (ms, withTime) => {
  const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, withTime ? 16 : 10);
};

function openEntry(e, type) {
  editing = e || null;
  const t = e?.type || type;
  $('kmDlg').dataset.type = t;
  iconText($('kmDlgTitle'), t === 'fuel' ? 'fuel' : 'gauge', t === 'fuel' ? (e ? T('Заправка') : T('Нова заправка')) : (e ? T('Кілометраж') : T('Кілометраж за інший день')));
  const fuel = t === 'fuel';
  $('kmDate').type = fuel ? 'datetime-local' : 'date';
  $('kmDate').value = toLocalInput(e?.at ?? (fuel ? Date.now() : +startOfDay()), fuel);
  $('kmDateLabel').firstChild.textContent = fuel ? T('Дата і час ') : T('Дата ');
  $('kmOdoFields').hidden = fuel;
  $('kmMore').hidden = !fuel;
  $('kmKm').value = !fuel ? (e?.km ?? '') : '';
  $('kmNote').value = !fuel ? (e?.note || '') : '';
  $('kmLiters').value = fuel ? (e?.liters ?? '') : '';
  $('kmAmount').value = fuel ? (e?.amount ?? '') : '';
  $('kmFuelKm').value = fuel ? (e?.km ?? '') : '';
  $('kmFuelNote').value = fuel ? (e?.note || '') : '';
  // «Додатково» відкрите лише тоді, коли там уже щось вписано
  $('kmMore').open = !!(fuel && e && (e.liters != null || e.amount != null || e.km != null || e.note));
  $('kmDel').hidden = !e;
  $('kmErr').textContent = '';
  $('kmDlg').showModal();
}

$('fuelAdd').addEventListener('click', () => openEntry(null, 'fuel'));
$('odoOther').addEventListener('click', () => openEntry(null, 'odo'));
$('kmCancel').addEventListener('click', () => $('kmDlg').close());
$('kmDel').addEventListener('click', () => {
  if (editing && confirm(T('Видалити цей запис?'))) { remove(editing.id); $('kmDlg').close(); }
});

$('kmForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const t = $('kmDlg').dataset.type;
  const parse = (id) => { const s = String($(id).value).replace(/\s/g, '').replace(',', '.'); return s === '' ? null : Number(s); };
  const raw = $('kmDate').value;
  if (!raw) { $('kmErr').textContent = T('Вкажи дату.'); return; }
  const at = t === 'fuel' ? +new Date(raw) : +startOfDay(new Date(raw + 'T00:00'));
  const kmV = parse(t === 'fuel' ? 'kmFuelKm' : 'kmKm');
  if (kmV !== null && (!Number.isFinite(kmV) || kmV < 0)) { $('kmErr').textContent = T('Кілометраж — додатне число.'); return; }
  const note = $(t === 'fuel' ? 'kmFuelNote' : 'kmNote').value.trim().slice(0, 200);
  if (t === 'odo') {
    if (kmV === null) { $('kmErr').textContent = T('Впиши кілометраж.'); return; }
    const id = odoId(at);
    if (editing && editing.id !== id) remove(editing.id); // змінили дату — переносимо запис
    put({ id, type: 'odo', at, km: Math.round(kmV), liters: null, amount: null, note });
  } else {
    const liters = parse('kmLiters'), amount = parse('kmAmount');
    // Достатньо дати; літри, сума, кілометраж — за бажанням
    if (liters !== null && !(liters > 0 && liters < 2000)) { $('kmErr').textContent = T('Літри — додатне число.'); $('kmMore').open = true; return; }
    if (amount !== null && !(amount >= 0)) { $('kmErr').textContent = T('Сума — число.'); $('kmMore').open = true; return; }
    put({ id: editing?.id || newId(), type: 'fuel', at, km: kmV === null ? null : Math.round(kmV), liters, amount, note });
  }
  $('kmDlg').close();
});

// ---------- Вибраний місяць і Excel ----------
const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
function range() { return [+month, +addMonths(month, 1)]; }
const isCurrent = () => +month === +startOfMonth();

function setMonth(d) {
  const cur = startOfMonth();
  month = +d > +cur ? cur : startOfMonth(d);
  if (user && !full && beyondWindow(+month)) loadAll(); // старий місяць — дочитати історію
  renderStats();
  renderHistory();
}
$('kmPrev').addEventListener('click', () => setMonth(addMonths(month, -1)));
$('kmNext').addEventListener('click', () => setMonth(addMonths(month, 1)));
$('kmMonthSel').addEventListener('change', (e) => {
  if (e.target.value === 'more') { loadAll(); return; } // «Старіші місяці…»
  setMonth(new Date(Number(e.target.value)));
});

// Список місяців: від найстаршого запису до поточного
function fillMonthSelect() {
  const sel = $('kmMonthSel');
  const cur = startOfMonth();
  let m = entries.length ? startOfMonth(new Date(Math.min(...entries.map((e) => e.at)))) : cur;
  if (+month < +m) m = new Date(month);
  const opts = [];
  for (; +m <= +cur; m = addMonths(m, 1)) opts.unshift(+m);
  sel.replaceChildren(...opts.map((v) => {
    const o = document.createElement('option');
    o.value = String(v);
    o.textContent = cap(monthFmt.format(v).replace(/\s*р\.$/, ''));
    return o;
  }));
  if (user && !full) sel.append(Object.assign(document.createElement('option'), { value: 'more', textContent: T('Старіші місяці…') }));
  sel.value = String(+month);
  $('kmNext').disabled = isCurrent();
}

$('kmExport').addEventListener('click', async () => {
  const { exportMileage } = await import('./export.js');
  const [from, to] = range();
  exportMileage(entries, from, to, user?.name);
});
$('kmExportAll').addEventListener('click', async () => {
  await loadAll();
  const { exportMileage } = await import('./export.js');
  const first = entries.length ? Math.min(...entries.map((e) => e.at)) : Date.now();
  exportMileage(entries, +startOfDay(new Date(first)), +startOfDay() + 86400000, user?.name);
});

// ---------- Відображення ----------
function render() {
  pickCar();
  if (user) renderMyCar(user.uid, entries, carSel);
  renderToday();
  renderStats();
  renderHistory();
}

// Машина на сьогодні: уже вписана сьогодні → її; інакше вибрана / звична / закріплена
function pickCar() {
  const cars = myCars();
  if (!user || !cars.length) { carSel = null; $('odoCarBox').hidden = true; return; }
  const today = entries.find((e) => e.type === 'odo' && e.at === +startOfDay());
  if (today?.car && carById(today.car)) carSel = today.car;
  else if (!carById(carSel)) carSel = defaultCar(entries, cars, user.uid);
  $('odoCarBox').hidden = false;
  carChips($('odoCars'), carSel, user.uid, (id) => { carSel = id; msg('', true); render(); });
}

function renderToday() {
  const today = +startOfDay();
  $('odoDate').textContent = cap(dayFmt.format(today));
  const cur = entries.find((e) => e.type === 'odo' && e.at === today);
  const car = carById(carSel);
  const prev = previousOdo(allKm(), today, car ? car.id : undefined);
  const input = $('odoInput');
  if (document.activeElement !== input) input.value = cur ? cur.km : '';
  $('odoSave').textContent = cur ? T('Оновити') : T('Зберегти');
  const parts = [];
  if (prev) parts.push(T('Попередній запис{0}: {1} ({2})', car ? T(' на {0}', car.plate) : '', km(prev.km), dateFmt.format(prev.at)));
  if (prev && cur && (!car || !cur.car || cur.car === car.id)) parts.push(T('відтоді проїхано {0}', kmDiff(cur.km - prev.km)));
  if (car && !prev && !cur) parts.push(T('На {0} ти ще не вписував кілометраж — впиши, скільки зараз на одометрі.', car.plate));
  if (!car && !prev && !cur) parts.push(T('Перший запис — впиши, скільки зараз на одометрі.'));
  $('odoHint').textContent = parts.join(' · ');
  $('odoDone').hidden = !cur;
}

function renderStats() {
  fillMonthSelect();
  const [from, to] = range();
  const s = summary(entries, from, to);
  if (user) { // пробіг — до наступного показника машини (його міг вписати інший водій)
    s.km = kmForDriver(allKm(), user.uid, from, to);
    s.per100 = s.km > 0 && s.liters > 0 ? (s.liters / s.km) * 100 : null;
  }
  const tiles = [
    [T('Пробіг'), km(s.km)],
    [T('Заправок'), s.count ? `${s.count}` + (s.liters ? T(' · {0} л', num2.format(s.liters)) : '') : '0'],
    [T('Витрачено'), s.amount ? num2.format(s.amount) : '—'],
    [T('Середня витрата'), s.per100 ? T('{0} л/100 км', num2.format(s.per100)) : '—'],
  ];
  const box = $('kmStats');
  box.replaceChildren();
  for (const [label, v] of tiles) {
    const t = el('div', 'stat');
    t.append(el('span', '', label), el('b', '', v));
    box.append(t);
  }
}

function renderHistory() {
  const [from, to] = range();
  const inP = (e) => e.at >= from && e.at < to;
  const rowsById = new Map(odoRows(allKm()).map((r) => [r.id, r]));
  const list = entries.filter(inP).sort((a, b) => b.at - a.at || (a.type === 'odo' ? 1 : -1));
  $('kmHistTitle').textContent = T('Історія · {0}', monthFmt.format(month).replace(/ \d{4}.*$/, ''));
  $('kmEmpty').textContent = isCurrent()
    ? T('Цього місяця ще немає записів.')
    : T('За {0} записів немає.', monthFmt.format(month));
  const ul = $('kmHistory');
  ul.replaceChildren();
  $('kmEmpty').hidden = list.length > 0;
  let lastDay = null;
  for (const e of list) {
    const d = +startOfDay(new Date(e.at));
    if (d !== lastDay) {
      lastDay = d;
      ul.append(el('li', 'day', cap(dayFmt.format(d))));
    }
    const li = el('li', 'shift km-row ' + e.type);
    const left = el('div');
    const right = el('div', 'd');
    if (e.type === 'odo') {
      left.append(iconText(el('div', 't'), 'gauge', km(e.km)));
      const meta = [e.plate, e.note].filter(Boolean).join(' · ');
      if (meta) left.append(el('div', 'n', meta));
      const r = rowsById.get(e.id);
      right.textContent = r?.driven != null ? drivenText(r) : '';
      if (r?.driven == null) right.append(el('span', 'muted small-text', e.at === +startOfDay() ? T('сьогодні') : ''));
    } else {
      left.append(iconText(el('div', 't'), 'fuel', [e.liters != null ? T('{0} л', num2.format(e.liters)) : '', e.amount ? num2.format(e.amount) : ''].filter(Boolean).join(' · ') || T('Заправка')));
      const meta = [timeFmt.format(e.at), e.km != null ? km(e.km) : '', e.amount && e.liters ? T('{0} за л', num2.format(e.amount / e.liters)) : '', e.note].filter(Boolean).join(' · ');
      left.append(el('div', 'n', meta));
    }
    li.append(left, right);
    li.tabIndex = 0;
    li.addEventListener('click', () => openEntry(e));
    li.addEventListener('keydown', (k) => { if (k.key === 'Enter') openEntry(e); });
    ul.append(li);
  }
}

// Керівник змінив машину (страховка, ТО) — оновити картку «Моя машина»
document.addEventListener('cars-changed', () => { if (user) render(); });
