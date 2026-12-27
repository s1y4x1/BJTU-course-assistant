(function initBjtuAppSplash(global) {
  'use strict';

  const root = document.documentElement;
  let enabled = false;
  let finished = false;
  let hideTimer = 0;

  const getOverlay = () => document.getElementById('app-splash');

  function setVersionInfo() {
    const versionEl = document.getElementById('app-splash-version');
    if (!versionEl) return;
    try {
      const manifest = global.chrome?.runtime?.getManifest?.();
      const version = String(manifest?.version_name || manifest?.version || '').trim();
      versionEl.textContent = version ? `版本 ${version}` : '';
    } catch {
      versionEl.textContent = '';
    }
  }

  function show() {
    if (!enabled || finished) return;
    setVersionInfo();
    root.classList.remove('app-splash-leaving');
    root.classList.add('app-splash-enabled');
  }

  function finish() {
    if (finished) return;
    finished = true;
    if (!enabled) return;
    const overlay = getOverlay();
    if (!overlay) {
      root.classList.remove('app-splash-enabled', 'app-splash-leaving');
      return;
    }
    root.classList.add('app-splash-leaving');
    let completed = false;
    const onTransitionEnd = (event) => {
      if (event.target === overlay) complete();
    };
    const complete = () => {
      if (completed) return;
      completed = true;
      clearTimeout(hideTimer);
      overlay.removeEventListener('transitionend', onTransitionEnd);
      root.classList.remove('app-splash-enabled', 'app-splash-leaving');
    };
    if (globalThis.BjtuMotion?.isEnabled?.() === false) {
      complete();
      return;
    }
    overlay.addEventListener('transitionend', onTransitionEnd);
    hideTimer = setTimeout(complete, (globalThis.BjtuMotion?.duration?.(450) ?? 450) + 100);
  }

  async function init() {
    setVersionInfo();
    let stored = {};
    try {
      if (global.chrome?.storage?.local?.get) {
        stored = await global.chrome.storage.local.get('splashScreenEnabled');
      }
    } catch {
      stored = {};
    }
    enabled = stored?.splashScreenEnabled !== false;
    if (enabled) show();
  }

  global.BjtuAppSplash = Object.freeze({
    finish,
    isEnabled: () => enabled
  });
  void init();
  document.addEventListener('DOMContentLoaded', setVersionInfo, { once: true });
})(globalThis);
