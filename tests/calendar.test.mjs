import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, eventsByDate, upcoming, peopleText, nextColor, keyToDate } from '../site/src/calendar-calc.js';

test('сітка місяця починається з понеділка і закінчується неділею', () => {
  const g = monthGrid(new Date(2026, 11, 1)); // грудень 2026: 1-ше — вівторок
  assert.equal(g[0].key, '2026-11-30');
  assert.equal(g[0].inMonth, false);
  assert.equal(g[1].key, '2026-12-01');
  assert.equal(g.at(-1).key, '2027-01-03');
  assert.equal(g.length % 7, 0);
  assert.equal(g.filter((d) => d.inMonth).length, 31);
  const feb = monthGrid(new Date(2027, 1, 1)); // лютий 2027: з понеділка, рівно 4 тижні
  assert.equal(feb.length, 28);
  assert.equal(feb[0].key, '2027-02-01');
});

test('події по днях і найближчі — за часом', () => {
  const ev = [
    { id: 'a', date: '2026-12-03', time: '', title: 'Без часу' },
    { id: 'b', date: '2026-12-03', time: '08:00', title: 'Медкомісія' },
    { id: 'c', date: '2026-11-20', time: '07:00', title: 'Минула' },
    { id: 'd', date: '2026-12-01', time: '18:30', title: 'Інструктаж' },
  ];
  assert.deepEqual(eventsByDate(ev).get('2026-12-03').map((e) => e.id), ['b', 'a']);
  assert.deepEqual(upcoming(ev, '2026-11-24').map((e) => e.id), ['d', 'b', 'a']);
  assert.deepEqual(upcoming(ev, '2026-12-03', 1).map((e) => e.id), ['b']);
  assert.equal(+keyToDate('2026-12-03'), +new Date(2026, 11, 3));
});

test('кількість людей і кольори проєктів', () => {
  assert.equal(peopleText(1), '1 чоловік');
  assert.equal(peopleText(3), '3 чоловіки');
  assert.equal(peopleText(5), '5 чоловік');
  assert.equal(peopleText(12), '12 чоловік');
  assert.equal(peopleText(22), '22 чоловіки');
  assert.equal(peopleText(null), '');
  assert.equal(nextColor([{ color: 0 }, { color: 2 }]), 1);
});

test('щомісячна подія: те саме число щомісяця, 31-ше — останній день місяця', async () => {
  const { occursOn, expand, monthlyFor, isMonthly } = await import('../site/src/calendar-calc.js');
  const e = { id: 'm', project: 'p1', date: '2026-10-30', time: '', title: 'Фото лічильника', repeat: 'month' };
  assert.ok(isMonthly(e));
  assert.ok(occursOn(e, '2026-10-30'));
  assert.ok(occursOn(e, '2026-12-30'));
  assert.ok(!occursOn(e, '2026-09-30'), 'до початку — ні');
  assert.ok(!occursOn(e, '2026-12-29'));
  assert.ok(occursOn(e, '2027-02-28'), 'у лютому — останній день');
  const e31 = { ...e, id: 'n', date: '2026-01-31' };
  assert.deepEqual(expand([e31], '2026-01-01', '2026-05-31').map((x) => x.date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  assert.equal(expand([e], '2026-11-01', '2026-11-30')[0].base, '2026-10-30');
  // у сітці й найближчих: звичайні + повтори; щомісячна в «найближчих» — лише раз
  const one = { id: 'o', date: '2026-12-05', time: '08:00', title: 'Медкомісія' };
  assert.deepEqual(eventsByDate([e, one], '2026-12-01', '2026-12-31').get('2026-12-30').map((x) => x.id), ['m']);
  assert.deepEqual(upcoming([e, one], '2026-12-01').map((x) => x.id + x.date), ['o2026-12-05', 'm2026-12-30']);
  // кому нагадувати: водіям проєкту
  const projects = [{ id: 'p1', members: ['a'] }, { id: 'p2', members: ['b'] }];
  assert.deepEqual(monthlyFor([e, one], projects, 'a', '2027-01-30').map((x) => x.id), ['m']);
  assert.deepEqual(monthlyFor([e], projects, 'b', '2027-01-30'), []);
  assert.deepEqual(monthlyFor([e], projects, 'a', '2027-01-29'), []);
});

test('вихідний: один день або діапазон днів; у найближчих — раз', async () => {
  const { occursOn, expand, upcoming, isOff } = await import('../site/src/calendar-calc.js');
  const off = { id: 'o', project: 'p1', date: '2026-12-30', dateTo: '2027-01-02', time: '', title: 'Сімейні справи', off: true };
  assert.ok(isOff(off));
  assert.ok(occursOn(off, '2026-12-31') && occursOn(off, '2027-01-02'));
  assert.ok(!occursOn(off, '2027-01-03') && !occursOn(off, '2026-12-29'));
  assert.deepEqual(expand([off], '2026-12-01', '2026-12-31').map((e) => e.date), ['2026-12-30', '2026-12-31']);
  assert.deepEqual(expand([off], '2027-01-01', '2027-01-31').map((e) => e.date), ['2027-01-01', '2027-01-02']);
  assert.deepEqual(upcoming([off], '2026-12-31').map((e) => e.date), ['2026-12-31']);
  const one = { ...off, id: 'p', dateTo: undefined, date: '2026-12-20' };
  assert.deepEqual(expand([one], '2026-12-01', '2026-12-31').map((e) => e.date), ['2026-12-20']);
});
