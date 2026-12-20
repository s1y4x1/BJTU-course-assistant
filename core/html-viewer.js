(function initHtmlViewerPage() {
  'use strict';

  const params = new URLSearchParams(location.search);
  const requestedFile = params.get('file');
  const fromOpener = requestedFile === null && Boolean(window.opener) && window.opener !== window;
  const status = document.getElementById('html-viewer-status');
  const frame = document.createElement('iframe');
  frame.id = 'html-viewer-frame';
  frame.title = 'HTML 内容';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups allow-downloads');

  let viewerReady = false;
  let pending = null;
  let sent = null;
  const viewerBaseUrl = new URL('.', location.href);

  function extensionResourceUrl(path) {
    return new URL(path, viewerBaseUrl).href;
  }

  function showError(message) {
    if (status) {
      status.hidden = false;
      status.textContent = String(message || '无法打开此 HTML 文件');
    }
    frame.hidden = true;
  }

  function sendPending() {
    if (!viewerReady || !pending || sent === pending) return;
    sent = pending;
    try {
      frame.contentWindow?.postMessage({
        type: pending.error ? 'bjtu-html-viewer-error' : 'bjtu-html-viewer-init',
        html: pending.html,
        token: pending.token,
        measure: false,
        message: pending.error || ''
      }, '*');
    } catch {}
  }

  function setContent(html, title = '', token = '') {
    pending = { html: typeof html === 'string' ? html : '', title: String(title || ''), token: String(token || '') };
    sent = null;
    if (pending.title) document.title = pending.title;
    if (status) status.hidden = true;
    frame.hidden = false;
    sendPending();
  }

  function normalizeDownloadPath(raw) {
    const path = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = path.split('/');
    if (parts.length < 2 || parts[0] !== 'downloads') {
      throw new Error('只能打开 downloads/ 目录中的 HTML 文件');
    }
    for (const part of parts) {
      if (!part || part === '.' || part === '..' || part.includes('\0')) {
        throw new Error('HTML 文件路径无效');
      }
    }
    if (!/\.(?:html?|xhtml)$/i.test(parts.at(-1))) {
      throw new Error('只能打开 HTML 文件');
    }
    return parts.join('/');
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (event.source === frame.contentWindow && data.type === 'bjtu-html-viewer-ready') {
      viewerReady = true;
      sendPending();
      return;
    }
    if (!fromOpener || event.source !== window.opener || event.origin !== location.origin) return;
    if (data.type === 'bjtu-html-open-init') {
      setContent(data.html, data.title, data.token);
    } else if (data.type === 'bjtu-html-open-error') {
      showError(data.message);
    }
  });

  document.body.append(frame);
  frame.src = extensionResourceUrl('sandbox/html-viewer.html');

  if (requestedFile !== null) {
    void (async () => {
      try {
        const path = normalizeDownloadPath(requestedFile);
        const url = extensionResourceUrl(`../${path.split('/').map(encodeURIComponent).join('/')}`);
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error(`读取 HTML 文件失败（${response.status}）`);
        const html = await response.text();
        const filename = path.split('/').pop() || 'HTML';
        setContent(html, filename, '');
      } catch (error) {
        showError(String(error?.message || error));
      }
    })();
  } else if (fromOpener) {
    try {
      window.opener.postMessage({ type: 'bjtu-html-open-ready' }, location.origin);
    } catch {}
  } else {
    showError('未指定要打开的 HTML 文件');
  }
})();
