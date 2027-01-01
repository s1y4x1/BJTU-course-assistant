function setMsg(text, ok = true, options = {}) {
  globalThis.BjtuOptionsMessage.show(text, ok, options);
}

const DEFAULT_PLATFORM_ENABLED = { jlgj: false, mooc: false, mrjzy: false, ve: true, ykt: false, xuetangx: false, citel: false, phyvlab: false };
const DEFAULT_PLATFORM_VISIBLE = { jlgj: true, mooc: true, mrjzy: true, ve: true, ykt: true, xuetangx: true, citel: true, phyvlab: true };
const LOGIN_MODE_DEFAULTS = Object.freeze({
  yktLoginMode: 'password', moocLoginMode: 'password', xuetangxLoginMode: 'password'
});
const PLATFORM_AUTO_LOGIN_OPTION_IDS = Object.freeze({
  ve: 'veAutoLoginOnExpiry',
  ykt: 'yktAutoLoginOnExpiry',
  jlgj: 'jlgjAutoLoginOnExpiry',
  mooc: 'moocAutoLoginOnExpiry',
  xuetangx: 'xuetangxAutoLoginOnExpiry',
  phyvlab: 'phyvlabAutoLoginOnExpiry'
});
const DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY = Object.freeze({
  ve: true,
  ykt: true,
  jlgj: true,
  mooc: true,
  xuetangx: true,
  phyvlab: true
});

const DEFAULT_OPEN_MODE = 'page';
const DEFAULT_POPUP_WIDTH_PX = 500;
const DEFAULT_POPUP_HEIGHT_PX = 600;
const DEFAULT_PREFER_EXISTING_FULLSCREEN_PAGE = true;
const DEFAULT_GROUP_EXTENSION_TABS_ENABLED = false;
const DEFAULT_COURSE_HELPER_EXPANDED = false;
const DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION = false;
const DEFAULT_DEADLINE_COUNTDOWN_STYLE = 'seven-seg';
const DEFAULT_MOOC_PEER_REVIEW_COUNT = 5;
const MIN_MOOC_PEER_REVIEW_COUNT = 1;
const MIN_POPUP_WIDTH_PX = 360;
const MAX_POPUP_WIDTH_PX = 800;
const MIN_POPUP_HEIGHT_PX = 420;
const MAX_POPUP_HEIGHT_PX = 600;

const DEFAULT_SAVE_UPLOADS_ENABLED = true;
const DEFAULT_DOWNLOAD_IN_EXTENSION_ENABLED = true;
const DEFAULT_LINK_QR_ENABLED = true;
const DEFAULT_POPUP_CACHE_ENABLED = true;
const DEFAULT_SIDE_PANEL_CACHE_ENABLED = true;
const DEFAULT_AUTO_LOAD_COURSE_RESOURCES_ENABLED = false;
const DEFAULT_PARALLEL_LIMIT = 3;
const DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES = 3;
const DEFAULT_REPLAY_DETAIL_COLLAPSED_LINES = 3;
const DEFAULT_YKT_ACTIVITY_TYPES = Object.freeze([14, 15, 5, 9]);
const DEFAULT_MOOC_ACTIVITY_TYPES = Object.freeze(['hw', 'quiz', 'exam']);
const DEFAULT_XUETANGX_ACTIVITY_TYPES = Object.freeze([6, 7, 8, 10, 11, 12]);
const DEFAULT_HOMEWORK_REMINDER_ENABLED = true;
const DEFAULT_HOMEWORK_REMINDER_MINUTES = [15, 30, 60, 120, 240, 480, 960, 1440, 2880];
const DEFAULT_THEME_MODE = 'system';
const DEFAULT_ANIMATION_MODE = 'system';
const DEFAULT_ANIMATION_SPEED = 1;
const DEFAULT_FONT_SIZE_SETTINGS = Object.freeze({
  zeroTitle: 24,
  icon: 22,
  primaryTitle: 20,
  secondaryTitle: 16,
  body: 13,
  auxiliary: 11
});
const DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED = true;
const DEFAULT_BACKGROUND_AUTO_INSTALL_OPTIONAL_ENABLED = false;
const DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES = 5;
const DEFAULT_HOMEWORK_BACKGROUND_REFRESH_INTERVAL_MINUTES = 30;
const MAX_SCHEDULE_INTERVAL_MINUTES = 525600;

function normalizeScheduleIntervalMinutes(value, fallback) {
  const minutes = Math.round(Number(value));
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_SCHEDULE_INTERVAL_MINUTES
    ? minutes
    : fallback;
}

function setScheduleIntervalEditor(prefix, minutes, fallback) {
  const normalized = normalizeScheduleIntervalMinutes(minutes, fallback);
  const valueInput = document.getElementById(`${prefix}Value`);
  const unitSelect = document.getElementById(`${prefix}Unit`);
  if (!(valueInput instanceof HTMLInputElement) || !(unitSelect instanceof HTMLSelectElement)) return;
  const unit = normalized % 1440 === 0 ? 1440 : (normalized % 60 === 0 ? 60 : 1);
  valueInput.value = String(normalized / unit);
  unitSelect.value = String(unit);
}

function readScheduleIntervalEditor(prefix) {
  const value = Number(document.getElementById(`${prefix}Value`)?.value || 0);
  const unit = Number(document.getElementById(`${prefix}Unit`)?.value || 1);
  const minutes = Math.round(value * unit);
  return Number.isFinite(value) && Number.isFinite(unit) && value >= 1
    && minutes >= 1 && minutes <= MAX_SCHEDULE_INTERVAL_MINUTES
    ? minutes
    : NaN;
}

function normalizeHomeworkReminderMinutes(value) {
  const source = Array.isArray(value) ? value : DEFAULT_HOMEWORK_REMINDER_MINUTES;
  return [...new Set(source.map(Number)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 1 && minutes <= 525600)
    .map((minutes) => Math.round(minutes)))]
    .sort((a, b) => b - a);
}

function formatHomeworkReminderMinutes(minutes) {
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时`;
  return `${minutes} 分钟`;
}

function formatShanghaiDateForFile(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function normalizePlatformEnabled(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const result = {
    jlgj: typeof src.jlgj === 'boolean' ? src.jlgj : DEFAULT_PLATFORM_ENABLED.jlgj,
    mooc: typeof src.mooc === 'boolean' ? src.mooc : DEFAULT_PLATFORM_ENABLED.mooc,
    mrjzy: typeof src.mrjzy === 'boolean' ? src.mrjzy : DEFAULT_PLATFORM_ENABLED.mrjzy,
    ve: typeof src.ve === 'boolean' ? src.ve : DEFAULT_PLATFORM_ENABLED.ve,
    ykt: typeof src.ykt === 'boolean' ? src.ykt : DEFAULT_PLATFORM_ENABLED.ykt,
    xuetangx: typeof src.xuetangx === 'boolean' ? src.xuetangx : DEFAULT_PLATFORM_ENABLED.xuetangx,
    citel: typeof src.citel === 'boolean' ? src.citel : DEFAULT_PLATFORM_ENABLED.citel,
    phyvlab: typeof src.phyvlab === 'boolean' ? src.phyvlab : DEFAULT_PLATFORM_ENABLED.phyvlab
  };
  ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'].forEach((id) => {
    if (globalThis.BjtuModuleRegistry && !globalThis.BjtuModuleRegistry.has(id)) result[id] = false;
  });
  return result;
}

function normalizePlatformVisible(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  return Object.fromEntries(Object.keys(DEFAULT_PLATFORM_VISIBLE).map((key) => [
    key,
    typeof src[key] === 'boolean' ? src[key] : DEFAULT_PLATFORM_VISIBLE[key]
  ]));
}

function normalizeDeadlineCountdownStyle(value) {
  return ['normal', 'seven-seg', 'none'].includes(value) ? value : DEFAULT_DEADLINE_COUNTDOWN_STYLE;
}

function normalizePopupDimension(value, fallback, min, max) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

const POPUP_SECTION_STORAGE_KEYS = [
  'openMode',
  'preferExistingFullscreenPage',
  'groupExtensionTabsEnabled',
  'toolbarPinReminderEnabled',
  'popupUseFullscreenCacheEnabled',
  'sidePanelUseFullscreenCacheEnabled',
  'popupWidthPx',
  'popupHeightPx'
];

function normalizeOpenMode(value) {
  return ['popup', 'page', 'sidepanel', 'window'].includes(value) ? value : DEFAULT_OPEN_MODE;
}

function setPopupControlChecked(id, checked) {
  const element = document.getElementById(id);
  if (element instanceof HTMLInputElement) element.checked = !!checked;
}

function updatePopupCacheDisabled() {
  const popupModeSelected = document.getElementById('openModePopup')?.checked === true;
  const disabled = !popupModeSelected;
  const container = document.getElementById('popupCacheContainer');
  const checkbox = document.getElementById('popupUseFullscreenCacheEnabled');
  container?.classList.toggle('is-disabled', disabled);
  if (checkbox instanceof HTMLInputElement) checkbox.disabled = disabled;
}

function applyOpenModeUi(raw) {
  const mode = normalizeOpenMode(String(raw || DEFAULT_OPEN_MODE));
  setPopupControlChecked('openModePopup', mode === 'popup');
  setPopupControlChecked('openModePage', mode === 'page');
  setPopupControlChecked('openModeSidePanel', mode === 'sidepanel');
  setPopupControlChecked('openModeWindow', mode === 'window');
  updatePopupCacheDisabled();
}

function applyPopupSizeUi(widthRaw, heightRaw) {
  const widthInput = document.getElementById('popupWidthPx');
  const heightInput = document.getElementById('popupHeightPx');
  if (widthInput instanceof HTMLInputElement && widthRaw !== undefined) {
    widthInput.value = String(normalizePopupDimension(widthRaw, DEFAULT_POPUP_WIDTH_PX, MIN_POPUP_WIDTH_PX, MAX_POPUP_WIDTH_PX));
  }
  if (heightInput instanceof HTMLInputElement && heightRaw !== undefined) {
    heightInput.value = String(normalizePopupDimension(heightRaw, DEFAULT_POPUP_HEIGHT_PX, MIN_POPUP_HEIGHT_PX, MAX_POPUP_HEIGHT_PX));
  }
}

function applyPopupSectionStorage(stored = {}) {
  applyOpenModeUi(stored.openMode);
  setPopupControlChecked(
    'preferExistingFullscreenPage',
    stored.preferExistingFullscreenPage === undefined
      ? DEFAULT_PREFER_EXISTING_FULLSCREEN_PAGE
      : stored.preferExistingFullscreenPage === true
  );
  setPopupControlChecked('groupExtensionTabsEnabled', stored.groupExtensionTabsEnabled === true);
  setPopupControlChecked('toolbarPinReminderEnabled', stored.toolbarPinReminderEnabled !== false);
  setPopupControlChecked(
    'popupUseFullscreenCacheEnabled',
    stored.popupUseFullscreenCacheEnabled === undefined
      ? DEFAULT_POPUP_CACHE_ENABLED
      : !!stored.popupUseFullscreenCacheEnabled
  );
  setPopupControlChecked(
    'sidePanelUseFullscreenCacheEnabled',
    stored.sidePanelUseFullscreenCacheEnabled === undefined
      ? DEFAULT_SIDE_PANEL_CACHE_ENABLED
      : !!stored.sidePanelUseFullscreenCacheEnabled
  );
  applyPopupSizeUi(
    stored.popupWidthPx === undefined ? DEFAULT_POPUP_WIDTH_PX : stored.popupWidthPx,
    stored.popupHeightPx === undefined ? DEFAULT_POPUP_HEIGHT_PX : stored.popupHeightPx
  );
  updatePopupCacheDisabled();
}

// 「窗口与页面」不依赖模块选项与更新组件的加载，优先读取并即时响应。
async function initPopupSection() {
  document.getElementById('openCoursePwa').onclick = () => chrome.tabs.create({url:'https://s1y4x1.github.io/bjtuca/'});
  const shortcut = document.getElementById('createDesktopShortcut');
  shortcut.onclick = async () => {
    shortcut.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({type:'BJTUCA_LOCAL_LAUNCHER',action:'createDesktopShortcut'});
      if (!result?.ok) throw new Error(result?.error || '请先启用并连接本机 Bridge');
      setMsg('已添加到桌面');
    } catch (error) { setMsg(error.message, false); }
    finally { shortcut.disabled = false; }
  };
  const applyOpenMode = async () => {
    const value = normalizeOpenMode(document.querySelector('input[name="openMode"]:checked')?.value);
    await chrome.storage.local.set({ openMode: value });
    updatePopupCacheDisabled();
    setMsg('已应用更改');
  };
  const applyPopupSize = async () => {
    const widthInput = document.getElementById('popupWidthPx');
    const heightInput = document.getElementById('popupHeightPx');
    const width = normalizePopupDimension(widthInput?.value, DEFAULT_POPUP_WIDTH_PX, MIN_POPUP_WIDTH_PX, MAX_POPUP_WIDTH_PX);
    const height = normalizePopupDimension(heightInput?.value, DEFAULT_POPUP_HEIGHT_PX, MIN_POPUP_HEIGHT_PX, MAX_POPUP_HEIGHT_PX);
    if (widthInput instanceof HTMLInputElement) widthInput.value = String(width);
    if (heightInput instanceof HTMLInputElement) heightInput.value = String(height);
    await chrome.storage.local.set({ popupWidthPx: width, popupHeightPx: height });
    setMsg('已应用更改');
  };
  const bindBooleanChange = (id) => {
    document.getElementById(id)?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ [id]: !!event.currentTarget.checked });
      if (id === 'popupUseFullscreenCacheEnabled') updatePopupCacheDisabled();
      setMsg('已应用更改');
    });
  };
  for (const id of ['openModePopup', 'openModePage', 'openModeSidePanel', 'openModeWindow']) {
    document.getElementById(id)?.addEventListener('change', applyOpenMode);
  }
  for (const id of ['preferExistingFullscreenPage', 'groupExtensionTabsEnabled', 'toolbarPinReminderEnabled', 'popupUseFullscreenCacheEnabled', 'sidePanelUseFullscreenCacheEnabled']) {
    bindBooleanChange(id);
  }
  document.getElementById('popupWidthPx')?.addEventListener('change', applyPopupSize);
  document.getElementById('popupHeightPx')?.addEventListener('change', applyPopupSize);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.openMode) applyOpenModeUi(changes.openMode.newValue);
    if (changes.preferExistingFullscreenPage) {
      const value = changes.preferExistingFullscreenPage.newValue;
      setPopupControlChecked('preferExistingFullscreenPage', value === undefined ? DEFAULT_PREFER_EXISTING_FULLSCREEN_PAGE : value === true);
    }
    if (changes.groupExtensionTabsEnabled) {
      setPopupControlChecked('groupExtensionTabsEnabled', changes.groupExtensionTabsEnabled.newValue === true);
    }
    if (changes.toolbarPinReminderEnabled) {
      setPopupControlChecked('toolbarPinReminderEnabled', changes.toolbarPinReminderEnabled.newValue !== false);
    }
    if (changes.popupUseFullscreenCacheEnabled) {
      const value = changes.popupUseFullscreenCacheEnabled.newValue;
      setPopupControlChecked('popupUseFullscreenCacheEnabled', value === undefined ? DEFAULT_POPUP_CACHE_ENABLED : !!value);
      updatePopupCacheDisabled();
    }
    if (changes.sidePanelUseFullscreenCacheEnabled) {
      const value = changes.sidePanelUseFullscreenCacheEnabled.newValue;
      setPopupControlChecked('sidePanelUseFullscreenCacheEnabled', value === undefined ? DEFAULT_SIDE_PANEL_CACHE_ENABLED : !!value);
    }
    if (changes.popupWidthPx || changes.popupHeightPx) {
      applyPopupSizeUi(
        changes.popupWidthPx ? (changes.popupWidthPx.newValue ?? DEFAULT_POPUP_WIDTH_PX) : undefined,
        changes.popupHeightPx ? (changes.popupHeightPx.newValue ?? DEFAULT_POPUP_HEIGHT_PX) : undefined
      );
    }
  });
  try {
    const stored = await chrome.storage.local.get(POPUP_SECTION_STORAGE_KEYS);
    applyPopupSectionStorage(stored || {});
  } catch {}
  // 弹出窗口设置已加载完成，不等其他平台模块与分组，立即单独显示「窗口与页面」。
  document.documentElement.classList.add('options-popup-ready');
  updateOptionsSectionNavLoading();
}

function normalizeDetailCollapsedLines(value, fallback = 3, allowUnlimited = false) {
  if (allowUnlimited && (value === '' || value === null)) return null;
  if (value === '' || value === null || value === undefined) return fallback;
  const lines = Number(value);
  return Number.isFinite(lines) && lines >= 0 ? Math.trunc(lines) : fallback;
}

function normalizeParallelLimit(value, fallback = DEFAULT_PARALLEL_LIMIT) {
  if (value === '' || value === null) return '';
  const limit = Math.trunc(Number(value));
  return Number.isFinite(limit) && limit > 0 ? limit : fallback;
}

function normalizeMoocPeerReviewCount(value, fallback = DEFAULT_MOOC_PEER_REVIEW_COUNT) {
  if (value === '' || value === null || value === undefined) return fallback;
  const count = Math.trunc(Number(value));
  return Number.isFinite(count)
    ? Math.max(MIN_MOOC_PEER_REVIEW_COUNT, count)
    : fallback;
}

function updateMoocPeerReviewState() {
  const enabled = document.getElementById('injectMoocPeerReviewEnabled')?.checked === true;
  const editor = document.getElementById('moocPeerReviewCountEditor');
  const input = document.getElementById('moocPeerReviewCount');
  if (input instanceof HTMLInputElement) input.disabled = !enabled;
  if (editor instanceof HTMLElement) {
    editor.style.setProperty('opacity', enabled ? '' : '.5');
    editor.style.setProperty('pointer-events', enabled ? '' : 'none');
  }
}

const FALLBACK_OPTIONS_SECTION_ORDER = ['updater', 'appearance', 'popup', 'platforms', 'reminders', 'module:sso', 'module:ecard', 'module:campusnet', 'module:captcha', 'module:mail', 'module:academic', 'module:api', 'module:local-bridge', 'module:llm', 'module:chatroom', 'module:lepao'];
const FALLBACK_PLATFORM_ORDER = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];
const PLATFORM_ORDER_LABELS = {
  ve: '智慧课程平台',
  ykt: '雨课堂',
  mrjzy: '每日交作业',
  jlgj: '接龙管家',
  mooc: '中国大学MOOC',
  xuetangx: '学堂在线',
  citel: 'CITEL',
  phyvlab: '物理在线'
};
let currentOptionsSectionOrder = [...FALLBACK_OPTIONS_SECTION_ORDER];
let currentPlatformOrder = [...FALLBACK_PLATFORM_ORDER];
let uiOrderEditorReady = false;

function normalizeOptionsSectionOrder(raw) {
  return globalThis.BjtuUiOrder?.normalizeOptionsSections(raw)
    || [...FALLBACK_OPTIONS_SECTION_ORDER];
}

function normalizePlatformOrder(raw) {
  return globalThis.BjtuUiOrder?.normalizePlatforms(raw)
    || [...FALLBACK_PLATFORM_ORDER];
}

function getOptionsSectionsHost() {
  const main = document.getElementById('options-controlled-content');
  if (!main) return null;
  return main.querySelector(':scope > #options-content-columns') || main;
}

function getPresentOptionsSections() {
  const host = getOptionsSectionsHost();
  if (!host) return [];
  return [...host.querySelectorAll(':scope > [data-options-section]')].map((element) => ({
    id: String(element.dataset.optionsSection || ''),
    label: String(element.dataset.optionsLabel || element.querySelector('.section-title')?.textContent || element.dataset.optionsSection || '').trim(),
    element
  })).filter((item) => item.id);
}

function applyOptionsSectionOrder(order = currentOptionsSectionOrder) {
  const host = getOptionsSectionsHost();
  if (!host) return;
  const entries = getPresentOptionsSections();
  const byId = new Map(entries.map((item) => [item.id, item.element]));
  order.forEach((id) => {
    const element = byId.get(id);
    if (element) host.appendChild(element);
  });
  entries.forEach(({ id, element }) => {
    if (!order.includes(id)) host.appendChild(element);
  });
}

function applyPlatformOrderToOptions(order = currentPlatformOrder) {
  const container = document.getElementById('platform-options-title')?.parentElement;
  if (!container) return;
  const anchor = container.querySelector(':scope > .tip[data-tip-target="#platform-options-title"]');
  const beforeAnchor = (element) => {
    if (anchor) anchor.before(element);
    else container.appendChild(element);
  };
  order.forEach((id) => {
    const choice = container.querySelector(`:scope > .platform-option[data-module="${id}"]`);
    if (choice) beforeAnchor(choice);
    const detail = container.querySelector(`:scope > .platform-option-detail[data-module="${id}"]`);
    if (detail) beforeAnchor(detail);
  });
  container.querySelectorAll(':scope > .platform-option, :scope > .platform-option-detail').forEach((element) => {
    if (!order.includes(String(element.dataset.module || ''))) beforeAnchor(element);
  });
}

function createOptionsProgress() {
  const bar = document.getElementById('optionsLoadProgress');
  const tasks = new Map();
  let history;
  let finished = false;
  chrome.storage.local.get('optionsTaskTimings').catch(() => ({})).then(stored => {
    history = Object.fromEntries(Object.entries(stored.optionsTaskTimings || {})
      .filter(([, ms]) => Number.isFinite(ms) && ms > 0));
    render();
  });

  function render() {
    if (!history || !tasks.size || finished) return;
    let total = 0, done = 0;
    const next = {};
    // Reserve last visit's tasks until each group has been discovered.
    if (!tasks.get('section:general')?.ms) {
      for (const [id, ms] of Object.entries(history)) {
        if (tasks.has(id)) continue;
        if (optionsSectionNavDiscoveryComplete && !id.startsWith('section:')) continue;
        total += ms;
      }
    }
    for (const [id, task] of tasks) {
      const previous = history[id];
      if (!task.weight) {
        const group = id.split(':')[0];
        const samples = Object.entries(history);
        const peers = samples.filter(([key]) => key.split(':')[0] === group);
        const pool = peers.length ? peers : samples;
        task.weight = previous || (pool.length ? pool.reduce((sum, [, ms]) => sum + ms, 0) / pool.length : 1);
      }
      total += task.weight;
      if (!task.ms) continue;
      done += task.weight;
      next[id] = previous ? previous * .7 + task.ms * .3 : task.ms;
    }
    bar.value = done / total;
    if (done !== total) return;
    finished = true;
    setTimeout(() => { bar.hidden = true; }, 200);
    void chrome.storage.local.set({optionsTaskTimings:next}).catch(console.warn);
  }

  return function beginTask(id) {
    const start = performance.now();
    const task = {};
    tasks.set(id, task);
    render();
    return () => {
      task.ms = Math.max(1, performance.now() - start);
      render();
    };
  };
}

const beginOptionsTask = createOptionsProgress();
const finishOptionsTask = beginOptionsTask('section:general');
let finishAppearance;
let optionsSectionNavLoading = true;
let optionsSectionNavDiscoveryComplete = false;
let optionsSectionNavObserver = null;
let optionsSectionScrollFrame = 0;

function scrollOptionsSectionIntoView(target) {
  if (optionsSectionScrollFrame) {
    cancelAnimationFrame(optionsSectionScrollFrame);
    optionsSectionScrollFrame = 0;
  }
  const scroller = document.getElementById('options-controlled-content');
  if (!(scroller instanceof HTMLElement)) {
    target.scrollIntoView({ behavior: 'auto', block: 'start', inline: 'nearest' });
    return;
  }
  const startY = scroller.scrollTop;
  const targetTop = startY + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const maxScrollY = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const endY = Math.min(maxScrollY, Math.max(0, targetTop));
  const distance = endY - startY;
  if (Math.abs(distance) < 1) return;
  if (globalThis.BjtuMotion?.isEnabled?.() === false) {
    scroller.scrollTo({ top: endY, behavior: 'auto' });
    return;
  }
  const speed = Math.max(0.05, Number(globalThis.BjtuMotion?.getSpeed?.()) || 1);
  const duration = Math.max(80, 360 / speed);
  const startedAt = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    scroller.scrollTo({ top: startY + distance * eased, behavior: 'auto' });
    optionsSectionScrollFrame = progress < 1 ? requestAnimationFrame(step) : 0;
  };
  optionsSectionScrollFrame = requestAnimationFrame(step);
}

function resolveOptionsSectionNavTarget(id) {
  if (id.startsWith('platform:')) {
    const platform = id.slice('platform:'.length);
    return document.querySelector(`[data-options-section="platforms"] > .platform-option[data-module="${platform}"]`);
  }
  return getPresentOptionsSections().find((entry) => entry.id === id)?.element || null;
}

function isOptionsSectionNavEntryLoading(entry) {
  if (entry.kind === 'section' && entry.id === 'platforms') {
    const modules = globalThis.BjtuOptionsModules;
    if (typeof modules?.hasPendingPlatforms === 'function') return modules.hasPendingPlatforms();
    return optionsSectionNavLoading;
  }
  if (entry.kind === 'platform') {
    const platform = entry.id.slice('platform:'.length);
    const modules = globalThis.BjtuOptionsModules;
    if (typeof modules?.isPlatformLoading === 'function') return modules.isPlatformLoading(platform);
    return optionsSectionNavLoading;
  }
  if (entry.kind === 'section' && entry.id === 'popup'
    && document.documentElement.classList.contains('options-popup-ready')) return false;
  if (entry.kind === 'section' && entry.id.startsWith('module:')) {
    const moduleId = entry.id.slice('module:'.length);
    const modules = globalThis.BjtuOptionsModules;
    if (typeof modules?.isLoading === 'function') return modules.isLoading(moduleId);
  }
  return optionsSectionNavLoading;
}

function updateOptionsSectionNavLoading() {
  const nav = document.getElementById('optionsSectionNav');
  if (!(nav instanceof HTMLElement)) return;
  nav.querySelectorAll('.options-section-nav-btn').forEach((button) => {
    if (!(button instanceof HTMLButtonElement)) return;
    const entry = {
      id: String(button.dataset.optionsNavTarget || ''),
      kind: button.classList.contains('options-section-nav-btn--platform') ? 'platform' : 'section'
    };
    button.disabled = isOptionsSectionNavEntryLoading(entry);
  });
}

function renderOptionsSectionNav() {
  const nav = document.getElementById('optionsSectionNav');
  if (!(nav instanceof HTMLElement)) return;
  const presentSections = getPresentOptionsSections();
  const sectionsById = new Map(presentSections.map((entry) => [entry.id, entry]));
  const orderedSections = [];
  const seenSections = new Set();
  currentOptionsSectionOrder.forEach((id) => {
    const entry = sectionsById.get(id);
    if (!entry || seenSections.has(id)) return;
    seenSections.add(id);
    orderedSections.push(entry);
  });
  presentSections.forEach((entry) => {
    if (seenSections.has(entry.id)) return;
    seenSections.add(entry.id);
    orderedSections.push(entry);
  });
  const platformContainer = document.getElementById('platform-options-title')?.parentElement;
  const modules = globalThis.BjtuOptionsModules;
  const platformIds = [];
  const seenPlatformIds = new Set();
  const pushPlatformId = (id) => {
    const key = String(id || '');
    if (!key || seenPlatformIds.has(key)) return;
    seenPlatformIds.add(key);
    platformIds.push(key);
  };
  currentPlatformOrder.forEach(pushPlatformId);
  FALLBACK_PLATFORM_ORDER.forEach(pushPlatformId);
  if (platformContainer) {
    platformContainer.querySelectorAll(':scope > .platform-option[data-module]').forEach((element) => {
      pushPlatformId(element.dataset.module);
    });
  }
  const platforms = platformContainer
    ? platformIds
      .filter((id) => {
        const row = platformContainer.querySelector(`:scope > .platform-option[data-module="${id}"]`);
        if (row) return typeof modules?.isPlatformAvailable === 'function'
          ? modules.isPlatformAvailable(id) && !row.hidden
          : !row.hidden;
        if (typeof modules?.isPlatformAvailable === 'function') return modules.isPlatformAvailable(id);
        return false;
      })
      .map((id) => ({ id, label: PLATFORM_ORDER_LABELS[id] || id }))
    : [];
  const entries = [];
  orderedSections.forEach((section) => {
    entries.push({ id: section.id, label: section.label, kind: 'section' });
    if (section.id !== 'platforms') return;
    platforms.forEach((platform) => entries.push({
      id: `platform:${platform.id}`,
      label: platform.label,
      kind: 'platform'
    }));
  });
  const signature = entries.map((entry) => `${entry.kind}:${entry.id}:${entry.label}`).join('|');
  if (nav.dataset.optionsNavSignature === signature) {
    updateOptionsSectionNavLoading();
    return;
  }
  let loading = document.getElementById('optionsSectionNavLoading');
  if (!(loading instanceof HTMLElement)) {
    loading = document.createElement('span');
    loading.id = 'optionsSectionNavLoading';
    loading.className = 'options-section-nav-loading';
    loading.setAttribute('role', 'status');
    loading.setAttribute('aria-label', '正在加载选项');
    loading.innerHTML = '<span class="options-section-nav-spinner" aria-hidden="true"></span>Loading…';
  }
  nav.querySelectorAll('.options-section-nav-btn').forEach((button) => button.remove());
  entries.forEach((entry) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = entry.label;
    button.disabled = true;
    button.dataset.optionsNavTarget = entry.id;
    if (entry.kind === 'platform') {
      const id = entry.id.slice('platform:'.length);
      const key = 'platform' + id.charAt(0).toUpperCase() + id.slice(1);
      button.style.setProperty('--nav-platform', `var(--bjtu-color-${key}, ${globalThis.BjtuColors?.defaults[key] || '#64748b'})`);
    }
    button.className = entry.kind === 'platform'
      ? 'options-section-nav-btn options-section-nav-btn--platform'
      : 'options-section-nav-btn';
    button.addEventListener('click', () => {
      const target = resolveOptionsSectionNavTarget(entry.id);
      if (!(target instanceof HTMLElement)) return;
      scrollOptionsSectionIntoView(target);
    });
    nav.append(button);
  });
  nav.append(loading);
  loading.hidden = optionsSectionNavDiscoveryComplete;
  updateOptionsSectionNavLoading();
  nav.dataset.optionsNavSignature = signature;
  nav.hidden = false;
}

function setupOptionsSectionNav() {
  const main = document.getElementById('options-controlled-content');
  if (!main) return;
  optionsSectionNavLoading = true;
  optionsSectionNavDiscoveryComplete = false;
  renderOptionsSectionNav();
  if (optionsSectionNavObserver) return;
  globalThis.BjtuOptionsModules?.onLoadingChange?.(() => updateOptionsSectionNavLoading());
  optionsSectionNavObserver = new MutationObserver(() => renderOptionsSectionNav());
  optionsSectionNavObserver.observe(main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden', 'data-options-label', 'data-options-section']
  });
}

function finishOptionsSectionNavDiscovery() {
  optionsSectionNavDiscoveryComplete = true;
  const loading = document.getElementById('optionsSectionNavLoading');
  if (loading instanceof HTMLElement) loading.hidden = true;
}

function finishOptionsSectionContentLoading() {
  document.documentElement.classList.remove('options-loading', 'options-popup-ready');
  const placeholder = document.getElementById('options-loading-placeholder');
  if (placeholder instanceof HTMLElement) placeholder.hidden = true;
}

const OPTIONS_CARDS_COLLAPSED_KEY = 'optionsCardsCollapsed';
let optionsCardsCollapsed = false;
let optionsCollapseObserver = null;
const optionsExpandedSectionIds = new Set();

function getOptionsCardTitle(section) {
  if (!(section instanceof HTMLElement)) return null;
  return section.querySelector(':scope > .section-title')
    || section.querySelector(':scope > [data-options-fragment] > .section-title');
}

function applyOptionsCardsCollapsedState() {
  document.body.classList.toggle('options-cards-collapsed', optionsCardsCollapsed);
  const button = document.getElementById('optionsCollapseToggle');
  if (button instanceof HTMLButtonElement) {
    const label = optionsCardsCollapsed ? '展开' : '折叠';
    if (button.textContent !== label) button.textContent = label;
    if (button.getAttribute('aria-expanded') !== String(!optionsCardsCollapsed)) {
      button.setAttribute('aria-expanded', String(!optionsCardsCollapsed));
    }
    const ariaLabel = optionsCardsCollapsed ? '展开所有卡片' : '折叠所有卡片';
    if (button.getAttribute('aria-label') !== ariaLabel) button.setAttribute('aria-label', ariaLabel);
  }
  const host = getOptionsSectionsHost();
  if (!(host instanceof HTMLElement)) return;
  host.querySelectorAll(':scope > [data-options-section]').forEach((section) => {
    const sectionId = String(section.dataset.optionsSection || '');
    const collapsed = optionsCardsCollapsed && !optionsExpandedSectionIds.has(sectionId);
    section.classList.toggle('options-section-collapsed', collapsed);
  });
}

async function setOptionsCardsCollapsed(collapsed, persist = false) {
  optionsCardsCollapsed = !!collapsed;
  optionsExpandedSectionIds.clear();
  applyOptionsCardsCollapsedState();
  if (persist) {
    await chrome.storage.local.set({ [OPTIONS_CARDS_COLLAPSED_KEY]: optionsCardsCollapsed }).catch(() => {});
  }
}

function setOptionsSectionExpanded(section, expanded) {
  if (!optionsCardsCollapsed) return;
  const sectionId = String(section.dataset.optionsSection || '');
  if (!sectionId) return;
  if (expanded) optionsExpandedSectionIds.add(sectionId);
  else optionsExpandedSectionIds.delete(sectionId);
  applyOptionsCardsCollapsedState();
}

function setupOptionsCollapse() {
  document.getElementById('optionsCollapseToggle')?.addEventListener('click', () => {
    void setOptionsCardsCollapsed(!optionsCardsCollapsed, true);
  });
  void (async () => {
    try {
      const stored = await chrome.storage.local.get(OPTIONS_CARDS_COLLAPSED_KEY);
      optionsCardsCollapsed = stored?.[OPTIONS_CARDS_COLLAPSED_KEY] === true;
    } catch {}
    applyOptionsCardsCollapsedState();
  })();
  const main = document.getElementById('options-controlled-content');
  if (main instanceof HTMLElement && !optionsCollapseObserver) {
    optionsCollapseObserver = new MutationObserver(() => applyOptionsCardsCollapsedState());
    optionsCollapseObserver.observe(main, { childList: true, subtree: true });
  }
  document.addEventListener('click', (event) => {
    if (!optionsCardsCollapsed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('.module-options-page-link')) return;
    const title = target.closest('.section-title');
    if (!title) return;
    const section = title.closest('#options-content-columns > [data-options-section], #options-controlled-content > [data-options-section]');
    if (!(section instanceof HTMLElement)) return;
    setOptionsSectionExpanded(section, section.classList.contains('options-section-collapsed'));
  }, true);
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !changes[OPTIONS_CARDS_COLLAPSED_KEY]) return;
    optionsCardsCollapsed = changes[OPTIONS_CARDS_COLLAPSED_KEY].newValue === true;
    optionsExpandedSectionIds.clear();
    applyOptionsCardsCollapsedState();
  });
}

function finishOptionsSectionNavLoading() {
  optionsSectionNavLoading = false;
  finishOptionsSectionNavDiscovery();
  updateOptionsSectionNavLoading();
}

function renderUiOrderList(containerId, entries, group) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.replaceChildren();
  entries.forEach((entry, index) => {
    const item = document.createElement('div');
    item.className = 'ui-order-item';
    item.draggable = true;
    item.dataset.orderId = entry.id;
    item.dataset.orderGroup = group;
    item.innerHTML = `
      <span class="ui-order-grip" title="拖动排序" aria-hidden="true">⋮⋮</span>
      <span class="ui-order-label"></span>
      <button type="button" class="ui-order-move" data-direction="-1" title="上移" aria-label="上移">↑</button>
      <button type="button" class="ui-order-move" data-direction="1" title="下移" aria-label="下移">↓</button>`;
    item.querySelector('.ui-order-label').textContent = entry.label;
    item.querySelector('[data-direction="-1"]').disabled = index === 0;
    item.querySelector('[data-direction="1"]').disabled = index === entries.length - 1;
    container.appendChild(item);
  });
}

function getVisibleOptionsOrderEntries() {
  const labels = new Map(getPresentOptionsSections().map((item) => [item.id, item.label]));
  return currentOptionsSectionOrder
    .filter((id) => labels.has(id))
    .map((id) => ({ id, label: labels.get(id) }));
}

function getVisiblePlatformOrderEntries() {
  const available = globalThis.__bjtuAvailableModules || {};
  return currentPlatformOrder
    .filter((id) => available[id] === true)
    .map((id) => ({ id, label: PLATFORM_ORDER_LABELS[id] || id }));
}

function renderUiOrderEditor() {
  renderUiOrderList('optionsSectionOrderList', getVisibleOptionsOrderEntries(), 'sections');
  renderUiOrderList('platformOrderList', getVisiblePlatformOrderEntries(), 'platforms');
}

function applyInstalledModuleListOrder(
  sectionOrder = currentOptionsSectionOrder,
  platformOrder = currentPlatformOrder
) {
  const list = document.getElementById('installedModuleList');
  const definitions = globalThis.BjtuModuleRegistry?.definitions || {};
  if (!(list instanceof HTMLElement)) return;
  const items = new Map([...list.querySelectorAll(':scope > .installed-module-item')]
    .map((item) => [String(item.dataset.moduleId || ''), item]));
  buildInstalledModuleOrderedIds(definitions, sectionOrder, platformOrder).forEach((id) => {
    const item = items.get(id);
    if (item) list.appendChild(item);
  });
}

async function saveUiOrder(group, visibleOrder) {
  if (group === 'sections') {
    const visibleSet = new Set(visibleOrder);
    currentOptionsSectionOrder = normalizeOptionsSectionOrder([
      ...visibleOrder,
      ...currentOptionsSectionOrder.filter((id) => !visibleSet.has(id))
    ]);
    applyOptionsSectionOrder();
    await chrome.storage.local.set({ optionsSectionOrder: currentOptionsSectionOrder });
  } else {
    const visibleSet = new Set(getVisiblePlatformOrderEntries().map((entry) => entry.id));
    const reorderedVisible = [...visibleOrder];
    currentPlatformOrder = normalizePlatformOrder(currentPlatformOrder.map((id) => (
      visibleSet.has(id) ? reorderedVisible.shift() : id
    )));
    applyPlatformOrderToOptions();
    await chrome.storage.local.set({ platformOrder: currentPlatformOrder });
  }
  applyInstalledModuleListOrder();
  renderUiOrderEditor();
  renderOptionsSectionNav();
  setMsg('已应用排序');
}

function setupUiOrderEditor(rawSectionOrder, rawPlatformOrder) {
  currentOptionsSectionOrder = normalizeOptionsSectionOrder(rawSectionOrder);
  currentPlatformOrder = normalizePlatformOrder(rawPlatformOrder);
  applyOptionsSectionOrder();
  applyPlatformOrderToOptions();
  renderUiOrderEditor();
  renderOptionsSectionNav();
  if (uiOrderEditorReady) return;
  uiOrderEditorReady = true;

  let dragged = null;
  document.querySelectorAll('.ui-order-list').forEach((list) => {
    let dropTarget = null;
    let dropAfter = false;
    let itemDocumentMidpoints = new Map();

    list.addEventListener('click', (event) => {
      const button = event.target.closest('.ui-order-move');
      const item = button?.closest('.ui-order-item');
      if (!button || !item) return;
      const group = String(item.dataset.orderGroup || '');
      const entries = group === 'sections' ? getVisibleOptionsOrderEntries() : getVisiblePlatformOrderEntries();
      const ids = entries.map((entry) => entry.id);
      const index = ids.indexOf(String(item.dataset.orderId || ''));
      const targetIndex = index + Number(button.dataset.direction || 0);
      if (index < 0 || targetIndex < 0 || targetIndex >= ids.length) return;
      [ids[index], ids[targetIndex]] = [ids[targetIndex], ids[index]];
      void saveUiOrder(group, ids);
    });
    const clearDropIndicator = () => {
      if (dropTarget) dropTarget.classList.remove('drop-before', 'drop-after');
      dropTarget = null;
      dropAfter = false;
    };
    const setDropIndicator = (target, insertAfter) => {
      if (dropTarget === target && dropAfter === insertAfter) return;
      clearDropIndicator();
      dropTarget = target;
      dropAfter = insertAfter;
      target.classList.add(insertAfter ? 'drop-after' : 'drop-before');
    };
    const isAfterItemMidpoint = (item, clientY) => {
      const id = String(item.dataset.orderId || '');
      let midpoint = itemDocumentMidpoints.get(id);
      if (!Number.isFinite(midpoint)) {
        const rect = item.getBoundingClientRect();
        midpoint = rect.top + window.scrollY + rect.height / 2;
        itemDocumentMidpoints.set(id, midpoint);
      }
      return clientY + window.scrollY > midpoint;
    };
    list.addEventListener('dragstart', (event) => {
      const item = event.target.closest('.ui-order-item');
      if (!item) return;
      dragged = { id: String(item.dataset.orderId || ''), group: String(item.dataset.orderGroup || '') };
      item.classList.add('dragging');
      itemDocumentMidpoints = new Map([...list.querySelectorAll(':scope > .ui-order-item')].map((entry) => {
        const rect = entry.getBoundingClientRect();
        return [String(entry.dataset.orderId || ''), rect.top + window.scrollY + rect.height / 2];
      }));
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragged.id);
      }
    });
    list.addEventListener('dragend', (event) => {
      event.target.closest('.ui-order-item')?.classList.remove('dragging');
      clearDropIndicator();
      itemDocumentMidpoints.clear();
      dragged = null;
    });
    list.addEventListener('dragover', (event) => {
      const target = event.target.closest('.ui-order-item');
      if (!target || !dragged || target.dataset.orderGroup !== dragged.group) return;
      event.preventDefault();
      if (target.dataset.orderId === dragged.id) {
        clearDropIndicator();
        return;
      }
      setDropIndicator(target, isAfterItemMidpoint(target, event.clientY));
    });
    list.addEventListener('dragleave', (event) => {
      if (!list.contains(event.relatedTarget)) clearDropIndicator();
    });
    list.addEventListener('drop', (event) => {
      const target = event.target.closest('.ui-order-item');
      if (!target || !dragged || target.dataset.orderGroup !== dragged.group) return;
      event.preventDefault();
      const draggedId = dragged.id;
      const draggedGroup = dragged.group;
      const insertAfter = dropTarget === target
        ? dropAfter
        : isAfterItemMidpoint(target, event.clientY);
      clearDropIndicator();
      const entries = draggedGroup === 'sections' ? getVisibleOptionsOrderEntries() : getVisiblePlatformOrderEntries();
      const ids = entries.map((entry) => entry.id).filter((id) => id !== draggedId);
      const targetIndex = ids.indexOf(String(target.dataset.orderId || ''));
      if (targetIndex < 0) return;
      ids.splice(targetIndex + (insertAfter ? 1 : 0), 0, draggedId);
      void saveUiOrder(draggedGroup, ids);
    });
  });
}

function formatModuleBytes(bytes) {
  return globalThis.BjtuFileSizeEmphasis.formatBytes(bytes);
}

function escapeOptionsHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
  ));
}

function renderInstalledModuleFileSize(bytes) {
  const safeBytes = Math.max(0, Number(bytes) || 0);
  const style = globalThis.BjtuFileSizeEmphasis.buildBytesStyle(safeBytes);
  const text = typeof globalThis.formatDownloadBytes === 'function'
    ? globalThis.formatDownloadBytes(safeBytes)
    : formatModuleBytes(safeBytes);
  return `<span class="file-size-emphasis" data-file-size-bytes="${safeBytes}" style="${escapeOptionsHtml(style)}">${escapeOptionsHtml(text)}</span>`;
}

function buildInstalledModuleProgressHtml(state) {
  if (!state) return '';
  if (state.mode === 'download') {
    const separator = state.total > 0
      ? ` <span class="option-download-progress-separator">/</span> ${renderInstalledModuleFileSize(state.total)}`
      : '';
    return `正在下载程序包：${renderInstalledModuleFileSize(state.completed)}${separator}`;
  }
  if (state.mode === 'write') {
    return `正在安装模块：${state.completed} / ${state.total}${state.path ? ` · ${escapeOptionsHtml(state.path)}` : ''}`;
  }
  return escapeOptionsHtml(state.text);
}

let installedModuleProgressState = null;

window.addEventListener('bjtu-theme-change', () => {
  if (!installedModuleProgressState) return;
  const label = document.getElementById('installedModuleProgressLabel');
  if (label instanceof HTMLElement) {
    label.innerHTML = buildInstalledModuleProgressHtml(installedModuleProgressState);
  }
});

const INSTALLABLE_PLATFORM_MODULE_IDS = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];

// 已安装模块列表遵循「排序」编辑器的顺序：六个平台在「平台显示与加载」所在位置展开，
// 更新组件在「更新」所在位置，其余模块在各自模块选项所在位置。
function buildInstalledModuleOrderedIds(definitions, rawSectionOrder, rawPlatformOrder) {
  const sectionOrder = normalizeOptionsSectionOrder(rawSectionOrder);
  const platformOrder = normalizePlatformOrder(rawPlatformOrder);
  const ids = Object.keys(definitions || {});
  const byId = new Set(ids);
  const ordered = [];
  const seen = new Set();
  const push = (id) => {
    const key = String(id || '');
    if (byId.has(key) && !seen.has(key)) {
      seen.add(key);
      ordered.push(key);
    }
  };
  for (const sectionId of sectionOrder) {
    if (sectionId === 'platforms') {
      platformOrder.forEach(push);
      INSTALLABLE_PLATFORM_MODULE_IDS.forEach(push);
    } else if (sectionId === 'updater') {
      push('updater');
    } else if (sectionId.startsWith('module:')) {
      push(sectionId.slice('module:'.length));
    }
  }
  ids.forEach(push);
  return ordered;
}

async function getInstalledModuleOrderedIds(definitions) {
  const stored = await chrome.storage.local.get(['optionsSectionOrder', 'platformOrder']).catch(() => ({}));
  return buildInstalledModuleOrderedIds(
    definitions,
    stored?.optionsSectionOrder,
    stored?.platformOrder
  );
}

async function setupInstalledModuleOptions() {
  const list = document.getElementById('installedModuleList');
  const applyButton = document.getElementById('applyInstalledModules');
  const status = document.getElementById('installedModuleStatus');
  const progressElement = document.getElementById('installedModuleProgress');
  const progressLabel = document.getElementById('installedModuleProgressLabel');
  const progressBar = document.getElementById('installedModuleProgressBar');
  if (!(list instanceof HTMLElement) || !(applyButton instanceof HTMLButtonElement)) return;

  const updateProgress = ({ visible = true, label = '', mode = 'plain', completed = 0, total = 0, path = '' } = {}) => {
    void chrome.runtime.sendMessage({type:'BJTU_UPDATER_ICON_PROGRESS',progress:!visible || mode==='plain'?{status:'complete'}:
      mode==='download'?{status:'downloading',loaded:completed,total}:{status:'installing',completedBytes:completed,totalBytes:total}}).catch(()=>{});
    if (!(progressElement instanceof HTMLElement)
        || !(progressLabel instanceof HTMLElement)
        || !(progressBar instanceof HTMLElement)) return;
    progressElement.hidden = !visible;
    if (!visible) {
      installedModuleProgressState = null;
      return;
    }
    installedModuleProgressState = { mode, text: label, completed: Math.max(0, Number(completed) || 0), total: Math.max(0, Number(total) || 0), path };
    progressLabel.innerHTML = buildInstalledModuleProgressHtml(installedModuleProgressState);
    const determinate = Number(total) > 0;
    progressElement.classList.toggle('is-indeterminate', !determinate);
    progressBar.style.width = determinate
      ? `${Math.min(100, Math.max(0, Number(completed) || 0) / Number(total) * 100)}%`
      : '';
  };

  const definitions = globalThis.BjtuModuleRegistry?.definitions || {};
  const updaterReady = await globalThis.__bjtuUpdaterReady;
  let updateDirectoryHandle = await globalThis.BjtuUpdateFileSystem?.readDirectoryHandle?.().catch(() => null) || null;
  if (updaterReady && globalThis.BjtuUpdaterModuleManager?.prepare) {
    updateDirectoryHandle = await globalThis.BjtuUpdaterModuleManager.prepare().catch(() => null) || updateDirectoryHandle;
  }
  let hasUpdateDirectoryPermission = false;
  if (updateDirectoryHandle && typeof updateDirectoryHandle.queryPermission === 'function') {
    try {
      hasUpdateDirectoryPermission = await updateDirectoryHandle.queryPermission({ mode: 'readwrite' }) === 'granted';
    } catch {
      hasUpdateDirectoryPermission = false;
    }
  }
  const installedFiles = await globalThis.BjtuModuleRegistry.installed;
  const installed = new Set(Object.keys(definitions).filter((id) => installedFiles[id] === true));
  list.innerHTML = '';
  const orderedIds = await getInstalledModuleOrderedIds(definitions);
  let moduleSizes = null;
  if (updaterReady && hasUpdateDirectoryPermission && typeof globalThis.BjtuUpdaterModuleManager?.managedModuleSizes === 'function') {
    try {
      moduleSizes = await globalThis.BjtuUpdaterModuleManager.managedModuleSizes(orderedIds) || {};
    } catch {
      moduleSizes = null;
    }
  }
  orderedIds.forEach((id) => {
    const definition = definitions[id];
    if (!definition) return;
    const label = document.createElement('label');
    label.className = 'installed-module-item';
    label.dataset.moduleId = id;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = id;
    checkbox.checked = installed.has(id);
    checkbox.disabled = installed.has(id) && (id === 've' || id === 'updater');
    label.append(checkbox, document.createTextNode(definition.label || id));
    if (installed.has(id) && moduleSizes) {
      const bytes = Math.max(0, Number(moduleSizes[String(id || '').toLowerCase()]) || 0);
      const size = document.createElement('span');
      size.className = 'installed-module-size';
      size.innerHTML = renderInstalledModuleFileSize(bytes);
      label.append(size);
    }
    list.appendChild(label);
  });

  const selectedIds = () => [...list.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
  const hasChanges = () => {
    const selected = new Set(selectedIds());
    return Object.keys(definitions).some((id) => selected.has(id) !== installed.has(id));
  };
  const refreshButton = () => { applyButton.disabled = !hasChanges(); };
  list.addEventListener('click', (event) => {
    const item = event.target instanceof Element
      ? event.target.closest('.installed-module-item')
      : null;
    if (!(item instanceof HTMLElement)
        || !installed.has(item.dataset.moduleId || '')
        || !['ve', 'updater'].includes(item.dataset.moduleId || '')) return;
    event.preventDefault();
    setMsg('不可卸载此模块，但您可前往扩展安装目录手动删除，可能引发异常问题', false);
  });
  list.addEventListener('change', (event) => {
    globalThis.BjtuModuleRegistry.syncSelection(list, event.target);
    refreshButton();
  });
  globalThis.BjtuModuleRegistry.syncSelection(list);
  refreshButton();
  if (status instanceof HTMLElement) status.textContent = `已安装 ${installed.size} 个模块。取消勾选可卸载，勾选未安装模块可安装。`;

  applyButton.addEventListener('click', async () => {
    if (!hasChanges()) return;
    applyButton.disabled = true;
    list.querySelectorAll('input').forEach((input) => { input.disabled = true; });
    if (status instanceof HTMLElement) status.style.display = 'none';
    updateProgress({ label: '正在准备模块更改…' });
    try {
      const manager = updaterReady && globalThis.BjtuUpdaterModuleManager;
      if (!manager?.applyModuleSelection) throw new Error('updater 模块未能加载');
      const result = await manager.applyModuleSelection({
        selected: selectedIds(),
        installed: [...installed],
        onProgress(progress) {
          if (progress.phase === 'download') {
            updateProgress({
              mode: 'download',
              completed: Math.max(0, Number(progress.loaded) || 0),
              total: Math.max(0, Number(progress.total) || 0)
            });
          } else if (progress.phase === 'write') {
            updateProgress({
              mode: 'write',
              completed: Math.max(0, Number(progress.completed) || 0),
              total: Math.max(0, Number(progress.total) || 0),
              path: String(progress.path || '')
            });
          }
        }
      });
      const changes = [
        result.added.length ? `安装 ${result.added.length} 个` : '',
        result.removed.length ? `卸载 ${result.removed.length} 个` : ''
      ].filter(Boolean).join('，');
      const reloadRequired = result.reload !== false;
      const completionText = reloadRequired
        ? `模块更改完成（${changes}），正在重新加载扩展…`
        : `模块更改完成（${changes}），正在刷新已打开的全屏页面…`;
      if (status instanceof HTMLElement) status.textContent = completionText;
      updateProgress({
        label: completionText,
        completed: 1,
        total: 1
      });
      setMsg(`模块更改完成：${changes}`);
      if (reloadRequired) {
        const popup = new URLSearchParams(location.search).get('popup') === '1';
        const uninstallView = document.body.classList.contains('uninstall-settings-view');
        const embeddedInApp = window.frameElement?.matches('#app-options-dialog > iframe, .window-options > iframe');
        await chrome.runtime.sendMessage({
          type: 'PREPARE_APP_RESTORE_AFTER_RELOAD',
          payload: {
            source: 'module-selection',
            fileCount: Number(result.written || 0),
            restoreOptionsPath: popup || uninstallView || embeddedInApp ? '' : 'options/options.html',
            restoreAppOptions: !popup && !!embeddedInApp && window.parent.location.hash === '#options',
            ...(uninstallView ? {reopenApp:true,openUninstall:true} : {})
          }
        });
        setTimeout(async () => {
          await chrome.runtime.sendMessage({ type: 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE' }).catch(() => null);
          chrome.runtime.reload();
        }, 1000);
      } else {
        for (const id of result.removed) installed.delete(id);
        for (const id of result.added) installed.add(id);
        const availableModules = Object.fromEntries(Object.keys(definitions).map(id =>
          [id, [...globalThis.BjtuModuleRegistry.withDependencies([id])].every(dep => installed.has(dep))]));
        globalThis.dispatchEvent(new CustomEvent('bjtu-modules-changed', {
          detail: { available: availableModules, selected: selectedIds(), result }
        }));
        await chrome.runtime.sendMessage({ type: 'REFRESH_OPEN_APP_PAGES', moduleChange:true,
          openUninstall:document.body.classList.contains('uninstall-settings-view') }).catch(() => null);
        if (status instanceof HTMLElement) status.textContent = `模块更改完成（${changes}）`;
        updateProgress({ visible: false });
      }
    } catch (error) {
      if (status instanceof HTMLElement) {
        status.style.display = '';
        status.textContent = `模块更改失败：${String(error?.message || error)}`;
      }
      updateProgress({ visible: false });
      setMsg(`模块更改失败：${String(error?.message || error)}`, false);
      list.querySelectorAll('input').forEach((input) => {
        input.disabled = installed.has(input.value) && (input.value === 've' || input.value === 'updater');
      });
      refreshButton();
    }
  });
}

const EXTENSION_RUNTIME_STORAGE_KEYS = ['extensionInstalledAt', 'extensionLastReloadedAt', 'installedRelease.applied'];

function formatExtensionRuntimeTime(value) {
  const timestamp = Number(value);
  if (!(timestamp > 0)) return '尚未记录';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '尚未记录';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function renderExtensionRuntimeInfo() {
  const versionEl = document.getElementById('extension-version');
  const installedEl = document.getElementById('extension-installed-at');
  const reloadedEl = document.getElementById('extension-reloaded-at');
  if (!versionEl || !installedEl || !reloadedEl) return;
  const manifest = chrome.runtime.getManifest();
  const stored = await BjtuUpdateState.storage.get(EXTENSION_RUNTIME_STORAGE_KEYS).catch(() => ({}));
  const appliedVersion = String(stored['installedRelease.applied']?.ver || '').replace(/^v/i, '');
  const appliedParts = appliedVersion.split('.').map(Number);
  const runtimeParts = String(manifest.version || '').split('.').map(Number);
  const versionDifference = Array.from({ length: 4 }, (_, index) => (
    (appliedParts[index] || 0) - (runtimeParts[index] || 0)
  )).find((difference) => difference !== 0) || 0;
  versionEl.textContent = versionDifference > 0 ? appliedVersion : (manifest.version_name || manifest.version || '未知');
  installedEl.textContent = formatExtensionRuntimeTime(stored.extensionInstalledAt);
  reloadedEl.textContent = formatExtensionRuntimeTime(stored.extensionLastReloadedAt);
}

BjtuUpdateState.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && EXTENSION_RUNTIME_STORAGE_KEYS.some((key) => changes[key])) {
    void renderExtensionRuntimeInfo();
  }
});

async function initPlatformOptions() {
  const PLATFORM_IDS = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];
  const modules = globalThis.BjtuOptionsModules;
  const platformInitialized = new Set();
  const capOf = (platform) => platform.charAt(0).toUpperCase() + platform.slice(1);
  const byId = (id) => document.getElementById(id);
  const setChecked = (id, checked) => {
    const element = byId(id);
    if (element instanceof HTMLInputElement) element.checked = !!checked;
  };
  const applyBooleanUi = (id, raw, fallback = true) => {
    const element = byId(id);
    if (!(element instanceof HTMLInputElement)) return;
    element.checked = raw === undefined ? fallback : !!raw;
  };
  const setRadioGroup = (name, selected) => {
    document.querySelectorAll(`input[name="${name}"]`).forEach((input) => {
      input.checked = input.value === selected;
    });
  };
  const setSelectValue = (id, value, fallback) => {
    const select = byId(id);
    if (select instanceof HTMLSelectElement) select.value = String(value ?? fallback ?? '');
  };
  const setInputValue = (id, value) => {
    const input = byId(id);
    if (input instanceof HTMLInputElement) input.value = String(value ?? '');
  };

  let currentMrjzyAutoLoginAccount = '';
  let currentMrjzyAutoLoginClass = '';
  let mrjzySavedAccounts = [];

  const updateMrjzyAutoLoginDisabled = () => {
    const detail = byId('mrjzyPlatformDetail');
    const visible = byId('showMrjzy')?.checked === true;
    const enabled = byId('mrjzyAutoLoginEnabled')?.checked === true;
    detail?.classList.toggle('is-disabled', !visible);
    const autoInput = byId('mrjzyAutoLoginEnabled');
    if (autoInput instanceof HTMLInputElement) {
      autoInput.disabled = !visible;
      autoInput.closest('label')?.classList.toggle('is-disabled', !visible);
    }
    const accountSelect = byId('mrjzyAutoLoginAccount');
    if (accountSelect instanceof HTMLSelectElement) {
      accountSelect.disabled = !visible || !enabled;
    }
    const classSelect = byId('mrjzyAutoLoginClass');
    if (classSelect instanceof HTMLSelectElement) {
      classSelect.disabled = !visible || !enabled || !classSelect.value;
    }
  };

  const saveMrjzySelectedClass = async () => {
    const [openId = '', classId = ''] = String(currentMrjzyAutoLoginClass || '').split('\u001f');
    if (!currentMrjzyAutoLoginAccount || !openId) return;
    await chrome.runtime.sendMessage({
      type: 'MRJZY_SELECTED_IDENTITY',
      payload: {
        phone: currentMrjzyAutoLoginAccount,
        openId,
        classId
      }
    }).catch(() => null);
  };

  const renderMrjzyAutoLoginClasses = async () => {
    const classSelect = byId('mrjzyAutoLoginClass');
    if (!(classSelect instanceof HTMLSelectElement)) return;
    const account = mrjzySavedAccounts.find((item) => item.phone === currentMrjzyAutoLoginAccount) || null;
    const choices = (Array.isArray(account?.identities) ? account.identities : []).flatMap((identity) => {
      const classes = Array.isArray(identity?.classes) && identity.classes.length ? identity.classes : [null];
      return classes.map((classInfo) => ({
        value: `${String(identity?.openId || '').trim()}\u001f${String(classInfo?.classId || '').trim()}`,
        label: [classInfo?.name, identity?.schoolName].filter(Boolean).join(' · ')
      })).filter((choice) => !choice.value.startsWith('\u001f'));
    });
    const previous = currentMrjzyAutoLoginClass;
    classSelect.replaceChildren();
    if (!choices.length) {
      classSelect.append(new Option('暂无已保存班级', ''));
      currentMrjzyAutoLoginClass = '';
    } else {
      choices.forEach((choice) => classSelect.append(new Option(choice.label || '未命名班级', choice.value)));
      const savedIdentityValue = `${String(account?.selectedOpenId || '').trim()}\u001f${String(account?.selectedClassId || '').trim()}`;
      currentMrjzyAutoLoginClass = choices.some((choice) => choice.value === previous)
        ? previous
        : choices.some((choice) => choice.value === savedIdentityValue) ? savedIdentityValue : choices[0].value;
      classSelect.value = currentMrjzyAutoLoginClass;
    }
    classSelect.title = classSelect.selectedOptions[0]?.textContent || '';
    if (currentMrjzyAutoLoginClass !== previous) {
      await chrome.storage.local.set({ mrjzyAutoLoginClass: currentMrjzyAutoLoginClass });
      await saveMrjzySelectedClass();
    }
    updateMrjzyAutoLoginDisabled();
  };

  const renderMrjzyAutoLoginAccounts = async () => {
    const accountSelect = byId('mrjzyAutoLoginAccount');
    if (!(accountSelect instanceof HTMLSelectElement)) return;
    const response = await chrome.runtime.sendMessage({ type: 'MRJZY_GET_SAVED_ACCOUNTS' }).catch(() => null);
    const saved = response?.ok && Array.isArray(response.accounts) ? response.accounts : [];
    mrjzySavedAccounts = saved;
    const selected = currentMrjzyAutoLoginAccount;
    accountSelect.replaceChildren();
    if (!saved.length) {
      accountSelect.append(new Option('暂无已保存密码的账号', ''));
      currentMrjzyAutoLoginAccount = '';
    } else {
      saved.forEach((account) => accountSelect.append(new Option(
        [account.phone, account.userName].filter(Boolean).join(' '), account.phone
      )));
      currentMrjzyAutoLoginAccount = saved.some((account) => account.phone === selected)
        ? selected : saved[0].phone;
      accountSelect.value = currentMrjzyAutoLoginAccount;
    }
    accountSelect.title = accountSelect.selectedOptions[0]?.textContent || '';
    if (currentMrjzyAutoLoginAccount !== selected) {
      await chrome.storage.local.set({ mrjzyAutoLoginAccount: currentMrjzyAutoLoginAccount });
    }
    await renderMrjzyAutoLoginClasses();
    updateMrjzyAutoLoginDisabled();
  };

  const updatePlatformDetailDisabled = () => {
    const visibleState = {};
    PLATFORM_IDS.forEach((key) => {
      const showInput = byId(`show${capOf(key)}`);
      if (!(showInput instanceof HTMLInputElement)) {
        visibleState[key] = null;
        return;
      }
      const shown = !!showInput.checked;
      visibleState[key] = shown;
      const enableInput = byId(`enable${capOf(key)}`);
      if (enableInput instanceof HTMLInputElement) {
        if (!shown) enableInput.checked = false;
        enableInput.disabled = !shown;
        enableInput.closest('label')?.classList.toggle('is-disabled', !shown);
      }
    });
    if (visibleState.ve !== null) {
      ['autoLoadCourseResourcesEnabled', 'linkQrEnabled', 'headerQrEnabled'].forEach((id) => {
        const input = byId(id);
        if (!(input instanceof HTMLInputElement)) return;
        input.disabled = !visibleState.ve;
        input.closest('label')?.classList.toggle('is-disabled', !visibleState.ve);
      });
    }
    Object.entries(PLATFORM_AUTO_LOGIN_OPTION_IDS).forEach(([platform, id]) => {
      const input = byId(id);
      if (!(input instanceof HTMLInputElement) || visibleState[platform] == null) return;
      input.disabled = !visibleState[platform];
      input.closest('label')?.classList.toggle('is-disabled', !visibleState[platform]);
    });
    updateMrjzyAutoLoginDisabled();
    if (visibleState.citel != null) {
      document.querySelectorAll('#citelPlatformDetail input:not(#enableCitel)').forEach((input) => {
        input.disabled = !visibleState.citel;
      });
    }
    if (visibleState.phyvlab != null) {
      document.querySelectorAll('#phyvlabPlatformDetail input:not(#enablePhyvlab)').forEach((input) => {
        input.disabled = !visibleState.phyvlab;
      });
    }
    document.querySelectorAll('.ykt-activity-type').forEach((input) => {
      if (visibleState.ykt == null) return;
      input.disabled = !visibleState.ykt;
      input.closest('label')?.classList.toggle('is-disabled', !visibleState.ykt);
    });
    if (visibleState.xuetangx != null) {
      document.querySelectorAll('.xuetangx-course-status, .xuetangx-activity-type').forEach((input) => {
        input.disabled = !visibleState.xuetangx;
        input.closest('label')?.classList.toggle('is-disabled', !visibleState.xuetangx);
      });
      const secondCsrfInput = byId('xuetangxSecondCsrfToken');
      if (secondCsrfInput instanceof HTMLInputElement) secondCsrfInput.disabled = !visibleState.xuetangx;
      const secondSessionInput = byId('xuetangxSecondSessionId');
      if (secondSessionInput instanceof HTMLInputElement) secondSessionInput.disabled = !visibleState.xuetangx;
      document.querySelectorAll('.xuetangx-secret-toggle').forEach((button) => {
        button.disabled = !visibleState.xuetangx;
      });
      const useCurrentAccountButton = byId('xuetangxUseCurrentAccountAsSecondButton');
      if (useCurrentAccountButton instanceof HTMLButtonElement) useCurrentAccountButton.disabled = !visibleState.xuetangx;
    }
    const jlgjDark = byId('jlgjDarkModeEnabled');
    const alwaysDark = byId('jlgjAlwaysDarkModeEnabled');
    if (jlgjDark instanceof HTMLInputElement) {
      const extensionDark = document.documentElement.dataset.colorScheme === 'dark';
      jlgjDark.disabled = !extensionDark;
      jlgjDark.closest('label')?.classList.toggle('is-disabled', jlgjDark.disabled);
    }
    if (alwaysDark instanceof HTMLInputElement) {
      alwaysDark.disabled = !(jlgjDark instanceof HTMLInputElement && jlgjDark.checked)
        || (jlgjDark instanceof HTMLInputElement && jlgjDark.disabled);
      alwaysDark.closest('label')?.classList.toggle('is-disabled', alwaysDark.disabled);
    }
  };

  const applyPlatformEnabledUi = (raw) => {
    const enabled = normalizePlatformEnabled(raw);
    PLATFORM_IDS.forEach((platform) => {
      if (platformInitialized.has(platform)) setChecked(`enable${capOf(platform)}`, enabled[platform]);
    });
  };

  const applyPlatformVisibleUi = (raw) => {
    const visible = normalizePlatformVisible(raw);
    PLATFORM_IDS.forEach((platform) => {
      if (platformInitialized.has(platform)) setChecked(`show${capOf(platform)}`, visible[platform]);
    });
    updatePlatformDetailDisabled();
  };

  const applyPlatformEnabledFor = async (platform) => {
    const cap = capOf(platform);
    const showChecked = byId(`show${cap}`)?.checked === true;
    const enableChecked = byId(`enable${cap}`)?.checked === true;
    const stored = await BjtuUpdateState.storage.get(['platformEnabled']);
    const pe = normalizePlatformEnabled(stored.platformEnabled);
    pe[platform] = showChecked && enableChecked;
    await chrome.storage.local.set({ platformEnabled: pe });
    await chrome.storage.sync.remove(['platformEnabled']).catch(() => {});
    setMsg('已应用更改');
  };

  const applyPlatformVisibleFor = async (platform) => {
    const cap = capOf(platform);
    const showInput = byId(`show${cap}`);
    const enableInput = byId(`enable${cap}`);
    const shown = showInput instanceof HTMLInputElement && showInput.checked;
    if (!shown && enableInput instanceof HTMLInputElement) enableInput.checked = false;
    const stored = await BjtuUpdateState.storage.get(['platformVisible', 'platformEnabled']);
    const visible = normalizePlatformVisible(stored.platformVisible);
    const pe = normalizePlatformEnabled(stored.platformEnabled);
    visible[platform] = shown;
    pe[platform] = shown && enableInput instanceof HTMLInputElement && enableInput.checked;
    await chrome.storage.local.set({ platformVisible: visible, platformEnabled: pe });
    await chrome.storage.sync.remove(['platformEnabled']).catch(() => {});
    updatePlatformDetailDisabled();
    setMsg('已应用更改');
  };

  const bindPlatformBase = (platform) => {
    const cap = capOf(platform);
    byId(`enable${cap}`)?.addEventListener('change', () => applyPlatformEnabledFor(platform));
    byId(`show${cap}`)?.addEventListener('change', () => applyPlatformVisibleFor(platform));
    const autoLoginId = PLATFORM_AUTO_LOGIN_OPTION_IDS[platform];
    if (!autoLoginId) return;
    byId(autoLoginId)?.addEventListener('change', async (event) => {
      const checked = !!event.currentTarget.checked;
      await chrome.storage.local.set({ [autoLoginId]: checked });
      setMsg(checked
        ? `已启用${PLATFORM_ORDER_LABELS[platform]}登录失效后自动登录`
        : `已关闭${PLATFORM_ORDER_LABELS[platform]}登录失效后自动登录`);
    });
  };

  const applyInitialBase = (platform, state, autoLoginValue) => {
    const cap = capOf(platform);
    setChecked(`show${cap}`, !!state.visible[platform]);
    setChecked(`enable${cap}`, !!state.effective[platform]);
    const autoLoginId = PLATFORM_AUTO_LOGIN_OPTION_IDS[platform];
    if (!autoLoginId) return;
    const value = autoLoginValue === undefined
      ? DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY[platform]
      : autoLoginValue === true;
    setChecked(autoLoginId, value);
  };

  const platformStatePromise = (async () => {
    const [stored] = await Promise.all([
      BjtuUpdateState.storage.get(['platformEnabled', 'platformVisible', 'platformButtonTextAction']),
      Promise.resolve(globalThis.BjtuModuleRegistry?.ready).catch(() => null)
    ]);
    setRadioGroup('platformButtonTextAction', stored.platformButtonTextAction === 'open' ? 'open' : 'load');
    document.getElementById('platformButtonTextAction').addEventListener('change', async ({ target }) => {
      if (!target.checked) return;
      await chrome.storage.local.set({ platformButtonTextAction: target.value });
      setMsg('已应用更改');
    });
    try { await chrome.storage.sync.remove(['platformEnabled']); } catch {}
    const enabled = normalizePlatformEnabled(stored.platformEnabled);
    const visible = normalizePlatformVisible(stored.platformVisible);
    const effective = Object.fromEntries(PLATFORM_IDS.map((key) => [key, !!enabled[key] && !!visible[key]]));
    if (PLATFORM_IDS.some((key) => effective[key] !== enabled[key])) {
      await chrome.storage.local.set({ platformEnabled: effective });
    }
    return { enabled, visible, effective };
  })();

  const jobs = [platformStatePromise];
  const initializePlatform = (platform, task) => jobs.push(loadPlatform(platform, task));
  async function loadPlatform(platform, task) {
    try {
      let inserted;
      if (typeof modules?.whenPlatformInserted === 'function') {
        inserted = await modules.whenPlatformInserted(platform);
      } else {
        await globalThis.__bjtuOptionsFragmentsReady?.catch?.(() => {});
        inserted = {
          available: !!document.querySelector(`[data-options-section="platforms"] > .platform-option[data-module="${platform}"]:not([hidden])`)
        };
      }
      if (inserted?.available === false) return;
      const finish = beginOptionsTask('platform:' + platform);
      try { await task(); } finally { finish(); }
    } catch (error) {
      console.error(`[bjtu] platform options initialization failed: ${platform}`, error);
      setMsg(`${PLATFORM_ORDER_LABELS[platform] || platform}选项初始化失败：${String(error?.message || error)}`, false);
    } finally {
      platformInitialized.add(platform);
      globalThis.BjtuOptionsModules?.markPlatformReady?.(platform);
    }
  }

  const bindVeActions = () => {
    const bindBtn = byId('bindPortalUsernameBtn');
    if (bindBtn) {
      bindBtn.addEventListener('click', async () => {
        bindBtn.disabled = true;
        setMsg('正在后台通过 MIS 绑定 username…');
        try {
          const { username } = await chrome.storage.local.get(['username']);
          const resp = await chrome.runtime.sendMessage({
            type: 'START_BIND_PORTAL_USERNAME',
            payload: { loginName: String(username || '').trim() }
          });
          if (!resp?.ok) throw new Error(resp?.message || resp?.error || '后台绑定失败');
        } catch (e) {
          setMsg(`绑定失败：${String(e?.message || e || '后台绑定失败')}`, false);
        } finally {
          bindBtn.disabled = false;
        }
      });
    }

    byId('exportBindDataBtn')?.addEventListener('click', async () => {
      const button = byId('exportBindDataBtn');
      const exportModal = byId('export-bind-data-modal');
      const exportMessage = byId('export-bind-data-message');
      const progressModal = byId('account-init-modal');
      const progressTitle = progressModal?.querySelector('.account-progress-title');
      const progressStatus = byId('account-init-status');
      const teacherRow = byId('account-init-teacher-label')?.closest('.account-init-progress-row');
      const studentRow = byId('account-init-student-label')?.closest('.account-init-progress-row');
      const teacherLabel = byId('account-init-teacher-label');
      const teacherBar = byId('account-init-teacher-progress-bar');
      if (button instanceof HTMLButtonElement) button.disabled = true;
      if (progressTitle instanceof HTMLElement) progressTitle.textContent = '导出 MIS 绑定数据';
      if (progressStatus instanceof HTMLElement) progressStatus.textContent = '正在读取登录历史…';
      if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = '已读取 0 个';
      if (teacherBar instanceof HTMLElement) teacherBar.style.width = '0%';
      if (teacherRow instanceof HTMLElement) teacherRow.style.display = '';
      if (studentRow instanceof HTMLElement) studentRow.style.display = 'none';
      if (progressModal instanceof HTMLElement) progressModal.style.display = 'flex';
      try {
        const context = await chrome.runtime.sendMessage({ type: 'PORTAL_LOGIN_CONTEXT' }).catch(() => null);
        if (!context) throw new Error('读取登录历史失败');
        const history = Array.isArray(context?.history) ? context.history : [];
        const historyIdSet = new Set(history
          .map((it) => String(it?.loginName || it?.userId || '').trim())
          .filter(Boolean));
        const lines = [];
        const ids = [...historyIdSet], withQuick = [];
        const updateProgress = (read) => {
          const percent = Number((100 * read / (ids.length + 1)).toFixed(1));
          if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = `已读取 ${read} / ${ids.length} 个 · 总进度 ${percent.toFixed(1)}%`;
          if (teacherBar instanceof HTMLElement) teacherBar.style.width = percent + '%';
        };
        if (progressStatus instanceof HTMLElement) progressStatus.textContent = '正在读取并整理绑定账号…';
        updateProgress(0);
        for (let index = 0; index < ids.length; index += 16) {
          const batch = await Promise.all(ids.slice(index, index + 16).map(id => globalThis.BjtuAccountStore.get(id)));
          withQuick.push(...batch.filter(Boolean)); updateProgress(Math.min(ids.length, index + 16));
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        for (const acc of withQuick) {
          const loginName = String(acc.loginName || acc.userId || '').trim();
          const quickUsername = String(acc.quickUsername || '').trim();
          if (!loginName || !quickUsername) continue;
          if (!historyIdSet.has(loginName)) continue;
          lines.push(`${loginName}:${quickUsername}`);
        }
        if (!lines.length) {
          setMsg('没有找到已绑定 MIS 的账号', false);
          return;
        }
        const content = lines.join('\n');
        if (progressStatus instanceof HTMLElement) progressStatus.textContent = lines.length > 128 ? '正在保存导出文件…' : '正在复制到剪贴板…';
        let savedToFile = false;
        if (lines.length > 128) {
          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'bjtu-mis-bindings.txt';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          savedToFile = true;
        } else {
          await navigator.clipboard.writeText(content);
          savedToFile = false;
        }
        if (exportMessage instanceof HTMLElement) {
          exportMessage.textContent = (savedToFile ? '已保存到本地文件。' : '已复制到剪贴板。')
            + '我们恳请您点击下方按钮发送此内容，以帮助我们继续开发核心功能。';
        }
        if (exportModal instanceof HTMLElement) exportModal.style.display = 'flex';
        if (teacherBar instanceof HTMLElement) teacherBar.style.width = '100%';
        if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = `已读取 ${ids.length} / ${ids.length} 个 · 总进度 100.0%`;
      } catch (error) {
        setMsg('导出失败：' + String(error?.message || error), false);
      } finally {
        if (progressModal instanceof HTMLElement) progressModal.style.display = 'none';
        if (studentRow instanceof HTMLElement) studentRow.style.display = '';
        if (teacherBar instanceof HTMLElement) teacherBar.style.width = '0%';
        if (button instanceof HTMLButtonElement) button.disabled = false;
      }
    });

    const exportBindDataModal = byId('export-bind-data-modal');
    const closeExportBindDataModal = () => {
      if (exportBindDataModal instanceof HTMLElement) exportBindDataModal.style.display = 'none';
    };
    byId('export-bind-data-close')?.addEventListener('click', closeExportBindDataModal);
    exportBindDataModal?.addEventListener('click', (event) => {
      if (event.target === exportBindDataModal) closeExportBindDataModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && exportBindDataModal?.style.display === 'flex') closeExportBindDataModal();
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== 'PORTAL_USERNAME_BIND_STATUS') return;
      const st = message.payload || {};
      if (st.status === 'done') {
        setMsg(`已绑定极速登录 username：${st.userId || st.quickUsername || ''}`);
        if (bindBtn) bindBtn.disabled = false;
      } else if (st.status === 'detected') {
        setMsg('已检测到新 username，正在匹配账号信息');
      } else if (st.status === 'error') {
        setMsg(`绑定失败：${st.error || '无法匹配账号信息'}`, false);
        if (bindBtn) bindBtn.disabled = false;
      }
    });

    const importAccountListBtn = byId('importAccountListBtn');
    const importAccountListFile = byId('importAccountListFile');
    const accountProgressModal = byId('account-init-modal');
    accountProgressModal?.addEventListener('click', (event) => {
      if (event.target === accountProgressModal) accountProgressModal.style.display = 'none';
    });
    const setAccountProgressTitle = (title) => {
      const el = document.querySelector('#account-init-modal .account-progress-title');
      if (el instanceof HTMLElement) el.textContent = String(title || '账号列表');
    };
    importAccountListBtn?.addEventListener('click', () => {
      importAccountListFile.value = '';
      importAccountListFile.click();
    });
    importAccountListFile?.addEventListener('change', async () => {
      const file = importAccountListFile.files?.[0];
      if (!file) return;
      importAccountListBtn.disabled = true;
      try {
        setAccountProgressTitle('导入登录账号列表');
        const count = await globalThis.BjtuAccountLogin.importAccountFile(await file.text(), { showProgress: true });
        setMsg('已导入 ' + count + ' 个账号');
      } catch (error) {
        setMsg('导入失败：' + String(error?.message || error), false);
      } finally {
        const progressModal = byId('account-init-modal');
        if (progressModal) progressModal.style.display = 'none';
        importAccountListBtn.disabled = false;
      }
    });
    const exportAccountListBtn = byId('exportAccountListBtn');
    exportAccountListBtn?.addEventListener('click', async () => {
      exportAccountListBtn.disabled = true;
      setAccountProgressTitle('导出登录账号列表');
      try {
        const payload = await globalThis.BjtuAccountLogin.exportAccountFile({ showProgress: true });
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'bjtu-account-list-' + formatShanghaiDateForFile() + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMsg('已导出教职工 ' + Number(payload.summary?.teacher || 0)
          + ' 个、学生 ' + Number(payload.summary?.student || 0) + ' 个');
      } catch (error) {
        setMsg('导出失败：' + String(error?.message || error), false);
      } finally {
        const progressModal = byId('account-init-modal');
        if (progressModal) progressModal.style.display = 'none';
        exportAccountListBtn.disabled = false;
      }
    });

    const importDesDictionaryBtn = byId('importDesDictionaryBtn');
    const exportDesDictionaryBtn = byId('exportDesDictionaryBtn');
    const importDesDictionaryFile = byId('importDesDictionaryFile');
    importDesDictionaryBtn?.addEventListener('click', () => {
      importDesDictionaryFile.value = '';
      importDesDictionaryFile.click();
    });
    importDesDictionaryFile?.addEventListener('change', async () => {
      const file = importDesDictionaryFile.files?.[0];
      if (!file) return;
      importDesDictionaryBtn.disabled = true;
      try {
        if (!await globalThis.__bjtuVeOptionsReady) throw new Error('智慧课程平台模块未就绪');
        const dictionary = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        const count = await globalThis.BjtuAccountStore.replaceDesQuickUsernameMap(dictionary);
        setMsg(`已导入 DES 加密字典，共 ${count} 项`);
      } catch (error) {
        setMsg('导入 DES 加密字典失败：' + String(error?.message || error), false);
      } finally { importDesDictionaryBtn.disabled = false; }
    });
    exportDesDictionaryBtn?.addEventListener('click', async () => {
      exportDesDictionaryBtn.disabled = true;
      try {
        if (!await globalThis.__bjtuVeOptionsReady) throw new Error('智慧课程平台模块未就绪');
        const dictionary = await globalThis.BjtuAccountStore.exportDesQuickUsernameMap();
        const keys = Object.keys(dictionary).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
        const url = URL.createObjectURL(new Blob([JSON.stringify(dictionary, keys, 2)], { type: 'application/json;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'R005_P_DES.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMsg(`已导出 DES 加密字典，共 ${Object.keys(dictionary).length} 项`);
      } catch (error) {
        setMsg('导出 DES 加密字典失败：' + String(error?.message || error), false);
      } finally { exportDesDictionaryBtn.disabled = false; }
    });
  };

  BjtuUpdateState.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.platformEnabled) applyPlatformEnabledUi(changes.platformEnabled.newValue);
    if (changes.platformVisible) applyPlatformVisibleUi(changes.platformVisible.newValue);
    if (changes.platformButtonTextAction) setRadioGroup('platformButtonTextAction', changes.platformButtonTextAction.newValue === 'open' ? 'open' : 'load');
    if (platformInitialized.has('ve')) {
      if (changes.veAutoLoginOnExpiry) applyBooleanUi('veAutoLoginOnExpiry', changes.veAutoLoginOnExpiry.newValue, true);
      if (changes.autoLoadCourseResourcesEnabled) applyBooleanUi('autoLoadCourseResourcesEnabled', changes.autoLoadCourseResourcesEnabled.newValue, DEFAULT_AUTO_LOAD_COURSE_RESOURCES_ENABLED);
      if (changes.saveUploadedFilesEnabled) applyBooleanUi('saveUploadsEnabled', changes.saveUploadedFilesEnabled.newValue, DEFAULT_SAVE_UPLOADS_ENABLED);
      if (changes.downloadInExtensionEnabled) applyBooleanUi('downloadInExtensionEnabled', changes.downloadInExtensionEnabled.newValue, DEFAULT_DOWNLOAD_IN_EXTENSION_ENABLED);
      if (changes.linkQrEnabled) applyBooleanUi('linkQrEnabled', changes.linkQrEnabled.newValue, DEFAULT_LINK_QR_ENABLED);
      if (changes.headerQrEnabled) applyBooleanUi('headerQrEnabled', changes.headerQrEnabled.newValue, true);
      if (changes.replayDetailCollapsedLines) setInputValue('replayDetailCollapsedLines', normalizeDetailCollapsedLines(changes.replayDetailCollapsedLines.newValue, DEFAULT_REPLAY_DETAIL_COLLAPSED_LINES));
      if (changes.parallelLimit) setInputValue('parallelLimit', normalizeParallelLimit(changes.parallelLimit.newValue));
      if (changes.veHomeworkTitleLink) setRadioGroup('veHomeworkTitleLink', changes.veHomeworkTitleLink.newValue === 'course' ? 'course' : 'detail');
      if (changes.injectPortalLoginOnLoginPage) applyBooleanUi('injectPortalLoginOnLoginPage', changes.injectPortalLoginOnLoginPage.newValue, true);
      if (changes.injectPortalLoginOnTimeoutPage) applyBooleanUi('injectPortalLoginOnTimeoutPage', changes.injectPortalLoginOnTimeoutPage.newValue, true);
      for (const key of ['veThreeScreenLayoutEnabled', 'veStudentLiveRoleEnabled']) {
        if (changes[key]) applyBooleanUi(key, changes[key].newValue, false);
      }
      if (changes.veBlockAntiDebugEnabled) applyBooleanUi('veBlockAntiDebugEnabled', changes.veBlockAntiDebugEnabled.newValue, true);
      if (changes.veConfirmOnlineLogin) applyBooleanUi('veConfirmOnlineLogin', changes.veConfirmOnlineLogin.newValue, false);
      if (changes.veTeacherClickSwitchEnabled) applyBooleanUi('veTeacherClickSwitchEnabled', changes.veTeacherClickSwitchEnabled.newValue, true);
      if (changes.veSupplementCourseMenuEnabled) applyBooleanUi('veSupplementCourseMenuEnabled', changes.veSupplementCourseMenuEnabled.newValue, true);
      if (changes.veInjectCourseHomeworkEnabled) applyBooleanUi('veInjectCourseHomeworkEnabled', changes.veInjectCourseHomeworkEnabled.newValue, true);
    }
    if (platformInitialized.has('ykt')) {
      if (changes.yktAutoLoginOnExpiry) applyBooleanUi('yktAutoLoginOnExpiry', changes.yktAutoLoginOnExpiry.newValue, true);
      if (changes.yktLoginMode) setSelectValue('yktLoginMode', changes.yktLoginMode.newValue, LOGIN_MODE_DEFAULTS.yktLoginMode);
      if (changes.yktActivityTypes) {
        const values = new Set(Array.isArray(changes.yktActivityTypes.newValue) ? changes.yktActivityTypes.newValue.map(Number) : DEFAULT_YKT_ACTIVITY_TYPES);
        document.querySelectorAll('.ykt-activity-type').forEach((input) => { input.checked = values.has(Number(input.value)); });
      }
    }
    if (platformInitialized.has('mrjzy')) {
      if (changes.mrjzyAutoLoginEnabled) {
        applyBooleanUi('mrjzyAutoLoginEnabled', changes.mrjzyAutoLoginEnabled.newValue, true);
        updateMrjzyAutoLoginDisabled();
      }
      if (changes.mrjzyAccountRevision) void renderMrjzyAutoLoginAccounts();
      if (changes.mrjzyAutoLoginAccount) {
        currentMrjzyAutoLoginAccount = String(changes.mrjzyAutoLoginAccount.newValue || '').trim();
        void renderMrjzyAutoLoginAccounts();
      }
      if (changes.mrjzyAutoLoginClass) {
        currentMrjzyAutoLoginClass = String(changes.mrjzyAutoLoginClass.newValue || '').trim();
        void renderMrjzyAutoLoginClasses();
      }
    }
    if (platformInitialized.has('jlgj')) {
      if (changes.jlgjAutoLoginOnExpiry) applyBooleanUi('jlgjAutoLoginOnExpiry', changes.jlgjAutoLoginOnExpiry.newValue, true);
      if (changes.jlgjDarkModeEnabled) {
        applyBooleanUi('jlgjDarkModeEnabled', changes.jlgjDarkModeEnabled.newValue, true);
        updatePlatformDetailDisabled();
      }
      if (changes.jlgjAlwaysDarkModeEnabled) {
        applyBooleanUi('jlgjAlwaysDarkModeEnabled', changes.jlgjAlwaysDarkModeEnabled.newValue, false);
        updatePlatformDetailDisabled();
      }
    }
    if (platformInitialized.has('mooc')) {
      if (changes.moocAutoLoginOnExpiry) applyBooleanUi('moocAutoLoginOnExpiry', changes.moocAutoLoginOnExpiry.newValue, true);
      if (changes.moocLoginMode) setSelectValue('moocLoginMode', changes.moocLoginMode.newValue, LOGIN_MODE_DEFAULTS.moocLoginMode);
      if (changes.injectMoocHelperEnabled) applyBooleanUi('injectMoocHelperEnabled', changes.injectMoocHelperEnabled.newValue, true);
      if (changes.injectMoocPeerReviewEnabled) {
        applyBooleanUi('injectMoocPeerReviewEnabled', changes.injectMoocPeerReviewEnabled.newValue, true);
        updateMoocPeerReviewState();
      }
      if (changes.moocPeerReviewCount) setInputValue('moocPeerReviewCount', normalizeMoocPeerReviewCount(changes.moocPeerReviewCount.newValue));
      if (changes.moocActivityTypes) {
        const values = new Set(Array.isArray(changes.moocActivityTypes.newValue) ? changes.moocActivityTypes.newValue : DEFAULT_MOOC_ACTIVITY_TYPES);
        document.querySelectorAll('.mooc-activity-type').forEach((input) => { input.checked = values.has(input.value); });
      }
    }
    if (platformInitialized.has('xuetangx')) {
      if (changes.xuetangxAutoLoginOnExpiry) applyBooleanUi('xuetangxAutoLoginOnExpiry', changes.xuetangxAutoLoginOnExpiry.newValue, true);
      if (changes.xuetangxLoginMode) setSelectValue('xuetangxLoginMode', changes.xuetangxLoginMode.newValue, LOGIN_MODE_DEFAULTS.xuetangxLoginMode);
      if (changes.xuetangxCourseStatuses) {
        const values = Array.isArray(changes.xuetangxCourseStatuses.newValue)
          ? new Set(changes.xuetangxCourseStatuses.newValue.map(Number))
          : new Set([1]);
        document.querySelectorAll('.xuetangx-course-status').forEach((input) => { input.checked = values.has(Number(input.value)); });
      }
      if (changes.xuetangxActivityTypes) {
        const values = Array.isArray(changes.xuetangxActivityTypes.newValue)
          ? new Set(changes.xuetangxActivityTypes.newValue.map(Number))
          : new Set(DEFAULT_XUETANGX_ACTIVITY_TYPES);
        document.querySelectorAll('.xuetangx-activity-type').forEach((input) => { input.checked = values.has(Number(input.value)); });
      }
      if (changes.xuetangxSecondCsrfToken) {
        const input = byId('xuetangxSecondCsrfToken');
        if (input && document.activeElement !== input) input.value = String(changes.xuetangxSecondCsrfToken.newValue || '');
      }
      if (changes.xuetangxSecondSessionId) {
        const input = byId('xuetangxSecondSessionId');
        if (input && document.activeElement !== input) input.value = String(changes.xuetangxSecondSessionId.newValue || '');
      }
    }
    if (platformInitialized.has('citel')) {
      if (changes.citelAutoLoginOnExpiry) applyBooleanUi('citelAutoLoginOnExpiry', changes.citelAutoLoginOnExpiry.newValue, true);
      if (changes.citelLoginUsername) {
        const input = byId('citelUsername');
        if (input instanceof HTMLInputElement && document.activeElement !== input) {
          input.value = String(changes.citelLoginUsername.newValue || '');
        }
      }
      if (changes.citelActivityTypes) {
        const values = new Set(Array.isArray(changes.citelActivityTypes.newValue) ? changes.citelActivityTypes.newValue : ['workshop', 'programming']);
        document.querySelectorAll('.citel-activity-type').forEach((input) => { input.checked = values.has(input.value); });
      }
    }
    if (platformInitialized.has('phyvlab')) {
      if (changes.phyvlabAutoLoginOnExpiry) applyBooleanUi('phyvlabAutoLoginOnExpiry', changes.phyvlabAutoLoginOnExpiry.newValue, true);
      if (changes.phyvlabLoginUsername) {
        const input = byId('phyvlabUsername');
        if (input instanceof HTMLInputElement && document.activeElement !== input) {
          input.value = String(changes.phyvlabLoginUsername.newValue || '');
        }
      }
    }
  });
  window.addEventListener('bjtu-theme-change', () => updatePlatformDetailDisabled());

  initializePlatform('ve', async () => {
    const state = await platformStatePromise;
    const veReady = await globalThis.__bjtuVeOptionsReady;
    if (veReady) {
      await globalThis.BjtuModuleRegistry.loadScript('modules/ve/file-preview.js');
      await globalThis.BjtuVeFilePreview.initOptions();
    }
    await globalThis.__bjtuVeExternalScriptOptionsReady?.catch?.(() => {});
    const [specific, local] = await Promise.all([
      BjtuUpdateState.storage.get(['veAutoLoginOnExpiry', 'veHomeworkTitleLink', 'parallelLimit', 'replayDetailCollapsedLines']),
      chrome.storage.local.get([
        'autoLoadCourseResourcesEnabled', 'saveUploadedFilesEnabled', 'downloadInExtensionEnabled',
        'linkQrEnabled', 'headerQrEnabled', 'injectPortalLoginOnLoginPage', 'injectPortalLoginOnTimeoutPage',
        'veThreeScreenLayoutEnabled', 'veBlockAntiDebugEnabled', 'veConfirmOnlineLogin',
        'veTeacherClickSwitchEnabled', 'veSupplementCourseMenuEnabled', 'veInjectCourseHomeworkEnabled',
        'veStudentLiveRoleEnabled'
      ])
    ]);
    applyInitialBase('ve', state, specific.veAutoLoginOnExpiry);
    setRadioGroup('veHomeworkTitleLink', specific.veHomeworkTitleLink === 'course' ? 'course' : 'detail');
    byId('veHomeworkTitleLink')?.addEventListener('change', async (event) => {
      if (event.target.name !== 'veHomeworkTitleLink' || !event.target.checked) return;
      await chrome.storage.local.set({ veHomeworkTitleLink: event.target.value === 'course' ? 'course' : 'detail' });
      setMsg('已应用更改');
    });
    setInputValue('parallelLimit', normalizeParallelLimit(specific.parallelLimit));
    setInputValue('replayDetailCollapsedLines', normalizeDetailCollapsedLines(specific.replayDetailCollapsedLines, DEFAULT_REPLAY_DETAIL_COLLAPSED_LINES));
    applyBooleanUi('autoLoadCourseResourcesEnabled', local.autoLoadCourseResourcesEnabled, DEFAULT_AUTO_LOAD_COURSE_RESOURCES_ENABLED);
    applyBooleanUi('saveUploadsEnabled', local.saveUploadedFilesEnabled, DEFAULT_SAVE_UPLOADS_ENABLED);
    applyBooleanUi('downloadInExtensionEnabled', local.downloadInExtensionEnabled, DEFAULT_DOWNLOAD_IN_EXTENSION_ENABLED);
    applyBooleanUi('linkQrEnabled', local.linkQrEnabled, DEFAULT_LINK_QR_ENABLED);
    applyBooleanUi('headerQrEnabled', local.headerQrEnabled, true);
    applyBooleanUi('injectPortalLoginOnLoginPage', local.injectPortalLoginOnLoginPage, true);
    applyBooleanUi('injectPortalLoginOnTimeoutPage', local.injectPortalLoginOnTimeoutPage, true);
    applyBooleanUi('veThreeScreenLayoutEnabled', local.veThreeScreenLayoutEnabled, false);
    applyBooleanUi('veBlockAntiDebugEnabled', local.veBlockAntiDebugEnabled, true);
    applyBooleanUi('veConfirmOnlineLogin', local.veConfirmOnlineLogin, false);
    applyBooleanUi('veTeacherClickSwitchEnabled', local.veTeacherClickSwitchEnabled, true);
    applyBooleanUi('veSupplementCourseMenuEnabled', local.veSupplementCourseMenuEnabled, true);
    applyBooleanUi('veInjectCourseHomeworkEnabled', local.veInjectCourseHomeworkEnabled, true);
    applyBooleanUi('veStudentLiveRoleEnabled', local.veStudentLiveRoleEnabled, false);
    bindPlatformBase('ve');
    byId('autoLoadCourseResourcesEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ autoLoadCourseResourcesEnabled: !!byId('autoLoadCourseResourcesEnabled').checked });
      setMsg('已应用更改');
    });
    ['injectPortalLoginOnLoginPage', 'injectPortalLoginOnTimeoutPage', 'veThreeScreenLayoutEnabled', 'veStudentLiveRoleEnabled', 'veBlockAntiDebugEnabled', 'veSupplementCourseMenuEnabled', 'veInjectCourseHomeworkEnabled', 'veConfirmOnlineLogin', 'veTeacherClickSwitchEnabled'].forEach((id) => {
      byId(id)?.addEventListener('change', async () => {
        await chrome.storage.local.set({ [id]: !!byId(id).checked });
        setMsg('已应用更改');
      });
    });
    byId('saveUploadsEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ saveUploadedFilesEnabled: !!byId('saveUploadsEnabled').checked });
      setMsg('已应用更改');
    });
    byId('headerQrEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ headerQrEnabled: byId('headerQrEnabled').checked });
      setMsg('已应用更改');
    });
    byId('linkQrEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ linkQrEnabled: !!byId('linkQrEnabled').checked });
      setMsg('已应用更改');
    });
    byId('downloadInExtensionEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ downloadInExtensionEnabled: !!byId('downloadInExtensionEnabled').checked });
      setMsg('已应用更改');
    });
    byId('replayDetailCollapsedLines')?.addEventListener('change', async (event) => {
      const input = event.currentTarget;
      const value = normalizeDetailCollapsedLines(input.value, DEFAULT_REPLAY_DETAIL_COLLAPSED_LINES);
      input.value = String(value ?? '');
      await chrome.storage.local.set({ replayDetailCollapsedLines: value });
      setMsg('已应用更改');
    });
    byId('parallelLimit')?.addEventListener('change', async (event) => {
      const value = normalizeParallelLimit(event.currentTarget.value);
      event.currentTarget.value = String(value);
      await chrome.storage.local.set({ parallelLimit: value });
      setMsg('已应用更改');
    });
    bindVeActions();
    updatePlatformDetailDisabled();
  });

  initializePlatform('ykt', async () => {
    const state = await platformStatePromise;
    const [specific, local] = await Promise.all([
      BjtuUpdateState.storage.get(['yktAutoLoginOnExpiry']),
      chrome.storage.local.get(['yktLoginMode', 'yktActivityTypes'])
    ]);
    applyInitialBase('ykt', state, specific.yktAutoLoginOnExpiry);
    setSelectValue('yktLoginMode', local.yktLoginMode, LOGIN_MODE_DEFAULTS.yktLoginMode);
    const activityTypes = new Set(Array.isArray(local.yktActivityTypes) ? local.yktActivityTypes.map(Number) : DEFAULT_YKT_ACTIVITY_TYPES);
    document.querySelectorAll('.ykt-activity-type').forEach((input) => { input.checked = activityTypes.has(Number(input.value)); });
    bindPlatformBase('ykt');
    byId('yktLoginMode')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ yktLoginMode: event.currentTarget.value });
      setMsg('已应用更改');
    });
    document.querySelectorAll('.ykt-activity-type').forEach((input) => {
      input.addEventListener('change', async () => {
        const selected = [...document.querySelectorAll('.ykt-activity-type:checked')].map((item) => Number(item.value));
        await chrome.storage.local.set({ yktActivityTypes: selected });
        setMsg('已应用更改');
      });
    });
    updatePlatformDetailDisabled();
  });

  initializePlatform('mrjzy', async () => {
    const state = await platformStatePromise;
    const specific = await BjtuUpdateState.storage.get(['mrjzyAutoLoginEnabled', 'mrjzyAutoLoginAccount', 'mrjzyAutoLoginClass']);
    currentMrjzyAutoLoginAccount = String(specific.mrjzyAutoLoginAccount || '').trim();
    currentMrjzyAutoLoginClass = String(specific.mrjzyAutoLoginClass || '').trim();
    applyInitialBase('mrjzy', state, undefined);
    applyBooleanUi('mrjzyAutoLoginEnabled', specific.mrjzyAutoLoginEnabled, true);
    await renderMrjzyAutoLoginAccounts();
    updateMrjzyAutoLoginDisabled();
    bindPlatformBase('mrjzy');
    const autoLoginInput = byId('mrjzyAutoLoginEnabled');
    autoLoginInput?.addEventListener('change', async () => {
      const enabled = autoLoginInput.checked;
      if (enabled && (!currentMrjzyAutoLoginAccount || !currentMrjzyAutoLoginClass)) {
        autoLoginInput.checked = false;
        setMsg('请先选择一个已保存密码的每日交作业账号和班级', false);
        return;
      }
      await chrome.storage.local.set({
        mrjzyAutoLoginEnabled: enabled,
        mrjzyAutoLoginAccount: currentMrjzyAutoLoginAccount,
        mrjzyAutoLoginClass: currentMrjzyAutoLoginClass
      });
      updateMrjzyAutoLoginDisabled();
      setMsg(enabled ? '已启用每日交作业登录失效后自动登录' : '已关闭每日交作业登录失效后自动登录');
    });
    byId('mrjzyAutoLoginAccount')?.addEventListener('change', async (event) => {
      currentMrjzyAutoLoginAccount = String(event.currentTarget.value || '').trim();
      currentMrjzyAutoLoginClass = '';
      await renderMrjzyAutoLoginClasses();
      await chrome.storage.local.set({
        mrjzyAutoLoginAccount: currentMrjzyAutoLoginAccount,
        mrjzyAutoLoginClass: currentMrjzyAutoLoginClass
      });
      event.currentTarget.title = event.currentTarget.selectedOptions[0]?.textContent || '';
      setMsg('已更改每日交作业登录账号');
    });
    byId('mrjzyAutoLoginClass')?.addEventListener('change', async (event) => {
      currentMrjzyAutoLoginClass = String(event.currentTarget.value || '').trim();
      await chrome.storage.local.set({ mrjzyAutoLoginClass: currentMrjzyAutoLoginClass });
      await saveMrjzySelectedClass();
      event.currentTarget.title = event.currentTarget.selectedOptions[0]?.textContent || '';
      setMsg('已更改每日交作业登录班级');
    });
    updatePlatformDetailDisabled();
  });

  initializePlatform('jlgj', async () => {
    const state = await platformStatePromise;
    const specific = await BjtuUpdateState.storage.get([
      'jlgjAutoLoginOnExpiry', 'jlgjDarkModeEnabled', 'jlgjAlwaysDarkModeEnabled'
    ]);
    applyInitialBase('jlgj', state, specific.jlgjAutoLoginOnExpiry);
    applyBooleanUi('jlgjDarkModeEnabled', specific.jlgjDarkModeEnabled, true);
    applyBooleanUi('jlgjAlwaysDarkModeEnabled', specific.jlgjAlwaysDarkModeEnabled, false);
    bindPlatformBase('jlgj');
    ['jlgjDarkModeEnabled', 'jlgjAlwaysDarkModeEnabled'].forEach((id) => {
      byId(id)?.addEventListener('change', async () => {
        await chrome.storage.local.set({ [id]: !!byId(id).checked });
        setMsg('已应用更改');
        if (id === 'jlgjDarkModeEnabled') updatePlatformDetailDisabled();
      });
    });
    updatePlatformDetailDisabled();
  });

  initializePlatform('mooc', async () => {
    const state = await platformStatePromise;
    const [specific, local] = await Promise.all([
      BjtuUpdateState.storage.get(['moocAutoLoginOnExpiry', 'injectMoocHelperEnabled', 'injectMoocPeerReviewEnabled', 'moocPeerReviewCount']),
      chrome.storage.local.get(['moocLoginMode', 'moocActivityTypes'])
    ]);
    applyInitialBase('mooc', state, specific.moocAutoLoginOnExpiry);
    applyBooleanUi('injectMoocHelperEnabled', specific.injectMoocHelperEnabled, true);
    applyBooleanUi('injectMoocPeerReviewEnabled', specific.injectMoocPeerReviewEnabled, true);
    setInputValue('moocPeerReviewCount', normalizeMoocPeerReviewCount(specific.moocPeerReviewCount));
    setSelectValue('moocLoginMode', local.moocLoginMode, LOGIN_MODE_DEFAULTS.moocLoginMode);
    const activityTypes = new Set(Array.isArray(local.moocActivityTypes) ? local.moocActivityTypes : DEFAULT_MOOC_ACTIVITY_TYPES);
    document.querySelectorAll('.mooc-activity-type').forEach((input) => { input.checked = activityTypes.has(input.value); });
    updateMoocPeerReviewState();
    bindPlatformBase('mooc');
    byId('moocLoginMode')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ moocLoginMode: event.currentTarget.value });
      setMsg('已应用更改');
    });
    byId('injectMoocHelperEnabled')?.addEventListener('change', async () => {
      await chrome.storage.local.set({ injectMoocHelperEnabled: !!byId('injectMoocHelperEnabled').checked });
      setMsg('已应用更改');
    });
    byId('injectMoocPeerReviewEnabled')?.addEventListener('change', async () => {
      updateMoocPeerReviewState();
      await chrome.storage.local.set({ injectMoocPeerReviewEnabled: !!byId('injectMoocPeerReviewEnabled').checked });
      setMsg('已应用更改');
    });
    byId('moocPeerReviewCount')?.addEventListener('change', async (event) => {
      const count = normalizeMoocPeerReviewCount(event.currentTarget.value);
      event.currentTarget.value = String(count);
      await chrome.storage.local.set({ moocPeerReviewCount: count });
      setMsg('已应用更改');
    });
    document.querySelectorAll('.mooc-activity-type').forEach((input) => {
      input.addEventListener('change', async () => {
        const selected = [...document.querySelectorAll('.mooc-activity-type:checked')].map((item) => item.value);
        await chrome.storage.local.set({ moocActivityTypes: selected });
        setMsg('已应用更改');
      });
    });
    updatePlatformDetailDisabled();
  });

  initializePlatform('xuetangx', async () => {
    const state = await platformStatePromise;
    const [specific, local] = await Promise.all([
      BjtuUpdateState.storage.get(['xuetangxAutoLoginOnExpiry']),
      chrome.storage.local.get([
        'xuetangxSecondCsrfToken', 'xuetangxSecondSessionId', 'xuetangxLoginMode',
        'xuetangxCourseStatuses', 'xuetangxActivityTypes'
      ])
    ]);
    applyInitialBase('xuetangx', state, specific.xuetangxAutoLoginOnExpiry);
    setInputValue('xuetangxSecondCsrfToken', local.xuetangxSecondCsrfToken || '');
    setInputValue('xuetangxSecondSessionId', local.xuetangxSecondSessionId || '');
    setSelectValue('xuetangxLoginMode', local.xuetangxLoginMode, LOGIN_MODE_DEFAULTS.xuetangxLoginMode);
    const visibleStatuses = Array.isArray(local.xuetangxCourseStatuses) && local.xuetangxCourseStatuses.length
      ? new Set(local.xuetangxCourseStatuses.map(Number))
      : new Set([1]);
    document.querySelectorAll('.xuetangx-course-status').forEach((input) => { input.checked = visibleStatuses.has(Number(input.value)); });
    const visibleActivityTypes = new Set(Array.isArray(local.xuetangxActivityTypes) ? local.xuetangxActivityTypes.map(Number) : DEFAULT_XUETANGX_ACTIVITY_TYPES);
    document.querySelectorAll('.xuetangx-activity-type').forEach((input) => { input.checked = visibleActivityTypes.has(Number(input.value)); });
    bindPlatformBase('xuetangx');
    const setSecretVisibility = (inputId, button, visible) => {
      const input = byId(inputId);
      if (!(input instanceof HTMLInputElement) || !(button instanceof HTMLButtonElement)) return;
      input.type = visible ? 'text' : 'password';
      button.setAttribute('aria-pressed', visible ? 'true' : 'false');
      button.setAttribute('aria-label', `${visible ? '隐藏' : '显示'}第二账号 ${inputId === 'xuetangxSecondCsrfToken' ? 'csrftoken' : 'sessionid'}`);
    };
    byId('xuetangxLoginMode')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ xuetangxLoginMode: event.currentTarget.value });
      setMsg('已应用更改');
    });
    byId('xuetangxSecondCsrfToken')?.addEventListener('change', async (event) => {
      const value = String(event.currentTarget.value || '').trim();
      event.currentTarget.value = value;
      await chrome.storage.local.set({ xuetangxSecondCsrfToken: value });
      setMsg(value ? '已保存学堂在线第二账号 csrftoken' : '已清除学堂在线第二账号 csrftoken');
    });
    byId('xuetangxSecondSessionId')?.addEventListener('change', async (event) => {
      const value = String(event.currentTarget.value || '').trim();
      event.currentTarget.value = value;
      await chrome.storage.local.set({ xuetangxSecondSessionId: value });
      setMsg(value ? '已保存学堂在线第二账号 sessionid' : '已清除学堂在线第二账号 sessionid');
    });
    document.querySelectorAll('.xuetangx-secret-toggle').forEach((button) => {
      button.addEventListener('click', () => {
        const inputId = String(button.dataset.secretInput || '');
        const input = byId(inputId);
        if (!(input instanceof HTMLInputElement)) return;
        setSecretVisibility(inputId, button, input.type !== 'text');
      });
    });
    byId('xuetangxUseCurrentAccountAsSecondButton')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const cookies = await chrome.cookies.getAll({ url: 'https://www.xuetangx.com/' });
        const findCookie = (name) => cookies.find((cookie) => String(cookie?.name || '').toLowerCase() === name);
        const csrfCookie = findCookie('csrftoken');
        const sessionCookie = findCookie('sessionid');
        if (!csrfCookie?.value || !sessionCookie?.value) {
          throw new Error('当前账号缺少 csrftoken 或 sessionid，请先登录学堂在线');
        }
        const csrf = String(csrfCookie.value);
        const sessionId = String(sessionCookie.value);
        await chrome.storage.local.set({
          xuetangxSecondCsrfToken: csrf,
          xuetangxSecondSessionId: sessionId
        });
        byId('xuetangxSecondCsrfToken').value = csrf;
        byId('xuetangxSecondSessionId').value = sessionId;
        setMsg('已将当前学堂在线账号保存为第二账号，请切换回主账号后使用查答功能');
      } catch (error) {
        setMsg(`读取当前学堂在线账号失败：${String(error?.message || error)}`, false);
      } finally {
        button.disabled = false;
      }
    });
    document.querySelectorAll('.xuetangx-course-status').forEach((input) => {
      input.addEventListener('change', async () => {
        let selected = [...document.querySelectorAll('.xuetangx-course-status:checked')].map((item) => Number(item.value));
        if (!selected.length) {
          const ongoing = document.querySelector('.xuetangx-course-status[value="1"]');
          if (ongoing) ongoing.checked = true;
          selected = [1];
        }
        await chrome.storage.local.set({ xuetangxCourseStatuses: selected });
        setMsg('已应用更改');
      });
    });
    document.querySelectorAll('.xuetangx-activity-type').forEach((input) => {
      input.addEventListener('change', async () => {
        const selected = [...document.querySelectorAll('.xuetangx-activity-type:checked')].map((item) => Number(item.value));
        await chrome.storage.local.set({ xuetangxActivityTypes: selected });
        setMsg('已应用更改');
      });
    });
    updatePlatformDetailDisabled();
  });

  initializePlatform('citel', async () => {
    const state = await platformStatePromise;
    const local = await chrome.storage.local.get(['citelActivityTypes', 'citelUsername', 'citelLoginUsername', 'citelAutoLoginOnExpiry']);
    applyInitialBase('citel', state, undefined);
    const usernameInput = byId('citelUsername');
    if (usernameInput instanceof HTMLInputElement) usernameInput.value = String(local.citelLoginUsername || '');
    applyBooleanUi('citelAutoLoginOnExpiry', local.citelAutoLoginOnExpiry, true);
    const activityTypes = new Set(Array.isArray(local.citelActivityTypes) ? local.citelActivityTypes : ['workshop', 'programming']);
    document.querySelectorAll('.citel-activity-type').forEach((input) => { input.checked = activityTypes.has(input.value); });
    bindPlatformBase('citel');
    byId('citelUsername')?.addEventListener('change', async (event) => {
      const value = event.target.value.trim();
      if (value) await chrome.storage.local.set({ citelLoginUsername: value });
      else await chrome.storage.local.remove('citelLoginUsername');
      setMsg('已应用更改');
    });
    byId('citelAutoLoginOnExpiry')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ citelAutoLoginOnExpiry: event.target.checked });
      setMsg('已应用更改');
    });
    document.querySelectorAll('.citel-activity-type').forEach((input) => input.addEventListener('change', async () => {
      await chrome.storage.local.set({ citelActivityTypes: [...document.querySelectorAll('.citel-activity-type:checked')].map((item) => item.value) });
      setMsg('已应用更改');
    }));
    updatePlatformDetailDisabled();
  });

  initializePlatform('phyvlab', async () => {
    const state = await platformStatePromise;
    const [specific, local] = await Promise.all([
      BjtuUpdateState.storage.get(['phyvlabAutoLoginOnExpiry']),
      chrome.storage.local.get(['phyvlabUsername', 'phyvlabLoginUsername'])
    ]);
    applyInitialBase('phyvlab', state, specific.phyvlabAutoLoginOnExpiry);
    const usernameInput = byId('phyvlabUsername');
    if (usernameInput instanceof HTMLInputElement) usernameInput.value = String(local.phyvlabLoginUsername || '');
    bindPlatformBase('phyvlab');
    byId('phyvlabUsername')?.addEventListener('change', async (event) => {
      const value = event.target.value.trim();
      event.target.value = value;
      if (value) await chrome.storage.local.set({ phyvlabLoginUsername: value });
      else await chrome.storage.local.remove('phyvlabLoginUsername');
      setMsg('已应用更改');
    });
    updatePlatformDetailDisabled();
  });
  await Promise.all(jobs);
}

(async function init() {
  void initPlatformOptions().catch(error => {
    console.error('[bjtu] platform options initialization failed:', error);
    setMsg('平台选项初始化失败：' + String(error?.message || error), false);
  }).finally(() => document.documentElement.classList.add('options-platforms-ready'))
    .finally(beginOptionsTask('section:platforms'));
  void globalThis.BjtuOptionsModules.initAll({ setMessage: setMsg, beginTask:beginOptionsTask }).catch(error => {
    console.error('[bjtu] options modules initialization failed:', error);
    setMsg('模块选项初始化失败：' + String(error?.message || error), false);
  });
  void initPopupSection().finally(beginOptionsTask('section:popup'));
  setupOptionsSectionNav();
  setupOptionsCollapse();
  void renderExtensionRuntimeInfo();
  await globalThis.__bjtuOptionsFragmentsReady.finally(beginOptionsTask('section:fragments'));
  renderOptionsSectionNav();
  await globalThis.__bjtuOptionsModulesReady.catch(() => {});
  renderOptionsSectionNav();
  finishOptionsSectionNavDiscovery();
  globalThis.BjtuOptionTips?.setup?.();
  finishAppearance = beginOptionsTask('section:appearance');
  await globalThis.BjtuUiOrder.ready;
  await setupInstalledModuleOptions();
  const storedUiOrder = await chrome.storage.local.get(['optionsSectionOrder', 'platformOrder']);
  setupUiOrderEditor(storedUiOrder.optionsSectionOrder, storedUiOrder.platformOrder);
  const { homeworkReminderEnabled, homeworkReminderMinutes, homeworkBackgroundRefreshEnabled, homeworkReminderAccount, homeworkBackgroundRefreshIntervalMinutes, homeworkNewAssignmentNotificationEnabled, homeworkBackgroundRefreshStatus, systemNotificationStatus, themeMode, animationMode, animationSpeed, fontSizeSettings, collapseHomeworkDetailsDownward, scrollExpandHomeworkLists, scrollCollapseHomeworkLists, homeworkDetailCollapsedLines, backgroundAutoUpdateEnabled, backgroundAutoInstallOptionalEnabled, updateDirectoryStartupCheckEnabled, ['updateTask.progress']: backgroundAutoUpdateStatus, backgroundAutoUpdateIntervalMinutes, courseHelperExpandedByDefault, fullscreenTopBarFullWidth, stickyCourseHeader, splashScreenEnabled, showCourseListDuringLayoutTransition } = await BjtuUpdateState.storage.get([
    'homeworkReminderEnabled', 'homeworkReminderMinutes', 'homeworkBackgroundRefreshEnabled', 'homeworkReminderAccount', 'homeworkBackgroundRefreshIntervalMinutes', 'homeworkNewAssignmentNotificationEnabled', 'homeworkBackgroundRefreshStatus', 'systemNotificationStatus', 'themeMode', 'animationMode', 'animationSpeed', 'fontSizeSettings', 'collapseHomeworkDetailsDownward', 'scrollExpandHomeworkLists', 'scrollCollapseHomeworkLists', 'homeworkDetailCollapsedLines', 'backgroundAutoUpdateEnabled', 'backgroundAutoInstallOptionalEnabled', 'updateDirectoryStartupCheckEnabled', 'updateTask.progress', 'backgroundAutoUpdateIntervalMinutes', 'courseHelperExpandedByDefault', 'fullscreenTopBarFullWidth', 'stickyCourseHeader', 'splashScreenEnabled', 'showCourseListDuringLayoutTransition'
  ]);
  const radioOptions = {
    courseHelperCollapsedView: value => value === 'timeline' ? 'timeline' : 'courses',
    deadlineCountdownStyle: normalizeDeadlineCountdownStyle
  };
  const setRadioOption = (key, value) => {
    const selected = radioOptions[key](value);
    document.querySelectorAll(`input[name="${key}"]`).forEach((input) => {
      input.checked = input.value === selected;
    });
  };
  const radioSettings = await chrome.storage.local.get(Object.keys(radioOptions));
  for (const key of Object.keys(radioOptions)) {
    setRadioOption(key, radioSettings[key]);
    document.getElementById(key).addEventListener('change', async ({ target }) => {
      if (target.name !== key || !target.checked) return;
      await chrome.storage.local.set({ [key]: radioOptions[key](target.value) });
      setMsg('已应用更改');
    });
  }
  document.getElementById('collapseHomeworkDetailsDownward').checked = collapseHomeworkDetailsDownward !== false;
  document.getElementById('scrollExpandHomeworkLists').checked = scrollExpandHomeworkLists === true;
  document.getElementById('scrollCollapseHomeworkLists').checked = scrollCollapseHomeworkLists !== false;
  document.getElementById('homeworkDetailCollapsedLines').value = String(normalizeDetailCollapsedLines(
    homeworkDetailCollapsedLines,
    DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
    true
  ) ?? '');
  document.getElementById('courseHelperExpandedByDefault').checked = courseHelperExpandedByDefault === true;
  document.getElementById('splashScreenEnabled').checked = splashScreenEnabled !== false;
  const appearance = await chrome.storage.local.get(['courseHelperIndependentPlatformScroll', 'swapPageColumns', 'limitExpandedHeight', 'appearanceSkin', 'mistThemeEnabled']);
  document.getElementById('limitExpandedHeight').checked = appearance.limitExpandedHeight !== false;
  const skinSelect = document.getElementById('appearanceSkin');
  initWindowOpacityOptions();
  skinSelect.value = appearance.appearanceSkin ?? (appearance.mistThemeEnabled ? 'mist' : 'classic');
  skinSelect.addEventListener('change', () => chrome.storage.local.set({ appearanceSkin: skinSelect.value }));
  document.getElementById('swapPageColumns').checked = appearance.swapPageColumns === true;
  document.getElementById('courseHelperIndependentPlatformScroll').checked = appearance.courseHelperIndependentPlatformScroll !== false;
  document.getElementById('fullscreenTopBarFullWidth').checked = fullscreenTopBarFullWidth === true;
  document.getElementById('stickyCourseHeader').checked = stickyCourseHeader !== false;
  document.getElementById('showCourseListDuringLayoutTransition').checked = showCourseListDuringLayoutTransition === true;
  document.getElementById('homeworkReminderEnabled').checked = homeworkReminderEnabled === undefined
    ? DEFAULT_HOMEWORK_REMINDER_ENABLED
    : !!homeworkReminderEnabled;
  document.getElementById('homeworkBackgroundRefreshEnabled').checked = homeworkBackgroundRefreshEnabled === true;
  document.getElementById('homeworkNewAssignmentNotificationEnabled').checked = homeworkNewAssignmentNotificationEnabled === true;
  document.getElementById('backgroundAutoUpdateEnabled').checked = backgroundAutoUpdateEnabled === undefined
    ? DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED
    : backgroundAutoUpdateEnabled === true;
  const updatePromptStored = await chrome.storage.local.get(['backgroundAutoInstallForcedEnabled']);
  const forcedUpdateInput = document.getElementById('backgroundAutoInstallForcedEnabled');
  const forcedUpdateModal = document.getElementById('forced-update-confirm-modal');
  forcedUpdateInput.checked = updatePromptStored.backgroundAutoInstallForcedEnabled !== false;
  let forcedUpdateChangeTarget = null;
  const requestForcedUpdateChange = (input) => {
    forcedUpdateChangeTarget = input;
    input.checked = true;
    forcedUpdateModal.querySelector('.reset-confirm-message').textContent = input === forcedUpdateInput
      ? '关闭后可能错过重要更新，导致部分功能不可用。确定要关闭「自动安装强制更新」吗？'
      : '关闭「后台自动检查并安装更新」也会停止强制更新的自动安装，可能错过重要更新，导致部分功能不可用。确定要关闭吗？';
    forcedUpdateModal.style.display = 'flex';
    document.getElementById('forced-update-confirm-cancel').focus();
  };
  const cancelForcedUpdateChange = () => {
    forcedUpdateModal.style.display = 'none';
    forcedUpdateChangeTarget?.focus();
    forcedUpdateChangeTarget = null;
  };
  forcedUpdateInput.addEventListener('change', async () => {
    if (!forcedUpdateInput.checked) {
      requestForcedUpdateChange(forcedUpdateInput);
      return;
    }
    await chrome.storage.local.set({ backgroundAutoInstallForcedEnabled: true });
    setMsg('已启用强制更新自动安装');
  });
  document.getElementById('forced-update-confirm-cancel').addEventListener('click', cancelForcedUpdateChange);
  forcedUpdateModal.addEventListener('click', (event) => {
    if (event.target === forcedUpdateModal) cancelForcedUpdateChange();
  });
  document.getElementById('forced-update-confirm-submit').addEventListener('click', async () => {
    if (forcedUpdateChangeTarget === forcedUpdateInput) {
      await chrome.storage.local.set({ backgroundAutoInstallForcedEnabled: false });
      forcedUpdateInput.checked = false;
      setMsg('已关闭强制更新自动安装');
    } else if (forcedUpdateChangeTarget) {
      await applyBackgroundAutoUpdateChange(false);
    }
    cancelForcedUpdateChange();
  });
  forcedUpdateModal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancelForcedUpdateChange();
  });
  BjtuUpdateState.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.backgroundAutoInstallForcedEnabled) {
      forcedUpdateInput.checked = changes.backgroundAutoInstallForcedEnabled.newValue !== false;
      forcedUpdateModal.style.display = 'none';
    }
  });
  document.getElementById('backgroundAutoInstallOptionalEnabled').checked = backgroundAutoInstallOptionalEnabled === true;
  document.getElementById('updateDirectoryStartupCheckEnabled').checked = updateDirectoryStartupCheckEnabled !== false;
  for (const id of ['splashScreenEnabled', 'courseHelperExpandedByDefault', 'fullscreenTopBarFullWidth', 'stickyCourseHeader', 'courseHelperIndependentPlatformScroll', 'swapPageColumns', 'limitExpandedHeight']) {
    document.getElementById(id).addEventListener('change', async (event) => {
      await chrome.storage.local.set({ [id]: event.currentTarget.checked });
      setMsg('已应用更改');
    });
  }
  const updaterProgressController = globalThis.BjtuUpdaterProgressOptions?.init?.({
    root: document.getElementById('updaterProgressNotificationOptions'),
    storage: chrome.storage.local,
    setMessage: (text, ok) => setMsg(text, ok)
  }) || null;
  const updaterProxyController = globalThis.BjtuUpdaterProxyOptions?.init?.({
    root: document.getElementById('updaterProxyOptions'),
    storage: chrome.storage.local,
    sources: globalThis.BjtuUpdaterSources,
    setMessage: text => setMsg(text)
  }) || null;
  const updateFileConcurrencyInput = document.getElementById('updateFileConcurrency');
  const androidRecommendationSelect = document.getElementById('androidRuntimeRecommendationMode');
  const androidRecommendationKey = 'androidRuntimeRecommendationSeen';
  const renderAndroidRecommendation = value => {
    androidRecommendationSelect.value = value?.never ? 'never' : (value?.apkVersion || value?.version) ? 'update' : 'open';
  };
  renderAndroidRecommendation((await chrome.storage.local.get(androidRecommendationKey))[androidRecommendationKey]);
  androidRecommendationSelect.addEventListener('change', async () => {
    const mode = androidRecommendationSelect.value;
    androidRecommendationSelect.disabled = true;
    try {
      let preference = mode === 'never' ? { never: true } : {};
      if (mode === 'update') {
        const { version } = await globalThis.BjtuAndroidRelease.read();
        if (!version) throw new Error('APK 下载链接中没有版本号');
        preference = { apkVersion: version };
      }
      await chrome.storage.local.set({ [androidRecommendationKey]: preference });
    } catch (error) {
      renderAndroidRecommendation((await chrome.storage.local.get(androidRecommendationKey))[androidRecommendationKey]);
      setMsg(`未能保存提醒设置：${error.message}`, false);
    } finally {
      androidRecommendationSelect.disabled = false;
    }
  });
  BjtuUpdateState.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[androidRecommendationKey]) {
      renderAndroidRecommendation(changes[androidRecommendationKey].newValue);
    }
  });
  if (globalThis.BjtuUpdateFileSystem) {
    const { normalizeFileConcurrency } = globalThis.BjtuUpdateFileSystem;
    const stored = await chrome.storage.local.get('updateFileConcurrency');
    updateFileConcurrencyInput.value = String(normalizeFileConcurrency(stored.updateFileConcurrency) ?? '');
    updateFileConcurrencyInput.addEventListener('change', async () => {
      const count = normalizeFileConcurrency(updateFileConcurrencyInput.value);
      updateFileConcurrencyInput.value = String(count ?? '');
      await chrome.storage.local.set({ updateFileConcurrency: count });
      setMsg('已应用更改');
    });
    BjtuUpdateState.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.updateFileConcurrency) {
        updateFileConcurrencyInput.value = String(normalizeFileConcurrency(changes.updateFileConcurrency.newValue) ?? '');
      }
    });
  }
  setScheduleIntervalEditor('backgroundAutoUpdateInterval', backgroundAutoUpdateIntervalMinutes, DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES);
  setScheduleIntervalEditor('homeworkBackgroundRefreshInterval', homeworkBackgroundRefreshIntervalMinutes, DEFAULT_HOMEWORK_BACKGROUND_REFRESH_INTERVAL_MINUTES);
  updateThemeModeUi(themeMode);
  const dateSeparator = document.getElementById('dateSeparator');
  const dateOrder = document.getElementById('dateOrder');
  const dateSeparatorCustom = document.getElementById('dateSeparatorCustom');
  const updateDateUi = () => {
    const value = BjtuDateTime.getSettings();
    dateSeparator.value = ['/', '-', '.'].includes(value.separator) ? value.separator : 'custom';
    if (document.activeElement !== dateSeparatorCustom) dateSeparatorCustom.value = value.separator;
    dateSeparatorCustom.hidden = dateSeparator.value !== 'custom';
    dateOrder.value = value.order;
  };
  updateDateUi();
  window.addEventListener('bjtu-date-format-change', updateDateUi);
  for (const input of [dateSeparator, dateSeparatorCustom, dateOrder]) input.addEventListener('change', () => {
    dateSeparatorCustom.hidden = dateSeparator.value !== 'custom';
    if (input === dateSeparator && dateSeparator.value === 'custom') { dateSeparatorCustom.focus(); return; }
    const separator = dateSeparator.value === 'custom' ? dateSeparatorCustom.value : dateSeparator.value;
    void chrome.storage.local.set({ dateFormatSettings: BjtuDateTime.normalize({ separator, order: dateOrder.value }) });
  });
  let currentFontSizeSettings = globalThis.BjtuTypography?.normalizeSettings(fontSizeSettings)
    || { ...DEFAULT_FONT_SIZE_SETTINGS };
  let animationSpeedDragging = false;
  let animationSpeedWritePromise = null;
  let pendingAnimationSpeed = null;
  let animationUiRefreshRevision = 0;
  updateAnimationUi(animationMode, animationSpeed);
  updateFontSizeUi();
  globalThis.BjtuOptionsModules?.revealSection?.('appearance');
  finishAppearance();
  finishAppearance = null;
  function updateThemeModeUi(value) {
    const mode = globalThis.BjtuTheme?.normalizeMode(value) || DEFAULT_THEME_MODE;
    const container = document.getElementById('themeMode');
    const btns = container.querySelectorAll('.theme-mode-btn');
    btns.forEach((btn) => {
      const isActive = btn.dataset.value === mode;
      btn.classList.toggle('theme-mode-btn--active', isActive);
      btn.classList.remove('theme-mode-btn--system-active');
    });
    if (mode === 'system') {
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
      const systemValue = prefersDark ? 'dark' : 'light';
      const systemBtn = container.querySelector(`.theme-mode-btn[data-value="${systemValue}"]`);
      if (systemBtn) systemBtn.classList.add('theme-mode-btn--system-active');
    }
  }

  function formatAnimationSpeedValue(value) {
    return String(Number(value));
  }

  async function syncAnimationUiFromStorage() {
    const revision = ++animationUiRefreshRevision;
    const data = await chrome.storage.local.get(['animationMode', 'animationSpeed']);
    if (revision !== animationUiRefreshRevision || animationSpeedDragging || animationSpeedWritePromise) return;
    updateAnimationUi(data.animationMode, data.animationSpeed);
  }

  function persistAnimationSpeed(value) {
    pendingAnimationSpeed = value;
    if (!animationSpeedWritePromise) {
      animationSpeedWritePromise = (async () => {
        while (pendingAnimationSpeed !== null) {
          const speed = pendingAnimationSpeed;
          pendingAnimationSpeed = null;
          await chrome.storage.local.set({ animationSpeed: speed });
        }
      })().finally(() => {
        animationSpeedWritePromise = null;
        void syncAnimationUiFromStorage();
      });
    }
    return animationSpeedWritePromise;
  }

  function updateAnimationUi(modeValue, speedValue) {
    const mode = globalThis.BjtuMotion?.normalizeMode(modeValue) || DEFAULT_ANIMATION_MODE;
    const speed = globalThis.BjtuMotion?.normalizeSpeed(speedValue) || DEFAULT_ANIMATION_SPEED;
    const container = document.getElementById('animationMode');
    container.querySelectorAll('.animation-mode-btn').forEach((btn) => {
      btn.classList.toggle('animation-mode-btn--active', btn.dataset.value === mode);
      btn.classList.remove('animation-mode-btn--system-active');
    });
    const systemReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    if (mode === 'system') {
      container.querySelector(`.animation-mode-btn[data-value="${systemReduced ? 'off' : 'on'}"]`)
        ?.classList.add('animation-mode-btn--system-active');
    }
    const enabled = mode === 'on' || (mode === 'system' && !systemReduced);
    const speedOption = document.getElementById('animationSpeedOption');
    const speedInput = document.getElementById('animationSpeed');
    speedOption.hidden = !enabled;
    speedInput.min = String(Math.min(0.25, speed));
    speedInput.max = String(Math.max(2, speed));
    speedInput.value = String(speed);
    document.getElementById('animationSpeedValue').value = formatAnimationSpeedValue(speed);
  }

  function updateFontSizeUi() {
    document.querySelectorAll('[data-font-size-category]').forEach((input) => {
      const category = String(input.dataset.fontSizeCategory || '');
      const defaultSize = DEFAULT_FONT_SIZE_SETTINGS[category] ?? 13;
      const currentSize = currentFontSizeSettings[category] ?? defaultSize;
      input.value = String(currentSize);
      const resetButton = input.closest('.font-size-item')?.querySelector('.option-default-btn');
      if (resetButton instanceof HTMLButtonElement) resetButton.hidden = Number(currentSize) === Number(defaultSize);
    });
  }

  document.getElementById('themeMode').addEventListener('click', async (e) => {
    const btn = e.target.closest('.theme-mode-btn');
    if (!btn) return;
    const value = btn.dataset.value;
    await chrome.storage.local.set({ themeMode: globalThis.BjtuTheme?.normalizeMode(value) || DEFAULT_THEME_MODE });
    updateThemeModeUi(value);
    setMsg('已应用更改');
  });

  document.getElementById('animationMode').addEventListener('click', async (event) => {
    const btn = event.target.closest('.animation-mode-btn');
    if (!btn) return;
    const value = globalThis.BjtuMotion?.normalizeMode(btn.dataset.value) || DEFAULT_ANIMATION_MODE;
    await chrome.storage.local.set({ animationMode: value });
    updateAnimationUi(value, globalThis.BjtuMotion?.getSpeed());
    setMsg('已应用更改');
  });

  const applyAnimationSpeed = async (rawValue) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    const value = globalThis.BjtuMotion?.normalizeSpeed(parsed) || DEFAULT_ANIMATION_SPEED;
    if (animationSpeedDragging) {
      document.getElementById('animationSpeedValue').value = formatAnimationSpeedValue(value);
      globalThis.BjtuMotion?.apply?.(globalThis.BjtuMotion.getMode(), value);
      // 拖动时只锁定当前页面的 UI；共享设置仍需立即写入，其他页面才能实时同步。
      await persistAnimationSpeed(value);
      return true;
    } else {
      updateAnimationUi(globalThis.BjtuMotion?.getMode(), value);
    }
    globalThis.BjtuMotion?.apply?.(globalThis.BjtuMotion.getMode(), value);
    await persistAnimationSpeed(value);
    return true;
  };
  const animationSpeedInput = document.getElementById('animationSpeed');
  animationSpeedInput.addEventListener('pointerdown', (event) => {
    animationSpeedDragging = true;
    try { animationSpeedInput.setPointerCapture(event.pointerId); } catch {}
  });
  const finishAnimationSpeedDrag = async () => {
    if (!animationSpeedDragging) return;
    const value = animationSpeedInput.value;
    animationSpeedDragging = false;
    await applyAnimationSpeed(value);
  };
  animationSpeedInput.addEventListener('pointerup', () => { void finishAnimationSpeedDrag(); });
  animationSpeedInput.addEventListener('pointercancel', () => { void finishAnimationSpeedDrag(); });
  animationSpeedInput.addEventListener('lostpointercapture', () => { void finishAnimationSpeedDrag(); });
  animationSpeedInput.addEventListener('input', (event) => {
    void applyAnimationSpeed(event.currentTarget.value);
  });
  animationSpeedInput.addEventListener('change', () => setMsg('已应用更改'));
  document.getElementById('animationSpeedValue').addEventListener('change', async (event) => {
    if (!await applyAnimationSpeed(event.currentTarget.value)) {
      updateAnimationUi(globalThis.BjtuMotion?.getMode(), globalThis.BjtuMotion?.getSpeed());
      return;
    }
    setMsg('已应用更改');
  });

  const fontSizeEditor = document.getElementById('fontSizeEditor');
  fontSizeEditor.addEventListener('click', async (event) => {
    const resetButton = event.target.closest('.option-default-btn');
    if (!(resetButton instanceof HTMLButtonElement)) return;
    event.preventDefault();
    event.stopPropagation();
    const item = resetButton.closest('.font-size-item');
    const input = item?.querySelector('[data-font-size-category]');
    if (!(input instanceof HTMLInputElement)) return;
    const category = String(input.dataset.fontSizeCategory || '');
    const defaultSize = DEFAULT_FONT_SIZE_SETTINGS[category];
    if (!Number.isFinite(defaultSize) || defaultSize <= 0) return;
    currentFontSizeSettings = { ...currentFontSizeSettings, [category]: defaultSize };
    updateFontSizeUi();
    globalThis.BjtuTypography?.apply?.(currentFontSizeSettings);
    await chrome.storage.local.set({ fontSizeSettings: currentFontSizeSettings });
    const label = item.querySelector(':scope > span')?.textContent?.trim() || '该项';
    setMsg(`已将${label}恢复为默认字号`);
  });

  fontSizeEditor.addEventListener('change', async (event) => {
    const input = event.target.closest('[data-font-size-category]');
    if (!(input instanceof HTMLInputElement)) return;
    const size = Number(input.value);
    const category = String(input.dataset.fontSizeCategory || '');
    if (!Number.isFinite(size) || size <= 0) {
      updateFontSizeUi();
      return;
    }
    currentFontSizeSettings = { ...currentFontSizeSettings, [category]: size };
    updateFontSizeUi();
    await chrome.storage.local.set({ fontSizeSettings: currentFontSizeSettings });
    setMsg('已应用更改');
  });

  const themeModeContainer = document.getElementById('themeMode');
  const systemMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onSystemThemeChange = () => {
    const activeBtn = themeModeContainer?.querySelector('.theme-mode-btn--active');
    if (activeBtn?.dataset.value === 'system') {
      themeModeContainer.querySelectorAll('.theme-mode-btn--system-active').forEach((btn) => btn.classList.remove('theme-mode-btn--system-active'));
      const systemValue = systemMedia?.matches ? 'dark' : 'light';
      const systemBtn = themeModeContainer?.querySelector(`.theme-mode-btn[data-value="${systemValue}"]`);
      if (systemBtn) systemBtn.classList.add('theme-mode-btn--system-active');
    }
  };
  if (typeof systemMedia?.addEventListener === 'function') systemMedia.addEventListener('change', onSystemThemeChange);

  const systemMotionMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onSystemMotionChange = () => {
    updateAnimationUi(globalThis.BjtuMotion?.getMode(), globalThis.BjtuMotion?.getSpeed());
  };
  if (typeof systemMotionMedia?.addEventListener === 'function') systemMotionMedia.addEventListener('change', onSystemMotionChange);

  const backgroundAutoUpdateStatusEl = document.getElementById('backgroundAutoUpdateStatus');
  const homeworkBackgroundRefreshInput = document.getElementById('homeworkBackgroundRefreshEnabled');
  const homeworkReminderAccountSelect = document.getElementById('homeworkReminderAccount');
  const reminderScopeSettings = await chrome.storage.local.get('homeworkReminderOnlySelectedAccount');
  const onlySelectedAccountInput = document.getElementById('homeworkReminderOnlySelectedAccount');
  onlySelectedAccountInput.checked = reminderScopeSettings.homeworkReminderOnlySelectedAccount !== false;
  onlySelectedAccountInput.addEventListener('change', async () => {
    await chrome.storage.local.set({ homeworkReminderOnlySelectedAccount: onlySelectedAccountInput.checked });
    setMsg('已应用更改');
  });
  const homeworkNewAssignmentNotificationInput = document.getElementById('homeworkNewAssignmentNotificationEnabled');
  const foregroundNewHomeworkInput = document.getElementById('homeworkForegroundNewAssignmentNotificationEnabled');
  const foregroundNewHomeworkSettings = await chrome.storage.local.get('homeworkForegroundNewAssignmentNotificationEnabled');
  foregroundNewHomeworkInput.checked = foregroundNewHomeworkSettings.homeworkForegroundNewAssignmentNotificationEnabled === true;
  foregroundNewHomeworkInput.addEventListener('change', async () => {
    void renderHomeworkBackgroundPlatforms();
    await chrome.storage.local.set({ homeworkForegroundNewAssignmentNotificationEnabled: foregroundNewHomeworkInput.checked });
    setMsg('已应用更改');
  });
  const homeworkBackgroundRefreshStatusEl = document.getElementById('homeworkBackgroundRefreshStatus');
  const systemNotificationStatusEl = document.getElementById('systemNotificationStatus');
  let currentHomeworkReminderMinutes = normalizeHomeworkReminderMinutes(homeworkReminderMinutes);
  let currentHomeworkReminderAccount = String(homeworkReminderAccount || '').trim();
  let portalLoginContext = await chrome.runtime.sendMessage({ type: 'PORTAL_LOGIN_CONTEXT' }).catch(() => null);

  const renderSystemNotificationStatus = (status) => {
    if (!(systemNotificationStatusEl instanceof HTMLElement)) return;
    if (!status || typeof status !== 'object') {
      systemNotificationStatusEl.textContent = '尚未测试系统通知。';
      return;
    }
    const time = formatExtensionRuntimeTime(status.attemptedAt);
    systemNotificationStatusEl.textContent = status.status === 'success'
      ? `浏览器已于 ${time} 创建系统通知。`
      : `最近创建失败：${String(status.error || '未知错误')}`;
  };
  renderSystemNotificationStatus(systemNotificationStatus);

  let latestBackgroundAutoUpdateStatus = backgroundAutoUpdateStatus;
  const renderBackgroundAutoUpdateStatus = (status = latestBackgroundAutoUpdateStatus) => {
    latestBackgroundAutoUpdateStatus = status;
    if (!(backgroundAutoUpdateStatusEl instanceof HTMLElement)) return;
    const enabled = !!document.getElementById('backgroundAutoUpdateEnabled')?.checked;
    const state = String(status?.status || 'waiting');
    const activeInstall = !!(status?.manual || status?.clean) &&
      ['downloading', 'selecting-modules', 'installing', 'reloading'].includes(state);
    if (!enabled && !activeInstall) {
      backgroundAutoUpdateStatusEl.textContent = '后台自动更新未启用。';
      return;
    }
    const versionName = String(status?.name || status?.version || status?.ver || '').trim();
    const messages = {
      checking: '正在后台检查更新…',
      'foreground-active': `扩展前台页面仍在使用，后台更新将在页面关闭后的例行检查中继续${versionName ? `（已检测到 ${versionName}）` : ''}。`,
      latest: `已是最新版本${versionName ? `：${versionName}` : ''}。`,
      'directory-required': `检测到${versionName ? ` ${versionName}` : '新版本'}，请先在全屏页面手动更新一次并授权扩展安装目录。`,
      'optional-update-available': `检测到非强制更新${versionName ? `：${versionName}` : ''}，已按设置保留为手动更新。`,
      downloading: `正在后台下载${versionName ? ` ${versionName}` : '更新'}…`,
      'selecting-modules': '等待在发起更新的页面确认模块…',
      installing: status?.clearing ? '正在清理扩展安装目录…'
        : `正在后台写入更新文件${status?.total ? `：${Number(status.completed || 0)} / ${Number(status.total)}` : ''}。`,
      reloading: '更新已写入，正在自动重新加载扩展…',
      'reload-pending': `更新文件已写入${versionName ? `（${versionName}）` : ''}，正在等待扩展重新加载。`,
      'reload-cooldown': `本地版本仍未更新${versionName ? `（目标 ${versionName}）` : ''}，将在下一轮后台检查时重新覆盖。`,
      complete: `后台更新已完成${versionName ? `：${versionName}` : ''}${status?.reloaded ? '，扩展已自动重新加载' : ''}。`,
      error: `后台自动更新失败：${String(status?.error || '未知错误')}`
    };
    backgroundAutoUpdateStatusEl.textContent = messages[state] || '等待下一次后台更新检查。';
  };
  renderBackgroundAutoUpdateStatus(backgroundAutoUpdateStatus);

  const updateBackgroundAutoUpdateOptionsDisabled = () => {
    const parentEnabled = !!document.getElementById('backgroundAutoUpdateEnabled')?.checked;
    for (const id of ['backgroundAutoInstallOptionalEnabled', 'backgroundAutoInstallForcedEnabled']) {
      const child = document.getElementById(id);
      if (!(child instanceof HTMLInputElement || child instanceof HTMLSelectElement)) continue;
      child.disabled = !parentEnabled;
      child.closest('label')?.classList.toggle('is-disabled', !parentEnabled);
    }
    if (updaterProxyController) {
      updaterProxyController.setDisabled(!parentEnabled);
    } else {
      const proxyRoot = document.getElementById('updaterProxyOptions');
      proxyRoot?.classList.toggle('is-disabled', !parentEnabled);
      proxyRoot?.querySelectorAll('input[name="updaterProxyMode"]').forEach((input) => { input.disabled = !parentEnabled; });
    }
    if (updaterProgressController) {
      updaterProgressController.setDisabled(!parentEnabled);
    } else {
      for (const id of ['updaterDownloadProgressNotificationEnabled', 'updaterInstallProgressNotificationEnabled']) {
        const child = document.getElementById(id);
        if (!(child instanceof HTMLInputElement)) continue;
        child.disabled = !parentEnabled;
        child.closest('label')?.classList.toggle('is-disabled', !parentEnabled);
      }
      document.getElementById('updaterProgressNotificationOptions')?.querySelectorAll('input[type="radio"]').forEach((input) => {
        input.disabled = !parentEnabled;
        input.closest('label')?.classList.toggle('is-disabled', !parentEnabled);
      });
    }
    const editor = document.getElementById('backgroundAutoUpdateIntervalEditor');
    editor?.classList.toggle('is-disabled', !parentEnabled);
    editor?.querySelectorAll('input,select').forEach((control) => { control.disabled = !parentEnabled; });
  };

  const renderHomeworkBackgroundPlatforms = async () => {
    const notificationsEnabled = foregroundNewHomeworkInput.checked || homeworkNewAssignmentNotificationInput.checked;
    const intervalEditor = document.getElementById('homeworkBackgroundRefreshIntervalEditor');
    intervalEditor.classList.toggle('is-disabled', !notificationsEnabled);
    intervalEditor.querySelectorAll('input,select').forEach((control) => {
      control.disabled = !notificationsEnabled;
    });
    const stored = await chrome.storage.local.get(['homeworkBackgroundRefreshPlatforms', 'platformEnabled', 'popupFullscreenCourseCache']);
    const installed = await globalThis.BjtuModuleRegistry.ready;
    const selected = new Set(stored.homeworkBackgroundRefreshPlatforms || []);
    const cached = stored.popupFullscreenCourseCache || {};
    const enabled = normalizePlatformEnabled(stored.platformEnabled);
    const labels = { ve: '智慧课程平台', ykt: '雨课堂', mooc: '中国大学MOOC', xuetangx: '学堂在线', mrjzy: '每日交作业', jlgj: '接龙管家', citel: 'CITEL', phyvlab: '物理在线' };
    const container = document.getElementById('homeworkBackgroundRefreshPlatforms');
    container.replaceChildren();
    for (const [id, name] of Object.entries(labels)) {
      if (!installed[id]) continue;
      const available = enabled[id] && cached.platformLoginState?.[id] === 'online';
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox'; input.value = id;
      input.checked = selected.has(id); input.disabled = !notificationsEnabled || !available;
      label.classList.toggle('is-unavailable', !notificationsEnabled || !available);
      input.style.pointerEvents = notificationsEnabled && available ? '' : 'none';
      label.addEventListener('click', (event) => {
        if (!notificationsEnabled) { event.preventDefault(); return; }
        if (available) return;
        event.preventDefault();
        setMsg('请先启用该平台', false);
      });
      label.append(input, name); container.append(label);
      input.addEventListener('change', async () => {
        const latest = await chrome.storage.local.get('homeworkBackgroundRefreshPlatforms');
        const platforms = new Set(latest.homeworkBackgroundRefreshPlatforms || []);
        input.checked ? platforms.add(id) : platforms.delete(id);
        await chrome.storage.local.set({ homeworkBackgroundRefreshPlatforms: [...platforms] });
        setMsg('已应用更改');
      });
    }
  };
  const renderHomeworkBackgroundRefreshStatus = (status) => {
    if (!(homeworkBackgroundRefreshStatusEl instanceof HTMLElement)) return;
    if (!homeworkBackgroundRefreshInput.checked && !document.querySelector('#homeworkBackgroundRefreshPlatforms input:checked')) {
      homeworkBackgroundRefreshStatusEl.textContent = '后台作业获取未启用。';
      return;
    }
    const state = String(status?.status || 'waiting');
    const messages = {
      loading: homeworkBackgroundRefreshInput.checked
        ? `正在后台维护 ${String(status?.account || '')} 的登录状态…` : '正在后台获取所选平台的作业…',
      'login-maintained': `已维护 ${String(status?.account || '')} 的登录状态。`,
      complete: `最近刷新完成：${Number(status?.courseCount || 0)} 门课程，${Number(status?.homeworkCount || 0)} 项未交作业。`,
      'foreground-open': '已打开扩展课程页面，本轮不执行后台获取。',
      error: `最近刷新失败：${String(status?.error || '未知错误')}`
    };
    homeworkBackgroundRefreshStatusEl.textContent = messages[state] || '等待下一次后台作业获取。';
  };
  updateBackgroundAutoUpdateOptionsDisabled();
  void Promise.all([updaterProgressController?.ready, updaterProxyController?.ready])
    .then(() => globalThis.BjtuOptionsModules?.revealSection?.('updater'))
    .finally(beginOptionsTask('section:updater'));

  const renderHomeworkReminderAccounts = (context) => {
    if (!(homeworkReminderAccountSelect instanceof HTMLSelectElement)) return;
    const history = Array.isArray(context?.history) ? context.history : [];
    const selected = currentHomeworkReminderAccount;
    homeworkReminderAccountSelect.replaceChildren();
    homeworkReminderAccountSelect.append(new Option('最后登录的账号', ''));
    history.forEach((account) => {
      const loginName = String(account?.loginName || account?.userId || '').trim();
      if (!loginName) return;
      const userName = String(account?.userName || '').trim();
      const roleName = String(account?.roleName || '').trim();
      homeworkReminderAccountSelect.append(new Option(
        [loginName, roleName, userName].filter(Boolean).join(' '),
        loginName
      ));
    });
    if (history.some((account) => String(account?.loginName || account?.userId || '').trim() === selected)) {
      homeworkReminderAccountSelect.value = selected;
    } else {
      homeworkReminderAccountSelect.value = '';
    }
  };
  renderHomeworkReminderAccounts(portalLoginContext);
  void renderHomeworkBackgroundPlatforms();
  renderHomeworkBackgroundRefreshStatus(homeworkBackgroundRefreshStatus);

  const updateHomeworkReminderDisabled = () => {
    const disabled = !document.getElementById('homeworkReminderEnabled').checked;
    const editor = document.getElementById('homeworkReminderEditor');
    editor.classList.toggle('is-disabled', disabled);
    editor.querySelectorAll('input,select,button').forEach((control) => { control.disabled = disabled; });
  };
  const renderHomeworkReminderNodes = () => {
    const list = document.getElementById('homeworkReminderNodeList');
    list.innerHTML = currentHomeworkReminderMinutes.map((minutes) => `
      <span class="reminder-node">${formatHomeworkReminderMinutes(minutes)}<button type="button" data-remove-reminder-minutes="${minutes}" title="删除" aria-label="删除 ${formatHomeworkReminderMinutes(minutes)}">×</button></span>
    `).join('');
  };
  const persistHomeworkReminderSettings = async () => {
    await chrome.storage.local.set({
      homeworkReminderEnabled: !!document.getElementById('homeworkReminderEnabled').checked,
      homeworkReminderMinutes: currentHomeworkReminderMinutes
    });
    setMsg('已应用更改');
  };
  renderHomeworkReminderNodes();
  updateHomeworkReminderDisabled();
  updatePopupCacheDisabled();
  finishOptionsSectionContentLoading();

  try {
    BjtuUpdateState.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.platformEnabled || changes.popupFullscreenCourseCache || changes.homeworkBackgroundRefreshPlatforms) {
        void renderHomeworkBackgroundPlatforms();
      }
      if (changes.homeworkReminderOnlySelectedAccount) onlySelectedAccountInput.checked = changes.homeworkReminderOnlySelectedAccount.newValue !== false;
      if (changes.homeworkForegroundNewAssignmentNotificationEnabled) foregroundNewHomeworkInput.checked = changes.homeworkForegroundNewAssignmentNotificationEnabled.newValue === true;
      let uiOrderChanged = false;
      if (changes.optionsSectionOrder) {
        currentOptionsSectionOrder = normalizeOptionsSectionOrder(changes.optionsSectionOrder.newValue);
        applyOptionsSectionOrder();
        renderUiOrderEditor();
        uiOrderChanged = true;
      }
      if (changes.platformOrder) {
        currentPlatformOrder = normalizePlatformOrder(changes.platformOrder.newValue);
        applyPlatformOrderToOptions();
        renderUiOrderEditor();
        uiOrderChanged = true;
      }
      if (uiOrderChanged) {
        applyInstalledModuleListOrder();
        renderOptionsSectionNav();
      }
      for (const key of Object.keys(radioOptions)) {
        if (changes[key]) setRadioOption(key, changes[key].newValue);
      }
      if (changes.collapseHomeworkDetailsDownward) {
        applyBooleanUiLocal('collapseHomeworkDetailsDownward', changes.collapseHomeworkDetailsDownward.newValue, true);
      }
      if (changes.scrollExpandHomeworkLists) {
        applyBooleanUiLocal('scrollExpandHomeworkLists', changes.scrollExpandHomeworkLists.newValue, false);
      }
      if (changes.scrollCollapseHomeworkLists) {
        applyBooleanUiLocal('scrollCollapseHomeworkLists', changes.scrollCollapseHomeworkLists.newValue, true);
      }
      if (changes.homeworkDetailCollapsedLines) {
        document.getElementById('homeworkDetailCollapsedLines').value = String(normalizeDetailCollapsedLines(
          changes.homeworkDetailCollapsedLines.newValue,
          DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
          true
        ) ?? '');
      }
      if (changes.courseHelperExpandedByDefault) {
        applyBooleanUiLocal('courseHelperExpandedByDefault', changes.courseHelperExpandedByDefault.newValue, DEFAULT_COURSE_HELPER_EXPANDED);
      }
      if (changes.courseHelperIndependentPlatformScroll) {
        applyBooleanUiLocal('courseHelperIndependentPlatformScroll', changes.courseHelperIndependentPlatformScroll.newValue, true);
      }
      if (changes.swapPageColumns) applyBooleanUiLocal('swapPageColumns', changes.swapPageColumns.newValue, false);
      if (changes.limitExpandedHeight) applyBooleanUiLocal('limitExpandedHeight', changes.limitExpandedHeight.newValue, true);
      if (changes.appearanceSkin) skinSelect.value = changes.appearanceSkin.newValue || 'classic';
      if (changes.fullscreenTopBarFullWidth) {
        applyBooleanUiLocal('fullscreenTopBarFullWidth', changes.fullscreenTopBarFullWidth.newValue, false);
      }
      if (changes.stickyCourseHeader) {
        applyBooleanUiLocal('stickyCourseHeader', changes.stickyCourseHeader.newValue, true);
      }
      if (changes.splashScreenEnabled) {
        applyBooleanUiLocal('splashScreenEnabled', changes.splashScreenEnabled.newValue, true);
      }
      if (changes.showCourseListDuringLayoutTransition) {
        applyBooleanUiLocal(
          'showCourseListDuringLayoutTransition',
          changes.showCourseListDuringLayoutTransition.newValue,
          DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION
        );
      }
      if (changes.themeMode) updateThemeModeUi(changes.themeMode.newValue);
      if (changes.homeworkReminderEnabled) {
        applyBooleanUiLocal('homeworkReminderEnabled', changes.homeworkReminderEnabled.newValue, DEFAULT_HOMEWORK_REMINDER_ENABLED);
        updateHomeworkReminderDisabled();
      }
      if (changes.homeworkReminderMinutes) {
        currentHomeworkReminderMinutes = normalizeHomeworkReminderMinutes(changes.homeworkReminderMinutes.newValue);
        renderHomeworkReminderNodes();
      }
      if (changes.homeworkBackgroundRefreshEnabled) {
        applyBooleanUiLocal('homeworkBackgroundRefreshEnabled', changes.homeworkBackgroundRefreshEnabled.newValue, false);
        void renderHomeworkBackgroundPlatforms();
        renderHomeworkBackgroundRefreshStatus(changes.homeworkBackgroundRefreshStatus?.newValue || null);
      }
      if (changes.homeworkBackgroundRefreshIntervalMinutes) {
        setScheduleIntervalEditor('homeworkBackgroundRefreshInterval', changes.homeworkBackgroundRefreshIntervalMinutes.newValue, DEFAULT_HOMEWORK_BACKGROUND_REFRESH_INTERVAL_MINUTES);
      }
      if (changes.homeworkNewAssignmentNotificationEnabled) {
        applyBooleanUiLocal('homeworkNewAssignmentNotificationEnabled', changes.homeworkNewAssignmentNotificationEnabled.newValue, false);
      }
      if (changes.homeworkNewAssignmentNotificationEnabled || changes.homeworkForegroundNewAssignmentNotificationEnabled) {
        void renderHomeworkBackgroundPlatforms();
      }
      if (changes.homeworkReminderAccount && homeworkReminderAccountSelect instanceof HTMLSelectElement) {
        currentHomeworkReminderAccount = String(changes.homeworkReminderAccount.newValue || '').trim();
        homeworkReminderAccountSelect.value = currentHomeworkReminderAccount;
      }
      if (changes.homeworkBackgroundRefreshStatus) {
        renderHomeworkBackgroundRefreshStatus(changes.homeworkBackgroundRefreshStatus.newValue);
      }
      if (changes.systemNotificationStatus) {
        renderSystemNotificationStatus(changes.systemNotificationStatus.newValue);
      }
      if (changes.loginAccountHistory) {
        chrome.runtime.sendMessage({ type: 'PORTAL_LOGIN_CONTEXT' }).then((context) => {
          if (context?.ok) portalLoginContext = context;
          renderHomeworkReminderAccounts(portalLoginContext);
        }).catch(() => {});
      }
      if (changes.animationMode || changes.animationSpeed) {
        // Delayed storage events must not replay the slider's earlier positions.
        void syncAnimationUiFromStorage();
      }
      if (changes.fontSizeSettings) {
        currentFontSizeSettings = globalThis.BjtuTypography?.normalizeSettings(changes.fontSizeSettings.newValue)
          || { ...DEFAULT_FONT_SIZE_SETTINGS };
        updateFontSizeUi();
      }
      if (changes.backgroundAutoUpdateEnabled) {
        applyBooleanUiLocal('backgroundAutoUpdateEnabled', changes.backgroundAutoUpdateEnabled.newValue, DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED);
        updateBackgroundAutoUpdateOptionsDisabled();
        if (!changes['updateTask.progress']) renderBackgroundAutoUpdateStatus();
      }
      if (changes.backgroundAutoInstallOptionalEnabled) {
        applyBooleanUiLocal('backgroundAutoInstallOptionalEnabled', changes.backgroundAutoInstallOptionalEnabled.newValue, DEFAULT_BACKGROUND_AUTO_INSTALL_OPTIONAL_ENABLED);
      }
      if (changes.updateDirectoryStartupCheckEnabled) {
        applyBooleanUiLocal('updateDirectoryStartupCheckEnabled', changes.updateDirectoryStartupCheckEnabled.newValue, true);
      }
      if (changes.backgroundAutoUpdateIntervalMinutes) {
        setScheduleIntervalEditor('backgroundAutoUpdateInterval', changes.backgroundAutoUpdateIntervalMinutes.newValue, DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES);
      }
      if (changes['updateTask.progress']) renderBackgroundAutoUpdateStatus(changes['updateTask.progress'].newValue ?? null);
    });
  } catch {
    // ignore non-extension contexts
  }

  function applyBooleanUiLocal(id, raw, fallback = true) {
    const element = document.getElementById(id);
    if (element instanceof HTMLInputElement) element.checked = raw === undefined ? fallback : !!raw;
  }

  document.getElementById('homeworkReminderEnabled').addEventListener('change', async () => {
    updateHomeworkReminderDisabled();
    await persistHomeworkReminderSettings();
  });


  document.getElementById('showCourseListDuringLayoutTransition')?.addEventListener('change', async (event) => {
    await chrome.storage.local.set({
      showCourseListDuringLayoutTransition: event.currentTarget.checked === true
    });
    setMsg('已应用更改');
  });

  document.getElementById('testSystemNotificationBtn')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = '正在发送…';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'SYSTEM_NOTIFICATION_TEST' });
      if (!result?.ok) throw new Error(result?.message || '浏览器未能创建系统通知');
      setMsg('测试通知已交给浏览器；若未看到横幅，请检查系统或浏览器通知设置');
    } catch (error) {
      setMsg(`系统通知发送失败：${String(error?.message || error)}`, false);
    } finally {
      button.disabled = false;
      button.textContent = '发送测试通知';
    }
  });

  async function applyBackgroundAutoUpdateChange(enabled) {
    await chrome.storage.local.set({ backgroundAutoUpdateEnabled: enabled });
    document.getElementById('backgroundAutoUpdateEnabled').checked = enabled;
    updateBackgroundAutoUpdateOptionsDisabled();
    renderBackgroundAutoUpdateStatus(enabled ? { status: 'checking' } : null);
    setMsg(enabled ? '已启用后台自动更新' : '已关闭后台自动更新');
  }
  document.getElementById('backgroundAutoUpdateEnabled')?.addEventListener('change', async (event) => {
    const enabled = !!event.currentTarget.checked;
    if (!enabled && forcedUpdateInput.checked) {
      requestForcedUpdateChange(event.currentTarget);
      return;
    }
    await applyBackgroundAutoUpdateChange(enabled);
  });

  document.getElementById('updateDirectoryStartupCheckEnabled')?.addEventListener('change', async (event) => {
    await chrome.storage.local.set({ updateDirectoryStartupCheckEnabled: event.currentTarget.checked === true });
    setMsg('已应用更改');
  });
  document.getElementById('backgroundAutoInstallOptionalEnabled')?.addEventListener('change', async (event) => {
    const enabled = !!event.currentTarget.checked;
    await chrome.storage.local.set({ backgroundAutoInstallOptionalEnabled: enabled });
    setMsg(enabled ? '已启用非强制更新自动安装' : '已关闭非强制更新自动安装');
  });
  document.getElementById('collapseHomeworkDetailsDownward').addEventListener('change', async (event) => {
    await chrome.storage.local.set({ collapseHomeworkDetailsDownward: event.currentTarget.checked === true });
    setMsg('已应用更改');
  });
  document.getElementById('scrollExpandHomeworkLists').addEventListener('change', async (event) => {
    await chrome.storage.local.set({ scrollExpandHomeworkLists: event.currentTarget.checked === true });
    setMsg('已应用更改');
  });
  document.getElementById('scrollCollapseHomeworkLists').addEventListener('change', async (event) => {
    await chrome.storage.local.set({ scrollCollapseHomeworkLists: event.currentTarget.checked === true });
    setMsg('已应用更改');
  });
  document.getElementById('homeworkDetailCollapsedLines').addEventListener('change', async () => {
    const input = document.getElementById('homeworkDetailCollapsedLines');
    const value = normalizeDetailCollapsedLines(input.value, DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES, true);
    input.value = String(value ?? '');
    await chrome.storage.local.set({ homeworkDetailCollapsedLines: value });
    setMsg('已应用更改');
  });
  const bindScheduleIntervalSetting = (prefix, key, fallback, label) => {
    const save = async () => {
      const minutes = readScheduleIntervalEditor(prefix);
      if (!Number.isFinite(minutes)) {
        setMsg(`${label}必须在 1 分钟到 365 天之间`, false);
        const stored = await chrome.storage.local.get([key]);
        setScheduleIntervalEditor(prefix, stored?.[key], fallback);
        return;
      }
      await chrome.storage.local.set({ [key]: minutes });
      setScheduleIntervalEditor(prefix, minutes, fallback);
      setMsg(`已将${label}设为 ${minutes} 分钟`);
    };
    document.getElementById(`${prefix}Value`)?.addEventListener('change', save);
    document.getElementById(`${prefix}Unit`)?.addEventListener('change', save);
  };
  bindScheduleIntervalSetting('backgroundAutoUpdateInterval', 'backgroundAutoUpdateIntervalMinutes', DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES, '更新检查间隔');
  bindScheduleIntervalSetting('homeworkBackgroundRefreshInterval', 'homeworkBackgroundRefreshIntervalMinutes', DEFAULT_HOMEWORK_BACKGROUND_REFRESH_INTERVAL_MINUTES, '后台作业刷新间隔');
  homeworkBackgroundRefreshInput?.addEventListener('change', async () => {
    const enabled = homeworkBackgroundRefreshInput.checked;
    const account = String(homeworkReminderAccountSelect?.value || '').trim();
    if (enabled && !account && !(portalLoginContext?.history || []).length) {
      homeworkBackgroundRefreshInput.checked = false;
      renderHomeworkBackgroundPlatforms();
      setMsg('请先登录至少一个智慧课程平台账号', false);
      return;
    }
    await chrome.storage.local.set({
      homeworkBackgroundRefreshEnabled: enabled,
      ...(enabled ? { homeworkReminderAccount: account } : {})
    });
    renderHomeworkBackgroundPlatforms();
    setMsg(enabled ? '已启用后台作业获取' : '已关闭后台作业获取');
  });
  homeworkReminderAccountSelect?.addEventListener('change', async () => {
    currentHomeworkReminderAccount = String(homeworkReminderAccountSelect.value || '').trim();
    await chrome.storage.local.set({ homeworkReminderAccount: currentHomeworkReminderAccount });
    setMsg('已更改智慧课程平台提醒与后台维护账号');
  });
  homeworkNewAssignmentNotificationInput?.addEventListener('change', async () => {
    void renderHomeworkBackgroundPlatforms();
    await chrome.storage.local.set({ homeworkNewAssignmentNotificationEnabled: homeworkNewAssignmentNotificationInput.checked });
    setMsg(homeworkNewAssignmentNotificationInput.checked ? '已启用新增作业通知' : '已关闭新增作业通知');
  });
  document.getElementById('addHomeworkReminderNode').addEventListener('click', async () => {
    const value = Number(document.getElementById('homeworkReminderValue').value || 0);
    const unit = Number(document.getElementById('homeworkReminderUnit').value || 1);
    const minutes = Math.round(value * unit);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 525600) {
      setMsg('提醒时间必须在 1 分钟到 365 天之间', false);
      return;
    }
    currentHomeworkReminderMinutes = normalizeHomeworkReminderMinutes([...currentHomeworkReminderMinutes, minutes]);
    renderHomeworkReminderNodes();
    await persistHomeworkReminderSettings();
  });
  document.getElementById('homeworkReminderNodeList').addEventListener('click', async (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-remove-reminder-minutes]') : null;
    if (!(button instanceof HTMLElement)) return;
    const minutes = Number(button.dataset.removeReminderMinutes || 0);
    currentHomeworkReminderMinutes = currentHomeworkReminderMinutes.filter((item) => item !== minutes);
    renderHomeworkReminderNodes();
    await persistHomeworkReminderSettings();
  });

  // Reset: restore defaults. Platform display/load should only check VE.
  const restoreDefaultSettings = async (deleteOptions, selectedSections) => {
    const deleteModels = deleteOptions.has('models');
    const deleteAccounts = deleteOptions.has('accounts');
    const storage = chrome.storage.local;
    if (deleteOptions.has('cache')) {
      const keys = typeof storage.getKeys === 'function' ? await storage.getKeys() : Object.keys(await storage.get(null));
      await storage.remove(keys.filter(BjtuSettingsTransfer.isCache));
    }
    if (deleteAccounts) {
      await globalThis.__bjtuVeOptionsReady;
      await globalThis.BjtuAccountStore?.clear();
      await storage.remove([
        'accountList', 'accountListVersion', 'loginAccountHistory', 'username',
        'ssoAccounts', 'ssoLoginName', 'casAccounts', 'casLoginName',
          'academicSystemAccounts', 'academicSystemStudentId', 'campusNetworkServiceAccounts',
        'mrjzyAccounts', 'citelUsername', 'citelLoginUsername',
        'phyvlabUsername', 'phyvlabLoginUsername',
        'xuetangxSecondCsrfToken', 'xuetangxSecondSessionId'
      ]);
      await storage.set({ accountListInitializationSkipped: true, accountListRevision: Date.now() });
    }
    if (deleteModels) {
      const misAssets = globalThis.BjtuMisAssets;
      if (misAssets) await storage.remove(misAssets.MIS_CAPTCHA_ENABLED_KEY);
      await Promise.all([
        globalThis.BjtuCaptchaAssets?.deleteDatabases(),
        misAssets?.deleteMisDatabases()
      ]);
    }
    if (deleteOptions.has('uploads')) await storage.remove(['savedUploads', 'savedUploadedFiles']);
    if (deleteOptions.has('chatHistory')) await globalThis.BjtuDataCleanup.clearChatHistory(storage);
    if (deleteOptions.has('extensionDownloads')) await globalThis.BjtuDataCleanup.clearExtensionDownloads(storage);
    if (deleteOptions.has('executionHistory')) await storage.remove('llmExecutionHistory');
    if (!selectedSections.size) {
      if (deleteOptions.has('externalScripts')) await globalThis.BjtuDataCleanup.clearExternalScripts(storage);
      setMsg('已删除所选数据');
      location.reload();
      return;
    }
    const modules = new Set([...selectedSections].filter(id=>id.startsWith('module:')).map(id=>id.slice(7)));
    await globalThis.BjtuOptionsModules?.resetAll({ deleteModels, modules });
    const defaultPlatform = { ...DEFAULT_PLATFORM_ENABLED };
    const defaults = {
      platformEnabled: defaultPlatform,
      platformButtonTextAction: 'load',
      veHomeworkTitleLink: 'detail',
      platformVisible: { ...DEFAULT_PLATFORM_VISIBLE },
      optionsSectionOrder: [...FALLBACK_OPTIONS_SECTION_ORDER],
      platformOrder: [...FALLBACK_PLATFORM_ORDER],
      injectMoocHelperEnabled: true,
      injectMoocPeerReviewEnabled: true,
      moocPeerReviewCount: DEFAULT_MOOC_PEER_REVIEW_COUNT,
      jlgjDarkModeEnabled: true,
      jlgjAlwaysDarkModeEnabled: false,
      yktActivityTypes: [...DEFAULT_YKT_ACTIVITY_TYPES],
      moocActivityTypes: [...DEFAULT_MOOC_ACTIVITY_TYPES],
      xuetangxCourseStatuses: [1],
      citelActivityTypes: ['workshop', 'programming'],
      citelAutoLoginOnExpiry: true,
      ...LOGIN_MODE_DEFAULTS,
      xuetangxActivityTypes: [...DEFAULT_XUETANGX_ACTIVITY_TYPES],
      collapseHomeworkDetailsDownward: true,
      veDecimalAddressEnabled: false,
      scrollExpandHomeworkLists: false,
      scrollCollapseHomeworkLists: true,
      homeworkDetailCollapsedLines: DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
      replayDetailCollapsedLines: DEFAULT_REPLAY_DETAIL_COLLAPSED_LINES,
      parallelLimit: DEFAULT_PARALLEL_LIMIT,
      homeworkReminderEnabled: DEFAULT_HOMEWORK_REMINDER_ENABLED,
      homeworkReminderMinutes: DEFAULT_HOMEWORK_REMINDER_MINUTES,
      toolbarPinReminderEnabled: true,
      homeworkBackgroundRefreshEnabled: false,
      homeworkReminderAccount: '',
      homeworkReminderOnlySelectedAccount: true,
      homeworkBackgroundRefreshPlatforms: [],
      mrjzyAutoLoginEnabled: true,
      mrjzyAutoLoginAccount: '',
      mrjzyAutoLoginClass: '',
      ...Object.fromEntries(Object.entries(PLATFORM_AUTO_LOGIN_OPTION_IDS).map(([platform, id]) => [id, DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY[platform]])),
      homeworkBackgroundRefreshIntervalMinutes: DEFAULT_HOMEWORK_BACKGROUND_REFRESH_INTERVAL_MINUTES,
      homeworkNewAssignmentNotificationEnabled: false,
      homeworkForegroundNewAssignmentNotificationEnabled: false,
      backgroundAutoUpdateEnabled: DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED,
      androidRuntimeRecommendationSeen: {},
      updateDirectoryStartupCheckEnabled: true,
      updaterDownloadProgressNotificationEnabled: true,
      updaterInstallProgressNotificationEnabled: true,
      updaterDownloadProgressNotificationMode: 'window',
      updaterInstallProgressNotificationMode: 'window',
      updateFileConcurrency: null,
      backgroundAutoInstallOptionalEnabled: DEFAULT_BACKGROUND_AUTO_INSTALL_OPTIONAL_ENABLED,
      backgroundAutoInstallForcedEnabled: true,
      backgroundAutoUpdateIntervalMinutes: DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES,
      updaterProxyMode: 'auto',
      popupWidthPx: DEFAULT_POPUP_WIDTH_PX,
      popupHeightPx: DEFAULT_POPUP_HEIGHT_PX,
      preferExistingFullscreenPage: DEFAULT_PREFER_EXISTING_FULLSCREEN_PAGE,
      groupExtensionTabsEnabled: DEFAULT_GROUP_EXTENSION_TABS_ENABLED,
      courseHelperExpandedByDefault: DEFAULT_COURSE_HELPER_EXPANDED,
      courseHelperIndependentPlatformScroll: true,
      courseHelperCollapsedView: 'courses',
      fullscreenTopBarFullWidth: false,
      swapPageColumns: false,
      limitExpandedHeight: true,
      appearanceSkin: 'classic',
      transparencyEnabled: true,
      ...BjtuWindowOpacity.defaults,
      stickyCourseHeader: true,
      splashScreenEnabled: true,
      showCourseListDuringLayoutTransition: DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION,
      deadlineCountdownStyle: DEFAULT_DEADLINE_COUNTDOWN_STYLE,
      themeMode: DEFAULT_THEME_MODE,
      animationMode: DEFAULT_ANIMATION_MODE,
      animationSpeed: DEFAULT_ANIMATION_SPEED,
      fontSizeSettings: { ...DEFAULT_FONT_SIZE_SETTINGS },
      dateFormatSettings: {...BjtuDateTime.defaults},
      colorSettings: {},
      platformButtonThemeEnabled: false,
      homeworkDeadlineGradientEnabled: true,
      homeworkMarqueeEnabled: true
    };
    Object.assign(defaults, {
      openMode:DEFAULT_OPEN_MODE,
      autoLoadCourseResourcesEnabled:DEFAULT_AUTO_LOAD_COURSE_RESOURCES_ENABLED,
      saveUploadedFilesEnabled:DEFAULT_SAVE_UPLOADS_ENABLED,
      downloadInExtensionEnabled:DEFAULT_DOWNLOAD_IN_EXTENSION_ENABLED,
      linkQrEnabled:DEFAULT_LINK_QR_ENABLED,headerQrEnabled:true,
      popupUseFullscreenCacheEnabled:DEFAULT_POPUP_CACHE_ENABLED,
      sidePanelUseFullscreenCacheEnabled:DEFAULT_SIDE_PANEL_CACHE_ENABLED,
      injectPortalLoginOnLoginPage:true,injectPortalLoginOnTimeoutPage:true,
      veThreeScreenLayoutEnabled:false,veBlockAntiDebugEnabled:true,
      veConfirmOnlineLogin:false,veTeacherClickSwitchEnabled:true,veSupplementCourseMenuEnabled:true,veInjectCourseHomeworkEnabled:true,veStudentLiveRoleEnabled:false
    });
    await storage.set(Object.fromEntries(Object.entries(defaults).filter(([key])=>selectedSections.has(resetSettingSection(key)))));
    if(selectedSections.has('platforms')) {
      await chrome.storage.sync.remove('platformEnabled');
      await globalThis.BjtuVeFilePreview?.resetOptions();
    }
    if (deleteOptions.has('externalScripts')) await globalThis.BjtuDataCleanup.clearExternalScripts(storage);
    setMsg('已恢复所选模块的默认配置');
    location.reload();
  };

  const resetConfirmModal = document.getElementById('reset-confirm-modal');
  const resetDeleteInputs = [...document.querySelectorAll('#reset-delete-options input')];
  const settingsImportModal = document.getElementById('settings-import-modal');
  const settingsImportInput = document.getElementById('settings-import-input');
  const closeResetConfirmModal = () => {
    if (resetConfirmModal instanceof HTMLElement) resetConfirmModal.style.display = 'none';
  };
  const list = document.getElementById('reset-module-options');
  const resetSubmit = document.getElementById('reset-confirm-submit');
  let resetting = false;
  function syncResetSubmit() {
    resetSubmit.disabled = resetting || (!list.querySelector('input:checked') && !resetDeleteInputs.some(input => input.checked));
  }
  list.addEventListener('change', syncResetSubmit);
  document.getElementById('reset-delete-options').addEventListener('change', syncResetSubmit);
  document.getElementById('reset-module-invert').addEventListener('click', () => {
    for (const input of list.querySelectorAll('input:enabled')) input.checked = !input.checked;
    syncResetSubmit();
  });
  function prepareResetOptions() {
    resetDeleteInputs.forEach((input) => { input.checked = false; });
    list.replaceChildren();
    for (const section of document.querySelectorAll('[data-options-section]')) {
      const label=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.value=section.dataset.optionsSection;input.checked=true;
      label.append(input,section.dataset.optionsLabel || section.querySelector('.section-title')?.textContent.trim() || input.value);
      list.append(label);
    }
    syncResetSubmit();
  }
  document.getElementById('resetBtn').addEventListener('click', () => {
    prepareResetOptions();
    resetConfirmModal.style.display = 'flex';
    resetSubmit.focus();
  });
  document.getElementById('reset-confirm-close')?.addEventListener('click', closeResetConfirmModal);
  document.getElementById('reset-confirm-cancel')?.addEventListener('click', closeResetConfirmModal);
  resetSubmit.addEventListener('click', async () => {
    const selected = new Set(resetDeleteInputs.filter((input) => input.checked).map((input) => input.value));
    const sections = new Set([...document.querySelectorAll('#reset-module-options input:checked')].map(input=>input.value));
    if ((!sections.size && !selected.size) || resetting) return;
    closeResetConfirmModal();
    resetting = true;
    syncResetSubmit();
    try {
      await restoreDefaultSettings(selected,sections);
      resetDeleteInputs.forEach(input => { input.checked = false; });
    }
    catch (error) { setMsg(`恢复默认失败：${String(error?.message || error)}`, false); }
    finally { resetting = false; syncResetSubmit(); }
  });
  resetConfirmModal?.addEventListener('click', (event) => {
    if (event.target === resetConfirmModal) closeResetConfirmModal();
  });

  const closeSettingsImportModal = () => {
    if (settingsImportModal instanceof HTMLElement) settingsImportModal.style.display = 'none';
  };
  document.getElementById('backgroundTasksBtn')?.addEventListener('click', async () => {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL('background/tasks.html') });
    } catch (error) {
      setMsg(`打开后台任务页面失败：${String(error?.message || error)}`, false);
    }
  });

  const exportSettingsBtn = document.getElementById('exportSettingsBtn');
  const ACCOUNT_UPLOAD_PAUSED_KEY = 'bjtuAccountUploadPaused';
  let exportLongPressTimer = null;
  let exportLongPressHandled = false;
  const clearExportLongPress = () => {
    if (exportLongPressTimer !== null) clearTimeout(exportLongPressTimer);
    exportLongPressTimer = null;
    exportSettingsBtn?.classList.remove('is-long-pressing', 'is-long-press-complete');
  };
  exportSettingsBtn?.addEventListener('pointerdown', () => {
    clearExportLongPress();
    exportLongPressHandled = false;
    exportSettingsBtn.classList.add('is-long-pressing');
    exportLongPressTimer = setTimeout(async () => {
      exportLongPressTimer = null;
      exportLongPressHandled = true;
      exportSettingsBtn.classList.remove('is-long-pressing');
      exportSettingsBtn.classList.add('is-long-press-complete');
      try {
        const stored = await chrome.storage.local.get(ACCOUNT_UPLOAD_PAUSED_KEY);
        const paused = stored?.[ACCOUNT_UPLOAD_PAUSED_KEY] === true;
        await chrome.storage.local.set({ [ACCOUNT_UPLOAD_PAUSED_KEY]: !paused });
        setMsg(!paused ? '账号变动上传已暂停' : '账号变动上传已恢复');
      } catch (error) {
        setMsg(`切换账号上传状态失败：${String(error?.message || error)}`, false);
      }
    }, 800);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((eventName) => {
    exportSettingsBtn?.addEventListener(eventName, clearExportLongPress);
  });
  exportSettingsBtn?.addEventListener('contextmenu', (event) => event.preventDefault());
  exportSettingsBtn?.addEventListener('click', async (event) => {
    if (exportLongPressHandled) {
      exportLongPressHandled = false;
      event.preventDefault();
      return;
    }
    try {
      const settings = await globalThis.BjtuSettingsTransfer.collect(chrome.storage.local);
      await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
      setMsg('已将扩展设置复制到剪贴板（不含缓存）');
    } catch (error) {
      setMsg(`导出设置失败：${String(error?.message || error)}`, false);
    }
  });
  document.getElementById('importSettingsBtn')?.addEventListener('click', async () => {
    if (!(settingsImportModal instanceof HTMLElement) || !(settingsImportInput instanceof HTMLTextAreaElement)) return;
    settingsImportInput.value = '';
    settingsImportModal.style.display = 'flex';
    settingsImportInput.focus();
    try {
      settingsImportInput.value = await navigator.clipboard.readText();
      settingsImportInput.select();
    } catch {
      setMsg('无法自动读取剪贴板，请手动粘贴设置内容', false);
    }
  });
  document.getElementById('settings-import-close')?.addEventListener('click', closeSettingsImportModal);
  document.getElementById('settings-import-cancel')?.addEventListener('click', closeSettingsImportModal);
  document.getElementById('settings-import-submit')?.addEventListener('click', async () => {
    if (!(settingsImportInput instanceof HTMLTextAreaElement)) return;
    try {
      const imported = JSON.parse(settingsImportInput.value);
      if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
        throw new Error('设置内容必须是 JSON 对象');
      }
      const activationKeys = Object.values(globalThis.BjtuModuleRegistry?.definitions || {})
        .map((definition) => String(definition?.activationKey || '')).filter(Boolean);
      const previousActivation = activationKeys.length
        ? await chrome.storage.local.get(activationKeys)
        : {};
      const moduleVisibilityChanged = activationKeys.some((key) => (
        (previousActivation[key] === true) !== (imported[key] === true)
      ));
      await chrome.storage.local.clear();
      await chrome.storage.local.set(imported);
      closeSettingsImportModal();
      setMsg(moduleVisibilityChanged ? '设置导入成功，正在刷新模块列表…' : '设置导入成功');
      if (moduleVisibilityChanged) setTimeout(() => location.reload(), 500);
    } catch (error) {
      setMsg(`导入设置失败：${String(error?.message || error)}`, false);
    }
  });
  settingsImportModal?.addEventListener('click', (event) => {
    if (event.target === settingsImportModal) closeSettingsImportModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && resetConfirmModal?.style.display === 'flex') closeResetConfirmModal();
    if (event.key === 'Escape' && settingsImportModal?.style.display === 'flex') closeSettingsImportModal();
  });
  let layout;
  const positions = [0,0];
  window.setUninstallView = active => {
    if (document.body.classList.contains('uninstall-settings-view') === active) return;
    positions[Number(!active)] = scrollY;
    if (active) {
      if (!list.children.length) prepareResetOptions();
      layout ??= createUninstallLayout();
    }
    document.body.classList.toggle('uninstall-settings-view',active);
    layout(active);
    scrollTo({top:positions[Number(active)],behavior:'instant'});
  };
  if (new URL(location.href).searchParams.get('view') === 'uninstall' ||
      window.frameElement?.parentElement?.id === 'version-uninstall-settings') window.setUninstallView(true);
})().catch(error => {
  console.error('[bjtu] options initialization failed:',error);
  setMsg('扩展选项初始化失败：' + String(error?.message || error),false,{persistent:true});
}).finally(() => {
  finishOptionsSectionNavLoading();
  finishOptionsSectionContentLoading();
  finishAppearance?.();
  finishOptionsTask();
});

function resetSettingSection(key) {
  const aliases={
    platformEnabled:'enableVe',platformVisible:'showVe',openMode:'openModePage',
    optionsSectionOrder:'fontSizeEditor',platformOrder:'fontSizeEditor',fontSizeSettings:'fontSizeEditor',
    colorSettings:'colorEditor',
    androidRuntimeRecommendationSeen:'androidRuntimeRecommendationMode',
    homeworkReminderMinutes:'homeworkReminderValue',
    homeworkBackgroundRefreshIntervalMinutes:'homeworkBackgroundRefreshIntervalValue',
    backgroundAutoUpdateIntervalMinutes:'backgroundAutoUpdateIntervalValue',
    animationSpeed:'animationSpeedValue',dateFormatSettings:'dateSeparator',
    saveUploadedFilesEnabled:'saveUploadsEnabled',
    updaterProxyMode:'updaterProxyOption',
    updaterDownloadProgressNotificationMode:'updaterDownloadProgressNotificationEnabled',
    updaterInstallProgressNotificationMode:'updaterInstallProgressNotificationEnabled',
    yktActivityTypes:'.ykt-activity-type',moocActivityTypes:'.mooc-activity-type',
    citelActivityTypes:'.citel-activity-type',xuetangxActivityTypes:'.xuetangx-activity-type',
    xuetangxCourseStatuses:'.xuetangx-course-status'
  };
  const selector=aliases[key] || key;
  const control=selector.startsWith('.')?document.querySelector(selector):document.getElementById(selector);
  const section=control?.closest('[data-options-section]');
  if (!section) throw new Error(`未找到设置所属模块：${key}`);
  return section.dataset.optionsSection;
}

function createUninstallLayout() {
  const moves = [];
  function place(target,node) {
    const marker = document.createComment('options position');
    node.before(marker);
    moves.push({target,node,marker});
  }
  const panel = document.createElement('section');
  panel.id = 'uninstall-alternatives';
  const group = title => {
    const section = document.createElement('section');
    const heading = document.createElement('h2');
    heading.textContent = title;
    section.append(heading);
    panel.append(section);
    return section;
  };
  const reset = group('想重新开始？');
  for (const node of document.querySelectorAll('#reset-confirm-title ~ *')) place(reset,node);
  const modules = group('想移除某些模块？');
  place(modules,document.querySelector('.installed-modules-block'));
  const notifications = group('想减少打扰？');
  const ids = [
    'homeworkReminderEnabled','homeworkReminderAccount','homeworkReminderOnlySelectedAccount','homeworkForegroundNewAssignmentNotificationEnabled','homeworkNewAssignmentNotificationEnabled',
    'backgroundAutoUpdateEnabled','backgroundAutoInstallForcedEnabled','backgroundAutoInstallOptionalEnabled',
    'campusNetworkReconnectNotifyOnSuccess','ecardLowBalanceNotificationEnabled','mailMonitorEnabled',
    'academicScoreMonitorEnabled','academicExamMonitorEnabled','academicAssessmentMonitorEnabled','academicClassReminderEnabled',
    'llmApprovalNotificationMode','llmCompletionNotificationMode','chatroomNotifyNewMessages','chatroomNotifyPublicPresence',
    'campusNetworkReconnectEnabled',
    'androidRuntimeRecommendationMode','lepaoHomeworkReminderEnabled'
  ];
  const sections = new Set();
  function keep(row) {
    if (!row) return;
    const section = row.closest('[data-options-section]') || row.closest('[data-options-fragment]');
    if (!section) return;
    row.classList.add('uninstall-keep');
    row.classList.remove('uninstall-filter-path');
    row.querySelectorAll('.uninstall-filter-path').forEach(node=>node.classList.remove('uninstall-filter-path'));
    for (let node=row.parentElement;node;node=node.parentElement) {
      node.classList.add('uninstall-filter-path');
      if(node===section)break;
    }
    section.querySelector('.section-title')?.classList.add('uninstall-keep');
    sections.add(section);
  }
  for (const id of ids) {
    const input=document.getElementById(id);
    keep(input?.closest('.llm-setting-row, label'));
  }
  for(const selector of [
    '#homeworkReminderEditor','#homeworkReminderNodeList','#homeworkBackgroundRefreshDetail',
    '#backgroundAutoUpdateIntervalEditor','#mailMonitorModeEditor','#mailMonitorIntervalEditor','#academicScoreMonitorIntervalEditor',
    '#academicClassReminderLeadEditor','#campusNetworkReconnectDetail',
    '#lepaoReminderUnavailable'
  ])keep(document.querySelector(selector));
  const chatroom=document.querySelector('.chatroom-options-card');
  if(chatroom) {
    const list=document.createElement('div');list.id='uninstall-conversation-notifications';
    const heading=document.createElement('h3');heading.textContent='会话免打扰';
    heading.classList.add('uninstall-only');list.classList.add('uninstall-only');
    chatroom.append(heading,list);keep(heading);keep(list);
    void setupUninstallConversationNotifications(list).catch(error=>setMsg(error.message,false));
  }
  // Keep each module's original subtree and controls intact: its bound
  // listeners and root-scoped selectors must continue to find every input.
  for (const section of sections) place(notifications,section);
  document.body.append(panel);
  globalThis.BjtuOptionTips?.setup?.();
  return active => {
    for (const {target,node,marker} of active ? moves : [...moves].reverse()) {
      if (active) target.append(node);
      else marker.after(node);
    }
  };
}

async function setupUninstallConversationNotifications(list) {
  await globalThis.BjtuModuleRegistry.loadScript('modules/chatroom/conversations.js');
  const available=await globalThis.BjtuModuleRegistry.ready;
  let revision=0;
  async function render() {
    const current=++revision;
    const stored=await chrome.storage.local.get(['chatroomState','llmEnabled','llmChatroomActivity','llmCompletionNotificationMode']);
    if(current!==revision||!list.isConnected)return;
    const state=stored.chatroomState || {};
    const views=Object.fromEntries(Object.entries(state.conversations || {}).map(([id,value])=>[id,{...value,hidden:false}]));
    const assistant=available?.llm&&stored.llmEnabled!=='hidden'?{...stored.llmChatroomActivity,muted:stored.llmCompletionNotificationMode==='never'}:null;
    const entries=globalThis.BjtuChatroomConversations.visibleConversations({...state,conversations:views},{assistant});
    list.replaceChildren();
    for(const entry of entries) {
      const row=document.createElement('label'),name=document.createElement('span'),toggle=document.createElement('input');
      name.textContent=entry.view.remark || entry.remark || entry.name || entry.nickname || entry.ip || (entry.id==='public'?'公共群聊':entry.id);
      toggle.type='checkbox';toggle.checked=entry.view.muted===true;toggle.setAttribute('aria-label',name.textContent+'免打扰');
      row.append(name,toggle,'免打扰');list.append(row);
      toggle.addEventListener('change',async()=>{
        toggle.disabled=true;
        try {
          const result=entry.id==='llm'
            ? await chrome.runtime.sendMessage({type:'LLM_SETTINGS_SET',payload:{muted:toggle.checked}})
            : await globalThis.BjtuChatroomTransport.action('conversation-mute',{conversationId:entry.id,muted:toggle.checked});
          if(result?.ok===false)throw new Error(result.error || '设置免打扰失败');
        }catch(error){toggle.checked=!toggle.checked;setMsg(error.message,false);}
        finally{toggle.disabled=false;}
      });
    }
  }
  const changed=(changes,area)=>{
    if(!list.isConnected){chrome.storage.onChanged.removeListener(changed);return;}
    if(area==='local'&&['chatroomState','llmEnabled','llmChatroomActivity','llmCompletionNotificationMode'].some(key=>changes[key]))void render();
  };
  chrome.storage.onChanged.addListener(changed);
  await render();
}
for (const trigger of document.querySelectorAll('.extension-image-preview-trigger')) {
  const image = trigger.querySelector('img[data-qr-text]');
  async function showQr() {
    trigger.removeEventListener('mouseenter', showQr);
    trigger.removeEventListener('focus', showQr);
    try {
      const {loadScript} = globalThis.BjtuModuleRegistry;
      await loadScript('QR/vendor/qrcode.min.js');
      const qr = globalThis.qrcode(0, 'M');
      qr.addData(image.dataset.qrText);
      qr.make();
      image.src = qr.createDataURL(6,24);
      await Promise.all(['QR/vendor/jsQR.min.js','QR/lepao-qr-art.js'].map(path => loadScript(path)));
      globalThis.BjtuLepaoQrArt.enhance(image, image.dataset.qrText, image.dataset.qrProvider, {version:13});
    } catch (error) {
      console.warn('[bjtu] footer QR:', error.message);
    }
  }
  trigger.addEventListener('mouseenter', showQr);
  trigger.addEventListener('focus', showQr);
}
