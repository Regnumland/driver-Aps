// Статус машини (чиста логіка, tests/carstatus.test.mjs). Див. site/src/car-calc.js:
// cars/{id}.st = { s: 'active'|'idle'|'broken'|'gone', at, by, byName, note, until, auto }
const STATES = ['active', 'idle', 'broken', 'gone'];
const stateOf = (car) => (STATES.includes(car?.st?.s) ? car.st.s : 'idle');

// Водій повідомив «Машина зламалась»
export function brokenBy(uid, name, note, now) {
  return { s: 'broken', at: now, by: uid, byName: String(name || '').slice(0, 60), note: String(note || '').trim().slice(0, 120), until: null, auto: false };
}

// Запис в історію статусу (cars/{id}/log) — лише коли статус справді змінився (новий st.at)
export function logEntry(before, after) {
  const st = after?.st;
  if (!st || before?.st?.at === st.at) return null;
  return { s: stateOf(after), at: st.at, by: st.by || null, byName: st.byName || '', note: st.note || '', until: st.until || null, auto: !!st.auto };
}

// Кому сказати: машину зламали чи віддали (і раніше вона такою не була) — адміністраторам і керівникам
// проєкту машини, крім того, хто змінив
export function alertUids(before, after, managers, leads) {
  const s = after?.st?.s;
  if (!['broken', 'gone'].includes(s) || before?.st?.s === s) return [];
  return [...new Set([...managers, ...leads])].filter((u) => u !== after.st.by);
}

// Віддані машини, які мали повернутись сьогодні
export const dueBack = (cars, todayKey) => cars.filter((c) => stateOf(c) === 'gone' && c.st.until === todayKey);
