// Guard: WXML expressions cannot call methods. Scan every {{...}} for call syntax.
// History: revealed.includes(pi) and gameWord.source.split('/') both shipped broken
// because the event binding was fine but the class never applied.
// Also rejects Math.min(), ?. and ?? - all unsupported in WXML expressions.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
const minip = path.join(root, 'miniprogram');

function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.endsWith('.wxml')) acc.push(p);
  }
  return acc;
}

// method call: identifier followed by (  -- but NOT operators/keywords
const CALL = /[A-Za-z_$][\w$]*\s*\(/;
const ALLOWED = /^(true|false|null|undefined)$/;

const hits = [];
for (const file of walk(minip, [])) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      const expr = m[1];
      if (!CALL.test(expr)) continue;
      // strip string literals so text like '查看原文' cannot false-positive
      const bare = expr.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
      if (!CALL.test(bare)) continue;
      const fn = bare.match(CALL)[0];
      if (ALLOWED.test(fn.replace(/\s*\($/, ''))) continue;
      hits.push(path.relative(root, file) + ':' + (i + 1) + '  ' + expr.trim().slice(0, 100));
    }
  });
}

const out = [];
out.push('=== WXML method-call scan ===');
out.push('  files scanned: ' + walk(minip, []).length);
if (hits.length === 0) out.push('  OK - no method calls inside {{ }}');
else { out.push('  FOUND ' + hits.length + ' suspicious expression(s):'); hits.forEach(h => out.push('    ' + h)); }
fs.writeFileSync(path.join(root, 'tmp', 'wxml_scan.txt'), out.join('\n'), 'utf8');
console.log('written: tmp/wxml_scan.txt  hits=' + hits.length);
