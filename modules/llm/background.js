/* AI 助手后台：存储设置、查询状态、执行操作、转发聊天。 */
(function initBjtuLlmBackground(global) {
  'use strict';
  if (!global.BJTUCA || !global.BjtuApiSettings) return;

  const SETTINGS_KEYS = ['llmEnabled', 'llmProvider', 'llmFabColorMode', 'qwenModelId', 'llmThinkingEnabled', 'llmMaxIterations', 'llmAlwaysAllow', 'llmApprovalNotificationMode', 'llmCompletionNotificationMode', 'llmApiBaseUrl', 'llmApiKey', 'llmApiModel', 'llmApiPreset', 'llmApiTemperature', 'llmApiTopP', 'llmApiTopK', 'llmApiMaxTokens', 'llmApiThinkingProtocol'];
  const normalizeProvider = value => ['local','openai'].includes(value) ? value : 'qwen';
  SETTINGS_KEYS.push('llmProactiveIncludeInContext');
  SETTINGS_KEYS.push('llmOperationResultLimitCodeUnits');
  const providerHistoryKey = value => ({local:'llmLocalLastChatId',openai:'llmApiLastChatId',qwen:'qwenCloudLastChatId'})[normalizeProvider(value)];
  const providerForChat = id => String(id).startsWith('local-') ? 'local' : String(id).startsWith('compatible-') ? 'openai' : 'qwen';
  const clientForChat = id => providerForChat(id) === 'local' ? global.BjtuLlmLocalClient.create() : providerForChat(id) === 'openai' ? global.BjtuLlmCompatibleClient.create() : global.BjtuQwenClient;
  const LOGIN_TAB_ID_KEY = 'qwenLoginTabId';
  const LOGIN_ORIGIN_KEY = 'qwenLoginOrigin';
  const WAF_NOTIFICATION_ID = 'bjtu-qwen-waf-verification';
  const WAF_FLOW_STATE_KEY = 'qwenWafFlowState';
  const CHAT_PERMISSION_SESSIONS_KEY = 'llmChatPermissionSessions';
  const ASK_NOTIFICATION_PREFIX = 'bjtu-llm-ask-limit:';
  const COMPLETION_NOTIFICATION_PREFIX = 'bjtu-llm-complete:';
  const pendingAskNotifications = new Map();
  const chatPermissionSessions = new Map();
  let qwenLoginCompletionPromise = null;
  let qwenLoginPendingToken = '';
  let wafPopupOpenPromise = null;

  async function loadChatPermissionSession(chatId) {
    const id = String(chatId || '');
    if (!id) return {};
    if (chatPermissionSessions.has(id)) return chatPermissionSessions.get(id);
    const stored = await chrome.storage.session.get(CHAT_PERMISSION_SESSIONS_KEY).catch(() => ({}));
    const session = stored?.[CHAT_PERMISSION_SESSIONS_KEY]?.[id];
    const value = session && typeof session === 'object' ? session : {};
    chatPermissionSessions.set(id, value);
    return value;
  }

  async function saveChatPermissionSession(chatId, session) {
    const id = String(chatId || '');
    if (!id) return;
    chatPermissionSessions.set(id, session || {});
    const stored = await chrome.storage.session.get(CHAT_PERMISSION_SESSIONS_KEY).catch(() => ({}));
    const sessions = stored?.[CHAT_PERMISSION_SESSIONS_KEY] && typeof stored[CHAT_PERMISSION_SESSIONS_KEY] === 'object'
      ? { ...stored[CHAT_PERMISSION_SESSIONS_KEY] }
      : {};
    sessions[id] = session || {};
    await chrome.storage.session.set({ [CHAT_PERMISSION_SESSIONS_KEY]: sessions }).catch(() => {});
  }

  async function removeChatPermissionSession(chatId) {
    const id = String(chatId || '');
    if (!id) return;
    chatPermissionSessions.delete(id);
    const stored = await chrome.storage.session.get(CHAT_PERMISSION_SESSIONS_KEY).catch(() => ({}));
    const sessions = stored?.[CHAT_PERMISSION_SESSIONS_KEY] && typeof stored[CHAT_PERMISSION_SESSIONS_KEY] === 'object'
      ? { ...stored[CHAT_PERMISSION_SESSIONS_KEY] }
      : {};
    delete sessions[id];
    await chrome.storage.session.set({ [CHAT_PERMISSION_SESSIONS_KEY]: sessions }).catch(() => {});
  }

  async function findOpenLlmAppTab(excludeTabId = null) {
    const appUrl = chrome.runtime.getURL('app/app.html');
    const tabs = await chrome.tabs.query({}).catch(() => []);
    return tabs
      .filter((tab) => {
        const url = String(tab?.url || tab?.pendingUrl || '');
        return Number(tab?.id) !== Number(excludeTabId)
          && url.startsWith(appUrl)
          && !/[?&]popup=1(?:&|$)/.test(url);
      })
      .sort((left, right) => Number(right?.active === true) - Number(left?.active === true)
        || Number(right?.lastAccessed || 0) - Number(left?.lastAccessed || 0))[0] || null;
  }

  async function readWafFlowState() {
    const stored = await chrome.storage.session.get(WAF_FLOW_STATE_KEY).catch(() => ({}));
    const state = stored?.[WAF_FLOW_STATE_KEY];
    return state && typeof state === 'object' ? state : null;
  }

  async function writeWafFlowState(state) {
    await chrome.storage.session.set({ [WAF_FLOW_STATE_KEY]: state }).catch(() => {});
  }

  async function broadcastWafRetry(state) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'QWEN_WAF_VERIFIED_BROADCAST',
          flowId: String(state?.flowId || '')
        });
        if (response?.ok === true && response?.retryStarted === true) return true;
      } catch {
        // 原扩展页面可能仍在恢复前台，稍后重试。
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  }

  function normalizeWafValidationUrl(value) {
    try {
      const url = new URL(String(value || ''));
      if (url.protocol !== 'https:' || url.hostname !== 'chat.qwen.ai') return '';
      return url.href;
    } catch {
      return '';
    }
  }

  async function doBeginWafPopupFlow(validationUrl) {
    const url = normalizeWafValidationUrl(validationUrl);
    if (!url) throw new Error('风控响应未提供有效的验证地址');
    const existingState = await readWafFlowState();
    if (existingState?.phase === 'waiting-validation') {
      const existingWindow = await chrome.windows.get(Number(existingState.validationWindowId)).catch(() => null);
      if (existingWindow) {
        await chrome.windows.update(existingWindow.id, { focused: true }).catch(() => null);
        return existingState;
      }
    }

    const currentWindow = await chrome.windows.getLastFocused().catch(() => null);
    const width = 480;
    const height = 640;
    const left = Number.isFinite(currentWindow?.left) && Number.isFinite(currentWindow?.width)
      ? Math.round(currentWindow.left + Math.max(0, (currentWindow.width - width) / 2))
      : undefined;
    const top = Number.isFinite(currentWindow?.top) && Number.isFinite(currentWindow?.height)
      ? Math.round(currentWindow.top + Math.max(0, (currentWindow.height - height) / 2))
      : undefined;
    const validationWindow = await chrome.windows.create({
      url,
      type: 'popup',
      focused: true,
      width,
      height,
      ...(left === undefined ? {} : { left }),
      ...(top === undefined ? {} : { top })
    });
    const validationTabId = Number(validationWindow?.tabs?.[0]?.id);
    if (!Number.isInteger(validationTabId)) {
      if (Number.isInteger(validationWindow?.id)) await chrome.windows.remove(validationWindow.id).catch(() => {});
      throw new Error('无法打开通义千问风控校验窗口');
    }
    const state = {
      flowId: globalThis.crypto?.randomUUID?.() || `waf-${Date.now()}`,
      validationUrl: url,
      validationTabId,
      validationWindowId: Number(validationWindow.id),
      validationPageLoaded: false,
      validationPageUrl: String(validationWindow?.tabs?.[0]?.url || validationWindow?.tabs?.[0]?.pendingUrl || url),
      phase: 'waiting-validation',
      startedAt: Date.now()
    };
    await writeWafFlowState(state);
    const currentValidationTab = await chrome.tabs.get(validationTabId).catch(() => null);
    if (String(currentValidationTab?.status || '') === 'complete') {
      state.validationPageLoaded = true;
      state.validationPageUrl = String(currentValidationTab?.url || currentValidationTab?.pendingUrl || state.validationPageUrl);
      await writeWafFlowState(state);
    }
    if (typeof global.BjtuSystemNotifications?.create === 'function') {
      await global.BjtuSystemNotifications.create(WAF_NOTIFICATION_ID, {
        type: 'basic',
        iconUrl: 'icons/128.png',
        title: '通义千问触发风控校验',
        message: '请在弹出的小窗口中完成验证。验证成功后窗口会自动关闭并重试；直接关闭窗口不会重试。看不到验证？请刷新小窗口。',
        priority: 2,
        requireInteraction: true
      }, 'qwen-waf-verification', true).catch(() => {});
    }
    return state;
  }

  function beginWafPopupFlow(validationUrl) {
    if (!wafPopupOpenPromise) {
      wafPopupOpenPromise = doBeginWafPopupFlow(validationUrl)
        .finally(() => { wafPopupOpenPromise = null; });
    }
    return wafPopupOpenPromise;
  }

  async function finishWafPopupValidation(tabId, nextUrl) {
    const state = await readWafFlowState();
    if (!state || state.phase !== 'waiting-validation' || Number(state.validationTabId) !== Number(tabId)) return;
    const url = String(nextUrl || '');
    if (!url || url === String(state.validationPageUrl || '')) return;
    const retryingState = { ...state, phase: 'retrying', verifiedAt: Date.now() };
    await writeWafFlowState(retryingState);
    await chrome.windows.remove(Number(state.validationWindowId)).catch(() => {});
    await chrome.notifications.clear(WAF_NOTIFICATION_ID).catch(() => false);
    const retryStarted = await broadcastWafRetry(retryingState);
    if (!retryStarted) {
      await chrome.storage.session.remove(WAF_FLOW_STATE_KEY).catch(() => {});
      await chrome.notifications.clear(WAF_NOTIFICATION_ID).catch(() => false);
    }
  }

  async function handleWafPopupTabUpdated(tabId, changeInfo, tab) {
    const state = await readWafFlowState();
    if (!state || state.phase !== 'waiting-validation' || Number(state.validationTabId) !== Number(tabId)) return;
    const observedUrl = String(changeInfo?.url || tab?.url || tab?.pendingUrl || state.validationPageUrl || '');
    if (state.validationPageLoaded !== true) {
      const loaded = changeInfo?.status === 'complete' || String(tab?.status || '') === 'complete';
      await writeWafFlowState({
        ...state,
        validationPageLoaded: loaded,
        validationPageUrl: observedUrl
      });
      return;
    }
    if (changeInfo?.url && observedUrl !== String(state.validationPageUrl || '')) {
      await finishWafPopupValidation(tabId, observedUrl);
    }
  }

  async function cancelWafPopupValidation(tabId) {
    const state = await readWafFlowState();
    if (!state || state.phase !== 'waiting-validation' || Number(state.validationTabId) !== Number(tabId)) return;
    await chrome.storage.session.remove(WAF_FLOW_STATE_KEY).catch(() => {});
    await chrome.notifications.clear(WAF_NOTIFICATION_ID).catch(() => false);
    await chrome.runtime.sendMessage({
      type: 'QWEN_WAF_CANCELLED_BROADCAST',
      flowId: String(state.flowId || '')
    }).catch(() => {});
  }

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo?.url || changeInfo?.status === 'complete') {
      void handleWafPopupTabUpdated(tabId, changeInfo, tab);
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void cancelWafPopupValidation(tabId);
  });

  async function handleWafRetryResult(payload) {
    const state = await readWafFlowState();
    const flowId = String(payload?.flowId || '');
    if (!state || !flowId || String(state.flowId || '') !== flowId) return { ok: false, stale: true };
    if (state.validationWindowId != null) {
      await chrome.storage.session.remove(WAF_FLOW_STATE_KEY).catch(() => {});
      await chrome.notifications.clear(WAF_NOTIFICATION_ID).catch(() => false);
      return { ok: true, completed: true };
    }
    await chrome.storage.session.remove(WAF_FLOW_STATE_KEY).catch(() => {});
    await chrome.notifications.clear(WAF_NOTIFICATION_ID).catch(() => false);
    return { ok: true, completed: payload?.success === true };
  }

  if (typeof chrome === 'object' && chrome?.notifications?.onButtonClicked) {
    chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
      const id = String(notificationId || '');
      if (!id.startsWith(ASK_NOTIFICATION_PREFIX)) return;
      const handler = pendingAskNotifications.get(id);
      if (!handler) return;
      handler(buttonIndex === 0 ? 'continue' : 'stop');
    });
  }

  async function broadcastTokenCaptured(reason = 'login') {
    try {
      await chrome.runtime.sendMessage({ type: 'QWEN_TOKEN_CAPTURED_BROADCAST', reason: String(reason || 'login') });
    } catch {
      // app 页面可能尚未打开
    }
  }

  async function focusLlmAppPage() {
    const appUrl = chrome.runtime.getURL('app/app.html');
    const appTab = await findOpenLlmAppTab();
    const tab = appTab
      ? await chrome.tabs.update(appTab.id, { active: true }).catch(() => appTab)
      : await global.BjtuTabs.create({ url: appUrl, active: true }).catch(() => null);
    if (Number.isInteger(tab?.windowId)) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => null);
  }

  function qwenLoginOpenedFromSidePanel(sender) {
    try {
      const senderUrl = new URL(String(sender?.url || ''));
      return senderUrl.protocol === 'chrome-extension:'
        && senderUrl.host === chrome.runtime.id
        && senderUrl.searchParams.get('view') === 'sidepanel';
    } catch {
      return false;
    }
  }

  async function rememberQwenLoginOrigin(sender) {
    await chrome.storage.session.set({
      [LOGIN_ORIGIN_KEY]: {
        sidePanel: qwenLoginOpenedFromSidePanel(sender),
        openedAt: Date.now()
      }
    }).catch(() => {});
  }

  async function completeQwenLogin(token) {
    const value = String(token || '').trim();
    if (!value) return;
    qwenLoginPendingToken = value;
    if (qwenLoginCompletionPromise) return qwenLoginCompletionPromise;
    qwenLoginCompletionPromise = (async () => {
      const tokenState = await chrome.storage.session.get('qwenToken').catch(() => ({}));
      const authenticated = await global.BjtuQwenClient.tryRefreshLogin({ token: value }).catch(() => false);
      if (!authenticated || qwenLoginPendingToken !== value) return;
      const verifiedState = await chrome.storage.session.get('qwenToken');
      const tokenChanged = String(tokenState?.qwenToken || '') !== String(verifiedState?.qwenToken || '');
      const stored = await chrome.storage.session.get([LOGIN_TAB_ID_KEY, LOGIN_ORIGIN_KEY]).catch(() => ({}));
      const loginTabId = Number(stored?.[LOGIN_TAB_ID_KEY]);
      if (tokenChanged || Number.isInteger(loginTabId)) await broadcastTokenCaptured('login');
      if (!Number.isInteger(loginTabId)) return;
      const loginTab = await chrome.tabs.get(loginTabId).catch(() => null);
      const openedFromSidePanel = stored?.[LOGIN_ORIGIN_KEY]?.sidePanel === true;
      await chrome.storage.session.remove([LOGIN_TAB_ID_KEY, LOGIN_ORIGIN_KEY]).catch(() => {});
      if (loginTab && String(loginTab.url || loginTab.pendingUrl || '').startsWith('https://chat.qwen.ai/')) {
        await chrome.tabs.remove(loginTabId).catch(() => {});
      }
      if (openedFromSidePanel) return;
      await focusLlmAppPage();
    })().finally(() => {
      qwenLoginCompletionPromise = null;
      const nextToken = qwenLoginPendingToken;
      qwenLoginPendingToken = '';
      if (nextToken && nextToken !== value) void completeQwenLogin(nextToken);
    });
    return qwenLoginCompletionPromise;
  }

  function apiPresetForSettings(stored) {
    return stored.llmApiPreset || (/agnes-ai\.(com|cn)/.test(stored.llmApiBaseUrl || '')?'agnes':/api\.deepseek\.com/.test(stored.llmApiBaseUrl || '')?'deepseek':/:11434/.test(stored.llmApiBaseUrl || 'http://127.0.0.1:11434')?'ollama':'custom');
  }

  const MODEL_CACHE_KEY = 'llmModelCache';
  function modelCacheScope(settings) {
    if (settings.provider === 'openai') {
      return `openai:${String(settings.apiBaseUrl || '').trim().replace(/\/+$/, '')}`;
    }
    return settings.provider === 'local' ? 'local' : 'qwen';
  }
  function normalizeCachedModels(models) {
    if (!Array.isArray(models)) return [];
    return models.map((model) => ({
      id: String(model?.id || ''),
      name: String(model?.name || model?.id || '')
    })).filter((model) => model.id).slice(0, 500);
  }
  async function readCachedModels(settings) {
    const stored = await chrome.storage.local.get(MODEL_CACHE_KEY).catch(() => ({}));
    const cache = stored?.[MODEL_CACHE_KEY];
    const entry = cache && typeof cache === 'object' ? cache[modelCacheScope(settings)] : null;
    return normalizeCachedModels(entry?.models);
  }
  async function writeCachedModels(settings, models) {
    const normalized = normalizeCachedModels(models);
    if (!normalized.length) return;
    const stored = await chrome.storage.local.get(MODEL_CACHE_KEY).catch(() => ({}));
    const cache = stored?.[MODEL_CACHE_KEY] && typeof stored[MODEL_CACHE_KEY] === 'object'
      ? stored[MODEL_CACHE_KEY]
      : {};
    const scope = modelCacheScope(settings);
    const next = { ...cache, [scope]: { models: normalized, updatedAt: Date.now() } };
    const keys = Object.keys(next);
    if (keys.length > 12) {
      keys.sort((left, right) => Number(next[right]?.updatedAt || 0) - Number(next[left]?.updatedAt || 0));
      for (const key of keys.slice(12)) delete next[key];
    }
    await chrome.storage.local.set({ [MODEL_CACHE_KEY]: next }).catch(() => {});
  }

  async function getSettings() {
    await global.BjtuLlmDefaults?.ensure();
    const stored = await chrome.storage.local.get(SETTINGS_KEYS).catch(() => ({}));
    const operationSettings = await global.BjtuApiSettings.get();
    const modules=await global.BjtuModuleRegistry?.ready;
    const chatroomAvailable = modules?.chatroom === true;
    const entry = stored.llmEnabled === 'hidden' ? 'hidden'
      : stored.llmEnabled === false ? (chatroomAvailable ? 'chatroom' : 'hidden') : 'standalone';
    return {
      chatroomAvailable,
      entry,
      proactiveIncludeInContext: stored.llmProactiveIncludeInContext === true,
      enabled: entry === 'standalone',
      provider: normalizeProvider(stored.llmProvider),
      apiBaseUrl: String(stored.llmApiBaseUrl || 'http://127.0.0.1:11434/v1'),
      apiKey: String(stored.llmApiKey?.[apiPresetForSettings(stored)] ?? global.BjtuLlmDefaults.values.llmApiKey[apiPresetForSettings(stored)] ?? ''),
      apiModel: String(stored.llmApiModel || ''),
      apiPreset: apiPresetForSettings(stored),
      apiTemperature: stored.llmApiTemperature ?? '',
      apiTopP: stored.llmApiTopP ?? '',
      apiTopK: stored.llmApiTopK ?? '',
      apiMaxTokens: stored.llmApiMaxTokens ?? '',
      apiThinkingProtocol: stored.llmApiThinkingProtocol || 'auto',
      fabColorMode: ['dark', 'light', 'system', 'extension'].includes(stored.llmFabColorMode)
        ? stored.llmFabColorMode
        : 'extension',
      modelId: String(stored.qwenModelId || ''),
      ...operationSettings,
      thinkingEnabled: stored.llmThinkingEnabled === true,
      maxIterations: stored.llmMaxIterations === null || stored.llmMaxIterations === '' ? null : Number(stored.llmMaxIterations) > 0 ? Number(stored.llmMaxIterations) : 6,
      operationResultLimitCodeUnits: validOperationResultLimit(stored.llmOperationResultLimitCodeUnits) ? stored.llmOperationResultLimitCodeUnits : 4096,
      alwaysAllow: stored.llmAlwaysAllow === true,
      approvalNotificationMode: ['always', 'background', 'never'].includes(stored.llmApprovalNotificationMode)
        ? stored.llmApprovalNotificationMode
        : 'background',
      completionNotificationMode: ['always', 'background', 'never'].includes(stored.llmCompletionNotificationMode)
        ? stored.llmCompletionNotificationMode
        : 'background'
    };
  }

  function validOperationResultLimit(value) {
    return Number.isInteger(value) && value >= 2 && value <= 1048576;
  }

  let settingsWriteTail = Promise.resolve();
  function saveSettings(patch) {
    const pending = settingsWriteTail.catch(() => {}).then(() => saveSettingsNow(patch));
    settingsWriteTail = pending;
    return pending;
  }

  async function saveSettingsNow(patch) {
    const next = {};
    let apiBaseChanged = false;
    if(typeof patch?.proactiveIncludeInContext==='boolean')next.llmProactiveIncludeInContext=patch.proactiveIncludeInContext;
    if(patch?.apiPreset!==undefined){
      if(!['ollama','agnes','deepseek','custom'].includes(patch.apiPreset))throw new Error('服务预设无效');
      next.llmApiPreset=patch.apiPreset;
    }
    if(patch?.apiThinkingProtocol!==undefined){
      if(!['auto','none','thinking','template','reasoning_effort'].includes(patch.apiThinkingProtocol))throw new Error('思考参数格式无效');
      next.llmApiThinkingProtocol=patch.apiThinkingProtocol;
    }
    for(const [field,key,min,max,integer]of [
      ['apiTemperature','llmApiTemperature',0,2,false],['apiTopP','llmApiTopP',Number.MIN_VALUE,1,false],
      ['apiTopK','llmApiTopK',1,Number.MAX_SAFE_INTEGER,true],['apiMaxTokens','llmApiMaxTokens',1,Number.MAX_SAFE_INTEGER,true]
    ]){
      if(patch?.[field]===undefined)continue;
      if(patch[field]==='' || patch[field]===null){next[key]=null;continue;}
      const n=Number(patch[field]);
      if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isSafeInteger(n)))throw new Error(`${field} 数值无效`);
      next[key]=n;
    }
    if (patch?.provider !== undefined) {
      const stored = await chrome.storage.local.get(['llmProvider','llmLastChatId','llmLocalLastChatId','qwenCloudLastChatId','llmApiLastChatId']);
      const oldProvider = normalizeProvider(stored.llmProvider);
      next.llmProvider = normalizeProvider(patch.provider);
      if (oldProvider !== next.llmProvider) {
        next[providerHistoryKey(oldProvider)] = String(stored.llmLastChatId || '');
        next.llmLastChatId = String(stored[providerHistoryKey(next.llmProvider)] || '');
        next.llmOpeningPendingChatId = '';
      }
    }
    for (const [field,key] of Object.entries({apiBaseUrl:'llmApiBaseUrl',apiModel:'llmApiModel'})) {
      if(patch?.[field]!==undefined)next[key]=String(patch[field] || '').trim();
    }
    if(patch?.apiBaseUrl!==undefined){
      const url=new URL(next.llmApiBaseUrl);
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('请输入有效的 HTTP(S) API 基础地址');
      const previous=await chrome.storage.local.get(['llmApiBaseUrl','llmProvider']);
      if(previous.llmApiBaseUrl!==next.llmApiBaseUrl){
        apiBaseChanged = true;
        next.llmApiLastChatId='';if((next.llmProvider || previous.llmProvider)==='openai'){next.llmLastChatId='';next.llmOpeningPendingChatId='';}
      }
    }
    if (patch?.apiKey !== undefined || (apiBaseChanged && patch.apiPreset === undefined)) {
      await global.BjtuLlmDefaults?.ensure();
      const stored = await chrome.storage.local.get(['llmApiPreset','llmApiBaseUrl','llmApiKey']);
      const preset = next.llmApiPreset || apiPresetForSettings(stored);
      next.llmApiKey = { ...stored.llmApiKey, [preset]: String(patch.apiKey || '').trim() };
    }
    if (typeof patch?.enabled === 'boolean') {
      next.llmEnabled = patch.enabled;
      next.llmChatroomAssistantRemoved = false;
    }
    if (patch?.entry !== undefined) {
      if (!['standalone', 'chatroom', 'hidden'].includes(patch.entry)) throw new Error('无效的 AI 助手显示方式');
      if (patch.entry === 'chatroom' && !(await global.BjtuModuleRegistry?.ready)?.chatroom) throw new Error('聊天室模块未安装');
      next.llmEnabled = patch.entry === 'hidden' ? 'hidden' : patch.entry === 'standalone';
      next.llmChatroomAssistantRemoved = false;
    }
    if (patch?.fabColorMode !== undefined) {
      next.llmFabColorMode = ['dark', 'light', 'system', 'extension'].includes(patch.fabColorMode)
        ? patch.fabColorMode
        : 'extension';
    }
    if (patch?.modelId !== undefined) {
      if((await getSettings()).provider==='openai')next.llmApiModel=String(patch.modelId || '');
      else next.qwenModelId = String(patch.modelId || '');
    }
    if (patch?.enabledOperations !== undefined || patch?.alwaysAllowedOperations !== undefined) {
      await global.BjtuApiSettings.save(patch);
    }
    if (typeof patch?.thinkingEnabled === 'boolean') next.llmThinkingEnabled = patch.thinkingEnabled;
    if (patch?.maxIterations !== undefined) {
      const value=patch.maxIterations;
      if(value===null || value==='')next.llmMaxIterations=null;
      else {
        if(!Number.isSafeInteger(Number(value)) || Number(value)<1)throw new Error('操作循环上限应为正整数，或留空表示不设限制');
        next.llmMaxIterations=Number(value);
        next.llmAlwaysAllow=false;
      }
    }
    if (typeof patch?.alwaysAllow === 'boolean') next.llmAlwaysAllow = patch.alwaysAllow;
    if (patch?.operationResultLimitCodeUnits !== undefined) {
      const value = Number(patch.operationResultLimitCodeUnits);
      if (!validOperationResultLimit(value)) throw new Error('请输入 2 至 1048576 之间的整数（单位：UTF-16 码元）');
      next.llmOperationResultLimitCodeUnits = value;
    }
    if (patch?.approvalNotificationMode !== undefined) {
      next.llmApprovalNotificationMode = ['always', 'background', 'never'].includes(patch.approvalNotificationMode)
        ? patch.approvalNotificationMode
        : 'background';
    }
    if (typeof patch?.muted === 'boolean' || patch?.completionNotificationMode !== undefined) {
      const {llmCompletionNotificationMode: current = 'background', llmPreviousNotificationMode: previous} =
        await chrome.storage.local.get(['llmCompletionNotificationMode','llmPreviousNotificationMode']);
      const mode = typeof patch.muted !== 'boolean' ? patch.completionNotificationMode
        : patch.muted ? 'never' : current === 'never' ? previous : current;
      if (mode === 'never' && current !== 'never') next.llmPreviousNotificationMode = current;
      next.llmCompletionNotificationMode = ['always', 'background', 'never'].includes(mode)
        ? mode
        : 'background';
    }
    if (next.llmAlwaysAllow === false) {
      const stored=await chrome.storage.session.get(CHAT_PERMISSION_SESSIONS_KEY);
      const sessions=stored[CHAT_PERMISSION_SESSIONS_KEY] || {};
      for(const session of Object.values(sessions))delete session.alwaysAllow;
      for(const session of chatPermissionSessions.values())delete session.alwaysAllow;
      await chrome.storage.session.set({[CHAT_PERMISSION_SESSIONS_KEY]:sessions});
    }
    if (Object.keys(next).length) await chrome.storage.local.set(next);
    return getSettings();
  }

  const activeChatPorts = new Set();
  const chatViews = new Map();
  let activityQueue=Promise.resolve();
  function updateAssistantActivity(operation, {restoreHidden=false}={}) {
    const task=activityQueue.then(async()=>{
      const stored=await chrome.storage.local.get(['llmChatroomActivity','llmEnabled']);
      const previous=stored.llmChatroomActivity || {};
      const restoring=restoreHidden&&stored.llmEnabled==='hidden';
      const next=await operation(previous,restoring?false:stored.llmEnabled,restoring);
      if(next)await chrome.storage.local.set({llmChatroomActivity:next,...(restoring?{llmEnabled:false}:{})});
    });
    activityQueue=task.catch(error=>console.warn('[llm] 无法更新会话提醒',error));return task;
  }
  const markAssistantRead=()=>updateAssistantActivity(previous=>previous.unread?{...previous,unread:0}:null);
  async function recordAssistantReply(result, options) {
    const text=String(result?.final || result?.text || '').trim();
    if(!text || result?.stoppedByLimit)return;
    await updateAssistantActivity(async(previous,enabled,restoring)=>{
      if(enabled==='hidden')return null;
      if(previous.responseId && previous.responseId===result.responseId)return null;
      let read=false;
      if(!restoring)for(const [port,state]of chatViews)if(!await llmViewIsInBackground(port,state())){read=true;break;}
      return {unread:read?0:Math.max(0,Number(previous.unread)||0)+1,lastAt:Date.now(),lastText:text.slice(0,160),responseId:result.responseId || ''};
    },options);
  }
  const sharedChatCreationPromises = new Map();
  async function buildAssistantSystemPrompt() {
    const agent = global.BjtuLlmAgent;
    if (!agent?.buildSystemPrompt) throw new Error('AI 助手代理未就绪');
    const llmDocs = ['api.operationList', 'api.getDocs']
      .map(name => global.BJTUCA?.getDocs?.(name)?.doc).filter(Boolean).join('\n\n');
    return agent.buildSystemPrompt({llmDocs});
  }
  const proactive=global.BjtuLlmProactive.create({getSettings,resolveSharedChatId,recordAssistantReply,buildSystemPrompt:buildAssistantSystemPrompt,isConversationBusy:()=>activeChatPorts.size>0,
    notifyReply:result=>notifyLlmBackgroundCompletion(null,null,result)});
  let sharedOpeningInFlight = null;

  async function resolveSharedChatId(client, modelId) {
    const provider = (await getSettings()).provider;
    const stored = await chrome.storage.local.get('llmLastChatId').catch(() => ({}));
    const existing = String(stored?.llmLastChatId || '');
    if (existing && providerForChat(existing) === provider) return existing;
    if (!sharedChatCreationPromises.has(provider)) {
      const promise = client.newChat(modelId).then(async (chatId) => {
        const id = String(chatId || '');
        if (!id) throw new Error('新建共享会话失败：未返回会话 ID');
        if ((await getSettings()).provider !== provider) throw new DOMException('模型来源已切换','AbortError');
        await chrome.storage.local.set({ llmLastChatId: id });
        return id;
      }).finally(() => {
        sharedChatCreationPromises.delete(provider);
      });
      sharedChatCreationPromises.set(provider,promise);
    }
    return sharedChatCreationPromises.get(provider);
  }

  function broadcastSharedChatUpdated(chatId, sourceViewId) {
    const id = String(chatId || '');
    if (!id) return;
    void chrome.runtime.sendMessage({ type: 'LLM_SHARED_CHAT_UPDATED', chatId: id, sourceViewId }).catch(() => {});
  }

  function postCompletionStreamEvent(port, event) {
    if (event?.streamRestart) port.postMessage({ type: 'streamRestart' });
    if (event?.text) port.postMessage({ type: 'delta', text: event.text });
    if (event?.thinking) port.postMessage({ type: 'thinking', text: event.thinking });
    if (event?.functionCall) port.postMessage({ type: 'functionCall', functionCall: event.functionCall });
    if (event?.functionResult) port.postMessage({ type: 'functionResult', functionResult: event.functionResult });
  }

  async function llmViewIsInBackground(port, uiState) {
    if (uiState?.visible !== true) return true;
    const senderTab = port?.sender?.tab;
    const windowId = Number(senderTab?.windowId);
    if (Number.isInteger(windowId)) {
      const browserWindow = await chrome.windows.get(windowId).catch(() => null);
      if (browserWindow?.state === 'minimized' || browserWindow?.focused===false) return true;
    } else {
      const browserWindow = await chrome.windows.getLastFocused().catch(() => null);
      if (browserWindow?.state === 'minimized' || browserWindow?.focused===false) return true;
    }
    if (String(uiState?.context || '') === 'sidepanel') return false;
    const tabId = Number(senderTab?.id);
    if (!Number.isInteger(tabId)) return false;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    return tab?.active !== true;
  }

  async function notifyLlmBackgroundCompletion(port, uiState, result) {
    const settings = await getSettings();
    if (settings.entry === 'hidden' || settings.completionNotificationMode === 'never') return;
    if (settings.completionNotificationMode === 'background') {
      if (port && !await llmViewIsInBackground(port, uiState)) return;
      for (const [view, state] of chatViews) {
        if (view !== port && !await llmViewIsInBackground(view, state())) return;
      }
    }
    const responseId = String(result?.responseId || Date.now());
    const tabId = Number(port?.sender?.tab?.id);
    const windowId = Number(port?.sender?.tab?.windowId);
    const integrated=settings.entry==='chatroom';
    const context = integrated?'chatroom':['app', 'standalone', 'sidepanel', 'chatroom'].includes(String(uiState?.context || ''))
      ? String(uiState.context)
      : 'standalone';
    const notificationId = [
      COMPLETION_NOTIFICATION_PREFIX.slice(0, -1),
      context,
      Number.isInteger(tabId) ? tabId : 0,
      Number.isInteger(windowId) ? windowId : 0,
      encodeURIComponent(String(uiState?.viewId || '')),
      encodeURIComponent(responseId)
    ].join(':');
    const summary = String(result?.final || result?.text || '')
      .replace(/```[\s\S]*?```/g, ' [代码] ')
      .replace(/\s+/g, ' ')
      .trim();
    const stored=await chrome.storage.local.get('chatroomState');
    const assistantName=String(stored.chatroomState?.conversations?.llm?.remark || '').trim() || 'AI 助手';
    await new Promise((resolve) => {
      chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/128.png'),
        title: assistantName,
        message: summary ? summary.slice(0, 180) : '回复已生成完毕，请返回AI 助手查看。'
      }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
  }

  async function focusLlmCompletionTarget(notificationId) {
    const id = String(notificationId || '');
    if (!id.startsWith(COMPLETION_NOTIFICATION_PREFIX)) return;
    const parts = id.slice(COMPLETION_NOTIFICATION_PREFIX.length).split(':');
    const context = String(parts[0] || 'standalone');
    const settings=await getSettings();
    if(settings.entry==='hidden')return;
    if(settings.entry==='standalone') {
      const app=await findOpenLlmAppTab();
      if(app) {
        const win=await chrome.windows.get(app.windowId).catch(()=>null);
        await chrome.windows.update(app.windowId,{focused:true,...(win?.state==='minimized'?{state:'normal'}:{})});
        await chrome.tabs.update(app.id,{active:true});
        await chrome.runtime.sendMessage({type:'LLM_OPEN_CHAT_PANEL',targetTabId:app.id}).catch(()=>null);
        return;
      }
    }
    if(settings.chatroomAvailable && settings.entry==='chatroom'){
      if(global.BjtuChatroomNavigation?.openConversation){await global.BjtuChatroomNavigation.openConversation('llm');return;}
      const target=await chrome.tabs.create({url:chrome.runtime.getURL('modules/chatroom/chat.html?conversation=llm'),active:true});
      if(target?.windowId!=null){const win=await chrome.windows.get(target.windowId);await chrome.windows.update(target.windowId,{focused:true,...(win.state==='minimized'?{state:'normal'}:{})});}
      return;
    }
    const tabId = Number(parts[1]);
    const windowId = Number(parts[2]);
    const viewId = decodeURIComponent(parts[3] || '');
    let tab = Number.isInteger(tabId) && tabId > 0
      ? await chrome.tabs.get(tabId).catch(() => null)
      : null;
    const targetWindowId = Number(tab?.windowId || windowId);
    if (Number.isInteger(targetWindowId) && targetWindowId >= 0) {
      const browserWindow = await chrome.windows.get(targetWindowId).catch(() => null);
      if (browserWindow?.state === 'minimized') {
        await chrome.windows.update(targetWindowId, { state: 'normal', focused: true }).catch(() => null);
      } else {
        await chrome.windows.update(targetWindowId, { focused: true }).catch(() => null);
      }
    }
    if (tab?.id) tab = await chrome.tabs.update(tab.id, { active: true }).catch(() => tab);
    if (context === 'app' && tab?.id) {
      await chrome.runtime.sendMessage({ type: 'LLM_OPEN_CHAT_PANEL', viewId }).catch(() => null);
      return;
    }
    if (context === 'sidepanel') {
      await chrome.storage.local.set({ sidePanelLastView: 'qwen' }).catch(() => {});
      if (tab?.id) {
        await chrome.sidePanel.open({ tabId: tab.id }).catch(async () => {
          if (Number.isInteger(targetWindowId)) await chrome.sidePanel.open({ windowId: targetWindowId }).catch(() => null);
        });
      } else if (Number.isInteger(targetWindowId)) {
        await chrome.sidePanel.open({ windowId: targetWindowId }).catch(() => null);
      }
      await chrome.runtime.sendMessage({ type: 'LLM_SHOW_SIDE_PANEL_CHAT' }).catch(() => null);
      return;
    }
    if (!tab) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('modules/llm/chat.html'), active: true }).catch(() => null);
    }
  }

  if (typeof chrome === 'object' && chrome?.notifications?.onClicked) {
    chrome.notifications.onClicked.addListener((notificationId) => {
      if (!String(notificationId || '').startsWith(COMPLETION_NOTIFICATION_PREFIX)) return;
      void focusLlmCompletionTarget(notificationId).finally(() => {
        chrome.notifications.clear(notificationId, () => void chrome.runtime.lastError);
      });
    });
  }

  if (typeof chrome === 'object' && chrome?.runtime?.onConnect) {
    chrome.runtime.onConnect.addListener((port) => {
      if (String(port.name || '') === 'bjtu-llm-history-resume') {
        const resumeAbortController = new AbortController();
        let started = false;
        let resumeChatId = '';
        let resumeResponseId = '';
        let disconnected = false;
        port.onDisconnect.addListener(() => {
          disconnected = true;
          resumeAbortController.abort();
        });
        port.onMessage.addListener((message) => {
          if (message?.type === 'stop') {
            if (resumeChatId && resumeResponseId) {
              void global.BjtuQwenClient?.stopGeneration?.({
                chatId: resumeChatId,
                responseId: resumeResponseId
              });
            }
            resumeAbortController.abort(new DOMException('生成中止', 'AbortError'));
            return;
          }
          if (message?.type !== 'resume' || started) return;
          started = true;
          resumeChatId = String(message?.chatId || '');
          resumeResponseId = String(message?.responseId || '');
          void global.BjtuQwenClient.resumeChatHistory(resumeChatId, resumeResponseId, {
            signal: resumeAbortController.signal,
            onEvent: (event) => {
              if (!disconnected) postCompletionStreamEvent(port, event);
            }
          }).then((result) => {
            if (!disconnected) port.postMessage({ type: 'historyResumeDone', ...result });
          }).catch((error) => {
            if (disconnected) return;
            port.postMessage({
              type: error?.name === 'AbortError' ? 'historyResumeStopped' : 'historyResumeError',
              code: String(error?.code || ''),
              message: String(error?.message || error)
            });
          });
        });
        return;
      }
      if (String(port.name || '') !== 'bjtu-llm-chat') return;
      activeChatPorts.add(port);
      const abortController = new AbortController();
      const localClient = global.BjtuLlmLocalClient.create(port);
      const turnRef = {};
      let pendingAsk = null;
      let pendingRetry = null;
      let stopRequested = false;
      let loopSession = {};
      let activeThinkingEnabled = null;
      let activeUiState = { context: '', visible: false };
      chatViews.set(port,()=>activeUiState);
      const settlePendingAsk = (action = 'stop', count = 0, notifyPage = false) => {
        if (!pendingAsk) return;
        const current = pendingAsk;
        pendingAsk = null;
        if (current.notificationId) {
          pendingAskNotifications.delete(current.notificationId);
          chrome.notifications.clear(current.notificationId, () => void chrome.runtime.lastError);
        }
        current.resolve?.({
          action: String(action || 'stop'),
          count: Number(count) || Number(current.count) || 1
        });
        if (notifyPage && !port.disconnected) {
          port.postMessage({ type: 'askResolved', id: current.id });
        }
      };
      const resolveAskOnAbort = () => {
        settlePendingAsk('stop');
      };
      const resolveRetryOnAbort = () => {
        if (pendingRetry) {
          const resolve = pendingRetry.resolve;
          pendingRetry = null;
          resolve?.('stop');
        }
      };
      port.onDisconnect.addListener(() => {
        activeChatPorts.delete(port);
        chatViews.delete(port);
        resolveAskOnAbort();
        resolveRetryOnAbort();
        abortController.abort();
      });
      port.onMessage.addListener((message) => {
        if (message?.type === 'uiState') {
          activeUiState = {
            context: String(message.context || activeUiState.context || ''),
            viewId: String(message.viewId || activeUiState.viewId || ''),
            visible: message.visible === true
          };
          if(message.visible===true)void llmViewIsInBackground(port,activeUiState).then(hidden=>{if(!hidden)return markAssistantRead();}).catch(()=>{});
          return;
        }
        if (message?.type === 'thinkingChanged') {
          activeThinkingEnabled = message.enabled === true;
          return;
        }
        if (message?.type === 'retryDecision') {
          const retryId = String(message?.retryId || '');
          if (!pendingRetry || (retryId && retryId !== pendingRetry.id)) {
            if (!port.disconnected) port.postMessage({ type: 'retryRejected', retryId });
            return;
          }
          const retryChatId = String(message?.chatId || pendingRetry.chatId || turnRef.chatId || '');
          if (retryChatId) turnRef.chatId = retryChatId;
          const resolve = pendingRetry.resolve;
          pendingRetry = null;
          if (!port.disconnected) port.postMessage({ type: 'retryAccepted', retryId });
          resolve?.(String(message.action || 'stop'));
          return;
        }
        if (message?.type === 'askResponse' && pendingAsk?.id === message.id) {
          const action = String(message.action || 'stop');
          if (action === 'always' && pendingAsk.mode === 'iterate') {
            const askId = pendingAsk.id;
            void saveSettings({ alwaysAllow: true })
              .catch((error) => console.error('[llm] 保存全局循环许可失败：', error))
              .finally(() => {
                if (pendingAsk?.id === askId) settlePendingAsk(action, message.count);
              });
            return;
          }
          settlePendingAsk(action, message.count);
          return;
        }
        if (message?.type === 'stop') {
          if (stopRequested) return;
          stopRequested = true;
          resolveAskOnAbort();
          resolveRetryOnAbort();
          if (providerForChat(turnRef.chatId) !== 'qwen') {
            abortController.abort(new DOMException('生成中止', 'AbortError'));
            return;
          }
          void (async () => {
            // response_id 由流首个 response.created/delta 事件给出。若用户点得
            // 很早，短暂等待该事件，否则无法构造千问要求的停止请求。
            const deadline = Date.now() + 1200;
            while (turnRef.chatId && !turnRef.responseId && Date.now() < deadline) {
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
            if (turnRef.chatId && turnRef.responseId) {
              void global.BjtuQwenClient?.stopGeneration?.({
                chatId: turnRef.chatId,
                responseId: turnRef.responseId
              });
            }
            abortController.abort(new DOMException('生成中止', 'AbortError'));
          })();
          return;
        }
        if (message?.type !== 'send') return;
        if (!String(message.text || '').trim() && !message.attachments?.length && String(message.chatId || '')) return;
        void (async () => {
          let releaseOpeningLock = null;
          try {
            const settings = await getSettings();
            activeThinkingEnabled = typeof message.thinking === 'boolean'
              ? message.thinking
              : settings.thinkingEnabled === true;
            activeUiState = {
              context: String(message?.uiState?.context || ''),
              viewId: String(message?.uiState?.viewId || ''),
              visible: message?.uiState?.visible === true
            };
            const client = settings.provider === 'local' ? localClient : settings.provider === 'openai' ? global.BjtuLlmCompatibleClient.create() : global.BjtuQwenClient;
            const operations = global.BJTUCA;
            // The entry preference controls launchers, not direct access to chat.
            const modelId = settings.provider === 'local' ? 'browser-local' : (settings.provider==='openai'?settings.apiModel:settings.modelId) || await resolveDefaultModel(client);
            const groups = await operations.groups();
            const sourceChatId = String(message.chatId || '');
            const requestedChatId = await resolveSharedChatId(client, modelId);
            const keepSourceParent = !sourceChatId || sourceChatId === requestedChatId;
            if (message?.isOpening === true) {
              if (sharedOpeningInFlight?.chatId === requestedChatId) {
                await sharedOpeningInFlight.promise.catch(() => {});
                if (!port.disconnected) {
                  port.postMessage({ type: 'historyReload', chatId: requestedChatId, responseId: '' });
                }
                return;
              }
              let release;
              const promise = new Promise((resolve) => { release = resolve; });
              const lock = { chatId: requestedChatId, promise };
              sharedOpeningInFlight = lock;
              releaseOpeningLock = () => {
                release();
                if (sharedOpeningInFlight === lock) sharedOpeningInFlight = null;
              };
            }
            loopSession = requestedChatId ? await loadChatPermissionSession(requestedChatId) : {};
            const result = await global.BjtuLlmAgent.runTurn({
              client,
              modelId,
              userText: String(message.text || ''),
              systemPrompt: String(message.systemPrompt || ''),
              attachments:Array.isArray(message.attachments)?message.attachments:[],
              chatId: requestedChatId,
              parentId: keepSourceParent ? String(message.parentId || '') : '',
              parentIdExplicit: keepSourceParent && message.editParentGiven === true,
              enabledOps: settings.enabledOperations,
              groups,
              signal: abortController.signal,
              turnRef,
              thinking: activeThinkingEnabled,
              getThinking: () => activeThinkingEnabled === true,
              maxIterations: settings.maxIterations,
              operationResultLimitCodeUnits: settings.operationResultLimitCodeUnits,
              alwaysAllow: settings.alwaysAllow === true,
              alwaysAllowedOperations: settings.alwaysAllowedOperations,
              onAlwaysAllowOperations: async (names) => {
                await saveSettings({ alwaysAllowedOperations: names });
              },
              sessionRef: loopSession,
              onRetryRequest: (info) => new Promise((resolve) => {
                const retryChatId = String(info?.chatId || turnRef.chatId || '');
                const retryId = `retry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                pendingRetry = { id: retryId, resolve, chatId: retryChatId };
                const safeMessage = String(info?.message || '请求失败');
                port.postMessage({
                  type: 'retryRequest',
                  retryId,
                  message: safeMessage,
                  code: String(info?.code || ''),
                  validationUrl: String(info?.validationUrl || ''),
                  chatId: retryChatId,
                  afterOperationResult: info?.afterOperationResult === true,
                  operationResult: info?.afterOperationResult === true ? info.operationResult : undefined
                });
              }),
              askUser: async (payload) => {
                const notificationSettings = await getSettings();
                const approvalNotificationMode = notificationSettings.approvalNotificationMode;
                const shouldNotify = approvalNotificationMode === 'always'
                  || (approvalNotificationMode === 'background'
                    && await llmViewIsInBackground(port, activeUiState));
                return new Promise((resolve) => {
                const id = `ask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                const count = Number(payload?.count) || 3;
                const mode = String(payload?.mode || 'iterate');
                const executionMode = String(payload?.executionMode || '');
                const operationNames = Array.isArray(payload?.operationNames)
                  ? payload.operationNames.map(String).filter(Boolean)
                  : [];
                const notificationId = shouldNotify
                  ? `${ASK_NOTIFICATION_PREFIX}${id}`
                  : '';
                pendingAsk = { id, resolve, count, mode, executionMode, operationNames, notificationId };
                if (notificationId) {
                  pendingAskNotifications.set(notificationId, (action) => {
                    settlePendingAsk(action, count, true);
                  });
                }
                abortController.signal.addEventListener('abort', resolveAskOnAbort, { once: true });
                const safeMessage = String(payload?.message || '操作调用次数过多，是否继续？');
                port.postMessage({
                  type: 'ask',
                  id,
                  message: safeMessage,
                  mode,
                  count,
                  executionMode,
                  operationNames
                });
                try {
                  if (notificationId && chrome?.notifications?.create) {
                    chrome.notifications.create(notificationId, {
                      type: 'basic',
                      iconUrl: chrome.runtime.getURL('icons/128.png'),
                      title: mode === 'operation-permission' ? 'AI 助手请求执行 JavaScript' : 'AI 助手',
                      message: safeMessage,
                      priority: 2,
                      requireInteraction: true,
                      buttons: [
                        { title: mode === 'operation-permission' ? '允许一次' : '继续' },
                        { title: mode === 'operation-permission' ? '拒绝' : '终止' }
                      ]
                    });
                  }
                } catch {
                  // 通知失败不影响主流程
                }
                });
              },
              onDelta: (text) => {
                if (port.disconnected) return;
                port.postMessage({ type: 'delta', text });
              },
              onEvent: (event) => {
                if (port.disconnected) return;
                postCompletionStreamEvent(port, event);
                if (event?.operation) port.postMessage({ type: 'operation', operation: event.operation });
                if (event?.operationResult) port.postMessage({ type: 'operationResult', result: event.operationResult });
                if (event?.firstMessage) port.postMessage({ type: 'firstMessage' });
              }
            });
            if (result.chatId) await saveChatPermissionSession(result.chatId, loopSession);
            if (result.chatId) {
              const shared = await chrome.storage.local.get('llmLastChatId').catch(() => ({}));
              if (String(shared?.llmLastChatId || '') === String(result.chatId)) {
                broadcastSharedChatUpdated(result.chatId, activeUiState.viewId);
              }
            }
            if (result.stoppedByLimit !== true) {
              await recordAssistantReply(result);
              await notifyLlmBackgroundCompletion(port, activeUiState, result);
            }
            if (port.disconnected) return;
            if (result.historyReloadRequired === true) {
              port.postMessage({
                type: 'historyReload',
                chatId: result.chatId,
                responseId: String(result.responseId || '')
              });
              return;
            }
            port.postMessage({
              type: 'done',
              text: result.text,
              chatId: result.chatId,
              responseId: String(result.responseId || ''),
              stoppedByLimit: result.stoppedByLimit === true
            });
          } catch (error) {
            if (port.disconnected) return;
            if (turnRef?.chatId) await saveChatPermissionSession(turnRef.chatId, loopSession);
            if (error?.name === 'AbortError' || abortController.signal.aborted) {
              port.postMessage({
                type: 'stopped',
                chatId: String(turnRef?.chatId || ''),
                responseId: String(turnRef?.responseId || ''),
                parentId: String(turnRef?.retryParentId || ''),
                retryText: String(turnRef?.retryText || ''),
                retryParentId: String(turnRef?.retryParentId || '')
              });
              return;
            }
            port.postMessage({
              type: 'error',
              message: String(error?.message || error),
              code: String(error?.code || ''),
              validationUrl: String(error?.validationUrl || ''),
              chatId: String(turnRef?.chatId || ''),
              parentId: String(turnRef?.lastMessageId || '')
            });
          } finally {
            releaseOpeningLock?.();
          }
        })();
      });
    });
  }

  async function resolveDefaultModel(client) {
    const models = await client.fetchModels();
    return String(models[0]?.id || '');
  }

  if (typeof chrome === 'object' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      const type = String(message?.type || '');
      if(type==='LLM_PROACTIVE'||type==='LLM_PROACTIVE_RESULT'){
        const id=String(message.payload?.id || '');
        if(!id||!String(sender.url||'').startsWith(chrome.runtime.getURL('app/app.html'))){sendResponse({ok:false,message:'主动消息仅由全屏页面发起'});return false;}
        const task=type==='LLM_PROACTIVE'?proactive.generate(id,message.payload?.snapshot,message.payload?.reason):proactive.save(id,message.payload?.text);
        void task.then(sendResponse,error=>sendResponse({ok:false,message:String(error.message||error)}));return true;
      }
      if(type==='LLM_MARK_CHATROOM_READ'||type==='LLM_MARK_READ'){
        const state=type==='LLM_MARK_READ'?message.payload:{context:'chatroom',visible:true};
        void llmViewIsInBackground({sender},state).then(hidden=>hidden?null:markAssistantRead()).then(()=>sendResponse({ok:true}),error=>sendResponse({ok:false,message:String(error.message)}));
        return true;
      }
      if (type === 'LLM_GET_STATUS') {
        void (async () => {
          const settings = await getSettings();
          const client = global.BjtuQwenClient;
          if (settings.provider === 'local') {
            sendResponse({ok:true,...settings,loggedIn:true,modelId:'browser-local',modelName:'浏览器本地模型（Prompt API）'});
            return;
          }
          if(settings.provider==='openai') {
            sendResponse({ok:true,...settings,loggedIn:true,modelId:settings.apiModel,modelName:settings.apiModel || 'OpenAI-compatible API'});
            return;
          }
          let loggedIn = false;
          let checkError = '';
          try {
            if (client && message?.payload?.checkLogin) {
              loggedIn = await client.tryRefreshLogin();
            } else {
              loggedIn = client ? await client.isLoggedIn() : false;
            }
          } catch (error) {
            loggedIn = false;
            checkError = String(error?.message || error);
          }
          let modelName = '';
          if (settings.modelId) modelName = settings.modelId;
          sendResponse({ ok: true, ...settings, loggedIn, modelId: settings.modelId, modelName, checkError });
        })();
        return true;
      }
      if (type === 'LLM_GET_CHAT_HISTORY') {
        void (async () => {
          const chatId = String(message?.payload?.chatId || '');
          const client = clientForChat(chatId);
          if (!chatId || !client?.fetchChatHistory) {
            sendResponse({ ok: false, message: '无会话或客户端未就绪' });
            return;
          }
          try {
            const messages = await client.fetchChatHistory(chatId);
            const lastMessage = messages[messages.length - 1];
            const pendingResponseId = String(lastMessage?.role || '') === 'assistant'
              && lastMessage?.content_list === null
              ? String(lastMessage?.id || '')
              : '';
            const proactiveMessages=await proactive.messages(chatId);
            const stamp=message=>{const value=Number(message.timestamp)||0;return value>1e12?value/1000:value;};
            const hiddenPrompts=new Set(proactiveMessages.map(row=>row.promptId).filter(Boolean));
            const combined=[...new Map([...messages.filter(row=>!hiddenPrompts.has(row.id)),...proactiveMessages].map(row=>[row.id,row])).values()].sort((a,b)=>stamp(a)-stamp(b));
            sendResponse({ ok: true, messages:combined, pendingResponseId });
          } catch (error) {
            sendResponse({
              ok: false,
              code: error?.code || '',
              validationUrl: String(error?.validationUrl || ''),
              message: String(error?.message || error)
            });
          }
        })();
        return true;
      }
      if (type === 'LLM_DELETE_CHAT' || type === 'LLM_DELETE_CHATROOM_ASSISTANT') {
        void (async () => {
          try {
            const hide = type === 'LLM_DELETE_CHATROOM_ASSISTANT';
            const historyKeys = ['llmLastChatId', 'llmLocalLastChatId', 'llmApiLastChatId', 'qwenCloudLastChatId', 'llmOpeningPendingChatId'];
            if (hide && String(sender.url || '').split(/[?#]/, 1)[0] !== chrome.runtime.getURL('modules/chatroom/chat.html')) {
              throw new Error('只能从聊天室删除 AI 助手会话');
            }
            if (hide && activeChatPorts.size) throw new Error('请先停止生成，再删除 AI 助手会话');
            const stored = hide ? await chrome.storage.local.get(historyKeys) : null;
            const chatId = String((hide ? stored.llmLastChatId : message?.payload?.chatId) || '');
            if (chatId) {
              const client = clientForChat(chatId);
              if (!client?.deleteChat) throw new Error('AI 助手客户端未就绪');
              await client.deleteChat(chatId);
              await proactive.clear(chatId);
              await removeChatPermissionSession(chatId);
            } else if (!hide) {
              throw new Error('无会话或客户端未就绪');
            }
            if (hide) {
              await activityQueue;
              const patch = {llmEnabled:'hidden', llmChatroomActivity:{}, llmChatroomAssistantRemoved:message?.payload?.permanent === true};
              for (const key of historyKeys) if (chatId && stored[key] === chatId) patch[key] = '';
              await chrome.storage.local.set(patch);
            } else await markAssistantRead();
            sendResponse({ ok: true });
          } catch (error) {
            sendResponse({ ok: false, message: String(error?.message || error) });
          }
        })();
        return true;
      }
      if (type === 'QWEN_TOKEN_CAPTURED') {
        const token = String(message?.payload?.token || '');
        if (token && global.BjtuQwenClient?.captureToken) void completeQwenLogin(token);
        return false;
      }
      if (type === 'QWEN_TOKEN_CLEARED') {
        void chrome.storage.session.remove('qwenToken').catch(() => {});
        return false;
      }
      if (type === 'QWEN_WAF_RETRY_RESULT') {
        void handleWafRetryResult(message?.payload).then(sendResponse).catch((error) => {
          sendResponse({ ok: false, message: String(error?.message || error) });
        });
        return true;
      }
      if (type === 'QWEN_OPEN_LOGIN') {
        void (async () => {
          try {
            const client = global.BjtuQwenClient;
            if (!client) throw new Error('通义千问客户端未就绪');
            const auth = message?.payload?.auth === true;
            const validationUrl = String(message?.payload?.validationUrl || '');
            if (!auth) {
              if (!validationUrl) throw new Error('风控响应中没有可用的 data.url，无法打开验证窗口');
              const state = await beginWafPopupFlow(validationUrl);
              sendResponse({ ok: true, flowId: state.flowId });
              return;
            }
            await rememberQwenLoginOrigin(sender);
            const openResult = await client.openLoginPage();
            sendResponse({ ok: true, tabId: Number(openResult?.tab?.id) || null });
          } catch (error) {
            sendResponse({ ok: false, message: String(error?.message || error) });
          }
        })();
        return true;
      }
      if (type === 'LLM_LIST_MODELS') {
        void (async () => {
          let settings = null;
          try {
            settings = await getSettings();
            if (message?.payload?.cacheOnly === true) {
              const cached = await readCachedModels(settings);
              sendResponse({ ok: true, cached: true, hit: cached.length > 0, models: cached });
              return;
            }
            const client = settings.provider === 'local' ? global.BjtuLlmLocalClient.create() : settings.provider==='openai' ? global.BjtuLlmCompatibleClient.create() : global.BjtuQwenClient;
            if (!client) throw new Error('通义千问客户端未就绪');
            const models = await client.fetchModels();
            await writeCachedModels(settings, models);
            sendResponse({ ok: true, models });
          } catch (error) {
            const cached = settings ? await readCachedModels(settings).catch(() => []) : [];
            sendResponse({ ok: false, message: String(error?.message || error), code: String(error?.code || ''), models: cached });
          }
        })();
        return true;
      }
      if(type==='LLM_MODEL_INFO'){
        void(async()=>{
          try{
            const settings=await getSettings();
            if(settings.provider==='local'){sendResponse({ok:true,info:{id:'browser-local',images:false,textFiles:false,attachmentNote:'当前浏览器本地模型接入仅支持文本，上限由浏览器会话决定'}});return;}
            const client=settings.provider==='openai'?global.BjtuLlmCompatibleClient.create():global.BjtuQwenClient;
            const id=String(message.payload?.modelId || (settings.provider==='openai'?settings.apiModel:settings.modelId));
            sendResponse({ok:true,info:await client.getModelInfo(id)});
          }catch(error){sendResponse({ok:false,message:String(error.message || error)});}
        })();return true;
      }
      if (type === 'LLM_BUILD_SYSTEM_PROMPT') {
        void buildAssistantSystemPrompt().then(text=>sendResponse({ok:true,text}),
          error=>sendResponse({ok:false,message:String(error?.message || error)}));
        return true;
      }
      if (type === 'LLM_SETTINGS_GET') {
        void getSettings().then((settings) => sendResponse({ ok: true, ...settings }));
        return true;
      }
      if (type === 'LLM_SETTINGS_SET') {
        void saveSettings(message?.payload || {}).then((settings) => sendResponse({ ok: true, ...settings })).catch(error=>sendResponse({ok:false,message:String(error?.message || error)}));
        return true;
      }
      return false;
    });
  }

  if (typeof chrome === 'object' && chrome?.cookies?.onChanged) {
    chrome.cookies.onChanged.addListener((changeInfo) => {
      const cookie = changeInfo?.cookie;
      if (String(cookie?.name || '') !== 'token') return;
      const domain = String(cookie?.domain || '').replace(/^\./, '').toLowerCase();
      if (domain !== 'chat.qwen.ai' && !domain.endsWith('.qwen.ai')) return;
      if (changeInfo?.removed || !String(cookie?.value || '').trim()) {
        void chrome.storage.session.remove('qwenToken').catch(() => {});
        return;
      }
      void completeQwenLogin(cookie.value);
    });
  }

  // 捕获 chat.qwen.ai 页面自身 API 请求中 baxia 动态生成的反爬标头（bx-ua /
  // bx-umidtoken），存入 session 存储供扩展请求复用，降低触发风控（WAF punish）的概率。
  if (typeof chrome === 'object' && chrome?.webRequest?.onBeforeSendHeaders) {
    chrome.webRequest.onBeforeSendHeaders.addListener(
      (details) => {
        try {
          if (details.initiator !== 'https://chat.qwen.ai') return;
          const headers = details?.requestHeaders || [];
          const pick = (name) => {
            const lower = name.toLowerCase();
            const item = headers.find((h) => String(h?.name || '').toLowerCase() === lower);
            return String(item?.value || '');
          };
          const bxUa = pick('bx-ua');
          if (!bxUa) return;
          void chrome.storage.session.set({
            qwenAntiBotHeaders: {
              bxUa,
              bxUmidtoken: pick('bx-umidtoken'),
              bxVersion: pick('bx-v'),
              capturedAt: Date.now()
            }
          }).catch(() => {});
        } catch {
          // 忽略捕获失败
        }
      },
      { urls: ['https://chat.qwen.ai/api/*'] },
      ['requestHeaders']
    );
  }
})(globalThis);
