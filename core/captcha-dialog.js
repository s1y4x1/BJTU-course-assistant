(function(global){
  let pending;
  function open({feature='ve'}={}){
    if(pending)return pending;
    const dialog=document.createElement('dialog'),frame=document.createElement('iframe'),close=document.createElement('button');
    const heading=document.createElement('div');heading.textContent=`自动识别填充${feature==='ecard'?'一卡通':' VE '}验证码`;
    dialog.style.cssText='padding:16px;border:1px solid #888;border-radius:10px;background:var(--bjtu-color-background,#fff);color:var(--bjtu-text-color,inherit);width:min(560px,90vw);max-height:85vh';
    close.textContent='×';close.type='button';close.style.cssText='float:right';
    frame.style.cssText='width:100%;height:65vh;border:0';frame.title=heading.textContent;
    frame.src=chrome.runtime.getURL(`modules/captcha/options.html?embedded=1&feature=${feature}`);
    dialog.append(close,heading,frame);document.body.append(dialog);
    pending=new Promise(resolve=>{
      let completed=false;
      const onMessage=event=>{
        if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.type!=='BJTU_CAPTCHA_DOWNLOAD_READY')return;
        completed=true;dialog.close();
      };
      global.addEventListener('message',onMessage);
      close.onclick=()=>dialog.close();
      dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
      dialog.addEventListener('close',()=>{global.removeEventListener('message',onMessage);dialog.remove();pending=null;resolve({opened:true,completed});},{once:true});
      dialog.showModal();
    });return pending;
  }
  global.BjtuCaptchaDialog={open};
})(globalThis);
