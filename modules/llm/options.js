(function initLlmOptions(global) {
  'use strict';

  let initialized = false;
  let refreshRevision = 0;
  let chatroomAvailable = false;
  let modelSelectionTouched = false;
  function applyEntryChoice(entry) {
    document.getElementById('llmStandaloneToggle').hidden=chatroomAvailable;
    document.getElementById('llmEntryChoices').hidden=!chatroomAvailable;
    document.querySelectorAll('input[name="llmEntry"]').forEach(input=>{input.checked=input.value===entry;});
    document.getElementById('llmEnabled').checked=entry==='standalone';
    applyEnabledState(entry==='standalone');
  }
  let localModelScript;
  function loadLocalModel() {
    if (global.BjtuLlmLocalModel) return Promise.resolve();
    return localModelScript ||= new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('modules/llm/local-model.js');
      script.onload = resolve;
      script.onerror = () => {localModelScript=null;reject(new Error('无法加载本地模型组件'));};
      document.head.append(script);
    });
  }
  let selectedFabColorMode = 'extension';
  let extensionThemeMode = 'system';
  const systemThemeMedia = global.matchMedia?.('(prefers-color-scheme: dark)');
  let setMessage = (...args) => global.BjtuOptionsMessage.show(...args);

  async function send(type, payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        const error = chrome?.runtime?.lastError;
        resolve(error ? { ok: false, message: String(error.message || '通信失败') } : (response || {}));
      });
    });
  }

  function applyAlwaysAllowState(value) {
    const alwaysAllow = document.getElementById('llmAlwaysAllow');
    const maxIterations = document.getElementById('llmMaxIterations');
    if (alwaysAllow instanceof HTMLInputElement) alwaysAllow.checked = value === true;
    if (maxIterations instanceof HTMLInputElement) maxIterations.disabled = false;
  }

  function applyFabColorMode(value) {
    selectedFabColorMode = ['dark', 'light', 'system', 'extension'].includes(value) ? value : 'extension';
    const buttons = [...document.querySelectorAll('#llmFabColorMode [data-value]')];
    const buttonFor = (mode) => buttons.find((button) => button.dataset.value === mode);
    buttons.forEach((button) => button.classList.remove(
      'theme-mode-btn--active',
      'theme-mode-btn--system-active',
      'llm-fab-color-chain-70',
      'llm-fab-color-resolved-70',
      'llm-fab-color-resolved-40'
    ));
    buttonFor(selectedFabColorMode)?.classList.add('theme-mode-btn--active');
    const systemResolved = systemThemeMedia?.matches ? 'dark' : 'light';
    if (selectedFabColorMode === 'system') {
      // 与扩展「外观」一致：系统是主选项，当前解析出的深/浅色用内框标记。
      buttonFor(systemResolved)?.classList.add('theme-mode-btn--system-active');
    } else if (selectedFabColorMode === 'extension') {
      const extensionResolved = extensionThemeMode === 'system' ? systemResolved : extensionThemeMode;
      if (extensionThemeMode === 'system') {
        buttonFor('system')?.classList.add('llm-fab-color-chain-70');
        buttonFor(extensionResolved)?.classList.add('llm-fab-color-resolved-40');
      } else {
        buttonFor(extensionResolved)?.classList.add('llm-fab-color-resolved-70');
      }
    }
  }

  function applyEnabledState(enabled) {
    const option = document.getElementById('llmFabColorOption');
    option?.classList.toggle('is-disabled', !enabled);
    option?.querySelectorAll('button').forEach((button) => { button.disabled = !enabled; });
  }

  function currentModelId(status) {
    return String((status.provider === 'openai' ? status.apiModel : status.modelId) || '');
  }

  function normalizeModels(models) {
    if (!Array.isArray(models)) return [];
    return models.map((model) => ({
      id: String(model?.id || ''),
      name: String(model?.name || model?.id || '')
    })).filter((model) => model.id);
  }

  function showModelsLoading() {
    const select = document.getElementById('llmModelSelect');
    if (!(select instanceof HTMLSelectElement)) return;
    const manualRow = document.getElementById('llmApiManualModelRow');
    if (manualRow) manualRow.hidden = true;
    const error = document.getElementById('llmApiModelError');
    if (error) error.textContent = '';
    select.style.display = '';
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '加载模型中…';
    select.appendChild(option);
    select.disabled = true;
  }

  function renderModelList(models, status, { selectedId = '', ensureSelected = false, error = '', emptyText = '无可用模型' } = {}) {
    const select = document.getElementById('llmModelSelect');
    if (!(select instanceof HTMLSelectElement)) return;
    const list = normalizeModels(models);
    const manualRow = document.getElementById('llmApiManualModelRow');
    const errorElement = document.getElementById('llmApiModelError');
    if (!list.length) {
      const manual = status.provider === 'openai';
      if (manualRow) manualRow.hidden = !manual;
      if (errorElement) errorElement.textContent = manual ? String(error || '服务未返回可用模型，允许手动输入') : '';
      select.style.display = manual ? 'none' : '';
      select.replaceChildren();
      if (!manual) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = error ? `模型加载失败：${error}` : emptyText;
        select.appendChild(option);
      }
      select.disabled = true;
      return;
    }
    if (manualRow) manualRow.hidden = true;
    if (errorElement) errorElement.textContent = '';
    select.style.display = '';
    select.replaceChildren();
    const ids = new Set(list.map((model) => model.id));
    for (const model of list) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.name || model.id;
      select.appendChild(option);
    }
    const selected = String(selectedId || '');
    if (selected && !ids.has(selected) && ensureSelected) {
      const option = document.createElement('option');
      option.value = selected;
      option.textContent = selected;
      select.appendChild(option);
    }
    if (selected && (ids.has(selected) || ensureSelected)) select.value = selected;
    else if (list[0]) select.value = list[0].id;
    select.disabled = status.provider === 'local';
  }

  async function applyNetworkModels(response, status, revision) {
    const models = normalizeModels(response?.models);
    if (!models.length) {
      showModelsLoading();
      renderModelList([], status, {
        error: response?.ok === true ? '' : String(response?.message || ''),
        emptyText: '无可用模型'
      });
      return;
    }
    const select = document.getElementById('llmModelSelect');
    const configured = currentModelId(status);
    const previous = select instanceof HTMLSelectElement && !select.disabled ? select.value : '';
    if (response?.ok !== true) {
      const selectedId = previous
        || (configured && models.some((model) => model.id === configured) ? configured : '')
        || models[0].id;
      renderModelList(models, status, {
        selectedId,
        ensureSelected: !models.some((model) => model.id === selectedId)
      });
      return;
    }
    let selectedId = '';
    let persist = false;
    if (modelSelectionTouched && previous) {
      selectedId = previous;
    } else if (configured && models.some((model) => model.id === configured)) {
      selectedId = configured;
    } else {
      const preferred = status.provider === 'openai' && status.apiPreset === 'agnes' ? 'agnes-3.0-flash' : '';
      selectedId = (models.find((model) => model.id === preferred) || models[0]).id;
      persist = status.provider !== 'local' && selectedId !== configured;
    }
    renderModelList(models, status, {
      selectedId,
      ensureSelected: !!selectedId && !models.some((model) => model.id === selectedId)
    });
    if (persist) {
      const result = await send('LLM_SETTINGS_SET', { modelId: selectedId });
      if (revision !== refreshRevision) return;
      if (result?.ok === false) setMessage(result.message, false);
    }
  }

  async function refreshModels(status, revision) {
    const button = document.getElementById('llmRefreshModels');
    if (button instanceof HTMLButtonElement) button.disabled = true;
    try {
      const response = await send('LLM_LIST_MODELS');
      if (revision !== refreshRevision) return;
      await applyNetworkModels(response, status, revision);
    } finally {
      if (revision === refreshRevision && button instanceof HTMLButtonElement) button.disabled = false;
    }
  }

  async function refresh() {
    const revision=++refreshRevision;
    modelSelectionTouched=false;
    const [status, themeSettings] = await Promise.all([
      send('LLM_GET_STATUS'),
      chrome.storage.local.get('themeMode').catch(() => ({}))
    ]);
    if (revision !== refreshRevision) return;
    extensionThemeMode = global.BjtuTheme?.normalizeMode(themeSettings?.themeMode) || 'system';
    chatroomAvailable=status.chatroomAvailable===true;
    document.getElementById('llmProactiveIncludeInContext').checked=status.proactiveIncludeInContext===true;
    applyEntryChoice(status.entry);
    applyFabColorMode(status.fabColorMode);
    const thinking = document.getElementById('llmThinkingEnabled');
    if (thinking instanceof HTMLInputElement) thinking.checked = status.thinkingEnabled === true;
    const local = status.provider === 'local';
    document.getElementById('llmProvider').value = status.provider || 'qwen';
    document.getElementById('llmLocalModelOptions').hidden = !local;
    document.getElementById('llmApiOptions').hidden = status.provider !== 'openai';
    if(revision!==refreshRevision)return;
    for(const [id,value] of Object.entries({llmApiBaseUrl:status.apiBaseUrl,llmApiKey:status.apiKey,llmApiModel:status.apiModel,llmApiTemperature:status.apiTemperature,llmApiTopP:status.apiTopP,llmApiTopK:status.apiTopK,llmApiMaxTokens:status.apiMaxTokens,llmApiThinkingProtocol:status.apiThinkingProtocol || 'auto'})) {
      const input=document.getElementById(id);if(input && document.activeElement!==input)input.value=value ?? '';
    }
    const base=status.apiBaseUrl || '';
    const preset=status.apiPreset || (base.includes('agnes-ai.')?'agnes':base.includes('api.deepseek.com')?'deepseek':/:11434/.test(base)?'ollama':'custom');
    document.getElementById('llmApiPreset').value = preset;
    document.getElementById('llmApiTopKRow').hidden=!['ollama','agnes'].includes(preset);
    document.getElementById('llmRefreshModels').hidden=status.provider!=='openai';
    if (thinking) thinking.disabled = local;
    if (local) {
      const localStatus = document.getElementById('llmLocalModelStatus');
      localStatus.textContent = '正在检查本地模型…';
      void loadLocalModel().then(() => global.BjtuLlmLocalModel.availability()).then(state => {
        localStatus.textContent = ({available:'本地模型已就绪',downloadable:'需要下载模型',downloading:'浏览器正在下载模型',unavailable:'当前设备或浏览器设置不支持本地模型'})[state] || state;
      }).catch(error => {localStatus.textContent=String(error.message || error);});
    }
    const maxIterations = document.getElementById('llmMaxIterations');
    if (maxIterations instanceof HTMLInputElement && document.activeElement !== maxIterations) maxIterations.value = status.maxIterations === null || status.maxIterations === '' ? '' : String(status.maxIterations ?? 6);
    const resultLimit = document.getElementById('llmOperationResultLimitCodeUnits');
    if (document.activeElement !== resultLimit) resultLimit.value = String(status.operationResultLimitCodeUnits ?? 4096);
    applyAlwaysAllowState(status.alwaysAllow === true);
    const approvalNotification = document.getElementById('llmApprovalNotificationMode');
    if (approvalNotification instanceof HTMLSelectElement) {
      approvalNotification.value = status.approvalNotificationMode || 'background';
    }
    const completionNotification = document.getElementById('llmCompletionNotificationMode');
    if (completionNotification instanceof HTMLSelectElement) {
      completionNotification.value = status.completionNotificationMode || 'background';
    }

    const cachedResponse = await send('LLM_LIST_MODELS', { cacheOnly: true });
    if (revision !== refreshRevision) return;
    const cachedModels = normalizeModels(cachedResponse?.models);
    if (cachedModels.length) {
      const configured = currentModelId(status);
      renderModelList(cachedModels, status, {
        selectedId: configured || cachedModels[0].id,
        ensureSelected: !!configured && !cachedModels.some((model) => model.id === configured)
      });
    } else {
      showModelsLoading();
    }
    void refreshModels(status, revision);
  }

  function init(context) {
    if (initialized) return;
    initialized = true;
    setMessage = typeof context?.setMessage === 'function' ? context.setMessage : setMessage;
    document.querySelectorAll('input[name="llmEntry"]').forEach(input=>input.addEventListener('change',async()=>{
      if(!input.checked)return;
      const result=await send('LLM_SETTINGS_SET',{entry:input.value});
      if(result.ok===false){setMessage(result.message,false);await refresh();}
      else {applyEntryChoice(result.entry);setMessage('已保存');}
    }));
    document.getElementById('llmOperationResultLimitCodeUnits').addEventListener('change', async ({target}) => {
      if (!target.reportValidity()) { target.value = String((await send('LLM_SETTINGS_GET')).operationResultLimitCodeUnits ?? 4096); return; }
      const result = await send('LLM_SETTINGS_SET', {operationResultLimitCodeUnits: target.valueAsNumber});
      if (result.ok === false) setMessage(result.message, false);
      else setMessage('已保存');
    });
    for(const [id,field] of Object.entries({llmApiBaseUrl:'apiBaseUrl',llmApiKey:'apiKey',llmApiModel:'apiModel',llmApiTemperature:'apiTemperature',llmApiTopP:'apiTopP',llmApiTopK:'apiTopK',llmApiMaxTokens:'apiMaxTokens',llmApiThinkingProtocol:'apiThinkingProtocol'})) {
      document.getElementById(id)?.addEventListener('change',async event=>{
        if(event.target instanceof HTMLInputElement && !event.target.checkValidity()){
          event.target.reportValidity();await refresh();return;
        }
        const result=await send('LLM_SETTINGS_SET',{[field]:event.target.value});
        if(result.ok===false)setMessage(result.message,false);
        else {setMessage('已保存');if(['apiBaseUrl','apiKey','apiModel'].includes(field))await refresh();}
      });
    }
    document.getElementById('llmRefreshModels')?.addEventListener('click',()=>void refresh().catch(e=>setMessage(e.message,false)));
    document.getElementById('llmApiPreset')?.addEventListener('change',async event=>{
      const presets={ollama:{apiBaseUrl:'http://127.0.0.1:11434/v1',apiModel:''},agnes:{apiBaseUrl:'https://apihub.agnes-ai.com/v1',apiModel:'agnes-3.0-flash'},deepseek:{apiBaseUrl:'https://api.deepseek.com/v1',apiModel:'deepseek-flash'}};
      if(presets[event.target.value]){
        const result=await send('LLM_SETTINGS_SET',{...presets[event.target.value],apiPreset:event.target.value,apiThinkingProtocol:'auto'});
        if(result.ok===false)setMessage(result.message,false);else await refresh();
      }else {
        const result=await send('LLM_SETTINGS_SET',{apiPreset:'custom'});
        if(result.ok===false)setMessage(result.message,false);else await refresh();
      }
    });
    document.getElementById('llmLocalModelSettings')?.addEventListener('click', async () => {
      try {
        await loadLocalModel();
        await chrome.tabs.create({url:global.BjtuLlmLocalModel.settingsUrl(),active:true});
      } catch (error) {setMessage(String(error.message || error),false);}
    });
    document.getElementById('llmProvider')?.addEventListener('change', async event => {
      const result = await send('LLM_SETTINGS_SET',{provider:event.target.value});
      if (result.ok === false) setMessage(result.message,false);
      await refresh();
    });
    document.getElementById('llmPrepareLocalModel')?.addEventListener('click', async event => {
      const button = event.currentTarget, status = document.getElementById('llmLocalModelStatus');
      button.disabled = true; status.textContent = '正在准备本地模型…';
      try {
        await loadLocalModel();
        await global.BjtuLlmLocalModel.prepare(fraction => {status.textContent=`正在下载本地模型… ${Math.round(fraction*100)}%`;});
        status.textContent = '本地模型已就绪';
      } catch (error) { status.textContent = String(error.message || error); }
      finally {button.disabled=false;}
    });

    const toggle = document.getElementById('llmEnabled');
    if (toggle instanceof HTMLInputElement) {
      toggle.addEventListener('change', () => {
        applyEnabledState(toggle.checked === true);
        void send('LLM_SETTINGS_SET', { entry: toggle.checked ? 'standalone' : 'hidden' }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }
    document.getElementById('llmProactiveIncludeInContext').addEventListener('change',event=>{
      void send('LLM_SETTINGS_SET',{proactiveIncludeInContext:event.target.checked}).then(response=>{if(response?.ok===false)setMessage(response.message,false);});
    });

    document.getElementById('llmFabColorMode')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-value]');
      if (!(button instanceof HTMLButtonElement)) return;
      const value = button.dataset.value;
      if (!['dark', 'light', 'system', 'extension'].includes(value)) return;
      applyFabColorMode(value);
      void send('LLM_SETTINGS_SET', { fabColorMode: value }).then((response) => {
        setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
      });
    });

    const standaloneLink = document.getElementById('llmOpenChatStandalone');
    if (standaloneLink instanceof HTMLAnchorElement) {
      standaloneLink.href = global.chrome?.runtime?.getURL
        ? chrome.runtime.getURL('modules/llm/chat.html')
        : 'modules/llm/chat.html';
    }

    const thinking = document.getElementById('llmThinkingEnabled');
    if (thinking instanceof HTMLInputElement) {
      thinking.addEventListener('change', () => {
        void send('LLM_SETTINGS_SET', { thinkingEnabled: thinking.checked === true }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }

    const alwaysAllow = document.getElementById('llmAlwaysAllow');
    document.getElementById('llmMaxIterations')?.addEventListener('change', async event => {
      const input=event.currentTarget;
      if(!input.checkValidity()){input.reportValidity();await refresh();return;}
      const maxIterations=input.value===''?null:Number(input.value);
      const patch={maxIterations};
      // 主动填写有限上限优先于旧的“始终允许”，不保留隐藏的覆盖状态。
      if(maxIterations!==null)patch.alwaysAllow=false;
      const response=await send('LLM_SETTINGS_SET',patch);
      if(response?.ok===false)setMessage(response.message,false);
      else if(maxIterations!==null)applyAlwaysAllowState(false);
    });
    if (alwaysAllow instanceof HTMLInputElement) {
      alwaysAllow.addEventListener('change', () => {
        const maxIterationsInput = document.getElementById('llmMaxIterations');
        if (maxIterationsInput instanceof HTMLInputElement) maxIterationsInput.disabled = false;
        void send('LLM_SETTINGS_SET', { alwaysAllow: alwaysAllow.checked === true }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }

    const approvalNotification = document.getElementById('llmApprovalNotificationMode');
    if (approvalNotification instanceof HTMLSelectElement) {
      approvalNotification.addEventListener('change', () => {
        void send('LLM_SETTINGS_SET', {
          approvalNotificationMode: approvalNotification.value
        }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }

    const completionNotification = document.getElementById('llmCompletionNotificationMode');
    if (completionNotification instanceof HTMLSelectElement) {
      completionNotification.addEventListener('change', () => {
        void send('LLM_SETTINGS_SET', {
          completionNotificationMode: completionNotification.value
        }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }

    const select = document.getElementById('llmModelSelect');
    if (select instanceof HTMLSelectElement) {
      select.addEventListener('change', () => {
        if (!select.value) return;
        modelSelectionTouched = true;
        void send('LLM_SETTINGS_SET', { modelId: select.value }).then((response) => {
          setMessage(response?.ok !== false ? '已保存' : `保存失败：${response?.message || ''}`, response?.ok !== false);
        });
      });
    }

    return refresh();
  }

  async function reset() {
    await send('LLM_SETTINGS_SET',{proactiveIncludeInContext:false,operationResultLimitCodeUnits:4096});
    const defaults=global.BjtuLlmDefaults.values;
    await send('LLM_SETTINGS_SET', { provider:'openai',apiPreset:defaults.llmApiPreset,apiBaseUrl:defaults.llmApiBaseUrl,apiKey:defaults.llmApiKey[defaults.llmApiPreset],apiModel:defaults.llmApiModel, enabled:!chatroomAvailable, fabColorMode: 'extension', modelId: '', thinkingEnabled: false, maxIterations: 6, alwaysAllow: false, approvalNotificationMode: 'background', completionNotificationMode: 'background' });
    void refresh();
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.llmProvider || Object.keys(changes).some(key=>key.startsWith('llmProactive')&&key!=='llmProactiveMessages')) void refresh().catch(error => setMessage(error.message,false));
    if (changes.llmEnabled) {
      const value = changes.llmEnabled.newValue;
      applyEntryChoice(value === 'hidden' ? 'hidden' : value === false ? (chatroomAvailable ? 'chatroom' : 'hidden') : 'standalone');
    }
    if (changes.llmOperationResultLimitCodeUnits) {
      const input = document.getElementById('llmOperationResultLimitCodeUnits');
      if (document.activeElement !== input) input.value = String(changes.llmOperationResultLimitCodeUnits.newValue ?? 4096);
    }
    if (changes.llmThinkingEnabled) {
      const toggle = document.getElementById('llmThinkingEnabled');
      if (toggle instanceof HTMLInputElement) toggle.checked = changes.llmThinkingEnabled.newValue === true;
    }
    if (changes.qwenModelId) {
      const select = document.getElementById('llmModelSelect');
      if (select instanceof HTMLSelectElement) select.value = String(changes.qwenModelId.newValue || '');
    }
    if (changes.llmMaxIterations) {
      const input = document.getElementById('llmMaxIterations');
      if (input instanceof HTMLInputElement && document.activeElement !== input) input.value = changes.llmMaxIterations.newValue == null || changes.llmMaxIterations.newValue === '' ? '' : String(changes.llmMaxIterations.newValue);
    }
    if (changes.llmAlwaysAllow) applyAlwaysAllowState(changes.llmAlwaysAllow.newValue === true);
    if (changes.llmApprovalNotificationMode) {
      const approvalNotification = document.getElementById('llmApprovalNotificationMode');
      if (approvalNotification instanceof HTMLSelectElement) {
        approvalNotification.value = changes.llmApprovalNotificationMode.newValue || 'background';
      }
    }
    if (changes.llmCompletionNotificationMode) {
      const completionNotification = document.getElementById('llmCompletionNotificationMode');
      if (completionNotification instanceof HTMLSelectElement) {
        completionNotification.value = changes.llmCompletionNotificationMode.newValue || 'background';
      }
    }
    if (changes.llmFabColorMode) applyFabColorMode(changes.llmFabColorMode.newValue);
    if (changes.themeMode) {
      extensionThemeMode = global.BjtuTheme?.normalizeMode(changes.themeMode.newValue) || 'system';
      applyFabColorMode(selectedFabColorMode);
    }
  });
  systemThemeMedia?.addEventListener?.('change', () => applyFabColorMode(selectedFabColorMode));

  global.BjtuLlmOptions = { init, reset };
  global.BjtuOptionsModules?.register('llm', global.BjtuLlmOptions);
})(globalThis);
