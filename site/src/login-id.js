// Вхід за номером телефону або email (чиста логіка, tests/invites.test.mjs).
// Firebase входить лише за email, тому телефону відповідає службова адреса «48512345678@phone.invalid».
// Те саме правило — у functions/invites.js (сервер створює такий вхід); тести перевіряють, що однакові.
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

// Що ввели в «Телефон або email» → email для входу (null — ні те, ні те)
export function loginEmail(input) {
  const t = String(input ?? '').trim();
  if (!t) return null;
  if (t.includes('@')) return t.toLowerCase();
  const p = normPhone(t);
  return p ? phoneLogin(p) : null;
}
export const isPhone = (input) => !String(input ?? '').includes('@') && !!normPhone(input);
// Службова адреса входу за телефоном (показувати людям не треба)
export const isPhoneEmail = (email) => String(email || '').endsWith('@' + PHONE_DOMAIN);

// «+48 512 345 678», «+380 67 123 45 67»
export function prettyPhone(p) {
  const s = String(p || '');
  let m = /^\+48(\d{3})(\d{3})(\d{3})$/.exec(s);
  if (m) return `+48 ${m[1]} ${m[2]} ${m[3]}`;
  m = /^\+380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(s);
  if (m) return `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  return s;
}
