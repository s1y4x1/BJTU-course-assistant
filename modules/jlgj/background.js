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
  const record = {Data:value, updatedAt:Date.now()};
  await chrome.storage.session.set({[key]:record});
  return record;
}

// Own exactly one inactive tab. Never drive or close a tab the user opened
// or activated. The site's own client performs its normal authenticated reads.
let loading;
async function loadWebsiteHomework() {
  const read = async key => (await chrome.storage.session.get(key))[key];
  const groupsKey = JLGJ_CACHE + 'groups';
  const cached = await read(groupsKey);
  if (cached && Date.now() - cached.updatedAt < 60000) {
    const lists = await Promise.all(cached.Data.map(group => read(JLGJ_CACHE + 'threads:' + group.Id)));
    if (lists.every(Boolean)) {
      const details = lists.flatMap(list => list.Data.map(work => JLGJ_CACHE + 'detail:' + work.ThreadStrId));
      const available = await chrome.storage.session.get(details);
      if (details.every(key => available[key])) return;
    }
  }
  const start = Date.now();
  const tab = await chrome.tabs.create({url:JLGJ_WEB_BASE, active:false});
  let owned = !tab.active;
  const activated = info => { if (info.tabId === tab.id) owned = false; };
  chrome.tabs.onActivated.addListener(activated);
  async function check() {
    const current = await chrome.tabs.get(tab.id);
    if (!owned || current.active || !(current.pendingUrl || current.url)?.startsWith('https://i.jielong.com/')) {
      owned = false;
      throw new Error('已停止接龙管家临时页面读取');
    }
    if (!(await chrome.storage.local.get('platformEnabled')).platformEnabled?.jlgj) throw new Error('接龙管家已停用');
  }
  async function waitFor(key, timeout) {
    const until = Date.now() + timeout;
    do {
      await new Promise(resolve => setTimeout(resolve, 250));
      await check();
      const record = await read(key);
      if (record?.updatedAt >= start) return record;
    } while (Date.now() < until);
  }
  try {
    const groups = await waitFor(groupsKey, 15000);
    if (!groups) throw new Error('官网未返回班级列表，请检查登录状态');
    // Keep the class page in place. Only request IDs in the user's own list.
    async function readInPage(url) {
      await check();
      const [injected] = await chrome.scripting.executeScript({
        target:{tabId:tab.id}, world:'MAIN', args:[url],
        func:async endpoint => {
          if (location.origin !== 'https://i.jielong.com' || location.pathname !== '/my-class') return null;
          const response = await fetch(endpoint, {
            credentials:'include', headers:{Accept:'application/json'}, signal:AbortSignal.timeout(15000),
            bjtuWebsiteRead:true
          });
          return {status:response.status, data:await response.json()};
        }
      });
      const response = injected?.result;
      if (!response) throw new Error('接龙管家班级页不可用');
      const saved = await receiveWebsiteResponse({url, ...response});
      if (!saved) throw new Error('官网未授权读取或响应无效，已停止请求');
      return saved;
    }
    const missing = new Set();
    for (const group of groups.Data) {
      const groupId = String(group.Id || '');
      if (!/^[\w-]+$/.test(groupId)) continue;
      const current = await read(JLGJ_CACHE + 'threads:' + groupId);
      const threads = current?.updatedAt >= start ? current : await readInPage(
        JLGJ_API_BASE + '/api/Thread/GroupThreads?pageIndex=1&pageSize=20&groupId=' + groupId + '&groupListType=0');
      for (const work of threads.Data) {
        const id = String(work.ThreadStrId || '');
        if (/^[\w-]+$/.test(id) && !await read(JLGJ_CACHE + 'detail:' + id)) missing.add(id);
      }
    }
    for (const id of missing) {
      await readInPage(JLGJ_API_BASE + '/api/Homework/HomeworkDetail?threadId=' + id);
    }
  } finally {
    chrome.tabs.onActivated.removeListener(activated);
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (owned && current && !current.active && (current.pendingUrl || current.url)?.startsWith('https://i.jielong.com/')) {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== 'JLGJ_LOAD_WEBSITE' || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  loading ||= loadWebsiteHomework().finally(() => { loading = null; });
  loading.then(() => respond({ok:true}), error => respond({ok:false, message:error.message}));
  return true;
});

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
