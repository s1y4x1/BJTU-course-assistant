(function loadBjtuPlatformModules(global) {
  'use strict';
  const scripts = {
    ykt: ['modules/ykt/network.js', 'modules/ykt/platform.js'],
    mrjzy: ['core/md5.js', 'modules/mrjzy/network.js', 'modules/mrjzy/platform.js'],
    jlgj: ['modules/jlgj/network.js', 'modules/jlgj/platform.js'],
    mooc: ['modules/mooc/platform.js'],
    xuetangx: ['modules/xuetangx/platform.js'],
    citel: ['UI/markdown.js', 'modules/citel/participants.js', 'modules/citel/platform.js'],
    phyvlab: ['modules/phyvlab/platform.js']
  };
  global.__bjtuPlatformModulesReady = (async () => {
    const autoUpdateParam = new URLSearchParams(global.location?.search || '').get('autoUpdate');
    if (autoUpdateParam === '1' || autoUpdateParam === '2') return {};
    const available = await global.BjtuModuleRegistry.ready;
    const splash = global.BjtuAppSplash;
    splash?.plan(Object.fromEntries(Object.keys(scripts).filter(id => available[id])
      .map(id => [id, global.BjtuModuleRegistry.definitions[id].label])), 'module');
    for (const [id, paths] of Object.entries(scripts)) {
      if (!available[id]) continue;
      const end = splash?.start(id);
      try {
        const styles = global.BjtuModuleRegistry.definitions[id]?.styles || [];
        for (const path of styles) {
          await global.BjtuModuleRegistry.loadStyle(`modules/${id}/${path}`);
        }
        for (const path of paths) await global.BjtuModuleRegistry.loadScript(path);
        end?.();
      } catch (error) {
        end?.(error);
        throw error;
      }
    }
    return available;
  })();
})(globalThis);
