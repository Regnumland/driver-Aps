// Запрошення посиланням — для адміністратора й керівника проєкту:
// вікно «Запрошення готове» (текст повідомлення, «Надіслати» — WhatsApp / Viber / Telegram / SMS через меню
// телефону, «Копіювати», QR-код) і стан запрошення в «Персоналі» / на сторінці людини.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import qrcode from '../vendor/qrcode.js';
import { prettyPhone } from './login-id.js';
import { iconText } from './icons.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const firstName = (s) => String(s || '').trim().split(/\s+/)[0] || '';
const dayFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });

export const inviteUrl = (token) => location.origin + location.pathname.replace(/index\.html$/, '') + '#i=' + token;
// Як показати логін людини: телефон (+48 512 345 678) або email
export const loginOf = (u) => (u?.phone ? prettyPhone(u.phone) : u?.email || '');

export function inviteText(name, byName, url) {
  return T('Привіт, {0}! {1} запрошує тебе в Driver-Aps — облік робочого часу. Відкрий посилання й придумай свій пароль: {2}', firstName(name), firstName(byName), url);
}

// Стан запрошення: 'invited' — ще не відкрив посилання; 'expired' — посилання прострочене; null — увійшов / по-старому
export function inviteStatus(u, now = Date.now()) {
  if (!u?.inviteAt || u.joinedAt) return null;
  return now <= (u.inviteExp || 0) ? 'invited' : 'expired';
}

let current = null; // { text, url }
export function showInvite({ name, token, login, renewed = false }) {
  const url = inviteUrl(token);
  const me = feed.state.user || {};
  current = { text: inviteText(name, me.name, url), url };
  iconText($('invTitle'), 'checkCircle', renewed ? T('Нове посилання готове') : T('Запрошення готове'));
  $('invWho').textContent = [name, login && (login.includes('@') ? login : prettyPhone(login))].filter(Boolean).join(' · ');
  $('invMsg').textContent = current.text;
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  $('invQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); // SVG з бібліотеки, без даних користувача
  $('invShare').hidden = !navigator.share;
  $('invCopy').textContent = T('Копіювати');
  $('invInfo').textContent = '';
  if (!$('invDlg').open) $('invDlg').showModal();
}

async function copy() {
  try {
    await navigator.clipboard.writeText(current.text);
    $('invCopy').textContent = T('Скопійовано ✓');
    return true;
  } catch {
    $('invInfo').textContent = T('Виділи текст і скопіюй вручну');
    return false;
  }
}
$('invCopy').addEventListener('click', copy);
$('invShare').addEventListener('click', async () => {
  try { await navigator.share({ text: current.text }); } catch (e) { if (e?.name !== 'AbortError') copy(); }
});
$('invDone').addEventListener('click', () => $('invDlg').close());

// Нове посилання (ще раз / прострочене / забув пароль)
export async function renewFor(u) {
  try {
    const r = await cloud.renewInvite(u.id);
    showInvite({ name: r.name || u.name, token: r.token, login: r.login, renewed: true });
  } catch (e) {
    console.error(e);
    alert(cloud.inviteError(e));
  }
}

// Скасувати запрошення (людина так і не увійшла): обліковий запис видаляється
export async function cancelFor(u) {
  if (!confirm(T('Скасувати запрошення для «{0}»? Посилання перестане діяти, а людину буде видалено зі списку.', u.name))) return;
  try {
    await cloud.cancelInvite(u.id);
  } catch (e) {
    console.error(e);
    alert(cloud.inviteError(e));
  }
}

// Плашка й кнопки під іменем: «Запрошено 8 груд. · ще не відкрив посилання» / «Посилання прострочене»
export function inviteBox(u, now = Date.now()) {
  const st = inviteStatus(u, now);
  if (!st) return null;
  const box = el('div', 'inv-box');
  const badge = iconText(el('div', 'badge inv-badge ' + (st === 'expired' ? 'exp' : 'inv')), st === 'expired' ? 'warn' : 'mail',
    st === 'expired' ? T('Посилання прострочене') : T('Запрошено {0} · ще не відкрив посилання', dayFmt.format(u.inviteAt)));
  const acts = el('div', 'inv-acts');
  const again = iconText(el('button', 'btn small' + (st === 'expired' ? ' start' : '')), st === 'expired' ? 'refresh' : 'share', st === 'expired' ? T('Нове посилання') : T('Надіслати ще раз'));
  again.type = 'button';
  const cancel = el('button', 'btn small link-danger', T('Скасувати'));
  cancel.type = 'button';
  for (const [b, fn] of [[again, () => renewFor(u)], [cancel, () => cancelFor(u)]]) {
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    b.addEventListener('keydown', (e) => e.stopPropagation());
  }
  acts.append(again, cancel);
  box.append(badge, acts);
  return box;
}
