(function initBjtuEcardSystem(global) {
  'use strict';

  // 北京交通大学一卡通服务大厅（http://ecard.njtu.edu.cn/）。
  // 登录：POST /servicehall/business/loginWebUser，参数 encryption 见 vendor/crypto.js。
  // 余额：POST /servicehall/business/getCardUserInfoByIdserial?openid=...
  //       解密后的 resultData.accountinfo.cardUserinfo.username 为姓名，
  //       resultData.balance 为余额（单位：分）。
  const BASE = 'http://ecard.njtu.edu.cn/servicehall';
  const LOGIN_URL = `${BASE}/business/loginWebUser`;
  const CAPTCHA_URL = `${BASE}/business/generateScaptcha`;
  const CARD_INFO_URL = `${BASE}/business/getCardUserInfoByIdserial`;
  const INDEX_URL = `${BASE}/index`;

  const IDSERIAL_KEY = 'ecardIdserial';
  const PASSWORD_KEY = 'ecardPassword';
  const OPENID_KEY = 'ecardOpenid';
  const PROFILE_KEY = 'ecardProfile';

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
    return /登录过期|未登录|重新登录|CORE35018/.test(String(message || ''));
  }

  function timeout(ms) {
    return AbortSignal.timeout(Math.max(1000, Number(ms) || 20000));
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      signal: timeout(20000),
      ...options
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`一卡通服务返回 HTTP ${response.status}`);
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

  async function readState() {
    const stored = await chrome.storage.local.get([IDSERIAL_KEY, PASSWORD_KEY, OPENID_KEY, PROFILE_KEY]);
    return {
      idserial: String(stored?.[IDSERIAL_KEY] || ''),
      password: String(stored?.[PASSWORD_KEY] || ''),
      openid: String(stored?.[OPENID_KEY] || ''),
      profile: stored?.[PROFILE_KEY] && typeof stored[PROFILE_KEY] === 'object'
        ? stored[PROFILE_KEY]
        : null
    };
  }

  async function saveCredentials({ idserial, password } = {}) {
    const values = {};
    if (idserial !== undefined) values[IDSERIAL_KEY] = String(idserial || '');
    if (password !== undefined) values[PASSWORD_KEY] = String(password || '');
    if (Object.keys(values).length) await chrome.storage.local.set(values);
  }

  async function clearSession() {
    await chrome.storage.local.remove([OPENID_KEY]);
    // 一并清掉服务端会话 Cookie，避免“退出登录”后仍能读取余额。
    await Promise.all(['servicehall', 'JSESSIONID'].map((name) => chrome.cookies.remove({
      url: `${BASE}/`,
      name
    }).catch(() => null)));
  }

  async function clearAll() {
    await chrome.storage.local.remove([IDSERIAL_KEY, PASSWORD_KEY, OPENID_KEY, PROFILE_KEY]);
  }

  async function login({ idserial, password, captcha } = {}) {
    const id = String(idserial || '').trim();
    const secret = String(password || '');
    const code = String(captcha || '').trim();
    if (!id) throw fail('请输入学号', 'missing-idserial');
    if (!secret) throw fail('请输入密码', 'missing-password');
    if (!code) throw fail('请输入验证码', 'missing-captcha');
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
    await chrome.storage.local.set({
      [IDSERIAL_KEY]: id,
      [PASSWORD_KEY]: secret,
      [OPENID_KEY]: openid
    });
    return { openid, response: payload };
  }

  function normalizeCents(value) {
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
    const balance = normalizeCents(resultData.balance);
    const profile = {
      idserial: String(cardUserInfo.idserial || fallback.idserial || ''),
      name,
      balance,
      balanceText: formatBalance(balance),
      updatedAt: Date.now()
    };
    return profile;
  }

  async function fetchCardInfo({ openid, idserial } = {}) {
    const state = await readState();
    const id = String(idserial || state.idserial || '').trim();
    const oid = String(openid || state.openid || '').trim();
    if (!id) throw fail('请先输入学号并登录', 'missing-idserial');
    if (!oid) throw fail('登录已过期，请重新登录', 'login-required');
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
        await clearSession();
        throw fail('登录已过期，请重新登录', 'login-required');
      }
      throw fail(message, message);
    }
    const profile = parseCardInfo(payload, { idserial: id });
    await chrome.storage.local.set({ [PROFILE_KEY]: profile });
    return profile;
  }

  async function refreshProfile(options = {}) {
    const state = await readState();
    return fetchCardInfo({
      openid: options.openid || state.openid,
      idserial: options.idserial || state.idserial
    });
  }

  global.BjtuEcardSystem = Object.freeze({
    BASE,
    readState,
    saveCredentials,
    clearSession,
    clearAll,
    resolvePublicKey,
    fetchCaptcha,
    login,
    fetchCardInfo,
    refreshProfile,
    parseCardInfo,
    formatBalance,
    describeMessage
  });
})(globalThis);
