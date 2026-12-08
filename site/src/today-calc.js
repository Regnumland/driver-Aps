// «Сьогодні» — чиста логіка без DOM (tests/today.test.mjs).
// З того, що вже є в апці (люди, зміни, кілометраж, події календаря), збирає:
//   stats     — скільки на зміні з усіх, годин за сьогодні, завдання, хто на вихідному;
//   attention — що потребує уваги (забув закінчити, км не вписано, завдання ніхто не взяв);
//   timeline  — стрічка дня за часом (почав / закінчив зміну, перерва, завдання, події);
//   team      — люди з поточним станом і годинами за сьогодні.
import { workInRange, startOfDay } from './time.js';
import { hasOdoOn, dayKey } from './mileage-calc.js';
import { occursOn, isOff, isMonthly } from './calendar-calc.js';
import { LONG_SHIFT } from './shift-edit.js';
import { holidaysByDate, appliesTo, isNoWork } from './holiday-calc.js';
import { switchesOf } from './work-calc.js';

const minutes = (hhmm) => { const [h, m] = (hhmm || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

// users: люди, яких бачить цей користувач (адміністратор — усі, керівник проєкту — свої)
// project: вибраний проєкт (null — усі): лише його водії й працівники та його події
export const inProject = (p, uid) => !!p && ((p.members || []).includes(uid) || (p.emps || []).includes(uid));
// holidays — особливі дні, які бачить цей користувач; projects — його проєкти (кого стосується день)
// types — види роботи фірми (work-calc.js): перемикання видно в стрічці дня
export function buildToday({ users = [], shifts = [], mileage = [], events: allEvents = [], now = Date.now(), project = null, holidays = [], projects = [], types = [] }) {
  const today0 = +startOfDay(new Date(now));
  const todayKey = dayKey(now);
  // Команда: водії й працівники з доступом (без кадрів, керівників і адміністраторів)
  const people = users.filter((u) => u.role === 'driver' && (!project || inProject(project, u.id)));
  const events = project ? allEvents.filter((e) => e.project === project.id) : allEvents;
  const mine = (uid) => shifts.filter((s) => s.uid === uid);

  // Вихідні сьогодні (за автором події)
  const offToday = new Map();
  // Особливі дні сьогодні (зарплату з вихідного переносить holiday-calc, тому всі дні — для перенесення)
  const special = holidaysByDate(holidays, todayKey, todayKey).get(todayKey) || [];
  const noWorkFor = (uid) => special.find((h) => isNoWork(h) && appliesTo(h, uid, projects)) || null;
  // (вихідний — подія людини в будь-якому її проєкті)
  for (const e of allEvents) if (isOff(e) && occursOn(e, todayKey)) offToday.set(e.by, e);

  const team = people.map((u) => {
    const list = mine(u.id);
    const active = list.find((s) => s.end == null) || null;
    const hours = list.reduce((a, s) => a + workInRange(s, today0, now + 1, now), 0);
    const onBreak = !!active?.breaks?.some((b) => b.end == null);
    const kmToday = mileage.filter((m) => m.uid === u.id);
    const workedToday = list.some((s) => s.start >= today0 || s.end == null);
    const lastDone = list.filter((s) => s.end != null && s.start < today0).sort((a, b) => b.start - a.start)[0] || null;
    const odo = kmToday.find((m) => m.type === 'odo') || null;
    let state = 'idle';
    if (active) state = onBreak ? 'break' : 'on';
    else if (list.some((s) => s.start >= today0)) state = 'done';
    else if (noWorkFor(u.id)) state = 'holiday';
    else if (offToday.has(u.id)) state = 'off';
    const long = !!active && now - active.start > LONG_SHIFT;
    const noKm = workedToday && !hasOdoOn(kmToday, today0);
    const hol = noWorkFor(u.id);
    return { uid: u.id, name: u.name || '', photo: u.photo || null, kind: u.kind || '', state, active, hours, long, noKm,
      plate: odo?.plate || '', lastDone, off: offToday.get(u.id) || null, hol, onHoliday: !!hol && (state === 'on' || state === 'break' || state === 'done') };
  });

  // Завдання й події сьогодні
  const todays = events.filter((e) => !isOff(e) && occursOn(e, todayKey));
  const tasks = todays.filter((e) => e.need);
  const stats = {
    onShift: team.filter((t) => t.state === 'on' || t.state === 'break').length,
    total: team.length,
    hours: team.reduce((a, t) => a + t.hours, 0),
    tasksDone: tasks.filter((e) => e.status === 'done').length,
    tasksOpen: tasks.filter((e) => (e.status || 'open') === 'open').length,
    off: team.filter((t) => t.state === 'off').map((t) => t.name),
    // Плашки вгорі: свято / не працюємо / короткий день / зарплата — для всієї фірми чи вибраного проєкту
    special: special.filter((h) => !project || h.scope === 'all' || h.project === project.id),
  };

  // Потребує уваги
  const attention = [];
  for (const t of team) {
    if (t.long) attention.push({ type: 'long', level: 'red', uid: t.uid, name: t.name, photo: t.photo, shift: t.active, hours: Math.floor((now - t.active.start) / 3600e3) });
  }
  for (const e of tasks) {
    if ((e.status || 'open') === 'open') attention.push({ type: 'task', level: 'warn', event: e });
  }
  for (const t of team) {
    if (!t.long && t.noKm && (t.state === 'on' || t.state === 'break')) attention.push({ type: 'km', level: 'warn', uid: t.uid, name: t.name, photo: t.photo });
  }

  // Стрічка дня
  const timeline = [];
  for (const t of team) {
    for (const s of mine(t.uid)) {
      const sw = Array.isArray(s.segs) && s.segs.length ? switchesOf(s, types) : null;
      if (s.start >= today0 && s.start <= now) timeline.push({ at: s.start, type: 'start', uid: t.uid, name: t.name, plate: t.plate, noKm: t.noKm && s === t.active, ...(sw ? { kind: sw[0] } : {}) });
      // перемкнув вид роботи (напр., довіз → бадання)
      for (const g of sw ? sw.slice(1) : []) if (g.at >= today0 && g.at <= now) timeline.push({ at: g.at, type: 'switch', uid: t.uid, name: t.name, kind: g });
      if (s.end != null && s.end >= today0 && s.end <= now) timeline.push({ at: s.end, type: 'end', uid: t.uid, name: t.name, ms: workInRange(s, 0, s.end + 1, now) });
      for (const b of s.breaks || []) if (b.start >= today0 && b.start <= now) timeline.push({ at: b.start, type: 'break', uid: t.uid, name: t.name, open: b.end == null });
    }
  }
  for (const e of todays) {
    const min = minutes(e.time);
    const at = min == null ? null : today0 + min * 60000;
    timeline.push({ at, type: e.need ? 'task' : isMonthly(e) ? 'monthly' : 'event', event: e });
  }
  // без часу — на початок дня; далі за часом
  timeline.sort((a, b) => (a.at ?? today0) - (b.at ?? today0));
  for (const it of timeline) it.past = (it.at ?? today0) <= now;

  // Порядок у команді: проблеми, на зміні, перерва, закінчили, вихідний, не почали
  const rank = (t) => (t.long ? 0 : t.state === 'on' ? (t.noKm ? 1 : 2) : t.state === 'break' ? 3 : t.state === 'done' ? 4 : t.state === 'off' ? 5 : t.state === 'holiday' ? 6 : 7);
  team.sort((a, b) => rank(a) - rank(b) || (a.name || '').localeCompare(b.name || '', 'uk'));
  return { stats, attention, timeline, team, todayKey, now };
}

