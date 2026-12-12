// Only literal reminder.send(JSON) calls can run without an app page.
(() => {
  const lib=globalThis.BjtuScriptLibrary;
  if(!chrome.alarms||!globalThis.BJTUCA||!lib)return;
  const alarm='bjtu-script-reminders';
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
          await globalThis.reminder.send(lib.notification(entry)).catch(console.error);
        }
        if(s.type==='interval')next=Math.min(next,lib.nextInterval(entry.lastRun||entry.created,s));
        else{
          next=Math.min(next,new Date().setHours(24,0,0,0));
          if(s.type==='daily'){
            const [h,m]=s.time.split(':').map(Number), time=new Date().setHours(h,m,0,0);
            if(time>Date.now())next=Math.min(next,time);
          }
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
  chrome.alarms.clear('apiPaymentScript');
  wake();
})();
