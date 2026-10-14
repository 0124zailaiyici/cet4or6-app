import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const base = resolve(__dirname, '..', 'miniprogram', 'data');

// Parse TS file to get JSON array
function parseTS(file) {
  const raw = readFileSync(file, 'utf8');
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  return JSON.parse(raw.slice(start, end + 1));
}

// Write JSON array back to TS file
function writeTS(file, data, raw) {
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  const prefix = raw.slice(0, start);
  const suffix = raw.slice(end + 1);
  const out = prefix + JSON.stringify(data, null, 2) + suffix;
  writeFileSync(file, out, 'utf8');
}

const richData = parseTS(resolve(base, 'listening_generated.ts'));
const targetRaw = readFileSync(resolve(base, 'listening.ts'), 'utf8');
const targetData = parseTS(resolve(base, 'listening.ts'));

// Build lookup by audioUrl from rich data
const richByUrl = {};
for (const e of richData) {
  if (e.audioUrl) richByUrl[e.audioUrl] = e;
}

// Merge rich data into target entries
let mergedCount = 0;
for (const t of targetData) {
  const rich = richByUrl[t.audioUrl];
  if (rich) {
    // Merge sentence-level data (transcript, highlights, answerKey, timecodes)
    for (let i = 0; i < t.sentences.length && i < rich.sentences.length; i++) {
      if (rich.sentences[i].start !== undefined) t.sentences[i].start = rich.sentences[i].start;
      if (rich.sentences[i].end !== undefined) t.sentences[i].end = rich.sentences[i].end;
      if (rich.sentences[i].transcript) t.sentences[i].transcript = rich.sentences[i].transcript;
      if (rich.sentences[i].highlights) t.sentences[i].highlights = rich.sentences[i].highlights;
      if (rich.sentences[i].answerKey) t.sentences[i].answerKey = rich.sentences[i].answerKey;
    }
    // Use enrichment fullText if available
    if (rich.fullText) t.fullText = rich.fullText;
    mergedCount++;
  }
}

writeTS(resolve(base, 'listening.ts'), targetData, targetRaw);
console.log(`Merged ${mergedCount} entries from listening_generated.ts`);
