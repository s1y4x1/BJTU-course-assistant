(function initUpdaterProgressPage() {
  'use strict';
  const KEY = 'updateTask.progressWindow';
  const storageArea = chrome.storage.session || chrome.storage.local;
  const storageName = chrome.storage.session ? 'session' : 'local';
  const titleEl = document.getElementById('updater-progress-title');
  const statusEl = document.getElementById('updater-progress-status');
  const detailEl = document.getElementById('updater-progress-detail');
  const barEl = document.getElementById('updater-progress-bar');
  const fillEl = document.getElementById('updater-progress-fill');

  function applyTheme() {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = (mode) => {
      const scheme = mode === 'dark' || mode === 'light'
        ? mode
        : (media?.matches ? 'dark' : 'light');
      document.documentElement.dataset.colorScheme = scheme;
    };
    apply('light');
    try {
      chrome.storage.local.get('themeMode').then((stored) => {
        apply(stored?.themeMode);
      }).catch(() => {});
    } catch {}
    media?.addEventListener?.('change', () => apply(document.documentElement.dataset.themeMode));
  }
  applyTheme();

  const clampPercent = value => {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.max(0, Math.min(100, number));
  };
  const finiteNonNegative = value => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  function formatBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  function formatEta(seconds) {
    const total = Math.max(0, Math.ceil(Number(seconds) || 0));
    if (total < 60) return `${total} 秒`;
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    if (minutes < 60) return `${minutes} 分 ${remainder} 秒`;
    return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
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
    let title;
    let status;
    let detail = '';

    if (phase === 'downloading') {
      title = '正在下载更新包';
      const percentText = percent === null ? '' : `${Math.round(percent)}% · `;
      if (state.statusText) {
        status = String(state.statusText);
      } else if (total > 0) {
        status = `${percentText}${formatBytes(loaded)} / ${formatBytes(total)}`;
      } else if (loaded > 0) {
        status = `已下载 ${formatBytes(loaded)}`;
      } else {
        status = '正在连接下载源…';
      }
      const speed = finiteNonNegative(state.speed);
      const eta = finiteNonNegative(state.eta);
      detail = [
        state.statusText ? '' : String(state.label || '').trim(),
        speed ? `速度 ${formatBytes(speed)}/s` : '',
        eta !== null ? `剩余 ${formatEta(eta)}` : ''
      ].filter(Boolean).join(' · ');
    } else if (state.clearing) {
      title = '正在清理更新目录';
      status = state.statusText ? String(state.statusText) : '正在清理扩展安装目录（保留 downloads/）…';
    } else {
      title = '正在解压更新包';
      const percentText = percent === null ? '' : `${Math.round(percent)}% · `;
      if (state.statusText) {
        status = String(state.statusText);
      } else if (totalFiles > 0) {
        status = `${percentText}已写入 ${completed} / ${totalFiles} 个文件`;
        if (total > 0) detail = `${formatBytes(loaded)} / ${formatBytes(total)}`;
      } else if (total > 0) {
        status = `${percentText}${formatBytes(loaded)} / ${formatBytes(total)}`;
      } else {
        status = '正在解析并解压更新压缩包…';
      }
      const speed = finiteNonNegative(state.speed);
      const eta = finiteNonNegative(state.eta);
      detail = [
        state.statusText ? '' : String(state.label || '').trim(),
        speed ? `速度 ${formatBytes(speed)}/s` : '',
        eta !== null ? `剩余 ${formatEta(eta)}` : ''
      ].filter(Boolean).join(' · ');
    }

    titleEl.textContent = title;
    statusEl.textContent = status;
    detailEl.textContent = detail;
    detailEl.style.display = detail ? '' : 'none';
    document.title = title;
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

  document.getElementById('updater-progress-close')?.addEventListener('click', () => window.close());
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
