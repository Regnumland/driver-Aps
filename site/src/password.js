// Вимоги до пароля (чиста логіка, tests/password.test.mjs): щонайменше 8 символів, літери й цифри,
// не з найпоширеніших. Ті самі вимоги — у серверній функції createAccount і (бажано) в Firebase Console →
// Authentication → Settings → Password policy.
import { T } from './i18n.js';

export const MIN_PASSWORD = 8;
const COMMON = ['12345678', '123456789', '1234567890', 'password', 'password1', 'qwerty123', 'qwertyui', '11111111', '00000000', 'abc12345', 'haslo123', 'parol123', 'driveraps1'];

// Повертає текст помилки або null
export function passwordProblem(p) {
  const s = String(p || '');
  if (s.length < MIN_PASSWORD || !/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(s) || !/\d/.test(s)) return T('Пароль — щонайменше 8 символів, з літерами й цифрами.');
  if (COMMON.includes(s.toLowerCase())) return T('Цей пароль надто простий — його легко вгадати. Придумай інший.');
  return null;
}

// Тимчасовий пароль для нової людини: 10 символів без схожих (0/O, 1/l/I), обов'язково з літерами й цифрами
export function genPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (;;) {
    const p = Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => abc[n % abc.length]).join('');
    if (/\d/.test(p) && /[a-z]/i.test(p)) return p;
  }
}
