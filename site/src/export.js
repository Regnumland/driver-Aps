// Звіт Excel (вкладка «Excel»): усі водії / проєкт / одна людина за період.
import { breakMs, workMs, workInRange, startOfDay } from './time.js';
import { summarizeByDriver } from './report.js';
import { buildXlsx, downloadXlsx } from './xlsx.js';
import { drivenByDay, kmForDriver } from './mileage-calc.js';
import { dailyReport, projectsOf, latin, timesheet, latinName, hoursText, segText, typeTotalLines } from './daily-calc.js';
import { workByType, addTimes, reportTypes, typeLookup, sortByType } from './work-calc.js';
export { latin };
import { T, LOCALE } from './i18n.js';

const wdFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long' });
const wdShort = new Intl.DateTimeFormat(LOCALE, { weekday: 'short' });
const ddmm = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit' });
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const isoDay = (ms) => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

const hhmm = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const slug = (t) => latin(t).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'zvit';

// ---------- Аркуші ----------
// range = [from, to) — для звіту за період: робочий час лише в межах періоду
// kinds = { types, cols } — види роботи (колонка «Вид роботи»), якщо їх щонайменше два
function shiftsSheet(shifts, names, now, range, kinds = null) {
  const withDriver = !!names;
  const look = kinds ? typeLookup(kinds.types, shifts) : null;
  const kindText = (s) => sortByType([...workByType(s, kinds.types, range ? range[0] : -Infinity, range ? range[1] : Infinity, now)]
    .filter(([, ms]) => ms >= 60000), kinds.types).map(([id, ms]) => `${look.get(id)?.name || T('Інше')} ${hhmm(ms)}`).join(' · ');
  const columns = [
    ...(withDriver ? [{ header: T('Водій'), width: 24, type: 'text' }] : []),
    { header: T('Дата'), width: 12, type: 'date' },
    { header: T('День тижня'), width: 13, type: 'text' },
    { header: T('Початок'), width: 10, type: 'time' },
    { header: T('Кінець'), width: 10, type: 'time' },
    { header: T('Перерви'), width: 10, type: 'duration' },
    { header: T('Робочий час'), width: 13, type: 'duration' },
    { header: T('Годин (число)'), width: 13, type: 'hours' },
    ...(kinds ? [{ header: T('Вид роботи'), width: 30, type: 'wrap' }] : []),
    { header: T('Нотатка / маршрут'), width: 40, type: 'wrap' },
  ];
  const sorted = [...shifts].sort((a, b) => (withDriver ? (names.get(a.uid) || '').localeCompare(names.get(b.uid) || '', 'uk') : 0) || a.start - b.start);
  const rows = sorted.map((s) => {
    const full = workMs(s, now);
    const part = range ? workInRange(s, range[0], range[1], now) : full;
    const notes = [
      s.end == null ? T('(зміна триває)') : '',
      part !== full ? T('(у періоді {0} з {1})', hhmm(part), hhmm(full)) : '',
      s.driverEditedAt ? T('(змінено водієм)') : '',
      s.editedBy ? T('(виправив керівник: {0})', s.editedByName || '—') : '',
      s.note || '',
    ].filter(Boolean).join(' ');
    return [
      ...(withDriver ? [names.get(s.uid) || s.driverName || ''] : []),
      s.start, cap(wdFmt.format(s.start)), s.start, s.end ?? null,
      breakMs(s, now), part, part, ...(kinds ? [kindText(s)] : []), notes,
    ];
  });
  const o = withDriver ? 1 : 0;
  return { name: T('Зміни'), columns, rows, total: { label: T('Разом'), sum: [o + 4, o + 5, o + 6] } };
}

// ---------- Звіти ----------
// Усі водії за період [from, to): підсумок, щоденний звіт, табель по днях, кілометраж, усі зміни.
// extra = { projects, events, holidays, project } — project (необов'язково) — лише люди цього проєкту
export function exportTeam(shifts, users, from, to, periodLabel, mileage = [], extra = {}) {
  const now = Date.now();
  const { projects = [], events = [], holidays = [], project = null, only = null, types = [] } = extra;
  // only — файл лише для однієї людини (uid)
  if (only) {
    users = users.filter((u) => (u.id ?? u.uid) === only);
    shifts = shifts.filter((s) => s.uid === only);
    mileage = mileage.filter((e) => e.uid === only);
  }
  if (project) {
    const ids = new Set([...(project.members || []), ...(project.emps || [])]);
    users = users.filter((u) => ids.has(u.id ?? u.uid));
    shifts = shifts.filter((s) => ids.has(s.uid));
    mileage = mileage.filter((e) => ids.has(e.uid));
  }
  const inRange = shifts.filter((s) => workInRange(s, from, to, now) > 0 || (s.end == null && s.start < to));
  const rowsAll = summarizeByDriver(inRange, users, from, to, now);
  const names = new Map(rowsAll.map((r) => [r.uid, r.name]));
  const daily = dailyReport({ people: rowsAll.map((r) => ({ uid: r.uid, name: r.name })), shifts: inRange, mileage, events, holidays, projects, from, to, now, types });
  const tot = (uid) => daily.totals.get(uid) || { days: 0, driven: 0, offDays: 0, holidayDays: 0 };
  // Види роботи (довіз людей, бадання, …): окремі колонки, якщо їх щонайменше два
  const byType = (uid) => daily.totals.get(uid)?.byType || new Map();
  const tcols = reportTypes(rowsAll.reduce((m, r) => addTimes(m, byType(r.uid)), new Map()), types, inRange);
  const k = tcols.length;
  const typeHead = (type) => tcols.map((c) => ({ header: c.name, width: 13, type }));
  const seq = (a, n) => Array.from({ length: n }, (_, i) => a + i);
  const statusOf = (r) => r.role === 'deleted' ? T('Видалено з апки') : r.role === 'disabled' ? T('Доступ закрито')
    : r.active ? (r.onBreak ? T('Перерва') : T('У дорозі')) : T('Не на зміні');

  const summary = {
    name: T('Підсумок'),
    columns: [
      { header: T('Водій'), width: 24, type: 'text' },
      { header: T('Проєкт'), width: 18, type: 'text' },
      { header: 'Email', width: 26, type: 'text' },
      { header: T('Статус зараз'), width: 15, type: 'text' },
      { header: T('Днів роботи'), width: 10, type: 'int' },
      { header: T('Змін'), width: 8, type: 'int' },
      { header: T('Робочий час'), width: 13, type: 'duration' },
      { header: T('Годин (число)'), width: 13, type: 'hours' },
      ...typeHead('duration'),
      { header: T('Перерви'), width: 11, type: 'duration' },
      { header: T('Проїхано, км'), width: 12, type: 'int' },
      { header: T('Вихідних днів'), width: 11, type: 'int' },
      { header: T('Робота у свята, днів'), width: 13, type: 'int' },
    ],
    rows: rowsAll.map((r) => [r.name, projectsOf(r.uid, projects), r.email, statusOf(r), tot(r.uid).days, r.count, r.total, r.total,
      ...tcols.map((c) => byType(r.uid).get(c.id) || null),
      r.shifts.reduce((a, s) => a + breakMs(s, now), 0), kmForDriver(mileage, r.uid, from, to) || null, tot(r.uid).offDays || null, tot(r.uid).holidayDays || null]),
    total: { label: T('Разом ({0})', periodLabel), sum: seq(4, 8 + k) },
  };

  // Щоденний звіт: один рядок — один день одного водія
  const dailySheet = {
    name: T('Щоденний звіт'),
    columns: [
      { header: T('Дата'), width: 12, type: 'date' },
      { header: T('День тижня'), width: 13, type: 'text' },
      { header: T('Водій'), width: 24, type: 'text' },
      { header: T('Проєкт'), width: 18, type: 'text' },
      { header: T('Машина'), width: 11, type: 'text' },
      { header: T('Початок'), width: 9, type: 'time' },
      { header: T('Кінець'), width: 9, type: 'time' },
      { header: T('Перерви'), width: 10, type: 'duration' },
      { header: T('Робочий час'), width: 12, type: 'duration' },
      { header: T('Годин (число)'), width: 12, type: 'hours' },
      ...typeHead('duration'),
      { header: T('Кілометраж (зранку), км'), width: 15, type: 'int' },
      { header: T('Проїхано за день, км'), width: 14, type: 'int' },
      { header: T('Позначки'), width: 46, type: 'wrap' },
    ],
    rows: daily.rows.map((r) => [r.day, cap(wdFmt.format(r.day)), r.name, r.projects, r.car, r.start, r.end,
      r.breaks || null, r.work || null, r.work || null, ...tcols.map((c) => r.byType?.get(c.id) || null), r.km, r.driven, r.marks.join(' · ')]),
    total: { label: T('Разом'), sum: [7, 8, 9, ...seq(10, k), 11 + k] },
  };

  const sheets = [summary, dailySheet];
  // Табель: водії × дні (години числом), якщо період не довший за 62 дні
  const days = [];
  for (let d = from; d < to && days.length <= 62; d = +startOfDay(new Date(d + 36 * 3600e3))) days.push(d);
  if (days.length <= 62) {
    sheets.push({
      name: T('Табель (години)'),
      columns: [
        { header: T('Водій'), width: 24, type: 'text' },
        ...days.map((d) => ({ header: `${ddmm.format(d)} ${wdShort.format(d)}`, width: 8, type: 'hours' })),
        { header: T('Разом'), width: 10, type: 'hours' },
        ...typeHead('hours'),
      ],
      rows: rowsAll.map((r) => {
        const per = days.map((d, i) => {
          const next = days[i + 1] ?? to;
          return r.shifts.reduce((a, s) => a + workInRange(s, d, next, now), 0) || null;
        });
        return [r.name, ...per, r.total, ...tcols.map((c) => byType(r.uid).get(c.id) || null)];
      }),
      total: { label: T('Разом'), sum: seq(1, days.length + 1 + k) },
    });
  }
  // Кілометраж водіїв: пробіг по днях і показники зранку (водії × дні)
  if (mileage.length && days.length <= 62) {
    const driven = drivenByDay(mileage);
    const kmUids = [...new Set(mileage.map((e) => e.uid))];
    const nameOf = (uid) => names.get(uid) || users.find((u) => u.id === uid)?.name || T('Без імені');
    kmUids.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'uk'));
    const dayCols = days.map((d) => ({ header: `${ddmm.format(d)} ${wdShort.format(d)}`, width: 9, type: 'int' }));
    sheets.push({
      name: T('Пробіг по днях (км)'),
      columns: [{ header: T('Водій'), width: 24, type: 'text' }, ...dayCols, { header: T('Разом, км'), width: 11, type: 'int' }],
      rows: kmUids.map((uid) => {
        const m = driven.get(uid) || new Map();
        return [nameOf(uid), ...days.map((d) => m.get(d) ?? null), kmForDriver(mileage, uid, from, to)];
      }),
      total: { label: T('Разом'), sum: days.map((_, i) => i + 1).concat(days.length + 1) },
    });
    sheets.push({
      name: T('Кілометраж зранку'),
      columns: [{ header: T('Водій'), width: 24, type: 'text' }, ...dayCols.map((c) => ({ ...c, width: 10 }))],
      rows: kmUids.map((uid) => [nameOf(uid), ...days.map((d) => mileage.find((e) => e.uid === uid && e.type === 'odo' && e.at === d)?.km ?? null)]),
    });
  }
  // Заправки за період (літри, сума, ціна за літр, кілометраж)
  const fuel = mileage.filter((e) => e.type === 'fuel' && e.at >= from && e.at < to)
    .sort((a, b) => (names.get(a.uid) || '').localeCompare(names.get(b.uid) || '', 'uk') || a.at - b.at);
  if (fuel.length) {
    sheets.push({
      name: T('Заправки'),
      columns: [
        { header: T('Водій'), width: 24, type: 'text' },
        { header: T('Дата'), width: 12, type: 'date' },
        { header: T('Час'), width: 8, type: 'time' },
        { header: T('Машина'), width: 11, type: 'text' },
        { header: T('Літри'), width: 9, type: 'dec' },
        { header: T('Сума'), width: 10, type: 'dec' },
        { header: T('Ціна за літр'), width: 11, type: 'dec' },
        { header: T('Кілометраж, км'), width: 13, type: 'int' },
        { header: T('АЗС / нотатка'), width: 30, type: 'wrap' },
      ],
      rows: fuel.map((e) => [names.get(e.uid) || users.find((u) => u.id === e.uid)?.name || '', e.at, e.at, e.plate || '',
        e.liters, e.amount, e.amount && e.liters ? e.amount / e.liters : null, e.km, e.note || '']),
      total: { label: T('Разом'), sum: [4, 5] },
    });
  }
  sheets.push(shiftsSheet(inRange, names, now, [from, to], k ? { types, cols: tcols } : null));
  // Табель кожного працівника — як пишуть водії: дата, відрізки «від–до» з описом, години за день, усього, підпис
  const people = rowsAll.filter((r) => r.shifts.length).slice(0, 60);
  sheets.push(...people.map((r) => timesheetSheet(r, inRange.filter((s) => s.uid === r.uid), from, to, now, people.length === 1, k ? types : null)));
  const who = only ? slug(rowsAll[0]?.name || 'vodii') : project ? slug(project.name) : 'vodii';
  downloadXlsx(buildXlsx(sheets), `Driver-Aps_${who}_${isoDay(from)}_${isoDay(to - 1)}.xlsx`);
}

// types — види роботи (колонка «Вид роботи» і «з них …» під підсумком), якщо їх щонайменше два
function timesheetSheet(r, shifts, from, to, now, single, types = null) {
  const ts = timesheet(shifts, from, to, now, types);
  const rows = [];
  for (const d of ts.days) {
    d.segs.forEach((g, i) => rows.push([i ? null : d.day, segTime(g), ...(types ? [g.tn || '', g.memo] : [g.note]), i === d.segs.length - 1 ? d.ms : null]));
  }
  return {
    name: single ? T('Табель') : `${T('Табель')} ${latinName(r.name)}`,
    columns: [
      { header: T('Дата'), width: 12, type: 'date' },
      { header: T('Час'), width: 14, type: 'text' },
      ...(types ? [{ header: T('Вид роботи'), width: 18, type: 'text' }] : []),
      { header: T('Опис'), width: 28, type: 'wrap' },
      { header: T('Годин за день'), width: 14, type: 'hours' },
    ],
    rows,
    total: { label: T('Всього: {0}', hoursText(ts.total)), sum: [types ? 4 : 3] },
    after: [...typeTotalLines(ts), latinName(r.name)],
  };
}
const segTime = (g) => segText({ ...g, note: '' }).trim();

