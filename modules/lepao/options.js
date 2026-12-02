(function (global) {
  'use strict';
  const key = 'lepaoFullscreenButtonEnabled';
  const instances = new WeakMap();
  async function init({setMessage = (text,ok)=>global.BjtuOptionsMessage?.show(text,ok)} = {}) {
    const root = document.querySelector('.lepao-options-card');
    if (!root) return;
    if (instances.has(root)) return instances.get(root);
    const ready = (async()=>{
      root.querySelector('#lepaoOpenPage').href = chrome.runtime.getURL('modules/lepao/page.html');
      const toggle = root.querySelector('#'+key);
      toggle.checked = (await chrome.storage.local.get(key))[key] !== false;
      toggle.addEventListener('change',()=>void chrome.storage.local.set({[key]:toggle.checked}).catch(error=>setMessage(error.message,false)));
      const changed=(changes,area)=>{
        if (!root.isConnected) { chrome.storage.onChanged.removeListener(changed); return; }
        if (area==='local'&&changes[key]) toggle.checked=changes[key].newValue!==false;
      };
      chrome.storage.onChanged.addListener(changed);
    })();
    instances.set(root,ready);
    return ready;
  }
  async function reset() { await chrome.storage.local.set({[key]:true}); }
  global.BjtuLepaoOptions = {init,reset};
  global.BjtuOptionsModules?.register('lepao',global.BjtuLepaoOptions);
})(globalThis);
