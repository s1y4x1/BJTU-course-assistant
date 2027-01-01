(function initBjtuModuleRegistry(global) {
  'use strict';

  // BEGIN GENERATED MODULES (scripts/generate-module-registry.mjs)
  const MODULES = Object.freeze({
    "MJ": {"label":"MJ","activationKey":"mjModuleActivated","styles":["options.css"],"files":["options.html","options.js","media-replacer.js"],"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "academic": {"label":"教务系统","styles":["options.css"],"files":["system.js","cache-store.js","score-statistics.js","assessment.js","assessment-parser.html","assessment-button.js","options.html","options.js","page.html"],"page":{"fragment":"page.html","style":"options.css","script":"options.js","scripts":["cache-store.js","score-statistics.js"]},"options":{"fragment":"options.html","style":"options.css","script":"options.js","scripts":["cache-store.js","score-statistics.js"]}},
    "api": {"label":"扩展接口","styles":["options.css","operations-ui.css"],"files":["data-queries.js","operations.js","background.js","page.js","execution-history.js","code-execution-ui.js","operations-ui.js","operations-ui.html","options.html","options.js","page.html","run.js","run.css","script-library.js","script-files.js","script-reminders.js","scripts/黑白纪念.js","scripts/圣诞主题.js","scripts/新春主题.js","scripts/校园网缴费提醒.js","scripts/AI 助手主动消息.js","scripts/时间线视图提示.js"],"sharedFiles":["modules/chatroom/operation-result.css"],"options":{"fragment":"options.html","style":"options.css","script":"options.js","styles":["operations-ui.css"],"scripts":["operations-ui.js"]}},
    "campusnet": {"label":"校园网","styles":["options.css"],"files":["background.js","options.html","options.js","page.html"],"page":{"fragment":"page.html","style":"options.css","script":"options.js"},"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "captcha": {"label":"本地验证码识别","styles":["options.css"],"files":["recognizer.js","offscreen.html","offscreen.js","worker.js","options.html","options.js","core-loader.js","vendor/tesseract.min.js","vendor/worker.min.js","vendor/ort.min.js","ecard.js","ecard-charset.js","ecard-options.js","image-fill.js"],"options":{"fragment":"options.html","style":"options.css","scripts":["ecard-charset.js","ecard.js","ecard-options.js"],"script":"options.js"}},
    "chatroom": {"label":"局域网聊天室","launcher":{"page":"chat.html","customButton":true},"files":["chat.html","chat.css","chat.js","code-execution.js","operation-result.css","settings.js","conversations.js","reconcile.js","sidebar.js","transport.js","relay.js","relay-file-channel.js","link.js","launch.js","background.js","background-mode.js","engine-lease.js","options-lease.js","options.html","options.css","options.js"],"options":{"fragment":"options.html","style":"options.css","scripts":["engine-lease.js","transport.js","relay.js","link.js","options-lease.js","settings.js","conversations.js","reconcile.js"],"script":"options.js"},"page":{"fragment":"chat.html"}},
    "citel": {"label":"CITEL","styles":["platform.css","participants.css"],"files":["participants.js","platform.js","background.js","background.html","background-page.js","options.html"]},
    "ecard": {"label":"一卡通","styles":["options.css"],"files":["vendor/crypto.js","system.js","options.html","options.js","page.html"],"page":{"fragment":"page.html","style":"options.css","scripts":["vendor/crypto.js","system.js"],"script":"options.js"},"options":{"fragment":"options.html","style":"options.css","scripts":["vendor/crypto.js","system.js"],"script":"options.js"}},
    "jlgj": {"label":"接龙管家","files":["network.js","platform.js","background.js","theme.js","responses.js","options.html"]},
    "lepao": {"label":"步道乐跑","launcher":{"page":"page.html","iconKey":"lepaoFullscreenButtonIcon"},"files":["options.html","options.css","options.js","page.html","page.js","protocol.js","login.js","route.js","plan.js","task.js","map.js","run-ui.js","reminders.js","hosting-client.js","background.js","README.md","LICENSE-autolepao.txt"],"options":{"fragment":"options.html","style":"options.css","script":"options.js"},"page":{"fragment":"page.html","style":"options.css","script":"page.js"}},
    "llm": {"label":"AI 助手","dependencies":["api"],"styles":["options.css","app.css","chat.css"],"files":["background.js","defaults.js","proactive.js","proactive-app.js","model-info.js","composer.js","qwen-client.js","qwen-tab-transport.js","content-script.js","local-client.js","compatible-client.js","local-model.js","agent.js","SystemPrompt.md","icon.svg","app.html","app.js","chat.html","chat.css","chatroom.css","options.html","options.js"],"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "local-bridge": {"label":"本地程序桥接","dependencies":["api"],"files":["client.js","README.md","install.ps1","package.json","package-lock.json","src/config.js","src/server.js","src/launcher.js","pwa/index.html","pwa/manifest.webmanifest","pwa/app.js","pwa/app.css","pwa/icon.svg","pwa/sw.js","src/chatroom-server.js","src/chatroom-federation.js","src/chatroom-terminal.js","src/check-dependencies.js","options.html","options.css","options.js"],"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "mail": {"label":"BJTU 邮件系统","styles":["options.css"],"files":["system.js","options.html","options.js","page.html"],"page":{"fragment":"page.html","style":"options.css","script":"options.js"},"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "mooc": {"label":"中国大学MOOC","styles":["platform.css"],"files":["platform.js","background.js","inject.js","options.html"]},
    "mrjzy": {"label":"每日交作业","styles":["platform.css"],"files":["network.js","platform.js","options.html"]},
    "phyvlab": {"label":"物理在线","styles":["platform.css"],"files":["platform.js","background.js","background.html","background-page.js","options.html"]},
    "sso": {"label":"统一身份认证","styles":["options.css"],"files":["system.js","vendor/sm2.min.js","sso-login-capture.js","sso-login-capture-main.js","options.html","options.js"],"options":{"fragment":"options.html","style":"options.css","script":"options.js"}},
    "updater": {"label":"更新组件","styles":["app.css"],"files":["options.html","options-page.js","app.html","sources.js","progress-options-ui.js","proxy-options-ui.js","checker.js","background.js","filesystem.js","directory-permission.html","directory-permission.js"]},
    "ve": {"label":"智慧课程平台","required":true,"styles":["platform.css","uploader/saved-uploads.css"],"files":["vendor/des.js","login-utils.js","login-credentials-dialog.js","login-overlay.js","account-store.js","video-page.js","video-page.css","video-native-layout.js","course-menu-main.js","course-homework-stats.js","course-teacher-switch.js","course-teacher-switch-background.js","account-login.js","homework-core.js","platform.js","session.js","resource-space/api.js","resource-space/view.js","resource-space/index.js","resource-download.js","file-preview.js","header-qr.js","login-service.js","anti-debug.js","background-homework.js","external-script-options.js","external-script-compat.js","uploader/duplicate-dialog-loader.js","uploader/duplicate-dialog.css","uploader/duplicate-dialog.html","uploader/saved-uploads.js","uploader/upload-manager.js","uploader/upload-common.js","uploader/saved-uploads.html","uploader/index.html","uploader/index.css","uploader/index.js","options.html"]},
    "xuetangx": {"label":"学堂在线","styles":["platform.css"],"files":["platform.js","options.html"]},
    "ykt": {"label":"雨课堂","files":["network.js","platform.js","options.html"]}
  });
  // END GENERATED MODULES

  async function exists(id, deferOptions = false) {
    if (!MODULES[id]) return false;
    try {
      const { styles = [], files: assets = [], options } = MODULES[id];
      // The options page loads and validates each card independently.
      const deferred = deferOptions ? ['options.html', options?.fragment, options?.style, options?.script] : [];
      const files = ['module.json', ...styles, ...assets]
        .filter(path => !deferred.includes(path))
        .map(path => `modules/${id}/${path}`);
      files.push(...(MODULES[id].sharedFiles || []));
      const checks = await Promise.all(files.map(async path => {
        const response = await fetch(chrome.runtime.getURL(path), { cache: 'no-store' });
        // Only the status is needed. Release each stream without waiting for the other files.
        void response.body?.cancel?.().catch(() => {});
        return response.ok;
      }));
      return checks.every(Boolean);
    } catch {
      return false;
    }
  }

  if (typeof document !== 'undefined') {
    global.__bjtuDatabaseMigrationReady = (async () => {
      await Promise.resolve();
      if (window.parent !== window && window.parent.__bjtuDatabaseMigrationReady) {
        return window.parent.__bjtuDatabaseMigrationReady;
      }
      await loadScript('core/database-migration.js');
      return global.BjtuDatabaseMigration.run();
    })();
  }

  const installed = (async () => {
    const deferOptions = typeof document !== 'undefined' && !!document.getElementById('options-module-slots');
    const entries = await Promise.all(Object.keys(MODULES).map(async (id) => [id, await exists(id, deferOptions)]));
    return Object.fromEntries(entries);
  })();

  const splash = global.BjtuAppSplash;
  splash?.track('registry', installed);
  splash?.track('databaseReady', global.__bjtuDatabaseMigrationReady, '数据库检查');
  splash?.plan({moduleSettings:'模块设置'});
  const ready = (async () => {
    await global.__bjtuDatabaseMigrationReady;
    const available = { ...await installed };
    if (splash) splash.track('moduleSettings', ready);
    for (const id of Object.keys(MODULES)) {
      if ([...withDependencies([id])].some((dependency) => !available[dependency])) available[id] = false;
    }
    global.__bjtuAvailableModules = available;
    if(available.llm){
      if(typeof document!=='undefined')await loadScript('modules/llm/defaults.js');
      await global.BjtuLlmDefaults?.ensure();
    }
    if (available.llm && available.chatroom) {
      const state = await chrome.storage.local.get(['llmChatroomIntegrated', 'llmEnabled']);
      if (!state.llmChatroomIntegrated) await chrome.storage.local.set({
        ...(state.llmEnabled === 'hidden' ? {} : {llmEnabled:false}),
        llmChatroomIntegrated:true
      });
    } else {
      await chrome.storage.local.remove('llmChatroomIntegrated');
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.modulesReady = '1';
      document.querySelectorAll('[data-module]').forEach((element) => {
        const ids = String(element.getAttribute('data-module') || '').split(/\s+/).filter(Boolean);
        const missing = ids.some((id) => !available[id]);
        element.hidden = missing;
        if (missing) element.style.setProperty('display', 'none', 'important');
        else element.style.removeProperty('display');
      });
    }
    return available;
  })();

  function has(id) {
    return global.__bjtuAvailableModules?.[id] === true;
  }

  function withDependencies(ids) {
    const selected = new Set(ids);
    const visit = (id) => {
      for (const dependency of MODULES[id]?.dependencies || []) {
        if (selected.has(dependency)) continue;
        selected.add(dependency);
        visit(dependency);
      }
    };
    for (const id of [...selected]) visit(id);
    return selected;
  }

  function syncSelection(container, changed = null) {
    const inputs = [...container.querySelectorAll('input[type="checkbox"]')];
    let selected = new Set(inputs.filter((input) => input.checked).map((input) => input.value));
    if (changed && !changed.checked) {
      for (const id of [...selected]) {
        if (withDependencies([id]).has(changed.value)) selected.delete(id);
      }
    }
    selected = withDependencies(selected);
    inputs.forEach((input) => { input.checked = selected.has(input.value); });
    return selected;
  }

  function assertDependencies(selected, presentIds) {
    const present = new Set(presentIds);
    for (const id of selected) {
      for (const dependency of withDependencies(MODULES[id]?.dependencies || [])) {
        if (!present.has(dependency)) {
          throw new Error(`${MODULES[id]?.label || id}需要前置模块「${MODULES[dependency]?.label || dependency}」，但本地或更新包中未找到该模块`);
        }
      }
    }
  }

  const scriptLoads = new Map();
  function loadScript(path) {
    const url = chrome.runtime.getURL(path);
    if (scriptLoads.has(url)) return scriptLoads.get(url);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.onload = () => resolve(path);
      script.onerror = () => reject(new Error(`无法加载模块脚本：${path}`));
      document.head.appendChild(script);
    });
    scriptLoads.set(url, promise);
    promise.catch(() => scriptLoads.delete(url));
    return promise;
  }

  const pendingStyles = new Map();
  function loadStyle(path) {
    const url = chrome.runtime.getURL(path);
    if (pendingStyles.has(url)) return pendingStyles.get(url);
    const existing = [...document.querySelectorAll('link[rel="stylesheet"]')]
      .find((link) => link.href === url);
    if (existing?.sheet) return Promise.resolve(path);
    const pending = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      link.onload = () => resolve(path);
      link.onerror = () => {
        link.remove();
        reject(new Error(`无法加载模块样式：${path}`));
      };
      if (existing) existing.replaceWith(link);
      else document.head.appendChild(link);
    }).finally(() => pendingStyles.delete(url));
    pendingStyles.set(url, pending);
    return pending;
  }

  const getSharedFiles = selected => new Set([...selected].flatMap(id => MODULES[id]?.sharedFiles || []));
  // Use explicit IDs: the main options document hosts several modules at once.
  global.BjtuModules = {
    forModule(id) {
      if (!Object.hasOwn(MODULES, id)) throw new Error('未注册模块：' + id);
      const definition = MODULES[id];
      const key = name => 'module:' + id + ':' + name;
      const local = global.chrome.storage.local;
      return {
        settings: {
          async get(name, fallback) {
            const data = await local.get(key(name));
            return data[key(name)] ?? fallback;
          },
          set: (name, value) => local.set({[key(name)]:value}),
          remove: name => local.remove(key(name))
        },
        registerOptions(controller) {
          if (global.BjtuOptionsModules) global.BjtuOptionsModules.register(id, controller);
          else global.BjtuModuleOptionsController = controller;
        },
        openSettings() {
          const host = global.parent.BjtuFullscreenModuleWindows;
          if (host && global.frameElement?.closest('.fullscreen-module-window')?.dataset.module === id) {
            return host.openSettings(id);
          }
          global.location.assign(global.chrome.runtime.getURL('modules/' + id + '/options.html'));
        },
        close() {
          const view = global.frameElement?.closest('.fullscreen-module-window');
          if (view?.dataset.module === id) view.querySelector('.fullscreen-module-window-close').click();
          else global.close();
        },
        notify(message) {
          return global.chrome.runtime.sendMessage({type:'SYSTEM_NOTIFICATION_CREATE',
            notificationId:'module:' + id + ':' + crypto.randomUUID(),
            options:{type:'basic', title:definition.label, message:String(message), iconUrl:global.chrome.runtime.getURL('icons/128.png')}});
        }
      };
    }
  };
  global.BjtuModuleRegistry = { definitions: MODULES, installed, ready, has, exists, withDependencies, syncSelection, assertDependencies, loadScript, loadStyle, getSharedFiles };
})(globalThis);
