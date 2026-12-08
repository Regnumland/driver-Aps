// Календар: одна кнопка «+ Додати» → «Що додаємо?» (шторка знизу) → відповідне вікно.
// У кожному вікні нового запису вгорі — поле «Що додаємо» (як вибір проєкту): натиснув — знову список.
// Хто що бачить: «Для роботи» — усі з календарем; «Для фірми / проєкту» — адміністратор і керівник проєкту.
import { svgFit } from './icons.js';
import { T } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });

// Вид запису: значок, колір, назва, підказка, група
export const ADD_KINDS = [
  // «Потрібен водій» — першим: найчастіше потрібне саме завдання (медкомісія, перевезення людей)
  { id: 'task', icon: 'alarm', color: '#fbbf24', label: T('Потрібен водій'), hint: T('Завдання — водії зможуть узяти'), group: 'work' },
  { id: 'event', icon: 'calendar', color: '#60a5fa', label: T('Подія'), hint: T('Лише запис у календарі — водії не беруть'), group: 'work' },
  { id: 'monthly', icon: 'repeat', color: '#2dd4bf', label: T('Щомісячне нагадування'), hint: T('Того ж числа щомісяця'), group: 'work' },
  { id: 'off', icon: 'umbrella', color: '#94a3b8', label: T('Мене не буде (вихідний)'), hint: T('Свій вихідний на день чи кілька'), group: 'work' },
  { id: 'holiday', icon: 'party', color: '#f87171', label: T('Свято'), hint: T('Ніхто не працює'), group: 'firm' },
  { id: 'closed', icon: 'ban', color: '#fbbf24', label: T('Не працюємо'), hint: T('Немає замовлень, інвентаризація'), group: 'firm' },
  { id: 'short', icon: 'clock', color: '#60a5fa', label: T('Короткий день'), hint: T('Працюємо до певної години'), group: 'firm' },
  { id: 'pay', icon: 'cash', color: '#4ade80', label: T('Зарплата'), hint: T('Щомісяця чи разово'), group: 'firm' },
  { id: 'advance', icon: 'cash', color: '#4ade80', label: T('Аванс'), hint: '', group: 'firm' },
];
const byId = (id) => ADD_KINDS.find((k) => k.id === id);

// Які види доступні: firm — чи може додавати неробочі дні й зарплату
export const kindsFor = ({ firm }) => ADD_KINDS.filter((k) => k.group === 'work' || firm);

let handlers = {}, allowed = () => ({ firm: false }), current = null;
// h: { open(kind) } — відкрити вікно для виду; can() → { firm }
export function initAddMenu(h, can) { handlers = h; allowed = can; }

function tile(k) {
  const s = el('span', 'add-ki');
  s.style.setProperty('--c', k.color);
  s.innerHTML = svgFit(k.icon);
  return s;
}

// Шторка «Що додаємо?»
export function openAddMenu(cur = null) {
  current = cur;
  const list = $('addList');
  list.replaceChildren();
  const ks = kindsFor(allowed());
  for (const [g, title] of [['work', T('Для роботи')], ['firm', T('Для фірми / проєкту')]]) {
    const items = ks.filter((k) => k.group === g);
    if (!items.length) continue;
    if (ks.some((k) => k.group === 'firm')) list.append(el('div', 'add-grp', title));
    for (const k of items) {
      const b = el('button', 'add-opt' + (k.id === current ? ' on' : ''));
      b.type = 'button';
      const text = el('span', 'add-text');
      text.append(el('b', '', k.label));
      if (k.hint) text.append(el('small', '', k.hint));
      b.append(tile(k), text);
      if (k.id === current) b.append(el('span', 'add-ok', '✓'));
      b.addEventListener('click', () => { $('addDlg').close(); handlers.open(k.id); });
      list.append(b);
    }
  }
  $('addDlg').showModal();
}

// Поле «Що додаємо» вгорі вікна нового запису (box — контейнер у вікні; dlg — саме вікно)
export function kindField(box, kind, dlg) {
  box.replaceChildren();
  box.hidden = !kind;
  if (!kind) return;
  const k = byId(kind);
  box.append(el('div', 'field-label', T('Що додаємо')));
  const b = el('button', 'add-sel');
  b.type = 'button';
  b.append(tile(k), el('span', '', k.label), el('span', 'add-chev', '▾'));
  b.addEventListener('click', () => { $(dlg).close(); openAddMenu(kind); });
  box.append(b);
}

$('addDlg').addEventListener('click', (e) => { if (e.target === $('addDlg')) $('addDlg').close(); }); // натиснув поза шторкою
$('addCancel').addEventListener('click', () => $('addDlg').close());
