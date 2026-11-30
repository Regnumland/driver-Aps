// Кому і що надіслати пуш-сповіщенням — чиста логіка без Firebase (tests/push-messages.test.mjs).
// Повідомлення: { uids: [uid], title, body, url, tag }. url — куди відкрити апку (…/#go={…}).
const goUrl = (go) => './#go=' + encodeURIComponent(JSON.stringify(go));
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const dateFmt = new Intl.DateTimeFormat('uk-UA', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'Europe/Warsaw' });
const dayText = (key) => { const [y, m, d] = key.split('-').map(Number); return dateFmt.format(new Date(Date.UTC(y, m - 1, d, 12))); };
const when = (e) => [dayText(e.date), e.time ? `о ${e.time}` : ''].filter(Boolean).join(' ');

// Нове оголошення → усім отримувачам
export function noticePush(n) {
  return {
    uids: (n.recipients || []).filter((u) => u !== n.by),
    title: `${n.important ? '❗ Важливе оголошення' : '📢 Оголошення'} · ${n.byName || 'керівник'}`,
    body: cut(n.text || '', 180),
    url: goUrl({ notice: n.id }),
    tag: 'notice-' + n.id,
    type: 'notice',
  };
}

// Нове завдання «Потрібен водій» → водіям проєкту (не працівникам і не автору)
export function taskCreatedPush(ev, project, users) {
  if (!ev.need || (ev.status || 'open') !== 'open' || !project) return null;
  const drivers = new Set(users.filter((u) => u.role === 'driver' && !u.kind).map((u) => u.id));
  const uids = (project.members || []).filter((u) => drivers.has(u) && u !== ev.by);
  if (!uids.length) return null;
  return {
    uids,
    title: `🚐 Потрібен водій: ${cut(ev.title, 60)}`,
    body: [when(ev), ev.people ? `${ev.people} люд.` : '', project.name, ev.byName ? `від ${ev.byName}` : ''].filter(Boolean).join(' · '),
    url: goUrl({ tab: 'calendar', date: ev.date, project: ev.project }),
    tag: 'task-' + ev.id,
    type: 'task',
  };
}

// Кроки завдання (взяв / забрав людей / виконав / відмовився) → тому, хто створив завдання
const STEP = {
  taken: (n) => `✅ ${n} взяв(ла) завдання`,
  onway: (n) => `🚐 ${n} забрав(ла) людей — у дорозі`,
  done: (n) => `✔️ ${n} виконав(ла) завдання`,
  open: (n) => `↩️ ${n} відмовився(лась) від завдання`,
};
export function taskStepPush(before, after) {
  const was = before.status || 'open', now = after.status || 'open';
  if (!after.need || was === now || !STEP[now]) return null;
  const driverName = after.driverName || before.driverName || 'Водій';
  const driverId = after.driver || before.driver;
  if (!after.by || after.by === driverId) return null;
  return {
    uids: [after.by],
    title: STEP[now](driverName),
    body: `${cut(after.title, 80)} · ${when(after)}`,
    url: goUrl({ tab: 'calendar', date: after.date, project: after.project }),
    tag: 'task-' + after.id,
    type: 'step',
  };
}

// Новий користувач чекає підтвердження → керівникам
export function pendingUserPush(user, managers) {
  if (user.role !== 'pending' || !managers.length) return null;
  return {
    uids: managers,
    title: '👤 Новий користувач чекає підтвердження',
    body: [user.name, user.email].filter(Boolean).join(' · '),
    url: goUrl({ tab: 'manager' }),
    tag: 'pending-' + user.id,
    type: 'pending',
  };
}

// Чи хоче людина цей вид сповіщень (users/{uid}.pushPrefs; немає налаштування — так)
export const wants = (user, type) => !(user && user.pushPrefs && user.pushPrefs[type] === false);
