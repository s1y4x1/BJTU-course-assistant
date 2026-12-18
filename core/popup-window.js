(function initBjtuPopupWindow(global) {
  'use strict';

  async function openCenteredPopup({ url, width, height, focused = true, panel, qrUrl = '' }) {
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
          target: { tabId }, func: prepareLoginPanel, args: [panel, origin, qrUrl]
        }).then(() => {
          if (!qrUrl) return;
          return chrome.scripting.executeScript({
            target: { tabId, allFrames: true }, func: showStandaloneWechatLayout
          });
        }).catch(error => console.warn('[bjtu] 登录面板加载失败', panel, error.message));
      };
      const timer = setTimeout(cleanup, 45000);
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.get(tabId).then(tab => updated(tabId, tab, tab)).catch(cleanup);
    }
    return win;
  }

  // WeChat ships both layouts in the same document. Keep the live OAuth session.
  function showStandaloneWechatLayout() {
    if (location.origin !== 'https://open.weixin.qq.com' || parent !== top || window === top) return;
    const page = document.querySelector('#tpl_for_page');
    const embedded = document.querySelector('#tpl_for_iframe');
    if (!page || !embedded) return;
    page.style.display = '';
    embedded.style.display = 'none';
  }

  // Runs only in the popup created above. Keep the site's original form and events.
  async function prepareLoginPanel(panel, origin, qrUrl) {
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
      [data-bjtu-login="ykt"] .changeImg, [data-bjtu-login="ykt"] .way-tips { display:none!important }
      [data-bjtu-login="jlgj"] { --login-width:100vw }
      [data-bjtu-login="jlgj"] .agreement { max-width:calc(100vw - 40px) }
      #bjtu-login-qr { position:fixed; left:0; top:0; height:100vh; border:0;
        width:calc(100vw - var(--login-width)); background:white; display:grid; place-content:center;
        text-align:center; color:#333; font:16px sans-serif; box-sizing:border-box; border-right:1px solid #ddd }
      #bjtu-login-qr img { width:min(245px,34vw); margin:16px auto }
    `;
    document.head.append(style);
    if (panel === 'jlgj') return;
    const width = panel === 'mooc' ? 560 : 416;
    const qr = document.createElement(qrUrl ? 'iframe' : 'section');
    qr.id = 'bjtu-login-qr';
    const loaded = qrUrl && new Promise(resolve => {
      qr.onload = () => resolve(true);
    });
    if (qrUrl) {
      qr.title = '微信扫码登录';
      qr.src = qrUrl;
    } else {
      qr.textContent = '请使用微信扫码登录学堂在线';
      const image = document.createElement('img');
      image.alt = '正在获取登录二维码…';
      qr.append(image);
    }
    // Keep both halves in the same stacking context as the native dialog.
    box.before(qr);
    const fit = () => {
      const scale = Math.min(1, (innerWidth - Math.min(340, innerWidth * 0.43)) / width);
      box.style.zoom = String(scale);
      box.style.setProperty('--login-width', width + 'px');
      box.style.setProperty('height', innerHeight / scale + 'px', 'important');
      qr.style.setProperty('--login-width', width * scale + 'px');
    };
    fit();
    window.addEventListener('resize', fit);
    if (loaded) await loaded;
  }

  const logins = new Map();
  function closeLogin(id) {
    const entry = logins.get(id);
    if (!entry) return;
    logins.delete(id);
    chrome.windows.onRemoved?.removeListener(entry.removed);
    if (entry.win) void chrome.windows.remove(entry.win.id).catch(() => {});
  }

  function openLogin(id, qrUrl, accountUrl, onChange) {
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
    const width = Math.min(global.screen?.availWidth || 1024, id === 'mooc' ? 944 : 800);
    entry.opening = openCenteredPopup({
      url:accountUrl, width, height:id === 'mooc' ? 596 : 540, panel:id, qrUrl
    }).then(win => {
      if (logins.get(id) !== entry) return chrome.windows.remove(win.id).catch(() => {});
      entry.win = win;
      onChange(win);
    }).catch(error => {
      if (logins.get(id) === entry) closeLogin(id);
      throw error;
    });
    return entry.opening;
  }

  async function showLoginQr(id, ticket) {
    const tabId = logins.get(id)?.win?.tabs?.[0]?.id;
    if (!tabId) return false;
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId}, args:[ticket], func:src => {
        if (location.origin !== 'https://www.xuetangx.com') return false;
        const image = document.querySelector('#bjtu-login-qr img');
        if (!image) return false;
        image.src = src;
        return true;
      }
    });
    return frame?.result === true;
  }
  global.BjtuPopupWindow = Object.freeze({ openCenteredPopup, openLogin, closeLogin, showLoginQr });
})(globalThis);
