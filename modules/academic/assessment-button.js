void chrome.storage.local.get({ academicAssessmentButtonEnabled: true, academicAssessmentAllEnabled:true }).then(settings => {
  if (location.pathname !== '/teaching_assessment/stu/list/') return;
  const table = Array.from(document.querySelectorAll('table.table-bordered')).find(t =>
    t.rows[0]?.cells[5]?.textContent.trim() === '操作' &&
    Array.from(t.querySelectorAll('td a')).some(a => a.textContent.trim() === '评教'));
  if (table && settings.academicAssessmentAllEnabled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-minier btn-yellow';
    button.textContent = '一键评教';
    button.addEventListener('click', async event => {
      if (!event.isTrusted || !confirm('将为全部待评教课程选择最高评价并填写正面意见，确认提交？')) return;
      button.disabled = true;
      button.textContent = '提交中…';
      try {
        const result = await chrome.runtime.sendMessage({type:'ACADEMIC_ASSESSMENT',selected:'pending'});
        if (!result?.ok) throw new Error(result?.error || '后台评教失败');
        const failed = result.items.filter(item => !item.ok);
        if (failed.length) alert(failed.length + ' 门课程未确认成功：' + failed[0].error);
        location.reload();
      } catch (error) {
        alert(error.message);
        button.disabled = false;
        button.textContent = '一键评教';
      }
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
