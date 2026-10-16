// Verifies the shared stats logic in miniprogram/utils/stats.ts against real data.
//
// The bug this guards against: statistics.ts / profile.ts only read the legacy
// top-level `correctAnswers` and only counted reading section C. So the 24 rebuilt
// listening sets (answers in sentences[].answerKey) contributed NOTHING, and
// 选词填空 / 段落匹配 answers were silently discarded.
//
// It also checks the inverse: the old code's guard would skip a rebuilt set, which is
// asserted here so a regression shows up as an explicit number, not a silent zero.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

function loadDefault(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports;
}

const stats = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));
const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts')).default;
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts')).default;

const out = [], fail = [];

// ---------- reading: answer all three section types perfectly ----------
// pick a set that has A + B + C
const setIds = {};
for (const r of readings) {
  const m = String(r.title).match(/(\d{7})/);
  if (!m) continue;
  (setIds[m[1]] = setIds[m[1]] || []).push(r);
}
// pick a set whose FOUR records are all answerable (A + B + C + C = 30 questions).
// Sets like 2015061 have A/B present but with incomplete answer keys, so they must
// not be used here - that is exactly what isAnswerableReading filters out.
const fullSet = Object.keys(setIds).find(id => {
  const recs = setIds[id];
  if (recs.length !== 4) return false;
  if (!recs.every(r => stats.isAnswerableReading(r))) return false;
  const secs = recs.map(r => r.sectionType).sort().join('');
  return secs === 'ABCC';
});
if (!fullSet) fail.push('no complete 4-record reading set found');
const readingAnswers = {};
for (const r of setIds[fullSet]) {
  const ca = r.correctAnswers || {};
  const ans = { blankAnswers: {}, matchAnswers: {}, cAnswers: {} };
  for (const k of Object.keys(ca)) {
    if (r.sectionType === 'A') ans.blankAnswers[k] = ca[k];
    else if (r.sectionType === 'B') ans.matchAnswers[Number(k)] = ca[k];
    else {
      const qi = Number(k), letter = ca[k];
      ans.cAnswers[qi] = ((r.choices || [])[qi] || []).find(ch => ch.startsWith(letter)) || '';
    }
  }
  readingAnswers[r.id] = ans;
}
const rs = stats.countReading(readings, readingAnswers);
out.push('reading set ' + fullSet + ' answered perfectly: ' + rs.correct + '/' + rs.total);
if (rs.total !== 30) fail.push('reading total ' + rs.total + ', expected 30 (A10 + B10 + C5 + C5)');
if (rs.correct !== rs.total) fail.push('reading not full marks: ' + rs.correct + '/' + rs.total);

// the old logic only counted section C, so it would have produced 10
const oldStyleTotal = Object.keys(readingAnswers).reduce((a, id) => {
  const ans = readingAnswers[id];
  return a + (ans.cAnswers ? Object.keys(ans.cAnswers).length : 0);
}, 0);
out.push('  (old C-only logic would have counted ' + oldStyleTotal + ')');
if (oldStyleTotal !== 10) fail.push('unexpected: old-style count was ' + oldStyleTotal);

// ---------- listening: both data shapes must count ----------
function answerListening(l) {
  const am = stats.listeningAnswerMap(l);
  const ans = { submitted: true, score: 0, totalScore: 0 };
  for (const k of Object.keys(am)) ans[Number(k)] = stats.LETTER_IDX[am[k]];
  return ans;
}
const rebuilt = listening.find(l => String(l.title).includes('2019061'));
const legacy = listening.find(l => String(l.title).includes('2015061'));
for (const [name, l] of [['rebuilt 2019061', rebuilt], ['legacy 2015061', legacy]]) {
  const ans = answerListening(l);
  const ls = stats.countListening(listening, { [l.id]: ans });
  // The denominator must be "has a question AND has an answer", not the answer-key
  // count: 2015063 carries 25 answer keys with zero questions, and 2015061 carries a
  // 25th answer key with no 25th question. Counting those made a perfect run less
  // than 100%.
  const expect = stats.listeningQuestionNos(l).length;
  out.push('listening ' + name + ' (id=' + l.id + ') answered perfectly: ' + ls.correct + '/' + ls.total);
  if (ls.total !== expect) fail.push(name + ' total ' + ls.total + ' != answerable questions ' + expect);
  if (ls.correct !== ls.total) fail.push(name + ' not full marks: ' + ls.correct + '/' + ls.total);
  if (ls.total === 0) fail.push(name + ' counted 0 questions - the answer shape was not understood');
  // the old guard skipped anything without a top-level correctAnswers
  if (!l.correctAnswers && expect > 0) {
    out.push('  (old guard "!passage.correctAnswers -> skip" would have counted 0/' + expect + ')');
  }
}

// ---------- a set with answers but no questions must be refused ----------
const orphan = listening.find(l => String(l.title).includes('2015063'));
out.push('');
out.push('2015063: answer keys=' + Object.keys(stats.listeningAnswerMap(orphan)).length +
  ' answerable questions=' + stats.listeningQuestionNos(orphan).length +
  ' isAnswerableListening=' + stats.isAnswerableListening(orphan));
if (Object.keys(stats.listeningAnswerMap(orphan)).length === 0) fail.push('2015063 lost its answer keys - test fixture changed');
if (stats.listeningQuestionNos(orphan).length !== 0) fail.push('2015063 should have 0 answerable questions');
if (stats.isAnswerableListening(orphan)) fail.push('isAnswerableListening accepts a set with no questions - the exam list would show a blank set');

// 2015062's questions 16/17/18 have no answer key, so they must not be counted
const gap = listening.find(l => String(l.title).includes('2015062'));
const gapNos = stats.listeningQuestionNos(gap);
out.push('2015062: answerable=' + gapNos.length + ' numbered [' + gapNos.join(',') + ']');
if (gapNos.includes(16) || gapNos.includes(17) || gapNos.includes(18)) {
  fail.push('2015062 questions 16/17/18 have no answer but were counted as answerable');
}

// ---------- both shapes present across the whole dataset ----------
let rebuiltN = 0, legacyN = 0, unreadable = 0, denom = 0;
const noQuestionSets = [];
for (const l of listening) {
  const am = Object.keys(stats.listeningAnswerMap(l)).length;
  const nos = stats.listeningQuestionNos(l).length;
  denom += nos;
  if (am === 0) { unreadable++; continue; }
  if (nos === 0) { noQuestionSets.push(String(l.title)); continue; }
  if (l.correctAnswers) legacyN++; else rebuiltN++;
}
out.push('');
out.push('listening sets readable by the new logic: rebuilt=' + rebuiltN + ' legacy=' + legacyN + ' unreadable=' + unreadable);
out.push('sets with answers but no questions (refused from the exam list): ' + noQuestionSets.length + ' -> ' + noQuestionSets.join(', '));
out.push('total answerable listening questions = ' + denom);
if (rebuiltN === 0) fail.push('no rebuilt set was readable - the sentences[].answerKey path is broken');
if (unreadable > 0) fail.push(unreadable + ' listening set(s) have no readable answers');
if (noQuestionSets.length !== 1) fail.push('expected exactly 1 answer-without-question set, got ' + noQuestionSets.length);
// Snapshot guard: this figure is the listening denominator the docs quote as
// "721/724 answerable". If it moves, the docs must move with it - run
// `node tools/listening_coverage.js` and update README / 数据缺失清单 / 听力数据审计.
if (denom !== 721) fail.push('answerable listening total ' + denom + ', expected 721 (docs say 721/724)');

// ---------- isAnswerableReading is shared by list / exam / stats ----------
let answerable = 0, hidden = 0;
for (const r of readings) { if (stats.isAnswerableReading(r)) answerable++; else hidden++; }
out.push('reading answerable=' + answerable + ' hidden=' + hidden + ' (total ' + readings.length + ')');
if (answerable === 0) fail.push('isAnswerableReading rejects everything');

out.push('');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_stats.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_stats.txt   failures=' + fail.length);
