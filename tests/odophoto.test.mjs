import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  monthKey,
  isLastDayOfMonth,
  shiftMonth,
  photoFilename,
  dataUrlToBytes,
  buildOdoZip,
  missingCarsForMonth,
} from '../site/src/odophoto-calc.js';

const local = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();

test('monthKey і shiftMonth працюють на межах року', () => {
  assert.equal(monthKey(local(2026, 12, 9)), '2026-12');
  assert.equal(monthKey(local(2026, 1, 5)), '2026-01');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-06', -2), '2026-04');
});

test('isLastDayOfMonth визначає 28/29/30/31 правильно', () => {
  assert.equal(isLastDayOfMonth(local(2026, 1, 31)), true);
  assert.equal(isLastDayOfMonth(local(2026, 1, 30)), false);
  assert.equal(isLastDayOfMonth(local(2026, 2, 28)), true); // невисокосний
  assert.equal(isLastDayOfMonth(local(2024, 2, 28)), false); // високосний
  assert.equal(isLastDayOfMonth(local(2024, 2, 29)), true);
  assert.equal(isLastDayOfMonth(local(2026, 4, 30)), true);
  assert.equal(isLastDayOfMonth(local(2026, 4, 29)), false);
});

test('photoFilename формує охайне імʼя з пробігом і без нього', () => {
  assert.equal(photoFilename({ month: '2026-12', plate: 'WW 4829K', km: 184520 }), '2026-12_WW4829K_184520km.jpg');
  assert.equal(photoFilename({ month: '2026-12', plate: 'WW4829K', km: null }), '2026-12_WW4829K.jpg');
});

test('missingCarsForMonth знаходить машини без зданого фото', () => {
  const cars = [{ id: 'c1', plate: 'A' }, { id: 'c2', plate: 'B' }, { id: 'c3', plate: 'C' }];
  const miss = missingCarsForMonth(cars, [{ car: 'c2' }]);
  assert.deepEqual(miss.map((c) => c.id), ['c1', 'c3']);
});

test('dataUrlToBytes і buildOdoZip пакують JPEG у валідний ZIP', () => {
  const raw = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const b64 = `data:image/jpeg;base64,${Buffer.from(raw).toString('base64')}`;
  assert.deepEqual(dataUrlToBytes(b64), raw);
  const zip = buildOdoZip([
    { month: '2026-12', plate: 'WW 4829K', km: 184520, photo: b64 },
    { month: '2026-12', plate: 'WW 4829K', km: null, photo: b64 },
  ]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  const text = Buffer.from(zip).toString('latin1');
  assert.ok(text.includes('2026-12_WW4829K_184520km.jpg'));
  assert.ok(text.includes('2026-12_WW4829K.jpg'));
});
