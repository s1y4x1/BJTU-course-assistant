(function initSsoOptionsModule(global) {
  'use strict';

  const LOGIN_NAME_KEY = 'ssoLoginName';
  const SWITCH_MIS_LOGOUT_KEY = 'casSwitchMisLogoutEnabled';
  const SSO_SWITCH_MIS_LOGOUT_KEY = 'ssoSwitchMisLogoutEnabled';
  const PLATFORM_KEY = 'casLoginPlatform';
  const SSO_DEFAULT_APPLIED_KEY = 'casSsoDefaultApplied';
  let platform = 'SSO';

  let initialized = false;
  let context = null;
  let setMessage = () => {};

  const element = (id) => document.getElementById(id);
  const send = (type, payload) => chrome.runtime.sendMessage({ type, payload })
    .catch((error) => ({ ok: false, message: String(error?.message || error) }));

  function applyPlatform(value) {
    platform = value === 'CAS' ? 'CAS' : 'SSO';
    document.querySelectorAll('input[name="casLoginPlatform"]').forEach((radio) => {
      radio.checked = radio.value === platform;
    });
    document.querySelectorAll('[data-sso-platform]').forEach((row) => {
      row.hidden = row.dataset.ssoPlatform !== platform;
    });
  }

  function promptCaptcha(result) {
    element('ssoCaptchaTitle').textContent = result?.system === 'SSO' ? '输入 SSO 验证码' : '输入 CAS 验证码';
    const modal = element('ssoCaptchaModal');
    const image = element('ssoCaptchaImage');
    const input = element('ssoCaptchaAnswer');
    const message = element('ssoCaptchaMessage');
    const submit = element('ssoCaptchaSubmit');
    const cancel = element('ssoCaptchaCancel');
    if (!(modal instanceof HTMLElement)
        || !(image instanceof HTMLImageElement)
        || !(input instanceof HTMLInputElement)
        || !(submit instanceof HTMLButtonElement)
        || !(cancel instanceof HTMLButtonElement)) {
      return Promise.resolve(null);
    }
    image.src = String(result?.captchaImage || '');
    image.alt = result?.system === 'SSO' ? 'SSO 登录验证码' : 'CAS 登录验证码';
    input.value = '';
    if (message instanceof HTMLElement) {
      message.textContent = String(result?.message || '请输入图片中的验证码');
    }
    modal.hidden = false;
    return new Promise((resolve) => {
      const finish = (value) => {
        submit.removeEventListener('click', onSubmit);
        cancel.removeEventListener('click', onCancel);
        input.removeEventListener('keydown', onKeydown);
        modal.hidden = true;
        resolve(value);
      };
      const onSubmit = () => {
        const answer = input.value.trim();
        if (!answer) {
          input.focus();
          return;
        }
        finish(answer);
      };
      const onCancel = () => finish(null);
      const onKeydown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onSubmit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      };
      submit.addEventListener('click', onSubmit);
      cancel.addEventListener('click', onCancel);
      input.addEventListener('keydown', onKeydown);
      setTimeout(() => input.focus(), 0);
    });
  }

  async function completeCaptchaChallenge(initialResult, onSubmit) {
    let result = initialResult;
    while (result?.code === 'CAPTCHA_INPUT_REQUIRED') {
      const challengeId = String(result?.challengeId || '');
      const answer = await promptCaptcha(result);
      if (answer === null) {
        await send('CAS_CANCEL_CAPTCHA', { challengeId });
        throw new Error('已取消输入验证码');
      }
      onSubmit?.();
      result = await send('CAS_SUBMIT_CAPTCHA', { challengeId, captchaAnswer: answer });
    }
    return result;
  }

  async function performLogin(type, payload) {
    if (!type.startsWith('CAS_')) return completeCaptchaChallenge(await send(type, payload));
    const requestId = crypto.randomUUID();
    let loginName = String(payload?.loginName || '');
    const showProgress = (recognizing = false) => {
      setMessage(`正在登录 CAS（${loginName}）${recognizing ? '，正在识别验证码' : ''}…`, true, {
        type: 'info', loading: true, persistent: true
      });
    };
    const onStatus = (message) => {
      const status = message?.payload;
      if (message?.type !== 'CAS_SYSTEM_STATUS' || status?.status !== 'login-progress' || status.requestId !== requestId) return;
      loginName = status.loginName;
      showProgress(status.stage === 'recognizing-captcha');
    };
    chrome.runtime.onMessage.addListener(onStatus);
    try {
      return await completeCaptchaChallenge(await send(type, { ...payload, requestId }), () => showProgress());
    } finally {
      chrome.runtime.onMessage.removeListener(onStatus);
    }
  }

  function renderAccounts(value) {
    const select = element('ssoAccountSelect');
    if (!(select instanceof HTMLSelectElement)) return;
    const accounts = Array.isArray(value?.accounts) ? value.accounts : [];
    const selected = String(value?.loginName || '');
    select.replaceChildren();
    if (!accounts.length) {
      select.append(new Option('暂无已保存账号', ''));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    for (const account of accounts) {
      const id = String(account?.loginName || '');
      const option = new Option([id, account?.userName].filter(Boolean).join(' '), id);
      option.disabled = !account?.hasPassword && id !== selected;
      select.append(option);
    }
    select.value = accounts.some((account) => String(account?.loginName) === selected)
      ? selected
      : String(accounts[0]?.loginName || '');
  }

  async function refreshContext() {
    const result = await send('CAS_GET_CONTEXT');
    if (result?.ok) context = result;
    const input = element('ssoLoginName');
    if (input instanceof HTMLInputElement && document.activeElement !== input) {
      input.value = String(context?.loginName || '');
    }
    renderAccounts(context);
    return context;
  }

  function bindEvents() {
    document.querySelectorAll('input[name="casLoginPlatform"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        applyPlatform(radio.value);
        void chrome.storage.local.set({ [PLATFORM_KEY]: platform });
      });
    });
    element('ssoLoginBtn')?.addEventListener('click', async () => {
      const button = element('ssoLoginBtn');
      const loginName = element('ssoLoginName').value.trim();
      const password = element('ssoPassword').value;
      if (!loginName) return setMessage('请输入 SSO 账号（学号）', false);
      button.disabled = true;
      setMessage(`正在登录 SSO（${loginName}）…`, true, { type: 'info', loading: true, persistent: true });
      try {
        const result = await performLogin('SSO_LOGIN_WITH_PASSWORD', { loginName, password });
        if (!result?.ok) throw new Error(result?.message || '登录失败');
        element('ssoPassword').value = '';
        await refreshContext();
        setMessage(`SSO 账号 ${loginName} 登录成功`);
      } catch (error) {
        setMessage(`SSO 登录失败：${error.message}`, false);
      } finally {
        button.disabled = false;
      }
    });
    element('casLoginBtn')?.addEventListener('click', async () => {
      const button = element('casLoginBtn');
      const loginName = String(element('ssoLoginName')?.value || '').trim();
      const password = String(element('ssoPassword')?.value || '');
      if (!loginName) return setMessage('请输入账号（学号）', false);
      button.disabled = true;
      try {
        setMessage(`正在登录 CAS（${loginName}），正在识别验证码…`, true, {
          type: 'info',
          loading: true,
          persistent: true
        });
        const result = await performLogin('CAS_LOGIN_WITH_PASSWORD', {
          loginName,
          password,
          allowManualCaptcha: true
        });
        if (!result?.ok) throw new Error(result?.message || '登录失败');
        element('ssoPassword').value = '';
        await refreshContext();
        setMessage(`CAS 账号 ${loginName} 登录成功`);
      } catch (error) {
        setMessage(`CAS 登录失败：${String(error?.message || error)}`, false);
      } finally {
        button.disabled = false;
      }
    });
    ['ssoLoginName', 'ssoPassword'].forEach((id) => {
      element(id)?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          element(platform === 'SSO' ? 'ssoLoginBtn' : 'casLoginBtn')?.click();
        }
      });
    });
    element('ssoLoginName')?.addEventListener('change', (event) => {
      chrome.storage.local.set({ [LOGIN_NAME_KEY]: String(event.currentTarget.value || '').trim() });
    });
    [SWITCH_MIS_LOGOUT_KEY, SSO_SWITCH_MIS_LOGOUT_KEY].forEach((key) => {
      element(key)?.addEventListener('change', async (event) => {
        const enabled = event.currentTarget.checked === true;
        await chrome.storage.local.set({ [key]: enabled });
        const system = key === SSO_SWITCH_MIS_LOGOUT_KEY ? 'SSO' : 'CAS';
        setMessage(`切换 ${system} 账号时${enabled ? '会先' : '不再额外'}退出 MIS 登录`);
      });
    });
    element('ssoAccountSelect')?.addEventListener('change', async (event) => {
      const select = event.currentTarget;
      const loginName = String(select.value || '').trim();
      if (!loginName) return;
      select.disabled = true;
      const selectedPlatform = platform;
      element('ssoLoginName').value = loginName;
      setMessage(`正在切换至 ${selectedPlatform} 账号 ${loginName}…`, true, {
        type: 'info',
        loading: true,
        persistent: true
      });
      try {
        const result = await performLogin(selectedPlatform === 'SSO' ? 'SSO_LOGIN_WITH_PASSWORD' : 'CAS_SWITCH_ACCOUNT', {
          loginName,
          allowManualCaptcha: true
        });
        if (!result?.ok) {
          setMessage(`切换 ${selectedPlatform} 账号失败：${result?.message || '未知错误'}`, false);
          await refreshContext();
          return;
        }
        await refreshContext();
        setMessage(`已切换至 ${selectedPlatform} 账号 ${loginName}`);
      } catch (error) {
        setMessage(`切换 ${selectedPlatform} 账号失败：${String(error?.message || error)}`, false);
        await refreshContext();
      } finally {
        select.disabled = false;
      }
    });
  }

  function bindMessages() {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== 'CAS_SYSTEM_STATUS') return;
      const status = message.payload || {};
      if (status.status === 'credentials-saved') {
        refreshContext();
        if (status.unchanged !== true) {
          setMessage(`已捕获并保存 ${status.system || 'CAS'} 账号 ${status.loginName || ''} 的登录密码`);
        }
      } else if (status.status === 'login-done' || status.status === 'login-error') {
        refreshContext();
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[PLATFORM_KEY]) applyPlatform(changes[PLATFORM_KEY].newValue);
      if (changes.ssoAccounts || changes.casAccounts) void refreshContext();
      const loginNameChange = changes[LOGIN_NAME_KEY] || changes.casLoginName;
      if (loginNameChange && document.activeElement !== element('ssoLoginName')) {
        element('ssoLoginName').value = String(loginNameChange.newValue || '');
      }
      for (const key of [SWITCH_MIS_LOGOUT_KEY, SSO_SWITCH_MIS_LOGOUT_KEY]) {
        if (changes[key]) {
          const checkbox = element(key);
          if (checkbox instanceof HTMLInputElement) checkbox.checked = changes[key].newValue !== false;
        }
      }
    });
  }

  async function autoLoginIfPossible() {
    try {
      const result = await performLogin(platform === 'SSO' ? 'SSO_AUTO_LOGIN' : 'CAS_AUTO_LOGIN', {
        allowManualCaptcha: true
      });
      if (result?.ok) {
        await refreshContext();
      } else if (result?.ok === false && result.code !== 'no-saved-account') {
        setMessage(`统一身份认证自动登录失败：${result?.message || '未知错误'}`, false);
      }
    } catch (error) {
      setMessage(`统一身份认证自动登录失败：${String(error?.message || error)}`, false);
    }
  }

  async function migrateLegacyStorage() {
    const stored = await chrome.storage.local.get([
      'ssoAccounts', 'ssoLoginName', 'casAccounts', 'casLoginName'
    ]);
    const patch = {};
    if (stored.ssoAccounts === undefined && stored.casAccounts !== undefined) {
      patch.ssoAccounts = stored.casAccounts;
    }
    if (stored.ssoLoginName === undefined && stored.casLoginName !== undefined) {
      patch.ssoLoginName = stored.casLoginName;
    }
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  }

  async function init(options = {}) {
    if (initialized) return true;
    initialized = true;
    setMessage = typeof options.setMessage === 'function' ? options.setMessage : setMessage;
    await migrateLegacyStorage();
    const stored = await chrome.storage.local.get([SWITCH_MIS_LOGOUT_KEY, SSO_SWITCH_MIS_LOGOUT_KEY, PLATFORM_KEY, SSO_DEFAULT_APPLIED_KEY]);
    if (stored[SSO_DEFAULT_APPLIED_KEY] !== true) {
      stored[PLATFORM_KEY] = 'SSO';
      await chrome.storage.local.set({ [PLATFORM_KEY]: 'SSO', [SSO_DEFAULT_APPLIED_KEY]: true });
    }
    applyPlatform(stored[PLATFORM_KEY]);
    for (const key of [SWITCH_MIS_LOGOUT_KEY, SSO_SWITCH_MIS_LOGOUT_KEY]) {
      const misCheckbox = element(key);
      if (misCheckbox instanceof HTMLInputElement) misCheckbox.checked = stored[key] !== false;
    }
    bindEvents();
    bindMessages();
    await refreshContext();
    void autoLoginIfPossible();
    return true;
  }

  async function reset() {
    await chrome.storage.local.remove([LOGIN_NAME_KEY, 'casLoginName', PLATFORM_KEY]);
    if (!initialized) return;
    applyPlatform('SSO');
    element('ssoLoginName').value = '';
    element('ssoPassword').value = '';
    await refreshContext();
  }

  global.BjtuSsoOptions = { init, reset };
  global.BjtuOptionsModules?.register('sso', global.BjtuSsoOptions);
})(globalThis);
