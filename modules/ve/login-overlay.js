async function openBjtuPortalLogin() {
  'use strict';
  if (document.getElementById('__bjtu_portal_login_host__')) return;

  const title = String(document.title || '').trim().toLowerCase();
  const bodyText = String(document.body?.textContent || '').replace(/\s+/g, '');
  const isLoginPage = title.includes('一体化智慧教学平台')
    && !!document.querySelector('input.loginBtn[type="submit"][value="登录"]');
  const isTimeoutPage = title.includes('会话结束')
    || (bodyText.includes('会话结束,请退出系统') && bodyText.includes('重新登录'));
  let isTimeoutJsp = false;
  try { isTimeoutJsp = /\/ve\/Timeout\.jsp(?:;|$)/i.test(new URL(location.href).pathname); } catch {}
  const isExtensionPage = location.href.startsWith(chrome.runtime.getURL('/'));
  if (!isExtensionPage && !isLoginPage && !isTimeoutPage) return;
  const portalKeys = ['transparency_portalOnline','transparency_portalLogin','blur_portalOnline','blur_portalLogin'];
  const injectionOptions = await chrome.storage.local.get([
    'injectPortalLoginOnLoginPage',
    'injectPortalLoginOnTimeoutPage',
    'themeMode', 'transparencyEnabled', ...portalKeys
  ]);
  if (isLoginPage && injectionOptions.injectPortalLoginOnLoginPage === false) return;
  if (isTimeoutPage && injectionOptions.injectPortalLoginOnTimeoutPage === false) return;

  const sendMessage = (message) => new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) resolve({ ok: false, message: chrome.runtime.lastError.message });
      else resolve(response || { ok: false });
    });
  });

  let template = '';
  let stylesheet = '';
  try {
    [template, stylesheet] = await Promise.all([
      fetch(chrome.runtime.getURL('modules/ve/login-overlay.html')).then((response) => response.text()),
      fetch(chrome.runtime.getURL('modules/ve/login-overlay.css')).then((response) => response.text())
    ]);
  } catch {
    return;
  }
  const host = document.createElement('div');
  host.id = '__bjtu_portal_login_host__';
  host.style.setProperty('all', 'initial', 'important');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${stylesheet}</style>${template}`;
  const mask = shadow.querySelector('#__bjtu_portal_login_mask__');
  if (!(mask instanceof HTMLElement)) return;
  if (isExtensionPage) mask.dataset.extensionPage = '1';
  document.documentElement.appendChild(host);

  const status = mask.querySelector('#__bjtu_portal_status__');
  const username = mask.querySelector('#__bjtu_portal_username__');
  const nameInput = mask.querySelector('#__bjtu_portal_name__');
  const results = mask.querySelector('#__bjtu_portal_results__');
  const resultCount = mask.querySelector('#__bjtu_portal_result_count__');
  const historyList = mask.querySelector('#__bjtu_portal_history__');
  const recoveryMask = mask.querySelector('#__bjtu_portal_recovery_mask__');
  const recoveryTitle = mask.querySelector('.__bjtu_portal_recovery_title');
  const recoveryMessage = mask.querySelector('#__bjtu_portal_recovery_message__');
  const recoveryChoice = mask.querySelector('#__bjtu_portal_recovery_choice__');
  const recoveryManual = mask.querySelector('#__bjtu_portal_recovery_manual__');
  const recoveryPlain = mask.querySelector('#__bjtu_portal_recovery_plain__');
  const recoveryMd5 = mask.querySelector('#__bjtu_portal_recovery_md5__');
  const recoveryCaptcha = mask.querySelector('#__bjtu_portal_recovery_captcha__');
  const recoveryCaptchaImage = mask.querySelector('#__bjtu_portal_recovery_captcha_image__');
  const recoveryPasscode = mask.querySelector('#__bjtu_portal_recovery_passcode__');
  let searchTimer = null;
  let searchSerial = 0;
  let selectedLoginName = '';
  let loginRunning = false;
  const onlineTeacher = mask.querySelector('#__bjtu_portal_online_teacher__');
  const onlineStudent = mask.querySelector('#__bjtu_portal_online_student__');
  const onlineTeacherPop = mask.querySelector('#__bjtu_portal_online_teacher_pop__');
  const onlineStudentPop = mask.querySelector('#__bjtu_portal_online_student_pop__');
  const onlineUserLabels = {
    teacher: { name: '姓名', loginName: '登录名', campus: '校区', grade: '年级', className: '班级' },
    student: { name: '姓名', loginName: '学号', campus: '校区', grade: '年级', className: '班级' }
  };

  const onlineColumnsFor = (role, rows) => {
    const labels = onlineUserLabels[role] || {};
    const columns = new Map();
    for (const row of rows) {
      for (const key of Object.keys(row || {})) {
        if (!columns.has(key)) columns.set(key, labels[key] || key);
      }
    }
    return [...columns].map(([key, label]) => ({ key, label }));
  };

  const positionOnlinePop = (group) => {
    if (!(group instanceof HTMLElement)) return;
    const pop = group.querySelector(':scope > .__bjtu_portal_online_pop');
    if (!(pop instanceof HTMLElement)) return;
    const viewportGap = 8;
    pop.style.left = '0px';
    pop.style.top = '0px';
    const groupRect = group.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    let left = groupRect.left;
    if (left + popRect.width > window.innerWidth - viewportGap) left = groupRect.right - popRect.width;
    left = Math.max(viewportGap, Math.min(left, window.innerWidth - viewportGap - popRect.width));
    let top = groupRect.bottom + 6;
    if (top + popRect.height > window.innerHeight - viewportGap) {
      const above = groupRect.top - popRect.height - 6;
      top = above >= viewportGap ? above : viewportGap;
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };

  const scheduleOnlinePopPosition = (group) => {
    requestAnimationFrame(() => {
      if (!(group instanceof HTMLElement)) return;
      if (group.matches(':hover')) positionOnlinePop(group);
    });
  };

  const onlineRequested = { teacher: false, student: false };
  [['teacher', onlineTeacher], ['student', onlineStudent]].forEach(([role, group]) => {
    if (!(group instanceof HTMLElement)) return;
    group.addEventListener('mouseenter', () => {
      positionOnlinePop(group);
      if (onlineRequested[role]) return;
      onlineRequested[role] = true;
      void loadOnlineUsers(role);
    });
  });

  const renderOnlineTable = (container, role, rows) => {
    if (!(container instanceof HTMLElement)) return;
    container.textContent = '';
    if (!rows.length) {
      const hint = document.createElement('span');
      hint.className = '__bjtu_portal_online_hint';
      hint.textContent = '暂无在线用户';
      container.appendChild(hint);
      return;
    }
    const group = container.closest('.__bjtu_portal_online_group');
    const columns = onlineColumnsFor(role, rows);
    const table = document.createElement('table');
    table.className = '__bjtu_portal_online_table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const column of columns) {
      const th = document.createElement('th');
      th.textContent = column.label;
      th.dataset.key = column.key;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      for (const column of columns) {
        const td = document.createElement('td');
        td.textContent = row[column.key] ?? '';
        td.dataset.key = column.key;
        if (column.key === 'loginName' && td.textContent.trim()) {
          const account = document.createElement('button');
          account.type = 'button';
          account.textContent = td.textContent.trim();
          account.title = '切换账号';
          account.addEventListener('click', () => void submit(account.textContent));
          td.replaceChildren(account);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    container.appendChild(table);
    scheduleOnlinePopPosition(group);
  };
  const setOnlineHint = (container, text) => {
    if (!(container instanceof HTMLElement)) return;
    container.textContent = '';
    const hint = document.createElement('span');
    hint.className = '__bjtu_portal_online_hint';
    hint.textContent = text;
    container.appendChild(hint);
  };
  const setOnlineLoading = (container, label) => {
    if (!(container instanceof HTMLElement)) return;
    container.textContent = '';
    const loading = document.createElement('span');
    loading.className = '__bjtu_portal_online_loading';
    const spinner = document.createElement('span');
    spinner.className = '__bjtu_portal_online_spinner';
    spinner.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = `正在获取在线${label}…`;
    loading.append(spinner, text);
    container.appendChild(loading);
  };
  const loadOnlineUsers = async (role) => {
    const container = role === 'teacher' ? onlineTeacherPop : onlineStudentPop;
    const label = role === 'teacher' ? '老师' : '学生';
    setOnlineLoading(container, label);
    let response;
    try {
      response = await sendMessage({ type: 'VE_ONLINE_USERS', payload: { role } });
    } catch (error) {
      setOnlineHint(container, String(error?.message || `在线${label}获取失败`));
      return;
    }
    if (!response?.ok) {
      const hint = response?.loginRequired ? '请先登录后查看' : String(response?.message || '在线用户获取失败');
      setOnlineHint(container, hint);
      return;
    }
    const rows = Array.isArray(response[`${role}s`]) ? response[`${role}s`] : [];
    renderOnlineTable(container, role, rows);
    const group = role === 'teacher' ? onlineTeacher : onlineStudent;
    const name = group?.querySelector('.__bjtu_portal_online_name');
    const count = Number.isFinite(Number(response[`${role}Count`]))
      ? Number(response[`${role}Count`])
      : rows.length;
    if (name) name.textContent = `${count} ${label}`;
  };
  const confirmOnlineLogin = async (loginName) => {
    const options = await chrome.storage.local.get('veConfirmOnlineLogin');
    if (options.veConfirmOnlineLogin !== true) return true;
    const state = await sendMessage({
      type: 'VE_LOGIN_ONLINE_STATE',
      payload: { account: loginName }
    });
    return !state?.online || window.confirm('账号「' + loginName + '」是在线用户，仍要登录吗？');
  };
  const themeMedia = window.matchMedia?.('(prefers-color-scheme: dark)');
  let portalThemeMode = injectionOptions.themeMode === 'light' || injectionOptions.themeMode === 'dark'
    ? injectionOptions.themeMode
    : 'system';
  const applyPortalTheme = () => {
    const resolved = portalThemeMode === 'system' ? (themeMedia?.matches ? 'dark' : 'light') : portalThemeMode;
    mask.dataset.colorScheme = resolved;
  };
  // The portal content script runs without UI/theme.js on the login site.
  function setPortalEffect(key, value) {
    if (injectionOptions.transparencyEnabled === false) value = 0;
    const [kind,id] = key.split('_');
    const blur = kind === 'blur';
    const variable = '--bjtu-' + id + (blur ? '-filter' : '-alpha');
    if (!Number.isFinite(value)) return mask.style.removeProperty(variable);
    const amount = Math.max(0, Math.min(blur ? 40 : 100, Math.round(value)));
    mask.style.setProperty(variable, blur ? (amount ? 'blur(' + amount + 'px)' : 'none') : (100 - amount) / 100);
  }
  for (const key of portalKeys) setPortalEffect(key, injectionOptions[key]);
  const onPortalThemeStorageChanged = (changes, area) => {
    if (area !== 'local') return;
    if (changes.transparencyEnabled) injectionOptions.transparencyEnabled = changes.transparencyEnabled.newValue;
    for (const key of portalKeys) {
      if (changes[key]) injectionOptions[key] = changes[key].newValue;
      if (changes[key] || changes.transparencyEnabled) setPortalEffect(key, injectionOptions[key]);
    }
    if (!changes.themeMode) return;
    const value = changes.themeMode.newValue;
    portalThemeMode = value === 'light' || value === 'dark' ? value : 'system';
    applyPortalTheme();
  };
  const onPortalSystemThemeChanged = () => {
    if (portalThemeMode === 'system') applyPortalTheme();
  };
  applyPortalTheme();
  chrome.storage.onChanged.addListener(onPortalThemeStorageChanged);
  if (typeof themeMedia?.addEventListener === 'function') themeMedia.addEventListener('change', onPortalSystemThemeChanged);
  else if (typeof themeMedia?.addListener === 'function') themeMedia.addListener(onPortalSystemThemeChanged);

  const close = () => {
    window.removeEventListener('bjtu-ve-login-success', onLoginSuccess);
    try { chrome.storage.onChanged.removeListener(onPortalThemeStorageChanged); } catch {}
    if (typeof themeMedia?.removeEventListener === 'function') themeMedia.removeEventListener('change', onPortalSystemThemeChanged);
    else if (typeof themeMedia?.removeListener === 'function') themeMedia.removeListener(onPortalSystemThemeChanged);
    host.remove();
  };
  const onLoginSuccess = (event) => {
    if (loginRunning && event.detail?.account === selectedLoginName) close();
  };
  if (isExtensionPage) window.addEventListener('bjtu-ve-login-success', onLoginSuccess);
  const setStatus = (text, type = 'info') => {
    if (!(status instanceof HTMLElement)) return;
    status.textContent = String(text || '');
    status.dataset.statusType = type;
    const colors = type === 'error'
      ? ['#fee2e2', '#b91c1c', '#fecaca']
      : type === 'success' ? ['#dcfce7', '#15803d', '#bbf7d0'] : ['#eff6ff', '#1d4ed8', '#bfdbfe'];
    status.style.background = colors[0];
    status.style.color = colors[1];
    status.style.borderColor = colors[2];
  };
  const createEmpty = (text) => {
    const empty = document.createElement('div');
    empty.className = '__bjtu_portal_empty';
    empty.textContent = text;
    return empty;
  };
  const accountButton = (record, onClick) => {
    const loginName = String(record?.loginName || record?.userId || '').trim();
    if (!loginName) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = '__bjtu_portal_account';
    const id = document.createElement('span');
    id.className = '__bjtu_portal_account_id';
    id.textContent = loginName;
    const personName = document.createElement('span');
    personName.className = '__bjtu_portal_account_name';
    personName.textContent = String(record?.userName || '未记录姓名').trim();
    const role = document.createElement('span');
    role.className = '__bjtu_portal_account_role';
    role.textContent = String(record?.roleName || '').trim();
    button.append(id, role, personName);
    const remove = document.createElement('span');
    remove.className = '__bjtu_portal_account_delete';
    remove.textContent = '×';
    remove.title = `立即删除账号 ${loginName} 及其保存的登录凭据`;
    remove.setAttribute('role', 'button');
    remove.setAttribute('aria-label', `删除账号 ${loginName}`);
    remove.tabIndex = 0;
    const deleteAccount = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const response = await sendMessage({ type: 'PORTAL_DELETE_ACCOUNT', payload: { loginName } });
      if (!response?.ok) {
        setStatus(response?.message || '删除账号失败', 'error');
        return;
      }
      history = Array.isArray(response.history) ? response.history : [];
      renderAccounts(historyList, history, '暂无登录历史');
      await searchAccounts();
      setStatus(`已删除账号 ${loginName}`, 'success');
    };
    remove.addEventListener('click', (event) => void deleteAccount(event));
    remove.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') void deleteAccount(event);
    });
    button.appendChild(remove);
    if (String(record?.quickUsername || '').trim()) {
      button.classList.add('__bjtu_portal_quick_account');
      const quick = document.createElement('span');
      quick.className = '__bjtu_portal_quick_icon';
      quick.textContent = '⚡';
      quick.title = '支持极速登录';
      button.appendChild(quick);
    }
    button.addEventListener('click', () => onClick(loginName));
    return button;
  };
  const renderAccounts = (container, records, emptyText) => {
    if (!(container instanceof HTMLElement)) return;
    container.innerHTML = '';
    const list = Array.isArray(records) ? records : [];
    if (!list.length) {
      container.appendChild(createEmpty(emptyText));
      return;
    }
    list.forEach((record) => {
      const button = accountButton(record, (loginName) => void submit(loginName));
      if (button) container.appendChild(button);
    });
  };

  mask.querySelector('#__bjtu_portal_close__')?.addEventListener('click', close);
  mask.addEventListener('mousedown', (event) => { mask.dataset.maskDown = event.target === mask ? '1' : '0'; });
  mask.addEventListener('mouseup', (event) => {
    if (event.target === mask && mask.dataset.maskDown === '1') close();
    delete mask.dataset.maskDown;
  });

  const context = await sendMessage({ type: 'PORTAL_LOGIN_CONTEXT' });
  let history = Array.isArray(context?.history) ? context.history : [];
  renderAccounts(historyList, history, '暂无登录历史');
  if (username instanceof HTMLInputElement) {
    const nativeUsername = document.querySelector('input[name="username"]');
    username.value = String(context?.username || nativeUsername?.value || '').trim();
    selectedLoginName = username.value;
  }
  setStatus(isTimeoutPage ? '会话已结束，请选择账号重新登录' : '请选择账号登录智慧课程平台');

  const searchAccounts = async (showAll = false) => {
    const loginName = String(username?.value || '').trim();
    const userName = String(nameInput?.value || '').trim();
    const serial = ++searchSerial;
    if (!loginName && !userName) {
      if (results instanceof HTMLElement) {
        results.innerHTML = '';
        results.appendChild(createEmpty('输入账号或姓名开始搜索'));
      }
      if (resultCount instanceof HTMLElement) resultCount.textContent = '';
      return;
    }
    if (results instanceof HTMLElement) {
      results.innerHTML = '';
      results.appendChild(createEmpty('正在搜索…'));
    }
    const response = await sendMessage({
      type: 'PORTAL_SEARCH_ACCOUNTS',
      payload: { loginName, userName, showAll }
    });
    if (serial !== searchSerial) return;
    const accounts = Array.isArray(response?.accounts) ? response.accounts : [];
    renderAccounts(results, accounts, response?.ok ? '未找到匹配账号' : '账号搜索失败');
    if (resultCount instanceof HTMLElement) {
      resultCount.innerHTML = '';
      if (response?.hasMore && !showAll) {
        resultCount.append(document.createTextNode('只显示前100个'));
        const viewAll = document.createElement('button');
        viewAll.type = 'button';
        viewAll.className = '__bjtu_portal_view_all';
        viewAll.textContent = '[查看全部]';
        viewAll.addEventListener('click', () => void searchAccounts(true));
        resultCount.appendChild(viewAll);
      } else if (accounts.length) {
        resultCount.textContent = accounts.length + ' 个结果';
      }
    }
  };
  const scheduleSearch = () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void searchAccounts(), 180);
  };
  username?.addEventListener('input', () => {
    selectedLoginName = String(username.value || '').trim();
    scheduleSearch();
  });
  nameInput?.addEventListener('input', scheduleSearch);
  if (String(username?.value || '').trim()) void searchAccounts();

  async function requestRecovery(loginName, message, { startManual = false } = {}) {
    const result = await globalThis.BjtuVeLoginCredentialsDialog.open({
      modal: recoveryMask,
      message: recoveryMessage,
      choice: recoveryChoice,
      manual: recoveryManual,
      plainInput: recoveryPlain,
      encryptedInput: recoveryMd5,
      captchaWrap: recoveryCaptcha,
      captchaImage: recoveryCaptchaImage,
      passcodeInput: recoveryPasscode,
      buttons: {
        reinitialize: mask.querySelector('#__bjtu_portal_recovery_reinitialize__'),
        manual: mask.querySelector('#__bjtu_portal_recovery_manual_btn__'),
        cancel: mask.querySelector('#__bjtu_portal_recovery_cancel__'),
        fillDefault: mask.querySelector('#__bjtu_portal_recovery_default__'),
        submit: mask.querySelector('#__bjtu_portal_recovery_submit__'),
        manualCancel: mask.querySelector('#__bjtu_portal_recovery_manual_cancel__')
      },
      loginName,
      messageText: message,
      requireCaptcha: true,
      startManual,
      loadCaptcha: async () => {
        const response = await sendMessage({ type: 'VE_LOGIN_GET_CAPTCHA' });
        if (!response?.ok || !response.imageUrl) throw new Error(response?.message || '验证码图片获取失败');
        return response.imageUrl;
      },
      recognizeCaptcha: async (imageUrl) => {
        const response = await sendMessage({
          type: 'VE_LOGIN_RECOGNIZE_CAPTCHA',
          payload: { imageUrl }
        });
        if (!response?.ok || !/^\d{4}$/.test(String(response.passcode || ''))) {
          throw new Error(response?.message || '验证码本地识别失败');
        }
        return String(response.passcode);
      },
      encryptPassword: (plain) => typeof strEnc === 'function' ? strEnc(plain) : ''
    });
    if (result?.action === 'reinitialize') {
      await sendMessage({ type: 'OPEN_APP', payload: { accountInit: true } });
      return { action: 'cancel', openedInitialization: true };
    }
    return result;
  }

  async function submit(requestedLoginName = '', credentials = {}) {
    if (loginRunning) return;
    const loginName = String(requestedLoginName || username?.value || '').trim();
    if (!loginName) {
      setStatus('请输入或选择账号', 'error');
      username?.focus();
      return;
    }
    if (!isExtensionPage && !(await confirmOnlineLogin(loginName))) {
      setStatus('已取消登录', 'info');
      return;
    }
    selectedLoginName = loginName;
    if (username instanceof HTMLInputElement) username.value = loginName;
    loginRunning = true;
    if (isExtensionPage) {
      try {
        setStatus('正在登录…');
        const response = credentials.passwordOnly
          ? await globalThis.switchToTeacherAccount(loginName, {passwordOnly:true})
          : await globalThis.BjtuVePageApi.login({ username: loginName });
        if (response?.ok) close();
        else setStatus(response?.message || '登录失败', 'error');
      } catch (error) {
        setStatus(String(error?.message || error), 'error');
      } finally { loginRunning = false; }
      return;
    }
    setStatus('正在登录…');
    const response = await sendMessage({
      type: 'VE_LOGIN_REQUEST',
      payload: {
        loginName,
        passwordEncoded: String(credentials.password || '').trim(),
        passwordOnly: credentials.passwordOnly,
        passwordPlain: String(credentials.passwordPlain || ''),
        passcode: String(credentials.passcode || '').trim(),
        skipCurrentCheck: true
      }
    });
    loginRunning = false;
    if (response?.ok) {
      close();
      if (isTimeoutPage && !isTimeoutJsp) {
        location.reload();
        return;
      }
      location.href = response.redirectUrl;
      return;
    }
    const startManualWithCaptcha = response?.reason === 'captcha-required' || response?.reason === 'captcha';
    if (startManualWithCaptcha || response?.reason === 'credential' || response?.reason === 'account-not-found' || response?.reason === 'needs-password') {
      if (recoveryTitle instanceof HTMLElement) {
        recoveryTitle.textContent = response?.captchaRejected === true ? '验证码错误' : '账号或密码错误';
      }
      const recovery = await requestRecovery(loginName, response?.message || '账号或密码错误', { startManual: startManualWithCaptcha });
      if (recovery?.action === 'password' && recovery.password) {
        void submit(loginName, {
          passwordOnly: credentials.passwordOnly,
          password: recovery.password,
          passwordPlain: recovery.passwordPlain,
          passcode: recovery.passcode
        });
        return;
      }
      setStatus('登录失败', 'error');
      return;
    }
    setStatus(response?.message || '登录失败', 'error');
  }

  [username, nameInput].forEach((element) => {
    element?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (element === nameInput) void searchAccounts();
      else void submit();
    });
  });
}

let bjtuPortalOpenPromise = null;
globalThis.BjtuVeAccountPanel = Object.freeze({
  open: () => {
    if (!bjtuPortalOpenPromise) {
      bjtuPortalOpenPromise = openBjtuPortalLogin().finally(() => { bjtuPortalOpenPromise = null; });
    }
    return bjtuPortalOpenPromise;
  }
});
if (!location.href.startsWith(chrome.runtime.getURL('/'))) {
  void globalThis.BjtuVeAccountPanel.open();
}
