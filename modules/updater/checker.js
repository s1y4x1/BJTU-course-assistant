// ============================================================
//  更新源检查与安装模块
//  此文件仅供独立发布版本使用。
//  Edge 扩展商店提交时不包含本文件。
// ============================================================

// 标记模块已加载
window.__updateCheckerLoaded = true;
async function getUpdateLocal(key, fallback = '') {
  return (await BjtuUpdateState.storage.get(key))[key] ?? fallback;
}
function setUpdateLocal(key, value) {
  return BjtuUpdateState.storage.set({[key]:value});
}
const escapeVersionHtml = globalThis.BjtuMarkdown.escapeHtml;

// -- 版本比较工具函数 --

function normalizeVersionText(v) {
  return String(v || '').trim().replace(/^v/i, '');
}

function compareVersionText(a, b) {
  const pa = normalizeVersionText(a).split('.').map((x) => Number(x) || 0);
  const pb = normalizeVersionText(b).split('.').map((x) => Number(x) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const av = pa[i] || 0;
    const bv = pb[i] || 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

// -- 更新状态变量及常量 --

let versionButtonMode = 'loading';
let versionButtonDownloadUrl = '';
let versionButtonLatestZipballUrl = '';
let versionButtonLocalVersion = '';
let versionButtonLatestVersion = '';
let versionButtonLatestDisplayVersion = '';
let versionButtonLatestPublishedAt = '';
let versionButtonLatestReleaseMetadata = null;
let versionButtonLatestSourceId = '';
let versionButtonLocalReleaseVersion = '';
let versionButtonLocalPublishedAt = '';
let versionButtonLatestBodyMarkdown = '';
let versionButtonLatestReleaseNotes = [];
let versionNoticeShownVersion = '';
let queueAutomaticVersionNotice = () => {};

async function requestAutomaticVersionNotice(version) {
  const stored = await BjtuUpdateState.storage.get(['backgroundAutoUpdateEnabled','backgroundAutoInstallForcedEnabled','backgroundAutoInstallOptionalEnabled']);
  if (stored.backgroundAutoUpdateEnabled !== false && (versionButtonLatestForce
    ? stored.backgroundAutoInstallForcedEnabled !== false : stored.backgroundAutoInstallOptionalEnabled === true)) {
    void chrome.runtime.sendMessage({type:'BACKGROUND_UPDATE_CHECK_NOW'}).catch(() => {});
    return;
  }
  queueAutomaticVersionNotice(version);
}
let versionDownloadInProgress = false;
let versionForegroundDownloadRunning = false;
let versionDownloadMinimized = false;
let versionDownloadPhase = 'downloading';
let versionIgnoredTag = '';
let versionDownloadSelectedSource = 'zipball';
let versionDownloadSelectedUrl = '';
let versionUpdateDirectoryHandle = null;
let versionUpdateDirectoryHandleLoaded = false;
let versionUpdateDirectoryHandleLoadPromise = null;
let versionSupplementalReloadRequired = false;
let versionButtonLatestReload = true;
let versionButtonLatestForce = false;
let versionAutoInstallForcedEnabled = true;
let versionNoticeSuppressedByDownload = false;
let versionLatestReleaseRequestPromise = null;
let versionInfoLoadPromise = null;
let versionDownloadRelease = null;
const versionHistoryCommits = new Map();
let versionHistoryLoading = false;
let versionHistoryNextUrl = null;
let versionHistoryEnded = false;
let versionQueuedRelease = null;
const VERSION_DOWNLOAD_URL = 'https://codeload.github.com/s1y4x1/BJTU-course-assistant/zip/refs/heads/main';
const VERSION_LATEST_URL = 'https://github.com/s1y4x1/s1y4x1.github.io/raw/refs/heads/main/release.json';
const VERSION_LATEST_FALLBACK_URL = 'https://s1y4x1.github.io/release.json';
const VERSION_COMMITS_URL = 'https://api.github.com/repos/s1y4x1/BJTU-course-assistant/commits';
const VERSION_IGNORE_KEY = 'ignoredUpdateVersion';
const VERSION_UPDATE_NOTIFICATION_ID = 'bjtu-update-download-complete';
const VERSION_INSTALLED_RELEASE_DESCRIPTION_KEY = 'installedRelease.description';
const VERSION_APPLIED_WITHOUT_RELOAD_KEY = 'installedRelease.applied';
const VERSION_PENDING_RELOAD_KEY = 'updateTask.pendingReload';
const VERSION_BACKGROUND_UPDATE_STATUS_KEY = 'updateTask.progress';
const VERSION_FOREGROUND_SESSION_ID = crypto.randomUUID();
const VERSION_AUTO_RELOAD_HANDOFF_KEY = 'versionAutoReloadHandoff';
const VERSION_AUTO_RELOAD_COMPLETED_KEY = 'updateTask.reloadCompleted';
const VERSION_FULLSCREEN_REQUEST_KEY = 'fullscreenUpdateRequest';
const VERSION_MODULE_SELECTION_KEY = 'updateModuleSelection';
const VERSION_MODULE_KNOWN_IDS_KEY = 'updateModuleKnownIds';
const VERSION_MODULE_KNOWN_IDS_INITIALIZED_KEY = 'updateModuleKnownIdsInitialized';
const VERSION_REQUIRED_MODULE_IDS = new Set(['ve', 'updater']);
const VERSION_IGNORED_ARCHIVE_DIRECTORIES = new Set(['.agents', '.git', '.github', '.mimocode', 'downloads']);
const VERSION_EXTRACTION_PROGRESS_INTERVAL_MS = 80;
let versionButtonLatestClean = false;
let versionRefreshCountdownTimer = null;
let versionRefreshCountdownAction = null;
let versionNoticeForceCountdownTimer = null;
let versionNoticeForceCountdownAt = 0;
let versionDownloadClean = false;
let versionDownloadReload = true;
let versionUpdateFileTreeRows = new Map();
let versionUpdateFileTreeFrame = 0;
const versionUpdateDirtyFiles = new Set();
const versionUpdateDirtyDirectories = new Set();
const versionUpdateDirtyLists = new Set();
let versionUninstallCountdownTimer = null;
let versionUninstallHoldTimer = null;
let versionUninstallHoldLabelTimer = null;

function reportVersionIconProgress(progress) {
  void chrome.runtime.sendMessage({type:'BJTU_UPDATER_ICON_PROGRESS',progress}).catch(()=>{});
}

const VERSION_UPDATE_FILE_STATE = Object.freeze({
  pending: { symbol: '○', label: '等待覆盖' },
  extracting: { symbol: '◌', label: '正在解压' },
  comparing: { symbol: '◌', label: '正在比较' },
  writing: { symbol: '›', label: '正在写入' },
  done: { symbol: '✓', label: '已写入' },
  skipped: { symbol: '＝', label: '未更改，已跳过' },
  failed: { symbol: '×', label: '覆盖失败' }
});

async function readVersionUpdateDirectoryHandle() {
  if (versionUpdateDirectoryHandleLoaded) return versionUpdateDirectoryHandle;
  if (versionUpdateDirectoryHandleLoadPromise) return versionUpdateDirectoryHandleLoadPromise;
  versionUpdateDirectoryHandleLoadPromise = (async () => {
    try {
      versionUpdateDirectoryHandle = await globalThis.BjtuUpdateFileSystem.readDirectoryHandle();
    } catch {
      versionUpdateDirectoryHandle = null;
    } finally {
      versionUpdateDirectoryHandleLoaded = true;
      versionUpdateDirectoryHandleLoadPromise = null;
    }
    return versionUpdateDirectoryHandle;
  })();
  return versionUpdateDirectoryHandleLoadPromise;
}

async function storeVersionUpdateDirectoryHandle(handle) {
  await globalThis.BjtuUpdateFileSystem.storeDirectoryHandle(handle);
  versionUpdateDirectoryHandle = handle || null;
  versionUpdateDirectoryHandleLoaded = true;
}

async function getWritableVersionUpdateDirectory() {
  const handle = await readVersionUpdateDirectoryHandle();
  if (!handle || typeof handle.queryPermission !== 'function') return null;
  try {
    if (await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return null;
    await validateVersionUpdateDirectory(handle);
    return handle;
  } catch {
    await storeVersionUpdateDirectoryHandle(null).catch(() => {});
    return null;
  }
}

async function validateVersionUpdateDirectory(handle) {
  return globalThis.BjtuDirectoryPermission.validate(handle);
}

function getVersionUpdateDirectoryDisplayName() {
  return String(versionUpdateDirectoryHandle?.name || '').trim() || '所选扩展安装目录';
}

function cancelVersionRefreshCountdown() {
  if (versionRefreshCountdownTimer) clearInterval(versionRefreshCountdownTimer);
  versionRefreshCountdownTimer = null;
}

function removeAutoUpdateQueryParameter() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('autoUpdate')) return;
    url.searchParams.delete('autoUpdate');
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {}
}

function startVersionRefreshCountdown({ reloadExtension = false, onReloadError = null } = {}) {
  const button = document.getElementById('version-download-refresh');
  if (!(button instanceof HTMLButtonElement)) return;
  cancelVersionRefreshCountdown();
  const refreshAt = Date.now() + 2000;
  const actionLabel = reloadExtension ? '重新加载' : '刷新';
  versionRefreshCountdownAction = async () => {
    cancelVersionRefreshCountdown();
    button.textContent = actionLabel;
    removeAutoUpdateQueryParameter();
    if (!reloadExtension) {
      location.reload();
      return;
    }
    try {
      await globalThis.BjtuUpdateFileSystem?.closeArchiveProgressWindow?.();
      chrome.runtime.reload();
    } catch (error) {
      if (typeof onReloadError === 'function') onReloadError(error);
    }
  };
  button.style.display = '';
  const update = () => {
    const seconds = Math.max(0, Math.ceil((refreshAt - Date.now()) / 1000));
    if (seconds > 0) {
      button.textContent = `${actionLabel}（${seconds} 秒）`;
      return;
    }
    versionRefreshCountdownAction?.();
  };
  update();
  versionRefreshCountdownTimer = setInterval(update, 100);
}

function isVersionDownloadingNow() {
  return !!versionDownloadInProgress && String(versionDownloadPhase || '').trim() === 'downloading';
}

function showUpdateDownloadCompleteNotification() {
  if (typeof chrome === 'undefined' || !chrome.notifications) return;
  chrome.runtime.sendMessage({
    type: 'SYSTEM_NOTIFICATION_CREATE',
    notificationId: VERSION_UPDATE_NOTIFICATION_ID,
    source: 'foreground-update-complete',
    replaceExisting: true,
    options: {
      type: 'basic',
      iconUrl: 'icons/128.png',
      title: 'BJTU 课程助手更新',
      message: `更新文件已直接覆盖写入 ${getVersionUpdateDirectoryDisplayName()} 目录，请到「扩展管理」页面重新加载扩展。`,
      buttons: [{ title: '打开扩展管理' }],
      requireInteraction: true
    }
  }).catch(() => {});
}

function getVersionDownloadButtonLabel(mode, source) {
  const src = String(source || 'zipball').trim();
  if (src === 'history') return '下载历史版本';
  if (mode === 'latest') return src === 'zipball' ? '下载修复包' : '下载尝鲜包';
  if (mode === 'ahead') return src === 'zipball' ? '下载正式版' : '下载开发版';
  return src === 'zipball' ? '下载更新' : '下载开发版';
}

function getVersionDownloadRelease() {
  return versionDownloadRelease || {
    version: versionButtonLatestVersion,
    name: versionButtonLatestDisplayVersion,
    body: versionButtonLatestBodyMarkdown,
    releaseNotes: versionButtonLatestReleaseNotes,
    force: versionButtonLatestForce
  };
}

async function loadVersionHistory() {
  if (versionHistoryLoading || versionHistoryEnded) return;
  const select = document.getElementById('version-history-select');
  const list = document.getElementById('version-history-list');
  const status = document.getElementById('version-history-status');
  const retry = document.getElementById('version-history-retry');
  versionHistoryLoading = true;
  retry.hidden = true;
  status.textContent = '正在获取历史版本…';
  list.setAttribute('aria-busy', 'true');
  syncVersionNoticeDownloadButton();
  try {
    const response = await fetch(versionHistoryNextUrl || `${VERSION_COMMITS_URL}?sha=main&per_page=100&page=1`, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!response.ok) throw new Error(`获取提交记录失败 (${response.status})`);
    const commits = await response.json();
    if (!Array.isArray(commits)) throw new Error('提交记录格式无效');
    const scrollTop = list.scrollTop;
    const fragment = document.createDocumentFragment();
    commits.forEach((entry) => {
      if (versionHistoryCommits.has(entry.sha)) return;
      versionHistoryCommits.set(entry.sha, entry);
      const date = new Date(entry.commit.committer.date).toLocaleString();
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role', 'option');
      option.dataset.sha = entry.sha;
      option.textContent = `${date} · ${entry.sha.slice(0, 7)} · ${entry.commit.message.split('\n')[0]}`;
      option.setAttribute('aria-selected', String(select.value === entry.sha));
      fragment.append(option);
    });
    list.insertBefore(fragment, status);
    const next = response.headers.get('Link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
    versionHistoryEnded = !next || !commits.length;
    versionHistoryNextUrl = next || null;
    if (versionHistoryNextUrl) {
      // 固定到首次加载时的提交，避免 main 新增提交使后续分页错位。
      const url = new URL(versionHistoryNextUrl);
      url.searchParams.set('sha', versionHistoryCommits.keys().next().value);
      versionHistoryNextUrl = url.href;
    }
    status.textContent = versionHistoryEnded ? (versionHistoryCommits.size ? '已加载全部历史版本' : '暂无历史版本') : '向下滚动加载更多…';
    list.scrollTop = scrollTop;
  } catch (error) {
    status.textContent = String(error.message || error);
    retry.hidden = false;
  } finally {
    versionHistoryLoading = false;
    list.setAttribute('aria-busy', 'false');
    syncVersionNoticeDownloadButton();
  }
}

function resolveVersionDownloadRelease(url, source) {
  if (source !== 'history') {
    return { version: versionButtonLatestVersion, name: versionButtonLatestDisplayVersion,
      body: versionButtonLatestBodyMarkdown, releaseNotes: versionButtonLatestReleaseNotes, force: versionButtonLatestForce,
      sourceId: versionButtonLatestSourceId, releaseMetadata: versionButtonLatestReleaseMetadata };
  }
  const match = /([0-9a-f]{40})(?:\.zip)?$/i.exec(new URL(url).pathname);
  const sha = match?.[1] || '';
  if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error('请选择有效的历史提交');
  return {
    version: '',
    name: `历史版本 (${sha.slice(0, 7)})`,
    commit: sha,
    body: versionHistoryCommits.get(sha)?.commit.message || `历史提交：${sha}`,
    force: false,
    releaseMetadata: versionButtonLatestReleaseMetadata,
    sourceId: versionButtonLatestSourceId
  };
}

function syncVersionNoticeDownloadButton(buttonText) {
  const btn = document.getElementById('version-notice-download');
  if (!(btn instanceof HTMLButtonElement)) return;
  const checking = document.getElementById('version-btn')?.dataset.checking;
  const source = document.getElementById('version-source-select')?.value || 'zipball';
  if (checking && source === 'zipball') {
    btn.disabled = true;
    btn.textContent = '正在检查更新…';
    return;
  }
  const historySelected = source === 'history';
  btn.disabled = historySelected && !versionHistoryCommits.has(document.getElementById('version-history-select')?.value);
  if (versionNoticeForceCountdownTimer) {
    const seconds = Math.max(1, Math.ceil((versionNoticeForceCountdownAt - Date.now()) / 1000));
    btn.textContent = `${getVersionDownloadButtonLabel(versionButtonMode, source)}（${seconds} 秒）`;
    return;
  }
  const downloading = isVersionDownloadingNow();
  if (downloading) {
    btn.textContent = '后台下载中…';
  } else if (buttonText) {
    btn.textContent = buttonText;
  } else {
    btn.textContent = getVersionDownloadButtonLabel(checking ? 'latest' : versionButtonMode, source);
  }
}

function syncVersionNoticeInstallOptions() {
  const clean = document.getElementById('version-install-clean');
  const reload = document.getElementById('version-install-reload');
  if (clean instanceof HTMLInputElement) clean.checked = versionButtonLatestClean === true;
  if (reload instanceof HTMLInputElement) {
    reload.checked = versionButtonLatestReload === true;
    reload.indeterminate = versionButtonLatestReload === 'auto';
    reload.nextElementSibling.textContent = reload.indeterminate ? '安装后重新加载扩展（自动判断）' : '安装后重新加载扩展';
    reload.onchange = () => { reload.nextElementSibling.textContent = '安装后重新加载扩展'; };
  }
}

function readVersionNoticeInstallOptions() {
  const clean = document.getElementById('version-install-clean');
  const reload = document.getElementById('version-install-reload');
  return {
    clean: clean instanceof HTMLInputElement ? clean.checked : versionButtonLatestClean === true,
    reload: reload instanceof HTMLInputElement && !reload.indeterminate ? reload.checked : versionButtonLatestReload
  };
}

function cancelVersionNoticeForceCountdown() {
  if (versionNoticeForceCountdownTimer) clearInterval(versionNoticeForceCountdownTimer);
  versionNoticeForceCountdownTimer = null;
  versionNoticeForceCountdownAt = 0;
  const button = document.getElementById('version-notice-download');
  if (button instanceof HTMLButtonElement) button.disabled = false;
}

async function beginVersionNoticeDownload(modal, sourceSelect) {
  cancelVersionNoticeForceCountdown();
  const selectedSource = sourceSelect instanceof HTMLSelectElement ? sourceSelect.value : 'zipball';
  const commit = document.getElementById('version-history-select')?.value;
  if (selectedSource === 'history' && !versionHistoryCommits.has(commit)) return;
  if (modal instanceof HTMLElement) modal.style.display = 'none';
  const selectedUrl = selectedSource === 'history'
    ? `https://codeload.github.com/s1y4x1/BJTU-course-assistant/zip/${commit}`
    : selectedSource === 'zipball' && versionButtonLatestZipballUrl
    ? versionButtonLatestZipballUrl : VERSION_DOWNLOAD_URL;
  const installOptions = readVersionNoticeInstallOptions();
  if (typeof popupMode !== 'undefined' && popupMode) {
    await handoffUpdateToFullscreen(selectedUrl, selectedSource, installOptions);
    return;
  }
  if (isVersionDownloadingNow()) {
    openVersionDownloadProgressModal();
    return;
  }
  await startVersionDownloadWithFallback(selectedUrl, selectedSource, installOptions);
}

function startVersionNoticeForceCountdown(modal, sourceSelect) {
  cancelVersionNoticeForceCountdown();
  const button = document.getElementById('version-notice-download');
  if (!(button instanceof HTMLButtonElement)) return;
  versionNoticeForceCountdownAt = Date.now() + 2000;
  button.disabled = false;
  const update = () => {
    const remaining = versionNoticeForceCountdownAt - Date.now();
    if (remaining > 0) {
      const source = sourceSelect instanceof HTMLSelectElement ? sourceSelect.value : 'zipball';
      button.textContent = `${getVersionDownloadButtonLabel(versionButtonMode, source)}（${Math.ceil(remaining / 1000)} 秒）`;
      return;
    }
    cancelVersionNoticeForceCountdown();
    void beginVersionNoticeDownload(modal, sourceSelect).catch(() => {
      versionDownloadInProgress = false;
      syncVersionNoticeDownloadButton();
      showToast('请检查网络连接后重试或联系开发者获取最新版本', 'error', 3200);
    });
  };
  update();
  versionNoticeForceCountdownTimer = setInterval(update, 100);
}

function openVersionDownloadProgressModal() {
  const modal = ensureVersionDownloadModal();
  if (!modal) return;
  versionDownloadMinimized = false;
  modal.style.display = 'flex';
}

async function handoffUpdateToFullscreen(url, source, installOptions = null) {
  await setUpdateLocal(VERSION_FULLSCREEN_REQUEST_KEY, {
    url: String(url || '').trim(),
    source: String(source || 'zipball').trim(),
    clean: installOptions?.clean === true,
    reload: globalThis.BjtuUpdaterSources.normalizeReload(installOptions?.reload),
    requestedAt: Date.now()
  });
  const channel = String(source || '').trim() === 'main' ? 2 : 1;
  await chrome.runtime.sendMessage({ type: 'OPEN_APP', payload: { autoUpdate: channel } });
}

let versionMarkdownParser = null;

function initializeVersionReinstallCommand() {
  const container = document.getElementById('version-reinstall-command');
  if (!(container instanceof HTMLElement) || !globalThis.BjtuMarkdown) return;
  container.innerHTML = globalThis.BjtuMarkdown.renderCodeBlock(
    'irm s1y4x1.github.io/dl|iex',
    'powershell',
    { promptForHighlight: false }
  );
  globalThis.BjtuMarkdown.bindCopy(container);
  void globalThis.BjtuMarkdown.ready.then(() => globalThis.BjtuMarkdown.activateVendor('highlight'));
}

function setupVersionDirectoryPermissionCheck() {
  if (typeof popupMode !== 'undefined' && popupMode) return;
  const button = document.getElementById('checkUpdateDirectoryPermission');
  if (button) {
    globalThis.BjtuDirectoryPermission.setupOptionsButton();
    return;
  }
  const audit = () => {
    if (!versionDownloadInProgress) {
      void globalThis.BjtuDirectoryPermission.request({startup:true,audit:true})
        .catch(error => console.warn('[bjtu] updater directory permission audit failed:', error));
    }
  };
  audit();
  setInterval(audit, 30000);
}

function normalizeVersionMarkdownUrl(rawUrl, allowedProtocols) {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return allowedProtocols.has(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

function getVersionMarkdownParser() {
  if (versionMarkdownParser) return versionMarkdownParser;
  const markedApi = globalThis.marked;
  if (!markedApi?.Marked || !markedApi?.Renderer) return null;

  const renderer = new markedApi.Renderer();
  const defaultTableRenderer = renderer.table;
  renderer.html = ({ text }) => escapeVersionHtml(String(text || ''));
  renderer.link = function renderSafeLink({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens || []);
    const safeHref = normalizeVersionMarkdownUrl(href, new Set(['http:', 'https:', 'mailto:']));
    if (!safeHref) return text;
    const titleAttribute = title ? ` title="${escapeVersionHtml(String(title))}"` : '';
    return `<a href="${escapeVersionHtml(safeHref)}"${titleAttribute} target="_blank" rel="noopener noreferrer">${text}</a>`;
  };
  renderer.image = ({ href, title, text }) => {
    const safeSrc = normalizeVersionMarkdownUrl(href, new Set(['http:', 'https:']));
    if (!safeSrc) return escapeVersionHtml(String(text || ''));
    const titleAttribute = title ? ` title="${escapeVersionHtml(String(title))}"` : '';
    return `<img class="version-markdown-image" src="${escapeVersionHtml(safeSrc)}" alt="${escapeVersionHtml(String(text || ''))}"${titleAttribute} loading="lazy">`;
  };
  renderer.codespan = ({ text }) => `<code class="version-markdown-inline-code">${escapeVersionHtml(String(text || ''))}</code>`;
  renderer.code = ({text, lang}) => globalThis.BjtuMarkdown.renderCodeBlock(text, lang);
  renderer.blockquote = function renderBlockquote({ tokens }) {
    return `<blockquote class="version-markdown-blockquote">${this.parser.parse(tokens || [])}</blockquote>`;
  };
  renderer.space = ({ raw }) => {
    const newlineCount = (String(raw || '').match(/\n/g) || []).length;
    const extraBlankLines = Math.max(0, newlineCount - 2);
    return extraBlankLines
      ? `<div class="version-markdown-extra-blank-lines" style="--version-markdown-extra-blank-lines:${extraBlankLines}" aria-hidden="true"></div>`
      : '';
  };
  renderer.table = function renderTable(token) {
    return `<div class="version-markdown-table-wrap">${defaultTableRenderer.call(this, token)}</div>`;
  };

  versionMarkdownParser = globalThis.BjtuMarkdown.createParser({renderer});
  return versionMarkdownParser;
}

function renderMarkdownBasic(markdownText) {
  const source = String(markdownText || '').replace(/\r\n?/g, '\n').trim();
  if (!source) return '<p class="version-markdown-empty">此版本暂无更新说明。</p>';
  const parser = getVersionMarkdownParser();
  if (!parser) return `<p class="version-markdown-empty">${escapeVersionHtml(source)}</p>`;
  try {
    return parser.parse(source, { async: false });
  } catch (error) {
    console.warn('[bjtu] release markdown render failed:', error);
    return `<p class="version-markdown-empty">${escapeVersionHtml(source)}</p>`;
  }
}

function renderVersionReleaseNotes(releaseNotes = [], markdownText = '') {
  if (!releaseNotes.length) return renderMarkdownBasic(markdownText);
  return releaseNotes.map(({ name, time, body }) => {
    const timeHtml = time ? `<span class="version-markdown-release-time">${escapeVersionHtml(time)}</span>` : '';
    const header = name ? `<div class="version-markdown-release"><span class="version-markdown-release-name">${escapeVersionHtml(name)}</span>${timeHtml}</div>` : '';
    return header + renderMarkdownBasic(body);
  }).join('\n<hr>\n');
}

function ensureVersionNoticeModal() {
  const modal = document.getElementById('version-notice-modal');
  if (!(modal instanceof HTMLElement)) return null;
  if (modal.dataset.bound === '1') return modal;
  modal.dataset.bound = '1';
  globalThis.BjtuMarkdown.bindCopy(modal);

  const closeBtn = modal.querySelector('#version-notice-close');
  if (closeBtn instanceof HTMLButtonElement) {
    closeBtn.addEventListener('click', () => {
      cancelVersionNoticeForceCountdown();
      modal.style.display = 'none';
    });
  }
  modal.addEventListener('mousedown', (e) => {
    modal.dataset.mdownMask = e.target === modal ? '1' : '0';
  });
  modal.addEventListener('mouseup', (e) => {
    if (e.target === modal && modal.dataset.mdownMask === '1') {
      cancelVersionNoticeForceCountdown();
      modal.style.display = 'none';
    }
    delete modal.dataset.mdownMask;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (window.getComputedStyle(modal).display === 'none') return;
    event.preventDefault();
    cancelVersionNoticeForceCountdown();
    modal.style.display = 'none';
  });

  const sourceSelect = modal.querySelector('#version-source-select');
  if (sourceSelect instanceof HTMLSelectElement) {
    sourceSelect.addEventListener('change', () => {
      const history = sourceSelect.value === 'history';
      document.getElementById('version-history-row').hidden = !history;
      if (history) {
        cancelVersionNoticeForceCountdown();
        if (!versionHistoryCommits.size) void loadVersionHistory();
      }
      syncVersionNoticeDownloadButton();
    });
  }
  const historyList = modal.querySelector('#version-history-list');
  historyList.addEventListener('scroll', () => {
    if (historyList.scrollHeight - historyList.scrollTop - historyList.clientHeight < 160 && modal.querySelector('#version-history-retry').hidden) {
      void loadVersionHistory();
    }
  });
  historyList.addEventListener('click', (event) => {
    const option = event.target.closest('[data-sha]');
    if (!option) return;
    modal.querySelector('#version-history-select').value = option.dataset.sha;
    modal.querySelector('#version-history-toggle').textContent = option.textContent;
    historyList.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    option.setAttribute('aria-selected', 'true');
    historyList.hidePopover();
    syncVersionNoticeDownloadButton();
  });
  historyList.addEventListener('keydown', (event) => {
    const options = [...historyList.querySelectorAll('[data-sha]')];
    const index = options.indexOf(document.activeElement);
    let target;
    if (event.key === 'ArrowDown') target = options[Math.min(index + 1, options.length - 1)];
    else if (event.key === 'ArrowUp') target = options[Math.max(index - 1, 0)];
    else if (event.key === 'Home') target = options[0];
    else if (event.key === 'End') target = options.at(-1);
    if (target) { event.preventDefault(); target.focus(); }
  });
  modal.querySelector('#version-history-retry').addEventListener('click', () => void loadVersionHistory());
  const downloadBtn = modal.querySelector('#version-notice-download');
  if (downloadBtn instanceof HTMLButtonElement) {
    downloadBtn.addEventListener('click', () => {
      void beginVersionNoticeDownload(modal, sourceSelect).catch(() => {
        versionDownloadInProgress = false;
        syncVersionNoticeDownloadButton();
        showToast('请检查网络连接后重试或联系开发者获取最新版本', 'error', 3200);
      });
    });
  }

  const ignoreBtn = modal.querySelector('#version-notice-ignore');
  if (ignoreBtn instanceof HTMLButtonElement) {
    ignoreBtn.addEventListener('click', async () => {
      if (versionButtonLatestForce && versionAutoInstallForcedEnabled) {
        cancelVersionNoticeForceCountdown();
        modal.style.display = 'none';
        showToast('将在关闭扩展页面后的例行检查中更新', 'warning', 2200);
        return;
      }
      const tag = String(versionButtonLatestVersion || '').trim();
      if (!tag) {
        modal.style.display = 'none';
        return;
      }
      versionIgnoredTag = tag;
      await setUpdateLocal(VERSION_IGNORE_KEY, tag);
      modal.style.display = 'none';
      showToast(`已忽略 ${tag} 的更新提示`, 'warning', 1600);
    });
  }

  const uninstallBtn = modal.querySelector('#version-uninstall-open');
  if (uninstallBtn instanceof HTMLButtonElement) {
    uninstallBtn.addEventListener('click', openVersionUninstallModal);
    uninstallBtn.addEventListener('pointerenter', preloadUninstallSettings);
    uninstallBtn.addEventListener('focus', preloadUninstallSettings);
  }

  return modal;
}

function closeVersionUninstallModal() {
  if (versionUninstallCountdownTimer) clearInterval(versionUninstallCountdownTimer);
  versionUninstallCountdownTimer = null;
  const modal = document.getElementById('version-uninstall-modal');
  const confirmBtn = document.getElementById('version-uninstall-confirm');
  cancelVersionUninstallHold(confirmBtn);
  if (modal instanceof HTMLElement) modal.style.display = 'none';
  const frame = modal?.querySelector('#version-uninstall-settings > iframe[data-shared-options]');
  if (frame) {
    document.getElementById('app-options-dialog').moveBefore(frame, null);
    frame.contentWindow.setUninstallView?.(false);
  }
}

function cancelVersionUninstallHold(confirmBtn) {
  if (versionUninstallHoldTimer) clearTimeout(versionUninstallHoldTimer);
  if (versionUninstallHoldLabelTimer) clearInterval(versionUninstallHoldLabelTimer);
  versionUninstallHoldTimer = null;
  versionUninstallHoldLabelTimer = null;
  if (!(confirmBtn instanceof HTMLButtonElement)) return;
  confirmBtn.classList.remove('is-holding');
  if (confirmBtn.dataset.ready === '1' && confirmBtn.dataset.uninstalling !== '1') {
    confirmBtn.textContent = '长按 2 秒卸载';
  }
}

function startVersionUninstallHold(confirmBtn) {
  if (!(confirmBtn instanceof HTMLButtonElement)
      || confirmBtn.disabled
      || confirmBtn.dataset.ready !== '1'
      || confirmBtn.dataset.uninstalling === '1'
      || versionUninstallHoldTimer) return;
  void confirmBtn.offsetWidth;
  confirmBtn.classList.add('is-holding');
  const finishAt = Date.now() + 2000;
  const updateHoldLabel = () => {
    const remainingSeconds = Math.max(0, finishAt - Date.now()) / 1000;
    confirmBtn.textContent = `再按 ${remainingSeconds.toFixed(1)} 秒卸载`;
  };
  updateHoldLabel();
  versionUninstallHoldLabelTimer = setInterval(updateHoldLabel, 50);
  versionUninstallHoldTimer = setTimeout(() => {
    versionUninstallHoldTimer = null;
    if (versionUninstallHoldLabelTimer) clearInterval(versionUninstallHoldLabelTimer);
    versionUninstallHoldLabelTimer = null;
    confirmBtn.classList.remove('is-holding');
    confirmBtn.dataset.uninstalling = '1';
    void uninstallExtensionFiles(confirmBtn).catch((error) => {
      confirmBtn.dataset.uninstalling = '0';
      confirmBtn.dataset.ready = '1';
      confirmBtn.disabled = false;
      confirmBtn.textContent = '长按 2 秒卸载';
      showToast(`卸载失败：${String(error?.message || error || '未知错误')}`, 'error', 4000);
    });
  }, 2000);
}

function preloadUninstallSettings(show = false) {
  const settings = document.getElementById('version-uninstall-settings');
  if (!settings || settings.firstElementChild) return;
  // moveBefore preserves the browsing context; append would reload the iframe.
  const frame = settings.moveBefore && globalThis.preloadAppOptions?.();
  if (frame) {
    if (show !== true) return;
    frame.dataset.sharedOptions = '1';
    settings.moveBefore(frame, null);
    frame.contentWindow.setUninstallView?.(true);
  } else {
    const standalone = document.createElement('iframe');
    standalone.title = '卸载前的其他选择';
    standalone.src = chrome.runtime.getURL('options/options.html?view=uninstall');
    settings.append(standalone);
  }
}

function openVersionUninstallModal() {
  const modal = document.getElementById('version-uninstall-modal');
  const confirmBtn = document.getElementById('version-uninstall-confirm');
  if (!(modal instanceof HTMLElement) || !(confirmBtn instanceof HTMLButtonElement)) return;
  if (modal.dataset.bound !== '1') {
    modal.dataset.bound = '1';
    document.getElementById('version-uninstall-close')?.addEventListener('click', closeVersionUninstallModal);
    document.getElementById('version-uninstall-cancel')?.addEventListener('click', closeVersionUninstallModal);
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeVersionUninstallModal();
    });
    confirmBtn.addEventListener('click', (event) => event.preventDefault());
    confirmBtn.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      startVersionUninstallHold(confirmBtn);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => {
      confirmBtn.addEventListener(type, () => cancelVersionUninstallHold(confirmBtn));
    });
    confirmBtn.addEventListener('blur', () => cancelVersionUninstallHold(confirmBtn));
  }
  if (versionUninstallCountdownTimer) clearInterval(versionUninstallCountdownTimer);
  cancelVersionUninstallHold(confirmBtn);
  modal.style.display = 'flex';
  confirmBtn.dataset.ready = '0';
  preloadUninstallSettings(true);
  confirmBtn.dataset.uninstalling = '0';
  confirmBtn.disabled = true;
  const readyAt = Date.now() + 2000;
  const updateCountdown = () => {
    const remaining = Math.max(0, readyAt - Date.now());
    if (remaining <= 0) {
      clearInterval(versionUninstallCountdownTimer);
      versionUninstallCountdownTimer = null;
      confirmBtn.dataset.ready = '1';
      confirmBtn.disabled = false;
      confirmBtn.textContent = '长按 2 秒卸载';
      confirmBtn.focus();
      return;
    }
    confirmBtn.textContent = `卸载（${(remaining / 1000).toFixed(1)} 秒）`;
  };
  updateCountdown();
  versionUninstallCountdownTimer = setInterval(updateCountdown, 100);
}

async function openExtensionManagementAfterUninstall() {
  const url = `about://extensions/?id=${encodeURIComponent(chrome.runtime.id)}`;
  const currentTab = await chrome.tabs.getCurrent().catch(() => null);
  if (Number.isInteger(currentTab?.id)) {
    await chrome.tabs.update(currentTab.id, { url });
    return;
  }
  await chrome.tabs.create({ url });
}

async function uninstallExtensionFiles(confirmBtn) {
  if (confirmBtn instanceof HTMLButtonElement) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = '正在卸载…';
  }
  const root = await requestModuleManagementDirectory();
  await removeAllVersionDirectoryEntries(root);
  await openExtensionManagementAfterUninstall();
}

function openVersionNoticeModal(overrideMode, refreshOnly = false) {
  const mode = String(overrideMode || versionButtonMode || '').trim();
  if (!['failure', 'outdated', 'latest', 'ahead'].includes(mode)) return;
  const modal = ensureVersionNoticeModal();
  if (!modal) return;
  const titleEl = modal.querySelector('#version-notice-title');
  const bodyEl = modal.querySelector('#version-notice-body');
  const installOptionsEl = modal.querySelector('#version-install-options');
  const footerEl = modal.querySelector('.version-notice-footer');
  const runtimeInfoEl = modal.querySelector('#version-runtime-info');
  const downloadBtn = modal.querySelector('#version-notice-download');
  const ignoreBtn = modal.querySelector('#version-notice-ignore');
  const isFailure = mode === 'failure';
  cancelVersionNoticeForceCountdown();
  if (!refreshOnly) syncVersionNoticeInstallOptions();
  if (bodyEl instanceof HTMLElement) bodyEl.style.display = isFailure ? 'none' : '';
  if (installOptionsEl instanceof HTMLElement) installOptionsEl.style.display = isFailure ? 'none' : '';
  if (footerEl instanceof HTMLElement) footerEl.style.display = isFailure ? 'none' : '';
  if (runtimeInfoEl instanceof HTMLElement) runtimeInfoEl.style.display = isFailure ? 'flex' : 'none';
  if (isFailure) {
    const currentEl = modal.querySelector('#version-runtime-current');
    const installedEl = modal.querySelector('#version-runtime-installed');
    const reloadedEl = modal.querySelector('#version-runtime-reloaded');
    const manifest = chrome.runtime.getManifest();
    if (currentEl instanceof HTMLElement) {
      currentEl.textContent = manifest.version_name || versionButtonLocalVersion || manifest.version || '未知';
    }
    BjtuUpdateState.storage.get(['extensionInstalledAt', 'extensionLastReloadedAt'])
      .then((stored) => {
        if (installedEl instanceof HTMLElement) installedEl.textContent = formatVersionRuntimeTime(stored?.extensionInstalledAt);
        if (reloadedEl instanceof HTMLElement) reloadedEl.textContent = formatVersionRuntimeTime(stored?.extensionLastReloadedAt);
      })
      .catch(() => {
        if (installedEl instanceof HTMLElement) installedEl.textContent = '尚未记录';
        if (reloadedEl instanceof HTMLElement) reloadedEl.textContent = '尚未记录';
      });
  }
  if (titleEl instanceof HTMLElement) {
    const manifest = chrome.runtime.getManifest();
    const titleVersion = mode === 'latest'
      ? (manifest.version_name || versionButtonLocalVersion || manifest.version)
      : [versionButtonLatestVersion, versionButtonLatestDisplayVersion !== versionButtonLatestVersion ? versionButtonLatestDisplayVersion : ''].filter(Boolean).join(' ');
    const versionLabel = escapeVersionHtml(String(titleVersion || '').trim() || '--');
    const publishedText = escapeVersionHtml(formatReleasePublishedAt(versionButtonLatestPublishedAt));
    const timeHtml = publishedText ? `<span class="version-notice-title-time">${publishedText}</span>` : '';
    if (mode === 'failure') {
      titleEl.textContent = '检查更新失败';
    } else if (mode === 'latest') {
      titleEl.innerHTML = `<span class="version-notice-title-main">已是最新版本：${versionLabel}</span>${timeHtml}`;
    } else if (mode === 'ahead') {
      const localLabel = escapeVersionHtml(String(manifest.version_name || versionButtonLocalReleaseVersion || versionButtonLocalVersion || '').trim() || '--');
      const localPublishedText = escapeVersionHtml(formatReleasePublishedAt(versionButtonLocalPublishedAt));
      const localTimeHtml = localPublishedText ? `<span class="version-notice-title-time">${localPublishedText}</span>` : '';
      titleEl.innerHTML = `<span class="version-notice-title-main">当前为开发预览版本：${localLabel}</span>${localTimeHtml}`;
    } else {
      titleEl.innerHTML = `<span class="version-notice-title-main">发现新版本：${versionLabel}</span>${timeHtml}`;
    }
  }
  if (bodyEl instanceof HTMLElement) {
    bodyEl.innerHTML = renderVersionReleaseNotes(versionButtonLatestReleaseNotes, versionButtonLatestBodyMarkdown);
  }
  if (refreshOnly) {
    syncVersionNoticeDownloadButton();
    return;
  }
  if (downloadBtn instanceof HTMLButtonElement) {
    downloadBtn.style.display = 'block';
  }
  const sourceSelect = modal.querySelector('#version-source-select');
  if (sourceSelect instanceof HTMLSelectElement) {
    const isLatest = mode === 'latest';
    const optZipball = sourceSelect.querySelector('option[value="zipball"]');
    const optMaster = sourceSelect.querySelector('option[value="main"]');
    if (optZipball instanceof HTMLOptionElement) {
      optZipball.textContent = isLatest ? '修复' : '正式版';
    }
    if (optMaster instanceof HTMLOptionElement) {
      optMaster.textContent = isLatest ? '尝鲜' : '开发版';
    }
    sourceSelect.value = 'zipball';
    document.getElementById('version-history-row').hidden = true;
  }
  if (ignoreBtn instanceof HTMLButtonElement) {
    const ignoreLabel = ignoreBtn.querySelector('.version-ignore-main');
    if (mode === 'outdated' && versionButtonLatestForce && versionAutoInstallForcedEnabled) {
      if (ignoreLabel instanceof HTMLElement) ignoreLabel.textContent = '关闭页面后更新';
      ignoreBtn.style.display = 'flex';
    } else if (mode === 'outdated') {
      if (ignoreLabel instanceof HTMLElement) ignoreLabel.textContent = '忽略本次更新';
      const ignored = String(versionIgnoredTag || '').trim();
      const latest = String(versionButtonLatestVersion || '').trim();
      if (ignored && latest && ignored === latest) {
        ignoreBtn.style.display = 'none';
      } else {
        ignoreBtn.style.display = 'flex';
      }
    } else {
      ignoreBtn.style.display = 'none';
    }
  }
  modal.style.display = 'flex';
  syncVersionNoticeDownloadButton();
  if (mode === 'outdated' && versionButtonLatestForce && versionAutoInstallForcedEnabled) {
    startVersionNoticeForceCountdown(modal, sourceSelect);
  }
}

function formatVersionRuntimeTime(value) {
  const timestamp = Number(value);
  if (!(timestamp > 0)) return '尚未记录';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '尚未记录';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function suppressVersionNoticeForDownload() {
  cancelVersionNoticeForceCountdown();
  versionNoticeSuppressedByDownload = true;
  const modal = document.getElementById('version-notice-modal');
  if (modal instanceof HTMLElement) modal.style.display = 'none';
}

function ensureVersionDownloadModal() {
  const modal = document.getElementById('version-download-modal');
  if (!(modal instanceof HTMLElement)) return null;
  if (modal.dataset.bound === '1') return modal;
  modal.dataset.bound = '1';

  const retryBtn = document.getElementById('version-download-retry');
  if (retryBtn instanceof HTMLButtonElement) {
    retryBtn.addEventListener('click', () => {
      startVersionDownloadWithFallback(
        versionDownloadSelectedUrl,
        versionDownloadSelectedSource
      ).catch((error) => {
        versionDownloadInProgress = false;
        showToast(`重试更新失败：${String(error?.message || error || '未知错误')}`, 'error', 3200);
      });
    });
  }
  const openExtensionsBtn = document.getElementById('version-download-open-extensions');
  if (openExtensionsBtn instanceof HTMLButtonElement) {
    openExtensionsBtn.addEventListener('click', async () => {
      const tab = await chrome.tabs.create({ url: 'about:extensions' });
      await chrome.runtime.sendMessage({ type: 'GROUP_BJTU_OPENED_TAB', tabId: tab?.id }).catch(() => null);
    });
  }
  const closeDownloadBtn = document.getElementById('version-download-close');
  if (closeDownloadBtn instanceof HTMLButtonElement) {
    closeDownloadBtn.addEventListener('click', () => {
      if (modal.dataset.locked === '1') return;
      if (modal.dataset.readOnly === '1' && observedBackgroundInstall) observedBackgroundInstall.dismissed = true;
      if (modal.classList.contains('version-download-floating')) versionDownloadMinimized = true;
      cancelVersionRefreshCountdown();
      modal.style.display = 'none';
    });
  }
  const refreshBtn = document.getElementById('version-download-refresh');
  if (refreshBtn instanceof HTMLButtonElement) {
    refreshBtn.addEventListener('click', () => {
      if (modal.dataset.pendingBackgroundReload === '1') {
        void chrome.runtime.sendMessage({type:'BJTU_UPDATER_RELOAD'}).catch(console.warn);
        return;
      }
      if (typeof versionRefreshCountdownAction === 'function') {
        versionRefreshCountdownAction();
        return;
      }
      removeAutoUpdateQueryParameter();
      location.reload();
    });
  }
  const minBtn = document.getElementById('version-download-minimize');
  if (minBtn instanceof HTMLButtonElement) {
    minBtn.addEventListener('click', () => {
      if (versionDownloadPhase !== 'downloading') return;
      versionDownloadMinimized = true;
      modal.style.display = 'none';
      showToast('已最小化，后台静默下载中…', 'info', 1400);
    });
  }
  modal.addEventListener('mousedown', (e) => {
    modal.dataset.mdownMask = e.target === modal ? '1' : '0';
  });
  modal.addEventListener('mouseup', (e) => {
    if (e.target === modal && modal.dataset.mdownMask === '1') {
      if (modal.dataset.locked !== '1') {
        if (versionDownloadPhase === 'finished' || versionDownloadPhase === 'failed') {
          cancelVersionRefreshCountdown();
          modal.style.display = 'none';
        } else if (versionDownloadPhase === 'downloading') {
          versionDownloadMinimized = true;
          modal.style.display = 'none';
          showToast('已最小化，后台静默下载中…', 'info', 1400);
        }
      }
    }
    delete modal.dataset.mdownMask;
  });
  return modal;
}

function setVersionDownloadRetryVisible(visible) {
  const actions = document.getElementById('version-download-actions');
  const retryButton = document.getElementById('version-download-retry');
  if (retryButton instanceof HTMLElement) retryButton.style.display = visible ? '' : 'none';
  if (actions instanceof HTMLElement) {
    actions.style.display = visible ? 'flex' : 'none';
  }
}

function renderVersionDownloadBodyHtml(bodyText) {
  const safe = escapeVersionHtml(String(bodyText || ''));
  const linkLabel = 'about:extensions';
  const linkHtml = '<span style="color:#0f766e; font-weight:700;">about:extensions</span>';
  let html = safe.replaceAll(escapeVersionHtml(linkLabel), linkHtml);
  const boldLabel = '**重新加载**';
  html = html.replaceAll(escapeVersionHtml(boldLabel), '<b>重新加载</b>');
  return html.replace(/\r?\n/g, '<br>');
}

function setVersionDownloadProgressUi({
  visible = true,
  status = '下载中…',
  title = '正在下载',
  body = '请稍候，正在下载更新文件…',
  phase = 'downloading',
  readOnly = false,
  floating = false
} = {}) {
  const modal = ensureVersionDownloadModal();
  if (!modal) return;
  modal.classList.toggle('version-download-floating', floating);
  modal.dataset.readOnly = readOnly ? '1' : '0';
  delete modal.dataset.pendingBackgroundReload;
  versionDownloadPhase = String(phase || 'downloading').trim() || 'downloading';
  if (!readOnly && versionDownloadInProgress) reportVersionIconProgress({status:!visible || ['finished','failed'].includes(phase)?'complete':phase==='extracting'?'installing':'downloading'});
  syncVersionNoticeDownloadButton();
  const forceShow = phase !== 'downloading';
  const shouldShow = visible && (!versionDownloadMinimized || (!floating && forceShow));
  modal.style.display = shouldShow ? 'flex' : 'none';
  if (forceShow && !floating) versionDownloadMinimized = false;
  setVersionDownloadRetryVisible(false);
  if (!visible) return;

  const titleEl = document.getElementById('version-download-title');
  const bodyEl = document.getElementById('version-download-body');
  const statusEl = document.getElementById('version-download-status');
  const minBtn = document.getElementById('version-download-minimize');
  const openExtensionsBtn = document.getElementById('version-download-open-extensions');
  const refreshBtn = document.getElementById('version-download-refresh');
  const closeBtn = document.getElementById('version-download-close');

  if (readOnly || floating || phase === 'downloading' || phase === 'failed') modal.dataset.locked = '0';

  if (minBtn instanceof HTMLButtonElement) {
    minBtn.style.display = !readOnly && !floating && versionDownloadPhase === 'downloading' ? 'inline-block' : 'none';
  }
  if (phase !== 'finished' || readOnly) {
    if (openExtensionsBtn instanceof HTMLElement) openExtensionsBtn.style.display = 'none';
    if (refreshBtn instanceof HTMLElement) refreshBtn.style.display = 'none';
    if (closeBtn instanceof HTMLElement) closeBtn.style.display = 'none';
  }
  if ((readOnly || floating || phase === 'failed') && closeBtn instanceof HTMLElement) closeBtn.style.display = '';
  if (phase === 'finished' || phase === 'failed') setVersionDownloadBar({ visible: false });

  if (titleEl) titleEl.textContent = versionDownloadSelectedSource === 'history' && title === '正在下载更新压缩包'
    ? '正在下载压缩包' : String(title || '正在下载');
  if (bodyEl) bodyEl.innerHTML = renderVersionDownloadBodyHtml(body || '请稍候，正在下载更新文件…');
  if (statusEl) {
    statusEl.replaceChildren();
    delete statusEl.dataset.transfer;
    delete statusEl.dataset.loaded;
    delete statusEl.dataset.total;
    delete statusEl.dataset.speed;
    delete statusEl.dataset.eta;
    delete statusEl.dataset.percent;
    const message = phase === 'finished' && !floating ? '' : String(status);
    if (message) {
      const messageEl = document.createElement('span');
      messageEl.className = 'version-download-status-message';
      messageEl.textContent = message;
      statusEl.appendChild(messageEl);
    }
  }
}

function setVersionDownloadBar({ visible = true, percent = 0, indeterminate = false } = {}) {
  const container = document.getElementById('version-download-progress');
  const bar = document.getElementById('version-download-progress-bar');
  if (!(container instanceof HTMLElement) || !(bar instanceof HTMLElement)) return;
  container.style.display = visible ? '' : 'none';
  container.classList.toggle('indeterminate', visible && indeterminate);
  if (!visible) return;
  if (indeterminate) {
    container.removeAttribute('aria-valuenow');
    return;
  }
  const normalizedPercent = Math.max(0, Math.min(100, Number(percent) || 0));
  bar.style.width = `${normalizedPercent}%`;
  container.setAttribute('aria-valuenow', String(Math.round(normalizedPercent)));
}

const backgroundModuleSelectionInFlight = new Set();
let activeBackgroundModuleSelectionRequestId = '';

window.addEventListener('pagehide', () => {
  const requestId = activeBackgroundModuleSelectionRequestId;
  if (!requestId) return;
  activeBackgroundModuleSelectionRequestId = '';
  chrome.runtime.sendMessage({
    type: 'BACKGROUND_UPDATE_MODULE_SELECTION',
    payload: {
      requestId,
      ownerId: VERSION_FOREGROUND_SESSION_ID,
      useDefault: true
    }
  }).catch(() => {});
});

window.addEventListener('pagehide', () => {
  if (!versionForegroundDownloadRunning) return;
  versionForegroundDownloadRunning = false;
  const closeProgressWindow = globalThis.BjtuUpdateFileSystem?.closeArchiveProgressWindow;
  if (typeof closeProgressWindow === 'function') {
    void Promise.resolve(closeProgressWindow()).catch(() => {});
    return;
  }
  try {
    void chrome.runtime.sendMessage({ type: 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE' }).catch(() => {});
  } catch {}
});

async function handleBackgroundModuleSelection(status) {
  const requestId = String(status?.requestId || '');
  if (!requestId || backgroundModuleSelectionInFlight.has(requestId)) return;
  backgroundModuleSelectionInFlight.add(requestId);
  activeBackgroundModuleSelectionRequestId = requestId;
  try {
    versionDownloadInProgress = true;
    const selected = await presentUpdateModuleChoices(status.choices, {
      autoConfirm: true,
      requireConfirmationUi: true
    });
    const response = await chrome.runtime.sendMessage({
      type: 'BACKGROUND_UPDATE_MODULE_SELECTION',
      payload: { requestId, ownerId: VERSION_FOREGROUND_SESSION_ID, selected: [...selected] }
    });
    if (!response?.ok) throw new Error('后台更新任务已失效，请重新开始更新');
  } catch (error) {
    await chrome.runtime.sendMessage({
      type: 'BACKGROUND_UPDATE_MODULE_SELECTION',
      payload: {
        requestId,
        ownerId: VERSION_FOREGROUND_SESSION_ID,
        cancelled: true,
        error: String(error?.message || error)
      }
    }).catch(() => {});
    versionDownloadInProgress = false;
    syncVersionNoticeDownloadButton();
    setVersionDownloadProgressUi({
      visible: true,
      status: `更新失败：${String(error?.message || error)}`,
      title: '提交模块选择失败',
      body: '未清空或写入扩展目录，请重新开始更新。',
      phase: 'failed',
      floating: true
    });
    setVersionDownloadRetryVisible(true);
  } finally {
    if (activeBackgroundModuleSelectionRequestId === requestId) {
      activeBackgroundModuleSelectionRequestId = '';
    }
    backgroundModuleSelectionInFlight.delete(requestId);
  }
}

function renderBackgroundCleanInstallStatus(status, {readOnly = false} = {}) {
  if (status?.automatic) return;
  if ((!status?.manual && !status?.clean) || (!readOnly && status.ownerId !== VERSION_FOREGROUND_SESSION_ID)) return;
  const state = String(status.status || '');
  if (!['downloading', 'selecting-modules', 'installing', 'complete', 'awaiting-reload', 'reloading', 'error'].includes(state)) return;
  const show = (options) => setVersionDownloadProgressUi({ ...options, readOnly, floating: true });
  if (state === 'downloading') {
    if (!readOnly) versionDownloadInProgress = true;
    const loaded = Math.max(0, Number(status.loaded) || 0);
    const total = Math.max(0, Number(status.total) || 0);
    const percent = total > 0
      ? Math.max(0, Math.min(100, Number(status.percent) || loaded * 100 / total))
      : null;
    show({
      visible: true,
      status: total > 0
        ? `${Math.floor(percent)}% · ${formatDownloadBytes(loaded)} / ${formatDownloadBytes(total)}`
        : (loaded > 0 ? `已下载 ${formatDownloadBytes(loaded)}` : '正在连接下载源…'),
      title: '正在后台下载更新压缩包',
      body: '更新正在后台进行；当前页面仅显示进度。',
      phase: 'downloading'
    });
    setVersionDownloadBar({ visible: true, percent: percent || 0, indeterminate: percent === null });
    if (loaded || total) setVersionDownloadTransferStatus({
      loaded,
      total,
      speed: Math.max(0, Number(status.speed) || 0),
      eta: total > loaded && Number(status.speed) > 0 ? (total - loaded) / Number(status.speed) : null,
      percent
    });
    return;
  }
  if (state === 'selecting-modules') {
    if (readOnly) {
      show({
        status: '等待在发起更新的页面确认模块…',
        title: '正在后台进行全新安装',
        body: '此页面仅显示进度，不能提交模块选择。',
        phase: 'extracting'
      });
      setVersionDownloadBar({ visible: false });
    } else {
      void handleBackgroundModuleSelection(status);
    }
    return;
  }
  if (state === 'installing') {
    if (!readOnly) versionDownloadInProgress = true;
    const completed = Math.max(0, Number(status.completed) || 0);
    const total = Math.max(0, Number(status.total) || 0);
    const totalBytes = Math.max(0, Number(status.totalBytes) || 0);
    const completedBytes = Math.min(totalBytes, Math.max(0, Number(status.completedBytes) || 0));
    const percent = totalBytes > 0 ? completedBytes * 100 / totalBytes : (total > 0 && completed >= total ? 100 : 0);
    show({
      visible: true,
      status: status.clearing ? '正在清理扩展安装目录…' : `正在写入 ${completed} / ${total}`,
      title: status.clean ? '正在后台进行全新安装' : '正在后台覆盖更新',
      body: '扩展目录已交由后台更新任务处理，请勿关闭浏览器。',
      phase: 'extracting'
    });
    setVersionDownloadBar({ visible: true, percent, indeterminate: status.clearing === true || total <= 0 });
    if (!status.clearing) {
      const statusEl = document.getElementById('version-download-status');
      if (statusEl) statusEl.insertAdjacentHTML('beforeend', `<span class="version-download-size-pair"><span class="file-size-emphasis" data-file-size-bytes="${completedBytes}" style="${buildVersionDownloadEmphasisStyle(completedBytes)}">${escapeVersionHtml(formatDownloadBytes(completedBytes))}</span><span class="version-download-status-separator">/</span><span class="file-size-emphasis" data-file-size-bytes="${totalBytes}" style="${buildVersionDownloadEmphasisStyle(totalBytes)}">${escapeVersionHtml(formatDownloadBytes(totalBytes))}</span></span>`);
    }
    return;
  }
  if (state === 'reloading') {
    show({
      visible: true,
      status: '正在重新加载扩展…',
      title: '全新安装已完成',
      body: `后台已写入 ${Math.max(0, Number(status.fileCount) || 0)} 个文件。`,
      phase: 'finished'
    });
    return;
  }
  if (state === 'complete') {
    if (readOnly) {
      show({
        title: '全新安装已完成',
        body: `后台已写入 ${Math.max(0, Number(status.fileCount) || 0)} 个文件。`,
        status: '',
        phase: 'finished'
      });
      return;
    }
    versionDownloadInProgress = false;
    syncVersionNoticeDownloadButton();
    setVersionDownloadCompletionUi({
      reloadRequired: false,
      fileCount: status.fileCount,
      displayVersion: status.name || status.ver,
      floating: true
    });
    return;
  }
  if (!readOnly) {
    versionDownloadInProgress = false;
    syncVersionNoticeDownloadButton();
  }
  const message = String(status.error || '后台更新失败');
  show({
    visible: true,
    status: `更新失败：${message}`,
    title: '全新安装失败',
    body: '后台更新任务未能完成，请检查安装目录权限和网络连接后重试。',
    phase: 'failed'
  });
  if (!readOnly) setVersionDownloadRetryVisible(true);
}

let observedBackgroundInstall;
let backgroundInstallStatusChanged = false;

function renderObservedBackgroundInstall(status) {
  if (status?.automatic) return;
  if (observedBackgroundInstall && !status?.ownerId &&
      ['latest','optional-update-available','directory-required','complete'].includes(status?.status)) {
    const modal = document.getElementById('version-download-modal');
    if (modal?.dataset.readOnly === '1') modal.style.display = 'none';
    observedBackgroundInstall = null;
    return;
  }
  if ((!status?.manual && !status?.clean) || status.ownerId === VERSION_FOREGROUND_SESSION_ID || !status.ownerId || versionDownloadInProgress) return;
  const active = ['downloading', 'selecting-modules', 'installing', 'reloading'].includes(status.status);
  if (observedBackgroundInstall?.ownerId !== status.ownerId) {
    if (!active && status.status !== 'awaiting-reload') return;
    observedBackgroundInstall = { ownerId: status.ownerId, dismissed: true };
    versionDownloadMinimized = false;
    setVersionDownloadReleaseNotes('');
    resetVersionUpdateFileTree();
  }
  observedBackgroundInstall.status = status;
  if (!observedBackgroundInstall.dismissed) renderBackgroundCleanInstallStatus(status, { readOnly: true });
  if (!active && status.status !== 'awaiting-reload') observedBackgroundInstall = null;
}

BjtuUpdateState.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[VERSION_BACKGROUND_UPDATE_STATUS_KEY]) return;
  backgroundInstallStatusChanged = true;
  const status = changes[VERSION_BACKGROUND_UPDATE_STATUS_KEY].newValue;
  renderBackgroundCleanInstallStatus(status);
  renderObservedBackgroundInstall(status);
});

function setVersionDownloadReleaseNotes(markdownText = '', releaseNotes = []) {
  const container = document.getElementById('version-download-release-notes');
  const body = document.getElementById('version-download-release-notes-body');
  if (!(container instanceof HTMLElement) || !(body instanceof HTMLElement)) return;
  const notes = String(markdownText || '').trim();
  container.style.display = notes ? '' : 'none';
  body.innerHTML = notes ? renderVersionReleaseNotes(releaseNotes, notes) : '';
}


function setVersionDownloadCompletionUi({ reloadRequired, fileCount, displayVersion, floating = false } = {}) {
  const { version: versionButtonLatestVersion, name: versionButtonLatestDisplayVersion,
    force: versionButtonLatestForce } = getVersionDownloadRelease();
  const modal = ensureVersionDownloadModal();
  if (!modal) return;
  const writtenFileCount = Math.max(0, Number(fileCount) || 0);
  const reloadBody = writtenFileCount > 0
    ? `已覆盖写入 ${writtenFileCount} 个文件。必须到「扩展管理」页面**重新加载**扩展。`
    : '必须到「扩展管理」页面**重新加载**扩展。';
  modal.dataset.locked = reloadRequired && versionButtonLatestForce ? '1' : '0';
  setVersionDownloadProgressUi({
    visible: true,
    status: '已完成',
    title: reloadRequired ? '更新文件已覆盖解压' : '更新已完成，刷新页面生效',
    body: reloadRequired
      ? reloadBody
      : `已更新到 ${String(displayVersion || versionButtonLatestDisplayVersion || versionButtonLatestVersion)}，刷新页面后生效。`,
    phase: 'finished',
    floating
  });
  const retryBtn = document.getElementById('version-download-retry');
  const openExtensionsBtn = document.getElementById('version-download-open-extensions');
  const refreshBtn = document.getElementById('version-download-refresh');
  const closeBtn = document.getElementById('version-download-close');
  const actions = document.getElementById('version-download-actions');
  if (retryBtn instanceof HTMLElement) retryBtn.style.display = 'none';
  if (openExtensionsBtn instanceof HTMLElement) openExtensionsBtn.style.display = reloadRequired ? '' : 'none';
  if (refreshBtn instanceof HTMLElement) refreshBtn.style.display = reloadRequired ? 'none' : '';
  if (closeBtn instanceof HTMLElement) closeBtn.style.display = reloadRequired ? 'none' : '';
  if (actions instanceof HTMLElement) actions.style.display = 'flex';
  if (reloadRequired) cancelVersionRefreshCountdown();
  else startVersionRefreshCountdown();
}

function showVersionReloadMismatchUi(localVersion, sourceVersion) {
  const modal = ensureVersionDownloadModal();
  if (!modal) return;
  modal.dataset.locked = '0';
  setVersionDownloadReleaseNotes('');
  setVersionDownloadProgressUi({
    visible: true,
    status: '',
    title: '已重新加载扩展',
    body: `当前本地扩展版本号为：${normalizeVersionText(localVersion)}，更新源中为：${normalizeVersionText(sourceVersion)}。请稍后重新更新，或联系开发者询问详情。`,
    phase: 'finished'
  });
  const retryBtn = document.getElementById('version-download-retry');
  const openExtensionsBtn = document.getElementById('version-download-open-extensions');
  const refreshBtn = document.getElementById('version-download-refresh');
  const closeBtn = document.getElementById('version-download-close');
  const actions = document.getElementById('version-download-actions');
  if (retryBtn instanceof HTMLElement) retryBtn.style.display = 'none';
  if (openExtensionsBtn instanceof HTMLElement) openExtensionsBtn.style.display = 'none';
  if (refreshBtn instanceof HTMLElement) refreshBtn.style.display = 'none';
  if (closeBtn instanceof HTMLElement) closeBtn.style.display = '';
  if (actions instanceof HTMLElement) actions.style.display = 'flex';
  cancelVersionRefreshCountdown();
}

async function scheduleAutomaticExtensionReload({ fileCount, displayVersion } = {}) {
  const { version: versionButtonLatestVersion, name: versionButtonLatestDisplayVersion } = getVersionDownloadRelease();
  const writtenFileCount = Math.max(0, Number(fileCount) || 0);
  await setUpdateLocal(VERSION_AUTO_RELOAD_HANDOFF_KEY, {
    ver: versionButtonLatestVersion,
    name: String(displayVersion || versionButtonLatestDisplayVersion || versionButtonLatestVersion),
    fileCount: writtenFileCount,
    requestedAt: Date.now()
  });
  removeAutoUpdateQueryParameter();
  const modal = ensureVersionDownloadModal();
  if (modal) modal.dataset.locked = '1';
  setVersionDownloadProgressUi({
    visible: true,
    status: '将在 2 秒后重新加载扩展…',
    title: '更新文件已覆盖解压',
    body: writtenFileCount > 0
      ? `已覆盖写入 ${writtenFileCount} 个文件。`
      : '更新文件已写入。',
    phase: 'finished'
  });
  const actions = document.getElementById('version-download-actions');
  const retryBtn = document.getElementById('version-download-retry');
  const openExtensionsBtn = document.getElementById('version-download-open-extensions');
  const refreshBtn = document.getElementById('version-download-refresh');
  const closeBtn = document.getElementById('version-download-close');
  if (actions instanceof HTMLElement) actions.style.display = 'flex';
  if (retryBtn instanceof HTMLElement) retryBtn.style.display = 'none';
  if (openExtensionsBtn instanceof HTMLElement) openExtensionsBtn.style.display = 'none';
  if (refreshBtn instanceof HTMLElement) refreshBtn.style.display = '';
  if (closeBtn instanceof HTMLElement) closeBtn.style.display = 'none';
  startVersionRefreshCountdown({
    reloadExtension: true,
    onReloadError: (error) => {
      setUpdateLocal(VERSION_AUTO_RELOAD_HANDOFF_KEY, null).catch(() => {});
      setVersionDownloadCompletionUi({ reloadRequired: true, fileCount: writtenFileCount, displayVersion });
      showUpdateDownloadCompleteNotification();
      showToast(`自动重新加载扩展失败：${String(error?.message || error || '未知错误')}`, 'error', 4000);
    }
  });
}

function parseUpdateSourceTime(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(raw)) {
    return raw.replace(/\s+/, 'T') + '+08:00';
  }
  return raw;
}

function formatDownloadBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildVersionDownloadEmphasisStyle(bytes) {
  return globalThis.BjtuFileSizeEmphasis.buildBytesStyle(bytes);
}

function formatVersionDownloadEta(seconds) {
  const totalSeconds = Math.max(0, Math.ceil(Number(seconds) || 0));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const remainder = totalSeconds % 60;
  if (minutes < 60) return `${minutes} 分 ${remainder} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

function setVersionDownloadTransferStatus({ loaded = 0, total = 0, speed = 0, eta = null, percent = null } = {}) {
  if(versionDownloadInProgress)reportVersionIconProgress(versionDownloadPhase==='extracting'
    ? {status:'installing',completedBytes:loaded,totalBytes:total}
    : {status:'downloading',loaded,total});
  const statusEl = document.getElementById('version-download-status');
  if (!(statusEl instanceof HTMLElement)) return;
  const loadedBytes = Math.max(0, Number(loaded) || 0);
  const totalBytes = Math.max(0, Number(total) || 0);
  const speedBytes = Math.max(0, Number(speed) || 0);
  const etaSeconds = totalBytes > 0 && eta != null && Number.isFinite(Number(eta)) && Number(eta) >= 0 ? Number(eta) : null;
  const explicitPercent = percent !== null && percent !== undefined && Number.isFinite(Number(percent))
    ? Number(percent)
    : null;
  const progressPercent = explicitPercent !== null
    ? Math.max(0, Math.min(100, explicitPercent))
    : (totalBytes > 0 ? Math.min(100, loadedBytes / totalBytes * 100) : null);
  const sizePart = totalBytes > 0
    ? `<span class="version-download-size-pair"><span style="${buildVersionDownloadEmphasisStyle(loadedBytes)}">${escapeVersionHtml(formatDownloadBytes(loadedBytes))}</span><span class="version-download-status-separator">/</span><span style="${buildVersionDownloadEmphasisStyle(totalBytes)}">${escapeVersionHtml(formatDownloadBytes(totalBytes))}</span></span>`
    : `<span style="${buildVersionDownloadEmphasisStyle(loadedBytes)}">${escapeVersionHtml(formatDownloadBytes(loadedBytes))}</span>`;
  const percentPart = progressPercent !== null
    ? `<span class="version-download-percent">${Math.round(progressPercent)}%</span>`
    : '';
  const speedPart = `<span style="${buildVersionDownloadEmphasisStyle(speedBytes)}">${escapeVersionHtml(formatDownloadBytes(speedBytes))}/s</span>`;
  const etaText = etaSeconds !== null
    ? `剩余: ${formatVersionDownloadEta(etaSeconds)}`
    : '剩余: 计算中…';
  statusEl.innerHTML = `${sizePart}${percentPart}${speedPart}<span class="version-download-eta">${escapeVersionHtml(etaText)}</span>`;
  statusEl.dataset.transfer = '1';
  statusEl.dataset.loaded = String(loadedBytes);
  statusEl.dataset.total = String(totalBytes);
  statusEl.dataset.speed = String(speedBytes);
  statusEl.dataset.eta = etaSeconds === null ? '' : String(etaSeconds);
  statusEl.dataset.percent = explicitPercent === null ? '' : String(explicitPercent);
}

function resetVersionUpdateFileTree() {
  if (versionUpdateFileTreeFrame) cancelAnimationFrame(versionUpdateFileTreeFrame);
  versionUpdateFileTreeFrame = 0;
  versionUpdateDirtyFiles.clear();
  versionUpdateDirtyDirectories.clear();
  versionUpdateDirtyLists.clear();
  versionUpdateFileTreeRows = new Map();
  const wrapper = document.getElementById('version-update-files');
  const summary = document.getElementById('version-update-file-summary');
  const tree = document.getElementById('version-update-file-tree');
  if (wrapper instanceof HTMLElement) wrapper.style.display = 'none';
  if (summary instanceof HTMLElement) {
    summary.textContent = '';
  }
  if (tree instanceof HTMLElement) {
    tree.replaceChildren();
  }
}

function createVersionUpdateTreeRow(name, { directory = false, size = 0 } = {}) {
  const row = document.createElement('div');
  row.className = 'version-update-tree-row';
  const state = document.createElement('span');
  state.className = 'version-update-tree-state';
  state.textContent = directory ? '▾' : VERSION_UPDATE_FILE_STATE.pending.symbol;
  const label = document.createElement('span');
  label.className = 'version-update-tree-name';
  label.textContent = name;
  row.append(state, label);
  if (!directory) {
    const stateLabel = document.createElement('span');
    stateLabel.className = 'version-update-tree-state-label';
    stateLabel.textContent = VERSION_UPDATE_FILE_STATE.pending.label;
    const sizeEl = document.createElement('span');
    sizeEl.className = 'version-update-tree-size';
    sizeEl.textContent = formatDownloadBytes(size);
    row.append(stateLabel, sizeEl);
  }
  return row;
}

function renderVersionUpdateFileTree(files) {
  const wrapper = document.getElementById('version-update-files');
  const tree = document.getElementById('version-update-file-tree');
  const summary = document.getElementById('version-update-file-summary');
  if (!(wrapper instanceof HTMLElement) || !(tree instanceof HTMLElement) || !(summary instanceof HTMLElement)) return;
  resetVersionUpdateFileTree();
  const rootList = document.createElement('ul');
  rootList.versionTreeList = { skipped: 0, toggle: null, directory: null };
  const directories = new Map([['', rootList]]);

  files.forEach((item) => {
    const path = String(item?.path || '').replace(/\\/g, '/');
    const parts = path.split('/').filter(Boolean);
    if (!parts.length) return;
    let parentPath = '';
    let parentList = rootList;
    const ancestors = [];
    parts.slice(0, -1).forEach((part) => {
      const directoryPath = parentPath ? `${parentPath}/${part}` : part;
      let childList = directories.get(directoryPath);
      if (!childList) {
        const directoryItem = document.createElement('li');
        directoryItem.className = 'version-update-tree-directory';
        directoryItem.appendChild(createVersionUpdateTreeRow(part, { directory: true }));
        childList = document.createElement('ul');
        directoryItem.appendChild(childList);
        const directoryRow = directoryItem.firstElementChild;
        const directory = {
          item: directoryItem, row: directoryRow, list: childList,
          symbol: directoryRow.firstElementChild,
          total: 0, skipped: 0, changed: 0, userExpanded: undefined
        };
        childList.versionTreeList = { skipped: 0, toggle: null, directory };
        directoryRow.tabIndex = 0;
        directoryRow.setAttribute('role', 'button');
        directoryRow.setAttribute('aria-expanded', 'true');
        const toggle = () => {
          childList.hidden = !childList.hidden;
          directory.userExpanded = !childList.hidden;
          if (!childList.hidden && directory.skipped === directory.total) {
            childList.dataset.showSkipped = 'true';
            updateVersionSkippedFileToggle(childList);
          }
          directoryRow.setAttribute('aria-expanded', String(!childList.hidden));
          directory.symbol.textContent = childList.hidden ? '▸' : '▾';
          for (const child of childList.children) {
            if (child.versionTreeFile) updateVersionUpdateTreeFile(child);
          }
        };
        directoryRow.addEventListener('click', toggle);
        directoryRow.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          toggle();
        });
        parentList.appendChild(directoryItem);
        directories.set(directoryPath, childList);
      }
      parentPath = directoryPath;
      parentList = childList;
      childList.versionTreeList.directory.total += 1;
      ancestors.push(childList.versionTreeList.directory);
    });

    const fileItem = document.createElement('li');
    fileItem.className = 'version-update-tree-file';
    fileItem.dataset.state = 'pending';
    fileItem.title = VERSION_UPDATE_FILE_STATE.pending.label;
    fileItem.appendChild(createVersionUpdateTreeRow(parts.at(-1), {
      size: Math.max(0, Number(item?.entry?.uncompressedSize) || 0)
    }));
    fileItem.versionTreeFile = {
      state: 'pending', list: parentList, ancestors,
      symbol: fileItem.firstElementChild.children[0],
      label: fileItem.firstElementChild.children[2]
    };
    parentList.appendChild(fileItem);
    versionUpdateFileTreeRows.set(path, fileItem);
  });

  tree.appendChild(rootList);
  summary.textContent = `已完成 0 / ${files.length}`;
  wrapper.style.display = '';
}

function updateVersionSkippedFileToggle(list) {
  const count = list.versionTreeList.skipped;
  let toggle = list.versionTreeList.toggle;
  if (!count && !toggle) return;
  if (!toggle) {
    toggle = document.createElement('li');
    toggle.className = 'version-update-tree-skipped-toggle';
    list.versionTreeList.toggle = toggle;
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () => {
      list.dataset.showSkipped = String(list.dataset.showSkipped !== 'true');
      updateVersionSkippedFileToggle(list);
      for (const child of list.children) {
        if (child.versionTreeFile) updateVersionUpdateTreeFile(child);
      }
    });
    toggle.appendChild(button);
    list.appendChild(toggle);
  }
  toggle.hidden = count === 0;
  const expanded = list.dataset.showSkipped === 'true';
  const button = toggle.firstElementChild;
  button.textContent = `${expanded ? '▾' : '▸'} 未更改，已跳过（${count} 个文件）`;
  button.setAttribute('aria-expanded', String(expanded));
}

function updateVersionUpdateTreeFile(row) {
  const file = row.versionTreeFile;
  const state = file.state;
  const visible = state === 'skipped'
    ? file.list.dataset.showSkipped === 'true'
    : true;
  if (row.hidden === visible) row.hidden = !visible;
  if (!visible) return;
  const config = VERSION_UPDATE_FILE_STATE[state] || VERSION_UPDATE_FILE_STATE.pending;
  row.dataset.state = state;
  row.title = config.label;
  file.symbol.textContent = config.symbol;
  file.symbol.title = config.label;
  file.label.textContent = config.label;
}

function flushVersionUpdateFileTree() {
  if (versionUpdateFileTreeFrame) cancelAnimationFrame(versionUpdateFileTreeFrame);
  versionUpdateFileTreeFrame = 0;
  for (const directory of versionUpdateDirtyDirectories) {
    const expanded = directory.userExpanded ?? directory.skipped !== directory.total;
    if (directory.list.hidden === expanded) directory.list.hidden = !expanded;
    const ariaExpanded = String(expanded);
    if (directory.row.getAttribute('aria-expanded') !== ariaExpanded) {
      directory.row.setAttribute('aria-expanded', ariaExpanded);
      directory.symbol.textContent = expanded ? '▾' : '▸';
    }
    const state = directory.skipped === directory.total ? 'skipped' : '';
    if (directory.item.dataset.state !== state) {
      directory.item.dataset.state = state;
      directory.item.title = state ? VERSION_UPDATE_FILE_STATE.skipped.label : '';
    }
  }
  for (const list of versionUpdateDirtyLists) updateVersionSkippedFileToggle(list);
  for (const row of versionUpdateDirtyFiles) updateVersionUpdateTreeFile(row);
  versionUpdateDirtyDirectories.clear();
  versionUpdateDirtyLists.clear();
  versionUpdateDirtyFiles.clear();
}

function setVersionUpdateFileState(path, state) {
  const normalizedPath = String(path || '').replace(/\\/g, '/');
  const row = versionUpdateFileTreeRows.get(normalizedPath);
  if (!(row instanceof HTMLElement)) return;
  const file = row.versionTreeFile;
  const skippedDelta = Number(state === 'skipped') - Number(file.state === 'skipped');
  const changedDelta = Number(state === 'done' || state === 'failed') - Number(file.state === 'done' || file.state === 'failed');
  file.state = state;
  if (skippedDelta || changedDelta) {
    file.list.versionTreeList.skipped += skippedDelta;
    if (skippedDelta) versionUpdateDirtyLists.add(file.list);
    for (const directory of file.ancestors) {
      directory.skipped += skippedDelta;
      directory.changed += changedDelta;
      versionUpdateDirtyDirectories.add(directory);
    }
  }
  if (!row.hidden || changedDelta || file.list.versionTreeList.directory?.userExpanded) versionUpdateDirtyFiles.add(row);
  if (!versionUpdateFileTreeFrame) versionUpdateFileTreeFrame = requestAnimationFrame(flushVersionUpdateFileTree);
}

function setVersionUpdateFileSummary({ completed = 0, total = 0, path = '', state = '' } = {}) {
  const summary = document.getElementById('version-update-file-summary');
  if (!(summary instanceof HTMLElement)) return;
  const config = VERSION_UPDATE_FILE_STATE[state];
  const current = path && config ? ` · ${config.label}：${path}` : '';
  summary.textContent = `已完成 ${completed} / ${total}${current}`;
}

window.addEventListener('bjtu-theme-change', () => {
  const statusEl = document.getElementById('version-download-status');
  if (!(statusEl instanceof HTMLElement) || statusEl.dataset.transfer !== '1') return;
  setVersionDownloadTransferStatus({
    loaded: Number(statusEl.dataset.loaded || 0),
    total: Number(statusEl.dataset.total || 0),
    speed: Number(statusEl.dataset.speed || 0),
    eta: statusEl.dataset.eta === '' ? null : Number(statusEl.dataset.eta),
    percent: statusEl.dataset.percent === '' ? null : Number(statusEl.dataset.percent)
  });
});

async function readShortPlainTextResponse(response, maxBytes = 2048) {
  const contentType = String(response?.headers?.get?.('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType && contentType !== 'text/plain') return '';

  const declaredSize = Number(response?.headers?.get?.('content-length') || 0);
  if (declaredSize > maxBytes) return '';

  try {
    if (!response?.body?.getReader) {
      const text = String(await response.text()).trim();
      if (new TextEncoder().encode(text).byteLength > maxBytes) return '';
      return text.includes('\0') ? '' : text;
    }

    const text = (await globalThis.BjtuStreamResponse.readResponse(response, { type: 'text', maxBytes })).trim();
    return text.includes('\0') ? '' : text;
  } catch {
    return '';
  }
}

function markVersionUpdateError(error, stage) {
  const normalized = error instanceof Error ? error : new Error(String(error || '未知错误'));
  if (!normalized.updateStage) normalized.updateStage = String(stage || 'unknown');
  return normalized;
}

function getVersionUpdateFailurePresentation(error) {
  if (String(error?.message || '').includes('请将下载源切换为「开发版」')) {
    return { title: '下载更新包失败', body: String(error.message), toast: '下载失败，请将下载源切换为「开发版」后重试' };
  }
  const stage = String(error?.updateStage || '').trim();
  if (stage === 'network') {
    return {
      title: '下载更新包失败',
      body: '无法连接下载源或下载过程中网络中断，请检查网络连接后重试。',
      toast: '下载更新包失败，请检查网络连接后重试'
    };
  }
  if (stage === 'source') {
    const responseText = String(error?.sourceResponseText || '').trim();
    return {
      title: '下载更新包失败',
      body: responseText
        ? `下载源返回异常响应：\n${responseText}`
        : '下载源返回异常响应，请稍后重试或联系开发者检查下载源。',
      toast: '下载源返回异常响应，请稍后重试'
    };
  }
  if (stage === 'archive') {
    return {
      title: '解析更新包失败',
      body: '下载的更新包不完整、已损坏或格式不受支持，请重新下载。',
      toast: '更新包解析失败，请重新下载'
    };
  }
  if (stage === 'directory') {
    return {
      title: '覆盖更新文件失败',
      body: '无法写入所选扩展安装目录，请检查目录权限后重试。',
      toast: '无法写入更新目录，请检查目录权限后重试'
    };
  }
  if (stage === 'directory-state') {
    return {
      title: '更新目录已变更',
      body: '更新期间目录或文件被其他程序修改。已停止写入并废弃旧目录授权，请重新选择扩展安装目录后重试。',
      toast: '更新目录已变更，请重新选择安装目录'
    };
  }
  return {
    title: '更新失败',
    body: '更新过程中发生未知错误，请根据错误详情检查后重试。',
    toast: '更新失败，请查看错误详情后重试'
  };
}

function findZipEndOfCentralDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.byteLength - 65557);
  for (let offset = bytes.byteLength - 22; offset >= start; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  throw new Error('更新压缩包结构无效');
}

function parseZipEntries(source) {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findZipEndOfCentralDirectory(bytes);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new Error('暂不支持 ZIP64 更新包');
  }

  const decoder = new TextDecoder('utf-8');
  const entries = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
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
    if (flags & 0x1) throw new Error('更新压缩包已加密，无法解压');
    const nameStart = offset + 46;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)).replace(/\\/g, '/');
    if (localOffset + 30 > bytes.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error('更新压缩包文件记录损坏');
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > bytes.byteLength) throw new Error('更新压缩包文件数据不完整');
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      // Keep a view into the downloaded archive. Copying every compressed entry
      // retains another archive-sized allocation until extraction finishes.
      compressed: bytes.subarray(dataOffset, dataOffset + compressedSize),
      directory: name.endsWith('/')
    });
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflateZipEntry(entry) {
  if (entry.method === 0) return entry.compressed;
  if (entry.method !== 8) throw new Error(`不支持的 ZIP 压缩方式：${entry.method}`);
  if (typeof DecompressionStream !== 'function') throw new Error('当前浏览器不支持 ZIP 解压');
  const stream = new Blob([entry.compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (entry.uncompressedSize !== bytes.byteLength) throw new Error(`文件解压长度不符：${entry.name}`);
  return bytes;
}

function getZipCommonRoot(entries) {
  const names = entries.map((entry) => String(entry.name || '')).filter(Boolean);
  if (!names.length) return '';
  const first = names[0].split('/')[0];
  return first && names.every((name) => name === first || name.startsWith(first + '/')) ? first + '/' : '';
}

function normalizeUpdateEntryPath(name, commonRoot) {
  let value = String(name || '').replace(/\\/g, '/');
  if (commonRoot && value.startsWith(commonRoot)) value = value.slice(commonRoot.length);
  const parts = value.split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) return '';
  return parts.join('/');
}

async function writeBytesToVersionUpdateDirectory(bytes, relativePath) {
  const root = versionUpdateDirectoryHandle;
  return globalThis.BjtuUpdateFileSystem.writeFileIfChanged(root, relativePath, bytes);
}

async function fetchUpdateArchiveWithProgress(url) {
  const updaterSources = globalThis.BjtuUpdaterSources;
  const mode = updaterSources ? await updaterSources.getProxyMode() : 'auto';
  const releaseInfo = getVersionDownloadRelease();
  const urls = updaterSources?.resolveDownloadCandidates
    ? await updaterSources.resolveDownloadCandidates(mode, url, {
        releaseMetadata: releaseInfo?.releaseMetadata,
        githubMetadata: releaseInfo?.sourceId === 'github' ? releaseInfo.releaseMetadata : null,
        siteMetadata: releaseInfo?.sourceId === 'site' ? releaseInfo.releaseMetadata : null
      })
    : (updaterSources?.downloadCandidates
        ? updaterSources.downloadCandidates(mode, url)
        : [url]);
  resetVersionUpdateFileTree();
  setVersionDownloadBar({ visible:true, indeterminate:true });
  try {
    const result = await globalThis.BjtuUpdateFileSystem.downloadArchive(urls, releaseInfo.version, async bytes => {
      const entries = parseZipEntries(bytes);
      const root = getZipCommonRoot(entries);
      const archiveFiles = entries.filter(entry => !entry.directory)
        .map(entry => ({entry, path:normalizeUpdateEntryPath(entry.name, root)})).filter(item => item.path);
      const release = await globalThis.BjtuUpdateFileSystem.readArchiveRelease(archiveFiles, inflateZipEntry, releaseInfo);
      return {archiveFiles, release};
    },
      ({loaded, total, speed, percent}) => {
        setVersionDownloadBar({visible:true, percent:percent ?? 0, indeterminate:percent === null});
        setVersionDownloadProgressUi({
          visible:true, phase:'downloading', title:'正在下载更新压缩包',
          status:total ? Math.floor(percent) + '% · ' + formatDownloadBytes(loaded) + ' / ' + formatDownloadBytes(total)
            : '已下载 ' + formatDownloadBytes(loaded),
          body:'正在下载更新文件，下载完成后将自动覆盖解压。'
        });
        setVersionDownloadTransferStatus({loaded,total,speed,eta:total && speed ? Math.max(0,total-loaded)/speed : null});
      }, readShortPlainTextResponse);
    setVersionDownloadBar({visible:true, percent:100});
    if (result.cached) setVersionDownloadProgressUi({visible:true,status:'已读取后台下载的更新包',title:'正在准备更新',phase:'downloading'});
    versionDownloadRelease = result.value.release;
    return result.value.archiveFiles;
  } catch (error) {
    throw markVersionUpdateError(error, 'source');
  }
}

async function clearVersionUpdateDirectory() {
  const root = versionUpdateDirectoryHandle;
  if (!root) throw new Error('尚未授权更新目录');
  try {
    await validateVersionUpdateDirectory(root);
  } catch (error) {
    throw markVersionUpdateError(error, 'directory');
  }
  setVersionDownloadProgressUi({
    visible: true,
    status: '正在删除旧文件…',
    title: '正在重建更新目录',
    body: `正在删除 ${getVersionUpdateDirectoryDisplayName()} 目录中的旧文件。`,
    phase: 'extracting'
  });
  try {
    return await removeAllVersionDirectoryEntries(root, {preserveDownloads:true});
  } catch (error) {
    throw markVersionUpdateError(error, 'directory');
  }
}

async function removeAllVersionDirectoryEntries(root, {preserveDownloads = false} = {}) {
  const shouldRemove = name => !preserveDownloads || name.toLowerCase() !== 'downloads';
  const names = [];
  for await (const [name] of root.entries()) if (shouldRemove(name)) names.push(name);
  for (const name of names) {
    try {
      if(preserveDownloads)await globalThis.BjtuUpdateFileSystem.clearInstallEntry(root,name);
      else await globalThis.BjtuUpdateFileSystem.removeEntry(root, name, { recursive: true });
    } catch (error) {
      throw new Error(`无法删除扩展目录中的“${name}”：${String(error?.message || error)}`);
    }
  }
  const remaining = [];
  for await (const [name] of root.entries()) if ((!preserveDownloads||name!=='modules') && shouldRemove(name)) remaining.push(name);
  if (remaining.length) throw new Error(`扩展目录未完全清空，仍有：${remaining.join('、')}`);
  return names.length;
}

function getVersionArchiveComponent(path) {
  const normalized = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) {
    return { id: parts[0].toLowerCase(), module: false, manifest: parts[0].toLowerCase() === 'manifest.json' };
  }
  const first = parts[0].toLowerCase();
  if (VERSION_IGNORED_ARCHIVE_DIRECTORIES.has(first)) return null;
  if (first === 'modules') {
    const id = String(parts[1] || '').toLowerCase();
    return id ? { id, module: true, manifest: false } : null;
  }
  return { id: first, module: false, manifest: false };
}

function selectUpdateArchiveFiles(files) {
  return files.filter((item) => getVersionArchiveComponent(item.path));
}

function getArchiveModuleIds(files) {
  return [...new Set((files || []).map((item) => {
    const match = String(item?.path || '').match(/^modules\/([^/]+)\//i);
    return match ? String(match[1] || '').toLowerCase() : '';
  }).filter((id) => id && id !== 've'))];
}

async function getModuleDirectorySizeBytes(directoryHandle) {
  let total = 0;
  try {
    for await (const [, handle] of directoryHandle.entries()) {
      try {
        if (handle?.kind === 'file') {
          const file = await handle.getFile();
          total += Math.max(0, Number(file?.size) || 0);
        } else if (handle?.kind === 'directory') {
          total += await getModuleDirectorySizeBytes(handle);
        }
      } catch {
        // A single unreadable entry should not hide the rest of the module size.
      }
    }
  } catch {
    // Permission or handle errors degrade to the bytes collected so far.
  }
  return total;
}

async function getLocalModuleSizes(root = null, moduleIds = null) {
  const directory = root || versionUpdateDirectoryHandle || await readVersionUpdateDirectoryHandle();
  if (!directory) return {};
  const wanted = Array.isArray(moduleIds)
    ? new Set(moduleIds.map((id) => String(id || '').toLowerCase()).filter(Boolean))
    : null;
  if (wanted && !wanted.size) return {};
  let modulesDirectory;
  try {
    modulesDirectory = await directory.getDirectoryHandle('modules');
  } catch {
    return {};
  }
  const sizes = {};
  try {
    for await (const [name, handle] of modulesDirectory.entries()) {
      const id = String(name || '').toLowerCase();
      if (!id || handle?.kind !== 'directory' || (wanted && !wanted.has(id))) continue;
      sizes[id] = await getModuleDirectorySizeBytes(handle);
    }
  } catch {
    // Missing directory read permission returns whatever was readable.
  }
  return sizes;
}

async function getLocalOptionalModuleIds(root = null, { strict = false } = {}) {
  const directory = root || versionUpdateDirectoryHandle || await readVersionUpdateDirectoryHandle();
  if (!directory) {
    if (strict) throw new Error('无法读取扩展安装目录中的 modules 目录');
    return [];
  }
  let modulesDirectory;
  try {
    modulesDirectory = await directory.getDirectoryHandle('modules');
  } catch (error) {
    if (strict) throw new Error(`无法读取扩展安装目录中的 modules 目录：${String(error?.message || error)}`);
    return [];
  }
  const ids = [];
  try {
    for await (const [name, handle] of modulesDirectory.entries()) {
      const id = String(name || '').toLowerCase();
      if (handle?.kind === 'directory' && id && !VERSION_REQUIRED_MODULE_IDS.has(id) && await globalThis.BjtuUpdateFileSystem.hasModuleManifest(handle)) ids.push(id);
    }
  } catch (error) {
    if (strict) throw new Error(`无法枚举扩展安装目录中的模块：${String(error?.message || error)}`);
    return [];
  }
  return ids;
}

function getModuleDisplayName(id, archiveLabels = {}) {
  const key = String(id || '').toLowerCase();
  return String(
    archiveLabels[key]
    || globalThis.BjtuModuleRegistry?.definitions?.[key]?.label
    || globalThis.BjtuModuleRegistry?.definitions?.[key]?.name
    || key
  );
}

async function getArchiveModuleLabels(files) {
  const labels = {};
  const moduleJsonFiles = (files || []).filter((item) => /(^|\/)modules\/[^/]+\/module\.json$/i.test(String(item?.path || '')));
  for (const item of moduleJsonFiles) {
    const match = String(item.path || '').match(/^modules\/([^/]+)\/module\.json$/i);
    const id = String(match?.[1] || '').toLowerCase();
    if (!id || id === 've') continue;
    try {
      const bytes = await inflateZipEntry(item.entry);
      const data = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      const name = String(data?.name || data?.label || '').trim();
      if (name) labels[id] = name;
    } catch {
      // Broken module metadata should not hide the module itself.
    }
  }
  return labels;
}

function getArchiveModuleSize(files, moduleId) {
  const prefix = `modules/${String(moduleId || '').toLowerCase()}/`;
  return (files || []).reduce((total, item) => {
    if (!String(item?.path || '').toLowerCase().startsWith(prefix)) return total;
    return total + Math.max(0, Number(item?.entry?.uncompressedSize || 0));
  }, 0);
}

function buildModuleSizeStyle(bytes) {
  return globalThis.BjtuFileSizeEmphasis.buildBytesStyle(bytes);
}

async function rememberUpdateModuleIds(moduleIds, { markInitialized = false } = {}) {
  const stored = await BjtuUpdateState.storage.get([
    VERSION_MODULE_KNOWN_IDS_KEY,
    VERSION_MODULE_KNOWN_IDS_INITIALIZED_KEY
  ]).catch(() => ({}));
  const previous = stored?.[VERSION_MODULE_KNOWN_IDS_KEY];
  const known = new Set(Array.isArray(previous) ? previous : []);
  for (const id of await getLocalOptionalModuleIds()) known.add(id);
  for (const id of (moduleIds || [])) {
    const normalized = String(id || '').toLowerCase();
    if (normalized && !VERSION_REQUIRED_MODULE_IDS.has(normalized)) known.add(normalized);
  }
  await BjtuUpdateState.storage.set({
    [VERSION_MODULE_KNOWN_IDS_KEY]: [...known],
    [VERSION_MODULE_KNOWN_IDS_INITIALIZED_KEY]: markInitialized
      || stored?.[VERSION_MODULE_KNOWN_IDS_INITIALIZED_KEY] === true
  });
}

function appendUpdateModuleChoice(list, { id, name, moduleSize, checked, disabled }) {
  const label = document.createElement('label');
  label.style.cssText = 'display:flex;align-items:center;gap:7px;margin:0;padding:7px 8px;border:1px solid #dbe2ea;border-radius:6px;';
  if (disabled) label.style.opacity = '0.78';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.value = id;
  checkbox.checked = !!checked;
  checkbox.disabled = !!disabled;
  checkbox.style.width = 'auto';
  const nameEl = document.createElement('span');
  nameEl.textContent = name;
  const size = document.createElement('span');
  size.className = 'file-size-emphasis update-module-size';
  size.dataset.fileSizeBytes = String(moduleSize);
  size.style.cssText = buildModuleSizeStyle(moduleSize);
  size.textContent = formatDownloadBytes(moduleSize);
  label.append(checkbox, nameEl, size);
  list.appendChild(label);
}

function presentUpdateModuleChoices(choices, { autoConfirm = true, requireConfirmationUi = false } = {}) {
  const normalizedChoices = Array.isArray(choices) ? choices : [];
  return new Promise((resolve, reject) => {
    setVersionDownloadProgressUi({
      visible: true,
      status: '请选择要保留的模块',
      title: '选择更新模块',
      body: '确认后将开始清空、解压并写入更新文件。',
      phase: 'extracting',
      floating: requireConfirmationUi
    });
    const template = document.getElementById('version-module-selection-template');
    if (!(template instanceof HTMLTemplateElement)) {
      if (requireConfirmationUi) {
        reject(new Error('找不到模块选择界面'));
        return;
      }
      resolve(new Set(normalizedChoices.filter((choice) => choice?.checked).map((choice) => String(choice.id || ''))));
      return;
    }
    const fragment = template.content.cloneNode(true);
    const mask = fragment.firstElementChild;
    if (!(mask instanceof HTMLElement)) {
      if (requireConfirmationUi) {
        reject(new Error('无法创建模块选择界面'));
        return;
      }
      resolve(new Set(normalizedChoices.filter((choice) => choice?.checked).map((choice) => String(choice.id || ''))));
      return;
    }
    const list = mask.querySelector('[data-module-list]');
    const confirmButton = mask.querySelector('[data-confirm]');
    if (!(list instanceof HTMLElement) || !(confirmButton instanceof HTMLButtonElement)) {
      if (requireConfirmationUi) {
        reject(new Error('模块选择界面不完整'));
        return;
      }
      resolve(new Set(normalizedChoices.filter((choice) => choice?.checked).map((choice) => String(choice.id || ''))));
      return;
    }
    normalizedChoices.forEach((choice) => appendUpdateModuleChoice(list, choice));
    if (!autoConfirm) confirmButton.textContent = '确定';
    let autoConfirmTimer = null;
    let confirmInProgress = false;
    const cancelAutoConfirm = () => {
      if (autoConfirmTimer) {
        clearInterval(autoConfirmTimer);
        autoConfirmTimer = null;
      }
      if (confirmButton.isConnected) confirmButton.textContent = '确定';
    };
    const confirmSelection = async () => {
      if (confirmInProgress) return;
      confirmInProgress = true;
      cancelAutoConfirm();
      const selected = globalThis.BjtuModuleRegistry.syncSelection(list);
      await BjtuUpdateState.storage.set({
        [VERSION_MODULE_SELECTION_KEY]: [...selected].filter((id) => !VERSION_REQUIRED_MODULE_IDS.has(id))
      }).catch(() => {});
      mask.remove();
      resolve(selected);
    };
    mask.querySelector('[data-invert]')?.addEventListener('click', () => {
      list.querySelectorAll('input[type="checkbox"]:not(:disabled)').forEach((checkbox) => { checkbox.checked = !checkbox.checked; });
      globalThis.BjtuModuleRegistry.syncSelection(list);
      cancelAutoConfirm();
    });
    list.addEventListener('change', (event) => {
      if (event.target instanceof HTMLInputElement && event.target.matches('input[type="checkbox"]:not(:disabled)')) {
        globalThis.BjtuModuleRegistry.syncSelection(list, event.target);
        cancelAutoConfirm();
      }
    });
    confirmButton.addEventListener('click', confirmSelection);
    document.body.appendChild(mask);
    globalThis.BjtuModuleRegistry.syncSelection(list);
    if (!autoConfirm) return;
    const autoConfirmAt = Date.now() + 3000;
    autoConfirmTimer = setInterval(() => {
      if (!mask.isConnected) {
        cancelAutoConfirm();
        return;
      }
      const remainingMs = autoConfirmAt - Date.now();
      if (remainingMs <= 0) {
        clearInterval(autoConfirmTimer);
        autoConfirmTimer = null;
        void confirmSelection();
        return;
      }
      confirmButton.textContent = `确定（${Math.ceil(remainingMs / 1000)} 秒）`;
    }, 100);
  });
}

async function chooseUpdateModules(archiveFiles) {
  const packaged = getArchiveModuleIds(archiveFiles);
  const archiveLabels = await getArchiveModuleLabels(archiveFiles);
  const localIds = await getLocalOptionalModuleIds(versionUpdateDirectoryHandle, { strict: true });
  const localIdSet = new Set(localIds);
  const candidates = [...new Set([
    ...localIds,
    ...packaged
  ].filter((id) => !VERSION_REQUIRED_MODULE_IDS.has(id)))];
  if (!candidates.length) return new Set();
  const stored = await BjtuUpdateState.storage.get([
    VERSION_MODULE_KNOWN_IDS_KEY,
    VERSION_MODULE_KNOWN_IDS_INITIALIZED_KEY
  ]).catch(() => ({}));
  const previousKnown = stored?.[VERSION_MODULE_KNOWN_IDS_KEY];
  const locallyKnownIds = new Set([...Object.keys(globalThis.BjtuModuleRegistry.definitions),
    ...(Array.isArray(previousKnown) ? previousKnown : []), ...localIds]);
  const archiveNewModuleIds = new Set(packaged.filter((id) => !locallyKnownIds.has(id)));
  const initial = new Set(candidates.filter((id) => (
    localIdSet.has(id) || archiveNewModuleIds.has(id)
  )));

  const choices = [
    {
      id: 've',
      name: '智慧课程平台',
      moduleSize: getArchiveModuleSize(archiveFiles, 've'),
      checked: true,
      disabled: true
    },
    {
      id: 'updater',
      name: getModuleDisplayName('updater', archiveLabels),
      moduleSize: getArchiveModuleSize(archiveFiles, 'updater'),
      checked: true,
      disabled: true
    },
    ...candidates.map((id) => ({
      id,
      name: getModuleDisplayName(id, archiveLabels),
      moduleSize: getArchiveModuleSize(archiveFiles, id),
      checked: initial.has(id),
      disabled: false
    }))
  ];
  return presentUpdateModuleChoices(choices);
}

async function requestModuleManagementDirectory() {
  let handle = versionUpdateDirectoryHandleLoaded ? versionUpdateDirectoryHandle : await readVersionUpdateDirectoryHandle();
  if (handle && typeof handle.requestPermission === 'function') {
    const permission = await handle.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') throw new Error('未获得扩展安装目录写入权限，请重新点击后再试');
    await validateVersionUpdateDirectory(handle);
    versionUpdateDirectoryHandle = handle;
    return handle;
  }
  if (typeof window.showDirectoryPicker !== 'function') throw new Error('当前浏览器不支持目录写入 API');
  handle = await window.showDirectoryPicker({ id: 'bjtu-update-dir', mode: 'readwrite' });
  await validateVersionUpdateDirectory(handle);
  await storeVersionUpdateDirectoryHandle(handle);
  versionUpdateDirectoryHandle = handle;
  return handle;
}

async function directoryFileExists(root, relativePath, expectedSize = 0) {
  if (!root) return false;
  const parts = String(relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return false;
  try {
    let directory = root;
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part);
    }
    const fileHandle = await directory.getFileHandle(parts.at(-1));
    const file = await fileHandle.getFile();
    return expectedSize > 0 ? file.size === expectedSize : file.size > 0;
  } catch {
    return false;
  }
}

async function removeDirectoryFile(root, relativePath) {
  if (!root) throw new Error('尚未授权更新目录');
  const parts = String(relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) {
    throw new Error(`扩展文件路径无效：${relativePath}`);
  }
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = await directory.getDirectoryHandle(part);
  }
  await globalThis.BjtuUpdateFileSystem.removeEntry(directory, parts.at(-1), { recursive: false });
}

async function readDirectoryFile(root, relativePath) {
  if (!root) throw new Error('尚未授权更新目录');
  const parts = String(relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) {
    throw new Error(`扩展文件路径无效：${relativePath}`);
  }
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = await directory.getDirectoryHandle(part);
  }
  return (await directory.getFileHandle(parts.at(-1))).getFile();
}

async function captchaCoreExistsInDirectory(root = null) {
  const assets = globalThis.BjtuCaptchaAssets;
  if (!assets) return false;
  const directory = root || await getWritableVersionUpdateDirectory();
  if (!directory) return false;
  return directoryFileExists(directory, assets.CORE_RELATIVE_PATH, assets.CORE_SIZE);
}

async function prepareCaptchaAssets({
  interactive = true,
  modelReady = false,
  root = null,
  onProgress = null
} = {}) {
  const assets = globalThis.BjtuCaptchaAssets;
  if (!assets) throw new Error('验证码资源管理器未加载');
  if (!modelReady) await assets.ensureModel({ onProgress });

  let directory = root;
  if (!directory) {
    directory = interactive
      ? await requestModuleManagementDirectory()
      : await getWritableVersionUpdateDirectory();
  }
  if (!directory) {
    const coreReady = await assets.extensionCoreExists();
    return {
      modelReady: true,
      coreReady,
      corePending: !coreReady,
      written: 0
    };
  }
  if (await directoryFileExists(directory, assets.CORE_RELATIVE_PATH, assets.CORE_SIZE)) {
    return { modelReady: true, coreReady: true, corePending: false, written: 0 };
  }
  const coreBytes = await assets.downloadCore({ onProgress });
  onProgress?.({ phase: 'write', path: assets.CORE_RELATIVE_PATH, completed: 0, total: 1 });
  await globalThis.BjtuUpdateFileSystem.writeFile(directory, assets.CORE_RELATIVE_PATH, coreBytes);
  versionSupplementalReloadRequired = true;
  onProgress?.({ phase: 'write', path: assets.CORE_RELATIVE_PATH, completed: 1, total: 1 });
  return { modelReady: true, coreReady: true, corePending: false, written: 1 };
}

async function fetchModuleArchive(onProgress) {
  onProgress?.({ phase: 'download', loaded: 0, total: 0 });
  const release = await fetchPreferredLatestRelease();
  const sources = globalThis.BjtuUpdaterSources;
  const url = pickReleaseDownloadUrl(release);
  const urls = sources ? await sources.resolveDownloadCandidates(await sources.getProxyMode(), url, {
    releaseMetadata:release.releaseMetadata, [release.sourceId + 'Metadata']:release.releaseMetadata
  }) : [url];
  const result = await globalThis.BjtuUpdateFileSystem.downloadArchive(urls, getReleaseTagVersion(release), parseZipEntries,
    ({loaded,total}) => onProgress?.({phase:'download',loaded,total}), readShortPlainTextResponse, false);
  return result.value;
}

async function processVersionArchiveFiles(files, { onFileState, onFileComplete, release, progressWindow = true, clean = false } = {}) {
  if (!files.length) return;
  const fs = globalThis.BjtuUpdateFileSystem;
  const total = files.reduce((sum, item) => sum + item.entry.uncompressedSize, 0);
  let done = 0;
  await fs.withArchiveProgress('extract', total, async report => {
    if (clean) {
      await clearVersionUpdateDirectory();
      setVersionDownloadProgressUi({visible:true, status:'正在写入文件…',title:'正在覆盖解压',
        body:'已清理旧文件，正在写入更新包。', phase:'extracting'});
    }
    return fs.processFiles(files, async (item) => {
      onFileState?.(item, 'extracting');
      let bytes;
      try {
        bytes = await inflateZipEntry(item.entry);
        if (item.path === 'manifest.json') bytes = globalThis.BjtuUpdateFileSystem.applyReleaseVersionName(bytes, release);
      } catch (error) {
        onFileState?.(item, 'failed');
        throw markVersionUpdateError(error, 'archive');
      }
      onFileState?.(item, 'comparing');
      let written;
      try {
        written = await writeBytesToVersionUpdateDirectory(bytes, item.path);
      } catch (error) {
        onFileState?.(item, 'failed');
        throw markVersionUpdateError(error, 'directory');
      }
      report(done += item.entry.uncompressedSize);
      onFileState?.(item, written ? 'done' : 'skipped');
      onFileComplete?.({ item, bytes, written });
    });
  }, { progressWindow });
}

async function applyModuleSelection({ selected = [], installed = [], onProgress = null } = {}) {
  const selectedSet = globalThis.BjtuModuleRegistry.withDependencies(selected);
  const installedSet = new Set(installed);
  VERSION_REQUIRED_MODULE_IDS.forEach(id => selectedSet.add(id));
  const sharedFiles = globalThis.BjtuModuleRegistry.getSharedFiles(selectedSet);
  const additions = [...selectedSet].filter((id) => id !== 'updater' && !installedSet.has(id));
  const removals = [...installedSet].filter((id) => !VERSION_REQUIRED_MODULE_IDS.has(id) && !selectedSet.has(id));
  if (!additions.length && !removals.length) {
    return { added: [], removed: [], written: 0, reload: false };
  }

  await requestModuleManagementDirectory();
  let archiveFiles = [];
  if (additions.length) {
    const entries = await fetchModuleArchive(onProgress);
    const root = getZipCommonRoot(entries);
    archiveFiles = entries.filter((entry) => !entry.directory)
      .map((entry) => ({ entry, path: normalizeUpdateEntryPath(entry.name, root) }))
      .filter((item) => item.path && (sharedFiles.has(item.path) || additions.some((id) => item.path.toLowerCase().startsWith(`modules/${id.toLowerCase()}/`))));
    for (const id of additions) {
      if (!archiveFiles.some((item) => item.path.toLowerCase().startsWith(`modules/${id.toLowerCase()}/`))) {
        throw new Error(`更新包中未找到 ${getModuleDisplayName(id)} 模块`);
      }
    }
  }
  if (removals.includes('captcha')) {
    if (chrome.offscreen?.closeDocument) {
      await chrome.offscreen.closeDocument().catch(() => {});
    }
    const assets = globalThis.BjtuCaptchaAssets;
    if (!assets?.deleteDatabases) throw new Error('验证码资源管理器未加载，无法清理识别模型数据库');
    await assets.deleteDatabases();
  }

  let written = 0;
  await globalThis.BjtuUpdateFileSystem.withInstallLock(async () => {
    let modulesDirectory;
    try {
      modulesDirectory = await versionUpdateDirectoryHandle.getDirectoryHandle('modules', { create: true });
    } catch (error) {
      throw markVersionUpdateError(error, 'directory');
    }
    for (const id of additions) {
      await globalThis.BjtuUpdateFileSystem.removeModuleDirectory(modulesDirectory, id, sharedFiles).catch((error) => {
        if (error?.name !== 'NotFoundError') throw error;
      });
    }
    const totalWrites = archiveFiles.length;
    let completed = 0;
    await processVersionArchiveFiles(archiveFiles, {
      progressWindow: false,
      onFileComplete({ item, written: fileWritten }) {
        written += Number(fileWritten);
        completed += 1;
        onProgress?.({ phase: 'write', completed, total: totalWrites, path: item.path });
      }
    });
    const orderedRemovals = removals.sort((a, b) => (a === 'updater' ? 1 : 0) - (b === 'updater' ? 1 : 0));
    for (const id of orderedRemovals) {
      await globalThis.BjtuUpdateFileSystem.removeModuleDirectory(modulesDirectory, id, sharedFiles).catch((error) => {
        if (error?.name !== 'NotFoundError') throw error;
      });
    }
  });
  await BjtuUpdateState.storage.set({ [VERSION_MODULE_SELECTION_KEY]: [...selectedSet].filter((id) => !VERSION_REQUIRED_MODULE_IDS.has(id)) });
  await rememberUpdateModuleIds([...installedSet, ...selectedSet], { markInitialized: true });
  const decision = await chrome.runtime.sendMessage({
    type:'MODULE_SELECTION_APPLIED', added:additions, removed:removals
  }).catch(() => null);
  return {
    added: additions,
    removed: removals,
    written,
    reload: decision?.reload !== false
  };
}

globalThis.BjtuUpdaterModuleManager = Object.freeze({
  prepare: () => readVersionUpdateDirectoryHandle(),
  getWritableDirectory: getWritableVersionUpdateDirectory,
  requestDirectory: requestModuleManagementDirectory,
  managedFileExists: async (relativePath, root = null) => {
    const directory = root || await getWritableVersionUpdateDirectory();
    return directoryFileExists(directory, relativePath);
  },
  managedFileSize: async (relativePath, root = null) => {
    const directory = root || await getWritableVersionUpdateDirectory();
    if (!directory) return 0;
    try {
      const file = await readDirectoryFile(directory, relativePath);
      return Math.max(0, Number(file?.size) || 0);
    } catch {
      return 0;
    }
  },
  managedModuleSizes: (moduleIds = null, root = null) => getLocalModuleSizes(root, moduleIds),
  managedModuleSize: async (moduleId, root = null) => {
    const id = String(moduleId || '').toLowerCase();
    if (!id) return 0;
    const sizes = await getLocalModuleSizes(root, [id]);
    return Math.max(0, Number(sizes[id]) || 0);
  },
  writeManagedFile: (root, relativePath, bytes) => globalThis.BjtuUpdateFileSystem.writeFile(root, relativePath, bytes),
  readManagedFile: readDirectoryFile,
  removeManagedFile: removeDirectoryFile,
  applyModuleSelection,
  prepareCaptchaAssets,
  captchaCoreExistsInDirectory
});

function filterFilesByModules(files, selectedModules) {
  const sharedFiles = globalThis.BjtuModuleRegistry.getSharedFiles(selectedModules);
  return files.filter((item) => {
    if (sharedFiles.has(item?.path)) return true;
    const match = String(item?.path || '').match(/^modules\/([^/]+)\//i);
    if (!match || VERSION_REQUIRED_MODULE_IDS.has(match[1].toLowerCase())) return true;
    const id = match[1].toLowerCase();
    return selectedModules.has(id);
  });
}

async function removeUnselectedModuleDirectories(selectedModules) {
  const root = versionUpdateDirectoryHandle;
  let modulesDirectory;
  try {
    modulesDirectory = await root.getDirectoryHandle('modules');
  } catch {
    return;
  }
  for (const id of await getLocalOptionalModuleIds(root)) {
    if (selectedModules.has(id)) continue;
    await globalThis.BjtuUpdateFileSystem.removeModuleDirectory(modulesDirectory, id, globalThis.BjtuModuleRegistry.getSharedFiles(selectedModules)).catch((error) => {
      if (error?.name !== 'NotFoundError') throw error;
    });
  }
}

async function extractUpdateArchiveToDirectory(archiveFiles, cleanUpdate = false) {
  setVersionDownloadBar({ visible: true, percent: 0 });
  setVersionDownloadProgressUi({
    visible: true,
    status: '正在解析更新压缩包…',
    title: '正在覆盖解压',
    body: `正在比较 ${getVersionUpdateDirectoryDisplayName()} 目录，仅写入新增或更改的文件。`,
    phase: 'extracting'
  });
  const packagedModuleIds = getArchiveModuleIds(archiveFiles);
  const selectedModules = globalThis.BjtuModuleRegistry.withDependencies(await chooseUpdateModules(archiveFiles));
  globalThis.BjtuModuleRegistry.assertDependencies(selectedModules, [
    ...packagedModuleIds,
    ...(cleanUpdate ? [] : await getLocalOptionalModuleIds(versionUpdateDirectoryHandle, { strict: true }))
  ]);
  VERSION_REQUIRED_MODULE_IDS.forEach((id) => selectedModules.add(id));
  const selectedArchiveFiles = selectUpdateArchiveFiles(archiveFiles);
  if (!selectedArchiveFiles.length) throw markVersionUpdateError(new Error('更新压缩包中没有可写入文件'), 'archive');
  const files = filterFilesByModules(selectedArchiveFiles, selectedModules);
  if (versionDownloadReload === 'auto') {
    const installed = await getLocalOptionalModuleIds(versionUpdateDirectoryHandle, {strict:true});
    versionDownloadReload = await globalThis.BjtuUpdateFileSystem.requiresReload(versionUpdateDirectoryHandle,
      files, inflateZipEntry, [...installed,...VERSION_REQUIRED_MODULE_IDS], selectedModules);
  }
  if (!cleanUpdate) await removeUnselectedModuleDirectories(selectedModules);
  if (!files.length) {
    await rememberUpdateModuleIds(packagedModuleIds, { markInitialized: true });
    return 0;
  }

  renderVersionUpdateFileTree(files);
  let completedCount = 0;
  let writtenCount = 0;
  let completedBytes = 0;
  const totalBytes = files.reduce((total, item) => (
    total + Math.max(0, Number(item?.entry?.uncompressedSize) || 0)
  ), 0);
  const writeStartedAt = performance.now();
  setVersionDownloadProgressUi({
    visible: true,
    status: '正在比较并写入变化的文件…',
    title: '正在覆盖解压',
    body: `正在比较 ${getVersionUpdateDirectoryDisplayName()} 目录，仅写入新增或更改的文件。`,
    phase: 'extracting'
  });
  setVersionDownloadTransferStatus({ loaded: 0, total: totalBytes, speed: 0, eta: null, percent: 0 });
  let lastProgressRenderAt = 0;
  let latestCompletedPath = '';
  const renderExtractionProgress = (force = false) => {
    const now = performance.now();
    if (!force && now - lastProgressRenderAt < VERSION_EXTRACTION_PROGRESS_INTERVAL_MS) return;
    lastProgressRenderAt = now;
    const elapsedSeconds = Math.max(0.001, (now - writeStartedAt) / 1000);
    const speed = completedBytes / elapsedSeconds;
    const exactPercent = (completedCount / files.length) * 100;
    setVersionDownloadBar({ visible: true, percent: exactPercent });
    setVersionDownloadTransferStatus({
      loaded: completedBytes,
      total: totalBytes,
      speed,
      eta: completedCount < files.length && completedCount > 0
        ? elapsedSeconds * (files.length - completedCount) / completedCount
        : 0,
      percent: exactPercent
    });
    setVersionUpdateFileSummary({
      completed: completedCount,
      total: files.length,
      path: latestCompletedPath,
      state: completedCount ? 'done' : 'extracting'
    });
  };
  try {
    await processVersionArchiveFiles(files, {
      clean: cleanUpdate,
      release: getVersionDownloadRelease(),
      onFileState(item, state) {
        setVersionUpdateFileState(item.path, state);
        if (state === 'failed') {
          setVersionUpdateFileSummary({ completed: completedCount, total: files.length, path: item.path, state });
        }
      },
      onFileComplete({ item, bytes, written }) {
        completedCount += 1;
        if (written) writtenCount += 1;
        completedBytes += bytes.byteLength;
        latestCompletedPath = item.path;
        renderExtractionProgress();
      }
    });
  } finally {
    flushVersionUpdateFileTree();
  }
  renderExtractionProgress(true);
  await rememberUpdateModuleIds(packagedModuleIds, { markInitialized: true });
  return writtenCount;
}

async function downloadVersionByUrlWithProgress(url) {
  const finalUrl = String(url || '').trim();
  if (!finalUrl) throw new Error('下载链接为空');
  if (!versionUpdateDirectoryHandle) throw new Error('尚未授权更新目录');

  versionSupplementalReloadRequired = false;
  const archiveFiles = await fetchUpdateArchiveWithProgress(finalUrl);
  const fileCount = await globalThis.BjtuUpdateFileSystem.withInstallLock(() => (
    extractUpdateArchiveToDirectory(archiveFiles, versionDownloadClean)
  ));
  const { version: versionButtonLatestVersion, name: versionButtonLatestDisplayVersion,
    body: versionButtonLatestBodyMarkdown, force: versionButtonLatestForce } = getVersionDownloadRelease();
  const reloadRequired = versionDownloadReload || versionSupplementalReloadRequired;
  const forcedUpdate = versionButtonLatestForce;
  const appliedRecord = {
    ver: versionButtonLatestVersion,
    name: versionButtonLatestDisplayVersion,
    description: versionButtonLatestBodyMarkdown,
    reload: reloadRequired,
    force: forcedUpdate,
    clean: versionDownloadClean,
    fileCount,
    appliedAt: Date.now(),
    autoReloadRequestedAt: reloadRequired ? Date.now() : 0
  };
  await setUpdateLocal(VERSION_INSTALLED_RELEASE_DESCRIPTION_KEY, {
    version: versionButtonLatestVersion,
    desc: versionButtonLatestBodyMarkdown,
    updatedAt: Date.now()
  });
  if (reloadRequired) {
    await setUpdateLocal(VERSION_PENDING_RELOAD_KEY, appliedRecord);
    suppressVersionNoticeForDownload();
    await scheduleAutomaticExtensionReload({
      fileCount,
      displayVersion: versionButtonLatestDisplayVersion
    });
    return;
  } else {
    await setUpdateLocal(VERSION_APPLIED_WITHOUT_RELOAD_KEY, appliedRecord);
    await setUpdateLocal(VERSION_PENDING_RELOAD_KEY, null);
    versionButtonLocalVersion = versionButtonLatestVersion;
    setVersionButtonState('latest', {
      localVersion: versionButtonLatestVersion,
      latestVersion: versionButtonLatestVersion,
      latestDisplayVersion: versionButtonLatestDisplayVersion,
      latestPublishedAt: versionButtonLatestPublishedAt,
      body: versionButtonLatestBodyMarkdown,
      releaseNotes: getVersionDownloadRelease().releaseNotes,
      zipballUrl: versionButtonLatestZipballUrl,
      reload: false,
      force: forcedUpdate,
      clean: versionDownloadClean
    });
  }
  setVersionDownloadCompletionUi({ reloadRequired, fileCount, displayVersion: versionButtonLatestDisplayVersion });
  suppressVersionNoticeForDownload();
}

async function startVersionDownloadWithFallback(downloadUrl, source = '', installOptions = null) {
  if (versionDownloadInProgress) {
    if (isVersionDownloadingNow()) openVersionDownloadProgressModal();
    return;
  }
  if (installOptions && typeof installOptions === 'object') {
    versionDownloadClean = installOptions.clean === true;
    versionDownloadReload = globalThis.BjtuUpdaterSources.normalizeReload(installOptions.reload);
  }
  const rawUrl = String(downloadUrl || versionButtonDownloadUrl || VERSION_DOWNLOAD_URL).trim() || VERSION_DOWNLOAD_URL;
  const selectedSource = String(source || versionDownloadSelectedSource || '').trim()
    || (rawUrl === VERSION_DOWNLOAD_URL ? 'main' : 'zipball');
  const updaterSources = globalThis.BjtuUpdaterSources;
  const proxyMode = updaterSources ? await updaterSources.getProxyMode() : 'auto';
  const primaryUrl = updaterSources
    ? updaterSources.resolveDownloadUrl(proxyMode, rawUrl)
    : rawUrl;
  versionDownloadSelectedSource = selectedSource;
  versionDownloadSelectedUrl = primaryUrl;
  versionDownloadMinimized = false;
  versionDownloadInProgress = true;
  syncVersionNoticeDownloadButton();
  try {
    suppressVersionNoticeForDownload();
    setVersionDownloadBar({ visible: true, indeterminate: true });
    const permissionProgress = status => setVersionDownloadProgressUi({
      visible: true, status, title: '正在检查扩展安装目录权限',
      body: '目录验证通过后开始下载更新文件。', phase: 'preparing', floating: versionDownloadClean
    });
    permissionProgress('正在准备目录权限验证…');
    const writableDirectory = await globalThis.BjtuDirectoryPermission.request({audit:versionDownloadClean,forUpdate:true,onProgress:permissionProgress});
    if (!writableDirectory) {
      setVersionDownloadProgressUi({ visible: false, phase: 'cancelled' });
      return;
    }
    versionUpdateDirectoryHandle = writableDirectory;
    versionUpdateDirectoryHandleLoaded = true;
    suppressVersionNoticeForDownload();
    setVersionDownloadReleaseNotes('');
    setVersionDownloadBar({ visible: true, indeterminate: true });
    setVersionDownloadProgressUi({
      visible: true,
      status: '正在连接下载源…',
      title: '正在下载更新压缩包',
      body: '正在下载更新文件，下载完成后将自动覆盖解压。',
      phase: 'downloading',
      floating: versionDownloadClean
    });
    versionDownloadRelease = resolveVersionDownloadRelease(primaryUrl, selectedSource);
    const { version: versionButtonLatestVersion, name: versionButtonLatestDisplayVersion,
      body: versionButtonLatestBodyMarkdown, force: versionButtonLatestForce } = versionDownloadRelease;
    setVersionDownloadReleaseNotes(versionButtonLatestBodyMarkdown || '暂无更新说明。', versionDownloadRelease.releaseNotes);
    if (versionDownloadClean) {
      // Keep the worker alive while the user can leave the module picker open.
      const keepAlive = setInterval(() => {
        chrome.runtime.sendMessage({ type: 'BACKGROUND_UPDATE_INSTALL_KEEPALIVE' }).catch(() => {});
      }, 15000);
      const response = await chrome.runtime.sendMessage({
        type: 'BACKGROUND_UPDATE_INSTALL_CLEAN',
        payload: {
          url: primaryUrl,
          version: versionButtonLatestVersion,
          name: versionButtonLatestDisplayVersion || versionButtonLatestVersion,
          description: versionButtonLatestBodyMarkdown,
          commit: versionDownloadRelease.commit,
          reload: versionDownloadReload,
          force: versionButtonLatestForce,
          ownerId: VERSION_FOREGROUND_SESSION_ID
        }
      }).finally(() => clearInterval(keepAlive));
      if (response?.ok !== true) throw new Error(String(response?.message || '后台全新安装失败'));
      versionDownloadRelease = { ...versionDownloadRelease, ...response.release };
      versionDownloadReload = response.release?.reload !== false;
      if (!versionDownloadReload) {
        setVersionDownloadCompletionUi({
          reloadRequired: false,
          fileCount: response.fileCount,
          displayVersion: versionDownloadRelease.name,
          floating: true
        });
      }
    } else {
      versionForegroundDownloadRunning = true;
      try {
        await downloadVersionByUrlWithProgress(primaryUrl);
      } finally {
        versionForegroundDownloadRunning = false;
      }
    }
    // 成功 UI 已在 downloadVersionByUrlWithProgress 内部处理
  } catch (err) {
    let displayError = err;
    if (globalThis.BjtuUpdateFileSystem.isInvalidStateError(err)) {
      await storeVersionUpdateDirectoryHandle(null).catch(() => {});
      displayError = markVersionUpdateError(
        new Error('更新目录的磁盘状态已变更，需要重新选择扩展安装目录'),
        'directory-state'
      );
    }
    const errorMessage = String(displayError?.message || '未知错误');
    globalThis.BjtuUpdateFileSystem.finishArchiveProgressWindow?.();
    const failure = getVersionUpdateFailurePresentation(displayError);
    setVersionDownloadProgressUi({
      visible: true,
      status: `更新失败：${errorMessage}`,
      title: failure.title,
      body: failure.body,
      phase: 'failed',
      floating: versionDownloadClean
    });
    setVersionDownloadRetryVisible(true);
    showToast(failure.toast, 'error', 3200);
  } finally {
    versionDownloadInProgress = false;
    syncVersionNoticeDownloadButton();
  }
}

function setVersionButtonState(mode, { localVersion = '', latestVersion = '', latestDisplayVersion = '', latestPublishedAt = '', downloadUrl = '', body = '', releaseNotes = [], zipballUrl = '', reload = true, force = false, clean = false } = {}) {
  const versionBtn = document.getElementById('version-btn');
  if (!versionBtn) return;
  versionBtn.style.display = '';
  versionButtonMode = String(mode || 'loading').trim();
  versionButtonDownloadUrl = String(downloadUrl || '').trim();
  versionButtonLatestZipballUrl = String(zipballUrl || '').trim();
  versionButtonLocalVersion = String(localVersion || '').trim();
  versionButtonLatestVersion = String(latestVersion || '').trim();
  versionButtonLatestDisplayVersion = String(latestDisplayVersion || latestVersion || '').trim();
  versionButtonLatestPublishedAt = String(latestPublishedAt || '').trim();
  versionButtonLatestBodyMarkdown = String(body || '').trim();
  versionButtonLatestReleaseNotes = releaseNotes;
  versionButtonLatestReload = globalThis.BjtuUpdaterSources.normalizeReload(reload);
  versionButtonLatestForce = force === true;
  versionButtonLatestClean = clean === true;
  if (!versionDownloadInProgress) {
    versionDownloadClean = versionButtonLatestClean;
    versionDownloadReload = versionButtonLatestReload;
  }

  versionBtn._bgVersionRenderKey = '';
  const nextClassName = `version-btn ${versionButtonMode}`;
  if (versionBtn.className !== nextClassName) versionBtn.className = nextClassName;
  versionBtn.disabled = !(versionButtonMode === 'failure' || versionButtonMode === 'outdated' || versionButtonMode === 'latest' || versionButtonMode === 'ahead');

  if (versionButtonMode === 'loading') {
    const spinner = versionBtn.querySelector('.version-btn-spinner');
    const label = spinner?.nextElementSibling;
    if (!spinner || !label) {
      versionBtn.innerHTML = '<span class="version-btn-spinner"></span><span>正在检查更新…</span>';
    } else if (label.textContent !== '正在检查更新…') {
      label.textContent = '正在检查更新…';
    }
    return;
  }
  if (versionButtonMode === 'failure') {
    versionBtn.innerHTML = `<span>当前版本：${escapeVersionHtml(localVersion || '--')}</span>`;
    versionBtn.querySelectorAll('.version-btn-spinner').forEach((spinner) => spinner.remove());
    return;
  }
  if (versionButtonMode === 'latest') {
    versionBtn.innerHTML = `<span>最新版本：${escapeVersionHtml(versionButtonLatestDisplayVersion || latestVersion || localVersion || '--')}</span>`;
    return;
  }
  if (versionButtonMode === 'outdated') {
    versionBtn.innerHTML = `<span class="version-btn-stack"><span>发现新版本：${escapeVersionHtml(versionButtonLatestDisplayVersion || latestVersion || '--')}</span></span>`;
    return;
  }
  if (versionButtonMode === 'ahead') {
    versionBtn.innerHTML = `<span>开发版本：${escapeVersionHtml(localVersion || '--')}</span>`;
    return;
  }
  versionBtn.innerHTML = `<span>当前版本：${escapeVersionHtml(localVersion || '--')}</span>`;
}

function pickReleaseDownloadUrl(releaseData) {
  return String(releaseData?.zipball_url || VERSION_DOWNLOAD_URL).trim() || VERSION_DOWNLOAD_URL;
}

function getReleaseTagVersion(releaseData) {
  return String(releaseData?.tag_name || '').trim();
}

function getReleaseDisplayVersion(releaseData) {
  const releaseName = String(releaseData?.name || '').trim();
  return releaseName || getReleaseTagVersion(releaseData);
}

function pickLatestStableRelease(releases = []) {
  const list = Array.isArray(releases) ? releases : [];
  return list.find((r) => !r?.draft && !r?.prerelease && getReleaseTagVersion(r))
    || list.find((r) => !r?.draft && getReleaseTagVersion(r))
    || null;
}

function releaseNotesMarkdown(releaseNotes) {
  return releaseNotes.map(({ body }) => body).join('\n\n---\n\n');
}

function buildAggregatedReleaseNotes(releases = [], localVersion = '', latestVersion = '') {
  const list = Array.isArray(releases) ? releases : [];
  const items = list.filter((r) => {
    if (!r || r.draft) return false;
    const tag = getReleaseTagVersion(r);
    if (!tag) return false;
    return compareVersionText(tag, localVersion) > 0 && compareVersionText(tag, latestVersion) <= 0;
  });
  return items.map((r, idx) => {
    const versionLabel = getReleaseDisplayVersion(r);
    const body = String(r.body || '').trim() || '此版本暂无更新说明。';
    const publishedText = formatReleasePublishedAt(r?.published_at);
    return { name: idx === 0 ? '' : versionLabel, time: idx === 0 ? '' : publishedText, body };
  });
}

function buildAllReleaseNotes(releases = [], latestVersion = '', suppressLatest = false) {
  const list = Array.isArray(releases) ? releases : [];
  const items = list.filter((r) => !r?.draft && getReleaseTagVersion(r));
  return items.map((r) => {
    const tag = getReleaseTagVersion(r);
    const versionLabel = getReleaseDisplayVersion(r);
    const body = String(r.body || '').trim() || '此版本暂无更新说明。';
    const publishedText = formatReleasePublishedAt(r?.published_at);
    if (suppressLatest && compareVersionText(tag, latestVersion) === 0) {
      return { name: '', time: '', body };
    }
    return { name: versionLabel, time: publishedText, body };
  });
}

function formatReleasePublishedAt(publishedAt) {
  const rawText = String(publishedAt || '').trim();
  if (!rawText) return '';
  const publishedDate = new Date(rawText);
  if (Number.isNaN(publishedDate.getTime())) return '';

  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(publishedDate);
  const lookup = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const absoluteText = `${lookup.year || '0000'}-${lookup.month || '00'}-${lookup.day || '00'} ${lookup.hour || '00'}:${lookup.minute || '00'}:${lookup.second || '00'}`;

  const diffMs = Date.now() - publishedDate.getTime();
  if (diffMs < 0) {
    return absoluteText;
  }

  const diffSec = Math.floor(diffMs / 1000);
  let relativeText = '';
  if (diffSec <= 60) {
    relativeText = `${diffSec}秒前`;
  } else if (diffSec <= 60 * 60) {
    relativeText = `${Math.floor(diffSec / 60)}分钟前`;
  } else if (diffSec <= 24 * 60 * 60) {
    const hours = Math.floor(diffSec / 3600);
    const minutes = Math.floor((diffSec % 3600) / 60);
    relativeText = hours > 0 ? `${hours}小时${minutes}分钟前` : `${minutes}分钟前`;
  } else if (diffSec <= 7 * 24 * 60 * 60) {
    const days = Math.floor(diffSec / 86400);
    const hours = Math.floor((diffSec % 86400) / 3600);
    relativeText = hours > 0 ? `${days}天${hours}小时前` : `${days}天前`;
  }

  return relativeText ? `${absoluteText}（${relativeText}）` : absoluteText;
}

async function fetchLatestReleaseFromUrl(sourceUrl, sourceId = '') {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6500);
  let response;
  try {
    response = await fetch(sourceUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
  if (!response.ok) throw new Error(`更新源请求失败 (${response.status})`);
  let releaseInfo;
  try {
    releaseInfo = JSON.parse(String(await response.text()).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('更新源 JSON 解析失败');
  }
  const tag = String(releaseInfo?.ver || '').trim();
  const rawUrl = String(releaseInfo?.url || '').trim();
  if (!tag || !rawUrl) throw new Error('更新源缺少版本号或下载地址');
  let url;
  try {
    url = new URL(rawUrl).href;
  } catch {
    throw new Error('更新源下载地址无效');
  }
  if (!/^https?:\/\//i.test(url)) throw new Error('更新源下载地址协议无效');
  const updaterSources = globalThis.BjtuUpdaterSources;
  if (updaterSources && sourceId) url = updaterSources.routeReleaseUrl(sourceId, url);
  return {
    tag_name: tag,
    name: String(releaseInfo?.name || tag).trim() || tag,
    body: String(releaseInfo?.desc || '').trim(),
    zipball_url: url,
    draft: false,
    prerelease: false,
    published_at: parseUpdateSourceTime(releaseInfo?.time),
    reload: globalThis.BjtuUpdaterSources.normalizeReload(releaseInfo?.reload),
    force: releaseInfo?.force === true,
    clean: releaseInfo?.clean === true,
    sourceId: sourceId || '',
    releaseMetadata: updaterSources?.normalizeReleaseMetadata?.(releaseInfo) || null
  };
}

async function fetchFallbackLatestRelease() {
  if (versionLatestReleaseRequestPromise) return versionLatestReleaseRequestPromise;
  versionLatestReleaseRequestPromise = fetchPreferredLatestRelease()
    .finally(() => { versionLatestReleaseRequestPromise = null; });
  return versionLatestReleaseRequestPromise;
}

async function fetchPreferredLatestRelease() {
  const updaterSources = globalThis.BjtuUpdaterSources;
  const mode = updaterSources ? await updaterSources.getProxyMode() : 'auto';
  const groups = updaterSources
    ? updaterSources.releaseSourceGroups(mode)
    : [[{ id: 'github', url: VERSION_LATEST_URL }, { id: 'site', url: VERSION_LATEST_FALLBACK_URL }]];
  let lastError = null;
  for (const candidates of groups) {
    const tasks = candidates.map((candidate) => fetchLatestReleaseFromUrl(candidate.url, candidate.id));
    try {
      if (updaterSources) return await updaterSources.firstSuccessful(tasks);
      const results = await Promise.allSettled(tasks);
      const preferred = results.find((result) => result.status === 'fulfilled');
      if (preferred) return preferred.value;
      throw results[0].reason;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('没有可用的更新源');
}

function queueHigherVersionRelease(release) {
  const tag = getReleaseTagVersion(release);
  if (!tag || compareVersionText(tag, versionButtonLatestVersion) <= 0) return;
  if (!versionQueuedRelease || compareVersionText(tag, getReleaseTagVersion(versionQueuedRelease)) > 0) {
    versionQueuedRelease = release;
  }
  if (!versionInfoLoadPromise) loadVersionInfo().catch(() => {});
}

async function loadVersionInfoInternal(releaseOverride = null, displayOnly = false) {
  versionAutoInstallForcedEnabled = (await getUpdateLocal('backgroundAutoInstallForcedEnabled', true)) !== false;
  const isPopupPage = typeof popupMode !== 'undefined' && popupMode;
  const autoUpdateParam = !displayOnly && !isPopupPage ? (() => {
    try {
      return new URL(location.href).searchParams.get('autoUpdate');
    } catch {
      return '';
    }
  })() : '';
  const autoUpdateRequested = autoUpdateParam === '1' || autoUpdateParam === '2';
  const autoUpdateChannel = autoUpdateParam === '2' ? 2 : 1;
  let fullscreenUpdateRequest = null;
  if (autoUpdateRequested) {
    fullscreenUpdateRequest = await getUpdateLocal(VERSION_FULLSCREEN_REQUEST_KEY, null);
    await setUpdateLocal(VERSION_FULLSCREEN_REQUEST_KEY, null);
    removeAutoUpdateQueryParameter();
  }
  const manifestVersion = String(chrome.runtime.getManifest().version || '').trim();
  let appliedWithoutReload = await getUpdateLocal(VERSION_APPLIED_WITHOUT_RELOAD_KEY, null);
  let pendingReload = await getUpdateLocal(VERSION_PENDING_RELOAD_KEY, null);
  if (pendingReload?.waitForPages && compareVersionText(manifestVersion,pendingReload.ver) < 0) {
    renderObservedBackgroundInstall({...pendingReload,status:'awaiting-reload'});
    return;
  }
  let completedAutoReload = await getUpdateLocal(VERSION_AUTO_RELOAD_COMPLETED_KEY, null);
  if (appliedWithoutReload?.ver && compareVersionText(manifestVersion, appliedWithoutReload.ver) >= 0) {
    appliedWithoutReload = null;
    await setUpdateLocal(VERSION_APPLIED_WITHOUT_RELOAD_KEY, null);
  }
  if (pendingReload?.ver && compareVersionText(manifestVersion, pendingReload.ver) >= 0) {
    pendingReload = null;
    await setUpdateLocal(VERSION_PENDING_RELOAD_KEY, null);
    completedAutoReload = null;
    await setUpdateLocal(VERSION_AUTO_RELOAD_COMPLETED_KEY, null);
  }
  const localVersion = appliedWithoutReload?.ver && compareVersionText(appliedWithoutReload.ver, manifestVersion) > 0
    ? String(appliedWithoutReload.ver)
    : manifestVersion;
  versionIgnoredTag = String(await getUpdateLocal(VERSION_IGNORE_KEY, '') || '').trim();
  setVersionButtonState('loading', { localVersion });

  try {
    const releases = [releaseOverride || await fetchFallbackLatestRelease()];
    const latestRelease = pickLatestStableRelease(releases);
    versionButtonLatestReleaseMetadata = latestRelease?.releaseMetadata || null;
    versionButtonLatestSourceId = String(latestRelease?.sourceId || '');
    const latestTag = getReleaseTagVersion(latestRelease);
    const latestDisplayVersion = getReleaseDisplayVersion(latestRelease) || latestTag;
    const latestReload = globalThis.BjtuUpdaterSources.normalizeReload(latestRelease?.reload);
    const latestForce = latestRelease?.force === true;
    const latestClean = latestRelease?.clean === true;
    if (!latestTag) throw new Error('Missing latest tag');

    const cmp = compareVersionText(latestTag, localVersion);
    if (cmp === 0) {
      const historyNotes = buildAllReleaseNotes(releases, latestTag, true);
      setVersionButtonState('latest', {
        localVersion,
        latestVersion: latestTag,
        latestDisplayVersion,
        latestPublishedAt: latestRelease?.published_at || '',
        zipballUrl: latestRelease?.zipball_url || '',
        body: releaseNotesMarkdown(historyNotes),
        releaseNotes: historyNotes,
        reload: latestReload,
        force: latestForce,
        clean: latestClean
      });
      const requestedAt = Number(fullscreenUpdateRequest?.requestedAt) || 0;
      const requestIsFresh = autoUpdateRequested && requestedAt > 0 && Date.now() - requestedAt < 5 * 60 * 1000;
      if (requestIsFresh) {
        await startVersionDownloadWithFallback(
          String(fullscreenUpdateRequest?.url || '').trim() || (autoUpdateChannel === 2 ? VERSION_DOWNLOAD_URL : pickReleaseDownloadUrl(latestRelease)),
          String(fullscreenUpdateRequest?.source || '').trim() || (autoUpdateChannel === 2 ? 'main' : 'zipball'),
          {
            clean: fullscreenUpdateRequest?.clean === true,
            reload: globalThis.BjtuUpdaterSources.normalizeReload(fullscreenUpdateRequest?.reload)
          }
        );
      }
      return;
    }
    if (cmp > 0) {
      const releaseNotes = buildAggregatedReleaseNotes(releases, localVersion, latestTag);
      const mergedBody = releaseNotesMarkdown(releaseNotes) || String(latestRelease?.body || '').trim();
      setVersionButtonState('outdated', {
        localVersion,
        latestVersion: latestTag,
        latestDisplayVersion,
        latestPublishedAt: latestRelease?.published_at || '',
        downloadUrl: pickReleaseDownloadUrl(latestRelease),
        zipballUrl: latestRelease?.zipball_url || '',
        body: mergedBody,
        releaseNotes,
        reload: latestReload,
        force: latestForce,
        clean: latestClean
      });
      if (displayOnly) return;
      const pendingSameReload = latestReload
        && normalizeVersionText(pendingReload?.ver) === normalizeVersionText(latestTag);
      if (pendingSameReload) {
        setVersionDownloadReleaseNotes(versionButtonLatestBodyMarkdown || '暂无更新说明。', versionButtonLatestReleaseNotes);
        const lastAutoReloadAt = Number(pendingReload?.autoReloadRequestedAt) || 0;
        const completedReloadAt = Number(completedAutoReload?.completedAt) || 0;
        const completedSameReload = normalizeVersionText(completedAutoReload?.ver) === normalizeVersionText(latestTag)
          && completedReloadAt >= lastAutoReloadAt;
        const legacyReloadRecentlyRequested = !completedReloadAt
          && lastAutoReloadAt > 0
          && Date.now() - lastAutoReloadAt < 5 * 60 * 1000;
        if (completedSameReload || legacyReloadRecentlyRequested) {
          if (normalizeVersionText(manifestVersion) !== normalizeVersionText(latestTag)) {
            showVersionReloadMismatchUi(manifestVersion, latestTag);
          }
          return;
        }
        if (isPopupPage) {
          await handoffUpdateToFullscreen(pickReleaseDownloadUrl(latestRelease), 'zipball');
          return;
        }
        if (Date.now() - lastAutoReloadAt >= 60 * 1000) {
          pendingReload = { ...pendingReload, autoReloadRequestedAt: Date.now() };
          await setUpdateLocal(VERSION_PENDING_RELOAD_KEY, pendingReload);
          await scheduleAutomaticExtensionReload({
            fileCount: Number(pendingReload?.fileCount) > 0 ? Number(pendingReload.fileCount) : 0,
            displayVersion: latestDisplayVersion
          });
          return;
        }
        return;
      }
      if (latestForce && versionAutoInstallForcedEnabled) {
        versionNoticeShownVersion = latestTag;
        const requestedAt = Number(fullscreenUpdateRequest?.requestedAt) || 0;
        const requestIsFresh = autoUpdateRequested && requestedAt > 0 && Date.now() - requestedAt < 5 * 60 * 1000;
        if (requestIsFresh) {
          await startVersionDownloadWithFallback(
            String(fullscreenUpdateRequest?.url || '').trim() || pickReleaseDownloadUrl(latestRelease),
            String(fullscreenUpdateRequest?.source || '').trim() || 'zipball',
            {
              clean: fullscreenUpdateRequest?.clean === true,
              reload: globalThis.BjtuUpdaterSources.normalizeReload(fullscreenUpdateRequest?.reload)
            }
          );
        } else if (!versionNoticeSuppressedByDownload) {
          await requestAutomaticVersionNotice(latestTag);
        }
        return;
      }
      if (autoUpdateRequested) {
        const requestedAt = Number(fullscreenUpdateRequest?.requestedAt) || 0;
        const requestIsFresh = requestedAt > 0 && Date.now() - requestedAt < 5 * 60 * 1000;
        const requestedUrl = requestIsFresh ? String(fullscreenUpdateRequest?.url || '').trim() : '';
        const requestedSource = requestIsFresh ? String(fullscreenUpdateRequest?.source || '').trim() : '';
        await startVersionDownloadWithFallback(
          requestedUrl || (autoUpdateChannel === 2 ? VERSION_DOWNLOAD_URL : pickReleaseDownloadUrl(latestRelease)),
          requestedSource || (autoUpdateChannel === 2 ? 'main' : 'zipball'),
          requestIsFresh ? {
            clean: fullscreenUpdateRequest?.clean === true,
            reload: globalThis.BjtuUpdaterSources.normalizeReload(fullscreenUpdateRequest?.reload)
          } : null
        );
        return;
      }
      const ignoredSameVersion = normalizeVersionText(versionIgnoredTag) === normalizeVersionText(latestTag);
      if (!versionNoticeSuppressedByDownload && !ignoredSameVersion && versionNoticeShownVersion !== latestTag) {
        versionNoticeShownVersion = latestTag;
        await requestAutomaticVersionNotice(latestTag);
      }
      return;
    }
    if (versionIgnoredTag) {
      versionIgnoredTag = '';
      await setUpdateLocal(VERSION_IGNORE_KEY, '');
    }
    const localRelease = (Array.isArray(releases) ? releases : []).find((r) => {
      if (r?.draft) return false;
      const tag = getReleaseTagVersion(r);
      return tag && compareVersionText(tag, localVersion) === 0;
    });
    versionButtonLocalReleaseVersion = localRelease ? getReleaseDisplayVersion(localRelease) : localVersion;
    versionButtonLocalPublishedAt = localRelease?.published_at || '';
    const aheadNotes = buildAllReleaseNotes(releases, latestTag);
    setVersionButtonState('ahead', { localVersion, latestVersion: latestTag, latestDisplayVersion, latestPublishedAt: latestRelease?.published_at || '', zipballUrl: latestRelease?.zipball_url || '', body: releaseNotesMarkdown(aheadNotes), releaseNotes: aheadNotes, reload: latestReload, force: latestForce, clean: latestClean });
    if (autoUpdateRequested) {
      const requestedAt = Number(fullscreenUpdateRequest?.requestedAt) || 0;
      const requestIsFresh = requestedAt > 0 && Date.now() - requestedAt < 5 * 60 * 1000;
      const requestedUrl = requestIsFresh ? String(fullscreenUpdateRequest?.url || '').trim() : '';
      const requestedSource = requestIsFresh ? String(fullscreenUpdateRequest?.source || '').trim() : '';
      await startVersionDownloadWithFallback(
        requestedUrl || (autoUpdateChannel === 2 ? VERSION_DOWNLOAD_URL : pickReleaseDownloadUrl(latestRelease)),
        requestedSource || (autoUpdateChannel === 2 ? 'main' : 'zipball'),
        requestIsFresh ? {
          clean: fullscreenUpdateRequest?.clean === true,
          reload: globalThis.BjtuUpdaterSources.normalizeReload(fullscreenUpdateRequest?.reload)
        } : null
      );
      return;
    }
  } catch (err) {
    setVersionButtonState('failure', { localVersion });
    const msg = String(err?.message || '').trim();
    const base = '检查更新失败：无法连接更新源';
    const text = msg ? `${base}\n${msg}` : base;
    showToast(text, 'error', 2600, false, { preserveInfoToasts: true });
  }
}

async function loadVersionInfo(releaseOverride = null) {
  if (releaseOverride) queueHigherVersionRelease(releaseOverride);
  if (versionInfoLoadPromise) return versionInfoLoadPromise;

  const queued = versionQueuedRelease;
  versionQueuedRelease = null;
  versionInfoLoadPromise = loadVersionInfoInternal(queued || releaseOverride)
    .finally(() => { versionInfoLoadPromise = null; });
  await versionInfoLoadPromise;

  if (versionQueuedRelease
      && compareVersionText(getReleaseTagVersion(versionQueuedRelease), versionButtonLatestVersion) > 0) {
    return loadVersionInfo();
  }
  versionQueuedRelease = null;
  return null;
}

// -- 注册版本按钮点击事件 --

async function checkVersionOnClick(versionBtn) {
  if (versionBtn.dataset.checking) return;
  versionBtn.dataset.checking = '1';
  const localVersion = chrome.runtime.getManifest().version;
  const immediate = location.pathname === '/app/app.html' && ['latest','loading'].includes(versionButtonMode);
  const modal = document.getElementById('version-notice-modal');
  if (immediate) {
    openVersionNoticeModal('latest');
    if (!versionButtonLatestBodyMarkdown) {
      void getUpdateLocal(VERSION_INSTALLED_RELEASE_DESCRIPTION_KEY).then(record => {
        if (versionBtn.dataset.checking && record?.version === localVersion && record.desc && modal) {
          modal.querySelector('#version-notice-body').innerHTML = renderVersionReleaseNotes([], record.desc);
        }
      }).catch(() => {});
    }
  }
  setVersionButtonState('loading', {localVersion});
  try {
    const result = await chrome.runtime.sendMessage({type:'BACKGROUND_UPDATE_CHECK_NOW',payload:{automatic:false}});
    if (!result?.ok) throw new Error(result?.message || '后台检查更新失败');
    if (result.awaitingReload || result.skipped || (result.updated && result.release?.reload)) {
      if (immediate && modal) modal.style.display = 'none';
      const stored = await BjtuUpdateState.storage.get(VERSION_BACKGROUND_UPDATE_STATUS_KEY);
      const status = stored[VERSION_BACKGROUND_UPDATE_STATUS_KEY];
      renderBackgroundVersionButton(versionBtn, status);
      if (!globalThis.BjtuAutomaticUpdateProgress?.show()) renderObservedBackgroundInstall(status);
      return;
    }
    const {release} = result;
    if (!release?.version) throw new Error('后台未返回版本信息');
    await loadVersionInfoInternal({
      tag_name:release.version, name:release.name, body:release.description,
      sourceId:release.sourceId, releaseMetadata:release.releaseMetadata,
      published_at:parseUpdateSourceTime(release.time), zipball_url:release.url,
      reload:release.reload, force:release.force, clean:release.clean
    }, true);
  } catch (error) {
    setVersionButtonState('failure', {localVersion});
    versionBtn.title = error.message;
  } finally {
    delete versionBtn.dataset.checking;
  }
  if (immediate && modal) {
    if (modal.style.display !== 'flex') return;
    if (versionButtonMode === 'latest') {
      openVersionNoticeModal('latest', true);
      return;
    }
    modal.style.display = 'none';
  }
  openVersionNoticeModal();
}

function renderBackgroundVersionButton(versionBtn, status) {
    const phase=status?.status || '';
    const manifest=chrome.runtime.getManifest();
    const localVersion=compareVersionText(status?.localVersion, manifest.version)>0 ? status.localVersion : manifest.version;
    const latestVersion=status?.ver || status?.version || manifest.version;
    const renderKey=[phase,localVersion,latestVersion,status?.name || '',status?.error || ''].join('\u0001');
    if(versionBtn._bgVersionRenderKey===renderKey) {
      versionBtn.disabled=false;
      versionBtn.title=status?.error || '点击查看更新信息';
      return;
    }
    const busy=['checking','downloading','installing','reloading'].includes(phase);
    const ahead=phase==='latest' && compareVersionText(localVersion, latestVersion)>0;
    const mode=busy?'loading':phase==='error'?'failure':['optional-update-available','directory-required'].includes(phase)?'outdated':ahead?'ahead':'latest';
    setVersionButtonState(mode,{localVersion,latestVersion,
      latestDisplayVersion:status?.name || manifest.version_name || manifest.version});
    if(busy) {
      const label=versionBtn.querySelector('span:last-child');
      const nextLabel=({checking:'正在检查更新…',downloading:'正在下载更新…',installing:'正在覆盖解压…',reloading:'正在重新加载…'})[phase];
      if(label&&label.textContent!==nextLabel) label.textContent=nextLabel;
    }else if(phase==='awaiting-reload')versionBtn.textContent='更新已完成，等待重新加载';
    versionBtn.disabled=false;
    versionBtn.title=status?.error || '点击查看更新信息';
    versionBtn._bgVersionRenderKey=renderKey;
}

function setupBackgroundVersionButton(versionBtn) {
  const render = status => {
    if (!versionBtn.dataset.checking) renderBackgroundVersionButton(versionBtn, status);
  };
  let changed=false;
  BjtuUpdateState.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes[VERSION_BACKGROUND_UPDATE_STATUS_KEY]){changed=true;render(changes[VERSION_BACKGROUND_UPDATE_STATUS_KEY].newValue);}
  });
  void BjtuUpdateState.storage.get(VERSION_BACKGROUND_UPDATE_STATUS_KEY).then(stored=>{if(!changed)render(stored[VERSION_BACKGROUND_UPDATE_STATUS_KEY]);});
  versionBtn.addEventListener('click',()=>checkVersionOnClick(versionBtn));
  void chrome.runtime.sendMessage({type:'BACKGROUND_UPDATE_CHECK_NOW',payload:{automatic:true}})
    .catch(error=>render({status:'error',error:String(error.message || error)}));
}

function setupVersionButton() {
  setupVersionDirectoryPermissionCheck();
  initializeVersionReinstallCommand();
  const restoreUrl = new URL(location.href);
  if (location.pathname === '/app/app.html' && restoreUrl.searchParams.get('openUninstall') === '1') {
    restoreUrl.searchParams.delete('openUninstall');
    history.replaceState(history.state, '', restoreUrl.href);
    openVersionUninstallModal();
  }
  void chrome.runtime.sendMessage({ type: 'BACKGROUND_UPDATE_GET_ACTIVE_INSTALL' }).then((result) => {
    if (!backgroundInstallStatusChanged) renderObservedBackgroundInstall(result?.status);
  }).catch(() => {});
  const versionBtn = document.getElementById('version-btn');
  if (!versionBtn) return;
  if(location.pathname==='/app/app.html') {
    setupBackgroundVersionButton(versionBtn);
    return;
  }

  let pendingBackgroundVersionClick = false;
  let lastBackgroundPromptVersion = '';
  function queueBackgroundVersionClick(version) {
    if (location.pathname !== '/app/app.html'
        || !version || version === lastBackgroundPromptVersion) return;
    pendingBackgroundVersionClick = version;
    triggerPendingVersionClick();
  }
  queueAutomaticVersionNotice = queueBackgroundVersionClick;
  function triggerPendingVersionClick() {
    if (location.pathname !== '/app/app.html' || !pendingBackgroundVersionClick || document.visibilityState !== 'visible'
        || !document.hasFocus() || versionBtn.disabled) return;
    lastBackgroundPromptVersion = pendingBackgroundVersionClick;
    pendingBackgroundVersionClick = false;
    versionBtn.click();
  }
  window.addEventListener('focus', triggerPendingVersionClick);
  document.addEventListener('visibilitychange', triggerPendingVersionClick);
  document.addEventListener('pointerdown', triggerPendingVersionClick);
  document.addEventListener('keydown', triggerPendingVersionClick);
  BjtuUpdateState.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.backgroundAutoInstallForcedEnabled) {
      versionAutoInstallForcedEnabled = changes.backgroundAutoInstallForcedEnabled.newValue !== false;
      if (!versionAutoInstallForcedEnabled) cancelVersionNoticeForceCountdown();
      const modal = document.getElementById('version-notice-modal');
      const ignoreLabel = modal?.querySelector('.version-ignore-main');
      if (versionButtonLatestForce && ignoreLabel) {
        ignoreLabel.textContent = versionAutoInstallForcedEnabled ? '关闭页面后更新' : '忽略本次更新';
      }
      if (versionAutoInstallForcedEnabled && versionButtonLatestForce && versionButtonMode === 'outdated'
          && modal?.style.display === 'flex' && document.getElementById('version-source-select')?.value === 'zipball') {
        startVersionNoticeForceCountdown(modal, document.getElementById('version-source-select'));
      }
      syncVersionNoticeDownloadButton();
    }
    const status = changes[VERSION_BACKGROUND_UPDATE_STATUS_KEY]?.newValue;
    if (status?.status === 'complete' && status.metadataOnly === true) {
      pendingBackgroundVersionClick = false;
      setVersionButtonState('latest', {
        localVersion: status.ver,
        latestVersion: status.ver,
        latestDisplayVersion: status.name,
        body: status.description,
        reload: false
      });
    }
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'BJTU_UPDATER_OPEN_VERSION_NOTICE'
        || sender.id !== chrome.runtime.id) return;
    queueBackgroundVersionClick(message.version);
  });

  // 确保版本按钮区域可见
  const versionInfoEl = document.getElementById('version-info');
  if (versionInfoEl) versionInfoEl.style.display = '';
  versionBtn.style.display = '';

  versionBtn.addEventListener('click', async () => {
    if (globalThis.BjtuAutomaticUpdateProgress?.show()) return;
    if (observedBackgroundInstall && !versionDownloadInProgress) {
      observedBackgroundInstall.dismissed = false;
      renderObservedBackgroundInstall(observedBackgroundInstall.status);
      return;
    }
    await checkVersionOnClick(versionBtn);
    triggerPendingVersionClick();
  });

  // 启动更新检查
  loadVersionInfo().catch(() => {}).finally(triggerPendingVersionClick);
}

// 等宿主页面的 DOM 和同步初始化就绪，再绑定更新界面。
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupVersionButton);
} else {
  Promise.resolve().then(setupVersionButton);
}
