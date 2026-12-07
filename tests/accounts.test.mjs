import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAccount, weakPassword } from '../functions/accounts.js';

const boss = { role: 'manager' }, lead = { role: 'lead' };
const ok = { name: '  Андрій   Коваль ', email: ' Andrii@Test.UA ', password: 'Kierowca26', role: 'driver' };

test('створити обліковий запис: адміністратор — будь-кого, керівник проєкту — своїх, інші — ні', () => {
  const r = checkAccount(boss, 'boss', ok, 5);
  assert.equal(r.error, undefined);
  assert.equal(r.email, 'andrii@test.ua');
  assert.deepEqual(r.profile, { name: 'Андрій Коваль', email: 'andrii@test.ua', role: 'driver', createdAt: 5, mustChange: true });
  assert.deepEqual(checkAccount(boss, 'boss', { ...ok, role: 'emp' }).profile.kind, 'emp');
  assert.equal(checkAccount(boss, 'boss', { ...ok, role: 'emp' }).profile.role, 'driver');
  assert.equal(checkAccount(boss, 'boss', { ...ok, role: 'hr' }).profile.role, 'hr');
  assert.equal(checkAccount(boss, 'boss', { ...ok, role: 'lead' }).profile.kind, 'lead');
  // керівник проєкту — одразу «свої», без права створити керівника
  assert.deepEqual(checkAccount(lead, 'L', ok).profile.leads, ['L']);
  assert.equal(checkAccount(lead, 'L', { ...ok, role: 'lead' }).error, 'permission-denied');
  // водій, кадри, невідомий — ні
  for (const c of [{ role: 'driver' }, { role: 'hr' }, { role: 'pending' }, { role: 'disabled' }, undefined]) assert.equal(checkAccount(c, 'x', ok).error, 'permission-denied');
  // адміністратора створити не можна
  assert.equal(checkAccount(boss, 'boss', { ...ok, role: 'manager' }).error, 'invalid-argument');
});

test('створити обліковий запис: некоректні дані', () => {
  assert.equal(checkAccount(boss, 'b', { ...ok, name: '' }).reason, 'name');
  assert.equal(checkAccount(boss, 'b', { ...ok, name: 'x'.repeat(61) }).reason, 'name');
  assert.equal(checkAccount(boss, 'b', { ...ok, email: 'no-at' }).reason, 'email');
  assert.equal(checkAccount(boss, 'b', { ...ok, password: '123456' }).reason, 'weak-password');
  assert.equal(checkAccount(boss, 'b', { ...ok, password: 'abcdefgh' }).reason, 'weak-password');
  assert.equal(checkAccount(boss, 'b', null).reason, 'role');
  assert.ok(weakPassword(undefined) && weakPassword('a1') && !weakPassword('Водій2026'));
});
