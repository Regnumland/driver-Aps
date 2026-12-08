import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as srv from '../functions/invites.js';
import * as app from '../site/src/login-id.js';
import { checkAccount } from '../functions/accounts.js';

const D = 86400000;

test('номер телефону: польський, український, з кодом — у вигляді +…', () => {
  const cases = [
    ['512 345 678', '+48512345678'], ['512-345-678', '+48512345678'], ['+48 512 345 678', '+48512345678'],
    ['0048512345678', '+48512345678'], ['48512345678', '+48512345678'], ['067 123 45 67', '+380671234567'],
    ['+380 (67) 123-45-67', '+380671234567'], ['380671234567', '+380671234567'],
    ['', null], ['12345', null], ['abc', null], ['+48 abc', null], ['+1234567', null], ['5123456789', null],
  ];
  for (const [raw, want] of cases) {
    assert.equal(srv.normPhone(raw), want, `сервер: ${raw}`);
    assert.equal(app.normPhone(raw), want, `апка: ${raw}`);
  }
});

test('вхід за телефоном: службова адреса однакова на сервері й в апці', () => {
  assert.equal(srv.PHONE_DOMAIN, app.PHONE_DOMAIN);
  assert.equal(srv.phoneLogin('+48512345678'), '48512345678@phone.invalid');
  assert.equal(app.loginEmail(' 512 345 678 '), srv.phoneLogin('+48512345678'));
  assert.equal(app.loginEmail(' Andrii@Test.UA '), 'andrii@test.ua');
  assert.equal(app.loginEmail('12'), null);
  assert.equal(app.loginEmail(''), null);
  assert.ok(app.isPhone('512345678') && !app.isPhone('a@b.pl') && !app.isPhone('12'));
  assert.ok(app.isPhoneEmail('48512345678@phone.invalid') && !app.isPhoneEmail('a@b.pl'));
  assert.equal(app.prettyPhone('+48512345678'), '+48 512 345 678');
  assert.equal(app.prettyPhone('+380671234567'), '+380 67 123 45 67');
});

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

test('запрошення без пароля: за телефоном (службова адреса) або email', () => {
  const boss = { role: 'manager' };
  const r = checkAccount(boss, 'boss', { name: ' Микола  Хирний ', login: '512 345 678', role: 'driver' }, 5);
  assert.equal(r.error, undefined);
  assert.equal(r.invite, true);
  assert.equal(r.password, null);
  assert.equal(r.email, '48512345678@phone.invalid');
  assert.equal(r.phone, '+48512345678');
  assert.deepEqual(r.profile, { name: 'Микола Хирний', role: 'driver', createdAt: 5, email: '', phone: '+48512345678', inviteAt: 5, inviteExp: 5 + 7 * D });
  const e = checkAccount(boss, 'boss', { name: 'Олена', login: 'Olena@Firma.PL', role: 'hr' }, 5);
  assert.equal(e.email, 'olena@firma.pl');
  assert.equal(e.profile.kind, 'hr');
  assert.equal(e.profile.mustChange, undefined, 'пароль людина придумає сама');
  assert.equal(checkAccount(boss, 'boss', { name: 'Х', login: '123', role: 'driver' }).reason, 'phone');
  assert.equal(checkAccount(boss, 'boss', { name: 'Х', login: 'bad@', role: 'driver' }).reason, 'email');
  assert.deepEqual(checkAccount({ role: 'lead' }, 'L', { name: 'Х', login: '512345678', role: 'emp' }).profile.leads, ['L']);
});
