(() => {
  const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', {month:'numeric',day:'numeric'});
  // Some Chromium ICU versions place 2027 lunar New Year one day late.
  // https://www.hko.gov.hk/en/gts/time/calendar/pdf/files/2027e.pdf
  const newYear = date => date.getFullYear() === 2027
    ? date.getMonth() === 1 && date.getDate() === 6
    : lunar.format(date) === '1/1';
  const holidays = {
    eve:'除夕', spring:'春节', '1/15':'元宵节', '5/5':'端午节', '7/7':'七夕节',
    '8/15':'中秋节', '9/9':'重阳节', '12/8':'腊八节', mother:'母亲节', father:'父亲节'
  };
  function holidayMatches(date,selected){
    const tomorrow=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1);
    const lunarDay=lunar.format(date);
    return selected.some(id=>{
      if(id==='eve')return newYear(tomorrow);
      if(id==='spring')return newYear(date);
      if(id==='mother'||id==='father'){
        const mother=id==='mother';
        return date.getMonth()===(mother?4:5)&&date.getDay()===0&&Math.ceil(date.getDate()/7)===(mother?2:3);
      }
      return id===lunarDay;
    });
  }
  function normalize(s){
    if(s.type==='daily'&&!s.times)return {type:'daily',times:[s.time]};
    if(s.type==='date'&&s.from?.length===5){
      const dates=[],end=s.to||s.from;
      const d=new Date('2000-'+s.from+'T12:00');
      for(let i=0;i<366;i++){
        const md=dateKey(d).slice(5);
        dates.push(md);
        if(md===end)return {type:'yearly',dates};
        d.setDate(d.getDate()+1);
        if(d.getFullYear()!==2000)d.setFullYear(2000);
      }
    }
    if(s.type==='spring')return {type:'holiday',holidays:['eve','spring']};
    if(s.type==='weekly'&&!s.weekdays)return {type:'weekly',weekdays:[Number(s.weekday)]};
    if(s.type==='monthly'&&!Array.isArray(s.days))return {type:'monthly',days:String(s.days).split(/[,，\s]+/).map(Number)};
    return s;
  }
  const files=globalThis.BjtuScriptFiles;
  const units={second:1000,minute:60000,hour:3600000,day:86400000,week:604800000};
  const pad=n=>String(n).padStart(2,'0');
  const dateKey=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
  function nextInterval(start,s){
    const n=Number(s.count);
    if (!(n>0)) return Infinity;
    if (units[s.unit]) return start+Math.max(1000,n*units[s.unit]);
    const d=new Date(start), day=d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth()+Math.max(1,Math.round(n*(s.unit==='year'?12:1))));
    d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));
    return d.getTime();
  }
  function dailyTimes(s,now){
    return s.times.map(value=>{
      const [h,m]=value.split(':').map(Number);
      return new Date(now).setHours(h,m,0,0);
    }).filter(Number.isFinite);
  }
  function nextDaily(s,now){
    return Math.min(...dailyTimes(s,now).filter(t=>t>now),new Date(now).setHours(24,0,0,0));
  }
  function due(entry,now,startup){
    const s=normalize(entry.schedule), day=dateKey(now);
    if (!entry.enabled || !entry.code?.trim()) return false;
    if (s.type==='startup' || s.type==='once') return startup;
    if (s.type==='interval') return now.getTime()>=nextInterval(entry.lastRun || entry.created,s);
    if (s.type==='daily') return dailyTimes(s,now).some(t=>t<=now&&t>(entry.lastRun||0));
    if (entry.lastRun && dateKey(new Date(entry.lastRun))===day) return false;
    if (s.type==='holiday') return holidayMatches(now,s.holidays);
    if (s.type==='date'){
      const current=s.from?.length===5?day.slice(5):day;
      const end=s.to||s.from;
      return s.from<=end ? current>=s.from&&current<=end : current.length===5&&(current>=s.from||current<=end);
    }
    if (s.type==='yearly') return s.dates.includes(day.slice(5));
    if (s.type==='weekly') return s.weekdays.includes(now.getDay());
    if (s.type==='monthly') return s.days.includes(now.getDate());
    return false;
  }
  const stateKey=key=>'apiScriptRun:'+key;
  const enabledKey=key=>'apiScriptEnabled:'+key.slice(0,-3);
  const storageKeys=key=>[stateKey(key),enabledKey(key)];
  function applyState(item,state){
    item.enabled=state[enabledKey(item.key)]!==false;
    item.lastRun=state[stateKey(item.key)]||0;
  }
  async function list(){
    const dirs=await files.directories();
    const keys=await files.keys(dirs);
    const runs=await chrome.storage.local.get(keys.flatMap(storageKeys));
    const result=await Promise.all(keys.map(async key=>{
      try{
        const item=await files.get(key,dirs);
        if(!item||item.deleted||(key==='startup.js'&&!item.code.trim()))return;
        item.schedule=normalize(item.schedule);
        // Updates preserve local script files. Carry a previous opt-out across once.
        const flag=enabledKey(key);
        if(item.enabled===false && runs[flag]===undefined){
          runs[flag]=false;
          await chrome.storage.local.set({[flag]:false});
        }
        applyState(item,runs);
        return item;
      }catch(error){console.warn('[bjtu] '+key,error);}
    }));
    return result.filter(Boolean);
  }
  async function save(previousKey,data,previous){
    const key=files.filename(data.title);
    const toggleOnly=previous&&previousKey===key&&previous.code===data.code&&
      JSON.stringify(previous.schedule)===JSON.stringify(data.schedule);
    const path=toggleOnly?previous.path:await files.save(key,data,key!==previousKey);
    if(toggleOnly&&data.enabled&&!previous.enabled&&data.schedule.type==='interval')data.lastRun=Date.now();
    if(previousKey&&previousKey!==key){
      try{await files.remove(previousKey);}
      catch(error){await files.remove(key);throw error;}
      await chrome.storage.local.remove(storageKeys(previousKey));
    }
    await chrome.storage.local.set({[enabledKey(key)]:data.enabled,[stateKey(key)]:data.lastRun||0});
    data.key=key;
    data.title=key.slice(0,-3);
    return path;
  }
  async function remove(key,reset=false){
    await files.remove(key,reset);
    await chrome.storage.local.remove(storageKeys(key));
  }
  async function reset(){
    const dirs=await files.directories();
    if(!dirs.scripts)return chrome.storage.local.remove((await files.keys(dirs)).flatMap(storageKeys));
    for(const key of await files.keys(dirs))await remove(key,true);
  }
  function validateSchedule(s){
    const multiple=(values,valid)=>{
      if(!Array.isArray(values)||!values.length||!values.every(valid))throw Error('请提供有效的执行时间列表');
      return [...new Set(values)];
    };
    switch(s?.type){
      case 'startup':case 'once':return {type:s.type};
      case 'daily':return {type:s.type,times:multiple(s.times,v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)).sort()};
      case 'yearly':return {type:s.type,dates:multiple(s.dates,v=>typeof v==='string'&&/^\d\d-\d\d$/.test(v)&&dateKey(new Date('2000-'+v+'T12:00'))==='2000-'+v).sort()};
      case 'weekly':return {type:s.type,weekdays:multiple(s.weekdays,v=>Number.isInteger(v)&&v>=0&&v<=6)};
      case 'monthly':return {type:s.type,days:multiple(s.days,v=>Number.isInteger(v)&&v>=1&&v<=31)};
      case 'holiday':return {type:s.type,holidays:multiple(s.holidays,v=>typeof v==='string'&&Object.hasOwn(holidays,v))};
      case 'interval':
        if(![...Object.keys(units),'month','year'].includes(s.unit)||!Number.isSafeInteger(s.count)||s.count<1||
          !Number.isFinite(new Date(nextInterval(Date.now(),s)).getTime()))throw Error('请输入有效的间隔和单位');
        return {type:s.type,count:s.count,unit:s.unit};
      default:throw Error('请指定有效的 schedule.type');
    }
  }
  async function scripts(args={}){
    if(!args||typeof args!=='object'||Array.isArray(args))throw Error('参数必须是对象');
    const fields=Object.keys(args);
    for(const field of fields)if(!['key','title','enabled','code','schedule','delete'].includes(field))throw Error('未知参数：'+field);
    if(!fields.length)return (await list()).map(({title,enabled,schedule})=>({key:title,title,enabled,schedule}));
    const create=!Object.hasOwn(args,'key');
    if(!create&&(typeof args.key!=='string'||!args.key.trim()))throw Error('key 必须是非空字符串');
    return lock(async()=>{
      const previous=create?null:(await list()).find(item=>item.title===args.key);
      if(!create&&!previous)throw Error('未找到脚本：'+args.key);
      if(!create&&fields.length===1)return {...previous,key:previous.title};
      if('delete' in args){
        if(create||fields.length!==2||args.delete!==true)throw Error('删除时仅传 key 和 delete:true');
        await remove(previous.key);
        return {key:previous.title,deleted:true};
      }
      const data={enabled:true,...previous,...args};
      if(typeof data.title!=='string'||!data.title.trim())throw Error('请填写脚本名称 title');
      if(typeof data.code!=='string'||(create&&!data.code.trim()))throw Error('请填写脚本源码 code');
      if(typeof data.enabled!=='boolean')throw Error('enabled 必须是布尔值');
      if(create||'schedule' in args)data.schedule=validateSchedule(data.schedule);
      if(create||JSON.stringify(previous.schedule)!==JSON.stringify(data.schedule)||(!previous.enabled&&data.enabled)){
        data.created=Date.now();
        data.lastRun=0;
      }
      data.path=await save(previous?.key,data,previous);
      return {...data,key:data.title};
    });
  }
  function notification(entry){
    const match=/^\s*(?:await\s+)?reminder\.send\(([\s\S]+)\)\s*;?\s*$/.exec(entry.code);
    if(match)try{
      const args=JSON.parse(match[1]);
      if(args?.title&&args.message)return args;
    }catch{}
    return null;
  }
  const background=e=>!['startup','once'].includes(e.schedule.type)&&!!notification(e);
  // Renames touch two filenames. Serialize claims and edits across all pages.
  const lock=fn=>globalThis.navigator?.locks?navigator.locks.request('bjtu-script-files',fn):fn();
  async function claim(entry,startup){
    return lock(async()=>{
      const key=entry.key;
      const item=await files.get(key,await files.directories());
      if(!item||item.deleted||item.code!==entry.code||JSON.stringify(normalize(item.schedule))!==JSON.stringify(entry.schedule))return false;
      applyState(item,await chrome.storage.local.get(storageKeys(key)));
      if(!due(item,new Date(),startup))return false;
      if(item.schedule.type==='once')await chrome.storage.local.set({[enabledKey(key)]:false,[stateKey(key)]:Date.now()});
      else if(item.schedule.type!=='startup')await chrome.storage.local.set({[stateKey(key)]:Date.now()});
      return true;
    });
  }
  function start(run){
    let timer, busy=false, pending=false, disposed=false;
    async function check(startup=false){
      if(disposed)return;
      if(busy){pending=true;return;}
      busy=true;
      clearTimeout(timer);
      let next=new Date().setHours(24,0,0,0);
      try{
        for(const entry of await list()){
          if(!entry.enabled||background(entry))continue;
          const s=entry.schedule;
          if(due(entry,new Date(),startup)&&await claim(entry,startup)){
            entry.lastRun=Date.now();
            Promise.resolve(run(entry.code,s.type,entry.title)).catch(console.error);
          }
          if(s.type==='interval'&&entry.code.trim())next=Math.min(next,nextInterval(entry.lastRun||entry.created,s));
          if(s.type==='daily')next=Math.min(next,nextDaily(s,new Date()));
        }
      }finally{
        busy=false;
        if(!disposed)timer=setTimeout(wake,pending?0:Math.max(100,next-Date.now()));
        pending=false;
      }
    }
    const wake=()=>check().catch(console.error);
    chrome.storage.onChanged.addListener((changes,area)=>{
      if(area==='local'&&changed(changes))wake();
    });
    files.watch(wake);
    document.addEventListener('visibilitychange',wake);
    window.addEventListener('pagehide',()=>{disposed=true;clearTimeout(timer);},{once:true});
    return check(true);
  }
  const changed=changes=>!!changes[files.eventKey]||Object.keys(changes).some(k=>k.startsWith('apiScriptEnabled:'));
  globalThis.BjtuScriptLibrary={list,save,remove,reset,scripts,validateSchedule,notification,background,claim,due,nextInterval,nextDaily,start,changed,lock,dateKey,holidays,normalize};
})();
