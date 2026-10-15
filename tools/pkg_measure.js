// Measure the real main-package / subpackage split.
//
// The DevTools compiles .ts with the project's typescript plugin, so the uploaded
// package holds COMPILED js (not the .ts sources). Run `npx tsc --outDir tmp/compiled`
// first, then this script adds up compiled js + wxml/wxss/json/images per package.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
const COMPILED = path.join(root, 'tmp/compiled/miniprogram');
const SRC = path.join(root, 'miniprogram');
const SUB = 'packageReading';

const ASSET_EXT = new Set(['.wxml', '.wxss', '.json', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']);

function walk(dir, cb) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, cb);
    else if (e.isFile()) cb(p);
  }
}

const acc = {
  mainJs: 0, mainAsset: 0, mainAssetN: 0,
  subJs: 0, subAsset: 0, subAssetN: 0,
};
const bigMain = [], bigSub = [];

walk(COMPILED, p => {
  if (!p.endsWith('.js')) return;
  const rel = path.relative(COMPILED, p);
  const size = fs.statSync(p).size;
  if (rel.startsWith(SUB + path.sep)) { acc.subJs += size; bigSub.push([rel, size]); }
  else { acc.mainJs += size; bigMain.push([rel, size]); }
});
walk(SRC, p => {
  if (!ASSET_EXT.has(path.extname(p).toLowerCase())) return;
  const rel = path.relative(SRC, p);
  const size = fs.statSync(p).size;
  if (rel.startsWith(SUB + path.sep)) { acc.subAsset += size; acc.subAssetN++; }
  else { acc.mainAsset += size; acc.mainAssetN++; }
});

const kb = n => (n / 1024).toFixed(0);
const main = acc.mainJs + acc.mainAsset;
const sub = acc.subJs + acc.subAsset;
const LIMIT = 2048 * 1024;

const out = [];
out.push('main package');
out.push('  compiled js      ' + kb(acc.mainJs).padStart(5) + ' KB');
out.push('  wxml/wxss/json/img ' + kb(acc.mainAsset).padStart(3) + ' KB  (' + acc.mainAssetN + ' files)');
out.push('  TOTAL            ' + kb(main).padStart(5) + ' KB / 2048 KB   headroom ' + kb(LIMIT - main) + ' KB');
out.push('');
out.push('subpackage ' + SUB);
out.push('  compiled js      ' + kb(acc.subJs).padStart(5) + ' KB');
out.push('  wxml/wxss/json/img ' + kb(acc.subAsset).padStart(3) + ' KB  (' + acc.subAssetN + ' files)');
out.push('  TOTAL            ' + kb(sub).padStart(5) + ' KB');
out.push('');
out.push('grand total ' + kb(main + sub) + ' KB');
out.push('');
out.push('largest main js:');
bigMain.sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([r, s]) => out.push('  ' + String(kb(s)).padStart(5) + ' KB  ' + r));
out.push('largest sub js:');
bigSub.sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([r, s]) => out.push('  ' + String(kb(s)).padStart(5) + ' KB  ' + r));

fs.writeFileSync(path.join(root, 'tmp', 'pkg_measure.txt'), out.join('\n'), 'utf8');
console.log('written tmp/pkg_measure.txt');
