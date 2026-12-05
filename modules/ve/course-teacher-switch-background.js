(function (global) {
  'use strict';
  const prefix = 'veCourseTeacherSwitch:';
  function coursePage(sender) {
    if (!Number.isInteger(sender.tab?.id)) return null;
    try {
      const url = new URL(sender.url);
      return url.origin === 'http://123.121.147.7:88' && url.pathname === '/ve/back/coursePlatform/coursePlatform.shtml'
        && url.searchParams.get('method') === 'toCoursePlatform' ? url : null;
    } catch { return null; }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!['VE_COURSE_TEACHER_SWITCH', 'VE_COURSE_TEACHER_SWITCH_FEEDBACK'].includes(message?.type)) return false;
    const url = coursePage(sender);
    if (!url) { respond({ ok: false, message: '仅支持智慧课程平台课程页面' }); return false; }
    const tabId = sender.tab.id, key = prefix + tabId;
    const toast = (message, tone) => global.BjtuPageToast.show(tabId, message, tone);
    void (async () => {
      if (message.type === 'VE_COURSE_TEACHER_SWITCH_FEEDBACK') {
        const stored = await chrome.storage.session.get(key);
        await chrome.storage.session.remove(key);
        const result = stored[key];
        if (result && Date.now() - result.createdAt < 30000) await toast(`智慧课程平台 已切换至教师「${result.teacherName}」（${result.account}）`, 'success');
        respond({ ok: true });
        return;
      }
      const settings = await chrome.storage.local.get('veTeacherClickSwitchEnabled');
      if (settings.veTeacherClickSwitchEnabled === false) throw new Error('已关闭单击「主讲教师」切换账号');
      const courseId = String(message.payload?.courseId || '').trim();
      const teacherName = String(message.payload?.teacherName || '').trim();
      if (!courseId || courseId !== url.searchParams.get('cId') || !teacherName) throw new Error('缺少有效课程或教师信息');
      await toast(`智慧课程平台 正在切换至教师「${teacherName}」…`, 'info');
      const teachers = await global.BjtuVeHomeworkCore.fetchCourseTeachers(courseId);
      const matches = teachers.filter(item => String(item.userName || '').trim() === teacherName);
      const accounts = [...new Set(matches.map(item => String(item.loginName || '').trim()).filter(Boolean))];
      if (accounts.length !== 1) throw new Error(accounts.length ? '该姓名对应多个教师账号，无法确定切换目标' : '未查询到该教师的登录账号');
      const account = accounts[0];
      const service = global.BjtuVeLoginService;
      const current = await service.fetchCurrentUserInfo();
      const result = String(current?.loginName || '') === account ? { ok: true, userInfo: current } : await service.login({ loginName: account });
      if (!result?.ok) throw new Error(result?.message || '教师账号登录失败');
      if (String(result.userInfo?.loginName || '') !== account) throw new Error('实际登录账号与目标教师不一致');
      await chrome.storage.local.set({ username: account });
      await chrome.runtime.sendMessage({ type: 'VE_COURSE_ACCOUNT_SWITCHED', payload: { account, userInfo: result.userInfo } }).catch(() => {});
      await chrome.storage.session.set({ [key]: { teacherName, account, createdAt: Date.now() } });
      respond({ ok: true });
    })().catch(async error => {
      await toast(`智慧课程平台 切换失败：${String(error?.message || error)}`, 'error').catch(() => {});
      respond({ ok: false, message: String(error?.message || error) });
    });
    return true;
  });
  chrome.tabs.onRemoved.addListener(tabId => { void chrome.storage.session.remove(prefix + tabId).catch(() => {}); });
})(globalThis);
