// Observe only responses already requested by the official class page.
(() => {
  const relevant = url => /^https:\/\/i-api\.jielong\.com\/api\/(UserGroup\/UserGroupPages|Thread\/GroupThreads|Homework\/HomeworkDetail)\?/i.test(url);
  function publish(url, data, status) {
    document.dispatchEvent(new CustomEvent('bjtu-jlgj-response', {
      detail: JSON.stringify({url, data, status})
    }));
  }
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      if (!relevant(this.responseURL)) return;
      try {
        const data = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
        publish(this.responseURL, data, this.status);
      } catch { /* not a JSON response */ }
    }, {once:true});
    return send.apply(this, args);
  };
  const fetchPage = window.fetch;
  window.fetch = function (...args) {
    const result = fetchPage.apply(this, args);
    if (args[1]?.bjtuWebsiteRead) return result;
    result.then(response => {
      if (relevant(response.url)) return response.clone().json().then(data =>
        publish(response.url, data, response.status));
    }).catch(() => {});
    return result;
  };
})();
