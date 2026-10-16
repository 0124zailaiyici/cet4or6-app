// General prompt sanity check for writings.ts / translations.ts.
//
// History: two separate defects slipped through because nothing checked the SHAPE of a
// prompt. (a) five writing prompts had the whole translation section appended; (b) two
// 2017.06 prompts had a duplicated/interleaved fragment. Both were found by eye after a
// scan for garbled characters - the garbling scan could not see them, because the text
// was perfectly readable, just wrong.
//
// This checks the structure instead:
//   - a writing prompt must contain exactly one "Directions" block
//   - a writing prompt must not contain a translation marker
//   - a writing prompt must not contain a Chinese passage (the "请于正式开考后" note is ok)
//   - a translation prompt must not contain a Part/Section heading
//   - neither may contain the source document's editorial notes
const fs = require('fs'), path = require('path');
const root = process.cwd();
const ts = require(path.join(root, 'node_modules/typescript'));
function loadDefault(p) {
  const src = fs.readFileSync(p, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.default || mod.exports;
}
const W = loadDefault(path.join(root, 'miniprogram/data/writings.ts'));
const T = loadDefault(path.join(root, 'miniprogram/data/translations.ts'));

const count = (s, re) => (String(s).match(re) || []).length;
const out = [], fail = [];

function checkWriting(w) {
  const p = String(w.prompt || '');
  const tag = 'writings id=' + w.id + ' ' + JSON.stringify(String(w.source));
  const n = count(p, /Directions/g);
  if (n !== 1) fail.push(tag + ': Directions 出现 ' + n + ' 次（应为 1）');
  if (/Part\s*(IV|Ⅳ)/i.test(p)) fail.push(tag + ': 含 Part IV（翻译段被粘进来了）');
  if (/to translate a passage/i.test(p)) fail.push(tag + ': 含翻译 Directions');
  if (/提示\s*[:：]/.test(p)) fail.push(tag + ': 含编者注「提示：」');
  // A writing prompt is English; the only legitimate Chinese is the exam-hall note.
  const cjk = [...p].filter(c => /[\u4e00-\u9fff]/.test(c)).length;
  const noteOk = /请于正式开考后半小时内完成该部分/.test(p);
  if (cjk > 0 && !noteOk) fail.push(tag + ': 含 ' + cjk + ' 个汉字且不是考试提示语');
  if (noteOk && cjk > 30) fail.push(tag + ': 汉字 ' + cjk + ' 个，超过提示语长度');
  // Markdown cannot render: the pages show {{prompt}} as plain text, so any markdown
  // in a prompt is displayed to the student as source code.
  if (/!\[|<details>|<\/details>|<summary>/.test(p)) {
    fail.push(tag + ': 题面含 markdown/HTML（页面按纯文本渲染，会显示成源码）');
  }
  // A picture-based task must ship a real, existing image.
  if (/based on the picture below/i.test(p)) {
    if (!w.image) {
      fail.push(tag + ': 是看图作文但缺少 image 字段（学生看不到图）');
    } else {
      const rel = String(w.image).replace(/^\//, '');
      if (!fs.existsSync(path.join(root, 'miniprogram', rel))) {
        fail.push(tag + ': image 指向的文件不存在: ' + w.image);
      }
    }
  }
  if (w.image && !fs.existsSync(path.join(root, 'miniprogram', String(w.image).replace(/^\//, '')))) {
    fail.push(tag + ': image 指向的文件不存在: ' + w.image);
  }
}

function checkTranslation(t) {
  const c = String(t.chinese || '');
  const tag = 'translations id=' + t.id + ' ' + JSON.stringify(String(t.source));
  if (/Part\s*(I|II|III|IV|V)\b/i.test(c)) fail.push(tag + ': 中文题面含 Part 标题');
  if (/Directions/i.test(c)) fail.push(tag + ': 中文题面含 Directions');
  if (/提示\s*[:：]/.test(c)) fail.push(tag + ': 中文题面含编者注「提示：」');
  const cjk = [...c].filter(ch => /[\u4e00-\u9fff]/.test(ch)).length;
  const total = [...c].filter(ch => !/\s/.test(ch)).length;
  if (total > 0 && cjk / total < 0.5) fail.push(tag + ': 汉字占比仅 ' + (cjk / total * 100).toFixed(0) + '%（疑似乱码）');
  if (!/[。？！]$/.test(c.trim())) fail.push(tag + ': 题面结尾不是句末标点');
}

for (const w of W) checkWriting(w);
for (const t of T) checkTranslation(t);

out.push('writings 检查 ' + W.length + ' 条，translations 检查 ' + T.length + ' 条');
out.push('failures: ' + fail.length);
for (const f of fail) out.push('  ' + f);
fs.writeFileSync(path.join(root, 'tmp', 'verify_prompt_shape.txt'), out.join('\n'), 'utf8');
console.log('written tmp/verify_prompt_shape.txt   failures=' + fail.length);
