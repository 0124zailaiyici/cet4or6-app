// 门禁：模拟考的**套题号传递**与**评分口径**。
//
// 守三件事：
//   H5 交卷后结果页的"点此看答题"四个按钮还找得到自己的套题（原来 examSet 被清空，
//      点「听力」会静默打开第一套 2019061，在那儿答题写到错的那一套下面）
//   H6 查看某套的答题，进去看到的就是那一套（原来 reviewExam 不设 examSet）
//   H4 没有参考译文的翻译题**不许假装 0 分**：本地要报 scorable=false，
//      模拟考里这一节也不许计入总分（原来无条件按满分 100 算，还顺手写死 100 导致
//      听力-only 的套显示 "18/225"）
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

const out = [], fail = [];
let checks = 0;
function ok(cond, label) {
  checks++;
  if (!cond) fail.push(label);
  out.push('  ' + (cond ? 'PASS' : 'FAIL') + '  ' + label);
}
function section(t) { out.push(''); out.push('=== ' + t + ' ==='); }
function transpile(p) {
  return ts.transpileModule(fs.readFileSync(p, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadModule(p, app, wx, extra) {
  const m = { exports: {} };
  const req = (spec) => {
    for (const k of Object.keys(extra || {})) if (spec.endsWith(k)) return extra[k];
    throw new Error('unmapped require: ' + spec);
  };
  new Function('require', 'module', 'exports', 'getApp', 'wx', transpile(p))(req, m, m.exports, () => app, wx);
  return m;
}
function loadDefault(p, app, wx, extra) {
  const m = loadModule(p, app, wx, extra);
  return m.exports.default !== undefined ? m.exports.default : m.exports;
}
function loadPage(rel, map, wx, app) {
  const js = transpile(path.join(root, 'miniprogram', rel));
  const req = (s) => { for (const k of Object.keys(map)) if (s.endsWith(k)) return map[k]; throw new Error('unmapped require: ' + s) };
  let cap = null;
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(req, { exports: {} }, {}, (c) => { cap = c }, wx, () => app);
  cap.data = JSON.parse(JSON.stringify(cap.data));
  cap.setData = function (o) { Object.assign(this.data, o) };
  return cap;
}

const storage = {}, toasts = [];
const wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''), setStorageSync: (k, v) => { storage[k] = v },
  removeStorageSync: (k) => { delete storage[k] },
  showToast: (o) => toasts.push((o && o.title) || ''), showModal: () => {},
  navigateTo: (o) => { lastNav = o && o.url }, navigateBack: () => {}, switchTab: () => {}, reLaunch: () => {},
  getSystemInfoSync: () => ({ statusBarHeight: 20 }), setNavigationBarTitle: () => {}, pageScrollTo: () => {},
};
let lastNav = '';
function emptyStudyData() {
  return {
    completedListens: [], masteredSentences: [], translationRecords: [], writingRecords: [],
    checkInDates: [], favoriteSentenceIds: [], hardSentences: [], readingAnswers: {},
    listeningAnswers: {}, writingAnswers: {}, translationAnswers: {}, customSentences: [], vocabWords: [],
    todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
    dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
  };
}
const app = { globalData: { darkMode: false, examSet: '', examDeadline: 0, studyData: emptyStudyData() } };
const theme = { applyTheme: () => {}, getDarkMode: () => false };

const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));
const writings = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const translations = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));
const stats = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
// utils/scorer.ts 依赖 data/synonyms 的**具名导出** buildSynonymMap，
// 所以先把它加载出来，再把整个 exports 作为 require 的返回值。
const synMod = loadModule(path.join(root, 'miniprogram/data/synonyms.ts'), app, wx);
const scorer2 = loadDefault(path.join(root, 'miniprogram/utils/scorer.ts'), app, wx, { 'data/synonyms': synMod.exports });

function newExamPage() {
  return loadPage('packageReading/pages/exam/exam.ts', {
    'data/readings': readings, 'data/listening': listening, 'data/writings': writings,
    'data/translations': translations, 'utils/scorer': scorer2, 'utils/theme': theme, 'utils/stats': stats,
  }, wx, app);
}

// ---------------------------------------------------------------- 1. 套题号传参
section('1. H5 交卷后仍能定位自己的套题（setIdQuery）');
let fullSet = null, listeningOnlySet = null;
{
  const page = newExamPage();
  page.onLoad.call(page, {});
  const sets = page.data.examSets;
  out.push('  套题总数: ' + sets.length);
  fullSet = sets.find((s) => s.readingIds.length >= 4 && s.listeningId) || sets[0];
  listeningOnlySet = sets.find((s) => s.readingIds.length === 0 && s.listeningId) || null;
  out.push('  取一套完整的: ' + fullSet.id + '（阅读 ' + fullSet.readingIds.length + ' 篇）');
  out.push('  取一套只有听力的: ' + (listeningOnlySet ? listeningOnlySet.id : '（没有）'));

  page.setData({ currentSet: fullSet, phase: 'exam' });
  ok(page.setIdQuery() === '?setId=' + fullSet.id, '考试中 setIdQuery 带上了套题号');

  app.globalData.examSet = fullSet.id;
  page.submitExam.call(page);
  ok(app.globalData.examSet === '', '交卷后全局 examSet 被清空（旧行为保留）');
  ok(page.setIdQuery() === '?setId=' + fullSet.id,
    '**交卷后 setIdQuery 仍指向本套**（原来按钮读全局 → 点听力会打开第一套）');
  ok(page.data.currentSet && page.data.currentSet.id === fullSet.id, '交卷后 currentSet 还在');

  // 结果页四个按钮实际拼出来的 URL
  lastNav = '';
  page.goListening.call(page);
  ok(lastNav.indexOf('?setId=' + fullSet.id) > 0, 'goListening 的 URL 带上了本套号：' + lastNav);
  lastNav = '';
  page.goReading.call(page);
  ok(lastNav.indexOf('?setId=' + fullSet.id) > 0, 'goReading 的 URL 带上了本套号');
  lastNav = '';
  page.goWriting.call(page);
  ok(lastNav.indexOf('?setId=' + fullSet.id) > 0, 'goWriting 的 URL 带上了本套号');
  lastNav = '';
  page.goTranslation.call(page);
  ok(lastNav.indexOf('?setId=' + fullSet.id) > 0, 'goTranslation 的 URL 带上了本套号');
}

// ---------------------------------------------------------------- 2. H6 查看答题
section('2. H6 查看某套答题时，子页面看到的就是那一套');
{
  const page = newExamPage();
  page.onLoad.call(page, {});
  const other = page.data.examSets.find((s) => s.id !== fullSet.id && s.readingIds.length >= 4) || fullSet;
  // 先把全局设成"另一套"，模拟"刚开过 2019061 又去看 2023062"的串台场景
  app.globalData.examSet = fullSet.id;
  page.reviewExam.call(page, { currentTarget: { dataset: { setId: other.id } } });
  ok(page.setIdQuery() === '?setId=' + other.id,
    'reviewExam 后 setIdQuery 指向**被查看的那一套**（' + other.id + '），不是残留的 ' + fullSet.id);

  // 子页面按参数解析
  const readingPage = loadPage('packageReading/pages/exam/exam-reading/exam-reading.ts',
    { 'data/readings': readings, 'utils/theme': theme, 'utils/stats': stats }, wx, app);
  readingPage.onLoad.call(readingPage, { setId: other.id });
  const gotIds = readingPage.data.passages.map((p) => p.id).sort();
  const wantIds = stats.readingIdsForSet(readings, other.id).sort();
  ok(JSON.stringify(gotIds) === JSON.stringify(wantIds),
    'exam-reading 按参数取到的篇目 == 该套的 readingIds（' + gotIds.length + ' 篇）');
  ok(gotIds.length > 0, 'exam-reading 不会显示"暂无阅读篇目"（参数有效）');

  // 听力：**故意留一个过期的全局值**，参数必须赢。
  // 这是真正的串台场景（H6）：刚开过 fullSet，又去看 other 的答题。
  // 只测"空套题号"是不够的 —— 那样即使子页面完全忽略参数也能通过。
  const otherSet = page.data.examSets.find((s) => s.id === other.id);
  app.globalData.examSet = fullSet.id;
  const lp2 = loadPage('pages/exam/exam-listening/exam-listening.ts',
    { 'data/listening': listening, 'utils/theme': theme }, wx, app);
  lp2.onLoad.call(lp2, { setId: other.id });
  const gotLid = (lp2.data.passage && lp2.data.passage.id) ||
    ((lp2.data.passages || [])[0] && (lp2.data.passages || [])[0].id) || 0;
  ok(gotLid === otherSet.listeningId,
    'exam-listening 的 query 参数**优先于过期的全局值**（期望 ' + otherSet.listeningId +
    '，实测 ' + gotLid + '；全局残留的是 ' + fullSet.id + ' 的 ' + fullSet.listeningId + '）');
}

// ---------------------------------------------------------------- 3. 没带套题号不许瞎猜
section('3. 没带套题号时不许"静默打开第一套"');
{
  app.globalData.examSet = '';
  const before = toasts.length;
  const lp = loadPage('pages/exam/exam-listening/exam-listening.ts',
    { 'data/listening': listening, 'utils/theme': theme }, wx, app);
  lp.onLoad.call(lp, {});
  const hasPassage = !!(lp.data.passages && lp.data.passages.length);
  ok(!hasPassage, '空套题号时**没有**加载任何听力篇目（原来是静默打开第一套）');
  ok(toasts.length > before, '空套题号时给了用户提示：' + toasts[toasts.length - 1]);
}

// ---------------------------------------------------------------- 4. H4 评不了分 ≠ 0 分
section('4. H4 没有参考译文时不许假装 0 分');
{
  const noRef = scorer2.scoreTranslation('This is a perfectly good translation.', { reference: '' });
  ok(noRef.scorable === false, '空参考译文 → scorable=false');
  ok(noRef.total === 0, '空参考译文 → total 仍是 0（但调用方必须看 scorable）');
  const withRef = scorer2.scoreTranslation('This is a country with a long history.', { reference: '中国是一个历史悠久、文化丰富的国家。', keywords: [], acceptableAnswers: [] });
  ok(withRef.scorable === true, '有参考译文 → scorable=true');
  const real = translations.find((t) => String(t.reference || '').trim() !== '');
  const fake = translations.find((t) => String(t.reference || '').trim() === '');
  ok(!!fake, '数据里确实存在没有参考译文的翻译题（' + (fake ? fake.id : '-') + '）');
  if (fake) ok(scorer2.scoreTranslation('anything at all', { reference: fake.reference }).scorable === false,
    '对没有参考译文的那条真题，本地判定为"评不了分"');
  if (real) ok(scorer2.scoreTranslation(real.reference, { reference: real.reference }).scorable === true,
    '对参考译文原样输入，判定为可评分');
}

// ---------------------------------------------------------------- 5. H4/M12 模拟考总分口径
section('5. H4 + M12 模拟考总分：评不了分 / 没这道题，就不该占满分');
{
  // 一套完整的：有阅读有听力，写作翻译数据可能缺
  const page = newExamPage();
  page.onLoad.call(page, {});
  page.setData({ currentSet: fullSet, phase: 'exam' });
  const src = stats.examSetToSource(fullSet.id);
  const w = writings.find((x) => x.source === src);
  const t = translations.find((x) => x.source === src);
  app.globalData.studyData.writingAnswers = {}; app.globalData.studyData.translationAnswers = {};
  if (w) app.globalData.studyData.writingAnswers[w.id] = 'Some essay text here.';
  if (t) app.globalData.studyData.translationAnswers[t.id] = 'Some translation text here.';
  page.submitExam.call(page);
  ok(page.data.writingTotalScore === (w ? 100 : 0),
    '写作满分 = 有这道题才 100（本套 ' + (w ? '有' : '没有') + '，实测 ' + page.data.writingTotalScore + '）');
  const tScorable = t ? scorer2.scoreTranslation('x', { reference: t.reference }).scorable : false;
  ok(page.data.translationTotalScore === (t && tScorable ? 100 : 0),
    '翻译满分 = 有这道题**且评得了分**才 100（本套 ' + (t ? (tScorable ? '有且可评分' : '有但无参考译文') : '没有') +
    '，实测 ' + page.data.translationTotalScore + '）');

  // 只有听力的套（2015121 / 2020071）：写作/翻译不该占分
  if (listeningOnlySet) {
    const p2 = newExamPage();
    p2.onLoad.call(p2, {});
    p2.setData({ currentSet: listeningOnlySet, phase: 'exam' });
    app.globalData.studyData.writingAnswers = {}; app.globalData.studyData.translationAnswers = {};
    p2.submitExam.call(p2);
    const denom = p2.data.readingTotalScore + p2.data.listeningTotalScore + p2.data.writingTotalScore + p2.data.translationTotalScore;
    ok(p2.data.readingTotalScore === 0, listeningOnlySet.id + ' 没有阅读 → 阅读满分 0');
    ok(p2.data.writingTotalScore === 0 && p2.data.translationTotalScore === 0,
      listeningOnlySet.id + ' 的写作/翻译满分都是 0（原来各写死 100，总分分母凭空多 200）');
    ok(denom === p2.data.listeningTotalScore, '总分分母只由听力构成（实测 ' + denom + '）');
  } else {
    ok(false, '数据里没有"只有听力"的套，无法验证 M12');
  }
}

// ---------------------------------------------------------------- 6. 清除记录不许删练习作答
section('6. 清除记录（clearExam）不许连带删掉练习模式的阅读作答');
{
  const page = newExamPage();
  page.onLoad.call(page, {});
  const sets = page.data.examSets;
  const set = sets.find((s) => s.readingIds.length > 0 && s.listeningId) || sets[0];
  const sd = app.globalData.studyData;

  // 造一份"练习模式做过"的阅读作答（练习页 reading.ts:611 写的就是这个形状）
  // 和一份"模拟考交过卷"的听力记录（只有交卷才写 submitted/score/totalScore）
  const rid = set.readingIds[0];
  sd.readingAnswers[rid] = {
    blankAnswers: {}, usedFlags: {}, matchAnswers: {}, cAnswers: { 0: 'B' }, submitted: true,
  };
  const practiceSnapshot = JSON.stringify(sd.readingAnswers[rid]);
  sd.listeningAnswers[set.listeningId] = { 1: 0, 2: 1, submitted: true, score: 5, totalScore: 25 };
  page.setData({ examSets: sets, _takenSets: page.computeTakenSets(sets) });
  ok(page.data._takenSets[set.id] === true, '前置：本套此时显示"已考"');

  // 只写了 score/totalScore、没有 submitted 的记录也必须算"已考" ——
  // 判据要和 app.ts 的隔离逻辑一致（任一记账键存在），否则按钮会消失。
  {
    const sd2 = app.globalData.studyData;
    sd2.listeningAnswers[set.listeningId] = { 1: 0, score: 5, totalScore: 25 };
    const taken2 = page.computeTakenSets(sets);
    ok(taken2[set.id] === true,
      '只有 score/totalScore（没有 submitted）也算"已考"（否则「查看答题」「清除」会消失）');
    // 练习页那种纯数字键的记录**不算**已考（那是练习，不是考试）
    sd2.listeningAnswers[set.listeningId] = { 1: 0, 2: 1 };
    const taken3 = page.computeTakenSets(sets);
    ok(taken3[set.id] === false,
      '纯数字键（练习页写的形状）不算"已考"（M11 的核心）');
    // 复原，后面的用例还要用
    sd2.listeningAnswers[set.listeningId] = { 1: 0, 2: 1, submitted: true, score: 5, totalScore: 25 };
  }

  // 让 wx.showModal 的桩直接走 confirm 分支，并记下确认框文案
  let modalText = '';
  const savedModal = wx.showModal;
  wx.showModal = (o) => { modalText = (o && o.content) || ''; if (o && o.success) o.success({ confirm: true, cancel: false }) };
  page.clearExam.call(page, { currentTarget: { dataset: { setId: set.id } } });
  wx.showModal = savedModal;

  ok(sd.readingAnswers[rid] !== undefined,
    '**练习模式的阅读作答活下来了**（原来这里有 delete ra[rid]，静默删掉用户练习记录）');
  ok(JSON.stringify(sd.readingAnswers[rid]) === practiceSnapshot,
    '阅读作答内容逐字节没变');
  ok(sd.listeningAnswers[set.listeningId] === undefined,
    '模拟考的听力记录被清掉了（那是模拟考独有的，只有交卷才写）');
  ok(page.data._takenSets[set.id] === false,
    '本套回到"未考"（已考标记 = 听力记录上的 submitted）');
  ok(storage.studyData === sd, '清除结果写回了存储');
  ok(modalText.indexOf('保留') >= 0,
    '确认框里明确写了"阅读作答会保留"（不再静默删数据）');
}

out.push('');
// ---------------------------------------------------------------- 7. 断点续考
section('7. 断点续考：小程序被回收后再打开，考试状态要恢复');
{
  const page = newExamPage();
  page.onLoad.call(page, {});
  const setId = page.data.examSets[0].id;

  // startExam 走 wx.showModal 的 success 回调，把回调抓出来手动确认
  let modal = null;
  const realModal = wx.showModal;
  wx.showModal = (o) => { modal = o };
  page.startExam.call(page, { currentTarget: { dataset: { setId } } });
  ok(!!(modal && modal.success), 'startExam 弹出了确认框');
  if (modal && modal.success) modal.success({ confirm: true });
  wx.showModal = realModal;

  ok(page.data.phase === 'exam', '确认后进入考试中（phase=exam）');
  ok(page.data.currentSet && page.data.currentSet.id === setId, 'currentSet 指向本套');
  const st = storage['examState'];
  ok(!!st && st.setId === setId && typeof st.deadline === 'number', '考试状态落盘了（examState）');
  ok(!('examState' in (app.globalData.studyData || {})), '没有污染 studyData（不该进备份 schema）');
  const originalDeadline = st && st.deadline;

  // ── 模拟"小程序被系统回收"：内存全丢，storage 留着
  app.globalData.examDeadline = 0;
  app.globalData.examSet = '';
  page.setData({ phase: 'list', currentSet: null, remainingSec: 0, timerStr: '' });

  page.onLoad.call(page, {});
  ok(page.data.phase === 'exam', '重新打开后回到"考试中"（原来只看到套题列表、倒计时重置）');
  ok(page.data.currentSet && page.data.currentSet.id === setId, '恢复了正确的套题');
  ok(app.globalData.examDeadline === originalDeadline, 'deadline 用原来那个时间点，不是重新起算');
  ok(page.data.remainingSec > 0 && page.data.remainingSec <= 7500,
    '剩余时间是接着算的（' + page.data.remainingSec + 's）');

  // ── 离开太久、已经超时：重开后应当自动交卷
  storage['examState'] = { setId, deadline: Date.now() - 1000 };
  app.globalData.examDeadline = 0;
  app.globalData.examSet = '';
  page.setData({ phase: 'list', currentSet: null });
  page.onLoad.call(page, {});
  page.onShow.call(page);
  ok(page.data.phase === 'result', '已超时的话重开就自动交卷（phase=result）实测=' + page.data.phase);
  ok(!('examState' in storage), '交卷后考试状态被清掉（不会下次又续上一次考完的）');
}
out.push('检查项 ' + checks + '，失败 ' + fail.length);
for (const f of fail) out.push('  FAIL: ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_exam_nav.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_exam_nav.txt   checks=' + checks + ' failures=' + fail.length);
process.exit(fail.length ? 1 : 0);
