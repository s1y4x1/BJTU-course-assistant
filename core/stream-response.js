(function initBjtuStreamResponse(global) {
  'use strict';

  // Only buffers complete downloads. SSE, streamed HTML and file-to-disk pipes
  // retain their own incremental consumers rather than accumulating everything.
  async function readResponse(response, {
    type = 'bytes', encoding = 'utf-8', onProgress, signal,
    expectedSize = 0, total = null, maxBytes = Infinity,
    fallbackActualSize = true, sizeLimitMessage = '响应超过大小限制'
  } = {}) {
    const checkAbort = () => {
      if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
    };
    const checkSize = (size) => {
      if (size > maxBytes) throw new Error(sizeLimitMessage);
    };
    const declared = Math.max(0, Number(response.headers?.get('content-length')) || 0);
    const expected = total === null ? Math.max(declared, Number(expectedSize) || 0) : Math.max(0, Number(total) || 0);
    const reader = response.body?.getReader?.();
    let completed = false;
    let failure;
    const abort = () => { void Promise.resolve(reader?.cancel?.(signal.reason)).catch(() => {}); };
    try {
      checkAbort();
      signal?.addEventListener('abort', abort, { once: true });
      let bytes;
      if (!reader) {
        bytes = new Uint8Array(await response.arrayBuffer());
        checkAbort();
        checkSize(bytes.byteLength);
        await onProgress?.({ loaded: bytes.byteLength, total: expected || (fallbackActualSize ? bytes.byteLength : 0) });
      } else {
        const chunks = [];
        let loaded = 0;
        while (true) {
          const { done, value } = await reader.read();
          checkAbort();
          if (done) break;
          if (!value?.byteLength) continue;
          loaded += value.byteLength;
          checkSize(loaded);
          chunks.push(value);
          await onProgress?.({ loaded, total: expected });
        }
        bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      }
      checkAbort();
      completed = true;
      return type === 'text' ? new TextDecoder(encoding).decode(bytes) : bytes;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (reader) {
        if (!completed) { try { await reader.cancel?.(failure); } catch {} }
        reader.releaseLock?.();
      }
    }
  }

  global.BjtuStreamResponse = Object.freeze({ readResponse });
})(globalThis);
