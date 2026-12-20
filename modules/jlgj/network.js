const JLGJ_API_BASE = 'https://i-api.jielong.com';
const JLGJ_WEB_BASE = 'https://i.jielong.com/my-class';
const JLGJ_GROUP_LIST_API = `${JLGJ_API_BASE}/api/UserGroup/UserGroupPages?pageIndex=1&pageSize=20`;

async function hasJlgjSession() {
  const cookies = await Promise.all([JLGJ_WEB_BASE, JLGJ_API_BASE].map(url => chrome.cookies.getAll({url})));
  return cookies.flat().some(cookie => cookie.name.toLowerCase() === 'token' && !!cookie.value);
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

const JLGJ_CACHE = 'jlgjWebsite:';
function jlgjResponseKey(url) {
  const {origin, pathname, searchParams} = new URL(url);
  if (origin !== JLGJ_API_BASE) return '';
  const id = name => searchParams.get(name) || '';
  if (Number(id('pageIndex') || 1) !== 1) return '';
  switch (pathname.toLowerCase()) {
    case '/api/usergroup/usergrouppages': return JLGJ_CACHE + 'groups';
    case '/api/thread/groupthreads':
      if (/^[\w-]+$/.test(id('groupId')) && !Number(id('groupListType'))) return JLGJ_CACHE + 'threads:' + id('groupId');
      break;
    case '/api/homework/homeworkdetail':
      if (/^[\w-]+$/.test(id('threadId'))) return JLGJ_CACHE + 'detail:' + id('threadId');
  }
  return '';
}

async function fetchJlgjJson(url, {signal, openWebsite = false} = {}) {
  signal?.throwIfAborted();
  const key = jlgjResponseKey(url);
  const read = async () => (await chrome.storage.session.get(key))[key];
  if (openWebsite) {
    if (!await hasJlgjSession()) return {unauthorized:true};
    await navigator.locks.request('bjtu-jlgj-tab', {signal}, async () => {
      signal?.throwIfAborted();
      const tabs = await chrome.tabs.query({url:JLGJ_WEB_BASE + '*', windowType:'normal'});
      if (!tabs.length) await chrome.tabs.create({url:JLGJ_WEB_BASE, active:false});
      else if (!await read() && tabs[0].status === 'complete') await chrome.tabs.reload(tabs[0].id);
    });
  }
  const data = await read();
  if (data) return {ok:true, data};
  return {ok:false, waiting:openWebsite, message:'等待接龙管家官网加载数据'};
}
