// Особливі дні — чиста логіка без DOM (tests/holiday.test.mjs).
// holidays/{id} { kind, title, date, dateTo?, until?, repeat?, move?, note?, scope, project?, people?, notify, by, byName, createdAt, updatedAt }
//   kind:  'holiday' — свято; 'closed' — не працюємо; 'short' — короткий день (until: 'ГГ:ХХ' — до котрої);
//          'pay' — зарплата; 'advance' — аванс (repeat: 'month' — щомісяця того ж числа;
//          move: true — якщо випадає на суботу, неділю чи неробочий день — у попередній робочий день)
//   scope: 'all' — уся фірма; 'project' — один проєкт; 'people' — вибрані люди проєкту (people: [uid])
// Неробочі дні й зарплату додають адміністратор і керівник проєкту (лише для свого проєкту чи його людей).
import { T } from './i18n.js';

// Вид: значок, колір значка, клас клітинки календаря
export const KINDS = {
  holiday: { icon: 'party', color: '#f87171', cls: 'hol' },
  closed: { icon: 'ban', color: '#fbbf24', cls: 'nowork' },
  short: { icon: 'clock', color: '#60a5fa', cls: 'short' },
  pay: { icon: 'cash', color: '#4ade80', cls: 'pay' },
  advance: { icon: 'cash', color: '#4ade80', cls: 'pay' },
};
export const MAX_HOLIDAY_DAYS = 62;
export const isPay = (h) => h.kind === 'pay' || h.kind === 'advance';
export const isNoWork = (h) => h.kind === 'holiday' || h.kind === 'closed';

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = dateOf(k); d.setDate(d.getDate() + n); return keyOf(d); };
const lastOfMonth = (y, m) => new Date(y, m, 0).getDate(); // m: 1–12

export const lastDay = (h) => h.dateTo || h.date;
// «Не працюємо» і «свято» важливіші за короткий день; зарплата — найменш важлива для кольору клітинки
const RANK = { closed: 0, holiday: 1, short: 2, pay: 3, advance: 3 };
export const byRank = (a, b) => (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9) || a.date.localeCompare(b.date);

const projOf = (projects, id) => projects.find((p) => p.id === id) || null;
const inProject = (p, uid) => !!p && [...(p.members || []), ...(p.emps || []), ...(p.hr || []), ...(p.leads || [])].includes(uid);

// Чи стосується день цієї людини
export function appliesTo(h, uid, projects) {
  if (h.scope === 'all') return true;
  if (h.scope === 'people') return (h.people || []).includes(uid);
  return inProject(projOf(projects, h.project), uid);
}

// Що видно в календарі. projects — проєкти цього користувача (адміністратору — усі);
// filter — вибраний проєкт ('' — усі). Вибрані люди — їм самим, керівникам і кадрам проєкту.
export function visibleHolidays(holidays, { uid, role, projects, filter = '' }) {
  return holidays.filter((h) => {
    if (filter && h.scope !== 'all' && h.project !== filter) return false;
    if (h.scope === 'all' || role === 'manager') return true;
    const p = projOf(projects, h.project);
    if (!p) return false;
    if (h.scope === 'project') return true;
    return (h.people || []).includes(uid) || (p.leads || []).includes(uid) || (p.hr || []).includes(uid);
  });
}

// Проєкт цього дня не працює: свято чи «не працюємо» для всієї фірми або цього проєкту
export function blocksProject(holidays, projectId, key) {
  return holidays.filter((h) => isNoWork(h) && key >= h.date && key <= lastDay(h)
    && (h.scope === 'all' || (h.scope === 'project' && h.project === projectId))).sort(byRank)[0] || null;
}

// День виплати: заплановане число місяця, за потреби — у попередній робочий день
// (не субота, не неділя, не свято / «не працюємо» для всіх чи проєкту виплати)
function payDay(h, planned, holidays) {
  if (!h.move) return planned;
  const pid = h.scope === 'all' ? null : h.project;
  let k = planned;
  for (let i = 0; i < 31; i++) {
    const wd = dateOf(k).getDay();
    const blocked = wd === 0 || wd === 6 || holidays.some((x) => isNoWork(x) && k >= x.date && k <= lastDay(x)
      && (x.scope === 'all' || (pid && x.scope === 'project' && x.project === pid)));
    if (!blocked) return k;
    k = addDays(k, -1);
  }
  return planned;
}

// Усі дні [from, to], на які припадає особливий день. Копія: { ...h, date: день, base: h.date, planned? }
// (planned — запланований день виплати, якщо її перенесли)
export function expandHolidays(list, from, to, all = list) {
  const out = [];
  for (const h of list) {
    if (!isPay(h)) {
      let k = h.date > from ? h.date : from;
      for (let i = 0; k <= lastDay(h) && k <= to && i < 400; i++, k = addDays(k, 1)) out.push({ ...h, date: k, base: h.date });
      continue;
    }
    const day = Number(h.date.slice(8));
    // місяці від (from − місяць) до to: перенесення може «заскочити» в попередній місяць
    const start = h.repeat === 'month' ? (addDays(from, -31) > h.date ? addDays(from, -31) : h.date) : h.date;
    let [y, m] = start.slice(0, 7).split('-').map(Number);
    for (let i = 0; i < 400; i++) {
      const planned = `${y}-${pad(m)}-${pad(Math.min(day, lastOfMonth(y, m)))}`;
      if (planned > addDays(to, 31) || (h.repeat !== 'month' && i > 0)) break;
      if (planned >= h.date) {
        const k = payDay(h, planned, all);
        if (k >= from && k <= to) out.push({ ...h, date: k, base: h.date, ...(k !== planned ? { planned } : {}) });
      }
      if (++m > 12) { m = 1; y++; }
    }
  }
  return out;
}

// Map(день → особливі дні, найважливіший перший)
export function holidaysByDate(list, from, to, all = list) {
  const m = new Map();
  for (const h of expandHolidays(list, from, to, all).sort(byRank)) {
    if (!m.has(h.date)) m.set(h.date, []);
    m.get(h.date).push(h);
  }
  return m;
}

// Хто може змінити чи видалити: адміністратор — будь-який; керівник проєкту — неробочий день чи зарплату свого проєкту
export function canManage(h, user, projects) {
  if (user?.role === 'manager') return true;
  if (user?.role !== 'lead' || !h || h.scope === 'all') return false;
  return (projOf(projects, h.project)?.leads || []).includes(user.uid);
}

// Перевірка форми → текст помилки або null
export function checkHoliday(f) {
  if (!KINDS[f.kind]) return T('Вибери, що це за день.');
  if (!isPay(f) && !f.title) return T('Напиши назву (напр. «Різдво»).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) return T('Вкажи дату.');
  if (f.dateTo && f.dateTo < f.date) return T('«По» має бути не раніше за «З».');
  if (f.dateTo && (dateOf(f.dateTo) - dateOf(f.date)) / 86400000 >= MAX_HOLIDAY_DAYS) return T('Не більше {0} днів за раз.', MAX_HOLIDAY_DAYS);
  if (f.kind === 'short' && !/^\d{2}:\d{2}$/.test(f.until || '')) return T('Вкажи, до котрої години працюємо.');
  if (!['all', 'project', 'people'].includes(f.scope)) return T('Вибери, для кого цей день.');
  if (f.scope !== 'all' && !f.project) return T('Вибери проєкт.');
  if (f.scope === 'people' && !(f.people || []).length) return T('Вибери хоча б одну людину.');
  return null;
}
