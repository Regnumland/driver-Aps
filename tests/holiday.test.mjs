import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliesTo, visibleHolidays, blocksProject, expandHolidays, holidaysByDate, canManage, checkHoliday, KINDS } from '../site/src/holiday-calc.js';
import { FIT } from '../site/src/icons.js';

const projects = [
  { id: 'p1', name: 'Струмет', members: ['a', 'b'], emps: ['e'], hr: ['h'], leads: ['L'] },
  { id: 'p2', name: 'Млешна', members: ['c'], leads: ['L2'] },
];
const xmas = { id: 'x', kind: 'holiday', title: 'Різдво', date: '2026-12-25', dateTo: '2026-12-26', scope: 'all' };
const closed = { id: 'c', kind: 'closed', title: 'Немає замовлень', date: '2026-12-28', dateTo: '2026-12-31', scope: 'project', project: 'p1' };
const short = { id: 's', kind: 'short', title: 'Святвечір', date: '2026-12-24', until: '14:00', scope: 'people', project: 'p1', people: ['a'] };

test('кого стосується', () => {
  assert.ok(appliesTo(xmas, 'zzz', projects));
  assert.ok(appliesTo(closed, 'e', projects) && appliesTo(closed, 'h', projects) && appliesTo(closed, 'L', projects));
  assert.ok(!appliesTo(closed, 'c', projects));
  assert.ok(appliesTo(short, 'a', projects) && !appliesTo(short, 'b', projects));
});

test('що видно в календарі', () => {
  const all = [xmas, closed, short];
  const ids = (o) => visibleHolidays(all, o).map((h) => h.id).join(',');
  assert.equal(ids({ uid: 'boss', role: 'manager', projects }), 'x,c,s');
  assert.equal(ids({ uid: 'boss', role: 'manager', projects, filter: 'p2' }), 'x');
  assert.equal(ids({ uid: 'a', role: 'driver', projects: [projects[0]] }), 'x,c,s');
  assert.equal(ids({ uid: 'b', role: 'driver', projects: [projects[0]] }), 'x,c'); // не вибраний — не бачить
  assert.equal(ids({ uid: 'L', role: 'lead', projects: [projects[0]] }), 'x,c,s');
  assert.equal(ids({ uid: 'c', role: 'driver', projects: [projects[1]] }), 'x');
});

test('дні в календарі: діапазон, найважливіший перший', () => {
  const m = holidaysByDate([xmas, closed, short, { ...short, id: 's2', kind: 'short', date: '2026-12-25', scope: 'all' }], '2026-12-01', '2026-12-31');
  assert.deepEqual([...m.keys()].sort(), ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  assert.deepEqual(m.get('2026-12-25').map((h) => h.kind), ['holiday', 'short']);
  assert.equal(m.get('2026-12-26')[0].base, '2026-12-25');
});

test('завдання на неробочий день — попередження', () => {
  assert.equal(blocksProject([xmas, closed, short], 'p2', '2026-12-25')?.id, 'x');
  assert.equal(blocksProject([xmas, closed, short], 'p1', '2026-12-29')?.id, 'c');
  assert.equal(blocksProject([xmas, closed, short], 'p2', '2026-12-29'), null);
  assert.equal(blocksProject([xmas, closed, short], 'p1', '2026-12-24'), null); // короткий день — працюємо
});

test('зарплата щомісяця 10-го; вихідний чи свято — у попередній робочий день', () => {
  const pay = { id: 'p', kind: 'pay', title: '', date: '2026-10-10', repeat: 'month', move: true, scope: 'all' };
  const days = (from, to, extra = []) => expandHolidays([pay, ...extra], from, to).filter((h) => h.kind === 'pay').map((h) => h.date + (h.planned ? '<' + h.planned : ''));
  // 10.10.2026 — субота → п'ятниця 9-го; 10.11 — вівторок; 10.12 — четвер; 10.01.2027 — неділя → п'ятниця 8-го
  assert.deepEqual(days('2026-10-01', '2027-01-31'), ['2026-10-09<2026-10-10', '2026-11-10', '2026-12-10', '2027-01-08<2027-01-10']);
  // свято на 10.12 для всіх → 9.12
  const h = { id: 'h', kind: 'holiday', title: 'x', date: '2026-12-10', scope: 'all' };
  assert.deepEqual(days('2026-12-01', '2026-12-31', [h]), ['2026-12-09<2026-12-10']);
  // перенесення через межу місяця: 1-ше число в неділю → п'ятниця попереднього місяця видно в тому місяці
  const p1 = { ...pay, date: '2026-11-01' };
  const d = expandHolidays([p1], '2026-10-01', '2026-10-31');
  assert.deepEqual(d.map((x) => x.date), ['2026-10-30']);
  // без перенесення і без повтору
  assert.deepEqual(expandHolidays([{ ...pay, repeat: undefined, move: false }], '2026-01-01', '2026-12-31').map((x) => x.date), ['2026-10-10']);
  // 31-ше в коротшому місяці — останній день
  assert.deepEqual(expandHolidays([{ ...pay, date: '2026-10-31', move: false }], '2026-11-01', '2026-11-30').map((x) => x.date), ['2026-11-30']);
});

test('хто може змінювати', () => {
  assert.ok(canManage(xmas, { role: 'manager' }, projects));
  assert.ok(!canManage(xmas, { role: 'lead', uid: 'L' }, projects));
  assert.ok(canManage(closed, { role: 'lead', uid: 'L' }, projects));
  assert.ok(!canManage(closed, { role: 'lead', uid: 'L2' }, projects));
  assert.ok(canManage({ ...closed, kind: 'pay' }, { role: 'lead', uid: 'L' }, projects), 'зарплата свого проєкту');
  assert.ok(!canManage({ ...closed, kind: 'pay' }, { role: 'lead', uid: 'L2' }, projects));
  assert.ok(!canManage({ ...xmas, kind: 'pay' }, { role: 'lead', uid: 'L' }, projects), 'для всієї фірми — ні');
  assert.ok(!canManage(closed, { role: 'hr', uid: 'h' }, projects));
});

test('перевірка форми', () => {
  const ok = { kind: 'holiday', title: 'Різдво', date: '2026-12-25', scope: 'all' };
  assert.equal(checkHoliday(ok), null);
  assert.ok(checkHoliday({ ...ok, title: '' }));
  assert.equal(checkHoliday({ ...ok, kind: 'pay', title: '' }), null);
  assert.ok(checkHoliday({ ...ok, dateTo: '2026-12-01' }));
  assert.ok(checkHoliday({ ...ok, dateTo: '2027-03-01' }));
  assert.ok(checkHoliday({ ...ok, kind: 'short' }));
  assert.equal(checkHoliday({ ...ok, kind: 'short', until: '14:00' }), null);
  assert.ok(checkHoliday({ ...ok, scope: 'project' }));
  assert.ok(checkHoliday({ ...ok, scope: 'people', project: 'p1', people: [] }));
});

test('значки особливих днів і подій календаря — однакового розміру (є в FIT)', () => {
  for (const k of Object.values(KINDS)) assert.ok(FIT[k.icon], k.icon);
  for (const n of ['calendar', 'alarm', 'userCheck', 'car', 'checkCircle', 'repeat', 'umbrella']) assert.ok(FIT[n], n);
});
