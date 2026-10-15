// Generate the two lightweight data files the MAIN package needs, now that the
// reading content lives in the packageReading subpackage (a main-package module
// cannot require a subpackage module):
//
//   miniprogram/data/readings_index.ts   { id, title, sectionType, correctAnswers }
//       -> statistics.ts / profile.ts only ever read .correctAnswers off a record
//          found by id, so this is all they need (34 KB instead of 880 KB).
//
//   miniprogram/data/vocab_extracted.ts  the precomputed "words found in real
//       exam passages" list that vocab.ts used to build by scanning every
//       reading passage at runtime. Shipped as compact tuples + a shared source
//       table to keep it small, and it also removes the first-open scan cost.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

function loadFile(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default || mod.exports;
}

function extractWordBank() {
  const src = fs.readFileSync(path.join(root, 'miniprogram/pages/vocab/vocab.ts'), 'utf8');
  const at = src.indexOf('const WORD_BANK');
  const open = src.indexOf('= {', at) + 2;
  let depth = 0, i = open, inStr = null, esc = false;
  for (; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return new Function('return (' + src.slice(open, i + 1) + ')')();
}

const readings = loadFile(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const WORD_BANK = extractWordBank();
const HEAD = '// \u81EA\u52A8\u751F\u6210\uFF0C\u52FF\u624B\u6539\u3002\u7531 tmp/gen_main_index.js \u4ECE\u5206\u5305 packageReading/data/readings.ts \u63D0\u53D6\u3002\n';

// ---------- readings_index.ts ----------
const index = readings.map(r => ({ id: r.id, title: r.title, sectionType: r.sectionType, correctAnswers: r.correctAnswers }));
const indexTs = HEAD +
  '\n/** \u4E3B\u5305\u7528\u7684\u9605\u8BFB\u7D22\u5F15\uFF1A\u53EA\u6709 id / \u6807\u9898 / \u9898\u578B / \u7B54\u6848\u3002\n' +
  ' *  \u6B63\u6587\u3001\u9898\u5E72\u3001\u9009\u9879\u5728\u5206\u5305 packageReading/data/readings.ts \u91CC\u3002 */\n' +
  'export interface IReadingIndexItem {\n' +
  '  id: number\n  title: string\n  sectionType: string\n  correctAnswers: Record<string, string>\n}\n\n' +
  'const readingsIndex: IReadingIndexItem[] = ' + JSON.stringify(index, null, 2) + '\n\nexport default readingsIndex\n';
fs.writeFileSync(path.join(root, 'miniprogram/data/readings_index.ts'), indexTs, 'utf8');

// ---------- vocab_extracted.ts ----------
function stem(w) {
  const stems = [w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ied$/, 'y'), w.replace(/ed$/, ''), w.replace(/ing$/, ''), w.replace(/ings$/, ''), w.replace(/ly$/, '')];
  for (const s of stems) { if (WORD_BANK[s]) return s; }
  return w;
}
const sources = [];
const srcIdx = new Map();
const rows = [];
const seen = new Map();
for (const r of readings) {
  const passage = r.passage || '';
  const title = r.title || '';
  const sentences = passage.split(/(?<=[.?!])\s+/);
  const clean = passage.replace(/[^a-zA-Z]/g, ' ');
  const tokens = [...new Set(clean.toLowerCase().split(/\s+/).filter(w => w.length >= 3))];
  for (const t of tokens) {
    const known = WORD_BANK[t] || WORD_BANK[stem(t)];
    if (!known) continue;
    if (seen.has(t)) continue;
    if (!srcIdx.has(title)) { srcIdx.set(title, sources.length); sources.push(title); }
    const ctx = (sentences.find(s => s.toLowerCase().includes(t)) || '').replace(/[\s\u00A0]+/g, ' ').trim();
    seen.set(t, true);
    rows.push([t, known.phonetic || '', known.definition || '', srcIdx.get(title), ctx]);
  }
}
const vocabTs = HEAD +
  '\n/** \u5206\u5305\u6B63\u6587\u91CC\u51FA\u73B0\u7684\u771F\u9898\u751F\u8BCD\uFF08\u9884\u751F\u6210\uFF0C\u53D6\u4EE3\u539F\u672C\u5728\u8FD0\u884C\u65F6\u626B\u63CF\u5168\u90E8\u9605\u8BFB\u6B63\u6587\u7684\u505A\u6CD5\uFF09\u3002 */\n' +
  'const VOCAB_SOURCES = ' + JSON.stringify(sources, null, 2) + '\n\n' +
  '/** [word, phonetic, chn, sourceIndex, context] */\n' +
  'const vocabExtracted: [string, string, string, number, string][] = [\n' +
  rows.map(r => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n\n' +
  'export { VOCAB_SOURCES }\nexport default vocabExtracted\n';
fs.writeFileSync(path.join(root, 'miniprogram/data/vocab_extracted.ts'), vocabTs, 'utf8');

const out = [];
out.push('readings_index.ts  ' + index.length + ' records   ' + (Buffer.byteLength(indexTs, 'utf8') / 1024).toFixed(0) + ' KB');
out.push('vocab_extracted.ts ' + rows.length + ' words, ' + sources.length + ' sources   ' + (Buffer.byteLength(vocabTs, 'utf8') / 1024).toFixed(0) + ' KB');
out.push('');
out.push('sample index[0]: ' + JSON.stringify(index[0]).slice(0, 160));
out.push('sample vocab[0]: ' + JSON.stringify(rows[0]).slice(0, 160));
out.push('sample vocab[last]: ' + JSON.stringify(rows[rows.length - 1]).slice(0, 160));
out.push('longest context: ' + Math.max(...rows.map(r => r[4].length)) + ' chars');
fs.writeFileSync(path.join(root, 'tmp', 'gen_main_index.txt'), out.join('\n'), 'utf8');
console.log('written tmp/gen_main_index.txt');
