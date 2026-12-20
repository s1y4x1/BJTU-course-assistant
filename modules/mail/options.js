(function initMailOptionsModule(global) {
  'use strict';
  const functionalPage = !!document.querySelector('[data-module-page="mail"]');

  const DEFAULT_INTERVAL_MINUTES = 10;
  const MAX_INTERVAL_MINUTES = 525600;
  const DEFAULT_LIST_LIMIT = 10;
  const ENABLED_KEY = 'mailMonitorEnabled';
  const INTERVAL_KEY = 'mailMonitorIntervalMinutes';
  const LIST_LIMIT_KEY = 'mailListLimit';
  const FULLSCREEN_BUTTON_KEY = 'mailFullscreenButtonEnabled';
  const FULLSCREEN_BUTTON_ICON_KEY = 'mailFullscreenButtonIcon';
  const MARK_READ_KEY = 'mailMarkReadOnPreview';
  const LIST_LIMIT_INPUT_ID = 'mailListLimit';
  const STATUS_KEY = 'mailMonitorStatus';

  let initialized = false;
  let setMessage = () => {};
  let mailPreviewRequestId = 0;
  let activeMailPreviewCell = null;
  let mailPreviewController = null;
  let markReadOnPreview = true;

  const element = (id) => document.getElementById(id);
  const send = (type, payload) => chrome.runtime.sendMessage({ type, payload })
    .catch((error) => ({ ok: false, message: String(error?.message || error) }));

  function normalizeMinutes(value, fallback) {
    const minutes = Math.round(Number(value));
    return Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_INTERVAL_MINUTES
      ? minutes
      : fallback;
  }

  function intervalParts(value, fallback) {
    const minutes = normalizeMinutes(value, fallback);
    for (const unit of [1440, 60]) {
      if (minutes % unit === 0) return { value: minutes / unit, unit };
    }
    return { value: minutes, unit: 1 };
  }

  function setIntervalEditor(value, fallback) {
    const parts = intervalParts(value, fallback);
    const input = element('mailMonitorIntervalValue');
    const select = element('mailMonitorIntervalUnit');
    if (input instanceof HTMLInputElement) input.value = String(parts.value);
    if (select instanceof HTMLSelectElement) select.value = String(parts.unit);
  }

  function readIntervalEditor() {
    const value = Number(element('mailMonitorIntervalValue')?.value);
    const unit = Number(element('mailMonitorIntervalUnit')?.value || 1);
    return normalizeMinutes(value * unit, DEFAULT_INTERVAL_MINUTES);
  }

  function renderPushState(value) {
    const target = element('mailPushState');
    if (!target) return;
    const text = String(value || '');
    target.textContent = text;
    target.classList.toggle('connected', text === '已连接');
  }

  function updateDisabledState() {
    const fullscreenButtonEnabled = element(FULLSCREEN_BUTTON_KEY)?.checked === true;
    const fullscreenButtonIconOption = element('mailFullscreenButtonIconOption');
    fullscreenButtonIconOption?.classList.toggle('is-disabled', !fullscreenButtonEnabled);
    const fullscreenButtonIcon = element(FULLSCREEN_BUTTON_ICON_KEY);
    if (fullscreenButtonIcon instanceof HTMLSelectElement) fullscreenButtonIcon.disabled = !fullscreenButtonEnabled;
    const enabled = element(ENABLED_KEY)?.checked === true;
    const editor = element('mailMonitorIntervalEditor');
    const mode = element('mailMonitorMode');
    if (mode) mode.disabled = !enabled;
    const push = enabled && mode?.value === 'push';
    if (element('mailPushState')) element('mailPushState').hidden = !push;
    editor?.classList.toggle('is-disabled', !enabled || push);
    editor?.querySelectorAll('input,select').forEach((control) => { control.disabled = !enabled || push; });
  }

  function renderCheckedAt(target, value) {
    if (!(target instanceof HTMLTimeElement)) return;
    const date = new Date(Number(value || 0));
    BjtuDateTime.set(target, Number.isNaN(date.getTime()) || !Number(value) ? '' : date);
  }

  function renderSummary({ total = null, unreadCount = null, checkedAt = 0 } = {}) {
    if (!functionalPage) return;
    renderCheckedAt(element('mailCheckedAt'), checkedAt);
    const parts = [];
    if (Number.isFinite(Number(total))) parts.push(`共 ${Number(total)} 封`);
    if (Number.isFinite(Number(unreadCount))) parts.push(`未读 ${Number(unreadCount)} 封`);
    element('mailCount').textContent = parts.length ? parts.join('，') : '';
  }

  function renderError(message) {
    const target = element('mailStatus');
    if (!(target instanceof HTMLElement)) return;
    target.classList.add('error');
    target.style.display = 'block';
    target.textContent = String(message || '');
  }

  function clearError() {
    const target = element('mailStatus');
    if (!(target instanceof HTMLElement)) return;
    target.classList.remove('error');
    target.style.display = 'none';
    target.textContent = '';
  }

  function renderStatus(status) {
    if (!status) {
      renderSummary({});
      return;
    }
    if (status.status === 'error') {
      renderError(`邮件检查失败：${status.error || '未知错误'}`);
      return;
    }
    if (status.status === 'ok' || status.status === 'complete') {
      renderSummary(status);
      if (!element('mailTableBody')?.childElementCount) renderError('暂无邮件数据');
      else clearError();
    }
  }

  function appendCell(row, className, text) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = String(text ?? '');
    row.appendChild(td);
    return td;
  }

  function ensureMailPreviewCard() {
    let card = document.getElementById('mailMessagePreviewCard');
    if (card instanceof HTMLElement) return card;
    card = document.createElement('div');
    card.id = 'mailMessagePreviewCard';
    card.className = 'mail-message-preview-card';
    card.hidden = true;
    card.innerHTML = `
      <div class="mail-message-preview-loading"><span class="options-page-spinner"></span><span>正在读取邮件正文…</span></div>
      <div class="mail-message-preview-error" hidden></div>
      <div class="mail-message-preview-attachments" hidden>
        <strong>附件</strong>
        <div class="mail-message-preview-attachment-list"></div>
      </div>
      <iframe class="mail-message-preview-frame" title="邮件正文" sandbox="allow-same-origin" referrerpolicy="no-referrer" hidden></iframe>
    `;
    const frame = card.querySelector('.mail-message-preview-frame');
    frame.addEventListener('load', () => {
      if (frame.hasAttribute('srcdoc')) bindMailPreviewLinks(frame.contentDocument);
    });
    card.addEventListener('mouseleave', hideMailPreviewWhenOutside);
    document.body.appendChild(card);
    return card;
  }

  function hideMailPreview() {
    mailPreviewController?.abort();
    mailPreviewController = null;
    activeMailPreviewCell = null;
    mailPreviewRequestId += 1;
    const card = document.getElementById('mailMessagePreviewCard');
    if (card instanceof HTMLElement) {
      card.hidden = true;
      const frame = card.querySelector('.mail-message-preview-frame');
      frame.hidden = true;
      frame.removeAttribute('src');
      frame.removeAttribute('srcdoc');
    }
  }

  function hideMailPreviewWhenOutside(event) {
    if (!activeMailPreviewCell) return;
    if (event.currentTarget instanceof HTMLElement && event.currentTarget.classList.contains('mail-summary-preview-target')
        && event.currentTarget !== activeMailPreviewCell) return;
    const card = document.getElementById('mailMessagePreviewCard');
    if (card?.contains(event.relatedTarget) || activeMailPreviewCell.contains(event.relatedTarget)) return;
    if (event.type !== 'blur' && card && !card.hidden) {
      const anchor = activeMailPreviewCell.getBoundingClientRect();
      const preview = card.getBoundingClientRect();
      const inside = (rect) => event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
      // 保留通往浮窗的窄通道，不再通过延迟关闭来允许鼠标跨越间隙。
      const gap = preview.left >= anchor.right ? { left: anchor.right, right: preview.left }
        : anchor.left >= preview.right ? { left: preview.right, right: anchor.left } : null;
      if (inside(anchor) || inside(preview) || (gap && inside({ ...gap,
        top: Math.min(anchor.top, preview.top), bottom: Math.max(anchor.bottom, preview.bottom) }))) return;
    }
    hideMailPreview();
  }
  document.addEventListener('mousemove', hideMailPreviewWhenOutside);

  function positionMailPreview(cell) {
    const card = ensureMailPreviewCard();
    if (!(cell instanceof HTMLElement) || card.hidden) return;
    const margin = 8;
    const gap = 8;
    const anchor = cell.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const rightSpace = window.innerWidth - anchor.right - margin;
    const leftSpace = anchor.left - margin;
    let left;
    if (rightSpace >= cardRect.width + gap) left = anchor.right + gap;
    else if (leftSpace >= cardRect.width + gap) left = anchor.left - cardRect.width - gap;
    else left = Math.max(margin, (window.innerWidth - cardRect.width) / 2);
    let top = anchor.top;
    if (top + cardRect.height > window.innerHeight - margin) top = window.innerHeight - cardRect.height - margin;
    card.style.left = `${Math.max(margin, left)}px`;
    card.style.top = `${Math.max(margin, top)}px`;
  }

  async function downloadMailUrl(url) {
    const result = await send('MAIL_DOWNLOAD_AUTHENTICATED_URL', { url: String(url || '') });
    setMessage(result?.ok ? '已开始下载邮件附件' : `邮件附件下载失败：${result?.message || '未知错误'}`, result?.ok === true);
    return result;
  }

  function buildMailPreviewDocument(content) {
    const parsed = new DOMParser().parseFromString(content, 'text/html');
    parsed.querySelectorAll('script, object, embed, iframe, frame, base, meta[http-equiv="refresh" i]').forEach((node) => node.remove());
    const base = parsed.createElement('base');
    base.href = 'https://mail.bjtu.edu.cn/';
    const policy = parsed.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; base-uri https://mail.bjtu.edu.cn; img-src https: http: data:; style-src 'unsafe-inline'; font-src https: data:";
    const style = parsed.createElement('style');
    style.textContent = 'html,body{margin:0;padding:8px;box-sizing:border-box;overflow-wrap:anywhere;color:#111827;background:#fff;font:13px/1.6 system-ui,sans-serif}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}';
    parsed.querySelectorAll('a[href]').forEach((anchor) => {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    });
    parsed.head.prepend(policy, base, style);
    return `<!doctype html>${parsed.documentElement.outerHTML}`;
  }

  function bindMailPreviewLinks(frameDocument) {
    frameDocument?.addEventListener('click', (event) => {
      const anchor = event.target.closest?.('a[href]');
      if (!anchor) return;
      let target;
      try { target = new URL(anchor.getAttribute('href'), 'https://mail.bjtu.edu.cn/'); } catch { return; }
      if (target.protocol === 'https:' && target.hostname === 'mail.bjtu.edu.cn' && target.pathname.startsWith('/coremail/')) {
        event.preventDefault();
        void downloadMailUrl(target.href);
      }
    });
  }

  async function fetchLegacyMailContent(mid, signal) {
    const response = await fetch('https://mail.bjtu.edu.cn/coremail/XT/jsp/readMessage.jsp', {
      method: 'POST', credentials: 'include', cache: 'default', signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams({ mid }).toString()
    });
    if (!response.ok) throw new Error(`邮件正文接口 HTTP ${response.status}`);
    const data = await response.json();
    if (data?.code !== 'S_OK') throw new Error(`邮件正文接口 ${data?.code || '无响应码'}${data?.message ? ` ${data.message}` : ''}`);
    const content = data?.var?.mail?.mainPartData?.content;
    if (typeof content !== 'string') throw new Error('邮件正文响应中没有 var.mail.mainPartData.content');
    return content;
  }

  function buildMailAttachmentUrl(mid, part) {
    const params = new URLSearchParams({ part: String(part || ''), mid: String(mid || ''), mode: 'download' });
    return `https://mail.bjtu.edu.cn/coremail/mbox-data?${params.toString()}`;
  }

  function renderMailPreviewAttachments(card, mid, attachments) {
    const container = card.querySelector('.mail-message-preview-attachments');
    const list = card.querySelector('.mail-message-preview-attachment-list');
    if (!(container instanceof HTMLElement) || !(list instanceof HTMLElement)) return;
    list.replaceChildren();
    const items = Array.isArray(attachments) ? attachments : [];
    items.forEach((attachment) => {
      const row = document.createElement('div');
      row.className = 'mail-message-preview-attachment';
      const button = document.createElement('button');
      button.className = 'mail-message-preview-attachment-download';
      button.type = 'button';
      button.textContent = String(attachment?.filename || '未命名附件');
      button.title = '下载附件';
      button.addEventListener('click', () => {
        void downloadMailUrl(buildMailAttachmentUrl(mid, attachment?.id));
      });
      const bytes = Math.max(0, Number(attachment?.estimateSize) || Number(attachment?.contentLength) || 0);
      const size = document.createElement('span');
      size.className = 'mail-message-preview-attachment-size file-size-emphasis';
      size.dataset.fileSizeBytes = String(bytes);
      size.textContent = globalThis.BjtuFileSizeEmphasis?.formatBytes?.(bytes) || `${bytes} B`;
      row.append(button, size);
      list.appendChild(row);
    });
    container.hidden = items.length === 0;
    globalThis.BjtuFileSizeEmphasis?.refresh?.(container);
  }

  async function showMailPreview(cell, row, { showAttachments = false, showContent = true } = {}) {
    if (!(cell instanceof HTMLElement)) return;
    mailPreviewController?.abort();
    mailPreviewController = null;
    activeMailPreviewCell = cell;
    const requestId = ++mailPreviewRequestId;
    const card = ensureMailPreviewCard();
    const loading = card.querySelector('.mail-message-preview-loading');
    const loadingText = loading?.querySelector('span:last-child');
    const error = card.querySelector('.mail-message-preview-error');
    const frame = card.querySelector('.mail-message-preview-frame');
    renderMailPreviewAttachments(card, '', []);
    if (loading instanceof HTMLElement) loading.hidden = false;
    if (loadingText instanceof HTMLElement) {
      loadingText.textContent = showContent ? '正在读取邮件正文…' : '正在读取邮件附件…';
    }
    if (error instanceof HTMLElement) {
      error.hidden = true;
      error.textContent = '';
    }
    if (frame instanceof HTMLIFrameElement) {
      frame.hidden = true;
      frame.removeAttribute('src');
      frame.removeAttribute('srcdoc');
    }
    card.hidden = false;
    positionMailPreview(cell);

    if (showContent && frame instanceof HTMLIFrameElement) {
      const url = new URL('https://mail.bjtu.edu.cn/coremail/mbox-data/content.htm');
      url.search = new URLSearchParams({ part: '2', mid: row.id }).toString();
      const controller = new AbortController();
      mailPreviewController = controller;
      let previewDocument;
      const showLegacyContent = async () => {
        const content = await fetchLegacyMailContent(row.id, controller.signal);
        row.read = true;
        const messageRow = cell.closest('.mail-row');
        messageRow?.classList.remove('mail-row-unread');
        const subject = messageRow?.querySelector('.mail-subject');
        if (subject?.firstChild?.nodeType === Node.TEXT_NODE) subject.firstChild.textContent = row.subject || '(无主题)';
        if (controller.signal.aborted || requestId !== mailPreviewRequestId) return;
        previewDocument?.close();
        previewDocument = null;
        frame.srcdoc = buildMailPreviewDocument(content);
        frame.hidden = false;
        positionMailPreview(cell);
      };
      try {
        if (markReadOnPreview) { await showLegacyContent(); return; }
        const response = await fetch(url, { credentials: 'include', cache: 'default', signal: controller.signal });
        if (response.status === 500) {
          await response.body?.cancel();
          await showLegacyContent();
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (controller.signal.aborted || requestId !== mailPreviewRequestId) return;
        const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(response.headers.get('content-type') || '')?.[1] || 'utf-8';
        const decoder = new TextDecoder(charset);
        previewDocument = frame.contentDocument;
        previewDocument.open();
        previewDocument.write('<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri https://mail.bjtu.edu.cn; img-src https: http: data:; style-src \'unsafe-inline\'; font-src https: data:"><base href="https://mail.bjtu.edu.cn/"><style>html,body{margin:0;padding:8px;overflow-wrap:anywhere;color:#111827;background:#fff;font:13px/1.6 system-ui,sans-serif}img{max-width:100%;height:auto}pre{white-space:pre-wrap}</style></head><body>');
        bindMailPreviewLinks(previewDocument);
        frame.hidden = false;
        positionMailPreview(cell);
        const reader = response.body.getReader();
        let contentTail = '';
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (controller.signal.aborted || requestId !== mailPreviewRequestId) return;
            const chunk = decoder.decode(value, { stream: !done });
            // 含 CID 引用时恢复旧接口正文，沿用原有图片地址和渲染方式。
            if (/cid:/i.test(contentTail + chunk)) {
              await reader.cancel();
              await showLegacyContent();
              return;
            }
            contentTail = (contentTail + chunk).slice(-3);
            previewDocument.write(chunk);
            if (done) break;
          }
        } finally {
          reader.releaseLock();
        }
      } catch (failure) {
        if (!controller.signal.aborted && requestId === mailPreviewRequestId) {
          error.textContent = `邮件正文读取失败：${failure.message}`;
          error.hidden = false;
        }
      } finally {
        if (requestId === mailPreviewRequestId) {
          previewDocument?.close();
          loading.hidden = true;
          mailPreviewController = null;
        }
      }
      return;
    }

    const result = await send('MAIL_GET_MESSAGE_ATTACHMENTS', { mid: row.id });
    if (requestId !== mailPreviewRequestId || activeMailPreviewCell !== cell || !cell.isConnected) return;
    if (loading instanceof HTMLElement) loading.hidden = true;
    if (!result?.ok) {
      if (error instanceof HTMLElement) {
        error.textContent = `邮件${showContent ? '正文' : '附件'}读取失败：${result?.message || '未知错误'}`;
        error.hidden = false;
      }
    } else {
      if (showAttachments) {
        renderMailPreviewAttachments(card, result.mid || row.id, result.attachments);
      }
    }
    positionMailPreview(cell);
  }

  function bindMailPreview(cell, row, { showAttachments = false, showContent = true } = {}) {
    if (!(cell instanceof HTMLElement)) return;
    cell.classList.add('mail-summary-preview-target');
    cell.tabIndex = 0;
    const showCurrentPreview = () => {
      if (activeMailPreviewCell !== cell) void showMailPreview(cell, row, { showAttachments, showContent });
    };
    cell.addEventListener('mouseenter', showCurrentPreview);
    cell.addEventListener('mousemove', showCurrentPreview);
    cell.addEventListener('mouseleave', hideMailPreviewWhenOutside);
    cell.addEventListener('focus', () => {
      void showMailPreview(cell, row, { showAttachments, showContent });
    });
    cell.addEventListener('blur', hideMailPreviewWhenOutside);
  }

  function renderRows(rows) {
    hideMailPreview();
    const list = Array.isArray(rows) ? rows : [];
    const body = element('mailTableBody');
    body?.replaceChildren();
    list.forEach((row) => {
      const unread = row.read !== true;
      const tr = document.createElement('tr');
      tr.className = unread ? 'mail-row mail-row-unread' : 'mail-row';
      const subjectCell = document.createElement('td');
      const subjectLine = document.createElement('a');
      subjectLine.className = 'mail-subject';
      subjectLine.href = String(row.readUrl || 'https://mail.bjtu.edu.cn/');
      subjectLine.target = '_blank';
      subjectLine.rel = 'noopener noreferrer';
      subjectLine.title = '在邮箱网站中打开这封邮件';
      subjectLine.textContent = `${unread ? '[未读] ' : ''}${row.subject || '(无主题)'}`;
      subjectLine.addEventListener('click', (event) => {
        event.preventDefault();
        void send('MAIL_OPEN_MESSAGE', { mid: row.id, fid: row.fid }).then((result) => {
          if (!result?.ok) setMessage(`打开邮件失败：${result?.message || '未知错误'}`, false);
        });
      });
      if (row.attached) {
        const attach = document.createElement('span');
        attach.className = 'mail-attachment';
        attach.textContent = '📎';
        subjectLine.appendChild(attach);
        bindMailPreview(subjectLine, row, { showAttachments: true, showContent: false });
      }
      subjectCell.appendChild(subjectLine);
      tr.appendChild(subjectCell);
      const summaryCell = document.createElement('td');
      summaryCell.className = 'mail-summary-cell';
      if (row.summary) {
        const summaryLine = document.createElement('div');
        summaryLine.className = 'mail-summary-line';
        summaryLine.textContent = row.summary.slice(0, 100) + (row.summary.length > 100 ? '…' : '');
        summaryCell.appendChild(summaryLine);
      } else {
        summaryCell.textContent = '-';
      }
      bindMailPreview(summaryCell, row);
      tr.appendChild(summaryCell);
      appendCell(tr, 'mail-from', row.from || row.sender || '-');
      BjtuDateTime.set(appendCell(tr, '', ''), row.receivedDate || row.sentDate || '-');
      body?.appendChild(tr);
    });
    element('mailLoading').style.display = 'none';
    element('mailTableWrap').style.display = list.length ? 'block' : 'none';
    if (!list.length) renderError('暂无邮件数据');
    else clearError();
  }

  async function loadThreads() {
    if (!functionalPage) return;
    element('mailLoading').style.display = 'flex';
    element('mailTableWrap').style.display = 'none';
    clearError();
    const result = await send('MAIL_LOAD_THREADS');
    if (!result?.ok) {
      element('mailLoading').style.display = 'none';
      renderError(result?.code === 'not-logged-in'
        ? '邮箱未登录：请先在「C统一身份认证」中登录并保存账号密码'
        : `收件箱读取失败：${result?.message || '未知错误'}`);
      await refreshContext();
      return result;
    }
    renderRows(result.rows);
    renderSummary(result);
    return result;
  }

  async function refreshContext() {
    const [context, buttonSettings] = await Promise.all([
      send('MAIL_GET_CONTEXT'),
      chrome.storage.local.get([FULLSCREEN_BUTTON_KEY, FULLSCREEN_BUTTON_ICON_KEY, MARK_READ_KEY])
    ]);
    markReadOnPreview = buttonSettings?.[MARK_READ_KEY] !== false;
    if (element(MARK_READ_KEY)) element(MARK_READ_KEY).checked = markReadOnPreview;
    const fullscreenButton = element(FULLSCREEN_BUTTON_KEY);
    if (fullscreenButton instanceof HTMLInputElement) {
      fullscreenButton.checked = buttonSettings?.[FULLSCREEN_BUTTON_KEY] !== false;
    }
    const fullscreenButtonIcon = element(FULLSCREEN_BUTTON_ICON_KEY);
    if (fullscreenButtonIcon instanceof HTMLSelectElement) {
      fullscreenButtonIcon.value = ['system','mis'].includes(buttonSettings?.[FULLSCREEN_BUTTON_ICON_KEY]) ? buttonSettings[FULLSCREEN_BUTTON_ICON_KEY] : 'envelope';
    }
    updateDisabledState();
    if (!context?.ok) return null;
    if (element(ENABLED_KEY)) element(ENABLED_KEY).checked = context.enabled === true;
    if (element('mailMonitorMode')) element('mailMonitorMode').value = context.monitorMode;
    if (element('mailPushState')) renderPushState(context.pushState);
    setIntervalEditor(context.intervalMinutes, DEFAULT_INTERVAL_MINUTES);
    const limitInput = element(LIST_LIMIT_INPUT_ID);
    if (limitInput instanceof HTMLInputElement && document.activeElement !== limitInput) {
      limitInput.value = context.listLimit === null ? '' : String(context.listLimit);
    }
    updateDisabledState();
    renderStatus(context.status);
    return context;
  }

  function renderUserInfo(result) {
    const target = element('mailUserInfo');
    if (!(target instanceof HTMLElement)) return;
    if (!result?.ok) return;
    const name = String(result.trueName || '').trim();
    const email = String(result.email || '').trim();
    target.textContent = [name || '（未知姓名）', email].filter(Boolean).join(' · ');
  }

  async function loadUserInfo() {
    const target = element('mailUserInfo');
    if (!(target instanceof HTMLElement)) return null;
    target.textContent = '正在读取用户信息…';
    const result = await send('MAIL_GET_USER_INFO');
    if (result?.ok) {
      renderUserInfo(result);
      return result;
    }
    if (result?.code === 'not-logged-in') {
      target.textContent = '邮箱未登录：请先在「统一身份认证」中保存账号密码';
    } else {
      target.textContent = `用户信息读取失败：${result?.message || '未知错误'}`;
    }
    return null;
  }

  // 无头登录：无论是否已缓存会话，都强制重新经 osys_sso_email 换取 sid；
  // 必要时自动用已保存的 CAS 账号密码完成登录；user:getAttrs 使用该新 sid。
  async function bindMailViaMis(button) {
    if (!(button instanceof HTMLButtonElement)) return;
    button.disabled = true;
    try {
      setMessage('正在通过 MIS 登录邮箱…', true, { type: 'info', loading: true, persistent: true });
      const result = await send('MAIL_GET_USER_INFO', {
        forceNewSid: true,
        promptIdentityLogin: true,
        identityPanelVisible: !!document.querySelector('.fullscreen-module-window[data-module="sso"]:not([hidden])')
      });
      if (!result?.ok) throw Object.assign(new Error(result?.message || '未知错误'), { code: String(result?.code || '') });
      setMessage('已通过 MIS 登录邮箱');
      renderUserInfo(result);
      await refreshContext();
      void loadThreads();
    } catch (error) {
      if (error?.code === 'not-logged-in') {
        const target = element('mailUserInfo');
        if (target instanceof HTMLElement) {
          target.textContent = '邮箱未登录：请先在「统一身份认证」中保存账号密码';
        }
      }
      setMessage(`通过 MIS 登录邮箱失败：${String(error?.message || error)}`, false);
    } finally {
      button.disabled = false;
    }
  }

  function bindEvents() {
    element(MARK_READ_KEY)?.addEventListener('change', async event => {
      markReadOnPreview = event.currentTarget.checked;
      await chrome.storage.local.set({[MARK_READ_KEY]:markReadOnPreview});
    });
    element(FULLSCREEN_BUTTON_KEY)?.addEventListener('change', async (event) => {
      const enabled = event.currentTarget.checked === true;
      updateDisabledState();
      await chrome.storage.local.set({ [FULLSCREEN_BUTTON_KEY]: enabled });
      setMessage(enabled ? '已显示 BJTU 邮件系统按钮' : '已隐藏 BJTU 邮件系统按钮');
    });
    element(FULLSCREEN_BUTTON_ICON_KEY)?.addEventListener('change', async (event) => {
      const value = ['system','mis'].includes(event.currentTarget.value) ? event.currentTarget.value : 'envelope';
      await chrome.storage.local.set({ [FULLSCREEN_BUTTON_ICON_KEY]: value });
      setMessage(value==='mis'?'已使用电子邮件图标（MIS）':value === 'system' ? '已使用邮箱网站图标' : '已使用信封图标');
    });
    element(ENABLED_KEY)?.addEventListener('change', async (event) => {
      const enabled = event.currentTarget.checked === true;
      await chrome.storage.local.set({ [ENABLED_KEY]: enabled });
      updateDisabledState();
      setMessage(enabled ? '已启用邮件监测' : '已关闭邮件监测');
    });
    element('mailMonitorMode')?.addEventListener('change', (event) => {
      updateDisabledState();
      void chrome.storage.local.set({ mailMonitorMode: event.currentTarget.value });
    });
    const saveInterval = async () => {
      const minutes = readIntervalEditor();
      await chrome.storage.local.set({ [INTERVAL_KEY]: minutes });
      setIntervalEditor(minutes, DEFAULT_INTERVAL_MINUTES);
      setMessage(`已将邮件检查间隔设为 ${minutes} 分钟`);
    };
    element('mailMonitorIntervalValue')?.addEventListener('change', saveInterval);
    element('mailMonitorIntervalUnit')?.addEventListener('change', saveInterval);
    element(LIST_LIMIT_INPUT_ID)?.addEventListener('change', async (event) => {
      const input = event.currentTarget;
      const raw = String(input?.value ?? '').trim();
      let saved;
      if (raw === '') {
        await chrome.storage.local.set({ [LIST_LIMIT_KEY]: '' });
        saved = null;
      } else {
        const number = Math.floor(Number(raw));
        saved = Number.isFinite(number) && number >= 0 ? number : DEFAULT_LIST_LIMIT;
        await chrome.storage.local.set({ [LIST_LIMIT_KEY]: saved });
      }
      if (document.activeElement !== input) {
        input.value = saved === null ? '' : String(saved);
      }
      setMessage(saved === null
        ? '收件箱将加载全部邮件'
        : `收件箱将加载最近 ${saved} 封邮件`);
      void loadThreads();
    });
    element('bindMailSystemBtn')?.addEventListener('click', (event) => {
      void bindMailViaMis(event.currentTarget);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.mailMonitorMode && element('mailMonitorMode')) {
        element('mailMonitorMode').value = changes.mailMonitorMode.newValue || 'push';
        updateDisabledState();
      }
      if (changes.mailPushState && element('mailPushState')) {
        renderPushState(changes.mailPushState.newValue);
      }
      if (changes[MARK_READ_KEY]) {
        markReadOnPreview = changes[MARK_READ_KEY].newValue !== false;
        if (element(MARK_READ_KEY)) element(MARK_READ_KEY).checked = markReadOnPreview;
        hideMailPreview();
      }
      if (changes[ENABLED_KEY]) {
        if (element(ENABLED_KEY)) element(ENABLED_KEY).checked = changes[ENABLED_KEY].newValue === true;
        updateDisabledState();
      }
      if (changes[INTERVAL_KEY]) {
        setIntervalEditor(changes[INTERVAL_KEY].newValue, DEFAULT_INTERVAL_MINUTES);
      }
      if (changes[LIST_LIMIT_KEY]) {
        const input = element(LIST_LIMIT_KEY);
        if (input instanceof HTMLInputElement && document.activeElement !== input) {
          const value = changes[LIST_LIMIT_KEY].newValue;
          input.value = value === '' || value == null ? '' : String(value);
        }
        void loadThreads();
      }
      if (changes[STATUS_KEY]) renderStatus(changes[STATUS_KEY].newValue);
      if (changes[FULLSCREEN_BUTTON_KEY] && element(FULLSCREEN_BUTTON_KEY)) {
        element(FULLSCREEN_BUTTON_KEY).checked = changes[FULLSCREEN_BUTTON_KEY].newValue !== false;
        updateDisabledState();
      }
      if (changes[FULLSCREEN_BUTTON_ICON_KEY] && element(FULLSCREEN_BUTTON_ICON_KEY)) {
        element(FULLSCREEN_BUTTON_ICON_KEY).value = ['system','mis'].includes(changes[FULLSCREEN_BUTTON_ICON_KEY].newValue)
          ? changes[FULLSCREEN_BUTTON_ICON_KEY].newValue
          : 'envelope';
      }
    });
    chrome.runtime.onMessage.addListener((message) => {
      if (!functionalPage) return;
      if (message?.type !== 'MAIL_DATA_UPDATED') return;
      const payload = message.payload || {};
      if (payload.kind === 'threads') {
        renderRows(payload.rows);
        renderSummary(payload);
      } else if (payload.kind === 'status') {
        void refreshContext();
      }
    });
  }

  async function init(options = {}) {
    if (initialized) return true;
    initialized = true;
    setMessage = typeof options.setMessage === 'function' ? options.setMessage : setMessage;
    bindEvents();
    await refreshContext();
    if (functionalPage) {
      void loadUserInfo();
      void loadThreads();
    }
    return true;
  }

  async function reset() {
    await chrome.storage.local.set({
      [ENABLED_KEY]: true,
      mailMonitorMode: 'push',
      [INTERVAL_KEY]: DEFAULT_INTERVAL_MINUTES,
      [LIST_LIMIT_KEY]: DEFAULT_LIST_LIMIT,
      [FULLSCREEN_BUTTON_KEY]: true,
      [MARK_READ_KEY]: true,
      [FULLSCREEN_BUTTON_ICON_KEY]: 'envelope'
    });
    await chrome.storage.local.remove([STATUS_KEY]);
    if (!initialized || functionalPage) return;
    element(ENABLED_KEY).checked = true;
    element(FULLSCREEN_BUTTON_KEY).checked = true;
    element(MARK_READ_KEY).checked = true;
    element(FULLSCREEN_BUTTON_ICON_KEY).value = 'envelope';
    setIntervalEditor(DEFAULT_INTERVAL_MINUTES, DEFAULT_INTERVAL_MINUTES);
    const limitInput = element(LIST_LIMIT_INPUT_ID);
    if (limitInput instanceof HTMLInputElement) limitInput.value = String(DEFAULT_LIST_LIMIT);
    updateDisabledState();
    renderSummary({});
    clearError();
  }

  global.BjtuMailOptions = { init, reset };
  global.BjtuOptionsModules?.register('mail', global.BjtuMailOptions);
})(globalThis);
