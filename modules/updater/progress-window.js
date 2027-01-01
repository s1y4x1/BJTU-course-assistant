(function initBjtuUpdateProgressWindow(global) {
  'use strict';
  if (global.BjtuUpdateProgressWindow || !global.chrome?.runtime?.getURL || !global.chrome?.windows?.create) return;

  const KEY = 'updateTask.progressWindow';
  const PAGE = 'modules/updater/progress.html';
  const storage = chrome.storage.session || chrome.storage.local;
  // Widest measured single-line transfer summary, including card and window borders.
  const WIDTH = 573;
  const HEIGHT = 112;
  const MARGIN = 16;
  const WRITE_INTERVAL_MS = 100;
  const EXTRACT_END_DELAY_MS = 1400;
  const FAILED_END_DELAY_MS = 1000;
  const PENDING_NEXT_STAGE_TIMEOUT_MS = 10 * 60 * 1000;

  let state = null;
  let loading = null;
  let windowId = null;
  let opening = null;
  let writeTimer = null;
  let endTimer = null;
  let refocusTimer = null;
  let dismissed = false;
  let phaseStartedAt = 0;
  let writeQueue = Promise.resolve();
  let updateQueue = Promise.resolve();
  const closingWindowIds = new Set();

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
        if (closingWindowIds.has(tab.windowId)) continue;
        const win = await chrome.windows.get(tab.windowId).catch(() => null);
        if (!closingWindowIds.has(win?.id) && win?.type === 'popup' && Number.isInteger(win.id)) return win.id;
      }
    } catch {}
    return null;
  }

  function closeProgressWindow() {
    const id = windowId;
    windowId = null;
    clearTimeout(refocusTimer);
    refocusTimer = null;
    if (id == null) return Promise.resolve();
    closingWindowIds.add(id);
    const cleanupTimer = setTimeout(() => closingWindowIds.delete(id), 5000);
    return chrome.windows.remove(id).catch(() => {}).finally(() => {
      clearTimeout(cleanupTimer);
      closingWindowIds.delete(id);
    });
  }

  async function close() {
    dismissed = true;
    if (endTimer) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    if (refocusTimer) {
      clearTimeout(refocusTimer);
      refocusTimer = null;
    }
    await ensureState().catch(() => null);
    if (state) {
      state.active = false;
      state.stageEnded = true;
      state.stageToken = '';
      state.statusText = '';
    }
    if (opening) await opening.catch(() => {});
    flushState(true);
    await closeProgressWindow();
  }

  function focusProgressWindow(id) {
    if (id == null || !state?.active || dismissed) return;
    void chrome.windows.get(id).then((win) => {
      // Once the user minimizes the progress popup, keep it minimized instead
      // of restoring it when focus moves or another progress update arrives.
      if (!win || win.state === 'minimized' || !state?.active || dismissed) return;
      return chrome.windows.update(id, { focused: true, drawAttention: true }).catch(() => {});
    }).catch(() => {});
  }

  function ensureWindow({ focus = false } = {}) {
    if (dismissed || !state?.active) return Promise.resolve();
    if (opening) {
      if (focus) void opening.then(() => focusProgressWindow(windowId));
      return opening;
    }
    opening = (async () => {
      if (windowId != null) {
        const existing = await chrome.windows.get(windowId).catch(() => null);
        if (existing) {
          if (focus) focusProgressWindow(windowId);
          return;
        }
        windowId = null;
      }
      const existingId = await findExistingWindow();
      if (existingId != null) {
        windowId = existingId;
        if (focus) focusProgressWindow(windowId);
        return;
      }
      if (dismissed || !state?.active) return;
      const anchor = await getAnchorWindow();
      const options = {
        url: chrome.runtime.getURL(PAGE),
        type: 'popup',
        focused: true,
        width: WIDTH,
        height: HEIGHT
      };
      const position = getBottomRightPosition(anchor);
      const win = await chrome.windows.create({...options,...position}).catch(async error => {
        if (position.left != null) return chrome.windows.create(options);
        throw error;
      }).catch((error) => {
        console.warn('[bjtu] failed to open updater progress window:', error);
        return null;
      });
      if (win?.id == null) return;
      if (dismissed || !state?.active) {
        closingWindowIds.add(win.id);
        await chrome.windows.remove(win.id).catch(() => {});
        closingWindowIds.delete(win.id);
        return;
      }
      windowId = win.id;
      if (focus) focusProgressWindow(windowId);
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  async function startStage(payload) {
    if (!state) state = null;
    const now = Date.now();
    const phase = payload.phase === 'extracting' ? 'extracting' : 'downloading';
    const token = String(payload.token || '');
    const total = Math.max(0, Number(payload.total) || 0);
    if (state?.active && state.stageToken === token) {
      clearTimeout(endTimer);
      endTimer = null;
      state.total = total || state.total;
      state.stageEnded = false;
      return;
    }
    clearTimeout(endTimer);
    endTimer = null;
    const continuing = state?.active && (
      (!state.stageEnded && state.phase !== phase)
      || (state.stageEnded && state.phase === 'downloading' && phase === 'extracting')
    );
    const newTask = !state?.active || !continuing;
    if (newTask) {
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
    if (dismissed) return;
    await ensureWindow({ focus: newTask });
    if (phase !== 'extracting' || windowId == null) return;
    // windows.create resolves before progress.html and its scripts finish loading.
    const id = windowId;
    const deadline = Date.now() + 5000;
    while (windowId === id && Date.now() < deadline) {
      const [tab] = await chrome.tabs.query({windowId:id});
      if (tab?.url === chrome.runtime.getURL(PAGE) && tab.status === 'complete') break;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }

  function progressStage(payload) {
    const token = String(payload.token || '');
    const phase = payload.phase === 'extracting' ? 'extracting' : 'downloading';
    if (!state?.active || state.stageToken !== token) {
      return startStage(payload);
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
    void closeProgressWindow();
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
    clearTimeout(endTimer);
    endTimer = null;
    if (!success) {
      state.statusText = '更新任务已中断';
      state.updatedAt = now;
      flushState(true);
      endTimer = setTimeout(finalize, FAILED_END_DELAY_MS);
      return;
    }
    if (phase === 'downloading') {
      // Keep the same popup window alive through directory cleanup, archive
      // caching and module selection instead of closing and reopening later.
      state.statusText = '下载完成，正在准备解压…';
      state.updatedAt = now;
      flushState(true);
      endTimer = setTimeout(() => {
        if (state?.active && state.stageEnded && state.phase === 'downloading') finalize();
      }, PENDING_NEXT_STAGE_TIMEOUT_MS);
      return;
    }
    state.statusText = '解压完成';
    state.updatedAt = now;
    flushState(true);
    endTimer = setTimeout(finalize, EXTRACT_END_DELAY_MS);
  }

  async function handleUpdate(payload) {
    if (!payload || typeof payload !== 'object') return;
    await ensureState();
    if (payload.event === 'start') await startStage(payload);
    else if (payload.event === 'progress') await progressStage(payload);
    else if (payload.event === 'end') endStage(payload);
    else if (payload.event === 'finish') finalize();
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
    if (message?.type === 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE') {
      close().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    return false;
  });

  // Keep the popup above other Chrome windows while the update is running.
  // Focus changes to another app (WINDOW_ID_NONE) are left alone so the user
  // can still work outside the browser.
  chrome.windows.onFocusChanged?.addListener?.((focusedId) => {
    if (!state?.active || dismissed || windowId == null) return;
    if (focusedId === windowId || focusedId === chrome.windows.WINDOW_ID_NONE) return;
    clearTimeout(refocusTimer);
    refocusTimer = setTimeout(() => {
      refocusTimer = null;
      if (!state?.active || dismissed || windowId == null) return;
      void chrome.windows.get(windowId).then((win) => {
        if (win && win.state !== 'minimized' && state?.active && !dismissed) focusProgressWindow(windowId);
      }).catch(() => {
        windowId = null;
      });
    }, 60);
  });

  chrome.windows.onRemoved?.addListener?.((id) => {
    closingWindowIds.delete(id);
    if (id !== windowId) return;
    windowId = null;
    clearTimeout(refocusTimer);
    refocusTimer = null;
    if (!state?.active) return;
    dismissed = true;
    state.dismissed = true;
    flushState(true);
  });

  global.BjtuUpdateProgressWindow = Object.freeze({ update, getState, close });
})(globalThis);
