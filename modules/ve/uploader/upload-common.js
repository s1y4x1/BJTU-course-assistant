(function initVeUploadCommon(global) {
  'use strict';

  const extensions = Object.freeze([
    'ppt', 'pptx', 'doc', 'docx', 'pdf', 'txt', 'xls', 'xlsx',
    'jpg', 'jpeg', 'png', 'bmp', 'gif',
    'mp3', 'mp4', 'avi', 'wmv', 'mov', 'rmvb', 'flv', 'f4v',
    'rar', 'zip'
  ]);
  const extensionSet = new Set(extensions);
  const fileHashes = new WeakMap();
  const zippedFiles = new WeakMap();
  const crcTable = Uint32Array.from({length:256},(_,index) => {
    let value = index;
    for (let bit=0;bit<8;bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  function zipFile(file) {
    if (!zippedFiles.has(file)) zippedFiles.set(file, createZip(file).catch(error => {
      zippedFiles.delete(file); throw error;
    }));
    return zippedFiles.get(file);
  }
  function createZip(file) {
    const name = String(file.name || 'file').replace(/\\/g,'/').split('/').pop();
    return zipFiles([file], `${name.replace(/\.[^.]+$/,'') || name}.zip`);
  }

  async function zipFiles(files, zipName, onProgress = () => {}) {
    const localParts = [], centralParts = [];
    const total = files.reduce((sum,file) => sum + file.size, 0);
    if (total > 0xffffffff || files.length > 65535) throw new Error('文件过多或超出 ZIP 大小限制。');
    let offset = 0, centralSize = 0, processed = 0;
    for (const file of files) {
      const name = String(file.name || 'file').replace(/\\/g,'/').split('/').pop();
      const encodedName = new TextEncoder().encode(name);
      if (encodedName.length > 65535) throw new Error('文件名过长，无法压缩。');
      let crc = 0xffffffff;
      const input = file.stream().pipeThrough(new TransformStream({transform(chunk,controller) {
        for (const byte of chunk) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
        processed += chunk.length;
        onProgress(processed, total);
        controller.enqueue(chunk);
      }}));
      const compressed = await new Response(input.pipeThrough(new CompressionStream('deflate-raw'))).blob();
      if (compressed.size > 0xffffffff) throw new Error('压缩结果过大。');
      crc = (crc ^ 0xffffffff) >>> 0;
      const local = new Uint8Array(30 + encodedName.length), central = new Uint8Array(46 + encodedName.length);
      const lv = new DataView(local.buffer), cv = new DataView(central.buffer);
      lv.setUint32(0,0x04034b50,true); lv.setUint16(4,20,true); lv.setUint16(6,0x800,true); lv.setUint16(8,8,true);
      lv.setUint16(12,0x21,true); lv.setUint32(14,crc,true); lv.setUint32(18,compressed.size,true); lv.setUint32(22,file.size,true); lv.setUint16(26,encodedName.length,true); local.set(encodedName,30);
      cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,20,true); cv.setUint16(8,0x800,true); cv.setUint16(10,8,true);
      cv.setUint16(14,0x21,true); cv.setUint32(16,crc,true); cv.setUint32(20,compressed.size,true); cv.setUint32(24,file.size,true); cv.setUint16(28,encodedName.length,true); cv.setUint32(42,offset,true); central.set(encodedName,46);
      localParts.push(local, compressed); centralParts.push(central);
      offset += local.length + compressed.size; centralSize += central.length;
    }
    if (offset + centralSize + 22 > 0xffffffff) throw new Error('压缩结果过大。');
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0,0x06054b50,true); ev.setUint16(8,files.length,true); ev.setUint16(10,files.length,true);
    ev.setUint32(12,centralSize,true); ev.setUint32(16,offset,true);
    return new File([...localParts,...centralParts,end],zipName,{type:'application/zip',lastModified:0});
  }

  function fileHash(file) {
    if (!fileHashes.has(file)) {
      const pending = file.arrayBuffer()
        .then((buffer) => global.crypto.subtle.digest('SHA-256', buffer))
        .then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''))
        .catch((error) => {
          fileHashes.delete(file);
          throw error;
        });
      fileHashes.set(file, pending);
    }
    return fileHashes.get(file);
  }

  function fileExtension(file) {
    const name = String(file?.name || '').replace(/\\/g, '/').split('/').pop() || '';
    const index = name.lastIndexOf('.');
    return index > 0 && index < name.length - 1 ? name.slice(index + 1).toLowerCase() : '';
  }

  function confirmUnsupportedFiles(files) {
    const unsupported = Array.from(files || []).filter((file) => !extensionSet.has(fileExtension(file)));
    if (!unsupported.length) return true;
    const shownNames = unsupported.slice(0, 12).map((file) => `• ${String(file?.name || '(未命名文件)')}`);
    if (unsupported.length > shownNames.length) shownNames.push(`• 以及另外 ${unsupported.length - shownNames.length} 个文件`);
    return global.confirm([
      '以下文件的后缀不在智慧课程平台支持范围内：', '', ...shownNames, '',
      `支持的后缀：${extensions.join('、')}`, '',
      '平台可能拒绝或无法正常使用这些文件，是否仍继续上传？'
    ].join('\n'));
  }

  function uploadUrl(roleName, jsessionid = '') {
    const base = 'http://123.121.147.7:88/ve/back/rp/common/';
    if (!/教师|老师|助教/.test(String(roleName || ''))) return `${base}homeworkUpload.shtml?noteId=1`;
    return `${base}rpUpload.shtml${jsessionid ? `;jsessionid=${encodeURIComponent(jsessionid)}` : ''}`;
  }

  function fileListItem(item) {
    const visitName = String(item?.visitName || '').trim();
    if (!visitName) return null;
    const name = String(item?.fileName || '').trim();
    const index = name.lastIndexOf('.');
    const hasExtension = index > 0 && index < name.length - 1;
    const fileNameNoExt = hasExtension ? name.slice(0, index) : name;
    const fileExtName = hasExtension ? name.slice(index + 1) : '';
    return {
      fileNameNoExt: encodeURIComponent(fileNameNoExt),
      fileExtName,
      fileSize: String(Math.max(0, Number(item?.fileSize || 0) || 0)),
      visitName,
      pid: '',
      ftype: 'insert'
    };
  }

  function downloadUrl(visitName) {
    const path = String(visitName || '').trim().replace(/^W:\\Root\\?/i, '').replace(/\\/g, '/').replace(/^\/+/, '');
    return path ? `http://123.121.147.7:8081/${path}` : '';
  }

  const linkChecks = new Map();
  const expiredUrls = new Set();
  function isExpired(url) { return expiredUrls.has(url); }

  function checkUrl(url, { fresh = false } = {}) {
    if (!fresh && linkChecks.has(url)) return linkChecks.get(url);
    const pending = (async () => {
      await Promise.resolve(); // Register this check before even a synchronous fetch failure.
      let status = null;
      try {
        const response = await fetch(global.BjtuVeAddress?.replace(url) || url, {
          method: 'GET', cache: 'no-store', credentials: 'include', signal: AbortSignal.timeout(15000)
        });
        status = response.status;
        // Only the HTTP status is needed; do not buffer/download the file.
        void response.body?.cancel().catch(() => {});
      } catch { /* Network errors are not evidence that the file has expired. */ }
      if (linkChecks.get(url) !== pending) return status;
      if (status === 404) expiredUrls.add(url);
      else if (status >= 200 && status < 300) expiredUrls.delete(url);
      if (typeof global.CustomEvent === 'function' && global.dispatchEvent) {
        global.dispatchEvent(new CustomEvent('bjtu-ve-upload-checked', { detail: { url, status } }));
      }
      return status;
    })();
    linkChecks.set(url, pending);
    return pending;
  }

  function wasSubmitted(file, homeworkId) {
    if (!homeworkId) return false;
    const records = [file, ...(global.savedUploadedFiles || []).filter(entry => entry.visitName === file.visitName)];
    return records.some(entry => entry.submittedHomeworkIds?.includes(String(homeworkId)));
  }

  async function verifyAttachments(files, homeworkId) {
    const results = await Promise.all(files.map(async file => {
      const url = file.url || downloadUrl(file.visitName);
      return { file, status: await checkUrl(url, { fresh: true }) };
    }));
    const invalid = results.filter(item => item.status === 404);
    if (invalid.length) throw new Error(`附件已失效，请重新上传后再提交：${invalid.map(({file}) => {
      if (file.fileName) return file.fileName;
      try { return decodeURIComponent(file.fileNameNoExt || '') + (file.fileExtName ? '.' + file.fileExtName : ''); }
      catch { return file.visitName; }
    }).join('、')}`);
    if (results.some(item => !(item.status >= 200 && item.status < 300))) {
      throw new Error('无法确认作业附件是否有效，请检查网络后重试');
    }
    const saved = homeworkId ? (await chrome.storage.local.get('savedUploadedFiles')).savedUploadedFiles || [] : [];
    if (files.some(file => wasSubmitted(file, homeworkId)
      || saved.some(entry => entry.visitName === file.visitName && wasSubmitted(entry, homeworkId)))) {
      throw new Error('附件已用于提交该作业，请重新上传后再选择');
    }
  }

  async function clearSubmittedAttachments(files, homeworkId) {
    const submitted = new Set(files.map(file => file.visitName));
    if (homeworkId && submitted.size) {
      const update = records => {
        let changed = false;
        for (const record of records) {
          if (!submitted.has(record.visitName)) continue;
          const ids = record.submittedHomeworkIds ||= [];
          if (!ids.includes(String(homeworkId))) { ids.push(String(homeworkId)); changed = true; }
        }
        return changed;
      };
      update(Object.values(global.uploadedFileMetaById || {}));
      update(global.savedUploadedFiles || []);
      // Also runs for background/API submissions without an app document.
      const stored = await chrome.storage.local.get('savedUploadedFiles');
      if (update(stored.savedUploadedFiles || [])) {
        await chrome.storage.local.set({ savedUploadedFiles: stored.savedUploadedFiles });
      }
    }
    if (!global.document) return;
    let changed;
    for (const checkbox of document.querySelectorAll('.submit-file-check:checked')) {
      const meta = global.uploadedFileMetaById?.[checkbox.dataset.fileId];
      if (!meta?.visitName || !submitted.has(meta.visitName)) continue;
      checkbox.checked = false;
      changed = checkbox;
    }
    // Notify the shared selection UI once, after updating all matching rows.
    changed?.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function refreshAttachmentChoices(homeworkId) {
    for (const checkbox of document.querySelectorAll('.submit-file-check')) {
      const meta = global.uploadedFileMetaById?.[checkbox.dataset.fileId];
      if (!meta?.visitName) continue;
      const expired = isExpired(meta.url || downloadUrl(meta.visitName));
      const blocked = !expired && wasSubmitted(meta, homeworkId);
      checkbox.disabled = expired || blocked;
      if (checkbox.disabled) checkbox.checked = false;
      const caption = checkbox.closest('.upload-select-wrap')?.querySelector('.upload-select-caption');
      if (!caption || caption.dataset.submittedBlocked === String(blocked)) continue;
      caption.dataset.submittedBlocked = String(blocked);
      caption.replaceChildren();
      if (!blocked) { caption.textContent = '作为作业附件'; continue; }
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'btn'; button.textContent = '重新上传';
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        button.disabled = true;
        Promise.resolve(global.BjtuVeUploadApi.reuploadAttachment(meta))
          .catch(error => global.showToast(String(error?.message || error), 'warning', 3000))
          .finally(() => { button.disabled = false; });
      });
      caption.append(button);
    }
  }

  const uploadedSources = new WeakMap();
  function rememberUploadedSource(meta, file) { uploadedSources.set(meta, file); }
  async function reuploadAttachment(meta) {
    let file = uploadedSources.get(meta);
    if (!file) {
      const state = await localFileState(meta.sha256);
      if (state.status === 'permission' && await state.handle.requestPermission({mode:'read'}) !== 'granted') {
        throw new Error('未获得原文件读取权限，请重新选择文件');
      }
      file = await readLocalFile(meta.sha256);
    }
    if (!file) {
      const files = await pickLocalFiles();
      if (files === null) throw new Error('请通过文件上传重新选择原文件');
      return files;
    }
    const named = new File([file], meta.fileName || file.name, {type:file.type, lastModified:file.lastModified});
    inheritFileHandle(file, named);
    return [named];
  }

  // Persist only handles to original files, never File/Blob copies of their bytes.
  const fileHandles = new WeakMap();
  function rememberFileHandle(file, handle) {
    if (handle?.kind === 'file') fileHandles.set(file, handle);
    return file;
  }
  const inheritFileHandle = (source, file) => rememberFileHandle(file, fileHandles.get(source));
  function localSource(sha256, mode, action) {
    if (!/^[a-f0-9]{64}$/i.test(sha256 || '')) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('BJTUCA-FileSystem', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('handles');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction('handles', mode);
          const result = action(tx.objectStore('handles'), `ve-upload-source:${sha256.toLowerCase()}`);
          tx.oncomplete = () => { db.close(); resolve(result.result); };
          tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('本地文件存储失败')); };
        } catch (error) { db.close(); reject(error); }
      };
    });
  }
  const localFileState = async (sha256) => {
    const handle = await localSource(sha256, 'readonly', (store, key) => store.get(key));
    if (handle?.kind !== 'file' || typeof handle.getFile !== 'function') return { status: 'untracked' };
    try {
      if (handle.queryPermission && await handle.queryPermission({ mode: 'read' }) !== 'granted') {
        return { status: 'permission', handle };
      }
      await handle.getFile();
      return { status: 'available', handle };
    } catch (error) {
      return { status: ['NotAllowedError', 'SecurityError'].includes(error.name) ? 'permission' : 'missing', handle };
    }
  };
  const readLocalFile = async (sha256) => {
    const state = await localFileState(sha256);
    if (state.status !== 'available') return undefined;
    try { return rememberFileHandle(await state.handle.getFile(), state.handle); }
    catch { return undefined; }
  };
  const hasLocalFile = (sha256) => readLocalFile(sha256).then(Boolean);
  const saveLocalFile = async (sha256, file) => {
    const handle = fileHandles.get(file);
    if (handle) await localSource(sha256, 'readwrite', (store, key) => store.put(handle, key));
    return hasLocalFile(sha256);
  };
  const deleteLocalFile = (sha256) => localSource(sha256, 'readwrite', (store, key) => store.delete(key));

  async function pickLocalFiles() {
    if (typeof global.showOpenFilePicker !== 'function') return null;
    let handles;
    try { handles = await global.showOpenFilePicker({ multiple: true }); }
    catch (error) {
      if (error.name === 'AbortError') return [];
      if (error.name === 'SecurityError' || error.name === 'NotAllowedError') return null;
      throw error;
    }
    return Promise.all(handles.map(async handle => rememberFileHandle(await handle.getFile(), handle)));
  }

  async function droppedFiles(data, fallback) {
    const originalFiles = Array.from(data?.files || []);
    // Obtain promises during the drop event, before its DataTransfer is protected.
    const pending = Array.from(data?.items || []).filter(item => item.kind === 'file')
      .map(item => item.getAsFileSystemHandle?.().catch(() => null));
    const files = fallback ? await fallback(data) : originalFiles;
    const handles = await Promise.all(pending);
    return Promise.all(files.map(async file => {
      const matches = handles.filter(handle => handle?.kind === 'file' && handle.name === file.name);
      if (matches.length === 1) return rememberFileHandle(file, matches[0]);
      const parts = String(file.webkitRelativePath || file.name).replace(/\\/g, '/').split('/');
      const roots = handles.filter(handle => handle?.kind === 'directory' && handle.name === parts[0]);
      if (roots.length !== 1 || parts.length < 2) return file;
      try {
        let directory = roots[0];
        for (const part of parts.slice(1, -1)) directory = await directory.getDirectoryHandle(part);
        return rememberFileHandle(file, await directory.getFileHandle(parts.at(-1)));
      } catch { return file; }
    }));
  }

  function clipboardFiles(data) {
    if (global.BjtuClipboardFiles) return global.BjtuClipboardFiles.clipboardFiles(data);
    const files = Array.from(data?.files || []);
    if (files.length) return files;
    return Array.from(data?.items || [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile()).filter(Boolean);
  }

  async function readClipboardFiles() {
    if (!global.BjtuClipboardFiles?.read) throw new Error('剪贴板读取组件未加载。');
    return global.BjtuClipboardFiles.read();
  }

  global.BjtuVeUploadCommon = Object.freeze({
    extensions,
    accept: extensions.map((extension) => `.${extension}`).join(','),
    fileExtension,
    fileHash,
    zipFile,
    zipFiles,
    confirmUnsupportedFiles,
    uploadUrl,
    fileListItem,
    downloadUrl,
    checkUrl, isExpired, verifyAttachments, clearSubmittedAttachments, wasSubmitted,
    refreshAttachmentChoices, rememberUploadedSource, reuploadAttachment,
    saveLocalFile, hasLocalFile, readLocalFile, deleteLocalFile, localFileState,
    rememberFileHandle, inheritFileHandle, pickLocalFiles, droppedFiles,
    clipboardFiles,
    readClipboardFiles
  });
})(globalThis);
