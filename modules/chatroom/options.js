(function(global) {
  'use strict';
  const defaults = { chatroomFullscreenButtonEnabled:true };
  const instances = new WeakMap();
  function render(root, values) {
    for (const key of Object.keys(defaults)) root.querySelector('#'+key).checked = values[key] !== false;
  }
  async function init({setMessage = (text, ok) => global.BjtuOptionsMessage?.show(text, ok)} = {}) {
    const root = document.querySelector('.chatroom-options-card[data-options-fragment]');
    if (!root) return;
    if (instances.has(root)) return instances.get(root).ready;
    const entry = {ready:null,settings:null};
    instances.set(root,entry);
    entry.ready = (async () => {
      render(root,await chrome.storage.local.get(defaults));
      for (const key of Object.keys(defaults)) root.querySelector('#'+key).addEventListener('change', event => {
        void chrome.storage.local.set({[key]:event.target.checked}).catch(e => setMessage(e.message,false));
      });
      root.querySelector('#chatroomOpen').addEventListener('click', async event => {
        event.preventDefault();
        try {
          if (!global.BjtuChatroomLauncher) await global.BjtuModuleRegistry.loadScript('modules/chatroom/launch.js');
          await global.BjtuChatroomLauncher.open();
        } catch(e) { setMessage(e.message,false); }
      });
      // Registry supplies settings.js for dynamic fragments; standalone HTML
      // includes the same dependency directly.
      if (!global.BjtuChatroomSettings) throw new Error('聊天室 settings.js 未加载，请检查模块依赖。');
      entry.settings = await global.BjtuChatroomSettings.mount(root, error => setMessage(error.message,false));
      global.BjtuOptionTips?.setup();
      const onStorage = (changes, area) => {
        if (area !== 'local') return;
        if (!root.isConnected) { chrome.storage.onChanged.removeListener(onStorage); entry.settings?.destroy(); return; }
        for (const key of Object.keys(defaults)) if (changes[key]) {
          const el = root.querySelector('#' + key);
          if (el.type === 'checkbox') el.checked = changes[key].newValue !== false;
        }
      };
      chrome.storage.onChanged.addListener(onStorage);
      global.addEventListener('pagehide', () => {
        chrome.storage.onChanged.removeListener(onStorage); entry.settings?.destroy();
      }, {once:true});
    })();
    try { await entry.ready; } catch(error) { instances.delete(root); throw error; }
  }
  async function reset() {
    await chrome.storage.local.set({...defaults, ...global.BjtuChatroomSettings.defaults});
    const root = document.querySelector('.chatroom-options-card[data-options-fragment]');
    if (root) render(root,defaults);
  }
  global.BjtuChatroomOptions = {init,reset};
  global.BjtuOptionsModules?.register('chatroom',global.BjtuChatroomOptions);
})(globalThis);
