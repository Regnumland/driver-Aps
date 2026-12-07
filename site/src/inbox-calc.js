// Сповіщення — чиста логіка без DOM (tests/inbox.test.mjs).
// Будуються з даних, які апка вже має: події календаря, проєкти, оголошення, (керівнику) нові користувачі.
//   ctx = { uid, role, projects, events, users, joined: {pid: мс}, since, now }
// Елемент: { id, at, icon, text, sub, go: { tab, date?, project? } }
import { dayKey } from './mileage-calc.js';
import { keyToDate, peopleText, occursOn } from './calendar-calc.js';
import { appliesTo, holidaysByDate, isPay } from './holiday-calc.js';
import { T, LOCALE } from './i18n.js';

const DAY = 86400000;
const dateFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'long' });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export function buildItems({ uid, role, projects = [], events = [], users = [], notices = [], holidays = [], joined = {}, since = 0, now = Date.now() }) {
  const items = [];
  const proj = new Map(projects.map((p) => [p.id, p]));
  const today = dayKey(now);
  const tomorrow = dayKey(+keyToDate(today) + DAY + 3 * 3600e3);
  const startToday = +keyToDate(today);
  const evSub = (e) => [cap(dateFmt.format(keyToDate(e.date))) + (e.time ? T(' о {0}', e.time) : ''), proj.get(e.project)?.name].filter(Boolean).join(' · ');

  for (const e of events) {
    if (!proj.has(e.project)) continue;
    const go = { tab: 'calendar', date: e.date, project: e.project };
    if (e.off) {
      // Вихідний колеги: «Андрій Коваль — вихідний» · дати · причина
      if (e.by !== uid && e.createdAt >= since) {
        const days = e.dateTo && e.dateTo > e.date ? `${cap(dateFmt.format(keyToDate(e.date)))} – ${dateFmt.format(keyToDate(e.dateTo))}` : cap(dateFmt.format(keyToDate(e.date)));
        items.push({ id: `off-${e.id}`, at: e.createdAt, icon: 'umbrella', text: T('{0} — вихідний', e.byName || T('Водій')), sub: [days, e.title, proj.get(e.project)?.name].filter(Boolean).join(' · '), go });
      }
      continue;
    }
    if (e.by !== uid && e.createdAt >= since) {
      // Водію — «потрібен водій», якщо завдання ще вільне
      const ask = e.need && role === 'driver' && (e.status || 'open') === 'open';
      items.push({
        id: `new-${e.id}`, at: e.createdAt, icon: ask ? 'alarm' : 'calendar',
        text: ask ? T('Потрібен водій: «{0}»', e.title) : T('{0} додав(ла) {1} «{2}»', e.byName || T('Хтось'), e.need ? T('завдання') : T('подію'), e.title),
        sub: evSub(e) + (ask && e.byName ? T(' · від {0}', e.byName) : ''), go,
      });
    }
    const editedAt = e.editedAt || e.updatedAt;
    if (e.editedBy && e.editedBy !== uid && editedAt >= since && editedAt - e.createdAt > 2000) {
      items.push({ id: `edit-${e.id}-${editedAt}`, at: editedAt, icon: 'pencil', text: T('{0} змінив(ла) подію «{1}»', e.editedByName || T('Хтось'), e.title), sub: evSub(e), go });
    }
    // Кроки завдання — усім у проєкті, крім самого водія
    if (e.need && e.driver && e.driver !== uid) {
      if (e.takenAt >= since && (e.status === 'taken' || e.status === 'onway' || e.status === 'done')) {
        items.push({ id: `take-${e.id}-${e.takenAt}`, at: e.takenAt, icon: 'userCheck', text: T('{0} взяв(ла) завдання «{1}»', e.driverName || T('Водій'), e.title), sub: evSub(e), go });
      }
      if (e.status === 'done' && e.doneAt >= since) {
        items.push({ id: `done-${e.id}-${e.doneAt}`, at: e.doneAt, icon: 'checkCircle', text: T('{0} виконав(ла) «{1}»', e.driverName || T('Водій'), e.title), sub: evSub(e), go });
      }
    }
    const soon = occursOn(e, today) ? today : occursOn(e, tomorrow) ? tomorrow : null; // щомісячна — у день повтору
    if (soon) {
      const when = soon === today ? T('Сьогодні') : T('Завтра');
      items.push({
        id: `soon-${e.id}-${soon}`, at: Math.max(startToday, e.createdAt || 0), icon: 'alarm',
        text: `${when}: ${e.title}${e.time ? T(' о {0}', e.time) : ''}`,
        sub: [e.people ? peopleText(e.people) : '', proj.get(e.project)?.name].filter(Boolean).join(' · '), go: { ...go, date: soon },
      });
    }
  }

  // Особливі дні (свято / не працюємо / короткий день / зарплата) — як у пуш-сповіщеннях:
  // уся фірма — усім; проєкт — його людям і адміністратору; вибрані люди — їм; автору — завжди
  const mine = (h) => h.notify && (h.by === uid || h.scope === 'all'
    || (h.scope === 'project' && (appliesTo(h, uid, projects) || role === 'manager'))
    || (h.scope === 'people' && (h.people || []).includes(uid)));
  const hs = holidays.filter(mine);
  const scopeOf = (h) => (h.scope === 'all' ? T('уся фірма') : proj.get(h.project)?.name || '');
  const dayText = (k) => cap(dateFmt.format(keyToDate(k)));
  const range = (h) => (h.dateTo && h.dateTo > h.date ? `${dayText(h.date)} – ${dateFmt.format(keyToDate(h.dateTo))}` : dayText(h.date));
  const ICON = { holiday: 'party', closed: 'ban', short: 'clock', pay: 'cash', advance: 'cash' };
  const go = (k) => ({ tab: 'calendar', date: k });
  // Найближчий день виплати (з перенесенням) — у межах ~2 місяців
  const nextPay = (h) => { const m = holidaysByDate([h], today, dayKey(now + 62 * DAY), holidays); return [...m.keys()].sort()[0] || null; };
  for (const h of hs) {
    if (!(h.createdAt >= since)) continue;
    if (isPay(h)) {
      const k = nextPay(h);
      if (!k) continue;
      items.push({ id: `hol-${h.id}`, at: h.createdAt, icon: 'cash', text: (h.kind === 'pay' ? T('Зарплата: {0}', dayText(k)) : T('Аванс: {0}', dayText(k))),
        sub: [h.repeat === 'month' ? T('щомісяця, {0} числа', Number(h.date.slice(8))) : '', h.note, scopeOf(h)].filter(Boolean).join(' · '), go: go(k) });
      continue;
    }
    items.push({ id: `hol-${h.id}`, at: h.createdAt, icon: ICON[h.kind],
      text: h.kind === 'holiday' ? T('Свято: {0}', h.title) : h.kind === 'closed' ? T('Не працюємо: {0}', h.title) : T('Короткий день — до {0}', h.until),
      sub: [range(h), h.kind === 'short' ? h.title : '', scopeOf(h)].filter(Boolean).join(' · '), go: go(h.date) });
  }
  // Сьогодні / завтра
  for (const [k, isToday] of [[today, true], [tomorrow, false]]) {
    for (const h of holidaysByDate(hs, k, k, holidays).get(k) || []) {
      const t = isToday
        ? { holiday: T('Сьогодні свято — {0}', h.title), closed: T('Сьогодні не працюємо — {0}', h.title), short: T('Сьогодні короткий день — до {0}', h.until), pay: T('Сьогодні зарплата'), advance: T('Сьогодні аванс') }
        : { holiday: T('Завтра свято — {0}', h.title), closed: T('Завтра не працюємо — {0}', h.title), short: T('Завтра короткий день — до {0}', h.until), pay: T('Завтра зарплата'), advance: T('Завтра аванс') };
      items.push({ id: `hsoon-${h.id}-${k}`, at: Math.max(startToday, isToday ? 0 : startToday - 5 * 3600e3, h.createdAt || 0), icon: ICON[h.kind], text: t[h.kind],
        sub: [isPay(h) ? h.note : h.kind === 'short' ? h.title : '', scopeOf(h)].filter(Boolean).join(' · '), go: go(k) });
    }
  }

  // Оголошення мені: «прочитано» — з бази (кнопка «Прочитав»), а не з цього пристрою
  for (const n of notices) {
    if (!(n.recipients || []).includes(uid) || (n.until != null && n.until <= now)) continue;
    items.push({
      id: `note-${n.id}`, at: n.createdAt, icon: 'megaphone', read: !!n.read?.[uid],
      text: T('{0} від {1}', n.important ? T('Важливе оголошення') : T('Оголошення'), n.byName || T('керівника')),
      sub: n.text.length > 120 ? n.text.slice(0, 117) + '…' : n.text, go: { notice: n.id },
    });
  }

  if (role !== 'manager') {
    for (const [pid, at] of Object.entries(joined)) {
      const p = proj.get(pid);
      if (p) items.push({ id: `join-${pid}`, at, icon: 'folder', text: T('Тебе додали до проєкту «{0}»', p.name), sub: T('Події проєкту — у Календарі'), go: { tab: 'calendar', project: pid } });
    }
  } else {
    for (const u of users) {
      if (u.role === 'pending') {
        items.push({ id: `pend-${u.id}`, at: u.createdAt || now, icon: 'userPlus', text: T('{0} чекає підтвердження', u.name || T('Новий користувач')), sub: u.email || '', go: { tab: 'manager' } });
      }
    }
  }

  return items.filter((i) => i.at >= now - 30 * DAY).sort((a, b) => b.at - a.at).slice(0, 50);
}

// Непрочитані: новіші за «прочитати всі» і не відкриті окремо
export const isUnread = (item, seen) => ('read' in item
  ? !item.read // оголошення: доки не натиснуто «Прочитав»
  : item.at > (seen.readAll || 0) && !(seen.read || []).includes(item.id));

// Нові проєкти водія (його додали) — фіксуємо момент, коли апка це побачила
export function trackJoins(seen, projectIds, now = Date.now()) {
  if (!seen.projects) return { ...seen, projects: projectIds, joined: seen.joined || {} }; // перший запуск — без сповіщень
  const joined = { ...(seen.joined || {}) };
  for (const id of projectIds) if (!seen.projects.includes(id) && !joined[id]) joined[id] = now;
  for (const id of Object.keys(joined)) if (!projectIds.includes(id)) delete joined[id];
  return { ...seen, projects: projectIds, joined };
}
