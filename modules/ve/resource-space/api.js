// VE resource-space requests and response normalization.

function normalizeResourceSearchKeyword(v) {
  return String(v || '').trim();
}

function normalizeVeResourceItems(result) {
  return (Array.isArray(result) ? result : []).map((it, idx) => {
    const rpId = String(it?.rpId || it?.id || `${idx}-${it?.rpName || ''}`).trim();
    return {
      id: rpId || String(idx),
      name: String(it?.rpName || it?.name || '未命名文件').trim(),
      extName: String(it?.extName || it?.rpPrix || '').trim(),
      url: normalizeResourceUrl(it?.resUrl || it?.downloadUrl || ''),
      inputTime: String(it?.inputTime || it?.createTime || '').trim(),
      sizeMb: formatResourceSizeMb(it?.rpSize),
      sizeMbRaw: Number(it?.rpSize)
    };
  }).filter((it) => !!it.url);
}

async function fetchResourceSpaceListRaw(rows = 10, searchName = '') {
  const url = `${BASE_VE}back/resourceSpace.shtml?method=resourceSpaceList`;
  const safeRows = String(Math.max(1, Number(rows) || 10));
  const encodedSearch = encodeURIComponent(encodeURIComponent(normalizeResourceSearchKeyword(searchName)));
  const body = `type=1&rows=${safeRows}&searchName=${encodedSearch}`;
  const { text, res } = await fetchText(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body
  });
  if (isLikelyLoginPageHtml(text, res?.url)) return { loginRequired: true, total: 0, result: [] };
  if (String(text || '').trim() === '{}') return { loginRequired: false, total: 0, result: [] };
  let data = null;
  try { data = parseVeJson(text); } catch { data = null; }
  if (!data || typeof data !== 'object') return { loginRequired: true, total: 0, result: [] };
  const total = Number(data.total || 0);
  const result = Array.isArray(data.result) ? data.result : [];
  return { loginRequired: false, total, result };
}

async function queryVeResourceSpace(args = {}) {
  const keyword = normalizeResourceSearchKeyword(String(args?.searchName || ''));
  let payload = await fetchResourceSpaceListRaw(10, keyword);
  if (payload.loginRequired) {
    throw Object.assign(new Error('智慧课程平台未登录，请先调用 ve.login()'), { code: 'LOGIN_REQUIRED' });
  }
  if (Number(payload.total) > 10) payload = await fetchResourceSpaceListRaw(payload.total, keyword);
  const items = normalizeVeResourceItems(payload.result);
  if (!items.length) {
    const user = await fetchCurrentVeUserInfoOnce().catch(() => null);
    if (user && !isVeTeacherUserInfo(user)) return { items: [], total: 0, error: '请先登录教师账号' };
  }
  return { items, total: items.length };
}
