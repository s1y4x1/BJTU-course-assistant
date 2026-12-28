(function initBjtuAppearanceOptions(global) {
  'use strict';

  const DEFAULT_THEME_MODE = 'system';
  const DEFAULT_ANIMATION_MODE = 'system';
  const DEFAULT_ANIMATION_SPEED = 1;
  const DEFAULT_COURSE_HELPER_EXPANDED = false;
  const DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION = false;
  const DEFAULT_SPLASH_SCREEN_ENABLED = true;
  const DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES = 3;
  const DEFAULT_FONT_SIZE_SETTINGS = Object.freeze({
    zeroTitle: 24,
    icon: 22,
    primaryTitle: 20,
    secondaryTitle: 16,
    body: 13,
    auxiliary: 11
  });
  const FALLBACK_OPTIONS_SECTION_ORDER = Object.freeze([
    'updater', 'appearance', 'popup', 'platforms', 'reminders',
    'module:sso', 'module:ecard', 'module:campusnet', 'module:captcha', 'module:mail',
    'module:academic', 'module:api', 'module:local-bridge', 'module:llm',
    'module:chatroom', 'module:lepao'
  ]);
  const FALLBACK_PLATFORM_ORDER = Object.freeze([
    've', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'
  ]);
  const STATIC_SECTION_LABELS = Object.freeze({
    updater: '更新',
    appearance: '外观',
    popup: '窗口与页面',
    platforms: '平台显示与加载',
    reminders: '作业截止提醒'
  });
  const PLATFORM_ORDER_LABELS = Object.freeze({
    ve: '智慧课程平台',
    ykt: '雨课堂',
    mrjzy: '每日交作业',
    jlgj: '接龙管家',
    mooc: '中国大学MOOC',
    xuetangx: '学堂在线',
    citel: 'CITEL',
    phyvlab: '物理在线'
  });

  let setMessage = (...args) => global.BjtuOptionsMessage?.show?.(...args);
  let currentOptionsSectionOrder = [...FALLBACK_OPTIONS_SECTION_ORDER];
  let currentPlatformOrder = [...FALLBACK_PLATFORM_ORDER];
  let currentFontSizeSettings = { ...DEFAULT_FONT_SIZE_SETTINGS };
  let animationSpeedDragging = false;
  let animationSpeedWritePromise = null;
  let pendingAnimationSpeed = null;
  let animationUiRefreshRevision = 0;
  let initialized = false;

  const byId = (id) => document.getElementById(id);

  function setMsg(text, ok = true, options = {}) {
    setMessage(text, ok, options);
  }

  function normalizeDetailCollapsedLines(value, fallback = DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES, allowUnlimited = false) {
    if (allowUnlimited && (value === '' || value === null)) return null;
    if (value === '' || value === null || value === undefined) return fallback;
    const lines = Number(value);
    return Number.isFinite(lines) && lines >= 0 ? Math.trunc(lines) : fallback;
  }

  function normalizeOptionsSectionOrder(raw) {
    return global.BjtuUiOrder?.normalizeOptionsSections(raw) || [...FALLBACK_OPTIONS_SECTION_ORDER];
  }

  function normalizePlatformOrder(raw) {
    return global.BjtuUiOrder?.normalizePlatforms(raw) || [...FALLBACK_PLATFORM_ORDER];
  }

  function getAvailableSections() {
    const available = global.__bjtuAvailableModules || {};
    const labels = new Map(Object.entries(STATIC_SECTION_LABELS));
    Object.entries(global.BjtuModuleRegistry?.definitions || {}).forEach(([id, definition]) => {
      if (!definition?.options) return;
      if (available[id] === false) return;
      labels.set(`module:${id}`, definition.label || id);
    });
    return labels;
  }

  function getVisibleOptionsOrderEntries() {
    const labels = getAvailableSections();
    return currentOptionsSectionOrder
      .filter((id) => labels.has(id))
      .map((id) => ({ id, label: labels.get(id) }));
  }

  function getVisiblePlatformOrderEntries() {
    const available = global.__bjtuAvailableModules || {};
    return currentPlatformOrder
      .filter((id) => available[id] !== false && PLATFORM_ORDER_LABELS[id])
      .map((id) => ({ id, label: PLATFORM_ORDER_LABELS[id] }));
  }

  function renderUiOrderList(containerId, entries, group) {
    const container = byId(containerId);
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

  function renderUiOrderEditor() {
    renderUiOrderList('optionsSectionOrderList', getVisibleOptionsOrderEntries(), 'sections');
    renderUiOrderList('platformOrderList', getVisiblePlatformOrderEntries(), 'platforms');
  }

  async function saveUiOrder(group, visibleOrder) {
    if (group === 'sections') {
      const visibleSet = new Set(visibleOrder);
      currentOptionsSectionOrder = normalizeOptionsSectionOrder([
        ...visibleOrder,
        ...currentOptionsSectionOrder.filter((id) => !visibleSet.has(id))
      ]);
      await chrome.storage.local.set({ optionsSectionOrder: currentOptionsSectionOrder });
    } else {
      const visibleSet = new Set(getVisiblePlatformOrderEntries().map((entry) => entry.id));
      const reorderedVisible = [...visibleOrder];
      currentPlatformOrder = normalizePlatformOrder(currentPlatformOrder.map((id) => (
        visibleSet.has(id) ? reorderedVisible.shift() : id
      )));
      await chrome.storage.local.set({ platformOrder: currentPlatformOrder });
    }
    renderUiOrderEditor();
    setMsg('已应用排序');
  }

  function setupUiOrderEditor() {
    const sectionList = byId('optionsSectionOrderList');
    const platformList = byId('platformOrderList');
    if (!sectionList || !platformList) return;

    let dragged = null;
    document.querySelectorAll('.ui-order-list').forEach((list) => {
      let dropTarget = null;
      let dropAfter = false;

      const clearDropIndicator = () => {
        if (dropTarget) dropTarget.classList.remove('drop-before', 'drop-after');
        dropTarget = null;
      };

      const isAfterItemMidpoint = (item, clientY) => {
        const rect = item.getBoundingClientRect();
        return clientY > rect.top + rect.height / 2;
      };

      const setDropIndicator = (target, after) => {
        if (dropTarget && dropTarget !== target) {
          dropTarget.classList.remove('drop-before', 'drop-after');
        }
        dropTarget = target;
        dropAfter = after;
        target.classList.toggle('drop-before', !after);
        target.classList.toggle('drop-after', after);
      };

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

      list.addEventListener('dragstart', (event) => {
        const item = event.target.closest('.ui-order-item');
        if (!item) return;
        dragged = { id: String(item.dataset.orderId || ''), group: String(item.dataset.orderGroup || '') };
        item.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', dragged.id);
        }
      });

      list.addEventListener('dragend', (event) => {
        event.target.closest('.ui-order-item')?.classList.remove('dragging');
        clearDropIndicator();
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

  function updateThemeModeUi(value) {
    const mode = global.BjtuTheme?.normalizeMode(value) || DEFAULT_THEME_MODE;
    const container = byId('themeMode');
    if (!container) return;
    const btns = container.querySelectorAll('.theme-mode-btn');
    btns.forEach((btn) => {
      btn.classList.toggle('theme-mode-btn--active', btn.dataset.value === mode);
      btn.classList.remove('theme-mode-btn--system-active');
    });
    if (mode === 'system') {
      const prefersDark = global.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
      const systemValue = prefersDark ? 'dark' : 'light';
      container.querySelector(`.theme-mode-btn[data-value="${systemValue}"]`)
        ?.classList.add('theme-mode-btn--system-active');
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
    const mode = global.BjtuMotion?.normalizeMode(modeValue) || DEFAULT_ANIMATION_MODE;
    const speed = global.BjtuMotion?.normalizeSpeed(speedValue) || DEFAULT_ANIMATION_SPEED;
    const container = byId('animationMode');
    if (container) {
      container.querySelectorAll('.animation-mode-btn').forEach((btn) => {
        btn.classList.toggle('animation-mode-btn--active', btn.dataset.value === mode);
        btn.classList.remove('animation-mode-btn--system-active');
      });
      const systemReduced = global.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
      if (mode === 'system') {
        container.querySelector(`.animation-mode-btn[data-value="${systemReduced ? 'off' : 'on'}"]`)
          ?.classList.add('animation-mode-btn--system-active');
      }
    }
    const enabled = mode === 'on' || (mode === 'system' && global.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches !== true);
    const speedOption = byId('animationSpeedOption');
    const speedInput = byId('animationSpeed');
    if (speedOption) speedOption.hidden = !enabled;
    if (speedInput) {
      speedInput.min = String(Math.min(0.25, speed));
      speedInput.max = String(Math.max(2, speed));
      speedInput.value = String(speed);
    }
    const valueInput = byId('animationSpeedValue');
    if (valueInput) valueInput.value = formatAnimationSpeedValue(speed);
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

  function setChecked(id, checked) {
    const input = byId(id);
    if (input instanceof HTMLInputElement) input.checked = checked === true;
  }

  function applyBooleanUi(id, raw, fallback = true) {
    setChecked(id, raw === undefined ? fallback : !!raw);
  }

  async function init(context = {}) {
    if (typeof context.setMessage === 'function') setMessage = context.setMessage;
    if (initialized) return;
    initialized = true;

    await global.BjtuUiOrder?.ready;
    await global.BjtuModuleRegistry?.ready;

    const storedOrder = await chrome.storage.local.get(['optionsSectionOrder', 'platformOrder']);
    currentOptionsSectionOrder = normalizeOptionsSectionOrder(storedOrder.optionsSectionOrder);
    currentPlatformOrder = normalizePlatformOrder(storedOrder.platformOrder);
    renderUiOrderEditor();
    setupUiOrderEditor();
    global.initWindowOpacityOptions();
    global.BjtuOptionsModules?.onLoadingChange?.(() => renderUiOrderEditor());

    const stored = await chrome.storage.local.get([
      'collapseHomeworkDetailsDownward',
      'scrollExpandHomeworkLists',
      'scrollCollapseHomeworkLists',
      'homeworkDetailCollapsedLines',
      'courseHelperExpandedByDefault',
      'courseHelperIndependentPlatformScroll',
      'courseHelperCollapsedView',
      'showCourseListDuringLayoutTransition',
      'fullscreenTopBarFullWidth',
      'stickyCourseHeader',
      'splashScreenEnabled',
      'swapPageColumns',
      'limitExpandedHeight',
      'appearanceSkin',
      'mistThemeEnabled',
      'themeMode',
      'animationMode',
      'animationSpeed',
      'fontSizeSettings',
      'dateFormatSettings'
    ]);

    applyBooleanUi('collapseHomeworkDetailsDownward', stored.collapseHomeworkDetailsDownward, true);
    applyBooleanUi('scrollExpandHomeworkLists', stored.scrollExpandHomeworkLists, false);
    applyBooleanUi('scrollCollapseHomeworkLists', stored.scrollCollapseHomeworkLists, true);
    const homeworkDetailInput = byId('homeworkDetailCollapsedLines');
    if (homeworkDetailInput) {
      homeworkDetailInput.value = String(normalizeDetailCollapsedLines(
        stored.homeworkDetailCollapsedLines,
        DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
        true
      ) ?? '');
    }
    applyBooleanUi('courseHelperExpandedByDefault', stored.courseHelperExpandedByDefault, DEFAULT_COURSE_HELPER_EXPANDED);
    applyBooleanUi('courseHelperIndependentPlatformScroll', stored.courseHelperIndependentPlatformScroll, true);
    document.querySelectorAll('input[name="courseHelperCollapsedView"]').forEach((input) => {
      input.checked = input.value === (stored.courseHelperCollapsedView === 'timeline' ? 'timeline' : 'courses');
    });
    applyBooleanUi('showCourseListDuringLayoutTransition', stored.showCourseListDuringLayoutTransition, DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION);
    applyBooleanUi('fullscreenTopBarFullWidth', stored.fullscreenTopBarFullWidth, false);
    applyBooleanUi('stickyCourseHeader', stored.stickyCourseHeader, true);
    applyBooleanUi('splashScreenEnabled', stored.splashScreenEnabled, DEFAULT_SPLASH_SCREEN_ENABLED);
    applyBooleanUi('swapPageColumns', stored.swapPageColumns, false);
    applyBooleanUi('limitExpandedHeight', stored.limitExpandedHeight, true);

    const skinSelect = byId('appearanceSkin');
    if (skinSelect) {
      skinSelect.value = stored.appearanceSkin ?? (stored.mistThemeEnabled ? 'mist' : 'classic');
      skinSelect.addEventListener('change', () => {
        void chrome.storage.local.set({ appearanceSkin: skinSelect.value });
      });
    }

    for (const id of ['collapseHomeworkDetailsDownward', 'scrollExpandHomeworkLists', 'scrollCollapseHomeworkLists']) {
      byId(id)?.addEventListener('change', async (event) => {
        await chrome.storage.local.set({ [id]: event.currentTarget.checked === true });
        setMsg('已应用更改');
      });
    }
    homeworkDetailInput?.addEventListener('change', async () => {
      const value = normalizeDetailCollapsedLines(
        homeworkDetailInput.value,
        DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
        true
      );
      homeworkDetailInput.value = String(value ?? '');
      await chrome.storage.local.set({ homeworkDetailCollapsedLines: value });
      setMsg('已应用更改');
    });
    for (const id of [
      'courseHelperExpandedByDefault',
      'fullscreenTopBarFullWidth',
      'stickyCourseHeader',
      'splashScreenEnabled',
      'courseHelperIndependentPlatformScroll',
      'swapPageColumns',
      'limitExpandedHeight',
      'showCourseListDuringLayoutTransition'
    ]) {
      byId(id)?.addEventListener('change', async (event) => {
        await chrome.storage.local.set({ [id]: event.currentTarget.checked === true });
        setMsg('已应用更改');
      });
    }
    document.querySelectorAll('input[name="courseHelperCollapsedView"]').forEach((input) => {
      input.addEventListener('change', async ({ target }) => {
        if (target.name !== 'courseHelperCollapsedView' || !target.checked) return;
        await chrome.storage.local.set({ courseHelperCollapsedView: target.value === 'timeline' ? 'timeline' : 'courses' });
        setMsg('已应用更改');
      });
    });

    const dateSeparator = byId('dateSeparator');
    const dateOrder = byId('dateOrder');
    const dateSeparatorCustom = byId('dateSeparatorCustom');
    const updateDateUi = () => {
      if (!global.BjtuDateTime || !dateSeparator || !dateOrder || !dateSeparatorCustom) return;
      const value = global.BjtuDateTime.getSettings();
      dateSeparator.value = ['/', '-', '.'].includes(value.separator) ? value.separator : 'custom';
      if (document.activeElement !== dateSeparatorCustom) dateSeparatorCustom.value = value.separator;
      dateSeparatorCustom.hidden = dateSeparator.value !== 'custom';
      dateOrder.value = value.order;
    };
    updateDateUi();
    global.addEventListener('bjtu-date-format-change', updateDateUi);
    for (const input of [dateSeparator, dateSeparatorCustom, dateOrder]) {
      input?.addEventListener('change', () => {
        if (!global.BjtuDateTime || !dateSeparator || !dateOrder || !dateSeparatorCustom) return;
        dateSeparatorCustom.hidden = dateSeparator.value !== 'custom';
        if (input === dateSeparator && dateSeparator.value === 'custom') {
          dateSeparatorCustom.focus();
          return;
        }
        const separator = dateSeparator.value === 'custom' ? dateSeparatorCustom.value : dateSeparator.value;
        void chrome.storage.local.set({
          dateFormatSettings: global.BjtuDateTime.normalize({ separator, order: dateOrder.value })
        });
        setMsg('已应用更改');
      });
    }

    updateThemeModeUi(stored.themeMode);
    byId('themeMode')?.addEventListener('click', async (event) => {
      const btn = event.target.closest('.theme-mode-btn');
      if (!btn) return;
      const value = global.BjtuTheme?.normalizeMode(btn.dataset.value) || DEFAULT_THEME_MODE;
      await chrome.storage.local.set({ themeMode: value });
      updateThemeModeUi(value);
      setMsg('已应用更改');
    });

    updateAnimationUi(stored.animationMode, stored.animationSpeed);
    byId('animationMode')?.addEventListener('click', async (event) => {
      const btn = event.target.closest('.animation-mode-btn');
      if (!btn) return;
      const value = global.BjtuMotion?.normalizeMode(btn.dataset.value) || DEFAULT_ANIMATION_MODE;
      await chrome.storage.local.set({ animationMode: value });
      updateAnimationUi(value, global.BjtuMotion?.getSpeed());
      setMsg('已应用更改');
    });

    const applyAnimationSpeed = async (rawValue) => {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || parsed <= 0) return false;
      const value = global.BjtuMotion?.normalizeSpeed(parsed) || DEFAULT_ANIMATION_SPEED;
      if (animationSpeedDragging) {
        const valueInput = byId('animationSpeedValue');
        if (valueInput) valueInput.value = formatAnimationSpeedValue(value);
        global.BjtuMotion?.apply?.(global.BjtuMotion.getMode(), value);
        await persistAnimationSpeed(value);
        return true;
      }
      updateAnimationUi(global.BjtuMotion?.getMode(), value);
      global.BjtuMotion?.apply?.(global.BjtuMotion.getMode(), value);
      await persistAnimationSpeed(value);
      return true;
    };
    const animationSpeedInput = byId('animationSpeed');
    animationSpeedInput?.addEventListener('pointerdown', (event) => {
      animationSpeedDragging = true;
      try { animationSpeedInput.setPointerCapture(event.pointerId); } catch {}
    });
    const finishAnimationSpeedDrag = async () => {
      if (!animationSpeedDragging || !animationSpeedInput) return;
      const value = animationSpeedInput.value;
      animationSpeedDragging = false;
      await applyAnimationSpeed(value);
    };
    animationSpeedInput?.addEventListener('pointerup', () => { void finishAnimationSpeedDrag(); });
    animationSpeedInput?.addEventListener('pointercancel', () => { void finishAnimationSpeedDrag(); });
    animationSpeedInput?.addEventListener('lostpointercapture', () => { void finishAnimationSpeedDrag(); });
    animationSpeedInput?.addEventListener('input', (event) => {
      void applyAnimationSpeed(event.currentTarget.value);
    });
    animationSpeedInput?.addEventListener('change', () => setMsg('已应用更改'));
    byId('animationSpeedValue')?.addEventListener('change', async (event) => {
      if (!await applyAnimationSpeed(event.currentTarget.value)) {
        updateAnimationUi(global.BjtuMotion?.getMode(), global.BjtuMotion?.getSpeed());
        return;
      }
      setMsg('已应用更改');
    });

    currentFontSizeSettings = global.BjtuTypography?.normalizeSettings(stored.fontSizeSettings)
      || { ...DEFAULT_FONT_SIZE_SETTINGS };
    updateFontSizeUi();
    const fontSizeEditor = byId('fontSizeEditor');
    fontSizeEditor?.addEventListener('click', async (event) => {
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
      global.BjtuTypography?.apply?.(currentFontSizeSettings);
      await chrome.storage.local.set({ fontSizeSettings: currentFontSizeSettings });
      const label = item.querySelector(':scope > span')?.textContent?.trim() || '该项';
      setMsg(`已将${label}恢复为默认字号`);
    });
    fontSizeEditor?.addEventListener('change', async (event) => {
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

    const themeModeContainer = byId('themeMode');
    const systemMedia = global.matchMedia?.('(prefers-color-scheme: dark)');
    const onSystemThemeChange = () => {
      const activeBtn = themeModeContainer?.querySelector('.theme-mode-btn--active');
      if (activeBtn?.dataset.value === 'system') updateThemeModeUi('system');
    };
    if (typeof systemMedia?.addEventListener === 'function') systemMedia.addEventListener('change', onSystemThemeChange);
    const systemMotionMedia = global.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (typeof systemMotionMedia?.addEventListener === 'function') {
      systemMotionMedia.addEventListener('change', () => {
        updateAnimationUi(global.BjtuMotion?.getMode(), global.BjtuMotion?.getSpeed());
      });
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const booleanDefaults = {
        collapseHomeworkDetailsDownward: true,
        scrollExpandHomeworkLists: false,
        scrollCollapseHomeworkLists: true,
        courseHelperExpandedByDefault: DEFAULT_COURSE_HELPER_EXPANDED,
        courseHelperIndependentPlatformScroll: true,
        showCourseListDuringLayoutTransition: DEFAULT_SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION,
        fullscreenTopBarFullWidth: false,
        stickyCourseHeader: true,
        splashScreenEnabled: DEFAULT_SPLASH_SCREEN_ENABLED,
        swapPageColumns: false,
        limitExpandedHeight: true
      };
      for (const [id, fallback] of Object.entries(booleanDefaults)) {
        if (changes[id]) applyBooleanUi(id, changes[id].newValue, fallback);
      }
      if (changes.homeworkDetailCollapsedLines && homeworkDetailInput) {
        homeworkDetailInput.value = String(normalizeDetailCollapsedLines(
          changes.homeworkDetailCollapsedLines.newValue,
          DEFAULT_HOMEWORK_DETAIL_COLLAPSED_LINES,
          true
        ) ?? '');
      }
      if (changes.courseHelperCollapsedView) {
        const view = changes.courseHelperCollapsedView.newValue === 'timeline' ? 'timeline' : 'courses';
        document.querySelectorAll('input[name="courseHelperCollapsedView"]').forEach((input) => {
          input.checked = input.value === view;
        });
      }
      if (changes.appearanceSkin && skinSelect) skinSelect.value = changes.appearanceSkin.newValue || 'classic';
      if (changes.themeMode) updateThemeModeUi(changes.themeMode.newValue);
      if (changes.animationMode || changes.animationSpeed) void syncAnimationUiFromStorage();
      if (changes.fontSizeSettings) {
        currentFontSizeSettings = global.BjtuTypography?.normalizeSettings(changes.fontSizeSettings.newValue)
          || { ...DEFAULT_FONT_SIZE_SETTINGS };
        updateFontSizeUi();
      }
      if (changes.dateFormatSettings) updateDateUi();
      if (changes.optionsSectionOrder) {
        currentOptionsSectionOrder = normalizeOptionsSectionOrder(changes.optionsSectionOrder.newValue);
        renderUiOrderEditor();
      }
      if (changes.platformOrder) {
        currentPlatformOrder = normalizePlatformOrder(changes.platformOrder.newValue);
        renderUiOrderEditor();
      }
    });
  }

  global.BjtuAppearanceOptions = { init };
})(globalThis);
