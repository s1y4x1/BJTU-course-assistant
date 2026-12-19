(function (global) {
  'use strict';
  if (!global.BjtuOffscreenManager && typeof importScripts === 'function')
    importScripts(chrome.runtime.getURL('core/offscreen-manager.js'));
  let pending = null;
  const url = 'modules/phyvlab/background.html';
  const absolute = chrome.runtime.getURL(url);
  async function contexts() {
    return chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  }
  global.BjtuPhyvlabBackground = {
    fetchCourses(settings) {
      if (pending) return pending;
      pending = navigator.locks.request('bjtu-phyvlab-background-parser', async () => {
        let owned = false;
        let shared = false;
        try {
          if (global.BjtuOffscreenManager) {
            await global.BjtuOffscreenManager.ensure('phyvlab');
            shared = true;
            const response = await chrome.runtime.sendMessage({ type: 'PHYVLAB_BACKGROUND_REFRESH', settings });
            if (!response?.ok) throw Object.assign(new Error(response?.error || '物理在线后台解析失败'), { code: response?.code || '' });
            return response.courses;
          }
          const open = await contexts();
          if (open.some((context) => context.documentUrl !== absolute)) throw new Error('其他离屏任务正在运行，物理在线后台刷新将在下次重试');
          if (!open.length) {
            await chrome.offscreen.createDocument({ url, reasons: ['DOM_PARSER'], justification: '解析物理在线 Moodle 测验和成绩页面用于后台提醒' });
            owned = true;
          }
          const response = await chrome.runtime.sendMessage({ type: 'PHYVLAB_BACKGROUND_REFRESH', settings });
          if (!response?.ok) throw Object.assign(new Error(response?.error || '物理在线后台解析失败'), { code: response?.code || '' });
          return response.courses;
        } finally {
          if (shared) await global.BjtuOffscreenManager.release('phyvlab').catch(error => console.warn('[bjtu] 物理在线 parser cleanup:', error));
          // Never close another module's offscreen document.
          if (owned && (await contexts()).some((context) => context.documentUrl === absolute)) await chrome.offscreen.closeDocument();
        }
      }).finally(() => { pending = null; });
      return pending;
    }
  };
})(globalThis);
