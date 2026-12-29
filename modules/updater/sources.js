(function (global) {
  'use strict';
  if (global.BjtuUpdaterSources) return;

  const STORAGE_KEY = 'updaterProxyMode';
  const DEFAULT_MODE = 'auto';
  const GITHUB_RAW_ROOT = 'https://raw.githubusercontent.com/s1y4x1/s1y4x1.github.io/main/';
  const SITE_ROOT = 'https://s1y4x1.github.io/';
  const RELEASE_FILE = 'release.json';
  const PROXIES = Object.freeze([
    Object.freeze({ id: 'gh-proxy.com', prefix: 'https://gh-proxy.com/' }),
    Object.freeze({ id: 'ghproxy.net', prefix: 'https://ghproxy.net/' }),
    Object.freeze({ id: 'githubproxy.cc', prefix: 'https://githubproxy.cc/' })
  ]);
  const MODES = Object.freeze(['auto', 'github', 'site', ...PROXIES.map((proxy) => proxy.id)]);
  const PROXY_BY_ID = new Map(PROXIES.map((proxy) => [proxy.id, proxy]));
  const OPTION_LABELS = Object.freeze({
    auto: '自动',
    github: 'Github Raw',
    site: 's1y4x1.github.io',
    'gh-proxy.com': 'gh-proxy.com',
    'ghproxy.net': 'ghproxy.net',
    'githubproxy.cc': 'githubproxy.cc'
  });
  const SPEED_TEST_SOURCE_IDS = Object.freeze(['github', 'site', ...PROXIES.map((proxy) => proxy.id)]);
  const SPEED_CACHE_KEY = 'updaterProxySpeedTests';
  const SPEED_CACHE_TTL_MS = 30 * 60 * 1000;
  const SPEED_FAILURE_TTL_MS = 5 * 60 * 1000;
  const RELEASE_FETCH_TIMEOUT_MS = 8000;
  const SPEED_TEST_TIMEOUT_MS = 10000;

  function normalizeProxyMode(value) {
    const text = String(value ?? '').trim();
    return MODES.includes(text) ? text : DEFAULT_MODE;
  }

  function getStorageArea(storage) {
    if (storage && typeof storage.get === 'function' && typeof storage.set === 'function') return storage;
    const area = global.chrome?.storage?.local;
    return area && typeof area.get === 'function' && typeof area.set === 'function' ? area : null;
  }

  async function getProxyMode(storage) {
    try {
      const area = getStorageArea(storage);
      if (!area) return DEFAULT_MODE;
      const stored = await area.get(STORAGE_KEY);
      return normalizeProxyMode(stored?.[STORAGE_KEY]);
    } catch {
      return DEFAULT_MODE;
    }
  }

  function stripKnownProxy(url) {
    for (const proxy of PROXIES) {
      if (url.startsWith(proxy.prefix)) return url.slice(proxy.prefix.length);
    }
    return url;
  }

  function toGitHubUrl(rawUrl) {
    const input = String(rawUrl || '').trim();
    if (!input) return '';
    const unwrapped = stripKnownProxy(input);
    let url;
    try {
      url = new URL(unwrapped);
    } catch {
      return unwrapped;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return unwrapped;
    const host = url.hostname.toLowerCase();
    if (host === 's1y4x1.github.io') {
      const path = url.pathname.replace(/^\/+/, '');
      if (path) return `${GITHUB_RAW_ROOT}${path}${url.search}`;
    }
    if (host === 'raw.githubusercontent.com' && url.pathname.startsWith('/s1y4x1/s1y4x1.github.io/')) {
      const path = url.pathname.slice('/s1y4x1/s1y4x1.github.io/'.length)
        .replace(/^(?:refs\/heads\/)?main\//, '');
      if (path) return `${GITHUB_RAW_ROOT}${path}${url.search}`;
    }
    if (host === 'github.com') {
      const match = url.pathname.match(/^\/s1y4x1\/s1y4x1\.github\.io\/raw\/(?:refs\/heads\/)?main\/(.+)$/);
      if (match) return `${GITHUB_RAW_ROOT}${match[1]}${url.search}`;
      if (url.pathname.startsWith('/s1y4x1/BJTU-course-assistant/archive/')) return url.href;
    }
    if (host === 'codeload.github.com') {
      const match = url.pathname.match(/^\/s1y4x1\/BJTU-course-assistant\/zip\/(.+)$/);
      if (match) {
        const ref = match[1].replace(/^refs\/(?:heads|tags)\//, '');
        return `https://github.com/s1y4x1/BJTU-course-assistant/archive/${ref}.zip`;
      }
    }
    return url.href;
  }

  function sourceUrl(sourceId, resource) {
    const path = String(resource || '').replace(/^\/+/, '');
    const githubUrl = `${GITHUB_RAW_ROOT}${path}`;
    if (sourceId === 'github') return githubUrl;
    if (sourceId === 'site') return `${SITE_ROOT}${path}`;
    const proxy = PROXY_BY_ID.get(sourceId);
    return proxy ? `${proxy.prefix}${githubUrl}` : githubUrl;
  }

  function releaseSourceGroups(mode) {
    const normalized = normalizeProxyMode(mode);
    if (normalized === 'auto') {
      return [
        ['github', 'site'].map((id) => ({ id, url: sourceUrl(id, RELEASE_FILE) })),
        PROXIES.map((proxy) => ({ id: proxy.id, url: sourceUrl(proxy.id, RELEASE_FILE) }))
      ];
    }
    return [[{ id: normalized, url: sourceUrl(normalized, RELEASE_FILE) }]];
  }

  function releaseSources(mode) {
    return releaseSourceGroups(mode).flat();
  }

  function routeReleaseUrl(sourceId, rawUrl) {
    const raw = String(rawUrl || '').trim();
    if (!raw) return raw;
    const id = normalizeProxyMode(sourceId);
    if (id === 'auto') return raw;
    const canonical = toGitHubUrl(raw);
    if (id === 'github') return canonical;
    if (id === 'site') {
      if (canonical.startsWith(GITHUB_RAW_ROOT)) return `${SITE_ROOT}${canonical.slice(GITHUB_RAW_ROOT.length)}`;
      return stripKnownProxy(raw);
    }
    const proxy = PROXY_BY_ID.get(id);
    if (proxy && /^https?:\/\//i.test(canonical)) return `${proxy.prefix}${canonical}`;
    return raw;
  }

  function resolveDownloadUrl(mode, rawUrl) {
    const raw = String(rawUrl || '').trim();
    if (!raw) return raw;
    const normalized = normalizeProxyMode(mode);
    if (normalized === 'auto') return raw;
    return routeReleaseUrl(normalized, raw);
  }

  function downloadCandidates(mode, rawUrl, options = {}) {
    const raw = String(rawUrl || '').trim();
    if (!raw) return [];
    const normalized = normalizeProxyMode(mode);
    if (normalized !== 'auto') return [resolveDownloadUrl(normalized, raw)];
    const canonical = toGitHubUrl(raw);
    const unwrapped = stripKnownProxy(raw);
    const urls = [];
    const add = (url) => {
      if (url && /^https?:\/\//i.test(url) && !urls.includes(url)) urls.push(url);
    };
    if (unwrapped.startsWith(SITE_ROOT) && canonical.startsWith(GITHUB_RAW_ROOT)) {
      add(unwrapped);
      add(canonical);
      if (canonical.startsWith(GITHUB_RAW_ROOT)) {
        add(`${SITE_ROOT}${canonical.slice(GITHUB_RAW_ROOT.length)}`);
      }
    } else {
      add(canonical);
      if (canonical.startsWith(GITHUB_RAW_ROOT)) {
        add(`${SITE_ROOT}${canonical.slice(GITHUB_RAW_ROOT.length)}`);
      }
    }
    const allowed = options && (options.allowedProxyIds ?? options.proxyIds);
    if (allowed !== undefined && allowed !== null && /^https?:\/\//i.test(canonical)) {
      const requested = allowed instanceof Set ? [...allowed] : (Array.isArray(allowed) ? allowed : []);
      for (const id of requested) {
        const proxy = PROXY_BY_ID.get(String(id || ''));
        if (proxy) add(`${proxy.prefix}${canonical}`);
      }
    }
    return urls;
  }

  function firstSuccessful(tasks) {
    const list = Array.from(tasks || []);
    if (!list.length) return Promise.reject(new Error('没有可用的更新源'));
    return new Promise((resolve, reject) => {
      const status = new Array(list.length).fill('pending');
      const results = new Array(list.length);
      const errors = new Array(list.length);
      let done = false;
      const evaluate = () => {
        if (done) return;
        for (let index = 0; index < list.length; index += 1) {
          if (status[index] === 'pending') return;
          if (status[index] === 'fulfilled') {
            done = true;
            resolve(results[index]);
            return;
          }
        }
        done = true;
        reject(errors[0] || new Error('没有可用的更新源'));
      };
      list.forEach((task, index) => {
        Promise.resolve(task).then(
          (value) => {
            status[index] = 'fulfilled';
            results[index] = value;
            evaluate();
          },
          (error) => {
            status[index] = 'rejected';
            errors[index] = error;
            evaluate();
          }
        );
      });
    });
  }

  function normalizeMetadataText(value) {
    return String(value ?? '')
      .replace(/^\uFEFF/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeMetadataUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    try {
      return toGitHubUrl(raw).replace(/\/+$/, '');
    } catch {
      return raw.replace(/\/+$/, '');
    }
  }

  function normalizeReleaseMetadata(value) {
    let data = value;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data.replace(/^\uFEFF/, ''));
      } catch {
        return null;
      }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return {
      ver: normalizeMetadataText(data.ver),
      name: normalizeMetadataText(data.name),
      desc: normalizeMetadataText(data.desc),
      time: normalizeMetadataText(data.time),
      url: normalizeMetadataUrl(data.url),
      reload: normalizeReload(data.reload),
      force: data.force === true,
      clean: data.clean === true
    };
  }

  function releaseMetadataMatches(left, right) {
    const a = normalizeReleaseMetadata(left);
    const b = normalizeReleaseMetadata(right);
    if (!a || !b || !a.ver || !a.url) return false;
    return a.ver === b.ver
      && a.name === b.name
      && a.desc === b.desc
      && a.time === b.time
      && a.url === b.url
      && a.reload === b.reload
      && a.force === b.force
      && a.clean === b.clean;
  }

  function createSpeedError(message, code) {
    const error = new Error(message);
    error.speedErrorCode = code;
    return error;
  }

  async function fetchReleaseJson(sourceId, options = {}) {
    const id = normalizeProxyMode(sourceId);
    if (id === 'auto') throw createSpeedError('无法直接读取自动模式更新信息', 'invalid');
    const fetchImpl = options.fetchImpl || global.fetch;
    if (typeof fetchImpl !== 'function') throw createSpeedError('当前环境不支持网络请求', 'network');
    const timeoutMs = Math.max(1, Number(options.timeoutMs) || RELEASE_FETCH_TIMEOUT_MS);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchImpl(sourceUrl(id, RELEASE_FILE), {
        cache: 'no-store',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response?.ok) throw createSpeedError(`HTTP ${response?.status || 0}`, 'http');
      const text = String(await response.text()).replace(/^\uFEFF/, '');
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw createSpeedError('release.json 解析失败', 'invalid');
      }
      if (!data || typeof data !== 'object' || !String(data.ver || '').trim()) {
        throw createSpeedError('release.json 缺少版本信息', 'invalid');
      }
      return { sourceId: id, url: sourceUrl(id, RELEASE_FILE), data, normalized: normalizeReleaseMetadata(data) };
    } catch (error) {
      if (timedOut || error?.name === 'AbortError') throw createSpeedError('请求超时', 'timeout');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function resolveDownloadCandidates(mode, rawUrl, options = {}) {
    const normalized = normalizeProxyMode(mode);
    if (normalized !== 'auto') return downloadCandidates(normalized, rawUrl);
    const metadata = async id => {
      if (options[id + 'Metadata']) return options[id + 'Metadata'];
      try {
        return (await fetchReleaseJson(id, {fetchImpl:options.fetchImpl, timeoutMs:options.metadataTimeoutMs})).data;
      } catch { return null; }
    };
    const ids = ['github', 'site', ...PROXIES.map(p => p.id)];
    const records = await Promise.all(ids.map(metadata));
    const reference = options.releaseMetadata || records[0] || records[1];
    const urls = ids.filter((id, i) => releaseMetadataMatches(records[i], reference))
      .map(id => routeReleaseUrl(id, rawUrl));
    return [...new Set(urls.length ? urls : [rawUrl])];
  }

  function normalizeSpeedEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const testedAt = Number(entry.testedAt) || 0;
    if (!testedAt) return null;
    if (entry.status === 'success') {
      const speedBps = Number(entry.speedBps);
      const latencyMs = Number(entry.latencyMs);
      if (!(speedBps > 0) || !(latencyMs >= 0)) return null;
      const bytes = Math.max(0, Number(entry.bytes) || 0);
      const hasDuration = entry.durationMs !== null && entry.durationMs !== undefined && entry.durationMs !== '';
      const durationMs = hasDuration && Number.isFinite(Number(entry.durationMs)) && Number(entry.durationMs) >= 0
        ? Number(entry.durationMs)
        : (bytes > 0 ? bytes * 1000 / speedBps : latencyMs);
      return {
        status: 'success',
        latencyMs,
        speedBps,
        bytes,
        durationMs,
        testedAt,
        expiresAt: Number(entry.expiresAt) || testedAt + SPEED_CACHE_TTL_MS
      };
    }
    if (entry.status === 'error') {
      return {
        status: 'error',
        errorCode: String(entry.errorCode || 'network'),
        error: String(entry.error || '测速失败'),
        testedAt,
        expiresAt: Number(entry.expiresAt) || testedAt + SPEED_FAILURE_TTL_MS
      };
    }
    return null;
  }

  function normalizeSpeedCache(raw) {
    const sourceEntries = raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object'
      ? raw.entries : {};
    const entries = {};
    for (const id of SPEED_TEST_SOURCE_IDS) {
      const entry = normalizeSpeedEntry(sourceEntries[id]);
      if (entry) entries[id] = entry;
    }
    return {
      version: 1,
      updatedAt: Number(raw?.updatedAt) || 0,
      entries
    };
  }

  async function readSpeedTestCache(storage) {
    try {
      const area = getStorageArea(storage);
      if (!area) return normalizeSpeedCache(null);
      const stored = await area.get(SPEED_CACHE_KEY);
      return normalizeSpeedCache(stored?.[SPEED_CACHE_KEY]);
    } catch {
      return normalizeSpeedCache(null);
    }
  }

  let speedWriteChain = Promise.resolve();
  function saveSpeedTestEntry(sourceId, entry, storage) {
    const run = async () => {
      const area = getStorageArea(storage);
      const normalizedEntry = normalizeSpeedEntry(entry);
      if (!area || !normalizedEntry) return null;
      const stored = await area.get(SPEED_CACHE_KEY);
      const cache = normalizeSpeedCache(stored?.[SPEED_CACHE_KEY]);
      cache.entries[sourceId] = normalizedEntry;
      cache.updatedAt = Date.now();
      await area.set({ [SPEED_CACHE_KEY]: cache });
      return cache;
    };
    const next = speedWriteChain.catch(() => {}).then(run);
    speedWriteChain = next.catch(() => {});
    return next;
  }

  function isSpeedTestCacheFresh(entry, now = Date.now()) {
    const normalized = normalizeSpeedEntry(entry);
    return !!normalized && Number(normalized.expiresAt) > Number(now);
  }

  function currentPerfTime() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now() : Date.now();
  }

  async function measureSourceSpeed(sourceId, options = {}) {
    const id = normalizeProxyMode(sourceId);
    const testedAt = Date.now();
    const persist = options.save !== false;
    const storage = options.storage;
    const finish = async (entry) => {
      if (persist) await saveSpeedTestEntry(id, entry, storage).catch(() => {});
      return entry;
    };
    if (!SPEED_TEST_SOURCE_IDS.includes(id)) {
      return finish({
        status: 'error',
        errorCode: 'invalid',
        error: '不支持的测速来源',
        testedAt,
        expiresAt: testedAt + SPEED_FAILURE_TTL_MS
      });
    }
    const notify = (progress) => {
      try { options.onProgress?.(progress); } catch {}
    };
    notify({ phase: 'connecting', loaded: 0, total: 0, percent: 0 });
    const fetchImpl = options.fetchImpl || global.fetch;
    let controller = null;
    let timer = null;
    let reader = null;
    let timedOut = false;
    try {
      if (typeof fetchImpl !== 'function') throw createSpeedError('当前环境不支持网络请求', 'network');
      const release = await fetchReleaseJson(id, {
        fetchImpl,
        timeoutMs: options.metadataTimeoutMs || RELEASE_FETCH_TIMEOUT_MS
      });
      const rawArchiveUrl = String(release?.data?.url || '').trim();
      if (!/^https?:\/\//i.test(rawArchiveUrl)) throw createSpeedError('更新下载地址无效', 'invalid');
      const archiveUrl = routeReleaseUrl(id, rawArchiveUrl);
      controller = new AbortController();
      const idleTimeout = Math.max(1, Number(options.timeoutMs) || SPEED_TEST_TIMEOUT_MS);
      const armTimeout = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, idleTimeout);
      };
      armTimeout();
      const startedAt = currentPerfTime();
      const response = await fetchImpl(archiveUrl, {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal
      });
      if (!response?.ok) throw createSpeedError(`HTTP ${response?.status || 0}`, 'http');
      const headerLength = Number(response.headers?.get?.('content-length'));
      const totalBytes = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : 0;
      const reportDownload = (loaded, at) => notify({
        phase: 'downloading',
        loaded,
        total: totalBytes,
        percent: totalBytes > 0 ? Math.max(0, Math.min(100, loaded * 100 / totalBytes)) : null,
        speedBps: Math.max(1, Math.round(loaded * 1000 / Math.max(1, at - startedAt))),
        durationMs: Math.max(0, at - startedAt)
      });
      let firstByteAt = 0;
      let lastByteAt = 0;
      let received = 0;
      const prefix = [];
      if (response.body && typeof response.body.getReader === 'function') {
        reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
          const at = currentPerfTime();
          if (!firstByteAt) firstByteAt = at;
          if (prefix.length < 2) {
            for (let index = 0; index < chunk.length && prefix.length < 2; index += 1) {
              prefix.push(chunk[index]);
            }
          }
          received += chunk.byteLength;
          lastByteAt = at;
          armTimeout();
          reportDownload(received, at);
        }
      } else {
        const buffer = new Uint8Array(await response.arrayBuffer());
        const at = currentPerfTime();
        if (buffer.byteLength) {
          firstByteAt = at;
          lastByteAt = at;
          received = buffer.byteLength;
          if (buffer.byteLength > 0) prefix.push(buffer[0]);
          if (buffer.byteLength > 1) prefix.push(buffer[1]);
          reportDownload(received, at);
        }
      }
      if (!received) {
        if (timedOut) throw createSpeedError('测速超时', 'timeout');
        throw createSpeedError('未收到更新包数据', 'empty');
      }
      if (prefix.length < 2 || prefix[0] !== 0x50 || prefix[1] !== 0x4b) {
        throw createSpeedError('返回内容不是有效的更新压缩包', 'invalid-archive');
      }
      const latencyMs = Math.max(1, Math.round(firstByteAt - startedAt));
      const elapsedMs = Math.max(1, lastByteAt - startedAt);
      const speedBps = Math.max(1, Math.round(received * 1000 / elapsedMs));
      return finish({
        status: 'success',
        latencyMs,
        speedBps,
        bytes: received,
        durationMs: elapsedMs,
        testedAt,
        expiresAt: testedAt + SPEED_CACHE_TTL_MS
      });
    } catch (error) {
      const code = error?.speedErrorCode
        || ((timedOut || error?.name === 'AbortError' || error?.code === 'timeout') ? 'timeout' : 'network');
      const message = timedOut || code === 'timeout'
        ? '测速超时'
        : String(error?.message || error || '测速失败');
      return finish({
        status: 'error',
        errorCode: code,
        error: message,
        testedAt,
        expiresAt: testedAt + SPEED_FAILURE_TTL_MS
      });
    } finally {
      if (timer) clearTimeout(timer);
      try { if (reader?.cancel) await reader.cancel(); } catch {}
      try { controller?.abort?.(); } catch {}
    }
  }

  async function runSpeedTests(options = {}) {
    const storage = options.storage;
    const ids = (Array.isArray(options.sourceIds) ? options.sourceIds : SPEED_TEST_SOURCE_IDS)
      .map((id) => String(id))
      .filter((id) => SPEED_TEST_SOURCE_IDS.includes(id));
    const cache = await readSpeedTestCache(storage);
    const now = Date.now();
    const targets = ids.filter((id) => options.force === true || !isSpeedTestCacheFresh(cache.entries[id], now));
    const entries = { ...cache.entries };
    if (!targets.length) return { entries, tested: [], cache };
    try { options.onTesting?.(targets.slice(), { ...entries }); } catch {}
    await Promise.all(targets.map(async (id) => {
      const entry = await measureSourceSpeed(id, { ...options, storage, save: true });
      entries[id] = entry;
      try { options.onResult?.(id, entry); } catch {}
    }));
    return { entries, tested: targets, cache: await readSpeedTestCache(storage) };
  }

  async function raceDownloads(urls, {validate, onProgress, readError, signal, expectedSize = 0, label = '资源'}) {
    const start = performance.now();
    const active = urls.map(url => ({url, controller:new AbortController(), loaded:0, total:0}));
    let last = -Infinity;
    function update(done) {
      const elapsed = performance.now() - start;
      if (!done && elapsed - last < 150) return;
      last = elapsed;
      const live = active.filter(t => !t.controller.signal.aborted);
      const size = Math.max(0, ...live.map(t => t.total));
      const eta = t => t.loaded && size ? Math.max(0, (t.total || size) - t.loaded) / t.loaded : Infinity;
      live.sort((a,b) => eta(a) - eta(b) || b.loaded - a.loaded);
      const leader = done || live[0];
      if (!leader) return;
      if (!done && elapsed >= 3000 && leader.loaded && leader.loaded !== leader.total) {
        for (const other of live.slice(1)) {
          if (eta(other) > eta(leader) || (!size && other.loaded < leader.loaded)) other.controller.abort();
        }
      }
      const loaded = leader.loaded, total = done ? loaded : leader.total;
      Promise.resolve(onProgress?.({loaded, total, speed:loaded * 1000 / Math.max(1,elapsed),
        percent:total ? Math.min(100, loaded * 100 / total) : null})).catch(console.warn);
    }
    const timer = setInterval(() => update(), 200);
    try {
      return await Promise.any(active.map(async task => {
        const {url,controller} = task;
        const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        let timeout;
        const reset = () => {
          clearTimeout(timeout);
          timeout = setTimeout(() => controller.abort(new Error(`下载${label}超时`)), 30000);
        };
        reset();
        try {
          const response = await fetch(url, {cache:'no-store',credentials:'omit',signal:requestSignal});
          if (!response.ok) {
            const error = new Error(`下载${label}失败（HTTP ` + response.status + '）');
            error.sourceResponseText = await readError?.(response);
            throw error;
          }
          task.total = Number(response.headers.get('content-length')) || expectedSize;
          const bytes = await global.BjtuStreamResponse.readResponse(response, {
            signal:requestSignal, total:task.total, fallbackActualSize:false,
            onProgress({loaded}) { reset(); task.loaded = loaded; update(); }
          });
          requestSignal.throwIfAborted();
          const value = await validate(bytes);
          requestSignal.throwIfAborted();
          task.loaded = bytes.byteLength;
          update(task);
          return {url, bytes, value};
        } finally {
          clearTimeout(timeout);
          controller.abort();
        }
      }));
    } catch (error) {
      signal?.throwIfAborted();
      const failure = error.errors?.find(e => e.name !== 'AbortError') || error;
      if (urls.includes('https://s1y4x1.github.io/BJTU-course-assistant-main.zip'))
        throw new Error(failure.message + '；请将下载源切换为「开发版」后重试');
      throw failure;
    } finally {
      clearInterval(timer);
      active.forEach(task => task.controller.abort());
    }
  }

  function downloadAsset(url, options) {
    const cdn = /^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)(?:@([^/]+))?\/(.+)$/.exec(url);
    if (!cdn && !/^https:\/\/(?:raw\.githubusercontent\.com\/|github\.com\/[^/]+\/[^/]+\/raw\/|s1y4x1\.github\.io\/assets\/)/.test(url)) return null;
    const raw = cdn ? `https://raw.githubusercontent.com/${cdn[1]}/${cdn[2]}/${cdn[3] || 'master'}/${cdn[4]}` : url;
    return getProxyMode().then(async mode => {
      const urls = downloadCandidates(mode, raw, {allowedProxyIds: PROXIES.map(proxy => proxy.id)});
      if (cdn && mode === 'auto') urls.unshift(url);
      if (cdn && mode === 'site') urls[0] = url;
      const winner = await raceDownloads(urls, options);
      return winner.bytes;
    });
  }

  function normalizeReload(value) {
    return value === 'auto' ? 'auto' : value !== false;
  }
  global.BjtuUpdaterSources = Object.freeze({
    normalizeReload,
    raceDownloads, downloadAsset,
    STORAGE_KEY,
    DEFAULT_MODE,
    MODES,
    OPTION_LABELS,
    PROXIES,
    SPEED_CACHE_KEY,
    SPEED_CACHE_TTL_MS,
    SPEED_FAILURE_TTL_MS,
    SPEED_TEST_SOURCE_IDS,
    normalizeProxyMode,
    getProxyMode,
    toGitHubUrl,
    releaseSourceGroups,
    releaseSources,
    routeReleaseUrl,
    resolveDownloadUrl,
    downloadCandidates,
    firstSuccessful,
    normalizeReleaseMetadata,
    releaseMetadataMatches,
    fetchReleaseJson,
    resolveDownloadCandidates,
    normalizeSpeedCache,
    readSpeedTestCache,
    saveSpeedTestEntry,
    isSpeedTestCacheFresh,
    measureSourceSpeed,
    runSpeedTests
  });
})(globalThis);
