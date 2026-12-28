// School rule/checkpoint port of 10086mea/autolepao (MIT); immediate starts only.
(function(global){
  'use strict';
  const api=global.BjtuLepaoProtocol,R=global.BjtuLepaoRoute;
  const now=()=>Math.floor(Date.now()/1000);
  const midnight=t=>Math.floor((t+28800)/86400)*86400-28800;
  const inside=(w,s)=>w.start<w.end?s>=w.start&&s<w.end:s>=w.start||s<w.end;
  const duration=c=>Math.ceil(Number((c.distance_km*c.pace_s_per_km).toFixed(6)));
  function parse(response,account,zone){
    const d=api.checked(response,'读取跑步规则');
    if(!d||String(d.school_id)!==String(account.school_id))throw new Error('跑区学校与账号不一致');
    const current=String(d.run_zone_id??d.game_id??''),selected=(d.run_zone_list||[]).find(z=>String(z.id)===zone);
    if(current!==zone||(('run_zone_list' in d||zone!==current)&&!selected))throw new Error('服务器未确认所选跑区');
    let section='时段、里程或配速';
    try{
      const line=d.run_line_info;
      const windows=d.time_rule_arr.map(w=>{
        const n=(key,label,min,max)=>R.number(w[key],label,min,max);
        const item={start:n('start_time','开始时间',0,86399),end:n('end_time','结束时间',0,86400),min_distance:n('min_distance','最短里程',0,100),max_distance:n('max_distance','最长里程',0,100),fastest_pace:n('max_pace','最快配速',1,3600),slowest_pace:n('min_pace','最慢配速',1,3600),count:R.number(w.min_log_num??line.point_num??0,'打卡数量',0,100),online:n('point_num_online','在线打卡数量',0,100),offline:n('point_num_offline','扫码打卡数量',0,100)};
        if(![item.start,item.end,item.online,item.offline,item.count].every(Number.isInteger)||item.start===item.end||item.min_distance>item.max_distance||item.fastest_pace>item.slowest_pace)throw new Error();return item;
      });
      section='跑区开放时段';
      const layers=[[{start:Number(d.run_start_time),end:Number(d.run_end_time)}]];
      for(const times of [d.running_time,selected?.time])if(times!=null)layers.push(times.map(w=>({start:Number(w.start_time),end:Number(w.end_time)})));
      if(!windows.length||layers.some(layer=>!layer.length||layer.some(w=>!Number.isInteger(w.start)||!Number.isInteger(w.end)||w.start<0||w.start>=86400||w.end<0||w.end>86400||w.start===w.end)))throw new Error();
      section='打卡点坐标';
      const points=(line.point_list||[]).map(p=>{const [lat,lng]=p.jingwei.split(',');return {id:String(p.id),name:p.address||'',a:R.number(lat,'纬度',-85,85),o:R.number(lng,'经度',-180,180),type:Number(p.type),point_type:Number(p.point_type),online:Number(p.is_online)};});
      section='学期或星期';
      const start=Number(d.term_start_time),end=Number(d.term_end_time),weekdays=(d.week_time||[0,1,2,3,4,5,6]).map(Number);
      if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||!/^\d+$/.test(String(d.term_id))||!weekdays.length||weekdays.some(day=>!Number.isInteger(day)||day<0||day>6))throw new Error();
      section='打卡半径或距离';
      return {game_id:zone,zone_name:selected?.name||d.run_zone_name||zone,school_id:String(d.school_id),term_id:String(d.term_id),term_start:start,term_end:end,weekdays,windows,layers,points,radius:R.number(line.log_max_distance,'打卡半径',1,1000),set_point_type:Number(d.set_point_type??0),repeat_num:Number(d.repeat_num??-1),min_m:R.number(line.point_min_distance,'最短打卡距离',0,500)*1000,max1_m:R.number(line.point_max_distance1,'最远打卡距离',0,500)*1000,max2_m:R.number(line.point_max_distance2,'备用打卡距离',0,500)*1000,count:Number(d.total_num),target:Number(d.term_num||0)};
    }catch(cause){
      const error=new Error(`跑区规则不完整：${section}数据异常，无法开始任务`,{cause});
      const rows=[d.time_rule_arr,selected?.time,d.running_time].find(list=>Array.isArray(list)&&list.length);
      error.preview={
        zone_name:selected?.name||d.run_zone_name||zone,count:d.total_num??'未知',target:d.term_num,
        windows:(rows||[{start_time:d.run_start_time,end_time:d.run_end_time}]).map(w=>({
          start:w?.start_time,end:w?.end_time,min_distance:w?.min_distance,max_distance:w?.max_distance,
          fastest_pace:w?.max_pace,slowest_pace:w?.min_pace,online:w?.point_num_online,offline:w?.point_num_offline
        }))
      };
      throw error;
    }
  }
  async function overview(account,signal){return api.call('Run2/beforeRunV260',account,{},signal);}
  async function fetchPolicy(account,zone,signal){
    let response=await overview(account,signal),d=api.checked(response,'读取跑区');
    if(d.run_zone_list?.length&&!d.run_zone_list.some(z=>String(z.id)===zone))throw new Error('当前账号没有这个跑区');
    if(String(d.run_zone_id??d.game_id??'')!==zone){api.checked(await api.call('Run/setRunZone',account,{run_zone_id:zone},signal),'切换跑区');response=await overview(account,signal);}
    return parse(response,account,zone);
  }
  function choose(policy,config,at=now()){
    const day=midnight(at),s=at-day,seconds=duration(config),weekday=new Date((day+28800)*1000).getUTCDay();
    if(at<policy.term_start||at>=policy.term_end||!policy.weekdays.includes(weekday))throw new Error('当前不在允许的学期或星期范围内');
    const ranges=windows=>[-1,0,1].flatMap(off=>windows.map(w=>[day+off*86400+w.start,day+off*86400+w.end+(w.end<w.start?86400:0)]));
    for(const w of policy.windows){
      if(!inside(w,s)||config.distance_km<w.min_distance||config.distance_km>w.max_distance||config.pace_s_per_km<w.fastest_pace||config.pace_s_per_km>w.slowest_pace)continue;
      let intervals=ranges([w]);
      for(const layer of policy.layers)intervals=intervals.flatMap(([a,b])=>ranges(layer).map(([x,y])=>[Math.max(a,x),Math.min(b,y)]).filter(([x,y])=>x<y));
      const valid=intervals.find(([a,b])=>at>=a&&at<b);
      if(valid)return {start:at,end:at+seconds,duration:seconds};
    }
    throw Object.assign(new Error('当前不在有效时段内，或里程、配速不符合规则；不预约未来任务'),{code:'RUN_RULES_MISMATCH'});
  }
  const randomIndex=n=>Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]/4294967296*n);
  function checkpoints(policy,config,at){
    const windows=policy.windows.filter(w=>inside(w,at-midnight(at)));
    if(windows.length!==1)throw new Error('当前打卡数量不明确');const w=windows[0];
    if(w.offline)throw new Error('此跑区要求现场扫码，纯扩展尚不支持');
    if(!w.online){if(w.count)throw new Error('服务器打卡数量不一致');return [];}
    if(policy.set_point_type!==1||policy.repeat_num!==0)throw new Error('此学校的打卡分配规则尚不支持');
    const pool=[],seen=new Set(),origin=config.control_points[0];
    for(const p of policy.points){
      if(seen.has(p.id)||![1,2].includes(p.type)||![1,2].includes(p.point_type))throw new Error('打卡点重复或类型不明确');seen.add(p.id);
      if(p.point_type!==1||(p.type===2&&!p.online))continue;
      const gap=R.distance(origin,p);if(p.type!==1&&gap<policy.min_m)continue;pool.push({...p,origin_distance:gap});
    }
    pool.sort((a,b)=>a.origin_distance-b.origin_distance);const count=w.online;
    if(count<1||pool.length<count||pool[count-1].origin_distance>policy.max2_m)throw new Error('路线起点附近没有足够的有效打卡点');
    const mandatory=pool.filter(p=>p.type===1),chosen=[];let options=[...pool];
    if(mandatory.length){const online=mandatory.filter(p=>p.online),first=(online.length?online:mandatory)[randomIndex(online.length||mandatory.length)];chosen.push(first);const rest=pool.filter(p=>p.id!==first.id);
      for(const radius of [policy.max1_m,policy.max2_m]){options=rest.filter(p=>p.type===1||(R.distance(first,p)>policy.min_m&&R.distance(first,p)<radius));if(options.length>=count-1)break;}}
    while(chosen.length<count){if(!options.length)throw new Error('无法按学校规则分配打卡点');chosen.push(...options.splice(randomIndex(options.length),1));}
    for(let i=chosen.length-1;i>0;i--){const j=randomIndex(i+1);[chosen[i],chosen[j]]=[chosen[j],chosen[i]];}
    return chosen.map(({id,name,a,o})=>({id,name,a,o}));
  }
  function logs(points,config,policy,assigned,start,seconds){
    const result=[],lap=Math.max(1,Math.ceil(R.circuit(config).lengths.at(-1)/config.sample_m));let after=0;
    for(const checkpoint of assigned){let best=null,first=null;
      for(let i=after;i<points.length;i++){if(first!==null&&i>first+lap)break;const gap=R.distance(points[i],checkpoint);if(gap<=policy.radius){if(first===null)first=i;if(!best||gap<best.gap)best={i,gap};}}
      if(!best)throw new Error(`路线未按顺序经过打卡点「${checkpoint.name||checkpoint.id}」，请调整路线或重新分配`);
      const p=points[best.i];result.push({point_id:/^\d+$/.test(checkpoint.id)?Number(checkpoint.id):checkpoint.id,time:start+Math.min(seconds,Math.round(p.elapsed)),latitude:p.a,longtitude:p.o,distance:Number(config.distance_km.toFixed(2))});after=best.i+3;
    }
    const window=policy.windows.find(w=>inside(w,start-midnight(start)));
    if(!window||result.length<window.count)throw new Error('打卡数量少于学校要求');return result;
  }
  global.BjtuLepaoPlan=Object.freeze({now,midnight,inside,duration,parse,overview,fetchPolicy,choose,checkpoints,logs});
})(globalThis);
