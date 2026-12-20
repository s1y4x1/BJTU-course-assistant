(function initBjtuJlgjBackground() {
  'use strict';

async function clearWebsiteCache() {
  const keys = Object.keys(await chrome.storage.session.get(null)).filter(key => key.startsWith(JLGJ_CACHE));
  if (keys.length) await chrome.storage.session.remove(keys);
}

chrome.cookies.onChanged.addListener(({cookie, removed}) => {
  if (removed && cookie.name.toLowerCase() === 'token' && /(^|\.)jielong\.com$/.test(cookie.domain)) {
    void clearWebsiteCache();
  }
});

async function receiveWebsiteResponse({url, data, status}) {
  const key = jlgjResponseKey(url);
  if (!key) return;
  const {platformEnabled} = await chrome.storage.local.get('platformEnabled');
  if (!platformEnabled?.jlgj) return;
  if ([data?.Description, data?.description, data?.Message, data?.message, data?.Data, data?.data, data]
    .some(value => typeof value === 'string' && /账号异常提醒|检测到异常浏览行为/.test(value))) {
    await chrome.storage.local.set({platformEnabled:{...platformEnabled, jlgj:false}, jlgjWarningAt:Date.now()});
    await clearWebsiteCache();
    return;
  }
  if (status !== 200 || isJlgjUnauthorizedPayload(data)) return;
  // Store just the fields used by the course cards and reminder service.
  let value;
  if (key.startsWith(JLGJ_CACHE + 'detail:')) {
    const detail = data?.Data?.Data || data?.Data;
    if (!detail?.Homework) return;
    value = {Homework:{EndTime:detail.Homework.EndTime, StartTime:detail.Homework.StartTime},
      Thread:{CreateTime:detail.Thread?.CreateTime, ThreadBody:(detail.Thread?.ThreadBody || [])
        .map(part => ({Text:{Content:String(part?.Text?.Content || '')}}))}};
  } else {
    const list = extractJlgjList(data);
    if (!list) return;
    value = key === JLGJ_CACHE + 'groups'
      ? list.map(({Id, Name}) => ({Id, Name}))
      : list.map(({ThreadStrId, Subject, GroupName, Author, IsAttend, CreateTime}) =>
        ({ThreadStrId, Subject, GroupName, Author, IsAttend, CreateTime}));
  }
  await chrome.storage.session.set({[key]:{Data:value}});
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'JLGJ_RESPONSE' || sender.frameId !== 0 ||
      sender.origin !== 'https://i.jielong.com' || !sender.tab) return;
  void receiveWebsiteResponse(JSON.parse(message.json)).catch(error => console.warn('[bjtu] jlgj:', error));
});

async function injectJlgjThemeIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: ['https://i.jielong.com/*'] }).catch(() => []);
  await Promise.allSettled((tabs || []).filter((tab) => tab?.id).map((tab) =>
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['modules/jlgj/theme.js'] })
  ));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.jlgjAlwaysDarkModeEnabled) void injectJlgjThemeIntoOpenTabs();
});
chrome.runtime.onStartup.addListener(() => { void injectJlgjThemeIntoOpenTabs(); });
void injectJlgjThemeIntoOpenTabs();

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'JLGJ_CLEAR_LOGIN_DARK' || !sender?.tab?.id) return;
  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id },
    world: 'MAIN',
    func: () => {
      const restore = (selector, property, valueKey, priorityKey) => {
        document.querySelectorAll(selector).forEach((element) => {
          if (!(element instanceof HTMLElement)) return;
          const value = element.dataset[valueKey] || '';
          const priority = element.dataset[priorityKey] || '';
          if (value) element.style.setProperty(property, value, priority);
          else element.style.removeProperty(property);
          delete element.dataset[valueKey];
          delete element.dataset[priorityKey];
        });
      };
      restore('[data-bjtu-jlgj-login-bg]', 'background', 'bjtuJlgjLoginBg', 'bjtuJlgjLoginBgPriority');
      restore('[data-bjtu-jlgj-login-color]', 'color', 'bjtuJlgjLoginColor', 'bjtuJlgjLoginColorPriority');
      document.getElementById('__bjtu_jlgj_dark_style__')?.remove();
      try { globalThis.__bjtuJlgjDarkObserver?.disconnect(); } catch { /* ignore */ }
      globalThis.__bjtuJlgjDarkObserver = null;
      globalThis.__bjtuJlgjDarkObserverVersion = 0;
    }
  }).catch(() => {});
});

})();
