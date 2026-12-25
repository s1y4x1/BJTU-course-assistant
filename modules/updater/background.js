(function () {
  'use strict';

  const ENABLED_KEY = 'backgroundAutoUpdateEnabled';
  const INSTALL_OPTIONAL_KEY = 'backgroundAutoInstallOptionalEnabled';
  const INSTALL_FORCED_KEY = 'backgroundAutoInstallForcedEnabled';
  const INTERVAL_KEY = 'backgroundAutoUpdateIntervalMinutes';
  const DEFAULT_INTERVAL_MINUTES = 5;
  const STATUS_KEY = 'updateTask.progress';
  const DETECTED_NOTIFICATION_VERSION_KEY = 'updateNotifications.detectedVersion';
  const INSTALLED_RELEASE_DESCRIPTION_KEY = 'installedRelease.description';
  const ISSUE_NOTIFICATIONS_KEY = 'updateNotifications.issues';
  const ALARM_NAME = 'bjtu-background-update-check';
  const DETECTED_NOTIFICATION_PREFIX = 'bjtu-background-update-detected:';
  const COMPLETE_NOTIFICATION_PREFIX = 'bjtu-background-update-complete:';
  const ISSUE_NOTIFICATION_PREFIX = 'bjtu-background-update-issue:';
  const APPLIED_WITHOUT_RELOAD_KEY = 'installedRelease.applied';
  const PENDING_RELOAD_KEY = 'updateTask.pendingReload';
  const RELOAD_HANDOFF_KEY = 'versionAutoReloadHandoff';
  const MODULE_SELECTION_KEY = 'updateModuleSelection';
  const MODULE_KNOWN_IDS_KEY = 'updateModuleKnownIds';
  const MODULE_KNOWN_IDS_INITIALIZED_KEY = 'updateModuleKnownIdsInitialized';
  const REQUIRED_MODULE_IDS = new Set(['ve', 'updater']);
  const IGNORED_ARCHIVE_DIRECTORIES = new Set(['.agents', '.git', '.github', '.mimocode', 'downloads']);
  const STALE_RELOAD_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
  let runningPromise = null;
  let manualInstallPromise = null;
  let activeAutoCleanOwnerId = '';
  const manualModuleSelectionRequests = new Map();

  function normalizeIntervalMinutes(value) {
    const minutes = Math.round(Number(value));
    return Number.isFinite(minutes) && minutes >= 1 && minutes <= 525600
      ? minutes
      : DEFAULT_INTERVAL_MINUTES;
  }

  function normalizeVersion(value) {
    return String(value || '').trim().replace(/^v/i, '').split(/[+-]/, 1)[0];
  }

  function compareVersions(left, right) {
    const a = normalizeVersion(left).split('.').map((part) => Number(part) || 0);
    const b = normalizeVersion(right).split('.').map((part) => Number(part) || 0);
    const count = Math.max(a.length, b.length);
    for (let index = 0; index < count; index += 1) {
      const diff = (a[index] || 0) - (b[index] || 0);
      if (diff) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  function isForegroundExtensionUrl(rawUrl) {
    try {
      const url = new URL(String(rawUrl || ''));
      const extension = new URL(chrome.runtime.getURL('/'));
      if (url.protocol !== extension.protocol || url.host !== extension.host) return false;
      return !/\/(?:offscreen|background)(?:[/.]|$)/i.test(url.pathname);
    } catch {
      return false;
    }
  }

  async function hasOpenForegroundPage() {
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({}).catch(() => []);
      if (contexts.some((context) => context.contextType !== 'OFFSCREEN_DOCUMENT' && context.contextType !== 'BACKGROUND'
        && isForegroundExtensionUrl(context?.documentUrl))) return true;
    }
    const tabs = await chrome.tabs.query({}).catch(() => []);
    return tabs.some((tab) => isForegroundExtensionUrl(tab?.url));
  }

  async function hasActivePage() {
    const response = await chrome.runtime.sendMessage({type:'BJTU_UPDATER_PAGE_ACTIVE'}).catch(() => null);
    if (response?.active) return true;
    const tabs = await chrome.tabs.query({active:true});
    for (const tab of tabs) if (isForegroundExtensionUrl(tab.url)) {
      const window = await chrome.windows.get(tab.windowId).catch(() => null);
      if (window?.focused && window.state !== 'minimized') return true;
    }
    return false;
  }

  let pendingReloadPromise;
  function reloadPendingUpdate(force = false) {
    if (pendingReloadPromise) return pendingReloadPromise;
    pendingReloadPromise = (async () => {
      const stored = await BjtuUpdateState.storage.get(PENDING_RELOAD_KEY);
      const record = stored[PENDING_RELOAD_KEY];
      if (!record?.waitForPages) return false;
      if (record.autoReloadRequestedAt || compareVersions(chrome.runtime.getManifest().version,record.ver) >= 0) {
        await BjtuUpdateState.storage.remove(PENDING_RELOAD_KEY);
        await BjtuUpdateState.storage.set({[STATUS_KEY]:{...record,status:'complete',reloaded:true,checkedAt:Date.now()}});
        await chrome.alarms.clear('bjtu-update-pending-reload');
        return false;
      }
      if (!force && await hasOpenForegroundPage()) return false;
      const tabs = await chrome.tabs.query({});
      await BjtuUpdateState.storage.set({
        [RELOAD_HANDOFF_KEY]: {...record, requestedAt:Date.now(),
          reopenApp:tabs.some(tab => String(tab.url || '').startsWith(chrome.runtime.getURL('app/app.html')))},
        [PENDING_RELOAD_KEY]: {...record, autoReloadRequestedAt:Date.now()},
        [STATUS_KEY]: {...record,status:'reloading',checkedAt:Date.now()}
      });
      await globalThis.BjtuForegroundAppPages?.prepareReload?.({...record,reason:'background-update',
        reopenApp:tabs.some(tab => String(tab.url || '').startsWith(chrome.runtime.getURL('app/app.html')))}).catch(() => {});
      await globalThis.BjtuUpdateFileSystem?.closeArchiveProgressWindow?.();
      chrome.runtime.reload();
      return true;
    })().finally(() => { pendingReloadPromise = null; });
    return pendingReloadPromise;
  }

  async function finishAutomaticInstall(record, root) {
    if (record.reload === false) {
      await BjtuUpdateState.storage.set({
        [APPLIED_WITHOUT_RELOAD_KEY]:record,[PENDING_RELOAD_KEY]:null,
        [INSTALLED_RELEASE_DESCRIPTION_KEY]:{version:record.ver,desc:record.description,updatedAt:Date.now()},
        [STATUS_KEY]:{...record,status:'complete',checkedAt:Date.now(),directoryName:root.name}
      });
      await notifyUpdateComplete({version:record.ver,name:record.name,hasName:record.hasName},
        `已更新到 ${record.hasName ? `${record.name} (${record.ver})` : record.ver}，刷新页面后生效。`).catch(() => {});
      return;
    }
    const pending = {...record, waitForPages:true};
    await BjtuUpdateState.storage.set({
      [PENDING_RELOAD_KEY]:pending,
      [APPLIED_WITHOUT_RELOAD_KEY]:record,
      [INSTALLED_RELEASE_DESCRIPTION_KEY]:{version:record.ver,desc:record.description,updatedAt:Date.now()},
      [STATUS_KEY]:{...pending,status:'awaiting-reload',checkedAt:Date.now(),directoryName:root.name}
    });
    chrome.alarms.create('bjtu-update-pending-reload',{periodInMinutes:1});
    if (await reloadPendingUpdate()) return;
    await createSystemNotification(`${COMPLETE_NOTIFICATION_PREFIX}${normalizeVersion(record.ver)}`, {
      type:'basic',iconUrl:'icons/128.png',title:'BJTU 课程助手已后台更新',
      message:`已更新到 ${record.name || record.ver}，重新加载后生效。是否现在重新加载？`,
      buttons:[{title:'重新加载'}],priority:1
    },'background-update-complete',true).catch(() => {});
  }

  BjtuUpdateState.onChanged.addListener((changes, area) => {
    const value = changes[STATUS_KEY]?.newValue;
    if (area !== 'local' || !value?.automatic || value.status !== 'error') return;
    void createSystemNotification('bjtu-updater-failed', {
      type:'basic', iconUrl:'icons/128.png', title:'后台更新失败',
      message:String(value.error || '请检查更新设置后重试')
    }, 'background-update-error').catch(error => console.warn('[bjtu] update notification:', error));
  });

  async function setStatus(status, extra = {}) {
    await BjtuUpdateState.storage.set({
      [STATUS_KEY]: { status, ...extra, checkedAt: Date.now() }
    });
  }

  function clearUpdaterProgressNotifications() {
    const api = chrome.notifications;
    if (!api?.getAll || !api.clear) return Promise.resolve();
    return new Promise(resolve => {
      try {
        api.getAll(notifications => {
          if (chrome.runtime.lastError || !notifications) return resolve();
          const ids = Object.keys(notifications).filter(id =>
            id.startsWith('bjtu-updater-download-') || id.startsWith('bjtu-updater-extract-'));
          if (!ids.length) return resolve();
          let remaining = ids.length;
          const finish = () => { if (--remaining === 0) resolve(); };
          for (const id of ids) {
            try { api.clear(id, finish); } catch { finish(); }
          }
        });
      } catch {
        resolve();
      }
    });
  }

  async function createSystemNotification(notificationId, options, source, replaceExisting = false) {
    if (notificationId.startsWith(COMPLETE_NOTIFICATION_PREFIX)) {
      await clearUpdaterProgressNotifications();
    }
    if (globalThis.BjtuSystemNotifications?.create) {
      return globalThis.BjtuSystemNotifications.create(notificationId, options, source, replaceExisting);
    }
    return chrome.notifications.create(notificationId, options);
  }

  function splitReleaseDescription(value) {
    return String(value || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line, index, lines) => line.trim() || (index > 0 && index < lines.length - 1));
  }

  function diffReleaseDescriptions(previousValue, nextValue) {
    const previous = splitReleaseDescription(previousValue);
    const next = splitReleaseDescription(nextValue);
    if (!previous.length) return next.join('\n').trim();
    if (!next.length) return '';
    const rows = previous.length + 1;
    const columns = next.length + 1;
    const lcs = Array.from({ length: rows }, () => new Uint16Array(columns));
    for (let left = previous.length - 1; left >= 0; left -= 1) {
      for (let right = next.length - 1; right >= 0; right -= 1) {
        lcs[left][right] = previous[left] === next[right]
          ? lcs[left + 1][right + 1] + 1
          : Math.max(lcs[left + 1][right], lcs[left][right + 1]);
      }
    }
    const changes = [];
    let left = 0;
    let right = 0;
    while (left < previous.length || right < next.length) {
      if (left < previous.length && right < next.length && previous[left] === next[right]) {
        left += 1;
        right += 1;
      } else if (right < next.length && (left >= previous.length || lcs[left][right + 1] >= lcs[left + 1][right])) {
        changes.push(`+ ${next[right]}`);
        right += 1;
      } else {
        changes.push(`- ${previous[left]}`);
        left += 1;
      }
    }
    return changes.join('\n').trim();
  }

  function buildDetectedNotificationMessage(release, previousDescription) {
    const description = String(release?.description || '').trim();
    if (!description) return '暂无更新说明。';
    const previous = String(previousDescription || '').trim();
    const diff = diffReleaseDescriptions(previous, description);
    const message = previous
      ? (diff || '更新说明与当前版本相同。')
      : description;
    return message.length > 1800 ? `${message.slice(0, 1799)}…` : message;
  }

  function notificationVersion(release) {
    const version = String(release?.version || '').trim();
    return release?.hasName ? `${release.name} (${version})` : (version || '新版本');
  }

  async function notifyUpdateDetected(release, lastNotifiedVersion = '', installUpdate = false, previousDescription = '') {
    if (normalizeVersion(lastNotifiedVersion) === normalizeVersion(release?.version)) return false;
    try {
      const notificationId = `${DETECTED_NOTIFICATION_PREFIX}${normalizeVersion(release?.version) || 'unknown'}`;
      const titlePrefix = installUpdate
        ? (release?.force ? '正在更新：' : '安装非强制更新：') : '发现新版本：';
      const titleVersion = notificationVersion(release);
      await createSystemNotification(notificationId, {
        type: 'basic',
        iconUrl: 'icons/128.png',
        title: `${titlePrefix}${titleVersion}`,
        message: buildDetectedNotificationMessage(release, previousDescription),
        ...(!installUpdate
          ? { buttons: [{ title: '安装' }, { title: '忽略' }] } : {}),
        priority: 1
      }, 'background-update-detected');
      await BjtuUpdateState.storage.set({
        [DETECTED_NOTIFICATION_VERSION_KEY]: String(release?.version || '')
      });
      return true;
    } catch {
      // A notification failure must not prevent the update itself.
      return false;
    }
  }

  async function notifyUpdateComplete(release, message) {
    const notificationId = `${COMPLETE_NOTIFICATION_PREFIX}${normalizeVersion(release?.version) || 'unknown'}`;
    await createSystemNotification(notificationId, {
      type: 'basic',
      iconUrl: 'icons/128.png',
      title: 'BJTU 课程助手已后台更新',
      message: String(message || `已更新到 ${notificationVersion(release)}。`),
      priority: 1
    }, 'background-update-complete', true);
    return notificationId;
  }

  function classifyUpdateIssue(error) {
    const name = String(error?.name || '');
    const message = String(error?.message || error || '');
    const text = `${name} ${message}`.toLowerCase();
    if (/notallowed|securityerror|nomodificationallowed|permission|权限|授权|写入|更新目录/.test(text)) {
      return 'permission';
    }
    if (/aborterror|timeout|failed to fetch|network|网络|连接|更新源|下载更新包|http\s*\d+/.test(text)) {
      return 'network';
    }
    return '';
  }

  async function retryNetworkOperation(operation, retryCount = 2) {
    let lastError = null;
    for (let attempt = 0; attempt <= retryCount; attempt += 1) {
      try {
        return await operation(attempt);
      } catch (error) {
        lastError = error;
        if (classifyUpdateIssue(error) !== 'network' || attempt >= retryCount) throw error;
      }
    }
    throw lastError || new Error('网络请求失败');
  }

  async function notifyUpdateIssue(category, message, version = '') {
    if (category !== 'permission') return false;
    const detail = String(message || '无法写入扩展安装目录');
    const signature = `${normalizeVersion(version)}|${detail}`;
    const stored = await BjtuUpdateState.storage.get([ISSUE_NOTIFICATIONS_KEY]).catch(() => ({}));
    const notified = stored?.[ISSUE_NOTIFICATIONS_KEY] && typeof stored[ISSUE_NOTIFICATIONS_KEY] === 'object'
      ? { ...stored[ISSUE_NOTIFICATIONS_KEY] }
      : {};
    if (notified[category] === signature) return false;
    try {
      await createSystemNotification(`${ISSUE_NOTIFICATION_PREFIX}${category}`, {
        type: 'basic',
        iconUrl: 'icons/128.png',
        title: '后台更新无法写入目录',
        message: detail,
        priority: 2
      }, 'background-update-issue', true);
      notified[category] = signature;
      await BjtuUpdateState.storage.set({ [ISSUE_NOTIFICATIONS_KEY]: notified });
      return true;
    } catch {
      return false;
    }
  }

  async function clearUpdateIssueNotificationState(category) {
    const stored = await BjtuUpdateState.storage.get([ISSUE_NOTIFICATIONS_KEY]).catch(() => ({}));
    const notified = stored?.[ISSUE_NOTIFICATIONS_KEY] && typeof stored[ISSUE_NOTIFICATIONS_KEY] === 'object'
      ? { ...stored[ISSUE_NOTIFICATIONS_KEY] }
      : {};
    if (!Object.prototype.hasOwnProperty.call(notified, category)) return;
    delete notified[category];
    await BjtuUpdateState.storage.set({ [ISSUE_NOTIFICATIONS_KEY]: notified }).catch(() => {});
  }

  async function fetchRelease(sourceUrl, sourceId = '') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(sourceUrl, {
        cache: 'no-store',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = JSON.parse(String(await response.text()).replace(/^\uFEFF/, ''));
      const version = String(data?.ver || '').trim();
      const url = String(data?.url || '').trim();
      if (!version || !/^https?:\/\//i.test(url)) throw new Error('更新源数据不完整');
      const source = globalThis.BjtuUpdaterSources;
      const downloadUrl = source && sourceId
        ? source.routeReleaseUrl(sourceId, url)
        : new URL(url).href;
      return {
        version,
        name: String(data?.name || version).trim() || version,
        hasName: !!String(data?.name || '').trim(),
        description: String(data?.desc || '').trim(),
        time: String(data?.time || '').trim(),
        url: downloadUrl,
        reload: data?.reload !== false,
        force: data?.force === true,
        clean: data?.clean === true,
        sourceUrl,
        sourceId,
        releaseMetadata: source?.normalizeReleaseMetadata?.(data) || null
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchLatestRelease() {
    const source = globalThis.BjtuUpdaterSources;
    const mode = source ? await source.getProxyMode() : 'auto';
    const groups = source
      ? source.releaseSourceGroups(mode)
      : [[
          { id: 'github', url: 'https://github.com/s1y4x1/s1y4x1.github.io/raw/refs/heads/main/release.json' },
          { id: 'site', url: 'https://s1y4x1.github.io/release.json' }
        ]];
    let lastError = null;
    for (const candidates of groups) {
      try {
        const tasks = candidates.map((candidate) =>
          retryNetworkOperation(() => fetchRelease(candidate.url, candidate.id), 2));
        return await (source
          ? source.firstSuccessful(tasks)
          : Promise.allSettled(tasks).then((results) => {
              const preferred = results.find((result) => result.status === 'fulfilled');
              if (preferred) return preferred.value;
              throw results[0].reason;
            }));
      } catch (reason) {
        lastError = reason;
      }
    }
    throw new Error(`无法连接更新源${lastError ? `：${String(lastError.message || lastError)}` : ''}`);
  }

  async function readDirectoryHandle() {
    return globalThis.BjtuUpdateFileSystem.readDirectoryHandle();
  }

  async function clearStoredDirectoryHandle() {
    await globalThis.BjtuUpdateFileSystem.storeDirectoryHandle(null);
  }

  async function verifyBackgroundDirectoryWriteAccess(expectedForegroundProbe) {
    const root = await readDirectoryHandle();
    const validRoot = await validateDirectory(root, { verifyByWrite: true });
    if (!validRoot) throw new Error('后台没有扩展目录的读写权限');
    const updaterDirectory = await (await validRoot.getDirectoryHandle('modules')).getDirectoryHandle('updater');
    const foregroundMarker = await updaterDirectory.getFileHandle('directory-permission.json');
    const foregroundProbe = await (await foregroundMarker.getFile()).text();
    if (!expectedForegroundProbe || foregroundProbe !== expectedForegroundProbe) {
      throw new Error('后台访问的扩展目录与前台验证的目录不一致');
    }
    const marker = await updaterDirectory.getFileHandle('directory-permission-background.json', { create: true });
    const probeId = crypto.randomUUID();
    let content = '';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      content = JSON.stringify({ format: 'bjtu-ca-background-directory-permission', probeId, attempt, checkedAt: Date.now() });
      const writer = await marker.createWritable();
      await writer.write(content);
      await writer.close();
      if (await (await marker.getFile()).text() !== content) {
        throw new Error(`后台第 ${attempt} 次写入后读取不一致`);
      }
    }
    return content;
  }

  async function validateDirectory(handle, { verifyByWrite = false } = {}) {
    if (!handle || handle.kind !== 'directory') return null;
    // The audit below proves read/write access directly; do not block it on a query.
    if (!verifyByWrite && await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return null;
    const manifestHandle = await handle.getFileHandle('manifest.json');
    const manifest = JSON.parse(await (await manifestHandle.getFile()).text());
    if (!manifest || typeof manifest !== 'object') throw new Error('manifest.json 格式无效');
    return handle;
  }

  function findZipEnd(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = bytes.byteLength - 22; offset >= Math.max(0, bytes.byteLength - 65557); offset -= 1) {
      if (view.getUint32(offset, true) === 0x06054b50) return offset;
    }
    throw new Error('更新压缩包结构无效');
  }

  function parseZipEntries(source) {
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = findZipEnd(bytes);
    const count = view.getUint16(end + 10, true);
    const centralOffset = view.getUint32(end + 16, true);
    if (count === 0xffff || centralOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 更新包');
    const decoder = new TextDecoder('utf-8');
    const entries = [];
    let offset = centralOffset;
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
        throw new Error('更新压缩包目录损坏');
      }
      const flags = view.getUint16(offset + 8, true);
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const uncompressedSize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      if (flags & 1) throw new Error('更新压缩包已加密');
      const nameStart = offset + 46;
      const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)).replace(/\\/g, '/');
      if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error('更新压缩包文件记录损坏');
      }
      const dataOffset = localOffset + 30
        + view.getUint16(localOffset + 26, true)
        + view.getUint16(localOffset + 28, true);
      if (dataOffset + compressedSize > bytes.byteLength) throw new Error('更新压缩包文件数据不完整');
      entries.push({
        name,
        method,
        uncompressedSize,
        compressed: bytes.subarray(dataOffset, dataOffset + compressedSize),
        directory: name.endsWith('/')
      });
      offset = nameStart + nameLength + extraLength + commentLength;
    }
    return entries;
  }

  async function inflateEntry(entry) {
    if (entry.method === 0) return entry.compressed;
    if (entry.method !== 8) throw new Error(`不支持的 ZIP 压缩方式：${entry.method}`);
    const stream = new Blob([entry.compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    if (bytes.byteLength !== entry.uncompressedSize) throw new Error(`文件解压长度不符：${entry.name}`);
    return bytes;
  }

  function normalizeZipFiles(entries) {
    const names = entries.map((entry) => entry.name).filter(Boolean);
    const rootName = names[0]?.split('/')[0] || '';
    const commonRoot = rootName && names.every((name) => name === rootName || name.startsWith(`${rootName}/`))
      ? `${rootName}/`
      : '';
    return entries.filter((entry) => !entry.directory).map((entry) => {
      const raw = commonRoot && entry.name.startsWith(commonRoot) ? entry.name.slice(commonRoot.length) : entry.name;
      const parts = raw.split('/').filter(Boolean);
      if (!parts.length || parts.some((part) => part === '.' || part === '..')) return null;
      return { entry, path: parts.join('/') };
    }).filter(Boolean);
  }

  function getArchiveComponent(path) {
    const normalized = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    if (!parts.length) return null;
    if (parts.length === 1) {
      const id = parts[0].toLowerCase();
      return id === 'manifest.json'
        ? { id: 'manifest', module: false, manifest: true }
        : { id, module: false, manifest: false };
    }
    const first = parts[0].toLowerCase();
    if (IGNORED_ARCHIVE_DIRECTORIES.has(first)) return null;
    if (first === 'modules') {
      const id = String(parts[1] || '').toLowerCase();
      return id ? { id, module: true, manifest: false } : null;
    }
    return { id: first, module: false, manifest: false };
  }

  function selectFiles(files) {
    return files.filter(({ path }) => getArchiveComponent(path));
  }

  function getArchiveModuleIds(files) {
    return [...new Set((files || []).map(({ path }) => {
      const match = String(path || '').match(/^modules\/([^/]+)\//i);
      return String(match?.[1] || '').toLowerCase();
    }).filter((id) => id && !REQUIRED_MODULE_IDS.has(id)))];
  }

  async function getArchiveModuleLabels(files) {
    const labels = {};
    const moduleJsonFiles = (files || []).filter(({ path }) => /^modules\/[^/]+\/module\.json$/i.test(String(path || '')));
    for (const item of moduleJsonFiles) {
      const match = String(item.path || '').match(/^modules\/([^/]+)\/module\.json$/i);
      const id = String(match?.[1] || '').toLowerCase();
      if (!id) continue;
      try {
        const data = JSON.parse(new TextDecoder('utf-8').decode(await inflateEntry(item.entry)));
        const name = String(data?.name || data?.label || '').trim();
        if (name) labels[id] = name;
      } catch {}
    }
    return labels;
  }

  function getArchiveModuleSize(files, moduleId) {
    const prefix = `modules/${String(moduleId || '').toLowerCase()}/`;
    return (files || []).reduce((total, item) => (
      String(item?.path || '').toLowerCase().startsWith(prefix)
        ? total + Math.max(0, Number(item?.entry?.uncompressedSize) || 0)
        : total
    ), 0);
  }

  async function requestManualModuleSelection({ release, root, archiveFiles, candidates, initial, owner }) {
    const requestId = crypto.randomUUID();
    const labels = await getArchiveModuleLabels(archiveFiles);
    const choices = [
      {
        id: 've',
        name: labels.ve || '智慧课程平台',
        moduleSize: getArchiveModuleSize(archiveFiles, 've'),
        checked: true,
        disabled: true
      },
      {
        id: 'updater',
        name: labels.updater || '更新组件',
        moduleSize: getArchiveModuleSize(archiveFiles, 'updater'),
        checked: true,
        disabled: true
      },
      ...candidates.map((id) => ({
        id,
        name: labels[id] || id,
        moduleSize: getArchiveModuleSize(archiveFiles, id),
        checked: initial.has(id),
        disabled: false
      }))
    ];
    const selectionPromise = new Promise((resolve, reject) => {
      manualModuleSelectionRequests.set(requestId, {
        ownerId: release.ownerId,
        allowed: new Set(candidates),
        defaults: new Set(initial),
        resolve,
        reject
      });
    });
    let ownerCheckTimer;
    let checkingOwner = false;
    const checkOwner = async () => {
      if (checkingOwner || !manualModuleSelectionRequests.has(requestId)) return;
      checkingOwner = true;
      try {
        let open = false;
        if (owner?.documentId && chrome.runtime.getContexts) {
          open = (await chrome.runtime.getContexts({documentIds:[owner.documentId]})).length > 0;
        } else if (owner?.tab?.id) {
          const tab = await chrome.tabs.get(owner.tab.id).catch(() => null);
          open = !!tab && (!owner.tab.url || tab.url === owner.tab.url);
        }
        if (!open) resolveManualModuleSelection({requestId,ownerId:release.ownerId,useDefault:true});
      } catch (error) {
        console.warn('[bjtu] unable to check update module selection owner:', error);
      } finally { checkingOwner = false; }
    };
    try {
      await setStatus('selecting-modules', {
        manual: true,
        requestId,
        ownerId: release.ownerId,
        version: release.version,
        name: release.name,
        directoryName: root.name,
        choices
      });
      ownerCheckTimer = setInterval(() => void checkOwner(),1000);
      await checkOwner();
      return await selectionPromise;
    } catch (error) {
      manualModuleSelectionRequests.delete(requestId);
      throw error;
    } finally {
      clearInterval(ownerCheckTimer);
    }
  }

  function resolveManualModuleSelection(payload) {
    const requestId = String(payload?.requestId || '');
    const pending = manualModuleSelectionRequests.get(requestId);
    if (!pending || pending.ownerId !== payload?.ownerId) return false;
    manualModuleSelectionRequests.delete(requestId);
    if (payload?.useDefault === true) {
      pending.resolve(pending.defaults);
      return true;
    }
    if (payload?.cancelled === true) {
      pending.reject(new Error(String(payload?.error || '已取消模块选择')));
      return true;
    }
    const selected = new Set((Array.isArray(payload?.selected) ? payload.selected : [])
      .map((id) => String(id || '').toLowerCase())
      .filter((id) => pending.allowed.has(id)));
    pending.resolve(selected);
    return true;
  }

  async function getInstalledOptionalModuleIds(root) {
    const installed = [];
    let modulesDirectory;
    try {
      modulesDirectory = await root.getDirectoryHandle('modules');
    } catch {
      return installed;
    }
    for await (const [name, handle] of modulesDirectory.entries()) {
      const id = String(name || '').toLowerCase();
      if (handle?.kind === 'directory' && id && !REQUIRED_MODULE_IDS.has(id)) installed.push(id);
    }
    return installed;
  }

  function filterFilesByModules(files, selectedModules) {
    const sharedFiles = globalThis.BjtuModuleRegistry.getSharedFiles(selectedModules);
    return files.filter(({ path }) => {
      if (sharedFiles.has(path)) return true;
      const match = String(path || '').match(/^modules\/([^/]+)\//i);
      if (!match || REQUIRED_MODULE_IDS.has(match[1].toLowerCase())) return true;
      const id = match[1].toLowerCase();
      return selectedModules.has(id);
    });
  }

  async function removeUnselectedModules(root, selectedModules) {
    let modulesDirectory;
    try {
      modulesDirectory = await root.getDirectoryHandle('modules');
    } catch {
      return;
    }
    for (const id of await getInstalledOptionalModuleIds(root)) {
      if (selectedModules.has(id)) continue;
      await globalThis.BjtuUpdateFileSystem.removeModuleDirectory(modulesDirectory, id, globalThis.BjtuModuleRegistry.getSharedFiles(selectedModules)).catch((error) => {
        if (error?.name !== 'NotFoundError') throw error;
      });
    }
  }

  async function clearDirectory(root) {
    const shouldRemove = name => name.toLowerCase() !== 'downloads';
    const names = [];
    for await (const [name] of root.entries()) if (shouldRemove(name)) names.push(name);
    for (const name of names) {
      try {
        await globalThis.BjtuUpdateFileSystem.clearInstallEntry(root,name);
      } catch (error) {
        throw new Error(`无法删除更新目录中的“${name}”：${String(error?.message || error)}`);
      }
    }
    const remaining = [];
    for await (const [name] of root.entries()) if (name!=='modules' && shouldRemove(name)) remaining.push(name);
    if (remaining.length) {
      throw new Error(`更新目录未完全清空，仍有：${remaining.join('、')}`);
    }
  }

  async function writeFile(root, path, bytes) {
    return globalThis.BjtuUpdateFileSystem.writeFileIfChanged(root, path, bytes);
  }

  async function loadArchiveFiles(release, task) {
    const {url, version} = release;
    const fs = globalThis.BjtuUpdateFileSystem;
    const updaterSources = globalThis.BjtuUpdaterSources;
    const mode = updaterSources ? await updaterSources.getProxyMode() : 'auto';
    const urls = updaterSources?.resolveDownloadCandidates
      ? await updaterSources.resolveDownloadCandidates(mode, url, {
          githubMetadata: release.sourceId === 'github' ? release.releaseMetadata : null,
          siteMetadata: release.sourceId === 'site' ? release.releaseMetadata : null
        })
      : (updaterSources?.downloadCandidates
          ? updaterSources.downloadCandidates(mode, url)
          : [url]);
    const files = await retryNetworkOperation(async () => {
      let lastError = null;
      for (const candidateUrl of urls) {
        try {
          const cached = await fs.readArchive(candidateUrl, version);
          const bytes = cached || await downloadArchiveFromNetwork(candidateUrl,
            transfer => setStatus('downloading', {...task, ...transfer}));
          const entries = parseZipEntries(bytes);
          if (!cached) await fs.storeArchive(candidateUrl, version, bytes);
          release.url = candidateUrl;
          return normalizeZipFiles(entries);
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error('没有可用的更新源');
    }, 2);
    // Validate before metadata-only writes or directory cleanup as well.
    Object.assign(release, await fs.readArchiveRelease(files, inflateEntry, release));
    return files;
  }

  async function downloadArchiveFromNetwork(url, progress = null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
      if (!response.ok) throw new Error(`下载更新包失败（HTTP ${response.status}）`);
      let lastReportedAt = 0;
      const startedAt = performance.now();
      const bytes = await globalThis.BjtuUpdateFileSystem.readArchiveResponse(response, {
        signal: controller.signal,
        onProgress: async ({ loaded, total }) => {
          const now = performance.now();
          if (typeof progress === 'function' && (now - lastReportedAt >= 150 || (total > 0 && loaded >= total))) {
            lastReportedAt = now;
            await progress({
              loaded, total, speed: loaded / Math.max(0.001, (now - startedAt) / 1000),
              percent: total > 0 ? Math.min(100, loaded * 100 / total) : null
            });
          }
        }
      });
      return bytes.buffer;
    } catch (error) {
      if (url === 'https://s1y4x1.github.io/BJTU-course-assistant-main.zip') {
        throw new Error(`${String(error?.message || error)}；请将下载源切换为「开发版」后重试`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function applyMetadataOnlyRelease(root, release, entries, report) {
    if (!root) return false;
    return globalThis.BjtuUpdateFileSystem.withInstallLock(async () => {
      const archiveFiles = selectFiles(entries);
      if (!archiveFiles.some(({ path }) => path === 'manifest.json')) throw new Error('更新包缺少 manifest.json');
      const installed = await getInstalledOptionalModuleIds(root);
      const inventory = await BjtuUpdateState.storage.get([MODULE_KNOWN_IDS_KEY, MODULE_KNOWN_IDS_INITIALIZED_KEY]);
      const known = new Set(inventory[MODULE_KNOWN_IDS_INITIALIZED_KEY] === true
        ? inventory[MODULE_KNOWN_IDS_KEY] || [] : installed);
      installed.forEach((id) => known.add(id));
      // A newly introduced module is selected by default and requires the normal update flow.
      if (getArchiveModuleIds(archiveFiles).some((id) => !known.has(id))) return false;
      const files = filterFilesByModules(archiveFiles, new Set(installed));
      let localManifest;
      const fileMatches = async ({ entry, path }) => {
        if (path === 'release.json') return true;
        let directory = root;
        const parts = path.split('/');
        let file;
        try {
          for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
          file = await (await directory.getFileHandle(parts.at(-1))).getFile();
        } catch (error) {
          if (error?.name === 'NotFoundError') return false;
          throw error;
        }
        if(path.startsWith('modules/api/scripts/'))return true;
        const bytes = await inflateEntry(entry);
        if (path === 'manifest.json') {
          localManifest = JSON.parse(await file.text());
          const incoming = JSON.parse(new TextDecoder().decode(bytes));
          const current = { ...localManifest };
          delete incoming.version;
          delete incoming.version_name;
          delete current.version;
          delete current.version_name;
          const canonical = (value) => JSON.stringify(value, function (_key, item) {
            return item && typeof item === 'object' && !Array.isArray(item)
              ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item;
          });
          if (canonical(current) !== canonical(incoming)) return false;
        } else if (!await globalThis.BjtuUpdateFileSystem.fileMatchesBytes(file, bytes)) return false;
        return true;
      };
      let nextFile = 0;
      let changed = false;
      const concurrency = await globalThis.BjtuUpdateFileSystem.readFileConcurrency();
      const total = files.reduce((sum, item) => sum + item.entry.uncompressedSize, 0);
      let compared = 0;
      await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, async () => {
        while (!changed && nextFile < files.length) {
          const item = files[nextFile++];
          if (!await fileMatches(item)) changed = true;
          compared += item.entry.uncompressedSize;
          report(compared, total, '比较文件');
        }
      }));
      if (changed) return false;
      const incomingManifest = archiveFiles.find(({ path }) => path === 'manifest.json');
      const metadata = JSON.parse(new TextDecoder().decode(globalThis.BjtuUpdateFileSystem.applyReleaseVersionName(
        await inflateEntry(incomingManifest.entry), release
      )));
      localManifest.version = metadata.version;
      if (metadata.version_name !== undefined) localManifest.version_name = metadata.version_name;
      else delete localManifest.version_name;
      await writeFile(root, 'manifest.json', new TextEncoder().encode(`${JSON.stringify(localManifest, null, 2)}\n`));
      return true;
    });
  }

  async function installRelease(root, release, archiveFiles, { manual = false, tracking = {}, owner, report } = {}) {
    return globalThis.BjtuUpdateFileSystem.withInstallLock(async () => {
      const packagedModuleIds = getArchiveModuleIds(archiveFiles);
      const storedKnownModules = await BjtuUpdateState.storage.get([
        MODULE_KNOWN_IDS_KEY,
        MODULE_KNOWN_IDS_INITIALIZED_KEY
      ]).catch(() => ({}));
      const previousKnown = storedKnownModules?.[MODULE_KNOWN_IDS_KEY];
      const knownIdsInitialized = storedKnownModules?.[MODULE_KNOWN_IDS_INITIALIZED_KEY] === true;
      const installedModuleIds = await getInstalledOptionalModuleIds(root);
      // On the first inventory pass, archive-only modules are new and should
      // be selected automatically. Once initialized, the remembered list
      // still prevents a module the user removed from being reselected.
      const knownModules = new Set(knownIdsInitialized && Array.isArray(previousKnown) ? previousKnown : installedModuleIds);
      installedModuleIds.forEach((id) => knownModules.add(id));
      const newModules = packagedModuleIds.filter((id) => !knownModules.has(id));
      const candidates = [...new Set([...installedModuleIds, ...packagedModuleIds])]
        .filter((id) => !REQUIRED_MODULE_IDS.has(id));
      const initial = new Set(candidates.filter((id) => installedModuleIds.includes(id) || newModules.includes(id)));
      const chosenModules = manual
        ? await requestManualModuleSelection({ release, root, archiveFiles, candidates, initial, owner })
        : new Set(initial);
      const selectedModules = globalThis.BjtuModuleRegistry.withDependencies(chosenModules);
      globalThis.BjtuModuleRegistry.assertDependencies(selectedModules, [
        ...packagedModuleIds, ...(release.clean ? [] : installedModuleIds)
      ]);
      REQUIRED_MODULE_IDS.forEach((id) => selectedModules.add(id));
      const selectedArchiveFiles = selectFiles(archiveFiles);
      if (!selectedArchiveFiles.length) throw new Error('更新压缩包中没有需要写入的文件');
      const files = filterFilesByModules(selectedArchiveFiles, selectedModules);
      const totalBytes = files.reduce((sum, {entry}) => sum + Math.max(0, Number(entry.uncompressedSize) || 0), 0);
      let completedBytes = 0;
      const reportProgress = (completed, clearing = false) => setStatus('installing', {
        ...tracking,
        manual,
        ...(manual ? { ownerId: release.ownerId } : {}),
        version: release.version,
        name: release.name,
        completed,
        completedBytes,
        totalBytes,
        clearing,
        total: files.length,
        directoryName: root.name
      });
      if (release.clean) {
        await reportProgress(0, true);
        await clearDirectory(root);
      } else {
        await removeUnselectedModules(root, selectedModules);
      }
      await reportProgress(0);
      let completed = 0;
      let writtenCount = 0;
      const fileSystem = globalThis.BjtuUpdateFileSystem;
      const write = release.clean ? fileSystem.writeFile : fileSystem.writeFileIfChanged;
      const directoryCache = new Map();
      let lastReportAt = -Infinity;
      let progressWrite = null;
      try {
        const extract = notify => fileSystem.processFiles(files, async ({ entry, path }) => {
          let bytes = await inflateEntry(entry);
          if (path === 'manifest.json') bytes = fileSystem.applyReleaseVersionName(bytes, release);
          if (await write(root, path, bytes, { directoryCache })) writtenCount += 1;
          completed += 1;
          completedBytes += Math.max(0, Number(entry.uncompressedSize) || 0);
          notify(completedBytes, totalBytes, '写入文件');
          const now = Date.now();
          if (completed < files.length && !progressWrite && now - lastReportAt >= 100) {
            lastReportAt = now;
            progressWrite = reportProgress(completed).catch((error) => {
              console.warn('[bjtu] updater progress write failed:', error);
            }).finally(() => { progressWrite = null; });
          }
        }, {autoConcurrency:true});
        if (report) await extract(report);
        else await fileSystem.withArchiveProgress('extract', totalBytes, extract);
      } finally {
        // Never overwrite a later complete/error status with a pending progress report.
        await progressWrite;
      }
      await reportProgress(completed);
      packagedModuleIds.forEach((id) => knownModules.add(id));
      await BjtuUpdateState.storage.set({
        [MODULE_SELECTION_KEY]: [...selectedModules].filter((id) => !REQUIRED_MODULE_IDS.has(id)),
        [MODULE_KNOWN_IDS_KEY]: [...knownModules],
        [MODULE_KNOWN_IDS_INITIALIZED_KEY]: true
      });
      return writtenCount;
    });
  }

  function normalizeManualRelease(payload) {
    const url = String(payload?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('更新下载地址无效');
    const version = payload?.commit ? '' : String(payload?.version || chrome.runtime.getManifest().version || '').trim();
    return {
      version,
      commit: payload?.commit,
      name: String(payload?.name || version).trim() || version,
      description: String(payload?.description || ''),
      url,
      reload: payload?.reload !== false,
      force: payload?.force === true,
      ownerId: String(payload?.ownerId || ''),
      clean: true
    };
  }

  async function runManualCleanInstall(payload, sender) {
    if (manualInstallPromise) throw new Error('已有全新安装任务正在进行');
    manualInstallPromise = (async () => {
      if (runningPromise) await runningPromise.catch(() => {});
      const release = normalizeManualRelease(payload);
      const directoryHandle = await readDirectoryHandle();
      const root = await validateDirectory(directoryHandle);
      if (!root) throw new Error('尚未授权扩展安装目录，或目录写入权限已失效');
      const task = {
        manual: true, ownerId: release.ownerId, version: release.version,
        name: release.name, directoryName: root.name
      };
      await setStatus('downloading', {...task, loaded: 0, total: 0, percent: null});
      const files = await loadArchiveFiles(release, task);
      const fileCount = await installRelease(root, release, files, { manual: true, owner: sender });
      const record = {
        ver: release.version,
        name: release.name,
        description: release.description,
        hasName:release.hasName,
        fileCount,
        force: release.force,
        reload: release.reload,
        clean: true,
        appliedAt: Date.now(),
        background: true,
        manual: true,
        ownerId: release.ownerId
      };
      await BjtuUpdateState.storage.set({
        [INSTALLED_RELEASE_DESCRIPTION_KEY]: {
          version: release.version,
          desc: release.description,
          updatedAt: Date.now()
        }
      });
      if (!release.reload) {
        await BjtuUpdateState.storage.set({
          [APPLIED_WITHOUT_RELOAD_KEY]: record,
          [PENDING_RELOAD_KEY]: null,
          [STATUS_KEY]: {
            status: 'complete',
            ...record,
            directoryName: root.name,
            checkedAt: Date.now()
          }
        });
        return { updated: true, reloaded: false, fileCount, release };
      }

      const sourceUrl = String(sender?.url || sender?.tab?.url || '');
      let restoreOptionsPath = '';
      try {
        const sourcePath = new URL(sourceUrl).pathname.replace(/^\/+/, '');
        if (sourcePath === 'options/options.html') restoreOptionsPath = sourcePath;
      } catch {}
      await BjtuUpdateState.storage.set({
        [PENDING_RELOAD_KEY]: { ...record, autoReloadRequestedAt: Date.now() },
        [STATUS_KEY]: {
          status: 'reloading',
          ...record,
          directoryName: root.name,
          checkedAt: Date.now()
        }
      });
      await globalThis.BjtuForegroundAppPages?.prepareReload?.({
        ...record,
        reopenApp: false,
        restoreOptionsPath
      }, sender?.tab?.id).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 150));
      await globalThis.BjtuUpdateFileSystem?.closeArchiveProgressWindow?.();
      chrome.runtime.reload();
      return { updated: true, reloaded: true, fileCount, release };
    })().catch(async (error) => {
      globalThis.BjtuUpdateFileSystem.finishArchiveProgressWindow?.();
      const staleDirectoryState = globalThis.BjtuUpdateFileSystem.isInvalidStateError(error);
      if (staleDirectoryState) await clearStoredDirectoryHandle().catch(() => {});
      const normalizedError = staleDirectoryState
        ? new Error('更新期间目录或文件被其他程序修改，请重新选择扩展安装目录。')
        : error;
      await setStatus('error', {
        manual: true,
        ownerId: String(payload?.ownerId || ''),
        error: String(normalizedError?.message || normalizedError)
      }).catch(() => {});
      throw normalizedError;
    }).finally(() => {
      manualInstallPromise = null;
    });
    return manualInstallPromise;
  }

  async function runBackgroundUpdate({ forceCheck = false, suppressRecentReloadRetry = false, installVersion = '' } = {}) {
    if (runningPromise) return runningPromise;
    if (manualInstallPromise) return { skipped: true };
    let tracking = {};
    runningPromise = (async () => {
      const stored = await BjtuUpdateState.storage.get([
        ENABLED_KEY, INSTALL_OPTIONAL_KEY, INSTALL_FORCED_KEY, APPLIED_WITHOUT_RELOAD_KEY, PENDING_RELOAD_KEY,
        DETECTED_NOTIFICATION_VERSION_KEY, INSTALLED_RELEASE_DESCRIPTION_KEY,
        'ignoredUpdateVersion'
      ]);
      const updaterEnabled = stored?.[ENABLED_KEY] === undefined ? true : stored?.[ENABLED_KEY] === true;
      if (stored[PENDING_RELOAD_KEY]?.waitForPages) {
        await reloadPendingUpdate();
        return {updated:true,awaitingReload:true};
      }
      if (!forceCheck && !updaterEnabled) return { skipped: true };
      const manifestVersion = String(chrome.runtime.getManifest().version || '0');
      const appliedVersion = String(stored?.[APPLIED_WITHOUT_RELOAD_KEY]?.ver || '');
      const localVersion = compareVersions(appliedVersion, manifestVersion) > 0 ? appliedVersion : manifestVersion;
      const pendingReloadVersion = String(stored?.[PENDING_RELOAD_KEY]?.ver || '');
      const lastReloadRequestAt = Number(stored?.[PENDING_RELOAD_KEY]?.autoReloadRequestedAt || 0);
      const staleReloadRecentlyRequested = pendingReloadVersion
        && compareVersions(pendingReloadVersion, localVersion) > 0
        && lastReloadRequestAt > 0
        && Date.now() - lastReloadRequestAt < STALE_RELOAD_RETRY_COOLDOWN_MS;
      if (!forceCheck && suppressRecentReloadRetry && staleReloadRecentlyRequested) {
        await setStatus('reload-cooldown', {
          localVersion,
          version: pendingReloadVersion,
          retryAfter: lastReloadRequestAt + STALE_RELOAD_RETRY_COOLDOWN_MS
        });
        return { updated: false, reloadCooldown: true };
      }
      await setStatus('checking', { localVersion });
      const release = await fetchLatestRelease();
      const installRequested = !!installVersion && normalizeVersion(installVersion) === normalizeVersion(release.version);
      if (compareVersions(release.version, localVersion) <= 0) {
        if (compareVersions(release.version, localVersion) === 0) {
          await BjtuUpdateState.storage.set({
            [INSTALLED_RELEASE_DESCRIPTION_KEY]: {
              version: release.version,
              desc: release.description,
              updatedAt: Date.now()
            }
          });
        }
        await setStatus('latest', { localVersion, version: release.version, name: release.name });
        return { updated: false, release };
      }
      const autoInstallForced = (await BjtuUpdateState.storage.get(INSTALL_FORCED_KEY))[INSTALL_FORCED_KEY] !== false;
      const autoInstallEnabled = updaterEnabled && (release.force ? autoInstallForced : stored[INSTALL_OPTIONAL_KEY] === true);
      if (!installRequested && !autoInstallEnabled
        && normalizeVersion(stored.ignoredUpdateVersion) === normalizeVersion(release.version)) {
        await setStatus('ignored', {localVersion, version:release.version, name:release.name});
        return { updated: false, ignored: true, release };
      }
      const retryingStaleInstallation = normalizeVersion(stored?.[PENDING_RELOAD_KEY]?.ver)
        === normalizeVersion(release.version);
      const installUpdate = installRequested || autoInstallEnabled || (!release.force && retryingStaleInstallation);
      const installedDescription = stored?.[INSTALLED_RELEASE_DESCRIPTION_KEY];
      const previousDescription = installedDescription
        && normalizeVersion(installedDescription.version) === normalizeVersion(localVersion)
        ? String(installedDescription.desc || '')
        : '';
      if (!installUpdate || !await hasActivePage()) await notifyUpdateDetected(
        release,
        stored?.[DETECTED_NOTIFICATION_VERSION_KEY],
        installUpdate,
        previousDescription
      );
      if (!installUpdate) {
        await setStatus('optional-update-available', {
          localVersion,
          version: release.version,
          name: release.name,
          force: release.force
        });
        return { updated: false, optionalUpdateAvailable: true, release };
      }
      const directoryHandle = await readDirectoryHandle();
      const root = await validateDirectory(directoryHandle);
      if (!root) {
        await notifyUpdateIssue(
          'permission',
          directoryHandle
            ? '扩展安装目录没有写入权限，请在全屏页面重新选择并授权目录。'
            : '尚未授权扩展安装目录，请先在全屏页面手动更新一次并选择目录。',
          release.version
        );
        await setStatus('directory-required', {
          localVersion,
          version: release.version,
          name: release.name,
          force: release.force
        });
        return { updated: false, directoryRequired: true, release };
      }
      activeAutoCleanOwnerId = `background:${crypto.randomUUID()}`;
      tracking = {automatic:true, clean:release.clean, ownerId:activeAutoCleanOwnerId};
      const task = {...tracking, version:release.version, name:release.name};
      await setStatus('downloading', task);
      const files = await loadArchiveFiles(release, task);
      const fs = globalThis.BjtuUpdateFileSystem;
      await setStatus('installing',{...tracking,version:release.version,name:release.name,preparing:true});
      const totalBytes = files.reduce((sum, item) => sum + item.entry.uncompressedSize, 0);
      const {fileCount, metadataOnly} = await fs.withArchiveProgress('extract', totalBytes, async report => {
        if (await applyMetadataOnlyRelease(root, release, files, report)) {
          return {fileCount: 1, metadataOnly: true};
        }
        await clearUpdateIssueNotificationState('permission');
        return {fileCount: await installRelease(root, release, files, {tracking, report})};
      });
      const reloadRequired = release.reload;
      const record = {
        ...tracking,
        ...(metadataOnly ? {metadataOnly} : {}),
        ver: release.version,
        name: release.name,
        description: release.description,
        hasName:release.hasName,
        fileCount,
        force: release.force,
        reload: reloadRequired,
        clean: release.clean,
        appliedAt: Date.now(),
        background: true
      };
      await finishAutomaticInstall(record, root);
      return metadataOnly ? {updated:true,metadataOnly,release} : {updated:true,reloaded:false,release,fileCount};
    })().catch(async (error) => {
      globalThis.BjtuUpdateFileSystem.finishArchiveProgressWindow?.();
      const staleDirectoryState = globalThis.BjtuUpdateFileSystem.isInvalidStateError(error);
      if (staleDirectoryState) await clearStoredDirectoryHandle().catch(() => {});
      const normalizedError = staleDirectoryState
        ? new Error('更新期间目录或文件被其他程序修改，请在全屏页面重新选择扩展安装目录。')
        : error;
      const category = staleDirectoryState ? 'permission' : classifyUpdateIssue(normalizedError);
      if (category === 'permission') {
        await notifyUpdateIssue('permission', String(normalizedError?.message || normalizedError), '').catch(() => {});
      }
      await setStatus('error', { ...tracking, error: String(normalizedError?.message || normalizedError) }).catch(() => {});
      throw normalizedError;
    }).finally(() => {
      activeAutoCleanOwnerId = '';
      runningPromise = null;
    });
    return runningPromise;
  }

  async function ensureAlarm() {
    const stored = await BjtuUpdateState.storage.get([INTERVAL_KEY]).catch(() => ({}));
    const interval = normalizeIntervalMinutes(stored?.[INTERVAL_KEY]);
    const existing = await chrome.alarms.get(ALARM_NAME).catch(() => null);
    if (existing && Number(existing.periodInMinutes || 0) === interval) return existing;
    if (existing) await chrome.alarms.clear(ALARM_NAME).catch(() => false);
    chrome.alarms.create(ALARM_NAME, { delayInMinutes: interval, periodInMinutes: interval });
    return chrome.alarms.get(ALARM_NAME).catch(() => null);
  }

  chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    if (notificationId.startsWith(COMPLETE_NOTIFICATION_PREFIX) && buttonIndex === 0) {
      void reloadPendingUpdate(true).catch(console.warn);
      return;
    }
    if (!notificationId.startsWith(DETECTED_NOTIFICATION_PREFIX)) return;
    const version = notificationId.slice(DETECTED_NOTIFICATION_PREFIX.length);
    void (async () => {
      if (buttonIndex === 1) {
        await BjtuUpdateState.storage.set({ ignoredUpdateVersion: version });
      } else if (buttonIndex === 0) {
        await chrome.notifications.clear(notificationId);
        if (runningPromise) await runningPromise;
        await runBackgroundUpdate({ forceCheck: true, installVersion: version });
        return;
      }
      await chrome.notifications.clear(notificationId);
    })().catch((error) => console.warn('[bjtu] update notification action failed:', error));
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === 'bjtu-update-pending-reload') void reloadPendingUpdate().catch(console.warn);
    if (alarm?.name === ALARM_NAME) runBackgroundUpdate().catch(() => {});
  });
  chrome.runtime.onInstalled.addListener(() => {
    ensureAlarm().then(() => runBackgroundUpdate({ suppressRecentReloadRetry: true })).catch(() => {});
  });
  chrome.runtime.onStartup.addListener(() => {
    ensureAlarm().then(() => runBackgroundUpdate({ suppressRecentReloadRetry: true })).catch(() => {});
  });
  BjtuUpdateState.onChanged.addListener((changes, area) => {
    if (area !== 'local' || (!changes[ENABLED_KEY] && !changes[INSTALL_OPTIONAL_KEY] && !changes[INSTALL_FORCED_KEY] && !changes[INTERVAL_KEY])) return;
    void ensureAlarm();
    if (changes[ENABLED_KEY]?.newValue === true || changes[INSTALL_OPTIONAL_KEY]?.newValue === true || changes[INSTALL_FORCED_KEY]?.newValue === true) {
      runBackgroundUpdate().catch(() => {});
    }
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'BJTU_UPDATER_RELOAD' && sender.id === chrome.runtime.id) {
      reloadPendingUpdate(true).then(ok => sendResponse({ok}),error => sendResponse({ok:false,message:error.message}));
      return true;
    }
    if (message?.type === 'VERIFY_UPDATER_DIRECTORY_BACKGROUND_ACCESS') {
      verifyBackgroundDirectoryWriteAccess(message?.expectedForegroundProbe)
        .then((probe) => sendResponse({ ok: true, probe }))
        .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
      return true;
    }
    if (message?.type === 'BACKGROUND_UPDATE_MODULE_SELECTION') {
      sendResponse({ ok: resolveManualModuleSelection(message?.payload) });
      return false;
    }
    if (message?.type === 'BACKGROUND_UPDATE_INSTALL_KEEPALIVE') {
      sendResponse({ ok: !!manualInstallPromise });
      return false;
    }
    if (message?.type === 'BACKGROUND_UPDATE_GET_ACTIVE_INSTALL') {
      BjtuUpdateState.storage.get(STATUS_KEY).then(stored => {
        const status = stored[STATUS_KEY];
        sendResponse({status:status?.status === 'awaiting-reload' ||
          (status?.automatic && runningPromise) || (status?.manual && manualInstallPromise) ? status : null});
      }, () => sendResponse({status:null}));
      return true;
    }
    if (!['BACKGROUND_UPDATE_CHECK_NOW', 'BACKGROUND_UPDATE_INSTALL_CLEAN'].includes(message?.type)) return false;
    const task = message.type === 'BACKGROUND_UPDATE_INSTALL_CLEAN'
      ? runManualCleanInstall(message?.payload, sender)
      : runBackgroundUpdate({ forceCheck: message?.payload?.automatic !== true });
    task
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  });
  const checkClosedPages = () => { void reloadPendingUpdate().catch(console.warn); };
  chrome.tabs.onRemoved.addListener(checkClosedPages);
  chrome.tabs.onUpdated.addListener((_id, change) => { if (change.url) checkClosedPages(); });
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'bjtu-update-page' || port.sender?.id !== chrome.runtime.id) return;
    port.onDisconnect.addListener(() => { setTimeout(checkClosedPages, 200); });
  });
  void globalThis.BjtuUpdateFileSystem.ensureFileConcurrencyDefaults().then(ensureAlarm)
    .catch((error) => console.warn('[bjtu] updater defaults initialization failed:', error));

  globalThis.BjtuBackgroundUpdater = Object.freeze({
    run: (options) => runBackgroundUpdate(options),
    reload: (force = false) => reloadPendingUpdate(force)
  });
})();
