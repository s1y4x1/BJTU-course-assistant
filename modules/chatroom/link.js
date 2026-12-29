/* Browser-only link adapter. No socket or RTC connection is opened on load.
 * BJTUCA Bridge owns discovery and chooses the initiator of each RTC pair.
 * scan/connect/pairCreate/pairAccept/pairComplete/sendPeer/close return promises.
 * Pair methods return {code, sessionId}. setLink() is owned by transport/loader.
 */
(() => {
  'use strict';
  const VERSION = 'bjtu-chatroom-link-v1', LABEL = 'bjtu-chatroom-control-v1';
  const MAX = 262144, MAX_LINKS = 16, TTL = 5 * 60 * 1000;
  // A long history sync can queue hundreds of small page frames while earlier
  // pages are still being verified; keep the DoS bound without dropping them.
  const MAX_PENDING_FRAMES = 1024;
  const SEND_BUFFER_LOW = 512 * 1024;
  const sessions = new Map(), discovered = new Map(), listeners = new Set();
  let socket = null, opening = null, ping, rotate, socketId = '', generation = 0, configuredAddress = '';
  let localIP = '';
  let canRelay=false;
  let canRefreshPeers = false, peerRefresh = null;
  const engine = () => globalThis.BjtuChatroomTransport;
  const directConnected=peerId=>[...sessions.values()].some(s=>s.authenticated&&s.peerId===peerId&&!s.closed);
  const relay=globalThis.BjtuChatroomRelay?.create({engine,emit,send:signalSend,getLocalId:()=>socketId,isDirectConnected:directConnected});
  function emit(type, detail = {}) {
    for (const fn of listeners) { try { fn({ type, ...detail }); } catch {} }
    globalThis.dispatchEvent?.(new CustomEvent('bjtu-chatroom-link-status', { detail: { type, ...detail } }));
  }
  function b64(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64(s) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
  async function codec(s, compress) {
    const stream = new Blob([compress ? new TextEncoder().encode(s) : unb64(s)]).stream()
      .pipeThrough(compress ? new CompressionStream('deflate') : new DecompressionStream('deflate'));
    const reader = stream.getReader(), chunks = []; let size = 0;
    try {
      while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX) throw new Error('SDP 超出大小限制。'); chunks.push(value); }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return compress ? b64(bytes) : new TextDecoder().decode(bytes);
  }
  async function identity() { await engine().ready; return engine().getPublicIdentity(); }
  const recovering = new Map();
  function finishRecovery(peerId) {
    clearTimeout(recovering.get(peerId)?.timer);
    recovering.delete(peerId);
    if (!isConnected(peerId)) Promise.resolve(engine()?.peerOffline(peerId)).catch(() => {});
  }
  async function checkPresence(peerId, recovery) {
    if (recovering.get(peerId) !== recovery) return;
    if (isConnected(peerId) || socket?.readyState !== 1) return finishRecovery(peerId);
    // DISCOVER also asks Bridge to pick one initiator, avoiding simultaneous offers.
    try {
      if (canRefreshPeers) await requestPeerSnapshot();
      else signalSend({type:'DISCOVER'});
    } catch { /* A failed refresh is not evidence that the peer left. */ }
    if (recovering.get(peerId) !== recovery) return;
    if (isConnected(peerId) || socket?.readyState !== 1 ||
        ![...discovered.values()].some(p => p.identityId === peerId)) return finishRecovery(peerId);
    recovery.timer = setTimeout(() => checkPresence(peerId,recovery), 5000);
  }
  function drop(s, intentional = false) {
    if (!s || s.closed) return;
    s.closed = true; clearTimeout(s.timer); clearTimeout(s.disconnectTimer); clearTimeout(s.connectTimer); s.cancelGather?.();
    s.channel?.close(); s.pc.close(); sessions.delete(s.id);
    if (s.peerId && ![...sessions.values()].some(x => x.peerId === s.peerId && x.authenticated) && !relay?.isConnected(s.peerId)) {
      if (intentional || !s.target || socket?.readyState !== 1) finishRecovery(s.peerId);
      else if (!recovering.has(s.peerId)) {
        const recovery = {};
        recovering.set(s.peerId,recovery);
        void checkPresence(s.peerId,recovery);
      }
    }
    emit('peer-closed', { peerId: s.peerId });
  }
  async function fallback(s,error){
    if(s.fallbackPromise)return s.fallbackPromise;
    if(s.closed)return;
    const peer=discovered.get(s.target);
    if(!peer && (s.authenticated || s.target)){drop(s);return;}
    if(!canRelay||!relay||peer?.relayVersion!==1){drop(s);throw error;}
    s.fallbackPromise=(async()=>{drop(s);await relay.connect(peer,s.id);emit('peer-fallback',{peerId:peer.identityId,reason:error?.message||'直连不可用'});return {sessionId:s.id,relay:true};})();
    return s.fallbackPromise;
  }
  function watchConnection(s){
    s.connectTimer=setTimeout(()=>{if(!s.authenticated)void fallback(s,new Error('直连建立超时')).catch(error=>emit('error',{message:error.message}));},12000);
  }
  function makeSession(id = crypto.randomUUID()) {
    if (sessions.size >= MAX_LINKS) throw new Error('直连数量已达上限，请先断开部分连接。');
    if (typeof RTCPeerConnection !== 'function') throw new Error('当前浏览器不支持 WebRTC。');
    const s = { id, pc: new RTCPeerConnection({ iceServers: [] }), closed: false, chain: Promise.resolve(), count: 0, createdAt:Date.now() };
    sessions.set(id, s); s.timer = setTimeout(() => drop(s), TTL);
    s.pc.onconnectionstatechange = () => {
      const status = s.pc.connectionState;
      if (status === 'failed' && s.authenticated) { drop(s); return; }
      if (status === 'failed') {
        void fallback(s,new Error('直连失败')).catch(error=>{
          // A previously authenticated channel closing already raises peerOffline.
          if (!s.authenticated && (!s.target || discovered.has(s.target))) emit('error',{message:error.message});
        });
      }
      if (status === 'closed') drop(s);
      if (status === 'disconnected') s.disconnectTimer ||= setTimeout(() => drop(s), s.target && socket?.readyState === 1 ? 1000 : 15000);
      if (status === 'connected') { clearTimeout(s.disconnectTimer); s.disconnectTimer = null; }
    };
    s.pc.ondatachannel = ({ channel }) => {
      if (s.authenticated && !s.closed && channel.label.startsWith('bjtu-file:')) {
        const accept = incomingFiles.get(s.peerId + ':' + channel.label);
        if (accept) return accept(channel);
      }
      if (s.channel || channel.label !== LABEL) channel.close(); else bind(s, channel);
    };
    return s;
  }
  async function gather(s) {
    if (s.pc.iceGatheringState === 'complete') return;
    await new Promise((resolve, reject) => {
      const finish = error => { clearTimeout(timer); s.pc.removeEventListener('icegatheringstatechange', change); s.cancelGather = null; error ? reject(error) : resolve(); };
      const change = () => { if (s.pc.iceGatheringState === 'complete') finish(); };
      const timer = setTimeout(() => finish(/^a=candidate:/m.test(s.pc.localDescription?.sdp||'')?null:new Error('ICE 候选收集超时，请重新生成配对信息。')), s.target&&canRelay?4000:20000);
      s.cancelGather = () => finish(new Error('配对已取消。'));
      s.pc.addEventListener('icegatheringstatechange', change); change();
    });
    if (s.closed) throw new Error('连接已关闭。');
  }
  function send(s, frame) {
    const data = JSON.stringify(frame);
    if (!s.channel || s.channel.readyState !== 'open') throw new Error('对方尚未直连。');
    if (data.length > MAX || new TextEncoder().encode(data).length > Math.min(s.pc.sctp?.maxMessageSize || 65536, MAX)) throw new Error('控制消息过大。');
    if (s.channel.bufferedAmount > 1024 * 1024) throw new Error('发送队列繁忙，请稍后重试。');
    s.channel.send(data);
  }
  function fingerprint(description) {
    const values = [...new Set((description?.sdp || '').split(/\r?\n/).filter(line => /^a=fingerprint:sha-256 (?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/.test(line)).map(line => line.toUpperCase()))].sort();
    if (!values.length) throw new Error('直连缺少有效 DTLS 指纹。');
    return values.join('|');
  }
  function bind(s, channel) {
    s.channel = channel;
    channel.onopen = () => {
      s.localNonce = crypto.randomUUID();
      Promise.resolve(engine().refreshAccounts?.()).then(identity)
        .then(info => send(s, { protocol: VERSION, type: 'hello', identity: info, nonce: s.localNonce })).catch(() => drop(s));
    };
    channel.onmessage = ({ data }) => {
      if (typeof data !== 'string' || data.length > MAX || s.count >= MAX_PENDING_FRAMES) { drop(s); return; }
      s.count++;
      s.chain = s.chain.then(async () => {
        if (s.closed) return;
        const frame = JSON.parse(data);
        if (frame.protocol !== VERSION) throw new Error('不支持的控制协议。');
        if (frame.type === 'hello' && !s.remoteIdentity) {
          if (typeof frame.identity?.id !== 'string' || typeof frame.nonce !== 'string' || frame.nonce.length > 80) throw new Error('无效身份。');
          if (s.expectedIdentity && frame.identity.id !== s.expectedIdentity.id) throw new Error('配对身份发生变化。');
          s.remoteIdentity = frame.identity; s.remoteNonce = frame.nonce;
          // Bind the identity proof to this DTLS channel, not only to a nonce.
          // Otherwise a malicious signaling relay could forward challenges
          // between two different RTC connections and impersonate both ends.
          const packet = await engine().makePacket('link-auth', { nonce: frame.nonce, sessionId: s.id,
            senderFingerprint: fingerprint(s.pc.localDescription), receiverFingerprint: fingerprint(s.pc.remoteDescription) });
          send(s, { protocol: VERSION, type: 'auth', packet });
        } else if (frame.type === 'auth' && s.remoteIdentity && !s.authenticated) {
          const valid = await engine().verifyPacket(frame.packet);
          if (!valid || frame.packet.type !== 'link-auth' || frame.packet.from !== s.remoteIdentity.id || frame.packet?.payload?.nonce !== s.localNonce || frame.packet?.payload?.sessionId !== s.id ||
              frame.packet.payload.senderFingerprint !== fingerprint(s.pc.remoteDescription) || frame.packet.payload.receiverFingerprint !== fingerprint(s.pc.localDescription)) throw new Error('身份验证失败。');
          s.peerId = s.remoteIdentity.id; s.authenticated = true; clearTimeout(s.timer); clearTimeout(s.connectTimer);
          if (recovering.has(s.peerId)) finishRecovery(s.peerId);
          const result = await engine().peerOnline({ identity: frame.packet.identity, authenticated: true, ip: s.ip || '', reconnectable:!!s.target, connection:'direct' });
          if (result?.ok === false) throw new Error('对方已被屏蔽。');
          emit('peer-online', { peerId: s.peerId });
        } else if (frame.type === 'packet' && s.authenticated) {
          await engine().handlePeerPacket(s.peerId, frame.packet);
        } else throw new Error('无效或未认证的控制消息。');
      }).catch(() => drop(s)).finally(() => { s.count--; });
    };
    channel.onclose = channel.onerror = () => drop(s);
  }
  function parse(code, type) {
    if (typeof code !== 'string' || code.length > MAX) throw new Error('配对信息过大或格式错误。');
    let value; try { value = JSON.parse(code.trim()); } catch { throw new Error('请粘贴完整 JSON 配对信息。'); }
    if (value.protocol !== VERSION || value.type !== type || typeof value.sessionId !== 'string' || value.sessionId.length > 80 ||
        typeof value.identity?.id !== 'string' || typeof value.sdp !== 'string' || value.sdp.length > MAX ||
        !Number.isFinite(value.expires) || value.expires < Date.now() || value.expires > Date.now() + TTL + 30000) throw new Error('配对信息无效、已过期或类型不匹配。');
    return value;
  }
  async function envelope(s, type) {
    await engine().refreshAccounts?.();
    return { code: JSON.stringify({ protocol: VERSION, type, sessionId: s.id, identity: await identity(), expires: Date.now() + TTL, sdp: s.pc.localDescription.sdp }), sessionId: s.id };
  }
  async function pairCreate() {
    const s = makeSession();
    try { bind(s, s.pc.createDataChannel(LABEL, { ordered: true })); await s.pc.setLocalDescription(await s.pc.createOffer()); await gather(s); return await envelope(s, 'offer'); }
    catch (e) { drop(s); throw e; }
  }
  async function pairAccept(input) {
    const value = parse(typeof input === 'string' ? input : input?.code, 'offer');
    if (sessions.has(value.sessionId)) throw new Error('此邀请已处理，或来自本机。');
    const s = makeSession(value.sessionId); s.expectedIdentity = value.identity;
    try { await s.pc.setRemoteDescription({ type: 'offer', sdp: value.sdp }); await s.pc.setLocalDescription(await s.pc.createAnswer()); await gather(s); return await envelope(s, 'answer'); }
    catch (e) { drop(s); throw e; }
  }
  async function pairComplete(input) {
    const value = parse(typeof input === 'string' ? input : input?.code, 'answer'), s = sessions.get(value.sessionId);
    if (!s || s.closed || s.pc.remoteDescription) throw new Error('找不到待完成的邀请，请重新生成。');
    s.expectedIdentity = value.identity;
    try { await s.pc.setRemoteDescription({ type: 'answer', sdp: value.sdp }); return { sessionId: s.id }; } catch (e) { drop(s); throw e; }
  }
  async function publicInfo(refresh=false) {
    if(refresh)try{await engine().refreshAccounts?.();}catch{}
    const info = await identity();
    return { alias: info.nickname || localIP || '默认IP', identityId: info.id, ...(relay?{relayVersion:1}:{}), version: '1', deviceModel: VERSION, deviceType: 'WEB', device: info.device || null, accounts:info.accounts || null, extensionVersion:info.version || '', token: crypto.randomUUID() };
  }
  function signalSend(message) { if (socket?.readyState !== 1) throw new Error('请先点击扫描设备，启用在线发现。'); if(socket.bufferedAmount>1048576)throw new Error('服务器发送队列繁忙，请稍后重试');socket.send(JSON.stringify(message)); }
  const validDiscoveredPeer = peer => peer?.deviceModel === VERSION && typeof peer.id === 'string' && !!peer.id && peer.id.length <= 160 && peer.id !== socketId;
  function remember(peer) {
    if (!validDiscoveredPeer(peer) || (!discovered.has(peer.id) && discovered.size >= 500)) return;
    discovered.set(peer.id, peer); emit('discovery', { peers: [...discovered.values()], deviceId: socketId });
  }
  function forget(peerId) {
    discovered.delete(peerId);
    relay?.closePeer(peerId);
    for (const session of sessions.values()) if (session.target === peerId && !session.authenticated) drop(session);
  }
  let snapshotRequest;
  function requestPeerSnapshot() {
    return snapshotRequest ||= refreshPeers().finally(() => { snapshotRequest = null; });
  }
  async function refreshPeers() {
    let timer;
    const id = crypto.randomUUID();
    try {
      await new Promise((resolve, reject) => {
        peerRefresh = { id, resolve, reject, peers: new Map() };
        timer = setTimeout(() => reject(new Error('刷新在线用户超时，请重试。')), 5000);
        signalSend({ type: 'DISCOVER', requestId: id });
      });
    } finally {
      clearTimeout(timer);
      if (peerRefresh?.id === id) peerRefresh = null;
    }
  }
  async function onSignal(message) {
    if (message.type === 'HELLO') {
      if (message.service !== 'bjtuca-chatroom') { socket?.close(); throw new Error('请使用 BJTUCA Bridge 聊天室服务器。'); }
      engine().setPresenceConnection({connected:true,peerIds:(message.peers || []).slice(0,500).map(p=>p.identityId)});
      socketId = message.client?.id || '';
      canRelay=message.capabilities?.relay===1;
      canRefreshPeers = message.capabilities?.peerSnapshot === 1;
      if (typeof message.client?.ip === 'string') {
        localIP = message.client.ip;
        await engine().setLocalIP?.(localIP);
        signalSend({type:'UPDATE', info:await publicInfo(true)});
      }
      for (const p of (message.peers || []).slice(0, 500)) remember(p);
      emit('scanning', { deviceId: socketId });
    }
    else if (message.type === 'CONNECT') { remember(message.peer); await connect(message.peer?.id); }
    else if (message.type === 'JOIN' || message.type === 'UPDATE') remember(message.peer);
    else if (message.type === 'LEFT') { forget(message.peerId); emit('discovery', { peers: [...discovered.values()], deviceId: socketId }); }
    else if (message.type === 'PEERS' && peerRefresh?.id === message.requestId && Array.isArray(message.peers)) {
      const { peers: snapshot, resolve } = peerRefresh;
      for (const peer of message.peers) {
        if (snapshot.size >= 500) break;
        if (validDiscoveredPeer(peer)) snapshot.set(peer.id, peer);
      }
      if (message.more === true) return;
      for (const id of discovered.keys()) if (!snapshot.has(id)) forget(id);
      discovered.clear();
      for (const [id, peer] of snapshot) discovered.set(id, peer);
      emit('discovery', { peers: [...discovered.values()], deviceId: socketId });
      resolve();
    }
    else if(message.type==='RELAY'&&canRelay&&message.peer?.relayVersion===1){
      remember(message.peer);
      const direct=sessions.get(message.sessionId);
      if(message.frame?.type==='hello'&&direct?.target===message.peer.id)drop(direct);
      await relay?.receive(message);
    }
    else if (message.type === 'OFFER' && message.peer?.deviceModel === VERSION) {
      if (typeof message.sessionId !== 'string' || message.sessionId.length > 80 || sessions.has(message.sessionId)) return;
      if (message.peer.identityId && isConnected(message.peer.identityId)) return;
      if ([...sessions.values()].some(s => s.target === message.peer.id && !s.closed)) return;
      if(sessions.size>=MAX_LINKS&&canRelay&&message.peer.relayVersion===1){await relay.connect(message.peer,message.sessionId);return;}
      const s = makeSession(message.sessionId); s.target = message.peer.id; s.ip = message.peer.ip;watchConnection(s);
      if (message.peer.identityId) s.expectedIdentity = {id: message.peer.identityId};
      try { await s.pc.setRemoteDescription({ type: 'offer', sdp: await codec(message.sdp, false) }); await s.pc.setLocalDescription(await s.pc.createAnswer()); await gather(s); signalSend({ type: 'ANSWER', target: s.target, sessionId: s.id, sdp: await codec(s.pc.localDescription.sdp, true) }); }
      catch (e) { await fallback(s,e); }
    } else if (message.type === 'ANSWER') {
      const s = sessions.get(message.sessionId);
      if (s && s.target === message.peer?.id && !s.pc.remoteDescription) {
        try { await s.pc.setRemoteDescription({ type: 'answer', sdp: await codec(message.sdp, false) }); } catch (e) { drop(s); throw e; }
      }
    } else if (message.type === 'ERROR') emit('error', { message: `信令服务器拒绝请求（${message.code}）。` });
  }
  async function scan(options = {}) {
    if (opening) return opening;
    const epoch = generation;
    opening = (async () => {
      const stored = await globalThis.chrome?.storage?.local?.get('chatroomSignalingUrl');
      let address = stored?.chatroomSignalingUrl || 'ws://127.0.0.1:1897/chatroom';
      if (/^wss?:\/\/public\.localsend\.org(?:[:/]|$)/i.test(address)) {
        address = 'ws://127.0.0.1:1897/chatroom';
        await chrome.storage.local.set({chatroomSignalingUrl: address});
      }
      const url = new URL(address);
      if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('信令地址必须是不含凭据的 ws:// 或 wss:// URL。');
      if (epoch !== generation) throw new Error('发现已取消。');
      if (socket?.readyState === 1) {
        if (configuredAddress === url.href) {
          if (options.force && canRefreshPeers) await requestPeerSnapshot();
          else signalSend({type: 'DISCOVER'});
          return {peers: [...discovered.values()], deviceId: socketId};
        }
        const old = socket; socket = null; old.close();relay?.close();canRelay=false; clearInterval(ping); clearInterval(rotate);
        discovered.clear(); socketId = '';
        for (const session of [...sessions.values()]) if (!session.authenticated && session.target) drop(session);
        emit('scan-closed');
      }
      emit('scan-start');
      const info = await publicInfo(true);
      if (epoch !== generation) throw new Error('发现已取消。');
      const attach = target => {
        target.searchParams.set('d', b64(new TextEncoder().encode(JSON.stringify(info))));
        return target.href;
      };
      const openSocket = target => new Promise((resolve, reject) => {
        const ws = new WebSocket(attach(target)); socket = ws;
        let settled = false;
        const fail = () => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('在线发现连接失败；仍可使用离线配对。')); } };
        const timer = setTimeout(() => { fail(); ws.close(); }, 15000);
        ws.onerror = fail;
        ws.onclose = () => { fail(); if (socket === ws) { peerRefresh?.reject(new Error('聊天室服务器已断开。')); clearInterval(ping); clearInterval(rotate); socket = null;relay?.close();canRelay=false; socketId = ''; discovered.clear(); emit('scan-closed'); } };
        ws.onmessage = ({ data }) => {
          if (socket !== ws || typeof data !== 'string' || data.length > MAX) return;
          try {
            const m = JSON.parse(data);
            if (!settled) {
              if (m.type !== 'HELLO' || m.service !== 'bjtuca-chatroom') { fail(); ws.close(); return; }
              settled = true; clearTimeout(timer); resolve(ws);
            }
            if (typeof m.sdp !== 'string' || m.sdp.length <= MAX) onSignal(m).catch(e => emit('error', { message: e.message }));
          } catch {}
        };
      });
      let ws;
      try { ws = await openSocket(new URL(url)); }
      catch (error) {
        const settings = await chrome.storage.local.get({chatroomAutoScanLanEnabled:true,chatroomAutoScanLanIntervalSeconds:300,chatroomLanLastScanAt:0});
        if (settings.chatroomAutoScanLanEnabled === false || !/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(url.hostname)) throw error;
        const interval = globalThis.BjtuChatroomBackgroundMode?.foregroundVisible ? 1000 :
          Math.max(10, Number(settings.chatroomAutoScanLanIntervalSeconds) || 300) * 1000;
        if (options?.force !== true && Date.now() - Number(settings.chatroomLanLastScanAt || 0) < interval) throw error;
        let found;
        try { found = await findLanServer(url, epoch); }
        finally { await chrome.storage.local.set({chatroomLanLastScanAt:Date.now()}); }
        if (!found || epoch !== generation) throw error;
        ws = await openSocket(new URL(found));
      }
      if (epoch !== generation || socket !== ws || ws.readyState !== 1) { ws.close(); throw new Error('发现已取消。'); }
      configuredAddress = url.href;
      ping = setInterval(() => { if (ws.readyState === 1) ws.send(''); }, 120000);
      let profileSignature='',lastProfileAt=0,lastAccountReadAt=0,lastDiscoverAt=Date.now(),updatingProfile=false;
      rotate = setInterval(async()=>{
        if(updatingProfile||ws!==socket||ws.readyState!==1)return;
        updatingProfile=true;
        try{
          const now=Date.now(),refresh=now-lastAccountReadAt>=10000;
          const next=await publicInfo(refresh),{token:_token,...profile}=next,signature=JSON.stringify(profile);
          if(refresh)lastAccountReadAt=now;
          for(const s of [...sessions.values()])if(s.target&&!s.authenticated&&now-s.createdAt>=45000)drop(s);
          const missing=[...discovered.values()].some(peer=>peer.identityId!==next.identityId&&(!peer.identityId||!isConnected(peer.identityId)));
          if(ws===socket&&ws.readyState===1&&missing&&(sessions.size<MAX_LINKS||canRelay)&&now-lastDiscoverAt>=10000){
            ws.send(JSON.stringify({type:'DISCOVER'}));lastDiscoverAt=now;
          }
          if(ws===socket&&ws.readyState===1&&(signature!==profileSignature||Date.now()-lastProfileAt>=30*60*1000)){
            ws.send(JSON.stringify({type:'UPDATE',info:next}));profileSignature=signature;lastProfileAt=Date.now();
          }
        }catch{}finally{updatingProfile=false;}
      },1000);
      emit('scanning', { deviceId: socketId });
      return { peers: [...discovered.values()], deviceId: socketId };
    })();
    try { return await opening; }
    catch (error) { if (epoch === generation && socket?.readyState !== 1) emit('scan-closed'); throw error; }
    finally { opening = null; }
  }
  async function probeServer(target) {
    const url = new URL('/health', target);
    const port = url.port;
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    if (port) url.port = port;
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(2500), credentials:'omit', redirect:'error', cache:'no-store'});
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return false;
      const data = await response.json();
      return data?.ok === true && data.service === 'bjtuca-chatroom';
    } catch { return false; }
  }
  async function releaseServerTarget() {
    for (const source of [
      'https://github.com/s1y4x1/s1y4x1.github.io/raw/refs/heads/main/release.json',
      'https://s1y4x1.github.io/release.json'
    ]) {
      try {
        const response = await fetch(source, {signal:AbortSignal.timeout(2500), credentials:'omit', cache:'no-store'});
        if (!response.ok) continue;
        const {ip} = await response.json();
        if (typeof ip !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)
          || ip.split('.').some(part => Number(part) > 255)) return null;
        return new URL(`ws://${ip}:1897/chatroom`);
      } catch { /* Keep scanning local addresses when release metadata is unavailable. */ }
    }
    return null;
  }
  async function findLanServer(base, epoch) {
    const candidates = [releaseServerTarget()];
    for (const subnet of [0, 1]) {
      for (let host = 100; host <= 200; host++) {
        const target = new URL(base); target.hostname = `192.168.${subnet}.${host}`; candidates.push(target);
      }
    }
    const hyperVHost = new URL(base); hyperVHost.hostname = '192.168.137.1'; candidates.push(hyperVHost);
    // Android starts the fetch timeout before its three HTTP workers dequeue requests.
    const batchSize = globalThis.AndroidRuntime ? 3 : 16;
    for (let offset = 0; offset < candidates.length && epoch === generation; offset += batchSize) {
      const batch = candidates.slice(offset, offset + batchSize);
      let done = offset, found = null;
      emit('lan-scan-progress', {done, total: candidates.length});
      await Promise.all(batch.map(async candidate => {
        const target = await candidate;
        const ok = target && epoch === generation && await probeServer(target);
        if (epoch !== generation) return;
        done++;
        if (ok && !found) {
          found = target;
          emit('lan-scan-progress', {done, total: candidates.length, found: true});
        } else if (!found) {
          emit('lan-scan-progress', {done, total: candidates.length});
        }
      }));
      if (found) return found;
    }
    emit('lan-scan-end', {found: false});
    return null;
  }
  async function connect(input) {
    const id = typeof input === 'string' ? input : input?.peerId;
    if (!id || id === socketId || !discovered.has(id)) throw new Error('请先扫描，并填写或选择对方的在线设备 ID。');
    const existing = [...sessions.values()].find(s => s.target === id && !s.closed);
    if (existing) return {sessionId: existing.id};
    const peer = discovered.get(id);
    if (peer.identityId && isConnected(peer.identityId)) return {};
    const own = await identity();
    if (peer.identityId === own.id) return {};
    const pending = [...sessions.values()].find(s => s.target === id && !s.closed);
    if (pending) return {sessionId: pending.id};
    if((sessions.size>=MAX_LINKS||typeof RTCPeerConnection!=='function')&&canRelay&&peer.relayVersion===1){const s=await relay.connect(peer);return {sessionId:s.id,relay:true};}
    const s = makeSession(); s.target = id; s.ip = peer.ip;watchConnection(s);
    if (peer.identityId) s.expectedIdentity = {id: peer.identityId};
    try { bind(s, s.pc.createDataChannel(LABEL, { ordered: true })); await s.pc.setLocalDescription(await s.pc.createOffer()); await gather(s); signalSend({ type: 'OFFER', target: id, sessionId: s.id, sdp: await codec(s.pc.localDescription.sdp, true) }); return { sessionId: s.id }; }
    catch (e) { return fallback(s,e); }
  }
  async function waitForSendBuffer(s) {
    if (!s.channel || s.channel.bufferedAmount <= SEND_BUFFER_LOW) return;
    const deadline = Date.now() + 60000;
    while (!s.closed && s.channel?.readyState === 'open' && s.channel.bufferedAmount > SEND_BUFFER_LOW && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  const incomingFiles = new Map();
  function fileChannel(peerId, sid, outgoing, attach) {
    const link = [...sessions.values()].find(s => s.authenticated && !s.closed && s.peerId === peerId && s.channel?.readyState === 'open');
    if (!link) return null;
    const label = 'bjtu-file:' + sid, key = peerId + ':' + label;
    let channel;
    const connect = dc => {
      if (!outgoing) incomingFiles.delete(key);
      channel = dc;
      dc.binaryType = 'arraybuffer';
      attach(dc);
    };
    if (outgoing) connect(link.pc.createDataChannel(label, {ordered:true}));
    else {
      if (incomingFiles.has(key)) return null;
      incomingFiles.set(key,connect);
    }
    return () => {
      if (incomingFiles.get(key) === connect) incomingFiles.delete(key);
      channel?.close();
    };
  }
  async function sendPeer(peerId, packet, {directOnly=false}={}) {
    const s = [...sessions.values()].find(x => x.authenticated && x.peerId === peerId && !x.closed && x.channel?.readyState==='open');
    if (!s){
      if(!directOnly&&relay?.isConnected(peerId))return relay.sendPeer(peerId,packet);
      throw new Error(directOnly?'点对点通道不可用':'对方未连接，请先配对。');
    }
    await waitForSendBuffer(s);
    if (s.closed || s.channel?.readyState !== 'open') throw new Error('对方未连接，请先配对。');
    send(s, { protocol: VERSION, type: 'packet', packet });
  }
  async function close(input) {
    const peerId = typeof input === 'string' ? input : input?.peerId;
    if (!peerId) {
      engine().setPresenceConnection({connected:false});
      peerRefresh?.reject(new Error('发现已取消。'));
      generation++; clearInterval(ping); clearInterval(rotate);
      const old = socket; socket = null; old?.close(); discovered.clear(); socketId = '';canRelay=false; emit('scan-closed');
    }
    for (const id of recovering.keys()) if (!peerId || id === peerId) finishRecovery(id);
    for (const s of [...sessions.values()]) if (!peerId || s.peerId === peerId || s.id === peerId) drop(s,true);
    if(peerId)relay?.closePeer(peerId);else relay?.close();
  }
  function isConnected(peerId) {
    return directConnected(peerId)||relay?.isConnected(peerId)||false;
  }
  globalThis.BjtuChatroomLink = { scan, connect, pairCreate, pairAccept, pairComplete, sendPeer, close,
    get discoveryStatus() { return socket?.readyState === 1 ? 'connected' : opening || socket?.readyState === 0 ? 'connecting' : 'disconnected'; },
    isConnected, fileChannel,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  globalThis.addEventListener?.('pagehide', () => { close(); listeners.clear(); }, { once: true });
})();
