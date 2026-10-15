// Rebuild miniprogram/packageReading/data/readings.ts from guojiya Part III (Reading Comprehension).
//
// Source: https://www.guojiya.cn/exam/cet4_YYYY_MM_N/answers  (the /reading sub-path 404s)
// One page carries all three sections' passages, questions, options and answers.
//
// Per-section data conventions enforced by packageReading/pages/reading/reading.ts:
//   A: correctAnswers keyed by blank number "26".."35", value = the WORD text.
//      passage must contain bare two-digit blank numbers; buildPageSegments only accepts
//      26-35 (/\b(2[6-9]|3[0-5])\b/), so stray numbers like "50%" in the text are safe.
//      options = the word bank, in A..O letter order.
//   B: correctAnswers keyed by 0-based statement index "0".."9", value = paragraph LETTER.
//      passage = all lettered paragraphs concatenated, each starting "X）" (formatBPassage splits on (?=[A-Z][\)）])).
//      questions = 10 statements prefixed "36. ".., options = [], choices = [].
//      Paragraph labels are NOT always A..N - 2020122/2020123/2023122 use A..P (16 paras),
//      so labels are collected A..Z and trimmed to the contiguous run starting at A.
//   C: correctAnswers keyed by 0-based question index "0".."4", value = option LETTER.
//      questions = 5 questions prefixed "46. ".., choices = [ [ "A) ..", "B) ..", "C) ..", "D) .." ], .. ]
//
// Answers are keyed through the QUESTION NUMBER (not arrival order), so one missing answer
// line cannot shift every later answer.
//
// Existing record ids are preserved (reading_annotations.ts is keyed by id, and study
// progress is persisted per id). Missing records are appended with fresh ids.
//
// Usage:  node tools/read_rebuild.js           (dry run, writes tmp/read_rebuild.txt)
//         node tools/read_rebuild.js --write   (rewrites miniprogram/packageReading/data/readings.ts)
//
// After --write you MUST re-run tools/gen_main_index.js (main package reads readings_index.ts)
// and tools/verify_reading.js (answers every rebuilt record correctly through the real page logic).

const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
const WRITE = process.argv.includes('--write');
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });

function load(name) {
  const src = fs.readFileSync(path.join(root, 'miniprogram/packageReading/data/' + name + '.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default || mod.exports;
}
function dec(b) {
  const u = new TextDecoder('utf-8', { fatal: false }).decode(b);
  if ((u.match(/\uFFFD/g) || []).length > 20) { try { const g = new TextDecoder('gbk').decode(b); if ((g.match(/\uFFFD/g) || []).length < (u.match(/\uFFFD/g) || []).length) return g; } catch (e) {} }
  return u;
}
const st = h => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchLines(slug) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch('https://www.guojiya.cn/exam/' + slug + '/answers', { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (r.status !== 200) return { status: r.status, lines: null };
      const t = st(dec(await r.arrayBuffer()));
      return { status: 200, lines: t.split(/\r?\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean) };
    } catch (e) {
      if (attempt === 2) return { status: -1, lines: null, err: e.message };
      await sleep(600);
    }
  }
}

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const isSkip = l => /^(?:[\u2713\u2717\u221A\u00D7\uFF03]?\s*)?(?:未作答|未做答)$/.test(l) || /^正确答案\s*[:：]/.test(l);

// ---------- Section A ----------
function parseA(reg) {
  const iYuan = reg.indexOf('\u539F\u6587');
  const iTi = reg.indexOf('\u9898\u76EE', iYuan < 0 ? 0 : iYuan);
  if (iYuan < 0 || iTi < 0) return null;
  const body = reg.slice(iYuan + 1, iTi)
    .filter(l => !/^Questions\s*_{2,}/i.test(l))
    .join(' ');
  // "__26__" / "___26___" -> "26" so buildPageSegments' /\b(\d{2})\b/g finds the blanks.
  const passage = clean(body.replace(/_{2,}\s*(\d{2})\s*_{2,}/g, ' $1 '));
  const blanks = [...passage.matchAll(/\b(\d{2})\b/g)].map(m => m[1]);
  const uniq = [...new Set(blanks)];
  const expect = [];
  for (let n = 26; n <= 35; n++) expect.push(String(n));
  const missingBlanks = expect.filter(n => !uniq.includes(n));

  const iBank = reg.findIndex(l => /^Word Bank$/i.test(l));
  let options = [];
  if (iBank >= 0) {
    const line = reg[iBank + 1] || '';
    const marks = [...line.matchAll(/(?:^|\s)([A-O])\)\s*/g)];
    for (let i = 0; i < marks.length; i++) {
      const start = marks[i].index + marks[i][0].indexOf(marks[i][1]) + 2;
      const end = i + 1 < marks.length ? marks[i + 1].index + marks[i + 1][0].indexOf(marks[i + 1][1]) : line.length;
      options.push({ letter: marks[i][1], word: clean(line.slice(start, end)) });
    }
  }
  const bankMap = {};
  for (const o of options) bankMap[o.letter] = o.word;

  const iAns = reg.findIndex(l => /^\u7B54\u6848\u4E0E\u89E3\u6790$/.test(l));
  const answers = {};
  if (iAns >= 0) {
    for (let i = iAns; i < reg.length; i++) {
      const m = /^(\d{2})\.\s*/.exec(reg[i]);
      if (!m) continue;
      const nxt = reg[i + 1] || '';
      const a = /^正确答案\s*[:：]\s*([A-O])\s*$/.exec(nxt);
      if (a) answers[m[1]] = a[1];
    }
  }
  const correctAnswers = {};
  const unresolved = [];
  for (const n of Object.keys(answers)) {
    const w = bankMap[answers[n]];
    if (w) correctAnswers[n] = w; else unresolved.push(n + '->' + answers[n]);
  }
  return { passage, options: options.map(o => o.word), bankLetters: options.map(o => o.letter), correctAnswers, missingBlanks, unresolved, nBlanks: Object.keys(correctAnswers).length };
}

// ---------- Section B ----------
function parseB(reg) {
  const iYuan = reg.indexOf('\u539F\u6587');
  const iTi = reg.indexOf('\u9898\u76EE', iYuan < 0 ? 0 : iYuan);
  if (iYuan < 0 || iTi < 0) return null;
  const body = reg.slice(iYuan + 1, iTi);
  // Paragraph labels run A..P on some papers (not just A..N), so accept A-Z and then
  // keep only the contiguous run starting at A - that rejects stray "X) ..." lines.
  const cand = body.filter(l => /^[A-Z]\)\s/.test(l));
  const paras = [];
  let next = 'A';
  for (const l of cand) {
    if (l[0] === next) { paras.push(l); next = String.fromCharCode(next.charCodeAt(0) + 1); }
  }
  const title = body.length && !/^[A-Z]\)/.test(body[0]) ? body[0] : '';
  const passage = paras.map(l => l.replace(/^([A-Z])\)\s*/, '$1\uFF09 ')).join(' ').trim();
  const letters = paras.map(l => l[0]);

  const stmts = [];
  const ansByNum = {};
  let curNum = null;
  for (let i = iTi; i < reg.length; i++) {
    const m = /^(\d{2})\.\s+(.*)$/.exec(reg[i]);
    if (m) {
      const text = m[2].replace(/\s*\u9009\u62E9\s*(?:[A-Z]\s*)+$/, '').trim();
      if (text) { stmts.push({ num: m[1], text }); curNum = m[1]; }
      continue;
    }
    const a = /^正确答案\s*[:：]\s*([A-Z])\s*$/.exec(reg[i]);
    if (a && curNum) ansByNum[curNum] = a[1];
  }
  // Key by 0-based index (what reading.ts reads via ca[String(i)]), but resolve the
  // letter through the statement NUMBER so a missing answer line cannot shift the rest.
  const correctAnswers = {};
  const unaligned = [];
  for (let i = 0; i < stmts.length; i++) {
    const n = String(36 + i);
    if (ansByNum[n]) correctAnswers[String(i)] = ansByNum[n];
    else unaligned.push(n);
  }
  const outOfRange = Object.keys(correctAnswers).filter(k => !letters.includes(correctAnswers[k])).map(k => (36 + Number(k)) + '->' + correctAnswers[k]);
  return {
    title, passage, letters,
    questions: stmts.map(s => s.num + '. ' + s.text),
    options: [], choices: [],
    correctAnswers, unaligned, outOfRange,
    nStmts: stmts.length, nAns: Object.keys(correctAnswers).length
  };
}

// ---------- Section C ----------
function parseCOptions(line) {
  const marks = [...line.matchAll(/(?:^|\s)([A-D])\)\s*/g)];
  if (marks.length < 4) return null;
  const segs = [];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index + marks[i][0].indexOf(marks[i][1]) + 2;
    const end = i + 1 < marks.length ? marks[i + 1].index + marks[i + 1][0].indexOf(marks[i + 1][1]) : line.length;
    segs.push({ letter: marks[i][1], raw: line.slice(start, end) });
  }
  if (segs.length !== 4 || segs.map(s => s.letter).join('') !== 'ABCD') return null;
  let correct = -1;
  const out = segs.map((s, i) => {
    const hit = /\u6B63\u786E\u7B54\u6848/.test(s.raw);
    if (hit) correct = i;
    return s.letter + ') ' + clean(s.raw.replace(/\s*\S?\s*\u6B63\u786E\u7B54\u6848\s*/g, ' '));
  });
  return { options: out, correct };
}

function parseC(reg) {
  const starts = [];
  for (let i = 0; i < reg.length; i++) if (/^Passage\s+(One|Two)\s*$/i.test(reg[i])) starts.push(i);
  const passages = [];
  for (let p = 0; p < starts.length; p++) {
    const seg = reg.slice(starts[p], p + 1 < starts.length ? starts[p + 1] : reg.length);
    const iYuan = seg.indexOf('\u539F\u6587');
    const iTi = seg.indexOf('\u9898\u76EE', iYuan < 0 ? 0 : iYuan);
    if (iYuan < 0 || iTi < 0) continue;
    const passage = clean(seg.slice(iYuan + 1, iTi).join(' '));
    const questions = [], choices = [], correctAnswers = {};
    let qi = 0;
    for (let i = iTi; i < seg.length; i++) {
      const m = /^(\d{2})\.\s+(.*)$/.exec(seg[i]);
      if (!m) continue;
      const qtext = clean(m[2]);
      if (!qtext || isSkip(seg[i])) continue;
      let opt = null;
      for (let j = i + 1; j < Math.min(seg.length, i + 6); j++) {
        if (/^(\d{2})\.\s+/.test(seg[j])) break;
        const o = parseCOptions(seg[j]);
        if (o) { opt = o; break; }
      }
      if (!opt) continue;
      questions.push(m[1] + '. ' + qtext);
      choices.push(opt.options);
      if (opt.correct >= 0) correctAnswers[String(qi)] = 'ABCD'[opt.correct];
      qi++;
    }
    passages.push({ passage, questions, choices, correctAnswers });
  }
  return passages;
}

// ---------- driver ----------
(async () => {
  const readings = load('readings');
  const bySet = new Map();
  for (const r of readings) {
    const m = String(r.title || '').match(/(20\d{5})/);
    if (!m) continue;
    if (!bySet.has(m[1])) bySet.set(m[1], []);
    bySet.get(m[1]).push(r);
  }
  const sets = [...bySet.keys()].sort();
  const out = [];
  out.push('existing records: ' + readings.length + '   sets: ' + sets.length);
  out.push('');

  let maxId = 0;
  for (const r of readings) maxId = Math.max(maxId, Number(r.id) || 0);
  let nextId = maxId + 1;

  const result = readings.slice();
  const indexById = new Map(result.map((r, i) => [r.id, i]));

  const rows = [];
  let touched = 0, created = 0, skippedSets = [];
  const bigWarn = [];

  for (const s of sets) {
    const slug = 'cet4_' + s.slice(0, 4) + '_' + s.slice(4, 6) + '_' + s.slice(6);
    const recs = bySet.get(s);
    const byType = { A: [], B: [], C: [] };
    for (const r of recs.slice().sort((a, b) => Number(a.id) - Number(b.id))) if (byType[r.sectionType]) byType[r.sectionType].push(r);

    const { status, lines } = await fetchLines(slug);
    if (!lines) { rows.push(s.padEnd(9) + ' HTTP ' + status + '  -> SKIP (no source)'); skippedSets.push(s); continue; }
    const i3 = lines.findIndex(l => /^Part\s*III/i.test(l));
    const i4 = lines.findIndex((l, i) => i > i3 && /^Part\s*IV/i.test(l));
    if (i3 < 0) { rows.push(s.padEnd(9) + ' no Part III -> SKIP'); skippedSets.push(s); continue; }
    const reg = lines.slice(i3, i4 < 0 ? lines.length : i4);

    const iA = reg.findIndex(l => /^Section\s*A\s*$/i.test(l));
    const iB = reg.findIndex(l => /^Section\s*B\s*$/i.test(l));
    const iC = reg.findIndex(l => /^Section\s*C\s*$/i.test(l));
    const A = iA >= 0 ? parseA(reg.slice(iA, iB > iA ? iB : reg.length)) : null;
    const B = iB >= 0 ? parseB(reg.slice(iB, iC > iB ? iC : reg.length)) : null;
    const C = iC >= 0 ? parseC(reg.slice(iC)) : [];

    const note = [];
    // --- A ---
    if (A && A.passage && A.nBlanks >= 8) {
      const rec = byType.A[0];
      const obj = {
        id: rec ? rec.id : nextId++,
        title: rec ? rec.title : '\u9009\u8BCD\u586B\u7A7A ' + s,
        sectionType: 'A',
        passage: A.passage,
        questions: [],
        options: A.options,
        correctAnswers: A.correctAnswers
      };
      if (rec) { result[indexById.get(rec.id)] = obj; } else { result.push(obj); indexById.set(obj.id, result.length - 1); created++; }
      touched++;
      note.push('A ok blanks=' + A.nBlanks + ' opts=' + A.options.length + (A.missingBlanks.length ? ' MISSING_BLANK:' + A.missingBlanks.join(',') : '') + (A.unresolved.length ? ' UNRESOLVED:' + A.unresolved.join(',') : ''));
      if (A.options.length < 15) bigWarn.push(s + ' bank has ' + A.options.length + ' words (letters ' + A.bankLetters.join('') + ')');
    } else note.push('A FAIL');

    // --- B ---
    if (B && B.passage && B.nStmts === 10) {
      const rec = byType.B[0];
      const obj = {
        id: rec ? rec.id : nextId++,
        title: rec ? rec.title : '\u957F\u7BC7\u9605\u8BFB\u5339\u914D ' + s,
        sectionType: 'B',
        passage: B.passage,
        questions: B.questions,
        options: [],
        choices: [],
        correctAnswers: B.correctAnswers
      };
      if (rec) { result[indexById.get(rec.id)] = obj; } else { result.push(obj); indexById.set(obj.id, result.length - 1); created++; }
      touched++;
      note.push('B ok paras=' + B.letters.length + ' (' + B.letters[0] + '-' + B.letters[B.letters.length - 1] + ') stmts=' + B.nStmts + ' ans=' + B.nAns + (B.unaligned.length ? ' NO_ANSWER_FOR:' + B.unaligned.join(',') : '') + (B.outOfRange.length ? ' ANSWER_OUT_OF_RANGE:' + B.outOfRange.join(',') : ''));
    } else note.push('B FAIL ' + (B ? 'paras=' + B.letters.length + ' stmts=' + B.nStmts : 'none'));

    // --- C ---
    if (C.length > 0) {
      const cs = C.filter(p => p.questions.length === 5 && Object.keys(p.correctAnswers).length === 5);
      for (let k = 0; k < cs.length; k++) {
        const p = cs[k];
        const rec = byType.C[k];
        const obj = {
          id: rec ? rec.id : nextId++,
          title: rec ? rec.title : '\u4ED4\u7EC6\u9605\u8BFB ' + s + ' \u7B2C' + (k === 0 ? '\u4E00' : '\u4E8C') + '\u7BC7',
          sectionType: 'C',
          passage: p.passage,
          questions: p.questions,
          options: [],
          choices: p.choices,
          correctAnswers: p.correctAnswers
        };
        if (rec) { result[indexById.get(rec.id)] = obj; } else { result.push(obj); indexById.set(obj.id, result.length - 1); created++; }
        touched++;
      }
      note.push('C ok passages=' + cs.length + ' (parsed ' + C.length + ')');
      if (cs.length < 2) bigWarn.push(s + ' only ' + cs.length + ' usable section-C passage(s)');
    } else note.push('C FAIL');
    rows.push(s.padEnd(9) + ' ' + note.join('  |  '));
    await sleep(150);
  }

  const body = JSON.stringify(result, null, 2);
  const text = 'const readingsData = ' + body + '\nexport default readingsData\n';

  out.push('set       parse result');
  out.push(...rows);
  out.push('');
  out.push('sets skipped (no Part III source): ' + skippedSets.length + '  ' + skippedSets.join(' '));
  out.push('records rewritten/updated: ' + touched + '   newly created: ' + created);
  out.push('records before: ' + readings.length + '   after: ' + result.length);
  out.push('');
  out.push('projected readings.ts bytes: ' + Buffer.byteLength(text, 'utf8') + '  (' + (Buffer.byteLength(text, 'utf8') / 1024).toFixed(0) + ' KB)');
  const cur = fs.statSync(path.join(root, 'miniprogram/packageReading/data/readings.ts')).size;
  out.push('current   readings.ts bytes: ' + cur);
  const delta = Buffer.byteLength(text, 'utf8') - cur;
  out.push('delta: ' + (delta >= 0 ? '+' : '') + delta + ' bytes  (' + (delta / 1024).toFixed(0) + ' KB)');
  out.push('projected main package: 1873 + ' + (delta / 1024).toFixed(0) + ' = ' + (1873 + delta / 1024).toFixed(0) + ' KB / 2048 KB');
  out.push('');
  out.push('warnings (' + bigWarn.length + '):');
  for (const w of bigWarn) out.push('  ' + w);

  fs.writeFileSync(path.join(root, 'tmp', 'read_rebuild.txt'), out.join('\n'), 'utf8');
  fs.writeFileSync(path.join(root, 'tmp', 'readings_new.json'), JSON.stringify(result), 'utf8');

  if (WRITE) {
    fs.writeFileSync(path.join(root, 'miniprogram/packageReading/data/readings.ts'), text, 'utf8');
    console.log('WROTE miniprogram/packageReading/data/readings.ts  bytes=' + Buffer.byteLength(text, 'utf8'));
  } else {
    console.log('dry run -> tmp/read_rebuild.txt');
  }
})();
