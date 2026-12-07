// Перший вхід з тимчасовим паролем (його створив адміністратор чи керівник проєкту й переслав людині):
// апка одразу просить придумати свій. users/{uid}.mustChange: true — ставить той, хто створив вхід;
// прибирає сама людина після зміни пароля.
import * as cloud from './cloud.js';
import { T } from './i18n.js';
import { passwordProblem } from './password.js';

const $ = (id) => document.getElementById(id);
let loginPass = null; // пароль з форми входу — щоб не питати вдруге (лише в пам'яті)
let uid = null;

export function rememberLoginPass(p) { loginPass = p || null; }

export function checkFirstPass(p) {
  if (!p?.mustChange || p.error || p.optimistic) return;
  if ($('fpDlg').open) return;
  uid = p.uid;
  $('fpForm').reset();
  $('fpErr').textContent = '';
  $('fpCurLabel').hidden = !!loginPass;
  $('fpDlg').showModal();
  (loginPass ? $('fpNew') : $('fpCur')).focus();
}

$('fpDlg').addEventListener('cancel', (e) => e.preventDefault()); // не закрити без зміни пароля
$('fpLogout').addEventListener('click', () => { $('fpDlg').close(); loginPass = null; cloud.secureLogout(); });

$('fpForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = (t) => { $('fpErr').textContent = t; };
  const cur = loginPass || $('fpCur').value;
  const next = $('fpNew').value, next2 = $('fpNew2').value;
  if (!cur) return err(T('Введи поточний пароль.'));
  if (passwordProblem(next)) return err(passwordProblem(next));
  if (next !== next2) return err(T('Нові паролі не збігаються.'));
  if (next === cur) return err(T('Новий пароль такий самий, як поточний.'));
  $('fpSave').disabled = true;
  err(T('Змінюю…'));
  try {
    await cloud.changePassword(cur, next);
    await cloud.clearMustChange(uid);
    loginPass = null;
    $('fpDlg').close();
    alert(T('✓ Пароль змінено. Наступного разу входь з новим паролем.'));
  } catch (x) {
    const wrong = ['auth/wrong-password', 'auth/invalid-credential'].includes(x?.code);
    if (wrong) { loginPass = null; $('fpCurLabel').hidden = false; }
    err(wrong ? T('Поточний пароль невірний.') : cloud.authError(x));
  } finally {
    $('fpSave').disabled = false;
  }
});
