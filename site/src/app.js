import { breakMs, workMs, workInRange, totalSince, clock, hm, startOfDay, startOfWeek, startOfMonth } from './time.js';
import * as cloud from './cloud.js';
import { startManager, stopManager, setStaff } from './manager.js';
import { initToday, startToday, stopToday } from './today.js';
import { startReports, stopReports } from './reports.js';
import { closeProfile, editedMark, driverMark } from './profile.js';
import { startMileage, stopMileage } from './mileage.js';
import { startCalendar, stopCalendar, showDate } from './calendar.js';
import { startFeed, stopFeed, setUserName, subscribe as onFeed } from './feed.js';
import { driverCarEl, setEmpCar, getPersonal } from './cars.js';
import { initInbox, startInbox, stopInbox } from './inbox.js';
import { startMyTasks, stopMyTasks } from './mytasks.js';
import { startProjects, stopProjects } from './projects.js';
import { startCars, stopCars } from './cars.js';
import { startOdoPhotosDriver, stopOdoPhotosDriver, startCarPhotos, stopCarPhotos } from './odophotos.js';
import { prefs, applyPrefs, showSettings, onProfileName, syncLang, openLangSheet } from './settings.js';
import { refresh as refreshInstall, isInstalled } from './install.js';
import { VERSION, VERSION_LABEL } from './version.js';
import { hydrateIcons, setIconText, iconEl } from './icons.js';
import { initOdo, startOdo, stopOdo, needsOdo, askOdo, renderRemind } from './odo.js';
import { startMonthly, stopMonthly, needsMonthly, askMonthly } from './monthly.js';
import { startNotices, stopNotices, openNotice } from './notices.js';
import { initUpdates } from './update.js';
import { startPush, stopPush, updatePushProfile } from './push.js';
import { setAvatar } from './photo.js';
import { checkFirstPass, rememberLoginPass } from './firstpass.js';
import { choosing, activeTypes, defaultType, typeName, typeHint, typeById, currentOf, switchesOf, switchTo, startSegs, fitSegs,
  workByType, typeLookup, shortHours, sortByType, STALE_MS, MAX_SEGS } from './work-calc.js';
import { paint, typeIcon, shiftTypesEl } from './worktypes.js';
import { inviteToken, startOnboard, firstDayTips } from './onboard.js';
import { T, LOCALE } from './i18n.js';

hydrateIcons();

// Скрипти нової версії, а сторінка — старої (змішались файли) → повне оновлення, раз за сесію
{
  const page = document.querySelector('meta[name=app-version]')?.content || '';
  let fixed = false;
  try { fixed = sessionStorage.getItem('driver-ver-fix') !== null; } catch { /* немає доступу */ } // лише одна спроба за сесію
  if (page !== VERSION && !fixed) {
    try { sessionStorage.setItem('driver-ver-fix', VERSION); } catch { /* немає доступу */ }
    window.appHardRefresh?.();
  }
}

for (const el of document.querySelectorAll('[data-version]')) el.textContent = VERSION_LABEL;

// Зміна: { id, start, end|null, breaks: [{start, end|null}], note }  (час у мс)
// У хмарі ще: uid, driverName, updatedAt.
const KEY = 'driver-shifts-v1';
// Ролі з доступом до апки (решта — «очікує підтвердження» / «доступ закрито»)
const ACTIVE = ['driver', 'manager', 'hr', 'lead'];
const $ = (id) => document.getElementById(id);

let shifts = [];
let store = null;   // { put(shift), remove(id), stop() }
let profile = null; // у хмарному режимі: { uid, name, email, role }

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- Сховища ----------

function loadLocal() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}

function localStore(onChange) {
  let list = loadLocal();
  const commit = () => {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* сховище недоступне */ }
    onChange(list);
  };
  onChange(list);
  return {
    put(s) { list = list.filter((x) => x.id !== s.id).concat(s); commit(); },
    remove(id) { list = list.filter((x) => x.id !== id); commit(); },
    stop() {},
  };
}

// Спершу — зміни за ~3 місяці (економія читань з бази); «Показати старіші» чи Excel — уся історія
function cloudStore(user, onChange) {
  let stop = cloud.watchMyShifts(user.uid, onChange, showCloudError);
  let all = false;
  const fail = (e) => showCloudError(e);
  return {
    put(s) { cloud.putShift({ ...s, uid: user.uid, driverName: user.name }).catch(fail); },
    remove(id) { cloud.removeShift(id).catch(fail); },
    get full() { return all; },
    loadAll() {
      if (all) return Promise.resolve();
      all = true;
      stop();
      return new Promise((done) => {
        stop = cloud.watchMyShifts(user.uid, (l) => { onChange(l); done(); }, (e) => { fail(e); done(); }, { all: true });
      });
    },
    stop: () => stop(),
  };
}

// ---------- Швидкий старт: останній стан у пам'яті телефона ----------
// Хто увійшов і останні зміни зберігаються локально, щоб при відкритті одразу показати
// «Мій час», не чекаючи перевірки входу й бази на сервері (вона йде у фоні).
const SESSION_KEY = 'driver-session';
const SHIFTS_CACHE = 'driver-shifts-cache-';

function saveSession(p) {
  try {
    if (p && ACTIVE.includes(p.role)) {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ uid: p.uid, name: p.name, email: p.email, role: p.role, kind: p.kind || null, photo: p.photo || null, myCar: p.myCar || null, pushPrefs: p.pushPrefs || null }));
    } else if (!p) {
      localStorage.removeItem(SESSION_KEY);
      for (const k of Object.keys(localStorage)) if (k.startsWith(SHIFTS_CACHE)) localStorage.removeItem(k);
    }
  } catch { /* сховище недоступне */ }
}
function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
}
function loadCachedShifts(uid) {
  try { return JSON.parse(localStorage.getItem(SHIFTS_CACHE + uid)) || []; } catch { return []; }
}
function cachingSetShifts(uid) {
  return (list) => {
    try { localStorage.setItem(SHIFTS_CACHE + uid, JSON.stringify(list)); } catch { /* немає місця */ }
    setShifts(list);
  };
}

// Поки Firebase запускається: дії водія виконуються одразу на екрані й стають у чергу
function queuedStore() {
  const queued = [];
  return {
    queued,
    put(s) { queued.push(['put', s]); setShifts(shifts.filter((x) => x.id !== s.id).concat(s)); },
    remove(id) { queued.push(['remove', id]); setShifts(shifts.filter((x) => x.id !== id)); },
    stop() {},
  };
}

function showCloudError(e) {
  console.error(e);
  $('modeNote').textContent = e?.code === 'permission-denied'
    ? T('⚠ Немає доступу до даних. Перевір правила Firestore.')
    : T('⚠ Помилка бази даних: ') + (e?.message || e);
}

const active = () => shifts.find((s) => s.end == null);
const onBreak = (s) => s && s.breaks.some((b) => b.end == null);
const copy = (s) => ({ ...s, breaks: s.breaks.map((b) => ({ ...b })) });

const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });

function askConfirm({ title, msg, okText, okClass }) {
  const dlg = $('confirmDlg');
  if (!dlg || dlg.open) return Promise.resolve(false);
  $('confirmTitle').textContent = title;
  $('confirmMsg').textContent = msg;
  const okBtn = $('confirmOk');
  const cancelBtn = $('confirmCancel');
  okBtn.textContent = okText;
  okBtn.className = 'btn ' + (okClass || 'start');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ans) => {
      if (settled) return;
      settled = true;
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      dlg.removeEventListener('click', onBackdrop);
      dlg.removeEventListener('close', onClose);
      if (dlg.open) dlg.close();
      resolve(ans);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (e) => { if (e.target === dlg) finish(false); };
    const onClose = () => finish(false);
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    dlg.addEventListener('click', onBackdrop);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

function setMorphOpen(open) {
  const ctrl = $('nowControls');
  if (!ctrl) return;
  ctrl.classList.toggle('open', !!open);
  if ($('nowScrim')) $('nowScrim').hidden = !open;
  $('nowMorphBtn')?.setAttribute('aria-expanded', String(!!open));
}
$('nowMorphBtn')?.addEventListener('click', () => setMorphOpen(!$('nowControls')?.classList.contains('open')));
$('nowMorphHint')?.addEventListener('click', () => setMorphOpen(true));
$('nowScrim')?.addEventListener('click', () => setMorphOpen(false));

// ---------- Дії водія ----------
$('mainBtn').addEventListener('click', async () => {
  const cur = active();
  const now = Date.now();
  if (cur) {
    if (prefs.confirmEnd && !(await askConfirm({
      title: T('Ви впевнені?'),
      msg: T('Закінчити роботу?'),
      okText: T('Закінчити роботу'),
      okClass: 'stop',
    }))) return;
    const curNow = active();
    if (!curNow) return;
    const endAt = Date.now();
    const s = copy(curNow);
    s.breaks.forEach((b) => { if (b.end == null) b.end = endAt; });
    s.end = endAt;
    store.put(s);
    picked = null; // наступна зміна — знову з виду «за замовчуванням»
    hideToast();
    setMorphOpen(false);
  } else {
    // Час початку — момент натискання (навіть якщо водій ще вписує кілометраж); вид роботи — вибраний зараз
    const kind = typesOn(null, now) ? picked : null;
    const begin = () => {
      if (!active()) store.put({ id: newId(), start: now, end: null, breaks: [], note: '', ...(kind ? { segs: startSegs(kind, wTypes(), now) } : {}) });
      setMorphOpen(false);
    };
    const odo = () => (needsOdo() ? askOdo(begin) : begin());
    if (needsMonthly()) askMonthly(odo); else odo(); // спершу щомісячне нагадування, потім кілометраж
  }
});

$('breakBtn').addEventListener('click', async () => {
  const cur = active();
  if (!cur) return;
  const openBefore = cur.breaks.some((b) => b.end == null);
  if (prefs.confirmEnd && !(await askConfirm({
    title: T('Ви впевнені?'),
    msg: openBefore ? T('Закінчити перерву й продовжити роботу?') : T('Почати перерву?'),
    okText: openBefore ? T('Продовжити') : T('Перерва'),
    okClass: openBefore ? 'start' : 'confirm-brk',
  }))) return;
  const curNow = active();
  if (!curNow) return;
  const s = copy(curNow);
  const open = s.breaks.find((b) => b.end == null);
  if (open) open.end = Date.now();
  else s.breaks.push({ start: Date.now(), end: null });
  store.put(s);
  setMorphOpen(false);
});

// ---------- Редагування ----------
let editing = null;
const toLocal = (ms) => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

// Водій виправляє лише свіжі зміни (за останню добу); старіші — керівник (так і в правилах бази, з запасом)
const EDIT_WINDOW = 24 * 3600e3;
const canEditShift = (s) => !profile || s.start >= Date.now() - EDIT_WINDOW; // без входу — усе на телефоні

function openEdit(s) {
  editing = s;
  const can = canEditShift(s);
  for (const id of ['eStart', 'eEnd', 'eBreak', 'eNote']) $(id).disabled = !can;
  $('eSave').hidden = !can;
  $('eDel').hidden = !can;
  $('eRo').hidden = can;
  $('eHint').hidden = !can || !profile;
  $('eStart').value = toLocal(s.start);
  $('eEnd').value = toLocal(s.end);
  $('eBreak').value = Math.round(breakMs(s) / 60000);
  $('eNote').value = s.note || '';
  $('eErr').textContent = '';
  renderEditWork(s, can);
  $('editDlg').showModal();
}

// ---------- Види роботи закінченої зміни: «з початку» — вид, далі перемикання (час + вид) ----------
let eSegs = null, eCan = false;
function renderEditWork(s, can) {
  const types = wTypes();
  const show = !!profile && (choosing(types) || (Array.isArray(s.segs) && s.segs.length > 0));
  $('eWork').hidden = !show;
  eSegs = show ? switchesOf(s, types).map((g) => ({ t: g.t, n: g.n, at: g.at })) : null;
  eCan = can;
  if (show) drawEditWork();
}
function typeOptions(sel) {
  const types = wTypes();
  const opts = activeTypes(types).map((t) => [t.id, typeName(t)]);
  if (sel && !opts.some(([id]) => id === sel)) opts.push([sel, typeName(typeById(types, sel)) || eSegs.find((g) => g.t === sel)?.n || T('Інше')]);
  return opts;
}
function drawEditWork() {
  $('eWorkList').replaceChildren(...eSegs.map((g, i) => {
    const row = Object.assign(document.createElement('div'), { className: 'e-work-row' });
    if (i === 0) row.append(Object.assign(document.createElement('span'), { className: 'e-work-from', textContent: T('з початку') }));
    else {
      // Лише година й хвилини: день — той, що в межах зміни (нічна зміна — і наступний)
      const inp = Object.assign(document.createElement('input'), { type: 'time', className: 'e-work-at', value: toLocal(g.at).slice(11, 16), disabled: !eCan });
      inp.dataset.i = i;
      inp.dataset.v = inp.value; // не чіпали — лишаємо точний час (з секундами)
      inp.setAttribute('aria-label', T('Час перемикання'));
      row.append(inp);
    }
    const sel = Object.assign(document.createElement('select'), { className: 'e-work-t', disabled: !eCan });
    sel.dataset.i = i;
    sel.setAttribute('aria-label', T('Вид роботи'));
    for (const [id, name] of typeOptions(g.t)) sel.append(new Option(name, id, false, id === g.t));
    row.append(sel);
    if (i > 0 && eCan) {
      const x = Object.assign(document.createElement('button'), { type: 'button', className: 'e-work-del', textContent: '×' });
      x.setAttribute('aria-label', T('Прибрати перемикання'));
      x.addEventListener('click', () => { readEditWork(); eSegs.splice(i, 1); drawEditWork(); });
      row.append(x);
    }
    return row;
  }));
  $('eWorkAdd').hidden = !eCan || eSegs.length >= MAX_SEGS;
}
// «09:30» → момент у межах зміни: того ж дня, що початок, або наступного (нічна зміна)
function atOfTime(hhmm, start) {
  const [h, m] = (hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(start)) return NaN;
  const d = new Date(start);
  d.setHours(h, m || 0, 0, 0);
  if (+d < start) d.setDate(d.getDate() + 1);
  return +d;
}
function readEditWork() {
  const start = new Date($('eStart').value).getTime();
  for (const sel of $('eWorkList').querySelectorAll('.e-work-t')) eSegs[+sel.dataset.i].t = sel.value;
  for (const inp of $('eWorkList').querySelectorAll('.e-work-at')) {
    if (inp.value !== inp.dataset.v) eSegs[+inp.dataset.i].at = atOfTime(inp.value, start);
  }
}
$('eWorkAdd').addEventListener('click', () => {
  if (!eSegs) return;
  readEditWork();
  const start = new Date($('eStart').value).getTime(), end = new Date($('eEnd').value).getTime();
  const last = eSegs[eSegs.length - 1];
  const from = Math.max(Number.isFinite(last.at) ? last.at : start, start);
  const at = Math.round((Number.isFinite(end) && end > from ? from + (end - from) / 2 : from + 3600e3) / 300000) * 300000; // до 5 хв
  const act = activeTypes(wTypes());
  eSegs.push({ t: (act.find((t) => t.id !== last.t) || act[0] || last).id || last.t, n: '', at });
  drawEditWork();
});

$('editForm').addEventListener('submit', (e) => {
  const action = e.submitter?.value;
  if (!editing) return;
  if (action === 'delete') {
    if (confirm(T('Видалити цю зміну?'))) store.remove(editing.id);
  } else if (action === 'save') {
    // Поле не чіпали — лишаємо точний час (у полі лише хвилини), інакше кожне збереження «змінювало б» зміну
    const keep = (id, ms) => ($(id).value === toLocal(ms) ? ms : new Date($(id).value).getTime());
    const start = keep('eStart', editing.start);
    const end = keep('eEnd', editing.end);
    const brkMin = Math.max(0, Math.round(Number($('eBreak').value) || 0));
    const brk = brkMin * 60000;
    if (!(end > start)) { e.preventDefault(); $('eErr').textContent = T('Кінець має бути пізніше за початок.'); return; }
    if (brk >= end - start) { e.preventDefault(); $('eErr').textContent = T('Перерви довші за саму зміну.'); return; }
    // Перерви не міняли — лишаємо як були (у межах зміни); змінили — один блок у кінці (точні межі не важливі)
    const sameBreaks = brkMin === Math.round(breakMs(editing) / 60000);
    const breaks = sameBreaks
      ? editing.breaks.filter((b) => b.start < end && (b.end ?? end) > start).map((b) => ({ start: Math.max(b.start, start), end: Math.min(b.end ?? end, end) }))
      : (brk ? [{ start: end - brk, end }] : []);
    const timeChanged = start !== editing.start || end !== editing.end || !sameBreaks;
    // Види роботи: змінили перемикання — нові; змінили лише початок / кінець — перемикання в межах зміни
    let segs, typesChanged = false;
    if (eSegs) {
      readEditWork();
      const types = wTypes();
      const sw = eSegs.map((g, i) => ({ t: g.t, n: typeName(typeById(types, g.t)) || g.n || '', at: i === 0 ? start : g.at }));
      for (let i = 1; i < sw.length; i++) {
        if (!(sw[i].at > sw[i - 1].at && sw[i].at < end)) { e.preventDefault(); $('eErr').textContent = T('Час перемикання — між початком і кінцем зміни, по порядку.'); return; }
      }
      const next = switchesOf({ start, end, segs: sw }, types).map((g) => ({ t: g.t, n: g.n, at: g.at }));
      const was = switchesOf(editing, types);
      typesChanged = next.length !== was.length || next.some((g, i) => g.t !== was[i].t || (i > 0 && g.at !== was[i].at));
      if (typesChanged) segs = next;
    }
    if (!segs && Array.isArray(editing.segs) && editing.segs.length && (start !== editing.start || end !== editing.end)) segs = fitSegs(editing.segs, start, end);
    store.put({
      ...editing,
      start, end, breaks,
      ...(segs ? { segs } : {}),
      note: $('eNote').value.trim(),
      // Змінив час чи вид роботи — позначка «змінено водієм» (бачить керівник); у хмарі без неї база не прийме
      ...((timeChanged || typesChanged) && profile ? { driverEditedAt: Date.now() } : {}),
    });
  }
  editing = null;
});

// ---------- Відображення водія ----------
function renderNow() {
  const s = active();
  const now = Date.now();
  const main = $('mainBtn'), brk = $('breakBtn'), st = $('status');
  if (!s) {
    st.textContent = T('Не на зміні'); st.className = 'status';
    $('timer').textContent = '00:00:00';
    $('sub').innerHTML = '&nbsp;';
    setIconText(main, 'play', T('Почати роботу')); main.className = 'btn big start';
    brk.hidden = true;
  } else {
    const paused = onBreak(s);
    const kind = typesOn(s, now) ? currentOf(s, wTypes()) : null;
    st.textContent = paused ? T('Перерва') : kind ? T('На зміні · {0}', kindName(kind)) : T('У дорозі');
    st.className = 'status ' + (paused ? 'pause' : 'on');
    $('timer').textContent = clock(workMs(s, now));
    const b = breakMs(s, now);
    $('sub').textContent = T('Почато о {0}', timeFmt.format(s.start)) + (b >= 60000 ? T(' · перерви {0}', hm(b)) : '');
    setIconText(main, 'stop', T('Закінчити роботу')); main.className = 'btn big stop';
    brk.hidden = false;
    if (paused) setIconText(brk, 'play', T('Продовжити')); else setIconText(brk, 'coffee', T('Перерва'));
    brk.classList.toggle('active', paused);
  }
  renderWork(s, now);
  renderLiveBars(s, now);
  $('sToday').textContent = hm(totalSince(shifts, startOfDay()));
  $('sWeek').textContent = hm(totalSince(shifts, startOfWeek()));
  $('sMonth').textContent = hm(totalSince(shifts, startOfMonth()));
  renderRemind();
}

function renderMorphPill(s, now = Date.now()) {
  const dot = $('nowMorphDot'), txt = $('nowMorphText'), hint = $('nowMorphHint');
  if (!dot || !txt || !hint) return;
  if (!s) {
    dot.className = 'now-morph-dot ready';
    txt.textContent = T('Почати роботу');
    hint.textContent = typesOn(null, now) ? T('Натисни, щоб почати зміну або вибрати вид роботи') : T('Натисни, щоб почати зміну');
    return;
  }
  const paused = onBreak(s);
  const kind = typesOn(s, now) ? currentOf(s, wTypes()) : null;
  dot.className = 'now-morph-dot ' + (paused ? 'brk' : 'on');
  txt.textContent = `${paused ? T('Перерва') : kind ? kindName(kind) : T('У дорозі')} · ${clock(workMs(s, now))}`;
  hint.textContent = T('Натисни: зміна, перерва або вид роботи');
}

function renderLiveBars(s = active(), now = Date.now()) {
  renderMorphPill(s, now);
  const mainVisible = !$('mainView').hidden;
  const pill = $('topLivePill');
  const bar = $('nowBar');
  if (!s || !mainVisible) {
    if (pill) pill.hidden = true;
    if (bar) bar.hidden = true;
    document.body.classList.remove('has-nowbar');
    return;
  }
  const paused = onBreak(s);
  const txt = clock(workMs(s, now));
  if (pill) {
    pill.hidden = false;
    pill.classList.toggle('pause', paused);
    $('topLiveTime').textContent = txt;
  }
  const showBar = currentTab !== 'driver';
  if (bar) {
    bar.hidden = !showBar;
    document.body.classList.toggle('has-nowbar', showBar);
    if (showBar) {
      $('nowBarTime').textContent = txt;
      const kind = typesOn(s, now) ? currentOf(s, wTypes()) : null;
      $('nowBarSub').textContent = paused ? T('Перерва') : kind ? kindName(kind) : T('У дорозі');
      $('nowBarDisc').classList.toggle('brk', paused);
      setIconText($('nowBarBreak'), paused ? 'play' : 'pause', '');
    }
  }
}

function renderHistory() {
  const list = $('history');
  list.replaceChildren();
  const done = shifts.filter((s) => s.end != null).sort((a, b) => b.start - a.start);
  $('empty').hidden = done.length > 0;
  const groups = new Map();
  for (const s of done) {
    const k = +startOfDay(new Date(s.start));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  for (const [day, items] of groups) {
    const h = document.createElement('li');
    h.className = 'day';
    const label = dayFmt.format(day);
    h.append(Object.assign(document.createElement('span'), { textContent: label[0].toUpperCase() + label.slice(1) }));
    h.append(Object.assign(document.createElement('span'), { textContent: hm(items.reduce((a, s) => a + workMs(s), 0)) }));
    list.append(h);
    for (const s of items) {
      const li = document.createElement('li');
      li.className = 'shift';
      const left = document.createElement('div');
      left.append(Object.assign(document.createElement('div'), { className: 't', textContent: `${timeFmt.format(s.start)} – ${timeFmt.format(s.end)}` }));
      const b = breakMs(s);
      const meta = [b >= 60000 ? T('перерви {0}', hm(b)) : '', s.note].filter(Boolean).join(' · ');
      if (meta) left.append(Object.assign(document.createElement('div'), { className: 'n', textContent: meta }));
      const kinds = profile ? shiftTypesEl(s, wTypes()) : null; // види роботи (якщо не лише «за замовчуванням»)
      if (kinds) left.append(kinds);
      if (s.driverEditedAt) left.append(driverMark(s)); // змінив сам водій
      if (s.editedBy && s.editedBy !== profile?.uid) left.append(editedMark(s)); // виправив керівник
      li.append(left, Object.assign(document.createElement('div'), { className: 'd', textContent: hm(workMs(s)) }));
      li.addEventListener('click', () => openEdit(s));
      list.append(li);
    }
  }
}

// ---------- Вид роботи (довіз людей, бадання, …) ----------
// Перед зміною — плитки «Що робиш?» (вибрано вид «за замовчуванням»); під час зміни — «Зараз»:
// натиснув інший вид — він почався з цієї хвилини (попередній закрито), кілька секунд можна «Скасувати».
let workTypes = [];  // види фірми (feed); без входу — немає
let picked = null;   // вибраний до початку зміни
const wTypes = () => (profile ? workTypes : []);
// Вибір видно, коли видів щонайменше два; давню зміну (забули закінчити) не перемикаємо
const typesOn = (s, now) => choosing(wTypes()) && !(s && now - s.start > STALE_MS);
const kindName = (g) => typeName(typeById(wTypes(), g.t)) || g.n || T('Інше');
onFeed((st) => {
  if (st.workTypes === workTypes) return;
  workTypes = st.workTypes;
  if (store) renderNow();
});

function renderWork(s, now) {
  const types = wTypes();
  const on = typesOn(s, now);
  $('wkBox').hidden = !on;
  if (!on) { $('wkDay').hidden = true; return; }
  const act = activeTypes(types);
  if (!act.some((t) => t.id === picked)) picked = defaultType(types)?.id || null;
  const cur = s ? currentOf(s, types) : null;
  const per = s ? workByType(s, types, -Infinity, Infinity, now) : new Map();
  $('wkLabel').textContent = s ? T('Зараз') : T('Що робиш?');
  const tiles = act.map((t) => {
    const sel = s ? t.id === cur.t : t.id === picked;
    const sub = s
      ? (sel ? T('з {0}', timeFmt.format(cur.at)) : per.get(t.id) >= 60000 ? shortHours(per.get(t.id)) : typeHint(t))
      : (t.def ? T('за замовчуванням') : typeHint(t));
    return { id: t.id, sel, sub, name: typeName(t), look: t.color + t.icon };
  });
  const box = $('wkList');
  const key = JSON.stringify(tiles);
  if (box.dataset.k !== key) { // плитки перемальовуємо лише коли щось змінилось (renderNow — щосекунди)
    box.dataset.k = key;
    box.replaceChildren(...tiles.map((x) => {
      const t = typeById(types, x.id);
      const b = paint(Object.assign(document.createElement('button'), { type: 'button', className: 'wk-tile' + (x.sel ? ' on' : '') }), t);
      b.dataset.id = x.id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(x.sel));
      b.append(typeIcon(t, 'wk-ico'), Object.assign(document.createElement('b'), { textContent: x.name }),
        Object.assign(document.createElement('small'), { textContent: x.sub || '\u00a0' }));
      return b;
    }));
  }
  // Зміна — по видах (коли їх щонайменше два)
  const parts = sortByType([...per].filter(([, ms]) => ms >= 60000), types);
  const day = $('wkDay');
  day.hidden = parts.length < 2;
  const k2 = parts.map(([id, ms]) => id + ':' + Math.floor(ms / 60000)).join();
  if (parts.length >= 2 && day.dataset.k !== k2) {
    day.dataset.k = k2;
    const look = typeLookup(types, [s]);
    day.replaceChildren(...parts.map(([id, ms]) => {
      const c = paint(document.createElement('span'), typeById(types, id) || { color: 7 });
      c.append(`${look.get(id)?.name || T('Інше')} `, Object.assign(document.createElement('b'), { textContent: shortHours(ms) }));
      return c;
    }));
  }
}

$('wkList').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b || !store) return;
  const id = b.dataset.id;
  const s = active();
  const now = Date.now();
  if (!s) { picked = id; renderNow(); return; }
  if (!typesOn(s, now)) return;
  const segs = switchTo(s, id, wTypes(), now);
  if (!segs) {
    if (currentOf(s, wTypes()).t !== id) alert(T('Забагато перемикань за одну зміну. Закінчи зміну й почни нову.'));
    return;
  }
  const before = Array.isArray(s.segs) ? s.segs.map((g) => ({ ...g })) : null;
  store.put({ ...copy(s), segs });
  showSwitched(s, before, segs);
});

// Підказка «Тепер: Бадання · Довіз людей: 2 год» з «Скасувати»
let undoState = null, toastTimer = null;
const segsKey = (l) => (Array.isArray(l) ? l.map((g) => `${g.t}@${g.at}`).join() : '');
function showSwitched(s, before, segs) {
  const last = segs[segs.length - 1], prev = segs[segs.length - 2];
  $('wkToastText').textContent = T('Тепер: {0}', kindName(last));
  $('wkToastSub').textContent = prev && last.at > s.start
    ? T('{0}: {1} (до {2})', kindName(prev), shortHours(workInRange({ start: prev.at, end: last.at, breaks: s.breaks }, prev.at, last.at)), timeFmt.format(last.at))
    : '';
  undoState = { id: s.id, before, segs: segsKey(segs) };
  $('wkToast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('wkToast').hidden = true;
  undoState = null;
}
$('wkUndo').addEventListener('click', () => {
  const u = undoState, s = active();
  hideToast();
  if (!u || !s || s.id !== u.id || segsKey(s.segs) !== u.segs) return; // зміну вже змінили — нічого не чіпаємо
  const next = copy(s);
  if (u.before) next.segs = u.before; else delete next.segs;
  store.put(next);
});

function render() {
  renderNow(); renderHistory(); renderMyTabs();
  $('histMore').hidden = !store?.loadAll || store.full || !shifts.length;
}
$('histMore').addEventListener('click', () => { store?.loadAll?.(); });

// ---------- «Мій час»: плитки «Завдання» / «Історія змін» ----------
// На телефоні — розділи по одному (не розтягується); на широкому екрані видно обидва.
const MY_SEC = 'driver-my-sec';
let mySec = null, taskSum = null;
try { mySec = localStorage.getItem(MY_SEC); } catch { /* немає доступу */ }
function setMySec(v) {
  mySec = v;
  try { if (v) localStorage.setItem(MY_SEC, v); else localStorage.removeItem(MY_SEC); } catch { /* немає доступу */ }
  renderMyTabs();
}
for (const b of document.querySelectorAll('#myTabs button')) {
  b.addEventListener('click', () => setMySec(mySec === b.dataset.sec ? null : b.dataset.sec)); // ще раз — згорнути
}
document.addEventListener('mytasks', (e) => { taskSum = e.detail; renderMyTabs(); });
function renderMyTabs() {
  const tasksOn = !!taskSum; // плитка «Завдання» — лише водіям
  if (mySec === 'tasks' && !tasksOn) mySec = null;
  const tabs = $('myTabs');
  tabs.querySelector('[data-sec=tasks]').hidden = !tasksOn;
  tabs.classList.toggle('one', !tasksOn);
  for (const b of tabs.querySelectorAll('button')) b.classList.toggle('on', b.dataset.sec === mySec);
  tabs.classList.toggle('picked', !!mySec);
  for (const n of document.querySelectorAll('#driverView [data-msec]')) n.classList.toggle('msec-off', n.dataset.msec !== mySec);
  // Підписи на плитках
  if (taskSum) {
    const t = $('mtTasks');
    t.textContent = taskSum.active ? T('Моїх: {0}{1}', taskSum.active, taskSum.free ? T(' · вільних: {0}', taskSum.free) : '')
      : taskSum.free ? T('Потрібен водій: {0}', taskSum.free) : taskSum.done ? T('Виконано цього місяця: {0}', taskSum.done) : T('Нових немає');
    t.classList.toggle('warn', !!(taskSum.active || taskSum.free));
  }
  const last = shifts.filter((s) => s.end != null).sort((a, b) => b.start - a.start)[0];
  $('mtHist').textContent = last ? T('Остання: {0} · {1}', dayFmt.format(last.start).replace(/^\S+,\s*/, ''), hm(workMs(last))) : T('Ще немає змін');
  const badge = $('dockTaskBadge');
  if (badge) {
    const cnt = (taskSum?.active || 0) + (taskSum?.free || 0);
    badge.textContent = String(cnt);
    badge.hidden = !cnt;
  }
  syncDockActive();
}

function setShifts(list) {
  shifts = list;
  render();
}

// ---------- Екрани ----------
let currentTab = 'driver';
function syncDockActive() {
  const tasksBtn = document.querySelector('#bottomDock [data-dock=tasks]');
  const activeDock = currentTab === 'driver' && mySec === 'tasks' && tasksBtn && !tasksBtn.hidden ? 'tasks' : currentTab;
  for (const b of document.querySelectorAll('#bottomDock button[data-dock]')) {
    b.classList.toggle('on', b.dataset.dock === activeDock);
  }
}

function show(view) {
  if (view !== 'loading') window.bootStarted?.(); // апка стартувала — сторож завантаження більше не потрібен
  document.body.classList.toggle('app-on', view === 'main');
  if (view !== 'main') closeMenu();
  $('loading').hidden = view !== 'loading';
  $('authView').hidden = view !== 'auth';
  $('authHero').hidden = view !== 'auth';
  $('loginInstall').hidden = view !== 'auth' || isInstalled();
  $('loginVer').hidden = view !== 'auth';
  $('loginLangBox').hidden = view !== 'auth';
  document.body.classList.toggle('auth', view === 'auth');
  $('waitView').hidden = view !== 'wait';
  $('mainView').hidden = view !== 'main';
  if ($('langQuickBtn')) $('langQuickBtn').hidden = view !== 'main';
  if ($('bottomDock')) $('bottomDock').hidden = view !== 'main';
  if (view !== 'main') renderLiveBars(null);
}

function setTab(tab) {
  currentTab = tab;
  for (const b of document.querySelectorAll('.side-nav button')) b.classList.toggle('on', b.dataset.tab === tab);
  syncDockActive();
  $('pageTitle').textContent = { today: T('Сьогодні'), reports: T('Звіт Excel'), cars: T('Машини'), manager: T('Персонал'), settings: T('Налаштування'), mileage: T('Кілометраж'), calendar: T('Календар'), projects: T('Проєкти') }[tab] || T('Мій час');
  closeMenu();
  closeProfile();
  setMorphOpen(false);
  $('todayView').hidden = tab !== 'today';
  $('reportsView').hidden = tab !== 'reports';
  $('driverView').hidden = tab !== 'driver';
  $('managerView').hidden = tab !== 'manager';
  $('settingsView').hidden = tab !== 'settings';
  $('mileageView').hidden = tab !== 'mileage';
  $('calendarView').hidden = tab !== 'calendar';
  $('projectsView').hidden = tab !== 'projects';
  $('carsView').hidden = tab !== 'cars';
  renderLiveBars();
  const boss = profile?.role === 'manager' || profile?.role === 'lead'; // адміністратор або керівник проєкту
  if (tab === 'today' && boss) cloud.whenReady().then(() => { if (!$('todayView').hidden) startToday(profile); });
  else stopToday();
  if (tab === 'reports' && boss) cloud.whenReady().then(() => { if (!$('reportsView').hidden) startReports(profile); });
  else stopReports();
  if (tab === 'cars' && boss) { startCars(profile); startCarPhotos(profile); } else { stopCars(); stopCarPhotos(); }
  if (tab === 'calendar') startCalendar(profile); else stopCalendar();
  if (tab === 'projects' && (boss || profile?.role === 'hr')) startProjects(profile); else stopProjects();
  if (tab === 'mileage') startMileage(profile); else stopMileage();
  if (tab === 'settings') { showSettings(profile); refreshInstall(); }
  if (tab === 'manager') {
    cloud.whenReady().then(() => { if (!$('managerView').hidden) startManager(profile); });
  } else stopManager();
}
for (const b of document.querySelectorAll('.side-nav button')) b.addEventListener('click', () => setTab(b.dataset.tab));

// ---------- Нижня панель One UI і шторка «Меню» (телефон) ----------
const DOCK_TABS = {
  boss: ['today', 'manager', 'calendar', 'reports', 'more'],
  driver: ['driver', 'tasks', 'mileage', 'calendar', 'more'],
  emp: ['driver', 'mileage', 'settings', 'more'],
  hr: ['calendar', 'projects', 'settings', 'more'],
  local: ['driver', 'mileage', 'settings', 'more'],
};
function updateBottomDock(role, kind) {
  const key = !role ? 'local' : role === 'hr' ? 'hr' : kind === 'emp' ? 'emp' : (role === 'manager' || role === 'lead') ? 'boss' : 'driver';
  const showTabs = DOCK_TABS[key];
  for (const b of document.querySelectorAll('#bottomDock button[data-dock]')) {
    b.hidden = !showTabs.includes(b.dataset.dock);
  }
  syncDockActive();
}

const TAB_ICONS = { today: 'pulse', driver: 'clock', mileage: 'gauge', calendar: 'calendar', manager: 'users', reports: 'sheet', cars: 'car', projects: 'folder', settings: 'sliders' };
function openMoreSheet() {
  const dlg = $('moreSheet');
  if (!dlg) return;
  const p = profile;
  setAvatar($('moreAvatar'), p?.name, p?.photo);
  $('moreName').textContent = p ? p.name : T('Цей пристрій');
  $('moreRole').textContent = p ? (ROLE_NAMES[p.role] || '') : T('Без входу');
  $('moreEmail').textContent = p?.email || '';
  $('moreLogout').hidden = !p;

  const list = $('moreList');
  list.replaceChildren();
  const inDock = new Set([...document.querySelectorAll('#bottomDock button[data-dock]')].filter((b) => !b.hidden).map((b) => b.dataset.dock));
  for (const sb of document.querySelectorAll('.side-nav button[data-tab]')) {
    if (sb.hidden) continue;
    const tab = sb.dataset.tab;
    if (inDock.has(tab) && tab !== 'settings') continue;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'more-item' + (currentTab === tab ? ' on' : '');
    const ico = Object.assign(document.createElement('span'), { className: 'more-ico' });
    ico.append(iconEl(TAB_ICONS[tab] || 'folder'));
    item.append(ico, Object.assign(document.createElement('span'), { textContent: sb.textContent.trim() }), Object.assign(document.createElement('span'), { className: 'more-chev', textContent: '›' }));
    item.addEventListener('click', () => { dlg.close(); setTab(tab); });
    list.append(item);
  }
  const langItem = document.createElement('button');
  langItem.type = 'button';
  langItem.className = 'more-item';
  const lIco = Object.assign(document.createElement('span'), { className: 'more-ico' });
  lIco.append(iconEl('globe'));
  langItem.append(lIco, Object.assign(document.createElement('span'), { textContent: T('Мова') }), Object.assign(document.createElement('span'), { className: 'more-chev', textContent: ($('langQuickCode')?.textContent || 'UK') + ' ›' }));
  langItem.addEventListener('click', () => { dlg.close(); openLangSheet(); });
  list.append(langItem);
  dlg.showModal();
}

$('bottomDock')?.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dock]');
  if (!b) return;
  const d = b.dataset.dock;
  if (d === 'more') { openMoreSheet(); return; }
  if (d === 'tasks') {
    setMySec('tasks');
    if (currentTab !== 'driver') setTab('driver'); else syncDockActive();
    $('taskBox')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (d === 'driver') {
    if (mySec === 'tasks') setMySec('hist');
    if (currentTab !== 'driver') setTab('driver'); else { syncDockActive(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    return;
  }
  setTab(d);
});

$('moreClose')?.addEventListener('click', () => $('moreSheet')?.close());
$('moreSheet')?.addEventListener('click', (e) => { if (e.target === $('moreSheet')) $('moreSheet').close(); });
$('moreLogout')?.addEventListener('click', () => { $('moreSheet')?.close(); $('logoutBtn').click(); });
$('topLivePill')?.addEventListener('click', () => setTab('driver'));
$('nowBarOpen')?.addEventListener('click', () => setTab('driver'));
$('nowBarBreak')?.addEventListener('click', () => $('breakBtn').click());
$('nowBarStop')?.addEventListener('click', () => $('mainBtn').click());

// ---------- Бічне меню (телефон) ----------
function closeMenu() { document.body.classList.remove('menu-open'); }
$('menuBtn').addEventListener('click', () => document.body.classList.add('menu-open'));
$('scrim').addEventListener('click', closeMenu);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

const ROLE_NAMES = { manager: T('Адміністратор'), lead: T('Керівник проєкту'), driver: T('Водій'), hr: T('Кадри') };

// Меню за роллю. Кадри: лише Календар, Проєкти (свої, перегляд) і Налаштування.
// Адміністратор і керівник проєкту відкривають апку на «Сьогодні» (хто на зміні, що потребує уваги).
const homeTab = (role) => (role === 'hr' ? 'calendar' : role === 'manager' || role === 'lead' ? 'today' : 'driver');
// Працівник (kind 'emp'): лише «Мій час», «Кілометраж» і «Налаштування» (календар і проєкти — для водіїв)
function roleNav(role, kind) {
  const nav = (tab) => document.querySelector(`.side-nav [data-tab=${tab}]`);
  nav('calendar').hidden = kind === 'emp';
  nav('driver').hidden = role === 'hr';
  nav('mileage').hidden = role === 'hr';
  const boss = role === 'manager' || role === 'lead';
  $('navToday').hidden = !boss;
  $('navReports').hidden = !boss; // Excel: адміністратор — усі, керівник проєкту — лише свої люди
  $('navManager').hidden = !boss;
  $('navProjects').hidden = !boss && role !== 'hr';
  $('navCars').hidden = !boss;
  updateBottomDock(role, kind);
}
function fillUser(p) {
  $('userName').textContent = p ? p.name : T('Цей пристрій');
  $('sideRole').textContent = p ? (ROLE_NAMES[p.role] || '') : T('Без входу');
  $('sideEmail').textContent = p?.email || '';
  setAvatar($('sideAvatar'), p?.name, p?.photo);
  $('logoutBtn').hidden = !p;
}

function updateModeNote() {
  if (!profile) {
    $('modeNote').textContent = T('Дані зберігаються лише на цьому пристрої.');
  } else {
    $('modeNote').textContent = navigator.onLine
      ? T('Дані синхронізуються з хмарою.')
      : T('Без інтернету: зміни збережено, синхронізуються пізніше.');
  }
}
addEventListener('online', updateModeNote);
addEventListener('offline', updateModeNote);

// ---------- Вхід ----------
const EMAIL_KEY = 'driver-last-email';
try {
  const saved = localStorage.getItem(EMAIL_KEY);
  if (saved) $('aEmail').value = saved;
} catch { /* сховище недоступне */ }

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('aEmail').value.trim();
  const pass = $('aPass').value;
  const remember = $('aRemember').checked;
  $('authSubmit').disabled = true;
  $('aErr').textContent = '';
  try {
    rememberLoginPass(pass);
    await cloud.signIn(email, pass, remember);
    try {
      if (remember) localStorage.setItem(EMAIL_KEY, email);
      else localStorage.removeItem(EMAIL_KEY);
    } catch { /* сховище недоступне */ }
    $('aPass').value = '';
  } catch (err) {
    $('aErr').textContent = cloud.authError(err);
  } finally {
    $('authSubmit').disabled = false;
  }
});

$('resetBtn').addEventListener('click', async () => {
  const email = $('aEmail').value.trim();
  if (!email) { $('aErr').textContent = T('Введи email, і ми надішлемо посилання для зміни пароля.'); return; }
  try {
    await cloud.resetPassword(email);
    $('aErr').textContent = T('Лист для зміни пароля надіслано на {0}', email);
  } catch (err) {
    $('aErr').textContent = cloud.authError(err);
  }
});

$('logoutBtn').addEventListener('click', async () => {
  if (!confirm(T('Вийти з облікового запису?'))) return;
  // Без інтернету не всі зміни ще на сервері — після виходу вони пропали б
  if (!(await cloud.syncedWithin(4000)) && !confirm(T('Не всі зміни ще відправлено на сервер (немає інтернету). Якщо вийти зараз — вони пропадуть. Все одно вийти?'))) return;
  cloud.secureLogout();
});
$('waitLogout').addEventListener('click', () => cloud.secureLogout());

// Зміни, записані на цьому пристрої до входу, переносимо в обліковий запис
function offerMigration() {
  const local = loadLocal();
  if (!local.length) return;
  if (!confirm(T('На цьому пристрої є {0} змін(и), записаних без входу. Перенести їх у твій обліковий запис?', local.length))) return;
  for (const s of local) store.put({ ...s, id: newId() });
  try { localStorage.removeItem(KEY); } catch { /* немає доступу */ }
}

function onProfile(p) {
  // Людину видалили з апки: вийти й стерти її дані з телефона (далі — екран входу, де пароль уже не підійде)
  if (p?.role === 'deleted') { cloud.secureLogout(); return; }
  saveSession(p);
  syncLang(p);
  const wasOptimistic = !!profile?.optimistic;
  const sameUser = !!(p && profile && p.uid === profile.uid && p.role === profile.role && (p.kind || '') === (profile.kind || ''));

  // Нічого не змінилось (повторний виклик) — лише оновити ім'я
  if (sameUser && !wasOptimistic && !p.error) {
    profile.name = p.name;
    profile.photo = p.photo || null;
    fillUser(profile);
    return;
  }

  // Швидкий старт, але сервер поки недоступний (немає інтернету): лишаємо екран, пишемо в чергу бази
  if (p?.error && wasOptimistic && p.uid === profile.uid) {
    if (store?.queued) {
      const pending = store.queued;
      store = cloudStore(profile, cachingSetShifts(profile.uid));
      for (const [op, arg] of pending) store[op](arg);
    }
    $('modeNote').textContent = T('Немає зв\'язку з сервером: зміни збережено на телефоні, синхронізуються пізніше.');
    return;
  }

  const pending = sameUser ? (store?.queued || []) : [];
  store?.stop();
  if (!sameUser) { stopToday(); stopReports(); stopManager(); stopCalendar(); stopProjects(); stopCars(); stopCarPhotos(); stopInbox(); stopMyTasks(); stopNotices(); stopOdo(); stopOdoPhotosDriver(); stopMonthly(); stopPush(); stopFeed(); }
  profile = p;
  if (!p) {
    store = null;
    shifts = [];
    $('aErr').textContent = '';
    show('auth');
    return;
  }
  fillUser(p);
  if (!ACTIVE.includes(p.role)) {
    // Обліковий запис ще не підтверджено керівником або доступ закрито
    store = null;
    shifts = [];
    const off = p.role === 'disabled';
    $('waitTitle').textContent = off ? T('Доступ закрито') : T('Очікує підтвердження');
    $('waitText').textContent = off
      ? T('Керівник закрив доступ для цього облікового запису. Звернися до керівника.')
      : T('Обліковий запис {0} ще не підтверджено. Попроси керівника відкрити тобі доступ, потім онови сторінку.', p.email);
    if (p.error) $('waitText').textContent += T(' (Немає зв\'язку з базою — перевір інтернет.)');
    show('wait');
    return;
  }
  store = cloudStore(p, cachingSetShifts(p.uid));
  updatePushProfile(p);
  for (const [op, arg] of pending) store[op](arg); // натискання, зроблені під час запуску
  roleNav(p.role, p.kind);
  checkFirstPass(p); // тимчасовий пароль — придумати свій
  setEmpCar(p.kind === 'emp' ? p.uid : null, p.myCar);
  cloud.setScope(p);
  if (!sameUser) { startFeed(p); startInbox(p); startMyTasks(); startNotices(p); if (p.role !== 'hr') { startOdo(p); startOdoPhotosDriver(p); } startMonthly(p); startPush(p); }
  if (!sameUser) setTab(homeTab(p.role));
  show('main');
  updateModeNote();
  if (!sameUser) setTimeout(firstDayTips, 800); // щойно увійшов за запрошенням — підказки першого дня
  if (p.error) showCloudError(p.error);
  if (!sameUser && p.role !== 'hr') offerMigration();
}

// ---------- Старт ----------
initOdo(() => shifts);

// «Мій час»: на якій машині водій сьогодні (або востаннє / закріплена)
function renderNowCar() {
  const n = profile && profile.role !== 'hr' ? driverCarEl(profile.uid, [...carKmList, ...ownKm()], true, getPersonal()) : null;
  $('nowCar').replaceChildren(...(n ? [n] : []));
}
let carKmList = [];
onFeed((st) => {
  carKmList = st.carKm;
  renderNowCar();
});
// Працівник змінив свою машину — оновити «Мій час» і збережений профіль
document.addEventListener('own-car-changed', () => {
  if (profile) { profile.myCar = getPersonal() ? { plate: getPersonal().plate, model: getPersonal().model } : null; saveSession(profile); }
  renderNowCar();
});
// Свої записи кілометражу з машиною (у працівника — своя машина, її немає серед машин фірми)
let ownKmList = [];
const ownKm = () => ownKmList;
document.addEventListener('own-km', (e) => { ownKmList = e.detail || []; renderNowCar(); });
// Ім'я змінено в налаштуваннях: оновити меню; нові зміни підписуються новим ім'ям
onProfileName((p) => { fillUser(p); setUserName(p.name); });

// Сповіщення: натиснув — перейти до події в календарі / до списку водіїв
function goTo(go) {
  if (go.notice) { openNotice(go.notice); return; }
  setTab(go.tab);
  if (go.tab === 'manager') setStaff('drivers'); // нові користувачі — у «Водіях»
  if (go.tab === 'calendar') showDate(go.date || dayKeyNow(), go.project);
}
initInbox(goTo);
initToday({ openTab: (tab, date, project) => { setTab(tab); if (tab === 'calendar' && date) showDate(date, project); } });

// Натиснули на пуш-сповіщення: адреса …/#go={"tab":…} — перейти туди, коли апка готова
function goFromUrl(url) {
  const m = /#go=(.+)$/.exec(url || '');
  if (!m) return;
  let go = null;
  try { go = JSON.parse(decodeURIComponent(m[1])); } catch { return; }
  history.replaceState(null, '', location.pathname + location.search);
  let tries = 0;
  const run = () => {
    if (!profile || profile.optimistic || $('mainView').hidden) { if (++tries < 40) setTimeout(run, 500); return; }
    // Оголошення ще не підвантажилось — трохи зачекати
    if (go.notice && !onFeedNotices().some((n) => n.id === go.notice) && ++tries < 40) { setTimeout(run, 500); return; }
    goTo(go);
  };
  run();
}
let feedNotices = [];
const onFeedNotices = () => feedNotices;
onFeed((st) => { feedNotices = st.notices; });
goFromUrl(location.hash);
addEventListener('hashchange', () => {
  goFromUrl(location.hash);
  // Посилання-запрошення відкрили у вже відкритій апці
  const invite = cloud.cloudEnabled ? inviteToken() : null;
  if (invite) startOnboard(invite, { signedInAs: profile && !profile.optimistic ? profile.name : loadSession()?.name || null });
});
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'open') goFromUrl(e.data.url); });
const dayKeyNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function boot() {
  applyPrefs();
  // Посилання-запрошення …/#i=ТОКЕН: перший вхід (якщо на телефоні вже хтось увійшов — спершу вийти)
  const invite = cloud.cloudEnabled ? inviteToken() : null;
  if (invite) startOnboard(invite, { signedInAs: loadSession()?.name || null });
  if (!cloud.cloudEnabled) {
    store = localStore(setShifts);
    fillUser(null);
    updateBottomDock(null, null);
    setTab('driver');
    show('main');
    updateModeNote();
    return;
  }
  // Швидкий старт: якщо на цьому телефоні вже входили — одразу показуємо «Мій час»
  const cached = loadSession();
  if (cached) {
    profile = { ...cached, optimistic: true };
    fillUser(profile);
    store = queuedStore();
    roleNav(cached.role, cached.kind);
    setEmpCar(cached.kind === 'emp' ? cached.uid : null, cached.myCar);
    cloud.setScope(cached);
    startFeed(cached);
    startInbox(cached);
    startMyTasks();
    startNotices(cached);
    if (cached.role !== 'hr') { startOdo(cached); startOdoPhotosDriver(cached); }
    startMonthly(cached);
    startPush(cached);
    setTab(homeTab(cached.role));
    show('main');
    setShifts(loadCachedShifts(cached.uid));
    $('modeNote').textContent = T('Синхронізація…');
  } else {
    show('loading');
  }
  try {
    await cloud.initCloud();
    // Помилка під час входу не повинна лишати «Завантаження…» назавжди — показуємо її і кнопку «Оновити апку»
    cloud.onUser((p) => {
      try { onProfile(p); } catch (e) { console.error(e); window.bootFail?.(e?.message || e); }
    });
  } catch (e) {
    // SDK не завантажився (напр., перший запуск без інтернету) — працюємо локально
    console.error(e);
    store = localStore(setShifts);
    fillUser(null);
    updateBottomDock(null, null);
    setTab('driver');
    show('main');
    $('modeNote').textContent = T('⚠ Не вдалося підключитися до хмари — дані зберігаються на цьому пристрої.');
  }
}

boot();
setInterval(() => { if (store) renderNow(); }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && store) render(); });

// Оновлення апки: «Доступна нова версія» → вікно з прогресом завантаження → перезапуск
initUpdates();
