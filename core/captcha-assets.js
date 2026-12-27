(function initBjtuCaptchaAssets(global) {
  'use strict';

  const { readStoreValue, writeStoreValue, deleteStoreValue, deleteIndexedDatabase,
    fetchBytes, validateAsset } = global.BjtuAssetStore.create({
    storageLabel: '验证码识别模型',
    downloadLabel: '验证码识别资源'
  });

  const MODEL_VERSION_KEY = 'captchaModelVersion';
  const DEFAULT_MODEL_VERSION = '4.0.0_fast';
  const MODEL_DB_NAME = 'BJTUCA-Captcha';
  const MODEL_DB_STORE = 'assets';
  const CORE_RELATIVE_PATH = 'modules/captcha/vendor/tesseract-core-simd.wasm.js';
  const CORE_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd.wasm.js';
  const CORE_SIZE = 4735153;
  const CORE_SHA256 = '63F232C4F7A97B04E52EB940202700B2C6239783A75D0FF0553274FAC530CD5C';
  const MODEL_PACKAGE = '@tesseract.js-data/eng';
  const MODEL_SOURCE_API = `https://data.jsdelivr.com/v1/package/npm/${MODEL_PACKAGE}`;
  const MODEL_CATALOG_CACHE_KEY = 'captchaModelCatalog';
  const modelDownloadPromises = new Map();
  const modelDownloadControllers = new Map();
  let modelCatalogLoadPromise = null;
  let modelCatalogRefreshPromise = null;

  const FALLBACK_MODEL_VERSIONS = Object.freeze({
    '4.0.0_fast': Object.freeze({
      label: '原内置模型，推荐',
      url: 'https://cdn.jsdelivr.net/gh/naptha/tessdata/4.0.0_fast/eng.traineddata.gz',
      size: 1984273,
      sha256: '18C1AC52B75E35D44735FB6C2A60ACFAF23033524653200738E98F0243EDB75B'
    }),
    '4.0.0_best_int': Object.freeze({
      label: 'LSTM 精简版',
      url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz',
      size: 2952873,
      sha256: '45B4CB346724AC1774F1C36F42F182B887BCDB28EBE63E6FFF90AC41F3FCFF91'
    }),
    '4.0.0': Object.freeze({
      label: '完整版',
      url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0/eng.traineddata.gz',
      size: 10923060,
      sha256: 'ED350F3752F81EE8F38769EDC14D92D997DABABE23B565C59879372CC46A2468'
    })
  });
  let modelVersions = FALLBACK_MODEL_VERSIONS;

  function normalizeVersion(value) {
    const version = String(value || '');
    return modelVersions[version] ? version : DEFAULT_MODEL_VERSION;
  }

  function sourceLabel(version) {
    if (version === DEFAULT_MODEL_VERSION) return '原内置模型，推荐';
    if (/_best_int$/i.test(version)) return 'LSTM 精简版';
    if (/_fast_int$/i.test(version)) return 'LSTM 快速版';
    return '完整版';
  }

  function base64Sha256ToHex(value) {
    return [...Uint8Array.from(atob(String(value || '')), (char) => char.charCodeAt(0))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }

  function orderModelVersions(definitions) {
    const combined = {
      [DEFAULT_MODEL_VERSION]: FALLBACK_MODEL_VERSIONS[DEFAULT_MODEL_VERSION],
      ...definitions
    };
    return Object.freeze(Object.fromEntries(Object.entries(combined).sort(([left], [right]) => {
      if (left === DEFAULT_MODEL_VERSION) return -1;
      if (right === DEFAULT_MODEL_VERSION) return 1;
      return right.localeCompare(left, undefined, { numeric: true });
    })));
  }

  function normalizeCachedModelVersions(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const definitions = {};
    for (const [version, definition] of Object.entries(raw)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version)
          || !definition || typeof definition !== 'object') continue;
      const url = String(definition.url || '');
      const size = Number(definition.size);
      const sha256 = String(definition.sha256 || '').toUpperCase();
      if (!/^https:\/\//.test(url) || !Number.isFinite(size) || size <= 0
          || !/^[0-9A-F]{64}$/.test(sha256)) continue;
      definitions[version] = Object.freeze({
        label: String(definition.label || sourceLabel(version)),
        url,
        size,
        sha256,
        ...(typeof definition.packageVersion === 'string' && definition.packageVersion
          ? { packageVersion: definition.packageVersion }
          : {})
      });
    }
    return Object.keys(definitions).length ? orderModelVersions(definitions) : null;
  }

  async function fetchModelVersions() {
    const metadataResponse = await fetch(MODEL_SOURCE_API, { cache: 'no-store', credentials: 'omit' });
    if (!metadataResponse.ok) throw new Error(`识别模型源 HTTP ${metadataResponse.status}`);
    const metadata = await metadataResponse.json();
    const packageVersion = String(metadata?.tags?.latest || '').trim();
    if (!packageVersion) throw new Error('识别模型源未返回最新版本');
    const filesResponse = await fetch(`${MODEL_SOURCE_API}@${encodeURIComponent(packageVersion)}/flat`, {
      cache: 'no-store',
      credentials: 'omit'
    });
    if (!filesResponse.ok) throw new Error(`识别模型文件清单 HTTP ${filesResponse.status}`);
    const payload = await filesResponse.json();
    const definitions = {};
    for (const file of Array.isArray(payload?.files) ? payload.files : []) {
      const match = String(file?.name || '').match(/^\/([^/]+)\/eng\.traineddata\.gz$/i);
      const size = Number(file?.size || 0);
      if (!match || size <= 0 || !file?.hash) continue;
      const version = match[1];
      definitions[version] = Object.freeze({
        label: sourceLabel(version),
        url: `https://cdn.jsdelivr.net/npm/${MODEL_PACKAGE}@${packageVersion}/${version}/eng.traineddata.gz`,
        size,
        sha256: base64Sha256ToHex(file.hash),
        packageVersion
      });
    }
    if (!Object.keys(definitions).length) throw new Error('识别模型源中没有可用模型');
    return orderModelVersions(definitions);
  }

  async function loadCachedModelVersions() {
    try {
      const stored = await chrome.storage.local.get(MODEL_CATALOG_CACHE_KEY);
      const cached = normalizeCachedModelVersions(stored?.[MODEL_CATALOG_CACHE_KEY]);
      if (cached) modelVersions = cached;
    } catch {}
    return modelVersions;
  }

  function refreshModelVersions() {
    if (!modelCatalogRefreshPromise) {
      modelCatalogRefreshPromise = fetchModelVersions().then(async (fresh) => {
        modelVersions = fresh;
        try {
          await chrome.storage.local.set({ [MODEL_CATALOG_CACHE_KEY]: fresh });
        } catch {}
        return fresh;
      }).catch((error) => {
        console.info('[bjtu] captcha model source unavailable, using cached catalog:', String(error?.message || error));
        return modelVersions;
      });
    }
    return modelCatalogRefreshPromise;
  }

  function getModelVersions() {
    if (!modelCatalogLoadPromise) {
      modelCatalogLoadPromise = (async () => {
        await loadCachedModelVersions();
        // Return the cached/fallback catalog immediately; refresh the remote
        // catalog in the background so UI and recognition need not wait on network.
        void refreshModelVersions();
        return modelVersions;
      })();
    }
    return modelCatalogLoadPromise;
  }

  function modelStorageKey(version) {
    return `eng.traineddata.gz:${normalizeVersion(version)}`;
  }

  async function getSelectedModelVersion() {
    await getModelVersions();
    const stored = await chrome.storage.local.get(MODEL_VERSION_KEY).catch(() => ({}));
    return normalizeVersion(stored?.[MODEL_VERSION_KEY]);
  }

  async function setSelectedModelVersion(version) {
    await getModelVersions();
    const normalized = normalizeVersion(version);
    await chrome.storage.local.set({ [MODEL_VERSION_KEY]: normalized });
    return normalized;
  }

  async function getCachedModel(version) {
    await getModelVersions();
    const normalized = normalizeVersion(version);
    const definition = modelVersions[normalized];
    const record = await readStoreValue(MODEL_DB_NAME, MODEL_DB_STORE, modelStorageKey(normalized));
    const blob = record?.blob instanceof Blob ? record.blob : null;
    if (!blob
        || blob.size !== definition.size
        || record?.sha256 !== definition.sha256) return null;
    return { ...record, version: normalized, blob };
  }

  async function deleteCachedModel(version) {
    await getModelVersions();
    const normalized = normalizeVersion(version);
    if (modelDownloadPromises.has(normalized)) {
      throw new Error('该识别模型正在下载，暂时无法卸载');
    }
    await deleteStoreValue(MODEL_DB_NAME, MODEL_DB_STORE, modelStorageKey(normalized));
    return normalized;
  }

  async function deleteDatabases() {
    const pendingDownloads = [...modelDownloadPromises.values()];
    for (const controller of modelDownloadControllers.values()) controller.abort();
    await Promise.allSettled(pendingDownloads);
    await Promise.all([
      deleteIndexedDatabase(MODEL_DB_NAME),
      deleteIndexedDatabase('keyval-store')
    ]);
    return true;
  }

  async function ensureModel(options = {}) {
    await getModelVersions();
    const version = normalizeVersion(options.version || await getSelectedModelVersion());
    const cached = await getCachedModel(version);
    if (cached) {
      await enableRecognitionByDefault();
      return { ...cached, downloaded: false };
    }
    if (!modelDownloadPromises.has(version)) {
      const definition = modelVersions[version];
      const controller = new AbortController();
      if (options.signal?.aborted) {
        controller.abort(options.signal.reason);
      } else {
        options.signal?.addEventListener('abort', () => {
          controller.abort(options.signal.reason);
        }, { once: true });
      }
      modelDownloadControllers.set(version, controller);
      modelDownloadPromises.set(version, (async () => {
        const bytes = await fetchBytes(definition.url, ({ loaded, total }) => {
          options.onProgress?.({ phase: 'model', loaded, total, version });
        }, { signal: controller.signal, expectedSize: definition.size });
        if (bytes.byteLength < 100000 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
          throw new Error('验证码识别模型内容无效');
        }
        await validateAsset(bytes, definition, '验证码识别模型');
        const record = {
          version,
          sourceUrl: definition.url,
          downloadedAt: Date.now(),
          size: bytes.byteLength,
          sha256: definition.sha256,
          blob: new Blob([bytes], { type: 'application/gzip' })
        };
        await writeStoreValue(MODEL_DB_NAME, MODEL_DB_STORE, modelStorageKey(version), record);
        return { ...record, downloaded: true };
      })().finally(() => {
        modelDownloadPromises.delete(version);
        modelDownloadControllers.delete(version);
      }));
    }
    options.onProgress?.({ phase: 'model', loaded: 0, total: 0, version });
    const result = await modelDownloadPromises.get(version);
    await enableRecognitionByDefault();
    return result;
  }

  function cancelModelDownload(version) {
    const normalized = normalizeVersion(version);
    const controller = modelDownloadControllers.get(normalized);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async function extensionCoreExists() {
    try {
      const response = await fetch(chrome.runtime.getURL(CORE_RELATIVE_PATH), { cache: 'no-store' });
      if (!response.ok) return false;
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > 0) return contentLength === CORE_SIZE;
      return (await response.arrayBuffer()).byteLength === CORE_SIZE;
    } catch {
      return false;
    }
  }

  async function downloadCore(options = {}) {
    options.onProgress?.({ phase: 'core', loaded: 0, total: 0 });
    const bytes = await fetchBytes(CORE_URL, ({ loaded, total }) => {
      options.onProgress?.({ phase: 'core', loaded, total });
    }, { expectedSize: CORE_SIZE });
    if (bytes.byteLength < 1000000) throw new Error('验证码识别核心内容无效');
    await validateAsset(bytes, { size: CORE_SIZE, sha256: CORE_SHA256 }, '验证码识别核心');
    return bytes;
  }

  async function enableRecognitionByDefault() {
    const stored = await chrome.storage.local.get('veCaptchaRecognitionEnabled');
    if (stored.veCaptchaRecognitionEnabled !== undefined) return;
    const [model, core] = await Promise.all([
      getSelectedModelVersion().then(getCachedModel), extensionCoreExists()
    ]);
    if (!model || !core) return;
    const latest = await chrome.storage.local.get('veCaptchaRecognitionEnabled');
    if (latest.veCaptchaRecognitionEnabled === undefined) {
      await chrome.storage.local.set({ veCaptchaRecognitionEnabled: true });
    }
  }

  async function openOptionsPopup(options = {}) {
    if (typeof document === 'undefined') return {opened:false,completed:false};
    await global.BjtuModuleRegistry.loadScript('core/captcha-dialog.js');
    return global.BjtuCaptchaDialog.open(options);
  }

  global.BjtuCaptchaAssets = Object.freeze({
    MODEL_VERSION_KEY,
    MODEL_CATALOG_CACHE_KEY,
    DEFAULT_MODEL_VERSION,
    get MODEL_VERSIONS() { return modelVersions; },
    MODEL_SOURCE_API,
    CORE_RELATIVE_PATH,
    CORE_URL,
    CORE_SIZE,
    normalizeVersion,
    getModelVersions,
    refreshModelVersions,
    getSelectedModelVersion,
    setSelectedModelVersion,
    getCachedModel,
    deleteCachedModel,
    deleteDatabases,
    ensureModel,
    cancelModelDownload,
    extensionCoreExists,
    downloadCore,
    enableRecognitionByDefault,
    openOptionsPopup
  });

  void enableRecognitionByDefault().catch(() => {});
  void deleteIndexedDatabase('keyval-store').catch((error) => {
    console.info('[bjtu] legacy captcha cache cleanup deferred:', String(error?.message || error));
  });
})(globalThis);
