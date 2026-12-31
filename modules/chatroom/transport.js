/* Browser-only signed protocol engine. No Bridge, discovery server or STUN/TURN.
 * Link contract (all public async methods await ready):
 * getPublicIdentity() -> {id, fingerprint, nickname, publicKey: P-256 public JWK, background}.
 * makePacket(type, payload) -> {protocol, id, type, from, identity, createdAt,
 *   payload, signature}; from === identity.id. signature is base64url ECDSA
 *   SHA-256 over UTF-8 canonical JSON of every field except signature.
 * verifyPacket(packet, expectedIdentity?) -> boolean, PURE w.r.t. domain state:
 * never consumes replay IDs. Optional expectedIdentity pins the signing peer
 * (public identity object or id string); REQUIRED when authenticating a hello.
 * Identity id/fingerprint = lowercase hex SHA-256 of exported raw P-256 key.
 * Control handshake/pairing may use any type via makePacket/verifyPacket;
 * only domain packet types are consumed by handlePeerPacket(peerId, packet).
 * peerOnline(identity OR {identity, ...metadata}), peerOffline(id).
 * setLink({scan, connect, pairCreate, pairAccept, pairComplete, sendPeer, close});
 * sendPeer(peerId, signedPacket, options); other adapter methods receive action args.
 * action names: scan/connect/pair-create/pair-accept/pair-complete/close,
 * settings/remark/block/friend-request/friend-response/friend-delete/conversation-read/
 * conversation-mute/conversation-clear/conversation-delete/media-message/group-create/
 * group-invite/group-response/group-leave/send-message/signal.
 * subscribe(fn) -> unsubscribe; state() -> isolated domain snapshot.
 * Events: {type:'state',state}, {type:'signal',peerId,payload}, {type:'error',error}.
 * action resolves {ok:true,...} or {ok:false,error:string,...}; send results
 * include sent/failed counts (local persistence is not a remote delivery ACK).
 * Text outbox: message.status = local/queued/sending/delivered/rejected/withdrawn;
 * delivery[peerId] = {status, attempts, errorCode, error, nextRetryAt}.
 * retry/withdraw actions take {messageId}; withdraw only cancels local retries.
 * Signed message-result {messageId,status:accepted|rejected,code?} proves remote
 * acceptance or permanent refusal; each retry re-signs with the same message ID.
 * peer-policy {blocked,friendRequired} and friend-delete create read-only system
 * messages {system:true,code,senderId,conversationId,text,id,createdAt}.
 * Empty identity.nickname means use connection IP; self.ip is local metadata,
 * never a signed nickname. setLocalIP(ip) updates that metadata and emits state.
 * History: <=600 messages AND <=2 MiB UTF-8 JSON. Seen packet IDs: <=2048.
 * requireFriend restricts private messages/signals, never public/group chat.
 * Domain mutations and state snapshots share a queue. Adapter I/O runs outside
 * that queue, so adapters may await peerOnline/handlePeerPacket safely.
 */
(() => {
  'use strict';
  const G = globalThis, KEY = 'chatroomState', PROTOCOL = 'bjtu-chatroom-v1';
  const passiveOptions = !!G.location && !G.location.pathname.endsWith('/modules/chatroom/chat.html');
  const MAX = { peers: 500, rooms: 100, requests: 100, messages: 600, historyBytes: 2 * 1024 * 1024, seen: 2048, packet: 262144, members: 100 };
  const AVATAR_MAX = 32 * 1024;
  const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  const encoder = new TextEncoder(), listeners = new Set(), keyCache = new Map();
  const domainTypes = new Set(['profile', 'profile-request', 'message', 'message-result', 'peer-policy', 'signal', 'friend-request', 'friend-response', 'friend-delete', 'group-invite', 'group-response', 'group-state', 'group-leave', 'group-event','draft','history-sync-request','history-sync-response','history-sync-roster','history-sync-page','history-sync-cancel','history-sync-file-state','history-sync-file-offer','history-sync-file-request','history-sync-file-done','history-sync-file-failed','history-sync-file-catalog']);
  const profileRequests = new Map(), profileReplies = new Map();
  function allowProfileRefresh(times, peerId) {
    const now = Date.now();
    if (now - (times.get(peerId) || 0) < 5000) return false;
    times.delete(peerId); times.set(peerId, now);
    if (times.size > MAX.peers) times.delete(times.keys().next().value);
    return true;
  }
  const draftClocks = new Map();
  let data, privateKey, publicIdentity, link, queue = Promise.resolve();
  let retryTimer, flushing = false, disposed = false;
  let localIP = '';
  const ACK_TIMEOUT = 10000;
  const rejectionText = { BLOCKED: '对方已将你拉黑，无法发送私聊。', FRIEND_REQUIRED: '对方已删除好友或要求好友验证，请重新添加好友。', LOCAL_BLOCKED: '你已屏蔽对方，请先取消屏蔽。', INVALID_MESSAGE: '对方拒绝了无效消息。' };

  const copy = (v) => JSON.parse(JSON.stringify(v));
  function detectDevice() {
    const ua = String(G.navigator?.userAgent || '');
    const os = /Windows NT 10\.0/.test(ua) ? 'Windows 10/11'
      : /Windows NT/.test(ua) ? 'Windows'
      : /Android/.test(ua) ? 'Android'
      : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
      : /Mac OS X/.test(ua) ? 'macOS'
      : /Linux/.test(ua) ? 'Linux' : '未知系统';
    const browser = /Edg\//.test(ua) ? 'Edge'
      : /OPR\//.test(ua) ? 'Opera'
      : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\//.test(ua) ? 'Chrome'
      : /Safari\//.test(ua) ? 'Safari' : '未知浏览器';
    const platform = String(G.navigator?.userAgentData?.platform || G.navigator?.platform || '').slice(0, 40);
    return { os, browser, platform };
  }
  function publicDevice(value) {
    const source = value?.device;
    if (!source || typeof source !== 'object') return null;
    const clean = (text, max) => typeof text === 'string' ? text.slice(0, max) : '';
    const device = { os: clean(source.os, 40), browser: clean(source.browser, 40), platform: clean(source.platform, 40) };
    return device.os || device.browser || device.platform ? device : null;
  }
  const profileVersion = value => typeof value === 'string' ? value.trim().slice(0, 32) : '';
  async function readLocalVersion() {
    const runtime = G.chrome?.runtime;
    try {
      const version = profileVersion(runtime?.getManifest?.()?.version);
      if (version) return version;
    } catch {}
    // The background chat engine can run without runtime.getManifest().
    try {
      const response = await fetch(runtime.getURL('manifest.json'));
      if (response.ok) return profileVersion((await response.json()).version);
    } catch {}
    return '';
  }
  function updatePeerVersion(peer, identity) {
    const version = profileVersion(identity.version);
    if (version) peer.version = version;
  }
  async function readLocalAccounts() {
    if (data?.settings?.showAccounts === false) return null;
    const store = G.browser?.storage?.local || G.chrome?.storage?.local;
    if (!store) throw new Error('账号存储尚未就绪');
    const stored = await store.get(['username','ssoLoginName','casLoginName','academicSystemStudentId']);
    const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
    const accounts = {
      ve: clean(stored.username, 80),
      mis: clean(stored.ssoLoginName, 80) || clean(stored.casLoginName, 80) || clean(stored.academicSystemStudentId, 80)
    };
    if(!accounts.ve){const cached=await store.get(['popupFullscreenCourseCache']);accounts.ve=clean(cached.popupFullscreenCourseCache?.currentAccountLoginName,80);}
    if (!accounts.ve) {
      const history=await store.get(['loginAccountHistory']);
      const latest = (Array.isArray(history.loginAccountHistory)?history.loginAccountHistory:[]).reduce((best, entry) =>
        Number(entry?.lastLoginAt) > Number(best?.lastLoginAt || 0) ? entry : best, null);
      accounts.ve = clean(latest?.loginName, 80) || clean(latest?.userId, 80);
      if (accounts.ve) accounts.veRecent = true;
    }
    return accounts.ve || accounts.mis ? accounts : null;
  }
  function publicAvatar(value) {
    return typeof value === 'string' && value.length <= AVATAR_MAX && AVATAR_PATTERN.test(value) ? value : '';
  }
  function validAvatar(value) {
    if (value === '') return '';
    if (typeof value !== 'string' || value.length > AVATAR_MAX || !AVATAR_PATTERN.test(value)) fail('无效头像数据。');
    return value;
  }
  function publicAccounts(value) {
    if (data?.settings?.showAccounts === false || value?.showAccounts === false) return null;
    const source = value?.accounts;
    if (!source || typeof source !== 'object') return null;
    const clean = (text, max) => typeof text === 'string' ? text.slice(0, max) : '';
    const accounts = { ve: clean(source.ve, 80), mis: clean(source.mis, 80) };
    if (accounts.ve && source.veRecent === true) accounts.veRecent = true;
    return accounts.ve || accounts.mis ? accounts : null;
  }
  const fail = (message) => { throw new Error(message); };
  const str = (v, max, empty = false) => {
    if (typeof v !== 'string' || v.length > max || (!empty && !v.trim())) fail('字段格式或长度不正确。');
    return v;
  };
  const MAX_MESSAGE_BYTES = 16 * 1024;
  const messageText = (v, empty = false) => {
    const value = str(v, MAX_MESSAGE_BYTES, empty);
    if (encoder.encode(value).length > MAX_MESSAGE_BYTES) fail('字段格式或长度不正确。');
    return value;
  };
  const id = (v) => { if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) fail('无效身份。'); return v; };
  const token = (v) => str(v, 100);
  function canonical(v) {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (v && Object.getPrototypeOf(v) === Object.prototype) return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
    fail('仅支持 JSON 数据。');
  }
  function b64(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64(s) {
    str(s, 128);
    if (!/^[A-Za-z0-9_-]+$/.test(s)) fail('签名格式不正确。');
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  }
  const hex = (bytes) => [...new Uint8Array(bytes)].map((n) => n.toString(16).padStart(2, '0')).join('');
  async function importIdentity(identity) {
    if (!identity || typeof identity !== 'object') fail('缺少公钥身份。');
    id(identity.id);
    str(identity.nickname, 40, true);
    const jwk = identity.publicKey;
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string' || jwk.d !== undefined) fail('无效公开密钥。');
    const cacheId = identity.id + ':' + jwk.x + ':' + jwk.y;
    if (keyCache.has(cacheId)) return keyCache.get(cacheId);
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    const fingerprint = hex(await crypto.subtle.digest('SHA-256', await crypto.subtle.exportKey('raw', key)));
    if (identity.id !== fingerprint || (identity.fingerprint !== undefined && identity.fingerprint !== fingerprint)) fail('公钥与身份指纹不匹配。');
    keyCache.set(cacheId, key);
    while (keyCache.size > MAX.peers) keyCache.delete(keyCache.keys().next().value);
    return key;
  }
  function emit(event) {
    if (event.type === 'public-presence' && !event.self && (!presenceConnected || presenceBatch)) return;
    for (const fn of [...listeners]) { try { fn(copy(event)); } catch { /* Subscriber cannot break protocol. */ } }
  }
  const pulls = new Map();
  const historyGrants = new Map();
  domainTypes.add('group-welcome');
  domainTypes.add('history-request');
  domainTypes.add('history-page');
  const syncSessions = new Map(), syncTimers = new Map();
  const SYNC_SYNCING_MS = 120000, SYNC_DONE_MS = 3000;
  const SYNC_CHOICE_KEYS = ['textSend', 'textReceive', 'fileSend', 'fileReceive'];
  const SYNC_FILE_FINAL = new Set(['done', 'failed', 'skipped']);
  function normalizeSyncChoices(value) {
    if (!value || typeof value !== 'object') return null;
    const hasNew = SYNC_CHOICE_KEYS.some(key => typeof value[key] === 'boolean');
    let textSend, textReceive, fileSend, fileReceive;
    if (hasNew) {
      if (!SYNC_CHOICE_KEYS.every(key => typeof value[key] === 'boolean')) return null;
      ({textSend, textReceive, fileSend, fileReceive} = value);
    } else {
      if (typeof value.send !== 'boolean' || typeof value.receive !== 'boolean') return null;
      textSend = value.send; textReceive = value.receive; fileSend = false; fileReceive = false;
    }
    if (!textSend && !textReceive && !fileSend && !fileReceive) return null;
    return {send:textSend || fileSend, receive:textReceive || fileReceive, textSend, textReceive, fileSend, fileReceive};
  }
  function sameSyncChoices(a, b) {
    return !!a && !!b && SYNC_CHOICE_KEYS.every(key => a[key] === b[key]);
  }
  function isLegacySyncChoice(value) {
    return !!value && typeof value === 'object' && !SYNC_CHOICE_KEYS.some(key => typeof value[key] === 'boolean');
  }
  function syncSessionChoices(session) {
    return normalizeSyncChoices(session?.choices) || {send:true, receive:true, textSend:true, textReceive:true, fileSend:false, fileReceive:false};
  }
  function syncParticipantChoices(participant) {
    return normalizeSyncChoices(participant) || syncSessionChoices(null);
  }
  function syncFileTasks(session) {
    if (!Array.isArray(session.fileTasks)) session.fileTasks = [];
    return session.fileTasks;
  }
  function syncTaskTerminal(task) { return SYNC_FILE_FINAL.has(task?.status); }
  function syncPendingFileTask(session) {
    return syncFileTasks(session).some(task => !syncTaskTerminal(task));
  }
  function syncFileEntry(value) {
    if (!value || typeof value !== 'object' || typeof value.id !== 'string' || !value.id ||
        value.id.length > 201 || typeof value.name !== 'string' || value.name.length > 180 ||
        !Number.isSafeInteger(value.size) || value.size < 0) return null;
    return {id:value.id, name:value.name, size:value.size};
  }
  function syncLocalFile(session, entry, {requireHandle = false} = {}) {
    const message = data.messages.find(item => (item.id === entry.id || archiveId(item) === entry.id) &&
      item.conversationId === session.conversationId && item.createdAt >= session.since && item.file &&
      item.file.name === entry.name && item.file.size === entry.size && !item.system);
    if (!message || (requireHandle && typeof message.fileHandleRef !== 'string')) return null;
    return message;
  }
  function syncFileHandshake(session) {
    const selfId = publicIdentity.id;
    return (session.participants || []).some(p => p.peerId !== selfId && !p.legacy);
  }
  function syncFileProviders(session, selfId = publicIdentity.id) {
    return (session.participants || []).filter(p => p.peerId !== selfId && !p.legacy &&
      normalizeSyncChoices(p)?.fileSend);
  }
  function syncOfferHasFile(offer, file) {
    const item = offer?.files?.[file.id];
    return !!item && item.size === file.size && item.name === file.name;
  }
  function syncNeededFiles(session) {
    const self = session.participants?.find(p => p.peerId === publicIdentity.id);
    const choice = normalizeSyncChoices(self);
    if (!choice?.fileReceive) return [];
    const readable = session.localCatalog?.files || {};
    const needed = [], seen = new Set();
    for (const message of data.messages) {
      if (message.conversationId !== session.conversationId || message.createdAt < session.since ||
          !message.file || message.system) continue;
      if (message.senderId !== publicIdentity.id && !notBlocked(message.senderId)) continue;
      const fileId = archiveId(message);
      if (seen.has(fileId) || readable[fileId] || readable[message.id]) continue;
      seen.add(fileId);
      needed.push({id:fileId, name:message.file.name, size:message.file.size});
    }
    return needed;
  }
  function syncPendingFileNeeds(session) {
    const selfId = publicIdentity.id;
    if (!syncFileHandshake(session)) return false;
    const needs = syncNeededFiles(session);
    if (!needs.length) return false;
    const tasks = syncFileTasks(session).filter(task => task.direction === 'in');
    const providers = syncFileProviders(session, selfId);
    for (const file of needs) {
      const existing = tasks.filter(task => task.messageId === file.id);
      if (existing.some(task => ['pending','queued','transferring','done','skipped'].includes(task.status))) continue;
      if (providers.some(p => !session.fileOffers?.[p.peerId]?.complete)) return true;
      const failed = new Set(existing.filter(task => task.status === 'failed').map(task => task.peerId));
      if (providers.some(p => !failed.has(p.peerId) && syncOfferHasFile(session.fileOffers?.[p.peerId], file))) return true;
    }
    return false;
  }
  function syncIncomingFinished(session) {
    return Object.values(session.incoming || {}).every(entry => entry.finished);
  }
  function syncFilesSettled(session) {
    if (!syncFileHandshake(session)) return !syncPendingFileTask(session);
    const self = session.participants?.find(p => p.peerId === publicIdentity.id);
    const choice = normalizeSyncChoices(self);
    if (!choice) return false;
    if ((choice.fileSend || choice.fileReceive) && !session.localCatalog?.reported) return false;
    if (!syncIncomingFinished(session)) return false;
    if (syncPendingFileTask(session) || syncPendingFileNeeds(session)) return false;
    return true;
  }
  function syncPendingFileWork(session) {
    if (syncPendingFileTask(session) || syncPendingFileNeeds(session)) return true;
    if (!syncFileHandshake(session)) return false;
    if (!syncFilesSettled(session)) return true;
    const selfId = publicIdentity.id;
    return (session.participants || []).some(p => p.peerId !== selfId && !p.legacy &&
      !(session.fileDonePeers || []).includes(p.peerId));
  }
  function visibleSyncSession(session) {
    const out = copy(session);
    delete out.bufferedPages;
    delete out.timeoutArmed;
    delete out.sentTo;
    delete out.fileHints;
    delete out.fileOffers;
    delete out.localCatalog;
    delete out.fileDonePeers;
    delete out.localFileDone;
    return out;
  }
  function syncSessionList() {
    return [...syncSessions.values()].map(visibleSyncSession);
  }
  function pruneSyncSessions() {
    if (syncSessions.size < 150) return;
    const now = Date.now();
    for (const [id, session] of syncSessions) {
      if (session.status === 'done' && now - (session.completedAt || session.createdAt || 0) > 5 * 60 * 1000)
        { clearSyncTimer(id); syncSessions.delete(id); }
      if (syncSessions.size < 120) break;
    }
  }
  function clearSyncTimer(syncId) { clearTimeout(syncTimers.get(syncId)); syncTimers.delete(syncId); }
  function setSyncTimer(syncId, fn, ms) {
    clearSyncTimer(syncId);
    syncTimers.set(syncId, setTimeout(() => {
      syncTimers.delete(syncId);
      void Promise.resolve().then(fn).catch(error => emit({type:'error', error:error?.message || '同步处理失败。'}));
    }, ms));
  }
  function snapshot() {
    const peers = data.peers.map(p => data.settings.showAccounts === false || p.showAccounts === false ? {...p,accounts:null} : p);
    return copy({ self: {...publicIdentity, ip: localIP}, settings: data.settings, peers, rooms: data.rooms, requests: data.requests, messages: data.messages, conversations: data.conversations || {},
      historySync: [...pulls.values()].map(({peerId,done,total}) => ({peerId,done,total})),
      syncSessions: syncSessionList(),
      lastOfflineAt: data.lastOfflineAt || data.createdAt || 0 });
  }
  const storage = G.browser?.storage?.local || G.chrome?.storage?.local;
  const storageEvents = (G.browser || G.chrome)?.storage?.onChanged;
  let lastSaved = '';
  function locked(fn) {
    return G.navigator?.locks ? G.navigator.locks.request('bjtuca-chatroom-state', fn) : fn();
  }
  function applyStored(value) {
    if (!value || value.schema !== 1 || value.identity?.publicKey?.x !== data.identity.publicKey.x
        || value.identity?.publicKey?.y !== data.identity.publicKey.y) fail('聊天室身份存储已更改，请重新打开聊天室。');
    data = copy(value);
    delete data.syncSessions;
    data.groupJoinProofs ||= {};
    removeStoredPresenceMessages();
    publicIdentity.nickname = data.settings.nickname;
    publicIdentity.avatar = data.settings.avatar || '';
    publicIdentity.showAccounts = data.settings.showAccounts !== false;
    if (!publicIdentity.showAccounts) {
      delete publicIdentity.accounts;
      for (const p of data.peers) delete p.accounts;
    }
  }
  async function save() {
    const stored = {...data, syncSessions: syncSessionList()};
    delete data.syncSessions;
    lastSaved = JSON.stringify(stored);
    await storage.set({ [KEY]: stored });
  }
  function linkedPeers() {
    return data.peers.filter(p => !p.blocked && p.online && link && (!link.isConnected || link.isConnected(p.id))).map(p => p.id);
  }
  function serial(fn) {
    const task = queue.then(() => ready).then(fn);
    queue = task.catch(() => {});
    return task;
  }
  async function evictFileHandles(previous) {
    const keep = new Set(data.messages.map(m => m.fileHandleRef));
    const removed = [...new Set(previous.map(m => m.fileHandleRef).filter(key =>
      typeof key === 'string' && key.startsWith('chatroom-file:') && !keep.has(key)))];
    if (!removed.length) return;
    let db;
    try {
      db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('BJTUCA-FileSystem', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('handles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await navigator.locks.request('bjtu-extension-download-name', async () => {
        const privateNames = new Set();
        await new Promise((resolve, reject) => {
          const tx = db.transaction('handles', 'readwrite'), store = tx.objectStore('handles');
          let remaining = removed.length;
          for (const key of removed) {
            const read = store.get(key);
            read.onsuccess = () => {
              if (read.result?.privateName) privateNames.add(read.result.privateName);
              store.delete(key);
              if (--remaining === 0 && privateNames.size) {
                const retained = store.getAll();
                retained.onsuccess = () => {
                  for (const value of retained.result) privateNames.delete(value?.privateName);
                };
              }
            };
          }
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
        if (privateNames.size) {
          const inbox = await (await navigator.storage.getDirectory()).getDirectoryHandle('chatroom-inbox');
          await Promise.all([...privateNames].map(name => inbox.removeEntry(name).catch(error => {
            if (error?.name !== 'NotFoundError') throw error;
          })));
          const channel = new BroadcastChannel('bjtu-extension-downloads');
          channel.postMessage('changed'); channel.close();
        }
      });
    } catch (error) { emit({type:'error', error:'清理本地文件引用失败：' + (error?.message || '存储不可用')}); }
    finally { db?.close(); }
  }
  async function commit(fn, skip) {
    return serial(() => locked(async () => {
      if (skip?.()) return { result: {}, effects: [] };
      const stored = (await storage.get(KEY))[KEY];
      if (stored) applyStored(stored);
      const before = copy(data), identityBefore = copy(publicIdentity), effects = [];
      try {
        const result = await fn(effects);
        data.lastOnlineAt = Date.now();
        await save();
        await evictFileHandles(before.messages);
        emit({ type: 'state', state: snapshot() });
        if (result?.event) emit(result.event);
        return { result, effects };
      } catch (error) { data = before; publicIdentity = identityBefore; throw error; }
    }));
  }
  async function deliver(effects) {
    const sendOne = async ({ peerId, type, payload, directOnly }) => {
      const stalePage = () => type === 'history-sync-page' &&
        !syncPageActive(payload.syncId);
      if (stalePage()) return false;
      if (type === 'message') {
        const active = await serial(() => data.messages.some(m => m.id === payload.id && m.delivery?.[peerId]?.status === 'sending'));
        if (!active) return false;
      }
      try {
        if (!link || typeof link.sendPeer !== 'function') fail('尚未连接点对点引擎。');
        const packet = await makePacket(type, payload);
        if (stalePage()) return false;
        const result = await link.sendPeer(peerId, packet, {directOnly});
        if (result === false || result?.ok === false || result?.error) fail('对方连接不可用。');
      } catch (error) {
        if (type !== 'message') throw error;
        await commit(() => {
          const m = data.messages.find(m => m.id === payload.id), d = m?.delivery?.[peerId];
          if (d?.status === 'sending') {
            Object.assign(d, { status: 'queued', errorCode: 'CONNECTION', error: error.message, nextRetryAt: Date.now() + retryDelay(d.attempts) });
            messageStatus(m);
          }
        });
        return false;
      }
    };
    // Keep negotiation/roster order and page order stable per sync session.
    let syncChain = Promise.resolve();
    const tasks = effects.map(effect => {
      if (!effect.type.startsWith('history-sync-')) return sendOne(effect);
      const task = syncChain.then(() => sendOne(effect));
      syncChain = task.catch(() => {});
      return task;
    });
    const results = await Promise.allSettled(tasks);
    const failure = results.find((r,index) => r.status === 'rejected' && !effects[index].directOnly &&
      !effects[index].type.startsWith('history-') && link?.isConnected?.(effects[index].peerId) !== false);
    if (failure) emit({ type: 'error', error: failure.reason?.message || '部分数据未能送达。' });
    const sent = results.filter(r => r.status === 'fulfilled' && r.value !== false).length;
    return { sent, failed: results.length - sent };
  }
  const retryDelay = attempts => Math.min(60000, 1000 * 2 ** Math.min(attempts, 6));
  function messageStatus(m) {
    const statuses = Object.values(m.delivery).map(d => d.status);
    m.status = !statuses.length ? 'local' : statuses.includes('sending') ? 'sending' : statuses.includes('queued') ? 'queued'
      : statuses.includes('rejected') ? 'rejected' : statuses.includes('withdrawn') ? 'withdrawn' : 'delivered';
  }
  function privateDenial(p) {
    return p.blockedByPeer ? 'BLOCKED' : p.friendRequiredByPeer ? 'FRIEND_REQUIRED' : '';
  }
  function systemMessage(peerId, code, text, { suppressNotification = false } = {}) {
    // A locally blocked peer's policy changes must not add notifications or
    // resurrect a hidden/deleted conversation on our side.
    if (peer(peerId)?.blocked) return;
    history({ id: crypto.randomUUID(), senderId: peerId, conversationId: 'peer:' + peerId,
      system: true, code, text: text || rejectionText[code] || '对方已取消拉黑。', createdAt: Date.now(),
      ...(suppressNotification ? { suppressNotification } : {}) });
  }
  function publicPresenceEvent(p, joined) {
    // Bulk peer transitions when we join/leave are represented by our own event.
    if (!presenceConnected || (!joined && suppressedPresenceLeaves.has(p.id))) return;
    const view = data.conversations?.public;
    if (view?.hidden && !view.deleted) view.hidden = false;
    const name = p.remark || p.nickname || p.ip || p.id;
    return {type: 'public-presence', joined, message: {
      id: crypto.randomUUID(), senderId: p.id, conversationId: 'public', system: true,
      text: `「${name}」${joined ? '进入了公共群聊' : '离开了公共群聊'}`, createdAt: Date.now()
    }};
  }
  let presenceBatch = null;
  let presenceConnected = false;
  const suppressedPresenceLeaves = new Set();
  function sendPresenceNotification(message) {
    void G.chrome?.runtime?.sendMessage?.({
      type:'BJTU_CHATROOM_PUBLIC_PRESENCE', ...message
    })?.catch(() => {});
  }
  function finishPresenceBatch(batch) {
    if (presenceBatch !== batch) return;
    clearTimeout(batch.deadline); clearTimeout(batch.settled); presenceBatch = null;
    sendPresenceNotification({ summary: true,
      peerIds: data.peers.filter(p => p.online && !p.blocked).map(p => p.id) });
  }
  function settlePresenceBatch() {
    const batch = presenceBatch;
    if (!batch || batch.pending.size) return;
    clearTimeout(batch.settled);
    batch.settled = setTimeout(() => finishPresenceBatch(batch), 500);
  }
  function setPresenceConnection({ connected, peerIds = [] }) {
    if (presenceConnected && !connected && data?.schema === 1) {
      data.lastOfflineAt = Date.now();
      void serial(async () => { data.lastOfflineAt = Date.now(); await save(); }).catch(() => {});
    }
    if (presenceConnected !== connected) {
      presenceConnected = connected;
      if (connected && !data.peers.some(p => p.online)) publicIdentity.onlineSince = Date.now();
      emit({type:'public-presence',joined:connected,self:true,message:{id:crypto.randomUUID(),
        senderId:publicIdentity.id,conversationId:'public',system:true,selfPresence:true,
        text:connected ? '你进入了公共群聊' : '你离开了公共群聊',createdAt:Date.now()}});
    }
    if (presenceBatch) { clearTimeout(presenceBatch.deadline); clearTimeout(presenceBatch.settled); presenceBatch = null; }
    if (!connected) {
      for (const p of data?.peers || []) if (p.online) suppressedPresenceLeaves.add(p.id);
      return;
    }
    suppressedPresenceLeaves.clear();
    const batch = { pending: new Set(peerIds.filter(value => /^[a-f0-9]{64}$/.test(value)
      && value !== publicIdentity.id && !peer(value)?.online)) };
    presenceBatch = batch;
    batch.deadline = setTimeout(() => finishPresenceBatch(batch), 30000);
    settlePresenceBatch();
  }
  function publishPublicPresence(event) {
    if (!event || !presenceConnected) return;
    if (event.joined) suppressedPresenceLeaves.delete(event.message.senderId);
    else if (suppressedPresenceLeaves.delete(event.message.senderId)) return;
    if (presenceBatch) {
      presenceBatch.pending.delete(event.message.senderId);
      settlePresenceBatch();
      return;
    }
    sendPresenceNotification({ peerId:event.message.senderId, joined:event.joined });
  }
  function removeStoredPresenceMessages() {
    const isPresence = m => m.conversationId === 'public' && m.system &&
      (m.code === 'PUBLIC_ONLINE' || m.code === 'PUBLIC_OFFLINE');
    if (!data.messages.some(isPresence)) return;
    const view = data.conversations?.public;
    if (view) {
      let remaining = view.unread || 0;
      // The unread counter covers the most recent incoming messages only.
      for (let i = data.messages.length - 1; i >= 0 && remaining > 0; i--) {
        const m = data.messages[i];
        if (m.conversationId !== 'public' || m.senderId === publicIdentity.id) continue;
        remaining--;
        if (isPresence(m)) view.unread--;
      }
      if (data.messages.some(m => m.id === view.lastMessageId && isPresence(m))) {
        const last = data.messages.findLast(m => m.conversationId === 'public' && !isPresence(m));
        Object.assign(view, {lastText: last?.text || '', lastAt: last?.createdAt || 0,
          lastMessageId: last?.id || '', lastSenderId: last?.senderId || '', lastOwn: last?.senderId === publicIdentity.id});
      }
    }
    data.messages = data.messages.filter(m => !isPresence(m));
  }
  function queueMessage(m, effects, force = false, onlyPeer) {
    for (const [peerId, d] of Object.entries(m.delivery || {})) {
      if (onlyPeer && onlyPeer !== peerId) continue;
      if (d.status !== 'queued' || (!force && d.nextRetryAt > Date.now())) continue;
      const p = peer(peerId), code = !p ? 'INVALID_MESSAGE' : m.conversationId.startsWith('peer:') ? privateDenial(p) : p.blockedByPeer ? 'BLOCKED' : '';
      if (code) { Object.assign(d, { status: 'rejected', errorCode: code, error: rejectionText[code], nextRetryAt: 0 }); continue; }
      if (!p.online || !link || (link.isConnected && !link.isConnected(peerId))) continue;
      Object.assign(d, {status: 'sending', attempts: d.attempts + 1, errorCode: '', error: '', nextRetryAt: Date.now() + ACK_TIMEOUT});
      enqueue(effects, peerId, 'message', {id: m.id, senderId: m.senderId, conversationId: m.conversationId.startsWith('peer:') ? 'peer:' + peerId : m.conversationId, text: m.text, createdAt: m.createdAt, proof:m.proof});
    }
    messageStatus(m);
  }
  async function flushOutbox(onlyPeer) {
    if (flushing || disposed) return;
    flushing = true;
    try {
      const pending = await serial(() => data.messages.some(m => Object.entries(m.delivery || {}).some(([peerId, d]) => {
        if (onlyPeer && onlyPeer !== peerId) return false;
        if (d.status === 'sending') return d.nextRetryAt <= Date.now();
        const p = peer(peerId);
        return d.status === 'queued' && (onlyPeer || d.nextRetryAt <= Date.now()) && p?.online && link && (!link.isConnected || link.isConnected(peerId));
      })));
      if (!pending) return;
      const {effects} = await commit(effects => {
        for (const m of data.messages) {
          if (!m.delivery) continue;
          for (const [peerId, d] of Object.entries(m.delivery)) {
            if (onlyPeer && peerId !== onlyPeer) continue;
            if (d.status === 'sending' && d.nextRetryAt <= Date.now()) Object.assign(d, {
              status: 'queued', errorCode: 'ACK_TIMEOUT', error: '未收到对方确认，等待重试。', nextRetryAt: Date.now() + retryDelay(d.attempts)
            });
          }
          queueMessage(m, effects, !!onlyPeer, onlyPeer);
        }
      });
      await deliver(effects);
    } catch (error) { emit({type:'error', error:error.message}); }
    finally { flushing = false; }
  }
  function peer(peerId) { return data.peers.find((p) => p.id === id(peerId)); }
  function allowed(peerId, friendPolicy = true) {
    const p = peer(peerId);
    return !!p && !p.blocked && (!friendPolicy || !data.settings.requireFriend || p.friend);
  }
  // Group/public archives can be relayed by one member for another member we
  // have never paired with directly. Only a known local block should reject them.
  function notBlocked(peerId) { return peer(peerId)?.blocked !== true; }
  function requirePeer(peerId, friendPolicy = true) {
    const p = peer(peerId);
    if (!allowed(peerId, friendPolicy)) fail('对方已被屏蔽或不符合好友策略。');
    if (!p.online) fail('对方不在线，请重新配对。');
    return p;
  }
  function sharedGroup(peerId) { return data.rooms.some((r) => r.members.includes(publicIdentity.id) && r.members.includes(peerId)); }
  // Keep signal order per peer without holding the state queue during adapter I/O.
  const signalSends = new Map(), signalReceives = new Map();
  async function orderedSignal(tasks, peerId, fn) {
    const task = (tasks.get(peerId) || Promise.resolve()).then(fn, fn);
    tasks.set(peerId, task);
    try { return await task; }
    finally { if (tasks.get(peerId) === task) tasks.delete(peerId); }
  }
  function validSignal(signal) {
    return !!signal && typeof signal === 'object' && encoder.encode(JSON.stringify(signal)).length <= 65536;
  }
  const ephemeralSeen = new Set();
  function rememberEphemeral(seenId) {
    if (ephemeralSeen.has(seenId)) return false;
    ephemeralSeen.add(seenId);
    if (ephemeralSeen.size > MAX.seen) ephemeralSeen.delete(ephemeralSeen.values().next().value);
    return true;
  }
  function room(roomId) {
    const r = data.rooms.find((r) => r.id === token(roomId));
    if (!r || !r.members.includes(publicIdentity.id)) fail('你不是该群成员。');
    return r;
  }
  function pushRequest(r, outgoing = false) {
    const list = outgoing ? data.outgoing : data.requests;
    if (list.some((x) => x.id === r.id)) return;
    if (list.length >= MAX.requests) fail('待处理请求过多，请先处理现有请求。');
    list.push(r);
  }
  function enqueue(effects, peerId, type, payload, directOnly = false) { effects.push({ peerId, type, payload: copy(payload), directOnly }); }
  function fanout(effects, ids, type, payload) {
    for (const target of new Set(ids)) if (target !== publicIdentity.id && allowed(target, false) && peer(target).online) enqueue(effects, target, type, payload);
  }
  function history(message) {
    if (message.system) message.text = message.text.replace(/[。.]$/u,'');
    const view = conversationView(message.conversationId);
    delete view.deleted;
    view.hidden = false;
    if (!message.synced || message.createdAt >= (view.lastAt || 0)) {
      view.lastText = message.text; view.lastMessageId = message.id;
      view.lastAt = message.synced ? message.createdAt : Date.now(); view.lastSenderId = message.senderId;
      view.lastOwn = message.senderId === publicIdentity.id;
    }
    if (message.senderId !== publicIdentity.id) view.unread = Math.min(999999, view.unread + 1);
    data.messages.push(message);
    if (data.messages.length > MAX.messages) data.messages.splice(0, data.messages.length - MAX.messages);
    trimHistory();
  }
  function conversationView(conversationId) {
    data.conversations ||= {};
    if (!Object.hasOwn(data.conversations, conversationId)) Object.defineProperty(data.conversations, conversationId, {
      enumerable: true, configurable: true, writable: true, value: {unread: 0, muted: false, hidden: false}
    });
    return data.conversations[conversationId];
  }
  function trimHistory() {
    let bytes = 0, start = data.messages.length;
    while (start > 0) {
      const size = encoder.encode(JSON.stringify(data.messages[start - 1])).length;
      if (bytes + size > MAX.historyBytes) break;
      bytes += size; start--;
    }
    if (start) data.messages.splice(0, start);
  }
  function validRoom(value) {
    if (!value || typeof value !== 'object') fail('无效群信息。');
    token(value.id); str(value.name, 60);
    if (!/^group:[A-Za-z0-9-]{1,80}$/.test(value.id)) fail('无效群标识。');
    if (!Number.isSafeInteger(value.version) || value.version < 1 || !Array.isArray(value.members) || value.members.length > MAX.members || new Set(value.members).size !== value.members.length) fail('无效群成员版本。');
    value.members.forEach(id);
    const memberStates = value.memberStates || Object.fromEntries(value.members.map(member => [member, {version:value.version, actor:member, present:true}]));
    if (!memberStates || typeof memberStates !== 'object' || Array.isArray(memberStates) || Object.keys(memberStates).length > MAX.peers) fail('群成员状态过多。');
    for (const [member, state] of Object.entries(memberStates)) {
      id(member); id(state.actor);
      if (!Number.isSafeInteger(state.version) || state.version < 1 || typeof state.present !== 'boolean') fail('无效成员状态。');
    }
    const members = Object.keys(memberStates).filter(member => memberStates[member].present);
    if (members.length > MAX.members || members.length !== value.members.length || members.some(member => !value.members.includes(member))) fail('群成员状态不一致。');
    const states = Object.fromEntries(Object.entries(memberStates).map(([member, state]) => {
      const {version, actor, present} = state;
      const invitation = present ? readGroupInvitation(state.invitation) : null;
      return [member, {version, actor, present, ...(invitation ? {invitation} : {})}];
    }));
    const creator = /^group:([a-f0-9]{64})[a-f0-9]{16}$/.exec(value.id)?.[1];
    const ownerId = [value.ownerId, creator].find(member => members.includes(member)) || null;
    const term = Number.isSafeInteger(value.term) && value.term > 0 ? value.term : 0;
    const transfers = Array.isArray(value.transfers) ? value.transfers.slice(-64) : [];
    const avatar = publicAvatar(value.avatar);
    return {id:value.id, ownerId, term, transfers, name:value.name, ...(avatar ? {avatar} : {}), version:Math.max(value.version, ...Object.values(memberStates).map(state => state.version)), members, memberStates:states};
  }
  function earliestOnline(r, except) {
    const since = member => member === publicIdentity.id ? publicIdentity.onlineSince : peer(member)?.onlineSince;
    return r.members.filter(member => member !== except && (member === publicIdentity.id || peer(member)?.online))
      .sort((a,b) => (since(a) || Infinity) - (since(b) || Infinity) || a.localeCompare(b))[0] || null;
  }
  function electOwner(r) {
    if (r.members.includes(r.ownerId)) return;
    r.ownerId = earliestOnline(r);
    r.term++;
    r.transfers = [];
    r.electedAt = Date.now();
  }
  // A member may forward a handoff to offline peers, but cannot grant itself
  // ownership by changing the ownerId field of a group-state snapshot.
  const transferBytes = (roomId, term, to) => encoder.encode(canonical(['group-owner',roomId,term,to]));
  async function transferOwner(r, to) {
    const {x,y} = publicIdentity.publicKey;
    const term = r.term + 1;
    const signature = b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'}, privateKey, transferBytes(r.id,term,to)));
    r.transfers = [...r.transfers, {term,to,x,y,signature}].slice(-64);
    r.term = term;
    r.ownerId = to;
    delete r.electedAt;
  }
  async function acceptTransfers(r, transfers) {
    if (!Array.isArray(transfers) || !r.ownerId) return false;
    let changed = false;
    for (const grant of transfers.slice(-64)) {
      if (grant?.term !== r.term + 1 || !r.members.includes(grant.to)) continue;
      const {term,to,x,y,signature} = grant;
      const key = await importIdentity({id:r.ownerId,nickname:'',publicKey:{kty:'EC',crv:'P-256',x,y}});
      if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,unb64(signature),transferBytes(r.id,term,to))) fail('无效群主转让。');
      r.transfers = [...r.transfers,{term,to,x,y,signature}].slice(-64);
      r.term = term;
      r.ownerId = to;
      delete r.electedAt;
      changed = true;
    }
    return changed;
  }
  function readGroupInvitation(value) {
    if (!/^[a-f0-9]{64}$/.test(value?.inviter || '') || typeof value.requestId !== 'string' ||
        !value.requestId.trim() || value.requestId.length > 100) return null;
    const name = text => typeof text === 'string' ? text.slice(0, 80) : '';
    return {inviter:value.inviter, requestId:value.requestId, actorName:name(value.actorName), targetName:name(value.targetName)};
  }
  function setMember(r, member, present, invitation = null) {
    // Independent membership clocks preserve departures during concurrent joins.
    if (present && !r.members.includes(member) && r.members.length >= MAX.members) fail('群成员数量已达到上限。');
    r.memberStates ||= Object.fromEntries(r.members.map(member => [member, {version:r.version, actor:member, present:true}]));
    if (!r.memberStates[member] && Object.keys(r.memberStates).length >= MAX.peers) fail('群成员历史已达上限。');
    r.memberStates[member] = {version:++r.version, actor:publicIdentity.id, present, ...(invitation ? {invitation} : {})};
    r.members = Object.keys(r.memberStates).filter(key => r.memberStates[key].present);
  }
  // A reconnecting invitee may be unknown to members who missed the initial
  // broadcast. The inviter signs only the grant, not a third party's roster.
  const joinGrant = (roomId, member, inviter, version, requestId) =>
    encoder.encode(canonical(['bjtu-chatroom-group-join', roomId, member, inviter, version, ...(requestId ? [requestId] : [])]));
  async function createJoinProof(r, member, requestId) {
    const {id: inviter, publicKey: {x, y}} = publicIdentity;
    const version = r.version + 1;
    const signature = b64(await crypto.subtle.sign({name:'ECDSA', hash:'SHA-256'},
      privateKey, joinGrant(r.id, member, inviter, version, requestId)));
    return {inviter, x, y, version, signature, requestId};
  }
  async function acceptJoinProof(r, member, proof) {
    if (!proof || !r.members.includes(proof.inviter) ||
        !Number.isSafeInteger(proof.version) || proof.version < 2 ||
        proof.version <= (r.memberStates[member]?.version || 0)) return false;
    try {
      const key = await importIdentity({id:proof.inviter, nickname:'',
        publicKey:{kty:'EC', crv:'P-256', x:proof.x, y:proof.y}});
      if (!await crypto.subtle.verify({name:'ECDSA', hash:'SHA-256'}, key,
        unb64(proof.signature), joinGrant(r.id, member, proof.inviter, proof.version,
          proof.requestId == null ? null : token(proof.requestId)))) return false;
    } catch { return false; }
    if (r.members.length >= MAX.members || (!r.memberStates[member] &&
        Object.keys(r.memberStates).length >= MAX.peers)) return false;
    r.memberStates[member] = {version:proof.version, actor:member, present:true};
    r.members.push(member);
    r.version = Math.max(r.version, proof.version);
    return true;
  }
  function removeMember(effects, r, member) {
    if (!r.members.includes(member)) return;
    const oldMembers = [...r.members]; setMember(r, member, false);
    electOwner(r);
    data.outgoing = data.outgoing.filter(request => request.roomId !== r.id || request.to !== member);
    for (const message of data.messages) if (message.conversationId === r.id && message.delivery?.[member] && message.delivery[member].status !== 'delivered') {
      Object.assign(message.delivery[member], {status:'withdrawn', error:'', errorCode:'', nextRetryAt:0}); messageStatus(message);
    }
    groupBroadcast(effects, r, oldMembers);
  }
  function groupEvent(r, actor, requestId, target, targetName, actorName) {
    const eventId = `${actor}:invite:${requestId}`;
    if (data.messages.some(message => message.id === eventId)) return;
    const name = (who, supplied) => {
      if (who === publicIdentity.id) return publicIdentity.nickname || localIP || '我';
      const p = peer(who);
      return p?.remark || p?.nickname || (supplied && supplied !== who ? supplied : '') || p?.ip || '成员';
    };
    history({id:eventId, senderId:actor, conversationId:r.id, system:true, code:'GROUP_INVITE',
      text:`「${name(actor,actorName)}」已邀请「${name(target,targetName)}」加入群聊`, createdAt:Date.now()});
  }
  function recordGroupJoin(r, member, invitation) {
    if (!invitation) return;
    groupEvent(r, invitation.inviter, invitation.requestId, member, invitation.targetName, invitation.actorName);
  }
  function groupLeaveMessage(r, member, leaveId) {
    const state = r.memberStates[member];
    const notice = `leave-notice:${r.id}:${member}:${state.version}:${state.actor}`;
    if (data.seen.includes(notice)) return;
    data.seen.push(notice);
    leaveId ??= notice;
    const eventId = `${member}:leave:${leaveId}`;
    if (data.messages.some(message => message.id === eventId)) return;
    const p = peer(member);
    const name = member === publicIdentity.id ? publicIdentity.nickname || localIP || '我' : p?.remark || p?.nickname || p?.ip || '成员';
    history({id:eventId,senderId:member,conversationId:r.id,system:true,code:'GROUP_LEAVE',
      text:`「${name}」退出了群聊`,createdAt:Date.now()});
  }
  function groupStatePayload(r) {
    const joinProof = data.groupJoinProofs[r.id];
    return joinProof ? {room:r, joinProof} : {room:r};
  }
  function groupBroadcast(effects, r, oldMembers = []) {
    fanout(effects, [...oldMembers, ...r.members], 'group-state', groupStatePayload(r));
  }
  function announceJoin(effects, r) {
    // The invitee is the authority for "I joined": broadcast the updated member
    // list first so every recipient knows the new member before the event arrives.
    groupBroadcast(effects, r);
    const target = publicIdentity.id;
    const {inviter, requestId, actorName, targetName} = r.memberStates[target].invitation;
    recordGroupJoin(r, target, r.memberStates[target].invitation);
    fanout(effects, r.members, 'group-event', {roomId:r.id, actor:inviter, requestId, target, actorName, targetName});
  }
  function joinRoom(value, proof, inviter, requestId) {
    const r = validRoom(value);
    if (!data.rooms.some(room => room.id === r.id) && data.rooms.length >= MAX.rooms) fail('群聊数量已达到上限。');
    const p = peer(inviter);
    setMember(r, publicIdentity.id, true, {inviter, requestId, actorName:p?.nickname || p?.ip || '成员',
      targetName:publicIdentity.nickname || localIP || '成员'});
    data.rooms = data.rooms.filter(room => room.id !== r.id); data.rooms.push(r);
    const view = conversationView(r.id);
    delete view.leftGroupName;
    delete view.deleted;
    view.hidden = false;
    data.departedRooms = data.departedRooms.filter(room => room.roomId !== r.id);
    if (proof) data.groupJoinProofs[r.id] = proof;
    else delete data.groupJoinProofs[r.id];
    return r;
  }
  function archiveGroup(r) {
    const view = conversationView(r.id);
    view.leftGroupName = r.name;
    data.rooms = data.rooms.filter(room => room !== r);
    delete data.groupJoinProofs[r.id];
    for (const message of data.messages) if (message.conversationId === r.id) {
      for (const delivery of Object.values(message.delivery || {})) if (['queued', 'sending'].includes(delivery.status)) {
        Object.assign(delivery, {status:'withdrawn', error:'', errorCode:'', nextRetryAt:0});
      }
      if (message.delivery) messageStatus(message);
    }
  }
  function welcomeMember(effects, r, pending, avatarBudget = 96 * 1024) {
    const profiles = r.members.filter(member => member !== pending.to && member !== publicIdentity.id).map(member => {
      const p = peer(member), avatar = publicAvatar(p?.avatar);
      const includeAvatar = avatar && avatar.length <= avatarBudget ? (avatarBudget -= avatar.length, avatar) : '';
      return {id:member, nickname:p?.nickname || '', ip:p?.ip || '', device:publicDevice(p), version:profileVersion(p?.version),
        ...(includeAvatar ? {avatar:includeAvatar} : {})};
    });
    if (pending.shareHistory) {
      historyGrants.set(pending.id, {roomId:r.id, peerId:pending.to, until:Date.now()});
      setTimeout(() => historyGrants.delete(pending.id), 300000);
    }
    enqueue(effects,pending.to,'group-welcome',{roomId:r.id,requestId:pending.id,profiles,shareHistory:!!pending.shareHistory});
  }
  function receiveWelcome(from, payload, effects) {
    const r = room(payload.roomId), invitation = data.groupJoinProofs[r.id];
    if (!invitation || invitation.inviter !== from || !invitation.requestId ||
        invitation.requestId !== payload.requestId || !r.members.includes(from)) return;
    if (Array.isArray(payload.profiles)) for (const info of payload.profiles.slice(0,MAX.members)) {
      if (!r.members.includes(info?.id) || info.id === publicIdentity.id || info.id === from || peer(info.id) || data.peers.length >= MAX.peers) continue;
      const nickname = str(info.nickname,40,true).trim(), ip = str(info.ip,64,true), avatar = publicAvatar(info.avatar);
      data.peers.push({id:info.id, nickname, ...(avatar ? {avatar} : {}), ip, device:publicDevice(info), version:profileVersion(info.version),
        online:false, reconnectable:true, blocked:false, friend:false, remark:''});
    }
    if (payload.shareHistory === true && !pulls.has(invitation.requestId))
      requestPage({peerId:from,since:1,done:0,total:null,roomId:r.id,grant:invitation.requestId},effects);
  }
  async function invite(effects, r, peerIds, shareHistory = false) {
    if (!Array.isArray(peerIds) || !peerIds.length || peerIds.length > MAX.members) fail('请选择有效邀请成员。');
    for (const peerId of new Set(peerIds)) {
      id(peerId);
      if (r.members.includes(peerId)) continue;
      requirePeer(peerId, false);
      if (data.outgoing.some((x) => x.type === 'group' && x.to === peerId && x.roomId === r.id)) continue;
      const requestId = crypto.randomUUID();
      pushRequest({ id: requestId, type: 'group', to: peerId, roomId: r.id, shareHistory:shareHistory === true, createdAt: Date.now() }, true);
      const event = {roomId:r.id, requestId, target:peerId, targetName:peer(peerId)?.nickname || peer(peerId)?.ip || peerId, actorName:publicIdentity.nickname || localIP || '我'};
      enqueue(effects, peerId, 'group-invite', { requestId, room: r, event, joinProof:await createJoinProof(r, peerId, requestId) });
    }
  }
  async function initialize() {
    if (!storage || !crypto?.subtle) fail('需要浏览器扩展本地存储和 Web Crypto。');
    const stored = (await storage.get(KEY))[KEY];
    if (stored && stored.schema !== 1) fail('聊天室存储版本不兼容，未覆盖现有身份。');
    if (stored) {
      data = copy(stored); delete data.syncSessions;
      if (!data.identity?.privateKey || !data.identity?.publicKey) fail('身份存储不完整，未重置原身份。');
      privateKey = await crypto.subtle.importKey('jwk', data.identity.privateKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    } else {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      privateKey = pair.privateKey;
      data = { schema: 1, identity: { privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey), publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey) }, settings: { nickname: '', requireFriend: false, invitePolicyStranger: 'ask', invitePolicyFriend: 'allow' }, peers: [], rooms: [], requests: [], outgoing: [], messages: [], seen: [] };
    }
    const previousMessages = Array.isArray(data.messages) ? data.messages.slice() : [];
    for (const [name, limit] of Object.entries({ peers: MAX.peers, rooms: MAX.rooms, requests: MAX.requests, outgoing: MAX.requests, messages: MAX.messages, seen: MAX.seen })) {
      if (!Array.isArray(data[name])) fail('聊天室存储数据损坏，未覆盖原数据。');
      data[name] = data[name].slice(-limit);
    }
    data.rooms = data.rooms.map(value => {
      const r = validRoom(value);
      if (Number.isSafeInteger(value.electedAt)) r.electedAt = value.electedAt;
      return r;
    });
    data.departedRooms ||= [];
    data.groupJoinProofs ||= {};
    const validInvitePolicy = (value, fallback) => ['ask', 'allow', 'deny'].includes(value) ? value : fallback;
    data.settings = {
      nickname: str(data.settings?.nickname || '', 40, true),
      avatar: publicAvatar(data.settings?.avatar),
      requireFriend: data.settings?.requireFriend === true,
      showAccounts: data.settings?.showAccounts !== false,
      invitePolicyStranger: validInvitePolicy(data.settings?.invitePolicyStranger, 'ask'),
      invitePolicyFriend: validInvitePolicy(data.settings?.invitePolicyFriend, 'allow')
    };
    const pub = await crypto.subtle.importKey('jwk', data.identity.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    const fingerprint = hex(await crypto.subtle.digest('SHA-256', await crypto.subtle.exportKey('raw', pub)));
    if (data.settings.nickname === '设备-' + fingerprint.slice(0, 6)) data.settings.nickname = '';
    publicIdentity = { id: fingerprint, fingerprint, onlineSince: Date.now(), nickname: data.settings.nickname, avatar: data.settings.avatar, publicKey: data.identity.publicKey,
      version: await readLocalVersion(),
      background: G.BjtuChatroomBackgroundMode?.enabled === true, foreground: G.BjtuChatroomBackgroundMode?.enabled !== true,
      extensionPageOpen: G.BjtuChatroomBackgroundMode?.enabled !== true, extensionPageForeground: false, device: detectDevice(),
      showAccounts:data.settings.showAccounts, accounts: await readLocalAccounts().catch(()=>null) };
    removeStoredPresenceMessages();
    await importIdentity(publicIdentity);
    const proof = encoder.encode('bjtu-chatroom-identity-check');
    if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, proof), proof)) fail('持久身份密钥不匹配。');
    if (!passiveOptions) data.peers.forEach((p) => {
      if (p.online) p.offlineAt = p.lastSeen;
      p.online = false;
    });
    if (!passiveOptions) data.rooms.forEach(electOwner);
    data.receipts ||= [];
    const now = Date.now();
    if (!stored) {
      data.createdAt = now;
      data.lastOfflineAt = now;
    } else {
      const previousOnline = Number.isSafeInteger(data.lastOnlineAt) && data.lastOnlineAt > 0 ? data.lastOnlineAt : 0;
      if (previousOnline) data.lastOfflineAt = previousOnline;
      else if (!Number.isSafeInteger(data.lastOfflineAt) || data.lastOfflineAt <= 0)
        data.lastOfflineAt = Number.isSafeInteger(data.createdAt) && data.createdAt > 0 ? data.createdAt : now;
    }
    data.lastOnlineAt = now;
    for (const m of data.messages) if (!passiveOptions && m.delivery) {
      for (const d of Object.values(m.delivery)) if (d.status === 'sending') { d.status = 'queued'; d.nextRetryAt = 0; }
      messageStatus(m);
    }
    trimHistory();
    if (!stored || !passiveOptions) {
      await save();
      await evictFileHandles(previousMessages);
    }
  }
  function refreshAccounts() {
    return serial(async () => {
      const accounts = await readLocalAccounts();
      if (!publicIdentity.version) publicIdentity.version = await readLocalVersion();
      if (accounts) publicIdentity.accounts = accounts;
      else delete publicIdentity.accounts;
      return accounts;
    });
  }
  const ready = locked(initialize);
  ready.then(() => { if (!passiveOptions) { retryTimer = setInterval(() => void flushOutbox(), 1000); retryTimer.unref?.(); } }).catch(() => {});
  // Attach a handler without changing the rejecting ready Promise exposed to callers.
  ready.catch((error) => emit({ type: 'error', error: error.message }));
  const onStorageChanged = (changes, area) => {
    if (area !== 'local') return;
    const cacheChange = changes.popupFullscreenCourseCache;
    if (changes.username || changes.ssoLoginName || changes.casLoginName || changes.academicSystemStudentId ||
        changes.loginAccountHistory ||
        cacheChange?.oldValue?.currentAccountLoginName !== cacheChange?.newValue?.currentAccountLoginName) {
      void serial(async () => {
        const next = await readLocalAccounts();
        if (JSON.stringify(next) === JSON.stringify(publicIdentity.accounts || null)) return false;
        if (next) publicIdentity.accounts = next;
        else delete publicIdentity.accounts;
        emit({type:'state', state:snapshot()});
        return true;
      }).then(changed => {
        if (changed && !passiveOptions) return deliver(linkedPeers().map(peerId => ({peerId, type:'profile', payload:{}})));
      }).catch(error => emit({type:'error', error:error.message}));
    }
    if (!changes[KEY]?.newValue || JSON.stringify(changes[KEY].newValue) === lastSaved) return;
    void serial(async () => {
      const nickname = publicIdentity.nickname, avatar = publicIdentity.avatar, showAccounts = publicIdentity.showAccounts;
      applyStored((await storage.get(KEY))[KEY]);
      if (showAccounts !== publicIdentity.showAccounts && publicIdentity.showAccounts) {
        publicIdentity.accounts = await readLocalAccounts();
      }
      emit({ type: 'state', state: snapshot() });
      return nickname !== publicIdentity.nickname || avatar !== publicIdentity.avatar || showAccounts !== publicIdentity.showAccounts;
    }).then(changed => {
      if (!changed || passiveOptions) return;
      return deliver(linkedPeers().map(peerId => ({peerId, type:'profile', payload:{}})));
    }).catch(error => emit({ type: 'error', error: error.message }));
  };
  storageEvents?.addListener(onStorageChanged);
  G.addEventListener?.('pagehide', () => {
    disposed = true; clearInterval(retryTimer); storageEvents?.removeListener(onStorageChanged);
    for (const timer of syncTimers.values()) clearTimeout(timer);
    syncTimers.clear();
    if (!passiveOptions && data?.schema === 1) {
      data.lastOnlineAt = Date.now();
      void save().catch(() => {});
    }
  }, {once:true});

  async function makePacket(type, payload = {}) {
    await ready;
    str(type, 64);
    const identity = await serial(() => copy(publicIdentity));
    const packet = { protocol: PROTOCOL, id: crypto.randomUUID(), type, from: identity.id, identity, createdAt: Date.now(), payload: copy(payload) };
    const bytes = encoder.encode(canonical(packet));
    if (bytes.length > MAX.packet - 200) fail('协议包过大。');
    packet.signature = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, bytes));
    return packet;
  }
  async function verifyPacket(value, expectedIdentity) {
    try {
      await ready;
      const encoded = typeof value === 'string' ? value : JSON.stringify(value);
      if (typeof encoded !== 'string' || encoder.encode(encoded).length > MAX.packet) return false;
      const packet = JSON.parse(encoded);
      if (packet.protocol !== PROTOCOL || packet.from !== packet.identity?.id || !packet.payload || typeof packet.payload !== 'object') return false;
      if (expectedIdentity !== undefined && packet.from !== (typeof expectedIdentity === 'string' ? expectedIdentity : expectedIdentity?.id)) return false;
      if (Object.keys(packet).sort().join(',') !== 'createdAt,from,id,identity,payload,protocol,signature,type') return false;
      token(packet.id); str(packet.type, 64);
      if (!Number.isSafeInteger(packet.createdAt) || Math.abs(Date.now() - packet.createdAt) > 10 * 60 * 1000) return false;
      const key = await importIdentity(packet.identity), signature = unb64(packet.signature);
      delete packet.signature;
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, encoder.encode(canonical(packet)));
    } catch { return false; }
  }
  // Never forward profiles, delivery maps or local file handles.
  const archiveId = m => m.senderId === publicIdentity.id && !m.media &&
    !(typeof m.id === 'string' && m.id.startsWith(m.senderId + ':')) ? m.senderId + ':' + m.id : m.id;
  function archiveBytes(m, audience) {
    const scope = m.conversationId.startsWith('peer:') ? 'private:' + audience.join(':') : m.conversationId;
    return encoder.encode(canonical(['group-history-v1', m.senderId, archiveId(m), scope,
      m.createdAt, m.text, m.file || null, audience]));
  }
  async function certify(m) {
    const audience = m.conversationId.startsWith('peer:') ? [publicIdentity.id, m.conversationId.slice(5)].sort()
      : m.conversationId === 'public' ? null : room(m.conversationId).members.slice();
    const signature = b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,archiveBytes(m,audience)));
    const {x,y} = publicIdentity.publicKey;
    return {signature,x,y,audience};
  }
  function canShare(m, target) {
    if (!m.proof || m.system || m.conversationId.startsWith('peer:')) return false;
    if (m.conversationId === 'public') return m.proof.audience === null;
    const group = data.rooms.find(r => r.id === m.conversationId);
    return Array.isArray(m.proof.audience) && [publicIdentity.id,target,m.senderId].every(
      member => group?.members.includes(member) && m.proof.audience.includes(member));
  }
  // Manual sync fills gaps for current group members, including messages sent
  // before a member joined (their id is missing from the signed audience).
  function canSyncShare(m, target) {
    if (m.conversationId.startsWith('peer:')) {
      const pair = [publicIdentity.id, target].sort();
      return !m.system && m.conversationId === 'peer:' + target && allowed(target) &&
        pair.includes(m.senderId) && Array.isArray(m.proof?.audience) &&
        m.proof.audience.length === 2 && pair.every((id,i) => m.proof.audience[i] === id);
    }
    if (!m.proof || m.system || m.conversationId.startsWith('peer:')) return false;
    if (m.conversationId === 'public') return m.proof.audience === null;
    const group = data.rooms.find(r => r.id === m.conversationId);
    return !!group && Array.isArray(m.proof.audience) &&
      [publicIdentity.id,target,m.senderId].every(member => group.members.includes(member)) &&
      m.proof.audience.includes(m.senderId);
  }
  // Records created before the signed archive format have no proof. They can
  // still be exchanged within the current conversation membership.
  function canSyncLegacy(m, target) {
    if (m.proof || m.system || m.conversationId.startsWith('peer:')) return false;
    if (m.conversationId === 'public') return true;
    const group = data.rooms.find(r => r.id === m.conversationId);
    return !!group && [publicIdentity.id,target,m.senderId].every(member => group.members.includes(member));
  }
  function invitationArchive(m, roomId, inviter) {
    const r = data.rooms.find(item => item.id === roomId);
    return m.conversationId === roomId && !m.system && Array.isArray(m.proof?.audience) &&
      [inviter,m.senderId].every(member => r?.members.includes(member) && m.proof.audience.includes(member));
  }
  async function validArchive(m, from, invitedRoom, { sync = false } = {}) {
    try {
      if ((!sync && m.senderId === publicIdentity.id) || !notBlocked(m.senderId)) return false;
      if (invitedRoom ? !invitationArchive(m,invitedRoom,from)
          : !((sync || m.conversationId.startsWith('peer:')) ? canSyncShare(m,from) : canShare(m,from))) return false;
      const {signature,x,y,audience} = m.proof;
      const key = await importIdentity({id:m.senderId,nickname:'',publicKey:{kty:'EC',crv:'P-256',x,y}});
      return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,unb64(signature),archiveBytes(m,audience));
    } catch { return false; }
  }
  async function validSyncArchive(m, from) {
    if (m.proof) return validArchive(m, from, null, {sync:true});
    try {
      if (m.senderId === publicIdentity.id && from === publicIdentity.id) return false;
      if (!notBlocked(m.senderId)) return false;
      if (m.conversationId === 'public') return true;
      const group = data.rooms.find(r => r.id === m.conversationId);
      return !!group && [publicIdentity.id,from,m.senderId].every(member => group.members.includes(member));
    } catch { return false; }
  }
  // Sign our own pre-archive records so they can be verified and relayed. Never
  // certify copies received from another peer.
  async function certifyLocalLegacy(conversationId) {
    const direct = conversationId.startsWith('peer:');
    if (!direct && conversationId !== 'public' &&
        !data.rooms.some(r => r.id === conversationId && r.members.includes(publicIdentity.id))) return;
    for (const m of data.messages) {
      if (m.senderId !== publicIdentity.id || m.proof || m.system || m.synced || m.legacy ||
          m.conversationId !== conversationId) continue;
      try { m.proof = await certify(m); } catch {}
    }
  }
  function finishPull(peerId) {
    clearTimeout(pulls.get(peerId)?.timer);
    pulls.delete(peerId);
  }
  function requestPage(job,effects) {
    const {peerId,since,done} = job;
    const key = job.grant || peerId;
    job.request = crypto.randomUUID();
    clearTimeout(job.timer);
    job.timer = setTimeout(() => {
      if (pulls.get(key) === job) { finishPull(key); emit({type:'state',state:snapshot()}); }
    },15000);
    pulls.set(key,job);
    enqueue(effects,peerId,'history-request',{since,offset:done,request:job.request,...(job.grant ? {grant:job.grant} : {})});
  }
  function serveHistory(from, {since,offset,request,grant}, effects) {
    if (!Number.isSafeInteger(since) || since <= 0 || !Number.isSafeInteger(offset) || offset < 0 || offset > MAX.messages) return;
    const recipient = peer(from);
    if (!recipient.online || recipient.blockedByPeer) return;
    const access = grant && historyGrants.get(grant);
    const group = access && data.rooms.find(r => r.id === access.roomId);
    if (grant && (access?.peerId !== from || group?.memberStates[from]?.invitation?.requestId !== grant)) return;
    const candidates = data.messages.filter(m => m.senderId !== from &&
      (access ? m.createdAt <= access.until && invitationArchive(m,access.roomId,publicIdentity.id)
              : m.createdAt >= Math.max(since, recipient.firstSeen || 0) && canShare(m,from)) &&
      notBlocked(m.senderId) &&
      !['withdrawn','rejected'].includes(m.delivery?.[from]?.status));
    const items = [];
    let size = 0;
    for (const m of candidates.slice(offset,offset+12)) {
      const item = {id:archiveId(m),senderId:m.senderId,conversationId:m.conversationId,text:m.text,createdAt:m.createdAt,proof:m.proof,file:m.file};
      size += encoder.encode(JSON.stringify(item)).length;
      if (size > 48000) break;
      // Local consent applies only to file entries actually shared with this invitee.
      if (access && m.file) {
        m.fileInvitations ||= {};
        m.fileInvitations[from] = grant;
      }
      items.push(item);
    }
    enqueue(effects,from,'history-page',{request:token(request),total:candidates.length,items,...(grant ? {grant} : {})});
    if (access && offset + items.length >= candidates.length) historyGrants.delete(grant);
  }
  async function importHistory(from, {request,total,items,grant}, effects) {
    const key = grant || from, job = pulls.get(key);
    if (!job || job.peerId !== from || job.request !== request || !Array.isArray(items) || items.length > 12 ||
        !Number.isInteger(total) || total < 0 || total > MAX.messages) return;
    for (const item of items) {
      if (!item || !Number.isSafeInteger(item.createdAt) || item.createdAt < job.since ||
          item.createdAt > Date.now()+60000 || data.messages.some(m => m.id === item.id)) continue;
      if (typeof item.id !== 'string' || !item.id.startsWith(item.senderId+':') ||
          item.id.length > 165) continue;
      const m = {id:item.id,senderId:item.senderId,conversationId:token(item.conversationId),
        text:messageText(item.text),createdAt:item.createdAt,proof:item.proof,suppressNotification:true,synced:true};
      if (item.file) {
        if (!Number.isSafeInteger(item.file.size) || item.file.size < 0) continue;
        m.media = true; m.file = {name:str(item.file.name,180),size:item.file.size};
      }
      if (!await validArchive(m,from,job.roomId)) continue;
      if (pulls.get(key) !== job) return;
      history(m);
    }
    if (pulls.get(key) !== job) return;
    job.done += items.length; job.total = total;
    if (items.length && job.done < total) requestPage(job,effects);
    else finishPull(key);
  }
  function syncGroup(conversationId) {
    if (conversationId === 'public') return {id:'public', public:true};
    if (conversationId.startsWith('peer:')) return requirePeer(conversationId.slice(5));
    if (!conversationId.startsWith('group:')) fail('无效会话。');
    const r = data.rooms.find(r => r.id === conversationId);
    if (!r?.members.includes(publicIdentity.id)) fail('当前群聊已退出或不存在。');
    return r;
  }
  function syncMember(conversationId, peerId) {
    if (!notBlocked(peerId)) return false;
    if (conversationId.startsWith('peer:')) return conversationId === 'peer:' + peerId && allowed(peerId);
    if (conversationId === 'public') return true;
    const r = data.rooms.find(r => r.id === conversationId);
    return !!r && r.members.includes(publicIdentity.id) && r.members.includes(peerId);
  }
  function syncOnlineMembers(conversationId) {
    const ids = conversationId === 'public' ? data.peers.map(p => p.id)
      : conversationId.startsWith('peer:') ? [conversationId.slice(5)]
      : data.rooms.find(r => r.id === conversationId)?.members || [];
    return [...new Set(ids)].filter(peerId => peerId !== publicIdentity.id && peer(peerId)?.online && syncMember(conversationId, peerId));
  }
  function buildSyncPages(session, receiverId) {
    const self = session.participants?.find(p => p.peerId === publicIdentity.id) || {peerId:publicIdentity.id, ...syncSessionChoices(session)};
    const own = normalizeSyncChoices(self) || syncSessionChoices(session);
    const receiver = session.participants?.find(p => p.peerId === receiverId);
    const target = receiver ? (normalizeSyncChoices(receiver) || {fileReceive:false, fileSend:false}) : null;
    const items = [], files = [];
    if (!own.send) return {items:[[]], total:0, files};
    for (const m of data.messages) {
      if (m.conversationId !== session.conversationId || m.createdAt < session.since) continue;
      if (!notBlocked(m.senderId)) continue;
      if (m.system) continue;
      if (['withdrawn','rejected'].includes(m.delivery?.[receiverId]?.status)) continue;
      if (!canSyncShare(m, receiverId) && !canSyncLegacy(m, receiverId)) continue;
      if (m.file) {
        if (!own.fileSend || (target ? !target.fileReceive : !own.fileReceive)) continue;
      } else if (!own.textSend) continue;
      const item = {id:archiveId(m), senderId:m.senderId, conversationId:m.conversationId,
        text:m.text, createdAt:m.createdAt, proof:m.proof, ...(m.file ? {file:m.file} : {})};
      items.push(item);
      if (m.file) files.push({id:item.id, name:m.file.name, size:m.file.size});
    }
    items.sort((a,b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const pages = []; let current = [], size = 0;
    for (const item of items) {
      const bytes = encoder.encode(JSON.stringify(item)).length;
      if (bytes > 48000) continue;
      if (current.length && (current.length >= 12 || size + bytes > 48000)) {
        pages.push(current); current = []; size = 0;
      }
      current.push(item); size += bytes;
    }
    if (current.length) pages.push(current);
    if (!pages.length) pages.push([]);
    return {items:pages, total:items.length, files};
  }
  function finishSync(session, outcome) {
    session.status = 'done'; session.outcome = outcome; session.completedAt = Date.now();
    session.timeoutArmed = false;
    clearSyncTimer(session.id);
    setSyncTimer(session.id, () => dismissDoneSync(session.id), SYNC_DONE_MS);
  }
  async function dismissDoneSync(syncId) {
    await commit(() => {
      const session = syncSessions.get(syncId);
      if (!session || session.status !== 'done') return;
      clearSyncTimer(syncId); syncSessions.delete(syncId);
    });
  }
  function refreshSyncTimeout(session) {
    if (session.status !== 'syncing') return;
    const pending = Object.values(session.incoming || {}).some(entry => !entry.finished) ||
      syncPendingFileTask(session) || syncPendingFileNeeds(session) ||
      (syncFileHandshake(session) && !syncIncomingFinished(session));
    if (pending) {
      session.timeoutArmed = true;
      setSyncTimer(session.id, () => {
        session.timeoutArmed = false;
        void expireSync(session.id, '同步超时，已停止等待未完成的成员或文件');
      }, SYNC_SYNCING_MS);
    } else if (session.timeoutArmed) {
      session.timeoutArmed = false;
      clearSyncTimer(session.id);
    }
  }
  function maybeCompleteSync(session) {
    if (session.status !== 'syncing' || session.finalized !== true) return;
    const incoming = Object.values(session.incoming || {});
    if (!incoming.every(entry => entry.finished) || !session.outboundDone || syncPendingFileTask(session)) return;
    if (syncFileHandshake(session)) {
      const selfId = publicIdentity.id;
      if (!session.localFileDone) return;
      if ((session.participants || []).some(p => p.peerId !== selfId && !p.legacy &&
          !(session.fileDonePeers || []).includes(p.peerId))) return;
    }
    finishSync(session, '同步完成');
  }
  function requestNeededSyncFiles(session, effects) {
    if (!syncFileHandshake(session)) return;
    const self = session.participants?.find(p => p.peerId === publicIdentity.id);
    if (!normalizeSyncChoices(self)?.fileReceive) return;
    if (!session.localCatalog?.reported || !syncIncomingFinished(session)) return;
    const needs = syncNeededFiles(session);
    if (!needs.length) return;
    const providers = syncFileProviders(session);
    if (providers.some(p => !session.fileOffers?.[p.peerId]?.complete)) return;
    for (const file of needs) {
      const tasks = syncFileTasks(session).filter(task => task.direction === 'in' && task.messageId === file.id);
      if (tasks.some(task => ['pending','queued','transferring','done','skipped'].includes(task.status))) continue;
      const failed = new Set(tasks.filter(task => task.status === 'failed').map(task => task.peerId));
      const candidates = providers.filter(p => !failed.has(p.peerId) && syncOfferHasFile(session.fileOffers?.[p.peerId], file))
        .sort((a, b) => ((session.fileOffers[a.peerId].load || 0) - (session.fileOffers[b.peerId].load || 0)) ||
          (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0));
      if (!candidates.length) continue;
      const chosen = candidates[0];
      addSyncFileTask(session, {id:`in:${chosen.peerId}:${file.id}`, direction:'in', peerId:chosen.peerId,
        messageId:file.id, name:file.name, size:file.size, done:0, status:'pending'});
      enqueue(effects, chosen.peerId, 'history-sync-file-request', {
        syncId:session.id, conversationId:session.conversationId, files:[file]
      });
    }
  }
  function settleSyncFiles(session, effects) {
    if (session.status !== 'syncing' || !syncFileHandshake(session)) return;
    const settled = syncFilesSettled(session);
    if (settled === (session.localFileDone === true)) return;
    session.localFileDone = settled;
    for (const participant of session.participants || []) {
      if (participant.peerId === publicIdentity.id || participant.legacy) continue;
      enqueue(effects, participant.peerId, 'history-sync-file-done', {
        syncId:session.id, conversationId:session.conversationId, done:settled
      });
    }
  }
  function syncStep(session, effects) {
    if (session.status !== 'syncing') return;
    if (syncFileHandshake(session)) {
      requestNeededSyncFiles(session, effects);
      settleSyncFiles(session, effects);
    }
    maybeCompleteSync(session);
    refreshSyncTimeout(session);
  }
  function ensureSyncIncoming(session) {
    const selfId = publicIdentity.id;
    const own = session.participants?.find(p => p.peerId === selfId);
    if (!own) return null;
    session.incoming ||= {};
    if (own.receive) for (const p of session.participants) {
      if (p.peerId === selfId || !p.send) continue;
      if (!session.incoming[p.peerId])
        session.incoming[p.peerId] = {pages:null, seen:[], received:0, total:null, finished:false};
    }
    return own;
  }
  function addSyncFileTask(session, task) {
    const tasks = syncFileTasks(session);
    if (tasks.some(item => item.id === task.id)) return;
    tasks.push(task);
  }
  function ensureSyncTransfers(session, effects) {
    const selfId = publicIdentity.id;
    const own = ensureSyncIncoming(session);
    if (!own) { finishSync(session, '同步成员信息无效'); return; }
    const ownChoice = normalizeSyncChoices(own) || syncSessionChoices(session);
    own.send = ownChoice.send; own.receive = ownChoice.receive;
    Object.assign(own, ownChoice);
    session.sentTo = Array.isArray(session.sentTo) ? session.sentTo : [];
    if (own.send) {
      let pagesTotal = Number(session.outbound?.pages) || 0;
      for (const receiver of session.participants) {
        if (receiver.peerId === selfId || !receiver.receive || session.sentTo.includes(receiver.peerId)) continue;
        const built = buildSyncPages(session, receiver.peerId);
        pagesTotal += built.items.length;
        for (let page = 0; page < built.items.length; page++) {
          enqueue(effects, receiver.peerId, 'history-sync-page', {
            syncId:session.id, conversationId:session.conversationId,
            page, pages:built.items.length, total:built.total, items:built.items[page]
          });
        }
        session.sentTo.push(receiver.peerId);
      }
      session.outbound = {receivers:session.sentTo.length, pages:pagesTotal, enqueued:true};
    } else session.outbound = {receivers:0, pages:0, enqueued:true};
    session.outboundDone = true;
    syncStep(session, effects);
  }
  function broadcastSyncRoster(session, effects, final, removed = []) {
    const selfId = publicIdentity.id;
    const participants = copy(session.participants || []).map(p => ({peerId:p.peerId, ...(normalizeSyncChoices(p) || syncSessionChoices(session))}));
    for (const p of participants) {
      if (p.peerId === selfId) continue;
      enqueue(effects, p.peerId, 'history-sync-roster', {
        syncId:session.id, conversationId:session.conversationId, since:session.since, participants, final:final === true,
        ...(removed.length ? {removed} : {})
      });
    }
  }
  async function expireSync(syncId, outcome) {
    const {effects} = await commit(effects => {
      const session = syncSessions.get(syncId);
      if (!session || session.status !== 'syncing') return;
      const targets = new Set([
        ...(session.invited || []),
        ...(session.participants || []).map(p => p.peerId)
      ]);
      for (const peerId of targets) if (peerId !== publicIdentity.id && peer(peerId)?.online)
        enqueue(effects, peerId, 'history-sync-cancel', {syncId, conversationId:session.conversationId});
      finishSync(session, outcome);
    });
    if (effects.length) await deliver(effects);
  }
  function receiveSyncRequest(from, payload) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';
    if (!/^[A-Za-z0-9-]{1,100}$/.test(syncId) || !conversationId) return;
    if (!Number.isSafeInteger(payload.since) || payload.since < 0 || payload.since > Date.now() + 60000) return;
    if (!syncMember(conversationId, from)) return;
    if (syncSessions.has(syncId)) return;
    pruneSyncSessions();
    syncSessions.set(syncId, {
      id:syncId, conversationId, since:payload.since, role:'invitee', status:'pending', inviter:from,
      choices:{send:true, receive:true, textSend:true, textReceive:true, fileSend:true, fileReceive:true}, createdAt:Date.now()
    });
    const view = conversationView(conversationId);
    delete view.deleted;
    view.hidden = false;
    view.unread = Math.min(999999, (Number(view.unread) || 0) + 1);
  }
  function receiveSyncResponse(from, payload, effects) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const session = syncSessions.get(syncId);
    if (!session || session.role !== 'initiator' || session.finalized === true) return;
    if (!['collecting', 'syncing'].includes(session.status)) return;
    if (payload?.conversationId !== session.conversationId || !session.invited?.includes(from)) return;
    if (typeof payload.accept !== 'boolean' || session.responses?.[from]) return;
    session.responses ||= {};
    const selfId = publicIdentity.id;
    const own = syncSessionChoices(session);
    session.choices = own;
    session.participants ||= [{peerId:selfId, ...own}];
    let added = false;
    if (payload.accept) {
      const choices = normalizeSyncChoices(payload);
      if (!choices) return;
      const p = peer(from);
      if (p?.online && syncMember(session.conversationId, from)) {
        const legacyResponse = isLegacySyncChoice(payload);
        session.responses[from] = {accept:true, ...choices, at:Date.now()};
        if (!session.participants.some(entry => entry.peerId === from)) {
          session.participants.push({peerId:from, ...choices, ...(legacyResponse ? {legacy:true} : {})});
          added = true;
        }
        if (session.status === 'collecting') {
          session.status = 'syncing'; session.startedAt = Date.now();
          session.sentTo = []; session.incoming = {};
          session.outbound = {receivers:0, pages:0, enqueued:true}; session.outboundDone = true;
        }
      } else {
        session.responses[from] = {accept:false, send:false, receive:false, at:Date.now()};
        if (p?.online) enqueue(effects, from, 'history-sync-cancel', {syncId:session.id, conversationId:session.conversationId});
      }
    } else session.responses[from] = {accept:false, send:false, receive:false, at:Date.now()};
    const allResponded = (session.invited || []).every(peerId => session.responses[peerId]);
    if (session.status === 'collecting') {
      if (allResponded) finishSync(session, '没有其他在线成员接受同步请求');
      return;
    }
    session.finalized = allResponded;
    if (added || allResponded) broadcastSyncRoster(session, effects, allResponded);
    ensureSyncTransfers(session, effects);
  }
  async function bufferSyncPage(session, from, payload) {
    if (!Array.isArray(session.bufferedPages)) session.bufferedPages = [];
    if (session.bufferedPages.length < 600) session.bufferedPages.push({from, payload:copy(payload)});
  }
  async function flushSyncBufferedPages(session, effects) {
    if (!Array.isArray(session.bufferedPages) || !session.bufferedPages.length) return;
    const buffered = session.bufferedPages.splice(0);
    for (const entry of buffered) {
      if (session.status !== 'syncing') break;
      const known = session.participants?.some(p => p.peerId === entry.from);
      if (!known) {
        if (session.finalized !== true) await bufferSyncPage(session, entry.from, entry.payload);
        continue;
      }
      await receiveSyncPage(entry.from, entry.payload, effects);
    }
  }
  async function receiveSyncRoster(from, payload, effects) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const session = syncSessions.get(syncId);
    if (!session || session.role !== 'invitee' || session.inviter !== from) return;
    if (!['waiting', 'syncing'].includes(session.status)) return;
    if (payload?.conversationId !== session.conversationId || payload.since !== session.since) return;
    if (!Array.isArray(payload.participants) || payload.participants.length < 2 || payload.participants.length > MAX.members) return;
    const seen = new Set(), participants = [];
    for (const value of payload.participants) {
      const peerId = typeof value?.peerId === 'string' ? value.peerId : '';
      if (!/^[a-f0-9]{64}$/.test(peerId) || seen.has(peerId)) return;
      seen.add(peerId);
      const choices = normalizeSyncChoices(value);
      if (!choices) return;
      if (peerId !== publicIdentity.id && !syncMember(session.conversationId, peerId)) return;
      participants.push({peerId, ...choices, ...(isLegacySyncChoice(value) ? {legacy:true} : {})});
    }
    if (!seen.has(publicIdentity.id) || !seen.has(from)) return;
    const selfChoice = participants.find(p => p.peerId === publicIdentity.id);
    const own = syncSessionChoices(session);
    if (!sameSyncChoices(selfChoice, own)) {
      const rawSelf = payload.participants.find(value => value?.peerId === publicIdentity.id);
      // An old initiator only understands send/receive. Downgrade our file
      // choices to the legacy text-only form so the roster remains compatible.
      if (!isLegacySyncChoice(rawSelf) || selfChoice.textSend !== (own.textSend || own.fileSend) ||
          selfChoice.textReceive !== (own.textReceive || own.fileReceive)) return;
      session.choices = {send:selfChoice.textSend, receive:selfChoice.textReceive,
        textSend:selfChoice.textSend, textReceive:selfChoice.textReceive, fileSend:false, fileReceive:false};
    }
    const removed = payload.removed === undefined ? [] : payload.removed;
    if (!Array.isArray(removed) || removed.length > MAX.members ||
        removed.some(peerId => typeof peerId !== 'string' || !/^[a-f0-9]{64}$/.test(peerId))) return;
    if (Array.isArray(session.participants)) for (const old of session.participants) {
      const next = participants.find(p => p.peerId === old.peerId);
      if (!next) {
        if (!removed.includes(old.peerId)) return;
        continue;
      }
      if (!sameSyncChoices(next, normalizeSyncChoices(old) || syncSessionChoices(null))) return;
    }
    const firstRoster = session.status === 'waiting';
    session.participants = participants;
    if (session.incoming) for (const peerId of Object.keys(session.incoming)) {
      if (!participants.some(p => p.peerId === peerId)) delete session.incoming[peerId];
    }
    const activeIds = new Set(participants.map(p => p.peerId));
    session.fileTasks = syncFileTasks(session).filter(task => activeIds.has(task.peerId));
    if (Array.isArray(session.sentTo)) session.sentTo = session.sentTo.filter(id => activeIds.has(id));
    if (session.outbound) session.outbound.receivers = (session.sentTo || []).length;
    if (firstRoster) {
      session.status = 'syncing'; session.startedAt = Date.now();
      session.sentTo = []; session.incoming = {};
      session.outbound = {receivers:0, pages:0, enqueued:true}; session.outboundDone = true;
    }
    if (payload.final === true) session.finalized = true;
    ensureSyncTransfers(session, effects);
    await flushSyncBufferedPages(session, effects);
    syncStep(session, effects);
  }
  function syncPageActive(id) {
    const session = syncSessions.get(id);
    return session && !session.cancelPending;
  }
  async function receiveSyncPage(from, payload, effects) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const session = syncSessions.get(syncId);
    if (!session || payload?.conversationId !== session.conversationId) return;
    if (session.status === 'done') return;
    if (session.role === 'invitee' && (session.status === 'waiting' ||
        (session.status === 'syncing' && !session.participants?.some(p => p.peerId === from)))) {
      if (session.finalized !== true) await bufferSyncPage(session, from, payload);
      return;
    }
    if (session.status !== 'syncing') return;
    const sender = session.participants?.find(p => p.peerId === from);
    const self = session.participants?.find(p => p.peerId === publicIdentity.id);
    const senderChoice = normalizeSyncChoices(sender), selfChoice = normalizeSyncChoices(self);
    if (!senderChoice?.send || !selfChoice?.receive) return;
    const senderLegacy = sender?.legacy === true;
    const entry = session.incoming?.[from];
    if (!entry) return;
    const pages = payload.pages, page = payload.page, total = payload.total, items = payload.items;
    if (!Number.isSafeInteger(pages) || pages < 1 || pages > MAX.messages ||
        !Number.isSafeInteger(page) || page < 0 || page >= pages ||
        !Number.isSafeInteger(total) || total < 0 || total > MAX.messages ||
        !Array.isArray(items) || items.length > 12) return;
    if (entry.pages === null) { entry.pages = pages; entry.total = total; }
    else if (entry.pages !== pages || entry.total !== total) return;
    if (entry.seen.includes(page)) return;
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || typeof item.senderId !== 'string' ||
          item.conversationId !== session.conversationId || !Number.isSafeInteger(item.createdAt) ||
          item.createdAt < session.since || item.createdAt > Date.now() + 60000) continue;
      if (!item.id.startsWith(item.senderId + ':') || item.id.length > 165) continue;
      if (item.file && !senderLegacy && (!senderChoice.fileSend || !selfChoice.fileReceive)) continue;
      if (!item.file && !senderChoice.textSend && !senderLegacy) continue;
      const m = {id:item.id, senderId:item.senderId, conversationId:session.conversationId,
        text:messageText(item.text), createdAt:item.createdAt, proof:item.proof, synced:true};
      if (item.file) {
        if (!Number.isSafeInteger(item.file.size) || item.file.size < 0) continue;
        m.media = true; m.file = {name:str(item.file.name,180), size:item.file.size};
      }
      if (session.cancelPending) return;
      if (!await validSyncArchive(m, from)) continue;
      if (session.cancelPending) return;
      if (!m.proof) m.legacy = true;
      if (session.status !== 'syncing') return;
      const existing = data.messages.find(message => message.id === m.id || archiveId(message) === m.id);
      if (existing) {
        if (m.file && (!existing.file || existing.file.size !== m.file.size || existing.file.name !== m.file.name)) continue;
        continue;
      }
      if (data.messages.some(message => message.id === m.id || archiveId(message) === m.id)) continue;
      history(m);
    }
    entry.seen.push(page);
    entry.received = Math.min(entry.total || 0, (entry.received || 0) + items.length);
    if (entry.seen.length >= entry.pages) entry.finished = true;
    syncStep(session, effects);
  }
  function syncPacketSession(from, payload) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const session = syncSessions.get(syncId);
    if (!session || session.status !== 'syncing') return null;
    if (payload?.conversationId !== session.conversationId) return null;
    const sender = session.participants?.find(p => p.peerId === from);
    const self = session.participants?.find(p => p.peerId === publicIdentity.id);
    if (!sender || !self || sender.legacy) return null;
    return {session, sender, self};
  }
  function receiveSyncFileOffer(from, payload, effects) {
    const found = syncPacketSession(from, payload);
    if (!found) return;
    const {session, sender} = found;
    if (!normalizeSyncChoices(sender)?.fileSend) return;
    if (!Array.isArray(payload.files) || payload.files.length > MAX.messages ||
        typeof payload.complete !== 'boolean') return;
    const files = {};
    for (const value of payload.files) {
      const entry = syncFileEntry(value);
      if (!entry || files[entry.id]) return;
      files[entry.id] = {name:entry.name, size:entry.size};
    }
    const load = Number.isFinite(payload.load) && payload.load >= 0 ? Math.min(payload.load, 1e12) : 0;
    session.fileOffers ||= {};
    session.fileOffers[from] = {complete:payload.complete, files, load, at:Date.now()};
    syncStep(session, effects);
  }
  function receiveSyncFileRequest(from, payload, effects) {
    const found = syncPacketSession(from, payload);
    if (!found) return;
    const {session, sender, self} = found;
    if (!normalizeSyncChoices(sender)?.fileReceive || !normalizeSyncChoices(self)?.fileSend) return;
    if (!Array.isArray(payload.files) || !payload.files.length || payload.files.length > MAX.messages) return;
    for (const value of payload.files) {
      const entry = syncFileEntry(value);
      if (!entry) return;
      const offered = session.localCatalog?.files?.[entry.id];
      if (!offered || offered.size !== entry.size || offered.name !== entry.name) continue;
      if (!syncLocalFile(session, entry)) continue;
      addSyncFileTask(session, {id:`out:${from}:${entry.id}`, direction:'out', peerId:from,
        messageId:entry.id, name:entry.name, size:entry.size, done:0, status:'pending'});
    }
    syncStep(session, effects);
  }
  function receiveSyncFileFailed(from, payload, effects) {
    const found = syncPacketSession(from, payload);
    if (!found) return;
    const {session} = found;
    const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
    const task = syncFileTasks(session).find(item => item.peerId === from && item.messageId === messageId && !syncTaskTerminal(item));
    if (!task) return;
    task.status = 'failed'; task.error = str(payload.error || '', 120, true); task.updatedAt = Date.now();
    syncStep(session, effects);
  }
  function receiveSyncFileDone(from, payload, effects) {
    const found = syncPacketSession(from, payload);
    if (!found) return;
    const {session} = found;
    if (typeof payload.done !== 'boolean') return;
    const set = new Set(session.fileDonePeers || []);
    if (payload.done) set.add(from); else set.delete(from);
    session.fileDonePeers = [...set];
    syncStep(session, effects);
  }
  function receiveSyncCancel(from, payload, effects) {
    const syncId = typeof payload?.syncId === 'string' ? payload.syncId : '';
    const session = syncSessions.get(syncId);
    if (!session || payload?.conversationId !== session.conversationId) return;
    if (payload?.participantOnly === true) {
      if (session.role !== 'initiator' || !['collecting', 'syncing'].includes(session.status)) return;
      if (!session.invited?.includes(from)) return;
      session.responses ||= {};
      if (session.responses[from]?.withdrawn) return;
      session.responses[from] = {accept:false, send:false, receive:false, at:Date.now(), withdrawn:true};
      if (session.status === 'collecting') {
        if ((session.invited || []).every(peerId => session.responses[peerId]))
          finishSync(session, '没有其他在线成员接受同步请求');
        return;
      }
      const had = (session.participants || []).some(p => p.peerId === from);
      session.participants = (session.participants || []).filter(p => p.peerId !== from);
      if (session.incoming) delete session.incoming[from];
      session.fileTasks = syncFileTasks(session).filter(task => task.peerId !== from);
      if (Array.isArray(session.sentTo)) session.sentTo = session.sentTo.filter(id => id !== from);
      if (session.outbound) session.outbound.receivers = (session.sentTo || []).length;
      const allResponded = (session.invited || []).every(peerId => session.responses[peerId]);
      if (allResponded) session.finalized = true;
      session.fileDonePeers = (session.fileDonePeers || []).filter(peerId => peerId !== from);
      if (had) broadcastSyncRoster(session, effects, session.finalized === true, [from]);
      syncStep(session, effects);
      return;
    }
    if (session.role === 'invitee') {
      if (from !== session.inviter && !(session.participants || []).some(p => p.peerId === from)) return;
    } else if (from !== publicIdentity.id && !(session.participants || []).some(p => p.peerId === from) && !session.invited?.includes(from)) return;
    clearSyncTimer(syncId); syncSessions.delete(syncId);
  }
  async function peerOnline(value) {
    await ready;
    const identity = copy(value?.identity || value);
    await importIdentity(identity);
    return commit((effects) => {
      if (identity.id === publicIdentity.id) fail('不能连接自身。');
      let p = peer(identity.id);
      if (!p) {
        if (data.peers.length >= MAX.peers) fail('联系人数量已达到上限。');
        p = { id: identity.id, friend: false, blocked: false, remark: '', firstSeen:Date.now() };
        data.peers.push(p);
      }
      p.nickname = identity.nickname;
      const avatar = publicAvatar(identity.avatar);
      if (avatar) p.avatar = avatar; else delete p.avatar;
      p.background = identity.background === true;
      p.foreground = identity.foreground !== false;
      p.extensionPageOpen = identity.extensionPageOpen === true;
      p.extensionPageForeground = identity.extensionPageForeground !== false;
      p.showAccounts = identity.showAccounts !== false;
      const device = publicDevice(identity);
      if (device) p.device = device; else delete p.device;
      const accounts = publicAccounts(identity);
      if (accounts) p.accounts = accounts; else delete p.accounts;
      updatePeerVersion(p, identity);
      if (typeof value?.ip === 'string') p.ip = str(value.ip, 64, true);
      p.publicKey = { kty: 'EC', crv: 'P-256', x: identity.publicKey.x, y: identity.publicKey.y, ext: true, key_ops: ['verify'] };
      p.fingerprint = identity.id;
      const wasOnline = p.online === true;
      delete p.offlineAt;
      p.online = true; p.lastSeen = Date.now();
      if (!wasOnline) p.onlineSince = Number.isSafeInteger(identity.onlineSince) && identity.onlineSince > 0
        ? Math.min(identity.onlineSince, p.lastSeen) : p.lastSeen;
      const event = wasOnline ? undefined : publicPresenceEvent(p, true);
      p.reconnectable = value.reconnectable === true;
      if(value.connection==='relay'||value.connection==='direct')p.connection=value.connection;
      if (!wasOnline && !p.blocked) for (const r of data.rooms) {
        if (r.electedAt && p.onlineSince <= r.electedAt && r.members.includes(p.id)) {
          const first = earliestOnline(r);
          if (first !== r.ownerId && (r.ownerId === publicIdentity.id || peer(r.ownerId)?.online)) {
            r.ownerId = first;
            groupBroadcast(effects,r);
          }
        }
        const removed = r.ownerId === publicIdentity.id && r.memberStates[p.id]?.present === false;
        if (!r.members.includes(publicIdentity.id) || (!removed && !r.members.includes(p.id))) continue;
        if (removed) {
          enqueue(effects, p.id, 'group-state', {room:{...r, members:[publicIdentity.id], memberStates:{
            [publicIdentity.id]:r.memberStates[publicIdentity.id], [p.id]:r.memberStates[p.id]
          }}});
          continue;
        }
        enqueue(effects, p.id, 'group-state', groupStatePayload(r));
      }
      for (const departed of data.departedRooms) if (departed.pending.includes(p.id)) {
        enqueue(effects, p.id, 'group-leave', {roomId:departed.roomId, leaveId:departed.leaveId, transfers:departed.transfers || []});
        departed.pending = departed.pending.filter(member => member !== p.id);
      }
      data.departedRooms = data.departedRooms.filter(item => item.pending.length);
      enqueue(effects, p.id, 'peer-policy', {blocked: !!p.blocked, friendRequired: data.settings.requireFriend && !p.friend});
      if (p.pendingFriendDelete && p.online) {
        enqueue(effects, p.id, 'friend-delete', {friendRequired:data.settings.requireFriend}); p.pendingFriendDelete = false;
      }
      return {peerId: p.id, event};
    }).then(async ({ result: {peerId,event}, effects }) => {
      publishPublicPresence(event);
      await deliver(effects); await flushOutbox(peerId); return {ok:true, peerId};
    });
  }
  async function peerOffline(peerId) {
    return commit(effects => {
      const p = peer(peerId);
      const wasOnline = p?.online === true;
      for (const [key,job] of pulls) if (job.peerId === peerId) finishPull(key);
      if (wasOnline) { p.online = false; p.offlineAt = Date.now(); }
      for (const [id, session] of [...syncSessions]) {
        if (session.role === 'invitee' && session.inviter === peerId && session.status !== 'done') {
          clearSyncTimer(id);
          syncSessions.delete(id);
        }
      }
      const event = wasOnline ? publicPresenceEvent(p, false) : undefined;
      if (p && !p.reconnectable) for (const r of data.rooms) removeMember(effects, r, peerId);
      return {event};
    }).then(async ({result:{event},effects}) => {publishPublicPresence(event); await deliver(effects); return {ok:true};});
  }
  async function action(name, args = {}) {
    await ready;
    if (name === 'cancel-history') {
      for (const key of pulls.keys()) finishPull(key);
      emit({type:'state',state:snapshot()});
      return {ok:true};
    }
    args = copy(args);
    if (name === 'signal') {
      const peerId = id(args.peerId);
      if (!validSignal(args.payload)) fail('无效或过大的信令。');
      const delivery = await orderedSignal(signalSends, peerId, async () => {
        await serial(() => requirePeer(peerId, !sharedGroup(peerId)));
        return deliver([{ peerId, type:'signal', payload:{ to:peerId, signal:args.payload }, directOnly:args.directOnly === true }]);
      });
      return { ...delivery, ok: delivery.failed === 0, ...(delivery.failed ? { error: delivery.sent ? '部分接收者未能送达，请检查连接。' : '数据未送达，请重新连接。' } : {}) };
    }
    if (name === 'profile-request') {
      const peerId = id(args.peerId);
      const send = await serial(() => linkedPeers().includes(peerId) && !peer(peerId).blockedByPeer &&
        allowProfileRefresh(profileRequests,peerId));
      if (send) await deliver([{peerId,type:'profile-request',payload:{}}]);
      return {ok:true};
    }
    if (name === 'draft') {
      const text = messageText(args.text, true), conversationId = token(args.conversationId), draftId = token(args.draftId);
      if (!Number.isSafeInteger(args.revision) || args.revision < 1) fail('无效草稿版本。');
      const targets = await serial(() => {
        if (conversationId.startsWith('peer:')) {
          const p = peer(conversationId.slice(5));
          if (!p || privateDenial(p)) return [];
          return p.online && (!text || !p.background) ? [p.id] : [];
        }
        const members = conversationId === 'public' ? data.peers.map(p => p.id) : room(conversationId).members;
        return members.filter(member => member !== publicIdentity.id && peer(member)?.online && !peer(member).blockedByPeer && (!text || !peer(member).background));
      });
      const result = await deliver(targets.map(peerId => ({peerId,type:'draft',payload:{text,conversationId:conversationId.startsWith('peer:') ? 'peer:' + peerId : conversationId,draftId,revision:args.revision}})));
      return {ok:true, ...result};
    }
    const method = { scan: 'scan', connect: 'connect', 'pair-create': 'pairCreate', 'pair-accept': 'pairAccept', 'pair-complete': 'pairComplete', close: 'close' }[name];
    if (method) {
      if (!link || typeof link[method] !== 'function') fail('当前浏览器连接引擎不支持此操作。');
      return await link[method](args);
    }
    if (name === 'set-background' && linkedPeers().length) await refreshAccounts();
    if (name === 'history-sync-cancel') {
      // Signal cancellation before joining the serialized history write queue.
      const session = syncSessions.get(token(args.syncId));
      if (session) session.cancelPending = true;
      try {
        const { effects } = await commit(list => localAction(name, args, list));
        void deliver(effects).catch(() => {});
        return { ok: true };
      } finally {
        if (session) delete session.cancelPending;
      }
    }
    const { result, effects } = await commit((effects) => localAction(name, args, effects));
    const delivery = await deliver(effects);
    if (result?.messageId) {
      const message = await serial(() => data.messages.find(m => m.id === result.messageId));
      return {...result, ...delivery, ok: true, status: message?.status};
    }
    return { ...result, ...delivery, ok: delivery.failed === 0, ...(delivery.failed ? { error: delivery.sent ? '部分接收者未能送达，请检查连接。' : '数据未送达，请重新连接。' } : {}) };
  }
  async function localAction(name, args, effects) {
    switch (name) {
      case 'set-background': {
        const background = args.background === true;
        const foreground = args.foreground === true;
        const extensionPageOpen = args.extensionPageOpen === true;
        const extensionPageForeground = args.extensionPageForeground === true;
        const changed = publicIdentity.background !== background ||
          (publicIdentity.foreground !== false) !== foreground ||
          (publicIdentity.extensionPageOpen === true) !== extensionPageOpen ||
          (publicIdentity.extensionPageForeground === true) !== extensionPageForeground;
        publicIdentity.background = background;
        publicIdentity.foreground = foreground;
        publicIdentity.extensionPageOpen = extensionPageOpen;
        publicIdentity.extensionPageForeground = extensionPageForeground;
        // A peer may have captured the old identity in a handshake that was
        // still in flight. Refresh the profile periodically while a
        // foreground client or extension page is present so the flags cannot stay stale.
        if (changed || args.force === true) {
          for (const peerId of linkedPeers()) effects.push({peerId, type:'profile', payload:{}});
        }
        return {};
      }
      case 'conversation-read': {
        const conversationId = token(args.conversationId), view = data.conversations?.[conversationId];
        if (!view || view.deleted) return {unread:0,lastMessageId:''};
        if (view.lastMessageId === args.lastMessageId) view.unread = 0;
        return {unread:view.unread,lastMessageId:view.lastMessageId};
      }
      case 'conversation-open': {
        const peerId = id(args.peerId);
        const p = peer(peerId);
        if (!p) fail('联系人不存在。');
        const code = privateDenial(p);
        if (code) fail(rejectionText[code]);
        const view = conversationView(`peer:${peerId}`);
        delete view.deleted;
        view.hidden = false;
        return {};
      }
      case 'conversation-remark': {
        const conversationId = token(args.conversationId), remark = str(args.remark,80,true).trim();
        if (conversationId.startsWith('peer:')) {
          const p = peer(conversationId.slice(5)); if (!p) fail('联系人不存在。');
          p.remark = remark;
        } else conversationView(conversationId).remark = remark;
        return {};
      }
      case 'conversation-mute': {
        if (typeof args.muted !== 'boolean') fail('无效免打扰状态。');
        conversationView(token(args.conversationId)).muted = args.muted; return {};
      }
      case 'conversation-pin': {
        if (typeof args.pinned !== 'boolean') fail('无效置顶状态。');
        conversationView(token(args.conversationId)).pinnedAt = args.pinned ? Date.now() : 0;
        return {};
      }
      case 'conversation-hide':
        conversationView(token(args.conversationId)).hidden = true;
        return {};
      case 'conversation-show': {
        const view = conversationView(token(args.conversationId));
        if (view.hidden) view.hidden = false;
        return {};
      }
      case 'conversation-clear':
      case 'conversation-delete': {
        const id = token(args.conversationId), view = conversationView(id);
        data.messages = data.messages.filter(message => message.conversationId !== id);
        if (name === 'conversation-delete' && view.hidden === true) {
          if (id === 'public' || data.rooms.some(room => room.id === id)) {
            for (const key of Object.keys(view)) delete view[key];
            Object.assign(view, {unread:0, muted:false, hidden:true, deleted:true});
          } else delete data.conversations[id];
          return {};
        }
        Object.assign(view, {clearedAt:Date.now(),unread: 0, lastText: '', lastAt: 0, lastMessageId: '', lastSenderId: ''});
        if (name === 'conversation-delete') { view.hidden = true; delete view.pinnedAt; }
        return {};
      }
      case 'media-message': {
        const conversationId = token(args.conversationId), senderId = id(args.senderId);
        if (senderId !== publicIdentity.id && !peer(senderId)) fail('未知媒体消息发送者。');
        const messageId = senderId + ':' + token(args.messageId);
        if (data.messages.some(message => message.id === messageId)) return {};
        const m = {
          id: messageId, senderId, conversationId, text: str(args.text, 240), createdAt: Date.now(), media: true,
          ...(args.suppressNotification === true ? {suppressNotification:true} : {})
        };
        if (args.file && Number.isSafeInteger(args.file.size) && args.file.size >= 0) {
          m.file = {name:str(args.file.name,180),size:args.file.size};
          if (senderId === publicIdentity.id) m.proof = await certify(m);
          else if (args.proof && Number.isSafeInteger(args.createdAt) && args.createdAt <= Date.now()+60000) {
            const signed = {...m,proof:args.proof,createdAt:args.createdAt};
            if (await validArchive(signed,senderId)) Object.assign(m,signed);
          }
        }
        history(m);
        return {proof:m.proof,createdAt:m.createdAt};
      }
      case 'media-file-saved': {
        const message = data.messages.find(m => m.id === str(args.id, 201));
        if (!message?.media) fail('接收文件记录已清除或无效。');
        const name = str(args.file?.name, 180), size = args.file?.size;
        if (!Number.isSafeInteger(size) || size < 0 || args.fileHandleRef !== 'chatroom-file:' + message.id) fail('无效本地文件记录。');
        message.file = {name, size}; message.fileHandleRef = args.fileHandleRef;
        const downloadPath = str(args.downloadPath || '', 240, true);
        if (/^downloads\/[^/]+$/i.test(downloadPath)) message.downloadPath = downloadPath;
        else delete message.downloadPath;
        if (args.privateFile === true && !message.downloadPath) message.privateFile = true;
        else delete message.privateFile;
        trimHistory();
        if (!data.messages.includes(message)) fail('文件记录超出历史记录上限。');
        return {};
      }
      case 'media-file-deleted': {
        const message = data.messages.find(m => m.id === str(args.id, 201));
        if (!message?.media) fail('接收文件记录已清除或无效。');
        // Keep signed group file metadata so the original message remains seekable.
        if (!message.proof && !message.conversationId.startsWith('peer:')) delete message.file;
        delete message.fileHandleRef;
        delete message.downloadPath;
        delete message.privateFile;
        return {};
      }
      case 'settings': {
        if (args.showAccounts !== undefined) {
          if (typeof args.showAccounts !== 'boolean') fail('无效账号显示设置。');
          if (args.showAccounts && data.settings.showAccounts === false &&
              (presenceConnected || (link?.discoveryStatus && link.discoveryStatus !== 'disconnected') || data.peers.some(p => p.online))) {
            fail('请先断开连接，再开启「显示登录账号」');
          }
          data.settings.showAccounts = args.showAccounts;
          publicIdentity.showAccounts = args.showAccounts;
          if (args.showAccounts) publicIdentity.accounts = await readLocalAccounts();
          else { delete publicIdentity.accounts; for (const p of data.peers) delete p.accounts; }
        }
        if (args.nickname !== undefined) data.settings.nickname = str(args.nickname, 40, true).trim();
        if (args.avatar !== undefined) data.settings.avatar = validAvatar(args.avatar);
        if (args.requireFriend !== undefined) { if (typeof args.requireFriend !== 'boolean') fail('无效好友策略。'); data.settings.requireFriend = args.requireFriend; }
        for (const key of ['invitePolicyStranger', 'invitePolicyFriend']) {
          if (args[key] === undefined) continue;
          if (!['ask', 'allow', 'deny'].includes(args[key])) fail('无效邀请策略。');
          data.settings[key] = args[key];
        }
        publicIdentity.nickname = data.settings.nickname;
        publicIdentity.avatar = data.settings.avatar;
        fanout(effects, linkedPeers(), 'profile', {});
        for (const p of data.peers.filter(p => p.online)) enqueue(effects, p.id, 'peer-policy', {blocked: !!p.blocked, friendRequired: data.settings.requireFriend && !p.friend});
        if (data.settings.invitePolicyStranger === 'deny') {
          data.requests = data.requests.filter((r) => r.type !== 'group' || peer(r.from)?.friend === true);
        }
        if (data.settings.invitePolicyFriend === 'deny') {
          data.requests = data.requests.filter((r) => r.type !== 'group' || peer(r.from)?.friend !== true);
        }
        return {};
      }
      case 'remark': {
        const p = peer(args.peerId); if (!p) fail('联系人不存在。');
        p.remark = str(args.remark, 80, true); return {};
      }
      case 'block': {
        const p = peer(args.peerId); if (!p) fail('联系人不存在。');
        if (typeof args.blocked !== 'boolean') fail('无效拉黑状态。');
        p.blocked = args.blocked;
        if (typeof link?.isConnected === 'function') p.online = link.isConnected(p.id);
        if (p.online) enqueue(effects, p.id, 'peer-policy', {blocked: p.blocked, friendRequired: data.settings.requireFriend && !p.friend});
        if (p.blocked) {
          data.requests = data.requests.filter((r) => r.from !== p.id);
          data.outgoing = data.outgoing.filter((r) => r.to !== p.id);
        }
        return {};
      }
      case 'friend-request': {
        const p = requirePeer(args.peerId, false);
        if (p.friend) return {};
        const incoming = data.requests.find((r) => r.type === 'friend' && r.from === p.id);
        if (incoming) {
          p.friend = true; p.friendRequiredByPeer = false;
          data.requests = data.requests.filter((r) => r !== incoming);
          data.outgoing = data.outgoing.filter((r) => r.type !== 'friend' || r.to !== p.id);
          enqueue(effects, p.id, 'friend-response', { requestId: incoming.id, allow: true });
          enqueue(effects, p.id, 'peer-policy', { blocked: !!p.blocked, friendRequired: false });
          systemMessage(p.id, 'FRIEND_ACCEPTED_LOCAL', '你已同意好友申请，现在已成为好友。');
          return { requestId: incoming.id, accepted: true };
        }
        if (data.outgoing.some((r) => r.type === 'friend' && r.to === p.id)) return {};
        const requestId = crypto.randomUUID();
        pushRequest({ id: requestId, type: 'friend', to: p.id, createdAt: Date.now() }, true);
        systemMessage(p.id, 'FRIEND_REQUEST_SENT', '你已发送好友申请，等待对方确认。');
        enqueue(effects, p.id, name, { requestId }); return { requestId };
      }
      case 'friend-delete': {
        const p = peer(args.peerId); if (!p) fail('联系人不存在。');
        p.friend = false;
        data.outgoing = data.outgoing.filter(request => request.type !== 'friend' || request.to !== p.id);
        data.requests = data.requests.filter(request => request.type !== 'friend' || request.from !== p.id);
        if (p.online) enqueue(effects, p.id, 'friend-delete', {friendRequired:data.settings.requireFriend}); else p.pendingFriendDelete = true;
        return {};
      }
      case 'friend-response':
      case 'group-response': {
        const type = name === 'friend-response' ? 'friend' : 'group';
        const request = data.requests.find((r) => r.id === token(args.requestId) && r.type === type);
        if (!request) fail('请求不存在或已处理。');
        if (typeof args.allow !== 'boolean') fail('无效请求决定。');
        if (args.allow && (args.blockSender || args.blockAll)) fail('不能同时接受并屏蔽邀请。');
        if (args.allow) requirePeer(request.from, false);
        if (type === 'friend') {
          if (args.allow) {
            const p = peer(request.from); p.friend = true; p.friendRequiredByPeer = false;
            enqueue(effects, p.id, 'peer-policy', {blocked: !!p.blocked, friendRequired: false});
          }
          systemMessage(request.from, args.allow ? 'FRIEND_ACCEPTED_LOCAL' : 'FRIEND_REJECTED_LOCAL', args.allow ? '你已同意好友申请，现在已成为好友。' : '你已拒绝好友申请。');
        }
        const joinedRoom = type === 'group' && args.allow ? joinRoom(request.room, request.joinProof, request.from, request.id) : null;
        enqueue(effects, request.from, name, { requestId: request.id, allow: args.allow, ...(type === 'group' ? { roomId: request.room.id } : {}) });
        if (joinedRoom) announceJoin(effects, joinedRoom);
        data.requests = data.requests.filter((r) => r.id !== request.id);
        if (args.blockSender) {
          const p = peer(request.from); p.blocked = true;
          enqueue(effects, p.id, 'peer-policy', {blocked:true, friendRequired:data.settings.requireFriend && !p.friend});
          data.requests = data.requests.filter((r) => r.from !== request.from);
        }
        if (args.blockAll) { data.settings.invitePolicyStranger = 'deny'; data.settings.invitePolicyFriend = 'deny'; data.requests = data.requests.filter((r) => r.type !== 'group'); }
        return {};
      }
      case 'group-create': {
        if (data.rooms.length >= MAX.rooms) fail('群聊数量已达到上限。');
        const suffix = crypto.randomUUID().replaceAll('-', '').slice(-16);
        const r = validRoom({id:'group:' + publicIdentity.id + suffix, name:str(args.name, 60).trim(), version:1, members:[publicIdentity.id]});
        data.rooms.push(r); await invite(effects, r, args.peerIds); return { roomId: r.id };
      }
      case 'group-rename':
      case 'group-transfer':
      case 'group-kick': {
        const r = room(args.roomId);
        if (r.ownerId !== publicIdentity.id) fail('仅群主可以管理群聊。');
        if (name === 'group-rename') {
          let changed = false;
          if (args.name !== undefined) {
            if (typeof args.name !== 'string') fail('无效群名称。');
            r.name = str(args.name.trim(), 60);
            changed = true;
          }
          if (args.avatar !== undefined) {
            const avatar = validAvatar(args.avatar);
            if (avatar) r.avatar = avatar; else delete r.avatar;
            changed = true;
          }
          if (!changed) fail('请提供要修改的群信息。');
          groupBroadcast(effects,r);
        } else {
          const target = id(args.peerId);
          if (target === publicIdentity.id || !r.members.includes(target)) fail('无效群成员。');
          if (name === 'group-transfer') {
            if (!linkedPeers().includes(target)) fail('只能将群主转让给在线成员。');
            await transferOwner(r,target);
            groupBroadcast(effects,r);
          } else {
            removeMember(effects,r,target);
            groupLeaveMessage(r,target);
          }
        }
        return {};
      }
      case 'group-invite': {
        const r = room(args.roomId);
        await invite(effects, r, args.peerIds, args.shareHistory);
        return {};
      }
      case 'group-leave': {
        const r = room(args.roomId);
        const leaveId = crypto.randomUUID();
        const successor = r.ownerId === publicIdentity.id && earliestOnline(r,publicIdentity.id);
        if (successor) await transferOwner(r,successor);
        const departure = {roomId:r.id,leaveId,transfers:r.transfers};
        fanout(effects, r.members, 'group-leave', departure);
        const pending = r.members.filter(member => member !== publicIdentity.id && !peer(member)?.online);
        if (pending.length) data.departedRooms = [...data.departedRooms.filter(item => item.roomId !== r.id), {...departure,pending}].slice(-MAX.rooms);
        archiveGroup(r);
        data.outgoing = data.outgoing.filter((v) => v.roomId !== r.id);
        data.requests = data.requests.filter((v) => v.room?.id !== r.id);
        return {};
      }
      case 'send-message': {
        const text = messageText(args.text), conversationId = token(args.conversationId);
        let targets;
        if (conversationId === 'public') targets = data.peers.filter((p) => p.online && p.id !== publicIdentity.id && !p.blockedByPeer).map((p) => p.id);
        else if (conversationId.startsWith('peer:')) {
          const p = peer(conversationId.slice(5)); if (!p) fail('联系人不存在。');
          const code = privateDenial(p); if (code) fail(rejectionText[code]);
          targets = [p.id];
        }
        else targets = room(conversationId).members.filter((p) => p !== publicIdentity.id && peer(p) && !peer(p).blockedByPeer);
        const message = { id: crypto.randomUUID(), senderId: publicIdentity.id, conversationId, text, createdAt: Date.now(), delivery: {} };
        for (const target of targets) message.delivery[target] = { status: 'queued', attempts: 0, errorCode: '', error: '', nextRetryAt: 0 };
        message.proof = await certify(message);
        queueMessage(message, effects);
        history(message); return { messageId: message.id };
      }
      case 'retry':
      case 'withdraw': {
        const m = data.messages.find(m => m.id === token(args.messageId) && m.senderId === publicIdentity.id && m.delivery && !m.media && !m.system);
        if (!m) fail('找不到可重试的文本消息。');
        if (name === 'retry' && m.conversationId.startsWith('group:')) room(m.conversationId);
        if (['delivered', 'withdrawn', 'local'].includes(m.status)) fail('消息已确认、仅本地保存或已取消重试。');
        for (const d of Object.values(m.delivery)) {
          if (['delivered', 'withdrawn'].includes(d.status)) continue;
          Object.assign(d, {status: name === 'withdraw' ? 'withdrawn' : 'queued', nextRetryAt: 0});
        }
        queueMessage(m, effects, true);
        return {messageId: m.id};
      }
      case 'mark-offline': {
        data.lastOfflineAt = Date.now();
        return {};
      }
      case 'history-sync-start': {
        const conversationId = token(args.conversationId);
        syncGroup(conversationId);
        const choices = normalizeSyncChoices(args);
        if (!choices) fail('无效同步选项。');
        if (!args.send && !args.receive && !choices.send && !choices.receive) fail('请至少勾选一项同步内容。');
        if (!Number.isSafeInteger(args.since) || args.since < 0 || args.since > Date.now() + 60000) fail('无效同步起始时间。');
        if ([...syncSessions.values()].some(s => s.conversationId === conversationId && s.status !== 'done'))
          fail('当前群聊已有进行中的同步。');
        const onlineMembers = syncOnlineMembers(conversationId);
        if (!onlineMembers.length) fail('当前没有其他在线成员可同步。');
        if (!Array.isArray(args.peerIds) || !args.peerIds.length) fail('请选择至少一位同步成员。');
        if (args.peerIds.length > MAX.members) fail('同步成员数量超出限制。');
        const invited = [], seenInvited = new Set();
        for (const value of args.peerIds) {
          const member = id(value);
          if (seenInvited.has(member)) fail('同步成员不能重复选择。');
          if (!onlineMembers.includes(member)) fail('同步成员必须是当前会话的其他在线成员。');
          seenInvited.add(member);
          invited.push(member);
        }
        await certifyLocalLegacy(conversationId);
        pruneSyncSessions();
        const syncId = crypto.randomUUID();
        syncSessions.set(syncId, {
          id:syncId, conversationId, since:args.since, role:'initiator', status:'collecting',
          choices, invited, responses:{}, fileTasks:[], createdAt:Date.now()
        });
        for (const peerId of invited)
          enqueue(effects, peerId, 'history-sync-request', {syncId, conversationId, since:args.since});
        return {syncId};
      }
      case 'history-sync-respond': {
        const syncId = token(args.syncId), session = syncSessions.get(syncId);
        if (!session || session.role !== 'invitee' || session.status !== 'pending') fail('同步请求不存在或已处理。');
        if (typeof args.accept !== 'boolean') fail('无效同步回应。');
        if (args.accept) {
          const choices = normalizeSyncChoices(args);
          if (!choices) fail('请至少勾选一项同步内容。');
          if (choices.send) await certifyLocalLegacy(session.conversationId);
          session.choices = choices;
          session.status = 'waiting'; session.respondedAt = Date.now();
          enqueue(effects, session.inviter, 'history-sync-response', {
            syncId, conversationId:session.conversationId, accept:true, ...choices
          });
        } else {
          enqueue(effects, session.inviter, 'history-sync-response', {
            syncId, conversationId:session.conversationId, accept:false
          });
          clearSyncTimer(syncId); syncSessions.delete(syncId);
        }
        return {};
      }
      case 'history-sync-cancel': {
        const syncId = token(args.syncId), session = syncSessions.get(syncId);
        if (!session) return {};
        if (session.role === 'invitee') {
          enqueue(effects, session.inviter, 'history-sync-cancel', {
            syncId, conversationId:session.conversationId, participantOnly:true
          });
          clearSyncTimer(syncId); syncSessions.delete(syncId);
          return {};
        }
        const targets = new Set();
        for (const peerId of session.invited || []) targets.add(peerId);
        for (const p of session.participants || []) targets.add(p.peerId);
        for (const peerId of targets) if (peerId !== publicIdentity.id && peer(peerId)?.online)
          enqueue(effects, peerId, 'history-sync-cancel', {syncId, conversationId:session.conversationId});
        clearSyncTimer(syncId); syncSessions.delete(syncId);
        return {};
      }
      case 'history-sync-dismiss': {
        const syncId = token(args.syncId), session = syncSessions.get(syncId);
        if (session?.status === 'done') { clearSyncTimer(syncId); syncSessions.delete(syncId); }
        return {};
      }
      case 'history-sync-file-catalog': {
        const syncId = token(args.syncId), session = syncSessions.get(syncId);
        if (!session || session.status !== 'syncing') fail('同步会话不在进行中。');
        const self = session.participants?.find(p => p.peerId === publicIdentity.id);
        const selfChoice = normalizeSyncChoices(self);
        if (!selfChoice) fail('当前成员不在同步会话中。');
        if (!Array.isArray(args.files) || args.files.length > MAX.messages) fail('无效本地文件清单。');
        const files = {}, seen = new Set();
        for (const value of args.files) {
          const entry = syncFileEntry(value);
          if (!entry || seen.has(entry.id)) fail('无效本地文件清单。');
          if (!syncLocalFile(session, entry)) fail('文件不属于当前同步范围。');
          seen.add(entry.id); files[entry.id] = {name:entry.name, size:entry.size};
        }
        const load = Number.isFinite(args.load) && args.load >= 0 ? Math.min(Math.round(args.load), 1e12) : 0;
        session.localCatalog = {reported:true, files, load, at:Date.now()};
        if (selfChoice.fileSend) {
          const offered = Object.entries(files).map(([id, item]) => ({id, ...item}));
          for (const participant of session.participants || []) {
            if (participant.peerId === publicIdentity.id || participant.legacy) continue;
            enqueue(effects, participant.peerId, 'history-sync-file-offer', {
              syncId:session.id, conversationId:session.conversationId, files:offered, load, complete:true
            });
          }
        }
        syncStep(session, effects);
        return {};
      }
      case 'history-sync-file-state': {
        const syncId = token(args.syncId), session = syncSessions.get(syncId);
        if (!session || session.status !== 'syncing') fail('同步会话不在进行中。');
        const self = session.participants?.find(p => p.peerId === publicIdentity.id);
        const selfChoice = normalizeSyncChoices(self);
        if (!selfChoice) fail('当前成员不在同步会话中。');
        const task = syncFileTasks(session).find(item => item.id === args.taskId);
        if (!task) fail('同步文件任务不存在。');
        if (task.direction === 'out' ? !selfChoice.fileSend : !selfChoice.fileReceive)
          fail('当前同步选项不允许传输该文件。');
        if (!session.participants.some(p => p.peerId === task.peerId)) fail('同步成员不在会话中。');
        const message = data.messages.find(item => item.id === task.messageId);
        if (!message?.file || message.file.size !== task.size || message.file.name !== task.name ||
            message.conversationId !== session.conversationId || message.createdAt < session.since)
          fail('文件不属于当前同步范围。');
        if (!['pending','queued','transferring','done','failed','skipped'].includes(args.status))
          fail('无效文件同步状态。');
        if (syncTaskTerminal(task)) return {task:copy(task)};
        const now = Date.now();
        if (args.status === 'transferring' || args.status === 'done') {
          const done = Number.isSafeInteger(args.done) ? Math.max(0, Math.min(task.size, args.done)) : task.done || 0;
          task.done = args.status === 'done' ? task.size : done;
        }
        task.status = args.status;
        if (args.error) task.error = str(args.error, 120, true); else delete task.error;
        task.updatedAt = now;
        if (['failed','skipped'].includes(task.status)) {
          enqueue(effects, task.peerId, 'history-sync-file-failed', {
            syncId:session.id, conversationId:session.conversationId, messageId:task.messageId, error:task.error || ''
          });
        }
        syncStep(session, effects);
        return {task:copy(task)};
      }
      default: fail('不支持的聊天室操作：' + String(name).slice(0, 64));
    }
  }
  async function receive(packet, effects) {
    const from = packet.from;
    let payload = packet.payload;
    // A private conversation is keyed by the other participant on each device.
    if (packet.type.startsWith('history-sync-') && payload?.conversationId?.startsWith('peer:')) {
      if (payload.conversationId !== 'peer:' + publicIdentity.id || !allowed(from)) return;
      const conversationId = 'peer:' + from;
      if (packet.type === 'history-sync-page') {
        if (!Array.isArray(payload.items) || payload.items.length > 12 ||
            payload.items.some(item => item?.conversationId !== payload.conversationId)) return;
        payload = {...payload, items:payload.items.map(item => ({...item, conversationId}))};
      }
      payload = {...payload, conversationId};
    }
    if (packet.type === 'message-result') {
      token(payload.messageId);
      if (!['accepted', 'rejected'].includes(payload.status)) fail('无效消息回执。');
      if (payload.status === 'rejected' && !['BLOCKED', 'FRIEND_REQUIRED', 'INVALID_MESSAGE','NOT_MEMBER'].includes(payload.code)) fail('无效拒绝原因。');
      const m = data.messages.find(m => m.senderId === publicIdentity.id && m.id === payload.messageId), d = m?.delivery?.[from];
      if (!d || d.status === 'delivered') return null;
      // A late accepted ACK is still proof of delivery after local cancellation.
      if (d.status === 'withdrawn' && payload.status !== 'accepted') return null;
      Object.assign(d, {status: payload.status === 'accepted' ? 'delivered' : 'rejected', errorCode: payload.code || '', error: rejectionText[payload.code] || '', nextRetryAt: 0});
      if (payload.status === 'rejected' && m.conversationId.startsWith('group:') && ['INVALID_MESSAGE','NOT_MEMBER'].includes(payload.code)) {
        const r = data.rooms.find(room => room.id === m.conversationId);
        if (r) removeMember(effects, r, from);
      }
      if (payload.status === 'rejected' && m.conversationId.startsWith('peer:')) {
        const p = peer(from);
        if (payload.code === 'BLOCKED' && !p.blockedByPeer) { p.blockedByPeer = true; systemMessage(from, 'BLOCKED'); }
        if (payload.code === 'FRIEND_REQUIRED' && !p.friendRequiredByPeer) { p.friendRequiredByPeer = true; p.friend = false; systemMessage(from, 'FRIEND_REQUIRED'); }
      }
      messageStatus(m);
      return null;
    }
    if (packet.type === 'peer-policy' || packet.type === 'friend-delete') {
      const p = peer(from);
      if (packet.type === 'peer-policy' && (typeof payload.blocked !== 'boolean' || typeof payload.friendRequired !== 'boolean')) fail('无效联系人策略。');
      const blocked = packet.type === 'peer-policy' ? payload.blocked : !!p.blockedByPeer;
      if (typeof payload.friendRequired !== 'boolean') fail('无效好友联系策略。');
      const friendRequired = payload.friendRequired;
      if (blocked !== !!p.blockedByPeer) systemMessage(from, blocked ? 'BLOCKED' : 'UNBLOCKED');
      if (packet.type === 'friend-delete') systemMessage(from, 'FRIEND_DELETED', '对方已删除好友。');
      else if (friendRequired && !p.friendRequiredByPeer) systemMessage(from, 'FRIEND_REQUIRED');
      p.blockedByPeer = blocked; p.friendRequiredByPeer = friendRequired;
      if (friendRequired) p.friend = false;
      if (packet.type === 'friend-delete') p.friend = false;
      for (const m of data.messages) {
        const d = m.delivery?.[from];
        if (!d || !['queued', 'sending'].includes(d.status) || !m.conversationId.startsWith('peer:')) continue;
        const code = blocked ? 'BLOCKED' : friendRequired ? 'FRIEND_REQUIRED' : '';
        if (code) { Object.assign(d, {status:'rejected', errorCode:code, error:rejectionText[code], nextRetryAt:0}); messageStatus(m); }
      }
      return null;
    }
    if (packet.type === 'message') {
      messageText(payload.text); token(payload.id); token(payload.conversationId);
      if (payload.senderId !== from || !Number.isSafeInteger(payload.createdAt) || payload.createdAt < 0 || payload.createdAt > packet.createdAt + 60000) fail('消息身份或时间不匹配。');
      const receiptId = from + ':' + payload.id;
      data.receipts ||= [];
      if (data.receipts.includes(receiptId) || data.messages.some(m => m.id === receiptId)) {
        enqueue(effects, from, 'message-result', {messageId:payload.id, status:'accepted'}); return null;
      }
      const privateMessage = payload.conversationId.startsWith('peer:');
      if (payload.conversationId.startsWith('group:')) {
        const r = data.rooms.find(room => room.id === payload.conversationId);
        if (!r?.members.includes(publicIdentity.id) || !r.members.includes(from)) {
          enqueue(effects, from, 'message-result', {messageId:payload.id, status:'rejected', code:'NOT_MEMBER'}); return null;
        }
      }
      const code = peer(from).blocked ? 'BLOCKED' : privateMessage && !allowed(from) ? 'FRIEND_REQUIRED' : '';
      if (code) { enqueue(effects, from, 'message-result', {messageId:payload.id, status:'rejected', code}); return null; }
    }
    if (!allowed(from, false)) fail('接收策略拒绝此用户。');
    switch (packet.type) {
      case 'history-sync-request':
        receiveSyncRequest(from, payload); break;
      case 'history-sync-response':
        receiveSyncResponse(from, payload, effects); break;
      case 'history-sync-roster':
        await receiveSyncRoster(from, payload, effects); break;
      case 'history-sync-page':
        await receiveSyncPage(from, payload, effects); break;
      case 'history-sync-cancel':
        receiveSyncCancel(from, payload, effects); break;
      case 'history-sync-file-offer':
        receiveSyncFileOffer(from, payload, effects); break;
      case 'history-sync-file-request':
        receiveSyncFileRequest(from, payload, effects); break;
      case 'history-sync-file-failed':
        receiveSyncFileFailed(from, payload, effects); break;
      case 'history-sync-file-done':
        receiveSyncFileDone(from, payload, effects); break;
      case 'group-welcome':
        receiveWelcome(from,payload,effects); break;
      case 'history-request':
        serveHistory(from,payload,effects); break;
      case 'history-page':
        await importHistory(from,payload,effects); break;
      case 'friend-delete': peer(from).friend = false; break;
      case 'profile': {
        peer(from).nickname = packet.identity.nickname;
        const avatar = publicAvatar(packet.identity.avatar);
        if (avatar) peer(from).avatar = avatar; else delete peer(from).avatar;
        peer(from).background = packet.identity.background === true;
        peer(from).foreground = packet.identity.foreground !== false;
        peer(from).extensionPageOpen = packet.identity.extensionPageOpen === true;
        peer(from).extensionPageForeground = packet.identity.extensionPageForeground !== false;
        peer(from).showAccounts = packet.identity.showAccounts !== false;
        const device = publicDevice(packet.identity);
        if (device) peer(from).device = device;
        const accounts = publicAccounts(packet.identity);
        if (accounts) peer(from).accounts = accounts; else delete peer(from).accounts;
        updatePeerVersion(peer(from), packet.identity);
        break;
      }
      case 'message': {
        messageText(payload.text); token(payload.id); token(payload.conversationId);
        if (payload.senderId !== from || !Number.isSafeInteger(payload.createdAt) || payload.createdAt > packet.createdAt + 60000) fail('消息身份或时间不匹配。');
        let conversationId = payload.conversationId;
        if (conversationId.startsWith('peer:')) {
          if (!allowed(from)) fail('私聊需要先添加好友。');
          if (conversationId !== 'peer:' + publicIdentity.id) fail('私聊接收者不匹配。');
          conversationId = 'peer:' + from;
        } else if (conversationId !== 'public') {
          const r = room(conversationId); if (!r.members.includes(from)) fail('发送者不是群成员。');
        }
        // The UI keys by message.id alone: namespace untrusted sender IDs so a
        // peer cannot replace another sender's rendered message via a collision.
        const messageId = from + ':' + payload.id;
        if (!data.messages.some((m) => m.id === messageId)) {
          const message = {id:messageId,senderId:from,conversationId,text:payload.text,createdAt:payload.createdAt,proof:payload.proof};
          if (message.proof && !await validArchive(message,from)) delete message.proof;
          history(message);
        }
        data.receipts.push(messageId); data.receipts = data.receipts.slice(-MAX.seen);
        enqueue(effects, from, 'message-result', {messageId:payload.id, status:'accepted'});
        return {type:'message-received', peerId:from, conversationId, createdAt:payload.createdAt};
      }
      case 'friend-request':
        token(payload.requestId);
        if (!peer(from).friend && !data.requests.some((r) => r.type === 'friend' && r.from === from)) {
          pushRequest({ id: payload.requestId, from, type: 'friend', createdAt: packet.createdAt });
          systemMessage(from, 'FRIEND_REQUEST_RECEIVED', '对方向你发送了好友申请，请在「邀请与确认」中处理。', { suppressNotification: true });
        }
        break;
      case 'friend-response': {
        if (typeof payload.allow !== 'boolean') fail('无效好友回应。');
        const pending = data.outgoing.find((r) => r.type === 'friend' && r.id === payload.requestId && r.to === from);
        if (!pending) fail('不存在对应的好友请求。');
        if (payload.allow) { peer(from).friend = true; peer(from).friendRequiredByPeer = false; }
        systemMessage(from, payload.allow ? 'FRIEND_ACCEPTED_REMOTE' : 'FRIEND_REJECTED_REMOTE', payload.allow ? '对方已同意你的好友申请，现在已成为好友。' : '对方已拒绝你的好友申请。');
        data.outgoing = data.outgoing.filter((r) => r !== pending); break;
      }
      case 'group-invite': {
        token(payload.requestId); const r = validRoom(payload.room);
        if (!r.members.includes(from) || r.members.includes(publicIdentity.id)) fail('群邀请必须由现有成员签发。');
        if (data.requests.some((v) => v.type === 'group' && v.room.id === r.id)) break;
        const proof = payload.joinProof;
        const joinProof = proof?.inviter === from && proof.version === r.version + 1 &&
          (proof.requestId == null || proof.requestId === payload.requestId) &&
          proof.x === packet.identity.publicKey.x && proof.y === packet.identity.publicKey.y &&
          typeof proof.signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(proof.signature)
          ? {inviter:from, x:proof.x, y:proof.y, version:proof.version, signature:proof.signature,
            ...(proof.requestId ? {requestId:proof.requestId} : {})} : null;
        const policy = peer(from)?.friend ? data.settings.invitePolicyFriend : data.settings.invitePolicyStranger;
        if (policy === 'deny') enqueue(effects, from, 'group-response', { requestId: payload.requestId, roomId: r.id, allow: false });
        else if (policy === 'allow') {
          const joinedRoom = joinRoom(r, joinProof, from, payload.requestId);
          enqueue(effects, from, 'group-response', { requestId: payload.requestId, roomId: r.id, allow: true });
          announceJoin(effects, joinedRoom);
        } else pushRequest({ id: payload.requestId, from, type: 'group', room: r, joinProof, createdAt: packet.createdAt });
        break;
      }
      case 'group-response': {
        if (typeof payload.allow !== 'boolean') fail('无效群邀请回应。');
        const pending = data.outgoing.find((v) => v.type === 'group' && v.id === payload.requestId && v.to === from && v.roomId === payload.roomId);
        if (!pending) fail('不存在对应的群邀请。');
        const r = room(pending.roomId);
        if (payload.allow && !r.members.includes(from)) {
          if (r.members.length >= MAX.members) fail('群成员数量已达到上限。');
          const p = peer(from);
          const invitation = {inviter:publicIdentity.id, requestId:pending.id, actorName:publicIdentity.nickname || localIP || '我',
            targetName:p?.nickname || p?.ip || '成员'};
          setMember(r, from, true, invitation);
          recordGroupJoin(r, from, invitation);
          groupBroadcast(effects, r);
        }
        if (payload.allow) welcomeMember(effects,r,pending);
        data.outgoing = data.outgoing.filter((v) => v !== pending); break;
      }
      case 'group-event': {
        const r = room(payload.roomId);
        const actor = id(payload.actor);
        const target = id(payload.target);
        if (!r.members.includes(actor) || !r.members.includes(from) || target !== from) fail('群邀请事件无效。');
        token(payload.requestId); str(payload.targetName, 80); str(payload.actorName,80);
        groupEvent(r, actor, payload.requestId, target, payload.targetName, payload.actorName); break;
      }
      case 'group-state': {
        const r = validRoom(payload.room), old = data.rooms.find((v) => v.id === r.id);
        if (!old) break;
        if (!old.members.includes(from)) {
          // The proof authorizes only this sender, never additional entries
          // they might have included in their snapshot.
          if (!r.members.includes(from) || !r.members.includes(publicIdentity.id) ||
              !await acceptJoinProof(old, from, payload.joinProof)) fail('未经批准的群状态更新。');
          const proof = payload.joinProof;
          if (proof.requestId) {
            const reported = r.memberStates[from].invitation;
            const invitation = {inviter:proof.inviter, requestId:proof.requestId,
              actorName:reported?.actorName || '', targetName:reported?.targetName || ''};
            old.memberStates[from].invitation = invitation;
            recordGroupJoin(old, from, invitation);
          }
          groupBroadcast(effects, old);
          break;
        }
        let changed = await acceptTransfers(old,r.transfers);
        if (from === old.ownerId) {
          if (old.name !== r.name) {
            old.name = r.name;
            changed = true;
          }
          if ((old.avatar || '') !== (r.avatar || '')) {
            if (r.avatar) old.avatar = r.avatar; else delete old.avatar;
            changed = true;
          }
        }
        for (const [member, state] of Object.entries(r.memberStates)) {
          const previous = old.memberStates[member];
          if (old.ownerId && !state.present && from !== member && from !== old.ownerId) continue;
          if (old.ownerId && previous?.present === false && state.present && from !== old.ownerId && from !== member) continue;
          const previousRequest = previous?.invitation?.requestId;
          const wins = !previous || state.version > previous.version || (state.version === previous.version && state.actor > previous.actor);
          const sameJoin = previous?.present && state.present && previous.version === state.version;
          if (wins) {
            if (sameJoin && !state.invitation && previous.invitation) state.invitation = previous.invitation;
            old.memberStates[member] = state;
            if (previous?.present && !state.present && from === old.ownerId) groupLeaveMessage(old,member);
            changed = true;
          } else if (sameJoin && !previous.invitation && state.invitation) {
            previous.invitation = state.invitation;
            changed = true;
          } else continue;
          const invitation = old.memberStates[member].invitation;
          if (member !== publicIdentity.id && invitation?.requestId !== previousRequest) {
            recordGroupJoin(old, member, invitation);
          }
        }
        if (Object.keys(old.memberStates).length > MAX.peers) fail('群成员历史已达上限。');
        old.version = Math.max(old.version, r.version);
        old.members = Object.keys(old.memberStates).filter(member => old.memberStates[member].present);
        electOwner(old);
        if (old.members.length > MAX.members) fail('群成员数量已达到上限。');
        if (!old.members.includes(publicIdentity.id)) archiveGroup(old);
        else if (changed) groupBroadcast(effects, old);
        break;
      }
      case 'group-leave': {
        const r = data.rooms.find(room => room.id === payload.roomId);
        if (r && Object.hasOwn(r.memberStates,from)) {
          const leaveId = token(payload.leaveId ?? packet.id);
          await acceptTransfers(r,payload.transfers);
          // Another member's group-state may have applied the departure first.
          removeMember(effects,r,from);
          groupLeaveMessage(r,from,leaveId);
        }
        break;
      }
    }
    return null;
  }
  async function handlePeerPacket(peerId, value) {
    await ready;
    let packet;
    try { packet = typeof value === 'string' ? JSON.parse(value) : copy(value); } catch { return { ok: false, error: '无效协议包。' }; }
    const invalid = { ok: false, error: '身份、签名或协议类型校验失败。' };
    if (!domainTypes.has(packet?.type) || packet.from !== peerId) return invalid;
    const verified = verifyPacket(packet);
    if (packet.type === 'signal') {
      return orderedSignal(signalReceives, peerId, async () => {
        if (!await verified) return invalid;
        return serial(() => {
          if (packet.from === publicIdentity.id) return { ok:false, error:'拒绝来自本机身份的协议包。' };
          const from = packet.from, payload = packet.payload;
          if (payload.to !== publicIdentity.id || !validSignal(payload.signal)) return { ok:false, error:'无效或非本人的信令。' };
          const p = peer(from);
          if (!p) return { ok:false, error:'请先完成经过认证的连接握手。' };
          if (!allowed(from, !sharedGroup(from))) return { ok:false, error:'直连信令需要先添加好友或加入同一群聊。' };
          const seenId = from + ':' + packet.id;
          if (data.seen.includes(seenId) || !rememberEphemeral(seenId)) return { ok:true, duplicate:true, sent:0, failed:0 };
          p.lastSeen = Date.now();
          emit({ type:'signal', peerId:from, payload:payload.signal });
          return { ok:true, duplicate:false, sent:0, failed:0 };
        });
      });
    }
    if (!await verified) return invalid;
    if (packet.type === 'profile-request') {
      const send = await serial(() => linkedPeers().includes(peerId) && allowProfileRefresh(profileReplies,peerId));
      if (!send) return {ok:true};
      await refreshAccounts();
      return {ok:true, ...await deliver([{peerId,type:'profile',payload:{}}])};
    }
    if (packet.type === 'draft') {
      try {
        const event = await serial(() => {
          const payload = packet.payload, p = peer(peerId);
          messageText(payload.text,true); token(payload.draftId); token(payload.conversationId);
          if (!p || p.blocked || !Number.isSafeInteger(payload.revision) || payload.revision < 1 || Date.now()-packet.createdAt > 20000) return null;
          let conversationId = payload.conversationId;
          if (conversationId.startsWith('peer:')) {
            if (conversationId !== 'peer:'+publicIdentity.id || !allowed(peerId)) return null;
            conversationId = 'peer:'+peerId;
          } else if (conversationId !== 'public') {
            const r = data.rooms.find(room => room.id === conversationId);
            if (!r?.members.includes(publicIdentity.id) || !r.members.includes(peerId)) return null;
          }
          const key = peerId+':'+payload.draftId, previous = draftClocks.get(key);
          if (previous?.revision >= payload.revision) return null;
          draftClocks.delete(key); draftClocks.set(key,{revision:payload.revision,at:Date.now()});
          for (const [oldKey,clock] of draftClocks) if (Date.now()-clock.at > 60000 || draftClocks.size > MAX.peers) draftClocks.delete(oldKey);
          return {type:'draft',peerId,conversationId,text:payload.text,draftId:payload.draftId,revision:payload.revision,createdAt:packet.createdAt};
        });
        if (event) emit(event);
        return {ok:true};
      } catch (error) {return {ok:false,error:error.message};}
    }
    try {
      const { result, effects } = await commit(async (effects) => {
        if (packet.from === publicIdentity.id) fail('拒绝自身回环协议包。');
        const seenId = packet.from + ':' + packet.id;
        if (data.seen.includes(seenId) && packet.type !== 'message') return { duplicate: true };
        const p = peer(peerId); if (!p) fail('请先完成经过认证的连接握手。');
        const event = await receive(packet, effects);
        data.seen.push(seenId);
        if (data.seen.length > MAX.seen) data.seen.splice(0, data.seen.length - MAX.seen);
        p.lastSeen = Date.now();
        return { event };
      }, packet.type === 'history-sync-page' ? () => !syncPageActive(packet.payload?.syncId) : null);
      const delivery = await deliver(effects);
      return { ok: true, duplicate: !!result.duplicate, ...delivery };
    } catch (error) {
      if (packet.type === 'message' && typeof packet.payload?.id === 'string' && packet.payload.id.length <= 100) {
        await deliver([{peerId, type:'message-result', payload:{messageId:packet.payload.id, status:'rejected', code:'INVALID_MESSAGE'}}]);
      }
      return { ok: false, error: error.message };
    }
  }
  G.BjtuChatroomTransport = Object.freeze({
    ready,
    state: () => serial(() => snapshot()),
    async action(name, args) {
      try { return await action(name, args); }
      catch (error) { return { ok: false, error: error?.message || '聊天室操作失败。' }; }
    },
    subscribe(fn) { if (typeof fn !== 'function') fail('订阅者必须是函数。'); listeners.add(fn); return () => listeners.delete(fn); },
    setLink(adapter) { if (!adapter || typeof adapter.sendPeer !== 'function') fail('连接 adapter 必须提供 sendPeer。'); link = adapter; return ready; },
    peerOnline, peerOffline, handlePeerPacket, setPresenceConnection,
    refreshAccounts,
    getPublicIdentity: () => serial(() => copy(publicIdentity)),
    setLocalIP(ip) { return serial(() => { localIP = str(ip, 64, true); emit({type:'state', state:snapshot()}); return {ok:true}; }); },
    makePacket, verifyPacket
  });
  ready.then(() => { if (typeof G.dispatchEvent === 'function' && typeof G.Event === 'function') G.dispatchEvent(new Event('bjtu-chatroom-transport-ready')); }).catch(() => {});
})();
