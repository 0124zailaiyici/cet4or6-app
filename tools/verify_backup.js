// Verifies the three high-severity page fixes by running the pages' REAL code.
//
// The bugs this guards against:
//   H1  settings.exportData wrote `cet4_backup_*.txt` while importData only accepted
//       `.json`, so a user could export a backup and never restore it.
//   H2  importData did `{...studyData, ...JSON.parse(content)}` with no validation:
//       importing `123` reported success (and changed nothing), and importing
//       `{"dailyGoal":null}` made the settings page throw on its next open.
//   H3  sentences.doGenerate/doParse kept generated sentences in memory only, while
//       "已掌握" was persisted - leaving orphan ids that could never be cleared.
//
// The assertions are behavioural and go through the pages themselves:
//   * H1 is tested as a CLOSED LOOP - export, then feed the produced file back into
//     importData. Testing the two halves separately would not have caught it.
//   * H2 is tested by importing the exact bad payloads from the report and asserting
//     the resulting state is still readable (no null to dereference).
//   * H3 is tested across a simulated restart (fresh page load, same storage).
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

const backupUtil = loadDefault(path.join(root, 'miniprogram/utils/backup.ts'));

// ---------------------------------------------------------------- shared stubs

// An in-memory wx: storage, a tiny filesystem, toasts, captured modal/share/choose.
function makeWx(storage, opts) {
  opts = opts || {};
  const files = {};
  const toasts = [];
  return {
    env: { USER_DATA_PATH: '/userdata' },
    _files: files,
    _toasts: toasts,
    getStorageSync: (k) => (k in storage ? storage[k] : ''),
    setStorageSync: (k, v) => { storage[k] = v },
    removeStorageSync: (k) => { delete storage[k] },
    clearStorageSync: () => { for (const k of Object.keys(storage)) delete storage[k] },
    getStorageInfoSync: () => ({ currentSize: 1, keys: Object.keys(storage) }),
    showToast: (o) => toasts.push(o.title),
    showModal: (o) => { if (opts.onModal) opts.onModal(o) },
    setClipboardData: () => {},
    navigateTo: () => {},
    reLaunch: () => {},
    request: () => {},
    getFileSystemManager: () => ({
      writeFileSync: (p, c) => { files[p] = c },
      readFileSync: (p) => { if (!(p in files)) throw new Error('no such file: ' + p); return files[p] },
    }),
    shareFileMessage: (o) => { if (opts.onShare) opts.onShare(o) },
    chooseMessageFile: (o) => { if (opts.onChoose) opts.onChoose(o) },
    getWindowInfo: () => ({ windowWidth: 375, windowHeight: 800, statusBarHeight: 20 }),
  };
}

// Load a page with a stubbed module loader; hand back the captured Page object.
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

const SETTINGS_MAP = {
  'utils/theme': { getDarkMode: () => false, toggleDarkMode: () => true },
  'utils/backup': backupUtil,
};
const newSettingsApp = (sd) => ({ globalData: { studyData: sd, darkMode: false } });
const emptySd = () => ({
  checkInDates: [], masteredSentences: [], favoriteSentenceIds: [], customSentences: [],
  dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
});

// ================================================================ A. 校验器本身

say('=== A. sanitizeStudyData（导入校验的核心）===');
{
  for (const v of [123, 'xx', null, undefined, [], true]) {
    const r = backupUtil.sanitizeStudyData(v);
    ok(r.accepted.length === 0,
      '非对象输入 ' + JSON.stringify(v) + ' 不通过任何字段（导入侧会报"不是有效的备份文件"）');
  }

  // 报告里点名的三个崩溃载荷
  const r1 = backupUtil.sanitizeStudyData({ dailyGoal: null });
  ok(r1.accepted.length === 0 && r1.rejected.some((x) => x.indexOf('dailyGoal') === 0),
    '{"dailyGoal":null} 被丢弃（设置页不会再读到 null.listen）');

  const r2 = backupUtil.sanitizeStudyData({ favoriteSentenceIds: 123 });
  ok(r2.accepted.length === 0 && r2.rejected.some((x) => x.indexOf('favoriteSentenceIds') === 0),
    '{"favoriteSentenceIds":123} 被丢弃（例句页不会再对数字调 .indexOf）');

  const r3 = backupUtil.sanitizeStudyData({ checkInDates: 123 });
  ok(r3.accepted.length === 0 && r3.rejected.some((x) => x.indexOf('checkInDates') === 0),
    '{"checkInDates":123} 被丢弃（统计页不会再对数字调 .includes）');

  // 好字段要留住，坏字段丢掉 —— 不能一处坏就整份拒绝
  const r4 = backupUtil.sanitizeStudyData({ checkInDates: ['2026-01-01'], dailyGoal: null, bogus: 1 });
  ok(r4.accepted.includes('checkInDates'), '同一份备份里合法的 checkInDates 被保留');
  ok(r4.rejected.some((x) => x.indexOf('dailyGoal') === 0), '同一次里非法的 dailyGoal 被丢弃');
  // ⚠️ 这条期望**被改过**，因为原来的期望是错的：
  // 原断言是"未知字段被丢弃且不算错"，而"丢弃未知字段"正是本轮三个数据丢失事故的元凶
  // ——app.ts 会把净化结果写回存储，所以丢掉 = 永久删除。
  // 正确策略是"不认识 ≠ 坏了"：原样保留、只记进 unknown 提示，且不算成 rejected
  // （rejected 非空会触发启动写回，那是破坏性的一步）。
  ok(r4.data.bogus === 1, '未知字段被**原样保留**（不能丢：写回存储就是删数据）');
  ok(r4.unknown.some((x) => x.indexOf('bogus') === 0), '未知字段被记进 unknown 供提示');
  ok(!r4.rejected.some((x) => x.indexOf('bogus') === 0), '未知字段不算成 rejected（不触发启动写回）');

  // 数组里坏元素只丢元素，不丢整段
  const r5 = backupUtil.sanitizeStudyData({ checkInDates: ['2026-01-01', 7, null, '2026-01-02'] });
  ok(r5.data.checkInDates.length === 2, '数组里的坏元素只丢元素（2 个合法日期留下，2 个坏元素丢弃）');
  ok(r5.accepted[0].indexOf('丢弃 2 项') > 0, '丢弃项数被回报给用户');

  // 合法备份全通过
  const good = {
    completedListens: [1, 2], masteredSentences: [3], favoriteSentenceIds: [4],
    checkInDates: ['2026-01-01'],
    dailyGoal: { listen: 2, sentence: 3, translation: 1, writing: 1 },
    todayActivity: { date: '2026-01-01', listen: 1, sentence: 0, translation: 0, writing: 0, total: 1 },
    hardSentences: [{ passageId: 1, sentenceIndex: 0, text: 'x', passageTitle: 'y' }],
    vocabWords: [{ word: 'a', phonetic: 'b', definition: 'c', source: 'd', status: 'e', correctStreak: 1 }],
    customSentences: [{ id: 9001, english: 'A.', chinese: '甲。', keywords: ['a'], topic: '自定义' }],
    readingAnswers: { 5: { blankAnswers: { 26: 'word' }, usedFlags: [] } },
    listeningAnswers: { 7: { 1: 0 } },
    translationRecords: [], writingRecords: [],
  };
  const r6 = backupUtil.sanitizeStudyData(good);
  ok(r6.rejected.length === 0, '一份合法备份 0 个字段被丢弃（实际 ' + r6.rejected.length + '）');
  ok(r6.data.customSentences && r6.data.customSentences.length === 1, '自定义句子随备份一起恢复');
}

// ================================================================ B. H1 闭环

say('');
say('=== B. H1 导出→导入 闭环（用 settings.ts 真实代码）===');
{
  const storage = {};
  let shared = null;
  const wx = makeWx(storage, { onShare: (o) => { shared = o } });
  const app = newSettingsApp({
    checkInDates: ['2026-01-01'],
    dailyGoal: { listen: 3, sentence: 4, translation: 1, writing: 2 },
  });
  const page = loadPage('pages/settings/settings.ts', SETTINGS_MAP, wx, app);
  page.onLoad.call(page, {});
  page.exportData.call(page);

  ok(!!shared, 'exportData 调用了 shareFileMessage');
  const name = shared ? shared.fileName : '';
  ok(/\.json$/.test(name), '导出文件名是 .json（实际 "' + name + '"）');
  const d = new Date();
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  const localToday = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  ok(name.indexOf(localToday) >= 0, '导出文件名用本地日期 ' + localToday + '（不是 UTC）');

  // 闭环：把刚导出的文件原样喂回导入
  let chooser = null;
  const wx2 = makeWx(storage, { onChoose: (o) => { chooser = o } });
  wx2._files[shared.filePath] = wx._files[shared.filePath];
  const app2 = newSettingsApp(emptySd());
  const page2 = loadPage('pages/settings/settings.ts', SETTINGS_MAP, wx2, app2);
  page2.onLoad.call(page2);
  page2.importData.call(page2);
  ok(!!chooser, 'importData 调用了 chooseMessageFile');
  chooser.success({ tempFiles: [{ name: name, path: shared.filePath }] });
  ok(app2.globalData.studyData.checkInDates.length === 1,
    '把自己导出的备份导入回来：checkInDates 恢复成功（闭环通了）');
  ok(app2.globalData.studyData.dailyGoal.listen === 3, '导入后 dailyGoal 也恢复了');
  ok(wx2._toasts.every((t) => String(t).indexOf('请选择') < 0),
    '导入过程没有出现"请选择 .json 文件"');

  // 历史 .txt 备份仍然要能导入
  let chooser3 = null;
  const wx3 = makeWx(storage, { onChoose: (o) => { chooser3 = o } });
  wx3._files['/userdata/old.txt'] = JSON.stringify({ checkInDates: ['2020-02-02'] });
  const app3 = newSettingsApp(emptySd());
  const page3 = loadPage('pages/settings/settings.ts', SETTINGS_MAP, wx3, app3);
  page3.importData.call(page3);
  chooser3.success({ tempFiles: [{ name: 'cet4_backup_2020-02-02.txt', path: '/userdata/old.txt' }] });
  ok(app3.globalData.studyData.checkInDates.length === 1,
    '老版本导出的 .txt 备份仍可导入（向后兼容）');
}

// ================================================================ C. H2 导入坏数据

say('');
say('=== C. H2 导入坏载荷后状态仍可读（不再假成功 / 不再崩）===');
{
  const CASES = [
    { name: '123', body: '123' },
    { name: 'null', body: 'null' },
    { name: '"xx"', body: '"xx"' },
    { name: '{"dailyGoal":null}', body: '{"dailyGoal":null}' },
    { name: '{"favoriteSentenceIds":123}', body: '{"favoriteSentenceIds":123}' },
    { name: '{"checkInDates":123}', body: '{"checkInDates":123}' },
  ];
  for (const c of CASES) {
    try {
      const storage = {};
      let chooser = null;
      const wx = makeWx(storage, { onChoose: (o) => { chooser = o } });
      wx._files['/userdata/b.json'] = c.body;
      const app = newSettingsApp(emptySd());
      const page = loadPage('pages/settings/settings.ts', SETTINGS_MAP, wx, app);
      page.importData.call(page);
      chooser.success({ tempFiles: [{ name: 'b.json', path: '/userdata/b.json' }] });

      const sd = app.globalData.studyData;
      // 关键：dailyGoal 必须仍然可解引用 —— 设置页 onLoad 就是读 dailyGoal.listen
      const readable = sd.dailyGoal !== null && typeof sd.dailyGoal === 'object' &&
        typeof sd.dailyGoal.listen === 'number';
      ok(readable, '导入 ' + c.name + ' 后 dailyGoal 仍可解引用（不会 TypeError）');
      const informed = wx._toasts.some((t) => {
        t = String(t);
        return t.indexOf('已恢复') >= 0 || t.indexOf('不是有效') >= 0;
      });
      ok(informed, '导入 ' + c.name + ' 给出了明确提示（不是无条件"数据已恢复！"）');
    } catch (e) {
      // 导入路径抛异常本身就是 bug（用户会看到白屏/卡死），记成失败而不是让脚本崩掉
      ok(false, '导入 ' + c.name + ' 抛异常: ' + (e && e.message ? e.message : e));
      ok(false, '导入 ' + c.name + ' 给出了明确提示（不是无条件"数据已恢复！"）');
    }
  }

  // 合法备份要走通并提示恢复了多少项
  {
    const storage = {};
    let chooser = null;
    const wx = makeWx(storage, { onChoose: (o) => { chooser = o } });
    wx._files['/userdata/ok.json'] =
      JSON.stringify({ checkInDates: ['2026-03-03'], dailyGoal: { listen: 9, sentence: 1, translation: 1, writing: 1 } });
    const app = newSettingsApp(emptySd());
    const page = loadPage('pages/settings/settings.ts', SETTINGS_MAP, wx, app);
    page.importData.call(page);
    chooser.success({ tempFiles: [{ name: 'ok.json', path: '/userdata/ok.json' }] });
    ok(app.globalData.studyData.dailyGoal.listen === 9, '合法备份导入生效');
    ok(page.data.listen === 9, '导入后本页显示的目标数字同步刷新（原先不刷新）');
    ok(wx._toasts.some((t) => String(t).indexOf('已恢复') >= 0), '提示里报告了恢复项数');
  }
}

// ================================================================ D. H3 自定义句子

say('');
say('=== D. H3 自定义句子持久化 + 孤儿 id 清理（用 sentences.ts 真实代码）===');

const staticSentences = loadDefault(path.join(root, 'miniprogram/data/sentences.ts'));

function sentencesEnv(storage, genResult) {
  const wx = makeWx(storage, {});
  const app = {
    globalData: {
      darkMode: false,
      studyData: {
        masteredSentences: [], favoriteSentenceIds: [], customSentences: [],
        dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
        checkInDates: [],
      },
    },
  };
  const map = {
    'data/sentences': staticSentences,
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/checkin': { doCheckIn: () => {} },
    'utils/backup': backupUtil,
    'utils/api': {
      generateSentence: async () => genResult,
      parseSentences: async () => genResult,
    },
  };
  return { wx, app, map };
}

(async () => {
  try {
    const storage = {};
    const GEN = [{ english: 'Generated one.', chinese: '生成的句子一。', keywords: ['gen'], topic: '自定义' }];
    const env = sentencesEnv(storage, GEN);

    // 1) 初次进入
    let page = loadPage('pages/sentences/sentences.ts', env.map, env.wx, env.app);
    page.onLoad.call(page, {});
    ok(page.data.allSentences.length === staticSentences.length,
      '初次进入：句子数 = 静态数据 ' + staticSentences.length);
    ok(page.data.topicCounts['已掌握'] === 0, '初次进入：已掌握 计数为 0');

    // 2) 生成句子 —— 必须落盘
    page.data.genInput = 'test';
    page.data.genType = 'word';
    page.data.genCount = 1;
    await page.doGenerate.call(page);
    const afterGen = page.data.allSentences.length;
    ok(afterGen === staticSentences.length + 1, 'doGenerate 后内存里多了 1 句');
    ok((env.app.globalData.studyData.customSentences || []).length === 1,
      'doGenerate 把新句子写进了 studyData.customSentences（原先只进内存）');
    ok(!!storage['studyData'] && (storage['studyData'].customSentences || []).length === 1,
      '而且真的写进了 storage');

    // 3) 模拟重启：新 page、同一 storage
    const env2 = sentencesEnv(storage, GEN);
    env2.app.globalData.studyData = storage['studyData'];
    page = loadPage('pages/sentences/sentences.ts', env2.map, env2.wx, env2.app);
    page.onLoad.call(page, {});
    const survived = page.data.allSentences.some((s) => s.english === 'Generated one.');
    ok(survived, '重启后生成的句子还在（这是 H3 的核心：原先重启即丢）');

    // 4) 孤儿 id 清理
    const realId = page.data.allSentences[0].id;
    const ghostId = 99999999;
    storage['studyData'].masteredSentences = [realId, ghostId];
    storage['studyData'].favoriteSentenceIds = [ghostId];
    const env3 = sentencesEnv(storage, GEN);
    env3.app.globalData.studyData = storage['studyData'];
    page = loadPage('pages/sentences/sentences.ts', env3.map, env3.wx, env3.app);
    page.onLoad.call(page, {});
    ok(page.data.masteredIds.indexOf(ghostId) < 0, '孤儿"已掌握" id 被清掉');
    ok(page.data.favoriteIds.indexOf(ghostId) < 0, '孤儿"已收藏" id 被清掉');
    ok(page.data.masteredIds.indexOf(realId) >= 0, '真实存在的 id 被保留');
    ok((storage['studyData'].masteredSentences || []).indexOf(ghostId) < 0,
      '清理结果写回了 storage（不是每次启动重算一遍）');
    ok(page.data.topicCounts['已掌握'] === 1,
      '"已掌握"胶囊计数正确（原先 onLoad 写死 0）');
    ok(page.data.topicCounts['未掌握'] === page.data.allSentences.length - 1,
      '"未掌握"计数扣掉了已掌握');

    // 5) id 不与静态数据冲突
    const staticIds = new Set(staticSentences.map((s) => s.id));
    const customIds = page.data.allSentences.filter((s) => !staticIds.has(s.id)).map((s) => s.id);
    ok(customIds.length === 0 || Math.min(...customIds) > Math.max(...staticSentences.map((s) => s.id)),
      '自定义句子的 id 与静态数据不重叠');
  } catch (e) {
    // 生成/持久化路径抛异常本身就是 bug，记成失败而不是让脚本崩掉
    ok(false, 'H3 流程抛异常: ' + (e && e.message ? e.message : e));
  }
  finish();
})();

function finish() {
  say('');
  say('检查项 ' + checks + '，失败 ' + fail.length);
  for (const f of fail) say('  FAIL: ' + f);
  fs.writeFileSync(path.join(root, 'tmp', 'verify_backup.txt'), out.join('\n'), 'utf8');
  console.log('written tmp/verify_backup.txt   checks=' + checks + ' failures=' + fail.length);
  process.exit(fail.length ? 1 : 0);
}
