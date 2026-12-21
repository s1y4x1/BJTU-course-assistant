(function initCampusnetOptions(global) {
  'use strict';

  const DEFAULT_INTERVAL_SECONDS = 1;
  const MIN_INTERVAL_SECONDS = 0.1;
  const MAX_INTERVAL_SECONDS = 3600;
  const DASHBOARD_URL = 'https://service.bjtu.edu.cn/dashboard';
  const SERVICE_LOGIN_URL = 'https://service.bjtu.edu.cn/login';
  const SERVICE_VERIFY_URL = 'https://service.bjtu.edu.cn/login/verify';
  const SERVICE_INFO_KEY = 'campusNetworkServiceInfo';
  const SERVICE_ACCOUNTS_KEY = 'campusNetworkServiceAccounts';
  const SERVICE_HEADER_RULE_ID = 914317;
  const WECHAT_PAY_URL = 'https://weixin.bjtu.edu.cn/pay/wap/network/recharge-service.html';
  let initialized = false;
  let setMessage = () => {};
  let serviceBusy = false;
  let pendingServiceRefresh = null;
  let disposePayQrArt = null;

  const element = (id) => document.getElementById(id);
  const TOAST_LABEL = '校园网';
  function formatToastText(text) {
    const value = String(text ?? '');
    if (!value.trim() || value.includes(TOAST_LABEL)) return value;
    return `${TOAST_LABEL}：${value}`;
  }

  async function ensureMd5() {
    if (typeof global.md5 === 'function') return;
    await global.BjtuModuleRegistry.loadScript('core/md5.js');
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
      stopAdminId: payload.stopAdminId == null ? null : Number(payload.stopAdminId),
      stopDate: String(payload.stopDate || ''),
      stopReason: String(payload.stopReason || ''),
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
    if(!info){element('campusNetworkServiceUpdatedAt').textContent='';element('campusNetworkServiceStop').hidden=true;}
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
      meta.textContent = '填写上网账号和密码后，点击「登录自助服务系统」。';
      return;
    }
    name.textContent = info.realName || info.userName || '校园网用户';
    balance.textContent = `¥${(Number(info.balance) || 0).toFixed(2)}`;
    meta.textContent = [
      info.userName ? `账号 ${info.userName}` : '',
      `已用时长 ${formatDuration(info.usedMinutes)}`,
      `已用流量 ${formatFlow(info.usedFlowMb)}`
    ].filter(Boolean).join(' · ');
    const updated=element('campusNetworkServiceUpdatedAt');
    if(updated) updated.textContent=info.updatedAt?` · 更新于 ${new Date(info.updatedAt).toLocaleString('zh-CN',{hour12:false})}`:'';
    const stop=element('campusNetworkServiceStop');
    if(stop){stop.hidden=info.stopAdminId!==0;stop.textContent=info.stopAdminId===0?[info.stopDate,info.stopReason].filter(Boolean).join(' · '):'';}
  }

  function serviceNeedsCaptcha(html) {
    const doc=new DOMParser().parseFromString(html,'text/html');
    const region=doc.getElementById('randomDiv');
    return !!(region && !region.classList.contains('hide') && !region.hidden && region.style.display!=='none')
      || /验证码/.test(serviceLoginError(html));
  }
  function serviceLoginError(html) {
    const doc=new DOMParser().parseFromString(html,'text/html');
    return doc.querySelector('#errorTip')?.textContent.trim()
      || /\}\)\(['"]([^'"\n]*)['"]\);/.exec(html)?.[1] || '';
  }
  async function recognizeServiceCaptcha() {
    const response=await fetch('https://service.bjtu.edu.cn/login/randomCode?t='+Math.random(),{credentials:'include',cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error(`验证码 HTTP ${response.status}`);
    const blob=await response.blob();
    const imageUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
    const recognize=()=>chrome.runtime.sendMessage({type:'TESSERACT_CAPTCHA_RECOGNIZE',imageUrl});
    let result=await recognize();
    if(!result?.ok && /captcha-(?:module|resources)-missing/.test(result?.code || '')){
      await global.BjtuModuleRegistry.loadScript('core/captcha-dialog.js');
      if((await global.BjtuCaptchaDialog.open({feature:'ve'})).completed)result=await recognize();
    }
    if(!result?.ok || !/^\d{4}$/.test(result.passcode))throw new Error(result?.message || '未能识别校园网验证码');
    return result.passcode;
  }
  async function renderServiceAccounts() {
    const stored=await chrome.storage.local.get([SERVICE_ACCOUNTS_KEY,'campusNetworkReconnectAccount']);
    const select=element('campusNetworkServiceAccountSelect');
    const accounts=Object.entries(stored[SERVICE_ACCOUNTS_KEY] || {});
    select.replaceChildren();
    if(!accounts.length)select.append(new Option('暂无已保存账号',''));
    select.disabled=!accounts.length;
    for(const [account,record] of accounts) select.append(new Option([account,record.realName].filter(Boolean).join(' '),account));
    select.value=stored.campusNetworkReconnectAccount || '';
  }

  async function fetchServicePage(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      ...options
    });
    if(!response.ok)throw new Error(`校园网自助服务 HTTP ${response.status}`);
    return { response, text: await response.text(), url: response.url };
  }

  async function refreshServiceInfo({ silent = false, switchAccount = false, savedAccount = '' } = {}) {
    if (serviceBusy) { pendingServiceRefresh={silent,savedAccount,switchAccount: switchAccount || pendingServiceRefresh?.switchAccount}; return; }
    serviceBusy = true;
    const refreshButton = element('campusNetworkServiceRefresh');
    if (refreshButton instanceof HTMLButtonElement) {
      refreshButton.disabled = true;
    }
    if (!silent) setMessage('正在登录校园网自助服务系统…', true, {type:'info', loading:true, persistent:true});
    try {
      const stored = await chrome.storage.local.get(SERVICE_ACCOUNTS_KEY);
      const account = savedAccount || String(element('campusNetworkReconnectAccount').value || '').trim();
      const password = savedAccount ? String(stored[SERVICE_ACCOUNTS_KEY]?.[savedAccount]?.password || '') : element('campusNetworkReconnectPassword').value;
      if (!account || !password) {
        if (!silent) setMessage('请填写上网账号和密码', false);
        renderServiceInfo(null, '填写上网账号和密码后，点击「登录自助服务系统」。');
        return;
      }
      await ensureMd5();
      if(switchAccount) await fetchServicePage('https://service.bjtu.edu.cn/login/logout');
      let page = await fetchServicePage(DASHBOARD_URL);
      let loginHtml = page.text;
      if(!switchAccount && page.text.includes('window.user') && (parseServiceUser(page.text).userName!==account || stored[SERVICE_ACCOUNTS_KEY]?.[account]?.password!==password)){
        await fetchServicePage('https://service.bjtu.edu.cn/login/logout');
        page=await fetchServicePage(SERVICE_LOGIN_URL);loginHtml=page.text;
      }
      const onLoginPage = /\/login\/?(?:;.*)?$/i.test(new URL(page.url).pathname)
        || /name=["']checkcode["']/i.test(loginHtml);
      let verified=false;
      if (onLoginPage) {
        for(let attempt=0;attempt<2;attempt++){
          const checkcode = parseServiceCheckcode(loginHtml);
          if (!checkcode) throw new Error('登录页中没有找到 checkcode');
          await ensureServiceHeaderRule();
          const body = new URLSearchParams({
            checkcode,
            account,
            password: global.md5(password)
          });
          if(serviceNeedsCaptcha(loginHtml)) body.set('code',await recognizeServiceCaptcha());
          const result=await fetchServicePage(SERVICE_VERIFY_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            },
            body: body.toString()
          });
          if(result.text.includes('window.user')) {verified=true;break;}
          if(parseServiceCheckcode(result.text)){
            if(attempt===0 && !body.has('code') && serviceNeedsCaptcha(result.text)){loginHtml=result.text;continue;}
            throw new Error(serviceLoginError(result.text) || '校园网自助服务登录失败');
          }
          verified=true;break;
        }
        page = await fetchServicePage(DASHBOARD_URL);
        loginHtml = page.text;
      }
      const info = parseServiceUser(loginHtml);
      if(info.userName!==account)throw new Error('校园网自助服务返回的账号与所选账号不一致');
      if(verified){
        const save=async()=>{const previous=(await chrome.storage.local.get(SERVICE_ACCOUNTS_KEY))[SERVICE_ACCOUNTS_KEY] || {};await chrome.storage.local.set({[SERVICE_ACCOUNTS_KEY]:{...previous,[account]:{password,realName:info.realName,lastLoginAt:Date.now()}}});};
        if(navigator.locks)await navigator.locks.request('bjtu-campusnet-accounts',save);else await save();
        await renderServiceAccounts();
      }
      await chrome.storage.local.set({ [SERVICE_INFO_KEY]: info });
      renderServiceInfo(info);
      if (!silent) setMessage('校园网自助服务系统登录成功');
    } catch (error) {
      renderServiceInfo(null, `读取失败：${String(error?.message || error)}`);
      if (!silent) setMessage(`读取校园网账户信息失败：${String(error?.message || error)}`, false);
    } finally {
      serviceBusy = false;
      if (refreshButton instanceof HTMLButtonElement) {
        refreshButton.disabled = false;
      }
      if(pendingServiceRefresh){const next=pendingServiceRefresh;pendingServiceRefresh=null;void refreshServiceInfo(next);}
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
    const status=element('campusNetworkPayQrStatus');
    const qrState=state=>{status.hidden=state==='ready';status.textContent=state==='loading'?'正在加载 QR-Art…':state==='original'?'QR-Art 暂不可用，当前为普通二维码':'';};
    qrState('loading');
    try {
      await global.BjtuModuleRegistry.loadScript('QR/vendor/qrcode.min.js');
      const canvas = buildQrCanvas(WECHAT_PAY_URL, 240);
      image.src = canvas.toDataURL('image/png');
      image.hidden = false;
      await Promise.all(['QR/vendor/jsQR.min.js','QR/lepao-qr-art.js'].map(path=>global.BjtuModuleRegistry.loadScript(path)));
      disposePayQrArt?.();
      disposePayQrArt = global.BjtuLepaoQrArt.enhance(image, WECHAT_PAY_URL, 'wechat',{onState:qrState});
    } catch (error) {
      qrState('original');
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
    element('campusNetworkServiceAccountSelect')?.addEventListener('change',async event=>{
      const account=event.target.value;
      const record=(await chrome.storage.local.get(SERVICE_ACCOUNTS_KEY))[SERVICE_ACCOUNTS_KEY]?.[account];
      if(!record)return;
      await chrome.storage.local.set({campusNetworkReconnectAccount:account,campusNetworkReconnectPassword:record.password});
      element('campusNetworkReconnectAccount').value=account;
      element('campusNetworkReconnectPassword').value=record.password;
      void refreshServiceInfo({switchAccount:true});
    });
    element('campusNetworkReconnectAccount')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({
        campusNetworkReconnectAccount: String(event.currentTarget.value || '').trim()
      });
    });
    element('campusNetworkReconnectPassword')?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({
        campusNetworkReconnectPassword: String(event.currentTarget.value || '')
      });
    });
    element('campusNetworkServiceRefresh')?.addEventListener('click', () => {
      void refreshServiceInfo({switchAccount:true});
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
      if (element('campusNetworkReconnectEnabled') && changes.campusNetworkReconnectEnabled) {
        element('campusNetworkReconnectEnabled').checked = changes.campusNetworkReconnectEnabled.newValue === true;
        updateDisabledState();
      }
      if (element('campusNetworkServiceInfo')) {
        if (changes[SERVICE_INFO_KEY]) renderServiceInfo(changes[SERVICE_INFO_KEY].newValue);
        if (changes[SERVICE_ACCOUNTS_KEY]) void renderServiceAccounts();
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
        return;
      }
      if (changes.campusNetworkReconnectIntervalSeconds) {
        setIntervalEditor(changes.campusNetworkReconnectIntervalSeconds.newValue);
      }
      if (changes.campusNetworkReconnectNotifyOnSuccess) {
        element('campusNetworkReconnectNotifyOnSuccess').checked =
          changes.campusNetworkReconnectNotifyOnSuccess.newValue !== false;
      }
      if (changes.campusNetworkReconnectStatus) renderStatus(changes.campusNetworkReconnectStatus.newValue);
    });
  }

  async function init(options = {}) {
    if (initialized) return;
    initialized = true;
    setMessage = typeof options.setMessage === 'function'
      ? (text, ok = true, extra = {}) => options.setMessage(formatToastText(text), ok, extra)
      : setMessage;
    bindEvents();
    if (!element('campusNetworkServiceInfo')) {
      const stored = await chrome.storage.local.get(['campusNetworkReconnectEnabled',
        'campusNetworkReconnectIntervalSeconds','campusNetworkReconnectNotifyOnSuccess','campusNetworkReconnectStatus']);
      element('campusNetworkReconnectEnabled').checked = stored.campusNetworkReconnectEnabled === true;
      element('campusNetworkReconnectNotifyOnSuccess').checked = stored.campusNetworkReconnectNotifyOnSuccess !== false;
      setIntervalEditor(stored.campusNetworkReconnectIntervalSeconds);
      updateDisabledState();
      renderStatus(stored.campusNetworkReconnectStatus);
      return;
    }
    const stored = await chrome.storage.local.get([
      'campusNetworkReconnectAccount',
      'campusNetworkReconnectPassword',
      SERVICE_INFO_KEY,
      SERVICE_ACCOUNTS_KEY,
      'username'
    ]);
    element('campusNetworkReconnectAccount').value =
      String(stored.campusNetworkReconnectAccount || stored.username || '');
    element('campusNetworkReconnectPassword').value = String(stored.campusNetworkReconnectPassword || '');
    renderServiceInfo(stored[SERVICE_INFO_KEY] || null);
    await renderServiceAccounts();
    global.BjtuOptionTips.bindBalanceQr(element('campusNetworkServiceBalance'), renderPayQr);
    const savedAccount = stored[SERVICE_INFO_KEY]?.userName || element('campusNetworkServiceAccountSelect').value;
    if (stored[SERVICE_ACCOUNTS_KEY]?.[savedAccount]) void refreshServiceInfo({ silent: true, savedAccount });
  }

  async function reset() {
    await chrome.storage.local.set({
      campusNetworkReconnectEnabled: false,
      campusNetworkReconnectIntervalSeconds: DEFAULT_INTERVAL_SECONDS,
      campusNetworkReconnectNotifyOnSuccess: true
    });
    await chrome.storage.local.remove(SERVICE_INFO_KEY);
    if (!element('campusNetworkReconnectEnabled')) return;
    element('campusNetworkReconnectEnabled').checked = false;
    element('campusNetworkReconnectNotifyOnSuccess').checked = true;
    setIntervalEditor(DEFAULT_INTERVAL_SECONDS);
    updateDisabledState();
    renderStatus(null);
  }

  global.BjtuCampusnetOptions = { init, reset };
  global.BjtuOptionsModules?.register('campusnet', global.BjtuCampusnetOptions);
})(globalThis);
