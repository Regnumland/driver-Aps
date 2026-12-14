// Тести правил Firestore. Потрібен емулятор: npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where } from 'firebase/firestore';

let env;
const shift = (uid, extra = {}) => ({
  uid, driverName: 'Тест', start: 1000, end: 2000, breaks: [], note: '', updatedAt: 3000, ...extra,
});
const profile = (name, role) => ({ name, email: name + '@x', role, createdAt: 1 });
// «Свіжа» зміна (сьогодні): водій пише лише такі
const H = 3600e3;
const fresh = (uid, extra = {}) => { const now = Date.now(); return shift(uid, { start: now - 3 * H, end: now - H, updatedAt: now, ...extra }); };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-driver-aps',
    firestore: { rules: readFileSync(new URL('../site/firestore.rules', import.meta.url), 'utf8') },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), profile('Аліса', 'driver'));
    await setDoc(doc(db, 'users/bob'), profile('Боб', 'driver'));
    await setDoc(doc(db, 'users/boss'), profile('Шеф', 'manager'));
    await setDoc(doc(db, 'users/boss2'), profile('Шеф2', 'manager'));
    await setDoc(doc(db, 'users/newbie'), profile('Новий', 'pending'));
    await setDoc(doc(db, 'users/gone'), profile('Звільнений', 'disabled'));
    await setDoc(doc(db, 'shifts/s-alice'), shift('alice'));
    await setDoc(doc(db, 'shifts/s-bob'), shift('bob'));
    await setDoc(doc(db, 'shifts/s-gone'), shift('gone'));
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();

test('гість не бачить нічого', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'shifts/s-alice')));
  await assertFails(getDoc(doc(db, 'users/alice')));
});

test('водій бачить і змінює лише свої зміни', async () => {
  const db = as('alice');
  await assertSucceeds(getDoc(doc(db, 'shifts/s-alice')));
  await assertSucceeds(getDocs(query(collection(db, 'shifts'), where('uid', '==', 'alice'))));
  await assertFails(getDoc(doc(db, 'shifts/s-bob')));
  await assertFails(getDocs(collection(db, 'shifts')));
  await assertSucceeds(setDoc(doc(db, 'shifts/new'), fresh('alice', { end: null })));
  await assertSucceeds(updateDoc(doc(db, 'shifts/new'), { note: 'Київ – Львів', updatedAt: Date.now() }));
  await assertSucceeds(deleteDoc(doc(db, 'shifts/new')));
  // стара зміна (тиждень тому і раніше) — лише керівник
  await assertFails(updateDoc(doc(db, 'shifts/s-alice'), { note: 'Київ – Львів', updatedAt: 4000 }));
  await assertFails(deleteDoc(doc(db, 'shifts/s-alice')));
  await assertFails(updateDoc(doc(db, 'shifts/s-bob'), { note: 'хак' }));
  await assertFails(deleteDoc(doc(db, 'shifts/s-bob')));
});

test('водій не може записати зміну від імені іншого або «передати» свою', async () => {
  const db = as('alice');
  await assertFails(setDoc(doc(db, 'shifts/fake'), shift('bob')));
  await assertFails(updateDoc(doc(db, 'shifts/s-alice'), { uid: 'bob' }));
  await assertFails(setDoc(doc(db, 'shifts/s-bob'), shift('alice')));
});

test('некоректні дані відхиляються', async () => {
  const db = as('alice');
  await assertFails(setDoc(doc(db, 'shifts/bad1'), shift('alice', { end: 500 })));
  await assertFails(setDoc(doc(db, 'shifts/bad2'), shift('alice', { start: '10:00' })));
  await assertFails(setDoc(doc(db, 'shifts/bad3'), shift('alice', { note: 'x'.repeat(201) })));
  await assertFails(setDoc(doc(db, 'shifts/bad4'), shift('alice', { salary: 1000 })));
});

test('новий користувач без підтвердження: профіль лише pending і нічого не записує', async () => {
  const db = as('stranger');
  await assertFails(setDoc(doc(db, 'users/stranger'), profile('Чужий', 'driver')));
  await assertFails(setDoc(doc(db, 'users/stranger'), profile('Чужий', 'manager')));
  await assertFails(setDoc(doc(db, 'users/other'), profile('Інший', 'pending')));
  await assertFails(setDoc(doc(db, 'users/stranger'), { ...profile('Чужий', 'pending'), lang: 'hi' }));
  await assertSucceeds(setDoc(doc(db, 'users/stranger'), { ...profile('Чужий', 'pending'), lang: 'en' }));
  await assertFails(setDoc(doc(db, 'shifts/st'), shift('stranger')));
  const nb = as('newbie');
  await assertFails(setDoc(doc(nb, 'shifts/nb'), shift('newbie')));
  await assertFails(updateDoc(doc(nb, 'users/newbie'), { role: 'driver' }));
});

test('водій із закритим доступом нічого не записує', async () => {
  const db = as('gone');
  await assertFails(setDoc(doc(db, 'shifts/g2'), shift('gone')));
  await assertFails(updateDoc(doc(db, 'shifts/s-gone'), { note: 'x', updatedAt: 5 }));
  await assertFails(updateDoc(doc(db, 'users/gone'), { role: 'driver' }));
});

test('водій не може сам стати керівником, але може змінити ім\'я', async () => {
  const db = as('alice');
  await assertFails(updateDoc(doc(db, 'users/alice'), { role: 'manager' }));
  await assertSucceeds(updateDoc(doc(db, 'users/alice'), { name: 'Аліса К.' }));
  await assertFails(getDoc(doc(db, 'users/bob')));
  await assertFails(getDocs(collection(db, 'users')));
  await assertFails(setDoc(doc(db, 'users/friend'), profile('Друг', 'driver')));
});

test('керівник бачить усіх і всі зміни; чужу зміну виправляє лише з позначкою', async () => {
  const db = as('boss');
  await assertSucceeds(getDocs(collection(db, 'users')));
  await assertSucceeds(getDocs(query(collection(db, 'shifts'), where('start', '>=', 0), where('start', '<', 5000))));
  await assertSucceeds(getDoc(doc(db, 'shifts/s-bob')));
  await assertFails(updateDoc(doc(db, 'shifts/s-bob'), { note: 'правка' })); // без позначки — ні
  const mark = { editedBy: 'boss', editedByName: 'Шеф', editedAt: 5000 };
  await assertSucceeds(updateDoc(doc(db, 'shifts/s-bob'), { end: 2500, ...mark }));
  await assertFails(updateDoc(doc(db, 'shifts/s-bob'), { ...mark, editedBy: 'alice' })); // від чужого імені
  await assertFails(updateDoc(doc(db, 'shifts/s-bob'), { ...mark, uid: 'alice' })); // передати іншому
  // Додати зміну за водія (забув «Почати»)
  await assertSucceeds(setDoc(doc(db, 'shifts/added'), shift('alice', mark)));
  await assertFails(setDoc(doc(db, 'shifts/added2'), shift('alice'))); // без позначки
  await assertFails(setDoc(doc(db, 'shifts/added3'), shift('nobody', mark))); // немає такого користувача
  await assertSucceeds(deleteDoc(doc(db, 'shifts/s-bob')));
});

test('водій не ставить і не прибирає позначку «виправив керівник»', async () => {
  const a = as('alice');
  const mark = { editedBy: 'boss', editedByName: 'Шеф', editedAt: 5000 };
  await assertFails(setDoc(doc(a, 'shifts/fake'), fresh('alice', mark)));
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'shifts/f-alice'), fresh('alice')));
  await assertFails(updateDoc(doc(a, 'shifts/f-alice'), mark));
  await assertSucceeds(updateDoc(doc(as('boss'), 'shifts/f-alice'), { end: Date.now() - 1000, ...mark }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/f-alice'), { note: 'ок', updatedAt: Date.now() })); // позначка лишається
  await assertFails(updateDoc(doc(a, 'shifts/f-alice'), { editedBy: null, editedAt: null }));
  await assertFails(updateDoc(doc(as('bob'), 'shifts/f-alice'), { end: Date.now() - 2000, ...mark }));
});

test('керівник додає водіїв, підтверджує й закриває доступ', async () => {
  const db = as('boss');
  await assertSucceeds(setDoc(doc(db, 'users/carol'), profile('Кароль', 'driver')));
  await assertFails(setDoc(doc(db, 'users/dave'), profile('Дейв', 'manager')));
  await assertSucceeds(updateDoc(doc(db, 'users/newbie'), { role: 'driver' }));
  await assertSucceeds(updateDoc(doc(db, 'users/bob'), { role: 'disabled' }));
  await assertSucceeds(updateDoc(doc(db, 'users/gone'), { role: 'driver' }));
  await assertSucceeds(updateDoc(doc(db, 'users/alice'), { name: 'Аліса Коваль' }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { role: 'manager' }));
  await assertFails(updateDoc(doc(db, 'users/alice'), { email: 'hack@x' }));
  await assertFails(updateDoc(doc(db, 'users/boss2'), { role: 'disabled' }));
  await assertFails(updateDoc(doc(db, 'users/boss'), { role: 'driver' }));
});

const odoDoc = (uid, extra = {}) => ({ uid, type: 'odo', at: 1000, km: 184520, liters: null, amount: null, note: '', updatedAt: 2, ...extra });
const fuelDoc = (uid, extra = {}) => ({ uid, type: 'fuel', at: 1000, km: null, liters: 45.5, amount: 280, note: 'Orlen', updatedAt: 2, ...extra });

test('кілометраж: свої записи — так, чужі — ні; керівник лише читає', async () => {
  const a = as('alice');
  await assertSucceeds(setDoc(doc(a, 'mileage/a1'), odoDoc('alice')));
  await assertSucceeds(setDoc(doc(a, 'mileage/a2'), fuelDoc('alice')));
  await assertSucceeds(getDocs(query(collection(a, 'mileage'), where('uid', '==', 'alice'))));
  await assertSucceeds(updateDoc(doc(a, 'mileage/a1'), { km: 184600, updatedAt: 3 }));
  await assertFails(setDoc(doc(a, 'mileage/b1'), odoDoc('bob')));
  await assertFails(getDocs(collection(a, 'mileage')));
  const b = as('bob');
  await assertFails(getDoc(doc(b, 'mileage/a1')));
  await assertFails(deleteDoc(doc(b, 'mileage/a1')));
  const m = as('boss');
  await assertSucceeds(getDocs(collection(m, 'mileage')));
  await assertFails(updateDoc(doc(m, 'mileage/a1'), { km: 1 }));
  await assertSucceeds(deleteDoc(doc(a, 'mileage/a2')));
});

test('кілометраж: некоректні дані і непідтверджені користувачі', async () => {
  const a = as('alice');
  await assertFails(setDoc(doc(a, 'mileage/x1'), odoDoc('alice', { km: null })));
  await assertFails(setDoc(doc(a, 'mileage/x2'), odoDoc('alice', { km: -5 })));
  // заправка лише з датою — дозволено
  await assertSucceeds(setDoc(doc(a, 'mileage/x3'), fuelDoc('alice', { liters: null, amount: null, note: '' })));
  await assertFails(setDoc(doc(a, 'mileage/x6'), fuelDoc('alice', { liters: 0 })));
  await assertFails(setDoc(doc(a, 'mileage/x4'), fuelDoc('alice', { type: 'wash' })));
  await assertFails(setDoc(doc(a, 'mileage/x5'), odoDoc('alice', { extra: 1 })));
  await assertFails(setDoc(doc(as('newbie'), 'mileage/n1'), odoDoc('newbie')));
  await assertFails(setDoc(doc(as('gone'), 'mileage/g1'), odoDoc('gone')));
});

// ---------- Проєкти й календар ----------
const project = (members, extra = {}) => ({
  name: 'Струмет', members, names: Object.fromEntries(members.map((m) => [m, m])), color: 0, createdAt: 1, updatedAt: 1, ...extra,
});
const event = (project, by, extra = {}) => ({
  project, date: '2026-12-03', time: '08:00', title: 'Медкомісія', people: 5, note: '', by, byName: by, createdAt: 1, updatedAt: 1, ...extra,
});
async function seedProjects() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'projects/strumet'), project(['alice', 'bob']));
    await setDoc(doc(db, 'projects/mlesna'), project(['gone'], { name: 'Млешна' }));
    await setDoc(doc(db, 'events/e1'), event('strumet', 'alice'));
    await setDoc(doc(db, 'events/e2'), event('mlesna', 'boss'));
  });
}

test('проєкти: водій бачить лише свої, створює лише керівник', async () => {
  await seedProjects();
  const a = as('alice');
  await assertSucceeds(getDoc(doc(a, 'projects/strumet')));
  await assertFails(getDoc(doc(a, 'projects/mlesna')));
  await assertSucceeds(getDocs(query(collection(a, 'projects'), where('members', 'array-contains', 'alice'))));
  await assertFails(getDocs(collection(a, 'projects')));
  await assertFails(setDoc(doc(a, 'projects/mine'), project(['alice'])));
  await assertFails(updateDoc(doc(a, 'projects/strumet'), { members: ['alice'] }));
  const m = as('boss');
  await assertSucceeds(getDocs(collection(m, 'projects')));
  await assertSucceeds(setDoc(doc(m, 'projects/new'), project(['bob'], { name: 'Новий' })));
  await assertSucceeds(updateDoc(doc(m, 'projects/strumet'), { members: ['alice'], names: { alice: 'Аліса' }, updatedAt: 2 }));
  await assertFails(setDoc(doc(m, 'projects/bad'), project(['bob'], { name: '' })));
  await assertFails(setDoc(doc(m, 'projects/bad'), project(['bob'], { extra: 1 })));
  await assertSucceeds(deleteDoc(doc(m, 'projects/new')));
  // pending і заблокований не бачать навіть «свій» проєкт
  await assertFails(getDoc(doc(as('gone'), 'projects/mlesna')));
});

test('календар: події бачать і змінюють лише учасники проєкту', async () => {
  await seedProjects();
  const b = as('bob');
  await assertSucceeds(getDoc(doc(b, 'events/e1')));
  await assertSucceeds(getDocs(query(collection(b, 'events'), where('project', '==', 'strumet'))));
  await assertFails(getDocs(query(collection(b, 'events'), where('project', '==', 'mlesna'))));
  await assertFails(getDoc(doc(b, 'events/e2')));
  await assertFails(getDocs(collection(b, 'events')));
  // чужу подію водій не змінює й не видаляє (e1 створила alice)
  await assertFails(updateDoc(doc(b, 'events/e1'), { people: 7, updatedAt: 2 }));
  await assertFails(updateDoc(doc(b, 'events/e1'), { people: 6, editedBy: 'bob', editedByName: 'Боб', updatedAt: 3 }));
  await assertFails(deleteDoc(doc(b, 'events/e1')));
  // автор — свою може
  const a = as('alice');
  await assertSucceeds(updateDoc(doc(a, 'events/e1'), { people: 6, editedBy: 'alice', editedByName: 'Аліса', updatedAt: 3 }));
  await assertFails(updateDoc(doc(b, 'events/e1'), { note: 'x', editedBy: 'alice', editedByName: 'Аліса' }));
  await assertFails(updateDoc(doc(b, 'events/e1'), { project: 'mlesna' }));
  await assertFails(updateDoc(doc(b, 'events/e1'), { by: 'bob' }));
  await assertSucceeds(setDoc(doc(b, 'events/e3'), event('strumet', 'bob')));
  await assertFails(setDoc(doc(b, 'events/e4'), event('strumet', 'alice')));   // від чужого імені
  await assertFails(setDoc(doc(b, 'events/e5'), event('mlesna', 'bob')));     // не свій проєкт
  await assertFails(setDoc(doc(b, 'events/e6'), event('strumet', 'bob', { date: '3.12.2026' })));
  await assertFails(setDoc(doc(b, 'events/e7'), event('strumet', 'bob', { title: '' })));
  await assertSucceeds(setDoc(doc(b, 'events/e8'), event('strumet', 'bob', { time: '', people: null })));
  await assertSucceeds(updateDoc(doc(b, 'events/e8'), { title: 'Своя', updatedAt: 5 }));
  await assertSucceeds(deleteDoc(doc(b, 'events/e8')), 'свою — так');
  await assertSucceeds(deleteDoc(doc(a, 'events/e1')));
  // заблокований учасник — нічого
  const g = as('gone');
  await assertFails(getDoc(doc(g, 'events/e2')));
  await assertFails(setDoc(doc(g, 'events/e9'), event('mlesna', 'gone')));
  // керівник: усе
  const m = as('boss');
  await assertSucceeds(getDocs(collection(m, 'events')));
  await assertSucceeds(setDoc(doc(m, 'events/e10'), event('mlesna', 'boss')));
  await assertSucceeds(deleteDoc(doc(m, 'events/e2')));
});

// ---------- Кадри ----------
test('кадри: лише календар і проєкти, де вона є; без змін, кілометражу й профілів', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/strumet'), project(['alice', 'bob'], { hr: ['olha'] }));
    await setDoc(doc(db, 'projects/mlesna'), project(['gone'], { name: 'Млешна' }));
    await setDoc(doc(db, 'events/e1'), event('strumet', 'alice'));
    await setDoc(doc(db, 'events/e2'), event('mlesna', 'boss'));
    await setDoc(doc(db, 'mileage/m1'), { uid: 'alice', type: 'odo', at: 1, km: 100, liters: null, amount: null, note: '', updatedAt: 1 });
  });
  const h = as('olha');
  await assertSucceeds(getDoc(doc(h, 'projects/strumet')));
  await assertSucceeds(getDocs(query(collection(h, 'projects'), where('hr', 'array-contains', 'olha'))));
  await assertFails(getDoc(doc(h, 'projects/mlesna')));
  await assertSucceeds(getDocs(query(collection(h, 'events'), where('project', '==', 'strumet'))));
  await assertFails(getDocs(query(collection(h, 'events'), where('project', '==', 'mlesna'))));
  await assertSucceeds(setDoc(doc(h, 'events/med'), event('strumet', 'olha', { title: 'Медкомісія', people: 3 })));
  await assertSucceeds(updateDoc(doc(h, 'events/e1'), { note: 'Взяти паспорт', editedBy: 'olha', editedByName: 'Ольга', updatedAt: 5 }));
  // нічого зайвого
  await assertFails(getDoc(doc(h, 'users/alice')));
  await assertFails(getDocs(collection(h, 'users')));
  await assertFails(getDoc(doc(h, 'shifts/s-alice')));
  await assertFails(getDoc(doc(h, 'mileage/m1')));
  await assertFails(getDocs(query(collection(h, 'mileage'), where('uid', '==', 'alice'))));
  await assertFails(setDoc(doc(h, 'shifts/x'), shift('olha')));
  await assertFails(updateDoc(doc(h, 'projects/strumet'), { members: ['alice'] }));
  await assertFails(updateDoc(doc(h, 'users/olha'), { role: 'manager' }));
  // водій бачить проєкт, де є кадровик
  await assertSucceeds(getDoc(doc(as('alice'), 'projects/strumet')));
});

test('кадри: створює й вимикає лише керівник; з водія кадровика не зробити', async () => {
  const m = as('boss');
  await assertSucceeds(setDoc(doc(m, 'users/hr1'), { ...profile('Ольга', 'hr'), kind: 'hr' }));
  await assertFails(setDoc(doc(m, 'users/hr2'), profile('Без kind', 'hr')));
  await assertFails(setDoc(doc(m, 'users/hr3'), { ...profile('Водій з kind', 'driver'), kind: 'hr' }));
  await assertSucceeds(updateDoc(doc(m, 'users/hr1'), { role: 'disabled' }));
  await assertFails(updateDoc(doc(m, 'users/hr1'), { role: 'driver' }));
  await assertSucceeds(updateDoc(doc(m, 'users/hr1'), { role: 'hr' }));
  await assertFails(updateDoc(doc(m, 'users/alice'), { role: 'hr' }));
  await assertFails(updateDoc(doc(m, 'users/hr1'), { kind: null }));
  // pending не може сам стати кадровиком
  await assertFails(updateDoc(doc(as('newbie'), 'users/newbie'), { role: 'hr' }));
  await assertFails(setDoc(doc(as('x'), 'users/x'), { ...profile('X', 'hr'), kind: 'hr' }));
});

// ---------- Завдання ----------
test('завдання: бере лише вільне, кроки — лише той, хто взяв', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'users/carl'), profile('Карл', 'driver'));
    await setDoc(doc(db, 'projects/strumet'), project(['alice', 'bob'], { hr: ['olha'] }));
    await setDoc(doc(db, 'events/t1'), event('strumet', 'olha', { need: true, status: 'open', driver: null, editedBy: 'olha', editedByName: 'Ольга' }));
  });
  const a = as('alice'), b = as('bob'), h = as('olha');
  const take = (uid, name) => ({ status: 'taken', driver: uid, driverName: name, takenAt: 10, updatedAt: 10 });
  // кадрова не може «взяти»
  await assertFails(updateDoc(doc(h, 'events/t1'), take('olha', 'Ольга')));
  // не можна взяти за іншого
  await assertFails(updateDoc(doc(a, 'events/t1'), take('bob', 'Боб')));
  // не можна створити вже взяте
  await assertFails(setDoc(doc(a, 'events/t2'), event('strumet', 'alice', { need: true, status: 'taken', driver: 'alice' })));
  await assertSucceeds(updateDoc(doc(a, 'events/t1'), take('alice', 'Аліса')));
  // Боб уже не може перехопити
  await assertFails(updateDoc(doc(b, 'events/t1'), take('bob', 'Боб')));
  await assertFails(updateDoc(doc(b, 'events/t1'), { status: 'done', doneAt: 20 }));
  // Аліса: в дорозі → виконано
  await assertSucceeds(updateDoc(doc(a, 'events/t1'), { status: 'onway', startedAt: 15, updatedAt: 15 }));
  await assertSucceeds(updateDoc(doc(a, 'events/t1'), { status: 'done', doneAt: 20, updatedAt: 20 }));
  // кадрова може змінити текст (не чіпаючи статус), водій — нотатку, не стираючи «змінила Ольга»
  await assertSucceeds(updateDoc(doc(h, 'events/t1'), { note: 'Кабінет 12', editedBy: 'olha', editedByName: 'Ольга', updatedAt: 21 }));
  await assertFails(updateDoc(doc(b, 'events/t1'), { people: 4, updatedAt: 22 }), 'чуже завдання водій не змінює');
  await assertFails(updateDoc(doc(h, 'events/t1'), { status: 'open', driver: null }));
  // відмовитись може лише свій водій
  await setDoc(doc(as('boss'), 'events/t3'), event('strumet', 'boss', { need: true }));
  await assertSucceeds(updateDoc(doc(b, 'events/t3'), take('bob', 'Боб')));
  await assertFails(updateDoc(doc(a, 'events/t3'), { status: 'open', driver: null, driverName: '' }));
  await assertSucceeds(updateDoc(doc(b, 'events/t3'), { status: 'open', driver: null, driverName: '', takenAt: null }));
  // керівник перепризначає
  await assertSucceeds(updateDoc(doc(as('boss'), 'events/t3'), take('alice', 'Аліса')));
  // водій не з проєкту — нічого
  await assertFails(updateDoc(doc(as('carl'), 'events/t1'), take('carl', 'Карл')));
});

test('старі події (без полів завдання): автор редагує, інший водій бере', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'projects/strumet'), project(['alice', 'bob']));
    await setDoc(doc(ctx.firestore(), 'events/old'), event('strumet', 'bob'));
  });
  const a = as('alice');
  await assertFails(setDoc(doc(a, 'events/old'), { ...event('strumet', 'bob'), note: 'чуже', editedBy: 'alice', editedByName: 'Аліса', editedAt: 4, updatedAt: 4 }));
  await assertSucceeds(setDoc(doc(as('bob'), 'events/old'), { ...event('strumet', 'bob'), need: true, note: 'нове', editedBy: 'bob', editedByName: 'Боб', editedAt: 5, updatedAt: 5 }));
  await assertSucceeds(updateDoc(doc(a, 'events/old'), { status: 'taken', driver: 'alice', driverName: 'Аліса', takenAt: 6, updatedAt: 6 }));
});

test('оголошення: пише керівник, кадри — лише своєму проєкту; отримувач лише «Прочитав»', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/p1'), { name: 'Струмет', members: ['alice'], hr: ['olha'], names: {}, color: 0, createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'projects/p2'), { name: 'Млешна', members: ['bob'], hr: [], names: {}, color: 1, createdAt: 1, updatedAt: 1 });
  });
  const n = (by, extra = {}) => ({
    text: 'Не забувайте вписувати кілометраж', by, byName: 'Шеф', to: 'all', target: null,
    recipients: ['alice', 'bob'], names: { alice: 'Аліса', bob: 'Боб' }, important: false, until: null,
    createdAt: 1, read: {}, ...extra,
  });
  const m = as('boss');
  await assertSucceeds(setDoc(doc(m, 'notices/n1'), n('boss')));
  await assertFails(setDoc(doc(m, 'notices/bad1'), n('alice'))); // від чужого імені
  await assertFails(setDoc(doc(m, 'notices/bad2'), n('boss', { text: '' })));
  await assertFails(setDoc(doc(m, 'notices/bad3'), n('boss', { read: { alice: 1 } })));
  // Водій не пише оголошень
  await assertFails(setDoc(doc(as('alice'), 'notices/bad4'), n('alice')));
  // Кадри: лише свій проєкт і лише його люди
  const h = as('olha');
  await assertSucceeds(setDoc(doc(h, 'notices/n2'), n('olha', { to: 'project', target: 'p1', recipients: ['alice'] })));
  await assertFails(setDoc(doc(h, 'notices/bad5'), n('olha', { to: 'project', target: 'p1', recipients: ['alice', 'bob'] })));
  await assertFails(setDoc(doc(h, 'notices/bad6'), n('olha', { to: 'project', target: 'p2', recipients: ['bob'] })));
  await assertFails(setDoc(doc(h, 'notices/bad7'), n('olha')));
  // Читання: отримувач, автор, керівник
  const a = as('alice');
  await assertSucceeds(getDocs(query(collection(a, 'notices'), where('recipients', 'array-contains', 'alice'))));
  await assertSucceeds(getDocs(query(collection(h, 'notices'), where('by', '==', 'olha'))));
  await assertSucceeds(getDocs(collection(m, 'notices')));
  await assertFails(getDocs(collection(a, 'notices')));
  await assertFails(getDoc(doc(as('gone'), 'notices/n1')));
  // «Прочитав»: лише своя позначка
  await assertSucceeds(updateDoc(doc(a, 'notices/n1'), { 'read.alice': 5 }));
  await assertFails(updateDoc(doc(a, 'notices/n1'), { 'read.bob': 5 }));
  await assertFails(updateDoc(doc(a, 'notices/n1'), { text: 'хак' }));
  await assertFails(updateDoc(doc(as('olha'), 'notices/n1'), { 'read.olha': 5 })); // не отримувач
  // Видалити: автор або керівник
  await assertFails(deleteDoc(doc(a, 'notices/n1')));
  await assertSucceeds(deleteDoc(doc(h, 'notices/n2')));
  await assertSucceeds(deleteDoc(doc(m, 'notices/n1')));
});

test('подія: не більше 8 людей (9-те місце — водій); старі події з більшою кількістю лишаються', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'projects/p1'), { name: 'Струмет', members: ['alice'], hr: [], names: {}, color: 0, createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'events/old'), { project: 'p1', date: '2026-12-01', time: '', title: 'Стара', people: 12, note: '', by: 'alice', byName: 'Аліса', createdAt: 1, updatedAt: 1 });
  });
  const ev = (by, people) => ({ project: 'p1', date: '2026-12-02', time: '07:00', title: 'Поїздка', people, note: '', by, byName: 'X', createdAt: 1, updatedAt: 1, need: true, status: 'open', driver: null });
  for (const who of ['boss', 'alice']) {
    const db = as(who);
    await assertSucceeds(setDoc(doc(db, `events/ok-${who}`), ev(who, 8)));
    await assertFails(setDoc(doc(db, `events/big-${who}`), ev(who, 9)));
  }
  const a = as('alice');
  await assertSucceeds(updateDoc(doc(a, 'events/old'), { note: 'ок', updatedAt: 2 })); // кількість не міняли
  await assertFails(updateDoc(doc(a, 'events/old'), { people: 13, updatedAt: 3 }));
  await assertSucceeds(updateDoc(doc(a, 'events/old'), { people: 8, updatedAt: 4 }));
});

test('фото профілю: своє — так; керівник — будь-кому; чуже — ні; не фото — ні', async () => {
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(20000);
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { photo }));
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { photo: null }));
  await assertFails(updateDoc(doc(as('alice'), 'users/bob'), { photo }));
  await assertSucceeds(updateDoc(doc(as('boss'), 'users/bob'), { photo }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { photo: 'data:text/html;base64,AAAA' }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { photo: 'data:image/jpeg;base64,' + 'A'.repeat(40000) }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { photo, role: 'manager' }));
});

test('машини: веде керівник; водії бачать усі; кадри — ні', async () => {
  const car = (driver, extra = {}) => ({ plate: 'AA1234BB', model: 'VW Crafter', driver, driverName: 'Аліса', note: '', createdAt: 1, updatedAt: 1, ...extra });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
  });
  const m = as('boss');
  await assertSucceeds(setDoc(doc(m, 'cars/c1'), car('alice')));
  await assertSucceeds(setDoc(doc(m, 'cars/c2'), car('bob', { plate: 'BC5678AA' })));
  await assertFails(setDoc(doc(m, 'cars/bad'), car('alice', { insuranceUntil: '2026-12-06' }))); // страховку прибрано
  await assertFails(setDoc(doc(m, 'cars/bad2'), car('alice', { plate: '' })));
  await assertSucceeds(setDoc(doc(m, 'cars/c3'), car(null, { plate: 'KA0001AA', project: 'p1' })));
  await assertFails(setDoc(doc(m, 'cars/bad3'), car(null, { project: 5 })));
  await assertSucceeds(updateDoc(doc(m, 'cars/c3'), { access: ['alice'], updatedAt: 2 }));
  await assertFails(updateDoc(doc(m, 'cars/c3'), { access: 'alice' }));
  await assertFails(updateDoc(doc(as('alice'), 'cars/c3'), { access: ['alice', 'bob'] }));
  const a = as('alice');
  await assertSucceeds(getDoc(doc(a, 'cars/c1')));
  await assertSucceeds(getDocs(query(collection(a, 'cars'), where('driver', '==', 'alice'))));
  await assertSucceeds(getDoc(doc(a, 'cars/c2'))); // водій бачить усі — вибирає, на якій їде
  await assertSucceeds(getDocs(collection(a, 'cars')));
  await assertFails(updateDoc(doc(a, 'cars/c1'), { model: 'хак' }));
  await assertFails(setDoc(doc(a, 'cars/mine'), car('alice')));
  await assertFails(getDoc(doc(as('olha'), 'cars/c1')));
  await assertSucceeds(getDocs(collection(m, 'cars')));
  await assertSucceeds(deleteDoc(doc(m, 'cars/c2')));
});

test('кілометраж з машиною: car і plate', async () => {
  const a = as('alice');
  const e = { uid: 'alice', type: 'odo', at: 1, km: 1000, liters: null, amount: null, note: '', updatedAt: 1 };
  await assertSucceeds(setDoc(doc(a, 'mileage/m1'), { ...e, car: 'c1', plate: 'AA1234BB' }));
  await assertSucceeds(setDoc(doc(a, 'mileage/m2'), e));
  await assertFails(setDoc(doc(a, 'mileage/m3'), { ...e, car: 5 }));
  await assertFails(setDoc(doc(a, 'mileage/m4'), { ...e, plate: 'X'.repeat(20) }));
});

test('показники одометра машин видно всім водіям, решту записів — ні', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const e = { uid: 'bob', type: 'odo', at: 5, km: 1100, liters: null, amount: null, note: 'моє', updatedAt: 1 };
    await setDoc(doc(db, 'mileage/b1'), { ...e, car: 'c1', plate: 'AA1234BB' });
    await setDoc(doc(db, 'mileage/b2'), e);
    await setDoc(doc(db, 'mileage/b3'), { ...e, type: 'fuel', km: null, liters: 40, car: 'c1' });
  });
  const a = as('alice');
  await assertSucceeds(getDocs(query(collection(a, 'mileage'), where('type', '==', 'odo'), where('car', 'in', ['c1', 'c2']))));
  await assertSucceeds(getDoc(doc(a, 'mileage/b1')));
  await assertFails(getDoc(doc(a, 'mileage/b2')));
  await assertFails(getDoc(doc(a, 'mileage/b3')));
  await assertFails(getDocs(query(collection(a, 'mileage'), where('car', 'in', ['c1']))));
  await assertFails(getDoc(doc(as('newbie'), 'mileage/b1')));
});

test('працівник на своєму авто: створює керівник, свою машину вписує сам', async () => {
  const m = as('boss');
  await assertSucceeds(setDoc(doc(m, 'users/emp1'), { ...profile('Марко', 'driver'), kind: 'emp' }));
  await assertFails(setDoc(doc(m, 'users/emp2'), { ...profile('X', 'driver'), kind: 'boss' }));
  const e = as('emp1');
  await assertSucceeds(updateDoc(doc(e, 'users/emp1'), { myCar: { plate: 'WX12345', model: 'Dacia Jogger' } }));
  await assertFails(updateDoc(doc(e, 'users/emp1'), { myCar: { plate: '', model: '' } }));
  await assertFails(updateDoc(doc(e, 'users/emp1'), { myCar: { plate: 'A', model: 'B', extra: 1 } }));
  await assertFails(updateDoc(doc(e, 'users/emp1'), { kind: 'hr' }));
  await assertFails(updateDoc(doc(as('alice'), 'users/emp1'), { myCar: null }));
  // працює як водій: зміни й кілометраж
  await assertSucceeds(setDoc(doc(e, 'shifts/se'), fresh('emp1')));
  await assertSucceeds(setDoc(doc(e, 'mileage/me'), { uid: 'emp1', type: 'odo', at: 1, km: 5000, liters: null, amount: null, note: '', updatedAt: 1, car: 'own_emp1', plate: 'WX12345' }));
  // керівник закриває / відкриває доступ
  await assertSucceeds(updateDoc(doc(m, 'users/emp1'), { role: 'disabled' }));
  await assertSucceeds(updateDoc(doc(m, 'users/emp1'), { role: 'driver' }));
});

test('тип: керівник змінює водія на працівника і назад; кадри — ні', async () => {
  const { deleteField } = await import('firebase/firestore');
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
  });
  const m = as('boss');
  await assertSucceeds(updateDoc(doc(m, 'users/alice'), { kind: 'emp' }));
  await assertSucceeds(updateDoc(doc(m, 'users/alice'), { kind: deleteField() }));
  await assertFails(updateDoc(doc(m, 'users/alice'), { kind: 'hr' }));
  await assertFails(updateDoc(doc(m, 'users/olha'), { kind: 'emp' }));
  await assertFails(updateDoc(doc(m, 'users/olha'), { kind: deleteField() }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { kind: 'emp' }));
});

test('пуш: пристрої — лише свої', async () => {
  const a = as('alice');
  const t = { token: 'abc:123', ua: 'iPhone', at: 1 };
  await assertSucceeds(setDoc(doc(a, 'users/alice/push/d1'), t));
  await assertSucceeds(getDoc(doc(a, 'users/alice/push/d1')));
  await assertFails(setDoc(doc(a, 'users/bob/push/d1'), t));
  await assertFails(getDoc(doc(as('bob'), 'users/alice/push/d1')));
  await assertFails(getDoc(doc(as('boss'), 'users/alice/push/d1')));
  await assertFails(setDoc(doc(a, 'users/alice/push/d2'), { ...t, extra: 1 }));
  await assertSucceeds(setDoc(doc(a, 'users/alice/push/d1'), { ...t, test: 5 }));
  await assertFails(setDoc(doc(a, 'users/alice/push/d1'), { ...t, test: 'x' }));
  await assertSucceeds(deleteDoc(doc(a, 'users/alice/push/d1')));
});

test('налаштування сповіщень — лише свої, лише так/ні', async () => {
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { pushPrefs: { notice: false, task: true, remind: false, km: true, long: false } }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { pushPrefs: { notice: 'off' } }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { pushPrefs: { spam: true } }));
  await assertFails(updateDoc(doc(as('bob'), 'users/alice'), { pushPrefs: { notice: true } }));
});

test('мова профілю — лише своя і лише з дозволених', async () => {
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { lang: 'pl' }));
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { lang: 'uk' }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { lang: 'xx' }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { lang: 5 }));
  await assertFails(updateDoc(doc(as('bob'), 'users/alice'), { lang: 'pl' }));
});

test('щомісячне нагадування: лише repeat «month» і не завдання', async () => {
  await seedProjects();
  const db = as('boss');
  await assertSucceeds(setDoc(doc(db, 'events/m1'), event('strumet', 'boss', { repeat: 'month', need: false })));
  await assertSucceeds(setDoc(doc(as('bob'), 'events/m2'), event('strumet', 'bob', { repeat: 'month' })));
  await assertFails(setDoc(doc(db, 'events/m3'), event('strumet', 'boss', { repeat: 'week' })));
  await assertFails(setDoc(doc(db, 'events/m4'), event('strumet', 'boss', { repeat: 'month', need: true })));
  await assertFails(setDoc(doc(as('bob'), 'events/m5'), event('mlesna', 'bob', { repeat: 'month' })));
});

// ---------- Керівник проєкту (lead) ----------
// lena — керівник проєкту «strumet» (alice — водійка там), bob — у чужому проєкті «mlesna».
async function seedLead() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/lena'), { ...profile('Лена', 'lead'), kind: 'lead' });
    await setDoc(doc(db, 'users/alice'), { ...profile('Аліса', 'driver'), leads: ['lena'] });
    await setDoc(doc(db, 'projects/strumet'), project(['alice'], { leads: ['lena'] }));
    await setDoc(doc(db, 'projects/mlesna'), project(['bob'], { name: 'Млешна' }));
    await setDoc(doc(db, 'mileage/m-alice'), { uid: 'alice', type: 'odo', at: 1, km: 100, liters: null, amount: null, note: '', updatedAt: 1 });
    await setDoc(doc(db, 'mileage/m-bob'), { uid: 'bob', type: 'odo', at: 1, km: 100, liters: null, amount: null, note: '', updatedAt: 1 });
    await setDoc(doc(db, 'events/e1'), event('strumet', 'boss', { need: true }));
    await setDoc(doc(db, 'events/e2'), event('mlesna', 'boss'));
  });
}

test('керівник проєкту бачить людей, зміни й кілометраж лише свого проєкту', async () => {
  await seedLead();
  const l = as('lena');
  await assertSucceeds(getDoc(doc(l, 'users/alice')));
  await assertFails(getDoc(doc(l, 'users/bob')));
  await assertSucceeds(getDocs(query(collection(l, 'users'), where('leads', 'array-contains', 'lena'))));
  await assertFails(getDocs(collection(l, 'users')));
  await assertSucceeds(getDoc(doc(l, 'shifts/s-alice')));
  await assertFails(getDoc(doc(l, 'shifts/s-bob')));
  await assertSucceeds(getDocs(query(collection(l, 'shifts'), where('uid', '==', 'alice'))));
  await assertFails(getDocs(query(collection(l, 'shifts'), where('uid', '==', 'bob'))));
  await assertSucceeds(getDocs(query(collection(l, 'mileage'), where('uid', '==', 'alice'))));
  await assertFails(getDocs(query(collection(l, 'mileage'), where('uid', '==', 'bob'))));
  // свій час — як у водія
  await assertSucceeds(setDoc(doc(l, 'shifts/s-lena'), fresh('lena')));
});

test('керівник проєкту виправляє зміни лише своїх водіїв', async () => {
  await seedLead();
  const l = as('lena');
  const mark = { editedBy: 'lena', editedByName: 'Лена', editedAt: 5 };
  await assertSucceeds(setDoc(doc(l, 'shifts/s-alice'), shift('alice', { end: 2500, ...mark })));
  await assertSucceeds(setDoc(doc(l, 'shifts/new-alice'), shift('alice', mark)));
  await assertFails(setDoc(doc(l, 'shifts/s-bob'), shift('bob', { end: 2500, ...mark })));
  await assertFails(setDoc(doc(l, 'shifts/new-bob'), shift('bob', mark)));
  await assertSucceeds(deleteDoc(doc(l, 'shifts/new-alice')));
  await assertFails(deleteDoc(doc(l, 'shifts/s-bob')));
});

test('керівник проєкту: доступ і тип — лише своїм людям; адміністраторів і кадри не чіпає', async () => {
  await seedLead();
  const l = as('lena');
  await assertSucceeds(updateDoc(doc(l, 'users/alice'), { role: 'disabled' }));
  await assertSucceeds(updateDoc(doc(l, 'users/alice'), { role: 'driver', kind: 'emp' }));
  await assertFails(updateDoc(doc(l, 'users/alice'), { role: 'lead' }));
  await assertFails(updateDoc(doc(l, 'users/alice'), { role: 'manager' }));
  await assertFails(updateDoc(doc(l, 'users/alice'), { leads: ['lena', 'x'] }));
  await assertFails(updateDoc(doc(l, 'users/bob'), { role: 'disabled' }));
  await assertFails(updateDoc(doc(l, 'users/boss'), { role: 'disabled' }));
  await assertFails(updateDoc(doc(l, 'users/newbie'), { role: 'driver' }), 'нових підтверджує адміністратор');
});

test('керівник проєкту додає водія у свій проєкт; чужих людей — ні', async () => {
  await seedLead();
  const l = as('lena');
  await assertSucceeds(setDoc(doc(l, 'users/vasyl'), { ...profile('Василь', 'driver'), leads: ['lena'] }));
  await assertFails(setDoc(doc(l, 'users/x1'), { ...profile('Х', 'driver'), leads: ['other'] }));
  await assertFails(setDoc(doc(l, 'users/x2'), profile('Х', 'driver')), 'без leads — ні');
  await assertFails(setDoc(doc(l, 'users/x3'), { ...profile('Х', 'lead'), leads: ['lena'] }));
  await assertSucceeds(setDoc(doc(l, 'users/x4'), { ...profile('Ольга', 'hr'), kind: 'hr', leads: ['lena'] }), 'кадровика — так');
  await assertFails(setDoc(doc(l, 'users/x5'), { ...profile('Х', 'hr'), leads: ['lena'] }), 'кадри — з kind hr');
  await assertSucceeds(updateDoc(doc(l, 'projects/strumet'), { members: ['alice', 'vasyl'], names: { alice: 'alice', vasyl: 'Василь' }, updatedAt: 2 }));
  await assertFails(updateDoc(doc(l, 'projects/strumet'), { members: ['alice', 'vasyl', 'bob'] }), 'чужого водія — ні');
  await assertFails(updateDoc(doc(l, 'projects/strumet'), { leads: ['lena', 'x'] }));
  await assertFails(updateDoc(doc(l, 'projects/strumet'), { name: 'Інше' }));
  await assertFails(updateDoc(doc(l, 'projects/strumet'), { hr: ['bob'] }), 'чужу людину в кадри — ні');
  await assertSucceeds(updateDoc(doc(l, 'projects/strumet'), { hr: ['x4'] }), 'свого кадровика — так');
  await assertSucceeds(updateDoc(doc(l, 'users/x4'), { role: 'disabled' }));
  await assertSucceeds(updateDoc(doc(l, 'users/x4'), { role: 'hr' }));
  await assertFails(updateDoc(doc(l, 'users/x4'), { role: 'driver', kind: '' }), 'кадри не стають водієм');
  await assertFails(updateDoc(doc(l, 'projects/mlesna'), { members: [] }));
  await assertSucceeds(updateDoc(doc(l, 'projects/strumet'), { members: ['vasyl'], emps: ['alice'] }), 'водій → працівник');
  await assertFails(setDoc(doc(l, 'projects/new'), project(['vasyl'], { leads: ['lena'] })), 'нові проєкти — лише адміністратор');
  await assertFails(deleteDoc(doc(l, 'projects/strumet')));
  await assertSucceeds(getDoc(doc(l, 'projects/strumet')));
  await assertFails(getDoc(doc(l, 'projects/mlesna')));
});

test('керівник проєкту: події, завдання й машини свого проєкту, оголошення своїм', async () => {
  await seedLead();
  const l = as('lena');
  await assertSucceeds(getDoc(doc(l, 'events/e1')));
  await assertFails(getDoc(doc(l, 'events/e2')));
  await assertSucceeds(setDoc(doc(l, 'events/e3'), event('strumet', 'lena')));
  await assertFails(setDoc(doc(l, 'events/e4'), event('mlesna', 'lena')));
  await assertSucceeds(updateDoc(doc(l, 'events/e1'), { status: 'taken', driver: 'alice', driverName: 'Аліса', takenAt: 3, updatedAt: 3 }), 'перепризначити');
  const car = { plate: 'WX1', model: 'VW', driver: 'alice', driverName: 'Аліса', note: '', createdAt: 1, updatedAt: 1 };
  await assertSucceeds(setDoc(doc(l, 'cars/c1'), { ...car, project: 'strumet' }));
  await assertSucceeds(updateDoc(doc(l, 'cars/c1'), { access: ['alice'], updatedAt: 2 }));
  await assertFails(updateDoc(doc(l, 'cars/c1'), { project: 'mlesna' }));
  await assertFails(setDoc(doc(l, 'cars/c2'), { ...car, project: 'mlesna' }));
  await assertFails(setDoc(doc(l, 'cars/c3'), car), 'без проєкту — лише адміністратор');
  await assertSucceeds(deleteDoc(doc(l, 'cars/c1')));
  const n = { text: 'Привіт', by: 'lena', byName: 'Лена', important: false, until: null, createdAt: 1, read: {}, names: {} };
  await assertSucceeds(setDoc(doc(l, 'notices/n1'), { ...n, to: 'project', target: 'strumet', recipients: ['alice'] }));
  await assertFails(setDoc(doc(l, 'notices/n2'), { ...n, to: 'project', target: 'mlesna', recipients: ['bob'] }));
  await assertFails(setDoc(doc(l, 'notices/n3'), { ...n, to: 'all', target: null, recipients: ['alice', 'bob'] }));
});

test('адміністратор призначає керівника проєкту', async () => {
  await seedLead();
  const b = as('boss');
  await assertSucceeds(setDoc(doc(b, 'users/olga'), { ...profile('Ольга', 'lead'), kind: 'lead' }));
  await assertFails(setDoc(doc(b, 'users/olga1'), profile('Ольга', 'lead')), 'керівник — з kind lead');
  await assertFails(setDoc(doc(b, 'users/olga2'), { ...profile('Ольга', 'lead'), kind: 'hr' }));
  await assertFails(updateDoc(doc(b, 'users/bob'), { role: 'lead' }));
  await assertSucceeds(updateDoc(doc(b, 'users/bob'), { role: 'lead', kind: 'lead' }), 'водія — у керівники проєкту');
  await assertFails(updateDoc(doc(b, 'users/bob'), { role: 'driver' }), 'kind lead — не водій');
  await assertSucceeds(updateDoc(doc(b, 'users/lena'), { role: 'disabled' }));
  await assertSucceeds(updateDoc(doc(b, 'users/lena'), { role: 'lead' }), 'відкрити доступ знову');
  await assertFails(updateDoc(doc(b, 'users/lena'), { kind: 'hr', role: 'hr' }));
  await assertSucceeds(updateDoc(doc(b, 'projects/mlesna'), { leads: ['olga'], updatedAt: 2 }));
  await assertFails(setDoc(doc(as('newbie'), 'users/newbie'), { ...profile('Новий', 'pending'), leads: ['lena'] }));
});

test('кадри й керівник проєкту змінюють і видаляють будь-яку подію свого проєкту', async () => {
  await seedLead();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/strumet'), project(['alice'], { leads: ['lena'], hr: ['olha'] }));
    await setDoc(doc(db, 'events/a1'), event('strumet', 'alice'));
    await setDoc(doc(db, 'events/a2'), event('strumet', 'alice'));
  });
  await assertSucceeds(updateDoc(doc(as('olha'), 'events/a1'), { title: 'Кадри змінили', updatedAt: 2 }));
  await assertSucceeds(updateDoc(doc(as('lena'), 'events/a1'), { title: 'Керівник змінив', updatedAt: 3 }));
  await assertSucceeds(deleteDoc(doc(as('olha'), 'events/a1')));
  await assertSucceeds(deleteDoc(doc(as('lena'), 'events/a2')));
});

test('водій: свої зміни лише «свіжі», виправлення — з позначкою «змінено водієм»', async () => {
  const a = as('alice');
  const now = Date.now();
  // заднім числом і наперед — ні
  await assertFails(setDoc(doc(a, 'shifts/back'), shift('alice', { start: now - 5 * 86400000, end: now - 5 * 86400000 + 8 * H, updatedAt: now })));
  await assertFails(setDoc(doc(a, 'shifts/future'), shift('alice', { start: now + 5 * H, end: null, updatedAt: now })));
  await assertFails(setDoc(doc(a, 'shifts/marked'), fresh('alice', { driverEditedAt: now })), 'нова — без позначки');
  // свіжа: закінчити — без позначки
  await assertSucceeds(setDoc(doc(a, 'shifts/today'), fresh('alice', { end: null })));
  await assertSucceeds(updateDoc(doc(a, 'shifts/today'), { end: now, updatedAt: now }));
  // виправити початок / кінець закінченої — лише з позначкою
  await assertFails(updateDoc(doc(a, 'shifts/today'), { start: now - 4 * H, updatedAt: now }));
  await assertFails(updateDoc(doc(a, 'shifts/today'), { end: now - 30 * 60000, updatedAt: now }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/today'), { start: now - 4 * H, driverEditedAt: now, updatedAt: now }));
  await assertFails(updateDoc(doc(a, 'shifts/today'), { driverEditedAt: null, updatedAt: now }), 'позначку не прибрати');
  await assertFails(updateDoc(doc(a, 'shifts/today'), { start: now - 4 * 86400000, driverEditedAt: now }), 'не перенести в минуле');
  // давня зміна, яка ще йде (забув «Закінчити»): закінчити можна, змінити початок — ні
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'shifts/long'), shift('alice', { start: now - 4 * 86400000, end: null, updatedAt: now })));
  await assertFails(updateDoc(doc(a, 'shifts/long'), { start: now - H, driverEditedAt: now }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/long'), { end: now, updatedAt: now }));
  await assertFails(updateDoc(doc(a, 'shifts/long'), { end: now - H, updatedAt: now }), 'закінчена — вже стара');
  // керівник — будь-яку
  await assertSucceeds(updateDoc(doc(as('boss'), 'shifts/long'), { end: now - 2 * H, editedBy: 'boss', editedByName: 'Шеф', editedAt: now }));
});

test('тимчасовий пароль: позначку ставить той, хто створив вхід; людина лише прибирає', async () => {
  await seedLead();
  await assertSucceeds(setDoc(doc(as('boss'), 'users/p1'), { ...profile('Петро', 'driver'), mustChange: true }));
  await assertSucceeds(setDoc(doc(as('lena'), 'users/p2'), { ...profile('Павло', 'driver'), leads: ['lena'], mustChange: true }));
  await assertFails(setDoc(doc(as('boss'), 'users/p3'), { ...profile('Х', 'driver'), mustChange: 'так' }));
  await assertSucceeds(updateDoc(doc(as('p1'), 'users/p1'), { lang: 'pl' }), 'поки не змінив пароль — інше в профілі можна');
  await assertSucceeds(updateDoc(doc(as('p1'), 'users/p1'), { mustChange: false }));
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/alice'), { mustChange: false }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { mustChange: true }), 'сам собі не вмикає');
});

test('щомісячне нагадування: «Зроблено» пише сам водій проєкту; бачать він і ті, хто веде проєкт', async () => {
  await seedLead();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/strumet'), project(['alice'], { leads: ['lena'], hr: ['olha'] }));
    await setDoc(doc(db, 'events/m1'), event('strumet', 'boss', { repeat: 'month' }));
  });
  const d = (uid, extra = {}) => ({ event: 'm1', project: 'strumet', date: '2026-12-01', uid, name: uid, at: 1, ...extra });
  const a = as('alice');
  await assertSucceeds(setDoc(doc(a, 'monthlyDone/m1_2026-12-01_alice'), d('alice')));
  await assertFails(setDoc(doc(a, 'monthlyDone/m1_2026-12-01_bob'), d('bob')), 'за іншого — ні');
  await assertFails(setDoc(doc(a, 'monthlyDone/x'), d('alice')), 'id має відповідати');
  await assertFails(setDoc(doc(as('bob'), 'monthlyDone/m1_2026-12-01_bob'), d('bob')), 'не з цього проєкту');
  await assertFails(setDoc(doc(a, 'monthlyDone/m1_2026-12-01_alice'), d('alice', { project: 'mlesna' })));
  await assertSucceeds(getDoc(doc(a, 'monthlyDone/m1_2026-12-01_alice')));
  await assertSucceeds(getDocs(query(collection(a, 'monthlyDone'), where('uid', '==', 'alice'), where('date', '==', '2026-12-01'))));
  await assertSucceeds(getDocs(query(collection(as('boss'), 'monthlyDone'), where('date', '==', '2026-12-01'))));
  await assertSucceeds(getDocs(query(collection(as('lena'), 'monthlyDone'), where('project', '==', 'strumet'), where('date', '==', '2026-12-01'))));
  await assertSucceeds(getDocs(query(collection(as('olha'), 'monthlyDone'), where('project', '==', 'strumet'), where('date', '==', '2026-12-01'))));
  await assertFails(getDocs(query(collection(as('bob'), 'monthlyDone'), where('project', '==', 'strumet'), where('date', '==', '2026-12-01'))));
  await assertFails(getDoc(doc(as('bob'), 'monthlyDone/m1_2026-12-01_alice')));
});

test('вихідний: водій проєкту ставить собі; не завдання; змінює й видаляє лише свій', async () => {
  await seedProjects();
  const b = as('bob');
  const off = (by, extra = {}) => event('strumet', by, { title: 'Сімейні справи', time: '', people: null, off: true, need: false, ...extra });
  await assertSucceeds(setDoc(doc(b, 'events/off1'), off('bob', { dateTo: '2026-12-05' })));
  await assertSucceeds(setDoc(doc(b, 'events/off2'), off('bob')));
  await assertFails(setDoc(doc(b, 'events/off3'), off('alice')), 'за іншого — ні');
  await assertFails(setDoc(doc(b, 'events/off4'), off('bob', { need: true })), 'вихідний — не завдання');
  await assertFails(setDoc(doc(b, 'events/off5'), off('bob', { dateTo: '2026-12-01' })), 'кінець раніше за початок');
  await assertFails(setDoc(doc(b, 'events/off6'), event('strumet', 'bob', { dateTo: '2026-12-09' })), 'dateTo — лише у вихідного');
  await assertFails(setDoc(doc(b, 'events/off7'), off('bob', { repeat: 'month' })));
  await assertFails(deleteDoc(doc(as('alice'), 'events/off1')), 'чужий вихідний водій не видаляє');
  await assertSucceeds(updateDoc(doc(b, 'events/off1'), { title: 'Лікар', updatedAt: 5 }));
  await assertSucceeds(deleteDoc(doc(b, 'events/off2')));
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { pushPrefs: { off: false, notice: true } }));
});

test('чужий вихідний: змінюють адміністратор і керівник проєкту, кадри — ні', async () => {
  await seedLead();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/olha'), { ...profile('Ольга', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/strumet'), project(['alice'], { leads: ['lena'], hr: ['olha'] }));
    for (const id of ['o1', 'o2', 'o3']) await setDoc(doc(db, 'events/' + id), event('strumet', 'alice', { title: 'Лікар', off: true, need: false }));
  });
  await assertFails(updateDoc(doc(as('olha'), 'events/o1'), { title: 'Кадри', updatedAt: 2 }));
  await assertFails(deleteDoc(doc(as('olha'), 'events/o1')));
  await assertSucceeds(updateDoc(doc(as('lena'), 'events/o1'), { title: 'Керівник', updatedAt: 3 }));
  await assertSucceeds(deleteDoc(doc(as('lena'), 'events/o2')));
  await assertSucceeds(deleteDoc(doc(as('boss'), 'events/o3')));
  await assertSucceeds(updateDoc(doc(as('alice'), 'events/o1'), { title: 'Сама', updatedAt: 4 }), 'водійка — свій');
});

// ---------- Особливі дні: неробочі й зарплата ----------
test('неробочі дні й зарплата: адміністратор — будь-які, керівник проєкту — лише свого проєкту', async () => {
  await seedLead();
  const hol = (by, extra = {}) => ({ kind: 'holiday', title: 'Різдво', date: '2026-12-25', dateTo: '2026-12-26', scope: 'all', notify: true,
    by, byName: 'Х', createdAt: 1, updatedAt: 1, ...extra });
  const pay = (by, extra = {}) => ({ kind: 'pay', title: '', date: '2026-12-10', repeat: 'month', move: true, note: 'на картку', scope: 'all', notify: true,
    by, byName: 'Х', createdAt: 1, updatedAt: 1, ...extra });
  const b = as('boss'), l = as('lena'), a = as('alice');
  await assertSucceeds(setDoc(doc(b, 'holidays/x'), hol('boss')));
  await assertSucceeds(setDoc(doc(b, 'holidays/pay'), pay('boss')));
  await assertFails(setDoc(doc(b, 'holidays/pay2'), pay('boss', { dateTo: '2026-12-11' })), 'зарплата — один день');
  // читають усі з календарем
  await assertSucceeds(getDoc(doc(a, 'holidays/x')));
  await assertSucceeds(getDocs(collection(l, 'holidays')));
  await assertFails(getDoc(doc(as('newbie'), 'holidays/x')));
  // керівник проєкту: свій проєкт (і зарплата) — так; уся фірма, чужий проєкт — ні
  const proj = (extra = {}) => ({ kind: 'closed', title: 'Немає замовлень', date: '2026-12-28', dateTo: '2026-12-31', scope: 'project', project: 'strumet',
    notify: true, by: 'lena', byName: 'Лена', createdAt: 1, updatedAt: 1, ...extra });
  await assertSucceeds(setDoc(doc(l, 'holidays/c'), proj()));
  await assertSucceeds(setDoc(doc(l, 'holidays/pp'), proj({ scope: 'people', people: ['alice'], kind: 'short', until: '14:00', dateTo: '2026-12-28' })));
  await assertFails(setDoc(doc(l, 'holidays/c2'), proj({ project: 'mlesna' })));
  await assertFails(setDoc(doc(l, 'holidays/c3'), proj({ scope: 'all' })));
  await assertSucceeds(setDoc(doc(l, 'holidays/c4'), pay('lena', { scope: 'project', project: 'strumet' })), 'зарплата свого проєкту');
  await assertFails(setDoc(doc(l, 'holidays/c5'), pay('lena', { scope: 'project', project: 'mlesna' })));
  await assertFails(setDoc(doc(l, 'holidays/c6'), pay('lena')), 'зарплата для всієї фірми — лише адміністратор');
  await assertSucceeds(updateDoc(doc(l, 'holidays/c'), { title: 'Інвентаризація', editedBy: 'lena', editedByName: 'Лена', updatedAt: 2 }));
  await assertFails(updateDoc(doc(l, 'holidays/x'), { title: 'хак', editedBy: 'lena', updatedAt: 2 }));
  await assertFails(deleteDoc(doc(l, 'holidays/x')));
  await assertSucceeds(deleteDoc(doc(l, 'holidays/c')));
  // водій — лише читає
  await assertFails(setDoc(doc(a, 'holidays/d'), hol('alice')));
  await assertFails(deleteDoc(doc(a, 'holidays/x')));
  // некоректні дані
  await assertFails(setDoc(doc(b, 'holidays/bad1'), hol('boss', { kind: 'party' })));
  await assertFails(setDoc(doc(b, 'holidays/bad2'), hol('boss', { kind: 'short' })), 'короткий день — з until');
  await assertFails(setDoc(doc(b, 'holidays/bad3'), hol('boss', { dateTo: '2026-12-01' })));
  await assertFails(setDoc(doc(b, 'holidays/bad4'), hol('boss', { repeat: 'month' })), 'повтор — лише зарплата');
  await assertFails(setDoc(doc(b, 'holidays/bad5'), hol('boss', { scope: 'people', project: 'strumet', people: [] })));
  await assertFails(setDoc(doc(b, 'holidays/bad6'), hol('alice')), 'автор — той, хто пише');
  await assertFails(setDoc(doc(b, 'holidays/bad7'), hol('boss', { title: '' })));
});

test('види роботи у зміні: водій перемикає свою свіжу зміну; закінчену — лише з позначкою', async () => {
  const a = as('alice');
  const now = Date.now();
  const seg = (t, at, n = 'Довіз людей') => ({ t, n, at });
  // почав зміну з видом роботи, перемкнув, скасував перемикання
  await assertSucceeds(setDoc(doc(a, 'shifts/w'), fresh('alice', { end: null, segs: [seg('transport', now - 3 * H)] })));
  await assertSucceeds(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H), seg('medical', now, 'Бадання')], updatedAt: now }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H)], updatedAt: now }));
  // некоректні відрізки
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [], updatedAt: now }), 'порожній список');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H), { t: 'medical', at: 'зараз' }] }), 'час — число');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H), { t: '', at: now }] }), 'без виду');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H), { t: 'medical', at: now, hack: 1 }] }), 'зайве поле');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [seg('transport', now - 3 * H), seg('medical', now, 'x'.repeat(61))] }), 'довга назва');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: Array.from({ length: 41 }, (_, i) => seg(i % 2 ? 'medical' : 'transport', now - 3 * H + i)) }), 'понад 40');
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: 'transport' }), 'не список');
  // закінчив; змінити види роботи закінченої зміни — лише з позначкою «змінено водієм»
  await assertSucceeds(updateDoc(doc(a, 'shifts/w'), { end: now, updatedAt: now }));
  await assertFails(updateDoc(doc(a, 'shifts/w'), { segs: [seg('medical', now - 3 * H, 'Бадання')], updatedAt: now }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/w'), { segs: [seg('medical', now - 3 * H, 'Бадання')], driverEditedAt: now, updatedAt: now }));
  // давня зміна, що ще йде: закінчити можна, перемкнути вид — ні
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'shifts/old'), shift('alice', { start: now - 4 * 86400000, end: null, updatedAt: now, segs: [seg('transport', now - 4 * 86400000)] })));
  await assertFails(updateDoc(doc(a, 'shifts/old'), { segs: [seg('transport', now - 4 * 86400000), seg('medical', now)], updatedAt: now }));
  await assertSucceeds(updateDoc(doc(a, 'shifts/old'), { end: now, updatedAt: now }));
  // керівник виправляє зміну разом із видами роботи
  await assertSucceeds(updateDoc(doc(as('boss'), 'shifts/s-alice'), { segs: [seg('transport', 1000), seg('medical', 1500)], editedBy: 'boss', editedByName: 'Шеф', editedAt: now }));
});

test('налаштування фірми (види роботи): читають усі з доступом, змінює лише адміністратор', async () => {
  const types = [{ id: 'transport', name: '', preset: 'transport', hint: '', icon: 'users', color: 0, def: true }, { id: 'medical', name: 'Бадання', hint: 'медкомісія', icon: 'pulse', color: 5 }];
  const company = (by, extra = {}) => ({ workTypes: types, updatedAt: 1, by, ...extra });
  // документа ще немає — читати можна (типові види)
  await assertSucceeds(getDoc(doc(as('alice'), 'settings/company')));
  await assertSucceeds(setDoc(doc(as('boss'), 'settings/company'), company('boss')));
  await assertSucceeds(getDoc(doc(as('alice'), 'settings/company')));
  await assertFails(getDoc(doc(as('newbie'), 'settings/company')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'settings/company')));
  // водій і непідтверджений — не змінюють
  await assertFails(setDoc(doc(as('alice'), 'settings/company'), company('alice')));
  await assertFails(updateDoc(doc(as('newbie'), 'settings/company'), { workTypes: [], by: 'newbie' }));
  // адміністратор: лише документ company, коректні дані, підпис — свій
  await assertSucceeds(updateDoc(doc(as('boss'), 'settings/company'), { workTypes: types.slice(0, 1), updatedAt: 2, by: 'boss' }));
  await assertFails(setDoc(doc(as('boss'), 'settings/other'), company('boss')));
  await assertFails(setDoc(doc(as('boss'), 'settings/company'), company('boss2')), 'підпис — чужий');
  await assertFails(setDoc(doc(as('boss'), 'settings/company'), company('boss', { workTypes: 'x' })));
  await assertFails(setDoc(doc(as('boss'), 'settings/company'), company('boss', { workTypes: Array.from({ length: 21 }, (_, i) => ({ id: 'w' + i })) })), 'понад 20');
  await assertFails(setDoc(doc(as('boss'), 'settings/company'), company('boss', { salary: 1 })), 'зайве поле');
  await assertFails(deleteDoc(doc(as('boss'), 'settings/company')), 'видаляти не можна');
  // керівник проєкту — ні
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/lena'), { ...profile('Лена', 'lead'), kind: 'lead' }));
  await assertSucceeds(getDoc(doc(as('lena'), 'settings/company')));
  await assertFails(setDoc(doc(as('lena'), 'settings/company'), company('lena')));
});

test('запрошення: лише сервер; дані фірми для «Твої дані» — адміністратор', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'invites/abc'), { uid: 'alice', by: 'boss', createdAt: 1, expiresAt: 2, usedAt: null }));
  for (const who of ['alice', 'boss', 'newbie']) {
    await assertFails(getDoc(doc(as(who), 'invites/abc')));
    await assertFails(setDoc(doc(as(who), 'invites/x'), { uid: who }));
  }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'invites/abc')));
  const b = as('boss');
  const firm = { name: 'Firma Sp. z o.o.', address: 'ul. Prosta 1, Warszawa', contact: 'biuro@firma.pl' };
  // лише фірма (видів роботи ще немає) — можна
  await assertSucceeds(setDoc(doc(b, 'settings/company'), { firm, updatedAt: 1, by: 'boss' }, { merge: true }));
  await assertSucceeds(getDoc(doc(as('alice'), 'settings/company')));
  await assertFails(setDoc(doc(b, 'settings/company'), { firm: { ...firm, iban: 'PL00' }, updatedAt: 2, by: 'boss' }, { merge: true }), 'зайве поле');
  await assertFails(setDoc(doc(b, 'settings/company'), { firm: { ...firm, name: 'x'.repeat(121) }, updatedAt: 2, by: 'boss' }, { merge: true }), 'задовга назва');
  await assertFails(setDoc(doc(as('alice'), 'settings/company'), { firm, updatedAt: 2, by: 'alice' }, { merge: true }), 'водій — ні');
  // «Ознайомився» й прийняте запрошення (пише сервер) — сама людина цього не змінює
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), 'users/alice'), { joinedAt: 5, privacyAt: 5, privacyVer: '2026-12' }));
  await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { name: 'Аліса К.' }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { joinedAt: 6 }));
  await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { privacyVer: 'x' }));
});

test('видалена людина (role deleted): нічого не пише; видаляє й повертає лише сервер; історію бачать і далі', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/lead1'), { ...profile('Лена', 'lead'), kind: 'lead' });
    await setDoc(doc(db, 'users/del'), { ...profile('Видалений', 'deleted'), leads: ['lead1'], deletedAt: 5, deletedBy: 'boss', deletedByName: 'Шеф' });
    await setDoc(doc(db, 'shifts/s-del'), shift('del'));
  });
  // сам видалений (поки його старий вхід ще діє) — нічого не змінить
  const me = as('del');
  await assertFails(updateDoc(doc(me, 'users/del'), { name: 'Повернувся' }));
  await assertFails(setDoc(doc(me, 'shifts/new-del'), fresh('del', { end: null })));
  // адміністратор сам не ставить і не знімає «видалено» — лише через сервер
  const boss = as('boss');
  await assertFails(updateDoc(doc(boss, 'users/alice'), { role: 'deleted' }));
  await assertFails(updateDoc(doc(boss, 'users/del'), { role: 'driver' }));
  await assertFails(updateDoc(doc(boss, 'users/del'), { name: 'Інше ім\'я' }));
  await assertSucceeds(getDoc(doc(boss, 'users/del')));
  await assertSucceeds(getDoc(doc(boss, 'shifts/s-del')));
  // керівник проєкту, що вів людину, і далі бачить її запис і зміни (звіти), але не повертає сам
  const lead = as('lead1');
  await assertSucceeds(getDoc(doc(lead, 'users/del')));
  await assertSucceeds(getDoc(doc(lead, 'shifts/s-del')));
  await assertFails(updateDoc(doc(lead, 'users/del'), { role: 'driver' }));
  // інший водій — не бачить
  await assertFails(getDoc(doc(as('alice'), 'users/del')));
});

test('фото спідометра: бачать і замінюють люди проєкту машини; керівник проєкту — лише свого', async () => {
  const jpg = 'data:image/jpeg;base64,AAAA';
  const odo = (uid, car, project, extra = {}) => ({ month: '2026-12', car, plate: car.toUpperCase(), ...(project !== undefined ? { project } : {}),
    uid, driverName: 'Т', km: 1000, photo: jpg, at: 1, updatedAt: 1, ...extra });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/leadA'), { ...profile('Ліда', 'lead'), kind: 'lead' });
    await setDoc(doc(db, 'users/leadB'), { ...profile('Бен', 'lead'), kind: 'lead' });
    await setDoc(doc(db, 'users/hr1'), { ...profile('Кадри', 'hr'), kind: 'hr' });
    await setDoc(doc(db, 'projects/A'), { name: 'A', members: ['alice', 'hr1'], emps: [], hr: ['hr1'], leads: ['leadA'], names: {}, color: 0, createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'projects/B'), { name: 'B', members: ['bob'], emps: [], leads: ['leadB'], names: {}, color: 1, createdAt: 1, updatedAt: 1 });
    const car = (project) => ({ plate: 'X', model: '', driver: null, driverName: '', project, note: '', createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'cars/ca'), car('A'));
    await setDoc(doc(db, 'cars/cb'), car('B'));
    await setDoc(doc(db, 'cars/cfree'), car(null));
    await setDoc(doc(db, 'odoPhotos/2026-12_cb'), odo('bob', 'cb', 'B'));
    await setDoc(doc(db, 'odoPhotos/2026-12_cfree'), odo('bob', 'cfree', null));
    await setDoc(doc(db, 'odoPhotos/2026-12_old'), odo('bob', 'old')); // старе, без project
  });
  const q = (db, ...w) => getDocs(query(collection(db, 'odoPhotos'), where('month', '==', '2026-12'), ...w));
  const alice = as('alice');
  // водій проєкту A: фото проєкту A, без проєкту і свої — так; проєкту B — ні
  await assertSucceeds(setDoc(doc(alice, 'odoPhotos/2026-12_ca'), odo('alice', 'ca', 'A')));
  await assertSucceeds(q(alice, where('project', '==', 'A')));
  await assertSucceeds(q(alice, where('project', '==', null)));
  await assertSucceeds(q(alice, where('uid', '==', 'alice')));
  await assertFails(q(alice, where('project', '==', 'B')));
  await assertFails(q(alice));
  await assertFails(getDoc(doc(alice, 'odoPhotos/2026-12_cb')));
  await assertFails(getDoc(doc(alice, 'odoPhotos/2026-12_old'))); // старе без project — лише автор і адміністратор
  await assertSucceeds(getDoc(doc(as('bob'), 'odoPhotos/2026-12_old')));
  // проєкт фото має збігатися з проєктом машини
  await assertFails(setDoc(doc(alice, 'odoPhotos/2026-12_cb'), odo('alice', 'cb', 'A')));
  await assertFails(setDoc(doc(alice, 'odoPhotos/x_ca'), odo('alice', 'ca', null)));
  // водій B замінює фото колеги свого проєкту — так; A — ні
  await assertSucceeds(setDoc(doc(as('bob'), 'odoPhotos/2026-12_cb'), odo('bob', 'cb', 'B', { km: 1200 })));
  await assertFails(setDoc(doc(as('bob'), 'odoPhotos/2026-12_ca'), odo('bob', 'ca', 'A')));
  // керівник проєкту A: бачить і видаляє фото A; фото B — ні
  const la = as('leadA');
  await assertSucceeds(q(la, where('project', '==', 'A')));
  await assertFails(q(la, where('project', '==', 'B')));
  await assertFails(setDoc(doc(la, 'odoPhotos/2026-12_cb'), odo('leadA', 'cb', 'B')));
  await assertFails(deleteDoc(doc(la, 'odoPhotos/2026-12_cb')));
  await assertSucceeds(deleteDoc(doc(la, 'odoPhotos/2026-12_ca')));
  // керівник проєкту додає й замінює фото своєї машини, і за минулий місяць (водій забув); чужої — ні
  await assertSucceeds(setDoc(doc(la, 'odoPhotos/2026-11_ca'), odo('leadA', 'ca', 'A', { month: '2026-11' })));
  await assertSucceeds(setDoc(doc(la, 'odoPhotos/2026-11_ca'), odo('leadA', 'ca', 'A', { month: '2026-11', km: 900 })));
  await assertFails(setDoc(doc(la, 'odoPhotos/2026-11_cb'), odo('leadA', 'cb', 'B', { month: '2026-11' })));
  await assertFails(setDoc(doc(la, 'odoPhotos/2026-11_ca2'), odo('alice', 'ca', 'A', { month: '2026-11' })), 'лише від свого імені');
  // кадри — ні; адміністратор — усе
  await assertFails(q(as('hr1'), where('project', '==', 'A')));
  await assertSucceeds(q(as('boss')));
  await assertSucceeds(deleteDoc(doc(as('boss'), 'odoPhotos/2026-12_cb')));
});

test('статус машини: адміністратор і керівник проєкту ставлять від свого імені; історію пише лише сервер', async () => {
  const car = (project, extra = {}) => ({ plate: 'X1', model: '', driver: null, driverName: '', project, note: '', createdAt: 1, updatedAt: 1, ...extra });
  const st = (by, extra = {}) => ({ s: 'broken', at: 5, by, byName: 'Ш', note: 'гальма', until: null, auto: false, ...extra });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/leadA'), { ...profile('Ліда', 'lead'), kind: 'lead' });
    await setDoc(doc(db, 'projects/A'), { name: 'A', members: ['alice'], leads: ['leadA'], names: {}, color: 0, createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'projects/B'), { name: 'B', members: ['bob'], leads: [], names: {}, color: 1, createdAt: 1, updatedAt: 1 });
    await setDoc(doc(db, 'cars/ca'), car('A'));
    await setDoc(doc(db, 'cars/cb'), car('B', { st: st('boss') }));
    await setDoc(doc(db, 'cars/ca/log/l1'), { s: 'idle', at: 1 });
    await setDoc(doc(db, 'cars/cb/log/l1'), { s: 'broken', at: 5 });
  });
  const boss = as('boss'), lead = as('leadA'), alice = as('alice');
  await assertSucceeds(updateDoc(doc(boss, 'cars/ca'), { st: st('boss') }));
  await assertFails(updateDoc(doc(boss, 'cars/ca'), { st: st('boss', { auto: true }) }));
  await assertFails(updateDoc(doc(boss, 'cars/ca'), { st: st('alice') }));
  await assertFails(updateDoc(doc(boss, 'cars/ca'), { st: st('boss', { s: 'lost' }) }));
  await assertSucceeds(updateDoc(doc(boss, 'cars/ca'), { st: st('boss', { s: 'gone', until: '2026-12-20', at: 6 }) }));
  await assertSucceeds(updateDoc(doc(boss, 'cars/cb'), { note: 'інше' })); // статус не чіпали
  await assertSucceeds(updateDoc(doc(lead, 'cars/ca'), { st: st('leadA', { s: 'idle', at: 7, note: '' }) }));
  await assertFails(updateDoc(doc(lead, 'cars/cb'), { st: st('leadA') }));
  await assertFails(updateDoc(doc(alice, 'cars/ca'), { st: st('alice') })); // водій — лише через «Машина зламалась» (сервер)
  // історія: бачать адміністратор і керівник проєкту машини; пише лише сервер
  await assertSucceeds(getDocs(collection(boss, 'cars/cb/log')));
  await assertSucceeds(getDocs(collection(lead, 'cars/ca/log')));
  await assertFails(getDocs(collection(lead, 'cars/cb/log')));
  await assertFails(getDocs(collection(alice, 'cars/ca/log')));
  await assertFails(setDoc(doc(boss, 'cars/ca/log/x'), { s: 'idle', at: 9 }));
});

test('доступ до видів роботи: адміністратор і керівник проєкту (лише своїм); сам собі — ні', async () => {
  await seedLead();
  const { deleteField } = await import('firebase/firestore');
  const m = as('boss');
  await assertSucceeds(updateDoc(doc(m, 'users/bob'), { workTypes: ['transport'] }));
  await assertSucceeds(updateDoc(doc(m, 'users/bob'), { workTypes: deleteField() }));
  await assertFails(updateDoc(doc(m, 'users/bob'), { workTypes: [] }), 'порожній список — ні');
  await assertFails(updateDoc(doc(m, 'users/bob'), { workTypes: 'transport' }), 'не список — ні');
  await assertFails(updateDoc(doc(m, 'users/bob'), { workTypes: Array.from({ length: 21 }, (_, i) => 'w' + i) }));
  const l = as('lena');
  await assertSucceeds(updateDoc(doc(l, 'users/alice'), { workTypes: ['medical', 'transport'] }));
  await assertFails(updateDoc(doc(l, 'users/bob'), { workTypes: ['transport'] }), 'чужий проєкт — ні');
  const a = as('alice');
  await assertFails(updateDoc(doc(a, 'users/alice'), { workTypes: deleteField() }), 'сама собі — ні');
});
