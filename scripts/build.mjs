// ─────────────────────────────────────────────────────────────────────────────
//  MonthWise production build  →  dist/
//  • Pre-compiles the JSX in index.html (no Babel in the browser = fast start)
//  • Copies React, Supabase and SheetJS from node_modules (no CDNs = works offline
//    and inside the iPhone app)
//  • Copies config, assets, service worker and the universal-link file
//  Used by:  npm run build   (web deploy)   and   npm run ios   (Capacitor)
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
const require = createRequire(path.join(root, 'package.json'));
const ts = require('typescript');

const fail = msg => { console.error(`\n✖ Build failed: ${msg}\n`); process.exit(1); };
const mod = p => {
  const f = path.join(root, 'node_modules', p);
  if (!fs.existsSync(f)) fail(`missing node_modules/${p} — run "npm install" first.`);
  return f;
};
const replaceOnce = (html, from, to) => {
  if (!html.includes(from)) fail(`could not find in index.html:\n  ${from}`);
  return html.replace(from, to);
};

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// 1. Compile the app's JSX
const open = '<script type="text/babel" data-presets="react">';
const start = html.indexOf(open);
const end = html.indexOf('</script>', start);
if (start < 0 || end < 0) fail('app script block not found in index.html');
const jsx = html.slice(start + open.length, end);
const result = ts.transpileModule(jsx, {
  fileName: 'app.jsx',
  reportDiagnostics: true,
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2019 },
});
if (result.diagnostics && result.diagnostics.length) {
  result.diagnostics.forEach(d => {
    const { line, character } = d.file ? d.file.getLineAndCharacterOfPosition(d.start) : { line: 0, character: 0 };
    console.error(`app.jsx:${line + 1}:${character + 1}  ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  });
  fail('JSX compile errors (see above).');
}
fs.writeFileSync(path.join(out, 'app.js'), result.outputText);
html = html.slice(0, start) + '<script>window.MW_XLSX_SRC="vendor/xlsx.full.min.js";</script>\n<script src="app.js"></script>' + html.slice(end + '</script>'.length);

// 2. Bundle third-party libraries locally
const vendor = [
  ['https://cdnjs.cloudflare.com/ajax/libs/react/18.2.0/umd/react.production.min.js', 'react/umd/react.production.min.js'],
  ['https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.2.0/umd/react-dom.production.min.js', 'react-dom/umd/react-dom.production.min.js'],
  ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js', '@supabase/supabase-js/dist/umd/supabase.js'],
];
for (const [cdn, local] of vendor) {
  const name = path.basename(local);
  fs.copyFileSync(mod(local), path.join(out, 'vendor', name));
  html = replaceOnce(html, `src="${cdn}"`, `src="vendor/${name}"`);
}
html = replaceOnce(html, '  <script src="https://cdnjs.cloudflare.com/ajax/libs/babel-standalone/7.23.2/babel.min.js"></script>\n', '');
fs.copyFileSync(mod('xlsx/dist/xlsx.full.min.js'), path.join(out, 'vendor', 'xlsx.full.min.js'));

fs.writeFileSync(path.join(out, 'index.html'), html);

// 3. Static files
const copy = rel => {
  const src = path.join(root, rel);
  if (fs.existsSync(src)) fs.cpSync(src, path.join(out, rel), { recursive: true });
};
['config.js', 'store.js', 'native.js', 'manifest.json', 'sw.js', 'privacy.html', 'terms.html', 'action.html', 'assets', '.well-known', 'CNAME'].forEach(copy);
fs.writeFileSync(path.join(out, '.nojekyll'), ''); // let GitHub Pages serve .well-known

const size = f => (fs.statSync(path.join(out, f)).size / 1024).toFixed(0) + ' KB';
console.log(`✔ Built dist/  (app.js ${size('app.js')}, index.html ${size('index.html')})`);
