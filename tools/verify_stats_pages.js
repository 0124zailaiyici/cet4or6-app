// Verifies the statistics / profile page numbers against real page code.
//
// The bugs this guards against:
//   M8  the weekly chart used the loop index `i` (which means "how many days ago") as the
//       index into the weekday-name array. The x axis came out reversed and misaligned,
//       and today's bar was always labelled "周一".
//   M9  "累计学习天数" and "最长连续" both rendered the CURRENT streak, so a user who had
//       studied 100 days but not checked in today saw 0 and 0. The first label's expression
//       was also a no-op nested ternary.
//   M10 the same achievement ("完成 100 题") used two different metrics: statistics counted
//       stored answers, profile counted `countXxx().total`. The same user state could show
//       it unlocked on one page and locked on the other. statistics was additionally
//       self-contradictory: its top card used `total` while its achievement used `answered`.
//
// The assertions run BOTH pages on the SAME studyData, which is the only way to catch a
// cross-page disagreement. Where it matters the test also computes what the OLD code would
// have produced, and asserts that the old and new answers actually differ - otherwise the
// fixture would not be exercising the bug at all.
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

function transpile(p) {
  return ts.transpileModule(fs.readFileSync(p, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadDefault(p) {
  const mod = { exports: {} };
  new Function('module', 'exports', transpile(p))(mod, mod.exports);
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

const readingsIndex = loadDefault(path.join(root, 'miniprogram/data/readings_index.ts'));
const listeningData = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));
const statsUtil = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
const checkinUtil = loadDefault(path.join(root, 'miniprogram/utils/checkin.ts'));

const MAP = {
  'data/readings_index': readingsIndex,
  'data/listening': listeningData,
  'utils/checkin': checkinUtil,
  'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
  'utils/stats': statsUtil,
};
const WX = { showToast: () => {}, showModal: () => {}, setStorageSync: () => {}, getStorageSync: () => '' };

function runStats(sd) {
  const app = { globalData: { studyData: sd, darkMode: false } };
  const p = loadPage('pages/statistics/statistics.ts', MAP, WX, app);
  p.refresh.call(p);
  return p.data;
}
function runProfile(sd) {
  const app = { globalData: { studyData: sd, darkMode: false } };
  const p = loadPage('pages/profile/profile.ts', MAP, WX, app);
  p.loadData.call(p);
  return p.data;
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d) };

// 由 getDay() 直接索引（顺序与页面里的数组不同，是独立的第二种写法，不是照抄）
const NAMES_BY_GETDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function baseSd() {
  return {
    completedListens: [], masteredSentences: [], translationRecords: [], writingRecords: [],
    checkInDates: [], favoriteSentenceIds: [], hardSentences: [],
    readingAnswers: {}, listeningAnswers: {}, customSentences: [],
    todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
    vocabWords: [], dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
  };
}

// ============================================================ M8 星期标签

say('=== M8 周趋势图的星期标签 ===');
{
  const sd = baseSd()
  sd.checkInDates = [daysAgo(0)]
  const d = runStats(sd)
  ok(d.weekBars.length === 7, '周趋势有 7 根柱子');
  ok(d.weekBars[6].label === NAMES_BY_GETDAY[new Date().getDay()],
    '最后一根（今天）标的是**今天真实的星期**：' + d.weekBars[6].label +
    '（今天是' + NAMES_BY_GETDAY[new Date().getDay()] + '）');
  ok(d.weekBars[6].today === true, '最后一根标记为 today');

  // 每根柱子都要对上那一天的星期
  let aligned = true
  for (let i = 0; i < 7; i++) {
    const dd = new Date(); dd.setDate(dd.getDate() - (6 - i))
    if (d.weekBars[i].label !== NAMES_BY_GETDAY[dd.getDay()]) aligned = false
  }
  ok(aligned, '7 根柱子的标签逐一对上那一天的星期');

  // 旧写法：label 用循环下标 i（i 是"几天前"），与今天无关地固定输出倒序的 周日至周一
  const OLD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const oldLabels = []
  for (let i = 6; i >= 0; i--) oldLabels.push(OLD[i])
  const newLabels = d.weekBars.map(b => b.label)
  ok(newLabels.join(',') !== oldLabels.join(',') || new Date().getDay() === 6,
    '与旧写法的输出不同（旧写法固定输出 ' + oldLabels.join(',') + '，今天实际是 ' + newLabels.join(',') + '）');
}

// ============================================================ M9 天数

say('');
say('=== M9 累计学习天数 / 最长连续 ===');
{
  // 连续 3 天，但**不包含今天** → 当前连续 streak=0，累计 3 天，最长连续 3 天
  const sd = baseSd()
  sd.checkInDates = [daysAgo(10), daysAgo(9), daysAgo(8)]
  const d = runStats(sd)
  ok(d.streak === 0, '今天没打卡 → 当前连续 streak=0（这是 calcStreak 的正确语义）');
  ok(d.totalDays === 3, '累计学习天数 = 3（打卡日期条数）');
  ok(d.maxStreak === 3, '最长连续 = 3');
  ok(d.totalDays !== d.streak, '累计学习天数与当前连续**不是同一个数**（旧代码两个标签都显示 streak）');

  // 更长的历史：10 天里有 4 连 + 2 连
  const sd2 = baseSd()
  sd2.checkInDates = [daysAgo(20), daysAgo(19), daysAgo(18), daysAgo(17), daysAgo(5), daysAgo(4)]
  const d2 = runStats(sd2)
  ok(d2.maxStreak === 4, '多段历史取最长：4（实测 ' + d2.maxStreak + '）');
  ok(d2.totalDays === 6, '累计 6 天');
  ok(d2.streak === 0, '当前连续 0');

  // 含今天时 streak 与 maxStreak 都是当前这一段
  const sd3 = baseSd()
  sd3.checkInDates = [daysAgo(2), daysAgo(1), daysAgo(0)]
  const d3 = runStats(sd3)
  ok(d3.streak === 3 && d3.maxStreak === 3, '连续到今天：streak=3 且 maxStreak=3');

  // profile 页的"已学习 X 天"也要用累计
  const p = runProfile(sd)
  ok(p.totalDays === 3, 'profile 页 totalDays = 3（旧代码用 streak，会显示 0）');
  ok(p.streak === 0, 'profile 页仍保留 streak 供成就判定');
}

// ============================================================ M10 成就口径

say('');
say('=== M10 两页同一个成就必须同判 ===');
{
  // 碰若干套听力（累计可作答题数 >= 100）但每套只答 1 道 → answered = 套数，total >= 100。
  // 不能写死"4 套"：各套题数不都是 25（2015062 只有 22 题），4 套加起来只有 96 题，
  // 夹具就不满足"answered < 100 <= total"这个关键条件了。
  const sets = []
  let cum = 0
  for (const l of listeningData) {
    if (!statsUtil.isAnswerableListening(l)) continue
    sets.push(l)
    cum += statsUtil.listeningQuestionNos(l).length
    if (cum >= 100) break
  }
  ok(cum >= 100, '夹具：挑到 ' + sets.length + ' 套、累计可作答 ' + cum + ' 题（>= 100）')
  const sd = baseSd()
  for (const l of sets) {
    const nos = statsUtil.listeningQuestionNos(l)
    sd.listeningAnswers[l.id] = { [nos[0]]: 0 } // 每套只答第 1 题（选 A）
  }
  const lc = statsUtil.countListening(listeningData, sd.listeningAnswers)
  ok(lc.answered === sets.length, '夹具：真正作答 ' + sets.length + ' 题（实测 ' + lc.answered + '）');
  ok(lc.total >= 100, '夹具：碰过的套题题目总数 >= 100（实测 ' + lc.total + '）');
  ok(lc.total !== lc.answered, '夹具确实能区分两种口径（否则测不到这个 bug）');

  const d = runStats(sd)
  const p = runProfile(sd)

  // 顶卡必须用"真正作答"
  ok(d.totalItems === lc.answered,
    'statistics 顶卡"累计题数" = 真正作答 ' + lc.answered + '（旧代码用 total，会显示 ' + lc.total + '）');
  ok(p.totalItems === lc.answered, 'profile 顶卡"总题数" = 真正作答 ' + lc.answered);

  // 答错数不能把没答的题算进去
  ok(d.totalWrong === lc.answered - lc.correct,
    '"答错题数" = 作答数-答对数 = ' + (lc.answered - lc.correct) + '（旧代码会显示 ' + (lc.total - lc.correct) + '）');

  // 同一个成就两页同判
  const dAch = d.achievements.find(a => a.name.indexOf('100 题') >= 0)
  const pAch = p.achievements.find(a => a.name.indexOf('100 题') >= 0)
  ok(!!dAch && !!pAch, '两页都有"完成 100 题"成就');
  ok(dAch.unlocked === pAch.unlocked,
    '两页"完成 100 题"解锁状态一致（都是 ' + dAch.unlocked + '）');
  ok(dAch.unlocked === false, '夹具只有 4 题 → 未解锁');

  // 旧行为：profile 用 total(>=100) → 解锁；statistics 用 answered(4) → 未解锁。两者确实会不一致。
  ok(lc.total >= 100 && lc.answered < 100,
    '旧代码在这个夹具下确实会不一致（profile 看 total=' + lc.total + ' 判解锁，statistics 看 answered=' + lc.answered + ' 判未解锁）');

  // 答满上面同一批套题时两页都要解锁
  const sets2 = sets
  const sd2 = baseSd()
  for (const l of sets2) {
    const am = statsUtil.listeningAnswerMap(l)
    const ans = {}
    for (const qi of statsUtil.listeningQuestionNos(l)) ans[qi] = statsUtil.LETTER_IDX[am[qi]]
    sd2.listeningAnswers[l.id] = ans
  }
  const d2 = runStats(sd2), p2 = runProfile(sd2)
  const dAch2 = d2.achievements.find(a => a.name.indexOf('100 题') >= 0)
  const pAch2 = p2.achievements.find(a => a.name.indexOf('100 题') >= 0)
  ok(d2.totalItems >= 100, '答满 4 套听力后 statistics 顶卡 >= 100（实测 ' + d2.totalItems + '）');
  ok(dAch2.unlocked === true && pAch2.unlocked === true, '答满 100 题后两页都解锁');
  ok(d2.accuracy === 100 && p2.accuracy === 100, '全对时两页正确率都是 100%');
}

// ============================================================ 未作答时不该算错

say('');
say('=== 未作答的题不能算进"答错" ===');
{
  // 阅读 A 节答 1 空，其余不答
  // 注意：主包的 `readings_index` 只有 id/标题/题型/答案，**没有 `passage`**，
  // 而 `isAnswerableReading` 对 A 节要检查 passage 里的空号范围（26–35），
  // 所以拿索引去挑夹具会一篇都挑不到。挑夹具要用分包全量数据；
  // 页面的 `countReading` 仍然喂索引（它只需要 id/sectionType/correctAnswers，两边一致）。
  const fullReadings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'))
  const rec = fullReadings.find(r => r.sectionType === 'A' && statsUtil.isAnswerableReading(r))
  ok(!!rec, '取到一篇可作答的选词填空做夹具')
  const sd = baseSd()
  const blankNo = Object.keys(rec.correctAnswers)[0]
  sd.readingAnswers[rec.id] = { blankAnswers: { [blankNo]: rec.correctAnswers[blankNo] }, usedFlags: [] }
  const rc = statsUtil.countReading(readingsIndex, sd.readingAnswers)
  ok(rc.answered === 1, '阅读：真正作答 1 空（实测 ' + rc.answered + '）');
  ok(rc.total === 10, '阅读：该篇共 10 空（实测 ' + rc.total + '）');
  ok(rc.correct === 1, '阅读：答对 1');

  const d = runStats(sd)
  ok(d.totalWrong === 0, '只答 1 空且答对 → 答错 0（旧代码会显示 9）');
  ok(d.accuracy === 100, '正确率 100%（旧代码会显示 10%）');
}

say('');
say('检查项 ' + checks + '，失败 ' + fail.length);
for (const f of fail) say('  FAIL: ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_stats_pages.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_stats_pages.txt   checks=' + checks + ' failures=' + fail.length);
process.exit(fail.length ? 1 : 0);
