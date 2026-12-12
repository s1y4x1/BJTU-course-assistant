(function (global) {
  'use strict';

  const LOGIN_URL = 'https://cas.bjtu.edu.cn/auth/login/';
  const PROFILE_URL = 'https://cas.bjtu.edu.cn/profile/';
  const MIS_SLOGOUT_URL = 'https://mis.bjtu.edu.cn/auth/slogout/';
  const ACCOUNTS_KEY = 'ssoAccounts';
  const LEGACY_ACCOUNTS_KEY = 'casAccounts';
  const LOGIN_NAME_KEY = 'ssoLoginName';
  const LEGACY_LOGIN_NAME_KEY = 'casLoginName';
  const SWITCH_MIS_LOGOUT_KEY = 'casSwitchMisLogoutEnabled';
  const SSO_SWITCH_MIS_LOGOUT_KEY = 'ssoSwitchMisLogoutEnabled';
  const STATUS_TYPE = 'CAS_SYSTEM_STATUS';
  const MANUAL_CAPTCHA_TTL_MS = 5 * 60 * 1000;
  const MANUAL_CAPTCHA_SESSION_PREFIX = 'ssoManualCaptcha:';
  const LOGIN_HEADER_RULE_ID = 914303;
  const SSO_LOGIN_URL = 'https://sso.bjtu.edu.cn/sso/login';
  const SSO_LOGOUT_URL = 'https://uc.bjtu.edu.cn/api/logout';
  const SSO_USER_CENTER_URL = 'https://uc.bjtu.edu.cn/user/login';
  const SSO_USER_CENTER_LOGIN_URL = `https://uc.bjtu.edu.cn/api/login?${new URLSearchParams({
    target: SSO_USER_CENTER_URL
  })}`;
  const SSO_ENTRY_URL = `${SSO_LOGIN_URL}?${new URLSearchParams({
    service: SSO_USER_CENTER_LOGIN_URL, pageName: 'login'
  })}`;

  const pendingCredentialsByTab = new Map();
  const pendingSsoCredentialsByTab = new Map();
  const pendingSsoRequestsByTab = new Map();
  const pendingManualCaptchas = new Map();
  let accountWritePromise = Promise.resolve();
  let loginOptionsPromise = null;
  let selectedIdentityLoginPromise = null;

  function loginSelectedSavedAccount() {
    if (selectedIdentityLoginPromise) return selectedIdentityLoginPromise;
    selectedIdentityLoginPromise = (async () => {
      const stored = await chrome.storage.local.get([LOGIN_NAME_KEY, LEGACY_LOGIN_NAME_KEY, 'casLoginPlatform']);
      const selectedName = String(stored?.[LOGIN_NAME_KEY] || stored?.[LEGACY_LOGIN_NAME_KEY] || '');
      const accounts = Object.values(await getSsoAccounts()).filter((account) => account.password)
        .sort((a, b) => (b.lastLoginAt || b.updatedAt) - (a.lastLoginAt || a.updatedAt));
      const target = accounts.find((account) => account.loginName === selectedName) || accounts[0];
      if (!target) throw Object.assign(new Error('MIS 尚未登录，请先在「统一身份认证」中保存账号密码'), { code: 'identity-no-saved-account' });
      const platform = stored.casLoginPlatform === 'CAS' ? 'CAS' : 'SSO';
      const result = await (platform === 'SSO'
        ? navigator.locks.request('bjtu-sso-login', () => loginSso(target.loginName))
        : loginSavedCasAccount(target.loginName));
      if (!result?.ok) throw Object.assign(new Error(`${platform} 自动登录失败：${result?.message || '未知错误'}`), { code: 'identity-login-failed' });
      return result;
    })().finally(() => { selectedIdentityLoginPromise = null; });
    return selectedIdentityLoginPromise;
  }

  function openLoginOptions(sourceUrl) {
    if (sourceUrl && new URL(sourceUrl).pathname === '/options/options.html') return Promise.resolve();
    if (loginOptionsPromise) return loginOptionsPromise;
    loginOptionsPromise = (async () => {
      const url = chrome.runtime.getURL('modules/sso/options.html');
      const tabs = await chrome.tabs.query({ url: `${url}*` });
      if (tabs.length) {
        await chrome.tabs.update(tabs[0].id, { active: true });
        await chrome.windows.update(tabs[0].windowId, { focused: true });
      } else {
        await chrome.windows.create({ url, type: 'popup', width: 560, height: 720, focused: true });
      }
    })().finally(() => { loginOptionsPromise = null; });
    return loginOptionsPromise;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function decodeHtmlEntities(value) {
    const named = {
      amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"'
    };
    return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      const token = String(entity || '').toLowerCase();
      if (token.startsWith('#x')) return String.fromCodePoint(parseInt(token.slice(2), 16));
      if (token.startsWith('#')) return String.fromCodePoint(parseInt(token.slice(1), 10));
      return Object.prototype.hasOwnProperty.call(named, token) ? named[token] : match;
    });
  }

  function textFromHtml(value) {
    return decodeHtmlEntities(String(value || '').replace(/<[^>]+>/g, ' '))
      .replace(/[\t ]+/g, ' ').replace(/\r/g, '').trim();
  }

  async function broadcastStatus(payload) {
    const status = { ...payload, ts: Date.now() };
    try {
      chrome.runtime.sendMessage({ type: STATUS_TYPE, payload: status }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // No extension page may be open.
    }
  }

  async function showSsoPageToast(tabId, message) {
    await global.BjtuPageToast?.show(tabId, message, 'success').catch(() => {});
  }

  async function getSsoAccounts() {
    const stored = await chrome.storage.local.get([ACCOUNTS_KEY, LEGACY_ACCOUNTS_KEY]);
    const source = stored?.[ACCOUNTS_KEY] && typeof stored[ACCOUNTS_KEY] === 'object'
      ? stored[ACCOUNTS_KEY]
      : (stored?.[LEGACY_ACCOUNTS_KEY] && typeof stored[LEGACY_ACCOUNTS_KEY] === 'object'
        ? stored[LEGACY_ACCOUNTS_KEY]
        : {});
    const accounts = {};
    for (const [loginName, sourceAccount] of Object.entries(source)) {
      const id = String(loginName || '').trim();
      if (!id) continue;
      accounts[id] = {
        loginName: id,
        userName: String(sourceAccount?.userName || ''),
        password: String(sourceAccount?.password || ''),
        updatedAt: Number(sourceAccount?.updatedAt || 0),
        lastLoginAt: Number(sourceAccount?.lastLoginAt || 0)
      };
    }
    return accounts;
  }

  async function saveSsoAccount(loginName, patch = {}) {
    const id = String(loginName || '').trim();
    if (!id) throw new Error('账号为空');
    const write = accountWritePromise.then(async () => {
      const accounts = await getSsoAccounts();
      const current = accounts[id]
        || { loginName: id, userName: '', password: '', updatedAt: 0, lastLoginAt: 0 };
      accounts[id] = {
        ...current,
        ...patch,
        loginName: id,
        userName: patch.userName === undefined ? String(current.userName || '') : String(patch.userName || ''),
        password: patch.password === undefined ? String(current.password || '') : String(patch.password || ''),
        updatedAt: Date.now()
      };
      await chrome.storage.local.set({ [ACCOUNTS_KEY]: accounts, [LOGIN_NAME_KEY]: id });
      return accounts[id];
    });
    accountWritePromise = write.catch(() => {});
    return write;
  }

  async function migrateLegacySsoStorage() {
    const stored = await chrome.storage.local.get([
      ACCOUNTS_KEY, LOGIN_NAME_KEY, LEGACY_ACCOUNTS_KEY, LEGACY_LOGIN_NAME_KEY
    ]);
    const patch = {};
    if (stored?.[ACCOUNTS_KEY] === undefined && stored?.[LEGACY_ACCOUNTS_KEY] !== undefined) {
      patch[ACCOUNTS_KEY] = stored[LEGACY_ACCOUNTS_KEY];
    }
    if (stored?.[LOGIN_NAME_KEY] === undefined && stored?.[LEGACY_LOGIN_NAME_KEY] !== undefined) {
      patch[LOGIN_NAME_KEY] = stored[LEGACY_LOGIN_NAME_KEY];
    }
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  }

  async function clearCasCookies() {
    const cookies = await chrome.cookies.getAll({ domain: 'cas.bjtu.edu.cn' }).catch(() => []);
    await Promise.all((cookies || []).map((cookie) => {
      const host = String(cookie.domain || 'cas.bjtu.edu.cn').replace(/^\./, '');
      const path = String(cookie.path || '/');
      return chrome.cookies.remove({
        url: `https://${host}${path}`,
        name: cookie.name,
        storeId: cookie.storeId
      }).catch(() => null);
    }));
  }

  // 解析 /profile/ 页中 table.table-bordered.table-hover 的 th/td 键值对。
  function parseProfilePage(html) {
    const source = String(html || '');
    const table = [...source.matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi)]
      .find((match) => /\bclass\s*=\s*["'][^"']*\btable-bordered\b[^"']*["']/i.test(match[1]));
    const pairs = {};
    for (const match of String(table?.[2] || source).matchAll(
      /<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi
    )) {
      const key = textFromHtml(match[1]);
      if (key && !(key in pairs)) pairs[key] = textFromHtml(match[2]);
    }
    return {
      userName: String(pairs['姓名'] || '').trim(),
      email: String(pairs['电子邮箱'] || '').trim()
    };
  }

  async function fetchCasProfile() {
    const response = await fetch(PROFILE_URL, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error(`CAS 个人信息页 HTTP ${response.status}`);
    const html = await response.text();
    try {
      if (/^\/auth\/login(?:\/|$)/i.test(new URL(response.url, PROFILE_URL).pathname)) return null;
    } catch {
      // Fall through to parsing the returned page.
    }
    const profile = parseProfilePage(html);
    return profile.userName ? profile : null;
  }

  async function fetchSsoProfile(expectedLoginName = '', { allowSessionRetry = true } = {}) {
    const response = await fetch(`https://uc.bjtu.edu.cn/api/uc/userinfo?selfTimestamp=${Date.now()}`, {
      method: 'GET', credentials: 'include', cache: 'no-store'
    });
    if (!response.ok) throw new Error(`SSO 用户信息 HTTP ${response.status}`);
    const data = await response.json();
    if (data?.code === 10600 && allowSessionRetry) {
      // /user/login is a Vue page, not the ticket validation endpoint. Its
      // script navigates to /api/login so UC can exchange the SSO ticket for
      // its own session before /api/uc/userinfo is available.
      const loginResponse = await fetch(SSO_USER_CENTER_LOGIN_URL, {
        method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'follow'
      });
      if (!loginResponse.ok) throw new Error(`SSO 用户中心会话初始化 HTTP ${loginResponse.status}`);
      const loginUrl = new URL(loginResponse.url);
      if (loginUrl.origin !== 'https://uc.bjtu.edu.cn' || loginUrl.pathname !== '/user/login') {
        throw new Error('SSO 用户中心会话初始化未完成，请重新登录 SSO');
      }
      await loginResponse.text();
      return fetchSsoProfile(expectedLoginName, { allowSessionRetry: false });
    }
    if (data?.code !== 0) throw new Error(`SSO 用户信息读取失败：${data?.message || data?.code || '无响应码'}`);
    const loginName = String(data?.data?.username || '').trim();
    const userName = String(data?.data?.name || '').trim();
    if (!loginName || !userName) throw new Error('SSO 用户信息缺少 username 或 name');
    if (expectedLoginName && loginName !== expectedLoginName) throw new Error('SSO 用户信息账号与登录账号不一致，未更新姓名');
    return { loginName, userName };
  }

  function htmlAttribute(tag, name) {
    const escaped = String(name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
      .exec(String(tag || ''));
    return decodeHtmlEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? '');
  }

  function inputValueFromHtml(html, name) {
    for (const match of String(html || '').matchAll(/<input\b[^>]*>/gi)) {
      if (htmlAttribute(match[0], 'name') === name) return htmlAttribute(match[0], 'value');
    }
    return '';
  }

  // Read JSON literals only: never execute scripts from the remote login page.
  function ssoPageJson(html, name) {
    const source = String(html);
    const declaration = new RegExp(`\\bvar\\s+${name}\\s*=\\s*`).exec(source);
    if (!declaration) return null;
    const start = declaration.index + declaration[0].length;
    if (source.slice(start, start + 4) === 'null') return null;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let i = start; i < source.length; i += 1) {
      const char = source[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{' || char === '[') depth += 1;
      else if ((char === '}' || char === ']') && --depth === 0) return JSON.parse(source.slice(start, i + 1));
      else if (depth === 0) break;
    }
    throw new Error(`SSO 登录页中的 ${name} 格式异常`);
  }

  function parseSsoPage(html) {
    const fields = {};
    const form = /<form\b[^>]*\bid=["']loginForm["'][^>]*>([\s\S]*?)<\/form>/i.exec(html);
    for (const match of String(form?.[1] || '').matchAll(/<input\b[^>]*>/gi)) {
      const name = htmlAttribute(match[0], 'name');
      if (name) fields[name] = htmlAttribute(match[0], 'value');
    }
    return { fields, config: ssoPageJson(html, 'ssoConfig'), error: ssoPageJson(html, 'error') };
  }

  async function ssoCaptchaChallenge(page, loginName, password, alreadyTried = false) {
    const type = page.error?.data?.captchaType;
    if (type !== 'penggle.image') {
      return { ok: false, message: page.error?.msg || 'SSO 要求交互验证，请在 SSO 网站完成验证后重试' };
    }
    const scene = page.config?.captchaProvider?.scene || page.error?.data?.scene || page.error?.data?.captchaScene;
    const response = await fetch('https://sso.bjtu.edu.cn/api/captcha/getCaptcha', {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: scene || undefined
    });
    if (!response.ok) throw new Error(`SSO 验证码 HTTP ${response.status}`);
    const result = await response.json();
    const data = result.data;
    if (!data?.captchaId || !data?.captchaImg) throw new Error(result.msg || 'SSO 未返回验证码图片');
    page.captchaId = data.captchaId;
    const image = String(data.captchaImg);
    const imageUrl = /^(?:data:|https?:|\/)/i.test(image)
      ? new URL(image, SSO_LOGIN_URL).href : `data:image/png;base64,${image}`;
    if (!imageUrl.startsWith('data:')) {
      if (new URL(imageUrl).origin !== new URL(SSO_LOGIN_URL).origin) throw new Error('SSO 验证码图片地址异常');
      const imageResponse = await fetch(imageUrl, { credentials: 'include', cache: 'no-store' });
      if (!imageResponse.ok) throw new Error(`SSO 验证码图片 HTTP ${imageResponse.status}`);
      page.captchaImageDataUrl = await blobToDataUrl(await imageResponse.blob());
    } else page.captchaImageDataUrl = imageUrl;
    if (!alreadyTried) {
      let code='';
      try {
        const result=await global.BjtuCaptchaRecognizer.recognizeDdddCaptcha(page.captchaImageDataUrl);
        if(result?.ok) code=String(result.passcode || '').trim();
      } catch (error) { console.info('[bjtu] SSO 验证码识别失败：',error.message); }
      if(code) return submitSsoLogin(page,loginName,password,code);
    }
    return keepManualCaptcha({ page, loginName, password, system: 'SSO' }, page.error?.msg || '请输入 SSO 验证码');
  }

  async function submitSsoLogin(page, loginName, password, answer = '') {
    if (!page.fields.flowId || !page.config?.sm2?.enabled || !page.config.sm2.publicKey) {
      throw new Error('SSO 登录页缺少 flowId 或 SM2 加密配置');
    }
    const fields = new URLSearchParams(page.fields);
    fields.set('username', loginName);
    fields.set('password', global.BjtuSsoSm2.encrypt(password, page.config.sm2.publicKey));
    fields.set('loginType', 'username_password');
    if (page.captchaId) fields.set('captcha', JSON.stringify({ captchaId: page.captchaId, captchaValue: answer }));
    const ruleId = 914304;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [{ id: ruleId, priority: 1, action: { type: 'modifyHeaders', requestHeaders: [
        { header: 'Origin', operation: 'set', value: 'https://sso.bjtu.edu.cn' },
        { header: 'Referer', operation: 'set', value: SSO_ENTRY_URL }
      ] }, condition: { regexFilter: '^https://sso\\.bjtu\\.edu\\.cn/sso/login(?:\\?.*)?$',
        resourceTypes: ['xmlhttprequest'], requestMethods: ['post'] } }]
    });
    let response;
    try {
      response = await fetch(SSO_LOGIN_URL, {
        method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'follow',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fields.toString()
      });
    } finally {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
    }
    if (!response.ok) throw new Error(`SSO 登录 HTTP ${response.status}`);
    const html = await response.text();
    const next = parseSsoPage(html);
    if (next.error?.data?.captchaType) return ssoCaptchaChallenge(next, loginName, password, !!page.captchaId);
    if (next.error) return { ok: false, message: next.error.msg || `登录失败（${next.error.code}）` };
    const url = new URL(response.url);
    if (url.hostname !== 'uc.bjtu.edu.cn' || /\bid=["']loginForm["']/i.test(html)) {
      return { ok: false, message: 'SSO 登录未完成，可能需要进一步验证，请在 SSO 网站完成登录' };
    }
    const profile = await fetchSsoProfile(loginName).catch((error) => {
      console.warn('[bjtu] SSO name lookup failed:', String(error?.message || error));
      return null;
    });
    await saveSsoAccount(loginName, { password, lastLoginAt: Date.now(), ...(profile?.userName ? { userName: profile.userName } : {}) });
    return { ok: true };
  }

  async function loginSso(loginName, password) {
    const id = String(loginName || '').trim();
    if (!id) throw new Error('请输入 SSO 账号（学号）');
    const accounts = await getSsoAccounts();
    const secret = String(password || accounts[id]?.password || '');
    if (!secret) throw new Error('请输入 SSO 密码');
    await logoutMisIfEnabled(SSO_SWITCH_MIS_LOGOUT_KEY);
    const logoutResponse = await fetch(SSO_LOGOUT_URL, { method: 'GET', credentials: 'include', cache: 'no-store' });
    if (!logoutResponse.ok) throw new Error(`SSO 退出登录 HTTP ${logoutResponse.status}`);
    const response = await fetch(SSO_ENTRY_URL, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error(`SSO 登录页 HTTP ${response.status}`);
    const page = parseSsoPage(await response.text());
    if (!page.fields.flowId) throw new Error('SSO 退出后未返回登录表单，请检查退出接口和登录页响应');
    return submitSsoLogin(page, id, secret);
  }

  async function autoLoginSavedSsoAccount() {
    const response = await fetch(SSO_ENTRY_URL, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error(`SSO 登录页 HTTP ${response.status}`);
    const page = parseSsoPage(await response.text());
    if (!page.fields.flowId) {
      if (new URL(response.url).hostname !== 'uc.bjtu.edu.cn') return { ok: false, message: 'SSO 未返回登录表单' };
      const profile = await fetchSsoProfile();
      const account = (await getSsoAccounts())[profile.loginName];
      if (account && account.userName !== profile.userName) {
        await saveSsoAccount(profile.loginName, { userName: profile.userName });
      }
      return { ok: true, skipped: true };
    }
    const stored = await chrome.storage.local.get([LOGIN_NAME_KEY, LEGACY_LOGIN_NAME_KEY]);
    const accounts = Object.values(await getSsoAccounts()).filter((account) => account.password);
    const selectedName = String(stored?.[LOGIN_NAME_KEY] || stored?.[LEGACY_LOGIN_NAME_KEY] || '');
    const target = accounts.find((account) => account.loginName === selectedName)
      || accounts.sort((a, b) => (b.lastLoginAt || b.updatedAt) - (a.lastLoginAt || a.updatedAt))[0];
    if (!target) return { ok: false, code: 'no-saved-account', message: '没有已保存密码的账号' };
    return submitSsoLogin(page, target.loginName, target.password);
  }

  function captchaImageSrcFromHtml(html) {
    const source = String(html || '');
    const container = /<[^>]+class\s*=\s*["'][^"']*\byzm\b[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/i.exec(source)?.[0] || '';
    const imageTag = /<img\b[^>]*>/i.exec(container)?.[0]
      || [...source.matchAll(/<img\b[^>]*>/gi)]
        .map((match) => match[0])
        .find((tag) => htmlAttribute(tag, 'alt').toLowerCase() === 'captcha')
      || '';
    return htmlAttribute(imageTag, 'src');
  }

  async function blobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return `data:${blob.type || 'image/jpeg'};base64,${btoa(binary)}`;
  }

  async function installLoginHeaderRule() {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [LOGIN_HEADER_RULE_ID],
      addRules: [{
        id: LOGIN_HEADER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Origin', operation: 'set', value: 'https://cas.bjtu.edu.cn' },
            { header: 'Referer', operation: 'set', value: LOGIN_URL }
          ]
        },
        condition: {
          regexFilter: '^https://cas\\.bjtu\\.edu\\.cn/auth/login/?(?:\\?.*)?$',
          resourceTypes: ['xmlhttprequest'],
          requestMethods: ['post']
        }
      }]
    });
  }

  async function removeLoginHeaderRule() {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [LOGIN_HEADER_RULE_ID]
    }).catch(() => {});
  }

  // 第一步：GET 登录页，响应标头中的 Set-Cookie 会更新 csrftoken，
  // 页面中的 csrfmiddlewaretoken 与 captcha_0 / 验证码图片随之刷新。
  async function readLoginPage() {
    const response = await fetch(LOGIN_URL, {
      credentials: 'include', cache: 'no-store', redirect: 'follow'
    });
    if (!response.ok) return { ok: false, message: `CAS 登录页 HTTP ${response.status}` };
    const html = await response.text();
    let csrf = inputValueFromHtml(html, 'csrfmiddlewaretoken');
    if (!csrf) {
      const cookie = await chrome.cookies.get({ url: LOGIN_URL, name: 'csrftoken' }).catch(() => null);
      csrf = String(cookie?.value || '');
      try { csrf = decodeURIComponent(csrf); } catch { /* keep raw value */ }
    }
    const captchaKey = inputValueFromHtml(html, 'captcha_0');
    const captchaImageSrc = captchaImageSrcFromHtml(html);
    if (!csrf) return { ok: false, message: 'CAS 登录页中未找到 CSRF Token' };
    if (!captchaKey || !captchaImageSrc) return { ok: false, message: 'CAS 登录页中未找到验证码' };
    const captchaImageUrl = new URL(captchaImageSrc, response.url || LOGIN_URL).href;
    let captchaImageDataUrl = '';
    try {
      const imageResponse = await fetch(captchaImageUrl, {
        credentials: 'include', cache: 'no-store'
      });
      if (imageResponse.ok) captchaImageDataUrl = await blobToDataUrl(await imageResponse.blob());
    } catch {
      // 仍返回原始图片地址，由选项页尝试直接显示。
    }
    return { ok: true, csrf, captchaKey, captchaImageUrl, captchaImageDataUrl };
  }

  async function recognizeCasCaptcha(imageUrl) {
    if (!global.BjtuCaptchaRecognizer?.recognizeMisCaptcha) {
      throw Object.assign(new Error('本地验证码识别模块尚未就绪'), { code: 'captcha-module-missing' });
    }
    try {
      const response = await fetch(String(imageUrl || ''), {
        credentials: 'include', cache: 'no-store'
      });
      if (!response.ok) throw new Error(`验证码图片 HTTP ${response.status}`);
      const blob = await response.blob();
      const result = await global.BjtuCaptchaRecognizer.recognizeMisCaptcha(blob);
      const answer = Number(result?.answer);
      if (!Number.isFinite(answer)) throw new Error('识别结果为空');
      return answer;
    } catch (error) {
      throw Object.assign(
        new Error(`CAS 验证码识别失败：${String(error?.message || error)}`),
        { code: String(error?.code || '') }
      );
    }
  }

  // 第二步：POST urlencoded 表单。302（fetch 跟随重定向）即登录成功；
  // 返回 200 且页面包含 p.tishi（用户密码不正确 / 认证码错误）即登录失败。
  async function submitCasLogin(payload) {
    const body = new URLSearchParams({
      csrfmiddlewaretoken: payload.csrf,
      loginname: payload.loginName,
      password: payload.password,
      captcha_0: payload.captchaKey,
      captcha_1: String(payload.captchaAnswer)
    });
    await installLoginHeaderRule();
    let response;
    try {
      response = await fetch(LOGIN_URL, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        credentials: 'include',
        cache: 'no-store',
        redirect: 'follow'
      });
    } finally {
      await removeLoginHeaderRule();
    }
    const html = await response.text();
    let redirected = response.redirected === true;
    try {
      redirected = redirected
        || !/^\/auth\/login\/?(?:[?#]|$)/i.test(new URL(response.url, LOGIN_URL).pathname);
    } catch {
      // Keep the Response.redirected verdict.
    }
    if (redirected) return { ok: true };
    const tishi = [...html.matchAll(/<p\b[^>]*class\s*=\s*["'][^"']*\btishi\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi)]
      .map((match) => textFromHtml(match[1]))
      .filter(Boolean).join(' ');
    return { ok: false, message: tishi || `CAS 登录失败（HTTP ${response.status}）` };
  }

  // 勾选对应平台的「同时切换 MIS」时，登录前 GET slogout 退出 MIS，
  // 避免切换账号后仍残留旧账号的 MIS 会话。
  async function logoutMisIfEnabled(key = SWITCH_MIS_LOGOUT_KEY) {
    try {
      const stored = await chrome.storage.local.get([key]);
      if (stored?.[key] === false) return;
      await fetch(MIS_SLOGOUT_URL, {
        credentials: 'include', cache: 'no-store', redirect: 'follow'
      });
    } catch {
      // MIS 登出失败不阻塞统一身份认证登录
    }
  }

  function needsManualCaptcha(error) {
    const code = String(error?.code || '').toLowerCase();
    return code === 'captcha-module-missing'
      || code.includes('captcha-resources-missing')
      || code.includes('captcha-module-missing');
  }

  async function recordCasLoginResult(loginName, password, result) {
    const id = String(loginName || '').trim();
    if (result?.ok) {
      const profile = await fetchCasProfile().catch(() => null);
      await saveSsoAccount(id, {
        password: String(password ?? ''),
        lastLoginAt: Date.now(),
        ...(profile?.userName ? { userName: profile.userName } : {})
      });
      await broadcastStatus({
        status: 'login-done',
        loginName: id,
        userName: profile?.userName || ''
      });
    } else {
      await broadcastStatus({ status: 'login-error', loginName: id, error: result?.message });
    }
    return result;
  }

  function manualCaptchaResponse(challenge, message = '') {
    return {
      ok: false,
      code: 'CAPTCHA_INPUT_REQUIRED',
      message: message || '请查看验证码图片并输入结果',
      challengeId: challenge.id,
      system: challenge.system,
      captchaImage: String(challenge.page?.captchaImageDataUrl || challenge.page?.captchaImageUrl || '')
    };
  }

  function manualCaptchaStorageKey(challengeId) {
    return `${MANUAL_CAPTCHA_SESSION_PREFIX}${String(challengeId || '')}`;
  }

  function scheduleManualCaptchaExpiry(challenge) {
    clearTimeout(challenge.timer);
    const remaining = Math.max(0, Number(challenge.expiresAt || 0) - Date.now());
    challenge.timer = setTimeout(() => { void discardManualCaptcha(challenge.id); }, remaining);
    return challenge;
  }

  async function persistManualCaptcha(challenge) {
    const { timer: _timer, ...stored } = challenge;
    await chrome.storage.session.set({ [manualCaptchaStorageKey(challenge.id)]: stored });
  }

  async function getManualCaptcha(challengeId) {
    const id = String(challengeId || '');
    const current = pendingManualCaptchas.get(id);
    if (current) return current;
    const key = manualCaptchaStorageKey(id);
    const stored = await chrome.storage.session.get([key]).catch(() => ({}));
    const challenge = stored?.[key];
    if (!challenge || String(challenge.id || '') !== id) return null;
    if (Number(challenge.expiresAt || 0) <= Date.now()) {
      await chrome.storage.session.remove(key).catch(() => {});
      return null;
    }
    challenge.timer = null;
    pendingManualCaptchas.set(id, scheduleManualCaptchaExpiry(challenge));
    return challenge;
  }

  async function discardManualCaptcha(challengeId) {
    const id = String(challengeId || '');
    const key = manualCaptchaStorageKey(id);
    let challenge = pendingManualCaptchas.get(id);
    if (!challenge) {
      const stored = await chrome.storage.session.get([key]).catch(() => ({}));
      challenge = stored?.[key] || null;
    }
    await chrome.storage.session.remove(key).catch(() => {});
    if (!challenge) return false;
    pendingManualCaptchas.delete(id);
    clearTimeout(challenge.timer);
    return true;
  }

  async function keepManualCaptcha({ page, loginName, password, system = 'CAS' }, message) {
    const id = crypto.randomUUID();
    const challenge = {
      id,
      page,
      loginName,
      password,
      system,
      expiresAt: Date.now() + MANUAL_CAPTCHA_TTL_MS,
      timer: null
    };
    pendingManualCaptchas.set(id, scheduleManualCaptchaExpiry(challenge));
    await persistManualCaptcha(challenge);
    return manualCaptchaResponse(challenge, message);
  }

  async function submitManualCaptcha(challengeId, captchaAnswer) {
    const id = String(challengeId || '');
    const challenge = await getManualCaptcha(id);
    if (!challenge) {
      return { ok: false, code: 'CAPTCHA_CHALLENGE_EXPIRED', message: '验证码已过期，请重新登录' };
    }
    const answer = String(captchaAnswer ?? '').trim();
    if (!answer) return manualCaptchaResponse(challenge, '请输入验证码');
    let result;
    try {
      if (challenge.system === 'SSO') {
        await discardManualCaptcha(id);
        return await navigator.locks.request('bjtu-sso-login', () =>
          submitSsoLogin(challenge.page, challenge.loginName, challenge.password, answer));
      }
      result = await submitCasLogin({
        csrf: challenge.page.csrf,
        captchaKey: challenge.page.captchaKey,
        captchaAnswer: answer,
        loginName: challenge.loginName,
        password: challenge.password
      });
      if (!result.ok && /认证码/.test(String(result.message || ''))) {
        const page = await readLoginPage();
        if (!page.ok) {
          await discardManualCaptcha(id);
          return page;
        }
        challenge.page = page;
        await persistManualCaptcha(challenge);
        return manualCaptchaResponse(challenge, result.message || '验证码错误，请重新输入');
      }
      await discardManualCaptcha(id);
      return recordCasLoginResult(challenge.loginName, challenge.password, result);
    } catch (error) {
      await discardManualCaptcha(id);
      throw error;
    }
  }

  async function loginWithPassword(loginName, password, { allowManualCaptcha = false, onProgress } = {}) {
    const id = String(loginName || '').trim();
    if (!id) throw new Error('请输入账号（学号）');
    const secret = String(password || (await getSsoAccounts())[id]?.password || '');
    if (!secret) throw new Error('此账号没有已保存的密码，请输入密码');
    await clearCasCookies();
    await logoutMisIfEnabled();
    let lastResult = { ok: false, message: 'CAS 未返回登录结果' };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const page = await readLoginPage();
      if (!page.ok) return page;
      let captchaAnswer;
      try {
        await onProgress?.('recognizing-captcha', id);
        captchaAnswer = await recognizeCasCaptcha(page.captchaImageUrl);
      } catch (error) {
        if (allowManualCaptcha && needsManualCaptcha(error)) {
          return keepManualCaptcha({ page, loginName: id, password: secret }, String(error?.message || error));
        }
        return { ok: false, message: String(error?.message || error) };
      }
      await onProgress?.('submitting-login', id);
      lastResult = await submitCasLogin({
        csrf: page.csrf,
        captchaKey: page.captchaKey,
        captchaAnswer,
        loginName: id,
        password: secret
      });
      if (lastResult.ok || !/认证码/.test(String(lastResult.message || ''))) break;
      await wait(300);
    }
    return recordCasLoginResult(id, secret, lastResult);
  }

  async function loginSavedCasAccount(loginName, options = {}) {
    const id = String(loginName || '').trim();
    const account = (await getSsoAccounts())[id];
    if (!account) throw new Error('未保存此 CAS 账号');
    if (!account.password) throw new Error('此账号没有已保存的密码');
    return loginWithPassword(id, account.password, options);
  }

  // 打开选项页时若尚未登录且存在已保存密码的账号，
  // 使用其中最近一次登录的账号自动登录。
  async function autoLoginSavedCasAccount(options = {}) {
    const profile = await fetchCasProfile().catch(() => null);
    if (profile) return { ok: true, skipped: true };
    const accounts = await getSsoAccounts();
    const candidates = Object.values(accounts)
      .filter((account) => account.password)
      .sort((a, b) => Number(b.lastLoginAt || b.updatedAt || 0) - Number(a.lastLoginAt || a.updatedAt || 0));
    const target = candidates[0];
    if (!target) return { ok: false, code: 'no-saved-account', message: '没有已保存密码的账号' };
    const result = await loginWithPassword(target.loginName, target.password, options);
    return result.ok ? { ok: true, loginName: target.loginName, auto: true } : result;
  }

  async function buildSsoContext() {
    const stored = await chrome.storage.local.get([LOGIN_NAME_KEY, LEGACY_LOGIN_NAME_KEY, 'username']);
    const accounts = await getSsoAccounts();
    const loginName = String(stored?.[LOGIN_NAME_KEY] || stored?.[LEGACY_LOGIN_NAME_KEY] || stored?.username || '').trim();
    const summaries = Object.values(accounts)
      .map((account) => ({
        loginName: account.loginName,
        userName: String(account.userName || ''),
        hasPassword: !!account.password,
        updatedAt: Number(account.updatedAt || 0),
        lastLoginAt: Number(account.lastLoginAt || 0)
      }))
      .sort((a, b) => Number(b.lastLoginAt || b.updatedAt || 0) - Number(a.lastLoginAt || a.updatedAt || 0));
    return { ok: true, loginName, accounts: summaries };
  }

  function extractLoginCredentials(details) {
    if (String(details?.method || '').toUpperCase() !== 'POST' || details?.type !== 'main_frame') return null;
    try {
      const url = new URL(String(details?.url || ''));
      if (url.hostname !== 'cas.bjtu.edu.cn' || !/^\/auth\/login\/?$/i.test(url.pathname)) return null;
    } catch {
      return null;
    }
    const formData = details?.requestBody?.formData || {};
    let loginName = String(formData.loginname?.[0] || '').trim();
    let password = String(formData.password?.[0] || '');
    if ((!loginName || !password) && details?.requestBody?.raw?.[0]?.bytes) {
      try {
        const params = new URLSearchParams(new TextDecoder().decode(details.requestBody.raw[0].bytes));
        loginName = loginName || String(params.get('loginname') || '').trim();
        password = password || String(params.get('password') || '');
      } catch {
        // Ignore an unsupported request-body encoding.
      }
    }
    return loginName && password ? { loginName, password, capturedAt: Date.now() } : null;
  }

  function extractSsoLoginRequest(details) {
    if (details.method !== 'POST' || details.type !== 'main_frame') return null;
    const url = new URL(details.url);
    if (url.origin !== 'https://sso.bjtu.edu.cn' || !/^\/sso\/login\/?$/.test(url.pathname)) return null;
    const params = new URLSearchParams((details.requestBody?.raw || [])
      .map((part) => part.bytes ? new TextDecoder().decode(part.bytes) : '').join(''));
    const value = (name) => String(details.requestBody?.formData?.[name]?.[0] ?? params.get(name) ?? '');
    if (value('loginType') !== 'username_password') return null;
    const loginName = value('username').trim();
    const requestPassword = value('password');
    return loginName && requestPassword ? {
      loginName, requestPassword, flowId: value('flowId'),
      requestId: details.requestId, capturedAt: Date.now(), redirected: false
    } : null;
  }

  function loginProgressReporter(message) {
    const requestId = String(message?.payload?.requestId || '');
    if (!requestId) return undefined;
    return (stage, loginName) => broadcastStatus({ status: 'login-progress', requestId, loginName, stage });
  }

  if (typeof chrome === 'object' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'CAS_CAPTURE_SSO_CREDENTIALS') {
        const url = new URL(_sender.url || 'about:blank');
        const data = message.payload;
        if (_sender.id !== chrome.runtime.id || !Number.isInteger(_sender.tab?.id) || _sender.tab.id < 0
            || _sender.frameId !== 0 || url.origin !== 'https://sso.bjtu.edu.cn' || !/^\/(?:sso\/login|o\/authorize)\/?$/.test(url.pathname)
            || typeof data?.loginName !== 'string' || !data.loginName || typeof data.password !== 'string' || !data.password
            || typeof data.requestPassword !== 'string' || !data.requestPassword || typeof data.flowId !== 'string') {
          sendResponse({ ok: false });
          return false;
        }
        pendingSsoCredentialsByTab.set(_sender.tab.id, { ...data, capturedAt: Date.now() });
        sendResponse({ ok: true });
        return false;
      }
      if (message?.type === 'SSO_LOGIN_WITH_PASSWORD' || message?.type === 'SSO_AUTO_LOGIN') {
        if (_sender.id !== chrome.runtime.id || _sender.url && !String(_sender.url).startsWith(chrome.runtime.getURL(''))) {
          sendResponse({ ok: false, message: '仅允许扩展页面调用 SSO 登录' });
          return false;
        }
        navigator.locks.request('bjtu-sso-login', () => message.type === 'SSO_AUTO_LOGIN'
          ? autoLoginSavedSsoAccount() : loginSso(message.payload?.loginName, message.payload?.password))
          .then(sendResponse)
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_LOGIN_WITH_PASSWORD') {
        loginWithPassword(message?.payload?.loginName, message?.payload?.password, {
          allowManualCaptcha: message?.payload?.allowManualCaptcha === true,
          onProgress: loginProgressReporter(message)
        })
          .then((result) => sendResponse(result))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_SWITCH_ACCOUNT') {
        loginSavedCasAccount(message?.payload?.loginName, {
          allowManualCaptcha: message?.payload?.allowManualCaptcha === true,
          onProgress: loginProgressReporter(message)
        })
          .then((result) => sendResponse({ ok: true, ...result }))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_SUBMIT_CAPTCHA') {
        submitManualCaptcha(message?.payload?.challengeId, message?.payload?.captchaAnswer)
          .then((result) => sendResponse(result))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_CANCEL_CAPTCHA') {
        discardManualCaptcha(message?.payload?.challengeId)
          .then(() => sendResponse({ ok: true }))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_AUTO_LOGIN') {
        autoLoginSavedCasAccount({
          allowManualCaptcha: message?.payload?.allowManualCaptcha === true,
          onProgress: loginProgressReporter(message)
        })
          .then((result) => sendResponse(result))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      if (message?.type === 'CAS_GET_CONTEXT') {
        buildSsoContext()
          .then((result) => sendResponse(result))
          .catch((error) => sendResponse({ ok: false, message: String(error?.message || error) }));
        return true;
      }
      return false;
    });

    // 监测用户自行提交的 CAS 登录表单（含 /auth/login/?next=… 等带参数变体）：
    // 提交后仍停留在登录页视为失败并丢弃；离开登录页（跳转到任意站点）
    // 即视为成功，保存捕获到的账密；账号与密码均未变化时不重复 toast。
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.status !== 'complete') return;
      let pending = pendingCredentialsByTab.get(tabId);
      const ssoCredentials = pendingSsoCredentialsByTab.get(tabId);
      const ssoRequest = pendingSsoRequestsByTab.get(tabId);
      const ssoVerified = ssoCredentials && ssoRequest?.redirected
        && Date.now() - ssoCredentials.capturedAt < MANUAL_CAPTCHA_TTL_MS
        && ssoCredentials.loginName === ssoRequest.loginName
        && ssoCredentials.requestPassword === ssoRequest.requestPassword
        && ssoCredentials.flowId === ssoRequest.flowId;
      const system = ssoVerified ? 'SSO' : 'CAS';
      if (ssoVerified) pending = ssoCredentials;
      pendingCredentialsByTab.delete(tabId);
      pendingSsoCredentialsByTab.delete(tabId);
      pendingSsoRequestsByTab.delete(tabId);
      if (!pending) return;
      let parsed = null;
      try { parsed = new URL(String(changeInfo?.url || tab?.url || '')); } catch { parsed = null; }
      const stillOnLoginPage = parsed?.hostname === 'cas.bjtu.edu.cn'
        && /^\/auth\/login(?:\/|$)/i.test(parsed.pathname);
      if (!parsed || stillOnLoginPage || (system === 'SSO' && (parsed.protocol !== 'https:' || parsed.hostname === 'sso.bjtu.edu.cn'))) return;
      void (async () => {
        const accounts = await getSsoAccounts();
        const prior = accounts[pending.loginName];
        const unchanged = !!prior && prior.password === pending.password;
        const profile = await (system === 'CAS' ? fetchCasProfile() : fetchSsoProfile(pending.loginName)).catch((error) => {
          console.warn('[bjtu] identity name lookup failed:', String(error?.message || error));
          return null;
        });
        await saveSsoAccount(pending.loginName, {
          password: pending.password,
          lastLoginAt: Date.now(),
          ...(profile?.userName ? { userName: profile.userName } : {})
        });
        await broadcastStatus({
          status: 'credentials-saved',
          system,
          loginName: pending.loginName,
          userName: profile?.userName || '',
          unchanged,
          silent: true
        });
        if (!unchanged) {
          await showSsoPageToast(
            tabId,
            `统一身份认证登录成功，已保存账号 ${pending.loginName} 的登录密码`
          );
        }
      })().catch(() => {});
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      pendingCredentialsByTab.delete(tabId);
      pendingSsoCredentialsByTab.delete(tabId);
      pendingSsoRequestsByTab.delete(tabId);
    });

    chrome.webRequest.onBeforeRequest.addListener((details) => {
      if (details.tabId < 0) return;
      const request = extractSsoLoginRequest(details);
      if (request) pendingSsoRequestsByTab.set(details.tabId, request);
    }, { urls: ['https://sso.bjtu.edu.cn/sso/login*'] }, ['requestBody']);

    chrome.webRequest.onBeforeRedirect.addListener((details) => {
      const pending = pendingSsoRequestsByTab.get(details.tabId);
      if (!pending || pending.requestId !== details.requestId || ![302, 303].includes(details.statusCode)) return;
      const target = new URL(details.redirectUrl);
      pending.redirected = target.protocol === 'https:'
        && !(target.hostname === 'sso.bjtu.edu.cn' && /^\/sso\/login(?:\/|$)/.test(target.pathname));
    }, { urls: ['https://sso.bjtu.edu.cn/sso/login*'] });

    chrome.webRequest.onErrorOccurred.addListener((details) => {
      if (pendingSsoRequestsByTab.get(details.tabId)?.requestId !== details.requestId) return;
      pendingSsoCredentialsByTab.delete(details.tabId);
      pendingSsoRequestsByTab.delete(details.tabId);
    }, { urls: ['https://sso.bjtu.edu.cn/sso/login*'] });

    chrome.webRequest.onBeforeRequest.addListener(
      (details) => {
        const credentials = extractLoginCredentials(details);
        if (credentials && Number(details?.tabId ?? -1) >= 0) {
          pendingCredentialsByTab.set(Number(details.tabId), credentials);
        }
      },
      { urls: ['https://cas.bjtu.edu.cn/auth/login*'] },
      ['requestBody']
    );
  }

  void migrateLegacySsoStorage().catch(() => {});

  global.BjtuSsoSystemInternals = {
    async currentIdentity() {
      const sso = await fetchSsoProfile('', {allowSessionRetry:false}).catch(() => null);
      if (sso) return sso;
      const cas = await fetchCasProfile();
      const loginName = cas?.email?.match(/^([^@]+)@bjtu\.edu\.cn$/i)?.[1];
      return loginName ? {loginName,userName:cas.userName} : null;
    },
    openLoginOptions,
    loginSelectedSavedAccount,
    getContext: () => buildSsoContext(),
    loginWithPassword: (args) => loginWithPassword(args?.loginName, args?.password),
    loginSavedAccount: (args) => loginSavedCasAccount(args?.loginName),
    autoLoginSavedAccount: () => autoLoginSavedCasAccount(),
    loginSso: (args) => loginSso(args?.loginName, args?.password),
    autoLoginSavedSsoAccount: () => autoLoginSavedSsoAccount(),
    fetchProfile: () => fetchCasProfile(),
    fetchSsoProfile: (args) => fetchSsoProfile(args?.loginName),
    extractLoginCredentials,
    parseProfilePage
  };
})(globalThis);
