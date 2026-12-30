(function initToolbarPinReminder() {
  'use strict';
  if (typeof chrome === 'undefined' || !chrome?.runtime?.id) return;

  const REMINDER_KEY = 'toolbarPinReminderEnabled';
  const MODAL_ID = '__bjtu_toolbar_pin_modal__';
  const PIN_POLL_INTERVAL_MS = 500;
  let pinPollTimer = 0;

  async function queryPinnedState() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_ACTION_PINNED_STATE' });
      return { ok: !!res?.ok, supported: !!res?.supported, pinned: !!res?.pinned };
    } catch {
      return { ok: false, supported: false, pinned: false };
    }
  }

  function showToast(message, type = 'success', duration = 3000) {
    try {
      if (typeof globalThis.showToast === 'function') {
        globalThis.showToast(message, type, duration);
      } else if (document.getElementById('toast-container')) {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = String(message || '');
        toast.style.whiteSpace = 'pre-line';
        container.appendChild(toast);
        if (duration > 0) {
          setTimeout(() => {
            toast.style.animation = 'fadeOutUp 0.25s ease-in forwards';
            toast.addEventListener('animationend', () => toast.remove());
          }, duration);
        }
      }
    } catch {
      // ignore
    }
  }

  function toolbarIcons() {
    const edge = navigator.userAgentData?.brands?.some(({ brand }) => brand === 'Microsoft Edge')
      || /\bEdg(?:A|iOS)?\//.test(navigator.userAgent);
    const icon = (label, path, size = 20) => `
      <svg role="img" aria-label="${label}" width="1.35em" height="1.35em" viewBox="0 0 ${size} ${size}"
           style="vertical-align:middle" fill="${edge ? 'none' : 'currentColor'}"
           stroke="${edge ? 'currentColor' : 'none'}" stroke-width="${size * 0.061}"
           stroke-linecap="round" stroke-linejoin="round">
        <title>${label}</title><path d="${path}"/>
      </svg>`;
    if (edge) return {
      menu: icon('扩展', 'M3 4Q3 3 4 3H7A2.5 2.5 0 0 1 12 3H16Q17 3 17 4V8A2.5 2.5 0 1 0 17 13V16Q17 17 16 17H12A2.5 2.5 0 1 0 7 17H4Q3 17 3 16V13A2.5 2.5 0 0 1 3 8Z'),
      pin: icon('在工具栏上显示', 'M1.4 22.6 7 17M2.6 12.6Q1.6 11.6 3 11.1L9.1 9 12.1 2.8Q13.4.3 15.6 2.3L21.8 8.5Q23.9 10.6 21.3 12L15 15 12.7 21.2Q12.2 22.6 11.2 21.4Z', 24)
    };
    // Chromium: components/vector_icons/chrome_extension.icon and chrome/app/vector_icons/keep.icon
    return {
      menu: icon('扩展程序', 'M4.5 17 c-0.41 0 -0.77 -0.15 -1.06 -0.44 A1.44 1.44 0 0 1 3 15.5 v-2.89 c0 -0.18 0.06 -0.34 0.17 -0.48 a0.65 0.65 0 0 1 0.44 -0.25 a2.28 2.28 0 0 0 1 -0.73 C4.87 10.81 5 10.43 5 10 c0 -0.43 -0.13 -0.81 -0.39 -1.14 a2.28 2.28 0 0 0 -1 -0.73 a0.64 0.64 0 0 1 -0.44 -0.25 A0.78 0.78 0 0 1 3 7.38 V4.5 c0 -0.41 0.15 -0.77 0.44 -1.06 A1.44 1.44 0 0 1 4.5 3 H8 c0 -0.56 0.19 -1.03 0.58 -1.42 A1.93 1.93 0 0 1 10 1 c0.56 0 1.03 0.19 1.42 0.58 c0.39 0.39 0.58 0.86 0.58 1.42 h3.5 c0.41 0 0.77 0.15 1.06 0.44 c0.29 0.29 0.44 0.65 0.44 1.06 V8 a1.94 1.94 0 0 1 1.42 0.58 c0.39 0.39 0.58 0.86 0.58 1.42 c0 0.56 -0.19 1.03 -0.58 1.42 A1.94 1.94 0 0 1 17 12 v3.5 c0 0.41 -0.15 0.77 -0.44 1.06 A1.44 1.44 0 0 1 15.5 17 Zm0 -1.5 h11 v-11 h-11 v2.33 a3.23 3.23 0 0 1 1.47 1.28 C6.32 8.69 6.5 9.32 6.5 10 c0 0.7 -0.18 1.33 -0.53 1.91 A3.12 3.12 0 0 1 4.5 13.17 ZM10 10 Z'),
      pin: icon('固定到工具栏', 'M13 4.5 V10 l1.77 1.77 c0.07 0.07 0.13 0.15 0.17 0.24 c0.04 0.09 0.06 0.19 0.06 0.3 v0.43 a0.73 0.73 0 0 1 -0.21 0.54 a0.73 0.73 0 0 1 -0.53 0.21 h-3.5 v4.63 c0 0.21 -0.07 0.39 -0.21 0.54 a0.71 0.71 0 0 1 -0.53 0.22 c-0.21 0 -0.39 -0.07 -0.53 -0.21 a0.73 0.73 0 0 1 -0.22 -0.53 V13.5 h-3.5 c-0.21 0 -0.39 -0.07 -0.53 -0.21 A0.73 0.73 0 0 1 5 12.75 v-0.43 c0 -0.11 0.02 -0.21 0.06 -0.3 a0.87 0.87 0 0 1 0.17 -0.24 L7 10 V4.5 h-0.25 c-0.21 0 -0.39 -0.07 -0.53 -0.21 A0.71 0.71 0 0 1 6 3.75 c0 -0.21 0.07 -0.39 0.22 -0.53 A0.73 0.73 0 0 1 6.75 3 h6.5 c0.21 0 0.39 0.07 0.54 0.22 c0.14 0.14 0.22 0.32 0.22 0.53 c0 0.21 -0.07 0.39 -0.21 0.54 a0.73 0.73 0 0 1 -0.53 0.22 ZM7.13 12 h5.75 L11.5 10.63 V4.5 h-3 v6.13 ZM10 12 Z')
    };
  }

  function ensureModal() {
    let modal = document.getElementById(MODAL_ID);
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = MODAL_ID;
    modal.className = 'version-modal-mask toolbar-pin-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.style.display = 'none';
    const icons = toolbarIcons();
    const isChrome = navigator.userAgentData?.brands?.some(({ brand }) => brand === 'Google Chrome')
      ?? (/\bChrome\//.test(navigator.userAgent) && !/\b(?:Edg|OPR)\//.test(navigator.userAgent));
    modal.innerHTML = `
      <div class="version-modal-card toolbar-pin-card">
        <div class="version-modal-header">
          <div id="${MODAL_ID}-title" class="version-download-title"></div>
        </div>
        <div class="toolbar-pin-body">
          <ol class="toolbar-pin-steps">
            <li>点击浏览器右上角的 ${icons.menu}，打开扩展程序菜单。</li>
            <li>在列表中找到「BJTU 课程助手」。</li>
            <li>点击其右侧的 ${icons.pin}，将其固定到工具栏。</li>
          </ol>
        </div>
        <div class="toolbar-pin-actions">
          ${isChrome ? '<button type="button" class="btn toolbar-pin-details">前往固定</button>' : ''}
          <button type="button" class="btn toolbar-pin-never">不再提醒</button>
          <button type="button" class="btn toolbar-pin-later">稍后再说</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    modal.querySelector('.toolbar-pin-details')?.addEventListener('click', async () => {
      try {
        await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
      } catch {
        showToast('无法打开扩展详情页，请按上方步骤手动固定', 'warning');
      }
    });
    modal.querySelector('.toolbar-pin-later')?.addEventListener('click', () => closeModal());
    modal.querySelector('.toolbar-pin-never')?.addEventListener('click', async () => {
      try { await chrome.storage.local.set({ [REMINDER_KEY]: false }); } catch {}
      closeModal();
      showToast('已关闭提醒，可在扩展选项中重新开启', 'warning', 3000);
    });
    return modal;
  }

  function startPinWatch(onPinned) {
    stopPinWatch();
    pinPollTimer = setInterval(async () => {
      const state = await queryPinnedState();
      if (state.pinned) {
        stopPinWatch();
        onPinned?.();
      }
    }, PIN_POLL_INTERVAL_MS);
  }

  function stopPinWatch() {
    if (pinPollTimer) {
      clearInterval(pinPollTimer);
      pinPollTimer = 0;
    }
  }

  function openModal({ title, showNever = true }) {
    const modal = ensureModal();
    modal.querySelector(`#${MODAL_ID}-title`).textContent = String(title || '将扩展固定到浏览器工具栏');
    const neverBtn = modal.querySelector('.toolbar-pin-never');
    if (neverBtn) neverBtn.style.display = showNever ? '' : 'none';
    modal.style.display = 'flex';
    startPinWatch(async () => {
      closeModal();
      showToast('已固定到工具栏 ✅');
    });
  }

  function closeModal() {
    stopPinWatch();
    const modal = document.getElementById(MODAL_ID);
    if (modal) modal.style.display = 'none';
  }

  async function run() {
    try {
      await globalThis.__bjtuAppReadyCheck?.() || undefined;
    } catch {
      // ignore
    }
    const stored = await chrome.storage.local.get([REMINDER_KEY]).catch(() => ({}));
    if (stored[REMINDER_KEY] === false) return;
    const state = await queryPinnedState();
    if (!state.supported || state.pinned) return;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    openModal({ title: '扩展尚未固定到工具栏', showNever: true });
  }

  window.addEventListener('beforeunload', stopPinWatch);
  document.addEventListener('DOMContentLoaded', () => { void run(); });
  if (document.readyState !== 'loading') void run();
})();
