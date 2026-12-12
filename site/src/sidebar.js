// Бічне меню на ПК: згортання у смужку значків (запам'ятовується на пристрої), підказки
// біля значків у згорнутому меню, пошук по апці (Ctrl K), приховування порожніх розділів.
// Пошук: розділи, люди, машини, проєкти — з даних, які апка вже завантажила (feed.state), без запитів до бази.
// Кожен бачить лише своє: людей — адміністратор і керівник проєкту (його люди), машини й проєкти — хто має ці вкладки.
// На телефоні меню інше (нижня панель і шторка «Меню») — тут нічого не змінюється.
import { T } from './i18n.js';
import * as feed from './feed.js';
import { searchAll, flat } from './search-calc.js';
import { avatarEl } from './photo.js';
import { carState } from './car-calc.js';
import { plate, ST_NAME, openCarById } from './cars.js';
import { openStaff } from './manager.js';
import { focusProject } from './projects.js';

const KEY = 'driver-side-mini';
const $ = (id) => document.getElementById(id);
const pc = () => matchMedia('(min-width: 900px)').matches;
const body = document.body;
const sb = $('sidebar');
const tog = $('sideToggle');
const tip = $('sideTip');
const input = $('sideSearchInput');
const box = $('sideResults');
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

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
    sec.hidden = ![...nav.querySelectorAll('button')].some((b) => !b.hidden);
  }
}

// ---------- Пошук ----------
const navBtn = (tab) => sb.querySelector(`.side-nav button[data-tab="${tab}"]`);
const hasTab = (tab) => !!navBtn(tab) && !navBtn(tab).hidden;
const ROLE = { manager: T('Адміністратор'), lead: T('Керівник проєкту'), driver: T('Водій'), hr: T('Кадри'), disabled: T('Доступ закрито') };

let results = [], active = 0;

function data() {
  const st = feed.state;
  const sections = [...sb.querySelectorAll('.side-nav button[data-tab]')].filter((b) => !b.hidden)
    .map((b) => ({ id: b.dataset.tab, title: b.querySelector('.side-lbl')?.textContent.trim() || '' }));
  return {
    sections,
    users: hasTab('manager') ? st.users : [],
    // керівник проєкту — лише машини своїх проєктів (як на вкладці «Машини»)
    cars: !hasTab('cars') ? [] : st.user?.role === 'lead' ? st.cars.filter((c) => st.projects.some((p) => p.id === c.project)) : st.cars,
    projects: hasTab('projects') ? st.projects : [],
  };
}

const nameOf = (uid) => feed.state.users.find((u) => u.id === uid)?.name || '';
function row(r) {
  const b = el('button', 'side-res');
  b.type = 'button';
  b.setAttribute('role', 'option');
  const ico = el('span', 'sr-ico');
  const txt = el('span', 'sr-txt');
  let title = r.title, sub = '';
  if (r.type === 'section') {
    ico.innerHTML = navBtn(r.id)?.querySelector('.ico')?.innerHTML || '';
  } else if (r.type === 'person') {
    const u = r.item;
    ico.append(avatarEl(u.name, u.photo, 'sm'));
    sub = [u.kind === 'emp' ? T('Працівник') : ROLE[u.role] || '', u.email].filter(Boolean).join(' · ');
  } else if (r.type === 'car') {
    const c = r.item;
    ico.classList.add('sr-car');
    ico.append(plate(c.plate));
    title = c.model || c.plate;
    sub = [nameOf(c.driver) || c.driverName || T('— без водія —'), ST_NAME[carState(c)]].filter(Boolean).join(' · ');
  } else if (r.type === 'project') {
    ico.innerHTML = navBtn('projects')?.querySelector('.ico')?.innerHTML || '';
    const n = new Set([...(r.item.members || []), ...(r.item.emps || [])]).size;
    sub = T('Людей: {0}', n);
  }
  txt.append(el('b', '', title));
  if (sub) txt.append(el('small', '', sub));
  b.append(ico, txt);
  return b;
}

function render() {
  const q = input.value.trim();
  if (!q) { closeResults(); return; }
  const g = searchAll(q, data());
  results = flat(g);
  active = Math.min(active, Math.max(results.length - 1, 0));
  box.replaceChildren();
  const groups = [[T('Розділи'), g.sections], [T('Люди'), g.people], [T('Машини'), g.cars], [T('Проєкти'), g.projects]];
  let i = 0;
  for (const [name, list] of groups) {
    if (!list.length) continue;
    box.append(el('div', 'sr-head', name));
    for (const r of list) {
      const b = row(r);
      const idx = i++;
      b.classList.toggle('on', idx === active);
      b.addEventListener('mouseenter', () => setActive(idx));
      b.addEventListener('click', () => go(results[idx]));
      box.append(b);
    }
  }
  if (!results.length) box.append(el('p', 'sr-empty', T('Нічого не знайдено')));
  const r = $('sideSearch').getBoundingClientRect();
  box.style.left = `${sb.getBoundingClientRect().right + 12}px`;
  box.style.top = `${r.top}px`;
  box.hidden = false;
}

function setActive(i) {
  active = i;
  box.querySelectorAll('.side-res').forEach((b, k) => b.classList.toggle('on', k === i));
  box.querySelectorAll('.side-res')[i]?.scrollIntoView({ block: 'nearest' });
}

function closeResults() { box.hidden = true; results = []; active = 0; }
function clearSearch() {
  input.value = '';
  closeResults();
}

// Відкрити знайдене: перейти на вкладку, далі — людина / машина / проєкт
function go(r) {
  if (!r) return;
  clearSearch();
  input.blur();
  if (r.type === 'section') { navBtn(r.id)?.click(); return; }
  if (r.type === 'person') { navBtn('manager')?.click(); openStaff(r.id); return; }
  if (r.type === 'car') { navBtn('cars')?.click(); openCarById(r.id); return; }
  if (r.type === 'project') { navBtn('projects')?.click(); focusProject(r.id); }
}

function openSearch() {
  if (isMini()) setMini(false);
  setTimeout(() => input.focus(), 50);
}

// ---------- Підказки біля значків (згорнуте меню) ----------
function hideTip() { tip.classList.remove('show'); }
function showTip(n) {
  const text = n.dataset.tip || n.querySelector('.side-lbl')?.textContent.trim()
    || (n.classList.contains('side-user') ? $('userName').textContent : '');
  if (!text) return hideTip();
  tip.textContent = text;
  const r = n.getBoundingClientRect();
  tip.style.left = `${sb.getBoundingClientRect().right + 12}px`;
  tip.style.top = `${r.top + r.height / 2}px`;
  tip.classList.add('show');
}

$('sideSearch').dataset.tip = T('Пошук');
setMini(stored());
tog.addEventListener('click', () => setMini(!isMini()));
input.addEventListener('input', () => { active = 0; render(); });
input.addEventListener('focus', () => { if (input.value.trim()) render(); });
// клік по панелі не забирає фокус з поля; поле втратило фокус — панель ховається
box.addEventListener('mousedown', (e) => e.preventDefault());
input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) box.hidden = true; }, 120));
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { clearSearch(); input.blur(); }
  else if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setActive((active + 1) % results.length); }
  else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); setActive((active - 1 + results.length) % results.length); }
  else if (e.key === 'Enter') { e.preventDefault(); go(results[active]); }
});
// дані змінились (напр., нова людина) — оновити відкриті результати
feed.subscribe(() => { if (!box.hidden) render(); });
// згорнуте меню: натиск на лупу — розгорнути й почати пошук
$('sideSearch').addEventListener('mousedown', (e) => { if (isMini()) { e.preventDefault(); openSearch(); } });
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && pc() && body.classList.contains('app-on')) { e.preventDefault(); openSearch(); }
});
addEventListener('resize', () => { if (!box.hidden) render(); });

sb.addEventListener('mouseover', (e) => {
  const n = e.target.closest('.side-nav button, #sideSearch, .side-user, #logoutBtn');
  if (!pc() || !isMini() || !n) return hideTip();
  showTip(n);
});
sb.addEventListener('mouseleave', hideTip);
addEventListener('scroll', hideTip, { passive: true });
