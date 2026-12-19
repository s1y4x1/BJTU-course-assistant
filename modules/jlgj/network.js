const JLGJ_API_BASE = 'https://i-api.jielong.com';
const JLGJ_WEB_BASE = 'https://i.jielong.com/my-class';
const JLGJ_GROUP_LIST_API = `${JLGJ_API_BASE}/api/UserGroup/UserGroupPages?pageIndex=1&pageSize=20`;

async function getJlgjAuthHeaders() {
  try {
    const cookieSets = await Promise.all([
      chrome.cookies.getAll({ url: 'https://i.jielong.com/' }),
      chrome.cookies.getAll({ url: 'https://i-api.jielong.com/' })
    ]);
    const cookies = cookieSets.flat();
    const tokenCookie = (cookies || []).find((cookie) => String(cookie?.name || '').toLowerCase() === 'token');
    let token = String(tokenCookie?.value || '').trim();
    try { token = decodeURIComponent(token); } catch { /* Keep the raw cookie value. */ }
    token = token.replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '').trim();
    return { authorization: token ? `Bearer ${token}` : '', token };
  } catch {
    return { authorization: '', token: '' };
  }
}

function extractJlgjData(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && payload.Data !== undefined) return payload.Data;
  if (payload && payload.data !== undefined) return payload.data;
  return null;
}

function extractJlgjList(payload) {
  const data = extractJlgjData(extractJlgjData(payload));
  return Array.isArray(data) ? data : null;
}

function isJlgjUnauthorizedPayload(payload) {
  const type = String(payload?.Type ?? payload?.type ?? '').trim();
  const dataText = String(payload?.Data ?? payload?.data ?? '').trim();
  return type === '100000' || type === '100001' || /请先授权登录小程序/i.test(dataText);
}

function jlgjWarningError(previous = false) {
  const reason = previous ? '上次收到账号异常提醒，自动读取已暂停' : '接龙管家提示账号存在异常浏览行为，已停止读取';
  return Object.assign(new Error(reason + '。请在官网确认账号状态后，手动重新启用接龙管家。'), { code: 'JLGJ_WARNING' });
}

// Serialize the app and background monitor together. Check the pause flag inside
// the lock so queued detail requests stop after the first service warning.
let jlgjQueue = Promise.resolve();
function fetchJlgjJson(url, { signal, manual = false } = {}) {
  const read = async () => {
    signal?.throwIfAborted();
    const paused = (await chrome.storage.session?.get('jlgjPaused'))?.jlgjPaused;
    if (paused && !(manual && url === JLGJ_GROUP_LIST_API)) throw jlgjWarningError(true);
    const result = await requestJlgjJson(url, signal);
    if (paused && result.ok && !result.unauthorized && extractJlgjList(result.data)) {
      await chrome.storage.session.remove('jlgjPaused');
    }
    return result;
  };
  if (globalThis.navigator?.locks) {
    return navigator.locks.request('bjtu-jlgj-read', signal ? { signal } : {}, read);
  }
  const pending = jlgjQueue.then(read);
  jlgjQueue = pending.catch(() => {});
  return pending;
}

async function requestJlgjJson(url, signal) {
  const headers = { Accept: 'application/json, text/plain, */*' };
  const auth = await getJlgjAuthHeaders();
  if (!auth.authorization) {
    return { ok: false, status: 401, data: null, unauthorized: true, message: '接龙管家登录 token 不存在' };
  }
  headers.authorization = auth.authorization;

  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers, signal
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: null,
      unauthorized: false,
      message: String(error?.message || error)
    };
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, status: res.status, data: null, unauthorized: [401,403].includes(res.status),
      message: `接龙管家返回的不是有效 JSON（HTTP ${res.status}）` };
  }
  if ([data?.Description, data?.description, data?.Message, data?.message, data?.Data, data?.data, data]
    .some(value => typeof value === 'string' && /账号异常提醒|检测到异常浏览行为/.test(value))) {
    await chrome.storage.session?.set({ jlgjPaused: true });
    throw jlgjWarningError();
  }
    const unauthorized = Number(res.status || 0) === 401 || Number(res.status || 0) === 403 || isJlgjUnauthorizedPayload(data);
    const type = String(data?.Type ?? data?.type ?? '');
    const reason = data?.Description || data?.description || data?.Message || data?.message
      || (typeof data?.Data === 'string' && data.Data.length < 180 ? data.Data : '');
    const message = `接龙管家请求失败（HTTP ${res.status}${type ? '，' + type : ''}）：${reason || '响应缺少列表数据'}`;
    return { ok: res.ok, status: res.status, data, unauthorized, message };
}
