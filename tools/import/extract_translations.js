// Extract 参考译文 (English translation answers) from the 解析 corpus.
//
// Layout varies, so this does NOT rely on a single heading style. It scans every
// heading whose text mentions 参考译文/译文/Translation, takes the body up to the
// next heading, and keeps the one whose body is English - the reading sections'
// 参考译文 are Chinese, so language alone separates them.
//
// The Chinese prompt is NOT in the 解析; it lives in the 真题 paper
// (tmp/exam_extracted), so the 解析 file is chosen by NAME (session + set).
const fs = require('fs'), path = require('path');
const root = process.cwd();
const ts = require(path.join(root, 'node_modules/typescript'));

function load(p) {
  const s = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(s, { compilerOptions: { module: 1, target: 7 } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', js)(m, m.exports);
  return m.exports.default || m.exports;
}

// LaTeX-ish superscript markers survive PDF extraction; strip them before any
// language or length test, or they drag the Latin ratio below the threshold.
const stripMath = (s) => String(s)
  .replace(/\$\^\{[^}]*\}\$/g, '')
  .replace(/\$\{[^}]*\}\$/g, '')
  .replace(/\$[^$]{0,40}\$/g, '')
  .replace(/\^\{[^}]*\}/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const latinRatio = (s) => {
  const ns = [...s].filter(c => !/\s/.test(c));
  return ns.length ? [...s].filter(c => /[A-Za-z]/.test(c)).length / ns.length : 0;
};
const wordCount = (s) => (String(s).match(/[A-Za-z][A-Za-z'’-]*/g) || []).length;

// ---- source -> answer-key file ----
const KEYDIR = path.join(root, 'tools', 'import', 'corpus', 'key');
const keyFiles = fs.readdirSync(KEYDIR).filter(f => f.endsWith('.md'));

function parseSource(src) {
  const m = /CET-4\s+(\d{4})\.(\d{2})\s+第(\d)套/.exec(String(src || ''));
  return m ? { ym: m[1] + '.' + m[2], y: m[1], mo: m[2], set: Number(m[3]) } : null;
}

// Filenames use many spellings for the same session+set: "2015.06", "2015年06月",
// "2017年6月"; and "第1套", "卷一", "（卷1）", "（第一套）".
const CN = { 1: '一', 2: '二', 3: '三' };
function fileMatchesSet(f, set) {
  const n = CN[set];
  return f.includes('第' + set + '套') || f.includes('第' + n + '套') ||
    f.includes('卷' + set) || f.includes('卷' + n) ||
    new RegExp('[（(]' + set + '[）)]').test(f) || new RegExp('[（(]' + n + '[）)]').test(f);
}
function fileMatchesSession(f, y, mo) {
  const moNum = String(Number(mo));
  return f.includes(y + '.' + mo) || f.includes(y + '年' + mo + '月') ||
    f.includes(y + '年' + moNum + '月') || f.includes(y + '-' + mo) ||
    f.includes(y + '.' + moNum);
}
function pickKeyFile(y, mo, set) {
  return keyFiles.filter(f => fileMatchesSession(f, y, mo) && fileMatchesSet(f, set));
}

// ---- pull the English translation answer out of one answer key ----
const HEAD = /^#{1,4}\s*(.+?)\s*$/;
function extractTranslation(lines) {
  const heads = [];
  lines.forEach((l, i) => {
    const m = HEAD.exec(l.trim());
    if (m) heads.push({ i, name: m[1] });
  });
  let best = null;
  for (let k = 0; k < heads.length; k++) {
    const h = heads[k];
    if (!/参考译文|译文|translation/i.test(h.name)) continue;
    if (/译点精析/.test(h.name)) continue;
    const end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
    // The section often mixes the English answer with Chinese 难点注释 notes, so
    // keep only the English lines rather than scoring the whole block.
    const kept = [];
    for (let i = h.i + 1; i < end; i++) {
      const t = stripMath(lines[i]);
      if (!t) continue;
      if (!/[A-Za-z]{3}/.test(t)) continue;
      if (latinRatio(t) < 0.8) continue;
      kept.push(t);
    }
    const text = kept.join(' ');
    const wc = wordCount(text);
    if (wc >= 60 && latinRatio(text) > 0.9) {
      best = { text, how: '【' + h.name + '】L' + (h.i + 1) + ' words=' + wc };
    }
  }
  return best || { text: '', how: 'no English 参考译文 found' };
}

const t = load(path.join(root, 'miniprogram/data/translations.ts'));
const tMiss = t.filter(x => !x.reference || String(x.reference).trim().length <= 20);

const out = [];
const results = {};
let ok = 0, fail = 0;
for (const e of tMiss) {
  const ps = parseSource(e.source);
  if (!ps) { out.push('!! ' + e.id + ' source 无法解析: ' + JSON.stringify(e.source)); fail++; continue; }
  const cands = pickKeyFile(ps.y, ps.mo, ps.set);
  if (!cands.length) {
    out.push('!! ' + e.source + ' 找不到解析文件');
    fail++; continue;
  }
  const f = cands[0];
  const lines = fs.readFileSync(path.join(KEYDIR, f), 'utf8').split(/\r?\n/);
  const r = extractTranslation(lines);
  const wc = wordCount(r.text);
  const good = wc >= 60 && latinRatio(r.text) > 0.9;
  if (good) { ok++; results[e.id] = { source: e.source, file: f, text: r.text }; } else fail++;
  out.push((good ? 'OK ' : '!! ') + String(e.source).padEnd(22) + ' -> ' +
    (cands.length > 1 ? '(' + cands.length + ')' : '') + f.padEnd(38) +
    ' 词数=' + String(wc).padStart(4) + '  ' + r.how);
  if (good) out.push('      ' + JSON.stringify(r.text.slice(0, 130)));
}
out.unshift('翻译: 成功 ' + ok + ' / ' + tMiss.length + '   失败 ' + fail, '');

fs.writeFileSync(path.join(root, 'tmp', 'trans_extract_report.txt'), out.join('\n'), 'utf8');
fs.writeFileSync(path.join(root, 'tmp', 'trans_extracted.json'), JSON.stringify(results, null, 1), 'utf8');
console.log('translation: ok=' + ok + ' fail=' + fail + ' of ' + tMiss.length);
