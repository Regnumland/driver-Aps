import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyReport, daysOf, projectsOf } from '../site/src/daily-calc.js';

const H = 3600e3, M = 60000;
const D = (n) => new Date(2026, 11, 7 + n).getTime();
const projects = [{ id: 'p1', name: 'Струмет', members: ['a'], emps: ['b'] }, { id: 'p2', name: 'Млешна', members: ['a'] }];
const people = [{ uid: 'a', name: 'Андрій' }, { uid: 'b', name: 'Богдан' }, { uid: 'c', name: 'Без роботи' }];
const shifts = [
  { uid: 'a', start: D(0) + 6 * H, end: D(0) + 15 * H, breaks: [{ start: D(0) + 10 * H, end: D(0) + 10 * H + 30 * M }], note: 'Медкомісія', driverEditedAt: 1 },
  { uid: 'a', start: D(1) + 22 * H, end: D(2) + 4 * H, breaks: [] }, // нічна
  { uid: 'b', start: D(3) + 7 * H, end: null, breaks: [] },
];
const mileage = [
  { uid: 'a', type: 'odo', at: D(0), km: 1000, plate: 'WX1', car: 'c1' },
  { uid: 'a', type: 'odo', at: D(1), km: 1180, plate: 'WX1', car: 'c1' },
  { uid: 'a', type: 'odo', at: D(4), km: 1500, plate: 'WX1', car: 'c1' },
];
const events = [{ id: 'o', off: true, by: 'b', date: '2026-12-08', dateTo: '2026-12-09', title: 'Лікар', project: 'p1' }];
const holidays = [{ id: 'h', kind: 'holiday', title: 'Свято фірми', date: '2026-12-10', scope: 'all' }];

const r = dailyReport({ people, shifts, mileage, events, holidays, projects, from: D(0), to: D(5), now: D(3) + 10 * H });
const row = (uid, n) => r.rows.find((x) => x.uid === uid && x.day === D(n));

test('звичайний день: години, перерви, кілометраж, машина, позначки', () => {
  const x = row('a', 0);
  assert.equal(x.work, 8.5 * H);
  assert.equal(x.breaks, 30 * M);
  assert.equal(x.start, D(0) + 6 * H);
  assert.equal(x.end, D(0) + 15 * H);
  assert.equal(x.km, 1000);
  assert.equal(x.driven, 180);
  assert.equal(x.car, 'WX1');
  assert.equal(x.projects, 'Струмет, Млешна');
  assert.ok(x.marks.includes('змінено водієм') && x.marks.includes('Медкомісія'));
});

test('нічна зміна ділиться між днями; пропущені дні кілометражу позначено', () => {
  assert.equal(row('a', 1).work, 2 * H);
  assert.equal(row('a', 1).end, null);
  assert.ok(row('a', 1).marks.some((m) => /наступного дня/.test(m)));
  assert.match(row('a', 1).marks.join(), /за 3 дні/);
  assert.equal(row('a', 2).work, 4 * H);
  assert.equal(row('a', 2).start, null);
  assert.ok(row('a', 2).marks.some((m) => /попереднього дня/.test(m)));
  assert.equal(row('a', 3), undefined, 'без роботи й кілометражу — рядка немає');
  assert.equal(row('a', 4).km, 1500);
});

test('вихідний, робота у свято, зміна триває; людина без роботи — без рядків', () => {
  assert.equal(row('b', 1).work, 0);
  assert.match(row('b', 1).marks[0], /^Вихідний: Лікар$/);
  assert.ok(row('b', 2));
  const sv = row('b', 3);
  assert.ok(sv.marks.includes('Працював у свято: Свято фірми'));
  assert.ok(sv.marks.includes('зміна триває'));
  assert.equal(sv.end, null);
  assert.ok(!r.rows.some((x) => x.uid === 'c'));
  assert.deepEqual(r.totals.get('b'), { days: 1, work: 3 * H, driven: 0, offDays: 2, holidayDays: 1 });
  assert.deepEqual({ ...r.totals.get('a'), work: r.totals.get('a').work / H }, { days: 3, work: 14.5, driven: 500, offDays: 0, holidayDays: 0 });
});

test('рядки за водієм і датою; дні періоду; проєкти', () => {
  assert.deepEqual(r.rows.map((x) => x.uid + new Date(x.day).getDate()), ['a7', 'a8', 'a9', 'a11', 'b8', 'b9', 'b10']);
  assert.equal(daysOf(D(0), D(31)).length, 31);
  assert.equal(daysOf(new Date(2026, 2, 28).getTime(), new Date(2026, 2, 31).getTime()).length, 3); // перехід на літній час
  assert.equal(projectsOf('b', projects), 'Струмет');
  assert.equal(projectsOf('z', projects), '');
});
