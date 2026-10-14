import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataPath = resolve(__dirname, '..', 'miniprogram', 'data', 'listening.ts');
let raw = readFileSync(dataPath, 'utf8');

// Extract JSON array - file format: const listeningData = [...];\nexport default listeningData
const start = raw.indexOf('[');
const end = raw.lastIndexOf(']');
if (start < 0 || end < 0) { console.error('Cannot find array bounds'); process.exit(1); }

const prefix = raw.slice(0, start);
const arrayStr = raw.slice(start, end + 1);
const suffix = raw.slice(end + 1);

let data;
try {
  data = JSON.parse(arrayStr);
} catch (e) {
  console.error('JSON parse error:', e.message);
  process.exit(1);
}

const existingFiles = [
  '2019年06月四级听力音频第1套.mp3', '2019年06月四级听力音频第2套.mp3',
  '2015年06月四级听力第1套.mp3', '2015年06月四级听力第2套.mp3', '2015年06月四级听力第3套.mp3',
  '2015年12月四级听力第1套.mp3', '2015年12月四级听力第2套.mp3', '2015年12月四级听力第3套.mp3',
  '2016年06月四级听力第1套.mp3', '2016年06月四级听力第2套.mp3',
  '2016年12月四级听力第1套.mp3', '2016年12月四级听力第2套.mp3',
  '2017年06月四级听力第1套.mp3', '2017年06月四级听力第2套.mp3',
  '2017年12月四级听力第1套.mp3', '2017年12月四级听力第2套.mp3',
  '2018年06月四级听力第1套.mp3', '2018年06月四级听力第2套.mp3',
  '2018年12月四级听力第1套.mp3', '2018年12月四级听力第2套.mp3',
  '2019年12月四级听力第1套.mp3', '2019年12月四级听力第2套.mp3',
  '2020年07月四级听力第1套.mp3', '2020年09月四级听力第1套.mp3',
  '2020年12月四级听力第1套.mp3', '2020年12月四级听力第2套.mp3',
  '2021年06月四级听力第1套.mp3', '2021年06月四级听力第2套.mp3',
  '2021年12月四级听力第1套.mp3', '2021年12月四级听力第2套.mp3',
  '2022年06月四级听力第1套.mp3',
  '2022年12月四级听力第1套.mp3', '2022年12月四级听力第2套.mp3',
  '2023年03月四级听力第1套.mp3',
  '2023年06月四级听力第1套.mp3', '2023年06月四级听力第2套.mp3',
  '2023年12月四级听力音频第1套.mp3', '2023年12月四级听力音频第2套.mp3',
  '2024年06月四级听力音频第1套.mp3', '2024年06月四级听力音频第2套.mp3',
  '2024年12月四级听力音频第1套.mp3', '2024年12月四级听力音频第2套.mp3',
  '2025年6月四级真题听力音频第1套.mp3', '2025年6月四级真题听力音频第2套.mp3',
];

// Remove entries with no audio file
const filtered = data.filter(p => {
  const url = (p.audioUrl || '').replace(/^\/audio\//, '');
  if (!existingFiles.includes(url)) {
    console.log(`REMOVE: ${p.id} (${p.title}) - missing ${url}`);
    return false;
  }
  return true;
});

// Fill fullText for empty entries
for (const p of filtered) {
  if (!p.fullText && p.sentences && p.sentences.length > 0) {
    const text = p.sentences.map(s => s.text).filter(Boolean).join(' ');
    p.fullText = text;
    console.log(`FILL: ${p.id} (${p.title}) - ${text.length} chars`);
  }
}

const out = prefix + JSON.stringify(filtered, null, 2) + suffix;
writeFileSync(dataPath, out, 'utf8');
console.log(`\nDone: ${data.length} -> ${filtered.length} entries`);
