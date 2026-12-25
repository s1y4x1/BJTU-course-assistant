(function (global) {
  'use strict';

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

  function normalizeProxyMode(value) {
    const text = String(value ?? '').trim();
    return MODES.includes(text) ? text : DEFAULT_MODE;
  }

  async function getProxyMode(storage) {
    try {
      const area = storage || global.chrome?.storage?.local;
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

  function downloadCandidates(mode, rawUrl) {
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
    if (/^https?:\/\//i.test(canonical)) {
      for (const proxy of PROXIES) add(`${proxy.prefix}${canonical}`);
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

  global.BjtuUpdaterSources = Object.freeze({
    STORAGE_KEY,
    DEFAULT_MODE,
    MODES,
    normalizeProxyMode,
    getProxyMode,
    toGitHubUrl,
    releaseSourceGroups,
    releaseSources,
    routeReleaseUrl,
    resolveDownloadUrl,
    downloadCandidates,
    firstSuccessful
  });
})(globalThis);
