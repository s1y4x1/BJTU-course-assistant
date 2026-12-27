globalThis.__bjtuVeExternalScriptOptionsReady = (async function () {
  if (globalThis.BjtuOptionsModules?.whenPlatformInserted) {
    const inserted = await globalThis.BjtuOptionsModules.whenPlatformInserted('ve').catch(() => null);
    if (!inserted?.available) return;
  } else {
    await globalThis.__bjtuOptionsFragmentsReady?.catch?.(() => {});
  }
  const root = document.getElementById('veExternalScript');
  if (!root) return;
  const ui = Object.fromEntries([...root.querySelectorAll('[data-control]')].map(el => [el.dataset.control, el]));
  const key = 'veExternalHomeworkScriptEnabled';
  const filename = '新海天帮你列智慧教学平台作业清单.user.js';
  const path = `modules/ve/external/${filename}`;
  const source = `https://update.greasyfork.org/scripts/538889/${encodeURIComponent(filename)}`;
  const scriptId = 'bjtu-ve-external-homework-list';
  const manager = await globalThis.__bjtuUpdaterReady && globalThis.BjtuUpdaterModuleManager;
  if (!manager || globalThis.BJTU_ANDROID_WEBVIEW) {
    ui.status.textContent = '当前环境不支持安装';
    return;
  }
  let installed = false, enabled = false, bytes = 0, busy = false;
  const sizes = globalThis.BjtuFileSizeEmphasis;
  function render(message = installed ? '已下载' : '未下载', error = false) {
    ui.enabled.checked = enabled;
    ui.enabled.disabled = ui.download.disabled = ui.update.disabled = busy;
    ui.delete.disabled = busy;
    ui.delete.classList.toggle('is-locked', enabled);
    ui.download.hidden = installed;
    ui.update.hidden = ui.delete.hidden = !installed;
    ui.status.textContent = message;
    ui.status.classList.toggle('error', error);
    ui.size.textContent = bytes ? sizes.formatBytes(bytes) : '';
    if (bytes) sizes.applyBytes(ui.size, bytes);
  }
  async function synchronize(value) {
    await chrome.storage.local.set({ [key]: value });
    const result = await chrome.runtime.sendMessage({ type: 'SYNC_OPTIONAL_CONTENT_SCRIPTS' });
    if (!result?.ok) throw new Error(result?.message || '无法更新脚本注册状态');
    if (value && !result.registeredIds?.includes(scriptId)) throw new Error('脚本尚未注册，请重新加载扩展后再启用');
    enabled = value;
  }
  async function download() {
    const signal = AbortSignal.timeout(30000);
    const response = await fetch(source, { cache: 'no-store', redirect: 'error', signal });
    if (!response.ok) throw new Error(`Greasy Fork 下载失败（HTTP ${response.status}）`);
    const total = Number(response.headers.get('content-length')) || 0;
    ui.progress.classList.toggle('is-indeterminate', !total);
    const text = await globalThis.BjtuStreamResponse.readResponse(response, {
      type: 'text', signal, maxBytes: 1024 * 1024, sizeLimitMessage: '脚本超过大小限制',
      onProgress: ({ loaded, total }) => {
        const formatSize = bytes => {
          const span = document.createElement('span');
          span.className = 'file-size-emphasis';
          span.textContent = sizes.formatBytes(bytes);
          sizes.applyBytes(span, bytes);
          return span;
        };
        ui.progressLabel.replaceChildren(formatSize(loaded), ...(total ? [' / ', formatSize(total)] : []));
        ui.bar.style.width = total ? `${Math.min(100, loaded / total * 100)}%` : '';
      }
    });
    if (!/^\s*\/\/\s*==UserScript==/m.test(text) || !/\/\/\s*@match\s+http:\/\/123\.121\.147\.7:88\/\*/.test(text)) {
      throw new Error('返回的文件不是预期的智慧课程平台脚本');
    }
    return `if (location.origin === 'http://123.121.147.7:88'
    && location.pathname === '/ve/back/coursePlatform/coursePlatform.shtml'
    && new URLSearchParams(location.search).get('method') === 'toCoursePlatformIndex') {\n${text}\n}\n`;
  }
  async function install(update = false) {
    ui.progress.hidden = false;
    ui.progress.classList.add('is-indeterminate');
    ui.progressLabel.textContent = update ? '正在检查更新…' : '正在下载…';
    ui.bar.style.width = '';
    const directory = await manager.requestDirectory();
    const text = await download();
    if (update && (await (await manager.readManagedFile(directory, path)).text()) === text) return '已经是最新版本';
    const data = new TextEncoder().encode(text);
    await manager.writeManagedFile(directory, path, data);
    installed = true;
    bytes = data.length;
    return update ? '已更新，请刷新平台页面' : '已下载';
  }
  function bind(control, event, action) {
    ui[control].addEventListener(event, async () => {
      if (busy) return;
      if (control === 'delete' && enabled) {
        setMsg('请先停用该脚本再删除', false);
        return;
      }
      busy = true;
      render(control === 'enabled' && installed ? undefined : '正在处理…');
      let message, failed = false;
      try { message = await action(); }
      catch (error) { failed = true; message = error.message; }
      finally { ui.progress.hidden = true; busy = false; render(message, failed); }
      if (message) setMsg(message, !failed);
    });
  }
  try {
    installed = await manager.managedFileExists(path);
    if (installed) bytes = await manager.managedFileSize(path);
    else {
      const response = await fetch(chrome.runtime.getURL(path), { cache: 'no-store' }).catch(() => null);
      if (response?.ok) {
        bytes = (await response.arrayBuffer()).byteLength;
        installed = true;
      }
    }
    enabled = installed && (await chrome.storage.local.get(key))[key] === true;
    render();
  } catch (error) { ui.status.textContent = error.message; return; }
  bind('download', 'click', () => install());
  bind('update', 'click', () => install(true));
  bind('delete', 'click', async () => {
    await manager.removeManagedFile(await manager.requestDirectory(), path);
    installed = false;
    bytes = 0;
    return '已删除';
  });
  bind('enabled', 'change', async () => {
    const next = !enabled;
    if (next && !installed) await install();
    try { await synchronize(next); }
    catch (error) { await chrome.storage.local.set({ [key]: enabled }); throw error; }
    setMsg(next ? '已启用，请刷新平台页面' : '已停用，请刷新平台页面');
  });
})().catch((error) => {
  console.warn('[bjtu] VE external script options unavailable:', String(error?.message || error));
});
