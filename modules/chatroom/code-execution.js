(function initChatroomCodeExecution(global) {
  'use strict';
  let loading;
  async function loadUI() {
    if (global.BjtuCodeExecutionUI) return global.BjtuCodeExecutionUI;
    if (!loading) loading = (async () => {
      if (!global.BjtuModuleRegistry) await new Promise((resolve, reject) => {
        const script = document.createElement('script');script.src = chrome.runtime.getURL('core/module-registry.js');
        script.onload = resolve;script.onerror = () => reject(new Error('无法加载扩展模块注册表'));document.head.append(script);
      });
      if (!(await global.BjtuModuleRegistry.ready).api) return null;
      await global.BjtuModuleRegistry.loadScript('modules/api/code-execution-ui.js');
      return global.BjtuCodeExecutionUI;
    })().catch(error => { loading = null;throw error; });
    return loading;
  }
  global.BjtuChatroomCodeExecution = {
    bind(root, options) {
      if (![...root.querySelectorAll('.bjtu-md-codeblock-wrap[data-language]')].some(block => ['app','background','sandbox'].includes(block.dataset.language.toLowerCase()))) return Promise.resolve();
      return loadUI().then(ui => { if (root.isConnected) ui?.bindCodeBlocks(root, {...options,source:'chatroom'}); })
        .catch(error => console.warn('[bjtu] 加载代码执行控件失败：', error));
    }
  };
})(globalThis);
