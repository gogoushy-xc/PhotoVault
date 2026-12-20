'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const root = path.resolve(__dirname, '..');
const files = [
  'src/renderer/index.html',
  'src/renderer/js/app.js',
  'src/renderer/js/feed.js',
  'src/renderer/js/viewer.js',
  'src/main/main.js',
  'src/main/images.js',
  'src/main/library.js',
  'src/main/shell-integration.js',
  'src/preload.js'
];

const chars = new Set();
// Latin, digits and punctuation used by the interface.
for (let code = 32; code <= 126; code += 1) chars.add(String.fromCharCode(code));
'·×→←↑↓「」『』“”‘’—…／（）《》、，。：；！？％＋−°′″【】'.split('').forEach((c) => chars.add(c));

for (const relative of files) {
  const text = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code > 0x2e7f && code < 0xa000) chars.add(char);
  }
}

const text = [...chars].join('');
fs.mkdirSync(path.join(root, 'assets', 'fonts'), { recursive: true });
console.log('unique glyphs:', [...chars].length);

const url = `https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600&text=${encodeURIComponent(text)}&display=swap`;

function get(target) {
  return new Promise((resolve, reject) => {
    https.get(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
      }
    }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        get(response.headers.location).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode} for ${target.slice(0, 100)}`));
        response.resume();
        return;
      }
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

(async () => {
  const css = (await get(url)).toString('utf8');
  const blocks = [...css.matchAll(/@font-face\s*{([\s\S]*?)}/g)].map((match) => match[1]);
  if (!blocks.length) throw new Error('No font faces returned');
  // Google serves one variable subset for all three requested weights.
  const source = /url\((https:[^)]+)\)/.exec(blocks[0]);
  if (!source) throw new Error('Missing font URL');
  const data = await get(source[1]);
  const target = path.join(root, 'assets', 'fonts', 'liubai-ui.woff2');
  fs.writeFileSync(target, data);
  console.log('liubai-ui.woff2', data.length, 'bytes from', blocks.length, 'faces');
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
