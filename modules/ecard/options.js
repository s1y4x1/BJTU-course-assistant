(function initEcardOptionsModule(global) {
  'use strict';

  const element = (id) => document.getElementById(id);
  const system = () => global.BjtuEcardSystem;

  let initialized = false;
  let storageListenerBound = false;
  let busy = '';
  let captchaRequestId = 0;
  let accounts = [];
  let ocrBusy = false;
  let lastRecognizedCaptcha = '';
  let ocrAutoSubmitBudget = 1;
  let setMessage = () => {};
  const CAPTCHA_OCR_KEY = 'ecardCaptchaRecognitionEnabled';
  const captchaApi = () => global.BjtuEcardCaptcha;

  const DEFAULT_LABELS = {
    login: '登录并读取',
    refresh: '刷新余额'
  };

  function setStatus(text, kind = '') {
    const node = element('ecardStatus');
    if (!(node instanceof HTMLElement)) return;
    node.textContent = String(text || '');
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('success', kind === 'success');
    node.classList.toggle('busy', kind === 'busy');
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
    const nameNode = element('ecardName');
    const balanceNode = element('ecardBalance');
    const metaNode = element('ecardProfileMeta');
    if (!profile || typeof profile !== 'object') {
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

  async function refreshOcrState() {
    const toggle = element('ecardCaptchaRecognitionEnabled');
    const download = element('ecardCaptchaModelDownload');
    const remove = element('ecardCaptchaModelDelete');
    const status = element('ecardCaptchaModelStatus');
    const api = captchaApi();
    const installed = !!api && await api.hasModel().catch(() => false);
    if (download instanceof HTMLButtonElement) download.hidden = installed || ocrBusy;
    if (remove instanceof HTMLButtonElement) remove.hidden = !installed || ocrBusy;
    if (download instanceof HTMLButtonElement) download.disabled = ocrBusy;
    if (remove instanceof HTMLButtonElement) remove.disabled = ocrBusy;
    if (toggle instanceof HTMLInputElement) toggle.disabled = ocrBusy;
    if (status instanceof HTMLElement && !ocrBusy) {
      status.classList.remove('error');
      status.textContent = installed ? '识别模型已就绪' : '识别模型未下载';
    }
    return installed;
  }

  async function maybeAutoRecognizeCaptcha() {
    const api = captchaApi();
    const image = element('ecardCaptchaImage');
    const input = element('ecardCaptcha');
    if (!api || !(image instanceof HTMLImageElement) || !(input instanceof HTMLInputElement)) return;
    if (!image.src || image.src === lastRecognizedCaptcha) return;
    if (element('ecardLoginFields')?.hidden) return;
    const stored = await chrome.storage.local.get([CAPTCHA_OCR_KEY]).catch(() => ({}));
    if (stored?.[CAPTCHA_OCR_KEY] !== true) return;
    if (!await api.hasModel().catch(() => false)) return;
    const source = image.src;
    lastRecognizedCaptcha = source;
    try {
      const code = String(await api.recognize(source) || '').replace(/\s+/g, '').slice(0, 8);
      if (!code) return;
      input.value = code;
      setStatus(`已自动识别验证码：${code}`, 'success');
      input.focus();
      if (code.length === 4 && ocrAutoSubmitBudget > 0 && !busy) {
        ocrAutoSubmitBudget -= 1;
        void doLogin();
      }
    } catch (error) {
      setStatus(`验证码识别失败：${String(error?.message || error)}`, 'error');
    }
  }

  async function downloadOcrModel() {
    const api = captchaApi();
    if (!api || ocrBusy) return;
    ocrBusy = true;
    const status = element('ecardCaptchaModelStatus');
    try {
      if (status instanceof HTMLElement) {
        status.classList.remove('error');
        status.textContent = '正在下载识别模型…';
      }
      await api.downloadModel(({ loaded, total }) => {
        if (!(status instanceof HTMLElement)) return;
        const percent = total > 0 ? Math.min(100, Math.round(loaded / total * 100)) : 0;
        status.textContent = `正在下载识别模型 ${percent}%`;
      });
      await chrome.storage.local.set({ [CAPTCHA_OCR_KEY]: true });
      const toggle = element('ecardCaptchaRecognitionEnabled');
      if (toggle instanceof HTMLInputElement) toggle.checked = true;
      lastRecognizedCaptcha = '';
    } catch (error) {
      if (status instanceof HTMLElement) {
        status.textContent = `下载失败：${String(error?.message || error)}`;
        status.classList.add('error');
      }
      return;
    } finally {
      ocrBusy = false;
      await refreshOcrState();
    }
    void maybeAutoRecognizeCaptcha();
  }

  async function deleteOcrModel() {
    const api = captchaApi();
    if (!api || ocrBusy) return;
    ocrBusy = true;
    try {
      await api.deleteModel();
      lastRecognizedCaptcha = '';
    } finally {
      ocrBusy = false;
      await refreshOcrState();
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
    if (!quiet) setStatus('正在加载验证码…', 'busy');
    try {
      // 先取登录页公钥（同时建立会话），避免登录时再请求登录页导致验证码会话失效。
      await system().resolvePublicKey().catch(() => '');
      const dataUrl = await system().fetchCaptcha();
      if (requestId !== captchaRequestId) return;
      image.src = dataUrl;
      image.hidden = false;
      if (!quiet) setStatus('');
      void maybeAutoRecognizeCaptcha();
    } catch (error) {
      if (requestId !== captchaRequestId) return;
      image.hidden = true;
      image.removeAttribute('src');
      setStatus(String(error?.message || error), 'error');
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
      setSessionState(true);
      setStatus(viaSession ? '已使用一卡通网站的登录状态读取余额。' : '已读取一卡通余额。', 'success');
      return true;
    } catch (error) {
      if (error?.code === 'login-required') {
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

  function selectedAccountId() {
    const select = element('ecardAccountSelect');
    return select instanceof HTMLSelectElement ? String(select.value || '') : '';
  }

  async function doLogin() {
    if (busy) return;
    const idInput = element('ecardIdserial');
    const passwordInput = element('ecardPassword');
    const idserial = String(idInput?.value || '').trim() || selectedAccountId();
    let password = String(passwordInput?.value || '');
    const captcha = String(element('ecardCaptcha')?.value || '').trim();
    if (!idserial) {
      setStatus('请输入学工号/教工号。', 'error');
      return;
    }
    if (!password) {
      try {
        password = await system().getAcademicAccountPassword(idserial);
      } catch {
        setStatus('请输入密码。', 'error');
        return;
      }
    }
    if (!captcha) {
      setStatus('请输入验证码。', 'error');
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
      setSessionState(true);
      const captchaInput = element('ecardCaptcha');
      if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
      if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
      setStatus('登录成功，已读取一卡通余额。', 'success');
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
      setStatus(message, 'error');
      // 验证码一次性使用，失败后重新获取。
      await loadCaptcha({ quiet: true });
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
      // 已有 openid 时必须以它对应的学号查询，切换下拉账号不影响当前登录态。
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
        setStatus('请先登录一卡通，或先在一卡通网站登录。', 'error');
        return;
      }
      if (!idserial) {
        setSessionState(false);
        setStatus('请选择教务系统账号后刷新余额。', 'error');
        return;
      }
      const profile = await system().fetchCardInfo({
        openid,
        idserial,
        allowEmptyOpenid: true
      });
      renderProfile(profile);
      setSessionState(true);
      setStatus(viaSession ? '已使用一卡通网站的登录状态刷新余额。' : '余额已刷新。', 'success');
    } catch (error) {
      const message = String(error?.message || error);
      if (!silent) setStatus(message, 'error');
      if (error?.code === 'login-required') {
        renderProfile(null);
        setSessionState(false);
        if (!silent) setStatus(message, 'error');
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
      setStatus('已退出登录。');
      const captchaInput = element('ecardCaptcha');
      if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    } finally {
      setBusy('');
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
        // 切换已保存账号只改变待登录账号，不清除当前登录态和已读取的资料。
        const passwordInput = element('ecardPassword');
        if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
        await enterCaptchaOnlyMode();
      })();
    });
    element('ecardCaptchaModelDownload')?.addEventListener('click', () => { void downloadOcrModel(); });
    element('ecardCaptchaModelDelete')?.addEventListener('click', () => { void deleteOcrModel(); });
    element('ecardCaptchaRecognitionEnabled')?.addEventListener('change', () => {
      const toggle = element('ecardCaptchaRecognitionEnabled');
      const enabled = toggle instanceof HTMLInputElement && toggle.checked;
      void chrome.storage.local.set({ [CAPTCHA_OCR_KEY]: enabled });
      if (!enabled) return;
      void (async () => {
        if (await captchaApi()?.hasModel?.().catch(() => false)) {
          void maybeAutoRecognizeCaptcha();
        } else {
          setStatus('请先下载验证码识别模型。', 'error');
        }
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
      if (value.length >= 4 && !busy) void doLogin();
    });
    if (!storageListenerBound && chrome.storage?.onChanged) {
      storageListenerBound = true;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || (!changes.academicSystemAccounts && !changes.ecardIdserial)) return;
        void refreshAccounts();
      });
    }
  }

  async function init(options = {}) {
    if (initialized) return true;
    initialized = true;
    setMessage = typeof options.setMessage === 'function' ? options.setMessage : setMessage;
    bindEvents();
    const state = await system().readState();
    renderProfile(state.profile);
    await refreshAccounts(state.idserial);
    const ocrStored = await chrome.storage.local.get([CAPTCHA_OCR_KEY]).catch(() => ({}));
    const ocrToggle = element('ecardCaptchaRecognitionEnabled');
    if (ocrToggle instanceof HTMLInputElement) ocrToggle.checked = ocrStored?.[CAPTCHA_OCR_KEY] === true;
    await refreshOcrState();
    setSessionState(false);
    let loaded = false;
    let siteSession = { loggedIn: false, openid: '' };
    if (state.openid) {
      loaded = await tryLoadProfile({ openid: state.openid, idserial: state.idserial });
    }
    if (!loaded) {
      // 用户在浏览器里已登录一卡通时，直接复用网站 Cookie 读取余额。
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
        // 主页可能拿不到 openid，再直接尝试一次站点会话。
        if (idserial) loaded = await tryLoadProfile({ openid: '', idserial, viaSession: true });
      }
    }
    if (!loaded) {
      const latest = await system().readState();
      const stillLoggedIn = !!latest.openid || siteSession.loggedIn;
      setSessionState(stillLoggedIn);
      const idserial = selectedAccountId() || latest.idserial;
      if (stillLoggedIn) setStatus('已登录，但本次未能读取余额，可点「刷新余额」重试。', 'error');
      else if (!idserial) setStatus('请选择账号或使用账号密码登录。', 'error');
      else if (state.openid) setStatus('登录已过期，请重新登录。', 'error');
      else setStatus('');
    } else {
      setSessionState(true);
    }
    return true;
  }

  async function reset() {
    await system().clearAll();
    await chrome.storage.local.remove(CAPTCHA_OCR_KEY);
    const ocrToggle = element('ecardCaptchaRecognitionEnabled');
    if (ocrToggle instanceof HTMLInputElement) ocrToggle.checked = false;
    renderProfile(null);
    const captchaInput = element('ecardCaptcha');
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    const passwordInput = element('ecardPassword');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    setStatus('');
    await refreshAccounts();
    setSessionState(false);
  }

  global.BjtuEcardOptions = { init, reset };
  global.BjtuOptionsModules?.register('ecard', global.BjtuEcardOptions);
})(globalThis);
