import fs from 'node:fs';
import { build } from 'esbuild';
const result = await build({
  entryPoints: ['main.js'],
  bundle: true,
  write: false,
  minify: true,
});
const data = (mime, path) =>
  'data:' +
  mime +
  ';base64,' +
  fs.readFileSync('assets/' + path).toString('base64');
const doc = fs
  .readFileSync('index.html', 'utf8')
  .replace('MAIN_SRC', () =>
    result.outputFiles[0].text.replaceAll('</script', '<\\/script'),
  )
  .replace('SKY_SRC', data('image/webp', 'horizon.webp'))
  .replace('STARS_SRC', data('image/svg+xml', 'stardust.svg'))
  .replace('ANTON_SRC', data('font/woff2', 'anton.woff2'))
  .replace('ARCHIVO_SRC', data('font/woff2', 'archivo.woff2'))
  .replace('FALLBACK_SRC', data('image/png', 'fallback.png'))
  .replace(
    '</html>',
    () => '<!--' + fs.readFileSync('Licenses.txt', 'utf8') + '-->\n</html>',
  );
fs.writeFileSync('Pip.html', doc);
