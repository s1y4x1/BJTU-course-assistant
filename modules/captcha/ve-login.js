(function initVeCaptchaFill() {
  'use strict';
  const campusnet=location.hostname==='service.bjtu.edu.cn';
  const key=campusnet?'campusnetCaptchaRecognitionEnabled':'veCaptchaRecognitionEnabled';
  const findImage=()=>campusnet?document.getElementById('codeimage'):[...document.images].find(item=>/\/ve\/GetImg(?:[?#]|$)/i.test(item.src));
  let enabled = false;
  let generation = 0;
  let lastImage = '';
  let watchedImage = null;

  async function fillCaptcha() {
    const input = document.querySelector(campusnet?'#code':'#passcode');
    const image = findImage();
    if (!enabled || !input || !image || !image.complete || !image.naturalWidth) return;
    if(campusnet && !input.getClientRects().length)return;
    if (lastImage === image.src) return;
    lastImage = image.src;
    const imageSource = image.src;
    const requestGeneration = ++generation;
    const initialValue = input.value;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const result = await chrome.runtime.sendMessage({
        ...(campusnet?{type:'TESSERACT_CAPTCHA_RECOGNIZE',imageUrl:canvas.toDataURL('image/png')}:{type:'VE_LOGIN_RECOGNIZE_CAPTCHA',payload:{imageUrl:canvas.toDataURL('image/png')}})
      });
      if (!enabled || generation !== requestGeneration || input.value !== initialValue
        || image.src !== imageSource
        || !result?.ok || !/^\d{4}$/.test(result.passcode)) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, result.passcode);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (error) {
      console.info(`[bjtu] ${campusnet?'校园网自助服务系统':'VE'}验证码自动填充失败：`, error.message);
    }
  }

  function observeImage() {
    const image = findImage();
    if (image && image !== watchedImage) {
      watchedImage = image;
      image.addEventListener('load', () => { lastImage = ''; void fillCaptcha(); });
    }
    void fillCaptcha();
  }
  chrome.storage.local.get(key).then((stored) => {
    enabled = stored[key] !== false;
    observeImage();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[key]) return;
    enabled = changes[key].newValue !== false;
    generation += 1;
    lastImage = '';
    observeImage();
  });
  new MutationObserver(observeImage).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['src','class','style']
  });
})();
