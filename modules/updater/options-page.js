(function initBjtuUpdaterOptions(global) {
  'use strict';

  const DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED = true;
  const DEFAULT_BACKGROUND_AUTO_INSTALL_OPTIONAL_ENABLED = false;
  const DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES = 5;
  const MAX_SCHEDULE_INTERVAL_MINUTES = 525600;
  const DEFAULT_OPTIONS_SECTION_ORDER = Object.freeze([
    'updater', 'appearance', 'popup', 'platforms', 'reminders',
    'module:sso', 'module:ecard', 'module:campusnet', 'module:captcha', 'module:mail',
    'module:academic', 'module:api', 'module:local-bridge', 'module:llm',
    'module:chatroom', 'module:lepao'
  ]);
  const DEFAULT_PLATFORM_ORDER = Object.freeze(['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab']);
  const INSTALLABLE_PLATFORM_MODULE_IDS = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];

  let setMessage = (...args) => global.BjtuOptionsMessage?.show?.(...args);
  let installedModuleProgressState = null;
  let initialized = false;

  const byId = (id) => document.getElementById(id);
  const PROXY_STORAGE_KEY = 'updaterProxyMode';
  const DEFAULT_PROXY_MODE = 'auto';
  const PROXY_MODES = ['auto', 'github', 'site', 'gh-proxy.com', 'ghproxy.net', 'githubproxy.cc'];
  const normalizeProxyMode = (value) => {
    const text = String(value ?? '').trim();
    if (global.BjtuUpdaterSources?.normalizeProxyMode) return global.BjtuUpdaterSources.normalizeProxyMode(text);
    return PROXY_MODES.includes(text) ? text : DEFAULT_PROXY_MODE;
  };

  function setMsg(text, ok = true, options = {}) {
    setMessage(text, ok, options);
  }

  function normalizeScheduleIntervalMinutes(value, fallback) {
    const minutes = Math.round(Number(value));
    return Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_SCHEDULE_INTERVAL_MINUTES
      ? minutes
      : fallback;
  }

  function setScheduleIntervalEditor(prefix, minutes, fallback) {
    const normalized = normalizeScheduleIntervalMinutes(minutes, fallback);
    const valueInput = byId(`${prefix}Value`);
    const unitSelect = byId(`${prefix}Unit`);
    if (!(valueInput instanceof HTMLInputElement) || !(unitSelect instanceof HTMLSelectElement)) return;
    const unit = normalized % 1440 === 0 ? 1440 : (normalized % 60 === 0 ? 60 : 1);
    valueInput.value = String(normalized / unit);
    unitSelect.value = String(unit);
  }

  function readScheduleIntervalEditor(prefix) {
    const value = Number(byId(`${prefix}Value`)?.value || 0);
    const unit = Number(byId(`${prefix}Unit`)?.value || 1);
    const minutes = Math.round(value * unit);
    return Number.isFinite(value) && Number.isFinite(unit) && value >= 1
      && minutes >= 1 && minutes <= MAX_SCHEDULE_INTERVAL_MINUTES
      ? minutes
      : NaN;
  }

  function normalizeOptionsSectionOrder(raw) {
    return global.BjtuUiOrder?.normalizeOptionsSections(raw) || [...DEFAULT_OPTIONS_SECTION_ORDER];
  }

  function normalizePlatformOrder(raw) {
    return global.BjtuUiOrder?.normalizePlatforms(raw) || [...DEFAULT_PLATFORM_ORDER];
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
    ));
  }

  function renderInstalledModuleFileSize(bytes) {
    const safeBytes = Math.max(0, Number(bytes) || 0);
    const style = global.BjtuFileSizeEmphasis?.buildBytesStyle?.(safeBytes) || '';
    const text = typeof global.formatDownloadBytes === 'function'
      ? global.formatDownloadBytes(safeBytes)
      : (global.BjtuFileSizeEmphasis?.formatBytes?.(safeBytes) || `${safeBytes} B`);
    return `<span class="file-size-emphasis" data-file-size-bytes="${safeBytes}" style="${escapeHtml(style)}">${escapeHtml(text)}</span>`;
  }

  function buildInstalledModuleProgressHtml(state) {
    if (!state) return '';
    if (state.mode === 'download') {
      const separator = state.total > 0
        ? ` <span class="option-download-progress-separator">/</span> ${renderInstalledModuleFileSize(state.total)}`
        : '';
      return `正在下载程序包：${renderInstalledModuleFileSize(state.completed)}${separator}`;
    }
    if (state.mode === 'write') {
      return `正在安装模块：${state.completed} / ${state.total}${state.path ? ` · ${escapeHtml(state.path)}` : ''}`;
    }
    return escapeHtml(state.text);
  }

  function buildInstalledModuleOrderedIds(definitions, rawSectionOrder, rawPlatformOrder) {
    const sectionOrder = normalizeOptionsSectionOrder(rawSectionOrder);
    const platformOrder = normalizePlatformOrder(rawPlatformOrder);
    const ids = Object.keys(definitions || {});
    const byIdSet = new Set(ids);
    const ordered = [];
    const seen = new Set();
    const push = (id) => {
      const key = String(id || '');
      if (byIdSet.has(key) && !seen.has(key)) {
        seen.add(key);
        ordered.push(key);
      }
    };
    for (const sectionId of sectionOrder) {
      if (sectionId === 'platforms') {
        platformOrder.forEach(push);
        INSTALLABLE_PLATFORM_MODULE_IDS.forEach(push);
      } else if (sectionId === 'updater') {
        push('updater');
      } else if (sectionId.startsWith('module:')) {
        push(sectionId.slice('module:'.length));
      }
    }
    ids.forEach(push);
    return ordered;
  }

  async function getInstalledModuleOrderedIds(definitions) {
    const stored = await chrome.storage.local.get(['optionsSectionOrder', 'platformOrder']).catch(() => ({}));
    return buildInstalledModuleOrderedIds(definitions, stored?.optionsSectionOrder, stored?.platformOrder);
  }

  async function setupInstalledModuleOptions() {
    const list = byId('installedModuleList');
    const applyButton = byId('applyInstalledModules');
    const status = byId('installedModuleStatus');
    const progressElement = byId('installedModuleProgress');
    const progressLabel = byId('installedModuleProgressLabel');
    const progressBar = byId('installedModuleProgressBar');
    if (!(list instanceof HTMLElement) || !(applyButton instanceof HTMLButtonElement)) return;

    const updateProgress = ({ visible = true, label = '', mode = 'plain', completed = 0, total = 0, path = '' } = {}) => {
      void chrome.runtime.sendMessage({
        type: 'BJTU_UPDATER_ICON_PROGRESS',
        progress: !visible || mode === 'plain' ? { status: 'complete' } : (
          mode === 'download'
            ? { status: 'downloading', loaded: completed, total }
            : { status: 'installing', completedBytes: completed, totalBytes: total }
        )
      }).catch(() => {});
      if (!(progressElement instanceof HTMLElement)
          || !(progressLabel instanceof HTMLElement)
          || !(progressBar instanceof HTMLElement)) return;
      progressElement.hidden = !visible;
      if (!visible) {
        installedModuleProgressState = null;
        return;
      }
      installedModuleProgressState = { mode, text: label, completed: Math.max(0, Number(completed) || 0), total: Math.max(0, Number(total) || 0), path };
      progressLabel.innerHTML = buildInstalledModuleProgressHtml(installedModuleProgressState);
      const determinate = Number(total) > 0;
      progressElement.classList.toggle('is-indeterminate', !determinate);
      progressBar.style.width = determinate
        ? `${Math.min(100, Math.max(0, Number(completed) || 0) / Number(total) * 100)}%`
        : '';
    };

    await global.BjtuModuleRegistry?.ready;
    const definitions = global.BjtuModuleRegistry?.definitions || {};
    let updaterReady = Boolean(global.BjtuUpdaterModuleManager);
    if (!updaterReady && global.__bjtuUpdaterReady) {
      updaterReady = await global.__bjtuUpdaterReady.catch(() => false);
    }
    let updateDirectoryHandle = await global.BjtuUpdateFileSystem?.readDirectoryHandle?.().catch(() => null) || null;
    if (updaterReady && global.BjtuUpdaterModuleManager?.prepare) {
      updateDirectoryHandle = await global.BjtuUpdaterModuleManager.prepare().catch(() => null) || updateDirectoryHandle;
    }
    let hasUpdateDirectoryPermission = false;
    if (updateDirectoryHandle && typeof updateDirectoryHandle.queryPermission === 'function') {
      try {
        hasUpdateDirectoryPermission = await updateDirectoryHandle.queryPermission({ mode: 'readwrite' }) === 'granted';
      } catch {
        hasUpdateDirectoryPermission = false;
      }
    }
    const installedFiles = await global.BjtuModuleRegistry.installed;
    const installed = new Set(Object.keys(definitions).filter((id) => installedFiles[id] === true));
    list.innerHTML = '';
    const orderedIds = await getInstalledModuleOrderedIds(definitions);
    let moduleSizes = null;
    if (updaterReady && hasUpdateDirectoryPermission && typeof global.BjtuUpdaterModuleManager?.managedModuleSizes === 'function') {
      try {
        moduleSizes = await global.BjtuUpdaterModuleManager.managedModuleSizes(orderedIds) || {};
      } catch {
        moduleSizes = null;
      }
    }
    orderedIds.forEach((id) => {
      const definition = definitions[id];
      if (!definition) return;
      const label = document.createElement('label');
      label.className = 'installed-module-item';
      label.dataset.moduleId = id;
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = id;
      checkbox.checked = installed.has(id);
      checkbox.disabled = installed.has(id) && (id === 've' || id === 'updater');
      label.append(checkbox, document.createTextNode(definition.label || id));
      if (installed.has(id) && moduleSizes) {
        const bytes = Math.max(0, Number(moduleSizes[String(id || '').toLowerCase()]) || 0);
        const size = document.createElement('span');
        size.className = 'installed-module-size';
        size.innerHTML = renderInstalledModuleFileSize(bytes);
        label.append(size);
      }
      list.appendChild(label);
    });

    const selectedIds = () => [...list.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
    const hasChanges = () => {
      const selected = new Set(selectedIds());
      return Object.keys(definitions).some((id) => selected.has(id) !== installed.has(id));
    };
    const refreshButton = () => { applyButton.disabled = !hasChanges(); };
    list.addEventListener('click', (event) => {
      const item = event.target instanceof Element
        ? event.target.closest('.installed-module-item')
        : null;
      if (!(item instanceof HTMLElement)
          || !installed.has(item.dataset.moduleId || '')
          || !['ve', 'updater'].includes(item.dataset.moduleId || '')) return;
      event.preventDefault();
      setMsg('不可卸载此模块，但您可前往扩展安装目录手动删除，可能引发异常问题', false);
    });
    list.addEventListener('change', (event) => {
      global.BjtuModuleRegistry.syncSelection(list, event.target);
      refreshButton();
    });
    global.BjtuModuleRegistry.syncSelection(list);
    refreshButton();
    if (status instanceof HTMLElement) status.textContent = `已安装 ${installed.size} 个模块。取消勾选可卸载，勾选未安装模块可安装。`;

    applyButton.addEventListener('click', async () => {
      if (!hasChanges()) return;
      applyButton.disabled = true;
      list.querySelectorAll('input').forEach((input) => { input.disabled = true; });
      if (status instanceof HTMLElement) status.style.display = 'none';
      updateProgress({ label: '正在准备模块更改…' });
      try {
        const manager = updaterReady && global.BjtuUpdaterModuleManager;
        if (!manager?.applyModuleSelection) throw new Error('updater 模块未能加载');
        const result = await manager.applyModuleSelection({
          selected: selectedIds(),
          installed: [...installed],
          onProgress(progress) {
            if (progress.phase === 'download') {
              updateProgress({
                mode: 'download',
                completed: Math.max(0, Number(progress.loaded) || 0),
                total: Math.max(0, Number(progress.total) || 0)
              });
            } else if (progress.phase === 'write') {
              updateProgress({
                mode: 'write',
                completed: Math.max(0, Number(progress.completed) || 0),
                total: Math.max(0, Number(progress.total) || 0),
                path: String(progress.path || '')
              });
            }
          }
        });
        const changes = [
          result.added.length ? `安装 ${result.added.length} 个` : '',
          result.removed.length ? `卸载 ${result.removed.length} 个` : ''
        ].filter(Boolean).join('，');
        const reloadRequired = result.reload !== false;
        const completionText = reloadRequired
          ? `模块更改完成（${changes}），正在重新加载扩展…`
          : `模块更改完成（${changes}），正在刷新已打开的全屏页面…`;
        if (status instanceof HTMLElement) status.textContent = completionText;
        updateProgress({ label: completionText, completed: 1, total: 1 });
        setMsg(`模块更改完成：${changes}`);
        if (reloadRequired) {
          const uninstallView = new URLSearchParams(location.search).get('view') === 'uninstall';
          await chrome.runtime.sendMessage({
            type: 'PREPARE_APP_RESTORE_AFTER_RELOAD',
            payload: {
              source: 'module-selection',
              fileCount: Number(result.written || 0),
              restoreOptionsPath: uninstallView ? '' : 'options/options.html',
              ...(uninstallView ? { reopenApp: true, openUninstall: true } : {})
            }
          });
          setTimeout(async () => {
            await chrome.runtime.sendMessage({ type: 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE' }).catch(() => null);
            chrome.runtime.reload();
          }, 1000);
        } else {
          await chrome.runtime.sendMessage({ type: 'REFRESH_OPEN_APP_PAGES' }).catch(() => null);
          if (status instanceof HTMLElement) status.textContent = `模块更改完成（${changes}）`;
          updateProgress({ visible: false });
        }
      } catch (error) {
        if (status instanceof HTMLElement) {
          status.style.display = '';
          status.textContent = `模块更改失败：${String(error?.message || error)}`;
        }
        updateProgress({ visible: false });
        setMsg(`模块更改失败：${String(error?.message || error)}`, false);
        list.querySelectorAll('input').forEach((input) => {
          input.disabled = installed.has(input.value) && (input.value === 've' || input.value === 'updater');
        });
        refreshButton();
      }
    });
  }

  async function init(context = {}) {
    if (typeof context.setMessage === 'function') setMessage = context.setMessage;
    if (initialized) return;
    initialized = true;

    global.addEventListener('bjtu-theme-change', () => {
      if (!installedModuleProgressState) return;
      const label = byId('installedModuleProgressLabel');
      if (label instanceof HTMLElement) {
        label.innerHTML = buildInstalledModuleProgressHtml(installedModuleProgressState);
      }
    });

    const {
      backgroundAutoUpdateEnabled,
      backgroundAutoInstallOptionalEnabled,
      updateDirectoryStartupCheckEnabled,
      backgroundAutoUpdateIntervalMinutes,
      backgroundAutoUpdateStatus
    } = await chrome.storage.local.get([
      'backgroundAutoUpdateEnabled',
      'backgroundAutoInstallOptionalEnabled',
      'updateDirectoryStartupCheckEnabled',
      'backgroundAutoUpdateIntervalMinutes',
      'updateTask.progress'
    ]);

    const autoUpdateEnabledInput = byId('backgroundAutoUpdateEnabled');
    const forcedUpdateInput = byId('backgroundAutoInstallForcedEnabled');
    const optionalInstallInput = byId('backgroundAutoInstallOptionalEnabled');
    const startupCheckInput = byId('updateDirectoryStartupCheckEnabled');
    const forcedUpdateModal = byId('forced-update-confirm-modal');
    const forcedUpdateCancel = byId('forced-update-confirm-cancel');
    const forcedUpdateSubmit = byId('forced-update-confirm-submit');
    const backgroundAutoUpdateStatusEl = byId('backgroundAutoUpdateStatus');
    let forcedUpdateChangeTarget = null;

    if (autoUpdateEnabledInput instanceof HTMLInputElement) {
      autoUpdateEnabledInput.checked = backgroundAutoUpdateEnabled === undefined
        ? DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED
        : backgroundAutoUpdateEnabled === true;
    }
    const updatePromptStored = await chrome.storage.local.get(['backgroundAutoInstallForcedEnabled']);
    if (forcedUpdateInput instanceof HTMLInputElement) {
      forcedUpdateInput.checked = updatePromptStored.backgroundAutoInstallForcedEnabled !== false;
    }
    if (optionalInstallInput instanceof HTMLInputElement) {
      optionalInstallInput.checked = backgroundAutoInstallOptionalEnabled === true;
    }
    if (startupCheckInput instanceof HTMLInputElement) {
      startupCheckInput.checked = updateDirectoryStartupCheckEnabled !== false;
    }
    const progressNotificationStored = await chrome.storage.local.get([
      'updaterDownloadProgressNotificationEnabled', 'updaterInstallProgressNotificationEnabled'
    ]);
    const progressInputs = ['updaterDownloadProgressNotificationEnabled', 'updaterInstallProgressNotificationEnabled']
      .map((id) => byId(id))
      .filter((input) => input instanceof HTMLInputElement);
    progressInputs.forEach((input) => {
      input.checked = progressNotificationStored[input.id] === true;
    });
    const proxySelect = byId('updaterProxyMode');
    const proxyStored = await chrome.storage.local.get([PROXY_STORAGE_KEY]);
    if (proxySelect instanceof HTMLSelectElement) {
      proxySelect.value = normalizeProxyMode(proxyStored[PROXY_STORAGE_KEY]);
    }

    const updateBackgroundAutoUpdateOptionsDisabled = () => {
      const parentEnabled = !!byId('backgroundAutoUpdateEnabled')?.checked;
      for (const id of ['backgroundAutoInstallOptionalEnabled', 'backgroundAutoInstallForcedEnabled', 'updaterProxyMode']) {
        const child = byId(id);
        if (!(child instanceof HTMLInputElement || child instanceof HTMLSelectElement)) continue;
        child.disabled = !parentEnabled;
        child.closest('label')?.classList.toggle('is-disabled', !parentEnabled);
      }
      const editor = byId('backgroundAutoUpdateIntervalEditor');
      editor?.classList.toggle('is-disabled', !parentEnabled);
      editor?.querySelectorAll('input,select').forEach((control) => { control.disabled = !parentEnabled; });
    };

    let latestBackgroundAutoUpdateStatus = backgroundAutoUpdateStatus;
    const renderBackgroundAutoUpdateStatus = (status = latestBackgroundAutoUpdateStatus) => {
      latestBackgroundAutoUpdateStatus = status;
      if (!(backgroundAutoUpdateStatusEl instanceof HTMLElement)) return;
      const enabled = !!byId('backgroundAutoUpdateEnabled')?.checked;
      const state = String(status?.status || 'waiting');
      const activeInstall = !!(status?.manual || status?.clean)
        && ['downloading', 'selecting-modules', 'installing', 'reloading'].includes(state);
      if (!enabled && !activeInstall) {
        backgroundAutoUpdateStatusEl.textContent = '后台自动更新未启用。';
        return;
      }
      const versionName = String(status?.name || status?.version || status?.ver || '').trim();
      const messages = {
        checking: '正在后台检查更新…',
        'foreground-active': `扩展前台页面仍在使用，后台更新将在页面关闭后的例行检查中继续${versionName ? `（已检测到 ${versionName}）` : ''}。`,
        latest: `已是最新版本${versionName ? `：${versionName}` : ''}。`,
        'directory-required': `检测到${versionName ? ` ${versionName}` : '新版本'}，请先在全屏页面手动更新一次并授权扩展安装目录。`,
        'optional-update-available': `检测到非强制更新${versionName ? `：${versionName}` : ''}，已按设置保留为手动更新。`,
        downloading: `正在后台下载${versionName ? ` ${versionName}` : '更新'}…`,
        'selecting-modules': '等待在发起更新的页面确认模块…',
        installing: status?.clearing ? '正在清理扩展安装目录…'
          : `正在后台写入更新文件${status?.total ? `：${Number(status.completed || 0)} / ${Number(status.total)}` : ''}。`,
        reloading: '更新已写入，正在自动重新加载扩展…',
        'reload-pending': `更新文件已写入${versionName ? `（${versionName}）` : ''}，正在等待扩展重新加载。`,
        'reload-cooldown': `本地版本仍未更新${versionName ? `（目标 ${versionName}）` : ''}，将在下一轮后台检查时重新覆盖。`,
        complete: `后台更新已完成${versionName ? `：${versionName}` : ''}${status?.reloaded ? '，扩展已自动重新加载' : ''}。`,
        error: `后台自动更新失败：${String(status?.error || '未知错误')}`
      };
      backgroundAutoUpdateStatusEl.textContent = messages[state] || '等待下一次后台更新检查。';
    };

    const cancelForcedUpdateChange = () => {
      if (forcedUpdateModal instanceof HTMLElement) forcedUpdateModal.style.display = 'none';
      forcedUpdateChangeTarget?.focus?.();
      forcedUpdateChangeTarget = null;
    };
    const requestForcedUpdateChange = (input) => {
      if (!(input instanceof HTMLInputElement)) return;
      if (!(forcedUpdateModal instanceof HTMLElement)) {
        input.checked = true;
        return;
      }
      forcedUpdateChangeTarget = input;
      input.checked = true;
      const message = forcedUpdateModal.querySelector('.reset-confirm-message');
      if (message) {
        message.textContent = input === forcedUpdateInput
          ? '关闭后可能错过重要更新，导致部分功能不可用。确定要关闭「自动安装强制更新」吗？'
          : '关闭「后台自动检查并安装更新」也会停止强制更新的自动安装，可能错过重要更新，导致部分功能不可用。确定要关闭吗？';
      }
      forcedUpdateModal.style.display = 'flex';
      forcedUpdateCancel?.focus();
    };

    async function applyBackgroundAutoUpdateChange(enabled) {
      await chrome.storage.local.set({ backgroundAutoUpdateEnabled: enabled });
      if (autoUpdateEnabledInput instanceof HTMLInputElement) autoUpdateEnabledInput.checked = enabled;
      updateBackgroundAutoUpdateOptionsDisabled();
      renderBackgroundAutoUpdateStatus(enabled ? { status: 'checking' } : null);
      setMsg(enabled ? '已启用后台自动更新' : '已关闭后台自动更新');
    }

    autoUpdateEnabledInput?.addEventListener('change', async (event) => {
      const enabled = !!event.currentTarget.checked;
      if (!enabled && forcedUpdateInput instanceof HTMLInputElement && forcedUpdateInput.checked) {
        requestForcedUpdateChange(event.currentTarget);
        return;
      }
      await applyBackgroundAutoUpdateChange(enabled);
    });

    forcedUpdateInput?.addEventListener('change', async () => {
      if (!forcedUpdateInput.checked) {
        requestForcedUpdateChange(forcedUpdateInput);
        return;
      }
      await chrome.storage.local.set({ backgroundAutoInstallForcedEnabled: true });
      setMsg('已启用强制更新自动安装');
    });
    forcedUpdateCancel?.addEventListener('click', cancelForcedUpdateChange);
    forcedUpdateModal?.addEventListener('click', (event) => {
      if (event.target === forcedUpdateModal) cancelForcedUpdateChange();
    });
    forcedUpdateSubmit?.addEventListener('click', async () => {
      if (forcedUpdateChangeTarget === forcedUpdateInput) {
        await chrome.storage.local.set({ backgroundAutoInstallForcedEnabled: false });
        if (forcedUpdateInput instanceof HTMLInputElement) forcedUpdateInput.checked = false;
        setMsg('已关闭强制更新自动安装');
      } else if (forcedUpdateChangeTarget) {
        await applyBackgroundAutoUpdateChange(false);
      }
      cancelForcedUpdateChange();
    });
    forcedUpdateModal?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') cancelForcedUpdateChange();
    });

    optionalInstallInput?.addEventListener('change', async (event) => {
      const enabled = !!event.currentTarget.checked;
      await chrome.storage.local.set({ backgroundAutoInstallOptionalEnabled: enabled });
      setMsg(enabled ? '已启用非强制更新自动安装' : '已关闭非强制更新自动安装');
    });
    proxySelect?.addEventListener('change', async (event) => {
      if (!(event.currentTarget instanceof HTMLSelectElement)) return;
      const mode = normalizeProxyMode(event.currentTarget.value);
      event.currentTarget.value = mode;
      await chrome.storage.local.set({ [PROXY_STORAGE_KEY]: mode });
      setMsg('已应用更新代理设置');
    });
    startupCheckInput?.addEventListener('change', async (event) => {
      await chrome.storage.local.set({ updateDirectoryStartupCheckEnabled: event.currentTarget.checked === true });
      setMsg('已应用更改');
    });
    progressInputs.forEach((input) => {
      input.addEventListener('change', async (event) => {
        await chrome.storage.local.set({ [input.id]: event.currentTarget.checked === true });
        setMsg('已应用更改');
      });
    });

    const bindScheduleIntervalSetting = (prefix, key, fallback, label) => {
      const save = async () => {
        const minutes = readScheduleIntervalEditor(prefix);
        if (!Number.isFinite(minutes)) {
          setMsg(`${label}必须在 1 分钟到 365 天之间`, false);
          const stored = await chrome.storage.local.get([key]);
          setScheduleIntervalEditor(prefix, stored?.[key], fallback);
          return;
        }
        await chrome.storage.local.set({ [key]: minutes });
        setScheduleIntervalEditor(prefix, minutes, fallback);
        setMsg(`已将${label}设为 ${minutes} 分钟`);
      };
      byId(`${prefix}Value`)?.addEventListener('change', save);
      byId(`${prefix}Unit`)?.addEventListener('change', save);
    };
    setScheduleIntervalEditor('backgroundAutoUpdateInterval', backgroundAutoUpdateIntervalMinutes, DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES);
    bindScheduleIntervalSetting('backgroundAutoUpdateInterval', 'backgroundAutoUpdateIntervalMinutes', DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES, '更新检查间隔');
    bindScheduleIntervalSetting('homeworkBackgroundRefreshInterval', 'homeworkBackgroundRefreshIntervalMinutes', 30, '后台作业刷新间隔');

    const androidRecommendationSelect = byId('androidRuntimeRecommendationMode');
    const androidRecommendationKey = 'androidRuntimeRecommendationSeen';
    const renderAndroidRecommendation = (value) => {
      if (!(androidRecommendationSelect instanceof HTMLSelectElement)) return;
      androidRecommendationSelect.value = value?.never ? 'never' : (value?.apkVersion || value?.version) ? 'update' : 'open';
    };
    renderAndroidRecommendation((await chrome.storage.local.get(androidRecommendationKey))[androidRecommendationKey]);
    androidRecommendationSelect?.addEventListener('change', async () => {
      const mode = androidRecommendationSelect.value;
      androidRecommendationSelect.disabled = true;
      try {
        let preference = mode === 'never' ? { never: true } : {};
        if (mode === 'update') {
          const { version } = await globalThis.BjtuAndroidRelease.read();
          if (!version) throw new Error('APK 下载链接中没有版本号');
          preference = { apkVersion: version };
        }
        await chrome.storage.local.set({ [androidRecommendationKey]: preference });
        setMsg('已应用更改');
      } catch (error) {
        renderAndroidRecommendation((await chrome.storage.local.get(androidRecommendationKey))[androidRecommendationKey]);
        setMsg(`未能保存提醒设置：${error.message}`, false);
      } finally {
        androidRecommendationSelect.disabled = false;
      }
    });

    const updateFileConcurrencyInput = byId('updateFileConcurrency');
    if (updateFileConcurrencyInput instanceof HTMLInputElement && global.BjtuUpdateFileSystem) {
      const { normalizeFileConcurrency } = global.BjtuUpdateFileSystem;
      const stored = await chrome.storage.local.get('updateFileConcurrency');
      updateFileConcurrencyInput.value = String(normalizeFileConcurrency(stored.updateFileConcurrency) ?? '');
      updateFileConcurrencyInput.addEventListener('change', async () => {
        const count = normalizeFileConcurrency(updateFileConcurrencyInput.value);
        updateFileConcurrencyInput.value = String(count ?? '');
        await chrome.storage.local.set({ updateFileConcurrency: count });
        setMsg('已应用更改');
      });
    }

    updateBackgroundAutoUpdateOptionsDisabled();
    renderBackgroundAutoUpdateStatus(backgroundAutoUpdateStatus);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.backgroundAutoUpdateEnabled) {
        if (autoUpdateEnabledInput instanceof HTMLInputElement) {
          autoUpdateEnabledInput.checked = changes.backgroundAutoUpdateEnabled.newValue === undefined
            ? DEFAULT_BACKGROUND_AUTO_UPDATE_ENABLED
            : changes.backgroundAutoUpdateEnabled.newValue === true;
        }
        updateBackgroundAutoUpdateOptionsDisabled();
        if (!changes['updateTask.progress']) renderBackgroundAutoUpdateStatus();
      }
      if (changes.backgroundAutoInstallForcedEnabled && forcedUpdateInput instanceof HTMLInputElement) {
        forcedUpdateInput.checked = changes.backgroundAutoInstallForcedEnabled.newValue !== false;
        if (forcedUpdateModal instanceof HTMLElement) forcedUpdateModal.style.display = 'none';
      }
      if (changes.backgroundAutoInstallOptionalEnabled && optionalInstallInput instanceof HTMLInputElement) {
        optionalInstallInput.checked = changes.backgroundAutoInstallOptionalEnabled.newValue === true;
      }
      if (changes[PROXY_STORAGE_KEY] && proxySelect instanceof HTMLSelectElement) {
        proxySelect.value = normalizeProxyMode(changes[PROXY_STORAGE_KEY].newValue);
      }
      if (changes.updateDirectoryStartupCheckEnabled && startupCheckInput instanceof HTMLInputElement) {
        startupCheckInput.checked = changes.updateDirectoryStartupCheckEnabled.newValue !== false;
      }
      for (const input of progressInputs) {
        if (changes[input.id]) input.checked = changes[input.id].newValue === true;
      }
      if (changes.backgroundAutoUpdateIntervalMinutes) {
        setScheduleIntervalEditor(
          'backgroundAutoUpdateInterval',
          changes.backgroundAutoUpdateIntervalMinutes.newValue,
          DEFAULT_BACKGROUND_AUTO_UPDATE_INTERVAL_MINUTES
        );
      }
      if (changes['updateTask.progress']) renderBackgroundAutoUpdateStatus(changes['updateTask.progress'].newValue ?? null);
      if (changes.androidRuntimeRecommendationSeen) renderAndroidRecommendation(changes.androidRuntimeRecommendationSeen.newValue);
      if (changes.updateFileConcurrency && updateFileConcurrencyInput instanceof HTMLInputElement && global.BjtuUpdateFileSystem) {
        const { normalizeFileConcurrency } = global.BjtuUpdateFileSystem;
        updateFileConcurrencyInput.value = String(normalizeFileConcurrency(changes.updateFileConcurrency.newValue) ?? '');
      }
    });

    global.BjtuDirectoryPermission?.setupOptionsButton?.();
    await setupInstalledModuleOptions();
  }

  global.BjtuUpdaterOptions = { init };
})(globalThis);
