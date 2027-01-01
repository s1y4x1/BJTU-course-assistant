(function initBjtuUpdateFileSystem(global) {
  'use strict';

  const INSTALL_LOCK_NAME = 'bjtu-course-assistant-update-install';
  const INVALID_STATE_RETRY_DELAYS = [80, 200];
  const DIRECTORY_DB_NAME = 'BJTUCA-FileSystem';
  const DIRECTORY_STORE = 'handles';
  const DIRECTORY_KEY = 'update-directory';
  let fileConcurrencyDefaultsPromise = null;

  function openDirectoryDatabase(name) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DIRECTORY_STORE)) {
          request.result.createObjectStore(DIRECTORY_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('无法打开扩展目录数据库'));
    });
  }

  async function readDirectoryValue(name, key) {
    const db = await openDirectoryDatabase(name);
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(DIRECTORY_STORE, 'readonly').objectStore(DIRECTORY_STORE).get(key);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error || new Error('无法读取扩展目录数据库'));
      });
    } finally {
      db.close();
    }
  }

  async function writeDirectoryValue(handle) {
    const db = await openDirectoryDatabase(DIRECTORY_DB_NAME);
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(DIRECTORY_STORE, 'readwrite');
        const store = transaction.objectStore(DIRECTORY_STORE);
        if (handle) store.put(handle, DIRECTORY_KEY);
        else store.delete(DIRECTORY_KEY);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('无法保存扩展目录'));
        transaction.onabort = () => reject(transaction.error || new Error('保存扩展目录已中止'));
      });
    } finally {
      db.close();
    }
  }

  async function readDirectoryHandle() {
    await global.__bjtuDatabaseMigrationReady;
    return readDirectoryValue(DIRECTORY_DB_NAME, DIRECTORY_KEY);
  }

  async function storeDirectoryHandle(handle) {
    await global.__bjtuDatabaseMigrationReady;
    await writeDirectoryValue(handle);
  }

  function isInvalidStateError(error) {
    const name = String(error?.name || '').toLowerCase();
    const message = String(error?.message || error || '').toLowerCase();
    return name === 'invalidstateerror'
      || message.includes('state cached in an interface object')
      || message.includes('state had changed since it was read from disk');
  }

  function wait(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async function retryInvalidState(operation) {
    let lastError = null;
    for (let attempt = 0; attempt <= INVALID_STATE_RETRY_DELAYS.length; attempt += 1) {
      try {
        return await operation(attempt);
      } catch (error) {
        lastError = error;
        if (!isInvalidStateError(error) || attempt >= INVALID_STATE_RETRY_DELAYS.length) throw error;
        await wait(INVALID_STATE_RETRY_DELAYS[attempt]);
      }
    }
    throw lastError;
  }

  async function withInstallLock(operation, { ifAvailable = false } = {}) {
    if (typeof operation !== 'function') throw new TypeError('更新安装任务无效');
    const lockManager = global.navigator?.locks;
    if (!lockManager || typeof lockManager.request !== 'function') return operation();
    return lockManager.request(INSTALL_LOCK_NAME, { mode: 'exclusive', ifAvailable }, lock => {
      if (!lock) throw Object.assign(new Error('扩展目录正在更新或处理文件，暂时无法检查权限'),{code:'INSTALL_DIRECTORY_BUSY'});
      return operation();
    });
  }

  async function fileMatchesBytes(file, bytes) {
    if (file.size !== bytes.byteLength) return false;
    const reader = file.stream().getReader();
    let offset = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return offset === bytes.byteLength;
        for (let index = 0; index < value.byteLength; index += 1) {
          if (value[index] !== bytes[offset + index]) return false;
        }
        offset += value.byteLength;
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  }

  async function writeFile(root, relativePath, bytes, { skipUnchanged = false, directoryCache } = {}) {
    if (!root) throw new Error('尚未授权更新目录');
    const parts = String(relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || parts.some((part) => part === '.' || part === '..')) {
      throw new Error(`更新文件路径无效：${relativePath}`);
    }
    const write = async () => {
      let directory = root;
      let path = '';
      for (const part of parts.slice(0, -1)) {
        path += '/' + part;
        let opened = directoryCache?.get(path);
        if (!opened) {
          opened = directory.getDirectoryHandle(part, { create: true });
          directoryCache?.set(path, opened);
        }
        directory = await opened;
      }
      const userScript=parts.slice(0,-1).join('/')==='modules/api/scripts';
      if (skipUnchanged || userScript) {
        try {
          const existing = await directory.getFileHandle(parts.at(-1));
          if(userScript)return false;
          const content = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
          if (await fileMatchesBytes(await existing.getFile(), content)) return false;
        } catch (error) {
          if (error?.name !== 'NotFoundError') throw error;
        }
      }
      const fileHandle = await directory.getFileHandle(parts.at(-1), { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(bytes);
        await writable.close();
      } catch (error) {
        await writable.abort?.().catch(() => {});
        throw error;
      }
      return true;
    };
    return retryInvalidState(() => write().catch((error) => {
      if (isInvalidStateError(error)) directoryCache?.clear();
      throw error;
    }));
  }

  async function removeEntry(root, name, options = { recursive: true }) {
    if (!root) throw new Error('尚未授权更新目录');
    return retryInvalidState(async () => {
      try {
        await root.removeEntry(name, options);
      } catch (error) {
        if (String(error?.name || '').toLowerCase() === 'notfounderror') return;
        throw error;
      }
    });
  }

  function archiveCacheKey(url, version) {
    // 尝鲜分支包和历史提交包均从 codeload 下载，不占用正式修复包缓存。
    const archive = new URL(url);
    if (!version || archive.href.includes('://codeload.github.com/')) return null;
    const key = new URL('https://bjtuca.invalid/update-archive.zip');
    key.searchParams.set('url', archive.href);
    key.searchParams.set('version', String(version || '').replace(/^v/i, ''));
    return key.href;
  }

  function normalizeFileConcurrency(value) {
    if (value === null || value === '') return null;
    const count = Number(value);
    return Number.isSafeInteger(count) && count > 0 ? count : null;
  }

  async function readFileConcurrency() {
    await ensureFileConcurrencyDefaults();
    const stored = await chrome.storage.local.get('updateFileConcurrency');
    return normalizeFileConcurrency(stored.updateFileConcurrency) ?? Infinity;
  }

  function ensureFileConcurrencyDefaults() {
    if (!fileConcurrencyDefaultsPromise) {
      const initialize = async () => {
        const stored = await chrome.storage.local.get('updateFileConcurrencyDefaultsVersion');
        if (stored.updateFileConcurrencyDefaultsVersion === 1) return;
        await chrome.storage.local.set({ updateFileConcurrency: null, updateFileConcurrencyDefaultsVersion: 1 });
      };
      fileConcurrencyDefaultsPromise = (global.navigator?.locks
        ? global.navigator.locks.request('bjtu-ca-file-concurrency-defaults', initialize)
        : initialize()).catch((error) => {
          fileConcurrencyDefaultsPromise = null;
          throw error;
        });
    }
    return fileConcurrencyDefaultsPromise;
  }

  async function resolveFileConcurrency(files, { autoConcurrency = false } = {}) {
    const configured = await readFileConcurrency();
    if (Number.isFinite(configured) || !autoConcurrency) return Math.min(configured,files.length);
    if (!files.length) return 0;
    const cpu = Number(global.navigator?.hardwareConcurrency) || 4;
    const memoryGiB = Number(global.navigator?.deviceMemory) || 4;
    const workerLimit = Math.min(files.length,16,Math.max(2,Math.floor(cpu * 2)));
    const mib = 1024 * 1024;
    const budget = Math.min(256,Math.max(32,memoryGiB * 16)) * mib;
    // Budget for the largest possible in-flight set, including decompression
    // copies and a per-writer allowance. A single oversized file still runs.
    const weights = files.map(file => {
      const size = Math.max(0,Number(file?.entry?.uncompressedSize ?? file?.size ?? 0) || 0);
      return size * 2 + mib;
    }).sort((a,b) => b - a);
    let concurrency = 0, used = 0;
    for (let index = 0; index < workerLimit; index++) {
      if (concurrency && used + weights[index] > budget) break;
      used += weights[index];
      concurrency++;
    }
    return concurrency;
  }

  function clearUpdaterProgressNotifications(stages, keepId = '') {
    const api = global.chrome?.notifications;
    if (!api?.getAll || !api.clear) return Promise.resolve();
    return new Promise(resolve => {
      try {
        api.getAll(notifications => {
          if (global.chrome?.runtime?.lastError || !notifications) return resolve();
          const prefixes = stages.map(stage => `bjtu-updater-${stage}-`);
          const ids = Object.keys(notifications).filter(id =>
            id !== keepId && prefixes.some(prefix => id.startsWith(prefix)));
          if (!ids.length) return resolve();
          let remaining = ids.length;
          const finish = () => { if (--remaining === 0) resolve(); };
          for (const id of ids) {
            try { api.clear(id, finish); } catch { finish(); }
          }
        });
      } catch {
        resolve();
      }
    });
  }

  function finishArchiveProgressWindow() {
    const payload = { event: 'finish' };
    const manager = global.BjtuUpdateProgressWindow;
    if (typeof manager?.update === 'function') {
      void manager.update(payload);
      return;
    }
    try {
      const result = global.chrome?.runtime?.sendMessage?.({
        type: 'BJTU_UPDATER_PROGRESS_WINDOW_UPDATE',
        payload
      });
      void result?.catch?.(() => {});
    } catch {}
  }

  async function closeArchiveProgressWindow() {
    const manager = global.BjtuUpdateProgressWindow;
    if (typeof manager?.close === 'function') {
      try {
        await manager.close();
        return;
      } catch {}
    }
    try {
      await global.chrome?.runtime?.sendMessage?.({
        type: 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE'
      });
    } catch {}
  }

  function createArchiveProgressWindowReporter(stage, total = 0) {
    const phase = stage === 'extract' ? 'extracting' : 'downloading';
    const token = typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `stage-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let lastSentAt = -Infinity;
    let pending = null;
    let timer = null;
    let finished = false;
    const send = (payload) => {
      const manager = global.BjtuUpdateProgressWindow;
      if (typeof manager?.update === 'function') {
        return manager.update(payload);
      }
      try {
        const result = global.chrome?.runtime?.sendMessage?.({
          type: 'BJTU_UPDATER_PROGRESS_WINDOW_UPDATE',
          payload
        });
        return result?.catch?.(() => {});
      } catch {}
    };
    const flush = () => {
      timer = null;
      if (finished || !pending) return;
      const next = pending;
      pending = null;
      lastSentAt = performance.now();
      send({ event: 'progress', phase, token, ...next });
    };
    const ready = send({ event: 'start', phase, token, total: Math.max(0, Number(total) || 0) });
    return {
      ready,
      report(done, size = 0, label = '') {
        if (finished) return;
        pending = {
          loaded: Math.max(0, Number(done) || 0),
          total: Math.max(0, Number(size) || 0),
          label: String(label || '')
        };
        if (timer) return;
        const delay = 100 - (performance.now() - lastSentAt);
        if (delay > 0) timer = setTimeout(flush, delay);
        else flush();
      },
      finish(success = true) {
        if (finished) return;
        finished = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (pending) {
          const next = pending;
          pending = null;
          send({ event: 'progress', phase, token, ...next });
        }
        send({ event: 'end', phase, token, success: success !== false });
      }
    };
  }

  const DEFAULT_PROGRESS_NOTIFICATION_SPECS = {
    download: {
      enabledKey: 'updaterDownloadProgressNotificationEnabled',
      modeKey: 'updaterDownloadProgressNotificationMode'
    },
    install: {
      enabledKey: 'updaterInstallProgressNotificationEnabled',
      modeKey: 'updaterInstallProgressNotificationMode'
    }
  };

  function resolveArchiveProgressNotificationSettings(stored, stage) {
    const shared = globalThis.BjtuUpdaterProgressOptions;
    if (typeof shared?.resolveSettings === 'function') return shared.resolveSettings(stored, stage);
    return { enabled: true, mode: 'window' };
  }

  async function readArchiveProgressNotificationSettings(stage) {
    const shared = globalThis.BjtuUpdaterProgressOptions;
    const specs = shared?.SPECS || DEFAULT_PROGRESS_NOTIFICATION_SPECS;
    const spec = specs[stage === 'download' ? 'download' : 'install'] || specs.download;
    try {
      const stored = await global.chrome?.storage?.local?.get?.([spec.enabledKey, spec.modeKey]);
      return resolveArchiveProgressNotificationSettings(stored, stage);
    } catch {
      return { enabled: true, mode: 'window' };
    }
  }

  // Scope notifications to actual transfers, not the lifetime of a dialog or a
  // persisted status. Concurrent tabs must not close each other's notifications.
  async function withArchiveProgress(stage, total, run, options = {}) {
    const settings = await readArchiveProgressNotificationSettings(stage);
    const reporter = settings.enabled && settings.mode === 'window' && options?.progressWindow !== false
      ? createArchiveProgressWindowReporter(stage, total)
      : null;
    const useSystemNotification = settings.mode === 'system' && settings.enabled === true;
    let failed = false;
    try {
      if (stage === 'extract' && reporter) await reporter.ready;
      if (useSystemNotification) {
        return await withArchiveProgressNotifications(stage, total, (report) => run((done, size = total, label = '') => {
          reporter?.report(done, size, label);
          report(done, size, label);
        }));
      }
      return await run((done, size = total, label = '') => {
        reporter?.report(done, size, label);
      });
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      reporter?.finish(!failed);
    }
  }

  async function withArchiveProgressNotifications(stage, total, run) {
    const api = global.chrome?.notifications;
    if (!api?.create || !api.clear) return run(() => {});
    const id = 'bjtu-updater-' + stage + '-' + crypto.randomUUID();
    const title = stage === 'download' ? '正在下载更新包' : '正在解压更新包';
    const format = bytes => bytes < 1024 ? bytes + ' B'
      : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(2) + ' MB';
    const payload = (done, size, label) => {
      if (!size) return {message: (stage === 'download' ? '已下载 ' : '已解压 ') + format(done)};
      const progress = Math.min(100, Math.floor(done * 100 / size));
      return {progress, message: [label, progress + '%', format(done) + ' / ' + format(size)].filter(Boolean).join(' · ')};
    };
    let closed = false;
    let pending;
    let last = -Infinity;
    let timer;
    let resendTimer;
    const warn = error => console.warn('[bjtu] update notification:', error);
    // Use callbacks: notification API promises are unavailable in some Chromium
    // builds, and a racing clear/create leaves the toast stuck on its first frame.
    const call = (method, ...args) => new Promise(resolve => {
      try {
        api[method](...args, result => {
          const error = global.chrome?.runtime?.lastError;
          resolve(error ? undefined : result);
        });
      } catch {
        resolve(undefined);
      }
    });
    const clear = async () => { await call('clear', id); };
    const update = async value => (await call('update', id, value)) === true;
    let created = false;
    const create = async value => { created = (await call('create', id, value)) !== undefined; };
    const options = {
      type: total ? 'progress' : 'basic', title, iconUrl: chrome.runtime.getURL('icons/128.png'),
      silent: true, requireInteraction: true, buttons: [{title: '不再显示进度'}]
    };
    // Windows may update the notification centre but leave the visible toast
    // showing its first frame. Re-send the toast three times per second there
    // while continuing to update the centre at the normal progress rate.
    const replace = /Windows/.test(global.navigator?.userAgent || '');
    const replacedStages = stage === 'extract' ? ['download'] : [];
    let latest = {...options, ...payload(0, total)};
    let writing;
    const stop = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(resendTimer);
      resendTimer = null;
      writing = (writing || Promise.resolve()).then(clear).catch(warn);
    };
    const onButton = (notificationId, buttonIndex) => {
      if (notificationId !== id || buttonIndex !== 0) return;
      stop();
    };
    api.onButtonClicked?.addListener?.(onButton);
    const hide = stop;
    global.addEventListener?.('pagehide', hide, {once:true});
    function scheduleResend() {
      if (!replace || resendTimer || closed) return;
      resendTimer = setTimeout(() => {
        resendTimer = null;
        writing = writing.then(async () => {
          if (closed) return;
          await clear();
          if (closed) return;
          await create(latest);
          scheduleResend();
        }).catch(warn);
      }, 300);
    }
    writing = (async () => {
      if (replacedStages.length) await clearUpdaterProgressNotifications(replacedStages, id);
      await create(latest);
      scheduleResend();
    })().catch(warn);
    function flush() {
      timer = null;
      last = performance.now();
      writing = writing.then(async () => {
        if (closed || !pending) return;
        latest = {...options, ...pending};
        pending = null;
        if (created && await update(latest)) return;
        if (!closed) {
          if (replace && created) await clear();
          if (!closed) await create(latest);
        }
      }).catch(warn);
    }
    function report(done, size = total, label = '') {
      if (closed) return;
      pending = payload(done, size, label);
      if (timer) return;
      const delay = 80 - (performance.now() - last);
      if (delay > 0) timer = setTimeout(flush, delay);
      else flush();
    }
    try {
      return await run(report);
    } finally {
      clearTimeout(timer);
      clearTimeout(resendTimer);
      closed = true;
      const clearing = clear();
      await writing;
      api.onButtonClicked?.removeListener?.(onButton);
      global.removeEventListener?.('pagehide', hide);
      await clearing;
      await clear();
    }
  }


  async function processFiles(files, operation, options = {}) {
    const concurrency = await resolveFileConcurrency(files,options);
    let next = 0;
    let failed = false;
    let failure;
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (!failed && next < files.length) {
        const file = files[next++];
        try {
          await operation(file);
        } catch (error) {
          if (!failed) {
            failed = true;
            failure = error;
          }
        }
      }
    }));
    if (failed) throw failure;
  }

  function applyReleaseVersionName(bytes, release) {
    if (!release || release.commit || !String(release.name || '').trim()) return bytes;
    const manifest = JSON.parse(new TextDecoder().decode(bytes));
    manifest.version_name = release.manifestVersionName || `${manifest.version} ${String(release.name).trim()}`;
    return new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  }

  async function readArchiveRelease(files, inflate, release) {
    const file = files.find(({ path }) => path === 'manifest.json');
    if (!file) throw new Error('更新包缺少 manifest.json');
    const manifest = JSON.parse(new TextDecoder().decode(await inflate(file.entry)));
    if (typeof manifest.version !== 'string' || !manifest.version.trim()) throw new Error('更新包缺少扩展版本号');
    const packaged = manifest.version.split('.').map(Number), advertised = String(release.version || '').split('.').map(Number);
    const difference = Array.from({length:Math.max(packaged.length,advertised.length)}, (_,i)=>(packaged[i] || 0)-(advertised[i] || 0)).find(value=>value!==0) || 0;
    if (!release.commit && release.version && difference < 0) {
      throw new Error(`更新包版本 ${manifest.version} 低于更新信息 ${release.version}，已停止安装，请等待下载源同步后重试`);
    }
    const name = manifest.version_name || manifest.version;
    return {
      ...release,
      version: manifest.version,
      manifestVersionName: release.version === manifest.version && release.name
        ? `${manifest.version} ${String(release.name).trim()}` : manifest.version_name || manifest.version,
      name: release.commit ? `${name} (${release.commit.slice(0, 7)})`
        : release.version === manifest.version ? release.name || name : name
    };
  }

  async function readArchive(url, version) {
    const key = archiveCacheKey(url, version);
    if (!key) return null;
    const cache = await caches.open('bjtu-ca-update-archive');
    const response = await cache.match(key);
    return response ? new Uint8Array(await response.arrayBuffer()) : null;
  }

  async function storeArchive(url, version, bytes) {
    const key = archiveCacheKey(url, version);
    if (!key) return;
    const cache = await caches.open('bjtu-ca-update-archive');
    await cache.put(key, new Response(bytes, { headers: {
      'Content-Type': 'application/zip'
    } }));
    for (const request of await cache.keys()) {
      if (request.url !== key) await cache.delete(request);
    }
  }

  async function clearInstallEntry(root,name) {
    if(name!=='modules')return removeEntry(root,name,{recursive:true});
    const modules=await root.getDirectoryHandle(name);
    for await(const [id] of modules.entries()){
      if(id==='api')await removeModuleDirectory(modules,id,[],{preserveUserScripts:true});
      else await removeEntry(modules,id,{recursive:true});
    }
  }

  async function removeModuleDirectory(modulesDirectory, id, sharedFiles = [], { preserveUserScripts = false } = {}) {
    if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error('无效模块目录');
    const prefix = `modules/${id}/`;
    const keep = new Set([...sharedFiles].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length)));
    if(id==='api'&&preserveUserScripts)keep.add('scripts');
    if (!keep.size) return removeEntry(modulesDirectory, id, {recursive:true});
    const directory = await modulesDirectory.getDirectoryHandle(id);
    async function clean(parent, relative = '') {
      for await (const [name, handle] of parent.entries()) {
        const path = relative + name;
        if (keep.has(path)) continue;
        if (handle.kind === 'directory' && [...keep].some(item => item.startsWith(path + '/'))) await clean(handle, path + '/');
        else await removeEntry(parent, name, {recursive:true});
      }
    }
    await clean(directory);
  }

  async function downloadArchive(urls, version, validate, progress, readError, progressWindow = true) {
    for (const url of urls) {
      const bytes = await readArchive(url, version);
      if (bytes) {
        try { return {url, bytes, value:await validate(bytes), cached:true}; }
        catch { /* A broken cache entry must not win. */ }
      }
    }
    const winner = await withArchiveProgress('download', 0, report =>
      global.BjtuUpdaterSources.raceDownloads(urls, {
        validate, readError, label:'更新包',
        onProgress(sample) {
          report(sample.loaded, sample.total);
          return progress(sample);
        }
      }), {progressWindow});
    await storeArchive(winner.url, version, winner.bytes);
    return winner;
  }

  async function hasModuleManifest(directory) {
    try { await directory.getFileHandle('module.json'); return true; }
    catch (error) { if (error.name === 'NotFoundError') return false; throw error; }
  }

  function manifestSignature(manifest) {
    const current = {...manifest};
    delete current.version;
    delete current.version_name;
    return JSON.stringify(current, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]])) : value);
  }

  // Compare before clearing/removing files. Never execute scripts from the archive.
  async function requiresReload(root, files, inflate, installed, selected, compared = false) {
    try {
      const paths = global.bjtuRuntimePaths?.() ?? await chrome.runtime.sendMessage({type:'BJTU_UPDATER_RUNTIME_PATHS'});
      if (!Array.isArray(paths) || !paths.length) return true;
      const incoming = new Map(files.map(item => [item.path,item.entry]));
      const prior = new Set(installed);
      if (prior.size !== selected.size || [...prior].some(id => !selected.has(id))) return true;
      const packaged = new Set([...incoming.keys()].flatMap(path => {
        const match = /^modules\/([^/]+)\/module\.json$/i.exec(path);
        return match ? [match[1].toLowerCase()] : [];
      }));
      if ([...prior].some(id => !packaged.has(id.toLowerCase()))) return true;
      const read = async path => {
        let dir = root;
        const parts = path.split('/');
        const name = parts.pop();
        for (const part of parts) dir = await dir.getDirectoryHandle(part);
        return (await dir.getFileHandle(name)).getFile();
      };
      const manifest = JSON.parse(await (await read('manifest.json')).text());
      const next = JSON.parse(new TextDecoder().decode(await inflate(incoming.get('manifest.json'))));
      if (!manifest.background?.service_worker || manifestSignature(manifest) !== manifestSignature(next)) return true;
      const runtime = new Set([manifest.background.service_worker, ...paths, 'core/module-registry.js']);
      for (const item of manifest.content_scripts || []) {
        for (const path of [...(item.js || []), ...(item.css || [])]) runtime.add(path);
      }
      for (const path of incoming.keys()) {
        if (/^(background\/|_locales\/)|^modules\/[^/]+\/(background\.js|module\.json)$/i.test(path)) runtime.add(path);
      }
      let changed = false;
      await processFiles([...runtime], async path => {
        if (changed || (compared && incoming.has(path))) return;
        let local;
        try { local = await read(path); }
        catch (error) {
          if (error.name === 'NotFoundError' && !incoming.has(path)) return;
          throw error;
        }
        if (!incoming.has(path) || !await fileMatchesBytes(local, await inflate(incoming.get(path)))) changed = true;
      }, {autoConcurrency:true});
      return changed;
    } catch (error) {
      console.warn('[bjtu] 无法确认更新是否需要重载，按重载处理', error);
      return true;
    }
  }

  global.BjtuUpdateFileSystem = {
    requiresReload, manifestSignature,
    downloadArchive, hasModuleManifest,
    withArchiveProgress,
    finishArchiveProgressWindow,
    closeArchiveProgressWindow,
    clearInstallEntry,
    removeModuleDirectory,
    applyReleaseVersionName,
    readArchiveRelease,
    processFiles,
    ensureFileConcurrencyDefaults,
    normalizeFileConcurrency,
    readFileConcurrency,
    readArchive,
    storeArchive,
    fileMatchesBytes,
    isInvalidStateError,
    retryInvalidState,
    withInstallLock,
    readDirectoryHandle,
    storeDirectoryHandle,
    writeFile,
    writeFileIfChanged: (root, relativePath, bytes, options) =>
      writeFile(root, relativePath, bytes, { ...options, skipUnchanged: true }),
    removeEntry
  };
})(globalThis);
