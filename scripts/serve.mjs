/* Простий статичний сервер для site/ — без залежностей.
 * Запуск: npm start  (або: node scripts/serve.mjs [порт])
 * Порт за замовчуванням: 5173. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders } from './headers.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const PORT = Number(process.argv[2] || process.env.PORT || 5173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/* Service worker працює лише через HTTPS або localhost — localhost підходить. */
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
    let data;
    try { data = await readFile(file); }
    catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    const info = await stat(file);
    /* без кешу, як на Firebase Hosting — завжди свіжі файли; service worker має власний кеш */
    // Ті самі захисні заголовки, що й на Firebase Hosting (+ емулятор бази для ?emulator)
    const sec = securityHeaders();
    if (sec['Content-Security-Policy']) {
      sec['Content-Security-Policy'] = sec['Content-Security-Policy'].replace('connect-src', 'connect-src http://127.0.0.1:8080 http://127.0.0.1:9099 http://127.0.0.1:5001 ws://127.0.0.1:8080');
    }
    delete sec['Strict-Transport-Security']; // локально — http
    res.writeHead(200, {
      ...sec,
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
});

server.listen(PORT, () => {
  console.log(`✅ Driver-Aps:  http://localhost:${PORT}/`);
});
