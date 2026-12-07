import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants, dayOffPush, tomorrowReminders, monthlyReminders, kmReminders, testPush, pushData, longShiftReminders, holidayPush, holidayReminders, payReminders, payOn, holidayUids } from '../functions/messages.js';

const go = (url) => JSON.parse(decodeURIComponent(url.replace('./#go=', '')));

test('оголошення: усім отримувачам, крім автора', () => {
  const m = noticePush({ id: 'n1', by: 'boss', byName: 'Денис', recipients: ['a', 'b', 'boss'], text: 'Вписуйте кілометраж', important: true });
  assert.deepEqual(m.uids, ['a', 'b']);
  assert.match(m.title, /Важливе оголошення · Денис/);
  assert.equal(m.body, 'Вписуйте кілометраж');
  assert.deepEqual(go(m.url), { notice: 'n1' });
});

test('«Потрібен водій»: лише водіям проєкту (не працівникам, не автору)', () => {
  const users = [{ id: 'a', role: 'driver' }, { id: 'b', role: 'driver' }, { id: 'e', role: 'driver', kind: 'emp' }];
  const p = { id: 'p1', name: 'Струмет', members: ['a', 'b'], emps: ['e'] };
  const ev = { id: 'ev1', project: 'p1', date: '2026-12-01', time: '07:00', title: 'Медкомісія', people: 3, need: true, status: 'open', by: 'b', byName: 'Богдан' };
  const m = taskCreatedPush(ev, p, users);
  assert.deepEqual(m.uids, ['a']);
  assert.match(m.title, /Потрібен водій: Медкомісія/);
  assert.match(m.body, /о 07:00 · 3 люд\. · Струмет · від Богдан/);
  assert.deepEqual(go(m.url), { tab: 'calendar', date: '2026-12-01', project: 'p1' });
  assert.equal(taskCreatedPush({ ...ev, need: false }, p, users), null);
  assert.equal(taskCreatedPush(ev, { ...p, members: ['b'] }, users), null);
});

test('кроки завдання — автору; без змін або сам собі — нічого', () => {
  const base = { id: 'ev1', need: true, by: 'olha', title: 'Медкомісія', date: '2026-12-01', time: '07:00', project: 'p1' };
  const t = taskStepPush({ ...base, status: 'open' }, { ...base, status: 'taken', driver: 'a', driverName: 'Андрій' });
  assert.deepEqual(t.uids, ['olha']);
  assert.match(t.title, /Андрій взяв\(ла\) завдання/);
  assert.match(taskStepPush({ ...base, status: 'onway', driver: 'a' }, { ...base, status: 'done', driver: 'a', driverName: 'Андрій' }).title, /виконав/);
  assert.match(taskStepPush({ ...base, status: 'taken', driver: 'a', driverName: 'Андрій' }, { ...base, status: 'open', driver: null }).title, /відмовився/);
  assert.equal(taskStepPush({ ...base, status: 'taken' }, { ...base, status: 'taken' }), null);
  assert.equal(taskStepPush({ ...base, by: 'a', status: 'open' }, { ...base, by: 'a', status: 'taken', driver: 'a' }), null);
  // керівник отримує завжди (навіть якщо завдання створила кадрова або сам водій), водій — ні
  assert.deepEqual(taskStepPush({ ...base, status: 'onway', driver: 'a' }, { ...base, status: 'done', driver: 'a', driverName: 'Коля' }, ['boss']).uids, ['olha', 'boss']);
  assert.deepEqual(taskStepPush({ ...base, by: 'a', status: 'onway', driver: 'a' }, { ...base, by: 'a', status: 'done', driver: 'a' }, ['boss']).uids, ['boss']);
});

test('новий користувач — керівникам', () => {
  const m = pendingUserPush({ id: 'u9', role: 'pending', name: 'Новий', email: 'n@x' }, ['boss']);
  assert.deepEqual(m.uids, ['boss']);
  assert.equal(pendingUserPush({ id: 'u9', role: 'driver' }, ['boss']), null);
});

test('вимкнені види сповіщень', () => {
  assert.equal(wants({}, 'notice'), true);
  assert.equal(wants({ pushPrefs: { notice: false } }, 'notice'), false);
  assert.equal(wants({ pushPrefs: { notice: false } }, 'task'), true);
  assert.equal(noticePush({ id: 'n', recipients: [], text: '' }).type, 'notice');
});

test('вечірнє нагадування: взяте — водію, вільне — водіям проєкту', async () => {
  const { tomorrowReminders } = await import('../functions/messages.js');
  const users = [{ id: 'a', role: 'driver' }, { id: 'b', role: 'driver' }, { id: 'e', role: 'driver', kind: 'emp' }];
  const projects = [{ id: 'p1', name: 'Струмет', members: ['a', 'b'] }];
  const ev = (id, extra) => ({ id, project: 'p1', date: '2026-12-01', time: '07:00', title: 'Медкомісія', people: 3, note: '', need: true, ...extra });
  const r = tomorrowReminders([ev('t', { status: 'taken', driver: 'a' }), ev('o', { status: 'open' }), ev('x', { status: 'done', driver: 'a' }),
    ev('n', { need: false }), ev('d', { status: 'open', date: '2026-12-02' })], projects, users, '2026-12-01');
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].uids, ['a']);
  assert.match(r[0].title, /Завтра о 07:00 — Медкомісія/);
  assert.deepEqual(r[1].uids, ['a', 'b']);
  assert.match(r[1].title, /Завтра потрібен водій/);
  assert.equal(r[0].type, 'remind');
});

test('кілометраж: зміна 60–90 хв тому і без показника', async () => {
  const { kmReminders, warsawKey } = await import('../functions/messages.js');
  const now = Date.UTC(2026, 10, 30, 8, 0); // 09:00 у Варшаві
  const min = 60000;
  const shifts = [
    { uid: 'a', start: now - 70 * min, end: null },   // так
    { uid: 'b', start: now - 70 * min, end: null },   // уже вписав
    { uid: 'c', start: now - 30 * min, end: null },   // ще рано
    { uid: 'd', start: now - 100 * min, end: null },  // уже нагадували
    { uid: 'e', start: now - 70 * min, end: now },    // закінчив
  ];
  const r = kmReminders(shifts, (uid, key) => uid === 'b' && key === '2026-11-30', now);
  assert.deepEqual(r.map((m) => m.uids[0]), ['a']);
  assert.equal(warsawKey(Date.UTC(2026, 10, 30, 23, 30)), '2026-12-01'); // після півночі у Варшаві
});

test('пуш-сповіщення — мовою людини (text(lang))', () => {
  const m = noticePush({ id: 'n1', by: 'boss', byName: 'Денис', recipients: ['a'], text: 'Привіт', important: false });
  assert.match(m.title, /Нове оголошення · Денис/);
  assert.equal(m.text('en').title, '📢 New announcement · Денис');
  assert.equal(m.text('pl').body, 'Привіт'); // текст людини не перекладається
  const ev = { id: 'ev1', project: 'p1', date: '2026-12-01', time: '07:00', title: 'Медкомісія', people: 3, need: true, status: 'open', by: 'b' };
  const t = taskCreatedPush(ev, { id: 'p1', name: 'Струмет', members: ['a'] }, [{ id: 'a', role: 'driver' }]);
  assert.match(t.text('ru').body, /в 07:00 · 3 чел\. · Струмет/);
  assert.match(t.text('pl').title, /Potrzebny kierowca/);
});

test('щомісячне нагадування — зранку водіям проєкту в день повтору', async () => {
  const { monthlyReminders, monthlyOn } = await import('../functions/messages.js');
  const e = { id: 'm1', project: 'p1', date: '2026-10-31', time: '', title: 'Фото лічильника', note: 'Надішли керівнику', repeat: 'month' };
  assert.ok(monthlyOn(e, '2026-11-30'), 'у листопаді — 30-те');
  assert.ok(monthlyOn(e, '2027-02-28'));
  assert.ok(!monthlyOn(e, '2026-11-29'));
  assert.ok(!monthlyOn({ ...e, repeat: undefined }, '2026-11-30'));
  const users = [{ id: 'a', role: 'driver' }, { id: 'e', role: 'driver', kind: 'emp' }, { id: 'h', role: 'hr', kind: 'hr' }];
  const [m] = monthlyReminders([e], [{ id: 'p1', name: 'Струмет', members: ['a', 'e'] }], users, '2026-12-31');
  assert.deepEqual(m.uids, ['a']);
  assert.equal(m.title, '🔁 Сьогодні: Фото лічильника');
  assert.equal(m.body, 'Надішли керівнику · Струмет');
  assert.equal(m.text('pl').title, '🔁 Dziś: Фото лічильника');
  assert.deepEqual(monthlyReminders([e], [{ id: 'p1', members: ['a'] }], users, '2026-12-30'), []);
});

test('керівники проєктів: users.leads з усіх проєктів людини', async () => {
  const { leadsFor, touchedBy } = await import('../functions/messages.js');
  const projects = [
    { id: 'p1', members: ['a', 'b'], emps: ['e'], hr: ['h'], leads: ['L1'] },
    { id: 'p2', members: ['a'], leads: ['L2', 'L1'] },
    { id: 'p3', members: ['c'] },
  ];
  assert.deepEqual(leadsFor('a', projects), ['L1', 'L2']);
  assert.deepEqual(leadsFor('e', projects), ['L1'], 'працівник теж');
  assert.deepEqual(leadsFor('c', projects), []);
  assert.deepEqual(leadsFor('h', projects), ['L1'], 'кадри теж');
  assert.deepEqual(leadsFor('L1', projects), [], 'керівник сам собі — ні');
  assert.deepEqual(touchedBy({ members: ['a'], emps: ['e'] }, { members: ['b'] }).sort(), ['a', 'b', 'e'], 'і хто вийшов, і хто прийшов');
  assert.deepEqual(touchedBy(null, { members: ['a'] }), ['a']);
});

test('вихідний: водіям проєкту, кадрам, керівникам, адміністраторам — не працівникам і не собі', async () => {
  const { dayOffPush } = await import('../functions/messages.js');
  const users = [{ id: 'a', role: 'driver' }, { id: 'b', role: 'driver' }, { id: 'e', role: 'driver', kind: 'emp' }];
  const p = { id: 'p1', name: 'Струмет', members: ['a', 'b'], emps: ['e'], hr: ['h'], leads: ['L'] };
  const ev = { id: 'o1', project: 'p1', date: '2026-12-05', dateTo: '2026-12-07', title: 'Сімейні справи', off: true, by: 'a', byName: 'Андрій' };
  const m = dayOffPush(ev, p, users, ['boss']);
  assert.deepEqual(m.uids.sort(), ['L', 'b', 'boss', 'h']);
  assert.equal(m.type, 'off');
  assert.equal(m.title, '🏖 Андрій — вихідний');
  assert.match(m.body, /5 груд.* – .*7 груд.*Сімейні справи · Струмет/);
  assert.equal(m.text('en').title, '🏖 Андрій — day off');
  assert.equal(dayOffPush({ ...ev, off: false }, p, users), null);
});

test('на телефон: смайлик окремо, вид іконки є, файл іконки є — для всіх видів і мов', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { PUSH_ICONS } = await import('../scripts/push-icons.mjs');
  const users = [{ id: 'a', role: 'driver' }, { id: 'b', role: 'driver' }];
  const p = { id: 'p1', name: 'Млешна', members: ['a', 'b'], hr: ['h'], leads: ['l'] };
  const base = { id: 'ev1', need: true, by: 'olha', title: 'Медкомісія', date: '2026-12-01', time: '07:00', project: 'p1' };
  const all = [
    noticePush({ id: 'n', text: 'x', by: 'b', recipients: ['a'] }),
    noticePush({ id: 'n', text: 'x', by: 'b', important: true, recipients: ['a'] }),
    taskCreatedPush({ ...base, status: 'open' }, p, users),
    dayOffPush({ id: 'o', project: 'p1', date: '2026-12-05', title: 'x', off: true, by: 'a', byName: 'Андрій' }, p, users),
    ...['taken', 'onway', 'done'].map((st) => taskStepPush({ ...base, status: 'open' }, { ...base, status: st, driver: 'a', driverName: 'Андрій' })),
    taskStepPush({ ...base, status: 'taken', driver: 'a', driverName: 'Андрій' }, { ...base, status: 'open', driver: null }),
    pendingUserPush({ id: 'u', role: 'pending', name: 'Н' }, ['boss']),
    ...tomorrowReminders([{ ...base, status: 'open' }], [p], users, '2026-12-01'),
    ...monthlyReminders([{ id: 'm', project: 'p1', date: '2026-11-01', title: 'Звіт', repeat: 'month' }], [p], users, '2026-12-01'),
    ...kmReminders([{ uid: 'a', start: 1000, end: null }], () => false, 1000 + 70 * 60000),
    ...longShiftReminders([{ uid: 'a', start: 1000, end: null }], 1000 + 10 * 3600e3 + 60000),
    testPush(),
    ...['holiday', 'closed', 'short'].map((k) => holidayPush({ id: 'h' + k, kind: k, title: 'Різдво', date: '2026-12-25', until: '14:00', scope: 'all', notify: true, by: 'boss', byName: 'Денис' }, [p], users)),
    ...payReminders([{ id: 'pay', kind: 'pay', title: '', date: '2026-12-10', repeat: 'month', scope: 'all', notify: true }], [p], users, '2026-12-10'),
  ];
  const sw = readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8');
  const kinds = new Set();
  for (const m of all) {
    assert.ok(m, 'повідомлення є');
    assert.ok(PUSH_ICONS[m.icon], `вид іконки «${m.icon}»`);
    kinds.add(m.icon);
    for (const l of ['uk', 'ru', 'pl', 'en']) {
      const d = pushData(m, l);
      assert.ok(d.emoji, `смайлик відділено: ${l} ${d.title}`);
      assert.doesNotMatch(d.title, /^\p{Extended_Pictographic}/u, d.title);
      assert.ok(d.title.length > 3);
    }
  }
  assert.equal(kinds.size, Object.keys(PUSH_ICONS).length, 'усі іконки використовуються');
  for (const k of Object.keys(PUSH_ICONS)) {
    for (const f of [`push/${k}.png`, `push/b-${k}.png`]) {
      assert.ok(existsSync(new URL('../site/' + f, import.meta.url)), f);
      assert.ok(sw.includes(`'${f}'`), 'у FILES: ' + f);
    }
  }
  // Старий формат (без смайлика) не ламається
  assert.deepEqual(pushData({ title: 'Привіт', body: 'b', url: './x', tag: 't' }), { title: 'Привіт', emoji: '', icon: '', body: 'b', url: './x', tag: 't' });
});

test('«Ти ще на зміні?»: о 10-й і 12-й годині, кожне — рівно раз; закінчені зміни — ні', () => {
  const H = 3600e3, M = 60000, start = Date.UTC(2026, 11, 2, 5, 40); // 06:40 у Варшаві
  const s = { uid: 'a', start, end: null };
  const at = (min) => longShiftReminders([s], start + min * M).length;
  // перевірка щопівгодини з будь-яким зсувом — рівно одне нагадування на 10 год і одне на 12 год
  for (const off of [0, 7, 29]) {
    let n = 0;
    for (let t = off; t < 16 * 60; t += 30) n += at(t);
    assert.equal(n, 2, 'зсув ' + off);
  }
  assert.equal(at(9 * 60 + 59), 0);
  assert.equal(at(10 * 60), 0); // рівно 10:00 — ще ні; найближча перевірка в (10:00; 10:30]
  assert.equal(at(10 * 60 + 1), 1);
  assert.equal(at(10 * 60 + 30), 1);
  assert.equal(at(10 * 60 + 31), 0);
  assert.equal(at(12 * 60 + 10), 1);
  assert.equal(longShiftReminders([{ ...s, end: start + 11 * H }], start + 12 * H).length, 0);
  const m = longShiftReminders([s], start + 10 * H + 5 * M)[0];
  assert.deepEqual(m.uids, ['a']);
  assert.equal(m.type, 'long');
  assert.equal(m.title, '⏱️ Ти ще на зміні?');
  assert.match(m.body, /вже 10 год \(з 06:40\)/);
  assert.match(m.text('en').body, /10 h \(since 06:40\)/);
  assert.equal(pushData(m, 'pl').title, 'Jesteś jeszcze na zmianie?');
});

test('неробочі дні: кому, тексти, напередодні; зарплата зранку', async () => {
  const users = [{ id: 'a', role: 'driver' }, { id: 'b', role: 'driver' }, { id: 'e', role: 'driver', kind: 'emp' }, { id: 'h', role: 'hr' },
    { id: 'L', role: 'lead' }, { id: 'boss', role: 'manager', name: 'Денис' }, { id: 'x', role: 'disabled' }, { id: 'n', role: 'pending' }];
  const p = { id: 'p1', name: 'Струмет', members: ['a', 'x'], emps: ['e'], hr: ['h'], leads: ['L'] };
  const xmas = { id: 'x1', kind: 'holiday', title: 'Різдво', date: '2026-12-25', dateTo: '2026-12-26', scope: 'all', notify: true, by: 'boss', byName: 'Денис' };
  assert.deepEqual(holidayUids(xmas, [p], users).sort(), ['L', 'a', 'b', 'boss', 'e', 'h']);
  const m = holidayPush(xmas, [p], users);
  assert.ok(m.uids.includes('boss'), 'і автору');
  assert.match(m.title, /^🎉 Свято: .*25.*26.* — Різдво$/);
  assert.match(m.body, /уся фірма · додав\(ла\) Денис/);
  assert.equal(m.icon, 'holiday');
  assert.equal(pushData(m, 'en').title.startsWith('Holiday'), true);
  const closed = { ...xmas, id: 'c', kind: 'closed', title: 'Немає замовлень', scope: 'project', project: 'p1', by: 'L', byName: 'Лена' };
  assert.deepEqual(holidayPush(closed, [p], users).uids.sort(), ['L', 'a', 'boss', 'e', 'h']); // люди проєкту + адміністратор + автор, не вимкнені
  const people = { ...closed, id: 'pp', scope: 'people', people: ['a', 'x'] };
  assert.deepEqual(holidayUids(people, [p], users), ['a']);
  assert.equal(holidayPush({ ...xmas, notify: false }, [p], users), null);
  // Напередодні — лише перший день
  assert.equal(holidayReminders([xmas, closed], [p], users, '2026-12-25').length, 2);
  assert.equal(holidayReminders([xmas], [p], users, '2026-12-26').length, 0);
  assert.match(holidayReminders([xmas], [p], users, '2026-12-25')[0].title, /^🎉 Завтра свято — Різдво$/);
  const sh = { ...xmas, kind: 'short', title: 'Святвечір', until: '14:00', date: '2026-12-24', dateTo: undefined };
  assert.match(holidayReminders([sh], [p], users, '2026-12-24')[0].title, /до 14:00/);
  // Зарплата: 10-го щомісяця; 10.01.2027 — неділя → п'ятниця 8-го
  const pay = { id: 'pay', kind: 'pay', title: '', date: '2026-10-10', repeat: 'month', move: true, scope: 'all', notify: true, note: 'на картку' };
  assert.equal(payReminders([pay], [p], users, '2027-01-08').length, 1);
  assert.equal(payReminders([pay], [p], users, '2027-01-10').length, 0);
  assert.equal(payReminders([pay], [p], users, '2027-01-08')[0].title, '💰 Завтра зарплата');
  // Одразу, щойно додали: найближчий день виплати; суботу лишаємо суботою, якщо перенесення вимкнене
  const sat = { id: 'sat', kind: 'pay', title: '', date: '2026-12-12', repeat: 'month', move: false, scope: 'all', notify: true, note: 'на картку', by: 'boss', byName: 'Денис' };
  const now = holidayPush(sat, [p], users, [], '2026-12-07');
  assert.match(now.title, /^💰 Зарплата: сб, 12 грудня$/);
  assert.equal(now.body, 'щомісяця, 12 числа · на картку · уся фірма · додав(ла) Денис');
  assert.ok(now.uids.includes('boss'), 'автор теж отримує');
  assert.equal(now.icon, 'pay');
  assert.match(holidayPush({ ...sat, move: true }, [p], users, [], '2026-12-07').title, /пт, 11 грудня/);
  assert.match(holidayPush({ ...sat, kind: 'advance' }, [p], users, [], '2026-12-13').title, /^💰 Аванс: .*12 січня$/);
  assert.equal(pushData(now, 'pl').title, 'Wypłata: sob., 12 grudnia');
  assert.equal(holidayPush({ ...sat, notify: false }, [p], users, [], '2026-12-07'), null);
  assert.match(payReminders([pay], [p], users, '2027-01-08')[0].body, /на картку · уся фірма/);
  // Сервер і апка рахують день виплати однаково
  const { expandHolidays } = await import('../site/src/holiday-calc.js');
  const hol = [{ id: 'h', kind: 'holiday', title: 'x', date: '2026-12-10', scope: 'all' }, { id: 'c', kind: 'closed', title: 'y', date: '2027-03-09', dateTo: '2027-03-10', scope: 'project', project: 'p1' }];
  for (const variant of [pay, { ...pay, scope: 'project', project: 'p1' }, { ...pay, date: '2026-10-31' }, { ...pay, date: '2026-11-01' }, { ...pay, move: false }, { ...pay, repeat: undefined }]) {
    const app = new Set(expandHolidays([variant], '2026-09-01', '2027-12-31', [variant, ...hol]).map((h) => h.date));
    for (let t = Date.UTC(2026, 8, 1); t <= Date.UTC(2027, 11, 31); t += 86400000) {
      const k = new Date(t).toISOString().slice(0, 10);
      assert.equal(payOn(variant, k, hol), app.has(k), `${JSON.stringify(variant)} ${k}`);
    }
  }
});
