// Чисті функції для щомісячних фото одометра (без DOM/Firebase — легко тестуються).
import { buildZip } from './xlsx.js';

/** Повертає ключ місяця 'YYYY-MM' у локальному часі. */
export function monthKey(ms = Date.now()) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** True, якщо вказана дата — останній календарний день місяця (28/29/30/31). */
export function isLastDayOfMonth(ms = Date.now()) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getDate() === 1;
}

/** Зсуває 'YYYY-MM' на delta місяців (+1 / -1). */
export function shiftMonth(ym, delta) {
  const [y, m] = String(ym || monthKey()).split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return monthKey(d.getTime());
}

/** Ім'я JPG-файлу для архіву або окремого завантаження. */
export function photoFilename(p) {
  const safePlate = String(p?.plate || p?.car || 'car').replace(/[^A-Za-z0-9_-]/g, '');
  const kmPart = Number.isFinite(p?.km) ? `_${p.km}km` : '';
  return `${p?.month || monthKey()}_${safePlate || 'car'}${kmPart}.jpg`;
}

/** Перетворює data:image/jpeg;base64,... на Uint8Array. */
export function dataUrlToBytes(dataUrl) {
  const idx = String(dataUrl || '').indexOf(',');
  if (idx < 0) return new Uint8Array(0);
  const b64 = dataUrl.slice(idx + 1);
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
}

/** Пакує всі валідні фото місяця у ZIP-архів (без стиснення — для JPEG оптимально). */
export function buildOdoZip(photos) {
  const used = new Set();
  const files = [];
  for (const p of photos || []) {
    if (!p?.photo || typeof p.photo !== 'string') continue;
    let name = photoFilename(p);
    if (used.has(name)) {
      const base = name.replace(/\.jpg$/, '');
      let n = 2;
      while (used.has(`${base}_${n}.jpg`)) n++;
      name = `${base}_${n}.jpg`;
    }
    used.add(name);
    files.push([name, dataUrlToBytes(p.photo)]);
  }
  return buildZip(files);
}

/** Повертає машини парку, для яких ще немає фото за цей місяць. */
export function missingCarsForMonth(cars, photos) {
  const have = new Set((photos || []).map((p) => p.car));
  return (cars || []).filter((c) => !have.has(c.id));
}
