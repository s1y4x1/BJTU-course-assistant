(function initBjtuMisAssets(global) {
  'use strict';

  const { readStoreValue, writeStoreValue, deleteStoreValue, deleteIndexedDatabase,
    fetchBytes, validateAsset } = global.BjtuAssetStore.create({
    storageLabel: '验证码识别资源',
    downloadLabel: 'CAS 验证码识别资源'
  });

  const MIS_DB_NAME = 'BJTUCA-Captcha';
  const MIS_DB_STORE = 'assets';

  const MIS_CAPTCHA_SETTING_PREFIX = 'misCaptcha';
  const MIS_CAPTCHA_SETTING_FEATURE = 'Recognition';
  const MIS_CAPTCHA_SETTING_STATE = 'Enabled';
  const MIS_CAPTCHA_ENABLED_KEY = MIS_CAPTCHA_SETTING_PREFIX + MIS_CAPTCHA_SETTING_FEATURE + MIS_CAPTCHA_SETTING_STATE;
  const MIS_CAPTCHA_RESOURCE_LABEL = 'CAS 验证码识别资源';
  const MIS_CAPTCHA_MODEL_LABEL = 'CAS 验证码识别模型';
  const MIS_CAPTCHA_FEATURE_LABEL = '自动识别填充 CAS 验证码';
  const MIS_DOWNLOAD_SOURCE_KEY = 'misCaptchaDownloadSource';
  const MIS_DEFAULT_DOWNLOAD_SOURCE = 'bjtu-mis-helper';
  const MIS_DOWNLOAD_SOURCES = Object.freeze([
    Object.freeze({ id: 'bjtu-mis-helper', label: 'bjtu-mis-helper' }),
    Object.freeze({ id: 'extension-remote-mirror', label: '扩展远程仓库镜像下载源' })
  ]);

  const MIS_FILES = Object.freeze([
    Object.freeze({
      key: 'omis.onnx',
      label: `omis.onnx（${MIS_CAPTCHA_MODEL_LABEL}）`,
      urls: Object.freeze({
        'bjtu-mis-helper': 'https://raw.githubusercontent.com/hyskr/bjtu-mis-helper/refs/heads/main/public/omis.onnx',
        'extension-remote-mirror': 'https://s1y4x1.github.io/assets/omis.onnx'
      }),
      size: 10905617,
      sha256: 'D7CF5FB8AFAEEEAC751E05CACB1D7F6F0CDE0687D5B2B666C0ED7916C151E5BC'
    }),
    Object.freeze({
      key: 'ort-wasm-simd.wasm',
      label: 'ort-wasm-simd.wasm（ONNX Runtime 后端）',
      urls: Object.freeze({
        'bjtu-mis-helper': 'https://github.com/hyskr/bjtu-mis-helper/raw/refs/heads/main/public/onnxruntime/ort-wasm-simd.wasm',
        'extension-remote-mirror': 'https://s1y4x1.github.io/assets/ort-wasm-simd.wasm'
      }),
      size: 10912730,
      sha256: '8A9CEB098C19F181C72C3BEB9E00E718D3A1DE139D11EB3E3589C5B557CDD78F'
    })
  ]);

  const downloadPromises = new Map();
  const downloadControllers = new Map();

  function fileDefinition(key) {
    return MIS_FILES.find((item) => item.key === key) || null;
  }

  function normalizeDownloadSource(value) {
    const source = String(value || '');
    return MIS_DOWNLOAD_SOURCES.some((item) => item.id === source)
      ? source
      : MIS_DEFAULT_DOWNLOAD_SOURCE;
  }

  async function getMisDownloadSource() {
    const stored = await chrome.storage.local.get(MIS_DOWNLOAD_SOURCE_KEY).catch(() => ({}));
    return normalizeDownloadSource(stored?.[MIS_DOWNLOAD_SOURCE_KEY]);
  }

  async function setMisDownloadSource(value) {
    const source = normalizeDownloadSource(value);
    await chrome.storage.local.set({ [MIS_DOWNLOAD_SOURCE_KEY]: source });
    return source;
  }

  async function getMisAsset(key) {
    const definition = fileDefinition(key);
    if (!definition) return null;
    const record = await readStoreValue(MIS_DB_NAME, MIS_DB_STORE, key);
    const blob = record?.blob instanceof Blob ? record.blob : null;
    if (!blob
        || blob.size !== definition.size
        || record?.sha256 !== definition.sha256) return null;
    return { ...record, key, blob };
  }

  async function getMisAssetsStatus() {
    const files = {};
    for (const item of MIS_FILES) {
      files[item.key] = (await getMisAsset(item.key)) ? 'installed' : 'missing';
    }
    const downloading = [...downloadPromises.keys()];
    return {
      files,
      downloading,
      installed: Object.values(files).every((state) => state === 'installed')
    };
  }

  function downloadMisAsset(key, options = {}) {
    const definition = fileDefinition(key);
    if (!definition) throw new Error(`未知的 MIS 资源：${key}`);
    if (downloadPromises.has(key)) return downloadPromises.get(key);
    const controller = new AbortController();
    if (options.signal?.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal?.addEventListener('abort', () => {
        controller.abort(options.signal.reason);
      }, { once: true });
    }
    downloadControllers.set(key, controller);
    const promise = (async () => {
      const source = normalizeDownloadSource(options.source || await getMisDownloadSource());
      const sourceUrl = definition.urls[source] || definition.urls[MIS_DEFAULT_DOWNLOAD_SOURCE];
      options.onProgress?.({ key, loaded: 0, total: definition.size });
      const bytes = await fetchBytes(sourceUrl, ({ loaded, total }) => {
        options.onProgress?.({ key, loaded, total });
      }, { signal: controller.signal, expectedSize: definition.size });
      await validateAsset(bytes, definition, definition.label);
      const record = {
        key,
        source,
        sourceUrl,
        downloadedAt: Date.now(),
        size: bytes.byteLength,
        sha256: definition.sha256,
        blob: new Blob([bytes], { type: 'application/octet-stream' })
      };
      await writeStoreValue(MIS_DB_NAME, MIS_DB_STORE, key, record);
      return record;
    })().finally(() => {
      downloadPromises.delete(key);
      downloadControllers.delete(key);
    });
    downloadPromises.set(key, promise);
    return promise;
  }

  async function ensureMisAssets(options = {}) {
    const results = {};
    for (const item of MIS_FILES) {
      const cached = await getMisAsset(item.key);
      results[item.key] = cached || await downloadMisAsset(item.key, options);
    }
    return results;
  }

  function cancelMisDownload(key) {
    const controller = downloadControllers.get(key);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async function uninstallMisAsset(key) {
    if (downloadPromises.has(key)) throw new Error('MIS 资源正在下载，暂时无法卸载');
    await deleteStoreValue(MIS_DB_NAME, MIS_DB_STORE, key);
    return key;
  }

  async function deleteMisDatabases() {
    for (const controller of downloadControllers.values()) controller.abort();
    await Promise.allSettled([...downloadPromises.values()]);
    await deleteIndexedDatabase(MIS_DB_NAME);
    return true;
  }

  global.BjtuMisAssets = Object.freeze({
    MIS_FILES,
    MIS_CAPTCHA_ENABLED_KEY,
    MIS_CAPTCHA_RESOURCE_LABEL,
    MIS_CAPTCHA_FEATURE_LABEL,
    MIS_CAPTCHA_MODEL_LABEL,
    MIS_DOWNLOAD_SOURCE_KEY,
    MIS_DOWNLOAD_SOURCES,
    MIS_DEFAULT_DOWNLOAD_SOURCE,
    getMisDownloadSource,
    setMisDownloadSource,
    getMisAsset,
    getMisAssetsStatus,
    ensureMisAssets,
    downloadMisAsset,
    cancelMisDownload,
    uninstallMisAsset,
    deleteMisDatabases
  });
})(globalThis);
