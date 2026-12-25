(function () {
  'use strict';
  const sso = location.hostname === 'sso.bjtu.edu.cn';
  const key = sso ? 'ssoCaptchaRecognitionEnabled' : 'ecardCaptchaRecognitionEnabled';
  const selector = sso
    ? 'input.captcha-input-box, .captcha-input-box input, input#captcha-input-box, #captcha-input-box input'
    : '#useryzm';
  let enabled = false, serial = 0;
  let processed = new WeakMap();
  async function fill() {
    if (!enabled) return;
    const input = [...document.querySelectorAll(selector)].find(node=>node.getClientRects().length);
    if (!input) return;
    let parent = input.parentElement, image;
    for (let i=0; parent && i<4 && !image; i++,parent=parent.parentElement) image=parent.querySelector('img');
    if (!image || !image.complete || !image.naturalWidth || !input.getClientRects().length) return;
    const source=image.src, initial=input.value;
    if (processed.get(image)===source) return;
    processed.set(image,source);
    const version=++serial;
    try {
      const canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
      canvas.getContext('2d').drawImage(image,0,0);
      const result=await chrome.runtime.sendMessage({type:'DDDD_CAPTCHA_RECOGNIZE',imageUrl:canvas.toDataURL('image/png')});
      if (!enabled || version!==serial || image.src!==source || input.value!==initial || !input.isConnected || !result?.ok) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,result.passcode);
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    } catch (error) { console.info('[bjtu] 验证码填充失败：',error.message); }
  }
  chrome.storage.local.get(key).then(stored=>{enabled=stored[key]!==false;void fill();});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area==='local' && changes[key]) {enabled=changes[key].newValue!==false;serial++;processed=new WeakMap();void fill();}
  });
  chrome.runtime.onMessage.addListener(message=>{
    if(message?.type==='DDDD_CAPTCHA_MODEL_READY'){serial++;processed=new WeakMap();void fill();}
  });
  document.addEventListener('load',event=>{if(event.target instanceof HTMLImageElement){processed.delete(event.target);void fill();}},true);
  new MutationObserver(()=>void fill()).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','class','style']});
})();
