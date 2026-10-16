// Apply a JSON patch to a project data .ts file, surgically and provably.
//
// This replaces the family of one-off "read the .ts, splice strings, write it back"
// scripts that produced most of this project's data damage. The rules it enforces:
//
//   * dry-run by default; --write is required to touch anything
//   * the target record must be found by a unique key (duplicate key = refuse)
//   * the edit is SURGICAL: only the named fields' text ranges are spliced, so the
//     file's formatting, quoting style, line endings and record order are preserved
//     byte-for-byte everywhere else
//   * before writing it re-loads the patched text and proves: record count unchanged,
//     key order unchanged, every record not named in the patch deep-equal, and every
//     named record changed ONLY in the fields the patch names
//   * line-ending counts must be identical before and after
//
// Anything it cannot prove is a refusal, not a warning.
//
// Patch format:
//   {
//     "file": "miniprogram/data/writings.ts",
//     "key": "id",
//     "updates": [
//       { "id": 1779350000001, "set": { "reference": "..." }, "unset": ["image"] }
//     ]
//   }
//
// Usage:
//   node tools/import/apply_patch.js tmp/patch.json            # dry-run
//   node tools/import/apply_patch.js tmp/patch.json --write    # apply
const fs = require('fs');
const path = require('path');
const ts = require(path.join(__dirname, '..', '..', 'node_modules', 'typescript'));
const { describe, surgicalPatch, formatValue } = require('./lib_tsdata.js');

const root = path.resolve(__dirname, '..', '..');
const out = [];
const fail = [];
const say = (s) => out.push(s);

function loadFromText(text, file) {
  const js = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default !== undefined ? mod.exports.default : mod.exports;
}

const deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const truncate = (s, n) => {
  if (s === undefined) return 'undefined';
  const str = typeof s === 'string' ? s : JSON.stringify(s);
  return str.length > n ? str.slice(0, n) + '…(' + str.length + '字)' : str;
};

function main(patchPath, doWrite) {
  const patch = JSON.parse(fs.readFileSync(patchPath, 'utf8'));
  if (!patch.file || !patch.key || !Array.isArray(patch.updates)) {
    throw new Error('补丁缺少 file / key / updates');
  }
  const abs = path.join(root, patch.file);
  const before = describe(abs);
  if (before.mixed) {
    throw new Error(patch.file + ' 行尾混合（CRLF ' + before.crlf + ' / 裸 LF ' + before.loneLf +
      '），先统一行尾再改，否则 diff 里全是噪音');
  }

  say('=== 补丁 dry-run ===');
  say('  文件 ' + patch.file);
  say('  条数 ' + before.length + '，行尾 ' + (before.eol === '\r\n' ? 'CRLF' : 'LF') +
    '，字符串引号风格 ' + JSON.stringify(require('./lib_tsdata.js').detectStyle(before.text).quote));
  say('  主键 ' + patch.key + '，共 ' + patch.updates.length + ' 条更新');
  say('');

  const { text: afterText, applied } = surgicalPatch(abs, patch.updates, patch.key);

  // ---- per-record report ----
  for (const a of applied) {
    const rec = before.arr.find((r) => r[patch.key] === a.key);
    say('  ' + patch.key + '=' + a.key + '  ' + JSON.stringify(String(rec && (rec.source || rec.title) || '')));
    for (const c of a.changes) {
      say('      ' + c.field);
      say('        旧: ' + truncate(c.from, 88));
      say('        新: ' + truncate(c.to, 88));
    }
  }
  say('');

  // ---- prove the blast radius ----
  let after;
  try {
    after = loadFromText(afterText, abs);
  } catch (e) {
    throw new Error('改完的文本无法加载，拒绝写入: ' + e.message);
  }
  if (!Array.isArray(after)) throw new Error('改完的默认导出不是数组');
  if (after.length !== before.arr.length) {
    fail.push('条数变了：' + before.arr.length + ' → ' + after.length);
  }
  for (let i = 0; i < Math.min(after.length, before.arr.length); i++) {
    if (before.arr[i][patch.key] !== after[i][patch.key]) { fail.push('第 ' + i + ' 条顺序变了'); break; }
  }
  const touched = new Set(applied.map((a) => a.key));
  for (let i = 0; i < before.arr.length; i++) {
    const k = before.arr[i][patch.key];
    if (touched.has(k)) continue;
    if (!deepEqual(before.arr[i], after[i])) fail.push(patch.key + '=' + k + ' 没在补丁里却被改动了');
  }
  for (const a of applied) {
    const b = before.arr.find((r) => r[patch.key] === a.key);
    const af = after.find((r) => r[patch.key] === a.key);
    const u = patch.updates.find((x) => x[patch.key] === a.key);
    const allowed = new Set([...(Object.keys(u.set || {})), ...(u.unset || [])]);
    for (const field of new Set([...Object.keys(b), ...Object.keys(after.length ? af : {})])) {
      if (allowed.has(field)) continue;
      if (!deepEqual(b[field], af[field])) fail.push(patch.key + '=' + a.key + ' 的未声明字段 ' + field + ' 变了');
    }
  }

  // ---- line endings must be untouched ----
  const cBefore = (before.text.match(/\r\n/g) || []).length, lBefore = (before.text.match(/(?<!\r)\n/g) || []).length;
  const cAfter = (afterText.match(/\r\n/g) || []).length, lAfter = (afterText.match(/(?<!\r)\n/g) || []).length;
  if (cBefore !== cAfter || lBefore !== lAfter) {
    fail.push('行尾数量变了：CRLF ' + cBefore + '→' + cAfter + '，裸 LF ' + lBefore + '→' + lAfter);
  }

  // ---- line-level blast radius ----
  const eol = before.eol;
  const oldLines = before.text.split(eol);
  const newLines = afterText.split(eol);
  const changedLines = [];
  for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) {
    if (oldLines[i] !== newLines[i]) changedLines.push(i + 1);
  }
  say('  变更行: ' + (changedLines.length ? changedLines.join(', ') : '(无)') +
    '  —— 共 ' + changedLines.length + ' / ' + oldLines.length + ' 行');

  if (fail.length) {
    say('');
    say('failures: ' + fail.length);
    for (const f of fail) say('  ' + f);
    return false;
  }

  say('  不变量全部通过：条数不变、顺序不变、未列出的记录逐字段相同、行尾不变');
  if (!doWrite) {
    say('  （dry-run，未写入。加 --write 落盘）');
    return true;
  }
  fs.writeFileSync(abs, Buffer.from(afterText, 'utf8'));
  say('  已写入 ' + patch.file);
  return true;
}

const argv = process.argv.slice(2);
const patchPath = argv.find((a) => !a.startsWith('--'));
if (!patchPath) {
  console.log('用法: node tools/import/apply_patch.js <patch.json> [--write]');
  process.exit(2);
}
try {
  main(patchPath, argv.includes('--write'));
} catch (e) {
  fail.push('异常: ' + e.message);
}

fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
fs.writeFileSync(path.join(root, 'tmp', 'apply_patch.txt'), out.join('\n'), 'utf8');
console.log('written tmp/apply_patch.txt   failures=' + fail.length);
process.exit(fail.length ? 1 : 0);
