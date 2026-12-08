(function(global) {
  'use strict';
  const KEY = 'ecardCaptchaRecognitionEnabled';
  const SSO_KEY = 'ssoCaptchaRecognitionEnabled';
  let initialized = false, controller = null, message = () => {};
  const el = id => document.getElementById(id);
  const api = () => global.BjtuEcardCaptcha;
  function sizeProgress(loaded, total) {
    const size = el('ecardCaptchaModelSize');
    size.replaceChildren();
    for (const [index, value] of (loaded === null ? [total] : [loaded,total]).entries()) {
      if (index) size.append(' / ');
      const span = document.createElement('span');
      span.className = 'file-size-emphasis';
      span.textContent = global.BjtuFileSizeEmphasis.formatBytes(value);
      global.BjtuFileSizeEmphasis.applyBytes(span,value);
      size.append(span);
    }
  }
  async function refresh() {
    const [installed, stored] = await Promise.all([api().hasModel(), chrome.storage.local.get([KEY,SSO_KEY])]);
    const enabled = stored[KEY] === true || stored[SSO_KEY] === true;
    el(KEY).checked = stored[KEY] === true;
    el(SSO_KEY).checked = stored[SSO_KEY] === true;
    el('ecardCaptchaModelDownload').hidden = installed && !controller;
    el('ecardCaptchaModelDownload').textContent = controller ? '取消' : '下载';
    el('ecardCaptchaModelDownload').style.background = controller ? '#dc2626' : '';
    el('ecardCaptchaModelDelete').hidden = !installed || !!controller;
    el('ecardCaptchaModelDelete').disabled = enabled;
    el('ecardCaptchaModelDelete').title = enabled ? '请先取消勾选再删除' : '';
    if (!controller) {
      el('ecardCaptchaModelProgress').hidden = true;
      el('ecardCaptchaModelStatus').textContent = installed ? '已就绪' : '未下载';
      sizeProgress(null,api().MODEL_SIZE);
    }
    return installed;
  }
  async function download() {
    if (controller) { controller.abort(); return; }
    controller = new AbortController();
    const signal = controller.signal;
    el('ecardCaptchaModelDownload').hidden = false;
    el('ecardCaptchaModelDownload').textContent = '取消';
    el('ecardCaptchaModelDownload').style.background = '#dc2626';
    el('ecardCaptchaModelDelete').hidden = true;
    const progress = el('ecardCaptchaModelProgress');
    progress.hidden = false; progress.classList.add('is-indeterminate');
    el('ecardCaptchaModelStatus').textContent = '正在连接下载源…';
    sizeProgress(0,api().MODEL_SIZE);
    let errorText = '';
    try {
      await api().downloadModel(({loaded,total}) => {
        progress.classList.remove('is-indeterminate');
        el('ecardCaptchaModelProgressBar').style.width = `${Math.min(100,loaded/total*100)}%`;
        sizeProgress(loaded,total);
        el('ecardCaptchaModelStatus').textContent = loaded >= total ? '正在保存…' : '正在下载…';
      }, {signal});
      await chrome.runtime.sendMessage({type:'DDDD_CAPTCHA_MODEL_CHANGED'});
      message('ddddocr 验证码识别模型已下载');
      if (new URLSearchParams(location.search).get('embedded')==='1') {
        const key=new URLSearchParams(location.search).get('feature')==='sso'?SSO_KEY:KEY;
        if ((await chrome.storage.local.get(key))[key] !== false) await chrome.storage.local.set({[key]:true});
        parent.postMessage({type:'BJTU_CAPTCHA_DOWNLOAD_READY'},location.origin);
      }
    } catch (error) {
      errorText = signal.aborted ? '已取消下载' : String(error?.message || error);
      if (!signal.aborted) message(errorText,false);
    } finally {
      controller = null;
      await refresh();
      if (errorText) el('ecardCaptchaModelStatus').textContent = errorText;
    }
  }
  async function init(context) {
    if (initialized || !el('ecardCaptchaModelDownload')) return;
    initialized = true; message = context?.setMessage || message;
    el('ecardCaptchaModelDownload').addEventListener('click',()=>void download().catch(error=>message(error.message,false)));
    for (const key of [KEY,SSO_KEY]) el(key).addEventListener('change',async event=>{
      await chrome.storage.local.set({[key]:event.target.checked});
      const installed = await refresh();
      if (event.target.checked && !installed && !controller) void download();
    });
    el('ecardCaptchaModelDelete').addEventListener('click',async()=>{
      const stored=await chrome.storage.local.get([KEY,SSO_KEY]);
      if (stored[KEY] || stored[SSO_KEY]) { message('请先停用一卡通和 SSO 验证码自动识别再删除',false); return; }
      await api().deleteModel(); await refresh();
    });
    el('ecardCaptchaModelDelete').addEventListener('pointerdown',()=>{
      if (el('ecardCaptchaModelDelete').disabled) message('请先停用一卡通和 SSO 验证码自动识别再删除',false);
    });
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area==='local' && (changes[KEY] || changes[SSO_KEY])) void refresh();
    });
    const installed = await refresh();
    const embedded=new URLSearchParams(location.search).get('embedded')==='1';
    if (embedded) el(new URLSearchParams(location.search).get('feature')==='sso'?'ecardCaptchaModelLabel':'ssoCaptchaModelLabel').style.display='none';
    if (!installed && (el(KEY).checked || el(SSO_KEY).checked || embedded)) void download();
    else if (installed && embedded) parent.postMessage({type:'BJTU_CAPTCHA_DOWNLOAD_READY'},location.origin);
  }
  async function reset({deleteModels=false}={}) {
    controller?.abort();
    await chrome.storage.local.remove([KEY,SSO_KEY]);
    if (deleteModels) await api().deleteModel();
    if (initialized) await refresh();
  }
  global.BjtuEcardCaptchaOptions = {init,reset};
})(globalThis);
