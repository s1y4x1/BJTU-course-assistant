// QR authorization port of 10086mea/autolepao (MIT).
(function (global) {
  'use strict';
  const api = global.BjtuLepaoProtocol;
  const appId = '1105660458';
  const hosts = new Set(['openmobile.qq.com','graph.qq.com','xui.ptlogin2.qq.com','ssl.ptlogin2.qq.com','ptlogin2.qq.com','ptlogin2.graph.qq.com','ssl.ptlogin2.graph.qq.com','connect.qq.com']);
  const wait = (ms, signal) => new Promise((resolve,reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('已取消','AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort',abort); resolve(); },ms);
    if (signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
  });
  const url = (base,params) => base + '?' + new URLSearchParams(params);
  function decode(text) {
    const area = document.createElement('textarea');
    area.innerHTML = text.replace(/\\x([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16))).replace(/\\\//g,'/');
    return area.value;
  }
  function trusted(value, callback = false) {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.port) throw new Error('QQ 授权跳转地址异常');
    if (callback && (parsed.protocol === 'auth:' && parsed.hostname === 'tauth.qq.com'
      || parsed.origin === 'https://imgcache.qq.com' && parsed.pathname === '/open/connect/widget/mobile/login/proxy.htm')) return parsed;
    if (parsed.protocol !== 'https:' || !hosts.has(parsed.hostname)) throw new Error('QQ 授权跳转地址异常');
    return parsed;
  }
  async function qqGet(value, signal) {
    trusted(value);
    return api.request(value,{credentials:'include',redirect:'follow'},signal);
  }
  async function cookie(name) {
    const all = await chrome.cookies.getAll({url:'https://xui.ptlogin2.qq.com/',name});
    const values = [...new Set(all.map(row=>row.value))];
    if (values.length !== 1) throw new Error(`QQ ${name} 票据缺失或存在多个会话，请关闭其他扫码页后重试`);
    return values[0];
  }
  function pollResult(text) {
    const match = /\bptuiCB\(([\s\S]*)\)\s*;?\s*$/.exec(text);
    if (!match) throw new Error('QQ 扫码状态无法识别');
    const parts = [...match[1].matchAll(/'((?:\\.|[^'\\])*)'/g)].map(row=>row[1].replace(/\\(['\\])/g,'$1'));
    const state = {'66':'waiting','67':'scanned','65':'expired','68':'expired','0':'ok'}[parts[0]];
    if (!state) throw new Error(`QQ 拒绝了扫码请求（${/^\d+$/.test(parts[0])?parts[0]:'unknown'}）`);
    return {state,code:state === 'ok' ? decode(parts[2] || '') : ''};
  }
  async function qqGrant(qr, initial, signal) {
    let current = initial;
    for (let step = 0; step < 10; step++) {
      const parsed = trusted(current,true);
      const fields = Object.fromEntries(new URLSearchParams(parsed.search.slice(1)+'&'+parsed.hash.slice(1)));
      if (fields.openid && fields.access_token) {
        const identity = api.json((await qqGet(url('https://graph.qq.com/oauth2.0/me',{access_token:fields.access_token,fmt:'json'}),signal)).text);
        if (String(identity.client_id) !== appId || identity.openid !== fields.openid) throw new Error('QQ 返回的授权与乐跑不匹配');
        return {provider:'qq',openid:fields.openid,access_token:fields.access_token};
      }
      if (parsed.protocol === 'auth:') break;
      // Browser fetch hides manual redirect locations. Observe only this
      // extension-initiated exchange, without blocking or modifying traffic.
      let destination;
      const listener = details => {
        if (details.initiator === location.origin && details.url === current) destination = details.redirectUrl;
      };
      chrome.webRequest.onBeforeRedirect.addListener(listener,{urls:[parsed.origin+'/*']});
      try {
        let result;
        try { result = await qqGet(current,signal); }
        catch (error) { if (!destination || signal.aborted) throw error; }
        if (destination) current = new URL(decode(destination),current).href;
        else if (result?.response.url && result.response.url !== current) current = result.response.url;
        else {
          const next = /location(?:\.href)?\s*=\s*['"]([^'"]+)['"]|location\.(?:replace|assign)\(\s*['"]([^'"]+)['"]/.exec(result?.text || '');
          if (!next) break;
          current = new URL(decode(next[1] || next[2]),current).href;
        }
      } finally { chrome.webRequest.onBeforeRedirect.removeListener(listener); }
    }
    throw new Error('浏览器未取得 QQ 授权回调，此登录路径尚未验证通过');
  }
  async function qq(signal, onQr, onState) {
    const stamp = String(Math.floor(Date.now()/1000));
    const auth = url('https://openmobile.qq.com/oauth2.0/m_authorize',{
      client_id:appId,response_type:'token',redirect_uri:'auth://tauth.qq.com/',display:'mobile',style:'qr',scope:'all',sdkp:'a',sdkv:'3.5.11.lite',pf:'openmobile_android',format:'json',switch:'1',time:stamp,
      sign:global.md5(`com.lptiyu.tanke_d6ab92f37e0bdbff74d08a64c19ea1d8_${stamp}`)
    });
    const start = await qqGet(auth,signal);
    const match = /src\s*=\s*"([^"]+)"/.exec(start.text);
    if (!match) throw new Error('QQ 未返回扫码入口；浏览器与原客户端请求环境可能不同');
    const xlogin = trusted(new URL(decode(match[1]),auth).href);
    const p = Object.fromEntries(xlogin.searchParams);
    if (xlogin.hostname !== 'xui.ptlogin2.qq.com' || xlogin.pathname !== '/cgi-bin/xlogin' || p.pt_3rd_aid !== appId || ['appid','daid','h5sig','s_url','style'].some(key=>!p[key])) throw new Error('QQ 扫码入口不符合预期');
    await qqGet(xlogin.href,signal);
    const loginSig = await cookie('pt_login_sig');
    const image = await qqGet(url('https://xui.ptlogin2.qq.com/ssl/ptqrshow',{s:'8',e:'0',appid:p.appid,type:'0',t:String(Date.now()/1000),daid:p.daid,pt_3rd_aid:appId,u1:p.s_url}),signal);
    const qrSig = await cookie('qrsig');
    // QQ may omit Content-Type even when the response is a valid PNG.
    const magic = Array.from(image.bytes.slice(0,8),byte=>byte.toString(16).padStart(2,'0')).join('');
    const imageType = magic === '89504e470d0a1a0a' ? 'image/png'
      : magic.startsWith('ffd8') ? 'image/jpeg' : magic.startsWith('47494638') ? 'image/gif' : '';
    if (!imageType) throw new Error('QQ 未返回二维码图片');
    onQr(new Blob([image.bytes],{type:imageType}));
    onState('waiting');
    let token = 0; for (const char of qrSig) token = (Math.imul(token,33)+char.codePointAt(0)) & 0x7fffffff;
    const expires = Date.now()+150000;
    while (Date.now()<expires) {
      signal.throwIfAborted();
      if (await cookie('qrsig') !== qrSig) throw new Error('QQ 扫码会话被其他页面替换，请重试');
      const value = pollResult((await qqGet(url('https://xui.ptlogin2.qq.com/ssl/ptqrlogin',{
        u1:p.s_url,from_ui:'1',type:'1',ptlang:'2052',ptqrtoken:String(token),daid:p.daid,aid:p.appid,pt_3rd_aid:appId,
        pt_openlogin_data:xlogin.search.slice(1)+'&pt_flex=1',device:'2',ptopt:'1',pt_uistyle:p.style,jsver:'v1.36.0',login_sig:loginSig,r:String(Date.now()/1000)
      }),signal)).text);
      onState(value.state);
      if (value.state === 'ok') return qqGrant({params:p},value.code,signal);
      if (value.state === 'expired') break;
      await wait(1800,signal);
    }
    throw new Error('二维码已失效，请重新获取');
  }
  async function wechat(config, signal, onQr, onState) {
    if (!config.appId || !config.secret) throw new Error('缺少获准使用的微信 App ID / Secret；微信扫码尚未验证');
    const get = async (path,params) => {
      const data = api.json((await api.request(url('https://api.weixin.qq.com/'+path,params),{credentials:'omit',redirect:'error'},signal)).text);
      if (data.errcode) throw new Error(`微信拒绝请求（${/^-?\d+$/.test(String(data.errcode))?data.errcode:'unknown'}）`);
      return data;
    };
    const token = await get('cgi-bin/token',{grant_type:'client_credential',appid:config.appId,secret:config.secret});
    if (!token.access_token) throw new Error('微信未返回应用授权');
    const ticket = await get('cgi-bin/ticket/getticket',{access_token:token.access_token,type:'2'});
    if (!ticket.ticket) throw new Error('微信未返回扫码票据');
    const nonce = crypto.randomUUID().replaceAll('-','').slice(0,16),timestamp = String(Math.floor(Date.now()/1000));
    const signature = await api.digest(`appid=${config.appId}&noncestr=${nonce}&sdk_ticket=${ticket.ticket}&timestamp=${timestamp}`);
    const qr = api.json((await api.request(url('https://open.weixin.qq.com/connect/sdk/qrconnect',{
      appid:config.appId,noncestr:nonce,timestamp,scope:'snsapi_userinfo',signature
    }),{credentials:'omit',redirect:'error'},signal)).text);
    if (!qr.uuid || !qr.qrcode?.qrcodebase64) throw new Error('微信未返回二维码');
    onQr(new Blob([Uint8Array.from(atob(qr.qrcode.qrcodebase64),c=>c.charCodeAt(0))],{type:'image/png'}));
    onState('waiting');
    const expires = Date.now()+300000;
    let scanned=false;
    while (Date.now()<expires) {
      signal.throwIfAborted();
      let data;
      try { data = api.json((await api.request(url('https://open.weixin.qq.com/connect/l/qrconnect',{f:'json',uuid:qr.uuid}),{credentials:'omit',redirect:'error'},signal,35000)).text); }
      catch (error) { if (error.code === 'TIMEOUT') continue; throw error; }
      const code = String(data.wx_errcode);
      if (code === '405' && data.wx_code) {
        onState('ok');
        const grant = await get('sns/oauth2/access_token',{appid:config.appId,secret:config.secret,code:data.wx_code,grant_type:'authorization_code'});
        if (!grant.openid || !grant.access_token) throw new Error('微信返回的授权不完整');
        return {...grant,provider:'wechat'};
      }
      if(code==='403'){onState('cancelled');throw new Error('已取消微信扫码授权，请重新获取');}
      if(code==='402'){onState('expired');break;}
      if (!['404','408'].includes(code)) throw new Error(`微信扫码状态异常（${/^\d+$/.test(code)?code:'unknown'}）`);
      if(code==='404')scanned=true;
      onState(scanned?'scanned':'waiting');
      await wait(1000,signal);
    }
    throw new Error('二维码已失效，请重新获取');
  }
  global.BjtuLepaoLogin = Object.freeze({qq,wechat,pollResult});
})(globalThis);
