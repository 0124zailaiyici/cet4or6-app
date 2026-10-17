// Verifies the medium-severity page fixes by running the pages' REAL code.
//
// Covered here (the three HIGH ones live in tools/verify_backup.js and the
// statistics/profile ones in tools/verify_stats_pages.js):
//   M1 settings.clearCache used wx.clearStorageSync(), which also wiped api_base /
//      api_token (silently reverting to the default server), darkMode and hasGuided.
//   M2 dailyGoal was write-only - the home page's mission used hardcoded `=== 0`
//      checks, so changing the daily goal in settings did nothing. Its router also
//      matched on the DISPLAY title, so "读一个句子" (contains 句子) was sent to the
//      listening page.
//   M3 dictionary's `adding` flag was set true and never reset, so after adding one
//      word the button stayed "✅ 已加入单词本" forever and later adds were silent
//      no-ops.
//   M5 entering immersion mode never recomputed immFavStatus/immMasterStatus, so the
//      first card showed stale (unselected) buttons.
//   M6 switching topic/search inside immersion left immersionIndex out of range,
//      rendering a blank card and sending `undefined` as the button's data-id
//      (Number(undefined) -> NaN) into the favourites/mastered lists.
//   M7 the daily challenge's "不认识" button RAISED mastery (copied from markKnown):
//      correctStreak+1, stars+1, and a promotion to master at streak 3.
//
// NOTE ON TIMERS: markHard/markKnown schedule their follow-up with setTimeout(300).
// Those callbacks would fire after the test finished and throw asynchronously, so
// setTimeout is stubbed out for the duration of those calls.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

const out = [], fail = [];
const say = (s) => out.push(s);
let checks = 0;
function ok(cond, label) {
  checks++;
  if (!cond) fail.push(label);
  say('  ' + (cond ? 'PASS' : 'FAIL') + '  ' + label);
}
function section(t) { say(''); say('=== ' + t + ' ==='); }

// 任何未捕获的异常都必须变成一条 FAIL 并正常落盘。
// 否则脚本会中途崩掉、只留下一个空报告，看起来像"没有失败"。
// （本项目踩过这个坑：异常逃出测试桩，导致门禁假绿。）
process.on('uncaughtException', (e) => {
  checks++;
  fail.push('未捕获异常: ' + (e && e.message));
  say('  FAIL  未捕获异常（应记成失败而不是崩溃）: ' + (e && e.message));
  finish();
});

function transpile(p) {
  return ts.transpileModule(fs.readFileSync(p, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
// `app` / `wx` 是可选的：utils/checkin.ts 里的 getTodayActivity / doCheckIn 会调用
// 全局的 getApp() 和 wx，所以加载它时必须把这两个也注入进去（页面加载器 loadPage 已经这么做）。
function loadDefault(p, app, wx) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'getApp', 'wx', transpile(p))(
    mod, mod.exports, () => app || {}, wx || {});
  return mod.exports.default !== undefined ? mod.exports.default : mod.exports;
}
function loadPage(rel, map, wx, app) {
  const js = transpile(path.join(root, 'miniprogram', rel));
  const req = (spec) => {
    for (const k of Object.keys(map)) if (spec.endsWith(k)) return map[k];
    throw new Error('unmapped require: ' + spec);
  };
  let captured = null;
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(
    req, { exports: {} }, {}, (c) => { captured = c }, wx, () => app);
  const page = captured;
  page.data = JSON.parse(JSON.stringify(captured.data));
  page.setData = function (o) { Object.assign(this.data, o) };
  return page;
}
// Run fn with setTimeout disabled (see NOTE ON TIMERS above).
function withoutTimers(fn) {
  const real = global.setTimeout;
  global.setTimeout = () => 0;
  try { return fn() } finally { global.setTimeout = real }
}

const staticSentences = loadDefault(path.join(root, 'miniprogram/data/sentences.ts'));
const vocabExtracted = loadDefault(path.join(root, 'miniprogram/data/vocab_extracted.ts'));

function makeWx(storage, extra) {
  const files = {};
  const toasts = [];
  const wx = Object.assign({
    env: { USER_DATA_PATH: '/userdata' },
    _files: files,
    _toasts: toasts,
    getStorageSync: (k) => (k in storage ? storage[k] : ''),
    setStorageSync: (k, v) => { storage[k] = v },
    removeStorageSync: (k) => { delete storage[k] },
    clearStorageSync: () => { for (const k of Object.keys(storage)) delete storage[k] },
    getStorageInfoSync: () => ({ currentSize: 4, keys: Object.keys(storage) }),
    showToast: (o) => toasts.push(o.title),
    showModal: (o) => { if (extra && extra.onModal) extra.onModal(o) },
    setClipboardData: () => {},
    navigateTo: (o) => { if (extra && extra.onNavigate) extra.onNavigate(o) },
    switchTab: (o) => { if (extra && extra.onNavigate) extra.onNavigate(o) },
    reLaunch: () => {},
    request: () => {},
    getWindowInfo: () => ({ windowWidth: 375, windowHeight: 800, statusBarHeight: 20 }),
    getSystemInfoSync: () => ({ statusBarHeight: 20, windowWidth: 375, windowHeight: 800 }),
    createInnerAudioContext: () => ({ play: () => {}, stop: () => {}, destroy: () => {}, onError: () => {} }),
    getFileSystemManager: () => ({ writeFileSync: () => {}, readFileSync: () => '' }),
  }, extra && extra.wx ? extra.wx : {});
  return wx;
}

// ============================================================ M3 dictionary

section('M3 词典「加入单词本」按钮');
{
  const storage = {};
  const wx = makeWx(storage);
  const app = { globalData: { darkMode: false, studyData: { vocabWords: [] } } };
  const map = {
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/api': { lookupWord: async () => ({}), aiFullDict: async () => ({}), checkHealth: async () => ({}) },
  };
  const page = loadPage('pages/dictionary/dictionary.ts', map, wx, app);

  // 查词 A → 加入
  page.setData({ result: { word: 'alpha', phonetic: '', chinese: '甲', audio: '', meanings: [] } })
  page.addToVocab.call(page)
  ok(app.globalData.studyData.vocabWords.length === 1, '加入第 1 个词成功')
  ok(app.globalData.studyData.vocabWords[0].lastReviewDate === '',
    '新加入的词带 lastReviewDate 字段（与别处新建词的形状一致）')
  ok(page.data.addedWord === 'alpha', '加入后按钮状态记的是"alpha"')

  // 查词 B（换词）→ 按钮必须复位，且真的能加进去
  page.onInput.call(page, { detail: { value: 'beta' } })
  ok(page.data.addedWord === '', '换词后"已加入"状态复位（旧代码 adding 永不复位）')
  page.setData({ result: { word: 'beta', phonetic: '', chinese: '乙', audio: '', meanings: [] } })
  page.addToVocab.call(page)
  ok(app.globalData.studyData.vocabWords.length === 2,
    '第 2 个词真的加进去了（旧代码会静默 no-op，用户以为加了）')
  ok(app.globalData.studyData.vocabWords[0].word === 'beta', '第 2 个词在最前')

  // 重复点同一个词不应重复插入
  page.addToVocab.call(page)
  ok(app.globalData.studyData.vocabWords.length === 2, '同一个词再点一次不会重复插入')

  // 已在单词本里的词：按钮应显示已加入
  page.onInput.call(page, { detail: { value: 'alpha' } })
  page.setData({ result: { word: 'alpha', phonetic: '', chinese: '甲', audio: '', meanings: [] } })
  page.addToVocab.call(page)
  ok(app.globalData.studyData.vocabWords.length === 2, '已在词表里的词不会重复插入')
  ok(page.data.addedWord === 'alpha', '已在词表里的词按钮显示"已加入"')
}

// ============================================================ M5 / M6 immersion

section('M5/M6 沉浸模式状态与索引');
{
  const storage = {};
  const wx = makeWx(storage);
  const first = staticSentences[0];
  const app = {
    globalData: {
      darkMode: false,
      studyData: {
        masteredSentences: [first.id], favoriteSentenceIds: [first.id], customSentences: [],
        dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 }, checkInDates: [],
      },
    },
  };
  const map = {
    'data/sentences': staticSentences,
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/checkin': { doCheckIn: () => {} },
    'utils/backup': loadDefault(path.join(root, 'miniprogram/utils/backup.ts')),
    'utils/api': { generateSentence: async () => [], parseSentences: async () => [] },
  };
  const page = loadPage('pages/sentences/sentences.ts', map, wx, app);
  page.onLoad.call(page, {});

  // M5：进入沉浸模式要按第 1 句重算高亮（第 1 句已收藏 + 已掌握）
  page.switchMode.call(page, { currentTarget: { dataset: { mode: 'immersion' } } })
  ok(page.data.viewMode === 'immersion', '切到沉浸模式')
  ok(page.data.immFavStatus === true, '进入沉浸后第 1 句的收藏高亮正确（旧代码恒为 false）')
  ok(page.data.immMasterStatus === true, '进入沉浸后第 1 句的掌握高亮正确（旧代码恒为 false）')

  // M6：沉浸中搜索把列表缩短 → 索引必须钳回范围
  page.setData({ immersionIndex: 40 })
  page.setData({ searchQuery: 'zzzzzzzz-not-present' })
  page.doFilter.call(page)
  ok(page.data.filteredSentences.length === 0, '搜索后列表为空')
  ok(page.data.immersionIndex <= Math.max(0, page.data.filteredSentences.length - 1),
    '索引被钳回有效范围（旧代码保持 40，wxml 渲染空白卡片）')
  ok(page.data.immFavStatus === false && page.data.immMasterStatus === false,
    '列表为空时两个高亮都复位')

  // 换一个能匹配到 1 条的查询，确认索引指向真实存在的句子
  page.setData({ searchQuery: staticSentences[0].english.slice(0, 8) })
  page.doFilter.call(page)
  const cur = page.data.filteredSentences[page.data.immersionIndex]
  ok(!!cur, '索引指向真实存在的句子（不再是 undefined）')
  // cur 可能真的是 undefined（索引没钳住时就是这样）—— 必须先判空再取 id，
  // 否则测试自己会抛异常崩掉，而不是把这个 bug 记成一条 FAIL。
  ok(!!cur && page.data.immFavStatus === (page.data.favoriteIds.indexOf(cur.id) >= 0),
    '高亮与当前句一致')

  // M6 的数据污染：按钮传 undefined 时不能把 NaN 存进收藏/掌握
  const favBefore = page.data.favoriteIds.length
  const masBefore = page.data.masteredIds.length
  page.toggleFavorite.call(page, { currentTarget: { dataset: {} } })
  page.toggleMaster.call(page, { currentTarget: { dataset: {} } })
  ok(page.data.favoriteIds.length === favBefore, 'data-id 缺失时收藏列表不变（旧代码会存进 NaN）')
  ok(page.data.masteredIds.length === masBefore, 'data-id 缺失时掌握列表不变')
  ok(!page.data.favoriteIds.some((x) => !isFinite(x)), '收藏列表里没有 NaN')
  ok(!page.data.masteredIds.some((x) => !isFinite(x)), '掌握列表里没有 NaN')
}

// ============================================================ M7 vocab 不认识

section('M7 每日挑战点「不认识」不能加掌握度');
{
  function runMarkHard(challengeActive) {
    const storage = {};
    const wx = makeWx(storage);
    // 词表里放一个已经练到 2 连对、1 颗星的词
    const word = {
      word: 'abandon', phonetic: '', definition: '', chn: '', source: '', context: '', contextCn: '',
      audioUrl: '', status: 'learning', correctStreak: 2, growth: 1, stars: 1, lastReviewDate: '',
    };
    const app = { globalData: { darkMode: false, studyData: { vocabWords: [word] } } };
    const map = {
      'data/vocab_extracted': vocabExtracted,
      'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
      'utils/api': {
        lookupWord: async () => ({}), aiTranslateWord: async () => ({}),
        translateTextBatch: async () => ([]), translateText: async () => (''),
        generateSentence: async () => ([]),
      },
    };
    const page = loadPage('pages/vocab/vocab.ts', map, wx, app);
    page.setData({ gameWord: word, challengeActive, tab: 0, searchQuery: '' });
    withoutTimers(() => page.markHard.call(page));
    return { word: app.globalData.studyData.vocabWords[0], storage, page };
  }

  // 挑战模式（原先会加掌握度）
  const c = runMarkHard(true);
  ok(c.word.correctStreak === 0, '挑战模式「不认识」：correctStreak 归零（旧代码 +1 变成 3）');
  ok(c.word.status === 'review', '挑战模式「不认识」：状态转为 review（旧代码会升 master）');
  ok(c.word.stars === 1, '挑战模式「不认识」：stars 不变（旧代码 +1）');
  ok(c.word.growth === 1, '挑战模式「不认识」：growth 不变');
  ok(c.storage['studyData'] && c.storage['studyData'].vocabWords[0].status === 'review',
    '挑战模式「不认识」的结果写进了 storage');

  // 普通模式（原先改了内存但**不落盘**）
  const n = runMarkHard(false);
  ok(n.word.correctStreak === 0 && n.word.status === 'review', '普通模式「不认识」：转为 review');
  ok(n.storage['studyData'] && n.storage['studyData'].vocabWords[0].status === 'review',
    '普通模式「不认识」的结果也写进了 storage（旧代码只改内存，重启就丢）');
}

// ============================================================ M1 清缓存范围

section('M1 清除数据的范围');
{
  const storage = {
    studyData: { vocabWords: [{ word: 'x' }], checkInDates: ['2026-01-01'], dailyGoal: { listen: 3, sentence: 3, translation: 3, writing: 3 } },
    darkMode: true,
    hasGuided: true,
    api_base: 'https://my-server.example/cet4',
    api_token: 'secret-token',
    vocab_streak: 12,
    dictHistory: ['alpha'],
    translationFavIds: [1, 2],
    feedbackList: [{ t: 'x' }],
    ach_words100: 5,
    pack_basic: { got: 3 },
  };
  let modal = null;
  const wx = makeWx(storage, { onModal: (o) => { modal = o } });
  const app = { globalData: { studyData: storage.studyData, darkMode: true } };
  const map = {
    'utils/theme': { getDarkMode: () => wx.getStorageSync('darkMode') === true, toggleDarkMode: () => true },
    'utils/backup': loadDefault(path.join(root, 'miniprogram/utils/backup.ts')),
  };
  const page = loadPage('pages/settings/settings.ts', map, wx, app);
  page.clearCache.call(page);
  ok(!!modal, 'clearCache 弹了确认框')
  modal.success({ confirm: true })

  ok(storage['api_base'] === 'https://my-server.example/cet4', 'api_base 被保留（旧代码连它一起清掉，会悄悄回退默认服务器）')
  ok(storage['api_token'] === 'secret-token', 'api_token 被保留')
  ok(storage['hasGuided'] === true, 'hasGuided 被保留（旧代码会重新弹引导页）')
  ok(storage['darkMode'] === true, 'darkMode 被保留（旧代码强制写回 false）')
  ok(storage['vocab_streak'] === undefined, '背词连胜被清除')
  ok(storage['dictHistory'] === undefined, '词典历史被清除')
  ok(storage['translationFavIds'] === undefined, '翻译收藏被清除')
  ok(storage['ach_words100'] === undefined, '成就被清除')
  ok(storage['pack_basic'] === undefined, '背词包进度被清除')
  ok(!!storage['studyData'], 'studyData 被重置为一份空数据')
  ok((storage['studyData'].checkInDates || []).length === 0, '学习记录已清空')
  ok(app.globalData.studyData === storage['studyData'], '内存里的 studyData 同步为新的空对象')
}

// 门禁里**不许写死"今天"**。
//
// 这里原来写死 '2026-10-16'：那天跑是绿的，第二天再跑就 9 项失败 ——
// 因为首页用 getTodayActivity() 取真实今天，而夹具还停在昨天，
// 于是页面认为"今天什么都没做"。一份会自己变红的门禁比没有更糟：
// 它会让人开始怀疑真实代码。
//
// 算法必须和 utils/checkin.ts 的 today() **完全一致**：取**本地**年月日。
// 不能用 toISOString().slice(0,10) —— 那是 UTC，在东八区凌晨 0-8 点会差一天。
function localToday() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const TODAY = localToday();
// ============================================================ M2 dailyGoal

section('M2 首页任务消费 dailyGoal（并修路由）');
{
  function runIndex(goal, today) {
    const storage = { studyData: {} };
    const nav = [];
    const wx = makeWx(storage, { onNavigate: (o) => nav.push(o.url) });
    const sd = {
      checkInDates: [TODAY], dailyGoal: goal,
      vocabWords: [], masteredSentences: [], translationRecords: [], writingRecords: [],
      completedListens: [], favoriteSentenceIds: [], hardSentences: [],
      readingAnswers: {}, listeningAnswers: {}, customSentences: [],
      todayActivity: Object.assign({ date: TODAY }, today),
    };
    const app = { globalData: { studyData: sd, darkMode: false } };
    const checkin = loadDefault(path.join(root, 'miniprogram/utils/checkin.ts'), app, wx);
    const map = {
      'utils/checkin': checkin,
      'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    };
    const page = loadPage('pages/index/index.ts', map, wx, app);
    page.refresh.call(page);
    return { page, nav };
  }

  const goal = { listen: 2, sentence: 5, translation: 1, writing: 1 };

  // 只听了 1 段（< 目标 2）→ 仍然是听力任务
  const a = runIndex(goal, { listen: 1, sentence: 0, translation: 0, writing: 0, total: 1 })
  ok(a.page.data.missionKey === 'listen', '听力 1/2 时任务仍是"听力"（旧代码看 ===0，会跳到句子）')
  ok(a.page.data.missionSub.indexOf('1/2') >= 0, '副标题显示进度 1/2（旧代码写死"2 分钟搞定"）')

  // 听够了 → 轮到句子任务，而且**路由必须去例句页**
  const b = runIndex(goal, { listen: 2, sentence: 0, translation: 0, writing: 0, total: 2 })
  ok(b.page.data.missionKey === 'sentence', '听力达标后任务转为"句子"')
  b.page.doMission.call(b.page)
  ok(b.nav.length === 1 && b.nav[0] === '/pages/sentences/sentences',
    '句子任务跳**例句页**（旧代码按标题子串匹配，"读一个句子"含"句子"会被送到听力页）')

  // 句子够了 → 翻译
  const c = runIndex(goal, { listen: 2, sentence: 5, translation: 0, writing: 0, total: 7 })
  ok(c.page.data.missionKey === 'translation', '句子达标后任务转为"翻译"')
  c.page.doMission.call(c.page)
  ok(c.nav[0] === '/pages/translation/translation', '翻译任务跳翻译页')

  // 翻译够了 → 写作
  const d = runIndex(goal, { listen: 2, sentence: 5, translation: 1, writing: 0, total: 8 })
  ok(d.page.data.missionKey === 'writing', '翻译达标后任务转为"写作"')

  // 全达标
  const e = runIndex(goal, { listen: 2, sentence: 5, translation: 1, writing: 1, total: 9 })
  ok(e.page.data.missionKey === 'done', '全部达标后任务为 done')
  e.page.doMission.call(e.page)
  ok(e.nav.length === 0, 'done 状态点按钮不会乱跳页')

  // 改小目标应当立刻生效（证明目标真的被读了）
  const small = runIndex({ listen: 1, sentence: 1, translation: 1, writing: 1 }, { listen: 1, sentence: 0, translation: 0, writing: 0, total: 1 })
  ok(small.page.data.missionKey === 'sentence',
    '把听力目标从 2 改成 1 后，同样的今日进度下任务变成"句子"——说明 dailyGoal 真的被消费了')
}

function finish() {
  say('');
  say('检查项 ' + checks + '，失败 ' + fail.length);
  for (const f of fail) say('  FAIL: ' + f);
  fs.writeFileSync(path.join(root, 'tmp', 'verify_pages_medium.txt'), out.join('\n'), 'utf8');
  console.log('written tmp/verify_pages_medium.txt   checks=' + checks + ' failures=' + fail.length);
  process.exit(fail.length ? 1 : 0);
}
finish();
