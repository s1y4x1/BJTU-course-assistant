(function initBjtuUpdaterProxyOptionsUi(global) {
  'use strict';

  const STORAGE_KEY = 'updaterProxyMode';
  const MODES = ['auto', 'github', 'site', 'gh-proxy.com', 'ghproxy.net', 'githubproxy.cc'];
  const SOURCE_IDS = ['github', 'site', 'gh-proxy.com', 'ghproxy.net', 'githubproxy.cc'];
  const LABELS = {
    auto: '自动',
    github: 'Github Raw',
    site: 's1y4x1.github.io',
    'gh-proxy.com': 'gh-proxy.com',
    'ghproxy.net': 'ghproxy.net',
    'githubproxy.cc': 'githubproxy.cc'
  };

  function formatLatency(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return '—';
    if (value < 1000) return `${Math.max(1, Math.round(value))} ms`;
    return `${(value / 1000).toFixed(2)} s`;
  }

  function formatSpeed(bytesPerSecond) {
    const value = Number(bytesPerSecond);
    if (!Number.isFinite(value) || value <= 0) return '—';
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB/s`;
    if (value >= 1024) return `${(value / 1024).toFixed(1)} KB/s`;
    return `${Math.round(value)} B/s`;
  }

  function formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) return '—';
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
    if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${Math.round(value)} B`;
  }

  function progressPercent(progress) {
    if (progress?.phase !== 'downloading') return null;
    if (progress.percent === null || progress.percent === undefined || progress.percent === '') return null;
    const value = Number(progress.percent);
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
  }

  function downloadDurationColor(durationMs) {
    const seconds = Math.max(0, Number(durationMs) || 0) / 1000;
    const factor = Math.max(0, Math.min(1, 1 / (seconds / 2 + 1)));
    const hue = Math.round(120 * factor);
    return `hsl(${hue}, 100%, var(--proxy-metric-lightness, 50%))`;
  }

  function describeSuccess(entry) {
    return `延迟 ${formatLatency(entry.latencyMs)} · 速度 ${formatSpeed(entry.speedBps)}`;
  }

  function describeEntry(entry) {
    if (!entry) return { state: 'idle', text: '等待测速' };
    if (entry.status === 'success') return { state: 'success', text: describeSuccess(entry) };
    if (entry.errorCode === 'timeout') return { state: 'timeout', text: '测速超时' };
    return { state: 'error', text: '测速失败' };
  }

  function init(options = {}) {
    const root = options.root || (typeof document !== 'undefined' ? document.getElementById('updaterProxyOptions') : null);
    if (!root || typeof root.querySelectorAll !== 'function') return null;
    const area = options.storage || global.chrome?.storage?.local;
    if (!area) return null;
    const sources = options.sources || global.BjtuUpdaterSources;
    const setMessage = typeof options.setMessage === 'function' ? options.setMessage : () => {};
    const labels = { ...LABELS, ...(sources?.OPTION_LABELS || {}) };
    const sourceIds = Array.isArray(sources?.SPEED_TEST_SOURCE_IDS) && sources.SPEED_TEST_SOURCE_IDS.length
      ? [...sources.SPEED_TEST_SOURCE_IDS] : SOURCE_IDS;
    let cacheEntries = {};
    let testingIds = new Set();
    const progressById = new Map();
    const itemElements = new Map(
      [...root.querySelectorAll('.updater-proxy-item[data-proxy-id]')]
        .map((element) => [element.dataset.proxyId, element])
    );
    const progressElements = new Map();
    const doc = root.ownerDocument || document;
    for (const [id, item] of itemElements) {
      const container = doc.createElement('span');
      container.className = 'updater-proxy-progress option-download-progress';
      container.setAttribute('aria-hidden', 'true');
      const track = doc.createElement('span');
      track.className = 'option-download-progress-track';
      const bar = doc.createElement('span');
      bar.className = 'option-download-progress-bar';
      track.appendChild(bar);
      container.appendChild(track);
      item.appendChild(container);
      progressElements.set(id, { container, bar });
    }
    const metricElements = new Map(
      [...root.querySelectorAll('[data-proxy-metrics]')]
        .map((element) => [element.dataset.proxyMetrics, element])
    );
    const autoBadge = itemElements.get('auto')?.querySelector('.updater-proxy-badge') || null;
    const setAutoBadge = (text) => {
      if (!autoBadge) return;
      autoBadge.textContent = text || '';
      autoBadge.hidden = !text;
    };
    const setMetric = (id, state, text, detail = '', color = '') => {
      const element = metricElements.get(id);
      if (!element) return;
      element.dataset.state = state;
      element.textContent = text;
      element.title = detail || text;
      if (color) element.style.color = color;
      else element.style.removeProperty('color');
    };
    const entryColor = (entry) => (
      entry?.status === 'success' ? downloadDurationColor(entry.durationMs) : ''
    );
    const describeProgress = (progress) => {
      if (!progress || progress.phase === 'connecting') return '连接中…';
      const percent = progressPercent(progress);
      const loaded = Math.max(0, Number(progress.loaded) || 0);
      const parts = [percent === null ? `已下载 ${formatBytes(loaded)}` : `下载中 ${Math.floor(percent)}%`];
      const speed = Number(progress.speedBps);
      if (Number.isFinite(speed) && speed > 0) parts.push(`速度 ${formatSpeed(speed)}`);
      return parts.join(' · ');
    };
    const testButton = root.parentElement.querySelector('#updaterProxyTest');
    let disposed = false;

    const radios = () => [...root.querySelectorAll('input[type="radio"][name="updaterProxyMode"]')];
    const normalizeMode = (value) => {
      const text = String(value ?? '').trim();
      if (sources?.normalizeProxyMode) return sources.normalizeProxyMode(text);
      return MODES.includes(text) ? text : 'auto';
    };
    const applyMode = (value) => {
      const mode = normalizeMode(value);
      radios().forEach((input) => { input.checked = input.value === mode; });
      root.dataset.selectedMode = mode;
      return mode;
    };
    const setDisabled = (disabled) => {
      const value = disabled === true;
      root.classList.toggle('is-disabled', value);
      root.setAttribute('aria-disabled', value ? 'true' : 'false');
      if (testButton) testButton.disabled = value || testingIds.size > 0;
      radios().forEach((input) => { input.disabled = value; });
    };
    const syncItemProgress = (id, testing) => {
      const item = itemElements.get(id);
      const elements = progressElements.get(id);
      if (!item || !elements) return;
      if (!testing) {
        delete item.dataset.proxyTesting;
        elements.container.classList.remove('is-indeterminate');
        elements.bar.style.width = '';
        return;
      }
      const progress = progressById.get(id);
      const percent = progressPercent(progress);
      item.dataset.proxyTesting = 'true';
      if (progress && progress.phase !== 'connecting' && percent !== null) {
        elements.container.classList.remove('is-indeterminate');
        elements.bar.style.width = `${percent}%`;
      } else {
        elements.container.classList.add('is-indeterminate');
        elements.bar.style.width = '';
      }
    };
    let testingStartedAt = 0;
    const progressColor = (progress) => {
      if (!progress) return '';
      if (progress.phase === 'connecting') {
        const startedAt = Number(progress.startedAt) || Date.now();
        return downloadDurationColor(Date.now() - startedAt);
      }
      if (progress.phase === 'downloading') return downloadDurationColor(progress.durationMs);
      return '';
    };
    const applyTestingMetric = (id) => {
      const progress = progressById.get(id);
      if (progress) {
        setMetric(
          id,
          'testing',
          describeProgress(progress),
          '正在下载完整更新压缩包测速',
          progressColor(progress)
        );
        return;
      }
      const stale = cacheEntries[id];
      if (stale?.status === 'success') {
        setMetric(id, 'testing', `${describeSuccess(stale)} · 更新中…`, '正在重新测速');
      } else {
        setMetric(id, 'testing', '连接中…', '正在连接并下载完整更新压缩包测速');
      }
    };
    const applyAutoTestingMetric = () => {
      const elapsedMs = Math.max(0, Date.now() - (testingStartedAt || Date.now()));
      setMetric(
        'auto',
        'testing',
        '连接中…',
        '正在测速可用更新源',
        downloadDurationColor(elapsedMs)
      );
    };
    let progressTicker = null;
    const stopProgressTicker = () => {
      if (progressTicker) {
        clearInterval(progressTicker);
        progressTicker = null;
      }
    };
    const tickProgressMetrics = () => {
      if (disposed) {
        stopProgressTicker();
        return;
      }
      for (const id of testingIds) {
        if (progressById.get(id)?.phase === 'connecting') applyTestingMetric(id);
      }
      if (testingIds.size && !sourceIds.some((id) => cacheEntries[id]?.status === 'success')) {
        applyAutoTestingMetric();
      }
    };
    const startProgressTicker = () => {
      stopProgressTicker();
      progressTicker = setInterval(tickProgressMetrics, 100);
    };
    const render = () => {
      if (disposed) return;
      for (const id of sourceIds) {
        if (testingIds.has(id)) {
          syncItemProgress(id, true);
          applyTestingMetric(id);
          continue;
        }
        syncItemProgress(id, false);
        const status = describeEntry(cacheEntries[id]);
        const entry = cacheEntries[id];
        const color = entryColor(entry)
          || (entry?.status === 'error' || entry?.errorCode === 'timeout' ? downloadDurationColor(Infinity) : '');
        setMetric(id, status.state, status.text, entry?.error || status.text, color);
      }
      const successes = sourceIds
        .map((id) => ({ id, entry: cacheEntries[id] }))
        .filter(({ entry }) => entry?.status === 'success')
        .sort((left, right) => Number(right.entry.speedBps) - Number(left.entry.speedBps));
      if (successes.length) {
        syncItemProgress('auto', false);
        const best = successes[0];
        const bestLabel = labels[best.id] || best.id;
        setAutoBadge(bestLabel);
        setMetric(
          'auto',
          'success',
          describeSuccess(best.entry),
          `自动模式并行下载同版本更新包；参考测速结果：${bestLabel}`,
          entryColor(best.entry)
        );
      } else if (testingIds.size) {
        syncItemProgress('auto', true);
        setAutoBadge('');
        applyAutoTestingMetric();
      } else if (sourceIds.every((id) => cacheEntries[id])) {
        syncItemProgress('auto', false);
        setAutoBadge('');
        setMetric('auto', 'error', '测速失败', '所有更新源测速失败');
      } else {
        syncItemProgress('auto', false);
        setAutoBadge('');
        const status = describeEntry(cacheEntries.auto);
        setMetric('auto', status.state, status.text);
      }
    };
    const renderCached = async () => {
      if (!sources?.readSpeedTestCache) return;
      const cache = await sources.readSpeedTestCache(area);
      if (disposed) return;
      cacheEntries = { ...cache.entries };
      render();
    };
    const refreshSpeedTests = async ({ force = false } = {}) => {
      if (!sources?.measureSourceSpeed || !sources?.isSpeedTestCacheFresh) return;
      const cache = await sources.readSpeedTestCache(area);
      if (disposed) return;
      cacheEntries = { ...cache.entries };
      render();
      const now = Date.now();
      const targets = sourceIds.filter((id) => force || !sources.isSpeedTestCacheFresh(cacheEntries[id], now));
      if (!targets.length) return;
      testingIds = new Set(targets);
      testingStartedAt = Date.now();
      for (const id of targets) progressById.delete(id);
      if (testButton) testButton.disabled = true;
      startProgressTicker();
      render();
      try {
        await Promise.all(targets.map(async id => {
          const entry = await sources.measureSourceSpeed(id, {
            storage: area,
            onProgress: (progress) => {
              if (disposed || !testingIds.has(id)) return;
              const previous = progressById.get(id);
              const nextProgress = progress.phase === 'connecting'
                ? {
                    ...progress,
                    startedAt: previous?.phase === 'connecting' && previous.startedAt
                      ? previous.startedAt
                      : Date.now()
                  }
                : progress;
              progressById.set(id, nextProgress);
              syncItemProgress(id, true);
              applyTestingMetric(id);
            }
          });
          if (disposed) return;
          cacheEntries[id] = entry;
          testingIds.delete(id);
          progressById.delete(id);
          render();
        }));
      } finally {
        stopProgressTicker();
        testingIds.clear();
        progressById.clear();
        if (testButton) testButton.disabled = root.classList.contains('is-disabled');
        render();
      }
    };
    testButton?.addEventListener('click', () => refreshSpeedTests({force:true}).catch(error => setMessage(error.message, false)));
    root.addEventListener('change', (event) => {
      const input = event.target;
      if (!input || input.name !== 'updaterProxyMode' || input.checked !== true) return;
      const mode = applyMode(input.value);
      Promise.resolve(area.set({ [STORAGE_KEY]: mode })).catch(() => {});
      setMessage('已应用更新代理设置');
    });

    const storageListener = (changes, areaName) => {
      if (disposed || (areaName && areaName !== 'local')) return;
      if (changes?.[STORAGE_KEY]) applyMode(changes[STORAGE_KEY].newValue);
      const cacheKey = sources?.SPEED_CACHE_KEY || 'updaterProxySpeedTests';
      if (changes?.[cacheKey]) {
        const next = sources?.normalizeSpeedCache
          ? sources.normalizeSpeedCache(changes[cacheKey].newValue)
          : { entries: changes[cacheKey].newValue?.entries || {} };
        cacheEntries = { ...next.entries };
        render();
      }
    };
    global.chrome?.storage?.onChanged?.addListener?.(storageListener);

    const ready = (async () => {
      try {
        const stored = await area.get(STORAGE_KEY);
        if (!disposed) applyMode(stored?.[STORAGE_KEY]);
      } catch {}
    })();
    void ready.then(async () => {
      if (!disposed) await renderCached();
      if (!disposed) await refreshSpeedTests();
    }).catch(error => setMessage(error.message, false));

    return {
      ready,
      applyMode,
      getMode: () => radios().find((input) => input.checked)?.value || 'auto',
      setDisabled,
      refreshSpeedTests,
      render,
      dispose() {
        disposed = true;
        stopProgressTicker();
        global.chrome?.storage?.onChanged?.removeListener?.(storageListener);
      }
    };
  }

  global.BjtuUpdaterProxyOptions = Object.freeze({
    STORAGE_KEY,
    formatLatency,
    formatSpeed,
    init
  });
})(globalThis);
