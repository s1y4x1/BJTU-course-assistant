(function initPlatformOptionsStandalone(global) {
  'use strict';

  const PLATFORMS = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];
  const LABELS = {
    ve: '智慧课程平台', ykt: '雨课堂', mrjzy: '每日交作业', jlgj: '接龙管家',
    mooc: '中国大学MOOC', xuetangx: '学堂在线', citel: 'CITEL', phyvlab: '物理在线'
  };
  const DEFAULT_ENABLED = { jlgj: false, mooc: false, mrjzy: false, ve: true, ykt: false, xuetangx: false, citel: false, phyvlab: false };
  const DEFAULT_VISIBLE = { jlgj: true, mooc: true, mrjzy: true, ve: true, ykt: true, xuetangx: true, citel: true, phyvlab: true };
  const AUTO_LOGIN = {
    ve: 'veAutoLoginOnExpiry', ykt: 'yktAutoLoginOnExpiry', jlgj: 'jlgjAutoLoginOnExpiry',
    mooc: 'moocAutoLoginOnExpiry', xuetangx: 'xuetangxAutoLoginOnExpiry', phyvlab: 'phyvlabAutoLoginOnExpiry'
  };
  const DEFAULT_ACTIVITY = {
    yktActivityTypes: [14, 15, 5, 9],
    moocActivityTypes: ['hw', 'quiz', 'exam'],
    xuetangxCourseStatuses: [1],
    xuetangxActivityTypes: [6, 7, 8, 10, 11, 12],
    citelActivityTypes: ['workshop', 'programming']
  };

  global.setMsg = function setMsg(text, ok = true) {
    global.BjtuOptionsMessage?.show?.(text, ok);
  };

  const byId = (id) => document.getElementById(id);
  const updateMoocPeerReviewState = () => {
    const peerEnabled = byId('injectMoocPeerReviewEnabled')?.checked === true;
    const editor = byId('moocPeerReviewCountEditor');
    const input = byId('moocPeerReviewCount');
    if (input instanceof HTMLInputElement) input.disabled = !peerEnabled;
    if (editor instanceof HTMLElement) {
      editor.style.setProperty('opacity', peerEnabled ? '' : '.5');
      editor.style.setProperty('pointer-events', peerEnabled ? '' : 'none');
    }
  };
  const cap = (id) => id.charAt(0).toUpperCase() + id.slice(1);
  const setChecked = (id, value) => {
    const input = byId(id);
    if (input instanceof HTMLInputElement) input.checked = !!value;
  };
  const normalizeEnabled = (raw, id) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    const result = {};
    for (const key of PLATFORMS) {
      result[key] = typeof src[key] === 'boolean' ? src[key] : DEFAULT_ENABLED[key];
    }
    return result;
  };
  const normalizeVisible = (raw) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    return Object.fromEntries(PLATFORMS.map((key) => [
      key, typeof src[key] === 'boolean' ? src[key] : DEFAULT_VISIBLE[key]
    ]));
  };
  const normalizeMoocPeerReviewCount = (value, fallback = 5) => {
    if (value === '' || value === null || value === undefined) return fallback;
    const count = Math.trunc(Number(value));
    return Number.isFinite(count) ? Math.max(1, count) : fallback;
  };
  const normalizePositiveInt = (value, fallback) => {
    if (value === '' || value === null || value === undefined) return fallback;
    const number = Math.trunc(Number(value));
    return Number.isFinite(number) && number > 0 ? number : fallback;
  };
  const normalizeNonNegativeInt = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : fallback;
  };
  const formatShanghaiDateForFile = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  };

  function bindCheckboxGroup(selector, key, options = {}) {
    const inputs = [...document.querySelectorAll(selector)];
    if (!inputs.length) return;
    const { numeric = false, defaultValue = [], nonEmptyFallback = null } = options;
    const stored = global.__platformOptionsStored?.[key];
    const selected = Array.isArray(stored) && stored.length ? stored : defaultValue;
    const selectedSet = new Set(selected.map((item) => String(item)));
    inputs.forEach((input) => { input.checked = selectedSet.has(String(input.value)); });
    inputs.forEach((input) => {
      input.addEventListener('change', async () => {
        if (nonEmptyFallback && !inputs.some((item) => item.checked)) {
          const fallback = inputs.find((item) => String(item.value) === String(nonEmptyFallback));
          if (fallback) fallback.checked = true;
        }
        const values = inputs.filter((item) => item.checked)
          .map((item) => numeric ? Number(item.value) : item.value);
        await chrome.storage.local.set({ [key]: values });
        global.setMsg('已应用更改');
      });
    });
  }

  function bindBoolean(id, key, fallback = true, after) {
    const input = byId(id);
    if (!(input instanceof HTMLInputElement)) return;
    const stored = global.__platformOptionsStored || {};
    input.checked = stored[key] === undefined ? fallback : !!stored[key];
    input.addEventListener('change', async () => {
      await chrome.storage.local.set({ [key]: input.checked });
      after?.();
      global.setMsg('已应用更改');
    });
  }

  function bindText(id, key, message) {
    const input = byId(id);
    if (!(input instanceof HTMLInputElement)) return;
    input.value = String(global.__platformOptionsStored?.[key] || '');
    input.addEventListener('change', async () => {
      const value = input.value.trim();
      input.value = value;
      if (value) await chrome.storage.local.set({ [key]: value });
      else await chrome.storage.local.remove(key);
      global.setMsg(message || '已应用更改');
    });
  }

  function bindSelect(id, key, fallback) {
    const select = byId(id);
    if (!(select instanceof HTMLSelectElement)) return;
    select.value = String(global.__platformOptionsStored?.[key] ?? fallback);
    if (!select.value) select.value = fallback;
    select.addEventListener('change', async () => {
      await chrome.storage.local.set({ [key]: select.value });
      global.setMsg('已应用更改');
    });
  }

  async function initVeExtras(id, data) {
    const ready = async () => {
      if (global.__bjtuVeOptionsReady) await global.__bjtuVeOptionsReady.catch(() => false);
    };
    const simpleIds = [
      ['autoLoadCourseResourcesEnabled', 'autoLoadCourseResourcesEnabled', false],
      ['veTeacherClickSwitchEnabled', 'veTeacherClickSwitchEnabled', true],
      ['veConfirmOnlineLogin', 'veConfirmOnlineLogin', false],
      ['veBlockAntiDebugEnabled', 'veBlockAntiDebugEnabled', true],
      ['veSupplementCourseMenuEnabled', 'veSupplementCourseMenuEnabled', true],
      ['veInjectCourseHomeworkEnabled', 'veInjectCourseHomeworkEnabled', true],
      ['injectPortalLoginOnLoginPage', 'injectPortalLoginOnLoginPage', true],
      ['injectPortalLoginOnTimeoutPage', 'injectPortalLoginOnTimeoutPage', true],
      ['veThreeScreenLayoutEnabled', 'veThreeScreenLayoutEnabled', false],
      ['veStudentLiveRoleEnabled', 'veStudentLiveRoleEnabled', false],
      ['headerQrEnabled', 'headerQrEnabled', true],
      ['linkQrEnabled', 'linkQrEnabled', true],
      ['saveUploadsEnabled', 'saveUploadedFilesEnabled', true],
      ['downloadInExtensionEnabled', 'downloadInExtensionEnabled', true]
    ];
    for (const [idName, key, fallback] of simpleIds) bindBoolean(idName, key, fallback);

    const parallelInput = byId('parallelLimit');
    if (parallelInput instanceof HTMLInputElement) {
      parallelInput.value = String(normalizePositiveInt(data.parallelLimit, 3));
      parallelInput.addEventListener('change', async () => {
        const value = normalizePositiveInt(parallelInput.value, 3);
        parallelInput.value = String(value);
        await chrome.storage.local.set({ parallelLimit: value });
        global.setMsg('已应用更改');
      });
    }
    const replayInput = byId('replayDetailCollapsedLines');
    if (replayInput instanceof HTMLInputElement) {
      replayInput.value = String(normalizeNonNegativeInt(data.replayDetailCollapsedLines, 3));
      replayInput.addEventListener('change', async () => {
        const value = normalizeNonNegativeInt(replayInput.value, 3);
        replayInput.value = String(value);
        await chrome.storage.local.set({ replayDetailCollapsedLines: value });
        global.setMsg('已应用更改');
      });
    }

    const bindBtn = byId('bindPortalUsernameBtn');
    bindBtn?.addEventListener('click', async () => {
      bindBtn.disabled = true;
      global.setMsg('正在后台通过 MIS 绑定 username…');
      try {
        const { username } = await chrome.storage.local.get(['username']);
        const resp = await chrome.runtime.sendMessage({
          type: 'START_BIND_PORTAL_USERNAME',
          payload: { loginName: String(username || '').trim() }
        });
        if (!resp?.ok) throw new Error(resp?.message || resp?.error || '后台绑定失败');
      } catch (error) {
        global.setMsg(`绑定失败：${String(error?.message || error || '后台绑定失败')}`, false);
      } finally {
        bindBtn.disabled = false;
      }
    });

    const exportBindBtn = byId('exportBindDataBtn');
    exportBindBtn?.addEventListener('click', async () => {
      const exportModal = byId('export-bind-data-modal');
      const exportMessage = byId('export-bind-data-message');
      const progressModal = byId('account-init-modal');
      const progressTitle = progressModal?.querySelector('.account-progress-title');
      const progressStatus = byId('account-init-status');
      const teacherLabel = byId('account-init-teacher-label');
      const teacherBar = byId('account-init-teacher-progress-bar');
      exportBindBtn.disabled = true;
      if (progressTitle instanceof HTMLElement) progressTitle.textContent = '导出 MIS 绑定数据';
      if (progressStatus instanceof HTMLElement) progressStatus.textContent = '正在读取登录历史…';
      if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = '已读取 0 个';
      if (teacherBar instanceof HTMLElement) teacherBar.style.width = '0%';
      if (progressModal instanceof HTMLElement) progressModal.style.display = 'flex';
      try {
        await ready();
        const context = await chrome.runtime.sendMessage({ type: 'PORTAL_LOGIN_CONTEXT' }).catch(() => null);
        if (!context) throw new Error('读取登录历史失败');
        const history = Array.isArray(context?.history) ? context.history : [];
        const ids = [...new Set(history.map((item) => String(item?.loginName || item?.userId || '').trim()).filter(Boolean))];
        const lines = [];
        for (let index = 0; index < ids.length; index += 16) {
          const batch = await Promise.all(ids.slice(index, index + 16).map((value) => global.BjtuAccountStore.get(value)));
          for (const account of batch.filter(Boolean)) {
            const loginName = String(account.loginName || account.userId || '').trim();
            const quickUsername = String(account.quickUsername || '').trim();
            if (loginName && quickUsername && ids.includes(loginName)) lines.push(`${loginName}:${quickUsername}`);
          }
          if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = `已读取 ${Math.min(ids.length, index + 16)} / ${ids.length} 个`;
          if (teacherBar instanceof HTMLElement) teacherBar.style.width = `${Math.round(100 * Math.min(ids.length, index + 16) / Math.max(1, ids.length))}%`;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (!lines.length) {
          global.setMsg('没有找到已绑定 MIS 的账号', false);
          return;
        }
        const content = lines.join('\n');
        let savedToFile = false;
        if (lines.length > 128) {
          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'bjtu-mis-bindings.txt';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          savedToFile = true;
        } else {
          await navigator.clipboard.writeText(content);
        }
        if (exportMessage instanceof HTMLElement) {
          exportMessage.textContent = (savedToFile ? '已保存到本地文件。' : '已复制到剪贴板。')
            + '我们恳请您点击下方按钮发送此内容，以帮助我们继续开发核心功能。';
        }
        if (exportModal instanceof HTMLElement) exportModal.style.display = 'flex';
        if (teacherBar instanceof HTMLElement) teacherBar.style.width = '100%';
        if (teacherLabel instanceof HTMLElement) teacherLabel.textContent = `已读取 ${ids.length} / ${ids.length} 个`;
      } catch (error) {
        global.setMsg('导出失败：' + String(error?.message || error), false);
      } finally {
        if (progressModal instanceof HTMLElement) progressModal.style.display = 'none';
        exportBindBtn.disabled = false;
      }
    });
    const exportBindModal = byId('export-bind-data-modal');
    const closeExportBindModal = () => {
      if (exportBindModal instanceof HTMLElement) exportBindModal.style.display = 'none';
    };
    byId('export-bind-data-close')?.addEventListener('click', closeExportBindModal);
    exportBindModal?.addEventListener('click', (event) => {
      if (event.target === exportBindModal) closeExportBindModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && exportBindModal?.style.display === 'flex') closeExportBindModal();
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== 'PORTAL_USERNAME_BIND_STATUS') return;
      const status = message.payload || {};
      if (status.status === 'done') global.setMsg(`已绑定极速登录 username：${status.userId || status.quickUsername || ''}`);
      else if (status.status === 'detected') global.setMsg('已检测到新 username，正在匹配账号信息');
      else if (status.status === 'error') global.setMsg(`绑定失败：${status.error || '无法匹配账号信息'}`, false);
    });

    const accountProgressModal = byId('account-init-modal');
    accountProgressModal?.addEventListener('click', (event) => {
      if (event.target === accountProgressModal) accountProgressModal.style.display = 'none';
    });
    const setAccountProgressTitle = (title) => {
      const element = document.querySelector('#account-init-modal .account-progress-title');
      if (element instanceof HTMLElement) element.textContent = String(title || '账号列表');
    };
    const importAccountListBtn = byId('importAccountListBtn');
    const importAccountListFile = byId('importAccountListFile');
    importAccountListBtn?.addEventListener('click', () => {
      importAccountListFile.value = '';
      importAccountListFile.click();
    });
    importAccountListFile?.addEventListener('change', async () => {
      const file = importAccountListFile.files?.[0];
      if (!file) return;
      importAccountListBtn.disabled = true;
      try {
        await ready();
        setAccountProgressTitle('导入登录账号列表');
        const count = await global.BjtuAccountLogin.importAccountFile(await file.text(), { showProgress: true });
        global.setMsg('已导入 ' + count + ' 个账号');
      } catch (error) {
        global.setMsg('导入失败：' + String(error?.message || error), false);
      } finally {
        if (accountProgressModal instanceof HTMLElement) accountProgressModal.style.display = 'none';
        importAccountListBtn.disabled = false;
      }
    });
    const exportAccountListBtn = byId('exportAccountListBtn');
    exportAccountListBtn?.addEventListener('click', async () => {
      exportAccountListBtn.disabled = true;
      setAccountProgressTitle('导出登录账号列表');
      try {
        await ready();
        const payload = await global.BjtuAccountLogin.exportAccountFile({ showProgress: true });
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'bjtu-account-list-' + formatShanghaiDateForFile() + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        global.setMsg('已导出教职工 ' + Number(payload.summary?.teacher || 0)
          + ' 个、学生 ' + Number(payload.summary?.student || 0) + ' 个');
      } catch (error) {
        global.setMsg('导出失败：' + String(error?.message || error), false);
      } finally {
        if (accountProgressModal instanceof HTMLElement) accountProgressModal.style.display = 'none';
        exportAccountListBtn.disabled = false;
      }
    });

    const importDesBtn = byId('importDesDictionaryBtn');
    const exportDesBtn = byId('exportDesDictionaryBtn');
    const importDesFile = byId('importDesDictionaryFile');
    importDesBtn?.addEventListener('click', () => {
      importDesFile.value = '';
      importDesFile.click();
    });
    importDesFile?.addEventListener('change', async () => {
      const file = importDesFile.files?.[0];
      if (!file) return;
      importDesBtn.disabled = true;
      try {
        await ready();
        const dictionary = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        const count = await global.BjtuAccountStore.replaceDesQuickUsernameMap(dictionary);
        global.setMsg(`已导入 DES 加密字典，共 ${count} 项`);
      } catch (error) {
        global.setMsg('导入 DES 加密字典失败：' + String(error?.message || error), false);
      } finally {
        importDesBtn.disabled = false;
      }
    });
    exportDesBtn?.addEventListener('click', async () => {
      exportDesBtn.disabled = true;
      try {
        await ready();
        const dictionary = await global.BjtuAccountStore.exportDesQuickUsernameMap();
        const keys = Object.keys(dictionary).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
        const url = URL.createObjectURL(new Blob([JSON.stringify(dictionary, keys, 2)], { type: 'application/json;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'R005_P_DES.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        global.setMsg(`已导出 DES 加密字典，共 ${Object.keys(dictionary).length} 项`);
      } catch (error) {
        global.setMsg('导出 DES 加密字典失败：' + String(error?.message || error), false);
      } finally {
        exportDesBtn.disabled = false;
      }
    });
  }

  async function init({ setMessage } = {}) {
    const id = String(document.body?.dataset?.optionsModule || '');
    if (!PLATFORMS.includes(id)) return;
    if (typeof global.setMsg !== 'function') {
      global.setMsg = (text, ok = true) => setMessage?.(text, ok);
    }
    document.querySelectorAll('.platform-option, .platform-option-detail').forEach((element) => {
      element.hidden = false;
      element.style.removeProperty('display');
    });
    const data = await chrome.storage.local.get([
      'platformEnabled', 'platformVisible', 'veHomeworkTitleLink', 'parallelLimit',
      'replayDetailCollapsedLines', 'yktLoginMode', 'moocLoginMode', 'xuetangxLoginMode',
      'xuetangxSecondCsrfToken', 'xuetangxSecondSessionId', 'mrjzyAutoLoginEnabled',
      'mrjzyAutoLoginAccount', 'mrjzyAutoLoginClass', 'injectMoocHelperEnabled',
      'injectMoocPeerReviewEnabled', 'moocPeerReviewCount', 'jlgjDarkModeEnabled',
      'jlgjAlwaysDarkModeEnabled', 'citelLoginUsername', 'phyvlabLoginUsername',
      'citelAutoLoginOnExpiry', ...Object.values(AUTO_LOGIN), ...Object.keys(DEFAULT_ACTIVITY)
    ]);
    global.__platformOptionsStored = data;
    const enabled = normalizeEnabled(data.platformEnabled, id);
    const visible = normalizeVisible(data.platformVisible);
    const effective = Object.fromEntries(PLATFORMS.map((key) => [key, !!enabled[key] && !!visible[key]]));
    if (PLATFORMS.some((key) => effective[key] !== enabled[key])) {
      await chrome.storage.local.set({ platformEnabled: effective }).catch(() => {});
    }

    const showInput = byId(`show${cap(id)}`);
    const enableInput = byId(`enable${cap(id)}`);
    if (showInput instanceof HTMLInputElement) showInput.checked = visible[id];
    if (enableInput instanceof HTMLInputElement) enableInput.checked = effective[id];

    const autoLoginInput = byId(AUTO_LOGIN[id]);
    if (autoLoginInput instanceof HTMLInputElement) {
      autoLoginInput.checked = data[AUTO_LOGIN[id]] === undefined ? true : data[AUTO_LOGIN[id]] === true;
    }
    if (id === 've' && byId('veHomeworkTitleLink')) {
      const selected = data.veHomeworkTitleLink === 'course' ? 'course' : 'detail';
      document.querySelectorAll('input[name="veHomeworkTitleLink"]').forEach((input) => {
        input.checked = input.value === selected;
      });
      byId('veHomeworkTitleLink').addEventListener('change', async (event) => {
        if (event.target.name !== 'veHomeworkTitleLink' || !event.target.checked) return;
        await chrome.storage.local.set({ veHomeworkTitleLink: event.target.value === 'course' ? 'course' : 'detail' });
        global.setMsg('已应用更改');
      });
    }

    let mrjzySavedAccounts = [];
    let currentMrjzyAccount = String(data.mrjzyAutoLoginAccount || '').trim();
    let currentMrjzyClass = String(data.mrjzyAutoLoginClass || '').trim();
    const mrjzyAutoLoginInput = byId('mrjzyAutoLoginEnabled');
    const mrjzyAccountSelect = byId('mrjzyAutoLoginAccount');
    const mrjzyClassSelect = byId('mrjzyAutoLoginClass');
    if (mrjzyAutoLoginInput instanceof HTMLInputElement) mrjzyAutoLoginInput.checked = data.mrjzyAutoLoginEnabled !== false;

    const updateDisabled = () => {
      const shown = showInput instanceof HTMLInputElement && showInput.checked;
      if (enableInput instanceof HTMLInputElement) {
        if (!shown) enableInput.checked = false;
        enableInput.disabled = !shown;
        enableInput.closest('label')?.classList.toggle('is-disabled', !shown);
      }
      if (showInput instanceof HTMLInputElement) {
        showInput.closest('label')?.classList.remove('is-disabled');
      }
      if (autoLoginInput instanceof HTMLInputElement) {
        autoLoginInput.disabled = !shown;
        autoLoginInput.closest('label')?.classList.toggle('is-disabled', !shown);
      }
      if (id === 'mrjzy') {
        const detail = byId('mrjzyPlatformDetail');
        detail?.classList.toggle('is-disabled', !shown);
        if (mrjzyAutoLoginInput instanceof HTMLInputElement) {
          mrjzyAutoLoginInput.disabled = !shown;
          mrjzyAutoLoginInput.closest('label')?.classList.toggle('is-disabled', !shown);
        }
        const autoLoginOn = mrjzyAutoLoginInput instanceof HTMLInputElement && mrjzyAutoLoginInput.checked;
        if (mrjzyAccountSelect instanceof HTMLSelectElement) mrjzyAccountSelect.disabled = !shown || !autoLoginOn;
        if (mrjzyClassSelect instanceof HTMLSelectElement) mrjzyClassSelect.disabled = !shown || !autoLoginOn || !mrjzyClassSelect.value;
      }
      if (id === 'jlgj') {
        const dark = byId('jlgjDarkModeEnabled');
        const always = byId('jlgjAlwaysDarkModeEnabled');
        const extensionDark = document.documentElement.dataset.colorScheme === 'dark';
        if (dark instanceof HTMLInputElement) {
          dark.disabled = !extensionDark;
          dark.closest('label')?.classList.toggle('is-disabled', dark.disabled);
        }
        if (always instanceof HTMLInputElement) {
          always.disabled = !(dark instanceof HTMLInputElement && dark.checked) || (dark instanceof HTMLInputElement && dark.disabled);
          always.closest('label')?.classList.toggle('is-disabled', always.disabled);
        }
      }
      if (id === 've') {
        for (const controlId of ['autoLoadCourseResourcesEnabled', 'linkQrEnabled', 'headerQrEnabled']) {
          const control = byId(controlId);
          if (!(control instanceof HTMLInputElement)) continue;
          control.disabled = !shown;
          control.closest('label')?.classList.toggle('is-disabled', !shown);
        }
      }
      if (id === 'mooc') updateMoocPeerReviewState();
    };

    const saveEnabled = async () => {
      const stored = await chrome.storage.local.get(['platformEnabled']);
      const current = normalizeEnabled(stored.platformEnabled, id);
      current[id] = showInput instanceof HTMLInputElement && showInput.checked
        && enableInput instanceof HTMLInputElement && enableInput.checked;
      await chrome.storage.local.set({ platformEnabled: current });
      await chrome.storage.sync.remove(['platformEnabled']).catch(() => {});
    };
    const saveVisible = async () => {
      const stored = await chrome.storage.local.get(['platformVisible', 'platformEnabled']);
      const visibleNow = normalizeVisible(stored.platformVisible);
      visibleNow[id] = showInput instanceof HTMLInputElement && showInput.checked;
      const enabledNow = normalizeEnabled(stored.platformEnabled, id);
      enabledNow[id] = visibleNow[id] && enableInput instanceof HTMLInputElement && enableInput.checked;
      await chrome.storage.local.set({ platformVisible: visibleNow, platformEnabled: enabledNow });
      await chrome.storage.sync.remove(['platformEnabled']).catch(() => {});
    };
    showInput?.addEventListener('change', async () => {
      if (!showInput.checked && enableInput instanceof HTMLInputElement) enableInput.checked = false;
      updateDisabled();
      await saveVisible();
      global.setMsg('已应用更改');
    });
    enableInput?.addEventListener('change', async () => {
      updateDisabled();
      await saveEnabled();
      global.setMsg('已应用更改');
    });
    autoLoginInput?.addEventListener('change', async () => {
      await chrome.storage.local.set({ [AUTO_LOGIN[id]]: autoLoginInput.checked });
      global.setMsg(autoLoginInput.checked
        ? `已启用${LABELS[id]}登录失效后自动登录`
        : `已关闭${LABELS[id]}登录失效后自动登录`);
    });

    if (id === 'ykt') {
      bindSelect('yktLoginMode', 'yktLoginMode', 'password');
      bindCheckboxGroup('.ykt-activity-type', 'yktActivityTypes', { numeric: true, defaultValue: DEFAULT_ACTIVITY.yktActivityTypes });
    }
    if (id === 'jlgj') {
      bindBoolean('jlgjDarkModeEnabled', 'jlgjDarkModeEnabled', true, updateDisabled);
      bindBoolean('jlgjAlwaysDarkModeEnabled', 'jlgjAlwaysDarkModeEnabled', false, updateDisabled);
      global.addEventListener('bjtu-theme-change', updateDisabled);
    }
    if (id === 'mooc') {
      bindSelect('moocLoginMode', 'moocLoginMode', 'password');
      bindBoolean('injectMoocHelperEnabled', 'injectMoocHelperEnabled', true);
      const peerReview = byId('injectMoocPeerReviewEnabled');
      if (peerReview instanceof HTMLInputElement) {
        peerReview.checked = data.injectMoocPeerReviewEnabled !== false;
        peerReview.addEventListener('change', async () => {
          updateMoocPeerReviewState();
          await chrome.storage.local.set({ injectMoocPeerReviewEnabled: peerReview.checked });
          global.setMsg('已应用更改');
        });
      }
      const countInput = byId('moocPeerReviewCount');
      if (countInput instanceof HTMLInputElement) {
        countInput.value = String(normalizeMoocPeerReviewCount(data.moocPeerReviewCount));
        countInput.addEventListener('change', async () => {
          const count = normalizeMoocPeerReviewCount(countInput.value);
          countInput.value = String(count);
          await chrome.storage.local.set({ moocPeerReviewCount: count });
          global.setMsg('已应用更改');
        });
      }
      bindCheckboxGroup('.mooc-activity-type', 'moocActivityTypes', { defaultValue: DEFAULT_ACTIVITY.moocActivityTypes });
    }
    if (id === 'xuetangx') {
      bindSelect('xuetangxLoginMode', 'xuetangxLoginMode', 'password');
      bindCheckboxGroup('.xuetangx-course-status', 'xuetangxCourseStatuses', {
        numeric: true, defaultValue: DEFAULT_ACTIVITY.xuetangxCourseStatuses, nonEmptyFallback: 1
      });
      bindCheckboxGroup('.xuetangx-activity-type', 'xuetangxActivityTypes', {
        numeric: true, defaultValue: DEFAULT_ACTIVITY.xuetangxActivityTypes
      });
      const csrf = byId('xuetangxSecondCsrfToken');
      const session = byId('xuetangxSecondSessionId');
      if (csrf instanceof HTMLInputElement) csrf.value = String(data.xuetangxSecondCsrfToken || '');
      if (session instanceof HTMLInputElement) session.value = String(data.xuetangxSecondSessionId || '');
      const setSecretVisibility = (inputId, button, visible) => {
        const input = byId(inputId);
        if (!(input instanceof HTMLInputElement) || !(button instanceof HTMLButtonElement)) return;
        input.type = visible ? 'text' : 'password';
        button.setAttribute('aria-pressed', visible ? 'true' : 'false');
        button.setAttribute('aria-label', `${visible ? '隐藏' : '显示'}第二账号 ${inputId === 'xuetangxSecondCsrfToken' ? 'csrftoken' : 'sessionid'}`);
      };
      document.querySelectorAll('.xuetangx-secret-toggle').forEach((button) => {
        button.addEventListener('click', () => {
          const inputId = String(button.dataset.secretInput || '');
          const input = byId(inputId);
          if (input instanceof HTMLInputElement) setSecretVisibility(inputId, button, input.type !== 'text');
        });
      });
      byId('xuetangxUseCurrentAccountAsSecondButton')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const cookies = await chrome.cookies.getAll({ url: 'https://www.xuetangx.com/' });
          const findCookie = (name) => cookies.find((cookie) => String(cookie?.name || '').toLowerCase() === name);
          const csrfCookie = findCookie('csrftoken');
          const sessionCookie = findCookie('sessionid');
          if (!csrfCookie?.value || !sessionCookie?.value) throw new Error('当前账号缺少 csrftoken 或 sessionid，请先登录学堂在线');
          const csrfValue = String(csrfCookie.value);
          const sessionValue = String(sessionCookie.value);
          await chrome.storage.local.set({ xuetangxSecondCsrfToken: csrfValue, xuetangxSecondSessionId: sessionValue });
          if (csrf instanceof HTMLInputElement) csrf.value = csrfValue;
          if (session instanceof HTMLInputElement) session.value = sessionValue;
          global.setMsg('已将当前学堂在线账号保存为第二账号，请切换回主账号后使用查答功能');
        } catch (error) {
          global.setMsg(`读取当前学堂在线账号失败：${String(error?.message || error)}`, false);
        } finally {
          button.disabled = false;
        }
      });
      if (csrf instanceof HTMLInputElement) {
        csrf.addEventListener('change', async () => {
          const value = String(csrf.value || '').trim();
          csrf.value = value;
          await chrome.storage.local.set({ xuetangxSecondCsrfToken: value });
          global.setMsg(value ? '已保存学堂在线第二账号 csrftoken' : '已清除学堂在线第二账号 csrftoken');
        });
      }
      if (session instanceof HTMLInputElement) {
        session.addEventListener('change', async () => {
          const value = String(session.value || '').trim();
          session.value = value;
          await chrome.storage.local.set({ xuetangxSecondSessionId: value });
          global.setMsg(value ? '已保存学堂在线第二账号 sessionid' : '已清除学堂在线第二账号 sessionid');
        });
      }
    }
    if (id === 'citel') {
      const auto = byId('citelAutoLoginOnExpiry');
      if (auto instanceof HTMLInputElement) {
        auto.checked = data.citelAutoLoginOnExpiry !== false;
        auto.addEventListener('change', async () => {
          await chrome.storage.local.set({ citelAutoLoginOnExpiry: auto.checked });
          global.setMsg('已应用更改');
        });
      }
      bindText('citelUsername', 'citelLoginUsername');
      bindCheckboxGroup('.citel-activity-type', 'citelActivityTypes', { defaultValue: DEFAULT_ACTIVITY.citelActivityTypes });
    }
    if (id === 'phyvlab') bindText('phyvlabUsername', 'phyvlabLoginUsername');

    if (id === 'mrjzy') {
      const saveMrjzySelectedClass = async () => {
        const [openId = '', classId = ''] = String(currentMrjzyClass || '').split('\u001f');
        if (!currentMrjzyAccount || !openId) return;
        await chrome.runtime.sendMessage({
          type: 'MRJZY_SELECTED_IDENTITY',
          payload: { phone: currentMrjzyAccount, openId, classId }
        }).catch(() => null);
      };
      const updateMrjzyDisabled = () => updateDisabled();
      const renderClasses = async () => {
        if (!(mrjzyClassSelect instanceof HTMLSelectElement)) return;
        const account = mrjzySavedAccounts.find((item) => item.phone === currentMrjzyAccount) || null;
        const choices = (Array.isArray(account?.identities) ? account.identities : []).flatMap((identity) => {
          const classes = Array.isArray(identity?.classes) && identity.classes.length ? identity.classes : [null];
          return classes.map((classInfo) => ({
            value: `${String(identity?.openId || '').trim()}\u001f${String(classInfo?.classId || '').trim()}`,
            label: [classInfo?.name, identity?.schoolName].filter(Boolean).join(' · ')
          })).filter((choice) => !choice.value.startsWith('\u001f'));
        });
        const previous = currentMrjzyClass;
        mrjzyClassSelect.replaceChildren();
        if (!choices.length) {
          mrjzyClassSelect.append(new Option('暂无已保存班级', ''));
          currentMrjzyClass = '';
        } else {
          choices.forEach((choice) => mrjzyClassSelect.append(new Option(choice.label || '未命名班级', choice.value)));
          const savedIdentity = `${String(account?.selectedOpenId || '').trim()}\u001f${String(account?.selectedClassId || '').trim()}`;
          currentMrjzyClass = choices.some((choice) => choice.value === previous)
            ? previous
            : choices.some((choice) => choice.value === savedIdentity) ? savedIdentity : choices[0].value;
          mrjzyClassSelect.value = currentMrjzyClass;
        }
        mrjzyClassSelect.title = mrjzyClassSelect.selectedOptions[0]?.textContent || '';
        if (currentMrjzyClass !== previous) {
          await chrome.storage.local.set({ mrjzyAutoLoginClass: currentMrjzyClass });
          await saveMrjzySelectedClass();
        }
        updateMrjzyDisabled();
      };
      const renderAccounts = async () => {
        if (!(mrjzyAccountSelect instanceof HTMLSelectElement)) return;
        const response = await chrome.runtime.sendMessage({ type: 'MRJZY_GET_SAVED_ACCOUNTS' }).catch(() => null);
        const saved = response?.ok && Array.isArray(response.accounts) ? response.accounts : [];
        mrjzySavedAccounts = saved;
        const selected = currentMrjzyAccount;
        mrjzyAccountSelect.replaceChildren();
        if (!saved.length) {
          mrjzyAccountSelect.append(new Option('暂无已保存密码的账号', ''));
          currentMrjzyAccount = '';
        } else {
          saved.forEach((account) => mrjzyAccountSelect.append(new Option(
            [account.phone, account.userName].filter(Boolean).join(' '), account.phone
          )));
          currentMrjzyAccount = saved.some((account) => account.phone === selected) ? selected : saved[0].phone;
          mrjzyAccountSelect.value = currentMrjzyAccount;
        }
        mrjzyAccountSelect.title = mrjzyAccountSelect.selectedOptions[0]?.textContent || '';
        if (currentMrjzyAccount !== selected) await chrome.storage.local.set({ mrjzyAutoLoginAccount: currentMrjzyAccount });
        await renderClasses();
        updateMrjzyDisabled();
      };
      mrjzyAutoLoginInput?.addEventListener('change', async () => {
        const checked = mrjzyAutoLoginInput.checked;
        if (checked && (!currentMrjzyAccount || !currentMrjzyClass)) {
          mrjzyAutoLoginInput.checked = false;
          global.setMsg('请先选择一个已保存密码的每日交作业账号和班级', false);
          return;
        }
        await chrome.storage.local.set({
          mrjzyAutoLoginEnabled: checked,
          mrjzyAutoLoginAccount: currentMrjzyAccount,
          mrjzyAutoLoginClass: currentMrjzyClass
        });
        updateMrjzyDisabled();
        global.setMsg(checked ? '已启用每日交作业登录失效后自动登录' : '已关闭每日交作业登录失效后自动登录');
      });
      mrjzyAccountSelect?.addEventListener('change', async () => {
        currentMrjzyAccount = String(mrjzyAccountSelect.value || '').trim();
        currentMrjzyClass = '';
        await renderClasses();
        await chrome.storage.local.set({ mrjzyAutoLoginAccount: currentMrjzyAccount, mrjzyAutoLoginClass: currentMrjzyClass });
        mrjzyAccountSelect.title = mrjzyAccountSelect.selectedOptions[0]?.textContent || '';
        global.setMsg('已更改每日交作业登录账号');
      });
      mrjzyClassSelect?.addEventListener('change', async () => {
        currentMrjzyClass = String(mrjzyClassSelect.value || '').trim();
        await chrome.storage.local.set({ mrjzyAutoLoginClass: currentMrjzyClass });
        await saveMrjzySelectedClass();
        mrjzyClassSelect.title = mrjzyClassSelect.selectedOptions[0]?.textContent || '';
        global.setMsg('已更改每日交作业登录班级');
      });
      await renderAccounts();
    }

    if (id === 've') {
      await initVeExtras(id, data);
      if (global.__bjtuVeOptionsReady) await global.__bjtuVeOptionsReady.catch(() => false);
      if (global.BjtuVeFilePreview?.initOptions) await global.BjtuVeFilePreview.initOptions();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.platformEnabled && enableInput instanceof HTMLInputElement) {
        const latest = normalizeEnabled(changes.platformEnabled.newValue, id);
        enableInput.checked = latest[id] !== false;
        updateDisabled();
      }
      if (changes.platformVisible && showInput instanceof HTMLInputElement) {
        const latest = normalizeVisible(changes.platformVisible.newValue);
        showInput.checked = latest[id];
        updateDisabled();
      }
    });

    updateDisabled();
    if (id === 'mooc') updateDisabled();
    global.BjtuOptionTips?.setup?.();
  }

  global.BjtuPlatformOptions = Object.freeze({ init });
})(globalThis);
