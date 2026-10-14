import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const base = resolve(__dirname, '..', 'miniprogram', 'data');

function parseTS(file) {
  const raw = readFileSync(file, 'utf8');
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  return { data: JSON.parse(raw.slice(start, end + 1)), raw, start, end };
}

const rich = parseTS(resolve(base, 'listening_generated.ts'));
const targetRaw = readFileSync(resolve(base, 'listening.ts'), 'utf8');
const targetStart = targetRaw.indexOf('[');
const targetEnd = targetRaw.lastIndexOf(']');
const target = JSON.parse(targetRaw.slice(targetStart, targetEnd + 1));

// Match rich data by audioUrl for first 2 entries
const richByUrl = {};
for (const e of rich.data) {
  if (e.audioUrl) richByUrl[e.audioUrl] = e;
}

// Count how many entries have Q prefix vs not
for (const t of target) {
  const hasQPrefix = t.sentences.some(s => /^(?:Q)?\d+\./.test(s.text));
  const richEntry = richByUrl[t.audioUrl];

  if (richEntry) {
    // Merge rich data by question number matching
    const qNumMap = {};
    for (let i = 0; i < richEntry.sentences.length; i++) {
      const s = richEntry.sentences[i];
      const m = s.text.match(/^(?:Question\s+)?(?:Q)?(\d+)\s*[.)]/);
      if (m) qNumMap[parseInt(m[1])] = i;
    }

    let merged = 0;
    for (const ts of t.sentences) {
      const m = ts.text.match(/^(?:Q)?(\d+)\./);
      if (!m) continue;
      const qn = parseInt(m[1]);
      const ri = qNumMap[qn];
      if (ri === undefined) continue;
      const rs = richEntry.sentences[ri];
      if (!rs.transcript) continue;
      ts.start = rs.start;
      ts.end = rs.end;
      ts.transcript = rs.transcript;
      ts.highlights = rs.highlights;
      ts.answerKey = rs.answerKey;
      merged++;
    }
    console.log(`MERGE: ${t.title} - ${merged} sentences merged`);
    continue;
  }

  if (!hasQPrefix) {
    // Add Q prefix to each sentence (1-based)
    let qn = 0;
    for (const s of t.sentences) {
      if (!s.text || s.text.trim().length === 0) continue;
      // Check if this line contains options (A/B/C/D)
      if (/^[A-D]\)/.test(s.text.trim())) {
        qn++;
        s.text = `Q${qn}. ${s.text}`;
      }
    }
    console.log(`NORM: ${t.title} - added Q prefixes (${qn} questions)`);
  }
}

// Write back
const prefix = targetRaw.slice(0, targetStart);
const suffix = targetRaw.slice(targetEnd + 1);
writeFileSync(resolve(base, 'listening.ts'), prefix + JSON.stringify(target, null, 2) + suffix, 'utf8');
console.log('\nDone!');
