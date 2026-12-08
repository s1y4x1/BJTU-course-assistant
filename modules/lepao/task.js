// Persistent single-task state machine, shared by pages and the background host.
// Protocol fields ported from 10086mea/autolepao (MIT).
(function(global){
  'use strict';
  const api=global.BjtuLepaoProtocol,R=global.BjtuLepaoRoute,P=global.BjtuLepaoPlan;
  const key='lepaoTask',lockName='bjtu-lepao-task';
  const recordKeys=['aB3dE9fG2hJkL5mN','PqR7sT8uV9wXyZ1','A2bC3dE4fG5hI6j','K7lM8nO9pQ0rS1t','U2vW3xY4zA5bC6d','E7fG8hI9jK0lM1n','O2pQ3rS4tU5vW6x','Y7zA8bC9dE0fG1h','I2jK3lM4nO5pQ6r','S7tU8vW9xY0zA1b'];
  const active=task=>!!task&&['preparing','running','submitting','uncertain'].includes(task.phase);
  const read=async()=> (await chrome.storage.local.get(key))[key]||null;
  async function save(task){await chrome.storage.local.set({[key]:task});return task;}
  async function locked(fn){
    if(!navigator.locks)throw new Error('当前运行层缺少 Web Locks，无法保证多页面任务不会重复提交');
    return navigator.locks.request(lockName,{mode:'exclusive'},fn);
  }
  async function account(task,signal){
    const stored=(await chrome.storage.local.get('lepaoSession')).lepaoSession;
    if(!stored?.uid||!stored.access_token)throw new Error('请先扫码登录');
    if(task&&(stored.uid!==task.uid||await api.digest(stored.access_token,'SHA-256')!==task.fingerprint))throw new Error('任务开始后登录状态改变，不能提交，请先核对远端记录');
    signal?.throwIfAborted();return stored;
  }
  async function recent(account,since,signal){
    const rows=[],ids=new Set();let previous=Infinity;
    const year=Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Shanghai'}).format(new Date(since*1000)));
    for(let page=1;page<=20;page++){
      const batch=await api.records(account,year,page,signal);
      for(const row of batch){
        const stamp=Number(row.start_time),id=String(row.id??'');
        if(!id||!Number.isFinite(stamp)||stamp>previous||ids.has(id)||String(row.uid)!==account.uid||row.type==null)throw new Error('远端记录不完整或顺序异常，不能确认是否已提交');
        previous=stamp;ids.add(id);if(stamp<since)return rows;if(String(row.type)==='1')rows.push(row);
      }
      if(!batch.length)return rows;
    }
    throw new Error('记录超过 20 页，尚未完成核对，不会重复提交');
  }
  function stepInfo(seconds,count){
    const list=[];for(let i=0;i<seconds;i+=60)list.push(Math.floor(count*Math.min(60,seconds-i)/seconds));
    list[list.length-1]+=count-list.reduce((a,b)=>a+b,0);return {interval:60,list};
  }
  function ipv4(value){
    const text=String(value??'').trim();
    if(!text)return '';
    const parts=text.split('.');
    if(parts.length!==4||parts.some(p=>!/^\d{1,3}$/.test(p)||Number(p)>255)||[0,127].includes(Number(parts[0]))||Number(parts[0])>=224)throw new Error('请填写本机实际联网 IPv4 地址（不能使用回环地址）');
    return parts.map(Number).join('.');
  }
  async function start(drawn,ip,signal,onStage=()=>{},confirmTarget=()=>false,confirmToday=()=>false,options={}){
    return locked(async()=>{
      if(active(await read()))throw new Error('仍有未完成或待核对任务，请先恢复、核对或放弃');
      ip=ipv4(ip);onStage('刷新账号与今日记录…');
      let current=await account(null,signal);current=await api.accountInfo(current,signal);
      if(options.expectedUid&&current.uid!==options.expectedUid)throw new Error('当前账号与托管绑定账号不同');
      if((await account(null,signal)).access_token!==current.access_token)throw new Error('登录状态已改变，请重试');
      await chrome.storage.local.set({lepaoSession:current});
      const today=await recent(current,P.midnight(P.now()),signal);
      if(today.length){
        const confirmed=await confirmToday(today);
        signal?.throwIfAborted();
        if(!confirmed)throw new DOMException('已取消开始任务','AbortError');
      }
      onStage('重新读取所选跑区规则…');
      const config=R.normalize(drawn),policy=await P.fetchPolicy(current,config.game_id,signal);
      if(options.expectedTermId&&policy.term_id!==options.expectedTermId)throw new Error('学期已变化，请重新确认托管设置');
      if(policy.target>0&&policy.count>=policy.target){
        const confirmed=await confirmTarget(policy);
        signal?.throwIfAborted();
        if(!confirmed)throw new DOMException('已取消开始任务','AbortError');
      }
      const at=P.now();let slot,freeRun=false;
      try{slot=P.choose(policy,config,at);}catch(error){
        if(error.code!=='RUN_RULES_MISMATCH' || !options.confirmFreeRun)throw error;
        if(!await options.confirmFreeRun(error))throw new DOMException('已取消开始任务','AbortError');
        signal?.throwIfAborted();freeRun=true;
        const seconds=P.duration(config);slot={start:at,end:at+seconds,duration:seconds};
      }
      const assigned=freeRun?[]:P.checkpoints(policy,config,at);
      onStage('生成并校验路线…');
      const points=await R.track(config,slot.duration),logs=freeRun?[]:P.logs(points,config,policy,assigned,at,slot.duration);
      signal?.throwIfAborted();
      // Geometry is a snapshot. It is never changed when the editor changes.
      let task={id:crypto.randomUUID(),phase:'preparing',uid:current.uid,fingerprint:await api.digest(current.access_token,'SHA-256'),start:at,resume_at:slot.end+1,duration:slot.duration,config,drawn,assigned,points,zone_name:policy.zone_name,freeRun,background:options.background===true,daily:options.daily===true};
      await save(task);
      try{
        await account(task,signal);onStage('获取服务器时间与上传授权…');
        const timestamp=api.checked(await api.call('Run/getTimestampV278',current,{},signal),'获取服务器时间');
        if(!timestamp?.str)throw new Error('服务器未返回时间字符串');
        const sts=api.checked(await api.call('report/getOssSts',current,{},signal),'获取上传授权');
        const fields=['a','o','s','l','p','b','c'];
        const body=await api.aes(JSON.stringify(points.map(p=>Object.fromEntries(fields.filter(k=>p[k]!==undefined).map(k=>[k,p[k]])))),api.envelopes.response);
        const day=new Date(at*1000).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
        const objectKey=`Public/Upload/file/run_record/${day}/${1+Math.floor(Math.random()*999)}/${crypto.randomUUID()}.txt`;
        onStage('上传本次路线…');await api.uploadObject(sts,objectKey,body,signal);
        const count=Math.floor(config.distance_km*1000/.947),uid=Number(current.uid);
        if(!Number.isSafeInteger(uid)||uid<0)throw new Error('账号 UID 无效');
        const params={school_id:current.school_id,term_id:policy.term_id,game_id:config.game_id,is_running_area_valid:freeRun?'0':'1',log_data:JSON.stringify(logs),file_img:'1',used_time:String(slot.duration),start_time:String(at),end_time:String(slot.end),distance:config.distance_km.toFixed(2),step_num:String(count),record_file:objectKey,record_img:'',newMobileDeviceId:'',step_info:JSON.stringify(stepInfo(slot.duration,count)),record_str:global.md5(`${current.school_id}${uid}${timestamp.str}${recordKeys[uid%10]}`),pass_total:String(points.length),pass_effective_num:String(points.length),ip,gee_token:'',run_check_res:JSON.stringify([{uid:String(uid),plan:0,inteval_result:'0',inteval_value:'0',is_stop:0,is_cheat:0}]),run_face_verify_id:'1231231231231',is_timeout_zfb:'0',timestamp:String(slot.end)};
        if(!ip)delete params.ip;
        await account(task,signal);
        if(P.now()>=slot.end)throw new Error('准备耗时超过本次任务时长，请重新开始');
        task={...task,phase:'running',params};return save(task);
      }catch(error){await save({...task,phase:'interrupted',message:'准备未完成，未调用成绩提交接口；已上传文件可能保留在远端'});throw error;}
    });
  }
  async function reconcile(task,signal){
    const current=await account(null,signal);if(current.uid!==task.uid)throw new Error('请先登录此任务所属账号再核对');
    const rows=await recent(current,task.start,signal),match=rows.find(r=>Number(r.start_time)===task.start);
    if(!match)return null;
    return save({...task,phase:'completed',params:undefined,result:{record_id:match.id,record_status:match.record_status},message:'已在远端记录中核对本次结果'});
  }
  async function finish(signal){
    return locked(async()=>{
      let task=await read();if(!task||!active(task))return task;
      if(task.phase==='preparing')return save({...task,phase:'interrupted',message:'上次准备阶段中断，未提交成绩'});
      if(task.phase==='submitting')task=await save({...task,phase:'uncertain',message:'上次在提交阶段中断，需先核对远端记录'});
      if(task.phase==='uncertain'){
        const found=await reconcile(task,signal);if(found)return found;
        throw new Error('未找到可确认的远端记录，不会自动重复提交。可稍后再核对');
      }
      const current=await account(task,signal);
      if(P.now()<task.resume_at)throw new Error('尚未到提交时间');
      if(task.background&&P.now()-task.resume_at>300)return save({...task,phase:'expired',params:undefined,message:'后台唤醒迟到超过 5 分钟，已停止本次提交，请核对远端记录'});
      // Persist before sending. Any uncertainty stays sticky, including cancellation.
      task=await save({...task,phase:'submitting'});
      try{
        const data=api.checked(await api.call('Run/stopRunV278',current,task.params,signal),'提交跑步')||{};
        return save({...task,phase:'completed',params:undefined,result:{record_id:data.id??data.record_id,record_status:data.record_status},message:'提交完成，是否有效以乐跑判定为准'});
      }catch(error){await save({...task,phase:'uncertain',message:'提交结果未确认，不会自动重发，请核对远端记录'});throw error;}
    });
  }
  async function abandon(){return locked(async()=>{const task=await read();if(!active(task))return task;return save({...task,phase:'abandoned',params:undefined,message:'已放弃本地任务，不再自动提交；未撤销远端可能已完成的请求'});});}
  global.BjtuLepaoTask=Object.freeze({active,read,locked,account,start,finish,abandon,ipv4,recent,stepInfo});
})(globalThis);
