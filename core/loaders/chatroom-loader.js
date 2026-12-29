(async function() {
  'use strict';
  if (new URLSearchParams(location.search).get('view') === 'sidepanel' || new URLSearchParams(location.search).get('popup') === '1' || location.pathname.endsWith('/popup.html')) return;
  const available = await globalThis.BjtuModuleRegistry.ready;
  if (!available.chatroom) return;
  await globalThis.BjtuModuleRegistry.loadScript('modules/chatroom/launch.js');
  await globalThis.BjtuModuleRegistry.loadScript('modules/chatroom/conversations.js');
  const container = document.getElementById('fullscreen-module-buttons');
  if (!container) return;
  const button = document.createElement('button');
  button.id = 'chatroom-fullscreen-button';
  button.dataset.bound = '1';
  button.className = 'fullscreen-module-button floating-launcher-button';
  button.type = 'button';
  button.title = '局域网聊天室';
  button.setAttribute('aria-label','打开局域网聊天室');
  button.style.background = '#0f766e';
  button.style.color = '#fff';
  button.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 11a8 8 0 0 1-8 8H5l-4 3V11a9 9 0 0 1 19 0Z"/><path class="launcher-intro-chat-line launcher-intro-chat-line-1" d="M7 10h8"/><path class="launcher-intro-chat-line launcher-intro-chat-line-2" d="M7 14h5"/></svg>';
  container.append(button);
  const unreadBadge = document.createElement('span');
  unreadBadge.className = 'fullscreen-module-unread-badge'; unreadBadge.hidden = true;
  button.append(unreadBadge);
  const {visibleConversations, unreadBadge:badgeState} = globalThis.BjtuChatroomConversations;
  const values={},observed=new Set();
  const updateUnread = () => {
    const assistant=available.llm && values.llmEnabled===false ? {...values.llmChatroomActivity,muted:values.llmCompletionNotificationMode==='never'} : null;
    const {count,dot} = badgeState(visibleConversations(values.chatroomState,{assistant}).map(entry=>entry.view));
    unreadBadge.hidden = count === 0 && !dot;unreadBadge.classList.toggle('is-dot',dot);
    unreadBadge.textContent = dot?'':globalThis.formatLauncherCount(count);
    button.title = count ? `局域网聊天室 · ${count} 条未读消息` : dot?'局域网聊天室 · 有未读消息':'局域网聊天室';
  };
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== 'local') return;
    let dirty=false;
    for(const key of ['chatroomState','llmEnabled','llmChatroomActivity','llmCompletionNotificationMode'])if(changes[key]){observed.add(key);values[key]=changes[key].newValue;dirty=true;}
    if(dirty)updateUnread();
  });
  const stored=await chrome.storage.local.get(['chatroomState','llmEnabled','llmChatroomActivity','llmCompletionNotificationMode']);
  for(const key of Object.keys(stored))if(!observed.has(key))values[key]=stored[key];
  updateUnread();
  button.addEventListener('click', () => void globalThis.BjtuChatroomLauncher.open().catch(error => globalThis.showToast?.(error.message,'error')));
  button.hidden = (await chrome.storage.local.get('chatroomFullscreenButtonEnabled')).chatroomFullscreenButtonEnabled === false;
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'BJTU_OPEN_CHATROOM') return;
    void (async () => {
      await globalThis.BjtuChatroomLauncher.open();
      const frame = document.querySelector('#chatroom-module-window iframe');
      const navigate = () => frame?.contentWindow?.postMessage({
        type: 'BJTU_CHATROOM_NAVIGATE',
        conversationId: message.conversationId || ''
      }, location.origin);
      if (frame) {
        // iframe load can precede the asynchronous engine attachment. Replay
        // on the chat UI's ready signal so opening from a notification works.
        const ready = event => {
          if (event.source !== frame.contentWindow || event.origin !== location.origin ||
              event.data?.type !== 'BJTU_CHATROOM_WINDOW_READY') return;
          clearTimeout(timer); window.removeEventListener('message', ready); navigate();
        };
        const timer = setTimeout(() => window.removeEventListener('message', ready), 30000);
        window.addEventListener('message', ready);
        if (frame.contentDocument?.readyState === 'complete') navigate();
      }
      sendResponse({ok:true});
    })().catch(error => sendResponse({ok:false, error:String(error?.message || error)}));
    return true;
  });
  globalThis.BjtuSyncFloatingLauncherContainer?.();
})().catch(console.error);
