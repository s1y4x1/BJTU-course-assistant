(function (global) {
  'use strict';
  const key = 'lepaoFullscreenButtonEnabled';
  const iconKey='lepaoFullscreenButtonIcon';
  const instances = new WeakMap();
  async function init({setMessage = (text,ok)=>global.BjtuOptionsMessage?.show(text,ok)} = {}) {
    const root = document.querySelector('.lepao-options-card');
    if (!root) return;
    if (instances.has(root)) return instances.get(root);
    const ready = (async()=>{
      await global.BjtuModuleRegistry.loadScript('modules/lepao/reminders.js');
      const reminders=global.BjtuLepaoReminders;
      root.querySelector('#lepaoOpenPage').href = chrome.runtime.getURL('modules/lepao/page.html');
      const toggle = root.querySelector('#'+key);
      const icon=root.querySelector('#'+iconKey),iconOption=root.querySelector('#lepaoFullscreenButtonIconOption');
      const stored=await chrome.storage.local.get([key,iconKey]);
      toggle.checked = stored[key] !== false;
      icon.value=stored[iconKey]==='system'?'system':'running';
      const updateIconState=()=>{icon.disabled=!toggle.checked;iconOption.classList.toggle('is-disabled',!toggle.checked);};
      updateIconState();
      toggle.addEventListener('change',()=>{updateIconState();void chrome.storage.local.set({[key]:toggle.checked}).catch(error=>setMessage(error.message,false));});
      icon.addEventListener('change',()=>void chrome.storage.local.set({[iconKey]:icon.value}).catch(error=>setMessage(error.message,false)));
      const reminder=root.querySelector('#'+reminders.enabledKey);
      let revision=0;
      async function refreshReminder(){
        const current=++revision;
        const stored=await chrome.storage.local.get(['lepaoSession',reminders.cacheKey,reminders.enabledKey]);
        if(current!==revision||!root.isConnected)return;
        const available=reminders.available(stored.lepaoSession,stored[reminders.cacheKey]);
        reminder.disabled=!available;
        reminder.checked=available&&stored[reminders.enabledKey]===true;
        root.querySelector('#lepaoReminderUnavailable').hidden=available;
      }
      reminder.addEventListener('change',()=>void chrome.storage.local.set({[reminders.enabledKey]:reminder.checked}).catch(error=>setMessage(error.message,false)));
      await refreshReminder();
      const changed=(changes,area)=>{
        if (!root.isConnected) { chrome.storage.onChanged.removeListener(changed); return; }
        if(area==='local'){
          if(changes[key]){toggle.checked=changes[key].newValue!==false;updateIconState();}
          if(changes[iconKey])icon.value=changes[iconKey].newValue==='system'?'system':'running';
        }
        if(area==='local'&&(changes.lepaoSession||changes[reminders.cacheKey]||changes[reminders.enabledKey]))void refreshReminder().catch(error=>setMessage(error.message,false));
      };
      chrome.storage.onChanged.addListener(changed);
    })();
    instances.set(root,ready);
    return ready;
  }
  async function reset() { await chrome.storage.local.set({[key]:true,[iconKey]:'running',lepaoHomeworkReminderEnabled:false}); }
  global.BjtuLepaoOptions = {init,reset};
  global.BjtuOptionsModules?.register('lepao',global.BjtuLepaoOptions);
})(globalThis);
