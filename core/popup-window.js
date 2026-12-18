(function initBjtuPopupWindow(global) {
  'use strict';

  async function openCenteredPopup({ url, width, height, focused = true, offset = 0, panel }) {
    let left;
    let top;
    try {
      const current = await chrome.windows.getCurrent();
      if ([current?.left, current?.top, current?.width, current?.height]
        .every((value) => Number.isFinite(Number(value)))) {
        let center = Number(current.left) + Number(current.width) / 2;
        if (offset && global.screen?.availWidth) {
          const start = global.screen.availLeft || 0;
          const half = width / 2 + Math.abs(offset);
          center = Math.max(start + half, Math.min(center, start + global.screen.availWidth - half));
        }
        left = Math.round(center - width / 2 + offset);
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
      const label = panel === 'xuetangx' ? '手机登录' : '扫码登录';
      [...tabs?.children || []].find(el => el.textContent.trim() === label)?.click();
      selector = '.loginWrap .all-box';
    }
    const box = await wait(selector);
    if (!box) return;
    const naturalWidth = box.offsetWidth;
    const fit = () => {
      box.style.zoom = String(Math.min(1, (innerWidth - 8) / naturalWidth));
    };
    if (naturalWidth) {
      fit();
      window.addEventListener('resize', fit);
    }
    box.dataset.bjtuLogin = panel;
    const style = document.createElement('style');
    style.textContent = `
      html:has([data-bjtu-login]), body:has([data-bjtu-login]) { min-width:0!important; overflow:hidden!important }
      [data-bjtu-login] { position:fixed!important; inset:50% auto auto 50%!important;
        transform:translate(-50%,-50%)!important; margin:0!important;
        max-height:100vh; overflow:auto; box-shadow:0 0 0 2000px #eef2f6!important; background:white!important }
      [data-bjtu-login="ykt"] .changeImg, [data-bjtu-login="ykt"] .way-tips { display:none!important }
    `;
    document.head.append(style);
  }

  const pairs = new Map();
  function closeLoginPair(id) {
    const pair = pairs.get(id);
    pairs.delete(id);
    pair?.dispose();
    for (const win of pair?.windows || []) chrome.windows.remove(win.id).catch(() => {});
  }
  function openLoginPair(id, qrUrl, accountUrl, onChange) {
    if (pairs.has(id)) return pairs.get(id).opening;
    const preferred = id === 'mooc' ? 600 : 464;
    const qrPreferred = id === 'xuetangx' ? 464 : 380;
    const scale = Math.min(1, ((global.screen?.availWidth || 1280) - 12) / (preferred + qrPreferred));
    const width = Math.floor(preferred * scale);
    const qrWidth = Math.floor(qrPreferred * scale);
    const pair = { windows: [] };
    pairs.set(id,pair);
    const removed = windowId => {
      if (pairs.get(id) !== pair) return;
      const index = pair.windows.findIndex(win => win.id === windowId);
      if (index < 0) return;
      pair.windows.splice(index,1);
      if (!pair.windows.length) closeLoginPair(id);
      onChange(pair.windows[0]);
    };
    pair.dispose = () => chrome.windows.onRemoved?.removeListener(removed);
    chrome.windows.onRemoved?.addListener(removed);
    pair.opening = Promise.allSettled([
      openCenteredPopup({ url:qrUrl, width:qrWidth, height:600, offset:-(width+12)/2, focused:false,
        panel:id === 'xuetangx' ? 'xuetangx-qr' : null }),
      openCenteredPopup({ url:accountUrl, width, height:600, offset:(qrWidth+12)/2, panel:id })
    ]).then(results => {
      for (const {value:win} of results) {
        if (!win) continue;
        if (pairs.get(id) === pair) pair.windows.push(win);
        else chrome.windows.remove(win.id).catch(() => {});
      }
      if (pairs.get(id) !== pair) return;
      if (!pair.windows.length) { closeLoginPair(id); throw results[0].reason; }
      onChange(pair.windows[0]);
    });
    return pair.opening;
  }
  global.BjtuPopupWindow = Object.freeze({ openCenteredPopup, openLoginPair, closeLoginPair });
})(globalThis);
