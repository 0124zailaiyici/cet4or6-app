// Inject extracted 原文 (materials[]) into miniprogram/data/listening.ts.
//
// DRY RUN by default; pass --write to apply.
//
// Reads tmp/extracted_listening.json, produced by tools/extract_listening_pdf.py.
//
// listening.ts is exactly:
//     const listeningData = <JSON.stringify(arr, null, 2)>;\r\n
//     export default listeningData\r\n
// (verified byte-for-byte), so regenerating it from the parsed data is safe and
// yields a minimal diff. The script proves that by asserting every set EXCEPT
// the four targets serializes identically.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
const file = path.join(root, 'miniprogram/data/listening.ts');
const write = process.argv.includes('--write');

const original = fs.readFileSync(file, 'utf8');
const js = ts.transpileModule(original, { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', js)(mod, mod.exports);
const arr = mod.exports.default;

const extracted = JSON.parse(fs.readFileSync(path.join(root, 'tmp/extracted_listening.json'), 'utf8'));

// snapshot every set before mutating, so we can prove the others are untouched
const before = arr.map(l => JSON.stringify(l));

let changed = 0;
for (const [code, mats] of Object.entries(extracted)) {
  const idx = arr.findIndex(l => String(l.title || '').includes(code));
  if (idx < 0) { console.log('!! 找不到套 ' + code); continue; }
  const l = arr[idx];
  const had = l.materials ? l.materials.length : 0;
  const qs = mats.reduce((a, m) => a + m.questions.length, 0);
  const hl = mats.reduce((a, m) => a + Object.keys(m.highlights).length, 0);
  console.log('%s  id=%s  键=[%s]', code, l.id, Object.keys(l).join(','));
  console.log('   原有 materials=%d  注入 materials=%d  覆盖题数=%d  高亮=%d', had, mats.length, qs, hl);
  l.materials = mats;
  changed++;
}

// prove nothing else moved
let untouched = 0, moved = [];
arr.forEach((l, i) => {
  const isTarget = Object.keys(extracted).some(c => String(l.title || '').includes(c));
  if (!isTarget) {
    if (JSON.stringify(l) === before[i]) untouched++;
    else moved.push(String(l.title));
  }
});
console.log('');
console.log('未改动的套: %d   意外改动: %s', untouched, moved.length ? moved.join(', ') : '无');
if (moved.length) { console.error('中止：有非目标套被改动'); process.exit(1); }

const out = ('const listeningData = ' + JSON.stringify(arr, null, 2) +
  ';\nexport default listeningData\n').replace(/\n/g, '\r\n');

console.log('目标套数: %d   新文件 %d 字符 (原 %d)', changed, out.length, original.length);
if (!write) {
  console.log('');
  console.log('DRY RUN - 未写入。加 --write 应用。');
} else {
  fs.writeFileSync(file, out, 'utf8');
  console.log('');
  console.log('已写入 ' + file);
}
