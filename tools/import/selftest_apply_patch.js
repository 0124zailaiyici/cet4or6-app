// Self-test for the surgical patcher.
//
// The claim being tested is not "it can change a field" - it is "it cannot change
// anything else". So every case here asserts on the blast radius, not just the result:
// an identity patch must be byte-identical, a one-field patch must change only that
// field's line, and every other record must be deep-equal.
//
// Runs against COPIES of the real data files in tmp/selftest/ - never the originals.
//
// Usage: node tools/import/selftest_apply_patch.js
const fs = require('fs');
const path = require('path');
const ts = require(path.join(__dirname, '..', '..', 'node_modules', 'typescript'));
const { describe, surgicalPatch } = require('./lib_tsdata.js');

const root = path.resolve(__dirname, '..', '..');
const work = path.join(root, 'tmp', 'selftest');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const out = [], fail = [];
const say = (s) => out.push(s);

function loadFromText(text) {
  const js = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default !== undefined ? mod.exports.default : mod.exports;
}

// Real files, chosen to cover all three formatting families:
//   translations.ts  hand-written, ONE RECORD PER LINE, and MIXED QUOTES
//                    (single-quoted `chinese`, double-quoted `reference`)
//   writings.ts      hand-formatted multi-line
const CASES = [
  { rel: 'miniprogram/data/translations.ts', key: 'id', field: 'reference', sample: 'A test reference line.', expectQuote: '"' },
  { rel: 'miniprogram/data/translations.ts', key: 'id', field: 'chinese', sample: '测试中文。', expectQuote: "'" },
  { rel: 'miniprogram/data/writings.ts', key: 'id', field: 'reference', sample: 'A test essay body.', expectQuote: '"' },
];

let checks = 0;
function ok(cond, label) {
  checks++;
  if (!cond) fail.push(label);
  say('  ' + (cond ? 'PASS' : 'FAIL') + '  ' + label);
}

for (const c of CASES) {
  const src = path.join(root, c.rel);
  const copy = path.join(work, path.basename(c.rel));
  fs.copyFileSync(src, copy);
  const base = describe(copy);
  const rec = base.arr.find((r) => r[c.key] !== undefined);
  const otherKey = base.arr.find((r) => r[c.key] !== rec[c.key])[c.key];

  say('');
  say('=== ' + c.rel + '（' + base.length + ' 条，' + (base.eol === '\r\n' ? 'CRLF' : 'LF') + '）===');
  say('  样本记录 ' + c.key + '=' + rec[c.key]);

  // 1) identity: set the field to its current value -> must be byte-identical
  {
    const { text } = surgicalPatch(copy, [{ [c.key]: rec[c.key], set: { [c.field]: rec[c.field] } }], c.key);
    ok(text === base.text, '恒等补丁输出与原文逐字节相同');
  }

  // 2) change one field: only that field's line may change; every other record equal
  {
    const { text } = surgicalPatch(copy, [{ [c.key]: rec[c.key], set: { [c.field]: c.sample } }], c.key);
    const after = loadFromText(text);
    ok(after.length === base.length, '条数不变');
    ok(after.find((r) => r[c.key] === rec[c.key])[c.field] === c.sample, '目标字段已改成新值');
    let othersSame = true;
    for (const r of base.arr) {
      if (r[c.key] === rec[c.key]) continue;
      const a = after.find((x) => x[c.key] === r[c.key]);
      if (JSON.stringify(a) !== JSON.stringify(r)) othersSame = false;
    }
    ok(othersSame, '其它 ' + (base.length - 1) + ' 条逐字段完全相同');
    const cB = (base.text.match(/\r\n/g) || []).length, lB = (base.text.match(/(?<!\r)\n/g) || []).length;
    const cA = (text.match(/\r\n/g) || []).length, lA = (text.match(/(?<!\r)\n/g) || []).length;
    ok(cB === cA && lB === lA, '行尾数量不变（CRLF ' + cB + '/' + cA + '，裸 LF ' + lB + '/' + lA + '）');
    const oldLines = base.text.split(base.eol), newLines = text.split(base.eol);
    let changed = 0;
    for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) if (oldLines[i] !== newLines[i]) changed++;
    ok(changed <= 2, '变更行数 ' + changed + '（应 ≤2，证明没有重排整个文件）');
    // The quote character of the edited literal must be the one it already had, not the
    // file's majority style - translations.ts mixes ' and " across fields AND across
    // records, so the expectation is derived from the source rather than hardcoded.
    const qm = new RegExp(c.field + ':\\s*([\'"])').exec(base.text);
    const origQuote = qm ? qm[1] : '"';
    const want = origQuote + c.sample + origQuote;
    ok(text.includes(want), '保留该字段原本的引号 ' + origQuote + '（源码里应出现 ' + want + '）');
  }

  // 3) add a field that did not exist
  {
    const { text } = surgicalPatch(copy, [{ [c.key]: rec[c.key], set: { __selftest_added: 'x' } }], c.key);
    const after = loadFromText(text);
    ok(after.find((r) => r[c.key] === rec[c.key]).__selftest_added === 'x', '能新增不存在的字段');
    ok(after.length === base.length, '新增字段后条数不变');
  }

  // 4) remove a field
  {
    const { text } = surgicalPatch(copy, [{ [c.key]: rec[c.key], unset: [c.field] }], c.key);
    const after = loadFromText(text);
    ok(!(c.field in after.find((r) => r[c.key] === rec[c.key])), '能删除字段');
    ok(after.length === base.length, '删除字段后条数不变');
    let othersSame = true;
    for (const r of base.arr) {
      if (r[c.key] === rec[c.key]) continue;
      const a = after.find((x) => x[c.key] === r[c.key]);
      if (JSON.stringify(a) !== JSON.stringify(r)) othersSame = false;
    }
    ok(othersSame, '删除字段时其它记录不变');
  }

  // 5) refusals
  {
    let threw = false;
    try { surgicalPatch(copy, [{ [c.key]: -999999, set: { [c.field]: 'x' } }], c.key); } catch (e) { threw = true; }
    ok(threw, '主键不存在时拒绝');
  }
  {
    let threw = false;
    try { surgicalPatch(copy, [{ [c.key]: rec[c.key], set: { [c.field]: undefined } }], c.key); } catch (e) { threw = true; }
    ok(threw, '把字段设为 undefined 时拒绝');
  }
  {
    let threw = false;
    try { surgicalPatch(copy, [{ [c.key]: rec[c.key], unset: ['__not_there'] }], c.key); } catch (e) { threw = true; }
    ok(threw, '删除不存在的字段时拒绝');
  }
  {
    let threw = false;
    try {
      surgicalPatch(copy, [
        { [c.key]: rec[c.key], set: { [c.field]: 'a' } },
        { [c.key]: rec[c.key], set: { [c.field]: 'b' } },
      ], c.key);
    } catch (e) { threw = true; }
    ok(threw, '同一主键出现两次时拒绝');
  }
  {
    // Duplicate key detection: needs a synthetic file.
    const dup = path.join(work, 'dup.ts');
    fs.writeFileSync(dup, "const dData = [\n  { id: 1, v: 'a' },\n  { id: 1, v: 'b' }\n];\nexport default dData\n", 'utf8');
    let threw = false;
    try { surgicalPatch(dup, [{ id: 1, set: { v: 'c' } }], 'id'); } catch (e) { threw = true; }
    ok(threw, '数据里主键重复时拒绝');
  }
  {
    // A file whose default export is not an array must be refused.
    const bad = path.join(work, 'bad.ts');
    fs.writeFileSync(bad, 'const bData = { a: 1 };\nexport default bData\n', 'utf8');
    let threw = false;
    try { surgicalPatch(bad, [{ id: 1, set: { v: 'c' } }], 'id'); } catch (e) { threw = true; }
    ok(threw, '默认导出不是数组时拒绝');
  }

  // keep the copy tidy
  fs.unlinkSync(copy);
}

say('');
say('检查项 ' + checks + '，失败 ' + fail.length);
for (const f of fail) say('  FAIL: ' + f);

fs.writeFileSync(path.join(root, 'tmp', 'selftest_apply_patch.txt'), out.join('\n'), 'utf8');
console.log('written tmp/selftest_apply_patch.txt   checks=' + checks + ' failures=' + fail.length);
process.exit(fail.length ? 1 : 0);
