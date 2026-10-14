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

// Extract Q number from text
function getQNum(text) {
  const m = String(text).match(/^(?:Question\s+)?Q?\s*(\d+)\s*[.)]/);
  return m ? parseInt(m[1]) : null;
}

const rich = parseTS(resolve(base, 'listening_generated.ts'));
const targetRaw = readFileSync(resolve(base, 'listening.ts'), 'utf8');
const targetStart = targetRaw.indexOf('[');
const targetEnd = targetRaw.lastIndexOf(']');
const target = JSON.parse(targetRaw.slice(targetStart, targetEnd + 1));

// Build rich data lookup by audioUrl
const richByUrl = {};
for (const e of rich.data) {
  if (e.audioUrl) richByUrl[e.audioUrl] = e;
}

for (const t of target) {
  const richEntry = richByUrl[t.audioUrl];
  if (!richEntry) continue;

  console.log(`\n=== Merging ${t.title} (audioUrl: ${t.audioUrl}) ===`);

  // Build question number -> sentence index mapping in rich data
  const richByQNum = {};
  for (let i = 0; i < richEntry.sentences.length; i++) {
    const s = richEntry.sentences[i];
    const qn = getQNum(s.text);
    if (qn) richByQNum[qn] = i;
  }

  // For each sentence in target, try to match by Q number
  let matched = 0;
  const usedRichIndices = new Set();
  for (let i = 0; i < t.sentences.length; i++) {
    const ts = t.sentences[i];
    const qn = getQNum(ts.text);
    if (!qn) continue;
    const richIdx = richByQNum[qn];
    if (richIdx === undefined || usedRichIndices.has(richIdx)) continue;
    const rs = richEntry.sentences[richIdx];
    if (!rs.transcript) continue;

    usedRichIndices.add(richIdx);
    ts.start = rs.start;
    ts.end = rs.end;
    ts.transcript = rs.transcript;
    ts.highlights = rs.highlights;
    ts.answerKey = rs.answerKey;
    matched++;
    console.log(`  Q${qn}: matched (idx ${i}) time=${rs.start}-${rs.end} transcript=${rs.transcript.slice(0, 40)}...`);
  }
  console.log(`  Total: ${matched} sentences merged`);
}

const prefix = targetRaw.slice(0, targetStart);
const suffix = targetRaw.slice(targetEnd + 1);
writeFileSync(resolve(base, 'listening.ts'), prefix + JSON.stringify(target, null, 2) + suffix, 'utf8');
console.log('\nDone!');
