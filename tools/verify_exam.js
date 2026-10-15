// End-to-end check of the mock-exam page through its REAL logic.
//
// Loads packageReading/pages/exam/exam.ts with a stubbed module loader, runs onLoad,
// then requires that:
//   - the set list is not empty (it was empty while the page still filtered on the
//     removed audioUrl / the legacy top-level correctAnswers field)
//   - every set resolves 4 reading records AND one listening record
//   - answering everything correctly yields full marks in recalcProgress / submitExam
//
// The exam page mixes two listening data shapes, so this is where a shape mismatch
// shows up as "0/0" instead of a crash.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

function loadDefault(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default || mod.exports;
}

const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const listening = loadDefault(path.join(root, 'miniprogram/data/listening.ts'));
const writings = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const translations = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));
// the page imports the shared stats helpers (listeningAnswerMap / LETTER_IDX / isAnswerableReading)
const statsUtil = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));

const studyData = { readingAnswers: {}, listeningAnswers: {}, writingAnswers: {}, translationAnswers: {} };
const app = { globalData: { studyData, examDeadline: 0, examSet: '' } };

let captured = null;
{
  const p = path.join(root, 'miniprogram/packageReading/pages/exam/exam.ts');
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const map = {
    'data/readings': readings,
    'data/listening': listening,
    'data/writings': writings,
    'data/translations': translations,
    'utils/scorer': { scoreWriting: () => ({ score: 0, total: 100 }), scoreTranslation: () => ({ total: 0 }) },
    'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
    'utils/stats': statsUtil,
  };
  const req = (spec) => {
    for (const k of Object.keys(map)) if (spec.endsWith(k)) return map[k];
    throw new Error('unmapped require: ' + spec);
  };
  const wx = { showToast: () => {}, showModal: () => {}, navigateTo: () => {}, setStorageSync: () => {}, getStorageSync: () => undefined };
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(
    req, { exports: {} }, {}, c => { captured = c }, wx, () => app);
}

// The Page config object carries both data and methods; make it the page instance
// and give it a setData that behaves like the real one.
const page = captured;
page.data = JSON.parse(JSON.stringify(captured.data));
page.setData = function (o) { Object.assign(this.data, o); };
const self = page;
page.onLoad.call(self);

const out = [];
const fail = [];
const sets = self.data.examSets || [];
out.push('exam sets built: ' + sets.length);

if (sets.length === 0) fail.push('examSets is EMPTY - the page would render a blank list');

// every set must resolve its listening record, and its readingIds must match readingCount
let noReading = 0, noListening = 0;
const countDist = {};
for (const s of sets) {
  const n = (s.readingIds || []).length;
  countDist[n] = (countDist[n] || 0) + 1;
  if (n !== s.readingCount) fail.push(s.id + ' readingIds.length ' + n + ' != readingCount ' + s.readingCount);
  if (n > 4) fail.push(s.id + ' has ' + n + ' reading ids, expected at most 4');
  if (n === 0) noReading++;
  const l = listening.find(x => x.id === s.listeningId);
  if (!l) { noListening++; fail.push(s.id + ' listeningId ' + s.listeningId + ' resolves to nothing'); continue; }
  // the listening record must actually carry answers in one of the two shapes
  const hasTop = !!(l.correctAnswers && Object.keys(l.correctAnswers).length);
  const hasSent = (l.sentences || []).some(x => x.answerKey);
  if (!hasTop && !hasSent) fail.push(s.id + ' listening record has no answers at all');
  // exam-listening.ts locates the paper by title substring; it must agree with listeningId,
  // otherwise the exam shows a DIFFERENT paper's listening than the one being graded
  const byTitle = listening.find(x => String(x.title || '').includes(s.id));
  if (!byTitle) fail.push(s.id + ' exam-listening.ts would find no listening record by title');
  else if (byTitle.id !== s.listeningId) fail.push(s.id + ' title lookup -> ' + byTitle.id + ' but listeningId is ' + s.listeningId);
  // readingCount must count only answerable records
  for (const rid of (s.readingIds || [])) {
    const p = readings.find(r => r.id === rid);
    if (!p) { fail.push(s.id + ' reading id ' + rid + ' resolves to nothing'); continue; }
    const ca = p.correctAnswers || {};
    const cn = Object.keys(ca).length;
    const ok = p.sectionType === 'A' ? (cn === 10 && /(2[6-9]|3[0-5])/.test(String(p.passage || '')))
      : p.sectionType === 'B' ? (cn === 10 && (p.questions || []).length === 10)
        : p.sectionType === 'C' ? (cn === 5 && (p.questions || []).length === 5 && (p.choices || []).length === 5)
          : false;
    if (!ok) fail.push(s.id + ' includes UNANSWERABLE reading ' + p.title + ' [' + p.sectionType + '] answers=' + cn);
  }
}
out.push('reading-count distribution: ' + Object.keys(countDist).sort().map(k => k + '篇x' + countDist[k]).join(', '));
out.push('sets with 0 answerable readings: ' + noReading);
out.push('sets whose listeningId does not resolve: ' + noListening);

// name the incomplete sets - these are data gaps, not code bugs
const partial = sets.filter(s => s.readingCount < 4).sort((a, b) => b.id.localeCompare(a.id));
out.push('');
out.push('sets with fewer than 4 answerable readings (' + partial.length + '):');
for (const s of partial) {
  const titles = s.readingIds.map(id => {
    const p = readings.find(r => r.id === id);
    return p ? p.sectionType : '?';
  }).join('');
  out.push('  ' + s.id + '  ' + s.label + '  ' + s.readingCount + ' 篇 (' + titles + ')');
}

// answer one set perfectly and require full marks
if (sets.length > 0) {
  const s = sets[0];
  studyData.readingAnswers = {};
  studyData.listeningAnswers = {};
  for (const rid of s.readingIds) {
    const p = readings.find(r => r.id === rid);
    if (!p) continue;
    const ca = p.correctAnswers || {};
    const ans = { submitted: true, blankAnswers: {}, matchAnswers: {}, cAnswers: {} };
    for (const k of Object.keys(ca)) {
      if (p.sectionType === 'A') ans.blankAnswers[k] = ca[k];
      else if (p.sectionType === 'B') ans.matchAnswers[Number(k)] = ca[k];
      else {
        const qi = Number(k), letter = ca[k];
        ans.cAnswers[qi] = ((p.choices || [])[qi] || []).find(ch => ch.startsWith(letter)) || '';
      }
    }
    studyData.readingAnswers[rid] = ans;
  }
  // listening: user answers are stored as option INDEX per question number
  const l = listening.find(x => x.id === s.listeningId);
  const LETTER_IDX = { A: 0, B: 1, C: 2, D: 3 };
  const am = {};
  for (const k of Object.keys(l.correctAnswers || {})) am[Number(k)] = l.correctAnswers[k];
  for (const sent of (l.sentences || [])) {
    const m = /^Q(\d+)\./.exec(String(sent.text || ''));
    if (m && sent.answerKey) am[Number(m[1])] = sent.answerKey;
  }
  const lans = { submitted: true };
  for (const k of Object.keys(am)) lans[Number(k)] = LETTER_IDX[am[k]];
  studyData.listeningAnswers[s.listeningId] = lans;

  // recalcProgress / submitExam both bail out early unless a set is selected
  self.data.currentSet = s;
  self.data.phase = 'exam';

  page.recalcProgress.call(self);
  const d = self.data;
  out.push('');
  out.push('set ' + s.id + ' (' + s.label + ') answered perfectly:');
  out.push('  reading  ' + d.readingDone + '/' + d.readingTotal);
  out.push('  listening ' + d.listeningDone + '/' + d.listeningTotal);
  if (d.readingTotal === 0) fail.push(s.id + ' readingTotal is 0');
  if (d.listeningTotal === 0) fail.push(s.id + ' listeningTotal is 0 (answer shape not understood)');
  if (d.readingDone !== d.readingTotal) fail.push(s.id + ' reading ' + d.readingDone + '/' + d.readingTotal + ' - not full marks when answered correctly');
  if (d.listeningDone !== d.listeningTotal) fail.push(s.id + ' listening ' + d.listeningDone + '/' + d.listeningTotal + ' - not full marks when answered correctly');

  // submitExam grades the same way; compare totals
  page.submitExam.call(self);
  out.push('  after submitExam: reading ' + self.data.readingScore + '/' + self.data.readingTotalScore +
    '  listening ' + self.data.listeningScore + '/' + self.data.listeningTotalScore);
  if (self.data.listeningTotalScore !== d.listeningTotal) fail.push(s.id + ' submitExam listeningTotal ' + self.data.listeningTotalScore + ' != recalcProgress ' + d.listeningTotal);
  if (self.data.listeningScore !== self.data.listeningTotalScore) fail.push(s.id + ' submitExam listening not full marks');
  if (self.data.readingScore !== self.data.readingTotalScore) fail.push(s.id + ' submitExam reading not full marks');
}

out.push('');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);

fs.writeFileSync(path.join(root, 'tmp', 'verify_exam.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_exam.txt   failures=' + fail.length);
