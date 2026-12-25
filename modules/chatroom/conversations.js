(function (global) {
  'use strict';

  function conversationEntries(state, {assistant} = {}) {
    const views = state?.conversations || {};
    const history = new Set((state?.messages || []).map(message => message.conversationId));
    const rooms = state?.rooms || [];
    const activeRooms = new Set(rooms.map(room => room.id));
    const entries = [
      {id: 'public', kind: 'group'},
      ...(assistant?[{id:'llm',kind:'assistant',name:'AI 助手'}]:[]),
      ...rooms.map(room => ({...room, kind: 'group'})),
      ...Object.entries(views).flatMap(([id, view]) => view.leftGroupName && !activeRooms.has(id)
        ? [{id, name:view.leftGroupName, kind:'group', left:true}] : []),
      ...(state?.peers || []).flatMap(peer => {
        const id = `peer:${peer.id}`;
        return Object.hasOwn(views, id) || history.has(id) ? [{...peer, id, peerId: peer.id, kind: 'private'}] : [];
      })
    ];
    return entries.map(entry => {
      const view = {...views[entry.id],...(entry.kind==='assistant'?assistant:{})};
      return {...entry, view};
    }).filter(entry => entry.view.deleted !== true);
  }

  function sortConversations(a,b) {
    return (b.view.pinnedAt || 0) - (a.view.pinnedAt || 0) || (b.view.lastAt || 0) - (a.view.lastAt || 0);
  }

  function visibleConversations(state, options) {
    return conversationEntries(state, options).filter(entry => !entry.view.hidden).sort(sortConversations);
  }

  function hiddenConversations(state, options) {
    return conversationEntries(state, options).filter(entry => entry.view.hidden).sort(sortConversations);
  }

  function unreadCount(view) {
    return Math.max(0, Number(view.unread) || 0);
  }

  function unreadBadge(views) {
    let count=0,mutedUnread=false;
    for(const view of views) {
      const unread=unreadCount(view);
      if(view.muted)mutedUnread ||= unread>0;
      else count+=unread;
    }
    return {count,dot:count===0&&mutedUnread};
  }

  function presenceState(item) {
    if (!item?.online) return 'offline';
    if (!item.background) return item.foreground === false ? 'chat-background' : 'chat-foreground';
    if (item.extensionPageOpen !== true) return 'offscreen-engine';
    return item.extensionPageForeground === false ? 'extension-background' : 'extension-foreground';
  }

  const presenceLabels = {
    'chat-foreground': '聊天室前台在线',
    'chat-background': '聊天室后台在线',
    'extension-foreground': '扩展页面前台在线',
    'extension-background': '扩展页面后台在线',
    'offscreen-engine': '扩展后台在线',
    offline: '离线'
  };
  const presenceClasses = {
    'chat-foreground': 'conversation-online-dot online',
    'chat-background': 'conversation-online-dot online non-foreground',
    'extension-foreground': 'conversation-online-dot online background extension',
    'extension-background': 'conversation-online-dot online background extension-background',
    'offscreen-engine': 'conversation-online-dot online background',
    offline: 'conversation-online-dot'
  };
  function presenceInfo(item) {
    const state = presenceState(item);
    return {state, className: presenceClasses[state], label: presenceLabels[state]};
  }

  const presenceOrder = {
    'chat-foreground':0, 'chat-background':1, 'extension-foreground':2,
    'extension-background':3, 'offscreen-engine':4, offline:5
  };
  function presenceRank(item) {
    return presenceOrder[presenceState(item)] ?? presenceOrder.offline;
  }

  global.BjtuChatroomConversations = {visibleConversations, hiddenConversations, unreadCount, unreadBadge, presenceState, presenceInfo, presenceRank};
})(globalThis);
