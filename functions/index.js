// Серверна частина Driver-Aps: пуш-сповіщення (Firebase Cloud Messaging).
// Слухає зміни в базі й розсилає повідомлення на пристрої з users/{uid}/push/*.
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { checkAccount } from './accounts.js';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { leadsFor, touchedBy, dayOffPush, noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants, tomorrowReminders, monthlyReminders, kmReminders, longShiftReminders, warsawKey, testPush, pushData, holidayPush, holidayReminders, payReminders } from './messages.js';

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
    if (!snap.exists) continue;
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

// Щонеділі о 03:00 — резервна копія всієї бази (JSON) у Cloud Storage: backups/РРРР-ММ-ДД.json, останні 12
const BACKUP = ['users', 'shifts', 'mileage', 'projects', 'events', 'notices', 'cars', 'holidays', 'monthlyDone', 'settings'];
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
export const createAccount = onCall({ maxInstances: 3 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'login');
  const caller = (await db.collection('users').doc(req.auth.uid).get()).data();
  const r = checkAccount(caller, req.auth.uid, req.data);
  if (r.error) throw new HttpsError(r.error, r.reason);
  let user;
  try {
    user = await getAuth().createUser({ email: r.email, password: r.password, displayName: r.name });
  } catch (e) {
    if (e?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'email-already-in-use');
    if (e?.code === 'auth/invalid-password') throw new HttpsError('invalid-argument', 'weak-password');
    if (e?.code === 'auth/invalid-email') throw new HttpsError('invalid-argument', 'email');
    throw e;
  }
  await db.collection('users').doc(user.uid).set(r.profile);
  logger.info('createAccount', { by: req.auth.uid, role: r.profile.role, kind: r.profile.kind || '' });
  return { uid: user.uid };
});
