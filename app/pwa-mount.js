if (location.pathname === '/bjtuca/' && !location.hash && ['', '?launch=1'].includes(location.search)) {
  const open = async () => {
    try {
      const response = await chrome.runtime.sendMessage({type:'OPEN_INSTALLED_COURSE_APP'});
      if (!response?.ok) throw new Error();
    } catch {
      document.querySelector('p').textContent = '打开失败，请重新加载扩展并刷新本页。';
    }
  };
  if (location.search === '?launch=1' || matchMedia('(display-mode: standalone)').matches) void open();
  else {
    document.querySelector('p').textContent = '已连接课程助手扩展。安装后启动应用会直接打开完整版。';
    const button = document.createElement('button');
    button.textContent = '打开课程助手';
    button.onclick = open;
    document.querySelector('article a').replaceWith(button);
  }
}
