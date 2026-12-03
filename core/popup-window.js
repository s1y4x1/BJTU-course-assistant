(function initBjtuPopupWindow(global) {
  'use strict';

  async function openCenteredPopup({ url, width, height, focused = true }) {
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
    return chrome.windows.create({ url, type: 'popup', focused, width, height, left, top });
  }

  global.BjtuPopupWindow = Object.freeze({ openCenteredPopup });
})(globalThis);
