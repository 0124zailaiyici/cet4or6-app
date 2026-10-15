// End-to-end check of the rebuilt reading data through the REAL reading page logic.
//
// Loads packageReading/pages/reading/reading.ts with a stubbed module loader, then for
// every record: answer everything correctly and require buildResult() to score full
// marks. That is the exact path a user takes, so a missing/misaligned answer key or a
// passage whose blanks don't tokenize shows up as a wrong verdict.
//
// Exit code is 0 even when records fail - read the "FAILURES IN REBUILT SETS" line in
// tmp/verify_reading.txt. Failures in "legacy skipped sets" are expected: those are the
// 9 sets guojiya 404s on, whose unusable records reading.ts hides via isAnswerable().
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

function loadPage(tsPath, requireMap) {
  const src = fs.readFileSync(tsPath, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  let captured = null;
  const req = (spec) => {
    for (const k of Object.keys(requireMap)) if (spec.endsWith(k)) return requireMap[k];
    throw new Error('unmapped require: ' + spec);
  };
  const wx = {
    getStorageSync: () => undefined, setStorageSync: () => {}, removeStorageSync: () => {},
    showToast: () => {}, showModal: () => {}, navigateTo: () => {}, navigateBack: () => {},
    switchTab: () => {}, createSelectorQuery: () => ({ select: () => ({ boundingClientRect: () => ({ exec: () => {} }) }), exec: () => {} }),
    getSystemInfoSync: () => ({ statusBarHeight: 20 }), onThemeChange: () => {},
  };
  const getApp = () => ({ globalData: { studyData: { readingAnswers: {}, checkInDates: [] }, darkMode: false } });
  new Function('require', 'module', 'exports', 'Page', 'wx', 'getApp', js)(
    req, { exports: {} }, {}, c => { captured = c }, wx, getApp);
  return captured;
}

const readings = loadDefault(path.join(root, 'miniprogram/packageReading/data/readings.ts'));
const annotations = loadDefault(path.join(root, 'miniprogram/packageReading/pages/reading/reading_annotations.ts'));
const readingsIndex = loadDefault(path.join(root, 'miniprogram/data/readings_index.ts'));
// the page now imports the shared stats helpers instead of defining isAnswerable inline
const statsUtil = loadDefault(path.join(root, 'miniprogram/utils/stats.ts'));

const page = loadPage(path.join(root, 'miniprogram/packageReading/pages/reading/reading.ts'), {
  'data/readings': readings,
  './reading_annotations': annotations,
  'utils/theme': { applyTheme: () => {}, getDarkMode: () => false },
  'utils/checkin': { doCheckIn: () => {} },
  'utils/stats': statsUtil,
});

// sets with no authoritative source on guojiya (HTTP 404) - deliberately left untouched
const SKIPPED = new Set(['2015061', '2015062', '2015063', '2015121', '2015122', '2015123', '2016063', '2021123', '2024123']);
const setOf = t => (String(t).match(/(20\d{5})/) || [])[1] || '?';
const rebuiltFail = [], legacyFail = [];
const note = (title, msg) => {
  const line = title + ' ' + msg;
  if (SKIPPED.has(setOf(title))) legacyFail.push(line); else rebuiltFail.push(line);
};

const byType = { A: 0, B: 0, C: 0 };
let blankTotal = 0, rebuiltCount = 0, legacyCount = 0;

for (const r of readings) {
  byType[r.sectionType] = (byType[r.sectionType] || 0) + 1;
  if (SKIPPED.has(setOf(r.title))) legacyCount++; else rebuiltCount++;
  const ca = r.correctAnswers || {};
  const expect = r.sectionType === 'A' ? 10 : r.sectionType === 'B' ? 10 : 5;

  // answer everything correctly, exactly as the UI stores it
  const data = { current: r, blankAnswers: {}, matchAnswers: {}, cAnswers: {} };
  for (let i = 0; i < expect; i++) {
    const k = String(i);
    if (r.sectionType === 'A') data.blankAnswers[String(26 + i)] = ca[String(26 + i)];
    else if (r.sectionType === 'B') data.matchAnswers[i] = ca[k];
    else data.cAnswers[i] = ca[k];
  }
  const self = { data, setData() {} };

  let miss, res;
  try {
    miss = page.getMissingCount.call(self);
    res = page.buildResult.call(self);
  } catch (e) {
    note(r.title, '[' + r.id + '] THREW ' + e.message);
    continue;
  }

  if (miss.total !== expect) note(r.title, '[' + r.id + '] getMissingCount.total=' + miss.total + ' expected ' + expect);
  if (res.length !== expect) note(r.title, '[' + r.id + '] buildResult rows=' + res.length + ' expected ' + expect);
  const wrong = res.filter(x => !x.isCorrect);
  if (wrong.length) note(r.title, '[' + r.id + '] ' + wrong.length + '/' + res.length + ' rows judged WRONG when answered correctly (first: ' + wrong[0].label + ' user=' + wrong[0].userAnswer + ' correct=' + wrong[0].correctAnswer + ')');

  // passage must actually tokenize into the blanks / paragraphs the UI needs
  if (r.sectionType === 'A') {
    // must match the page's buildPageSegments regex (26-35 only)
    const blanks = [...String(r.passage).matchAll(/\b(2[6-9]|3[0-5])\b/g)].map(m => m[1]);
    const uniq = [...new Set(blanks)];
    blankTotal += uniq.length;
    if (uniq.length !== 10) note(r.title, '[' + r.id + '] passage has ' + uniq.length + ' blank markers, expected 10');
    if ((r.options || []).length < 10) note(r.title, '[' + r.id + '] only ' + (r.options || []).length + ' bank words');
  }
  if (r.sectionType === 'B') {
    const paras = page.formatBPassage.call(self, r.passage);
    const letters = new Set(paras.map(p => p.charAt(0)));
    for (const k of Object.keys(ca)) {
      if (!letters.has(ca[k])) note(r.title, '[' + r.id + '] answer ' + ca[k] + ' has no matching paragraph (paras=' + paras.length + ' first letters ' + [...letters].join('') + ')');
    }
    if (paras.length < 8) note(r.title, '[' + r.id + '] formatBPassage produced only ' + paras.length + ' paragraphs');
  }
  if (r.sectionType === 'C') {
    if (!r.choices || r.choices.length !== 5) note(r.title, '[' + r.id + '] choices=' + (r.choices || []).length);
    else for (let i = 0; i < 5; i++) if ((r.choices[i] || []).length !== 4) note(r.title, '[' + r.id + '] choice row ' + i + ' has ' + (r.choices[i] || []).length + ' options');
  }
}

// readings_index must agree with the subpackage records (statistics/profile depend on it)
const idxById = new Map(readingsIndex.map(r => [r.id, r]));
let idxMismatch = 0;
for (const r of readings) {
  const i = idxById.get(r.id);
  if (!i) { note(r.title, 'readings_index missing id ' + r.id); continue; }
  if (JSON.stringify(i.correctAnswers) !== JSON.stringify(r.correctAnswers)) { idxMismatch++; note(r.title, 'readings_index correctAnswers differ'); }
}
if (readingsIndex.length !== readings.length) note('readings_index', 'has ' + readingsIndex.length + ' records, readings has ' + readings.length);

// vocab_extracted integrity
const vocabMod = (() => {
  const src = fs.readFileSync(path.join(root, 'miniprogram/data/vocab_extracted.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports;
})();
const vocab = vocabMod.default, SOURCES = vocabMod.VOCAB_SOURCES;
let vocabBad = 0;
for (const row of vocab) {
  const w = row[0], si = row[3], ctx = row[4];
  if (!w || !ctx || si < 0 || si >= SOURCES.length) vocabBad++;
}
if (vocabBad) note('vocab_extracted', vocabBad + ' rows malformed');

const out = [];
out.push('records: ' + readings.length + '   rebuilt=' + rebuiltCount + '  legacy(skipped sets)=' + legacyCount);
out.push('by section:  A=' + byType.A + '  B=' + byType.B + '  C=' + byType.C);
out.push('blank markers found across section-A passages: ' + blankTotal);
out.push('annotation ids still present in readings: ' + Object.keys(annotations).filter(k => readings.some(r => String(r.id) === String(k))).length + '/' + Object.keys(annotations).length);
out.push('readings_index records: ' + readingsIndex.length + '   answer mismatches: ' + idxMismatch);
out.push('vocab rows: ' + vocab.length + '   sources: ' + SOURCES.length + '   malformed: ' + vocabBad);
out.push('');
out.push('=== FAILURES IN REBUILT SETS: ' + rebuiltFail.length + ' ===');
for (const f of rebuiltFail.slice(0, 40)) out.push('  ' + f);
out.push('');
out.push('=== FAILURES IN LEGACY SKIPPED SETS: ' + legacyFail.length + ' ===');
for (const f of legacyFail.slice(0, 20)) out.push('  ' + f);
if (legacyFail.length > 20) out.push('  ... +' + (legacyFail.length - 20) + ' more');

fs.writeFileSync(path.join(root, 'tmp', 'verify_reading.txt'), out.join('\n'), 'utf8');
console.log('rebuilt failures=' + rebuiltFail.length + '   legacy failures=' + legacyFail.length);
