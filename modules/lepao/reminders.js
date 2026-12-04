(function(global){
  'use strict';
  const cacheKey='lepaoReminderCache',enabledKey='lepaoHomeworkReminderEnabled';
  const dayStart=t=>Math.floor((t+28800)/86400)*86400-28800;
  function effectiveIntervals(policy,at){
    if(!policy?.windows?.length||!policy.layers?.length)return [];
    const day=dayStart(at);
    const ranges=windows=>[-1,0,1].flatMap(off=>windows.map(w=>[day+off*86400+w.start,day+off*86400+w.end+(w.end<w.start?86400:0)]));
    let intervals=ranges(policy.windows);
    for(const layer of policy.layers)intervals=intervals.flatMap(([a,b])=>ranges(layer).map(([x,y])=>[Math.max(a,x),Math.min(b,y)]).filter(([x,y])=>x<y));
    intervals=intervals.map(([a,b])=>[Math.max(a,day),Math.min(b,day+86400)]).filter(([a,b])=>a<b);
    const termIntervals=intervals.map(([a,b])=>[Math.max(a,policy.term_start),Math.min(b,policy.term_end)]).filter(([a,b])=>a<b);
    if(termIntervals.length)intervals=termIntervals;
    return intervals;
  }
  function startTime(policy,at=Date.now()/1000){
    const intervals=effectiveIntervals(policy,at);
    if(!intervals.length)return '';
    const day=dayStart(at);
    const seconds=Math.floor(Math.min(...intervals.map(([start])=>start))-day);
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
  }
  function timeAllowed(policy,time,at=Date.now()/1000){
    const match=/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(String(time||''));
    if(!match)return false;
    const point=dayStart(at)+Number(match[1])*3600+Number(match[2])*60+Number(match[3]||0);
    return effectiveIntervals(policy,at).some(([start,end])=>point>=start&&point<end);
  }
  function available(account,cache){
    const p=cache?.policy;
    return !!(account?.uid&&account.access_token&&cache?.uid===account.uid&&p
      &&Number.isFinite(p.term_start)&&Number.isFinite(p.term_end)&&p.term_end>p.term_start
      &&Array.isArray(p.windows)&&p.windows.length&&Array.isArray(p.layers)&&p.layers.length);
  }
  async function rememberPolicy(account,policy){
    const {game_id,zone_name,school_id,term_id,term_start,term_end,weekdays,windows,layers,count,target}=policy;
    const cache={uid:account.uid,updatedAt:Date.now(),policy:{game_id,zone_name,school_id,term_id,term_start,term_end,weekdays,windows,layers,count,target}};
    await chrome.storage.local.set({[cacheKey]:cache});return cache;
  }
  function assignment(account,policy,records,now=Date.now()){
    const at=now/1000,day=dayStart(at);
    if(!Number.isFinite(policy.count)||!Number.isFinite(policy.target)||policy.count<0||policy.target<0)return null;
    if(at<policy.term_start||at>=policy.term_end||!policy.weekdays.includes(new Date((day+28800)*1000).getUTCDay())
      ||policy.target>0&&policy.count>=policy.target)return null;
    if(records.some(r=>String(r.uid)===account.uid&&String(r.type)==='1'&&Number(r.record_status)===1
      &&Number(r.start_time)>=day&&Number(r.start_time)<day+86400))return null;
    const ranges=windows=>[-1,0,1].flatMap(off=>windows.map(w=>[day+off*86400+w.start,day+off*86400+w.end+(w.end<w.start?86400:0)]));
    let intervals=ranges(policy.windows);
    for(const layer of policy.layers)intervals=intervals.flatMap(([a,b])=>ranges(layer).map(([x,y])=>[Math.max(a,x),Math.min(b,y)]).filter(([x,y])=>x<y));
    intervals=intervals.map(([a,b])=>[Math.max(a,day,policy.term_start),Math.min(b,day+86400,policy.term_end)]).filter(([a,b])=>a<b&&b>at);
    if(!intervals.length)return null;
    const deadline=Math.max(...intervals.map(([,end])=>end))*1000;
    return {key:`${account.uid}|${policy.term_id}|${day}`,platform:'步道乐跑',courseName:'步道乐跑',title:'今日有效跑步',deadline,
      detail:`${policy.zone_name} · 本学期 ${policy.count}/${policy.target||'未设目标'} 次，今天尚无有效跑步记录`,
      actionUrl:chrome.runtime.getURL('modules/lepao/page.html')};
  }
  async function todayRecords(account,signal){
    const start=dayStart(Date.now()/1000),result=[],seen=new Set();let previous=Infinity;
    const year=new Date((start+28800)*1000).getUTCFullYear();
    for(let page=1;page<=20;page++){
      const rows=await global.BjtuLepaoProtocol.records(account,year,page,signal);
      if(!rows.length)return result;
      for(const row of rows){
        const stamp=Number(row.start_time),id=String(row.id??'');
        if(!id||seen.has(id)||!Number.isFinite(stamp)||stamp>previous||String(row.uid)!==account.uid||row.type==null)throw new Error('乐跑记录不完整，暂不提醒');
        seen.add(id);previous=stamp;if(stamp<start)return result;result.push(row);
      }
    }
    throw new Error('乐跑当天记录尚未读取完整，暂不提醒');
  }
  // Called before the shared deadline checker, outside its storage lock.
  async function refresh(){
    const stored=await chrome.storage.local.get([enabledKey,cacheKey,'lepaoSession','homeworkReminderEnabled']);
    let items=[],source=stored.lepaoSession;
    if(stored[enabledKey]===true&&stored.homeworkReminderEnabled!==false&&available(stored.lepaoSession,stored[cacheKey])){
      const account=stored.lepaoSession,signal=AbortSignal.timeout(25000);
      try{
        const api=global.BjtuLepaoProtocol,P=global.BjtuLepaoPlan;
        const current=await api.accountInfo(account,signal);
        const response=await P.overview(current,signal),raw=api.checked(response,'读取跑区');
        const policy=P.parse(response,current,String(raw.run_zone_id??raw.game_id));
        const records=await todayRecords(current,signal);
        const latest=await chrome.storage.local.get([enabledKey,'lepaoSession']);
        if(latest[enabledKey]===true&&latest.lepaoSession?.uid===account.uid&&latest.lepaoSession?.access_token===account.access_token){
          await rememberPolicy(current,policy);
          const item=assignment(current,policy,records);if(item)items=[item];
        }
      }catch(error){
        if(error.message==='乐跑登录已失效，请重新扫码')await chrome.storage.local.remove(cacheKey);
        console.warn('[bjtu] lepao reminder skipped:',error.message);
      }
    }
    await global.BjtuHomeworkReminders.update(async state=>{
      const latest=await chrome.storage.local.get([enabledKey,'lepaoSession']);
      if(latest[enabledKey]!==true||latest.lepaoSession?.uid!==source?.uid||latest.lepaoSession?.access_token!==source?.access_token)items=[];
      // Keep updatedAt stable unless the actual assignment changes.
      const previous=state.snapshot.lepao;
      if(JSON.stringify(previous?.items||[])!==JSON.stringify(items))global.BjtuHomeworkReminders.replaceSnapshot(state.snapshot,'lepao','',items,Date.now());
    });
    if(!items.length){
      const active=await chrome.notifications.getAll();
      await Promise.all(Object.keys(active).filter(id=>global.BjtuHomeworkReminders.notificationTarget(id)?.platform==='lepao').map(id=>chrome.notifications.clear(id)));
    }
  }
  global.BjtuLepaoReminders={available,rememberPolicy,assignment,refresh,cacheKey,enabledKey,startTime,timeAllowed};
})(globalThis);
