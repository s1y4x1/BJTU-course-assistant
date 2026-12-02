if (location.origin === 'http://123.121.147.7:88'
    && location.pathname === '/ve/back/coursePlatform/coursePlatform.shtml'
    && new URLSearchParams(location.search).get('method') === 'toCoursePlatformIndex') {
  let sessionRequest;
  const readSessionId = source => {
    const start = source.search(/function\s+getCourseList\s*\(/);
    if (start < 0) return '';
    // The URL's sessionId is a navigation token, not the course API header.
    return /setRequestHeader\s*\(\s*(['"])sessionId\1\s*,\s*(['"])([^'"]+)\2\s*\)/i.exec(source.slice(start))?.[3] || '';
  };
  const resolveSessionId = async () => {
    for (const script of document.scripts) {
      const value = readSessionId(script.textContent || '');
      if (value) return value;
    }
    if (!sessionRequest) sessionRequest = (async () => {
      const response = await fetch(location.href, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`读取平台首页失败：HTTP ${response.status}`);
      const encoding = /gbk|gb2312/i.test(response.headers.get('content-type') || '') ? 'gbk' : 'utf-8';
      const source = new TextDecoder(encoding).decode(await response.arrayBuffer()).replace(/<!--[\s\S]*?-->/g, '');
      if (/\/ve\/(?:Timeout|Login_2)\.jsp/i.test(response.url) || /会话结束[\s\S]*重新登录/.test(source)) throw new Error('智慧课程平台登录已失效，请重新登录');
      const value = readSessionId(source);
      if (!value) throw new Error('平台首页未包含课程接口的 sessionId 请求头，请刷新或重新登录');
      return value;
    })().catch(error => { sessionRequest = null; throw error; });
    return sessionRequest;
  };
  let sessionPublished = false;
  const publishSessionId = () => {
    if (sessionPublished) return;
    sessionPublished = true;
    void resolveSessionId().then(value => {
      // The unchanged userscript installs an XHR header observer before calling
      // GM_addStyle. Notify that observer without sending a network request.
      const request = new XMLHttpRequest();
      request.open('GET', location.href, true);
      request.setRequestHeader('sessionId', value);
      request.abort();
    }).catch(error => {
      sessionPublished = false;
      console.warn('[bjtu] 外部作业脚本会话初始化失败：', error.message);
    });
  };
  globalThis.GM_addStyle = css => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).append(style);
    publishSessionId();
    return style;
  };
  globalThis.GM_xmlhttpRequest = details => {
    const controller = new AbortController();
    const run = async () => {
      const url = new URL(details.url, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/ve/') || url.username || url.password
          || String(details.method || 'GET').toUpperCase() !== 'GET') throw new Error('仅允许智慧课程平台同源 GET 请求');
      const headers = new Headers();
      for (const [name, value] of new Headers(details.headers || {})) {
        if (['accept', 'accept-language', 'sessionid', 'x-requested-with'].includes(name)) headers.set(name, value);
      }
      const response = await fetch(url, { headers, credentials: 'same-origin', redirect: 'error', signal: controller.signal });
      return { status: response.status, responseText: await response.text(), finalUrl: response.url };
    };
    void run().then(details.onload, error => details.onerror?.({ error: error.message }));
    return { abort: () => controller.abort() };
  };
}
