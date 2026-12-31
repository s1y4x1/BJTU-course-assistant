(() => {
  const DATE_FORMAT_KEY = 'dateFormatSettings';
  const DATE_DEFAULTS = Object.freeze({separator:'/', order:'ymd'});
  let dateSettings = {...DATE_DEFAULTS};
  const escapeDate = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function normalizeDateSettings(value) {
    return {separator:typeof value?.separator === 'string' ? value.separator.slice(0, 8) : '/',
      order:['ymd','ydm','myd','mdy','dym','dmy'].includes(value?.order) ? value.order : 'ymd'};
  }
  function canonicalDate(value) {
    if (value instanceof Date || typeof value === 'number') {
      const date = value instanceof Date ? value : new Date(value < 1e11 ? value * 1000 : value);
      if (!Number.isFinite(date.getTime())) return '';
      const pad = number => String(number).padStart(2, '0');
      return `${date.getFullYear()}/${pad(date.getMonth()+1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }
    return String(value ?? '');
  }
  function formatDate(value) {
    return canonicalDate(value).replace(/(\d{4})[-年/.](\d{1,2})[-月/.](\d{1,2})日?/g, (_, y, m, d) => {
      const parts = {y,m,d}; return [...dateSettings.order].map(key => parts[key]).join(dateSettings.separator);
    });
  }
  function setDate(element, value) {
    element.dataset.bjtuDate = canonicalDate(value); element.textContent = formatDate(value); return element;
  }
  function applyDateSettings(value) {
    dateSettings = normalizeDateSettings(value);
    for (const element of document.querySelectorAll('[data-bjtu-date]')) element.textContent = formatDate(element.dataset.bjtuDate);
    window.dispatchEvent(new CustomEvent('bjtu-date-format-change', {detail:{...dateSettings}}));
  }
  globalThis.BjtuDateTime = Object.freeze({storageKey:DATE_FORMAT_KEY, defaults:DATE_DEFAULTS, normalize:normalizeDateSettings,
    format:formatDate, set:setDate, getSettings:() => ({...dateSettings}),
    html:value => `<span data-bjtu-date="${escapeDate(canonicalDate(value))}">${escapeDate(formatDate(value))}</span>`});
  const STORAGE_KEY = 'themeMode';
  const DEFAULT_MODE = 'system';
  const BACKGROUND_DEFAULTS = Object.freeze({ light: '#f9f9f9', dark: '#0f172a' });
  const skinColors = {
    classic: { backgroundLight: BACKGROUND_DEFAULTS.light, backgroundDark: BACKGROUND_DEFAULTS.dark, button: '#005ecc' },
    mist: { backgroundLight: '#eef6f7', backgroundDark: '#101e29', button: '#007f77' },
    christmas: { backgroundLight: '#f5f4ef', backgroundDark: '#0d1b12', button: '#b42f3c' },
    spring: { backgroundLight: '#fff5e6', backgroundDark: '#281413', button: '#b32126' },
    sakura: { backgroundLight: '#fff3f7', backgroundDark: '#241827', button: '#b63b73' }
  };
  function skinColor(key) {
    if (key === 'optionItemLight' || key === 'optionItemDark') {
      const {skin} = document.documentElement.dataset;
      const pair = {
        mist:['#f1fafa','#162b37'], christmas:['#f6f8ef','#15291d'],
        spring:['#fff7eb','#381e19'], sakura:['#fff5f9','#332338']
      }[skin] || ['#f8fafc','#111827'];
      return pair[key === 'optionItemDark' ? 1 : 0];
    }
    if (['link','checkbox','progress'].includes(key)) {
      const accents = {
        classic:['#0075ff','#99c8ff'],
        mist:['#007f77','#55dec7'], christmas:['#116443','#61d698'],
        spring:['#b32126','#ff8878'], sakura:['#b63b73','#ffa4cb']
      };
      const {skin, colorScheme} = document.documentElement.dataset;
      return (accents[skin] || accents.classic)[colorScheme === 'dark' ? 1 : 0];
    }
    return (skinColors[document.documentElement.dataset.skin] || skinColors.classic)[key];
  }
  const CARD_DEFAULTS = Object.freeze({ light: '#ffffff', dark: '#000000' });
  const TEXT_DEFAULTS = Object.freeze({ light: '#000000', dark: '#e5e7eb' });
  let backgroundColors = {};
  const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const ANIMATION_STORAGE_KEY = 'animationMode';
  const ANIMATION_SPEED_STORAGE_KEY = 'animationSpeed';
  const FONT_SIZE_STORAGE_KEY = 'fontSizeSettings';
  const FONT_SIZE_DEFAULTS = Object.freeze({
    zeroTitle: 24,
    icon: 22,
    primaryTitle: 20,
    secondaryTitle: 16,
    body: 13,
    auxiliary: 11
  });
  if(typeof document==='undefined'){
    globalThis.BjtuTheme=Object.freeze({backgroundDefaults:BACKGROUND_DEFAULTS,cardDefaults:CARD_DEFAULTS,textDefaults:TEXT_DEFAULTS,normalizeMode});
    globalThis.BjtuTypography=Object.freeze({storageKey:FONT_SIZE_STORAGE_KEY,defaults:FONT_SIZE_DEFAULTS,normalizeSettings:normalizeFontSizeSettings});
    return;
  }
  const surfaces = {
    veStudent: '课程学生名单',
    veTeacher: '课程教师名单',
    veNotice: '课程通知',
    veQr: '标题二维码',
    linkQr: '链接二维码',
    portalOnline: '登录页在线名单',
    portalLogin: '登录窗口',
    academicSchedule: '教务课表浮窗',
    academicExam: '教务考试浮窗',
    mailPreview: '邮件预览浮窗',
    chatroomEditor: '聊天室编辑弹窗',
    platformSettings: '平台设置窗口',
    contextMenu: '平台与应用右键菜单',
    balanceQr: '余额二维码',
    dialogs: '更新与确认弹窗',
    llmOpsPopover: 'AI 助手操作弹窗',
    optionTipPopover: '选项提示浮窗',
    appAcademic: '教务系统',
    appChatroom: '聊天室',
    appLepao: '步道乐跑',
    appSso: '统一身份认证',
    appEcard: '一卡通',
    appCampusnet: '校园网',
    appMail: '邮件系统',
    appLlm: 'AI 对话'
  };
  const transparencyDefaults = {};
  for (const id of Object.keys(surfaces)) {
    for (const part of id.startsWith('app') ? [id,id + 'Page'] : [id]) {
      transparencyDefaults['transparency_' + part] = 50;
      transparencyDefaults['blur_' + part] = 8;
    }
  }
  function effectMax(key) {
    return key.startsWith('blur_') ? 40 : key.startsWith('transparency_app') ? 90 : 100;
  }
  function normalizeTransparency(key, value) {
    return Number.isFinite(value) ? Math.max(0, Math.min(effectMax(key), Math.round(value))) : transparencyDefaults[key];
  }
  globalThis.BjtuWindowOpacity = Object.freeze({ defaults:transparencyDefaults, surfaces, effectMax, normalize:normalizeTransparency });
  const effects = {...transparencyDefaults, transparencyEnabled:true};
  function applyTransparency(key, value) {
    const amount = normalizeTransparency(key, value);
    const root = document.documentElement;
    const [kind,id] = key.split('_');
    const variable = '--bjtu-' + id + (kind === 'blur' ? '-filter' : '-alpha');
    if (amount === transparencyDefaults[key]) root.style.removeProperty(variable);
    else root.style.setProperty(variable, kind === 'blur' ? (amount ? 'blur(' + amount + 'px)' : 'none') : (100 - amount) / 100);
  }
  function refreshEffects() {
    const enabled = effects.transparencyEnabled !== false;
    const root = document.documentElement;
    root.toggleAttribute('data-opaque', !enabled);
    for (const key of Object.keys(transparencyDefaults)) applyTransparency(key, enabled ? effects[key] : 0);
    for (const id of Object.keys(surfaces)) {
      if (!id.startsWith('app')) continue;
      const blur = enabled ? normalizeTransparency('blur_'+id, effects['blur_'+id]) : 0;
      const page = enabled ? normalizeTransparency('blur_'+id+'Page', effects['blur_'+id+'Page']) : 0;
      const shared = blur === page;
      root.style.setProperty('--bjtu-'+id+'-shared', shared && blur ? 'blur('+blur+'px)' : 'none');
      if (shared) {
        root.style.setProperty('--bjtu-'+id+'-filter','none');
        root.style.setProperty('--bjtu-'+id+'Page-filter','none');
      }
    }
  }
  if (window.parent !== window) {
    try {
      if (window.frameElement?.parentElement?.classList.contains('window-options') ||
          (window.parent.location.pathname === '/app/app.html' && location.pathname.startsWith('/modules/'))) {
        document.documentElement.classList.add('app-window-embedded');
      }
    } catch { /* Cross-origin frames are not app windows. */ }
  }
  const DEFAULT_ANIMATION_MODE = 'system';
  const DEFAULT_ANIMATION_SPEED = 1;
  const reducedMotionMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let mode = DEFAULT_MODE;
  let animationMode = DEFAULT_ANIMATION_MODE;
  let animationSpeed = DEFAULT_ANIMATION_SPEED;
  let fontSizeSettings = { ...FONT_SIZE_DEFAULTS };

  function normalizeMode(value) {
    return value === 'light' || value === 'dark' ? value : DEFAULT_MODE;
  }

  function applyTheme(nextMode = mode) {
    mode = normalizeMode(nextMode);
    const resolved = mode === DEFAULT_MODE ? (media?.matches ? 'dark' : 'light') : mode;
    document.documentElement.dataset.themeMode = mode;
    document.documentElement.dataset.colorScheme = resolved;
    document.documentElement.style.colorScheme = resolved;
    applyBackgroundColors();
    try {
      window.dispatchEvent(new CustomEvent('bjtu-theme-change', { detail: { mode, resolved } }));
    } catch {}
  }

  function applyBackgroundColors(value = backgroundColors) {
    backgroundColors = value || {};
    const scheme = document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light';
    const text=backgroundColors[scheme==='dark'?'textDark':'textLight'];
    const customText=/^#[0-9a-f]{6}$/i.test(String(text||''));
    document.documentElement.toggleAttribute('data-custom-text',customText);
    document.documentElement.style.setProperty('--bjtu-text-color',customText?text:TEXT_DEFAULTS[scheme]);
    const key = scheme === 'dark' ? 'backgroundDark' : 'backgroundLight';
    const color = backgroundColors[key];
    const custom = /^#[0-9a-f]{6}$/i.test(String(color || ''));
    document.documentElement.toggleAttribute('data-custom-background', custom);
    document.documentElement.style.setProperty('--bjtu-page-background', custom ? color : skinColor(key));
    const card = backgroundColors[scheme === 'dark' ? 'cardDark' : 'cardLight'];
    document.documentElement.style.setProperty('--bjtu-card-background', /^#[0-9a-f]{6}$/i.test(String(card || '')) ? card : CARD_DEFAULTS[scheme]);
    const button = backgroundColors.button;
    const itemKey = scheme === 'dark' ? 'optionItemDark' : 'optionItemLight';
    const itemColor = backgroundColors[itemKey];
    document.documentElement.style.setProperty('--bjtu-option-item-bg',
      /^#[0-9a-f]{6}$/i.test(itemColor) ? itemColor : skinColor(itemKey));
    const accent = skinColor('link');
    document.documentElement.style.setProperty('--skin-primary', accent);
    for (const key of ['link','checkbox','progress']) {
      const value = backgroundColors[key];
      document.documentElement.style.setProperty('--bjtu-color-' + key, /^#[0-9a-f]{6}$/i.test(value || '') ? value : accent);
    }
    document.documentElement.style.setProperty('--bjtu-color-button', /^#[0-9a-f]{6}$/i.test(String(button || '')) ? button : skinColor('button'));
    for (const [platform, fallback] of Object.entries({Ve:'#1565c0',Ykt:'#5096f5',Mrjzy:'#29a9fc',Jlgj:'#ffd243',Mooc:'#00cc7e',Xuetangx:'#1769fe',Citel:'#f98012',Phyvlab:'#00796B'})) {
      const color = backgroundColors['platform' + platform];
      document.documentElement.style.setProperty('--bjtu-color-platform' + platform, /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : fallback);
    }
  }

  function normalizeAnimationMode(value) {
    return value === 'on' || value === 'off' ? value : DEFAULT_ANIMATION_MODE;
  }

  function normalizeAnimationSpeed(value) {
    const speed = Number(value);
    return Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_ANIMATION_SPEED;
  }

  function animationTargetElement(animation) {
    const target = animation?.effect?.target;
    if (target instanceof Element) return target;
    return target?.element instanceof Element ? target.element : null;
  }

  function isPersistentStatusAnimation(animation) {
    if (/spin/i.test(String(animation?.animationName || ''))) return true;
    const target = animationTargetElement(animation);
    return !!target && (
      !!target.closest('.llm-chat-msg.assistant')
      ||
      target.matches('[class*="spinner"], .checking .dot, .content-loading .dot, .is-loading, [class*="progress-bar"], [role="progressbar"], .is-indeterminate')
      || !!target.closest('[class*="spinner"], .checking, .content-loading, .is-loading, [role="progressbar"], .is-indeterminate')
    );
  }

  function applyPlaybackRate() {
    if (!document.getAnimations) return;
    const rate = isAnimationEnabled() ? animationSpeed : 1;
    document.getAnimations().forEach((animation) => {
      const nextRate = isPersistentStatusAnimation(animation) ? 1 : rate;
      // updatePlaybackRate schedules playback work even when the rate is unchanged.
      if (animation.playbackRate !== nextRate) {
        try { animation.updatePlaybackRate(nextRate); } catch {}
      }
    });
  }

  let playbackRateFrame = 0;
  function schedulePlaybackRate() {
    if (playbackRateFrame) return;
    playbackRateFrame = requestAnimationFrame(() => {
      playbackRateFrame = 0;
      applyPlaybackRate();
    });
  }

  function isAnimationEnabled() {
    return animationMode === 'on'
      || (animationMode === DEFAULT_ANIMATION_MODE && !reducedMotionMedia?.matches);
  }

  function applyAnimation(nextMode = animationMode, nextSpeed = animationSpeed) {
    animationMode = normalizeAnimationMode(nextMode);
    animationSpeed = normalizeAnimationSpeed(nextSpeed);
    const enabled = isAnimationEnabled();
    document.documentElement.dataset.animationMode = animationMode;
    document.documentElement.dataset.animationEnabled = enabled ? 'true' : 'false';
    document.documentElement.style.setProperty('--bjtu-animation-speed', String(animationSpeed));
    applyPlaybackRate();
    try {
      window.dispatchEvent(new CustomEvent('bjtu-animation-change', {
        detail: { mode: animationMode, enabled, speed: animationSpeed }
      }));
    } catch {}
  }

  function normalizeFontSizeSettings(value) {
    const source = value && typeof value === 'object' ? value : {};
    return Object.fromEntries(Object.entries(FONT_SIZE_DEFAULTS).map(([key, fallback]) => {
      const size = Number(source[key]);
      return [key, Number.isFinite(size) && size > 0 ? size : fallback];
    }));
  }

  function applyFontSizeSettings(value = fontSizeSettings) {
    fontSizeSettings = normalizeFontSizeSettings(value);
    Object.entries(fontSizeSettings).forEach(([key, size]) => {
      document.documentElement.style.setProperty(`--bjtu-font-size-${key}`, `${size}px`);
    });
    const primaryTitleSize = fontSizeSettings.primaryTitle;
    const bodySize = fontSizeSettings.body;
    for (let level = 1; level <= 6; level += 1) {
      const size = (Math.SQRT2 ** (1 - level) * (primaryTitleSize - bodySize)) + bodySize;
      document.documentElement.style.setProperty(`--bjtu-markdown-h${level}-size`, `${Number(size.toFixed(4))}px`);
    }
    try {
      window.dispatchEvent(new CustomEvent('bjtu-font-size-change', { detail: { ...fontSizeSettings } }));
    } catch {}
  }

  const rewrittenStyleSheets = new WeakSet();
  const fontSizeCategoryByValue = new Map([
    ['24px', 'zeroTitle'],
    ['1.5rem', 'zeroTitle'],
    ['22px', 'icon'],
    ['20px', 'primaryTitle'],
    ['18px', 'primaryTitle'],
    ['16px', 'secondaryTitle'],
    ['15px', 'secondaryTitle'],
    ['14px', 'secondaryTitle'],
    ['13px', 'body'],
    ['12px', 'body'],
    ['11px', 'auxiliary']
  ]);

  function rewriteFontSizeDeclaration(style) {
    const raw = String(style?.getPropertyValue?.('font-size') || '').trim().toLowerCase();
    const category = fontSizeCategoryByValue.get(raw);
    if (!category) return;
    const priority = style.getPropertyPriority('font-size');
    style.setProperty(
      'font-size',
      `var(--bjtu-font-size-${category}, ${FONT_SIZE_DEFAULTS[category]}px)`,
      priority
    );
  }

  function rewriteCssRules(rules) {
    Array.from(rules || []).forEach((rule) => {
      if (rule.style) rewriteFontSizeDeclaration(rule.style);
      if (rule.cssRules) rewriteCssRules(rule.cssRules);
    });
  }

  function rewriteStyleSheet(sheet) {
    if (!sheet || rewrittenStyleSheets.has(sheet)) return;
    try {
      rewriteCssRules(sheet.cssRules);
      rewrittenStyleSheets.add(sheet);
    } catch {}
  }

  function rewriteInlineFontSizes(root) {
    if (!(root instanceof Element) && root !== document) return;
    if (root instanceof Element && root.closest('[data-preserve-rich-html]')) return;
    if (root instanceof HTMLElement && root.hasAttribute('style')) rewriteFontSizeDeclaration(root.style);
    root.querySelectorAll?.('[style]').forEach((element) => {
      if (!element.closest('[data-preserve-rich-html]')) rewriteFontSizeDeclaration(element.style);
    });
  }

  function installFontSizeCategories() {
    Array.from(document.styleSheets).forEach(rewriteStyleSheet);
    rewriteInlineFontSizes(document);
    new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === 'attributes') {
          if (!mutation.target.closest('[data-preserve-rich-html]')) rewriteFontSizeDeclaration(mutation.target.style);
          return;
        }
        mutation.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          rewriteInlineFontSizes(node);
          if (node.matches('link[rel="stylesheet"], style')) {
            if (node.sheet) rewriteStyleSheet(node.sheet);
            node.addEventListener('load', () => rewriteStyleSheet(node.sheet), { once: true });
          }
          node.querySelectorAll?.('link[rel="stylesheet"], style').forEach((styleNode) => {
            if (styleNode.sheet) rewriteStyleSheet(styleNode.sheet);
            styleNode.addEventListener('load', () => rewriteStyleSheet(styleNode.sheet), { once: true });
          });
        });
      });
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  }

  function installOptionsControlSizingFallback() {
    if (globalThis.CSS?.supports?.('field-sizing', 'content')) return;
    const scope = 'body.options-page, .module-options-standalone, [data-options-fragment]';
    const controls = 'select, input:not([type]), input:is([type="text"], [type="number"], [type="password"], [type="email"], [type="url"], [type="search"], [type="tel"])';
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const pending = new Set();
    let scheduled = false;
    const eligible = element => element instanceof Element && element.matches(controls)
      && element.id !== 'localBridgePairCode' && element.closest(scope);
    function enqueue(element) {
      if (!eligible(element)) return;
      pending.add(element);
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const measurements = [];
        for (const control of pending) {
          if (!control.isConnected || !eligible(control)) continue;
          const style = getComputedStyle(control);
          context.font = style.font || `${style.fontSize} ${style.fontFamily}`;
          const isSelect = control instanceof HTMLSelectElement;
          const text = isSelect ? (control.selectedOptions[0]?.label || '')
            : control.type === 'password' && control.value ? '•'.repeat(control.value.length)
            : control.value || control.placeholder || '';
          const letters = Number.parseFloat(style.letterSpacing) || 0;
          const textWidth = context.measureText(text || '0').width + Math.max(0, text.length - 1) * letters;
          const extras = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
            .reduce((sum, name) => sum + (Number.parseFloat(style[name]) || 0), 0);
          // Native arrows/spinners occupy space outside the text measurement.
          const decoration = isSelect ? (style.appearance === 'none' ? 0 : 22)
            : control.type === 'number' ? 18 : 2;
          measurements.push([control, `${Math.ceil(textWidth + extras + decoration)}px`]);
        }
        pending.clear();
        for (const [control, width] of measurements) {
          if (control.style.getPropertyValue('--bjtu-options-control-width') !== width)
            control.style.setProperty('--bjtu-options-control-width', width);
        }
      });
    }
    function scan(root) {
      if (!(root instanceof Element) && root !== document) return;
      enqueue(root);
      root.querySelectorAll(controls).forEach(enqueue);
    }
    ['input', 'change', 'focusin'].forEach(name => document.addEventListener(name, event => enqueue(event.target), true));
    // Programmatic value assignments do not emit input/change. Only older
    // engines need these wrappers; preserve native getters/setters exactly.
    for (const [prototype, names] of [[HTMLInputElement.prototype, ['value', 'placeholder']],
      [HTMLSelectElement.prototype, ['value', 'selectedIndex']], [HTMLOptionElement.prototype, ['selected', 'text', 'label']]]) {
      for (const name of names) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
        if (!descriptor?.set || !descriptor.configurable) continue;
        Object.defineProperty(prototype, name, {...descriptor, set(value) {
          descriptor.set.call(this, value);
          enqueue(this instanceof HTMLOptionElement ? this.closest('select') : this);
        }});
      }
    }
    new MutationObserver(records => {
      for (const record of records) {
        const element = record.target instanceof Element ? record.target : record.target.parentElement;
        enqueue(element?.closest('select') || element);
        if (record.type === 'attributes' && record.attributeName === 'class') scan(element);
        record.addedNodes.forEach(scan);
      }
    }).observe(document.documentElement, {subtree:true, childList:true, characterData:true,
      attributes:true, attributeFilter:['value', 'placeholder', 'selected', 'label', 'type', 'class']});
    const rescan = () => scan(document);
    window.addEventListener('bjtu-font-size-change', rescan);
    document.fonts?.addEventListener('loadingdone', rescan);
    rescan();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installOptionsControlSizingFallback, {once:true});
  else installOptionsControlSizingFallback();

  const motionPolicy = document.createElement('style');
  motionPolicy.id = 'bjtu-animation-policy';
  motionPolicy.textContent = `
    html[data-animation-enabled="false"] *:not(:is([class*="spinner"], .checking .dot, .content-loading .dot, .is-loading, [class*="progress-bar"], .account-upload-hold-progress, [role="progressbar"], [role="progressbar"] *, .is-indeterminate, .is-indeterminate *)),
    html[data-animation-enabled="false"] *:not(:is([class*="spinner"], .checking .dot, .content-loading .dot, .is-loading, [class*="progress-bar"], .account-upload-hold-progress, [role="progressbar"], [role="progressbar"] *, .is-indeterminate, .is-indeterminate *))::before,
    html[data-animation-enabled="false"] *:not(:is([class*="spinner"], .checking .dot, .content-loading .dot, .is-loading, [class*="progress-bar"], .account-upload-hold-progress, [role="progressbar"], [role="progressbar"] *, .is-indeterminate, .is-indeterminate *))::after {
      animation-delay: 0s !important;
      animation-duration: 0.001ms !important;
      animation-iteration-count: 1 !important;
      transition-delay: 0s !important;
      transition-duration: 0.001ms !important;
      scroll-behavior: auto !important;
    }
  `;
  document.documentElement.appendChild(motionPolicy);

  applyTheme();
  applyAnimation();
  applyFontSizeSettings();

  try {
    const opacityKeys = Object.keys(effects);
    chrome.storage.local.get([...opacityKeys, STORAGE_KEY, ANIMATION_STORAGE_KEY, ANIMATION_SPEED_STORAGE_KEY, FONT_SIZE_STORAGE_KEY, 'colorSettings', 'appearanceSkin', 'mistThemeEnabled', DATE_FORMAT_KEY]).then((data) => {
      for (const key of opacityKeys) effects[key] = data[key];
      refreshEffects();
      applySkin(data.appearanceSkin ?? (data.mistThemeEnabled ? 'mist' : 'classic'));
      applyDateSettings(data?.[DATE_FORMAT_KEY]);
      applyBackgroundColors(data?.colorSettings);
      applyTheme(data?.[STORAGE_KEY]);
      applyAnimation(data?.[ANIMATION_STORAGE_KEY], data?.[ANIMATION_SPEED_STORAGE_KEY]);
      applyFontSizeSettings(data?.[FONT_SIZE_STORAGE_KEY]);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (opacityKeys.some(key => changes[key])) {
        for (const key of opacityKeys) if (changes[key]) effects[key] = changes[key].newValue;
        refreshEffects();
      }
      if (changes[DATE_FORMAT_KEY]) applyDateSettings(changes[DATE_FORMAT_KEY].newValue);
      if (changes.colorSettings) applyBackgroundColors(changes.colorSettings.newValue);
      if (changes.appearanceSkin) applySkin(changes.appearanceSkin.newValue);
      if (changes[STORAGE_KEY]) applyTheme(changes[STORAGE_KEY].newValue);
      if (changes[ANIMATION_STORAGE_KEY] || changes[ANIMATION_SPEED_STORAGE_KEY]) {
        applyAnimation(
          changes[ANIMATION_STORAGE_KEY]?.newValue ?? animationMode,
          changes[ANIMATION_SPEED_STORAGE_KEY]?.newValue ?? animationSpeed
        );
      }
      if (changes[FONT_SIZE_STORAGE_KEY]) applyFontSizeSettings(changes[FONT_SIZE_STORAGE_KEY].newValue);
    });
  } catch {}

  const onSystemThemeChange = () => {
    if (mode === DEFAULT_MODE) applyTheme(mode);
  };
  if (typeof media?.addEventListener === 'function') media.addEventListener('change', onSystemThemeChange);
  else if (typeof media?.addListener === 'function') media.addListener(onSystemThemeChange);

  const onSystemMotionChange = () => {
    if (animationMode === DEFAULT_ANIMATION_MODE) applyAnimation(animationMode, animationSpeed);
  };
  if (typeof reducedMotionMedia?.addEventListener === 'function') reducedMotionMedia.addEventListener('change', onSystemMotionChange);
  else if (typeof reducedMotionMedia?.addListener === 'function') reducedMotionMedia.addListener(onSystemMotionChange);

  ['animationstart', 'transitionrun'].forEach((eventName) => {
    document.addEventListener(eventName, schedulePlaybackRate, true);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installFontSizeCategories, { once: true });
  else installFontSizeCategories();

  function applySkin(value) {
    const skin = Object.hasOwn(skinColors, value) ? value : 'classic';
    const root = document.documentElement;
    if (root.dataset.skin === skin) return;
    root.dataset.skin = skin;
    applyBackgroundColors();
    window.dispatchEvent(new Event('bjtu-skin-change'));
  }

  globalThis.BjtuTheme = Object.freeze({
    storageKey: STORAGE_KEY,
    defaultMode: DEFAULT_MODE,
    normalizeMode,
    applyTheme,
    applyBackgroundColors,
    skinColor,
    backgroundDefaults: BACKGROUND_DEFAULTS,
    cardDefaults: CARD_DEFAULTS,
    textDefaults: TEXT_DEFAULTS,
    getMode: () => mode
  });

  globalThis.BjtuMotion = Object.freeze({
    storageKey: ANIMATION_STORAGE_KEY,
    speedStorageKey: ANIMATION_SPEED_STORAGE_KEY,
    defaultMode: DEFAULT_ANIMATION_MODE,
    defaultSpeed: DEFAULT_ANIMATION_SPEED,
    normalizeMode: normalizeAnimationMode,
    normalizeSpeed: normalizeAnimationSpeed,
    apply: applyAnimation,
    getMode: () => animationMode,
    getSpeed: () => animationSpeed,
    isEnabled: isAnimationEnabled,
    duration: (milliseconds) => isAnimationEnabled() ? Number(milliseconds) / animationSpeed : 0
  });

  globalThis.BjtuTypography = Object.freeze({
    storageKey: FONT_SIZE_STORAGE_KEY,
    defaults: FONT_SIZE_DEFAULTS,
    normalizeSettings: normalizeFontSizeSettings,
    apply: applyFontSizeSettings,
    getSettings: () => ({ ...fontSizeSettings })
  });
  if (globalThis.chrome?.runtime?.getURL && globalThis.top === globalThis) {
    const own=new URL(chrome.runtime.getURL('/'),location.href);
    if(own.protocol===location.protocol && own.host===location.host) {
      const script=document.createElement('script');script.src=chrome.runtime.getURL('core/update-progress.js');
      document.head.append(script);
    }
  }
})();
