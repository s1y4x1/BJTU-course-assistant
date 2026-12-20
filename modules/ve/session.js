function normalizePlatformSessionId(v) {
  return globalThis.BjtuVeHomeworkCore?.normalizeSessionId?.(v) || String(v || '').trim();
}

function maybeUpdatePlatformSessionIdFromResponse(res) {
  try {
    if (!res || !res.headers) return;
    const sid = normalizePlatformSessionId(res.headers.get('sessionId') || res.headers.get('sessionid') || '');
    if (sid && sid !== runtimePlatformSessionId) {
      runtimePlatformSessionId = sid;
      globalThis.BjtuVeHomeworkCore?.setSessionId?.(sid);
    }
  } catch {
    // ignore
  }
}

async function getPlatformSessionId() {
  const sid = globalThis.BjtuVeHomeworkCore?.getSessionId?.() || runtimePlatformSessionId || DEFAULT_PLATFORM_SESSION_ID;
  runtimePlatformSessionId = sid;
  return sid;
}

async function getCookieJsessionid() {
  const cookie = await chrome.cookies.get({ url: `${BASE}/ve/`, name: 'JSESSIONID' });
  return cookie?.value || '';
}

// Manual session entry must not erase cookies belonging to other applications.
async function reconcileJsessionidCookies(value) {
  const target = String(value || '').trim();
  if (!target) return;
  const url = `${BASE}/ve/`;
  const cookie = await chrome.cookies.get({url, name:'JSESSIONID'});
  if (cookie?.path === '/ve/') await chrome.cookies.remove({url, name:'JSESSIONID', storeId:cookie.storeId});
  await chrome.cookies.set({url, name:'JSESSIONID', value:target, path:'/ve', httpOnly:true});
}

async function syncJsessionidToUi() {
  const jsid = await getCookieJsessionid();
  // Do not overwrite manual input when username is empty (JSESSIONID mode)
  const canOverwrite = jsessionidInput.readOnly || !jsessionidInput.value.trim();
  if (jsid && canOverwrite) {
    jsessionidInput.value = jsid;
    await setLocal('jsessionid', jsid);
  }
  return jsid;
}

function updateJsessionidState() {
  const hasUser = !!usernameInput.value.trim();
  if (hasUser) {
    jsessionidInput.readOnly = true;
    jsessionidInput.style.backgroundColor = '#f0f0f0';
    jsessionidInput.placeholder = '自动获取';
  } else {
    jsessionidInput.readOnly = false;
    jsessionidInput.style.backgroundColor = '#fff';
    jsessionidInput.placeholder = '请输入 JSESSIONID';
  }
}
