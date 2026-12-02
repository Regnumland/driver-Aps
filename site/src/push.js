// Пуш-сповіщення: кнопка в «Налаштуваннях» і порада на головному екрані.
// iPhone: працює лише з апки, встановленої на екран «Додому» (iOS 16.4+).
import * as cloud from './cloud.js';
import { isInstalled } from './install.js';
import { T } from './i18n.js';

const $ = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const ASK_KEY = 'driver-push-ask'; // «Не зараз» — сховати пораду на 7 днів

let uid = null, supported = false, me = null;

export async function startPush(profile) {
  uid = profile.uid;
  me = profile;
  supported = await cloud.pushSupported();
  render();
}
export function stopPush() { uid = null; $('pushAsk').hidden = true; $('sPush').hidden = true; }

function askHidden() {
  try { return Date.now() - Number(localStorage.getItem(ASK_KEY) || 0) < 7 * 86400000; } catch { return false; }
}

function render() {
  if (!uid) return;
  const on = cloud.pushOnHere();
  const iosNotInstalled = isIOS && !isInstalled();
  const denied = 'Notification' in window && Notification.permission === 'denied';
  $('sPush').hidden = false;
  $('sPushBtn').hidden = !supported && !iosNotInstalled;
  $('sPushBtn').textContent = on ? T('Вимкнути на цьому телефоні') : T('Увімкнути сповіщення');
  $('sPushBtn').className = 'btn ' + (on ? '' : 'start');
  $('sPushBtn').disabled = iosNotInstalled || (denied && !on);
  $('sPushTest').hidden = !on;
  $('sPushText').textContent = on
    ? T('✓ Увімкнено: оголошення, «Потрібен водій» і кроки завдань приходять одразу, навіть коли апка закрита.')
    : iosNotInstalled ? T('На iPhone сповіщення працюють лише з апки на екрані «Додому». Встанови апку (вище) і відкрий її з іконки.')
      : denied ? T('Сповіщення заборонені в налаштуваннях телефона/браузера для цього сайту. Дозволь їх там і повернись сюди.')
        : supported ? T('Оголошення, «Потрібен водій» і кроки завдань приходитимуть одразу, навіть коли апка закрита.')
          : T('Цей браузер не підтримує сповіщення. Спробуй Chrome або встанови апку.');
  // Які види сповіщень показувати цій людині
  const driver = me.role === 'driver' && !me.kind;
  const worker = ['driver', 'manager', 'lead'].includes(me.role); // ті, хто має «Мій час» і кілометраж
  const show = { notice: true, task: driver, remind: driver, km: worker, long: worker, step: ['manager', 'hr', 'lead'].includes(me.role), pending: me.role === 'manager', off: me.kind !== 'emp' };
  const prefs = me.pushPrefs || {};
  for (const row of $('sPushKinds').querySelectorAll('[data-kind]')) {
    row.hidden = !show[row.dataset.kind];
    row.querySelector('input').checked = prefs[row.dataset.kind] !== false;
  }
  $('sPushKinds').classList.toggle('off', !on);
  // Порада на головному екрані
  $('pushAsk').hidden = on || denied || askHidden() || !(supported || iosNotInstalled);
  if (iosNotInstalled) $('pushAskText').textContent = T('На iPhone спершу встанови апку на екран «Додому» (Налаштування → «Встановити апку»), тоді сповіщення приходитимуть одразу.');
  $('pushAskOn').hidden = iosNotInstalled;
}

async function toggle(fromAsk) {
  if (!uid) return;
  const msg = (t, ok) => { $('sPushMsg').textContent = t; $('sPushMsg').className = 'msg ' + (ok ? 'ok' : 'err'); };
  try {
    if (cloud.pushOnHere() && !fromAsk) {
      await cloud.disablePush(uid);
      msg(T('Сповіщення на цьому телефоні вимкнено.'), true);
    } else {
      msg(T('Зачекай…'), true);
      const r = await cloud.enablePush(uid);
      msg(r === 'on' ? T('✓ Сповіщення увімкнено.') : r === 'denied' ? T('Дозвіл не надано. Його можна дати в налаштуваннях телефона.') : T('Цей пристрій не підтримує сповіщення.'), r === 'on');
    }
  } catch (e) {
    console.error(e);
    msg(T('Не вдалося: ') + (e?.message || e), false);
  }
  render();
}

$('sPushBtn').addEventListener('click', () => toggle(false));
$('sPushTest').addEventListener('click', async () => {
  const msg = (t, ok) => { $('sPushMsg').textContent = t; $('sPushMsg').className = 'msg ' + (ok ? 'ok' : 'err'); };
  try {
    // Токен міг оновитись — спершу перереєструвати пристрій, тоді тест
    await cloud.enablePush(uid);
    msg(T('Надіслано. Сповіщення має прийти за кілька секунд (можна згорнути апку). Якщо не прийшло — напиши керівнику.'), true);
  } catch (e) { msg(T('Не вдалося: ') + (e?.message || e), false); }
});
$('pushAskOn').addEventListener('click', () => toggle(true));
$('pushAskLater').addEventListener('click', () => {
  try { localStorage.setItem(ASK_KEY, String(Date.now())); } catch { /* немає доступу */ }
  $('pushAsk').hidden = true;
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

// Увімкнути / вимкнути окремий вид сповіщень — зберігається в профілі (працює на всіх пристроях)
for (const row of document.querySelectorAll('#sPushKinds [data-kind]')) {
  row.querySelector('input').addEventListener('change', async (e) => {
    if (!uid) return;
    const prefs = { ...(me.pushPrefs || {}), [row.dataset.kind]: e.target.checked };
    me.pushPrefs = prefs;
    try { await cloud.setPushPrefs(uid, prefs); } catch (err) {
      console.error(err);
      e.target.checked = !e.target.checked;
      $('sPushMsg').textContent = T('Не вдалося зберегти: ') + (err?.message || err);
      $('sPushMsg').className = 'msg err';
    }
  });
}

// Профіль оновився (напр., після швидкого старту з пам'яті телефона) — підхопити налаштування
export function updatePushProfile(p) {
  if (!uid || !p || p.uid !== uid) return;
  me = { ...me, ...p };
  render();
}
