// Серверна частина Driver-Aps: пуш-сповіщення (Firebase Cloud Messaging).
// Слухає зміни в базі й розсилає повідомлення на пристрої з users/{uid}/push/*.
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants, tomorrowReminders, kmReminders, warsawKey } from './messages.js';

// База — у Варшаві (europe-central2); функції там само
setGlobalOptions({ region: 'europe-central2', maxInstances: 3 });
initializeApp();
const db = getFirestore();

const GONE = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];

// Надіслати повідомлення всім пристроям цих людей; недійсні пристрої прибрати
async function send(msg) {
  if (!msg || !msg.uids?.length) return;
  const devices = [];
  for (const uid of [...new Set(msg.uids)]) {
    // Людина вимкнула цей вид сповіщень у «Налаштуваннях»
    const user = (await db.collection('users').doc(uid).get()).data();
    if (!wants(user, msg.type)) continue;
    const snap = await db.collection('users').doc(uid).collection('push').get();
    for (const d of snap.docs) if (d.get('token')) devices.push({ ref: d.ref, token: d.get('token') });
  }
  logger.info('push: надсилаю', { type: msg.type, title: msg.title, devices: devices.length });
  if (!devices.length) return;
  const res = await getMessaging().sendEachForMulticast({
    tokens: devices.map((d) => d.token),
    data: { title: msg.title, body: msg.body || '', url: msg.url || './', tag: msg.tag || '' },
    webpush: { headers: { Urgency: 'high', TTL: String(24 * 3600) } },
  });
  await Promise.all(res.responses.map((r, i) => (!r.success && GONE.includes(r.error?.code) ? devices[i].ref.delete() : null)));
  logger.info('push', { title: msg.title, devices: devices.length, ok: res.successCount });
}

// Нове оголошення
export const onNotice = onDocumentCreated('notices/{id}', async (e) => {
  await send(noticePush({ id: e.params.id, ...e.data.data() }));
});

// Нове завдання «Потрібен водій»
export const onEventCreated = onDocumentCreated('events/{id}', async (e) => {
  const ev = { id: e.params.id, ...e.data.data() };
  if (!ev.need) return;
  const p = await db.collection('projects').doc(ev.project).get();
  if (!p.exists) return;
  const users = (await db.collection('users').where('role', '==', 'driver').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  await send(taskCreatedPush(ev, { id: p.id, ...p.data() }, users));
});

// Кроки завдання → автору завдання
export const onEventUpdated = onDocumentUpdated('events/{id}', async (e) => {
  const id = e.params.id;
  await send(taskStepPush({ id, ...e.data.before.data() }, { id, ...e.data.after.data() }));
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

// Щовечора о 19:00 — нагадування про завтрашні завдання
export const remindTomorrow = onSchedule({ schedule: '0 19 * * *', timeZone: TZ }, async () => {
  const tomorrow = warsawKey(Date.now() + 24 * 3600e3);
  const events = (await db.collection('events').where('date', '==', tomorrow).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  if (!events.length) return;
  const [projects, users] = await Promise.all([all('projects'), all('users')]);
  for (const m of tomorrowReminders(events, projects, users, tomorrow)) await send(m);
});

// Щопівгодини — «впиши кілометраж», якщо зміна йде годину, а показника за сьогодні немає
export const remindKm = onSchedule({ schedule: 'every 30 minutes', timeZone: TZ }, async () => {
  const now = Date.now();
  const shifts = (await db.collection('shifts').where('end', '==', null).get()).docs.map((d) => d.data());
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
const BACKUP = ['users', 'shifts', 'mileage', 'projects', 'events', 'notices', 'cars'];
export const weeklyBackup = onSchedule({ schedule: '0 3 * * 0', timeZone: TZ, memory: '512MiB', timeoutSeconds: 300 }, async () => {
  const data = {};
  for (const c of BACKUP) data[c] = await all(c);
  const bucket = getStorage().bucket();
  const name = `backups/${warsawKey(Date.now())}.json`;
  await bucket.file(name).save(JSON.stringify({ at: Date.now(), data }), { contentType: 'application/json', resumable: false });
  const [files] = await bucket.getFiles({ prefix: 'backups/' });
  const old = files.map((f) => f.name).filter((n) => n.endsWith('.json')).sort().slice(0, -12);
  await Promise.all(old.map((n) => bucket.file(n).delete().catch(() => {})));
  logger.info('backup', { name, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) });
});
