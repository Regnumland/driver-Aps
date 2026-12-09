// Люди для адміністратора й керівника проєкту (чиста логіка, tests/people.test.mjs).
// Видалені (role 'deleted') лишаються лише в історії, звітах і Excel; у списках їх немає.
// Хто кого може видалити — так само перевіряє сервер (functions/people.js canRemove).

export const isGone = (u) => u?.role === 'deleted';

// Чи може me ({ uid, role }) видалити / повернути target ({ id, role, kind, leads }):
// → null (ні) | 'ok' | 'other-lead' (людина ще й у проєкті іншого керівника — лише адміністратор)
function bossOf(me, target) {
  if (!me || !target?.id || target.id === me.uid || target.role === 'manager') return null;
  if (me.role === 'manager') return 'ok';
  if (me.role !== 'lead' || target.role === 'lead' || target.kind === 'lead') return null;
  const leads = target.leads || [];
  if (!leads.includes(me.uid)) return null;
  return leads.some((l) => l !== me.uid) ? 'other-lead' : 'ok';
}
// Кнопка «Видалити з апки» (лише для невидалених) і «Повернути» (лише для видалених)
export const removeState = (me, target) => (isGone(target) ? null : bossOf(me, target));
export const restoreState = (me, target) => (isGone(target) ? bossOf(me, target) : null);

// Перемикач «→ у працівники / → у водії»: лише водіям і працівникам (і з закритим доступом)
export const kindSwitchable = (u) => !!u && ['driver', 'disabled'].includes(u.role) && ['', 'emp'].includes(u.kind || '');

// Видалені однієї вкладки «Персоналу» (drivers — водії, emp — працівники, hr — кадри, lead — керівники), новіші — зверху
export function goneOf(users, tab) {
  const kind = { drivers: '', emp: 'emp', hr: 'hr', lead: 'lead' }[tab] ?? '';
  return users.filter((u) => isGone(u) && (u.kind || '') === kind).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
}
