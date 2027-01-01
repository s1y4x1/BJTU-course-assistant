importScripts('../core/update-state.js');
const SYSTEM_NOTIFICATION_STATUS_KEY = 'systemNotificationStatus';
const SYSTEM_NOTIFICATION_TEST_ID = 'bjtu-system-notification-test';
const ACADEMIC_BB_NOTIFICATION_PREFIX = 'bjtu-academic-bb-availability:';
const BJTU_TAB_GROUP_TITLE = 'BJTU 课程助手';
const BJTU_TAB_GROUP_COLOR = 'blue';
const GROUP_EXTENSION_TABS_ENABLED_KEY = 'groupExtensionTabsEnabled';

const BJTU_ACTION_ICON_PATHS = Object.freeze({
  16: 'icons/16.png',
  32: 'icons/128.png',
  48: 'icons/128.png',
  128: 'icons/128.png'
});
let bjtuBridgeIndicatorConnected = false;
let bjtuBridgeActionIconsPromise = null;
let bjtuActionUpdateProgress = null;
let bjtuBridgeIndicatorRenderPromise = null;
let bjtuBridgeIndicatorRenderPending = false;

async function createBjtuBridgeActionIcons() {
  const sourceEntries = await Promise.all(['icons/16.png', 'icons/128.png'].map(async (path) => {
    const response = await fetch(chrome.runtime.getURL(path));
    if (!response.ok) throw new Error(`读取扩展图标失败：HTTP ${response.status}`);
    return [path, await createImageBitmap(await response.blob())];
  }));
  const sources = Object.fromEntries(sourceEntries);
  try {
    const original = {};
    const connected = {};
    for (const size of [16, 32, 48, 128]) {
      const canvas = new OffscreenCanvas(size, size);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('无法创建扩展图标画布');
      const source = sources[size === 16 ? 'icons/16.png' : 'icons/128.png'];
      context.drawImage(source, 0, 0, size, size);
      original[size] = context.getImageData(0, 0, size, size);
      const radius = Math.max(2.5, size * 0.145);
      const inset = Math.max(0.75, size * 0.035);
      const center = size - radius - inset;
      context.beginPath();
      context.arc(center, center, radius, 0, Math.PI * 2);
      context.fillStyle = '#22c55e';
      context.fill();
      context.lineWidth = Math.max(1, size * 0.045);
      context.strokeStyle = '#ffffff';
      context.stroke();
      connected[size] = context.getImageData(0, 0, size, size);
    }
    return { original, connected };
  } finally {
    Object.values(sources).forEach((source) => source.close?.());
  }
}

function buildBjtuBridgeActionImageData(icons, connected, progress) {
  const base = connected ? icons.connected : icons.original;
  if (!progress) return base;
  const imageData = {};
  for (const size of [16, 32, 48, 128]) {
    const source = new OffscreenCanvas(size, size);
    const canvas = new OffscreenCanvas(size, size);
    source.getContext('2d').putImageData(base[size], 0, 0);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('无法创建扩展图标画布');
    context.drawImage(source, size * .19, size * .19, size * .62, size * .62);
    context.lineWidth = Math.max(3, size * .14);
    context.lineCap = 'round';
    const radius = size * .42;
    const value = progress.percent;
    const color = progress.phase === 'downloading' ? '#1976d2' : '#22c55e';
    context.beginPath();
    context.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
    context.strokeStyle = '#94a3b866';
    context.stroke();
    if (value > 0) {
      context.beginPath();
      context.arc(size / 2, size / 2, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * value);
      context.strokeStyle = color;
      context.stroke();
    }
    imageData[size] = context.getImageData(0, 0, size, size);
  }
  return imageData;
}

async function renderBjtuBridgeActionIndicator() {
  try {
    bjtuBridgeActionIconsPromise ||= createBjtuBridgeActionIcons();
    const icons = await bjtuBridgeActionIconsPromise;
    const connected = bjtuBridgeIndicatorConnected;
    const progress = bjtuActionUpdateProgress;
    await chrome.action.setIcon({
      imageData: buildBjtuBridgeActionImageData(icons, connected, progress)
    });
    const label = value => value === null ? '未知' : `${Math.round(value * 100)}%`;
    await chrome.action.setTitle({title: progress
      ? `扩展更新：${progress.phase === 'downloading' ? '下载' : '解压/覆盖'} ${label(progress.percent)}`
      : chrome.runtime.getManifest().name});
  } catch (error) {
    bjtuBridgeActionIconsPromise = null;
    if (!bjtuBridgeIndicatorConnected && !bjtuActionUpdateProgress && !bjtuBridgeIndicatorRenderPending) {
      await chrome.action.setIcon({ path: BJTU_ACTION_ICON_PATHS }).catch(() => {});
    }
    console.info('[bjtu] failed to update local Bridge action indicator:', String(error?.message || error));
  }
}

function setBjtuBridgeActionIndicator(connected) {
  bjtuBridgeIndicatorConnected = connected === true;
  bjtuBridgeIndicatorRenderPending = true;
  if (!bjtuBridgeIndicatorRenderPromise) {
    bjtuBridgeIndicatorRenderPromise = (async () => {
      try {
        do {
          bjtuBridgeIndicatorRenderPending = false;
          await renderBjtuBridgeActionIndicator();
        } while (bjtuBridgeIndicatorRenderPending);
      } finally {
        bjtuBridgeIndicatorRenderPromise = null;
      }
    })();
  }
  return bjtuBridgeIndicatorRenderPromise;
}

globalThis.BjtuActionBridgeIndicator = Object.freeze({
  setConnected: setBjtuBridgeActionIndicator
});

function updateBjtuActionProgress(status, { force = false } = {}) {
  const previous = bjtuActionUpdateProgress;
  const state = String(status?.status || '');
  if (!['downloading', 'installing'].includes(state)) {
    bjtuActionUpdateProgress = null;
  } else {
    const loaded = state === 'installing' ? status.completedBytes : status.loaded;
    const total = state === 'installing' ? status.totalBytes : status.total;
    let percent = Number(total) > 0
      ? Math.max(0, Math.min(1, Number(loaded) / Number(total) || 0))
      : null;
    if (percent === null && previous?.phase === state) percent = previous.percent;
    bjtuActionUpdateProgress = { phase: state, percent };
  }
  const next = bjtuActionUpdateProgress;
  if (!force && previous?.phase === next?.phase && previous?.percent === next?.percent) {
    return Promise.resolve();
  }
  return setBjtuBridgeActionIndicator(bjtuBridgeIndicatorConnected);
}
BjtuUpdateState.onChanged.addListener((changes,area)=>{
  if(area==='local'&&changes['updateTask.progress']) {
    void updateBjtuActionProgress(changes['updateTask.progress'].newValue);
  }
});
// Transfer work does not survive worker termination; clear an old progress
// ring on startup. New progress and Bridge changes supersede this render.
void updateBjtuActionProgress(null, { force: true });
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || message?.type!=='BJTU_UPDATER_ICON_PROGRESS')return false;
  void updateBjtuActionProgress(message.progress).then(()=>respond({ok:true}));
  return true;
});

let bjtuTabGroupingQueue = Promise.resolve();

async function groupBjtuExtensionOpenedTabNow(tabId) {
  const id = Number(tabId);
  if (!Number.isInteger(id) || id <= 0 || !chrome?.tabs?.group || !chrome?.tabGroups?.query) return null;
  try {
    const setting = await chrome.storage.local.get(GROUP_EXTENSION_TABS_ENABLED_KEY).catch(() => ({}));
    if (setting?.[GROUP_EXTENSION_TABS_ENABLED_KEY] !== true) return null;
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || !Number.isInteger(tab.windowId)) return null;

    const [groups, windowTabs] = await Promise.all([
      chrome.tabGroups.query({ windowId: tab.windowId }).catch(() => []),
      chrome.tabs.query({ windowId: tab.windowId }).catch(() => [])
    ]);
    const existing = groups.find((group) => group.title === BJTU_TAB_GROUP_TITLE);
    const extensionBase = chrome.runtime.getURL('');
    const tabIds = [id, ...windowTabs
      .filter((item) => item?.pinned !== true && String(item?.url || item?.pendingUrl || '').startsWith(extensionBase))
      .map((item) => Number(item.id))]
      .filter((value, index, values) => Number.isInteger(value) && value > 0 && values.indexOf(value) === index);

    const groupId = await chrome.tabs.group(existing
      ? { groupId: existing.id, tabIds }
      : { tabIds });
    if (!existing) {
      await chrome.tabGroups.update(groupId, {
        title: BJTU_TAB_GROUP_TITLE,
        color: BJTU_TAB_GROUP_COLOR
      });
    }
    return groupId;
  } catch (error) {
    console.info('[bjtu] tab grouping failed:', String(error?.message || error));
    return null;
  }
}

function groupBjtuExtensionOpenedTab(tabId) {
  const task = bjtuTabGroupingQueue.then(() => groupBjtuExtensionOpenedTabNow(tabId));
  bjtuTabGroupingQueue = task.catch(() => null);
  return task;
}

async function createBjtuGroupedTab(createProperties) {
  const tab = await chrome.tabs.create(createProperties);
  await groupBjtuExtensionOpenedTab(tab?.id);
  return tab;
}

globalThis.BjtuTabs = Object.freeze({
  create: createBjtuGroupedTab,
  group: groupBjtuExtensionOpenedTab
});

function getExtensionDownloadHtmlViewerUrl(rawUrl) {
  try {
    const extensionBase = chrome.runtime.getURL('');
    const parsed = new URL(String(rawUrl || ''));
    if (!parsed.href.startsWith(extensionBase)) return '';
    let path = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
    path = path.replace(/\\/g, '/');
    const parts = path.split('/');
    if (parts.length < 2 || parts[0] !== 'downloads') return '';
    if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\0'))) return '';
    if (!/\.(?:html?|xhtml)$/i.test(parts.at(-1))) return '';
    const viewer = new URL(chrome.runtime.getURL('core/html-viewer.html'));
    viewer.searchParams.set('file', parts.join('/'));
    return viewer.href;
  } catch {
    return '';
  }
}

function redirectExtensionDownloadHtmlTab(tabId, rawUrl) {
  if (!Number.isInteger(tabId)) return;
  const viewerUrl = getExtensionDownloadHtmlViewerUrl(rawUrl);
  if (!viewerUrl) return;
  chrome.tabs.update(tabId, { url: viewerUrl }).catch(() => {});
}

chrome.tabs.onCreated.addListener((tab) => {
  const createdUrl = String(tab?.pendingUrl || tab?.url || '');
  if (createdUrl.startsWith(chrome.runtime.getURL(''))) {
    redirectExtensionDownloadHtmlTab(tab.id, createdUrl);
    void groupBjtuExtensionOpenedTab(tab.id);
    return;
  }
  if (!Number.isInteger(tab?.openerTabId)) return;
  chrome.tabs.get(tab.openerTabId).then((opener) => {
    if (String(opener?.url || '').startsWith(chrome.runtime.getURL(''))) {
      void groupBjtuExtensionOpenedTab(tab.id);
    }
  }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const currentUrl = String(changeInfo?.url || tab?.pendingUrl || tab?.url || '');
  redirectExtensionDownloadHtmlTab(tabId, currentUrl);
});

async function createBjtuSystemNotification(notificationId, options, source = 'background', replaceExisting = false) {
  const id = String(notificationId || '').trim();
  const requestedIconUrl = String(options?.iconUrl || '').trim();
  const payload = {
    ...(options && typeof options === 'object' ? options : {}),
    iconUrl: /^(?:data:|blob:|https?:|chrome-extension:)/i.test(requestedIconUrl)
      ? requestedIconUrl
      : chrome.runtime.getURL(String(requestedIconUrl || 'icons/128.png').replace(/^\/+/, ''))
  };
  const attemptedAt = Date.now();
  try {
    if (replaceExisting && id) await chrome.notifications.clear(id).catch(() => false);
    const createdId = await new Promise((resolve, reject) => {
      chrome.notifications.create(id || undefined, payload, (resultId) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message || '创建系统通知失败'));
        else resolve(String(resultId || id));
      });
    });
    await chrome.storage.local.set({
      [SYSTEM_NOTIFICATION_STATUS_KEY]: {
        status: 'success',
        source: String(source || 'background'),
        notificationId: createdId,
        attemptedAt
      }
    }).catch(() => {});
    return createdId;
  } catch (error) {
    await chrome.storage.local.set({
      [SYSTEM_NOTIFICATION_STATUS_KEY]: {
        status: 'error',
        source: String(source || 'background'),
        notificationId: id,
        attemptedAt,
        error: String(error?.message || error || '创建系统通知失败')
      }
    }).catch(() => {});
    throw error;
  }
}

globalThis.BjtuSystemNotifications = Object.freeze({ create: createBjtuSystemNotification });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'VE_PREPARE_HEADER_QR_PREVIEW') return false;
  if (String(sender.url || '').split(/[?#]/, 1)[0] !== chrome.runtime.getURL('app/app.html')) return false;
  void (async () => {
    const source = String(message.zipUrl || '');
    const zip = new URL(source);
    const zipName = zip.pathname.split('/').pop();
    if (zip.origin !== 'http://123.121.147.7:8081' || zip.username || zip.password
        || !zip.pathname.startsWith('/rp/') || !/\.zip$/i.test(zipName)) {
      throw new Error('上传接口未返回有效的智慧课程平台 ZIP 地址');
    }
    const base = 'http://123.121.147.7:1936/kk/';
    const preview = new URL('onlinePreview', base);
    const bytes = new TextEncoder().encode(source);
    preview.searchParams.set('url', btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')));
    const response = await fetch(preview.href, {credentials:'include', cache:'no-store'});
    if (!response.ok) throw new Error(`在线预览失败：HTTP ${response.status}`);
    await response.text();
    return {ok:true, url:`${base}${zipName}_/index.html`};
  })().then(sendResponse, error => sendResponse({ok:false, error:String(error?.message || error)}));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'VE_UPLOAD_CONFIRMATION_FOCUS') return false;
  const page = String(sender.url || '').split('?')[0];
  if (![chrome.runtime.getURL('app/app.html'), chrome.runtime.getURL('modules/ve/uploader/index.html')].includes(page)
      || !Number.isInteger(sender.tab?.id)) return false;
  void (async () => {
    const tab = await chrome.tabs.update(sender.tab.id, { active: true });
    const browserWindow = await chrome.windows.get(tab.windowId);
    if (browserWindow.state === 'minimized') await chrome.windows.update(browserWindow.id, { state: 'normal' });
    await chrome.windows.update(browserWindow.id, { focused: true });
    return { ok: true };
  })().then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

async function restoreBrowserWindowAfterNotificationClick() {
  const browserWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (!Number.isInteger(browserWindow?.id)) return;
  if (browserWindow.state === 'minimized') {
    await chrome.windows.update(browserWindow.id, { state: 'normal' }).catch(() => null);
  }
  await chrome.windows.update(browserWindow.id, { focused: true }).catch(() => null);
}

chrome.notifications.onClicked.addListener(() => {
  void restoreBrowserWindowAfterNotificationClick();
});

// Remove diagnostic notifications created by the temporary VE quick-login
// instrumentation. They used unique IDs and can otherwise survive a reload.
void chrome.notifications.getAll().then((notifications) => Promise.all(
  Object.keys(notifications || {})
    .filter((id) => /^bjtu-ve-quick-login-(?:detected|verified|saved):/.test(id))
    .map((id) => chrome.notifications.clear(id).catch(() => false))
)).catch(() => {});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'GROUP_BJTU_OPENED_TAB') return undefined;
  const tabId = Number(message?.tabId ?? sender?.tab?.id);
  groupBjtuExtensionOpenedTab(tabId)
    .then((groupId) => sendResponse({ ok: groupId != null, groupId }))
    .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
  return true;
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!['SYSTEM_NOTIFICATION_TEST', 'SYSTEM_NOTIFICATION_CREATE'].includes(message?.type)) return undefined;
  const isTest = message.type === 'SYSTEM_NOTIFICATION_TEST';
  const notificationId = isTest
    ? SYSTEM_NOTIFICATION_TEST_ID
    : String(message?.notificationId || '').trim();
  const options = isTest ? {
    type: 'basic',
    title: 'BJTU 课程助手通知测试',
    message: '系统通知创建成功。后续作业、成绩、更新等通知也会通过此通道发送。',
    priority: 2
  } : message?.options;
  if (!notificationId || !options || typeof options !== 'object') {
    sendResponse({ ok: false, message: '系统通知参数不完整' });
    return false;
  }
  createBjtuSystemNotification(
    notificationId,
    options,
    isTest ? 'test' : String(message?.source || 'extension-page'),
    isTest || message?.replaceExisting === true
  )
    .then((notificationId) => sendResponse({ ok: true, notificationId }))
    .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'ACADEMIC_BB_COURSE_NOTIFICATION') return undefined;
  const tabId = Number(sender?.tab?.id);
  const key = String(message?.payload?.key || 'course').trim().slice(0, 160);
  const title = String(message?.payload?.title || 'BB酱查课余量').slice(0, 160);
  const notificationId = `${ACADEMIC_BB_NOTIFICATION_PREFIX}${Number.isInteger(tabId) ? tabId : 0}:${encodeURIComponent(key)}`;
  const options = {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/128.png'),
    title,
    message: String(message?.payload?.text || '发现课程余量').slice(0, 500),
    priority: 2,
    requireInteraction: true
  };
  chrome.notifications.update(notificationId, options, (updated) => {
    const updateError = chrome.runtime.lastError;
    if (!updateError && updated) {
      sendResponse({ ok: true, notificationId });
      return;
    }
    chrome.notifications.create(notificationId, options, (createdId) => {
      const createError = chrome.runtime.lastError;
      sendResponse(createError
        ? { ok: false, message: String(createError.message || createError) }
        : { ok: true, notificationId: createdId || notificationId });
    });
  });
  return true;
});

// 工具栏固定状态查询
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'GET_ACTION_PINNED_STATE') return undefined;
  (async () => {
    try {
      const settings = await chrome.action.getUserSettings();
      sendResponse({ ok: true, supported: true, pinned: settings?.isOnToolbar === true });
    } catch {
      sendResponse({ ok: true, supported: false, pinned: false });
    }
  })();
  return true;
});

// 卸载后打开反馈表单
chrome.runtime.setUninstallURL('https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=DQSIkWdsW0yxEjajBLZtrQAAAAAAAAAAAAN__ho_aVhUQUM0RkwwWlRCTFlTODg4QzMxQURPTElYWS4u').catch(() => {});

const workerDependencies = new Set(['core/update-state.js','core/omnibox.js','core/offscreen-manager.js']);
function tryImportModuleScripts(...paths) {
  for (const path of paths) workerDependencies.add(new URL(path, self.location.href).pathname.slice(1));
  try {
    importScripts(...paths);
    return true;
  } catch (error) {
    console.info('[bjtu] optional module unavailable:', paths[0], String(error?.message || error));
    return false;
  }
}

importScripts('../core/omnibox.js');

const veBackgroundReady = tryImportModuleScripts(
  '../modules/ve/address.js',
  '../modules/ve/vendor/des.js',
  '../core/md5.js',
  '../modules/ve/login-utils.js',
  '../modules/ve/account-store.js',
  '../modules/ve/uploader/upload-common.js',
  '../modules/ve/homework-core.js'
);
tryImportModuleScripts('../core/stream-response.js');
tryImportModuleScripts('../core/asset-store.js');
tryImportModuleScripts('../core/popup-window.js');
tryImportModuleScripts('../core/captcha-assets.js');
tryImportModuleScripts('../core/page-toast.js');
tryImportModuleScripts('../core/homework-reminders.js');
// Keep dependencies and host in one ordered batch: a failed import must not
// register the host with permanently captured undefined dependencies.
tryImportModuleScripts(
  '../core/md5.js',
  '../modules/lepao/protocol.js',
  '../modules/lepao/route.js',
  '../modules/lepao/plan.js',
  '../modules/lepao/reminders.js',
  '../modules/lepao/task.js',
  '../modules/lepao/background.js'
);
tryImportModuleScripts('../UI/theme.js','../UI/colors.js');
tryImportModuleScripts('../modules/captcha/mis-assets.js');
tryImportModuleScripts('../modules/captcha/recognizer.js');
if (veBackgroundReady) tryImportModuleScripts('../modules/ve/login-service.js');
if (veBackgroundReady) tryImportModuleScripts('../modules/ve/course-teacher-switch-background.js');
if (veBackgroundReady) tryImportModuleScripts('../modules/ve/anti-debug.js');
const academicBackgroundReady = tryImportModuleScripts(
  '../modules/academic/score-statistics.js',
  '../modules/academic/cache-store.js',
  '../modules/academic/system.js'
);
if (academicBackgroundReady) void globalThis.BjtuAcademicCacheStore.readAll().catch(() => {});
tryImportModuleScripts('../modules/sso/vendor/sm2.min.js', '../modules/sso/system.js');
tryImportModuleScripts('../modules/mail/system.js');
tryImportModuleScripts('../modules/campusnet/background.js');
tryImportModuleScripts('../modules/chatroom/background.js');
tryImportModuleScripts('../modules/updater/progress-options-ui.js', '../modules/updater/sources.js', '../modules/updater/filesystem.js', '../modules/updater/progress-window.js', '../modules/updater/background.js');
tryImportModuleScripts('../modules/jlgj/background.js');
tryImportModuleScripts('../modules/mooc/background.js');
tryImportModuleScripts('../modules/mrjzy/background.js');
tryImportModuleScripts('../modules/ykt/network.js');
tryImportModuleScripts('../modules/mrjzy/network.js');
tryImportModuleScripts('../modules/jlgj/network.js');
tryImportModuleScripts('../modules/xuetangx/platform.js');
tryImportModuleScripts('../modules/citel/background.js');
tryImportModuleScripts('../modules/phyvlab/background.js');
tryImportModuleScripts('../core/background-homework-platforms.js');
tryImportModuleScripts('../core/module-registry.js');
for (const [id, definition] of Object.entries(globalThis.BjtuModuleRegistry.definitions)) {
  if (definition.backgroundEntry) tryImportModuleScripts(`../modules/${id}/${definition.backgroundEntry}`);
}
tryImportModuleScripts('../core/format-result.js', '../modules/api/data-queries.js', '../modules/api/operations.js', '../modules/api/background.js');
tryImportModuleScripts('../modules/api/script-files.js','../modules/api/script-library.js','../modules/api/script-reminders.js');
tryImportModuleScripts(
  '../modules/llm/defaults.js',
  '../modules/llm/proactive.js',
  '../modules/llm/model-info.js',
  '../modules/llm/qwen-tab-transport.js',
  '../modules/llm/qwen-client.js',
  '../modules/llm/local-client.js',
  '../modules/llm/compatible-client.js',
  '../modules/llm/agent.js',
  '../modules/llm/background.js'
);
tryImportModuleScripts('../modules/local-bridge/client.js');
if (veBackgroundReady) tryImportModuleScripts('../modules/ve/background-homework.js');
tryImportModuleScripts('./account-upload.js');
tryImportModuleScripts('./task-center.js');

globalThis.bjtuRuntimePaths = () => [...workerDependencies,
  ...OPTIONAL_CONTENT_SCRIPTS.flatMap(item => [...(item.js || []), ...(item.css || [])])];

const OPTIONAL_CONTENT_SCRIPTS = [
  {
    id: 'bjtu-sso-login-capture', module: 'sso',
    matches: ['https://sso.bjtu.edu.cn/sso/login*', 'https://sso.bjtu.edu.cn/o/authorize*'],
    js: ['modules/sso/sso-login-capture.js'], runAt: 'document_start'
  },
  {
    id: 'bjtu-sso-login-capture-main', module: 'sso',
    matches: ['https://sso.bjtu.edu.cn/sso/login*', 'https://sso.bjtu.edu.cn/o/authorize*'],
    js: ['modules/sso/sso-login-capture-main.js'], runAt: 'document_idle', world: 'MAIN'
  },
  {
    id: 'bjtu-ve-login-response-detector',
    module: 've',
    matches: ['http://123.121.147.7:88/*'],
    js: ['modules/ve/login-response-detector.js'],
    runAt: 'document_start',
    allFrames: true
  },
  {
    id: 'bjtu-ve-login-network-observer',
    module: 've',
    matches: ['http://123.121.147.7:88/*'],
    js: ['modules/ve/login-network-observer-main.js'],
    runAt: 'document_start',
    world: 'MAIN',
    allFrames: true
  },
  {
    id: 'bjtu-ve-login-overlay',
    module: 've',
    matches: ['http://123.121.147.7:88/ve/*'],
    js: [
      'modules/ve/vendor/des.js',
      'modules/ve/login-credentials-dialog.js',
      'modules/ve/login-overlay.js'
    ],
    runAt: 'document_idle'
  },
  {
    id: 'bjtu-ve-course-teacher-switch',
    module: 've',
    matches: ['http://123.121.147.7:88/ve/back/coursePlatform/coursePlatform.shtml*', 'http://2071565063:88/ve/back/coursePlatform/coursePlatform.shtml*'],
    js: ['modules/ve/course-teacher-switch.js'],
    runAt: 'document_idle',
    allFrames: true
  },
  {
    id: 'bjtu-ve-course-menu',
    module: 've',
    enabledStorageKey: 'veSupplementCourseMenuEnabled',
    defaultEnabled: true,
    matches: ['http://123.121.147.7:88/ve/back/coursePlatform/coursePlatform.shtml*', 'http://2071565063:88/ve/back/coursePlatform/coursePlatform.shtml*'],
    js: ['modules/ve/course-menu-main.js'],
    runAt: 'document_start',
    world: 'MAIN',
    allFrames: true
  },
  {
    id: 'bjtu-ve-course-homework-stats',
    module: 've',
    enabledStorageKey: 'veInjectCourseHomeworkEnabled',
    defaultEnabled: true,
    matches: ['http://123.121.147.7:88/ve/back/coursePlatform/coursePlatform.shtml*'],
    js: ['modules/ve/course-homework-stats.js'],
    runAt: 'document_idle'
  },
  {
    id: 'bjtu-ve-video-native-layout',
    module: 've',
    matches: ['http://123.121.147.7:88/*', 'http://2071565063:88/*'],
    js: ['modules/ve/video-native-layout.js'],
    runAt: 'document_start',
    world: 'MAIN',
    allFrames: true,
    matchOriginAsFallback: true
  },
  {
    id: 'bjtu-ve-video-page',
    module: 've',
    matches: ['http://123.121.147.7:88/*', 'http://2071565063:88/*'],
    js: ['modules/ve/video-page.js'],
    css: ['modules/ve/video-page.css'],
    runAt: 'document_idle',
    allFrames: true,
    matchOriginAsFallback: true
  },
  { id: 'bjtu-mooc-inject', module: 'mooc', matches: ['https://www.icourse163.org/*'], js: ['modules/mooc/inject.js'], runAt: 'document_idle' },
  { id: 'bjtu-jlgj-theme', module: 'jlgj', matches: ['https://i.jielong.com/*'], js: ['modules/jlgj/theme.js'], runAt: 'document_start' },
  { id: 'bjtu-jlgj-responses', module: 'jlgj', matches: ['https://i.jielong.com/*'], js: ['modules/jlgj/responses.js'], runAt: 'document_start', world: 'MAIN' },
  {
    id: 'bjtu-ve-external-homework-list', module: 've', enabledStorageKey: 'veExternalHomeworkScriptEnabled',
    matches: [
      'http://123.121.147.7:88/ve/back/coursePlatform/coursePlatform.shtml?method=toCoursePlatformIndex',
      'http://123.121.147.7:88/ve/back/coursePlatform/coursePlatform.shtml?method=toCoursePlatformIndex&*'
    ],
    js: ['modules/ve/external-script-compat.js', 'modules/ve/external/新海天帮你列智慧教学平台作业清单.user.js'], runAt: 'document_idle'
  },
  {
    id: 'bjtu-academic-assessment-satisfied',
    module: 'academic',
    enabledStorageKey: 'academicAssessmentExternalScriptEnabled',
    defaultEnabled: true,
    matches: ['https://aa.bjtu.edu.cn/teaching_assessment/stu*'],
    js: ['modules/academic/external/BJTU 北京交通大学 一键评教为“非常满意”并填写主观意见.user.js'],
    runAt: 'document_start'
  },
{
    id: 'bjtu-academic-bb-course-availability',
    module: 'academic',
    enabledStorageKey: 'academicBbCourseAvailabilityExternalScriptEnabled',
    defaultEnabled: true,
    matches: ['https://aa.bjtu.edu.cn/course_selection/courseselecttask/selects/*'],
    js: ['modules/academic/external/BB酱帮你查课余量 (2026修复版).user.js'],
    runAt: 'document_start'
  },
  {
    id: 'bjtu-cas-captcha-login',
    module: 'captcha',
    matches: ['https://cas.bjtu.edu.cn/auth/login/*'],
    js: ['modules/captcha/cas-login.js'],
    runAt: 'document_idle'
  },
  {
    id: 'bjtu-ve-captcha-fill',
    module: 'captcha',
    matches: ['http://123.121.147.7:88/ve/*', 'http://2071565063:88/ve/*','https://service.bjtu.edu.cn/login*'],
    js: ['modules/captcha/ve-login.js'],
    runAt: 'document_idle'
  },
  {
    id: 'bjtu-qwen-page-bridge',
    module: 'llm',
    matches: ['https://chat.qwen.ai/*'],
    js: ['modules/llm/content-script.js'],
    runAt: 'document_idle'
  },
  {
    id: 'bjtu-dddd-captcha-fill', module: 'captcha',
    matches: ['http://ecard.njtu.edu.cn/servicehall/*', 'https://sso.bjtu.edu.cn/*'],
    js: ['modules/captcha/image-fill.js'], runAt: 'document_idle', allFrames: true
  },
  {
    id: 'bjtu-mj-spider-man-easter-egg',
    module: 'MJ',
    enabledStorageKey: 'mjExternalScriptEnabled',
    matches: ['<all_urls>'],
    js: [
      'modules/MJ/media-replacer.js',
      'modules/MJ/external/MJ 蜘蛛侠网页彩蛋.user.js'
    ],
    runAt: 'document_end'
  }
];
const LEGACY_OPTIONAL_CONTENT_SCRIPT_IDS = new Set([
  'bjtu-jlgj-capture'
]);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'DDDD_CAPTCHA_MODEL_CHANGED') {
    (async()=>{
      await globalThis.BjtuOffscreenManager?.reset('captcha');
      const tabs=await chrome.tabs.query({url:['http://ecard.njtu.edu.cn/servicehall/*','https://sso.bjtu.edu.cn/*']});
      await Promise.all(tabs.map(tab=>chrome.tabs.sendMessage(tab.id,{type:'DDDD_CAPTCHA_MODEL_READY'}).catch(()=>{})));
      return {ok:true};
    })().then(sendResponse).catch(error=>sendResponse({ok:false,message:error.message}));
    return true;
  }
  if (message?.type === 'DDDD_CAPTCHA_RECOGNIZE' || message?.type === 'DDDD_CAPTCHA_STATUS') {
    const recognizer=globalThis.BjtuCaptchaRecognizer;
    Promise.resolve().then(()=>message.type==='DDDD_CAPTCHA_STATUS'
      ? recognizer.ddddModelStatus()
      : recognizer.recognizeDdddCaptcha(String(message.imageUrl || '')))
      .then(sendResponse).catch(error=>sendResponse({ok:false,message:String(error?.message || error)}));
    return true;
  }
  if (message?.type !== 'MIS_CAPTCHA_RECOGNIZE' && message?.type !== 'TESSERACT_CAPTCHA_RECOGNIZE') return false;
  (async () => {
    try {
      if (!globalThis.BjtuCaptchaRecognizer?.recognizeMisCaptcha) {
        sendResponse({ ok: false, code: 'captcha-module-missing', message: '验证码识别模块尚未就绪' });
        return;
      }
      const blob = await (await fetch(String(message.imageUrl || ''))).blob();
      const result = message.type==='TESSERACT_CAPTCHA_RECOGNIZE'
        ? await globalThis.BjtuCaptchaRecognizer.recognize(blob)
        : await globalThis.BjtuCaptchaRecognizer.recognizeMisCaptcha(blob);
      sendResponse(result);
    } catch (error) {
      sendResponse({ ok: false, code: String(error?.code || ''), message: String(error?.message || error) });
    }
  })();
  return true;
});

async function extensionFileExists(path) {
  try {
    return (await fetch(chrome.runtime.getURL(path), { cache: 'no-store' })).ok;
  } catch {
    return false;
  }
}

let optionalContentScriptSyncPromise = null;
async function doSyncOptionalContentScripts() {
  const academicDefaultsKey = 'academicExternalScriptsEnabledByDefaultV1';
  if (OPTIONAL_CONTENT_SCRIPTS.some(script => script.module === 'academic' && script.defaultEnabled)
      && !(await chrome.storage.local.get(academicDefaultsKey))[academicDefaultsKey]
      && await extensionFileExists('modules/academic/module.json')) {
    await chrome.storage.local.set({
      [academicDefaultsKey]: true,
      academicAssessmentExternalScriptEnabled: true,
      academicBbCourseAvailabilityExternalScriptEnabled: true
    });
  }
  const wanted = [];
  const enabledKeys = OPTIONAL_CONTENT_SCRIPTS.map((script) => script.enabledStorageKey).filter(Boolean);
  const enabledState = enabledKeys.length ? await chrome.storage.local.get(enabledKeys) : {};
  for (const script of OPTIONAL_CONTENT_SCRIPTS) {
    if (script.enabledStorageKey && (enabledState[script.enabledStorageKey] ?? script.defaultEnabled) !== true) continue;
    const scriptFilesExist = (await Promise.all(script.js.map(extensionFileExists))).every(Boolean);
    if (await extensionFileExists(`modules/${script.module}/module.json`)
        && scriptFilesExist) wanted.push(script);
  }
  const managed = new Set([
    ...OPTIONAL_CONTENT_SCRIPTS.map((script) => script.id),
    ...LEGACY_OPTIONAL_CONTENT_SCRIPT_IDS
  ]);
  const registered = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
  const registeredManagedIds = registered
    .map((script) => String(script?.id || ''))
    .filter((id) => managed.has(id));
  if (registeredManagedIds.length) {
    await chrome.scripting.unregisterContentScripts({ ids: registeredManagedIds });
  }
  const registrations = wanted.map(({ module: _module, enabledStorageKey: _enabledStorageKey, defaultEnabled: _defaultEnabled, ...script }) => script);
  if (registrations.length) {
    try {
      await chrome.scripting.registerContentScripts(registrations);
    } catch (error) {
      console.warn('[bjtu] optional content script registration failed:', error);
      return { ok: false, message: String(error?.message || error) };
    }
  }
  return { ok: true, registeredIds: registrations.map((script) => script.id) };
}

function syncOptionalContentScripts() {
  if (!optionalContentScriptSyncPromise) {
    optionalContentScriptSyncPromise = doSyncOptionalContentScripts()
      .finally(() => { optionalContentScriptSyncPromise = null; });
  }
  return optionalContentScriptSyncPromise;
}

chrome.runtime.onInstalled.addListener(() => { void syncOptionalContentScripts(); });
chrome.runtime.onStartup.addListener(() => { void syncOptionalContentScripts(); });
void syncOptionalContentScripts();

const EXTENSION_INSTALLED_AT_KEY = 'extensionInstalledAt';
const EXTENSION_LAST_RELOADED_AT_KEY = 'extensionLastReloadedAt';
const EXTENSION_RUNTIME_SESSION_KEY = 'extensionRuntimeSessionMarker';

async function initializeExtensionRuntimeMetadata() {
  const now = Date.now();
  const [local, session] = await Promise.all([
    chrome.storage.local.get([EXTENSION_INSTALLED_AT_KEY]).catch(() => ({})),
    chrome.storage.session.get([EXTENSION_RUNTIME_SESSION_KEY]).catch(() => ({}))
  ]);
  const patch = {};
  if (!(Number(local?.[EXTENSION_INSTALLED_AT_KEY]) > 0)) patch[EXTENSION_INSTALLED_AT_KEY] = now;
  if (!session?.[EXTENSION_RUNTIME_SESSION_KEY]) {
    patch[EXTENSION_LAST_RELOADED_AT_KEY] = now;
    await chrome.storage.session.set({
      [EXTENSION_RUNTIME_SESSION_KEY]: `${now}:${crypto.randomUUID()}`
    }).catch(() => {});
  }
  if (Object.keys(patch).length) await chrome.storage.local.set(patch).catch(() => {});
}

void initializeExtensionRuntimeMetadata();

const FONT_SIZE_FORCED_DEFAULTS_VERSION_KEY = 'fontSizeForcedDefaultsVersion';
const FONT_SIZE_FORCED_DEFAULTS_VERSION = 1;
const FORCED_DEFAULT_FONT_SIZE_SETTINGS = Object.freeze({
  zeroTitle: 24,
  icon: 22,
  primaryTitle: 20,
  secondaryTitle: 16,
  body: 13,
  auxiliary: 11
});

async function forceCurrentFontSizeDefaultsOnce() {
  const stored = await chrome.storage.local.get([FONT_SIZE_FORCED_DEFAULTS_VERSION_KEY]).catch(() => ({}));
  if (Number(stored?.[FONT_SIZE_FORCED_DEFAULTS_VERSION_KEY] || 0) >= FONT_SIZE_FORCED_DEFAULTS_VERSION) return false;
  await chrome.storage.local.set({
    fontSizeSettings: { ...FORCED_DEFAULT_FONT_SIZE_SETTINGS },
    [FONT_SIZE_FORCED_DEFAULTS_VERSION_KEY]: FONT_SIZE_FORCED_DEFAULTS_VERSION
  });
  return true;
}

void forceCurrentFontSizeDefaultsOnce();

const APP_URL = chrome.runtime.getURL('app/app.html');
const VERSION_AUTO_RELOAD_HANDOFF_KEY = 'versionAutoReloadHandoff';
const VERSION_AUTO_RELOAD_COMPLETED_KEY = 'updateTask.reloadCompleted';
const EXTENSION_RELOAD_RESTORE_ALARM = 'bjtu-extension-reload-restore';
const RELOAD_REOPEN_PATHS = new Set([
  'options/options.html',
  'modules/academic/options.html',
  'modules/MJ/options.html'
]);

function reloadTargetUrl(payload = {}) {
  const targetPath = String(payload?.targetPath || '').replace(/^\/+/, '');
  if (RELOAD_REOPEN_PATHS.has(targetPath)) return chrome.runtime.getURL(targetPath);
  const suffix = payload?.popup === true ? '?popup=1' : '';
  return `${APP_URL}${suffix}`;
}

async function getOpenAppTabs() {
  return (await chrome.tabs.query({}).catch(() => []))
    .filter((tab) => String(tab?.url || '').startsWith(APP_URL));
}

async function refreshOpenAppTabs({moduleChange = false, uninstallTab} = {}) {
  const tabs = moduleChange ? (await chrome.tabs.query({})).filter(tab =>
    [APP_URL, chrome.runtime.getURL('options/options.html')].includes(tab.url?.split(/[?#]/)[0])) : await getOpenAppTabs();
  await Promise.allSettled(tabs.map(tab => {
    if (tab.id === uninstallTab && tab.url.startsWith(APP_URL)) {
      const url = new URL(tab.url);
      url.searchParams.set('openUninstall','1');
      return chrome.tabs.update(tab.id,{url:url.href});
    }
    return chrome.tabs.reload(tab.id);
  }));
  return tabs.length;
}

async function moduleChangesRequireReload(added, removed) {
  const registry = globalThis.BjtuModuleRegistry;
  const changes = [...added,...removed];
  // importScripts is fixed for the lifetime of this worker, including imports
  // attempted before an optional module was installed.
  const workers = new Set([...workerDependencies].map(path =>
    /^modules\/([^/]+)\//i.exec(path)?.[1].toLowerCase()).filter(Boolean));
  if (changes.some(id => !Object.hasOwn(registry.definitions,id) || workers.has(id.toLowerCase()))) return true;
  const installed = await registry.installed;
  const available = await registry.ready;
  for (const id of changes) {
    const exists = await registry.exists(id);
    if (exists !== added.includes(id)) return true;
    installed[id] = exists;
  }
  for (const id of Object.keys(installed)) {
    available[id] = [...registry.withDependencies([id])].every(dep => installed[dep]);
  }
  if (OPTIONAL_CONTENT_SCRIPTS.some(script => changes.includes(script.module))) {
    if (optionalContentScriptSyncPromise) await optionalContentScriptSyncPromise;
    if (!(await syncOptionalContentScripts()).ok) return true;
  }
  return false;
}

async function prepareAppRestoreAfterExtensionReload(payload = {}, sourceTabId = null) {
  const tabs = await getOpenAppTabs();
  const requestedSourceTabId = Number(sourceTabId || payload?.sourceTabId);
  const requestedOptionsPath = String(payload?.restoreOptionsPath || '').replace(/^\/+/, '');
  await chrome.storage.local.set({
    [VERSION_AUTO_RELOAD_HANDOFF_KEY]: {
      ...(payload && typeof payload === 'object' ? payload : {}),
      requestedAt: Date.now(),
      reopenApp: payload?.reopenApp === true || payload.restoreAppOptions || tabs.length > 0,
      appTabs: tabs.map((tab) => ({
        id: Number(tab?.id) || null,
        url: String(tab?.url || APP_URL)
      })).filter((tab) => Number.isInteger(tab.id) && tab.id > 0),
      restoreOptionsPath: RELOAD_REOPEN_PATHS.has(requestedOptionsPath) ? requestedOptionsPath : '',
      sourceTabId: Number.isInteger(requestedSourceTabId) && requestedSourceTabId > 0
        ? requestedSourceTabId
        : null
    }
  });
  return tabs.length;
}

async function reloadExtensionAndOpenApp(payload = {}, sourceTabId = null) {
  const requestedSourceTabId = Number(sourceTabId || payload?.sourceTabId);
  await prepareAppRestoreAfterExtensionReload({
    ...(payload && typeof payload === 'object' ? payload : {}),
    reopenApp: payload?.reopenApp !== false
  }, requestedSourceTabId);
  chrome.alarms.create(EXTENSION_RELOAD_RESTORE_ALARM, { when: Date.now() + 1500 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await globalThis.BjtuUpdateFileSystem?.closeArchiveProgressWindow?.();
  chrome.runtime.reload();
}

globalThis.BjtuForegroundAppPages = Object.freeze({
  refresh: refreshOpenAppTabs,
  prepareReload: prepareAppRestoreAfterExtensionReload
});

async function restoreAppAfterAutomaticExtensionReload() {
  const stored = await chrome.storage.local.get([VERSION_AUTO_RELOAD_HANDOFF_KEY]).catch(() => ({}));
  const handoff = stored?.[VERSION_AUTO_RELOAD_HANDOFF_KEY];
  if (!handoff) return;
  await chrome.alarms.clear(EXTENSION_RELOAD_RESTORE_ALARM).catch(() => false);
  await BjtuUpdateState.storage.set({
    [VERSION_AUTO_RELOAD_COMPLETED_KEY]: {
      ver: String(handoff.ver || ''),
      completedAt: Date.now()
    }
  }).catch(() => {});
  await chrome.storage.local.remove([VERSION_AUTO_RELOAD_HANDOFF_KEY]).catch(() => {});
  if (handoff.background) {
    const localVersion = String(chrome.runtime.getManifest().version || '').replace(/^v/i, '');
    const targetVersion = String(handoff.ver || '').replace(/^v/i, '');
    if (localVersion && targetVersion && localVersion === targetVersion) {
      await BjtuUpdateState.storage.remove(['updateTask.pendingReload']).catch(() => {});
    }
    await BjtuUpdateState.storage.set({
      ['updateTask.progress']: {
        status: 'complete',
        ver: String(handoff.ver || ''),
        name: String(handoff.name || handoff.ver || ''),
        fileCount: Number(handoff.fileCount || 0),
        checkedAt: Date.now(),
        reloaded: true
      }
    }).catch(() => {});
    const completionNotificationId = String(handoff.completionNotificationId || '').trim()
      || `bjtu-background-update-complete:${String(handoff.ver || 'unknown').replace(/^v/i, '')}`;
    await createBjtuSystemNotification(completionNotificationId, {
      type: 'basic',
      iconUrl: 'icons/128.png',
      title: 'BJTU 课程助手已后台更新',
      message: `已更新到 ${handoff.versionName || chrome.runtime.getManifest().version_name || handoff.ver} 并自动重新加载扩展。`,
      priority: 1
    }, 'background-update-complete', true).catch(() => {});
  }
  const restoreOptionsPath = String(handoff.restoreOptionsPath || '').replace(/^\/+/, '');
  const legacyTargetPath = String(handoff.targetPath || '').replace(/^\/+/, '');
  const validOptionsPath = RELOAD_REOPEN_PATHS.has(restoreOptionsPath)
    ? restoreOptionsPath
    : (!Object.prototype.hasOwnProperty.call(handoff, 'appTabs') && RELOAD_REOPEN_PATHS.has(legacyTargetPath)
      ? legacyTargetPath
      : '');
  const savedAppTabs = Array.isArray(handoff.appTabs) ? handoff.appTabs : [];
  if (handoff.restoreAppOptions) {
    savedAppTabs.sort((a,b) => Number(b.id === handoff.sourceTabId) - Number(a.id === handoff.sourceTabId));
  }
  const restoredAppTabs = [];
  const restoreAppUrl = raw => {
    const url = new URL(raw);
    if (handoff.restoreAppOptions && !restoredAppTabs.length) url.hash = 'options';
    if (handoff.openUninstall && !restoredAppTabs.length) url.searchParams.set('openUninstall', '1');
    return url.href;
  };

  if (handoff.reopenApp !== false) {
    for (const saved of savedAppTabs) {
      const tabId = Number(saved?.id);
      if (!Number.isInteger(tabId) || tabId <= 0) continue;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) continue;
      const savedUrl = String(saved?.url || '');
      const url = savedUrl.startsWith(APP_URL) ? savedUrl : APP_URL;
      const updated = await chrome.tabs.update(tabId, { url:restoreAppUrl(url), active: false }).catch(() => null);
      if (updated) restoredAppTabs.push(updated);
    }
    if (!restoredAppTabs.length) {
      const existing = await getOpenAppTabs();
      if (existing.length) {
        const updated = await chrome.tabs.update(existing[0].id, { url:restoreAppUrl(existing[0].url || APP_URL), active: false }).catch(() => null);
        if (updated) restoredAppTabs.push(updated);
      } else {
        const created = await globalThis.BjtuTabs.create({ url:restoreAppUrl(APP_URL), active: !validOptionsPath }).catch(() => null);
        if (created) restoredAppTabs.push(created);
      }
    }
  }

  if (validOptionsPath) {
    const optionsUrl = chrome.runtime.getURL(validOptionsPath);
    const sourceTabId = Number(handoff.sourceTabId);
    let optionsTab = Number.isInteger(sourceTabId) && sourceTabId > 0
      ? await chrome.tabs.get(sourceTabId).catch(() => null)
      : null;
    if (optionsTab) {
      optionsTab = await chrome.tabs.update(sourceTabId, { url: optionsUrl, active: true }).catch(() => null);
    } else {
      const existing = (await chrome.tabs.query({}).catch(() => []))
        .find((tab) => String(tab?.url || '').startsWith(optionsUrl));
      optionsTab = existing
        ? await chrome.tabs.update(existing.id, { url: optionsUrl, active: true }).catch(() => null)
        : await globalThis.BjtuTabs.create({ url: optionsUrl, active: true }).catch(() => null);
    }
    if (optionsTab?.windowId) {
      await chrome.windows.update(optionsTab.windowId, { focused: true }).catch(() => null);
    }
    return;
  }

  if (restoredAppTabs.length) {
    const tab = restoredAppTabs[0];
    await chrome.tabs.update(tab.id, { active: true }).catch(() => null);
    if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => null);
    return;
  }

  // Compatibility with handoffs written by an older extension version.
  if (handoff.reopenApp !== false) {
    await globalThis.BjtuTabs.create({ url: reloadTargetUrl(handoff), active: true }).catch(() => null);
  }
}

void restoreAppAfterAutomaticExtensionReload();

const portalUsernameBindByTab = new Map(); // tabId -> { ts, loginName }
const portalDetectedQuickUsernameByTab = new Map(); // tabId -> { quickUsername, ts } from a pending successful-response check
const portalQuickUsernameToastByTab = new Map(); // tabId -> quickUsername already toasted
const portalDetectedPasswordLoginByTab = new Map(); // tabId -> encrypted password login request
const portalPasswordRecordingTabs = new Set();
const portalQuickUsernameFinalizing = new Map(); // tabId -> shared finalization promise
const LOGIN_ACCOUNT_HISTORY_KEY = 'loginAccountHistory';
const PORTAL_USERNAME_BIND_URL = 'http://123.121.147.7:88/oauth/api/user/thirdLogin';
let portalUsernameBackgroundBindPromise = null;

function notifyPortalUsernameBindStatus(status) {
  try {
    chrome.runtime.sendMessage({ type: 'PORTAL_USERNAME_BIND_STATUS', payload: status }, () => {
      // Receiving end may not exist; ignore.
      void chrome.runtime.lastError;
    });
  } catch {}
}

function isPortalBindAuthenticationUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.hostname === 'mis.bjtu.edu.cn') {
      return /^\/auth\/(?:sso|login)\/?$/i.test(url.pathname);
    }
    if (url.hostname === 'cas.bjtu.edu.cn') {
      return /^\/(?:auth\/login|o\/authorize)\/?$/i.test(url.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

async function decodePortalBindResponse(response) {
  const bytes = await response.arrayBuffer();
  const url = String(response.url || '');
  if (/^http:\/\/123\.121\.147\.7:88\//i.test(url)) {
    try { return new TextDecoder('gbk').decode(bytes); } catch {}
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if (!utf8.includes('\uFFFD')) return utf8;
  try { return new TextDecoder('gbk').decode(bytes); } catch { return utf8; }
}

function portalBindClientRedirect(source, baseUrl) {
  const html = String(source || '').replace(/<!--[\s\S]*?-->/g, '');
  const candidates = [
    { pattern: /(?:window\.)?location(?:\.href)?\s*=\s*(['"])(.*?)\1/is, group: 2 },
    { pattern: /(?:window\.)?location\.replace\s*\(\s*(['"])(.*?)\1\s*\)/is, group: 2 },
    { pattern: /<meta\b[^>]*http-equiv\s*=\s*(['"]?)refresh\1[^>]*content\s*=\s*(['"])(?:[^;]*;\s*url\s*=\s*)?([^'"]+)\2/i, group: 3 },
    { pattern: /<form\b[^>]*\bid\s*=\s*(['"])redirect\1[^>]*\baction\s*=\s*(['"])(.*?)\2/i, group: 3 },
    { pattern: /<form\b[^>]*\baction\s*=\s*(['"])(.*?)\1[^>]*\bid\s*=\s*(['"])redirect\3/i, group: 2 }
  ];
  for (const candidate of candidates) {
    const raw = html.match(candidate.pattern)?.[candidate.group];
    if (!raw) continue;
    try {
      const url = new URL(String(raw).replace(/\\\//g, '/').replace(/&amp;/gi, '&'), baseUrl);
      if (/^https?:$/.test(url.protocol)) return url.href;
    } catch {}
  }
  return '';
}

async function fetchPortalBindPage(url) {
  while (true) {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }
    });
    const html = await decodePortalBindResponse(response);
    if (response.status !== 503) return { response, html };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function performPortalUsernameBindAttempt() {
  let currentUrl = PORTAL_USERNAME_BIND_URL;
  let quickUsername = '';
  for (let step = 0; step < 12; step += 1) {
    const { response, html } = await fetchPortalBindPage(currentUrl);
    const responseUrl = String(response.url || currentUrl);
    if (isPortalBindAuthenticationUrl(responseUrl)) {
      const error = new Error('MIS/CAS 尚未登录');
      error.code = 'PORTAL_BIND_AUTH_REQUIRED';
      throw error;
    }
    if (!response.ok) throw new Error(`MIS 绑定请求失败（HTTP ${response.status}）`);

    quickUsername = extractPortalQuickUsername(responseUrl) || quickUsername;
    if (quickUsername && isPortalLoginResponseSuccess(html)) {
      const record = await fetchBoundPortalAccountInfo(null, quickUsername);
      if (!record) throw new Error('绑定登录成功，但无法读取智慧课程平台账号信息');
      return { record, quickUsername };
    }

    const nextUrl = portalBindClientRedirect(html, responseUrl);
    if (!nextUrl) {
      if (/统一身份认证|用户登录/u.test(html) && /password|loginname/i.test(html)) {
        const error = new Error('MIS/CAS 尚未登录');
        error.code = 'PORTAL_BIND_AUTH_REQUIRED';
        throw error;
      }
      throw new Error('MIS 绑定入口未返回智慧课程平台登录地址');
    }
    quickUsername = extractPortalQuickUsername(nextUrl) || quickUsername;
    currentUrl = nextUrl;
  }
  throw new Error('MIS 绑定跳转次数过多');
}

async function bindPortalUsernameInBackground(requestedLoginName = '') {
  if (portalUsernameBackgroundBindPromise) return portalUsernameBackgroundBindPromise;
  portalUsernameBackgroundBindPromise = (async () => {
    notifyPortalUsernameBindStatus({ status: 'started', background: true, ts: Date.now() });
    let result;
    try {
      result = await performPortalUsernameBindAttempt();
    } catch (error) {
      if (error?.code !== 'PORTAL_BIND_AUTH_REQUIRED') throw error;
      const sso = globalThis.BjtuSsoSystemInternals;
      const platform = (await chrome.storage.local.get('casLoginPlatform').catch(() => ({})))?.casLoginPlatform === 'CAS' ? 'CAS' : 'SSO';
      const autoLogin = platform === 'SSO' ? sso?.autoLoginSavedSsoAccount : sso?.autoLoginSavedAccount;
      if (typeof autoLogin !== 'function') throw new Error('MIS 尚未登录，且没有可用的统一身份认证登录模块');
      const login = await autoLogin().catch((reason) => ({
        ok: false,
        message: String(reason?.message || reason)
      }));
      if (!login?.ok) throw new Error(`MIS 尚未登录，${platform} 自动登录失败：${login?.message || '没有可用的已保存账号'}`);
      result = await performPortalUsernameBindAttempt();
    }
    const userId = String(result?.record?.userId || result?.record?.loginName || requestedLoginName || '').trim();
    const status = {
      status: 'done',
      background: true,
      quickUsername: String(result?.quickUsername || '').trim(),
      quickUsernameChanged: result?.record?.quickUsernameChanged === true,
      userId,
      ts: Date.now()
    };
    notifyPortalUsernameBindStatus(status);
    return { ok: true, ...status };
  })().catch((error) => {
    const status = {
      status: 'error',
      background: true,
      error: String(error?.message || error || '绑定失败'),
      ts: Date.now()
    };
    notifyPortalUsernameBindStatus(status);
    return { ok: false, ...status, message: status.error };
  }).finally(() => {
    portalUsernameBackgroundBindPromise = null;
  });
  return portalUsernameBackgroundBindPromise;
}

try {
  chrome.storage.local.remove([
    'latestResponseJsessionid',
    'latestSentLoginJsessionid',
    'portalUsernameBindStatus',
    'headerQrEnabled',
    '_VERSION_UPDATE_DOWNLOAD_ID'
  ]).catch(() => {});
} catch {}

// 下载完成系统通知点击处理（持久上下文，弹窗关闭后仍有效）
const VERSION_UPDATE_NOTIFICATION_ID = 'bjtu-update-download-complete';
const HOMEWORK_REMINDER_NOTIFICATION_PREFIX = 'bjtu-homework-reminder:';
const BACKGROUND_UPDATE_NOTIFICATION_PREFIX = 'bjtu-background-update-';
chrome.notifications.onClicked.addListener((notifId) => {
  const notificationId = String(notifId || '');
  if (notificationId.startsWith(ACADEMIC_BB_NOTIFICATION_PREFIX)) {
    const match = notificationId.slice(ACADEMIC_BB_NOTIFICATION_PREFIX.length).match(/^(\d+):(.*)$/);
    const tabId = Number(match?.[1]);
    const key = decodeURIComponent(match?.[2] || '');
    if (Number.isInteger(tabId) && tabId > 0) {
      chrome.tabs.update(tabId, { active: true }).then(async (tab) => {
        if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => null);
        await chrome.tabs.sendMessage(tabId, {
          type: 'ACADEMIC_BB_NOTIFICATION_CLICKED',
          payload: { key }
        }).catch(() => null);
      }).catch(() => null);
    }
    chrome.notifications.clear(notificationId, () => void chrome.runtime.lastError);
    return;
  }
  if (notificationId.startsWith(HOMEWORK_REMINDER_NOTIFICATION_PREFIX)
    || notificationId.startsWith(BACKGROUND_UPDATE_NOTIFICATION_PREFIX)) {
    const target = globalThis.BjtuHomeworkReminders.notificationTarget(notificationId);
    void (async () => {
      const tabId = await focusExistingAppTabOrOpen();
      if (target && tabId != null) {
        await chrome.storage.session.set({ [`homeworkReminderOpenTarget:${tabId}`]: target });
        await chrome.tabs.sendMessage(tabId, { type: 'HOMEWORK_REMINDER_OPEN' }).catch(() => {});
      }
    })().catch(console.warn);
    chrome.notifications.clear(notificationId, () => void chrome.runtime.lastError);
    return;
  }
  if (notifId !== VERSION_UPDATE_NOTIFICATION_ID) return;
  globalThis.BjtuTabs.create({ url: 'about:extensions' }).catch(() => {});
  chrome.notifications.clear(notifId, () => void chrome.runtime.lastError);
});

const HOMEWORK_REMINDER_ALARM = 'bjtu-homework-reminder-check';
const HOMEWORK_REMINDER_DEFAULTS_VERSION_KEY = 'homeworkReminderDefaultsVersion';
const HOMEWORK_REMINDER_DEFAULTS_VERSION = 1;
const DEFAULT_HOMEWORK_REMINDER_MINUTES = Object.freeze([15, 30, 60, 120, 240, 480, 960, 1440, 2880]);

async function migrateHomeworkReminderDefaults() {
  const stored = await chrome.storage.local.get([HOMEWORK_REMINDER_DEFAULTS_VERSION_KEY]).catch(() => ({}));
  if (Number(stored?.[HOMEWORK_REMINDER_DEFAULTS_VERSION_KEY] || 0) >= HOMEWORK_REMINDER_DEFAULTS_VERSION) return;
  await chrome.storage.local.set({
    homeworkReminderMinutes: [...DEFAULT_HOMEWORK_REMINDER_MINUTES],
    [HOMEWORK_REMINDER_DEFAULTS_VERSION_KEY]: HOMEWORK_REMINDER_DEFAULTS_VERSION
  });
}

let homeworkReminderDefaultsMigrationPromise = null;
function ensureHomeworkReminderDefaultsMigrated() {
  if (!homeworkReminderDefaultsMigrationPromise) {
    homeworkReminderDefaultsMigrationPromise = migrateHomeworkReminderDefaults()
      .finally(() => { homeworkReminderDefaultsMigrationPromise = null; });
  }
  return homeworkReminderDefaultsMigrationPromise;
}
void ensureHomeworkReminderDefaultsMigrated();

async function focusExistingAppTabOrOpen() {
  const tabs = (await chrome.tabs.query({}).catch(() => []))
    .filter((tab) => String(tab?.url || '').startsWith(APP_URL));
  if (tabs.length) {
    const tab = tabs[0];
    let popupPage = false;
    try {
      popupPage = new URL(String(tab.url || '')).searchParams.get('popup') === '1';
    } catch {
      popupPage = false;
    }
    await chrome.tabs.update(tab.id, popupPage
      ? { active: true, url: APP_URL }
      : { active: true }).catch(() => null);
    if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => null);
    return tab.id;
  }
  const tab = await globalThis.BjtuTabs.create({ url: APP_URL, active: true });
  return tab?.id || null;
}

function normalizeHomeworkReminderMinutes(value) {
  const source = Array.isArray(value) ? value : DEFAULT_HOMEWORK_REMINDER_MINUTES;
  return [...new Set(source.map(Number)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 1 && minutes <= 525600)
    .map((minutes) => Math.round(minutes)))]
    .sort((a, b) => a - b);
}

function formatReminderDuration(minutes) {
  const value = Number(minutes || 0);
  if (value % 1440 === 0) return `${value / 1440} 天`;
  if (value % 60 === 0) return `${value / 60} 小时`;
  return `${value} 分钟`;
}

function formatReminderDeadline(timestamp) {
  const date = new Date(Number(timestamp || 0));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function checkHomeworkDeadlineReminders() {
  const reminders = globalThis.BjtuHomeworkReminders;
  if(globalThis.BjtuLepaoReminders)await globalThis.BjtuLepaoReminders.refresh();
  return reminders.update(async (state) => {
    const data = await chrome.storage.local.get(['homeworkReminderEnabled', 'homeworkReminderMinutes', 'homeworkBackgroundRefreshEnabled', 'homeworkBackgroundRefreshPlatforms', 'homeworkReminderAccount', 'homeworkReminderOnlySelectedAccount', 'loginAccountHistory']);
    const nodes = normalizeHomeworkReminderMinutes(data.homeworkReminderMinutes);
    if (data.homeworkReminderEnabled === false || !nodes.length) {
      const active = await chrome.notifications.getAll();
      await Promise.all(Object.keys(active).filter((id) => id.startsWith(HOMEWORK_REMINDER_NOTIFICATION_PREFIX))
        .map((id) => chrome.notifications.clear(id)));
      state.notified = {};
      state.observed = {};
      if (data.homeworkBackgroundRefreshEnabled !== true && !(data.homeworkBackgroundRefreshPlatforms || []).length) state.snapshot = {};
      return;
    }
    const now = Date.now();
    const oldest = now - 60 * 24 * 60 * 60 * 1000;
    const selectedAccount = reminders.selectedVeAccount(data);
    const onlySelectedAccount = data.homeworkReminderOnlySelectedAccount !== false;
    if (onlySelectedAccount) {
      const active = await chrome.notifications.getAll();
      await Promise.all(Object.keys(active).filter((id) => {
        const target = reminders.notificationTarget(id);
        return target?.platform === 've' && target.account !== selectedAccount;
      }).map((id) => chrome.notifications.clear(id)));
    }
    for (const { platform, account, entry } of reminders.snapshots(state.snapshot)) {
      if (platform === 've' && onlySelectedAccount && account !== selectedAccount) continue;
      // A successful login selects the account before its courses and homework
      // finish refreshing. Never notify from that account's pre-login snapshot.
      if(!reminders.isSnapshotCurrent(platform,account,entry,data.loginAccountHistory))continue;
      const items = (Array.isArray(entry.items) ? entry.items : []).filter((item) => Number(item.deadline) > now);
      entry.items = items;
      const notified = reminders.scope(state.notified, platform, account, true);
      const observed = reminders.scope(state.observed, platform, account, true);
      const validTasks = new Set(items.map((item) => String(item.key)));
      const validNotifications = new Set(items.flatMap((item) => nodes.map((minutes) => `${item.key}|${minutes}`)));
      for (const item of items) {
        const deadline = Number(item.deadline);
        const remainingMinutes = (deadline - now) / 60000;
        const taskKey = String(item.key);
        const observedEntry = observed[taskKey] || {};
        const previousRemaining = Number(observedEntry.deadline) === deadline ? Number(observedEntry.remainingMinutes) : NaN;
        const snapshotUpdatedAt = Number(entry.updatedAt || 0);
        for (const minutes of nodes) {
          const key = `${taskKey}|${minutes}`;
          if (notified[key] && Number(notified[key].deadline) !== deadline) delete notified[key];
        }
        const eligible = nodes.filter((minutes) => remainingMinutes <= minutes);
        observed[taskKey] = { remainingMinutes, deadline, lastSeenAt: now, snapshotUpdatedAt };
        const selectedNode = eligible.find((minutes) => !notified[`${taskKey}|${minutes}`]);
        if (selectedNode === undefined) continue;
        const thresholdAt = deadline - selectedNode * 60000;
        const crossedNormally = Number.isFinite(previousRemaining) && previousRemaining > selectedNode
          && Number(observedEntry.snapshotUpdatedAt || 0) === snapshotUpdatedAt
          && Number(observedEntry.lastSeenAt || 0) <= thresholdAt && now - thresholdAt <= 90000;
        for (const minutes of eligible) notified[`${taskKey}|${minutes}`] = { notifiedAt: now, deadline };
        const platformLabel = platform === 've' ? `智慧课程平台(${account})` : reminders.labels[platform];
        await createBjtuSystemNotification(reminders.notificationId('deadline', platform, account, `${taskKey}|${selectedNode}`), {
          type: 'basic',
          iconUrl: 'icons/128.png',
          title: `${String(item.courseName || '未知课程')}作业将在 ${formatReminderDuration(selectedNode)}${crossedNormally ? '后' : '内'}截止`,
          message: `${platformLabel} · ${String(item.title || '未交作业')} · ${formatReminderDeadline(deadline)}\n${String(item.detail || '')}`,
          priority: 2
        }, 'homework-deadline');
      }
      for (const [key, value] of Object.entries(notified)) {
        if (!validNotifications.has(key) || Number(value.notifiedAt || 0) < oldest) delete notified[key];
      }
      for (const [key, value] of Object.entries(observed)) {
        if (!validTasks.has(key) || Number(value.lastSeenAt || 0) < oldest) delete observed[key];
      }
    }
  });
}

async function deleteAccountHomework(loginName) {
  const reminders = globalThis.BjtuHomeworkReminders;
  await reminders.update(async (state) => {
    await globalThis.BjtuAccountStore.deleteMany([loginName]);
    for (const root of Object.values(state)) if (root.ve) delete root.ve[loginName];
    const stored = await chrome.storage.local.get(['popupFullscreenCourseCache', 'homeworkBackgroundKnownAssignments', 'username', 'homeworkReminderAccount']);
    const changes = {};
    const known = stored.homeworkBackgroundKnownAssignments;
    if (known?.[`ve|${loginName}`]) {
      delete known[`ve|${loginName}`];
      changes.homeworkBackgroundKnownAssignments = known;
    }
    const cache = stored.popupFullscreenCourseCache;
    if (cache?.currentAccountLoginName === loginName) {
      for (const key of ['courseHomeworkData', 'homeworkScoreCacheByKey', 'homeworkNoteAttachmentCacheByKey', 'courseCardStateById', 'videoReplayCacheByCourseId', 'coursewareCacheByCourseId', 'veTeacherMetaByCourseId', 'veCourseTeachersMetaByCourseId']) cache[key] = {};
      cache.currentVeCourseList = [];
      if (Array.isArray(cache.searchIndex)) {
        cache.searchIndex = cache.searchIndex.filter(item => !['ve', reminders.labels.ve].includes(item.platform));
      }
      cache.currentAccountLoginName = '';
      cache.isTeacherAccount = false;
      cache.courseListHtml = '';
      cache.platformEnabled = { ...cache.platformEnabled, ve: false };
      cache.platformLoadedOnce = { ...cache.platformLoadedOnce, ve: false };
      cache.platformLoginState = { ...cache.platformLoginState, ve: 'offline' };
      changes.popupFullscreenCourseCache = cache;
    }
    if (stored.username === loginName) changes.username = '';
    if (stored.homeworkReminderAccount === loginName) changes.homeworkReminderAccount = '';
    if (Object.keys(changes).length) await chrome.storage.local.set(changes);
    const active = await chrome.notifications.getAll();
    await Promise.all(Object.keys(active).filter((id) => {
      const target = reminders.notificationTarget(id);
      return target?.platform === 've' && target.account === loginName;
    }).map((id) => chrome.notifications.clear(id)));
  });
  await chrome.runtime.sendMessage({ type: 'PORTAL_ACCOUNT_DELETED', payload: { loginName } }).catch(() => {});
}

function ensureHomeworkReminderAlarm() {
  chrome.alarms.create(HOMEWORK_REMINDER_ALARM, { delayInMinutes: 1, periodInMinutes: 1 });
}

let homeworkReminderCheckPromise = null;
function scheduleHomeworkReminderCheck() {
  if (homeworkReminderCheckPromise) return homeworkReminderCheckPromise;
  homeworkReminderCheckPromise = ensureHomeworkReminderDefaultsMigrated()
    .then(() => checkHomeworkDeadlineReminders())
    .catch((error) => console.warn('[bjtu] homework reminder check failed:', error))
    .finally(() => { homeworkReminderCheckPromise = null; });
  return homeworkReminderCheckPromise;
}

globalThis.BjtuHomeworkReminderTask = Object.freeze({
  run: scheduleHomeworkReminderCheck
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === HOMEWORK_REMINDER_ALARM) scheduleHomeworkReminderCheck();
  if (alarm?.name === EXTENSION_RELOAD_RESTORE_ALARM) void restoreAppAfterAutomaticExtensionReload();
});

chrome.runtime.onInstalled.addListener(() => {
  ensureHomeworkReminderAlarm();
  scheduleHomeworkReminderCheck();
});

chrome.runtime.onStartup.addListener(() => {
  ensureHomeworkReminderAlarm();
  scheduleHomeworkReminderCheck();
});

ensureHomeworkReminderAlarm();
chrome.notifications.onButtonClicked.addListener((notifId, buttonIndex) => {
  if (notifId !== VERSION_UPDATE_NOTIFICATION_ID) return;
  if (buttonIndex === 0) {
    globalThis.BjtuTabs.create({ url: 'about:extensions' }).catch(() => {});
    chrome.notifications.clear(notifId, () => void chrome.runtime.lastError);
  }
});

let veLoginStatusRequest = null;
function fetchVeLoginStatusOnce() {
  if (!veLoginStatusRequest) {
    veLoginStatusRequest = globalThis.BjtuVeLoginService.fetchCurrentUserInfo()
      .finally(() => { veLoginStatusRequest = null; });
  }
  return veLoginStatusRequest;
}

function normalizePortalLoginAccountHistory(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  return list
    .map((it) => {
      const storedLoginName = String(it?.loginName || it?.userId || '').trim();
      const loginName = storedLoginName;
      if (!loginName) return null;
      const lastLoginAt = Number(it?.lastLoginAt || 0);
      return {
        userId: loginName,
        loginName,
        lastLoginAt: Number.isFinite(lastLoginAt) ? lastLoginAt : 0
      };
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.lastLoginAt || 0) - Number(a.lastLoginAt || 0))
    .filter((item, index, rows) => rows.findIndex((candidate) => (
      candidate.loginName.toLowerCase() === item.loginName.toLowerCase()
    )) === index);
}

function serializePortalLoginAccountHistory(rawList) {
  return normalizePortalLoginAccountHistory(rawList)
    .map((record) => ({
      loginName: String(record?.loginName || record?.userId || '').trim(),
      lastLoginAt: Number(record?.lastLoginAt || 0) || 0
    }))
    .filter((record) => record.loginName);
}

async function getPortalLoginAccountHistory() {
  try {
    const raw = await chrome.storage.local.get(LOGIN_ACCOUNT_HISTORY_KEY);
    return normalizePortalLoginAccountHistory(raw?.[LOGIN_ACCOUNT_HISTORY_KEY]);
  } catch {
    return [];
  }
}

async function getEnrichedPortalLoginAccountHistory() {
  const history = await getPortalLoginAccountHistory();
  return Promise.all(history.map(async (record) => {
    const account = await globalThis.BjtuAccountStore.get(record.loginName).catch(() => null);
    return {
      ...record,
      userName: String(account?.userName || '').trim(),
      roleName: String(account?.roleName || '').trim(),
      quickUsername: String(account?.quickUsername || '').trim()
    };
  }));
}

async function savePortalLoginAccountRecord(userId, patch = {}) {
  const loginName = String(patch?.loginName || userId || '').trim();
  if (!loginName) return null;
  const list = await getPortalLoginAccountHistory();
  const idx = list.findIndex((it) => String(it?.loginName || it?.userId || '').trim() === loginName);
  const record = {
    userId: loginName,
    loginName,
    lastLoginAt: Date.now()
  };
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(record);
  await chrome.storage.local.set({ [LOGIN_ACCOUNT_HISTORY_KEY]: serializePortalLoginAccountHistory(list) });
  return record;
}

let openingAppWindow;
function openAppWindow() {
  return openingAppWindow ??= (async () => {
    const { preferExistingFullscreenPage } = await chrome.storage.local.get('preferExistingFullscreenPage');
    if (preferExistingFullscreenPage !== false) {
      const tabs = await chrome.tabs.query({ windowType:'popup' });
      const existing = tabs.find(tab => tab.url?.split(/[?#]/)[0] === APP_URL);
      if (existing) {
        await chrome.tabs.update(existing.id, {active:true});
        return chrome.windows.update(existing.windowId, {focused:true});
      }
    }
    return chrome.windows.create({url:APP_URL, type:'popup', focused:true, width:1280, height:800});
  })().finally(() => { openingAppWindow = null; });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === 'OPEN_INSTALLED_COURSE_APP' && sender.frameId === 0 &&
      ['https://s1y4x1.github.io/bjtuca/', 'https://s1y4x1.github.io/bjtuca/?launch=1'].includes(sender.url) &&
      Number.isInteger(sender.tab?.id)) {
    chrome.tabs.update(sender.tab.id, {url:APP_URL}).then(() => reply({ok:true}), () => reply({ok:false}));
    return true;
  }
  if (message?.type !== 'OPEN_APP_WINDOW' || sender.url !== chrome.runtime.getURL('app/launch.html')) return;
  openAppWindow().then(() => reply({ok:true}), () => reply({ok:false}));
  return true;
});

let currentOpenMode = '';
async function refreshActionPopupFromStorage() {
  try {
    const r = await chrome.storage.local.get('openMode');
    const storedMode = String(r.openMode || 'page');
    const mode = ['popup', 'page', 'sidepanel', 'window'].includes(storedMode) ? storedMode : 'page';
    currentOpenMode = mode;
    if (mode !== 'popup') {
      try { await chrome.action.setPopup({ popup: '' }); } catch (e) {}
    } else {
      try { await chrome.action.setPopup({ popup: 'popup/popup.html' }); } catch (e) {}
    }
  } catch (e) {
    // ignore
  }
}

BjtuUpdateState.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.veSupplementCourseMenuEnabled || changes.veInjectCourseHomeworkEnabled) {
    void syncOptionalContentScripts();
  }
  if (changes.openMode) {
    refreshActionPopupFromStorage().catch(() => {});
  }
  if (changes.homeworkReminderSnapshot || changes.homeworkReminderEnabled || changes.homeworkReminderMinutes
      || changes.lepaoHomeworkReminderEnabled || changes.lepaoSession || changes.lepaoTask
      || changes.homeworkReminderAccount || changes.homeworkReminderOnlySelectedAccount || changes.loginAccountHistory) {
    scheduleHomeworkReminderCheck();
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  refreshActionPopupFromStorage().catch(() => {});
  if (details.reason === 'install') {
    focusExistingAppTabOrOpen().catch((error) => {
      console.warn('[bjtu] first-install app opening failed:', error);
    });
  }
});

chrome.runtime.onStartup.addListener(() => {
  refreshActionPopupFromStorage().catch(() => {});
});

refreshActionPopupFromStorage().catch(() => {});

async function activateMjModuleAndOpenOptions() {
  if (!await extensionFileExists('modules/MJ/module.json')) {
    return { ok: false, code: 'MODULE_NOT_INSTALLED', message: 'MJ 模块未安装' };
  }
  await chrome.storage.local.set({
    mjModuleActivated: true,
    mjAutoInstallPending: true
  });
  const mjOptionsUrl = chrome.runtime.getURL('modules/MJ/options.html');
  const allTabs = await chrome.tabs.query({}).catch(() => []);
  const existing = allTabs.find((tab) => String(tab?.url || tab?.pendingUrl || '').startsWith(mjOptionsUrl));
  if (existing) {
    await chrome.tabs.reload(existing.id).catch(() => null);
    await chrome.tabs.update(existing.id, { active: true }).catch(() => null);
    if (Number.isInteger(existing.windowId)) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => null);
    }
  } else {
    await chrome.windows.create({
      url: mjOptionsUrl,
      type: 'popup',
      focused: true,
      width: 720,
      height: 600
    });
  }
  const mainOptionsUrl = chrome.runtime.getURL('options/options.html');
  const mainOptionsTabs = allTabs.filter((tab) => String(tab?.url || tab?.pendingUrl || '').startsWith(mainOptionsUrl));
  await Promise.all(mainOptionsTabs.map((tab) => chrome.tabs.reload(tab.id).catch(() => null)));
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'ACTIVATE_MJ_MODULE') {
    activateMjModuleAndOpenOptions()
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'PORTAL_LOGIN_CONTEXT') {
    (async () => {
      const stored = await chrome.storage.local.get(['username']);
      const mergedHistory = await getEnrichedPortalLoginAccountHistory();
      sendResponse({
        ok: true,
        username: String(stored?.username || '').trim(),
        history: mergedHistory
      });
    })().catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'PORTAL_SEARCH_ACCOUNTS') {
    const showAll = message?.payload?.showAll === true;
    Promise.all([
      globalThis.BjtuAccountStore.search({
        loginName: message?.payload?.loginName,
        userName: message?.payload?.userName,
        limit: showAll ? 200000 : 100
      }),
      getEnrichedPortalLoginAccountHistory()
    ])
      .then(([searchResult, history]) => {
        const accounts = Array.isArray(searchResult?.accounts) ? searchResult.accounts : [];
        const historyById = new Map(history.map((record) => [
          String(record?.loginName || record?.userId || '').trim(),
          record
        ]));
        sendResponse({
          ok: true,
          hasMore: !!searchResult?.hasMore,
          accounts: accounts.map((account) => ({
            loginName: String(account?.loginName || '').trim(),
            userName: String(account?.userName || '').trim(),
            roleName: String(account?.roleName || '').trim(),
            quickUsername: String(
              account?.quickUsername
              || historyById.get(String(account?.loginName || '').trim())?.quickUsername
              || ''
            ).trim()
          }))
        });
      })
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error), accounts: [] }));
    return true;
  }

  if (message?.type === 'PORTAL_DELETE_ACCOUNT') {
    (async () => {
      const loginName = String(message.payload?.loginName || '').trim();
      if (!loginName) throw new Error('缺少账号');
      await deleteAccountHomework(loginName);
      const history = (await getPortalLoginAccountHistory()).filter((record) => record.loginName !== loginName);
      await chrome.storage.local.set({ [LOGIN_ACCOUNT_HISTORY_KEY]: serializePortalLoginAccountHistory(history) });
      return { ok: true, history: await getEnrichedPortalLoginAccountHistory() };
    })().then(sendResponse, (error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'VE_LOGIN_GET_CAPTCHA') {
    globalThis.BjtuVeLoginService.getCaptchaDataUrl()
      .then((imageUrl) => sendResponse({ ok: true, imageUrl }))
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }
  if (message?.type === 'CAPTCHA_RECOGNIZER_STATUS') {
    sendResponse({
      ok: true,
      ready: typeof globalThis.BjtuCaptchaRecognizer?.recognize === 'function'
    });
    return false;
  }
  if (message?.type === 'VE_LOGIN_RECOGNIZE_CAPTCHA') {
    globalThis.BjtuVeLoginService.recognizeCaptchaDataUrl(message?.payload?.imageUrl)
      .then((passcode) => sendResponse({ ok: true, passcode }))
      .catch((error) => sendResponse({
        ok: false,
        code: String(error?.code || ''),
        message: String(error?.message || error)
      }));
    return true;
  }
  if (message?.type === 'VE_GET_COURSES') {
    const core = globalThis.BjtuVeHomeworkCore;
    core.fetchCourses(message.payload?.xqCode, { boy: message.payload?.boy })
      .then((courses) => sendResponse({ ok: true, courses, sessionId: core.getSessionId() }))
      .catch((error) => sendResponse({
        ok: false,
        message: String(error?.message || error),
        loginRequired: error?.loginRequired === true,
        httpStatus: Number(error?.httpStatus || 0),
        code: String(error?.code || '')
      }));
    return true;
  }
  if (message?.type === 'VE_LOGIN_REQUEST') {
    globalThis.BjtuVeLoginService.login(message?.payload)
      .then(async (result) => {
        await showPortalCredentialEventsToast(sender, result);
        sendResponse(result);
      })
      .catch((error) => sendResponse({ ok: false, reason: 'network', message: String(error?.message || '登录失败') }));
    return true;
  }

  if (message?.type === 'VE_LOGIN_CHECK_STATUS') {
    (async () => {
      const loginName = String(message?.payload?.loginName || '').trim();
      const currentUser = await fetchVeLoginStatusOnce();
      sendResponse({
        ok: true,
        loggedIn: !!currentUser,
        alreadyLoggedIn: !!loginName && String(currentUser?.loginName || '').trim() === loginName,
        userInfo: currentUser || null
      });
    })().catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'VE_ONLINE_USERS') {
    (async () => {
      const role = message?.payload?.role === 'student' || message?.payload?.role === 'teacher'
        ? message.payload.role
        : '';
      const data = await globalThis.BjtuVeHomeworkCore.fetchOnlineUsers({ role, timeoutMs: 12000 });
      sendResponse({ ok: true, ...data });
    })().catch((error) => sendResponse({
      ok: false,
      loginRequired: error?.loginRequired === true,
      message: String(error?.message || error || '在线用户获取失败')
    }));
    return true;
  }

  if (message?.type === 'VE_LOGIN_ONLINE_STATE') {
    (async () => {
      const account = String(message?.payload?.account || '').trim();
      if (!account) {
        sendResponse({ ok: true, online: false, source: 'empty' });
        return;
      }
      const core = globalThis.BjtuVeHomeworkCore;
      let data = null;
      let source = 'online-users';
      try {
        data = await core.fetchOnlineUsers({ timeoutMs: 7000 });
      } catch {
        source = 'current-user';
      }
      let online = data ? core.isOnlineUserAccount(data, account) : false;
      if (!online) {
        const current = await fetchVeLoginStatusOnce().catch(() => null);
        online = String(current?.loginName || '').trim().toLowerCase() === account.toLowerCase();
      }
      sendResponse({
        ok: true,
        online,
        source,
        teacherCount: data?.teacherCount ?? null,
        studentCount: data?.studentCount ?? null
      });
    })().catch((error) => sendResponse({ ok: false, online: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'VE_LOGIN_WITH_PASSWORD') {
    globalThis.BjtuVeLoginService.loginWithPassword(
      message?.payload?.loginName,
      message?.payload?.password,
      {
        passcode: message?.payload?.passcode,
        passwordPlain: message?.payload?.passwordPlain,
        recordHistory: message?.payload?.recordHistory !== false
      }
    )
      .then(async (result) => {
        await showPortalCredentialEventsToast(sender, result);
        sendResponse(result);
      })
      .catch((error) => sendResponse({ ok: false, reason: 'network', message: String(error?.message || '登录失败') }));
    return true;
  }

  if (message?.type === 'VE_LOGIN_WITH_QUICK_USERNAME') {
    globalThis.BjtuVeLoginService.loginWithQuickUsername(message?.payload?.quickUsername, {
      loginName: message?.payload?.loginName,
      recordHistory: message?.payload?.recordHistory !== false
    })
      .then(async (result) => {
        await showPortalCredentialEventsToast(sender, result);
        sendResponse(result);
      })
      .catch((error) => sendResponse({ ok: false, reason: 'network', message: String(error?.message || '登录失败') }));
    return true;
  }

  if (message?.type === 'OPEN_APP') {
    (async () => {
      try {
        const targetParams = new URLSearchParams();
        if (message?.payload?.accountInit) targetParams.set('accountInit', '1');
        if (message?.payload?.autoUpdate) targetParams.set('autoUpdate', message.payload.autoUpdate === 2 ? '2' : '1');
        const targetUrl = targetParams.size
          ? chrome.runtime.getURL(`app/app.html?${targetParams.toString()}`)
          : APP_URL;
        const stored = await chrome.storage.local.get(['preferExistingFullscreenPage']).catch(() => ({}));
        const preferExisting = message?.payload?.preferExistingForReturn === true
          || stored.preferExistingFullscreenPage !== false;
        const tabs = preferExisting
          ? (await chrome.tabs.query({})).filter((tab) => String(tab?.url || '').startsWith(APP_URL))
          : [];
        if (tabs.length) {
          const t = tabs[0];
          const shouldNavigate = targetParams.size > 0 && String(t.url || '') !== targetUrl;
          try {
            await chrome.tabs.update(t.id, shouldNavigate ? { active: true, url: targetUrl } : { active: true });
          } catch (e) {}
          try { await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
          sendResponse({ ok: true, reused: true, tabId: t.id });
          return;
        }
        const newTab = await globalThis.BjtuTabs.create({ url: targetUrl });
        sendResponse({ ok: true, reused: false, tabId: newTab?.id || null });
      } catch (e) {
        sendResponse({ ok: false, error: String(e?.message || e) });
      }
    })();
    return true;
  }

  if (message?.type === 'MODULE_SELECTION_APPLIED' && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    moduleChangesRequireReload(message.added,message.removed)
      .then(reload => sendResponse({reload}), () => sendResponse({reload:true}));
    return true;
  }
  if (message?.type === 'REFRESH_OPEN_APP_PAGES') {
    refreshOpenAppTabs({moduleChange:message.moduleChange === true, uninstallTab:message.openUninstall ? sender.tab?.id : null})
      .then((count) => sendResponse({ ok: true, count }))
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'SYNC_OPTIONAL_CONTENT_SCRIPTS') {
    syncOptionalContentScripts()
      .then((result) => sendResponse(result?.ok === false ? result : { ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'PREPARE_APP_RESTORE_AFTER_RELOAD') {
    prepareAppRestoreAfterExtensionReload(message?.payload, sender?.tab?.id)
      .then((count) => sendResponse({ ok: true, count }))
      .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
    return true;
  }

  if (message?.type === 'RELOAD_EXTENSION_AND_OPEN_APP') {
    void reloadExtensionAndOpenApp(message?.payload, sender?.tab?.id)
      .catch((error) => console.warn('[bjtu] captcha reload handoff failed:', error));
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'START_BIND_PORTAL_USERNAME') {
    const requestedLoginName = String(message?.payload?.loginName || '').trim();
    bindPortalUsernameInBackground(requestedLoginName).then(sendResponse);
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  portalUsernameBindByTab.delete(tabId);
  portalDetectedQuickUsernameByTab.delete(tabId);
  portalQuickUsernameToastByTab.delete(tabId);
  portalDetectedPasswordLoginByTab.delete(tabId);
  portalPasswordRecordingTabs.delete(tabId);
  portalQuickUsernameFinalizing.delete(tabId);
});

function isPortalLoginResponseSuccess(source, activeSuccessScript = false) {
  const html = String(source || '');
  const executableHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  return html.includes('史家跳转首页')
    && (activeSuccessScript === true
      || /location\.href\s*=\s*['"]http:\/\/123\.121\.147\.7:88\/ve\/back\/core\/main\/index\.shtml\?method=index&type=qxkt['"]/i.test(executableHtml));
}

function isPortalLoginResponseFailure(source, statusCode = 0) {
  if (Number(statusCode || 0) >= 500) return true;
  return /账号或密码错误|错误次数过多|请输入正确的验证码|默认密码|系统发生了未处理的异常|alert\s*\(/i
    .test(String(source || ''));
}

function getPortalRequestBodyValue(requestBody, name) {
  const key = String(name || '');
  const formValue = requestBody?.formData?.[key];
  if (Array.isArray(formValue)) return String(formValue[0] || '').trim();
  if (formValue !== undefined && formValue !== null) return String(formValue).trim();
  return '';
}

function decodePortalRequestBody(raw) {
  try {
    const chunks = (Array.isArray(raw) ? raw : []).map((part) => {
      const bytes = part?.bytes;
      if (!bytes) return new Uint8Array();
      return bytes instanceof ArrayBuffer
        ? new Uint8Array(bytes)
        : ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
    });
    const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    if (!size) return '';
    const array = new Uint8Array(size);
    let offset = 0;
    chunks.forEach((chunk) => {
      array.set(chunk, offset);
      offset += chunk.byteLength;
    });
    const utf8 = new TextDecoder('utf-8').decode(array);
    if (!utf8.includes('\uFFFD')) return utf8;
    return new TextDecoder('gbk').decode(array);
  } catch {
    return '';
  }
}

function decodePortalLoginName(value) {
  const raw = String(value || '').trim();
  if (!/^[0-9a-f]+$/i.test(raw) || raw.length % 16 !== 0) return raw;
  try {
    const decoded = typeof globalThis.strDec === 'function'
      ? String(globalThis.strDec(raw) || '').trim()
      : '';
    return decoded && decoded.length <= 128 && /^[\p{L}\p{N}_.@-]+$/u.test(decoded) ? decoded : raw;
  } catch {
    return raw;
  }
}

function extractPortalPostLogin(details) {
  if (String(details?.method || '').toUpperCase() !== 'POST') return null;
  let url;
  try {
    url = new URL(String(details?.url || ''));
  } catch {
    return null;
  }
  if (!/123\.121\.147\.7:88$/i.test(url.host) || !/^\/ve\/s\.shtml$/i.test(url.pathname)) return null;

  let body = details?.requestBody;
  let loginName = getPortalRequestBodyValue(body, 'username');
  let encryptedPassword = getPortalRequestBodyValue(body, 'password');
  if (!loginName || !encryptedPassword) {
    const rawText = decodePortalRequestBody(body?.raw);
    if (rawText) {
      try {
        const params = new URLSearchParams(rawText);
        loginName = loginName || String(params.get('username') || '').trim();
        encryptedPassword = encryptedPassword || String(params.get('password') || '').trim();
      } catch {
        // Ignore non-form request bodies.
      }
    }
  }
  if (!loginName || !encryptedPassword) return null;
  return { loginName: decodePortalLoginName(loginName), encryptedPassword, method: 'POST', ts: Date.now() };
}

function extractPortalQuickUsername(url) {
  try {
    const u = new URL(String(url || ''));
    if (!/123\.121\.147\.7:88$/i.test(u.host)) return '';
    if (!/\/ve\/s\.shtml$/i.test(u.pathname)) return '';
    if (u.searchParams.get('loginType') !== '2') return '';
    if (u.searchParams.get('login') !== 'main_2') return '';
    return String(u.searchParams.get('username') || '').trim();
  } catch {
    return '';
  }
}

function extractPortalPasswordLogin(url) {
  try {
    const u = new URL(String(url || ''));
    if (!/123\.121\.147\.7:88$/i.test(u.host)) return null;
    if (!/\/ve\/s\.shtml$/i.test(u.pathname)) return null;
    if (u.searchParams.get('login') !== 'main_2' || u.searchParams.get('loginType') === '2') return null;
    const loginName = decodePortalLoginName(u.searchParams.get('username'));
    const encryptedPassword = String(u.searchParams.get('password') || '').trim();
    if (!loginName || !encryptedPassword) return null;
    return { loginName, encryptedPassword, ts: Date.now() };
  } catch {
    return null;
  }
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    const tabId = Number(details?.tabId);
    if (!(tabId >= 0)) return;
    const method = String(details?.method || '').toUpperCase();
    const postLogin = extractPortalPostLogin(details);
    if (postLogin) {
      portalDetectedPasswordLoginByTab.set(tabId, { ...postLogin, requestId: String(details?.requestId || '') });
      console.info('[bjtu] captured VE POST login request', { tabId, type: details?.type });
      return;
    }
    const passwordLogin = method === 'GET' ? extractPortalPasswordLogin(details?.url) : null;
    if (passwordLogin) {
      portalDetectedPasswordLoginByTab.set(tabId, { ...passwordLogin, requestId: String(details?.requestId || '') });
      console.info('[bjtu] captured VE GET password login request', { tabId, type: details?.type });
    }
    const quickUsername = method === 'GET' ? extractPortalQuickUsername(details?.url) : '';
    if (!quickUsername) return;
    portalDetectedQuickUsernameByTab.set(tabId, {
      quickUsername,
      requestId: String(details?.requestId || ''),
      ts: Date.now()
    });
    console.info('[bjtu] captured VE GET quick login request', { tabId, type: details?.type });
    const bindState = portalUsernameBindByTab.get(tabId);
    if (!bindState) return;
    portalUsernameBindByTab.set(tabId, { ...bindState, quickUsername, ts: Date.now() });
    notifyPortalUsernameBindStatus({ status: 'detected', tabId, quickUsername, ts: Date.now() });
  },
{
    urls: ['http://123.121.147.7:88/ve/s.shtml*']
  },
  ['requestBody']
);

// webRequest cannot expose the response body. Give the GBK-aware page detector time
// to report this exact request; if it cannot, replay the same quick-login GET in the
// background and validate that replay's own response before binding the username.
chrome.webRequest.onCompleted.addListener(
  (details) => {
    try {
      const tabId = Number(details?.tabId);
      if (!(tabId >= 0)) return;
      if (String(details?.method || 'GET').toUpperCase() !== 'GET') return;
      const quickUsername = extractPortalQuickUsername(details?.url);
      if (!quickUsername) return;
      const quickState = portalDetectedQuickUsernameByTab.get(tabId) || null;
      if (!quickState) return;
      if (String(quickState.quickUsername || '').trim() !== quickUsername) return;
      if (Date.now() - Number(quickState.ts || 0) > 30000) return;
      const requestId = String(quickState.requestId || '');
      if (Number(details?.statusCode || quickState.statusCode || 0) >= 500) {
        portalDetectedQuickUsernameByTab.delete(tabId);
        reportPortalQuickUsernameVerificationFailure(tabId, quickUsername);
        return;
      }
      setTimeout(() => {
        void verifyMissedPortalQuickLoginResponse(tabId, requestId, quickUsername);
      }, 1800);
    } catch {
      // ignore
    }
  },
  { urls: ['http://123.121.147.7:88/ve/s.shtml*'] },
  []
);

function reportPortalQuickUsernameVerificationFailure(tabId, quickUsername) {
  console.warn('[bjtu] discarded unverified VE quickUsername', { tabId });
  if (portalUsernameBindByTab.has(tabId)) {
    notifyPortalUsernameBindStatus({
      status: 'error',
      tabId,
      quickUsername: String(quickUsername || '').trim(),
      error: '绑定失败：极速登录响应未确认成功，请重新尝试',
      ts: Date.now()
    });
  }
}

async function verifyMissedPortalQuickLoginResponse(tabId, requestId, quickUsername) {
  const state = portalDetectedQuickUsernameByTab.get(tabId);
  if (!state
      || String(state.requestId || '') !== String(requestId || '')
      || String(state.quickUsername || '').trim() !== String(quickUsername || '').trim()
      || state.responseConfirmed === true
      || Date.now() - Number(state.ts || 0) > 30000) return;
  const result = await globalThis.BjtuVeLoginService.loginWithQuickUsername(quickUsername, {
    recordHistory: false
  }).catch(() => null);
  const latest = portalDetectedQuickUsernameByTab.get(tabId);
  if (!latest
      || String(latest.requestId || '') !== String(requestId || '')
      || latest.responseConfirmed === true) return;
  if (!result?.ok) {
    portalDetectedQuickUsernameByTab.delete(tabId);
    reportPortalQuickUsernameVerificationFailure(tabId, quickUsername);
    return;
  }
  const recorded = await finalizePortalQuickUsernameBind(tabId, quickUsername, result?.userInfo);
  portalDetectedQuickUsernameByTab.delete(tabId);
  if (!recorded) reportPortalQuickUsernameVerificationFailure(tabId, quickUsername);
}

async function getPortalCurrentUserInfoFromTab(tabId, expectedLoginName = '') {
  const canUseTab = Number(tabId) >= 0;
  const expected = String(expectedLoginName || '').trim();
  const matchesExpected = (userInfo) => {
    const loginName = String(userInfo?.loginName || '').trim();
    return !!loginName && (!expected || loginName === expected);
  };

  for (let attempt = 0; attempt < 30; attempt += 1) {
    const directUser = await globalThis.BjtuVeLoginService.fetchCurrentUserInfo().catch(() => null);
    if (matchesExpected(directUser)) {
      console.info('[bjtu] resolved VE current user', { tabId, source: 'background', attempt: attempt + 1 });
      return directUser;
    }

    const results = canUseTab ? await chrome.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: async () => {
        try {
          const res = await fetch('/ve/back/coursePlatform/coursePlatform.shtml?method=getUserInfo', {
            credentials: 'include',
            cache: 'no-store',
            headers: { Accept: 'application/json, text/javascript, */*; q=0.01' }
          });
          if (!res.ok) return null;
          const buffer = await res.arrayBuffer();
          const utf8 = new TextDecoder('utf-8').decode(buffer);
          const source = String(utf8.includes('\uFFFD') ? new TextDecoder('gbk').decode(buffer) : utf8).trim();
          const data = JSON.parse(source.startsWith('{}') && source.length > 2 ? source.slice(2) : source);
          return String(data?.STATUS) === '0' && data?.result?.loginName ? data.result : null;
        } catch {
          return null;
        }
      }
    }).catch(() => []) : [];
    const tabUser = Array.isArray(results) && results[0] ? results[0].result || null : null;
    if (matchesExpected(tabUser)) {
      console.info('[bjtu] resolved VE current user', { tabId, source: 'tab', attempt: attempt + 1 });
      return tabUser;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.warn('[bjtu] unable to resolve VE current user after successful login response', {
    tabId,
    expectedAccount: !!expected
  });
  return null;
}

async function fetchBoundPortalAccountInfo(tabId, quickUsername, verifiedUserInfo = null) {
  const quick = String(quickUsername || '').trim();
  if (!quick) return null;
  await globalThis.BjtuAccountStore.migrateLegacy();
  // Do NOT gate on the previously-selected login name: the quick-login GET
  // belongs to whatever account the MIS session actually logged in as. Resolving
  // the CURRENT user once is enough and avoids retrying getUserInfo in a loop
  // (which previously left the bind page open forever when the accounts differed).
  const suppliedUser = verifiedUserInfo && typeof verifiedUserInfo === 'object'
    ? verifiedUserInfo
    : null;
  const currentUser = String(suppliedUser?.loginName || '').trim()
    ? suppliedUser
    : await getPortalCurrentUserInfoFromTab(tabId);
  const loginName = String(currentUser?.loginName || '').trim();
  if (!loginName) return null;

  const stored = await chrome.storage.local.get([LOGIN_ACCOUNT_HISTORY_KEY]);
  const history = normalizePortalLoginAccountHistory(stored?.[LOGIN_ACCOUNT_HISTORY_KEY]);
  const prev = history.find((item) => item.userId === loginName || item.loginName === loginName) || null;
  const account = await globalThis.BjtuAccountStore.get(loginName) || prev || {
    loginName,
    userName: String(currentUser?.userName || '').trim(),
    roleName: String(currentUser?.roleName || '').trim(),
    password: '',
    passwordMd5: ''
  };
  const previousQuickUsername = String(account.quickUsername || prev?.quickUsername || '').trim();
  await globalThis.BjtuAccountStore.put({
    loginName,
    roleName: String(currentUser?.roleName || account.roleName || '').trim(),
    userName: String(currentUser?.userName || account.userName || '').trim(),
    password: String(account.password || ''),
    passwordMd5: String(account.passwordMd5 || '').trim(),
    quickUsername: quick
  });

  const record = await savePortalLoginAccountRecord(loginName, {
    loginName,
    userName: String(currentUser?.userName || account.userName || '').trim(),
    roleName: String(currentUser?.roleName || account.roleName || '').trim(),
    passwordMd5: String(account.passwordMd5 || '').trim(),
    quickUsername: quick
  });
  await chrome.storage.local.set({ accountListRevision: Date.now() });
  return record ? {
    ...record,
    quickUsernameChanged: previousQuickUsername !== quick
  } : null;
}

function credentialEventsToastMessage(result) {
  const types = new Set((Array.isArray(result?.credentialEvents) ? result.credentialEvents : [])
    .map((event) => String(event?.type || '')));
  if (types.has('quickUsername-cleared') && types.has('password-cleared')) {
    return '极速登录凭据和保存的密码均已失效，已从本地账号中清除';
  }
  if (types.has('quickUsername-cleared')) return '极速登录凭据已失效，已清除该账号的 quickUsername';
  if (types.has('password-cleared')) return '保存的密码已失效，已清除该账号的 password';
  return '';
}

async function showPortalCredentialEventsToast(sender, result) {
  const message = credentialEventsToastMessage(result);
  const tabId = Number(sender?.tab?.id);
  if (!message || !(tabId >= 0) || !/^http:\/\/123\.121\.147\.7:88\/ve(?:\/|$)/i.test(String(sender?.tab?.url || ''))) return;
  await showPortalPageToast(tabId, message, 'warning');
}

async function showPortalPageToast(tabId, message, tone = 'success') {
  const toneClass = tone === 'warning' ? 'warning' : tone === 'error' ? 'error' : 'success';
  if (toneClass === 'success') {
    // Wait for the login navigation to settle on the authenticated platform page
    // (coursePlatform.shtml / index.shtml), so the toast is not lost mid-redirect.
    const startAt = Date.now();
    while (Date.now() - startAt < 4000) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (isPortalAuthenticatedPageUrl(tab?.url)) break;
        if (isPortalLoginFailurePageUrl(tab?.url)) break;
      } catch {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  try {
    await globalThis.BjtuPageToast?.show(tabId, message, toneClass);
  } catch {
    // The tab may be mid-navigation; ignore.
  }
}

async function showPortalQuickUsernameBoundToast(tabId) {
  return showPortalPageToast(tabId, '已为您成功绑定智慧课程平台极速登录');
}

async function finalizePortalQuickUsernameBind(tabId, quickUsername, verifiedUserInfo = null) {
  const existing = portalQuickUsernameFinalizing.get(tabId);
  if (existing) return existing;
  const task = (async () => {
    try {
      const bindState = portalUsernameBindByTab.get(tabId) || null;
      const record = await fetchBoundPortalAccountInfo(tabId, quickUsername, verifiedUserInfo);
      if (record) console.info('[bjtu] stored VE quickUsername in IndexedDB', { tabId });
      else console.warn('[bjtu] skipped VE quickUsername recording because current user was unavailable', { tabId });
      notifyPortalUsernameBindStatus({
        status: record ? 'done' : 'detected',
        tabId,
        quickUsername,
        userId: String(record?.userId || '').trim(),
        quickUsernameChanged: record?.quickUsernameChanged === true,
        ts: Date.now()
      });
      if (record && bindState) {
        portalUsernameBindByTab.delete(tabId);
        portalQuickUsernameToastByTab.set(tabId, quickUsername);
        if (record.quickUsernameChanged) {
          await showPortalQuickUsernameBoundToast(tabId);
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
        try { await chrome.tabs.remove(tabId); } catch {}
        return true;
      }
      if (record?.quickUsernameChanged) {
        portalQuickUsernameToastByTab.set(tabId, quickUsername);
        await showPortalQuickUsernameBoundToast(tabId);
      }
      return !!record;
    } catch (error) {
      console.warn('[bjtu] failed to store VE quickUsername in IndexedDB', {
        tabId,
        error: String(error?.message || error)
      });
      notifyPortalUsernameBindStatus({
        status: 'error',
        tabId,
        quickUsername,
        error: String(error?.message || error),
        ts: Date.now()
      });
      return false;
    }
  })().finally(() => {
    if (portalQuickUsernameFinalizing.get(tabId) === task) {
      portalQuickUsernameFinalizing.delete(tabId);
    }
  });
  portalQuickUsernameFinalizing.set(tabId, task);
  return task;
}

function isPortalAuthenticatedPageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return /123\.121\.147\.7:88$/i.test(url.host) && /^\/ve\/back\//i.test(url.pathname);
  } catch {
    return false;
  }
}

function isPortalLoginFailurePageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!/123\.121\.147\.7:88$/i.test(url.host)) return false;
    return /^\/ve\/?$/i.test(url.pathname)
      || /^\/ve\/(?:Login_2|Timeout)\.jsp$/i.test(url.pathname);
  } catch {
    return false;
  }
}

async function recordPortalPasswordLogin(tabId, state) {
  const requestedLoginName = String(state?.loginName || '').trim();
  const currentUser = await getPortalCurrentUserInfoFromTab(tabId, requestedLoginName);
  const loginName = String(currentUser?.loginName || '').trim();
  if (!loginName || loginName !== requestedLoginName) {
    console.warn('[bjtu] skipped VE password recording because current account did not match', {
      tabId,
      hasCurrentUser: !!loginName
    });
    return false;
  }
  await globalThis.BjtuAccountStore.migrateLegacy();
  const current = await globalThis.BjtuAccountStore.get(loginName);
  const encryptedPassword = String(state?.encryptedPassword || '').trim();
  const password = typeof globalThis.strDec === 'function'
    ? globalThis.strDec(encryptedPassword)
    : '';
  const reasonablePassword = !!password && password.length <= 256 && (
    /^[\x20-\x7e]+$/.test(password)
    || (/[\x21-\x7e]/.test(password) && /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]+$/u.test(password))
  );
  if (!reasonablePassword) {
    console.warn('[bjtu] skipped VE password recording because payload decryption failed', {
      tabId,
      encryptedLength: encryptedPassword.length
    });
    return false;
  }
  await globalThis.BjtuAccountStore.put({
    loginName,
    userName: String(currentUser?.userName || current?.userName || '').trim(),
    roleName: String(currentUser?.roleName || current?.roleName || '').trim(),
    password,
    passwordMd5: String(current?.passwordMd5 || '').trim(),
    quickUsername: String(current?.quickUsername || '').trim()
  });
  await savePortalLoginAccountRecord(loginName);
  await chrome.storage.local.set({ accountListRevision: Date.now() });
  console.info('[bjtu] stored VE password in IndexedDB', { tabId });
  await showPortalPageToast(tabId, '已记录该智慧课程平台账号密码');
  return true;
}

async function processPortalLoginResponse(tabId, responsePayload) {
  const responseHtml = typeof responsePayload === 'string'
    ? responsePayload
    : String(responsePayload?.html || '');
  const activeSuccessScript = responsePayload?.activeSuccessScript === true;
  const responseUrl = String(responsePayload?.url || '');
  const responseMethod = String(responsePayload?.method || '').toUpperCase();
  const responseQuickUsername = extractPortalQuickUsername(responseUrl);
  const quickState = portalDetectedQuickUsernameByTab.get(tabId) || null;
  const passwordState = portalDetectedPasswordLoginByTab.get(tabId) || null;
  let quickUsername = quickState && Date.now() - Number(quickState.ts || 0) <= 30000
    ? String(quickState.quickUsername || '').trim()
    : '';
  let passwordLogin = passwordState && Date.now() - Number(passwordState.ts || 0) <= 30000
    ? passwordState
    : null;
  if (responseQuickUsername) {
    if (responseQuickUsername !== quickUsername) quickUsername = '';
    passwordLogin = null;
  } else if (responseMethod === 'POST') {
    quickUsername = '';
  }
  if (quickState && Date.now() - Number(quickState.ts || 0) > 30000) {
    portalDetectedQuickUsernameByTab.delete(tabId);
  }
  if (passwordState && !passwordLogin) portalDetectedPasswordLoginByTab.delete(tabId);
  if (!quickUsername && !passwordLogin) return;

  const loginResponseSuccess = isPortalLoginResponseSuccess(responseHtml, activeSuccessScript);
  const loginResponseFailure = isPortalLoginResponseFailure(responseHtml, quickState?.statusCode || passwordState?.statusCode);
  console.info('[bjtu] observed VE login response', {
    tabId,
    loginKind: quickUsername ? 'quick' : 'password',
    success: loginResponseSuccess,
    failure: loginResponseFailure
  });
  // A successful getUserInfo call is not enough: an old session can make it
  // succeed after the actual login response reported a credential error.
  if (!loginResponseSuccess) {
    // A partially observed or incorrectly decoded navigation response is not a
    // login failure. Keep the captured request alive so the scheduled fallback
    // can validate it through the extension's own quick-login interface.
    if (!loginResponseFailure) {
      console.info('[bjtu] VE login response was unconfirmed; waiting for strict quick-login replay', {
        tabId,
        loginKind: quickUsername ? 'quick' : 'password'
      });
      return;
    }
    const events = [];
    const source = String(responseHtml || '');
    if (quickUsername && (Number(quickState?.statusCode || 0) === 500
        || /账号或密码错误/i.test(source))) {
      // A quick login that fails (server error or credential error) means the
      // stored quickUsername is dead — drop it so the extension does not keep
      // trying it (and falls back to the password login).
      const preferredLoginName = String(portalUsernameBindByTab.get(tabId)?.loginName || '').trim();
      const account = preferredLoginName
        ? await globalThis.BjtuAccountStore.get(preferredLoginName)
        : await globalThis.BjtuAccountStore.getByQuickUsername(quickUsername);
      if (account && String(account.quickUsername || '').trim() === quickUsername) {
        await globalThis.BjtuAccountStore.clearCredentials(account.loginName, ['quickUsername']);
        events.push({ type: 'quickUsername-cleared', loginName: account.loginName });
      }
    }
    if (passwordLogin && /账号或密码错误/i.test(source)) {
      const account = await globalThis.BjtuAccountStore.get(passwordLogin.loginName);
      if (String(account?.password || '')) {
        await globalThis.BjtuAccountStore.clearCredentials(passwordLogin.loginName, ['password']);
        events.push({ type: 'password-cleared', loginName: passwordLogin.loginName });
      }
    }
    if (events.length) {
      await chrome.storage.local.set({ accountListRevision: Date.now() });
      await showPortalPageToast(tabId, credentialEventsToastMessage({ credentialEvents: events }), 'warning');
    }
    // Do not leave a bind in the "已检测到新 username，正在匹配账号信息" state forever:
    // report the failure so the options page re-enables the bind button.
    if (portalUsernameBindByTab.has(tabId) && quickUsername) {
      notifyPortalUsernameBindStatus({
        status: 'error',
        tabId,
        quickUsername: String(quickUsername || '').trim(),
        error: '绑定失败：登录未成功，请重新尝试',
        ts: Date.now()
      });
    }
    portalDetectedQuickUsernameByTab.delete(tabId);
    portalDetectedPasswordLoginByTab.delete(tabId);
    return;
  }

  if (quickUsername && quickState) {
    const latest = portalDetectedQuickUsernameByTab.get(tabId);
    if (latest && String(latest.requestId || '') === String(quickState.requestId || '')) {
      portalDetectedQuickUsernameByTab.set(tabId, {
        ...latest,
        responseConfirmed: true,
        responseConfirmedAt: Date.now()
      });
    }
  }

  portalDetectedPasswordLoginByTab.delete(tabId);

  if (quickUsername) {
    const recorded = await finalizePortalQuickUsernameBind(tabId, quickUsername);
    if (recorded) portalDetectedQuickUsernameByTab.delete(tabId);
  }

  if (passwordLogin && !portalPasswordRecordingTabs.has(tabId)) {
    portalPasswordRecordingTabs.add(tabId);
    try {
      const recorded = await recordPortalPasswordLogin(tabId, passwordLogin);
      if (!recorded) console.warn('[bjtu] VE password login succeeded but password was not recorded', { tabId });
    } catch (error) {
      console.warn('[bjtu] failed to store VE password in IndexedDB', {
        tabId,
        error: String(error?.message || error)
      });
      // The portal login itself has already succeeded; local recording is best effort.
    } finally {
      portalPasswordRecordingTabs.delete(tabId);
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'PORTAL_LOGIN_RESPONSE') return undefined;
  const tabId = Number(sender?.tab?.id);
  if (!(tabId >= 0)) return false;
  processPortalLoginResponse(tabId, message?.payload).catch(() => {});
  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port?.name !== 'bjtu-ve-login-response') return;
  const tabId = Number(port?.sender?.tab?.id);
  if (!(tabId >= 0)) return;
  port.onMessage.addListener((payload) => {
    processPortalLoginResponse(tabId, payload).catch(() => {});
  });
});

chrome.action.onClicked.addListener(async (clickedTab) => {
  try {
    const mode = currentOpenMode || (await chrome.storage.local.get('openMode')).openMode || 'page';
    if (mode === 'window') {
      await openAppWindow();
      return;
    }
    if (mode === 'page') {
      const stored = await chrome.storage.local.get(['preferExistingFullscreenPage']).catch(() => ({}));
      const preferExisting = stored.preferExistingFullscreenPage !== false;
      if (preferExisting) try {
        const tabs = (await chrome.tabs.query({})).filter((tab) => String(tab?.url || '').startsWith(APP_URL));
        if (Array.isArray(tabs) && tabs.length) {
          const t = tabs[0];
          try { await chrome.tabs.update(t.id, { active: true }); } catch (e) {}
          try { await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
          return;
        }
      } catch (e) {}
      globalThis.BjtuTabs.create({ url: APP_URL }).catch(() => {});
      return;
    }
    if (mode === 'sidepanel') {
      let tab = clickedTab;
      if (!Number.isInteger(tab?.id)) {
        [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      }
      if (Number.isInteger(tab?.id)) {
        await chrome.sidePanel.open({ tabId: tab.id });
      } else if (Number.isInteger(tab?.windowId)) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      } else {
        throw new Error('无法确定要打开边栏的浏览器窗口');
      }
      return;
    }
    // In popup mode if popup is unset, fall back to opening the app page
    try {
      if (chrome.action.getPopup) {
        const popup = await chrome.action.getPopup({});
        if (!popup) {
          globalThis.BjtuTabs.create({ url: APP_URL }).catch(() => {});
        }
      }
    } catch (e) {
      // ignore
    }
  } catch (e) {
    try { globalThis.BjtuTabs.create({ url: APP_URL }).catch(() => {}); } catch (e2) {}
  }
});

// Chromium applies Set-Cookie, including on redirects and HTTP errors. Older
// builds wrote a more specific /ve/ cookie which shadows the server's /ve.
let veCookieSync = Promise.resolve();
chrome.cookies?.onChanged?.addListener(({removed, cookie}) => {
  if (removed || cookie.name !== 'JSESSIONID' || !cookie.value || cookie.partitionKey
    || cookie.domain !== '123.121.147.7' || !['/ve','/ve/'].includes(cookie.path)) return;
  veCookieSync = veCookieSync.then(async () => {
    const url = 'http://123.121.147.7:88/ve/';
    const query = {url, name:cookie.name, storeId:cookie.storeId};
    const current = await chrome.cookies.getAll(query);
    if (!current.some(c => c.path === cookie.path && c.value === cookie.value)) return;
    if (cookie.path === '/ve' && current.some(c => c.path === '/ve/' && !c.partitionKey && c.value !== cookie.value)) {
      await chrome.cookies.remove(query);
    }
    const active = await chrome.cookies.get(query);
    if (active?.value === cookie.value) await chrome.storage.local.set({jsessionid:active.value});
  }).catch(error => console.warn('[bjtu] VE cookie sync:', error.message));
});

function isLoginResponse(details) {
  const url = String(details?.url || '');
  const method = String(details?.method || '').toUpperCase();
  return (method === 'GET' || method === 'POST') && /\/ve\/s\.shtml(?:[?#]|$)/i.test(url);
}



chrome.webRequest.onHeadersReceived.addListener(
  async (details) => {
    try {
      if (!isLoginResponse(details)) return;

      const tabId = Number(details?.tabId);
      const requestId = String(details?.requestId || '');
      if (tabId >= 0 && requestId) {
        const quickState = portalDetectedQuickUsernameByTab.get(tabId);
        if (quickState?.requestId === requestId) {
          portalDetectedQuickUsernameByTab.set(tabId, { ...quickState, statusCode: Number(details?.statusCode || 0) });
        }
        const passwordState = portalDetectedPasswordLoginByTab.get(tabId);
        if (passwordState?.requestId === requestId) {
          portalDetectedPasswordLoginByTab.set(tabId, { ...passwordState, statusCode: Number(details?.statusCode || 0) });
        }
      }

    } catch {
      // ignore
    }
  },
  { urls: ['http://123.121.147.7:88/ve/s.shtml*'] }
);
