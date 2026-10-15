// Transcript word-quality gate.
//
// Two measures, because a raw "not in vocabulary" rate cannot tell the two
// failure modes apart:
//
//   unknown%  - token share absent from the reference vocabulary. Inflated by
//               ordinary vocabulary gaps (a news report mentions "Afghanistan"
//               and no CET reading passage does), so it is NOT a damage measure.
//   damage%   - share of tokens that are unknown BUT within one edit of a known
//               word (lsland->island, sesslon->session, economc->economic,
//               usmg->using, burlding->building). This is the measure that
//               actually detects recognition damage.
//
// Calibration on this repo (2026-10), leave-one-out:
//   existing listening sets (clean, from a PDF text layer)   damage ~0.5%
//   4 sets recovered from the PDF text layer this session    damage ~0.3%
//   2023061 via Windows OCR (zh-Hans-CN engine, image PDF)   damage ~5-8%
//   the same pages re-OCR'd at 600 DPI instead of 300        no improvement
//
// IMPORTANT - the reference vocabulary must not contain the corpus being judged,
// or the check is vacuous. Auditing shipped sets therefore uses leave-one-out.
//
// USAGE
//   node tools/check_transcript_quality.js                 # audit what is shipped
//   node tools/check_transcript_quality.js <candidate.json>
//        where the JSON is { setId: [ { name, questions, text } ] }
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));

// Thresholds sit just above the shipped data's own worst case, so the gate flags
// a candidate that is worse than what is already in the app rather than an
// absolute ideal. Measured on this repo (2026-10, leave-one-out, 21 sets):
//   未知%  2.48 - 5.34   (max 2015122)
//   损坏%  0.57 - 2.07   (max 2019121)
const UNKNOWN_MAX = 8.0;
const DAMAGE_MAX = 2.5;

function loadDefault(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', js)(m, m.exports);
  return m.exports.default || m.exports;
}

const words = (s) => (String(s).toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || []);
const addAll = (set, text) => { for (const w of words(text)) set.add(w); };
const pad = (s, n) => String(s).padEnd(n);
const ALPHA = 'abcdefghijklmnopqrstuvwxyz';

// all words within one edit of w (deletion / transposition / substitution / insertion)
function neighbors1(w) {
  const out = [];
  for (let i = 0; i < w.length; i++) out.push(w.slice(0, i) + w.slice(i + 1));            // delete
  for (let i = 0; i < w.length - 1; i++) {                                                 // transpose
    out.push(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
  }
  for (let i = 0; i < w.length; i++) {                                                     // substitute
    for (const c of ALPHA) if (c !== w[i]) out.push(w.slice(0, i) + c + w.slice(i + 1));
  }
  for (let i = 0; i <= w.length; i++) {                                                    // insert
    for (const c of ALPHA) out.push(w.slice(0, i) + c + w.slice(i));
  }
  return out;
}

// Inflected forms are NOT damage: "soldiers" is one deletion from "soldier" and
// "manufactured" from "manufacture", so without stemming every plural and past
// tense in clean text would be reported as corrupted. A word counts as known if
// it, or any plausible base form, is in the vocabulary.
const SUFFIXES = ['ies', 'ied', 'ing', 'est', 'ed', 'es', 'ly', 'er', 's', 'd'];
function baseForms(w) {
  const out = [w];
  for (const suf of SUFFIXES) {
    if (!w.endsWith(suf) || w.length - suf.length < 3) continue;
    const stem = w.slice(0, -suf.length);
    out.push(stem);
    if (suf === 'ies' || suf === 'ied') out.push(stem + 'y');
    if (suf === 'ing' || suf === 'ed' || suf === 'es') out.push(stem + 'e');
    if (/([a-z])\1$/.test(stem)) out.push(stem.slice(0, -1));   // planned -> plan
  }
  return out;
}
const isKnown = (vocab, w) => baseForms(w).some(f => vocab.has(f));

// Short words have too many one-edit neighbours to be diagnostic: "lake" is one
// substitution from make/take/wake, and is a vocabulary gap rather than damage.
const MIN_LEN_FOR_DAMAGE = 5;

const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));

const readingVocab = new Set();
for (const r of readings) {
  for (const k of ['passage', 'text', 'content', 'body']) if (r[k]) addAll(readingVocab, r[k]);
  for (const s of (r.sections || [])) for (const k of ['passage', 'text']) if (s[k]) addAll(readingVocab, s[k]);
}

const listeningSets = [];
for (const l of listening) {
  const texts = [];
  for (const mt of (l.materials || [])) if (mt.text) texts.push(mt.text);
  for (const s of (l.sentences || [])) if (s.transcript) texts.push(s.transcript);
  if (texts.length) listeningSets.push({ id: String(l.title).replace('CET-4 听力 ', ''), texts });
}

const wordInSets = new Map();
listeningSets.forEach((s, i) => {
  for (const t of s.texts) {
    for (const w of new Set(words(t))) {
      if (!wordInSets.has(w)) wordInSets.set(w, new Set());
      wordInSets.get(w).add(i);
    }
  }
});

console.log('参考词表: 阅读 %d 词形 + 听力 %d 词形', readingVocab.size, wordInSets.size);
console.log('');

function score(vocab, texts) {
  const counts = new Map();
  for (const t of texts) for (const w of words(t)) counts.set(w, (counts.get(w) || 0) + 1);
  let n = 0, unk = 0, dmg = 0;
  const bad = [], dmgWords = [];
  for (const [w, c] of counts) {
    n += c;
    if (isKnown(vocab, w)) continue;
    unk += c;
    bad.push(w);
    if (w.length >= MIN_LEN_FOR_DAMAGE &&
        baseForms(w).some(f => neighbors1(f).some(v => vocab.has(v)))) {
      dmg += c;
      dmgWords.push(w);
    }
  }
  return { n, unk, dmg, bad, dmgWords };
}

const rows = [];
const arg = process.argv[2];

if (arg) {
  const vocab = new Set([...readingVocab]);
  for (const w of wordInSets.keys()) vocab.add(w);
  const j = JSON.parse(fs.readFileSync(path.resolve(arg), 'utf8'));
  for (const [setId, mats] of Object.entries(j)) {
    for (const m of mats) rows.push({ label: setId + ' / ' + m.name, ...score(vocab, [m.text]) });
  }
} else {
  listeningSets.forEach((s, i) => {
    const vocab = new Set(readingVocab);
    for (const [w, idxs] of wordInSets) for (const j of idxs) if (j !== i) { vocab.add(w); break; }
    rows.push({ label: s.id, ...score(vocab, s.texts) });
  });
}

// console.log has no width support for %d/%s, so pad explicitly.
const rpad = (s, n) => String(s).padStart(n);
console.log('    ' + pad('语料', 34) + rpad('词数', 8) + rpad('未知%', 9) + rpad('损坏%', 9));
for (const r of rows) {
  const bad = r.unk / r.n * 100 > UNKNOWN_MAX || r.dmg / r.n * 100 > DAMAGE_MAX;
  console.log('%s %s %s %s%% %s%%',
    bad ? '!!' : 'OK', pad(r.label, 34), rpad(r.n, 7),
    rpad((r.unk / r.n * 100).toFixed(2), 5), rpad((r.dmg / r.n * 100).toFixed(2), 5));
  if (r.dmgWords.length) {
    console.log('     %s 损坏样例: %s', ' '.repeat(34), r.dmgWords.slice(0, 14).join(', '));
  }
}

const over = rows.filter(r => r.dmg / r.n * 100 > DAMAGE_MAX || r.unk / r.n * 100 > UNKNOWN_MAX);
console.log('');
if (over.length) {
  console.log('不合格: %d/%d 条（阈值 未知>%s%% 或 损坏>%s%%）',
    over.length, rows.length, UNKNOWN_MAX, DAMAGE_MAX);
} else {
  console.log('全部合格: %d 条', rows.length);
}
process.exitCode = over.length ? 1 : 0;
