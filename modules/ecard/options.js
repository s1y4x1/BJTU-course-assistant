(function initEcardOptionsModule(global) {
  'use strict';

  const element = (id) => document.getElementById(id);
  const system = () => global.BjtuEcardSystem;
  const WECHAT_RECHARGE_URL = 'https://wxaurl.cn/RLEw5IMZRKl';

  let initialized = false;
  let currentIdentity = null;
  let storageListenerBound = false;
  let busy = '';
  let captchaRequestId = 0;
  let accounts = [];
  let lastRecognizedCaptcha = '';
  let ocrAutoSubmitBudget = 1;
  let loginExpired = false;
  let setMessage = () => {};
  let disposePayQrArt = null;
  const captchaApi = () => global.BjtuEcardCaptcha;
  let tradeSerial=0;
  async function loadTrades(profile) {
    const table=element('ecardTradeRows');if(!table)return;
    const serial=++tradeSerial;
    const status=text=>{table.replaceChildren();const tr=table.insertRow(),cell=tr.insertCell();cell.colSpan=5;cell.textContent=text;};
    status('正在读取交易明细…');
    try {
      const rows=await system().fetchTransactions({idserial:profile.idserial});
      if(serial!==tradeSerial)return;
      table.replaceChildren();
      for(const item of rows){
        const tr=table.insertRow();
        const amount=value=>value===null||value===undefined?'—':system().formatBalance(value);
        for(const value of [item.mername || '—',amount(item.txamt),'',item.txname || '—',amount(item.balance)])tr.insertCell().textContent=value;
        tr.cells[2].innerHTML=global.BjtuDateTime.html(new Date(Number(item.txdate)));
      }
      if(!rows.length)status('暂无交易明细');
    }catch(error){if(serial===tradeSerial)status(String(error?.message || error));}
  }

  const DEFAULT_LABELS = {
    login: '登录',
    refresh: '刷新余额'
  };

  const TOAST_LABEL = '一卡通';
  function formatToastText(text) {
    const value = String(text ?? '');
    if (!value.trim() || value.includes(TOAST_LABEL)) return value;
    return `${TOAST_LABEL}：${value}`;
  }

  function setStatus(text, kind = '') {
    if (!text || /openid\s*无效[，,]?\s*页面丢失[!！]?/i.test(String(text))) return;
    setMessage(formatToastText(String(text)),kind !== 'error',{type:kind === 'busy' ? 'info' : undefined,loading:kind === 'busy'});
  }

  function setBusy(kind = '') {
    busy = kind;
    const loginButton = element('ecardLoginBtn');
    const refreshButton = element('ecardRefreshBtn');
    const logoutButton = element('ecardLogoutBtn');
    if (loginButton instanceof HTMLButtonElement) {
      loginButton.disabled = !!kind;
      loginButton.textContent = kind === 'login' ? '登录中…' : DEFAULT_LABELS.login;
    }
    if (refreshButton instanceof HTMLButtonElement) {
      refreshButton.disabled = !!kind;
      refreshButton.textContent = kind === 'refresh'
        ? '刷新中…'
        : (kind === 'logout' ? '退出中…' : DEFAULT_LABELS.refresh);
    }
    if (logoutButton instanceof HTMLButtonElement) logoutButton.disabled = !!kind;
  }

  function formatTime(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
    try {
      return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
    } catch {
      return '';
    }
  }

  function renderProfile(profile) {
    currentIdentity = profile?.idserial ? {username:profile.idserial,name:profile.name} : null;
    const nameNode = element('ecardName');
    const balanceNode = element('ecardBalance');
    const metaNode = element('ecardProfileMeta');
    if (!profile || typeof profile !== 'object') {
      tradeSerial++;element('ecardTradeRows')?.replaceChildren();
      if (nameNode) nameNode.textContent = '未登录';
      if (balanceNode) balanceNode.textContent = '—';
      if (metaNode) metaNode.textContent = '';
      return;
    }
    if (nameNode) nameNode.textContent = String(profile.name || '未读取到姓名');
    const balanceText = String(profile.balanceText || '')
      || system()?.formatBalance(profile.balance)
      || '—';
    if (balanceNode) balanceNode.textContent = balanceText;
    if (metaNode) {
      const parts = [];
      if (profile.idserial) parts.push(`学号 ${profile.idserial}`);
      const time = formatTime(profile.updatedAt);
      if (time) parts.push(`更新于 ${time}`);
      metaNode.textContent = parts.join(' · ');
    }
  }

  async function maybeAutoRecognizeCaptcha() {
    const api = captchaApi();
    const image = element('ecardCaptchaImage');
    const input = element('ecardCaptcha');
    if (!api || !(image instanceof HTMLImageElement) || !(input instanceof HTMLInputElement)) return;
    if (!image.src || image.src === lastRecognizedCaptcha) return;
    if (element('ecardLoginFields')?.hidden) return;
    if (!await api.hasModel().catch(() => false)) {
      await global.BjtuModuleRegistry.loadScript('core/captcha-dialog.js');
      const result=await global.BjtuCaptchaDialog.open({feature:'ecard'});
      if (result.completed) { lastRecognizedCaptcha=''; void maybeAutoRecognizeCaptcha(); }
      return;
    }
    const source = image.src;
    if (source === lastRecognizedCaptcha) return;
    lastRecognizedCaptcha = source;
    const initialValue = input.value;
    input.placeholder = '正在识别验证码…';
    try {
      const code = String(await api.recognize(source) || '').replace(/\s+/g, '').slice(0, 8);
      if (image.src !== source || input.value !== initialValue || element('ecardLoginFields')?.hidden) return;
      if (!code) throw new Error('未识别出字符');
      input.value = code;
      input.placeholder = '输入图片中的字符';
      input.focus();
      if (code.length === 4 && ocrAutoSubmitBudget > 0 && canAutoLogin()) {
        ocrAutoSubmitBudget -= 1;
        void doLogin();
      }
    } catch (error) {
      if (image.src === source) input.placeholder = `识别失败：${String(error?.message || error)}`;
    }
  }

  function setAccountOptions({ currentStudentId = '', preferredId = '' } = {}) {    const select = element('ecardAccountSelect');
    if (!(select instanceof HTMLSelectElement)) return;
    select.replaceChildren();
    const usable = accounts.filter((account) => account.hasPassword);
    if (!accounts.length) {
      select.append(new Option('暂无已保存账号', ''));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    for (const account of accounts) {
      const label = [account.studentId, account.userName].filter(Boolean).join(' ');
      const option = new Option(label, account.studentId);
      option.disabled = !account.hasPassword;
      select.append(option);
    }
    const candidates = [preferredId, currentStudentId].filter(Boolean);
    const chosen = candidates.find((id) => usable.some((account) => account.studentId === id))
      || String(usable[0]?.studentId || '');
    select.value = chosen;
  }

  async function refreshAccounts(preferredId = '') {
    try {
      const result = await system().listAcademicAccounts();
      accounts = result.accounts;
      const select = element('ecardAccountSelect');
      const previous = select instanceof HTMLSelectElement ? select.value : '';
      setAccountOptions({
        currentStudentId: result.currentStudentId,
        preferredId: preferredId || previous
      });
      return result;
    } catch (error) {
      setStatus(`读取教务系统账号失败：${String(error?.message || error)}`, 'error');
      return null;
    }
  }

  async function loadCaptcha({ quiet = false } = {}) {
    const image = element('ecardCaptchaImage');
    if (!(image instanceof HTMLImageElement)) return;
    const requestId = ++captchaRequestId;
    const input = element('ecardCaptcha');
    if (input && !quiet) input.placeholder = '正在加载验证码…';
    try {
      // 先取登录页公钥（同时建立会话），避免登录时再请求登录页导致验证码会话失效
      await system().resolvePublicKey().catch(() => '');
      const dataUrl = await system().fetchCaptcha();
      if (requestId !== captchaRequestId) return;
      image.src = dataUrl;
      lastRecognizedCaptcha = '';
      if (input) { input.value=''; input.placeholder='输入图片中的字符'; }
      image.hidden = false;
      void maybeAutoRecognizeCaptcha();
    } catch (error) {
      if (requestId !== captchaRequestId) return;
      image.hidden = true;
      image.removeAttribute('src');
      if (input) input.placeholder = String(error?.message || error);
    }
  }

  // hidden：未登录，仅显示「使用账号密码登录」
  // captcha：切换已保存账号后，只显示验证码输入框
  // password：使用账号密码登录，显示学工号/教工号和密码输入框
  function setLoginMode(mode) {
    const fields = element('ecardLoginFields');
    const credentials = element('ecardCredentialFields');
    const showLoginButton = element('ecardShowLoginBtn');
    if (fields instanceof HTMLElement) fields.hidden = mode === 'hidden';
    if (credentials instanceof HTMLElement) credentials.hidden = mode !== 'password';
    if (showLoginButton instanceof HTMLElement) showLoginButton.hidden = mode === 'password';
  }

  function setSessionState(loggedIn) {
    if (!loggedIn) currentIdentity = null;
    const refreshButton = element('ecardRefreshBtn');
    const logoutButton = element('ecardLogoutBtn');
    if (refreshButton instanceof HTMLElement) refreshButton.hidden = !loggedIn;
    if (logoutButton instanceof HTMLElement) logoutButton.hidden = !loggedIn;
    setLoginMode('hidden');
  }

  function syncSelectedAccountId() {
    const select = element('ecardAccountSelect');
    const idInput = element('ecardIdserial');
    const selected = select instanceof HTMLSelectElement ? String(select.value || '') : '';
    if (idInput instanceof HTMLInputElement && selected) idInput.value = selected;
  }

  async function enterPasswordMode() {
    setLoginMode('password');
    ocrAutoSubmitBudget = 1;
    syncSelectedAccountId();
    setStatus('');
    void loadCaptcha();
    const idInput = element('ecardIdserial');
    if (idInput instanceof HTMLInputElement) idInput.focus();
  }

  async function enterCaptchaOnlyMode() {
    setLoginMode('captcha');
    ocrAutoSubmitBudget = 1;
    syncSelectedAccountId();
    const passwordInput = element('ecardPassword');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    setStatus('');
    void loadCaptcha();
    focusCaptcha();
  }

  async function tryLoadProfile({ openid = '', idserial = '', viaSession = false } = {}) {
    try {
      const profile = await system().fetchCardInfo({
        openid,
        idserial,
        allowEmptyOpenid: viaSession
      });
      renderProfile(profile);
      void loadTrades(profile);
      setSessionState(true);
      if (viaSession) setStatus('已使用一卡通网站的登录状态读取余额', 'success');
      return true;
    } catch (error) {
      if (error?.code === 'login-required') {
        loginExpired = true;
        await system().clearSession({ clearCookies: false });
        setSessionState(false);
        return false;
      }
      setStatus(String(error?.message || error), 'error');
      return false;
    }
  }

  function focusCaptcha() {
    const input = element('ecardCaptcha');
    if (input instanceof HTMLInputElement) input.focus();
  }

  async function recoverExpiredLogin() {
    setBusy('');
    const state=await system().readState();
    const id=selectedAccountId() || state.idserial || String(element('ecardIdserial')?.value || '').trim();
    if(!id)return;
    try { await system().getAcademicAccountPassword(id); }
    catch { await enterPasswordMode();setStatus('登录已失效，请填写密码后登录','error');return; }
    if(element('ecardIdserial'))element('ecardIdserial').value=id;
    lastRecognizedCaptcha='';
    await enterCaptchaOnlyMode();
  }

  function selectedAccountId() {
    const select = element('ecardAccountSelect');
    return select instanceof HTMLSelectElement ? String(select.value || '') : '';
  }

  function canAutoLogin() {
    return !busy && (element('ecardCredentialFields')?.hidden === true
      || !!String(element('ecardPassword')?.value || ''));
  }

  async function doLogin() {
    if (busy) return;
    const idInput = element('ecardIdserial');
    const passwordInput = element('ecardPassword');
    const idserial = String(idInput?.value || '').trim() || selectedAccountId();
    let password = String(passwordInput?.value || '');
    const captcha = String(element('ecardCaptcha')?.value || '').trim();
    if (!idserial) {
      setStatus('请输入学工号/教工号', 'error');
      return;
    }
    if (!password) {
      try {
        password = await system().getAcademicAccountPassword(idserial);
      } catch {
        setStatus('请输入密码', 'error');
        return;
      }
    }
    if (!captcha) {
      element('ecardCaptcha').placeholder = '请输入验证码';
      focusCaptcha();
      return;
    }
    setBusy('login');
    setStatus('正在登录一卡通…', 'busy');
    try {
      const { openid } = await system().login({ idserial, password, captcha });
      setStatus('登录成功，正在读取一卡通信息…', 'busy');
      const profile = await system().fetchCardInfo({ openid, idserial });
      renderProfile(profile);
      void loadTrades(profile);
      setSessionState(true);
      const captchaInput = element('ecardCaptcha');
      if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
      if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
      setStatus('登录成功，已读取一卡通余额', 'success');
      await loadCaptcha({ quiet: true });
    } catch (error) {
      const message = String(error?.message || error);
      const rawMessage = String(error?.rawMessage || '');
      const captchaInput = element('ecardCaptcha');
      const passwordInput = element('ecardPassword');
      const captchaWrong = /验证码/.test(message) || rawMessage === 'CORE35013';
      const passwordWrong = /密码(?:错误|不正确)|账号或密码/.test(message)
        || ['CORE35015', 'WEB10001'].includes(rawMessage);
      if (captchaWrong && captchaInput instanceof HTMLInputElement) captchaInput.value = '';
      if (passwordWrong && passwordInput instanceof HTMLInputElement) passwordInput.value = '';
      if (!captchaWrong) setStatus(message, 'error');
      // 验证码一次性使用，失败后重新获取
      await loadCaptcha({ quiet: true });
      if (captchaWrong && captchaInput && !captchaInput.value) captchaInput.placeholder=message;
      if (passwordWrong && passwordInput instanceof HTMLInputElement) passwordInput.focus();
      else focusCaptcha();
    } finally {
      setBusy('');
    }
  }

  async function doRefresh({ silent = false } = {}) {
    if (busy) return;
    setBusy('refresh');
    if (!silent) setStatus('正在刷新余额…', 'busy');
    try {
      const state = await system().readState();
      // 已有 openid 时必须以它对应的学号查询，切换下拉账号不影响当前登录态
      const idserial = state.openid
        ? state.idserial
        : (selectedAccountId() || state.idserial);
      let openid = state.openid;
      let viaSession = false;
      if (!openid) {
        const session = await system().detectSession().catch(() => ({ loggedIn: false, openid: '' }));
        if (session.loggedIn) {
          openid = session.openid;
          viaSession = true;
        }
      }
      if (!openid && !viaSession) {
        setSessionState(false);
        await recoverExpiredLogin();
        return;
      }
      if (!idserial) {
        setSessionState(false);
        setStatus('请选择教务系统账号后刷新余额', 'error');
        return;
      }
      const profile = await system().fetchCardInfo({
        openid,
        idserial,
        allowEmptyOpenid: true
      });
      renderProfile(profile);
      void loadTrades(profile);
      setSessionState(true);
      setStatus(viaSession ? '已使用一卡通网站的登录状态刷新余额' : '余额已刷新', 'success');
    } catch (error) {
      const message = String(error?.message || error);
      if (!silent) setStatus(message, 'error');
      if (error?.code === 'login-required') {
        renderProfile(null);
        setSessionState(false);
        await recoverExpiredLogin();
      }
    } finally {
      setBusy('');
    }
  }

  async function doLogout() {
    if (busy) return;
    setBusy('logout');
    setStatus('正在退出登录…', 'busy');
    try {
      await system().logout();
      renderProfile(null);
      setSessionState(false);
      setStatus('已退出登录');
      const captchaInput = element('ecardCaptcha');
      if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    } finally {
      setBusy('');
    }
  }

  async function initReminderSettings() {
    const settings = await chrome.storage.local.get(['ecardLowBalanceNotificationEnabled','ecardLowBalanceThreshold']);
    element('ecardLowBalanceNotificationEnabled').checked = settings.ecardLowBalanceNotificationEnabled !== false;
    element('ecardLowBalanceThreshold').value = String(settings.ecardLowBalanceThreshold ?? 20);
    element('ecardLowBalanceNotificationEnabled')?.addEventListener('change',async event=>{
      await chrome.storage.local.set({ecardLowBalanceNotificationEnabled:event.target.checked});
      await chrome.storage.local.remove('ecardLowBalanceNotified');
    });
    element('ecardLowBalanceThreshold')?.addEventListener('change',async event=>{
      const input=event.target, value=Number(input.value);
      if (!input.value.trim() || !input.checkValidity() || !Number.isFinite(value)) {
        const stored=await chrome.storage.local.get('ecardLowBalanceThreshold');
        input.value=String(stored.ecardLowBalanceThreshold ?? 20);
        setMessage('请输入不小于0、最多两位小数的余额阈值',false);return;
      }
      await chrome.storage.local.set({ecardLowBalanceThreshold:value});
    });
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
    const image = element('ecardWechatPayQr');
    if (!(image instanceof HTMLImageElement)) return;
    const status = element('ecardWechatPayQrStatus');
    const qrState = state => {
      status.hidden = state === 'ready';
      status.textContent = state === 'loading'
        ? '正在加载 QR-Art…'
        : state === 'original'
          ? 'QR-Art 暂不可用，当前为普通二维码'
          : '';
    };
    qrState('loading');
    try {
      await global.BjtuModuleRegistry.loadScript('QR/vendor/qrcode.min.js');
      const canvas = buildQrCanvas(WECHAT_RECHARGE_URL, 240);
      image.src = canvas.toDataURL('image/png');
      image.hidden = false;
      await Promise.all(['QR/vendor/jsQR.min.js', 'QR/lepao-qr-art.js'].map(path => global.BjtuModuleRegistry.loadScript(path)));
      disposePayQrArt?.();
      disposePayQrArt = global.BjtuLepaoQrArt.enhance(image, WECHAT_RECHARGE_URL, 'wechat', { onState: qrState });
    } catch (error) {
      qrState('original');
      console.warn('[bjtu] 一卡通充值二维码生成失败：', error);
    }
  }

  function bindEvents() {
    element('ecardLoginBtn')?.addEventListener('click', () => { void doLogin(); });
    element('ecardRefreshBtn')?.addEventListener('click', () => { void doRefresh(); });
    element('ecardLogoutBtn')?.addEventListener('click', () => { void doLogout(); });
    element('ecardShowLoginBtn')?.addEventListener('click', () => { void enterPasswordMode(); });
    element('ecardCaptchaImage')?.addEventListener('click', () => { void loadCaptcha(); });
    element('ecardIdserial')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void doLogin();
      }
    });
    element('ecardPassword')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void doLogin();
      }
    });
    element('ecardAccountSelect')?.addEventListener('change', () => {
      void (async () => {
        // 切换已保存账号只改变待登录账号，不清除当前登录态和已读取的资料
        const passwordInput = element('ecardPassword');
        if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
        await enterCaptchaOnlyMode();
      })();
    });
    element('ecardCaptcha')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void doLogin();
      }
    });
    element('ecardCaptcha')?.addEventListener('input', (event) => {
      if (event.isTrusted) ocrAutoSubmitBudget = 1;
      const input = element('ecardCaptcha');
      const value = input instanceof HTMLInputElement ? String(input.value || '').trim() : '';
      if (value.length >= 4 && canAutoLogin()) void doLogin();
    });
    if (!storageListenerBound && chrome.storage?.onChanged) {
      storageListenerBound = true;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (!changes.academicSystemAccounts && !changes.ecardIdserial) return;
        void refreshAccounts();
      });
    }
  }

  async function init(options = {}) {
    if (initialized) return true;
    initialized = true;
    setMessage = typeof options.setMessage === 'function'
      ? (text, ok = true, extra = {}) => options.setMessage(formatToastText(text), ok, extra)
      : setMessage;
    if (!element('ecardProfile')) {
      await initReminderSettings();
      return true;
    }
    if ((await global.BjtuModuleRegistry.ready).captcha) {
      for (const path of ['core/stream-response.js','core/asset-store.js','modules/captcha/ecard-charset.js','modules/captcha/ecard.js']) {
        await global.BjtuModuleRegistry.loadScript(path);
      }
    }
    bindEvents();
    const state = await system().readState();
    renderProfile(state.profile);
    await refreshAccounts(state.idserial);
    setSessionState(false);
    global.BjtuOptionTips.bindBalanceQr(element('ecardBalance'), renderPayQr);
    let loaded = false;
    let siteSession = { loggedIn: false, openid: '' };
    if (state.openid) {
      loaded = await tryLoadProfile({ openid: state.openid, idserial: state.idserial });
    }
    if (!loaded) {
      // 用户在浏览器里已登录一卡通时，直接复用网站 Cookie 读取余额
      siteSession = await system().detectSession().catch(() => ({ loggedIn: false, openid: '' }));
      const idserial = selectedAccountId() || state.idserial;
      if (siteSession.loggedIn && idserial) {
        loaded = await tryLoadProfile({
          openid: siteSession.openid,
          idserial,
          viaSession: true
        });
      }
      if (!loaded && await system().hasSessionCookie().catch(() => false)) {
        // 主页可能拿不到 openid，再直接尝试一次站点会话
        if (idserial) loaded = await tryLoadProfile({ openid: '', idserial, viaSession: true });
      }
    }
    if (!loaded) {
      const latest = await system().readState();
      const stillLoggedIn = !!latest.openid || siteSession.loggedIn;
      setSessionState(stillLoggedIn);
      const idserial = selectedAccountId() || latest.idserial;
      if (stillLoggedIn) setStatus('已登录，但本次未能读取余额，可点「刷新余额」重试', 'error');
      else if (!idserial) setStatus('请选择账号或使用账号密码登录', 'error');
      else if (state.openid) setStatus('登录已过期，请重新登录', 'error');
      else setStatus('');
    } else {
      setSessionState(true);
    }
    if (!loaded && (loginExpired || state.idserial)) await recoverExpiredLogin();
    return true;
  }

  async function reset() {
    await chrome.storage.local.remove(['ecardLowBalanceNotificationEnabled','ecardLowBalanceThreshold','ecardLowBalanceNotified']);
    if(element('ecardLowBalanceNotificationEnabled'))element('ecardLowBalanceNotificationEnabled').checked=true;
    if(element('ecardLowBalanceThreshold'))element('ecardLowBalanceThreshold').value='20';
    await system().clearAll();
    if (!element('ecardProfile')) return;
    renderProfile(null);
    const captchaInput = element('ecardCaptcha');
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    const passwordInput = element('ecardPassword');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    setStatus('');
    await refreshAccounts();
    setSessionState(false);
  }

  global.BjtuEcardOptions = { init, reset, currentIdentity:()=>currentIdentity };
  global.BjtuOptionsModules?.register('ecard', global.BjtuEcardOptions);
})(globalThis);
