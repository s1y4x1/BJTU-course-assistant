/* Read-only automatic-update progress for every user-facing extension page. */
(function(global) {
  'use strict';
  if (global.__bjtuAutomaticUpdateObserver || global.top !== global || !global.chrome?.runtime?.getURL) return;
  const own=new URL(chrome.runtime.getURL('/'),location.href),page=new URL(location.href);
  if (own.protocol!==page.protocol || own.host!==page.host || /\/(?:offscreen|background|sandbox)(?:[/.]|$)/i.test(page.pathname)) return;
  global.__bjtuAutomaticUpdateObserver=true;
  const key='backgroundAutoUpdateStatus';
  let status=null,cardPromise=null,revision=0,dismissed='',disposed=false;
  const active=()=>document.visibilityState==='visible' && document.hasFocus();
  const port=chrome.runtime.connect({name:'bjtu-update-page'});
  port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;});
  const respondActive=(message,sender,respond)=>{
    if(sender.id===chrome.runtime.id && message?.type==='BJTU_UPDATER_PAGE_ACTIVE' && active())respond({active:true});
  };
  chrome.runtime.onMessage.addListener(respondActive);
  async function card() {
    return cardPromise ||= (async()=>{
      if(document.readyState==='loading')await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
      if(disposed)return null;
      for(const file of ['modules/updater/app.css','UI/file-size-emphasis.css']) {
        if([...document.querySelectorAll('link[rel="stylesheet"]')].some(link=>link.href===chrome.runtime.getURL(file)))continue;
        await new Promise((resolve,reject)=>{
          const link=document.createElement('link');link.rel='stylesheet';link.href=chrome.runtime.getURL(file);
          link.onload=resolve;link.onerror=()=>{link.remove();reject(new Error('无法加载更新进度样式'));};document.head.append(link);
        });
      }
      if(!global.BjtuFileSizeEmphasis)await new Promise((resolve,reject)=>{
        const script=document.createElement('script');script.src=chrome.runtime.getURL('UI/file-size-emphasis.js');
        script.onload=resolve;script.onerror=reject;document.head.append(script);
      });
      const response=await fetch(chrome.runtime.getURL('modules/updater/app.html'));
      if(!response.ok)throw new Error(`更新进度界面 HTTP ${response.status}`);
      const parsed=new DOMParser().parseFromString(await response.text(),'text/html');
      const modal=parsed.getElementById('version-download-modal');
      for(const element of [modal,...modal.querySelectorAll('[id]')])element.id='automatic-'+element.id;
      modal.classList.add('version-download-floating');modal.style.display='none';
      const part=name=>modal.querySelector('#automatic-version-download-'+name);
      for(const name of ['minimize','retry','open-extensions','refresh'])part(name).style.display='none';
      modal.querySelector('.version-download-details')?.remove();
      part('close').style.display='';
      part('close').addEventListener('click',()=>{dismissed=status?.ownerId || '';modal.style.display='none';});
      part('refresh').textContent='重新加载';
      part('refresh').addEventListener('click',async()=>{
        part('refresh').disabled=true;
        try {
          const response=await chrome.runtime.sendMessage({type:'BJTU_UPDATER_RELOAD'});
          if(!response?.ok)throw new Error(response?.message || '未能重新加载扩展');
        }catch(error){part('body').textContent=error.message;part('refresh').disabled=false;}
      });
      document.body.append(modal);
      return {modal,part};
    })().catch(error=>{cardPromise=null;throw error;});
  }
  async function render() {
    const current=++revision,value=status;
    if(!value?.automatic || !['downloading','installing','awaiting-reload','error'].includes(value.status)) {
      if(cardPromise)(await cardPromise)?.modal.style.setProperty('display','none');
      return;
    }
    const view=await card();
    if(disposed || current!==revision || !view)return;
    const {modal,part}=view;
    modal.style.display=dismissed===value.ownerId?'none':'flex';
    part('refresh').style.display=value.status==='awaiting-reload'?'':'none';
    part('actions').style.display=value.status==='awaiting-reload'?'flex':'none';
    if(value.status==='error') {
      part('title').textContent='后台更新失败';part('body').textContent=value.error || '请检查更新设置后重试';
      part('status').textContent='';part('progress').style.display='none';return;
    }
    if(value.status==='awaiting-reload') {
      part('title').textContent='更新文件已覆盖解压';
      part('body').textContent='重新加载扩展后生效；您可以先继续使用当前页面。';
      part('status').textContent='已完成';part('progress').style.display='none';
      return;
    }
    const download=value.status==='downloading';
    const loaded=Math.max(0,Number(download?value.loaded:value.completedBytes)||0);
    const total=Math.max(0,Number(download?value.total:value.totalBytes)||0);
    const fraction=total>0?Math.min(1,loaded/total):null;
    part('title').textContent=download?'正在后台下载更新压缩包':value.preparing?'正在后台解压更新包':value.clean?'正在后台进行全新安装':'正在后台覆盖更新';
    part('body').textContent=value.preparing?'正在核对待写入的文件…':value.clearing?'正在清理扩展安装目录（保留 downloads/）…':'更新由后台完成，不会自动刷新正在使用的页面。';
    part('status').replaceChildren();
    if(!download && !value.preparing)part('status').append(`正在写入 ${value.completed || 0} / ${value.total || 0} · `);
    for(const [index,bytes] of [loaded,total].entries()) {
      if(index)part('status').append(' / ');
      if(index && !total){part('status').append('总大小未知');continue;}
      const size=document.createElement('span');size.textContent=global.BjtuFileSizeEmphasis.formatBytes(bytes);
      size.className='file-size-emphasis';global.BjtuFileSizeEmphasis.applyBytes(size,bytes);part('status').append(size);
    }
    part('progress').style.display='';
    part('progress').classList.toggle('indeterminate',fraction===null || value.clearing===true);
    part('progress').setAttribute('aria-valuenow',String(Math.floor((fraction || 0)*100)));
    part('progress-bar').style.width=`${(fraction || 0)*100}%`;
  }
  const observe=(value)=>{status=value;void render().catch(error=>console.warn('[bjtu] automatic update progress:',error));};
  const changed=(changes,area)=>{if(area==='local'&&changes[key])observe(changes[key].newValue);};
  chrome.storage.onChanged.addListener(changed);
  const initialRevision=revision;
  void chrome.storage.local.get(key).then(stored=>{if(revision===initialRevision)observe(stored[key]);});
  global.BjtuAutomaticUpdateProgress={show(){
    if(!status?.automatic || !['downloading','installing','awaiting-reload'].includes(status.status))return false;
    dismissed='';void render();return true;
  }};
  global.addEventListener('pagehide',()=>{
    disposed=true;port.disconnect();chrome.storage.onChanged.removeListener(changed);chrome.runtime.onMessage.removeListener(respondActive);
  },{once:true});
})(globalThis);
