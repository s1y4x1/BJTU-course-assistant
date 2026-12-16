void chrome.storage.local.get({ academicAssessmentButtonEnabled: true, academicAssessmentAllEnabled: true }).then(settings => {
  if (location.pathname !== '/teaching_assessment/stu/list/') return;
  const header = ['课程号', '课序号', '课程名', '任课教师', '评教类型', '操作'];
  const table = Array.from(document.querySelectorAll('table.table-bordered')).find(t => {
    const row = t.rows[0];
    return row && row.cells.length === header.length
      && Array.from(row.cells, cell => cell.textContent.trim()).join('|') === header.join('|');
  });
  if (table && settings.academicAssessmentAllEnabled) {
    const status = document.createElement('div');
    status.id = 'bjtu-assessment-status';
    status.setAttribute('role', 'status');
    status.style.cssText = 'margin:8px 0;font-size:13px;color:#555;';
    table.after(status);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-minier btn-yellow';
    button.textContent = '一键评教';
    button.addEventListener('click', event => {
      if (!event.isTrusted || button.disabled) return;
      button.disabled = true;
      button.textContent = '评教中…';
      status.textContent = '正在读取评教列表…';

      const port = chrome.runtime.connect({ name: 'bjtu-academic-assessment' });
      let finished = false;
      const stop = (message) => {
        if (finished) return;
        finished = true;
        try { port.disconnect(); } catch { /* 已断开 */ }
        button.disabled = false;
        button.textContent = '一键评教';
        if (message) status.textContent = message;
      };

      port.onMessage.addListener(message => {
        if (finished) return;
        if (message?.type === 'progress') {
          if (message.phase === 'listing') {
            status.textContent = '正在读取评教列表…';
            return;
          }
          if (message.phase !== 'submitting') return;
          const total = Math.max(0, Number(message.total) || 0);
          const completed = Math.max(0, Number(message.completed) || 0);
          if (!total) {
            status.textContent = '没有待评教的课程';
            return;
          }
          const name = message.current?.name || '';
          if (message.result) {
            button.textContent = `评教中 ${completed}/${total}`;
            const outcome = message.result.ok ? '已提交' : '提交失败：' + (message.result.error || '未确认');
            status.textContent = `已完成 ${completed}/${total} 门，最近：${name}（${outcome}）`;
          } else {
            button.textContent = `评教中 ${completed + 1}/${total}`;
            status.textContent = `正在评教 ${completed + 1}/${total}：${name}`;
          }
          return;
        }
        if (message?.type !== 'done') return;
        if (!message.ok) {
          stop('一键评教失败：' + (message.error || '未知错误'));
          return;
        }
        const items = message.items || [];
        if (!items.length) {
          stop('没有待评教的课程');
          return;
        }
        const failed = items.filter(item => !item.ok);
        const success = items.length - failed.length;
        if (!failed.length) {
          button.textContent = `评教中 ${items.length}/${items.length}`;
          status.textContent = `一键评教完成：成功 ${success} 门，页面即将刷新…`;
          finished = true;
          try { port.disconnect(); } catch { /* 已断开 */ }
          setTimeout(() => location.reload(), 1200);
          return;
        }
        const detail = failed.slice(0, 3)
          .map(item => `${item.name || '课程'}（${item.error || '未确认'}）`).join('、');
        stop(`一键评教完成：成功 ${success} 门，失败 ${failed.length} 门：${detail}${failed.length > 3 ? ' 等' : ''}`);
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (finished) return;
        stop('与后台的连接已断开，请重试');
      });
      port.postMessage({ type: 'start', selected: 'pending' });
    });
    table.rows[0].cells[5].append(' ', button);
  }
  if (!settings.academicAssessmentButtonEnabled) return;
  for (const view of document.querySelectorAll('table.table-bordered td a[href]')) {
    if (view.textContent.trim() !== '查看' || view.origin !== location.origin ||
        !/^\/teaching_assessment\/stu\/\d+\/$/.test(view.pathname)) continue;
    const path = view.pathname + 'update/';
    if (Array.from(view.parentElement.querySelectorAll('a')).some(link => link.pathname === path)) continue;
    const button = document.createElement('a');
    button.href = path;
    button.className = 'btn btn-minier btn-yellow';
    button.textContent = '评教';
    view.after(' ', button);
  }
});
