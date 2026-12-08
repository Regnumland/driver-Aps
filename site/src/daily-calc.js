// Щоденний звіт для Excel (адміністратор і керівник проєкту) — чиста логіка без DOM (tests/daily.test.mjs).
// Рядок — один день одного водія: години, перерви, кілометраж зранку, проїхано, машина, позначки
// (вихідний, свято, «працював у свято», зміна триває, виправлення). Дні без роботи, кілометражу й вихідного
// не потрапляють у звіт.
import { workInRange, startOfDay } from './time.js';
import { odoRows, dayKey } from './mileage-calc.js';
import { occursOn, isOff } from './calendar-calc.js';
import { holidaysByDate, appliesTo, isNoWork } from './holiday-calc.js';
import { T } from './i18n.js';

// Дні періоду [from, to) — початок кожного дня (з урахуванням переходу на літній / зимовий час)
export function daysOf(from, to) {
  const out = [];
  for (let d = +startOfDay(new Date(from)); d < to && out.length < 400; d = +startOfDay(new Date(d + 36 * 3600e3))) out.push(d);
  return out;
}

// Проєкти людини (водій чи працівник) — назви через кому
export const projectsOf = (uid, projects) => projects
  .filter((p) => (p.members || []).includes(uid) || (p.emps || []).includes(uid)).map((p) => p.name).join(', ');

// Перерви зміни, що припадають на [a, b)
function breaksIn(s, a, b, now) {
  return (s.breaks || []).reduce((sum, br) => sum + Math.max(0, Math.min(br.end ?? now, b) - Math.max(br.start, a)), 0);
}

// people — [{ uid, name }]; повертає { rows, totals }
//   rows:   [{ day, uid, name, projects, car, start, end, breaks, work, km, driven, marks: [] }]
//   totals: Map(uid → { days, work, driven, offDays, holidayDays })
export function dailyReport({ people, shifts = [], mileage = [], events = [], holidays = [], projects = [], from, to, now = Date.now() }) {
  const days = daysOf(from, to);
  const odo = odoRows(mileage);
  const hmap = holidaysByDate(holidays, dayKey(from), dayKey(to - 1), holidays);
  const rows = [];
  const totals = new Map();
  for (const { uid, name } of people) {
    const mine = shifts.filter((s) => s.uid === uid);
    const offs = events.filter((e) => isOff(e) && e.by === uid);
    const proj = projectsOf(uid, projects);
    const tot = { days: 0, work: 0, driven: 0, offDays: 0, holidayDays: 0 };
    days.forEach((d, i) => {
      const next = days[i + 1] ?? to;
      const key = dayKey(d);
      const sh = mine.filter((s) => workInRange(s, d, next, now) > 0 || (s.start < next && (s.end ?? now) > d));
      const work = sh.reduce((a, s) => a + workInRange(s, d, next, now), 0);
      const o = odo.find((r) => r.uid === uid && r.at === d) || null;
      const off = offs.find((e) => occursOn(e, key)) || null;
      if (!work && !o && !off) return;
      const marks = [];
      if (off) marks.push(T('Вихідний: {0}', off.title || '—'));
      for (const h of (hmap.get(key) || []).filter((x) => appliesTo(x, uid, projects))) {
        if (isNoWork(h)) marks.push(work ? T('Працював у свято: {0}', h.title) : T('Свято: {0}', h.title));
        else if (h.kind === 'short') marks.push(T('Короткий день до {0}', h.until));
      }
      if (sh.some((s) => s.end == null)) marks.push(T('зміна триває'));
      if (sh.some((s) => s.start < d)) marks.push(T('продовження зміни з попереднього дня'));
      if (sh.some((s) => (s.end ?? now) > next && s.end != null)) marks.push(T('зміна закінчилась наступного дня'));
      if (sh.some((s) => s.driverEditedAt)) marks.push(T('змінено водієм'));
      for (const s of sh) if (s.editedBy) marks.push(T('виправив керівник: {0}', s.editedByName || '—'));
      if (o?.span > 1) marks.push(T('пробіг за {0} дні(в) — пропущено записи', o.span));
      for (const s of sh) if (s.note) marks.push(s.note);
      if (o?.note) marks.push(o.note);
      const starts = sh.filter((s) => s.start >= d).map((s) => s.start);
      const ends = sh.filter((s) => s.end != null && s.end <= next).map((s) => s.end);
      const row = {
        day: d, uid, name, projects: proj, car: o?.plate || '',
        start: starts.length ? Math.min(...starts) : null,
        end: ends.length && !sh.some((s) => s.end == null || s.end > next) ? Math.max(...ends) : null,
        breaks: sh.reduce((a, s) => a + breaksIn(s, d, next, now), 0),
        work, km: o?.km ?? null, driven: o?.driven ?? null, marks: [...new Set(marks)],
      };
      rows.push(row);
      if (work) { tot.days += 1; tot.work += work; }
      if (row.driven) tot.driven += row.driven;
      if (off && !work) tot.offDays += 1;
      if (work && (hmap.get(key) || []).some((h) => isNoWork(h) && appliesTo(h, uid, projects))) tot.holidayDays += 1;
    });
    totals.set(uid, tot);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'uk') || a.day - b.day);
  return { rows, totals };
}
