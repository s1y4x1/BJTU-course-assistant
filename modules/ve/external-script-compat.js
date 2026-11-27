if (location.origin === 'http://123.121.147.7:88'
    && location.pathname === '/ve/back/coursePlatform/coursePlatform.shtml'
    && new URLSearchParams(location.search).get('method') === 'toCoursePlatformIndex') {
  globalThis.GM_addStyle = css => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).append(style);
    return style;
  };
  globalThis.GM_xmlhttpRequest = details => {
    const controller = new AbortController();
    const run = async () => {
      const url = new URL(details.url, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/ve/') || url.username || url.password
          || String(details.method || 'GET').toUpperCase() !== 'GET') throw new Error('仅允许智慧课程平台同源 GET 请求');
      const response = await fetch(url, { credentials: 'same-origin', redirect: 'error', signal: controller.signal });
      return { status: response.status, responseText: await response.text(), finalUrl: response.url };
    };
    void run().then(details.onload, error => details.onerror?.({ error: error.message }));
    return { abort: () => controller.abort() };
  };
}
