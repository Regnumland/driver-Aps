// Календар — чиста логіка без DOM (tests/calendar.test.mjs).
// Подія: { id, project, date: 'РРРР-ММ-ДД', time: 'ГГ:ХХ' | '', title, people|null, note, by, byName, repeat? }
// repeat: 'month' — щомісячне нагадування: того ж числа щомісяця, починаючи з date
// (31-ше в коротшому місяці — останній день місяця). Повтор у списках — копія з date = день повтору і base = date.
import { dayKey } from './mileage-calc.js';
import { plural } from './i18n.js';

// Кольори проєктів (індекс зберігається в проєкті)
export const COLORS = ['#60a5fa', '#2dd4bf', '#fbbf24', '#a78bfa', '#f472b6', '#4ade80', '#fb923c', '#f87171'];

// Перший вільний колір для нового проєкту
export function nextColor(projects) {
  const used = new Set(projects.map((p) => p.color));
  for (let i = 0; i < COLORS.length; i++) if (!used.has(i)) return i;
  return projects.length % COLORS.length;
}

// Дні сітки місяця: з понеділка першого тижня до неділі останнього (5–6 тижнів)
export function monthGrid(monthStart) {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const end = new Date(last); end.setDate(last.getDate() + (7 - ((last.getDay() + 6) % 7)) - 1);
  const days = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    days.push({ key: dayKey(+d), day: d.getDate(), inMonth: d.getMonth() === first.getMonth(), weekend: d.getDay() === 0 || d.getDay() === 6 });
  }
  return days;
}

export const byTime = (a, b) => (a.date + (a.time || '99:99') + a.title).localeCompare(b.date + (b.time || '99:99') + b.title);

export const isMonthly = (e) => e.repeat === 'month';
// Вихідний (off: true): людини цього дня (або з date по dateTo) не буде; title — коротка причина
export const isOff = (e) => !!e.off;
const isRange = (e) => !!e.dateTo && e.dateTo > (e.base || e.date);
export const MAX_OFF_DAYS = 31;
const nextKey = (k) => { const d = keyToDate(k); d.setDate(d.getDate() + 1); return dayKey(+d); };
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate(); // m: 1–12

// День повтору щомісячної події в місяці 'РРРР-ММ'
function monthKey(e, ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(Math.min(Number(e.date.slice(8)), lastDay(y, m)))}`;
}

// Чи припадає подія на цей день
export function occursOn(e, key) {
  if (isRange(e)) return key >= e.date && key <= e.dateTo;
  if (!isMonthly(e)) return e.date === key;
  return key >= e.date && monthKey(e, key.slice(0, 7)) === key;
}

// Події в діапазоні днів [from, to] (включно): щомісячні — копія на кожен день повтору
export function expand(events, from, to) {
  const out = [];
  for (const e of events) {
    if (isRange(e)) { // вихідні кілька днів — копія на кожен день
      let k = e.date > from ? e.date : from;
      for (let i = 0; k <= e.dateTo && k <= to && i < 400; i++, k = nextKey(k)) out.push({ ...e, date: k, base: e.date });
      continue;
    }
    if (!isMonthly(e)) { if (e.date >= from && e.date <= to) out.push(e); continue; }
    let [y, m] = (from > e.date ? from : e.date).slice(0, 7).split('-').map(Number);
    for (let i = 0; i < 400; i++) {
      const k = monthKey(e, `${y}-${pad(m)}`);
      if (k > to) break;
      if (k >= from && k >= e.date) out.push({ ...e, date: k, base: e.date });
      if (++m > 12) { m = 1; y++; }
    }
  }
  return out;
}

// Map(дата → події за часом) для днів [from, to]
export function eventsByDate(events, from = '0000-01-01', to = '9999-12-31') {
  const m = new Map();
  for (const e of expand(events, from, to).sort(byTime)) {
    if (!m.has(e.date)) m.set(e.date, []);
    m.get(e.date).push(e);
  }
  return m;
}

// Найближчі події від сьогодні (включно); щомісячна — лише найближчий повтор
export function upcoming(events, todayKey, limit = 8) {
  const [y, m] = todayKey.split('-').map(Number);
  const to = `${y + 1}-${pad(m)}-01`;
  const seen = new Set();
  return expand(events, todayKey, to).sort(byTime)
    .filter((e) => (!isMonthly(e) && !isRange(e)) || (!seen.has(e.id) && seen.add(e.id)))
    .slice(0, limit);
}

// Щомісячні нагадування на сьогодні для людини (водій проєкту)
export function monthlyFor(events, projects, uid, key) {
  const mine = new Set(projects.filter((p) => (p.members || []).includes(uid)).map((p) => p.id));
  return events.filter((e) => isMonthly(e) && mine.has(e.project) && occursOn(e, key)).sort(byTime);
}

export const keyToDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

// «5 чоловік» / «2 чоловіки» / «1 чоловік»
// Місць у машині для пасажирів: 9-те — водій
export const MAX_PEOPLE = 8;

export function peopleText(n) {
  if (!n) return '';
  return `${n} ${plural(n, 'чоловік|чоловіки|чоловік')}`;
}
