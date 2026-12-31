import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const [id, name] = process.argv.slice(2);
if (!/^[a-z][a-z0-9-]*$/.test(id || '') || id in Object.prototype || !name?.trim()) {
  throw new Error('用法：node scripts/create-module.mjs library 图书馆');
}
const dir = fileURLToPath(new URL('../modules/' + id + '/', import.meta.url));
mkdirSync(dir); // Never overwrite an existing module.
const write = (file, body) => writeFileSync(join(dir, file), body + '\n', {flag:'wx'});
const label = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
write('module.json', JSON.stringify({
  id, name, launcher:{page:'page.html', color:'#1976d2'},
  options:{fragment:'options.html', script:'options.js'}, files:['page.js']
}, null, 2));
const head = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${label}</title>
  <script src="../../core/update-state.js"></script>
  <script src="../../UI/theme.js"></script>
  <script src="../../UI/colors.js"></script>
  <script src="../../core/module-registry.js"></script>
  <link rel="stylesheet" href="../../options/options.css">
  <link rel="stylesheet" href="../../UI/theme.css">
</head>`;
write('options.html', `${head}
<body class="module-options-standalone" data-options-module="${id}">
  <section class="${id}-options-card" data-options-fragment>
    <div class="section-title"><a data-module-options-link="${id}" href="options.html">${label}</a></div>
    <label class="option-list-item" data-checkbox="${id}FullscreenButtonEnabled" data-checked>在扩展全屏页面上显示「${label}」按钮</label>
    <a data-module-page-link="${id}" href="page.html">打开${label}</a>
  </section>
  <div id="msg"></div>
  <script src="../../UI/options-message.js"></script>
  <script src="../../core/loaders/module-options-template.js"></script>
  <script src="options.js"></script>
  <script src="../../core/loaders/module-options-standalone.js"></script>
</body>
</html>`);
write('options.js', `(() => {
  const key = '${id}FullscreenButtonEnabled';
  const input = document.getElementById(key);
  BjtuModules.forModule('${id}').registerOptions({
    async init({setMessage}) {
      input.checked = (await chrome.storage.local.get(key))[key] !== false;
      input.addEventListener('change', async () => {
        await chrome.storage.local.set({[key]:input.checked});
        setMessage('已应用更改');
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[key]) input.checked = changes[key].newValue !== false;
      });
    },
    reset: () => chrome.storage.local.remove(key)
  });
})();`);
write('page.html', `${head}
<body>
  <main><p>${label}</p><button type="button" id="openSettings">设置</button></main>
  <script src="page.js"></script>
</body>
</html>`);
write('page.js', `document.getElementById('openSettings').addEventListener('click', () => {
  BjtuModules.forModule('${id}').openSettings();
});`);
execFileSync(process.execPath, [fileURLToPath(new URL('generate-module-registry.mjs', import.meta.url))], {stdio:'inherit'});
