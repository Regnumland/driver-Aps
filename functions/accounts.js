// Перевірка запиту на новий обліковий запис (чиста логіка, tests/accounts.test.mjs).
// Створює лише сервер (функція createAccount) — так у Firebase Console можна вимкнути
// публічну реєстрацію (Authentication → Settings → User actions → Enable create), і ніхто
// сторонній не створить собі обліковий запис через відкритий ключ апки.
// Хто кого: адміністратор — водія, працівника, кадри, керівника проєкту;
// керівник проєкту — водія, працівника, кадри (одразу «своїх»: leads: [він]).

import { inviteExpiry } from './invites.js';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Пароль — ті самі вимоги, що в апці (site/src/password.js)
export const weakPassword = (p) => typeof p !== 'string' || p.length < 8 || p.length > 128
  || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(p) || !/\d/.test(p);

// caller — профіль того, хто просить (users/{uid}), callerUid — його uid
// data = { name, role, email } — запрошення: пароля немає (людина придумає сама за посиланням)
//     або { name, role, email, password } — по-старому, з тимчасовим паролем
// role: 'driver' | 'emp' (працівник на своєму авто) | 'hr' (кадри) | 'lead' (керівник проєкту)
// → { error: 'permission-denied' | 'invalid-argument', reason }
//   або { email, password|null, name, profile, invite }
export function checkAccount(caller, callerUid, data, now = Date.now()) {
  const role = caller?.role;
  if (role !== 'manager' && role !== 'lead') return { error: 'permission-denied', reason: 'not-boss' };
  const d = data || {};
  const name = typeof d.name === 'string' ? d.name.trim().replace(/\s+/g, ' ') : '';
  const email = typeof d.email === 'string' ? d.email.trim().toLowerCase() : '';
  const kind = d.role;
  if (!['driver', 'emp', 'hr', 'lead'].includes(kind)) return { error: 'invalid-argument', reason: 'role' };
  if (role === 'lead' && kind === 'lead') return { error: 'permission-denied', reason: 'lead-only-by-admin' };
  if (!name || name.length > 60) return { error: 'invalid-argument', reason: 'name' };
  const base = { name, role: kind === 'emp' ? 'driver' : kind, createdAt: now };
  if (kind !== 'driver') base.kind = kind;
  if (role === 'lead') base.leads = [callerUid];
  if (!EMAIL.test(email) || email.length > 200) return { error: 'invalid-argument', reason: 'email' };
  // Запрошення: без пароля, вхід за email
  if (d.password == null || d.password === '') {
    return { email, password: null, name, invite: true, profile: { ...base, email, inviteAt: now, inviteExp: inviteExpiry(now) } };
  }
  if (weakPassword(d.password)) return { error: 'invalid-argument', reason: 'weak-password' };
  return { email, password: d.password, name, invite: false, profile: { name, email, ...base, mustChange: true } };
}
