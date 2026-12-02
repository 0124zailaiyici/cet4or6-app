// Structural audit: page registration, per-page file set, require resolution.
// These catch the failure mode where a page "works" but silently renders nothing.
const fs = require('fs'), path = require('path');
const root = process.cwd();
const MP = path.join(root, 'miniprogram');
const app = JSON.parse(fs.readFileSync(path.join(MP, 'app.json'), 'utf8'));

const out = [];
const pages = [];
for (const p of app.pages || []) pages.push({ route: p, root: MP });
for (const sp of app.subPackages || []) {
  for (const p of sp.pages || []) pages.push({ route: sp.root + '/' + p, root: path.join(MP, sp.root) });
}

out.push('########## 1. 每个页面是否四件套齐全 ##########');
let missingFiles = 0;
for (const pg of pages) {
  const base = path.join(MP, pg.route);
  const need = ['.ts', '.wxml', '.wxss', '.json'];
  const lack = need.filter(e => !fs.existsSync(base + e));
  if (lack.length) { out.push('  !! ' + pg.route + ' 缺: ' + lack.join(' ')); missingFiles++; }
}
out.push('  页面总数 ' + pages.length + '，缺文件的 ' + missingFiles);

out.push('');
out.push('########## 2. 有没有文件存在但没在 app.json 注册 ##########');
const registered = new Set(pages.map(p => p.route));
for (const dir of ['pages', 'packageReading/pages']) {
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.ts')) {
        const rel = path.relative(MP, full).replace(/\\/g, '/').replace(/\.ts$/, '');
        if (!registered.has(rel)) out.push('  !! ' + rel + ' 未注册');
      }
    }
  };
  walk(path.join(MP, dir));
}
out.push('  (以上无输出即全部已注册)');

out.push('');
out.push('########## 3. require 路径是否都能解析 ##########');
let badReq = 0;
const walkTs = (d, acc) => {
  if (!fs.existsSync(d)) return acc;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const full = path.join(d, e.name);
    if (e.isDirectory()) walkTs(full, acc);
    else if (e.name.endsWith('.ts')) acc.push(full);
  }
  return acc;
};
for (const f of walkTs(MP, [])) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(src))) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(f), spec);
    const ok = fs.existsSync(target + '.ts') || fs.existsSync(target + '.js') ||
      fs.existsSync(target + '.json') || fs.existsSync(target);
    if (!ok) { out.push('  !! ' + path.relative(MP, f) + ' -> ' + spec); badReq++; }
  }
}
out.push('  解析不了的 require: ' + badReq);

out.push('');
out.push('########## 4. 子包引用方向检查（子包可 require 主包，反之不行）##########');
let badDir = 0;
for (const f of walkTs(path.join(MP, 'packageReading'), [])) {
  // 主包文件 require 子包 -> 违规
  void f;
}
for (const f of walkTs(MP, [])) {
  const rel = path.relative(MP, f).replace(/\\/g, '/');
  if (rel.startsWith('packageReading/')) continue;
  if (rel.startsWith('data/') || rel.startsWith('utils/') || rel.startsWith('pages/') || rel === 'app.ts') {
    const src = fs.readFileSync(f, 'utf8');
    const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(src))) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue;
      const target = path.resolve(path.dirname(f), spec).replace(/\\/g, '/');
      if (target.includes('/packageReading/')) { out.push('  !! 主包 ' + rel + ' 引用了子包 ' + spec); badDir++; }
    }
  }
}
out.push('  主包引用子包的违规: ' + badDir);

out.push('');
out.push('########## 5. tabBar 页面不能放子包 ##########');
const tabs = (app.tabBar && app.tabBar.list) || [];
for (const t of tabs) {
  const inSub = pages.some(p => p.route === t.pagePath && p.root !== MP);
  out.push('  ' + t.pagePath + (inSub ? '  !! 在子包里（违规）' : '  ok'));
}

fs.writeFileSync(path.join(root, 'tmp', 'struct_audit.txt'), out.join('\n'), 'utf8');
console.log('pages=' + pages.length + ' missingFiles=' + missingFiles + ' badRequire=' + badReq + ' badDirection=' + badDir);
