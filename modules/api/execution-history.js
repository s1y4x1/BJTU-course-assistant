(function initExecutionHistory(global) {
  'use strict';
  if (global.BjtuExecutionHistory) return;
  const storageKey = 'llmExecutionHistory';
  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(value) ? value : [];
    } catch { return []; }
  }
  function write(entries) {
    localStorage.setItem(storageKey, JSON.stringify(entries.slice(-20)));
    global.dispatchEvent(new Event('bjtu-execution-history-change'));
  }
  function append(entry) {
    const entries = read(), last = entries.at(-1);
    if (!entry.scriptName && last && !last.scriptName && last.mode === entry.mode && last.code === entry.code
      && JSON.stringify(last.outcome) === JSON.stringify(entry.outcome)) return;
    write([...entries, { id: crypto.randomUUID(), recordedAt: Date.now(), ...entry }]);
  }
  function remove(entry) {
    const signature = JSON.stringify(entry);
    write(read().filter(item => JSON.stringify(item) !== signature));
  }
  global.BjtuExecutionHistory = Object.freeze({ storageKey, read, append, remove, clear: () => write([]) });
  // The service worker queues reminders until an extension page can access localStorage.
  function importReminders() {
    navigator.locks.request('bjtu-reminder-history', async () => {
      const pending = (await chrome.storage.local.get(storageKey))[storageKey];
      if (!Array.isArray(pending) || !pending.length) return;
      const entries = read();
      const ids = new Set(entries.map(item => item.id));
      entries.push(...pending.filter(item => !ids.has(item.id)));
      write(entries.sort((a,b) => a.recordedAt - b.recordedAt));
      await chrome.storage.local.remove(storageKey);
    }).catch(console.error);
  }
  if (global.chrome?.storage?.local && global.navigator?.locks) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[storageKey]?.newValue) importReminders();
    });
    importReminders();
  }
})(globalThis);
