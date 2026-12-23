(function initBjtuUpdateProgressWindow(global) {
  'use strict';
  if (global.BjtuUpdateProgressWindow || !global.chrome?.runtime?.getURL || !global.chrome?.windows?.create) return;

  const KEY = 'updateTask.progressWindow';
  const PAGE = 'modules/updater/progress.html';
  const storage = chrome.storage.session || chrome.storage.local;
  const WIDTH = 360;
  const HEIGHT = 176;
  const MARGIN = 16;
  const WRITE_INTERVAL_MS = 100;
  const DOWNLOAD_END_DELAY_MS = 3000;
  const EXTRACT_END_DELAY_MS = 1400;
  const FAILED_END_DELAY_MS = 1000;

  let state = null;
  let loading = null;
  let windowId = null;
  let opening = null;
  let writeTimer = null;
  let endTimer = null;
  let dismissed = false;
  let phaseStartedAt = 0;
  let writeQueue = Promise.resolve();
  let updateQueue = Promise.resolve();

  const finiteNonNegative = (value) => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };

  function newTaskId() {
    try {
      return crypto.randomUUID();
    } catch {
      return `task-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  }

  function ensureState() {
    if (state) return Promise.resolve(state);
    if (!loading) {
      loading = storage.get(KEY).then((stored) => {
        state = stored?.[KEY] || null;
        return state;
      }).catch(() => null).finally(() => {
        loading = null;
      });
    }
    return loading;
  }

  function queueWrite(snapshot) {
    writeQueue = writeQueue.then(() => storage.set({ [KEY]: snapshot })).catch((error) => {
      console.warn('[bjtu] updater progress window state write failed:', error);
    });
    return writeQueue;
  }

  function flushState(immediate = false) {
    if (!state) return;
    state.updatedAt = Date.now();
    if (immediate) {
      if (writeTimer) {
        clearTimeout(writeTimer);
        writeTimer = null;
      }
      void queueWrite({ ...state });
      return;
    }
    if (writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = null;
      if (state) void queueWrite({ ...state });
    }, WRITE_INTERVAL_MS);
  }

  async function getAnchorWindow() {
    try {
      const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'], populate: false });
      if (focused) return focused;
    } catch {}
    try {
      return await chrome.windows.getLastFocused({ populate: false });
    } catch {
      return null;
    }
  }

  function getBottomRightPosition(anchor) {
    const values = [anchor?.left, anchor?.top, anchor?.width, anchor?.height].map(Number);
    if (!values.every(Number.isFinite)) return {};
    const [left, top, width, height] = values;
    const minLeft = Math.round(left);
    const minTop = Math.round(top);
    return {
      left: Math.max(minLeft, Math.round(left + width - WIDTH - MARGIN)),
      top: Math.max(minTop, Math.round(top + height - HEIGHT - MARGIN))
    };
  }

  async function findExistingWindow() {
    try {
      const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL(PAGE) });
      for (const tab of tabs || []) {
        const win = await chrome.windows.get(tab.windowId).catch(() => null);
        if (win?.type === 'popup' && Number.isInteger(win.id)) return win.id;
      }
    } catch {}
    return null;
  }

  function closeProgressWindow() {
    const id = windowId;
    windowId = null;
    if (id == null) return;
    void chrome.windows.remove(id).catch(() => {});
  }

  function ensureWindow() {
    if (dismissed || !state?.active) return Promise.resolve();
    if (opening) return opening;
    opening = (async () => {
      if (windowId != null) {
        const existing = await chrome.windows.get(windowId).catch(() => null);
        if (existing) return;
        windowId = null;
      }
      const existingId = await findExistingWindow();
      if (existingId != null) {
        windowId = existingId;
        return;
      }
      if (dismissed || !state?.active) return;
      const anchor = await getAnchorWindow();
      const win = await chrome.windows.create({
        url: chrome.runtime.getURL(PAGE),
        type: 'popup',
        focused: false,
        width: WIDTH,
        height: HEIGHT,
        ...getBottomRightPosition(anchor)
      }).catch((error) => {
        console.warn('[bjtu] failed to open updater progress window:', error);
        return null;
      });
      if (win?.id == null) return;
      if (dismissed || !state?.active) {
        void chrome.windows.remove(win.id).catch(() => {});
        return;
      }
      windowId = win.id;
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  function startStage(payload) {
    if (!state) state = null;
    const now = Date.now();
    const phase = payload.phase === 'extracting' ? 'extracting' : 'downloading';
    const token = String(payload.token || '');
    const total = Math.max(0, Number(payload.total) || 0);
    if (state?.active && state.stageToken === token) {
      state.total = total || state.total;
      state.stageEnded = false;
      clearTimeout(endTimer);
      endTimer = null;
      return;
    }
    const continuing = state?.active && (
      (!state.stageEnded && state.phase !== phase)
      || (state.stageEnded && state.phase === 'downloading' && phase === 'extracting')
    );
    if (!state?.active || !continuing) {
      state = {
        active: true,
        taskId: newTaskId(),
        phase,
        loaded: 0,
        total,
        completed: 0,
        totalFiles: 0,
        speed: 0,
        eta: null,
        percent: null,
        clearing: false,
        statusText: '',
        stageToken: token,
        stageEnded: false,
        startedAt: now,
        updatedAt: now
      };
      dismissed = false;
    } else {
      clearTimeout(endTimer);
      endTimer = null;
      state.phase = phase;
      state.loaded = 0;
      state.total = total;
      state.completed = 0;
      state.totalFiles = 0;
      state.speed = 0;
      state.eta = null;
      state.percent = null;
      state.clearing = false;
      state.statusText = '';
      state.stageToken = token;
      state.stageEnded = false;
      state.updatedAt = now;
    }
    phaseStartedAt = now;
    flushState(true);
    if (!dismissed) void ensureWindow();
  }

  function progressStage(payload) {
    const token = String(payload.token || '');
    const phase = payload.phase === 'extracting' ? 'extracting' : 'downloading';
    if (!state?.active || state.stageToken !== token) {
      startStage(payload);
      return;
    }
    if (state.stageEnded) return;
    const now = Date.now();
    const loaded = Math.max(0, Number(payload.loaded) || 0);
    const total = Math.max(0, Number(payload.total) || state.total || 0);
    const elapsed = Math.max(0.05, (now - phaseStartedAt) / 1000);
    const averageSpeed = loaded / elapsed;
    const estimated = finiteNonNegative(payload.speed);
    const instantSpeed = estimated !== null ? estimated : averageSpeed;
    const previousSpeed = Math.max(0, Number(state.speed) || 0);
    const speed = previousSpeed > 0 && instantSpeed > 0
      ? previousSpeed * 0.65 + instantSpeed * 0.35
      : instantSpeed;
    state.phase = phase;
    state.loaded = loaded;
    state.total = Math.max(state.total || 0, total);
    state.percent = state.total > 0 ? Math.min(100, loaded * 100 / state.total) : null;
    state.speed = speed;
    state.eta = state.total > loaded && speed > 0
      ? (state.total - loaded) / speed
      : (state.total > 0 ? 0 : null);
    state.clearing = payload.clearing === true;
    if (payload.label) state.label = String(payload.label);
    if (payload.completed != null) state.completed = Math.max(0, Number(payload.completed) || 0);
    if (payload.totalFiles != null) state.totalFiles = Math.max(0, Number(payload.totalFiles) || 0);
    state.statusText = '';
    flushState(false);
    if (!dismissed) void ensureWindow();
  }

  function finalize() {
    if (endTimer) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    if (!state?.active) return;
    state.active = false;
    state.stageEnded = true;
    state.stageToken = '';
    state.statusText = '';
    flushState(true);
    closeProgressWindow();
  }

  function endStage(payload) {
    const token = String(payload.token || '');
    if (!state?.active || (token && state.stageToken !== token) || state.stageEnded) return;
    const now = Date.now();
    const success = payload.success !== false;
    const phase = state.phase;
    state.stageEnded = true;
    if (success && state.total > 0) {
      state.loaded = state.total;
      state.percent = 100;
      state.eta = 0;
    }
    state.statusText = success
      ? (phase === 'downloading' ? '下载完成，正在准备解压…' : '解压完成')
      : '更新任务已中断';
    state.updatedAt = now;
    flushState(true);
    clearTimeout(endTimer);
    endTimer = setTimeout(finalize, success
      ? (phase === 'downloading' ? DOWNLOAD_END_DELAY_MS : EXTRACT_END_DELAY_MS)
      : FAILED_END_DELAY_MS);
  }

  async function handleUpdate(payload) {
    if (!payload || typeof payload !== 'object') return;
    await ensureState();
    if (payload.event === 'start') startStage(payload);
    else if (payload.event === 'progress') progressStage(payload);
    else if (payload.event === 'end') endStage(payload);
  }

  function update(payload) {
    updateQueue = updateQueue.then(() => handleUpdate(payload)).catch((error) => {
      console.warn('[bjtu] updater progress window update failed:', error);
    });
    return updateQueue;
  }

  async function getState() {
    await ensureState();
    return state ? { ...state } : null;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'BJTU_UPDATER_PROGRESS_WINDOW_GET') {
      getState().then((value) => sendResponse({ state: value }), () => sendResponse({ state: null }));
      return true;
    }
    if (message?.type === 'BJTU_UPDATER_PROGRESS_WINDOW_UPDATE') {
      update(message.payload).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });

  chrome.windows.onRemoved?.addListener?.((id) => {
    if (id !== windowId) return;
    windowId = null;
    if (!state?.active) return;
    dismissed = true;
    state.dismissed = true;
    flushState(true);
  });

  global.BjtuUpdateProgressWindow = Object.freeze({ update, getState });
})(globalThis);
