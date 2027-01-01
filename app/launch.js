chrome.runtime.sendMessage({type:'OPEN_APP_WINDOW'}).then(async result => {
  if (!result?.ok) throw new Error();
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id) await chrome.tabs.remove(tab.id);
}).catch(() => location.replace('app.html'));
