(function initBjtuPopupWindow(global) {
  'use strict';

  async function openCenteredPopup({ url, width, height, focused = true, panel }) {
    let left;
    let top;
    try {
      const current = await chrome.windows.getCurrent();
      if ([current?.left, current?.top, current?.width, current?.height]
        .every((value) => Number.isFinite(Number(value)))) {
        left = Math.max(0, Number(current.left) + Math.round((Number(current.width) - width) / 2));
        top = Math.max(0, Number(current.top) + Math.round((Number(current.height) - height) / 2));
      }
    } catch {
      // If the current window is unavailable, let the browser choose a position.
    }
    const win = await chrome.windows.create({ url, type: 'popup', focused, width, height, left, top });
    const tabId = win.tabs?.[0]?.id;
    if (panel && tabId && chrome.scripting?.executeScript && chrome.tabs?.onUpdated) {
      // windows.create may resolve while the new tab still contains about:blank.
      const origin = new URL(url).origin;
      const cleanup = () => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(updated);
      };
      const updated = (id, change, tab) => {
        if (id !== tabId || change.status !== 'complete' || !tab.url?.startsWith(origin + '/')) return;
        cleanup();
        void chrome.scripting.executeScript({
          target: { tabId }, func: prepareLoginPanel, args: [panel, origin]
        }).catch(error => console.warn('[bjtu] 登录面板加载失败', panel, error.message));
      };
      const timer = setTimeout(cleanup, 45000);
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.get(tabId).then(tab => updated(tabId, tab, tab)).catch(cleanup);
    }
    return win;
  }

  // Runs only in the popup created above. Keep the site's original form and events.
  async function prepareLoginPanel(panel, origin) {
    if (location.origin !== origin) return;
    const wait = async selector => {
      for (let i = 0; i < 100; i++) {
        const el = document.querySelector(selector);
        if (el) return el;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    };
    let selector;
    if (panel === 'ykt') {
      (await wait('.mabox .changeImg'))?.click();
      (await wait('.account-box .item[data-type="phone"]'))?.click();
      selector = '.login-box';
    } else if (panel === 'jlgj') {
      selector = '.login-page .login-wrap';
    } else if (panel === 'mooc') {
      const trigger = await wait('.navLoginBtn');
      (trigger?.querySelector('div') || trigger)?.click();
      selector = '.web-login-modal .ux-modal_dialog';
      const dialog = await wait(selector);
      const tab = [...dialog?.querySelectorAll('li,span,a,div') || []]
        .find(el => el.textContent.trim() === '手机号登录' && el.offsetWidth);
      tab?.click();
    } else {
      (await wait('.h_login_login.txt'))?.click();
      const tabs = await wait('.loginWrap .login-type-list');
      [...tabs?.children || []].find(el => el.textContent.trim() === '手机登录')?.click();
      selector = '.loginWrap .all-box';
    }
    const box = await wait(selector);
    if (!box) return;
    box.dataset.bjtuLogin = panel;
    const style = document.createElement('style');
    style.textContent = `
      html:has([data-bjtu-login]), body:has([data-bjtu-login]) { min-width:0!important; overflow:hidden!important }
      [data-bjtu-login] { position:fixed!important; inset:0 0 auto auto!important;
        transform:none!important; margin:0!important; border:0!important; border-radius:0!important;
        width:var(--login-width)!important; height:100vh!important; box-sizing:border-box!important;
        overflow:auto; background:white!important; box-shadow:none!important }
      [data-bjtu-login="jlgj"] { --login-width:100vw }
      [data-bjtu-login="jlgj"] .agreement { max-width:calc(100vw - 40px) }
    `;
    document.head.append(style);
    if (panel === 'jlgj') return;
    const width = panel === 'mooc' ? 560 : 416;
    const fit = () => {
      const scale = Math.min(1, innerWidth / width);
      box.style.zoom = String(scale);
      box.style.setProperty('--login-width', innerWidth / scale + 'px');
      box.style.setProperty('height', innerHeight / scale + 'px', 'important');
    };
    fit();
    window.addEventListener('resize', fit);
  }

  const logins = new Map();
  function closeLogin(id) {
    const entry = logins.get(id);
    if (!entry) return;
    logins.delete(id);
    chrome.windows.onRemoved?.removeListener(entry.removed);
    if (entry.win) void chrome.windows.remove(entry.win.id).catch(() => {});
  }

  async function usesWechat(id) {
    const key = id + 'LoginMode';
    const settings = await chrome.storage.local.get(key);
    return settings[key] === 'wechat';
  }

  function openLogin(id, accountUrl, onChange, wechatUrl) {
    if (logins.has(id)) return logins.get(id).opening;
    const entry = {};
    logins.set(id,entry);
    entry.removed = windowId => {
      if (entry.win?.id !== windowId) return;
      entry.win = null;
      closeLogin(id);
      onChange(null);
    };
    chrome.windows.onRemoved?.addListener(entry.removed);
    entry.opening = (async () => {
      if (wechatUrl && await usesWechat(id)) {
        return openCenteredPopup({ url: wechatUrl, width: 420, height: 600 });
      }
      const width = Math.min(global.screen?.availWidth || 1024, id === 'mooc' ? 576 : 432);
      return openCenteredPopup({
        url: accountUrl, width, height: id === 'mooc' ? 596 : 540, panel: id
      });
    })().then(win => {
      if (logins.get(id) !== entry) return chrome.windows.remove(win.id).catch(() => {});
      entry.win = win;
      onChange(win);
    }).catch(error => {
      if (logins.get(id) === entry) closeLogin(id);
      throw error;
    });
    return entry.opening;
  }

  global.BjtuPopupWindow = Object.freeze({ openCenteredPopup, openLogin, closeLogin, usesWechat });
})(globalThis);
