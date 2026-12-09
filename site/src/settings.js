// Вкладка «Налаштування»: профіль, пароль, налаштування апки на цьому пристрої, про апку.
import * as cloud from './cloud.js';
import { VERSION_LABEL } from './version.js';
import { photoFromFile, setAvatar } from './photo.js';
import { driverCarEl, getPersonal } from './cars.js';
import * as feed from './feed.js';
import { T, LANG, LANGS, CHOSEN, setLang } from './i18n.js';
import { passwordProblem } from './password.js';
import { showWorkTypes } from './worktypes.js';
import { showPrivacy } from './privacy.js';

const $ = (id) => document.getElementById(id);
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');

// ---------- Налаштування на цьому пристрої (localStorage) ----------
const PREFS_KEY = 'driver-prefs';
const BASE_THEME = 'emerald';
const DEFAULTS = { confirmEnd: true, bigText: false, theme: BASE_THEME };
// Теми: смарагдова (основна — темна із зеленою підсвіткою), темно-синя, чорна, світла.
// Колір смужки браузера/телефона для кожної. Основна — без класу на <html>, решта — html.theme-<назва>
const THEMES = { emerald: '#03120a', navy: '#050b1f', dark: '#000000', light: '#f2f4f8' };

export const prefs = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch { /* сховище недоступне */ }
  const p = { ...DEFAULTS, ...saved };
  if (saved.dark && !saved.theme) p.theme = 'dark'; // у 0.1.21 був перемикач «Темна тема»
  if (p.theme === 'blue') p.theme = BASE_THEME; // до 0.2.19 основна тема звалась 'blue' (з 0.2.18 вона вже смарагдова)
  delete p.dark;
  if (!THEMES[p.theme]) p.theme = BASE_THEME;
  return p;
})();

function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* сховище недоступне */ }
  applyPrefs();
}

export function applyPrefs() {
  document.documentElement.classList.toggle('big-text', !!prefs.bigText);
  for (const t of Object.keys(THEMES)) document.documentElement.classList.toggle('theme-' + t, t !== BASE_THEME && prefs.theme === t);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEMES[prefs.theme]);
  for (const b of document.querySelectorAll('#sTheme .theme-btn')) {
    b.classList.toggle('on', b.dataset.theme === prefs.theme);
    b.setAttribute('aria-checked', String(b.dataset.theme === prefs.theme));
  }
}

$('pConfirm').addEventListener('change', (e) => { prefs.confirmEnd = e.target.checked; savePrefs(); });
$('pBig').addEventListener('change', (e) => { prefs.bigText = e.target.checked; savePrefs(); });
for (const b of document.querySelectorAll('#sTheme .theme-btn')) b.addEventListener('click', () => { prefs.theme = b.dataset.theme; savePrefs(); });

// ---------- Мова ----------
// Підпис під назвою — та сама мова українською (щоб керівник розумів, що вибрав працівник)
const LANG_UK = { uk: T('Українська'), ru: T('Російська'), pl: T('Польська'), en: T('Англійська') };
let langUid = null;
function chooseLang(id) {
  if (id === LANG) return;
  setLang(id, { reload: false });
  // Пуш-сповіщення — тією ж мовою; не чекаємо сервера (без інтернету збережеться пізніше)
  if (langUid) cloud.setUserLang(langUid, id).catch((e) => console.error(e));
  setTimeout(() => location.reload(), 150);
}
function makeLangBtn(l) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lang-btn' + (l.id === LANG ? ' on' : '');
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-checked', String(l.id === LANG));
  b.lang = l.id;
  const code = Object.assign(document.createElement('span'), { className: 'lang-code', textContent: l.id });
  const txt = document.createElement('span');
  txt.append(l.name, Object.assign(document.createElement('small'), { textContent: LANG_UK[l.id] }));
  b.append(code, txt);
  b.addEventListener('click', () => chooseLang(l.id));
  return b;
}
function renderLangs() {
  $('sLangCur').textContent = LANGS.find((l) => l.id === LANG).name;
  const quickCode = $('langQuickCode');
  if (quickCode) quickCode.textContent = LANG.toUpperCase();
  $('sLangList').replaceChildren(...LANGS.map(makeLangBtn));
  $('langSheetList')?.replaceChildren(...LANGS.map(makeLangBtn));
}
export function openLangSheet() {
  $('langSheet')?.showModal();
}
$('langQuickBtn')?.addEventListener('click', openLangSheet);
$('langSheetClose')?.addEventListener('click', () => $('langSheet')?.close());
$('langSheet')?.addEventListener('click', (e) => { if (e.target === $('langSheet')) $('langSheet').close(); });
renderLangs();
// Екран входу: кастомний смарагдовий вибір мови
const setLoginMenuOpen = (open) => {
  const menu = $('loginLangMenu'), btn = $('loginLangBtn');
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(!!open));
  $('loginLangBox')?.classList.toggle('open', !!open);
};
if ($('loginLangText')) $('loginLangText').textContent = LANGS.find((l) => l.id === LANG)?.name || LANG;
$('loginLangMenu')?.replaceChildren(...LANGS.map((l) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'll-opt' + (l.id === LANG ? ' on' : '');
  b.setAttribute('role', 'option');
  b.setAttribute('aria-selected', String(l.id === LANG));
  b.lang = l.id;
  b.append(
    Object.assign(document.createElement('span'), { textContent: l.name }),
    Object.assign(document.createElement('span'), { className: 'll-chk', textContent: l.id === LANG ? '✓' : '' }),
  );
  b.addEventListener('click', () => { setLoginMenuOpen(false); chooseLang(l.id); });
  return b;
}));
$('loginLangBtn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setLoginMenuOpen($('loginLangMenu')?.hidden);
});
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('#loginLangBox')) setLoginMenuOpen(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setLoginMenuOpen(false);
});

// Після входу: мова пристрою ↔ мова в профілі (для пуш-сповіщень).
// Новий телефон без вибраної мови — береться з профілю; інакше профіль оновлюється за телефоном.
export function syncLang(p) {
  langUid = p?.uid || null;
  if (!p || p.error || p.optimistic) return;
  if (!CHOSEN && p.lang && p.lang !== LANG) { setLang(p.lang); return; }
  if ((p.lang || 'uk') !== LANG) cloud.setUserLang(p.uid, LANG).catch((e) => console.error(e));
}

// ---------- Профіль і пароль ----------
let profile = null;
let onNameChanged = () => {};
export function onProfileName(cb) { onNameChanged = cb; }

const ROLE_NAMES = { manager: T('адміністратор'), lead: T('керівник проєкту'), driver: T('водій'), hr: T('кадри') };

function msg(id, text, ok) {
  $(id).textContent = text;
  $(id).className = 'msg ' + (ok ? 'ok' : 'err');
}

export function showSettings(p) {
  profile = p;
  $('sProfile').hidden = !p;
  $('sSecurity').hidden = !p;
  if (p) {
    $('sName').value = p.name || '';
    $('sEmail').textContent = p.email || '';
    $('sRole').textContent = ROLE_NAMES[p.role] || '';
    $('sUser').value = p.email || '';
    renderPhoto();
  }
  renderCar();
  $('sBackup').hidden = p?.role !== 'manager';
  showWorkTypes(p);
  // Дані фірми для тексту «Твої дані» (RODO) — адміністратор
  $('sFirm').hidden = p?.role !== 'manager';
  const f = feed.state.firm || {};
  $('sFirmName').value = f.name || '';
  $('sFirmAddr').value = f.address || '';
  $('sFirmContact').value = f.contact || '';
  $('sFirmMsg').textContent = '';
  $('sPhotoMsg').textContent = '';
  for (const id of ['sNameMsg', 'sPassMsg']) $(id).textContent = '';
  $('sPassForm').reset();
  $('pConfirm').checked = !!prefs.confirmEnd;
  $('pBig').checked = !!prefs.bigText;
  $('sVer').textContent = VERSION_LABEL;
  $('sAppUrl').textContent = APP_URL;
  $('sCopyUrl').textContent = T('Скопіювати посилання');
}

$('sNameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!profile) return;
  const name = $('sName').value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60) { msg('sNameMsg', T('Ім\'я — від 1 до 60 символів.')); return; }
  if (name === profile.name) { msg('sNameMsg', T('Ім\'я не змінилось.'), true); return; }
  const btn = e.submitter; if (btn) btn.disabled = true;
  msg('sNameMsg', T('Зберігаю…'), true);
  try {
    await cloud.updateMyName(profile.uid, name);
    profile.name = name;
    onNameChanged(profile);
    msg('sNameMsg', T('✓ Ім\'я збережено.'), true);
  } catch (err) {
    console.error(err);
    msg('sNameMsg', T('Не вдалося зберегти: ') + (err?.message || err));
  } finally {
    if (btn) btn.disabled = false;
  }
});

$('sHardRefresh').addEventListener('click', () => window.appHardRefresh?.());
$('sPrivacy').addEventListener('click', () => showPrivacy(feed.state.firm));

// Дані фірми (адміністратор): назва, адреса, контакт — у тексті «Як фірма обробляє дані»
const firmForm = () => ({ name: $('sFirmName').value.trim(), address: $('sFirmAddr').value.trim(), contact: $('sFirmContact').value.trim() });
$('sFirmShow').addEventListener('click', () => showPrivacy(firmForm()));
$('sFirmForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (profile?.role !== 'manager') return;
  msg('sFirmMsg', T('Зберігаю…'), true);
  cloud.putFirm(firmForm(), profile.uid).then(() => msg('sFirmMsg', T('✓ Збережено.'), true), (err) => {
    console.error(err);
    msg('sFirmMsg', err?.code === 'permission-denied' ? T('Немає доступу — онови апку.') : T('Не вдалося: ') + (err?.message || err));
  });
});

// Резервна копія (керівник): скачати JSON-файл з усією базою
$('sBackupBtn').addEventListener('click', async () => {
  const m = (t, ok) => { $('sBackupMsg').textContent = t; $('sBackupMsg').className = 'msg ' + (ok ? 'ok' : 'err'); };
  m(T('Збираю дані…'), true);
  try {
    const dump = await cloud.exportAll();
    const d = new Date(); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(dump, null, 1)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `driver-aps-backup-${key}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    const n = Object.values(dump.data).reduce((x, v) => x + v.length, 0);
    m(T('✓ Скачано: {0} записів.', n), true);
  } catch (e) {
    console.error(e);
    m(T('Не вдалося: ') + (e?.message || e), false);
  }
});

// ---------- Машина (на якій водій сьогодні / востаннє / закріплена) ----------
function renderCar() {
  const n = profile && profile.role !== 'hr' ? driverCarEl(profile.uid, [...feed.state.carKm, ...ownKm], true, getPersonal()) : null;
  $('sCar').replaceChildren(...(n ? [n] : []));
}
feed.subscribe(() => { if (profile && !$('settingsView').hidden) renderCar(); });
let ownKm = [];
document.addEventListener('own-km', (e) => { ownKm = e.detail || []; });
document.addEventListener('own-car-changed', () => { if (profile && !$('settingsView').hidden) renderCar(); });

// ---------- Фото ----------
function renderPhoto() {
  setAvatar($('sPhotoBtn'), profile?.name, profile?.photo);
  $('sPhotoDel').hidden = !profile?.photo;
  $('sPhotoSet').lastChild.textContent = profile?.photo ? T(' Змінити фото') : T(' Додати фото');
}
const pickPhoto = () => $('sPhotoFile').click();
$('sPhotoBtn').addEventListener('click', pickPhoto);
$('sPhotoSet').addEventListener('click', pickPhoto);
async function savePhoto(photo) {
  msg('sPhotoMsg', T('Зберігаю…'), true);
  try {
    await cloud.setUserPhoto(profile.uid, photo);
    profile.photo = photo;
    renderPhoto();
    onNameChanged(profile);
    msg('sPhotoMsg', photo ? T('✓ Фото збережено.') : T('Фото прибрано.'), true);
  } catch (err) {
    console.error(err);
    msg('sPhotoMsg', err?.code === 'permission-denied' ? T('Немає доступу — онови апку.') : T('Не вдалося: ') + (err?.message || err));
  }
}
$('sPhotoFile').addEventListener('change', async () => {
  const f = $('sPhotoFile').files[0];
  $('sPhotoFile').value = '';
  if (!f || !profile) return;
  try {
    const photo = await photoFromFile(f);
    if (photo) await savePhoto(photo);
  } catch (err) { msg('sPhotoMsg', err.message); }
});
$('sPhotoDel').addEventListener('click', () => { if (profile && confirm(T('Прибрати фото?'))) savePhoto(null); });

$('sPassForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cur = $('sCur').value, next = $('sNew').value, next2 = $('sNew2').value;
  if (!cur) { msg('sPassMsg', T('Введи поточний пароль.')); return; }
  if (passwordProblem(next)) { msg('sPassMsg', passwordProblem(next)); return; }
  if (next !== next2) { msg('sPassMsg', T('Нові паролі не збігаються.')); return; }
  if (next === cur) { msg('sPassMsg', T('Новий пароль такий самий, як поточний.')); return; }
  const btn = e.submitter; if (btn) btn.disabled = true;
  msg('sPassMsg', T('Змінюю…'), true);
  try {
    await cloud.changePassword(cur, next);
    $('sPassForm').reset();
    msg('sPassMsg', T('✓ Пароль змінено. Наступного разу входь з новим паролем.'), true);
  } catch (err) {
    console.error(err);
    const wrong = ['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(err?.code);
    msg('sPassMsg', wrong ? T('Поточний пароль невірний.') : cloud.authError(err));
  } finally {
    if (btn) btn.disabled = false;
  }
});

// ---------- Про апку ----------
$('sCopyUrl').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(APP_URL);
    $('sCopyUrl').textContent = T('Скопійовано ✓');
  } catch {
    $('sCopyUrl').textContent = T('Виділи адресу й скопіюй');
  }
});

// ---------- «Гармошка»: розділи згорнуті до заголовка, натиснув — розгорнувся ----------
for (const h of document.querySelectorAll('#settingsView .acc-h')) {
  const toggle = () => {
    const sec = h.closest('.acc');
    const open = !sec.classList.contains('open');
    sec.classList.toggle('open', open);
    h.setAttribute('aria-expanded', String(open));
  };
  h.addEventListener('click', toggle);
  h.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
}
