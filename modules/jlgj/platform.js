const JLGJ_LOGIN_ASSIST_URL = 'https://i.jielong.com/login?redirectTo=https://i.jielong.com/my-class';
const JLGJ_LOGIN_SUCCESS_URL_PREFIX = 'https://i.jielong.com/my-class';
let jlgjLoginAssistRetryTimer = null;
let jlgjLoginAssistPollTimer = null;
let jlgjLoginAssistPopupWindowId = null;
let jlgjLoginAssistPopupTabId = null;
let jlgjSyncTimer, jlgjWebsiteTask;
let jlgjSyncFromWebsite = false;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.jlgjWarningAt) {
    showToast('接龙管家提示账号存在异常浏览行为，已停用。请在官网确认后手动启用。', 'error', 5000);
  }
  if (area !== 'session' || !Object.keys(changes).some(key => key.startsWith(JLGJ_CACHE) && changes[key].newValue)) return;
  scheduleWebsiteRender();
});
function scheduleWebsiteRender() {
  if (jlgjSyncTimer) return;
  jlgjSyncTimer = setTimeout(() => {
    jlgjSyncTimer = null;
    if (!isPlatformEnabled('jlgj')) return;
    jlgjSyncFromWebsite = true;
    triggerExternalPlatformLoad('jlgj', true);
  }, 0);
}

// Platform-specific functions extracted from app.js. Shared helpers remain global.

function scheduleJlgjLoginAssistRecheck(delayMs = 500) {
  if (jlgjLoginAssistRetryTimer) {
    clearTimeout(jlgjLoginAssistRetryTimer);
    jlgjLoginAssistRetryTimer = null;
  }
  jlgjLoginAssistRetryTimer = setTimeout(() => {
    jlgjLoginAssistRetryTimer = null;
    if (!window.platformInteractiveLoginPending?.jlgj && !isPlatformEnabled('jlgj')) return;
    completeExternalLoginAssist('jlgj', true);
  }, Math.max(120, Number(delayMs) || 500));
}

function stopJlgjLoginAssistWatcher() {
  if (jlgjLoginAssistPollTimer) {
    clearInterval(jlgjLoginAssistPollTimer);
    jlgjLoginAssistPollTimer = null;
  }
}

function isJlgjLoginSuccessUrl(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  return u.startsWith(JLGJ_LOGIN_SUCCESS_URL_PREFIX);
}

function failJlgjLoginAssistAfterUserClose({ windowId = null, tabId = null } = {}) {
  const matchesWindow = windowId != null
    && Number(windowId) === Number(jlgjLoginAssistPopupWindowId);
  const matchesTab = tabId != null
    && Number(tabId) === Number(jlgjLoginAssistPopupTabId);
  if (!matchesWindow && !matchesTab) return;
  jlgjLoginAssistPopupWindowId = null;
  jlgjLoginAssistPopupTabId = null;
  stopJlgjLoginAssistWatcher();
  if (!window.platformInteractiveLoginPending?.jlgj) return;
  window.platformInteractiveLoginPending.jlgj = false;
  setPlatformLoginState('jlgj', 'offline');
}

if (chrome?.windows?.onRemoved) {
  chrome.windows.onRemoved.addListener((windowId) => {
    failJlgjLoginAssistAfterUserClose({ windowId });
  });
}

if (chrome?.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    failJlgjLoginAssistAfterUserClose({ tabId });
  });
}

async function checkJlgjLoginAssistPopupUrl() {
  if (!window.platformInteractiveLoginPending?.jlgj) return false;
  if (!jlgjLoginAssistPopupTabId) return false;
  try {
    const tab = await chrome.tabs.get(Number(jlgjLoginAssistPopupTabId));
    const currentUrl = String(tab?.url || '').trim();
    if (isJlgjLoginSuccessUrl(currentUrl)) {
      if (!await hasJlgjSession()) return false;
      closeJlgjLoginAssistPopup(false);
      stopJlgjLoginAssistWatcher();
      scheduleJlgjLoginAssistRecheck(180);
      return true;
    }
  } catch {
    failJlgjLoginAssistAfterUserClose({
      windowId: jlgjLoginAssistPopupWindowId,
      tabId: jlgjLoginAssistPopupTabId
    });
  }
  return false;
}

function startJlgjLoginAssistWatcher() {
  stopJlgjLoginAssistWatcher();
  jlgjLoginAssistPollTimer = setInterval(() => {
    void checkJlgjLoginAssistPopupUrl();
  }, PLATFORM_LOGIN_ASSIST_POLL_INTERVAL_MS);
  void checkJlgjLoginAssistPopupUrl();
}

function closeJlgjLoginAssistPopup(cancelPending = false) {
  if (jlgjLoginAssistPopupWindowId) {
    chrome.windows.remove(Number(jlgjLoginAssistPopupWindowId)).catch(() => {});
  }
  jlgjLoginAssistPopupWindowId = null;
  jlgjLoginAssistPopupTabId = null;
  stopJlgjLoginAssistWatcher();
  if (cancelPending) {
    window.platformInteractiveLoginPending.jlgj = false;
  }
}

function openJlgjLoginAssistPopup(force = false) {
  if (!force && !isPlatformEnabled('jlgj')) return;
  window.platformInteractiveLoginPending.jlgj = true;
  if (jlgjLoginAssistPopupWindowId && jlgjLoginAssistPopupTabId) {
    chrome.windows.update(Number(jlgjLoginAssistPopupWindowId), { focused: true }).catch(() => {});
    startJlgjLoginAssistWatcher();
    return;
  }

  const openPopup = async () => {
    const created = await globalThis.BjtuPopupWindow.openCenteredPopup({
      url: JLGJ_LOGIN_ASSIST_URL, width: 382, height: 510, panel: 'jlgj'
    });
    jlgjLoginAssistPopupWindowId = Number(created?.id || 0) || null;
    const tab = Array.isArray(created?.tabs) && created.tabs.length ? created.tabs[0] : null;
    jlgjLoginAssistPopupTabId = Number(tab?.id || 0) || null;
    startJlgjLoginAssistWatcher();
  };

  openPopup().catch(() => {
    window.platformInteractiveLoginPending.jlgj = false;
    setPlatformLoginState('jlgj', 'offline');
    showToast('打开接龙管家登录弹窗失败，请检查浏览器弹窗权限', 'error', 2200);
  });
}

function clearJlgjStandaloneCards() {
  const cards = courseListDiv.querySelectorAll('.jlgj-standalone-card');
  cards.forEach((n) => n.remove());
  updateCourseListEmptyPlaceholder();
}

function renderJlgjNeedLoginMessage() {
  const shouldOpenAssist = !!window.platformInteractiveLoginPending?.jlgj
    || globalThis.shouldAutoLoginAfterExpiry?.('jlgj') === true;
  window.platformLoadedOnce.jlgj = false;
  clearPlatformData('jlgj');
  rerenderAllHomeworkAreas();
  if (shouldOpenAssist) {
    setPlatformLoginState('jlgj', 'checking');
    openJlgjLoginAssistPopup(true);
    return;
  }

  setPlatformLoginState('jlgj', 'offline');
  closeJlgjLoginAssistPopup(true);
  window.platformNeedLogin.jlgj = false;
  refreshPlatformLoginTip();
}


function isJlgjHomeworkDone(hw) {
  return !!hw?.done;
}

function isJlgjHomeworkPending(hw) {
  return !isJlgjHomeworkDone(hw) && !isDeadlinePassed(hw?.end);
}

function isJlgjHomeworkOverdue(hw) {
  return !isJlgjHomeworkDone(hw) && isDeadlinePassed(hw?.end);
}

function formatJlgjDateTime(value) {
  const timestamp = parseDeadlineToTs(value);
  if (!timestamp) return '无';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '无';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderJlgjHomeworkItems(items) {
  const list = items || [];
  if (!list.length) return '';
  return list.map((it) => {
    const done = isJlgjHomeworkDone(it);
    const overdue = !done && isJlgjHomeworkOverdue(it);
    const isLoadingMeta = !!it?.loadingMeta;
    const palette = globalThis.BjtuHomeworkUi.homeworkPalette({ done, overdue });
    const detail = isLoadingMeta ? '' : normalizeHomeworkContent(String(it?.content || '').trim());
    const contentHtml = isLoadingMeta
      ? `正在加载详情…… <span class="spinner" style="display:inline-block; width:9px; height:9px; margin-left:4px; border-width:1px; border-color:#64748b; border-top-color:transparent;${globalThis.BjtuHomeworkUi.spinnerPhaseStyle()}"></span>`
      : it.detailUnavailable ? '未能获取作业详情' : (detail || `<span style="color:#999;">${globalThis.BjtuHomeworkUi.text.detailEmpty}</span>`);
    const expandableContentHtml = renderExpandableHtml(contentHtml, globalThis.BjtuHomeworkUi.detailOptions({
      baseBg: 'rgba(255,255,255,0.3)',
      flatDisplay: true
    }));
    const link = String(it?.link || JLGJ_WEB_BASE);
    const actionText = globalThis.BjtuHomeworkUi.actionLabel('jlgj', done ? 'view' : 'submit');
    const deadline = it?.end || it?.deadline || '';
    const endText = isLoadingMeta ? '正在加载……' : formatJlgjDateTime(it.end);
    const startTime = it?.start || it?.startTime || '';
    const endSuffix = isLoadingMeta
      ? ` <span class="spinner" style="display:inline-block; width:9px; height:9px; margin-left:4px; border-width:1px; border-color:#64748b; border-top-color:transparent;${globalThis.BjtuHomeworkUi.spinnerPhaseStyle()}"></span>`
      : '';
    return globalThis.BjtuHomeworkUi.renderHomeworkCard({
      done,
      overdue,
      deadline,
      background: palette.background,
      border: palette.border,
      titleHtml: globalThis.BjtuHomeworkUi.titleHtml({ title: it.title || '接龙作业', color: palette.foreground, href: link, escape: escapeHtml }),
      metaHtml: globalThis.BjtuHomeworkUi.deadlineMetaHtml({
        deadline,
        formatted: endText,
        startTime,
        startFormatted: isLoadingMeta ? '' : formatJlgjDateTime(startTime),
        done,
        overdue,
        loading: isLoadingMeta,
        suffixHtml: endSuffix,
        escape: escapeHtml
      }),
      actionsHtml: globalThis.BjtuHomeworkUi.renderActionLink({ href: link, label: actionText, color: palette.action, escape: escapeHtml }),
      detailHtml: `<div style="margin-top:3px;border-top:1px dashed ${palette.border}40;padding-top:0;font-size:12px;color:#374151;line-height:1.45;">${expandableContentHtml}</div>`
    });
  }).join('');
}

function renderJlgjStandaloneCourses() {
  return preserveCoursePlatformScroll(renderJlgjStandaloneCoursesNow);
}

function renderJlgjStandaloneCoursesNow() {
  clearJlgjStandaloneCards();
  const courses = window.jlgjStandaloneCourses || [];
  if (!courses.length) {
    updateCourseListEmptyPlaceholder();
    return;
  }

  const baseOrder = Number(courseListDiv.dataset.orderBase || 100000) + 80000;
  courses.forEach((c, idx) => {
    const courseId = `jlgj-${String(c.groupId || idx)}`;
    const loadingMeta = !!c.loadingMeta;
    const titleHtml = escapeHtml(c.name || '接龙管家课程');
    const teacherHtml = loadingMeta
      ? `正在加载…… <span class="spinner" style="display:inline-block; width:9px; height:9px; margin-left:4px; border-width:1px; border-color:#64748b; border-top-color:transparent;${globalThis.BjtuHomeworkUi.spinnerPhaseStyle()}"></span>`
      : escapeHtml(String(c.teacherName || ''));
    const card = globalThis.BjtuCourseCardUi.createCourseCard({
      courseId,
      className: 'jlgj-standalone-card',
      order: baseOrder + idx,
      titleHtml: `<a href="${JLGJ_WEB_BASE}" target="_blank" rel="noopener noreferrer" style="color:#ffd243;text-decoration:none;line-height:1.3;">${titleHtml}</a>`,
      metaHtml: `<div class="jlgj-course-meta" style="font-size:12px;color:#666;line-height:1.35;">${teacherHtml}</div>`,
      actionsHtml: '<button class="btn" style="background:#9C27B0;display:none;" data-action="videos">回放下载</button>',
      contentHtml: loadingMeta && !(c.homeworks || []).length
        ? `<div class="spinner" style="border-color:#2196F3;border-top-color:transparent;display:inline-block;${globalThis.BjtuHomeworkUi.spinnerPhaseStyle()}"></div> 正在获取作业…`
        : ''
    });
    courseListDiv.appendChild(card);

    window.courseHomeworkData[courseId] = { list: [], showOverdue: !!window.courseShowOverdueById[courseId], showDone: !!window.courseShowDoneById[courseId] };
    window.jlgjMatchedHomeworkByCourseId[courseId] = c.homeworks || [];

    renderHomeworkList(courseId);
  });
  updateCourseListEmptyPlaceholder();
}

async function loadJlgjCoursesAndHomework(courses, task, fromWebsite) {
  if (task.isStale()) return;
  if (!fromWebsite && !await hasJlgjSession()) {
    if (!task.isStale()) renderJlgjNeedLoginMessage();
    return;
  }
  if (task.isStale()) return;
  let loading = !!jlgjWebsiteTask;
  if (!fromWebsite && !loading) {
    task.setState('checking');
    loading = true;
    jlgjWebsiteTask = chrome.runtime.sendMessage({type:'JLGJ_LOAD_WEBSITE'})
      .then(result => {
        if (!result?.ok) throw new Error(result?.message || '官网读取失败');
      }).catch(error => {
        if (isPlatformEnabled('jlgj')) showToast('接龙管家：' + error.message,'error',4000);
      }).finally(() => {
        jlgjWebsiteTask = null;
        scheduleWebsiteRender();
      });
  }
  const read = keys => chrome.storage.session.get(keys);
  const key = JLGJ_CACHE + 'groups';
  const groups = (await read(key))[key]?.Data;
  if (task.isStale()) return;
  if (!groups) {
    if (!loading) task.setState('offline');
    return;
  }
  const threadKey = group => JLGJ_CACHE + 'threads:' + group.Id;
  const detailKey = work => JLGJ_CACHE + 'detail:' + work.ThreadStrId;
  const lists = await read(groups.map(threadKey));
  const works = group => lists[threadKey(group)]?.Data || [];
  const details = await read(groups.flatMap(group => works(group).map(detailKey)));
  if (task.isStale()) return;
  let total = 0, completed = 0;
  const snapshot = groups.map(group => {
    const name = String(group.Name || '接龙管家课程').trim();
    const teachers = new Set();
    const homeworks = works(group).map(work => {
      const detail = details[detailKey(work)]?.Data;
      total++;
      if (detail) completed++;
      if (work.Author) teachers.add(String(work.Author));
      const threadId = String(work.ThreadStrId || '');
      return {
        threadId, title:String(work.Subject || work.GroupName || '接龙作业'),
        link:'https://i.jielong.com/h/' + encodeURIComponent(threadId),
        done:[true,1,'1','true'].includes(work.IsAttend),
        start:detail?.Homework?.StartTime || detail?.Thread?.CreateTime || work.CreateTime || '',
        end:detail?.Homework?.EndTime || '',
        content:(detail?.Thread?.ThreadBody || []).map(part => part.Text?.Content || '').filter(Boolean).join('\n'),
        loadingMeta:loading && !detail, detailUnavailable:!loading && !detail
      };
    });
    return {name, groupId:String(group.Id), token:normalizeCourseNameToken(name),
      teacherName:[...teachers].join(' / '), loadingMeta:loading && !lists[threadKey(group)], homeworks};
  });
  window.jlgjCourseGroupsSnapshot = snapshot;
  window.jlgjStandaloneCourses = snapshot;
  window.jlgjMatchedHomeworkByCourseId = {};
  window.platformLoadedOnce.jlgj = true;
  task.setState('online');
  task.setProgress(completed, total);
  if (!loading && completed === total && groups.every(group => lists[threadKey(group)])) task.markComplete();
}

function scheduleJlgjLoad(courses, loadVersion = 0) {
  if (!isPlatformEnabled('jlgj')) return Promise.resolve();
  const list = Array.isArray(courses) ? courses : [];
  const fromWebsite = jlgjSyncFromWebsite;
  jlgjSyncFromWebsite = false;
  return globalThis.BjtuPlatformLoadRuntime.run('jlgj', loadVersion, (task) => loadJlgjCoursesAndHomework(list, task, fromWebsite));
}

/* ================= qwen 页面桥（service worker 经 app 页面调用） ================= */

function jlgjPageSnapshot() {
  return Array.isArray(window.jlgjCourseGroupsSnapshot) ? window.jlgjCourseGroupsSnapshot : [];
}

async function jlgjPageCourseList() {
  const enabled = typeof isPlatformEnabled === 'function' ? isPlatformEnabled('jlgj') : true;
  if (!enabled) {
    return {
      enabled: false,
      loaded: false,
      loginState: 'disabled',
      loggedIn: false,
      courses: []
    };
  }
  if (window.__jlgjLoadSerialPromise && typeof window.__jlgjLoadSerialPromise.then === 'function') {
    await window.__jlgjLoadSerialPromise.catch(() => {});
  }
  const snap = jlgjPageSnapshot();
  const loginState = String(window.platformLoginState?.jlgj || 'checking');
  return {
    enabled: true,
    loaded: snap.length > 0,
    loginState,
    loggedIn: loginState === 'online',
    courses: snap.map((group) => ({
      groupId: String(group?.groupId || ''),
      name: String(group?.name || ''),
      teacherName: String(group?.teacherName || ''),
      homeworkCount: Array.isArray(group?.homeworks) ? group.homeworks.length : 0
    }))
  };
}

async function jlgjPageHomeworkOf(groupId) {
  const key = String(groupId || '').trim();
  if (!key) return { ok: false, message: '缺少参数 groupId，请先调用 jlgj.courseList 获取群组ID' };
  const loginState = String(window.platformLoginState?.jlgj || 'checking');
  if (loginState !== 'online') return { ok: false, code: 'LOGIN_REQUIRED', loggedIn: false, message: '接龙管家未登录，请先调用 jlgj.login' };
  if (window.__jlgjLoadSerialPromise && typeof window.__jlgjLoadSerialPromise.then === 'function') {
    await window.__jlgjLoadSerialPromise.catch(() => {});
  }
  const group = jlgjPageSnapshot().find((g) => String(g?.groupId || '').trim() === key) || null;
  if (!group) return { ok: false, message: `群组ID无效：${key} 不在接龙管家课程列表中，请先调用 jlgj.courseList 获取有效群组ID` };
  return {
    ok: true,
    groupId: String(group?.groupId || ''),
    name: String(group?.name || ''),
    teacherName: String(group?.teacherName || ''),
    homework: (Array.isArray(group?.homeworks) ? group.homeworks : []).map((hw) => ({
      threadId: hw?.threadId,
      title: hw?.title,
      end: hw?.end,
      content: hw?.content,
      done: !!hw?.done,
      link: hw?.link
    }))
  };
}

async function jlgjPageLoginStatus() {
  const enabled = typeof isPlatformEnabled === 'function' ? isPlatformEnabled('jlgj') : true;
  if (!enabled) return { enabled: false, loginState: 'disabled', loggedIn: false, snapshotLoaded: false };
  const state = String(window.platformLoginState?.jlgj || 'checking');
  return { enabled: true, loginState: state, loggedIn: state === 'online', snapshotLoaded: jlgjPageSnapshot().length > 0 };
}

async function jlgjPageLogin(args = {}) {
  const platform = 'jlgj';
  const enabled = typeof isPlatformEnabled === 'function' ? isPlatformEnabled(platform) : true;
  if (enabled) {
    return globalThis.getEnabledPlatformLoginResult(platform);
  } else if (typeof togglePlatformSelection === 'function') {
    try { togglePlatformSelection(platform, { interactive: true }); } catch {}
  }
  return await waitForPlatformLoginResult(platform, Number(args?.timeoutMs) || 120000);
}

globalThis.BjtuJlgjPageApi = Object.freeze({
  loginOptions:args=>globalThis.applyPlatformLoginOptions('jlgj',args),
  courseList: () => jlgjPageCourseList(),
  homework_of_: (args) => jlgjPageHomeworkOf(String(args?.groupId || args?.courseId || '').trim()),
  status: () => jlgjPageLoginStatus(),
  login: (args) => jlgjPageLogin(args)
});

if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'PAGE_API' || message?.payload?.module !== 'jlgj') return false;
    const api = globalThis.BjtuJlgjPageApi;
    const fn = api && typeof api[String(message.payload?.fn || '')] === 'function' ? api[String(message.payload.fn)] : null;
    if (!fn) {
      sendResponse({ ok: false, error: 'JLGJ 页面接口不存在' });
      return true;
    }
    Promise.resolve(fn(message.payload?.args || {})).then(
      (value) => sendResponse({ ok: true, value }),
      (error) => sendResponse({ ok: false, error: String(error?.message || error), code: String(error?.code || '') })
    );
    return true;
  });
}
