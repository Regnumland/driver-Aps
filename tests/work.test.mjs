import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normTypes, DEFAULT_TYPES, typeName, typeHint, defaultType, choosing, switchesOf, typeSpans, workByType, totalsByType,
  currentOf, startSegs, switchTo, fitSegs, reportTypes, typeLookup, lowerFirst, shortHours, sortByType, shiftKinds, MAX_SEGS, MERGE_MS,
} from '../site/src/work-calc.js';
import { timesheet, timesheetText, dailyReport } from '../site/src/daily-calc.js';

const H = 3600e3, M = 60e3;
const TYPES = normTypes(undefined); // типові: довіз людей (за замовчуванням), медкомісія
const seg = (t, at, n = '') => ({ t, n, at });

test('типові види: довіз людей за замовчуванням і медкомісія (підпис «бадання»)', () => {
  assert.equal(TYPES.length, 2);
  assert.deepEqual(TYPES.map(typeName), ['Довіз людей', 'Медкомісія']);
  assert.equal(typeHint(TYPES[1]), 'бадання');
  assert.equal(defaultType(TYPES).id, 'transport');
  assert.ok(choosing(TYPES));
  assert.notEqual(TYPES[0], DEFAULT_TYPES[0], 'копія, а не той самий об\'єкт');
});

test('налаштування з бази: сміття відкинуто, рівно один «за замовчуванням», сховані не вибираються', () => {
  const list = normTypes([
    { id: 'a', name: '  Рейс   Київ ', icon: 'nope', color: 99 },
    { id: 'a', name: 'повтор' },
    null, { name: 'без id' },
    { id: 'b', name: 'Склад', def: true, off: true },
    { id: 'c', name: 'Ремонт', def: true, icon: 'wrench', color: 2 },
    { id: 'd', name: 'Ще', def: true },
  ]);
  assert.deepEqual(list.map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.equal(list[0].name, 'Рейс Київ');
  assert.equal(list[0].icon, 'clock');
  assert.equal(list[0].color, 0);
  assert.deepEqual(list.filter((t) => t.def).map((t) => t.id), ['c'], 'перший активний з def');
  assert.equal(list[1].off, true);
  assert.equal(list[1].def, undefined, 'схований — не за замовчуванням');
  assert.equal(normTypes([{ id: 'x', name: 'Один' }])[0].def, true, 'немає def — перший активний');
  assert.deepEqual(normTypes([]), [], 'порожній список — без видів');
  assert.equal(choosing(normTypes([{ id: 'x', name: 'Один' }])), false, 'один вид — вибору немає');
  assert.equal(normTypes(Array.from({ length: 30 }, (_, i) => ({ id: 'w' + i, name: 'В' + i }))).length, 20);
  // перейменований шаблон — назва адміністратора, підказка шаблону зникає
  const renamed = normTypes([{ id: 'medical', preset: 'medical', name: 'Медкомісія' }])[0];
  assert.equal(typeName(renamed), 'Медкомісія');
  assert.equal(typeHint(renamed), '');
});

test('зміна без видів — уся за замовчуванням; перерви віднімаються від свого відрізка', () => {
  const old = { start: 0, end: 8 * H, breaks: [{ start: 1 * H, end: 1.5 * H }] };
  assert.deepEqual(switchesOf(old, TYPES), [{ t: 'transport', n: '', at: 0 }]);
  assert.deepEqual([...workByType(old, TYPES)], [['transport', 7.5 * H]]);
  // 06:00 довіз, 08:00 бадання, перерва 09:00–09:30, кінець 12:00
  const s = { start: 6 * H, end: 12 * H, breaks: [{ start: 9 * H, end: 9.5 * H }], segs: [seg('transport', 6 * H), seg('medical', 8 * H)] };
  assert.deepEqual(typeSpans(s, TYPES).map((x) => [x.t, x.a / H, x.b / H]), [['transport', 6, 8], ['medical', 8, 12]]);
  assert.deepEqual([...workByType(s, TYPES)], [['transport', 2 * H], ['medical', 3.5 * H]]);
  // лише частина періоду
  assert.deepEqual([...workByType(s, TYPES, 7 * H, 10 * H)], [['transport', 1 * H], ['medical', 1.5 * H]]);
  assert.deepEqual([...totalsByType([old, s], TYPES)], [['transport', 9.5 * H], ['medical', 3.5 * H]]);
});

test('зміна триває: останній вид — до «зараз»', () => {
  const s = { start: 6 * H, end: null, breaks: [], segs: [seg('transport', 6 * H), seg('medical', 8 * H)] };
  assert.deepEqual([...workByType(s, TYPES, -Infinity, Infinity, 8 * H + 45 * M)], [['transport', 2 * H], ['medical', 45 * M]]);
  assert.deepEqual(currentOf(s, TYPES), { t: 'medical', n: '', at: 8 * H });
});

test('перемикання охайні: за часом, з початку зміни, без повторів, після кінця — не рахується', () => {
  const s = {
    start: 6 * H, end: 12 * H, breaks: [],
    segs: [seg('medical', 9 * H), seg('transport', 5 * H), seg('medical', 9 * H + 0), seg('medical', 10 * H), seg('transport', 13 * H), { t: 5, at: 1 }, { t: 'x' }],
  };
  assert.deepEqual(switchesOf(s, TYPES).map((g) => [g.t, g.at / H]), [['transport', 6], ['medical', 9]]);
  // той самий момент — діє пізніший запис
  assert.deepEqual(switchesOf({ start: 0, end: 10, segs: [seg('transport', 0), seg('medical', 5), seg('transport', 5)] }, TYPES).map((g) => g.t), ['transport']);
});

test('перемкнути: новий відрізок; передумав за хвилину — виправлення, а не новий відрізок', () => {
  const s = { start: 6 * H, end: null, breaks: [], segs: startSegs('transport', TYPES, 6 * H) };
  assert.deepEqual(s.segs, [{ t: 'transport', n: 'Довіз людей', at: 6 * H }]);
  assert.equal(switchTo(s, 'transport', TYPES, 8 * H), null, 'вже цей вид');
  assert.equal(switchTo(s, 'nope', TYPES, 8 * H), null, 'невідомий вид');
  const s2 = { ...s, segs: switchTo(s, 'medical', TYPES, 8 * H) };
  assert.deepEqual(s2.segs.map((g) => [g.t, g.n, g.at / H]), [['transport', 'Довіз людей', 6], ['medical', 'Медкомісія', 8]]);
  // за 30 с передумав — повернувся до довозу: відрізок бадання зникає
  assert.deepEqual(switchTo(s2, 'transport', TYPES, 8 * H + 30e3).map((g) => g.t), ['transport']);
  // за 30 с вибрав третій вид — той самий відрізок, інший вид
  const three = normTypes([...TYPES, { id: 'repair', name: 'Ремонт' }]);
  assert.deepEqual(switchTo(s2, 'repair', three, 8 * H + 30e3).map((g) => [g.t, g.at / H]), [['transport', 6], ['repair', 8]]);
  // щойно почав зміну й вибрав інший вид — уся зміна цього виду
  assert.deepEqual(switchTo(s, 'medical', TYPES, 6 * H + MERGE_MS - 1).map((g) => [g.t, g.at / H]), [['medical', 6]]);
  // зміна без видів (почата до оновлення) — перший відрізок за замовчуванням
  assert.deepEqual(switchTo({ start: 6 * H, end: null, breaks: [] }, 'medical', TYPES, 7 * H).map((g) => [g.t, g.at / H]), [['transport', 6], ['medical', 7]]);
  // схований вид — не вибирається
  assert.equal(switchTo(s, 'medical', normTypes([TYPES[0], { ...TYPES[1], off: true }]), 8 * H), null);
  // не більше MAX_SEGS перемикань
  const many = { start: 0, end: null, breaks: [], segs: Array.from({ length: MAX_SEGS }, (_, i) => seg(i % 2 ? 'medical' : 'transport', i * H)) };
  assert.equal(switchTo(many, many.segs.at(-1).t === 'medical' ? 'transport' : 'medical', TYPES, MAX_SEGS * H), null);
});

test('змінили початок / кінець — перемикання лише всередині зміни', () => {
  const segs = [seg('transport', 6 * H), seg('medical', 8 * H), seg('transport', 11 * H)];
  assert.deepEqual(fitSegs(segs, 7 * H, 10 * H).map((g) => [g.t, g.at / H]), [['transport', 7], ['medical', 8]]);
  assert.deepEqual(fitSegs(segs, 9 * H, 10 * H).map((g) => [g.t, g.at / H]), [['medical', 9]]);
  assert.equal(fitSegs(undefined, 0, 1), undefined);
});

test('колонки звіту: активні види й ті, що мають час; один вид — без розбивки', () => {
  const t = new Map([['medical', H], ['gone', 2 * H]]);
  const shifts = [{ segs: [seg('gone', 0, 'Старий вид')] }];
  assert.deepEqual(reportTypes(t, TYPES, shifts).map((x) => [x.id, x.name]), [['transport', 'Довіз людей'], ['medical', 'Медкомісія'], ['gone', 'Старий вид']]);
  assert.deepEqual(reportTypes(new Map([['transport', H]]), normTypes([{ id: 'transport', name: 'Довіз' }])), []);
  assert.equal(typeLookup([], [{ segs: [seg('zz', 0)] }]).get('zz').name, 'Інше');
});

test('табель з видами: «довіз людей» / «медкомісія», за день і «з них» за місяць', () => {
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const sh = [
    { uid: 'k', start: at(9, 6), end: at(9, 12), breaks: [], note: '', segs: [seg('transport', at(9, 6)), seg('medical', at(9, 8))] },
    { uid: 'k', start: at(10, 6), end: at(10, 16, 30), breaks: [{ start: at(10, 12), end: at(10, 12, 30) }], note: 'Струмет', segs: [seg('transport', at(10, 6))] },
    { uid: 'k', start: at(8, 6), end: at(8, 14), breaks: [], note: 'доїзд' }, // до оновлення: без видів
  ];
  const ts = timesheet(sh, at(1, 0), at(31, 0), Date.now(), TYPES);
  assert.equal(timesheetText(ts, 'Микола Хирний'), [
    '08-12-2026', '06:00-14:00 доїзд', '8 годин',
    '09-12-2026', '06:00-08:00 довіз людей', '08:00-12:00 медкомісія', '6 годин (довіз людей 2 год, медкомісія 4 год)',
    '10-12-2026', '06:00-12:00 довіз людей, Струмет', '12:30-16:30 довіз людей, Струмет', '10 годин',
    'Всього: 24 години', 'з них довіз людей: 20 годин', 'з них медкомісія: 4 години', 'KHYRNYI MYKOLA',
  ].join('\n'));
  // без видів (як раніше) — опис лише з нотатки
  assert.match(timesheetText(timesheet(sh, at(1, 0), at(31, 0)), 'Іван'), /09-12-2026\n06:00-12:00\n6 годин\n/);
});

test('щоденний звіт: години по видах за день і за період', () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  const shifts = [{ uid: 'a', start: at(9, 6), end: at(9, 12), breaks: [], note: '', segs: [seg('transport', at(9, 6)), seg('medical', at(9, 8))] }];
  const r = dailyReport({ people: [{ uid: 'a', name: 'А' }], shifts, from: at(9, 0), to: at(10, 0), now: at(20, 0), types: TYPES });
  assert.deepEqual([...r.rows[0].byType], [['transport', 2 * H], ['medical', 4 * H]]);
  assert.deepEqual([...r.totals.get('a').byType], [['transport', 2 * H], ['medical', 4 * H]]);
});

test('дрібниці: мала літера в табелі, короткі години', () => {
  assert.equal(lowerFirst('Довіз людей'), 'довіз людей');
  assert.equal(lowerFirst('ZUS'), 'ZUS');
  assert.equal(lowerFirst('бадання'), 'бадання');
  assert.equal(shortHours(2 * H), '2 год');
  assert.equal(shortHours(45 * M), '45 хв');
  assert.equal(shortHours(2 * H + 30 * M), '2 год 30 хв');
});

test('порядок видів — як у налаштуваннях; відрізок коротший за хвилину в табелі не показується', () => {
  assert.deepEqual(sortByType([['medical', 1], ['gone', 2], ['transport', 3]], TYPES).map(([id]) => id), ['transport', 'medical', 'gone']);
  const at = (h, m = 0, sec = 0) => new Date(2026, 11, 9, h, m, sec).getTime();
  // почав з бадання, потім довіз; о 14:00 перемкнув на бадання і за 20 с закінчив
  const s = { uid: 'k', start: at(6), end: at(14, 0, 20), breaks: [], note: '', segs: [seg('medical', at(6)), seg('transport', at(8)), seg('medical', at(14))] };
  const txt = timesheetText(timesheet([s], at(0), at(23), Date.now(), TYPES), 'Іван');
  assert.equal(txt, ['09-12-2026', '06:00-08:00 медкомісія', '08:00-14:00 довіз людей', '8 годин (довіз людей 6 год, медкомісія 2 год)',
    'Всього: 8 годин', 'з них довіз людей: 6 годин', 'з них медкомісія: 2 години', 'IVAN'].join('\n'));
});

test('історія: під кожною зміною — її вид; коротка (менше хвилини) — вид без часу', () => {
  // лише довіз — теж показуємо (раніше рядок зникав)
  assert.deepEqual(shiftKinds({ start: 0, end: 6 * M, breaks: [], segs: [seg('transport', 0)] }, TYPES), [{ id: 'transport', ms: 6 * M }]);
  // зміна 19:49–19:49 (секунди) — вид без часу
  assert.deepEqual(shiftKinds({ start: 0, end: 20e3, breaks: [], segs: [seg('medical', 0)] }, TYPES), [{ id: 'medical', ms: 0 }]);
  // два види — у порядку налаштувань, з часом
  assert.deepEqual(shiftKinds({ start: 0, end: 3 * H, breaks: [], segs: [seg('medical', 0), seg('transport', H)] }, TYPES), [{ id: 'transport', ms: 2 * H }, { id: 'medical', ms: H }]);
  // стара зміна без видів: у фірми є вибір — «за замовчуванням»; вибору немає — нічого
  assert.deepEqual(shiftKinds({ start: 0, end: H, breaks: [] }, TYPES), [{ id: 'transport', ms: H }]);
  assert.deepEqual(shiftKinds({ start: 0, end: H, breaks: [] }, normTypes([{ id: 'x', name: 'Один' }])), []);
});

// ---------- Доступ людини до видів роботи ----------
import { allowedTypes, accessCounts, toggleAccess } from '../site/src/work-calc.js';
const WT3 = [
  { id: 'a', name: 'Довіз', def: true },
  { id: 'b', name: 'Медкомісія' },
  { id: 'c', name: 'Сховано', off: true },
];
test('allowedTypes: без списку — усі; зі списком — решта сховані, «за замовчуванням» — серед дозволених', () => {
  assert.equal(allowedTypes(WT3, undefined), WT3);
  assert.equal(allowedTypes(WT3, []), WT3);
  const only = allowedTypes(WT3, ['b']);
  assert.deepEqual(only.filter((t) => !t.off).map((t) => t.id), ['b']);
  assert.equal(only.find((t) => t.id === 'b').def, true);
  assert.equal(only.find((t) => t.id === 'a').def, undefined);
  assert.equal(only.length, 3); // назви старих видів лишаються
  assert.equal(WT3[0].def, true); // оригінал не змінено
});
test('allowedTypes: дозволений вид сховали — як «усі»', () => {
  assert.equal(allowedTypes(WT3, ['c']), WT3);
  assert.equal(allowedTypes(WT3, ['zzz']), WT3);
});
test('accessCounts: хто без списку — до всіх видів', () => {
  const people = [{ id: 1 }, { id: 2, workTypes: ['a'] }, { id: 3, workTypes: ['b'] }];
  assert.deepEqual(accessCounts(WT3, people), { a: 2, b: 2 });
});
test('toggleAccess: зняти, повернути, останній не знімається', () => {
  assert.deepEqual(toggleAccess(WT3, null, 'b'), ['a']);
  assert.equal(toggleAccess(WT3, ['a'], 'b'), null); // усі відмічені — знову «усі види»
  assert.deepEqual(toggleAccess(WT3, ['a'], 'a'), ['a']);
  assert.deepEqual(toggleAccess(WT3, ['a', 'c'], 'b'), null);
});
