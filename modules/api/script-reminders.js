// Only literal reminder.send(JSON) calls can run without an app page.
(() => {
  const lib=globalThis.BjtuScriptLibrary;
  if(!chrome.alarms||!globalThis.BJTUCA||!lib)return;
  const alarm='bjtu-script-reminders';
  async function sendReminder(entry){
    let outcome;
    try{
      const result=await globalThis.reminder.send(lib.notification(entry));
      outcome={ok:true,name:'reminder.send',result};
    }catch(error){
      outcome={ok:false,name:'reminder.send',error:String(error?.message||error)};
      console.error(error);
    }
    const record={id:crypto.randomUUID(),recordedAt:Date.now(),mode:'background',
      source:entry.schedule.type,scriptName:entry.title,code:entry.code,outcome};
    await navigator.locks.request('bjtu-reminder-history',async()=>{
      const key='llmExecutionHistory';
      const pending=(await chrome.storage.local.get(key))[key];
      await chrome.storage.local.set({[key]:[...(Array.isArray(pending)?pending:[]),record].slice(-20)});
    });
  }
  let running=false, pending=false;
  async function check(){
    if(running){pending=true;return;}
    running=true;
    try{
      const now=new Date();
      // A sleeping service worker cannot observe edits made by a local editor.
      let next=Date.now()+60000;
      for(const entry of await lib.list()){
        if(!entry.enabled||!lib.background(entry))continue;
        const s=entry.schedule;
        if(lib.due(entry,now,false)&&await lib.claim(entry,false)){
          entry.lastRun=Date.now();
          await sendReminder(entry).catch(console.error);
        }
        if(s.type==='interval')next=Math.min(next,lib.nextInterval(entry.lastRun||entry.created,s));
        else{
          next=Math.min(next,new Date().setHours(24,0,0,0));
          if(s.type==='daily')next=Math.min(next,lib.nextDaily(s,now));
        }
      }
      if(Number.isFinite(next))await chrome.alarms.create(alarm,{when:Math.max(Date.now()+1000,next)});
      else await chrome.alarms.clear(alarm);
    }finally{
      running=false;
      if(pending){pending=false;wake();}
    }
  }
  const wake=()=>check().catch(console.error);
  chrome.alarms.onAlarm.addListener(a=>{if(a.name===alarm)wake();});
  chrome.runtime.onStartup.addListener(wake);
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&lib.changed(changes))wake();});
  wake();
})();
