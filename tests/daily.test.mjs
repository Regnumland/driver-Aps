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

import { timesheet, timesheetText, latinName, segmentsOf, hoursText } from '../site/src/daily-calc.js';

const at = (y, m, d, hh, mm = 0) => new Date(y, m - 1, d, hh, mm).getTime();
const trip = (d, a, b, note = 'доїзд') => {
  const [ah, am] = a.split(':').map(Number), [bh, bm] = b.split(':').map(Number);
  return { uid: 'k', start: at(2026, 10, d, ah, am), end: at(2026, 10, d, bh, bm), breaks: [], note };
};

test('табель як у водіїв: 1 і 2 жовтня (приклад Миколи Хирного)', () => {
  const sh = [
    trip(1, '00:30', '03:00'), trip(1, '04:30', '07:30'), trip(1, '12:30', '16:30'), trip(1, '17:00', '19:00'), trip(1, '21:00', '23:30'),
    trip(2, '00:30', '03:30'), trip(2, '04:30', '11:30', 'доїзд+ бадання'), trip(2, '12:30', '16:00'), trip(2, '17:00', '19:00'), trip(2, '21:00', '23:30'),
  ];
  const ts = timesheet(sh, at(2026, 10, 1, 0), at(2026, 11, 1, 0));
  assert.equal(ts.days.length, 2);
  assert.equal(ts.days[0].ms, 14 * 3600e3);
  assert.equal(ts.days[1].ms, 18 * 3600e3);
  assert.equal(timesheetText(ts, 'Микола Хирний'), [
    '01-10-2026', '00:30-03:00 доїзд', '04:30-07:30 доїзд', '12:30-16:30 доїзд', '17:00-19:00 доїзд', '21:00-23:30 доїзд', '14 годин',
    '02-10-2026', '00:30-03:30 доїзд', '04:30-11:30 доїзд+ бадання', '12:30-16:00 доїзд', '17:00-19:00 доїзд', '21:00-23:30 доїзд', '18 годин',
    'Всього: 32 години', 'KHYRNYI MYKOLA',
  ].join('\n'));
});

test('табель: перерви ділять зміну на відрізки; нічна зміна — на два дні; хвилини', () => {
  const s = { uid: 'k', start: at(2026, 10, 5, 21), end: at(2026, 10, 6, 3, 30), breaks: [{ start: at(2026, 10, 5, 23), end: at(2026, 10, 6, 0, 30) }], note: 'доїзд' };
  assert.deepEqual(segmentsOf(s).map(([a, b]) => (b - a) / 60000), [120, 180]);
  const ts = timesheet([s], at(2026, 10, 1, 0), at(2026, 11, 1, 0));
  assert.deepEqual(ts.days.map((d) => d.segs.map((g) => [new Date(g.a).getHours(), g.toMidnight])), [[[21, false]], [[0, false]]]);
  const txt = timesheetText(ts, 'Олена Ткач');
  assert.match(txt, /05-10-2026\n21:00-23:00 доїзд\n2 години\n06-10-2026\n00:30-03:30 доїзд\n3 години\nВсього: 5 годин\nTKACH OLENA/);
  const night = timesheet([{ uid: 'k', start: at(2026, 10, 7, 22), end: at(2026, 10, 8, 1, 15), breaks: [], note: '' }], at(2026, 10, 1, 0), at(2026, 11, 1, 0));
  assert.equal(timesheetText(night, 'Іван'), '07-10-2026\n22:00-24:00\n2 години\n08-10-2026\n00:00-01:15\n1 год 15 хв\nВсього: 3 год 15 хв\nIVAN');
  assert.equal(hoursText(372 * 3600e3), '372 години');
  assert.equal(latinName('Андрій Коваль'), 'KOVAL ANDRII');
});
