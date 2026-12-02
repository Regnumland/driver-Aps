// Кому і що надіслати пуш-сповіщенням — чиста логіка без Firebase (tests/push-messages.test.mjs).
// Повідомлення: { uids: [uid], title, body, url, tag, text(lang) }. url — куди відкрити апку (…/#go={…}).
// title/body — українською; text('pl') → { title, body } мовою людини (users/{uid}.lang).
// Переклади — functions/i18n.js (згенеровано з i18n/strings.mjs: npm run build:i18n).
import { DICT } from './i18n.js';

const goUrl = (go) => './#go=' + encodeURIComponent(JSON.stringify(go));
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const LOCALES = { uk: 'uk-UA', ru: 'ru-RU', pl: 'pl-PL', en: 'en-GB' };

// Мова: T('…', ...args) і дати
const cache = new Map();
export function lang(id) {
  const l = LOCALES[id] ? id : 'uk';
  if (cache.has(l)) return cache.get(l);
  const d = DICT[l] || {};
  const T = (key, ...args) => (d[key] ?? key).replace(/\{(\d+)\}/g, (m, i) => (args[i] ?? ''));
  const dateFmt = new Intl.DateTimeFormat(LOCALES[l], { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'Europe/Warsaw' });
  const dayText = (key) => { const [y, m, dd] = key.split('-').map(Number); return dateFmt.format(new Date(Date.UTC(y, m - 1, dd, 12))); };
  const at = (time) => (time ? T('о {0}', time) : '');
  const when = (e) => [dayText(e.date), at(e.time)].filter(Boolean).join(' ');
  const days = (e) => (e.dateTo && e.dateTo > e.date ? `${dayText(e.date)} – ${dayText(e.dateTo)}` : dayText(e.date));
  const timeFmt = new Intl.DateTimeFormat(LOCALES[l], { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
  const clock = (ms) => timeFmt.format(new Date(ms));
  const L = { T, at, when, days, clock };
  cache.set(l, L);
  return L;
}
// Повідомлення з текстом, що залежить від мови
const msg = (m, text) => ({ ...m, ...text(lang('uk')), text: (id) => text(lang(id)) });

// Нове оголошення → усім отримувачам
export function noticePush(n) {
  return msg({
    uids: (n.recipients || []).filter((u) => u !== n.by),
    url: goUrl({ notice: n.id }),
    tag: 'notice-' + n.id,
    type: 'notice',
    icon: n.important ? 'important' : 'notice',
  }, ({ T }) => ({
    title: `${n.important ? T('❗ Важливе оголошення') : T('📢 Нове оголошення')} · ${n.byName || T('керівник')}`,
    body: cut(n.text || '', 180),
  }));
}

// Нове завдання «Потрібен водій» → водіям проєкту (не працівникам і не автору)
export function taskCreatedPush(ev, project, users) {
  if (!ev.need || (ev.status || 'open') !== 'open' || !project) return null;
  const drivers = new Set(users.filter((u) => u.role === 'driver' && !u.kind).map((u) => u.id));
  const uids = (project.members || []).filter((u) => drivers.has(u) && u !== ev.by);
  if (!uids.length) return null;
  return msg({
    uids,
    url: goUrl({ tab: 'calendar', date: ev.date, project: ev.project }),
    tag: 'task-' + ev.id,
    type: 'task',
    icon: 'task',
  }, ({ T, when }) => ({
    title: T('🚐 Потрібен водій: {0}', cut(ev.title, 60)),
    body: [when(ev), ev.people ? T('{0} люд.', ev.people) : '', project.name, ev.byName ? T('від {0}', ev.byName) : ''].filter(Boolean).join(' · '),
  }));
}

// Вихідний водія → водіям проєкту (не працівникам), кадрам, керівникам проєкту й адміністраторам; не автору
export function dayOffPush(ev, project, users, managers = []) {
  if (!ev.off || !project) return null;
  const drivers = new Set(users.filter((u) => u.role === 'driver' && !u.kind).map((u) => u.id));
  const uids = [...new Set([
    ...(project.members || []).filter((u) => drivers.has(u)),
    ...(project.hr || []), ...(project.leads || []), ...managers,
  ])].filter((u) => u && u !== ev.by);
  if (!uids.length) return null;
  return msg({ uids, url: goUrl({ tab: 'calendar', date: ev.date, project: ev.project }), tag: 'off-' + ev.id, type: 'off', icon: 'off' }, ({ T, days }) => ({
    title: T('🏖 {0} — вихідний', ev.byName || T('Водій')),
    body: [days(ev), ev.title, project.name].filter(Boolean).join(' · '),
  }));
}

// Кроки завдання (взяв / забрав людей / виконав / відмовився) → тому, хто створив завдання, і керівникам
const STEP = {
  taken: (T, n) => T('✅ {0} взяв(ла) завдання', n),
  onway: (T, n) => T('🚐 {0} забрав(ла) людей — у дорозі', n),
  done: (T, n) => T('✔️ {0} виконав(ла) завдання', n),
  open: (T, n) => T('↩️ {0} відмовився(лась) від завдання', n),
};
const STEP_ICON = { taken: 'taken', onway: 'onway', done: 'done', open: 'declined' };
export function taskStepPush(before, after, managers = []) {
  const was = before.status || 'open', now = after.status || 'open';
  if (!after.need || was === now || !STEP[now]) return null;
  const driverName = after.driverName || before.driverName;
  const driverId = after.driver || before.driver;
  const uids = [...new Set([after.by, ...managers])].filter((u) => u && u !== driverId);
  if (!uids.length) return null;
  return msg({
    uids,
    url: goUrl({ tab: 'calendar', date: after.date, project: after.project }),
    tag: 'task-' + after.id,
    type: 'step',
    icon: STEP_ICON[now],
  }, ({ T, when }) => ({
    title: STEP[now](T, driverName || T('Водій')),
    body: `${cut(after.title, 80)} · ${when(after)}`,
  }));
}

// Новий користувач чекає підтвердження → керівникам
export function pendingUserPush(user, managers) {
  if (user.role !== 'pending' || !managers.length) return null;
  return msg({
    uids: managers,
    url: goUrl({ tab: 'manager' }),
    tag: 'pending-' + user.id,
    type: 'pending',
    icon: 'pending',
  }, ({ T }) => ({
    title: T('👤 Новий користувач чекає підтвердження'),
    body: [user.name, user.email].filter(Boolean).join(' · '),
  }));
}

// ---------- Керівники проєктів ----------
// users/{uid}.leads — керівники всіх проєктів, де людина водій (members), працівник (emps) чи кадри (hr).
// За цим полем правила бази дають керівникові проєкту бачити людину, її зміни й кілометраж.
export function leadsFor(uid, projects) {
  const out = new Set();
  for (const p of projects) {
    if ([...(p.members || []), ...(p.emps || []), ...(p.hr || [])].includes(uid)) for (const l of p.leads || []) out.add(l);
  }
  return [...out].sort();
}
// Кого зачепила зміна проєкту (було й стало)
export const touchedBy = (before, after) => [...new Set([before, after].filter(Boolean)
  .flatMap((p) => [...(p.members || []), ...(p.emps || []), ...(p.hr || [])]))];

// Чи хоче людина цей вид сповіщень (users/{uid}.pushPrefs; немає налаштування — так)
export const wants = (user, type) => !(user && user.pushPrefs && user.pushPrefs[type] === false);

// ---------- За розкладом ----------
// День 'РРРР-ММ-ДД' за варшавським часом
const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' });
export const warsawKey = (ms) => keyFmt.format(new Date(ms));

// Вечірнє нагадування про завтрашні завдання:
//   водій уже взяв — йому «Завтра о 07:00 — Медкомісія»; вільне — водіям проєкту «Завтра потрібен водій»
export function tomorrowReminders(events, projects, users, tomorrow) {
  const drivers = new Set(users.filter((u) => u.role === 'driver' && !u.kind).map((u) => u.id));
  const proj = new Map(projects.map((p) => [p.id, p]));
  const out = [];
  for (const e of events) {
    if (!e.need || e.date !== tomorrow) continue;
    const p = proj.get(e.project);
    const status = e.status || 'open';
    const info = (T) => [e.people ? T('{0} люд.', e.people) : '', p?.name, e.note ? cut(e.note, 60) : ''].filter(Boolean).join(' · ');
    const url = goUrl({ tab: 'calendar', date: e.date, project: e.project });
    if ((status === 'taken' || status === 'onway') && e.driver) {
      out.push(msg({ uids: [e.driver], url, tag: 'remind-' + e.id, type: 'remind', icon: 'remind' }, ({ T, at }) => ({
        title: e.time ? T('⏰ Завтра {0} — {1}', at(e.time), cut(e.title, 50)) : T('⏰ Завтра — {0}', cut(e.title, 50)),
        body: info(T),
      })));
    } else if (status === 'open' && p) {
      const uids = (p.members || []).filter((u) => drivers.has(u));
      if (uids.length) {
        out.push(msg({ uids, url, tag: 'remind-' + e.id, type: 'remind', icon: 'remind' }, ({ T, at }) => ({
          title: T('⏰ Завтра потрібен водій: {0}', cut(e.title, 50)),
          body: [at(e.time), info(T)].filter(Boolean).join(' · '),
        })));
      }
    }
  }
  return out;
}

// Щомісячні нагадування (подія з repeat: 'month') на сьогодні → водіям проєкту, зранку.
// День повтору — те саме число, що й перший раз; у коротшому місяці — останній день.
export function monthlyOn(e, key) {
  if (e.repeat !== 'month' || key < e.date) return false;
  const [y, m, d] = key.split('-').map(Number);
  return d === Math.min(Number(e.date.slice(8)), new Date(Date.UTC(y, m, 0)).getUTCDate());
}
export function monthlyReminders(events, projects, users, today) {
  const drivers = new Set(users.filter((u) => u.role === 'driver' && !u.kind).map((u) => u.id));
  const proj = new Map(projects.map((p) => [p.id, p]));
  const out = [];
  for (const e of events) {
    const p = proj.get(e.project);
    if (!p || !monthlyOn(e, today)) continue;
    const uids = (p.members || []).filter((u) => drivers.has(u));
    if (!uids.length) continue;
    out.push(msg({ uids, url: goUrl({ tab: 'driver' }), tag: `month-${e.id}-${today}`, type: 'remind', icon: 'monthly' }, ({ T, at }) => ({
      title: T('🔁 Сьогодні: {0}', cut(e.title, 60)),
      body: [at(e.time), e.note ? cut(e.note, 120) : '', p.name].filter(Boolean).join(' · '),
    })));
  }
  return out;
}

// Почав зміну годину тому, а кілометраж за сьогодні не вписав.
// Перевірка щопівгодини: беремо зміни, що почались 60–90 хв тому — кожна потрапить рівно раз.
export function kmReminders(shifts, hasOdo, now) {
  const from = now - 90 * 60000, to = now - 60 * 60000;
  return shifts
    .filter((s) => s.end == null && s.start >= from && s.start < to && !hasOdo(s.uid, warsawKey(s.start)))
    .map((s) => msg({ uids: [s.uid], url: goUrl({ tab: 'mileage' }), tag: 'km-' + s.uid, type: 'km', icon: 'km' }, ({ T }) => ({
      title: T('⛽ Впиши кілометраж за сьогодні'),
      body: T('Зміна вже йде годину, а кілометраж на початок дня не вписано.'),
    })));
}

// Зміна йде вже 10 (і ще раз — 12) годин: «Ти ще на зміні?» — мабуть, забув натиснути «Закінчити».
// Перевірка щопівгодини: беремо зміни, що почались [N год 30 хв; N год) тому — кожна потрапить рівно раз.
export const LONG_HOURS = [10, 12];
export function longShiftReminders(shifts, now) {
  const out = [];
  for (const h of LONG_HOURS) {
    const from = now - (h * 60 + 30) * 60000, to = now - h * 60 * 60000;
    for (const s of shifts) {
      if (s.end != null || !(s.start >= from && s.start < to)) continue;
      out.push(msg({ uids: [s.uid], url: goUrl({ tab: 'driver' }), tag: 'long-' + s.uid, type: 'long', icon: 'long' }, ({ T, clock }) => ({
        title: T('⏱️ Ти ще на зміні?'),
        body: T('Зміна йде вже {0} год (з {1}). Якщо вже закінчив(ла) — відкрий апку й натисни «Закінчити».', h, clock(s.start)),
      })));
    }
  }
  return out;
}

// Тестове сповіщення на щойно увімкнений пристрій (або за кнопкою «Надіслати тест»)
export function testPush(id = 'uk') {
  const { T } = lang(id);
  return { title: T('✅ Сповіщення працюють'), body: T('Так виглядатимуть оголошення, завдання й нагадування Driver-Aps.'), url: './', tag: 'test', type: 'test', icon: 'test' };
}

// ---------- Що летить на телефон ----------
// Заголовки в перекладах починаються зі смайлика (📢, 🚐, 🏖…). На телефон шлемо його окремо:
// Android і ПК показують замість нього нашу іконку (site/push/<icon>.png), а iPhone (там своєї
// іконки в сповіщенні не буває — лише значок апки) ставить смайлик назад на початок заголовка.
const EMOJI = /^(\p{Extended_Pictographic}\uFE0F?)\s*/u;
export function pushData(m, langId = 'uk') {
  const { title = '', body = '' } = m.text ? m.text(langId) : m;
  const e = EMOJI.exec(title);
  return { title: e ? title.slice(e[0].length) : title, emoji: e ? e[1] : '', icon: m.icon || '', body: body || '', url: m.url || './', tag: m.tag || '' };
}
