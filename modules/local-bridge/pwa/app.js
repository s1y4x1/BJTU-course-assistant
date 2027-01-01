const $ = selector => document.querySelector(selector);
const statusLine = $('[role=status]');
const labels = {ve:'智慧课程平台',ykt:'雨课堂',mrjzy:'每日交作业',jlgj:'接龙管家',
  mooc:'中国大学MOOC',xuetangx:'学堂在线',citel:'CITEL',phyvlab:'物理在线'};
const pair = location.hash.slice(1);
if (/^[a-p]{32}:[a-f0-9-]{36}$/.test(pair)) {
  localStorage.setItem('coursePair',pair);
  history.replaceState(null,'',location.pathname);
}
const summary = () => JSON.parse(localStorage.getItem('courseSummary') || 'null');
function render() {
  const query = $('input').value.trim().toLowerCase();
  const items = summary()?.items || [];
  for (const kind of ['homework','course']) {
    const list = $('#'+kind);
    list.replaceChildren();
    for (const item of items) {
      const info = [labels[item.platform] || item.platform,item.courseName].filter(Boolean).join(' · ');
      if (item.kind !== kind || !(item.title+' '+info).toLowerCase().includes(query)) continue;
      const row = document.createElement('li'), meta = document.createElement('small');
      meta.textContent = info;
      row.append(item.title,meta);
      list.append(row);
    }
    if (!list.childElementCount) {
      const row = document.createElement('li');
      row.textContent = query ? '无匹配结果' : '暂无记录';
      list.append(row);
    }
  }
}
async function request(type) {
  const saved = localStorage.getItem('coursePair');
  const [id,key] = (saved || '').split(':');
  try {
    if (!id || !globalThis.chrome?.runtime?.sendMessage) throw new Error();
    const result = await chrome.runtime.sendMessage(id,{type,key});
    if (saved !== localStorage.getItem('coursePair')) return;
    if (!result?.ok) throw new Error();
    if (type === 'course-window') return;
    if (result.savedAt) localStorage.setItem('courseSummary',JSON.stringify(result));
    else localStorage.removeItem('courseSummary');
    render();
    statusLine.textContent = result.savedAt ? '扩展缓存更新于 '+new Date(result.savedAt).toLocaleString() :
      '暂无课程缓存，请打开完整版并加载课程。';
  } catch {
    statusLine.textContent = (summary() ? '正在显示离线摘要。' : '')+'请在同一浏览器的扩展选项中点击「打开 / 安装 PWA」连接。';
  }
}
$('#refresh').onclick = () => request('course-summary');
$('#open').onclick = () => request('course-window');
$('input').oninput = render;
$('#clear').onclick = () => {
  localStorage.removeItem('courseSummary');
  localStorage.removeItem('coursePair');
  render();
  statusLine.textContent = '已断开连接并清除摘要';
};
window.addEventListener('beforeinstallprompt',event => {
  event.preventDefault();
  $('#install').hidden = false;
  $('#install').onclick = () => {
    $('#install').hidden = true;
    event.prompt();
  };
});
window.addEventListener('storage',render);
navigator.serviceWorker.register('./sw.js').catch(()=>{statusLine.textContent = '离线资源安装失败，请重新打开页面';});
render();
void request('course-summary');
