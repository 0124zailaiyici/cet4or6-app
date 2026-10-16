// Load and surgically edit the project's data .ts files.
//
// WHY THIS EXISTS
// The one-off import/repair scripts that produced this data each re-implemented
// "read file -> splice text -> write file", and that is where the damage came from:
//
//   * `--force` style flags that silently widened the write set and overwrote files
//     nobody asked to touch (LESSONS.md #65, unrecoverable because tmp/ is gitignored)
//   * whole-file rewrites that reformatted records nobody asked to change, so a
//     1-record edit showed up as a 64-record diff and the real change was unreviewable
//   * rewrites that changed line endings as a side effect
//
// THE TRAP THIS FILE EXISTS TO AVOID
// These data files are NOT all generated JSON. Measured 2026-10:
//
//   miniprogram/data/listening.ts        generated:  const x = <JSON.stringify(arr,null,2)>
//   miniprogram/packageReading/data/readings.ts   generated, LF
//   miniprogram/data/writings.ts         HAND-FORMATTED (last record's `}` sits at column 0)
//   miniprogram/data/translations.ts     HAND-WRITTEN  ({ id: 1, chinese: '...' } - unquoted
//                                        keys, single quotes, one record per line)
//
// So "load it, JSON.stringify it, write it back" would reformat every record in
// writings.ts and translations.ts. A tool that does that is not a safe tool.
//
// Therefore edits are SURGICAL: parse with the TypeScript compiler, find the exact text
// range of the property being changed, and splice only that range. Everything else in
// the file - formatting, quoting style, line endings, record order - is preserved
// byte-for-byte by construction.
const fs = require('fs');
const path = require('path');
const ts = require(path.join(__dirname, '..', '..', 'node_modules', 'typescript'));

// ---- loading (what the app sees) ----

function loadTs(file) {
  const src = fs.readFileSync(file, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default !== undefined ? mod.exports.default : mod.exports;
}

function describe(file) {
  const text = fs.readFileSync(file, 'utf8');
  const crlf = (text.match(/\r\n/g) || []).length;
  const loneLf = (text.match(/(?<!\r)\n/g) || []).length;
  const mixed = crlf > 0 && loneLf > 0;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TS);
  const decl = findDataArray(sf);
  return {
    file,
    text,
    crlf,
    loneLf,
    mixed,
    eol: loneLf > 0 && crlf === 0 ? '\n' : '\r\n',
    declName: decl ? decl.name : null,
    array: decl ? decl.node : null,
    length: decl ? decl.node.elements.length : null,
    arr: loadTs(file),
  };
}

// Find the top-level `const <name> = [ ... ]`. Prefers a name ending in "Data" so a file
// with helper arrays still resolves to the real payload.
function findDataArray(sf) {
  let found = null;
  sf.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const d of node.declarationList.declarations) {
      if (!d.initializer || !ts.isArrayLiteralExpression(d.initializer)) continue;
      const name = ts.isIdentifier(d.name) ? d.name.text : null;
      if (!name) continue;
      if (!found || /Data$/.test(name)) found = { name, node: d.initializer };
    }
  });
  return found;
}

// ---- reading a record's key ----

function propName(p) {
  const n = p.name;
  if (!n) return null;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return n.text;
  return null;
}

function literalValue(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
  return undefined;
}

function findProp(objNode, name) {
  for (const p of objNode.properties) {
    if (!ts.isPropertyAssignment(p)) continue;
    if (propName(p) === name) return p;
  }
  return null;
}

// ---- writing values in the file's own style ----

// Detect whether this file quotes string values with ' or ". A file written in one style
// should stay in it; switching quotes on one field would look like a mistake in review.
function detectStyle(text) {
  const single = (text.match(/:\s*'/g) || []).length;
  const dbl = (text.match(/:\s*"/g) || []).length;
  return { quote: single > dbl ? "'" : '"' };
}

function quoteString(s, quote) {
  if (quote === '"') return JSON.stringify(s);
  // Single-quoted TS string: escape backslash and the quote, keep newlines as \n.
  return "'" + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029') + "'";
}

function formatValue(v, style) {
  if (typeof v === 'string') return quoteString(v, style.quote);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v === null) return 'null';
  // Arrays/objects: serialise each element with the same quote style so an edited
  // `keywords: ['a','b']` does not come back as ["a","b"].
  if (Array.isArray(v)) return '[' + v.map((x) => formatValue(x, style)).join(', ') + ']';
  if (typeof v === 'object') {
    return '{ ' + Object.entries(v).map(([k, x]) => k + ': ' + formatValue(x, style)).join(', ') + ' }';
  }
  return String(v);
}

// Which quote does this literal actually use in the source? `translations.ts` mixes
// single-quoted `chinese` with double-quoted `reference`, so a file-level majority guess
// would rewrite the odd one out. When we are replacing an existing string literal we
// reuse ITS quote, not the file's.
function quoteOf(text, node) {
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return null;
  const ch = text[node.getStart()];
  return ch === "'" || ch === '"' ? ch : null;
}

// The indentation a new property should use: copy the object's first property if it has
// one, otherwise indent one level past the object's own line.
function indentFor(objNode, text) {
  if (objNode.properties.length) {
    const first = objNode.properties[0];
    const lineStart = text.lastIndexOf('\n', first.getStart()) + 1;
    const indent = text.slice(lineStart, first.getStart());
    if (/^\s*$/.test(indent)) return indent;
  }
  const objLineStart = text.lastIndexOf('\n', objNode.getStart()) + 1;
  const objIndent = text.slice(objLineStart, objNode.getStart()).match(/^\s*/)[0];
  return objIndent + '  ';
}

// ---- the surgical patch ----

// updates: [{ <key>: value, set?: {...}, unset?: [field,...] }]
// Returns { text, applied: [{key, changes:[{field, from, to}]}] } or throws.
function surgicalPatch(file, updates, keyField) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TS);
  const decl = findDataArray(sf);
  if (!decl) throw new Error('找不到数据数组声明');
  const style = detectStyle(text);

  const byKey = new Map();
  for (const el of decl.node.elements) {
    if (!ts.isObjectLiteralExpression(el)) continue;
    const p = findProp(el, keyField);
    if (!p) continue;
    const v = literalValue(p.initializer);
    if (v === undefined) continue;
    if (byKey.has(v)) throw new Error('主键 ' + keyField + '=' + v + ' 重复，拒绝写入');
    byKey.set(v, el);
  }

  const edits = []; // {start, end, newText}
  const applied = [];
  const seen = new Set();

  for (const u of updates) {
    const k = u[keyField];
    if (k === undefined) throw new Error('更新项缺少主键 ' + keyField);
    if (seen.has(k)) throw new Error(keyField + '=' + k + ' 在补丁里出现两次');
    seen.add(k);
    const obj = byKey.get(k);
    if (!obj) throw new Error(keyField + '=' + k + ' 在数据里找不到');

    const changes = [];

    for (const [field, value] of Object.entries(u.set || {})) {
      if (value === undefined) throw new Error(keyField + '=' + k + ' 的 ' + field + ' 被设为 undefined');
      const p = findProp(obj, field);
      const from = p ? literalValue(p.initializer) : undefined;
      if (p) {
        // Value unchanged -> leave the original text completely alone. This is what makes
        // an identity patch byte-identical, and it protects hand-tuned formatting.
        if (JSON.stringify(from) === JSON.stringify(value)) {
          changes.push({ field, from, to: value, unchanged: true });
          continue;
        }
        const local = { quote: quoteOf(text, p.initializer) || style.quote };
        edits.push({ start: p.initializer.getStart(), end: p.initializer.getEnd(), newText: formatValue(value, local) });
      } else {
        // Insert before the object's closing brace.
        const close = obj.getEnd() - 1;
        const indent = indentFor(obj, text);
        const objLineStart = text.lastIndexOf('\n', obj.getStart()) + 1;
        const objIndent = text.slice(objLineStart, obj.getStart()).match(/^\s*/)[0];
        const multiline = text.slice(obj.getStart(), obj.getEnd()).includes('\n');
        const insert = multiline
          ? indent + field + ': ' + formatValue(value, style) + ',\n' + objIndent
          : (obj.properties.length ? ', ' : '') + field + ': ' + formatValue(value, style) + ' ';
        edits.push({ start: close, end: close, newText: insert });
      }
      changes.push({ field, from, to: value });
    }

    for (const field of u.unset || []) {
      const p = findProp(obj, field);
      if (!p) throw new Error(keyField + '=' + k + ' 要删的字段 ' + field + ' 本来就没有');
      changes.push({ field, from: literalValue(p.initializer), to: '(删除)' });
      const props = obj.properties;
      const idx = props.indexOf(p);
      const next = props[idx + 1];
      let start = p.getStart();
      let end = p.getEnd();
      if (next) {
        // Remove through the next property's start, taking the separating comma with it.
        end = next.getStart();
      } else if (idx > 0) {
        // Last property: take the preceding comma instead.
        start = props[idx - 1].getEnd();
        while (start > 0 && /[\s]/.test(text[start - 1])) start--;
        if (text[start - 1] === ',') start--;
      }
      edits.push({ start, end, newText: '' });
    }

    applied.push({ key: k, changes });
  }

  // Apply from the end so earlier offsets stay valid. Overlapping edits are a bug.
  edits.sort((a, b) => b.start - a.start);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].end > edits[i - 1].start) throw new Error('编辑区间重叠，拒绝写入');
  }
  let result = text;
  for (const e of edits) result = result.slice(0, e.start) + e.newText + result.slice(e.end);

  return { text: result, applied };
}

module.exports = { loadTs, describe, surgicalPatch, findDataArray, detectStyle, formatValue };
