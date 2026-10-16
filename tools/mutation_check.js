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

const FILES = [
  'miniprogram/pages/settings/settings.ts',
  'miniprogram/utils/backup.ts',
  'miniprogram/pages/sentences/sentences.ts',
];
const BAK = path.join(root, 'tmp', 'mut_orig');
fs.mkdirSync(BAK, { recursive: true });
const key = (f) => path.join(BAK, f.replace(/[\/]/g, '_') + '.bak');

const which = process.argv[2];

if (which === 'save') {
  for (const f of FILES) fs.copyFileSync(path.join(root, f), key(f));
  console.log('saved originals -> tmp/mut_orig/');
  process.exit(0);
}
if (which === 'restore') {
  for (const f of FILES) fs.copyFileSync(key(f), path.join(root, f));
  console.log('restored originals');
  process.exit(0);
}

// 每次都从原始版本出发，避免叠加
for (const f of FILES) {
  if (!fs.existsSync(key(f))) {
    console.error('先跑 `node tools/mutation_check.js save` 备份原始版本');
    process.exit(4);
  }
  fs.copyFileSync(key(f), path.join(root, f));
}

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
};

const edits = MUTATIONS[which];
if (!edits) {
  console.error('未知变异: ' + which + '（可选: ' + Object.keys(MUTATIONS).join(', ') + '）');
  process.exit(2);
}
for (const [file, from, to] of edits) {
  const p = path.join(root, file);
  const src = fs.readFileSync(p, 'utf8');
  const n = src.split(from).length - 1;
  if (n === 0) {
    // 目标文本找不到 = 变异失效（比如源码改过），必须报错，否则会得到"门禁没红"的假结论
    console.error('变异目标未找到（源码可能已改，需同步更新本脚本）: ' + file + ' :: ' + from);
    process.exit(3);
  }
  fs.writeFileSync(p, src.split(from).join(to), 'utf8');
  console.log('mutated ' + file + ' (' + n + 'x)');
}
