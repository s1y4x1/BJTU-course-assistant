(function loadBjtuLlmApp(global) {
  'use strict';
  global.__bjtuLlmAppReady = (async () => {
    const available = await global.BjtuModuleRegistry.ready;
    if (!available.llm) return false;
    await global.BjtuModuleRegistry.loadScript('modules/llm/defaults.js');
    await global.BjtuLlmDefaults.ensure();
    await global.BjtuModuleRegistry.loadStyle('UI/file-size-emphasis.css');
    await global.BjtuModuleRegistry.loadStyle('UI/markdown.css');
    await global.BjtuModuleRegistry.loadScript('UI/file-size-emphasis.js');
    await global.BjtuModuleRegistry.loadStyle('modules/llm/app.css');
    await global.BjtuModuleRegistry.loadStyle('modules/api/operations-ui.css');
    const markupResponse = await fetch(chrome.runtime.getURL('modules/llm/app.html'), {
      cache: 'no-store'
    });
    if (!markupResponse.ok) throw new Error(`无法加载 AI 助手界面：HTTP ${markupResponse.status}`);
    const holder = document.createElement('template');
    holder.innerHTML = await markupResponse.text();
    document.body.appendChild(holder.content.cloneNode(true));
    const launcher = document.getElementById('llm-chat-fab');
    document.getElementById('fullscreen-module-buttons')?.prepend(launcher);
    const entry = await chrome.storage.local.get(['llmEnabled','llmChatroomActivity','chatroomState']);
    launcher.hidden = entry.llmEnabled === false || entry.llmEnabled === 'hidden' ||
      (entry.llmEnabled === undefined && available.chatroom === true);
    const badge = document.createElement('span');badge.className='fullscreen-module-unread-badge';
    const unread = Math.max(0,Number(entry.llmChatroomActivity?.unread)||0);
    const muted=entry.chatroomState?.conversations?.llm?.muted===true;
    badge.hidden=!unread;badge.classList.toggle('is-dot',muted&&unread>0);
    badge.textContent=muted?'':unread>99?'99+':String(unread);launcher.append(badge);
    global.BjtuSyncFloatingLauncherContainer?.();
    launcher.addEventListener('click', async event => {
      if (launcher.dataset.chatReady === '1') return;
      event.stopImmediatePropagation();
      if (await global.__bjtuLlmAppReady) await global.BjtuLlmChat.open();
    },{capture:true});
    if (new URLSearchParams(global.location?.search || '').get('popup') === '1') {
      const fab = document.getElementById('llm-chat-fab');
      if (fab instanceof HTMLElement) fab.style.display = 'none';
      const panel = document.getElementById('llm-chat-panel');
      if (panel instanceof HTMLElement) panel.hidden = true;
    }
    if (!await global.__bjtuApiReady) return false;
    await global.BjtuModuleRegistry.loadScript('UI/marked.umd.js');
    await global.BjtuModuleRegistry.loadScript('UI/markdown.js');
    await global.BjtuMarkdown.ready;
    await global.BjtuModuleRegistry.loadScript('modules/api/operations-ui.js');
    await global.BjtuModuleRegistry.loadScript('modules/llm/local-model.js');
    await global.BjtuModuleRegistry.loadScript('core/format-result.js');
    await global.BjtuModuleRegistry.loadScript('modules/llm/app.js');
    await global.BjtuModuleRegistry.loadScript('modules/llm/restyle-app.js');
    await global.BjtuModuleRegistry.loadScript('modules/llm/proactive.js');
    await global.BjtuModuleRegistry.loadScript('modules/llm/proactive-app.js');
    return true;
  })().catch((error) => {
    console.error('[bjtu] llm module failed to load:', error);
    return false;
  });
})(globalThis);
