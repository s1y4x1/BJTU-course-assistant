(function extendVeCourseMenu() {
  'use strict';

  const path = '/ve/back/coursePlatform/coursePlatform.shtml';
  const page = new URL(location.href);
  if (page.pathname !== path || page.searchParams.get('method') !== 'toCoursePlatform') return;

  const common = {
    CMENU: null, CTINGYONG: '1', HELP_CONTENTS: '', IMG_PATH_1: '', IMG_PATH_2: '',
    SYS_NO: 1, IS_MENU: 1, outsys_id: ''
  };
  const entries = [
    { ID: '060F9D4FEB6C4753A80EE91D6C17098B', CCODE: '10445', CNAME: '选课学生管理 [NEW]', CUPCODE: '10432', CHREF: '', ILEVEL: 2, ISDOWNLEVEL: 2, ORDER_ID: 2 },
    { ID: 'C80424B285EF4E559C9F5E35175B1A27', CCODE: '10446', CNAME: '选课学生名单', CUPCODE: '10445', CHREF: path.slice(3) + '?method=toCoursePlatform&courseToPage=10446', ILEVEL: 3, ISDOWNLEVEL: 1, ORDER_ID: 1 },
    { ID: '12168D89CDC14218BB3F5C6F4DA18FFB', CCODE: '10447', CNAME: '学生通讯录', CUPCODE: '10445', CHREF: path.slice(3) + '?method=toCoursePlatform&courseToPage=10447', ILEVEL: 3, ISDOWNLEVEL: 1, ORDER_ID: 2 },
    { ID: '94B8E970AEFA44C59A6C82BD54D086B6', CCODE: '10448', CNAME: '学生分组设置', CUPCODE: '10445', CHREF: path.slice(3) + '?method=toCoursePlatform&courseToPage=10448', ILEVEL: 3, ISDOWNLEVEL: 1, ORDER_ID: 3 }
  ].map(entry => ({ ...common, ...entry }));

  function matches(input) {
    try {
      const url = new URL(input, location.href);
      return url.origin === page.origin && url.pathname === path
        && url.searchParams.get('method') === 'getUserModulePermission';
    } catch { return false; }
  }

  function extend(data) {
    if (!Array.isArray(data?.result)) return data;
    const missing = entries.filter(entry => !data.result.some(item => item?.ID === entry.ID || String(item?.CCODE) === entry.CCODE));
    if (!missing.length) return data;
    const result = [...data.result];
    const index = result.findIndex(item => item?.ID === '3A3559A97844472EAF25F167BD164477' || String(item?.CCODE) === '10449');
    result.splice(index < 0 ? result.length : index, 0, ...missing.map(entry => ({ ...entry })));
    return { ...data, result };
  }

  function extendText(text) {
    try {
      const data = JSON.parse(text), updated = extend(data);
      return updated === data ? text : JSON.stringify(updated);
    } catch { return text; }
  }

  // Only change the menu presented by the client. Server-side authorization is unchanged.
  const originalFetch = window.fetch;
  window.fetch = async function (input, init) {
    const response = await originalFetch.apply(this, arguments);
    if (!matches(input instanceof Request ? input.url : input) || !response.ok) return response;
    try {
      const charset = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || 'utf-8';
      const text = new TextDecoder(charset).decode(await response.clone().arrayBuffer());
      const updated = extendText(text);
      if (updated === text) return response;
      const headers = new Headers(response.headers);
      headers.set('content-type', 'application/json; charset=utf-8');
      headers.delete('content-length');
      headers.delete('content-encoding');
      const replacement = new Response(updated, { status: response.status, statusText: response.statusText, headers });
      const decorate = value => {
        for (const key of ['url', 'redirected', 'type']) Object.defineProperty(value, key, { value: response[key] });
        const clone = value.clone.bind(value);
        value.clone = () => decorate(clone());
        return value;
      };
      return decorate(replacement);
    } catch { return response; }
  };

  // Getters also work for synchronous XHR and handlers registered before send().
  const requests = new WeakMap();
  const prototype = XMLHttpRequest.prototype;
  const originalOpen = prototype.open;
  prototype.open = function (method, url) {
    requests.set(this, { enabled: matches(url) });
    return originalOpen.apply(this, arguments);
  };
  for (const key of ['responseText', 'response']) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    Object.defineProperty(prototype, key, {
      ...descriptor,
      get() {
        const raw = descriptor.get.call(this), state = requests.get(this);
        if (!state?.enabled || this.readyState !== 4 || this.status < 200 || this.status >= 300) return raw;
        const json = key === 'response' && this.responseType === 'json';
        if (!json && this.responseType && this.responseType !== 'text') return raw;
        const cacheKey = json ? 'json' : 'text';
        if (!state[cacheKey] || state[cacheKey].raw !== raw) {
          state[cacheKey] = { raw, updated: json ? extend(raw) : extendText(raw) };
        }
        return state[cacheKey].updated;
      }
    });
  }
})();
