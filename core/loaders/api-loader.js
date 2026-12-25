(function loadBjtuApiPage(global) {
  'use strict';
  global.__bjtuApiReady = (async () => {
    const available = await global.BjtuModuleRegistry.ready;
    if (!available.api) return false;
    await global.BjtuModuleRegistry.loadScript('modules/api/execution-history.js');
    if(available.updater && !global.BjtuUpdaterProgressOptions)await global.BjtuModuleRegistry.loadScript('modules/updater/progress-options-ui.js');
    if(available.updater && !global.BjtuUpdateFileSystem)await global.BjtuModuleRegistry.loadScript('modules/updater/filesystem.js');
    await global.BjtuModuleRegistry.loadScript('modules/api/script-files.js');
    await global.BjtuModuleRegistry.loadScript('modules/api/script-library.js');
    await global.BjtuModuleRegistry.loadScript('modules/api/page.js');
    await global.BjtuModuleRegistry.loadScript('core/format-result.js');
    await global.BjtuModuleRegistry.loadScript('modules/api/code-execution-ui.js');
    await global.BjtuModuleRegistry.loadStyle('modules/chatroom/operation-result.css');
    return true;
  })().catch((error) => {
    console.error('[bjtu] 扩展接口加载失败：', error);
    return false;
  });
})(globalThis);
