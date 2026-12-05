(function () {
  'use strict';
  const url = new URL(location.href);
  if (url.pathname !== '/ve/back/coursePlatform/coursePlatform.shtml' || url.searchParams.get('method') !== 'toCoursePlatform') return;
  let busy = false;
  let enabled = false;
  const ready = chrome.storage.local.get('veTeacherClickSwitchEnabled').then(stored => { enabled = stored.veTeacherClickSwitchEnabled !== false; });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.veTeacherClickSwitchEnabled) return;
    enabled = changes.veTeacherClickSwitchEnabled.newValue !== false;
    if (!enabled) document.querySelectorAll('.topInfoNew-sub > div:first-child').forEach(element => {
      element.style.cursor = '';
      element.removeAttribute('title');
    });
  });
  const teacher = target => target instanceof Element ? target.closest('.topInfoNew-sub > div:first-child') : null;
  document.addEventListener('pointerover', event => {
    const element = teacher(event.target);
    if (!enabled || !element || !/^\s*主讲教师[：:]/.test(element.textContent)) return;
    element.style.cursor = busy ? 'wait' : 'pointer';
    element.title = '点击切换至该教师账号';
  });
  document.addEventListener('click', async event => {
    await ready;
    const element = teacher(event.target);
    if (!enabled || !event.isTrusted || busy || !element || !/^\s*主讲教师[：:]/.test(element.textContent) || String(getSelection()).trim()) return;
    const teacherName = element.textContent.replace(/^\s*主讲教师[：:]\s*/, '').trim();
    const courseId = url.searchParams.get('cId');
    if (!teacherName || !courseId) return;
    busy = true;
    element.style.cursor = 'wait';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'VE_COURSE_TEACHER_SWITCH', payload: { courseId, teacherName } });
      if (result?.ok) location.reload();
      else element.title = result?.message || '教师账号切换失败';
    } catch (error) {
      element.title = String(error?.message || error);
    } finally { busy = false; element.style.cursor = enabled ? 'pointer' : ''; }
  });
  // Success feedback is displayed after reload, rather than disappearing with
  // the page that initiated the switch. The worker owns and validates the data.
  void chrome.runtime.sendMessage({ type: 'VE_COURSE_TEACHER_SWITCH_FEEDBACK' }).catch(() => {});
})();
