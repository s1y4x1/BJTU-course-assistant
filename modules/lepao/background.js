(function(global){
  'use strict';
  const T=global.BjtuLepaoTask,P=global.BjtuLepaoPlan,R=global.BjtuLepaoRoute,api=global.BjtuLepaoProtocol;
  const settingsKey='lepaoHostingSettings',dailyKey='lepaoHostingDailyState',statusKey='lepaoHostStatus';
  const finishAlarm='bjtu-lepao-finish',watchAlarm='bjtu-lepao-watch',dailyAlarm='bjtu-lepao-daily';
  const requests=new Map();let queue=Promise.resolve();
  const timeSeconds=time=>{const [h,m,s=0]=time.split(':').map(Number);return h*3600+m*60+s;};
  const normalizeTime=value=>{
    const time=String(value||'');
    if(!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time))throw new Error('请输入有效的每日开始时间');
    return time.length===5?time+':00':time;
  };
  const enqueue=fn=>{const result=queue.then(fn);queue=result.catch(error=>{if(error.name!=='AbortError'&&!String(error.code||'').startsWith('CONFIRM_'))console.warn('[bjtu] lepao host:',error.message);});return result;};
  const signal=()=>AbortSignal.timeout(120000);
  async function status(message,phase,task=null,notify=false){
    const previous=(await chrome.storage.local.get(statusKey))[statusKey];
    if(previous?.message===message&&previous?.phase===phase&&previous?.taskId===(task?.id||''))return;
    await chrome.storage.local.set({[statusKey]:{message,phase,taskId:task?.id||'',updatedAt:Date.now()}});
    if(notify)await createBjtuSystemNotification('bjtu-lepao-host',{
      type:'basic',iconUrl:'icons/128.png',title:'步道乐跑 · 后台托管',message,priority:1
    },'lepao-host');
  }
  async function settings(){return (await chrome.storage.local.get(settingsKey))[settingsKey]||{enabled:false};}
  async function syncAlarms(){
    const task=await T.read(),config=await settings();
    if(task?.background&&task.phase==='running'){
      const when=Math.max(Date.now()+1000,task.resume_at*1000);
      const existing=await chrome.alarms.get(finishAlarm);
      if(!existing||Math.abs(existing.scheduledTime-when)>2000)await chrome.alarms.create(finishAlarm,{when});
    }else await chrome.alarms.clear(finishAlarm);
    if(config.enabled||task?.background&&T.active(task)){
      if(!await chrome.alarms.get(watchAlarm))await chrome.alarms.create(watchAlarm,{periodInMinutes:1});
    }else await chrome.alarms.clear(watchAlarm);
    if(config.enabled){
      const now=P.now(),day=P.midnight(now);
      let at=day+timeSeconds(config.time);if(at<=now)at+=86400;
      const existing=await chrome.alarms.get(dailyAlarm);
      if(!existing||Math.abs(existing.scheduledTime-at*1000)>2000)await chrome.alarms.create(dailyAlarm,{when:at*1000});
    }else await chrome.alarms.clear(dailyAlarm);
  }
  async function resume(requestSignal=signal()){
    let task=await T.read();if(!T.active(task))return task;
    if(!task.background){
      await T.locked(async()=>{task=await T.read();if(T.active(task)){task={...task,background:true};await chrome.storage.local.set({lepaoTask:task});}});
    }
    await T.account(task,requestSignal);
    if(task.phase!=='running'||P.now()>=task.resume_at)task=await T.finish(requestSignal);
    await status(task.message||'任务已交给后台，关闭页面不影响调度',task.phase,task,['completed','expired','interrupted'].includes(task.phase));
    return task;
  }
  async function recover(){
    const task=await T.read();if(!task?.background)return;
    // An uncertain submission requires explicit reconciliation, never a resend.
    if(task.phase==='uncertain')return;
    if(['preparing','submitting'].includes(task.phase)||task.phase==='running'&&P.now()>=task.resume_at){
      try{
        const result=await resume();
        if(task.daily&&['expired','interrupted'].includes(result.phase))await chrome.storage.local.set({[settingsKey]:{...await settings(),enabled:false}});
      }catch(error){
        if(task.daily)await chrome.storage.local.set({[settingsKey]:{...await settings(),enabled:false}});
        await status(error.message,'paused',await T.read(),true);
      }
    }
  }
  async function configure(input){
    const previous=await settings();
    if(input.enabled!==true){
      const next={...previous,enabled:false};await chrome.storage.local.set({[settingsKey]:next});
      const task=await T.read();await status(T.active(task)?'每日托管已关闭；进行中的任务仍由后台处理':'每日托管已关闭','disabled',task);
      return next;
    }
    const stored=await chrome.storage.local.get(['lepaoSession','lepaoReminderCache','lepaoRoutes']);
    const account=stored.lepaoSession,cache=stored.lepaoReminderCache;
    if(!global.BjtuLepaoReminders.available(account,cache))throw new Error('请先登录并读取跑区规则');
    const automaticTime=global.BjtuLepaoReminders.startTime(cache.policy);
    if(!automaticTime)throw new Error('没有可用的跑步有效时段');
    const sameBinding=previous.uid===account.uid&&previous.gameId===cache.policy.game_id&&previous.termId===cache.policy.term_id;
    let time=normalizeTime(input.time!==undefined?input.time:sameBinding&&previous.customTime?previous.time:automaticTime);
    const timeReset=!global.BjtuLepaoReminders.timeAllowed(cache.policy,time);
    if(timeReset)time=automaticTime;
    const drawn=stored.lepaoRoutes?.[`${account.uid}:${cache.policy.game_id}`];
    if(!drawn)throw new Error('请先在乐跑页面生成并保存路线');R.normalize(drawn);
    const next={enabled:true,uid:account.uid,accountName:account.name||account.student_num||account.uid,gameId:cache.policy.game_id,zoneName:cache.policy.zone_name,termId:cache.policy.term_id,time,customTime:time!==automaticTime,ip:T.ipv4(input.ip??previous.ip??'')};
    await chrome.storage.local.set({[settingsKey]:next,...(sameBinding&&previous.enabled?{}:{[dailyKey]:{phase:'configured',updatedAt:Date.now()}})});
    await status('每日托管已启用，将使用绑定账号和跑区的已保存路线','scheduled');return timeReset?{...next,timeReset:true}:next;
  }
  async function daily(){
    const config=await settings();if(!config.enabled||T.active(await T.read()))return;
    const now=P.now(),day=P.midnight(now);
    if(now<day+timeSeconds(config.time))return;
    const stored=await chrome.storage.local.get(['lepaoSession','lepaoRoutes',dailyKey]);
    if(stored[dailyKey]?.day===day&&stored[dailyKey]?.uid===config.uid&&stored[dailyKey]?.phase!=='waiting'){
      if(stored[dailyKey].phase==='checking'){
        const message='上次每日启动中断，已暂停托管，请先核对任务与远端记录';
        await chrome.storage.local.set({[settingsKey]:{...config,enabled:false},[dailyKey]:{...stored[dailyKey],phase:'paused',message}});
        await status(message,'paused',null,true);
      }
      return;
    }
    // Persist the daily attempt before any network request. A crash cannot replay it.
    await chrome.storage.local.set({[dailyKey]:{day,uid:config.uid,phase:'checking',updatedAt:Date.now()}});
    try{
      const account=stored.lepaoSession;
      if(account?.uid!==config.uid)throw new Error('当前账号与托管绑定账号不同，请重新配置');
      const drawn=stored.lepaoRoutes?.[`${config.uid}:${config.gameId}`];if(!drawn)throw new Error('绑定跑区的路线已删除，请重新配置');
      const current=await api.accountInfo(account,signal()),policy=await P.fetchPolicy(current,config.gameId,signal());
      if(policy.term_id!==config.termId)throw new Error('学期已变化，请重新确认托管设置');
      if(!Number.isFinite(policy.count)||!Number.isFinite(policy.target))throw new Error('学期目标或完成次数不明确，请重新读取规则');
      const automaticTime=global.BjtuLepaoReminders.startTime(policy);
      if(!automaticTime)throw new Error('没有可用的跑步有效时段');
      const time=config.customTime?normalizeTime(config.time):automaticTime;
      await global.BjtuLepaoReminders.rememberPolicy(current,policy);
      if(time!==config.time){config.time=time;await chrome.storage.local.set({[settingsKey]:config});}
      if(P.now()<day+timeSeconds(time)){
        await chrome.storage.local.set({[dailyKey]:{day,uid:config.uid,phase:'waiting'}});return;
      }
      const skip=now<policy.term_start||now>=policy.term_end||!policy.weekdays.includes(new Date((day+28800)*1000).getUTCDay())?'今天不在允许跑步的学期或星期内'
        :policy.target>0&&policy.count>=policy.target?'本学期目标已完成'
        :(await T.recent(current,day,signal())).length?'今天已有乐跑记录':null;
      if(skip){await chrome.storage.local.set({[dailyKey]:{day,uid:config.uid,phase:'skipped',message:skip}});await status(skip+'，已跳过今日托管','skipped',null,true);return;}
      try{P.choose(policy,R.normalize(drawn),P.now());}catch(error){
        if(error.message!=='当前不在有效时段内，或里程、配速不符合规则；不预约未来任务')throw error;
        const message='当前不在有效时段内，或里程、配速不符合规则，已跳过今日托管';
        await chrome.storage.local.set({[dailyKey]:{day,uid:config.uid,phase:'skipped',message}});
        await status(message,'skipped',null,true);return;
      }
      const latest=await settings();if(!latest.enabled||latest.uid!==config.uid||latest.gameId!==config.gameId||latest.time!==config.time)return;
      const result=await T.start(drawn,config.ip,signal(),()=>{},()=>false,()=>false,{background:true,daily:true,expectedUid:config.uid,expectedTermId:config.termId});
      await chrome.storage.local.set({[dailyKey]:{day,uid:config.uid,phase:'started',taskId:result.id}});
      await status('每日任务已开始，后台将在本次时长结束后处理结果','running',result,true);
    }catch(error){
      await chrome.storage.local.set({[settingsKey]:{...config,enabled:false},[dailyKey]:{day,uid:config.uid,phase:'paused',message:error.message}});
      await status('每日托管已暂停：'+error.message,'paused',await T.read(),true);
    }
  }
  async function tick(){
    try{
      const config=await settings();
      if(config.enabled){
        const account=(await chrome.storage.local.get('lepaoSession')).lepaoSession;
        if(account?.uid!==config.uid){
          await chrome.storage.local.set({[settingsKey]:{...config,enabled:false}});
          await status('账号已切换或退出，每日托管已暂停，请重新配置','paused',await T.read(),true);
        }else{
          const cache=(await chrome.storage.local.get('lepaoReminderCache')).lepaoReminderCache;
          if(cache?.uid===config.uid&&cache.policy?.game_id===config.gameId){
            const time=global.BjtuLepaoReminders.startTime(cache.policy);
            if(!config.customTime&&time&&time!==config.time)await chrome.storage.local.set({[settingsKey]:{...config,time}});
          }
        }
      }
      await recover();await daily();
    }finally{await syncAlarms();}
  }
  async function execute(message){
    const {action,payload={},requestId}=message;
    const controller=requests.get(requestId)||new AbortController();requests.set(requestId,controller);
    const requestSignal=AbortSignal.any([controller.signal,signal()]);
    try{
      requestSignal.throwIfAborted();
      if(action==='configure')return await configure(payload);
      if(action==='resume')return await resume(requestSignal);
      if(action==='abandon'){const result=await T.abandon();await status(result?.message||'已放弃任务','abandoned',result);return result;}
      if(action!=='start')throw new Error('不支持的后台操作');
      const confirm=(field,code,details)=>{if(payload[field]===true)return true;throw Object.assign(new Error('需要用户确认'),{code,details});};
      const result=await T.start(payload.drawn,payload.ip,requestSignal,()=>{},
        p=>confirm('confirmTarget','CONFIRM_TARGET',{count:p.count,target:p.target}),
        rows=>confirm('confirmToday','CONFIRM_TODAY',{count:rows.length}),{background:true,confirmFreeRun:error=>confirm('confirmFreeRun','CONFIRM_FREE_RUN',{message:error.message})});
      await status(`${result.freeRun?'自由跑':'单次任务'}已交给后台，关闭页面后仍会调度`,'running',result);return result;
    }finally{requests.delete(requestId);await syncAlarms();}
  }
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message?.type!=='LEPAO_HOST'||sender.id!==chrome.runtime.id)return false;
    if(message.action==='cancel'){requests.get(message.requestId)?.abort();respond({ok:true});return false;}
    if(typeof message.requestId!=='string'||requests.has(message.requestId)){respond({ok:false,message:'请求标识无效或重复'});return false;}
    requests.set(message.requestId,new AbortController());
    enqueue(()=>execute(message)).then(result=>respond({ok:true,result}),error=>respond({ok:false,message:error.message,code:error.code,details:error.details}));return true;
  });
  chrome.alarms.onAlarm.addListener(alarm=>{if([finishAlarm,watchAlarm,dailyAlarm].includes(alarm.name))void enqueue(tick);});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&(changes.lepaoTask||changes[settingsKey]||changes.lepaoSession||changes.lepaoReminderCache))void enqueue(tick);
  });
  chrome.notifications.onClicked.addListener(id=>{if(id==='bjtu-lepao-host')void global.BjtuTabs.create({url:chrome.runtime.getURL('modules/lepao/page.html')});});
  chrome.runtime.onStartup.addListener(()=>void enqueue(tick));
  chrome.runtime.onInstalled.addListener(()=>void enqueue(tick));
  void enqueue(tick);
  global.BjtuLepaoHosting={tick,syncAlarms,configure,execute,run:()=>enqueue(tick)};
})(globalThis);
