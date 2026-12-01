import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inlineScriptHashes, securityHeaders } from '../scripts/headers.mjs';

test('CSP дозволяє вбудовані скрипти index.html (хеші актуальні)', () => {
  const csp = securityHeaders()['Content-Security-Policy'];
  assert.ok(csp, 'немає Content-Security-Policy у site/firebase.json');
  for (const h of inlineScriptHashes()) {
    assert.ok(csp.includes(h), `вбудований <script> змінився — додай у script-src site/firebase.json: ${h}`);
  }
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), 'script-src без unsafe-inline');
  assert.match(csp, /frame-ancestors 'none'/);
});

test('захисні заголовки на місці', () => {
  const h = securityHeaders();
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.equal(h['X-Frame-Options'], 'DENY');
  assert.ok(h['Referrer-Policy']);
});
