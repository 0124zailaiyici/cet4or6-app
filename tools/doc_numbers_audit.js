// Audit the numbers the markdown docs claim against the actual data files.
//
// The docs carry hand-written guard numbers (reading visible/hidden/total, listening
// questions, exam set count, entry counts, package size). Those drift silently whenever
// data changes, and a wrong guard number is worse than none: it makes the next reader
// trust a stale figure. tools/listening_coverage.js already checks the N/724 figures;
// this covers the rest.
//
// Run tools/pkg_measure.js first if you want the package-size assertions to run;
// without tmp/pkg_measure.txt those three checks are skipped and reported as such.
//
// Usage: node tools/doc_numbers_audit.js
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

const stats = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));
const W = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const T = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));
const idx = loadDefault(path.join(root, 'miniprogram/data/readings_index.ts'));

const rTotal = readings.length;
const rVisible = readings.filter(r => stats.isAnswerableReading(r)).length;
const wCount = W.length, tCount = T.length;
const setIds = new Set();
for (const l of listening) {
  if (!stats.isAnswerableListening(l)) continue;
  const m = String(l.title).match(/(\d{4})(\d{2})(\d)/);
  if (m) setIds.add(m[1] + m[2] + m[3]);
}

const actual = {
  'reading 总条数': rTotal,
  'reading 可作答（列表可见）': rVisible,
  'reading 隐藏': rTotal - rVisible,
  'reading_index 条数': idx.length,
  'listening 套数': listening.length,
  'listening 可作答套数': listening.filter(l => stats.isAnswerableListening(l)).length,
  'listening 可作答题数（判分分母）': listening.reduce((s, l) => s + stats.listeningQuestionNos(l).length, 0),
  'exam 套题数': setIds.size,
  'writings 条数': wCount,
  'translations 条数': tCount,
};

const out = [], fail = [];
const pkgPath = path.join(root, 'tmp/pkg_measure.txt');
let havePkg = false;
if (fs.existsSync(pkgPath)) {
  const pkg = fs.readFileSync(pkgPath, 'utf8');
  const mMain = /TOTAL\s+(\d+) KB \/ 2048 KB\s+headroom (\d+) KB/.exec(pkg);
  const mSub = /subpackage packageReading[\s\S]*?TOTAL\s+(\d+) KB/.exec(pkg);
  if (mMain) { actual['主包 KB'] = Number(mMain[1]); actual['主包余量 KB'] = Number(mMain[2]); havePkg = true; }
  if (mSub) actual['分包 KB'] = Number(mSub[1]);
}

out.push('=== 实际数据 ===');
for (const k of Object.keys(actual)) out.push('  ' + k.padEnd(34) + actual[k]);
if (!havePkg) out.push('  （未找到 tmp/pkg_measure.txt，跳过包体积相关的断言；先跑 node tools/pkg_measure.js）');

// Where each guard number appears, so a human can tell a current claim from history.
const CLAIMS = [
  { key: 'reading 总条数', re: /\b209\b/, label: '209' },
  { key: 'reading 可作答（列表可见）', re: /\b188\b/, label: '188' },
  { key: 'listening 可作答题数（判分分母）', re: /\b721\b/, label: '721' },
  { key: 'exam 套题数', re: /\b29\s*套/, label: '29 套' },
];
out.push('');
out.push('=== 文档里出现的数字（人工判断是"当前值"还是"历史记录"）===');
const docs = fs.readdirSync(root).filter(f => f.endsWith('.md'));
for (const c of CLAIMS) {
  out.push('  ' + c.label + '  （实际 ' + actual[c.key] + '）');
  for (const d of docs) {
    fs.readFileSync(path.join(root, d), 'utf8').split('\n').forEach((l, i) => {
      if (c.re.test(l)) out.push('      ' + d + ':' + (i + 1) + '  ' + l.trim().slice(0, 110));
    });
  }
}

// Hard assertions over the docs' "current state" statements.
function must(hay, needle, why) { if (!hay.includes(needle)) fail.push(why + '：文档里找不到 "' + needle + '"'); }

const opencode = fs.readFileSync(path.join(root, '.opencode.md'), 'utf8');
const shortage = fs.readFileSync(path.join(root, '数据缺失清单.md'), 'utf8');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

if (havePkg) {
  must(opencode, '**' + actual['主包 KB'] + ' KB**', '.opencode.md 主包合计');
  must(opencode, '**' + actual['主包余量 KB'] + ' KB**', '.opencode.md 主包余量');
  must(opencode, actual['分包 KB'] + ' KB', '.opencode.md 分包');
  must(shortage, '**' + actual['主包 KB'] + ' KB**', '数据缺失清单 主包合计');
  must(shortage, '**' + actual['主包余量 KB'] + ' KB**', '数据缺失清单 主包余量');
  must(shortage, '**' + actual['分包 KB'] + ' KB**', '数据缺失清单 分包');
  must(readme, '**' + actual['主包 KB'] + ' KB / 2048 KB**', 'README 当前主包');
}
must(shortage, '**' + wCount + '**', '数据缺失清单 writings 条数');
must(shortage, '**' + tCount + '**', '数据缺失清单 translations 条数');
must(readme, wCount + ' 道写作题', 'README writings 条数');
must(readme, tCount + ' 篇翻译题', 'README translations 条数');

// The exam-reading gap is counted over the sets the exam actually builds, not over all
// listening sets - 2015063 has no answerable listening so it is not an exam set at all.
const examGap = [...setIds].filter(id => {
  const ids = stats.readingIdsForSet(readings, id);
  return ids.length < 4;
}).length;
must(shortage, examGap + ' 套凑不齐 4 篇', '数据缺失清单 模拟考阅读缺口套数');

if (idx.length !== rTotal) fail.push('readings_index 条数 ' + idx.length + ' 与 readings 条数 ' + rTotal + ' 不一致');

out.push('');
out.push('exam 套题数=' + setIds.size + '，其中凑不齐 4 篇阅读的 ' + examGap + ' 套');
out.push('');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'doc_numbers_audit.txt'), out.join('\n'), 'utf8');
console.log('written tmp/doc_numbers_audit.txt   failures=' + fail.length);
