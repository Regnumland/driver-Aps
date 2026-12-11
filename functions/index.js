// Серверна частина Driver-Aps: пуш-сповіщення (Firebase Cloud Messaging).
// Слухає зміни в базі й розсилає повідомлення на пристрої з users/{uid}/push/*.
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { checkAccount, weakPassword } from './accounts.js';
import { newToken, tokenHash, tokenOk, inviteState, inviteExpiry, canInvite, privacyOk } from './invites.js';
import { canRemove, closedShift, gonePatch, backPatch, canSetKind, kindMoves } from './people.js';
import { brokenBy, logEntry, alertUids, dueBack } from './carstatus.js';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { leadsFor, touchedBy, dayOffPush, noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants, tomorrowReminders, monthlyReminders, kmReminders, longShiftReminders, warsawKey, testPush, pushData, holidayPush, holidayReminders, payReminders, carStatePush, carReturnPush } from './messages.js';

// База — у Варшаві (europe-central2); функції там само
setGlobalOptions({ region: 'europe-central2', maxInstances: 3 });
initializeApp();
const db = getFirestore();

const GONE = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];

// Надіслати повідомлення всім пристроям цих людей; недійсні пристрої прибрати
// Кожному — його мовою (users/{uid}.lang)
async function send(msg) {
  if (!msg || !msg.uids?.length) return;
  const byLang = new Map(); // мова → пристрої
  for (const uid of [...new Set(msg.uids)]) {
    // Людина вимкнула цей вид сповіщень у «Налаштуваннях»
    const user = (await db.collection('users').doc(uid).get()).data();
    if (!wants(user, msg.type)) continue;
    const snap = await db.collection('users').doc(uid).collection('push').get();
    const l = user?.lang || 'uk';
    if (!byLang.has(l)) byLang.set(l, []);
    for (const d of snap.docs) if (d.get('token')) byLang.get(l).push({ ref: d.ref, token: d.get('token') });
  }
  for (const [l, devices] of byLang) {
    if (!devices.length) continue;
    const data = pushData(msg, l);
    logger.info('push: надсилаю', { type: msg.type, lang: l, devices: devices.length });
    const res = await getMessaging().sendEachForMulticast({
      tokens: devices.map((d) => d.token),
      data,
      webpush: { headers: { Urgency: 'high', TTL: String(24 * 3600) } },
    });
    await Promise.all(res.responses.map((r, i) => (!r.success && GONE.includes(r.error?.code) ? devices[i].ref.delete() : null)));
    logger.info('push', { type: msg.type, devices: devices.length, ok: res.successCount });
  }
}

// Нове оголошення
export const onNotice = onDocumentCreated('notices/{id}', async (e) => {
  await send(noticePush({ id: e.params.id, ...e.data.data() }));
});

// Нове завдання «Потрібен водій»
export const onEventCreated = onDocumentCreated('events/{id}', async (e) => {
  const ev = { id: e.params.id, ...e.data.data() };
  if (!ev.need && !ev.off) return;
  const p = await db.collection('projects').doc(ev.project).get();
  if (!p.exists) return;
  const users = (await db.collection('users').where('role', '==', 'driver').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  if (ev.off) {
    // Вихідний водія
    const managers = (await db.collection('users').where('role', '==', 'manager').get()).docs.map((d) => d.id);
    await send(dayOffPush(ev, { id: p.id, ...p.data() }, users, managers));
    return;
  }
  await send(taskCreatedPush(ev, { id: p.id, ...p.data() }, users));
});

// Кроки завдання → автору завдання, адміністраторам і керівникам цього проєкту
export const onEventUpdated = onDocumentUpdated('events/{id}', async (e) => {
  const id = e.params.id;
  const before = e.data.before.data(), after = e.data.after.data();
  if ((before.status || 'open') === (after.status || 'open')) return;
  const managers = (await db.collection('users').where('role', '==', 'manager').get()).docs.map((d) => d.id);
  const p = await db.collection('projects').doc(after.project).get();
  await send(taskStepPush({ id, ...before }, { id, ...after }, [...managers, ...(p.get('leads') || [])]));
});

// Склад проєкту змінився → у людей оновлюється users/{uid}.leads (хто їхній керівник проєкту)
export const syncLeads = onDocumentWritten('projects/{pid}', async (e) => {
  const before = e.data.before.exists ? e.data.before.data() : null;
  const after = e.data.after.exists ? e.data.after.data() : null;
  const uids = touchedBy(before, after);
  if (!uids.length) return;
  const projects = await all('projects');
  for (const uid of uids) {
    const ref = db.collection('users').doc(uid);
    const snap = await ref.get();
    // Видалена людина: керівники, що були, лишаються — щоб і далі бачили її історію у звітах
    if (!snap.exists || snap.get('role') === 'deleted') continue;
    const want = leadsFor(uid, projects);
    if (JSON.stringify(snap.get('leads') || []) !== JSON.stringify(want)) await ref.update({ leads: want });
  }
  logger.info('leads', { project: e.params.pid, users: uids.length });
});

// Пристрій щойно увімкнув сповіщення або натиснули «Надіслати тест» → тестове сповіщення лише на нього
export const onPushDevice = onDocumentWritten('users/{uid}/push/{id}', async (e) => {
  const before = e.data.before.exists ? e.data.before.data() : null;
  const after = e.data.after.exists ? e.data.after.data() : null;
  if (!after?.token || (before && before.test === after.test)) return;
  const user = (await db.collection('users').doc(e.params.uid).get()).data();
  const m = testPush(user?.lang);
  try {
    await getMessaging().send({ token: after.token, data: pushData(m), webpush: { headers: { Urgency: 'high' } } });
    logger.info('push: тест надіслано', { uid: e.params.uid });
  } catch (err) {
    logger.warn('push: тест не надіслано', { uid: e.params.uid, code: err?.code });
    if (GONE.includes(err?.code)) await e.data.after.ref.delete();
  }
});

// Новий користувач чекає підтвердження → керівникам
export const onUserCreated = onDocumentCreated('users/{uid}', async (e) => {
  const u = { id: e.params.uid, ...e.data.data() };
  if (u.role !== 'pending') return;
  const managers = (await db.collection('users').where('role', '==', 'manager').get()).docs.map((d) => d.id);
  await send(pendingUserPush(u, managers));
});

const TZ = 'Europe/Warsaw';
const all = async (col) => (await db.collection(col).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

// Щовечора о 19:00 — нагадування про завтрашні завдання, неробочі дні й зарплату
export const remindTomorrow = onSchedule({ schedule: '0 19 * * *', timeZone: TZ }, async () => {
  const tomorrow = warsawKey(Date.now() + 24 * 3600e3);
  const events = (await db.collection('events').where('date', '==', tomorrow).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const holidays = await all('holidays'); // їх мало; зарплата щомісяця — не за полем date
  if (!events.length && !holidays.length) return;
  const [projects, users] = await Promise.all([all('projects'), all('users')]);
  for (const m of [...tomorrowReminders(events, projects, users, tomorrow), ...holidayReminders(holidays, projects, users, tomorrow),
    ...payReminders(holidays, projects, users, tomorrow)]) await send(m);
});

// Новий неробочий день (свято / не працюємо / короткий день) чи зарплата — одразу тим, кого стосується
export const onHolidayCreated = onDocumentCreated('holidays/{id}', async (e) => {
  const h = { id: e.params.id, ...e.data.data() };
  if (!h.notify) return;
  const [projects, users, holidays] = await Promise.all([all('projects'), all('users'), all('holidays')]);
  await send(holidayPush(h, projects, users, holidays, warsawKey(Date.now())));
});

// Щоранку о 06:00 — щомісячні нагадування («🔁 Сьогодні: фото лічильника») водіям проєкту
export const remindMonthly = onSchedule({ schedule: '0 6 * * *', timeZone: TZ }, async () => {
  const today = warsawKey(Date.now());
  const events = (await db.collection('events').where('repeat', '==', 'month').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  if (!events.length) return;
  const [projects, users] = await Promise.all([all('projects'), all('users')]);
  for (const m of monthlyReminders(events, projects, users, today)) await send(m);
});

// Щопівгодини — «впиши кілометраж», якщо зміна йде годину, а показника за сьогодні немає;
// і «Ти ще на зміні?», якщо зміна йде 10 (12) годин
export const remindKm = onSchedule({ schedule: 'every 30 minutes', timeZone: TZ }, async () => {
  const now = Date.now();
  const shifts = (await db.collection('shifts').where('end', '==', null).get()).docs.map((d) => d.data());
  for (const m of longShiftReminders(shifts, now)) await send(m);
  const fresh = shifts.filter((s) => s.start >= now - 90 * 60000 && s.start < now - 60 * 60000);
  if (!fresh.length) return;
  const odo = new Set();
  for (const s of fresh) {
    const key = warsawKey(s.start);
    if ((await db.collection('mileage').doc(`odo_${s.uid}_${key}`).get()).exists) odo.add(`${s.uid}|${key}`);
  }
  for (const m of kmReminders(fresh, (uid, key) => odo.has(`${uid}|${key}`), now)) await send(m);
});

// ---------- Статус машини (див. functions/carstatus.js) ----------
// Кому про машину: адміністратори й керівники її проєкту
async function carBosses(car) {
  const managers = (await db.collection('users').where('role', '==', 'manager').get()).docs.map((d) => d.id);
  const leads = car?.project ? ((await db.collection('projects').doc(car.project).get()).get('leads') || []) : [];
  return { managers, leads };
}

// Статус змінився → запис в історію; зламали чи віддали — сповіщення
export const onCarWritten = onDocumentWritten('cars/{id}', async (e) => {
  const before = e.data.before.exists ? e.data.before.data() : null;
  const after = e.data.after.exists ? e.data.after.data() : null;
  const entry = logEntry(before, after);
  if (!entry) return;
  await e.data.after.ref.collection('log').add(entry);
  const { managers, leads } = await carBosses(after);
  const uids = alertUids(before, after, managers, leads);
  if (uids.length) await send(carStatePush({ id: e.params.id, ...after }, uids));
});

// Водій: «Машина зламалась» (сам статус машини водій не змінює — лише так)
export const reportCar = onCall({ maxInstances: 3 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const { car: id, note } = req.data || {};
  if (typeof id !== 'string' || !id || id.length > 64 || id.includes('/')) throw new HttpsError('invalid-argument', 'car');
  if (note != null && (typeof note !== 'string' || note.length > 500)) throw new HttpsError('invalid-argument', 'note');
  const u = (await db.collection('users').doc(req.auth.uid).get()).data();
  if (!['driver', 'manager', 'lead'].includes(u?.role)) throw new HttpsError('permission-denied', 'not-active');
  const ref = db.collection('cars').doc(id);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'car');
  const now = Date.now();
  await ref.update({ st: brokenBy(req.auth.uid, u.name, note, now), updatedAt: now });
  logger.info('reportCar', { by: req.auth.uid, car: id });
  return { ok: true };
});

// Щоранку о 07:00 — віддані машини, які мали повернутись сьогодні
export const remindCars = onSchedule({ schedule: '0 7 * * *', timeZone: TZ }, async () => {
  const cars = (await db.collection('cars').where('st.s', '==', 'gone').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  for (const car of dueBack(cars, warsawKey(Date.now()))) {
    const { managers, leads } = await carBosses(car);
    await send(carReturnPush(car, [...new Set([...managers, ...leads])]));
  }
});

// Щонеділі о 03:00 — резервна копія всієї бази (JSON) у Cloud Storage: backups/РРРР-ММ-ДД.json, останні 12
const BACKUP = ['users', 'shifts', 'mileage', 'odoPhotos', 'projects', 'events', 'notices', 'cars', 'holidays', 'monthlyDone', 'settings'];
export const weeklyBackup = onSchedule({ schedule: '0 3 * * 0', timeZone: TZ, memory: '512MiB', timeoutSeconds: 300 }, async () => {
  const data = {};
  for (const c of BACKUP) data[c] = await all(c);
  // Сховище — явно (створене 07.12.2026, europe-central2); STORAGE_BUCKET — якщо колись зміниться
  const bucket = getStorage().bucket(process.env.STORAGE_BUCKET || 'driver-aps.firebasestorage.app');
  const name = `backups/${warsawKey(Date.now())}.json`;
  await bucket.file(name).save(JSON.stringify({ at: Date.now(), data }), { contentType: 'application/json', resumable: false });
  const [files] = await bucket.getFiles({ prefix: 'backups/' });
  const old = files.map((f) => f.name).filter((n) => n.endsWith('.json')).sort().slice(0, -12);
  await Promise.all(old.map((n) => bucket.file(n).delete().catch(() => {})));
  logger.info('backup', { name, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) });
});

// ---------- Новий обліковий запис (лише через сервер) ----------
// Адміністратор чи керівник проєкту додає людину: сервер перевіряє, хто просить, створює вхід
// і профіль. Тоді публічну реєстрацію в Firebase можна вимкнути — сторонні не створять собі запис.
// Без пароля — запрошення: повертається одноразовий токен для посилання …/#i=ТОКЕН.
export const createAccount = onCall({ maxInstances: 3 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const caller = (await db.collection('users').doc(req.auth.uid).get()).data();
  const r = checkAccount(caller, req.auth.uid, req.data);
  if (r.error) throw new HttpsError(r.error, r.reason);
  let user;
  try {
    // Запрошення — вхід без пароля (увійти не можна, доки людина не придумає свій за посиланням)
    user = await getAuth().createUser({ email: r.email, displayName: r.name, ...(r.password ? { password: r.password } : {}) });
  } catch (e) {
    if (e?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'email-already-in-use');
    if (e?.code === 'auth/invalid-password') throw new HttpsError('invalid-argument', 'weak-password');
    if (e?.code === 'auth/invalid-email') throw new HttpsError('invalid-argument', 'email');
    throw e;
  }
  await db.collection('users').doc(user.uid).set(r.profile);
  logger.info('createAccount', { by: req.auth.uid, role: r.profile.role, kind: r.profile.kind || '', invite: r.invite });
  if (!r.invite) return { uid: user.uid };
  const token = await makeInvite(user.uid, req.auth.uid, caller.name);
  return { uid: user.uid, token, login: r.email };
});

// ---------- Запрошення посиланням ----------
// invites/{sha256(токен)} { uid, by, byName, createdAt, expiresAt, usedAt } — читає й пише лише сервер.
// Нове посилання робить попередні цієї людини недійсними.
async function makeInvite(uid, by, byName) {
  const now = Date.now();
  const token = newToken();
  const old = await db.collection('invites').where('uid', '==', uid).get();
  const batch = db.batch();
  for (const d of old.docs) batch.delete(d.ref);
  batch.set(db.collection('invites').doc(tokenHash(token)), { uid, by, byName: String(byName || '').slice(0, 60), createdAt: now, expiresAt: inviteExpiry(now), usedAt: null });
  batch.update(db.collection('users').doc(uid), { inviteAt: now, inviteExp: inviteExpiry(now) });
  await batch.commit();
  return token;
}

// Хто просить (адміністратор / керівник проєкту) і чи можна йому до цієї людини
async function bossFor(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const uid = req.data?.uid;
  if (typeof uid !== 'string' || !uid || uid.length > 128) throw new HttpsError('invalid-argument', 'uid');
  const [c, t] = await Promise.all([db.collection('users').doc(req.auth.uid).get(), db.collection('users').doc(uid).get()]);
  if (!t.exists) throw new HttpsError('not-found', 'user');
  if (!canInvite(c.data(), req.auth.uid, t.data())) throw new HttpsError('permission-denied', 'not-yours');
  return { caller: c.data(), uid, target: t.data() };
}

// Нове посилання (ще раз / прострочене / забув пароль)
export const renewInvite = onCall({ maxInstances: 3 }, async (req) => {
  const { caller, uid, target } = await bossFor(req);
  const token = await makeInvite(uid, req.auth.uid, caller.name);
  logger.info('renewInvite', { by: req.auth.uid, uid });
  return { token, login: target.email || '', name: target.name || '' };
});

// Скасувати запрошення людини, яка так і не увійшла: видалити її вхід і профіль, прибрати з проєктів
export const cancelInvite = onCall({ maxInstances: 3 }, async (req) => {
  const { uid, target } = await bossFor(req);
  if (target.joinedAt) throw new HttpsError('failed-precondition', 'already-joined');
  const has = await db.collection('shifts').where('uid', '==', uid).limit(1).get();
  if (!has.empty) throw new HttpsError('failed-precondition', 'has-shifts');
  const batch = db.batch();
  for (const d of (await db.collection('invites').where('uid', '==', uid).get()).docs) batch.delete(d.ref);
  for (const f of ['members', 'emps', 'hr', 'leads']) {
    for (const p of (await db.collection('projects').where(f, 'array-contains', uid).get()).docs) {
      batch.update(p.ref, { [f]: FieldValue.arrayRemove(uid), [`names.${uid}`]: FieldValue.delete() });
    }
  }
  batch.delete(db.collection('users').doc(uid));
  await batch.commit();
  await getAuth().deleteUser(uid).catch((e) => { if (e?.code !== 'auth/user-not-found') throw e; });
  logger.info('cancelInvite', { by: req.auth.uid, uid });
  return { ok: true };
});

// ---------- Видалити людину з апки (зміни й кілометраж лишаються у звітах) ----------
// Вхід стирається — при вході «Невірний email або пароль»; людина зникає зі списків, проєктів, машин
// і завдань; у users/{uid} лишається запис role: 'deleted' з іменем (див. functions/people.js).
// Запис лишаємо завжди: відкрита в людини апка бачить 'deleted' і виходить (а не створює собі профіль знову).
async function removeAllowed(req, wantDeleted) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const uid = req.data?.uid;
  if (typeof uid !== 'string' || !uid || uid.length > 128) throw new HttpsError('invalid-argument', 'uid');
  const [c, t] = await Promise.all([db.collection('users').doc(req.auth.uid).get(), db.collection('users').doc(uid).get()]);
  const why = canRemove(c.data(), req.auth.uid, t.data(), uid);
  if (why === 'not-found') throw new HttpsError('not-found', 'user');
  if (why) throw new HttpsError('permission-denied', why);
  if ((t.get('role') === 'deleted') !== wantDeleted) throw new HttpsError('failed-precondition', wantDeleted ? 'not-deleted' : 'already-deleted');
  return { caller: c.data(), uid, target: t.data(), ref: t.ref };
}

export const deletePerson = onCall({ maxInstances: 3 }, async (req) => {
  const { caller, uid, ref } = await removeAllowed(req, false);
  const now = Date.now();
  const by = { uid: req.auth.uid, name: caller.name };
  const del = FieldValue.delete();
  const open = await db.collection('shifts').where('uid', '==', uid).where('end', '==', null).get();
  const batch = db.batch();
  // Зміна ще йде — закінчити зараз (з позначкою, хто)
  for (const s of open.docs) batch.update(s.ref, closedShift(s.data(), now, by));
  const was = []; // проєкти, де людина працювала (для звітів проєкту)
  for (const f of ['members', 'emps', 'hr', 'leads']) {
    for (const p of (await db.collection('projects').where(f, 'array-contains', uid).get()).docs) {
      batch.update(p.ref, { [f]: FieldValue.arrayRemove(uid), [`names.${uid}`]: del, updatedAt: now });
      was.push(p.id);
    }
  }
  for (const c of (await db.collection('cars').where('driver', '==', uid).get()).docs) batch.update(c.ref, { driver: null, driverName: '', updatedAt: now });
  for (const c of (await db.collection('cars').where('access', 'array-contains', uid).get()).docs) batch.update(c.ref, { access: FieldValue.arrayRemove(uid), updatedAt: now });
  // Узяті ним і ще не виконані завдання — знову вільні
  for (const e of (await db.collection('events').where('driver', '==', uid).get()).docs) {
    if (['taken', 'onway'].includes(e.get('status'))) batch.update(e.ref, { status: 'open', driver: null, driverName: del, takenAt: del, startedAt: del, updatedAt: now });
  }
  // Її вихідні в майбутньому — прибрати з календаря (минулі лишаються в історії)
  const today = warsawKey(now), yesterday = warsawKey(now - 24 * 3600e3);
  for (const e of (await db.collection('events').where('by', '==', uid).get()).docs) {
    const d = e.data();
    if (!d.off) continue;
    if (d.date >= today) batch.delete(e.ref);
    else if ((d.dateTo || '') >= today) batch.update(e.ref, yesterday > d.date ? { dateTo: yesterday, updatedAt: now } : { dateTo: del, updatedAt: now });
  }
  for (const d of (await ref.collection('push').get()).docs) batch.delete(d.ref); // сповіщень більше не буде
  for (const d of (await db.collection('invites').where('uid', '==', uid).get()).docs) batch.delete(d.ref);
  batch.update(ref, gonePatch(now, by, del, was));
  await batch.commit();
  await getAuth().deleteUser(uid).catch((e) => { if (e?.code !== 'auth/user-not-found') throw e; });
  logger.info('deletePerson', { by: req.auth.uid, uid, ended: open.size });
  return { ok: true, ended: open.size };
});

// Повернути видалену людину: той самий запис (історія на місці), новий вхід — за новим посиланням
export const restorePerson = onCall({ maxInstances: 3 }, async (req) => {
  const { caller, uid, target, ref } = await removeAllowed(req, true);
  if (!target.email) throw new HttpsError('failed-precondition', 'no-email');
  try {
    await getAuth().createUser({ uid, email: target.email, ...(target.name ? { displayName: target.name } : {}) });
  } catch (e) {
    if (e?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'email-already-in-use');
    if (e?.code !== 'auth/uid-already-exists') throw e;
  }
  await ref.update(backPatch(target, FieldValue.delete()));
  const token = await makeInvite(uid, req.auth.uid, caller.name);
  logger.info('restorePerson', { by: req.auth.uid, uid });
  return { token, login: target.email, name: target.name || '' };
});

// Тип людини: водій ↔ працівник — і одразу в усіх проєктах (водій — у members, працівник — у emps)
export const setPersonKind = onCall({ maxInstances: 3 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const { uid, kind } = req.data || {};
  if (typeof uid !== 'string' || !uid || uid.length > 128) throw new HttpsError('invalid-argument', 'uid');
  const [c, t] = await Promise.all([db.collection('users').doc(req.auth.uid).get(), db.collection('users').doc(uid).get()]);
  const why = canSetKind(c.data(), req.auth.uid, t.data(), uid, kind);
  if (why === 'not-found') throw new HttpsError('not-found', 'user');
  if (why === 'kind') throw new HttpsError('invalid-argument', 'kind');
  if (why) throw new HttpsError('permission-denied', why);
  const now = Date.now();
  const batch = db.batch();
  batch.update(t.ref, { kind: kind === 'emp' ? 'emp' : FieldValue.delete() });
  for (const m of kindMoves(await all('projects'), uid, kind)) {
    batch.update(db.collection('projects').doc(m.id), { members: m.members, emps: m.emps, updatedAt: now });
  }
  await batch.commit();
  logger.info('setPersonKind', { by: req.auth.uid, uid, kind });
  return { ok: true };
});

// Людина відкрила посилання (ще без входу): чиє запрошення, її логін, фірма (для тексту «Твої дані»)
export const inviteInfo = onCall({ maxInstances: 3 }, async (req) => {
  const token = req.data?.token;
  if (!tokenOk(token)) return { state: 'bad' };
  const snap = await db.collection('invites').doc(tokenHash(token)).get();
  const inv = snap.exists ? snap.data() : null;
  const state = inviteState(inv);
  if (state === 'bad') return { state };
  const [u, company, proj] = await Promise.all([
    db.collection('users').doc(inv.uid).get(),
    db.collection('settings').doc('company').get(),
    db.collection('projects').where('members', 'array-contains', inv.uid).limit(1).get(),
  ]);
  const user = u.data() || {};
  let project = proj.docs[0]?.get('name') || '';
  if (!project) project = (await db.collection('projects').where('emps', 'array-contains', inv.uid).limit(1).get()).docs[0]?.get('name') || '';
  const firm = company.get('firm') || null;
  return { state, name: user.name || '', login: user.email || '', byName: inv.byName || '', project, firm };
});

// Людина придумала пароль і ознайомилась із «Твої дані»: пароль — у вхід, запрошення використано
export const acceptInvite = onCall({ maxInstances: 3 }, async (req) => {
  const { token, password, privacy } = req.data || {};
  if (!tokenOk(token)) throw new HttpsError('invalid-argument', 'bad');
  if (weakPassword(password)) throw new HttpsError('invalid-argument', 'weak-password');
  if (!privacyOk(privacy)) throw new HttpsError('invalid-argument', 'privacy');
  const ref = db.collection('invites').doc(tokenHash(token));
  // Один раз: позначаємо використаним у транзакції (два натискання не спрацюють двічі)
  const inv = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const d = s.exists ? s.data() : null;
    const st = inviteState(d);
    if (st !== 'ok') throw new HttpsError('failed-precondition', st);
    tx.update(ref, { usedAt: Date.now() });
    return d;
  });
  let user;
  try {
    user = await getAuth().updateUser(inv.uid, { password });
  } catch (e) {
    await ref.update({ usedAt: null }).catch(() => {}); // не вдалося — посилання ще працює
    if (e?.code === 'auth/invalid-password') throw new HttpsError('invalid-argument', 'weak-password');
    throw e;
  }
  const now = Date.now();
  const u = await db.collection('users').doc(inv.uid).get();
  await u.ref.update({
    ...(u.get('joinedAt') ? {} : { joinedAt: now }),
    privacyAt: now, privacyVer: privacy,
    inviteAt: FieldValue.delete(), inviteExp: FieldValue.delete(), mustChange: FieldValue.delete(),
  });
  logger.info('acceptInvite', { uid: inv.uid });
  return { login: user.email };
});
