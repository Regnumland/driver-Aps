import { T } from './i18n.js';
// Версія апки — одне джерело для інтерфейсу.
// При кожному оновленні: підняти VERSION тут, у package.json і в CACHE у sw.js
// (tests/version.test.mjs перевіряє, що вони збігаються).
export const VERSION = '0.2.20';
export const STAGE = T('альфа');
export const VERSION_LABEL = `${VERSION} ${STAGE}`;
