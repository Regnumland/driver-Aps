// Firebase: вхід, профіль користувача і зміни у Firestore.
//
// Колекції:
//   users/{uid}   { name, email, role: 'pending' | 'driver' | 'disabled' | 'manager', createdAt }
//   shifts/{id}   { uid, driverName, start, end|null, breaks: [{start, end|null}], note, segs?, updatedAt }
//                 segs — види роботи зміни (моменти перемикання), див. work-calc.js
// Час — у мілісекундах. Реєстрації немає: людей додає керівник запрошенням (createPerson → посилання).
// Хто увійшов без профілю, отримує роль 'pending' і чекає підтвердження керівника.
// Першу роль 'manager' призначають вручну в Firebase Console.
import { firebaseConfig } from './firebase-config.js';
import { T, LANG } from './i18n.js';

const params = new URLSearchParams(location.search);
// Локальна розробка з емулятором: http://localhost:5173/?emulator
const useEmulator = ['localhost', '127.0.0.1'].includes(location.hostname) && params.has('emulator');

const config = useEmulator
  ? { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-driver-aps', appId: 'demo' }
  : firebaseConfig;

export const cloudEnabled = !!config;

let fb, auth, db;

let readyResolve;
const ready = new Promise((r) => { readyResolve = r; });
// Чекати, поки Firebase завантажиться (для дій, які користувач може натиснути одразу після старту)
export const whenReady = () => ready;

let fbApp = null;
export async function initCloud() {
  fb = await import('../vendor/firebase.js');
  const app = fb.initializeApp(config);
  fbApp = app;
  // Без модуля входу через Google/перенаправлень (getAuth його підключає й чекає на нього при старті)
  auth = fb.initializeAuth(app, {
    persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence, fb.browserSessionPersistence],
  });
  // Локальний кеш: зміни зберігаються без інтернету і відправляються, коли зв'язок повернеться
  db = fb.initializeFirestore(app, {
    localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }),
  });
  if (useEmulator) {
    fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fb.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  readyResolve();
}

// ---------- Вхід ----------

// cb(profile | null); profile = { uid, name, email, role }
// Профіль відстежується наживо: коли керівник підтвердить або закриє доступ,
// cb викликається знову (лише при зміні ролі).
let stopProfile = null;
export function onUser(cb) {
  return fb.onAuthStateChanged(auth, (user) => {
    stopProfile?.();
    stopProfile = null;
    if (!user) return cb(null);
    const fallback = { uid: user.uid, name: user.displayName || user.email, email: user.email, role: 'pending' };
    let lastRole = null;
    let creating = false;
    // Профіль одразу з пам'яті телефона (без очікування сервера); сервер підтвердить у фоні.
    // Якщо за 10 с відповіді немає зовсім (перший вхід без інтернету) — показуємо помилку.
    const slow = setTimeout(() => { if (lastRole === null) cb({ ...fallback, error: new Error('offline') }); }, 10000);
    stopProfile = fb.onSnapshot(fb.doc(db, 'users', user.uid), (snap) => {
      if (!snap.exists()) {
        // Профілю ще немає: створюємо «очікує підтвердження», але лише коли сервер це підтвердив
        if (snap.metadata.fromCache || creating) return;
        creating = true;
        createProfile(user).catch((e) => { console.error(e); cb({ ...fallback, error: e }); });
        return;
      }
      clearTimeout(slow);
      const p = { uid: user.uid, ...snap.data() };
      const key = `${p.role}|${p.kind || ''}|${p.name}|${(p.photo || '').length}|${(p.photo || '').slice(-24)}`;
      if (key === lastRole) return;
      lastRole = key;
      cb(p);
    }, (e) => {
      clearTimeout(slow);
      // Після виходу слухач теж отримує помилку доступу — її ігноруємо
      if (auth.currentUser?.uid === user.uid) cb({ ...fallback, error: e });
    });
  });
}

function createProfile(user) {
  return fb.setDoc(fb.doc(db, 'users', user.uid), {
    name: (user.displayName || (user.email || '').split('@')[0] || T('Водій')).slice(0, 60),
    email: user.email || '',
    role: 'pending',
    createdAt: Date.now(),
    lang: LANG,
  });
}

export async function signIn(email, password, remember = true) {
  await fb.setPersistence(auth, remember ? fb.browserLocalPersistence : fb.browserSessionPersistence);
  return fb.signInWithEmailAndPassword(auth, email, password);
}
export const resetPassword = (email) => fb.sendPasswordResetEmail(auth, email);

// ---------- Налаштування профілю ----------
export async function updateMyName(uid, name) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { name });
}

// Firebase вимагає недавнього входу — спершу перевіряємо поточний пароль
export async function changePassword(current, next) {
  await ready;
  const u = auth.currentUser;
  if (!u) throw new Error(T('Не виконано вхід'));
  await fb.reauthenticateWithCredential(u, fb.EmailAuthProvider.credential(u.email, current));
  await fb.updatePassword(u, next);
}
export const logout = () => fb.signOut(auth);

// Чи всі зміни вже на сервері (чекаємо до ms; без інтернету — ні)
export async function syncedWithin(ms = 4000) {
  await ready;
  return Promise.race([fb.waitForPendingWrites(db).then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);
}

// Безпечний вихід: телефон більше не отримує сповіщень цієї людини, а копію бази й особисті дані
// стерто з пристрою (спільний телефон — наступна людина нічого не побачить). Тема, мова, «запам'ятати email» лишаються.
const KEEP = ['driver-prefs', 'driver-lang', 'driver-last-email', 'driver-shifts-v1', 'driver-mileage-v1'];
export async function secureLogout() {
  await ready;
  const uid = auth.currentUser?.uid;
  if (uid) await Promise.race([disablePush(uid), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
  await fb.signOut(auth).catch(() => {});
  try {
    await fb.terminate(db);
    await fb.clearIndexedDbPersistence(db);
  } catch (e) { console.warn('кеш бази не стерто', e); }
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('driver-') && !KEEP.includes(k)) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch { /* немає доступу */ }
  location.reload();
}

// Свій пароль уже придумано — більше не просити
export async function clearMustChange(uid) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { mustChange: fb.deleteField() });
}

// ---------- Керівник: водії ----------

// Серверні функції (europe-central2); з емулятором — локальні
let fnsInst = null;
function fns() {
  if (!fnsInst) {
    fnsInst = fb.getFunctions(fbApp, 'europe-central2');
    if (useEmulator) fb.connectFunctionsEmulator(fnsInst, '127.0.0.1', 5001);
  }
  return fnsInst;
}
const call = async (name, data) => { await ready; return (await fb.httpsCallable(fns(), name, { timeout: 20000 })(data)).data; };

// Додати людину запрошенням: сервер перевіряє, хто просить, створює вхід за email (без пароля) і посилання.
// role: 'driver', 'emp' (працівник на своєму авто), 'hr' (кадри), 'lead'. → { uid, token, login }
export const createPerson = (name, email, role = 'driver') => call('createAccount', { name, email, role });
// Нове посилання (ще раз / прострочене / забув пароль) → { token, login, name }
export const renewInvite = (uid) => call('renewInvite', { uid });
// Скасувати запрошення того, хто так і не увійшов (вхід і профіль видаляються)
export const cancelInvite = (uid) => call('cancelInvite', { uid });
// Людина відкрила посилання (ще без входу) → { state: 'ok'|'used'|'expired'|'bad', name, login, byName, project, firm }
export const inviteInfo = (token) => call('inviteInfo', { token });
// Придумала пароль і ознайомилась із «Твої дані» → { login } (email для входу)
export const acceptInvite = (token, password, privacy) => call('acceptInvite', { token, password, privacy });
// Видалити людину з апки: вхід стирається, зі списків і проєктів зникає, зміни й кілометраж лишаються → { ok, ended }
export const deletePerson = (uid) => call('deletePerson', { uid });
// Повернути видалену: той самий запис (історія на місці), нове посилання для входу → { token, login, name }
export const restorePerson = (uid) => call('restorePerson', { uid });
// Тип людини: '' — водій, 'emp' — працівник; сервер переносить її в усіх проєктах одразу
export const setPersonKind = (uid, kind) => call('setPersonKind', { uid, kind });

// Помилки запрошень — зрозумілим текстом
export function inviteError(e) {
  const r = String(e?.message || '').replace(/\s*\[\d+\]$/, ''); // «phone-already-in-use [409]» → без коду
  const map = {
    'functions/already-exists': T('Обліковий запис з таким email уже існує.'),
    'functions/permission-denied': T('Немає прав для цієї людини.'),
    'functions/unauthenticated': T('Увійди ще раз.'),
    'functions/not-found': T('Такої людини вже немає.'),
    'functions/unavailable': T('Немає зв\'язку з сервером. Спробуй пізніше.'),
    'functions/deadline-exceeded': T('Немає зв\'язку з сервером. Спробуй пізніше.'),
    'functions/internal': T('Сервер зараз недоступний. Спробуй трохи пізніше.'),
  };
  if (e?.code === 'functions/permission-denied') {
    return { 'other-lead': T('Людина працює й у проєкті іншого керівника — видалити її може адміністратор.'),
      'lead-only-by-admin': T('Керівника проєкту видаляє адміністратор.') }[r] || map[e.code];
  }
  if (e?.code === 'functions/invalid-argument') {
    return { email: T('Перевір email.'), name: T('Введи ім\'я та прізвище.'), 'weak-password': T('Пароль — щонайменше 8 символів, з літерами й цифрами.') }[r] || T('Перевір дані.');
  }
  if (e?.code === 'functions/failed-precondition') {
    return { 'already-joined': T('Людина вже увійшла в апку — запрошення не скасувати.'), 'has-shifts': T('У людини вже є зміни — закрий їй доступ замість скасування.'),
      used: T('Посилання вже використано.'), expired: T('Посилання прострочене. Попроси керівника надіслати нове.'),
      'already-deleted': T('Людину вже видалено.'), 'not-deleted': T('Людину вже повернуто.'),
      'no-email': T('У записі немає email — запроси людину заново.') }[r] || T('Не вдалося.');
  }
  return map[e?.code] || T('Помилка: ') + (r || e);
}

// role: 'driver' (підтвердити / відновити) або 'disabled' (закрити доступ)
export async function setUserRole(uid, role) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { role });
}

export function authError(e) {
  const map = {
    'auth/invalid-email': T('Невірний формат email.'),
    'auth/missing-password': T('Введи пароль.'),
    'auth/weak-password': T('Пароль — щонайменше 8 символів, з літерами й цифрами.'),
    'auth/password-does-not-meet-requirements': T('Пароль — щонайменше 8 символів, з літерами й цифрами.'),
    'auth/email-already-in-use': T('Обліковий запис з таким email уже існує.'),
    'auth/invalid-credential': T('Невірний email або пароль.'),
    'auth/wrong-password': T('Невірний email або пароль.'),
    'auth/user-not-found': T('Невірний email або пароль.'),
    'auth/too-many-requests': T('Забагато спроб. Спробуй трохи пізніше.'),
    'auth/network-request-failed': T('Немає інтернету. Для входу потрібне з\'єднання.'),
    'auth/popup-closed-by-user': T('Вхід скасовано.'),
    'auth/configuration-not-found': T('Вхід ще не увімкнено: Firebase Console → Authentication → Get started.'),
    'auth/operation-not-allowed': T('Цей спосіб входу вимкнено: Firebase Console → Authentication → Sign-in method.'),
    'auth/unauthorized-domain': T('Цей домен не дозволено: Authentication → Settings → Authorized domains.'),
    'auth/admin-restricted-operation': T('Додавати людей зараз може лише сервер, а він недоступний. Спробуй трохи пізніше.'),
    'permission-denied': T('Немає прав додати цю людину.'),
  };
  return map[e?.code] || T('Помилка: ') + (e?.message || e);
}

// ---------- Зміни ----------

const fromDoc = (d) => ({ id: d.id, ...d.data() });

// ---------- Економія читань ----------
// Підписки беруть лише свіжі дані (не всю історію). Такі запити потребують складених індексів бази
// (site/firestore.indexes.json). Поки індекс не готовий (щойно опубліковано) — запит відмовляє
// з failed-precondition, і ми тихо переходимо на старий запит без обмеження (працює, лише дорожче).
const DAY_MS = 86400000;
export const WINDOW = { shifts: 93 * DAY_MS, mileage: 120 * DAY_MS, carKm: 40 * DAY_MS, events: 62 * DAY_MS, notices: 62 * DAY_MS };
const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function snapWithFallback(bounded, unbounded, cb, onError) {
  let stop = fb.onSnapshot(bounded, (snap) => cb(snap.docs.map(fromDoc)), (e) => {
    if (e?.code === 'failed-precondition' && unbounded) {
      console.warn('index not ready, fallback', e.message);
      stop = fb.onSnapshot(unbounded, (snap) => cb(snap.docs.map(fromDoc)), onError);
    } else onError?.(e);
  });
  return () => stop();
}

// Зміни одного водія (без складених індексів — сортуємо на клієнті)
// all: true — уся історія (сторінка водія в керівника, «Показати старіші», Excel); інакше — останні ~3 місяці
export function watchMyShifts(uid, cb, onError, { all = false } = {}) {
  const col = fb.collection(db, 'shifts');
  const full = fb.query(col, fb.where('uid', '==', uid));
  if (all) return fb.onSnapshot(full, (snap) => cb(snap.docs.map(fromDoc)), onError);
  const recent = fb.query(col, fb.where('uid', '==', uid), fb.where('start', '>=', Date.now() - WINDOW.shifts));
  return snapWithFallback(recent, full, cb, onError);
}

// Для керівника: усі зміни, що почалися в [from, to)
// Хто зараз увійшов: адміністратор бачить усіх; керівник проєкту — лише людей своїх проєктів
// (users/{uid}.leads), тому його запити йдуть по кожній людині окремо (так дозволяють правила бази).
let scope = { uid: null, role: null };
export function setScope(p) { scope = { uid: p?.uid || null, role: p?.role || null }; }
const isLead = () => scope.role === 'lead';

// Записи (зміни / кілометраж) усіх «моїх» людей: по запиту uid == … на кожну.
// Людину беремо лише після того, як її профіль збережено на сервері (щойно доданий водій інакше дав би
// відмову доступу); якщо запит усе ж відмовлено — пробуємо знову з наступним оновленням списку людей.
function watchPerUser(colName, keep, cb, onError, field = null, from = null) {
  const parts = new Map(), stops = new Map();
  const emit = () => cb([...parts.values()].flat().filter(keep));
  const stopUsers = watchWhenReady(() => fb.onSnapshot(
    fb.query(fb.collection(db, 'users'), fb.where('leads', 'array-contains', scope.uid)),
    { includeMetadataChanges: true },
    (usnap) => {
      const ids = new Set(usnap.docs.filter((d) => !d.metadata.hasPendingWrites).map((d) => d.id));
      for (const [id, s] of stops) if (!ids.has(id)) { s(); stops.delete(id); parts.delete(id); }
      for (const id of ids) {
        if (stops.has(id)) continue;
        const col = fb.collection(db, colName);
        const full = fb.query(col, fb.where('uid', '==', id));
        const q = field ? fb.query(col, fb.where('uid', '==', id), fb.where(field, '>=', from)) : full;
        stops.set(id, snapWithFallback(q, full, (list) => { parts.set(id, list); emit(); },
          (e) => { console.warn(colName, id, e?.code); stops.delete(id); }));
      }
      emit();
    }, onError));
  return () => { stopUsers(); for (const s of stops.values()) s(); };
}

export function watchAllShifts(from, to, cb, onError) {
  if (isLead()) return watchPerUser('shifts', (s) => s.start >= from && s.start < to, cb, onError, 'start', from);
  const q = fb.query(fb.collection(db, 'shifts'), fb.where('start', '>=', from), fb.where('start', '<', to));
  return fb.onSnapshot(q, (snap) => cb(snap.docs.map(fromDoc)), onError);
}

// Можна викликати ще до завантаження Firebase (швидкий старт) — підпишеться, коли буде готово
export function watchUsers(cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'users');
    const q = isLead() ? fb.query(col, fb.where('leads', 'array-contains', scope.uid)) : col;
    return fb.onSnapshot(q, (snap) => cb(snap.docs.map(fromDoc)), onError);
  });
}

// Запис не чекаємо: без інтернету проміс завершиться лише після синхронізації,
// а onSnapshot покаже зміну одразу.
export function putShift(s) {
  const { id, ...data } = s;
  return fb.setDoc(fb.doc(db, 'shifts', id), { ...data, updatedAt: Date.now() });
}

export const removeShift = (id) => fb.deleteDoc(fb.doc(db, 'shifts', id));

// ---------- Кілометраж і заправки ----------
// mileage/{id} { uid, type: 'odo' | 'fuel', at, km, liters, amount, note, updatedAt }
// all: true — уся історія; інакше — останні ~4 місяці (сьогоднішній показник, попередній, місяці поруч)
export function watchMileage(uid, cb, onError, { all = false } = {}) {
  let stop = null, cancelled = false;
  ready.then(() => {
    if (cancelled) return;
    const col = fb.collection(db, 'mileage');
    const full = fb.query(col, fb.where('uid', '==', uid));
    if (all) stop = fb.onSnapshot(full, (snap) => cb(snap.docs.map(fromDoc)), onError);
    else stop = snapWithFallback(fb.query(col, fb.where('uid', '==', uid), fb.where('at', '>=', Date.now() - WINDOW.mileage)), full, cb, onError);
  });
  return () => { cancelled = true; stop?.(); };
}

// Як і зі змінами: не чекаємо сервера — onSnapshot покаже запис одразу
export async function putMileage(uid, e) {
  await ready;
  const { id, ...data } = e;
  return fb.setDoc(fb.doc(db, 'mileage', id), { ...data, uid, updatedAt: Date.now() });
}

export async function removeMileage(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'mileage', id));
}

// Для керівника: записи всіх водіїв за [from, to)
export function watchAllMileage(from, to, cb, onError) {
  if (isLead()) return watchPerUser('mileage', (e) => e.at >= from && e.at < to, cb, onError, 'at', from);
  let stop = null, cancelled = false;
  ready.then(() => {
    if (cancelled) return;
    const q = fb.query(fb.collection(db, 'mileage'), fb.where('at', '>=', from), fb.where('at', '<', to));
    stop = fb.onSnapshot(q, (snap) => cb(snap.docs.map(fromDoc)), onError);
  });
  return () => { cancelled = true; stop?.(); };
}

// ---------- Фото одометра наприкінці місяця ----------
// odoPhotos/{РРРР-ММ_carId} { month, car, plate, project, uid, driverName, km, photo, at, updatedAt }
// project — проєкт машини: адміністратор бачить усі фото, інші — лише проєктів, де вони є (projectIds),
// машин без проєкту і свої (правила бази пускають лише такі запити — див. site/firestore.rules)
export function watchOdoPhotos(month, cb, onError, projectIds = []) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'odoPhotos');
    const by = (...w) => fb.query(col, fb.where('month', '==', month), ...w);
    if (scope.role === 'manager') return fb.onSnapshot(by(), (snap) => cb(snap.docs.map(fromDoc)), onError);
    const qs = [by(fb.where('project', '==', null)), by(fb.where('uid', '==', scope.uid)),
      ...[...new Set(projectIds)].map((pid) => by(fb.where('project', '==', pid)))];
    const parts = qs.map(() => []);
    const emit = () => cb([...new Map(parts.flat().map((x) => [x.id, x])).values()]);
    const stops = qs.map((q, i) => fb.onSnapshot(q, (snap) => { parts[i] = snap.docs.map(fromDoc); emit(); }, onError));
    return () => stops.forEach((s) => s());
  });
}
export async function putOdoPhoto(entry) {
  await ready;
  const { id, ...data } = entry;
  return fb.setDoc(fb.doc(db, 'odoPhotos', id), { ...data, updatedAt: Date.now() });
}
export async function removeOdoPhoto(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'odoPhotos', id));
}

// ---------- Проєкти й календар ----------
// projects/{pid} { name, members: [uid], names: {uid: ім'я}, color, createdAt, updatedAt }
// events/{id}    { project, date: 'РРРР-ММ-ДД', time: 'ГГ:ХХ' | '', title, people|null, note, by, byName, createdAt, updatedAt }
function watchWhenReady(make) {
  let stop = null, cancelled = false;
  ready.then(() => { if (!cancelled) stop = make(); });
  return () => { cancelled = true; stop?.(); };
}

// Керівник — усі проєкти; водій — ті, де він у members; кадри — де вона в hr
export function watchProjects(uid, role, cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'projects');
    const field = { hr: 'hr', lead: 'leads' }[role] || 'members';
    const q = role === 'manager' ? col : fb.query(col, fb.where(field, 'array-contains', uid));
    return fb.onSnapshot(q, (snap) => cb(snap.docs.map(fromDoc)), onError);
  });
}

export async function putProject(p) {
  await ready;
  const { id, ...data } = p;
  return fb.setDoc(fb.doc(db, 'projects', id), { ...data, updatedAt: Date.now() });
}

// Разом із проєктом видаляються і його події
export async function removeProject(id) {
  await ready;
  const evs = await fb.getDocs(fb.query(fb.collection(db, 'events'), fb.where('project', '==', id)));
  const batch = fb.writeBatch(db);
  for (const d of evs.docs) batch.delete(d.ref);
  batch.delete(fb.doc(db, 'projects', id));
  return batch.commit();
}

// Керівник — усі події; водій — події своїх проєктів (окремий запит на кожен проєкт)
// Події: з ~2 місяців тому й далі + усі щомісячні (їхня дата — перший раз, може бути давно)
export function watchEvents(projectIds, all, cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'events');
    const since = isoDay(Date.now() - WINDOW.events);
    const parts = new Map();
    const emit = () => { const m = new Map(); for (const e of [...parts.values()].flat()) m.set(e.id, e); cb([...m.values()]); };
    const part = (key) => (list) => { parts.set(key, list); emit(); };
    const stops = [];
    if (all) {
      stops.push(snapWithFallback(fb.query(col, fb.where('date', '>=', since)), col, part('*'), onError));
      stops.push(fb.onSnapshot(fb.query(col, fb.where('repeat', '==', 'month')), (snap) => part('*m')(snap.docs.map(fromDoc)), onError));
    } else {
      for (const pid of projectIds) {
        const full = fb.query(col, fb.where('project', '==', pid));
        stops.push(snapWithFallback(fb.query(col, fb.where('project', '==', pid), fb.where('date', '>=', since)), full, part(pid), onError));
        stops.push(snapWithFallback(fb.query(col, fb.where('project', '==', pid), fb.where('repeat', '==', 'month')), null, part(pid + '*m'), onError));
      }
      if (!projectIds.length) cb([]);
    }
    return () => stops.forEach((s) => s());
  });
}

export async function putEvent(e) {
  await ready;
  const { id, ...data } = e;
  return fb.setDoc(fb.doc(db, 'events', id), { ...data, updatedAt: Date.now() });
}

// Часткова зміна події (кроки завдання: беру / в дорозі / виконано) — не чіпає решту полів
export async function patchEvent(id, patch) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'events', id), { ...patch, updatedAt: Date.now() });
}

export async function removeEvent(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'events', id));
}

// ---------- Налаштування фірми ----------
// settings/company { workTypes: [вид роботи — див. work-calc.js], updatedAt, by }
// Читають усі з доступом (водію потрібні види роботи); змінює лише адміністратор.
// cb(дані | null) — null, якщо документа ще немає (нічого не налаштовано)
export function watchCompany(cb, onError) {
  return watchWhenReady(() => fb.onSnapshot(fb.doc(db, 'settings', 'company'), (snap) => cb(snap.exists() ? snap.data() : null), onError));
}
// Дані фірми для тексту «Твої дані» (RODO): { name, address, contact }
export async function putFirm(firm, uid) {
  await ready;
  return fb.setDoc(fb.doc(db, 'settings', 'company'), { firm, updatedAt: Date.now(), by: uid }, { merge: true });
}
// Не чекаємо сервера: onSnapshot покаже зміну одразу (без інтернету — збережеться пізніше)
export async function putWorkTypes(list, uid) {
  await ready;
  return fb.setDoc(fb.doc(db, 'settings', 'company'), { workTypes: list, updatedAt: Date.now(), by: uid }, { merge: true });
}

// ---------- Особливі дні (неробочі, зарплата) ----------
// holidays/{id} — див. holiday-calc.js. Їх мало (десятки на рік) — підписка на всі.
export function watchHolidays(cb, onError) {
  return watchWhenReady(() => fb.onSnapshot(fb.collection(db, 'holidays'), (snap) => cb(snap.docs.map(fromDoc)), onError));
}
export async function putHoliday(h) {
  await ready;
  const { id, ...data } = h;
  return fb.setDoc(fb.doc(db, 'holidays', id), { ...data, updatedAt: Date.now() });
}
export async function removeHoliday(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'holidays', id));
}

// ---------- Щомісячні нагадування: хто виконав ----------
// monthlyDone/{подія_дата_uid} { event, project, date, uid, name, at }
export async function putMonthlyDone(e, date, uid, name) {
  await ready;
  return fb.setDoc(fb.doc(db, 'monthlyDone', `${e.id}_${date}_${uid}`), { event: e.id, project: e.project, date, uid, name: (name || '').slice(0, 60), at: Date.now() });
}

// Свої позначки за день (щоб «Зроблено» було видно й на іншому телефоні)
export function watchMyDone(uid, date, cb, onError) {
  return watchWhenReady(() => fb.onSnapshot(
    fb.query(fb.collection(db, 'monthlyDone'), fb.where('uid', '==', uid), fb.where('date', '==', date)),
    (snap) => cb(snap.docs.map(fromDoc)), onError));
}

// Хто виконав за день: адміністратор — усі; кадри й керівник проєкту — свої проєкти
export function watchDoneOn(date, projectIds, all, cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'monthlyDone');
    if (all) return fb.onSnapshot(fb.query(col, fb.where('date', '==', date)), (snap) => cb(snap.docs.map(fromDoc)), onError);
    const parts = new Map();
    const stops = projectIds.map((pid) => fb.onSnapshot(fb.query(col, fb.where('project', '==', pid), fb.where('date', '==', date)),
      (snap) => { parts.set(pid, snap.docs.map(fromDoc)); cb([...parts.values()].flat()); }, onError));
    if (!projectIds.length) cb([]);
    return () => stops.forEach((s) => s());
  });
}

// ---------- Оголошення ----------
// notices/{id} — див. notice-calc.js. Керівник бачить усі; інші — де вони отримувачі
// (кадри — ще й ті, що написали самі).
export function watchNotices(uid, role, cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'notices');
    const since = Date.now() - WINDOW.notices; // оголошення за ~2 місяці
    if (role === 'manager') return snapWithFallback(fb.query(col, fb.where('createdAt', '>=', since)), col, cb, onError);
    const parts = { to: [], by: [] };
    const emit = () => { const m = new Map(); for (const n of [...parts.to, ...parts.by]) m.set(n.id, n); cb([...m.values()]); };
    const q = (f, op, v) => [fb.query(col, fb.where(f, op, v), fb.where('createdAt', '>=', since)), fb.query(col, fb.where(f, op, v))];
    const stops = [snapWithFallback(...q('recipients', 'array-contains', uid), (list) => { parts.to = list; emit(); }, onError)];
    if (role === 'hr' || role === 'lead') stops.push(snapWithFallback(...q('by', '==', uid), (list) => { parts.by = list; emit(); }, onError));
    return () => stops.forEach((s) => s());
  });
}

export async function putNotice(n) {
  await ready;
  const { id, ...data } = n;
  return fb.setDoc(fb.doc(db, 'notices', id), data);
}

// «Прочитав» — отримувач змінює лише свою позначку
export async function markNoticeRead(id, uid) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'notices', id), { [`read.${uid}`]: Date.now() });
}

export async function removeNotice(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'notices', id));
}

// ---------- Фото профілю ----------
// photo — data:image/jpeg;base64,… або null (прибрати). Свій — будь-хто; чужий — керівник.
export async function setUserPhoto(uid, photo) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { photo: photo || null });
}

// ---------- Машини ----------
// cars/{id} — див. car-calc.js. Змінює лише керівник; водії бачать усі (вибирають, на якій їдуть).
export function watchCars(uid, role, cb, onError) {
  return watchWhenReady(() => {
    const col = fb.collection(db, 'cars');
    // Водій бачить усі машини — щоб вибрати, на якій їде сьогодні
    return fb.onSnapshot(col, (snap) => cb(snap.docs.map(fromDoc)), onError);
  });
}

export async function putCar(c) {
  await ready;
  const { id, ...data } = c;
  return fb.setDoc(fb.doc(db, 'cars', id), { ...data, updatedAt: Date.now() });
}

export async function removeCar(id) {
  await ready;
  return fb.deleteDoc(fb.doc(db, 'cars', id));
}

// Показники одометра машин від усіх водіїв (лише odo з машиною — без заправок і нотаток інших)
export function watchCarMileage(carIds, cb, onError) {
  return watchWhenReady(() => {
    if (!carIds.length) { cb([]); return () => {}; }
    const col = fb.collection(db, 'mileage');
    const ids = carIds.slice(0, 30);
    const full = fb.query(col, fb.where('type', '==', 'odo'), fb.where('car', 'in', ids));
    // Показники за ~40 днів (останній показник машини й пробіг між ними цього місяця)
    const recent = fb.query(col, fb.where('type', '==', 'odo'), fb.where('car', 'in', ids), fb.where('at', '>=', Date.now() - WINDOW.carKm));
    return snapWithFallback(recent, full, cb, onError);
  });
}

// Власна машина працівника: { plate, model } або null
export async function setMyCar(uid, car) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { myCar: car || null });
}

// Часткова зміна машини (напр., доступ працівників)
export async function patchCar(id, patch) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'cars', id), { ...patch, updatedAt: Date.now() });
}

// Адміністратор: водія чи працівника — у керівники проєкту (role і kind 'lead')
export async function makeLead(uid) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { role: 'lead', kind: 'lead' });
}

// ---------- Пуш-сповіщення ----------
// users/{uid}/push/{id} { token, ua, at } — куди слати сповіщення цій людині (кожен пристрій окремо).
// Розсилає серверна частина (functions/): нове оголошення, «Потрібен водій», кроки завдання тощо.
export const VAPID_KEY = 'BAhbE35PrblFoHgIa7MbYN3ZRzNadUfQAv1F71Te4Q8gBKlAdOEjGCsEcYMN40ESaY-ahounz73J5lQqQAtEkdU';

const tokenId = (t) => {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
  return 'w' + h.toString(36) + t.length.toString(36);
};

export async function pushSupported() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return false;
  await ready;
  try { return await fb.messagingSupported(); } catch { return false; }
}

// Увімкнути: дозвіл → токен пристрою → зберегти. Повертає 'on' | 'denied' | 'unsupported'
export async function enablePush(uid) {
  if (!(await pushSupported())) return 'unsupported';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  const token = await fb.getToken(fb.getMessaging(), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) return 'unsupported';
  await fb.setDoc(fb.doc(db, 'users', uid, 'push', tokenId(token)), { token, ua: navigator.userAgent.slice(0, 200), at: Date.now(), test: Date.now() });
  try { localStorage.setItem('driver-push-token', token); } catch { /* немає доступу */ }
  return 'on';
}

// Вимкнути на цьому пристрої
export async function disablePush(uid) {
  let token = null;
  try { token = localStorage.getItem('driver-push-token'); localStorage.removeItem('driver-push-token'); } catch { /* немає доступу */ }
  if (token) await fb.deleteDoc(fb.doc(db, 'users', uid, 'push', tokenId(token))).catch(() => {});
  try { await fb.deleteToken(fb.getMessaging()); } catch { /* вже немає */ }
}

export const pushOnHere = () => {
  try { return !!localStorage.getItem('driver-push-token') && Notification.permission === 'granted'; } catch { return false; }
};

// Мова користувача (пуш-сповіщення приходять нею)
export async function setUserLang(uid, lang) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { lang });
}

// Які сповіщення приходять: { notice, task, step, pending } (false — вимкнено)
export async function setPushPrefs(uid, prefs) {
  await ready;
  return fb.updateDoc(fb.doc(db, 'users', uid), { pushPrefs: prefs });
}

// Керівник: уся база одним об'єктом (резервна копія)
export async function exportAll() {
  await ready;
  const out = {};
  for (const c of ['users', 'shifts', 'mileage', 'projects', 'events', 'notices', 'cars', 'holidays', 'monthlyDone', 'settings']) {
    const snap = await fb.getDocs(fb.collection(db, c));
    out[c] = snap.docs.map(fromDoc);
  }
  return { at: Date.now(), data: out };
}

