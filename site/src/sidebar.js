// Бічне меню на ПК: згортання у смужку значків (запам'ятовується на пристрої), підказки
// біля значків у згорнутому меню, пошук по пунктах меню (Ctrl K), приховування порожніх розділів.
// На телефоні меню інше (нижня панель і шторка «Меню») — тут нічого не змінюється.
import { T } from './i18n.js';

const KEY = 'driver-side-mini';
const $ = (id) => document.getElementById(id);
const pc = () => matchMedia('(min-width: 900px)').matches;
const body = document.body;
const sb = $('sidebar');
const tog = $('sideToggle');
const tip = $('sideTip');
const input = $('sideSearchInput');

function stored() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
const isMini = () => body.classList.contains('side-mini');

function setMini(v) {
  body.classList.toggle('side-mini', v);
  tog.setAttribute('aria-label', v ? T('Розгорнути меню') : T('Згорнути меню'));
  hideTip();
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* немає доступу */ }
}

// Розділ «Керування» тощо ховається, коли в ньому немає жодного видимого пункту
export function syncSideSections() {
  for (const sec of sb.querySelectorAll('.side-sec')) {
    const nav = sec.nextElementSibling;
    sec.hidden = ![...nav.querySelectorAll('button')].some((b) => !b.hidden && !b.classList.contains('side-miss'));
  }
}

function filter() {
  const q = input.value.trim().toLowerCase();
  for (const b of sb.querySelectorAll('.side-nav button')) b.classList.toggle('side-miss', !!q && !b.textContent.toLowerCase().includes(q));
  syncSideSections();
}
function clearSearch() {
  if (!input.value) return;
  input.value = '';
  filter();
}

function openSearch() {
  if (isMini()) setMini(false);
  setTimeout(() => input.focus(), 50);
}

function hideTip() { tip.classList.remove('show'); }
function showTip(el) {
  const text = el.dataset.tip || el.querySelector('.side-lbl')?.textContent.trim()
    || (el.classList.contains('side-user') ? $('userName').textContent : '');
  if (!text) return hideTip();
  tip.textContent = text;
  const r = el.getBoundingClientRect();
  tip.style.left = `${sb.getBoundingClientRect().right + 12}px`;
  tip.style.top = `${r.top + r.height / 2}px`;
  tip.classList.add('show');
}

$('sideSearch').dataset.tip = T('Пошук');
setMini(stored());
tog.addEventListener('click', () => setMini(!isMini()));
input.addEventListener('input', filter);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { clearSearch(); input.blur(); }
  if (e.key === 'Enter') { sb.querySelector('.side-nav button:not([hidden]):not(.side-miss)')?.click(); clearSearch(); input.blur(); }
});
// згорнуте меню: натиск на лупу — розгорнути й почати пошук
$('sideSearch').addEventListener('mousedown', (e) => { if (isMini()) { e.preventDefault(); openSearch(); } });
// вибрали пункт — пошук очищується
for (const b of sb.querySelectorAll('.side-nav button')) b.addEventListener('click', clearSearch);
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && pc() && body.classList.contains('app-on')) { e.preventDefault(); openSearch(); }
});

sb.addEventListener('mouseover', (e) => {
  const el = e.target.closest('.side-nav button, #sideSearch, .side-user, #logoutBtn');
  if (!pc() || !isMini() || !el) return hideTip();
  showTip(el);
});
sb.addEventListener('mouseleave', hideTip);
addEventListener('scroll', hideTip, { passive: true });
