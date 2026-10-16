// Verifies that the exam writing / translation pages resolve their task from the
// SELECTED set, not from a hardcoded first record.
//
// The bug this guards against: exam-writing.ts used `writings[0]` and
// exam-translation.ts used `find(source includes '真题')`. Both returned the same
// 2015-era practice item for every set, so a student taking 2023.06 set 2 was shown
// an unrelated topic - and submitExam scored that unrelated item.
//
// The pages are loaded through their REAL code with a stubbed module loader, and
// onLoad is run once per set. The assertions are behavioural: different sets must
// resolve to different items, and a set without data must report itself as missing
// rather than silently borrowing another set's task.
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

const writings = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const translations = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));
const statsUtil = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));

const app = { globalData: { studyData: { writingAnswers: {}, translationAnswers: {} }, examSet: '' } };

// Load one page fresh and run onLoad with examSet = setId.
function runPage(rel, setId) {
  const p = path.join(root, 'miniprogram', rel);
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const map = {
    'data/writings': writings,
    'data/translations': translations,
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/stats': statsUtil,
    // 边写边存工具：这个门禁测的是"按套题号选对题目"，不测草稿，给空桩即可。
    // 但**必须映射** —— 未映射的 require 会直接抛错把门禁打崩。
    'utils/draft': { scheduleDraft: () => {}, flushDraft: () => false, saveDraft: () => false },
  };
  const req = (spec) => {
    for (const k of Object.keys(map)) if (spec.endsWith(k)) return map[k];
    throw new Error('unmapped require: ' + spec);
  };
  let captured = null;
  const wx = { showToast: () => {}, navigateBack: () => {}, setStorageSync: () => {} };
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

// Sets to probe: a modern one, a mid one, an old one, and one known to lack data.
const probes = ['2023062', '2023061', '2019121', '2015061'];
const expectMissingWriting = '2019062';
const expectMissingTranslation = '2021062';

out.push('=== 写作页：按套题解析出的题目 ===');
const wIds = [];
for (const setId of probes) {
  const d = runPage('pages/exam/exam-writing/exam-writing.ts', setId);
  const id = d.prompt && d.prompt.id;
  const src = d.prompt && d.prompt.source;
  wIds.push(String(id));
  out.push('  ' + setId + ' -> id=' + id + ' source=' + JSON.stringify(src) +
    ' 题面=' + JSON.stringify(String(d.prompt && d.prompt.prompt || '').slice(0, 34)));
  if (!d.prompt) fail.push('writing page found no task for ' + setId);
  if (!src || !String(src).includes(setId.slice(0, 4) + '.' + setId.slice(4, 6))) {
    fail.push('writing ' + setId + ' resolved a task whose source does not match the set (' + src + ')');
  }
}
if (new Set(wIds).size !== wIds.length) {
  fail.push('writing page returns the SAME task for different sets: ' + wIds.join(','));
}
// prove the old behaviour would have been identical for every set
out.push('  (旧写法 writings[0] 会给每一套都返回 id=' + writings[0].id + ')');
if (String(writings[0].id) === wIds[0] && new Set(wIds).size === 1) {
  fail.push('writing page still hardcodes the first record');
}

out.push('');
out.push('=== 翻译页：按套题解析出的题目 ===');
const tIds = [];
for (const setId of probes) {
  const d = runPage('pages/exam/exam-translation/exam-translation.ts', setId);
  const id = d.item && d.item.id;
  const src = d.item && d.item.source;
  tIds.push(String(id));
  out.push('  ' + setId + ' -> id=' + id + ' source=' + JSON.stringify(src) +
    ' 中文=' + JSON.stringify(String(d.item && d.item.chinese || '').slice(0, 30)));
  if (!d.item) fail.push('translation page found no task for ' + setId);
  if (!src || !String(src).includes(setId.slice(0, 4) + '.' + setId.slice(4, 6))) {
    fail.push('translation ' + setId + ' resolved a task whose source does not match the set (' + src + ')');
  }
}
if (new Set(tIds).size !== tIds.length) {
  fail.push('translation page returns the SAME task for different sets: ' + tIds.join(','));
}

out.push('');
out.push('=== 没有数据的套题必须明确报缺，不能借用别的套题 ===');
const mw = runPage('pages/exam/exam-writing/exam-writing.ts', expectMissingWriting);
out.push('  ' + expectMissingWriting + ' 写作 missing=' + mw.missing + ' prompt=' + (mw.prompt ? mw.prompt.id : 'null'));
if (!mw.missing) fail.push(expectMissingWriting + ' has no writing data but the page did not report missing');
if (mw.prompt) fail.push(expectMissingWriting + ' borrowed another set\'s writing task');

const mt = runPage('pages/exam/exam-translation/exam-translation.ts', expectMissingTranslation);
out.push('  ' + expectMissingTranslation + ' 翻译 missing=' + mt.missing + ' item=' + (mt.item ? mt.item.id : 'null'));
if (!mt.missing) fail.push(expectMissingTranslation + ' has no translation data but the page did not report missing');
if (mt.item) fail.push(expectMissingTranslation + ' borrowed another set\'s translation task');

out.push('');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_exam_writing.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_exam_writing.txt   failures=' + fail.length);
