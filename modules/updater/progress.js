(function initUpdaterProgressPage() {
  'use strict';
  const KEY = 'updateTask.progressWindow';
  const storageArea = chrome.storage.session || chrome.storage.local;
  const storageName = chrome.storage.session ? 'session' : 'local';
  const statusEl = document.getElementById('updater-progress-status');
  const detailEl = document.getElementById('updater-progress-detail');
  const barEl = document.getElementById('updater-progress-bar');
  const fillEl = document.getElementById('updater-progress-fill');

  function applyTheme() {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    let themeMode = '';
    const apply = (mode) => {
      themeMode = mode === 'dark' || mode === 'light' ? mode : '';
      const scheme = themeMode || (media?.matches ? 'dark' : 'light');
      document.documentElement.dataset.colorScheme = scheme;
    };
    const refreshSizes = () => {
      try { globalThis.BjtuFileSizeEmphasis?.refresh?.(document); } catch {}
    };
    apply('light');
    try {
      chrome.storage.local.get('themeMode').then((stored) => {
        apply(stored?.themeMode);
        refreshSizes();
      }).catch(() => {});
    } catch {}
    media?.addEventListener?.('change', () => {
      apply(themeMode);
      refreshSizes();
    });
  }
  applyTheme();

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
  function buildSizeStyle(bytes) {
    try {
      return globalThis.BjtuFileSizeEmphasis?.buildBytesStyle?.(bytes) || '';
    } catch {
      return '';
    }
  }
  function sizeSpan(bytes, suffix = '') {
    const value = Math.max(0, Number(bytes) || 0);
    const span = document.createElement('span');
    span.className = 'file-size-emphasis';
    span.dataset.fileSizeBytes = String(value);
    const style = buildSizeStyle(value);
    if (style) span.setAttribute('style', style);
    span.textContent = `${formatBytes(value)}${suffix}`;
    return span;
  }
  function sizePairNode(loaded, total) {
    const pair = document.createElement('span');
    pair.className = 'version-download-size-pair';
    const separator = document.createElement('span');
    separator.className = 'version-download-status-separator';
    separator.textContent = '/';
    pair.append(sizeSpan(loaded), separator, sizeSpan(total));
    return pair;
  }
  function percentNode(percent) {
    const span = document.createElement('span');
    span.className = 'version-download-percent';
    span.textContent = `${Math.round(percent)}%`;
    return span;
  }
  function speedNode(speed) {
    const fragment = document.createDocumentFragment();
    fragment.append(document.createTextNode('速度 '), sizeSpan(speed, '/s'));
    return fragment;
  }
  function renderStatus(parts) {
    statusEl.replaceChildren();
    for (const part of parts) {
      if (part === '' || part === null || part === undefined) continue;
      statusEl.append(part);
    }
  }
  function renderDetail(parts) {
    detailEl.replaceChildren();
    const visibleParts = parts.filter(part => part !== '' && part !== null && part !== undefined);
    if (!visibleParts.length) {
      detailEl.style.display = 'none';
      return;
    }
    const wrapper = document.createElement('span');
    visibleParts.forEach((part, index) => {
      if (index) wrapper.append(document.createTextNode(' · '));
      wrapper.append(part);
    });
    detailEl.append(wrapper);
    detailEl.style.display = '';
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

    if (phase === 'downloading') {
      title = '正在下载更新包';
      if (state.statusText) {
        renderStatus([String(state.statusText)]);
      } else if (total > 0) {
        renderStatus([
          percent !== null ? percentNode(percent) : '',
          percent !== null ? ' · ' : '',
          sizePairNode(loaded, total)
        ]);
      } else if (loaded > 0) {
        renderStatus(['已下载 ', sizeSpan(loaded)]);
      } else {
        renderStatus(['正在连接下载源…']);
      }
      const speed = finiteNonNegative(state.speed);
      const eta = finiteNonNegative(state.eta);
      const etaText = !state.statusText && total > 0 && eta !== null ? formatEta(eta) : '计算中…';
      renderDetail([
        state.statusText ? '' : String(state.label || '').trim(),
        speed ? speedNode(speed) : '',
        `剩余: ${etaText}`
      ]);
    } else if (state.clearing) {
      title = '正在清理更新目录';
      renderStatus([state.statusText ? String(state.statusText) : '正在清理扩展安装目录（保留 downloads/）…']);
      renderDetail([]);
    } else {
      title = '正在解压更新包';
      let sizeDetail = null;
      if (state.statusText) {
        renderStatus([String(state.statusText)]);
      } else if (totalFiles > 0) {
        renderStatus([
          percent !== null ? percentNode(percent) : '',
          percent !== null ? ' · ' : '',
          `已写入 ${completed} / ${totalFiles} 个文件`
        ]);
        if (total > 0) sizeDetail = sizePairNode(loaded, total);
      } else if (total > 0) {
        renderStatus([
          percent !== null ? percentNode(percent) : '',
          percent !== null ? ' · ' : '',
          sizePairNode(loaded, total)
        ]);
      } else {
        renderStatus(['正在解析并解压更新压缩包…']);
      }
      const speed = finiteNonNegative(state.speed);
      const eta = finiteNonNegative(state.eta);
      renderDetail([
        state.statusText ? '' : String(state.label || '').trim(),
        sizeDetail || '',
        speed ? speedNode(speed) : '',
        `剩余: ${eta !== null ? formatEta(eta) : '计算中…'}`
      ]);
    }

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
