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
    if(s.type==='spring')return {type:'holiday',holidays:['eve','spring']};
    if(s.type==='weekly'&&!s.weekdays)return {type:'weekly',weekdays:[Number(s.weekday)]};
    if(s.type==='monthly'&&!Array.isArray(s.days))return {type:'monthly',days:String(s.days).split(/[,，\s]+/).map(Number)};
    return s;
  }
  const defaults = [
    ['apiStartupScript','启动脚本',{type:'startup'},''],
    ['apiGrayScript','黑白纪念',{type:'date',from:'12-13',to:'12-13'},null],
    ['apiChristmasScript','圣诞主题',{type:'date',from:'12-24',to:'12-25'},"await chrome.storage.local.set({appearanceSkin:'christmas'});"],
    ['apiSpringScript','新春主题',{type:'holiday',holidays:['eve','spring']},"await chrome.storage.local.set({appearanceSkin:'spring'});"],
    ['apiPaymentScript','校园网缴费提醒',{type:'monthly',days:[1]},'await reminder.send({"title":"校园网缴费提醒","message":"新的一月开始了，请记得缴纳校园网费用。"});'],
    ['apiProactiveScript','AI 助手主动消息',{type:'startup'},'await sendProactiveMessage();']
  ].map(([key,title,schedule,code])=>({key,title,schedule,code,enabled:true}));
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
  function due(entry,now,startup){
    const s=normalize(entry.schedule), day=dateKey(now);
    if (!entry.enabled || !entry.code?.trim()) return false;
    if (s.type==='startup' || s.type==='once') return startup;
    if (s.type==='interval') return now.getTime()>=nextInterval(entry.lastRun || entry.created,s);
    if (entry.lastRun && dateKey(new Date(entry.lastRun))===day) return false;
    if (s.type==='holiday') return holidayMatches(now,s.holidays);
    if (s.type==='date'){
      const current=s.from?.length===5?day.slice(5):day;
      const end=s.to||s.from;
      return s.from<=end ? current>=s.from&&current<=end : current.length===5&&(current>=s.from||current<=end);
    }
    if (s.type==='daily') return now.toTimeString().slice(0,5)>=s.time;
    if (s.type==='weekly') return s.weekdays.includes(now.getDay());
    if (s.type==='monthly') return s.days.includes(now.getDate());
    return false;
  }
  const index='apiExtraScripts';
  let gray;
  async function list(){
    const ids=(await chrome.storage.local.get(index))[index] || [];
    const stored=await chrome.storage.local.get([...defaults.map(e=>e.key),...ids,'llmProactiveOnStartup','llmProactiveIntervalEnabled','llmProactiveIntervalMinutes','apiProactiveIntervalScript']);
    const result=[];
    for (const def of [...defaults,...ids.map(key=>({key}))]){
      const config=stored[def.key];
      if(config?.deleted||(!def.schedule&&!config))continue;
      const item={...def,...config};
      item.schedule=normalize(item.schedule);
      if(item.key==='apiProactiveScript' && !config && stored.llmProactiveOnStartup===false)item.enabled=false;
      if(item.key==='apiPaymentScript' && !config?.schedule && item.code.startsWith('{'))item.code='await reminder.send('+item.code+');';
      result.push(item);
    }
    if(stored.llmProactiveIntervalEnabled && !stored.apiProactiveIntervalScript?.deleted){
      const key='apiProactiveIntervalScript';
      const config=stored[key]||{enabled:true,title:'AI 助手定时主动消息',code:'await sendProactiveMessage();',
        schedule:{type:'interval',count:stored.llmProactiveIntervalMinutes||30,unit:'minute'},created:Date.now()};
      if(!stored[key])await chrome.storage.local.set({[key]:config});
      result.push({...config,key});
    }
    return result;
  }
  async function source(item){
    if(item.code!=null)return item.code;
    if(!gray){
      const r=await fetch(chrome.runtime.getURL('modules/api/scripts/grayscale.js'));
      if(!r.ok)throw Error('无法读取黑白纪念脚本');
      gray=await r.text();
    }
    return gray;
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
      const saved=(await chrome.storage.local.get(entry.key))[entry.key];
      const item={...entry,...saved};
      item.schedule=normalize(item.schedule);
      if(item.key==='apiPaymentScript'&&!saved?.schedule)item.code=entry.code;
      if(item.deleted||item.code!==entry.code||item.schedule.type!==entry.schedule.type)return false;
      if(!due(item,new Date(),startup))return false;
      if(item.schedule.type!=='startup'){
        const patch={...saved,lastRun:Date.now(),enabled:true};
        if(item.schedule.type==='once')patch.enabled=false;
        await chrome.storage.local.set({[entry.key]:patch});
      }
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
          entry.code=await source(entry);
          const s=entry.schedule;
          if(due(entry,new Date(),startup)&&await claim(entry,startup)){
            entry.lastRun=Date.now();
            Promise.resolve(run(entry.code,s.type)).catch(console.error);
          }
          if(s.type==='interval'&&entry.code.trim())next=Math.min(next,nextInterval(entry.lastRun||entry.created,s));
          if(s.type==='daily'){
            const [h,m]=s.time.split(':').map(Number), time=new Date().setHours(h,m,0,0);
            if(time>Date.now())next=Math.min(next,time);
          }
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
    document.addEventListener('visibilitychange',wake);
    window.addEventListener('pagehide',()=>{disposed=true;clearTimeout(timer);},{once:true});
    return check(true);
  }
  const changed=changes=>Object.keys(changes).some(key=>key===index||key==='apiProactiveIntervalScript'||key.startsWith('apiCustomScript')||defaults.some(d=>d.key===key));
  globalThis.BjtuScriptLibrary={defaults,index,list,source,notification,background,claim,due,nextInterval,start,changed,lock,dateKey,holidays,normalize};
})();
