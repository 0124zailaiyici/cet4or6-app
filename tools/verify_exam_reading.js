// Verifies that the mock exam's reading page shows the SELECTED set's passages.
//
// The bug this guards against: exam-reading.ts hardcoded `rData.slice(0, 4)` (with a
// single special case for 2019062), so every set opened the same four passages while
// submitExam scored only the set's own readingIds. A student answered passages that were
// never scored, and the reading score came out 0.
//
// The page is loaded through its REAL code with a stubbed module loader, once per set,
// and the assertions compare what the page renders against the reading ids that
// exam.ts builds for that same set.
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

const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const statsUtil = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
const app = { globalData: { studyData: {}, examSet: '' } };

function runExamReadingPage(setId) {
  const p = path.join(root, 'miniprogram/packageReading/pages/exam/exam-reading/exam-reading.ts');
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const map = {
    'data/readings': readings,
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/stats': statsUtil,
  };
  const req = (spec) => {
    for (const k of Object.keys(map)) if (spec.endsWith(k)) return map[k];
    throw new Error('unmapped require: ' + spec);
  };
  let captured = null;
  const wx = { navigateTo: () => {}, navigateBack: () => {} };
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(
    req, { exports: {} }, {}, c => { captured = c }, wx, () => app);
  app.globalData.examSet = setId;
  const page = captured;
  page.data = JSON.parse(JSON.stringify(captured.data));
  page.setData = function (o) { Object.assign(this.data, o); };
  page.onLoad.call(page);
  return page.data;
}

const out = [], fail = [];

// Pick sets with different reading sets, plus the one that used to be special-cased.
const probes = ['2023062', '2019121', '2015061', '2019062'];
const rendered = {};
for (const setId of probes) {
  const d = runExamReadingPage(setId);
  const got = d.passages.map(p => p.id);
  const want = statsUtil.readingIdsForSet(readings, setId);
  rendered[setId] = got.join(',');
  out.push(setId + '  页面渲染 id=[' + got.join(',') + ']  该套应有 id=[' + want.join(',') + ']  类型=[' +
    d.passages.map(p => p.sectionType).join(',') + ']');
  if (got.join(',') !== want.join(',')) {
    fail.push(setId + ': 页面渲染的篇目与该套 readingIds 不一致（渲染 ' + got.join(',') + ' vs 应有 ' + want.join(',') + '）');
  }
  if (!got.length) fail.push(setId + ': 页面渲染为空');
  if (d.missing) fail.push(setId + ': 误报 missing');
}

// The old code returned the same four ids for every set; these sets must differ now.
const distinct = new Set(Object.values(rendered));
out.push('');
out.push('不同套题渲染出的篇目组合数: ' + distinct.size + ' / ' + probes.length);
if (distinct.size < 2) fail.push('所有套题渲染出同一批篇目 —— 仍然写死');

// A set with no data must say so instead of borrowing another set's passages.
const none = runExamReadingPage('2015063');
out.push('2015063（无阅读数据） 篇目数=' + none.passages.length + '  missing=' + none.missing);
if (none.passages.length !== 0) fail.push('2015063 无阅读数据却渲染出 ' + none.passages.length + ' 篇');
if (!none.missing) fail.push('2015063 无阅读数据但页面没有报缺');

// Out-of-exam open (no set chosen) must not silently show four random passages.
const bare = runExamReadingPage('');
out.push('examSet 为空时 篇目数=' + bare.passages.length + '  missing=' + bare.missing);
if (bare.passages.length !== 0) fail.push('examSet 为空却渲染出 ' + bare.passages.length + ' 篇（旧行为是前 4 篇）');

out.push('');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_exam_reading.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_exam_reading.txt   failures=' + fail.length);
