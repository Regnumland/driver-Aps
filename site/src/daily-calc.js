// Щоденний звіт для Excel (адміністратор і керівник проєкту) — чиста логіка без DOM (tests/daily.test.mjs).
// Рядок — один день одного водія: години, перерви, кілометраж зранку, проїхано, машина, позначки
// (вихідний, свято, «працював у свято», зміна триває, виправлення). Дні без роботи, кілометражу й вихідного
// не потрапляють у звіт.
import { workInRange, startOfDay } from './time.js';
import { odoRows, dayKey } from './mileage-calc.js';
import { occursOn, isOff } from './calendar-calc.js';
import { holidaysByDate, appliesTo, isNoWork } from './holiday-calc.js';
import { T, plural } from './i18n.js';
import { workByType, addTimes, typeSpans, typeLookup, lowerFirst, shortHours } from './work-calc.js';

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
//   rows:   [{ day, uid, name, projects, car, start, end, breaks, work, byType, km, driven, marks: [] }]
//   totals: Map(uid → { days, work, byType, driven, offDays, holidayDays })
// types — види роботи (work-calc.js): byType — Map(id виду → мс) за день / за період
export function dailyReport({ people, shifts = [], mileage = [], events = [], holidays = [], projects = [], from, to, now = Date.now(), types = [] }) {
  const days = daysOf(from, to);
  const odo = odoRows(mileage);
  const hmap = holidaysByDate(holidays, dayKey(from), dayKey(to - 1), holidays);
  const rows = [];
  const totals = new Map();
  for (const { uid, name } of people) {
    const mine = shifts.filter((s) => s.uid === uid);
    const offs = events.filter((e) => isOff(e) && e.by === uid);
    const proj = projectsOf(uid, projects);
    const tot = { days: 0, work: 0, driven: 0, offDays: 0, holidayDays: 0, ...(types.length ? { byType: new Map() } : {}) };
    days.forEach((d, i) => {
      const next = days[i + 1] ?? to;
      const key = dayKey(d);
      const sh = mine.filter((s) => workInRange(s, d, next, now) > 0 || (s.start < next && (s.end ?? now) > d));
      const work = sh.reduce((a, s) => a + workInRange(s, d, next, now), 0);
      const byType = types.length ? sh.reduce((m, s) => addTimes(m, workByType(s, types, d, next, now)), new Map()) : null;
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
        work, ...(byType ? { byType } : {}), km: o?.km ?? null, driven: o?.driven ?? null, marks: [...new Set(marks)],
      };
      rows.push(row);
      if (work) { tot.days += 1; tot.work += work; if (byType) addTimes(tot.byType, byType); }
      if (row.driven) tot.driven += row.driven;
      if (off && !work) tot.offDays += 1;
      if (work && (hmap.get(key) || []).some((h) => isNoWork(h) && appliesTo(h, uid, projects))) tot.holidayDays += 1;
    });
    totals.set(uid, tot);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'uk') || a.day - b.day);
  return { rows, totals };
}

// Латиниця: назви файлів (кирилиця в імені завантаження ламається в деяких браузерах) і підпис у табелі
const TR = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ё: 'e', ы: 'y', э: 'e', ъ: '' };
export const latin = (t) => [...String(t)].map((ch) => {
  const lo = ch.toLowerCase(), r = TR[lo];
  if (r === undefined) return ch;
  return ch === lo ? r : r.charAt(0).toUpperCase() + r.slice(1);
}).join('');

// Підпис у табелі: «Микола Хирний» → «KHYRNYI MYKOLA» (прізвище спершу, латиницею, великими)
export function latinName(name) {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  return latin((w.length === 2 ? [w[1], w[0]] : w).join(' ')).toUpperCase();
}

// Відрізки роботи зміни без перерв: [[від, до], …]
export function segmentsOf(s, now = Date.now()) {
  const end = s.end ?? now;
  const brs = (s.breaks || []).map((b) => [b.start, b.end ?? now]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let cur = s.start;
  for (const [a, b] of brs) {
    if (a > cur) out.push([cur, Math.min(a, end)]);
    cur = Math.max(cur, b);
  }
  if (end > cur) out.push([cur, end]);
  return out.filter(([a, b]) => b > a);
}

// Табель людини за [from, to): по днях — відрізки «від–до» з описом, години за день, усього.
// Нічна зміна ділиться на два дні (до 24:00 і з 00:00).
// types — види роботи: відрізки діляться ще й у моменти перемикання; опис — вид («довіз людей») і нотатка.
// Зміни, записані до появи видів роботи (без segs), — як раніше: опис = нотатка.
export function timesheet(shifts, from, to, now = Date.now(), types = null) {
  const days = daysOf(from, to);
  const sorted = [...shifts].sort((a, b) => a.start - b.start);
  const look = types ? typeLookup(types, sorted) : null;
  const out = [];
  days.forEach((d, i) => {
    const next = days[i + 1] ?? to;
    const segs = [];
    for (const s of sorted) {
      const note = (s.note || '').trim();
      const typed = !!look && Array.isArray(s.segs) && s.segs.length > 0;
      const spans = look ? typeSpans(s, types, now) : [{ t: null, a: s.start, b: s.end ?? now }];
      for (const [a, b] of segmentsOf(s, now)) {
        for (const sp of spans) {
          const a2 = Math.max(a, sp.a), b2 = Math.min(b, sp.b);
          const x = Math.max(a2, d), y = Math.min(b2, next);
          if (y <= x) continue;
          const tn = sp.t != null ? look.get(sp.t)?.name || '' : '';
          segs.push({ a: x, b: y, toMidnight: y === next && b2 > next, open: s.end == null && b2 === now && y === b2, t: sp.t, tn, memo: note,
            note: [typed ? lowerFirst(tn) : '', note].filter(Boolean).join(', ') });
        }
      }
    }
    if (!segs.length) return;
    const byType = new Map();
    for (const g of segs) if (g.t != null) byType.set(g.t, (byType.get(g.t) || 0) + g.b - g.a);
    // Відрізки коротші за хвилину (перемкнув і одразу закінчив) у тексті не показуємо; час рахується
    const shown = segs.filter((g) => g.b - g.a >= 60000 || g.open);
    out.push({ day: d, segs: shown.length ? shown : segs, ms: segs.reduce((m, g) => m + g.b - g.a, 0), byType });
  });
  const byType = out.reduce((m, x) => addTimes(m, x.byType), new Map());
  const names = new Map(look ? [...look].map(([id, v]) => [id, v.name]) : []);
  return { days: out, total: out.reduce((m, x) => m + x.ms, 0), byType, names };
}

const p2 = (n) => String(n).padStart(2, '0');
const hm = (ms, midnight = false) => { const t = new Date(ms); return midnight ? '24:00' : `${p2(t.getHours())}:${p2(t.getMinutes())}`; };
export const dmy = (ms) => { const t = new Date(ms); return `${p2(t.getDate())}-${p2(t.getMonth() + 1)}-${t.getFullYear()}`; };
// «14 годин» / «14 год 30 хв»
export function hoursText(ms) {
  const m = Math.round(ms / 60000), h = Math.floor(m / 60), r = m % 60;
  return r ? T('{0} год {1} хв', h, r) : `${h} ${plural(h, 'година|години|годин')}`;
}
export const segText = (g) => `${hm(g.a)}-${g.open ? T('зараз') : hm(g.b, g.toMidnight)}${g.note ? ' ' + g.note : ''}`;

// «з них»: розбивка за видами, якщо їх щонайменше два — «(довіз людей 10 год, бадання 4 год)»
const partsOf = (byType, names) => {
  const order = [...names.keys()];
  const idx = (id) => { const i = order.indexOf(id); return i < 0 ? 1e6 : i; };
  return [...byType].filter(([, ms]) => ms >= 60000).sort((a, b) => idx(a[0]) - idx(b[0])).map(([id, ms]) => ({ id, name: names.get(id) || T('Інше'), ms }));
};
export function dayHours(d, names = new Map()) {
  const parts = partsOf(d.byType || new Map(), names);
  return hoursText(d.ms) + (parts.length > 1 ? ` (${parts.map((p) => `${lowerFirst(p.name)} ${shortHours(p.ms)}`).join(', ')})` : '');
}
// Рядки «з них …» під «Всього» (лише коли видів щонайменше два)
export function typeTotalLines(ts) {
  const parts = partsOf(ts.byType || new Map(), ts.names || new Map());
  return parts.length > 1 ? parts.map((p) => T('з них {0}: {1}', lowerFirst(p.name), hoursText(p.ms))) : [];
}

// Текст табеля (як пишуть водії в месенджері)
export function timesheetText(ts, name) {
  const lines = [];
  for (const d of ts.days) lines.push(dmy(d.day), ...d.segs.map(segText), dayHours(d, ts.names));
  lines.push(T('Всього: {0}', hoursText(ts.total)), ...typeTotalLines(ts), latinName(name));
  return lines.join('\n');
}
