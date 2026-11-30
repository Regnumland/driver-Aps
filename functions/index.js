// Серверна частина Driver-Aps: пуш-сповіщення (Firebase Cloud Messaging).
// Слухає зміни в базі й розсилає повідомлення на пристрої з users/{uid}/push/*.
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { noticePush, taskCreatedPush, taskStepPush, pendingUserPush, wants } from './messages.js';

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
