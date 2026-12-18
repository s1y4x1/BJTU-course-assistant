(function initBjtuUiOrder(global) {
  'use strict';

  const DEFAULT_OPTIONS_SECTION_ORDER = Object.freeze([
    'updater',
    'appearance',
    'popup',
    'platforms',
    'reminders',
    'module:sso',
    'module:ecard',
    'module:campusnet',
    'module:captcha',
    'module:mail',
    'module:academic',
    'module:api',
    'module:local-bridge',
    'module:llm',
    'module:chatroom',
    'module:lepao'
  ]);
  const DEFAULT_PLATFORM_ORDER = Object.freeze(['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab']);

  function getOptionsSectionIds() {
    const discoveredModules = Object.entries(global.BjtuModuleRegistry?.definitions || {})
      .filter(([, definition]) => !!definition?.options)
      .map(([id]) => `module:${id}`);
    return [...new Set([...DEFAULT_OPTIONS_SECTION_ORDER, ...discoveredModules])];
  }

  function normalize(raw, allowed) {
    const allowedIds = [...allowed].map(String);
    const allowedSet = new Set(allowedIds);
    const seen = new Set();
    const result = [];
    (Array.isArray(raw) ? raw : []).forEach((value) => {
      const id = String(value || '');
      if (!allowedSet.has(id) || seen.has(id)) return;
      seen.add(id);
      result.push(id);
    });
    allowedIds.forEach((id) => {
      if (!seen.has(id)) result.push(id);
    });
    return result;
  }

  const ready = (async () => {
    if (!global.chrome?.storage?.local) return;
    const migrationKey = 'optionsSectionOrderDefaultsReset1';
    const stored = await chrome.storage.local.get(migrationKey);
    if (stored[migrationKey]) return;
    await chrome.storage.local.set({
      [migrationKey]: true,
      optionsSectionOrder: [...DEFAULT_OPTIONS_SECTION_ORDER]
    });
  })().catch(error => console.warn('[bjtu] 默认模块排序迁移失败：', error));

  global.BjtuUiOrder = {
    ready,
    DEFAULT_OPTIONS_SECTION_ORDER,
    DEFAULT_PLATFORM_ORDER,
    normalizeOptionsSections: (raw) => normalize(raw, getOptionsSectionIds()),
    normalizePlatforms: (raw) => normalize(raw, DEFAULT_PLATFORM_ORDER)
  };
})(globalThis);
