(function(global) {
  'use strict';
  if (!global.BjtuOffscreenManager) importScripts(chrome.runtime.getURL('core/offscreen-manager.js'));
  const prefix = 'bjtuca-chatroom-message:';
  const syncPrefix = 'bjtuca-chatroom-sync:';
  const requestPrefix = 'bjtuca-chatroom-request:';
  const filePrefix = 'bjtuca-chatroom-file:';
  const presencePrefix = 'bjtuca-chatroom-presence:';
  const chatUrl = chrome.runtime.getURL('modules/chatroom/chat.html');
  const inviteKey = id => encodeURIComponent('request:'+id);
  const inviteNotificationId = id => requestPrefix + inviteKey(id);
  const syncNotificationId = id => syncPrefix + encodeURIComponent(id);
  const deciding = new Set();
  const alarm = 'bjtuca-chatroom-background';
  const pending = new Map();
  let reconcilePromise;
  function scheduleNotification(key, job) {
    clearTimeout(pending.get(key));
    pending.set(key, setTimeout(() => {
      pending.delete(key);
      void Promise.resolve().then(job).catch(error => console.warn('[bjtu] chatroom notification:',error));
    },400));
  }
  const report = error => console.warn('[bjtu] chatroom background:',error);
  function isChatroomPageUrl(value) {
    try {
      const url = new URL(value);
      return url.pathname.endsWith('/modules/chatroom/chat.html') &&
        url.searchParams.get('background') !== '1';
    } catch { return false; }
  }
  function isExtensionPageUrl(value) {
    try {
      const url = new URL(value);
      return url.href.startsWith(chrome.runtime.getURL('')) && !isChatroomPageUrl(url.href);
    } catch { return false; }
  }
  async function chatroomContextStatus() {
    let contexts = [];
    try { contexts = await chrome.runtime.getContexts({contextTypes:['TAB','POPUP','SIDE_PANEL']}); } catch {}
    const pages = contexts.filter(context => isExtensionPageUrl(context.documentUrl || context.url || ''));
    const extensionPageOpen = pages.length > 0;
    let extensionPageForeground = false;
    if (extensionPageOpen) {
      let canInspectFocus = false;
      try {
        if (typeof chrome.tabs?.query === 'function' && typeof chrome.windows?.get === 'function') {
          canInspectFocus = true;
          const tabs = await chrome.tabs.query({active:true});
          for (const tab of tabs || []) {
            if (!isExtensionPageUrl(tab?.url)) continue;
            const win = await chrome.windows.get(tab.windowId).catch(() => null);
            if (win?.focused && win.state !== 'minimized') { extensionPageForeground = true; break; }
          }
        }
      } catch {}
      if (!extensionPageForeground && pages.some(context => context?.contextType === 'POPUP')) extensionPageForeground = true;
      if (!extensionPageForeground) {
        const sidePanels = pages.filter(context => context?.contextType === 'SIDE_PANEL');
        if (sidePanels.length) {
          try {
            if (typeof chrome.windows?.getLastFocused === 'function') canInspectFocus = true;
            const win = await chrome.windows?.getLastFocused?.().catch(() => null);
            if (win?.focused && win.state !== 'minimized' &&
                sidePanels.some(context => context?.windowId == null || context.windowId === win.id)) extensionPageForeground = true;
          } catch {}
        }
      }
      if (!canInspectFocus) extensionPageForeground = true;
    }
    return {extensionPageOpen, extensionPageForeground};
  }
  function reconcile() {
    if (reconcilePromise) return reconcilePromise;
    reconcilePromise = (async () => {
      const settings = await chrome.storage.local.get({chatroomBackgroundEnabled:true});
      if (settings.chatroomBackgroundEnabled !== false) {
        await chrome.alarms.create(alarm,{periodInMinutes:1});
        await global.BjtuOffscreenManager.ensure('chatroom');
      } else {
        await chrome.alarms.clear(alarm);
        const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']});
        if (contexts.some(context => context.documentUrl === global.BjtuOffscreenManager.url))
          await global.BjtuOffscreenManager.release('chatroom');
      }
    })().finally(() => { reconcilePromise = null; });
    return reconcilePromise;
  }
  chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) void reconcile().catch(report); });
  chrome.runtime.onStartup.addListener(() => { void reconcile().catch(report); });
  chrome.runtime.onInstalled.addListener(() => { void reconcile().catch(report); });
  chrome.runtime.onMessage.addListener((message,sender,respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'BJTU_CHATROOM_ENSURE_BACKGROUND') {
      // A foreground chat page asks for the always-on engine before borrowing
      // it over BroadcastChannel. Never creates the document when the user
      // turned background reception off.
      void (async () => {
        const stored = await chrome.storage.local.get({chatroomBackgroundEnabled:true});
        if (stored.chatroomBackgroundEnabled === false) { respond({ok:false,reason:'disabled'}); return; }
        await global.BjtuOffscreenManager.ensure('chatroom');
        respond({ok:true});
      })().catch(error => { report(error); respond({ok:false,error:error.message}); });
      return true;
    }
    if (message?.type === 'BJTU_CHATROOM_CONTEXT_STATUS') {
      void chatroomContextStatus().then(status => respond({ok:true, ...status}))
        .catch(error => respond({ok:false, error:error.message}));
      return true;
    }
    if (message?.type === 'BJTU_CHATROOM_OPTIONS_STATUS') {
      void chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_DISCOVER'}).then(
        result => respond(result),() => respond({discoveryStatus:'disconnected'}));
      return true;
    }
    if (message?.type === 'BJTU_CHATROOM_OPTIONS_ACTION') {
      const actions = new Set(['settings','remark','conversation-remark','block','friend-request','friend-response','friend-delete',
        'conversation-mute','conversation-pin','conversation-hide','conversation-clear','conversation-delete','group-rename','group-transfer','group-kick','group-create','group-invite','group-response','group-leave',
        'scan','connect','pair-create','pair-accept','pair-complete','close','profile-request']);
      if (!actions.has(message.name)) { respond({ok:false,error:'不支持的选项页操作。'}); return false; }
      void (async () => {
        const stored = await chrome.storage.local.get({chatroomBackgroundEnabled:true});
        if (stored.chatroomBackgroundEnabled === false) throw new Error('后台接收已关闭，请重试。');
        await global.BjtuOffscreenManager.ensure('chatroom');
        let reply;
        for (let attempt=0;attempt<20;attempt++) {
          const target = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_DISCOVER'}).catch(() => null);
          if (target?.engineId) reply = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_ACTION',
            engineId:target.engineId,name:message.name,args:message.args}).catch(() => null);
          if (reply?.ok) { respond(reply); return; }
          await new Promise(resolve => setTimeout(resolve,100));
        }
        throw new Error(reply?.error || '后台引擎尚未就绪，请打开聊天室。');
      })().catch(error => respond({ok:false,error:error.message}));
      return true;
    }
    if (message?.type === 'BJTU_CHATROOM_FOREGROUND_WAITING') {
      void global.BjtuOffscreenManager.release('chatroom').catch(report);
      return false;
    }
    if (message?.type === 'BJTU_CHATROOM_FOREGROUND_RELEASED') {
      void reconcile().catch(report); return false;
    }
    if (message?.type === 'BJTU_CHATROOM_PUBLIC_PRESENCE') {
      const url = sender.url?.split(/[?#]/,1)[0];
      if (![chatUrl,chrome.runtime.getURL('modules/chatroom/options.html'),chrome.runtime.getURL('options/options.html')].includes(url)) return false;
      void notifyPresence(message).then(() => respond({ok:true}),error => {report(error); respond({ok:false});});
      return true;
    }
    if (message?.type === 'BJTU_CHATROOM_FILE_INVITATION_CLOSED') {
      if (sender.url?.split('?')[0] !== chatUrl) return false;
      const id = fileNotificationId(message);
      void takeFileNotification(id).then(() => chrome.notifications.clear(id)).catch(report);
      return false;
    }
    const fileInvitation = message?.type === 'BJTU_CHATROOM_FILE_INVITATION';
    if (!fileInvitation && message?.type !== 'BJTU_CHATROOM_BACKGROUND_INVITATION') return false;
    if (sender.url?.split('?')[0] !== chatUrl || (!fileInvitation && new URL(sender.url).searchParams.get('background') !== '1')) return false;
    void (fileInvitation || (message.pending && message.media === 'file') ? notifyFileInvitation(message) : notifyRejectedMedia(message))
      .then(shown => respond({ok:true,shown}),error => { report(error); respond({ok:false,error:error.message}); });
    return true;
  });
  // Also run after a service-worker restart; do not rely on a visible page.
  void reconcile().catch(report);
  function plain(text) { return String(text || '').replace(/```[\s\S]*?```/g,' [代码] ').replace(/[*_`>#]/g,'').replace(/\s+/g,' ').slice(0,180); }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.chatroomBackgroundEnabled) {
      // Serialize a second pass if a change arrives during initial creation.
      void (reconcilePromise || Promise.resolve()).catch(() => {}).then(reconcile).catch(report);
    }
    if (area !== 'local' || !changes.chatroomState?.newValue) return;
    const value = changes.chatroomState.newValue, old = changes.chatroomState.oldValue;
    const known = new Set((old?.messages || []).map(message => message.id));
    const oldSessions = new Map((old?.syncSessions || []).map(session => [session.id, session]));
    const sessions = new Map((value.syncSessions || []).map(session => [session.id, session]));
    const knownRequests = new Set((old?.requests || []).map(request => request.id));
    const remainingRequests = new Set((value.requests || []).map(request => request.id));
    for (const id of knownRequests) if (!remainingRequests.has(id)) {
      void chrome.notifications.clear(inviteNotificationId(id)).catch(report);
    }
    for (const request of value.requests || []) {
      if (knownRequests.has(request.id)) continue;
      void notifyRequest(request.id).catch(report);
    }
    for (const [id, session] of oldSessions) {
      if (session.role === 'invitee' && session.status === 'pending' && sessions.get(id)?.status !== 'pending')
        void chrome.notifications.clear(syncNotificationId(id)).catch(report);
    }
    for (const message of value.messages || []) {
      if (known.has(message.id) || (message.suppressNotification && message.synced !== true)) continue;
      const view = value.conversations?.[message.conversationId];
      if (!view?.unread || view.muted) continue;
      if (!message.synced && view.lastOwn) continue;
      scheduleNotification('message:'+message.conversationId,
        () => notify(message.conversationId, message.id, message.synced === true));
    }
    for (const session of value.syncSessions || []) {
      if (oldSessions.has(session.id) || session.role !== 'invitee' || session.status !== 'pending') continue;
      const view = value.conversations?.[session.conversationId];
      if (!view?.unread || view.muted || view.hidden) continue;
      scheduleNotification('sync:'+session.id, () => notifySyncRequest(session.id));
    }
  });
  async function requestNotification(id, title, message, buttons) {
    const settings = await chrome.storage.local.get('chatroomNotifyNewMessages');
    if (settings.chatroomNotifyNewMessages === false) return false;
    const create = global.BjtuSystemNotifications?.create || ((id,options) => chrome.notifications.create(id,options));
    await create(requestPrefix+id,{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),
      title,message:plain(message),...(buttons ? {buttons} : {})},'chatroom-request',true);
    return true;
  }
  function fileNotificationId({engineId,peerId,sid}) {
    return filePrefix + encodeURIComponent([engineId,peerId,sid].join(':'));
  }
  let fileNotificationsQueue = Promise.resolve();
  function editFileNotifications(edit) {
    const job = fileNotificationsQueue.then(async () => {
      const {chatroomFileNotifications:stored = {}} = await chrome.storage.session.get('chatroomFileNotifications');
      const entries = Object.fromEntries(Object.entries(stored).filter(([,value]) => value.offer || Date.now()-value.createdAt < 120000));
      const result = edit(entries);
      await chrome.storage.session.set({chatroomFileNotifications:entries}); return result;
    });
    fileNotificationsQueue = job.catch(report); return job;
  }
  function takeFileNotification(id) {
    return editFileNotifications(entries => { const value = entries[id]; delete entries[id]; return value; });
  }
  async function notifyFileInvitation(message) {
    const {engineId,peerId,sid,size,name,conversationId,offer} = message;
    if (typeof engineId !== 'string' || engineId.length > 100 || !/^[a-f0-9]{64}$/.test(peerId) ||
        typeof sid !== 'string' || sid.length > 100 || !Number.isSafeInteger(size) || size < 0) return;
    const settings = await chrome.storage.local.get(['chatroomNotifyNewMessages','chatroomState']);
    if (settings.chatroomNotifyNewMessages === false) return;
    const peer = settings.chatroomState?.peers?.find(item => item.id === peerId);
    const who = peer?.remark || peer?.nickname || peer?.ip || '对方';
    const id = fileNotificationId(message);
    await editFileNotifications(entries => { entries[id] = {engineId,peerId,sid,conversationId,offer,createdAt:Date.now()}; });
    const create = global.BjtuSystemNotifications?.create || ((id,options) => chrome.notifications.create(id,options));
    await create(id,{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),title:'聊天室 · 邀请与确认',
      message:offer ? `「${who}」正在寻求「${name}」（${size.toLocaleString()} B），仅向此人发送？` :
        `「${who}」希望发送「${String(name || '未命名文件').slice(0,120)}」（${size.toLocaleString()} B）。未满足自动接收条件，请选择接收或拒绝。`,
      buttons:[{title:offer ? '发送' : '接收'},{title:'拒绝'}]},'chatroom-file',true);
    return true;
  }
  chrome.notifications.onButtonClicked.addListener((id,index) => {
    if (![0,1].includes(index)) return;
    if (id.startsWith(inviteNotificationId(''))) { void decideRequest(id,index === 0).catch(report); return; }
    if (id.startsWith(syncPrefix)) { void decideSyncRequest(id,index === 0).catch(report); return; }
    if (!id.startsWith(filePrefix)) return;
    void (async () => {
      const invitation = await takeFileNotification(id);
      await chrome.notifications.clear(id);
      if (!invitation) return;
      const result = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_FILE_DECISION',...invitation,accept:index === 0})
        .catch(() => ({ok:false,error:'文件邀请已失效，请让对方重新发送。',openChat:index === 0}));
      if (result?.openChat) await openConversation(result.conversationId || invitation.conversationId);
      if (result?.ok === false) await requestNotification(encodeURIComponent(id),invitation.offer ? '聊天室 · 文件发送未开始' : '聊天室 · 文件接收未开始',result.error || '请打开聊天室后重试。');
    })().catch(report);
  });
  async function runEngineAction(name,args,backgroundEnabled,errorText) {
    let target = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_DISCOVER'}).catch(() => null);
    if (!target?.engineId && backgroundEnabled !== false) {
      await global.BjtuOffscreenManager.ensure('chatroom');
      for (let attempt = 0; attempt < 20 && !target?.engineId; attempt++) {
        target = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_DISCOVER'}).catch(() => null);
        if (!target?.engineId) await new Promise(resolve => setTimeout(resolve,100));
      }
    }
    if (!target?.engineId) throw new Error('聊天室连接引擎未就绪');
    const reply = await chrome.runtime.sendMessage({type:'BJTU_CHATROOM_ENGINE_ACTION',engineId:target.engineId,name,args});
    if (!reply?.ok || reply.result?.ok === false) throw new Error(reply?.result?.error || reply?.error || errorText);
    return reply;
  }
  async function decideRequest(id,allow) {
    if (deciding.has(id)) return;
    deciding.add(id);
    try {
      const stored = await chrome.storage.local.get(['chatroomState','chatroomBackgroundEnabled']);
      const request = stored.chatroomState?.requests?.find(item => inviteNotificationId(item.id) === id);
      if (!request || !['friend','group'].includes(request.type)) { await chrome.notifications.clear(id); return; }
      try {
        await runEngineAction(request.type === 'friend' ? 'friend-response' : 'group-response',
          {requestId:request.id,allow}, stored.chatroomBackgroundEnabled, '无法处理邀请');
      } catch (error) {
        report(error);
        const {chatroomState:current} = await chrome.storage.local.get('chatroomState');
        if (current?.requests?.some(item => item.id === request.id)) await openConversation(null);
      }
      await chrome.notifications.clear(id);
    } finally { deciding.delete(id); }
  }
  async function decideSyncRequest(id,accept) {
    if (deciding.has(id)) return;
    deciding.add(id);
    try {
      const syncId = decodeURIComponent(id.slice(syncPrefix.length));
      const stored = await chrome.storage.local.get(['chatroomState','chatroomBackgroundEnabled']);
      const session = stored.chatroomState?.syncSessions?.find(item => item.id === syncId);
      if (!session || session.role !== 'invitee' || session.status !== 'pending') {
        await chrome.notifications.clear(id); return;
      }
      try {
        await runEngineAction('history-sync-respond',
          {syncId, accept, ...(accept ? {send:true, receive:true, textSend:true, textReceive:true, fileSend:true, fileReceive:true} : {})},
          stored.chatroomBackgroundEnabled, '无法处理同步请求');
      } catch (error) {
        report(error);
        const {chatroomState:current} = await chrome.storage.local.get('chatroomState');
        if (current?.syncSessions?.some(item => item.id === syncId && item.status === 'pending'))
          await openConversation(session.conversationId);
      }
      await chrome.notifications.clear(id);
    } finally { deciding.delete(id); }
  }
  async function notifyRequest(id) {
    const {chatroomState:state} = await chrome.storage.local.get('chatroomState');
    const request = state?.requests?.find(item => item.id === id);
    if (!request || !['friend','group'].includes(request.type)) return;
    const peer = state.peers?.find(item => item.id === request.from);
    if (peer?.blocked) return;
    const who = peer?.remark || peer?.nickname || peer?.ip || '对方';
    await requestNotification(inviteKey(id), '聊天室 · 邀请与确认',
      request.type === 'friend' ? `「${who}」请求添加好友` : `「${who}」邀请你加入「${request.room?.name || '群聊'}」`,
      [{title:'接受'},{title:'拒绝'}]);
  }
  async function notifyPresence({peerId,joined,summary,peerIds}) {
    if (summary !== true && (!/^[a-f0-9]{64}$/.test(peerId) || typeof joined !== 'boolean')) return;
    const {chatroomState:state,chatroomNotifyNewMessages:enabled,chatroomNotifyPublicPresence:presenceEnabled} = await chrome.storage.local.get(['chatroomState','chatroomNotifyNewMessages','chatroomNotifyPublicPresence']);
    const view = state?.conversations?.public, peer = state?.peers?.find(item => item.id === peerId);
    if (enabled === false || presenceEnabled === false || view?.muted || view?.hidden) return;
    const create = global.BjtuSystemNotifications?.create || ((id,options) => chrome.notifications.create(id,options));
    if (summary === true) {
      if (!Array.isArray(peerIds) || peerIds.length > 500) return;
      const ids = new Set(peerIds);
      const names = (state?.peers || []).filter(p => ids.has(p.id) && p.online && !p.blocked).map(p => p.remark || p.nickname || p.ip || '成员');
      if (!names.length) return;
      const count = names.length + 1;
      await create(presencePrefix+'summary',{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),
        title:`公共群聊当前 ${count} 人在线`,message:names.join(count > 4 ? '、' : '\n')},'chatroom-presence',true);
      return;
    }
    if (!peer || peer.blocked) return;
    const who = peer.remark || peer.nickname || peer.ip || '成员';
    await create(presencePrefix+peerId,{type:'basic',iconUrl:chrome.runtime.getURL('icons/128.png'),
      title:view?.remark || '公共群聊',message:`「${who}」${joined ? '进入了公共群聊' : '离开了公共群聊'}`},'chatroom-presence',true);
  }
  const rejectedMedia = new Set();
  async function notifyRejectedMedia(message) {
    const {peerId,media,name,reason,sid} = message;
    if (typeof peerId !== 'string' || peerId.length > 100 || !['file','screen'].includes(media)) return;
    const key = [peerId,media,String(sid || name || '').slice(0,180)].join(':');
    if (rejectedMedia.has(key)) return;
    rejectedMedia.add(key);
    while (rejectedMedia.size > 200) rejectedMedia.delete(rejectedMedia.values().next().value);
    await requestNotification(encodeURIComponent('media:'+key),'聊天室 · 后台邀请已拒绝',
      `${media === 'screen' ? '屏幕共享' : '文件「'+String(name || '未命名文件').slice(0,100)+'」'}：${String(reason || '后台无法接收').slice(0,100)}。打开聊天室后请对方重新发送。`);
  }
  function conversationTitle(state, conversationId, view) {
    const peer = state.peers?.find(peer => peer.id === view.lastSenderId);
    return conversationId === 'public' ? view.remark || '公共群聊' : conversationId.startsWith('peer:')
      ? peer?.remark || peer?.nickname || peer?.ip || '私聊' : view.remark || state.rooms?.find(room => room.id === conversationId)?.name || '群聊';
  }
  const MAX_AVATAR = 32 * 1024;
  const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  function validAvatar(value) {
    return typeof value === 'string' && value.length <= MAX_AVATAR && AVATAR_PATTERN.test(value) ? value : '';
  }
  function conversationIcon(state, conversationId, view, message) {
    let avatar = '';
    if (conversationId.startsWith('peer:')) {
      avatar = validAvatar(state?.peers?.find(peer => peer.id === conversationId.slice(5))?.avatar);
    } else if (conversationId !== 'public') {
      avatar = validAvatar(state?.rooms?.find(room => room.id === conversationId)?.avatar);
    }
    if (!avatar) {
      const senderId = message?.senderId || view?.lastSenderId;
      avatar = senderId === state?.self?.id
        ? validAvatar(state?.self?.avatar) || validAvatar(state?.settings?.avatar)
        : validAvatar(state?.peers?.find(peer => peer.id === senderId)?.avatar);
    }
    return avatar || chrome.runtime.getURL('icons/128.png');
  }
  async function notify(conversationId, messageId, synced = false) {
    const stored = await chrome.storage.local.get(['chatroomState','chatroomNotifyNewMessages']);
    const state = stored.chatroomState, view = state?.conversations?.[conversationId];
    if (stored.chatroomNotifyNewMessages === false || !view?.unread || view.muted || view.hidden) return;
    if (!synced && (view.lastOwn || view.lastMessageId !== messageId)) return;
    const message = state.messages?.find(item => item.id === messageId) || null;
    if (synced && !message) return;
    const create = global.BjtuSystemNotifications?.create || ((id,options)=>chrome.notifications.create(id,options));
    await create(prefix+encodeURIComponent(conversationId), {
      type:'basic', iconUrl:conversationIcon(state,conversationId,view,message),
      title:`${conversationTitle(state,conversationId,view)} · ${view.unread} 条新消息`,
      message:plain(synced ? message.text || view.lastText : view.lastText)
    },'chatroom-message',true);
  }
  async function notifySyncRequest(sessionId) {
    const stored = await chrome.storage.local.get(['chatroomState','chatroomNotifyNewMessages']);
    const state = stored.chatroomState;
    const session = state?.syncSessions?.find(item => item.id === sessionId);
    const view = state?.conversations?.[session?.conversationId];
    if (stored.chatroomNotifyNewMessages === false || session?.role !== 'invitee' ||
        session?.status !== 'pending' || !view?.unread || view.muted || view.hidden) return;
    const peer = state.peers?.find(item => item.id === session.inviter);
    const who = peer?.remark || peer?.nickname || peer?.ip || '成员';
    const create = global.BjtuSystemNotifications?.create || ((id,options)=>chrome.notifications.create(id,options));
    await create(syncNotificationId(sessionId), {
      type:'basic', iconUrl:chrome.runtime.getURL('icons/128.png'),
      title:`${conversationTitle(state,session.conversationId,view)} · 同步请求`,
      message:`同步起始时间：${session.since === 0 ? '全部聊天记录' : new Date(session.since).toLocaleString('zh-CN')}\n「${who}」请求同步聊天记录，点击同步将同时收发文本和文件`,
      buttons:[{title:'同步'},{title:'拒绝'}]
    },'chatroom-message',true);
  }
  async function focusTab(tab) {
    if (tab?.windowId == null) return;
    const win = await chrome.windows.get(tab.windowId);
    await chrome.windows.update(win.id, {focused:true, ...(win.state === 'minimized' ? {state:'normal'} : {})});
  }
  async function createChatTab(conversationId) {
    const tab = await (global.BjtuTabs || chrome.tabs).create({
      url: chatUrl + (conversationId ? '?conversation=' + encodeURIComponent(conversationId) : ''),
      active: true
    });
    if (conversationId) await chrome.storage.local.set({chatroomNavigation:{conversationId,tabId:tab.id,at:Date.now()}});
    await focusTab(tab);
    return tab;
  }
  async function openConversation(conversationId) {
      const existing = (await chrome.tabs.query({url:chatUrl+'*'}))[0];
      if (existing) {
        const tab = await chrome.tabs.update(existing.id,{active:true});
        if (conversationId) await chrome.storage.local.set({chatroomNavigation:{conversationId,tabId:tab.id,at:Date.now()}});
        await focusTab(tab);
        return;
      }
      const fullscreenEnabled = (await chrome.storage.local.get('chatroomFullscreenButtonEnabled')).chatroomFullscreenButtonEnabled !== false;
      const appUrl = chrome.runtime.getURL('app/app.html');
      const appTab = fullscreenEnabled ? (await chrome.tabs.query({url:appUrl + '*'}))[0] : null;
      if (appTab) {
        try {
          const result=await chrome.tabs.sendMessage(appTab.id, {type:'BJTU_OPEN_CHATROOM', conversationId});
          if(result?.ok!==true)throw new Error('聊天室窗口尚未就绪');
          await chrome.tabs.update(appTab.id, {active:true});
          await focusTab(appTab);
          return;
        } catch {}
      }
      await createChatTab(conversationId);
  }
  global.BjtuChatroomNavigation={openConversation};
  chrome.notifications.onClicked.addListener(id => {
    const isSync = id.startsWith(syncPrefix);
    const isRequest = id.startsWith(requestPrefix);
    const isFile = id.startsWith(filePrefix);
    const isPresence = id.startsWith(presencePrefix);
    if (!id.startsWith(prefix) && !isSync && !isRequest && !isFile && !isPresence) return;
    void (async () => {
      const stored = isFile ? await chrome.storage.session.get('chatroomFileNotifications') : null;
      let conversationId;
      if (isSync) {
        const syncId = decodeURIComponent(id.slice(syncPrefix.length));
        const {chatroomState} = await chrome.storage.local.get('chatroomState');
        conversationId = chatroomState?.syncSessions?.find(session => session.id === syncId)?.conversationId || null;
      } else {
        conversationId = isFile ? stored?.chatroomFileNotifications?.[id]?.conversationId : isRequest ? null : isPresence ? 'public' : decodeURIComponent(id.slice(prefix.length));
      }
      await openConversation(conversationId);
      await chrome.notifications.clear(id);
    })().catch(error => console.warn('[bjtu] open chatroom:',error));
  });
  global.BjtuChatroomBackground = Object.freeze({ reconcile });
})(globalThis);
