import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastKm, carKm, driverCar } from '../site/src/car-calc.js';

test('останній кілометраж водія', () => {
  const e = [{ type: 'odo', uid: 'a', at: 1, km: 100 }, { type: 'odo', uid: 'a', at: 5, km: 180 }, { type: 'odo', uid: 'b', at: 9, km: 999 }, { type: 'fuel', uid: 'a', at: 9, km: 200 }];
  assert.deepEqual(lastKm(e, 'a'), { km: 180, at: 5 });
  assert.equal(lastKm(e, 'z'), null);
});

test('кілометраж машини: останній показник на ній від будь-якого водія', () => {
  const e = [
    { type: 'odo', uid: 'a', at: 1, km: 100 },                // старий, без машини
    { type: 'odo', uid: 'a', at: 2, km: 150, car: 'A' },
    { type: 'odo', uid: 'b', at: 3, km: 210, car: 'A' },
    { type: 'odo', uid: 'a', at: 4, km: 5000, car: 'B' },
  ];
  assert.deepEqual(carKm(e, { id: 'A', driver: 'a' }), { km: 210, at: 3, uid: 'b' });
  assert.equal(carKm(e, { id: 'B' }).km, 5000);
  assert.deepEqual(carKm(e, { id: 'C', driver: 'a' }), { km: 100, at: 1 }); // ще не вписували — старий запис водія
  assert.equal(carKm(e, { id: 'C' }), null);
});

test('машина водія: сьогоднішня, остання або закріплена', () => {
  const cars = [{ id: 'A', driver: 'a' }, { id: 'B' }];
  const now = +new Date(2026, 10, 26, 12);
  const today = +new Date(2026, 10, 26), yday = +new Date(2026, 10, 25);
  assert.deepEqual(driverCar(cars, [], 'a', now), { car: cars[0], how: 'assigned' });
  assert.equal(driverCar(cars, [], 'b', now), null);
  assert.equal(driverCar([...cars, { id: 'own_b', personal: true }], [], 'b', now).car.id, 'own_b'); // своя машина працівника
  assert.equal(driverCar(cars, [{ type: 'odo', uid: 'a', at: yday, km: 1, car: 'B' }], 'a', now).how, 'last');
  const t = driverCar(cars, [{ type: 'odo', uid: 'a', at: yday, km: 1, car: 'A' }, { type: 'odo', uid: 'a', at: today, km: 2, car: 'B' }], 'a', now);
  assert.equal(t.car.id, 'B'); assert.equal(t.how, 'today');
});

test('статус машини: без статусу — чекає водія; зламану й віддану водієві не пропонуємо; підрахунок', async () => {
  const { carState, carUsable, carStateCounts, stateDays } = await import('../site/src/car-calc.js');
  assert.equal(carState({}), 'idle');
  assert.equal(carState({ st: { s: 'broken' } }), 'broken');
  assert.equal(carState({ st: { s: 'хз' } }), 'idle');
  assert.ok(carUsable({ st: { s: 'active' } }) && carUsable({}) && carUsable({ st: { s: 'idle' } }));
  assert.ok(!carUsable({ st: { s: 'broken' } }) && !carUsable({ st: { s: 'gone' } }) && !carUsable(null));
  assert.ok(carUsable({ personal: true, st: { s: 'broken' } }));
  assert.deepEqual(carStateCounts([{}, { st: { s: 'active' } }, { st: { s: 'gone' } }, { st: { s: 'idle' } }]), { active: 1, idle: 2, broken: 0, gone: 1 });
  const D = 86400000;
  assert.equal(stateDays({ st: { at: 1000 } }, 1000 + 2 * D + 5), 3);
  assert.equal(stateDays({}, 5), 0);
});
