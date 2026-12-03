(function initBjtuAssetStore(global) {
  'use strict';

  // Callers retain database names, download ownership, and their original error labels.
  function create({ storageLabel = '验证码识别模型', downloadLabel = '验证码识别资源' } = {}) {
    async function openDatabase(name, storeName) {
      await global.__bjtuDatabaseMigrationReady;
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(storeName)) {
            request.result.createObjectStore(storeName);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error(`无法打开验证码资源数据库：${name}`));
      });
    }

    async function readStoreValue(databaseName, storeName, key) {
      const db = await openDatabase(databaseName, storeName);
      try {
        return await new Promise((resolve, reject) => {
          const transaction = db.transaction(storeName, 'readonly');
          const request = transaction.objectStore(storeName).get(key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error || new Error(`无法读取${storageLabel}`));
        });
      } finally {
        db.close();
      }
    }

    async function writeStoreValue(databaseName, storeName, key, value) {
      const db = await openDatabase(databaseName, storeName);
      try {
        await new Promise((resolve, reject) => {
          const transaction = db.transaction(storeName, 'readwrite');
          transaction.objectStore(storeName).put(value, key);
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error || new Error(`无法保存${storageLabel}`));
          transaction.onabort = () => reject(transaction.error || new Error(`保存${storageLabel}已中止`));
        });
      } finally {
        db.close();
      }
    }

    async function deleteStoreValue(databaseName, storeName, key) {
      const db = await openDatabase(databaseName, storeName);
      try {
        await new Promise((resolve, reject) => {
          const transaction = db.transaction(storeName, 'readwrite');
          transaction.objectStore(storeName).delete(key);
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error || new Error(`无法卸载${storageLabel}`));
          transaction.onabort = () => reject(transaction.error || new Error(`卸载${storageLabel}已中止`));
        });
      } finally {
        db.close();
      }
    }

    function deleteIndexedDatabase(databaseName) {
      return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(databaseName);
        request.onsuccess = () => resolve(true);
        request.onerror = () => reject(request.error || new Error(`无法删除数据库 ${databaseName}`));
        request.onblocked = () => reject(new Error(`数据库 ${databaseName} 正在使用，暂时无法删除`));
      });
    }

    async function fetchBytes(url, onProgress, { signal = null, expectedSize = 0 } = {}) {
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        headers: { Accept: 'application/octet-stream,*/*' },
        signal
      });
      if (!response.ok) throw new Error(`${downloadLabel}下载失败（HTTP ${response.status}）`);
      const responseSize = Math.max(0, Number(response.headers.get('content-length') || 0));
      const total = Math.max(responseSize, Number(expectedSize) || 0);
      if (!response.body?.getReader) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        onProgress?.({ loaded: bytes.byteLength, total: total || bytes.byteLength });
        return bytes;
      }
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.byteLength) continue;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.({ loaded, total });
      }
      const bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return bytes;
    }

    async function sha256Hex(bytes) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      );
      return [...new Uint8Array(digest)]
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    }

    async function validateAsset(bytes, definition, label) {
      if (bytes.byteLength !== definition.size) {
        throw new Error(`${label}大小不符（应为 ${definition.size} 字节，实际为 ${bytes.byteLength} 字节）`);
      }
      if (await sha256Hex(bytes) !== definition.sha256) {
        throw new Error(`${label}完整性校验失败`);
      }
    }

    return Object.freeze({ openDatabase, readStoreValue, writeStoreValue, deleteStoreValue, deleteIndexedDatabase, fetchBytes, sha256Hex, validateAsset });
  }

  global.BjtuAssetStore = Object.freeze({ create });
})(globalThis);
