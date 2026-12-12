// Пошук по апці (ПК, поле «Пошук» у бічному меню): розділи, люди, машини, проєкти.
// Без DOM і Firebase — щоб перевіряти тестами. Дані беруться з того, що апка вже завантажила
// (feed.state), тож пошук не робить жодних запитів до бази.

// Для порівняння: малі літери, без наголосів і апострофів (ʼ ' ’), «й/ї» ≈ «и/і» — щоб «олена» = «Олена»
export function norm(s) {
  return String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[ʼ'’`]/g, '').trim();
}
// Номер машини: без пробілів і дефісів — «wx 123» знайде «WX123-45»
const compact = (s) => norm(s).replace(/[\s\-_.]/g, '');

// Наскільки підходить: 3 — поле починається з запиту, 2 — якесь слово починається, 1 — просто містить; 0 — ні
export function score(q, ...fields) {
  const nq = norm(q), cq = compact(q);
  if (!nq) return 0;
  let best = 0;
  for (const f of fields) {
    if (f == null || f === '') continue;
    const nf = norm(f), cf = compact(f);
    if (nf.startsWith(nq) || (cq && cf.startsWith(cq))) best = Math.max(best, 3);
    else if (nf.split(/[\s@.\-_]+/).some((w) => w.startsWith(nq))) best = Math.max(best, 2);
    else if (nf.includes(nq) || (cq.length > 1 && cf.includes(cq))) best = Math.max(best, 1);
  }
  return best;
}

const rank = (list, limit) => list.filter((x) => x.s > 0)
  .sort((a, b) => b.s - a.s || a.title.localeCompare(b.title, 'uk'))
  .slice(0, limit);

// data: { sections: [{ id, title }], users: [...], cars: [...], projects: [...] }
// Повертає групи в порядку показу; порожні групи — без елементів
export function searchAll(q, data, limit = 5) {
  const users = (data.users || []).filter((u) => u.role !== 'deleted');
  const nameOf = (uid) => users.find((u) => u.id === uid)?.name || '';
  return {
    sections: rank((data.sections || []).map((x) => ({ type: 'section', id: x.id, title: x.title, s: score(q, x.title) })), limit),
    people: rank(users.map((u) => ({ type: 'person', id: u.id, title: u.name || u.email || '', item: u,
      s: score(q, u.name, u.email, u.phone) })), limit),
    cars: rank((data.cars || []).map((c) => ({ type: 'car', id: c.id, title: c.plate || '', item: c,
      s: score(q, c.plate, c.model, nameOf(c.driver) || c.driverName) })), limit),
    projects: rank((data.projects || []).map((p) => ({ type: 'project', id: p.id, title: p.name || '', item: p,
      s: score(q, p.name) })), limit),
  };
}

// Усі знайдені — одним списком у порядку показу (для стрілок ↑↓ і Enter)
export const flat = (groups) => [...groups.sections, ...groups.people, ...groups.cars, ...groups.projects];
