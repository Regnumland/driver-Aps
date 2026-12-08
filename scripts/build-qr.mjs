// Збирає генератор QR-кодів (qrcode-generator, MIT) в один файл site/vendor/qrcode.js —
// без CDN: QR запрошення малюється прямо в апці, навіть без інтернету.
import { build } from 'esbuild';

await build({
  // Ліцензія MIT вимагає зберегти повідомлення про автора — на початку файлу
  banner: { js: `/*! qrcode-generator 2.0.4 — Copyright (c) 2009 Kazuhiko Arase — MIT license (http://www.opensource.org/licenses/mit-license.php).
 * The word 'QR Code' is registered trademark of DENSO WAVE INCORPORATED. */` },
  stdin: {
    contents: `export { default } from 'qrcode-generator';`,
    resolveDir: process.cwd(),
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  legalComments: 'inline',
  outfile: 'site/vendor/qrcode.js',
});
console.log('✅ site/vendor/qrcode.js');
