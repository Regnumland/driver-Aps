import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildToday } from '../site/src/today-calc.js';
import { startOfDay } from '../site/src/time.js';
import { dayKey } from '../site/src/mileage-calc.js';

const H = 3600e3;
const day0 = +startOfDay(new Date(2026, 11, 2));
const now = day0 + 10 * H; // 10:00
const key = dayKey(now);
const users = [
  { id: 'a', name: 'Андрій', role: 'driver' },
  { id: 'b', name: 'Богдан', role: 'driver' },
  { id: 'c', name: 'Олена', role: 'driver' },
  { id: 'd', name: 'Іван', role: 'driver' },
  { id: 'e', name: 'Микола', role: 'driver' },
  { id: 'boss', name: 'Денис', role: 'manager' },
  { id: 'hr', name: 'Ольга', role: 'hr', kind: 'hr' },
];
const shifts = [
  { id: 's1', uid: 'a', start: day0 + 6 * H, end: null, breaks: [] },
  { id: 's2', uid: 'b', start: day0 + 7 * H, end: null, breaks: [{ start: day0 + 9 * H, end: null }] },
  { id: 's3', uid: 'c', start: day0 + 5 * H, end: day0 + 8 * H, breaks: [] },
  { id: 's4', uid: 'd', start: day0 - 20 * H, end: null, breaks: [] }, // забув закінчити
];
const mileage = [{ id: 'k1', uid: 'a', type: 'odo', at: day0, km: 1000, plate: 'AA1' }];
const events = [
  { id: 'e1', date: key, time: '12:00', title: 'Медкомісія', need: 3, status: 'open', project: 'p' },
  { id: 'e2', date: key, time: '06:30', title: 'Перевезення', need: 2, status: 'done', project: 'p' },
  { id: 'e3', date: key, off: true, by: 'e', byName: 'Микола', title: 'Лікар' },
  { id: 'e4', date: '2026-11-02', repeat: 'month', title: 'Звіт' },
];

const d = buildToday({ users, shifts, mileage, events, now });

test('підсумки: на зміні, завдання, вихідні; лише водії й працівники', () => {
  assert.equal(d.stats.total, 5);
  assert.equal(d.stats.onShift, 3); // a, b (перерва), d (забув)
  assert.equal(d.stats.tasksDone, 1);
  assert.equal(d.stats.tasksOpen, 1);
  assert.deepEqual(d.stats.off, ['Микола']);
  // години лише за сьогодні: a 4 год + b 2 год (перерва з 9:00) + c 3 год + d 10 год
  assert.equal(d.stats.hours, 19 * H);
});

test('стан людей і порядок: проблеми спершу', () => {
  const by = Object.fromEntries(d.team.map((t) => [t.uid, t]));
  assert.equal(by.a.state, 'on'); assert.equal(by.a.noKm, false); assert.equal(by.a.plate, 'AA1');
  assert.equal(by.b.state, 'break'); assert.equal(by.b.noKm, true);
  assert.equal(by.c.state, 'done');
  assert.equal(by.d.long, true);
  assert.equal(by.e.state, 'off'); assert.equal(by.e.off.title, 'Лікар');
  assert.deepEqual(d.team.map((t) => t.uid), ['d', 'a', 'b', 'c', 'e']);
});

test('потребує уваги: забув закінчити, вільне завдання, км не вписано', () => {
  assert.deepEqual(d.attention.map((a) => a.type + ':' + (a.uid || a.event.id)), ['long:d', 'task:e1', 'km:b']);
  assert.equal(d.attention[0].hours, 30);
});

test('стрічка дня за часом, з позначкою минулого; щомісячне нагадування', () => {
  const t = d.timeline.map((i) => `${i.type}:${i.uid || i.event.id}`);
  assert.equal(t[0], 'monthly:e4'); // без часу — на початку дня
  assert.ok(!t.includes('event:e3'), 'вихідні не в стрічці');
  assert.ok(t.indexOf('start:c') < t.indexOf('start:a'));
  assert.ok(t.indexOf('task:e2') < t.indexOf('start:b'));
  const med = d.timeline.find((i) => i.event?.id === 'e1');
  assert.equal(med.past, false);
  assert.equal(d.timeline.find((i) => i.type === 'start' && i.uid === 'a').past, true);
  assert.equal(d.timeline.find((i) => i.type === 'break').open, true);
  assert.equal(d.timeline.find((i) => i.type === 'end').ms, 3 * H);
});

test('вибраний проєкт: лише його люди й події; вихідний — з будь-якого проєкту', () => {
  const ev2 = events.map((e) => (e.id === 'e3' ? { ...e, project: 'other' } : e));
  const p = d2(ev2, { id: 'p', members: ['a', 'd', 'e'], emps: ['c'] });
  assert.deepEqual(p.team.map((t) => t.uid).sort(), ['a', 'c', 'd', 'e']);
  assert.equal(p.stats.total, 4);
  assert.equal(p.stats.onShift, 2); // a, d
  assert.deepEqual(p.stats.off, ['Микола']);
  assert.equal(p.stats.tasksOpen, 1); // e1 у проєкті p
  assert.ok(!p.timeline.some((i) => i.event?.id === 'e4'), 'нагадування без проєкту не показуємо');
  assert.ok(!p.attention.some((a) => a.uid === 'b'), 'Богдан не в проєкті');
  const q = d2(ev2, { id: 'q', members: ['b'] });
  assert.equal(q.stats.tasksOpen, 0);
  assert.deepEqual(q.attention.map((a) => a.type), ['km']);
});
function d2(ev, project) { return buildToday({ users, shifts, mileage, events: ev, now, project }); }

test('свято: хто не вийшов — «свято», хто працює — «працює у свято»; плашки вгорі', () => {
  const projects = [{ id: 'p', members: ['a', 'b', 'c', 'd', 'e'] }, { id: 'q', members: [] }];
  const holidays = [
    { id: 'x', kind: 'holiday', title: 'Різдво', date: key, scope: 'all' },
    { id: 'pay', kind: 'pay', title: '', date: key, scope: 'all' },
    { id: 'other', kind: 'closed', title: 'Інше', date: key, scope: 'project', project: 'q' },
  ];
  const r = buildToday({ users, shifts, mileage, events: [], now, holidays, projects });
  const by = Object.fromEntries(r.team.map((t) => [t.uid, t]));
  assert.equal(by.e.state, 'holiday');
  assert.equal(by.e.hol.title, 'Різдво');
  assert.equal(by.a.onHoliday, true);
  assert.equal(by.c.onHoliday, true); // закінчив сьогодні
  assert.deepEqual(r.stats.special.map((h) => h.id).sort(), ['other', 'pay', 'x']);
  const rp = buildToday({ users, shifts, mileage, events: [], now, holidays, projects, project: projects[0] });
  assert.deepEqual(rp.stats.special.map((h) => h.id).sort(), ['pay', 'x'], 'чужий проєкт — без плашки');
  // без свят — як раніше
  assert.ok(!d.team.some((t) => t.state === 'holiday' || t.onHoliday));
});
