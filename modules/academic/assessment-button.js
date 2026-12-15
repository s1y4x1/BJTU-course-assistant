void chrome.storage.local.get({ academicAssessmentButtonEnabled: true }).then(settings => {
  if (!settings.academicAssessmentButtonEnabled || location.pathname !== '/teaching_assessment/stu/list/') return;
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
