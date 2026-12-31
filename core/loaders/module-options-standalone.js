(function initStandaloneModuleOptions(global) {
  'use strict';

  const layer = global.frameElement?.parentElement;
  if (layer?.classList.contains('window-options')) {
    // Cache markup before controllers populate inputs or attach event handlers.
    const fragment = document.querySelector('[data-options-fragment]');
    if (fragment) global.frameElement.optionsTemplate = fragment.outerHTML;
    document.addEventListener('click', event => {
      if (!event.target.closest('a:is([data-module-page-link],#chatroomOpen,#llmOpenChatStandalone)')) return;
      const back = layer.parentElement?.querySelector('.window-settings');
      if (!back || layer.hidden) return;
      event.preventDefault();
      back.click();
      back.focus();
    });
  }

  function setMessage(text, ok = true, options = {}) {
    global.BjtuOptionsMessage.show(text, ok, options);
  }

  async function applyTheme() {
    const stored = global.chrome?.storage?.local
      ? await global.chrome.storage.local.get(['themeMode']).catch(() => ({}))
      : {};
    const mode = ['light', 'dark'].includes(stored.themeMode) ? stored.themeMode : 'system';
    const dark = mode === 'dark'
      || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.colorScheme = dark ? 'dark' : 'light';
  }

  async function init() {
    await applyTheme();
    if (!global.chrome?.storage?.local) {
      setMessage('当前为静态预览，扩展设置功能不可用', false);
      return;
    }
    const id = String(document.body?.dataset?.optionsModule || '');
    document.querySelectorAll('[data-module-page-link]').forEach(link => {
      link.href = chrome.runtime.getURL(`modules/${id}/page.html`);
    });
    if (!global.BjtuModuleRegistry) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('core/module-registry.js');
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });
    }
    if (!global.__bjtuApiReady) await global.BjtuModuleRegistry.loadScript('core/loaders/api-loader.js');
    await global.__bjtuApiReady;
    const controllers = {
      academic: global.BjtuAcademicOptions,
      lepao: global.BjtuLepaoOptions,
      api: global.BjtuApiOptions,
      campusnet: global.BjtuCampusnetOptions,
      captcha: global.BjtuCaptchaOptions,
      sso: global.BjtuSsoOptions,
      chatroom: global.BjtuChatroomOptions,
      mail: global.BjtuMailOptions,
      ecard: global.BjtuEcardOptions,
      'local-bridge': global.BjtuLocalBridgeOptions,
      MJ: global.BjtuMjOptions,
      llm: global.BjtuLlmOptions,
      appearance: global.BjtuAppearanceOptions,
      updater: global.BjtuUpdaterOptions,
      ve: global.BjtuPlatformOptions,
      ykt: global.BjtuPlatformOptions,
      mrjzy: global.BjtuPlatformOptions,
      jlgj: global.BjtuPlatformOptions,
      mooc: global.BjtuPlatformOptions,
      xuetangx: global.BjtuPlatformOptions,
      citel: global.BjtuPlatformOptions,
      phyvlab: global.BjtuPlatformOptions
    };
    const controller = Object.hasOwn(controllers, id) && controllers[id] || global.BjtuModuleOptionsController;
    if (!controller?.init) {
      setMessage('模块选项控制器未加载', false);
      return;
    }
    await global.BjtuModuleRegistry.loadScript('core/fullscreen-entry.js');
    await global.BjtuFullscreenEntryOptions.bind();
    await controller.init({ setMessage });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => void init(), { once: true });
  } else {
    void init();
  }
})(globalThis);
