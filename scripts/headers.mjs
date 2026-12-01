// Захисні заголовки сайту (site/firebase.json → hosting.headers) і хеші вбудованих <script> в index.html.
// CSP дозволяє лише ці вбудовані скрипти (за хешем) — змінив скрипт в index.html → онови хеш у firebase.json
// (tests/headers.test.mjs підкаже точне значення). Локальний сервер (scripts/serve.mjs) віддає ті самі заголовки.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');

export function inlineScriptHashes(html = readFileSync(path.join(site, 'index.html'), 'utf8')) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
}

// Захисні заголовки (правило hosting.headers із source "**" — для всіх сторінок і файлів)
export function securityHeaders() {
  const cfg = JSON.parse(readFileSync(path.join(site, 'firebase.json'), 'utf8'));
  const rule = (cfg.hosting.headers || []).find((r) => r.source === '**');
  return Object.fromEntries((rule?.headers || []).map((h) => [h.key, h.value]));
}
