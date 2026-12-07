(function initEcardOptionsModule(global) {
  'use strict';

  const functionalPage = !!document.querySelector('[data-module-page="ecard"]');

  const element = (id) => document.getElementById(id);
  const system = () => global.BjtuEcardSystem;

  let initialized = false;
  let busy = '';
  let captchaRequestId = 0;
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

  function focusCaptcha() {
    const input = element('ecardCaptcha');
    if (input instanceof HTMLInputElement) input.focus();
  }

  async function doLogin() {
    if (busy) return;
    const idserial = String(element('ecardIdserial')?.value || '').trim();
    const password = String(element('ecardPassword')?.value || '');
    const captcha = String(element('ecardCaptcha')?.value || '').trim();
    if (!idserial) {
      setStatus('请输入学号。', 'error');
      return;
    }
    if (!password) {
      setStatus('请输入密码。', 'error');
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
      if (!state.openid) {
        setStatus('请先登录一卡通。', 'error');
        await loadCaptcha({ quiet: true });
        focusCaptcha();
        return;
      }
      const profile = await system().fetchCardInfo();
      renderProfile(profile);
      setStatus('余额已刷新。', 'success');
    } catch (error) {
      const message = String(error?.message || error);
      setStatus(message, 'error');
      if (error?.code === 'login-required') {
        renderProfile(null);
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
    const captchaInput = element('ecardCaptcha');
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    await loadCaptcha({ quiet: true });
  }

  function bindEvents() {
    element('ecardLoginBtn')?.addEventListener('click', () => { void doLogin(); });
    element('ecardRefreshBtn')?.addEventListener('click', () => { void doRefresh(); });
    element('ecardLogoutBtn')?.addEventListener('click', () => { void doLogout(); });
    element('ecardCaptchaRefresh')?.addEventListener('click', () => { void loadCaptcha(); });
    element('ecardCaptchaImage')?.addEventListener('click', () => { void loadCaptcha(); });
    element('ecardCaptcha')?.addEventListener('keydown', (event) => {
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
  }

  async function init(options = {}) {
    if (initialized) return true;
    initialized = true;
    setMessage = typeof options.setMessage === 'function' ? options.setMessage : setMessage;
    bindEvents();
    const state = await system().readState();
    const idInput = element('ecardIdserial');
    const passwordInput = element('ecardPassword');
    if (idInput instanceof HTMLInputElement) idInput.value = state.idserial;
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = state.password;
    renderProfile(state.profile);
    // 验证码加载可能较慢，不阻塞选项页初始化。
    void loadCaptcha({ quiet: true });
    if (functionalPage && state.openid) {
      await doRefresh({ silent: true });
    }
    return true;
  }

  async function reset() {
    await system().clearAll();
    renderProfile(null);
    const idInput = element('ecardIdserial');
    const passwordInput = element('ecardPassword');
    const captchaInput = element('ecardCaptcha');
    if (idInput instanceof HTMLInputElement) idInput.value = '';
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    if (captchaInput instanceof HTMLInputElement) captchaInput.value = '';
    setStatus('');
    void loadCaptcha({ quiet: true });
  }

  global.BjtuEcardOptions = { init, reset };
  global.BjtuOptionsModules?.register('ecard', global.BjtuEcardOptions);
})(globalThis);
