const FILE_BASE = 'http://123.121.147.7:8081';

function formatLauncherCount(count) {
  if (count < 10000) return String(count);
  const [scale, suffix] = count >= 999950 ? [1e6, 'M'] : [1e3, 'K'];
  return Number((count / scale).toFixed(1)) + suffix;
}

const PLATFORM_LOGIN_ASSIST_POLL_INTERVAL_MS = 1000;
const DEFAULT_PLATFORM_SESSION_ID = 'D571D57D255EA0BECF299C45D4C0468A';

// Platform header `sessionId` is maintained at runtime (NOT saved in settings).
let runtimePlatformSessionId = DEFAULT_PLATFORM_SESSION_ID;

// DOM
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const fileList = document.getElementById('file-list');
const usernameInput = document.getElementById('username-input');
const accountHistorySelect = document.getElementById('account-history-select');
const xqSelect = document.getElementById('xq-select');
const jsessionidInput = document.getElementById('jsessionid-input');
const quickSkin = document.getElementById('appearanceSkin');
const quickTransparency = document.getElementById('transparencyEnabled');
function fitQuickAppearance() {
  const group = quickSkin.parentElement;
  const bar = group.parentElement;
  const items = [...group.children];
  const leading = [];
  for (let el = group.previousElementSibling; el; el = el.previousElementSibling) leading.push(el);
  const fit = new ResizeObserver(() => {
    const rect = group.getBoundingClientRect();
    if (!rect.height) return;
    const rows = new Map();
    for (const control of leading) {
      const box = control.getBoundingClientRect();
      if (!box.width) continue;
      // Flex items of different heights share the same vertical center.
      const center = Math.round(box.top + box.height / 2 - rect.top);
      rows.set(center, Math.max(rows.get(center) ?? rect.left, box.right));
    }
    const style = getComputedStyle(bar);
    const gap = parseFloat(style.columnGap);
    const actionsBottom = group.nextElementSibling.getBoundingClientRect().bottom;
    const widths = items.map(item => item.getBoundingClientRect().width);
    let next = 0;
    for (const [center, left] of [...rows].sort(([a], [b]) => a - b)) {
      let right = rect.top + center < actionsBottom ? parseFloat(style.paddingRight) : 0;
      const start = next;
      let space = rect.right - right - left;
      while (next < items.length && space >= widths[next] + gap) {
        space -= widths[next++] + gap;
      }
      for (let i = next - 1; i >= start; i--) {
        items[i].style.top = center + 'px';
        items[i].style.right = right + 'px';
        right += widths[i] + gap;
      }
    }
    items.forEach((item, i) => item.classList.toggle('quick-overflow', i >= next));
  });
  for (const element of [bar, ...leading, ...items]) fit.observe(element);
}
function systemModeIcon() {
  const platform = navigator.userAgentData?.platform || navigator.userAgent;
  if (/Android|CrOS|Chrome OS/i.test(platform) || screen.width < 768) return '📱';
  return screen.width < 1600 ? '💻' : '🖥️';
}
function bindQuickMode(id, label, setting, event, choices) {
  const button = document.getElementById(id);
  const modes = Object.keys(choices);
  function render() {
    const [icon, name] = choices[setting.getMode()];
    button.textContent = icon || systemModeIcon();
    button.title = label + '：' + name + '（点击切换）';
    button.setAttribute('aria-label', button.title);
  }
  button.addEventListener('click', () => {
    const next = modes[(modes.indexOf(setting.getMode()) + 1) % modes.length];
    void chrome.storage.local.set({[setting.storageKey]:next});
  });
  window.addEventListener(event, render);
  screen.addEventListener('change', render);
  render();
}
bindQuickMode('quick-theme-mode','颜色模式',BjtuTheme,'bjtu-theme-change',{
  system:['','跟随系统'],light:['☀️','浅色'],dark:['🌙','深色']
});
bindQuickMode('quick-animation-mode','动画效果',BjtuMotion,'bjtu-animation-change',{
  system:['','跟随系统'],on:['▶️','开启动画'],off:['⏸️','关闭动画']
});
function syncQuickAppearance() {
  quickSkin.value = document.documentElement.dataset.skin || 'classic';
  quickTransparency.checked = !document.documentElement.hasAttribute('data-opaque');
}
syncQuickAppearance();
new MutationObserver(syncQuickAppearance).observe(document.documentElement, {
  attributes:true, attributeFilter:['data-skin','data-opaque']
});
quickSkin.addEventListener('change', () => chrome.storage.local.set({appearanceSkin:quickSkin.value}));
quickTransparency.addEventListener('change', () => chrome.storage.local.set({transparencyEnabled:quickTransparency.checked}));
const totalServerBar = document.getElementById('total-server-bar');
const totalSizeInfoDiv = document.getElementById('total-size-info');
const totalPercentDiv = document.getElementById('total-percent');
const totalEtaDiv = document.getElementById('total-eta');
const copyAllBtn = document.getElementById('copy-all-btn');

function cleanRpUrl(url, { keepG = false } = {}) {
  try {
    const u = new URL(url);
    const params = new URLSearchParams(u.search);
    const id = params.get('id');
    const p = params.get('p');
    const g = keepG ? params.get('g') : null;
    const clean = new URL(u.origin + u.pathname);
    if (id) clean.searchParams.set('id', id);
    if (p) clean.searchParams.set('p', p);
    if (g) clean.searchParams.set('g', g);
    return clean.toString();
  } catch {
    return url;
  }
}

const resourceSpaceSection = document.getElementById('resource-space-section');
const resourceSpaceStatus = document.getElementById('resource-space-status');
const resourceSpaceList = document.getElementById('resource-space-list');
const resourceSearchInput = document.getElementById('resource-search-input');
const resourceInvertBtn = document.getElementById('resource-invert-btn');
const resourceCopySelectedBtn = document.getElementById('resource-copy-selected-btn');
const resourceDownloadSelectedBtn = document.getElementById('resource-download-selected-btn');
const resourceTotalBar = document.getElementById('resource-download-total-bar');
const resourceTotalSizeInfo = document.getElementById('resource-download-total-size');
const resourceTotalPercent = document.getElementById('resource-download-total-percent');
const resourceTotalSpeed = document.getElementById('resource-download-total-speed');
const resourceTotalEta = document.getElementById('resource-download-total-eta');
const updateUploadEta = BjtuTransferEta.create(text => {
  if (totalEtaDiv) totalEtaDiv.textContent = text ? `总剩余：${text}` : '';
}, formatEta);
const updateResourceEta = BjtuTransferEta.create(text => {
  if (resourceTotalEta) resourceTotalEta.textContent = text ? `总剩余：${text}` : '';
}, formatEta);
const courseListDiv = document.getElementById('course-list');
const courseLoadingStatus = document.getElementById('course-loading-status');
const layoutContainer = document.querySelector('.layout-container');
const leftColumn = document.querySelector('.left-column');
const rightColumn = document.getElementById('right-column');

function limitListMotionHeight(element, height) {
  const limit = parseFloat(getComputedStyle(element).maxHeight);
  return Number.isFinite(limit) ? Math.min(height, limit) : height;
}

(() => {
  const config = document.querySelector('.page-top-config');
  const stage = document.querySelector('.course-list-stage');
  const update = () => {
    const sticky = config.parentElement === leftColumn && getComputedStyle(config).position === 'sticky';
    const available = leftColumn.clientHeight - (sticky ? config.offsetHeight : 0);
    leftColumn.style.setProperty('--expanded-height', Math.max(1, available) + 'px');
    rightColumn.style.setProperty('--expanded-height',
      (document.body.classList.contains('course-header-sticky') ? stage : rightColumn).clientHeight + 'px');
  };
  const observer = new ResizeObserver(update);
  [leftColumn, rightColumn, stage, config].forEach(node => observer.observe(node));
  const apply = value => document.body.classList.toggle('unlimited-expanded-height', value === false);
  chrome.storage.local.get({ limitExpandedHeight: true }, prefs => apply(prefs.limitExpandedHeight));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.limitExpandedHeight) apply(changes.limitExpandedHeight.newValue);
  });
})();
const columnResizer = document.getElementById('column-resizer');
const columnCollapseToggle = document.getElementById('column-collapse-toggle');
const courseHelperEvenWidthsButton = document.getElementById('course-helper-even-widths');
const veStatusBtn = document.getElementById('ve-status-btn');
const yktStatusBtn = document.getElementById('ykt-status-btn');
const mrjzyStatusBtn = document.getElementById('mrjzy-status-btn');
const jlgjStatusBtn = document.getElementById('jlgj-status-btn');
const moocStatusBtn = document.getElementById('mooc-status-btn');
const xuetangxStatusBtn = document.getElementById('xuetangx-status-btn');
const citelStatusBtn = document.getElementById('citel-status-btn');
const phyvlabStatusBtn = document.getElementById('phyvlab-status-btn');
const popupOpenFullscreenBtn = document.getElementById('popup-open-fullscreen');

// Login modal
const loginModal = document.getElementById('login-modal');
const loginBtn = document.getElementById('login-btn');
const cancelBtn = document.getElementById('cancel-btn');

function renderDirectOpenNotice() {
  document.body.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:linear-gradient(135deg,#f8fafc 0%,#eef2ff 55%,#e0f2fe 100%);font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;">
      <div style="max-width:720px;width:100%;background:#fff;border:1px solid #dbeafe;border-radius:20px;box-shadow:0 18px 45px rgba(15,23,42,0.12);padding:32px 28px;color:#0f172a;">
        <div style="font-size:14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#2563eb;margin-bottom:12px;">BJTU 课程助手</div>
        <h1 style="margin:0 0 14px;font-size:28px;line-height:1.25;">请到 about:extensions 页面加载已解压的扩展，而非直接打开 app.html</h1>
        <p style="margin:0 0 18px;font-size:16px;line-height:1.8;color:#334155;">这个页面是扩展的工作台，只能在浏览器扩展环境中使用。请复制并在地址栏打开 <span style="font-weight:700;color:#0f172a;">about:extensions</span>，开启「开发人员模式」，再点击「加载已解压的扩展程序」载入本目录。</p>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          <button id="copy-extensions-page-url" type="button" style="display:inline-flex;align-items:center;justify-content:center;padding:10px 16px;border:0;border-radius:10px;background:#2563eb;color:#fff;font:inherit;font-weight:700;cursor:pointer;">复制 about:extensions</button>
          <span id="copy-extensions-page-status" style="color:#64748b;font-size:13px;">复制后粘贴到浏览器地址栏打开。</span>
        </div>
      </div>
    </div>`;

  const copyButton = document.getElementById('copy-extensions-page-url');
  const copyStatus = document.getElementById('copy-extensions-page-status');
  copyButton?.addEventListener('click', async () => {
    const value = 'about:extensions';
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
      document.body.appendChild(textarea);
      textarea.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      textarea.remove();
    }
    if (copyStatus) {
      copyStatus.textContent = copied
        ? '已复制，请粘贴到浏览器地址栏打开。'
        : '复制失败，请手动在地址栏输入 about:extensions';
    }
  });
}

const extensionRuntimeId = typeof chrome !== 'undefined' && chrome?.runtime ? String(chrome.runtime.id || '').trim() : '';
if ((!extensionRuntimeId && !globalThis.BJTU_ANDROID_WEBVIEW) ||
    (location.protocol !== 'chrome-extension:' && !globalThis.BJTU_ANDROID_WEBVIEW)) {
  renderDirectOpenNotice();
  throw new Error('Direct app.html open is not supported outside the extension runtime.');
}

const appSearchParams = new URLSearchParams(String(location.search || ''));
const popupMode = appSearchParams.get('popup') === '1';
const forceAccountListInitialization = appSearchParams.get('accountInit') === '1';
const forceAccountPasswordMigration = appSearchParams.get('accountInit') === '2';
if (popupMode) {
  document.body.classList.add('popup-mode');
}
fitQuickAppearance();

const fullscreenWindowLayers = globalThis.BjtuFullscreenWindowLayers || (() => {
  const windows = [];
  const sync = () => {
    const active = windows.filter((item) => item instanceof HTMLElement && item.isConnected);
    windows.splice(0, windows.length, ...active);
    active.forEach((item, index) => { item.style.zIndex = String(10004 + index); });
  };
  return {
    bringToFront(item) {
      if (!(item instanceof HTMLElement)) return;
      const index = windows.indexOf(item);
      if (index >= 0) windows.splice(index, 1);
      windows.push(item);
      sync();
    },
    remove(item) {
      const index = windows.indexOf(item);
      if (index >= 0) windows.splice(index, 1);
      sync();
    }
  };
})();
globalThis.BjtuFullscreenWindowLayers = fullscreenWindowLayers;

const openingWindowAnimations = new WeakMap();
const launcherIntroAnimations = new WeakMap();
const floatingWindowAnimations = globalThis.BjtuFloatingWindowAnimations || Object.freeze({
  animateResize(view, before) {
    const duration = globalThis.BjtuMotion?.duration(220) ?? 220;
    openingWindowAnimations.get(view)?.cancel();
    if (!duration || !before.width || !before.height) return;
    const after = view.getBoundingClientRect();
    if (!after.width || !after.height) return;
    const animation = view.animate([
      {transformOrigin:'0 0', transform:`translate(${before.left-after.left}px,${before.top-after.top}px) scale(${before.width/after.width},${before.height/after.height})`},
      {transformOrigin:'0 0', transform:'none'}
    ], {duration, easing:'cubic-bezier(.2,.8,.2,1)'});
    openingWindowAnimations.set(view, animation);
    animation.onfinish = animation.oncancel = () => {
      if (openingWindowAnimations.get(view) === animation) openingWindowAnimations.delete(view);
    };
  },
  measureVisibleButtonRect(button) {
    if (!(button instanceof HTMLButtonElement)) return null;
    const container = button.closest('.fullscreen-module-buttons');
    const containerWasHidden = container instanceof HTMLElement && container.hidden;
    const buttonWasHidden = button.hidden;
    if (container instanceof HTMLElement) container.hidden = false;
    button.hidden = false;
    button.classList.add('is-measuring-visible');
    const rect = button.getBoundingClientRect();
    button.classList.remove('is-measuring-visible');
    button.hidden = buttonWasHidden;
    if (container instanceof HTMLElement) container.hidden = containerWasHidden;
    return rect;
  },
  async animateButton(button, showing) {
    if (!(button instanceof HTMLButtonElement)) return Promise.resolve();
    const intro = launcherIntroAnimations.get(button);
    if (showing && intro?.departure) {
      intro.departure.cancel();
      delete intro.departure;
      return;
    }
    if (!showing && intro?.animations.length) {
      const remaining = Math.max(0, ...intro.animations
        .map(a => a.effect.getComputedTiming().endTime - a.currentTime));
      // Collapse the row as the button moves, without clipping the SVG.
      const departure = intro.departure ??= button.animate([
        {width:'48px', flexBasis:'48px', marginRight:'8px', transform:'translateX(0)', opacity:1},
        {width:'4px', flexBasis:'4px', marginRight:'0px', transform:'translateX(-4px)', opacity:.06}
      ], {duration:remaining, easing:'cubic-bezier(.42,0,.78,.45)', fill:'forwards'});
      departure.playbackRate = globalThis.BjtuMotion?.getSpeed?.() ?? 1;
      if (intro.animations[0].playState === 'paused') {
        departure.pause();
        departure.currentTime = 0;
      }
      await intro.finished;
      if (intro.departure !== departure) return;
      delete intro.departure;
      departure.cancel();
      button.hidden = true;
      globalThis.BjtuSyncFloatingLauncherContainer?.();
      return;
    }
    const container = button.closest('.fullscreen-module-buttons');
    if (showing && container instanceof HTMLElement) container.hidden = false;
    if (globalThis.BjtuMotion?.isEnabled?.() === false) {
      button.classList.remove('is-appearing', 'is-disappearing');
      button.hidden = !showing;
      globalThis.BjtuSyncFloatingLauncherContainer?.();
      return Promise.resolve();
    }
    const animationToken = String((Number(button.dataset.floatingAnimationToken || 0) + 1) % 1000000);
    button.dataset.floatingAnimationToken = animationToken;
    button.classList.remove('is-appearing', 'is-disappearing');
    if (showing) button.hidden = false;
    void button.offsetWidth;
    button.classList.add(showing ? 'is-appearing' : 'is-disappearing');
    return new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (event) => {
        if (event && event.target !== button) return;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        button.removeEventListener('animationend', finish);
        if (button.dataset.floatingAnimationToken !== animationToken) {
          resolve();
          return;
        }
        delete button.dataset.floatingAnimationToken;
        button.classList.remove('is-appearing', 'is-disappearing');
        if (!showing) button.hidden = true;
        globalThis.BjtuSyncFloatingLauncherContainer?.();
        resolve();
      };
      button.addEventListener('animationend', finish);
      timer = setTimeout(finish, globalThis.BjtuMotion?.duration?.(240) ?? 240);
    });
  },
  playLauncherIconIntro(button, moduleId) {
    if (!(button instanceof HTMLButtonElement) || button.hidden || globalThis.BjtuMotion?.isEnabled?.() === false) return Promise.resolve();
    const existing = launcherIntroAnimations.get(button);
    if (existing) return existing.finished;
    // A previously scheduled appear/disappear completion must not hide this click.
    delete button.dataset.floatingAnimationToken;
    button.classList.remove('is-appearing', 'is-disappearing');
    const intro = {animations:[], departure:null};
    intro.finished = (async () => {
      button.classList.remove('is-loading');
      const icon = button.querySelector(':scope > svg:not([hidden])');
      if (!(icon instanceof SVGElement) || typeof icon.animate !== 'function') return;
      const container = button.closest('.fullscreen-module-buttons');
      const layer = Math.max(10004, ...[...document.querySelectorAll('.floating-launcher-window')].map(view=>Number(view.style.zIndex)||0)) + 10;
      container?.style.setProperty('--launcher-intro-layer', String(layer));
      container?.classList.add('launcher-intro-elevated');
      button.classList.add('launcher-intro-playing');
      button.dataset.launcherIntro = moduleId;
      const {animations} = intro;
      const total = ({mail:320, ecard:340, academic:500, sso:460, chatroom:450, campusnet:450, lepao:560})[moduleId] ?? 900;
      const animate = (element, frames, delay=0, duration=total-delay, easing='cubic-bezier(.33,0,.2,1)') => {
        if (!element) return;
        const animation = element.animate(frames, {
          duration, delay, easing, fill:'both'
        });
        // Do not let synchronous module initialization consume the animation
        // before the browser has painted even its first frame.
        animation.pause();
        animation.currentTime = 0;
        animations.push(animation);
      };
      if (moduleId === 'sso') {
        animate(icon.querySelector('.launcher-intro-arrow'), [
          {transform:'translateX(0)',opacity:1},
          {transform:'translateX(4px)',opacity:1,offset:.38},
          {transform:'translateX(6px)',opacity:0,offset:.56},
          {transform:'translateX(6px)',opacity:0}
        ],0,total,'ease-in-out');
        animate(icon.querySelector('.launcher-intro-check'), [
          {strokeDashoffset:1,opacity:0},
          {strokeDashoffset:1,opacity:0,offset:.42},
          {strokeDashoffset:1,opacity:1,offset:.45},
          {strokeDashoffset:0,opacity:1}
        ],0,total,'ease-in-out');
      }
      else if (moduleId === 'ecard') animate(icon.querySelector('.launcher-intro-ecard-line'),[
        {transform:'translateX(0)',opacity:1},
        {transform:'translateX(8px)',opacity:1,offset:.8},
        {transform:'translateX(8px)',opacity:0}
      ]);
      else if (moduleId === 'academic') {
        // The cord stays pinned to the cap while the tassel swings over its front edge.
        const arc = [[0,22,9,0],[.16,21,8,-20],[.36,17,12,-36],[.52,12,15,-24],
          [.72,7,12,-12],[.9,2,9,22],[1,2,9,0]];
        animate(icon.querySelector('.launcher-intro-academic-cord'), arc.map(([offset,x,y]) =>
          ({offset,d:`path("M12 9 L${x} ${y}")`})));
        animate(icon.querySelector('.launcher-intro-academic-tassel'), arc.map(([offset,x,y,angle]) =>
          ({offset,transform:`translate(${x}px,${y}px) rotate(${angle}deg)`})));
      }
      else if (moduleId === 'campusnet') {
        const arcs = [...icon.querySelectorAll('.launcher-intro-arcs path')].reverse();
        const step = total / arcs.length;
        arcs.forEach((path,i)=>animate(path,[{opacity:0},{opacity:1}],i*step,step,'linear'));
      }
      else if (moduleId === 'chatroom') icon.querySelectorAll('.launcher-intro-chat-line').forEach((path,i)=>animate(path,[{transform:'translateX(-8px)',opacity:0},{transform:'translateX(0)',opacity:1}],i*60));
      else if (moduleId === 'mail') animate(icon.querySelector('.launcher-intro-mail-flap'),[
        {transform:'perspective(100px) rotateX(0)'},
        {transform:'perspective(100px) rotateX(160deg)'}
      ]);
      else if (moduleId === 'lepao') {
        animate(icon,[0,-1.5,0,-1.5,0].map(y=>({transform:`translateY(${y}px)`})),0,total,'linear');
        const stride = (part, poses) => animate(icon.querySelector('.launcher-intro-lepao-'+part),
          poses.map(d=>({d:`path("${d}")`})),0,total,'linear');
        const arms = ['M12 9L9 8L5 11','M12 9L11 13L15 14','M12 8L16 11L20 10','M12 9L9 12L12 15'];
        const legs = ['M10 15L6 20L2 20','M10 15L12 18L7 19','M10 15L15 18L16 22','M10 15L10 19L9 23'];
        for (const [limb,[back,rise,front,fall]] of [['arm',arms],['leg',legs]]) {
          stride(limb+'-back',[back,rise,front,fall,back]);
          stride(limb+'-front',[front,fall,back,rise,front]);
        }
      }
      if (!animations.length) animate(icon,[{transform:'scale(1)'},{transform:'scale(1.12)',offset:.5},{transform:'scale(1)'}]);
      try {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        intro.departure?.play();
        animations.forEach(animation=>{
          animation.playbackRate = globalThis.BjtuMotion?.getSpeed?.() ?? 1;
          animation.play();
        });
        await Promise.all(animations.map(animation=>animation.finished.catch(()=>{})));
      }
      finally {
        animations.forEach(animation=>animation.cancel());
        button.classList.remove('launcher-intro-playing');
        delete button.dataset.launcherIntro;
        if (!container?.querySelector('.launcher-intro-playing')) {
          container?.classList.remove('launcher-intro-elevated');
          container?.style.removeProperty('--launcher-intro-layer');
        }
      }
    })().finally(()=>{
      launcherIntroAnimations.delete(button);
    });
    launcherIntroAnimations.set(button, intro);
    return intro.finished;
  },
  async animateWindowFromButton(view, buttonRect, opening) {
    if (!(view instanceof HTMLElement) || !buttonRect || typeof view.animate !== 'function'
      || globalThis.BjtuMotion?.isEnabled?.() === false) return;
    const rect = view.getBoundingClientRect();
    const scale = 0.06;
    const collapsed = {
      opacity: 0,
      transformOrigin: '0 0',
      transform: `translate(${buttonRect.left + buttonRect.width / 2 - rect.left - rect.width * scale / 2}px, ${buttonRect.top + buttonRect.height / 2 - rect.top - rect.height * scale / 2}px) scale(${scale})`
    };
    const expanded = { opacity: 1, transformOrigin: '0 0', transform: 'translate(0, 0) scale(1)' };
    const animation = view.animate(opening ? [collapsed, expanded] : [expanded, collapsed], {
      duration: opening ? 220 : 180,
      easing: opening ? 'cubic-bezier(.2,.8,.2,1)' : 'cubic-bezier(.4,0,1,1)',
      fill: 'both'
    });
    if (opening) openingWindowAnimations.set(view, animation);
    try { animation.updatePlaybackRate(globalThis.BjtuMotion?.getSpeed?.() || 1); } catch {}
    await animation.finished.catch(() => {});
    if (openingWindowAnimations.get(view) === animation) openingWindowAnimations.delete(view);
    animation.cancel();
  }
});
globalThis.BjtuFloatingWindowAnimations = floatingWindowAnimations;

const syncFloatingLauncherContainer = () => {
  globalThis.BjtuSortFloatingLauncherButtons?.();
  const container = document.getElementById('fullscreen-module-buttons');
  if (!(container instanceof HTMLElement)) return;
  const buttons = [...container.querySelectorAll(':scope > .floating-launcher-button')];
  container.hidden = !buttons.some((button) => (
    !button.hidden || button.classList.contains('is-appearing') || button.classList.contains('is-disappearing')
  ));
};
globalThis.BjtuSyncFloatingLauncherContainer = syncFloatingLauncherContainer;

const declaredLaunchers = Object.fromEntries(Object.entries(globalThis.BjtuModuleRegistry.definitions)
  .filter(([, definition]) => definition.launcher?.page)
  .map(([id, {label, launcher}]) => [id, {
    id: id + '-fullscreen-button', label, key: id + 'FullscreenButtonEnabled',
    ...launcher
  }]));
const FULLSCREEN_MODULE_BUTTONS = Object.freeze({
  sso: {id:'sso-fullscreen-button',key:'ssoFullscreenEntry',iconKey:'ssoFullscreenButtonIcon',iconUrl:'https://sso.bjtu.edu.cn/favicon.ico',label:'统一身份认证',entry:true},
  campusnet: {id:'campusnet-fullscreen-button',key:'campusnetFullscreenEntry',iconKey:'campusnetFullscreenButtonIcon',iconUrl:'https://mis.bjtu.edu.cn/media/module/icon/icon_bxzx.png',label:'校园网',entry:true},
  ecard: {id:'ecard-fullscreen-button',key:'ecardFullscreenEntry',iconKey:'ecardFullscreenButtonIcon',iconUrl:'https://mis.bjtu.edu.cn/media/module/icon/ykt.png',label:'一卡通',entry:true},
  mail: {
    id: 'mail-fullscreen-button',
    key: 'mailFullscreenButtonEnabled',
    iconKey: 'mailFullscreenButtonIcon',
    label: 'BJTU 邮件系统'
  },
  academic: {
    id: 'academic-fullscreen-button',
    key: 'academicFullscreenButtonEnabled',
    iconKey: 'academicFullscreenButtonIcon',
    label: '教务系统'
  },
  ...declaredLaunchers
});

async function initFullscreenModuleButtons() {
  const container = document.getElementById('fullscreen-module-buttons');
  if (!(container instanceof HTMLElement)) return;
  const fullscreen = !popupMode && appSearchParams.get('view') !== 'sidepanel';
  if (!fullscreen) {
    container.hidden = true;
    return;
  }
  const available = await globalThis.BjtuModuleRegistry.ready;
  for (const [id, config] of Object.entries(declaredLaunchers)) {
    if (!available[id] || config.customButton || document.getElementById(config.id)) continue;
    const button = document.createElement('button');
    button.id = config.id;
    button.type = 'button';
    button.hidden = true;
    button.dataset.module = id;
    button.className = 'fullscreen-module-button floating-launcher-button';
    button.title = config.label;
    button.setAttribute('aria-label', '打开' + config.label);
    if (config.color) button.style.backgroundColor = config.color;
    if (config.icon) {
      const image = document.createElement('img');
      image.src = chrome.runtime.getURL(`modules/${id}/${config.icon}`);
      image.width = image.height = 26;
      image.alt = '';
      button.append(image);
    } else button.textContent = config.label.slice(0, 1);
    container.append(button);
  }
  const followAvailable = available.mail === true || available.academic === true;
  if (available.academic && available.updater && !globalThis.BJTU_ANDROID_WEBVIEW) {
    const initializeAcademicScripts = async (authorizedDirectory) => {
      const registry = globalThis.BjtuModuleRegistry;
      await registry.loadScript('modules/academic/cache-store.js');
      await registry.loadScript('modules/academic/options.js');
      await globalThis.BjtuAcademicOptions.initializeExternalScripts({ startup: true, authorizedDirectory });
    };
    const refreshAcademicScripts = event => void initializeAcademicScripts(event?.detail).catch(error => console.warn('[bjtu] 初始化教务外部脚本失败：', error));
    window.addEventListener('bjtu-extension-directory-authorized', refreshAcademicScripts);
    refreshAcademicScripts();
  }
  const FOLLOW_MODULES = ['sso','campusnet','ecard'];
  for (const id of FOLLOW_MODULES) {
    const config=FULLSCREEN_MODULE_BUTTONS[id],button=document.createElement('button');
    button.id=config.id;button.type='button';button.hidden=true;button.dataset.module=id;
    button.className='fullscreen-module-button floating-launcher-button';
    button.title=config.label;button.setAttribute('aria-label','打开'+config.label);
    const campusnetPath=[15,10,5].map(radius=>{
      const offset=radius*Math.SQRT1_2;
      return `M${12-offset} ${20-offset}a${radius} ${radius} 0 0 1 ${2*offset} 0`;
    });
    const icons={
      sso:`<g stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 8V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-3"/>
        <path class="launcher-intro-arrow" d="M2 12h13m-4-4 4 4-4 4"/>
        <path class="launcher-intro-check" d="m12 12 2.5 2.5 4-5" pathLength="1" stroke-dasharray="1" opacity="0"/>
      </g>`,
      campusnet:'<g class="launcher-intro-arcs">'+campusnetPath.map(path=>'<path d="'+path+'"/>').join('')+'</g>',
      ecard:'<path d="M3 5h18v14H3zM3 9h18"/><path class="launcher-intro-ecard-line" d="M7 14h4"/>'
    };
    button.innerHTML='<svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="2">'+icons[id]+'</svg>';
    if(id==='campusnet')button.querySelector('svg').insertAdjacentHTML('beforeend','<circle cx="12" cy="20" r="1.5" fill="currentColor" stroke="none"/>');
    const icon=document.createElement('img');icon.src=config.iconUrl;icon.width=26;icon.height=26;icon.alt='';icon.hidden=true;button.appendChild(icon);
    container.appendChild(button);
  }
  const keys = ['optionsSectionOrder','llmEnabled', 'mailMonitorStatus', 'academicUnreadChanges', ...Object.values(FULLSCREEN_MODULE_BUTTONS)
    .flatMap((item) => [item.key, item.iconKey].filter(Boolean))];
  await globalThis.BjtuUiOrder.ready;
  const stored = await chrome.storage.local.get(keys);
  if (!followAvailable) {
    const fallback = {};
    for (const id of FOLLOW_MODULES) {
      const key = FULLSCREEN_MODULE_BUTTONS[id].key;
      if (stored[key] === 'follow') { stored[key] = 'button'; fallback[key] = 'button'; }
    }
    if (Object.keys(fallback).length) void chrome.storage.local.set(fallback);
  }
  const iconPalettes=new Map();
  const applyIconPalette=(button,image,fallback)=>{
    const paint=rgb=>{
      button.dataset.adaptiveIcon='1';
      button.style.setProperty('--launcher-icon-color',`rgb(${rgb.join(' ')})`);
      button.style.setProperty('--launcher-icon-hover',`rgb(${rgb.map(value=>Math.round(value*.87)).join(' ')})`);
    };
    paint(fallback);
    if(!image||image.hidden)return;
    const url=image.src;
    if(!iconPalettes.has(url))iconPalettes.set(url,(async()=>{
      const response=await fetch(url,{cache:'force-cache'});if(!response.ok)throw new Error('图标读取失败');
      const bitmap=await createImageBitmap(await response.blob());
      try{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
        const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(bitmap,0,0,32,32);
        const data=context.getImageData(0,0,32,32).data,bins=new Map();let opaque=0,light=0;
        for(let i=0;i<data.length;i+=4){
          if(data[i+3]<96)continue;opaque++;
          const rgb=[data[i],data[i+1],data[i+2]],max=Math.max(...rgb),min=Math.min(...rgb);
          if(min>210)light++;
          if(max-min<35||max<65)continue;
          const key=rgb.map(value=>Math.floor(value/32)).join(',');const bin=bins.get(key)||{sum:[0,0,0],count:0};bin.count++;rgb.forEach((value,j)=>bin.sum[j]+=value);bins.set(key,bin);
        }
        const dominant=[...bins.values()].sort((a,b)=>b.count-a.count)[0];
        if(dominant){const rgb=dominant.sum.map(value=>Math.round(value/dominant.count));return opaque<820?rgb.map(value=>Math.round(value*.16+255*.84)):rgb;}
        return opaque&&light/opaque<.3?[240,244,248]:null;
      }finally{bitmap.close();}
    })().catch(()=>null));
    void iconPalettes.get(url).then(rgb=>{if(rgb&&image.src===url&&!image.hidden)paint(rgb);});
  };
  const moduleViewPromises = new Map();
  const moduleWindows = new Map();
  const windowPreferredSizes = new WeakMap();
  const openingModules = new Map();
  let followersOpening = null;
  let followerSourceRect = null;
  const dismissedFollowers=new Set();
  const follows=id=>FOLLOW_MODULES.includes(id)&&followAvailable&&stored[FULLSCREEN_MODULE_BUTTONS[id].key]!=='button';
  const moduleOrder=()=>globalThis.BjtuUiOrder.normalizeOptionsSections(stored.optionsSectionOrder).filter(id=>id.startsWith('module:')).map(id=>id.slice(7));
  const followingViews=()=>moduleOrder().filter(id=>available[id]&&follows(id)).map(id=>moduleWindows.get(id)).filter(view=>view&&view.dataset.closing!=='1');
  const buttonEnabled = (id, values = stored) => {
    const {entry, key, defaultEnabled = true} = FULLSCREEN_MODULE_BUTTONS[id];
    return entry ? !followAvailable || values[key] === 'button' : (values[key] ?? defaultEnabled);
  };
  globalThis.BjtuSortFloatingLauncherButtons=()=>{
    const order=moduleOrder();
    for(const button of container.querySelectorAll(':scope > .floating-launcher-button')){
      const id=button.dataset.module || Object.keys(FULLSCREEN_MODULE_BUTTONS).find(id=>FULLSCREEN_MODULE_BUTTONS[id].id===button.id) || (button.id==='llm-chat-fab'?'llm':'');
      const index=order.indexOf(id);button.style.order=String(index<0?order.length:index);
    }
  };
  let portraitGroup = null;
  let lastFocusedModuleWindow = null;
  const groupAnimations = new WeakMap();
  const hasDependentWindows = () => ['mail', 'academic'].some((id) => moduleWindows.has(id)
    && moduleWindows.get(id).dataset.closing !== '1');

  const showPanelMessage = (text, ok = true, options = {}) => {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (options?.moduleId) {
      const view = moduleWindows.get(options.moduleId);
      if (!view || view.hidden || view.dataset.closing === '1') return;
    }
    const type = options?.type === 'info' ? 'info' : (ok ? 'success' : 'error');
    showToast(String(text || ''), type, options?.persistent ? 0 : 3000);
  };

  const refreshButtonContainer = () => {
    syncFloatingLauncherContainer();
  };

  const bringToFront = (view) => {
    lastFocusedModuleWindow = view;
    if (portraitGroup && view.parentElement === portraitGroup) {
      for (const panel of portraitGroup.children) {
        panel.inert = panel !== view;
        const picker = panel.querySelector('.portrait-module-picker');
        if (picker) picker.value = view.dataset.module;
      }
    }
    fullscreenWindowLayers.bringToFront(view.parentElement === portraitGroup ? portraitGroup : view);
  };

  const animateButton = (button, showing) => {
    return floatingWindowAnimations.animateButton(button, showing)
      .finally(refreshButtonContainer);
  };

  const animateWindowFromButton = (view, buttonRect, opening) => {
    const grouped = view.parentElement === portraitGroup;
    const target = grouped && (opening ? portraitGroup.dataset.opening === '1' : !hasDependentWindows())
      ? portraitGroup : view;
    if (target === portraitGroup) {
      const existing = groupAnimations.get(target);
      if (existing?.opening === opening) return existing.promise;
      const promise = floatingWindowAnimations.animateWindowFromButton(target, buttonRect, opening).finally(() => {
        if (groupAnimations.get(target)?.promise !== promise) return;
        groupAnimations.delete(target);
        delete target.dataset.opening;
      });
      groupAnimations.set(target, { opening, promise });
      return promise;
    }
    return floatingWindowAnimations.animateWindowFromButton(target, buttonRect, opening);
  };

  const clampWindow = (view, edgeGap = 12) => {
    if (!(view instanceof HTMLElement) || view.hidden) return;
    if (isPortraitWindow() || view.parentElement === portraitGroup || view.dataset.maximized === '1') return;
    const availableWidth = Math.max(240, window.innerWidth - edgeGap * 2);
    const availableHeight = Math.max(200, window.innerHeight - edgeGap * 2);
    const rect = view.getBoundingClientRect();
    if (rect.width > availableWidth) view.style.width = `${availableWidth}px`;
    if (rect.height > availableHeight) view.style.height = `${availableHeight}px`;
    const resized = view.getBoundingClientRect();
    const left = Math.min(Math.max(edgeGap, resized.left), Math.max(edgeGap, window.innerWidth - resized.width - edgeGap));
    const top = Math.min(Math.max(edgeGap, resized.top), Math.max(edgeGap, window.innerHeight - resized.height - edgeGap));
    view.style.left = `${left}px`;
    view.style.top = `${top}px`;
    view.style.right = 'auto';
    view.style.bottom = 'auto';
  };

  const restoreWindowSize = (view, edgeGap = 12) => {
    if (!(view instanceof HTMLElement) || view.dataset.closing === '1') return;
    if (isPortraitWindow() || view.parentElement === portraitGroup || view.dataset.maximized === '1' ||
        view.dataset.manualResize === '1' || followingViews().includes(view)) return;
    const preferred = windowPreferredSizes.get(view);
    if (!preferred) return;
    const availableWidth = Math.max(240, window.innerWidth - edgeGap * 2);
    const availableHeight = Math.max(200, window.innerHeight - edgeGap * 2);
    view.style.width = `${Math.min(preferred.width, availableWidth)}px`;
    view.style.height = `${Math.min(preferred.height, availableHeight)}px`;
  };

  const isPortraitWindow = () => window.matchMedia('(orientation: portrait)').matches;
  const detachPortrait = view => {
    view.inert = false;
    view.querySelector('.portrait-module-picker')?.remove();
    if (document.body.moveBefore) document.body.moveBefore(view, null);
    else document.body.appendChild(view);
  };
  const syncPortraitGroup = () => {
    const followers=followingViews();
    if (isPortraitWindow() && followers.length && hasDependentWindows()) {
      if (!portraitGroup) {
        portraitGroup = document.createElement('div');
        portraitGroup.className = 'fullscreen-module-portrait-group floating-launcher-window';
        portraitGroup.dataset.opening = '1';
        document.body.appendChild(portraitGroup);
      }
      const views = [...followers, ...['mail', 'academic'].map((id) => moduleWindows.get(id))].filter(Boolean);
      const active = views.includes(lastFocusedModuleWindow) ? lastFocusedModuleWindow : views.at(-1);
      for (const view of views) {
        let picker = view.querySelector('.portrait-module-picker');
        if (!picker) {
          picker = document.createElement('select');
          picker.className = 'portrait-module-picker';
          picker.setAttribute('aria-label','切换窗口');
          picker.addEventListener('change', () => bringToFront(moduleWindows.get(picker.value)));
          view.querySelector(':scope > .section-title .window-settings').before(picker);
        }
        picker.replaceChildren(...views.map(({dataset:{module:id}}) => new Option(FULLSCREEN_MODULE_BUTTONS[id].label,id)));
        if (view.parentElement === portraitGroup) continue;
        fullscreenWindowLayers.remove(view);
        if (portraitGroup.moveBefore) portraitGroup.moveBefore(view, null);
        else portraitGroup.appendChild(view);
      }
      bringToFront(active);
    } else if (portraitGroup) {
      for (const view of [...portraitGroup.children]) {
        detachPortrait(view);
        if (!view.hidden) fullscreenWindowLayers.bringToFront(view);
      }
      fullscreenWindowLayers.remove(portraitGroup);
      portraitGroup.remove();
      portraitGroup = null;
    }
  };
  const PANEL_TOP_RATIO = 0.05;
  const PANEL_HEIGHT_RATIO = 0.9;
  const PANEL_SPLIT_GAP = 8;
  const panelMetrics = () => {
    const top = Math.round(window.innerHeight * PANEL_TOP_RATIO);
    const total = Math.round(window.innerHeight * PANEL_HEIGHT_RATIO);
    return { top, total };
  };
  const panelWidth = () => Math.min(420, Math.max(160, Math.round(window.innerWidth * 0.3)));
  const launcherCollapseRect = () => {
    const button = document.querySelector('#fullscreen-module-buttons .floating-launcher-button:not([hidden])');
    if (button instanceof HTMLElement) return button.getBoundingClientRect();
    const size = 44;
    return {
      left: 16,
      top: Math.max(0, window.innerHeight - size - 16),
      width: size,
      height: size
    };
  };
  const layoutFollowingPanels = () => {
    const views=followingViews().filter(view=>view.dataset.maximized!=='1');
    const {top,total}=panelMetrics(),width=panelWidth(),height=Math.max(80,(total-PANEL_SPLIT_GAP*Math.max(0,views.length-1))/Math.max(1,views.length));
    views.forEach((view,index)=>{
      Object.assign(view.style,{width:width+'px',minWidth:Math.min(320,width)+'px',height:height+'px',minHeight:Math.min(180,height)+'px',left:'12px',top:(top+index*(height+PANEL_SPLIT_GAP))+'px'});
    });
  };
  const positionDependentPanel = view => {
    if(view.parentElement===portraitGroup||view.dataset.maximized==='1')return;
    const left=followingViews().length?panelWidth()+12:0;
    const rightSpace=window.innerWidth-left-24;
    const width=Math.max(160,Math.min(parseFloat(view.style.width),rightSpace));
    Object.assign(view.style,{width:width+'px',minWidth:Math.min(320,width)+'px',minHeight:'240px',left:Math.max(12,window.innerWidth-width-12)+'px'});
  };
  const openFollowingPanels = sourceRect => {
    if(followersOpening)return followersOpening;
    followersOpening=(async()=>{
      followerSourceRect=sourceRect || followerSourceRect;
      const opened=await Promise.all(moduleOrder().filter(id=>available[id]&&follows(id)&&!dismissedFollowers.has(id)).map(async id=>{
        try{
          const view=await loadModuleView(id);
          if(!hasDependentWindows()||!follows(id)||dismissedFollowers.has(id)||view.dataset.closing==='1')return null;
          if(moduleWindows.has(id))return null;
          moduleWindows.set(id,view);view.hidden=false;bringToFront(view);return view;
        }catch(error){showPanelMessage('模块加载失败：'+error.message,false);return null;}
      }));
      layoutFollowingPanels();syncPortraitGroup();
      return opened.filter(Boolean).map(view=>isPortraitWindow()?Promise.resolve():animateWindowFromButton(view,followerSourceRect || launcherCollapseRect(),true));
    })().finally(()=>{followersOpening=null;});
    return followersOpening;
  };

  const closeModuleWindow = async (moduleId, fallbackRect = null, {automatic=false}={}) => {
    const view = moduleWindows.get(moduleId);
    if (!(view instanceof HTMLElement) || view.dataset.closing === '1') return;
    if (!automatic && portraitGroup && view.parentElement === portraitGroup) {
      const group = portraitGroup;
      if (group.dataset.closing) return;
      group.dataset.closing = '1';
      const ids = Array.from(group.children, panel => panel.dataset.module);
      await Promise.all(ids.map(id => closeModuleWindow(id, fallbackRect, {automatic:true})));
      syncPortraitGroup();
      return;
    }
    view.dataset.closing = '1';
    if(follows(moduleId)&&hasDependentWindows()&&!automatic)dismissedFollowers.add(moduleId);
    // Closing the task UI must stop its timers/requests, not leave an invisible runner.
    if (moduleId === 'lepao') view.querySelector('iframe').src = 'about:blank';
    if (moduleId === 'chatroom') view.querySelector('iframe')?.contentWindow?.postMessage({type:'BJTU_CHATROOM_WINDOW_VISIBILITY', visible:false}, location.origin);
    const config = FULLSCREEN_MODULE_BUTTONS[moduleId];
    const button = config && document.getElementById(config.id);
    const shouldShowButton = button instanceof HTMLButtonElement
      && available[moduleId] === true
      && buttonEnabled(moduleId);
    const targetRect = shouldShowButton
      ? floatingWindowAnimations.measureVisibleButtonRect(button)
      : fallbackRect || followerSourceRect || launcherCollapseRect();
    const closingGroup = portraitGroup?.dataset.closing && view.parentElement === portraitGroup;
    const closesFollowers=!closingGroup && ['mail','academic'].includes(moduleId)&&!hasDependentWindows();
    await Promise.all([
      (closingGroup && view.inert ? Promise.resolve() : animateWindowFromButton(view,targetRect,false))
        .then(() => { view.hidden = true; }),
      shouldShowButton?animateButton(button,true):Promise.resolve(),
      ...(closesFollowers?FOLLOW_MODULES.filter(follows).map(id=>closeModuleWindow(id,targetRect,{automatic:true})):[])
    ]);
    delete view.dataset.closing;
    fullscreenWindowLayers.remove(view);
    moduleWindows.delete(moduleId);
    if (view.parentElement === portraitGroup) detachPortrait(view);
    if(closesFollowers || closingGroup)dismissedFollowers.clear();
    if (!closingGroup) {
      layoutFollowingPanels();
      syncPortraitGroup();
    }
    if (!shouldShowButton && button instanceof HTMLButtonElement) await animateButton(button, false);
    refreshButtonContainer();
    if (moduleId === 'mail') void chrome.runtime.sendMessage({type:'MAIL_REFRESH_UNREAD_COUNT'}).catch(() => {});
  };

  window.addEventListener('bjtu-close-floating-windows', (event) => {
    const keep = event instanceof CustomEvent ? event.detail?.keep : null;
    for (const [moduleId, view] of moduleWindows) {
      if (view !== keep) void closeModuleWindow(moduleId);
    }
  });

  const closeWindowOnEscape = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
    const source = event.target?.ownerDocument || document;
    const hasModal = doc => [...doc.querySelectorAll('dialog[open], [aria-modal="true"]')]
      .some(element => element.getClientRects().length > 0);
    if (hasModal(source) || (source !== document && hasModal(document))) return;
    const layer = view => Number((view.parentElement === portraitGroup ? portraitGroup : view).style.zIndex) || 0;
    const candidates = [...moduleWindows.entries()].filter(([, view]) => !view.hidden && !view.inert && view.dataset.closing !== '1');
    const top = candidates.reduce((best, entry) => {
      if (!best || layer(entry[1]) > layer(best[1])) return entry;
      if (layer(entry[1]) < layer(best[1])) return best;
      return best[1] === lastFocusedModuleWindow ? best : entry;
    }, null);
    if (!top) return;
    event.preventDefault();
    void closeModuleWindow(top[0]);
  };
  window.addEventListener('keydown', closeWindowOnEscape);

  const prepareWindowInteractions = (view, moduleId) => {
    const header = view.querySelector(':scope > .section-title');
    const scrollBody = view.querySelector(':scope > .fullscreen-module-window-body');
    {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'fullscreen-module-window-close';
      close.textContent = '×';
      const moduleLabel = FULLSCREEN_MODULE_BUTTONS[moduleId]?.label
        || globalThis.BjtuModuleRegistry?.definitions?.[moduleId]?.label
        || moduleId;
      close.title = `关闭${moduleLabel}`;
      close.setAttribute('aria-label', close.title);
      const settings = document.createElement('button');
      settings.type = 'button';
      settings.className = 'window-settings';
      let optionsLayer;
      const showOptions = (visible) => {
        if (visible && !optionsLayer) {
          optionsLayer = document.createElement('div');
          optionsLayer.className = 'window-options';
          const optionsFrame = document.createElement('iframe');
          optionsFrame.title = moduleLabel + '设置';
          optionsFrame.src = moduleOptionsPageUrl(moduleId);
          optionsFrame.addEventListener('load', () => {
            optionsFrame.contentDocument?.addEventListener('keydown', closeWindowOnEscape);
            optionsFrame.contentDocument?.addEventListener('pointerdown', () => bringToFront(view), true);
          });
          optionsLayer.append(optionsFrame);
          scrollBody.after(optionsLayer);
        }
        scrollBody.inert = visible;
        view.classList.toggle('showing-options', visible);
        if (optionsLayer) optionsLayer.hidden = !visible;
        settings.textContent = visible ? '↩' : '⚙︎';
        settings.title = visible ? '返回页面' : moduleLabel + '设置';
        settings.setAttribute('aria-label', settings.title);
      };
      showOptions(false);
      settings.addEventListener('click', () => showOptions(!scrollBody.inert));
      if (!PLATFORM_IDS.includes(moduleId) && (!declaredLaunchers[moduleId] || globalThis.BjtuModuleRegistry.definitions[moduleId].options)) header?.append(settings);
      header?.append(close);
      close.addEventListener('click', () => { void closeModuleWindow(moduleId); });
    }

    let drag = null;
    if (header) {
      header.title = '双击最大化或恢复';
      const maximize = document.createElement('button');
      maximize.type = 'button';
      maximize.className = 'window-maximize';
      header.querySelector('.fullscreen-module-window-close').before(maximize);
      const updateMaximize = () => {
        const expanded = view.dataset.maximized === '1';
        maximize.title = expanded ? '恢复窗口' : '最大化窗口';
        maximize.textContent = expanded ? '❐' : '▢';
        maximize.setAttribute('aria-label', maximize.title);
      };
      updateMaximize();
      const toggleMaximize = () => {
        if (isPortraitWindow()) return;
        const before = view.getBoundingClientRect();
        if (view.dataset.maximized === '1') {
          delete view.dataset.maximized;
          syncPortraitGroup();
          layoutFollowingPanels();
          clampWindow(view);
        } else {
          view.dataset.maximized = '1';
          if (view.parentElement === portraitGroup) detachPortrait(view);
          bringToFront(view);
        }
        updateMaximize();
        floatingWindowAnimations.animateResize(view, before);
      };
      maximize.addEventListener('click', toggleMaximize);
      header.addEventListener('dblclick', (event) => {
        if (event.button !== 0 || event.target.closest('button, input, select, textarea, a')) return;
        event.preventDefault();
        event.stopPropagation();
        toggleMaximize();
      });
    }
    view.addEventListener('pointerdown', () => bringToFront(view), true);
    if (header) {
      header.addEventListener('pointerdown', (event) => {
        if (drag || isPortraitWindow() || view.parentElement === portraitGroup || view.dataset.maximized === '1' || view.dataset.closing === '1') return;
        if (event.button !== 0 || event.target.closest('button, input, select, textarea, a')) return;
        // Finish the opening transition so dragging starts at the window's settled position.
        openingWindowAnimations.get(view)?.finish();
        const { left, top, width, height } = view.getBoundingClientRect();
        drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left, top, width, height };
        header.setPointerCapture(event.pointerId);
        event.preventDefault();
      });
      header.addEventListener('pointermove', (event) => {
        if (drag?.pointer !== event.pointerId) return;
        const maxLeft = Math.max(12, window.innerWidth - drag.width - 12);
        const maxTop = Math.max(12, window.innerHeight - drag.height - 12);
        const left = Math.min(maxLeft, Math.max(12, drag.left + event.clientX - drag.x));
        const top = Math.min(maxTop, Math.max(12, drag.top + event.clientY - drag.y));
        view.style.left = `${left}px`;
        view.style.top = `${top}px`;
        view.style.right = 'auto';
        view.style.bottom = 'auto';
      });
      header.addEventListener('lostpointercapture', (event) => {
        if (drag?.pointer === event.pointerId) drag = null;
      });
    }
    if (!scrollBody || (moduleId === 'chatroom' && globalThis.BJTU_ANDROID_WEBVIEW)) return;
    const grip = document.createElement('div');
    grip.className = 'fullscreen-module-resize-grip';
    grip.setAttribute('aria-hidden', 'true');
    view.appendChild(grip);
    let resize = null;
    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || resize) return;
      event.preventDefault();
      const rect = view.getBoundingClientRect();
      const style = getComputedStyle(view);
      resize = {
        pointer: event.pointerId, x: event.clientX, y: event.clientY, rect,
        minWidth: parseFloat(style.minWidth) || 0, minHeight: parseFloat(style.minHeight) || 0,
        left: scrollBody.scrollLeft, top: scrollBody.scrollTop
      };
      view.classList.add('is-resizing');
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener('pointermove', (event) => {
      if (resize?.pointer !== event.pointerId) return;
      const { rect, x, y, minWidth, minHeight, left, top } = resize;
      view.dataset.manualResize = '1';
      view.style.width = `${Math.max(minWidth, Math.min(rect.width + event.clientX - x, window.innerWidth - rect.left - 12))}px`;
      view.style.height = `${Math.max(minHeight, Math.min(rect.height + event.clientY - y, window.innerHeight - rect.top - 12))}px`;
      scrollBody.scrollTo({ left, top, behavior: 'instant' });
    });
    grip.addEventListener('lostpointercapture', (event) => {
      if (resize?.pointer !== event.pointerId) return;
      resize = null;
      view.classList.remove('is-resizing');
    });
  };

  const loadModuleView = (moduleId) => {
    if (moduleViewPromises.has(moduleId)) return moduleViewPromises.get(moduleId);
    const promise = (async () => {
      const platform = PLATFORM_IDS.includes(moduleId);
      const launcher = declaredLaunchers[moduleId];
      if (platform || launcher) {
        const label = platform ? platformLabel(moduleId) + '设置' : FULLSCREEN_MODULE_BUTTONS[moduleId].label;
        const view = document.createElement('section');
        view.id = `${moduleId}-module-window`;
        view.className = `fullscreen-module-window floating-launcher-window iframe-module-window ${moduleId}-module-window`;
        if (platform) view.classList.add('platform-settings-window');
        view.dataset.module = moduleId;
        view.hidden = true;
        const header = document.createElement('div');
        header.className = 'section-title';
        header.textContent = label;
        const body = document.createElement('div');
        body.className = 'fullscreen-module-window-body';
        const frame = document.createElement('iframe');
        frame.title = label;
        if (moduleId === 'chatroom') frame.allow = 'display-capture; clipboard-read; clipboard-write';
        frame.src = platform ? moduleOptionsPageUrl(moduleId)
          : chrome.runtime.getURL(`modules/${moduleId}/${launcher.page}?embedded=1`);
        frame.addEventListener('load', () => {
          frame.contentDocument?.addEventListener('keydown', closeWindowOnEscape);
          const focus = () => { if (!view.hidden && moduleWindows.has(moduleId)) bringToFront(view); };
          frame.contentDocument?.addEventListener('pointerdown', focus, true);
          frame.contentWindow?.addEventListener('focus', focus);
        });
        if (moduleId === 'chatroom') {
          const syncChatroomVisibility = () => frame.contentWindow?.postMessage({type:'BJTU_CHATROOM_WINDOW_VISIBILITY',visible:!view.hidden && moduleWindows.has('chatroom')},location.origin);
          window.addEventListener('message', event => {
            if (event.source === frame.contentWindow && event.origin === location.origin && event.data?.type === 'BJTU_CHATROOM_WINDOW_READY') syncChatroomVisibility();
          });
        }
        body.append(frame);
        view.append(header, body);
        document.body.append(view);
        prepareWindowInteractions(view, moduleId);
        return view;
      }
      const definition = globalThis.BjtuModuleRegistry.definitions[moduleId];
      const options = definition?.page || definition?.options;
      if (!options?.fragment || !options?.script) throw new Error(`模块 ${moduleId} 没有可加载的选项片段`);
      const stylePaths = [options.style, ...(options.styles || [])].filter(Boolean);
      for (const style of stylePaths) {
        await globalThis.BjtuModuleRegistry.loadStyle(`modules/${moduleId}/${style}`);
      }
      const response = await fetch(chrome.runtime.getURL(`modules/${moduleId}/${options.fragment}`), { cache: 'no-store' });
      if (!response.ok) throw new Error(`模块界面加载失败：HTTP ${response.status}`);
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      const fragment = parsed.querySelector('[data-options-fragment]');
      if (!(fragment instanceof HTMLElement)) throw new Error('模块界面中缺少选项片段');
      const view = document.importNode(fragment, true);
      view.classList.add('fullscreen-module-window', 'floating-launcher-window');
      view.dataset.module = moduleId;
      view.hidden = true;
      view.querySelectorAll('[data-fullscreen-entry]').forEach(element=>element.remove());
      const header = view.querySelector(':scope > .section-title');
      const scrollBody = document.createElement('div');
      scrollBody.className = 'fullscreen-module-window-body';
      for (const node of Array.from(view.childNodes)) {
        if (node !== header) scrollBody.appendChild(node);
      }
      view.appendChild(scrollBody);
      view.querySelectorAll('.module-options-page-link').forEach((link) => {
        const title = document.createElement('span');
        title.textContent = link.textContent;
        link.replaceWith(title);
      });
      document.body.appendChild(view);
      prepareWindowInteractions(view, moduleId);
      for (const script of [...(options.scripts || []), options.script]) {
        await globalThis.BjtuModuleRegistry.loadScript(`modules/${moduleId}/${script}`);
      }
      const controller = ({ mail: globalThis.BjtuMailOptions, academic: globalThis.BjtuAcademicOptions, sso: globalThis.BjtuSsoOptions, ecard: globalThis.BjtuEcardOptions, campusnet: globalThis.BjtuCampusnetOptions })[moduleId];
      if (!controller?.init) throw new Error('模块选项控制器未加载');
      view.setAttribute('aria-busy', 'true');
      const panelMessage = (text, ok = true, extra = {}) => showPanelMessage(text, ok, { ...(extra || {}), moduleId });
      void Promise.resolve().then(() => controller.init({ setMessage: panelMessage }))
        .then(() => globalThis.BjtuOptionTips?.setup?.())
        .catch(error => panelMessage(`模块初始化失败：${String(error?.message || error)}`, false))
        .finally(() => view.removeAttribute('aria-busy'));
      return view;
    })().catch((error) => {
      moduleViewPromises.delete(moduleId);
      throw error;
    });
    moduleViewPromises.set(moduleId, promise);
    return promise;
  };

  const playLauncherIconIntro = (button, moduleId) => floatingWindowAnimations.playLauncherIconIntro(button, moduleId);

  const openModulePanelNow = async (moduleId, config) => {
    const button = document.getElementById(config.id);
    if (moduleWindows.has(moduleId)) {
      const current = moduleWindows.get(moduleId);
      if (current instanceof HTMLElement) bringToFront(current);
      return;
    }
    if (button instanceof HTMLButtonElement) button.disabled = true;
    let panelSettled = false;
    const intro = playLauncherIconIntro(button, moduleId);
    if (button instanceof HTMLButtonElement) intro.then(() => {
      if (panelSettled) return;
      const opened = moduleWindows.get(moduleId);
      if (!(opened instanceof HTMLElement) || opened.hidden) button.classList.add('is-loading');
    }).catch(() => {});
    try {
      const usesCas = moduleId === 'mail' || moduleId === 'academic';
      const [view] = await Promise.all([
        loadModuleView(moduleId),
        ...(usesCas?FOLLOW_MODULES.filter(id=>available[id]&&follows(id)).map(loadModuleView):[])
      ]);
      const sourceRect = button instanceof HTMLButtonElement ? button.getBoundingClientRect() : null;
      moduleWindows.set(moduleId, view);
      if (!view.dataset.positioned) {
        view.dataset.positioned = '1';
        const width = config.entry ? Math.min(420, Math.round(window.innerWidth * 0.8)) : Math.round(window.innerWidth * 0.75);
        const height = Math.round(window.innerHeight * 0.9);
        windowPreferredSizes.set(view, { width, height });
        view.style.width = `${width}px`;
        view.style.height = `${height}px`;
        view.style.left = `${Math.round(window.innerWidth * 0.125)}px`;
        view.style.top = `${Math.round(window.innerHeight * 0.05)}px`;
      }
      const followerAnimations=usesCas?await openFollowingPanels(sourceRect):[];
      if (view.dataset.closing === '1' || !moduleWindows.has(moduleId)) return;
      if (moduleId === 'lepao') {
        const frame = view.querySelector('iframe');
        const page = chrome.runtime.getURL('modules/lepao/page.html?embedded=1');
        if (frame.src !== page) frame.src = page;
      }
      syncPortraitGroup();
      restoreWindowSize(view);
      if (usesCas) positionDependentPanel(view);
      view.hidden = false;
      button?.classList.remove('is-loading');
      clampWindow(view);
      bringToFront(view);
      if (moduleId === 'chatroom') view.querySelector('iframe')?.contentWindow?.postMessage({type:'BJTU_CHATROOM_WINDOW_VISIBILITY', visible:true}, location.origin);
      const buttonAnimation = button instanceof HTMLButtonElement && !view.dataset.closing
        ? animateButton(button, false) : Promise.resolve();
      await Promise.all([animateWindowFromButton(view, sourceRect, true), buttonAnimation, ...followerAnimations]);
      refreshButtonContainer();
    } catch (error) {
      if (moduleWindows.get(moduleId)?.hidden) moduleWindows.delete(moduleId);
      if (!hasDependentWindows()) await Promise.all(FOLLOW_MODULES.filter(follows).map(id=>closeModuleWindow(id,null,{automatic:true})));
      showPanelMessage(`模块加载失败：${String(error?.message || error)}`, false);
    } finally {
      panelSettled = true;
      await intro;
      if (button instanceof HTMLButtonElement) {
        button.disabled = false;
        button.classList.remove('is-loading');
      }
    }
  };

  const openModulePanel = (moduleId, config) => {
    if (openingModules.has(moduleId)) return openingModules.get(moduleId);
    const task = openModulePanelNow(moduleId, config).finally(()=>openingModules.delete(moduleId));
    openingModules.set(moduleId, task);
    return task;
  };

  const apply = (values) => {
    const lepaoButton=document.getElementById(FULLSCREEN_MODULE_BUTTONS.lepao.id);
    if(lepaoButton instanceof HTMLButtonElement){
      const useSystemIcon=values.lepaoFullscreenButtonIcon==='system';
      lepaoButton.querySelector('.lepao-fullscreen-button-icon-running').toggleAttribute('hidden',useSystemIcon);
      lepaoButton.querySelector('.lepao-fullscreen-button-icon-system').toggleAttribute('hidden',!useSystemIcon);
    }
    const mailButton = document.getElementById(FULLSCREEN_MODULE_BUTTONS.mail.id);
    if (mailButton instanceof HTMLButtonElement) {
      const useSystemIcon = values.mailFullscreenButtonIcon === 'system' || values.mailFullscreenButtonIcon === 'mis';
      const envelopeIcon = mailButton.querySelector('.mail-fullscreen-button-icon-envelope');
      const systemIcon = mailButton.querySelector('.mail-fullscreen-button-icon-system');
      if(systemIcon)systemIcon.src=values.mailFullscreenButtonIcon==='mis'?'https://mis.bjtu.edu.cn/media/module/icon/yx.png':'https://mail.bjtu.edu.cn/favicon.ico';
      if (envelopeIcon instanceof Element) envelopeIcon.toggleAttribute('hidden', useSystemIcon);
      if (systemIcon instanceof Element) systemIcon.toggleAttribute('hidden', !useSystemIcon);
      applyIconPalette(mailButton,useSystemIcon?systemIcon:null,[37,99,235]);
      const badge = mailButton.querySelector('.fullscreen-module-unread-badge');
      const unread = Math.max(0, Number(values.mailMonitorStatus?.unreadCount) || 0);
      badge.hidden = unread === 0;
      badge.textContent = formatLauncherCount(unread);
      mailButton.title = unread ? `BJTU 邮件系统 · ${unread} 封未读邮件` : 'BJTU 邮件系统';
      mailButton.setAttribute('aria-label', `打开 ${mailButton.title}`);
    }
    const academicButton = document.getElementById(FULLSCREEN_MODULE_BUTTONS.academic.id);
    if (academicButton instanceof HTMLButtonElement) {
      const useSystemIcon = values.academicFullscreenButtonIcon === 'system';
      const graduationIcon = academicButton.querySelector('.academic-fullscreen-button-icon-graduation');
      const systemIcon = academicButton.querySelector('.academic-fullscreen-button-icon-system');
      if (graduationIcon instanceof Element) graduationIcon.toggleAttribute('hidden', useSystemIcon);
      if (systemIcon instanceof Element) systemIcon.toggleAttribute('hidden', !useSystemIcon);
      applyIconPalette(academicButton,useSystemIcon?systemIcon:null,[67,142,185]);
      const badge = academicButton.querySelector('.fullscreen-module-unread-badge');
      const unread = Math.max(0, Number(values.academicUnreadChanges) || 0);
      badge.hidden = unread === 0;
      badge.textContent = formatLauncherCount(unread);
      academicButton.title = unread ? `教务系统 · ${unread} 条未查看变动` : '教务系统';
      academicButton.setAttribute('aria-label', `打开${academicButton.title}`);
    }
    for (const [moduleId, config] of Object.entries(FULLSCREEN_MODULE_BUTTONS)) {
      const button = document.getElementById(config.id);
      if (!(button instanceof HTMLButtonElement)) continue;
      if(config.entry){const systemIcon=['mis','system','extension'].includes(values[config.iconKey]),image=button.querySelector('img');
        const source=values[config.iconKey]==='extension'?chrome.runtime.getURL('icons/128.png'):config.iconUrl;
        if(image.src!==source)image.src=source;
        button.querySelector('svg').toggleAttribute('hidden',systemIcon);image.hidden=!systemIcon;applyIconPalette(button,systemIcon?image:null,({sso:[21,101,192],campusnet:[8,145,178],ecard:[217,119,6]})[moduleId]);}
      const shouldShow = available[moduleId] === true && buttonEnabled(moduleId,values) && !moduleWindows.has(moduleId);
      if (shouldShow && button.hidden) void animateButton(button, true);
      else if (!shouldShow && !button.hidden && !moduleWindows.has(moduleId)) void animateButton(button, false);
      if (!config.entry && values[config.key] === false && moduleWindows.has(moduleId)) void closeModuleWindow(moduleId);
      if (button.dataset.bound !== '1') {
        button.dataset.bound = '1';
        button.addEventListener('click', () => {
          if (moduleId === 'academic') void chrome.runtime.sendMessage({type:'ACADEMIC_CLEAR_UNREAD_CHANGES'}).catch(() => {});
          void openModulePanel(moduleId, config);
        });
      }
    }
    refreshButtonContainer();
  };
  window.addEventListener('resize', () => {
    syncPortraitGroup();layoutFollowingPanels();
    for(const [,view] of moduleWindows)restoreWindowSize(view);
    for(const [id,view] of moduleWindows){if(['mail','academic'].includes(id))positionDependentPanel(view);clampWindow(view);}
  });
  apply(stored);
  for (const id of ['ecard', 'campusnet', 'mail', 'academic']) {
    if (available[id]) void loadModuleView(id).catch(error => console.warn(`[bjtu] ${id} 预加载失败：`, error));
  }
  globalThis.BjtuFullscreenModuleWindows = {
    async openSettings(id) {
      if (PLATFORM_IDS.includes(id)) return openModulePanel(id, {id:'', entry:true});
      if (!available[id] || !FULLSCREEN_MODULE_BUTTONS[id]) throw new Error('模块未安装');
      const view = await loadModuleView(id);
      if (!view.classList.contains('showing-options')) view.querySelector('.window-settings').click();
      return this.open(id);
    },
    open(id) {
      if (!available[id] || !FULLSCREEN_MODULE_BUTTONS[id]) return Promise.reject(new Error('模块未安装'));
      return openModulePanel(id, FULLSCREEN_MODULE_BUTTONS[id]);
    },
    focus(id) { const view = moduleWindows.get(id); if (view && !view.hidden) bringToFront(view); }
  };
  window.dispatchEvent(new Event('bjtu-fullscreen-module-windows-ready'));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !keys.some((key) => changes[key])) return;
    for (const key of keys) {
      if (changes[key]) stored[key] = changes[key].newValue;
    }
    if (!followAvailable) {
      const fallback = {};
      for (const id of FOLLOW_MODULES) {
        const key = FULLSCREEN_MODULE_BUTTONS[id].key;
        if (stored[key] === 'follow') { stored[key] = 'button'; fallback[key] = 'button'; }
      }
      if (Object.keys(fallback).length) void chrome.storage.local.set(fallback);
    }
    const changedEntries=FOLLOW_MODULES.filter(id=>changes[FULLSCREEN_MODULE_BUTTONS[id].key]);
    void (async()=>{
      await Promise.all(changedEntries.map(id=>{
        dismissedFollowers.delete(id);
        return closeModuleWindow(id,null,{automatic:true});
      }));
      apply(stored);
      if(hasDependentWindows()){
        await Promise.all(await openFollowingPanels(followerSourceRect));
        for(const id of ['mail','academic']){const view=moduleWindows.get(id);if(view)positionDependentPanel(view);}
      }
    })().catch(error=>showPanelMessage(error.message,false));
  });
}

void initFullscreenModuleButtons();

if (!popupMode) {
  const isBlankDoubleClickTarget = (target, floatingWindow) => {
    if (!(target instanceof Element)) return false;
    if (floatingWindow instanceof HTMLElement) {
      if (target === floatingWindow || target.classList.contains('section-title')) return true;
      if (floatingWindow.id !== 'llm-chat-panel') return false;
      return target.matches([
        '.llm-chat-header',
        '.llm-chat-messages-wrap',
        '.llm-chat-messages-scroll',
        '.llm-chat-messages',
        '.llm-chat-input-row'
      ].join(','));
    }
    return target === document.body
      || target === document.documentElement
      || target.matches([
        '.layout-container',
        '.left-column',
        '.right-column',
        '#course-list',
        '.platform-course-columns',
        '.platform-course-column-body'
      ].join(','));
  };

  document.addEventListener('dblclick', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const floatingWindow = target.closest('.floating-launcher-window:not([hidden])');
    if (!isBlankDoubleClickTarget(target, floatingWindow)) return;
    window.dispatchEvent(new CustomEvent('bjtu-close-floating-windows', {
      detail: { keep: floatingWindow instanceof HTMLElement ? floatingWindow : null }
    }));
  });
}

if (resourceSearchInput) {
  const searchPlaceholder = resourceSearchInput.placeholder;
  let mjInstalled = false;
  let mjActivated;
  const updateMjSearchHint = () => {
    resourceSearchInput.placeholder = mjInstalled && mjActivated !== true
      ? `${searchPlaceholder}(MJ)` : searchPlaceholder;
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.mjModuleActivated) return;
    mjActivated = changes.mjModuleActivated.newValue === true;
    updateMjSearchHint();
  });
  void Promise.all([
    fetch(chrome.runtime.getURL('modules/MJ/module.json'), { cache: 'no-store' }).then((response) => response.ok),
    chrome.storage.local.get('mjModuleActivated')
  ]).then(([installed, stored]) => {
    mjInstalled = installed;
    if (mjActivated === undefined) mjActivated = stored.mjModuleActivated === true;
    updateMjSearchHint();
  }).catch((error) => console.warn('[bjtu] MJ search hint failed:', error));
  let mjActivationRequested = false;
  resourceSearchInput.addEventListener('input', () => {
    const value = String(resourceSearchInput.value || '').trim();
    const activateMj = value.toLowerCase() === 'mj';
    if (activateMj && !mjActivationRequested) {
      mjActivationRequested = true;
      chrome.runtime.sendMessage({ type: 'ACTIVATE_MJ_MODULE' }).then((result) => {
        if (!result?.ok) {
          mjActivationRequested = false;
          if (result?.code === 'MODULE_NOT_INSTALLED') return;
          showToast?.(`无法激活 MJ：${result?.message || '未知错误'}`, 'error');
        }
      }).catch((error) => {
        mjActivationRequested = false;
        showToast?.(`无法激活 MJ：${String(error?.message || error)}`, 'error');
      });
    } else if (!activateMj) {
      mjActivationRequested = false;
    }
  });
}

if (usernameInput) {
  const measureCanvas = document.createElement('canvas');
  const measureContext = measureCanvas.getContext('2d');
  const updateUsernameWidth = () => {
    const style = getComputedStyle(usernameInput);
    measureContext.font = style.font;
    const text = usernameInput.value || usernameInput.placeholder;
    const spacing = parseFloat(style.letterSpacing) || 0;
    const measure = (value) => measureContext.measureText(value).width + Math.max(0, value.length - 1) * spacing;
    const contentWidth = Math.max(measure('账号'), measure(text));
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const border = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    usernameInput.style.minWidth = `${Math.ceil(measure('账号') + (style.boxSizing === 'border-box' ? padding + border : 0))}px`;
    usernameInput.style.width = `${Math.ceil(contentWidth + (style.boxSizing === 'border-box' ? padding + border : 0) + 1)}px`;
  };
  // Programmatic account selection should resize just like typing does.
  const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(usernameInput, 'value', {
    configurable: true,
    get() { return valueDescriptor.get.call(this); },
    set(value) { valueDescriptor.set.call(this, value); updateUsernameWidth(); }
  });
  usernameInput.addEventListener('input', updateUsernameWidth);
  window.addEventListener('bjtu-font-size-change', updateUsernameWidth);
  new MutationObserver(updateUsernameWidth).observe(document.documentElement, { attributes:true, attributeFilter:['style'] });
  document.fonts.ready.then(updateUsernameWidth);
  updateUsernameWidth();
  usernameInput.addEventListener('input', () => {
    const value = String(usernameInput.value || '').trim();
    const current = String(lastValidUsername || '').trim();
    if (value && value !== current) {
      beginAccountSwitchInterruption();
    } else if (!value || value === current) {
      resetAccountSwitchInterruption();
    }
    updateJsessionidState();
  });
  usernameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (typeof doLoginFlow === 'function' && !isLoginInProgress) {
        doLoginFlow();
      }
    }
  });
}

// Upload state
const uploadQueue = [];
let activeUploads = 0;
let maxParallelUploads = 3;
const PARALLEL_LIMIT_KEY = 'parallelLimit';
const uploadParallelLimitInput = document.getElementById('upload-parallel-limit');
function fitUploadParallelLimit(input) {
  const slot = input.closest('.parallel-limit-slot');
  const bar = slot.closest('.workspace-section-header');
  const controls = [bar.querySelector('.workspace-section-title'), ...slot.parentElement.children].filter(el => el !== slot);
  const observer = new ResizeObserver(() => {
    const width = bar.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(bar).columnGap);
    const needed = slot.getBoundingClientRect().width + gap;
    // Reserve the first row for required controls before fitting the optional input.
    let used = 0;
    for (const el of controls) {
      const size = el.getBoundingClientRect().width;
      if (!size) continue;
      if (used && used + gap + size > width) break;
      used += (used ? gap : 0) + size;
    }
    slot.inert = needed <= gap || used + needed > width;
  });
  for (const el of [bar, slot, ...controls]) observer.observe(el);
}
if (uploadParallelLimitInput) fitUploadParallelLimit(uploadParallelLimitInput);
uploadParallelLimitInput?.addEventListener('change', async (event) => {
  const value = normalizeParallelLimit(event.currentTarget.value);
  event.currentTarget.value = Number.isFinite(value) ? String(value) : '';
  await chrome.storage.local.set({ [PARALLEL_LIMIT_KEY]: Number.isFinite(value) ? value : '' });
});
let pendingLoginCallbacks = [];
let isLoginSessionValid = true;
window.filesData = {}; // {fileId: {size, uploaded}}
window.courseHomeworkData = {};
window.veHomeworkPendingTypesByCourse = {}; // {courseId: string[]}
window.yktMatchedHomeworkByCourseId = {}; // {courseId: YktHomework[]}
window.yktMatchedCourseLinkByCourseId = {}; // {courseId: yktCourseUrl}
window.yktStandaloneCourses = []; // YktCourse[]
window.yktCourseGroupsSnapshot = []; // [{token,name,teacher_name,classroom_id,course_name,homeworks}]
window.yktHomeworkLoadingByCourse = {}; // {courseId: boolean}
window.yktHomeworkPendingTypesByCourse = {}; // {courseId: string[]}
window.mrjzyMatchedHomeworkByCourseId = {}; // {courseId: MrjzyHomework[]}
window.mrjzyStandaloneCourses = []; // MrjzyCourse[]
window.mrjzyCourseGroupsSnapshot = []; // [{token,divClass,classNum,teacherName,homeworks}]
window.jlgjMatchedHomeworkByCourseId = {}; // {courseId: JlgjHomework[]}
window.jlgjStandaloneCourses = []; // JlgjCourse[]
window.jlgjCourseGroupsSnapshot = []; // [{token,name,groupId,homeworks}]
window.courseCardStateById = {}; // {courseId: {allHomeworkCount,pendingHomeworkCount,hasReplay}}
window.videoReplayCacheByCourseId = {}; // {courseId: {html: string, loaded: boolean}}
window.veReplayScheduleByCourseId = {}; // {courseId: {list,promise,loaded,error}}
window.coursewareCacheByCourseId = {}; // {courseId: {items, loaded, typeProgress}}
const PLATFORM_IDS = Object.freeze(['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab']);
window.platformOrder = [...PLATFORM_IDS];
window.platformNeedLogin = Object.fromEntries(PLATFORM_IDS.map((id) => [id, false]));
window.platformLoginState = Object.fromEntries(PLATFORM_IDS.map((id) => [id, 'unselected'])); // unselected|checking|offline|online
window.platformLoginChecked = Object.fromEntries(PLATFORM_IDS.map((id) => [id, false]));
window.platformInteractiveLoginPending = { ve: false, ykt: false, mrjzy: false, jlgj: false, mooc: false, xuetangx: false, phyvlab: false };
const DEFAULT_PLATFORM_ENABLED = { jlgj: false, mooc: false, mrjzy: false, ve: true, ykt: false, xuetangx: false, citel: false, phyvlab: false };
const DEFAULT_PLATFORM_VISIBLE = { jlgj: true, mooc: true, mrjzy: true, ve: true, ykt: true, xuetangx: true, citel: true, phyvlab: true };
const PLATFORM_AUTO_LOGIN_STORAGE_KEYS = Object.freeze({
  ve: 'veAutoLoginOnExpiry',
  ykt: 'yktAutoLoginOnExpiry',
  mrjzy: 'mrjzyAutoLoginEnabled',
  jlgj: 'jlgjAutoLoginOnExpiry',
  mooc: 'moocAutoLoginOnExpiry',
  xuetangx: 'xuetangxAutoLoginOnExpiry',
  phyvlab: 'phyvlabAutoLoginOnExpiry'
});
const DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY = Object.freeze({
  ve: true,
  ykt: true,
  mrjzy: true,
  jlgj: true,
  mooc: true,
  xuetangx: true,
  phyvlab: true
});
window.platformEnabled = { ...DEFAULT_PLATFORM_ENABLED };
window.platformVisible = { ...DEFAULT_PLATFORM_VISIBLE };
let platformButtonTextAction = 'load';
let veHomeworkTitleLink = 'detail';
function applyPlatformButtonTextAction(value) {
  platformButtonTextAction = value === 'open' ? 'open' : 'load';
  document.querySelectorAll('.platform-status-btn').forEach((button) => {
    const loadCourses = platformButtonTextAction === 'load';
    button.classList.toggle('platform-text-load', loadCourses);
    const link = button.querySelector('.platform-link');
    if (!link) return;
    if (loadCourses) {
      if (link.hasAttribute('href')) link.dataset.platformHref = link.getAttribute('href');
      link.removeAttribute('href');
      link.setAttribute('role', 'button');
      link.setAttribute('tabindex', '0');
    } else {
      link.setAttribute('href', globalThis.BjtuVeAddress?.replace(link.dataset.platformHref) || link.dataset.platformHref);
      link.removeAttribute('role');
      link.removeAttribute('tabindex');
    }
  });
}
applyPlatformButtonTextAction('load');
window.platformAutoLoginOnExpiry = { ...DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY };
window.platformLoadedOnce = Object.fromEntries(PLATFORM_IDS.map((id) => [id, false]));
window.platformLoadVersion = Object.fromEntries(PLATFORM_IDS.map((id) => [id, 0]));
globalThis.BjtuPlatformLoadRuntime.configure({
  getVersion: (platform) => Number(window.platformLoadVersion[platform] || 0),
  isEnabled: isPlatformEnabled,
  setState: setPlatformLoginState,
  setProgress: setPlatformContentLoadProgress,
  preserveScroll: preserveCoursePlatformScroll,
  savePartial: () => scheduleFullscreenCourseCacheSave(),
  markComplete: markFullscreenCourseCacheComplete
});
window.platformContentLoadProgress = {};
window.currentVeCourseList = [];
window.veDisabledCourseListCache = [];
window.homeworkScoreCacheByKey = {}; // {"upId|snId": string}
window.homeworkScorePendingByCourse = {}; // {courseId: boolean}
window.homeworkScoreForcePublishStateByCourse = {}; // {courseId:{running,progress,ids:[]}}
window.homeworkNoteAttachmentCacheByKey = {}; // {"noteId|courseId|teacherId": {loading,loaded,picList,content}}
window.homeworkAttachmentPendingByCourse = {}; // {courseId: boolean}
window.uploadedFileMetaById = {}; // {fileId: {fileNameNoExt,fileExtName,fileSize,visitName,pid,ftype}}
window.savedUploadedFiles = []; // [{id,fileName,fileSize,visitName,url,savedAt}]
window.saveUploadedFilesEnabled = true;
window.downloadInExtensionEnabled = true;
window.autoLoadCourseResourcesEnabled = false;
window.yktActivityTypes = [14, 15, 5, 9];
window.homeworkDetailCollapsedLines = 3;
window.collapseHomeworkDetailsDownward = true;
window.scrollExpandHomeworkLists = false;
window.scrollCollapseHomeworkLists = true;
window.replayDetailCollapsedLines = 3;
window.jlgjDarkModeEnabled = true;
window.homeworkDetailExpandedByCourse = {}; // {courseId: {expandKey: boolean}}
window.courseShowOverdueById = {};
window.courseShowDoneById = {};
window.yktDetailCacheByKey = {}; // {detailKey: {state,title,detail_problems,promise}}
window.externalPlatformLoadVersion = 0;
window.courseHelperPlatformSplitMode = false;
window.courseHelperPlatformColumnWeights = {};
window.showCourseListDuringLayoutTransition = false;
window.courseListLoadVersion = 0;
window.veTeacherMetaByCourseId = {}; // {courseId:{teacherId,loading,loaded,teachers:[]}}
window.veCourseTeachersMetaByCourseId = {}; // {courseId:{rows,loading,loaded,error,promise}}
window.veCourseTeachersCacheByPrefix = {}; // {courseNumberWithoutSequence:{rows}}
window.veStudentsMetaByCourseId = {}; // {courseId:{students,total,loading,loaded,error,promise}}
window.resourceSpaceItems = []; // [{id,name,url,inputTime}]
window.resourceSpaceSelected = new Set();
window.coursewareItemsById = {}; // {resourceId: {id,name,url,extName,courseId}}
window.coursewareItemsByCourseId = {}; // {courseId: CoursewareItem[]}
window.archiveItemsById = {}; // {resourceId: {id,name,url,extName,courseId}}
window.archiveItemsByCourseId = {}; // {courseId: ArchiveItem[]}
window.archiveCacheByCourseId = {}; // {courseId:{loaded,loading,items,html}}
window.homeworkAttachmentItemsById = {}; // {resourceId: {id,name,url,extName,courseId,sizeMbRaw,sizeMb}}
window.homeworkAttachmentItemsByCourseId = {}; // {courseId: HomeworkAttachmentItem[]}
window.resourceSpaceLoadVersion = 0;
window.currentAccountLoginName = '';
window.isTeacherAccount = false; // teacher role detected
window.resourceDownloadTasks = {}; // {resourceId: {active,loaded,total,speed,samples,lastUiTs,abortController,xhr,cancelled,chromeDownloadId}}
window.resourceDownloadBatch = {
  active: false,
  totalFiles: 0,
  totalBytes: 0,
  knownTotal: true,
  completedFiles: 0,
  completedBytes: 0
};
window.resourceDownloadQueue = []; // [{id,item,resolve,reject,cancelled,started,promise}]
window.resourceDownloadQueueById = {}; // {resourceId: queueEntry}
window.resourceDownloadQueueRunning = 0;
window.resourceDownloadQueueStatus = { totalFiles: 0, savedFiles: 0 };
window.resourceDownloadCompletedContribution = { loadedBytes: 0, totalBytes: 0 };
window.resourceDownloadQueueClearTimer = null;

function normalizePlatformId(platform) {
  const p = String(platform || '').trim();
  return PLATFORM_IDS.includes(p) ? p : 've';
}

function isPlatformEnabled(platform) {
  const p = normalizePlatformId(platform);
  return window.platformEnabled?.[p] === true;
}

function shouldAutoLoginAfterExpiry(platform) {
  const p = normalizePlatformId(platform);
  return window.platformAutoLoginOnExpiry?.[p] === true;
}
globalThis.shouldAutoLoginAfterExpiry = shouldAutoLoginAfterExpiry;

function sanitizePlatformEnabled(raw, fallback = DEFAULT_PLATFORM_ENABLED) {
  const src = (raw && typeof raw === 'object') ? raw : null;
  const result = {
    jlgj: typeof src?.jlgj === 'boolean' ? src.jlgj : !!fallback.jlgj,
    mooc: typeof src?.mooc === 'boolean' ? src.mooc : !!fallback.mooc,
    mrjzy: typeof src?.mrjzy === 'boolean' ? src.mrjzy : !!fallback.mrjzy,
    ve: typeof src?.ve === 'boolean' ? src.ve : !!fallback.ve,
    ykt: typeof src?.ykt === 'boolean' ? src.ykt : !!fallback.ykt,
    xuetangx: typeof src?.xuetangx === 'boolean' ? src.xuetangx : !!fallback.xuetangx,
    citel: typeof src?.citel === 'boolean' ? src.citel : !!fallback.citel,
    phyvlab: typeof src?.phyvlab === 'boolean' ? src.phyvlab : !!fallback.phyvlab
  };
  PLATFORM_IDS.forEach((id) => {
    if (globalThis.BjtuModuleRegistry && !globalThis.BjtuModuleRegistry.has(id)) result[id] = false;
  });
  return result;
}

function sanitizePlatformVisible(raw, fallback = DEFAULT_PLATFORM_VISIBLE) {
  const src = (raw && typeof raw === 'object') ? raw : null;
  return Object.fromEntries(Object.keys(DEFAULT_PLATFORM_VISIBLE).map((key) => [
    key,
    typeof src?.[key] === 'boolean' ? src[key] : !!fallback[key]
  ]));
}

function normalizePlatformOrderForApp(raw) {
  return globalThis.BjtuUiOrder?.normalizePlatforms(raw) || [...PLATFORM_IDS];
}

function applyPlatformOrderInApp() {
  const container = document.querySelector('.platform-status-actions');
  if (!container) return;
  window.platformOrder.forEach((id) => {
    const button = document.getElementById(`${id}-status-btn`);
    if (button) container.appendChild(button);
  });
}

async function loadPlatformOrderFromStorage() {
  try {
    const data = await chrome.storage.local.get(['platformOrder']);
    window.platformOrder = normalizePlatformOrderForApp(data?.platformOrder);
  } catch {
    window.platformOrder = [...PLATFORM_IDS];
  }
  applyPlatformOrderInApp();
}

let appContextMenu = null;
let platformLongPressSuppressClick = false;
let platformLongPressSuppressTimer = 0;
let platformLongPressSuppressReleaseTimer = 0;
let platformLongPressState = null;

function platformLabel(platform) {
  const button = document.getElementById(`${platform}-status-btn`);
  const text = String(button?.querySelector('.platform-link')?.textContent || '').trim();
  return text || { ve: '智慧课程平台', ykt: '雨课堂', mrjzy: '每日交作业', jlgj: '接龙管家', mooc: '中国大学MOOC', xuetangx: '学堂在线', citel: 'CITEL', phyvlab: '物理在线' }[platform] || platform;
}

function closeAppContextMenu() {
  if (!appContextMenu) return;
  appContextMenu.element.remove();
  appContextMenu = null;
  document.removeEventListener('keydown', onAppContextMenuKeydown, true);
  window.removeEventListener('resize', closeAppContextMenu);
  window.removeEventListener('blur', closeAppContextMenu);
}

function onAppContextMenuKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeAppContextMenu();
  }
}

document.addEventListener('pointerdown', (event) => {
  if (!appContextMenu) return;
  if (event.target instanceof Node && appContextMenu.element.contains(event.target)) return;
  closeAppContextMenu();
}, true);

async function hidePlatformButton(platform) {
  const previous = { ...(window.platformVisible || {}) };
  const label = platformLabel(platform);
  window.platformVisible = sanitizePlatformVisible({ ...previous, [platform]: false }, DEFAULT_PLATFORM_VISIBLE);
  applyPlatformVisibility();
  try {
    await chrome.storage.local.set({ platformVisible: window.platformVisible });
    showToast(`已隐藏${label}按钮，可在扩展选项中重新显示`, 'success', 2400);
  } catch (error) {
    window.platformVisible = previous;
    applyPlatformVisibility();
    throw error;
  }
}

function openPlatformPage(platform) {
  const button = document.getElementById(`${platform}-status-btn`);
  const link = button?.querySelector('.platform-link');
  const rawUrl = link?.dataset.platformHref || link?.getAttribute('href') || '';
  const url = globalThis.BjtuVeAddress?.replace(rawUrl) || rawUrl;
  if (!url) throw new Error('未找到平台页面地址');
  return chrome.tabs.create({ url }).catch((error) => {
    throw new Error(`打开平台页面失败：${String(error?.message || error)}`);
  });
}

function moduleOptionsPageUrl(moduleId) {
  const folder = moduleId === 'llm' ? 'LLM' : moduleId;
  return chrome.runtime.getURL(`modules/${folder}/options.html`);
}

async function openModuleOptionsPage(moduleId) {
  if (moduleId === 'llm') {
    await globalThis.BjtuLlmChat.open();
    document.querySelector('#llm-chat-panel:not(.showing-options) .window-settings')?.click();
    return;
  }
  if (globalThis.BjtuFullscreenModuleWindows) return globalThis.BjtuFullscreenModuleWindows.openSettings(moduleId);
  const tab = await chrome.tabs.create({url:moduleOptionsPageUrl(moduleId)});
  return groupBjtuOpenedTab(tab.id);
}

async function uninstallModule(moduleId, label, { core = false, source = 'module-uninstall' } = {}) {
  if (core) {
    showToast(`${label}为核心模块，无法卸载`, 'warning', 2400);
    return;
  }
  if (!confirm(`确定卸载「${label}」模块吗？\n卸载后会删除该模块文件并重新加载扩展。`)) return;
  const pendingToast = showToast(`正在卸载${label}模块…`, 'info', 0);
  try {
    const updaterReady = await globalThis.__bjtuUpdaterReady;
    const manager = updaterReady && globalThis.BjtuUpdaterModuleManager;
    if (!manager?.applyModuleSelection) throw new Error('updater 模块不可用，无法卸载模块');
    const installedMap = await globalThis.BjtuModuleRegistry.installed;
    const installed = Object.keys(installedMap).filter((id) => installedMap[id] === true);
    const dependsOnModule = (id) => id !== moduleId
      && (globalThis.BjtuModuleRegistry.withDependencies?.([id]) || new Set([id])).has(moduleId);
    const selected = installed.filter((id) => id !== moduleId && !dependsOnModule(id));
    const result = await manager.applyModuleSelection({ selected, installed });
    pendingToast?.remove();
    if (result.reload === false) {
      await chrome.runtime.sendMessage({ type: 'REFRESH_OPEN_APP_PAGES' }).catch(() => null);
      showToast(`已卸载${label}模块`, 'success', 2400);
      return;
    }
    await chrome.runtime.sendMessage({
      type: 'PREPARE_APP_RESTORE_AFTER_RELOAD',
      payload: {
        source,
        fileCount: Number(result.written || 0),
        restoreOptionsPath: ''
      }
    }).catch(() => null);
    showToast(`已卸载${label}模块，正在重新加载扩展…`, 'success', 2400);
    setTimeout(async () => {
      await chrome.runtime.sendMessage({ type: 'BJTU_UPDATER_PROGRESS_WINDOW_CLOSE' }).catch(() => null);
      chrome.runtime.reload();
    }, 1000);
  } catch (error) {
    pendingToast?.remove();
    throw error;
  }
}

async function uninstallPlatformModule(platform) {
  if (platform === 've') {
    showToast('智慧课程平台为核心模块，无法卸载', 'warning', 2400);
    return;
  }
  return uninstallModule(platform, platformLabel(platform), { source: 'platform-uninstall' });
}

const FULLSCREEN_MODULE_HIDE_STORAGE = Object.freeze({
  sso: { key: 'ssoFullscreenEntry', value: 'follow' },
  campusnet: { key: 'campusnetFullscreenEntry', value: 'follow' },
  ecard: { key: 'ecardFullscreenEntry', value: 'follow' },
  mail: { key: 'mailFullscreenButtonEnabled', value: false },
  academic: { key: 'academicFullscreenButtonEnabled', value: false },
  ...Object.fromEntries(Object.entries(declaredLaunchers).map(([id, {key}]) => [id, {key, value:false}])),
  llm: { key: 'llmEnabled', value: 'hidden' }
});

function fullscreenModuleLabel(moduleId) {
  return FULLSCREEN_MODULE_BUTTONS[moduleId]?.label
    || (moduleId === 'llm' ? 'AI 助手' : moduleId);
}

function fullscreenModuleButton(moduleId) {
  if (moduleId === 'llm') return document.getElementById('llm-chat-fab');
  const id = FULLSCREEN_MODULE_BUTTONS[moduleId]?.id;
  return id ? document.getElementById(id) : null;
}

function fullscreenModuleIdFromButton(button) {
  const explicit = String(button?.dataset?.module || '').trim();
  if (explicit) return explicit;
  const configured = Object.keys(FULLSCREEN_MODULE_BUTTONS)
    .find((id) => FULLSCREEN_MODULE_BUTTONS[id].id === button?.id);
  if (configured) return configured;
  return button?.id === 'llm-chat-fab' ? 'llm' : '';
}

async function hideFullscreenModuleButton(moduleId) {
  const config = FULLSCREEN_MODULE_HIDE_STORAGE[moduleId];
  if (!config) throw new Error('未找到模块隐藏设置');
  const label = fullscreenModuleLabel(moduleId);
  const button = fullscreenModuleButton(moduleId);
  const previousHidden = button instanceof HTMLElement ? button.hidden : null;
  if (button instanceof HTMLElement) {
    button.hidden = true;
    globalThis.BjtuSyncFloatingLauncherContainer?.();
  }
  try {
    await chrome.storage.local.set({ [config.key]: config.value });
    showToast(`已隐藏${label}按钮，可在扩展选项中重新显示`, 'success', 2400);
  } catch (error) {
    if (button instanceof HTMLElement && previousHidden !== null) {
      button.hidden = previousHidden;
      globalThis.BjtuSyncFloatingLauncherContainer?.();
    }
    throw error;
  }
}

function openFullscreenModule(moduleId) {
  const button = fullscreenModuleButton(moduleId);
  if (!(button instanceof HTMLButtonElement)) throw new Error('未找到模块按钮');
  button.click();
}

function openAppContextMenu({ ariaLabel, items, anchor, point = null, meta = {} }) {
  closeAppContextMenu();
  const menu = document.createElement('div');
  menu.className = 'platform-context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', ariaLabel);
  for (const item of items) {
    const entry = document.createElement('button');
    entry.type = 'button';
    entry.className = 'platform-context-menu-item';
    if (item.action) entry.dataset.platformMenuAction = item.action;
    entry.setAttribute('role', 'menuitem');
    entry.textContent = item.text;
    if (item.title) entry.title = item.title;
    entry.disabled = !!item.disabled;
    entry.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeAppContextMenu();
      void Promise.resolve().then(() => item.run?.()).catch((error) => {
        showToast(`${item.errorPrefix || '操作失败'}：${String(error?.message || error)}`, 'error', 3200);
      });
    });
    menu.appendChild(entry);
  }
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  let left;
  let top;
  if (point) {
    left = point.x;
    top = point.y;
    if (left + menuRect.width > window.innerWidth - margin) left = point.x - menuRect.width;
    if (top + menuRect.height > window.innerHeight - margin) top = point.y - menuRect.height;
  } else {
    left = rect.left + rect.width / 2 - menuRect.width / 2;
    top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - margin) top = rect.top - menuRect.height - 6;
  }
  left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - menuRect.width - margin));
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - menuRect.height - margin));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  appContextMenu = { element: menu, ...meta };
  document.addEventListener('keydown', onAppContextMenuKeydown, true);
  window.addEventListener('resize', closeAppContextMenu);
  window.addEventListener('blur', closeAppContextMenu);
  return menu;
}

function openPlatformContextMenu(platform, button, point = null) {
  const label = platformLabel(platform);
  return openAppContextMenu({
    ariaLabel: `${label}操作`,
    anchor: button,
    point,
    meta: { platform },
    items: [
      { action: 'hide', text: '隐藏', run: () => hidePlatformButton(platform), errorPrefix: '隐藏失败' },
      {
        action: 'uninstall',
        text: '卸载',
        disabled: platform === 've',
        title: platform === 've' ? '核心模块不可卸载' : '',
        run: () => uninstallPlatformModule(platform),
        errorPrefix: '卸载失败'
      },
      { action: 'settings', text: '设置', run: () => openModuleOptionsPage(platform), errorPrefix: '打开设置失败' },
      { action: 'open', text: '打开', run: () => openPlatformPage(platform), errorPrefix: '打开失败' }
    ]
  });
}

function openFullscreenModuleContextMenu(moduleId, button, point = null) {
  const label = fullscreenModuleLabel(moduleId);
  return openAppContextMenu({
    ariaLabel: `${label}操作`,
    anchor: button,
    point,
    meta: { moduleId },
    items: [
      { action: 'hide', text: '隐藏', run: () => hideFullscreenModuleButton(moduleId), errorPrefix: '隐藏失败' },
      {
        action: 'uninstall',
        text: '卸载',
        run: () => uninstallModule(moduleId, label),
        errorPrefix: '卸载失败'
      },
      ...(!declaredLaunchers[moduleId] || globalThis.BjtuModuleRegistry.definitions[moduleId].options
        ? [{ action: 'settings', text: '设置', run: () => openModuleOptionsPage(moduleId), errorPrefix: '打开设置失败' }] : []),
      { action: 'open', text: '打开', run: () => openFullscreenModule(moduleId), errorPrefix: '打开失败' }
    ]
  });
}

function suppressPlatformButtonClick() {
  platformLongPressSuppressClick = true;
  clearTimeout(platformLongPressSuppressTimer);
  platformLongPressSuppressTimer = setTimeout(() => {
    platformLongPressSuppressClick = false;
  }, 10000);
}

document.addEventListener('click', (event) => {
  if (!platformLongPressSuppressClick) return;
  const button = event.target instanceof Element ? event.target.closest('.platform-status-btn') : null;
  if (!button) return;
  platformLongPressSuppressClick = false;
  clearTimeout(platformLongPressSuppressTimer);
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

function cancelPlatformLongPress() {
  const state = platformLongPressState;
  if (!state) return;
  clearTimeout(state.timer);
  platformLongPressState = null;
  if (state.opened) {
    clearTimeout(platformLongPressSuppressReleaseTimer);
    platformLongPressSuppressReleaseTimer = setTimeout(() => {
      platformLongPressSuppressClick = false;
      clearTimeout(platformLongPressSuppressTimer);
    }, 400);
  }
}

document.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  const target = event.target instanceof Element ? event.target : null;
  const button = target?.closest('.platform-status-btn');
  if (!(button instanceof HTMLElement)) {
    platformLongPressSuppressClick = false;
    return;
  }
  const platform = String(button.dataset.module || '').trim();
  if (!PLATFORM_IDS.includes(platform)) return;
  cancelPlatformLongPress();
  platformLongPressSuppressClick = false;
  const state = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    button,
    platform,
    opened: false,
    timer: 0
  };
  state.timer = setTimeout(() => {
    if (platformLongPressState !== state || !button.isConnected) return;
    state.opened = true;
    suppressPlatformButtonClick();
    openPlatformContextMenu(platform, button);
  }, 520);
  platformLongPressState = state;
});

document.addEventListener('pointermove', (event) => {
  const state = platformLongPressState;
  if (!state || state.opened || event.pointerId !== state.pointerId) return;
  if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 10) cancelPlatformLongPress();
});

document.addEventListener('pointerup', cancelPlatformLongPress);
document.addEventListener('pointercancel', cancelPlatformLongPress);
document.addEventListener('contextmenu', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const platformButton = target?.closest('.platform-status-actions .platform-status-btn[data-module]');
  if (platformButton) {
    if (platformLongPressState?.opened || platformLongPressState?.pointerId != null) {
      event.preventDefault();
      return;
    }
    const platform = String(platformButton.dataset.module || '').trim();
    if (!PLATFORM_IDS.includes(platform)) return;
    event.preventDefault();
    cancelPlatformLongPress();
    openPlatformContextMenu(platform, platformButton, { x: event.clientX, y: event.clientY });
    return;
  }
  const moduleButton = target?.closest('#fullscreen-module-buttons .floating-launcher-button');
  if (!(moduleButton instanceof HTMLElement)) return;
  const moduleId = fullscreenModuleIdFromButton(moduleButton);
  if (!moduleId) return;
  event.preventDefault();
  openFullscreenModuleContextMenu(moduleId, moduleButton, { x: event.clientX, y: event.clientY });
});

function applyPlatformVisibility() {
  const buttons = { ve: veStatusBtn, ykt: yktStatusBtn, mrjzy: mrjzyStatusBtn, jlgj: jlgjStatusBtn, mooc: moocStatusBtn, xuetangx: xuetangxStatusBtn, citel: citelStatusBtn, phyvlab: phyvlabStatusBtn };
  Object.entries(buttons).forEach(([key, button]) => {
    if (!button) return;
    const moduleMissing = globalThis.BjtuModuleRegistry && !globalThis.BjtuModuleRegistry.has(key);
    button.hidden = moduleMissing;
    button.style.display = moduleMissing || window.platformVisible?.[key] === false ? 'none' : '';
  });
}

let platformEnabledStorageRevision = 0;
let platformEnabledWritesPending = 0;
let platformEnabledWriteTail = Promise.resolve();

async function loadPlatformEnabledFromStorage() {
  const revision = platformEnabledStorageRevision;
  try {
    const localData = await chrome.storage.local.get(['platformEnabled']);
    if (revision !== platformEnabledStorageRevision) return;
    const saved = localData?.platformEnabled ?? null;
    window.platformEnabled = sanitizePlatformEnabled(saved, DEFAULT_PLATFORM_ENABLED);
    chrome.storage.sync.remove(['platformEnabled']).catch(() => { });
  } catch {
    if (revision === platformEnabledStorageRevision) window.platformEnabled = { ...DEFAULT_PLATFORM_ENABLED };
  }
}

async function reconcilePlatformEnabledFromStorage() {
  const revision = ++platformEnabledStorageRevision;
  // Never replay an older whole-object notification over newer local intent.
  if (platformEnabledWritesPending) return;
  const data = await chrome.storage.local.get(['platformEnabled']);
  if (revision !== platformEnabledStorageRevision || platformEnabledWritesPending) return;
  applyPlatformEnabledSettingFromStorage(data?.platformEnabled);
}

async function savePlatformEnabledToStorage() {
  const normalized = sanitizePlatformEnabled(window.platformEnabled);
  ++platformEnabledStorageRevision;
  ++platformEnabledWritesPending;
  const write = platformEnabledWriteTail.catch(() => {}).then(async () => {
    await chrome.storage.local.set({ platformEnabled: normalized });
    await chrome.storage.sync.remove(['platformEnabled']).catch(() => { });
    scheduleFullscreenCourseCacheSave(200);
  });
  platformEnabledWriteTail = write;
  try {
    await write;
  } finally {
    --platformEnabledWritesPending;
  }
  if (!platformEnabledWritesPending) {
    void reconcilePlatformEnabledFromStorage().catch(() => {});
  }
}

function disablePlatformAfterLoginFailure(platform) {
  const p = normalizePlatformId(platform);
  if (!PLATFORM_IDS.includes(p)) return;
  if (!window.platformEnabled?.[p]) return;

  window.platformEnabled[p] = false;
  window.platformLoadedOnce[p] = false;
  window.platformNeedLogin[p] = false;
  bumpPlatformLoadVersion(p);

  savePlatformEnabledToStorage().catch(() => { });
}

const AUTO_LOAD_COURSE_RESOURCES_KEY = 'autoLoadCourseResourcesEnabled';
const YKT_ACTIVITY_TYPES_KEY = 'yktActivityTypes';
const HOMEWORK_DETAIL_COLLAPSED_LINES_KEY = 'homeworkDetailCollapsedLines';
const COLLAPSE_HOMEWORK_DETAILS_DOWNWARD_KEY = 'collapseHomeworkDetailsDownward';
const SCROLL_EXPAND_HOMEWORK_LISTS_KEY = 'scrollExpandHomeworkLists';
const SCROLL_COLLAPSE_HOMEWORK_LISTS_KEY = 'scrollCollapseHomeworkLists';
const REPLAY_DETAIL_COLLAPSED_LINES_KEY = 'replayDetailCollapsedLines';
const JLGJ_DARK_MODE_KEY = 'jlgjDarkModeEnabled';
const AUTO_LOAD_COURSE_RESOURCES_DEFAULT_OFF_STATE_KEY = 'autoLoadCourseResourcesDefaultOffState';

async function migrateAutoLoadCourseResourcesDefaultOff() {
  try {
    const data = await chrome.storage.local.get([
      AUTO_LOAD_COURSE_RESOURCES_KEY,
      AUTO_LOAD_COURSE_RESOURCES_DEFAULT_OFF_STATE_KEY
    ]);
    const storedState = String(data[AUTO_LOAD_COURSE_RESOURCES_DEFAULT_OFF_STATE_KEY] || '').trim();
    if (storedState === 'pending' || storedState === 'done') {
      return storedState === 'pending';
    }

    const shouldNotify = data[AUTO_LOAD_COURSE_RESOURCES_KEY] === true;
    const nextState = shouldNotify ? 'pending' : 'done';
    await chrome.storage.local.set({
      [AUTO_LOAD_COURSE_RESOURCES_KEY]: false,
      [AUTO_LOAD_COURSE_RESOURCES_DEFAULT_OFF_STATE_KEY]: nextState
    });
    return shouldNotify;
  } catch {
    return false;
  }
}

function showAutoLoadCourseResourcesDisabledNotice() {
  if (document.getElementById('auto-load-resources-disabled-notice')) return;
  const modal = document.createElement('div');
  modal.id = 'auto-load-resources-disabled-notice';
  modal.className = 'version-modal-mask';
  modal.style.zIndex = '10020';
  modal.innerHTML = `
    <div class="version-modal-card" role="alertdialog" aria-modal="true" aria-labelledby="auto-load-resources-disabled-title">
      <div id="auto-load-resources-disabled-title" class="version-download-title">选项已调整</div>
      <div class="version-download-body" style="margin-top:10px;line-height:1.65;">
        已为您关闭「自动获取资源/回放/归档列表」选项以减少请求数，您可以在<a href="#" data-action="open-extension-options" style="color:#0369a1;font-weight:700;text-decoration:underline;">扩展选项</a>中重新开启
      </div>
      <button type="button" class="btn version-notice-download-btn" data-action="acknowledge" style="margin-top:12px;" disabled>我知道了（2 秒）</button>
    </div>`;
  document.body.appendChild(modal);
  modal.style.display = 'flex';
  const optionsLink = modal.querySelector('[data-action="open-extension-options"]');
  optionsLink?.addEventListener('click', (event) => {
    event.preventDefault();
    if (typeof popupMode !== 'undefined' && popupMode) {
      window.location.href = '../options/options.html?popup=1';
      return;
    }
    chrome.runtime.openOptionsPage?.();
  });
  const acknowledge = modal.querySelector('[data-action="acknowledge"]');
  acknowledge?.addEventListener('click', async () => {
    await chrome.storage.local.set({ [AUTO_LOAD_COURSE_RESOURCES_DEFAULT_OFF_STATE_KEY]: 'done' }).catch(() => { });
    modal.remove();
  });
  const unlockAt = Date.now() + 2000;
  const countdownTimer = setInterval(() => {
    if (!(acknowledge instanceof HTMLButtonElement) || !acknowledge.isConnected) {
      clearInterval(countdownTimer);
      return;
    }
    const seconds = Math.ceil((unlockAt - Date.now()) / 1000);
    if (seconds > 0) {
      acknowledge.textContent = `我知道了（${seconds} 秒）`;
      return;
    }
    clearInterval(countdownTimer);
    acknowledge.textContent = '我知道了';
    acknowledge.disabled = false;
  }, 100);
}

async function loadAutoLoadCourseResourcesSetting() {
  try {
    const data = await chrome.storage.local.get([AUTO_LOAD_COURSE_RESOURCES_KEY]);
    window.autoLoadCourseResourcesEnabled = data[AUTO_LOAD_COURSE_RESOURCES_KEY] === undefined
      ? false
      : !!data[AUTO_LOAD_COURSE_RESOURCES_KEY];
  } catch {
    window.autoLoadCourseResourcesEnabled = false;
  }
}

function isAutoLoadCourseResourcesEnabled() {
  return window.autoLoadCourseResourcesEnabled === true;
}

function bumpPlatformLoadVersion(platform) {
  const p = normalizePlatformId(platform);
  globalThis.BjtuPlatformLoadRuntime?.cancel(p);
  invalidateFullscreenCourseCacheCompletion(p);
  const next = Number(window.platformLoadVersion?.[p] || 0) + 1;
  window.platformLoadVersion[p] = next;
  return next;
}

// 更新检查由可选 updater 模块提供；模块未安装时版本按钮自动隐藏。

function clearPlatformData(platform) {
  invalidateFullscreenCourseCacheCompletion(platform);
  delete window.platformContentLoadProgress?.[normalizePlatformId(platform)];
  if (platform === 've') {
    window.veHomeworkPendingTypesByCourse = {};
  }
  if (platform === 'ykt') {
    window.yktMatchedHomeworkByCourseId = {};
    window.yktStandaloneCourses = [];
    window.yktMatchedCourseLinkByCourseId = {};
    window.yktCourseGroupsSnapshot = [];
    window.yktHomeworkLoadingByCourse = {};
    window.yktHomeworkPendingTypesByCourse = {};
    window.yktDetailCacheByKey = {};
    clearYktStandaloneCards();
  } else if (platform === 'mrjzy') {
    window.mrjzyMatchedHomeworkByCourseId = {};
    window.mrjzyStandaloneCourses = [];
    window.mrjzyCourseGroupsSnapshot = [];
    clearMrjzyStandaloneCards();
  } else if (platform === 'jlgj') {
    window.jlgjMatchedHomeworkByCourseId = {};
    window.jlgjStandaloneCourses = [];
    window.jlgjCourseGroupsSnapshot = [];
    clearJlgjStandaloneCards();
  } else if (platform === 'mooc') {
    window.BjtuMoocPlatform?.clear();
  } else if (platform === 'xuetangx') {
    window.BjtuXuetangxPlatform?.clear();
  } else if (platform === 'citel') {
    window.BjtuCitelPlatform?.clear();
  } else if (platform === 'phyvlab') {
    window.BjtuPhyvlabPlatform?.clear();
  }
}

// Open options button in top inline controls
const openOptionsBtn = document.getElementById('open-options-btn');
const sidePanelView = new URLSearchParams(window.location.search).get('view') === 'sidepanel';
let sidePanelLlmAvailable = false;
if (openOptionsBtn) {
  const optionsUrl = chrome.runtime.getURL('options/options.html');
  let optionsDialog;
  const preloadOptions = () => {
    if (optionsDialog || sidePanelLlmAvailable) return;
    optionsDialog = document.createElement('dialog');
    optionsDialog.id = 'app-options-dialog';
    const frame = document.createElement('iframe');
    frame.title = '扩展选项';
    frame.src = popupMode ? optionsUrl + '?popup=1' : optionsUrl;
    optionsDialog.append(frame);
    document.body.append(optionsDialog);
    optionsDialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (popupMode) optionsDialog.close();
      else if (history.state?.appOptions) history.back();
      else {
        history.replaceState(history.state, '', location.pathname + location.search);
        optionsDialog.close();
      }
    });
  };
  openOptionsBtn.addEventListener('pointerenter', preloadOptions);
  openOptionsBtn.addEventListener('focus', preloadOptions);
  document.addEventListener('load', event => {
    if (optionsDialog || popupMode || !event.target.matches?.('.window-options > iframe')) return;
    if (window.requestIdleCallback) window.requestIdleCallback(preloadOptions, {timeout:1500});
    else setTimeout(preloadOptions, 0);
  }, true);
  const syncOptions = () => {
    if (location.hash === '#options') {
      preloadOptions();
      if (optionsDialog && !optionsDialog.open) optionsDialog.showModal();
    } else optionsDialog?.close();
  };
  window.addEventListener('hashchange', syncOptions);
  syncOptions();
  if (sidePanelView) {
    void fetch(chrome.runtime.getURL('modules/llm/module.json'), { cache: 'no-store' }).then((response) => {
      if (!response.ok) return;
      sidePanelLlmAvailable = true;
      openOptionsBtn.textContent = '🔄';
      openOptionsBtn.title = '切换到AI 助手';
    }).catch(() => {});
  }
  openOptionsBtn.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey) {
      void chrome.tabs.create({url:optionsUrl}).then(tab => groupBjtuOpenedTab(tab.id));
      return;
    }
    if (sidePanelLlmAvailable) {
      window.parent.postMessage({ type: 'BJTU_SIDE_PANEL_TOGGLE' }, '*');
      return;
    }
    if (popupMode) {
      preloadOptions();
      optionsDialog.showModal();
      return;
    }
    history.pushState({appOptions:true}, '', '#options');
    syncOptions();
  });
}

if (popupOpenFullscreenBtn) {
  popupOpenFullscreenBtn.addEventListener('click', () => {
    try {
      chrome.runtime.sendMessage({ type: 'OPEN_APP' }, () => {
        if (chrome.runtime.lastError) {
          try { chrome.tabs.create({ url: chrome.runtime.getURL('app/app.html') }).then((tab) => groupBjtuOpenedTab(tab?.id)); } catch { }
        }
      });
    } catch {
      try { chrome.tabs.create({ url: chrome.runtime.getURL('app/app.html') }).then((tab) => groupBjtuOpenedTab(tab?.id)); } catch { }
    }
  });
}

function triggerExternalPlatformLoad(platform, forceReload = false) {
  platform = normalizePlatformId(platform);
  if (!['ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'].includes(platform)) return Promise.resolve();
  if (!isPlatformEnabled(platform)) return Promise.resolve();
  if (!forceReload && window.platformLoadedOnce?.[platform]) return window.platformLoadPromises?.[platform] || Promise.resolve();

  const version = bumpPlatformLoadVersion(platform);
  // Optional platforms always acquire and normalize their own data first. Matching
  // against VE courses is a core concern handled after the module finishes.
  const independentCourseInput = [];
  const finishIndependentLoad = () => {
    if (!isPlatformEnabled(platform) || version !== Number(window.platformLoadVersion?.[platform] || 0)) return;
    rematchExternalByVeCourses(platform);
    rerenderAllHomeworkAreas();
    if (platform === 'ykt') renderYktStandaloneCourses();
    if (platform === 'mrjzy') renderMrjzyStandaloneCourses();
    if (platform === 'jlgj') renderJlgjStandaloneCourses();
  };

  let loadPromise;
  if (['ykt', 'mrjzy', 'jlgj'].includes(platform)) {
    const load = { ykt: scheduleYktLoad, mrjzy: scheduleMrjzyLoad, jlgj: scheduleJlgjLoad }[platform];
    loadPromise = load(independentCourseInput, version).then(finishIndependentLoad).catch((error) => {
      if (!isPlatformEnabled(platform) || version !== Number(window.platformLoadVersion?.[platform] || 0)) return;
      if (window.platformLoginState[platform] === 'checking') setPlatformLoginState(platform, 'unselected');
      const name = globalThis.BjtuPlatformLoginUi.configs[platform].name;
      showToast(`${name}加载失败：${String(error?.message || error || '未知错误')}`, 'error', 3200);
    });
  } else if (platform === 'mooc') {
    setPlatformLoginState('mooc', 'checking');
    loadPromise = window.BjtuMoocPlatform?.load().catch(() => { });
  } else if (platform === 'citel') {
    setPlatformLoginState('citel', 'checking');
    loadPromise = window.BjtuCitelPlatform?.load();
  } else if (platform === 'phyvlab') {
    setPlatformLoginState('phyvlab', 'checking');
    loadPromise = window.BjtuPhyvlabPlatform?.load();
  } else {
    setPlatformLoginState('xuetangx', 'checking');
    loadPromise = window.BjtuXuetangxPlatform?.load().catch(() => { });
  }
  window.platformLoadPromises ||= {};
  window.platformLoadPending ||= {};
  const trackedPromise = Promise.resolve(loadPromise);
  window.platformLoadPromises[platform] = trackedPromise;
  window.platformLoadPending[platform] = true;
  void trackedPromise.finally(() => {
    if (window.platformLoadPromises?.[platform] === trackedPromise) {
      window.platformLoadPending[platform] = false;
      scheduleHomeworkReminderSnapshotSave();
    }
  });
  return trackedPromise;
}

async function triggerInitialPlatformLoads() {
  // Keep startup priority consistent across all enabled platforms.
  if (isPlatformEnabled('ykt')) triggerExternalPlatformLoad('ykt', false);
  if (isPlatformEnabled('mrjzy')) triggerExternalPlatformLoad('mrjzy', false);
  if (isPlatformEnabled('jlgj')) triggerExternalPlatformLoad('jlgj', false);
  if (isPlatformEnabled('xuetangx')) triggerExternalPlatformLoad('xuetangx', false);
  if (isPlatformEnabled('citel')) triggerExternalPlatformLoad('citel', false);
  if (isPlatformEnabled('phyvlab')) triggerExternalPlatformLoad('phyvlab', false);
  let veStartupResult = null;
  if (isPlatformEnabled('ve')) {
    veStartupResult = await reloadVePlatformFromSession({ reloadCourses: true, reloadResourceSpace: true });
  } else {
    window.currentVeCourseList = [];
    renderCourseList([]);
  }
  if (isPlatformEnabled('mooc')) triggerExternalPlatformLoad('mooc', false);
  return veStartupResult;
}

async function loadPlatformDetailSettings() {
  try {
    const data = await chrome.storage.local.get([
      PARALLEL_LIMIT_KEY,
      YKT_ACTIVITY_TYPES_KEY,
      HOMEWORK_DETAIL_COLLAPSED_LINES_KEY,
      COLLAPSE_HOMEWORK_DETAILS_DOWNWARD_KEY,
      SCROLL_EXPAND_HOMEWORK_LISTS_KEY,
      SCROLL_COLLAPSE_HOMEWORK_LISTS_KEY,
      REPLAY_DETAIL_COLLAPSED_LINES_KEY,
      JLGJ_DARK_MODE_KEY
    ]);
    maxParallelUploads = normalizeParallelLimit(data[PARALLEL_LIMIT_KEY], 3);
    window.yktActivityTypes = Array.isArray(data[YKT_ACTIVITY_TYPES_KEY])
      ? data[YKT_ACTIVITY_TYPES_KEY].map(Number).filter((type) => [14, 15, 5, 9].includes(type))
      : [14, 15, 5, 9];
    window.homeworkDetailCollapsedLines = normalizeDetailCollapsedLines(data[HOMEWORK_DETAIL_COLLAPSED_LINES_KEY], 3, true);
    window.collapseHomeworkDetailsDownward = data[COLLAPSE_HOMEWORK_DETAILS_DOWNWARD_KEY] !== false;
    window.scrollExpandHomeworkLists = data[SCROLL_EXPAND_HOMEWORK_LISTS_KEY] === true;
    window.scrollCollapseHomeworkLists = data[SCROLL_COLLAPSE_HOMEWORK_LISTS_KEY] !== false;
    window.replayDetailCollapsedLines = normalizeDetailCollapsedLines(data[REPLAY_DETAIL_COLLAPSED_LINES_KEY], 3);
    window.jlgjDarkModeEnabled = data[JLGJ_DARK_MODE_KEY] !== false;
  } catch {
    maxParallelUploads = 3;
    window.yktActivityTypes = [14, 15, 5, 9];
    window.homeworkDetailCollapsedLines = 3;
    window.collapseHomeworkDetailsDownward = true;
    window.scrollExpandHomeworkLists = false;
    window.scrollCollapseHomeworkLists = true;
    window.replayDetailCollapsedLines = 3;
    window.jlgjDarkModeEnabled = true;
  }
  applyDetailCollapsedLineSettings();
  if (uploadParallelLimitInput) uploadParallelLimitInput.value = Number.isFinite(maxParallelUploads) ? String(maxParallelUploads) : '';
}

function normalizeParallelLimit(value, fallback = 3) {
  if (value === '' || value === null) return Infinity;
  const limit = Math.trunc(Number(value));
  return Number.isFinite(limit) && limit > 0 ? limit : fallback;
}

function normalizeDetailCollapsedLines(value, fallback = 3, allowUnlimited = false) {
  if (allowUnlimited && (value === '' || value === null)) return null;
  if (value === '' || value === null || value === undefined) return fallback;
  const lines = Number(value);
  return Number.isFinite(lines) && lines >= 0 ? Math.trunc(lines) : fallback;
}

function applyDetailCollapsedLineSettings() {
  document.documentElement.style.setProperty(
    '--homework-detail-max-height',
    detailCollapsedMaxHeight(window.homeworkDetailCollapsedLines)
  );
  document.documentElement.style.setProperty(
    '--replay-detail-max-height',
    detailCollapsedMaxHeight(window.replayDetailCollapsedLines)
  );
}

function detailCollapsedMaxHeight(lines) {
  if (lines === null) return 'none';
  return `calc(${normalizeDetailCollapsedLines(lines, 3) * 1.5}em + 2px)`;
}

async function loadPlatformAutoLoginSettings() {
  try {
    const stored = await chrome.storage.local.get(Object.values(PLATFORM_AUTO_LOGIN_STORAGE_KEYS));
    window.platformAutoLoginOnExpiry = Object.fromEntries(PLATFORM_IDS.map((platform) => {
      const key = PLATFORM_AUTO_LOGIN_STORAGE_KEYS[platform];
      return [platform, stored[key] === undefined
        ? DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY[platform]
        : stored[key] === true];
    }));
  } catch {
    window.platformAutoLoginOnExpiry = { ...DEFAULT_PLATFORM_AUTO_LOGIN_ON_EXPIRY };
  }
}

function detailVisibleMaxHeight(lines) {
  return detailCollapsedMaxHeight(lines);
}

function rematchExternalByVeCourses(platform = '') {
  const veCourses = Array.isArray(window.currentVeCourseList) ? window.currentVeCourseList : [];
  const shouldRematch = (id) => !platform || platform === id;
  const keepPlatformsSeparate = shouldUseCoursePlatformColumns();

  if (shouldRematch('ykt') && isPlatformEnabled('ykt') && Array.isArray(window.yktCourseGroupsSnapshot) && window.yktCourseGroupsSnapshot.length) {
    const yktStrictMap = collectVeFzIdTail10Map(veCourses);
    window.yktMatchedHomeworkByCourseId = {};
    window.yktMatchedCourseLinkByCourseId = {};
    window.yktStandaloneCourses = [];
    window.yktCourseGroupsSnapshot.forEach((group) => {
      const strictToken = String(group?.strictToken || group?.token || '').trim();
      const matched = !keepPlatformsSeparate && strictToken ? yktStrictMap.get(strictToken) : null;
      if (matched?.courseId) {
        const cid = String(matched.courseId);
        if (!window.yktMatchedHomeworkByCourseId[cid]) window.yktMatchedHomeworkByCourseId[cid] = [];
        window.yktMatchedHomeworkByCourseId[cid].push(...(group?.homeworks || []));
        window.yktMatchedCourseLinkByCourseId[cid] = yktCourseLink(group?.classroom_id);
      } else {
        window.yktStandaloneCourses.push({
          name: group?.name || '',
          teacher_name: group?.teacher_name || '',
          classroom_id: group?.classroom_id,
          course_name: group?.course_name || group?.name || '雨课堂课程',
          homeworks: Array.isArray(group?.homeworks) ? group.homeworks : []
        });
      }
    });
  }

  if (shouldRematch('mrjzy') && isPlatformEnabled('mrjzy') && Array.isArray(window.mrjzyCourseGroupsSnapshot) && window.mrjzyCourseGroupsSnapshot.length) {
    const mrjzyMatchMap = collectCourseNameMatchMap(veCourses);
    window.mrjzyMatchedHomeworkByCourseId = {};
    window.mrjzyStandaloneCourses = [];
    window.mrjzyCourseGroupsSnapshot.forEach((group) => {
      const matched = keepPlatformsSeparate ? null : mrjzyMatchMap.get(String(group?.token || ''));
      if (matched?.courseId) {
        const cid = String(matched.courseId);
        if (!window.mrjzyMatchedHomeworkByCourseId[cid]) window.mrjzyMatchedHomeworkByCourseId[cid] = [];
        window.mrjzyMatchedHomeworkByCourseId[cid].push(...(group?.homeworks || []));
      } else {
        window.mrjzyStandaloneCourses.push({
          divClass: group?.divClass || '每日交作业课程',
          classNum: group?.classNum,
          teacherName: group?.teacherName || '',
          homeworks: Array.isArray(group?.homeworks) ? group.homeworks : []
        });
      }
    });
  }

  if (shouldRematch('jlgj') && isPlatformEnabled('jlgj') && Array.isArray(window.jlgjCourseGroupsSnapshot) && window.jlgjCourseGroupsSnapshot.length) {
    const jlgjMatchMap = collectCourseNameMatchMap(veCourses);
    window.jlgjMatchedHomeworkByCourseId = {};
    window.jlgjStandaloneCourses = [];
    window.jlgjCourseGroupsSnapshot.forEach((group) => {
      const matched = keepPlatformsSeparate ? null : jlgjMatchMap.get(String(group?.token || ''));
      if (matched?.courseId) {
        const cid = String(matched.courseId);
        if (!window.jlgjMatchedHomeworkByCourseId[cid]) window.jlgjMatchedHomeworkByCourseId[cid] = [];
        window.jlgjMatchedHomeworkByCourseId[cid].push(...(group?.homeworks || []));
      } else {
        window.jlgjStandaloneCourses.push({
          loadingMeta: !!group.loadingMeta,
          name: group?.name || '接龙管家课程',
          groupId: group?.groupId,
          teacherName: group?.teacherName || '',
          homeworks: Array.isArray(group?.homeworks) ? group.homeworks : []
        });
      }
    });
  }
}

function rerenderAllHomeworkAreas() {
  Object.keys(window.courseHomeworkData || {}).forEach((cid) => {
    renderHomeworkList(cid);
  });
  syncCourseActionLoadingSpinnerPhase();
}

function renderEnabledExternalStandaloneCourses() {
  return preserveCoursePlatformScroll(renderEnabledExternalStandaloneCoursesNow);
}

function renderEnabledExternalStandaloneCoursesNow() {
  if (isPlatformEnabled('ykt') && typeof renderYktStandaloneCourses === 'function') renderYktStandaloneCourses();
  if (isPlatformEnabled('mrjzy') && typeof renderMrjzyStandaloneCourses === 'function') renderMrjzyStandaloneCourses();
  if (isPlatformEnabled('jlgj') && typeof renderJlgjStandaloneCourses === 'function') renderJlgjStandaloneCourses();
  if (isPlatformEnabled('mooc') && window.platformLoadedOnce?.mooc) window.BjtuMoocPlatform?.render();
  if (isPlatformEnabled('xuetangx') && window.platformLoadedOnce?.xuetangx) window.BjtuXuetangxPlatform?.render();
  if (isPlatformEnabled('citel') && window.platformLoadedOnce?.citel) window.BjtuCitelPlatform?.render();
  if (isPlatformEnabled('phyvlab') && window.platformLoadedOnce?.phyvlab) window.BjtuPhyvlabPlatform?.render();
}
globalThis.renderEnabledExternalStandaloneCourses = renderEnabledExternalStandaloneCourses;


function isPlatformChecking(platform) {
  const p = normalizePlatformId(platform);
  return isPlatformEnabled(p) && window.platformLoginState?.[p] === 'checking';
}

function togglePlatformSelection(platform, options = {}) {
  platform = normalizePlatformId(platform);
  if (!platform || !PLATFORM_IDS.includes(platform)) return;
  const interactive = options?.interactive !== false;
  const persist = options?.persist !== false;
  if (isPlatformEnabled(platform)) window.platformInteractiveLoginPending[platform] = false;
  if (isPlatformChecking(platform)) {
    if (platform === 've') {
      window.resourceSpaceLoadVersion = Number(window.resourceSpaceLoadVersion || 0) + 1;
      window.platformInteractiveLoginPending.ve = false;
      if (loginModal?.style.display !== 'none') dismissLoginModal();
    }
    if (platform === 'ykt') {
      window.platformInteractiveLoginPending.ykt = false;
      closeYktLoginAssistPopup(true);
    }
    if (platform === 'mrjzy') {
      window.platformInteractiveLoginPending.mrjzy = false;
      closeMrjzyLoginAssistPopup(true);
      cancelMrjzyActiveLoad().catch(() => {});
    }
    if (platform === 'jlgj') {
      window.platformInteractiveLoginPending.jlgj = false;
      closeJlgjLoginAssistPopup(true);
    }
    if (platform === 'mooc') {
      window.platformInteractiveLoginPending.mooc = false;
      closeMoocLoginAssistPopup(true);
    }
    window.platformEnabled[platform] = false;
    window.platformLoadedOnce[platform] = false;
    bumpPlatformLoadVersion(platform);
    setPlatformLoginState(platform, 'offline');
    if (persist) savePlatformEnabledToStorage().catch(() => { });
    refreshPlatformLoginTip();

    if (platform === 've') {
      abortAllCoursewareReplayFetches();
      if (Array.isArray(window.currentVeCourseList) && window.currentVeCourseList.length) {
        window.veDisabledCourseListCache = window.currentVeCourseList.slice();
      }
      window.currentVeCourseList = [];
      window.courseListLoadVersion = Number(window.courseListLoadVersion || 0) + 1;
      renderCourseList([]);
      rematchExternalByVeCourses();
      rerenderAllHomeworkAreas();
      if (isPlatformEnabled('ykt')) renderYktStandaloneCourses();
      if (isPlatformEnabled('mrjzy')) renderMrjzyStandaloneCourses();
      if (isPlatformEnabled('jlgj')) renderJlgjStandaloneCourses();
    } else {
      clearPlatformData(platform);
      rerenderAllHomeworkAreas();
    }
    return;
  }

  const enabled = !isPlatformEnabled(platform);
  window.platformEnabled[platform] = enabled;
  if (persist) savePlatformEnabledToStorage().catch(() => { });
  refreshPlatformLoginTip();

  if (!enabled) {
    bumpPlatformLoadVersion(platform);
    if (platform === 've') {
      if (loginModal?.style.display !== 'none') dismissLoginModal();
      window.resourceSpaceLoadVersion = Number(window.resourceSpaceLoadVersion || 0) + 1;
    }
    if (platform === 'ykt') {
      window.platformInteractiveLoginPending.ykt = false;
      closeYktLoginAssistPopup(true);
    }
    if (platform === 'mrjzy') {
      window.platformInteractiveLoginPending.mrjzy = false;
      closeMrjzyLoginAssistPopup(true);
      cancelMrjzyActiveLoad().catch(() => {});
    }
    if (platform === 'jlgj') {
      window.platformInteractiveLoginPending.jlgj = false;
      closeJlgjLoginAssistPopup(true);
    }
    if (platform === 'mooc') {
      window.platformInteractiveLoginPending.mooc = false;
      closeMoocLoginAssistPopup(true);
    }
    window.platformLoadedOnce[platform] = false;
    if (platform === 've') {
      window.courseListLoadVersion = window.platformLoadVersion.ve;
      abortAllCoursewareReplayFetches();
      if (Array.isArray(window.currentVeCourseList) && window.currentVeCourseList.length) {
        window.veDisabledCourseListCache = window.currentVeCourseList.slice();
      }
      window.currentVeCourseList = [];
      renderCourseList([]);
      rematchExternalByVeCourses();
      rerenderAllHomeworkAreas();
      if (isPlatformEnabled('ykt')) renderYktStandaloneCourses();
      if (isPlatformEnabled('mrjzy')) renderMrjzyStandaloneCourses();
      if (isPlatformEnabled('jlgj')) renderJlgjStandaloneCourses();
    } else {
      clearPlatformData(platform);
      rerenderAllHomeworkAreas();
    }
    return;
  }

  if (platform === 've') {
    window.platformInteractiveLoginPending.ve = !!interactive;
    window.platformLoadedOnce.ve = false;
    setPlatformLoginState('ve', 'checking');
    const cachedCourses = Array.isArray(window.veDisabledCourseListCache)
      ? window.veDisabledCourseListCache
      : [];
    if (cachedCourses.length) {
      window.currentVeCourseList = cachedCourses.slice();
      renderCourseList(window.currentVeCourseList, { cachedOnly: true });
      rematchExternalByVeCourses();
      rerenderAllHomeworkAreas();
    }
    if (isPlatformEnabled('ve')) {
      const version = Number(window.platformLoadVersion.ve || 0);
      void (async () => {
        await loadAutoLoadCourseResourcesSetting();
        if (!isPlatformEnabled('ve') || version !== Number(window.platformLoadVersion.ve || 0)) return;
        await reloadVePlatformFromSession({ reloadCourses: true, reloadResourceSpace: true });
      })();
    }
    return;
  }

  if (platform === 'ykt' || platform === 'mrjzy' || platform === 'jlgj' || platform === 'mooc' || platform === 'xuetangx' || platform === 'citel' || platform === 'phyvlab') {
    window.platformInteractiveLoginPending[platform] = !!interactive;
  }

  clearPlatformData(platform);
  rerenderAllHomeworkAreas();
  triggerExternalPlatformLoad(platform, true);
}

function applyPlatformEnabledSettingFromStorage(raw) {
  const next = sanitizePlatformEnabled(raw, window.platformEnabled || DEFAULT_PLATFORM_ENABLED);
  PLATFORM_IDS.forEach((platform) => {
    if (isPlatformEnabled(platform) !== !!next[platform]) {
      togglePlatformSelection(platform, { interactive: false, persist: false });
    }
  });
}

let optionsStorageLiveSyncReady = false;
function setupOptionsStorageLiveSync() {
  if (optionsStorageLiveSyncReady || !chrome?.storage?.onChanged) return;
  optionsStorageLiveSyncReady = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.jsessionid?.newValue && jsessionidInput?.readOnly) {
      jsessionidInput.value = changes.jsessionid.newValue;
    }
    if (changes.loginAccountHistory) {
      void loadLoginAccountHistory().then(() => renderLoginAccountHistorySelect(usernameInput?.value || ''));
    }

    if (changes.platformEnabled) {
      void reconcilePlatformEnabledFromStorage().catch(() => {});
    }
    if (changes.platformVisible) {
      window.platformVisible = sanitizePlatformVisible(changes.platformVisible.newValue, window.platformVisible);
      applyPlatformVisibility();
    }
    Object.entries(PLATFORM_AUTO_LOGIN_STORAGE_KEYS).forEach(([platform, key]) => {
      if (changes[key]) window.platformAutoLoginOnExpiry[platform] = changes[key].newValue === true;
    });
    if (changes.platformOrder) {
      window.platformOrder = normalizePlatformOrderForApp(changes.platformOrder.newValue);
      applyPlatformOrderInApp();
      scheduleCourseCardsByPlatform();
    }
    if (changes.citelActivityTypes && isPlatformEnabled('citel')) {
      clearPlatformData('citel');
      window.platformLoadedOnce.citel = false;
      triggerExternalPlatformLoad('citel', true);
    }
    if ((changes.phyvlabAutoLoginOnExpiry || changes.phyvlabLoginUsername) && isPlatformEnabled('phyvlab')) {
      clearPlatformData('phyvlab');
      window.platformLoadedOnce.phyvlab = false;
      triggerExternalPlatformLoad('phyvlab', true);
    }
    if ((changes.xuetangxCourseStatuses || changes.xuetangxActivityTypes) && isPlatformEnabled('xuetangx')) {
      clearPlatformData('xuetangx');
      window.platformLoadedOnce.xuetangx = false;
      triggerExternalPlatformLoad('xuetangx', true);
    }
    if (changes.mrjzyAutoLoginClass
      && changes.mrjzyAutoLoginClass.oldValue !== changes.mrjzyAutoLoginClass.newValue
      && isPlatformEnabled('mrjzy')) {
      const selectedClass = String(changes.mrjzyAutoLoginClass.newValue || '');
      void Promise.resolve(globalThis.BjtuMrjzySwitchConfiguredClass?.(selectedClass)).then((result) => {
        if (result?.stale) return;
        if (!result?.ok) {
          showToast('每日交作业班级切换失败，请重新登录', 'error', 3000);
          return;
        }
        clearPlatformData('mrjzy');
        window.platformLoadedOnce.mrjzy = false;
        triggerExternalPlatformLoad('mrjzy', true);
      }).catch((error) => {
        showToast(`每日交作业班级切换失败：${String(error?.message || error)}`, 'error', 3200);
      });
    }
    if (!popupMode && changes[COURSE_HELPER_EXPANDED_DEFAULT_KEY]) {
      setCourseHelperFocusMode(changes[COURSE_HELPER_EXPANDED_DEFAULT_KEY].newValue === true);
    }
    if (!popupMode && changes.courseHelperCollapsedView) {
      defaultTimeline = changes.courseHelperCollapsedView.newValue === 'timeline';
      if (!window.courseHelperPlatformSplitMode) setHomeworkTimeline(defaultTimeline);
    }
    if (!popupMode && changes.courseHelperIndependentPlatformScroll) {
      document.body.classList.toggle('course-platform-independent-scroll', changes.courseHelperIndependentPlatformScroll.newValue !== false);
    }
    if (changes.swapPageColumns) applyPageColumnsSwapped(changes.swapPageColumns.newValue);
    if (changes.platformButtonTextAction) applyPlatformButtonTextAction(changes.platformButtonTextAction.newValue);
    if (changes.veHomeworkTitleLink) {
      veHomeworkTitleLink = changes.veHomeworkTitleLink.newValue === 'course' ? 'course' : 'detail';
      rerenderAllHomeworkAreas();
    }
    if (!popupMode && (changes[FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY] || changes[STICKY_COURSE_HEADER_KEY])) {
      applyFullscreenHeaderLayout(
        changes[FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY]
          ? changes[FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY].newValue === true
          : !document.body.classList.contains('page-top-config-in-left-column'),
        changes[STICKY_COURSE_HEADER_KEY]
          ? changes[STICKY_COURSE_HEADER_KEY].newValue !== false
          : document.body.classList.contains('course-header-sticky')
      );
    }
    if (!popupMode && changes[SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION_KEY]) {
      window.showCourseListDuringLayoutTransition = changes[SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION_KEY].newValue === true;
      syncCourseHelperLayoutProcessingPlaceholder();
    }
    if (changes.saveUploadedFilesEnabled) {
      window.saveUploadedFilesEnabled = changes.saveUploadedFilesEnabled.newValue === undefined
        ? true
        : !!changes.saveUploadedFilesEnabled.newValue;
      const cb = document.getElementById('save-uploads-enabled');
      if (cb instanceof HTMLInputElement) cb.checked = !!window.saveUploadedFilesEnabled;
    }
    if (changes.savedUploadedFiles && changes.savedUploadedFiles.newValue === undefined
        && typeof loadSavedUploadsFromStorage === 'function') {
      void loadSavedUploadsFromStorage().then(renderSavedUploadsSection);
    }
    if (Array.isArray(changes.savedUploadedFiles?.newValue)) {
      const submitted = new Map(changes.savedUploadedFiles.newValue.map(entry => [entry.visitName, entry.submittedHomeworkIds || []]));
      for (const entry of [...window.savedUploadedFiles, ...Object.values(window.uploadedFileMetaById)]) {
        if (submitted.has(entry.visitName)) entry.submittedHomeworkIds = submitted.get(entry.visitName);
      }
      refreshUploadedFileActions();
    }

    if (changes.popupUseFullscreenCacheEnabled) {
      window.popupUseFullscreenCacheEnabled = changes.popupUseFullscreenCacheEnabled.newValue === undefined
        ? true
        : !!changes.popupUseFullscreenCacheEnabled.newValue;
      if (window.popupUseFullscreenCacheEnabled || window.sidePanelUseFullscreenCacheEnabled) {
        scheduleFullscreenCourseCacheSave(200);
      }
    }
    if (changes.sidePanelUseFullscreenCacheEnabled) {
      window.sidePanelUseFullscreenCacheEnabled = changes.sidePanelUseFullscreenCacheEnabled.newValue === undefined
        ? true
        : !!changes.sidePanelUseFullscreenCacheEnabled.newValue;
      if (window.popupUseFullscreenCacheEnabled || window.sidePanelUseFullscreenCacheEnabled) {
        scheduleFullscreenCourseCacheSave(200);
      }
    }

    if (changes[AUTO_LOAD_COURSE_RESOURCES_KEY]) {
      window.autoLoadCourseResourcesEnabled = changes[AUTO_LOAD_COURSE_RESOURCES_KEY].newValue === undefined
        ? false
        : !!changes[AUTO_LOAD_COURSE_RESOURCES_KEY].newValue;
      if (window.autoLoadCourseResourcesEnabled) {
        autoLoadCourseResourcesForRenderedCourses();
      }
    }
    if (changes[COLLAPSE_HOMEWORK_DETAILS_DOWNWARD_KEY]) {
      window.collapseHomeworkDetailsDownward = changes[COLLAPSE_HOMEWORK_DETAILS_DOWNWARD_KEY].newValue !== false;
    }
    if (changes.downloadInExtensionEnabled) {
      window.downloadInExtensionEnabled = changes.downloadInExtensionEnabled.newValue !== false;
      const cb = document.getElementById('download-in-extension-enabled');
      if (cb instanceof HTMLInputElement) cb.checked = window.downloadInExtensionEnabled;
    }
    if (changes[SCROLL_EXPAND_HOMEWORK_LISTS_KEY]) {
      window.scrollExpandHomeworkLists = changes[SCROLL_EXPAND_HOMEWORK_LISTS_KEY].newValue === true;
    }
    if (changes[SCROLL_COLLAPSE_HOMEWORK_LISTS_KEY]) {
      window.scrollCollapseHomeworkLists = changes[SCROLL_COLLAPSE_HOMEWORK_LISTS_KEY].newValue !== false;
    }
    if (changes[HOMEWORK_DETAIL_COLLAPSED_LINES_KEY] || changes[REPLAY_DETAIL_COLLAPSED_LINES_KEY]) {
      if (changes[HOMEWORK_DETAIL_COLLAPSED_LINES_KEY]) {
        window.homeworkDetailCollapsedLines = normalizeDetailCollapsedLines(
          changes[HOMEWORK_DETAIL_COLLAPSED_LINES_KEY].newValue,
          3,
          true
        );
      }
      if (changes[REPLAY_DETAIL_COLLAPSED_LINES_KEY]) {
        window.replayDetailCollapsedLines = normalizeDetailCollapsedLines(
          changes[REPLAY_DETAIL_COLLAPSED_LINES_KEY].newValue,
          3
        );
      }
      applyDetailCollapsedLineSettings();
      requestAnimationFrame(() => applyExpandableAutoToggle(document));
    }
    if (changes[PARALLEL_LIMIT_KEY]) {
      maxParallelUploads = normalizeParallelLimit(changes[PARALLEL_LIMIT_KEY].newValue, 3);
      if (uploadParallelLimitInput) uploadParallelLimitInput.value = Number.isFinite(maxParallelUploads) ? String(maxParallelUploads) : '';
      if (typeof processQueue === 'function') processQueue();
      if (typeof processResourceDownloadQueue === 'function') processResourceDownloadQueue();
    }
    if (changes[YKT_ACTIVITY_TYPES_KEY]) {
      window.yktActivityTypes = Array.isArray(changes[YKT_ACTIVITY_TYPES_KEY].newValue)
        ? changes[YKT_ACTIVITY_TYPES_KEY].newValue.map(Number).filter((type) => [14, 15, 5, 9].includes(type))
        : [14, 15, 5, 9];
      if (isPlatformEnabled('ykt')) {
        scheduleYktLoad([]).then(() => {
          rematchExternalByVeCourses('ykt');
          rerenderAllHomeworkAreas();
          renderYktStandaloneCourses();
        }).catch(() => { });
      }
    }
    if (changes[JLGJ_DARK_MODE_KEY]) {
      window.jlgjDarkModeEnabled = changes[JLGJ_DARK_MODE_KEY].newValue !== false;
    }
  });
}

let portalUsernameBindMessageListenerReady = false;
function setupPortalUsernameBindMessageListener() {
  if (portalUsernameBindMessageListenerReady || !chrome?.runtime?.onMessage) return;
  portalUsernameBindMessageListenerReady = true;
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'HOMEWORK_REMINDER_OPEN') {
      void consumePendingHomeworkReminder();
      return;
    }
    void (async () => {
      if (message?.type === 'VE_COURSE_ACCOUNT_SWITCHED') {
        const info = message.payload?.userInfo;
        const account = String(message.payload?.account || '');
        if (!account || String(info?.loginName || '') !== account) return;
        suppressedUsernameChangeValue = '';
        await loadLoginAccountHistory();
        if (isPlatformEnabled('ve')) {
          await reloadVePlatformFromSession({ reloadCourses: true, reloadResourceSpace: true, knownUserInfo: info });
        }
        return;
      }
      if (message?.type === 'PORTAL_ACCOUNT_DELETED') {
        const loginName = String(message.payload?.loginName || '');
        if (window.currentAccountLoginName !== loginName) return;
        if (isPlatformEnabled('ve')) togglePlatformSelection('ve', { interactive: false });
        window.currentAccountLoginName = '';
        window.isTeacherAccount = false;
        if (lastValidUsername === loginName) lastValidUsername = '';
        isLoginSessionValid = false;
        usernameInput.value = '';
        loginAccountHistory = loginAccountHistory.filter((record) => record.userId !== loginName && record.loginName !== loginName);
        renderLoginAccountHistorySelect('');
        window.currentVeCourseList = [];
        window.veDisabledCourseListCache = [];
        for (const key of ['courseHomeworkData', 'homeworkScoreCacheByKey', 'homeworkNoteAttachmentCacheByKey', 'courseCardStateById', 'videoReplayCacheByCourseId', 'coursewareCacheByCourseId', 'veTeacherMetaByCourseId', 'veCourseTeachersMetaByCourseId']) window[key] = {};
        scheduleFullscreenCourseCacheSave(0);
        return;
      }
      if (message?.type !== 'PORTAL_USERNAME_BIND_STATUS') return;
      const st = message.payload || {};
      if (st.status !== 'done' || st.quickUsernameChanged !== true) return;
      showToast(`已绑定极速登录 username：${st.userId || st.quickUsername || ''}`, 'success', 1800);
      if (isPlatformEnabled('ve')) {
        await loadAutoLoadCourseResourcesSetting().catch(() => { });
        window.platformLoadedOnce.ve = false;
        setPlatformLoginState('ve', 'checking');
        await loadLoginAccountHistory().catch(() => { });
        await reloadVePlatformFromSession({ reloadCourses: true, reloadResourceSpace: true });
      }
    })();
  });
}

function refreshUploadSelectVisibility() {
  const wraps = document.querySelectorAll('.upload-select-wrap');
  wraps.forEach((wrap) => {
    wrap.style.display = 'inline-flex';
  });
  refreshUploadedFileActions();
}

// Share the same visible checkbox scope as the existing copy/attachment UI.
function getSelectedUploadDownloadItems() {
  return Array.from(document.querySelectorAll('#file-list .submit-file-check:checked, #saved-uploads-section[data-expanded="1"] .submit-file-check:checked')).flatMap((checkbox) => {
    const id = checkbox.dataset.fileId;
    const card = checkbox.closest('.file-item');
    const meta = window.uploadedFileMetaById?.[id];
    const link = card?.querySelector('.url-link');
    const url = link?.href || meta?.url;
    if (!url || !id) return [];
    const name = card?.querySelector('strong')?.textContent || meta?.fileName || '下载';
    const size = Math.max(0, Number(meta?.fileSize) || 0);
    return [{ id, name, url, extName: splitFileName(name).fileExtName, sizeMbRaw: size / (1024 * 1024), sizeMb: size ? formatSize(size) : '-', inputTime: '' }];
  });
}

function refreshUploadSummary() {
  const rows = document.querySelectorAll('#file-list > .file-item, #saved-uploads-section[data-expanded="1"] .saved-uploads-list > .file-item');
  renderFileSummary(document.getElementById('upload-file-summary'), rows, row => {
    const checkbox = row.querySelector('.submit-file-check');
    const id = checkbox?.dataset.fileId || row.dataset.uploadFileId;
    return { size: window.uploadedFileMetaById?.[id]?.fileSize ?? window.filesData?.[id]?.size, checked: checkbox?.checked };
  });
}
new MutationObserver(refreshUploadSummary).observe(fileList, { childList:true });

function refreshUploadedFileActions() {
  refreshUploadSummary();
  const invert = document.getElementById('invert-save-uploads-btn');
  if (invert) invert.disabled = !document.querySelector('#file-list .submit-file-check:not(:disabled), #saved-uploads-section[data-expanded="1"] .submit-file-check:not(:disabled)');
  const count = getSelectedUploadDownloadItems().length;
  if (copyAllBtn) copyAllBtn.disabled = count === 0;
  const download = document.getElementById('download-selected-uploads-btn');
  if (download) download.disabled = count === 0 || download.dataset.busy === '1';
  if (typeof refreshSavedUploadActions === 'function') refreshSavedUploadActions();
  refreshSubmissionAttachments();
}

function setSubmitToggleButtonState(button, open) {
  if (!(button instanceof HTMLElement)) return;
  if (!button.dataset.submitLabel) button.dataset.submitLabel = button.textContent || '提交';
  button.textContent = open ? '取消' : button.dataset.submitLabel;
  button.dataset.action = open ? 'cancel-submit' : 'open-submit';
  button.classList.toggle('is-cancel', open);
  button.classList.toggle('cancel-submit-btn', open);
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) button.title = '取消提交';
  else button.removeAttribute('title');
}

function refreshSubmissionAttachments() {
  const panels = [...document.querySelectorAll('.submit-panel[data-submit-panel="1"]')];
  const activePanel = panels.find(panel => panel.style.display !== 'none' && panel.getClientRects().length);
  globalThis.BjtuVeUploadCommon.refreshAttachmentChoices(activePanel?.dataset.homeworkId);
  document.body.classList.toggle('homework-submission-open', panels.some(panel => panel.style.display !== 'none' && panel.getClientRects().length));
  const selected = [...document.querySelectorAll('#file-list .submit-file-check:checked, #saved-uploads-section[data-expanded="1"] .submit-file-check:checked')].flatMap(checkbox => {
    const fileId = checkbox.dataset.fileId;
    const meta = window.uploadedFileMetaById?.[fileId];
    if (!meta?.visitName) return [];
    return [{fileId, name: meta.fileName || checkbox.closest('.file-item')?.querySelector('strong')?.textContent
      || [meta.fileNameNoExt, meta.fileExtName].filter(Boolean).join('.') || '未命名文件'}];
  });
  for (const panel of panels) {
    const hint = panel.querySelector('.hint');
    if (!hint) continue;
    hint.replaceChildren();
    hint.classList.toggle('has-selected-files', selected.length > 0);
    if (!selected.length) {
      hint.textContent = '可勾选已上传文件作为作业附件一并提交；不勾选则仅提交文本内容。';
      continue;
    }
    for (const file of selected) {
      const chip = document.createElement('span');
      chip.className = 'submit-attachment-chip';
      const name = document.createElement('span');
      name.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.action = 'remove-submit-file';
      remove.dataset.fileId = file.fileId;
      remove.textContent = '×';
      remove.title = `取消选择附件：${file.name}`;
      remove.setAttribute('aria-label', remove.title);
      chip.append(name, remove);
      hint.append(chip);
    }
  }
}

async function checkSelectedUploadAttachments(checkboxes = document.querySelectorAll('#file-list .submit-file-check, #saved-uploads-section[data-expanded="1"] .submit-file-check')) {
  const files = [...checkboxes].filter(checkbox => checkbox.checked
    || checkbox.closest('.upload-select-wrap')?.querySelector('[data-submitted-blocked="true"]'))
    .map(checkbox => window.uploadedFileMetaById?.[checkbox.dataset.fileId]).filter(meta => meta?.visitName);
  if (!files.length) return;
  try { await globalThis.BjtuVeUploadCommon.verifyAttachments(files); }
  catch (error) { showToast(String(error?.message || error), 'warning', 3000); }
}

document.addEventListener('change', (event) => {
  if (!(event.target instanceof Element) || !event.target.matches('.submit-file-check')) return;
  refreshUploadedFileActions();
  if (event.target.checked) void checkSelectedUploadAttachments([event.target]);
});

document.getElementById('download-selected-uploads-btn')?.addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const items = getSelectedUploadDownloadItems();
  if (!items.length) return;
  button.dataset.busy = '1';
  refreshUploadedFileActions();
  try {
    // Enqueue together so the existing shared concurrency limit remains in control.
    const results = await Promise.allSettled(items.map((item) => Promise.resolve().then(() => enqueueResourceDownload(item))));
    const failed = results.filter((result) => result.status === 'rejected');
    showToast(failed.length ? `下载完成 ${items.length - failed.length} 个，失败 ${failed.length} 个：${String(failed[0].reason?.message || failed[0].reason)}` : `已完成 ${items.length} 个文件下载`, failed.length ? 'error' : 'success', 2500);
  } catch (error) {
    showToast(`下载失败：${String(error?.message || error)}`, 'error', 2500);
  } finally {
    delete button.dataset.busy;
    refreshUploadedFileActions();
  }
});

const COURSE_PLATFORM_COLUMNS = Object.freeze([
  { id: 've', label: '智慧课程平台' },
  { id: 'ykt', label: '雨课堂' },
  { id: 'mrjzy', label: '每日交作业' },
  { id: 'jlgj', label: '接龙管家' },
  { id: 'mooc', label: '中国大学MOOC' },
  { id: 'xuetangx', label: '学堂在线' },
  { id: 'citel', label: 'CITEL' },
  { id: 'phyvlab', label: '物理在线' }
]);
function getOrderedCoursePlatformColumns() {
  const byId = new Map(COURSE_PLATFORM_COLUMNS.map((item) => [item.id, item]));
  return normalizePlatformOrderForApp(window.platformOrder)
    .map((id) => byId.get(id))
    .filter(Boolean);
}
const COURSE_HELPER_EXPANDED_DEFAULT_KEY = 'courseHelperExpandedByDefault';
const FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY = 'fullscreenTopBarFullWidth';
const STICKY_COURSE_HEADER_KEY = 'stickyCourseHeader';
function arePageColumnsSwapped() {
  return !isCourseHelperAdaptiveLayout() && document.body.classList.contains('page-columns-swapped');
}
function applyPageColumnsSwapped(enabled) {
  if (popupMode) return;
  document.body.classList.toggle('page-columns-swapped', enabled === true);
  syncCourseHelperCollapseTogglePresentation();
  window.syncRightColumnResizer?.();
  window.trackRightColumnResizer?.();
}
const SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION_KEY = 'showCourseListDuringLayoutTransition';
const COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY = 'courseHelperPlatformColumnWeights';
const COURSE_HELPER_PLATFORM_COLUMN_MIN_WIDTH = 240;
const COURSE_HELPER_LAYOUT_TRANSITION_MS = 240;
let coursePlatformOrganizeFrame = 0;
let coursePlatformOrganizing = false;
let coursePlatformColumnDragCleanup = null;
let courseHelperLayoutTransitionTimer = 0;
let courseHelperLayoutTransitioning = false;
let courseHelperLayoutWorkPending = false;

function applyFullscreenHeaderLayout(fullWidth, sticky) {
  if (popupMode || appSearchParams.get('view') === 'sidepanel') return;
  const topConfig = document.querySelector('.page-top-config');
  if (!(topConfig instanceof HTMLElement) || !leftColumn || !layoutContainer) return;
  const courseListStage = rightColumn?.querySelector('.course-list-stage');
  const wasSticky = document.body.classList.contains('course-header-sticky');
  const previousScrollTop = wasSticky ? courseListStage?.scrollTop || 0 : rightColumn?.scrollTop || 0;
  const courseHeader = rightColumn?.querySelector('.course-header');
  const headerHeight = courseHeader
    ? courseHeader.offsetHeight + (parseFloat(getComputedStyle(courseHeader).marginBottom) || 0)
    : 0;
  if (fullWidth) document.body.insertBefore(topConfig, layoutContainer);
  else leftColumn.prepend(topConfig);
  document.body.classList.toggle('page-top-config-in-left-column', !fullWidth);
  document.body.classList.toggle('course-header-sticky', sticky);
  if (wasSticky !== sticky) {
    rightColumn.scrollTop = 0;
    if (courseListStage instanceof HTMLElement) courseListStage.scrollTop = 0;
    if (sticky && courseListStage instanceof HTMLElement) {
      courseListStage.scrollTop = Math.max(0, previousScrollTop - headerHeight);
    } else if (!sticky) {
      rightColumn.scrollTop = previousScrollTop + (previousScrollTop > 0 ? headerHeight : 0);
    }
  }
  window.syncRightColumnResizer?.();
}

function shouldSuspendCourseHelperLayoutWork() {
  return !popupMode
    && courseHelperLayoutTransitioning
    && window.showCourseListDuringLayoutTransition !== true;
}

function suspendPendingCourseHelperLayoutWork() {
  if (!coursePlatformOrganizeFrame) return;
  cancelAnimationFrame(coursePlatformOrganizeFrame);
  coursePlatformOrganizeFrame = 0;
  courseHelperLayoutWorkPending = true;
}

function revealCourseHelperAfterSettledLayout() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    syncCourseHelperLayoutProcessingPlaceholder();
    window.syncRightColumnResizer?.();
  }));
}

function syncCourseHelperLayoutProcessingPlaceholder() {
  document.body.classList.toggle(
    'course-helper-layout-processing',
    !popupMode && courseHelperLayoutTransitioning && window.showCourseListDuringLayoutTransition !== true
  );
}

function isCourseHelperAdaptiveLayout() {
  return window.matchMedia('(max-width: 900px), (orientation: portrait)').matches;
}

function shouldUseCoursePlatformColumns() {
  if (popupMode) return false;
  return isCourseHelperAdaptiveLayout()
    ? window.courseHelperPlatformSplitMode !== true
    : window.courseHelperPlatformSplitMode === true;
}

function syncCourseHelperCollapseTogglePresentation() {
  if (!(columnCollapseToggle instanceof HTMLButtonElement)) return;
  const focused = window.courseHelperPlatformSplitMode === true;
  const adaptive = isCourseHelperAdaptiveLayout();
  const swapped = arePageColumnsSwapped();
  const action = focused ? (adaptive ? '展开上方' : swapped ? '收起左栏' : '收起右栏') : (adaptive ? '收起上方' : swapped ? '展开左栏' : '展开右栏');
  columnCollapseToggle.textContent = focused ? (adaptive ? '▼' : swapped ? '◀' : '▶') : (adaptive ? '▲' : swapped ? '▶' : '◀');
  columnCollapseToggle.title = action;
  columnCollapseToggle.setAttribute('aria-label', action);
  columnCollapseToggle.setAttribute('aria-expanded', focused ? 'false' : 'true');
  if (columnResizer instanceof HTMLElement) {
    columnResizer.title = adaptive ? '拖动调整上下栏高度' : '拖动调整课程助手宽度';
  }
}

function getCourseCardPlatform(card) {
  if (!(card instanceof HTMLElement)) return '';
  const explicit = String(card.dataset.platform || '').trim().toLowerCase();
  if (COURSE_PLATFORM_COLUMNS.some((item) => item.id === explicit)) return explicit;
  const courseId = String(card.dataset.courseId || card.id || '').replace(/^course-/, '').toLowerCase();
  if (courseId.startsWith('ykt-') || card.classList.contains('ykt-standalone-card')) return 'ykt';
  if (courseId.startsWith('mrjzy-') || card.classList.contains('mrjzy-standalone-card')) return 'mrjzy';
  if (courseId.startsWith('jlgj-') || card.classList.contains('jlgj-standalone-card')) return 'jlgj';
  if (courseId.startsWith('mooc-') || card.classList.contains('mooc-standalone-card')) return 'mooc';
  if (courseId.startsWith('xuetangx-') || card.classList.contains('xuetangx-standalone-card')) return 'xuetangx';
  if (courseId.startsWith('citel-') || card.classList.contains('citel-standalone-card')) return 'citel';
  if (courseId.startsWith('phyvlab-') || card.classList.contains('phyvlab-standalone-card')) return 'phyvlab';
  return 've';
}

function unwrapCoursePlatformColumns() {
  if (!courseListDiv) return;
  coursePlatformColumnDragCleanup?.();
  const columns = [...courseListDiv.querySelectorAll(':scope > .platform-course-column')];
  columns.forEach((column) => {
    column.querySelectorAll(':scope > .platform-course-column-body > .file-item[data-course-rankable="1"]').forEach((card) => {
      courseListDiv.appendChild(card);
    });
    column.remove();
  });
  courseListDiv.querySelectorAll(':scope > .platform-column-resizer').forEach((resizer) => resizer.remove());
  courseListDiv.classList.remove('platform-split-grid');
  courseListDiv.style.removeProperty('grid-template-columns');
  syncCourseHelperEvenWidthsButton();
}

function normalizeCourseHelperPlatformColumnWeights(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(COURSE_PLATFORM_COLUMNS.map(({ id }) => {
    const value = Number(source[id]);
    return [id, Number.isFinite(value) && value > 0 ? value : 1];
  }));
}

function readCourseHelperPlatformColumnWeightsFromLocalStorage() {
  try {
    const raw = localStorage.getItem(COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveCourseHelperPlatformColumnWeightsToLocalStorage(weights) {
  try {
    localStorage.setItem(
      COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY,
      JSON.stringify(normalizeCourseHelperPlatformColumnWeights(weights))
    );
  } catch {
    // Keep the in-memory layout when local storage is unavailable.
  }
}

function getActiveCourseHelperPlatformIds() {
  if (!courseListDiv) return [];
  return [...courseListDiv.querySelectorAll(':scope > .platform-course-column')]
    .map((column) => String(column.dataset.platform || ''))
    .filter(Boolean);
}

function syncCourseHelperEvenWidthsButton() {
  if (!(courseHelperEvenWidthsButton instanceof HTMLButtonElement)) return;
  const activeIds = getActiveCourseHelperPlatformIds();
  const weights = normalizeCourseHelperPlatformColumnWeights(window.courseHelperPlatformColumnWeights);
  const activeWeights = activeIds.map((id) => Number(weights[id] || 1));
  const uneven = activeWeights.length > 1
    && Math.max(...activeWeights) - Math.min(...activeWeights) > 0.01;
  courseHelperEvenWidthsButton.hidden = popupMode
    || !shouldUseCoursePlatformColumns()
    || !uneven;
}

function notifyCourseHelperLayoutChanged() {
  window.dispatchEvent(new CustomEvent('bjtu-course-helper-layout-changed'));
}

function applyCourseHelperPlatformColumnWeights() {
  if (!courseListDiv) return;
  const weights = normalizeCourseHelperPlatformColumnWeights(window.courseHelperPlatformColumnWeights);
  courseListDiv.querySelectorAll(':scope > .platform-course-column').forEach((column) => {
    const platform = String(column.dataset.platform || '');
    column.style.flex = `${weights[platform] || 1} 1 0px`;
  });
  syncCourseHelperEvenWidthsButton();
  notifyCourseHelperLayoutChanged();
}

async function persistCourseHelperPlatformColumnWeights() {
  if (!courseListDiv || popupMode) return;
  const columns = [...courseListDiv.querySelectorAll(':scope > .platform-course-column')];
  const next = { ...normalizeCourseHelperPlatformColumnWeights(window.courseHelperPlatformColumnWeights) };
  const activeWidths = columns.map((column) => column.getBoundingClientRect().width).filter((value) => Number.isFinite(value) && value > 0);
  const averageWidth = activeWidths.length
    ? activeWidths.reduce((sum, value) => sum + value, 0) / activeWidths.length
    : 1;
  columns.forEach((column) => {
    const platform = String(column.dataset.platform || '');
    const weight = column.getBoundingClientRect().width;
    if (platform && Number.isFinite(weight) && weight > 0) next[platform] = weight / averageWidth;
  });
  window.courseHelperPlatformColumnWeights = next;
  applyCourseHelperPlatformColumnWeights();
  saveCourseHelperPlatformColumnWeightsToLocalStorage(next);
}

function bindPlatformColumnResizer(resizer) {
  if (!(resizer instanceof HTMLElement) || resizer.dataset.bound === '1') return;
  resizer.dataset.bound = '1';
  resizer.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || popupMode || !shouldUseCoursePlatformColumns()) return;
    const leftPlatform = String(resizer.dataset.leftPlatform || '');
    const rightPlatform = String(resizer.dataset.rightPlatform || '');
    const leftColumn = courseListDiv.querySelector(`:scope > .platform-course-column[data-platform="${leftPlatform}"]`);
    const rightColumn = courseListDiv.querySelector(`:scope > .platform-course-column[data-platform="${rightPlatform}"]`);
    if (!(leftColumn instanceof HTMLElement) || !(rightColumn instanceof HTMLElement)) return;

    event.preventDefault();
    coursePlatformColumnDragCleanup?.();
    const allColumns = [...courseListDiv.querySelectorAll(':scope > .platform-course-column')];
    const columnWidths = new Map(allColumns.map((column) => [column, column.getBoundingClientRect().width]));
    allColumns.forEach((column) => {
      const width = Math.max(1, Number(columnWidths.get(column) || 0));
      column.style.flex = `0 0 ${width}px`;
    });
    const leftRect = leftColumn.getBoundingClientRect();
    const leftStart = Number(columnWidths.get(leftColumn) || leftRect.width);
    const rightStart = Number(columnWidths.get(rightColumn) || rightColumn.getBoundingClientRect().width);
    const pairWidth = leftStart + rightStart;
    const pairLeft = leftRect.left;
    const resizerCenterOffset = resizer.getBoundingClientRect().width / 2;
    const minWidth = Math.min(COURSE_HELPER_PLATFORM_COLUMN_MIN_WIDTH, Math.max(80, pairWidth / 2));
    resizer.classList.add('dragging');
    document.body.classList.add('platform-column-resizing');

    const onMove = (moveEvent) => {
      const pointerWidth = moveEvent.clientX - pairLeft - resizerCenterOffset;
      const nextLeft = Math.max(minWidth, Math.min(pairWidth - minWidth, pointerWidth));
      leftColumn.style.flex = `0 0 ${nextLeft}px`;
      rightColumn.style.flex = `0 0 ${pairWidth - nextLeft}px`;
      notifyCourseHelperLayoutChanged();
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      resizer.classList.remove('dragging');
      document.body.classList.remove('platform-column-resizing');
      coursePlatformColumnDragCleanup = null;
      void persistCourseHelperPlatformColumnWeights();
    };
    coursePlatformColumnDragCleanup = onUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
}

let coursePlatformScrollPreserving = false;

function captureCoursePlatformScroll() {
  if (!courseListDiv || !document.body.classList.contains('course-helper-focus')
      || !document.body.classList.contains('course-platform-independent-scroll')) return null;
  return new Map([...courseListDiv.querySelectorAll(':scope > .platform-course-column')].map((column) => [
    column.dataset.platform, { top: column.scrollTop, left: column.scrollLeft }
  ]));
}

function restoreCoursePlatformScroll(positions) {
  if (!positions) return;
  courseListDiv.querySelectorAll(':scope > .platform-course-column').forEach((column) => {
    const position = positions.get(column.dataset.platform);
    if (!position) return;
    column.scrollTop = position.top;
    column.scrollLeft = position.left;
  });
}

function preserveCoursePlatformScroll(render) {
  if (coursePlatformScrollPreserving || coursePlatformOrganizing) return render();
  const positions = captureCoursePlatformScroll();
  if (!positions) return render();
  coursePlatformScrollPreserving = true;
  try {
    return render();
  } finally {
    try {
      organizeCourseCardsByPlatform();
      restoreCoursePlatformScroll(positions);
    } finally {
      coursePlatformScrollPreserving = false;
    }
  }
}

function organizeCourseCardsByPlatform() {
  if (!courseListDiv || coursePlatformOrganizing || coursePlatformColumnDragCleanup) return;
  if (shouldSuspendCourseHelperLayoutWork()) {
    courseHelperLayoutWorkPending = true;
    return;
  }
  const scrollPositions = captureCoursePlatformScroll();
  coursePlatformOrganizing = true;
  try {
    const cards = [...courseListDiv.querySelectorAll('.file-item[data-course-rankable="1"]')];
    const cardPlatforms = new Set(cards.map(getCourseCardPlatform).filter(Boolean));
    const desired = getOrderedCoursePlatformColumns().filter(({ id }) => isPlatformEnabled(id) || cardPlatforms.has(id));
    if (!shouldUseCoursePlatformColumns()) {
      unwrapCoursePlatformColumns();
      return;
    }

    const desiredIds = new Set(desired.map(({ id }) => id));
    let structureChanged = false;

    courseListDiv.querySelectorAll(':scope > .platform-course-column').forEach((column) => {
      if (!desiredIds.has(String(column.dataset.platform || ''))) {
        column.remove();
        structureChanged = true;
      }
    });
    const desiredPairs = new Set(desired.slice(1).map(({ id }, index) => `${desired[index].id}|${id}`));
    const retainedPairs = new Set();
    courseListDiv.querySelectorAll(':scope > .platform-column-resizer').forEach((resizer) => {
      const pair = `${String(resizer.dataset.leftPlatform || '')}|${String(resizer.dataset.rightPlatform || '')}`;
      if (!desiredPairs.has(pair) || retainedPairs.has(pair)) {
        resizer.remove();
        structureChanged = true;
      } else {
        retainedPairs.add(pair);
      }
    });

    const columns = new Map();
    desired.forEach(({ id }) => {
      let column = courseListDiv.querySelector(`:scope > .platform-course-column[data-platform="${id}"]`);
      if (!(column instanceof HTMLElement)) {
        column = document.createElement('section');
        column.className = 'platform-course-column';
        column.dataset.platform = id;
        column.innerHTML = '<div class="platform-course-column-body"></div><div class="platform-course-column-empty"></div>';
        courseListDiv.appendChild(column);
        structureChanged = true;
      }
      columns.set(id, column);
    });

    const orderedLayoutNodes = [];
    desired.forEach(({ id }, index) => {
      if (index > 0) {
        const leftPlatform = desired[index - 1].id;
        let resizer = courseListDiv.querySelector(`:scope > .platform-column-resizer[data-left-platform="${leftPlatform}"][data-right-platform="${id}"]`);
        if (!(resizer instanceof HTMLElement)) {
          resizer = document.createElement('div');
          resizer.className = 'platform-column-resizer';
          resizer.dataset.leftPlatform = leftPlatform;
          resizer.dataset.rightPlatform = id;
          resizer.title = '拖动调整平台列宽';
          bindPlatformColumnResizer(resizer);
          structureChanged = true;
        }
        orderedLayoutNodes.push(resizer);
      }
      orderedLayoutNodes.push(columns.get(id));
    });
    const currentLayoutNodes = [...courseListDiv.children].filter((node) => (
      node.classList.contains('platform-course-column') || node.classList.contains('platform-column-resizer')
    ));
    const layoutOrderMatches = currentLayoutNodes.length === orderedLayoutNodes.length
      && currentLayoutNodes.every((node, index) => node === orderedLayoutNodes[index]);
    if (!layoutOrderMatches) {
      orderedLayoutNodes.forEach((node) => courseListDiv.appendChild(node));
      structureChanged = true;
    }

    cards.forEach((card) => {
      const platform = getCourseCardPlatform(card);
      card.dataset.platform = platform;
      const body = columns.get(platform)?.querySelector('.platform-course-column-body');
      if (body instanceof HTMLElement && card.parentElement !== body) {
        body.appendChild(card);
        structureChanged = true;
      }
    });

    desired.forEach(({ id }) => {
      const column = columns.get(id);
      const body = column?.querySelector('.platform-course-column-body');
      const empty = column?.querySelector('.platform-course-column-empty');
      if (!(body instanceof HTMLElement) || !(empty instanceof HTMLElement)) return;
      const hasCards = !!body.querySelector('.file-item[data-course-rankable="1"]');
      const state = String(window.platformLoginState?.[id] || 'checking');
      const label = COURSE_PLATFORM_COLUMNS.find((item) => item.id === id)?.label || '';
      const emptyText = state === 'checking'
        ? `${label}正在加载课程…`
        : (state === 'offline' ? `${label}未登录` : `${label}暂无课程`);
      const emptyViewKey = `${state}:${emptyText}`;
      if (empty.dataset.viewKey !== emptyViewKey) {
        empty.dataset.viewKey = emptyViewKey;
        empty.replaceChildren(document.createTextNode(emptyText));
        if (state === 'checking') {
          const spinner = document.createElement('span');
          spinner.className = 'spinner';
          spinner.setAttribute('aria-hidden', 'true');
          spinner.style.animationDelay = `-${Date.now() % 1000}ms`;
          empty.appendChild(spinner);
        }
      }
      const emptyDisplay = hasCards ? 'none' : '';
      if (empty.style.display !== emptyDisplay) empty.style.display = emptyDisplay;
    });

    courseListDiv.classList.add('platform-split-grid');
    applyCourseHelperPlatformColumnWeights();
    if (structureChanged) sortCourseCards();
  } finally {
    restoreCoursePlatformScroll(scrollPositions);
    coursePlatformOrganizing = false;
    updateCourseListEmptyPlaceholder();
  }
}

function scheduleCourseCardsByPlatform() {
  if (shouldSuspendCourseHelperLayoutWork()) {
    courseHelperLayoutWorkPending = true;
    return;
  }
  if (coursePlatformOrganizeFrame) return;
  coursePlatformOrganizeFrame = requestAnimationFrame(() => {
    coursePlatformOrganizeFrame = 0;
    organizeCourseCardsByPlatform();
  });
}

function refreshCourseHelperLayoutMode() {
  if (shouldSuspendCourseHelperLayoutWork()) {
    courseHelperLayoutWorkPending = true;
    return;
  }
  rematchExternalByVeCourses();
  rerenderAllHomeworkAreas();
  renderEnabledExternalStandaloneCourses();
  scheduleCourseCardsByPlatform();
  setTimeout(() => {
    sortCourseCardsWithGuard();
    scheduleCourseCardsByPlatform();
  }, 0);
}

// Sort the original cards using flex order. Keeping their DOM ancestry preserves
// platform event delegation, attachment controls, submission forms and previews.
let defaultTimeline = false;
function setupHomeworkTimeline() {
  const title = document.getElementById('course-view-toggle');
  if (!title || !courseListDiv) return () => {};
  const expanded = new Set();
  const controls = new Map();
  const transitions = new Map();
  function restore(kind) {
    const entry = transitions.get(kind);
    if (!entry) return;
    transitions.delete(kind);
    const {group, slots} = entry;
    group.__heightMotion?.cancel();
    group.__scrollListMotion?.reset();
    group.__topDownListFade?.reset();
    for (const [card, slot] of slots) {
      card.toggleAttribute('data-timeline-hidden', !expanded.has(kind));
      slot.replaceWith(card);
    }
    group.remove();
  }
  function toggleGroup(kind) {
    const open = !expanded.has(kind);
    if (open) expanded.add(kind); else expanded.delete(kind);
    let entry = transitions.get(kind);
    if (!entry) {
      const items = update()[kind];
      if (!items.length) return;
      // Only the transition needs a common box. Restore the original nodes
      // (including their listeners) to their courses when it finishes.
      const group = document.createElement('div');
      group.className = 'homework-group timeline-group';
      group.classList.toggle('is-hidden', open);
      group.style.order = items[0].card.style.getPropertyValue('--timeline-order');
      const slots = new Map();
      for (const {card} of items) {
        const slot = document.createComment('timeline');
        slots.set(card,slot);
        card.replaceWith(slot);
        card.removeAttribute('data-timeline-hidden');
        group.append(card);
      }
      courseListDiv.append(group);
      entry = {group, slots};
      transitions.set(kind, entry);
    } else {
      update();
    }
    const animation = animateHomeworkGroupVisibility(entry.group, open);
    entry.animation = animation;
    void animation.then(() => {
      if (transitions.get(kind) !== entry || entry.animation !== animation) return;
      restore(kind);
      update();
    });
  }
  let frame = 0;
  function update() {
    frame = 0;
    if (!courseListDiv.classList.contains('timeline') || window.courseHelperPlatformSplitMode) return;
    const deferred = {overdue:0, done:0};
    for (const btn of courseListDiv.querySelectorAll('[data-homework-toggle-kind]')) {
      const kind = btn.dataset.homeworkToggleKind;
      if (!btn.closest('.homework-area')?.querySelector('.homework-group--' + kind)) {
        if (expanded.has(kind) && !transitions.has(kind)) renderHomeworkList(btn.dataset.courseId, {groupOnly:kind});
        else deferred[kind] += Number(btn.dataset.count) || 0;
      }
    }
    const buckets = {overdue:[], pending:[], done:[]};
    for (const area of courseListDiv.querySelectorAll('.homework-area')) {
      const course = area.closest('[data-course-rankable]');
      if (!course) continue;
      const source = course.querySelector('.course-card-title a[href]');
      const platform = getCourseCardPlatform(course);
      const key = 'platform' + platform[0].toUpperCase() + platform.slice(1);
      for (const card of area.querySelectorAll('.hw-card-item[data-homework-deadline]')) {
        for (let parent = card.parentElement; parent && parent !== courseListDiv; parent = parent.parentElement) {
          parent.classList.add('timeline-path');
          if (parent.getAttribute('aria-hidden') === 'true') {
            parent.removeAttribute('aria-hidden');
            parent.dataset.timelineRestore = '1';
          }
        }
        const kind = card.dataset.homeworkDone === '1' ? 'done'
          : card.dataset.homeworkOverdue === '1' ? 'overdue' : 'pending';
        const heading = card.querySelector('[data-homework-title]');
        if (source && heading && !heading.querySelector('.timeline-course')) {
          const prefix = document.createElement('span');
          prefix.className = 'timeline-course';
          const link = source.cloneNode(false);
          link.textContent = source.textContent.trim();
          link.style.color = `var(--bjtu-color-${key},${globalThis.BjtuColors.defaults[key]})`;
          prefix.append(link);
          heading.prepend(prefix);
        }
        card.toggleAttribute('data-timeline-hidden', kind !== 'pending' && !expanded.has(kind));
        buckets[kind].push({card, time:parseDeadlineToTs(card.dataset.homeworkDeadline) || Infinity});
      }
    }
    let order = 1;
    for (const [kind, items] of Object.entries(buckets)) {
      if (kind !== 'pending') {
        let btn = controls.get(kind);
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn homework-toggle-btn timeline-toggle';
          btn.innerHTML = '<span class="homework-toggle-label"></span><span class="homework-toggle-arrow" aria-hidden="true"></span>';
          btn.onclick = () => toggleGroup(kind);
          controls.set(kind, btn);
        }
        const count = items.length + deferred[kind] + (transitions.get(kind)?.slots.size || 0);
        if (!count) { btn.remove(); continue; }
        if (!btn.isConnected) courseListDiv.append(btn);
        const open = expanded.has(kind);
        const label = (open ? '收起' : '查看') + (kind === 'done' ? '已交' : '逾期') + '作业 (' + count + ')';
        if (btn.firstChild.textContent !== label) btn.firstChild.textContent = label;
        btn.classList.toggle('homework-toggle-btn--up', open);
        btn.classList.toggle('is-expanded', open);
        btn.setAttribute('aria-expanded', String(open));
        btn.style.order = order++;
        const running = transitions.get(kind);
        if (running) running.group.style.order = order++;
      }
      items.sort((a,b) => a.time - b.time);
      for (const {card} of items) card.style.setProperty('--timeline-order', order++);
    }
    return buckets;
  }
  const observer = new MutationObserver(records => {
    if (!frame && records.some(record => [...record.addedNodes,...record.removedNodes].some(n =>
      n.nodeType === 1 && (n.matches('.hw-card-item,.homework-toggle-row') || n.querySelector('.hw-card-item,.homework-toggle-row'))))) {
      frame = requestAnimationFrame(() => update());
    }
  });
  function toggle({ persist = false } = {}) {
    if (window.courseHelperPlatformSplitMode) return;
    const enabled = courseListDiv.classList.toggle('timeline');
    if (persist) {
      defaultTimeline = enabled;
      void chrome.storage.local.set({ courseHelperCollapsedView: enabled ? 'timeline' : 'courses' }).catch(() => {});
    }
    if (enabled) title.classList.remove('timeline-hint');
    title.setAttribute('aria-pressed', String(enabled));
    title.title = enabled ? '恢复按课程显示' : '切换到作业时间线';
    if (enabled) {
      update();
      observer.observe(courseListDiv, {childList:true,subtree:true});
    } else {
      observer.disconnect();
      for (const kind of transitions.keys()) restore(kind);
      for (const prefix of courseListDiv.querySelectorAll('.timeline-course')) prefix.remove();
      for (const el of courseListDiv.querySelectorAll('[data-timeline-restore]')) {
        el.setAttribute('aria-hidden','true');
        delete el.dataset.timelineRestore;
      }
      expanded.clear();
      for (const btn of controls.values()) btn.remove();
    }
  }
  title.addEventListener('click', () => toggle({ persist: true }));
  title.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle({ persist: true }); }
  });
  return enabled => {
    if (courseListDiv.classList.contains('timeline') !== enabled) toggle();
  };
}
const setHomeworkTimeline = setupHomeworkTimeline();

function setCourseHelperFocusMode(enabled, { immediate = false } = {}) {
  const next = !popupMode && enabled === true;
  if (next) setHomeworkTimeline(false);
  else if (!window.courseHelperPlatformSplitMode) setHomeworkTimeline(defaultTimeline);
  if (window.courseHelperPlatformSplitMode === next) return;
  if (immediate) {
    window.courseHelperPlatformSplitMode = next;
    document.body.classList.toggle('course-helper-focus', next);
    if (!next) setHomeworkTimeline(defaultTimeline);
    syncCourseHelperCollapseTogglePresentation();
    syncCourseHelperEvenWidthsButton();
    window.applyRightColumnResponsiveWidth?.();
    window.syncRightColumnResizer?.();
    return;
  }
  if (courseHelperLayoutTransitionTimer) clearTimeout(courseHelperLayoutTransitionTimer);
  courseHelperLayoutTransitioning = true;
  courseHelperLayoutWorkPending = false;
  suspendPendingCourseHelperLayoutWork();
  syncCourseHelperLayoutProcessingPlaceholder();
  window.courseHelperPlatformSplitMode = next;
  syncCourseHelperCollapseTogglePresentation();
  syncCourseHelperEvenWidthsButton();

  if (!next) {
    const deferMergedCourseList = window.showCourseListDuringLayoutTransition !== true;
    // When the list remains visible, merge before the width animation to avoid a
    // late visible reflow. When it is masked, defer all merging work until the
    // left-column animation has completed.
    if (!deferMergedCourseList) {
      if (!shouldUseCoursePlatformColumns()) unwrapCoursePlatformColumns();
      refreshCourseHelperLayoutMode();
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (window.courseHelperPlatformSplitMode) return;
      window.applyRightColumnResponsiveWidth?.();
      document.body.classList.remove('course-helper-focus');
      setHomeworkTimeline(defaultTimeline);
      window.trackRightColumnResizer?.();
      courseHelperLayoutTransitionTimer = setTimeout(() => {
        courseHelperLayoutTransitionTimer = 0;
        if (window.courseHelperPlatformSplitMode) return;
        if (deferMergedCourseList) {
          courseHelperLayoutTransitioning = false;
          if (!shouldUseCoursePlatformColumns()) unwrapCoursePlatformColumns();
          refreshCourseHelperLayoutMode();
          sortCourseCardsWithGuard();
        } else {
          courseHelperLayoutTransitioning = false;
        }
        courseHelperLayoutWorkPending = false;
        revealCourseHelperAfterSettledLayout();
      }, COURSE_HELPER_LAYOUT_TRANSITION_MS);
    }));
    return;
  }

  document.body.classList.add('course-helper-focus');
  window.trackRightColumnResizer?.();
  courseHelperLayoutTransitionTimer = setTimeout(() => {
    courseHelperLayoutTransitionTimer = 0;
    if (window.courseHelperPlatformSplitMode !== next) return;
    courseHelperLayoutTransitioning = false;
    refreshCourseHelperLayoutMode();
    if (courseHelperLayoutWorkPending) {
      courseHelperLayoutWorkPending = false;
      sortCourseCardsWithGuard();
      scheduleCourseCardsByPlatform();
    }
    revealCourseHelperAfterSettledLayout();
  }, COURSE_HELPER_LAYOUT_TRANSITION_MS);
}

async function loadCourseHelperLayoutSettings() {
  if (popupMode) return;
  const stored = await chrome.storage.local.get([
    COURSE_HELPER_EXPANDED_DEFAULT_KEY,
    'swapPageColumns',
    'courseHelperIndependentPlatformScroll',
    'courseHelperCollapsedView',
    FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY,
    STICKY_COURSE_HEADER_KEY,
    COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY,
    SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION_KEY
  ]).catch(() => ({}));
  const locallyStoredWeights = readCourseHelperPlatformColumnWeightsFromLocalStorage();
  const legacyWeights = stored[COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY];
  window.courseHelperPlatformColumnWeights = normalizeCourseHelperPlatformColumnWeights(
    locallyStoredWeights || legacyWeights
  );
  if (!locallyStoredWeights && legacyWeights && typeof legacyWeights === 'object') {
    saveCourseHelperPlatformColumnWeightsToLocalStorage(window.courseHelperPlatformColumnWeights);
  }
  if (legacyWeights !== undefined) {
    await chrome.storage.local.remove(COURSE_HELPER_PLATFORM_COLUMN_WEIGHTS_KEY).catch(() => {});
  }
  window.showCourseListDuringLayoutTransition = stored[SHOW_COURSE_LIST_DURING_LAYOUT_TRANSITION_KEY] === true;
  applyPageColumnsSwapped(stored.swapPageColumns);
  document.body.classList.toggle('course-platform-independent-scroll', stored.courseHelperIndependentPlatformScroll !== false);
  applyFullscreenHeaderLayout(
    stored[FULLSCREEN_TOP_BAR_FULL_WIDTH_KEY] === true,
    stored[STICKY_COURSE_HEADER_KEY] !== false
  );
  defaultTimeline = stored.courseHelperCollapsedView === 'timeline';
  setCourseHelperFocusMode(stored[COURSE_HELPER_EXPANDED_DEFAULT_KEY] === true, { immediate: true });
}

function setupRightColumnResizer() {
  if (!layoutContainer || !leftColumn || !rightColumn || !columnResizer) return;
  const LANDSCAPE_RATIO_STORAGE_KEY = 'courseHelperSplitRatio';
  const PORTRAIT_RATIO_STORAGE_KEY = 'courseHelperPortraitSplitRatio';
  const DEFAULT_RATIO = 0.5;
  const MIN_RATIO = 0.1;
  const MAX_RATIO = 0.9;
  const MIN_COLUMN_WIDTH = 300;

  const isAdaptiveLayout = isCourseHelperAdaptiveLayout;

  const getSavedRatio = (key) => {
    try {
      const value = Number(localStorage.getItem(key));
      if (Number.isFinite(value) && value > 0 && value < 1) {
        return Math.max(MIN_RATIO, Math.min(MAX_RATIO, value));
      }
    } catch {
      // ignore
    }
    return DEFAULT_RATIO;
  };

  let activeLandscapeRatio = getSavedRatio(LANDSCAPE_RATIO_STORAGE_KEY);
  let activePortraitRatio = getSavedRatio(PORTRAIT_RATIO_STORAGE_KEY);

  const applyPortraitRatio = (ratio) => {
    const normalized = Math.max(
      MIN_RATIO,
      Math.min(MAX_RATIO, Number(ratio) || DEFAULT_RATIO)
    );
    const gap = Number.parseFloat(getComputedStyle(layoutContainer).getPropertyValue('--course-helper-split-gap')) || 0;
    layoutContainer.style.setProperty(
      '--course-helper-portrait-split-basis',
      `calc(${normalized * 100}% - ${gap * normalized}px)`
    );
  };

  const getPortraitDragMetrics = () => {
    const rect = layoutContainer.getBoundingClientRect();
    const gap = Number.parseFloat(getComputedStyle(layoutContainer).rowGap || getComputedStyle(layoutContainer).gap) || 0;
    const available = Math.max(0, rect.height - gap);
    const resizerLineCenter = 6;
    return { rect, available, gap, resizerLineCenter };
  };

  const applyLandscapeRatio = () => {
    const gap = Number.parseFloat(getComputedStyle(layoutContainer).getPropertyValue('--course-helper-split-gap')) || 0;
    const available = Math.max(1, layoutContainer.clientWidth - gap);
    const minimumRatio = Math.min(0.5, MIN_COLUMN_WIDTH / available);
    const leftRatio = Math.max(minimumRatio, Math.min(1 - minimumRatio, activeLandscapeRatio));
    const rightRatio = 1 - leftRatio;
    rightColumn.style.width = `calc(${rightRatio * 100}% - ${gap * rightRatio}px)`;
  };

  const applyResponsiveWidth = () => {
    if (isAdaptiveLayout()) {
      rightColumn.style.width = '';
      rightColumn.style.minWidth = '0';
      applyPortraitRatio(activePortraitRatio);
      return;
    }
    layoutContainer.style.removeProperty('--course-helper-portrait-split-basis');
    if (window.courseHelperPlatformSplitMode) {
      return;
    }
    rightColumn.style.minWidth = '';
    applyLandscapeRatio();
  };

  const syncResizerGeometry = () => {
    if (isAdaptiveLayout()) {
      columnResizer.style.display = 'block';
      columnResizer.style.removeProperty('left');
      columnResizer.style.removeProperty('top');
      columnResizer.style.removeProperty('width');
      columnResizer.style.removeProperty('height');
      return;
    }
    columnResizer.style.display = 'block';
    const rect = rightColumn.getBoundingClientRect();
    columnResizer.style.left = `${Math.round(arePageColumnsSwapped() ? rect.right : rect.left)}px`;
    columnResizer.style.top = `${Math.round(rect.top)}px`;
    columnResizer.style.height = `${Math.max(0, Math.round(rect.height))}px`;
  };

  let resizerSyncFrame = 0;
  let resizerSyncEndTimer = 0;
  let resizerTrackingFrame = 0;
  const scheduleResizerSync = () => {
    if (!resizerSyncFrame) {
      resizerSyncFrame = requestAnimationFrame(() => {
        resizerSyncFrame = 0;
        syncResizerGeometry();
      });
    }
    if (resizerSyncEndTimer) clearTimeout(resizerSyncEndTimer);
    resizerSyncEndTimer = setTimeout(() => {
      resizerSyncEndTimer = 0;
      syncResizerGeometry();
    }, COURSE_HELPER_LAYOUT_TRANSITION_MS + 30);
  };
  window.syncRightColumnResizer = scheduleResizerSync;
  window.trackRightColumnResizer = () => {
    if (resizerTrackingFrame) cancelAnimationFrame(resizerTrackingFrame);
    const until = performance.now() + COURSE_HELPER_LAYOUT_TRANSITION_MS + 50;
    const track = (now) => {
      syncResizerGeometry();
      resizerTrackingFrame = now < until ? requestAnimationFrame(track) : 0;
    };
    resizerTrackingFrame = requestAnimationFrame(track);
  };
  window.applyRightColumnResponsiveWidth = applyResponsiveWidth;

  applyResponsiveWidth();
  syncCourseHelperCollapseTogglePresentation();
  scheduleResizerSync();

  let dragging = false;
  let dragAxis = '';

  const onMove = (e) => {
    if (!dragging || !rightColumn) return;
    if (dragAxis === 'row') {
      const { rect, available, gap, resizerLineCenter } = getPortraitDragMetrics();
      if (available <= 0) return;
      const pointerTop = Number(e.clientY || 0) - rect.top - gap - resizerLineCenter;
      const topPane = Math.max(
        available * MIN_RATIO,
        Math.min(available * MAX_RATIO, pointerTop)
      );
      activePortraitRatio = topPane / available;
      applyPortraitRatio(activePortraitRatio);
      return;
    }
    const rect = layoutContainer.getBoundingClientRect();
    const gap = Number.parseFloat(getComputedStyle(layoutContainer).columnGap || getComputedStyle(layoutContainer).gap) || 0;
    const available = rect.width - gap;
    if (available <= 0) return;
    const minimumRatio = Math.max(MIN_RATIO, Math.min(0.5, MIN_COLUMN_WIDTH / available));
    const filePaneWidth = arePageColumnsSwapped() ? rect.right - e.clientX - gap / 2 : e.clientX - rect.left - gap / 2;
    activeLandscapeRatio = Math.max(minimumRatio, Math.min(1 - minimumRatio, filePaneWidth / available));
    applyLandscapeRatio();
    scheduleResizerSync();
    notifyCourseHelperLayoutChanged();
  };

  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    const completedAxis = dragAxis;
    dragAxis = '';
    rightColumn.classList.remove('dragging');
    document.body.classList.remove('column-resizing');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    try {
      if (completedAxis === 'row') {
        if (Number.isFinite(activePortraitRatio) && activePortraitRatio > 0 && activePortraitRatio < 1) {
          localStorage.setItem(PORTRAIT_RATIO_STORAGE_KEY, String(activePortraitRatio));
        }
      } else {
        localStorage.setItem(LANDSCAPE_RATIO_STORAGE_KEY, String(activeLandscapeRatio));
      }
    } catch {
      // ignore
    }
  };

  columnResizer.addEventListener('mousedown', (e) => {
    if (popupMode || window.courseHelperPlatformSplitMode || e.target === columnCollapseToggle) return;
    e.preventDefault();
    dragging = true;
    dragAxis = isAdaptiveLayout() ? 'row' : 'column';
    rightColumn.classList.add('dragging');
    document.body.classList.add('column-resizing');
    document.body.style.cursor = dragAxis === 'row' ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  if (columnCollapseToggle instanceof HTMLButtonElement) {
    columnCollapseToggle.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    columnCollapseToggle.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setCourseHelperFocusMode(!window.courseHelperPlatformSplitMode);
    });
  }

  if (courseHelperEvenWidthsButton instanceof HTMLButtonElement) {
    courseHelperEvenWidthsButton.addEventListener('click', () => {
      window.courseHelperPlatformColumnWeights = Object.fromEntries(
        COURSE_PLATFORM_COLUMNS.map(({ id }) => [id, 1])
      );
      applyCourseHelperPlatformColumnWeights();
      saveCourseHelperPlatformColumnWeightsToLocalStorage(window.courseHelperPlatformColumnWeights);
    });
  }

  let previousAdaptiveLayout = isAdaptiveLayout();
  window.addEventListener('resize', () => {
    if (dragging && (isAdaptiveLayout() ? 'row' : 'column') !== dragAxis) {
      onUp();
    }
    syncCourseHelperCollapseTogglePresentation();
    applyResponsiveWidth();
    scheduleResizerSync();
    const adaptiveLayout = isAdaptiveLayout();
    if (adaptiveLayout !== previousAdaptiveLayout) {
      previousAdaptiveLayout = adaptiveLayout;
      refreshCourseHelperLayoutMode();
    } else {
      scheduleCourseCardsByPlatform();
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.key === LANDSCAPE_RATIO_STORAGE_KEY && !(dragging && dragAxis === 'column')) {
      activeLandscapeRatio = getSavedRatio(LANDSCAPE_RATIO_STORAGE_KEY);
    } else if (event.key === PORTRAIT_RATIO_STORAGE_KEY && !(dragging && dragAxis === 'row')) {
      activePortraitRatio = getSavedRatio(PORTRAIT_RATIO_STORAGE_KEY);
    } else {
      return;
    }
    applyResponsiveWidth();
    scheduleResizerSync();
  });

  window.addEventListener('scroll', scheduleResizerSync, true);
  if (typeof ResizeObserver !== 'undefined') {
    const widths = new WeakMap();
    let detailMeasurementFrame = 0;
    const ro = new ResizeObserver(entries => {
      scheduleResizerSync();
      let widthChanged = false;
      for (const entry of entries) {
        const previous = widths.get(entry.target);
        widths.set(entry.target, entry.contentRect.width);
        widthChanged ||= previous === undefined || Math.abs(previous - entry.contentRect.width) > 0.5;
      }
      if (!widthChanged || detailMeasurementFrame) return;
      detailMeasurementFrame = requestAnimationFrame(() => {
        detailMeasurementFrame = 0;
        if (courseListDiv) applyExpandableAutoToggle(courseListDiv);
      });
    });
    ro.observe(rightColumn);
    if (courseListDiv) ro.observe(courseListDiv);
  }
  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver((mutations) => {
      const courseListChanged = mutations.some((mutation) => (
        mutation.target === courseListDiv || mutation.target.matches?.('.platform-course-column-body')
      ));
      if (!courseListChanged && mutations.every(mutation => mutation.type === 'childList')) return;
      if (courseListChanged && shouldSuspendCourseHelperLayoutWork()) {
        courseHelperLayoutWorkPending = true;
        return;
      }
      scheduleResizerSync();
      if (courseListChanged && shouldUseCoursePlatformColumns()) scheduleCourseCardsByPlatform();
    });
    if (courseListDiv) {
      mo.observe(courseListDiv, { childList: true, subtree: true });
    }
    if (loginModal) {
      mo.observe(loginModal, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    mo.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
  }
}

// speed aggregation
window.activeSpeeds = {}; // {speedId: bytesPerSecond}
const RECENT_SPEED_WINDOW_MS = 5000;
const totalProgressSamples = []; // [{t, loaded}]
let totalRecentSpeedBps = 0;

let lastValidUsername = '';
let pendingUsernameChange = null; // { from: string, to: string } | null
let isLoginInProgress = false;
let activeLoginFlowPromise = null;
let loginCancelRequested = false;
let loginAbortController = null;
let suppressedUsernameChangeValue = '';
const LOGIN_ACCOUNT_HISTORY_KEY = 'loginAccountHistory';
const CURRENT_XQ_CODE_KEY = 'selectedXqCode';
let currentXqOptions = []; // [{xqId,xqCode,xqName,currentFlag,beginDate,endDate}]
let currentXqCode = '';
let currentXqLoadPromise = null;
let loginAccountHistory = []; // [{userId,userName,roleName,lastLoginAt}]
let isSyncingAccountHistorySelect = false;
let highPrioritySwitchTarget = '';
let accountSwitchInterruptionArmed = false;
let usernameChangeVersion = 0;
let usernameChangeAbortController = null;

function prioritizeAccountSwitch() {
  window.courseListLoadVersion = Number(window.courseListLoadVersion || 0) + 1;
  window.resourceSpaceLoadVersion = Number(window.resourceSpaceLoadVersion || 0) + 1;
  bumpPlatformLoadVersion('ve');
  // 中止所有进行中的课件和回放获取请求
  abortAllCoursewareReplayFetches();
}

// 资源/回放请求的 AbortController 集合，用于账号/学期切换时立即中止
window.activeCoursewareAbortControllers = {}; // {courseId: AbortController}
window.activeReplayAbortControllers = {}; // {courseId: AbortController}
window.globalVeAbortController = new AbortController();

function abortAllCoursewareReplayFetches() {
  // 中止全局 AbortController，所有 VE 请求共享此信号
  if (window.globalVeAbortController) {
    try { window.globalVeAbortController.abort(); } catch { /* ignore */ }
  }
  window.globalVeAbortController = new AbortController();

  const cwControllers = window.activeCoursewareAbortControllers || {};
  Object.values(cwControllers).forEach((ctrl) => {
    try { ctrl.abort(); } catch { /* ignore */ }
  });
  window.activeCoursewareAbortControllers = {};

  const rpControllers = window.activeReplayAbortControllers || {};
  Object.values(rpControllers).forEach((ctrl) => {
    try { ctrl.abort(); } catch { /* ignore */ }
  });
  window.activeReplayAbortControllers = {};

  // 重置所有缓存中正在获取的标记
  Object.values(window.videoReplayCacheByCourseId || {}).forEach((cache) => {
    if (cache) {
      cache.linksFetching = false;
      cache.linksFetched = false;
    }
  });
  Object.values(window.coursewareCacheByCourseId || {}).forEach((cache) => {
    if (cache) {
      cache.rpLinksFetching = false;
      cache.rpLinksFetched = false;
      if (!cache.loaded) cache.loaded = false;
    }
  });

  // 清理课程级别的 loading 标记
  Object.keys(window.yktHomeworkLoadingByCourse || {}).forEach((k) => {
    window.yktHomeworkLoadingByCourse[k] = false;
  });
  window.veHomeworkPendingTypesByCourse = {};
  window.yktHomeworkPendingTypesByCourse = {};
}

function beginAccountSwitchInterruption() {
  if (accountSwitchInterruptionArmed) return false;
  accountSwitchInterruptionArmed = true;
  prioritizeAccountSwitch();
  return true;
}

function resetAccountSwitchInterruption() {
  accountSwitchInterruptionArmed = false;
}

function updateTotalSpeed() {
  let total = 0;
  Object.values(window.activeSpeeds).forEach(v => { total += v || 0; });
  if (Object.keys(window.activeSpeeds).length === 0) {
    total = 0;
  } else if (totalRecentSpeedBps > 0) {
    total = totalRecentSpeedBps;
  }
  const el = document.getElementById('total-speed');
  const waitingForResponse = activeUploads > 0 && Object.keys(window.activeSpeeds).length === 0;
  setSpeedDisplay(el, total, waitingForResponse ? '' : null);
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0秒';
  const s = Math.max(1, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}小时${m}分`;
  if (m > 0) return `${m}分${sec}秒`;
  return `${sec}秒`;
}

function pushAndCalcRecentSpeed(samples, loaded, now = Date.now(), windowMs = RECENT_SPEED_WINDOW_MS) {
  samples.push({ t: now, loaded: Number(loaded) || 0 });
  const minT = now - windowMs;
  while (samples.length > 2 && samples[0].t < minT) samples.shift();
  if (samples.length < 2) return 0;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = (last.t - first.t) / 1000;
  const db = Math.max(0, (last.loaded || 0) - (first.loaded || 0));
  if (dt <= 0 || db <= 0) return 0;
  return db / dt;
}

// -------------------- Storage helpers --------------------

async function openVeAccountPanel() {
  if (!await globalThis.__bjtuVeAppReady) throw new Error('智慧课程平台模块未就绪');
  await globalThis.BjtuModuleRegistry.loadScript('modules/ve/login-overlay.js');
  await globalThis.BjtuVeAccountPanel.open();
}

async function hasVeAutomaticLoginAccount() {
  if (!await globalThis.__bjtuVeAppReady) return false;
  const store = globalThis.BjtuAccountStore;
  const stored = await chrome.storage.local.get(['username', 'loginAccountHistory']);
  const candidates = new Set([
    usernameInput?.value, window.currentAccountLoginName, stored.username,
    ...(stored.loginAccountHistory || []).map((account) => account.loginName || account.userId)
  ].map((value) => String(value || '').trim()).filter(Boolean));
  const usable = (account) => !!(account?.password || account?.quickUsername
    || (account?.passwordMd5 && typeof md5 === 'function'
      && String(md5('Bjtu@' + account.loginName)).toLowerCase() === String(account.passwordMd5).toLowerCase()));
  for (const loginName of candidates) {
    if (usable(await store.get(loginName)) || await store.resolveDesQuickUsername(loginName)) return true;
  }
  return (await store.getCredentialAccounts()).some(usable);
}

function promptLoginIfPossible(message) {
  const defaultNeedLoginMsg = globalThis.BjtuPlatformLoginUi.loginRequiredHtml('ve');
  // An empty account opens the account panel through the login-required toast.
  if (!usernameInput.value.trim()) {
    showToast(message || defaultNeedLoginMsg, 'warning', 3500, true);
    return;
  }
  doLoginFlow();
}

// -------------------- UI helpers --------------------
function dismissToastAfterCopy(toast) {
  if (!(toast instanceof HTMLElement) || !toast.isConnected || toast.dataset.dismissing === '1') return;
  toast.dataset.dismissing = '1';
  const content = String(toast.textContent || '').trim();
  if (content) navigator.clipboard.writeText(content).catch(() => { });
  toast.style.animation = 'fadeOutUp 0.25s ease-in forwards';
  toast.addEventListener('animationend', () => toast.remove(), { once: true });
  setTimeout(() => toast.remove(), 300);
}

function showToast(message, type = 'success', duration = 3000, allowHtml = false, options = {}) {
  if (!allowHtml) {
    const match = String(message || '').match(/^(智慧课程平台|CITEL|每日交作业|物理在线)([\s\S]*)$/);
    if (match) {
      const platform = { '智慧课程平台':'ve', CITEL:'citel', '每日交作业':'mrjzy', '物理在线':'phyvlab' }[match[1]];
      message = globalThis.BjtuPlatformLoginUi.loginLinkHtml(platform) + ' ' + escapeHtml(match[2].trim());
      allowHtml = true;
    }
  }
  if (String(message || '') === globalThis.BjtuPlatformLoginUi.loginRequiredHtml('ve')) {
    void (async () => {
      if (activeLoginFlowPromise) return;
      const canAutoLogin = await hasVeAutomaticLoginAccount();
      if (canAutoLogin || activeLoginFlowPromise || window.platformLoginState?.ve === 'online') return;
      renderAppToast(message, type, duration, allowHtml, options);
      await openVeAccountPanel();
    })().catch((error) => showToast(String(error?.message || error), 'error'));
    return;
  }
  return renderAppToast(message, type, duration, allowHtml, options);
}

function renderAppToast(message, type = 'success', duration = 3000, allowHtml = false, options = {}) {
  const container = document.getElementById('toast-container');
  const preserveInfoToasts = !!options?.preserveInfoToasts;
  if (!preserveInfoToasts) {
    // clear existing info toasts
    container.querySelectorAll('.toast.info:not([data-sticky="1"])').forEach(el => el.remove());
  }

  const text = String(message || '');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.title = '点击复制通知内容并关闭';
  toast.style.whiteSpace = 'pre-line';
  if (allowHtml) {
    toast.innerHTML = text;
  } else {
    toast.textContent = text;
  }
  if (type === 'info' && text.includes('…')) {
    const spinner = document.createElement('span');
    spinner.className = 'toast-spinner';
    toast.appendChild(spinner);
  }
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      toast.style.animation = 'fadeOutUp 0.25s ease-in forwards';
      toast.addEventListener('animationend', () => toast.remove());
    }, duration);
  }

  // Click to copy the visible message and dismiss.
  toast.addEventListener('click', (event) => {
    if (event.target.closest('a')) return;
    dismissToastAfterCopy(toast);
  });
  return toast;
}



function formatSize(bytes) {
  return globalThis.BjtuFileSizeEmphasis.formatBytes(bytes);
}

function buildFileSizeEmphasisStyle(bytes) {
  return globalThis.BjtuFileSizeEmphasis.buildBytesStyle(bytes);
}

function setSpeedDisplay(element, bytesPerSecond, text = null) {
  if (!(element instanceof HTMLElement)) return;
  const speed = Math.max(0, Number(bytesPerSecond) || 0);
  const label = text === null ? formatSpeed(speed) : String(text);
  element.textContent = label;
  if (!label) {
    delete element.dataset.speedBytes;
    element.style.removeProperty('font-size');
    element.style.removeProperty('font-weight');
    element.style.removeProperty('color');
    element.style.removeProperty('text-shadow');
    return;
  }
  element.dataset.speedBytes = String(speed);
  const emphasis = buildFileSizeEmphasisStyle(speed);
  const fontSize = emphasis.match(/font-size:([^;]+)/)?.[1]?.trim();
  const fontWeight = emphasis.match(/font-weight:([^;]+)/)?.[1]?.trim();
  const emphasisColor = emphasis.match(/color:([^;]+)/)?.[1]?.trim();
  const emphasisShadow = emphasis.match(/text-shadow:([^;]+)/)?.[1]?.trim();
  if (fontSize) element.style.fontSize = fontSize;
  if (fontWeight) element.style.fontWeight = fontWeight;
  if (emphasisColor) element.style.color = emphasisColor;
  element.style.textShadow = emphasisShadow || 'none';
}

window.addEventListener('bjtu-theme-change', () => {
  document.querySelectorAll('[data-speed-bytes]').forEach((element) => {
    if (element instanceof HTMLElement) {
      setSpeedDisplay(element, Number(element.dataset.speedBytes || 0), element.textContent || '');
    }
  });
});


function renderFileSizeText(bytes, text = '') {
  const n = Math.max(0, Number(bytes) || 0);
  const label = text || formatSize(n);
  return `<span class="file-size-emphasis" data-file-size-bytes="${n}" style="${escapeHtml(buildFileSizeEmphasisStyle(n))}">${escapeHtml(label)}</span>`;
}

function renderFileSummary(target, items, describe) {
  let total = 0, count = 0, selected = 0;
  for (const item of items) {
    const { size, checked } = describe(item);
    const bytes = Math.max(0, Number(size) || 0);
    total += bytes;
    if (checked) {
      count++;
      selected += bytes;
    }
  }
  target.innerHTML = count
    ? `已勾选 ${count} / ${items.length} 个文件：${renderFileSizePair(selected, total)}`
    : `共 ${items.length} 个文件：${renderFileSizeText(total)}`;
}

function renderFileSizePair(loaded, total) {
  const loadedSafe = Math.max(0, Number(loaded) || 0);
  const totalSafe = Math.max(0, Number(total) || 0);
  return `${renderFileSizeText(loadedSafe)} <span class="file-size-separator">/</span> ${renderFileSizeText(totalSafe)}`;
}

function buildHomeworkAttachmentKey(noteId, courseId, teacherId) {
  return `${String(noteId || '').trim()}|${String(courseId || '').trim()}|${String(teacherId || '').trim()}`;
}

function stripFileExtension(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return raw;
  return raw.slice(0, dot);
}

function buildHomeworkAttachmentSizeStyle(bytes) {
  return globalThis.BjtuFileSizeEmphasis.buildBytesStyle(bytes, 'light');
}

function normalizeHomeworkAttachmentUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text;
  const normalized = text.startsWith('/') ? text : `/${text}`;
  if (normalized.startsWith('/rp/')) return `${FILE_BASE}${normalized}`;
  return `${BASE}${normalized}`;
}

const browserPackageDownloads = new Map();

function syncBrowserPackageButtons(root = courseListDiv) {
  root.querySelectorAll('[data-action="download-homework-package"], [data-action="assessment"], [data-action="archive-batch-download"]').forEach((button) => {
    const url = button.dataset.downloadUrl || button.dataset.qrUrl;
    // URL normalizes the decimal IPv4 spelling used by the address rewriter.
    button.disabled = !!url && browserPackageDownloads.has(new URL(url).href);
  });
}

function trackPackageDownload(url, task) {
  url = new URL(url).href;
  if (browserPackageDownloads.has(url)) return browserPackageDownloads.get(url);
  const pending = Promise.resolve().then(() => task(url)).finally(() => {
    browserPackageDownloads.delete(url);
    syncBrowserPackageButtons();
  });
  browserPackageDownloads.set(url, pending);
  syncBrowserPackageButtons();
  return pending;
}

function downloadBrowserPackage(url) {
  return trackPackageDownload(url, startBrowserPackageDownload);
}

function startBrowserPackageDownload(url) {
  return new Promise((resolve, reject) => {
    let downloadId;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      chrome.downloads.onChanged.removeListener(onChanged);
      if (error) reject(error); else resolve();
    };
    const checkState = (state, error) => {
      if (state === 'complete') finish();
      else if (state === 'interrupted') finish(new Error(error === 'USER_CANCELED' ? '下载已取消' : '浏览器下载已中断'));
    };
    const onChanged = (delta) => {
      if (delta.id === downloadId) checkState(delta.state?.current, delta.error?.current);
    };
    chrome.downloads.onChanged.addListener(onChanged);
    const downloadUrl = globalThis.BjtuVeAddress?.replace(url) || url;
    chrome.downloads.download({ url: downloadUrl, conflictAction: 'uniquify', saveAs: false })
      .then((id) => {
        downloadId = id;
        return chrome.downloads.search({ id });
      })
      .then((items) => checkState(items[0]?.state, items[0]?.error))
      .catch(finish);
  });
}


function syncHomeworkAttachmentItemsIndex(courseId, items) {
  const cid = String(courseId || '').trim();
  const prevList = Array.isArray(window.homeworkAttachmentItemsByCourseId?.[cid])
    ? window.homeworkAttachmentItemsByCourseId[cid]
    : [];
  prevList.forEach((it) => {
    const id = String(it?.id || '').trim();
    if (!id) return;
    delete window.homeworkAttachmentItemsById[id];
    window.resourceSpaceSelected.delete(id);
  });

  const nextList = Array.isArray(items) ? items : [];
  window.homeworkAttachmentItemsByCourseId[cid] = nextList;
  nextList.forEach((it) => {
    const id = String(it?.id || '').trim();
    if (!id) return;
    window.homeworkAttachmentItemsById[id] = it;
  });
}

function registerHomeworkAttachmentItem(courseId, item) {
  const cid = String(courseId || '').trim();
  if (!cid || !item) return;
  const id = String(item.id || '').trim();
  if (!id) return;
  if (!Array.isArray(window.homeworkAttachmentItemsByCourseId[cid])) {
    window.homeworkAttachmentItemsByCourseId[cid] = [];
  }
  const entries = window.homeworkAttachmentItemsByCourseId[cid];
  const previous = window.homeworkAttachmentItemsById[id];
  const index = previous ? entries.indexOf(previous) : -1;
  if (index < 0) entries.push(item);
  else entries[index] = item;
  window.homeworkAttachmentItemsById[id] = item;
}

function formatSpeed(bytesPerSecond) {
  if (!bytesPerSecond) return '0 KB/s';
  if (bytesPerSecond < 1024 * 1024) return (bytesPerSecond / 1024).toFixed(1) + ' KB/s';
  return (bytesPerSecond / (1024 * 1024)).toFixed(1) + ' MB/s';
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getVeHomeworkOriginalContent(homework) {
  if (!homework) return undefined;
  if (typeof homework.content === 'string' && homework.content.trim()) return homework.content;
  const content = window.homeworkNoteAttachmentCacheByKey[homework.__attachmentKey]?.content;
  if (typeof content === 'string' && content.trim()) return content;
  return undefined;
}

function normalizeHomeworkContent(raw) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).replace(/\r\n/g, '\n');
  if (!s.trim()) return '';

  const looksHtml = /<\/?[a-z][\s\S]*>/i.test(s);
  if (looksHtml) {
    return globalThis.BjtuHomeworkUi.sanitizeRichHtml(s, { preserveAppearance: true, baseUrl: BASE_VE });
  }

  return escapeHtml(s).replace(/\n/g, '<br>');
}

function renderExpandableHtml(contentHtml, {
  emptyHtml = '<span style="color:#999;">无内容</span>',
  expandText = globalThis.BjtuHomeworkUi?.text?.detailExpand || '展开作业详情',
  collapseText = globalThis.BjtuHomeworkUi?.text?.detailCollapse || '收起作业详情',
  hideWhenEmpty = false,
  baseBg = 'rgba(255,255,255,0.3)',
  flatDisplay = false,
  courseId = '',
  expandKey = '',
  expanded = false,
  detailKind = 'homework'
} = {}) {
  const raw = String(contentHtml || '').trim();
  if (!raw) {
    if (hideWhenEmpty) return '';
    return `<div class="expandable-box" style="--expand-base:${baseBg};"><div class="expandable-body">${emptyHtml}</div></div>`;
  }
  const cid = escapeHtml(String(courseId || ''));
  const key = escapeHtml(String(expandKey || ''));
  const unlimited = (detailKind === 'replay' ? window.replayDetailCollapsedLines : window.homeworkDetailCollapsedLines) === null;
  const expandedNow = !unlimited && !!expanded;
  const modeClass = flatDisplay ? ' borderless' : '';
  const detailClass = detailKind === 'replay' ? ' expandable-box--replay' : ' expandable-box--homework';
  return `
    <div class="expandable-box${detailClass}${modeClass}${unlimited ? ' no-toggle' : ''}${expandedNow ? ' expanded' : ''}" data-expanded="${expandedNow ? '1' : '0'}" data-course-id="${cid}" data-expand-key="${key}" style="--expand-base:${baseBg};">
      <div class="expandable-body">${raw}</div>
      <div class="expandable-fade"></div>
      <div class="expandable-toggle" data-action="toggle-expand" data-open-text="${escapeHtml(expandText)}" data-close-text="${escapeHtml(collapseText)}">${escapeHtml(expandedNow ? collapseText : expandText)}</div>
    </div>
  `;
}

function getHomeworkExpandStateMap(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return null;
  if (!window.homeworkDetailExpandedByCourse[cid]) {
    window.homeworkDetailExpandedByCourse[cid] = {};
  }
  return window.homeworkDetailExpandedByCourse[cid];
}

function isHomeworkDetailExpanded(courseId, expandKey) {
  const map = getHomeworkExpandStateMap(courseId);
  const key = String(expandKey || '').trim();
  if (!map || !key) return false;
  return !!map[key];
}

function setHomeworkDetailExpanded(courseId, expandKey, expanded) {
  const map = getHomeworkExpandStateMap(courseId);
  const key = String(expandKey || '').trim();
  if (!map || !key) return;
  map[key] = !!expanded;
}

function buildHomeworkScoreKey(upId, snId) {
  return `${String(upId || '').trim()}|${String(snId || '').trim()}`;
}

function splitFileName(name) {
  const raw = String(name || '').trim();
  if (!raw) return { fileNameNoExt: '', fileExtName: '' };
  const idx = raw.lastIndexOf('.');
  if (idx <= 0 || idx === raw.length - 1) return { fileNameNoExt: raw, fileExtName: '' };
  return {
    fileNameNoExt: raw.slice(0, idx),
    fileExtName: raw.slice(idx + 1)
  };
}

function getSelectedUploadedFileList() {
  const checked = Array.from(document.querySelectorAll('#file-list .submit-file-check:checked, #saved-uploads-section[data-expanded="1"] .submit-file-check:checked'));
  const files = [];
  checked.forEach((cb) => {
    const fileId = String(cb?.dataset?.fileId || '').trim();
    const meta = window.uploadedFileMetaById[fileId];
    if (!meta || !meta.visitName) return;
    files.push({
      fileNameNoExt: encodeURIComponent(String(meta.fileNameNoExt || '')),
      fileExtName: meta.fileExtName,
      fileSize: String(meta.fileSize || ''),
      visitName: meta.visitName,
      pid: '',
      ftype: 'insert'
    });
  });
  return files;
}

async function submitNativeHomework(courseId, hw, content, fileList, options = {}) {
  const upId = hw?.id ?? hw?.upId ?? hw?.upid ?? hw?.UPID ?? hw?.up_id ?? '';
  if (!upId) return { ok: false, message: '作业ID缺失，无法提交' };

  const asTeacher = options.asTeacher === true;
  const stuId = String(options.stuId ?? '').trim();

  const body = new URLSearchParams({
    method: 'sendStuHomeWorks',
    content: encodeURIComponent(String(content || '')),
    groupName: '',
    groupId: '',
    courseId: String(courseId || ''),
    contentType: '0',
    fz: String(hw?.is_fz ?? '0'),
    jxrl_id: '',
    fileList: JSON.stringify(fileList || []),
    upId: String(upId),
    return_num: '0',
    isTeacher: asTeacher ? '1' : '0'
  });
  if (asTeacher && stuId) body.set('stuId', stuId);

  await globalThis.BjtuVeUploadCommon.verifyAttachments(fileList || [], upId);

  const { text, res } = await fetchText(`${BASE_VE}back/course/courseWorkInfo.shtml`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: body.toString()
  });

  if (isLikelyLoginPageHtml(text, res?.url) || (res && res.redirected && String(res.url || '').includes('/ve/s.shtml'))) {
    return { ok: false, loginRequired: true, message: '登录状态失效' };
  }

  const result = globalThis.BjtuVeHomeworkCore.parseHomeworkSubmissionResponse(text);
  if (result.ok) await globalThis.BjtuVeUploadCommon.clearSubmittedAttachments(fileList || [], upId);
  return result.ok
    ? { ok: true, data: result.data }
    : { ok: false, message: result.message };
}

// 从 getStudentCourse 学生列表中，按当前登录账号（学号）匹配 stu_id（以教师身份提交时使用）
async function resolveCurrentStudentStuId(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return { ok: false, message: '课程信息缺失，无法获取stu_id' };

  const account = String(
    window.currentAccountLoginName
    || (usernameInput instanceof HTMLInputElement ? usernameInput.value : '')
    || ''
  ).trim();
  if (!account) return { ok: false, message: '无法确定当前账号，无法获取stu_id' };

  const key = `${cid}|${account}`;
  window.veStudentStuIdCache = window.veStudentStuIdCache instanceof Map ? window.veStudentStuIdCache : new Map();
  if (window.veStudentStuIdCache.has(key)) {
    return { ok: true, stuId: window.veStudentStuIdCache.get(key), account };
  }

  const readStudents = () => {
    const students = window.veStudentsMetaByCourseId?.[cid]?.students;
    return Array.isArray(students) ? students : [];
  };

  let students = readStudents();
  if (!students.length) {
    const meta = window.veStudentsMetaByCourseId?.[cid];
    const needsFetch = !meta?.loaded || meta?.error;
    if (needsFetch) {
      if (typeof hydrateVeStudentsMeta === 'function') {
        await hydrateVeStudentsMeta(cid);
      } else if (typeof fetchVeCourseStudents === 'function') {
        const { students: fetched, total } = await fetchVeCourseStudents(cid);
        window.veStudentsMetaByCourseId = window.veStudentsMetaByCourseId || {};
        window.veStudentsMetaByCourseId[cid] = {
          students: fetched,
          total,
          loading: false,
          loaded: true,
          error: false,
          promise: null
        };
      }
    }
    students = readStudents();
  }

  if (!students.length) {
    const failed = !!window.veStudentsMetaByCourseId?.[cid]?.error;
    return {
      ok: false,
      message: failed ? '获取学生列表失败，无法确定stu_id' : '未获取到学生列表，无法确定stu_id'
    };
  }

  const matched = students.find((item) => String(item?.stuNo || '').trim() === account);
  const stuId = String(matched?.stuId ?? '').trim();
  if (!stuId) return { ok: false, message: `未在学生列表中找到账号 ${account} 对应的stu_id` };

  window.veStudentStuIdCache.set(key, stuId);
  return { ok: true, stuId, account };
}

function getCurrentStudentStuIdCache(courseId) {
  const cid = String(courseId || '').trim();
  const account = String(
    window.currentAccountLoginName
    || (usernameInput instanceof HTMLInputElement ? usernameInput.value : '')
    || ''
  ).trim();
  if (!cid || !account) return '';
  const cache = window.veStudentStuIdCache;
  if (!(cache instanceof Map)) return '';
  return String(cache.get(`${cid}|${account}`) || '').trim();
}

function updateTotalProgress() {
  let totalSize = 0;
  let totalUploaded = 0;
  const totalProgressWrap = totalServerBar?.closest?.('.progress-bar-container');

  Object.values(window.filesData).forEach(d => {
    const size = Math.max(0, Number(d?.size || 0));
    const uploaded = Math.max(0, Number(d?.uploaded || 0));
    totalSize += size;
    totalUploaded += Math.min(uploaded, size);
  });

  totalRecentSpeedBps = pushAndCalcRecentSpeed(totalProgressSamples, totalUploaded);

  totalSizeInfoDiv.innerHTML = renderFileSizePair(totalUploaded, totalSize);
  totalSizeInfoDiv.style.cssText = '';
  if (!totalSize) {
    if (totalProgressWrap instanceof HTMLElement) totalProgressWrap.style.display = 'none';
    totalServerBar.style.width = '0%';
    totalServerBar.textContent = '';
    if (totalPercentDiv) totalPercentDiv.textContent = '0%';
    if (totalPercentDiv) totalPercentDiv.style.display = 'none';
    updateUploadEta(false,0,0,0);
    totalRecentSpeedBps = 0;
    totalProgressSamples.length = 0;
    updateTotalSpeed();
    return;
  }

  if (totalProgressWrap instanceof HTMLElement) totalProgressWrap.style.display = '';
  if (totalPercentDiv) totalPercentDiv.style.display = '';
  const exactPercent = Math.min(100, Math.max(0, (totalUploaded / totalSize) * 100));
  const percent = Math.round(exactPercent);
  totalServerBar.style.width = exactPercent + '%';
  totalServerBar.textContent = '';
  if (totalPercentDiv) totalPercentDiv.textContent = `${percent}%`;

  updateUploadEta(totalUploaded < totalSize,totalUploaded,totalSize,totalRecentSpeedBps);
  if (totalUploaded >= totalSize) {
    totalRecentSpeedBps = 0;
    totalProgressSamples.length = 0;
  }
  updateTotalSpeed();
}

let currentVeUserInfoPromise = null;
let currentVeAccountInfo = null;

async function getLocalAccountInfo(userId = '') {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const catalog = await globalThis.BjtuAccountLogin?.getAccount?.(uid) || null;
  const history = findLoginAccountRecord(uid);
  const source = catalog || history;
  if (!source) return null;
  return {
    loginName: String(source.loginName || source.userId || uid).trim(),
    userId: uid,
    userName: String(source.userName || '').trim(),
    roleName: String(source.roleName || '').trim(),
    password: String(source.password || ''),
    passwordMd5: String(source.passwordMd5 || '').trim(),
    quickUsername: String(source.quickUsername || history?.quickUsername || '').trim()
  };
}

function setWelcomeMessage(info) {
  const loginMsgEl = document.getElementById('login-welcome-msg');
  const loginName = String(info?.loginName || '').trim();
  const displayName = loginName ? `${info?.roleName || ''}${info?.userName || ''}（${loginName}）` : `${info?.roleName || ''}${info?.userName || ''}`;
  const msg = info ? displayName : '';
  if (loginMsgEl) loginMsgEl.textContent = msg;
}

function normalizeLoginAccountHistoryList(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  return list
    .map((it) => {
      const loginName = String(it?.loginName || it?.userId || '').trim();
      if (!loginName) return null;
      const userName = String(it?.userName || '').trim();
      const roleName = String(it?.roleName || '').trim();
      const passwordMd5 = String(it?.passwordMd5 || '').trim();
      const quickUsername = String(it?.quickUsername || it?.username || '').trim();
      const lastLoginAt = Number(it?.lastLoginAt || 0);
      return {
        userId: loginName,
        userName,
        roleName,
        loginName,
        passwordMd5,
        quickUsername,
        lastLoginAt: Number.isFinite(lastLoginAt) ? lastLoginAt : 0
      };
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.lastLoginAt || 0) - Number(a.lastLoginAt || 0))
    .filter((item, index, rows) => rows.findIndex((candidate) => (
      candidate.loginName.toLowerCase() === item.loginName.toLowerCase()
    )) === index);
}

function serializeLoginAccountHistoryList(rawList) {
  return normalizeLoginAccountHistoryList(rawList)
    .map((it) => ({
      loginName: String(it?.loginName || it?.userId || '').trim(),
      lastLoginAt: Number(it?.lastLoginAt || 0) || 0
    }))
    .filter((it) => it.loginName);
}

async function readAccountInfoFromIndexedDb(loginName) {
  try {
    return await globalThis.BjtuAccountLogin?.getAccount?.(loginName) || null;
  } catch {
    return null;
  }
}

async function enrichLoginAccountHistoryList(list) {
  const normalized = normalizeLoginAccountHistoryList(list);
  return Promise.all(normalized.map(async (record) => {
    const account = await readAccountInfoFromIndexedDb(record.loginName);
    return {
      ...record,
      userName: String(account?.userName || record.userName || '').trim(),
      roleName: String(account?.roleName || record.roleName || '').trim(),
      password: String(account?.password || ''),
      passwordMd5: String(account?.passwordMd5 || record.passwordMd5 || '').trim(),
      quickUsername: String(account?.quickUsername || record.quickUsername || '').trim()
    };
  }));
}

function renderLoginAccountHistorySelect(currentUserId = '') {
  if (!(accountHistorySelect instanceof HTMLSelectElement)) return;
  const current = String(currentUserId || usernameInput?.value || '').trim();
  isSyncingAccountHistorySelect = true;
  accountHistorySelect.innerHTML = '';
  const panelOption = document.createElement('option');
  panelOption.value = '__open_account_panel__';
  panelOption.textContent = '打开账号面板';
  accountHistorySelect.appendChild(panelOption);

  const list = normalizeLoginAccountHistoryList(loginAccountHistory);
  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = isPlatformEnabled('ve') ? '加载中…' : '等待加载…';
  emptyOpt.hidden = true;
  accountHistorySelect.appendChild(emptyOpt);
  const selectedRecord = isPlatformEnabled('ve') && currentVeAccountInfo
    ? list.find((it) => it.userId === current) : null;
  const selectedUserId = selectedRecord?.userId || '';
  if (selectedRecord) {
    const opt = document.createElement('option');
    opt.value = selectedRecord.userId;
    opt.hidden = true;
    const selectedName = String(selectedRecord.userName || selectedRecord.userId || '未知用户').trim();
    const selectedRole = String(selectedRecord.roleName || '').trim();
    // 选中项只显示 userName
    opt.textContent = `${selectedRole}${selectedName}`;
    accountHistorySelect.appendChild(opt);
  }

  list
    .filter((it) => it.userId !== selectedUserId)
    .forEach((it) => {
      const opt = document.createElement('option');
      opt.value = it.userId;
      const userName = String(it.userName || it.userId || '未知用户').trim();
      const roleName = String(it.roleName || '').trim();
      const loginName = String(it.loginName || '').trim();
      const loginSuffix = loginName ? `${loginName}` : '';
      const quickSuffix = it.quickUsername ? '极速' : '账密';
      // 展开列表显示 userName(loginName)
      opt.textContent = `${roleName} ${userName} (${loginSuffix}) [${quickSuffix}]`;
      accountHistorySelect.appendChild(opt);
    });

  accountHistorySelect.value = selectedUserId;
  isSyncingAccountHistorySelect = false;
}

function normalizeCurrentXqOptions(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  return list
    .map((item) => {
      const xqCode = String(item?.xqCode || item?.xq_code || item?.XQ_CODE || item?.XQCODE || '').trim();
      if (!xqCode) return null;
      const xqName = String(item?.xqName || item?.CNAME || item?.xq_name || item?.name || xqCode).trim() || xqCode;
      const beginDate = String(item?.beginDate || item?.begin_date || '').trim();
      const endDate = String(item?.endDate || item?.end_date || '').trim();
      const currentFlag = Number(item?.currentFlag || item?.current_flag || 0);
      return {
        xqId: String(item?.xqId || item?.xq_id || '').trim(),
        xqCode,
        xqName,
        currentFlag: Number.isFinite(currentFlag) ? currentFlag : 0,
        beginDate,
        endDate
      };
    })
    .filter(Boolean);
}

function chooseCurrentXqCode(list, preferredCode = '') {
  const normalizedList = Array.isArray(list) ? list : [];
  const preferred = String(preferredCode || '').trim();
  if (preferred && normalizedList.some((item) => String(item?.xqCode || '').trim() === preferred)) {
    return preferred;
  }
  const current = normalizedList.find((item) => Number(item?.currentFlag || 0) === 2);
  if (current) return String(current.xqCode || '').trim();
  return String(normalizedList[0]?.xqCode || '').trim();
}

function renderCurrentXqSelect(list = currentXqOptions, preferredCode = currentXqCode) {
  if (!(xqSelect instanceof HTMLSelectElement)) return;
  const normalizedList = Array.isArray(list) ? list : [];
  xqSelect.innerHTML = '';

  if (!normalizedList.length) {
    const empty = document.createElement('option');
    empty.value = String(preferredCode || '').trim();
    empty.textContent = '加载中…';
    empty.disabled = !empty.value;
    empty.selected = true;
    xqSelect.appendChild(empty);
    xqSelect.disabled = !empty.value;
    xqSelect.title = empty.value ? `已保存学期：${empty.value}` : '未获取到学期列表';
    return;
  }

  normalizedList.forEach((item) => {
    const opt = document.createElement('option');
    opt.value = String(item.xqCode || '').trim();
    opt.textContent = String(item.xqName || item.xqCode || '').trim();
    opt.title = [item.xqName, item.xqCode, item.beginDate && `开始 ${item.beginDate}`, item.endDate && `结束 ${item.endDate}`].filter(Boolean).join(' · ');
    xqSelect.appendChild(opt);
  });

  const selected = chooseCurrentXqCode(normalizedList, preferredCode);
  xqSelect.disabled = false;
  xqSelect.value = selected;
  currentXqCode = selected;
  xqSelect.title = normalizedList.find((item) => String(item.xqCode || '').trim() === selected)?.title || normalizedList.find((item) => String(item.xqCode || '').trim() === selected)?.xqName || '学期选择';
}

function getCurrentXqCode() {
  const selectValue = xqSelect instanceof HTMLSelectElement ? String(xqSelect.value || '').trim() : '';
  return String(currentXqCode || selectValue || '').trim();
}

let currentXqCachePromise = null;
function primeCurrentXqFromCache() {
  if (!currentXqCachePromise) {
    currentXqCachePromise = (async () => {
      let savedCode = '';
      try {
        savedCode = String(await getLocal(CURRENT_XQ_CODE_KEY, '') || '').trim();
      } catch {
        savedCode = '';
      }
      if (!currentXqCode) currentXqCode = savedCode;
      if (!currentXqOptions.length) renderCurrentXqSelect([], currentXqCode);
      return getCurrentXqCode();
    })();
  }
  return currentXqCachePromise;
}

async function loadCurrentXqOptions(forceReload = false) {
  if (currentXqLoadPromise && !forceReload) return currentXqLoadPromise;
  const task = (async () => {
    let savedCode = currentXqCode;
    try {
      savedCode = String(await getLocal(CURRENT_XQ_CODE_KEY, '') || '').trim() || savedCode;
    } catch {
      savedCode = String(savedCode || '').trim();
    }
    if (!currentXqOptions.length) renderCurrentXqSelect([], savedCode);

    try {
      const options = normalizeCurrentXqOptions(await globalThis.BjtuVeHomeworkCore.fetchTerms());
      currentXqOptions = options;
      currentXqCode = chooseCurrentXqCode(currentXqOptions, savedCode || currentXqCode);
      renderCurrentXqSelect(currentXqOptions, currentXqCode);
      if (currentXqCode) {
        await setLocal(CURRENT_XQ_CODE_KEY, currentXqCode);
      }
      return currentXqOptions;
    } catch (error) {
      if (currentXqOptions.length) {
        currentXqCode = chooseCurrentXqCode(currentXqOptions, savedCode || currentXqCode);
        renderCurrentXqSelect(currentXqOptions, currentXqCode);
        return currentXqOptions;
      }

      currentXqCode = String(savedCode || '').trim();
      renderCurrentXqSelect([], currentXqCode);
      return currentXqOptions;
    } finally {
      currentXqLoadPromise = null;
    }
  })();
  currentXqLoadPromise = task;
  return task;
}

async function ensureCurrentXqCode() {
  await primeCurrentXqFromCache();
  if (!getCurrentXqCode()) await loadCurrentXqOptions();
  return getCurrentXqCode();
}

if (xqSelect instanceof HTMLSelectElement) {
  xqSelect.addEventListener('change', async () => {
    const picked = String(xqSelect.value || '').trim();
    if (picked && picked !== currentXqCode) {
      prioritizeAccountSwitch();
    }
    currentXqCode = picked;
    try {
      await setLocal(CURRENT_XQ_CODE_KEY, picked);
    } catch {
      // ignore
    }
    if (isPlatformEnabled('ve')) {
      try {
        await loadCourses();
      } catch {
        // ignore
      }
    }
  });
}


function findLoginAccountRecord(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  return normalizeLoginAccountHistoryList(loginAccountHistory)
    .find((it) => it.userId === uid || it.loginName === uid) || null;
}

async function loadLoginAccountHistory() {
  try {
    const raw = await getLocal(LOGIN_ACCOUNT_HISTORY_KEY, []);
    loginAccountHistory = await enrichLoginAccountHistoryList(raw);
  } catch {
    loginAccountHistory = [];
  }
  renderLoginAccountHistorySelect();
}

async function saveLoginAccountHistory() {
  loginAccountHistory = normalizeLoginAccountHistoryList(loginAccountHistory);
  await setLocal(LOGIN_ACCOUNT_HISTORY_KEY, serializeLoginAccountHistoryList(loginAccountHistory));
}

async function rememberLoggedInAccount(userId, info = null) {
  const uid = String(userId || '').trim();
  if (!uid) return;
  const nextInfo = info && typeof info === 'object' ? info : {};
  const idx = loginAccountHistory.findIndex((it) => String(it?.loginName || it?.userId || '').trim() === uid);
  const prev = idx >= 0 ? loginAccountHistory[idx] : null;
  // loginName: 优先 API 返回的 loginName，其次用已有记录的 loginName，最后用 userId 初始化
  const loginName = String(nextInfo.loginName || prev?.loginName || uid).trim();
  const record = {
    userId: uid,
    loginName,
    userName: String(nextInfo.userName || prev?.userName || '').trim(),
    roleName: String(nextInfo.roleName || prev?.roleName || '').trim(),
    passwordMd5: String(nextInfo.passwordMd5 || prev?.passwordMd5 || '').trim(),
    quickUsername: String(nextInfo.quickUsername || nextInfo.username || prev?.quickUsername || '').trim(),
    lastLoginAt: Date.now()
  };
  if (idx >= 0) loginAccountHistory.splice(idx, 1);
  loginAccountHistory.unshift(record);
  await saveLoginAccountHistory();
  renderLoginAccountHistorySelect(uid);
}

// -------------------- Network helpers --------------------
async function fetchText(url, options = {}) {
  const {
    signal: externalSignal,
    omitSessionId = false,
    skipVeAuthRecovery = false,
    _veAuthRetried = false,
    _veReadRetried = false,
    ...restOptions
  } = options || {};
  const controller = new AbortController();
  const externalAbortHandler = () => {
    try { controller.abort(); } catch { /* ignore */ }
  };
  if (externalSignal instanceof AbortSignal) {
    if (externalSignal.aborted) {
      try { controller.abort(); } catch { /* ignore */ }
    } else {
      externalSignal.addEventListener('abort', externalAbortHandler, { once: true });
    }
  }

  const sid = omitSessionId ? '' : await getPlatformSessionId();
  const headers = {
    'Upgrade-Insecure-Requests': '1',
    ...(options.headers || {})
  };
  if (!omitSessionId) {
    headers.sessionId = sid;
  }

  let res;
  try {
    res = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      ...restOptions,
      headers,
      signal: controller.signal
    });
  } finally {
    if (externalSignal instanceof AbortSignal) {
      try { externalSignal.removeEventListener('abort', externalAbortHandler); } catch { /* ignore */ }
    }
  }

  // auto-refresh runtime sessionId if server provides it
  maybeUpdatePlatformSessionIdFromResponse(res);

  const buf = await res.arrayBuffer();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let text = '';
  try {
    if (contentType.includes('gbk') || contentType.includes('gb2312')) {
      text = new TextDecoder('gbk').decode(buf);
    } else {
      text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('�')) {
        const gbkText = new TextDecoder('gbk').decode(buf);
        if (gbkText && !gbkText.includes('�')) text = gbkText;
      }
    }
  } catch {
    text = new TextDecoder('utf-8').decode(buf);
  }

  if (!skipVeAuthRecovery && !_veAuthRetried && isVeRequestUrl(url)) {
    externalSignal?.throwIfAborted();
    if (isVeSessionInvalidResponse(text, res.url)) {
      if (await reauthenticateVeSessionOnly()) return fetchText(url, { ...options, _veAuthRetried: true });
    } else if (!_veReadRetried && res.status === 500 && globalThis.BjtuVeHomeworkCore?.retryableRead(url)) {
      return fetchText(url, { ...options, _veReadRetried: true });
    }
  }

  return { res, text };
}

function parseAlertMsg(html) {
  const arr = [...String(html || '').matchAll(/alert\((['"])(.*?)\1\)/g)];
  if (!arr.length) return '';
  return arr[arr.length - 1][2];
}

function isSessionEndedHtml(html) {
  const t = String(html || '');
  return /<title>会话结束<\/title>/i.test(t) && t.includes('会话结束,请退出系统') && t.includes('重新登录');
}

function isLikelyLoginPageHtml(html, resUrl = '') {
  const t = String(html || '');
  const u = String(resUrl || '');
  if (/\/ve\/(?:s\.shtml|Login_2\.jsp|Timeout\.jsp)(?:[;?#]|$)/i.test(u) || isSessionEndedHtml(t)) return true;
  return false;
}

function isVeRequestUrl(url) {
  try {
    const parsed = new URL(String(url || ''), location.href);
    return parsed.hostname === '123.121.147.7' && parsed.port === '88' && parsed.pathname.startsWith('/ve/');
  } catch {
    return false;
  }
}

function isVeSessionInvalidResponse(text, resUrl = '') {
  if (isLikelyLoginPageHtml(text, resUrl)) return true;
  const source = String(text || '');
  if (/["'](?:ERRMSG|message)["']\s*:\s*["'][^"']*(?:登录失效|登录超时|重新登录|会话失效|会话超时|不合法)[^"']*["']/i.test(source)) return true;
  if (/alert\s*\([^)]*(?:登录|会话|不合法)[^)]*\)/i.test(source)) return true;
  return /\/ve\/back\/resourceSpace\.shtml/i.test(String(resUrl || ''))
    && /["']flag["']\s*:\s*false/i.test(source);
}

let veRequestReauthenticationPromise = null;
let veLastRequestReauthenticationAt = 0;
let veLastRequestReauthenticationResult = false;
async function reauthenticateVeSessionOnly() {
  if (globalThis.shouldAutoLoginAfterExpiry?.('ve') !== true) return false;
  // A full login can itself be awaiting course requests. Never await it from
  // those same requests, or replay an old account's work after a switch.
  if (activeLoginFlowPromise && !veRequestReauthenticationPromise) return false;
  if (veRequestReauthenticationPromise) return veRequestReauthenticationPromise;
  if (Date.now() - veLastRequestReauthenticationAt < 1500) return veLastRequestReauthenticationResult;
  veRequestReauthenticationPromise = (async () => {
    const account = String(window.currentAccountLoginName || usernameInput?.value || lastValidUsername || '').trim();
    if (!account || typeof doLoginFlow !== 'function') {
      veLastRequestReauthenticationResult = false;
      return false;
    }
    if (usernameInput instanceof HTMLInputElement) usernameInput.value = account;
    const result = await doLoginFlow({ reloadPlatform: false });
    const ok = result?.ok === true && result.account === account;
    veLastRequestReauthenticationResult = ok;
    return ok;
  })().finally(() => {
    veLastRequestReauthenticationAt = Date.now();
    veRequestReauthenticationPromise = null;
  });
  return veRequestReauthenticationPromise;
}

async function fetchVeWithAuthRetry(url, options = {}, retried = false) {
  const response = await fetch(url, options);
  if (retried || !isVeRequestUrl(url)) return response;
  let invalid = isLikelyLoginPageHtml('', response.url);
  if (!invalid && /(?:text\/html|application\/xhtml\+xml)/i.test(String(response.headers.get('content-type') || ''))) {
    const text = await response.clone().text().catch(() => '');
    invalid = isVeSessionInvalidResponse(text, response.url);
  }
  if (!invalid || !await reauthenticateVeSessionOnly()) return response;
  return fetchVeWithAuthRetry(url, options, true);
}

globalThis.isVeSessionInvalidResponse = isVeSessionInvalidResponse;
globalThis.reauthenticateVeSessionOnly = reauthenticateVeSessionOnly;
globalThis.fetchVeWithAuthRetry = fetchVeWithAuthRetry;

async function loadSaveUploadsEnabledSetting() {
  try {
    const data = await chrome.storage.local.get(['saveUploadedFilesEnabled', 'downloadInExtensionEnabled']);
    window.saveUploadedFilesEnabled = data.saveUploadedFilesEnabled === undefined
      ? true
      : !!data.saveUploadedFilesEnabled;
    window.downloadInExtensionEnabled = data.downloadInExtensionEnabled !== false;
  } catch {
    window.saveUploadedFilesEnabled = true;
    window.downloadInExtensionEnabled = true;
  }
  const input = document.getElementById('save-uploads-enabled');
  if (input instanceof HTMLInputElement) input.checked = !!window.saveUploadedFilesEnabled;
  const downloadInput = document.getElementById('download-in-extension-enabled');
  if (downloadInput instanceof HTMLInputElement) {
    downloadInput.checked = window.downloadInExtensionEnabled;
    downloadInput.addEventListener('change', () => {
      window.downloadInExtensionEnabled = downloadInput.checked;
      chrome.storage.local.set({ downloadInExtensionEnabled: downloadInput.checked });
    });
  }
}

const trackedExpandableMedia = new WeakSet();
const pendingExpandableMediaMeasurements = new WeakSet();
function applyExpandableAutoToggle(root = document) {
  const boxes = root instanceof Element && root.matches('.expandable-box')
    ? [root]
    : root.querySelectorAll('.expandable-box');
  boxes.forEach((box) => {
    if (!(box instanceof HTMLElement)) return;
    // Hidden overdue/done groups cannot be measured reliably; they are measured after the group is expanded and rerendered.
    if (!box.getClientRects().length) return;
    const body = box.querySelector('.expandable-body');
    if (!(body instanceof HTMLElement)) return;
    body.querySelectorAll('img').forEach((image) => {
      if (!(image instanceof HTMLImageElement) || trackedExpandableMedia.has(image)) return;
      trackedExpandableMedia.add(image);
      image.addEventListener('load', () => scheduleExpandableMediaMeasurement(image), { once: true });
      image.addEventListener('error', () => scheduleExpandableMediaMeasurement(image), { once: true });
      if (image.complete) scheduleExpandableMediaMeasurement(image);
    });
    const collapsedLines = box.classList.contains('expandable-box--replay')
      ? window.replayDetailCollapsedLines
      : window.homeworkDetailCollapsedLines;
    const visibleLimit = detailVisibleMaxHeight(collapsedLines);
    const prev = body.style.maxHeight;
    const prevHeight = body.style.height;
    const prevOverflow = body.style.overflow;
    const prevTransition = body.style.transition;
    // Measure natural content at the current width, without a stale animated
    // height or a scrollbar changing the wrapping width during measurement.
    body.style.transition = 'none';
    body.style.height = 'auto';
    body.style.overflow = 'hidden';
    body.style.maxHeight = 'none';
    const fullHeight = body.getBoundingClientRect().height;
    body.style.maxHeight = visibleLimit;
    const canFitInCollapsed = collapsedLines === null || fullHeight <= body.getBoundingClientRect().height + 2;
    box.classList.toggle('no-toggle', canFitInCollapsed);
    if (canFitInCollapsed) {
      box.classList.remove('expanded');
      box.dataset.expanded = '0';
    }
    body.style.maxHeight = box.classList.contains('expanded') || box.__detailCollapseState || box.__detailExpandState
      ? prev : visibleLimit;
    body.style.overflow = prevOverflow;
    body.style.height = prevHeight;
    body.style.transition = prevTransition;
  });
}

function scheduleExpandableMediaMeasurement(media) {
  if (!(media instanceof HTMLElement)) return;
  const box = media.closest('.expandable-box');
  if (!(box instanceof HTMLElement) || pendingExpandableMediaMeasurements.has(box)) return;
  pendingExpandableMediaMeasurements.add(box);
  requestAnimationFrame(() => {
    pendingExpandableMediaMeasurements.delete(box);
    if (!box.isConnected) return;
    applyExpandableAutoToggle(box);
  });
}

if (courseListDiv) {
  const onExpandableMediaSettled = (event) => {
    const target = event.target;
    if (target instanceof HTMLImageElement && target.closest('.expandable-body')) {
      scheduleExpandableMediaMeasurement(target);
    }
  };
  courseListDiv.addEventListener('load', onExpandableMediaSettled, true);
  courseListDiv.addEventListener('error', onExpandableMediaSettled, true);
}

async function loadPlatformVisibleFromStorage() {
  try {
    const data = await chrome.storage.local.get(['platformVisible', 'platformButtonTextAction']);
    applyPlatformButtonTextAction(data.platformButtonTextAction);
    window.platformVisible = sanitizePlatformVisible(data?.platformVisible, DEFAULT_PLATFORM_VISIBLE);
  } catch {
    window.platformVisible = { ...DEFAULT_PLATFORM_VISIBLE };
  }
  applyPlatformVisibility();
}

// -------------------- Login --------------------
function getLoginFallbackUsername(targetUsername = '') {
  const target = String(targetUsername || '').trim();
  const pendingFrom = String(pendingUsernameChange?.from || '').trim();
  if (pendingFrom && pendingFrom !== target) return pendingFrom;
  const last = String(lastValidUsername || '').trim();
  if (last && last !== target) return last;
  const newest = normalizeLoginAccountHistoryList(loginAccountHistory)[0] || null;
  const remembered = String(newest?.userId || newest?.loginName || '').trim();
  if (remembered && remembered !== target) return remembered;
  return '';
}

async function restoreLoginFallbackUsername(targetUsername = '') {
  const fallback = getLoginFallbackUsername(targetUsername);
  if (!fallback) return '';
  usernameInput.value = fallback;
  await setLocal('username', fallback);
  lastValidUsername = fallback;
  pendingUsernameChange = null;
  resetAccountSwitchInterruption();
  const localInfo = findLoginAccountRecord(fallback);
  setWelcomeMessage(localInfo || null);
  renderLoginAccountHistorySelect(fallback);
  updateJsessionidState();
  return fallback;
}

async function validateUsernameBeforeLoginStart(userId, { signal } = {}) {
  const uid = String(userId || '').trim();
  if (!uid) return { ok: false, status: 'empty', message: '请输入账号' };
  if (signal?.aborted) return { ok: false, status: 'cancelled', message: '已取消' };
  try {
    await globalThis.BjtuAccountLogin?.ensureInitialized?.({ showProgress: true });
  } catch {
    return { ok: false, status: 'unknown', message: '账号列表初始化失败' };
  }
  if (signal?.aborted) return { ok: false, status: 'cancelled', message: '已取消' };
  const info = await getLocalAccountInfo(uid);
  return { ok: true, status: 'needs-post-login', info, accountMissing: !info };
}

function hideLoginModal() {
  loginModal.style.display = 'none';
}

function showLoginCredentialEvents(result) {
  const types = new Set((Array.isArray(result?.credentialEvents) ? result.credentialEvents : [])
    .map((event) => String(event?.type || '')));
  if (types.has('quickUsername-cleared') && types.has('password-cleared')) {
    showToast('极速登录凭据和保存的密码均已失效，已从本地账号中清除', 'warning', 4200);
  } else if (types.has('quickUsername-cleared')) {
    showToast('极速登录凭据已失效，已清除该账号的 quickUsername', 'warning', 4200);
  } else if (types.has('password-cleared')) {
    showToast('保存的密码已失效，已清除该账号的 password', 'warning', 4200);
  }
}

function dismissLoginModal({ abort = true } = {}) {
  hideLoginModal();
  if (abort) {
    try { loginAbortController?.abort(); } catch { /* ignore */ }
    loginAbortController = null;
    if (isLoginInProgress) loginCancelRequested = true;
  }
  if (pendingUsernameChange) {
    const backTo = String(pendingUsernameChange.from || '').trim();
    if (backTo) {
      syncAccountInfoAndReloadVeCourses({
        userId: backTo,
        reloadCourses: false,
        reloadResourceSpace: true
      }).catch(() => { });
    }
  }
}

if (loginModal) {
  loginModal.addEventListener('mousedown', (e) => {
    loginModal.dataset.mdownMask = e.target === loginModal ? '1' : '0';
  });
  loginModal.addEventListener('mouseup', (e) => {
    if (e.target === loginModal && loginModal.dataset.mdownMask === '1') {
      dismissLoginModal();
    }
    delete loginModal.dataset.mdownMask;
  });
}

const loginModalClose = document.getElementById('login-modal-close');
if (loginModalClose instanceof HTMLButtonElement) {
  loginModalClose.addEventListener('click', () => dismissLoginModal());
}

async function handleLoginSuccess(username, { reloadPlatform = true, userInfo } = {}) {
  if (!isPlatformEnabled('ve')) {
    window.platformEnabled.ve = true;
    savePlatformEnabledToStorage().catch(() => { });
  }
  if (reloadPlatform) {
    window.platformLoadedOnce.ve = false;
    setPlatformLoginState('ve', 'checking');
  }
  isLoginSessionValid = true;
  loginCancelRequested = false;
  hideLoginModal();
  await syncJsessionidToUi();

  let finalUser = String(username || '').trim();
  usernameInput.value = finalUser;
  if (userInfo !== undefined) currentVeAccountInfo = userInfo;
  renderLoginAccountHistorySelect(finalUser);
  window.currentAccountLoginName = finalUser;
  suppressedUsernameChangeValue = finalUser;
  updateJsessionidState();

  if (reloadPlatform) runPendingLoginCallbacks();
  showToast('智慧课程平台 登录成功', 'success');

  if (reloadPlatform) {
    await loadAutoLoadCourseResourcesSetting().catch(() => { });
    await reloadVePlatformFromSession({
      reloadCourses: true,
      reloadResourceSpace: true,
      knownUserInfo: userInfo
    }).catch(() => { });
  } else {
    if (isPlatformEnabled('ve')) setPlatformLoginState('ve', 'online');
    await syncJsessionidToUi().catch(() => { });
  }
}

async function captchaModuleManifestExists() {
  try {
    const response = await fetch(chrome.runtime.getURL('modules/captcha/module.json'), { cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  }
}

async function openCaptchaOptionsFromApp() {
  if (!(await captchaModuleManifestExists())) return false;
  const assets = globalThis.BjtuCaptchaAssets;
  const opener = typeof assets?.openOptionsPopup === 'function'
    ? assets.openOptionsPopup
    : null;
  const result = opener
    ? await opener.call(assets, { from: 'app' })
    : null;
  return result?.completed === true;
}

function doLoginFlow(options = {}) {
  if (activeLoginFlowPromise) return activeLoginFlowPromise;
  activeLoginFlowPromise = runLoginFlow(options).finally(() => {
    activeLoginFlowPromise = null;
  });
  return activeLoginFlowPromise;
}

async function runLoginFlow({ reloadPlatform = true, skipOnlineCheck = false, passwordOnly = false } = {}) {
  if (isLoginInProgress) return { ok: false, reason: 'busy', message: '已有登录流程正在进行' };
  const username = String(usernameInput.value || '').trim();
  if (!username) {
    showToast('请输入账号，或改为填写 JSESSIONID', 'warning');
    return { ok: false, reason: 'empty', message: '请输入账号' };
  }
  if (!skipOnlineCheck) {
    const confirmed = await confirmVeSessionLogin(username);
    if (!confirmed) {
      showToast('已取消登录', 'warning');
      return { ok: false, reason: 'cancelled', message: '已取消登录' };
    }
  }

  loginFlowUsernameSet = true;
  usernameChangeVersion += 1;
  try { usernameChangeAbortController?.abort(); } catch { }
  if (reloadPlatform) prioritizeAccountSwitch();
  const platformVersion = Number(window.platformLoadVersion.ve || 0);
  const wasSwitchingAccount = !!pendingUsernameChange;
  let restoredAfterFailure = false;
  const restoreAfterFailure = async () => {
    if (restoredAfterFailure) return;
    restoredAfterFailure = true;
    await restoreLoginFallbackUsername(username);
  };

  if (loginBtn) {
    loginBtn.disabled = true;
    loginBtn.style.opacity = '0.7';
    loginBtn.innerHTML = '登录中… <span class="spinner"></span>';
  }
  isLoginInProgress = true;
  loginCancelRequested = false;
  loginAbortController = new AbortController();
  const signal = loginAbortController.signal;

  try {
    showToast('正在读取账号列表…', 'info', 0);
    const initialInitializationResult = await globalThis.BjtuAccountLogin.ensureInitialized({ showProgress: true });
    if (signal.aborted || loginCancelRequested) return { ok: false, reason: 'cancelled', message: '登录已取消' };

    let account = await getLocalAccountInfo(username);
    let manualPassword = '';
    let manualPasswordPlain = '';
    let manualPasscode = '';
    let allowStoredCredentials = initialInitializationResult?.skipped !== true;
    let skipLoginRequestOnce = false;
    let recoveryMessage = account
      ? '账号或密码错误，请重新初始化账号列表或手动输入密码。'
      : '账号不在本地账号列表中，请重新初始化账号列表或手动输入密码。';

    while (true) {
      if (signal.aborted || loginCancelRequested) return { ok: false, reason: 'cancelled', message: '登录已取消' };

      const submittedPassword = manualPassword;
      const submittedPasswordPlain = manualPasswordPlain;
      const submittedPasscode = manualPasscode;
      manualPassword = '';
      manualPasswordPlain = '';
      manualPasscode = '';
      showToast('智慧课程平台 正在登录…', 'info', 0);
      let result;
      if (skipLoginRequestOnce) {
        skipLoginRequestOnce = false;
        result = {
          ok: false,
          reason: account ? 'needs-password' : 'account-not-found',
          message: recoveryMessage
        };
      } else {
        result = await globalThis.BjtuAccountLogin.login(username, {
          signal,
          password: submittedPassword,
          passwordPlain: submittedPasswordPlain,
          passcode: submittedPasscode,
          skipCurrentCheck: true,
          passwordOnly,
          allowStoredCredentials
        });
        if (signal.aborted || loginCancelRequested) return { ok: false, reason: 'cancelled', message: '登录已取消' };
        showLoginCredentialEvents(result);
        if (Array.isArray(result?.credentialEvents) && result.credentialEvents.length) {
          account = await getLocalAccountInfo(username);
        }
      }

      if (result?.ok) {
        if (reloadPlatform && platformVersion !== Number(window.platformLoadVersion.ve || 0)) {
          return { ok: false, reason: 'cancelled', message: '平台加载已取消' };
        }
        const resultLoginName = String(result?.userInfo?.loginName || '').trim();
        if (resultLoginName && resultLoginName !== username) {
          await restoreAfterFailure();
          const mismatchResult = {
            ...result,
            ok: false,
            reason: 'account-mismatch',
            account: username,
            actualAccount: resultLoginName,
            message: `登录响应账号为 ${resultLoginName}，目标账号 ${username} 未登录成功`
          };
          showToast(mismatchResult.message, 'error', 3500);
          return mismatchResult;
        }
        window.dispatchEvent(new CustomEvent('bjtu-ve-login-success', {
          detail: { account: username }
        }));
        await handleLoginSuccess(username, { reloadPlatform, userInfo: result.userInfo });
        return { ...result, account: username };
      }
      if (result?.reason === 'captcha') {
        showToast('验证码错误，正在重新识别…', 'warning', 1800);
        manualPassword = submittedPassword;
        manualPasswordPlain = submittedPasswordPlain;
        continue;
      }
      if (result?.reason === 'captcha-module-missing'
          || result?.reason === 'captcha-resources-missing'
          || /本地验证码识别模块未安装/i.test(String(result?.message || ''))) {
        if (await openCaptchaOptionsFromApp()) {
          continue;
        }
        recoveryMessage = '本地验证码识别模块未安装，请手动输入验证码后继续登录。';
      }
      if (result?.reason === 'locked' || result?.reason === 'password-reset') {
        if (result.reason === 'password-reset') {
          const resetUrl = BASE_VE + 'CheckEmail.shtml?method=resetPassword&username=' + encodeURIComponent(username);
          chrome.tabs.create({ url: resetUrl, active: true })
            .then((tab) => groupBjtuOpenedTab(tab?.id))
            .catch(() => { });
        }
        await restoreAfterFailure();
        showToast('智慧课程平台 ' + (result.message || '登录失败'), 'error', 4000);
        return { ...result, account: username };
      }
      if (!['credential', 'account-not-found', 'needs-password', 'captcha-required',
        'captcha-module-missing', 'captcha-resources-missing'].includes(result?.reason)) {
        await restoreAfterFailure();
        showToast('智慧课程平台 ' + (result?.message || '登录失败'), 'error', 3000);
        return { ...result, account: username };
      }

      recoveryMessage = result?.message || recoveryMessage;
      const startManualWithCaptcha = ['captcha-required', 'captcha-module-missing',
        'captcha-resources-missing'].includes(result?.reason);
      let captchaImageUrl = '';
      if (startManualWithCaptcha) {
        try {
          captchaImageUrl = await globalThis.BjtuAccountLogin.getCaptchaImageDataUrl();
        } catch (error) {
          await restoreAfterFailure();
          showToast('验证码图片获取失败：' + String(error?.message || error), 'error', 3000);
          return { ok: false, reason: 'captcha-image', account: username, message: String(error?.message || error) };
        }
      }
      const fallbackPassword = submittedPassword
        || (account?.password && typeof strEnc === 'function' ? strEnc(account.password) : '');
      const recoveryTitle = document.getElementById('account-recovery-title');
      if (recoveryTitle instanceof HTMLElement) {
        recoveryTitle.textContent = result?.captchaRejected === true ? '验证码错误' : '账号或密码错误';
      }
      const recovery = await globalThis.BjtuAccountLogin.requestRecovery(username, recoveryMessage, {
        requireCaptcha: true,
        startManual: startManualWithCaptcha,
        captchaImageUrl,
        fallbackPassword
      });
      if (signal.aborted || loginCancelRequested) return { ok: false, reason: 'cancelled', account: username, message: '登录已取消' };
      if (recovery?.action === 'cancel') {
        await restoreAfterFailure();
        showToast('智慧课程平台 登录失败，已恢复原账号', 'warning', 2200);
        return { ok: false, reason: 'cancelled', account: username, message: '用户已取消登录' };
      }
      if (recovery?.action === 'reinitialize') {
        try {
          const initializationResult = await globalThis.BjtuAccountLogin.initialize({ force: true, showProgress: true });
          if (initializationResult?.skipped === true) {
            allowStoredCredentials = false;
            skipLoginRequestOnce = true;
            continue;
          }
          account = await getLocalAccountInfo(username);
          recoveryMessage = account
            ? '账号或密码错误，请重新初始化账号列表或手动输入密码。'
            : '账号不在本地账号列表中，请重新初始化账号列表或手动输入密码。';
          allowStoredCredentials = true;
          if (account) {
            showToast('智慧课程平台 账号列表已更新，正在重新登录…', 'info', 0);
          }
        } catch (error) {
          recoveryMessage = '账号列表初始化失败：' + String(error?.message || error);
        }
        continue;
      }
      if (recovery?.action === 'password' && recovery.password) {
        manualPassword = String(recovery.password).trim();
        manualPasswordPlain = String(recovery.passwordPlain || '');
        manualPasscode = String(recovery.passcode || '').trim();
        allowStoredCredentials = true;
      }
    }
  } catch (error) {
    if (signal.aborted || loginCancelRequested) return { ok: false, reason: 'cancelled', account: username, message: '登录已取消' };
    console.error('Login error:', error);
    await restoreAfterFailure();
    showToast('智慧课程平台 登录过程中出现异常：' + String(error?.message || error), 'error', 3500);
    return { ok: false, reason: 'error', account: username, message: String(error?.message || error) };
  } finally {
    const switchModalClosed = !loginModal || loginModal.style.display === 'none';
    if (wasSwitchingAccount && pendingUsernameChange && switchModalClosed) {
      if (isPlatformEnabled('ve')) {
        try { await loadCourses(); } catch { }
      }
      try { await loadResourceSpaceForCurrentAccount(); } catch { }
      window.syncRightColumnResizer?.();
    }
    isLoginInProgress = false;
    loginFlowUsernameSet = false;
    loginAbortController = null;
    if (loginBtn) {
      loginBtn.disabled = false;
      loginBtn.style.opacity = '1';
      loginBtn.innerHTML = '登录';
    }
  }
}

// -------------------- Courses / Homework / Videos --------------------
function normalizeCourseNumToken(v) {
  return String(v || '').trim().toUpperCase();
}

function normalizeTail10Token(v) {
  const t = normalizeCourseNumToken(v).replace(/[^A-Z0-9]/g, '');
  return t.length > 10 ? t.slice(-10) : t;
}

function getVeCourseSeq10(course) {
  const fzId = course?.fz_id || course?.fzId || course?.xkhId || course?.xkh_id || '';
  const fromFzId = normalizeTail10Token(fzId);
  if (fromFzId) return fromFzId;
  const fallback = course?.course_num || course?.courseNum || course?.courseNo
    || course?.course_id || course?.courseId || course?.id || course?.cId || '';
  return normalizeTail10Token(fallback);
}

function collectVeFzIdTail10Map(courses) {
  const result = new Map();
  (courses || []).forEach((course) => {
    const courseId = course.id || course.cId || course.courseId || course.course_id;
    const fzId = course?.fz_id || course?.fzId || course?.xkhId || course?.xkh_id || '';
    const seq10 = normalizeTail10Token(fzId);
    if (courseId && seq10) result.set(seq10, { courseId, fzId });
  });
  return result;
}

function normalizeCourseNameToken(v) {
  return String(v || '')
    .replace(/\s+/g, '')
    .replace(/[()（）\[\]【】{}<>《》:：·、,，.。!！?？'"`~_^\\/|-]/g, '')
    .trim()
    .toUpperCase();
}


function todayEndDateTimeString() {
  const now = new Date();
  return formatMrjzyDateTime(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59));
}

function parseDeadlineToTs(v) {
  // Classification, countdowns and expiry effects must agree. Replacing every
  // period turns SQL timestamps such as "10:00:00.0" into a timezone suffix.
  const ts = BjtuColors.deadlineTime(v);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

function isDeadlinePassed(v) {
  const ts = parseDeadlineToTs(v);
  return !!(ts && ts <= Date.now());
}

document.addEventListener('bjtu-homework-expired', (event) => {
  const courseIds = event.detail.courseIds;
  for (const courseId of courseIds) {
    if (courseId.startsWith('mooc-') || courseId.startsWith('xuetangx-') || courseId.startsWith('citel-') || courseId.startsWith('phyvlab-')) continue;
    renderHomeworkList(courseId);
    updateCourseCardRank(courseId);
  }
  if (courseIds.some((id) => id.startsWith('mooc-'))) window.BjtuMoocPlatform.render();
  if (courseIds.some((id) => id.startsWith('xuetangx-'))) window.BjtuXuetangxPlatform.render();
  if (courseIds.some((id) => id.startsWith('citel-'))) window.BjtuCitelPlatform?.render();
  if (courseIds.some((id) => id.startsWith('phyvlab-'))) window.BjtuPhyvlabPlatform?.render();
});

function sortHomeworkItemsByDeadline(items, pickDeadline) {
  const list = Array.isArray(items) ? items.slice() : [];
  return list
    .map((it, idx) => {
      const raw = pickDeadline ? pickDeadline(it) : '';
      const ts = parseDeadlineToTs(raw);
      return {
        it,
        idx,
        ts: ts > 0 ? ts : Number.MAX_SAFE_INTEGER
      };
    })
    .sort((a, b) => {
      if (a.ts !== b.ts) return a.ts - b.ts;
      return a.idx - b.idx;
    })
    .map((x) => x.it);
}

function isNativeHomeworkDone(hw) {
  const subStatus = String(hw?.subStatus ?? hw?.sub_status ?? '').trim();
  const subTime = String(hw?.subTime ?? hw?.sub_time ?? '').trim();
  return (subStatus && subStatus !== '未提交') || !!subTime;
}

function isNativeHomeworkPending(hw) {
  const deadline = hw?.end_time ?? hw?.endTime ?? '';
  return !isNativeHomeworkDone(hw) && !isDeadlinePassed(deadline);
}

function isNativeHomeworkOverdue(hw) {
  const deadline = hw?.end_time ?? hw?.endTime ?? '';
  return !isNativeHomeworkDone(hw) && isDeadlinePassed(deadline);
}

function ensureCourseCardState(courseId) {
  if (!window.courseCardStateById[courseId]) {
    window.courseCardStateById[courseId] = {
      allHomeworkCount: 0,
      pendingHomeworkCount: 0,
      pendingEarliestTs: 0,
      overdueHomeworkCount: 0,
      overdueEarliestTs: 0,
      hasReplay: false,
      replayListLoading: false,
      hasCourseware: false,
      coursewareListLoading: false
    };
  }
  return window.courseCardStateById[courseId];
}

function calcCourseRank(state) {
  if ((state?.pendingHomeworkCount || 0) > 0) return 0;
  if ((state?.overdueHomeworkCount || 0) > 0) return 1;
  if ((state?.allHomeworkCount || 0) > 0) return 2;
  const hasReplay = !!state?.hasReplay && !state?.replayListLoading;
  const hasCourseware = !!state?.hasCourseware && !state?.coursewareListLoading;
  if (hasReplay && hasCourseware) return 3;
  if (hasReplay) return 4;
  if (hasCourseware) return 5;
  return 9;
}

function compareCourseCards(a, b) {
  const ra = Number(a.dataset.rank || 7);
  const rb = Number(b.dataset.rank || 7);
  if (ra !== rb) return ra - rb;

  if (ra === 0 && rb === 0) {
    const ida = String(a.id || '').startsWith('course-') ? String(a.id).slice(7) : '';
    const idb = String(b.id || '').startsWith('course-') ? String(b.id).slice(7) : '';
    const stateTsA = Number(window.courseCardStateById?.[ida]?.pendingEarliestTs || 0);
    const stateTsB = Number(window.courseCardStateById?.[idb]?.pendingEarliestTs || 0);
    const tsa = stateTsA || Number(a.dataset.pendingEarliestTs || 0);
    const tsb = stateTsB || Number(b.dataset.pendingEarliestTs || 0);
    const va = tsa > 0 ? tsa : Number.MAX_SAFE_INTEGER;
    const vb = tsb > 0 ? tsb : Number.MAX_SAFE_INTEGER;
    if (va !== vb) return va - vb;
  }

  if (ra === 1 && rb === 1) {
    const ida = String(a.id || '').startsWith('course-') ? String(a.id).slice(7) : '';
    const idb = String(b.id || '').startsWith('course-') ? String(b.id).slice(7) : '';
    const tsa = Number(window.courseCardStateById?.[ida]?.overdueEarliestTs || 0);
    const tsb = Number(window.courseCardStateById?.[idb]?.overdueEarliestTs || 0);
    const va = tsa > 0 ? tsa : Number.MAX_SAFE_INTEGER;
    const vb = tsb > 0 ? tsb : Number.MAX_SAFE_INTEGER;
    if (va !== vb) return va - vb;
  }

  const oa = Number(a.dataset.order || 0);
  const ob = Number(b.dataset.order || 0);
  return oa - ob;
}

function sortCourseCardsInContainer(container, cards) {
  const sortedCards = cards.slice().sort(compareCourseCards);
  const unchanged = cards.length === sortedCards.length && cards.every((c, idx) => c === sortedCards[idx]);
  if (unchanged) return false;
  sortedCards.forEach((card) => container.appendChild(card));
  return true;
}

function sortCourseCards() {
  return preserveCoursePlatformScroll(sortCourseCardsNow);
}

function sortCourseCardsNow() {
  if (!courseListDiv) return;
  if (shouldSuspendCourseHelperLayoutWork()) {
    courseHelperLayoutWorkPending = true;
    return;
  }
  let changed = false;
  if (shouldUseCoursePlatformColumns()) {
    courseListDiv.querySelectorAll('.platform-course-column-body').forEach((body) => {
      const cards = Array.from(body.querySelectorAll(':scope > .file-item[data-course-rankable="1"]'));
      changed = sortCourseCardsInContainer(body, cards) || changed;
    });
  } else {
    const cards = Array.from(courseListDiv.querySelectorAll('.file-item[data-course-rankable="1"]'));
    changed = sortCourseCardsInContainer(courseListDiv, cards);
  }
  if (changed) syncCourseActionLoadingSpinnerPhase();
}

function hasCourseActionButtonAnimationActive() {
  return !!courseListDiv.querySelector('button[data-action="videos"].replay-list-loading, button[data-action="videos"].replay-link-progress, button[data-action="courseware"].courseware-list-loading, button[data-action="courseware"].courseware-link-progress');
}

function sortCourseCardsWithGuard({ deferWhileActionAnimating = false } = {}) {
  if (deferWhileActionAnimating && hasCourseActionButtonAnimationActive()) {
    window.courseCardSortPending = true;
    return;
  }
  window.courseCardSortPending = false;
  sortCourseCards();
}

function flushPendingCourseCardSortIfIdle() {
  if (!window.courseCardSortPending) return;
  if (hasCourseActionButtonAnimationActive()) return;
  window.courseCardSortPending = false;
  sortCourseCards();
}

function updateCourseCardRank(courseId, { deferWhileActionAnimating = false } = {}) {
  const card = document.getElementById(`course-${courseId}`);
  if (!card) return;
  const state = ensureCourseCardState(courseId);
  card.dataset.rank = String(calcCourseRank(state));
  sortCourseCardsWithGuard({ deferWhileActionAnimating });
}

function isAnyExternalPlatformChecking() {
  return !!(
    isPlatformEnabled('ykt') && window.platformLoginState?.ykt === 'checking'
    || isPlatformEnabled('mrjzy') && window.platformLoginState?.mrjzy === 'checking'
    || isPlatformEnabled('jlgj') && window.platformLoginState?.jlgj === 'checking'
    || isPlatformEnabled('mooc') && window.platformLoginState?.mooc === 'checking'
    || isPlatformEnabled('xuetangx') && window.platformLoginState?.xuetangx === 'checking'
    || isPlatformEnabled('citel') && window.platformLoginState?.citel === 'checking'
    || isPlatformEnabled('phyvlab') && window.platformLoginState?.phyvlab === 'checking'
  );
}


function completeExternalLoginAssist(platform, forceReload = true) {
  const p = normalizePlatformId(platform);
  if (!['ykt', 'mrjzy', 'jlgj', 'mooc'].includes(p)) return;
  // A login window can finish after the user has disabled this platform.
  if (!isPlatformEnabled(p)) return;
  window.platformInteractiveLoginPending[p] = false;
  setPlatformLoginState(p, 'checking');
  triggerExternalPlatformLoad(p, forceReload);
}

function showPlatformNeedLoginToast(platform) {
  const p = String(platform || '').trim();
  if (!PLATFORM_IDS.includes(p)) return;
  if (!window.__platformOfflineToastById) window.__platformOfflineToastById = {};
  const now = Date.now();
  const lastAt = Number(window.__platformOfflineToastById[p] || 0);
  if (now - lastAt < 6000) return;
  window.__platformOfflineToastById[p] = now;

  showToast(globalThis.BjtuPlatformLoginUi.loginRequiredHtml(p), 'warning', 3200, true);
}

function setPlatformLoginState(platform, state) {
  const p = normalizePlatformId(platform);
  const prev = String(window.platformLoginState?.[p] || '').trim();
  const s = ['online', 'offline', 'unselected'].includes(state) ? state : 'checking';
  if (s !== 'online') invalidateFullscreenCourseCacheCompletion(p);
  window.platformLoginState[p] = s;
  if (p === 've') renderLoginAccountHistorySelect();
  if (p === 've' && s === 'online') window.platformInteractiveLoginPending.ve = false;
  window.dispatchEvent(new CustomEvent('bjtu-platform-login-state-change', {
    detail: { platform: p, state: s, previousState: prev }
  }));
  if (s !== 'online') delete window.platformContentLoadProgress[p];
  if (p === 'ykt' && s === 'online') {
    window.platformInteractiveLoginPending.ykt = false;
    closeYktLoginAssistPopup(false);
  }
  if (p === 'mrjzy' && s === 'online') {
    window.platformInteractiveLoginPending.mrjzy = false;
    closeMrjzyLoginAssistPopup(false);
  }
  if (p === 'jlgj' && s === 'online') {
    window.platformInteractiveLoginPending.jlgj = false;
    closeJlgjLoginAssistPopup(false);
  }
  if (p === 'mooc' && s === 'online') {
    window.platformInteractiveLoginPending.mooc = false;
    closeMoocLoginAssistPopup(false);
  }
  if (p === 'xuetangx' && s === 'online') {
    window.platformInteractiveLoginPending.xuetangx = false;
  }
  if (p === 'citel' && s === 'online') window.platformInteractiveLoginPending.citel = false;
  if (p === 'phyvlab' && s === 'online') window.platformInteractiveLoginPending.phyvlab = false;
  if (s === 'online' || s === 'offline') {
    window.platformLoginChecked[p] = true;
  }
  window.platformNeedLogin[p] = isPlatformEnabled(p) && s === 'offline';
  if (window.platformNeedLogin[p] && s === 'offline' && prev !== 'offline') {
    showPlatformNeedLoginToast(p);
  }
  if (s === 'offline') {
    disablePlatformAfterLoginFailure(p);
  }
  refreshPlatformLoginTip();
  updateCourseListEmptyPlaceholder();
  if (s === 'online' || s === 'offline') {
    scheduleFullscreenCourseCacheSave(300);
  }
  if (!isAnyExternalPlatformChecking()) {
    flushPendingCourseCardSortIfIdle();
  }
}

async function waitForPlatformDataReady(platform, timeoutMs = 120000) {
  const p = normalizePlatformId(platform);
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 120000);
  while (Date.now() < deadline) {
    const state = String(window.platformLoginState?.[p] || 'checking');
    if (state === 'offline') return false;
    const pending = window.platformLoadPromises?.[p];
    if (pending && typeof pending.then === 'function') {
      const remaining = Math.max(1, deadline - Date.now());
      await Promise.race([
        Promise.resolve(pending).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 1000)))
      ]);
    }
    const progress = window.platformContentLoadProgress?.[p];
    const progressFinished = !(Number(progress?.total) > 0 && Number(progress?.completed) < Number(progress?.total));
    if (String(window.platformLoginState?.[p] || '') === 'online'
      && window.platformLoadedOnce?.[p] === true
      && progressFinished
      && window.platformLoadPending?.[p] !== true
      && window.platformLoadPromises?.[p] === pending) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}
window.waitForPlatformDataReady = waitForPlatformDataReady;

// login 操作只负责启用尚未启用的平台。已经启用时返回当前页面快照，
// 避免再次触发平台加载、登录弹窗或账号切换。
function getEnabledPlatformLoginResult(platform) {
  const p = normalizePlatformId(platform);
  const loginState = String(window.platformLoginState?.[p] || 'checking');
  const progress = window.platformContentLoadProgress?.[p];
  const progressFinished = !(Number(progress?.total) > 0 && Number(progress?.completed) < Number(progress?.total));
  const ready = loginState === 'online'
    && window.platformLoadedOnce?.[p] === true
    && progressFinished
    && window.platformLoadPending?.[p] !== true;
  return {
    ok: true,
    enabled: true,
    alreadyEnabled: true,
    loggedIn: loginState === 'online',
    ready,
    loginState,
    message: ready ? '平台已启用，数据已加载完毕' : '平台已启用，不重复触发登录'
  };
}
window.getEnabledPlatformLoginResult = getEnabledPlatformLoginResult;

const platformApiRefreshes=new Map();
async function applyPlatformLoginOptions(platform,args={}){
  const p=normalizePlatformId(platform);
  if(!PLATFORM_IDS.includes(p))throw new Error('未知课程平台');
  if(args.status===false){
    platformApiRefreshes.delete(p);
    if(isPlatformEnabled(p))togglePlatformSelection(p,{interactive:false,persist:false});
    await savePlatformEnabledToStorage();
    return {ok:true};
  }
  if(!isPlatformEnabled(p))return {ok:false,message:'平台已关闭，请重新登录'};
  if(platformApiRefreshes.has(p))return platformApiRefreshes.get(p);
  const promise=(async()=>{
    invalidateFullscreenCourseCacheCompletion(p);
    const loading=p==='ve'?loadCourses():triggerExternalPlatformLoad(p,true);
    const version=window.platformLoadVersion?.[p];
    await loading;
    if(p==='ve')await window.veHomeworkLoadPromise;
    if(!isPlatformEnabled(p)||version!==window.platformLoadVersion?.[p])return {ok:false,message:'平台刷新已取消或被新的加载取代'};
    const result=await waitForPlatformLoginResult(p,args.timeoutMs);
    if(!result.ok)return result;
    // Cache completeness also includes optional scores/attachment prefetches;
    // it is not the success condition of a course/homework-list refresh.
    if(p==='ve'&&window.veCacheCourseSource?.homeworkListFailures?.size){
      return {ok:false,message:`有 ${window.veCacheCourseSource.homeworkListFailures.size} 门课程的作业列表获取失败，请重试`};
    }
    return {ok:true};
  })().finally(()=>{if(platformApiRefreshes.get(p)===promise)platformApiRefreshes.delete(p);});
  platformApiRefreshes.set(p,promise);return promise;
}
globalThis.applyPlatformLoginOptions=applyPlatformLoginOptions;

// 等待某个平台登录流程结束，登录成功后还要等课程和作业数据完全加载。
// 供各平台页面桥的 login 操作调用。
async function waitForPlatformLoginResult(platform, timeoutMs = 120000) {
  const p = normalizePlatformId(platform);
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 120000);
  const waitForStateChange = (waitMs) => new Promise((resolve) => {
    let timer = 0;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('bjtu-platform-login-state-change', onStateChange);
    };
    const onStateChange = (event) => {
      if (String(event?.detail?.platform || '') !== p) return;
      cleanup();
      resolve();
    };
    window.addEventListener('bjtu-platform-login-state-change', onStateChange);
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(1, Number(waitMs) || 1));
  });
  while (Date.now() < deadline) {
    const state = String(window.platformLoginState?.[p] || 'checking');
    if (state === 'online') {
      const ready = await waitForPlatformDataReady(p, deadline - Date.now());
      const finalState = String(window.platformLoginState?.[p] || 'checking');
      if (ready && finalState === 'online') {
        return { ok: true, loggedIn: true, ready: true, loginState: finalState, message: '登录成功，平台数据已加载完毕' };
      }
      if (finalState === 'offline') return { ok: false, message: '登录失败' };
      return { ok: false, loggedIn: true, ready: false, loginState: finalState, message: '已登录，但等待平台数据加载超时' };
    }
    if (state === 'offline' && !window.platformInteractiveLoginPending?.[p]) {
      return { ok: false, message: '登录失败' };
    }
    await waitForStateChange(Math.min(1500, deadline - Date.now()));
  }
  const finalState = String(window.platformLoginState?.[p] || 'checking');
  return {
    ok: false,
    loggedIn: finalState === 'online',
    ready: false,
    loginState: finalState,
    message: finalState === 'online' ? '已登录，但等待平台数据加载超时' : '等待登录超时，请在助手页面完成登录后重试'
  };
}

// 把扩展在后台打开的登录/请求页面归入「BJTU 课程助手」标签分组（复用已存在的分组）。
async function groupBjtuOpenedTab(tabId) {
  if (typeof chrome !== 'object' || !chrome?.runtime?.sendMessage || tabId == null) return;
  try {
    await chrome.runtime.sendMessage({ type: 'GROUP_BJTU_OPENED_TAB', tabId });
  } catch {
    // 分组失败不影响主流程
  }
}

function setPlatformContentLoadProgress(platform, completed, total) {
  const p = normalizePlatformId(platform);
  const count = Math.max(0, Number(completed) || 0);
  const size = Math.max(0, Number(total) || 0);
  if (!size || count >= size || !isPlatformEnabled(p)) {
    delete window.platformContentLoadProgress[p];
    if (isPlatformEnabled(p)) scheduleHomeworkReminderSnapshotSave();
  } else {
    window.platformContentLoadProgress[p] = { completed: Math.min(count, size), total: size };
  }
  refreshPlatformLoginTip({ scheduleLayout: false });
}
window.setPlatformContentLoadProgress = setPlatformContentLoadProgress;

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== 'API_PLATFORM_STATUS') return false;
  const platform = normalizePlatformId(message.platform);
  if (!['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'].includes(platform)) return false;
  const state = window.platformLoginState?.[platform];
  const progress = window.platformContentLoadProgress?.[platform];
  const loadingProgress = Number(progress?.total) > 0
    ? Math.max(0, Math.min(1, Number(progress.completed || 0) / Number(progress.total)))
    : window.platformLoadPending?.[platform] === true || state === 'checking' ? 0 : window.platformLoadedOnce?.[platform] === true ? 1 : null;
  respond({ loggedIn: state === 'online' ? true : state === 'offline' ? false : null, loadingProgress });
  return false;
});

function refreshPlatformLoginTip({ scheduleLayout = true } = {}) {
  const apply = (btn, state, label) => {
    if (!btn) return;
    btn.classList.remove('checking', 'offline', 'online', 'content-loading', 'unselected-checked-online', 'unselected-checked-offline', 'unselected-checked-checking');
    const id = String(btn.id || '');
    const platform = String(btn.dataset.platform || btn.dataset.module || '') || (id.includes('ve-status-btn')
      ? 've'
      : (id.includes('mrjzy-status-btn') ? 'mrjzy' : (id.includes('jlgj-status-btn') ? 'jlgj' : (id.includes('mooc-status-btn') ? 'mooc' : 'ykt'))));
    const enabled = isPlatformEnabled(platform);
    const treatAsUnselected = !enabled || state === 'offline' || state === 'unselected';
    if (!treatAsUnselected) {
      btn.classList.add(state);
    } else if (window.platformLoginChecked?.[platform]) {
      const key = state === 'online' ? 'online' : (state === 'offline' ? 'offline' : 'checking');
      btn.classList.add(`unselected-checked-${key}`);
    }
    btn.classList.toggle('unselected', treatAsUnselected);
    const progress = !treatAsUnselected && state === 'online'
      ? window.platformContentLoadProgress?.[platform]
      : null;
    const progressPercent = progress?.total > 0
      ? Math.max(0, Math.min(100, progress.completed / progress.total * 100))
      : 0;
    if (progress?.total > 0 && progress.completed < progress.total) {
      btn.classList.add('content-loading');
      btn.style.setProperty('--platform-load-progress', `${progressPercent}%`);
    } else {
      btn.style.removeProperty('--platform-load-progress');
    }
    const stateText = treatAsUnselected
      ? '未启用'
      : (progress?.total > 0 && progress.completed < progress.total
        ? `已登录，正在加载作业 ${Math.floor(progressPercent)}%`
        : (state === 'online' ? '已登录' : (state === 'offline' ? '未登录' : '登录检查中')));
    btn.title = `${label}${stateText}`;
  };

  apply(veStatusBtn, window.platformLoginState?.ve || 'checking', '智慧课程平台');
  apply(yktStatusBtn, window.platformLoginState?.ykt || 'checking', '雨课堂');
  apply(mrjzyStatusBtn, window.platformLoginState?.mrjzy || 'checking', '每日交作业');
  apply(jlgjStatusBtn, window.platformLoginState?.jlgj || 'checking', '接龙管家');
  apply(moocStatusBtn, window.platformLoginState?.mooc || 'checking', '中国大学MOOC');
  apply(xuetangxStatusBtn, window.platformLoginState?.xuetangx || 'checking', '学堂在线');
  apply(citelStatusBtn, window.platformLoginState?.citel || 'checking', 'CITEL');
  apply(phyvlabStatusBtn, window.platformLoginState?.phyvlab || 'checking', '物理在线');
  applyPlatformVisibility();
  if (scheduleLayout && shouldUseCoursePlatformColumns()) scheduleCourseCardsByPlatform();

  // Login warnings are shown on offline-transition only (one platform at a time).
}

function shouldShowNoCoursePlaceholder() {
  if (!courseListDiv) return false;
  if (courseListDiv.querySelector('.file-item')) return false;

  const selected = PLATFORM_IDS.filter((p) => isPlatformEnabled(p));
  if (!selected.length) return true;

  const allOffline = selected.every((p) => (window.platformLoginState?.[p] || 'checking') === 'offline');
  if (allOffline) return true;

  const allSettled = selected.every((p) => {
    const state = window.platformLoginState?.[p] || 'checking';
    if (state === 'checking') return false;
    if (state === 'offline') return true;
    return !!window.platformLoadedOnce?.[p];
  });
  return allSettled;
}

function updateCourseListEmptyPlaceholder() {
  if (!courseListDiv) return;
  const existing = courseListDiv.querySelector('#course-list-empty-placeholder');
  const shouldShow = shouldShowNoCoursePlaceholder();
  if (shouldShow) {
    if (existing) return;
    const empty = document.createElement('div');
    empty.id = 'course-list-empty-placeholder';
    empty.style.color = '#666';
    empty.style.padding = '6px 0';
    empty.textContent = '暂无课程';
    courseListDiv.appendChild(empty);
    return;
  }
  if (existing) existing.remove();
}

function setCourseReplayState(courseId, hasReplay) {
  const state = ensureCourseCardState(courseId);
  state.hasReplay = !!hasReplay;
  state.replayListLoading = false;
  updateCourseCardRank(courseId);
  flushPendingCourseCardSortIfIdle();
}

function syncCoursewareButtonAvailability(btn, courseId) {
  if (!(btn instanceof HTMLElement)) return;
  const cache = window.coursewareCacheByCourseId?.[courseId];
  if (!cache?.loaded) return;
  btn.style.display = Array.isArray(cache.items) && cache.items.length ? '' : 'none';
}

function setCourseReplayLoading(courseId, isLoading) {
  const state = ensureCourseCardState(courseId);
  state.replayListLoading = !!isLoading;
  updateCourseCardRank(courseId);
  if (!state.replayListLoading) flushPendingCourseCardSortIfIdle();
}

function setCourseCoursewareState(courseId, hasCourseware) {
  const state = ensureCourseCardState(courseId);
  state.hasCourseware = !!hasCourseware;
  state.coursewareListLoading = false;
  updateCourseCardRank(courseId);
}

function setCourseCoursewareLoading(courseId, isLoading) {
  const state = ensureCourseCardState(courseId);
  state.coursewareListLoading = !!isLoading;
  updateCourseCardRank(courseId);
}

function spinnerPhaseDelayStyle(periodMs = 1000) {
  const period = Math.max(1, Number(periodMs || 1000));
  return ` animation-delay:-${Date.now() % period}ms;`;
}

function syncCourseActionLoadingSpinnerPhase(scope = courseListDiv) {
  if (!(scope instanceof HTMLElement)) return;
  const delay = `-${Date.now() % 1000}ms`;
  scope.querySelectorAll('button[data-action="videos"].replay-list-loading .spinner, button[data-action="courseware"].courseware-list-loading .spinner, button[data-action="videos"].replay-link-progress .spinner, button[data-action="courseware"].courseware-link-progress .spinner').forEach((el) => {
    if (el instanceof HTMLElement) {
      el.style.animationDelay = delay;
    }
  });
}

function getCombinedAbortSignal(...signals) {
  const validSignals = signals.filter((signal) => signal instanceof AbortSignal);
  if (!validSignals.length) return undefined;
  if (validSignals.length === 1) return validSignals[0];
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(validSignals);
  }
  const controller = new AbortController();
  const abort = () => {
    try { controller.abort(); } catch { /* ignore */ }
  };
  validSignals.forEach((signal) => {
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  return controller.signal;
}

function setCoursewareButtonLoading(btn, isLoading) {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.coursewareLoading = '1';
    if (btn.classList.contains('courseware-list-loading')) {
      btn.disabled = true;
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'none';
      return;
    }
    btn.disabled = true;
    btn.style.opacity = '1';
    btn.style.pointerEvents = 'none';
    btn.classList.add('courseware-list-loading');
    btn.innerHTML = `资源下载 <span class="spinner" style="display:inline-block; width:10px; height:10px; margin-left:4px; border-width:2px; border-color:#1e3a8a; border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;
    return;
  }

  delete btn.dataset.coursewareLoading;
  delete btn.dataset.coursewareLoadingCount;
  btn.disabled = false;
  btn.style.pointerEvents = 'auto';
  btn.classList.remove('courseware-list-loading');
  if (btn.dataset.coursewareLinkFetching !== '1') {
    btn.classList.remove('courseware-link-progress');
    btn.style.removeProperty('--courseware-progress');
  }
  flushPendingCourseCardSortIfIdle();
}

function isResultAreaOpen(resultArea) {
  if (!(resultArea instanceof HTMLElement)) return false;
  if (resultArea.dataset.animOpen === '1') return true;
  if (resultArea.style.display === 'none') return false;
  return !!resultArea.offsetHeight;
}

const HEIGHT_MOTION_ACCELERATION = 48000;

function animateHeightWithMotion(element, from, to, onFrame) {
  element.__heightMotion?.cancel();
  const distance = Math.abs(to - from);
  if (distance < 1 || globalThis.BjtuMotion?.isEnabled?.() === false) {
    onFrame(to, 1);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const direction = Math.sign(to - from);
    let position = from;
    let velocity = 0;
    let lastTime = 0;
    let frameId = 0;
    const motion = {
      cancel() {
        cancelAnimationFrame(frameId);
        if (element.__heightMotion === motion) delete element.__heightMotion;
        resolve(false);
      }
    };
    element.__heightMotion = motion;
    onFrame(from, 0);
    const step = (now) => {
      if (element.__heightMotion !== motion) return;
      if (globalThis.BjtuMotion?.isEnabled?.() === false) {
        position = to;
      } else {
        const dt = Math.min(0.05, (now - (lastTime || now - 16.7)) / 1000);
        lastTime = now;
        const remaining = Math.abs(to - position);
        const rate = Math.max(0.05, Number(globalThis.BjtuMotion?.getSpeed?.()) || 1);
        const acceleration = HEIGHT_MOTION_ACCELERATION * rate * rate;
        velocity = Math.min(velocity + acceleration * dt, Math.sqrt(2 * acceleration * remaining));
        position += direction * Math.min(remaining, velocity * dt);
      }
      const progress = Math.min(1, Math.abs(position - from) / distance);
      onFrame(position, progress);
      if (Math.abs(to - position) <= 0.75) {
        onFrame(to, 1);
        delete element.__heightMotion;
        resolve(true);
      } else {
        frameId = requestAnimationFrame(step);
      }
    };
    frameId = requestAnimationFrame(step);
  });
}

function exponentialListOpacity(distance, scale) {
  return -Math.expm1(-Math.max(0, distance) / scale);
}

function createTopDownListFade(items, container, fullHeight) {
  const elements = Array.from(items).filter((item) => item instanceof HTMLElement);
  const containerTop = container.getBoundingClientRect().top;
  const states = elements.map((item) => {
    const opacity = Number(getComputedStyle(item).opacity);
    return {
      item,
      original: item.style.opacity,
      target: Number.isFinite(opacity) ? opacity : 1,
      top: item.getBoundingClientRect().top - containerTop,
      height: Math.max(1, item.getBoundingClientRect().height)
    };
  });
  const itemHeights = states.map(({ height }) => height).sort((left, right) => left - right);
  const fadeDistance = itemHeights[Math.floor(itemHeights.length / 2)] || 1;
  let currentHeight = 0;
  return {
    update(height) {
      currentHeight = Math.max(0, Math.min(fullHeight, height));
      states.forEach(({ item, target, top }) => {
        const initialOpacity = exponentialListOpacity(fullHeight - top, fadeDistance);
        const visibleFraction = initialOpacity > 0
          ? Math.min(1, exponentialListOpacity(currentHeight - top, fadeDistance) / initialOpacity)
          : 0;
        item.style.opacity = String(target * visibleFraction);
      });
    },
    reset() {
      states.forEach(({ item, original }) => { item.style.opacity = original; });
    },
    snapshotHtml(container) {
      this.reset();
      const html = container.innerHTML;
      this.update(currentHeight);
      return html;
    }
  };
}

function getResultAreaHtmlForCache(resultArea) {
  return resultArea.__scrollListMotion?.snapshotHtml(resultArea)
    ?? resultArea.__topDownListFade?.snapshotHtml(resultArea)
    ?? resultArea.innerHTML;
}

function toggleResultAreaAnimated(resultArea, shouldOpen, { immediate = false } = {}) {
  if (!(resultArea instanceof HTMLElement)) return;
  const interrupted = !!resultArea.__heightMotion && !!resultArea.__listTransition
    && resultArea.__listTransition.open !== shouldOpen;
  const scrollMotionEnabled = interrupted
    ? resultArea.__listTransition.scroll
    : shouldOpen ? window.scrollExpandHomeworkLists === true : window.scrollCollapseHomeworkLists !== false;
  const transition = { open: shouldOpen, scroll: scrollMotionEnabled };
  resultArea.__listTransition = transition;
  const previousScrollMotion = resultArea.__scrollListMotion;
  resultArea.__heightMotion?.cancel();
  resultArea.__topDownListFade?.reset();
  delete resultArea.__topDownListFade;
  if (!scrollMotionEnabled && previousScrollMotion) {
    previousScrollMotion.reset();
    delete resultArea.__scrollListMotion;
  }
  if (shouldOpen) delete resultArea.dataset.closingView;
  const reset = () => {
    resultArea.style.transition = '';
    resultArea.style.maxHeight = '';
    resultArea.style.height = '';
    resultArea.style.boxSizing = '';
    resultArea.style.opacity = '';
    resultArea.style.overflow = '';
    resultArea.style.willChange = '';
  };
  if (immediate) {
    delete resultArea.__listTransition;
    previousScrollMotion?.reset();
    delete resultArea.__scrollListMotion;
    reset();
    resultArea.style.display = shouldOpen ? 'block' : 'none';
    resultArea.dataset.animOpen = shouldOpen ? '1' : '0';
    if (!shouldOpen) delete resultArea.dataset.closingView;
    return;
  }
  if (!shouldOpen && resultArea.style.display === 'none') {
    delete resultArea.__listTransition;
    resultArea.dataset.animOpen = '0';
    delete resultArea.dataset.closingView;
    return;
  }
  const from = shouldOpen && resultArea.style.display === 'none'
    ? 0
    : resultArea.getBoundingClientRect().height;
  resultArea.style.transition = 'none';
  resultArea.style.boxSizing = 'border-box';
  resultArea.style.display = 'block';
  resultArea.style.maxHeight = '';
  resultArea.style.height = `${from}px`;
  resultArea.style.overflow = 'hidden';
  resultArea.style.willChange = 'height';
  resultArea.dataset.animOpen = shouldOpen ? '1' : '0';
  if (scrollMotionEnabled) {
    const fullHeight = limitListMotionHeight(resultArea, Math.max(resultArea.scrollHeight + resultArea.offsetHeight - resultArea.clientHeight, from, previousScrollMotion?.fullHeight || 0, 1));
    const motion = previousScrollMotion || createListScrollMotion(resultArea, fullHeight);
    resultArea.__scrollListMotion = motion;
    resultArea.style.opacity = '1';
    void animateHeightWithMotion(resultArea, from, shouldOpen ? fullHeight : 0, (height) => {
      resultArea.style.height = `${height}px`;
      motion.update(height);
    }).then((completed) => {
      if (resultArea.__scrollListMotion !== motion || !completed) return;
      if (resultArea.__listTransition === transition) delete resultArea.__listTransition;
      if (!shouldOpen) {
        resultArea.style.display = 'none';
        delete resultArea.dataset.closingView;
      }
      motion.reset();
      delete resultArea.__scrollListMotion;
      reset();
    });
    return;
  }
  if (shouldOpen) {
    const to = limitListMotionHeight(resultArea, Math.max(resultArea.scrollHeight + resultArea.offsetHeight - resultArea.clientHeight, 1));
    const fade = createTopDownListFade(resultArea.children, resultArea, to);
    resultArea.__topDownListFade = fade;
    resultArea.style.opacity = '1';
    void animateHeightWithMotion(resultArea, from, to, (height) => {
      resultArea.style.height = `${height}px`;
      fade.update(height);
    }).then((completed) => {
      if (resultArea.__topDownListFade === fade) {
        fade.reset();
        delete resultArea.__topDownListFade;
      }
      if (completed) {
        if (resultArea.__listTransition === transition) delete resultArea.__listTransition;
        reset();
      }
    });
    return;
  }
  const fullHeight = Math.max(resultArea.scrollHeight + resultArea.offsetHeight - resultArea.clientHeight, from, 1);
  const fade = createTopDownListFade(resultArea.children, resultArea, fullHeight);
  resultArea.__topDownListFade = fade;
  resultArea.style.opacity = '1';
  void animateHeightWithMotion(resultArea, from, 0, (height) => {
    resultArea.style.height = `${height}px`;
    fade.update(height);
  }).then((completed) => {
    if (resultArea.__topDownListFade === fade) {
      fade.reset();
      delete resultArea.__topDownListFade;
    }
    if (!completed) return;
    if (resultArea.__listTransition === transition) delete resultArea.__listTransition;
    resultArea.style.display = 'none';
    delete resultArea.dataset.closingView;
    reset();
  });
}

function resumeResultAreaCollapse(resultArea, view) {
  if (!(resultArea instanceof HTMLElement) || resultArea.dataset.closingView !== view
    || resultArea.style.display === 'none' || !resultArea.__heightMotion) return false;
  toggleResultAreaAnimated(resultArea, true);
  return true;
}

function replaceResultAreaHtmlAnimated(resultArea, html) {
  if (!(resultArea instanceof HTMLElement)) return;
  if (resultArea.dataset.animOpen !== '1' || resultArea.style.display === 'none') {
    if (resultArea.__heightMotion) toggleResultAreaAnimated(resultArea, false, { immediate: true });
    resultArea.__scrollListMotion?.reset();
    delete resultArea.__scrollListMotion;
    resultArea.innerHTML = html;
    return;
  }
  const from = resultArea.getBoundingClientRect().height;
  resultArea.__heightMotion?.cancel();
  resultArea.__scrollListMotion?.reset();
  delete resultArea.__scrollListMotion;
  resultArea.style.boxSizing = 'border-box';
  resultArea.style.height = `${from}px`;
  resultArea.innerHTML = html;
  toggleResultAreaAnimated(resultArea, true);
}

function prepareResultAreaViewSwitch(resultArea) {
  if (!(resultArea instanceof HTMLElement)) return;
  delete resultArea.dataset.closingView;
  const parent = resultArea.parentElement;
  parent?.querySelectorAll(':scope > .result-area-outgoing').forEach((outgoing) => {
    outgoing.__heightMotion?.cancel();
    outgoing.remove();
  });
  if (resultArea.style.display === 'none' || resultArea.getBoundingClientRect().height <= 0) {
    resultArea.__topDownListFade?.reset();
    delete resultArea.__topDownListFade;
    resultArea.__scrollListMotion?.reset();
    delete resultArea.__scrollListMotion;
    return;
  }
  resultArea.__heightMotion?.cancel();
  resultArea.__scrollListMotion?.reset();
  delete resultArea.__scrollListMotion;
  const from = resultArea.getBoundingClientRect().height;
  if (from > 0 && resultArea.firstChild) {
    const outgoing = resultArea.cloneNode(true);
    outgoing.classList.add('result-area-outgoing');
    outgoing.removeAttribute('id');
    outgoing.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    outgoing.setAttribute('aria-hidden', 'true');
    outgoing.inert = true;
    outgoing.style.pointerEvents = 'none';
    outgoing.style.transition = 'none';
    outgoing.style.display = 'block';
    outgoing.style.boxSizing = 'border-box';
    outgoing.style.maxHeight = 'none';
    outgoing.style.height = `${from}px`;
    outgoing.style.overflow = 'hidden';
    resultArea.after(outgoing);
    const scrollOutgoing = window.scrollCollapseHomeworkLists !== false;
    const outgoingMotion = scrollOutgoing
      ? createListScrollMotion(outgoing, Math.max(outgoing.scrollHeight, from, 1))
      : createTopDownListFade(outgoing.children, outgoing, Math.max(outgoing.scrollHeight, from, 1));
    outgoing.style.opacity = '1';
    void animateHeightWithMotion(outgoing, from, 0, (height) => {
      outgoing.style.height = `${height}px`;
      outgoingMotion.update(height);
    }).then(() => outgoing.remove());
  }
  resultArea.__topDownListFade?.reset();
  delete resultArea.__topDownListFade;
  resultArea.style.transition = '';
  resultArea.style.maxHeight = '';
  resultArea.style.height = '';
  resultArea.style.boxSizing = '';
  resultArea.style.opacity = '';
  resultArea.style.overflow = '';
  resultArea.style.willChange = '';
  resultArea.style.display = 'none';
  resultArea.dataset.animOpen = '0';
}

function syncCourseActionButtonText(card, activeView = '') {
  if (!card) return;
  syncBrowserPackageButtons(card);
  const replayBtn = card.querySelector('button[data-action="videos"]');
  const coursewareBtn = card.querySelector('button[data-action="courseware"]');
  const archiveBtn = card.querySelector('button[data-action="archive"]');

  const setLabel = (button, label, progressClass) => {
    if (!(button instanceof HTMLButtonElement)) return;
    if (!button.classList.contains(progressClass)) {
      button.textContent = label;
      return;
    }
    const textNode = Array.from(button.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
    if (textNode) textNode.nodeValue = `${label} `;
    else button.insertBefore(document.createTextNode(`${label} `), button.firstChild);
  };

  if (replayBtn && !replayBtn.classList.contains('replay-list-loading')) {
    setLabel(replayBtn, activeView === 'replay' ? '收起' : '回放下载', 'replay-link-progress');
  }
  if (coursewareBtn && !coursewareBtn.classList.contains('courseware-list-loading')) {
    setLabel(coursewareBtn, activeView === 'courseware' ? '收起' : '资源下载', 'courseware-link-progress');
  }
  if (archiveBtn && !archiveBtn.classList.contains('archive-list-loading')) {
    setLabel(archiveBtn, activeView === 'archive' ? '收起' : '归档下载', 'archive-link-progress');
  }
}

function syncArchiveItemsIndex(courseId, items) {
  const cid = String(courseId || '').trim();
  const previous = Array.isArray(window.archiveItemsByCourseId?.[cid]) ? window.archiveItemsByCourseId[cid] : [];
  previous.forEach((item) => {
    const id = String(item?.id || '').trim();
    if (!id) return;
    delete window.archiveItemsById[id];
    window.resourceSpaceSelected.delete(id);
  });
  const next = Array.isArray(items) ? items : [];
  window.archiveItemsByCourseId[cid] = next;
  next.forEach((item) => {
    const id = String(item?.id || '').trim();
    if (id) window.archiveItemsById[id] = item;
  });
}

function syncCoursewareItemsIndex(courseId, items) {
  const cid = String(courseId || '').trim();
  const prevList = Array.isArray(window.coursewareItemsByCourseId?.[cid]) ? window.coursewareItemsByCourseId[cid] : [];
  prevList.forEach((it) => {
    const id = String(it?.id || '').trim();
    if (!id) return;
    delete window.coursewareItemsById[id];
    window.resourceSpaceSelected.delete(id);
  });

  const nextList = Array.isArray(items) ? items : [];
  window.coursewareItemsByCourseId[cid] = nextList;
  nextList.forEach((it) => {
    const id = String(it?.id || '').trim();
    if (!id) return;
    window.coursewareItemsById[id] = it;
  });
}

function syncCoursewareSelectAllButton(card) {
  if (!(card instanceof HTMLElement)) return;
  const btn = card.querySelector('button[data-action="courseware-select-all"]');
  if (!(btn instanceof HTMLButtonElement)) return;
  const scope = btn.closest('.result-area') || card;
  const ids = Array.from(scope.querySelectorAll('input[data-action="resource-check"][data-resource-id]'))
    .map((el) => (el instanceof HTMLInputElement ? String(el.dataset.resourceId || '').trim() : ''))
    .filter((id) => id && !isResourceDownloadActive(id));
  if (!ids.length) {
    btn.textContent = '反选';
    btn.disabled = true;
    return;
  }
  btn.textContent = '反选';
  btn.disabled = false;
}

function toggleCoursewareSelectionForCard(card) {
  if (!(card instanceof HTMLElement)) return;
  const btn = card.querySelector('button[data-action="courseware-select-all"]');
  const scope = (btn instanceof HTMLButtonElement ? (btn.closest('.result-area') || card) : card);
  const ids = Array.from(scope.querySelectorAll('input[data-action="resource-check"][data-resource-id]'))
    .map((el) => (el instanceof HTMLInputElement ? String(el.dataset.resourceId || '').trim() : ''))
    .filter((id) => id && !isResourceDownloadActive(id));
  if (!ids.length) return;

  ids.forEach((id) => {
    if (window.resourceSpaceSelected.has(id)) window.resourceSpaceSelected.delete(id);
    else window.resourceSpaceSelected.add(id);
  });

  const cbs = scope.querySelectorAll('input[data-action="resource-check"][data-resource-id]');
  cbs.forEach((el) => {
    if (!(el instanceof HTMLInputElement)) return;
    const id = String(el.dataset.resourceId || '').trim();
    if (!id || !ids.includes(id) || isResourceDownloadActive(id)) return;
    el.checked = window.resourceSpaceSelected.has(id);
  });

  syncCoursewareSelectAllButton(card);
  refreshResourceInvertButton();
}

function buildCoursewareListHtml(courseId, items, toolbarEndHtml = '') {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return '<div style="font-size:12px; color:#999;">暂无课程资源</div>';
  }

  const currentCourseId = String(courseId || '').trim();
  const selectAllToolbar = currentCourseId
    ? `<div class="courseware-toolbar"><button class="btn invert-selection-btn" data-action="courseware-select-all" data-course-id="${escapeHtml(currentCourseId)}">反选</button>${toolbarEndHtml}</div>`
    : '';

  const rowsHtml = list.map((item, index) => {
    const name = String(item?.name || `资源-${index + 1}`).trim();
    const fileName = ensureResourceDownloadFileName(item, item?.url || '');
    const resourceCategory = String(item?.resourceCategory || '').trim();
    const resourceCategoryHtml = resourceCategory
      ? `<span class="homework-type-badge">${escapeHtml(resourceCategory)}</span>`
      : '';
    const url = String(item?.url || '').trim();
    const id = String(item?.id || '').trim();
    const rpId = String(item?.rpId || '').trim();
    const checked = window.resourceSpaceSelected.has(id) ? 'checked' : '';
    const sizeMb = String(item?.sizeMb || '').trim();
    const sizeStyle = buildResourceSizeEmphasisStyle(item?.sizeMbRaw ?? item?.rpSize);
    const displayUrl = cleanRpUrl(url);
    const hasUrl = !!url;
    const needsRpFetch = !hasUrl && !!rpId && item?.rpLinkMissing !== true;
    const rpLinkContainerId = `courseware-rp-link-${id}`;
    return `
      <div class="file-item course-resource-file-item" data-resource-id="${escapeHtml(id)}" data-rp-id="${escapeHtml(rpId)}" style="margin-bottom:10px; padding:5px; border-left:3px solid #1e3a8a; background:#e8efff; border-radius:4px;">
        <div class="resource-row-title" style="margin-bottom:4px;">
          <input type="checkbox" data-action="resource-check" data-resource-id="${escapeHtml(id)}" ${checked} style="margin:0 4px 0 0;">
          <span class="resource-name">${resourceCategoryHtml}${escapeHtml(fileName || name)}</span>
          ${sizeMb ? `<span class="resource-time-inline file-size-emphasis" data-file-size-mb="${escapeHtml(String(Number(item?.sizeMbRaw ?? item?.rpSize) || 0))}" style="${sizeStyle}">${escapeHtml(sizeMb)}</span>` : ''}
          ${item?.inputTime ? `<span class="resource-time-inline">上传时间: ${BjtuDateTime.html(item.inputTime)}</span>` : ''}
        </div>
        <div class="resource-link-row">
          ${hasUrl
        ? `<a class="resource-url" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayUrl)}</a>`
        : needsRpFetch
          ? `<span id="${escapeHtml(rpLinkContainerId)}" class="courseware-rp-link" style="color:#999;font-size:12px;"><span class="spinner" style="width: 10px; height: 10px; border-width: 1px; border-color: #1e3a8a; border-top-color: transparent;"></span> 获取链接中…</span>`
          : `<span class="resource-url" style="color:#999;">无下载链接</span>`
      }
          ${hasUrl ? `<button class="btn resource-copy-btn" data-action="resource-copy" data-resource-id="${escapeHtml(id)}">复制</button>` : ''}
          ${hasUrl ? `<button class="btn resource-download-btn" data-action="resource-download" data-resource-id="${escapeHtml(id)}">下载</button>` : ''}
        </div>
        <div class="resource-download-progress" style="display:none;">
          <div class="progress-bar-container"><div class="progress-bar"></div></div>
          <div class="resource-download-meta">
            <span class="resource-dl-status"></span>
            <span class="resource-dl-size"></span>
            <span class="resource-dl-speed"></span>
            <span class="resource-dl-eta"></span>
          </div>
        </div>
      </div>
    `;
  }).join('');

  return `${selectAllToolbar}${rowsHtml}`;
}

function getCourseListLoadVersionSnapshot() {
  return Number(window.courseListLoadVersion || 0);
}

function isCourseListLoadStale(snapshotVersion) {
  return Number(snapshotVersion || 0) !== Number(window.courseListLoadVersion || 0);
}

function recomputeCourseHomeworkState(courseId) {
  const nativeList = (window.courseHomeworkData[courseId]?.list || []);
  const yktList = isPlatformEnabled('ykt') ? (window.yktMatchedHomeworkByCourseId[courseId] || []) : [];
  const mrjzyList = isPlatformEnabled('mrjzy') ? (window.mrjzyMatchedHomeworkByCourseId[courseId] || []) : [];
  const jlgjList = isPlatformEnabled('jlgj') ? (window.jlgjMatchedHomeworkByCourseId[courseId] || []) : [];
  const allHomeworkCount = nativeList.length + yktList.length + mrjzyList.length + jlgjList.length;
  const nativePendingList = nativeList.filter(isNativeHomeworkPending);
  const yktPendingList = yktList.filter(isYktHomeworkPending);
  const mrjzyPendingList = mrjzyList.filter(isMrjzyHomeworkPending);
  const jlgjPendingList = jlgjList.filter(isJlgjHomeworkPending);
  const nativeOverdueList = nativeList.filter(isNativeHomeworkOverdue);
  const yktOverdueList = yktList.filter(isYktHomeworkOverdue);
  const mrjzyOverdueList = mrjzyList.filter(isMrjzyHomeworkOverdue);
  const jlgjOverdueList = jlgjList.filter(isJlgjHomeworkOverdue);
  const nativePending = nativePendingList.length;
  const yktPending = yktPendingList.length;
  const mrjzyPending = mrjzyPendingList.length;
  const jlgjPending = jlgjPendingList.length;
  const pendingTs = [];
  nativePendingList.forEach((hw) => pendingTs.push(parseDeadlineToTs(hw?.end_time ?? hw?.endTime ?? '')));
  yktPendingList.forEach((hw) => pendingTs.push(parseDeadlineToTs(hw?.end)));
  mrjzyPendingList.forEach((hw) => pendingTs.push(parseDeadlineToTs(hw?.end)));
  jlgjPendingList.forEach((hw) => pendingTs.push(parseDeadlineToTs(hw?.end)));
  const validPendingTs = pendingTs.filter((n) => Number.isFinite(n) && n > 0);
  const overdueTs = [];
  nativeOverdueList.forEach((hw) => overdueTs.push(parseDeadlineToTs(hw?.end_time ?? hw?.endTime ?? '')));
  yktOverdueList.forEach((hw) => overdueTs.push(parseDeadlineToTs(hw?.end)));
  mrjzyOverdueList.forEach((hw) => overdueTs.push(parseDeadlineToTs(hw?.end)));
  jlgjOverdueList.forEach((hw) => overdueTs.push(parseDeadlineToTs(hw?.end)));
  const validOverdueTs = overdueTs.filter((n) => Number.isFinite(n) && n > 0);
  const state = ensureCourseCardState(courseId);
  state.allHomeworkCount = allHomeworkCount;
  state.pendingHomeworkCount = nativePending + yktPending + mrjzyPending + jlgjPending;
  state.pendingEarliestTs = validPendingTs.length ? Math.min(...validPendingTs) : 0;
  state.overdueHomeworkCount = nativeOverdueList.length + yktOverdueList.length + mrjzyOverdueList.length + jlgjOverdueList.length;
  state.overdueEarliestTs = validOverdueTs.length ? Math.min(...validOverdueTs) : 0;
  const hasAnyHomework = state.allHomeworkCount > 0 || state.pendingHomeworkCount > 0 || state.overdueHomeworkCount > 0;
  updateCourseCardRank(courseId, { deferWhileActionAnimating: !hasAnyHomework });
}

function setHomeworkVisibility(courseId, key, value) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const store = key === 'showOverdue' ? window.courseShowOverdueById : window.courseShowDoneById;
  const nextValue = typeof value === 'boolean' ? value : !store[cid];
  store[cid] = nextValue;

  const data = window.courseHomeworkData[cid];
  if (data) {
    data[key] = nextValue;
  }

  if (!toggleHomeworkGroupDom(cid, key, nextValue)) {
    if (nextValue) {
      renderHomeworkList(cid, { groupOnly: key === 'showOverdue' ? 'overdue' : 'done' });
      if (toggleHomeworkGroupDom(cid, key, true)) return;
    }
    renderHomeworkList(cid);
  }
}

function toggleHomeworkGroupDom(courseId, key, expanded) {
  const kind = key === 'showOverdue' ? 'overdue' : 'done';
  const area = document.getElementById(`homework-area-${courseId}`);
  if (!(area instanceof HTMLElement)) return false;
  const btn = area.querySelector(`.homework-toggle-btn[data-homework-toggle-kind="${kind}"]`);
  if (!(btn instanceof HTMLElement)) return false;

  const group = area.querySelector(`.homework-group[data-homework-group="${kind}"]`);
  if (!(group instanceof HTMLElement)) return false;

  const count = String(btn.dataset.count || '').trim();
  const collapsedText = String(btn.dataset.collapsedText || '').trim();
  const expandedText = String(btn.dataset.expandedText || '').trim();
  const label = btn.querySelector('.homework-toggle-label');
  if (label) label.textContent = `${expanded ? expandedText : collapsedText}${count ? ` (${count})` : ''}`;

  btn.classList.toggle('is-expanded', expanded);
  btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  btn.classList.remove('homework-toggle-btn--up', 'homework-toggle-btn--down');
  btn.classList.add(expanded ? 'homework-toggle-btn--up' : 'homework-toggle-btn--down');

  group.dataset.expanded = expanded ? '1' : '0';
  group.setAttribute('aria-hidden', expanded ? 'false' : 'true');
  void animateHomeworkGroupVisibility(group, expanded).then((completed) => {
    if (completed && !expanded && group.dataset.expanded === '0') group.remove();
  });
  return true;
}

function createListScrollMotion(container, fullHeight, itemSelector = '') {
  const containerTop = container.getBoundingClientRect().top;
  const children = Array.from(container.children).filter((item) => item instanceof HTMLElement).map((item) => ({
    item,
    transform: item.style.transform
  }));
  const fadeItems = itemSelector ? container.querySelectorAll(itemSelector) : container.children;
  const items = Array.from(fadeItems).filter((item) => item instanceof HTMLElement).map((item) => ({
    item,
    opacity: item.style.opacity,
    targetOpacity: Number(getComputedStyle(item).opacity),
    top: item.getBoundingClientRect().top - containerTop,
    height: Math.max(1, item.getBoundingClientRect().height)
  }));
  const itemHeights = items.map(({ height }) => height).sort((left, right) => left - right);
  const fadeDistance = itemHeights[Math.floor(itemHeights.length / 2)] || 1;
  const opacityAtDistance = (distance) => exponentialListOpacity(distance, fadeDistance);
  let currentHeight = fullHeight;
  return {
    fullHeight,
    update(height) {
      currentHeight = height;
      const scroll = Math.max(0, fullHeight - height);
      children.forEach(({ item, transform }) => {
        item.style.transform = scroll > 0 ? `translateY(-${scroll}px) ${transform}`.trim() : transform;
      });
      items.forEach(({ item, targetOpacity, top, height: itemHeight }) => {
        const bottom = top + itemHeight;
        // Normalize against the open state so upcoming rows fade exponentially,
        // without dimming a fully expanded list; reversing uses the same curve.
        const initialOpacity = opacityAtDistance(bottom);
        const visibleFraction = initialOpacity > 0
          ? Math.min(1, opacityAtDistance(bottom - scroll) / initialOpacity)
          : 0;
        item.style.opacity = String(targetOpacity * visibleFraction);
      });
    },
    reset() {
      children.forEach(({ item, transform }) => { item.style.transform = transform; });
      items.forEach(({ item, opacity }) => { item.style.opacity = opacity; });
    },
    snapshotHtml(element) {
      this.reset();
      const html = element.innerHTML;
      this.update(currentHeight);
      return html;
    }
  };
}

function animateHomeworkGroupVisibility(group, expanded) {
  if (!(group instanceof HTMLElement)) return Promise.resolve(false);
  const interrupted = !!group.__heightMotion && !!group.__listTransition
    && group.__listTransition.open !== expanded;
  const scrollMotionEnabled = interrupted
    ? group.__listTransition.scroll
    : expanded ? window.scrollExpandHomeworkLists === true : window.scrollCollapseHomeworkLists !== false;
  const transition = { open: expanded, scroll: scrollMotionEnabled };
  group.__listTransition = transition;
  const previousScrollMotion = group.__scrollListMotion;
  group.__heightMotion?.cancel();
  group.__topDownListFade?.reset();
  delete group.__topDownListFade;
  if (!scrollMotionEnabled && previousScrollMotion) {
    previousScrollMotion.reset();
    delete group.__scrollListMotion;
  }
  const wasHidden = group.classList.contains('is-hidden');
  const from = group.getBoundingClientRect().height;
  if (globalThis.BjtuMotion?.isEnabled?.() === false) {
    delete group.__listTransition;
    previousScrollMotion?.reset();
    delete group.__scrollListMotion;
    group.classList.toggle('is-hidden', !expanded);
    if (expanded && wasHidden) applyExpandableAutoToggle(group);
    group.style.maxHeight = '';
    group.style.height = '';
    group.style.boxSizing = '';
    group.style.opacity = '';
    group.style.transform = '';
    group.style.overflow = '';
    group.style.transition = '';
    return Promise.resolve(true);
  }
  group.classList.remove('is-hidden');
  if (expanded && wasHidden) applyExpandableAutoToggle(group);
  group.style.transition = 'none';
  group.style.boxSizing = 'border-box';
  group.style.maxHeight = 'none';
  group.style.height = `${from}px`;
  group.style.overflow = 'hidden';
  const to = expanded ? Math.max(1, group.scrollHeight) : 0;
  if (scrollMotionEnabled) {
    const fullHeight = Math.max(group.scrollHeight, from, previousScrollMotion?.fullHeight || 0, 1);
    const motion = previousScrollMotion || createListScrollMotion(group, fullHeight, '.hw-card-item, .force-score-publish-row');
    group.__scrollListMotion = motion;
    group.style.opacity = '1';
    return animateHeightWithMotion(group, from, expanded ? fullHeight : 0, (height) => {
      group.style.height = `${height}px`;
      motion.update(height);
    }).then((completed) => {
      if (group.__scrollListMotion !== motion) return false;
      if (!completed) return false;
      if (group.__listTransition === transition) delete group.__listTransition;
      group.classList.toggle('is-hidden', !expanded);
      motion.reset();
      delete group.__scrollListMotion;
      group.style.maxHeight = '';
      group.style.height = '';
      group.style.boxSizing = '';
      group.style.opacity = '';
      group.style.overflow = '';
      group.style.transition = '';
      return true;
    });
  }
  const fullHeight = Math.max(group.scrollHeight, from, 1);
  const fade = createTopDownListFade(
    group.querySelectorAll('.hw-card-item, .force-score-publish-row').length
      ? group.querySelectorAll('.hw-card-item, .force-score-publish-row')
      : group.children,
    group,
    fullHeight
  );
  group.__topDownListFade = fade;
  group.style.opacity = '1';
  return animateHeightWithMotion(group, from, to, (height) => {
    group.style.height = `${height}px`;
    fade.update(height);
  }).then((completed) => {
    if (group.__topDownListFade === fade) {
      fade.reset();
      delete group.__topDownListFade;
    }
    if (!completed) return false;
    if (group.__listTransition === transition) delete group.__listTransition;
    group.classList.toggle('is-hidden', !expanded);
    group.style.maxHeight = '';
    group.style.height = '';
    group.style.boxSizing = '';
    group.style.opacity = '';
    group.style.transform = '';
    group.style.overflow = '';
    group.style.transition = '';
    return true;
  });
}

window.toggleOverdueView = function (courseId) {
  setHomeworkVisibility(courseId, 'showOverdue');
};

window.toggleDoneView = function (courseId) {
  setHomeworkVisibility(courseId, 'showDone');
};

window.toggleHomeworkView = function (courseId) {
  window.toggleDoneView(courseId);
};



function collectCourseNameMatchMap(courses) {
  const m = new Map();
  (courses || []).forEach((course) => {
    const courseId = course.id || course.cId || course.courseId || course.course_id;
    const courseName = course.name || course.NAME || course.courseName || course.title || '';
    const token = normalizeCourseNameToken(courseName);
    if (token && courseId) m.set(token, { courseId, courseName });
  });
  return m;
}

function renderHomeworkList(courseId, { groupOnly, exportArea } = {}) {
  const area = exportArea || document.getElementById(`homework-area-${courseId}`);
  if (!area) return;
  const fallbackShowOverdue = !!window.courseShowOverdueById[courseId];
  const fallbackShowDone = !!window.courseShowDoneById[courseId];
  const data = window.courseHomeworkData[courseId] || { list: [], showOverdue: fallbackShowOverdue, showDone: fallbackShowDone };
  if (!exportArea && window.courseHomeworkData[courseId]) {
    window.courseHomeworkData[courseId].showOverdue = fallbackShowOverdue;
    window.courseHomeworkData[courseId].showDone = fallbackShowDone;
  }
  const list = data.list || [];
  if (!groupOnly) {
    updateAssessmentButtonVisibility(courseId);
    syncHomeworkAttachmentItemsIndex(courseId, []);
  }
  const mountOverdue = groupOnly ? groupOnly === 'overdue' : data.showOverdue;
  const mountDone = groupOnly ? groupOnly === 'done' : data.showDone;

  const classify = (items, isDoneFn, isOverdueFn) => {
    const pending = [], overdue = [], done = [];
    items.forEach((hw) => {
      if (isDoneFn(hw)) done.push(hw);
      else if (isOverdueFn(hw)) overdue.push(hw);
      else pending.push(hw);
    });
    return { pending, overdue, done };
  };

  const nativeCls = classify(list, isNativeHomeworkDone, isNativeHomeworkOverdue);
  const yktItems = isPlatformEnabled('ykt') ? (window.yktMatchedHomeworkByCourseId[courseId] || []) : [];
  const yktCls = classify(yktItems, isYktHomeworkDone, isYktHomeworkOverdue);
  const mrjzyItems = isPlatformEnabled('mrjzy') ? (window.mrjzyMatchedHomeworkByCourseId[courseId] || []) : [];
  const mrjzyCls = classify(mrjzyItems, isMrjzyHomeworkDone, isMrjzyHomeworkOverdue);
  const jlgjItems = isPlatformEnabled('jlgj') ? (window.jlgjMatchedHomeworkByCourseId[courseId] || []) : [];
  const jlgjCls = classify(jlgjItems, isJlgjHomeworkDone, isJlgjHomeworkOverdue);

  const sortNativeGroup = (items) => sortHomeworkItemsByDeadline(items, (hw) => hw?.end_time ?? hw?.endTime ?? '');
  const sortExternalGroup = (items) => sortHomeworkItemsByDeadline(items, (hw) => hw?.end ?? hw?.endTime ?? '');
  const nativePendingItems = sortNativeGroup(nativeCls.pending);
  const nativeOverdueItems = mountOverdue ? sortNativeGroup(nativeCls.overdue) : [];
  const nativeDoneItems = mountDone ? sortNativeGroup(nativeCls.done) : [];
  const yktPendingItems = sortExternalGroup(yktCls.pending);
  const yktOverdueItems = mountOverdue ? sortExternalGroup(yktCls.overdue) : [];
  const yktDoneItems = mountDone ? sortExternalGroup(yktCls.done) : [];
  const mrjzyPendingItems = sortExternalGroup(mrjzyCls.pending);
  const mrjzyOverdueItems = mountOverdue ? sortExternalGroup(mrjzyCls.overdue) : [];
  const mrjzyDoneItems = mountDone ? sortExternalGroup(mrjzyCls.done) : [];
  const jlgjPendingItems = sortExternalGroup(jlgjCls.pending);
  const jlgjOverdueItems = mountOverdue ? sortExternalGroup(jlgjCls.overdue) : [];
  const jlgjDoneItems = mountDone ? sortExternalGroup(jlgjCls.done) : [];

  const isYktStandalone = String(courseId).startsWith('ykt-');
  const isMrjzyStandalone = String(courseId).startsWith('mrjzy-');
  const isJlgjStandalone = String(courseId).startsWith('jlgj-');
  const isExternalStandalone = isYktStandalone || isMrjzyStandalone || isJlgjStandalone;
  const yktLoading = !!window.yktHomeworkLoadingByCourse?.[courseId];
  const yktSyncing = isPlatformEnabled('ykt') && ((window.platformLoginState?.ykt || 'checking') === 'checking') && !window.platformLoadedOnce?.ykt;
  const mrjzySyncing = isPlatformEnabled('mrjzy') && ((window.platformLoginState?.mrjzy || 'checking') === 'checking') && !window.platformLoadedOnce?.mrjzy;
  const jlgjHasEarlyLoadingGroups = Array.isArray(window.jlgjCourseGroupsSnapshot) && window.jlgjCourseGroupsSnapshot.some((group) => !!group?.loadingMeta);
  const jlgjSyncing = isPlatformEnabled('jlgj') && (((window.platformLoginState?.jlgj || 'checking') === 'checking') && !window.platformLoadedOnce?.jlgj || jlgjHasEarlyLoadingGroups);

  const yktCourseLink = window.yktMatchedCourseLinkByCourseId[courseId] || '';
  const yktHeaderHtml = isYktStandalone ? '' : `<div style="font-size:12px;color:#0369a1; margin-bottom:4px;">${yktCourseLink ? `<a href="${yktCourseLink}" target="_blank" rel="noopener noreferrer" style="color:#0369a1; text-decoration:none;">雨课堂作业</a>` : '雨课堂作业'}</div>`;
  const yktWrapperStyle = isYktStandalone ? '' : 'margin-top:6px; padding-top:6px; border-top:1px dashed #b3e5fc;';
  const renderYktSection = (items) => yktItems.length && items.length ? `<div style="${yktWrapperStyle}">${yktHeaderHtml}${renderYktHomeworkItems(courseId, items)}</div>` : '';
  const mrjzyHeaderHtml = isMrjzyStandalone ? '' : '<div style="font-size:12px;color:#3730a3; margin-bottom:4px;">每日交作业</div>';
  const renderMrjzySection = (items) => mrjzyItems.length && items.length ? `<div>${mrjzyHeaderHtml}${renderMrjzyHomeworkItems(items)}</div>` : '';
  const jlgjHeaderHtml = isJlgjStandalone ? '' : '<div style="font-size:12px;color:#0f766e; margin-bottom:4px;">接龙管家</div>';
  const renderJlgjSection = (items) => jlgjItems.length && items.length ? `<div>${jlgjHeaderHtml}${renderJlgjHomeworkItems(items)}</div>` : '';

  const applyDoneEnterAnimation = () => {
    if (data.justExpanded) {
      const doneCards = area.querySelectorAll('.hw-card-item[data-homework-done="1"]');
      doneCards.forEach((el) => {
        el.classList.remove('hw-done-enter');
        void el.offsetWidth;
        el.classList.add('hw-done-enter');
        setTimeout(() => el.classList.remove('hw-done-enter'), 220);
      });
    }
    data.justExpanded = false;
    data.justCollapsed = false;
  };
  if (!groupOnly) recomputeCourseHomeworkState(courseId);

  // 教师账号：VE 作业不计入 overdue/done 分类
  const isTeacherMode = !!window.isTeacherAccount;
  const nativeOverdueCount = isTeacherMode ? 0 : nativeCls.overdue.length;
  const nativeDoneCount = isTeacherMode ? 0 : nativeCls.done.length;
  const nativePendingCount = isTeacherMode ? list.length : nativeCls.pending.length;

  const totalOverdueCount = nativeOverdueCount + yktCls.overdue.length + mrjzyCls.overdue.length + jlgjCls.overdue.length;
  const totalDoneCount = nativeDoneCount + yktCls.done.length + mrjzyCls.done.length + jlgjCls.done.length;
  const totalPendingCount = nativePendingCount + yktCls.pending.length + mrjzyCls.pending.length + jlgjCls.pending.length;
  const totalHomeworkCount = list.length + yktItems.length + mrjzyItems.length + jlgjItems.length;

  const renderHomeworkToggle = (kind, action, isExpanded, count, collapsedText, expandedText, collapsedDirection, expandedDirection) => {
    const direction = isExpanded ? expandedDirection : collapsedDirection;
    const label = `${isExpanded ? expandedText : collapsedText} (${count})`;
    return `<button class="btn homework-toggle-btn ${isExpanded ? 'is-expanded' : ''} homework-toggle-btn--${direction}" data-action="${action}" data-course-id="${escapeHtml(String(courseId))}" data-homework-toggle-kind="${kind}" data-count="${escapeHtml(String(count))}" data-collapsed-text="${escapeHtml(collapsedText)}" data-expanded-text="${escapeHtml(expandedText)}" aria-expanded="${isExpanded ? 'true' : 'false'}"><span class="homework-toggle-side" aria-hidden="true"><span class="homework-toggle-line"></span><span class="homework-toggle-arrow"></span><span class="homework-toggle-line"></span></span><span class="homework-toggle-label">${escapeHtml(label)}</span><span class="homework-toggle-side" aria-hidden="true"><span class="homework-toggle-line"></span><span class="homework-toggle-arrow"></span><span class="homework-toggle-line"></span></span></button>`;
  };

  // 教师账号：doneToggleRow 始终使用原文案
  const isTeacherMode2 = !!window.isTeacherAccount;
  const doneToggleRowHtml = totalDoneCount > 0 ? `<div class="homework-toggle-row homework-toggle-row--done">${renderHomeworkToggle('done', 'toggle-done', data.showDone, totalDoneCount, '查看已交作业', '收起已交作业', 'down', 'up')}</div>` : '';
  const forcePublishScoreButtonHtml = (!exportArea && mountDone && !isTeacherMode2 && totalDoneCount > 0) ? renderForcePublishScoreButton(courseId) : '';

  const nativeCourse = (window.currentVeCourseList || []).find((course) => String(
    course?.id || course?.cId || course?.courseId || course?.course_id || ''
  ) === String(courseId));
  const homeworkCourseNum = nativeCourse?.course_num || nativeCourse?.courseNum || nativeCourse?.courseNo || nativeCourse?.course_id || courseId;
  const homeworkFzId = nativeCourse?.fz_id || nativeCourse?.fzId || nativeCourse?.xkhId || nativeCourse?.xkh_id || '';
  const homeworkXqCode = nativeCourse?.xq_code || nativeCourse?.xqCode || getCurrentXqCode();

  const renderNativeHomeworkItems = (items) => (items || []).map((hw) => {
    const originalIdx = list.indexOf(hw);
    const idx = originalIdx >= 0 ? originalIdx : 0;
    const subStatus = hw.subStatus ?? hw.sub_status ?? '';
    const subTime = hw.subTime ?? hw.sub_time ?? '';
    const isDone = isNativeHomeworkDone(hw);
    const overdue = !isDone && isNativeHomeworkOverdue(hw);

    // 教师账号：统一蓝色背景，不区分三类；过时作业用紫色
    const isTeacherMode = !!window.isTeacherAccount;
    const bgColor = isTeacherMode
      ? (overdue ? '#ede9fe' : '#dbeafe')
      : (isDone ? '#e8f5e9' : (overdue ? '#ffebee' : '#fff3e0'));
    const borderColor = isTeacherMode
      ? (overdue ? '#a78bfa' : '#93c5fd')
      : (isDone ? '#4caf50' : (overdue ? '#ef4444' : '#ff9800'));
    const titleColor = isTeacherMode
      ? (overdue ? '#6d28d9' : '#1d4ed8')
      : (isDone ? '#2e7d32' : (overdue ? '#b91c1c' : '#e65100'));
    const detailBtnColor = isTeacherMode
      ? (overdue ? '#6d28d9' : '#1d4ed8')
      : (isDone ? '#2E7D32' : (overdue ? '#b91c1c' : '#E65100'));
    const title = hw.title || hw.workTitle || hw.courseNoteTitle || '作业';
    const homeworkSubType = Number(hw.subType ?? hw.sub_type);
    const homeworkTypeLabel = ({ 0: '作业', 1: '课程报告', 2: '实验' })[homeworkSubType] || '作业';
    const homeworkCourseToPage = globalThis.BjtuVeHomeworkCore.courseToPageForSubType(homeworkSubType);
    const homeworkPageUrl = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=${homeworkCourseToPage}&courseId=${encodeURIComponent(homeworkCourseNum)}&cId=${encodeURIComponent(courseId)}&xknId=${encodeURIComponent(homeworkFzId)}&xkhId=${encodeURIComponent(homeworkFzId)}&xqCode=${encodeURIComponent(homeworkXqCode)}`;
    const detailUrl = veHomeworkTitleLink === 'detail' && globalThis.BjtuVeHomeworkCore.homeworkDetailUrl(hw, {
      courseId, courseNum: homeworkCourseNum, fzId: homeworkFzId, xqCode: homeworkXqCode,
      teacherId: nativeCourse?.teacher_id ?? nativeCourse?.teacherId
    });
    const sub = hw.subStatus || (isDone ? '已提交' : '未提交');
    const time = hw.subTime || '';
    const deadline = hw.end_time || hw.endTime || '';

    const obtainedScore = hw.lastScore ?? hw.oldScore ?? hw.old_score ?? hw.finalScore ?? hw.final_score ?? '';
    const fullScore = hw.score ?? hw.fullScore ?? hw.maxScore ?? hw.totalScore ?? '';
    const upId = hw.id ?? hw.upId ?? hw.upid ?? hw.UPID ?? hw.up_id ?? '';
    const snId = hw.snId ?? hw.snid ?? hw.SNID ?? hw.noteSnId ?? hw.note_sn_id ?? '';
    const scoreParam = String(fullScore ?? '').trim() || String(obtainedScore ?? '').trim();
    const scoreViewUrl = (upId && snId) ? `${BASE_VE}back/course/courseWorkInfo.shtml?method=piGaiDiv&upId=${encodeURIComponent(String(upId))}&id=${encodeURIComponent(String(snId))}&uLevel=2&score=${encodeURIComponent(scoreParam || '100')}` : '';
    const scoreKey = buildHomeworkScoreKey(upId, snId);
    const cachedScore = window.homeworkScoreCacheByKey[scoreKey];

    let scoreHtml = '';
    if (isTeacherMode) {
      const shownTotal = String(fullScore || '').trim();
      if (shownTotal) {
        scoreHtml = `<span style="font-weight:bold; color:#1d4ed8; margin-left:5px;">[总分 ${escapeHtml(shownTotal)}]</span>`;
      }
    } else if (cachedScore !== undefined && cachedScore !== null) {
      scoreHtml = globalThis.BjtuHomeworkUi.scoreBadgeHtml({ userScore: cachedScore, totalScore: fullScore || null, escape: escapeHtml });
    } else if (isDone) {
      const shown = String(obtainedScore || '').trim();
      if (shown) {
        scoreHtml = globalThis.BjtuHomeworkUi.scoreBadgeHtml({ userScore: shown, totalScore: fullScore || null, escape: escapeHtml });
      }
    }

    const listedContent = normalizeHomeworkContent(hw.content || hw.content_clean || hw.workContent);
    const detailContent = listedContent ? '' : getVeHomeworkOriginalContent(hw);
    const richContent = detailContent ? globalThis.BjtuHomeworkUi.sanitizeRichHtml(detailContent, { preserveAppearance: true, baseUrl: BASE_VE }) : listedContent;
    const contentHtml = richContent ? `<div class="ve-homework-rich-content" data-preserve-rich-html>${richContent}</div>` : '';
    const nativeKeySeed = String(upId || snId || hw.id || hw.upId || hw.noteId || hw.courseNoteId || '').trim();
    const expandKey = `native:${nativeKeySeed || `idx-${idx}`}`;
    const expanded = isHomeworkDetailExpanded(courseId, expandKey);
    const attachmentHtml = renderHomeworkAttachments(hw, borderColor, bgColor, { courseId, register: !exportArea });
    const expandableBaseBg = isTeacherMode ? (overdue ? 'rgba(237,233,254,0.78)' : 'rgba(219,234,254,0.78)') : (isDone ? 'rgba(232,245,233,0.75)' : 'rgba(255,243,224,0.78)');
    const expandable = renderExpandableHtml(contentHtml, {
      emptyHtml: '<span style="color:#999;">无内容</span>',
      hideWhenEmpty: true,
      baseBg: expandableBaseBg,
      flatDisplay: true,
      courseId,
      expandKey,
      expanded
    });
    const viewBtnColor = isTeacherMode ? '#1d4ed8' : (isDone ? '#2E7D32' : '#0ea5e9');
    const submitCount = hw.submitCount ?? hw.submit_count ?? hw.subCount ?? '';
    const allCount = hw.allCount ?? hw.all_count ?? hw.totalCount ?? '';
    const submitCountHtml = submitCount !== '' || allCount !== ''
      ? `<span style="margin-left:10px; white-space:nowrap;">提交人数: <span style="font-weight:700; color:#111827;">${escapeHtml(String(submitCount || 0))}/${escapeHtml(String(allCount || 0))}</span></span>`
      : '';

    // 教师账号：作业 ID（用于批量下载）
    const homeworkId = String(hw.id || '').trim();
    const batchDownloadUrl = homeworkId ? `http://123.121.147.7:88/ve/back/coursePlatform/homeWork.shtml?method=batchDownloadWorks&id=${encodeURIComponent(homeworkId)}` : '';
    const viewActionText = globalThis.BjtuHomeworkUi.actionLabel('ve', 'view', { lead: '' });
    const submitActionText = globalThis.BjtuHomeworkUi.actionLabel('ve', 'submit', { lead: '' });

    // 按钮区域：教师账号显示"批量下载已交作业"，否则显示"提交"
    const actionButtonsHtml = isTeacherMode
      ? `<div style="display:flex; align-items:center; gap:6px;">
          ${scoreViewUrl ? `<a class="btn" href="${scoreViewUrl}" target="_blank" rel="noopener noreferrer" style="background:${viewBtnColor}; padding: 2px 8px; font-size: 12px; text-decoration:none; color:#fff;">${viewActionText}</a>` : ''}
          ${batchDownloadUrl ? `<button type="button" class="btn" data-action="download-homework-package" data-download-url="${escapeHtml(batchDownloadUrl)}" ${browserPackageDownloads.has(batchDownloadUrl) ? 'disabled' : ''} style="background:${detailBtnColor}; padding: 2px 8px; font-size: 12px; color:#fff;">批量下载已交作业</button>` : '<span style="font-size:12px; color:#999;">无作业包</span>'}
        </div>`
      : `<div style="display:flex; align-items:center; gap:6px;">
          ${scoreViewUrl ? `<a class="btn" href="${scoreViewUrl}" target="_blank" rel="noopener noreferrer" style="background:${viewBtnColor}; padding: 2px 8px; font-size: 12px; text-decoration:none; color:#fff;">${viewActionText}</a>` : ''}
          <button type="button" class="btn submit-toggle-btn" data-action="open-submit" data-submit-label="${escapeHtml(submitActionText)}" aria-expanded="false" data-course-id="${escapeHtml(String(courseId))}" data-hw-index="${idx}" style="background:${detailBtnColor}; padding: 2px 8px; font-size: 12px;">${submitActionText}</button>
        </div>`;

    // 提交面板（仅非教师账号显示）
    const showSubmitAsTeacher = overdue || isDone;
    const cachedSubmitStuId = showSubmitAsTeacher ? getCurrentStudentStuIdCache(courseId) : '';
    const submitPanelHtml = isTeacherMode ? '' : `
        <div class="submit-panel" data-submit-panel="1" data-homework-id="${escapeHtml(String(upId))}" style="display:none;">
          <textarea data-submit-content="1" placeholder="请输入作业内容（可为空）"></textarea>
          <div class="hint">可勾选已上传文件作为作业附件一并提交；不勾选则仅提交文本内容。</div>
          <div class="actions">
            ${showSubmitAsTeacher ? `<label class="submit-as-teacher-option" data-submit-as-teacher-option="1" title="普通提交出错时可尝试开启此选项">
              <input type="checkbox" data-submit-as-teacher="1"${overdue ? ' checked' : ''}${cachedSubmitStuId ? ` data-stu-id="${escapeHtml(cachedSubmitStuId)}"` : ''}>
              <span class="submit-as-teacher-text">以教师身份提交${cachedSubmitStuId ? `（stu_id: ${escapeHtml(cachedSubmitStuId)}）` : ''}</span>
              <span class="submit-as-teacher-loading" style="display:none;">
                <span class="spinner"></span>
                <span class="submit-as-teacher-loading-text">正在获取stu_id…</span>
              </span>
            </label>` : ''}
            <button class="btn confirm-submit-btn" style="background:#2563eb; padding:4px 10px; font-size:12px;" data-action="confirm-submit" data-course-id="${escapeHtml(String(courseId))}" data-hw-index="${idx}">确定</button>
          </div>
        </div>`;

    return globalThis.BjtuHomeworkUi.renderHomeworkCard({
      done: !isTeacherMode && isDone,
      deadlineGradient: !isTeacherMode,
      teacher: isTeacherMode,
      overdue,
      deadline,
      background: bgColor,
      border: borderColor,
      titleHtml: globalThis.BjtuHomeworkUi.titleHtml({ typeLabel: homeworkTypeLabel, typeHref: homeworkPageUrl, title, color: titleColor, href: detailUrl || homeworkPageUrl, escape: escapeHtml }),
      metaHtml: globalThis.BjtuHomeworkUi.deadlineMetaHtml({
        deadline,
        formatted: deadline,
        startTime: hw.open_date ?? hw.openDate ?? '',
        startFormatted: hw.open_date ?? hw.openDate ?? '',
        done: isDone,
        overdue,
        showCountdown: !isTeacherMode,
        tailHtml: submitCountHtml,
        escape: escapeHtml
      }),
      scoreHtml,
      comment: hw.pigaiContent || '',
      escape: escapeHtml,
      actionsHtml: actionButtonsHtml,
      attributes: `data-copy-ve-course-id="${escapeHtml(courseId)}" data-copy-ve-hw-index="${idx}"`,
      detailHtml: `${attachmentHtml}${expandable ? `<div style="margin-top:3px;border-top:1px dashed ${borderColor}40;padding-top:0;">${expandable}</div>` : ''}`,
      extraHtml: submitPanelHtml
    });
  }).join('');

  const renderHomeworkGroup = (kind) => {
    // 教师账号：VE 作业不分类，直接合并在 teacher group
    if (window.isTeacherAccount) {
      // 外部分类保持不变
      if (kind === 'overdue') {
        return `${renderYktSection(yktOverdueItems)}${renderMrjzySection(mrjzyOverdueItems)}${renderJlgjSection(jlgjOverdueItems)}`;
      }
      if (kind === 'done') {
        return `${renderYktSection(yktDoneItems)}${renderMrjzySection(mrjzyDoneItems)}${renderJlgjSection(jlgjDoneItems)}`;
      }
      return `${renderYktSection(yktPendingItems)}${renderMrjzySection(mrjzyPendingItems)}${renderJlgjSection(jlgjPendingItems)}`;
    }
    if (kind === 'overdue') {
      return `${renderNativeHomeworkItems(nativeOverdueItems)}${renderYktSection(yktOverdueItems)}${renderMrjzySection(mrjzyOverdueItems)}${renderJlgjSection(jlgjOverdueItems)}`;
    }
    if (kind === 'done') {
      return `${renderNativeHomeworkItems(nativeDoneItems)}${renderYktSection(yktDoneItems)}${renderMrjzySection(mrjzyDoneItems)}${renderJlgjSection(jlgjDoneItems)}`;
    }
    return `${renderNativeHomeworkItems(nativePendingItems)}${renderYktSection(yktPendingItems)}${renderMrjzySection(mrjzyPendingItems)}${renderJlgjSection(jlgjPendingItems)}`;
  };

  // 教师账号：VE 作业按过时/非过时分为两组
  const teacherNonOverdueItems = window.isTeacherAccount ? list.filter((hw) => !isNativeHomeworkOverdue(hw)) : [];
  const teacherOverdueItems = window.isTeacherAccount ? list.filter((hw) => isNativeHomeworkOverdue(hw)) : [];
  const teacherNonOverdueHtml = !groupOnly && window.isTeacherAccount ? renderNativeHomeworkItems(teacherNonOverdueItems) : '';
  const teacherOverdueHtmlRaw = mountOverdue && window.isTeacherAccount ? renderNativeHomeworkItems(teacherOverdueItems) : '';

  const overdueHtml = mountOverdue ? renderHomeworkGroup('overdue') : '';
  const pendingHtml = groupOnly ? '' : renderHomeworkGroup('pending');
  const doneHtml = mountDone ? renderHomeworkGroup('done') : '';

  // 教师模式：将 VE 过时作业合并到 overdue 组中，使用统一折叠切换
  const mergedOverdueHtml = window.isTeacherAccount
    ? `${teacherOverdueHtmlRaw}${overdueHtml}`
    : overdueHtml;
  const groupHtml = (kind,html,expanded) => html
    ? `<div class="homework-group homework-group--${kind}${expanded ? '' : ' is-hidden'}" data-homework-group="${kind}" data-expanded="${expanded ? '1' : '0'}" aria-hidden="${expanded ? 'false' : 'true'}">${html}</div>`
    : '';
  const overdueGroup = groupHtml('overdue',mergedOverdueHtml,!groupOnly && data.showOverdue);
  const doneGroup = groupHtml('done',forcePublishScoreButtonHtml + doneHtml,!groupOnly && data.showDone);
  if (groupOnly) {
    const row = area.querySelector(`.homework-toggle-row--${groupOnly}`);
    row?.insertAdjacentHTML('afterend',groupOnly === 'overdue' ? overdueGroup : doneGroup);
    return;
  }

  const overdueCollapsedText = isTeacherMode2 ? '查看过时作业' : '查看逾期作业';
  const overdueExpandedText = isTeacherMode2 ? '收起过时作业' : '收起逾期作业';
  const mergedOverdueCount = window.isTeacherAccount
    ? teacherOverdueItems.length + (totalOverdueCount - nativeOverdueCount)
    : totalOverdueCount;
  const mergedOverdueToggleRowHtml = mergedOverdueCount > 0
    ? `<div class="homework-toggle-row homework-toggle-row--overdue">${renderHomeworkToggle('overdue', 'toggle-overdue', data.showOverdue, mergedOverdueCount, overdueCollapsedText, overdueExpandedText, 'down', 'up')}</div>`
    : '';

  const pendingTypeLabels = [
    ...(window.veHomeworkPendingTypesByCourse?.[courseId] || []),
    ...(window.yktHomeworkPendingTypesByCourse?.[courseId] || [])
  ];
  const hasTypeLoadingState = Object.prototype.hasOwnProperty.call(window.veHomeworkPendingTypesByCourse || {}, courseId)
    || Object.prototype.hasOwnProperty.call(window.yktHomeworkPendingTypesByCourse || {}, courseId);
  const hasPendingTypeLoads = pendingTypeLabels.length > 0;
  const typeLoadingHtml = globalThis.BjtuHomeworkUi.typeLoadingHtml(pendingTypeLabels, { escape: escapeHtml });
  const loadingText = isMrjzyStandalone ? '正在同步每日交作业…' : '正在获取作业…';
  const standaloneSyncing = isYktStandalone ? (yktLoading || yktSyncing) : (isMrjzyStandalone ? mrjzySyncing : jlgjSyncing);
  const loadingHtml = isExternalStandalone && standaloneSyncing && !hasTypeLoadingState ? `<div class="spinner" style="border-color:#2196F3; border-top-color:transparent; display:inline-block;${spinnerPhaseDelayStyle()}"></div> ${loadingText}` : '';
  const emptyExternalTip = isExternalStandalone && totalHomeworkCount === 0 && !standaloneSyncing ? '<span style="color:#999;">没有作业数据</span>' : '';
  const noPendingTip = !hasPendingTypeLoads && !isTeacherMode2 && totalHomeworkCount > 0 && totalPendingCount === 0
    ? `<div class="homework-empty-tip" style="color:#4CAF50; margin-top:2px;">${totalOverdueCount > 0 ? '✓ 没有作业待交' : '✓ 所有作业已交'}</div>`
    : '';
  const noRelatedTip = !hasPendingTypeLoads && !isTeacherMode2 && !pendingHtml && totalHomeworkCount > 0 && !noPendingTip ? '<span class="homework-empty-tip" style="color:#999;">无未交作业</span>' : '';
  const noDataTip = !hasPendingTypeLoads && !isExternalStandalone && totalHomeworkCount === 0 ? '<span style="color:#999;">没有作业数据</span>' : '';

  const homeworkAnimationSnapshot = BjtuColors.captureAnimations(area);
  // 教师账号：VE 非过时作业始终可见（蓝色）
  const teacherNonOverdueSectionHtml = (window.isTeacherAccount && teacherNonOverdueHtml)
    ? `<div class="homework-group homework-group--pending" data-homework-group="teacher-active">${teacherNonOverdueHtml}</div>`
    : '';

  area.innerHTML = `${typeLoadingHtml}${loadingHtml}${emptyExternalTip}${noDataTip}${mergedOverdueToggleRowHtml}${overdueGroup}${teacherNonOverdueSectionHtml}${pendingHtml ? `<div class="homework-group homework-group--pending" data-homework-group="pending">${pendingHtml}</div>` : ''}${noPendingTip || noRelatedTip}${doneToggleRowHtml}${doneGroup}`;
  applyExpandableAutoToggle(area);
  BjtuColors.restoreAnimations(area, homeworkAnimationSnapshot);
  applyDoneEnterAnimation();
  refreshUploadSelectVisibility();
  updateAllCountdowns(area);
}

// Videos (best-effort implementation)
async function fetchVideoLinkInternal(containerId, videoId, courseNum, fzId, teacherId, { signal = null, onLinkExpired = null } = {}) {
  const getLinksDiv = () => document.getElementById(containerId);
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);
  if (!getLinksDiv()) return false;

  try {
    const postUrl = `${BASE_VE}back/resourceSpace.shtml`;
    const postBody = new URLSearchParams({ method: 'rpinfoDownloadUrl', rpId: String(videoId) });
    const referer = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=10480&courseId=${encodeURIComponent(courseNum)}&dataSource=1&cId=122618&xkhId=${encodeURIComponent(fzId)}&xqCode=${encodeURIComponent(getCurrentXqCode())}&teacherId=${encodeURIComponent(teacherId)}`;

    const { text, res } = await fetchText(postUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': referer,
        'Accept': 'application/json, text/javascript, */*; q=0.01'
      },
      body: postBody.toString(),
      signal: getCombinedAbortSignal(window.globalVeAbortController?.signal, signal)
    });

    if (isLikelyLoginPageHtml(text, res?.url)) {
      if (typeof onLinkExpired === 'function') onLinkExpired();
      const linksDiv = getLinksDiv();
      if (linksDiv) linksDiv.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      await restartVePlatformForLoginExpired('回放下载链接登录已失效，正在重启智慧课程平台…');
      return 'LOGIN_REQUIRED';
    }

    if (isStale()) return false;

    const detailData = parseVeJson(text);

    if (detailData.flag === false || (String(detailData.STATUS) === '1' && String(detailData.ERRMSG || '').includes('不合法'))) {
      const linksDiv = getLinksDiv();
      if (!linksDiv) return false;
      if (isStale()) return false;

      if (typeof onLinkExpired === 'function') onLinkExpired();
      linksDiv.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      await restartVePlatformForLoginExpired('回放下载链接登录已失效，正在重启智慧课程平台…');
      return 'LOGIN_REQUIRED';
    }

    // New/alt format: {flag:true, html:"<a...>"}
    const html = (detailData.html || '').trim();
    const emptyLinkSuccess = detailData.flag === true || String(detailData.STATUS) === '0';
    if (emptyLinkSuccess && !html) {
      const linksDiv = getLinksDiv();
      if (!linksDiv) return false;
      if (isStale()) return false;
      linksDiv.style.color = '#9C27B0';
      linksDiv.style.fontWeight = 'bold';
      linksDiv.innerHTML = '<span style="color:#999;">未返回链接</span>';
      return true;
    }
    if (html && emptyLinkSuccess) {
      const linksDiv = getLinksDiv();
      if (!linksDiv) return false;
      if (isStale()) return false;
      linksDiv.style.color = '#9C27B0';
      linksDiv.style.fontWeight = 'bold';
      linksDiv.innerHTML = html;

      // style anchors
      const aTags = linksDiv.querySelectorAll('a');
      aTags.forEach(a => {
        a.style.color = '#7B1FA2';
        a.style.textDecoration = 'none';
        a.style.fontWeight = 'bold';
        a.target = '_blank';
        a.style.fontSize = '14px';
        a.style.marginRight = '20px';
        a.style.float = 'none';
        a.style.display = 'inline-block';
      });
      return true;
    }

    const linksDiv = getLinksDiv();
    if (!linksDiv) return false;
    if (isStale()) return false;
    if (typeof onLinkExpired === 'function') onLinkExpired();
    linksDiv.style.color = '#9C27B0';
    linksDiv.style.fontWeight = 'bold';
    linksDiv.innerHTML = '<span class="error" style="color:#f44336;">[链接获取失败，正在重启]</span>';
    await restartVePlatformForLoginExpired('回放下载链接获取失败，正在重启智慧课程平台…');
    return 'LOGIN_REQUIRED';
  } catch (e) {
    const linksDiv = getLinksDiv();
    if (e?.name === 'AbortError') return false;
    if (String(e?.message || e) === 'LOGIN_REQUIRED') return 'LOGIN_REQUIRED';
    if (typeof onLinkExpired === 'function') onLinkExpired();
    if (linksDiv) linksDiv.innerHTML = '<span class="error" style="color:#f44336;">[链接获取失败，正在重启]</span>';
    await restartVePlatformForLoginExpired('回放下载链接获取失败，正在重启智慧课程平台…');
    return 'LOGIN_REQUIRED';
  }
}

window.__fetchVideoDetail = async function (rpId, courseId, xkhId, teacherId, btnEl) {
  const container = btnEl.closest('div');
  const span = container.querySelector('.video-link');
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);
  span.textContent = '获取中…';
  try {
    const postUrl = `${BASE_VE}back/resourceSpace.shtml`;
    const postBody = new URLSearchParams({ method: 'rpinfoDownloadUrl', rpId: rpId });
    const referer = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=10480&courseId=${encodeURIComponent(courseId)}&dataSource=1&cId=122618&xkhId=${encodeURIComponent(xkhId)}&xqCode=${encodeURIComponent(getCurrentXqCode())}&teacherId=${encodeURIComponent(teacherId)}`;
    const { text, res } = await fetchText(postUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': referer,
        'Accept': 'application/json, text/javascript, */*; q=0.01'
      },
      body: postBody.toString()
    });

    if (isStale()) return;

    if (isLikelyLoginPageHtml(text, res?.url)) {
      span.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      await restartVePlatformForLoginExpired('回放下载链接登录已失效，正在重启智慧课程平台…');
      return;
    }

    const data = JSON.parse(text);
    if (data?.flag === false || (data?.STATUS === '1' && String(data?.ERRMSG || '').includes('不合法'))) {
      if (isStale()) return;
      span.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      await restartVePlatformForLoginExpired('回放下载链接登录已失效，正在重启智慧课程平台…');
      return;
    }
    const html = data?.html || '';
    if (!html) {
      if (isStale()) return;
      span.textContent = '未返回链接';
      return;
    }
    // Best-effort: find first http(s) link
    const m = html.match(/https?:\/\/[^\s"']+/);
    if (m?.[0]) {
      if (isStale()) return;
      span.innerHTML = `<a class="url-link" href="${m[0]}" target="_blank">${m[0]}</a>`;
    } else {
      if (isStale()) return;
      span.textContent = '已返回 HTML（未解析出直链）';
    }
  } catch (e) {
    if (isStale()) return;
    span.textContent = 'Err: ' + e.message;
  }
};

if (loginBtn) loginBtn.addEventListener('click', doLoginFlow);
if (cancelBtn) cancelBtn.addEventListener('click', () => dismissLoginModal());

// Delegated handlers (extension CSP blocks inline onclick)
courseListDiv.addEventListener('mouseover', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const wrap = t.closest('.ve-course-num-wrap');
  if ((wrap instanceof HTMLElement)) {
    const from = e.relatedTarget;
    if (from instanceof Node && wrap.contains(from)) return;
    const courseId = String(wrap.dataset.courseId || '').trim();
    const courseNum = String(wrap.dataset.courseNum || '').trim();
    const fzId = String(wrap.dataset.fzId || '').trim();
    if (!courseId || !courseNum) return;
    hydrateVeCourseTeachersMeta(courseId, courseNum, fzId).catch(() => { });
    return;
  }
  const studentWrap = t.closest('.ve-student-wrap');
  if ((studentWrap instanceof HTMLElement)) {
    const from = e.relatedTarget;
    if (from instanceof Node && studentWrap.contains(from)) return;
    const courseId = String(studentWrap.dataset.courseId || '').trim();
    if (!courseId) return;
    hydrateVeStudentsMeta(courseId).catch(() => { });
    return;
  }
  // 教师姓名悬停
  const teacherWrap = t.closest('.ve-teacher-wrap');
  if ((teacherWrap instanceof HTMLElement)) {
    const from = e.relatedTarget;
    if (from instanceof Node && teacherWrap.contains(from)) return;
    const courseId = String(teacherWrap.dataset.courseId || '').trim();
    if (!courseId) return;
    const card = teacherWrap.closest('.file-item');
    const courseNumWrap = card?.querySelector('.ve-course-num-wrap');
    const courseNum = String(courseNumWrap?.dataset?.courseNum || '').trim();
    if (!courseNum) return;
    hydrateVeTeacherMeta(courseId, courseNum, '').catch(() => { });
    return;
  }
});

function shouldCollapseDetailDownward(body) {
  if (!window.collapseHomeworkDetailsDownward) return false;
  let visibleTop = 0;
  for (let node = body.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(node).overflowY)) {
      visibleTop = Math.max(visibleTop, node.getBoundingClientRect().top + node.clientTop);
    }
  }
  const stickyHeader = body.closest('.right-column')?.querySelector('.course-header');
  if (stickyHeader && ['sticky', 'fixed'].includes(getComputedStyle(stickyHeader).position)) {
    visibleTop = Math.max(visibleTop, stickyHeader.getBoundingClientRect().bottom);
  }
  return body.getBoundingClientRect().top < visibleTop;
}

function keepExpandableTogglePosition(toggle) {
  let top = toggle.getBoundingClientRect().top;
  const scrollTargets = [];
  for (let node = toggle.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight + 1) scrollTargets.push(node);
  }
  if (document.scrollingElement && !scrollTargets.includes(document.scrollingElement)) {
    scrollTargets.push(document.scrollingElement);
  }
  const lastScrollTops = new Map(scrollTargets.map((target) => [target, target.scrollTop]));
  let stopped = false;
  let intendedScroll = 0;
  let lastInputAt = 0;
  let lastInputDirection = 0;
  let lastTouchY = null;
  const recordInput = (delta) => {
    if (!Number.isFinite(delta) || !delta) return;
    if (lastInputDirection && Math.sign(delta) !== lastInputDirection) intendedScroll = 0;
    intendedScroll += delta;
    lastInputAt = performance.now();
    lastInputDirection = Math.sign(delta);
  };
  const onWheel = (event) => {
    if (event.ctrlKey) return;
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
    recordInput(event.deltaY * multiplier);
  };
  const onTouchStart = (event) => {
    lastTouchY = event.touches[0]?.clientY ?? null;
  };
  const onTouchMove = (event) => {
    const y = event.touches[0]?.clientY;
    if (y == null) return;
    if (lastTouchY != null) recordInput(lastTouchY - y);
    lastTouchY = y;
  };
  const stop = () => {
    stopped = true;
    document.removeEventListener('wheel', onWheel, true);
    document.removeEventListener('touchstart', onTouchStart, true);
    document.removeEventListener('touchmove', onTouchMove, true);
  };
  document.addEventListener('wheel', onWheel, { capture: true, passive: true });
  document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
  const update = () => {
    if (stopped) return;
    if (!toggle.isConnected) {
      stop();
      return;
    }
    let actualScroll = 0;
    for (const target of scrollTargets) {
      actualScroll += target.scrollTop - lastScrollTops.get(target);
    }
    const recentInput = performance.now() - lastInputAt < 350;
    if (!recentInput) intendedScroll = 0;
    if (actualScroll && Math.sign(actualScroll) === lastInputDirection && recentInput) {
      const userScroll = intendedScroll && Math.sign(intendedScroll) === Math.sign(actualScroll)
        ? Math.sign(actualScroll) * Math.min(Math.abs(actualScroll), Math.abs(intendedScroll))
        : actualScroll;
      top -= userScroll;
      intendedScroll -= userScroll;
    }
    let delta = toggle.getBoundingClientRect().top - top;
    for (const target of scrollTargets) {
      if (Math.abs(delta) <= 0.5) break;
      const before = target.scrollTop;
      target.scrollTop += delta;
      delta -= target.scrollTop - before;
    }
    for (const target of scrollTargets) lastScrollTops.set(target, target.scrollTop);
  };
  return { update, stop };
}

courseListDiv.addEventListener('click', async (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const actionEl = t.closest('[data-action]');
  if (!(actionEl instanceof HTMLElement)) return;
  const action = String(actionEl.dataset.action || '').trim();

  if (action === 'toggle-homework-copy') {
    e.preventDefault();
    globalThis.BjtuHomeworkCopy.prepareMenu(actionEl);
    return;
  }
  if (action === 'copy-homework-details') {
    e.preventDefault();
    e.stopPropagation();
    const card = actionEl.closest('.hw-card-item');
    const format = actionEl.dataset.format;
    const menu = actionEl.closest('.homework-copy-menu');
    if (menu) {
      menu.hidePopover();
      globalThis.BjtuHomeworkCopy.chooseFormat(format);
    }
    const { copyVeCourseId, copyVeHwIndex } = card.dataset;
    const homework = window.courseHomeworkData[copyVeCourseId]?.list?.[copyVeHwIndex];
    try {
      const original = copyVeCourseId === undefined ? undefined : (getVeHomeworkOriginalContent(homework) ?? '');
      const result = await globalThis.BjtuHomeworkCopy.copy(card, format, original);
      showToast(result === 'text-fallback' ? '此浏览器无法复制 HTML，已复制纯文本' : '已复制作业详情', 'success', 1600);
    } catch (error) {
      showToast(String(error.message || error), 'error', 2200);
    }
    return;
  }

  if (action === 'download-homework-package') {
    e.preventDefault();
    e.stopPropagation();
    if (actionEl.disabled) return;
    actionEl.disabled = true;
    try {
      await downloadVeBatchFromUi(actionEl.dataset.downloadUrl);
    } catch (error) {
      showToast(`批量下载已交作业失败：${error?.message || error}`, 'error');
    } finally {
      actionEl.disabled = false;
    }
    return;
  }

  if (action === 'courseware' || action === 'videos') {
    const card = actionEl.closest('.file-item[id^="course-"]');
    if (!(card instanceof HTMLElement)) return;
    const rawId = String(card.dataset.courseId || card.id.replace(/^course-/, '') || '').trim();
    if (!rawId) return;
    const meta = card.querySelector('.ve-course-num-wrap');
    const courseNum = String(actionEl.dataset.courseNum || meta?.dataset?.courseNum || rawId).trim();
    const fzId = String(actionEl.dataset.fzId || meta?.dataset?.fzId || '').trim();
    e.preventDefault();
    e.stopPropagation();
    if (action === 'courseware') {
      toggleCoursewareFromCache(actionEl, rawId, courseNum, fzId);
    } else {
      actionEl.dataset.courseNum = courseNum;
      actionEl.dataset.fzId = fzId;
      toggleReplayFromCache(actionEl, rawId);
    }
    return;
  }

  if (action === 'toggle-expand') {
    const box = actionEl.closest('.expandable-box');
    if (!box) return;
    const openText = actionEl.dataset.openText || '点击展开详情';
    const closeText = actionEl.dataset.closeText || '点击收起';
    const body = box.querySelector('.expandable-body');
    const isExpanded = box.classList.contains('expanded');

    if (body instanceof HTMLElement) {
      const from = body.getBoundingClientRect().height;
      const interruptedCollapse = box.__detailCollapseState;
      const interruptedExpansion = box.__detailExpandState;
      body.__heightMotion?.cancel();
      body.style.transition = 'none';
      actionEl.style.transition = 'none';
      actionEl.style.transform = '';
      if (!isExpanded) {
        const positionTracker = interruptedCollapse?.downward
          ? keepExpandableTogglePosition(actionEl)
          : null;
        if (interruptedCollapse) delete box.__detailCollapseState;
        const previousPaddingBottom = interruptedCollapse?.paddingBottom ?? box.style.paddingBottom;
        const basePaddingBottom = interruptedCollapse?.basePaddingBottom
          ?? (parseFloat(getComputedStyle(box).paddingBottom) || 0);
        const startSpace = Math.max(0, (parseFloat(getComputedStyle(box).paddingBottom) || 0) - basePaddingBottom);
        const previousPosition = interruptedCollapse?.position ?? actionEl.style.position;
        const previousMarginTop = interruptedCollapse?.marginTop ?? actionEl.style.marginTop;
        box.classList.add('expanded');
        const toggleSpace = actionEl.getBoundingClientRect().height
          + (parseFloat(getComputedStyle(actionEl).marginTop) || 0);
        actionEl.style.position = 'absolute';
        actionEl.style.marginTop = '0px';
        body.style.maxHeight = '';
        body.style.boxSizing = 'border-box';
        body.style.height = `${from}px`;
        body.style.overflow = 'hidden';
        const to = limitListMotionHeight(body, Math.max(from + 1, body.scrollHeight));
        const expandState = { paddingBottom: previousPaddingBottom, basePaddingBottom,
          position: previousPosition, marginTop: previousMarginTop };
        box.__detailExpandState = expandState;
        void animateHeightWithMotion(body, from, to, (height, progress) => {
          body.style.height = `${height}px`;
          box.style.paddingBottom = `${basePaddingBottom + startSpace + (toggleSpace - startSpace) * progress}px`;
          positionTracker?.update();
        }).then((completed) => {
          if (box.__detailExpandState === expandState) {
            box.style.paddingBottom = previousPaddingBottom;
            actionEl.style.position = previousPosition;
            actionEl.style.marginTop = previousMarginTop;
            delete box.__detailExpandState;
          }
          if (completed) {
            body.style.height = '';
            body.style.maxHeight = '';
            body.style.boxSizing = '';
            body.style.overflow = '';
            body.style.transition = '';
            actionEl.style.transition = '';
          }
          if (positionTracker) {
            if (completed) requestAnimationFrame(() => {
              positionTracker.update();
              positionTracker.stop();
            });
            else positionTracker.stop();
          }
        });
      } else {
        const downward = shouldCollapseDetailDownward(body);
        const positionTracker = downward
          ? keepExpandableTogglePosition(actionEl)
          : null;
        if (interruptedExpansion) delete box.__detailExpandState;
        const previousBoxHeight = interruptedExpansion ? 0 : box.getBoundingClientRect().height;
        const previousPaddingBottom = interruptedExpansion?.paddingBottom ?? box.style.paddingBottom;
        const basePaddingBottom = interruptedExpansion?.basePaddingBottom
          ?? (parseFloat(getComputedStyle(box).paddingBottom) || 0);
        const existingSpace = Math.max(0, (parseFloat(getComputedStyle(box).paddingBottom) || 0) - basePaddingBottom);
        const previousPosition = interruptedExpansion?.position ?? actionEl.style.position;
        const previousMarginTop = interruptedExpansion?.marginTop ?? actionEl.style.marginTop;
        box.classList.remove('expanded');
        const collapsedLines = box.classList.contains('expandable-box--replay')
          ? window.replayDetailCollapsedLines
          : window.homeworkDetailCollapsedLines;
        body.style.height = '';
        body.style.maxHeight = detailCollapsedMaxHeight(collapsedLines);
        const to = body.getBoundingClientRect().height;
        body.style.maxHeight = 'none';
        body.style.boxSizing = 'border-box';
        body.style.height = `${from}px`;
        body.style.overflow = 'hidden';
        // Keep the toggle at the bottom inside the card while its flow space shrinks away.
        const toggleSpace = interruptedExpansion
          ? existingSpace
          : Math.max(0, previousBoxHeight - box.getBoundingClientRect().height);
        const collapseState = { downward, paddingBottom: previousPaddingBottom, basePaddingBottom,
          position: previousPosition, marginTop: previousMarginTop };
        box.__detailCollapseState = collapseState;
        box.style.paddingBottom = `${basePaddingBottom + toggleSpace}px`;
        void animateHeightWithMotion(body, from, to, (height, progress) => {
          body.style.height = `${height}px`;
          box.style.paddingBottom = `${basePaddingBottom + toggleSpace * (1 - progress)}px`;
          positionTracker?.update();
        }).then((completed) => {
          if (box.__detailCollapseState === collapseState) {
            box.style.paddingBottom = previousPaddingBottom;
            actionEl.style.position = previousPosition;
            actionEl.style.marginTop = previousMarginTop;
            delete box.__detailCollapseState;
          }
          if (completed) {
            body.style.height = '';
            body.style.maxHeight = '';
            body.style.boxSizing = '';
            body.style.overflow = '';
            body.style.transition = '';
            actionEl.style.transition = '';
          }
          if (positionTracker) {
            if (completed) requestAnimationFrame(() => {
              positionTracker.update();
              positionTracker.stop();
            });
            else positionTracker.stop();
          }
        });
      }
    } else {
      box.classList.toggle('expanded');
    }

    const expandedNow = box.classList.contains('expanded');
    actionEl.textContent = expandedNow ? closeText : openText;
    box.dataset.expanded = expandedNow ? '1' : '0';
    const courseId = String(box.dataset.courseId || '').trim();
    const expandKey = String(box.dataset.expandKey || '').trim();
    setHomeworkDetailExpanded(courseId, expandKey, expandedNow);
    return;
  }

  if (action === 'toggle-overdue') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    if (!courseId) return;
    if (!window.courseShowOverdueById?.[courseId]) void loadDeferredYktHomeworkDetails(courseId, 'overdue');
    window.toggleOverdueView(courseId);
    return;
  }
  if (action === 'toggle-done') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    if (!courseId) return;
    if (!window.courseShowDoneById?.[courseId]) void loadDeferredYktHomeworkDetails(courseId, 'done');
    window.toggleDoneView(courseId);
    return;
  }
  if (action === 'force-publish-scores') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    if (!courseId) return;
    e.preventDefault();
    e.stopPropagation();
    await forcePublishScoresThenRestore(courseId, actionEl instanceof HTMLButtonElement ? actionEl : null);
    return;
  }
  if (action === 'toggle-homework') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    if (!courseId) return;
    window.toggleHomeworkView(courseId);
    return;
  }

  if (action === 'switch-teacher-account') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    const teacherId = String(actionEl.dataset.teacherId || window.veTeacherMetaByCourseId?.[courseId]?.teacherId || '').trim();
    await switchToTeacherAccount(teacherId);
    return;
  }

  if (action === 'remove-submit-file') {
    document.querySelectorAll('.submit-file-check').forEach(checkbox => {
      if (checkbox.dataset.fileId !== actionEl.dataset.fileId) return;
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', {bubbles:true}));
    });
    return;
  }

  if (action === 'open-submit') {
    const block = actionEl.closest('.hw-card-item');
    if (!block) return;
    const panel = block.querySelector('.submit-panel[data-submit-panel="1"]');
    if (!(panel instanceof HTMLElement)) return;
    courseListDiv.querySelectorAll('.submit-panel[data-submit-panel="1"]').forEach((p) => {
      if (!(p instanceof HTMLElement) || p === panel) return;
      p.style.display = 'none';
      const toggle = p.closest('.hw-card-item')?.querySelector('.submit-toggle-btn');
      if (toggle instanceof HTMLElement) setSubmitToggleButtonState(toggle, false);
    });
    panel.style.display = 'block';
    if (actionEl.classList.contains('submit-toggle-btn')) setSubmitToggleButtonState(actionEl, true);
    refreshUploadSelectVisibility();
    const textarea = panel.querySelector('textarea[data-submit-content="1"]');
    if (textarea instanceof HTMLTextAreaElement) textarea.focus();
    await checkSelectedUploadAttachments();
    return;
  }

  if (action === 'cancel-submit') {
    const block = actionEl.closest('.hw-card-item');
    const panel = block?.querySelector('.submit-panel[data-submit-panel="1"]')
      || actionEl.closest('.submit-panel[data-submit-panel="1"]');
    if (!(panel instanceof HTMLElement)) return;
    panel.style.display = 'none';
    const toggle = block?.querySelector('.submit-toggle-btn');
    if (toggle instanceof HTMLElement) setSubmitToggleButtonState(toggle, false);
    refreshUploadSelectVisibility();
    return;
  }

  if (action === 'confirm-submit') {
    const courseId = String(actionEl.dataset.courseId || '').trim();
    const idx = Number(actionEl.dataset.hwIndex || -1);
    if (!courseId || idx < 0) return;

    const data = window.courseHomeworkData[courseId] || { list: [] };
    const hw = (data.list || [])[idx];
    if (!hw) {
      showToast('未找到作业数据，请刷新后重试', 'warning', 1800);
      return;
    }

    const panel = t.closest('.submit-panel[data-submit-panel="1"]');
    if (!panel) return;
    const textarea = panel.querySelector('textarea[data-submit-content="1"]');
    const content = textarea instanceof HTMLTextAreaElement ? textarea.value : '';
    const fileList = getSelectedUploadedFileList();

    const homeworkCore = globalThis.BjtuVeHomeworkCore;
    if (homeworkCore?.requiresNonRepeatSubmissionConfirmation?.(hw)
      && !window.confirm(homeworkCore.NON_REPEAT_SUBMISSION_CONFIRM_MESSAGE)) {
      return;
    }

    const btn = actionEl;
    const oldText = btn.textContent;
    const asTeacherCheckbox = panel.querySelector('input[data-submit-as-teacher="1"]');
    const asTeacherOption = panel.querySelector('[data-submit-as-teacher-option="1"]');
    const asTeacherText = asTeacherOption?.querySelector('.submit-as-teacher-text');
    const asTeacherLoading = asTeacherOption?.querySelector('.submit-as-teacher-loading');
    const asTeacherLoadingText = asTeacherOption?.querySelector('.submit-as-teacher-loading-text');
    const wantsTeacher = asTeacherCheckbox instanceof HTMLInputElement && asTeacherCheckbox.checked;
    let submitStuId = '';

    const setTeacherOptionLoading = (loading, text) => {
      if (asTeacherText instanceof HTMLElement) asTeacherText.style.display = loading ? 'none' : '';
      if (asTeacherLoading instanceof HTMLElement) asTeacherLoading.style.display = loading ? 'inline-flex' : 'none';
      if (loading && asTeacherLoadingText instanceof HTMLElement) asTeacherLoadingText.textContent = text || '正在获取stu_id…';
      if (asTeacherCheckbox instanceof HTMLInputElement) asTeacherCheckbox.disabled = loading;
      if (asTeacherOption instanceof HTMLElement) asTeacherOption.classList.toggle('is-loading', loading);
    };

    if (wantsTeacher) {
      const cachedStuId = String(asTeacherCheckbox.dataset.stuId || '').trim();
      if (cachedStuId) {
        submitStuId = cachedStuId;
      } else {
        setTeacherOptionLoading(true, '正在获取stu_id…');
        btn.textContent = '正在等待…';
        btn.setAttribute('disabled', 'disabled');
        const resolved = await resolveCurrentStudentStuId(courseId);
        if (!resolved.ok) {
          setTeacherOptionLoading(false);
          btn.removeAttribute('disabled');
          btn.textContent = oldText || '确定';
          showToast(resolved.message || '获取stu_id失败', 'error', 2800);
          return;
        }
        submitStuId = resolved.stuId;
        asTeacherCheckbox.dataset.stuId = submitStuId;
        if (asTeacherText instanceof HTMLElement) {
          asTeacherText.textContent = `以教师身份提交（stu_id: ${submitStuId}）`;
        }
      }
    }

    setTeacherOptionLoading(false);
    btn.textContent = '提交中…';
    btn.setAttribute('disabled', 'disabled');
    try {
      const res = await submitNativeHomework(courseId, hw, content, fileList, {
        asTeacher: wantsTeacher,
        stuId: submitStuId
      });
      if (res.loginRequired) {
        handleLoginRequired(() => {
          btn.removeAttribute('disabled');
          btn.textContent = oldText || '确定';
          setTeacherOptionLoading(false);
        }, null, globalThis.BjtuPlatformLoginUi.loginRequiredHtml('ve'));
        return;
      }
      if (!res.ok) {
        showToast(res.message || '提交失败', 'error', 2500);
        refreshUploadSelectVisibility();
        return;
      }

      hw.subStatus = '已提交';
      hw.subTime = formatMrjzyDateTime(new Date());
      showToast('作业提交成功', 'success', 1600);
      renderHomeworkList(courseId);
      recomputeCourseHomeworkState(courseId);
      await checkHomework(courseId);
      refreshUploadSelectVisibility();
    } catch (err) {
      showToast(`提交失败：${String(err?.message || err)}`, 'error', 2500);
    } finally {
      btn.removeAttribute('disabled');
      btn.textContent = oldText || '确定';
      setTeacherOptionLoading(false);
      refreshUploadSelectVisibility();
    }
  }
});

courseListDiv.addEventListener('click', async (e) => {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return;

  const titleRow = t.closest('.resource-row-title');
  if (titleRow instanceof HTMLElement && !t.closest('a,button,input,textarea,select,label')) {
    const cb = titleRow.querySelector('input[data-action="resource-check"][data-resource-id]');
    if (cb instanceof HTMLInputElement) {
      cb.checked = !cb.checked;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }

  const action = String(t.dataset.action || '').trim();
  if (action === 'archive-batch-download') {
    e.preventDefault();
    e.stopPropagation();
    downloadCourseArchive(String(t.dataset.courseId || '').trim(), t);
    return;
  }
  if (action === 'courseware-select-all') {
    const card = t.closest('[id^="course-"]');
    toggleCoursewareSelectionForCard(card);
    return;
  }
  if (!['resource-check', 'resource-copy', 'resource-download', 'resource-cancel-download'].includes(action)) return;
  const id = String(t.dataset.resourceId || '').trim();
  if (!id) return;
  const item = findSelectableDownloadItemById(id);
  if (!item) return;

  if (action === 'resource-check' && t instanceof HTMLInputElement) {
    if (t.checked) window.resourceSpaceSelected.add(id);
    else window.resourceSpaceSelected.delete(id);
    const card = t.closest('[id^="course-"]');
    syncCoursewareSelectAllButton(card);
    refreshResourceInvertButton();
    return;
  }

  if (action === 'resource-copy') {
    navigator.clipboard.writeText(String(item.url || '')).then(() => {
      showToast('链接已复制', 'success', 1200);
    });
    return;
  }

  if (action === 'resource-cancel-download') {
    const cancelled = cancelResourceDownload(id);
    if (cancelled) showToast('已取消下载', 'warning', 1000);
    return;
  }

  if (action === 'resource-download') {
    try {
      await enqueueResourceDownload(item);
      showToast('下载完成', 'success', 1200);
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.includes('下载已取消')) {
        // 取消操作的点击分支已经即时提示，异步任务结束时不再重复显示。
      }
      else showToast(`下载失败：${msg}`, 'error', 1800);
    }
  }
});

courseListDiv.addEventListener('change', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement)) return;
  if (String(t.dataset.action || '') !== 'resource-check') return;
  const id = String(t.dataset.resourceId || '').trim();
  if (!id) return;
  if (isResourceDownloadActive(id)) {
    t.checked = false;
    const card = t.closest('[id^="course-"]');
    syncCoursewareSelectAllButton(card);
    refreshResourceInvertButton();
    return;
  }
  if (t.checked) window.resourceSpaceSelected.add(id);
  else window.resourceSpaceSelected.delete(id);
  const card = t.closest('[id^="course-"]');
  syncCoursewareSelectAllButton(card);
  refreshResourceInvertButton();
});

courseListDiv.addEventListener('wheel', (e) => {
  const target = e.target;
  if (!(target instanceof Element)) return;
  const body = target.closest('.expandable-body');
  if (!(body instanceof HTMLElement)) return;
  const box = body.closest('.expandable-box');
  if (!(box instanceof HTMLElement)) return;
  if (box.classList.contains('expanded')) return;

  // Keep horizontal wheel/trackpad gestures untouched.
  if (e.shiftKey) return;
  const deltaX = Number(e.deltaX || 0);
  const deltaY = Number(e.deltaY || 0);
  if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return;

  const maxScroll = body.scrollHeight - body.clientHeight;
  if (maxScroll <= 0) return;

  const atTop = body.scrollTop <= 0;
  const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
  if ((deltaY < 0 && atTop) || (deltaY > 0 && atBottom)) {
    // Let page scroll continue naturally when inner area reaches the edge.
    return;
  }

  e.preventDefault();
  const step = Math.max(8, Math.min(18, Math.abs(deltaY) * 0.18));
  body.scrollTop += deltaY > 0 ? step : -step;
}, { passive: false });

document.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return;
  const button = t.closest('.platform-status-btn');
  const toggle = t.closest('[data-action="toggle-platform"]');
  if (!toggle && !(button && platformButtonTextAction === 'load')) return;
  if (button && platformButtonTextAction === 'load' && e.ctrlKey) {
    const href = button.querySelector('.platform-link')?.dataset.platformHref;
    if (!href) return;
    e.preventDefault();
    e.stopPropagation();
    const url = globalThis.BjtuVeAddress?.replace(href) || href;
    void chrome.tabs.create({ url, active: false }).catch(error => console.warn('[bjtu] 打开平台页面失败：', error));
    return;
  }
  const selection = window.getSelection();
  if (button && !selection?.isCollapsed && selection?.anchorNode && button.contains(selection.anchorNode)) return;
  e.preventDefault();
  e.stopPropagation();
  const platform = String(toggle?.dataset.platform || button?.dataset.module || '').trim();
  togglePlatformSelection(platform);
});
document.addEventListener('keydown', (event) => {
  if (platformButtonTextAction !== 'load' || !['Enter', ' '].includes(event.key)) return;
  const link = event.target instanceof HTMLElement ? event.target.closest('.platform-status-btn .platform-link') : null;
  if (!link) return;
  event.preventDefault();
  link.click();
});

let initialUsernameSet = true;
let loginFlowUsernameSet = false;
usernameInput.addEventListener('change', async () => {
  const username = String(usernameInput.value || '').trim();
  if (suppressedUsernameChangeValue) {
    const suppress = suppressedUsernameChangeValue === username;
    suppressedUsernameChangeValue = '';
    if (suppress) return;
  }
  if (initialUsernameSet) { initialUsernameSet = false; return; }
  if (loginFlowUsernameSet || isLoginInProgress) return;

  if (username) {
    const confirmed = await confirmVeSessionLogin(username);
    if (usernameInput.value.trim() !== username) return;
    if (!confirmed) {
      highPrioritySwitchTarget = '';
      usernameInput.value = lastValidUsername || '';
      renderLoginAccountHistorySelect(usernameInput.value);
      return;
    }
  }

  usernameChangeVersion += 1;
  try { usernameChangeAbortController?.abort(); } catch { }
  usernameChangeAbortController = new AbortController();

  if (!username) {
    await setLocal('username', '');
    setWelcomeMessage(null);
    renderLoginAccountHistorySelect('');
    lastValidUsername = '';
    pendingUsernameChange = null;
    resetAccountSwitchInterruption();
    isLoginSessionValid = false;
    updateJsessionidState();
    showToast('账号已清空：可直接填写 JSESSIONID', 'warning', 2500);
    await loadResourceSpaceForCurrentAccount();
    return;
  }

  if (username !== String(lastValidUsername || '').trim()) {
    pendingUsernameChange = lastValidUsername ? { from: lastValidUsername, to: username } : null;
    if (!accountSwitchInterruptionArmed) prioritizeAccountSwitch();
  }
  highPrioritySwitchTarget = '';
  await doLoginFlow({ skipOnlineCheck: true });
});

async function confirmVeSessionLogin(account) {
  const { veConfirmOnlineLogin } = await chrome.storage.local.get('veConfirmOnlineLogin');
  if (veConfirmOnlineLogin !== true) return true;
  const state = await chrome.runtime.sendMessage({
    type: 'VE_LOGIN_ONLINE_STATE',
    payload: { account }
  }).catch(() => null);
  let online = state?.online === true;
  if (!state?.ok) {
    const info = await globalThis.BjtuVeHomeworkCore.fetchCurrentUserInfo({
      signal: AbortSignal.timeout(3500)
    }).catch(() => null);
    online = String(info?.loginName || '').trim().toLowerCase() === String(account || '').trim().toLowerCase();
  }
  return !online || confirm('账号「' + account + '」是在线用户，仍要登录吗？');
}

if (accountHistorySelect instanceof HTMLSelectElement) {
  accountHistorySelect.addEventListener('change', async () => {
    if (isSyncingAccountHistorySelect) return;
    const picked = String(accountHistorySelect.value || '').trim();
    if (picked === '__open_account_panel__') {
      renderLoginAccountHistorySelect(usernameInput?.value || '');
      void openVeAccountPanel().catch((error) => showToast(String(error?.message || error), 'error'));
      return;
    }
    if (!picked) return;
    const current = String(usernameInput.value || '').trim();
    if (picked === current) {
      if (isPlatformEnabled('ve') && currentVeAccountInfo
          && window.currentAccountLoginName === picked && window.platformLoginState?.ve === 'online') return;
      if (await confirmVeSessionLogin(picked) && accountHistorySelect.value === picked) {
        void doLoginFlow({ skipOnlineCheck: true });
      }
      return;
    }
    highPrioritySwitchTarget = picked;
    usernameInput.value = picked;
    usernameInput.dispatchEvent(new Event('change'));
  });
}

jsessionidInput.addEventListener('change', async () => {
  if (jsessionidInput.readOnly) return;
  const v = jsessionidInput.value.trim();
  if (!v) return;
  await setLocal('jsessionid', v);
  await reconcileJsessionidCookies(v);
  isLoginSessionValid = true;
  showToast('已保存 JSESSIONID，正在验证…', 'info', 1500);
  if (isPlatformEnabled('ve')) {
    await reloadVePlatformFromSession({ reloadCourses: true, reloadResourceSpace: true });
  } else {
    await loadResourceSpaceForCurrentAccount();
  }
});

let homeworkReminderNavigationPromise = null;
function consumePendingHomeworkReminder() {
  if (homeworkReminderNavigationPromise) return homeworkReminderNavigationPromise;
  homeworkReminderNavigationPromise = (async () => {
    await appInitializationPromise;
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id == null) return;
    const key = `homeworkReminderOpenTarget:${tab.id}`;
    const stored = await chrome.storage.session.get(key);
    const target = stored[key];
    if (!target) return;
    await chrome.storage.session.remove(key);
    const platform = target.platform;
    if (!globalThis.BjtuModuleRegistry.has(platform)) throw new Error(`请先安装${globalThis.BjtuHomeworkReminders.labels[platform] || platform}模块`);
    if (platform === 'lepao') {
      if(!window.BjtuFullscreenModuleWindows)await new Promise(resolve=>window.addEventListener('bjtu-fullscreen-module-windows-ready',resolve,{once:true}));
      await window.BjtuFullscreenModuleWindows.open('lepao');
      return;
    }
    if (platform === 've') {
      const account = String(target.account || '');
      if (!account) return;
      if (activeLoginFlowPromise) await activeLoginFlowPromise.catch(() => {});
      if (window.currentAccountLoginName === account && isPlatformEnabled('ve') && window.platformLoadedOnce.ve && window.platformLoginState.ve === 'online') return;
      usernameInput.value = account;
      window.platformEnabled.ve = true;
      window.platformInteractiveLoginPending.ve = true;
      await savePlatformEnabledToStorage();
      await doLoginFlow();
    } else if (!isPlatformEnabled(platform)) {
      togglePlatformSelection(platform, { interactive: true });
    } else if (window.platformLoginState[platform] === 'offline') {
      window.platformInteractiveLoginPending[platform] = true;
      triggerExternalPlatformLoad(platform, true);
    }
  })().catch((error) => showToast(`打开作业提醒失败：${error.message}`, 'error', 4000))
    .finally(() => { homeworkReminderNavigationPromise = null; });
  return homeworkReminderNavigationPromise;
}

// -------------------- Init --------------------
const appInitializationPromise = (async function init() {
  const splash = globalThis.BjtuAppSplash;
  splash?.skip('terms');
  const autoUpdateParam = new URLSearchParams(location.search).get('autoUpdate');
  const autoUpdateMode = autoUpdateParam === '1' || autoUpdateParam === '2';
  await globalThis.BjtuModuleRegistry?.ready;
  await globalThis.__bjtuVeAppReady;
  veHomeworkTitleLink = await getLocal('veHomeworkTitleLink', 'detail') === 'course' ? 'course' : 'detail';
  await globalThis.__bjtuPlatformModulesReady;
  await globalThis.__bjtuOptionalPlatformAdaptersReady;
  const settingsDone = splash?.start('platformSettings');
  globalThis.BjtuVeResourceSpace?.initialize();
  setupRightColumnResizer();
  updateTotalProgress();
  updateResourceDownloadTotals();
  if (autoUpdateMode) {
    window.platformEnabled = Object.fromEntries(PLATFORM_IDS.map((id) => [id, false]));
  } else {
    await loadPlatformEnabledFromStorage();
    await loadPlatformVisibleFromStorage();
    await loadPlatformAutoLoginSettings();
  }
  await loadPlatformOrderFromStorage();
  if (!isPlatformEnabled('ve')) splash?.skip('veSession');
  settingsDone?.();
  const layoutDone = splash?.start('layout');
  window.BjtuMoocPlatform?.init({
    courseList: courseListDiv,
    escape: escapeHtml,
    toast: showToast,
    setState: (state) => setPlatformLoginState('mooc', state),
    setLoaded: (loaded) => { window.platformLoadedOnce.mooc = !!loaded; },
    setProgress: (completed, total) => setPlatformContentLoadProgress('mooc', completed, total),
    updateEmpty: updateCourseListEmptyPlaceholder,
    scheduleCache: () => scheduleFullscreenCourseCacheSave(200),
    normalizeHtml: normalizeHomeworkContent,
    renderExpandable: renderExpandableHtml,
    isDetailExpanded: isHomeworkDetailExpanded,
    applyExpandableAutoToggle,
    updateCountdowns: updateAllCountdowns,
    animateHomeworkGroupVisibility,
    sortCourseCards: () => sortCourseCardsWithGuard(),
    loginRequired: () => {
      if (window.platformInteractiveLoginPending.mooc || shouldAutoLoginAfterExpiry('mooc')) {
        openMoocLoginAssistPopup(true);
      }
    }
  });
  window.BjtuXuetangxPlatform?.init({
    courseList: courseListDiv,
    escape: escapeHtml,
    toast: showToast,
    setState: (state) => setPlatformLoginState('xuetangx', state),
    setLoaded: (loaded) => { window.platformLoadedOnce.xuetangx = !!loaded; },
    setProgress: (completed, total) => setPlatformContentLoadProgress('xuetangx', completed, total),
    updateEmpty: updateCourseListEmptyPlaceholder,
    scheduleCache: () => scheduleFullscreenCourseCacheSave(200),
    renderExpandable: renderExpandableHtml,
    isDetailExpanded: isHomeworkDetailExpanded,
    updateCountdowns: updateAllCountdowns,
    animateHomeworkGroupVisibility,
    sortCourseCards: () => sortCourseCardsWithGuard()
  });
  window.BjtuCitelPlatform?.init({
    courseList: courseListDiv,
    animateHomeworkGroupVisibility,
    renderExpandable: renderExpandableHtml,
    isDetailExpanded: isHomeworkDetailExpanded,
    toast: showToast,
    setState: (state) => setPlatformLoginState('citel', state),
    setLoaded: (loaded) => { window.platformLoadedOnce.citel = !!loaded; },
    setProgress: (completed, total) => setPlatformContentLoadProgress('citel', completed, total),
    updateEmpty: updateCourseListEmptyPlaceholder,
    scheduleCache: () => scheduleFullscreenCourseCacheSave(200),
    updateCountdowns: updateAllCountdowns,
    sortCourseCards: () => sortCourseCardsWithGuard()
  });
  window.BjtuPhyvlabPlatform?.init({
    courseList: courseListDiv,
    escape: escapeHtml,
    toast: showToast,
    setState: (state) => setPlatformLoginState('phyvlab', state),
    setLoaded: (loaded) => { window.platformLoadedOnce.phyvlab = !!loaded; },
    setProgress: (completed, total) => setPlatformContentLoadProgress('phyvlab', completed, total),
    updateEmpty: updateCourseListEmptyPlaceholder,
    scheduleCache: () => scheduleFullscreenCourseCacheSave(200),
    animateHomeworkGroupVisibility,
    renderExpandable: renderExpandableHtml,
    isDetailExpanded: isHomeworkDetailExpanded,
    updateCountdowns: updateAllCountdowns,
    sortCourseCards: () => sortCourseCardsWithGuard()
  });
  await loadCourseHelperLayoutSettings();
  await loadPopupCacheEnabledSetting();
  const showAutoLoadResourcesDisabledNotice = await migrateAutoLoadCourseResourcesDefaultOff();
  await loadAutoLoadCourseResourcesSetting();
  await loadPlatformDetailSettings();
  await loadSaveUploadsEnabledSetting();
  setupOptionsStorageLiveSync();
  document.documentElement.classList.remove('app-options-loading');
  if (showAutoLoadResourcesDisabledNotice) showAutoLoadCourseResourcesDisabledNotice();
  setupPortalUsernameBindMessageListener();
  layoutDone?.();
  const uploadsDone = splash?.start('uploads');
  // 本地上传记录不依赖登录状态或学期接口，先显示并绑定操作。
  await loadSavedUploadsFromStorage();
  await setupSavedUploadsUi();
  uploadsDone?.();
  if (!popupMode && !forceAccountPasswordMigration
    && await globalThis.BjtuAccountStore?.needsPasswordFieldMigration?.()) {
    const migrationUrl = new URL(location.href);
    migrationUrl.searchParams.set('accountInit', '2');
    location.replace(migrationUrl.href);
    return;
  }
  if (forceAccountPasswordMigration) {
    try {
      await globalThis.BjtuAccountLogin?.migratePasswords?.({ showProgress: true });
    } catch (error) {
      showToast('账号密码迁移失败：' + String(error?.message || error), 'error', 5000);
      return;
    }
  }
  const cacheDone = splash?.start('cache');
  const restoredPopupCache = await restorePopupFullscreenCacheIfNeeded();
  if (restoredPopupCache) splash?.skip('terms','session','veSession');
  cacheDone?.();
  const accountsDone = splash?.start('accounts', '账号列表');
  refreshPlatformLoginTip();

  if (restoredPopupCache) {
    await loadLoginAccountHistory();
    accountsDone?.();
    splash?.finish();
    if (isPlatformEnabled('ve')) {
      const currentUser = await fetchCurrentVeUserInfoOnce().catch(() => null);
      if (currentUser) {
        await globalThis.BjtuAccountLogin?.ensureCurrentAccountStored?.(currentUser).catch(() => null);
      }
    }
    lastValidUsername = (await getLocal('username', '')).trim();
    usernameInput.value = lastValidUsername;
    renderLoginAccountHistorySelect(lastValidUsername);
    updateJsessionidState();
    setWelcomeMessage(null);
    refreshUploadSelectVisibility();
    bindCourseCardActionButtons(courseListDiv);
    // popup 缓存恢复分支会提前结束 init；这里必须解除启动期保护，
    // 否则用户第一次手动切换账号会被误判为程序赋值而被忽略。
    initialUsernameSet = false;
    return;
  }

  setupFullscreenCourseCacheObserver();

  await loadLoginAccountHistory();
  accountsDone?.();
  const platformAccountDone = isPlatformEnabled('ve') && splash?.start('veSession', '平台账号');
  lastValidUsername = (await getLocal('username', '')).trim();
  usernameInput.value = lastValidUsername;
  let cachedStartupAccountInfo = null;
  if (lastValidUsername) {
    cachedStartupAccountInfo = await getLocalAccountInfo(lastValidUsername).catch(() => null);
  }
  if (cachedStartupAccountInfo) {
    currentVeAccountInfo = cachedStartupAccountInfo;
    window.currentAccountLoginName = String(cachedStartupAccountInfo.loginName || cachedStartupAccountInfo.userId || lastValidUsername).trim();
    window.isTeacherAccount = isVeTeacherUserInfo(cachedStartupAccountInfo);
    setWelcomeMessage(cachedStartupAccountInfo);
    isLoginSessionValid = true;
  } else {
    setWelcomeMessage(null);
  }
  renderLoginAccountHistorySelect(lastValidUsername);
  updateJsessionidState();
  if (platformAccountDone) platformAccountDone();
  const sessionDone = splash?.start('session', '会话同步');
  await syncJsessionidToUi();
  sessionDone?.();
  initialUsernameSet = false;
  splash?.finish();

  try {
    if (forceAccountListInitialization) {
      await globalThis.BjtuAccountLogin?.initialize?.({ force: true, showProgress: true });
    } else {
      await globalThis.BjtuAccountLogin?.ensureInitialized?.({ showProgress: true, preferCache: true });
    }
  } catch (error) {
    showToast('账号列表初始化失败：' + String(error?.message || error), 'error', 4000);
  }

  // VE startup owns both course and resource-space loading so account synchronization
  // cannot invalidate an independent resource request and leave its loading UI stale.
  await primeCurrentXqFromCache().catch(() => { });
  void loadCurrentXqOptions().catch(() => { });
  const startupPlatformLoadPromise = autoUpdateMode
    ? Promise.resolve(null)
    : triggerInitialPlatformLoads();

  const settled = await Promise.allSettled([startupPlatformLoadPromise]);
  const startupAccountInfo = (settled[0] && settled[0].status === 'fulfilled') ? settled[0].value : null;
  if (startupAccountInfo?.info) {
    setWelcomeMessage(startupAccountInfo.info);
  }
  renderLoginAccountHistorySelect(usernameInput.value || lastValidUsername);
  updateJsessionidState();
  scheduleFullscreenCourseCacheSave(1200);

  // Mark session as valid if we have a saved username; avoids unnecessary login prompts
  if (lastValidUsername) isLoginSessionValid = true;

})().catch((error) => {
  console.error('[bjtu] app initialization failed:', error);
  document.documentElement.classList.remove('app-options-loading');
  applyPlatformVisibility();
  updateCourseListEmptyPlaceholder();
});
void appInitializationPromise.then(() => consumePendingHomeworkReminder());
void appInitializationPromise.then(() => globalThis.BjtuAppSplash?.finish?.());
globalThis.__bjtuAppInitialization=appInitializationPromise;
globalThis.__bjtuLlmPageSnapshot=()=>{
  const pending=collectPendingHomeworkItems();
  const courses={};
  for(const title of courseListDiv.querySelectorAll('.course-card-title')){
    const id=getCourseCardPlatform(title.closest('.file-item'));
    const name=title.textContent.replace(/\s+/g,' ').trim();
    if(id && name)(courses[id]??=[]).push(name);
  }
  return {
  platforms:PLATFORM_IDS.map(id=>({id,enabled:isPlatformEnabled(id),state:window.platformLoginState?.[id],loaded:window.platformLoadedOnce?.[id]})),
  currentVeAccount:currentVeAccountInfo && Object.fromEntries(['loginName','userName','userId','roleName','roleCode'].map(key=>[key,currentVeAccountInfo[key]])),
  citelAccount:window.BjtuCitelPlatform?.currentAccount?.(),
  phyvlabAccount:window.BjtuPhyvlabPlatform?.currentAccount?.(),
  ecardAccount:window.BjtuEcardOptions?.currentIdentity?.(),
  courses,
  assignments:Object.fromEntries(PLATFORM_IDS.map(id=>[id,pending
    .filter(item=>item.platform===window.BjtuHomeworkReminders.labels[id])
    .map(({courseName,title,deadline,detail})=>({courseName,title,deadline,detail,overdue:!!deadline&&deadline<=Date.now()}))]))
  };
};
