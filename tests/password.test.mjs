import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passwordProblem, genPassword } from '../site/src/password.js';

test('пароль: щонайменше 8 символів, літери й цифри, не з найпоширеніших', () => {
  for (const bad of ['', '123456', 'abcdefgh', '12345678', 'Password', 'qwerty123', 'kot123']) assert.ok(passwordProblem(bad), bad);
  for (const ok of ['Kierowca2026', 'mamA4sad', 'Водій2026', 'x9x9x9x9']) assert.equal(passwordProblem(ok), null, ok);
});

test('тимчасовий пароль: 10 символів, з літерами й цифрами, без схожих символів', () => {
  for (let i = 0; i < 200; i++) {
    const p = genPassword();
    assert.equal(p.length, 10);
    assert.equal(passwordProblem(p), null, p);
    assert.doesNotMatch(p, /[0O1lI]/);
  }
});
