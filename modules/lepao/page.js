(async function () {
  'use strict';
  const api = globalThis.BjtuLepaoProtocol;
  const $ = id => document.getElementById('lepao'+id);
  if (new URLSearchParams(location.search).get('embedded') === '1') document.body.classList.add('lepao-page-embedded');
  const application = Object.freeze({appId:"wx5a2e1ff396785475",secret:"cdb20f1be2d3cac7f46664c742937a54"});
  $('AppId').value = application.appId;
  $('Secret').value = application.secret;
  let account,device,controller,qrUrl,disposeQrArt,page = 0,recordYear;
  let records = [];
  let disposed = false;
  let qrArtLoading=false,qrLoginStatus='';
  let sessionRevision = 0;
  const year = new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Shanghai'}).format(new Date());
  $('Year').value = year;
  const setState = (id,result,text) => { $(id+'State').dataset.result=result; $(id+'State').textContent=text; };
  function status(text,error = false) { $('Status').textContent=text; $('Status').dataset.error=String(error); }
  function sync() {
    const busy = !!controller;
    for (const id of ['Login','Forget','Provider','AppId','Secret','Year']) $(id).disabled=busy;
    if (globalThis.BjtuLepaoTaskUi?.blocksAccountChange()) for (const id of ['Login','Forget']) $(id).disabled=true;
    $('More').disabled=busy || !account || !page || !records.length;
    $('Upload').disabled=busy || !account || !$('UploadConsent').checked;
    $('Cancel').disabled=!busy;
  }
  function clearQr() {
    disposeQrArt?.();disposeQrArt=null;
    qrArtLoading=false;renderQrStatus();
    $('Qr').hidden=true; $('Qr').removeAttribute('src');
    if (qrUrl) URL.revokeObjectURL(qrUrl); qrUrl=null;
  }
  function renderQrStatus(){ $('QrStatus').textContent=qrArtLoading?'正在加载 QR-Art…':qrLoginStatus; }
  function setQrStatus(text){qrLoginStatus=text;renderQrStatus();}
  function showQr(blob) {
    clearQr();qrUrl=URL.createObjectURL(blob);$('Qr').src=qrUrl;$('Qr').hidden=false;setQrStatus('等待扫码…');
    disposeQrArt=globalThis.BjtuLepaoQrArt.enhance($('Qr'),blob,$('Provider').value,{onState:state=>{qrArtLoading=state==='loading';renderQrStatus();}});
  }
  async function run(kind,task) {
    if (controller || disposed) return;
    const current = new AbortController(); controller=current;
    const revision = sessionRevision;
    sync(); status('正在验证…'); setState(kind,'running','正在验证…');
    try {
      await task(current.signal,revision);
      current.signal.throwIfAborted();
      setState(kind,'passed',kind==='Login'?'已登录':'已通过'); status('验证通过');
      return true;
    } catch (error) {
      if(error.message==='乐跑登录已失效，请重新扫码'){
        await chrome.storage.local.remove('lepaoReminderCache');setState('Login','failed','登录已失效');
      }
      const cancelled = current.signal.aborted;
      if(kind==='Login')setQrStatus(cancelled?'扫码登录已取消':String(error.message||error));
      setState(kind,cancelled?'unverified':'failed',cancelled?'已取消，未验证':'未通过');
      status(cancelled?'验证已取消；已发出的远端请求可能已经完成':String(error.message || error),!cancelled);
      return false;
    } finally { if (controller===current) controller=null; if (kind==='Login') clearQr(); sync(); }
  }
  async function saveAccount(next,signal,revision) {
    signal.throwIfAborted();
    if (revision!==sessionRevision || disposed) throw new DOMException('已取消','AbortError');
    await chrome.storage.local.set({lepaoSession:next});
    account=next;
  }
  function showAccount() {
    const loggedIn=!!(account?.uid&&account.access_token);
    setState('Login',loggedIn?'passed':'unverified',loggedIn?'已登录':'未登录');
    $('Account').textContent=account ? JSON.stringify({姓名:account.name||account.nickname,UID:account.uid,学校ID:account.school_id||'待读取',学号:account.student_num||'待读取',协议设备:account.device_profile?.device_name},null,2) : '未登录';
  }
  function showRecords() {
    $('Records').replaceChildren();
    for (const row of records) {
      const tr=document.createElement('tr');
      const time=Number(row.start_time);
      for (const value of [Number.isFinite(time)&&time>0?new Date(time*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'—',row.distance??'—',row.used_time??'—',row.record_status??'待判定']) {
        const td=document.createElement('td'); td.textContent=String(value); tr.append(td);
      }
      $('Records').append(tr);
    }
  }
  async function login(){const success=await run('Login',async(signal,revision)=>{
    const provider=$('Provider').value;
    const state=value=>{
      const text={fetching:'正在获取二维码…',waiting:'等待扫码…',scanned:'已扫码，请在手机确认',ok:'授权成功，正在建立乐跑会话…',expired:'二维码已失效，请重新获取',cancelled:'已取消扫码授权，请重新获取'}[value];
      if(!text)return;
      setQrStatus(text);setState('Login','running',text);
    };
    state('fetching');
    const grant=provider==='qq' ? await BjtuLepaoLogin.qq(signal,showQr,state) : await BjtuLepaoLogin.wechat({appId:$('AppId').value.trim(),secret:$('Secret').value.trim()},signal,showQr,state);
    await BjtuLepaoTask.locked(async()=>{
      if (BjtuLepaoTask.active(await BjtuLepaoTask.read())) throw new Error('请先处理当前任务，再切换登录账号');
      const next=await api.login(grant,device,signal);
      await saveAccount(next,signal,revision);
    });
    setQrStatus('扫码授权与乐跑登录均成功'); showAccount();
    records=[];page=0;showRecords(); setState('Read','unverified','未验证');setState('Upload','unverified','未验证');
  });if(success&&account&&!disposed)await loadAccount();}
  $('Login').onclick=login;
  async function read(nextPage) {
    return run('Read',async(signal,revision)=>{
      const selected=Number($('Year').value);
      if (!Number.isInteger(selected)||selected<2000||selected>2200) throw new Error('请输入 2000—2200 的年份');
      if (!nextPage || selected!==recordYear) {
        page=0;records=[];showRecords();
        const next=await api.accountInfo(account,signal);
        await saveAccount(next,signal,revision); showAccount(); recordYear=selected;
      }
      const rows=await api.records(account,selected,page+1,signal);
      signal.throwIfAborted();
      if (rows.some(row=>row.uid!=null&&String(row.uid)!==account.uid)) throw new Error('记录与当前账号不一致');
      records.push(...rows); page++; showRecords();
      $('RecordStatus').textContent=`已读取第 ${page} 页，共 ${records.length} 条${rows.length?'':'；已到末尾'}`;
      if (!rows.length) page=0;
    });
  }
  async function loadAccount(){
    if(!await read(false))return;
    if(account&&!disposed)await globalThis.BjtuLepaoTaskUi.ready;
    if(account&&!disposed)await globalThis.BjtuLepaoTaskUi.loadZones();
  }
  $('More').onclick=()=>read(true);
  $('Year').onchange=()=>read(false);
  $('Upload').onclick=()=>run('Upload',async(signal)=>{
    if (!$('UploadConsent').checked) throw new Error('请先确认允许上传测试对象');
    const result=await api.uploadProbe(account,signal);
    $('UploadResult').textContent=JSON.stringify(result,null,2);
  });
  $('Cancel').onclick=()=>controller?.abort();
  $('UploadConsent').onchange=sync;
  $('Provider').onchange=()=>{clearQr();$('Wechat').hidden=$('Provider').value!=='wechat';if(!account)void login();};
  $('Forget').onclick=async()=>{
    try {
      await BjtuLepaoTask.locked(async()=>{
        if (BjtuLepaoTask.active(await BjtuLepaoTask.read())) throw new Error('请先处理当前任务，再清除登录状态');
        sessionRevision++;account=null;records=[];page=0;clearQr();showAccount();showRecords();
        for (const id of ['Login','Read','Upload']) setState(id,'unverified','未验证');
        await chrome.storage.local.remove('lepaoSession');status('已清除本模块登录状态，未更改其他平台或 QQ 网站的 Cookie');
      });
    } catch(error) { status(error.message,true); }
    sync();
    if(!account&&!disposed)void login();
  };
  globalThis.addEventListener('lepao-task-state-changed',sync);
  const onStorage=(changes,area)=>{
    if(area==='local'&&changes.lepaoSession){
      const next=changes.lepaoSession.newValue||null;
      if(account?.uid!==next?.uid){records=[];page=0;showRecords();}
      account=next;showAccount();sync();
    }
  };
  chrome.storage.onChanged.addListener(onStorage);
  window.addEventListener('pagehide',()=>{disposed=true;sessionRevision++;controller?.abort();clearQr();$('Secret').value='';chrome.storage.onChanged.removeListener(onStorage);globalThis.removeEventListener('lepao-task-state-changed',sync);});
  try {
    const stored=await chrome.storage.local.get(['lepaoSession','lepaoDevice']);
    account=stored.lepaoSession || null;
    device=account?.device_profile || stored.lepaoDevice || api.profile();
    if (!stored.lepaoDevice) await chrome.storage.local.set({lepaoDevice:device});
    showAccount();sync();
    if(account)await loadAccount();else await login();
  } catch {status('读取本地会话失败，请重新加载页面',true);}
})();
