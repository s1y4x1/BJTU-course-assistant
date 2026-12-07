(function initCampusnetOptions(global) {
  'use strict';

  const DEFAULT_INTERVAL_SECONDS = 1;
  const MIN_INTERVAL_SECONDS = 0.1;
  const MAX_INTERVAL_SECONDS = 3600;
  const DASHBOARD_URL = 'https://service.bjtu.edu.cn/dashboard';
  const SERVICE_LOGIN_URL = 'https://service.bjtu.edu.cn/login';
  const SERVICE_VERIFY_URL = 'https://service.bjtu.edu.cn/login/verify';
  const SERVICE_INFO_KEY = 'campusNetworkServiceInfo';
  const SERVICE_HEADER_RULE_ID = 914317;
  const WECHAT_PAY_URL = 'https://weixin.bjtu.edu.cn/pay/wap/network/recharge-service.html';
  let initialized = false;
  let setMessage = () => {};
  let serviceBusy = false;
  let disposePayQrArt = null;

  const element = (id) => document.getElementById(id);

  function ensureScript(path) {
    const url = chrome.runtime.getURL(path);
    if (Array.from(document.scripts).some((script) => script.src === url)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`脚本加载失败：${path}`));
      (document.head || document.documentElement).appendChild(script);
    });
  }

  async function ensureMd5() {
    if (typeof global.md5 === 'function') return;
    await ensureScript('core/md5.js');
    if (typeof global.md5 !== 'function') throw new Error('MD5 组件未加载');
  }

  async function ensureServiceHeaderRule() {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [SERVICE_HEADER_RULE_ID],
      addRules: [{
        id: SERVICE_HEADER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Origin', operation: 'set', value: 'https://service.bjtu.edu.cn' },
            { header: 'Referer', operation: 'set', value: SERVICE_LOGIN_URL }
          ]
        },
        condition: {
          regexFilter: '^https://service\\.bjtu\\.edu\\.cn/login/verify(?:\\?.*)?$',
          resourceTypes: ['xmlhttprequest'],
          requestMethods: ['post']
        }
      }]
    });
  }

  function parseServiceCheckcode(html) {
    const source = String(html || '');
    const patterns = [
      /<input[^>]*name=["']checkcode["'][^>]*value=["']([^"']*)["']/i,
      /<input[^>]*value=["']([^"']*)["'][^>]*name=["']checkcode["']/i
    ];
    for (const pattern of patterns) {
      const matched = source.match(pattern);
      if (matched) return matched[1];
    }
    return '';
  }

  function parseServiceUser(html) {
    const source = String(html || '');
    const start = source.indexOf('window.user');
    if (start < 0) throw new Error('页面中没有找到校园网账户信息');
    const bodyStart = source.indexOf('({', start);
    const bodyEnd = bodyStart < 0 ? -1 : source.indexOf('});', bodyStart);
    if (bodyStart < 0 || bodyEnd <= bodyStart) throw new Error('校园网账户信息格式异常');
    const payload = JSON.parse(source.slice(bodyStart + 1, bodyEnd + 1));
    return {
      userName: String(payload.userName || '').trim(),
      realName: String(payload.userRealName || '').trim(),
      balance: Number(payload.leftMoney) || 0,
      usedMinutes: Number(payload.useTime) || 0,
      usedFlowMb: Number(payload.useFlow) || 0,
      updatedAt: Date.now()
    };
  }

  function formatDuration(minutes) {
    const total = Math.max(0, Math.round(Number(minutes) || 0));
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours && rest) return `${hours} 小时 ${rest} 分钟`;
    if (hours) return `${hours} 小时`;
    return `${rest} 分钟`;
  }

  function formatFlow(mb) {
    const value = Math.max(0, Number(mb) || 0);
    return value >= 1024 ? `${(value / 1024).toFixed(2)} GB` : `${value.toFixed(1)} MB`;
  }

  function renderServiceInfo(info, error = '') {
    const name = element('campusNetworkServiceName');
    const balance = element('campusNetworkServiceBalance');
    const meta = element('campusNetworkServiceMeta');
    if (!(name instanceof HTMLElement) || !(balance instanceof HTMLElement) || !(meta instanceof HTMLElement)) return;
    meta.classList.toggle('error', !!error);
    if (error) {
      if (!info) {
        name.textContent = '未读取账户信息';
        balance.textContent = '—';
      }
      meta.textContent = error;
      return;
    }
    if (!info) {
      name.textContent = '未读取账户信息';
      balance.textContent = '—';
      meta.textContent = '填写上网账号和密码后自动读取。';
      return;
    }
    name.textContent = info.realName || info.userName || '校园网用户';
    balance.textContent = `¥${(Number(info.balance) || 0).toFixed(2)}`;
    meta.textContent = [
      info.userName ? `账号 ${info.userName}` : '',
      `已用时长 ${formatDuration(info.usedMinutes)}`,
      `已用流量 ${formatFlow(info.usedFlowMb)}`
    ].filter(Boolean).join(' · ');
  }

  async function fetchServicePage(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      ...options
    });
    return { response, text: await response.text(), url: response.url };
  }

  async function refreshServiceInfo({ silent = false } = {}) {
    if (serviceBusy) return;
    serviceBusy = true;
    const refreshButton = element('campusNetworkServiceRefresh');
    if (refreshButton instanceof HTMLButtonElement) {
      refreshButton.disabled = true;
      refreshButton.textContent = '读取中…';
    }
    if (!silent) renderServiceInfo(null, '正在读取校园网账户信息…');
    try {
      const stored = await chrome.storage.local.get(['campusNetworkReconnectAccount', 'campusNetworkReconnectPassword', 'username']);
      const account = String(stored.campusNetworkReconnectAccount || stored.username || '').trim();
      const password = String(stored.campusNetworkReconnectPassword || '');
      if (!account || !password) {
        renderServiceInfo(null, '填写上网账号和密码后自动读取账户信息。');
        return;
      }
      await ensureMd5();
      let page = await fetchServicePage(DASHBOARD_URL);
      let loginHtml = page.text;
      const onLoginPage = /\/login\/?$/i.test(new URL(page.url).pathname)
        || /name=["']checkcode["']/i.test(loginHtml);
      if (onLoginPage) {
        const checkcode = parseServiceCheckcode(loginHtml);
        if (!checkcode) throw new Error('登录页中没有找到 checkcode');
        await ensureServiceHeaderRule();
        const body = new URLSearchParams({
          checkcode,
          account,
          password: global.md5(password)
        });
        await fetch(SERVICE_VERIFY_URL, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          redirect: 'follow',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          },
          body: body.toString(),
          signal: AbortSignal.timeout(20000)
        });
        page = await fetchServicePage(DASHBOARD_URL);
        loginHtml = page.text;
      }
      const info = parseServiceUser(loginHtml);
      await chrome.storage.local.set({ [SERVICE_INFO_KEY]: info });
      renderServiceInfo(info);
      if (!silent) setMessage('已刷新校园网账户信息');
    } catch (error) {
      renderServiceInfo(null, `读取失败：${String(error?.message || error)}`);
      if (!silent) setMessage(`读取校园网账户信息失败：${String(error?.message || error)}`, false);
    } finally {
      serviceBusy = false;
      if (refreshButton instanceof HTMLButtonElement) {
        refreshButton.disabled = false;
        refreshButton.textContent = '刷新账户信息';
      }
    }
  }

  function buildQrCanvas(text, size = 240) {
    if (typeof global.qrcode !== 'function') throw new Error('二维码库未加载');
    const qr = global.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    const scale = Math.max(1, Math.floor(size / (count + quiet * 2)));
    const pixels = (count + quiet * 2) * scale;
    const canvas = document.createElement('canvas');
    canvas.width = pixels;
    canvas.height = pixels;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, pixels, pixels);
    context.fillStyle = '#000';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (!qr.isDark(row, col)) continue;
        context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
      }
    }
    return canvas;
  }

  async function renderPayQr() {
    const image = element('campusNetworkWechatPayQr');
    if (!(image instanceof HTMLImageElement)) return;
    try {
      await Promise.all([
        ensureScript('QR/vendor/qrcode.min.js'),
        ensureScript('QR/vendor/jsQR.min.js'),
        ensureScript('QR/lepao-qr-art.js')
      ]);
      const canvas = buildQrCanvas(WECHAT_PAY_URL, 240);
      image.src = canvas.toDataURL('image/png');
      image.hidden = false;
      canvas.toBlob((blob) => {
        if (!blob || !global.BjtuLepaoQrArt?.enhance) return;
        disposePayQrArt?.();
        disposePayQrArt = global.BjtuLepaoQrArt.enhance(image, blob, 'wechat');
      }, 'image/png');
    } catch (error) {
      console.warn('[bjtu] 校园网缴费二维码生成失败：', error);
    }
  }


  function normalizeInterval(value) {
    const seconds = Number(value);
    return Number.isFinite(seconds)
      && seconds >= MIN_INTERVAL_SECONDS
      && seconds <= MAX_INTERVAL_SECONDS
      ? seconds
      : DEFAULT_INTERVAL_SECONDS;
  }

  function setIntervalEditor(seconds) {
    const normalized = normalizeInterval(seconds);
    const value = element('campusNetworkReconnectIntervalValue');
    const unit = element('campusNetworkReconnectIntervalUnit');
    if (!(value instanceof HTMLInputElement) || !(unit instanceof HTMLSelectElement)) return;
    const multiplier = normalized % 3600 === 0 ? 3600 : (normalized % 60 === 0 ? 60 : 1);
    value.value = String(normalized / multiplier);
    unit.value = String(multiplier);
  }

  function readIntervalEditor() {
    const value = Number(element('campusNetworkReconnectIntervalValue')?.value || 0);
    const unit = Number(element('campusNetworkReconnectIntervalUnit')?.value || 1);
    const seconds = Number((value * unit).toFixed(3));
    return Number.isFinite(seconds)
      && seconds >= MIN_INTERVAL_SECONDS
      && seconds <= MAX_INTERVAL_SECONDS
      ? seconds
      : NaN;
  }

  function updateDisabledState() {
    const enabled = element('campusNetworkReconnectEnabled')?.checked === true;
    const detail = element('campusNetworkReconnectDetail');
    detail?.classList.toggle('is-disabled', !enabled);
    detail?.querySelectorAll('input,select').forEach((control) => { control.disabled = !enabled; });
  }

  function renderStatus(status) {
    const target = element('campusNetworkReconnectStatus');
    if (!(target instanceof HTMLElement)) return;
    if (element('campusNetworkReconnectEnabled')?.checked !== true) {
      target.textContent = '校园网自动重连未启用。';
      return;
    }
    const state = String(status?.status || 'waiting');
    const message = String(status?.message || '').trim();
    const labels = {
      waiting: '等待下一次校园网认证请求。',
      success: '最近一次请求：已重新连接校园网。',
      online: '最近一次请求：当前 IP 已经在线。',
      retrying: '校园网认证服务暂不可用，正在重试。',
      'missing-credentials': '请先填写校园网账号和密码。',
      'network-error': '校园网认证请求失败。',
      'parse-error': '校园网认证响应解析失败。',
      failed: '校园网认证失败。'
    };
    const label = labels[state] || '最近一次校园网认证请求已完成。';
    const heading = label.replace(/[。.!！?？]+$/, '');
    target.textContent = message && !label.includes(message)
      ? (message.includes(heading) ? message : `${label} ${message}`)
      : label;
  }

  async function saveInterval() {
    const seconds = readIntervalEditor();
    if (!Number.isFinite(seconds)) {
      setMessage('校园网请求间隔必须在 0.1 秒到 1 小时之间', false);
      const stored = await chrome.storage.local.get(['campusNetworkReconnectIntervalSeconds']);
      setIntervalEditor(stored.campusNetworkReconnectIntervalSeconds);
      return;
    }
    await chrome.storage.local.set({ campusNetworkReconnectIntervalSeconds: seconds });
    setIntervalEditor(seconds);
    setMessage(`已将校园网请求间隔设为 ${seconds} 秒`);
  }

  function bindEvents() {
    element('campusNetworkReconnectEnabled')?.addEventListener('change', async (event) => {
      const enabled = event.currentTarget.checked === true;
      await chrome.storage.local.set({ campusNetworkReconnectEnabled: enabled });
      updateDisabledState();
      renderStatus(enabled ? { status: 'waiting' } : null);
      setMessage(enabled ? '已启用校园网自动重连' : '已关闭校园网自动重连');
    });
    element('campusNetworkReconnectAccount')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({
        campusNetworkReconnectAccount: String(event.currentTarget.value || '').trim()
      });
      setMessage('已保存校园网上网账号');
      void refreshServiceInfo({ silent: true });
    });
    element('campusNetworkReconnectPassword')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({
        campusNetworkReconnectPassword: String(event.currentTarget.value || '')
      });
      setMessage('已保存校园网密码');
      void refreshServiceInfo({ silent: true });
    });
    element('campusNetworkServiceRefresh')?.addEventListener('click', () => {
      void refreshServiceInfo();
    });
    element('campusNetworkReconnectNotifyOnSuccess')?.addEventListener('change', async (event) => {
      const enabled = event.currentTarget.checked === true;
      await chrome.storage.local.set({ campusNetworkReconnectNotifyOnSuccess: enabled });
      setMessage(enabled ? '已启用校园网重连成功通知' : '已关闭校园网重连成功通知');
    });
    element('campusNetworkReconnectIntervalValue')?.addEventListener('change', saveInterval);
    element('campusNetworkReconnectIntervalUnit')?.addEventListener('change', saveInterval);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.campusNetworkReconnectEnabled) {
        element('campusNetworkReconnectEnabled').checked = changes.campusNetworkReconnectEnabled.newValue === true;
        updateDisabledState();
      }
      if (changes.campusNetworkReconnectAccount
          && document.activeElement !== element('campusNetworkReconnectAccount')) {
        element('campusNetworkReconnectAccount').value = String(changes.campusNetworkReconnectAccount.newValue || '');
      }
      if (changes.username && document.activeElement !== element('campusNetworkReconnectAccount')
          && !String(element('campusNetworkReconnectAccount')?.value || '').trim()) {
        element('campusNetworkReconnectAccount').value = String(changes.username.newValue || '');
      }
      if (changes.campusNetworkReconnectPassword
          && document.activeElement !== element('campusNetworkReconnectPassword')) {
        element('campusNetworkReconnectPassword').value = String(changes.campusNetworkReconnectPassword.newValue || '');
      }
      if (changes.campusNetworkReconnectIntervalSeconds) {
        setIntervalEditor(changes.campusNetworkReconnectIntervalSeconds.newValue);
      }
      if (changes.campusNetworkReconnectNotifyOnSuccess) {
        element('campusNetworkReconnectNotifyOnSuccess').checked =
          changes.campusNetworkReconnectNotifyOnSuccess.newValue !== false;
      }
      if (changes.campusNetworkReconnectStatus) renderStatus(changes.campusNetworkReconnectStatus.newValue);
      if (changes[SERVICE_INFO_KEY]) renderServiceInfo(changes[SERVICE_INFO_KEY].newValue);
    });
  }

  async function init(options = {}) {
    if (initialized) return;
    initialized = true;
    setMessage = typeof options.setMessage === 'function' ? options.setMessage : setMessage;
    const stored = await chrome.storage.local.get([
      'campusNetworkReconnectEnabled',
      'campusNetworkReconnectAccount',
      'campusNetworkReconnectPassword',
      'campusNetworkReconnectIntervalSeconds',
      'campusNetworkReconnectNotifyOnSuccess',
      'campusNetworkReconnectStatus',
      SERVICE_INFO_KEY,
      'username'
    ]);
    element('campusNetworkReconnectEnabled').checked = stored.campusNetworkReconnectEnabled === true;
    element('campusNetworkReconnectAccount').value =
      String(stored.campusNetworkReconnectAccount || stored.username || '');
    element('campusNetworkReconnectPassword').value = String(stored.campusNetworkReconnectPassword || '');
    element('campusNetworkReconnectNotifyOnSuccess').checked =
      stored.campusNetworkReconnectNotifyOnSuccess !== false;
    setIntervalEditor(stored.campusNetworkReconnectIntervalSeconds);
    bindEvents();
    updateDisabledState();
    renderStatus(stored.campusNetworkReconnectStatus);
    renderServiceInfo(stored[SERVICE_INFO_KEY] || null);
    void renderPayQr();
    void refreshServiceInfo({ silent: true });
  }

  async function reset() {
    await chrome.storage.local.set({
      campusNetworkReconnectEnabled: false,
      campusNetworkReconnectIntervalSeconds: DEFAULT_INTERVAL_SECONDS,
      campusNetworkReconnectNotifyOnSuccess: true
    });
    await chrome.storage.local.remove(SERVICE_INFO_KEY);
    if (!initialized) return;
    element('campusNetworkReconnectEnabled').checked = false;
    element('campusNetworkReconnectNotifyOnSuccess').checked = true;
    setIntervalEditor(DEFAULT_INTERVAL_SECONDS);
    updateDisabledState();
    renderStatus(null);
    renderServiceInfo(null);
  }

  global.BjtuCampusnetOptions = { init, reset };
  global.BjtuOptionsModules?.register('campusnet', global.BjtuCampusnetOptions);
})(globalThis);
