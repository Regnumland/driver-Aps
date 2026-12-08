// Перший вхід за запрошенням (…/#i=ТОКЕН): мова → свій пароль → «Твої дані» (ознайомився) → фото →
// апка на екрані й сповіщення → готово → підказки першого дня. Серверна частина — inviteInfo /
// acceptInvite (functions/index.js). Вікно лежить поверх апки, поки людина не дійде до кінця.
import * as cloud from './cloud.js';
import { passwordProblem } from './password.js';
import { photoFromFile, setAvatar } from './photo.js';
import { isInstalled, isIOS, canInstall, installApp } from './install.js';
import { showPrivacy } from './privacy.js';
import { prettyPhone } from './login-id.js';
import { iconText } from './icons.js';
import { T, LANG, LANGS, setLang } from './i18n.js';

// Версія тексту «Твої дані», з якою людина ознайомилась (зберігається в профілі)
export const PRIVACY_VER = '2026-12';
const TIPS_KEY = 'driver-first-day';
const STEPS = ['lang', 'pass', 'privacy', 'photo', 'install']; // крапки вгорі
const LANG_UK = { uk: T('Українська'), ru: T('Російська'), pl: T('Польська'), en: T('Англійська') };

const $ = (id) => document.getElementById(id);
const first = (s) => String(s || '').trim().split(/\s+/)[0] || '';
let token = null, info = null, pass = null, uid = null, photoSaved = false;

export function inviteToken(hash = location.hash) {
  const m = /#i=([A-Za-z0-9_-]{20,64})/.exec(hash || '');
  return m ? m[1] : null;
}

function step(name) {
  for (const n of document.querySelectorAll('#obView .ob-step')) n.hidden = n.dataset.step !== name;
  const k = STEPS.indexOf(name);
  $('obDots').replaceChildren(...(k < 0 ? [] : STEPS.map((_, i) => Object.assign(document.createElement('i'), { className: i < k ? 'done' : i === k ? 'on' : '' }))));
  $('obView').scrollTo(0, 0);
}

// signedInAs — ім'я того, хто вже увійшов на цьому телефоні (спершу треба вийти)
export async function startOnboard(t, { signedInAs = null } = {}) {
  if (t === token && !$('obView').hidden) return; // уже відкрито
  token = t;
  document.body.classList.add('ob-on');
  $('obView').hidden = false;
  if (signedInAs) {
    $('obWhoText').textContent = T('Зараз на цьому телефоні увійшов(-ла) {0}. Щоб прийняти запрошення, спершу треба вийти.', signedInAs);
    step('who');
    return;
  }
  await load();
}

async function load() {
  step('wait');
  try {
    info = await cloud.inviteInfo(token);
  } catch (e) {
    console.error(e);
    bad(T('Немає зв\'язку з сервером. Перевір інтернет і спробуй ще раз.'), true);
    return;
  }
  if (info.state === 'ok') { renderLangs(); step('lang'); return; }
  bad({
    expired: T('Посилання прострочене (діє 7 днів). Попроси керівника надіслати нове.'),
    used: T('За цим посиланням пароль уже придумано. Увійди своїм номером телефону (або email) і паролем.'),
  }[info.state] || T('Посилання неправильне. Перевір, чи воно скопійоване повністю, або попроси керівника надіслати нове.'));
}

function bad(text, retry = false) {
  $('obBadText').textContent = text;
  $('obRetry').hidden = !retry;
  $('obToLogin').hidden = retry;
  step('bad');
}

function close() {
  $('obView').hidden = true;
  document.body.classList.remove('ob-on');
  if (inviteToken()) history.replaceState(null, '', location.pathname + location.search);
}
$('obRetry').addEventListener('click', load);
$('obToLogin').addEventListener('click', () => {
  close();
  if (info?.login) $('aEmail').value = info.login.includes('@') ? info.login : prettyPhone(info.login);
});
// Вийти: посилання лишається в адресі — після перезапуску продовжимо вже без входу
$('obLogout').addEventListener('click', () => cloud.secureLogout());
$('obKeep').addEventListener('click', close);

// ---------- 1. Мова ----------
function renderLangs() {
  $('obLangs').replaceChildren(...LANGS.map((l) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ob-lang' + (l.id === LANG ? ' on' : '');
    b.lang = l.id;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(l.id === LANG));
    const txt = document.createElement('span');
    txt.append(l.name, Object.assign(document.createElement('small'), { textContent: LANG_UK[l.id] }));
    b.append(Object.assign(document.createElement('span'), { className: 'code', textContent: l.id }), txt);
    if (l.id === LANG) b.append(iconText(Object.assign(document.createElement('span'), { className: 'ob-tick' }), 'checkCircle', ''));
    // Інша мова — апка перезапускається цією мовою (посилання в адресі лишається)
    b.addEventListener('click', () => { if (l.id !== LANG) setLang(l.id); });
    return b;
  }));
}
$('obLangNext').addEventListener('click', showPass);

// ---------- 2. Свій пароль ----------
function showPass() {
  const by = first(info.byName);
  $('obBy').textContent = by ? T('{0} запрошує тебе', by) : T('Тебе запрошено');
  $('obByAv').textContent = (by || 'D').charAt(0).toUpperCase();
  $('obProj').textContent = info.project ? T('Проєкт «{0}»', info.project) : 'Driver-Aps';
  $('obHello').textContent = T('Привіт, {0}!', first(info.name));
  const email = String(info.login || '').includes('@');
  $('obLoginLabel').textContent = email ? T('Твій логін — email:') : T('Твій логін — номер телефону:');
  $('obLogin').textContent = email ? info.login : prettyPhone(info.login);
  $('obUser').value = info.login || ''; // менеджер паролів запам'ятає разом із логіном
  $('obPassErr').textContent = '';
  step('pass');
  $('obPass').focus();
}
for (const id of ['obPass', 'obPass2']) $(id).addEventListener('input', () => { $('obPassErr').textContent = ''; });
$('obPassForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const p1 = $('obPass').value, p2 = $('obPass2').value;
  const prob = passwordProblem(p1);
  if (prob) { $('obPassErr').textContent = prob; return; }
  if (p1 !== p2) { $('obPassErr').textContent = T('Паролі не збігаються.'); return; }
  pass = p1;
  $('obAgree').checked = false;
  $('obPrivNext').disabled = true;
  $('obAgreeErr').textContent = '';
  step('privacy');
});

// ---------- 3. Твої дані (RODO): ознайомився → пароль зберігається, вхід ----------
$('obPrivFull').addEventListener('click', () => showPrivacy(info?.firm));
$('obAgree').addEventListener('change', () => { $('obPrivNext').disabled = !$('obAgree').checked; });
$('obPrivNext').addEventListener('click', async () => {
  if (!$('obAgree').checked || !pass) return;
  $('obPrivNext').disabled = true;
  $('obAgreeErr').className = 'msg ok';
  $('obAgreeErr').textContent = T('Зберігаю…');
  try {
    const r = await cloud.acceptInvite(token, pass, PRIVACY_VER);
    history.replaceState(null, '', location.pathname + location.search); // посилання використано
    const cred = await cloud.signIn(r.login, pass, true);
    uid = cred.user.uid;
    pass = null;
    $('obAgreeErr').textContent = '';
    step('photo');
  } catch (e) {
    console.error(e);
    $('obAgreeErr').className = 'err';
    $('obAgreeErr').textContent = e?.code?.startsWith('auth/') ? cloud.authError(e) : cloud.inviteError(e);
    $('obPrivNext').disabled = false;
  }
});

// ---------- 4. Фото (можна пропустити) ----------
const pickPhoto = () => $('obPhotoFile').click();
$('obPhotoPrev').addEventListener('click', pickPhoto);
$('obPhotoBtn').addEventListener('click', () => (photoSaved ? showInstall() : pickPhoto()));
$('obPhotoSkip').addEventListener('click', showInstall);
$('obPhotoFile').addEventListener('change', async () => {
  const f = $('obPhotoFile').files[0];
  $('obPhotoFile').value = '';
  if (!f || !uid) return;
  $('obPhotoMsg').className = 'msg ok center';
  $('obPhotoMsg').textContent = T('Зберігаю…');
  try {
    const photo = await photoFromFile(f);
    if (!photo) { $('obPhotoMsg').textContent = ''; return; }
    await cloud.setUserPhoto(uid, photo);
    setAvatar($('obPhotoPrev'), info?.name, photo);
    photoSaved = true;
    iconText($('obPhotoBtn'), 'check', T('Далі'));
    $('obPhotoSkip').hidden = true;
    $('obPhotoMsg').textContent = T('✓ Фото збережено.');
  } catch (e) {
    console.error(e);
    $('obPhotoMsg').className = 'msg err center';
    $('obPhotoMsg').textContent = e?.message || T('Не вдалося');
  }
});

// ---------- 5. Апка на екрані й сповіщення ----------
async function showInstall() {
  const installed = isInstalled();
  const iosTab = isIOS && !installed; // iPhone у Safari: лише інструкція (кнопкою встановити не можна)
  $('obIos').hidden = !iosTab;
  $('obInstall').hidden = iosTab || installed || !canInstall();
  const push = !iosTab && !cloud.pushOnHere() && await cloud.pushSupported().catch(() => false);
  $('obPush').hidden = !push;
  $('obInstMsg').textContent = '';
  step('install');
  if (!iosTab && $('obInstall').hidden && $('obPush').hidden) showDone(); // робити нічого — одразу далі
}
$('obInstall').addEventListener('click', async () => {
  if (await installApp()) { $('obInstall').hidden = true; $('obInstMsg').textContent = T('✓ Апку встановлено.'); }
});
$('obPush').addEventListener('click', async () => {
  try {
    const r = await cloud.enablePush(uid);
    $('obInstMsg').textContent = r === 'on' ? T('✓ Сповіщення увімкнено.') : r === 'denied' ? T('Дозвіл не надано. Його можна дати в налаштуваннях телефона.') : T('Цей пристрій не підтримує сповіщення.');
    if (r === 'on') $('obPush').hidden = true;
  } catch (e) {
    console.error(e);
    $('obInstMsg').textContent = T('Не вдалося: ') + (e?.message || e);
  }
});
$('obInstNext').addEventListener('click', showDone);

// ---------- 6. Готово ----------
function showDone() {
  $('obDoneTitle').textContent = T('Готово, {0}!', first(info?.name));
  const iosTab = isIOS && !isInstalled();
  $('obDoneText').textContent = iosTab
    ? T('Тепер відкрий Driver-Aps з іконки на екрані й увійди номером телефону та паролем. Наступного разу — так само.')
    : info?.project ? T('Ти в команді «{0}». Зранку натисни «Почати роботу» — і все.', info.project) : T('Зранку натисни «Почати роботу» — і все.');
  step('done');
}
$('obFinish').addEventListener('click', () => {
  close();
  try { localStorage.setItem(TIPS_KEY, '1'); } catch { /* немає доступу */ }
  setTimeout(firstDayTips, 600);
});

// ---------- Підказки першого дня (на «Мій час») ----------
const TIPS = [
  { at: () => (!$('wkBox').hidden ? $('wkBox') : $('mainBtn')), title: T('Перший день? Усе просто'),
    text: T('Спершу вибери, що робиш, потім натисни «Почати роботу». Увечері — «Закінчити роботу».') },
  { at: () => $('myTabs'), title: T('Завдання й історія змін'),
    text: T('Тут завдання з календаря («Потрібен водій») і всі твої зміни. Помилився з часом — натисни на зміну й виправ.') },
];
export function firstDayTips(i = 0) {
  document.querySelectorAll('.ob-tip').forEach((n) => n.remove());
  let on = false;
  try { on = localStorage.getItem(TIPS_KEY) === '1'; } catch { /* немає доступу */ }
  if (!on || $('driverView').hidden || $('mainView').hidden) return;
  const tip = TIPS[i];
  if (!tip) { try { localStorage.removeItem(TIPS_KEY); } catch { /* немає доступу */ } return; }
  const anchor = tip.at();
  if (!anchor || !anchor.offsetParent) return;
  anchor.scrollIntoView({ block: 'center' });
  const box = document.createElement('div');
  box.className = 'ob-tip';
  box.setAttribute('role', 'dialog');
  const row = Object.assign(document.createElement('div'), { className: 'row' });
  const ok = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small', textContent: T('Зрозуміло') });
  row.append(Object.assign(document.createElement('small'), { textContent: T('Підказка {0} з {1}', i + 1, TIPS.length) }), ok);
  box.append(Object.assign(document.createElement('b'), { textContent: tip.title }), document.createTextNode(tip.text), row);
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.top = Math.max(8, r.top + scrollY - box.offsetHeight - 14) + 'px';
  ok.addEventListener('click', () => firstDayTips(i + 1));
  ok.focus();
}
