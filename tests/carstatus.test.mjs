import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cs from '../functions/carstatus.js';
import { carStatePush, carReturnPush } from '../functions/messages.js';

test('статус машини: історія лише при зміні; сповіщення — коли зламали чи віддали', () => {
  const a = { st: { s: 'broken', at: 7, by: 'u1', byName: 'А', note: 'гальма', auto: false } };
  assert.deepEqual(cs.logEntry(null, a), { s: 'broken', at: 7, by: 'u1', byName: 'А', note: 'гальма', until: null, auto: false });
  assert.equal(cs.logEntry(a, { ...a, plate: 'X' }), null);
  assert.equal(cs.logEntry({}, {}), null);
  assert.deepEqual(cs.alertUids({ st: { s: 'active' } }, a, ['boss'], ['lead', 'u1']), ['boss', 'lead']);
  assert.deepEqual(cs.alertUids(a, a, ['boss'], []), []);
  assert.deepEqual(cs.alertUids(null, { st: { s: 'idle', by: 'x' } }, ['boss'], []), []);
  assert.equal(cs.brokenBy('u1', 'А', '  гальма ', 3).note, 'гальма');
  const D = cs.dueBack([{ st: { s: 'gone', until: '2026-12-11' } }, { st: { s: 'gone', until: '2026-12-12' } }, { st: { s: 'idle', until: '2026-12-11' } }], '2026-12-11');
  assert.equal(D.length, 1);
});

test('сповіщення про машину: заголовок з номером, тіло — примітка й хто', () => {
  const m = carStatePush({ id: 'c1', plate: 'DSW3276E', st: { s: 'broken', note: 'Гальма', byName: 'Денис' } }, ['boss']);
  assert.deepEqual(m.uids, ['boss']);
  assert.match(m.title, /DSW3276E/);
  assert.equal(m.body, 'Гальма · Денис');
  assert.equal(m.type, 'car');
  assert.match(m.text('pl').title, /DSW3276E/);
  const r = carReturnPush({ id: 'c2', plate: 'DSW4327F', st: { s: 'gone', note: 'Млешна' } }, ['boss']);
  assert.match(r.title, /DSW4327F/);
});
