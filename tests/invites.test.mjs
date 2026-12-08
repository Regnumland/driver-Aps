import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as srv from '../functions/invites.js';
import { checkAccount } from '../functions/accounts.js';

const D = 86400000;

test('токен запрошення: випадковий, довгий; у базі — лише відбиток', () => {
  const a = srv.newToken(), b = srv.newToken();
  assert.notEqual(a, b);
  assert.ok(srv.tokenOk(a) && a.length === 24);
  assert.ok(!srv.tokenOk('short') && !srv.tokenOk('a/b'.repeat(10)) && !srv.tokenOk(null));
  assert.equal(srv.tokenHash('x'), srv.tokenHash('x'));
  assert.match(srv.tokenHash(a), /^[0-9a-f]{64}$/);
  assert.notEqual(srv.tokenHash(a), a);
});

test('стан запрошення: діє 7 днів і лише один раз', () => {
  const now = 1000 * D;
  const inv = { createdAt: now, expiresAt: srv.inviteExpiry(now), usedAt: null };
  assert.equal(inv.expiresAt - now, 7 * D);
  assert.equal(srv.inviteState(inv, now + D), 'ok');
  assert.equal(srv.inviteState(inv, now + 8 * D), 'expired');
  assert.equal(srv.inviteState({ ...inv, usedAt: now + 1 }, now + D), 'used');
  assert.equal(srv.inviteState(null, now), 'bad');
  assert.ok(srv.privacyOk('2026-12') && !srv.privacyOk('') && !srv.privacyOk('x'.repeat(30)) && !srv.privacyOk(5));
});

test('нове посилання / скасувати: адміністратор — будь-кому, крім адміністраторів; керівник проєкту — своїм', () => {
  const boss = { role: 'manager' }, lead = { role: 'lead' };
  const mine = { role: 'driver', leads: ['L'] }, other = { role: 'driver', leads: ['X'] };
  assert.ok(srv.canInvite(boss, 'b', other));
  assert.ok(!srv.canInvite(boss, 'b', { role: 'manager' }));
  assert.ok(srv.canInvite(lead, 'L', mine));
  assert.ok(!srv.canInvite(lead, 'L', other));
  assert.ok(!srv.canInvite(lead, 'L', { role: 'lead', leads: ['L'] }));
  assert.ok(!srv.canInvite({ role: 'driver' }, 'd', mine));
  assert.ok(!srv.canInvite(undefined, 'x', mine));
});

test('запрошення без пароля: вхід за email, пароль людина придумає сама', () => {
  const boss = { role: 'manager' };
  const r = checkAccount(boss, 'boss', { name: ' Микола  Хирний ', email: ' Mykola@Firma.PL ', role: 'driver' }, 5);
  assert.equal(r.error, undefined);
  assert.equal(r.invite, true);
  assert.equal(r.password, null);
  assert.equal(r.email, 'mykola@firma.pl');
  assert.deepEqual(r.profile, { name: 'Микола Хирний', role: 'driver', createdAt: 5, email: 'mykola@firma.pl', inviteAt: 5, inviteExp: 5 + 7 * D });
  const e = checkAccount(boss, 'boss', { name: 'Олена', email: 'olena@firma.pl', role: 'hr' }, 5);
  assert.equal(e.profile.kind, 'hr');
  assert.equal(e.profile.mustChange, undefined, 'пароль людина придумає сама');
  assert.equal(checkAccount(boss, 'boss', { name: 'Х', email: '512 345 678', role: 'driver' }).reason, 'email', 'телефон замість email — ні');
  assert.equal(checkAccount(boss, 'boss', { name: 'Х', email: 'bad@', role: 'driver' }).reason, 'email');
  assert.deepEqual(checkAccount({ role: 'lead' }, 'L', { name: 'Х', email: 'x@firma.pl', role: 'emp' }).profile.leads, ['L']);
});
