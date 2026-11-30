import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants } from '../functions/messages.js';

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
