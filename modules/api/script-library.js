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
  async function list(){
    const dirs=await files.directories();
    const keys=await files.keys(dirs);
    const runs=await chrome.storage.local.get(keys.map(stateKey));
    const result=await Promise.all(keys.map(async key=>{
      try{
        const item=await files.get(key,dirs);
        if(!item||item.deleted)return;
        item.schedule=normalize(item.schedule);
        item.lastRun=runs[stateKey(key)]||0;
        return item;
      }catch(error){console.warn('[bjtu] '+key,error);}
    }));
    return result.filter(Boolean);
  }
  async function save(key,data){
    const path=await files.save(key,data);
    if(!data.lastRun)await chrome.storage.local.remove(stateKey(key));
    return path;
  }
  async function remove(key,reset=false){
    await files.remove(key,reset);
    await chrome.storage.local.remove(stateKey(key));
  }
  async function reset(){
    const dirs=await files.directories();
    if(!dirs.scripts)return;
    for(const key of await files.keys(dirs))await remove(key,true);
  }
  async function startup(args={}){
    return lock('apiStartupScript',async()=>{
      const key='apiStartupScript';
      const item=await files.get(key,await files.directories());
      const result={enabled:!item.deleted&&item.enabled,code:item.code,...args};
      if(Object.keys(args).length)await save(key,{title:'启动脚本',schedule:{type:'startup'},...item,...result,deleted:false});
      return result;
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
  const lock=(key,fn)=>globalThis.navigator?.locks?navigator.locks.request('bjtu-script-'+key,fn):fn();
  async function claim(entry,startup){
    return lock(entry.key,async()=>{
      const key=entry.key;
      const item=await files.get(key,await files.directories());
      if(!item||item.deleted||item.code!==entry.code||JSON.stringify(normalize(item.schedule))!==JSON.stringify(entry.schedule))return false;
      item.lastRun=(await chrome.storage.local.get(stateKey(key)))[stateKey(key)];
      if(!due(item,new Date(),startup))return false;
      if(item.schedule.type==='once')await files.save(key,{...item,enabled:false});
      if(item.schedule.type!=='startup')await chrome.storage.local.set({[stateKey(key)]:Date.now()});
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
            Promise.resolve(run(entry.code,s.type)).catch(console.error);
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
  const changed=changes=>!!changes[files.eventKey];
  globalThis.BjtuScriptLibrary={list,save,remove,reset,startup,notification,background,claim,due,nextInterval,nextDaily,start,changed,lock,dateKey,holidays,normalize};
})();
