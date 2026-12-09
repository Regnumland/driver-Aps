import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as srv from '../functions/people.js';
import * as app from '../site/src/people-calc.js';

const admin = { role: 'manager', name: 'Денис' };
const lead = { role: 'lead', kind: 'lead', name: 'Лена' };
const drv = (leads = ['L']) => ({ role: 'driver', name: 'Іван', leads });

test('видалити: адміністратор — будь-кого, крім себе й адміністраторів', () => {
  assert.equal(srv.canRemove(admin, 'A', drv([]), 'u1'), null);
  assert.equal(srv.canRemove(admin, 'A', { role: 'hr', kind: 'hr' }, 'u2'), null);
  assert.equal(srv.canRemove(admin, 'A', { role: 'lead', kind: 'lead' }, 'u3'), null);
  assert.equal(srv.canRemove(admin, 'A', { role: 'disabled' }, 'u4'), null);
  assert.equal(srv.canRemove(admin, 'A', { role: 'manager' }, 'u5'), 'manager');
  assert.equal(srv.canRemove(admin, 'A', admin, 'A'), 'self');
  assert.equal(srv.canRemove(admin, 'A', null, 'x'), 'not-found');
});

test('видалити: керівник проєкту — лише своїх і лише тих, хто не в чужих проєктах', () => {
  assert.equal(srv.canRemove(lead, 'L', drv(['L']), 'u1'), null);
  assert.equal(srv.canRemove(lead, 'L', { role: 'driver', kind: 'emp', leads: ['L'] }, 'u2'), null);
  assert.equal(srv.canRemove(lead, 'L', { role: 'hr', kind: 'hr', leads: ['L'] }, 'u3'), null);
  assert.equal(srv.canRemove(lead, 'L', drv(['X']), 'u1'), 'not-yours');
  assert.equal(srv.canRemove(lead, 'L', drv([]), 'u1'), 'not-yours');
  assert.equal(srv.canRemove(lead, 'L', drv(['L', 'X']), 'u1'), 'other-lead');
  assert.equal(srv.canRemove(lead, 'L', { role: 'lead', kind: 'lead', leads: ['L'] }, 'u4'), 'lead-only-by-admin');
  assert.equal(srv.canRemove(lead, 'L', { role: 'manager' }, 'u5'), 'manager');
  assert.equal(srv.canRemove({ role: 'driver' }, 'D', drv(['L']), 'u1'), 'not-boss');
  assert.equal(srv.canRemove({ role: 'hr', kind: 'hr' }, 'H', drv(['L']), 'u1'), 'not-boss');
});

test('повернути: попередній доступ за типом людини', () => {
  assert.equal(srv.roleBack({ role: 'deleted' }), 'driver');
  assert.equal(srv.roleBack({ role: 'deleted', kind: 'emp' }), 'driver');
  assert.equal(srv.roleBack({ role: 'deleted', kind: 'hr' }), 'hr');
  assert.equal(srv.roleBack({ role: 'deleted', kind: 'lead' }), 'lead');
  const del = Symbol('del');
  assert.deepEqual(srv.backPatch({ kind: 'hr' }, del), { role: 'hr', deletedAt: del, deletedBy: del, deletedByName: del, goneProjects: del });
});

test('видалення: відкрита зміна закінчується зараз, відкрита перерва — теж; позначка, хто', () => {
  const s = { start: 1000, end: null, breaks: [{ start: 1100, end: 1200 }, { start: 1500, end: null }] };
  const p = srv.closedShift(s, 2000, { uid: 'A', name: 'Денис' });
  assert.equal(p.end, 2000);
  assert.deepEqual(p.breaks, [{ start: 1100, end: 1200 }, { start: 1500, end: 2000 }]);
  assert.equal(p.editedBy, 'A');
  assert.equal(p.editedByName, 'Денис');
  assert.equal(p.editedAt, 2000);
  assert.equal(srv.closedShift({ start: 1, end: null }, 5, { uid: 'A' }).editedByName, '—');
});

test('видалення: запис лишається з іменем (для звітів), особисте стирається', () => {
  const del = Symbol('del');
  const p = srv.gonePatch(3000, { uid: 'A', name: 'Денис' }, del, ['strumet', 'mleshna', 'strumet']);
  assert.deepEqual(p.goneProjects, ['strumet', 'mleshna']); // звіти проєкту й далі показують її години
  assert.deepEqual(srv.gonePatch(1, { uid: 'A' }, del).goneProjects, []);
  assert.equal(p.role, 'deleted');
  assert.equal(p.deletedAt, 3000);
  assert.equal(p.deletedBy, 'A');
  assert.equal(p.deletedByName, 'Денис');
  for (const k of ['photo', 'myCar', 'pushPrefs', 'lang', 'mustChange', 'inviteAt', 'inviteExp']) assert.equal(p[k], del, k);
  for (const k of ['name', 'email', 'kind', 'leads']) assert.ok(!(k in p), k + ' лишається');
});

test('тип водій ↔ працівник: хто може', () => {
  assert.equal(srv.canSetKind(admin, 'A', drv([]), 'u1', 'emp'), null);
  assert.equal(srv.canSetKind(admin, 'A', { role: 'driver', kind: 'emp' }, 'u1', ''), null);
  assert.equal(srv.canSetKind(admin, 'A', { role: 'disabled' }, 'u1', 'emp'), null);
  assert.equal(srv.canSetKind(admin, 'A', { role: 'hr', kind: 'hr' }, 'u1', 'emp'), 'not-driver');
  assert.equal(srv.canSetKind(admin, 'A', { role: 'lead', kind: 'lead' }, 'u1', ''), 'not-driver');
  assert.equal(srv.canSetKind(admin, 'A', { role: 'deleted' }, 'u1', 'emp'), 'not-driver');
  assert.equal(srv.canSetKind(admin, 'A', drv([]), 'u1', 'hr'), 'kind');
  assert.equal(srv.canSetKind(lead, 'L', drv(['L']), 'u1', 'emp'), null);
  assert.equal(srv.canSetKind(lead, 'L', drv(['L', 'X']), 'u1', 'emp'), null); // тип — для всіх проєктів одразу
  assert.equal(srv.canSetKind(lead, 'L', drv(['X']), 'u1', 'emp'), 'not-yours');
  assert.equal(srv.canSetKind({ role: 'driver' }, 'D', drv(['L']), 'u1', 'emp'), 'not-boss');
  assert.equal(srv.canSetKind(admin, 'A', admin, 'A', ''), 'self');
});

test('тип водій ↔ працівник: людина переходить в усіх проєктах', () => {
  const projects = [
    { id: 'a', members: ['u1', 'u2'], emps: [] },
    { id: 'b', members: ['u2'], emps: ['u3'] },
    { id: 'c', members: ['u1'], emps: ['u1'] }, // і там, і там (старі дані)
  ];
  assert.deepEqual(srv.kindMoves(projects, 'u1', 'emp'), [
    { id: 'a', members: ['u2'], emps: ['u1'] },
    { id: 'c', members: [], emps: ['u1'] },
  ]);
  assert.deepEqual(srv.kindMoves(projects, 'u3', ''), [{ id: 'b', members: ['u2', 'u3'], emps: [] }]);
  assert.deepEqual(srv.kindMoves(projects, 'u2', ''), []);
  assert.deepEqual(srv.kindMoves([{ id: 'x', members: [] }], 'u9', 'emp'), []);
});

// ---------- Апка (site/src/people-calc.js) — та сама логіка, що на сервері ----------

test('апка: кнопка «Видалити з апки» — як дозволяє сервер', () => {
  const boss = { uid: 'A', role: 'manager' }, me = { uid: 'L', role: 'lead' };
  assert.equal(app.removeState(boss, { id: 'u1', role: 'driver' }), 'ok');
  assert.equal(app.removeState(boss, { id: 'u2', role: 'lead', kind: 'lead' }), 'ok');
  assert.equal(app.removeState(boss, { id: 'u3', role: 'manager' }), null);
  assert.equal(app.removeState(boss, { id: 'A', role: 'manager' }), null);
  assert.equal(app.removeState(boss, { id: 'u4', role: 'deleted' }), null);
  assert.equal(app.removeState(me, { id: 'u1', role: 'driver', leads: ['L'] }), 'ok');
  assert.equal(app.removeState(me, { id: 'u1', role: 'driver', leads: ['L', 'X'] }), 'other-lead');
  assert.equal(app.removeState(me, { id: 'u1', role: 'driver', leads: ['X'] }), null);
  assert.equal(app.removeState(me, { id: 'u5', role: 'lead', kind: 'lead', leads: ['L'] }), null);
  assert.equal(app.removeState({ uid: 'D', role: 'driver' }, { id: 'u1', role: 'driver', leads: ['L'] }), null);
  // сервер погоджується з апкою
  for (const [meP, t] of [[boss, { id: 'u1', role: 'driver' }], [me, { id: 'u1', role: 'driver', leads: ['L', 'X'] }], [me, { id: 'u1', role: 'driver', leads: ['L'] }]]) {
    const srvWhy = srv.canRemove({ role: meP.role }, meP.uid, t, t.id);
    assert.equal(app.removeState(meP, t) === 'ok', srvWhy === null);
  }
});

test('апка: перемикач типу і видалені за вкладками', () => {
  assert.ok(app.kindSwitchable({ role: 'driver' }));
  assert.ok(app.kindSwitchable({ role: 'disabled', kind: 'emp' }));
  assert.ok(!app.kindSwitchable({ role: 'hr', kind: 'hr' }));
  assert.ok(!app.kindSwitchable({ role: 'deleted' }));
  assert.ok(!app.kindSwitchable(null));
  const users = [
    { id: 'a', role: 'deleted', deletedAt: 1 }, { id: 'b', role: 'deleted', kind: 'emp', deletedAt: 2 },
    { id: 'c', role: 'deleted', deletedAt: 5 }, { id: 'd', role: 'driver' }, { id: 'e', role: 'deleted', kind: 'hr' },
  ];
  assert.deepEqual(app.goneOf(users, 'drivers').map((u) => u.id), ['c', 'a']);
  assert.deepEqual(app.goneOf(users, 'emp').map((u) => u.id), ['b']);
  assert.deepEqual(app.goneOf(users, 'hr').map((u) => u.id), ['e']);
  assert.deepEqual(app.goneOf(users, 'lead'), []);
  assert.ok(app.isGone({ role: 'deleted' }) && !app.isGone({ role: 'disabled' }) && !app.isGone(null));
});

test('апка: «Повернути» — лише видаленим і лише тим, хто міг видалити', () => {
  const boss = { uid: 'A', role: 'manager' }, me = { uid: 'L', role: 'lead' };
  assert.equal(app.restoreState(boss, { id: 'u1', role: 'deleted' }), 'ok');
  assert.equal(app.restoreState(boss, { id: 'u1', role: 'driver' }), null);
  assert.equal(app.restoreState(me, { id: 'u1', role: 'deleted', leads: ['L'] }), 'ok');
  assert.equal(app.restoreState(me, { id: 'u1', role: 'deleted', leads: ['L', 'X'] }), 'other-lead');
  assert.equal(app.restoreState(me, { id: 'u1', role: 'deleted', kind: 'lead', leads: ['L'] }), null);
  assert.equal(app.restoreState(me, { id: 'u1', role: 'deleted', leads: [] }), null);
});
