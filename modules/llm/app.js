/* AI 助手聊天面板（加载于 app 页面；chat.html 以独立页面模式复用同一面板）。 */
(function initLlmChatApp(global) {
  'use strict';

  const FAB_ID = 'llm-chat-fab';
  const PANEL_ID = 'llm-chat-panel';
  const STATUS_ID = 'llm-chat-status';
  const MESSAGES_ID = 'llm-chat-messages';
  const MESSAGES_SCROLL_ID = 'llm-chat-messages-scroll';
  const LOGIN_HINT_ID = 'llm-chat-login-hint';
  const INPUT_ID = 'llm-chat-input';
  const SEND_ID = 'llm-chat-send';
  const STOP_ID = 'llm-chat-stop';
  const SCROLL_BOTTOM_ID = 'llm-chat-scroll-bottom';
  const MODEL_ID = 'llm-chat-model';
  const THINKING_ID = 'llm-chat-thinking';
  const LLM_VIEW_ID = global.crypto?.randomUUID?.() || `llm-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // 独立页面模式（modules/llm/chat.html）：面板直接展开铺满窗口。
  const STANDALONE_CHAT = /\/modules\/llm\/chat\.html$/i.test(global.location?.pathname || '');
  // 边栏视图：关闭按钮变为与课程助手（popup.html）互相切换的按钮。
  const SIDE_PANEL_VIEW = new URLSearchParams(global.location?.search || '').get('view') === 'sidepanel';
  const CHATROOM_VIEW = new URLSearchParams(global.location?.search || '').get('view') === 'chatroom';
  let chatroomVisible = !CHATROOM_VIEW;
  const LLM_READ_HIGHLIGHT_NAME = 'chatroom-read-aloud';
  const LLM_READ_RATE_MIN = 0.5, LLM_READ_RATE_MAX = 3, LLM_READ_RATE_STEP = 0.05;
  let llmReadRate = 1;
  let llmReadVoice = '';
  const llmReadHighlightSupported = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const llmReadButtons = new WeakMap();
  const llmReadRateUi = { popover: null, slider: null, value: null, anchor: null, voiceSelect: null };
  const llmReader = {
    token: 0, active: false, followPaused: false, bubble: null, bubbles: [], index: 0,
    startOffset: 0, ranges: [], segments: [], chunks: [], chunkIndex: 0, utterance: null, utteranceVoiceKey: '', speakTimer: null
  };
  let llmFollowJumpBtn = null;
  const llmReadScrollFrames = new Map();
  let chatroomNames={user:'我',assistant:'AI 助手'};
  let composerHiddenContext=[];
  if(CHATROOM_VIEW){
    document.documentElement.classList.add('llm-chatroom-view');
    const applyChatroomStyle=()=>{
      document.body.classList.add('chatroom-page');
      document.getElementById(SCROLL_BOTTOM_ID)?.remove();
    };
    if(document.body)applyChatroomStyle();else document.addEventListener('DOMContentLoaded',applyChatroomStyle,{once:true});
    for(const path of ['options/options.css','modules/chatroom/chat.css','modules/llm/chatroom.css']){
      const link=document.createElement('link');link.rel='stylesheet';link.href=chrome.runtime.getURL(path);document.head.append(link);
    }
  }
  if(CHATROOM_VIEW)global.addEventListener('message',event=>{
    if(event.source!==global.parent || event.origin!==global.location.origin)return;
    const data=event.data;
    if(data?.type==='BJTU_LLM_READ_RATE'){
      if(data.readRate!=null)setLlmReadRate(data.readRate, { persist: false });
      if(data.readVoice!=null)setLlmReadVoice(data.readVoice, { persist: false });
      return;
    }
    if(data?.type!=='BJTU_LLM_VISIBILITY')return;
    chatroomVisible=data.visible===true;
    if(!chatroomVisible)stopLlmReading();
    if(data.readRate!=null)setLlmReadRate(data.readRate, { persist: false });
    if(data.readVoice!=null)setLlmReadVoice(data.readVoice, { persist: false });
    chatroomNames={user:String(data.selfName || '我'),assistant:String(data.assistantName || 'AI 助手')};
    global.BjtuLlmComposer.setSelfName(chatroomNames.user);
    const title=document.querySelector('.llm-chat-title');
    if(title instanceof HTMLInputElement){if(document.activeElement!==title){title.value=chatroomNames.assistant;title.dataset.savedValue=title.value;}}
    else if(title && title.textContent!==chatroomNames.assistant)title.textContent=chatroomNames.assistant;
    document.querySelectorAll('[data-llm-author]').forEach(name=>{const text=chatroomNames[name.dataset.llmAuthor];if(name.textContent!==text)name.textContent=text;});
    reportLlmViewState();
  });
  if (SIDE_PANEL_VIEW) document.documentElement.classList.add('llm-side-panel-view');

  let port = null;
  let abandonWaitingRetry = null;
  let historyNeedsInitialScroll = false;
  let activeBubble = null;
  let busy = false;
  let sessionChatId = '';
  let sessionParentId = '';
  let nextReplyFresh = false;
  let inThinking = false;
  let lastSendText = '';
  let pendingEditParentId = '';
  let pendingEdit = false;
  let chatStateLoaded = false;
  let lastKnownLoggedIn = false;
  let lastKnownEnabled = true;
  let openingStarted = false;
  let openingCompleted = false;
  let autoScrollEnabled = true;
  let lastMessagesScrollTop = 0;
  let historyLoadPromise = null;
  let historyResumePromise = null;
  let historyResumeResponseId = '';
  let historyReloadAfterLogin = false;
  let pendingWafRetryAction = null;
  let pendingWafRetryButton = null;
  let activeWafFlowId = '';
  const cancelledWafFlowIds = new Set();
  let wafAutoRetryInProgress = false;
  let chatStateLoadPromise = null;
  let panelActivationPromise = null;
  let panelActivated = false;
  let panelHistoryInitialized = false;
  let fabColorMode = 'extension';
  let pendingSharedChatUpdate = null;

  function el(id) {
    return document.getElementById(id);
  }

  function applyFabColorMode(value = fabColorMode) {
    fabColorMode = ['dark', 'light', 'system', 'extension'].includes(value) ? value : 'extension';
    const systemDark = global.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
    const extensionDark = document.documentElement.dataset.colorScheme === 'dark';
    const resolved = fabColorMode === 'system'
      ? (systemDark ? 'dark' : 'light')
      : (fabColorMode === 'extension' ? (extensionDark ? 'dark' : 'light') : fabColorMode);
    const fab = el(FAB_ID);
    if (fab instanceof HTMLElement) {
      fab.dataset.colorMode = fabColorMode;
      fab.dataset.colorScheme = resolved;
    }
  }

  function currentLlmViewState() {
    const panel = el(PANEL_ID);
    return {
      context: CHATROOM_VIEW ? 'chatroom' : SIDE_PANEL_VIEW ? 'sidepanel' : (STANDALONE_CHAT ? 'standalone' : 'app'),
      viewId: LLM_VIEW_ID,
      visible: document.visibilityState === 'visible'
        && (!CHATROOM_VIEW || chatroomVisible)
        && (STANDALONE_CHAT || (panel instanceof HTMLElement && !panel.hidden))
    };
  }

  function reportLlmViewState() {
    try { port?.postMessage({ type: 'uiState', ...currentLlmViewState() }); } catch {}
    const state = currentLlmViewState();
    if (state.visible) void send('LLM_MARK_READ',state);
  }

  async function setEmbeddedPanelOpen(open, { activate = true, focusInput = true } = {}) {
    if (STANDALONE_CHAT) return;
    const fab = el(FAB_ID);
    const panel = el(PANEL_ID);
    if (!(fab instanceof HTMLButtonElement) || !(panel instanceof HTMLElement)) return;
    if (panel.dataset.transitioning === '1') return;
    const animations = global.BjtuFloatingWindowAnimations;
    const animateButton = (showing) => animations?.animateButton
      ? animations.animateButton(fab, showing)
      : Promise.resolve().then(() => { fab.hidden = !showing; });
    panel.dataset.transitioning = '1';
    try {
      if (open) {
        if (!panel.hidden) {
          global.BjtuFullscreenWindowLayers?.bringToFront?.(panel);
          reportLlmViewState();
          return;
        }
        fab.style.removeProperty('display');
        const intro = animations?.playLauncherIconIntro?.(fab, 'llm') || Promise.resolve();
        const sourceRect = fab.getBoundingClientRect();
        panel.hidden = false;
        global.BjtuFullscreenWindowLayers?.bringToFront?.(panel);
        await Promise.all([
          animations?.animateWindowFromButton?.(panel, sourceRect, true),
          intro,
          animateButton(false)
        ]);
        if (activate) void activateLlmPanel();
        if (historyNeedsInitialScroll) {
          scrollMessagesToBottom(el(MESSAGES_ID), { force: true });
          historyNeedsInitialScroll = false;
        }
        const input = el(INPUT_ID);
        if (focusInput && input instanceof HTMLTextAreaElement) input.focus();
        reportLlmViewState();
        return;
      }
      if (panel.hidden) {
        fab.hidden = false;
        reportLlmViewState();
        return;
      }
      fab.style.removeProperty('display');
      const targetRect = animations?.measureVisibleButtonRect?.(fab) || fab.getBoundingClientRect();
      await Promise.all([
        animations?.animateWindowFromButton?.(panel, targetRect, false),
        animateButton(true)
      ]);
      panel.hidden = true;
      stopLlmReading();
      global.BjtuFullscreenWindowLayers?.remove?.(panel);
      reportLlmViewState();
    } finally {
      delete panel.dataset.transitioning;
    }
  }

  function escapeHtmlLlm(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function safeUrlLlm(href, allowed) {
    try {
      const url = new URL(href, global.location?.href);
      return allowed.has(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  }

  let llmMarkdownParser = null;
  function getLlmMarkdownParser() {
    if (llmMarkdownParser) return llmMarkdownParser;
    const markedApi = global.marked;
    if (!markedApi?.Marked || !markedApi?.Renderer) return null;
    const renderer = global.BjtuMarkdown.createRenderer(markedApi);
    renderer.code = ({ text, lang }) => {
      const languageInfo = String(lang || '').trim();
      const language = languageInfo.split(/\s+/)[0];
      if (language.toLowerCase() === 'suggestions') return '';
      const resultMode = /^res: (sandbox|app|background)$/.exec(languageInfo)?.[1] || '';
      // Quoted/generated res fences are Markdown, not authenticated operation
      // events. Actual results are rendered separately by appendResCard/events.
      return global.BjtuMarkdown.renderCodeBlock(text, resultMode ? 'json' : language);
    };
    renderer.blockquote = function renderBlockquote({ tokens }) {
      return `<blockquote class="llm-md-blockquote">${this.parser.parse(tokens || [])}</blockquote>`;
    };
    llmMarkdownParser = global.BjtuMarkdown.createChatParser({renderer});
    return llmMarkdownParser;
  }

  function renderLlmMarkdown(text) {
    const source = String(text || '').replace(/\r\n?/g, '\n');
    if (!source) return '';
    const parser = getLlmMarkdownParser();
    if (!parser) return escapeHtmlLlm(source);
    try {
      return parser.parse(source, { async: false });
    } catch {
      return escapeHtmlLlm(source);
    }
  }

  function mdContainer(bubble) {
    let container = bubble.querySelector(':scope > .llm-chat-md');
    if (!(container instanceof HTMLElement)) {
      container = document.createElement('div');
      container.className = 'llm-chat-md bjtu-markdown';
      container._mdText = '';
      bubble.appendChild(container);
    }
    container.classList.add('bjtu-markdown');
    return container;
  }

  function mdRawText(bubble) {
    if (!(bubble instanceof HTMLElement)) return '';
    const container = bubble.querySelector(':scope > .llm-chat-md');
    return container?._mdText || '';
  }

  function normalizeLlmReadRate(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 1;
    return Math.min(LLM_READ_RATE_MAX, Math.max(LLM_READ_RATE_MIN, Math.round(number * 100) / 100));
  }
  function formatLlmReadRate(value = llmReadRate) {
    return `${Number(Number(value).toFixed(2))}×`;
  }
  function availableLlmReadVoices() {
    const synth = global.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') return [];
    try { return [...synth.getVoices()].filter(Boolean); } catch { return []; }
  }
  function llmReadVoiceKey(voice) {
    return String(voice?.voiceURI || voice?.name || '');
  }
  function selectedLlmReadVoice() {
    if (!llmReadVoice) return null;
    return availableLlmReadVoices().find((voice) => llmReadVoiceKey(voice) === llmReadVoice) || null;
  }
  function populateLlmReadVoiceSelect(select) {
    if (!(select instanceof HTMLSelectElement)) return;
    const voices = availableLlmReadVoices();
    const seen = new Set();
    const options = [new Option('自动（按语言）', '')];
    if (llmReadVoice && !voices.some((voice) => llmReadVoiceKey(voice) === llmReadVoice)) {
      options.push(new Option('已保存的音色（当前不可用）', llmReadVoice));
    }
    const sorted = voices.slice().sort((left, right) => (
      String(left.lang || '').localeCompare(String(right.lang || ''))
      || String(left.name || '').localeCompare(String(right.name || ''))
    ));
    for (const voice of sorted) {
      const key = llmReadVoiceKey(voice);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const label = `${voice.name || key}${voice.lang ? ` (${voice.lang})` : ''}${voice.default ? ' · 默认' : ''}`;
      options.push(new Option(label, key));
    }
    select.replaceChildren(...options);
    select.value = llmReadVoice && options.some((option) => option.value === llmReadVoice) ? llmReadVoice : '';
  }
  function updateLlmReadRateLabels() {
    const label = formatLlmReadRate();
    for (const btn of document.querySelectorAll('.llm-chat-assistant-read-rate-btn')) {
      if (btn.textContent !== label) btn.textContent = label;
      btn.title = `朗读倍速与音色：${label}（点击调整）`;
      btn.setAttribute('aria-label', `朗读设置，倍速 ${label}`);
    }
    if (llmReadRateUi.slider) llmReadRateUi.slider.value = String(llmReadRate);
    if (llmReadRateUi.value) llmReadRateUi.value.textContent = label;
  }
  function ensureLlmReadRatePopover() {
    if (llmReadRateUi.popover?.isConnected) return llmReadRateUi.popover;
    const popover = document.createElement('div');
    popover.className = 'bjtu-read-rate-popover';
    popover.hidden = true;
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '朗读设置');
    const title = document.createElement('span');
    title.className = 'bjtu-read-rate-title';
    title.textContent = '朗读倍速';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'bjtu-read-rate-slider';
    slider.min = String(LLM_READ_RATE_MIN);
    slider.max = String(LLM_READ_RATE_MAX);
    slider.step = String(LLM_READ_RATE_STEP);
    slider.value = String(llmReadRate);
    slider.setAttribute('aria-label', '朗读倍速');
    const value = document.createElement('output');
    value.className = 'bjtu-read-rate-value';
    value.textContent = formatLlmReadRate();
    slider.addEventListener('input', () => setLlmReadRate(slider.value));
    const voiceRow = document.createElement('label');
    voiceRow.className = 'bjtu-read-voice-row';
    const voiceTitle = document.createElement('span');
    voiceTitle.className = 'bjtu-read-rate-title';
    voiceTitle.textContent = '音色';
    const voiceSelect = document.createElement('select');
    voiceSelect.className = 'bjtu-read-voice-select';
    voiceSelect.setAttribute('aria-label', '朗读音色');
    populateLlmReadVoiceSelect(voiceSelect);
    voiceSelect.addEventListener('change', () => setLlmReadVoice(voiceSelect.value));
    voiceRow.append(voiceTitle, voiceSelect);
    const rateRow = document.createElement('div');
    rateRow.className = 'bjtu-read-rate-row';
    rateRow.append(title, slider, value);
    popover.append(rateRow, voiceRow);
    document.body.append(popover);
    llmReadRateUi.popover = popover;
    llmReadRateUi.slider = slider;
    llmReadRateUi.value = value;
    llmReadRateUi.voiceSelect = voiceSelect;
    const synth = global.speechSynthesis;
    if (synth && typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', () => {
        if (llmReadRateUi.voiceSelect?.isConnected) populateLlmReadVoiceSelect(llmReadRateUi.voiceSelect);
      }, { once: false });
    }
    return popover;
  }
  function positionLlmReadRatePopover() {
    const pop = llmReadRateUi.popover, anchor = llmReadRateUi.anchor;
    if (!pop || pop.hidden) return;
    if (!anchor?.isConnected) { closeLlmReadRatePopover(); return; }
    const rect = anchor.getBoundingClientRect();
    const width = pop.offsetWidth, height = pop.offsetHeight;
    let left = rect.left;
    let top = rect.bottom + 4;
    if (top + height > global.innerHeight - 4) top = rect.top - height - 4;
    if (top < 4) top = Math.max(4, Math.min(global.innerHeight - height - 4, rect.bottom + 4));
    left = Math.max(4, Math.min(global.innerWidth - width - 4, left));
    pop.style.left = `${left}px`; pop.style.top = `${Math.max(4, top)}px`;
  }
  function closeLlmReadRatePopover() {
    if (!llmReadRateUi.popover) return;
    llmReadRateUi.popover.hidden = true;
    if (llmReadRateUi.anchor?.getAttribute('aria-expanded') === 'true') llmReadRateUi.anchor.setAttribute('aria-expanded', 'false');
    llmReadRateUi.anchor = null;
  }
  function toggleLlmReadRatePopover(anchor) {
    if (llmReadRateUi.popover && !llmReadRateUi.popover.hidden && llmReadRateUi.anchor === anchor) { closeLlmReadRatePopover(); return; }
    const pop = ensureLlmReadRatePopover();
    if (llmReadRateUi.anchor) llmReadRateUi.anchor.setAttribute('aria-expanded', 'false');
    llmReadRateUi.anchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    llmReadRateUi.slider.value = String(llmReadRate);
    llmReadRateUi.value.textContent = formatLlmReadRate();
    if (llmReadRateUi.voiceSelect) populateLlmReadVoiceSelect(llmReadRateUi.voiceSelect);
    pop.hidden = false;
    positionLlmReadRatePopover();
  }
  function setLlmReadRate(value, { persist = true } = {}) {
    const next = normalizeLlmReadRate(value);
    const changed = next !== llmReadRate;
    llmReadRate = next;
    updateLlmReadRateLabels();
    if (persist) void chrome.storage.local.set({ chatroomReadRate: llmReadRate });
    if (changed) applyLlmReadRateChange();
  }
  function setLlmReadVoice(value, { persist = true } = {}) {
    const next = String(value || '');
    const changed = next !== llmReadVoice;
    llmReadVoice = next;
    if (llmReadRateUi.voiceSelect) populateLlmReadVoiceSelect(llmReadRateUi.voiceSelect);
    if (persist) void chrome.storage.local.set({ chatroomReadVoice: llmReadVoice });
    if (changed) applyLlmReadRateChange();
  }
  function reportLlmReadError(message) {
    setStatus(message, 'error');
    if (CHATROOM_VIEW) {
      try { global.parent?.postMessage({ type: 'BJTU_LLM_TOAST', message }, global.location.origin); } catch {}
    }
  }
  function createLlmReadButton(bubble) {
    const control = document.createElement('div');
    control.className = 'bjtu-message-read-control';
    const read = document.createElement('button');
    read.type = 'button';
    read.className = 'bjtu-message-read-btn llm-chat-assistant-read-btn';
    read.textContent = '朗读';
    read.title = '朗读消息';
    read.setAttribute('aria-pressed', 'false');
    llmReadButtons.set(read, bubble);
    read.addEventListener('click', () => {
      if (llmReader.active && llmReader.bubble === bubble) stopLlmReading();
      else startLlmReading(bubble);
    });
    const rate = document.createElement('button');
    rate.type = 'button';
    rate.className = 'bjtu-message-read-rate-btn llm-chat-assistant-read-rate-btn';
    rate.textContent = formatLlmReadRate();
    rate.title = `朗读倍速与音色：${formatLlmReadRate()}（点击调整）`;
    rate.setAttribute('aria-label', `朗读设置，倍速 ${formatLlmReadRate()}`);
    rate.setAttribute('aria-haspopup', 'dialog');
    rate.setAttribute('aria-expanded', 'false');
    rate.addEventListener('click', event => { event.stopPropagation(); toggleLlmReadRatePopover(rate); });
    control.append(read, rate);
    return control;
  }
  function clearLlmReadHighlight() {
    if (llmReadHighlightSupported) CSS.highlights.delete(LLM_READ_HIGHLIGHT_NAME);
  }
  function syncLlmReadButtons() {
    if (llmReadRateUi.anchor && !llmReadRateUi.anchor.isConnected) closeLlmReadRatePopover();
    updateLlmReadRateLabels();
    const root = el(MESSAGES_ID);
    if (!(root instanceof HTMLElement)) return;
    for (const btn of root.querySelectorAll('.llm-chat-assistant-read-btn')) {
      const host = llmReadButtons.get(btn);
      const active = llmReader.active && host === llmReader.bubble;
      const label = active ? '停止' : '朗读';
      if (btn.textContent !== label) btn.textContent = label;
      btn.title = active ? '停止朗读' : `朗读消息（倍速 ${formatLlmReadRate()}）`;
      btn.setAttribute('aria-pressed', String(active));
    }
    for (const bubble of root.querySelectorAll('.llm-chat-msg.assistant.is-reading')) {
      if (!llmReader.active || bubble !== llmReader.bubble) bubble.classList.remove('is-reading');
    }
    if (llmReader.active && llmReader.bubble?.isConnected) llmReader.bubble.classList.add('is-reading');
  }
  function extractLlmReadContent(bubble) {
    const root = bubble?.querySelector(':scope > .llm-chat-md') || bubble?.querySelector('.message-text');
    if (!(root instanceof HTMLElement)) return null;
    const segments = [];
    let text = '';
    const blockTag = /^(?:ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H1|H2|H3|H4|H5|H6|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
    const skip = node => node.hidden || node.matches('.bjtu-md-codeblock-toolbar, .katex-html, .katex-mathml, script, style, .message-expand, .bjtu-message-copy-btn, .bjtu-message-read-btn, .llm-chat-suggestion-btn, .llm-chat-execute-btn, .llm-chat-cursor, button');
    const addBreak = () => {
      if (!text.length || /\s$/.test(text)) return;
      segments.push({ start: text.length, end: text.length + 1, node: null });
      text += '\n';
    };
    const walk = node => {
      if (node.nodeType === 3) {
        const value = node.data;
        if (!value) return;
        segments.push({ start: text.length, end: text.length + value.length, node, startOffset: 0, endOffset: value.length });
        text += value;
        return;
      }
      if (node.nodeType !== 1 || skip(node)) return;
      if (node.matches('.katex')) {
        const source = (node.querySelector('.katex-mathml annotation')?.textContent || '').trim();
        if (source) {
          if (text.length && !/\s$/.test(text)) addBreak();
          const start = text.length;
          text += source;
          segments.push({ start, end: text.length, node: null, el: node.querySelector('.katex-html') || node });
          addBreak();
        }
        return;
      }
      if (node.tagName === 'BR') { addBreak(); return; }
      const block = node !== root && blockTag.test(node.tagName);
      if (block) addBreak();
      for (const child of node.childNodes) walk(child);
      if (block) addBreak();
    };
    walk(root);
    return { root, text, segments };
  }
  function llmReadOffsetFromPoint(root, content, x, y) {
    if (!(root instanceof HTMLElement) || !content?.text) return null;
    let point = null;
    try {
      if (typeof document.caretPositionFromPoint === 'function') {
        const position = document.caretPositionFromPoint(x, y);
        if (position?.offsetNode) point = { node: position.offsetNode, offset: position.offset };
      }
      if (!point && typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(x, y);
        if (range) point = { node: range.startContainer, offset: range.startOffset };
      }
    } catch {}
    if (!point?.node || !root.contains(point.node)) return null;
    if (point.node.nodeType === 3) {
      for (const segment of content.segments || []) {
        if (segment.node !== point.node) continue;
        const from = segment.startOffset || 0;
        const to = segment.endOffset ?? point.node.data.length;
        const local = Math.max(from, Math.min(to, Number(point.offset) || 0));
        return segment.start + local - from;
      }
    }
    for (const segment of content.segments || []) {
      if (!segment.el?.isConnected || !segment.el.contains(point.node)) continue;
      return segment.start;
    }
    return null;
  }
  function llmReadStartPosition(chunks, text, offset) {
    if (!chunks.length) return { chunkIndex: 0, resumeOffset: 0 };
    const length = String(text || '').length;
    let index = Number(offset);
    if (!Number.isFinite(index) || length <= 0) index = 0;
    else index = Math.max(0, Math.min(length - 1, Math.floor(index)));
    while (index < length && /\s/.test(text[index])) index++;
    if (index >= length) {
      index = Math.max(0, length - 1);
      while (index > 0 && /\s/.test(text[index])) index--;
    }
    let chunkIndex = chunks.findIndex(chunk => chunk.end > index);
    if (chunkIndex < 0) chunkIndex = chunks.length - 1;
    const chunk = chunks[chunkIndex];
    const resumeOffset = Math.max(0, Math.min(chunk.text.length, index - chunk.start));
    return { chunkIndex, resumeOffset };
  }
  function isLlmReadTextInteractive(target, root) {
    const found = target.closest('button, a, input, textarea, select, option, summary, label, audio, video, iframe, object, embed, img, svg, canvas, [role="button"], [role="link"], [contenteditable="true"], .bjtu-md-codeblock-toolbar, .message-expand, .bjtu-message-copy-btn, .bjtu-message-read-btn, .llm-chat-suggestion-btn, .llm-chat-execute-btn, .llm-chat-cursor');
    return !!(found && root.contains(found));
  }
  function handleLlmReadPositionClick(event) {
    if (!llmReader.active || event.button !== 0 || event.defaultPrevented
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const root = target.closest('.llm-chat-md, .message-text');
    const bubble = root?.closest('.llm-chat-msg.assistant');
    if (!(root instanceof HTMLElement) || !(bubble instanceof HTMLElement)) return;
    if (!bubble.matches('.llm-chat-msg-row.assistant > .llm-chat-msg.assistant')
      || bubble.closest('.llm-chat-operation-history:not([open])')) return;
    if (isLlmReadTextInteractive(target, root)) return;
    const selection = globalThis.getSelection?.();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    const content = extractLlmReadContent(bubble);
    if (!content?.text.trim()) return;
    const offset = llmReadOffsetFromPoint(content.root, content, event.clientX, event.clientY);
    if (offset == null) return;
    startLlmReading(bubble, offset);
  }
  function splitLlmReadChunks(text) {
    const chunks = [], max = 180;
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + max);
      if (end < text.length) {
        const window = text.slice(start, end);
        let cut = -1;
        for (let i = window.length - 1; i > 0; i--) {
          if (/[。！？!?；;\n]/.test(window[i])) { cut = i + 1; break; }
        }
        if (cut < 0) for (let i = window.length - 1; i > 0; i--) {
          if (/[.,，、\s]/.test(window[i])) { cut = i + 1; break; }
        }
        if (cut > 0) end = start + cut;
      }
      if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
      if (end <= start) end = Math.min(text.length, start + 1);
      const value = text.slice(start, end);
      if (value.trim()) chunks.push({ start, end, text: value, resumeOffset: 0 });
      start = end;
      while (start < text.length && /\s/.test(text[start])) start++;
    }
    return chunks;
  }
  function llmReadSpeechLang(text) {
    if (/[\u3040-\u30ff]/.test(text)) return 'ja-JP';
    if (/[\uac00-\ud7af]/.test(text)) return 'ko-KR';
    if (/[\u3400-\u9fff]/.test(text)) return 'zh-CN';
    return 'en-US';
  }
  function setLlmReadHighlight(start, end) {
    const ranges = [];
    for (const segment of llmReader.segments || []) {
      if (segment.end <= start || segment.start >= end) continue;
      try {
        if (segment.node?.isConnected) {
          const range = document.createRange();
          const from = Math.max(segment.startOffset || 0, start - segment.start);
          const to = Math.min(segment.endOffset ?? segment.node.data.length, end - segment.start);
          if (to <= from) continue;
          range.setStart(segment.node, from); range.setEnd(segment.node, to); ranges.push(range);
        } else if (segment.el?.isConnected) {
          const range = document.createRange(); range.selectNodeContents(segment.el); ranges.push(range);
        }
      } catch {}
    }
    if (llmReadHighlightSupported) {
      if (ranges.length) CSS.highlights.set(LLM_READ_HIGHLIGHT_NAME, new Highlight(...ranges));
      else CSS.highlights.delete(LLM_READ_HIGHLIGHT_NAME);
    }
    return ranges;
  }
  function cancelLlmReadScroll() {
    for (const frame of llmReadScrollFrames.values()) cancelAnimationFrame(frame);
    llmReadScrollFrames.clear();
  }
  function llmReadRangeRect(ranges) {
    for (const range of ranges || []) {
      try {
        for (const rect of range.getClientRects()) {
          if (rect.width > 0 && rect.height > 0) return rect;
        }
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return rect;
      } catch {}
    }
    return null;
  }
  function llmReadCollapsedContainer(ranges) {
    const bubble = llmReader.bubble;
    const collapsed = bubble?.querySelector('.message-text.bjtu-markdown.message-text-collapsed');
    if (!(collapsed instanceof HTMLElement)) return null;
    if (Array.isArray(ranges) && ranges.length && !ranges.some(range => {
      try { return collapsed.contains(range.startContainer) || collapsed.contains(range.endContainer); } catch { return false; }
    })) return null;
    return collapsed;
  }
  function llmReadRangeIsBelow(outer, collapsed, rect) {
    if (!rect || !(outer instanceof HTMLElement)) return false;
    const view = outer.getBoundingClientRect();
    if (collapsed) {
      const box = collapsed.getBoundingClientRect();
      if (box.top >= view.bottom - 1) return true;
      if (box.bottom <= view.top + 1) return false;
      const top = Math.max(view.top, box.top), bottom = Math.min(view.bottom, box.bottom);
      return rect.top >= bottom - 1 && rect.bottom > top + 1;
    }
    return rect.top >= view.bottom - 1;
  }
  function ensureLlmFollowJumpButton() {
    if (llmFollowJumpBtn?.isConnected) return llmFollowJumpBtn;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bjtu-read-follow-jump';
    btn.hidden = true;
    btn.textContent = '正在朗读\n点击跳转';
    btn.title = '跳转到当前朗读位置并继续自动跟随';
    btn.setAttribute('aria-label', '正在朗读，点击跳转到当前朗读位置');
    btn.addEventListener('click', resumeLlmReadFollow);
    document.body.append(btn);
    llmFollowJumpBtn = btn;
    return btn;
  }
  function syncLlmReadFollowJump() {
    if (!llmReader.active || !llmReader.followPaused) {
      if (llmFollowJumpBtn) llmFollowJumpBtn.hidden = true;
      return;
    }
    const outer = el(MESSAGES_SCROLL_ID);
    if (!(outer instanceof HTMLElement)) return;
    const btn = ensureLlmFollowJumpButton();
    btn.hidden = false;
    const view = outer.getBoundingClientRect();
    const gap = 10;
    const vw = global.innerWidth || document.documentElement.clientWidth || 0;
    const vh = global.innerHeight || document.documentElement.clientHeight || 0;
    btn.style.right = `${Math.max(8, vw - view.right + gap)}px`;
    btn.style.left = 'auto';
    if (llmReadRangeIsBelow(outer, llmReadCollapsedContainer(llmReader.ranges), llmReadRangeRect(llmReader.ranges))) {
      const scrollBottom = el(SCROLL_BOTTOM_ID);
      const reserve = scrollBottom instanceof HTMLElement && !scrollBottom.hidden ? 42 : 0;
      btn.style.top = 'auto';
      btn.style.bottom = `${Math.max(8, vh - view.bottom + gap + reserve)}px`;
      btn.dataset.placement = 'bottom';
    } else {
      btn.style.bottom = 'auto';
      btn.style.top = `${Math.max(8, view.top + gap)}px`;
      btn.dataset.placement = 'top';
    }
  }
  function resumeLlmReadFollow() {
    if (!llmReader.active) return;
    llmReader.followPaused = false;
    syncLlmReadFollowJump();
    if (llmReader.ranges?.length) followLlmReadRange(llmReader.ranges);
  }
  function interruptLlmReadFollow() {
    if (!llmReader.active) return;
    llmReader.followPaused = true;
    cancelLlmReadScroll();
    syncLlmReadFollowJump();
  }
  function scrollLlmReadTo(container, top) {
    if (!(container instanceof HTMLElement) || !llmReader.active) return;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    const target = Math.max(0, Math.min(max, top));
    const start = container.scrollTop;
    const previous = llmReadScrollFrames.get(container);
    if (previous) { cancelAnimationFrame(previous); llmReadScrollFrames.delete(container); }
    if (Math.abs(target - start) < 1) return;
    autoScrollEnabled = false;
    updateScrollBottomButton(el(MESSAGES_SCROLL_ID));
    if (typeof requestAnimationFrame !== 'function') { container.scrollTop = target; return; }
    const token = llmReader.token, started = performance.now(), duration = 180;
    const step = now => {
      if (token !== llmReader.token || !llmReader.active || llmReader.followPaused) { llmReadScrollFrames.delete(container); return; }
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      container.scrollTop = start + (target - start) * eased;
      if (progress < 1) llmReadScrollFrames.set(container, requestAnimationFrame(step));
      else { llmReadScrollFrames.delete(container); container.scrollTop = target; }
    };
    llmReadScrollFrames.set(container, requestAnimationFrame(step));
  }
  function followLlmReadRect(container, rect) {
    if (!(container instanceof HTMLElement) || !rect) return;
    const view = container.getBoundingClientRect();
    if (view.height <= 0) return;
    const topMargin = Math.max(16, Math.min(64, view.height * 0.16));
    const bottomMargin = Math.max(28, Math.min(88, view.height * 0.24));
    let delta = 0;
    if (rect.bottom > view.bottom - bottomMargin) delta = rect.bottom - (view.top + view.height * 0.62);
    else if (rect.top < view.top + topMargin) delta = rect.top - (view.top + view.height * 0.36);
    else return;
    scrollLlmReadTo(container, container.scrollTop + delta);
  }
  function followLlmReadBox(container, box) {
    if (!(container instanceof HTMLElement) || !box) return;
    const view = container.getBoundingClientRect();
    if (view.height <= 0 || box.height <= 0) return;
    const margin = Math.min(12, Math.max(4, view.height * 0.06));
    let delta = 0;
    if (box.height <= view.height - margin * 2) {
      if (box.top < view.top + margin) delta = box.top - (view.top + margin);
      else if (box.bottom > view.bottom - margin) delta = box.bottom - (view.bottom - margin);
    } else if (box.top < view.top + margin || box.top > view.top + view.height * 0.4) {
      delta = box.top - (view.top + margin);
    }
    if (delta) scrollLlmReadTo(container, container.scrollTop + delta);
  }
  function followLlmReadRange(ranges) {
    if (!llmReader.active) return;
    if (llmReader.followPaused) { syncLlmReadFollowJump(); return; }
    const container = el(MESSAGES_SCROLL_ID);
    if (!(container instanceof HTMLElement)) return;
    const rect = llmReadRangeRect(ranges);
    if (!rect) return;
    const collapsed = llmReadCollapsedContainer(ranges);
    if (collapsed) {
      followLlmReadBox(container, collapsed.getBoundingClientRect());
      followLlmReadRect(collapsed, rect);
      return;
    }
    followLlmReadRect(container, rect);
  }
  function llmReadBubblesFrom(startBubble) {
    const root = el(MESSAGES_ID);
    if (!(root instanceof HTMLElement) || !startBubble?.isConnected) return [];
    const list = [...root.querySelectorAll('.llm-chat-msg-row.assistant > .llm-chat-msg.assistant')]
      .filter(bubble => bubble instanceof HTMLElement && !bubble.closest('.llm-chat-operation-history:not([open])'));
    const index = list.indexOf(startBubble);
    return index >= 0 ? list.slice(index) : [];
  }
  function stopLlmReading() {
    if (llmReader.speakTimer) { clearTimeout(llmReader.speakTimer); llmReader.speakTimer = null; }
    llmReader.token++;
    llmReader.active = false; llmReader.followPaused = false; llmReader.bubble = null; llmReader.bubbles = []; llmReader.index = 0;
    llmReader.startOffset = 0; llmReader.ranges = []; llmReader.segments = []; llmReader.chunks = []; llmReader.chunkIndex = 0; llmReader.utterance = null; llmReader.utteranceVoiceKey = '';
    cancelLlmReadScroll();
    try { global.speechSynthesis?.cancel?.(); } catch {}
    clearLlmReadHighlight(); syncLlmReadButtons(); syncLlmReadFollowJump();
  }
  function applyLlmReadRateChange() {
    if (!llmReader.active || !llmReader.utterance) return;
    const desiredVoice = selectedLlmReadVoice();
    const desiredVoiceKey = desiredVoice ? llmReadVoiceKey(desiredVoice) : '';
    if (llmReader.utterance.rate === llmReadRate && llmReader.utteranceVoiceKey === desiredVoiceKey) return;
    const token = llmReader.token;
    try { global.speechSynthesis?.cancel?.(); } catch {}
    llmReader.utterance = null; llmReader.utteranceVoiceKey = '';
    if (llmReader.speakTimer) { clearTimeout(llmReader.speakTimer); llmReader.speakTimer = null; }
    llmReader.speakTimer = setTimeout(() => { llmReader.speakTimer = null; speakLlmReadChunk(token); }, 30);
  }
  function speakNextLlmReadBubble(token) {
    if (token !== llmReader.token) return;
    clearLlmReadHighlight();
    while (llmReader.index < llmReader.bubbles.length) {
      const bubble = llmReader.bubbles[llmReader.index++];
      if (!bubble?.isConnected || bubble.closest('.llm-chat-operation-history:not([open])')) continue;
      const content = extractLlmReadContent(bubble);
      if (!content?.text.trim()) continue;
      const chunks = splitLlmReadChunks(content.text);
      if (!chunks.length) continue;
      let chunkIndex = 0;
      if (llmReader.startOffset > 0) {
        const position = llmReadStartPosition(chunks, content.text, llmReader.startOffset);
        chunkIndex = position.chunkIndex;
        chunks[chunkIndex].resumeOffset = position.resumeOffset;
      }
      llmReader.startOffset = 0;
      llmReader.bubble = bubble; llmReader.segments = content.segments; llmReader.chunks = chunks; llmReader.chunkIndex = chunkIndex;
      syncLlmReadButtons(); speakLlmReadChunk(token);
      return;
    }
    stopLlmReading();
  }
  function speakLlmReadChunk(token) {
    if (token !== llmReader.token) return;
    const chunk = llmReader.chunks[llmReader.chunkIndex];
    if (!chunk) { speakNextLlmReadBubble(token); return; }
    const synth = global.speechSynthesis;
    if (!synth || typeof global.SpeechSynthesisUtterance !== 'function') { stopLlmReading(); return; }
    const base = Math.max(0, Math.min(chunk.text.length, chunk.resumeOffset || 0));
    const remaining = chunk.text.slice(base);
    if (!remaining.trim()) {
      llmReader.utterance = null; llmReader.utteranceVoiceKey = ''; llmReader.chunkIndex++;
      if (llmReader.chunkIndex < llmReader.chunks.length) speakLlmReadChunk(token);
      else speakNextLlmReadBubble(token);
      return;
    }
    const utterance = new global.SpeechSynthesisUtterance(remaining);
    const voice = selectedLlmReadVoice();
    const voiceKey = voice ? llmReadVoiceKey(voice) : '';
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || llmReadSpeechLang(remaining);
    } else {
      utterance.lang = llmReadSpeechLang(remaining);
    }
    utterance.rate = llmReadRate;
    llmReader.utterance = utterance;
    llmReader.utteranceVoiceKey = voiceKey;
    const initialRanges = setLlmReadHighlight(chunk.start + base, chunk.end);
    llmReader.ranges = initialRanges;
    followLlmReadRange(initialRanges);
    utterance.onboundary = event => {
      if (token !== llmReader.token || llmReader.utterance !== utterance) return;
      const index = Number(event?.charIndex);
      if (!Number.isFinite(index) || index < 0 || index >= remaining.length) return;
      chunk.resumeOffset = base + index;
      let length = Number(event?.charLength);
      if (!Number.isFinite(length) || length <= 0) {
        const rest = remaining.slice(index);
        const cjk = /^[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(rest);
        if (event?.name === 'sentence') {
          const stop = rest.search(/[。！？!?；;.\n]/);
          length = stop >= 0 ? stop + 1 : rest.length;
        } else {
          const match = cjk ? /^[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/.exec(rest) : /^[\p{L}\p{N}_'-]+/u.exec(rest);
          length = match ? match[0].length : 1;
        }
      }
      const ranges = setLlmReadHighlight(chunk.start + base + index, chunk.start + base + index + Math.max(1, length));
      llmReader.ranges = ranges;
      followLlmReadRange(ranges);
    };
    utterance.onend = () => {
      if (token !== llmReader.token || llmReader.utterance !== utterance) return;
      llmReader.utterance = null; llmReader.utteranceVoiceKey = ''; llmReader.chunkIndex++;
      if (llmReader.chunkIndex < llmReader.chunks.length) speakLlmReadChunk(token);
      else speakNextLlmReadBubble(token);
    };
    utterance.onerror = event => {
      if (token !== llmReader.token || llmReader.utterance !== utterance) return;
      if (event?.error === 'interrupted' || event?.error === 'canceled') return;
      reportLlmReadError('朗读失败：' + (event?.error || '浏览器语音服务不可用'));
      stopLlmReading();
    };
    try { synth.speak(utterance); }
    catch (error) { reportLlmReadError('无法开始朗读：' + (error?.message || '浏览器语音服务不可用')); stopLlmReading(); }
  }
  function startLlmReading(bubble, startOffset = 0) {
    const synth = global.speechSynthesis;
    if (!synth || typeof global.SpeechSynthesisUtterance !== 'function') { reportLlmReadError('当前浏览器不支持语音朗读。'); return; }
    const bubbles = llmReadBubblesFrom(bubble);
    if (!bubbles.length) return;
    stopLlmReading();
    const token = llmReader.token;
    const offset = Number(startOffset);
    llmReader.active = true; llmReader.followPaused = false; llmReader.bubbles = bubbles; llmReader.index = 0; llmReader.bubble = null; llmReader.ranges = [];
    llmReader.startOffset = Number.isFinite(offset) && offset > 0 ? offset : 0;
    syncLlmReadFollowJump();
    // Chrome drops a speak() issued in the same turn as cancel().
    llmReader.speakTimer = setTimeout(() => { llmReader.speakTimer = null; speakNextLlmReadBubble(token); }, 30);
    syncLlmReadButtons();
  }

  function splitSuggestedReplies(text, { allowIncomplete = false } = {}) {
    const source = String(text || '').replace(/\r\n?/g, '\n');
    const completeMatch = /(?:^|\n)[ \t]*```suggestions[ \t]*\n([\s\S]*?)```[ \t\n]*$/i.exec(source);
    const incompleteMatch = allowIncomplete && !completeMatch
      ? /(?:^|\n)[ \t]*```suggestions[ \t]*(?:\n([\s\S]*)|$)/i.exec(source)
      : null;
    let match = completeMatch || incompleteMatch;
    if (match && global.marked?.lexer) {
      // An example inside a code block, or a suggestions block followed by
      // more prose, is not the streaming tail.
      const tail = global.marked.lexer(source + '\n').findLast((token) => token.type !== 'space');
      if (tail?.type !== 'code' || tail.lang?.toLowerCase() !== 'suggestions'
        || tail.raw.trimEnd() !== match[0].replace(/^\n/, '').trimEnd()) match = null;
    }
    if (!match) return { text: source, suggestions: [], found: false, complete: false, cursorPlacement: '' };
    const suggestionBody = String(match[1] || '');
    const suggestionLines = suggestionBody.split('\n');
    const trailingLine = String(suggestionLines.at(-1) || '').trim();
    const partialClosingFence = !completeMatch && /^`{1,2}$/.test(trailingLine);
    const visibleSuggestionBody = partialClosingFence
      ? suggestionLines.slice(0, -1).join('\n')
      : suggestionBody;
    const suggestions = [...new Set(visibleSuggestionBody
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean))];
    return {
      text: source.slice(0, match.index).trimEnd(),
      suggestions,
      found: true,
      complete: !!completeMatch,
      cursorPlacement: !completeMatch && trailingLine && !partialClosingFence ? 'button' : 'container'
    };
  }

  function clearSuggestedReplies() {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return;
    messages.querySelectorAll(':scope > .llm-chat-suggestions').forEach((item) => item.remove());
  }

  function renderSuggestedReplies(bubble, suggestions) {
    if (!(bubble instanceof HTMLElement) || !Array.isArray(suggestions)) return null;
    const anchor = messageDisplayNode(bubble);
    if (!(anchor instanceof HTMLElement) || !anchor.isConnected) return null;
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return null;
    let container = [...messages.querySelectorAll(':scope > .llm-chat-suggestions')]
      .find((item) => item._llmSuggestionBubble === bubble);
    messages.querySelectorAll(':scope > .llm-chat-suggestions').forEach((item) => {
      if (item !== container) item.remove();
    });
    if (!(container instanceof HTMLElement)) {
      container = document.createElement('div');
      container.className = 'llm-chat-suggestions';
      container._llmSuggestionBubble = bubble;
      anchor.after(container);
    }
    container.querySelectorAll('.llm-chat-cursor').forEach((node) => node.remove());
    suggestions.forEach((suggestion, index) => {
      let button = container.children[index];
      if (!(button instanceof HTMLButtonElement)) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'llm-chat-suggestion-btn';
        button.addEventListener('click', () => {
          if (busy) return;
          const reply = String(button.textContent || '').trim();
          if (!reply) return;
          clearSuggestedReplies();
          sendMessage(reply);
        });
        container.appendChild(button);
      }
      button.textContent = suggestion;
      button.title = `发送：${suggestion}`;
      button.disabled = busy;
    });
    while (container.children.length > suggestions.length) container.lastElementChild?.remove();
    maybeAutoScrollMessages(messages);
    return container;
  }

  function finalizeAssistantSuggestions(bubble, { render = true } = {}) {
    if (!(bubble instanceof HTMLElement)) return null;
    if (llmReader.active && llmReader.bubble === bubble) stopLlmReading();
    if(CHATROOM_VIEW)requestAnimationFrame(()=>global.BjtuMessageCollapse?.setup(mdContainer(bubble)));
    const parsed = splitSuggestedReplies(mdRawText(bubble), { allowIncomplete: true });
    if (!parsed.suggestions.length) return null;
    const container = mdContainer(bubble);
    container._mdText = parsed.text;
    container.innerHTML = renderLlmMarkdown(parsed.text);
    enhanceOperationResultControls(container);
    const candidate = { bubble, suggestions: parsed.suggestions };
    if (render) renderSuggestedReplies(candidate.bubble, candidate.suggestions);
    return candidate;
  }

  const createCopyButton = global.BjtuMarkdown.createCopyButton;

  function createOperationCard(title = '操作结果', loading = false) {
    const card = global.BjtuCodeExecutionUI.createResultCard({title,loading});
    card.classList.add('llm-chat-op');
    card.querySelector('.execution-result-heading').classList.add('llm-chat-op-name');
    const body = card.querySelector('.execution-result-body');body.classList.add('llm-chat-op-result');
    if (loading) body.classList.add('llm-chat-op-result-loading');
    return card;
  }

  function completeOperationCard(card) {
    if (!(card instanceof HTMLElement)) return;
    const name = card.querySelector(':scope > .llm-chat-op-name');
    const result = card.querySelector(':scope > .llm-chat-op-result');
    if (!(name instanceof HTMLElement) || !(result instanceof HTMLElement)) return;
    result.classList.remove('llm-chat-op-result-loading');
    name.querySelector(':scope > .llm-chat-op-actions')?.remove();
    global.BjtuCodeExecutionUI.completeResultCard(card, {heading:name,body:result});
  }

  function enhanceOperationResultControls(container) {
    if (!(container instanceof HTMLElement)) return;
    container.querySelectorAll('.llm-chat-op').forEach((card) => {
      if (card.querySelector(':scope > .llm-chat-op-result-loading')) return;
      completeOperationCard(card);
    });
  }

  function extractUserQuestion(content) {
    const source = String(content || '');
    const marker = '用户问题：';
    const index = source.lastIndexOf(marker);
    return index >= 0 ? source.slice(index + marker.length).trim() : source;
  }

  function normalizeFunctionId(value) {
    const raw = String(value || '');
    return raw.match(/call_[\w-]+$/)?.[0] || raw;
  }

  function historyFunctionResult(item) {
    const extra = item?.extra;
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return { found: false, value: undefined };
    if (Object.prototype.hasOwnProperty.call(extra, 'tool_result')) {
      return { found: true, value: extra.tool_result };
    }
    const ignored = new Set(['display_position', 'function_id', 'code_interpreter_info']);
    const entries = Object.entries(extra).filter(([key]) => !ignored.has(key));
    return entries.length
      ? { found: true, value: Object.fromEntries(entries) }
      : { found: false, value: undefined };
  }

  function renderAssistantHistoryMessage(message) {
    const list = Array.isArray(message?.content_list) ? message.content_list : [];
    if (!list.length) {
      const parsed = splitSuggestedReplies(String(message?.content || ''));
      const bubble = appendMessage('assistant', parsed.text || '（无回复）',undefined,message.timestamp ?? null);
      return parsed.suggestions.length ? { bubble, suggestions: parsed.suggestions } : null;
    }

    let rendered = false;
    let answer = '';
    let thinking = '';
    let suggestionCandidate = null;
    const flushAssistant = ({ final = false } = {}) => {
      if (!answer && !thinking) return;
      const parsed = splitSuggestedReplies(answer);
      const bubble = appendMessage('assistant', parsed.text || (final ? '（无回复）' : ''),undefined,message.timestamp ?? null);
      if (thinking && bubble instanceof HTMLElement) {
        const body = ensureThinkingBlock(bubble);
        if (body instanceof HTMLElement) {
          const container = mdContainer(body);
          container._mdText = thinking;
          container.innerHTML = renderLlmMarkdown(thinking);
          enhanceOperationResultControls(container);
        }
        collapseThinking(bubble);
      }
      suggestionCandidate = final && parsed.suggestions.length ? { bubble, suggestions: parsed.suggestions } : null;
      answer = '';
      thinking = '';
      rendered = true;
    };

    for (const item of list) {
      const functionCall = item?.function_call;
      const isFunction = String(item?.role || '') === 'function'
        || (functionCall && typeof functionCall === 'object');
      if (isFunction) {
        flushAssistant();
        const call = {
          id: normalizeFunctionId(item?.function_id || item?.extra?.function_id),
          name: String(functionCall?.name || item?.name || item?.phase || 'function_call'),
          arguments: String(functionCall?.arguments || '')
        };
        const card = appendFunctionCallCard(call);
        const result = historyFunctionResult(item);
        if (result.found) finishFunctionCallCard(card, { result: result.value });
        suggestionCandidate = null;
        rendered = true;
      } else if (String(item?.phase || '') === 'think' && item?.content) {
        thinking += String(item.content);
      } else if (String(item?.phase || '') === 'answer' && item?.content) {
        answer += String(item.content);
      }
    }
    flushAssistant({ final: true });
    if (!rendered) {
      const parsed = splitSuggestedReplies(String(message?.content || ''));
      const bubble = appendMessage('assistant', parsed.text || '（无回复）',undefined,message.timestamp ?? null);
      suggestionCandidate = parsed.suggestions.length ? { bubble, suggestions: parsed.suggestions } : null;
    }
    return suggestionCandidate;
  }

  function extractResJson(text) {
    const match = /^```res: (sandbox|app|background)\n([\s\S]*?)```$/.exec(String(text || '').trim());
    return match ? String(match[2] || '').trim() : '';
  }

  function resBlocksFromText(text) {
    const blocks = [];
    const regex = /```res: (sandbox|app|background)\n([\s\S]*?)```/g;
    const source = String(text || '');
    let match;
    while ((match = regex.exec(source))) blocks.push(match[0]);
    return blocks;
  }

  function executionBlocksFromText(text) {
    const blocks = [];
    const regex = /```(sandbox|app|background)[ \t]*\r?\n([\s\S]*?)```/gi;
    const source = String(text || '');
    let match;
    while ((match = regex.exec(source))) blocks.push(match[0]);
    return blocks;
  }

  function assistantHistoryText(message) {
    const content = String(message?.content || '');
    if (executionBlocksFromText(content).length) return content;
    const answer = (Array.isArray(message?.content_list) ? message.content_list : [])
      .filter((item) => String(item?.phase || '') === 'answer')
      .map((item) => String(item?.content || ''))
      .join('');
    return answer || content;
  }

  function appendResCard(text) {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return null;
    const card = createOperationCard();
    const content = card.querySelector('.llm-chat-op-result');
    content.textContent = extractResJson(text);
    completeOperationCard(card);
    messages.appendChild(card);
    maybeAutoScrollMessages(messages);
    return card;
  }

  function parseExecutionBlock(block) {
    const match = /^```(sandbox|app|background)[ \t]*\r?\n([\s\S]*?)```$/i.exec(String(block || '').trim());
    return match ? { mode: match[1].toLowerCase(), code: String(match[2] || '').trim() } : null;
  }

  function hideHistoryExecuteButton() {
    el(MESSAGES_ID)?.querySelectorAll('.llm-chat-execute-btn').forEach((btn) => btn.remove());
  }

  // 历史最后一条为操作调用消息时，执行该代码并把结果作为下一条请求发回千问。
  function appendHistoryExecuteButton(blocks) {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement) || !Array.isArray(blocks) || !blocks.length) return;
    hideHistoryExecuteButton();
    const parsed = parseExecutionBlock(blocks.at(-1));
    if (!parsed?.code) return;
    const button = global.BjtuCodeExecutionUI.createExecuteButton({...parsed,confirmation:false,className:'btn llm-chat-execute-btn',onExecute:async () => {
      if (busy) return;
      hideHistoryExecuteButton();
      setBusy(true);
      setStatus('操作中…');
      const card = appendOperationCard({ name: `code.${parsed.mode}`, mode: parsed.mode, code: parsed.code });
      const outcome = await global.BjtuCodeExecutionUI.execute({...parsed,runtime:global,remember:false});
      updateOperationResult(card, outcome);
      const resultText = formatOutcomeText(outcome);
      startStream({
        text: `\`\`\`res: ${parsed.mode}\n${resultText}\n\`\`\``,
        showUserBubble: false
      });
    }});
    messages.appendChild(button);
    maybeAutoScrollMessages(messages);
  }

  // 历史最后一条为函数调用操作时，追加「执行」按钮（重新发送上一条用户消息以触发同样的操作）。
  function appendHistoryFunctionCallButton() {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return;
    hideHistoryExecuteButton();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn llm-chat-execute-btn';
    button.textContent = '执行';
    button.addEventListener('click', async () => {
      hideHistoryExecuteButton();
      // 查找最后一条用户消息并重新发送
      const userMessages = Array.from(messages.querySelectorAll('.llm-chat-msg-user'));
      const lastUserMsg = userMessages.length ? userMessages[userMessages.length - 1] : null;
      const text = lastUserMsg?.querySelector('.llm-chat-msg-text')?.textContent?.trim() || '';
      if (!text) return;
      const input = el('llm-chat-input');
      if (input instanceof HTMLTextAreaElement) {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const form = el('llm-chat-input-form');
      if (form instanceof HTMLFormElement) form.requestSubmit();
    });
    messages.appendChild(button);
    maybeAutoScrollMessages(messages);
  }

  function isOperationCallMessage(node) {
    if (!(node instanceof HTMLElement)) return false;
    if (node.matches('.llm-chat-op')) return true;
    if (!node.matches('.llm-chat-msg-row.assistant')) return false;
    return [...node.querySelectorAll('.bjtu-md-codeblock-wrap[data-language]')].some((block) =>
      ['app', 'background', 'sandbox'].includes(String(block.dataset.language || '').toLowerCase())
    );
  }

  function createOperationHistory(nodes) {
    if (!Array.isArray(nodes) || !nodes.length) return null;
    const details = document.createElement('details');
    details.className = 'llm-chat-operation-history';
    const summary = document.createElement('summary');
    const collapsedLabel = document.createElement('span');
    collapsedLabel.className = 'llm-chat-operation-history-collapsed-label';
    collapsedLabel.textContent = '展开操作调用与结果';
    const expandedLabel = document.createElement('span');
    expandedLabel.className = 'llm-chat-operation-history-expanded-label';
    expandedLabel.textContent = '收起操作调用与结果';
    summary.append(collapsedLabel, expandedLabel);
    const content = document.createElement('div');
    content.className = 'llm-chat-operation-history-content';
    content.append(...nodes);
    details.append(summary, content);
    return details;
  }

  function collapseOperationSegment(nodes) {
    const finalReply = [...nodes].reverse().find((node) => node.matches?.('.llm-chat-msg-row.assistant'));
    if (!(finalReply instanceof HTMLElement) || isOperationCallMessage(finalReply)) return;
    const beforeFinalReply = nodes.slice(0, nodes.indexOf(finalReply));
    const firstOperation=beforeFinalReply.findIndex(isOperationCallMessage);
    if (firstOperation<0) return;
    const collapsible = beforeFinalReply.slice(firstOperation).filter((node) =>
      node.matches?.('.llm-chat-op, .llm-chat-msg-row.assistant')
    );
    if (!collapsible.length) return;
    const details = createOperationHistory(collapsible);
    if (details) finalReply.before(details);
  }

  function collapseRenderedOperationTurns(messages = el(MESSAGES_ID)) {
    if (!(messages instanceof HTMLElement)) return;
    const children = [...messages.children];
    let segmentStart = 0;
    for (let index = 0; index <= children.length; index += 1) {
      // Proactive greetings are independent messages, not another reply in the
      // preceding operation turn. Previously folded turns are boundaries too.
      const atBoundary = index === children.length || children[index]?.matches?.('.llm-chat-msg-row.user, .llm-chat-operation-history, [data-proactive-id]');
      if (!atBoundary) continue;
      if (index > segmentStart) collapseOperationSegment(children.slice(segmentStart, index));
      segmentStart = index+1;
    }
  }

  function appendProactiveMessage(message, { renderSuggestions = true } = {}){
    const container=el(MESSAGES_ID);if(!container)return;
    if([...container.querySelectorAll('[data-proactive-id]')].some(node=>node.dataset.proactiveId===message.id))return;
    const parsed=splitSuggestedReplies(message.content);
    const bubble=appendMessage('assistant',parsed.text,'',message.timestamp);
    bubble.dataset.proactiveId=message.id;
    bubble.dataset.contextIncluded=String(message.contextIncluded===true);
    messageDisplayNode(bubble).dataset.proactiveId=message.id;
    const candidate=parsed.suggestions.length?{bubble,suggestions:parsed.suggestions}:null;
    if(renderSuggestions){
      if(message.contextIncluded)clearSuggestedReplies();
      if(candidate)renderSuggestedReplies(candidate.bubble,candidate.suggestions);
    }
    return candidate;
  }
  function renderHistory(messages, { pendingResponseId = '' } = {}) {
    const messagesEl = el(MESSAGES_ID);
    if (!(messagesEl instanceof HTMLElement)) return;
    stopLlmReading();
    closeLlmReadRatePopover();
    messagesEl.replaceChildren();
    const list = Array.isArray(messages) ? messages : [];
    composerHiddenContext=list.filter(message=>!message.proactive && (message.role==='system' || String(message.content || '').includes('你是「BJTU 课程助手」的智能代理'))).map(message=>String(message.content));
    let lastAssistantResponseId = '';
    let suggestionCandidate = null;
    let lastExecutionBlocks = null;
    let lastHasFunctionCalls = false;
    for (const message of list) {
      if(message.proactive){
        const candidate=appendProactiveMessage(message,{renderSuggestions:false});
        if(message.contextIncluded){
          suggestionCandidate=candidate;
          lastAssistantResponseId=String(message.id||lastAssistantResponseId);
        }
        continue;
      }
      const role = String(message?.role || '');
      if (role === 'user') {
        suggestionCandidate = null;
        const content = String(message?.content || '');
        if (content.includes('你是「BJTU 课程助手」的智能代理')) continue;
        const blocks = resBlocksFromText(content);
        lastExecutionBlocks = null;
        lastHasFunctionCalls = false;
        if (blocks.length) {
          for (const block of blocks) appendResCard(block);
        } else {
          appendMessage('user', extractUserQuestion(content), String(message?.parentId || message?.parent_id || lastAssistantResponseId),message.timestamp ?? null);
        }
      } else if (role === 'assistant') {
        const assistantResponseId = String(message?.response_id || message?.id || '');
        if (assistantResponseId === String(pendingResponseId || '') && message?.content_list === null) {
          suggestionCandidate = null;
          lastExecutionBlocks = null;
          lastHasFunctionCalls = false;
          lastAssistantResponseId = assistantResponseId || lastAssistantResponseId;
          continue;
        }
        suggestionCandidate = renderAssistantHistoryMessage(message);
        const historyText = assistantHistoryText(message);
        const parsedSuggestions = splitSuggestedReplies(historyText);
        const blocks = executionBlocksFromText(parsedSuggestions.text);
        lastExecutionBlocks = blocks.length ? blocks : null;
        const contentList = Array.isArray(message?.content_list) ? message.content_list : [];
        lastHasFunctionCalls = !parsedSuggestions.found && contentList.some((item) => {
          const fc = item?.function_call;
          return String(item?.role || '') === 'function' || (fc && typeof fc === 'object');
        });
        lastAssistantResponseId = String(message?.response_id || message?.id || lastAssistantResponseId);
      }
    }
    if (suggestionCandidate) {
      renderSuggestedReplies(suggestionCandidate.bubble, suggestionCandidate.suggestions);
    }
    if (lastExecutionBlocks) {
      appendHistoryExecuteButton(lastExecutionBlocks);
    } else if (lastHasFunctionCalls) {
      appendHistoryFunctionCallButton();
    }
    collapseRenderedOperationTurns(messagesEl);
    sessionParentId = lastAssistantResponseId;
    scrollMessagesToBottom(messagesEl, { force: true });
    if(CHATROOM_VIEW)global.BjtuLlmComposer.scheduleContextUpdate();
  }

  // 历史记录渲染完成后滚动到最后一条消息（Markdown 可能异步渲染，多拍几次确保到位）
  function getMessagesScrollContainer(container) {
    const scroller = el(MESSAGES_SCROLL_ID);
    if (scroller instanceof HTMLElement) return scroller;
    return container instanceof HTMLElement ? container : null;
  }

  function isMessagesAtBottom(container) {
    container = getMessagesScrollContainer(container);
    return container instanceof HTMLElement
      && container.scrollHeight - container.scrollTop - container.clientHeight <= 3;
  }

  function updateScrollBottomButton(container) {
    container = getMessagesScrollContainer(container);
    const button = el(SCROLL_BOTTOM_ID);
    if (button instanceof HTMLButtonElement) button.hidden = autoScrollEnabled || isMessagesAtBottom(container);
    syncLlmReadFollowJump();
  }

  function scrollMessagesToBottom(container, { force = false, settle = true } = {}) {
    container = getMessagesScrollContainer(container);
    if (!(container instanceof HTMLElement)) return;
    if (!force && !autoScrollEnabled) {
      updateScrollBottomButton(container);
      return;
    }
    if (force) autoScrollEnabled = true;
    const scroll = () => {
      if (!autoScrollEnabled) return;
      container.scrollTop = container.scrollHeight;
      lastMessagesScrollTop = container.scrollTop;
      updateScrollBottomButton(container);
    };
    scroll();
    if (settle) {
      requestAnimationFrame(scroll);
      setTimeout(scroll, 60);
      setTimeout(scroll, 180);
    }
  }

  function maybeAutoScrollMessages(container) {
    scrollMessagesToBottom(container, { settle: false });
    if(CHATROOM_VIEW)global.BjtuLlmComposer.scheduleContextUpdate();
  }

  const HISTORY_LOADING_ID = 'llm-chat-history-loading';

  function resumePendingHistory(responseId) {
    const targetResponseId = String(responseId || '');
    const targetChatId = String(sessionChatId || '');
    if (!targetResponseId || !targetChatId) return Promise.resolve();
    if (historyResumePromise && historyResumeResponseId === targetResponseId) return historyResumePromise;
    historyResumeResponseId = targetResponseId;
    const messages = el(MESSAGES_ID);
    const resumeAnchor = messages instanceof HTMLElement ? messages.lastElementChild : null;
    const functionCallCards = new Map();
    let resumePort = null;
    let settled = false;

    const resetRendering = () => {
      if (messages instanceof HTMLElement && resumeAnchor instanceof HTMLElement && resumeAnchor.isConnected) {
        let node = resumeAnchor.nextSibling;
        while (node) {
          const next = node.nextSibling;
          node.remove();
          node = next;
        }
      }
      functionCallCards.clear();
      activeBubble = null;
      inThinking = false;
      const bubble = ensureAssistantBubble();
      placeCursor(bubble, false);
      maybeAutoScrollMessages(messages);
    };
    const renderStreamEvent = createCompletionStreamRenderer({ resetRendering, functionCallCards });

    setBusy(true);
    setStatus('回复中…');
    resetRendering();
    historyResumePromise = new Promise((resolve) => {
      const finish = ({ response = null, error = '', stopped = false } = {}) => {
        if (settled) return;
        settled = true;
        if (sessionChatId === targetChatId && historyResumeResponseId === targetResponseId) {
          if (response?.ended === true && Array.isArray(response.messages)) {
            renderHistory(response.messages);
          } else {
            if (inThinking) {
              collapseThinking(activeBubble);
              inThinking = false;
            }
            if (!error && !stopped && activeBubble instanceof HTMLElement && !mdRawText(activeBubble)
              && !activeBubble.querySelector(':scope > .llm-chat-thinking')) {
              appendAssistantText(activeBubble, '（无回复）');
            }
            removeCursor(activeBubble);
            finalizeAssistantSuggestions(activeBubble);
            if (error) appendMessage('error', `历史回复恢复失败：${error}`);
            if (stopped) appendMessage('error', '生成中止');
          }
          activeBubble = null;
          sessionParentId = targetResponseId;
          setBusy(false);
          setStatus(error || stopped ? '已登录' : '已生成完毕', 'ok');
        }
        try { resumePort?.disconnect(); } catch {}
        if (port === resumePort) port = null;
        resolve();
      };

      resumePort = chrome.runtime.connect({ name: 'bjtu-llm-history-resume' });
      port = resumePort;
      resumePort.onMessage.addListener((message) => {
        if (renderStreamEvent(message)) return;
        if (message?.type === 'historyResumeDone') {
          finish({ response: message });
        } else if (message?.type === 'historyResumeStopped') {
          finish({ stopped: true });
        } else if (message?.type === 'historyResumeError') {
          finish({ error: String(message?.message || '未知错误') });
        }
      });
      resumePort.onDisconnect.addListener(() => {
        if (!settled) finish({ error: String(chrome.runtime.lastError?.message || '恢复连接已断开') });
      });
      resumePort.postMessage({ type: 'resume', chatId: targetChatId, responseId: targetResponseId });
    }).finally(() => {
      if (historyResumeResponseId === targetResponseId) {
        historyResumeResponseId = '';
        historyResumePromise = null;
      }
    });
    return historyResumePromise;
  }

  async function loadHistoryOnce() {
    if (!sessionChatId) return;
    const targetChatId = String(sessionChatId);
    const loadingEl = el(HISTORY_LOADING_ID);
    if (loadingEl instanceof HTMLElement) loadingEl.hidden = false;
    try {
      const response = await send('LLM_GET_CHAT_HISTORY', { chatId: targetChatId });
      if (sessionChatId !== targetChatId) return;
      if (response?.ok && Array.isArray(response.messages)) {
        historyNeedsInitialScroll = true;
        const pendingResponseId = String(response?.pendingResponseId || '');
        renderHistory(response.messages, { pendingResponseId });
        if (pendingResponseId) void resumePendingHistory(pendingResponseId);
      } else if (response?.code === 'CHAT_NOT_FOUND') {
        // 原会话已被用户删除：清空会话并重新触发开场，
        // 由 maybeSendOpening/sendOpening 自动新建会话并发送系统提示词。
        sessionChatId = '';
        syncChatIdInput();
        sessionParentId = '';
        nextReplyFresh = false;
        pendingEditParentId = '';
        pendingEdit = false;
        openingStarted = false;
        openingCompleted = false;
        syncSendButton();
        const stored = await chrome.storage.local.get(['llmLastChatId']).catch(() => ({}));
        if (String(stored?.llmLastChatId || '') === targetChatId) {
          await chrome.storage.local.remove(['llmLastChatId', 'llmOpeningPendingChatId']).catch(() => { });
        }
      }
    } finally {
      if (loadingEl instanceof HTMLElement) loadingEl.hidden = true;
      const messagesEl = el(MESSAGES_ID);
      scrollMessagesToBottom(messagesEl, { force: true });
      if (messagesEl instanceof HTMLElement && messagesEl.clientHeight > 0) historyNeedsInitialScroll = false;
    }
  }

  function loadHistory() {
    if (!sessionChatId) return Promise.resolve();
    if (historyLoadPromise) return historyLoadPromise;
    historyLoadPromise = loadHistoryOnce().finally(() => {
      historyLoadPromise = null;
    });
    return historyLoadPromise;
  }

  function restoreHistoryAfterLogin() {
    if (!chatStateLoaded || !historyReloadAfterLogin) return Promise.resolve();
    historyReloadAfterLogin = false;
    return (sessionChatId ? loadHistory() : Promise.resolve()).finally(() => {
      maybeSendOpening();
    });
  }

  function send(type, payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        const error = chrome?.runtime?.lastError;
        resolve(error ? { ok: false, message: String(error.message || '通信失败') } : (response || {}));
      });
    });
  }

  function reportWafRetryResult(success) {
    const flowId = String(activeWafFlowId || '');
    if (!flowId) return;
    const reportedRetryAction = pendingWafRetryAction;
    activeWafFlowId = '';
    if (success) {
      pendingWafRetryAction = null;
      pendingWafRetryButton = null;
    }
    wafAutoRetryInProgress = false;
    void send('QWEN_WAF_RETRY_RESULT', { flowId, success: success === true }).then((response) => {
      if (response?.completed === true) {
        if (activeWafFlowId === flowId) activeWafFlowId = '';
        if (pendingWafRetryAction === reportedRetryAction) pendingWafRetryAction = null;
      }
    });
  }

  function openWafVerificationPage(validationUrl = '') {
    void send('QWEN_OPEN_LOGIN', { auth: false, validationUrl: String(validationUrl || '') }).then((response) => {
      if (response?.ok === true && response?.flowId) {
        const flowId = String(response.flowId);
        if (cancelledWafFlowIds.delete(flowId)) return;
        activeWafFlowId = flowId;
      } else if (pendingWafRetryButton instanceof HTMLButtonElement) {
        pendingWafRetryButton.disabled = false;
        pendingWafRetryButton.title = '无法打开校验窗口，可手动重试';
      }
    });
  }

  function setStatus(text, state = '') {
    const statusEl = el(STATUS_ID);
    if (statusEl instanceof HTMLElement) {
      statusEl.textContent = text;
      statusEl.className = `llm-chat-status ${state}`;
    }
  }

  function initOperationsPopover() {
    const wrap = document.querySelector('.llm-chat-ops-toggle-wrap');
    const popover = el('llm-chat-ops-popover');
    if (!(wrap instanceof HTMLElement) || !(popover instanceof HTMLElement)) return;
    const toggle = el('llm-chat-ops-toggle');
    if (popover.parentElement !== document.body) {
      document.body.appendChild(popover);
    }
    let closeTimer = null;
    const clearCloseTimer = () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    };
    const positionPopover = () => {
      if (popover.hidden) return;
      const btnRect = toggle.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const viewportGap = 8;
      popover.style.visibility = 'hidden';
      popover.style.top = 'auto';
      popover.style.left = 'auto';
      popover.style.right = 'auto';
      popover.style.bottom = '0px';
      const pw = popover.offsetWidth;
      const ph = popover.offsetHeight || 0;
      const roomToLeft = Math.max(0, btnRect.right - viewportGap);
      // 默认从按钮右上角向左展开；仅左侧确实放不下时才改为向右展开。
      const expandRight = pw > roomToLeft;
      const preferredLeft = expandRight ? btnRect.left : btnRect.right - pw;
      const left = Math.min(
        Math.max(viewportGap, preferredLeft),
        Math.max(viewportGap, vw - viewportGap - pw)
      );
      popover.style.left = `${left}px`;
      if (ph <= btnRect.top) {
        popover.style.bottom = `${vh - btnRect.top}px`;
        popover.style.top = 'auto';
      } else {
        popover.style.top = `${btnRect.bottom}px`;
        popover.style.bottom = 'auto';
      }
      popover.style.visibility = '';
    };
    const open = () => {
      clearCloseTimer();
      popover.hidden = false;
      positionPopover();
      void global.BjtuApiOperationsUi.refresh({ showLoading: true }).then(() => {
        positionPopover();
      });
    };
    const close = () => {
      clearCloseTimer();
      popover.hidden = true;
    };
    const scheduleClose = () => {
      clearCloseTimer();
      closeTimer = setTimeout(close, 140);
    };
    wrap.addEventListener('mouseenter', open);
    wrap.addEventListener('mouseleave', scheduleClose);
    popover.addEventListener('mouseenter', clearCloseTimer);
    popover.addEventListener('mouseleave', scheduleClose);
    if (toggle instanceof HTMLButtonElement) {
      toggle.addEventListener('click', () => {
        if (popover.hidden) open();
        else close();
      });
    }
    window.addEventListener('resize', () => positionPopover());
    document.addEventListener('bjtuApiOperationsRefreshed', positionPopover);
  }

  function syncSendButton() {
    const button = el(SEND_ID);
    const ready = !busy && chatStateLoaded && openingCompleted && lastKnownEnabled && lastKnownLoggedIn
      && !!(el(INPUT_ID)?.value.trim() || (CHATROOM_VIEW && global.BjtuLlmComposer.files().length));
    if (button) button.disabled = !ready;
    return ready;
  }

  function setBusy(value) {
    busy = value === true;
    syncChatIdInput();
    const sendBtn = el(SEND_ID);
    const input = el(INPUT_ID);
    const stopBtn = el(STOP_ID);
    if (sendBtn instanceof HTMLButtonElement) sendBtn.hidden = busy;
    syncSendButton();
    if (stopBtn instanceof HTMLButtonElement) stopBtn.hidden = !busy;
    const messages = el(MESSAGES_ID);
    if (messages instanceof HTMLElement) {
      messages.classList.toggle('llm-chat-generating', busy);
      messages.querySelectorAll('.llm-chat-suggestion-btn').forEach((button) => {
        if (button instanceof HTMLButtonElement) button.disabled = busy;
      });
    }
    if (!busy && pendingSharedChatUpdate) {
      const pending = pendingSharedChatUpdate;
      pendingSharedChatUpdate = null;
      queueMicrotask(() => adoptSharedChatId(pending.chatId, { reload: pending.reload }));
    }
  }

  function appendMessage(role, text, parentId, timestamp=Date.now()) {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return;
    const str = String(text || '');
    let bubble;
    let anchor;
    if (role === 'user') {
      const row = document.createElement('div');
      row.className = 'llm-chat-msg-row user';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'llm-chat-edit-btn';
      editBtn.textContent = '编辑';
      editBtn.title = '编辑此消息（发送时将以此消息为基准续接）';
      editBtn.addEventListener('click', () => {
        pendingEditParentId = String(parentId || '');
        pendingEdit = true;
        const container = row.parentElement;
        if (container instanceof HTMLElement) {
          while (row.nextSibling) row.nextSibling.remove();
          row.remove();
        }
        const input = el(INPUT_ID);
        if (input instanceof HTMLTextAreaElement) {
          input.value = str;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          void setEmbeddedPanelOpen(true, { focusInput: true });
        }
      });
      row.appendChild(editBtn);
      bubble = document.createElement('div');
      bubble.className = 'llm-chat-msg user';
      row.appendChild(bubble);
      anchor = row;
    } else if (role === 'assistant') {
      const row = document.createElement('div');
      row.className = 'llm-chat-msg-row assistant';
      bubble = document.createElement('div');
      bubble.className = 'llm-chat-msg assistant';
      const actions = document.createElement('div');
      actions.className = 'llm-chat-msg-actions';
      actions.append(
        createLlmReadButton(bubble),
        createCopyButton(() => mdRawText(bubble), 'bjtu-message-copy-btn llm-chat-assistant-copy-btn')
      );
      row.append(bubble, actions);
      anchor = row;
    } else {
      bubble = document.createElement('div');
      bubble.className = `llm-chat-msg ${role}`;
      anchor = bubble;
    }
    if(CHATROOM_VIEW && ['user','assistant'].includes(role)){
      bubble.classList.add('message');if(role==='user')bubble.classList.add('mine');
      const header=document.createElement('div');header.className='muted message-author';
      const name=document.createElement('strong');name.className='message-author-name';name.dataset.llmAuthor=role;
      name.textContent=chatroomNames[role];name.tabIndex=0;name.setAttribute('role','button');name.title=role==='user'?'修改昵称':'修改 AI 助手备注';
      const edit=()=>global.parent.postMessage({type:'BJTU_LLM_EDIT_NAME',role},global.location.origin);
      name.addEventListener('click',edit);name.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();edit();}});
      header.append(name);
      if(timestamp!=null){const time=document.createElement('span');global.BjtuDateTime.set(time,timestamp);header.append(document.createTextNode(' · '),time);}
      bubble.prepend(header);
    }
    if (role === 'error') {
      bubble.textContent = str;
    } else {
      const container = mdContainer(bubble);
      if(CHATROOM_VIEW)container.classList.add('message-text');
      container._mdText = str;
      container.innerHTML = renderLlmMarkdown(str);
      enhanceOperationResultControls(container);
    }
    bubble.classList.toggle('llm-chat-empty-reply', role === 'assistant' && str.trim() === '（无回复）');
    messages.appendChild(anchor);
    if(CHATROOM_VIEW&&['user','assistant'].includes(role))requestAnimationFrame(()=>global.BjtuMessageCollapse?.setup(mdContainer(bubble)));
    maybeAutoScrollMessages(messages);
    return bubble;
  }

  function removeMessageBubble(bubble) {
    if (!(bubble instanceof HTMLElement)) return;
    if (llmReader.active && (bubble === llmReader.bubble || bubble.contains(llmReader.bubble))) stopLlmReading();
    const row = bubble.closest('.llm-chat-msg-row.assistant');
    if (row instanceof HTMLElement) row.remove();
    else bubble.remove();
  }

  function messageDisplayNode(bubble) {
    if (!(bubble instanceof HTMLElement)) return null;
    return bubble.closest('.llm-chat-msg-row') || bubble;
  }

  function placeMessageAfter(bubble, anchor) {
    const node = messageDisplayNode(bubble);
    if (!(node instanceof HTMLElement) || !(anchor instanceof HTMLElement)
      || !anchor.isConnected || node === anchor) return node;
    anchor.after(node);
    return node;
  }

  function latestRetryDisplayAnchor() {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return null;
    const candidates = messages.querySelectorAll('.llm-chat-msg-row.user, .llm-chat-op, .llm-chat-msg-row.assistant');
    return candidates.length ? candidates[candidates.length - 1] : null;
  }

  function cursorHost(bubble) {
    let host = mdContainer(bubble);
    while (true) {
      // The last element can precede ordinary text. Only descend into blocks,
      // never into inline code, links, emphasis, images or rendered math.
      let tail = host.lastChild;
      while (tail && (tail instanceof HTMLBRElement || tail.nodeType === Node.COMMENT_NODE
        || (tail.nodeType === Node.TEXT_NODE && !tail.data.trim()))) {
        tail = tail.previousSibling;
      }
      if (!(tail instanceof HTMLElement)) return host;
      if (tail.matches('.bjtu-md-codeblock-wrap, pre')) {
        return tail.querySelector('pre > code, :scope > code') || tail;
      }
      if (!tail.matches('p, h1, h2, h3, h4, h5, h6, blockquote, ul, ol, li, table, thead, tbody, tfoot, tr, th, td')) return host;
      host = tail;
    }
  }

  function ensureCursor(bubble) {
    if (!(bubble instanceof HTMLElement)) return;
    const host = cursorHost(bubble);
    if (!host.querySelector(':scope > .llm-chat-cursor')) {
      const cursor = document.createElement('span');
      cursor.className = 'llm-chat-cursor';
      let insertionPoint = null;
      let tail = host.lastChild;
      while (tail) {
        if (tail instanceof HTMLBRElement) {
          insertionPoint = tail;
          tail = tail.previousSibling;
          continue;
        }
        if (tail.nodeType === Node.TEXT_NODE) {
          const trailingNewlines = /[\r\n]+$/.exec(tail.data || '');
          if (!trailingNewlines) break;
          const splitAt = trailingNewlines.index;
          if (splitAt > 0) {
            insertionPoint = tail.splitText(splitAt);
            break;
          }
          insertionPoint = tail;
          tail = tail.previousSibling;
          continue;
        }
        break;
      }
      if (insertionPoint) host.insertBefore(cursor, insertionPoint);
      else host.appendChild(cursor);
    }
  }

  function removeCursor(bubble) {
    if (!(bubble instanceof HTMLElement)) return;
    bubble.querySelectorAll('.llm-chat-cursor').forEach((node) => node.remove());
    const messages = el(MESSAGES_ID);
    if (messages instanceof HTMLElement) {
      messages.querySelectorAll(':scope > .llm-chat-suggestions').forEach((container) => {
        if (container._llmSuggestionBubble === bubble) {
          container.querySelectorAll('.llm-chat-cursor').forEach((node) => node.remove());
        }
      });
    }
  }

  function placeSuggestionCursor(bubble) {
    const parsed = splitSuggestedReplies(mdRawText(bubble), { allowIncomplete: true });
    if (!parsed.found) return false;
    const container = renderSuggestedReplies(bubble, parsed.suggestions);
    if (!(container instanceof HTMLElement)) return false;
    const cursor = document.createElement('span');
    cursor.className = 'llm-chat-cursor';
    if (parsed.cursorPlacement === 'button') {
      const buttons = container.querySelectorAll(':scope > .llm-chat-suggestion-btn');
      const button = buttons.length ? buttons[buttons.length - 1] : null;
      if (button instanceof HTMLButtonElement) {
        button.appendChild(cursor);
        return true;
      }
    }
    container.appendChild(cursor);
    return true;
  }

  function collapseThinking(bubble) {
    if (!(bubble instanceof HTMLElement)) return;
    const details = bubble.querySelector(':scope > .llm-chat-thinking');
    if (details instanceof HTMLDetailsElement) details.open = false;
  }

  function placeCursor(bubble, inThinkingFlag) {
    if (!(bubble instanceof HTMLElement)) return;
    removeCursor(bubble);
    if (inThinkingFlag) {
      const details = bubble.querySelector(':scope > .llm-chat-thinking');
      const body = details instanceof HTMLElement ? details.querySelector('.llm-chat-thinking-body') : null;
      if (body instanceof HTMLElement) {
        ensureCursor(body);
      } else {
        ensureCursor(bubble);
      }
    } else {
      if (!placeSuggestionCursor(bubble)) ensureCursor(bubble);
    }
  }

  function appendOperationCard(operation) {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return;
    const card = createOperationCard('操作结果', true);
    card._execution = { mode: String(operation?.mode || ''), code: String(operation?.code || '') };
    messages.appendChild(card);
    maybeAutoScrollMessages(messages);
    return card;
  }

  function appendFunctionCallCard(call) {
    const messages = el(MESSAGES_ID);
    if (!(messages instanceof HTMLElement)) return null;
    const card = createOperationCard(String(call?.name || 'function_call'));
    card.classList.add('llm-chat-function-call');
    card.dataset.functionId = String(call?.id || '');
    const content = card.querySelector('.llm-chat-op-result');
    content.classList.add('llm-chat-function-body');
    const argumentsEl = document.createElement('div');
    argumentsEl.className = 'llm-chat-function-arguments';
    argumentsEl.textContent = String(call?.arguments || '');
    content.appendChild(argumentsEl);
    messages.appendChild(card);
    maybeAutoScrollMessages(messages);
    return card;
  }

  function updateFunctionCallCard(card, call) {
    if (!(card instanceof HTMLElement)) return;
    const nameText = card.querySelector(':scope > .llm-chat-op-name > span:first-child');
    if (nameText instanceof HTMLElement && call?.name) nameText.textContent = String(call.name);
    const argumentsEl = card.querySelector(':scope > .llm-chat-function-body > .llm-chat-function-arguments');
    if (argumentsEl instanceof HTMLElement) argumentsEl.textContent = String(call?.arguments || '');
    maybeAutoScrollMessages(el(MESSAGES_ID));
  }

  function toolResultText(value) {
    if (typeof value === 'string') return value;
    if (value === undefined) return 'undefined';
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }

  function toolResultImageUrls(value, output = [], seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return output;
    if (seen.has(value)) return output;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((item) => toolResultImageUrls(item, output, seen));
      return output;
    }
    for (const [key, child] of Object.entries(value)) {
      if (['image', 'image_url'].includes(String(key).toLowerCase()) && typeof child === 'string') {
        const url = safeUrlLlm(child, new Set(['https:']));
        if (url && !output.includes(url)) output.push(url);
      } else {
        toolResultImageUrls(child, output, seen);
      }
    }
    return output;
  }

  function renderFunctionToolResult(container, value) {
    container.replaceChildren();
    const text = document.createElement('div');
    text.className = 'llm-chat-function-result-text';
    text.textContent = toolResultText(value);
    container.appendChild(text);
    const imageUrls = toolResultImageUrls(value);
    if (imageUrls.length) {
      const previews = document.createElement('div');
      previews.className = 'llm-chat-function-images';
      for (const url of imageUrls) {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const image = document.createElement('img');
        image.src = url;
        image.alt = '工具生成的图片';
        image.loading = 'lazy';
        link.appendChild(image);
        previews.appendChild(link);
      }
      container.appendChild(previews);
    }
  }

  function finishFunctionCallCard(card, functionResult) {
    if (!(card instanceof HTMLElement)) return;
    const body = card.querySelector(':scope > .llm-chat-function-body');
    if (!(body instanceof HTMLElement)) return;
    body.querySelector(':scope > .llm-chat-function-divider')?.remove();
    body.querySelector(':scope > .llm-chat-function-result')?.remove();
    const divider = document.createElement('hr');
    divider.className = 'llm-chat-function-divider';
    const result = document.createElement('div');
    result.className = 'llm-chat-function-result';
    renderFunctionToolResult(result, functionResult?.result);
    body.append(divider, result);
    completeOperationCard(card);
    maybeAutoScrollMessages(el(MESSAGES_ID));
  }

  function formatOutcomeText(outcome) {
    return global.BjtuCodeExecutionUI.formatOutcome(outcome);
  }

  function rememberExecution(result, execution = {}) {
    const mode = String(execution.mode || result?.name?.replace(/^code\./, '') || '');
    global.BjtuCodeExecutionUI.rememberExecution(result, {mode,code:String(execution.code || ''),runtime:global});
  }

  function updateOperationResult(card, result, { remember = true } = {}) {
    if (!(card instanceof HTMLElement)) return;
    card.querySelector('.llm-chat-op-result')?.classList.remove('llm-chat-op-result-loading');
    global.BjtuCodeExecutionUI.setResult(card, result);
    if (remember) rememberExecution(result, card._execution);
    const messages = el(MESSAGES_ID);
    maybeAutoScrollMessages(messages);
  }

  function showLoginHint(show) {
    const hint = el(LOGIN_HINT_ID);
    if (hint instanceof HTMLElement) hint.hidden = !show;
  }

  async function refreshModels() {
    const select = el(MODEL_ID);
    if (!(select instanceof HTMLSelectElement)) return;
    const status = await send('LLM_GET_STATUS', { checkLogin: false });
    const response = await send('LLM_LIST_MODELS');
    select.replaceChildren();
    if (response?.ok && Array.isArray(response.models) && response.models.length) {
      for (const model of response.models) {
        const option = document.createElement('option');
        option.value = model.id;
        option.textContent = model.name;
        select.appendChild(option);
      }
      const current = String(status?.modelId || '') || String(response.models[0]?.id || '');
      if (current) select.value = current;
      select.disabled = status?.provider === 'local';
    } else {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = response?.ok ? '无可用模型' : '模型加载失败';
      select.appendChild(option);
      select.disabled = true;
    }
    if(CHATROOM_VIEW)void global.BjtuLlmComposer.refresh();
  }

  async function refreshStatus({ checkLogin = false, allowOpening = true } = {}) {
    const status = await send('LLM_GET_STATUS', { checkLogin: checkLogin === true });
    lastKnownLoggedIn = status?.loggedIn === true;
    lastKnownEnabled = STANDALONE_CHAT || status?.enabled !== false;
    if (status?.provider === 'local') {
      const state = await global.BjtuLlmLocalModel.availability().catch(error => String(error.message));
      lastKnownLoggedIn = state === 'available';
      status.loggedIn = lastKnownLoggedIn;
      setStatus(state === 'available' ? '本地模型已就绪' : ({downloadable:'请先在选项中准备本地模型',downloading:'本地模型正在下载',unavailable:'本地模型不可用'})[state] || state,state === 'available' ? 'ok' : 'error');
      showLoginHint(false);
    } else if (status?.provider === 'openai') {
      setStatus(status.apiModel || '请选择 API 模型', status.apiModel ? 'ok' : 'error');
      showLoginHint(false);
    } else if (status?.loggedIn) {
      setStatus('已登录', 'ok');
      showLoginHint(false);
    } else {
      setStatus('未登录', 'error');
      showLoginHint(true);
    }
    const thinking = el(THINKING_ID);
    if (thinking instanceof HTMLInputElement) thinking.checked = status?.thinkingEnabled === true;
    syncSendButton();
    if (thinking instanceof HTMLInputElement) thinking.disabled = status?.provider === 'local';
    const chatIdInput = el('llm-chat-id');
    if (chatIdInput instanceof HTMLInputElement) chatIdInput.disabled = status?.provider !== 'qwen';
    if (allowOpening) maybeSendOpening();
    return status;
  }

  function ensureAssistantBubble() {
    const messages = el(MESSAGES_ID);
    if (!activeBubble && messages instanceof HTMLElement) {
      activeBubble = appendMessage('assistant', '');
    }
    return activeBubble;
  }

  function appendAssistantText(bubble, text) {
    if (!text) return;
    if (llmReader.active && llmReader.bubble === bubble) stopLlmReading();
    const container = mdContainer(bubble);
    container._mdText = String(container._mdText || '') + String(text);
    const parsed = splitSuggestedReplies(container._mdText, { allowIncomplete: true });
    container.innerHTML = renderLlmMarkdown(parsed.text);
    bubble?.classList?.toggle('llm-chat-empty-reply', String(parsed.text || '').trim() === '（无回复）');
    enhanceOperationResultControls(container);
    if (parsed.found) renderSuggestedReplies(bubble, parsed.suggestions);
    else if (container._llmHadSuggestions) {
      const suggestions = messageDisplayNode(bubble)?.nextElementSibling;
      if (suggestions?._llmSuggestionBubble === bubble) suggestions.remove();
    }
    container._llmHadSuggestions = parsed.found;
  }

  function ensureThinkingBlock(bubble) {
    let details = bubble.querySelector(':scope > .llm-chat-thinking');
    if (!(details instanceof HTMLElement)) {
      details = document.createElement('details');
      details.className = 'llm-chat-thinking';
      const summary = document.createElement('summary');
      summary.textContent = '思考过程';
      const body = document.createElement('div');
      body.className = 'llm-chat-thinking-body';
      details.append(summary, body);
    }
    if (bubble.firstElementChild !== details) bubble.prepend(details);
    return details.querySelector('.llm-chat-thinking-body');
  }

  let pendingAskId = null;
  let pendingAskMode = '';
  let pendingAskFromLocalBridge = false;
  let pendingLocalBridgeApprovalResponse = null;

  function updateAskContinueLabel() {
    const count = el('llm-chat-ask-count');
    const button = el('llm-chat-ask-continue');
    if (button instanceof HTMLButtonElement) {
      if (pendingAskMode === 'operation-permission') {
        button.textContent = '允许一次';
        return;
      }
      const value = count instanceof HTMLInputElement ? parseInt(count.value, 10) : 0;
      button.textContent = `继续 ${value > 0 ? value : 1} 次`;
    }
  }

  function showAsk(message) {
    pendingAskId = String(message?.id || '');
    pendingAskMode = String(message?.mode || '');
    pendingAskFromLocalBridge = message?.localBridge === true;
    const container = el('llm-chat-ask');
    const text = el('llm-chat-ask-text');
    const count = el('llm-chat-ask-count');
    const always = el('llm-chat-ask-always');
    const sessionAlways = el('llm-chat-ask-session');
    const operationsAlways = el('llm-chat-ask-operations');
    const stop = el('llm-chat-ask-stop');
    if (container instanceof HTMLElement) {
      if (text instanceof HTMLElement) {
        text.textContent = pendingAskMode === 'operation-permission'
          ? '是否允许执行此操作？'
          : (message?.message || '操作调用次数过多，是否继续？');
      }
      const value = Number(message?.count) > 0 ? Number(message.count) : 3;
      if (count instanceof HTMLInputElement) {
        count.value = String(value);
        count.hidden = pendingAskMode === 'operation-permission';
      }
      const executionMode = ['app', 'background'].includes(String(message?.executionMode || ''))
        ? String(message.executionMode)
        : 'app';
      const operationNames = Array.isArray(message?.operationNames) ? message.operationNames.map(String).filter(Boolean) : [];
      if (always instanceof HTMLButtonElement) {
        always.hidden = pendingAskFromLocalBridge;
        always.textContent = pendingAskMode === 'operation-permission'
          ? `在此轮对话中始终允许 ${executionMode} 所有操作`
          : '在所有会话中始终允许';
      }
      if (sessionAlways instanceof HTMLButtonElement) {
        sessionAlways.hidden = pendingAskFromLocalBridge || pendingAskMode !== 'operation-permission';
        sessionAlways.textContent = `在本次会话中始终允许 ${executionMode} 所有操作`;
      }
      if (operationsAlways instanceof HTMLButtonElement) {
        operationsAlways.hidden = pendingAskMode !== 'operation-permission' || operationNames.length === 0;
        operationsAlways.textContent = operationNames.length
          ? `在所有会话中始终允许 ${operationNames.map((name) => `\`${name}\``).join(' ')}`
          : '在所有会话中始终允许操作';
      }
      if (stop instanceof HTMLButtonElement) stop.textContent = pendingAskMode === 'operation-permission' ? '拒绝' : '结束本次';
      updateAskContinueLabel();
      container.hidden = false;
    }
  }

  function hideAsk() {
    const container = el('llm-chat-ask');
    if (container instanceof HTMLElement) container.hidden = true;
    pendingAskId = null;
    pendingAskMode = '';
    pendingAskFromLocalBridge = false;
    pendingLocalBridgeApprovalResponse = null;
  }

  function resolveAsk(action) {
    const container = el('llm-chat-ask');
    if (container instanceof HTMLElement) container.hidden = true;
    if (!pendingAskId) return;
    const id = pendingAskId;
    const localBridgeResponse = pendingAskFromLocalBridge ? pendingLocalBridgeApprovalResponse : null;
    pendingAskId = null;
    pendingAskMode = '';
    pendingAskFromLocalBridge = false;
    pendingLocalBridgeApprovalResponse = null;
    const countEl = el('llm-chat-ask-count');
    const count = countEl instanceof HTMLInputElement ? parseInt(countEl.value, 10) : 0;
    if (typeof localBridgeResponse === 'function') {
      localBridgeResponse({
        handled: true,
        decision: action === 'continue' ? 'allow' : (action === 'always-operations' ? 'always' : 'deny')
      });
      return;
    }
    try {
      port?.postMessage({ type: 'askResponse', id, action, count: count > 0 ? count : 1 });
    } catch {
      // 端口可能已断开
    }
  }

  // GET 历史恢复与 POST 新回复使用完全相同的 EventStream 展示规则。
  // 两条链路只各自负责启动、重试与结束，正文/思考/内置工具均在这里渲染。
  function createCompletionStreamRenderer({ resetRendering, functionCallCards }) {
    const closeAnswerAtToolCall = () => {
      clearSuggestedReplies();
      if (inThinking) {
        collapseThinking(activeBubble);
        inThinking = false;
      }
      removeCursor(activeBubble);
      if (activeBubble instanceof HTMLElement
        && !mdRawText(activeBubble)
        && !activeBubble.querySelector(':scope > .llm-chat-thinking')) {
        removeMessageBubble(activeBubble);
      }
      activeBubble = null;
    };

    return (message) => {
      const type = String(message?.type || '');
      if (type === 'streamRestart') {
        resetRendering();
      } else if (type === 'delta') {
        setStatus('回复中…');
        const bubble = ensureAssistantBubble();
        if (bubble) appendAssistantText(bubble, message.text);
        if (inThinking) {
          collapseThinking(bubble);
          inThinking = false;
        }
        placeCursor(bubble, false);
        maybeAutoScrollMessages(el(MESSAGES_ID));
      } else if (type === 'thinking') {
        setStatus('思考中…');
        const bubble = ensureAssistantBubble();
        if (bubble) {
          const existingDetails = bubble.querySelector(':scope > .llm-chat-thinking');
          const body = ensureThinkingBlock(bubble);
          if (body) appendAssistantText(body, message.text);
          const details = bubble.querySelector(':scope > .llm-chat-thinking');
          if (!(existingDetails instanceof HTMLDetailsElement) && details instanceof HTMLDetailsElement) details.open = true;
          inThinking = true;
          placeCursor(bubble, true);
          if (body instanceof HTMLElement) body.scrollTop = body.scrollHeight;
          maybeAutoScrollMessages(el(MESSAGES_ID));
        }
      } else if (type === 'functionCall') {
        setStatus('操作中…');
        const call = message.functionCall || {};
        const key = String(call.id || call.name || 'function_call');
        let card = functionCallCards.get(key);
        if (!(card instanceof HTMLElement) || !card.isConnected) {
          closeAnswerAtToolCall();
          card = appendFunctionCallCard(call);
          if (card instanceof HTMLElement) functionCallCards.set(key, card);
        } else {
          updateFunctionCallCard(card, call);
        }
      } else if (type === 'functionResult') {
        setStatus('操作中…');
        const result = message.functionResult || {};
        const key = String(result.id || result.name || 'function_call');
        let card = functionCallCards.get(key);
        if (!(card instanceof HTMLElement) || !card.isConnected) {
          closeAnswerAtToolCall();
          card = appendFunctionCallCard({ id: result.id, name: result.name, arguments: '' });
          if (card instanceof HTMLElement) functionCallCards.set(key, card);
        }
        finishFunctionCallCard(card, result);
      } else {
        return false;
      }
      return true;
    };
  }

  function startStream({ text, editParent = '', isEditSend = false, showUserBubble = true, attachments = [], systemPrompt = '' }) {
    // A failed stream can still own a port while its Retry button is available.
    // Sending a new message abandons that suspended turn.
    if (!busy && port) {
      const previousPort = port;
      port = null;
      abandonWaitingRetry?.();
      abandonWaitingRetry = null;
      previousPort.disconnect();
    }
    clearSuggestedReplies();
    const wasOpeningStream = openingStarted;
    const requestParentId = wasOpeningStream ? '' : (editParent || sessionParentId);
    lastSendText = text;
    let retryVisibleAnchor = null;
    let requestUserAnchor = null;
    if (showUserBubble) {
      const userBubble = appendMessage('user', text + (attachments.length ? '\n\n' + attachments.map(file=>`📎 ${file.name}`).join('\n') : ''), editParent || sessionParentId);
      requestUserAnchor = messageDisplayNode(userBubble);
      retryVisibleAnchor = requestUserAnchor;
      const input = el(INPUT_ID);
      if (input instanceof HTMLTextAreaElement) input.value = '';
      if(CHATROOM_VIEW)global.BjtuLlmComposer.clear();
    } else {
      retryVisibleAnchor = latestRetryDisplayAnchor();
    }
    hideAsk();
    setBusy(true);
    setStatus('思考中…');
    inThinking = false;
    activeBubble = ensureAssistantBubble();
    placeCursor(activeBubble, false);
    scrollMessagesToBottom(el(MESSAGES_ID), { force: true });
    const lastOperationCard = { card: null };
    const functionCallCards = new Map();
    let retryPrompt = null;
    let streamStartAnchor = retryVisibleAnchor;

    const invalidateWaitingRetry = () => {
      if (!retryPrompt) return;
      retryPrompt.button.disabled = true;
      retryPrompt.button.title = '重试连接已失效，请重新发送消息';
      retryPrompt = null;
    };
    const retryTurn = (errorBubble, button) => {
      if (busy) return false;
      if (button) button.disabled = true;
      removeMessageBubble(errorBubble);
      if (wasOpeningStream) openingStarted = true;
      startStream({ text, editParent: requestParentId, isEditSend: true, showUserBubble: false, attachments, systemPrompt });
      return true;
    };
    const appendRetryButton = (bubble, title = '重新发送刚才的请求') => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'llm-chat-retry-btn';
      button.textContent = '重试';
      button.title = title;
      button.addEventListener('click', () => retryTurn(bubble, button));
      bubble.appendChild(button);
      return button;
    };

    const ensureRequestUserMessageVisible = () => {
      if (!showUserBubble) return requestUserAnchor;
      if (requestUserAnchor instanceof HTMLElement && requestUserAnchor.isConnected) return requestUserAnchor;
      requestUserAnchor = messageDisplayNode(appendMessage('user', text, editParent || sessionParentId));
      retryVisibleAnchor = requestUserAnchor;
      return requestUserAnchor;
    };

    const resetCurrentStreamRendering = () => {
      const messages = el(MESSAGES_ID);
      if (!(messages instanceof HTMLElement)) return;
      const preservedAnchor = streamStartAnchor instanceof HTMLElement && streamStartAnchor.isConnected
        ? streamStartAnchor
        : ensureRequestUserMessageVisible();
      // An absent anchor must never turn a stream retry into "delete all history".
      if (!(preservedAnchor instanceof HTMLElement) || !preservedAnchor.isConnected) return;
      let node = preservedAnchor.nextSibling;
      while (node) {
        const next = node.nextSibling;
        node.remove();
        node = next;
      }
      functionCallCards.clear();
      if (lastOperationCard.card instanceof HTMLElement && !lastOperationCard.card.isConnected) {
        lastOperationCard.card = null;
      }
      activeBubble = null;
      inThinking = false;
      const fresh = ensureAssistantBubble();
      placeCursor(fresh, false);
      setStatus('思考中…');
      maybeAutoScrollMessages(messages);
    };

    const renderStreamEvent = createCompletionStreamRenderer({
      resetRendering: resetCurrentStreamRendering,
      functionCallCards
    });

    const connectPort = () => {
      const chatPort = chrome.runtime.connect({ name: 'bjtu-llm-chat' });
      port = chatPort;
      chatPort.onMessage.addListener((message) => {
        if (port !== chatPort) return;
        if (global.BjtuLlmLocalModel.handlePort(chatPort,message)) return;
        if (renderStreamEvent(message)) return;
        if (message?.type === 'operation') {
          setStatus('操作中…');
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          removeCursor(activeBubble);
          if (activeBubble instanceof HTMLElement && !mdRawText(activeBubble) && !activeBubble.querySelector(':scope > .llm-chat-thinking')) {
            removeMessageBubble(activeBubble);
            activeBubble = null;
          }
          lastOperationCard.card = appendOperationCard(message.operation);
          const messages = el(MESSAGES_ID);
          maybeAutoScrollMessages(messages);
        } else if (message?.type === 'operationResult') {
          setStatus('思考中…');
          updateOperationResult(lastOperationCard.card, message.result);
          if (lastOperationCard.card instanceof HTMLElement) retryVisibleAnchor = lastOperationCard.card;
          streamStartAnchor = retryVisibleAnchor;
          nextReplyFresh = false;
          if (activeBubble instanceof HTMLElement) removeCursor(activeBubble);
          activeBubble = null;
          const fresh = ensureAssistantBubble();
          placeCursor(fresh, false);
          const messages = el(MESSAGES_ID);
          maybeAutoScrollMessages(messages);
        } else if (message?.type === 'firstMessage') {
          setStatus('思考中…');
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          if (activeBubble instanceof HTMLElement) removeCursor(activeBubble);
          activeBubble = null;
          const messages = el(MESSAGES_ID);
          maybeAutoScrollMessages(messages);
        } else if (message?.type === 'done') {
          reportWafRetryResult(true);
          sessionChatId = String(message.chatId || sessionChatId);
          sessionParentId = String(message.responseId || sessionParentId);
          if (openingStarted) {
            openingStarted = false;
            openingCompleted = true;
            void chrome.storage.local.remove('llmOpeningPendingChatId');
          }
          hideAsk();
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          if (message.stoppedByLimit === true) {
            const bubble = ensureAssistantBubble();
            if (bubble instanceof HTMLElement) {
              if (mdRawText(bubble)) appendAssistantText(bubble, '\n\n_（操作调用次数过多，已结束本次。）_');
              else appendAssistantText(bubble, '_（操作调用次数过多，已结束本次。）_');
            }
          } else if (activeBubble instanceof HTMLElement && !mdRawText(activeBubble)) {
            appendAssistantText(activeBubble, '（无回复）');
          }
          removeCursor(activeBubble);
          finalizeAssistantSuggestions(activeBubble);
          activeBubble = null;
          collapseRenderedOperationTurns();
          setBusy(false);
          setStatus('已登录', 'ok');
          chatPort.disconnect();
          if (port === chatPort) port = null;
        } else if (message?.type === 'historyReload') {
          reportWafRetryResult(true);
          hideAsk();
          sessionChatId = String(message?.chatId || sessionChatId || '');
          if (openingStarted) {
            openingStarted = false;
            openingCompleted = true;
            void chrome.storage.local.remove('llmOpeningPendingChatId');
          }
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          removeCursor(activeBubble);
          activeBubble = null;
          setBusy(false);
          setStatus('已生成完毕', 'ok');
          chatPort.disconnect();
          if (port === chatPort) port = null;
          void loadHistoryOnce();
        } else if (message?.type === 'stopped') {
          if (wafAutoRetryInProgress) reportWafRetryResult(false);
          hideAsk();
          const stoppedChatId = String(message?.chatId || '');
          if (stoppedChatId) {
            sessionChatId = stoppedChatId;
            if (openingStarted) void chrome.storage.local.set({ llmOpeningPendingChatId: stoppedChatId });
          }
          if (openingStarted) openingStarted = false;
          sessionParentId = String(message?.responseId || message?.retryParentId || requestParentId || '');
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          removeCursor(activeBubble);
          activeBubble = null;
          if (lastOperationCard.card instanceof HTMLElement
            && lastOperationCard.card.querySelector('.llm-chat-op-result-loading')) {
            updateOperationResult(lastOperationCard.card, {
              ok: false,
              name: 'code',
              code: 'ABORTED',
              error: '生成中止'
            });
          }
          setBusy(false);
          setStatus('已登录', 'ok');
          chatPort.disconnect();
          if (port === chatPort) port = null;
          const stoppedBubble = appendMessage('error', '生成中止');
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'llm-chat-retry-btn';
          retryBtn.textContent = '重试';
          retryBtn.title = '重新发送刚才中止的请求';
          retryBtn.addEventListener('click', () => {
            if (busy) return;
            retryBtn.disabled = true;
            stoppedBubble.remove();
            if (wasOpeningStream) openingStarted = true;
            startStream({
              text: String(message?.retryText || text),
              editParent: String(message?.retryParentId || requestParentId || ''),
              isEditSend: true,
              showUserBubble: false
            });
          }, { once: true });
          stoppedBubble.appendChild(retryBtn);
        } else if (message?.type === 'ask') {
          showAsk(message);
        } else if (message?.type === 'askResolved') {
          if (!message?.id || String(message.id) === pendingAskId) hideAsk();
        } else if (message?.type === 'retryRequest') {
          if (wafAutoRetryInProgress) reportWafRetryResult(false);
          const retryChatId = String(message?.chatId || sessionChatId || '');
          const retryId = String(message?.retryId || '');
          if (retryChatId) {
            sessionChatId = retryChatId;
            if (openingStarted) void chrome.storage.local.set({ llmOpeningPendingChatId: retryChatId });
          }
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          if (message?.afterOperationResult === true) {
            if (!(lastOperationCard.card instanceof HTMLElement) || !lastOperationCard.card.isConnected) {
              lastOperationCard.card = appendOperationCard();
            }
            updateOperationResult(lastOperationCard.card, message.operationResult);
            if (lastOperationCard.card instanceof HTMLElement) retryVisibleAnchor = lastOperationCard.card;
          }
          const retriedBubble = activeBubble instanceof HTMLElement ? activeBubble : null;
          removeCursor(retriedBubble);
          const retriedBubbleHasContent = retriedBubble instanceof HTMLElement
            && (!!mdRawText(retriedBubble) || !!retriedBubble.querySelector(':scope > .llm-chat-thinking'));
          if (retriedBubbleHasContent) {
            retryVisibleAnchor = messageDisplayNode(retriedBubble) || retryVisibleAnchor;
          } else if (retriedBubble instanceof HTMLElement) {
            removeMessageBubble(retriedBubble);
          }
          activeBubble = null;
          const bubble = appendMessage('error', message.message || '请求失败');
          ensureRequestUserMessageVisible();
          placeMessageAfter(bubble, retryVisibleAnchor);
          const isWafError = message.code === 'WAF_PUNISH' || message.code === 'WAF_BUSY' || message.code === 'WAF_CHALLENGE';
          const waitsForWafWindow = isWafError && !!String(message.validationUrl || '');
          if (isWafError) {
            historyReloadAfterLogin = false;
          }
          setStatus(isWafError ? '风控校验' : '请求失败', 'error');
          setBusy(false);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'llm-chat-retry-btn';
          btn.textContent = '重试';
          btn.title = '重新发送刚才的请求';
          if (waitsForWafWindow) {
            btn.disabled = true;
            btn.title = '请先在校验窗口中完成验证或关闭窗口';
            pendingWafRetryButton = btn;
          }
          btn.addEventListener('click', () => {
            if (busy || port !== chatPort) return;
            btn.disabled = true;
            btn.textContent = '正在重试…';
            try {
              chatPort.postMessage({
                type: 'retryDecision',
                action: 'retry',
                retryId,
                chatId: retryChatId || sessionChatId
              });
            } catch {
              btn.disabled = false;
              btn.textContent = '重试';
              btn.title = '重试连接已失效，请重新发送消息';
            }
          });
          bubble.appendChild(btn);
          retryPrompt = { id: retryId, bubble, button: btn, retriedBubble };
          abandonWaitingRetry = invalidateWaitingRetry;
          if (isWafError || activeWafFlowId) {
            pendingWafRetryAction = () => {
              if (retryPrompt?.id !== retryId || !btn.isConnected) return false;
              btn.disabled = false;
              btn.title = '重新发送刚才的请求';
              btn.click();
              return true;
            };
          } else {
            pendingWafRetryAction = null;
          }
          if (waitsForWafWindow && !activeWafFlowId) openWafVerificationPage(message.validationUrl);
          const messages = el(MESSAGES_ID);
          maybeAutoScrollMessages(messages);
        } else if (message?.type === 'retryAccepted') {
          if (!retryPrompt || (message?.retryId && String(message.retryId) !== retryPrompt.id)) return;
          retryPrompt.bubble.remove();
          retryPrompt = null;
          abandonWaitingRetry = null;
          pendingWafRetryAction = null;
          pendingWafRetryButton = null;
          activeBubble = null;
          const fresh = ensureAssistantBubble();
          placeCursor(fresh, false);
          setBusy(true);
          setStatus('思考中…');
          maybeAutoScrollMessages(el(MESSAGES_ID));
        } else if (message?.type === 'retryRejected') {
          if (!retryPrompt || (message?.retryId && String(message.retryId) !== retryPrompt.id)) return;
          if (wafAutoRetryInProgress) reportWafRetryResult(false);
          retryPrompt.button.disabled = false;
          retryPrompt.button.textContent = '重试';
          retryPrompt.button.title = '重试连接已失效，请重新发送消息';
        } else if (message?.type === 'error') {
          if (wafAutoRetryInProgress) reportWafRetryResult(false);
          hideAsk();
          if (message?.parentId) sessionParentId = String(message.parentId);
          if (inThinking) {
            collapseThinking(activeBubble);
            inThinking = false;
          }
          const errorChatId = String(message.chatId || '');
          if (errorChatId) {
            sessionChatId = errorChatId;
            if (openingStarted) void chrome.storage.local.set({ llmOpeningPendingChatId: errorChatId });
          }
          if (openingStarted) openingStarted = false;
          ensureRequestUserMessageVisible();
          if (message.code === 'NOT_LOGGED_IN') {
            setStatus('未登录', 'error');
            showLoginHint(true);
            removeMessageBubble(activeBubble);
            activeBubble = null;
          } else if (message.code === 'WAF_PUNISH' || message.code === 'WAF_BUSY' || message.code === 'WAF_CHALLENGE') {
            historyReloadAfterLogin = false;
            let visibleAnchor = retryVisibleAnchor;
            if (activeBubble instanceof HTMLElement) {
              removeCursor(activeBubble);
              if (mdRawText(activeBubble) || activeBubble.querySelector(':scope > .llm-chat-thinking')) {
                visibleAnchor = messageDisplayNode(activeBubble) || visibleAnchor;
                retryVisibleAnchor = visibleAnchor;
              } else {
                removeMessageBubble(activeBubble);
              }
            }
            activeBubble = null;
            const errorBubble = appendMessage('error', message.message || '请求失败');
            placeMessageAfter(errorBubble, visibleAnchor);
            setStatus('风控校验', 'error');
            const retryBtn = appendRetryButton(errorBubble);
            const waitsForWafWindow = !!String(message.validationUrl || '');
            if (waitsForWafWindow) {
              retryBtn.disabled = true;
              retryBtn.title = '请先在校验窗口中完成验证或关闭窗口';
              pendingWafRetryButton = retryBtn;
            }
            pendingWafRetryAction = () => {
              if (busy || !retryBtn.isConnected) return false;
              retryBtn.disabled = false;
              retryBtn.title = '重新发送刚才的请求';
              retryBtn.click();
              return true;
            };
            if (waitsForWafWindow && !activeWafFlowId) openWafVerificationPage(message.validationUrl);
          } else {
            removeCursor(activeBubble);
            if (activeBubble instanceof HTMLElement && !mdRawText(activeBubble)) removeMessageBubble(activeBubble);
            activeBubble = null;
            const errorBubble = appendMessage('error', message.message || '请求失败');
            setStatus('请求失败', 'error');
            const retryBtn = appendRetryButton(errorBubble);
            pendingWafRetryAction = activeWafFlowId ? () => retryTurn(errorBubble, retryBtn) : null;
          }
          setBusy(false);
          chatPort.disconnect();
          if (port === chatPort) port = null;
        }
      });
      chatPort.onDisconnect.addListener(() => {
        invalidateWaitingRetry();
        if (port !== chatPort) return;
        port = null;
        abandonWaitingRetry = null;
        hideAsk();
        removeCursor(activeBubble);
        activeBubble = null;
        setBusy(false);
        if (openingStarted) openingStarted = false;
      });
      chatPort.postMessage({
        type: 'send',
        text,
        systemPrompt: String(systemPrompt || ''),
        attachments,
        isOpening: wasOpeningStream,
        thinking: (el(THINKING_ID) instanceof HTMLInputElement) && el(THINKING_ID).checked,
        uiState: currentLlmViewState(),
        chatId: sessionChatId,
        parentId: requestParentId,
        editParentGiven: isEditSend || wasOpeningStream
      });
    };

    try {
      connectPort();
    } catch (error) {
      const failedPort = port;
      port = null;
      failedPort?.disconnect();
      removeCursor(activeBubble);
      if (!mdRawText(activeBubble)) removeMessageBubble(activeBubble);
      activeBubble = null;
      if (openingStarted) openingStarted = false;
      setBusy(false);
      setStatus('请求失败', 'error');
      appendRetryButton(appendMessage('error', `无法连接：${String(error?.message || error)}`));
    }
  }

  function sendMessage(text, options = {}) {
    if (busy) return;
    hideHistoryExecuteButton();
    if (!chatStateLoaded || !openingCompleted) {
      maybeSendOpening();
      return;
    }
    const editParent = pendingEditParentId;
    pendingEditParentId = '';
    const isEditSend = pendingEdit;
    pendingEdit = false;
    startStream({ text, editParent, isEditSend, showUserBubble: true, attachments: CHATROOM_VIEW ? global.BjtuLlmComposer.files() : [], systemPrompt: String(options?.systemPrompt || '') });
  }

  function maybeSendOpening() {
    if (!chatStateLoaded || !lastKnownEnabled || !lastKnownLoggedIn
      || openingCompleted || openingStarted || historyLoadPromise) return;
    sendOpening();
  }

  function sendOpening() {
    if (!lastKnownEnabled || !lastKnownLoggedIn || openingStarted || openingCompleted) return;
    openingStarted = true;
    setBusy(true);
    setStatus('思考中…');
    void send('LLM_BUILD_SYSTEM_PROMPT').then((response) => {
      const text = String(response?.text || '').trim();
      if (!text) throw new Error('系统提示词为空');
      composerHiddenContext=[text];
      startStream({ text, showUserBubble: false });
    }).catch((error) => {
      openingStarted = false;
      appendMessage('error', `系统提示词发送准备失败：${String(error?.message || error)}`);
      setTimeout(() => sendOpening(), 1000);
    });
  }

  function loadChatStateFromStorage() {
    if (chatStateLoaded) return Promise.resolve();
    if (chatStateLoadPromise) return chatStateLoadPromise;
    chatStateLoadPromise = chrome.storage.local.get(['llmLastChatId', 'llmOpeningPendingChatId']).then((data) => {
      sessionChatId = String(data?.llmLastChatId || '');
      syncChatIdInput();
      const pendingOpeningChatId = String(data?.llmOpeningPendingChatId || '');
      openingCompleted = !!sessionChatId && pendingOpeningChatId !== sessionChatId;
      chatStateLoaded = true;
      if (sessionChatId && !port && !openingStarted) setBusy(false);
    }).finally(() => {
      chatStateLoadPromise = null;
    });
    return chatStateLoadPromise;
  }

  function adoptSharedChatId(chatId, { reload = false } = {}) {
    const nextChatId = String(chatId || '');
    if (!chatStateLoaded) return;
    if (busy) {
      pendingSharedChatUpdate = {
        chatId: nextChatId,
        reload: reload === true || (pendingSharedChatUpdate?.reload === true && pendingSharedChatUpdate.chatId === nextChatId)
      };
      return;
    }
    const changed = nextChatId !== sessionChatId;
    if (!changed && !reload) return;
    if (changed) {
      sessionChatId = nextChatId;
      syncChatIdInput();
      sessionParentId = '';
      nextReplyFresh = false;
      pendingEditParentId = '';
      pendingEdit = false;
      openingStarted = false;
      openingCompleted = !!nextChatId;
      syncSendButton();
      panelHistoryInitialized = false;
      stopLlmReading();
      const messages = el(MESSAGES_ID);
      if (messages instanceof HTMLElement) messages.replaceChildren();
    }
    if (!nextChatId || !panelActivated) return;
    panelHistoryInitialized = true;
    if (historyLoadPromise) {
      void historyLoadPromise.finally(() => {
        if (!busy && sessionChatId === nextChatId) void loadHistory();
      });
    } else {
      void loadHistory();
    }
  }

  function syncChatIdInput() {
    const input = el('llm-chat-id');
    if (!(input instanceof HTMLInputElement)) return;
    input.value = sessionChatId;
    input.disabled = busy;
  }

  async function changeChatId() {
    const input = el('llm-chat-id');
    const nextChatId = input.value.trim();
    await loadChatStateFromStorage();
    if (busy || !nextChatId || nextChatId === sessionChatId) {
      syncChatIdInput();
      return;
    }
    try {
      await chrome.storage.local.remove('llmOpeningPendingChatId');
      await chrome.storage.local.set({ llmLastChatId: nextChatId });
      adoptSharedChatId(nextChatId);
    } catch (error) {
      syncChatIdInput();
      setStatus(`切换会话失败：${error.message}`, 'error');
    }
  }

  function activateLlmPanel() {
    panelActivated = true;
    if (panelActivationPromise) return panelActivationPromise;
    panelActivationPromise = (async () => {
      await loadChatStateFromStorage();
      const status = await refreshStatus({ checkLogin: true, allowOpening: false });
      if (status?.loggedIn !== true) return;
      const modelsPromise = refreshModels();
      let historyPromise = Promise.resolve();
      if (historyReloadAfterLogin) {
        historyPromise = restoreHistoryAfterLogin();
        panelHistoryInitialized = true;
      } else if (sessionChatId && !panelHistoryInitialized) {
        historyPromise = loadHistory();
        panelHistoryInitialized = true;
      }
      await Promise.allSettled([modelsPromise, historyPromise]);
      maybeSendOpening();
    })().catch((error) => {
      setStatus(`初始化失败：${String(error?.message || error)}`, 'error');
    }).finally(() => {
      panelActivationPromise = null;
    });
    return panelActivationPromise;
  }

  async function init() {
    await global.BjtuModuleRegistry.ready;
    await global.__bjtuApiReady;
    await global.BjtuModuleRegistry.loadScript('modules/llm/defaults.js');
    await global.BjtuLlmDefaults.ensure();
    await global.BjtuMarkdown.ready;
    if(CHATROOM_VIEW)await global.BjtuModuleRegistry.loadScript('UI/message-collapse.js');
    if(CHATROOM_VIEW){
      await global.BjtuLlmComposer.mount(syncSendButton);
      global.BjtuLlmComposer.setContextReader(()=>[
        ...composerHiddenContext,
        ...Array.from(el(MESSAGES_ID)?.querySelectorAll('.llm-chat-md, .llm-chat-op') || [])
          .filter(node=>!node.closest('[data-draft], .llm-chat-msg.error, .llm-chat-thinking') && (!node.closest('[data-proactive-id]')||node.closest('[data-context-included="true"]')) && (node.matches('.llm-chat-op') || !node.closest('.llm-chat-op')))
          .map(node=>node._mdText ?? node.textContent ?? '')
      ]);
    }
    if(CHATROOM_VIEW){
      const header=document.querySelector('.llm-chat-header');header?.classList.add('conversation-header');
      el(STATUS_ID)?.remove();
      const oldTitle=header?.querySelector('.llm-chat-title');
      if(oldTitle){
        const title=document.createElement('input');title.className='llm-chat-title';title.type='text';title.value=chatroomNames.assistant;title.maxLength=80;title.autocomplete='off';title.setAttribute('aria-label','AI 助手会话备注');title.title='直接修改会话备注，回车或离开输入框保存';
        title.dataset.savedValue=title.value;
        const save=()=>{const remark=title.value.trim();if(remark===title.dataset.savedValue)return;title.dataset.savedValue=remark;global.parent.postMessage({type:'BJTU_LLM_RENAME',remark},global.location.origin);};
        title.addEventListener('blur',save);title.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();save();title.blur();}});
        oldTitle.replaceWith(title);
      }
      if(header){
        const heading=document.createElement('div'),actions=document.createElement('div');
        heading.className='llm-chat-heading conversation-heading';
        const back = global.parent.document.getElementById('conversation-back')?.cloneNode(true);
        if (back) {
          back.addEventListener('click', () => global.parent.returnToConversationList());
          heading.append(back);
        }
        actions.className='conversation-header-actions';
        heading.append(...header.querySelectorAll('.llm-chat-title,.llm-chat-model,.llm-chat-id'));
        actions.append(...header.querySelectorAll('.llm-chat-new,.llm-chat-close'));
        header.append(heading,actions);
      }
    }
    {
      const readPrefs = await chrome.storage.local.get(['chatroomReadRate', 'chatroomReadVoice']);
      llmReadRate = normalizeLlmReadRate(readPrefs.chatroomReadRate);
      llmReadVoice = String(readPrefs.chatroomReadVoice || '');
    }
    updateLlmReadRateLabels();
    if (new URLSearchParams(global.location?.search || '').get('popup') === '1') {
      const fab = el(FAB_ID);
      if (fab instanceof HTMLElement) fab.style.display = 'none';
      const panel = el(PANEL_ID);
      if (panel instanceof HTMLElement) panel.hidden = true;
      return;
    }

    if (!STANDALONE_CHAT) {
      const launcherContainer = document.getElementById('fullscreen-module-buttons');
      const launcherButton = el(FAB_ID);
      if (launcherContainer instanceof HTMLElement && launcherButton instanceof HTMLButtonElement) {
        launcherContainer.prepend(launcherButton);
        global.BjtuSyncFloatingLauncherContainer?.();
      }
      const applyEnabled = (enabled, { animate = true } = {}) => {
        const fab = el(FAB_ID);
        const panel = el(PANEL_ID);
        if (enabled === false) {
          if (fab instanceof HTMLButtonElement) {
            fab.style.removeProperty('display');
            if (!fab.hidden) {
              if (animate) void global.BjtuFloatingWindowAnimations?.animateButton?.(fab, false);
              else fab.hidden = true;
            }
          }
          if (panel instanceof HTMLElement) panel.hidden = true;
          stopLlmReading();
          if (panel instanceof HTMLElement) global.BjtuFullscreenWindowLayers?.remove?.(panel);
          reportLlmViewState();
        } else if (fab instanceof HTMLButtonElement && (!(panel instanceof HTMLElement) || panel.hidden)) {
          fab.style.removeProperty('display');
          if (fab.hidden) {
            if (animate) {
              const animation = global.BjtuFloatingWindowAnimations?.animateButton?.(fab, true);
              if (!animation) fab.hidden = false;
            } else {
              fab.hidden = false;
              global.BjtuSyncFloatingLauncherContainer?.();
            }
          }
        }
      };
      void chrome.storage.local.get(['llmEnabled', 'llmFabColorMode']).then((data) => {
        applyFabColorMode(data?.llmFabColorMode);
        applyEnabled(data?.llmEnabled !== false && data?.llmEnabled !== 'hidden', { animate: false });
      });
      const updateUnread = async () => {
        const stored=await chrome.storage.local.get(['llmChatroomActivity','llmCompletionNotificationMode']);
        const fab = el(FAB_ID);
        if (!fab) return;
        let badge = fab.querySelector('.fullscreen-module-unread-badge');
        if (!badge) { badge=document.createElement('span');badge.className='fullscreen-module-unread-badge';fab.append(badge); }
        const count=Math.max(0,Number(stored.llmChatroomActivity?.unread)||0),muted=stored.llmCompletionNotificationMode==='never';
        badge.hidden=!count;badge.classList.toggle('is-dot',muted&&count>0);badge.textContent=muted?'':globalThis.formatLauncherCount(count);
      };
      void updateUnread();
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes.llmChatroomActivity || changes.llmCompletionNotificationMode)) void updateUnread();
        if (area === 'local' && changes.llmEnabled) applyEnabled(changes.llmEnabled.newValue !== false && changes.llmEnabled.newValue !== 'hidden');
        if (area === 'local' && changes.llmFabColorMode) applyFabColorMode(changes.llmFabColorMode.newValue);
      });
      const systemTheme = global.matchMedia?.('(prefers-color-scheme: dark)');
      systemTheme?.addEventListener?.('change', () => {
        if (fabColorMode === 'system') applyFabColorMode();
      });
      global.addEventListener('bjtu-theme-change', () => {
        if (fabColorMode === 'extension') applyFabColorMode();
      });
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if(changes.llmCompletionNotificationMode){
        const mute=el('llm-chat-mute');
        if(mute)mute.checked=changes.llmCompletionNotificationMode.newValue==='never';
      }
      if (changes.llmProvider) {
        try {port?.postMessage({type:'stop'});port?.disconnect();} catch {}
        port=null;setBusy(false);
        void refreshModels();
        void refreshStatus({allowOpening:false});
      }
      if (changes.llmLastChatId && changes.llmEnabled?.newValue !== 'hidden') adoptSharedChatId(changes.llmLastChatId.newValue);
      if (changes.chatroomReadRate) setLlmReadRate(changes.chatroomReadRate.newValue, { persist: false });
      if (changes.chatroomReadVoice) setLlmReadVoice(changes.chatroomReadVoice.newValue, { persist: false });
    });
    document.addEventListener('pointerdown', event => {
      if (!llmReadRateUi.popover || llmReadRateUi.popover.hidden) return;
      if (llmReadRateUi.popover.contains(event.target) || event.target.closest?.('.llm-chat-assistant-read-rate-btn')) return;
      closeLlmReadRatePopover();
    }, true);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeLlmReadRatePopover(); });
    global.addEventListener('scroll', () => { if (llmReadRateUi.popover && !llmReadRateUi.popover.hidden) positionLlmReadRatePopover(); }, true);
    global.addEventListener('resize', () => {
      if (llmReadRateUi.popover && !llmReadRateUi.popover.hidden) positionLlmReadRatePopover();
      syncLlmReadFollowJump();
    });
    document.addEventListener('visibilitychange', () => {
      reportLlmViewState();
      if (document.visibilityState !== 'visible') stopLlmReading();
    });
    global.addEventListener('pagehide', () => { stopLlmReading(); closeLlmReadRatePopover(); });
    global.addEventListener('focus', () => {
      reportLlmViewState();
      if (panelActivated && !busy) void refreshStatus().catch(() => {});
    });
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if(message?.type==='LLM_PROACTIVE_MESSAGE'){
        reportLlmViewState();
        if(String(message.chatId||'')===sessionChatId){appendProactiveMessage(message.message);if(message.message?.contextIncluded&&!busy)sessionParentId=String(message.message.id||sessionParentId);maybeAutoScrollMessages(el(MESSAGES_ID));}
        return false;
      }
      if (message?.type === 'BJTUCA_LOCAL_APPROVAL_RESOLVED') {
        if (pendingAskFromLocalBridge && pendingAskId === String(message?.id || '')) hideAsk();
        return false;
      }
      if (message?.type === 'BJTUCA_LOCAL_APPROVAL_REQUEST') {
        const panel = el(PANEL_ID);
        const visible = document.visibilityState === 'visible'
          && (STANDALONE_CHAT || (panel instanceof HTMLElement && !panel.hidden));
        if (!visible || pendingAskId) {
          return false;
        }
        pendingLocalBridgeApprovalResponse = sendResponse;
        showAsk({
          id: String(message?.id || crypto.randomUUID()),
          mode: 'operation-permission',
          localBridge: true,
          executionMode: 'app',
          operationNames: [String(message?.name || '')].filter(Boolean),
          message: String(message?.message || '本地程序请求执行扩展操作，是否允许？')
        });
        return true;
      }
      if (message?.type === 'LLM_OPEN_CHAT_PANEL' && (!message.viewId || String(message.viewId) === LLM_VIEW_ID)) {
        if (message.targetTabId && STANDALONE_CHAT) return false;
        void (async()=>{
          if(message.targetTabId && (await chrome.tabs.getCurrent())?.id!==message.targetTabId)return {ignored:true};
          await setEmbeddedPanelOpen(true);
          return {ok:true};
        })().then(sendResponse,error=>sendResponse({ok:false,message:error.message}));
        return true;
      }
      if (message?.type === 'LLM_SHARED_CHAT_UPDATED') {
        reportLlmViewState();
        if (message.sourceViewId === LLM_VIEW_ID) return false;
        adoptSharedChatId(message?.chatId, { reload: true });
        return false;
      }
      if (message?.type === 'QWEN_TOKEN_CAPTURED_BROADCAST') {
        const wasLoggedIn = lastKnownLoggedIn;
        lastKnownLoggedIn = true;
        syncSendButton();
        // WAF verification pages carry the same token. Seeing it again is not a
        // new login and must not replace the in-flight/error UI with history.
        if (!wasLoggedIn) historyReloadAfterLogin = true;
        if (panelActivated) {
          showLoginHint(false);
          if (!wasLoggedIn && !busy && !pendingWafRetryAction && !activeWafFlowId
            && !panelActivationPromise) void activateLlmPanel();
        }
        return false;
      }
      if (message?.type === 'QWEN_WAF_VERIFIED_BROADCAST') {
        const flowId = String(message?.flowId || '');
        if (!flowId || (activeWafFlowId && activeWafFlowId !== flowId)) return false;
        const retry = pendingWafRetryAction;
        if (typeof retry !== 'function') return false;
        activeWafFlowId = flowId;
        wafAutoRetryInProgress = true;
        const retryStarted = retry() === true;
        if (!retryStarted) wafAutoRetryInProgress = false;
        sendResponse({ ok: true, retryStarted });
        return false;
      }
      if (message?.type === 'QWEN_WAF_CANCELLED_BROADCAST') {
        const flowId = String(message?.flowId || '');
        if (flowId) {
          if (activeWafFlowId === flowId) activeWafFlowId = '';
          else if (!activeWafFlowId) cancelledWafFlowIds.add(flowId);
          if (pendingWafRetryButton instanceof HTMLButtonElement && pendingWafRetryButton.isConnected) {
            pendingWafRetryButton.disabled = false;
            pendingWafRetryButton.title = '重新发送刚才的请求';
          }
          pendingWafRetryButton = null;
          pendingWafRetryAction = null;
          wafAutoRetryInProgress = false;
        }
        return false;
      }
      return false;
    });

    const fab = el(FAB_ID);
    const panel = el(PANEL_ID);
    const closeBtn = el('llm-chat-close');
    const stopBtn = el(STOP_ID);
    const form = el('llm-chat-input-form');
    const input = el(INPUT_ID);
    const loginBtn = el('llm-chat-login-btn');
    const messages = el(MESSAGES_ID);
    const messagesScroller = getMessagesScrollContainer(messages);
    const scrollBottomBtn = el(SCROLL_BOTTOM_ID);

    if (!STANDALONE_CHAT && panel instanceof HTMLElement) {
      global.addEventListener('bjtu-close-floating-windows', (event) => {
        const keep = event instanceof CustomEvent ? event.detail?.keep : null;
        if (keep !== panel && !panel.hidden) void setEmbeddedPanelOpen(false);
      });
    }

    if (messages instanceof HTMLElement) {
      global.BjtuMarkdown.bindCopy(messages);
    }

    // app.html 被扩展重载流程恢复时，始终从收起状态开始；
    // 仅在用户主动展开面板后检查登录；普通 API 请求由扩展后台直接发送。
    // 独立页面模式下面板常驻展开，并跳过悬浮/拖拽/视口高度逻辑。
    if (STANDALONE_CHAT) {
      if (panel instanceof HTMLElement) panel.hidden = false;
    } else {
      if (panel instanceof HTMLElement) panel.hidden = true;
      if (fab instanceof HTMLButtonElement) {
        fab.style.removeProperty('display');
      }
    }

    if (messagesScroller instanceof HTMLElement) {
      lastMessagesScrollTop = messagesScroller.scrollTop;
      let userScrollUntil = 0;
      const noteUserScroll = () => { userScrollUntil = performance.now() + 1000; };
      const noteScrollbarDrag = event => {
        const rect=messagesScroller.getBoundingClientRect();
        if(event.target===messagesScroller && event.clientX>=rect.right-16)noteUserScroll();
      };
      messagesScroller.addEventListener('pointerdown', noteScrollbarDrag, { passive:true });
      messagesScroller.addEventListener('pointermove', event => { if(event.buttons)noteScrollbarDrag(event); }, { passive:true });
      messagesScroller.addEventListener('pointerdown', event => {
        const target = event.target;
        if (target === messagesScroller
          || (target instanceof Element && target.matches('.message-text.message-text-collapsed'))) interruptLlmReadFollow();
      }, { passive:true });
      messagesScroller.addEventListener('wheel', interruptLlmReadFollow, { passive:true });
      messagesScroller.addEventListener('touchmove', event => { noteUserScroll(); interruptLlmReadFollow(); }, { passive:true });
      messagesScroller.addEventListener('keydown', event => {
        if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)){noteUserScroll();interruptLlmReadFollow();}
      });
      messagesScroller.addEventListener('click', handleLlmReadPositionClick);
      messagesScroller.addEventListener('wheel', (event) => {
        noteUserScroll();
        if (event.deltaY < 0) {
          autoScrollEnabled = false;
          updateScrollBottomButton(messagesScroller);
        }
      }, { passive: true });
      messagesScroller.addEventListener('scroll', () => {
        const current = messagesScroller.scrollTop;
        if (isMessagesAtBottom(messagesScroller)) autoScrollEnabled = true;
        // 内容折叠/iframe 改变高度会让浏览器钳制 scrollTop；不是用户向上翻阅。
        else if (current < lastMessagesScrollTop - 1 && performance.now() < userScrollUntil) autoScrollEnabled = false;
        lastMessagesScrollTop = current;
        updateScrollBottomButton(messagesScroller);
        syncLlmReadFollowJump();
      }, { passive: true });
      messagesScroller.addEventListener('scroll', syncLlmReadFollowJump, { passive: true, capture: true });
      // Markdown、图片及输入区可在初次渲染很久后改变高度。
      // 保持正在跟随的视图贴底，但不打断用户向上翻阅历史。
      if (typeof ResizeObserver === 'function' && messages instanceof HTMLElement) {
        let scrollFrame = null;
        const observer = new ResizeObserver(() => {
          if (!autoScrollEnabled || scrollFrame !== null) return;
          scrollFrame = requestAnimationFrame(() => {
            scrollFrame = null;
            maybeAutoScrollMessages(messagesScroller);
          });
        });
        observer.observe(messages);
        observer.observe(messagesScroller);
        global.addEventListener('pagehide', (event) => {
          if (event.persisted) return;
          observer.disconnect();
          if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
        }, { once: true });
      }
    }
    if (scrollBottomBtn instanceof HTMLButtonElement) {
      scrollBottomBtn.addEventListener('click', () => {
        scrollMessagesToBottom(messages, { force: true });
      });
    }

    if (panel && closeBtn) {
      const settings = document.createElement('button');
      settings.type = 'button';
      settings.className = 'llm-chat-close window-settings';
      const controls = document.createElement('div');
      controls.className = 'llm-window-controls';
      closeBtn.before(controls);
      controls.append(settings, closeBtn);
      let optionsLayer;
      const showOptions = (visible) => {
        if (visible && !optionsLayer) {
          optionsLayer = document.createElement('div');
          optionsLayer.className = 'window-options';
          const frame = document.createElement('iframe');
          frame.title = 'AI 助手设置';
          frame.src = chrome.runtime.getURL('modules/llm/options.html');
          frame.addEventListener('load', () => {
            frame.contentDocument?.addEventListener('pointerdown', () => {
              global.BjtuFullscreenWindowLayers?.bringToFront?.(panel);
            }, true);
          });
          optionsLayer.append(frame);
          panel.append(optionsLayer);
        }
        panel.classList.toggle('showing-options', visible);
        if (optionsLayer) optionsLayer.hidden = !visible;
        settings.title = visible ? '返回页面' : 'AI 助手设置';
        settings.textContent = visible ? '←' : '⚙︎';
        settings.setAttribute('aria-label', settings.title);
      };
      showOptions(false);
      settings.addEventListener('click', () => showOptions(!panel.classList.contains('showing-options')));
    }

    if (!STANDALONE_CHAT && panel instanceof HTMLElement) {
      panel.addEventListener('pointerdown', () => {
        global.BjtuFullscreenWindowLayers?.bringToFront?.(panel);
      }, { capture: true });
      const panelEdgeGap = 20;
      const syncPanelViewportHeight = () => {
        const availableHeight = Math.max(1, window.innerHeight - panelEdgeGap * 2);
        panel.style.maxHeight = `${availableHeight}px`;
        panel.style.minHeight = `${Math.min(320, availableHeight)}px`;
        const currentHeight = panel.getBoundingClientRect().height;
        if (currentHeight > availableHeight) panel.style.height = `${availableHeight}px`;
      };
      const syncPanelResizeBounds = () => {
        if (panel.hidden || panel.dataset.transitioning === '1') return;
        const rect = panel.getBoundingClientRect();
        const availableWidth = Math.max(280, window.innerWidth - rect.left - panelEdgeGap);
        const availableHeight = Math.max(1, window.innerHeight - rect.top - panelEdgeGap);
        panel.style.maxWidth = `${availableWidth}px`;
        panel.style.maxHeight = `${availableHeight}px`;
        panel.style.minHeight = `${Math.min(320, availableHeight)}px`;
        if (rect.width > availableWidth) panel.style.width = `${availableWidth}px`;
        if (rect.height > availableHeight) panel.style.height = `${availableHeight}px`;
      };
      syncPanelViewportHeight();
      panel.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || panel.dataset.maximized === '1') return;
        const rect = panel.getBoundingClientRect();
        const resizeHandleSize = 20;
        const onNativeResizeHandle = event.clientX >= rect.right - resizeHandleSize
          && event.clientY >= rect.bottom - resizeHandleSize;
        if (!onNativeResizeHandle) return;
        // fixed + bottom 会使原生右下角缩放以底部为锚点；缩放前改为 top 锚定。
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.width = `${rect.width}px`;
        panel.style.height = `${rect.height}px`;
        syncPanelResizeBounds();
      }, { capture: true });
      const header = panel.querySelector('.llm-chat-header');
      if (header instanceof HTMLElement) {
        const maximize = document.createElement('button');
        maximize.type = 'button';
        maximize.className = 'llm-chat-close window-maximize';
        closeBtn.before(maximize);
        const setMaximized = (expanded) => {
          if (expanded) panel.dataset.maximized = '1';
          else delete panel.dataset.maximized;
          maximize.title = expanded ? '恢复窗口' : '最大化窗口';
          maximize.textContent = expanded ? '❐' : '▢';
          maximize.setAttribute('aria-label', maximize.title);
        };
        setMaximized(false);
        const toggleMaximize = () => {
          if (window.matchMedia('(orientation: portrait)').matches) return;
          const before = panel.getBoundingClientRect();
          setMaximized(panel.dataset.maximized !== '1');
          if (!panel.dataset.maximized) clampPanel();
          global.BjtuFloatingWindowAnimations?.animateResize(panel, before);
        };
        maximize.addEventListener('click', toggleMaximize);
        header.addEventListener('dblclick', (event) => {
          if (event.button !== 0 || event.target.closest('button, select, input, a')) return;
          event.stopPropagation();
          toggleMaximize();
        });
        header.addEventListener('pointerdown', (event) => {
          if (event.button !== 0 || panel.dataset.maximized === '1') return;
          if (event.target.closest('button, select, input, a')) return;
          const rect = panel.getBoundingClientRect();
          const edgeGap = panelEdgeGap;
          const availableHeight = Math.max(1, window.innerHeight - edgeGap * 2);
          const fixedHeight = Math.min(rect.height, availableHeight);
          panel.style.height = `${fixedHeight}px`;
          panel.style.maxHeight = `${availableHeight}px`;
          const fixedRect = panel.getBoundingClientRect();
          const offsetX = event.clientX - fixedRect.left;
          const offsetY = event.clientY - fixedRect.top;
          const onMove = (moveEvent) => {
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
            const size = panel.getBoundingClientRect();
            const maxLeft = Math.max(edgeGap, window.innerWidth - size.width - edgeGap);
            const maxTop = Math.max(edgeGap, window.innerHeight - size.height - edgeGap);
            const left = Math.min(Math.max(edgeGap, moveEvent.clientX - offsetX), maxLeft);
            const top = Math.min(Math.max(edgeGap, moveEvent.clientY - offsetY), maxTop);
            panel.style.left = `${left}px`;
            panel.style.top = `${top}px`;
            panel.style.maxWidth = `${Math.max(280, window.innerWidth - left - edgeGap)}px`;
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp, { once: true });
          event.preventDefault();
        });
      }
      const clampPanel = () => {
        if (panel.dataset.maximized === '1') return;
        syncPanelViewportHeight();
        if (panel.hidden) return;
        syncPanelResizeBounds();
        const rect = panel.getBoundingClientRect();
        const edgeGap = panelEdgeGap;
        const inBounds =
          rect.left >= edgeGap && rect.top >= edgeGap &&
          rect.right <= window.innerWidth - edgeGap && rect.bottom <= window.innerHeight - edgeGap;
        if (inBounds) return;
        const size = rect;
        const maxHeight = Math.max(1, window.innerHeight - edgeGap * 2);
        panel.style.height = `${Math.min(size.height, maxHeight)}px`;
        panel.style.maxHeight = `${maxHeight}px`;
        const resized = panel.getBoundingClientRect();
        const maxLeft = Math.max(edgeGap, window.innerWidth - resized.width - edgeGap);
        const maxTop = Math.max(edgeGap, window.innerHeight - resized.height - edgeGap);
        const left = Math.min(Math.max(edgeGap, resized.left), maxLeft);
        const top = Math.min(Math.max(edgeGap, resized.top), maxTop);
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.maxWidth = `${Math.max(280, window.innerWidth - left - edgeGap)}px`;
      };
      window.addEventListener('resize', clampPanel);
    }

    if (fab instanceof HTMLButtonElement) {
      fab.dataset.chatReady='1';
      fab.addEventListener('click', () => {
        void setEmbeddedPanelOpen(true);
      });
    }
    const modelSelect = el(MODEL_ID);
    if (modelSelect instanceof HTMLSelectElement) {
      modelSelect.addEventListener('change', () => {
        void send('LLM_SETTINGS_SET', { modelId: modelSelect.value });
        if(CHATROOM_VIEW)void global.BjtuLlmComposer.refresh();
      });
    }
    const thinkingToggle = el(THINKING_ID);
    if (thinkingToggle instanceof HTMLInputElement) {
      thinkingToggle.addEventListener('change', () => {
        const thinkingEnabled = thinkingToggle.checked === true;
        try { port?.postMessage({ type: 'thinkingChanged', enabled: thinkingEnabled }); } catch {}
        void send('LLM_SETTINGS_SET', { thinkingEnabled });
      });
    }
    if (closeBtn instanceof HTMLButtonElement) {
      if(CHATROOM_VIEW){closeBtn.hidden=true;closeBtn.style.display='none';}
      if (STANDALONE_CHAT && SIDE_PANEL_VIEW) {
        // 边栏中变为切换按钮：在AI 助手与课程助手之间来回。
        closeBtn.textContent = '🔄';
        closeBtn.title = '切换到课程助手';
        closeBtn.setAttribute('aria-label', '切换到课程助手');
      }
      closeBtn.addEventListener('click', () => {
        if (STANDALONE_CHAT) {
          if (SIDE_PANEL_VIEW) {
            try { global.parent?.postMessage({ type: 'BJTU_SIDE_PANEL_TOGGLE', target: 'course' }, '*'); } catch {}
            return;
          }
          global.close();
          return;
        }
        void setEmbeddedPanelOpen(false);
      });
    }
    const chatIdInput = el('llm-chat-id');
    chatIdInput?.addEventListener('change', () => void changeChatId());
    chatIdInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        chatIdInput.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        syncChatIdInput();
        chatIdInput.blur();
      }
    });
    const newChatBtn = el('llm-chat-new');
    if (newChatBtn instanceof HTMLButtonElement) {
      if(CHATROOM_VIEW){
        newChatBtn.textContent='清空记录';newChatBtn.title='清空记录';newChatBtn.setAttribute('aria-label','清空记录');newChatBtn.classList.add('secondary');
        const label=document.createElement('label');label.className='conversation-mute';
        const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.id='llm-chat-mute';
        checkbox.title='免打扰';checkbox.setAttribute('aria-label','免打扰');
        label.append(checkbox);closeBtn.before(label);
        void chrome.storage.local.get('llmCompletionNotificationMode').then(settings=>{
          checkbox.checked=settings.llmCompletionNotificationMode==='never';
        });
        checkbox.addEventListener('change',()=>void send('LLM_SETTINGS_SET',{muted:checkbox.checked}));
      }
      newChatBtn.addEventListener('click', () => {
        if(busy)return;
        const currentId = sessionChatId;
        const doNew = async () => {
          await chrome.storage.local.remove(['llmLastChatId', 'llmOpeningPendingChatId']);
          sessionChatId = '';
          syncChatIdInput();
          sessionParentId = '';
          nextReplyFresh = false;
          pendingEditParentId = '';
          pendingEdit = false;
          openingStarted = false;
          openingCompleted = false;
          syncSendButton();
          hideAsk();
          stopLlmReading();
          const messages = el(MESSAGES_ID);
          if (messages instanceof HTMLElement) messages.replaceChildren();
          composerHiddenContext=[];
          sendOpening();
        };
        if (CHATROOM_VIEW) {
          global.parent.BjtuChatroomUi?.confirmClear(() => currentId ? send('LLM_DELETE_CHAT', { chatId: currentId }).then(doNew) : doNew());
          return;
        }
        const deleteCurrent = global.confirm('是否删除当前会话？');
        if (deleteCurrent && currentId) {
          void send('LLM_DELETE_CHAT', { chatId: currentId }).then(doNew).catch(doNew);
        } else {
          void doNew();
        }
      });
    }
    if (stopBtn instanceof HTMLButtonElement) {
      stopBtn.addEventListener('click', () => {
        if (port && busy) {
          try {
            port.postMessage({ type: 'stop' });
          } catch {
            // 端口可能已断开
          }
        }
      });
    }
    const askCount = el('llm-chat-ask-count');
    if (askCount instanceof HTMLInputElement) {
      askCount.addEventListener('input', updateAskContinueLabel);
    }
    const askContinue = el('llm-chat-ask-continue');
    if (askContinue instanceof HTMLButtonElement) {
      askContinue.addEventListener('click', () => resolveAsk('continue'));
    }
    const askAlways = el('llm-chat-ask-always');
    if (askAlways instanceof HTMLButtonElement) {
      askAlways.addEventListener('click', () => resolveAsk(pendingAskMode === 'operation-permission' ? 'always-turn' : 'always'));
    }
    const askSession = el('llm-chat-ask-session');
    if (askSession instanceof HTMLButtonElement) {
      askSession.addEventListener('click', () => resolveAsk('always-session'));
    }
    const askOperations = el('llm-chat-ask-operations');
    if (askOperations instanceof HTMLButtonElement) {
      askOperations.addEventListener('click', () => resolveAsk('always-operations'));
    }
    const askStop = el('llm-chat-ask-stop');
    if (askStop instanceof HTMLButtonElement) {
      askStop.addEventListener('click', () => resolveAsk('stop'));
    }
    if (form instanceof HTMLFormElement) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (syncSendButton()) sendMessage(input.value);
      });
    }
    if (input instanceof HTMLTextAreaElement) {
      if (!CHATROOM_VIEW) input.addEventListener('input', syncSendButton);
      syncSendButton();
      input.addEventListener('keydown', (event) => {
        if (!CHATROOM_VIEW && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          form?.requestSubmit?.();
        }
      });
    }
    if (loginBtn instanceof HTMLButtonElement) {
      loginBtn.addEventListener('click', () => {
        void send('QWEN_OPEN_LOGIN', { auth: true });
        setTimeout(() => void refreshStatus(), 4000);
        setTimeout(() => void refreshModels(), 4000);
      });
    }

    initOperationsPopover();

    // 独立页面模式：面板已展开，直接激活（登录检查 + 历史加载）并聚焦输入框。
    if (STANDALONE_CHAT) {
      reportLlmViewState();
      void activateLlmPanel();
      if (historyNeedsInitialScroll) {
        scrollMessagesToBottom(el(MESSAGES_ID), { force: true });
        historyNeedsInitialScroll = false;
      }
      const standaloneInput = el(INPUT_ID);
      if (standaloneInput instanceof HTMLTextAreaElement) standaloneInput.focus();
    }
  }

  let chatInitialization;
  const initChat=()=>chatInitialization ||= init();
  global.BjtuLlmChat={async open(){await initChat();return setEmbeddedPanelOpen(true);}};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',initChat,{once:true});
  else void initChat();
})(globalThis);
