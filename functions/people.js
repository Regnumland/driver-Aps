// Видалення людини, «Повернути» і тип «водій ↔ працівник» (чиста логіка, tests/people.test.mjs).
// Видалена людина: її вхід (Firebase Auth) стерто — при вході «Невірний email або пароль»;
// у users/{uid} лишається запис role: 'deleted' з іменем (для звітів і Excel), її зміни й кілометраж
// не чіпаємо. Зі списків, проєктів, машин і завдань людина зникає. Видаляє й повертає лише сервер.

// Хто кого може видалити чи повернути → null (можна) або причина:
// адміністратор — будь-кого, крім себе й адміністраторів;
// керівник проєкту — лише «своїх» водіїв, працівників і кадри, які не працюють у проєктах інших керівників
export function canRemove(caller, callerUid, target, targetUid) {
  if (!caller || !target) return 'not-found';
  if (targetUid === callerUid) return 'self';
  if (target.role === 'manager') return 'manager';
  if (caller.role === 'manager') return null;
  if (caller.role !== 'lead') return 'not-boss';
  if (target.role === 'lead' || target.kind === 'lead') return 'lead-only-by-admin';
  const leads = target.leads || [];
  if (!leads.includes(callerUid)) return 'not-yours';
  if (leads.some((l) => l !== callerUid)) return 'other-lead';
  return null;
}

// Який доступ повернути: кадри — 'hr', керівник проєкту — 'lead', водій і працівник (kind 'emp') — 'driver'
export const roleBack = (u) => (u?.kind === 'hr' ? 'hr' : u?.kind === 'lead' ? 'lead' : 'driver');

const by60 = (by) => String(by?.name || '').slice(0, 60) || '—';

// Зміна, що ще йде в момент видалення: закінчити зараз (і відкриту перерву), з позначкою «виправив …»
export function closedShift(s, now, by) {
  return {
    end: now,
    breaks: (s.breaks || []).map((b) => (b.end == null ? { ...b, end: now } : b)),
    editedBy: by.uid, editedByName: by60(by), editedAt: now, updatedAt: now,
  };
}

// Що змінити в users/{uid} при видаленні: role 'deleted', хто й коли, у яких проєктах працювала
// (звіти проєкту й далі показують її години); особисте (фото, мова, налаштування сповіщень,
// запрошення) — стерти. del — FieldValue.delete() (тут не імпортуємо Firestore)
export function gonePatch(now, by, del, projects = []) {
  return {
    role: 'deleted', deletedAt: now, deletedBy: by.uid, deletedByName: by60(by), goneProjects: [...new Set(projects)].slice(0, 50),
    photo: del, myCar: del, pushPrefs: del, lang: del, mustChange: del, inviteAt: del, inviteExp: del,
  };
}

// Повернути: попередній доступ; позначки видалення прибрати
export const backPatch = (u, del) => ({ role: roleBack(u), deletedAt: del, deletedBy: del, deletedByName: del, goneProjects: del });

// Тип людини: '' — водій (календар, завдання, оголошення проєктів), 'emp' — працівник (лише свій час і кілометраж).
// Хто може змінити: адміністратор — будь-кому з водіїв і працівників; керівник проєкту — «своїм»
export function canSetKind(caller, callerUid, target, targetUid, kind) {
  if (kind !== '' && kind !== 'emp') return 'kind';
  if (!caller || !target) return 'not-found';
  if (targetUid === callerUid) return 'self';
  if (!['driver', 'disabled'].includes(target.role) || !['', 'emp'].includes(target.kind || '')) return 'not-driver';
  if (caller.role === 'manager') return null;
  if (caller.role !== 'lead') return 'not-boss';
  return (target.leads || []).includes(callerUid) ? null : 'not-yours';
}

// Перенести людину в усіх проєктах: водій — у members, працівник — у emps.
// → [{ id, members, emps }] лише для проєктів, де щось змінилось
export function kindMoves(projects, uid, kind) {
  const out = [];
  for (const p of projects) {
    const m = p.members || [], e = p.emps || [];
    if (kind === 'emp' && m.includes(uid)) out.push({ id: p.id, members: m.filter((x) => x !== uid), emps: [...new Set([...e, uid])] });
    if (kind === '' && e.includes(uid)) out.push({ id: p.id, members: [...new Set([...m, uid])], emps: e.filter((x) => x !== uid) });
  }
  return out;
}
