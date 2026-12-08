(function(global){
  'use strict';
  let pending;
  async function show({feature='ve'}={}){
    if(global.BjtuModuleRegistry?.loadStyle)await global.BjtuModuleRegistry.loadStyle('UI/markdown-vendor-editor.css');
    else {
      const link=document.createElement('link');link.rel='stylesheet';
      link.href=chrome.runtime.getURL('UI/markdown-vendor-editor.css');document.head.append(link);
    }
    const panel=document.createElement('div'),card=document.createElement('div'),header=document.createElement('div');
    const frame=document.createElement('iframe'),close=document.createElement('button'),heading=document.createElement('div');
    panel.className='version-modal-mask markdown-vendor-dialog captcha-download-dialog';
    panel.setAttribute('role','dialog');panel.setAttribute('aria-labelledby','captcha-download-title');
    card.className='version-modal-card';header.className='version-modal-header';heading.className='version-download-title';
    heading.id='captcha-download-title';heading.textContent=feature==='ve'?'VE 验证码':feature==='campusnet'?'校园网自助服务系统验证码':feature==='sso'?'SSO 验证码':'一卡通验证码';
    close.textContent='稍后';close.type='button';close.className='markdown-vendor-dialog-close';
    frame.style.cssText='display:block;width:100%;height:120px;border:0';frame.title=heading.textContent;
    frame.src=chrome.runtime.getURL(`modules/captcha/options.html?embedded=1&feature=${feature}`);
    header.append(heading,close);card.append(header,frame);panel.append(card);
    return new Promise(resolve=>{
      let observer,innerDocument;
      const finish=completed=>{
        observer?.disconnect();global.removeEventListener('message',onMessage);global.removeEventListener('keydown',onKey,true);
        innerDocument?.removeEventListener('keydown',onKey,true);panel.remove();resolve({opened:true,completed});
      };
      const onKey=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(false);}};
      const onMessage=event=>{
        if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.type!=='BJTU_CAPTCHA_DOWNLOAD_READY')return;
        finish(true);
      };
      frame.addEventListener('load',()=>{
        innerDocument=frame.contentDocument;if(!innerDocument)return;
        innerDocument.body.style.cssText+=';margin:0;padding:0;min-height:0;background:transparent';
        const section=innerDocument.querySelector('[data-options-fragment]') || innerDocument.body;
        section.style.cssText+=';border:0;padding:0;background:transparent';
        const resize=()=>{frame.style.height=`${Math.ceil(section.getBoundingClientRect().height)+2}px`;};
        observer=new ResizeObserver(resize);observer.observe(section);resize();
        innerDocument.addEventListener('keydown',onKey,true);
      },{once:true});
      global.addEventListener('message',onMessage);global.addEventListener('keydown',onKey,true);
      close.onclick=()=>finish(false);document.body.append(panel);
    });
  }
  function open(options){
    return pending ||= show(options).finally(()=>{pending=null;});
  }
  global.BjtuCaptchaDialog={open};
})(globalThis);
