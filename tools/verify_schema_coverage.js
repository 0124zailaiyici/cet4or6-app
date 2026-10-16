// 门禁：schema 必须覆盖"代码里实际写入 studyData 的每一个字段"。
//
// 为什么需要它：`app.ts` 启动时会把 `{...defaults, ...sanitize(raw).data}` **写回存储**，
// 所以"净化器不认识的字段" = "下次启动被永久删除"。而 schema（`utils/backup.ts` 的
// VALIDATORS）是手写的，代码里新增一个 `sd.newField = ...` 时没人会记得同步它。
// 这个门禁就是那条提醒。
//
// 真实事故（LESSONS.md #78）：`writingAnswers` / `translationAnswers` 由模拟考写作/翻译页
// 写入，但既没在 IStudyData 里声明、也没有校验器 → 用户写的作文和翻译重启即失。
//
// 它**只做静态扫描**：把"写入形态"的表达式找出来，取字段名，和 schema 比对。
// 记录**内部**的形状漂移（比如往 listeningAnswers 的一条记录里加记账键）静态扫不到，
// 由 tools/verify_backup.js 的行为往返测试（驱动真实页面写 → 净化 → 断言不丢）覆盖。
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));

function transpile(p) {
  return ts.transpileModule(fs.readFileSync(p, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadDefault(p) {
  const m = { exports: {} };
  new Function('module', 'exports', transpile(p))(m, m.exports);
  return m.exports.default !== undefined ? m.exports.default : m.exports;
}

const backup = loadDefault(path.join(root, 'miniprogram/utils/backup.ts'));
const schema = new Set(backup.STUDY_DATA_FIELDS);

// 递归收集 miniprogram 下的 .ts
function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, acc);
    else if (e.name.endsWith('.ts')) acc.push(abs);
  }
  return acc;
}
const files = walk(path.join(root, 'miniprogram'), []);

// studyData 在代码里的常见别名。故意保持很短：宁可漏报也不能误报，
// 误报会让人开始忽略这个门禁（那就等于没有门禁）。
const ALIAS = '(?:studyData|sd|sdAny)';

// "写入形态"：
//   sd.field = ...            sd.field[key] = ...      delete sd.field
//   sd.field.push(...) 等会改数组的方法
const PATTERNS = [
  new RegExp('\\b' + ALIAS + '\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*(?<![=!<>])=(?!=)', 'g'),
  new RegExp('\\b' + ALIAS + '\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\[[^\\]]*\\]\\s*(?<![=!<>])=(?!=)', 'g'),
  new RegExp('\\bdelete\\s+' + ALIAS + '\\s*\\.\\s*([A-Za-z_$][\\w$]*)', 'g'),
  new RegExp('\\b' + ALIAS + '\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\.\\s*(?:push|unshift|splice|pop|shift|sort|reverse)\\s*\\(', 'g'),
];

const out = [];
const offenders = [];
let sites = 0;
for (const abs of files) {
  const rel = path.relative(root, abs).replace(/\\/g, '/');
  const src = fs.readFileSync(abs, 'utf8');
  const lines = src.split('\n');
  const hits = new Map(); // field -> [lineNo]
  for (const re of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      const field = m[1];
      // 位置 -> 行号
      const lineNo = src.slice(0, m.index).split('\n').length;
      if (!hits.has(field)) hits.set(field, []);
      hits.get(field).push(lineNo);
    }
  }
  for (const [field, lineNos] of hits) {
    sites++;
    if (schema.has(field)) continue;
    offenders.push({ file: rel, field, lineNos: [...new Set(lineNos)].sort((a, b) => a - b) });
  }
}

out.push('schema 字段 (' + schema.size + '): ' + [...schema].join(', '));
out.push('扫描文件: ' + files.length + '，识别到写入点: ' + sites);
out.push('');
if (offenders.length === 0) {
  out.push('OK —— 所有写入 studyData 的字段都在 schema 里。');
} else {
  out.push('✗ 以下字段被写进 studyData，但 schema 里没有：');
  out.push('  （app.ts 启动时会把净化结果写回存储，所以这些字段会被**永久删除**）');
  for (const o of offenders) {
    out.push('  ' + o.file + '  字段 ' + o.field + '  行 ' + o.lineNos.join(','));
    // 顺带把源码行打出来，便于确认是不是误报
    const src = fs.readFileSync(path.join(root, o.file), 'utf8').split('\n');
    for (const ln of o.lineNos.slice(0, 3)) out.push('      ' + ln + ': ' + (src[ln - 1] || '').trim());
  }
  out.push('');
  out.push('修法：在 `miniprogram/utils/backup.ts` 的 VALIDATORS 里加上校验器，');
  out.push('并在 `typings/index.d.ts` 的 IStudyData 里声明（声明成必填，让编译器把所有构造点找出来）。');
}

fs.writeFileSync(path.join(root, 'tmp', 'verify_schema_coverage.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_schema_coverage.txt   schema=' + schema.size + '  未覆盖=' + offenders.length);
process.exit(offenders.length ? 1 : 0);
