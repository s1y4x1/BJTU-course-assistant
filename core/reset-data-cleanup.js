(function(global) {
  'use strict';
  const CHAT_RECORD_PREFIX = /^(?:llmLocalChat:|llmApiChat:|qwenLocalChat:|qwenApiChat:)/;
  const LLM_CHAT_STATE_KEYS = [
    'llmProactiveMessages', 'llmLastChatId', 'llmLocalLastChatId',
    'llmApiLastChatId', 'qwenCloudLastChatId', 'llmOpeningPendingChatId',
    'llmChatroomActivity'
  ];
  const FILE_DATABASE = 'BJTUCA-FileSystem';
  const FILE_STORE = 'handles';
  const CHAT_FILE_PREFIX = 'chatroom-file:';
  const DOWNLOAD_ALIAS_PREFIX = 'download-alias:';
  const DOWNLOAD_LOCK = 'bjtu-extension-download-name';
  const CHATROOM_STATE_LOCK = 'bjtuca-chatroom-state';
  const ACADEMIC_EXTERNAL_SCRIPT_LOCK = 'bjtu-academic-external-scripts';
  const EXTERNAL_SCRIPT_DIRECTORIES = Object.freeze([
    ['academic', 'external'],
    ['MJ', 'external'],
    ['MJ', 'assets'],
    ['ve', 'external']
  ]);
  const EXTERNAL_SCRIPT_STATE = Object.freeze({
    academicAssessmentExternalScriptEnabled: false,
    academicBbCourseAvailabilityExternalScriptEnabled: false,
    academicExternalScriptsEnabledByDefaultV1: true,
    mjExternalScriptEnabled: false,
    mjAutoInstallPending: false,
    mjSoundVideoEnabled: false,
    mjSoundVideoAutoEnablePending: false,
    mjSoundVideoAvailablePaths: [],
    veExternalHomeworkScriptEnabled: false
  });

  function openHandleDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(FILE_DATABASE, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(FILE_STORE)) request.result.createObjectStore(FILE_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开本地文件引用数据库。'));
    });
  }

  function withLock(name, operation) {
    const locks = global.navigator?.locks;
    return locks && typeof locks.request === 'function' ? locks.request(name, operation) : operation();
  }

  function notifyDownloadsChanged() {
    try {
      const channel = new BroadcastChannel('bjtu-extension-downloads');
      channel.postMessage('changed');
      channel.close();
    } catch { /* BroadcastChannel may be unavailable. */ }
  }

  // Returns private inbox filenames that are no longer referenced after deletion.
  async function deleteMatchingHandleRecords(shouldDelete) {
    const db = await openHandleDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_STORE, 'readwrite');
        const store = tx.objectStore(FILE_STORE);
        const removedPrivateNames = new Set();
        const retainedPrivateNames = new Set();
        let request;
        try { request = store.openCursor(); }
        catch (error) { reject(error); return; }
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const key = String(cursor.primaryKey ?? cursor.key ?? '');
          const value = cursor.value;
          if (shouldDelete(key, value)) {
            if (value?.privateName) removedPrivateNames.add(String(value.privateName));
            cursor.delete();
          } else if (value?.privateName) {
            retainedPrivateNames.add(String(value.privateName));
          }
          cursor.continue();
        };
        tx.oncomplete = () => resolve([...removedPrivateNames].filter(name => !retainedPrivateNames.has(name)));
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('无法清理本地文件引用。'));
      });
    } finally {
      db.close();
    }
  }

  async function removePrivateFiles(names) {
    if (!names.length || typeof global.navigator?.storage?.getDirectory !== 'function') return;
    const storageRoot = await global.navigator.storage.getDirectory();
    let directory;
    try { directory = await storageRoot.getDirectoryHandle('chatroom-inbox'); }
    catch (error) { if (error?.name === 'NotFoundError') return; throw error; }
    for (const name of names) {
      await directory.removeEntry(name).catch(error => {
        if (error?.name !== 'NotFoundError') throw error;
      });
    }
  }

  async function clearLlmChatHistory(storage) {
    const keys = typeof storage.getKeys === 'function'
      ? await storage.getKeys()
      : Object.keys(await storage.get(null) || {});
    const remove = new Set(LLM_CHAT_STATE_KEYS);
    for (const key of keys) if (CHAT_RECORD_PREFIX.test(key)) remove.add(key);
    await storage.remove([...remove]);
  }

  async function clearChatroomHistory(storage) {
    return withLock(CHATROOM_STATE_LOCK, async () => {
      const stored = (await storage.get('chatroomState'))?.chatroomState;
      if (!stored || typeof stored !== 'object') return;
      const now = Date.now();
      const conversations = stored.conversations && typeof stored.conversations === 'object'
        ? Object.fromEntries(Object.entries(stored.conversations).map(([id, view]) => {
            if (!view || typeof view !== 'object' || Array.isArray(view)) return [id, view];
            return [id, {
              ...view,
              clearedAt: now,
              unread: 0,
              lastText: '',
              lastAt: 0,
              lastMessageId: '',
              lastSenderId: ''
            }];
          }))
        : stored.conversations;
      const next = { ...stored, messages: [], syncSessions: [] };
      if (conversations !== stored.conversations) next.conversations = conversations;
      await storage.set({ chatroomState: next });
      await withLock(DOWNLOAD_LOCK, async () => {
        const orphaned = await deleteMatchingHandleRecords(key => key.startsWith(CHAT_FILE_PREFIX));
        await removePrivateFiles(orphaned);
      });
    });
  }

  async function clearAuthorizedDownloads() {
    const fileSystem = global.BjtuUpdateFileSystem;
    const root = await fileSystem?.readDirectoryHandle?.();
    if (!root) return;
    if (typeof root.queryPermission === 'function'
        && await root.queryPermission({ mode: 'readwrite' }) !== 'granted') return;
    const clean = async () => {
      let directory;
      try { directory = await root.getDirectoryHandle('downloads'); }
      catch (error) { if (error?.name === 'NotFoundError') return; throw error; }
      const names = [];
      for await (const [name] of directory.entries()) names.push(name);
      for (const name of names) {
        if (typeof fileSystem.removeEntry === 'function') {
          await fileSystem.removeEntry(directory, name, { recursive: true });
        } else {
          await directory.removeEntry(name, { recursive: true });
        }
      }
    };
    if (typeof fileSystem.retryInvalidState === 'function') await fileSystem.retryInvalidState(clean);
    else await clean();
  }

  async function clearPrivateInbox() {
    if (typeof global.navigator?.storage?.getDirectory !== 'function') return;
    const storageRoot = await global.navigator.storage.getDirectory();
    let directory;
    try { directory = await storageRoot.getDirectoryHandle('chatroom-inbox'); }
    catch (error) { if (error?.name === 'NotFoundError') return; throw error; }
    const names = [];
    for await (const [name] of directory.entries()) names.push(name);
    for (const name of names) await directory.removeEntry(name, { recursive: true });
  }

  async function clearExtensionDownloads(storage) {
    try {
      await withLock(DOWNLOAD_LOCK, async () => {
        await clearAuthorizedDownloads();
        await clearPrivateInbox();
        await deleteMatchingHandleRecords(key =>
          key.startsWith(CHAT_FILE_PREFIX) || key.startsWith(DOWNLOAD_ALIAS_PREFIX));
      });
    } finally {
      notifyDownloadsChanged();
    }
    await storage.remove('extensionDownloads');
  }

  async function clearExternalScriptDirectories() {
    const fileSystem = global.BjtuUpdateFileSystem;
    const manager = global.BjtuUpdaterModuleManager;
    let root = null;
    try { root = await manager?.getWritableDirectory?.() || null; } catch {}
    if (!root) {
      try { root = await fileSystem?.readDirectoryHandle?.() || null; } catch {}
    }
    if (!root) return;
    if (typeof root.queryPermission === 'function') {
      try {
        if (await root.queryPermission({ mode: 'readwrite' }) !== 'granted') return;
      } catch { return; }
    }
    let modulesDirectory;
    try { modulesDirectory = await root.getDirectoryHandle('modules'); }
    catch (error) { if (error?.name === 'NotFoundError') return; throw error; }
    for (const [moduleId, directoryName] of EXTERNAL_SCRIPT_DIRECTORIES) {
      let moduleDirectory;
      try { moduleDirectory = await modulesDirectory.getDirectoryHandle(moduleId); }
      catch (error) { if (error?.name === 'NotFoundError') continue; throw error; }
      const remove = async () => {
        if (typeof fileSystem?.removeEntry === 'function') {
          await fileSystem.removeEntry(moduleDirectory, directoryName, { recursive: true });
          return;
        }
        try { await moduleDirectory.removeEntry(directoryName, { recursive: true }); }
        catch (error) { if (error?.name !== 'NotFoundError') throw error; }
      };
      if (typeof fileSystem?.retryInvalidState === 'function') {
        await fileSystem.retryInvalidState(remove);
      } else {
        await remove();
      }
    }
  }

  async function syncOptionalContentScripts() {
    try {
      const result = await global.chrome?.runtime?.sendMessage?.({ type: 'SYNC_OPTIONAL_CONTENT_SCRIPTS' });
      if (result?.ok === false) throw new Error(result.message || '外部脚本同步失败');
    } catch (error) {
      console.warn('[bjtu] failed to sync optional content scripts after reset:', String(error?.message || error));
    }
  }

  async function clearExternalScripts(storage) {
    await withLock(ACADEMIC_EXTERNAL_SCRIPT_LOCK, async () => {
      await storage.set(EXTERNAL_SCRIPT_STATE);
      try {
        await clearExternalScriptDirectories();
      } finally {
        await syncOptionalContentScripts();
      }
    });
  }

  async function clearChatHistory(storage) {
    await clearLlmChatHistory(storage);
    await clearChatroomHistory(storage);
  }

  global.BjtuDataCleanup = {
    clearChatHistory,
    clearExtensionDownloads,
    clearExternalScripts
  };
})(globalThis);
