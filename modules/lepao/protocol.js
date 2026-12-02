// Protocol port of 10086mea/autolepao (MIT); see LICENSE-autolepao.txt.
(function (global) {
  'use strict';
  const encoder = new TextEncoder();
  const envelopes = {
    request: ['goMEzJ1pDpncNHb9', 'ZUrAS2lUidjyY2gK'],
    response: ['Wet2C8d34f62ndi3', 'K6iv85jBD8jgf32D']
  };
  const loginKeys = [
    ['R7gT3pL9sF2kD5mQ','B8jN4wH6xJ2vK7rE'],['M5dS8fG3hJ7kL2pR','C9tY6rU3eW4qX8sZ'],
    ['P2bN7vF4cD9mK6jA','S3nH5gJ8dL2fT9wQ'],['X6rV9tB3yG5hN7kP','E4sW2qA8dZ6fC3jM'],
    ['K8jD3mF7nH2pL5rT','Q6wS4eX9cV2bN7gJ'],['F3dG7hJ2kL5pM8rN','Z9xC4vB6nA2sD7fH'],
    ['B5vN8cM3xZ6dF2gJ','H7kL4jP9mQ2rT5sW'],['N6mK3lJ7pO2iU5yT','G8hF4dS2fA6gH9jK'],
    ['V2bC7nM3vX6cZ9dF','J5kL8jH3gD7fS2dA'],['H9jG4fD7sA2dF5gH','K3lJ6pO9iU2yT5rE']
  ];
  const allowed = new Set(['Login/quickLoginV339', 'Student/InfoV14', 'Run2/allRecordList', 'report/getOssSts', 'Run2/beforeRunV260', 'Run/setRunZone', 'Run/getTimestampV278', 'Run/stopRunV278']);
  const encrypted = new Set(['Login/quickLoginV339', 'report/getOssSts', 'Run2/beforeRunV260', 'Run/stopRunV278']);
  const base64 = bytes => btoa(Array.from(new Uint8Array(bytes), byte => String.fromCharCode(byte)).join(''));
  const unbase64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
  const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  async function aes(text, pair, decrypt = false) {
    const keyBytes = new Uint8Array(16); keyBytes.set(encoder.encode(pair[0]).slice(0, 16));
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-CBC', false, [decrypt ? 'decrypt' : 'encrypt']);
    const result = await crypto.subtle[decrypt ? 'decrypt' : 'encrypt']({name:'AES-CBC', iv:encoder.encode(pair[1])}, key, decrypt ? unbase64(text) : encoder.encode(text));
    return decrypt ? new TextDecoder('utf-8', {fatal:true}).decode(result) : base64(result);
  }
  async function digest(text, algorithm = 'SHA-1') { return hex(await crypto.subtle.digest(algorithm, encoder.encode(text))); }
  function sign(params, modern = false, login = false) {
    let value = modern ? 'eFoqdHOdDy6ViJ0i' : '';
    for (const key of Object.keys(params).sort()) {
      if (key.toLowerCase() === 'file' || modern && key === 'mobileDeviceId' || modern && login && ['nick_name','avatar_url'].includes(key)) continue;
      value += key + params[key];
    }
    return global.md5(value + (modern ? '' : 'rDJiNB9j7vD2'));
  }
  async function request(url, options = {}, signal, timeout = 30000) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, {once:true});
    const timer = setTimeout(() => controller.abort('timeout'), timeout);
    try {
      const response = await fetch(url, {...options, cache:'no-store', signal:controller.signal});
      if (!response.ok) throw new Error(`请求失败：HTTP ${response.status}`);
      // Keep the timeout active while consuming the body, not just response headers.
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {response, bytes, text:new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')};
    } catch (error) {
      if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
      if (controller.signal.aborted) throw Object.assign(new Error('网络等待超时'), {code:'TIMEOUT'});
      if (error instanceof TypeError) throw new Error('网络请求失败，请检查网络、扩展访问权限或浏览器限制');
      throw error;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  function json(text) { try { return JSON.parse(text); } catch { throw new Error('接口没有返回有效 JSON'); } }
  function checked(response, label) {
    if (['101','102'].includes(String(response?.status))) throw new Error('乐跑登录已失效，请重新扫码');
    if (String(response?.status) !== '1') throw new Error(`${label}失败（状态 ${String(response?.status || 'unknown').slice(0,16)}）`);
    return response.data;
  }
  function profile() {
    return {mobileModel:'SM-S921B', mobileOsVersion:'14', mobileDeviceId:crypto.randomUUID(), ostype:'1', device_name:'Samsung Galaxy S24'};
  }
  function parameters(account, extra = {}, now = Math.floor(Date.now()/1000), nonce = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000)) {
    const device = account.device_profile;
    const fields = ['mobileModel','mobileOsVersion','mobileDeviceId','ostype'];
    if (!device || fields.some(key => typeof device[key] !== 'string' || !device[key].trim())) throw new Error('设备资料不完整');
    for (const key of ['uid','school_id','student_num',...fields]) {
      const value = fields.includes(key) ? device[key] : account[key];
      if (value != null && extra[key] != null && String(value) !== String(extra[key])) throw new Error('请求的账号或设备与当前会话不一致');
    }
    const result = {n:'211', uid:String(account.uid ?? '1'), school_id:String(account.school_id ?? '-1'), timestamp:String(now), nonce:String(nonce),
      ...Object.fromEntries(fields.map(key=>[key,device[key]])), ...extra, version:'233', version_name:'4.3.3'};
    if (account.access_token) result.token = account.access_token;
    if (account.student_num) result.student_num = String(account.student_num);
    return result;
  }
  async function call(endpoint, account, extra = {}, signal) {
    if (!allowed.has(endpoint)) throw new Error('验证模块不允许调用此接口');
    const params = parameters(account, extra);
    const login = endpoint === 'Login/quickLoginV339';
    if (login) for (const key of ['openid','accesstoken']) params[key] = await aes(params[key], loginKeys[Number(params.nonce)%10]);
    const modern = encrypted.has(endpoint);
    params.sign = sign(params, modern, login);
    const body = new URLSearchParams(modern ? {key:await aes(JSON.stringify(params), envelopes.request)} : params);
    const {text} = await request('https://api2.lptiyu.com/v3/api.php/' + endpoint, {method:'POST',body,credentials:'omit',redirect:'error'}, signal);
    const response = json(text);
    if (String(response.is_encrypt) === '1' && typeof response.data === 'string') response.data = json(await aes(response.data,envelopes.response,true));
    else if (typeof response.data === 'string' && /^[\[{]/.test(response.data)) response.data = json(response.data);
    return response;
  }
  async function login(grant, device, signal) {
    if (!grant.openid || !grant.access_token || !['qq','wechat'].includes(grant.provider)) throw new Error('授权信息不完整');
    const data = checked(await call('Login/quickLoginV339', {device_profile:device}, {
      openid:grant.openid, accesstoken:grant.access_token, type:grant.provider === 'qq' ? '2' : '3',
      nick_name:grant.nickname || '', avatar_url:grant.avatar || '', ...(grant.unionid?{unionid:grant.unionid}:{})
    }, signal), '扫码登录');
    if (!data?.uid || !data.access_token) throw new Error('乐跑没有返回完整登录结果');
    return {uid:String(data.uid), access_token:data.access_token, refresh_token:data.refresh_token || '', provider:grant.provider,
      nickname:grant.nickname || data.name || String(data.uid), device_profile:device};
  }
  async function accountInfo(account, signal) {
    const lookup = {...account}; delete lookup.school_id; delete lookup.student_num;
    const data = checked(await call('Student/InfoV14', lookup, {}, signal), '读取学籍');
    if (!data || String(data.uid) !== account.uid) throw new Error('返回的学籍与当前账号不一致');
    if (!data.school_id || !data.student_num) throw new Error('账号尚未完成学生认证');
    return {...account, school_id:String(data.school_id), student_num:String(data.student_num), name:data.name || ''};
  }
  async function records(account, year, page, signal) {
    const data = checked(await call('Run2/allRecordList',account,{year:String(year),page:String(page)},signal),'读取记录');
    if (!Array.isArray(data?.list)) throw new Error('记录列表格式无效');
    return data.list;
  }
  async function ossHeaders(sts, key, body, date = new Date().toUTCString(), callback = false) {
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(sts?.bucket || '') || ['AccessKeyId','AccessKeySecret','SecurityToken'].some(k=>!sts[k] || /[\r\n]/.test(sts[k]))) throw new Error('OSS 临时授权不完整');
    const contentMd5 = base64(Uint8Array.from(global.md5(body).match(/../g),byte=>parseInt(byte,16)));
    const headers = {'x-oss-date':date,'x-oss-security-token':sts.SecurityToken};
    if (callback && sts.callback) {
      if (typeof sts.callback !== 'string' || /[\r\n]/.test(sts.callback)) throw new Error('OSS 回调参数无效');
      headers['x-oss-callback'] = sts.callback;
    }
    // OSS V1 signs x-oss-date both as Date and as a canonical OSS header.
    const canonical = Object.keys(headers).sort().map(k=>`${k}:${headers[k]}\n`).join('');
    const signing = `PUT\n${contentMd5}\ntext/plain\n${date}\n${canonical}/${sts.bucket}/${key}`;
    const hmac = await crypto.subtle.importKey('raw',encoder.encode(sts.AccessKeySecret),{name:'HMAC',hash:'SHA-1'},false,['sign']);
    const signature = base64(await crypto.subtle.sign('HMAC',hmac,encoder.encode(signing)));
    return {...headers,'Content-MD5':contentMd5,'Content-Type':'text/plain','Authorization':`OSS ${sts.AccessKeyId}:${signature}`};
  }
  async function uploadObject(sts,key,body,signal) {
    const headers=await ossHeaders(sts,key,body,new Date().toUTCString(),true);
    const {response}=await request(`https://${sts.bucket}.oss-cn-hangzhou.aliyuncs.com/${key}`,{method:'PUT',headers,body,credentials:'omit',redirect:'error'},signal);
    return response.status;
  }
  async function uploadProbe(account, signal) {
    const sts = checked(await call('report/getOssSts',account,{},signal),'获取临时上传授权');
    // Probe only the OSS PUT path; never forward callback/callback-var fields.
    const day = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    const key = `Public/Upload/file/run_record/${day}/1/${crypto.randomUUID()}.txt`;
    // A harmless test object, not a generated track; never referenced by stopRun.
    const body = 'BJTUCA browser upload probe\n' + crypto.randomUUID();
    const headers = await ossHeaders(sts,key,body);
    const {response} = await request(`https://${sts.bucket}.oss-cn-hangzhou.aliyuncs.com/${key}`,{method:'PUT',headers,body,credentials:'omit',redirect:'error'},signal);
    return {status:response.status,key,bytes:encoder.encode(body).length,callbackOmitted:!!sts?.callback,note:'仅上传测试文本，未携带服务端回调参数，没有调用跑步提交接口；测试对象可能留在远端，未自动删除'};
  }
  global.BjtuLepaoProtocol = Object.freeze({aes,sign,digest,request,json,checked,profile,parameters,call,login,accountInfo,records,ossHeaders,uploadObject,uploadProbe,base64,envelopes,loginKeys});
})(globalThis);
