import { test } from 'node:test';
import assert from 'node:assert/strict';
import { norm, score, searchAll, flat } from '../site/src/search-calc.js';

const data = {
  sections: [{ id: 'cars', title: 'Машини' }, { id: 'calendar', title: 'Календар' }, { id: 'manager', title: 'Персонал' }],
  users: [
    { id: 'u1', name: 'Олена Ткач', email: 'olena@test.ua', role: 'driver' },
    { id: 'u2', name: 'Андрій Коваль', email: 'andrii@test.ua', role: 'driver', phone: '+48 600 100 200' },
    { id: 'u3', name: 'Іван Бойко', email: 'ivan@test.ua', role: 'deleted' },
    { id: 'u4', name: 'Богдан Мельник', email: 'bohdan@test.ua', role: 'lead' },
  ],
  cars: [
    { id: 'c1', plate: 'WX12345', model: 'VW Crafter', driver: 'u2' },
    { id: 'c2', plate: 'KR 7Y204', model: 'Mercedes Sprinter', driver: 'u4' },
  ],
  projects: [{ id: 'p1', name: 'Млешна' }, { id: 'p2', name: 'Струмет' }],
};

test('norm: регістр, апостроф, наголоси', () => {
  assert.equal(norm('  Олена '), 'олена');
  assert.equal(norm('Мар’яна'), norm("Мар'яна"));
  assert.equal(norm('Óla'), 'ola');
});

test('score: початок поля важить більше за слово всередині й за входження', () => {
  assert.equal(score('оле', 'Олена Ткач'), 3);
  assert.equal(score('ткач', 'Олена Ткач'), 2);
  assert.equal(score('кач', 'Олена Ткач'), 1);
  assert.equal(score('xyz', 'Олена Ткач'), 0);
  assert.equal(score('', 'Олена'), 0);
});

test('людей шукає за ім’ям, email і телефоном; видалених не показує', () => {
  assert.deepEqual(searchAll('олен', data).people.map((x) => x.id), ['u1']);
  assert.deepEqual(searchAll('andrii@', data).people.map((x) => x.id), ['u2']);
  assert.deepEqual(searchAll('600 100', data).people.map((x) => x.id), ['u2']);
  assert.deepEqual(searchAll('іван', data).people, []);
});

test('машини: за номером без пробілів, за моделлю і за водієм', () => {
  assert.deepEqual(searchAll('wx 123', data).cars.map((x) => x.id), ['c1']);
  assert.deepEqual(searchAll('kr7y', data).cars.map((x) => x.id), ['c2']);
  assert.deepEqual(searchAll('sprinter', data).cars.map((x) => x.id), ['c2']);
  assert.deepEqual(searchAll('коваль', data).cars.map((x) => x.id), ['c1']);
});

test('розділи й проєкти; порядок — спершу кращі збіги', () => {
  const g = searchAll('ма', data);
  assert.deepEqual(g.sections.map((x) => x.id), ['cars']);
  assert.deepEqual(searchAll('струм', data).projects.map((x) => x.id), ['p2']);
  assert.deepEqual(flat(searchAll('ко', data)).map((x) => x.type), ['person', 'car']);
});

test('не більше limit у групі', () => {
  const many = { users: Array.from({ length: 9 }, (_, i) => ({ id: 'x' + i, name: 'Водій ' + i, role: 'driver' })) };
  assert.equal(searchAll('водій', many).people.length, 5);
  assert.equal(searchAll('водій', many, 3).people.length, 3);
});
