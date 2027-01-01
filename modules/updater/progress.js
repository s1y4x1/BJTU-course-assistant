(function initUpdaterProgressPage() {
  'use strict';
  const KEY = 'updateTask.progressWindow';
  const storageArea = chrome.storage.session || chrome.storage.local;
  const storageName = chrome.storage.session ? 'session' : 'local';
  const statusEl = document.getElementById('updater-progress-status');
  const detailEl = document.getElementById('updater-progress-detail');
  const barEl = document.getElementById('updater-progress-bar');
  const fillEl = document.getElementById('updater-progress-fill');


  const missingValue = value => value === null || value === undefined || value === '';
  const clampPercent = value => {
    if (missingValue(value)) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.max(0, Math.min(100, number));
  };
  const finiteNonNegative = value => {
    if (missingValue(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  function formatEta(seconds) {
    if (seconds === null) return '—';
    const total = Math.ceil(seconds);
    const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
    return `${hours ? hours + ' 小时 ' : ''}${minutes ? minutes + ' 分 ' : ''}${total % 60} 秒`;
  }
  function span(text, className = '') {
    const node = document.createElement('span');
    node.className = className;
    node.textContent = text;
    return node;
  }
  function sizeSpan(bytes, suffix = '') {
    const node = span(BjtuFileSizeEmphasis.formatBytes(bytes) + suffix, 'file-size-emphasis');
    node.dataset.fileSizeBytes = String(bytes);
    BjtuFileSizeEmphasis.applyBytes(node, bytes);
    return node;
  }
  function resolvePercent(state) {
    if (state.clearing) return null;
    const explicit = clampPercent(state.percent);
    if (explicit !== null) return explicit;
    const loaded = Math.max(0, Number(state.loaded) || 0);
    const total = Math.max(0, Number(state.total) || 0);
    if (total > 0) return clampPercent(loaded * 100 / total);
    if (state.phase === 'extracting') {
      const completed = Math.max(0, Number(state.completed) || 0);
      const totalFiles = Math.max(0, Number(state.totalFiles) || 0);
      if (totalFiles > 0) return clampPercent(completed * 100 / totalFiles);
    }
    return null;
  }
  function render(state) {
    if (!state?.active) {
      window.close();
      return;
    }
    const phase = state.phase === 'extracting' ? 'extracting' : 'downloading';
    const loaded = Math.max(0, Number(state.loaded) || 0);
    const total = Math.max(0, Number(state.total) || 0);
    const completed = Math.max(0, Number(state.completed) || 0);
    const totalFiles = Math.max(0, Number(state.totalFiles) || 0);
    const percent = resolvePercent(state);
    const downloading = phase === 'downloading';
    document.title = state.clearing ? '正在清理更新目录' : downloading ? '正在下载更新包' : '正在解压更新包';
    const waiting = !loaded && !total && !totalFiles;
    const operation = state.statusText || (state.clearing ? '正在清理扩展安装目录（保留 downloads/）…'
      : state.label || (waiting ? (downloading ? '正在连接下载源…' : '正在解析并解压更新压缩包…') : document.title));
    statusEl.textContent = statusEl.title = operation;
    detailEl.replaceChildren();
    if (!state.clearing && !waiting && !state.statusText) {
      if (totalFiles) detailEl.append(span(`已写入 ${completed} / ${totalFiles} 个文件`));
      const size = span('', 'resource-total-size');
      size.append(sizeSpan(loaded));
      if (total) size.append(' ', span('/', 'file-size-separator'), ' ', sizeSpan(total));
      detailEl.append(size);
      if (percent !== null) detailEl.append(span(Math.floor(percent) + '%'));
      detailEl.append(sizeSpan(finiteNonNegative(state.speed) ?? 0, '/s'),
        span('总剩余：' + formatEta(finiteNonNegative(state.eta)), 'resource-dl-eta'));
    }
    if (percent === null || state.clearing) {
      barEl.classList.add('indeterminate');
      barEl.removeAttribute('aria-valuenow');
      fillEl.style.width = '';
    } else {
      barEl.classList.remove('indeterminate');
      barEl.setAttribute('aria-valuenow', String(Math.round(percent)));
      fillEl.style.width = `${percent}%`;
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.close();
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== storageName || !changes[KEY]) return;
    render(changes[KEY].newValue);
  });
  void (async () => {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'BJTU_UPDATER_PROGRESS_WINDOW_GET' });
      if (response && 'state' in response) {
        if (response.state?.active) {
          render(response.state);
          return;
        }
      }
    } catch {}
    try {
      const stored = await storageArea.get(KEY);
      const state = stored?.[KEY];
      if (state?.active) render(state);
      else window.close();
    } catch {
      window.close();
    }
  })();
})();
