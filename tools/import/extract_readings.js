const fs = require('fs');
const EXAM_DIR = 'tools/import/corpus/exam';
const KEY_DIR = 'tools/import/corpus/key';
const DATA_DIR = 'miniprogram/packageReading/data';
const readingsPath = DATA_DIR + '/readings.ts';

// Parse existing readings to find max ID
let existingText = fs.readFileSync(readingsPath, 'utf8');
let existingEntries = [];
try {
  const start = existingText.indexOf('['), end = existingText.lastIndexOf(']');
  let json = existingText.slice(start, end + 1).replace(/,(\s*[\]}])/g, '$1');
  existingEntries = new Function('return ' + json)();
  if (!Array.isArray(existingEntries)) existingEntries = [];
} catch(e) { console.log('Parse existing readings error:', e.message); }

let maxId = existingEntries.reduce((m, e) => Math.max(m, e.id || 0), 1779441900000);
const existingTitles = new Set(existingEntries.map(e => e.title));
console.log('Existing entries:', existingEntries.length, 'max ID:', maxId);

const examFiles = fs.readdirSync(EXAM_DIR).filter(f => f.endsWith('.md'));
const keyFiles = fs.readdirSync(KEY_DIR).filter(f => f.endsWith('.md'));
const newEntries = [];

function findKey(y, mo, s) {
  const cand = keyFiles.filter(f => f.includes(y) && f.includes(mo));
  const sn = parseInt(s);
  let exact = cand.filter(f => f.includes('\u7b2c' + sn + '\u5957') || f.includes('\u5377' + sn) || f.includes('\uff08' + sn + '\uff09'));
  if (exact.length > 0) return fs.readFileSync(KEY_DIR + '/' + exact[0], 'utf8');
  if (sn === 1) {
    const ns = cand.filter(f => !f.match(/[\u7b2c\u5377\uff08(][2-9][\u5957\u5377\uff09)]/));
    if (ns.length > 0) return fs.readFileSync(KEY_DIR + '/' + ns[0], 'utf8');
  }
  return cand.length > 0 ? fs.readFileSync(KEY_DIR + '/' + cand[0], 'utf8') : '';
}

// Extract reading answers from key text
function extractRA(keyText, section) {
  const ans = {};
  const lines = keyText.split('\n');
  let inReading = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.includes('Part III') || l.includes('Reading')) inReading = true;
    if (inReading && l.includes('Part IV')) break;
    if (!inReading) continue;
    // Compact format: "26:35:migrated..." or "36:45:IG..."
    const cm = l.match(/(2[6-9]|3[0-5]|3[6-9]|4[0-5]|4[6-9]|5[0-5])\s*[:：]\s*(\d+)\s*[:：]\s*([A-Za-z].+)/);
    if (cm) {
      const s = parseInt(cm[1]), e = parseInt(cm[2]), chars = cm[3].replace(/\s/g, '');
      if (section === 'A' && s >= 26 && e <= 35 && e - s + 1 <= chars.length) {
        for (let j = 0; j <= e - s; j++) ans[(s + j).toString()] = chars[j];
        continue;
      }
    }
  }
  if (Object.keys(ans).length > 0) return ans;

  // Line by line
  const range = { A: [26, 35], B: [36, 45], C: [46, 55] }[section] || [26, 55];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    let m = l.match(/^#?\s*(\d+)\s*[.．）]\s*([A-Za-z])\s*(?:$|[#【])/);
    if (m) { const n = parseInt(m[1]); if (n >= range[0] && n <= range[1]) ans[n.toString()] = m[2]; }
  }
  return ans;
}

// Process each exam file
for (const ef of examFiles) {
  const m = ef.match(/(\d{4})[年.](\d{1,2})[月]?.+?[第卷](\d+)[套卷]/);
  if (!m) continue;
  const y = m[1], mo = m[2].padStart(2, '0'), s = m[3];
  const prefix = y + mo + s;
  const label = y + '.' + mo + '\u7b2c' + s + '\u5957';
  
  const examText = fs.readFileSync(EXAM_DIR + '/' + ef, 'utf8');
  const keyText = findKey(y, mo, s);

  // Split into sections
  const secAIdx = examText.indexOf('Section A');
  const secBIdx = examText.indexOf('Section B');
  const secCIdx = examText.indexOf('Section C');
  
  if (secAIdx === -1 || secBIdx === -1) continue;

  // Extract Section A (选词填空)
  const secAText = examText.slice(secAIdx, secBIdx);
  const aPassage = secAText.split('\n').filter(l => l.trim() && !l.match(/^#/) && !l.match(/^Directions/i) && !l.match(/Questions?\s*\d+/i) && !l.match(/^[A-Z]\)/) && l.trim().length > 20).join('\n').trim();
  
  // Extract word options (15 words from A-O table)
  const aOpts = [];
  const optLines = secAText.split('\n');
  for (const ol of optLines) {
    const om = ol.match(/[A-Z]\)\s*(\S+)/);
    if (om && !aOpts.includes(om[1]) && om[1].length > 1) aOpts.push(om[1]);
  }

  // Extract Section B (段落匹配)
  const secBText = examText.slice(secBIdx, secCIdx > 0 ? secCIdx : examText.length);
  const bLines = secBText.split('\n');
  let bPassage = '';
  let bQuestions = [];
  let inBPara = false;
  for (const bl of bLines) {
    const t = bl.trim();
    if (t.match(/^[A-Z]\)/)) inBPara = true;
    if (inBPara && t.match(/^\d+\.\s/)) { bQuestions.push(t); continue; }
    if (inBPara && !t.match(/^[A-Z]\)/) && t.length > 0 && !t.match(/^#/) && !t.match(/^Directions/i)) { }
    if (inBPara && t.length > 0 && !t.match(/^#/) && !t.match(/^Directions/i)) bPassage += t + '\n';
  }

  // Section C (仔细阅读) - two passages
  const secCText = examText.slice(secCIdx > 0 ? secCIdx : examText.length);
  const cPassages = secCText.split(/# Passage/).filter(p => p.trim().length > 100);
  
  // Create entries
  const secAAnswers = extractRA(keyText, 'A');
  if (aPassage.length > 50 && aOpts.length >= 10) {
    const titleA = '选词填空 ' + prefix;
    if (!existingTitles.has(titleA)) {
      newEntries.push({ id: ++maxId, title: titleA, sectionType: 'A', passage: aPassage, questions: [], options: aOpts, correctAnswers: secAAnswers });
    }
  }

  const secBAnswers = extractRA(keyText, 'B');
  // Re-index Section B answers: key by 0-based index
  const bAnswersIdx = {};
  for (let i = 36; i <= 45; i++) {
    if (secBAnswers[i.toString()]) bAnswersIdx[(i - 36).toString()] = secBAnswers[i.toString()];
  }
  if (bPassage.length > 100 && bQuestions.length >= 5) {
    const titleB = '长篇阅读匹配 ' + prefix;
    if (!existingTitles.has(titleB)) {
      const qs = bQuestions.map(q => q.replace(/^\d+\.\s*/, '').trim()).filter(q => q.length > 5);
      newEntries.push({ id: ++maxId, title: titleB, sectionType: 'B', passage: bPassage, questions: qs, options: [], choices: [], correctAnswers: bAnswersIdx });
    }
  }

  const secCAnswers = extractRA(keyText, 'C');
  cPassages.slice(0, 2).forEach((cp, ci) => {
    const lines = cp.split('\n').filter(l => l.trim());
    // Find passage text (between "Questions" line and first question number)
    let pText = '';
    let startIdx = lines.findIndex(l => l.match(/Questions?\s*\d+/));
    let endIdx = lines.findIndex((l, i) => i > startIdx && l.match(/^\d+\.\s+/));
    if (startIdx >= 0 && endIdx > startIdx) {
      pText = lines.slice(startIdx + 1, endIdx).filter(l => l.length > 20 && !l.match(/^#/) && !l.match(/^Directions/i)).join('\n').slice(0, 3000);
    }
    // Extract questions with choices
    const questions = [];
    const choices = [];
    let curChoices = [];
    for (const l of lines) {
      const qm = l.match(/^(\d+)\.\s+(.+)/);
      if (qm) {
        if (curChoices.length >= 4) choices.push(curChoices);
        curChoices = [];
        const qn = parseInt(qm[1]);
        if (qn >= 46 && qn <= 55) questions.push(qm[2]);
      } else if (l.match(/^[A-D]\)/)) {
        curChoices.push(l);
      } else if (curChoices.length > 0 && l.match(/^[A-D]/)) {
        curChoices.push(l);
      }
    }
    if (curChoices.length >= 4) choices.push(curChoices);
    
    // Re-index Section C answers: key by 0-based index
    const cAnswersIdx = {};
    if (ci === 0) {
      const qNums = [46, 47, 48, 49, 50];
      qNums.forEach((qn, idx) => { if (secCAnswers[qn.toString()]) cAnswersIdx[idx.toString()] = secCAnswers[qn.toString()]; });
    } else {
      const qNums = [51, 52, 53, 54, 55];
      qNums.forEach((qn, idx) => { if (secCAnswers[qn.toString()]) cAnswersIdx[idx.toString()] = secCAnswers[qn.toString()]; });
    }
    
    if (pText.length > 100) {
      const titleC = '仔细阅读 ' + prefix + ' 第' + (ci + 1) + '篇';
      if (!existingTitles.has(titleC)) {
        newEntries.push({ id: ++maxId, title: titleC, sectionType: 'C', passage: pText, questions: questions.slice(0, 5), options: [], choices: choices.slice(0, 5), correctAnswers: cAnswersIdx });
      }
    }
  });

  console.log(label + ': ' + (aPassage.length > 50 ? 'A' : '') + (bPassage.length > 100 ? 'B' : '') + (cPassages.length > 0 ? 'C' : ''));
}

// Append new entries to readings.ts as individual items (not nested array)
if (newEntries.length > 0) {
  const entryStrings = newEntries.map(e => JSON.stringify(e, null, 2));
  const insertIdx = existingText.lastIndexOf(']');
  const beforeLastNewline = existingText.lastIndexOf('\n', insertIdx - 1);
  const lastLine = existingText.slice(beforeLastNewline, insertIdx).trim();
  const prefix = lastLine.endsWith(',') ? '\n' : ',\n';
  const jsonBlock = entryStrings.join(',\n');
  const result = existingText.slice(0, insertIdx) + prefix + jsonBlock + '\n' + existingText.slice(insertIdx);
  if (!process.argv.includes('--write')) {
  console.log('DRY RUN —— 未写入任何文件。');
  console.log('  目标: ' + readingsPath);
  console.log('  原 ' + existingText.length + ' 字节 -> 新 ' + result.length + ' 字节');
  console.log('  确认无误后加 --write 落盘。');
  process.exit(0);
}
fs.writeFileSync(readingsPath, result, 'utf8');
  console.log('\nAdded ' + newEntries.length + ' reading entries');
} else {
  console.log('\nNo new reading entries to add');
}
