(function initBjtuHtmlViewerClient(global) {
  'use strict';

  function viewerUrl() {
    return chrome.runtime.getURL('core/html-viewer.html');
  }

  function createToken() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function createSession() {
    const target = global.open(viewerUrl(), '_blank');
    if (!target) throw new Error('无法打开新窗口，请允许弹出窗口后重试');
    let ready = false;
    let pending = null;
    let sent = false;
    let closed = false;
    const timer = setTimeout(cleanup, 30000);

    function cleanup() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      global.removeEventListener('message', onMessage);
    }

    function send(message) {
      try {
        target.postMessage(message, '*');
      } catch {}
    }

    function flush() {
      if (!ready || !pending || sent) return;
      sent = true;
      if (pending.error) {
        send({ type: 'bjtu-html-open-error', message: pending.error });
      } else {
        send({
          type: 'bjtu-html-open-init',
          html: pending.html,
          title: pending.title,
          token: pending.token
        });
      }
      cleanup();
    }

    function onMessage(event) {
      if (event.source !== target || event.origin !== global.location.origin) return;
      if (event.data?.type !== 'bjtu-html-open-ready') return;
      ready = true;
      flush();
    }

    global.addEventListener('message', onMessage);

    return {
      window: target,
      deliver(html, title = '') {
        pending = {
          html: String(html ?? ''),
          title: String(title || ''),
          token: createToken()
        };
        sent = false;
        flush();
      },
      fail(message) {
        pending = { error: String(message || '无法打开 HTML 文件') };
        sent = false;
        flush();
      }
    };
  }

  function openDocument(html, title = '') {
    const session = createSession();
    session.deliver(html, title);
    return session.window;
  }

  async function openDocumentAsync(loader) {
    const session = createSession();
    try {
      const result = await loader();
      session.deliver(result?.html ?? '', result?.title ?? '');
      return session.window;
    } catch (error) {
      session.fail(String(error?.message || error));
      throw error;
    }
  }

  global.BjtuHtmlViewer = Object.freeze({
    open: openDocument,
    openAsync: openDocumentAsync
  });
})(globalThis);
