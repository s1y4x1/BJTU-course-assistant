document.getElementById('back-home').addEventListener('click', goBackToApp);
document.getElementById('back-home').addEventListener('keydown', event => {
  if (event.key === ' ') goBackToApp(event);
});

async function goBackToApp(event) {
  event.preventDefault();
  if (window.frameElement?.parentElement?.id === 'app-options-dialog') {
    window.frameElement.parentElement.dispatchEvent(new Event('cancel', {cancelable:true}));
    return;
  }
  // options.html is opened either as a top-level options page, or embedded inside the
  // popup iframe by app.html's ⚙️ button. Detect which one and route accordingly.
  const inPopup = new URLSearchParams(String(location.search || '')).get('popup') === '1';
  if (inPopup) {
    try { window.location.href = '../app/app.html?popup=1'; return; } catch {}
  }
  const appUrl = chrome.runtime.getURL('app/app.html');
  try {
    const [tabs, currentTab] = await Promise.all([
      chrome.tabs.query({}),
      chrome.tabs.getCurrent().catch(() => null)
    ]);
    const existing = tabs.find((tab) => (
      tab.id !== currentTab?.id && String(tab.url || '').startsWith(appUrl)
    ));
    if (!existing?.id) {
      window.location.href = appUrl;
      return;
    }
    await chrome.tabs.update(existing.id, { active: true });
    if (Number.isInteger(existing.windowId)) {
      await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    }
    if (Number.isInteger(currentTab?.id)) await chrome.tabs.remove(currentTab.id).catch(() => {});
  } catch {
    try { window.location.href = appUrl; } catch {}
  }
}
