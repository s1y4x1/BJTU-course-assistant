(function initApiOptions(global) {
  'use strict';

  let initialized = false;
  let setMessage = (...args) => global.BjtuOptionsMessage.show(...args);
  let resetScripts;

  function setStartupStatus(message) {
    const status = document.getElementById('apiStartupStatus');
    if (status) status.textContent = message;
  }

  function renderHistory() {
    const host = document.getElementById('apiExecutionHistory');
    if (!host || !global.BjtuExecutionHistory) return;
    const entries = global.BjtuExecutionHistory.read();
    host.replaceChildren();
    document.getElementById('apiExecutionHistoryClear').disabled = !entries.length;
    if (!entries.length) { host.textContent = '暂无执行记录'; return; }
    for (const entry of entries.slice().reverse()) {
      const details = document.createElement('details'); details.className = 'api-history-entry';
      const summary = document.createElement('summary');
      const stamp = global.BjtuDateTime?.format(entry.recordedAt) || new Date(entry.recordedAt).toLocaleString();
      summary.textContent = `${stamp} · ${entry.mode || '未知环境'} · ${entry.outcome?.ok === true ? '成功' : '失败'}${entry.source === 'startup' ? ' · 启动脚本' : ''}`;
      const code = document.createElement('pre'); code.textContent = entry.code || '未记录代码';
      const result = document.createElement('pre'); result.textContent = JSON.stringify(entry.outcome, null, 2) ?? '无结果';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'api-history-delete'; remove.textContent = '删除';
      remove.addEventListener('click', () => {
        try { global.BjtuExecutionHistory.remove(entry); }
        catch (error) { setMessage(`删除失败：${error.message}`, false); }
      });
      details.append(summary, code, result, remove); host.append(details);
    }
  }

  const timings={startup:'每次打开全屏页面',once:'仅执行一次',yearly:'每年',monthly:'每月',weekly:'每周',daily:'每天',holiday:'节假日',interval:'每隔'};
  const units={second:'秒',minute:'分',hour:'时',day:'天',week:'周',month:'月',year:'年'};
  function control(tag,attrs={},choices){
    const node=Object.assign(document.createElement(tag),attrs);
    if(choices)for(const [value,label] of Object.entries(choices))node.add(new Option(label,value));
    return node;
  }
  function describe(s){
    if(s.type==='yearly')return '每年 '+s.dates.join('、');
    if(s.type==='date')return s.from+(s.to&&s.to!==s.from?' 至 '+s.to:'');
    if(s.type==='interval')return '每 '+s.count+' '+units[s.unit];
    if(s.type==='holiday')return s.holidays.map(id=>global.BjtuScriptLibrary.holidays[id]).join('、');
    if(s.type==='weekly')return '每周'+s.weekdays.map(i=>'日一二三四五六'[i]).join('、');
    if(s.type==='monthly')return '每月 '+s.days.join('、')+' 日';
    if(s.type==='daily')return '每天 '+s.times.join('、');
    return timings[s.type];
  }
  async function initScripts(){
    const lib=global.BjtuScriptLibrary;
    const host=document.getElementById('apiScripts');
    const rows=new Map();
    async function addRow(item,fresh=false){
      const key=item.key;
      const row=control('details',{className:'api-history-panel',open:fresh});
      const summary=control('summary');
      const title=control('strong',{textContent:item.title});
      const stamp=control('span',{className:'api-startup-status'});
      const enabled=control('input',{type:'checkbox',checked:item.enabled});
      const toggle=control('label',{className:'api-startup-toggle'});
      toggle.append(enabled,'启用');
      toggle.onclick=e=>e.stopPropagation();
      summary.append(title,stamp,toggle);
      const name=control('input',{className:'script-name',value:item.title,placeholder:'脚本名称'});
      const type=control('select',{ariaLabel:'执行时机'},timings);
      if(item.schedule.type==='date')type.add(new Option('指定年份日期','date'));
      type.value=item.schedule.type;
      const fields=control('div',{className:'script-fields'});
      const hint=control('div',{className:'api-startup-status'});
      const code=control('textarea',{className:'api-code-editor',rows:6,spellcheck:false,ariaLabel:'脚本代码',value:item.code});
      const remove=control('button',{className:'api-history-delete',type:'button',textContent:'删除'});
      const error=control('span',{role:'status'});
      const path=control('div',{className:'api-startup-status',textContent:item.path});
      row.append(summary,name,fields,hint,path,code,remove,error);
      host.append(row);
      let timer,dirty=false,revision=0;
      function setup(s){
        fields.replaceChildren('执行时机',type);
        hint.textContent='使用 app 环境，页面未打开时等待下次打开。';
        function input(id,value,kind='text'){
          const el=control('input',{type:kind});
          el.name=id;el.value=value;fields.append(el);return el;
        }
        function multiple(key,choices,selected){
          const group=control('div',{className:'script-choices',role:'group',ariaLabel:timings[s.type]});
          group.dataset.key=key;
          for(const [value,text] of choices){
            const label=control('label',{className:'api-startup-toggle'});
            label.append(control('input',{type:'checkbox',value,checked:selected.includes(value)}),text);
            group.append(label);
          }
          fields.append(group);
          hint.textContent='可多选，命中多个条件时当天只执行一次。';
        }
        function points(yearly){
          const label=yearly?'日期':'时间';
          const add=control('button',{type:'button',textContent:'添加'+label});
          fields.append(add);
          function append(value){
            const wrap=control('span',{className:'api-startup-toggle'});
            const el=control('input',{type:yearly?'text':'time',value,ariaLabel:label});
            if(yearly){el.placeholder='MM-DD';el.size=5;el.maxLength=5;}
            const del=control('button',{type:'button',textContent:'×',ariaLabel:'移除'+label});
            del.onclick=()=>{
              if(fields.querySelectorAll('input').length===1)return;
              wrap.remove();edit({target:del});
            };
            wrap.append(el,del);add.before(wrap);
            return el;
          }
          for(const value of (yearly?s.dates:s.times)||[yearly?lib.dateKey(new Date()).slice(5):'08:00'])append(value);
          add.onclick=()=>append('').focus();
          hint.textContent=yearly?'按 MM-DD 填写，可添加多个不连续的日期。':'每个时间点执行一次。错过多个时间点时，只补执行一次。';
        }
        switch(s.type){
          case 'yearly':points(true);break;
          case 'date':{
            const from=s.from||lib.dateKey(new Date());
            input('from',from);fields.append('至');input('to',s.to||'').placeholder='可留空';
            hint.textContent='填写 YYYY-MM-DD，结束日期可留空。范围内每天执行一次。';break;
          }
          case 'daily':points(false);break;
          case 'holiday':multiple('holidays',Object.entries(lib.holidays),s.holidays||['eve','spring']);break;
          case 'weekly':multiple('weekdays',[1,2,3,4,5,6,0].map(i=>[i,'星期'+'日一二三四五六'[i]]),s.weekdays||[1]);break;
          case 'monthly':
            multiple('days',Array.from({length:31},(_,i)=>[i+1,(i+1)+'日']),s.days||[1]);
            hint.textContent='可多选，当天尽早执行，不存在的日期跳过。';break;
          case 'interval':{
            input('count',s.count||1,'number').min=1;
            const unit=control('select',{name:'unit'},units);
            unit.value=s.unit||'hour';fields.append(unit);break;
          }
          case 'once':hint.textContent='下次打开全屏页面时执行一次，随后自动停用。';break;
        }
      }
      setup(item.schedule);
      stamp.textContent=describe(item.schedule);
      function read(){
        const s={type:type.value};
        for(const el of fields.querySelectorAll('[name]'))s[el.name]=el.value.trim();
        if(s.type==='interval'&&(!Number.isSafeInteger(+s.count)||+s.count<1||!Number.isFinite(lib.nextInterval(Date.now(),s))))throw Error('请填写有效的正整数间隔');
        const group=fields.querySelector('.script-choices');
        if(group){
          const values=Array.from(group.querySelectorAll('input:checked'),el=>s.type==='holiday'?el.value:Number(el.value));
          if(!values.length)throw Error('请至少勾选一项');
          s[group.dataset.key]=values;
        }
        if(s.type==='daily'||s.type==='yearly'){
          const values=Array.from(fields.querySelectorAll('input'),el=>el.value.trim());
          if(s.type==='daily'){
            if(values.some(v=>!v))throw Error('请选择时间');
            s.times=[...new Set(values)].sort();
          }else{
            if(values.some(v=>!/^\d\d-\d\d$/.test(v)||lib.dateKey(new Date('2000-'+v+'T12:00'))!=='2000-'+v))throw Error('请按 MM-DD 填写有效日期');
            s.dates=[...new Set(values)].sort();
          }
        }
        if(s.type==='date'){
          const valid=v=>{
            const date=v.length===5?'2000-'+v:v;
            return /^\d{4}-\d\d-\d\d$/.test(date)&&lib.dateKey(new Date(date+'T12:00'))===date;
          };
          if(!valid(s.from)||s.to&&(!valid(s.to)||s.to.length!==s.from.length||s.from.length===10&&s.from>s.to))throw Error('请检查起止日期及格式');
        }
        return s;
      }
      async function save(){
        clearTimeout(timer);
        if(!dirty)return;
        const rev=revision;
        try{
          const schedule=read();
          const data={title:name.value.trim()||'未命名脚本',enabled:enabled.checked,code:code.value,schedule};
          await lib.lock(key,async()=>{
            const previous=item;
            if(rev!==revision)return;
            const before=lib.normalize(previous.schedule||item.schedule);
            const restart=Object.keys(schedule).some(k=>String(schedule[k])!==String(before[k]))||(!item.enabled&&data.enabled);
            data.created=restart?Date.now():previous.created||Date.now();
            data.lastRun=restart?0:previous.lastRun||0;
            data.path=await lib.save(key,data);
            path.textContent=data.path;
          });
          if(rev!==revision)return;
          item=data;dirty=false;error.textContent='';title.textContent=data.title;stamp.textContent=describe(schedule);
          setStartupStatus('已自动保存');
        }catch(e){error.textContent=' 未保存：'+e.message;}
      }
      function edit(e){
        if(e.target===type)setup({type:type.value});
        dirty=true;revision++;clearTimeout(timer);
        timer=setTimeout(save,e.target===code||e.target===name?300:0);
      }
      row.addEventListener('input',edit);
      row.addEventListener('focusout',save);
      remove.onclick=async()=>{
        if(!confirm('删除「'+title.textContent+'」？'))return;
        revision++;dirty=false;clearTimeout(timer);
        try{await lib.lock(key,()=>lib.remove(key));rows.delete(key);row.remove();}
        catch(e){error.textContent=e.message;}
      };
      rows.set(key,{save,dispose(){revision++;dirty=false;clearTimeout(timer);row.remove();},sync(config){
        if(dirty)return;
        if(!config){row.remove();rows.delete(key);return;}
        if(JSON.stringify(config.schedule)!==JSON.stringify(item.schedule)){
          type.value=config.schedule.type;setup(config.schedule);stamp.textContent=describe(config.schedule);
        }
        item=config;
        path.textContent=item.path;
        title.textContent=name.value=item.title;
        enabled.checked=item.enabled;
        if(code.value!==item.code)code.value=item.code;
      }});
      if(fresh)name.select();
    }
    async function render(){
      for(const item of await lib.list())await addRow(item);
      setStartupStatus((await global.BjtuScriptFiles.directories()).scripts
        ? '编辑后自动保存至 modules/api/scripts/。单独调用 reminder.send(JSON) 的定时脚本可在后台执行。'
        : '请先在「更新」中授权扩展安装目录，以便编辑和监听本地脚本。');
    }
    document.getElementById('apiAddScript').onclick=async()=>{
      const key='apiCustomScript'+crypto.randomUUID();
      const item={key,title:'新脚本',enabled:true,schedule:{type:'once'},code:'',created:Date.now()};
      try{
        item.path=await lib.save(key,item);
        if(!rows.has(key))await addRow(item,true);
      }catch(e){setStartupStatus(e.message);}
    };
    global.addEventListener('pagehide',()=>rows.forEach(row=>row.save()));
    let timer;
    function sync(){
      clearTimeout(timer);
      timer=setTimeout(async()=>{
        try{
          const items=await lib.list();
          for(const [key,row] of rows)row.sync(items.find(item=>item.key===key));
          for(const item of items)if(!rows.has(item.key))await addRow(item);
        }catch(error){setStartupStatus(error.message);}
      },150);
    }
    resetScripts=async()=>{await lib.reset();sync();};
    await render();
    global.BjtuScriptFiles.watch(sync);
    chrome.storage.onChanged.addListener((changes,area)=>{
      if(area==='local'&&lib.changed(changes))sync();
    });
  }

  async function initScriptAndHistory() {
    await global.__bjtuApiReady;
    await initScripts();
    global.addEventListener('bjtu-execution-history-change', renderHistory);
    global.addEventListener('storage', event => {
      if (event.key === global.BjtuExecutionHistory?.storageKey || event.key === null) renderHistory();
    });

    document.getElementById('apiExecutionHistoryClear').addEventListener('click', () => {
      try { global.BjtuExecutionHistory.clear(); }
      catch (error) { setMessage(`清空失败：${error.message}`, false); }
    });
    renderHistory();
  }

  async function refresh() {
    const response = await global.BjtuApiOperationsUi.refresh({ showLoading: true });
    if (response?.ok !== true) {
      setMessage(`操作加载失败：${response?.message || response?.error || '通信失败'}`, false);
    }
    return response;
  }

  function init(context) {
    if (initialized) return;
    initialized = true;
    setMessage = typeof context?.setMessage === 'function' ? context.setMessage : setMessage;
    document.addEventListener('bjtuApiOperationsPersisted', (event) => {
      const ok = event?.detail?.ok === true;
      setMessage(ok ? '已保存' : '保存失败', ok);
    });
    return Promise.all([
      refresh().catch(error => setMessage(`操作加载失败：${String(error?.message || error)}`, false)),
      initScriptAndHistory().catch(error => {
        setStartupStatus(`读取失败：${String(error?.message || error)}`);
        setMessage(`启动脚本与执行历史加载失败：${String(error?.message || error)}`, false);
      })
    ]);
  }

  async function reset() {
    await resetScripts?.();
    const response = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({
          type: 'BJTUCA_OPERATION_SETTINGS_SET',
          payload: { enabledOperations: null, alwaysAllowedOperations: [] }
        }, (result) => {
          const error = chrome.runtime.lastError;
          resolve(error ? { ok: false, message: error.message } : (result || {}));
        });
      } catch (error) {
        resolve({ ok: false, message: String(error?.message || error) });
      }
    });
    if (response?.ok !== true) {
      setMessage(`重置失败：${response?.message || response?.error || '通信失败'}`, false);
      return;
    }
    if (initialized) await refresh();
  }

  global.BjtuApiOptions = { init, reset };
  global.BjtuOptionsModules?.register('api', global.BjtuApiOptions);

  // 独立页面自行启动；聚合选项页仍由 BjtuOptionsModules 统一初始化。
  const initStandalone = () => {
    if (document.body?.matches('.module-options-standalone[data-options-module="api"]')) {
      void init();
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStandalone, { once: true });
  } else {
    initStandalone();
  }
})(globalThis);
