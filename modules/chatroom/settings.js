(function(global) {
  'use strict';
  const defaults = Object.freeze({
    chatroomSignalingUrl: 'ws://127.0.0.1:1897/chatroom',
    chatroomAutoSaveEnabled: true,
    chatroomManageDownloadsEnabled: true,
    chatroomAutoSaveMaxBytes: 20 * 1024 ** 2,
    chatroomNotifyNewMessages: true,
    chatroomNotifyPublicPresence: true,
    chatroomBackgroundEnabled: true,
    chatroomBackgroundReceiveFiles: true,
    chatroomForegroundProxyEnabled: true,
    chatroomAutoReconnectEnabled: true,
    chatroomReconnectIntervalSeconds: 5,
    chatroomAutoScanLanEnabled: true,
    chatroomAutoScanLanIntervalSeconds: 300
  });
  const preferenceKeys = ['chatroomManageDownloadsEnabled', 'chatroomNotifyNewMessages', 'chatroomNotifyPublicPresence', 'chatroomBackgroundEnabled', 'chatroomBackgroundReceiveFiles', 'chatroomForegroundProxyEnabled', 'chatroomAutoReconnectEnabled', 'chatroomAutoScanLanEnabled'];
  const filePrefix = 'chatroom-file:';
  async function fileHandleEntry(key, operation, handle) {
    if (!key.startsWith(filePrefix)) throw new Error('无效本地文件引用。');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('BJTUCA-FileSystem', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('handles');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('handles', operation === 'get' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('handles');
        const request = operation === 'put' ? store.put(handle, key) : store[operation](key);
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('无法保存本地文件引用。'));
      });
    } finally { db.close(); }
  }
  async function saveReceivedFile(messageId, handle, { downloadPath = '', privateName = '' } = {}) {
    const key = filePrefix + messageId;
    await fileHandleEntry(key, 'put', { handle, downloadPath, privateName });
    if (downloadPath) notifyDownloadsChanged();
    return key;
  }
  async function saveSentHandle(messageId, handle) {
    if (!handle || typeof handle.getFile !== 'function') throw new Error('发送的文件没有可保存的本地句柄。');
    const key = filePrefix + messageId;
    await fileHandleEntry(key, 'put', handle);
    return key;
  }
  async function loadReceivedFile(key, requestPermission = false) {
    const entry = await fileHandleEntry(key, 'get');
    const handle = entry?.handle || entry;
    if (handle) {
      let permission = 'granted';
      if (typeof handle.queryPermission === 'function') {
        permission = await handle.queryPermission({mode: 'read'});
        if (permission !== 'granted') {
          // A deserialized child handle may lack a direct grant even when
          // the saved downloads directory is still readable in this page.
          const match = /^downloads\/([^/]+)$/i.exec(String(entry?.downloadPath || ''));
          if (match) {
            try {
              const root = await directory();
              if (root && await root.queryPermission({mode:'read'}) === 'granted') {
                const folder = await root.getDirectoryHandle('downloads');
                const current = await folder.getFileHandle(match[1]);
                if (await current.isSameEntry(handle)) return await current.getFile();
              }
            } catch { /* The stored handle still has its normal authorization flow. */ }
          }
        }
        if (permission !== 'granted' && requestPermission && typeof handle.requestPermission === 'function')
          permission = await handle.requestPermission({mode: 'read'});
      }
      if (permission !== 'granted') throw Object.assign(new Error('本地文件读取权限未授予或已撤销，请重新授权后查看。'),{code:'FILE_PERMISSION_REQUIRED'});
      try { return await handle.getFile(); }
      catch (error) {
        if (error.name === 'NotFoundError') throw new Error('本地文件已移动或删除，无法查看文件。');
        if (error.name === 'NotAllowedError') throw Object.assign(new Error('本地文件读取权限已撤销，请重新授权后查看。'),{code:'FILE_PERMISSION_REQUIRED'});
        throw error;
      }
    }
    throw new Error('本地文件引用已丢失或已清除，无法查看文件。');
  }
  async function deleteReceivedFile(key) {
    const entry = await fileHandleEntry(key, 'get');
    const handle = entry?.handle || entry;
    const downloadPath = String(entry?.downloadPath || '');
    if (!handle || (!entry?.privateName && !/^downloads\/[^/]+$/i.test(downloadPath))) throw new Error('该文件无法在此删除。');
    if (entry.deduplicated) {
      await fileHandleEntry(key,'delete');
      return;
    }
    const downloads = entry.privateName
      ? await (await navigator.storage.getDirectory()).getDirectoryHandle('chatroom-inbox')
      : await (await authorizedDirectory()).getDirectoryHandle('downloads');
    await downloads.removeEntry(handle.name).catch((error) => {
      if (error?.name !== 'NotFoundError') throw error;
    });
    await fileHandleEntry(key, 'delete');
    notifyDownloadsChanged();
  }
  function notifyDownloadsChanged() {
    const channel = new BroadcastChannel('bjtu-extension-downloads');
    channel.postMessage('changed'); channel.close();
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  const unitBytes = units.map((_, index) => 1024 ** index);
  function shouldAutoReceiveFile(size, settings = defaults) {
    const limit = settings.chatroomAutoSaveMaxBytes;
    return Number.isSafeInteger(size) && size >= 0 && settings.chatroomAutoSaveEnabled !== false
      && (limit === null || size < limit);
  }
  function normalizeLimit(text, unit) {
    if (String(text).trim() === '') return null;
    const bytes = Number(text) * unitBytes[units.indexOf(unit)];
    if (!units.includes(unit) || !Number.isFinite(bytes) || bytes < 1 || bytes > Number.MAX_SAFE_INTEGER)
      throw new Error('文件大小必须至少为 1 B，或留空表示不设限制。');
    return Math.round(bytes);
  }
  function displayLimit(bytes) {
    if (bytes === null) return {value: '', unit: 'MB'};
    const index = Math.max(0, unitBytes.findLastIndex(multiplier => bytes >= multiplier));
    return {value: String(bytes / unitBytes[index]), unit: units[index]};
  }
  async function directory() {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('BJTUCA-FileSystem', 1);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('尚未授权扩展目录，请在聊天室设置中授权。'));
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('handles').objectStore('handles').get('update-directory');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  }
  async function authorizedDirectory() {
    const root = await directory();
    if (!root || await root.queryPermission({mode: 'readwrite'}) !== 'granted')
      throw new Error('尚未授予扩展安装目录的写入权限。');
    return root;
  }
  let permissionScript;
  async function authorize() {
    if (!global.BjtuDirectoryPermission) {
      await (permissionScript ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('modules/updater/directory-permission.js');
        script.onload = resolve;
        script.onerror = () => { permissionScript = null; reject(new Error('无法加载扩展目录授权组件')); };
        document.head.append(script);
      }));
    }
    return global.BjtuDirectoryPermission.request({audit:true});
  }
  async function createExtensionDownload(root, name) {
    const downloads = await root.getDirectoryHandle('downloads', {create: true});
    // Never overwrite an existing file, including simultaneous transfers.
    return navigator.locks.request('bjtu-extension-download-name', async () => {
      const dot = name.lastIndexOf('.');
      const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
      for (let index = 0; ; index++) {
        const filename = index ? `${stem} (${index})${ext}` : name;
        try { await downloads.getFileHandle(filename); continue; }
        catch(error) {
          if (error.name === 'TypeMismatchError') continue;
          if (error.name !== 'NotFoundError') throw error;
        }
        const handle = await downloads.getFileHandle(filename, {create: true});
        try {
          const writer = await handle.createWritable();
          return {writer, handle, savedPath: `downloads/${filename}`, downloads, filename};
        } catch (error) {
          await downloads.removeEntry(filename).catch(() => {});
          throw error;
        }
      }
    });
  }
  async function createDownload(name) {
    const root = await authorizedDirectory().catch(() => null);
    if (root) {
      try { return await createExtensionDownload(root, name); }
      catch (error) {
        if (error?.name !== 'NotAllowedError' && error?.name !== 'SecurityError') throw error;
      }
    }
    const downloads = await (await navigator.storage.getDirectory()).getDirectoryHandle('chatroom-inbox', {create:true});
    const filename = crypto.randomUUID();
    const handle = await downloads.getFileHandle(filename, {create:true});
    try {
      return {writer:await handle.createWritable(), handle, downloads, filename, privateName:filename};
    } catch (error) {
      await downloads.removeEntry(filename).catch(() => {});
      throw error;
    }
  }
  async function discardDownload({downloads,filename,handle,savedPath}) {
    const remove = async () => {
      try {
        const current = await downloads.getFileHandle(filename);
        if (!await current.isSameEntry(handle)) return;
        await downloads.removeEntry(filename);
      } catch (error) {
        if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') throw error;
      }
      if (savedPath) notifyDownloadsChanged();
    };
    if (savedPath) await navigator.locks.request('bjtu-extension-download-name',remove);
    else await remove();
  }
  async function mount(root, report) {
    const $ = id => root.querySelector('#' + id);
    const abort = new AbortController();
    const dirty = new Set(), revisions = new Map();
    const authorizeButton = $('chatroomAuthorizeDownloads');
    let permissionRevision = 0;
    async function refreshAuthorization() {
      if (!authorizeButton) return;
      const version = ++permissionRevision;
      const granted = await authorizedDirectory().then(() => true, () => false);
      if (!abort.signal.aborted && version === permissionRevision) {
        authorizeButton.hidden = granted;
      }
    }
    let values = await chrome.storage.local.get(defaults), saveQueue = Promise.resolve();
    if (/^wss?:\/\/public\.localsend\.org(?:[:/]|$)/i.test(values.chatroomSignalingUrl)) {
      values.chatroomSignalingUrl = defaults.chatroomSignalingUrl;
      await chrome.storage.local.set({chatroomSignalingUrl: defaults.chatroomSignalingUrl});
    }
    function render() {
      for (const key of preferenceKeys) {
        const el = $(key);
        if (el) el.checked = values[key] !== false;
      }
      const publicPresence = $('chatroomNotifyPublicPresence');
      if (publicPresence) publicPresence.disabled = values.chatroomNotifyNewMessages === false;
      const receiveFiles = $('chatroomBackgroundReceiveFiles');
      if (receiveFiles) receiveFiles.disabled = values.chatroomBackgroundEnabled === false;
      const foregroundProxy = $('chatroomForegroundProxyEnabled');
      if (foregroundProxy) foregroundProxy.disabled = values.chatroomBackgroundEnabled === false;
      const reconnectInterval = $('chatroomReconnectIntervalSeconds');
      if (reconnectInterval) {
        reconnectInterval.disabled = values.chatroomAutoReconnectEnabled === false;
        if (!dirty.has('reconnect')) reconnectInterval.value = values.chatroomReconnectIntervalSeconds;
      }
      const scanInterval = $('chatroomAutoScanLanIntervalSeconds');
      if (scanInterval) {
        scanInterval.disabled = values.chatroomAutoScanLanEnabled === false;
        if (!dirty.has('lan-interval')) scanInterval.value = values.chatroomAutoScanLanIntervalSeconds;
      }
      const signalingUrl = $('chatroomSignalingUrl');
      if (signalingUrl && !dirty.has('url')) signalingUrl.value = values.chatroomSignalingUrl;
      const autoSaveEnabled = $('chatroomAutoSaveEnabled');
      if (autoSaveEnabled) autoSaveEnabled.checked = values.chatroomAutoSaveEnabled !== false;
      const autoSaveValue = $('chatroomAutoSaveValue'), autoSaveUnit = $('chatroomAutoSaveUnit');
      if (autoSaveValue && autoSaveUnit) {
        if (!dirty.has('limit')) {
          const limit = displayLimit(values.chatroomAutoSaveMaxBytes);
          autoSaveValue.value = limit.value; autoSaveUnit.value = limit.unit;
        }
        autoSaveValue.disabled = autoSaveUnit.disabled = values.chatroomAutoSaveEnabled === false;
      }
    }
    function save(patch, key) {
      const version = revisions.get(key);
      saveQueue = saveQueue.catch(() => {}).then(async () => {
        if (key && version !== revisions.get(key)) return;
        await chrome.storage.local.set(patch); values = {...values, ...patch};
        if (!key || version === revisions.get(key)) dirty.delete(key);
        render();
      }).catch(report);
      return saveQueue;
    }
    function markDirty(key) { dirty.add(key); revisions.set(key, (revisions.get(key) || 0) + 1); }
    const signalingUrl = $('chatroomSignalingUrl');
    if (signalingUrl) {
      signalingUrl.addEventListener('input', () => markDirty('url'), {signal: abort.signal});
      signalingUrl.addEventListener('change', () => {
        try {
          const url = new URL(signalingUrl.value.trim() || defaults.chatroomSignalingUrl);
          if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.hash)
            throw new Error('请填写不含凭据或片段的 ws:// 或 wss:// 地址。');
          signalingUrl.setCustomValidity('');
          void save({chatroomSignalingUrl: url.href}, 'url');
        } catch(error) { signalingUrl.setCustomValidity(error.message); report(error); }
      }, {signal: abort.signal});
    }
    function saveLimit() {
      const valueInput = $('chatroomAutoSaveValue'), unitSelect = $('chatroomAutoSaveUnit');
      if (!valueInput || !unitSelect) return;
      try {
        if (valueInput.validity.badInput) throw new Error('请输入有效的文件大小，或留空表示不设限制。');
        const bytes = normalizeLimit(valueInput.value, unitSelect.value);
        valueInput.setCustomValidity('');
        void save({chatroomAutoSaveMaxBytes: bytes}, 'limit');
      } catch(error) { valueInput.setCustomValidity(error.message); report(error); }
    }
    for (const id of ['chatroomAutoSaveValue', 'chatroomAutoSaveUnit']) {
      const el = $(id);
      if (!el) continue;
      el.addEventListener('input', () => markDirty('limit'), {signal: abort.signal});
      el.addEventListener('change', saveLimit, {signal: abort.signal});
    }
    $('chatroomAutoSaveEnabled')?.addEventListener('change', event => {
      void save({chatroomAutoSaveEnabled: event.target.checked});
    }, {signal: abort.signal});
    for (const key of preferenceKeys) {
      const el = $(key);
      if (!el) continue;
      el.addEventListener('change', event => {
        if (key === 'chatroomBackgroundEnabled') {
          const receiveFiles = $('chatroomBackgroundReceiveFiles');
          if (receiveFiles) receiveFiles.disabled = !event.target.checked;
          const foregroundProxy = $('chatroomForegroundProxyEnabled');
          if (foregroundProxy) foregroundProxy.disabled = !event.target.checked;
        }
        if (key === 'chatroomAutoReconnectEnabled') {
          const reconnectInterval = $('chatroomReconnectIntervalSeconds');
          if (reconnectInterval) reconnectInterval.disabled = !event.target.checked;
        }
        if (key === 'chatroomAutoScanLanEnabled') {
          const scanInterval = $('chatroomAutoScanLanIntervalSeconds');
          if (scanInterval) scanInterval.disabled = !event.target.checked;
        }
        void save({[key]: event.target.checked});
      }, {signal: abort.signal});
    }
    const scanInterval = $('chatroomAutoScanLanIntervalSeconds');
    if (scanInterval) {
      scanInterval.addEventListener('input', () => {
        markDirty('lan-interval'); scanInterval.setCustomValidity('');
      }, {signal: abort.signal});
      scanInterval.addEventListener('change', () => {
        const input = scanInterval, seconds = Number(input.value);
        if (input.validity.badInput || !Number.isFinite(seconds) || seconds < 10 || seconds > 3600 || Math.abs(seconds - Math.round(seconds)) > 1e-8) {
          dirty.delete('lan-interval'); revisions.set('lan-interval',(revisions.get('lan-interval') || 0)+1);
          input.setCustomValidity(''); input.value = values.chatroomAutoScanLanIntervalSeconds;
          report(new Error(`局域网扫描间隔必须为 10 至 3600 秒的整数；已恢复为 ${input.value} 秒。`)); return;
        }
        input.setCustomValidity(''); void save({chatroomAutoScanLanIntervalSeconds: Math.round(seconds)}, 'lan-interval');
      }, {signal: abort.signal});
    }
    const reconnectInterval = $('chatroomReconnectIntervalSeconds');
    if (reconnectInterval) {
      reconnectInterval.addEventListener('input', () => {
        markDirty('reconnect'); reconnectInterval.setCustomValidity('');
      }, {signal: abort.signal});
      reconnectInterval.addEventListener('change', () => {
        const input = reconnectInterval, seconds = Number(input.value);
        if (input.validity.badInput || !Number.isFinite(seconds) || seconds < 0.1 || seconds > 60 || Math.abs(seconds * 10 - Math.round(seconds * 10)) > 1e-8) {
          dirty.delete('reconnect'); revisions.set('reconnect',(revisions.get('reconnect') || 0)+1);
          input.setCustomValidity(''); input.value = values.chatroomReconnectIntervalSeconds;
          report(new Error(`重试间隔必须为 0.1 至 60 秒，步长为 0.1 秒；已恢复为 ${input.value} 秒。`)); return;
        }
        input.setCustomValidity(''); void save({chatroomReconnectIntervalSeconds: seconds}, 'reconnect');
      }, {signal: abort.signal});
    }
    authorizeButton?.addEventListener('click', () => {
      authorize().then(async (handle) => {
        if (!handle) return;
        await refreshAuthorization();
        notifyDownloadsChanged();
        global.BjtuOptionsMessage?.show('已授权，文件将保存到扩展目录 downloads/。', true);
      }).catch(report);
    }, {signal: abort.signal});
    if (authorizeButton) global.addEventListener('focus', refreshAuthorization, {signal: abort.signal});
    root.querySelector('#settings-panel')?.addEventListener('toggle', refreshAuthorization, {signal: abort.signal});
    const changed = (changes, area) => {
      if (area !== 'local') return;
      for (const key of Object.keys(defaults)) if (changes[key]) values[key] = changes[key].newValue === undefined ? defaults[key] : changes[key].newValue;
      render();
    };
    chrome.storage.onChanged.addListener(changed); render();
    await refreshAuthorization();
    return {flush:() => saveQueue,destroy() { abort.abort(); chrome.storage.onChanged.removeListener(changed); }};
  }
  global.BjtuChatroomSettings = {defaults, shouldAutoReceiveFile, normalizeLimit, displayLimit, mount, createDownload, discardDownload, notifyDownloadsChanged,
    saveReceivedFile, saveSentHandle, loadReceivedFile, deleteReceivedFile,
    removeReceivedFile: key => fileHandleEntry(key, 'delete')};
})(globalThis);
