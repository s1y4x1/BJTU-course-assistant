(function initBjtuEcardSystem(global) {
  'use strict';

  // 北京交通大学一卡通服务大厅（http://ecard.njtu.edu.cn/）。
  // 登录：POST /servicehall/business/loginWebUser，参数加密见 vendor/crypto.js。
  // 余额：POST /servicehall/business/getCardUserInfoByIdserial?openid=...
  //       解密后的 resultData.accountinfo.cardUserinfo.username 为姓名，
  //       resultData.accountinfo.balance 为余额（单位：分）。
  // 账号与密码与「教务系统」共用已保存账号（academicSystemAccounts）。
  const BASE = 'http://ecard.njtu.edu.cn/servicehall';
  const LOGIN_URL = `${BASE}/business/loginWebUser`;
  const CAPTCHA_URL = `${BASE}/business/generateScaptcha`;
  const CARD_INFO_URL = `${BASE}/business/getCardUserInfoByIdserial`;
  const INDEX_URL = `${BASE}/index`;

  const IDSERIAL_KEY = 'ecardIdserial';
  const OPENID_KEY = 'ecardOpenid';
  const PROFILE_KEY = 'ecardProfile';
  const ACADEMIC_ACCOUNTS_KEY = 'academicSystemAccounts';
  const ACADEMIC_STUDENT_ID_KEY = 'academicSystemStudentId';
  // 服务端的 CORS 过滤器会拒绝 chrome-extension:// 来源，登录和查询前把
  // Origin/Referer 改写为站点自身来源，与教务系统登录的处理方式一致。
  const HEADER_RULE_ID = 914316;

  // 登录页底部脚本写入 sessionStorage 的公钥；页面取不到时使用该兜底值。
  const FALLBACK_PUBLIC_KEY = [
    'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDrZVHVi6RC2Mv/86O3ntsMOGsy8bzEXgKEQ/ba',
    'Hyxx8mnsJqaQtLl2wu3XeIvGIxM1L0RsGdjF2rk1HWHpf+eroTjRJNnjgPNBOvMSwSlIctxu5ZLR',
    'fFndOosZ8pKvhdpa4pK/7JSnBkC21LJwlJQmg8WA+H2Q90bF+Iv1EoUB2wIDAQAB'
  ].join('');

  const MESSAGES = {
    CORE35010: '用户名不能为空',
    CORE35011: '密码不能为空',
    CORE35012: '验证码不能为空',
    CORE35013: '验证码不正确',
    CORE35014: '账号不存在',
    CORE35015: '密码不正确',
    CORE35016: '账户已失效',
    CORE35018: '尚未登录',
    CORE35022: '账户已冻结',
    WEB10001: '密码错误',
    WEB10003: '初始密码禁用登录，请修改密码'
  };

  let cachedPublicKey = '';

  function cryptoApi() {
    const api = global.BjtuEcardCrypto;
    if (!api) throw new Error('一卡通加密组件未加载');
    return api;
  }

  function fail(message, code = '') {
    const error = new Error(describeMessage(message));
    error.code = code || String(message || '');
    error.rawMessage = String(message || '');
    return error;
  }

  function describeMessage(message) {
    const text = String(message || '').trim();
    return MESSAGES[text] || text || '请求失败';
  }

  function isLoginExpired(message) {
    return /登录过期|未登录|重新登录|CORE35018|openid\s*无效/i.test(String(message || ''));
  }

  function timeout(ms) {
    return AbortSignal.timeout(Math.max(1000, Number(ms) || 20000));
  }

  async function ensureHeaderRule() {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [HEADER_RULE_ID],
      addRules: [{
        id: HEADER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Origin', operation: 'set', value: 'http://ecard.njtu.edu.cn' },
            { header: 'Referer', operation: 'set', value: INDEX_URL }
          ]
        },
        condition: {
          regexFilter: '^http://ecard\\.njtu\\.edu\\.cn/servicehall/business/',
          resourceTypes: ['xmlhttprequest'],
          requestMethods: ['post']
        }
      }]
    });
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      signal: timeout(20000),
      ...options
    });
    const text = await response.text();
    if (!response.ok) {
      const message = text.trim().startsWith('{') ? (() => {
        try { return JSON.parse(text).message || ''; } catch { return ''; }
      })() : '';
      throw new Error(message
        ? `一卡通服务返回 HTTP ${response.status}：${describeMessage(message)}`
        : `一卡通服务返回 HTTP ${response.status}`);
    }
    if (/^\s*</.test(text)) {
      throw fail('一卡通会话已失效，请重新登录', 'login-page');
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`一卡通响应不是有效 JSON：${text.slice(0, 120)}`);
    }
  }

  async function resolvePublicKey({ force = false } = {}) {
    if (cachedPublicKey && !force) return cachedPublicKey;
    try {
      const response = await fetch(INDEX_URL, {
        credentials: 'include',
        cache: 'no-store',
        signal: timeout(15000)
      });
      const html = await response.text();
      const matched = html.match(/sessionStorage\.setItem\(\s*['"]rasPublicKey['"]\s*,\s*"([^"]+)"/);
      if (matched?.[1]) {
        cachedPublicKey = matched[1].replace(/\\\//g, '/');
        return cachedPublicKey;
      }
    } catch {
      // 页面取不到时退回内置公钥。
    }
    cachedPublicKey = FALLBACK_PUBLIC_KEY;
    return cachedPublicKey;
  }

  async function fetchCaptcha() {
    const response = await fetch(`${CAPTCHA_URL}?random=${Math.random()}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: timeout(15000)
    });
    if (!response.ok) throw new Error(`验证码加载失败：HTTP ${response.status}`);
    const type = String(response.headers.get('content-type') || '');
    if (!/^image\//i.test(type)) throw fail('验证码加载失败，请稍后重试', 'captcha');
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('验证码图片读取失败'));
      reader.readAsDataURL(blob);
    });
  }

  async function hasSessionCookie() {
    const cookie = await chrome.cookies.get({ url: `${BASE}/`, name: 'servicehall' }).catch(() => null);
    return !!cookie?.value;
  }

  async function detectSession() {
    // 站点登录态保存在 servicehall Cookie 中；没有 Cookie 时不必请求主页。
    if (!await hasSessionCookie()) return { loggedIn: false, openid: '' };
    const response = await fetch(`${BASE}/home/openHomePage?openid=null`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      signal: timeout(15000)
    });
    let finalUrl = null;
    try { finalUrl = new URL(response.url); } catch { finalUrl = null; }
    if (finalUrl && /\/servicehall\/index\/?$/i.test(finalUrl.pathname)) {
      return { loggedIn: false, openid: '' };
    }
    const html = await response.text().catch(() => '');
    if (/openid\s*无效/i.test(html)) return { loggedIn: false, openid: '' };
    const hidden = html.match(/id=["']openid["'][^>]*value=["']([^"']*)["']/i)
      || html.match(/value=["']([^"']*)["'][^>]*id=["']openid["']/i);
    const openid = String(finalUrl?.searchParams.get('openid') || hidden?.[1] || '').trim();
    return {
      loggedIn: true,
      openid: openid && openid !== 'null' ? openid : ''
    };
  }

  // 与教务系统共用已保存账号：academicSystemAccounts 以学号为键保存账号密码。
  async function listAcademicAccounts() {
    const stored = await chrome.storage.local.get([ACADEMIC_ACCOUNTS_KEY, ACADEMIC_STUDENT_ID_KEY]);
    const raw = stored?.[ACADEMIC_ACCOUNTS_KEY] && typeof stored[ACADEMIC_ACCOUNTS_KEY] === 'object'
      ? stored[ACADEMIC_ACCOUNTS_KEY]
      : {};
    const accounts = [];
    for (const [key, source] of Object.entries(raw)) {
      const studentId = String(source?.studentId || key || '').trim();
      if (!studentId) continue;
      accounts.push({
        studentId,
        userName: String(source?.userName || ''),
        password: String(source?.password || ''),
        hasPassword: !!String(source?.password || ''),
        updatedAt: Number(source?.updatedAt || 0),
        lastLoginAt: Number(source?.lastLoginAt || 0)
      });
    }
    return {
      currentStudentId: String(stored?.[ACADEMIC_STUDENT_ID_KEY] || '').trim(),
      accounts: accounts.sort((left, right) => Number(right.lastLoginAt || right.updatedAt || 0)
        - Number(left.lastLoginAt || left.updatedAt || 0))
    };
  }

  async function getAcademicAccountPassword(studentId) {
    const id = String(studentId || '').trim();
    if (!id) throw fail('请选择教务系统账号', 'missing-account');
    const { accounts } = await listAcademicAccounts();
    const account = accounts.find((item) => item.studentId === id);
    if (!account) throw fail('未找到该学号的教务系统账号', 'missing-account');
    if (!account.password) throw fail('该账号未保存密码，请先在教务系统中登录一次', 'missing-password');
    return account.password;
  }

  async function readState() {
    const stored = await chrome.storage.local.get([IDSERIAL_KEY, OPENID_KEY, PROFILE_KEY]);
    return {
      idserial: String(stored?.[IDSERIAL_KEY] || ''),
      openid: String(stored?.[OPENID_KEY] || ''),
      profile: stored?.[PROFILE_KEY] && typeof stored[PROFILE_KEY] === 'object'
        ? stored[PROFILE_KEY]
        : null
    };
  }

  async function clearSession({ clearCookies = true } = {}) {
    await chrome.storage.local.remove([OPENID_KEY]);
    if (!clearCookies) return;
    // 一并清掉服务端会话 Cookie，避免“退出登录”后仍能读取余额。
    await Promise.all(['servicehall', 'JSESSIONID'].map((name) => chrome.cookies.remove({
      url: `${BASE}/`,
      name
    }).catch(() => null)));
  }

  async function clearAll() {
    await chrome.storage.local.remove([IDSERIAL_KEY, OPENID_KEY, PROFILE_KEY]);
  }

  // 登录接口只返回 JSON，站点自身会再跳转 openHomePage 完成会话；
  // 这里补一次同源请求，确保浏览器的 ecard 登录态也已建立。
  async function completeBrowserLogin(openid) {
    const oid = String(openid || '').trim();
    await fetch(`${BASE}/home/openHomePage?openid=${encodeURIComponent(oid)}`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      signal: timeout(15000)
    }).catch(() => null);
  }

  async function logout() {
    // 站点退出接口会清理服务端会话；随后再清理本地保存的 openid/profile。
    await fetch(`${BASE}/business/logout`, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      signal: timeout(15000)
    }).catch(() => null);
    await chrome.storage.local.remove([OPENID_KEY, PROFILE_KEY]);
    await Promise.all(['servicehall', 'JSESSIONID'].map((name) => chrome.cookies.remove({
      url: `${BASE}/`,
      name
    }).catch(() => null)));
  }

  async function login({ idserial, password, captcha } = {}) {
    const id = String(idserial || '').trim();
    const secret = String(password || '');
    const code = String(captcha || '').trim();
    if (!id) throw fail('请选择教务系统账号', 'missing-idserial');
    if (!secret) throw fail('该账号未保存密码，请先在教务系统中登录一次', 'missing-password');
    if (!code) throw fail('请输入验证码', 'missing-captcha');
    await ensureHeaderRule();
    const publicKey = await resolvePublicKey();
    const body = cryptoApi().encryptBody({
      username: id,
      password: secret,
      txpasswd: secret,
      orgid: '2',
      organcode: '11111',
      type: 'idserial',
      yzm: code
    }, publicKey);
    const response = await requestJson(LOGIN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify(body)
    });
    const payload = cryptoApi().decodeResponse(response);
    if (payload?.success !== true) {
      throw fail(payload?.message || '登录失败', payload?.message || 'login-failed');
    }
    const openid = String(
      payload?.openid
      || payload?.resultData?.openid
      || payload?.resultData?.accountinfo?.openid
      || ''
    ).trim();
    if (!openid) throw fail('登录成功但未返回 openid', 'missing-openid');
    await completeBrowserLogin(openid);
    const accounts = (await chrome.storage.local.get(ACADEMIC_ACCOUNTS_KEY))[ACADEMIC_ACCOUNTS_KEY] || {};
    await chrome.storage.local.set({
      [IDSERIAL_KEY]: id,
      [OPENID_KEY]: openid,
      [ACADEMIC_ACCOUNTS_KEY]: {
        ...accounts,
        [id]: { ...accounts[id], studentId: id, password: secret, updatedAt: Date.now() }
      }
    });
    return { openid, response: payload };
  }

  function normalizeCents(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(number) : null;
  }

  function formatBalance(cents) {
    if (cents === null || cents === undefined) return '';
    const sign = Number(cents) < 0 ? '-' : '';
    const absolute = Math.abs(Number(cents));
    return `${sign}¥${(absolute / 100).toFixed(2)}`;
  }

  function parseCardInfo(payload, fallback = {}) {
    const resultData = payload?.resultData && typeof payload.resultData === 'object'
      ? payload.resultData
      : {};
    const cardUserInfo = resultData?.accountinfo?.cardUserinfo || {};
    const name = String(cardUserInfo.username || cardUserInfo.NAME || '').trim();
    const balance = normalizeCents(resultData?.accountinfo?.balance);
    return {
      idserial: String(cardUserInfo.idserial || fallback.idserial || ''),
      name,
      balance,
      balanceText: formatBalance(balance),
      updatedAt: Date.now()
    };
  }

  async function notifyLowBalance(profile) {
    if (!Number.isFinite(profile.balance) || !profile.idserial) return;
    const check = async () => {
      const stored = await chrome.storage.local.get(['ecardLowBalanceNotificationEnabled','ecardLowBalanceThreshold','ecardLowBalanceNotified']);
      if (stored.ecardLowBalanceNotificationEnabled === false) return;
      const threshold = Number(stored.ecardLowBalanceThreshold ?? 20);
      if (!Number.isFinite(threshold) || threshold < 0) return;
      const accounts = {...stored.ecardLowBalanceNotified};
      if (profile.balance >= Math.round(threshold * 100)) {
        if (Object.hasOwn(accounts,profile.idserial)) {
          delete accounts[profile.idserial];
          await chrome.storage.local.set({ecardLowBalanceNotified:accounts});
        }
        return;
      }
      if (accounts[profile.idserial] === threshold) return;
      const result = await chrome.runtime.sendMessage({type:'SYSTEM_NOTIFICATION_CREATE',
        notificationId:`bjtu-ecard-low-balance:${profile.idserial}`, source:'ecard', replaceExisting:true,
        options:{type:'basic',title:'一卡通余额不足',message:`${profile.name || profile.idserial}（${profile.idserial}）余额 ${formatBalance(profile.balance)}，低于 ${threshold} 元`}});
      if (result?.ok === false) throw new Error(result.message || '低余额通知失败');
      accounts[profile.idserial] = threshold;
      await chrome.storage.local.set({ecardLowBalanceNotified:accounts});
    };
    if (global.navigator?.locks) await global.navigator.locks.request('bjtu-ecard-low-balance',check);
    else await check();
  }

  async function fetchCardInfo({ openid, idserial, allowEmptyOpenid = false } = {}) {
    const state = await readState();
    const id = String(idserial || state.idserial || '').trim();
    const oid = String(openid ?? state.openid ?? '').trim();
    if (!id) throw fail('请先选择教务系统账号并登录', 'missing-idserial');
    if (!oid && !allowEmptyOpenid) throw fail('登录已过期，请重新登录', 'login-required');
    await ensureHeaderRule();
    const response = await requestJson(`${CARD_INFO_URL}?openid=${encodeURIComponent(oid)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ idserial: id })
    });
    const payload = cryptoApi().decodeResponse(response);
    if (payload?.success !== true) {
      const message = payload?.message || '读取一卡通信息失败';
      if (isLoginExpired(message)) {
        await clearSession({ clearCookies: false });
        throw fail('登录已过期，请重新登录', 'login-required');
      }
      throw fail(message, message);
    }
    const profile = parseCardInfo(payload, { idserial: id });
    const updates = {
      [PROFILE_KEY]: profile,
      [IDSERIAL_KEY]: String(profile.idserial || id)
    };
    if (oid) updates[OPENID_KEY] = oid;
    await chrome.storage.local.set(updates);
    await notifyLowBalance(profile).catch(error=>console.warn('[bjtu] 一卡通低余额通知：',error));
    return profile;
  }

  async function refreshProfile(options = {}) {
    const state = await readState();
    return fetchCardInfo({
      openid: options.openid || state.openid,
      idserial: options.idserial || state.idserial,
      allowEmptyOpenid: true
    });
  }

  async function fetchTransactions({openid,idserial}={}) {
    const state=await readState(),id=String(idserial || state.idserial || '').trim(),oid=String(openid ?? state.openid ?? '');
    if(!id)throw fail('请先登录一卡通','missing-idserial');
    const body={starttime:'2000-01-01',endtime:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),tradetype:'-1',datetype:'1',pageNumber:0,pageSize:100,idserial:id};
    await ensureHeaderRule();
    for(let pass=0;pass<2;pass++){
      const response=await requestJson(`${BASE}/business/thirdQuerSelfTrade?openid=${encodeURIComponent(oid)}`,{
        method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify(body)
      });
      const payload=cryptoApi().decodeResponse(response);
      if(payload?.success!==true)throw fail(payload?.message || '读取交易明细失败','trade-query-failed');
      const data=payload.resultData,total=Number(data?.total || 0);
      if(!Array.isArray(data?.rows))throw new Error('交易明细响应无效');
      if(pass===0 && Number.isSafeInteger(total) && total>100){body.pageSize=total;continue;}
      return data.rows;
    }
  }

  global.BjtuEcardSystem = Object.freeze({
    BASE,
    readState,
    listAcademicAccounts,
    getAcademicAccountPassword,
    clearSession,
    clearAll,
    ensureHeaderRule,
    hasSessionCookie,
    detectSession,
    completeBrowserLogin,
    logout,
    resolvePublicKey,
    fetchCaptcha,
    login,
    fetchCardInfo,
    fetchTransactions,
    refreshProfile,
    parseCardInfo,
    formatBalance,
    describeMessage
  });
})(globalThis);
