(() => {
  if (!chrome.alarms || !globalThis.BJTUCA) return;
  const key = 'apiPaymentScript';
  async function schedule(due = false) {
    const config = (await chrome.storage.local.get(key))[key];
    if (!config?.enabled) return chrome.alarms.clear(key);
    const now = new Date();
    const next = new Date(now.getFullYear(),now.getMonth()+1,1);
    await chrome.alarms.create(key,{when:next.getTime()});
    if (due) await globalThis.reminder.send(JSON.parse(config.code));
  }
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === key) schedule(true).catch(console.error);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[key]) schedule().catch(console.error);
  });
  chrome.alarms.get(key).then(alarm => { if (!alarm) return schedule(); }).catch(console.error);
})();
