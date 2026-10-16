// 变异测试：把已知的 bug 各自"改回去"，确认对应的门禁脚本真的会失败。
//
// 为什么需要这个：一次就通过的门禁可能是**恒真**的。
// 本项目就出过一次 —— `check_transcript_quality.js` v1 自指，恒报 0.00%（LESSONS.md #64）。
// 所以新增门禁后要回答一个问题："它抓得住那个 bug 吗？"
// 方法是把 bug 改回去看它红不红。
//
// 用法：
//   node tools/mutation_check.js save       # 把参与变异的源文件备份到 tmp/mut_orig/
//   node tools/mutation_check.js h1         # 施加变异 h1（会先还原成原始版本）
//   node tools/mutation_check.js restore    # 还原
//
// 典型流程（PowerShell）：
//   node tools/mutation_check.js save
//   node tools/verify_backup.js                      # 基线：应全绿
//   node tools/mutation_check.js h1; node tools/verify_backup.js   # 应失败
//   node tools/mutation_check.js restore; node tools/verify_backup.js  # 应恢复全绿
//
// 注意：备份名以 .bak 结尾。tmp/ 下的 .ts 会被 tsc 当源码编译（见 LESSONS.md #71），
// 用 .ts 做备份会报一串引用路径假错。
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');

const BAK = path.join(root, 'tmp', 'mut_orig');
fs.mkdirSync(BAK, { recursive: true });
const key = (f) => path.join(BAK, f.replace(/[\/]/g, '_') + '.bak');

const which = process.argv[2];

// 变异定义：不是"随便改坏"，而是**精确改回报告里描述的那个 bug 形态**，
// 这样"门禁失败"才等于"门禁抓得住这个 bug"。
const MUTATIONS = {
  // H1 导出的备份自己导不回来：导出 .txt + 导入只认 .json。两边一起改回去，闭环才真的断。
  h1: [
    ['miniprogram/pages/settings/settings.ts', 'cet4_backup_${today}.json', 'cet4_backup_${today}.txt'],
    ['miniprogram/pages/settings/settings.ts',
      "if (!lower.endsWith('.json') && !lower.endsWith('.txt')) {",
      "if (!lower.endsWith('.json')) {"],
  ],
  // H2 导入不校验结构：让校验器直接放行（等于原来的 `{...studyData, ...data}`）
  h2: [
    ['miniprogram/utils/backup.ts', '  if (!isObj(raw)) {',
      '  if (true) { return { data: raw as Partial<IStudyData>, accepted: ["(no validation)"], rejected: [] } }\n  if (!isObj(raw)) {'],
  ],
  // H3 生成的句子不落盘：去掉落盘调用（等于原来的"只进内存"）
  h3: [
    ['miniprogram/pages/sentences/sentences.ts', 'persistCustomSentences(newSentences)', 'void 0'],
  ],
  // M8 周趋势图星期标签：改回"用循环下标 i 当星期名下标"
  m8: [
    ['miniprogram/pages/statistics/statistics.ts', 'label: weekLabels[(d.getDay() + 6) % 7]', 'label: weekLabels[i]'],
  ],
  // M9 累计天数/最长连续：改回"两个标签都用当前 streak"
  m9: [
    ['miniprogram/pages/statistics/statistics.ts', 'const totalDays = sd.checkInDates.length', 'const totalDays = streak'],
    ['miniprogram/pages/statistics/statistics.ts', 'const maxStreak = calcMaxStreak(sd.checkInDates)', 'const maxStreak = streak'],
    ['miniprogram/pages/profile/profile.ts', 'const totalDays = sd.checkInDates.length', 'const totalDays = streak'],
  ],
  // M10 成就口径：把 profile 改回用 `total`（碰过的套题的题目总数）而不是真正作答数
  m10: [
    ['miniprogram/pages/profile/profile.ts',
      'return { correct: r.correct + l.correct, answered: r.answered + l.answered }',
      'return { correct: r.correct + l.correct, answered: r.total + l.total }'],
  ],
  // M1 清缓存范围：把"保留清单"清空（等价于原来的无差别 clearStorageSync）
  m1: [
    ['miniprogram/pages/settings/settings.ts',
      "const KEEP = ['api_base', 'api_token', 'hasGuided', 'darkMode']",
      'const KEEP: string[] = []'],
  ],
  // M2 首页任务不读 dailyGoal：改回"今天有没有做过"的写死判断
  m2: [
    ['miniprogram/pages/index/index.ts', '} else if (todayListen < goal.listen) {', '} else if (todayListen === 0) {'],
    ['miniprogram/pages/index/index.ts', '} else if (todaySentence < goal.sentence) {', '} else if (todaySentence === 0) {'],
  ],
  // M2 路由按标题子串：把"句子"任务改回跳听力页（旧代码就是这个效果）
  m2r: [
    ['miniprogram/pages/index/index.ts',
      "case 'sentence': wx.navigateTo({ url: '/pages/sentences/sentences' }); break",
      "case 'sentence': wx.navigateTo({ url: '/pages/listening/listening' }); break"],
  ],
  // M3 词典按钮卡死：恢复"只置 true 不复位"的开关
  m3: [
    ['miniprogram/pages/dictionary/dictionary.ts',
      "this.setData({ query: e.detail.value, error: '', result: null, addedWord: '' })",
      "this.setData({ query: e.detail.value, error: '', result: null })"],
    ['miniprogram/pages/dictionary/dictionary.ts',
      'if (this.data.addedWord === r.word) return',
      'if (this.data.addedWord) return'],
  ],
  // M5 进入沉浸不重算高亮
  m5: [
    ['miniprogram/pages/sentences/sentences.ts',
      'if (mode === \'immersion\') this.syncImmStatus()',
      'void 0'],
  ],
  // M6 沉浸索引不钳制
  m6: [
    ['miniprogram/pages/sentences/sentences.ts',
      'let immIdx = this.data.immersionIndex\n    if (immIdx > maxIdx) immIdx = maxIdx\n    if (immIdx < 0) immIdx = 0',
      'let immIdx = this.data.immersionIndex'],
  ],
  // M7 挑战模式"不认识"反而加掌握度
  m7: [
    ['miniprogram/pages/vocab/vocab.ts',
      "    if (sw) {\n      sw.correctStreak = 0\n      sw.status = 'review'\n      sw.lastReviewDate = today\n    }",
      "    if (sw) {\n      sw.correctStreak = sw.correctStreak + 1\n      sw.status = sw.correctStreak >= 3 ? 'master' : 'learning'\n      sw.stars = Math.min(3, sw.stars + 1)\n      sw.lastReviewDate = today\n    }"],
  ],
  // S1 schema 落后于代码：删掉 writingAnswers 的校验器（= 原事故）
  s1: [
    ['miniprogram/utils/backup.ts', '  writingAnswers: (v) => numKeyedRecord<string>(v, isStr),\n', ''],
  ],
  // S2 听力记录的记账键：改回"所有键都必须是数字"（= 整条作答被丢）
  s2: [
    ['miniprogram/utils/backup.ts',
      '  listeningAnswers: (v) => numKeyedRecord(v, isListeningAnswer),',
      '  listeningAnswers: (v) => numKeyedRecord(v, (x) => isObj(x) && Object.keys(x).every((k) => isFinite(Number(k)) && isNum((x as Record<string, unknown>)[k]))),'],
  ],
  // S3 阅读记录：改回要求 blankAnswers/usedFlags 必须存在（= 裸记录被丢）
  s3: [
    ['miniprogram/utils/backup.ts',
      '  if (rec.blankAnswers !== undefined) {',
      '  if (rec.blankAnswers === undefined) return false\n  if (rec.usedFlags === undefined) return false\n  if (rec.blankAnswers !== undefined) {'],
  ],
  // S4 未知字段策略：改回"丢弃未知字段"（= app.ts 写回时永久删除）
  s4: [
    ['miniprogram/utils/backup.ts',
      '    data[field] = (raw as Record<string, unknown>)[field]\n    unknown.push(field)',
      "    rejected.push(field + '(未知字段)')\n    void 0"],
  ],
  // N1 子页面不再带套题号（= H5：交卷后按钮失去目标）
  n1: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      "    return id ? '?setId=' + id : ''",
      "    return ''"],
  ],
  // N2 子页面忽略 query 参数、回退到全局（= H5/H6：串台 / 静默打开第一套）
  n2: [
    ['miniprogram/pages/exam/exam-listening/exam-listening.ts',
      "    const setId = String((options && options.setId) || app.globalData.examSet || '')",
      "    const setId = String(app.globalData.examSet || '')"],
  ],
  // N3 没有参考译文也当成"能评分"（= H4：假 0 分）
  n3: [
    ['miniprogram/utils/scorer.ts',
      '      total: 0,\n      scorable: false,',
      '      total: 0,\n      scorable: true,'],
  ],
  // N4 写作满分无条件写死 100（= M12：总分分母凭空多 100）
  n4: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      '    let writingScore = 0, writingTotal = 0',
      '    let writingScore = 0, writingTotal = 100'],
  ],
  // P1 练习页又按页索引存（= H7 原样：模拟考和统计页按题号读 → 整体错位）
  p1: [
    ['miniprogram/pages/listening/listening.ts',
      '      app.globalData.studyData.listeningAnswers[pid] = byPageToByQNum(this.data.pages, sa)',
      '      app.globalData.studyData.listeningAnswers[pid] = sa'],
  ],
  // E1 重开页面时不恢复考试状态（= 被回收后考试"丢了"，倒计时重置）
  e1: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      '    const st = loadExamState()',
      '    const st = null as any'],
  ],
  // E2 开始考试时不落盘考试状态（= 下次打开无从恢复）
  e2: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      '        saveExamState(setId, app.globalData.examDeadline)',
      '        void 0'],
  ],  // D1 写作/翻译页「返回」前不落盘（= 写完点返回就白写）
  d1: [
    ['miniprogram/pages/exam/exam-writing/exam-writing.ts',
      '    this.flushDraft()\n    wx.navigateBack()',
      '    wx.navigateBack()'],
    ['miniprogram/pages/exam/exam-translation/exam-translation.ts',
      '    this.flushDraft()\n    wx.navigateBack()',
      '    wx.navigateBack()'],
  ],  // R1 AI 的 dimensions 不归一化直接采信（= 坏形状会存进 storage，下次启动被丢）
  r1: [
    ['miniprogram/pages/translation/translation.ts',
      '        const aiDim = pickDims(ai.dimensions, TRANSLATION_DIMS)',
      '        const aiDim: any = ai.dimensions'],
  ],  // Q2 "已考"判据退回只认 submitted（= 两处判据不一致，按钮会消失）
  q2: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      '        (rec.submitted !== undefined || rec.score !== undefined || rec.totalScore !== undefined)',
      '        (rec.submitted === true)'],
  ],
  // Q1 清除记录时连带删掉练习模式的阅读作答（= 原来那行静默删数据）
  q1: [
    ['miniprogram/packageReading/pages/exam/exam.ts',
      '        if (set.listeningId) delete la[set.listeningId]\n        // 只清本套的写作/翻译作答',
      '        for (const rid of set.readingIds) delete (sd.readingAnswers || {})[rid]\n        if (set.listeningId) delete la[set.listeningId]\n        // 只清本套的写作/翻译作答'],
  ],
  // P2 不迁移旧键空间（= 旧记录继续污染统计与模拟考）
  p2: [
    ['miniprogram/app.ts',
      '    legacy[pid] = rec as Record<number, number>\n    delete src[pid]\n    moved++',
      '    void pid'],
  ],
};

const edits = MUTATIONS[which];

// 参与变异的文件**从变异表推导**，不写死清单。
//
// 原来这里是一份手写的 FILES 数组，于是新增变异目标（exam.ts / scorer.ts / …）时
// 忘了同步它 → save 没备份这些文件 → 变异施加后 restore 恢复不了 →
// **源码里残留着改坏的代码**，而且当场表现为"恢复后门禁仍然红"，
// 极容易被误读成"修复没生效"。清单必须由机器推导，或者干脆拒绝执行。
const FILES = [...new Set(Object.values(MUTATIONS).flat().map((m) => m[0]))];

if (which === 'save') {
  for (const f of FILES) fs.copyFileSync(path.join(root, f), key(f));
  console.log('saved originals -> tmp/mut_orig/  (' + FILES.length + ' 个文件)');
  process.exit(0);
}
if (which === 'restore') {
  for (const f of FILES) {
    if (!fs.existsSync(key(f))) { console.error('没有备份，无法恢复: ' + f); process.exit(4); }
    fs.copyFileSync(key(f), path.join(root, f));
  }
  console.log('restored originals  (' + FILES.length + ' 个文件)');
  process.exit(0);
}

// 每次都从原始版本出发，避免叠加。
// **目标文件没有备份就非零退出**：宁可拒绝跑，也不能留下改坏的源码。
for (const f of FILES) {
  if (!fs.existsSync(key(f))) {
    console.error('先跑 `node tools/mutation_check.js save` 备份原始版本（缺 ' + f + '）');
    process.exit(4);
  }
  fs.copyFileSync(key(f), path.join(root, f));
}

if (!edits) {
  console.error('未知变异: ' + which + '（可选: ' + Object.keys(MUTATIONS).join(', ') + '）');
  process.exit(2);
}
for (const [file, from, to] of edits) {
  const p = path.join(root, file);
  const raw = fs.readFileSync(p, 'utf8');
  // 工作区是 CRLF（core.autocrlf=true），而变异目标写在脚本里用的是 \n。
  // 先把**统一 CRLF** 的文件在内存里归一成 LF 再匹配，写回时还原 CRLF。
  // 混合行尾的文件不做转换（避免顺手把行尾"修"掉，那会让变异本身改变太多东西）。
  const crlfCount = (raw.match(/\r\n/g) || []).length;
  const lfCount = (raw.match(/\n/g) || []).length;
  const uniformCrlf = crlfCount > 0 && crlfCount === lfCount;
  const src = uniformCrlf ? raw.split('\r\n').join('\n') : raw;

  const n = src.split(from).length - 1;
  if (n === 0) {
    // 目标文本找不到 = 变异失效（比如源码改过），必须**非零退出**，
    // 否则会得到"门禁没红"的假结论。
    console.error('变异目标未找到（源码可能已改，需同步更新本脚本）: ' + file + ' :: ' + from);
    process.exit(3);
  }
  const replaced = src.split(from).join(to);
  fs.writeFileSync(p, uniformCrlf ? replaced.split('\n').join('\r\n') : replaced, 'utf8');
  console.log('mutated ' + file + ' (' + n + 'x)');
}
