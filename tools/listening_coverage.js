// Listening data coverage report + drift check for the docs that quote it.
//
// WHY THIS EXISTS
//   The coverage figures (724 questions, 721 with answers, 600 with stems,
//   471 with transcripts, 19 sets with transcripts) are hand-written in THREE
//   documents, about 11 spots:
//     README.md            - 2 spots
//     听力数据审计.md       - one table, 4 rows
//     数据缺失清单.md       - one table, 4 rows + a heading + the 19-set list
//   Hand-maintaining them has already gone wrong: README stated "67.3% of
//   questions have transcripts" while the same file's status table said 65.1%.
//   Both numbers sat there contradicting each other, undetected.
//
//   verify_stats.js / verify_exam.js guard the code that READS the data.
//   This guards the NUMBERS the docs quote.
//
// USAGE
//   node tools/listening_coverage.js            # write tmp/listening_coverage.txt
//   node tools/listening_coverage.js --check    # also flag stale numbers in docs
//
// IMPORTANT - transcript resolution
//   原文 must be resolved the way listening.ts resolves it:
//     materials[] first, then sentences[].transcript
//   Counting only the sentence field reports 50/724 (6.9%) / 2 sets, which is
//   off by an order of magnitude, because 17 of the 19 sets keep their 原文 in
//   materials[] (one material shared by several questions).
//
// Console output is ASCII-only on purpose (the Windows console mangles Chinese);
// the Chinese report goes to tmp/listening_coverage.txt.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

function loadDefault(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default || mod.exports;
}

const sets = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));

const totals = { q: 0, opts4: 0, answer: 0, stem: 0, transcript: 0 };
const setsWith = { answer: 0, stem: 0, transcript: 0 };
const perSet = [];

for (const l of sets) {
  const mats = l.materials || [];
  const row = { title: l.title, q: 0, opts4: 0, answer: 0, stem: 0, transcript: 0 };
  for (const sent of (l.sentences || [])) {
    const mm = String(sent.text || '').match(/^(?:Q)?(\d+)\./);
    if (!mm) continue;
    const q = parseInt(mm[1]);
    row.q++;
    const opts = String(sent.text || '').split(/[A-D]\)\s*/).filter(Boolean).slice(1);
    if (opts.length >= 4) row.opts4++;
    if (sent.answerKey || (l.correctAnswers || {})[String(q)]) row.answer++;
    if (sent.stem) row.stem++;
    const mat = mats.find(x => (x.questions || []).indexOf(q) >= 0);
    if ((mat && mat.text) || sent.transcript) row.transcript++;
  }
  for (const k of ['q', 'opts4', 'answer', 'stem', 'transcript']) totals[k] += row[k];
  if (row.answer > 0) setsWith.answer++;
  if (row.stem > 0) setsWith.stem++;
  if (row.transcript > 0) setsWith.transcript++;
  perSet.push(row);
}

const pct = (x, t) => t === 0 ? '0.0%' : (x / t * 100).toFixed(1) + '%';
const q = totals.q;

const out = [];
out.push('听力数据覆盖率');
out.push('');
out.push('> 口径与 listening.ts 一致：原文优先取 materials[]（一套材料被多题共用），');
out.push('> 回退到 sentences[].transcript。用其它口径数会得出完全不同的数字。');
out.push('> 本文件由 `node tools/listening_coverage.js` 生成，**不要手工改**。');
out.push('');
out.push('#### 现状（' + sets.length + ' 套 / ' + q + ' 题）');
out.push('');
out.push('| 项目 | 覆盖 | 说明 |');
out.push('|---|---|---|');
out.push('| 总题数 | **' + q + '** | ' + sets.length + ' 套 |');
out.push('| 四选项完整 | **' + totals.opts4 + '/' + q + '（' + pct(totals.opts4, q) + '）** | |');
out.push('| 有答案 | **' + totals.answer + '/' + q + '（' + pct(totals.answer, q) + '）** | ' + setsWith.answer + ' 套有答案 |');
out.push('| 有题干 | **' + totals.stem + '/' + q + '（' + pct(totals.stem, q) + '）** | ' + setsWith.stem + ' 套有题干 |');
out.push('| 有原文 | **' + totals.transcript + '/' + q + '（' + pct(totals.transcript, q) + '）** | ' + setsWith.transcript + ' 套有原文 |');
out.push('');
out.push('缺原文：' + (q - totals.transcript) + ' 题。完全无原文的套：');
out.push('');
for (const p of perSet.filter(x => x.transcript === 0 && x.q > 0)) {
  out.push('- ' + p.title.replace('CET-4 听力 ', '') + '（' + p.q + ' 题）');
}
out.push('');
out.push('#### 逐套明细');
out.push('');
out.push('| 套号 | 题 | 选项 | 答案 | 题干 | 原文 |');
out.push('|---|---|---|---|---|---|');
for (const p of perSet) {
  out.push('| ' + String(p.title).replace('CET-4 听力 ', '') + ' | ' + p.q + ' | ' + p.opts4 +
    ' | ' + p.answer + ' | ' + p.stem + ' | ' + p.transcript + ' |');
}
fs.writeFileSync(path.join(root, 'tmp', 'listening_coverage.txt'), out.join('\n'), 'utf8');

console.log('written tmp/listening_coverage.txt');
console.log('  questions=' + q +
  '  opts4=' + totals.opts4 +
  '  answer=' + totals.answer +
  '  stem=' + totals.stem +
  '  transcript=' + totals.transcript +
  '  sets=' + sets.length);

// ---- optional drift check against the docs ----
if (!process.argv.includes('--check')) process.exit(0);

// Any "N/<q>" in the docs must be one of the real numerators, otherwise a doc
// still quotes a stale figure. Only the denominator we computed is checked, so
// historical "before" columns with a different total are left alone.
//
// LESSONS.md is deliberately NOT scanned: it is a narrative log, and quoting a
// wrong number on purpose (to record a mistake) is the point of entry 57.
// Scanning it produces a guaranteed false positive.
const valid = new Set([q, totals.opts4, totals.answer, totals.stem, totals.transcript]);
const docs = ['README.md', '.opencode.md', '数据缺失清单.md', '听力数据审计.md'];
const re = new RegExp('(\\d+)\\s*/\\s*' + q + '\\b', 'g');
const bad = [];
for (const d of docs) {
  const p = path.join(root, d);
  if (!fs.existsSync(p)) continue;
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(line)) !== null) {
      const n = parseInt(m[1]);
      if (!valid.has(n)) bad.push(d + ':' + (i + 1) + '  quotes ' + n + '/' + q + '  | ' + line.trim().slice(0, 90));
    }
  });
}
console.log('');
if (bad.length === 0) {
  console.log('drift check: OK - every N/' + q + ' in the docs matches the data');
} else {
  console.log('drift check: ' + bad.length + ' stale figure(s)');
  for (const b of bad) console.log('  ' + b);
  process.exitCode = 1;
}
