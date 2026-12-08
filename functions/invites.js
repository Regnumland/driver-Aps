// Запрошення посиланням (чиста логіка, tests/invites.test.mjs).
// Адміністратор чи керівник проєкту додає людину за телефоном (або email) без пароля → сервер створює
// одноразове посилання …/#i=ТОКЕН (діє 7 днів). Людина відкриває його, сама придумує пароль і входить.
// У базі — лише відбиток токена (sha256), сам токен знає тільки той, кому надіслали посилання.
import { createHash, randomBytes } from 'node:crypto';

export const INVITE_DAYS = 7;
const DAY = 86400000;

// Вхід за телефоном: Firebase входить лише за email, тому телефону відповідає службова адреса.
// Домен .invalid зарезервований (RFC 2606): листи туди не доходять, тож ніхто не перехопить
// лист «скинути пароль». Те саме правило — у site/src/login-id.js (тести перевіряють, що однакові).
export const PHONE_DOMAIN = 'phone.invalid';

// Номер → «+48512345678» (null — не схоже на номер). 9 цифр — польський без коду,
// 0XXXXXXXXX — український без коду, 00… → +…
export function normPhone(raw) {
  let d = String(raw ?? '').trim().replace(/[\s\-().]/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (d.startsWith('+')) return /^\+\d{8,15}$/.test(d) ? d : null;
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 9) return '+48' + d;
  if (d.length === 10 && d.startsWith('0')) return '+38' + d;
  if (d.length >= 11 && d.length <= 15) return '+' + d;
  return null;
}
export const phoneLogin = (phone) => `${phone.slice(1)}@${PHONE_DOMAIN}`;

export const newToken = () => randomBytes(18).toString('base64url'); // 24 символи, 144 біти
export const tokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');
export const tokenOk = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{20,64}$/.test(t);
export const inviteExpiry = (now = Date.now()) => now + INVITE_DAYS * DAY;

// Стан запрошення: 'ok' | 'used' (пароль уже придумано) | 'expired' | 'bad' (немає такого)
export function inviteState(inv, now = Date.now()) {
  if (!inv) return 'bad';
  if (inv.usedAt) return 'used';
  if (!(now <= inv.expiresAt)) return 'expired';
  return 'ok';
}

// Хто може надіслати людині нове посилання чи скасувати запрошення:
// адміністратор — будь-кому, крім адміністраторів; керівник проєкту — лише «своїм» (не керівникам)
export function canInvite(caller, callerUid, target) {
  if (!caller || !target || target.role === 'manager') return false;
  if (caller.role === 'manager') return true;
  return caller.role === 'lead' && target.role !== 'lead' && (target.leads || []).includes(callerUid);
}

// Версія тексту «Твої дані» (RODO), яку людина підтвердила, — коротка позначка
export const privacyOk = (v) => typeof v === 'string' && /^[\w.-]{1,20}$/.test(v);
