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
    const render = () => {
      if (disposed) return;
      const metricElements = new Map(
        [...root.querySelectorAll('[data-proxy-metrics]')]
          .map((element) => [element.dataset.proxyMetrics, element])
      );
      const setMetric = (id, state, text, detail = '') => {
        const element = metricElements.get(id);
        if (!element) return;
        element.dataset.state = state;
        element.textContent = text;
        element.title = detail || text;
      };
      for (const id of sourceIds) {
        if (testingIds.has(id)) {
          const stale = cacheEntries[id];
          if (stale?.status === 'success') {
            setMetric(id, 'testing', `${describeSuccess(stale)} · 更新中…`, '正在重新测速');
          } else {
            setMetric(id, 'testing', '测速中…', '正在下载更新压缩包采样测速');
          }
          continue;
        }
        const status = describeEntry(cacheEntries[id]);
        setMetric(id, status.state, status.text, cacheEntries[id]?.error || status.text);
      }
      const successes = sourceIds
        .map((id) => ({ id, entry: cacheEntries[id] }))
        .filter(({ entry }) => entry?.status === 'success')
        .sort((left, right) => Number(right.entry.speedBps) - Number(left.entry.speedBps));
      if (successes.length) {
        const best = successes[0];
        setMetric(
          'auto',
          'success',
          `最快 ${labels[best.id] || best.id} · ${describeSuccess(best.entry)}`,
          `自动模式并行下载同版本更新包，当前最快：${labels[best.id] || best.id}`
        );
      } else if (testingIds.size) {
        setMetric('auto', 'testing', '测速中…', '正在测速可用更新源');
      } else if (sourceIds.every((id) => cacheEntries[id])) {
        setMetric('auto', 'error', '测速失败', '所有更新源测速失败');
      } else {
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
      if (testButton) testButton.disabled = true;
      render();
      try {
        await Promise.all(targets.map(async id => {
          const entry = await sources.measureSourceSpeed(id, {storage:area});
          if (disposed) return;
          cacheEntries[id] = entry;
          testingIds.delete(id);
          render();
        }));
      } finally {
        testingIds.clear();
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
        for (const id of Object.keys(cacheEntries)) {
          if (!testingIds.has(id) || cacheEntries[id]?.status) testingIds.delete(id);
        }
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
