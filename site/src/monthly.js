// Щомісячні нагадування (подія календаря з «Повторювати щомісяця») для водія:
//   на «Мій час» висить картка, поки не натисне «Зроблено»;
//   перше «Почати роботу» за день спершу показує вікно з нагадуванням.
// Що вже показано / зроблено — на цьому телефоні (localStorage), на один день.
import * as feed from './feed.js';
import * as cloud from './cloud.js';
import { monthlyFor } from './calendar-calc.js';
import { dayKey } from './mileage-calc.js';
import { T } from './i18n.js';
import { iconText, iconEl } from './icons.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const KEY = 'driver-monthly';

let uid = null, name = '', unsub = null, onDone = null, stopDone = null;
let serverDone = new Set(); // «Зроблено» з бази (з будь-якого телефона)

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return s.day === dayKey(Date.now()) ? s : { day: dayKey(Date.now()), done: [], shown: false };
  } catch { return { day: dayKey(Date.now()), done: [], shown: false }; }
}
function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* сховище недоступне */ } }

// Сьогоднішні нагадування цієї людини, ще не позначені «Зроблено»
export function todayList() {
  if (!uid) return [];
  const st = feed.state, s = load();
  return monthlyFor(st.events, st.projects, uid, dayKey(Date.now())).filter((e) => !s.done.includes(e.id) && !serverDone.has(e.id));
}

export function startMonthly(profile) {
  stopMonthly();
  if (profile.role !== 'driver') return;
  uid = profile.uid;
  name = profile.name || '';
  unsub = feed.subscribe(() => render());
  stopDone = cloud.watchMyDone(uid, dayKey(Date.now()), (list) => { serverDone = new Set(list.map((d) => d.event)); render(); }, (e) => console.warn(e));
}

export function stopMonthly() {
  unsub?.(); unsub = null; uid = null;
  stopDone?.(); stopDone = null; serverDone = new Set();
  $('monthRemind').hidden = true;
}

// «Зроблено»: одразу на цьому телефоні + у базу (бачать адміністратор, кадри й керівник проєкту)
function markDone(e) {
  const s = load();
  if (!s.done.includes(e.id)) s.done.push(e.id);
  save(s);
  render();
  cloud.putMonthlyDone(e, dayKey(Date.now()), uid, name).catch((err) => console.error(err));
}

function card(e, withBtn) {
  const box = el('div', 'mr-item');
  const txt = el('div', 'mr-txt');
  txt.append(el('b', '', e.title + (e.time ? T(' о {0}', e.time) : '')));
  if (e.note) txt.append(el('small', '', e.note));
  const ico = el('span', 'mr-ico rep-tile');
  ico.append(iconEl('repeat'));
  box.append(ico, txt);
  if (withBtn) {
    const b = iconText(el('button', 'btn small start'), 'check', T('Зроблено'));
    b.type = 'button';
    b.addEventListener('click', () => markDone(e));
    box.append(b);
  }
  return box;
}

export function render() {
  const list = todayList();
  const box = $('monthRemind');
  box.hidden = !list.length;
  if (!list.length) { box.replaceChildren(); return; }
  box.replaceChildren(el('div', 'mr-head', T('Нагадування на сьогодні')), ...list.map((e) => card(e, true)));
}

// Перед першим «Почати роботу» за день
export const needsMonthly = () => !load().shown && todayList().length > 0;

export function askMonthly(next) {
  onDone = next;
  const s = load(); s.shown = true; save(s);
  $('mrList').replaceChildren(...todayList().map((e) => card(e, false)));
  $('mrDlg').showModal();
}

function finish() {
  if ($('mrDlg').open) $('mrDlg').close();
  const f = onDone; onDone = null;
  f?.();
}
$('mrOk').addEventListener('click', finish);
$('mrDlg').addEventListener('cancel', (e) => { e.preventDefault(); finish(); });
