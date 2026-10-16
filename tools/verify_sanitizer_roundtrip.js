// 行为门禁：驱动**真实页面代码**往 studyData 里写数据，然后把结果过一遍
// sanitizeStudyData，断言**一个字段、一条记录、一个键都不许丢**。
//
// 为什么需要它（而不是只靠 verify_schema_coverage.js 的静态扫描）：
//   app.ts 启动时会把净化结果写回存储，所以净化器丢掉的任何东西都是**永久删除**。
//   静态扫描只能看"顶层字段名"，看不到**记录内部的形状漂移**——
//   真实事故就是这么来的：模拟考往 `listeningAnswers` 的一条记录里加
//   `submitted` / `score` / `totalScore` 记账键，而校验器要求"所有键都是数字"，
//   于是整条作答被丢弃（用户的听力成绩重启即失）。这只有"真的跑一遍再净化"才抓得住。
//
// 覆盖的写入路径（都调用页面真实方法，不是手搓对象）：
//   checkin.doCheckIn / listening.onOptionTap / exam-listening.select /
//   exam.submitExam（它会写出"没打开过的篇目"的裸阅读记录）/
//   exam-writing.save / exam-translation.save / vocab.markKnown /
//   sentences.toggleFavorite+toggleMaster / dictionary.addToVocab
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
// 抛出去的异常必须变成一条**可读的失败**，而不是让整个脚本崩掉：
// 崩掉时既没有结果文件，也没有"哪一项失败"，容易被误读成"门禁通过"。
process.on('uncaughtException', (e) => {
  ok(false, '未捕获异常: ' + (e && e.message));
  out.push('');
  // ---------------------------------------------------------------- 11. 边写边存
section('11. 模拟考写作/翻译：写完直接点「返回」也不能丢（原来只有点「保存」才落盘）');
{
  // 把 setTimeout 变成空操作 —— 防抖定时器在这里不触发，于是**只有显式 flush**
  // 这条路径能落盘，正好用来验证「返回前落盘」。
  const realTimeout = global.setTimeout;
  global.setTimeout = () => 0;
  const draftMod = draftUtil;
  wx.navigateBack = () => {};
  wx.showToast = () => {};

  const mkSetId = (src) => {
    const m = /CET-4 (\d{4})\.(\d{2}) 第(\d)套/.exec(src || '');
    return m ? m[1] + m[2] + m[3] : '';
  };
  const w0 = writings.find((w) => /^CET-4 \d{4}\.\d{2} 第\d套$/.test(w.source || ''));
  const t0 = translations.find((t) => /^CET-4 \d{4}\.\d{2} 第\d套$/.test(t.source || ''));
  ok(!!w0 && !!t0, '找到带套题来源的写作/翻译数据（写作 ' + (w0 && w0.source) + '，翻译 ' + (t0 && t0.source) + '）');

  const cases = [
    { rel: 'pages/exam/exam-writing/exam-writing.ts', field: 'writingAnswers', itemKey: 'prompt', src: w0 && w0.source, label: '写作' },
    { rel: 'pages/exam/exam-translation/exam-translation.ts', field: 'translationAnswers', itemKey: 'item', src: t0 && t0.source, label: '翻译' },
  ];
  for (const c of cases) {
    const page = loadPage(c.rel, {
      'data/writings': writings, 'data/translations': translations,
      'utils/stats': examSetInfo.stats, 'utils/theme': theme, 'utils/draft': draftMod,
    }, wx, app);
    page.onLoad.call(page, { setId: mkSetId(c.src) });
    const it = page.data[c.itemKey];
    ok(!!it, c.label + '页按套题号取到了题目（setId=' + mkSetId(c.src) + '）');
    if (!it) continue;

    page.onInput.call(page, { detail: { value: 'DRAFT-TEXT' } });
    const before = (sd()[c.field] || {})[it.id];
    ok(before !== 'DRAFT-TEXT', c.label + '：光输入还没落盘（防抖中，没写 storage）');

    page.goBack.call(page);
    const after = (sd()[c.field] || {})[it.id];
    ok(after === 'DRAFT-TEXT',
      c.label + '：点「返回」后草稿已落盘（原来直接 navigateBack，用户白写）实测=' + JSON.stringify(after));
  }
  global.setTimeout = realTimeout;
}
out.push('检查项 ' + checks + '，失败 ' + fail.length);
  for (const f of fail) out.push('  FAIL: ' + f);
  fs.writeFileSync(path.join(root, 'tmp', 'verify_sanitizer_roundtrip.txt'), out.join('\n'), 'utf8');
  console.log('CRASHED -> tmp/verify_sanitizer_roundtrip.txt   checks=' + checks + ' failures=' + fail.length);
  process.exit(1);
});
function section(t) { out.push(''); out.push('=== ' + t + ' ==='); }

function transpile(p) {
  return ts.transpileModule(fs.readFileSync(p, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
// `require` 只映射确实需要的模块；**遇到没映射的必须抛错**，不能给个默认值糊过去
// （否则被依赖的模块变成 undefined，测试会静默通过而真实页面崩）。
function loadModule(p, app, wx) {
  const m = { exports: {} };
  const req = (spec) => {
    if (spec.endsWith('data/synonyms')) return synModule.exports;
    throw new Error('unmapped require: ' + spec);
  };
  new Function('require', 'module', 'exports', 'getApp', 'wx', transpile(p))(
    req, m, m.exports, () => app || {}, wx || {});
  return m;
}
function loadDefault(p, app, wx) {
  const m = loadModule(p, app, wx);
  return m.exports.default !== undefined ? m.exports.default : m.exports;
}
// utils/scorer.ts 依赖它（用到**具名导出** buildSynonymMap，所以 shim 必须给整个 exports，
// 不能只给 default）。先加载出来供上面的 require 使用。
const synModule = loadModule(path.join(root, 'miniprogram/data/synonyms.ts'));
function loadPage(rel, map, wx, app) {
  const js = transpile(path.join(root, 'miniprogram', rel));
  const req = (s) => { for (const k of Object.keys(map)) if (s.endsWith(k)) return map[k]; throw new Error('unmapped require: ' + s) };
  let cap = null;
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(req, { exports: {} }, {}, (c) => { cap = c }, wx, () => app);
  cap.data = JSON.parse(JSON.stringify(cap.data));
  cap.setData = function (o) { Object.assign(this.data, o) };
  return cap;
}

const backup = loadDefault(path.join(root, 'miniprogram/utils/backup.ts'));
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));
const sentences = loadDefault(path.join(root, 'miniprogram/data/sentences.ts'));
const writings = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const translations = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));
const vocabExtracted = loadDefault(path.join(root, 'miniprogram/data/vocab_extracted.ts'));

const storage = {};
const toasts = [];
const wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v },
  removeStorageSync: (k) => { delete storage[k] },
  clearStorageSync: () => { for (const k of Object.keys(storage)) delete storage[k] },
  showToast: (o) => toasts.push(o && o.title), showModal: () => {}, showLoading: () => {}, hideLoading: () => {},
  navigateTo: () => {}, navigateBack: () => {}, switchTab: () => {}, reLaunch: () => {},
  getSystemInfoSync: () => ({ statusBarHeight: 20 }), getWindowInfo: () => ({ statusBarHeight: 20 }),
  createInnerAudioContext: () => ({ play: () => {}, stop: () => {}, destroy: () => {}, onError: () => {} }),
  request: () => {}, setClipboardData: () => {},
};
function emptyStudyData() {
  return {
    completedListens: [], masteredSentences: [], translationRecords: [], writingRecords: [],
    checkInDates: [], favoriteSentenceIds: [], hardSentences: [], readingAnswers: {},
    listeningAnswers: {}, writingAnswers: {}, translationAnswers: {}, customSentences: [],
    vocabWords: [], todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
    dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
  };
}
const app = { globalData: { darkMode: false, examSet: '', examDeadline: 0, studyData: emptyStudyData() } };
const sd = () => app.globalData.studyData;
const theme = { applyTheme: () => {}, getDarkMode: () => false }
// 边写边存工具（exam-writing / exam-translation 依赖它，必须映射，否则 unmapped require 直接崩）
const draftUtil = loadDefault(path.join(root, 'miniprogram/utils/draft.ts'), app, wx);
const want = () => { storage['studyData'] = app.globalData.studyData };

// ---------------------------------------------------------------- 1. 打卡
section('1. 打卡 doCheckIn（checkInDates + todayActivity）');
{
  const checkin = loadDefault(path.join(root, 'miniprogram/utils/checkin.ts'), app, wx);
  checkin.doCheckIn('listen');
  want();
  ok(sd().checkInDates.length === 1, '打卡写入了 checkInDates');
  ok(sd().todayActivity.listen === 1, '打卡写入了 todayActivity.listen');
}

// ---------------------------------------------------------------- 2. 练习模式听力
section('2. H7 练习模式听力必须按**题号**存（原来按页索引，29 套里 26 套偏移 1）');
{
  const page = loadPage('pages/listening/listening.ts',
    { 'data/listening': listening, 'utils/checkin': { doCheckIn: () => {} }, 'utils/theme': theme }, wx, app);
  page.onLoad.call(page, {});
  // ⚠️ 必须挑一套**页索引 ≠ 题号**的来测。数据里有 3 套两者恰好相等（多一个 Directions 页），
  // 挑到那 3 套就分不出"存的是页索引还是题号"—— p1 变异第一次没被抓住就是这个原因。
  let picked = null, pi = -1, qNum = -1;
  for (const cand of page.data.passages) {
    if (!(cand.qCount > 0)) continue;
    page.enterDetail.call(page, { currentTarget: { dataset: { id: cand.id } } });
    const pgs = page.data.pages;
    const i = pgs.findIndex((x) => x.type === 'q');
    if (i < 0) continue;
    if (pgs[i].qNum !== i) { picked = cand; pi = i; qNum = pgs[i].qNum; break }
  }
  ok(!!picked, '数据里存在"页索引 ≠ 题号"的套（否则这个门禁根本测不出问题）');
  if (picked) {
    out.push('  挑中 ' + picked.title + '：第一个题目页 pi=' + pi + ' 对应 Q' + qNum);
    page.enterDetail.call(page, { currentTarget: { dataset: { id: picked.id } } });
    page.onOptionTap.call(page, { currentTarget: { dataset: { i: String(pi), oi: '0' } } });
    want();
    const rec = sd().listeningAnswers[picked.id] || {};
    const keys = Object.keys(rec).map(Number);
    ok(keys.length === 1, '写入 1 个答案键（实测 ' + JSON.stringify(keys) + '）');
    ok(keys[0] === qNum,
      '键是**题号** Q' + qNum + '，不是页索引 ' + pi + '（原来存页索引 → 模拟考和统计页按题号读，整体错位）');
    ok(keys.indexOf(pi) < 0, '存进去的不是页索引 ' + pi);
    // 端到端：模拟考按题号读同一张表，必须读到刚才选的那个答案
    ok(rec[qNum] === 0, '模拟考按题号读同一张表，读到的是刚才选的答案（原来会落到别的题上）');
  }
}

// ---------------------------------------------------------------- 3. 模拟考听力
section('3. 模拟考听力 select（题号键）');
const examSetInfo = (() => {
  const stats = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
  const sets = [];
  for (const l of listening) {
    if (!stats.isAnswerableListening(l)) continue;
    const m = String(l.title).match(/(\d{4})(\d{2})(\d)/);
    if (!m) continue;
    const prefix = m[1] + m[2] + m[3];
    if (sets.find((x) => x.id === prefix)) continue;
    sets.push({ id: prefix, listeningId: l.id, readingIds: stats.readingIdsForSet(loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts')), prefix) });
  }
  sets.sort((a, b) => b.id.localeCompare(a.id));
  return { sets, stats };
})();
{
  const target = examSetInfo.sets.find((s) => s.readingIds.length >= 4) || examSetInfo.sets[0];
  app.globalData.examSet = target.id;
  const page = loadPage('pages/exam/exam-listening/exam-listening.ts',
    { 'data/listening': listening, 'utils/theme': theme }, wx, app);
  page.onLoad.call(page, {});
  page.select.call(page, { currentTarget: { dataset: { qi: '1', oi: '0' } } });
  want();
  ok(Object.keys(sd().listeningAnswers[target.listeningId] || {}).length >= 1, '模拟考作答写进了 listeningAnswers');
}

// ---------------------------------------------------------------- 4. 模拟考交卷
section('4. 模拟考 submitExam（会产生"没打开过的篇目"的裸阅读记录 + 听力记账键）');
{
  const target = examSetInfo.sets.find((s) => s.readingIds.length >= 4);
  app.globalData.examSet = target.id;
  const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
  const page = loadPage('packageReading/pages/exam/exam.ts', {
    'data/readings': readings,
    'data/listening': listening,
    'data/writings': writings,
    'data/translations': translations,
    'utils/scorer': loadDefault(path.join(root, 'miniprogram/utils/scorer.ts')),
    'utils/theme': theme,
    'utils/stats': examSetInfo.stats,
  }, wx, app);
  page.onLoad.call(page, {});
  const set = page.data.examSets.find((s) => s.id === target.id) || page.data.examSets[0];
  page.setData({ currentSet: set, phase: 'result' });
  // 只答一道听力，阅读一篇都不打开 —— 这正是会写裸记录的场景
  page.submitExam.call(page);
  want();
  const bare = Object.keys(sd().readingAnswers).filter((k) => {
    const r = sd().readingAnswers[k];
    return r && !r.blankAnswers && r.submitted !== undefined;
  });
  ok(bare.length > 0, '交卷确实写出了"没打开过的篇目"的裸阅读记录（共 ' + bare.length + ' 条）');
  const la = sd().listeningAnswers[set.listeningId];
  ok(!!la && la.submitted === true, '听力记录里带上了 submitted 记账键');
  ok(!!la && (la.score !== undefined || la.totalScore !== undefined), '听力记录里带上了 score/totalScore 记账键');
}

// ---------------------------------------------------------------- 5. 模拟考写作/翻译
section('5. 模拟考写作/翻译页保存作答');
{
  const w = loadPage('pages/exam/exam-writing/exam-writing.ts',
    { 'data/writings': writings, 'utils/stats': examSetInfo.stats, 'utils/theme': theme, 'utils/draft': draftUtil }, wx, app);
  app.globalData.examSet = examSetInfo.sets[0].id;
  w.onLoad.call(w, {});
  if (w.data.prompt) {
    w.setData({ answer: 'This is my essay.' });
    w.save.call(w);
    want();
    ok(Object.keys(sd().writingAnswers).length >= 1, '写作作答写进了 writingAnswers');
  } else {
    ok(false, '写作页没取到题目（夹具不对）');
  }

  const t = loadPage('pages/exam/exam-translation/exam-translation.ts',
    { 'data/translations': translations, 'utils/stats': examSetInfo.stats, 'utils/theme': theme, 'utils/draft': draftUtil }, wx, app);
  t.onLoad.call(t, {});
  if (t.data.item) {
    t.setData({ answer: 'My translation.' });
    t.save.call(t);
    want();
    ok(Object.keys(sd().translationAnswers).length >= 1, '翻译作答写进了 translationAnswers');
  } else {
    ok(false, '翻译页没取到题目（夹具不对）');
  }
}

// ---------------------------------------------------------------- 6. 背词 / 例句 / 词典
section('6. 背词 markKnown / 例句收藏掌握 / 词典加入');
{
  const vocab = loadPage('pages/vocab/vocab.ts', {
    'data/vocab_extracted': vocabExtracted,
    'utils/theme': theme,
    'utils/api': {
      lookupWord: async () => ({}), aiTranslateWord: async () => ({}),
      translateTextBatch: async () => ([]), translateText: async () => (''), generateSentence: async () => ([]),
    },
  }, wx, app);
  sd().vocabWords.push({ word: 'abandon', phonetic: '', definition: '', chn: '', source: '', context: '', contextCn: '', audioUrl: '', status: 'new', correctStreak: 0, growth: 0, stars: 0, lastReviewDate: '' });
  vocab.setData({ gameWord: sd().vocabWords[0], challengeActive: false, tab: 0, searchQuery: '' });
  const realST = global.setTimeout;
  global.setTimeout = () => 0;
  try { vocab.markKnown.call(vocab) } finally { global.setTimeout = realST }
  want();
  ok(sd().vocabWords[0].correctStreak === 1, 'markKnown 更新了 vocabWords');

  const st = loadPage('pages/sentences/sentences.ts', {
    'data/sentences': sentences, 'utils/theme': theme, 'utils/checkin': { doCheckIn: () => {} },
    'utils/backup': backup,
    'utils/api': { generateSentence: async () => ([]), parseSentences: async () => ([]) },
  }, wx, app);
  st.onLoad.call(st, {});
  const sid = String(st.data.filteredSentences[0].id);
  st.toggleFavorite.call(st, { currentTarget: { dataset: { id: sid } } });
  st.toggleMaster.call(st, { currentTarget: { dataset: { id: sid } } });
  want();
  ok(sd().favoriteSentenceIds.length === 1 && sd().masteredSentences.length === 1, '例句收藏/掌握写入了两个 id 列表');

  const dict = loadPage('pages/dictionary/dictionary.ts', {
    'utils/theme': theme,
    'utils/api': { lookupWord: async () => ({}), aiFullDict: async () => ({}), checkHealth: async () => ({}) },
  }, wx, app);
  dict.setData({ result: { word: 'beta', phonetic: '', chinese: '乙', audio: '', meanings: [] } });
  dict.addToVocab.call(dict);
  want();
  ok(sd().vocabWords.some((x) => x.word === 'beta'), '词典加入单词本写入了 vocabWords');
}

// ---------------------------------------------------------------- 7. 净化往返
section('7. 净化往返：App 自己写出来的数据，一个都不许丢');
{
  const r = backup.sanitizeStudyData(sd());
  out.push('  accepted: ' + JSON.stringify(r.accepted));
  out.push('  rejected: ' + JSON.stringify(r.rejected));
  out.push('  unknown:  ' + JSON.stringify(r.unknown));
  ok(r.rejected.length === 0, '没有任何字段被拒（rejected 为空）');
  const dropped = r.accepted.filter((a) => a.indexOf('丢弃') >= 0);
  ok(dropped.length === 0, '没有任何字段发生"丢弃 N 项"（实测 ' + JSON.stringify(dropped) + '）');
  ok(r.unknown.length === 0, '没有出现未声明的字段（实测 ' + JSON.stringify(r.unknown) + '）');

  // 逐字段比对：净化后的值必须和写入的一致（不能只比"字段还在"）。
  //
  // 比较前要**按键名归一化**：净化器会按 schema 的顺序重建对象，键序不同不代表内容不同。
  // 所以先递归排序键名再序列化，这样抓的是"真的少了一个键/值变了"，
  // 而不是"键的顺序变了"。
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    }
    const s = JSON.stringify(v)
    return s === undefined ? 'undefined' : s
  }
  const before = canon(sd());
  const after = canon(r.data);
  ok(before === after, '净化结果与写入内容**逐键相同**（说明一个键都没丢）');
  if (before !== after) {
    out.push('    before: ' + before.slice(0, 700));
    out.push('    after:  ' + after.slice(0, 700));
  }

  // 再跑一遍：净化必须是幂等的
  const twice = backup.sanitizeStudyData(r.data);
  ok(canon(twice.data) === after, '再净化一次结果不变（幂等）');

  // schema 落后于代码时的兜底：本版本**不认识**的字段必须被原样保留。
  // 场景：新版本写了新字段、用户回退旧版本；或某个页面偷偷写了未声明字段。
  // 一旦这里丢掉，app.ts 写回存储就是永久删除 —— 这正是本轮三个数据丢失事故的成因。
  const future = Object.assign({}, sd(), { someFutureField: { a: 1 }, anotherOne: [1, 2] });
  const r2 = backup.sanitizeStudyData(future);
  ok(r2.unknown.indexOf('someFutureField') >= 0 && r2.unknown.indexOf('anotherOne') >= 0,
    '未声明的字段被识别为 unknown');
  ok(JSON.stringify(r2.data.someFutureField) === '{"a":1}', '未声明的**对象**字段被原样保留');
  ok(JSON.stringify(r2.data.anotherOne) === '[1,2]', '未声明的**数组**字段被原样保留');
  ok(r2.rejected.length === 0, '未声明的字段不会被算成"被拒"（不触发启动写回）');
}

// ---------------------------------------------------------------- 8. 反向：坏数据仍然会被丢
section('8. 反向验证：真正的坏数据仍然会被丢掉（净化器没有变成"什么都放行"）');
{
  const r = backup.sanitizeStudyData({ checkInDates: 123, dailyGoal: null, favoriteSentenceIds: [1, 'x', 2] });
  ok(r.rejected.indexOf('checkInDates') >= 0, 'checkInDates 是数字 → 被拒');
  ok(r.rejected.indexOf('dailyGoal') >= 0, 'dailyGoal 是 null → 被拒');
  ok(Array.isArray(r.data.favoriteSentenceIds) && r.data.favoriteSentenceIds.length === 2,
    'favoriteSentenceIds 里的坏元素被丢、好元素保留（[1,"x",2] → 2 项）');
}

// ---------------------------------------------------------------- 9. H7 旧数据迁移
section('9. H7 旧键空间迁移：不确定的搬进保管箱，不猜、不删');
{
  // 直接驱动 app.ts 的启动路径：喂一份"练习页索引 + 模拟考题号"混在一起的旧 storage
  const mixed = Object.assign(emptyStudyData(), {
    listeningAnswers: {
      111: { 0: 1, 1: 2, 2: 3 },                                        // 无记账键 → 无法归类
      222: { 0: 3, 1: 0, 2: 1, submitted: true, score: 2, totalScore: 25 }, // 确定是模拟考
    },
  });
  const store = { studyData: JSON.parse(JSON.stringify(mixed)) };
  const appWx = {
    getStorageSync: (k) => (k in store ? store[k] : ''), setStorageSync: (k, v) => { store[k] = v },
    request: () => {}, reLaunch: () => {}, getSystemInfoSync: () => ({ statusBarHeight: 20 }),
  };
  const appJs = transpile(path.join(root, 'miniprogram/app.ts'));
  let appInst = null;
  const reqApp = (s) => {
    if (s.endsWith('utils/theme')) return { applyTheme: () => {}, getDarkMode: () => false }
    if (s.endsWith('utils/backup')) return backup
    throw new Error('unmapped require: ' + s)
  };
  new Function('require', 'module', 'exports', 'App', 'wx', 'getApp', appJs)(
    reqApp, { exports: {} }, {}, (c) => { appInst = c }, appWx, () => ({}));
  ok(!!appInst, 'app.ts 能加载（桩齐了）');
  appInst.onLaunch.call(appInst);
  // 以**内存里**的结果为准：写回存储只在"确实迁移了/确实修了坏字段"时发生，
  // 拿 store 判断会把"没写回"和"没迁移"混为一谈（p2 变异第一次就是在这里崩的）。
  const after = appInst.globalData.studyData;

  ok(after.listeningAnswersLegacy && after.listeningAnswersLegacy[111] !== undefined,
    '无法归类的旧记录被搬进 listeningAnswersLegacy');
  ok(canon(after.listeningAnswersLegacy && after.listeningAnswersLegacy[111]) === canon({ 0: 1, 1: 2, 2: 3 }),
    '搬过去的是**原样**内容（一个字节都没丢）');
  ok(after.listeningAnswers[111] === undefined,
    '原位置不再留着它（否则统计和模拟考仍被旧键污染）');
  ok(store.studyData.listeningAnswersLegacy && store.studyData.listeningAnswersLegacy[111] !== undefined,
    '迁移结果**写回了存储**（否则下次启动又要再治一遍）');

  ok(after.listeningAnswers[222] !== undefined && after.listeningAnswers[222].submitted === true,
    '带记账键的模拟考记录**留在原地**');
  ok(after.listeningAnswers[222][0] === undefined,
    '模拟考记录里删掉了键 0（题号从 1 开始，键 0 只可能是页索引）');
  ok(after.listeningAnswers[222][1] === 0 && after.listeningAnswers[222][2] === 1,
    '模拟考记录的题号键一个没动');
  ok(after.listeningAnswers[222].score === 2 && after.listeningAnswers[222].totalScore === 25,
    '模拟考记录的记账键也保留');

  // 幂等：再启动一次不该继续搬（111 已经不在 listeningAnswers 里了）
  const store2 = { studyData: JSON.parse(JSON.stringify(after)) };
  const appWx2 = {
    getStorageSync: (k) => (k in store2 ? store2[k] : ''), setStorageSync: (k, v) => { store2[k] = v },
    request: () => {}, reLaunch: () => {}, getSystemInfoSync: () => ({ statusBarHeight: 20 }),
  };
  let appInst2 = null;
  new Function('require', 'module', 'exports', 'App', 'wx', 'getApp', appJs)(
    reqApp, { exports: {} }, {}, (c) => { appInst2 = c }, appWx2, () => ({}));
  appInst2.onLaunch.call(appInst2);
  ok(canon(store2.studyData.listeningAnswersLegacy) === canon(after.listeningAnswersLegacy),
    '再启动一次，保管箱内容不变（幂等）');
  ok(canon(store2.studyData.listeningAnswers) === canon(after.listeningAnswers),
    '再启动一次，listeningAnswers 不变（幂等）');
}

// ---------------------------------------------------------------- 10. AI 形状不符
// 这一段必须 await（translation.submit 是 async），所以和收尾一起放进 async 块。
;(async () => {
section('10. AI 返回的形状不符时，不许把坏形状存进 storage（否则下次启动被静默丢掉）');
{
  // 桩：故意返回**错形状** —— 把作文的三项冒充翻译的四项、suggestions 是数字、
  // reference 是对象。页面若只判 `if (ai.x)` 就会把这些原样存下来。
  const badApi = {
    checkHealth: async () => ({ apiKey: true }),
    correctTranslation: async () => ({
      score: 88,
      dimensions: { content: 80, structure: 70, language: 60 },
      suggestions: 12345,
      reference: { oops: true },
    }),
  };
  const realTimeout = global.setTimeout;
  global.setTimeout = () => 0;   // 别让 8 秒超时定时器把门禁拖住
  const scorerMod = loadDefault(path.join(root, 'miniprogram/utils/scorer.ts'), app, wx)
  // 就地加载：第 1 节里的 checkin 是**块作用域**的，这里看不到
  const checkinMod = loadDefault(path.join(root, 'miniprogram/utils/checkin.ts'), app, wx);
  const backupMod = loadDefault(path.join(root, 'miniprogram/utils/backup.ts'), app, wx);
  wx.showLoading = () => {}; wx.hideLoading = () => {};
  const page = loadPage('pages/translation/translation.ts', {
    'utils/api': badApi, 'utils/theme': theme, 'utils/checkin': checkinMod,
    'data/translations': translations, 'utils/scorer': scorerMod,
  }, wx, app);
  page.onLoad.call(page, {});
  const item = page.data.translations.find((t) => t.scorable !== false) || page.data.translations[0];
  page.enterDetail.call(page, { currentTarget: { dataset: { id: item.id } } });
  page.setData({ aiAvailable: true, aiEnabled: true, userAnswer: 'My translation answer here.' });
  await page.submit.call(page);
  global.setTimeout = realTimeout;
  want();

  const recs = sd().translationRecords || [];
  const rec = recs[recs.length - 1];
  ok(!!rec, '提交后产生了一条翻译记录');
  if (rec) {
    const d = rec.dimensions || {};
    ok(['vocabulary', 'grammar', 'semantics', 'expression'].every((k) => typeof d[k] === 'number'),
      'dimensions 仍是**四数字**形状（实测 ' + JSON.stringify(d) + '）—— AI 给错形状时回退本地分');
    ok(typeof rec.reference === 'string', 'reference 是字符串（AI 给对象时不采信）');
    ok(typeof rec.suggestions === 'string', 'suggestions 是字符串（AI 给数字时不采信）');
  }
  // 端到端：这条记录必须能通过启动净化，不能下次启动被静默丢掉
  const r = backupMod.sanitizeStudyData(sd());
  const kept = (r.data.translationRecords || []).length;
  ok((r.rejected || []).length === 0, '没有任何字段被拒（实测 ' + JSON.stringify(r.rejected) + '）');
  ok(kept === recs.length, '记录条数没变（' + recs.length + ' → ' + kept + '），不会被静默丢掉');
}

out.push('');
// ---------------------------------------------------------------- 11. 边写边存
section('11. 模拟考写作/翻译：写完直接点「返回」也不能丢（原来只有点「保存」才落盘）');
{
  // 把 setTimeout 变成空操作 —— 防抖定时器在这里不触发，于是**只有显式 flush**
  // 这条路径能落盘，正好用来验证「返回前落盘」。
  const realTimeout = global.setTimeout;
  global.setTimeout = () => 0;
  const draftMod = draftUtil;
  wx.navigateBack = () => {};
  wx.showToast = () => {};

  const mkSetId = (src) => {
    const m = /CET-4 (\d{4})\.(\d{2}) 第(\d)套/.exec(src || '');
    return m ? m[1] + m[2] + m[3] : '';
  };
  const w0 = writings.find((w) => /^CET-4 \d{4}\.\d{2} 第\d套$/.test(w.source || ''));
  const t0 = translations.find((t) => /^CET-4 \d{4}\.\d{2} 第\d套$/.test(t.source || ''));
  ok(!!w0 && !!t0, '找到带套题来源的写作/翻译数据（写作 ' + (w0 && w0.source) + '，翻译 ' + (t0 && t0.source) + '）');

  const cases = [
    { rel: 'pages/exam/exam-writing/exam-writing.ts', field: 'writingAnswers', itemKey: 'prompt', src: w0 && w0.source, label: '写作' },
    { rel: 'pages/exam/exam-translation/exam-translation.ts', field: 'translationAnswers', itemKey: 'item', src: t0 && t0.source, label: '翻译' },
  ];
  for (const c of cases) {
    const page = loadPage(c.rel, {
      'data/writings': writings, 'data/translations': translations,
      'utils/stats': examSetInfo.stats, 'utils/theme': theme, 'utils/draft': draftMod,
    }, wx, app);
    page.onLoad.call(page, { setId: mkSetId(c.src) });
    const it = page.data[c.itemKey];
    ok(!!it, c.label + '页按套题号取到了题目（setId=' + mkSetId(c.src) + '）');
    if (!it) continue;

    page.onInput.call(page, { detail: { value: 'DRAFT-TEXT' } });
    const before = (sd()[c.field] || {})[it.id];
    ok(before !== 'DRAFT-TEXT', c.label + '：光输入还没落盘（防抖中，没写 storage）');

    page.goBack.call(page);
    const after = (sd()[c.field] || {})[it.id];
    ok(after === 'DRAFT-TEXT',
      c.label + '：点「返回」后草稿已落盘（原来直接 navigateBack，用户白写）实测=' + JSON.stringify(after));
  }
  global.setTimeout = realTimeout;
}
out.push('检查项 ' + checks + '，失败 ' + fail.length);
for (const f of fail) out.push('  FAIL: ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_sanitizer_roundtrip.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_sanitizer_roundtrip.txt   checks=' + checks + ' failures=' + fail.length);
process.exit(fail.length ? 1 : 0);
})();
