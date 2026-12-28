(function(global){
  'use strict';
  const api=global.BjtuLepaoProtocol,R=global.BjtuLepaoRoute,P=global.BjtuLepaoPlan,T=global.BjtuLepaoTask;
  const $=id=>document.getElementById('lepao'+id);
  let task=null,account=null,policy=null,controller=null,disposed=false,routeKey='',routes={},timer;
  let changingRoute=Promise.resolve();
  let shownTaskStatus='';
  const formatSeconds=value=>{const s=Math.max(0,Math.ceil(value));return `${Math.floor(s/3600)}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
  const map=new global.BjtuLepaoMap($('Map'),points=>{saveRoute();$('RouteSummary').textContent=`已画 ${points.length} 个点`;});
  function message(text,error=false){$('RunStatus').textContent=text;$('RunStatus').dataset.error=String(error);}
  const blocked=()=>T.active(task);
  function sync(){
    const busy=!!controller,active=blocked();
    for(const id of ['Zone','Distance','Pace','Closed','UndoPoint','ClearPoints'])$(id).disabled=busy||active||!account;
    $('AutoConnect').disabled=busy||active||!account||!policy||policy.points.length<2;
    $('StartTask').disabled=busy||active||!account||!policy;
    $('ResumeTask').disabled=busy||!active;
    $('AbandonTask').disabled=busy||!active;
    $('CancelRun').disabled=!busy;
    $('LocalIp').disabled=busy||active;
    map.readonly=busy||active||!account;
    global.dispatchEvent(new Event('lepao-task-state-changed'));
  }
  function drawn(){return {points:map.points.map(p=>[...p]),closed:$('Closed').checked,distance_km:$('Distance').value,pace_s_per_km:$('Pace').value,game_id:$('Zone').value};}
  function saveRoute(){
    if(!routeKey||blocked())return;
    const value=drawn(),key=routeKey;
    routes[key]=value;
    changingRoute=changingRoute.catch(()=>{}).then(async()=>{
      const current=(await chrome.storage.local.get('lepaoRoutes')).lepaoRoutes||{};
      await chrome.storage.local.set({lepaoRoutes:{...current,[key]:value}});
    }).catch(()=>message('路线保存失败',true));
  }
  function restoreRoute(){
    routeKey=account?.uid&&$('Zone').value?`${account.uid}:${$('Zone').value}`:'';
    const value=routes[routeKey]||{};map.points=value.points||[];map.closed=!!value.closed;
    const at=P.now(),seconds=at-P.midnight(at);
    const rule=policy?.windows.find(window=>P.inside(window,seconds))||policy?.windows[0];
    // Drawing/switching zones can save empty fields before rules are available.
    // Empty saved values are not user overrides of the rule-derived defaults.
    const savedNumber=(value,fallback)=>String(value??'').trim()!==''&&Number.isFinite(Number(value))&&Number(value)>0?value:fallback;
    $('Closed').checked=map.closed;
    $('Distance').value=savedNumber(value.distance_km,rule?Math.min(rule.max_distance,Number((rule.min_distance+.1).toFixed(2))):'');
    $('Pace').value=savedNumber(value.pace_s_per_km,rule?Math.min(rule.slowest_pace,rule.fastest_pace+10):'');
    $('RouteSummary').textContent=`已画 ${map.points.length} 个点`;
    if(map.points.length)map.fit();else map.draw();
  }
  function showPolicy(info=policy){
    const clock=v=>v!=null&&v!==''&&Number.isInteger(+v)&&v>=0&&v<=86400?formatSeconds(+v):'未知';
    $('Policy').textContent=info?`${info.zone_name} · 本学期 ${info.count}/${info.target||'未设目标'} 次\n`+info.windows.map(w=>`${clock(w.start)}—${clock(w.end)} · ${w.min_distance??'?'}—${w.max_distance??'?'} km · ${w.fastest_pace??'?'}—${w.slowest_pace??'?'} 秒/km · 在线 ${w.online??'?'} / 现场扫码 ${w.offline??'?'} 个打卡点`).join('\n'):'正在读取跑区规则…';
    map.checkpoints=policy?.points||[];map.assigned=[];map.current=null;
    if(!map.points.length&&map.checkpoints.length)map.fit();else map.draw();
  }
  async function operation(fn){
    if(controller||disposed)return;const current=new AbortController();controller=current;sync();
    try{await fn(current.signal);current.signal.throwIfAborted();}catch(error){const cancelled=current.signal.aborted||error.name==='AbortError';message(cancelled?'操作已取消；已发出的远端请求可能已完成':error.message,!cancelled);}
    finally{controller=null;task=await T.read();renderTask();sync();}
  }
  async function loadPolicy(signal){
    if(!$('Zone').value)throw new Error('没有可选跑区');message('读取所选跑区规则…');
    policy=null;showPolicy();
    try {
      policy=await P.fetchPolicy(account,$('Zone').value,signal);
    } catch(error) {
      if(error.preview) showPolicy(error.preview);
      else $('Policy').textContent=signal.aborted?'已取消读取':'未能读取跑区规则';
      throw error;
    }
    showPolicy();
    await global.BjtuLepaoReminders.rememberPolicy(account,policy);
    restoreRoute();
    if(!map.points.length&&policy.points.length){
      await autoConnect(signal);
    }
    message('点击地图可调整路线，拖动平移；请核对路线与规则后点击「开始单次任务」，到时将自动提交');
  }
  async function autoConnect(signal){
    const source=policy,uid=account?.uid;
    if(!source||source.points.length<2)throw new Error('至少需要两个打卡点才能自动连线');
    message('正在计算经过打卡点的最小周长路线…');
    const points=await R.shortestPolygon(source.points.map(p=>R.wgs(p.a,p.o)),signal);
    signal.throwIfAborted();
    if(points.length<2)throw new Error('打卡点坐标重合，无法生成路线');
    if(policy!==source||account?.uid!==uid||blocked())throw new Error('账号、跑区或任务状态已变化，请重新自动连线');
    map.points=points;map.closed=points.length>=3;$('Closed').checked=map.closed;
    map.fit();saveRoute();$('RouteSummary').textContent=`已自动生成 ${points.length} 个点的${map.closed?'最小周长简单多边形':'往返路线'}`;
    message('已按打卡点重新生成并保存路线');
  }
  const loadZones=()=>operation(async signal=>{
    if(blocked())return;
    account=await T.account(null,signal);
    const d=api.checked(await P.overview(account,signal),'读取跑区');
    const zones=d.run_zone_list?.length?d.run_zone_list:[{id:d.run_zone_id??d.game_id,name:d.run_zone_name||'当前跑区'}];
    if(zones.some(z=>!/^\d+$/.test(String(z.id))))throw new Error('服务器没有返回有效跑区');
    const previous=$('Zone').value;$('Zone').replaceChildren(...zones.map(z=>new Option(z.name||z.id,String(z.id))));
    $('Zone').value=zones.some(z=>String(z.id)===previous)?previous:String(d.run_zone_id??d.game_id??zones[0].id);
    await loadPolicy(signal);
  });
  $('Zone').onchange=()=>{policy=null;restoreRoute();showPolicy();return operation(loadPolicy);};
  for(const id of ['Distance','Pace'])$(id).onchange=saveRoute;
  $('Closed').onchange=()=>{map.closed=$('Closed').checked;map.draw();saveRoute();};
  $('UndoPoint').onclick=()=>{map.points.pop();map.draw();saveRoute();$('RouteSummary').textContent=`已画 ${map.points.length} 个点`;};
  $('ClearPoints').onclick=()=>{map.points=[];map.draw();saveRoute();$('RouteSummary').textContent='已画 0 个点';};
  $('AutoConnect').onclick=()=>operation(autoConnect);
  $('MapZoomIn').onclick=()=>map.setZoom(1);$('MapZoomOut').onclick=()=>map.setZoom(-1);$('MapFit').onclick=()=>map.fit();
  $('MapLocate').onclick=()=>{try{map.setCenter($('Latitude').value,$('Longitude').value);}catch(error){message(error.message,true);}};
  $('StartTask').onclick=()=>operation(async signal=>{
    const input=drawn();R.normalize(input);T.ipv4($('LocalIp').value);
    await changingRoute;
    task=await global.BjtuLepaoHost.start(input,$('LocalIp').value,signal);message('单次任务已交给后台，关闭页面不影响调度；请保持浏览器运行');
  });
  $('ResumeTask').onclick=()=>operation(async signal=>{
    task=await global.BjtuLepaoHost.request('resume',{},signal);message(task?.message||'已恢复后台调度');
  });
  $('AbandonTask').onclick=()=>{
    if(!global.confirm('放弃本地任务并停止自动提交？这不会撤销远端已完成的请求，也不会删除已上传的轨迹文件。'))return;
    return operation(async signal=>{task=await global.BjtuLepaoHost.request('abandon',{},signal);message(task?.message||'已放弃');});
  };
  $('CancelRun').onclick=()=>controller?.abort();
  function renderTask(){
    if(disposed)return;
    if(task?.phase==='running'){
      if(!timer)timer=setInterval(tickProgress,500);
    }else{clearInterval(timer);timer=null;}
    $('TaskInfo').hidden=!task;
    if(!task){map.current=null;if(shownTaskStatus)message('');shownTaskStatus='';$('CurrentPosition').textContent='';map.draw();return;}
    const labels={preparing:'正在准备',running:'进行中',submitting:'提交中',uncertain:'结果待核对',completed:'已完成',interrupted:'准备中断',expired:'已错过提交时段',abandoned:'已放弃'};
    $('TaskPhase').textContent=(task.freeRun?'自由跑 · ':'')+(labels[task.phase]||task.phase);
    const status=task.result?`记录：${task.result.record_id??'待查询'} · ${String(task.result.record_status)==='1'?'有效':String(task.result.record_status)==='0'?'无效':'等待乐跑判定'}`:task.message||'';
    const statusKey=JSON.stringify([task.id,task.phase,status]);
    if(shownTaskStatus!==statusKey){shownTaskStatus=statusKey;if(status)message(status,['uncertain','interrupted','expired'].includes(task.phase));}
    if(T.active(task)&&task.points?.length){
      map.points=task.drawn.points;map.closed=task.config.closed;map.assigned=task.assigned;map.checkpoints=task.assigned;
      if(!map.taskId||map.taskId!==task.id){map.taskId=task.id;map.fit();}
    }
    if(task.phase==='completed'&&task.points?.length)renderProgress(task.duration);
    else if(task.phase==='running')tickProgress();
    else{map.current=null;$('CurrentPosition').textContent='';map.draw();}
  }
  function tickProgress(){
    if(disposed||task?.phase!=='running'||!task.points?.length)return;
    renderProgress(Math.max(0,Math.min(task.duration,P.now()-task.start)));
  }
  function renderProgress(elapsed){
    const position=R.progress(task.points,elapsed);
    $('TaskProgress').value=elapsed;$('TaskProgress').max=task.duration;
    $('TaskProgressText').textContent=`${(position.distance_m/1000).toFixed(3)} / ${task.config.distance_km.toFixed(2)} km · ${(elapsed/task.duration*100).toFixed(1)}% · 剩余 ${formatSeconds(task.phase==='completed'?0:task.resume_at-P.now())}`;
    const wgs=R.wgs(position.a,position.o);
    $('CurrentPosition').textContent=`模拟坐标 GCJ02：${position.a.toFixed(7)}, ${position.o.toFixed(7)} · WGS84：${wgs[0].toFixed(7)}, ${wgs[1].toFixed(7)}`;
    map.current=position;map.draw();
  }
  async function refresh(){
    const stored=await chrome.storage.local.get(['lepaoSession','lepaoTask','lepaoRoutes']);
    const next=stored.lepaoSession||null;
    if(account?.uid!==next?.uid){policy=null;$('Zone').replaceChildren();map.points=[];map.checkpoints=[];routeKey='';showPolicy();}
    account=next;routes=stored.lepaoRoutes||{};task=stored.lepaoTask||null;renderTask();sync();
  }
  const onStorage=(changes,area)=>{if(area==='local'&&(changes.lepaoSession||changes.lepaoTask))void refresh();};
  chrome.storage.onChanged.addListener(onStorage);
  const ready=refresh().catch(error=>message(error.message,true));
  global.BjtuLepaoTaskUi=Object.freeze({blocksAccountChange:blocked,refresh,ready,loadZones});
  window.addEventListener('pagehide',()=>{disposed=true;controller?.abort();clearInterval(timer);chrome.storage.onChanged.removeListener(onStorage);map.destroy();},{once:true});
})(globalThis);
