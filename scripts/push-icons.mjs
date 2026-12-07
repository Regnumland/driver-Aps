// Іконки пуш-сповіщень: site/push/<вид>.png (192×192: логотип апки, у кутку — кругла кольорова позначка виду;
// позначка повністю всередині вписаного кола — Android часто обрізає картинку сповіщення до кола)
// і site/push/b-<вид>.png (96×96, білий значок на прозорому — маленька іконка в рядку стану Android).
// Вид — поле icon у functions/messages.js. Перегенерувати: node scripts/push-icons.mjs (потрібен Playwright),
// потім стиснути (усі 26 файлів — десятки КБ замість сотень; без помітної різниці):
//   python3 -c "from PIL import Image;import glob;[Image.open(f).convert('RGBA').quantize(16 if '/b-' in f else 192,method=2,dither=0).save(f,optimize=True) for f in glob.glob('site/push/*.png')]"
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { svg } from '../site/src/icons.js';

export const PUSH_ICONS = {
  notice: ['megaphone', '#38bdf8', '#0284c7'],
  important: ['warn', '#f87171', '#dc2626'],
  task: ['car', '#fbbf24', '#d97706'],
  off: ['umbrella', '#2dd4bf', '#0d9488'],
  taken: ['userCheck', '#60a5fa', '#2563eb'],
  onway: ['road', '#a78bfa', '#7c3aed'],
  done: ['checkCircle', '#4ade80', '#16a34a'],
  declined: ['undo', '#fb7185', '#e11d48'],
  pending: ['userPlus', '#f472b6', '#db2777'],
  remind: ['alarm', '#fbbf24', '#d97706'],
  monthly: ['repeat', '#a78bfa', '#7c3aed'],
  km: ['gauge', '#2dd4bf', '#0d9488'],
  long: ['clock', '#fb923c', '#ea580c'],
  holiday: ['party', '#f87171', '#dc2626'],
  closed: ['ban', '#fbbf24', '#d97706'],
  short: ['clock', '#60a5fa', '#2563eb'],
  pay: ['cash', '#4ade80', '#16a34a'],
  test: ['check', '#4ade80', '#16a34a'],
};

const OUT = new URL('../site/push/', import.meta.url);
const style = 'svg.i{stroke:#fff;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}svg.i .f{fill:#fff;stroke:none}*{margin:0}';
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  mkdirSync(OUT, { recursive: true });
  const { chromium } = createRequire(import.meta.url)('playwright');
  const LOGO = 'data:image/png;base64,' + readFileSync(new URL('../site/icon-192.png', import.meta.url)).toString('base64');
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [kind, [glyph, c1, c2]] of Object.entries(PUSH_ICONS)) {
    await p.setViewportSize({ width: 192, height: 192 });
    await p.setContent(`<style>${style}body{width:192px;height:192px;position:relative;background:transparent}
      .logo{position:absolute;inset:0;width:192px;height:192px}
      .b{position:absolute;left:86px;top:86px;width:80px;height:80px;border-radius:50%;display:grid;place-items:center;
        background:linear-gradient(140deg,${c1},${c2});box-shadow:0 0 0 5px #fff,0 4px 10px 5px rgba(0,0,0,.25)}
      .b svg{width:48px;height:48px}.b svg.i{stroke-width:2.4}</style><img class="logo" src="${LOGO}"><div class="b">${svg(glyph)}</div>`);
    await p.screenshot({ path: new URL(`${kind}.png`, OUT).pathname, omitBackground: true });
    await p.setViewportSize({ width: 96, height: 96 });
    await p.setContent(`<style>${style}body{width:96px;height:96px;display:grid;place-items:center;background:transparent}svg{width:80px;height:80px}svg.i{stroke-width:2.4}</style>${svg(glyph)}`);
    await p.screenshot({ path: new URL(`b-${kind}.png`, OUT).pathname, omitBackground: true });
  }
  await b.close();
  console.log('✓ site/push:', Object.keys(PUSH_ICONS).length, 'видів');
}
