(function initEcardOptionsModule(global) {
  'use strict';

  const element = (id) => document.getElementById(id);
  const system = () => global.BjtuEcardSystem;

  let initialized = false;
  let storageListenerBound = false;
  let busy = '';
  let captchaRequestId = 0;
  let accounts = [];
  let setMessage = () => {};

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

  function setAccountTip(text, error = false) {
    const node = element('ecardAccountTip');
    if (!(node instanceof HTMLElement)) return;
    node.textContent = String(text || '');
    node.classList.toggle('error', !!error);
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
      refreshButton.textContent = kind === 'refresh' ? '刷新中…' : DEFAULT_LABELS.refresh;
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

  function setAccountOptions({ currentStudentId = '', preferredId = '' } = {}) {
    const select = element('ecardAccountSelect');
    if (!(select instanceof HTMLSelectElement)) return;
    select.replaceChildren();
    const usable = accounts.filter((account) => account.hasPassword);
    if (!accounts.length) {
      select.append(new Option('暂无已保存账号', ''));
      select.disabled = true;
      setAccountTip('教务系统还没有已保存账号，请先点「管理账号」登录一次教务系统。', true);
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
    updateAccountTip();
  }

  function updateAccountTip() {
    const select = element('ecardAccountSelect');
    const id = select instanceof HTMLSelectElement ? select.value : '';
    if (!accounts.length) return;
    const account = accounts.find((item) => item.studentId === id);
    if (!account) {
      setAccountTip('请选择一卡通登录账号。');
      return;
    }
    if (!account.hasPassword) {
      setAccountTip('该账号在教务系统中没有保存密码，请先在教务系统中登录一次。', true);
      return;
    }
    setAccountTip('账号和密码来自「教务系统」已保存账号，修改请前往管理账号。');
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
      setAccountTip(`读取教务系统账号失败：${String(error?.message || error)}`, true);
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
    } catch (error) {
      if (requestId !== captchaRequestId) return;
      image.hidden = true;
      image.removeAttribute('src');
      setStatus(String(error?.message || error), 'error');
    }
  }

  function setLoginFieldsVisible(visible) {
    const captchaRow = element('ecardCaptchaRow');
    const loginButton = element('ecardLoginBtn');
    const showLoginButton = element('ecardShowLoginBtn');
    if (captchaRow instanceof HTMLElement) captchaRow.hidden = !visible;
    if (loginButton instanceof HTMLElement) loginButton.hidden = !visible;
    if (showLoginButton instanceof HTMLElement) showLoginButton.hidden = !!visible;
  }

  async function tryLoadProfile({ openid = '', idserial = '', viaSession = false } = {}) {
    try {
      const profile = await system().fetchCardInfo({
        openid,
        idserial,
        allowEmptyOpenid: viaSession
      });
      renderProfile(profile);
      setLoginFieldsVisible(false);
      setStatus(viaSession ? '已使用一卡通网站的登录状态读取余额。' : '已读取一卡通余额。', 'success');
      return true;
    } catch (error) {
      if (error?.code === 'login-required') {
        await system().clearSession({ clearCookies: false });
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
    const idserial = selectedAccountId();
    const captcha = String(element('ecardCaptcha')?.value || '').trim();
    if (!idserial) {
      setStatus('请选择教务系统账号。', 'error');
      return;
    }
    let password = '';
    try {
      password = await system().getAcademicAccountPassword(idserial);
    } catch (error) {
      setStatus(String(error?.message || error), 'error');
      return;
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
      setLoginFieldsVisible(false);
      const captchaInput = element('ecardCaptcha');
      if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
      setStatus('登录成功，已读取一卡通余额。', 'success');
      await loadCaptcha({ quiet: true });
    } catch (error) {
      setStatus(String(error?.message || error), 'error');
      // 验证码一次性使用，失败后重新获取。
      await loadCaptcha({ quiet: true });
      focusCaptcha();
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
      const idserial = selectedAccountId() || state.idserial;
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
        setStatus('请先登录一卡通，或先在一卡通网站登录。', 'error');
        setLoginFieldsVisible(true);
        await loadCaptcha({ quiet: true });
        focusCaptcha();
        return;
      }
      if (!idserial) {
        setStatus('请选择教务系统账号后刷新余额。', 'error');
        return;
      }
      const profile = await system().fetchCardInfo({
        openid,
        idserial,
        allowEmptyOpenid: true
      });
      renderProfile(profile);
      setLoginFieldsVisible(false);
      setStatus(viaSession ? '已使用一卡通网站的登录状态刷新余额。' : '余额已刷新。', 'success');
    } catch (error) {
      const message = String(error?.message || error);
      if (!silent) setStatus(message, 'error');
      if (error?.code === 'login-required') {
        renderProfile(null);
        setLoginFieldsVisible(true);
        if (!silent) setStatus(message, 'error');
        await loadCaptcha({ quiet: true });
        focusCaptcha();
      }
    } finally {
      setBusy('');
    }
  }

  async function doLogout() {
    if (busy) return;
    await system().clearSession();
    renderProfile(null);
    setStatus('已退出登录。');
    setLoginFieldsVisible(true);
    const captchaInput = element('ecardCaptcha');
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    await loadCaptcha({ quiet: true });
  }

  async function openAcademicOptions() {
    await chrome.tabs.create({
      url: chrome.runtime.getURL('modules/academic/options.html')
    }).catch(() => null);
  }

  function bindEvents() {
    element('ecardLoginBtn')?.addEventListener('click', () => { void doLogin(); });
    element('ecardRefreshBtn')?.addEventListener('click', () => { void doRefresh(); });
    element('ecardLogoutBtn')?.addEventListener('click', () => { void doLogout(); });
    element('ecardCaptchaRefresh')?.addEventListener('click', () => { void loadCaptcha(); });
    element('ecardShowLoginBtn')?.addEventListener('click', () => {
      setLoginFieldsVisible(true);
      setStatus('');
      void loadCaptcha();
      focusCaptcha();
    });
    element('ecardCaptchaImage')?.addEventListener('click', () => { void loadCaptcha(); });
    element('ecardOpenAcademicBtn')?.addEventListener('click', () => { void openAcademicOptions(); });
    element('ecardAccountSelect')?.addEventListener('change', () => {
      updateAccountTip();
      setStatus('');
      void (async () => {
        const state = await system().readState();
        if (state.openid && state.idserial && state.idserial !== selectedAccountId()) {
          await system().clearSession();
          renderProfile(null);
          setStatus('已切换账号，请重新登录一卡通。');
        }
      })();
    });
    element('ecardCaptcha')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void doLogin();
      }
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
    setLoginFieldsVisible(true);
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
      setLoginFieldsVisible(true);
      const idserial = selectedAccountId() || state.idserial;
      if (!idserial) setStatus('请先在「教务系统」登录一次以保存账号。', 'error');
      else if (state.openid || siteSession.loggedIn) setStatus('登录已过期，请重新登录。', 'error');
      else setStatus('');
      void loadCaptcha({ quiet: true });
    }
    return true;
  }

  async function reset() {
    await system().clearAll();
    renderProfile(null);
    const captchaInput = element('ecardCaptcha');
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    setStatus('');
    await refreshAccounts();
    void loadCaptcha({ quiet: true });
  }

  global.BjtuEcardOptions = { init, reset };
  global.BjtuOptionsModules?.register('ecard', global.BjtuEcardOptions);
})(globalThis);
