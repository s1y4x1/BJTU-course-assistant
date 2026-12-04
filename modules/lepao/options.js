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
      await global.BjtuModuleRegistry.loadScript('modules/lepao/hosting-client.js');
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
      const host=root.querySelector('#lepaoHostingEnabled'),hostTime=root.querySelector('#lepaoHostingTime'),hostStatus=root.querySelector('#lepaoHostingStatus');
      let hostBusy=false;
      let hostTimeDirty=false;
      let hostTimeSavedValue='';
      let revision=0;
      async function refreshReminder(){
        const current=++revision;
        const stored=await chrome.storage.local.get(['lepaoSession',reminders.cacheKey,reminders.enabledKey,'lepaoRoutes','lepaoHostingSettings','lepaoHostStatus']);
        if(current!==revision||!root.isConnected)return;
        const available=reminders.available(stored.lepaoSession,stored[reminders.cacheKey]);
        reminder.disabled=!available;
        reminder.checked=available&&stored[reminders.enabledKey]===true;
        root.querySelector('#lepaoReminderUnavailable').hidden=available;
        const route=stored.lepaoRoutes?.[`${stored.lepaoSession?.uid}:${stored[reminders.cacheKey]?.policy?.game_id}`];
        host.disabled=hostBusy||!available||!(route?.points?.length>=2);
        host.checked=stored.lepaoHostingSettings?.enabled===true;
        const config=stored.lepaoHostingSettings;
        hostTime.disabled=hostBusy||!config?.enabled;
        if(!hostTimeDirty&&document.activeElement!==hostTime){
          hostTime.value=config?.enabled?config.time:reminders.startTime(stored[reminders.cacheKey]?.policy);
          hostTimeSavedValue=hostTime.value;
        }
        root.querySelector('#lepaoHostingTimeOption').hidden=!stored.lepaoHostingSettings?.enabled;
        const binding=config?.enabled?` · ${config.accountName||config.uid} · ${config.zoneName||config.gameId}`:'';
        const statusMessage=!config?.enabled&&stored.lepaoHostStatus?.phase==='scheduled'?'每日托管未开启':stored.lepaoHostStatus?.message;
        hostStatus.textContent=(statusMessage||(!available||!(route?.points?.length>=2)?'请先登录、读取规则并保存路线':''))+binding;
        hostStatus.hidden=!hostStatus.textContent||!config?.enabled&&['scheduled','disabled'].includes(stored.lepaoHostStatus?.phase);
      }
      async function saveHosting(time){
        if(hostBusy)return;hostBusy=true;host.disabled=true;hostTime.disabled=true;
        let saved=false;
        try{
          const result=await global.BjtuLepaoHost.request('configure',{enabled:host.checked,...(time===undefined?{}:{time})});
          if(result?.timeReset){
            hostTime.value=result.time;hostTimeSavedValue=hostTime.value;
            setMessage(`输入的时间不在跑区有效时段内，已重置为 ${result.time}`,false);
          }else if(time!==undefined&&result?.time!==(time.length===5?time+':00':time))throw new Error('后台未应用新的托管时间，请重新加载扩展后重试');
          saved=true;
        }
        catch(error){setMessage(error.message,false);}
        finally{hostBusy=false;if(saved||time===undefined)hostTimeDirty=false;await refreshReminder();}
      }
      host.addEventListener('change',()=>void saveHosting());
      const saveHostTime=()=>{
        if(hostBusy||!hostTimeDirty&&hostTime.value===hostTimeSavedValue)return;
        hostTimeDirty=true;
        if(!hostTime.value||!hostTime.checkValidity()){
          hostTimeDirty=false;setMessage('请输入有效的每日开始时间',false);void refreshReminder();return;
        }
        void saveHosting(hostTime.value);
      };
      hostTime.addEventListener('input',()=>{hostTimeDirty=true;});
      hostTime.addEventListener('change',()=>{hostTimeDirty=true;if(document.activeElement!==hostTime)saveHostTime();});
      hostTime.addEventListener('blur',saveHostTime);
      hostTime.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();hostTime.blur();}});
      reminder.addEventListener('change',()=>void chrome.storage.local.set({[reminders.enabledKey]:reminder.checked}).catch(error=>setMessage(error.message,false)));
      await refreshReminder();
      const changed=(changes,area)=>{
        if (!root.isConnected) { chrome.storage.onChanged.removeListener(changed); return; }
        if(area==='local'){
          if(changes[key]){toggle.checked=changes[key].newValue!==false;updateIconState();}
          if(changes[iconKey])icon.value=changes[iconKey].newValue==='system'?'system':'running';
        }
        if(area==='local'&&(changes.lepaoSession||changes[reminders.cacheKey]||changes[reminders.enabledKey]||changes.lepaoRoutes||changes.lepaoHostingSettings||changes.lepaoHostStatus))void refreshReminder().catch(error=>setMessage(error.message,false));
      };
      chrome.storage.onChanged.addListener(changed);
    })();
    instances.set(root,ready);
    return ready;
  }
  async function reset() { await chrome.storage.local.set({[key]:true,[iconKey]:'running',lepaoHomeworkReminderEnabled:false,lepaoHostingSettings:{enabled:false}}); }
  global.BjtuLepaoOptions = {init,reset};
  global.BjtuOptionsModules?.register('lepao',global.BjtuLepaoOptions);
})(globalThis);
