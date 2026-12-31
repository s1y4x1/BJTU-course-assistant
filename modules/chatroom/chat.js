/* Transport contract: globalThis.BjtuChatroomTransport supplies state(),
 * action(name, args), subscribe(event => ...): unsubscribe. State uses the
 * chatroom domain schema; signal events are {type:'signal', peerId, payload}.
 * Transport owns identity and message persistence; BjtuChatroomLink owns RTC,
 * automatic online discovery and offline pairing. No local bridge needed.
 * RTC payload protocol below is independent of the transport implementation.
 */
(async () => {
  'use strict';
  const backgroundMode = globalThis.BjtuChatroomBackgroundMode;
  const background = backgroundMode?.enabled === true;
  let llmInstalled=false, llmEntry, llmRemoved=false;
  if(!background) {
    try {
      const modules=await Promise.all(['llm','api'].map(id=>fetch(chrome.runtime.getURL(`modules/${id}/module.json`))));
      llmInstalled=modules.every(response=>response.ok);
      if(llmInstalled)await chrome.runtime.sendMessage({type:'LLM_GET_STATUS',payload:{checkLogin:false}});
      const settings=await chrome.storage.local.get(['llmEnabled','llmChatroomActivity','llmCompletionNotificationMode','llmChatroomAssistantRemoved']);
      llmEntry=settings.llmEnabled;
      llmRemoved=settings.llmChatroomAssistantRemoved===true;
      globalThis.__bjtuChatroomLlmAvailable=llmInstalled && settings.llmEnabled===false;
      globalThis.__bjtuLlmActivity={...settings.llmChatroomActivity,muted:settings.llmCompletionNotificationMode==='never'};
    } catch {globalThis.__bjtuChatroomLlmAvailable=false;}
  }
  globalThis.__bjtuChatroomLlmInstalled=llmInstalled;
  globalThis.__bjtuChatroomLlmEntry=llmEntry;
  globalThis.__bjtuChatroomLlmRemoved=llmRemoved;
  // When the background engine is available this page only renders its state
  // and keeps its own media connections; closing the page no longer needs to
  // move the transport. Otherwise fall back to owning the engine locally.
  let engineClient = null;
  if (!background) {
    try { engineClient = await globalThis.BjtuChatroomEngineClient?.attach?.() || null; }
    catch (error) { console.warn('[bjtu] chatroom foreground client:', error); }
  }
  if (!engineClient && globalThis.BjtuChatroomEngineLease && !await globalThis.BjtuChatroomEngineLease.acquire()) return;
  const $ = (id) => document.getElementById(id);
  globalThis.returnToConversationList = () => {
    if (!matchMedia('(max-width:760px), (orientation:portrait)').matches ||
        !document.body.classList.contains('chatroom-conversation-open')) return false;
    document.body.classList.remove('chatroom-conversation-open');
    updateConversation();
    $('sidebar-host').querySelector('.conversation-link')?.focus({preventScroll:true});
    return true;
  };
  $('conversation-back').addEventListener('click', globalThis.returnToConversationList);
  const embedded = new URLSearchParams(location.search).get('embedded') === '1';
  let embeddedVisible = !embedded, localPresence = null;
  function chatroomForeground() {
    if (background || !embeddedVisible || document.hidden || document.visibilityState !== 'visible') return false;
    if (document.hasFocus()) return true;
    if (embedded) { try { return parent.document.hasFocus(); } catch {} }
    return false;
  }
  function syncWindowVisibility() {
    if (background) return;
    const visible = embeddedVisible && !document.hidden;
    const foreground = visible && chatroomForeground();
    engineClient?.setVisible?.(visible);
    engineClient?.setForeground?.(foreground);
    engineClient?.setOpen?.(embedded ? embeddedVisible : true);
    backgroundMode?.setVisible?.(visible);
    if (!engineClient) {
      const localTransport = globalThis.BjtuChatroomTransport;
      if (localTransport && typeof localTransport.action === 'function') {
        const key = foreground ? '1' : '0';
        if (localPresence !== key) {
          localPresence = key;
          void localTransport.action('set-background', { background: false, foreground, extensionPageOpen: true, extensionPageForeground: true }).catch(reportAutomatic);
        }
      }
    }
  }
  syncWindowVisibility();
  document.body.classList.toggle('chatroom-embedded', embedded);
  if (embedded) document.addEventListener('pointerdown', () => {
    try { parent.BjtuFullscreenModuleWindows?.focus('chatroom'); } catch {}
  }, {capture:true});
  $('sidebar-host').querySelector('.chatroom-loading')?.remove();
  $('sidebar-host').removeAttribute('aria-busy');
  const LIMIT = { messages: 600, peers: 500, rooms: 100, requests: 100, sessions: 8, history: 32, chunk: 32 * 1024 };
  // File-transfer flow control defaults. Old peers omit the offer/accept
  // capability fields, so both sides fall back to the original 32 KiB / 256 KiB
  // values. The larger limits are only used when both ends advertise them.
  const FILE_FLOW = { maxChunk: 64 * 1024, window: 256 * 1024, maxWindow: 1024 * 1024, batch: 128 * 1024, bufferHigh: 256 * 1024, relayBufferHigh: 160 * 1024 };
  const clampFileChunk = value => Number.isSafeInteger(value) && value >= LIMIT.chunk && value <= FILE_FLOW.maxChunk ? value : LIMIT.chunk;
  const clampFileWindow = value => Number.isSafeInteger(value) && value >= FILE_FLOW.window && value <= FILE_FLOW.maxWindow ? value : FILE_FLOW.window;
  function readFileCaps(source) {
    return { chunk: clampFileChunk(source?.fileChunk), window: clampFileWindow(source?.fileWindow) };
  }
  function adoptFileFlow(s, source) {
    const caps = readFileCaps(source);
    s.fileChunk = caps.chunk;
    s.fileWindow = caps.window;
  }
  function configureFileFlow(s) {
    if (s.outgoing) {
      const caps = s.peerFileCaps;
      s.fileChunk = caps.chunk;
      s.fileWindow = caps.window;
    } else {
      s.fileChunk = clampFileChunk(s.fileChunk);
      s.fileWindow = clampFileWindow(s.fileWindow);
    }
    if (s.relay) s.fileChunk = Math.min(s.fileChunk, LIMIT.chunk);
  }
  const PROTOCOL = 'bjtu-chatroom-rtc-v1';
  const READ_HIGHLIGHT_NAME = 'chatroom-read-aloud';
  let state = { self: {}, peers: [], rooms: [], messages: [], requests: [], settings: {}, conversations: {}, syncSessions: [], lastOfflineAt: 0 };
  let selected = 'public';
  let sidebar;
  let transport, unsubscribe, stopped = false, online = false, stateTimer, statePromise, stateDirty = false;
  let capture = null, sharingPending = false;
  let broadcast = null;
  const sessions = new Map(), transferHistory = [], drafts = new Map(), scrollPositions = new Map();
  const fileSendQueue = [];
  let fileDrainScheduled = false, fileDraining = false, fileRetryTimer = null;
  const mediaMessages = new Map();
  const fileSearches = new Map();
  const searchDetails = new Map();
  const fileOffers = new Map();
  const savedPreviews = new Map();
  const htmlPreviewFrames = new Set();
  let htmlPreviewMessagesObserver = null;
  const messageNodes = new Map();
  const pendingSignals = new Map(), closedSessions = new Map(), pendingSyncInvites = new Map();
  let invitationHandoff;
  let pinToBottom = true;
  const BOTTOM_PIN_THRESHOLD = 1;
  let messagesResizeObserver = null;
  let messagesMutationObserver = null;
  const observedMessageCards = new Set();
  globalThis.BjtuChatroomEngineLease?.setCanYield(() => !invitationHandoff && !sessions.size && !fileSendQueue.length && !pendingSignals.size && !statePromise && !stateTimer);
  const uiAbort = new AbortController();
  window.addEventListener('bjtu-chatroom-media-owner-change', () => { if (background) reconcileSyncFiles(); });
  window.addEventListener('bjtu-chatroom-engine-rolechange',event => {
    if (!background || !event.detail?.draining || invitationHandoff) return;
    invitationHandoff = handoffInvitations([...sessions.values()].filter(s => !s.outgoing && !s.accepted && !s.accepting && s.type === 'file'))
      .catch(error => {
        reportAutomatic(error);
        for (const s of [...sessions.values()]) if (!s.outgoing && !s.accepted && !s.accepting) endSession(s,'无法交接邀请，请重新发送',true);
      }).finally(() => { invitationHandoff = null; });
  },{signal:uiAbort.signal});
  let lastAutomaticToast = { text: '', at: 0 }, messageConversation = '';
  let membersSignature = '';
  const expandedMembers = new Set();
  let markingRead = false;
  let pendingTitle;
  const liveDrafts = new Map(), draftSessionId = crypto.randomUUID();
  const presenceMessages = [];
  let draftRevision = 0, sharedDraft = null, draftSendTimer, draftRenderTimer, draftStartedAt = Date.now();
  let sendInFlight = false;
  const syncUi = { draft: null, draftEl: null, choices: new Map(), cards: new Map(), autoClose: new Map(), fileHandled: new Set(), fileStarting: new Set(), fileRates: new Map(), catalogCache: new Map() };
  let syncCatalogTimer = null;
  const textEncoder = new TextEncoder();
  const MESSAGE_FILE_LIMIT = 16 * 1024;
  function clearSharedDraft() {
    clearTimeout(draftSendTimer); draftSendTimer = null;
    const previous = sharedDraft; sharedDraft = null;
    if (previous && transport) void transport.action('draft', {conversationId:previous, text:'', draftId:draftSessionId, revision:++draftRevision}).catch(() => {});
  }
  function publishDraft() {
    clearTimeout(draftSendTimer); draftSendTimer = null;
    if (stopped || background || !online || !embeddedVisible || !$('share-draft').checked || !screenRecipients().length || !$('message').value.length || !selected || messageBytes() > MESSAGE_FILE_LIMIT) {clearSharedDraft(); return;}
    if (sharedDraft && sharedDraft !== selected) clearSharedDraft();
    sharedDraft = selected;
    void transport.action('draft', {conversationId:selected, text:$('message').value, draftId:draftSessionId, revision:++draftRevision}).catch(() => {});
  }
  function messageBytes() {
    return textEncoder.encode($('message').value).length;
  }
  function truncateMessageText(value) {
    let bytes = 0, end = 0;
    for (const char of value) {
      const size = textEncoder.encode(char).length;
      if (bytes + size > MESSAGE_FILE_LIMIT) break;
      bytes += size; end += char.length;
    }
    return value.slice(0, end);
  }
  let messageComposing = false, limitWarningShown = false;
  function enforceMessageLimit() {
    const input = $('message');
    if (textEncoder.encode(input.value).length <= MESSAGE_FILE_LIMIT) {
      limitWarningShown = false;
      return false;
    }
    const caret = input.selectionStart;
    input.value = truncateMessageText(input.value);
    const position = Math.min(caret, input.value.length);
    input.setSelectionRange(position, position);
    if (!limitWarningShown) {
      limitWarningShown = true;
      toast('单条消息不能超过 16 KiB，请使用「粘贴为文件」发送长文本。');
    }
    return true;
  }
  function updateSendButton() {
    const value = $('message').value;
    const size = textEncoder.encode(value).length;
    const counter = $('message-size');
    if (counter) {
      counter.textContent = `${size} B / 16 kB`;
      counter.classList.toggle('over-limit', size > MESSAGE_FILE_LIMIT);
    }
    $('send').disabled = !online || !selected || isLeftGroup() || sendInFlight || !value.trim();
  }
  function updateDraftPreview() {
    if (!$('message').value.length) {draftStartedAt = Date.now(); clearSharedDraft();}
    updateSendButton();
    if (!draftRenderTimer) draftRenderTimer = setTimeout(() => {draftRenderTimer = null; if (!stopped) renderMessages();}, 30);
    if ($('share-draft').checked && !draftSendTimer && $('message').value.length) draftSendTimer = setTimeout(publishDraft, 160);
  }
  await BjtuMarkdown.ready;
  const markdown = BjtuMarkdown.createChatParser();
  const draftHeartbeat = setInterval(() => {
    let removed = false;
    for (const [key,draft] of liveDrafts) if (draft.expiresAt <= Date.now()) {liveDrafts.delete(key); removed = true;}
    if (removed && !stopped) renderMessages();
    if (sharedDraft) publishDraft();
  }, 5000);
  BjtuMarkdown.bindCopy($('messages'), {onError: report});
  $('messages').addEventListener('scroll', () => {
    const list = $('messages');
    pinToBottom = messagesDistanceFromBottom(list) < BOTTOM_PIN_THRESHOLD;
    syncReadFollowJump();
  }, {passive:true});
  $('messages').addEventListener('load', stickMessagesToBottom, {capture:true, passive:true});
  $('messages').addEventListener('loadedmetadata', stickMessagesToBottom, {capture:true, passive:true});
  $('messages').addEventListener('scroll', syncReadFollowJump, {passive:true, capture:true});
  $('messages').addEventListener('wheel', event => {
    if (!event.ctrlKey && event.deltaY < 0) pinToBottom = false;
    interruptReadFollow();
  }, {passive:true});
  $('messages').addEventListener('touchmove', () => {
    pinToBottom = false;
    interruptReadFollow();
  }, {passive:true});
  $('messages').addEventListener('pointerdown', event => {
    const target = event.target;
    if (target === event.currentTarget
      || (target instanceof Element && target.matches('.message-text.message-text-collapsed'))) interruptReadFollow();
  }, {passive:true});
  $('messages').addEventListener('keydown', event => {
    if (['ArrowUp','PageUp','Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) pinToBottom = false;
    if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)) interruptReadFollow();
  });
  $('messages').addEventListener('click', handleReadPositionClick);
  window.addEventListener('resize', () => {
    stickMessagesToBottom();
    syncReadFollowJump();
  }, {passive:true, signal:uiAbort.signal});

  function messagesDistanceFromBottom(container = $('messages')) {
    return container.scrollHeight - container.clientHeight - container.scrollTop;
  }
  function stickMessagesToBottom() {
    if (!pinToBottom) return;
    const container = $('messages');
    if (container) container.scrollTop = container.scrollHeight;
  }
  function syncMessageResizeObserver(container) {
    if (typeof ResizeObserver === 'function') {
      messagesResizeObserver ??= new ResizeObserver(stickMessagesToBottom);
      messagesResizeObserver.observe(container);
      const current = new Set(container.children);
      for (const el of [...observedMessageCards]) {
        if (current.has(el)) continue;
        observedMessageCards.delete(el);
        messagesResizeObserver.unobserve(el);
      }
      for (const el of current) {
        if (observedMessageCards.has(el)) continue;
        observedMessageCards.add(el);
        messagesResizeObserver.observe(el);
      }
    }
    if (!messagesMutationObserver && typeof MutationObserver === 'function') {
      messagesMutationObserver = new MutationObserver(stickMessagesToBottom);
      messagesMutationObserver.observe(container, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true
      });
    }
  }

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = String(text);
    if (cls) el.className = cls;
    return el;
  }
  function button(text, callback, cls = 'secondary') {
    const el = node('button', text, cls);
    el.type = 'button';
    el.addEventListener('click', () => { Promise.resolve().then(callback).catch(report); });
    return el;
  }
  function listen(id, type, callback) {
    $(id).addEventListener(type, callback, { signal: uiAbort.signal });
  }
  function toast(text, ok = false) {
    if (stopped) return;
    globalThis.BjtuOptionsMessage?.show(String(text).slice(0, 240), ok);
  }
  function automaticToast(text) {
    const now = Date.now();
    if (text === lastAutomaticToast.text && now - lastAutomaticToast.at < 7000) return;
    lastAutomaticToast = { text, at: now };
    toast(text);
  }
  function report(error, automatic = false) {
    if (error?.name === 'AbortError') return;
    const show = automatic === true ? automaticToast : toast;
    show(error?.message || '操作未完成，请检查连接后重试。');
  }
  function reportAutomatic(error) { report(error, true); }
  function nameOf(id) {
    if (id === state.self.id) return state.self.nickname || state.self.ip || '我';
    const peer = state.peers.find((p) => p.id === id);
    return peer?.remark || peer?.nickname || peer?.ip || String(id || '未知用户').slice(0, 80);
  }
  function avatarOf(id) {
    if (id === state.self.id) return state.self.avatar || state.settings?.avatar || '';
    return state.peers.find((p) => p.id === id)?.avatar || '';
  }
  function authorAvatar(senderId) {
    const value = avatarOf(senderId);
    const picture = value && globalThis.BjtuChatroomAvatar?.image(value, '');
    if (!picture) return null;
    picture.classList.add('message-author-avatar');
    return picture;
  }
  function syncAuthorAvatar(header, senderId) {
    const existing = header.querySelector('.message-author-avatar');
    const value = avatarOf(senderId);
    if (!value) { existing?.remove(); return; }
    if (existing) { if (existing.getAttribute('src') !== value) existing.src = value; return; }
    const picture = authorAvatar(senderId);
    if (picture) header.prepend(picture);
  }
  function syncMessageAuthor(header, senderId) {
    syncAuthorAvatar(header, senderId);
    const name = header.querySelector('.message-author-name');
    if (name && name.textContent !== nameOf(senderId)) name.textContent = nameOf(senderId);
  }
  function safeName(value) { return String(value || '未命名文件').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/[. ]+$/, '').slice(0, 180) || '未命名文件'; }
  function uuid() { return crypto.randomUUID(); }
  function bytes(value) { return globalThis.BjtuFileSizeEmphasis?.formatBytes(value) || `${value} B`; }
  function currentRoom() { return state.rooms.find((r) => r.id === selected); }
  function isLeftGroup(id = selected) { return !!state.conversations?.[id]?.leftGroupName; }
  function recipients() {
    const ids = selected === 'public' ? state.peers.filter((p) => p.online).map((p) => p.id)
      : selected.startsWith('peer:') ? [selected.slice(5)] : (currentRoom()?.members || []);
    return [...new Set(ids)].filter((id) => id !== state.self.id && state.peers.some((p) => p.id === id && p.online && !p.blocked));
  }
  function fileRecipients(conversationId = selected) {
    if (!conversationId.startsWith('group:')) return recipients();
    const members = state.rooms.find(room => room.id === conversationId)?.members || [];
    if (!members.includes(state.self.id)) return [];
    return [...new Set(members)].filter(id => id !== state.self.id &&
      (!state.peers.some(peer => peer.id === id) || permitted(id)));
  }
  function screenRecipients() {
    return recipients().filter((id) => {
      const peer = state.peers.find((item) => item.id === id);
      return !!peer && !peer.background;
    });
  }
  function permitted(id) {
    const peer = state.peers.find((p) => p.id === id);
    const sharedGroup = state.rooms.some((room) => room.members?.includes(state.self.id) && room.members.includes(id));
    return !!peer && !peer.blocked && !peer.blockedByPeer && (!state.settings.requireFriend || peer.friend || sharedGroup);
  }
  function connectionStatus(ready) {
    online = ready;
    $('send').disabled = !ready;
    sidebar.setReady(ready);
    updateConversation();
    if (ready) { syncWindowVisibility(); void markConversationRead(); reconcileSyncFiles(); scheduleFileDrain(); }
  }
  async function action(name, args = {}) {
    if (!transport || !online) throw new Error('连接引擎尚未就绪，请稍后重新连接。');
    if (name === 'scan') backgroundMode?.resumeReconnect?.();
    const result = await transport.action(name, args);
    if (result?.ok === false || result?.error) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message || '操作被连接引擎拒绝。');
    return result;
  }
  async function mutate(name, args) {
    const result = await action(name, args);
    if (name === 'conversation-clear' || name === 'conversation-delete') {
      if (args.conversationId === 'public') presenceMessages.length = 0;
      clearLocalMedia(args.conversationId);
    }
    scheduleState();
    return result;
  }
  function bounded(items, max) { return Array.isArray(items) ? items.slice(-max) : []; }
  function mergeState(value) {
    if (!value || typeof value !== 'object') return;
    const previousMessages = state.messages;
    const source = value.state || value;
    if (source.historySync) state.historySync = source.historySync;
    if (Array.isArray(source.syncSessions)) state.syncSessions = bounded(source.syncSessions, 100)
      .filter(session => !cancellingSyncs.has(session.id));
    if (Number.isFinite(source.lastOfflineAt)) state.lastOfflineAt = source.lastOfflineAt;
    const previousViewers = broadcast?.viewers;
    for (const key of ['self', 'settings', 'conversations']) if (source[key]) state[key] = { ...source[key] };
    for (const [key, max] of Object.entries({ peers: LIMIT.peers, rooms: LIMIT.rooms, messages: LIMIT.messages, requests: LIMIT.requests })) {
      if (Array.isArray(source[key])) state[key] = bounded(source[key], max);
    }
    const retained = new Set(state.messages.map(m => m.id));
    for (const id of searchDetails.keys()) if (!retained.has(id)) searchDetails.delete(id);
    for (const message of previousMessages) if (!retained.has(message.id) && mediaMessages.has(message.id)) removeLocalMedia(mediaMessages.get(message.id));
    for (const s of [...sessions.values(), ...fileSendQueue.map(item => item.session)]) {
      if (isLeftGroup(s.conversationId) && !s.completed) endSession(s, '已退出群聊', true);
      else if (s.retryGroup && !state.rooms.some(r => r.id === s.conversationId && r.members.includes(s.peerId)))
        endSession(s, '对方已退出群聊', true);
      else if ((!s.retryGroup || state.peers.some(p => p.id === s.peerId)) && !permitted(s.peerId))
        endSession(s, '对方已被屏蔽或不符合好友策略', true);
    }
    if (broadcast && capture) {
      const {conversationId, messageId} = broadcast;
      const room = state.rooms.find(r => r.id === conversationId);
      if (conversationId !== 'public' && !room?.members.includes(state.self.id)) stopCapture();
      else {
        const viewers = new Set(state.peers.filter(p => broadcast.audience.has(p.id) && p.online && !p.background && permitted(p.id)
          && (!room || room.members.includes(p.id))).map(p => p.id));
        broadcast.viewers = viewers;
        for (const s of [...sessions.values()]) {
          if (s.outgoing && s.type === 'screen' && !viewers.has(s.peerId)) endSession(s, '对方暂时离开');
        }
        for (const peerId of viewers) {
          if (previousViewers.has(peerId)) continue;
          if (sessions.size >= LIMIT.sessions) { viewers.delete(peerId); continue; }
          const task = makeSession(uuid(), peerId, 'screen', true, {conversationId, messageId});
          showScreen(task, capture);
          void signal(task, 'invite', {media:'screen', conversationId, messageId})
            .catch(() => endSession(task, '共享邀请失败'));
        }
      }
    }
    if (Array.isArray(source.messages) && Array.isArray(source.rooms)) {
      try { restoreGroupFiles(); } catch (error) { reportAutomatic(error); }
    }
    renderState();
  }
  function scheduleState() {
    if (stopped) return;
    stateDirty = true;
    if (stateTimer || statePromise) return;
    stateTimer = setTimeout(() => { stateTimer = null; refreshState().catch(reportAutomatic); }, 200);
  }
  async function refreshState() {
    if (statePromise) { stateDirty = true; return statePromise; }
    if (!transport || stopped) return;
    stateDirty = false;
    const owner = transport;
    statePromise = (async () => {
      const result = await owner.state();
      if (stopped || owner !== transport) return;
      if (result?.ok === false || result?.error) throw new Error('无法读取聊天室状态。');
      mergeState(result);
      connectionStatus(true);
    })();
    try { await statePromise; } finally { statePromise = null; if (stateDirty) scheduleState(); }
  }
  async function attachTransport() {
    if (stopped) return;
    const next = globalThis.BjtuChatroomTransport;
    if (!next || typeof next.action !== 'function' || typeof next.state !== 'function' || typeof next.subscribe !== 'function') {
      connectionStatus(false);
      automaticToast('聊天室连接组件未加载，请重新打开聊天室。');
      return;
    }
    if (next !== transport) {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      endAllTransfers('连接引擎已切换', { preserveQueued: true });
      transport = next;
      await transport.ready;
      if (globalThis.BjtuChatroomLink && typeof transport.setLink === 'function') transport.setLink(globalThis.BjtuChatroomLink);
      const cleanup = transport.subscribe(onEvent);
      if (typeof cleanup === 'function') unsubscribe = cleanup;
    }
    try { await refreshState(); } catch (error) { connectionStatus(false); reportAutomatic(error); }
  }
  function onEvent(event) {
    if (stopped || !event) return;
    if (event.type === 'public-presence') {
      if (background) return;
      if (presenceMessages.length >= LIMIT.peers) presenceMessages.shift();
      presenceMessages.push(event.message);
      if (selected === 'public') renderMessages();
    } else if (event.type === 'draft') {
      if (background) return;
      const key = event.peerId+':'+event.conversationId, previous = liveDrafts.get(key);
      if (!event.text.length) {
        if (previous?.draftId === event.draftId) liveDrafts.delete(key);
      } else if (!previous || previous.draftId === event.draftId || event.createdAt >= previous.createdAt) {
        liveDrafts.delete(key);
        liveDrafts.set(key,{id:'draft:'+key, draft:true, senderId:event.peerId, text:event.text, conversationId:event.conversationId,
          draftId:event.draftId, createdAt:event.createdAt, expiresAt:Date.now()+15000});
        while (liveDrafts.size > 100) liveDrafts.delete(liveDrafts.keys().next().value);
      }
      renderMessages();
    } else if (event.type === 'message-received') {
      const key = event.peerId+':'+event.conversationId, previous = liveDrafts.get(key);
      if (previous && previous.createdAt <= event.createdAt) liveDrafts.delete(key);
      renderMessages();
    } else if (event.type === 'signal') {
      // Serialize per peer: description must be applied before subsequent ICE.
      const key = String(event.peerId);
      const prev = pendingSignals.get(key);
      if (pendingSignals.size >= LIMIT.peers && !prev) return;
      if ((prev?.count || 0) >= 128) return;
      const entry = { count: (prev?.count || 0) + 1 };
      entry.promise = (prev?.promise || Promise.resolve()).then(() => handleSignal(key, event.payload)).catch(reportAutomatic).finally(() => {
        if (pendingSignals.get(key) === entry) pendingSignals.delete(key);
      });
      pendingSignals.set(key, entry);
    } else if (event.type === 'error') {
      automaticToast('连接引擎报告错误，请检查连接状态。');
    } else if (event.type === 'disconnected') {
      connectionStatus(false);
      stopCapture();
      endAllTransfers('连接已断开', { preserveQueued: true });
    } else {
      if (event.state) mergeState(event.state);
      for (const s of [...sessions.values()]) {
        if (s.type === 'screen' && !state.peers.find(peer => peer.id === s.peerId)?.online) endSession(s, '对方已离线，共享已停止');
      }
      for (const [key,draft] of liveDrafts) {
        const p = state.peers.find(peer => peer.id === draft.senderId);
        const r = state.rooms.find(room => room.id === draft.conversationId);
        if (!p?.online || p.blocked || (draft.conversationId.startsWith('group:') && !r?.members.includes(draft.senderId))) liveDrafts.delete(key);
      }
      scheduleState();
    }
  }

  // Keyed region updates leave the composer, dialogs and unchanged cards alone.
  const reconcile = globalThis.BjtuChatroomReconcile;
  function renderState() {
    sidebar.render(); updateConversation(); renderMessages();
    renderSync();
    reconcileSyncFiles();
    retryPendingSyncInvites();
    scheduleFileDrain();
    void markConversationRead();
  }
  function syncPad(value) { return String(value).padStart(2, '0'); }
  function toLocalDateTimeInput(ms) {
    const date = new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now());
    return `${date.getFullYear()}-${syncPad(date.getMonth()+1)}-${syncPad(date.getDate())}T${syncPad(date.getHours())}:${syncPad(date.getMinutes())}`;
  }
  function formatSyncTime(ms) {
    if (ms === 0) return '全部聊天记录';
    const date = new Date(ms);
    if (!Number.isFinite(date.getTime())) return '未知时间';
    return `${date.getFullYear()}/${syncPad(date.getMonth()+1)}/${syncPad(date.getDate())} ${syncPad(date.getHours())}:${syncPad(date.getMinutes())}`;
  }
  function syncGroupActive() { return selected === 'public' || selected.startsWith('peer:') || !!currentRoom(); }
  function syncTargets() {
    if (selected.startsWith('peer:')) return recipients();
    if (selected === 'public') return state.peers.filter(p => p.id !== state.self.id && p.online && !p.blocked).map(p => p.id);
    const room = currentRoom();
    if (!room) return [];
    return room.members.filter(id => id !== state.self.id && state.peers.some(p => p.id === id && p.online && !p.blocked));
  }
  function openSyncDraft() {
    if (background || !syncGroupActive()) { toast('请选择要同步的会话。'); return; }
    if (!online) { toast('连接引擎尚未就绪，请稍后重试。'); return; }
    if (!syncTargets().length) { toast('当前会话没有在线成员。'); return; }
    if (!syncUi.draft || syncUi.draft.conversationId !== selected) {
      const targets = syncTargets();
      syncUi.draft = {
        conversationId: selected, since: toLocalDateTimeInput(state.lastOfflineAt || Date.now()),
        all: false, textSend: true, textReceive: true, fileSend: true, fileReceive: true,
        selected: new Set(targets), knownTargets: new Set(targets), targetsKey: targets.join(',')
      };
      syncUi.draftEl = null;
    }
    renderSync();
    const panel = $('history-sync-panel');
    (panel?.querySelector('input[type="datetime-local"]:not(:disabled)') || panel?.querySelector('button'))?.focus();
  }
  function refreshSyncDraftTargets(draft) {
    const targets = syncTargets();
    const key = targets.join(',');
    if (draft.targetsKey === key) return false;
    if (!(draft.selected instanceof Set)) draft.selected = new Set(targets);
    const known = draft.knownTargets instanceof Set ? draft.knownTargets : new Set(targets);
    for (const peerId of targets) if (!known.has(peerId)) draft.selected.add(peerId);
    draft.knownTargets = new Set(targets);
    draft.targetsKey = key;
    return true;
  }
  const cancellingSyncs = new Set();
  async function runSyncAction(name, args) {
    const cancel = name === 'history-sync-cancel';
    if (cancel) {
      cancellingSyncs.add(args.syncId);
      state.syncSessions = state.syncSessions.filter(session => session.id !== args.syncId);
      renderSync();
      reconcileSyncFiles();
    }
    let error = null;
    try { await action(name, args); }
    catch (failure) { error = failure; }
    finally { if (cancel) cancellingSyncs.delete(args.syncId); }
    try { await refreshState(); } catch (failure) { report(failure); }
    renderSync();
    if (error) {
      const text = error?.message || '';
      if (!/部分接收者未能送达|数据未送达|对方连接不可用/.test(text)) report(error);
    }
    return !error;
  }
  function syncCheckbox(labelText, checked, onChange) {
    const label = node('label', undefined, 'history-sync-check');
    const input = node('input'); input.type = 'checkbox'; input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    label.append(input, node('span', labelText));
    return label;
  }
  function syncChoiceHasAny(choice) {
    return !!(choice?.textSend || choice?.textReceive || choice?.fileSend || choice?.fileReceive);
  }
  function syncChoiceOf(value) {
    if (!value || typeof value !== 'object') return null;
    const hasNew = ['textSend','textReceive','fileSend','fileReceive'].some(key => typeof value[key] === 'boolean');
    if (hasNew) {
      if (!['textSend','textReceive','fileSend','fileReceive'].every(key => typeof value[key] === 'boolean')) return null;
      return {textSend:value.textSend, textReceive:value.textReceive, fileSend:value.fileSend, fileReceive:value.fileReceive};
    }
    if (typeof value.send !== 'boolean' || typeof value.receive !== 'boolean') return null;
    return {textSend:value.send, textReceive:value.receive, fileSend:false, fileReceive:false};
  }
  function syncChoicePayload(choice) {
    return {
      textSend: !!choice.textSend, textReceive: !!choice.textReceive,
      fileSend: !!choice.fileSend, fileReceive: !!choice.fileReceive,
      send: !!(choice.textSend || choice.fileSend), receive: !!(choice.textReceive || choice.fileReceive)
    };
  }
  function syncOptionGroups(choice, onChange) {
    const wrap = node('div', undefined, 'history-sync-option-groups');
    for (const [title, items] of [
      ['文本', [['textSend','发送'], ['textReceive','接收']]],
      ['文件', [['fileSend','发送'], ['fileReceive','接收']]]
    ]) {
      const group = node('div', undefined, 'history-sync-option-group');
      group.append(node('span', title, 'history-sync-option-title'));
      for (const [key, label] of items) {
        group.append(syncCheckbox(label, !!choice[key], checked => { choice[key] = checked; onChange(); }));
      }
      wrap.append(group);
    }
    return wrap;
  }
  function buildSyncDraftCard(draft) {
    const card = node('div', undefined, 'history-sync-card');
    card.dataset.conversationId = draft.conversationId;
    card.append(node('div', `同步「${state.conversations?.[draft.conversationId]?.remark || (draft.conversationId.startsWith('peer:') ? nameOf(draft.conversationId.slice(5)) : draft.conversationId === 'public' ? '公共群聊' : state.rooms.find(r => r.id === draft.conversationId)?.name || '群聊')}」的聊天记录`, 'history-sync-title'));
    const row = node('div', undefined, 'history-sync-row');
    const timeLabel = node('label', '同步起始时间');
    const timeInput = node('input'); timeInput.type = 'datetime-local'; timeInput.value = draft.since;
    timeInput.disabled = draft.all; timeInput.setAttribute('aria-label', '同步起始时间');
    timeInput.addEventListener('input', () => { draft.since = timeInput.value; });
    timeLabel.append(timeInput);
    const all = syncCheckbox('全部', draft.all, checked => {
      draft.all = checked; timeInput.disabled = checked;
    });
    row.append(timeLabel, all);
    const options = syncOptionGroups(draft, () => updateStart());
    const targets = syncTargets();
    const members = node('div', undefined, 'history-sync-row history-sync-targets');
    members.append(node('span', `同步成员（${targets.length}）`, 'muted'));
    if (!targets.length) members.append(node('span', '当前没有其他在线成员', 'muted'));
    for (const peerId of targets) {
      const checked = !(draft.selected instanceof Set) || draft.selected.has(peerId);
      members.append(syncCheckbox(nameOf(peerId), checked, on => {
        if (!(draft.selected instanceof Set)) draft.selected = new Set(targets);
        if (on) draft.selected.add(peerId); else draft.selected.delete(peerId);
        updateStart();
      }));
    }
    const hint = node('div', '默认从上次离线时间开始，也可选择「全部」。仅向勾选的在线成员发送同步申请。文件消息随聊天记录同步，只有发送方勾选文件发送、接收方勾选文件接收时才传输文件本身，否则可稍后「寻求」。', 'muted history-sync-hint');
    const actions = node('div', undefined, 'history-sync-actions');
    const start = button('发起同步', async () => {
      if (!syncChoiceHasAny(draft)) { toast('请至少勾选一项同步内容。'); return; }
      const peerIds = syncTargets().filter(id => !(draft.selected instanceof Set) || draft.selected.has(id));
      if (!peerIds.length) { toast('请至少选择一位在线成员。'); return; }
      let since = 0;
      if (!draft.all) {
        const parsed = new Date(draft.since).getTime();
        if (!Number.isFinite(parsed)) { toast('请选择有效的同步起始时间。'); return; }
        if (parsed > Date.now() + 60000) { toast('同步起始时间不能晚于当前时间。'); return; }
        since = parsed;
      }
      start.disabled = true;
      let error = null;
      try { await action('history-sync-start', { conversationId: draft.conversationId, since, ...syncChoicePayload(draft), peerIds }); }
      catch (failure) { error = failure; }
      try { await refreshState(); } catch (failure) { report(failure); }
      const started = (state.syncSessions || []).some(s => s.conversationId === draft.conversationId && s.role === 'initiator' && s.status !== 'done');
      if (started && syncUi.draft === draft) { syncUi.draft = null; syncUi.draftEl = null; }
      renderSync();
      if (error && started) toast('同步请求已创建，但未能送达全部在线成员。');
      else if (error) report(error);
      if (!started && start.isConnected) start.disabled = false;
    });
    const cancel = button('取消', () => {
      if (syncUi.draft === draft) { syncUi.draft = null; syncUi.draftEl = null; renderSync(); }
    }, 'secondary');
    const updateStart = () => {
      const selectedCount = syncTargets().filter(id => !(draft.selected instanceof Set) || draft.selected.has(id)).length;
      start.disabled = !syncChoiceHasAny(draft) || !selectedCount;
    };
    updateStart();
    actions.append(start, cancel);
    card.append(row, options, members, hint, actions);
    return card;
  }
  function syncChoiceFor(session) {
    let choice = syncUi.choices.get(session.id);
    if (!choice) {
      choice = { textSend: true, textReceive: true, fileSend: true, fileReceive: true };
      syncUi.choices.set(session.id, choice);
    }
    return choice;
  }
  function syncChoiceText(choice) {
    const parts = [
      choice?.textSend ? '文本发送' : '', choice?.textReceive ? '文本接收' : '',
      choice?.fileSend ? '文件发送' : '', choice?.fileReceive ? '文件接收' : ''
    ].filter(Boolean);
    if (parts.length) return parts.join('、');
    if (choice && typeof choice.send === 'boolean') {
      const legacy = [choice.send ? '发送' : '', choice.receive ? '接收' : ''].filter(Boolean);
      if (legacy.length) return legacy.join('、');
    }
    return '未选择同步内容';
  }
  function buildSyncPendingCard(session) {
    const card = node('div', undefined, 'history-sync-card');
    card.append(node('div', `「${nameOf(session.inviter)}」请求同步当前会话的聊天记录`, 'history-sync-title'));
    card.append(node('div', `同步起始时间：${formatSyncTime(session.since)}`, 'history-sync-row'));
    const choice = syncChoiceFor(session);
    const options = syncOptionGroups(choice, () => {});
    card.append(options, node('div', '文件消息随聊天记录同步，只有发送方勾选文件发送、接收方勾选文件接收时才传输文件本身，否则可稍后「寻求」。', 'muted history-sync-hint'));
    const actions = node('div', undefined, 'history-sync-actions');
    const accept = button('同步', async () => {
      if (!syncChoiceHasAny(choice)) { toast('请至少勾选一项同步内容。'); return; }
      accept.disabled = reject.disabled = true;
      await runSyncAction('history-sync-respond', { syncId: session.id, accept: true, ...syncChoicePayload(choice) });
      if (card.isConnected) accept.disabled = reject.disabled = false;
    });
    const reject = button('拒绝', async () => {
      accept.disabled = reject.disabled = true;
      await runSyncAction('history-sync-respond', { syncId: session.id, accept: false });
      if (card.isConnected) accept.disabled = reject.disabled = false;
    }, 'secondary');
    actions.append(accept, reject);
    card.append(actions);
    return card;
  }
  function buildSyncWaitingCard(session) {
    const card = node('div', undefined, 'history-sync-card');
    card.append(node('div', `已同意「${nameOf(session.inviter)}」的同步请求`, 'history-sync-title'));
    card.append(node('div', `同步起始时间：${formatSyncTime(session.since)} · ${syncChoiceText(session.choices)}`, 'history-sync-row'));
    card.append(node('div', '等待发起方开始同步…', 'muted history-sync-hint'));
    const actions = node('div', undefined, 'history-sync-actions');
    actions.append(button('取消同步', async () => {
      await runSyncAction('history-sync-cancel', { syncId: session.id });
    }, 'secondary'));
    card.append(actions);
    return card;
  }
  function buildSyncCollectingCard(session) {
    const card = node('div', undefined, 'history-sync-card');
    card.append(node('div', '已发送同步申请，正在等待成员回应', 'history-sync-title'));
    card.append(node('div', `同步起始时间：${formatSyncTime(session.since)} · 我的选择：${syncChoiceText(session.choices)}`, 'history-sync-row'));
    const list = node('div', undefined, 'history-sync-members');
    for (const peerId of session.invited || []) {
      const response = session.responses?.[peerId];
      const status = response ? (response.accept ? `已同意（${syncChoiceText(response)}）` : response.withdrawn ? '已取消同步' : '已拒绝') : '等待回应…';
      list.append(node('div', `「${nameOf(peerId)}」：${status}`));
    }
    card.append(list);
    const actions = node('div', undefined, 'history-sync-actions');
    actions.append(button('取消同步', async () => {
      await runSyncAction('history-sync-cancel', { syncId: session.id });
    }, 'secondary'));
    card.append(actions);
    return card;
  }
  function syncFileTaskText(task) {
    const status = task.status === 'done' ? '已完成' : task.status === 'failed' ? `失败${task.error ? `：${task.error}` : ''}`
      : task.status === 'skipped' ? '已跳过' : task.status === 'queued' ? '排队等待' : task.status === 'transferring' ? '传输中'
      : '等待传输';
    return task.direction === 'out' ? `文件发送给「${nameOf(task.peerId)}」：${task.name} · ${status}`
      : `接收「${nameOf(task.peerId)}」的文件：${task.name} · ${status}`;
  }
  function syncTaskRate(sessionId, task) {
    const key = `${sessionId}|${task.id}`;
    const now = performance.now();
    const done = Math.max(0, Math.min(task.size || 0, task.done || 0));
    let entry = syncUi.fileRates.get(key);
    if (!entry || done < entry.done || entry.done === 0 && done > 0) entry = {done, at:now, rate:0};
    else if (now - entry.at >= 250) {
      const rate = Math.max(0, (done - entry.done) * 1000 / (now - entry.at));
      entry.rate = entry.rate ? entry.rate * 0.45 + rate * 0.55 : rate;
      entry.done = done; entry.at = now;
    }
    syncUi.fileRates.set(key, entry);
    return task.status === 'transferring' ? entry.rate : 0;
  }
  function syncFileProgress(task, sessionId) {
    const wrap = node('div', undefined, 'history-sync-file');
    wrap.append(node('div', syncFileTaskText(task), 'history-sync-file-text'));
    const bar = node('progress'); bar.className = 'transfer-total-progress'; bar.max = task.size || 1;
    bar.value = task.size ? Math.max(0, Math.min(task.size, task.done || 0)) : (task.status === 'done' ? 1 : 0);
    wrap.append(bar);
    if (task.size) {
      const done = Math.max(0, Math.min(task.size, task.done || 0));
      const meta = node('div', undefined, 'muted history-sync-file-meta');
      meta.append(styledBytes(done), node('span', ' / ', 'file-size-separator'), styledBytes(task.size),
        document.createTextNode(` · ${Math.floor(done / task.size * 100)}%`));
      const rate = syncTaskRate(sessionId, task);
      if (task.status === 'transferring' && done < task.size) {
        meta.append(document.createTextNode(' · '), styledBytes(rate, '/s'));
        const seconds = rate > 0 ? Math.ceil((task.size - done) / rate) : null;
        meta.append(document.createTextNode(seconds === null ? ' · 剩余时间估算中…' : ` · 剩余 ${Math.floor(seconds / 60)}分${seconds % 60}秒`));
      }
      wrap.append(meta);
    }
    return wrap;
  }
  function buildSyncSyncingCard(session) {
    const card = node('div', undefined, 'history-sync-card');
    const choices = session.choices || {};
    card.append(node('div', session.role === 'initiator' ? '正在同步聊天记录（发起方）' : '正在同步聊天记录', 'history-sync-title'));
    card.append(node('div', `同步起始时间：${formatSyncTime(session.since)} · 我的选择：${syncChoiceText(choices)}`, 'history-sync-row'));
    const progress = node('div', undefined, 'history-sync-members');
    const outbound = session.outbound || {};
    if (session.role === 'initiator' && session.finalized !== true && Array.isArray(session.invited)) {
      const pending = session.invited.filter(peerId => !session.responses?.[peerId]);
      if (pending.length) {
        progress.append(node('div', `仍在等待回应：${pending.map(peerId => `「${nameOf(peerId)}」`).join('、')}`, 'muted'));
      }
    }
    if (choices.send) {
      if (choices.textSend) progress.append(node('div', outbound.pages ? `已发送本地文本记录：${outbound.pages} 页（${outbound.receivers} 名接收者）` : '已发送本地文本记录：无需发送的消息'));
      if (choices.fileSend) progress.append(node('div', '文件发送任务会逐个传输，完成或失败后同步才会结束。'));
    } else if (choices.fileSend) {
      progress.append(node('div', '文件发送任务会逐个传输，完成或失败后同步才会结束。'));
    }
    const tasks = Array.isArray(session.fileTasks) ? session.fileTasks : [];
    if (choices.fileSend || choices.fileReceive) {
      if (!tasks.length) progress.append(node('div', '当前没有需要传输的文件'));
      for (const task of tasks) progress.append(syncFileProgress(task, session.id));
    }
    const incoming = Object.entries(session.incoming || {});
    if (choices.receive) {
      if (!incoming.length) progress.append(node('div', '无需接收其他成员的文本消息'));
      for (const [peerId, entry] of incoming) {
        let text;
        if (entry.finished) text = `已接收「${nameOf(peerId)}」的消息${entry.total ? `（${entry.received}/${entry.total} 条）` : '（无新消息）'}`;
        else if (entry.pages !== null && entry.pages !== undefined) text = `正在接收「${nameOf(peerId)}」的消息：${entry.received}/${entry.total} 条（${entry.seen?.length || 0}/${entry.pages} 页）`;
        else text = `等待「${nameOf(peerId)}」发送消息…`;
        progress.append(node('div', text));
      }
    }
    card.append(progress);
    const actions = node('div', undefined, 'history-sync-actions');
    actions.append(button('取消同步', async () => {
      await runSyncAction('history-sync-cancel', { syncId: session.id });
    }, 'secondary'));
    card.append(actions);
    return card;
  }
  function scheduleSyncCardClose(session, closeButton) {
    let state = syncUi.autoClose.get(session.id);
    if (!state) {
      const completedAt = Number.isFinite(session.completedAt) ? session.completedAt : Date.now();
      state = { deadline: completedAt + 3000, timer: null, dismissed: false };
      syncUi.autoClose.set(session.id, state);
    }
    const tick = () => {
      if (syncUi.autoClose.get(session.id) !== state) return;
      const remaining = Math.max(0, state.deadline - Date.now());
      closeButton.textContent = remaining > 0 ? `关闭（${Math.ceil(remaining / 1000)}）` : '关闭';
      if (remaining > 0 || state.dismissed) return;
      state.dismissed = true;
      if (state.timer) { clearInterval(state.timer); state.timer = null; }
      void runSyncAction('history-sync-dismiss', { syncId: session.id }).finally(() => {
        if (syncUi.autoClose.get(session.id) === state) syncUi.autoClose.delete(session.id);
      });
    };
    tick();
    if (!state.dismissed && !state.timer) state.timer = setInterval(tick, 100);
  }
  function buildSyncDoneCard(session) {
    const card = node('div', undefined, 'history-sync-card');
    card.append(node('div', '聊天记录同步', 'history-sync-title'));
    card.append(node('div', session.outcome || '同步完成', 'history-sync-row'));
    const actions = node('div', undefined, 'history-sync-actions');
    const close = button('关闭', async () => {
      const state = syncUi.autoClose.get(session.id);
      if (state?.timer) clearInterval(state.timer);
      syncUi.autoClose.delete(session.id);
      await runSyncAction('history-sync-dismiss', { syncId: session.id });
    }, 'secondary');
    scheduleSyncCardClose(session, close);
    actions.append(close);
    card.append(actions);
    return card;
  }
  function syncSessionSignature(session) {
    if (session.status === 'pending') return [session.id, session.status, session.since, session.inviter].join('|');
    if (session.status === 'collecting') return [session.id, session.status, session.since, JSON.stringify(session.choices || {}), JSON.stringify(session.responses || {})].join('|');
    if (session.status === 'waiting') return [session.id, session.status, session.since, session.inviter].join('|');
    if (session.status === 'syncing') return [session.id, session.status, session.finalized === true, JSON.stringify(session.choices || {}), JSON.stringify(session.fileTasks || []), JSON.stringify(session.incoming || {}), JSON.stringify(session.outbound || {}), JSON.stringify(session.participants || []), JSON.stringify(session.responses || {})].join('|');
    return [session.id, session.status, session.outcome || '', session.completedAt || 0].join('|');
  }
  function buildSyncSessionCard(session) {
    if (session.status === 'pending' && session.role === 'invitee') return buildSyncPendingCard(session);
    if (session.status === 'collecting' && session.role === 'initiator') return buildSyncCollectingCard(session);
    if (session.status === 'waiting' && session.role === 'invitee') return buildSyncWaitingCard(session);
    if (session.status === 'syncing') return buildSyncSyncingCard(session);
    return buildSyncDoneCard(session);
  }
  function renderSync() {
    const panel = $('history-sync-panel');
    if (!panel) return;
    if (background || selected === 'llm' || !syncGroupActive()) {
      panel.hidden = true;
      if (panel.childNodes.length) panel.replaceChildren();
      return;
    }
    const children = [];
    if (syncUi.draft?.conversationId === selected) {
      const targetsChanged = refreshSyncDraftTargets(syncUi.draft);
      if (!syncUi.draftEl || syncUi.draftEl.dataset.conversationId !== selected || targetsChanged)
        syncUi.draftEl = buildSyncDraftCard(syncUi.draft);
      children.push(syncUi.draftEl);
    } else syncUi.draftEl = null;
    const sessions = (state.syncSessions || []).filter(s => s.conversationId === selected)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const active = new Set();
    for (const session of sessions) {
      active.add(session.id);
      const signature = syncSessionSignature(session);
      let entry = syncUi.cards.get(session.id);
      if (!entry || entry.signature !== signature || !entry.el.isConnected) {
        entry = { signature, el: buildSyncSessionCard(session) };
        syncUi.cards.set(session.id, entry);
      }
      children.push(entry.el);
    }
    for (const [id, entry] of [...syncUi.cards]) if (!active.has(id)) {
      entry.el.remove(); syncUi.cards.delete(id); syncUi.choices.delete(id);
    }
    for (const [id, state] of [...syncUi.autoClose]) if (!active.has(id)) {
      if (state.timer) clearInterval(state.timer);
      syncUi.autoClose.delete(id);
    }
    panel.hidden = !children.length;
    const same = panel.childNodes.length === children.length && children.every((el, index) => panel.childNodes[index] === el);
    if (!same) panel.replaceChildren(...children);
  }
  function syncFileTaskError(text) {
    return new Error(text);
  }
  function reportSyncFile(s, status, force = false, errorText = '') {
    if (!s?.syncId || !s?.syncTaskId) return Promise.resolve();
    const now = performance.now();
    if (!force) {
      if (s.syncReportedStatus === status) {
        if (!['queued','transferring'].includes(status) || now - (s.syncReportAt || 0) < 500) return Promise.resolve();
      } else if (s.syncReportedStatus && (s.syncReportAt || 0) && now - s.syncReportAt < 120) return Promise.resolve();
    }
    if (['done','failed','skipped'].includes(status) && s.syncReportFinal) return Promise.resolve();
    s.syncReportAt = now; s.syncReportedStatus = status;
    if (['done','failed','skipped'].includes(status)) s.syncReportFinal = true;
    const args = {syncId:s.syncId, taskId:s.syncTaskId, status, done:Math.max(0, s.done || 0)};
    if (errorText) args.error = String(errorText).slice(0, 120);
    return action('history-sync-file-state', args).catch(() => {});
  }
  function syncInviteBinding(peerId, payload, conversationId) {
    if (typeof payload.syncId !== 'string' || payload.syncId.length > 100 ||
        typeof payload.syncMessageId !== 'string' || payload.syncMessageId.length > 201) return null;
    const session = (state.syncSessions || []).find(item => item.id === payload.syncId && item.status === 'syncing' &&
      item.conversationId === conversationId);
    if (!session) return null;
    const participant = (session.participants || []).find(item => item.peerId === peerId);
    const self = (session.participants || []).find(item => item.peerId === state.self.id);
    if (!syncChoiceOf(participant)?.fileSend || !syncChoiceOf(self)?.fileReceive) return null;
    const task = (session.fileTasks || []).find(item => item.direction === 'in' && item.peerId === peerId &&
      item.messageId === payload.syncMessageId);
    if (!task || ['done','failed','skipped'].includes(task.status)) return null;
    const name = safeName(payload.name);
    const message = state.messages.find(item => item.id === payload.syncMessageId &&
      item.conversationId === conversationId && item.file && item.file.size === payload.size &&
      item.file.size === task.size && item.file.name === name);
    if (!message) return null;
    return {session, task, message};
  }
  function syncInviteConversation(peerId, raw) {
    return raw === 'public' ? 'public'
      : state.rooms.some(room => room.id === raw && room.members?.includes(peerId)) ? raw : `peer:${peerId}`;
  }
  function syncInviteQueued(peerId, payload) {
    return payload?.media === 'file' && typeof payload.syncId === 'string' && payload.syncId.length > 0 &&
      payload.syncId.length <= 100 && typeof payload.syncMessageId === 'string' && payload.syncMessageId.length <= 201 &&
      typeof payload.name === 'string' && Number.isSafeInteger(payload.size) && payload.size >= 0;
  }
  function queuePendingSyncInvite(peerId, payload) {
    const key = `${peerId}|${payload.sid}`;
    if (pendingSyncInvites.has(key)) return;
    const entry = { peerId, payload:{...payload}, timer:null, expiresAt:Date.now() + 15000 };
    const retry = () => {
      if (pendingSyncInvites.get(key) !== entry) return;
      if (Date.now() > entry.expiresAt) { clearInterval(entry.timer); pendingSyncInvites.delete(key); return; }
      const conversationId = syncInviteConversation(peerId, payload.conversationId);
      if (!syncInviteBinding(peerId, payload, conversationId) || sessions.has(payload.sid) ||
          closedSessions.has(payload.sid) || sessions.size >= LIMIT.sessions) return;
      clearInterval(entry.timer); pendingSyncInvites.delete(key);
      void handleSignal(peerId, entry.payload).catch(reportAutomatic);
    };
    entry.timer = setInterval(retry, 250);
    pendingSyncInvites.set(key, entry);
  }
  function retryPendingSyncInvites() {
    for (const [key, entry] of [...pendingSyncInvites]) {
      if (pendingSyncInvites.get(key) !== entry) continue;
      const { peerId, payload } = entry;
      const conversationId = syncInviteConversation(peerId, payload.conversationId);
      if (!syncInviteBinding(peerId, payload, conversationId) || sessions.has(payload.sid) ||
          closedSessions.has(payload.sid) || sessions.size >= LIMIT.sessions) continue;
      clearInterval(entry.timer); pendingSyncInvites.delete(key);
      void handleSignal(peerId, payload).catch(reportAutomatic);
    }
  }
  function transferBandwidthLoad() {
    let total = 0;
    for (const s of [...sessions.values(), ...fileSendQueue.map(item => item.session)]) {
      if (!s || s.ended || !s.startedAt) continue;
      total += Number.isFinite(s.rate) && s.rate > 0 ? s.rate : 0;
    }
    return Math.round(total);
  }
  async function syncSourceForMessage(message) {
    if (!message?.file) throw syncFileTaskError('同步消息中的文件元数据已不存在');
    const ref = message.fileHandleRef;
    if (typeof ref === 'string' && ref) {
      // A metadata-only message or a revoked handle is not ownership.
      const file = await globalThis.BjtuChatroomSettings.loadReceivedFile(ref, false);
      if (!file || file.size !== message.file.size) throw syncFileTaskError('本地文件不可读取或大小不一致');
      return file;
    }
    for (const s of [...sessions.values(), ...fileSendQueue.map(item => item.session)]) {
      if (!s || s.ended) continue;
      if (s.originalFile?.id !== message.id && s.messageId !== message.id && s.message?.id !== message.id) continue;
      const source = s.previewSource || s.file;
      if (source && source.size === message.file.size && typeof source.slice === 'function') return source;
    }
    throw syncFileTaskError('仅元数据，本地文件不可读取');
  }
  async function startSyncFileTask(session, task) {
    const key = `${session.id}|${task.id}`;
    const active = () => (state.syncSessions || []).some(item => item.id === session.id && item.status === 'syncing');
    let s = null;
    try {
      const message = state.messages.find(item => item.id === task.messageId && item.conversationId === session.conversationId &&
        item.file && item.file.size === task.size && item.file.name === task.name);
      if (!message) throw syncFileTaskError('同步消息中的文件元数据已不存在');
      // Sync files are automatic: never prompt once per file. Missing read
      // permission is reported as a failed task while remaining files proceed.
      const file = await syncSourceForMessage(message);
      if (!active()) return;
      s = makeSession(uuid(), task.peerId, 'file', true, {
        messageId: task.messageId, recipientsCount: 1, file, handle: null, name:safeName(message.file.name), size:file.size,
        conversationId: session.conversationId, originalFile: message, syncId: session.id, syncTaskId: task.id, suppressNotification: true
      }, true);
      const item = {session:s, invite:null, ready:false};
      s.queueItem = item; fileSendQueue.push(item);
      renderTransfer(s);
      item.invite = {media:'file', name:s.name, size:s.size, conversationId:session.conversationId, messageId:uuid(),
        syncId:session.id, syncTaskId:task.id, syncMessageId:task.messageId};
      item.ready = true;
      scheduleFileDrain();
    } catch (error) {
      if (s && !s.ended) endSession(s, error?.message || '同步文件发送未开始', true);
      if (active()) await action('history-sync-file-state', {syncId:session.id, taskId:task.id, done:0,
        status:'failed', error:String(error?.message || '无法发送同步文件').slice(0, 120)}).catch(() => {});
    } finally {
      syncUi.fileStarting.delete(key);
    }
  }
  function reconcileSyncFiles() {
    if (stopped || !online) return;
    const sessionsById = new Map((state.syncSessions || []).map(session => [session.id, session]));
    const active = new Map([...sessionsById.values()].filter(session => session.status === 'syncing').map(session => [session.id, session]));
    const live = new Set([...sessions.values(), ...fileSendQueue.map(item => item.session)]);
    for (const s of live) {
      if (!s.syncId || s.ended) continue;
      const session = sessionsById.get(s.syncId);
      // Completed transfers keep their normal completion/ack grace period even
      // after the sync card has finished and been dismissed.
      if (!session) { if (!s.completed) endSession(s, '同步已取消或结束'); continue; }
      if (session.status !== 'syncing' || !s.syncTaskId) continue;
      const task = (session.fileTasks || []).find(item => item.id === s.syncTaskId);
      const participant = (session.participants || []).find(item => item.peerId === s.peerId);
      if (!task || !participant) endSession(s, '同步成员已退出', true);
      else if (!s.completed && ['failed','skipped'].includes(task.status))
        endSession(s, task.error || (task.status === 'skipped' ? '同步文件已跳过' : '同步文件传输失败'));
    }
    for (const key of [...syncUi.fileHandled]) {
      const syncId = key.slice(0, key.indexOf('|'));
      if (!active.has(syncId)) { syncUi.fileHandled.delete(key); syncUi.fileStarting.delete(key); }
    }
    if (background && backgroundMode?.foregroundAttached) return;
    if (engineClient && !engineClient.mediaOwner) return;
    let needsCatalog = false;
    const selfId = state.self.id, now = Date.now();
    for (const session of active.values()) {
      const self = (session.participants || []).find(participant => participant.peerId === selfId);
      const selfChoice = syncChoiceOf(self);
      if (!selfChoice || (!selfChoice.fileSend && !selfChoice.fileReceive) ||
          !(session.participants || []).some(p => p.peerId !== selfId && !p.legacy)) {
        syncUi.catalogCache.delete(session.id);
        continue;
      }
      needsCatalog = true;
      const candidates = state.messages.filter(m => m.conversationId === session.conversationId &&
        m.file && !m.system && (m.createdAt || 0) >= session.since && m.id);
      const sig = candidates.map(m => `${m.id}:${m.fileHandleRef || ''}:${m.file?.size}:${m.file?.name}`).join('|');
      let entry = syncUi.catalogCache.get(session.id);
      if (!entry || entry.sig !== sig) {
        entry = {sig, files:null, checkedAt:0, busy:false, lastSentAt:0, lastLoad:null};
        syncUi.catalogCache.set(session.id, entry);
      }
      const load = transferBandwidthLoad();
      if (!entry.busy && (!entry.files || now - entry.checkedAt >= 5000)) {
        entry.busy = true;
        void (async () => {
          try {
            const results = await Promise.all(candidates.map(async message => {
              try {
                const file = await syncSourceForMessage(message);
                return file && file.size === message.file.size ? {id:message.id, name:message.file.name, size:message.file.size} : null;
              } catch { return null; }
            }));
            const current = (state.syncSessions || []).find(s => s.id === session.id);
            if (!current || current.status !== 'syncing' || syncUi.catalogCache.get(session.id) !== entry) return;
            const nextLoad = transferBandwidthLoad();
            entry.files = results.filter(Boolean); entry.checkedAt = Date.now();
            entry.lastSentAt = Date.now(); entry.lastLoad = nextLoad;
            await action('history-sync-file-catalog', {syncId:session.id, files:entry.files, load:nextLoad}).catch(() => {});
          } finally { entry.busy = false; }
        })();
      } else if (entry.files && !entry.busy && now - (entry.lastSentAt || 0) >= 1000 && load !== entry.lastLoad) {
        entry.lastSentAt = now; entry.lastLoad = load;
        void action('history-sync-file-catalog', {syncId:session.id, files:entry.files, load}).catch(() => {});
      }
    }
    for (const id of [...syncUi.catalogCache.keys()]) if (!active.has(id)) syncUi.catalogCache.delete(id);
    if (needsCatalog) {
      if (!syncCatalogTimer) syncCatalogTimer = setTimeout(() => { syncCatalogTimer = null; reconcileSyncFiles(); }, 1000);
    } else if (syncCatalogTimer) { clearTimeout(syncCatalogTimer); syncCatalogTimer = null; }
    for (const session of active.values()) {
      const self = (session.participants || []).find(participant => participant.peerId === state.self.id);
      if (!syncChoiceOf(self)?.fileSend) continue;
      for (const task of session.fileTasks || []) {
        if (task.direction !== 'out' || task.status !== 'pending') continue;
        const peer = (session.participants || []).find(participant => participant.peerId === task.peerId);
        if (!syncChoiceOf(peer)?.fileReceive) continue;
        const key = `${session.id}|${task.id}`;
        if (syncUi.fileHandled.has(key) || syncUi.fileStarting.has(key)) continue;
        syncUi.fileHandled.add(key); syncUi.fileStarting.add(key);
        void startSyncFileTask(session, task).catch(reportAutomatic);
      }
    }
  }
  function isChatroomActive() {
    if (background || stopped || !embeddedVisible || document.visibilityState !== 'visible') return false;
    if (document.hasFocus()) return true;
    if (embedded) { try { return parent.document.hasFocus(); } catch {} }
    return false;
  }
  function isChatroomForegroundOnline() {
    if (background) return false;
    const self = state.self;
    if (self && (self.foreground === true || self.foreground === false)) {
      return self.background !== true && self.foreground === true;
    }
    return isChatroomActive();
  }
  async function markConversationRead({interactive = false} = {}) {
    if (background || !isConversationVisible()) return;
    if(selected==='llm'){
      if(isChatroomActive())void chrome.runtime.sendMessage({type:'LLM_MARK_CHATROOM_READ'}).catch(()=>{});
      return;
    }
    const view = state.conversations?.[selected];
    let focused = document.hasFocus();
    if (embedded) { try { focused ||= parent.document.hasFocus(); } catch {} }
    if (stopped || markingRead || !online || !view?.unread || document.visibilityState !== 'visible' ||
        (!focused && !interactive) || (embedded && !embeddedVisible)) return;
    markingRead = true;
    const conversationId = selected;
    try {
      const result = await action('conversation-read', {conversationId,lastMessageId:view.lastMessageId});
      if (state.conversations[conversationId]?.lastMessageId === result.lastMessageId) {
        state.conversations[conversationId].unread = result.unread;
        sidebar.render();
      }
    }
    catch(error) { reportAutomatic(error); }
    finally { markingRead = false; scheduleState(); }
  }
  function chooseConversation(id, {interactive = false, focusComposer = true, openConversation = interactive && focusComposer} = {}) {
    if (id === 'llm' && !globalThis.__bjtuChatroomLlmAvailable) return;
    if (openConversation) document.body.classList.add('chatroom-conversation-open');
    if (id === selected) {
      if(id==='llm'){updateConversation();void markConversationRead({interactive});return;}
      if (interactive) {
        if (focusComposer && !isLeftGroup()) $('message').focus();
        void markConversationRead({interactive:true});
      }
      return;
    }
    clearSharedDraft(); $('share-draft').checked = false;
    stopReading();
    if (syncUi.draft) { syncUi.draft = null; syncUi.draftEl = null; }
    drafts.set(selected, $('message').value);
    scrollPositions.set(selected, {
      top: $('messages').scrollTop,
      pinned: pinToBottom
    });
    while (drafts.size > 100) drafts.delete(drafts.keys().next().value);
    while (scrollPositions.size > 100) scrollPositions.delete(scrollPositions.keys().next().value);
    selected = id;
    $('message').value = drafts.get(id) || '';
    draftStartedAt = Date.now();
    sidebar?.render();
    updateConversation(); renderMessages(); renderSync();
    if (focusComposer && selected!=='llm' && !isLeftGroup()) $('message').focus();
    void markConversationRead({interactive});
  }
  function isConversationVisible() {
    return !matchMedia('(max-width:760px), (orientation:portrait)').matches
      || document.body.classList.contains('chatroom-conversation-open');
  }
  function notifyLlmFrameReadRate() {
    const frame = $('chatroom-llm-frame');
    frame?.contentWindow?.postMessage({ type: 'BJTU_LLM_READ_RATE', readRate, readVoice }, location.origin);
  }
  function updateConversation() {
    syncFileOfferVisibility();
    const assistant=selected==='llm' && globalThis.__bjtuChatroomLlmAvailable;
    const panel=$('messages').closest('.conversation');
    panel.classList.toggle('llm-conversation',assistant);
    let frame=$('chatroom-llm-frame');
    if(assistant&&!frame){
      frame=document.createElement('iframe');frame.id='chatroom-llm-frame';frame.title='AI 助手';
      frame.src=chrome.runtime.getURL('modules/llm/chat.html?view=chatroom');panel.append(frame);
    }
    if(frame){
      frame.hidden=!assistant;
      const notify=()=>frame.contentWindow?.postMessage({type:'BJTU_LLM_VISIBILITY',visible:assistant && isConversationVisible() && embeddedVisible && document.visibilityState==='visible',selfName:nameOf(state.self.id),assistantName:state.conversations?.llm?.remark || 'AI 助手',readRate,readVoice},location.origin);
      frame.onload=notify;notify();
    }
    if (selected === 'llm') { $('sync-history').hidden = true; $('sync-history').disabled = true; }
    if(assistant) return;
    const room = currentRoom(), peerId = selected.startsWith('peer:') ? selected.slice(5) : null;
    const left = isLeftGroup();
    const groupSync = syncGroupActive();
    const hasOnlineTargets = syncTargets().length > 0;
    $('sync-history').hidden = !groupSync;
    $('sync-history').disabled = !online || !groupSync || !hasOnlineTargets;
    $('sync-history').title = groupSync ? (hasOnlineTargets ? '同步聊天记录' : '当前会话没有在线成员') : '';
    $('message-form').hidden = left;
    $('left-group-status').hidden = !left;
    $('share-draft-label').textContent = peerId ? '允许对方实时观看' : '允许他人实时观看';
    const screenTargets = screenRecipients();
    $('share-draft').disabled = !online || !selected || !screenTargets.length;
    if ($('share-draft').disabled && $('share-draft').checked) {
      $('share-draft').checked = false;
      clearSharedDraft();
    }
    const title = $('conversation-title');
    const displayName = !selected ? '' : peerId ? nameOf(peerId)
      : state.conversations?.[selected]?.remark || (selected === 'public' ? '公共群聊' : room?.name || state.conversations?.[selected]?.leftGroupName || '群聊已结束');
    if (title.dataset.conversationId !== selected || document.activeElement !== title) {
      title.value = pendingTitle?.id === selected ? pendingTitle.value : displayName;
      title.dataset.conversationId = selected; title.dataset.initialValue = title.value;
    }
    title.placeholder = '请选择会话'; title.disabled = !selected;
    const peer = state.peers.find(item => item.id === peerId);
    $('conversation-detail').hidden = !selected || !!peerId;
    $('block-peer').hidden = !peer; $('block-peer').textContent = peer?.blocked ? '取消拉黑' : '拉黑';
    $('delete-friend').hidden = !peer;
    $('delete-friend').textContent = peer?.friend ? '删除好友' : '加好友';
    $('mute-conversation').checked = state.conversations?.[selected]?.muted === true;
    $('mute-conversation').disabled = $('clear-history').disabled = !selected;
    updateSendButton();
    const ids = selected === 'public'
      ? [...(online ? [state.self.id] : []), ...state.peers.filter(p => p.online).map(p => p.id)]
      : peerId ? [] : room?.members || [];
    const presenceRank = globalThis.BjtuChatroomConversations.presenceRank;
    const members = [...new Set(ids)].filter(Boolean).map((id, index) => {
      const peer = state.peers.find(p => p.id === id);
      const name = nameOf(id);
      const self = id === state.self.id;
      const presence = self
        ? {online: online, background: state.self.background === true, foreground: state.self.foreground !== false,
          extensionPageOpen: state.self.extensionPageOpen === true, extensionPageForeground: state.self.extensionPageForeground !== false}
        : {online: !!peer?.online, background: !!peer?.background,
          foreground: !peer?.background && peer?.foreground !== false, extensionPageOpen: !!peer?.extensionPageOpen,
          extensionPageForeground: peer?.extensionPageForeground !== false};
      return {id, index, name:name === id ? room?.memberStates?.[id]?.invitation?.targetName || '离线成员' : name,
        ip:peer?.ip || '', avatar: self ? (state.self.avatar || state.settings?.avatar || '') : (peer?.avatar || ''), ...presence};
    }).sort((a, b) => presenceRank(a) - presenceRank(b) || a.index - b.index);
    const signature = JSON.stringify([selected, room?.ownerId, members]);
    if (signature !== membersSignature) {
      membersSignature = signature;
      $('conversation-members').replaceChildren(...members.map(member => {
        const el = button('', () => sidebar.editPerson(member.id), 'conversation-member');
        el.classList.toggle('group-owner',room?.ownerId === member.id);
        const picture = member.avatar && globalThis.BjtuChatroomAvatar?.image(member.avatar, '');
        if (picture) { picture.classList.add('conversation-member-avatar'); el.append(picture); }
        const presence = globalThis.BjtuChatroomConversations.presenceInfo(member);
        const dot = node('span', undefined, presence.className);
        dot.title = presence.label; dot.setAttribute('aria-hidden', 'true');
        el.append(dot, document.createTextNode(member.name));
        el.title = member.ip || member.name; el.dataset.peerId = member.id; return el;
      }));
      $('conversation-members').classList.toggle('expanded', expandedMembers.has(selected));
      requestAnimationFrame(updateMembersToggle);
    }
    $('invite-group').hidden = $('leave-group').hidden = !room;
    $('rename-group').hidden = !room || room.ownerId !== state.self.id;
    // Only the primary foreground window owns media connections; additional
    // windows render the same conversation without competing for invitations.
    const mediaAllowed = !engineClient || engineClient.mediaOwner;
    $('pick-file').disabled = $('paste-message-file').disabled = !mediaAllowed || !online || !fileRecipients().length;
    $('share-screen').hidden = !!capture;
    $('stop-screen').hidden = !capture;
    $('share-screen').disabled = !mediaAllowed || !online || !screenTargets.length || !!capture || sharingPending;
    $('share-screen').title = !mediaAllowed ? '另一个聊天室窗口正在使用媒体传输。'
      : !screenTargets.length && recipients().length
      ? '对方当前仅后台在线，无法共享屏幕。' : '共享屏幕';
  }
  function updateMembersToggle() {
    const row = $('conversation-members'), toggle = $('conversation-members-toggle'), expanded = expandedMembers.has(selected);
    toggle.hidden = !expanded && row.scrollWidth <= row.clientWidth + 1;
    toggle.textContent = expanded ? '收起成员' : '展开成员';
    toggle.setAttribute('aria-expanded', String(expanded));
  }
  function messageHeader(senderId, createdAt) {
    const date = new Date(createdAt);
    const el = node('div', undefined, 'muted message-author');
    const picture = authorAvatar(senderId);
    if (picture) el.append(picture);
    const name = node('strong', nameOf(senderId), 'message-author-name');
    name.tabIndex = 0; name.setAttribute('role', 'button');
    name.title = senderId === state.self.id ? '修改昵称' : '修改备注及联系人操作';
    el.append(name, node('span', ' · ', 'author-divider'), BjtuDateTime.set(node('span'), Number.isFinite(date.getTime()) ? date : ''));
    el.dataset.senderId = senderId;
    return el;
  }
  function setupMessageCollapse(content, options) {
    globalThis.BjtuMessageCollapse.setup(content, options);
  }
  function addMessageCopyButton(card, getText) {
    const copy = globalThis.BjtuMarkdown.createCopyButton(getText, undefined, { title: '复制消息原文', onError: report });
    const readControl = node('div', undefined, 'bjtu-message-read-control');
    const read = node('button', '朗读', 'bjtu-message-read-btn');
    read.type = 'button'; read.title = '朗读消息';
    read.dataset.readMessageId = card.dataset.messageId || '';
    read.setAttribute('aria-pressed', 'false');
    read.addEventListener('click', () => {
      const messageId = read.dataset.readMessageId;
      if (!messageId) return;
      if (reader.active && reader.messageId === messageId) stopReading();
      else startReading(messageId);
    });
    const rate = node('button', formatReadRate(), 'bjtu-message-read-rate-btn');
    rate.type = 'button';
    rate.title = `朗读倍速与音色：${formatReadRate()}（点击调整）`;
    rate.setAttribute('aria-label', `朗读设置，倍速 ${formatReadRate()}`);
    rate.setAttribute('aria-haspopup', 'dialog');
    rate.setAttribute('aria-expanded', 'false');
    rate.addEventListener('click', event => { event.stopPropagation(); toggleReadRatePopover(rate); });
    readControl.append(read, rate);
    card.classList.add('has-copy');
    card.append(copy, readControl);
  }
  const readHighlightSupported = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const READ_RATE_MIN = 0.5, READ_RATE_MAX = 3, READ_RATE_STEP = 0.05;
  let readRate = 1;
  let readVoice = '';
  function normalizeReadRate(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 1;
    return Math.min(READ_RATE_MAX, Math.max(READ_RATE_MIN, Math.round(number * 100) / 100));
  }
  function formatReadRate(value = readRate) {
    return `${Number(Number(value).toFixed(2))}×`;
  }
  function availableReadVoices() {
    const synth = globalThis.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') return [];
    try { return [...synth.getVoices()].filter(Boolean); } catch { return []; }
  }
  function readVoiceKey(voice) {
    return String(voice?.voiceURI || voice?.name || '');
  }
  function selectedReadVoice() {
    if (!readVoice) return null;
    return availableReadVoices().find((voice) => readVoiceKey(voice) === readVoice) || null;
  }
  const readRateUi = { popover: null, slider: null, value: null, anchor: null, voiceSelect: null };
  function populateReadVoiceSelect(select) {
    if (!(select instanceof HTMLSelectElement)) return;
    const voices = availableReadVoices();
    const seen = new Set();
    const options = [new Option('自动（按语言）', '')];
    if (readVoice && !voices.some((voice) => readVoiceKey(voice) === readVoice)) {
      options.push(new Option('已保存的音色（当前不可用）', readVoice));
    }
    const sorted = voices.slice().sort((left, right) => (
      String(left.lang || '').localeCompare(String(right.lang || ''))
      || String(left.name || '').localeCompare(String(right.name || ''))
    ));
    for (const voice of sorted) {
      const key = readVoiceKey(voice);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const label = `${voice.name || key}${voice.lang ? ` (${voice.lang})` : ''}${voice.default ? ' · 默认' : ''}`;
      options.push(new Option(label, key));
    }
    select.replaceChildren(...options);
    select.value = readVoice && options.some((option) => option.value === readVoice) ? readVoice : '';
  }
  function updateReadRateLabels() {
    const label = formatReadRate();
    for (const btn of document.querySelectorAll('.bjtu-message-read-rate-btn')) {
      if (btn.textContent !== label) btn.textContent = label;
      btn.title = `朗读倍速与音色：${label}（点击调整）`;
      btn.setAttribute('aria-label', `朗读设置，倍速 ${label}`);
    }
    if (readRateUi.slider) readRateUi.slider.value = String(readRate);
    if (readRateUi.value) readRateUi.value.textContent = label;
  }
  function ensureReadRatePopover() {
    if (readRateUi.popover?.isConnected) return readRateUi.popover;
    const popover = node('div', undefined, 'bjtu-read-rate-popover');
    popover.hidden = true;
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '朗读设置');
    const title = node('span', '朗读倍速', 'bjtu-read-rate-title');
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'bjtu-read-rate-slider';
    slider.min = String(READ_RATE_MIN);
    slider.max = String(READ_RATE_MAX);
    slider.step = String(READ_RATE_STEP);
    slider.value = String(readRate);
    slider.setAttribute('aria-label', '朗读倍速');
    const value = node('output', formatReadRate(), 'bjtu-read-rate-value');
    slider.addEventListener('input', () => setReadRate(slider.value));
    const voiceRow = node('label', undefined, 'bjtu-read-voice-row');
    voiceRow.append(node('span', '音色', 'bjtu-read-rate-title'));
    const voiceSelect = document.createElement('select');
    voiceSelect.className = 'bjtu-read-voice-select';
    voiceSelect.setAttribute('aria-label', '朗读音色');
    populateReadVoiceSelect(voiceSelect);
    voiceSelect.addEventListener('change', () => setReadVoice(voiceSelect.value));
    voiceRow.append(voiceSelect);
    const rateRow = node('div', undefined, 'bjtu-read-rate-row');
    rateRow.append(title, slider, value);
    popover.append(rateRow, voiceRow);
    document.body.append(popover);
    readRateUi.popover = popover;
    readRateUi.slider = slider;
    readRateUi.value = value;
    readRateUi.voiceSelect = voiceSelect;
    const synth = globalThis.speechSynthesis;
    if (synth && typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', () => {
        if (readRateUi.voiceSelect?.isConnected) populateReadVoiceSelect(readRateUi.voiceSelect);
      }, { once: false });
    }
    return popover;
  }
  function positionReadRatePopover() {
    const pop = readRateUi.popover, anchor = readRateUi.anchor;
    if (!pop || pop.hidden) return;
    if (!anchor?.isConnected) { closeReadRatePopover(); return; }
    const rect = anchor.getBoundingClientRect();
    const width = pop.offsetWidth, height = pop.offsetHeight;
    let left = rect.left;
    let top = rect.bottom + 4;
    if (top + height > window.innerHeight - 4) top = rect.top - height - 4;
    if (top < 4) top = Math.max(4, Math.min(window.innerHeight - height - 4, rect.bottom + 4));
    left = Math.max(4, Math.min(window.innerWidth - width - 4, left));
    pop.style.left = `${left}px`; pop.style.top = `${Math.max(4, top)}px`;
  }
  function closeReadRatePopover() {
    if (!readRateUi.popover) return;
    readRateUi.popover.hidden = true;
    if (readRateUi.anchor?.getAttribute('aria-expanded') === 'true') readRateUi.anchor.setAttribute('aria-expanded', 'false');
    readRateUi.anchor = null;
  }
  function toggleReadRatePopover(anchor) {
    if (readRateUi.popover && !readRateUi.popover.hidden && readRateUi.anchor === anchor) { closeReadRatePopover(); return; }
    const pop = ensureReadRatePopover();
    if (readRateUi.anchor) readRateUi.anchor.setAttribute('aria-expanded', 'false');
    readRateUi.anchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    readRateUi.slider.value = String(readRate);
    readRateUi.value.textContent = formatReadRate();
    if (readRateUi.voiceSelect) populateReadVoiceSelect(readRateUi.voiceSelect);
    pop.hidden = false;
    positionReadRatePopover();
  }
  function setReadRate(value, { persist = true, notify = true } = {}) {
    const next = normalizeReadRate(value);
    const changed = next !== readRate;
    readRate = next;
    updateReadRateLabels();
    if (persist) void chrome.storage.local.set({ chatroomReadRate: readRate });
    if (notify) notifyLlmFrameReadRate();
    if (changed) applyReadRateChange();
  }
  function setReadVoice(value, { persist = true, notify = true } = {}) {
    const next = String(value || '');
    const changed = next !== readVoice;
    readVoice = next;
    if (readRateUi.voiceSelect) populateReadVoiceSelect(readRateUi.voiceSelect);
    if (persist) void chrome.storage.local.set({ chatroomReadVoice: readVoice });
    if (notify) notifyLlmFrameReadRate();
    if (changed) applyReadRateChange();
  }
  const reader = {
    token: 0, active: false, followPaused: false, conversationId: '', messageIds: [], index: 0, messageId: null,
    startOffset: 0, ranges: [], segments: [], chunks: [], chunkIndex: 0, utterance: null, utteranceVoiceKey: '', speakTimer: null
  };
  let readFollowJumpBtn = null;
  const readScrollFrames = new Map();
  function messageCardById(messageId) {
    const cached = messageNodes.get(messageId)?.el;
    if (cached?.isConnected && cached.dataset.messageId === messageId) return cached;
    return [...$('messages').querySelectorAll('article.message-part[data-message-id]')].find(el => el.dataset.messageId === messageId) || null;
  }
  function clearReadHighlight() {
    if (readHighlightSupported) CSS.highlights.delete(READ_HIGHLIGHT_NAME);
  }
  function cancelReadScroll() {
    for (const frame of readScrollFrames.values()) cancelAnimationFrame(frame);
    readScrollFrames.clear();
  }
  function readRangeRect(ranges) {
    for (const range of ranges || []) {
      try {
        for (const rect of range.getClientRects()) {
          if (rect.width > 0 && rect.height > 0) return rect;
        }
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rect;
      } catch {}
    }
    return null;
  }
  function readCollapsedContainer(ranges) {
    const card = reader.messageId ? messageCardById(reader.messageId) : null;
    const collapsed = card?.querySelector('.message-text.bjtu-markdown.message-text-collapsed');
    if (!(collapsed instanceof HTMLElement)) return null;
    if (Array.isArray(ranges) && ranges.length && !ranges.some(range => {
      try { return collapsed.contains(range.startContainer) || collapsed.contains(range.endContainer); } catch { return false; }
    })) return null;
    return collapsed;
  }
  function readRangeIsBelow(outer, collapsed, rect) {
    if (!rect || !(outer instanceof HTMLElement)) return false;
    const view = outer.getBoundingClientRect();
    if (collapsed) {
      const box = collapsed.getBoundingClientRect();
      if (box.top >= view.bottom - 1) return true;
      if (box.bottom <= view.top + 1) return false;
      const top = Math.max(view.top, box.top), bottom = Math.min(view.bottom, box.bottom);
      return rect.top >= bottom - 1 && rect.bottom > top + 1;
    }
    return rect.top >= view.bottom - 1;
  }
  function ensureReadFollowJumpButton() {
    if (readFollowJumpBtn?.isConnected) return readFollowJumpBtn;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bjtu-read-follow-jump';
    btn.hidden = true;
    btn.textContent = '正在朗读\n点击跳转';
    btn.title = '跳转到当前朗读位置并继续自动跟随';
    btn.setAttribute('aria-label', '正在朗读，点击跳转到当前朗读位置');
    btn.addEventListener('click', resumeReadFollow);
    document.body.append(btn);
    readFollowJumpBtn = btn;
    return btn;
  }
  function syncReadFollowJump() {
    if (!reader.active || !reader.followPaused) {
      if (readFollowJumpBtn) readFollowJumpBtn.hidden = true;
      return;
    }
    const outer = $('messages');
    if (!(outer instanceof HTMLElement)) return;
    const btn = ensureReadFollowJumpButton();
    btn.hidden = false;
    const view = outer.getBoundingClientRect();
    const gap = 10;
    const vw = globalThis.innerWidth || document.documentElement.clientWidth || 0;
    const vh = globalThis.innerHeight || document.documentElement.clientHeight || 0;
    btn.style.right = `${Math.max(8, vw - view.right + gap)}px`;
    btn.style.left = 'auto';
    if (readRangeIsBelow(outer, readCollapsedContainer(reader.ranges), readRangeRect(reader.ranges))) {
      btn.style.top = 'auto';
      btn.style.bottom = `${Math.max(8, vh - view.bottom + gap)}px`;
      btn.dataset.placement = 'bottom';
    } else {
      btn.style.bottom = 'auto';
      btn.style.top = `${Math.max(8, view.top + gap)}px`;
      btn.dataset.placement = 'top';
    }
  }
  function resumeReadFollow() {
    if (!reader.active) return;
    reader.followPaused = false;
    syncReadFollowJump();
    if (reader.ranges?.length) followReadRange(reader.ranges);
  }
  function interruptReadFollow() {
    if (!reader.active) return;
    reader.followPaused = true;
    cancelReadScroll();
    syncReadFollowJump();
  }
  function scrollReadTo(container, top) {
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    const target = Math.max(0, Math.min(max, top));
    const start = container.scrollTop;
    const previous = readScrollFrames.get(container);
    if (previous) { cancelAnimationFrame(previous); readScrollFrames.delete(container); }
    if (Math.abs(target - start) < 1) return;
    if (typeof requestAnimationFrame !== 'function') { container.scrollTop = target; return; }
    const token = reader.token, started = performance.now(), duration = 180;
    const step = now => {
      if (token !== reader.token || !reader.active || reader.followPaused) { readScrollFrames.delete(container); return; }
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      container.scrollTop = start + (target - start) * eased;
      if (progress < 1) readScrollFrames.set(container, requestAnimationFrame(step));
      else { readScrollFrames.delete(container); container.scrollTop = target; }
    };
    readScrollFrames.set(container, requestAnimationFrame(step));
  }
  function followReadRect(container, rect) {
    if (!(container instanceof HTMLElement) || !rect) return;
    const view = container.getBoundingClientRect();
    if (view.height <= 0) return;
    const topMargin = Math.max(16, Math.min(64, view.height * 0.16));
    const bottomMargin = Math.max(28, Math.min(88, view.height * 0.24));
    let delta = 0;
    if (rect.bottom > view.bottom - bottomMargin) delta = rect.bottom - (view.top + view.height * 0.62);
    else if (rect.top < view.top + topMargin) delta = rect.top - (view.top + view.height * 0.36);
    else return;
    scrollReadTo(container, container.scrollTop + delta);
  }
  function followReadBox(container, box) {
    if (!(container instanceof HTMLElement) || !box) return;
    const view = container.getBoundingClientRect();
    if (view.height <= 0 || box.height <= 0) return;
    const margin = Math.min(12, Math.max(4, view.height * 0.06));
    let delta = 0;
    if (box.height <= view.height - margin * 2) {
      if (box.top < view.top + margin) delta = box.top - (view.top + margin);
      else if (box.bottom > view.bottom - margin) delta = box.bottom - (view.bottom - margin);
    } else if (box.top < view.top + margin || box.top > view.top + view.height * 0.4) {
      delta = box.top - (view.top + margin);
    }
    if (delta) scrollReadTo(container, container.scrollTop + delta);
  }
  function followReadRange(ranges) {
    if (!reader.active) return;
    if (reader.followPaused) { syncReadFollowJump(); return; }
    const container = $('messages');
    if (!container) return;
    const rect = readRangeRect(ranges);
    if (!rect) return;
    const collapsed = readCollapsedContainer(ranges);
    if (collapsed) {
      followReadBox(container, collapsed.getBoundingClientRect());
      followReadRect(collapsed, rect);
      return;
    }
    followReadRect(container, rect);
  }
  function syncReadButtons() {
    if (readRateUi.anchor && !readRateUi.anchor.isConnected) closeReadRatePopover();
    updateReadRateLabels();
    for (const btn of $('messages').querySelectorAll('[data-read-message-id]')) {
      const active = reader.active && btn.dataset.readMessageId === reader.messageId;
      const label = active ? '停止' : '朗读';
      if (btn.textContent !== label) btn.textContent = label;
      btn.title = active ? '停止朗读' : `朗读消息（倍速 ${formatReadRate()}）`;
      btn.setAttribute('aria-pressed', String(active));
    }
    for (const card of $('messages').querySelectorAll('article.message-part.is-reading')) {
      if (!reader.active || card.dataset.messageId !== reader.messageId) card.classList.remove('is-reading');
    }
    if (reader.active && reader.messageId) messageCardById(reader.messageId)?.classList.add('is-reading');
  }
  function extractReadContent(card) {
    const root = card?.querySelector('.message-text');
    if (!root) return null;
    const segments = [];
    let text = '';
    const blockTag = /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H1|H2|H3|H4|H5|H6|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
    const skip = el => el.hidden || el.matches('.bjtu-md-codeblock-toolbar, .katex-html, .katex-mathml, script, style, .message-expand');
    const addBreak = () => {
      if (!text.length || /\s$/.test(text)) return;
      segments.push({ start: text.length, end: text.length + 1, node: null });
      text += '\n';
    };
    const walk = node => {
      if (node.nodeType === 3) {
        const value = node.data;
        if (!value) return;
        segments.push({ start: text.length, end: text.length + value.length, node, startOffset: 0, endOffset: value.length });
        text += value;
        return;
      }
      if (node.nodeType !== 1 || skip(node)) return;
      if (node.matches('.katex')) {
        const source = (node.querySelector('.katex-mathml annotation')?.textContent || '').trim();
        if (source) {
          if (text.length && !/\s$/.test(text)) addBreak();
          const start = text.length;
          text += source;
          segments.push({ start, end: text.length, node: null, el: node.querySelector('.katex-html') || node });
          addBreak();
        }
        return;
      }
      if (node.tagName === 'BR') { addBreak(); return; }
      const block = node !== root && blockTag.test(node.tagName);
      if (block) addBreak();
      for (const child of node.childNodes) walk(child);
      if (block) addBreak();
    };
    walk(root);
    return { root, text, segments };
  }
  function readOffsetFromPoint(root, content, x, y) {
    if (!(root instanceof HTMLElement) || !content?.text) return null;
    let point = null;
    try {
      if (typeof document.caretPositionFromPoint === 'function') {
        const position = document.caretPositionFromPoint(x, y);
        if (position?.offsetNode) point = { node: position.offsetNode, offset: position.offset };
      }
      if (!point && typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(x, y);
        if (range) point = { node: range.startContainer, offset: range.startOffset };
      }
    } catch {}
    if (!point?.node || !root.contains(point.node)) return null;
    if (point.node.nodeType === 3) {
      for (const segment of content.segments || []) {
        if (segment.node !== point.node) continue;
        const from = segment.startOffset || 0;
        const to = segment.endOffset ?? point.node.data.length;
        const local = Math.max(from, Math.min(to, Number(point.offset) || 0));
        return segment.start + local - from;
      }
    }
    for (const segment of content.segments || []) {
      if (!segment.el?.isConnected || !segment.el.contains(point.node)) continue;
      return segment.start;
    }
    return null;
  }
  function readStartPosition(chunks, text, offset) {
    if (!chunks.length) return { chunkIndex: 0, resumeOffset: 0 };
    const length = String(text || '').length;
    let index = Number(offset);
    if (!Number.isFinite(index) || length <= 0) index = 0;
    else index = Math.max(0, Math.min(length - 1, Math.floor(index)));
    while (index < length && /\s/.test(text[index])) index++;
    if (index >= length) {
      index = Math.max(0, length - 1);
      while (index > 0 && /\s/.test(text[index])) index--;
    }
    let chunkIndex = chunks.findIndex(chunk => chunk.end > index);
    if (chunkIndex < 0) chunkIndex = chunks.length - 1;
    const chunk = chunks[chunkIndex];
    const resumeOffset = Math.max(0, Math.min(chunk.text.length, index - chunk.start));
    return { chunkIndex, resumeOffset };
  }
  function isReadTextInteractive(target, root) {
    const found = target.closest('button, a, input, textarea, select, option, summary, label, audio, video, iframe, object, embed, img, svg, canvas, [role="button"], [role="link"], [contenteditable="true"], .bjtu-md-codeblock-toolbar, .message-expand, .bjtu-message-copy-btn, .bjtu-message-read-btn');
    return !!(found && root.contains(found));
  }
  function handleReadPositionClick(event) {
    if (!reader.active || event.button !== 0 || event.defaultPrevented
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const root = target.closest('.message-text');
    const card = root?.closest('article.message-part[data-message-id]');
    if (!(root instanceof HTMLElement) || !(card instanceof HTMLElement)) return;
    const messageId = card.dataset.messageId;
    const message = state.messages.find(m => m.id === messageId);
    if (!message || message.conversationId !== selected || message.system || message.draft
      || message.media || message.file || message.senderId === state.self.id) return;
    if (isReadTextInteractive(target, root)) return;
    const selection = globalThis.getSelection?.();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    const content = extractReadContent(card);
    if (!content?.text.trim()) return;
    const offset = readOffsetFromPoint(content.root, content, event.clientX, event.clientY);
    if (offset == null) return;
    startReading(messageId, offset);
  }
  function splitReadChunks(text) {
    const chunks = [], max = 180;
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + max);
      if (end < text.length) {
        const window = text.slice(start, end);
        let cut = -1;
        for (let i = window.length - 1; i > 0; i--) {
          if (/[。！？!?；;\n]/.test(window[i])) { cut = i + 1; break; }
        }
        if (cut < 0) for (let i = window.length - 1; i > 0; i--) {
          if (/[.,，、\s]/.test(window[i])) { cut = i + 1; break; }
        }
        if (cut > 0) end = start + cut;
      }
      if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
      if (end <= start) end = Math.min(text.length, start + 1);
      const value = text.slice(start, end);
      if (value.trim()) chunks.push({ start, end, text: value, resumeOffset: 0 });
      start = end;
      while (start < text.length && /\s/.test(text[start])) start++;
    }
    return chunks;
  }
  function readSpeechLang(text) {
    if (/[\u3040-\u30ff]/.test(text)) return 'ja-JP';
    if (/[\uac00-\ud7af]/.test(text)) return 'ko-KR';
    if (/[\u3400-\u9fff]/.test(text)) return 'zh-CN';
    return 'en-US';
  }
  function setReadHighlight(start, end) {
    const ranges = [];
    for (const segment of reader.segments || []) {
      if (segment.end <= start || segment.start >= end) continue;
      try {
        if (segment.node?.isConnected) {
          const range = document.createRange();
          const from = Math.max(segment.startOffset || 0, start - segment.start);
          const to = Math.min(segment.endOffset ?? segment.node.data.length, end - segment.start);
          if (to <= from) continue;
          range.setStart(segment.node, from); range.setEnd(segment.node, to); ranges.push(range);
        } else if (segment.el?.isConnected) {
          const range = document.createRange(); range.selectNodeContents(segment.el); ranges.push(range);
        }
      } catch {}
    }
    if (readHighlightSupported) {
      if (ranges.length) CSS.highlights.set(READ_HIGHLIGHT_NAME, new Highlight(...ranges));
      else CSS.highlights.delete(READ_HIGHLIGHT_NAME);
    }
    return ranges;
  }
  function finishReading() {
    reader.active = false; reader.followPaused = false; reader.messageId = null; reader.startOffset = 0; reader.ranges = []; reader.segments = []; reader.chunks = [];
    reader.chunkIndex = 0; reader.utterance = null; reader.utteranceVoiceKey = ''; reader.messageIds = []; reader.index = 0;
    reader.token++;
    if (reader.speakTimer) { clearTimeout(reader.speakTimer); reader.speakTimer = null; }
    cancelReadScroll();
    clearReadHighlight(); syncReadButtons(); syncReadFollowJump();
  }
  function stopReading() {
    if (reader.speakTimer) { clearTimeout(reader.speakTimer); reader.speakTimer = null; }
    reader.token++;
    reader.active = false; reader.followPaused = false; reader.messageId = null; reader.startOffset = 0; reader.ranges = []; reader.segments = []; reader.chunks = [];
    reader.chunkIndex = 0; reader.utterance = null; reader.utteranceVoiceKey = ''; reader.messageIds = []; reader.index = 0;
    cancelReadScroll();
    try { globalThis.speechSynthesis?.cancel?.(); } catch {}
    clearReadHighlight(); syncReadButtons(); syncReadFollowJump();
  }
  function applyReadRateChange() {
    if (!reader.active || !reader.utterance) return;
    const desiredVoice = selectedReadVoice();
    const desiredVoiceKey = desiredVoice ? readVoiceKey(desiredVoice) : '';
    if (reader.utterance.rate === readRate && reader.utteranceVoiceKey === desiredVoiceKey) return;
    const token = reader.token;
    try { globalThis.speechSynthesis?.cancel?.(); } catch {}
    reader.utterance = null; reader.utteranceVoiceKey = '';
    if (reader.speakTimer) { clearTimeout(reader.speakTimer); reader.speakTimer = null; }
    reader.speakTimer = setTimeout(() => { reader.speakTimer = null; speakReadChunk(token); }, 30);
  }
  function speakNextReadMessage(token) {
    if (token !== reader.token) return;
    clearReadHighlight();
    while (reader.index < reader.messageIds.length) {
      const messageId = reader.messageIds[reader.index++];
      const card = messageCardById(messageId);
      if (!card) continue;
      const content = extractReadContent(card);
      if (!content?.text.trim()) continue;
      const chunks = splitReadChunks(content.text);
      if (!chunks.length) continue;
      let chunkIndex = 0;
      if (reader.startOffset > 0) {
        const position = readStartPosition(chunks, content.text, reader.startOffset);
        chunkIndex = position.chunkIndex;
        chunks[chunkIndex].resumeOffset = position.resumeOffset;
      }
      reader.startOffset = 0;
      reader.messageId = messageId; reader.segments = content.segments; reader.chunks = chunks; reader.chunkIndex = chunkIndex;
      syncReadButtons(); speakReadChunk(token);
      return;
    }
    stopReading();
  }
  function speakReadChunk(token) {
    if (token !== reader.token) return;
    const chunk = reader.chunks[reader.chunkIndex];
    if (!chunk) { speakNextReadMessage(token); return; }
    const synth = globalThis.speechSynthesis;
    if (!synth || typeof globalThis.SpeechSynthesisUtterance !== 'function') { stopReading(); return; }
    const base = Math.max(0, Math.min(chunk.text.length, chunk.resumeOffset || 0));
    const remaining = chunk.text.slice(base);
    if (!remaining.trim()) {
      reader.utterance = null; reader.utteranceVoiceKey = ''; reader.chunkIndex++;
      if (reader.chunkIndex < reader.chunks.length) speakReadChunk(token);
      else speakNextReadMessage(token);
      return;
    }
    const utterance = new globalThis.SpeechSynthesisUtterance(remaining);
    const voice = selectedReadVoice();
    const voiceKey = voice ? readVoiceKey(voice) : '';
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || readSpeechLang(remaining);
    } else {
      utterance.lang = readSpeechLang(remaining);
    }
    utterance.rate = readRate;
    reader.utterance = utterance;
    reader.utteranceVoiceKey = voiceKey;
    const initialRanges = setReadHighlight(chunk.start + base, chunk.end);
    reader.ranges = initialRanges;
    followReadRange(initialRanges);
    utterance.onboundary = event => {
      if (token !== reader.token || reader.utterance !== utterance) return;
      const index = Number(event?.charIndex);
      if (!Number.isFinite(index) || index < 0 || index >= remaining.length) return;
      chunk.resumeOffset = base + index;
      let length = Number(event?.charLength);
      if (!Number.isFinite(length) || length <= 0) {
        const rest = remaining.slice(index);
        const cjk = /^[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(rest);
        if (event?.name === 'sentence') {
          const stop = rest.search(/[。！？!?；;.\n]/);
          length = stop >= 0 ? stop + 1 : rest.length;
        } else {
          const match = cjk ? /^[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/.exec(rest) : /^[\p{L}\p{N}_'-]+/u.exec(rest);
          length = match ? match[0].length : 1;
        }
      }
      const ranges = setReadHighlight(chunk.start + base + index, chunk.start + base + index + Math.max(1, length));
      reader.ranges = ranges;
      followReadRange(ranges);
    };
    utterance.onend = () => {
      if (token !== reader.token || reader.utterance !== utterance) return;
      reader.utterance = null; reader.utteranceVoiceKey = ''; reader.chunkIndex++;
      if (reader.chunkIndex < reader.chunks.length) speakReadChunk(token);
      else speakNextReadMessage(token);
    };
    utterance.onerror = event => {
      if (token !== reader.token || reader.utterance !== utterance) return;
      if (event?.error === 'interrupted' || event?.error === 'canceled') return;
      toast('朗读失败：' + (event?.error || '浏览器语音服务不可用'));
      stopReading();
    };
    try { synth.speak(utterance); }
    catch (error) { toast('无法开始朗读：' + (error?.message || '浏览器语音服务不可用')); stopReading(); }
  }
  function startReading(messageId, startOffset = 0) {
    const synth = globalThis.speechSynthesis;
    if (!synth || typeof globalThis.SpeechSynthesisUtterance !== 'function') { toast('当前浏览器不支持语音朗读。'); return; }
    const conversationId = selected;
    const list = state.messages
      .filter(m => m.conversationId === conversationId && !m.system && !m.draft && !m.media && !m.file && m.senderId !== state.self.id)
      .slice().sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const startIndex = list.findIndex(m => m.id === messageId);
    if (startIndex < 0) { toast('消息内容已更新，请重试。'); return; }
    stopReading();
    const token = reader.token;
    const offset = Number(startOffset);
    reader.active = true; reader.followPaused = false; reader.conversationId = conversationId;
    reader.messageIds = list.slice(startIndex).map(m => m.id);
    reader.index = 0; reader.messageId = null; reader.ranges = [];
    reader.startOffset = Number.isFinite(offset) && offset > 0 ? offset : 0;
    syncReadFollowJump();
    // Chrome drops a speak() issued in the same turn as cancel().
    reader.speakTimer = setTimeout(() => { reader.speakTimer = null; speakNextReadMessage(token); }, 30);
    syncReadButtons();
  }
  function messagePlacement(container) {
    let previous, group, lastPart, sender;
    return (message, el) => {
      const id = message.system || message.draft ? null : message.senderId;
      if (!id || sender !== id) {
        sender = id;
        lastPart = null;
        group = null;
        if (id) {
          const parent = el.parentElement;
          group = parent?.classList.contains('message-group') && parent.firstElementChild === el
            ? parent : node('div', undefined, 'message message-group' + (id === state.self.id ? ' mine' : ''));
        }
        const card = group || el;
        const expected = previous ? previous.nextSibling : container.firstChild;
        if (card !== expected) container.insertBefore(card, expected);
        previous = card;
      }
      if (!group) return;
      el.classList.replace('message', 'message-part');
      const expected = lastPart ? lastPart.nextSibling : group.firstChild;
      if (el !== expected) group.insertBefore(el, expected);
      lastPart = el;
    };
  }
  function renderMessages() {
    if(selected==='llm')return;
    const savedMessages = new Map(state.messages.filter(m => m.file && m.fileHandleRef).map(m => [m.id, m]));
    for (const [id, task] of savedPreviews) {
      if (task.conversationId !== selected || savedMessages.get(id)?.fileHandleRef !== task.message.fileHandleRef) {
        releaseResources(task); savedPreviews.delete(id);
      }
    }
    for (const message of mediaMessages.values()) {
      if (message.archived && message.type === 'file' && !message.card.querySelector('.file-seek') &&
          [...message.sessions.values()].every(s => !s.outgoing && !s.saved)) {
        addFileSeek(message.card, state.messages.find(m => m.id === message.id && !m.fileHandleRef));
      }
      // After receiving, use the durable file record on re-entry, just as a
      // foreground page attached to the background engine does.
      if (!background && !message.sessions.values().next().value?.outgoing && savedMessages.has(message.id) &&
          (message.conversationId !== selected || !message.preview) &&
          [...message.sessions.values()].every(task => task.ended)) {
        for (const task of message.sessions.values()) releaseResources(task);
        mediaMessages.delete(message.id);
        const index = transferHistory.indexOf(message);
        if (index >= 0) transferHistory.splice(index,1);
        continue;
      }
      if (message.conversationId !== selected) for (const task of message.sessions.values()) releasePreview(task);
      else for (const task of message.sessions.values()) if (task.outgoing && task.previewSource && !message.preview) void previewFile(task, task.previewSource).catch(reportAutomatic);
      const header = message.card.querySelector(':scope > .message-author');
      if (header) syncMessageAuthor(header, message.senderId);
    }
    const container = $('messages'), changed = messageConversation !== selected;
    const savedPosition = changed ? scrollPositions.get(selected) : null;
    const followBottom = changed ? (savedPosition?.pinned ?? true) : pinToBottom;
    const oldTop = container.scrollTop, oldHeight = container.scrollHeight;
    const anchor = !followBottom && !changed
      ? [...messageNodes.values()].find((v) => v.el.offsetTop >= container.offsetTop + oldTop)
      : null;
    const anchorOffset = anchor ? anchor.el.getBoundingClientRect().top : 0;
    if (changed) { container.replaceChildren(); messageNodes.clear(); messageConversation = selected; }
    const items = [...state.messages.filter(message => !mediaMessages.has(message.id)).map(message => ({...message, displayName: nameOf(message.senderId)})), ...[...mediaMessages.values()].map(s => ({
      id: s.id, conversationId: s.conversationId, senderId: s.senderId, createdAt: s.createdAt, media: true
    })), ...(selected === 'public' ? presenceMessages : []), ...liveDrafts.values(), ...(!isLeftGroup() && $('draft-preview').checked && $('message').value.length ? [{id:'draft:self',draft:true,senderId:state.self.id,text:$('message').value,conversationId:selected,createdAt:draftStartedAt}] : [])]
      .filter((m) => m.conversationId === selected).sort((a,b) => Number(!!a.draft)-Number(!!b.draft) || a.createdAt-b.createdAt);
    container.querySelector('[data-empty-message]')?.remove();
    reconcile(container, messageNodes, items, (m) => m.id, (message) => {
      // Persisted media summaries survive reloads, but live cards do not.
      const liveMedia = mediaMessages.get(message.id);
      if (liveMedia) return liveMedia.card;
      const el = node('article', undefined, `message${message.senderId === state.self.id ? ' mine' : ''}`);
      el.dataset.messageId = message.id;
      if (message.draft) {
        el.classList.add('message-draft'); el.dataset.draft = 'true';
        el.append(node('div',message.senderId === state.self.id ? '预览 · 未发送' : '正在输入 · 未发送','message-draft-label'));
      }
      const content = node('div', undefined, 'message-text bjtu-markdown');
      if (message.system) {
        el.classList.remove('mine'); el.classList.add('system');
        content.textContent = message.text.replace(/[。.]$/u,''); el.append(content);
      } else {
        if (message.file) content.append(document.createTextNode(message.file.name + ' · '), styledBytes(message.file.size));
        else content.innerHTML = markdown.parse(String(message.text || '').slice(0, 16384));
        el.append(messageHeader(message.senderId, message.createdAt), content);
        if (!background && !message.draft && !message.file && message.senderId !== state.self.id) {
          globalThis.BjtuChatroomCodeExecution.bind(content, {senderName:nameOf(message.senderId),senderId:message.senderId,messageId:message.id});
        }
        if (!message.draft && !message.file) requestAnimationFrame(() => setupMessageCollapse(content));
      }
      if (message.file && message.fileHandleRef) {
        restoreSavedFilePreview(el, message);
      } else if (message.file) addFileSeek(el, message);
      if (!message.system && !message.draft && !message.media && !message.file && message.senderId !== state.self.id) {
        addMessageCopyButton(el, () => String(message.text || ''));
      }
      if (message.senderId === state.self.id && message.delivery) {
        const deliveries = Object.entries(message.delivery);
        if (!message.conversationId.startsWith('peer:') && deliveries.length && deliveries.some(([, value]) => value.status !== 'delivered')) {
          const details = node('details', undefined, 'message-delivery-details');
          details.append(node('summary', `送达详情 · ${deliveries.filter(([, value]) => value.status === 'delivered').length}/${deliveries.length}`));
          const labels = {delivered:'已送达',sending:'等待送达确认',queued:'等待重试',rejected:'已拒绝',withdrawn:'已撤回'};
          for (const [peerId, value] of deliveries) {
            const peer = state.peers.find(item => item.id === peerId);
            details.append(node('div', `${peer?.remark || peer?.nickname || peer?.ip || peerId}：${labels[value.status] || value.status}${value.error ? ' · ' + value.error : ''}`));
          }
          el.append(details);
        }
        const status = {queued:'等待连接恢复后自动重试…',sending:'正在发送…',rejected:'发送被拒绝',withdrawn:'已取消未送达的发送'}[message.status];
        if (status) {
          const errors = [...new Set(Object.values(message.delivery).map(value => value.error).filter(Boolean))];
          el.append(node('div', [status,...errors].join(' · ').slice(0,500), `message-delivery-status${message.status === 'rejected' ? ' error' : ''}`));
        }
        if (['queued','sending','rejected'].includes(message.status)) {
          el.classList.add('has-delivery-actions');
          const actions = node('div', undefined, 'message-delivery-actions');
          for (const [name,label] of [['retry','重试'],['withdraw','撤回']]) {
            const control = button(label, async () => {
              control.disabled = true;
              try { await mutate(name,{messageId:message.id}); await refreshState(); }
              finally { control.disabled = false; }
            });
            control.disabled = name === 'retry' && message.status === 'sending'; actions.append(control);
          }
          el.append(actions);
        }
      }
      return el;
    }, messagePlacement(container));
    container.querySelectorAll(':scope > .message-group:empty').forEach(group => group.remove());
    for (const {el} of messageNodes.values()) {
      const header = el.querySelector(':scope > .message-author');
      if (header?.dataset.senderId) syncMessageAuthor(header, header.dataset.senderId);
    }
    if (!items.length) { const empty = node('article', undefined, 'message system'); empty.dataset.emptyMessage = ''; empty.append(node('div', '还没有消息，打个招呼吧', 'message-text bjtu-markdown')); container.append(empty); }
    syncMessageResizeObserver(container);
    if (changed) container.scrollTop = followBottom
      ? container.scrollHeight
      : (savedPosition?.top ?? container.scrollHeight);
    else if (followBottom) container.scrollTop = container.scrollHeight;
    else if (anchor?.el.isConnected) container.scrollTop = oldTop + anchor.el.getBoundingClientRect().top - anchorOffset;
    else container.scrollTop = Math.max(0, oldTop + container.scrollHeight - oldHeight);
    pinToBottom = messagesDistanceFromBottom(container) < BOTTOM_PIN_THRESHOLD;
    syncReadButtons();
  }
  function addFileSeek(card, message) {
    if (!message?.file || (!message.proof && !message.conversationId.startsWith('peer:'))) return;
    card.append(button('寻求', () => seekFile(message, card), 'secondary file-seek'));
    if (searchDetails.has(message.id)) card.append(searchDetails.get(message.id));
  }
  function restoreSavedFilePreview(card, message) {
    if (background) return;
    let task = savedPreviews.get(message.id);
    if (task) {
      task.card = card;
      if (task.preview) card.append(task.preview);
      if (task.status) card.append(task.status);
      if (task.failed) addFileSeek(card, message);
      return;
    }
    task = {name:message.file.name, conversationId:message.conversationId, card,
      message:{id:message.id, fileHandleRef:message.fileHandleRef, privateFile:message.privateFile}, downloadPath:String(message.downloadPath || ''),
      status:node('p','正在读取文件…','muted saved-file-status')};
    savedPreviews.set(message.id, task); card.append(task.status);
    const load = async (requestPermission = false) => {
      task.failed = false;
      task.card.querySelector('.file-seek')?.remove();
      task.status.replaceChildren(document.createTextNode('正在读取文件…'));
      try {
        const file = await globalThis.BjtuChatroomSettings.loadReceivedFile(message.fileHandleRef, requestPermission);
        if (savedPreviews.get(message.id) !== task || stopped || selected !== task.conversationId) return;
        await previewFile(task, file);
        task.status.remove(); task.status = null;
      } catch (error) {
        if (savedPreviews.get(message.id) !== task || stopped) return;
        task.status.textContent = error.message;
        if (error.code === 'FILE_PERMISSION_REQUIRED') {
          const authorize = node('a','授权读取文件'); authorize.href = '#';
          authorize.addEventListener('click',event => { event.preventDefault(); void load(true); });
          task.status.append(document.createTextNode(' '),authorize);
        }
        task.failed = true;
        addFileSeek(task.card, message);
      }
    };
    void load();
  }
  // Each file/screen has its own PC and unpredictable session id.
  async function handoffInvitations(tasks) {
    if (!tasks.length) return;
    await navigator.locks.request('bjtuca-chatroom-pending-invitations',async () => {
      const {chatroomPendingInvitations:stored = []} = await chrome.storage.local.get('chatroomPendingInvitations');
      const pending = new Map(stored.filter(item => Date.now()-item.createdAt < 120000).map(item => [item.peerId+':'+item.sid,item]));
      for (const s of tasks) if (!s.ended && !s.accepted && !s.accepting) pending.set(s.peerId+':'+s.id,{
        peerId:s.peerId,sid:s.id,messageId:s.messageId,name:s.name,size:s.size,conversationId:s.conversationId,createdAt:s.createdAt,
        suppressNotification:s.waitingDecision || s.suppressNotification
      });
      await chrome.storage.local.set({chatroomPendingInvitations:[...pending.values()].slice(-LIMIT.sessions)});
    });
    for (const s of tasks) if (!s.ended && !s.accepted && !s.accepting) endSession(s,'等待在聊天室中接收');
  }
  async function restoreInvitations() {
    const pending = await navigator.locks.request('bjtuca-chatroom-pending-invitations',async () => {
      const {chatroomPendingInvitations:items = []} = await chrome.storage.local.get('chatroomPendingInvitations');
      if (items.length) await chrome.storage.local.set({chatroomPendingInvitations:[]});
      return items;
    });
    for (const item of pending.slice(-LIMIT.sessions)) {
      if (!/^[a-f0-9]{64}$/.test(item.peerId) || typeof item.sid !== 'string' || item.sid.length > 100 ||
          typeof item.messageId !== 'string' || item.messageId.length > 100 || !Number.isSafeInteger(item.size) || item.size < 0 ||
          !Number.isFinite(item.createdAt) || Date.now()-item.createdAt > 120000 || !permitted(item.peerId)) continue;
      const conversationId = item.conversationId === 'public' || state.rooms.some(room => room.id === item.conversationId && room.members.includes(item.peerId))
        ? item.conversationId : `peer:${item.peerId}`;
      const s = makeSession(item.sid,item.peerId,'file',false,{messageId:item.messageId,name:safeName(item.name),size:item.size,conversationId,createdAt:item.createdAt,
        suppressNotification:item.suppressNotification === true});
      touch(s,Math.max(1,120000-(Date.now()-item.createdAt))); showInvitation(s);
    }
  }
  function signal(s, kind, extra = {}) {
    return action('signal', { peerId: s.peerId, directOnly: s.fileDirectOnly === true && kind.startsWith('relay-'),
      payload: { protocol: PROTOCOL, sid: s.id, kind, ...extra } });
  }
  function touch(s, timeout = 120000) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => endSession(s, '等待超时，连接已释放', true), timeout);
  }
  function makeSession(id, peerId, type, outgoing, meta = {}, deferred = false) {
    if (sessions.has(id)) return sessions.get(id);
    if (!deferred && sessions.size >= LIMIT.sessions) throw new Error('同时最多 8 个文件 / 屏幕会话，请先结束部分会话。');
    const s = { id, peerId, type, outgoing, status: deferred ? '排队等待发送' : 'invited', done: 0, candidates: [], chain: Promise.resolve(),
      messageId: id, createdAt: Date.now(), conversationId: outgoing ? selected : `peer:${peerId}`, senderId: outgoing ? state.self.id : peerId, ...meta };
    if (deferred) s.queued = true;
    else { sessions.set(id, s); touch(s); }
    return s;
  }
  function endAllTransfers(reason, { preserveQueued = false } = {}) {
    const transfers = new Set([...sessions.values(), ...fileSendQueue.map(item => item.session)]);
    for (const s of transfers) {
      if (preserveQueued && s.queued && s.retryGroup && !s.ended) continue;
      endSession(s, reason);
    }
  }
  // Only queued recipients survive reload. Never persist file bytes or replay
  // an invitation that was already handed off to the transport.
  function pendingFiles() {
    const key = 'chatroomPendingFiles:' + state.self.id;
    let records;
    try {
      records = JSON.parse(localStorage.getItem(key) || '{}');
      if (!records || typeof records !== 'object' || Array.isArray(records)) return null;
    } catch { return null; }
    return {records, save() {
      try {
        if (Object.keys(records).length) localStorage.setItem(key, JSON.stringify(records));
        else localStorage.removeItem(key);
        return true;
      } catch (error) { reportAutomatic(error); return false; }
    }};
  }
  function takePendingFile(s) {
    if (!s.pendingId) return true;
    const store = pendingFiles();
    if (!store) return false;
    const {records, save} = store;
    const entry = records[s.pendingId];
    if (!Array.isArray(entry?.peers) || !entry.peers.includes(s.peerId)) return false;
    entry.peers = entry.peers.filter(id => id !== s.peerId);
    if (!entry.peers.length) delete records[s.pendingId];
    return save();
  }
  function rememberGroupFiles(tasks) {
    const first = tasks[0];
    if (!first?.retryGroup || !first.message.fileHandleRef) return;
    const store = pendingFiles();
    if (!store) return;
    const {records, save} = store;
    const id = first.message.id;
    if (!Array.isArray(records[id]?.peers)) records[id] = {peers:[], modified:first.file.lastModified};
    const entry = records[id];
    for (const s of tasks) {
      if (!entry.peers.includes(s.peerId)) entry.peers.push(s.peerId);
    }
    if (save()) for (const s of tasks) s.pendingId = id;
  }
  async function readPendingFile(s, authorize = false) {
    const file = await BjtuChatroomSettings.loadReceivedFile(s.message.fileHandleRef, authorize);
    if (file.size !== s.size || safeName(file.name) !== s.name || file.lastModified !== (s.modified ?? s.file?.lastModified))
      throw new Error('本地文件已修改，请重新发送');
    return file;
  }
  function pendingTasks(message) {
    return [...message.sessions.values()].filter(s => s.pendingId && s.queueItem && !s.ended);
  }
  function pausePendingFile(message, error) {
    const tasks = pendingTasks(message);
    if (!tasks.length || stopped) return;
    if (error.code !== 'FILE_PERMISSION_REQUIRED') {
      for (const s of tasks) endSession(s, error.message);
      return;
    }
    for (const s of tasks) {
      s.queueItem.ready = false;
      s.status = '等待授权读取文件';
      updateTransfer(s, s.status);
    }
    if (message.authorize) return;
    message.authorize = button('授权读取文件', () => {
      message.authorize.disabled = true;
      void preparePendingFile(message, true);
    }, 'secondary');
    message.actions.append(message.authorize);
  }
  async function preparePendingFile(message, authorize = false) {
    const first = pendingTasks(message)[0];
    if (!first) return;
    try {
      const file = await readPendingFile(first, authorize);
      const tasks = pendingTasks(message);
      if (stopped || !tasks.length) return;
      message.authorize?.remove(); message.authorize = null;
      tasks[0].previewSource = file;
      void previewFile(tasks[0], file).catch(reportAutomatic);
      for (const s of tasks) {
        s.queueItem.ready = true;
        s.status = '等待连接恢复后自动重试…';
        updateTransfer(s, s.status);
      }
      scheduleFileDrain();
    } catch (error) {
      if (message.authorize) message.authorize.disabled = false;
      pausePendingFile(message, error);
    }
  }
  function restoreGroupFiles() {
    if (background || (engineClient && !engineClient.mediaOwner) || !state.self.id) return;
    const store = pendingFiles();
    if (!store) return;
    const {records, save} = store;
    let changed = false;
    for (const [id, entry] of Object.entries(records)) {
      if (mediaMessages.has(id)) continue;
      if (!Array.isArray(entry?.peers)) { delete records[id]; changed = true; continue; }
      const m = state.messages.find(message => message.id === id);
      const allowed = m?.senderId === state.self.id && m.file && m.fileHandleRef === 'chatroom-file:' + id &&
        m.conversationId.startsWith('group:') && !isLeftGroup(m.conversationId) ? fileRecipients(m.conversationId) : [];
      const peers = allowed.filter(peer => entry.peers.includes(peer));
      if (peers.length !== entry.peers.length) { entry.peers = peers; changed = true; }
      if (!peers.length) { delete records[id]; changed = true; continue; }
      const messageId = id.slice(state.self.id.length + 1);
      const invite = {media:'file', ...m.file, conversationId:m.conversationId, messageId, proof:m.proof, createdAt:m.createdAt};
      for (const peerId of peers) {
        const s = makeSession(uuid(), peerId, 'file', true, {...invite, retryGroup:true, pendingId:id,
          modified:entry.modified, restored:m, recipientsCount:peers.length}, true);
        s.status = '等待连接恢复后自动重试…';
        s.queueItem = {session:s, invite, ready:false};
        fileSendQueue.push(s.queueItem);
        renderTransfer(s);
      }
      void preparePendingFile(mediaMessages.get(id));
    }
    if (changed) save();
  }
  function canDeliverFile(s) {
    return online && (!engineClient || engineClient.mediaOwner) && !isLeftGroup(s.conversationId) &&
      state.peers.some(p => p.id === s.peerId && p.online) && permitted(s.peerId)
      && state.rooms.some(r => r.id === s.conversationId && r.members.includes(state.self.id) && r.members.includes(s.peerId));
  }
  function scheduleFileRetry() {
    if (fileRetryTimer) { clearTimeout(fileRetryTimer); fileRetryTimer = null; }
    if (stopped || !fileSendQueue.length) return;
    const now = Date.now();
    let next = Infinity;
    for (const item of fileSendQueue) {
      if (!item.ready || !item.nextRetryAt) continue;
      if (canDeliverFile(item.session)) next = Math.min(next, item.nextRetryAt);
    }
    if (!Number.isFinite(next)) return;
    fileRetryTimer = setTimeout(() => { fileRetryTimer = null; scheduleFileDrain(); }, Math.max(0, next - now));
  }
  function scheduleFileDrain() {
    if (stopped || fileDrainScheduled) return;
    fileDrainScheduled = true;
    queueMicrotask(() => {
      fileDrainScheduled = false;
      if (!stopped) void drainFileQueue();
    });
  }
  async function drainFileQueue() {
    if (fileDraining || stopped) return;
    fileDraining = true;
    try {
      while (fileSendQueue.length && sessions.size < LIMIT.sessions) {
        const now = Date.now();
        const index = fileSendQueue.findIndex(item => item.ready &&
          (!item.session.retryGroup || (canDeliverFile(item.session) && !(item.nextRetryAt > now))));
        if (index < 0) break;
        const item = fileSendQueue[index];
        const s = item.session;
        if (s.pendingId) {
          try {
            const file = await readPendingFile(s);
            if (stopped || s.ended) continue;
            if (!canDeliverFile(s)) continue;
            s.file = file;
          } catch (error) {
            pausePendingFile(s.message, error);
            continue;
          }
          if (!takePendingFile(s)) { endSession(s, '已取消或已发送'); continue; }
        }
        fileSendQueue.splice(fileSendQueue.indexOf(item), 1);
        s.queueItem = null;
        if (s.ended || !s.queued) continue;
        s.queued = false; s.status = 'invited';
        sessions.set(s.id, s); touch(s);
        renderTransfer(s);
        try { await signal(s, 'invite', item.invite); }
        catch (error) {
          if (s.ended) continue;
          if (s.retryGroup) {
            clearTimeout(s.timer);
            sessions.delete(s.id);
            s.queued = true; s.status = '等待连接恢复后自动重试…';
            s.queueItem = item;
            item.attempts = (item.attempts || 0) + 1;
            item.nextRetryAt = Date.now() + Math.min(60000, 1000 * 2 ** Math.min(item.attempts - 1, 6));
            if (!canDeliverFile(s)) item.nextRetryAt = 0;
            fileSendQueue.push(item);
            if (s.pendingId) rememberGroupFiles([s]);
            updateTransfer(s, s.status);
            continue;
          }
          endSession(s, '邀请发送失败');
          if (item.searchId && item.searchMessageId) {
            signal({peerId:s.peerId,id:item.searchId},'file-declined',{id:item.searchMessageId,reason:'failed'}).catch(reportAutomatic);
          } else report(error);
        }
      }
    } finally {
      fileDraining = false;
      if (!stopped && sessions.size < LIMIT.sessions) scheduleFileRetry();
    }
  }
  function createMediaMessage(s) {
    if (s.message) return;
    if (s.offerCard) {
      s.card = s.offerCard;
      s.message = {card:s.card, conversationId:s.conversationId, sessions:new Map([[s.id,s]])};
      return;
    }
    const {id, senderId, createdAt} = s.originalFile || {id:`${s.senderId}:${s.messageId}`, senderId:s.senderId, createdAt:s.createdAt};
    let message = mediaMessages.get(id);
    if (!message) {
      message = {id, senderId, createdAt, conversationId: s.conversationId, type: s.type, sessions: new Map(), plannedCount: s.recipientsCount || 1};
      message.card = node('article', undefined, `message media-message${senderId === state.self.id ? ' mine' : ''}`);
      message.card.append(messageHeader(senderId, createdAt));
      if (s.originalFile && searchDetails.has(id)) message.card.append(searchDetails.get(id));
      mediaMessages.set(id, message);
      if (s.restored) message.fileHandleRef = s.restored.fileHandleRef;
      message.mediaReady = s.originalFile || s.restored ? Promise.resolve() : mutate('media-message', {
        conversationId:s.conversationId,senderId:s.senderId,messageId:s.messageId,
        file:s.type === 'file' ? {name:s.name,size:s.size} : null, proof:s.proof, createdAt:s.createdAt,
        text:s.type === 'file' ? `[文件] ${s.name}` : '[屏幕共享]',
        suppressNotification:s.waitingDecision === true || s.suppressNotification === true
      }).catch(report);
      if (s.restored) {
        const previous = messageNodes.get(id);
        previous?.el.remove();
        messageNodes.delete(id);
      }
      if (s.outgoing && s.type === 'file' && s.handle) {
        message.savedPromise = message.mediaReady.then(async () => {
          const ref = await globalThis.BjtuChatroomSettings.saveSentHandle(id, s.handle);
          await mutate('media-file-saved', {id, file:{name:s.name, size:s.size}, fileHandleRef:ref});
          message.file = {name:s.name, size:s.size}; message.fileHandleRef = ref;
        }).catch(report);
      }
    }
    if (message.type !== s.type || message.conversationId !== s.conversationId) throw new Error('传输消息不匹配。');
    s.message = message; s.card = message.card; message.sessions.set(s.id, s);
    renderMessages();
  }
  function styledBytes(value, suffix = '') {
    const span = node('span', bytes(value) + suffix, 'file-size-emphasis');
    span.dataset.fileSizeBytes = String(value); globalThis.BjtuFileSizeEmphasis?.applyBytes(span, value); return span;
  }
  function updateTransferSummary(message) {
    if (!message.progress) return;
    const items = [...message.sessions.values()];
    const total = items.reduce((n, s) => n + s.size, 0), done = items.reduce((n, s) => n + s.done, 0);
    const completed = items.filter(s => s.completed).length;
    const queued = items.filter(s => s.queued && !s.ended).length;
    const active = items.filter(s => !s.completed && !s.ended && !s.queued);
    const settled = items.every(s => s.completed || s.ended);
    const statusText = settled ? (completed === items.length ? '传输完成' : '传输已结束')
      : !active.length && queued ? '排队等待发送' : '传输中';
    message.progress.max = total || 1; message.progress.value = total ? done : completed === items.length ? 1 : 0;
    message.cancel.hidden = settled;
    if (message.conversationId.startsWith('peer:') || items[0]?.offerCard) return;
    const parts = [document.createTextNode(`${statusText} · ${items.length} 个接收任务 · `),
      styledBytes(done), node('span',' / ','file-size-separator'), styledBytes(total), document.createTextNode(` · ${total ? Math.floor(done / total * 100) : completed === items.length ? 100 : 0}%`)];
    if (!settled && active.length) {
      const rate = active.reduce((n, s) => n + (s.rate || 0), 0);
      const remaining = active.reduce((n, s) => n + s.size - s.done, 0), seconds = rate > 0 ? Math.ceil(remaining / rate) : null;
      parts.push(document.createTextNode(' · '), styledBytes(rate, '/s'), document.createTextNode(seconds === null ? ' · 剩余时间估算中…' : ` · 剩余 ${Math.floor(seconds / 60)}分${seconds % 60}秒`));
    }
    if (!settled && queued) parts.push(document.createTextNode(` · ${queued} 个任务排队中`));
    message.summary.replaceChildren(...parts);
    if (message.detailsSummary) message.detailsSummary.textContent = `传输详情（${completed}/${items.length} 已完成）`;
    message.cancel.hidden = settled;
  }
  function renderTransfer(s) {
    createMediaMessage(s);
    const message = s.message;
    if (!message.progress) {
      const heading = node('div', s.name, 'transfer-heading');
      const size = node('span', bytes(s.size), 'file-size-emphasis');
      size.dataset.fileSizeBytes = String(s.size); globalThis.BjtuFileSizeEmphasis?.applyBytes(size, s.size);
      heading.append(document.createTextNode(' · '), size);
      message.progress = node('progress'); message.progress.className = 'transfer-total-progress';
      message.summary = node('p', undefined, 'muted');
      if (!message.conversationId.startsWith('peer:') && s.outgoing && !s.offerCard) {
        message.details = node('details', undefined, 'transfer-details');
        message.detailsSummary = node('summary', '传输详情'); message.details.append(message.detailsSummary);
      }
      message.cancel = button('取消传输', () => { for (const task of [...message.sessions.values()]) endSession(task, '已取消', true); });
      message.actions = node('div',undefined,'actions transfer-actions'); message.actions.append(message.cancel);
      if (s.offerCard) message.actions.append(fileOfferCloseButton(s));
      message.card.append(heading, message.progress, message.summary, message.actions);
      if (message.details) message.card.append(message.details);
    }
    if (!s.progress) {
      s.controls?.remove();
      if (!message.details) {
        s.progress = message.progress; s.info = message.summary;
        s.controls = message.actions;
      } else {
        const transfer = node('div', undefined, 'transfer');
        s.heading = node('strong'); s.sizeEl = node('span', undefined, 'file-size-emphasis');
        s.progress = node('progress'); s.progress.max = s.size || 1; s.progress.value = 0;
        s.info = node('p', undefined, 'muted'); s.controls = node('div', undefined, 'actions');
        s.cancelButton = button('取消', () => endSession(s, '已取消', true));
        s.controls.append(s.cancelButton); transfer.append(s.heading, document.createTextNode(' · '), s.sizeEl, s.progress, s.info, s.controls);
        message.details.append(transfer);
      }
    }
    if (s.heading) s.heading.textContent = `${s.outgoing ? '发送给' : '来自'} ${nameOf(s.peerId)} · ${s.name}`;
    if (s.sizeEl) {
      s.sizeEl.textContent = bytes(s.size); s.sizeEl.dataset.fileSizeBytes = String(s.size);
      globalThis.BjtuFileSizeEmphasis?.applyBytes(s.sizeEl, s.size);
    }
    updateTransfer(s);
    updateTransferSummary(message);
  }
  function updateTransfer(s, text) {
    if (s.searchRow && !s.progress) {
      s.searchRow.status.textContent = text || s.status;
      if (s.ended) s.searchRow.summary.textContent = '寻求详情 · 接收已结束';
    }
    if (!s.progress) return;
    if (s.type === 'file' && s.syncId && s.syncTaskId && !s.ended) {
      const status = s.completed ? 'done' : s.queued ? 'queued' : s.startedAt ? 'transferring' : null;
      if (status) void reportSyncFile(s, status);
    }
    if (s.type === 'file' && !s.outgoing && s.startedAt && !s.ended) {
      s.downloadProgress ||= globalThis.BjtuDownloadProgress.begin({
        name:s.name, source:'聊天室接收',
        total:s.size, path:s.savedPath || (s.privateName ? `chatroom-inbox/${s.privateName}` : ''),
        cancel:() => endSession(s,'已取消传输',true)
      });
      s.downloadProgress.update(s.done,s.size,{status:text || s.status});
    }
    const now = performance.now();
    if (!text && !s.ended && !s.completed && s.done < s.size && now - (s.lastRenderAt || 0) < 100) return;
    s.lastRenderAt = now; s.progress.value = s.done;
    if (s.startedAt && now - (s.rateAt || s.startedAt) >= 300) {
      s.rate = Math.max(0, (s.done - (s.rateBytes || 0)) * 1000 / (now - (s.rateAt || s.startedAt)));
      s.rateAt = now; s.rateBytes = s.done;
    }
    const parts = [document.createTextNode(`${text || (s.status === 'invited' ? '等待对方确认' : s.status)} · `), styledBytes(s.done), node('span',' / ','file-size-separator'), styledBytes(s.size)];
    if (s.size) parts.push(document.createTextNode(` · ${Math.floor(s.done / s.size * 100)}%`));
    if (s.startedAt && !s.completed && !s.ended && s.done < s.size) {
      parts.push(document.createTextNode(' · '), styledBytes(s.rate || 0, '/s'));
      const seconds = s.rate > 0 ? Math.ceil((s.size - s.done) / s.rate) : null;
      parts.push(document.createTextNode(seconds === null ? ' · 剩余时间估算中…' : ` · 剩余 ${Math.floor(seconds / 60)}分${seconds % 60}秒`));
    }
    s.info.replaceChildren(...parts);
    if (s.searchRow) {
      s.searchRow.status.replaceChildren(...[...s.info.childNodes].map(child => child.cloneNode(true)));
      s.searchRow.progress.value = s.completed ? 1 : s.done / (s.size || 1);
      s.searchRow.summary.textContent = '寻求详情 · ' + (s.completed ? '传输完成' : s.ended ? '传输已结束' : '传输中');
    }
    updateTransferSummary(s.message);
  }
  function showInvitation(s) {
    const card = node('article', undefined, 'request'), controls = node('div', undefined, 'actions');
    card.append(node('p', s.type === 'file' ? `${nameOf(s.peerId)} 希望发送文件「${s.name}」(${bytes(s.size)})` : `${nameOf(s.peerId)} 邀请你观看屏幕`));
    card.append(node('p', s.type === 'file' ? '同意后才传输。文件名不代表可信内容，请谨慎打开。' : '仅观看，不授予远程控制权限。对方可能不是好友，请先核对身份。', 'muted'));
    const accept = button(s.type === 'file' ? '接收' : '同意观看', async () => {
      accept.disabled = true;
      try { await acceptInvitation(s); } catch (error) { report(error); if (!s.ended) endSession(s, '接收未开始', true); }
    });
    controls.append(accept, button('拒绝', () => endSession(s, '已拒绝', true, 'reject')));
    card.append(controls); s.inviteCard = card;
    if (s.type === 'file') s.waitingDecision = true;
    createMediaMessage(s); s.card.append(card);
    s.controls = node('div', undefined, 'actions'); s.card.append(s.controls);
    notifyInactiveFileInvitation(s);
  }
  function notifyInactiveFileInvitation(s) {
    if (!backgroundMode || !s.waitingDecision || s.ended || s.accepting || s.accepted || s.invitationNotification || isChatroomActive()) return;
    s.invitationNotification = backgroundMode.notifyInvitation({
      peerId:s.peerId, media:'file', name:s.name, size:s.size, conversationId:s.conversationId, sid:s.id, pending:true
    }).then(result => {
      if (result?.ok === false) throw new Error(result.error || '无法显示文件接收确认');
    }).catch(reportAutomatic);
  }
  function closeFileInvitation(s) {
    s.waitingDecision = false;
    // A very fast local decision may arrive before the worker creates the toast.
    if (s.invitationNotification) void s.invitationNotification.then(() => backgroundMode.closeInvitation(s.peerId,s.id));
  }
  function notifyPendingFileInvitations() {
    for (const s of sessions.values()) notifyInactiveFileInvitation(s);
  }
  async function acceptInvitation(s, automatic = false) {
    if (s.ended || s.accepted || s.accepting) return;
    s.accepting = true;
    if (s.type === 'file') {
      const settings = globalThis.BjtuChatroomSettings;
      // Both batched writes and EOF (including empty files) append to this chain.
      // Keep late handles on the session so discardPartialDownload can remove them.
      s.downloadSetup = settings.createDownload(s.name)
        .then(download => { Object.assign(s, download); });
      s.chain = s.downloadSetup.catch(error => {
        s.accepting = false;
        if (s.ended) return;
        if (s.syncId) { endSession(s, '无法保存同步文件', true); return; }
        if (automatic && background) {
          void backgroundMode.notifyInvitation({peerId:s.peerId,media:s.type,name:s.name,reason:error.message,sid:s.id}).catch(reportAutomatic);
          endSession(s,'后台无法自动保存，请打开聊天室接收',true);
        } else {
          // The sender may already be transmitting; this invitation cannot be reused.
          endSession(s, '无法保存文件，请让对方重新发送', true);
          if (automatic) reportAutomatic(error);
        }
      });
      renderTransfer(s);
    }
    s.accepted = true; s.status = '等待直连'; s.inviteCard?.remove();
    closeFileInvitation(s);
    if (s.type === 'screen') renderScreenMessage(s);
    if(s.type!=='file')createPC(s);
    const acceptExtra = s.type === 'file' ? { fileChunk: FILE_FLOW.maxChunk, fileWindow: FILE_FLOW.maxWindow } : {};
    if (s.type === 'file') {
      adoptFileFlow(s,acceptExtra);
      acceptExtra.sharedChannel = await openSharedFile(s);
      if (s.ended) return;
    }
    const sent = signal(s, 'accept', acceptExtra);
    if (s.type === 'file' && !automatic) {
      await Promise.all([sent, s.downloadSetup]);
    } else {
      await sent;
    }
    if (!s.ended) touch(s);
  }
  async function pastedFileEntry(file) {
    const extension = /^粘贴内容-\d{8}T\d{9}\.(md|html|txt)$/.exec(file.name)?.[1];
    if (!extension) return {file,handle:null};
    try {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle('chatroom-outbox', {create: true});
      const handle = await navigator.locks.request('bjtu-chatroom-outbox-name',async () => {
        let name = file.name;
        for (;;) {
          try { await directory.getFileHandle(name); }
          catch (error) {
            if (error.name === 'NotFoundError') return directory.getFileHandle(name,{create:true});
            if (error.name !== 'TypeMismatchError') throw error;
          }
          name = globalThis.BjtuClipboardFiles.timestampedTextName(extension);
        }
      });
      const writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      return {file: await handle.getFile(), handle};
    } catch {
      return {file, handle: null};
    }
  }
  async function offerPastedContent() {
    const {files} = await globalThis.BjtuChatroomClipboard.read();
    if (!files.length) throw new Error('剪贴板中没有可发送的文件或文本。');
    await offerFiles(await Promise.all(files.map(pastedFileEntry)));
  }
  async function offerFiles(items, conversationId = selected, targets = fileRecipients(conversationId), searchId, offerCard, searchMessageId) {
    if (engineClient && !engineClient.mediaOwner) throw new Error('另一个聊天室窗口正在使用媒体传输，请在该窗口发送文件。');
    const entries = items.map(item => item instanceof File ? {file: item, handle: null} : item);
    if (!targets.length) throw new Error('当前没有可发送的对象。');
    for (const {file, handle} of entries) {
      const tasks = [];
      try {
        if (!(file instanceof File)) throw new Error('无法读取要发送的文件。');
        const messageId = uuid();
        for (const peerId of targets) {
          const s = makeSession(uuid(), peerId, 'file', true, {messageId, recipientsCount: targets.length, file, handle, name: safeName(file.name), size: file.size, conversationId, offerCard}, true);
          s.retryGroup = !searchId && conversationId.startsWith('group:');
          if (s.retryGroup && !canDeliverFile(s)) s.status = '等待连接恢复后自动重试…';
          const item = {session:s, invite:null, ready:false, searchId, searchMessageId};
          s.queueItem = item; fileSendQueue.push(item); tasks.push(s);
          renderTransfer(s);
        }
        if (!offerCard) void previewFile(tasks[0], file).catch(reportAutomatic);
        const archive = await tasks[0].message.mediaReady;
        if (tasks[0].retryGroup && handle) {
          await tasks[0].message.savedPromise;
          rememberGroupFiles(tasks.filter(s => !s.ended));
        }
        for (const s of tasks) {
          if (s.ended || !s.queueItem) continue;
          s.queueItem.invite = { media: 'file', name: s.name, size: s.size, conversationId, messageId,
            proof:archive?.proof, createdAt:archive?.createdAt, searchId };
          s.queueItem.ready = true;
        }
        scheduleFileDrain();
      } catch (error) {
        for (const s of tasks) if (!s.ended) endSession(s, '发送未开始');
        throw error;
      }
    }
  }
  function finishSearch(job, provider) {
    if (!fileSearches.delete(job.sid)) return;
    clearTimeout(job.timer);
    for (const [peerId,row] of job.rows) {
      if (peerId === provider || row.done) continue;
      row.status.textContent = provider ? '已取消' : '未回应';
      signal({peerId,id:job.sid},'file-seek-cancel',{id:job.id}).catch(() => {});
    }
    job.summary.textContent = '寻求详情 · ' + (provider ? '已找到文件' : '未找到可用文件');
  }
  function searchReply(job, peerId, status, available = false) {
    const row = job.rows.get(peerId);
    if (!row || !fileSearches.has(job.sid) || row.done || (available && row.requested)) return;
    row.status.textContent = status;
    if (available) {
      row.requested = true;
      row.status.textContent = '等待对方同意';
      signal({peerId,id:job.sid},'file-request',{id:job.id})
        .catch(() => searchReply(job,peerId,'请求发送失败'));
    } else row.done = true;
    const rows = [...job.rows.values()];
    job.summary.textContent = '寻求详情 · ' + rows.filter(r=>r.done || r.requested).length + '/' + rows.length + ' 已回应';
    if (rows.every(r=>r.done)) finishSearch(job);
  }
  function seekFile(message, card) {
    const targets = recipients();
    if (!targets.length) return toast('暂无在线成员可以提供文件');
    if (engineClient && !engineClient.mediaOwner) return toast('请在负责文件传输的聊天室窗口中寻求文件');
    if ([...fileSearches.values()].some(job => job.id === message.id)) return toast('正在寻求此文件');
    const details = node('details',undefined,'transfer-details');
    const job = {sid:uuid(),id:message.id,conversationId:message.conversationId,file:message.file,fileHandleRef:message.fileHandleRef,
      summary:node('summary','寻求详情 · 等待回应'),rows:new Map()};
    job.timer = setTimeout(() => finishSearch(job),120000);
    searchDetails.get(message.id)?.remove();
    searchDetails.set(message.id,details);
    details.append(job.summary); card.append(details);
    fileSearches.set(job.sid,job);
    for (const peerId of targets) {
      const line = node('div',undefined,'transfer');
      const status = node('span','等待回应');
      line.append(node('strong',nameOf(peerId)+' · '),status);
      details.append(line);
      job.rows.set(peerId,{line,status});
    }
    for (const peerId of targets) {
      if (!permitted(peerId)) { searchReply(job,peerId,'联系策略不允许'); continue; }
      signal({id:job.sid,peerId},'file-seek',{id:message.id})
        .catch(() => searchReply(job,peerId,'请求发送失败'));
    }
  }
  const FILE_OFFER_TIMEOUT = 120000;
  const FILE_OFFER_CLOSE_GRACE = 3000;
  const pendingOffers = new Map();
  function syncFileOfferVisibility() {
    for (const card of document.querySelectorAll('.conversation > .file-offer[data-conversation-id]')) {
      card.hidden = card.dataset.conversationId !== selected;
    }
  }
  function fileOfferCloseButton(s) {
    if (!s.offerCloseButton) s.offerCloseButton = button('关闭', () => {
      const card = s.offerCard;
      if (!card) return;
      if (card.fileCloseTimer) { clearInterval(card.fileCloseTimer); card.fileCloseTimer = null; }
      card.remove();
    });
    return s.offerCloseButton;
  }
  function scheduleFileOfferClose(s) {
    const card = s.offerCard;
    if (!card || !card.isConnected) return;
    const closeButton = fileOfferCloseButton(s);
    (s.controls || s.card).append(closeButton);
    const deadline = Date.now() + FILE_OFFER_CLOSE_GRACE;
    const tick = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        if (card.fileCloseTimer) { clearInterval(card.fileCloseTimer); card.fileCloseTimer = null; }
        card.remove();
        return;
      }
      closeButton.textContent = `关闭（${Math.ceil(remaining / 1000)}）`;
    };
    if (card.fileCloseTimer) clearInterval(card.fileCloseTimer);
    tick();
    card.fileCloseTimer = setInterval(tick, 100);
  }
  function confirmFileOffer(peerId, file, conversationId, offer) {
    return new Promise(resolve => {
      const card = node('article',undefined,'request file-offer');
      card.dataset.conversationId = conversationId;
      const controls = node('div',undefined,'actions');
      const hasBackgroundMode = typeof backgroundMode !== 'undefined' && backgroundMode;
      const notify = !!hasBackgroundMode && (background || !isChatroomForegroundOnline());
      const sid = notify ? uuid() : null;
      let settled = false, countdownTimer = null;
      const stopCountdown = () => {
        if (!countdownTimer) return;
        clearInterval(countdownTimer);
        countdownTimer = null;
      };
      const finish = answer => {
        if (settled) return;
        settled = true;
        stopCountdown();
        if (notify) {
          if (!pendingOffers.delete(sid)) return;
          void backgroundMode.closeInvitation(peerId,sid);
        }
        if (answer) card.replaceChildren(node('strong','发送给「'+nameOf(peerId)+'」'));
        else card.remove();
        resolve(answer ? card : null);
      };
      offer.cancel = () => { finish(false); };
      if (notify) {
        pendingOffers.set(sid,{peerId,finish});
        void backgroundMode.notifyInvitation({peerId,sid,conversationId,media:'file',pending:true,
          offer:true,name:file.name,size:file.size}).then(result => {
          if (settled && result?.shown) void backgroundMode.closeInvitation(peerId,sid);
          else if (!result?.shown && background) finish(false);
        }).catch(error => {
          report(error);
          if (background) finish(false);
        });
        if (background) return;
      }
      const rejectButton = button('拒绝',()=>finish(false));
      controls.append(button('发送',()=>finish(true)),rejectButton,button('关闭',()=>finish(false)));
      card.append(node('p','「'+nameOf(peerId)+'」正在寻求「'+file.name+'」 ('+bytes(file.size)+')，仅向此人发送？'),controls);
      card.hidden = conversationId !== selected;
      $('messages').before(card);
      if (Number.isFinite(offer.expiresAt)) {
        const tick = () => {
          if (settled) { stopCountdown(); return; }
          const remaining = offer.expiresAt - Date.now();
          if (remaining <= 0) {
            rejectButton.textContent = '拒绝';
            rejectButton.title = '';
            finish(false);
            return;
          }
          const seconds = Math.ceil(remaining / 1000);
          rejectButton.textContent = `拒绝（${seconds}）`;
          rejectButton.title = `请求将在 ${seconds} 秒后过期`;
        };
        tick();
        countdownTimer = setInterval(tick, 100);
      }
    });
  }
  async function fileSearchSignal(peerId,payload) {
    const {sid,kind,id} = payload;
    if (typeof id !== 'string' || id.length > 201) return;
    const reply = (kind,reason) => signal({peerId,id:sid},kind,{id,reason});
    const key = peerId + ':' + sid;
    if (kind === 'file-seek-cancel') {
      const offer = fileOffers.get(key);
      if (offer?.id === id) {
        fileOffers.delete(key);
        clearTimeout(offer.timer);
        offer.cancel?.();
      }
      return;
    }
    if (kind !== 'file-seek' && kind !== 'file-request') {
      const job = fileSearches.get(sid);
      if (!job || job.id !== id) return;
      if (kind === 'file-available') searchReply(job,peerId,'可提供',true);
      else if (kind === 'file-declined') {
        const reasons = {missing:'未保存此文件',busy:'暂时忙碌',
          expired:'请求已过期',read:'无法读取或文件已变更',denied:'对方拒绝或未确认',failed:'发送失败'};
        searchReply(job,peerId,reasons[payload.reason] || '无法提供');
      }
      return;
    }
    const m = state.messages.find(item => item.id === id && item.file);
    if (!m || (m.conversationId !== 'peer:' + peerId && (!m.proof || m.conversationId.startsWith('peer:')))) return reply('file-declined','missing');
    if (m.conversationId.startsWith('group:')) {
      const group = state.rooms.find(r => r.id === m.conversationId);
      const grant = m.fileInvitations?.[peerId];
      const invited = grant && group?.memberStates?.[peerId]?.invitation?.requestId === grant;
      if (!group?.members.includes(peerId) || !group.members.includes(state.self.id) ||
          !m.proof.audience?.includes(state.self.id) || (!invited && !m.proof.audience.includes(peerId)))
        return reply('file-declined','missing');
    }
    const tasks = [...(mediaMessages.get(id)?.sessions.values() || [])];
    const live = tasks.find(t=>t.previewSource || t.file);
    const source = live?.previewSource || live?.file;
    if (kind === 'file-seek') {
      if (!m.fileHandleRef && !source) return reply('file-declined','missing');
      if (fileOffers.size >= 32 || fileOffers.has(key)) return reply('file-declined','busy');
      const expiresAt = Date.now() + FILE_OFFER_TIMEOUT;
      const offer = {id,expiresAt};
      fileOffers.set(key,offer);
      offer.timer = setTimeout(() => {
        fileOffers.delete(key);
        offer.cancel?.();
      }, FILE_OFFER_TIMEOUT);
      return reply('file-available');
    }
    const offer = fileOffers.get(key);
    if (offer?.id !== id || offer.cancel) return reply('file-declined','expired');
    // Do not hold the peer's ordered ICE/control queue while waiting for user input.
    void confirmFileOffer(peerId,m.file,m.conversationId,offer).then(async card => {
      if (fileOffers.get(key) !== offer) return;
      const decline = reason => { card?.remove(); return reply('file-declined',reason); };
      if (!card || !permitted(peerId) || !state.messages.some(item => item.id === id) ||
          (m.conversationId.startsWith('group:') && !state.rooms.some(r=>r.id===m.conversationId && r.members.includes(peerId))))
        return decline('denied');
      let file;
      try {
        file = source || await BjtuChatroomSettings.loadReceivedFile(m.fileHandleRef,!background);
        if (file.size !== m.file.size) return decline('read');
      } catch { return decline('read'); }
      if (fileOffers.get(key) !== offer) return;
      try {
        const named = file.name === m.file.name ? file : new File([file],safeName(m.file.name),{type:file.type});
        await offerFiles([named],m.conversationId,[peerId],sid,card,id);
      }
      catch { await decline('failed'); }
    }).finally(() => {
      clearTimeout(offer.timer);
      if (fileOffers.get(key) === offer) fileOffers.delete(key);
    }).catch(reportAutomatic);
  }
  function releaseSharedFile(s) {
    const release = s.releaseFile;
    s.releaseFile = null;
    release?.();
  }
  async function openSharedFile(s) {
    const link = globalThis.BjtuChatroomLink;
    if (!link?.fileChannel) return false;
    try {
      const release = await link.fileChannel(s.peerId,s.id,s.outgoing,channel=>{
        if (s.ended || s.channel || s.pc || s.relay) return channel.close();
        s.reusedLink = true;
        bindChannel(s,channel);
        if (channel.readyState === 'open') channel.onopen();
      });
      if (s.ended || s.relay || s.pc) { release?.(); return false; }
      s.releaseFile = release;
      return !!release;
    } catch { return false; }
  }
  function createPC(s) {
    if (s.pc || s.ended) return s.pc;
    releaseSharedFile(s);
    const pc = new RTCPeerConnection({ iceServers: [] }); s.pc = pc;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && !s.ended) signal(s, 'ice', { candidate: candidate.toJSON() }).catch(() => endSession(s, '信令发送失败'));
    };
    pc.onconnectionstatechange = () => {
      if (s.ended) return;
      if (s.type === 'file' && (pc.connectionState === 'failed' || pc.connectionState === 'closed')) {
        noteFileFailure(s, '直连失败或已关闭'); return;
      }
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') endSession(s, s.completed ? (s.completionText || '对方已完整接收') : '直连失败或已关闭', !s.completed);
      else if (pc.connectionState === 'disconnected') touch(s, 15000);
      else if (pc.connectionState === 'connected') {
        if (s.type === 'screen') clearTimeout(s.timer); else touch(s);
      }
    };
    pc.ondatachannel = ({ channel }) => {
      if (s.type !== 'file' || s.outgoing || !s.accepted || s.channel || channel.label !== 'bjtu-file') { channel.close(); return; }
      bindChannel(s, channel);
    };
    pc.ontrack = ({ track, streams }) => {
      if (s.type !== 'screen' || s.outgoing || !s.accepted) { track.stop(); return; }
      const stream = streams[0] || s.remoteStream || new MediaStream();
      if (!stream.getTracks().includes(track)) stream.addTrack(track);
      s.remoteStream = stream;
      showScreen(s, stream);
      track.onended = () => endSession(s, '共享已结束');
    };
    return pc;
  }
  function watchFileConnection(s, pc) {
    clearTimeout(s.fileRelayTimer);
    const fallback = () => {
      if (s.pc === pc && canFallbackFile(s)) void offerFileFallback(s).catch(()=>endSession(s,'无法协商文件传输方式',true));
    };
    s.fileRelayTimer = setTimeout(() => {
      if (s.pc !== pc || !canFallbackFile(s)) return;
      if (pc && ['checking','connected','completed'].includes(pc.iceConnectionState))
        s.fileRelayTimer = setTimeout(fallback, 5000);
      else fallback();
    }, pc ? 5000 : 2500);
  }
  async function startOffer(s, sharedChannel) {
    if (s.type === 'file' && sharedChannel === true && await openSharedFile(s)) {
      if (canFallbackFile(s)) watchFileConnection(s, undefined);
      return;
    }
    if (s.ended) return;
    if(s.type==='file'&&typeof RTCPeerConnection!=='function')return offerFileFallback(s);
    const pc = createPC(s);
    if (s.type === 'file') bindChannel(s, pc.createDataChannel('bjtu-file', { ordered: true }));
    else {
      if (!capture || !capture.getVideoTracks().some((t) => t.readyState === 'live')) throw new Error('屏幕共享已经停止。');
      pc.addTransceiver(capture.getVideoTracks()[0], {direction:'sendonly', streams:[capture]});
    }
    const offer=await pc.createOffer();
    if(s.ended||s.pc!==pc)return;
    await pc.setLocalDescription(offer);
    if(s.ended||s.pc!==pc)return;
    const offerExtra = s.type === 'file'
      ? { description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp }, fileChunk: s.fileChunk, fileWindow: s.fileWindow }
      : { description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } };
    await signal(s, 'offer', offerExtra);
    if(s.type==='file' && canFallbackFile(s) && !s.relayNotice) watchFileConnection(s, pc);
  }
  function canFallbackFile(s){
    return s.type==='file' && !s.ended && !s.relay && s.startedAt==null && !s.completed && s.channel?.readyState!=='open';
  }
  // A peer cancels by sending a signal and closing its data channel right
  // away. The channel close can arrive before that signal, so keep the
  // channel/PC failure provisional for a short grace period instead of ending
  // the session with a generic error that later cancel/reject signals ignore.
  const FILE_FAILURE_GRACE = 800;
  function clearFileFailure(s) {
    if (!s) return;
    clearTimeout(s.failureTimer);
    s.failureTimer = null; s.failureReason = null;
  }
  function noteFileFailure(s, reason) {
    if (!s || s.ended) return;
    if (s.completed) { endSession(s, s.completionText || '对方已完整接收'); return; }
    if (s.failureTimer) return;
    const channel = s.channel, pc = s.pc;
    s.failureReason = reason;
    s.failureTimer = setTimeout(() => {
      s.failureTimer = null;
      const failureReason = s.failureReason || reason;
      s.failureReason = null;
      if (s.ended) return;
      if (s.completed) { endSession(s, s.completionText || '对方已完整接收'); return; }
      // A relay or new channel replaced this carrier while we were waiting.
      if (s.channel !== channel || s.pc !== pc) return;
      if (canFallbackFile(s)) {
        void offerFileFallback(s).catch(() => endSession(s, failureReason, true));
        return;
      }
      endSession(s, failureReason, true);
    }, FILE_FAILURE_GRACE);
  }
  function dismissRelayNotice(s){
    s.relayNotice?.remove();s.relayNotice=null;
  }
  function relayFileChannel(s,directOnly=false){
    releaseSharedFile(s);
    if(s.pc){s.pc.onconnectionstatechange=null;s.pc.ondatachannel=null;s.pc.onicecandidate=null;s.pc.close();s.pc=null;}
    if(s.channel){s.channel.onopen=s.channel.onmessage=s.channel.onclose=s.channel.onerror=null;s.channel.close();s.channel=null;}
    s.relay=true;
    s.fileDirectOnly=directOnly;
    const channel=new globalThis.BjtuRelayFileChannel(frame=>signal(s,'relay-data',frame));
    bindChannel(s,channel);return channel;
  }
  async function openFileCarrier(s,directOnly){
    if(!canFallbackFile(s)||(!directOnly&&!s.relayApproved))return;
    clearTimeout(s.fileRelayTimer);
    dismissRelayNotice(s);
    relayFileChannel(s,directOnly);
    s.status=directOnly?'正在复用直连通道':'正在建立加密中转';
    updateTransfer(s,s.status);
    await signal(s,'relay-open',{directOnly,fileChunk:s.fileChunk,fileWindow:s.fileWindow});
    if(!s.ended&&s.startedAt==null)touch(s,20000);
  }
  function hasDirectChat(s) {
    return state.peers.some(peer=>peer.id===s.peerId && peer.online && peer.connection==='direct');
  }
  function resetDirectCarrier(s) {
    if(s.ended || s.startedAt!=null) return false;
    if(s.channel){
      s.channel.onclose=s.channel.onerror=null;
      s.channel.close();s.channel=null;
    }
    s.relay=s.fileDirectOnly=false;
    return true;
  }
  async function offerFileFallback(s){
    if(!canFallbackFile(s)||s.relayNotice)return;
    if(!s.outgoing){
      if(s.relayRequestSent)return;
      s.relayRequestSent=true;
      await signal(s,'relay-request');
      return;
    }
    clearTimeout(s.fileRelayTimer);
    // A second authenticated, peer-to-peer route already exists for chat.
    // Lock file frames to that route so a connection change cannot relay them.
    if(hasDirectChat(s)){
      try {await openFileCarrier(s,true);return;}
      catch { if (!resetDirectCarrier(s)) return; }
    }
    if(!canFallbackFile(s)||s.relayNotice)return;
    s.status='等待确认服务器中转';
    const notice=s.relayNotice=node('div',undefined,'request');
    notice.append(node('p',`暂未能与「${nameOf(s.peerId)}」直连。是否允许通过聊天室服务器加密中转文件「${s.name}」？不同意则不发送。`));
    const controls=node('div',undefined,'actions');
    controls.append(button('允许中转',async()=>{
      if(s.relayNotice!==notice||!canFallbackFile(s))return;
      s.relayApproved=true;
      try {await openFileCarrier(s,false);}
      catch(error){endSession(s,'文件中转建立失败',true);throw error;}
    }),button('取消发送',()=>endSession(s,'未允许服务器中转，已取消',true)));
    notice.append(controls);
    (s.message?.card||s.card).insertBefore(notice,s.message?.details||null);
    updateTransfer(s,s.status);touch(s);
    automaticToast('文件直连未建立，请在发送消息下确认是否允许服务器中转。');
  }
  async function handleSignal(peerId, payload) {
    if (stopped || !permitted(peerId) || !payload || payload.protocol !== PROTOCOL || typeof payload.sid !== 'string' || payload.sid.length > 80) return;
    const { sid, kind } = payload;
    if (['file-seek','file-available','file-request','file-declined','file-seek-cancel'].includes(kind)) {
      if (background && backgroundMode?.foregroundAttached && kind !== 'file-seek-cancel') return;
      return fileSearchSignal(peerId,payload);
    }
    let s = sessions.get(sid);
    if (s && s.peerId !== peerId) return;
    if (kind === 'invite') {
      // An attached foreground page owns media invitations while it is open;
      // the background keeps the transport and its existing sessions only.
      if (background && backgroundMode?.foregroundAttached) return;
      if (payload.syncId) {
        // A sync page carrying the message/file task may arrive after the
        // sender's WebRTC invite. Keep the invite briefly until both exist.
        const conversationId = syncInviteConversation(peerId, payload.conversationId);
        const ready = !s && !closedSessions.has(sid) && !sessions.has(sid) && sessions.size < LIMIT.sessions &&
          payload.media === 'file' && typeof payload.messageId === 'string' && payload.messageId &&
          payload.messageId.length <= 80 && syncInviteQueued(peerId, payload) &&
          syncInviteBinding(peerId, payload, conversationId);
        if (!ready) {
          if (!s && !closedSessions.has(sid) && syncInviteQueued(peerId, payload))
            queuePendingSyncInvite(peerId, payload);
          return;
        }
      }
      if (s || closedSessions.has(sid) || !['file', 'screen'].includes(payload.media) || sessions.size >= LIMIT.sessions) return;
      if (typeof payload.messageId !== 'string' || !payload.messageId || payload.messageId.length > 80) return;
      const previous = mediaMessages.get(`${peerId}:${payload.messageId}`);
      if (previous && !payload.syncId) {
        if (payload.media !== 'screen' || previous.type !== 'screen' || !previous.archived ||
            previous.conversationId !== payload.conversationId || previous.dismissed) return;
        removeLocalMedia(previous);
      }
      if (payload.media === 'file' && (!Number.isSafeInteger(payload.size) || payload.size < 0)) return;
      const conversationId = payload.conversationId === 'public' ? 'public'
        : state.rooms.some(room => room.id === payload.conversationId && room.members?.includes(peerId)) ? payload.conversationId : `peer:${peerId}`;
      const sync = payload.syncId ? syncInviteBinding(peerId, payload, conversationId) : null;
      if (payload.syncId && !sync) return;
      const search = !sync && payload.media === 'file' && payload.searchId ? fileSearches.get(payload.searchId) : null;
      const originalFile = search && state.messages.find(m => m.id === search.id && m.conversationId === conversationId && m.file && m.fileHandleRef === search.fileHandleRef);
      const previousTransfer = search && mediaMessages.get(search.id);
      const provider = search?.rows.get(peerId);
      if (payload.searchId && (!originalFile || (previousTransfer && !previousTransfer.archived) || !provider?.requested || provider.done || search.conversationId !== conversationId ||
          search.file.size !== payload.size || search.file.name !== safeName(payload.name))) return signal({peerId,id:sid},'reject');
      s = makeSession(sid, peerId, payload.media, false, { messageId: payload.messageId, name: safeName(payload.name), size: payload.size || 0, conversationId });
      if (sync) {
        s.originalFile = sync.message; s.syncId = sync.session.id; s.syncTaskId = sync.task.id; s.suppressNotification = true;
      }
      if (search) {
        if (previousTransfer) removeLocalMedia(previousTransfer);
        const oldPreview = savedPreviews.get(search.id);
        if (oldPreview) { releaseResources(oldPreview); savedPreviews.delete(search.id); }
        s.originalFile = originalFile;
        finishSearch(search,peerId);
        const row = search.rows.get(peerId);
        row.status.textContent = '等待接收';
        row.summary = search.summary;
        row.progress = node('progress');
        row.progress.value = 0;
        row.line.append(row.progress);
        s.searchRow = row;
      }
      if (payload.media === 'file' && payload.proof && Number.isSafeInteger(payload.createdAt) &&
          Math.abs(Date.now() - payload.createdAt) < 600000) {
        s.proof = payload.proof; s.createdAt = payload.createdAt;
      }
      try {
        if (background) {
          if (globalThis.BjtuChatroomEngineLease?.draining) { endSession(s,'正在切换至前台，请重新发送',true); return; }
          if (s.syncId && s.type === 'file' && !await backgroundMode.canReceiveFile(s.size)) {
            if (!s.ended) endSession(s, '后台无法自动保存同步文件', true);
            return;
          }
          if (s.type !== 'file' || !await backgroundMode.canReceiveFile(s.size)) {
            if (s.ended) return;
            if (s.type === 'file') {
              showInvitation(s);
            } else {
              endSession(s,'后台不接受屏幕共享，请打开聊天室处理',true);
              void backgroundMode.notifyInvitation({peerId,media:s.type,name:s.name,reason:'请打开聊天室观看',sid}).catch(reportAutomatic);
            }
            return;
          }
          await acceptInvitation(s,true); return;
        }
        if (s.type === 'screen') {
          await acceptInvitation(s);
        } else if (s.syncId) {
          await acceptInvitation(s, true);
        } else {
          const {defaults,shouldAutoReceiveFile} = globalThis.BjtuChatroomSettings;
          const settings = await chrome.storage.local.get(defaults);
          if (s.ended) return;
          if (search || shouldAutoReceiveFile(s.size, settings))
            await acceptInvitation(s, true);
          else showInvitation(s);
        }
      } catch(error) { endSession(s, error.message || '接收未开始', true); throw error; }
      return;
    }
    if (!s || s.ended || (s.relay && ['offer','answer','ice'].includes(kind))) return;
    if (kind === 'cancel' || kind === 'reject') {
      clearFileFailure(s);
      const reason = s.type === 'file'
        ? (kind === 'reject' ? '对方已拒绝传输' : '对方已取消传输')
        : '对方已取消 / 拒绝';
      endSession(s, reason); return;
    }
    try {
      if(kind==='relay-open'&&!s.outgoing&&s.accepted&&canFallbackFile(s)){
        adoptFileFlow(s,payload);
        const channel=relayFileChannel(s,payload.directOnly===true);await signal(s,'relay-ready');channel.open();touch(s);
      }else if(kind==='relay-request'&&s.outgoing&&s.accepted&&canFallbackFile(s)){await offerFileFallback(s);
      }else if(kind==='relay-ready'&&s.type==='file'&&s.outgoing&&s.accepted&&s.relay){s.channel.open();touch(s);
      }else if(kind==='relay-data'&&s.type==='file'&&s.accepted&&s.relay){s.channel.receive(payload);
      }else if (kind === 'accept' && s.outgoing && !s.accepted) {
        s.accepted = true;
        if (s.type === 'file') s.peerFileCaps = readFileCaps(payload);
        s.status = '正在直连'; updateTransfer(s,s.status); touch(s); await startOffer(s,payload.sharedChannel);
      } else if (kind === 'offer' && !s.outgoing && s.accepted && !s.pc?.remoteDescription) {
        if(s.type==='file'&&typeof RTCPeerConnection!=='function'){await offerFileFallback(s);return;}
        if(s.type==='file') adoptFileFlow(s,payload);
        createPC(s);
        if (payload.description?.type !== 'offer' || typeof payload.description.sdp !== 'string' || payload.description.sdp.length > 262144) throw new Error('无效的直连邀请。');
        await s.pc.setRemoteDescription(payload.description);
        await drainCandidates(s);
        await s.pc.setLocalDescription(await s.pc.createAnswer());
        await signal(s, 'answer', { description: { type: s.pc.localDescription.type, sdp: s.pc.localDescription.sdp } });
      } else if (kind === 'answer' && s.outgoing && s.accepted && s.pc && !s.pc.remoteDescription) {
        if (payload.description?.type !== 'answer' || typeof payload.description.sdp !== 'string' || payload.description.sdp.length > 262144) throw new Error('无效的直连应答。');
        await s.pc.setRemoteDescription(payload.description); await drainCandidates(s);
      } else if (kind === 'ice' && s.accepted && payload.candidate) {
        if (JSON.stringify(payload.candidate).length > 8192) return;
        if (s.pc?.remoteDescription) await s.pc.addIceCandidate(payload.candidate);
        else if (s.candidates.length < 64) s.candidates.push(payload.candidate);
      }
    } catch (error) {
      if(['accept','offer','answer','ice'].includes(kind)){
        if(s.ended||s.relay)return;
        if(canFallbackFile(s)){
          try {await offerFileFallback(s);return;} catch {}
        }
      }
      endSession(s, '传输协商失败', true);throw error;
    }
  }
  async function drainCandidates(s) {
    for (const candidate of s.candidates.splice(0)) { if (s.ended) break; await s.pc.addIceCandidate(candidate); }
  }

  // Receiver bounds unacknowledged data to one negotiated flow-control window
  // and writes it in batches while credit slides forward. Old peers omit the
  // capability fields and keep the original 32 KiB chunk / 256 KiB window.
  function bindChannel(s, channel) {
    clearFileFailure(s);
    configureFileFlow(s);
    const chunkLimit = s.fileChunk, windowSize = s.fileWindow;
    s.pendingBytes = 0;
    s.sendBufferHigh = s.relay ? FILE_FLOW.relayBufferHigh : FILE_FLOW.bufferHigh;
    s.channel = channel; channel.binaryType = 'arraybuffer'; channel.bufferedAmountLowThreshold = 64 * 1024;
    channel.onopen = () => {
      if (s.ended || s.channel !== channel || s.startedAt != null) return;
      clearFileFailure(s);
      clearTimeout(s.fileRelayTimer);
      dismissRelayNotice(s);
      touch(s);
      s.status = s.relay ? (s.fileDirectOnly?'传输中（复用直连）':'传输中（服务器中转通道）') : s.reusedLink?'传输中（复用直连）':'传输中';
      s.startedAt = performance.now(); updateTransfer(s,s.status);
      if (!s.outgoing) {
        s.windowEnd = 0;
        s.chain = s.chain.then(() => {
          if (s.ended || s.channel !== channel) return;
          s.windowEnd = Math.min(s.size, windowSize);
          channel.send(JSON.stringify({ type: 'credit', end: s.windowEnd }));
        }).catch(() => endSession(s, '接收未开始', true));
      }
      else sendFile(s).catch((error) => { if (!s.ended) { reportAutomatic(error); noteFileFailure(s, '发送失败'); } });
    };
    channel.onmessage = ({ data }) => {
      if (s.ended) return;
      if (typeof data === 'string') {
        if (data.length > 1024) { endSession(s, '无效传输控制信息', true); return; }
        let control; try { control = JSON.parse(data); } catch { endSession(s, '无效传输控制信息', true); return; }
        if (s.outgoing) {
          if (control.type === 'credit' && Number.isSafeInteger(control.end) && control.end >= (s.credit || 0) && control.end <= s.size && control.end <= s.done + windowSize) { s.credit = control.end; s.wake?.(); }
          else if (control.type === 'complete' && s.done === s.size && s.sentEnd) {
            channel.send(JSON.stringify({ type: 'complete-ack' }));
            s.completed = true; s.status = '对方已完整接收'; updateTransfer(s);
            clearTimeout(s.timer); s.timer = setTimeout(() => endSession(s, s.status), 1000);
          }
        } else if (control.type === 'complete-ack' && s.completed) {
          endSession(s, s.completionText);
        } else if (control.type === 'end' && !s.gotEnd) {
          s.gotEnd = true;
          s.chain = s.chain.then(() => finishReceive(s)).catch((error) => { reportAutomatic(error); endSession(s, '保存失败', true); });
        }
        return;
      }
      if (s.outgoing || !(data instanceof ArrayBuffer) || data.byteLength > chunkLimit || data.byteLength === 0 || s.gotEnd || (s.queuedBytes || 0) + s.done + data.byteLength > s.windowEnd) {
        endSession(s, '接收到超出约定的文件数据', true); return;
      }
      s.queuedBytes = (s.queuedBytes || 0) + data.byteLength;
      s.pendingBytes += data.byteLength;
      (s.receiveChunks ||= []).push(data);
      touch(s);
      if (s.pendingBytes < FILE_FLOW.batch && s.done + s.queuedBytes < s.windowEnd) return;
      // Acknowledge credit as writes settle, rather than after a full window.
      const chunks = s.receiveChunks;
      const length = s.pendingBytes;
      s.receiveChunks = [];
      s.pendingBytes = 0;
      s.chain = s.chain.then(async () => {
        if (s.ended) return;
        const buffer = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { buffer.set(new Uint8Array(chunk),offset); offset += chunk.byteLength; }
        await s.writer.write(buffer);
        if (s.ended) return;
        s.done += length; s.queuedBytes -= length;
        const nextEnd = Math.min(s.size, s.done + windowSize);
        if (nextEnd > s.windowEnd) {
          s.windowEnd = nextEnd;
          channel.send(JSON.stringify({ type: 'credit', end: s.windowEnd }));
        }
        s.transferRenderTimer ??= setTimeout(() => {
          s.transferRenderTimer = null;
          if (!s.ended) updateTransfer(s);
        },250);
      }).catch((error) => { reportAutomatic(error); endSession(s, '接收或写入失败', true); });
    };
    const onChannelFailure = () => {
      if (s.ended || s.channel !== channel) return;
      noteFileFailure(s, '文件通道错误');
    };
    channel.onerror = onChannelFailure;
    channel.onclose = onChannelFailure;
  }
  function waitUntil(s, predicate) {
    if (s.ended) return Promise.reject(new DOMException('已取消', 'AbortError'));
    if (predicate()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const channel = s.channel;
      const cleanup = () => { channel.removeEventListener('bufferedamountlow', check); channel.removeEventListener('close', check); if (s.wake === check) s.wake = null; if (s.rejectWait === fail) s.rejectWait = null; };
      const fail = () => { cleanup(); reject(new DOMException('传输已取消', 'AbortError')); };
      const check = () => {
        if (s.ended || channel.readyState !== 'open') { fail(); return; }
        if (predicate()) { cleanup(); resolve(); }
      };
      s.wake = check; s.rejectWait = fail;
      channel.addEventListener('bufferedamountlow', check); channel.addEventListener('close', check); check();
    });
  }
  async function sendFile(s) {
    const channel = s.channel;
    const chunkSize = s.fileChunk || LIMIT.chunk;
    const highWater = s.sendBufferHigh || FILE_FLOW.bufferHigh;
    const readChunk = (from, to) => s.file.slice(from, to).arrayBuffer();
    let pending = readChunk(0, Math.min(chunkSize, s.size));
    pending.catch(() => {});
    try {
      while (!s.ended && s.done < s.size) {
        const end = Math.min(s.done + chunkSize, s.size);
        await waitUntil(s, () => channel.bufferedAmount <= highWater && (s.credit || 0) >= end);
        const chunk = await pending;
        pending = null;
        if (s.ended) return;
        channel.send(chunk); s.done = end; touch(s); updateTransfer(s);
        if (s.done < s.size) {
          // Overlap the next disk read with credit/backpressure waits; keep at
          // most one prefetched chunk (<= 64 KiB) in memory.
          const nextEnd = Math.min(s.done + chunkSize, s.size);
          pending = readChunk(s.done, nextEnd);
          pending.catch(() => {});
        }
      }
      if (s.ended) return;
      await waitUntil(s, () => channel.bufferedAmount <= channel.bufferedAmountLowThreshold);
      if (s.ended) return;
      s.sentEnd = true; channel.send(JSON.stringify({ type: 'end' }));
      s.status = '等待对方写入确认'; updateTransfer(s); touch(s);
    } finally {
      pending?.catch(() => {});
    }
  }
  async function finishReceive(s) {
    if (s.ended) return;
    if (s.done !== s.size || s.queuedBytes) throw new Error('文件不完整，已取消保存。');
    let file;
    await s.writer.close();
    s.writer = null;
    if (s.ended) return;
    s.saved = true;
    const downloadPath = String(s.savedPath || '');
    let ref;
    try {
      await s.message.mediaReady;
      ref = await globalThis.BjtuChatroomSettings.saveReceivedFile(s.message.id, s.handle, { downloadPath, privateName:s.privateName });
      const metadata = {id:s.message.id, file:{name:s.name, size:s.size}, fileHandleRef:ref, downloadPath, privateFile:!!s.privateName};
      await mutate('media-file-saved', metadata);
      Object.assign(s.message, metadata);
      if (s.privateName) globalThis.BjtuChatroomSettings.notifyDownloadsChanged();
    } catch (error) {
      if (ref) await globalThis.BjtuChatroomSettings.removeReceivedFile(ref).catch(reportAutomatic);
      if (s.privateName) {
        await s.downloads.removeEntry(s.privateName).catch(report);
        throw new Error('无法保存聊天室文件：' + error.message);
      }
      reportAutomatic(new Error('文件已写入，但保存历史引用失败：' + error.message));
    }
    if (!background) file = await s.handle.getFile().catch(error => { report(error); return null; });
    s.completed = true;
    s.completionText = s.savedPath ? `已保存到 ${s.savedPath}` : '已保存到聊天室，可从会话中打开';
    s.status = s.completionText; updateTransfer(s);
    if (s.syncId) void reportSyncFile(s, 'done', true);
    s.downloadProgress?.finish({completed:true});
    void previewFile(s, file).catch(report);
    try { s.channel.send(JSON.stringify({ type: 'complete' })); } catch {}
    // Do not close immediately after send(): the completion frame may still be
    // queued in SCTP. Wait for its acknowledgement, with a bounded grace period.
    clearTimeout(s.timer); s.timer = setTimeout(() => endSession(s, s.completionText), 5000);
  }
  const PREVIEW_TYPES = {
    png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',svg:'image/svg+xml',
    mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',m4a:'audio/mp4',flac:'audio/flac',
    mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',pdf:'application/pdf'
  };
  const TEXT_EXTENSIONS = new Set('txt md csv log json js mjs cjs ts tsx jsx css html htm xml svg yml yaml toml ini conf py ps1 sh bat c cpp h java rs go sql'.split(' '));
  const CODE_LANGUAGES = new Map(Object.entries({
    json:'json', js:'javascript', mjs:'javascript', cjs:'javascript', jsx:'javascript',
    ts:'typescript', tsx:'typescript', css:'css', xml:'xml', svg:'xml', yml:'yaml', yaml:'yaml',
    toml:'ini', ini:'ini', conf:'ini', py:'python', ps1:'powershell', sh:'bash', bat:'dos',
    c:'c', cpp:'cpp', h:'cpp', java:'java', rs:'rust', go:'go', sql:'sql'
  }));
  function textPreviewEnd(text, start) {
    let end = Math.min(text.length, start + 16384);
    let lines = 0, lastLineEnd = start;
    for (let i = start; i < end; i++) {
      if (text.charCodeAt(i) !== 10) continue;
      lastLineEnd = i + 1;
      if (++lines === 250) return lastLineEnd;
    }
    if (end < text.length && lastLineEnd > start + 8192) return lastLineEnd;
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end--;
    return end;
  }

  function appendTextFilePreview(preview, text, ext, size) {
    const content = node('div', undefined, 'message-text bjtu-markdown');
    const firstEnd = textPreviewEnd(text, 0);
    const partial = firstEnd < text.length;
    const prefix = text.slice(0, firstEnd);
    const language = CODE_LANGUAGES.get(ext);
    function renderPrefix() {
      if (ext === 'md' && !partial) content.innerHTML = markdown.parse(prefix);
      else if (language) content.innerHTML = BjtuMarkdown.renderCodeBlock(prefix, language);
      else content.replaceChildren(node('pre', prefix));
    }
    renderPrefix();
    preview.append(content);
    if (!partial) {
      requestAnimationFrame(() => setupMessageCollapse(content));
      return;
    }
    const prefixBytes = new TextEncoder().encode(prefix).byteLength;
    const expandLabel = `展示开头 ${bytes(prefixBytes)}，展开全文${bytes(size)}`;
    let frame = 0;
    requestAnimationFrame(() => setupMessageCollapse(content, { expandLabel, onToggle(expanded) {
      cancelAnimationFrame(frame);
      if (!expanded) {
        renderPrefix();
        content.scrollTop = 0;
        return;
      }
      const target = content.querySelector(language ? '.bjtu-md-codeblock code' : 'pre');
      let offset = firstEnd;
      function appendNext() {
        if (!content.isConnected) return;
        const end = textPreviewEnd(text, offset);
        const chunk = text.slice(offset, end);
        if (language) target.insertAdjacentHTML('beforeend', BjtuMarkdown.highlightCode(chunk, language));
        else target.append(chunk);
        offset = end;
        if (offset < text.length) frame = requestAnimationFrame(appendNext);
      }
      frame = requestAnimationFrame(appendNext);
    } }));
  }
  function previewType(name) { return PREVIEW_TYPES[String(name).split('.').pop().toLowerCase()] || ''; }
  function appendFileActions(s, preview) {
    preview.append(s.openButton);
    if (s.outgoing || (!s.message?.privateFile && !String(s.downloadPath || s.message?.downloadPath || '').startsWith('downloads/'))) return;
    s.deleteButton = button('删除', () => { void deleteReceivedFile(s); }, 'secondary file-delete');
    preview.append(s.deleteButton);
  }
  async function deleteReceivedFile(s) {
    if (!globalThis.confirm(`删除已保存的文件「${s.name}」？此操作无法撤销。`)) return;
    s.deleteButton.disabled = true;
    try {
      await globalThis.BjtuChatroomSettings.deleteReceivedFile(s.message.fileHandleRef);
      await mutate('media-file-deleted', {id:s.message.id});
      delete s.message.fileHandleRef;
      delete s.message.downloadPath;
      delete s.message.privateFile;
      s.downloadPath = '';
      s.savedPath = '';
      s.saved = false;
      s.completionText = '文件已删除';
      releaseResources(s);
      updateTransfer(s, '文件已删除');
      renderMessages();
    } catch (error) {
      s.deleteButton.disabled = false;
      report(error);
    }
  }
  function measureHtmlPreviewDocument(doc) {
    const root = doc?.documentElement;
    if (!root) return 0;
    const body = doc.body;
    let height = Math.max(root.offsetHeight || 0, root.getBoundingClientRect?.().height || 0);
    if (body) {
      height = Math.max(height, body.scrollHeight || 0, body.offsetHeight || 0);
      const bodyRect = body.getBoundingClientRect?.();
      if (bodyRect) height = Math.max(height, bodyRect.bottom);
      for (const element of body.querySelectorAll('*')) {
        const rect = element.getBoundingClientRect();
        if (rect.width || rect.height) height = Math.max(height, rect.bottom);
      }
    }
    return Math.ceil(height);
  }
  function htmlPreviewHeightLimit() {
    const height = $('messages')?.clientHeight || 0;
    return height > 0 ? Math.floor(height) : 0;
  }
  function applyHtmlPreviewHeight(frame) {
    const contentHeight = Number(frame.dataset.contentHeight || 0);
    if (!Number.isFinite(contentHeight) || contentHeight <= 0) return;
    const limit = htmlPreviewHeightLimit();
    const value = Math.min(100000, Math.max(1, Math.ceil(limit ? Math.min(contentHeight, limit) : contentHeight)));
    frame.style.maxHeight = limit ? `${limit}px` : 'none';
    if (frame.dataset.autoHeight === String(value)) return;
    frame.dataset.autoHeight = String(value);
    frame.style.height = `${value}px`;
    stickMessagesToBottom();
  }
  function setHtmlPreviewHeight(frame, height) {
    if (!Number.isFinite(height) || height <= 0) return;
    frame.dataset.contentHeight = String(Math.ceil(height));
    applyHtmlPreviewHeight(frame);
  }
  function applyAllHtmlPreviewHeights() {
    for (const frame of [...htmlPreviewFrames]) {
      if (!frame.isConnected) {
        htmlPreviewFrames.delete(frame);
        continue;
      }
      applyHtmlPreviewHeight(frame);
    }
    if (!htmlPreviewFrames.size) {
      htmlPreviewMessagesObserver?.disconnect();
      htmlPreviewMessagesObserver = null;
    }
  }
  function trackHtmlPreviewFrame(frame) {
    htmlPreviewFrames.add(frame);
    if (htmlPreviewMessagesObserver || typeof ResizeObserver !== 'function') return;
    const messages = $('messages');
    if (!messages) return;
    htmlPreviewMessagesObserver = new ResizeObserver(applyAllHtmlPreviewHeights);
    htmlPreviewMessagesObserver.observe(messages);
  }
  function untrackHtmlPreviewFrame(frame) {
    htmlPreviewFrames.delete(frame);
    if (!htmlPreviewFrames.size) {
      htmlPreviewMessagesObserver?.disconnect();
      htmlPreviewMessagesObserver = null;
    }
  }
  function attachMeasuredHtmlPreviewAutoSize(frame, text) {
    let resizeObserver = null, mutationObserver = null, scheduled = false, active = true;
    trackHtmlPreviewFrame(frame);
    frame.style.maxHeight = htmlPreviewHeightLimit() ? `${htmlPreviewHeightLimit()}px` : 'none';
    const measure = () => {
      scheduled = false;
      if (!active || !frame.isConnected) return;
      try {
        const doc = frame.contentDocument;
        if (!doc?.documentElement) return;
        setHtmlPreviewHeight(frame, measureHtmlPreviewDocument(doc));
      } catch {}
    };
    const schedule = () => {
      if (scheduled || !active) return;
      scheduled = true;
      requestAnimationFrame(measure);
    };
    const onLoad = () => {
      if (!active) return;
      resizeObserver?.disconnect(); mutationObserver?.disconnect();
      let doc;
      try { doc = frame.contentDocument; } catch { return; }
      if (!doc?.documentElement) return;
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(schedule);
        resizeObserver.observe(doc.documentElement);
        if (doc.body) resizeObserver.observe(doc.body);
      }
      if (typeof MutationObserver === 'function') {
        mutationObserver = new MutationObserver(schedule);
        mutationObserver.observe(doc.body || doc.documentElement, { subtree:true, childList:true, attributes:true, characterData:true });
      }
      doc.addEventListener('load', schedule, true);
      doc.addEventListener('transitionend', schedule, true);
      doc.addEventListener('animationend', schedule, true);
      doc.fonts?.ready?.then(schedule, () => {});
      measure();
      setTimeout(measure, 80);
      setTimeout(measure, 400);
    };
    frame.addEventListener('load', onLoad);
    frame.srcdoc = text;
    return () => {
      active = false;
      frame.removeEventListener('load', onLoad);
      resizeObserver?.disconnect(); mutationObserver?.disconnect();
      untrackHtmlPreviewFrame(frame);
    };
  }
  function attachScriptedHtmlPreviewAutoSize(frame, text) {
    const token = uuid();
    trackHtmlPreviewFrame(frame);
    frame.style.maxHeight = htmlPreviewHeightLimit() ? `${htmlPreviewHeightLimit()}px` : 'none';
    let initialized = false;
    const sendInit = () => {
      if (initialized) return;
      initialized = true;
      try {
        frame.contentWindow?.postMessage({
          type: 'bjtu-html-viewer-init',
          token,
          html: text,
          measure: true
        }, '*');
      } catch {
        initialized = false;
      }
    };
    const onMessage = event => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.type === 'bjtu-html-viewer-ready') {
        sendInit();
        return;
      }
      if (event.data?.type !== 'bjtu-chatroom-html-height' || event.data.token !== token) return;
      const height = Number(event.data.height);
      if (Number.isFinite(height) && height > 0) setHtmlPreviewHeight(frame, height);
    };
    globalThis.addEventListener('message', onMessage);
    // Render scripted HTML in a sandboxed extension page so inline scripts are
    // allowed without weakening the extension page's own CSP.
    frame.src = chrome.runtime.getURL('core/sandbox/html-viewer.html');
    return () => {
      globalThis.removeEventListener('message', onMessage);
      untrackHtmlPreviewFrame(frame);
    };
  }
  function prepareFileHtml(html) {
    if (!/<iframe\b/i.test(html)) return {html};
    const template = document.createElement('template');
    template.innerHTML = html;
    let player, changed = false;
    for (const frame of template.content.querySelectorAll('iframe[src]')) {
      const src = frame.getAttribute('src').trim();
      if (src.startsWith('//')) {
        frame.setAttribute('src', 'https:' + src);
        changed = true;
      }
      if (template.content.childElementCount !== 1 || template.content.firstElementChild !== frame ||
          template.content.textContent.trim()) continue;
      try {
        const url = new URL(frame.getAttribute('src'));
        if (url.origin === 'https://player.bilibili.com' && url.pathname === '/player.html' &&
            !url.username && !url.password) player = url.href;
      } catch {}
    }
    return {html:changed ? template.innerHTML : html, player};
  }
  async function previewFile(s, file) {
    if (background) return;
    if (!file || !s.card || s.message.preview || stopped || s.conversationId !== selected) return;
    if (s.outgoing) s.previewSource = file;
    const ext = s.name.split('.').pop().toLowerCase(), type = previewType(s.name);
    const preview = node('div', undefined, 'file-preview'); s.preview = preview; s.message.preview = preview;
    if (type) {
      s.previewURL = URL.createObjectURL(file.slice(0, file.size, type));
      const media = node(type.startsWith('image/') ? 'img' : type.startsWith('audio/') ? 'audio' : type.startsWith('video/') ? 'video' : 'iframe');
      media.src = s.previewURL;
      if (media instanceof HTMLImageElement) { media.alt = s.name; media.loading = 'lazy'; }
      if (media instanceof HTMLMediaElement) { media.controls = true; media.preload = 'metadata'; }
      // PDF Blob has a fixed application/pdf MIME type. Chromium's native PDF
      // viewer cannot run in a sandboxed iframe (plugins are disabled there).
      if (media instanceof HTMLIFrameElement) {
        media.title = s.name; media.loading = 'lazy';
      }
      preview.append(media);
      s.openButton = button('打开', () => {
        if (s.previewURL) globalThis.open(s.previewURL, '_blank', 'noopener,noreferrer');
      }, 'secondary file-open');
      appendFileActions(s, preview);
    } else if (TEXT_EXTENSIONS.has(ext)) {
      const text = await file.text();
      if (!previewCurrent(s, preview)) return;
      const isHtml = ext === 'html' || ext === 'htm';
      function showHtml(source) {
        const {html, player} = prepareFileHtml(source);
        const makeFrame = allowScripts => {
          s.htmlPreviewCleanup?.(); s.htmlPreviewCleanup = null;
          const frame = node('iframe', undefined, 'file-html-preview');
          frame.title = s.name;
          frame.allowFullscreen = true;
          if (allowScripts && player) {
            frame.classList.add('file-bili-player');
            frame.src = player;
            return frame;
          }
          // Script-free previews need same-origin only so the parent can read
          // the rendered document size; scripts remain blocked by the sandbox.
          if (!allowScripts) frame.setAttribute('sandbox', 'allow-same-origin');
          frame.setAttribute('referrerpolicy', 'no-referrer');
          s.htmlPreviewCleanup = allowScripts
            ? attachScriptedHtmlPreviewAutoSize(frame, html)
            : attachMeasuredHtmlPreviewAutoSize(frame, html);
          return frame;
        };
        preview.replaceChildren(makeFrame(false));
        s.scriptButton = button('启用脚本', () => {
          if (!previewCurrent(s, preview)) return;
          const current = preview.querySelector('iframe.file-html-preview');
          if (!current) return;
          current.replaceWith(makeFrame(true));
          s.scriptButton.disabled = true;
          s.scriptButton.textContent = '脚本已启用';
        }, 'secondary file-script');
        s.scriptButton.title = '在隔离沙箱中允许运行此 HTML 的脚本';
        preview.append(s.scriptButton);
      }
      if (isHtml) showHtml(text);
      else {
        appendTextFilePreview(preview, text, ext, file.size);
        if (ext === 'md') {
          const enable = button('启用 HTML', () => {
            if (!previewCurrent(s, preview)) return;
            const renderer = BjtuMarkdown.createRenderer();
            renderer.html = token => token.text;
            showHtml(BjtuMarkdown.createParser({renderer}).parse(text));
            preview.append(enable, s.openButton);
            if (s.deleteButton) preview.append(s.deleteButton);
            enable.disabled = true;
            enable.textContent = 'HTML 已启用';
          }, 'secondary file-script');
          preview.append(enable);
        }
      }
      if (isHtml) {
        s.openButton = button('打开', () => {
          if (!globalThis.BjtuHtmlViewer?.open) throw new Error('HTML 查看器不可用');
          globalThis.BjtuHtmlViewer.open(text, s.name);
        }, 'secondary file-open');
      } else {
        s.previewURL = URL.createObjectURL(file.slice(0, file.size, 'text/plain'));
        s.openButton = button('打开', () => {
          if (s.previewURL) globalThis.open(s.previewURL, '_blank', 'noopener,noreferrer');
        }, 'secondary file-open');
      }
      appendFileActions(s, preview);
    } else {
      s.previewURL = URL.createObjectURL(file.slice(0, file.size, 'application/octet-stream'));
      s.openButton = button('打开', () => {
        const link = node('a'); link.href = s.previewURL; link.download = s.name; link.hidden = true;
        document.body.append(link); link.click(); link.remove();
      }, 'secondary file-open');
      appendFileActions(s, preview);
    }
    if (!previewCurrent(s, preview)) { if (s.preview === preview) releasePreview(s); return; }
    s.card.append(preview);
    stickMessagesToBottom();
  }
  function previewCurrent(s, preview) {
    return !stopped && s.preview === preview && s.conversationId === selected &&
      (savedPreviews.get(s.message.id) === s || mediaMessages.get(s.message.id) === s.message);
  }
  async function discardPartialDownload(s) {
    if (s.type !== 'file' || s.outgoing) return;
    // Cancellation may arrive before the placeholder is returned, or while
    // a write/close still holds the file open. Clean up once both have settled.
    await Promise.allSettled([s.downloadSetup,s.chain]);
    if (s.writer) { const writer = s.writer; s.writer = null; await writer.abort().catch(() => {}); }
    if (!s.completed && !s.saved && s.downloads && s.filename) {
      await globalThis.BjtuChatroomSettings.discardDownload(s);
    }
  }
  function releasePreview(s) {
    s.htmlPreviewCleanup?.(); s.htmlPreviewCleanup = null;
    s.openButton?.remove(); s.openButton = null;
    s.deleteButton?.remove(); s.deleteButton = null;
    s.scriptButton?.remove(); s.scriptButton = null;
    if (s.previewURL) { URL.revokeObjectURL(s.previewURL); s.previewURL = null; }
    if (s.message?.preview === s.preview) s.message.preview = null;
    s.preview?.remove(); s.preview = null;
  }
  function releaseResources(s) {
    s.previewSource = null;
    releasePreview(s);
  }
  function clearLocalMedia(conversationId) {
    for (const [id, task] of savedPreviews) if (task.conversationId === conversationId) { releaseResources(task); savedPreviews.delete(id); }
    for (const message of [...mediaMessages.values()]) {
      if (message.conversationId !== conversationId) continue;
      removeLocalMedia(message);
    }
  }
  function removeLocalMedia(message) {
    if (broadcast && message.id === state.self.id + ':' + broadcast.messageId) stopCapture();
    mediaMessages.delete(message.id);
    for (const task of message.sessions.values()) { endSession(task, '会话记录已清空', true); releaseResources(task); }
    message.card.remove();
    const index = transferHistory.indexOf(message); if (index >= 0) transferHistory.splice(index,1);
  }
  function archiveMediaMessage(message) {
    if (broadcast && message?.id === state.self.id + ':' + broadcast.messageId) {
      for (const [key,task] of message.sessions) if (task.ended) message.sessions.delete(key);
      message.plannedCount = message.sessions.size;
      if (!message.sessions.size) message.screenInfo.textContent = '正在共享屏幕，等待群成员返回';
      return;
    }
    if (!message || message.archived || message.sessions.size < message.plannedCount ||
        [...message.sessions.values()].some(task => !task.ended)) return;
    message.archived = true; transferHistory.push(message);
    if (message.screenInfo) {
      clearInterval(message.statsTimer);
      if (message.previewToggle) closeScreenPreview(message);
      else if (message.video) message.video.srcObject = null;
      message.previewToggle?.remove();
      message.screenInfo.textContent = '屏幕共享已结束'; message.screenStop.disabled = true;
    }
    while (transferHistory.length > LIMIT.history) {
      const old = transferHistory.shift();
      for (const task of old.sessions.values()) releaseResources(task);
      old.card.remove(); mediaMessages.delete(old.id);
    }
  }
  function endSession(s, reason = '已结束', notify = false, notifyKind = 'cancel') {
    if (!s || s.ended) return;
    const syncStatus = s.syncId && s.syncTaskId ? (s.completed ? 'done' : 'failed') : null;
    if (notify && online && !s.queued) signal(s, notifyKind).catch(() => {});
    s.ended = true; s.status = reason; clearTimeout(s.timer);clearTimeout(s.fileRelayTimer);clearFileFailure(s);
    if (syncStatus) void reportSyncFile(s, syncStatus, true, syncStatus === 'failed' ? reason : '');
    if (s.queueItem) {
      if (!stopped && s.pendingId) takePendingFile(s);
      const index = fileSendQueue.indexOf(s.queueItem);
      if (index >= 0) fileSendQueue.splice(index,1);
      s.queueItem = null;
      if (s.message?.authorize && !pendingTasks(s.message).length) s.message.authorize.remove();
    }
    dismissRelayNotice(s);
    clearTimeout(s.transferRenderTimer);
    s.receiveChunks = null;
    s.pendingBytes = 0;
    closeFileInvitation(s);
    closedSessions.set(s.id, Date.now());
    while (closedSessions.size > 128) closedSessions.delete(closedSessions.keys().next().value);
    s.rejectWait?.(); s.wake = null; s.file = null; s.candidates.length = 0;
    s.inviteCard?.remove();
    if (s.video && (!s.outgoing || ![...s.message.sessions.values()].some(task => task !== s && !task.ended))) s.video.srcObject = null;
    s.remoteStream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (s.channel) { s.channel.onopen = s.channel.onmessage = s.channel.onclose = s.channel.onerror = null; s.channel.close(); }
    releaseSharedFile(s);
    if (s.pc) { s.pc.onicecandidate = s.pc.onconnectionstatechange = s.pc.ontrack = s.pc.ondatachannel = null; s.pc.close(); }
    s.screenRate?.remove();
    s.channel = s.pc = s.remoteStream = null;
    s.downloadProgress?.update(s.done,s.size);
    void discardPartialDownload(s).catch(reportAutomatic).finally(() => s.downloadProgress?.finish({completed:s.completed === true}));
    if (!s.completed) releaseResources(s);
    sessions.delete(s.id); updateTransfer(s, reason);
    if (s.card) {
      s.cancelButton?.remove();
      if (s.type === 'file' && !s.progress) s.card.append(node('p', `文件「${s.name}」 · ${reason}`, 'muted'));
      if (s.offerCard) scheduleFileOfferClose(s);
      else if (s.originalFile && !s.completed) mediaMessages.delete(s.originalFile.id);
      else archiveMediaMessage(s.message);
    }
    if (s.type === 'screen' && s.outgoing && capture && !broadcast && !sharingPending && ![...sessions.values()].some((item) => item.type === 'screen' && item.outgoing)) stopCapture();
    scheduleFileDrain();
    renderMessages();
  }
  function closeScreenPreview(message) {
    message.previewTrack?.stop();
    message.previewTrack = null;
    message.previewSettings = null;
    if (message.video) {
      message.video.srcObject = null;
      message.video.remove();
      message.video = null;
    }
    message.previewToggle.textContent = '显示预览';
  }
  function openScreenPreview(message) {
    if (!capture || message.archived || message.video) return;
    const video = message.video = node('video');
    video.autoplay = video.playsInline = video.muted = true;
    message.previewTrack = capture.getVideoTracks()[0].clone();
    video.srcObject = new MediaStream([message.previewTrack]);
    message.screenCard.insertBefore(video,message.screenInfo);
    message.previewToggle.textContent = '关闭预览';
    void tuneScreenShare(message);
  }
  function updateScreenRate(s, video) {
    const bytes = s.outgoing ? video?.bytesSent : video?.bytesReceived;
    const previous = s.rateSample;
    const sample = Number.isFinite(bytes) ? {id:video.id, bytes, time:video.timestamp} : null;
    s.rateSample = sample;
    let rate = '—';
    if (sample && previous?.id === sample.id && sample.time > previous.time && bytes >= previous.bytes) {
      const kbps = (bytes - previous.bytes) * 8 / (sample.time - previous.time);
      rate = kbps >= 1000 ? (kbps / 1000).toFixed(2) + ' Mbps' : kbps.toFixed(1) + ' kbps';
    }
    s.screenRate.textContent = nameOf(s.peerId) + (s.outgoing ? ' · ↑ 上行 ' : ' · ↓ 下行 ') + rate;
  }
  async function tuneScreenShare(message) {
    if (message.tuning || message.archived) return;
    message.tuning = true;
    try {
      const viewers = [...message.sessions.values()].filter(s => {
        if (s.ended || !s.screenRate) return false;
        if (s.pc?.connectionState === 'connected') return true;
        updateScreenRate(s,null);
        return false;
      });
      const samples = await Promise.all(viewers.map(async s => {
        const pc = s.pc;
        const stats = await pc.getStats().catch(() => null);
        if (s.pc !== pc || s.ended) return null;
        if (!stats) { updateScreenRate(s,null); return null; }
        const reports = [...stats.values()];
        const type = s.outgoing ? 'outbound-rtp' : 'inbound-rtp';
        const video = reports.find(r => r.type === type && r.kind === 'video');
        updateScreenRate(s,video);
        if (!s.outgoing) return null;
        const transport = reports.find(r => r.type === 'transport' && r.selectedCandidatePairId);
        const bitrate = stats.get(transport?.selectedCandidatePairId)?.availableOutgoingBitrate;
        return {sender:pc.getSenders().find(sender => sender.track?.kind === 'video'),bitrate,video};
      }));
      if (message.archived || !capture || !message.previewToggle) return;
      // Each peer has an independent bandwidth estimate, not a common uplink budget.
      const share = samples.length > 1 && samples.every(r => r?.bitrate > 0)
        ? Math.round(samples.reduce((sum,r) => sum + r.bitrate,0) / samples.length) : null;
      for (const sample of samples) {
        if (!sample?.sender) continue;
        const params = sample.sender.getParameters();
        const encoding = params.encodings?.[0];
        if (!encoding || (share === null ? encoding.maxBitrate == null :
            Math.abs(encoding.maxBitrate - share) < share * 0.05)) continue;
        if (share === null) delete encoding.maxBitrate;
        else encoding.maxBitrate = share;
        void sample.sender.setParameters(params).catch(() => {});
      }
      const track = message.previewTrack;
      if (!track) return;
      const constraints = {};
      for (const [key,field] of [['width','frameWidth'],['height','frameHeight'],['frameRate','framesPerSecond']]) {
        const values = samples.map(r => r?.video?.[field]).filter(v => v > 0);
        if (values.length) constraints[key] = {max:Math.min(...values)};
      }
      const signature = JSON.stringify(constraints);
      if (signature !== message.previewSettings) {
        await track.applyConstraints(constraints);
        if (message.previewTrack === track) message.previewSettings = signature;
      }
    } catch (error) {
      if (!message.archived) console.debug('屏幕共享自适应调整失败',error);
    } finally { message.tuning = false; }
  }
  function renderScreenMessage(s) {
    createMediaMessage(s);
    const message = s.message;
    if (!message.screenCard) {
      message.screenCard = node('div', undefined, 'screen');
      message.screenInfo = node('p', s.outgoing ? '正在共享屏幕' : '正在连接屏幕…', 'muted');
      message.screenStop = button(s.outgoing ? '停止共享' : '停止观看', () => {
        if (s.outgoing) return stopCapture();
        message.dismissed = true;
        for (const task of message.sessions.values()) endSession(task, '屏幕共享已停止', true);
      });
      message.screenCard.append(node('strong', s.outgoing ? '共享屏幕' : `${nameOf(s.peerId)} 的屏幕`), message.screenInfo, message.screenStop);
      if (s.outgoing) {
        message.previewToggle = button('关闭预览', () =>
          message.video ? closeScreenPreview(message) : openScreenPreview(message));
        message.screenCard.append(message.previewToggle);
        openScreenPreview(message);
      }
      message.statsTimer = setInterval(() => void tuneScreenShare(message), 2000);
      message.card.append(message.screenCard);
    }
    s.screenCard = message.screenCard; s.screenInfo = message.screenInfo;
    if (!s.screenRate) {
      s.screenRate = node('div', undefined, 'muted');
      message.screenCard.insertBefore(s.screenRate, message.screenStop);
      updateScreenRate(s,null);
    }
  }
  function showScreen(s, stream) {
    renderScreenMessage(s);
    if (s.outgoing) {
      s.screenInfo.textContent = '正在共享你的屏幕';
      return;
    }
    if (!s.message.video) {
      const video = node('video'); video.autoplay = true; video.playsInline = true; video.controls = true;
      video.muted = s.outgoing; s.message.video = video;
      s.screenCard.insertBefore(video, s.screenInfo);
    }
    s.video = s.message.video;
    s.screenInfo.textContent = '正在观看屏幕';
    s.video.srcObject = stream;
    s.video.play().catch(() => toast('请点击视频上的播放按钮开始观看。', true));
  }
  async function shareScreen() {
    if (capture || sharingPending) return;
    if (engineClient && !engineClient.mediaOwner) throw new Error('另一个聊天室窗口正在使用媒体传输，请在该窗口共享屏幕。');
    const conversationId = selected;
    const targets = screenRecipients();
    const audience = new Set(conversationId === 'public' ? state.peers.map(p => p.id) : currentRoom()?.members);
    if (!targets.length) throw new Error(recipients().length
      ? '对方当前仅后台在线，无法共享屏幕。' : '请先选择有在线成员的私聊或群聊。');
    if (sessions.size + targets.length > LIMIT.sessions) throw new Error('屏幕接收成员过多，请先结束部分会话。');
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('当前浏览器不支持屏幕共享。');
    // Called synchronously by the click handler; never from transport events.
    sharingPending = true; updateConversation();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      if (stopped || !online || (embedded && !embeddedVisible)) { stream.getTracks().forEach((t) => t.stop()); return; }
      capture = stream; updateConversation();
      for (const track of stream.getTracks()) track.onended = stopCapture;
      const messageId = uuid();
      const tasks = targets.map(peerId => makeSession(uuid(), peerId, 'screen', true, {conversationId, messageId, recipientsCount: targets.length}));
      if (!conversationId.startsWith('peer:')) broadcast = {conversationId, messageId, audience, viewers:new Set(targets)};
      for (const task of tasks) showScreen(task, stream);
      for (const s of tasks) {
        if (!capture) break;
        try { await signal(s, 'invite', { media: 'screen', conversationId, messageId }); } catch (error) { endSession(s, '共享邀请失败'); report(error); }
      }
    } finally {
      sharingPending = false; updateConversation();
      if (capture && !broadcast && ![...sessions.values()].some((s) => s.type === 'screen' && s.outgoing)) stopCapture();
    }
  }
  function stopCapture() {
    const message = broadcast && mediaMessages.get(state.self.id + ':' + broadcast.messageId);
    broadcast = null;
    const stream = capture; capture = null;
    stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    for (const s of [...sessions.values()]) if (s.type === 'screen' && s.outgoing) endSession(s, '屏幕共享已停止', true);
    archiveMediaMessage(message);
    $('stop-screen').hidden = true; updateConversation();
  }

  listen('conversation-title','change', () => {
    const input = $('conversation-title'), id = input.dataset.conversationId, value = input.value.trim();
    if (!id || value === input.dataset.initialValue) return;
    const pending = {id,value}; pendingTitle = pending;
    void mutate('conversation-remark',{conversationId:id,remark:value}).then(() => refreshState()).catch(report).finally(() => {
      if (pendingTitle === pending) pendingTitle = null;
      updateConversation();
    });
  });
  listen('conversation-title','keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); $('conversation-title').value = $('conversation-title').dataset.initialValue || ''; $('conversation-title').blur(); }
    else if (event.key === 'Enter') { event.preventDefault(); $('conversation-title').blur(); $('message').focus(); }
  });
  listen('block-peer','click', () => {
    const peerId = selected.slice(5), peer = state.peers.find(item => item.id === peerId);
    if (peer) void mutate('block',{peerId,blocked:!peer.blocked}).catch(report);
  });
  listen('delete-friend','click', () => {
    if (!selected.startsWith('peer:')) return;
    const peerId = selected.slice(5), peer = state.peers.find(item => item.id === peerId);
    void mutate(peer?.friend ? 'friend-delete' : 'friend-request', {peerId}).catch(report);
  });
  listen('clear-history','click', () => {
    const conversationId = selected;
    if (conversationId) sidebar.confirmClear(() => mutate('conversation-clear',{conversationId}));
  });
  listen('mute-conversation','change', () => { if (selected) void mutate('conversation-mute',{conversationId:selected,muted:$('mute-conversation').checked}).catch(report); });
  listen('conversation-members-toggle', 'click', () => {
    if (expandedMembers.has(selected)) expandedMembers.delete(selected); else expandedMembers.add(selected);
    $('conversation-members').classList.toggle('expanded', expandedMembers.has(selected)); updateMembersToggle();
  });
  const membersObserver = new ResizeObserver(updateMembersToggle);
  membersObserver.observe($('conversation-members'));
  const editMessageAuthor = event => {
    const header = event.target.closest?.('.message-author-name')?.closest('.message-author');
    if (header) { event.preventDefault(); sidebar.editPerson(header.dataset.senderId); }
  };
  listen('messages', 'click', editMessageAuthor);
  listen('messages', 'keydown', event => { if (event.key === 'Enter' || event.key === ' ') editMessageAuthor(event); });
  async function disconnect() {
    backgroundMode?.pauseReconnect?.();
    stopReading();
    try { await action('mark-offline'); } catch {}
    await globalThis.BjtuChatroomLink?.close();
    stopCapture();
    endAllTransfers('连接已断开', { preserveQueued: true });
    $('pair-input').value = '';
    $('pair-status').textContent = '已断开。可重新生成邀请或点击扫描。';
    scheduleState();
  }
  listen('message-form', 'submit', async (event) => {
    event.preventDefault(); const input = $('message'), text = input.value, conversationId = selected;
    if (!text.trim() || !online || !selected || isLeftGroup() || sendInFlight) return;
    if (messageBytes() > MESSAGE_FILE_LIMIT) { enforceMessageLimit(); updateSendButton(); return; }
    const snapshot = text;
    sendInFlight = true; updateSendButton();
    clearSharedDraft();
    try {
      await mutate('send-message', { conversationId, text });
      if (selected === conversationId && input.value === snapshot) input.value = '';
      if (drafts.get(conversationId) === snapshot) drafts.delete(conversationId);
    } catch (error) { report(error); } finally { sendInFlight = false; updateSendButton(); updateDraftPreview(); }
  });
  listen('message','input', () => { if (!messageComposing) enforceMessageLimit(); updateDraftPreview(); });
  listen('message','compositionstart', () => { messageComposing = true; });
  listen('message','compositionend', () => { messageComposing = false; enforceMessageLimit(); updateDraftPreview(); });
  listen('draft-preview','change', () => {
    updateDraftPreview(); renderMessages(); void chrome.storage.local.set({chatroomDraftPreviewEnabled:$('draft-preview').checked});
  });
  listen('share-draft','change', () => {
    if ($('share-draft').checked) publishDraft(); else clearSharedDraft();
  });
  $('draft-preview').checked = (await chrome.storage.local.get('chatroomDraftPreviewEnabled')).chatroomDraftPreviewEnabled === true;
  let sendShortcut = 'enter';
  const updateSendShortcut = value => {
    sendShortcut = value === 'ctrl-enter' ? value : 'enter'; $('send-shortcut').value = sendShortcut;
    $('message').placeholder = sendShortcut === 'enter'
      ? '输入消息，Enter 发送，Ctrl+Enter / Shift+Enter 换行；支持 Markdown 语法'
      : '输入消息，Ctrl+Enter 发送，Enter / Shift+Enter 换行；支持 Markdown 语法';
  };
  updateSendShortcut((await chrome.storage.local.get('chatroomSendShortcut')).chatroomSendShortcut);
  listen('send-shortcut','change', () => { updateSendShortcut($('send-shortcut').value); void chrome.storage.local.set({chatroomSendShortcut:sendShortcut}); });
  {
    const readPrefs = await chrome.storage.local.get(['chatroomReadRate', 'chatroomReadVoice']);
    readRate = normalizeReadRate(readPrefs.chatroomReadRate);
    readVoice = String(readPrefs.chatroomReadVoice || '');
  }
  updateReadRateLabels();
  document.addEventListener('pointerdown', event => {
    if (!readRateUi.popover || readRateUi.popover.hidden) return;
    if (readRateUi.popover.contains(event.target) || event.target.closest?.('.bjtu-message-read-rate-btn')) return;
    closeReadRatePopover();
  }, { capture: true, signal: uiAbort.signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') closeReadRatePopover(); }, { signal: uiAbort.signal });
  window.addEventListener('scroll', () => { if (readRateUi.popover && !readRateUi.popover.hidden) positionReadRatePopover(); }, { capture: true, signal: uiAbort.signal });
  window.addEventListener('resize', () => { if (readRateUi.popover && !readRateUi.popover.hidden) positionReadRatePopover(); }, { signal: uiAbort.signal });
  listen('message', 'keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    if (!event.shiftKey && (sendShortcut === 'ctrl-enter' ? event.ctrlKey : !event.ctrlKey)) {
      event.preventDefault(); $('message-form').requestSubmit();
    } else if (event.ctrlKey) {
      event.preventDefault(); const input = $('message'); input.setRangeText('\n',input.selectionStart,input.selectionEnd,'end'); input.dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
  listen('invite-group', 'click', () => sidebar.groupEditor(true));
  listen('rename-group', 'click', () => sidebar.renameGroup());
  listen('leave-group', 'click', () => sidebar.leaveGroup());
  listen('pick-file', 'click', () => {
    if (typeof window.showOpenFilePicker !== 'function') { $('file-picker').click(); return; }
    window.showOpenFilePicker({multiple: true}).then(async handles => {
      const entries = [];
      for (const handle of handles) entries.push({file: await handle.getFile(), handle});
      if (entries.length) await offerFiles(entries);
    }).catch(error => { if (error?.name !== 'AbortError') report(error); });
  });
  listen('file-picker', 'change', () => { const files = Array.from($('file-picker').files || []); $('file-picker').value = ''; if (files.length) offerFiles(files).catch(report); });
  listen('paste-message-file', 'click', () => { offerPastedContent().catch(report); });
  const composer = $('message-form');
  let internalComposerDrag = false;
  const dropKind = dataTransfer => {
    const types = Array.from(dataTransfer?.types || []);
    if (types.includes('Files')) return 'files';
    if (types.includes('text/html') || types.includes('text/plain')) return 'text';
    return '';
  };
  const clearComposerDrag = () => composer.classList.remove('is-dragover', 'is-dragover-text', 'is-dragover-invalid');
  const showComposerDrag = kind => {
    clearComposerDrag();
    composer.classList.add(kind === 'files' ? 'is-dragover' : kind === 'text' ? 'is-dragover-text' : 'is-dragover-invalid');
  };
  function readDroppedEntry(entry) {
    return new Promise(resolve => {
      if (entry?.isFile) {
        try { entry.file(file => resolve([{file, handle:null}]), () => resolve([])); }
        catch { resolve([]); }
        return;
      }
      if (!entry?.isDirectory) { resolve([]); return; }
      let reader;
      try { reader = entry.createReader(); } catch { resolve([]); return; }
      const children = [];
      const readBatch = () => {
        try {
          reader.readEntries(async batch => {
            if (!batch.length) {
              const nested = await Promise.all(children.map(readDroppedEntry));
              resolve(nested.flat());
              return;
            }
            children.push(...batch);
            readBatch();
          }, () => resolve([]));
        } catch { resolve([]); }
      };
      readBatch();
    });
  }
  async function readDroppedHandle(handle) {
    if (handle?.kind === 'file') {
      try { return [{file: await handle.getFile(), handle}]; }
      catch { return []; }
    }
    if (handle?.kind !== 'directory') return [];
    const files = [];
    try {
      for await (const child of handle.values()) files.push(...await readDroppedHandle(child));
    } catch {}
    return files;
  }
  async function droppedFileItems(dataTransfer) {
    const tasks = Array.from(dataTransfer?.items || []).filter(item => item.kind === 'file').map(item => (async () => {
      let entry = null, handlePromise = null, file = null;
      try { entry = item.webkitGetAsEntry?.() || null; } catch {}
      try { handlePromise = item.getAsFileSystemHandle?.() || null; } catch {}
      try { file = item.getAsFile?.() || null; } catch {}
      if (handlePromise) {
        try {
          const handle = await handlePromise;
          const files = handle ? await readDroppedHandle(handle) : [];
          if (files.length) return files;
        } catch {}
      }
      if (entry) {
        try {
          const files = await readDroppedEntry(entry);
          if (files.length) return files;
        } catch {}
      }
      return file ? [{file, handle:null}] : [];
    })());
    const items = (await Promise.all(tasks)).flat();
    if (items.length) return items;
    return Array.from(dataTransfer?.files || []).map(file => ({file, handle:null}));
  }
  function droppedTextFile(dataTransfer) {
    const types = Array.from(dataTransfer?.types || []);
    const timestampedName = extension => globalThis.BjtuClipboardFiles?.timestampedTextName?.(extension)
      || `粘贴内容-${new Date().toISOString().replace(/[-:.Z]/g, '')}.${extension}`;
    if (types.includes('text/html')) {
      const html = dataTransfer.getData('text/html');
      if (html) return new File([html], timestampedName('html'), {type:'text/html;charset=utf-8'});
    }
    if (types.includes('text/plain')) {
      const text = dataTransfer.getData('text/plain');
      if (text) return new File([text], timestampedName('md'), {type:'text/markdown;charset=utf-8'});
    }
    return null;
  }
  listen('message-form', 'dragstart', event => {
    internalComposerDrag = !!event.target?.closest?.('textarea,input,[contenteditable="true"]');
  });
  listen('message-form', 'dragend', () => { internalComposerDrag = false; clearComposerDrag(); });
  listen('message-form', 'dragenter', event => {
    if (internalComposerDrag) return;
    event.preventDefault(); showComposerDrag(dropKind(event.dataTransfer));
  });
  listen('message-form', 'dragover', event => {
    if (internalComposerDrag) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; showComposerDrag(dropKind(event.dataTransfer));
  });
  listen('message-form', 'dragleave', event => {
    if (event.relatedTarget && composer.contains(event.relatedTarget)) return;
    clearComposerDrag();
  });
  listen('message-form', 'drop', event => {
    if (internalComposerDrag) { internalComposerDrag = false; clearComposerDrag(); return; }
    const dataTransfer = event.dataTransfer;
    const kind = dropKind(dataTransfer);
    event.preventDefault(); clearComposerDrag();
    if (!kind) return;
    if (!online || !fileRecipients().length) { toast('当前没有可发送的对象。'); return; }
    if (kind === 'text') {
      const file = droppedTextFile(dataTransfer);
      if (!file) { toast('未找到可发送的文本或 HTML 内容'); return; }
      pastedFileEntry(file).then(entry => offerFiles([entry])).catch(report);
      return;
    }
    droppedFileItems(dataTransfer).then(entries => {
      if (!entries.length) { toast('未找到可发送的文件'); return; }
      return offerFiles(entries);
    }).catch(report);
  });
  for (const id of ['share-screen', 'share-draft']) {
    listen(id + '-wrap', 'click', event => {
      if (!$(id).disabled || !selected || screenRecipients().length) return;
      event.preventDefault();
      toast('对方必须在前台打开聊天室才可使用此功能');
    });
  }
  listen('sync-history', 'click', () => openSyncDraft());
  listen('share-screen', 'click', () => { shareScreen().catch(report); });
  listen('stop-screen', 'click', stopCapture);
  if (embedded) window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    if (event.data?.type === 'BJTU_CHATROOM_NAVIGATE') {
      const conversationId = String(event.data.conversationId || '');
      if (conversationId) { embeddedVisible = true; syncWindowVisibility(); chooseConversation(conversationId, {interactive:true}); }
      return;
    }
    if (event.data?.type !== 'BJTU_CHATROOM_WINDOW_VISIBILITY') return;
    embeddedVisible = event.data.visible === true;
    syncWindowVisibility();
    if (!embeddedVisible) { stopCapture(); stopReading(); clearSharedDraft(); notifyPendingFileInvitations(); }
    else { scheduleState(); if (online) {void action('scan').catch(reportAutomatic); publishDraft();} void markConversationRead(); }
    if(selected==='llm')updateConversation();
  }, { signal: uiAbort.signal });
  window.addEventListener('message',event=>{
    const frame=$('chatroom-llm-frame');
    if(!frame || event.source!==frame.contentWindow || event.origin!==location.origin)return;
    if(event.data?.type==='BJTU_LLM_RENAME'){
      void mutate('conversation-remark',{conversationId:'llm',remark:String(event.data.remark||'').trim().slice(0,80)}).then(()=>refreshState()).then(()=>updateConversation()).catch(report);return;
    }
    if(event.data?.type==='BJTU_LLM_TOAST'){
      const message=String(event.data.message||'').slice(0,240);
      if(message)toast(message);
      return;
    }
    if(event.data?.type!=='BJTU_LLM_EDIT_NAME')return;
    if(event.data.role==='user')sidebar.editPerson(state.self.id);
    else sidebar.editAssistant();
  },{signal:uiAbort.signal});
  window.addEventListener('bjtu-chatroom-transport-ready', () => attachTransport().catch(reportAutomatic), { signal: uiAbort.signal });
  window.addEventListener('focus', () => { syncWindowVisibility(); void markConversationRead(); }, {signal:uiAbort.signal});
  const checkAfterBlur = () => { syncWindowVisibility(); setTimeout(() => { if (!stopped) notifyPendingFileInvitations(); }, 0); };
  window.addEventListener('blur', checkAfterBlur, {signal:uiAbort.signal});
  if (embedded) { try {
    parent.addEventListener('focus', syncWindowVisibility, {signal:uiAbort.signal});
    parent.addEventListener('blur', checkAfterBlur, {signal:uiAbort.signal});
    parent.document.addEventListener('visibilitychange', syncWindowVisibility, {signal:uiAbort.signal});
  } catch {} }
  document.addEventListener('visibilitychange', () => {
    syncWindowVisibility();
    if(selected==='llm')updateConversation();
    void markConversationRead();
    if (document.visibilityState !== 'visible') { stopReading(); notifyPendingFileInvitations(); }
  }, {signal:uiAbort.signal});
  window.addEventListener('beforeunload', (event) => {
    if (background) return;
    if (sessions.size || fileSendQueue.length || capture) { event.preventDefault(); event.returnValue = ''; }
  }, { signal: uiAbort.signal });
  window.addEventListener('pagehide', () => {
    stopReading(); closeReadRatePopover(); syncUi.draft = null; syncUi.draftEl = null; syncUi.cards.clear(); syncUi.choices.clear();
    for (const state of syncUi.autoClose.values()) if (state.timer) clearInterval(state.timer);
    syncUi.autoClose.clear();
    clearSharedDraft(); clearInterval(draftHeartbeat); clearTimeout(draftRenderTimer); liveDrafts.clear();
    stopped = true; clearTimeout(stateTimer); clearTimeout(fileRetryTimer); fileRetryTimer = null; uiAbort.abort(); membersObserver.disconnect();
    globalThis.BjtuChatroomLink?.close();
    try { unsubscribe?.(); } catch {}
    unsubscribe = null; stopCapture();
    endAllTransfers('页面已关闭');
    for (const message of transferHistory) for (const s of message.sessions.values()) releaseResources(s);
    for (const task of savedPreviews.values()) releaseResources(task);
    savedPreviews.clear();
    pendingSignals.clear(); closedSessions.clear(); drafts.clear(); scrollPositions.clear(); mediaMessages.clear();
    for (const entry of pendingSyncInvites.values()) clearInterval(entry.timer);
    pendingSyncInvites.clear();
    clearTimeout(syncCatalogTimer); syncCatalogTimer = null;
    syncUi.catalogCache.clear(); syncUi.fileRates.clear();
    messagesResizeObserver?.disconnect(); messagesResizeObserver = null;
    messagesMutationObserver?.disconnect(); messagesMutationObserver = null;
    observedMessageCards.clear();
    sidebar.destroy();
  }, { once: true });
  sidebar = globalThis.BjtuChatroomSidebar.mount({
    root: $('sidebar-host'),
    getState: () => state,
    getSelected: () => selected,
    mutate: async (name, args) => {
      const result = await mutate(name, args);
      await refreshState();
      return result;
    },
    onSelect: chooseConversation,
    onDisconnect: disconnect, report
  });
  await sidebar.ready;
  globalThis.BjtuChatroomUi={
    confirmClear:callback=>sidebar.confirmClear(callback)
  };
  renderState(); connectionStatus(false);
  await attachTransport();
  backgroundMode?.setFileDecisionHandler(async ({peerId,sid,accept,offer}) => {
    if (offer) {
      const pending = pendingOffers.get(sid);
      if (!pending || pending.peerId !== peerId) return {ok:false,error:'文件寻求请求已失效。'};
      pending.finish(accept === true);
      return {ok:true};
    }
    const s = sessions.get(sid);
    if (!s || s.peerId !== peerId || s.ended || !s.waitingDecision || s.accepting || s.accepted)
      return {ok:false,error:'文件邀请已失效，请让对方重新发送。'};
    if (!accept) { endSession(s,'已拒绝',true,'reject'); return {ok:true}; }
    if (globalThis.BjtuChatroomEngineLease?.draining) return {ok:false,error:'邀请正在移交前台，请在聊天室内接收。',openChat:true,conversationId:s.conversationId};
    if (background && !await backgroundMode.canReceiveFile(s.size,true)) {
      await handoffInvitations([s]);
      return {ok:true,openChat:true,conversationId:s.conversationId};
    }
    try { await acceptInvitation(s,background); }
    catch (error) {
      endSession(s,error.message || '接收未开始',true);
      return {ok:false,error:error.message || '接收未开始',openChat:true,conversationId:s.conversationId};
    }
    return s.accepted ? {ok:true} : {ok:false,error:'保存文件失败，请打开聊天室后重新发送。',openChat:true,conversationId:s.conversationId};
  });
  // In proxy mode the background engine keeps pending invitations itself; the
  // handoff list is only meaningful when this page owns the engine.
  if (!background && !engineClient) await restoreInvitations();
  backgroundMode?.markReady();
  if (embedded) parent.postMessage({type:'BJTU_CHATROOM_WINDOW_READY'},location.origin);
  const requestedConversation = new URLSearchParams(location.search).get('conversation');
  if (requestedConversation) chooseConversation(requestedConversation);
  const consumeNavigation = async navigation => {
    if (background) return;
    const tab = await chrome.tabs.getCurrent();
    if (navigation?.tabId === tab?.id) chooseConversation(navigation.conversationId);
  };
  const onNavigation = (changes,area) => {
    if(area==='local' && changes.llmEnabled){
      globalThis.__bjtuChatroomLlmEntry=changes.llmEnabled.newValue;
      globalThis.__bjtuChatroomLlmAvailable=llmInstalled && changes.llmEnabled.newValue===false;
      if(changes.llmEnabled.newValue==='hidden')$('chatroom-llm-frame')?.remove();
      if(!globalThis.__bjtuChatroomLlmAvailable && selected==='llm')chooseConversation('public');
      renderState();
    }
    if(area==='local' && (changes.llmChatroomActivity || changes.llmCompletionNotificationMode)){
      const muted=changes.llmCompletionNotificationMode ? changes.llmCompletionNotificationMode.newValue==='never' : globalThis.__bjtuLlmActivity?.muted;
      const activity=changes.llmChatroomActivity ? changes.llmChatroomActivity.newValue : globalThis.__bjtuLlmActivity;
      globalThis.__bjtuLlmActivity={...activity,muted};
      sidebar.render();
      if(changes.llmChatroomActivity)void markConversationRead();
    }
    if(area==='local' && changes.llmChatroomAssistantRemoved){
      globalThis.__bjtuChatroomLlmRemoved=changes.llmChatroomAssistantRemoved.newValue===true;
      renderState();
    }
    if (area==='local' && changes.chatroomDraftPreviewEnabled) {$('draft-preview').checked = changes.chatroomDraftPreviewEnabled.newValue === true; updateDraftPreview();}
    if (area==='local' && changes.chatroomSendShortcut) updateSendShortcut(changes.chatroomSendShortcut.newValue);
    if (area==='local' && changes.chatroomReadRate) setReadRate(changes.chatroomReadRate.newValue, { persist: false, notify: true });
    if (area==='local' && changes.chatroomReadVoice) setReadVoice(changes.chatroomReadVoice.newValue, { persist: false, notify: true });
    if (area==='local' && changes.chatroomNavigation) void consumeNavigation(changes.chatroomNavigation.newValue).catch(reportAutomatic);
  };
  chrome.storage.onChanged.addListener(onNavigation);
  window.addEventListener('pagehide', () => chrome.storage.onChanged.removeListener(onNavigation), {once:true});
  if (online) await action('scan').catch(reportAutomatic);
})().catch(error => {
  globalThis.BjtuOptionsMessage?.show(error?.message || '聊天室初始化失败，请刷新重试。', false);
});
