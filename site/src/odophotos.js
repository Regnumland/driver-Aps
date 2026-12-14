// Фото спідометра в останній день місяця: нагадування + завантаження (водій)
// та галерея по місяцях із чек-листом і ZIP-експортом (керівник / кадри).
import * as cloud from './cloud.js';
import * as feed from './feed.js';
import { carChips, carById, myCars, plate } from './cars.js';
import { carUsable } from './car-calc.js';
import { compressOdoPhoto, isOdoPhoto } from './photo.js';
import { downloadZip } from './xlsx.js';
import { monthKey, isLastDayOfMonth, shiftMonth, photoFilename, buildOdoZip, dataUrlToBytes } from './odophoto-calc.js';
import { iconText } from './icons.js';
import { T, LOCALE } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
const num = new Intl.NumberFormat(LOCALE);
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' });
const dtFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const fmtMonthLabel = (ym) => {
  const [y, m] = String(ym).split('-').map(Number);
  return cap(monthFmt.format(new Date(y, (m || 1) - 1, 1)));
};

// ---------- Водій: нагадування в останній день місяця + вікно здачі фото ----------
let dUser = null, dSub = null, dStop = null, dPhotos = [], dCarSel = null, dPhotoData = null, dProj = null;
// Вікно відкрив керівник з «Машини → Фото одометрів»: { car, month } — машина й місяць уже вибрані (і минулий)
let dFor = null;
// Проєкти цієї людини: фото бачимо лише їхніх машин (і без проєкту) — змінились проєкти, слухаємо заново
const projIds = () => (feed.state.projects || []).map((p) => p.id).sort();
// Машини, фото яких ця людина здає: власна, без проєкту і машини її проєктів (інші — не її справа)
const photoCars = () => {
  const ids = new Set(projIds());
  // зламану (на СТО) і віддану машину сфотографувати не вийде — не нагадуємо
  return myCars().filter((c) => (c.personal || !c.project || ids.has(c.project)) && carUsable(c));
};
function watchDriver() {
  const ids = projIds(), key = ids.join(',');
  if (!cloud.cloudEnabled || key === dProj) return;
  dProj = key;
  dStop?.();
  dStop = cloud.watchOdoPhotos(monthKey(), (list) => { dPhotos = list; renderDriverRemind(); }, (e) => console.warn(e), ids);
}

export function startOdoPhotosDriver(profile) {
  stopOdoPhotosDriver();
  if (!profile || profile.role === 'hr') return;
  dUser = { uid: profile.uid, name: profile.name || '' };
  dSub = feed.subscribe(() => { watchDriver(); renderDriverRemind(); });
  watchDriver();
  renderDriverRemind();
}

export function stopOdoPhotosDriver() {
  dSub?.(); dSub = null;
  dStop?.(); dStop = null;
  dUser = null; dPhotos = []; dCarSel = null; dPhotoData = null; dProj = null;
  if ($('odoPhotoRemind')) $('odoPhotoRemind').hidden = true;
  if ($('odoPhotoDlg')?.open) $('odoPhotoDlg').close();
}

function renderDriverRemind() {
  const btn = $('odoPhotoRemind');
  if (!btn) return;
  const cars = photoCars();
  const have = new Set(dPhotos.map((p) => p.car));
  const missing = cars.filter((c) => !have.has(c.id));
  btn.hidden = !(dUser && isLastDayOfMonth() && missing.length > 0);
}

function renderDlgCars() {
  if (dFor) {
    // керівник: одна машина, без вибору
    $('odoPhotoCarBox').hidden = false;
    $('odoPhotoCars').replaceChildren(plate(dFor.car.plate), dFor.car.model ? el('span', 'muted', ' ' + dFor.car.model) : '');
    const ex = cPhotos.find((p) => p.car === dFor.car.id);
    $('odoPhotoDoneBadge').hidden = !ex;
    if (ex) $('odoPhotoDoneBadge').textContent = T('За цей місяць фото вже є ({0}). Нове замінить попереднє.', [ex.driverName, dtFmt.format(ex.at)].filter(Boolean).join(', '));
    return;
  }
  const cars = photoCars();
  $('odoPhotoCarBox').hidden = !cars.length;
  if (cars.length && !carById(dCarSel)) {
    const have = new Set(dPhotos.map((p) => p.car));
    const missing = cars.find((c) => !have.has(c.id));
    dCarSel = (missing || cars.find((c) => c.driver === dUser?.uid) || cars[0]).id;
  }
  if (cars.length) carChips($('odoPhotoCars'), dCarSel, dUser?.uid, (id) => { dCarSel = id; renderDlgCars(); }, cars);
  const existing = dPhotos.find((p) => p.car === dCarSel);
  const badge = $('odoPhotoDoneBadge');
  badge.hidden = !existing;
  if (existing) {
    badge.textContent = T('За цей місяць фото вже здано ({0}). Нове замінить попереднє.', dtFmt.format(existing.at));
  }
}

function resetPhotoPreview() {
  dPhotoData = null;
  $('odoPhotoGalleryBtn').hidden = !dFor; // з галереї — лише керівник
  $('odoPhotoPreview').hidden = true;
  $('odoPhotoPreview').src = '';
  $('odoPhotoFile').value = '';
  $('odoPhotoPick').lastChild.textContent = ' ' + T('Зробити фото');
  $('odoPhotoErr').textContent = '';
}

function openOdoPhotoDlg() {
  if (!dUser) return;
  dFor = null;
  $('odoPhotoMonth').textContent = fmtMonthLabel(monthKey());
  dCarSel = null;
  renderDlgCars();
  resetPhotoPreview();
  $('odoPhotoKm').value = '';
  $('odoPhotoDlg').showModal();
}

// Керівник проєкту (машини своїх проєктів) чи адміністратор: додати / замінити фото за місяць, відкритий у вкладці
function openBossPhotoDlg(car, month) {
  if (!cProfile || !car) return;
  dFor = { car, month };
  $('odoPhotoMonth').textContent = fmtMonthLabel(month);
  renderDlgCars();
  resetPhotoPreview();
  $('odoPhotoKm').value = '';
  $('odoPhotoDlg').showModal();
}

$('odoPhotoRemind')?.addEventListener('click', openOdoPhotoDlg);
$('odoPhotoOpenBtn')?.addEventListener('click', openOdoPhotoDlg);
$('odoPhotoCancel')?.addEventListener('click', () => $('odoPhotoDlg').close());
$('odoPhotoPick')?.addEventListener('click', () => $('odoPhotoFile').click());
$('odoPhotoGalleryBtn')?.addEventListener('click', () => $('odoPhotoGallery').click());
$('odoPhotoGallery')?.addEventListener('change', (e) => { usePhoto(e.target.files?.[0]); e.target.value = ''; });
$('odoPhotoFile')?.addEventListener('change', (e) => usePhoto(e.target.files?.[0]));
// Фото з камери чи з галереї: стиснути й показати
async function usePhoto(file) {
  if (!file) return;
  $('odoPhotoErr').textContent = '';
  const pickBtn = $('odoPhotoPick');
  pickBtn.disabled = true;
  pickBtn.lastChild.textContent = ' ' + T('Стискаю фото…');
  try {
    const dataUrl = await compressOdoPhoto(file);
    dPhotoData = dataUrl;
    const prev = $('odoPhotoPreview');
    prev.src = dataUrl;
    prev.hidden = false;
    pickBtn.lastChild.textContent = ' ' + T('Інше фото');
  } catch (err) {
    $('odoPhotoErr').textContent = err?.message || T('Не вдалося обробити фото.');
    pickBtn.lastChild.textContent = ' ' + T('Зробити фото');
  } finally {
    pickBtn.disabled = false;
  }
}

$('odoPhotoForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const boss = dFor && cProfile ? dFor : null;
  if (!boss && !dUser) return;
  const cars = boss ? [] : photoCars();
  const car = boss ? boss.car : carById(dCarSel) || (cars.length === 1 ? cars[0] : null);
  if (!car) { $('odoPhotoErr').textContent = T('Вибери машину.'); return; }
  if (!isOdoPhoto(dPhotoData)) { $('odoPhotoErr').textContent = T('Спочатку зроби фото спідометра.'); return; }
  const kmRaw = String($('odoPhotoKm').value || '').replace(/\s/g, '').replace(',', '.');
  let kmVal = null;
  if (kmRaw) {
    const parsed = Math.round(Number(kmRaw));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed >= 10000000) {
      $('odoPhotoErr').textContent = T('Впиши пробіг числом або залиш поле порожнім.');
      return;
    }
    kmVal = parsed;
  }
  // водій — лише поточний місяць; керівник — місяць, відкритий у «Фото одометрів»
  const month = boss ? boss.month : monthKey();
  const who = boss ? { uid: cProfile.uid, name: cProfile.name } : dUser;
  const now = Date.now();
  const entry = {
    id: `${month}_${car.id}`,
    month,
    car: car.id,
    plate: String(car.plate || car.id).slice(0, 16),
    project: (!car.personal && car.project) || null, // проєкт машини: хто бачить фото (правила бази)
    uid: who.uid,
    driverName: String(who.name || '').slice(0, 80),
    km: kmVal,
    photo: dPhotoData,
    at: now,
    updatedAt: now,
  };
  if (boss) {
    if (month === cMonth) { cPhotos = cPhotos.filter((x) => x.id !== entry.id).concat(entry); renderCarPhotos(); }
  } else {
    dPhotos = dPhotos.filter((x) => x.id !== entry.id).concat(entry);
    renderDriverRemind();
  }
  dFor = null;
  $('odoPhotoDlg').close();
  cloud.putOdoPhoto(entry).catch((err) => {
    console.error(err);
    const box = boss ? $('cpErr') : $('odoMsg');
    if (!box) return;
    box.className = boss ? box.className : 'msg err';
    box.textContent = T('⚠ Не вдалося зберегти фото: ') + (err?.message || err);
  });
});

// ---------- Керівник: вкладка «Фото одометрів» у «Машинах» ----------
let cProfile = null, cLead = false, cSub = null, cStop = null, cMonth = monthKey(), cPhotos = [], cTab = 'list', cViewing = null, cProj = '';

function setCarsSubTab(tab) {
  cTab = tab;
  const isPhotos = tab === 'photos';
  $('carsView')?.classList.toggle('cars-photos-mode', isPhotos);
  $('carsTabList')?.classList.toggle('on', !isPhotos);
  $('carsTabList')?.setAttribute('aria-selected', String(!isPhotos));
  $('carsTabPhotos')?.classList.toggle('on', isPhotos);
  $('carsTabPhotos')?.setAttribute('aria-selected', String(isPhotos));
  if ($('carAdd')) $('carAdd').hidden = isPhotos;
  if ($('carFilter')) $('carFilter').hidden = isPhotos || $('carFilter').childElementCount < 2;
  if ($('carList')) $('carList').hidden = isPhotos;
  if ($('carEmpty')) $('carEmpty').hidden = isPhotos || ($('carList')?.childElementCount > 0);
  if ($('carPhotosPanel')) $('carPhotosPanel').hidden = !isPhotos;
  if (isPhotos && cProfile) {
    watchMonth(cMonth);
    renderCarPhotos();
  }
}

function watchMonth(ym) {
  cStop?.(); cStop = null;
  cMonth = ym;
  cProj = projIds().join(',');
  if (!cProfile || !cloud.cloudEnabled) return;
  if ($('cpErr')) $('cpErr').textContent = '';
  cStop = cloud.watchOdoPhotos(
    ym,
    (list) => { cPhotos = list; renderCarPhotos(); },
    (e) => {
      console.error(e);
      if ($('cpErr')) $('cpErr').textContent = T('⚠ Не вдалося завантажити фото: ') + (e?.message || e);
    },
    projIds(),
  );
}

const managedCars = () => {
  const all = feed.state.cars || [];
  return cLead ? all.filter((c) => (feed.state.projects || []).some((p) => p.id === c.project)) : all;
};

function renderCarPhotos() {
  if (!cProfile || $('carsView').hidden || cTab !== 'photos') return;
  $('cpMonthLabel').textContent = fmtMonthLabel(cMonth);
  const cars = [...managedCars()].sort((a, b) => a.plate.localeCompare(b.plate, 'uk'));
  const byCar = new Map(cPhotos.map((p) => [p.car, p]));
  const visiblePhotos = cars.map((c) => byCar.get(c.id)).filter(Boolean);
  $('cpSummary').textContent = cars.length
    ? T('Здано: {0} з {1}', visiblePhotos.length, cars.length)
    : T('Немає машин у парку.');
  $('cpZipBtn').disabled = visiblePhotos.length === 0;
  $('cpEmpty').hidden = cars.length > 0;
  $('cpGrid').replaceChildren(...cars.map((c) => {
    const p = byCar.get(c.id);
    const card = el('li', 'card cp-card' + (p ? ' has' : ' miss'));
    if (p) {
      const btn = el('button', 'cp-thumb-btn');
      btn.type = 'button';
      btn.setAttribute('aria-label', T('Відкрити фото {0}', c.plate));
      const img = el('img', 'cp-thumb');
      img.src = p.photo;
      img.alt = c.plate;
      img.loading = 'lazy';
      btn.append(img);
      btn.addEventListener('click', () => openPhotoView(p, c));
      card.append(btn);
    } else {
      const ph = el('div', 'cp-miss');
      ph.append(iconText(el('span'), 'camera', T('Немає фото')));
      // керівник сам додає фото, коли потрібно (і за минулий місяць)
      const add = el('button', 'btn small start cp-add');
      add.type = 'button';
      iconText(add, 'plus', T('Додати фото'));
      add.addEventListener('click', () => openBossPhotoDlg(c, cMonth));
      ph.append(add);
      card.append(ph);
    }
    const meta = el('div', 'cp-meta');
    const head = el('div', 'cp-row');
    head.append(plate(c.plate), el('span', 'cp-badge ' + (p ? 'ok' : 'wait'), p ? T('Здано') : T('Очікується')));
    meta.append(head);
    if (c.model) meta.append(el('b', 'cp-model', c.model));
    if (p) {
      const subParts = [p.driverName || c.driverName, dtFmt.format(p.at)];
      if (Number.isFinite(p.km)) subParts.unshift(T('{0} км', num.format(p.km)));
      meta.append(el('small', 'muted', subParts.filter(Boolean).join(' · ')));
    } else {
      meta.append(el('small', 'muted', c.driverName || T('Водія не закріплено')));
    }
    card.append(meta);
    return card;
  }));
}

function openPhotoView(p, car) {
  cViewing = p;
  $('opvPlate').replaceChildren(plate(p.plate), car?.model ? el('span', 'muted', car.model) : '');
  $('opvImg').src = p.photo;
  $('opvImg').alt = p.plate;
  const info = [
    p.driverName,
    dtFmt.format(p.at),
    Number.isFinite(p.km) ? T('{0} км', num.format(p.km)) : null,
  ].filter(Boolean).join(' · ');
  $('opvMeta').textContent = info;
  $('opvReplace').hidden = !managedCars().some((c) => c.id === p.car);
  $('opvDlg').showModal();
}

export function startCarPhotos(profile) {
  stopCarPhotos();
  cProfile = profile;
  cLead = profile?.role === 'lead';
  cMonth = monthKey();
  // Керівник проєкту: проєкти завантажились чи змінились — слухаємо фото заново
  cSub = feed.subscribe(() => { if (cTab === 'photos' && cStop && projIds().join(',') !== cProj) watchMonth(cMonth); renderCarPhotos(); });
  setCarsSubTab(cTab);
}

export function stopCarPhotos() {
  cSub?.(); cSub = null;
  cStop?.(); cStop = null;
  cProfile = null; cPhotos = []; cViewing = null;
  if ($('opvDlg')?.open) $('opvDlg').close();
}

$('carsTabList')?.addEventListener('click', () => setCarsSubTab('list'));
$('carsTabPhotos')?.addEventListener('click', () => setCarsSubTab('photos'));
$('cpPrev')?.addEventListener('click', () => watchMonth(shiftMonth(cMonth, -1)));
$('cpNext')?.addEventListener('click', () => watchMonth(shiftMonth(cMonth, 1)));
$('cpZipBtn')?.addEventListener('click', () => {
  const cars = new Set(managedCars().map((c) => c.id));
  const list = cPhotos.filter((p) => cars.has(p.car));
  if (!list.length) return;
  downloadZip(buildOdoZip(list), `odo-photos-${cMonth}.zip`);
});
$('opvClose')?.addEventListener('click', () => $('opvDlg').close());
$('opvReplace')?.addEventListener('click', () => {
  if (!cViewing) return;
  const car = managedCars().find((c) => c.id === cViewing.car);
  if (!car) return;
  const month = cViewing.month;
  $('opvDlg').close();
  openBossPhotoDlg(car, month);
});
$('opvDownload')?.addEventListener('click', () => {
  if (!cViewing) return;
  const bytes = dataUrlToBytes(cViewing.photo);
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: photoFilename(cViewing) });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
});
$('opvDelete')?.addEventListener('click', () => {
  if (!cViewing || !confirm(T('Видалити фото {0} за {1}?', cViewing.plate, fmtMonthLabel(cViewing.month)))) return;
  const id = cViewing.id;
  cPhotos = cPhotos.filter((x) => x.id !== id);
  $('opvDlg').close();
  renderCarPhotos();
  cloud.removeOdoPhoto(id).catch((e) => {
    console.error(e);
    if ($('cpErr')) $('cpErr').textContent = T('⚠ Не вдалося видалити фото: ') + (e?.message || e);
  });
});
