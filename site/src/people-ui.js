// Дії з людиною (адміністратор і керівник проєкту): «водій ↔ працівник», «Видалити з апки», «Повернути».
// Усе робить сервер (functions: setPersonKind, deletePerson, restorePerson) — він і перевіряє, хто кого може.
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { T } from './i18n.js';
import { showInvite } from './invite-ui.js';

const $ = (id) => document.getElementById(id);

// Тип людини: '' — водій, 'emp' — працівник; сервер переносить її в усіх проєктах одразу
export async function changeKind(uid, name, kind) {
  const text = kind === 'emp'
    ? T('Зробити «{0}» працівником? Бачитиме лише «Мій час», «Кілометраж» і «Налаштування»; календаря й оголошень проєктів не буде. У проєктах — у списку «Працівники».', name)
    : T('Зробити «{0}» водієм? Бачитиме календар, завдання й оголошення своїх проєктів.', name);
  if (!confirm(text)) return false;
  try {
    await cloud.setPersonKind(uid, kind);
    return true;
  } catch (e) {
    console.error(e);
    alert(cloud.inviteError(e));
    return false;
  }
}

// ---------- Видалити з апки ----------
const KIND_NAMES = { emp: T('працівник'), hr: T('кадри'), lead: T('керівник проєкту') };
let asking = null; // { u, resolve }

// u — профіль людини ({ id, name, email, kind }); onShift — зараз на зміні (її закінчить сервер)
// → Promise<true — видалено | false — передумали>
export function askRemove(u, { onShift = false } = {}) {
  asking?.resolve(false);
  return new Promise((resolve) => {
    asking = { u, resolve };
    const projects = feed.state.projects.filter((p) => ['members', 'emps', 'hr', 'leads'].some((f) => (p[f] || []).includes(u.id))).map((p) => p.name);
    $('delTitle').textContent = T('Видалити «{0}» з апки?', u.name || u.email || '');
    $('delWho').textContent = [u.email, KIND_NAMES[u.kind] || T('водій'), projects.length ? T('проєкт: {0}', projects.join(', ')) : '']
      .filter(Boolean).join(' · ');
    $('delWarn').hidden = !onShift;
    $('delErr').textContent = '';
    $('delGo').disabled = false;
    $('delDlg').showModal();
  });
}

function settle(ok) {
  const a = asking;
  asking = null;
  a?.resolve(ok);
}
$('delCancel').addEventListener('click', () => $('delDlg').close());
$('delDlg').addEventListener('close', () => settle(false));
$('delGo').addEventListener('click', async () => {
  if (!asking) return;
  const { u } = asking;
  $('delGo').disabled = true;
  $('delErr').textContent = T('Видаляю…');
  try {
    await cloud.deletePerson(u.id);
    const a = asking;
    asking = null;
    $('delDlg').close();
    toast(T('«{0}» видалено', u.name || u.email || ''), T('Зміни й кілометраж — у звітах і Excel'));
    a?.resolve(true);
  } catch (e) {
    console.error(e);
    $('delErr').textContent = cloud.inviteError(e);
    $('delGo').disabled = false;
  }
});

// ---------- Повернути видалену людину ----------
// Той самий запис (історія на місці) і нове посилання для входу — пароль людина придумає сама
export async function restorePerson(u) {
  if (!confirm(T('Повернути «{0}»? Історія залишиться та сама, а для входу буде нове посилання. До проєкту людину додай у «Проєкти».', u.name))) return false;
  try {
    const r = await cloud.restorePerson(u.id);
    showInvite({ name: r.name || u.name, token: r.token, login: r.login });
    return true;
  } catch (e) {
    console.error(e);
    alert(cloud.inviteError(e));
    return false;
  }
}

// ---------- Коротке повідомлення внизу екрана ----------
let toastTimer = null;
export function toast(title, sub = '') {
  $('peopleToastTitle').textContent = title;
  $('peopleToastSub').textContent = sub;
  $('peopleToast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('peopleToast').hidden = true; }, 6000);
}
$('peopleToast').addEventListener('click', () => { $('peopleToast').hidden = true; });
