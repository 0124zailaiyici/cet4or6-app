// Quality gate for the extracted 原文, run BEFORE injecting into listening.ts.
//
// Mirrors the gates the original pipeline applied to the other 28 sets:
//   - English only (no CJK, no OCR gibberish)
//   - no question stems or A-D options leaked into the transcript
//   - each material long enough to be a real transcript
//   - no duplicated material text inside a set
//   - every highlight findable inside its own material's text
//   - anchors fully stripped
//
// Reads tmp/extracted_listening.json, produced by tools/extract_listening_pdf.py.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const j = JSON.parse(fs.readFileSync(path.join(root, 'tmp/extracted_listening.json'), 'utf8'));

const STEM = /\b\d{1,2}\s*[.、]\s*(What|How|Why|Where|When|Who|Which)\b/;
const OPT = /(^|\s)[A-D]\s*[）).]\s+[A-Z]/;
const ANCHOR = /[\[(]\s*\d{1,2}\s*[\])]/;
const CJK = /[\u4e00-\u9fff]/;

let problems = 0;
const line = (...a) => console.log(...a);

for (const [code, mats] of Object.entries(j)) {
  line('=== ' + code + ' ===');
  const seen = new Map();
  let totalChars = 0, totalHl = 0, totalQ = 0;

  for (const m of mats) {
    const t = m.text;
    totalChars += t.length;
    const issues = [];

    if (t.length < 400) issues.push('原文过短(' + t.length + ')');
    if (CJK.test(t)) issues.push('含中文');
    if ([...t].some(c => c.charCodeAt(0) > 127)) issues.push('含非ASCII');
    if (ANCHOR.test(t)) issues.push('残留锚点');
    const sm = t.match(STEM);
    if (sm) issues.push('疑似题干泄漏: ' + sm[0]);
    if (OPT.test(t)) issues.push('疑似选项泄漏');

    // duplicate detection against other materials in the same set
    for (const [otherName, otherText] of seen) {
      const a = t.slice(0, 80), b = otherText.slice(0, 80);
      if (a === b) issues.push('与 ' + otherName + ' 开头重复');
    }
    seen.set(m.name, t);

    // every highlight must be findable in its own text
    for (const [q, h] of Object.entries(m.highlights)) {
      totalHl++;
      if (!t.includes(h)) issues.push('Q' + q + ' 高亮找不到');
    }
    // highlight count must not exceed the question count
    if (Object.keys(m.highlights).length > m.questions.length) issues.push('高亮数超过题数');

    totalQ += m.questions.length;
    line('  %s  题=%d 字=%d 高亮=%d  %s',
      m.name.padEnd(18), m.questions.length, t.length,
      Object.keys(m.highlights).length, issues.length ? '!! ' + issues.join('; ') : 'OK');
    if (issues.length) problems++;
  }

  const qs = mats.flatMap(m => m.questions);
  const expect = Array.from({ length: 25 }, (_, i) => i + 1);
  const missingQ = expect.filter(q => !qs.includes(q));
  line('  合计: 题=%d 字=%d 高亮=%d/%d  缺题=%s',
    totalQ, totalChars, totalHl, totalQ, missingQ.length ? missingQ.join(',') : '无');
  line('');
}

console.log(problems === 0 ? '质量门禁: 全部通过' : '质量门禁: ' + problems + ' 项待查');
process.exitCode = problems === 0 ? 0 : 1;
