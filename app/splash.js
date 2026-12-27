(function initBjtuAppSplash(global) {
  'use strict';

  const root = document.documentElement;
  let enabled = false;
  let finished = false;
  let hideTimer = 0;
  let activeOverlay = null;
  let activeTransitionEnd = null;

  const getOverlay = () => document.getElementById('app-splash');

  function removeOverlay() {
    clearTimeout(hideTimer);
    hideTimer = 0;
    if (activeOverlay && activeTransitionEnd) {
      activeOverlay.removeEventListener('transitionend', activeTransitionEnd);
    }
    activeOverlay = null;
    activeTransitionEnd = null;
    root.classList.remove('app-splash-enabled', 'app-splash-leaving');
  }

  function bindOverlayClick() {
    const overlay = getOverlay();
    if (!overlay || overlay.dataset.splashDismissBound === '1') return;
    overlay.dataset.splashDismissBound = '1';
    overlay.addEventListener('click', () => {
      finished = true;
      removeOverlay();
    });
  }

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
    bindOverlayClick();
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
      removeOverlay();
      return;
    }
    if (globalThis.BjtuMotion?.isEnabled?.() === false) {
      removeOverlay();
      return;
    }
    root.classList.add('app-splash-leaving');
    activeOverlay = overlay;
    activeTransitionEnd = (event) => {
      if (event.target === overlay) removeOverlay();
    };
    overlay.addEventListener('transitionend', activeTransitionEnd);
    hideTimer = setTimeout(removeOverlay, (globalThis.BjtuMotion?.duration?.(450) ?? 450) + 100);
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
    else bindOverlayClick();
  }

  global.BjtuAppSplash = Object.freeze({
    finish,
    isEnabled: () => enabled
  });
  void init();
  document.addEventListener('DOMContentLoaded', () => {
    setVersionInfo();
    bindOverlayClick();
  }, { once: true });
})(globalThis);
