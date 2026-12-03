const BASE = 'http://123.121.147.7:88';
const BASE_VE = `${BASE}/ve/`;

// Platform-specific functions extracted from app.js. Shared helpers remain global.

function parseVeJson(text) {
  const s = String(text || '{}').trim();
  if (s === '{}') return {};
  return JSON.parse(s.startsWith('{}') ? s.slice(2) : s);
}

async function fetchCurrentVeUserInfo() {
  currentVeAccountInfo = null;
  renderLoginAccountHistorySelect();
  try {
    currentVeAccountInfo = await globalThis.BjtuAccountLogin.getCurrentUserInfo();
    return currentVeAccountInfo;
  } catch {} finally {
    renderLoginAccountHistorySelect(currentVeAccountInfo?.loginName || '');
  }
  return null;
}

function fetchCurrentVeUserInfoOnce() {
  if (!currentVeUserInfoPromise) {
    currentVeUserInfoPromise = fetchCurrentVeUserInfo()
      .finally(() => { currentVeUserInfoPromise = null; });
  }
  return currentVeUserInfoPromise;
}

function isVeTeacherUserInfo(userInfo) {
  if (!userInfo || typeof userInfo !== 'object') return false;
  const roleName = String(userInfo?.roleName || '').trim();
  return roleName !== '学生';
}

async function refreshCurrentVeAccountFromSession({
  reloadCourses = false,
  reloadResourceSpace = false,
  knownUserInfo
} = {}) {
  if (!isPlatformEnabled('ve')) return null;
  const version = Number(window.platformLoadVersion.ve || 0);
  const info = knownUserInfo === undefined ? await fetchCurrentVeUserInfoOnce() : knownUserInfo;
  if (!isPlatformEnabled('ve') || version !== Number(window.platformLoadVersion.ve || 0)) return null;
  if (!info) return null;
  const userId = String(info.loginName || info.userId || '').trim();
  if (!userId) return null;
  return syncAccountInfoAndReloadVeCourses({
    userId,
    reloadCourses,
    reloadResourceSpace,
    knownUserInfo: info
  });
}

async function reloadVePlatformFromSession({
  reloadCourses = true,
  reloadResourceSpace = true,
  knownUserInfo
} = {}) {
  if (!isPlatformEnabled('ve')) return null;
  const version = Number(window.platformLoadVersion.ve || 0);
  const synced = await refreshCurrentVeAccountFromSession({ reloadCourses, reloadResourceSpace, knownUserInfo });
  if (synced) return synced;
  if (!isPlatformEnabled('ve') || version !== Number(window.platformLoadVersion.ve || 0)) return null;
  const tasks = [];
  if (reloadCourses) tasks.push(loadCourses({ knownUserInfo: null }).catch(() => {}));
  if (reloadResourceSpace) tasks.push(loadResourceSpaceForCurrentAccount().catch(() => {}));
  await Promise.allSettled(tasks);
  return null;
}
globalThis.reloadVePlatformFromSession = reloadVePlatformFromSession;


async function syncAccountInfoAndReloadVeCourses({
  userId = '',
  reloadCourses = true,
  reloadResourceSpace = true,
  knownUserInfo = null,
  knownPersonalCenterResult = null
} = {}) {
  if (reloadCourses) prioritizeAccountSwitch();
  const version = Number(window.platformLoadVersion.ve || 0);
  const isCurrent = () => isPlatformEnabled('ve') && version === Number(window.platformLoadVersion.ve || 0);
  if (!isCurrent()) return null;

  const finalUser = String(userId || usernameInput.value || lastValidUsername || '').trim();
  if (knownUserInfo) {
    currentVeAccountInfo = knownUserInfo;
    await globalThis.BjtuAccountLogin?.ensureCurrentAccountStored?.(knownUserInfo, {
      personalCenterResult: knownPersonalCenterResult
    }).catch(() => null);
  }
  const localInfo = await getLocalAccountInfo(finalUser);
  if (!isCurrent()) return null;
  const info = knownUserInfo
    ? {
        ...(localInfo || {}),
        ...knownUserInfo,
        loginName: String(knownUserInfo.loginName || localInfo?.loginName || finalUser).trim(),
        password: String(localInfo?.password || ''),
        passwordMd5: String(localInfo?.passwordMd5 || '').trim(),
        quickUsername: String(localInfo?.quickUsername || '').trim()
      }
    : localInfo;

  if (finalUser) {
    usernameInput.value = finalUser;
    await setLocal('username', finalUser);
    if (!isCurrent()) return null;
    lastValidUsername = finalUser;
    isLoginSessionValid = true;
  }
  pendingUsernameChange = null;
  renderLoginAccountHistorySelect(finalUser);
  updateJsessionidState();
  resetAccountSwitchInterruption();

  window.isTeacherAccount = isVeTeacherUserInfo(info);
  window.currentAccountLoginName = String(info?.loginName || finalUser).trim();
  setWelcomeMessage(info);

  if (finalUser) await rememberLoggedInAccount(finalUser, info);
  if (!isCurrent()) return null;

  const reloadPromises = [syncJsessionidToUi().catch(() => {})];
  if (reloadCourses && isPlatformEnabled('ve')) {
    reloadPromises.push(loadCourses(knownUserInfo ? { knownUserInfo } : {}).catch(() => {}));
  }
  if (reloadResourceSpace) {
    reloadPromises.push(loadResourceSpaceForCurrentAccount().catch(() => {}));
  }
  await Promise.allSettled(reloadPromises);
  return { userId: finalUser, info, accountMismatch: false };
}

function startVeStartupAccountInfoLoad() {
  if (!isPlatformEnabled('ve')) return Promise.resolve(null);
  return refreshCurrentVeAccountFromSession({
    reloadCourses: false,
    reloadResourceSpace: false
  }).catch(() => null);
}

async function restartVePlatformForLoginExpired(reason = '登录状态已失效，正在重新登录…') {
  if (globalThis.shouldAutoLoginAfterExpiry?.('ve') !== true) return false;
  if (window.veLoginExpiredRestartPromise) return window.veLoginExpiredRestartPromise;
  showToast('智慧课程平台 ' + reason, 'info', 2200);
  window.veLoginExpiredRestartPromise = (async () => {
    try {
      const recovered = await globalThis.reauthenticateVeSessionOnly?.();
      return recovered === true;
    } finally {
      setTimeout(() => { window.veLoginExpiredRestartPromise = null; }, 600);
    }
  })();
  return window.veLoginExpiredRestartPromise;
}

function normalizeVeResourceItems(result) {
  return (Array.isArray(result) ? result : []).map((it, idx) => {
    const rpId = String(it?.rpId || it?.id || `${idx}-${it?.rpName || ''}`).trim();
    return {
      id: rpId || String(idx),
      name: String(it?.rpName || it?.name || '未命名文件').trim(),
      extName: String(it?.extName || it?.rpPrix || '').trim(),
      url: normalizeResourceUrl(it?.resUrl || it?.downloadUrl || ''),
      inputTime: String(it?.inputTime || it?.createTime || '').trim(),
      sizeMb: formatResourceSizeMb(it?.rpSize),
      sizeMbRaw: Number(it?.rpSize)
    };
  }).filter((it) => !!it.url);
}

async function fetchResourceSpaceListRaw(rows = 10, searchName = '') {
  const url = `${BASE_VE}back/resourceSpace.shtml?method=resourceSpaceList`;
  const safeRows = String(Math.max(1, Number(rows) || 10));
  const encodedSearch = encodeURIComponent(encodeURIComponent(normalizeResourceSearchKeyword(searchName)));
  const body = `type=1&rows=${safeRows}&searchName=${encodedSearch}`;
  const { text, res } = await fetchText(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body
  });
  if (isLikelyLoginPageHtml(text, res?.url)) return { loginRequired: true, total: 0, result: [] };
  if (String(text || '').trim() === '{}') return { loginRequired: false, total: 0, result: [] };
  let data = null;
  try { data = parseVeJson(text); } catch { data = null; }
  if (!data || typeof data !== 'object') return { loginRequired: true, total: 0, result: [] };
  const total = Number(data.total || 0);
  const result = Array.isArray(data.result) ? data.result : [];
  return { loginRequired: false, total, result };
}

async function loadResourceSpaceForCurrentAccount(searchName = resourceSpaceSearchKeyword, options = {}) {
  if (!resourceSpaceSection || !resourceSpaceList) return;
  const keyword = normalizeResourceSearchKeyword(searchName);
  resourceSpaceSearchKeyword = keyword;
  if (resourceSearchInput instanceof HTMLInputElement && resourceSearchInput.value !== keyword) {
    resourceSearchInput.value = keyword;
  }
  const loadVersion = ++window.resourceSpaceLoadVersion;
  const isStale = () => loadVersion !== window.resourceSpaceLoadVersion;

  setResourceSpaceStatus(keyword ? `资源空间加载中（搜索：${keyword}）…` : '资源空间加载中…');
  resourceSpaceList.innerHTML = '';
  window.resourceDownloadTasks = {};
  resetResourceDownloadBatch();
  updateResourceDownloadTotals();

  try {
    const firstRows = 10;
    let payload = await fetchResourceSpaceListRaw(firstRows, keyword);
    if (isStale()) return;

    if (payload.loginRequired) {
      window.resourceSpaceItems = [];
      window.resourceSpaceSelected = new Set();
      window.resourceDownloadTasks = {};
      resetResourceDownloadBatch();
      setResourceSpaceCount(0);
      setResourceSpaceStatus('未登录或登录已失效，请先登录智慧课程平台', 'warning');
      renderResourceSpaceList();
      if (options.suppressLoginPrompt !== true) {
        handleLoginRequired(() => {
          loadResourceSpaceForCurrentAccount(searchName);
        }, null, '登录已失效，请输入账号登录');
      }
      return;
    }

    let normalized = normalizeVeResourceItems(payload.result);

    if (payload.total > firstRows) {
      window.resourceSpaceItems = normalized;
      window.resourceSpaceSelected = new Set();
      window.resourceDownloadTasks = {};
      resetResourceDownloadBatch();
      setResourceSpaceCount(normalized.length, 'loaded');
      setResourceSpaceStatus(`已加载 ${normalized.length} 个资源文件，正在继续加载…`);
      renderResourceSpaceList();

      payload = await fetchResourceSpaceListRaw(payload.total, keyword);
      if (isStale()) return;
      normalized = normalizeVeResourceItems(payload.result);
    }

    window.resourceSpaceItems = normalized;
    window.resourceSpaceSelected = new Set();
    window.resourceDownloadTasks = {};
    resetResourceDownloadBatch();
    setResourceSpaceCount(normalized.length);
    setResourceSpaceStatus('');
    renderResourceSpaceList();
  } catch (err) {
    if (isStale()) return;
    window.resourceSpaceItems = [];
    window.resourceSpaceSelected = new Set();
    window.resourceDownloadTasks = {};
    resetResourceDownloadBatch();
    setResourceSpaceCount(0);
    setResourceSpaceStatus(`资源空间加载失败：${String(err?.message || err)}`, 'error');
    renderResourceSpaceList();
  }
}

async function fetchVeTeacherIdByCourse(courseId) {
  const courseIdPart = String(courseId || '').trim();
  if (!courseIdPart) return [];
  // POST: getAssistantForCourse，courseId 为课程 id（非 course_num）
  const url = `${BASE_VE}back/course/courseAssistantInfo.shtml?method=getAssistantForCourse`;
  const postBody = new URLSearchParams({ courseId: courseIdPart });
  try {
    const { text } = await fetchText(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json, text/javascript, */*; q=0.01'
      },
      body: postBody.toString()
    });
    const data = JSON.parse(text);
    if (data?.result && Array.isArray(data.result) && data.result.length) {
      return data.result;
    }
  } catch {
    // ignore
  }
  return [];
}

function updateVeTeacherMetaUi(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const meta = window.veTeacherMetaByCourseId?.[cid] || {};
  const teachers = Array.isArray(meta.teachers) ? meta.teachers : [];

  document.querySelectorAll('.ve-teacher-pop').forEach((pop) => {
    if (!(pop instanceof HTMLElement)) return;
    if (String(pop.dataset.courseId || '').trim() !== cid) return;
    pop.innerHTML = renderVeTeacherMetaPopHtml(meta, teachers);
    scheduleVeHoverPopoverPosition(pop);
  });
}

function renderVeTeacherMetaPopHtml(meta, teachers) {
  if (meta.loading) {
    return '<div class="ve-course-teacher-loading"><span class="spinner" style="width:10px;height:10px;border-width:1px;border-color:#2563eb;border-top-color:transparent;"></span><span>正在获取教师列表…</span></div>';
  }
  if (!teachers.length) {
    return '<div class="ve-course-teacher-loading">未查询到教师/助教信息</div>';
  }

  const rows = teachers.map((t) => {
    const userName = escapeHtml(String(t?.userName || '')).trim() || '-';
    const loginName = escapeHtml(String(t?.loginName || '')).trim() || '-';
    const userType = String(t?.userType || '').trim();
    const role = userType === '1' ? '任课教师' : (userType === '2' ? '助教' : '其他');
    const accountCell = loginName !== '-' && loginName
      ? `<button type="button" class="ve-account-switch" data-action="switch-teacher-account" data-teacher-id="${loginName}" title="切换至此账号">${loginName}</button>`
      : '<span style="font-size:11px;color:#999;">-</span>';
    return `<tr><td>${userName}</td><td>${accountCell}</td><td>${role}</td></tr>`;
  }).join('');

  return `
    <table class="ve-popover-table" style="font-size:12px;">
      <thead><tr><th>姓名</th><th>教职工号/助教号</th><th>角色</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

async function hydrateVeTeacherMeta(courseId, courseNum, fzId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const existing = window.veTeacherMetaByCourseId[cid] || {};
  if (existing.loading) return;
  if (existing.loaded && existing.teachers?.length) {
    updateVeTeacherMetaUi(cid);
    return;
  }
  window.veTeacherMetaByCourseId[cid] = { ...existing, loading: true };
  updateVeTeacherMetaUi(cid);
  try {
    const teachers = await fetchVeTeacherIdByCourse(cid);
    // teachers: [{userName,loginName,userType}] where userType "1"=任课教师 "2"=助教
    const firstTeacher = Array.isArray(teachers) ? teachers.find((t) => t.userType === '1') || teachers[0] : null;
    window.veTeacherMetaByCourseId[cid] = {
      teacherId: String(firstTeacher?.loginName || '').trim(),
      teachers,
      loading: false,
      loaded: true
    };
  } catch {
    window.veTeacherMetaByCourseId[cid] = { teacherId: '', teachers: [], loading: false, loaded: true };
  }
  updateVeTeacherMetaUi(cid);
  const list = window.courseHomeworkData?.[cid]?.list;
  if (list?.some((item) => !item.__attachmentKey) && window.veTeacherMetaByCourseId[cid]?.teacherId) {
    await prefetchHomeworkAttachments(cid, list);
  }
}

function normalizeVeReplayScheduleItem(item, index = 0) {
  const raw = item && typeof item === 'object' ? item : {};
  const videoId = String(raw.videoId || raw.params?.videoId || '').trim();
  const classBeginTime = String(raw.classBeginTime || '').trim();
  const classEndTime = String(raw.classEndTime || '').trim();
  const courseBetween = String(raw.courseBetween || '').trim();
  return {
    ...raw,
    rpId: videoId,
    videoId,
    rpName: courseBetween || [classBeginTime, classEndTime].filter(Boolean).join(' - ') || ('第 ' + (index + 1) + ' 次课程'),
    roomName: String(raw.classRoom || raw.roomName || '').trim(),
    teacherId: String(raw.teacherId || '').trim(),
    teacherName: String(raw.teacherName || '').trim(),
    courseNum: String(raw.courseNum || '').trim(),
    content: String(raw.content || '').trim()
  };
}

async function fetchVeReplaySchedule(courseId, { forceReload = false } = {}) {
  const cid = String(courseId || '').trim();
  if (!cid) return [];
  const existing = window.veReplayScheduleByCourseId?.[cid];
  if (!forceReload && existing?.loaded) return Array.isArray(existing.list) ? existing.list : [];
  if (!forceReload && existing?.promise) return existing.promise;

  const task = (async () => {
    try {
      const url = BASE_VE + 'back/rp/common/teachCalendar.shtml?method=toDisplyTeachCourses&courseId=' + encodeURIComponent(cid);
      const { text, res } = await fetchText(url, {
        headers: { Accept: 'application/json, text/javascript, */*; q=0.01' },
        signal: window.globalVeAbortController?.signal
      });
      if (isLikelyLoginPageHtml(text, res?.url)) throw new Error('LOGIN_REQUIRED');
      const data = parseVeJson(text);
      if (String(data?.STATUS) !== '0') {
        const message = String(data?.message || data?.ERRMSG || '').trim();
        if (/没有|暂无|无回放|无数据/.test(message)) {
          window.veReplayScheduleByCourseId[cid] = { list: [], loaded: true, error: false, promise: null };
          return [];
        }
        throw new Error(message || '获取回放失败');
      }
      const list = (Array.isArray(data?.courseSchedList) ? data.courseSchedList : [])
        .map((item, index) => ({
          ...normalizeVeReplayScheduleItem(item, index),
          queriedCourseId: cid
        }));
      window.veReplayScheduleByCourseId[cid] = { list, loaded: true, error: false, promise: null };
      return list;
    } catch (error) {
      window.veReplayScheduleByCourseId[cid] = { list: [], loaded: false, error: true, promise: null };
      throw error;
    }
  })();
  window.veReplayScheduleByCourseId[cid] = { list: [], loaded: false, error: false, promise: task };
  return task;
}

function positionVeHoverPopover(wrap) {
  if (!(wrap instanceof HTMLElement)) return;
  const pop = wrap.querySelector(':scope > .ve-teacher-pop, :scope > .ve-course-teacher-pop, :scope > .ve-student-pop, :scope > .ve-notice-pop');
  if (!(pop instanceof HTMLElement)) return;
  const viewportGap = 8;
  wrap.classList.remove('ve-pop-opens-up');
  pop.classList.remove('ve-pop-open-left', 've-pop-centered');
  pop.style.right = 'auto';
  pop.style.left = '0px';
  pop.style.top = '0px';

  const wrapRect = wrap.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const width = popRect.width;
  const rightLeft = wrapRect.left;
  const leftLeft = wrapRect.right - width;
  let left;
  if (rightLeft + width <= window.innerWidth - viewportGap) {
    left = rightLeft;
  } else if (leftLeft >= viewportGap) {
    left = leftLeft;
    pop.classList.add('ve-pop-open-left');
  } else {
    left = Math.max(viewportGap, (window.innerWidth - width) / 2);
    pop.classList.add('ve-pop-centered');
  }

  let top = wrapRect.bottom + 6;
  if (top + popRect.height > window.innerHeight - viewportGap) {
    const above = wrapRect.top - popRect.height - 6;
    if (above >= viewportGap) {
      top = above;
      wrap.classList.add('ve-pop-opens-up');
    } else {
      top = viewportGap;
    }
  }
  const bridgeLeft = Math.min(0, left - wrapRect.left);
  const bridgeRight = Math.max(wrapRect.width, left + width - wrapRect.left);
  wrap.style.setProperty('--ve-pop-bridge-left', `${Math.round(bridgeLeft)}px`);
  wrap.style.setProperty('--ve-pop-bridge-width', `${Math.round(bridgeRight - bridgeLeft)}px`);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function scheduleVeHoverPopoverPosition(pop) {
  if (!(pop instanceof HTMLElement)) return;
  requestAnimationFrame(() => {
    const wrap = pop.parentElement;
    if (wrap instanceof HTMLElement && wrap.matches(':hover')) positionVeHoverPopover(wrap);
  });
}

function bindVeHoverPopoverPositioning(card) {
  if (!(card instanceof HTMLElement)) return;
  card.querySelectorAll('.ve-teacher-wrap, .ve-course-num-wrap, .ve-student-wrap, .ve-notice-wrap').forEach((wrap) => {
    wrap.addEventListener('mouseenter', () => {
      requestAnimationFrame(() => positionVeHoverPopover(wrap));
    });
  });
}

function bindVeCourseNotices(card, courseId) {
  const wrap = card.querySelector('.ve-notice-wrap');
  const pop = wrap?.querySelector('.ve-notice-pop');
  const label = wrap?.querySelector('.ve-notice-count');
  if (!wrap || !pop || !label) return;
  const version = getCourseListLoadVersionSnapshot();
  let pending = null, loaded = false;
  async function load() {
    if (pending || loaded || isCourseListLoadStale(version)) return pending;
    pending = (async () => {
      pop.innerHTML = '<div class="ve-course-teacher-loading"><span class="spinner"></span>正在获取课程通知…</div>';
      const request = async (pageSize) => {
        const body = new URLSearchParams({cIds:String(courseId)});
        if (pageSize) body.set('pageSize',String(pageSize));
        const {text, res} = await fetchText(BASE_VE + 'back/course/courseInfo.shtml?method=queryAnnounceForCourseList', {
          method:'POST', body, signal:window.globalVeAbortController?.signal
        });
        if (isLikelyLoginPageHtml(text,res?.url)) throw new Error('登录状态已失效');
        const data = parseVeJson(text);
        // The platform also uses an empty string (sometimes with a nonzero
        // STATUS) for courses without announcements.
        if (data?.result === '') return {result:[],total:0};
        if (data?.STATUS != null && String(data.STATUS) !== '0') throw new Error(data.message || '获取课程通知失败');
        return data;
      };
      let data = await request();
      if (Number(data.total) > 10) data = await request(Number(data.total));
      if (isCourseListLoadStale(version) || !card.isConnected) return;
      const rows = Array.isArray(data.result) ? data.result : [];
      if (!rows.length) {
        loaded = true;
        if (wrap.previousElementSibling?.classList.contains('ve-meta-sep')) wrap.previousElementSibling.remove();
        wrap.remove();
        return;
      }
      label.textContent = `${rows.length} 通知`;
      pop.innerHTML = rows.length ? `<table class="ve-popover-table"><thead><tr><th>内容</th><th>查看次数</th><th>时间</th><th>发布人</th><th>预览</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.name || '')}</td><td>${escapeHtml(String(row.read_num ?? ''))}</td><td>${globalThis.BjtuDateTime.html(row.createDate || '')}</td><td>${escapeHtml(row.user_name || '')}</td><td class="ve-notice-content">${globalThis.BjtuHomeworkUi.sanitizeRichHtml(row.content || '')}</td></tr>`).join('')}</tbody></table>` : '<div class="ve-course-teacher-loading">暂无课程通知</div>';
      loaded = true;
      scheduleVeHoverPopoverPosition(pop);
    })().catch(error => {
      if (isCourseListLoadStale(version) || !card.isConnected) return;
      const message = String(error.message || '获取课程通知失败');
      pop.textContent = `${message.startsWith('获取课程通知失败') ? message : '获取课程通知失败：' + message}；重新悬停可重试`;
      scheduleVeHoverPopoverPosition(pop);
    }).finally(() => { pending = null; });
    return pending;
  }
  wrap.addEventListener('mouseenter', () => void load());
  void load();
}

const VE_REPLAY_VIEWS = Object.freeze(['student', 'teacher', 'courseware']);

function normalizeVeReplayViews(value) {
  const aliases = {
    student: 'student', '学生': 'student', '学生视角': 'student',
    teacher: 'teacher', '老师': 'teacher', '教师': 'teacher', '老师视角': 'teacher', '教师视角': 'teacher',
    courseware: 'courseware', '课件': 'courseware', '课件视角': 'courseware'
  };
  const source = value == null || value === '' ? VE_REPLAY_VIEWS : (Array.isArray(value) ? value : [value]);
  const views = [...new Set(source.map((item) => aliases[String(item || '').trim().toLowerCase()]).filter(Boolean))];
  if (!views.length) throw new Error('views 至少应包含 student、teacher、courseware（或学生、老师、课件）中的一项');
  return VE_REPLAY_VIEWS.filter((view) => views.includes(view));
}

function absoluteVeReplayUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || /^javascript:/i.test(raw)) return '';
  try { return new URL(raw, BASE_VE).href; } catch { return raw; }
}

function replayViewFromLabel(value) {
  const text = String(value || '').trim().toLowerCase();
  if (/学生|student/.test(text)) return 'student';
  if (/老师|教师|teacher/.test(text)) return 'teacher';
  if (/课件|courseware|slides?|ppt/.test(text)) return 'courseware';
  return '';
}

function parseVeReplayViewLinks(data, requestedViews) {
  const links = Object.fromEntries(requestedViews.map((view) => [view, '']));
  const html = String(data?.html || '').trim();
  if (html) {
    const fragment = globalThis.BjtuInertHtml.parseFragment(html);
    fragment.querySelectorAll('a').forEach((anchor, index) => {
      const url = absoluteVeReplayUrl(anchor.getAttribute('href'));
      if (!url) return;
      const labeledView = replayViewFromLabel([
        anchor.textContent,
        anchor.getAttribute('title'),
        anchor.getAttribute('class'),
        anchor.getAttribute('data-type'),
        anchor.getAttribute('data-view')
      ].filter(Boolean).join(' '));
      const view = labeledView || VE_REPLAY_VIEWS[index] || '';
      if (view && requestedViews.includes(view) && !links[view]) links[view] = url;
    });
  }

  const directCandidates = {
    student: ['studentUrl', 'stuUrl', 'student_url'],
    teacher: ['teacherUrl', 'teaUrl', 'teacher_url'],
    courseware: ['coursewareUrl', 'courseUrl', 'pptUrl', 'courseware_url']
  };
  for (const view of requestedViews) {
    if (links[view]) continue;
    for (const key of directCandidates[view]) {
      const url = absoluteVeReplayUrl(data?.[key]);
      if (url) {
        links[view] = url;
        break;
      }
    }
  }
  return links;
}

async function fetchVeReplayItemsWithLinks(courseId, courseNum, fzId, views, { forceReload = false } = {}) {
  const requestedViews = normalizeVeReplayViews(views);
  const schedule = await fetchVeReplaySchedule(courseId, { forceReload });
  return Promise.all(schedule.filter((item) => String(item?.rpId || item?.videoId || '').trim()).map(async (item) => {
    const rpId = String(item?.rpId || item?.videoId || '').trim();
    const postBody = new URLSearchParams({ method: 'rpinfoDownloadUrl', rpId });
    const referer = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=10480&courseId=${encodeURIComponent(courseNum)}&dataSource=1&cId=122618&xkhId=${encodeURIComponent(fzId)}&xqCode=${encodeURIComponent(getCurrentXqCode())}&teacherId=${encodeURIComponent(String(item?.teacherId || ''))}`;
    const { text, res } = await fetchText(`${BASE_VE}back/resourceSpace.shtml`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: referer,
        Accept: 'application/json, text/javascript, */*; q=0.01'
      },
      body: postBody.toString(),
      signal: window.globalVeAbortController?.signal
    });
    if (isLikelyLoginPageHtml(text, res?.url)) throw new Error('LOGIN_REQUIRED');
    const data = parseVeJson(text);
    if (data?.flag === false || (String(data?.STATUS) === '1' && /不合法|登录/.test(String(data?.ERRMSG || data?.message || '')))) {
      throw new Error('LOGIN_REQUIRED');
    }
    return {
      name: String(item?.rpName || '').trim(),
      roomName: String(item?.roomName || '').trim(),
      teacherName: String(item?.teacherName || '').trim(),
      content: String(item?.content || '').trim(),
      startTime: String(item?.classBeginTime || '').trim(),
      endTime: String(item?.classEndTime || '').trim(),
      links: parseVeReplayViewLinks(data, requestedViews)
    };
  }));
}

function formatVeClassNumber(n) {
  return String(Math.max(1, Math.min(99, Number(n) || 1))).padStart(2, '0');
}

function buildVeXkhPrefix(courseNum, fzId) {
  const raw = String(fzId || '').trim();
  if (raw.length > 2) return raw.slice(0, -2);
  return String(courseNum || '').trim();
}

async function fetchVeCourseTeachersByCourseNum(courseNum, fzId, onUpdate = null) {
  const courseIdPart = String(courseNum || '').trim();
  if (!courseIdPart) return { rows: [], error: false, permissionDenied: false };

  const prefix = buildVeXkhPrefix(courseIdPart, fzId);
  const rows = [];
  const seen = new Set();
  const controllers = new Map();
  let stopAt = Number.POSITIVE_INFINITY;
  let nextClassNo = 1;
  let firstError = null;
  let permissionDenied = false;
  let noReplay = false;
  const maxClassNo = 99;
  const workerCount = 6;

  const visibleRows = () => rows
    .filter((row) => Number(row.classNo || 0) <= stopAt)
    .sort((a, b) => Number(a.classNo || 0) - Number(b.classNo || 0))
    .map(({ teacherName, teacherId, roomName, xkhId }) => ({ teacherName, teacherId, roomName, xkhId }));
  const emit = (done = false) => {
    if (typeof onUpdate === 'function') {
      onUpdate(visibleRows(), { done, error: !!firstError, permissionDenied, noReplay });
    }
  };
  const markStop = (classNo) => {
    stopAt = Math.min(stopAt, Number(classNo));
    controllers.forEach((controller, key) => {
      if (Number(key) > stopAt) {
        try { controller.abort(); } catch {}
      }
    });
  };
  const denyPermission = () => {
    permissionDenied = true;
    stopAt = 0;
    controllers.forEach((controller) => {
      try { controller.abort(); } catch {}
    });
  };

  const fetchOne = async (classNo) => {
    if (classNo > stopAt || permissionDenied) return;
    const xkhId = prefix + formatVeClassNumber(classNo);
    const controller = new AbortController();
    controllers.set(classNo, controller);
    try {
      const url = BASE_VE + '/back/course/courseInfo.shtml?method=queryRecordResourceForCourseList';
      const body = new URLSearchParams({ courseId: courseIdPart, xkhId });
      const { text, res } = await fetchText(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json, text/javascript, */*; q=0.01'
        },
        body: body.toString()
      });
      if (String(text || '').trim() === '{}') {
        denyPermission();
        return;
      }
      if (isLikelyLoginPageHtml(text, res?.url)) {
        markStop(classNo);
        return;
      }
      let data;
      try { data = parseVeJson(text); } catch {
        markStop(classNo);
        return;
      }
      const item = Array.isArray(data?.result) && data.result.length ? data.result[0] : null;
      if (String(data?.STATUS) === '2' && !item) {
        noReplay = true;
        markStop(classNo);
        return;
      }
      if (String(data?.STATUS) !== '0' && !item) {
        markStop(classNo);
        return;
      }
      const teacherName = String(item?.teacherName || '').trim();
      const teacherId = String(item?.teacherId || '').trim();
      const roomName = String(item?.roomName || '').trim();
      if (!teacherName && !teacherId && !roomName) {
        markStop(classNo);
        return;
      }
      const key = [teacherId, teacherName, roomName, xkhId].join('__');
      if (!seen.has(key)) {
        seen.add(key);
        rows.push({ teacherName, teacherId, roomName, xkhId, classNo });
        emit(false);
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        if (!firstError) firstError = error;
        markStop(classNo);
      }
    } finally {
      controllers.delete(classNo);
    }
  };

  const worker = async () => {
    while (!permissionDenied) {
      const classNo = nextClassNo;
      nextClassNo += 1;
      if (classNo > maxClassNo || classNo > stopAt) return;
      await fetchOne(classNo);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  emit(true);
  return { rows: visibleRows(), error: !!firstError, permissionDenied, noReplay };
}

function renderVeCourseTeachersPopHtml(meta) {
  const rows = Array.isArray(meta.rows) ? meta.rows : [];
  const tableHtml = rows.length
    ? (() => {
      const body = renderVeCourseTeacherRowsHtml(rows);
      return `
        <table class="ve-popover-table">
          <thead><tr><th>教师姓名</th><th>工号</th><th>教室</th><th>课程号</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      `;
    })()
    : '';

  if (meta.loading) {
    if (tableHtml) {
      return `${tableHtml}<div class="ve-course-teacher-loading"><span class="spinner" style="width:10px; height:10px; border-width:1px; border-color:#2563eb; border-top-color:transparent;"></span><span>正在获取更多同课教师…</span></div>`;
    }
    return '<div class="ve-course-teacher-loading"><span class="spinner" style="width:10px; height:10px; border-width:1px; border-color:#2563eb; border-top-color:transparent;"></span><span>正在获取同课教师…</span></div>';
  }

  if (meta.permissionDenied) {
    return '<div class="ve-course-teacher-loading warning">学生账号无权限</div>';
  }

  if (meta.error) {
    if (tableHtml) {
      return `${tableHtml}<div class="ve-course-teacher-loading warning">获取同课教师失败，已显示部分结果</div>`;
    }
    return '<div class="ve-course-teacher-loading warning">获取同课教师失败，请稍后重试</div>';
  }

  if (meta.noReplay && !tableHtml) {
    return '<div style="font-size:12px; color:#64748b;">无法查询无回放课程其他教师</div>';
  }

  if (!tableHtml) {
    return '<div style="font-size:12px; color:#64748b;">未查询到同课其他教师</div>';
  }
  return tableHtml;
}

function renderVeCourseTeacherRowsHtml(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), 'zh-CN', {
    numeric: true,
    sensitivity: 'base'
  });
  const teacherGroups = new Map();

  list.forEach((item) => {
    const teacherName = String(item?.teacherName || '').trim();
    const teacherId = String(item?.teacherId || '').trim();
    const roomName = String(item?.roomName || '').trim();
    const xkhId = String(item?.xkhId || '').trim();
    const teacherKey = `${teacherId}\u0000${teacherName}`;
    let teacherGroup = teacherGroups.get(teacherKey);
    if (!teacherGroup) {
      teacherGroup = { teacherName, teacherId, rooms: new Map() };
      teacherGroups.set(teacherKey, teacherGroup);
    }
    const roomKey = roomName;
    let roomGroup = teacherGroup.rooms.get(roomKey);
    if (!roomGroup) {
      roomGroup = { roomName, courses: [] };
      teacherGroup.rooms.set(roomKey, roomGroup);
    }
    if (!roomGroup.courses.includes(xkhId)) roomGroup.courses.push(xkhId);
  });

  const getRoomMinCourse = (room) => (
    Array.isArray(room?.courses) && room.courses.length
      ? [...room.courses].sort(compareText)[0]
      : ''
  );
  const getTeacherMinCourse = (teacher) => {
    const courses = Array.from(teacher?.rooms?.values?.() || [])
      .flatMap((room) => Array.isArray(room?.courses) ? room.courses : []);
    return courses.length ? courses.sort(compareText)[0] : '';
  };
  const groups = Array.from(teacherGroups.values()).sort((a, b) => (
    compareText(getTeacherMinCourse(a), getTeacherMinCourse(b))
      || compareText(a.teacherName, b.teacherName)
      || compareText(a.teacherId, b.teacherId)
  ));

  return groups.map((teacherGroup) => {
    const rooms = Array.from(teacherGroup.rooms.values()).sort((a, b) => (
      compareText(getRoomMinCourse(a), getRoomMinCourse(b)) || compareText(a.roomName, b.roomName)
    ));
    rooms.forEach((room) => room.courses.sort(compareText));
    const teacherRowspan = rooms.reduce((sum, room) => sum + Math.max(1, room.courses.length), 0);
    const teacherName = escapeHtml(teacherGroup.teacherName) || '-';
    const teacherIdText = String(teacherGroup.teacherId || '').trim();
    const teacherId = escapeHtml(teacherIdText) || '-';
    const teacherAccountCell = teacherIdText
      ? `<button type="button" class="ve-account-switch" data-action="switch-teacher-account" data-teacher-id="${escapeHtml(teacherIdText)}" title="切换至此账号">${teacherId}</button>`
      : '<span style="font-size:11px;color:#999;">-</span>';
    let teacherCellsRendered = false;

    return rooms.map((room) => {
      const courses = room.courses.length ? room.courses : [''];
      const roomName = escapeHtml(room.roomName) || '-';
      return courses.map((xkhId, courseIndex) => {
        const xkhSuffix = xkhId.length >= 10 ? xkhId.slice(-10) : (xkhId || '-');
        const teacherCells = !teacherCellsRendered
          ? `<td rowspan="${teacherRowspan}">${teacherName}</td><td rowspan="${teacherRowspan}">${teacherAccountCell}</td>`
          : '';
        teacherCellsRendered = true;
        const roomCell = courseIndex === 0
          ? `<td rowspan="${courses.length}">${roomName}</td>`
          : '';
        return `<tr>${teacherCells}${roomCell}<td>${escapeHtml(xkhSuffix)}</td></tr>`;
      }).join('');
    }).join('');
  }).join('');
}

function updateVeCourseTeachersPopUi(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const meta = window.veCourseTeachersMetaByCourseId?.[cid] || { rows: [], loading: false, loaded: false, error: false };
  const rows = Array.isArray(meta.rows) ? meta.rows : [];
  const rowsHash = rows.map((it) => `${String(it?.teacherId || '')}|${String(it?.teacherName || '')}|${String(it?.roomName || '')}|${String(it?.xkhId || '')}`).join('||');

  document.querySelectorAll('.ve-course-teacher-pop').forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    if (String(el.dataset.courseId || '').trim() !== cid) return;
    scheduleVeHoverPopoverPosition(el);

    let tableWrap = el.querySelector('.ve-course-teacher-table-wrap');
    let statusLine = el.querySelector('.ve-course-teacher-status-line');
    let statusSpinner = el.querySelector('.ve-course-teacher-status-spinner');
    let statusText = el.querySelector('.ve-course-teacher-status-text');
    if (!(tableWrap instanceof HTMLElement) || !(statusLine instanceof HTMLElement) || !(statusText instanceof HTMLElement)) {
      el.innerHTML = `
        <div class="ve-course-teacher-table-wrap"></div>
        <div class="ve-course-teacher-loading ve-course-teacher-status-line" style="display:none;">
          <span class="spinner ve-course-teacher-status-spinner" style="width:10px; height:10px; border-width:1px; border-color:#2563eb; border-top-color:transparent;"></span>
          <span class="ve-course-teacher-status-text"></span>
        </div>
      `;
      tableWrap = el.querySelector('.ve-course-teacher-table-wrap');
      statusLine = el.querySelector('.ve-course-teacher-status-line');
      statusSpinner = el.querySelector('.ve-course-teacher-status-spinner');
      statusText = el.querySelector('.ve-course-teacher-status-text');
      el.dataset.rowsHash = '';
    }
    if (!(tableWrap instanceof HTMLElement) || !(statusLine instanceof HTMLElement) || !(statusText instanceof HTMLElement)) return;

    const prevHash = String(el.dataset.rowsHash || '');
    if (prevHash !== rowsHash) {
      if (!rows.length) {
        tableWrap.innerHTML = '';
      } else {
        const tbody = renderVeCourseTeacherRowsHtml(rows);
        tableWrap.innerHTML = `
          <table class="ve-popover-table">
            <thead><tr><th>教师姓名</th><th>工号</th><th>教室</th><th>课程号</th></tr></thead>
            <tbody>${tbody}</tbody>
          </table>
        `;
      }
      el.dataset.rowsHash = rowsHash;
    }

    statusLine.classList.remove('warning');
    statusLine.style.display = 'none';
    if (statusSpinner instanceof HTMLElement) statusSpinner.style.display = 'inline-block';

    if (meta.loading) {
      statusLine.style.display = 'flex';
      statusText.textContent = rows.length ? '正在获取更多同课教师…' : '正在获取同课教师…';
      return;
    }
    if (meta.permissionDenied) {
      statusLine.style.display = 'flex';
      statusLine.classList.add('warning');
      if (statusSpinner instanceof HTMLElement) statusSpinner.style.display = 'none';
      statusText.textContent = '学生账号无权限';
      return;
    }
    if (meta.error) {
      statusLine.style.display = 'flex';
      statusLine.classList.add('warning');
      if (statusSpinner instanceof HTMLElement) statusSpinner.style.display = 'none';
      statusText.textContent = rows.length ? '获取同课教师失败，已显示部分结果' : '获取同课教师失败，请稍后重试';
      return;
    }
    if (meta.noReplay && !rows.length) {
      statusLine.style.display = 'flex';
      if (statusSpinner instanceof HTMLElement) statusSpinner.style.display = 'none';
      statusText.textContent = '无法查询无回放课程其他教师';
      return;
    }
    if (!rows.length) {
      statusLine.style.display = 'flex';
      if (statusSpinner instanceof HTMLElement) statusSpinner.style.display = 'none';
      statusText.textContent = '未查询到同课其他教师';
    }
  });
}

function normalizeVeStudentItem(item) {
  const raw = item && typeof item === 'object' ? item : {};
  return {
    groupName: String(raw.groupName || '').trim(),
    stuNo: String(raw.STU_NO || raw.stuNo || raw.stu_no || '').trim(),
    stuId: String(raw.stu_id ?? raw.stuId ?? raw.STU_ID ?? '').trim(),
    stuName: String(raw.STU_NAME || raw.stuName || raw.stu_name || '').trim(),
    className: String(raw.CLASS_NAME || raw.className || raw.class_name || '').trim()
  };
}

async function fetchVeCourseStudents(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return { students: [], total: 0 };
  const url = `${BASE_VE}back/coursePlatform/studentCourse.shtml?method=getStudentCourse&cId=${encodeURIComponent(cid)}&pageSize=0`;
  const { text, res } = await fetchText(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest'
    },
    signal: window.globalVeAbortController?.signal
  });
  if (isLikelyLoginPageHtml(text, res?.url)) throw new Error('LOGIN_REQUIRED');
  const data = parseVeJson(text);
  if (String(data?.STATUS || '0') !== '0') throw new Error(String(data?.ERRMSG || data?.message || '获取学生列表失败'));
  const total = Math.max(0, Number(data?.total || 0) || 0);
  const students = (Array.isArray(data?.result) ? data.result : []).map(normalizeVeStudentItem)
    .filter((item) => item.stuNo || item.stuName || item.className || item.groupName);
  return { students, total: Math.max(total, students.length) };
}

function renderVeStudentRowsHtml(students) {
  const list = Array.isArray(students) ? students : [];
  const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), 'zh-CN', {
    numeric: true,
    sensitivity: 'base'
  });
  const groups = new Map();
  list.forEach((item) => {
    const groupName = String(item?.groupName || '').trim();
    if (!groups.has(groupName)) groups.set(groupName, []);
    groups.get(groupName).push(item);
  });
  return Array.from(groups.entries()).sort((a, b) => compareText(a[0], b[0])).map(([groupName, items]) => {
    const classGroups = new Map();
    [...items].sort((a, b) => (
      compareText(a.className, b.className)
        || compareText(a.stuNo, b.stuNo)
        || compareText(a.stuName, b.stuName)
    )).forEach((item) => {
      const className = String(item?.className || '').trim();
      if (!classGroups.has(className)) classGroups.set(className, []);
      classGroups.get(className).push(item);
    });
    const classEntries = Array.from(classGroups.entries()).sort((a, b) => compareText(a[0], b[0]));
    const groupRowspan = classEntries.reduce((sum, [, rows]) => sum + rows.length, 0);
    let groupRendered = false;

    return classEntries.map(([className, rows]) => {
      const sortedRows = [...rows].sort((a, b) => compareText(a.stuNo, b.stuNo) || compareText(a.stuName, b.stuName));
      return sortedRows.map((item, index) => {
        const groupCell = !groupRendered ? `<td rowspan="${groupRowspan}">${escapeHtml(groupName)}</td>` : '';
        groupRendered = true;
        const classCell = index === 0 ? `<td rowspan="${sortedRows.length}">${escapeHtml(className)}</td>` : '';
        const stuNo = String(item.stuNo || '').trim();
        const accountCell = stuNo
          ? `<button type="button" class="ve-account-switch" data-action="switch-teacher-account" data-teacher-id="${escapeHtml(stuNo)}" title="切换至此账号">${escapeHtml(stuNo)}</button>`
          : '<span style="font-size:11px;color:#999;">-</span>';
        return `<tr>${groupCell}${classCell}<td>${accountCell}</td><td>${escapeHtml(item.stuName || '-')}</td></tr>`;
      }).join('');
    }).join('');
  }).join('');
}

function renderVeStudentsPopHtml(meta) {
  const students = Array.isArray(meta.students) ? meta.students : [];
  if (meta.loading) {
    return '<div class="ve-course-teacher-loading"><span class="spinner" style="width:10px; height:10px; border-width:1px; border-color:#2563eb; border-top-color:transparent;"></span><span>正在获取学生列表…</span></div>';
  }
  if (meta.error) {
    return '<div class="ve-course-teacher-loading warning">获取学生列表失败，请稍后重试</div>';
  }
  if (!students.length) {
    return '<div style="font-size:12px; color:#64748b;">未查询到学生</div>';
  }
  return `
    <table class="ve-popover-table">
      <thead><tr><th>所属分组</th><th>班级</th><th>学号</th><th>姓名</th></tr></thead>
      <tbody>${renderVeStudentRowsHtml(students)}</tbody>
    </table>
  `;
}

function updateVeStudentsMetaUi(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const meta = window.veStudentsMetaByCourseId?.[cid] || {};
  document.querySelectorAll('.ve-student-wrap').forEach((wrap) => {
    if (!(wrap instanceof HTMLElement)) return;
    if (String(wrap.dataset.courseId || '').trim() !== cid) return;
    const text = wrap.querySelector('.ve-student-count-text');
    if (text instanceof HTMLElement) {
      const total = Number(meta.total || 0) || 0;
      text.textContent = total > 0 ? `${total} 学生` : '学生';
    }
    const pop = wrap.querySelector('.ve-student-pop');
    if (pop instanceof HTMLElement) {
      pop.innerHTML = renderVeStudentsPopHtml(meta);
      scheduleVeHoverPopoverPosition(pop);
    }
  });
}

async function hydrateVeStudentsMeta(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const existing = window.veStudentsMetaByCourseId?.[cid] || {};
  if (existing.loading) {
    updateVeStudentsMetaUi(cid);
    return existing.promise || Promise.resolve();
  }
  if (existing.loaded) {
    updateVeStudentsMetaUi(cid);
    return Promise.resolve();
  }
  const loadingMeta = {
    students: Array.isArray(existing.students) ? existing.students : [],
    total: Number(existing.total || 0) || 0,
    loading: true,
    loaded: false,
    error: false,
    promise: null
  };
  window.veStudentsMetaByCourseId[cid] = loadingMeta;
  updateVeStudentsMetaUi(cid);
  const p = fetchVeCourseStudents(cid)
    .then(({ students, total }) => {
      window.veStudentsMetaByCourseId[cid] = {
        students,
        total,
        loading: false,
        loaded: true,
        error: false,
        promise: null
      };
      updateVeStudentsMetaUi(cid);
    })
    .catch(() => {
      window.veStudentsMetaByCourseId[cid] = {
        students: [],
        total: 0,
        loading: false,
        loaded: false,
        error: true,
        promise: null
      };
      updateVeStudentsMetaUi(cid);
    });
  window.veStudentsMetaByCourseId[cid] = { ...loadingMeta, promise: p };
  return p;
}

async function hydrateVeCourseTeachersMeta(courseId, courseNum, fzId) {
  const cid = String(courseId || '').trim();
  if (!cid) return;
  const cacheKey = buildVeXkhPrefix(courseNum, fzId).toUpperCase();
  const existing = window.veCourseTeachersMetaByCourseId?.[cid] || {};
  if (existing.loading) {
    updateVeCourseTeachersPopUi(cid);
    return existing.promise || Promise.resolve();
  }
  if (existing.loaded && !existing.permissionDenied) {
    updateVeCourseTeachersPopUi(cid);
    return Promise.resolve();
  }
  if (existing.permissionDenied && !window.isTeacherAccount) {
    updateVeCourseTeachersPopUi(cid);
    return Promise.resolve();
  }

  const cached = cacheKey ? window.veCourseTeachersCacheByPrefix?.[cacheKey] : null;
  if (cached && Array.isArray(cached.rows)) {
    window.veCourseTeachersMetaByCourseId[cid] = {
      rows: cached.rows,
      loading: false,
      loaded: true,
      error: false,
      noReplay: false,
      permissionDenied: false,
      promise: null
    };
    updateVeCourseTeachersPopUi(cid);
    return Promise.resolve();
  }

  const loadingMeta = { ...existing, rows: Array.isArray(existing.rows) ? existing.rows : [], loading: true, loaded: false, error: false, noReplay: false, permissionDenied: false, promise: null };
  window.veCourseTeachersMetaByCourseId[cid] = loadingMeta;
  updateVeCourseTeachersPopUi(cid);

  const p = fetchVeCourseTeachersByCourseNum(courseNum, fzId, (rows, state) => {
    const latest = window.veCourseTeachersMetaByCourseId?.[cid] || {};
    window.veCourseTeachersMetaByCourseId[cid] = {
      ...latest,
      rows: Array.isArray(rows) ? rows : [],
      loading: state?.done !== true,
      loaded: state?.done === true,
      error: !!state?.error,
      noReplay: !!state?.noReplay,
      permissionDenied: !!state?.permissionDenied,
      promise: latest.promise || null
    };
    updateVeCourseTeachersPopUi(cid);
  })
    .then((result) => {
      const rows = Array.isArray(result?.rows) ? result.rows : [];
      if (cacheKey && rows.length && !result?.error && !result?.permissionDenied) {
        window.veCourseTeachersCacheByPrefix[cacheKey] = { rows };
      }
      window.veCourseTeachersMetaByCourseId[cid] = {
        rows,
        loading: false,
        loaded: true,
        error: !!result?.error,
        noReplay: !!result?.noReplay,
        permissionDenied: !!result?.permissionDenied,
        promise: null
      };
      updateVeCourseTeachersPopUi(cid);
    })
    .catch(() => {
      window.veCourseTeachersMetaByCourseId[cid] = { rows: [], loading: false, loaded: true, error: true, promise: null };
      updateVeCourseTeachersPopUi(cid);
    });

  window.veCourseTeachersMetaByCourseId[cid] = { ...loadingMeta, promise: p };
  return p;
}

async function switchToTeacherAccount(teacherId) {
  const tid = String(teacherId || '').trim();
  if (!tid) {
    showToast('教师/助教账号为空，无法切换', 'warning', 1600);
    return;
  }
  pendingUsernameChange = lastValidUsername ? { from: lastValidUsername, to: tid } : null;
  highPrioritySwitchTarget = tid;
  usernameInput.value = tid;
  await doLoginFlow();
}

const VE_COURSE_RESOURCE_TYPES = Object.freeze([
  { docType: '1', resourceCategory: '电子课件' },
  { docType: '5', resourceCategory: '教案设计' },
  { docType: '10', resourceCategory: '实验' },
  { docType: '12', resourceCategory: '教材教辅' },
  { docType: '13', resourceCategory: 'MOOC资源' }
]);

async function fetchCoursewareItems(courseNum, fzId, externalAbortController = null, resourceType = VE_COURSE_RESOURCE_TYPES[0]) {
  const courseIdPart = String(courseNum || '').trim();
  const xkhIdPart = String(fzId || '').trim();
  if (!courseIdPart || !xkhIdPart) return { loginRequired: false, items: [] };
  const docType = String(resourceType?.docType || '1').trim();
  const resourceCategory = String(resourceType?.resourceCategory || '').trim();

  // 注册 AbortController 以便账号/学期切换时中止
  if (externalAbortController instanceof AbortController) {
    window.activeCoursewareAbortControllers[courseIdPart] = externalAbortController;
  }
  // 合并全局 VE 中止信号
  const globalSignal = window.globalVeAbortController?.signal;
  const localSignal = externalAbortController instanceof AbortController ? externalAbortController.signal : undefined;
  const signal = getCombinedAbortSignal(globalSignal, localSignal);

  const buildCoursewareUrl = (useQuestionMark = true) => {
    const sep = useQuestionMark ? '?' : '&';
    return `${BASE_VE}back/coursePlatform/courseResource.shtml${sep}method=queryMyUploadResourceForCourseList&courseId=${encodeURIComponent(courseIdPart)}&cId=${encodeURIComponent(courseIdPart)}&xkhId=${encodeURIComponent(xkhIdPart)}&xqCode=${encodeURIComponent(getCurrentXqCode())}&docType=${encodeURIComponent(docType)}`;
  };

  let text = '';
  let res = null;
  try {
    ({ text, res } = await fetchText(buildCoursewareUrl(true), {
      method: 'GET',
      headers: {
        Accept: '*/*',
        'X-Requested-With': 'XMLHttpRequest',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache'
      },
      signal
    }));
  } catch (e) {
    if (signal?.aborted) return { loginRequired: false, items: [], aborted: true };
    throw e;
  }

  if (Number(res?.status || 0) === 404) {
    ({ text, res } = await fetchText(buildCoursewareUrl(false), {
      method: 'GET',
      headers: {
        Accept: '*/*',
        'X-Requested-With': 'XMLHttpRequest',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache'
      },
      signal
    }));
  }

  const isLoginRedirect = isLikelyLoginPageHtml(text, res?.url);
  const alertMsg = parseAlertMsg(text);
  const hasLoginKeywords = alertMsg?.includes('登录') || alertMsg?.includes('不合法') || String(text).includes('不合法') || String(text).includes('无权');

  if (isLoginRedirect || hasLoginKeywords) {
    return { loginRequired: true, items: [] };
  }

  let data = null;
  try { data = parseVeJson(text); } catch { data = null; }
  if (!data || typeof data !== 'object') return { loginRequired: false, items: [] };

  const response = (data?.response && typeof data.response === 'object') ? data.response : data;
  const list = Array.isArray(response?.resList) ? response.resList : [];

  const items = list.map((item, index) => {
    const rpName = String(item?.rpName || `${resourceCategory || '资源'}-${index + 1}`).trim();
    const extName = normalizeResourceExt(String(item?.extName || '').trim());
    const urlRaw = String(item?.res_url || item?.resUrl || '').trim();
    const urlNorm = normalizeResourceUrl(urlRaw);
    // This endpoint returns bytes; shared resource rendering/download helpers
    // consume MiB, unlike the raw queryMyUploadResourceForCourseList payload.
    const rawBytes = item?.rpSize == null || item.rpSize === '' ? NaN : Number(item.rpSize);
    const sizeMbRaw = Number.isFinite(rawBytes) && rawBytes >= 0 ? rawBytes / (1024 * 1024) : null;
    const name = extName && !/\.[a-zA-Z0-9_-]{1,16}$/.test(rpName) ? `${rpName}.${extName}` : rpName;
    const rpId = String(item?.rpId || '').trim();
    return {
      id: `cw-${docType}-${rpId || `${courseIdPart}-${xkhIdPart}-${index}`}`,
      name,
      extName,
      docType,
      resourceCategory,
      url: urlNorm,
      rpId,
      courseId: String(courseIdPart || '').trim(),
      rpSize: sizeMbRaw,
      sizeMb: formatResourceSizeMb(sizeMbRaw),
      sizeMbRaw
    };
  });

  return { loginRequired: false, items };
}

function calculateCourseResourceProgress(typeProgress) {
  const progress = VE_COURSE_RESOURCE_TYPES.reduce((sum, type) => {
    const state = typeProgress?.[type.docType];
    if (!state?.listDone) return sum;
    if (!state.linkTotal) return sum + 1;
    return sum + 0.5 + (0.5 * Math.min(state.linkDone || 0, state.linkTotal) / state.linkTotal);
  }, 0);
  return Math.max(0, Math.min(100, Math.round((progress / VE_COURSE_RESOURCE_TYPES.length) * 100)));
}

async function fetchAllCoursewareItems(courseNum, fzId, externalAbortController = null, onProgress = null) {
  const typeProgress = Object.fromEntries(VE_COURSE_RESOURCE_TYPES.map((type) => [type.docType, {
    listDone: false,
    linkTotal: 0,
    linkDone: 0
  }]));
  if (typeof onProgress === 'function') onProgress(0, typeProgress);
  const results = await Promise.all(VE_COURSE_RESOURCE_TYPES.map(async (type) => {
    const payload = await fetchCoursewareItems(courseNum, fzId, externalAbortController, type);
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const state = typeProgress[type.docType];
    state.listDone = true;
    state.linkTotal = items.filter((item) => !item?.url && item?.rpId).length;
    if (typeof onProgress === 'function') onProgress(calculateCourseResourceProgress(typeProgress), typeProgress);
    return payload;
  }));

  return {
    loginRequired: results.some((payload) => payload?.loginRequired === true),
    aborted: results.some((payload) => payload?.aborted === true),
    items: results.flatMap((payload) => Array.isArray(payload?.items) ? payload.items : []),
    typeProgress
  };
}

function updateCourseResourceButtonProgress(btn, percent) {
  if (!(btn instanceof HTMLButtonElement)) return;
  btn.style.setProperty('--courseware-progress', `${Math.max(0, Math.min(100, Number(percent) || 0))}%`);
  btn.classList.add('courseware-link-progress');
}

async function loadCoursewareList(btn, courseIdInt, courseNum, fzId) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;
  const shouldRender = () => String(card.dataset.resultView || '').trim() === 'courseware';
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion) || (window.activeCoursewareAbortControllers[courseNum]?.signal?.aborted);

  setCoursewareButtonLoading(btn, true);
  setCourseCoursewareLoading(courseIdInt, true);
  if (String(card.dataset.resultView || '').trim() !== 'courseware') prepareResultAreaViewSwitch(resultArea);
  card.dataset.resultView = 'courseware';
  resultArea.innerHTML = '<div class="spinner" style="border-color:#1e3a8a; border-top-color:transparent; display:inline-block;"></div> <span style="color:#666;">正在获取资源…</span>';
  toggleResultAreaAnimated(resultArea, true);
  syncCourseActionButtonText(card, 'courseware');

  const cwAbortController = new AbortController();

  try {
    const payload = await fetchAllCoursewareItems(courseNum, fzId, cwAbortController, (percent) => {
      updateCourseResourceButtonProgress(btn, percent);
    });
    if (isStale() || payload.aborted) {
      setCourseCoursewareLoading(courseIdInt, false);
      delete window.activeCoursewareAbortControllers[courseNum];
      return;
    }
    delete window.activeCoursewareAbortControllers[courseNum];
    if (payload.loginRequired) {
      setCourseCoursewareLoading(courseIdInt, false);
      if (payload.accountSwitched) {
        showToast('检测到当前账号已变更为 ' + payload.accountSwitched + '，正在切换并重新加载…', 'info', 3000);
        try {
          await syncAccountInfoAndReloadVeCourses({ userId: payload.accountSwitched, reloadCourses: true, reloadResourceSpace: true });
        } catch { /* ignore */ }
        return;
      }
      if (shouldRender()) {
        resultArea.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      }
      await restartVePlatformForLoginExpired('资源列表登录已失效，正在重启智慧课程平台…');
      return;
    }

    const html = buildCoursewareListHtml(courseIdInt, payload.items);
    syncCoursewareItemsIndex(courseIdInt, payload.items);
    window.coursewareCacheByCourseId[courseIdInt] = {
      items: payload.items,
      typeProgress: payload.typeProgress,
      loaded: true
    };
    if (!payload.items.length) {
      btn.style.display = 'none';
      setCourseCoursewareState(courseIdInt, false);
      if (shouldRender()) {
        toggleResultAreaAnimated(resultArea, false);
        card.dataset.resultView = '';
      }
      return;
    }

    btn.style.display = '';
    setCourseCoursewareState(courseIdInt, true);
    if (shouldRender()) {
      replaceResultAreaHtmlAnimated(resultArea, html);
    }
    startCoursewareRpLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId);
  } catch (e) {
    setCourseCoursewareLoading(courseIdInt, false);
    if (e?.name !== 'AbortError' && shouldRender()) {
      resultArea.innerHTML = `<span class="error">资源加载失败：${escapeHtml(String(e?.message || e))}</span>`;
    }
  } finally {
    if (window.activeCoursewareAbortControllers[courseNum] === cwAbortController) {
      delete window.activeCoursewareAbortControllers[courseNum];
    }
    setCoursewareButtonLoading(btn, false);
    syncCoursewareButtonAvailability(btn, courseIdInt);
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
  }
}

async function autoLoadCourseware(btn, courseIdInt, courseNum, fzId) {
  const card = btn?.closest('.file-item');
  if (!btn || !card) return;
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);
  setCoursewareButtonLoading(btn, true);
  setCourseCoursewareLoading(courseIdInt, true);

  try {
    const payload = await fetchAllCoursewareItems(courseNum, fzId);
    if (isStale()) {
      setCourseCoursewareLoading(courseIdInt, false);
      return;
    }
    if (payload.loginRequired) {
      setCourseCoursewareLoading(courseIdInt, false);
      if (payload.accountSwitched) {
        showToast('检测到当前账号已变更为 ' + payload.accountSwitched + '，正在切换并重新加载…', 'info', 3000);
        // 使用统一流程完成账号切换同步
        try {
          await syncAccountInfoAndReloadVeCourses({ userId: payload.accountSwitched, reloadCourses: true, reloadResourceSpace: true });
        } catch { /* ignore */ }
        return;
      }
      await restartVePlatformForLoginExpired('资源列表登录已失效，正在重启智慧课程平台…');
      return;
    }

    syncCoursewareItemsIndex(courseIdInt, payload.items);
    window.coursewareCacheByCourseId[courseIdInt] = {
      items: payload.items,
      typeProgress: payload.typeProgress,
      loaded: true
    };

    if (!payload.items.length) {
      btn.style.display = 'none';
      setCourseCoursewareState(courseIdInt, false);
      return;
    }

    btn.style.display = '';
    setCourseCoursewareState(courseIdInt, true);
  } catch {
    setCourseCoursewareLoading(courseIdInt, false);
  } finally {
    setCoursewareButtonLoading(btn, false);
    syncCoursewareButtonAvailability(btn, courseIdInt);
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
  }
}

function toggleCoursewareFromCache(btn, courseIdInt, courseNum, fzId) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;

  const currentView = String(card.dataset.resultView || '').trim();
  const isOpen = isResultAreaOpen(resultArea);
  const cache = window.coursewareCacheByCourseId[courseIdInt];
  const replayCache = window.videoReplayCacheByCourseId?.[courseIdInt];
  const replayShadowArea = card.querySelector(`.replay-shadow-area[data-course-id="${String(courseIdInt)}"]`);

  const moveVisibleReplayToShadowIfNeeded = () => {
    if (currentView !== 'replay') return;
    if (!replayCache?.linksFetching) return;
    if (!(replayShadowArea instanceof HTMLElement)) return;
    if (replayShadowArea.firstChild) return;
    if (!resultArea.firstChild) return;
    const frag = document.createDocumentFragment();
    while (resultArea.firstChild) {
      frag.appendChild(resultArea.firstChild);
    }
    replayShadowArea.appendChild(frag);
  };

  if (isOpen && currentView === 'courseware') {
    resultArea.dataset.closingView = 'courseware';
    toggleResultAreaAnimated(resultArea, false);
    card.dataset.resultView = '';
    syncCourseActionButtonText(card, '');
    return;
  }

  if (resumeResultAreaCollapse(resultArea, 'courseware')) {
    card.dataset.resultView = 'courseware';
    syncCourseActionButtonText(card, 'courseware');
    return;
  }

  if (cache?.loaded && cache.items?.length) {
    // If replay links are still resolving, preserve live replay DOM in shadow before replacing visible area.
    prepareResultAreaViewSwitch(resultArea);
    moveVisibleReplayToShadowIfNeeded();
    syncCoursewareItemsIndex(courseIdInt, cache.items || []);
    resultArea.innerHTML = buildCoursewareListHtml(courseIdInt, cache.items);
    toggleResultAreaAnimated(resultArea, true);
    card.dataset.resultView = 'courseware';
    syncCourseActionButtonText(card, 'courseware');
    startCoursewareRpLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId);
    return;
  }

  // Ensure replay live DOM is not lost while loading when switching views.
  moveVisibleReplayToShadowIfNeeded();
  autoLoadCourseware(btn, courseIdInt, courseNum, fzId).then(() => {
    const latestCache = window.coursewareCacheByCourseId?.[courseIdInt];
    if (!latestCache?.loaded || !latestCache.items?.length) return;
    prepareResultAreaViewSwitch(resultArea);
    syncCoursewareItemsIndex(courseIdInt, latestCache.items || []);
    resultArea.innerHTML = buildCoursewareListHtml(courseIdInt, latestCache.items);
    toggleResultAreaAnimated(resultArea, true);
    card.dataset.resultView = 'courseware';
    syncCourseActionButtonText(card, 'courseware');
    startCoursewareRpLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId);
  }).catch(() => {
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
  });
}

async function fetchCoursewareRpUrl(rpId, { signal = null, onLinkExpired = null } = {}) {
  if (!rpId) return { url: '' };
  try {
    const postUrl = `${BASE_VE}back/resourceSpace.shtml`;
    const postBody = new URLSearchParams({ method: 'rpinfoDownloadUrl', rpId: String(rpId) });
    const referer = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=10480`;

    const { text, res } = await fetchText(postUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': referer,
        'Accept': 'application/json, text/javascript, */*; q=0.01'
      },
      body: postBody.toString(),
      signal: getCombinedAbortSignal(window.globalVeAbortController?.signal, signal)
    });

    if (isLikelyLoginPageHtml(text, res?.url)) {
      if (typeof onLinkExpired === 'function') onLinkExpired();
      return { url: '', loginExpired: true };
    }

    const data = parseVeJson(text);
    if (data.flag === true || String(data.STATUS) === '0') {
      const url = String(data.rpUrl || data.html || '').trim();
      if (url) return { url };
      if (typeof onLinkExpired === 'function') onLinkExpired();
      return { url: '', loginExpired: true };
    }
    if (data.flag === false) {
      if (typeof onLinkExpired === 'function') onLinkExpired();
      return { url: '', loginExpired: true };
    }
    if (typeof onLinkExpired === 'function') onLinkExpired();
    return { url: '', loginExpired: true };
  } catch (error) {
    if (error?.name === 'AbortError') return { url: '', aborted: true };
    if (typeof onLinkExpired === 'function') onLinkExpired();
    return { url: '', loginExpired: true };
  }
}

async function startCoursewareRpLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);
  const cache = window.coursewareCacheByCourseId?.[courseIdInt];
  const items = Array.isArray(cache?.items) ? cache.items : [];
  const rpItems = items.filter((it) => !it.url && it.rpId);
  if (!rpItems.length || cache?.rpLinksFetched || cache?.rpLinksFetching) return;

  if (isStale()) {
    if (cache) cache.rpLinksFetching = false;
    return;
  }

  if (!cache) return;
  cache.rpLinksFetching = true;
  const includeListProgress = btn.classList.contains('courseware-link-progress');

  const activeView = String(card.dataset.resultView || '').trim();
  const baseText = activeView === 'courseware' ? '收起' : '资源下载';
  btn.dataset.coursewareLinkFetching = '1';
  btn.innerHTML = `${baseText} <span class="spinner" style="display:inline-block; width:10px; height:10px; margin-left:4px; border-width:2px; border-color:#1e3a8a; border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;
  const batchAbortController = new AbortController();

  const typeProgress = cache.typeProgress || Object.fromEntries(VE_COURSE_RESOURCE_TYPES.map((type) => [type.docType, {
    listDone: true,
    linkTotal: items.filter((item) => String(item?.docType || '') === type.docType && !item?.url && item?.rpId).length,
    linkDone: 0
  }]));
  VE_COURSE_RESOURCE_TYPES.forEach((type) => {
    const state = typeProgress[type.docType];
    const missing = rpItems.filter((item) => String(item?.docType || '') === type.docType).length;
    state.linkDone = Math.max(0, state.linkTotal - missing);
  });
  cache.typeProgress = typeProgress;
  const progressBaseline = includeListProgress ? 0 : calculateCourseResourceProgress(typeProgress);
  const updateLinkProgress = () => {
    const progress = calculateCourseResourceProgress(typeProgress);
    const percent = progressBaseline < 100
      ? (progress - progressBaseline) * 100 / (100 - progressBaseline)
      : 100;
    updateCourseResourceButtonProgress(btn, percent);
  };
  updateLinkProgress();
  const onOneLinkDone = (item) => {
    const state = typeProgress[String(item?.docType || '')];
    if (state) state.linkDone = Math.min(state.linkTotal, (state.linkDone || 0) + 1);
    updateLinkProgress();
  };

  let loginHandled = false;
  let loginExpiredSeen = false;

  await Promise.allSettled(rpItems.map(async (item) => {
    if (batchAbortController.signal.aborted) return;
    const result = await fetchCoursewareRpUrl(item.rpId, {
      signal: batchAbortController.signal,
      onLinkExpired: () => {
        loginExpiredSeen = true;
        try { batchAbortController.abort(); } catch { /* ignore */ }
      }
    }).finally(() => onOneLinkDone(item));
    if (isStale()) return;
    const rpUrl = String(result?.url || '').trim();
    if (rpUrl) {
      item.url = rpUrl;
      const displayUrl = cleanRpUrl(rpUrl);
      const linkContainer = resultArea.querySelector(`[id="courseware-rp-link-${item.id.replace(/["\\]/g, '')}"]`);
      const linkRow = linkContainer?.closest('.resource-link-row');
      if (linkContainer) {
        linkContainer.outerHTML = `<a class="resource-url" href="${escapeHtml(rpUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayUrl)}</a>`;
      }
      if (linkRow && !linkRow.querySelector(`button.resource-copy-btn`)) {
        const downloadBtn = linkRow.querySelector(`button.resource-download-btn`);
        const newCopyBtn = document.createElement('button');
        newCopyBtn.className = 'btn resource-copy-btn';
        newCopyBtn.dataset.action = 'resource-copy';
        newCopyBtn.dataset.resourceId = item.id;
        newCopyBtn.textContent = '复制';
        if (downloadBtn) {
          linkRow.insertBefore(newCopyBtn, downloadBtn);
        } else {
          linkRow.appendChild(newCopyBtn);
        }
      }
    } else if (result?.loginExpired) {
      loginExpiredSeen = true;
      try { batchAbortController.abort(); } catch { /* ignore */ }
      const linkContainer = resultArea.querySelector(`[id="courseware-rp-link-${item.id.replace(/["\\]/g, '')}"]`);
      if (linkContainer) {
        linkContainer.innerHTML = '<span class="error" style="color:#f44336;">[登录已失效，正在重启]</span>';
      }
      if (!loginHandled) {
        loginHandled = true;
        await restartVePlatformForLoginExpired('资源下载链接登录已失效，正在重启智慧课程平台…');
      }
    }
  }));

  if (loginExpiredSeen) {
    cache.rpLinksFetched = false;
    cache.rpLinksFetching = false;
    delete btn.dataset.coursewareLinkFetching;
    btn.classList.remove('courseware-link-progress');
    btn.style.removeProperty('--courseware-progress');
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
    return;
  }

  cache.rpLinksFetched = true;
  cache.rpLinksFetching = false;
  delete btn.dataset.coursewareLinkFetching;
  const currentView = String(card.dataset.resultView || '').trim();
  if (currentView === 'courseware') {
    replaceResultAreaHtmlAnimated(resultArea, buildCoursewareListHtml(courseIdInt, items));
  }
  btn.classList.remove('courseware-link-progress');
  btn.style.removeProperty('--courseware-progress');
  syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
}

async function autoLoadVideoLinks(btn, courseIdInt, courseNum, fzId, xqCode) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;
  const currentView = String(card.dataset.resultView || '').trim();
  const shouldTouchVisibleArea = currentView === 'replay'
    || (!currentView && !isResultAreaOpen(resultArea));
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);

  const ensureReplayShadowArea = () => {
    let shadow = card.querySelector(`.replay-shadow-area[data-course-id="${String(courseIdInt)}"]`);
    if (shadow instanceof HTMLElement) return shadow;
    shadow = document.createElement('div');
    shadow.className = 'replay-shadow-area';
    shadow.dataset.courseId = String(courseIdInt);
    shadow.style.display = 'none';
    card.appendChild(shadow);
    return shadow;
  };
  const replayShadowArea = ensureReplayShadowArea();

  btn.disabled = true;
  btn.style.opacity = '1';
  btn.style.pointerEvents = 'none';
  btn.classList.remove('replay-link-progress');
  btn.classList.add('replay-list-loading');
  btn.style.setProperty('--replay-progress', '0%');
  btn.innerHTML = `回放下载 <span class="spinner" style="display:inline-block; width:10px; height:10px; margin-left:4px; border-width:2px; border-color:#9c27b0; border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;

  if (shouldTouchVisibleArea) {
    toggleResultAreaAnimated(resultArea, false, { immediate: true });
  }
  setCourseReplayLoading(courseIdInt, true);

  try {
    const list = (await fetchVeReplaySchedule(courseIdInt)).filter((it) => !!it.rpId);
    if (isStale()) {
      btn.classList.remove('replay-list-loading');
      btn.classList.remove('replay-link-progress');
      btn.style.removeProperty('--replay-progress');
      setCourseReplayLoading(courseIdInt, false);
      return;
    }
    if (!list.length) {
      btn.classList.remove('replay-list-loading');
      btn.style.display = 'none';
      setCourseReplayState(courseIdInt, false);
      return;
    }

    const replayListHtml = list.map((item, index) => {
      const rpId = String(item.rpId || '');
      const title = [item.roomName, item.rpName || '未知时间'].filter(Boolean).join(' ');
      const linkContainerId = `video-link-${courseIdInt}-${index}`;
      const detailHtml = item.content
        ? renderExpandableHtml(
            escapeHtml(item.content),
            { hideWhenEmpty: true, expandText: '点击查看回放详情', collapseText: '点击收起回放详情', baseBg: 'rgba(243,229,245,0.42)', detailKind: 'replay' }
          )
        : '';
      return `
        <div style="margin-bottom: 10px; padding: 5px; background: #e1bee733; border-radius: 4px; border-left: 3px solid #9C27B0;" data-rp-id="${rpId}">
          <div style="font-weight: bold; color: #4a148c; font-size: 15px;">${escapeHtml(title)}</div>
          <div style="margin-top: 5px;">
            <div class="replay-content-area" data-rp-id="${rpId}">${detailHtml}</div>
            <div id="${linkContainerId}" class="video-links" style="font-size: 12px; color: #9C27B0; margin-top: 5px; font-weight: bold; word-break: break-all;">
              <span class="spinner" style="width: 10px; height: 10px; border-width: 1px; border-color: #9C27B0; border-top-color: transparent;"></span> 获取中…
            </div>
          </div>
        </div>
      `;
    }).join('');

    window.videoReplayCacheByCourseId[courseIdInt] = {
      html: replayListHtml,
      list,
      loaded: true,
      contentLoaded: true,
      contentMap: Object.fromEntries(list.map((item) => [
        String(item.rpId || ''),
        item.content
          ? renderExpandableHtml(
              escapeHtml(item.content),
              { hideWhenEmpty: true, expandText: '点击查看回放详情', collapseText: '点击收起回放详情', baseBg: 'rgba(243,229,245,0.42)', detailKind: 'replay' }
            )
          : ''
      ])),
      linksFetched: false,
      linksFetching: false
    };
    if (isStale()) {
      btn.classList.remove('replay-list-loading');
      btn.classList.remove('replay-link-progress');
      btn.style.removeProperty('--replay-progress');
      setCourseReplayLoading(courseIdInt, false);
      return;
    }
    // Keep replay list DOM in hidden shadow area so background parsing/updating won't override current visible view.
    replayShadowArea.innerHTML = replayListHtml;
    if (shouldTouchVisibleArea && currentView === 'replay') {
      replaceResultAreaHtmlAnimated(resultArea, replayListHtml);
    }

    // List is ready: allow users to open/close replay panel immediately.
    btn.disabled = false;
    btn.style.opacity = '1';
    btn.style.pointerEvents = 'auto';
    btn.classList.remove('replay-list-loading');
    btn.classList.remove('replay-link-progress');
    btn.style.removeProperty('--replay-progress');
    btn.textContent = '回放下载';
    setCourseReplayState(courseIdInt, true);

  } catch (error) {
    btn.classList.remove('replay-list-loading');
    btn.classList.remove('replay-link-progress');
    btn.style.removeProperty('--replay-progress');
    if (String(error?.message || error) === 'LOGIN_REQUIRED') {
      btn.disabled = false;
      btn.style.pointerEvents = 'auto';
      btn.textContent = '回放下载';
      setCourseReplayLoading(courseIdInt, false);
      await restartVePlatformForLoginExpired('回放列表登录已失效，正在重启智慧课程平台…');
    } else {
      btn.style.display = 'none';
      if (shouldTouchVisibleArea) toggleResultAreaAnimated(resultArea, false, { immediate: true });
      setCourseReplayState(courseIdInt, false);
    }
  }
}

async function startReplayLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;
  const courseListVersion = getCourseListLoadVersionSnapshot();
  const isStale = () => isCourseListLoadStale(courseListVersion);
  const cache = window.videoReplayCacheByCourseId?.[courseIdInt];
  const list = Array.isArray(cache?.list) ? cache.list : [];
  if (!cache || !list.length || cache.linksFetched || cache.linksFetching) {
    flushPendingCourseCardSortIfIdle();
    return;
  }

  if (isStale()) {
    cache.linksFetching = false;
    setCourseReplayLoading(courseIdInt, false);
    flushPendingCourseCardSortIfIdle();
    return;
  }

  cache.linksFetching = true;
  const activeView = String(card.dataset.resultView || '').trim();
  const baseText = activeView === 'replay' ? '收起' : '回放下载';
  btn.classList.add('replay-link-progress');
  btn.style.setProperty('--replay-progress', '0%');
  btn.innerHTML = `${baseText} <span class="spinner" style="display:inline-block; width:10px; height:10px; margin-left:4px; border-width:2px; border-color:#9c27b0; border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;
  const batchAbortController = new AbortController();

  const shadowArea = card.querySelector(`.replay-shadow-area[data-course-id="${String(courseIdInt)}"]`);
  const shadowHasContent = (shadowArea instanceof HTMLElement) && !!String(shadowArea.innerHTML || '').trim();
  const workingArea = shadowHasContent ? shadowArea : resultArea;

  const totalLinks = list.length;
  let doneLinks = 0;
  const onOneLinkDone = () => {
    doneLinks += 1;
    const p = Math.max(0, Math.min(100, Math.round((doneLinks / totalLinks) * 100)));
    btn.style.setProperty('--replay-progress', `${p}%`);
    if (doneLinks >= totalLinks) {
      btn.classList.remove('replay-link-progress');
      btn.style.removeProperty('--replay-progress');
    }
  };

  let loginExpiredSeen = false;
  const linkResults = await Promise.allSettled(list.map((item, index) => {
    const linkContainerId = `video-link-${courseIdInt}-${index}`;
    if (batchAbortController.signal.aborted) return Promise.resolve(false);
    return fetchVideoLinkInternal(linkContainerId, item.rpId, courseNum, fzId, item.teacherId || '', {
      signal: batchAbortController.signal,
      onLinkExpired: () => {
        loginExpiredSeen = true;
        try { batchAbortController.abort(); } catch { /* ignore */ }
      }
    })
      .finally(onOneLinkDone);
  }));

  const hasLoginRequired = loginExpiredSeen || linkResults.some((result) => result.status === 'fulfilled' && result.value === 'LOGIN_REQUIRED');
  if (hasLoginRequired) {
    cache.linksFetching = false;
    cache.linksFetched = false;
    setCourseReplayLoading(courseIdInt, false);
    btn.classList.remove('replay-link-progress');
    btn.style.removeProperty('--replay-progress');
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
    flushPendingCourseCardSortIfIdle();
    return;
  }

  if (isStale()) {
    cache.linksFetching = false;
    setCourseReplayLoading(courseIdInt, false);
    btn.classList.remove('replay-link-progress');
    btn.style.removeProperty('--replay-progress');
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
    flushPendingCourseCardSortIfIdle();
    return;
  }

  cache.linksFetching = false;
  cache.linksFetched = true;
  const currentView = String(card.dataset.resultView || '').trim();
  const visibleHtml = String(getResultAreaHtmlForCache(resultArea) || '').trim();
  const shadowHtml = (shadowArea instanceof HTMLElement) ? String(shadowArea.innerHTML || '').trim() : '';
  const workingHtml = String(workingArea.innerHTML || '').trim();
  // Only prefer visible area when replay view is active; otherwise visible area may be courseware content.
  const visibleReplayHtml = currentView === 'replay' ? visibleHtml : '';
  const finalHtml = visibleReplayHtml || shadowHtml || workingHtml || String(cache.html || '');
  cache.html = finalHtml;

  if (currentView === 'replay' && finalHtml && !visibleReplayHtml) {
    replaceResultAreaHtmlAnimated(resultArea, cache.html);
  }
  btn.classList.remove('replay-link-progress');
  btn.style.removeProperty('--replay-progress');
  syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
  flushPendingCourseCardSortIfIdle();
}

function toggleReplayFromCache(btn, courseIdInt) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  if (!btn || !card || !resultArea) return;
  const cache = window.videoReplayCacheByCourseId[courseIdInt];
  const currentView = String(card.dataset.resultView || '').trim();
  const isOpen = isResultAreaOpen(resultArea);
  const shadowArea = card.querySelector(`.replay-shadow-area[data-course-id="${String(courseIdInt)}"]`);
  const moveShadowNodesToVisible = () => {
    if (!(shadowArea instanceof HTMLElement)) return false;
    if (!shadowArea.firstChild) return false;
    const frag = document.createDocumentFragment();
    while (shadowArea.firstChild) {
      frag.appendChild(shadowArea.firstChild);
    }
    resultArea.innerHTML = '';
    resultArea.appendChild(frag);
    return true;
  };

  if (isOpen && currentView === 'replay') {
    resultArea.dataset.closingView = 'replay';
    toggleResultAreaAnimated(resultArea, false);
    card.dataset.resultView = '';
    syncCourseActionButtonText(card, '');
    return;
  }

  if (resumeResultAreaCollapse(resultArea, 'replay')) {
    card.dataset.resultView = 'replay';
    syncCourseActionButtonText(card, 'replay');
    return;
  }

  if (!cache?.html) {
    if (btn.disabled) return;
    const courseNum = String(btn.dataset.courseNum || courseIdInt || '').trim();
    const fzId = String(btn.dataset.fzId || '').trim();
    const xqCode = String(btn.dataset.xqCode || getCurrentXqCode() || '').trim();
    autoLoadVideoLinks(btn, courseIdInt, courseNum, fzId, xqCode).then(() => {
      const latestCache = window.videoReplayCacheByCourseId?.[courseIdInt];
      if (latestCache?.html && String(card.dataset.resultView || '').trim() !== 'replay') {
        toggleReplayFromCache(btn, courseIdInt);
      }
    }).catch(() => {});
    return;
  }

  prepareResultAreaViewSwitch(resultArea);
  if (cache?.linksFetching) {
    const shadowHtml = (shadowArea instanceof HTMLElement) ? String(shadowArea.innerHTML || '') : '';
    if (shadowHtml.trim()) {
      // Move live DOM nodes to avoid race windows where late updates are written into shadow then lost.
      moveShadowNodesToVisible();
    } else if (cache?.html) {
      resultArea.innerHTML = cache.html;
    }
  } else if (!cache?.linksFetched && moveShadowNodesToVisible()) {
    // If list is ready but link fetching just started, prefer moving shadow nodes to avoid duplicate IDs.
  } else if (cache?.html) {
    resultArea.innerHTML = cache.html;
  }
  toggleResultAreaAnimated(resultArea, true);
  card.dataset.resultView = 'replay';
  syncCourseActionButtonText(card, 'replay');

  const courseNum = String(btn.dataset.courseNum || '').trim();
  const fzId = String(btn.dataset.fzId || '').trim();
  startReplayLinkFetchIfNeeded(btn, courseIdInt, courseNum, fzId).catch(() => {});
}

function mergeVeCourseLists(...lists) {
  const merged = new Map();
  lists.flat().forEach((course, index) => {
    if (!course || typeof course !== 'object') return;
    const courseId = String(globalThis.BjtuVeHomeworkCore.getCourseId(course) || '').trim();
    const courseNum = String(course?.course_num || course?.courseNum || course?.courseNo || '').trim();
    const fzId = String(course?.fz_id || course?.fzId || course?.xkhId || course?.xkh_id || '').trim();
    const key = courseId || ((courseNum || fzId) ? `${courseNum}\u001f${fzId}` : `course-${index}`);
    merged.set(key, merged.has(key) ? { ...merged.get(key), ...course } : course);
  });
  return [...merged.values()];
}

async function loadCourses({ knownUserInfo } = {}) {
  // 立即中止所有进行中的资源/回放请求
  abortAllCoursewareReplayFetches();
  const courseLoadVersion = bumpPlatformLoadVersion('ve');
  window.courseListLoadVersion = courseLoadVersion;
  window.homeworkNoteAttachmentCacheByKey = {};
  window.homeworkAttachmentItemsById = {};
  window.homeworkAttachmentItemsByCourseId = {};

  if (courseLoadingStatus) courseLoadingStatus.style.display = 'none';
  try {
    if (!isPlatformEnabled('ve')) {
      window.currentVeCourseList = [];
      window.platformLoadedOnce.ve = false;
      if (courseLoadVersion !== window.courseListLoadVersion) return;
      renderCourseList([]);
      rematchExternalByVeCourses();
      rerenderAllHomeworkAreas();
      renderEnabledExternalStandaloneCourses();
      return;
    }

    setPlatformLoginState('ve', 'checking');
    const xqCode = await ensureCurrentXqCode();
    const directBaseCoursesPromise = globalThis.BjtuAccountLogin.fetchCourses(xqCode)
        .then((courses) => ({ courses, error: null }), (error) => ({ courses: [], error }));
      const userInfo = knownUserInfo === undefined ? await fetchCurrentVeUserInfoOnce() : knownUserInfo;
      if (!isPlatformEnabled('ve') || courseLoadVersion !== window.courseListLoadVersion) return;
      if (!userInfo) {
        const baseResult = await directBaseCoursesPromise;
        if (baseResult.error) throw baseResult.error;
        throw Object.assign(new Error('未获取到当前账号信息，无法确定课程范围'), { loginRequired: true });
      }
      const teacherAccount = isVeTeacherUserInfo(userInfo);
      window.isTeacherAccount = teacherAccount;
      if (userInfo) {
        setPlatformLoginState('ve', 'online');
        setPlatformContentLoadProgress('ve', teacherAccount ? 0 : 1, 2);
      }
      const teacherCoursesPromise = teacherAccount
        ? globalThis.BjtuAccountLogin.fetchCourses(xqCode, { boy: '2' })
        : Promise.resolve([]);
      const [baseResult, teacherCourses] = await Promise.all([directBaseCoursesPromise, teacherCoursesPromise]);
      if (baseResult.error) throw baseResult.error;
      const list = mergeVeCourseLists(baseResult.courses, teacherCourses);
      const directProgressGroups = {
        baseCourseIds: baseResult.courses.map((course) => globalThis.BjtuVeHomeworkCore.getCourseId(course)).filter(Boolean),
        teacherCourseIds: teacherCourses.map((course) => globalThis.BjtuVeHomeworkCore.getCourseId(course)).filter(Boolean),
        teacherSkipped: !teacherAccount
      };
    if (!isPlatformEnabled('ve') || courseLoadVersion !== window.courseListLoadVersion) return;
    // Loading through an existing website session does not necessarily run the
    // login UI's account synchronization. Bind the cache to the verified user,
    // not to a stale/empty account field left by that UI.
    const account = String(userInfo.loginName || userInfo.userId || '').trim();
    window.currentAccountLoginName = account;
    const accountWasStored = !!await globalThis.BjtuAccountStore.get(account);
    if (!isPlatformEnabled('ve') || courseLoadVersion !== window.courseListLoadVersion) return;
    window.currentVeCourseList = Array.isArray(list) ? list : [];
    window.veDisabledCourseListCache = window.currentVeCourseList.slice();
    window.platformLoadedOnce.ve = true;
    setPlatformLoginState('ve', 'online');
    const cacheSource = window.veCacheCourseSource = {
      version:courseLoadVersion,
      account,
      accountWasStored,
      homeworkCourseIds:new Set(),
      homeworkListFailures:new Set()
    };
    rematchExternalByVeCourses();
    renderCourseList(list, { progressGroups: directProgressGroups });
    rerenderAllHomeworkAreas();
    renderEnabledExternalStandaloneCourses();
    window.veHomeworkLoadPromise = window.veHomeworkLoadPromise.then(async (homeworkResults) => {
      if (window.veCacheCourseSource === cacheSource && courseLoadVersion === window.courseListLoadVersion) {
        if (homeworkResults.every(result => result.status === 'fulfilled' && result.value === true)) {
          markFullscreenCourseCacheComplete('ve');
        }
        // Keep persistence in the load promise. Closing the page after the
        // completed load must not discard a still-debounced save.
        await saveFullscreenCourseCache();
      }
      return homeworkResults;
    });
  } catch (e) {
    if (courseLoadVersion !== window.courseListLoadVersion) return;
    const errMsg = String(e?.message || '');
    const likelyLoginInvalid = e?.loginRequired || errMsg === 'LOGIN_REQUIRED' || /Failed to fetch/i.test(errMsg);
    const interactiveLogin = likelyLoginInvalid && window.platformInteractiveLoginPending?.ve
      && !!String(usernameInput?.value || '').trim();
    if (interactiveLogin) {
      setPlatformLoginState('ve', 'checking');
      void doLoginFlow().then((result) => {
        if (!result?.ok && window.platformInteractiveLoginPending?.ve && isPlatformEnabled('ve')) {
          window.platformInteractiveLoginPending.ve = false;
          setPlatformLoginState('ve', 'offline');
        }
      }).catch(() => {
        if (!window.platformInteractiveLoginPending?.ve || !isPlatformEnabled('ve')) return;
        window.platformInteractiveLoginPending.ve = false;
        setPlatformLoginState('ve', 'offline');
      });
    } else {
      window.platformInteractiveLoginPending.ve = false;
      setPlatformLoginState('ve', 'offline');
    }
    if (likelyLoginInvalid) {
      isLoginSessionValid = false;
      if (!interactiveLogin && usernameInput.value.trim()) {
        handleLoginRequired(() => {
          loadCourses();
        }, null, '请输入账号登录');
      }
    } else {
      showToast('课程加载失败：' + errMsg, 'error');
    }
    renderCourseList([]);
    rematchExternalByVeCourses();
    rerenderAllHomeworkAreas();
    renderEnabledExternalStandaloneCourses();
  } finally {
    if (courseLoadVersion === window.courseListLoadVersion && courseLoadingStatus) courseLoadingStatus.style.display = 'none';
  }
}

function bindCourseCardActionButtons(root = courseListDiv) {
  if (!(root instanceof HTMLElement)) return;
  const cards = root.classList.contains('file-item')
    ? [root]
    : Array.from(root.querySelectorAll('.file-item'));
  cards.forEach((card) => {
    if (!(card instanceof HTMLElement)) return;
    let courseId = String(card.dataset.courseId || '').trim();
    if (!courseId) {
      const id = String(card.id || '').trim();
      courseId = id.startsWith('course-') ? id.slice('course-'.length) : '';
    }
    if (!courseId) return;

    const meta = card.querySelector('.ve-course-num-wrap');
    const courseNumRaw = String(
      card.querySelector('button[data-action="courseware"]')?.dataset?.courseNum ||
      card.querySelector('button[data-action="videos"]')?.dataset?.courseNum ||
      meta?.dataset?.courseNum ||
      courseId
    ).trim();
    const fzId = String(
      card.querySelector('button[data-action="courseware"]')?.dataset?.fzId ||
      card.querySelector('button[data-action="videos"]')?.dataset?.fzId ||
      meta?.dataset?.fzId ||
      ''
    ).trim();

    const btnCourseware = card.querySelector('button[data-action="courseware"]');
    if (btnCourseware instanceof HTMLElement && btnCourseware.__courseActionBound !== true) {
      btnCourseware.dataset.courseNum = courseNumRaw;
      btnCourseware.dataset.fzId = fzId;
      btnCourseware.__courseActionBound = true;
      btnCourseware.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleCoursewareFromCache(btnCourseware, courseId, courseNumRaw, fzId);
      });
    }

    const btnVideos = card.querySelector('button[data-action="videos"]');
    if (btnVideos instanceof HTMLElement && btnVideos.__courseActionBound !== true) {
      btnVideos.dataset.courseNum = courseNumRaw;
      btnVideos.dataset.fzId = fzId;
      btnVideos.__courseActionBound = true;
      btnVideos.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleReplayFromCache(btnVideos, courseId);
      });
    }

    const btnAssessment = card.querySelector('button[data-action="assessment"]');
    if (btnAssessment instanceof HTMLButtonElement && btnAssessment.__courseActionBound !== true) {
      const assessmentUrl = getCourseAssessmentWorkbookUrl(courseId);
      if (assessmentUrl) btnAssessment.dataset.qrUrl = assessmentUrl;
      btnAssessment.disabled = browserPackageDownloads.has(assessmentUrl);
      btnAssessment.__courseActionBound = true;
      btnAssessment.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        downloadCourseAssessmentWorkbook(courseId, btnAssessment);
      });
    }

    const btnArchive = card.querySelector('button[data-action="archive"]');
    if (btnArchive instanceof HTMLButtonElement && btnArchive.__courseActionBound !== true) {
      btnArchive.__courseActionBound = true;
      btnArchive.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleCourseArchive(btnArchive, courseId);
      });
    }
    if (btnArchive instanceof HTMLButtonElement) {
      updateArchiveButtonVisibility(courseId);
    }
  });
}

function autoLoadCourseResourcesForCard(card) {
  if (!isAutoLoadCourseResourcesEnabled()) return;
  if (!(card instanceof HTMLElement)) return;
  let courseId = String(card.dataset.courseId || '').trim();
  if (!courseId) {
    const id = String(card.id || '').trim();
    courseId = id.startsWith('course-') ? id.slice('course-'.length) : '';
  }
  if (!courseId || /^(ykt|mrjzy|jlgj|mooc)-/.test(courseId)) return;

  const meta = card.querySelector('.ve-course-num-wrap');
  const btnCourseware = card.querySelector('button[data-action="courseware"]');
  const btnVideos = card.querySelector('button[data-action="videos"]');
  const btnArchive = card.querySelector('button[data-action="archive"]');
  const courseNumRaw = String(btnCourseware?.dataset?.courseNum || btnVideos?.dataset?.courseNum || meta?.dataset?.courseNum || courseId).trim();
  const fzId = String(btnCourseware?.dataset?.fzId || btnVideos?.dataset?.fzId || meta?.dataset?.fzId || '').trim();
  const xqCode = String(btnVideos?.dataset?.xqCode || getCurrentXqCode() || '').trim();

  if (btnCourseware instanceof HTMLElement && !window.coursewareCacheByCourseId?.[courseId]?.loaded) {
    autoLoadCourseware(btnCourseware, courseId, courseNumRaw, fzId).catch(() => {});
  }
  if (btnVideos instanceof HTMLElement && !window.videoReplayCacheByCourseId?.[courseId]?.loaded) {
    autoLoadVideoLinks(btnVideos, courseId, courseNumRaw, fzId, xqCode).catch(() => {});
  }
  if (window.isTeacherAccount && btnArchive instanceof HTMLButtonElement && !window.archiveCacheByCourseId?.[courseId]?.loaded) {
    toggleCourseArchive(btnArchive, courseId, { render: false }).catch(() => {});
  }
}

function autoLoadCourseResourcesForRenderedCourses() {
  if (!isAutoLoadCourseResourcesEnabled() || !courseListDiv) return;
  courseListDiv.querySelectorAll('.file-item[id^="course-"]').forEach((card) => {
    autoLoadCourseResourcesForCard(card);
  });
}

function renderCourseList(courses, options = {}) {
  return preserveCoursePlatformScroll(() => renderVeCourseList(courses, options));
}

function renderVeCourseList(courses, {
  cachedOnly = false,
  append = false,
  deferExternal = false,
  orderOffset = 0,
  progressGroups = null
} = {}) {
  const preserveOtherPlatforms = document.body.classList.contains('course-helper-focus')
    && document.body.classList.contains('course-platform-independent-scroll')
    && courseListDiv.classList.contains('platform-split-grid');
  if (!append) {
    if (preserveOtherPlatforms) {
      courseListDiv.querySelectorAll('.file-item[data-course-rankable="1"]').forEach((card) => {
        if (getCourseCardPlatform(card) === 've') card.remove();
      });
    } else courseListDiv.innerHTML = '';
  }
  if (preserveOtherPlatforms) deferExternal = true;
  const homeworkLoadPromises = [];
  const allowNetworkLoad = !cachedOnly;
  const progressVersion = window.courseListLoadVersion;
  const progressCourseIds = allowNetworkLoad && Array.isArray(courses)
    ? courses.map((course) => String(course?.id || course?.cId || course?.courseId || course?.course_id || '')).filter(Boolean)
    : [];
  const progressByCourse = new Map(progressCourseIds.map((courseId) => [courseId, [null, null, null]]));
  const courseProgress = (courseId) => {
    const typeStates = progressByCourse.get(String(courseId || '')) || [];
    return typeStates.reduce((typeSum, state) => {
      if (!state) return typeSum;
      return typeSum + (state.total ? Math.min(state.completed / state.total, 1) : 1);
    }, 0) / 3;
  };
  const groupProgress = (courseIds) => {
    const ids = [...new Set((Array.isArray(courseIds) ? courseIds : []).map(String).filter(Boolean))];
    if (!ids.length) return 1;
    return ids.reduce((sum, courseId) => sum + courseProgress(courseId), 0) / ids.length;
  };
  const updateHomeworkLoadProgress = () => {
    if (progressVersion !== window.courseListLoadVersion) return;
    if (!progressCourseIds.length) {
      setPlatformContentLoadProgress('ve', 0, 0);
      return;
    }
    if (progressGroups) {
      const baseProgress = groupProgress(progressGroups.baseCourseIds);
      const teacherProgress = progressGroups.teacherSkipped
        ? 1
        : groupProgress(progressGroups.teacherCourseIds);
      setPlatformContentLoadProgress('ve', baseProgress + teacherProgress, 2);
      return;
    }
    const completed = progressCourseIds.reduce((courseSum, courseId) => {
      return courseSum + courseProgress(courseId);
    }, 0);
    setPlatformContentLoadProgress('ve', completed, progressCourseIds.length);
  };
  const homeworkDetailProgress = {
    defineType(courseId, subType, count) {
      const states = progressByCourse.get(String(courseId || ''));
      const type = Number(subType);
      if (!states || ![0, 1, 2].includes(type)) return;
      states[type] = { completed: 0, total: Math.max(0, Number(count) || 0) };
      updateHomeworkLoadProgress();
    },
    completeItem(courseId, subType) {
      const state = progressByCourse.get(String(courseId || ''))?.[Number(subType)];
      if (!state) return;
      state.completed = Math.min(state.total, state.completed + 1);
      updateHomeworkLoadProgress();
    },
    completeCourse(courseId) {
      const states = progressByCourse.get(String(courseId || ''));
      if (!states) return;
      for (let type = 0; type < 3; type += 1) states[type] = { completed: 0, total: 0 };
      updateHomeworkLoadProgress();
    }
  };
  if (!courses || !courses.length) {
    if (!append) setPlatformContentLoadProgress('ve', 0, 0);
    window.veHomeworkLoadPromise = Promise.resolve([]);
    if (!deferExternal) globalThis.renderEnabledExternalStandaloneCourses?.();
    updateCourseListEmptyPlaceholder();
    return;
  }
  if (!append) updateHomeworkLoadProgress();

  courses.forEach((course, courseIndex) => {
    const courseId = course.id || course.cId || course.courseId || course.course_id;
    const courseNumRaw = course.course_num || course.courseNum || course.courseNo || course.course_id || courseId;
    const courseNum = getVeCourseSeq10(course) || String(courseNumRaw || '');
    const fzId = course.fz_id || course.fzId || course.xkhId || course.xkh_id || '';
    const xqCode = course.xq_code || course.xqCode || getCurrentXqCode();
    const courseName = course.name || course.NAME || course.courseName || course.title || '未知课程';
    const teacherName = course.teacher_name || course.teacherName || '';
    const teacherLabel = String(teacherName || '').trim() || '教师';
    const coursePlatformUrl = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseId=${encodeURIComponent(courseNumRaw || '')}&cId=${encodeURIComponent(courseId || '')}&xknId=${encodeURIComponent(fzId || '')}&xkhId=${encodeURIComponent(fzId || '')}&xqCode=${encodeURIComponent(xqCode || getCurrentXqCode())}`;

    const card = globalThis.BjtuCourseCardUi.createCourseCard({
      courseId,
      order: Number(orderOffset || 0) + courseIndex,
      titleHtml: `<a href="${coursePlatformUrl}" target="_blank" rel="noopener noreferrer" style="color:#1565c0;text-decoration:none;">${escapeHtml(courseName)}</a>`,
      metaHtml: `<div style="font-size:12px;color:#666;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="ve-teacher-wrap" data-course-id="${escapeHtml(String(courseId || ''))}">
              <span class="ve-teacher-name">${escapeHtml(teacherLabel)}</span>
              <span class="ve-teacher-pop" data-course-id="${escapeHtml(String(courseId || ''))}">
                <div class="ve-course-teacher-loading">悬停加载教师列表…</div>
              </span>
            </span>
            <span class="ve-meta-sep">·</span>
            <span class="ve-course-num-wrap" data-course-id="${escapeHtml(String(courseId || ''))}" data-course-num="${escapeHtml(String(courseNumRaw || ''))}" data-fz-id="${escapeHtml(String(fzId || ''))}">
              <span class="ve-course-num-text">${escapeHtml(String(courseNum || ''))}</span>
              <span class="ve-course-teacher-pop" data-course-id="${escapeHtml(String(courseId || ''))}"><div style="font-size:12px; color:#64748b;">悬停加载同课教师…</div></span>
            </span>
            <span class="ve-meta-sep">·</span>
            <span class="ve-student-wrap" data-course-id="${escapeHtml(String(courseId || ''))}">
              <span class="ve-student-count-text">学生</span>
              <span class="ve-student-pop" data-course-id="${escapeHtml(String(courseId || ''))}"><div style="font-size:12px; color:#64748b;">悬停加载学生列表…</div></span>
            </span>
            <span class="ve-meta-sep">·</span>
            <span class="ve-notice-wrap"><span class="ve-notice-count">通知</span><span class="ve-notice-pop"></span></span>
          </div>`,
      actionsHtml: `
          <button class="btn" style="background:#1e3a8a;" data-action="courseware">资源下载</button>
          <button class="btn" style="background:#9C27B0;" data-action="videos">回放下载</button>
          <button class="btn" style="background:#0f766e; max-width:220px; white-space:normal; line-height:1.25; padding:6px 8px; display:none;" data-action="assessment" data-course-id="${escapeHtml(String(courseId || ''))}">课程考核记录表下载</button>
          <button class="btn" style="background:#0369a1; max-width:220px; white-space:normal; line-height:1.25; padding:6px 8px; display:none;" data-action="archive" data-course-id="${escapeHtml(String(courseId || ''))}">归档下载</button>
        `
    });
    courseListDiv.appendChild(card);
    bindVeHoverPopoverPositioning(card);
    bindVeCourseNotices(card, courseId);

    // bind actions
    const btnCourseware = card.querySelector('button[data-action="courseware"]');
    const btnVideos = card.querySelector('button[data-action="videos"]');
    const btnAssessment = card.querySelector('button[data-action="assessment"]');
    const btnArchive = card.querySelector('button[data-action="archive"]');
    if (btnCourseware) {
      btnCourseware.dataset.courseNum = String(courseNumRaw || '');
      btnCourseware.dataset.fzId = String(fzId || '');
      btnCourseware.__courseActionBound = true;
      btnCourseware.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleCoursewareFromCache(btnCourseware, courseId, courseNumRaw, fzId);
      });
      if (allowNetworkLoad && isAutoLoadCourseResourcesEnabled()) {
        setCoursewareButtonLoading(btnCourseware, true);
      }
    }
    if (btnVideos) {
      btnVideos.dataset.courseNum = String(courseNumRaw || '');
      btnVideos.dataset.fzId = String(fzId || '');
      btnVideos.dataset.xqCode = String(xqCode || '');
      btnVideos.__courseActionBound = true;
      btnVideos.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleReplayFromCache(btnVideos, courseId);
      });
      if (allowNetworkLoad && isAutoLoadCourseResourcesEnabled()) {
        // Show replay-loading animation immediately after card renders.
        btnVideos.disabled = true;
        btnVideos.style.opacity = '1';
        btnVideos.style.pointerEvents = 'none';
        btnVideos.classList.remove('replay-link-progress');
        btnVideos.classList.add('replay-list-loading');
        btnVideos.style.setProperty('--replay-progress', '0%');
        btnVideos.innerHTML = `回放下载 <span class="spinner" style="display:inline-block; width:10px; height:10px; margin-left:4px; border-width:2px; border-color:#9c27b0; border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;
      }
    }
    if (btnAssessment) {
      const assessmentUrl = getCourseAssessmentWorkbookUrl(courseId);
      if (assessmentUrl) btnAssessment.dataset.qrUrl = assessmentUrl;
      btnAssessment.disabled = browserPackageDownloads.has(assessmentUrl);
      btnAssessment.__courseActionBound = true;
      btnAssessment.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        downloadCourseAssessmentWorkbook(courseId, btnAssessment);
      });
      updateAssessmentButtonVisibility(courseId);
    }
    if (btnArchive) {
      btnArchive.__courseActionBound = true;
      btnArchive.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleCourseArchive(btnArchive, courseId);
      });
      updateArchiveButtonVisibility(courseId);
    }

    // Prioritize homework fetching before replay link prefetch.
    if (!deferExternal) updateCourseListEmptyPlaceholder();
    const hwPromise = allowNetworkLoad
      ? checkHomework(courseId, homeworkDetailProgress, progressVersion)
      : Promise.resolve().then(() => {
        renderHomeworkList(courseId);
        recomputeCourseHomeworkState(courseId);
        return true;
      });
    homeworkLoadPromises.push(hwPromise);
    if (allowNetworkLoad) {
      const markHomeworkFailed = () => {
        homeworkDetailProgress.completeCourse(courseId);
      };
      hwPromise.then((ok) => {
        if (ok === false) markHomeworkFailed();
      }, markHomeworkFailed);
    }
    if (btnCourseware) {
      hwPromise.finally(() => {
        // Balance the initial preloading spinner before entering actual auto-load phase.
        setCoursewareButtonLoading(btnCourseware, false);
        if (allowNetworkLoad && isAutoLoadCourseResourcesEnabled()) {
          autoLoadCourseware(btnCourseware, courseId, courseNumRaw, fzId).catch(() => {});
        }
      });
    }
    if (btnArchive) {
      hwPromise.finally(() => {
        if (window.isTeacherAccount && allowNetworkLoad && isAutoLoadCourseResourcesEnabled()) {
          toggleCourseArchive(btnArchive, courseId, { render: false }).catch(() => {});
        }
      });
    }
    if (btnVideos) {
      hwPromise.finally(() => {
        if (allowNetworkLoad && isAutoLoadCourseResourcesEnabled()) {
          autoLoadVideoLinks(btnVideos, courseId, courseNumRaw, fzId, xqCode);
        }
      });
    }
  });
  window.veHomeworkLoadPromise = Promise.allSettled(homeworkLoadPromises);
  if (!deferExternal) globalThis.renderEnabledExternalStandaloneCourses?.();

}

function getHomeworkTeacherId(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return '';
  const cached = String(window.veTeacherMetaByCourseId?.[cid]?.teacherId || '').trim();
  if (cached) return cached;
  const list = Array.isArray(window.currentVeCourseList) ? window.currentVeCourseList : [];
  const found = list.find((it) => String(it?.id || it?.cId || it?.courseId || it?.course_id || '').trim() === cid) || null;
  return String(found?.teacher_id || found?.teacherId || found?.teacherid || '').trim();
}

async function ensureHomeworkTeacherId(courseId) {
  const cid = String(courseId || '').trim();
  if (!cid) return '';
  let teacherId = getHomeworkTeacherId(cid);
  if (teacherId) return teacherId;

  const list = window.courseHomeworkData?.[cid]?.list || [];
  const homework = list.find((item) => item.teacher_id || item.teacherId);
  return String(homework?.teacher_id || homework?.teacherId || '').trim();
}

function renderHomeworkAttachments(hw, borderColor = '#ff9800', backgroundColor = '', { courseId, register = true } = {}) {
  courseId = String(courseId || '').trim();
  const key = String(hw?.__attachmentKey || '').trim();
  const courseLoading = !!window.homeworkAttachmentPendingByCourse?.[courseId];
  if (!key && !courseLoading) return '';
  const cache = window.homeworkNoteAttachmentCacheByKey?.[key] || null;
  const normalizedBorderColor = String(borderColor || '').toLowerCase();
  const isTeacherMode = !!window.isTeacherAccount;
  const softBg = backgroundColor || (isTeacherMode
    ? (normalizedBorderColor.includes('a78bfa') ? 'rgba(237,233,254,0.72)' : 'rgba(219,234,254,0.72)')
    : (normalizedBorderColor.includes('4caf50')
      ? 'rgba(232,245,233,0.72)'
      : (normalizedBorderColor.includes('ef4444') || normalizedBorderColor.includes('b91c1c') || normalizedBorderColor.includes('f44336')
        ? 'rgba(254,242,242,0.78)'
        : 'rgba(255,243,224,0.72)')));
  if (courseLoading && (!key || !cache?.loaded || cache?.loading)) {
    return `<div class="file-item homework-attachment-file homework-attachment-loading" style="padding:6px 8px;border:1px solid ${borderColor};border-radius:6px;background:${softBg};">
      <span class="spinner" aria-hidden="true" style="${globalThis.BjtuHomeworkUi.spinnerPhaseStyle()}"></span>
      <span>正在加载作业附件…</span>
    </div>`;
  }

  const list = Array.isArray(cache?.picList) ? cache.picList : [];
  if (!list.length) return '';

  const rows = list.map((it, idx) => {
    const fileNameNoExt = String(it?.fileNameNoExt || '').trim() || `附件${idx + 1}`;
    const sizeBytes = Math.max(0, Number(it?.sizeBytes || 0) || 0);
    const sizeText = formatSize(sizeBytes);
    const sizeStyle = buildHomeworkAttachmentSizeStyle(sizeBytes);
    const url = String(it?.url || '').trim();
    if (!url) return '';
    const resourceId = `hwatt-${encodeURIComponent(key)}-${idx}`;
    const checked = window.resourceSpaceSelected.has(resourceId) ? 'checked' : '';
    const item = {
      id: resourceId,
      name: fileNameNoExt,
      extName: '',
      url,
      courseId,
      sizeMbRaw: sizeBytes / (1024 * 1024),
      sizeMb: sizeText
    };
    if (register) registerHomeworkAttachmentItem(courseId, item);
    return `
      <div class="file-item homework-attachment-file" data-resource-id="${escapeHtml(resourceId)}" data-homework-attachment-name="${escapeHtml(it.fileName || fileNameNoExt)}" style="padding:6px 8px; border:1px solid ${borderColor}; border-radius:6px; background:${softBg};">
        <div class="resource-row-title" style="margin-bottom:4px; cursor:pointer;">
          <input type="checkbox" data-action="resource-check" data-resource-id="${escapeHtml(resourceId)}" ${checked} style="margin:0 4px 0 0;">
          <span style="color:#111827; font-weight:700;">${escapeHtml(fileNameNoExt)}</span>
          <span class="file-size-emphasis" data-file-size-bytes="${sizeBytes}" data-file-size-color-scheme="light" style="${sizeStyle}">${escapeHtml(sizeText)}</span>
        </div>
        <div class="resource-link-row">
          <a class="resource-url" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>
          <div style="display:flex; align-items:center; gap:6px; margin-left:auto;">
            <button class="btn resource-copy-btn" data-action="resource-copy" data-resource-id="${escapeHtml(resourceId)}">复制</button>
            <button class="btn resource-download-btn" data-action="resource-download" data-resource-id="${escapeHtml(resourceId)}">下载</button>
          </div>
        </div>
        <div class="resource-download-progress" style="display:none;">
          <div class="progress-bar-container"><div class="progress-bar"></div></div>
          <div class="resource-download-meta">
            <span class="resource-dl-status"></span>
            <span class="resource-dl-size"></span>
            <span class="resource-dl-speed"></span>
            <span class="resource-dl-eta"></span>
          </div>
        </div>
      </div>
    `;
  }).filter(Boolean).join('');

  if (!rows) return '';
  return `<div style="margin-top:6px;">${rows}</div>`;
}

function getHomeworkSubmitCountValue(hw) {
  const raw = hw?.submitCount ?? hw?.submit_count ?? hw?.subCount ?? hw?.submitNum ?? hw?.submittedCount ?? '';
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function shouldShowCourseAssessmentButton(courseId) {
  if (!window.isTeacherAccount) return false;
  const list = window.courseHomeworkData?.[courseId]?.list || [];
  if (!Array.isArray(list) || !list.length) return false;
  return list.some((hw) => getHomeworkSubmitCountValue(hw) > 0);
}

function updateAssessmentButtonVisibility(courseId) {
  const btn = document.querySelector(`button[data-action="assessment"][data-course-id="${CSS.escape(String(courseId || ''))}"]`);
  if (!(btn instanceof HTMLButtonElement)) return;
  btn.style.display = shouldShowCourseAssessmentButton(courseId) ? '' : 'none';
}

function updateArchiveButtonVisibility(courseId) {
  const btn = document.querySelector(`button[data-action="archive"][data-course-id="${CSS.escape(String(courseId || ''))}"]`);
  if (!(btn instanceof HTMLButtonElement)) return;
  const cache = window.archiveCacheByCourseId?.[String(courseId || '').trim()];
  const knownEmpty = cache?.loaded && (!Array.isArray(cache.items) || !cache.items.length);
  btn.style.display = !window.isTeacherAccount || knownEmpty ? 'none' : '';
}

function getCourseAssessmentWorkbookUrl(courseId) {
  const cid = String(courseId || '').trim();
  return cid ? `${BASE_VE}back/coursePlatform/homeWork.shtml?method=exportProcessAssessmentList&cId=${encodeURIComponent(cid)}` : '';
}

async function downloadCourseAssessmentWorkbook(courseId, button) {
  const cid = String(courseId || '').trim();
  if (!cid || !window.isTeacherAccount || button.disabled) return;
  const url = getCourseAssessmentWorkbookUrl(cid);
  button.disabled = true;
  try {
    await downloadBrowserPackage(url);
  } catch (error) {
    showToast('课程考核记录表下载失败：' + String(error?.message || error), 'error', 3000);
  } finally {
    button.disabled = false;
  }
}

function getCourseArchiveDownloadUrl(courseId) {
  const cid = String(courseId || '').trim();
  return cid ? `${BASE_VE}back/materialArchiving/MaterialArchivingIndex.shtml?method=batchDownloadFiles&courseId=${encodeURIComponent(cid)}` : '';
}

function buildCourseArchiveHtml(courseId, items) {
  const cid = String(courseId || '').trim();
  const batchUrl = getCourseArchiveDownloadUrl(cid);
  const batchButton = `<button class="btn" style="background:#0369a1; padding:3px 8px; margin-left:auto; font-size:11px; line-height:1.2;" data-action="archive-batch-download" data-course-id="${escapeHtml(cid)}" data-qr-url="${escapeHtml(batchUrl)}">打包下载</button>`;
  return buildCoursewareListHtml(cid, items, batchButton);
}

async function fetchCourseArchiveItems(courseId) {
  const cid = String(courseId || '').trim();
  const url = `${BASE_VE}back/materialArchiving/MaterialArchivingIndex.shtml?method=queryMaterialArchivingByCourseId&course_id=${encodeURIComponent(cid)}`;
  const { text, res } = await fetchText(url, {
    method: 'POST',
    headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
    signal: window.globalVeAbortController?.signal
  });
  if (isLikelyLoginPageHtml(text, res?.url)) return { loginRequired: true, items: [] };
  const data = parseVeJson(text);
  if (String(data?.STATUS ?? '') === '3') {
    const message = String(data?.message ?? '');
    if (message) showToast(message, 'error', 3000);
    return { loginRequired: false, accessDenied: true, message, items: [] };
  }
  const rawItems = Array.isArray(data?.result?.[0]?.resList) ? data.result[0].resList : [];
  const items = rawItems.map((raw, index) => ({
    id: `archive-${cid}-${String(raw?.id ?? index)}`,
    sourceId: raw?.id,
    courseId: cid,
    name: String(raw?.name || `归档资源-${index + 1}`).trim(),
    rpName: String(raw?.name || '').trim(),
    extName: String(raw?.res_ext_name || '').trim(),
    rpId: String(raw?.uuid || '').trim(),
    examineStatus: raw?.examine_status,
    resNo: raw?.res_no,
    url: ''
  }));

  return { loginRequired: false, items };
}

async function startCourseArchiveLinkFetch(btn, courseId) {
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  const cid = String(courseId || '').trim();
  const cache = window.archiveCacheByCourseId?.[cid];
  const linkItems = Array.isArray(cache?.items) ? cache.items.filter((item) => item.rpId && !item.url) : [];
  if (!(btn instanceof HTMLButtonElement) || !card || !resultArea || !cache || !linkItems.length || cache.linksFetching) return;

  cache.linksFetching = true;
  btn.disabled = false;
  btn.style.pointerEvents = 'auto';
  btn.classList.remove('archive-list-loading');
  btn.classList.add('archive-link-progress');
  btn.style.setProperty('--archive-progress', '0%');
  btn.innerHTML = `收起 <span class="spinner" style="display:inline-block;width:10px;height:10px;margin-left:4px;border-width:2px;border-color:#0369a1;border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;

  let completed = 0;
  let loginRequired = false;
  await Promise.all(linkItems.map(async (item) => {
    if (loginRequired) return;
    const result = await fetchCoursewareRpUrl(item.rpId);
    if (result?.loginExpired) loginRequired = true;
    else item.url = String(result?.url || '').trim();
    completed += 1;
    btn.style.setProperty('--archive-progress', `${Math.round((completed / linkItems.length) * 100)}%`);
  }));

  cache.linksFetching = false;
  btn.disabled = false;
  btn.classList.remove('archive-link-progress');
  btn.style.removeProperty('--archive-progress');
  if (loginRequired) {
    cache.linksFetched = false;
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
    await restartVePlatformForLoginExpired('归档资源链接登录已失效，正在重启智慧课程平台…');
    return;
  }

  cache.linksFetched = true;
  cache.html = buildCourseArchiveHtml(cid, cache.items);
  syncArchiveItemsIndex(cid, cache.items);
  if (String(card.dataset.resultView || '').trim() === 'archive') resultArea.innerHTML = cache.html;
  syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
}

async function toggleCourseArchive(btn, courseId, { render = true } = {}) {
  if (!window.isTeacherAccount) return;
  const card = btn?.closest('.file-item');
  const resultArea = card?.querySelector('.result-area');
  const cid = String(courseId || '').trim();
  if (!(btn instanceof HTMLButtonElement) || !card || !resultArea || !cid) return;
  const activeView = String(card.dataset.resultView || '').trim();
  const replayCache = window.videoReplayCacheByCourseId?.[cid];
  const replayShadowArea = card.querySelector(`.replay-shadow-area[data-course-id="${cid}"]`);
  const preservePendingReplayDom = () => {
    if (activeView !== 'replay' || !replayCache?.linksFetching) return;
    if (!(replayShadowArea instanceof HTMLElement) || replayShadowArea.firstChild || !resultArea.firstChild) return;
    const fragment = document.createDocumentFragment();
    while (resultArea.firstChild) fragment.appendChild(resultArea.firstChild);
    replayShadowArea.appendChild(fragment);
  };
  if (render && activeView === 'archive' && isResultAreaOpen(resultArea)) {
    resultArea.dataset.closingView = 'archive';
    toggleResultAreaAnimated(resultArea, false);
    card.dataset.resultView = '';
    syncCourseActionButtonText(card, '');
    return;
  }
  if (render && resumeResultAreaCollapse(resultArea, 'archive')) {
    card.dataset.resultView = 'archive';
    syncCourseActionButtonText(card, 'archive');
    return;
  }

  const cache = window.archiveCacheByCourseId[cid];
  if (cache?.loaded) {
    if (!Array.isArray(cache.items) || !cache.items.length) {
      btn.style.display = 'none';
      return;
    }
    if (!render) return;
    prepareResultAreaViewSwitch(resultArea);
    preservePendingReplayDom();
    syncArchiveItemsIndex(cid, cache.items || []);
    resultArea.innerHTML = cache.html;
    card.dataset.resultView = 'archive';
    toggleResultAreaAnimated(resultArea, true);
    syncCourseActionButtonText(card, 'archive');
    startCourseArchiveLinkFetch(btn, cid).catch(() => {});
    return;
  }
  if (cache?.loading) return;

  window.archiveCacheByCourseId[cid] = { loading: true, loaded: false, items: [], html: '' };
  btn.disabled = true;
  btn.classList.add('archive-list-loading');
  btn.innerHTML = `归档下载 <span class="spinner" style="display:inline-block;width:10px;height:10px;margin-left:4px;border-width:2px;border-color:#0369a1;border-top-color:transparent;${spinnerPhaseDelayStyle()}"></span>`;
  try {
    const payload = await fetchCourseArchiveItems(cid);
    if (payload.loginRequired) {
      delete window.archiveCacheByCourseId[cid];
      await restartVePlatformForLoginExpired('归档资源登录已失效，正在重启智慧课程平台…');
      return;
    }
    if (!payload.items.length) {
      window.archiveCacheByCourseId[cid] = { loading: false, loaded: true, items: [], html: '' };
      syncArchiveItemsIndex(cid, []);
      btn.style.display = 'none';
      return;
    }
    const html = buildCourseArchiveHtml(cid, payload.items);
    window.archiveCacheByCourseId[cid] = { loading: false, loaded: true, items: payload.items, html };
    syncArchiveItemsIndex(cid, payload.items);
    if (render) {
      prepareResultAreaViewSwitch(resultArea);
      preservePendingReplayDom();
      resultArea.innerHTML = html;
      card.dataset.resultView = 'archive';
      toggleResultAreaAnimated(resultArea, true);
      await startCourseArchiveLinkFetch(btn, cid);
    }
  } catch (error) {
    delete window.archiveCacheByCourseId[cid];
    showToast('归档列表加载失败：' + String(error?.message || error), 'error', 3000);
  } finally {
    btn.disabled = false;
    btn.classList.remove('archive-list-loading');
    btn.classList.remove('archive-link-progress');
    btn.style.removeProperty('--archive-progress');
    syncCourseActionButtonText(card, String(card.dataset.resultView || '').trim());
  }
}

async function downloadCourseArchive(courseId, button) {
  const cid = String(courseId || '').trim();
  if (!cid || button.disabled) return;
  const url = getCourseArchiveDownloadUrl(cid);
  button.disabled = true;
  try {
    await downloadBrowserPackage(url);
  } catch (error) {
    showToast('打包下载失败：' + String(error?.message || error), 'error', 3000);
  } finally {
    button.disabled = false;
  }
}

async function prefetchHomeworkAttachments(courseId, list, onItemComplete, { signal, isCurrent = () => true } = {}) {
  const items = Array.isArray(list) ? list : [];
  if (!items.length) {
    if (isCurrent()) window.homeworkAttachmentPendingByCourse[courseId] = false;
    return;
  }

  if (!isCurrent()) return;
  window.homeworkAttachmentPendingByCourse[courseId] = true;
  renderHomeworkList(courseId);
  let itemLoadingStarted = false;
  let complete = true;
  const markItemComplete = (homework) => {
    if (isCurrent()) onItemComplete?.(homework);
  };
  try {
    const teacherId = await ensureHomeworkTeacherId(courseId);
    if (!isCurrent()) return;
    itemLoadingStarted = true;

    await Promise.all(items.map(async (hw) => {
      try {
        if (!isCurrent()) return;
        const noteId = String(hw?.id ?? hw?.noteId ?? hw?.courseNoteId ?? '').trim();
        const noteCourseId = String(hw?.course_id ?? hw?.courseId ?? hw?.cId ?? courseId).trim();
        const noteTeacherId = String(hw?.teacher_id ?? hw?.teacherId ?? teacherId).trim();
        if (!noteId || !noteCourseId || !noteTeacherId) return;

        const key = buildHomeworkAttachmentKey(noteId, noteCourseId, noteTeacherId);
        hw.__attachmentKey = key;

        const cached = window.homeworkNoteAttachmentCacheByKey[key];
        if (cached?.loading || cached?.loaded) return;
        window.homeworkNoteAttachmentCacheByKey[key] = { loading: true, loaded: false, picList: [] };

        const detailUrl = `${BASE_VE}back/coursePlatform/homeWork.shtml?method=queryStudentCourseNote&id=${encodeURIComponent(noteId)}&courseId=${encodeURIComponent(noteCourseId)}&teacherId=${encodeURIComponent(noteTeacherId)}`;
        try {
          const { text } = await fetchText(detailUrl, {
            headers: { Accept: 'application/json, text/javascript, */*; q=0.01' },
            signal
          });
          if (!isCurrent()) return;
          const detailData = JSON.parse(text);
          if (!detailData || typeof detailData !== 'object') throw new Error('作业附件响应无效');
          const picListRaw = Array.isArray(detailData?.picList) ? detailData.picList : [];
          const picList = picListRaw.map((it) => {
            const fileNameRaw = String(it?.file_name || it?.name || '').trim();
            const fileNameNoExt = stripFileExtension(fileNameRaw) || fileNameRaw || '附件';
            const sizeBytes = Math.max(0, Number(it?.pic_size || 0) || 0);
            const url = normalizeHomeworkAttachmentUrl(it?.url || '');
            return { fileName: fileNameRaw || fileNameNoExt, fileNameNoExt, sizeBytes, url };
          }).filter((it) => !!it.url);
          const content = typeof hw.content === 'string' && hw.content.trim() ? undefined : detailData.homeWork?.content;
          window.homeworkNoteAttachmentCacheByKey[key] = { loading: false, loaded: true, picList, content };
        } catch {
          complete = false;
          if (isCurrent()) {
            window.homeworkNoteAttachmentCacheByKey[key] = { loading: false, loaded: true, failed: true, picList: [] };
          }
        }
      } finally {
        markItemComplete(hw);
      }
    }));
    return complete;
  } finally {
    if (isCurrent()) {
      if (!itemLoadingStarted) items.forEach((homework) => markItemComplete(homework));
      window.homeworkAttachmentPendingByCourse[courseId] = false;
      renderHomeworkList(courseId);
    }
  }
}

async function checkHomework(courseId, progress, loadVersion = window.courseListLoadVersion) {
  const isCurrent = () => (
    isPlatformEnabled('ve')
    && Number(loadVersion) === Number(window.courseListLoadVersion)
  );
  const area = document.getElementById(`homework-area-${courseId}`);
  if (!area || !isCurrent()) return false;
  const typeLabels = ['作业', '课程报告', '实验'];
  window.veHomeworkPendingTypesByCourse[courseId] = [...typeLabels];
  renderHomeworkList(courseId);
  let allTypesLoaded = true;
  const cacheSource = window.veCacheCourseSource;
  const markCacheable = () => {
    if (cacheSource && cacheSource === window.veCacheCourseSource && cacheSource.version === loadVersion) {
      cacheSource.homeworkCourseIds.add(String(courseId));
      scheduleFullscreenCourseCacheSave(200);
    }
  };
  try {
    const previousList = window.courseHomeworkData?.[courseId]?.list || [];
    const list = await globalThis.BjtuVeHomeworkCore.fetchCourseHomework(courseId, {
      previousList,
      signal: window.globalVeAbortController?.signal,
      onTypeLoaded: ({ subType, typeList, list: partialList, succeeded }) => {
        if (!isCurrent()) return;
        if (succeeded) markCacheable();
        else allTypesLoaded = false;
        window.courseHomeworkData[courseId] = { list: partialList, showOverdue: !!window.courseShowOverdueById[courseId], showDone: !!window.courseShowDoneById[courseId] };
        progress?.defineType?.(courseId, subType, typeList.length);
        window.veHomeworkPendingTypesByCourse[courseId] = (window.veHomeworkPendingTypesByCourse[courseId] || [])
          .filter((label) => label !== typeLabels[Number(subType)]);
        renderHomeworkList(courseId);
      }
    });
    if (!isCurrent()) return false;
    if(cacheSource===window.veCacheCourseSource){
      if(allTypesLoaded)cacheSource?.homeworkListFailures?.delete(String(courseId));
      else cacheSource?.homeworkListFailures?.add(String(courseId));
    }
    delete window.veHomeworkPendingTypesByCourse[courseId];
    window.courseHomeworkData[courseId] = { list, showOverdue: !!window.courseShowOverdueById[courseId], showDone: !!window.courseShowDoneById[courseId] };
    renderHomeworkList(courseId);
    const attachmentPrefetchPromise = prefetchHomeworkAttachments(courseId, list, (homework) => {
      progress?.completeItem?.(courseId, Number(homework?.subType ?? homework?.sub_type));
    }, {
      signal: window.globalVeAbortController?.signal,
      isCurrent
    });
    const details = await Promise.allSettled([
      attachmentPrefetchPromise,
      prefetchCourseScores(courseId, { isCurrent, signal: window.globalVeAbortController?.signal })
    ]).finally(() => {
      if (isCurrent()) recomputeCourseHomeworkState(courseId);
    });
    return isCurrent() && allTypesLoaded && details.every(result => result.status === 'fulfilled' && result.value !== false);
  } catch (e) {
    if (!isCurrent()) return false;
    if(cacheSource===window.veCacheCourseSource)cacheSource?.homeworkListFailures?.add(String(courseId));
    delete window.veHomeworkPendingTypesByCourse[courseId];
    if (e?.loginRequired || String(e?.message || '') === 'LOGIN_REQUIRED') {
      await restartVePlatformForLoginExpired('作业列表登录已失效，正在重启智慧课程平台…');
      return false;
    }
    console.error(`[VE] fetch error for ${courseId}: ${e.message}`);
    renderHomeworkList(courseId);
    return false;
  }
}

function getHomeworkPublishScoreId(hw) {
  return String(hw?.id ?? hw?.noteId ?? hw?.courseNoteId ?? hw?.snId ?? hw?.noteSnId ?? hw?.upId ?? '').trim();
}

function isHomeworkScoreUnpublished(hw) {
  const upId = hw.id ?? hw.upId ?? hw.upid ?? hw.UPID ?? hw.up_id ?? '';
  const snId = hw.snId ?? hw.snid ?? hw.SNID ?? hw.noteSnId ?? hw.note_sn_id ?? '';
  const scores = [window.homeworkScoreCacheByKey[buildHomeworkScoreKey(upId, snId)],
    hw.lastScore, hw.last_score, hw.oldScore, hw.old_score, hw.finalScore, hw.final_score];
  if (scores.some((score) => {
    const value = String(score ?? '').trim();
    return value === '未批改' || (value !== '' && Number.isFinite(Number(value)));
  })) return false;
  const text = `${String(hw?.lastScore ?? hw?.last_score ?? '')} ${String(hw?.scoreStatus ?? hw?.score_status ?? '')}`;
  return /暂未公布/.test(text);
}

function getUnpublishedDoneScoreHomeworkIds(courseId) {
  if (window.isTeacherAccount) return [];
  const list = window.courseHomeworkData?.[courseId]?.list || [];
  if (!Array.isArray(list) || !list.length) return [];
  const seen = new Set();
  const ids = [];
  list.forEach((hw) => {
    if (!isNativeHomeworkDone(hw)) return;
    if (!isHomeworkScoreUnpublished(hw)) return;
    const id = getHomeworkPublishScoreId(hw);
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

function renderForcePublishScoreButton(courseId) {
  const state = window.homeworkScoreForcePublishStateByCourse?.[courseId] || {};
  const ids = state.running && Array.isArray(state.ids) ? state.ids : getUnpublishedDoneScoreHomeworkIds(courseId);
  if (!ids.length) return '';
  const running = !!state.running;
  const progress = Math.max(0, Math.min(100, Number(state.progress || 0) || 0));
  return `<div class="force-score-publish-row" data-course-id="${escapeHtml(String(courseId))}"><button class="btn force-score-publish-btn ${running ? 'force-score-publish-progress' : ''}" data-action="force-publish-scores" data-course-id="${escapeHtml(String(courseId))}" ${running ? 'disabled' : ''} style="--force-score-progress:${progress}%;">强制公布获取成绩，随后立即取消公布</button></div>`;
}

function updateForcePublishScoreButtonState(courseId) {
  const btn = courseListDiv?.querySelector?.(`button[data-action="force-publish-scores"][data-course-id="${CSS.escape(String(courseId || ''))}"]`);
  if (!(btn instanceof HTMLButtonElement)) return;
  const state = window.homeworkScoreForcePublishStateByCourse?.[courseId] || {};
  const running = !!state.running;
  const progress = Math.max(0, Math.min(100, Number(state.progress || 0) || 0));
  btn.disabled = running;
  btn.classList.toggle('force-score-publish-progress', running);
  btn.style.setProperty('--force-score-progress', `${progress}%`);
}

async function setHomeworkScoreDisplayStatus(homeworkId, isOpen, signal = null) {
  const id = String(homeworkId || '').trim();
  if (!id) return;
  const url = `${BASE_VE}back/rp/common/courseTeachTask.shtml?method=updateWorkScoreDisplyStatus&id=${encodeURIComponent(id)}&isOpen=${encodeURIComponent(String(isOpen))}`;
  const { text, res } = await fetchText(url, {
    headers: { Accept: 'application/json, text/javascript, */*; q=0.01' },
    signal
  });
  if (isLikelyLoginPageHtml(text, res?.url)) throw new Error('LOGIN_REQUIRED');
}

async function forcePublishScoresThenRestore(courseId, btn = null) {
  const cid = String(courseId || '').trim();
  if (!cid || window.isTeacherAccount) return;
  const previousIds = window.homeworkScoreForcePublishStateByCourse?.[cid]?.ids || [];
  const ids = getUnpublishedDoneScoreHomeworkIds(cid);
  const targetIds = ids.length ? ids : (Array.isArray(previousIds) ? previousIds : []);
  if (!targetIds.length) {
    showToast('没有暂未公布成绩的已交作业', 'warning', 1600);
    return;
  }
  const state = { running: true, progress: 0, ids: targetIds };
  window.homeworkScoreForcePublishStateByCourse[cid] = state;
  updateForcePublishScoreButtonState(cid);
  if (btn instanceof HTMLButtonElement) btn.disabled = true;

  const totalSteps = targetIds.length * 2 + 1;
  let doneSteps = 0;
  const openedIds = [];
  const closedIds = new Set();
  const tick = () => {
    doneSteps += 1;
    state.progress = Math.min(100, (doneSteps / totalSteps) * 100);
    updateForcePublishScoreButtonState(cid);
  };

  try {
    for (const id of targetIds) {
      await setHomeworkScoreDisplayStatus(id, 1, window.globalVeAbortController?.signal || null);
      openedIds.push(id);
      tick();
    }
    const refreshed = await checkHomework(cid);
    if (refreshed === false) return;
    tick();
    for (const id of targetIds) {
      await setHomeworkScoreDisplayStatus(id, 2, window.globalVeAbortController?.signal || null);
      closedIds.add(id);
      tick();
    }
    state.progress = 100;
    showToast('已获取暂未公布作业成绩，并取消公布', 'success', 2200);
  } catch (error) {
    if (String(error?.message || error) === 'LOGIN_REQUIRED') {
      await restartVePlatformForLoginExpired('获取作业成绩时登录已失效，正在重启智慧课程平台…');
    } else {
      showToast('强制公布获取成绩失败：' + String(error?.message || error), 'error', 3200);
    }
  } finally {
    const leftOpenIds = openedIds.filter((id) => !closedIds.has(id));
    if (leftOpenIds.length) {
      await Promise.allSettled(leftOpenIds.map((id) => setHomeworkScoreDisplayStatus(id, 2, window.globalVeAbortController?.signal || null)));
    }
    state.running = false;
    state.progress = 100;
    updateForcePublishScoreButtonState(cid);
  }
}

async function fetchHomeworkScore(upId, snId, signal) {
  if (!upId || !snId) return null;
  const url = `${BASE_VE}back/course/courseWorkInfo.shtml?method=piGaiDiv&upId=${encodeURIComponent(upId)}&id=${encodeURIComponent(snId)}&uLevel=2`;
  const { text, res } = await fetchText(url, {
    signal,
    headers: {
      Accept: 'text/html, */*; q=0.8',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${BASE_VE}back/course/courseWorkInfo.shtml`
    }
  });

  // login invalid / redirected html (avoid false positives)
  if (isLikelyLoginPageHtml(text, res?.url) || (res && res.redirected && String(res.url || '').includes('/ve/s.shtml'))) {
    throw new Error('LOGIN_REQUIRED');
  }

  // 只读取字段，在无浏览上下文的惰性文档中解析，避免编译内联事件。
  const doc = globalThis.BjtuInertHtml.parseFragment(text);
  return {
    score: doc.querySelector('input#oldScore, input[name="oldScore"]')?.value ?? null,
    comment: doc.querySelector('textarea#pigaiContent')?.value || ''
  };
}

async function prefetchCourseScores(courseId, { isCurrent = () => true, signal } = {}) {
  if (window.isTeacherAccount || !isCurrent()) return;
  if (window.homeworkScorePendingByCourse[courseId]) return;
  const nativeList = window.courseHomeworkData[courseId]?.list || [];
  const tasks = [];
  nativeList.forEach((hw) => {
    const isDone = isNativeHomeworkDone(hw);
    if (!isDone) return;
    const upId = hw.id ?? hw.upId ?? hw.upid ?? hw.UPID ?? hw.up_id ?? '';
    const snId = hw.snId ?? hw.snid ?? hw.SNID ?? hw.noteSnId ?? hw.note_sn_id ?? '';
    if (!upId || !snId) return;

    const key = buildHomeworkScoreKey(upId, snId);
    if (hw.pigaiContent !== undefined && window.homeworkScoreCacheByKey[key] !== undefined) return;
    tasks.push({ key, upId, snId, hw });
  });

  if (!tasks.length) return;

  window.homeworkScorePendingByCourse[courseId] = true;
  const results = await Promise.allSettled(
    tasks.map(async (t) => {
      const review = await fetchHomeworkScore(t.upId, t.snId, signal);
      return { key: t.key, hw: t.hw, ...review };
    })
  );
  window.homeworkScorePendingByCourse[courseId] = false;
  if (!isCurrent()) return;

  let hasLoginRequired = false;
  results.forEach((result) => {
    if (result.status === 'rejected') {
      const err = result.reason;
      if (String(err && err.message) === 'LOGIN_REQUIRED') {
        hasLoginRequired = true;
      }
      return;
    }
    const { key, hw, score, comment } = result.value;
    hw.pigaiContent = comment;
    if (score === null || score === undefined || score === '') {
      const obtainedScore = String(hw.lastScore ?? hw.oldScore ?? hw.old_score ?? hw.finalScore ?? hw.final_score ?? '').trim();
      window.homeworkScoreCacheByKey[key] = obtainedScore && !/暂未公布/.test(obtainedScore) ? obtainedScore : '未批改';
    } else {
      window.homeworkScoreCacheByKey[key] = String(score);
    }
  });

  if (hasLoginRequired) {
    handleLoginRequired(
      () => prefetchCourseScores(courseId, { isCurrent, signal }),
      null,
      globalThis.BjtuPlatformLoginUi.loginRequiredHtml('ve')
    );
    return false;
  }
  renderHomeworkList(courseId);
  return results.every(result => result.status === 'fulfilled');
}

// 供 qwen 模块（service worker）经 app 页面消息桥调用的平台页面级接口
async function veCoursewareItemsWithLinks(courseNum, xkhId) {
  const payload = await fetchAllCoursewareItems(String(courseNum || '').trim(), String(xkhId || '').trim());
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const resolved = await Promise.all(items.map(async (item) => {
    if (!item?.rpId) return item;
    try {
      const link = await fetchCoursewareRpUrl(String(item.rpId).trim());
      return { ...item, url: String(link?.url || '') };
    } catch {
      return item;
    }
  }));
  return { loginRequired: !!payload?.loginRequired, aborted: !!payload?.aborted, items: resolved };
}

async function veArchiveItemsWithLinks(courseId) {
  const payload = await fetchCourseArchiveItems(String(courseId || '').trim());
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const resolved = await Promise.all(items.map(async (item) => {
    if (!item?.rpId) return item;
    try {
      const link = await fetchCoursewareRpUrl(String(item.rpId).trim());
      return { ...item, url: String(link?.url || '') };
    } catch {
      return item;
    }
  }));
  return { loginRequired: !!payload?.loginRequired, items: resolved };
}

function vePageUploadedFiles(args = {}) {
  const includePrivate = args?.includePrivate === true;
  const output = [];
  const seen = new Set();
  for (const meta of Object.values(window.uploadedFileMetaById || {})) {
    const visitName = String(meta?.visitName || '').trim();
    if (!visitName || seen.has(visitName)) continue;
    seen.add(visitName);
    const fileName = String(meta?.fileName || `${String(meta?.fileNameNoExt || '')}${meta?.fileExtName ? `.${meta.fileExtName}` : ''}`).trim();
    output.push({
      fileName,
      fileSize: Math.max(0, Number(meta?.fileSize || 0) || 0),
      url: String(meta?.url || '').trim(),
      ...(includePrivate ? {
        visitName,
        fileNameNoExt: String(meta?.fileNameNoExt || '').trim(),
        fileExtName: String(meta?.fileExtName || '').trim()
      } : {})
    });
  }
  return output;
}

async function vePageAssignmentSnapshot() {
  if (typeof globalThis.isPlatformEnabled === 'function' && !globalThis.isPlatformEnabled('ve')) {
    throw Object.assign(new Error('智慧课程平台未启用，请先调用 ve.login()'), { code: 'LOGIN_REQUIRED' });
  }
  if (String(window.platformLoginState?.ve || '') !== 'online') {
    throw Object.assign(new Error('智慧课程平台未登录，请先调用 ve.login()'), { code: 'LOGIN_REQUIRED' });
  }
  if (typeof globalThis.waitForPlatformDataReady === 'function') {
    const ready = await globalThis.waitForPlatformDataReady('ve', 120000);
    if (!ready) throw Object.assign(new Error('智慧课程平台数据尚未加载完毕，请先调用 ve.login()'), { code: 'LOGIN_REQUIRED' });
  }
  const courses = Array.isArray(window.currentVeCourseList) ? window.currentVeCourseList : [];
  return {
    courses: courses.map((course) => {
      const courseId = String(course?.id || course?.cId || course?.courseId || course?.course_id || '').trim();
      return {
        course,
        homework: Array.isArray(window.courseHomeworkData?.[courseId]?.list)
          ? window.courseHomeworkData[courseId].list
          : []
      };
    })
  };
}

function batchDownloadWorksUrl(assignmentId) {
  return `http://123.121.147.7:88/ve/back/coursePlatform/homeWork.shtml?method=batchDownloadWorks&id=${encodeURIComponent(assignmentId)}`;
}

function vePackageFilename(response, fallbackFilename) {
  const disposition = String(response.headers.get('content-disposition') || '');
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded) {
    try { return decodeURIComponent(encoded[1].trim()); } catch {}
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1].trim() : fallbackFilename;
}

async function inspectBatchDownload(response) {
  if (!response.ok) throw new Error(`批量下载失败：HTTP ${response.status}`);
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('json') || (contentType.startsWith('text/') && !response.headers.get('content-disposition'))) {
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch {
      if (contentType.includes('html') || /^\s*</.test(text)) throw new Error('平台未返回作业包，请检查登录状态和课程权限');
      throw new Error(text.trim() || '批量下载失败');
    }
    const status = String(data?.STATUS ?? data?.status ?? '');
    if (status === '2') throw new Error(data?.message || '没有要下载的文件');
    if (status === '1') throw new Error(data?.message || '您不是该课程的教师或助教，无法下载作业');
    throw new Error(data?.message || '批量下载失败');
  }
}

function waitForBrowserDownload(downloadId, progress) {
  return new Promise((resolve, reject) => {
    let settled = false, reading = false;
    const finish = (error, item) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      chrome.downloads.onChanged.removeListener(onChanged);
      if (error) reject(error); else resolve(item);
    };
    const read = async () => {
      if (settled || reading) return;
      reading = true;
      try {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (!item) return finish(new Error('无法读取下载记录'));
        if (item.state === 'complete') return finish(null, item);
        if (item.state === 'interrupted') {
          return finish(new Error(item.error === 'USER_CANCELED' ? '下载已取消' : `浏览器下载已中断：${item.error || '未知原因'}`));
        }
        const name = item.filename?.split(/[\\/]/).pop();
        progress.update(item.bytesReceived || 0,Math.max(0,item.totalBytes || 0),name ? {name} : {});
      } finally { reading = false; }
    };
    const onChanged = (delta) => {
      if (delta.id !== downloadId) return;
      if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') void read().catch(finish);
    };
    chrome.downloads.onChanged.addListener(onChanged);
    const timer = setInterval(() => void read().catch(finish),500);
    void read().catch(finish);
  });
}

async function downloadToBrowser(batchUrl, filename) {
  if (!chrome.downloads?.download) throw new Error('浏览器下载接口不可用');
  const url = globalThis.BjtuVeAddress?.replace(batchUrl) || batchUrl;
  const downloadId = await chrome.downloads.download({ url, conflictAction: 'uniquify', saveAs: false });
  const progress = globalThis.BjtuDownloadProgress.begin({
    name:filename,source:'浏览器下载作业包',cancel:() => chrome.downloads.cancel(downloadId)
  });
  let item;
  try { item = await waitForBrowserDownload(downloadId,progress); }
  finally { progress.finish(); }
  return {
    ok: true,
    destination: 'browser-downloads',
    downloadId,
    filename: item.filename || '',
    path: item.filename || '',
    bytes: Number(item.fileSize) > 0 ? Number(item.fileSize) : Number(item.bytesReceived || 0)
  };
}

async function fetchVePackage(url) {
  return fetch(globalThis.BjtuVeAddress?.replace(url) || url, {credentials:'include', cache:'no-store'});
}

function downloadVeBatchFromUi(url) {
  return trackPackageDownload(url, async (source) => {
    const response = await fetchVePackage(source);
    await inspectBatchDownload(response);
    await response.body?.cancel();
    return startBrowserPackageDownload(source);
  });
}

globalThis.BjtuVePageApi = Object.freeze({
  loginOptions:args=>globalThis.applyPlatformLoginOptions('ve',args),
  semester: async (args) => {
    const core = globalThis.BjtuVeHomeworkCore;
    if (!core?.fetchTerms || !core?.chooseTermCode) throw new Error('智慧课程平台学期接口尚未就绪');
    const terms = await core.fetchTerms();
    const current = core.chooseTermCode(terms);
    const requested = String(args?.xqCode || '').trim();
    if (requested && !terms.some((term) => String(term?.xqCode || '') === requested)) {
      throw new Error(`学期代码无效：${requested}`);
    }
    if (requested) {
      await chrome.storage.local.set({ selectedXqCode: requested });
      if (typeof globalThis.loadCurrentXqOptions === 'function') {
        await globalThis.loadCurrentXqOptions(true);
      }
      if (typeof globalThis.loadCourses === 'function') {
        await globalThis.loadCourses();
      }
      if (typeof globalThis.waitForVeLoginHomeworkResult === 'function') {
        const ready = await globalThis.waitForVeLoginHomeworkResult(115000);
        if (!ready?.ok) throw new Error(ready?.message || '切换学期后课程和作业未全部加载完成');
      }
    }
    if (requested) return { selected: requested };
    const stored = await chrome.storage.local.get('selectedXqCode');
    let selected = String(stored?.selectedXqCode || '').trim();
    if (!terms.some((term) => String(term?.xqCode || '') === selected)) selected = current;
    return {
      terms: terms.map((term) => ({
        xqCode: String(term?.xqCode || ''),
        xqName: String(term?.xqName || ''),
        beginDate: String(term?.beginDate || ''),
        endDate: String(term?.endDate || '')
      })),
      current,
      selected
    };
  },
  resourceSpaceList: async (args) => {
    const keyword = normalizeResourceSearchKeyword(String(args?.searchName || ''));
    let payload = await fetchResourceSpaceListRaw(10, keyword);
    if (payload.loginRequired) {
      throw Object.assign(new Error('智慧课程平台未登录，请先调用 ve.login()'), { code: 'LOGIN_REQUIRED' });
    }
    if (Number(payload.total) > 10) payload = await fetchResourceSpaceListRaw(payload.total, keyword);
    const items = normalizeVeResourceItems(payload.result);
    if (!items.length) {
      const user = await fetchCurrentVeUserInfoOnce().catch(() => null);
      if (user && !isVeTeacherUserInfo(user)) return { items: [], total: 0, error: '请先登录教师账号' };
    }
    return { items, total: items.length };
  },
  batchDownloadWorks: async (args) => {
    const assignmentId = String(args?.assignmentId || '').trim();
    if (!assignmentId) throw new Error('缺少 assignmentId');
    const destination = String(args?.destination || 'browser-downloads').trim();
    if (!['browser-downloads', 'extension-downloads'].includes(destination)) {
      throw new Error('destination 只能是 browser-downloads 或 extension-downloads');
    }
    const batchUrl = batchDownloadWorksUrl(assignmentId);
    const root = destination === 'extension-downloads' ? await globalThis.BjtuExtensionDownloads.writableRoot() : null;
    if (destination === 'extension-downloads' && !root) throw new Error('尚未授权扩展目录，请先授权后重试');
    const response = await fetchVePackage(batchUrl);
    await inspectBatchDownload(response);
    const filename = vePackageFilename(response,`作业包-${assignmentId}.zip`);
    if (root) return globalThis.BjtuExtensionDownloads.saveResponse(root,response,filename);
    try { await response.body?.cancel(); } catch {}
    return downloadToBrowser(batchUrl,filename);
  },
  students: (args) => fetchVeCourseStudents(String(args?.courseId || '').trim()),
  coursewareItems: (args) => veCoursewareItemsWithLinks(String(args?.courseNum || '').trim(), String(args?.xkhId || '').trim()),
  replaySchedule: (args) => fetchVeReplaySchedule(String(args?.courseId || '').trim(), { forceReload: args?.forceReload === true }),
  replayItemsWithLinks: (args) => fetchVeReplayItemsWithLinks(
    String(args?.courseId || '').trim(),
    String(args?.courseNum || '').trim(),
    String(args?.xkhId || '').trim(),
    args?.views ?? args?.type,
    { forceReload: args?.forceReload === true }
  ),
  archiveItems: (args) => veArchiveItemsWithLinks(String(args?.courseId || '').trim()),
  uploadedFiles: (args) => vePageUploadedFiles(args),
  assignmentSnapshot: () => vePageAssignmentSnapshot(),
  cachedSnapshot: () => {
    const courses = window.currentVeCourseList?.length ? window.currentVeCourseList : window.veDisabledCourseListCache || [];
    return { courses: courses.map(course => ({ course,
      homework: window.courseHomeworkData?.[globalThis.BjtuVeHomeworkCore.getCourseId(course)]?.list })),
      xqCode: typeof getCurrentXqCode === 'function' ? getCurrentXqCode() : '',
      attachmentCache: window.homeworkNoteAttachmentCacheByKey || {} };
  },
  confirmHomeworkSubmission: (args) => {
    const core = globalThis.BjtuVeHomeworkCore;
    if (!core?.requiresNonRepeatSubmissionConfirmation?.(args)) return true;
    return window.confirm(core.NON_REPEAT_SUBMISSION_CONFIRM_MESSAGE);
  },
  uploadFile: (args) => {
    const upload = globalThis.BjtuVeUploadApi?.uploadFile;
    if (typeof upload !== 'function') throw new Error('智慧课程平台上传接口尚未就绪');
    return upload(args || {});
  },
  // ve.login：支持账号参数。
  // - 平台已启用且省略账号（或指定当前账号）：不重复登录，只等待作业加载完毕。
  // - 指定非当前账号：切换到该账号，随后等待作业加载完毕。
  login: async (args) => {
    const platform = 've';
    const requestedAccount = String(args?.username || '').trim();
    const enabled = typeof globalThis.isPlatformEnabled === 'function' && globalThis.isPlatformEnabled(platform);
    let currentAccount = String(window.currentAccountLoginName || '').trim();
    if (enabled && requestedAccount) {
      const currentUser = await fetchCurrentVeUserInfoOnce();
      currentAccount = String(currentUser?.loginName || currentUser?.userId || currentAccount).trim();
    }
    if (enabled && (!requestedAccount || (currentAccount && requestedAccount === currentAccount))) {
      return waitForVeLoginHomeworkResult(args?.timeoutMs, currentAccount || requestedAccount);
    }
    const inputAccount = String(document?.getElementById?.('username-input')?.value || '').trim();
    const account = requestedAccount || currentAccount || inputAccount;
    if (!account) return Promise.resolve({
      ok: false,
      loggedIn: false,
      account: '',
      loginState: 'offline',
      reason: 'empty',
      message: '请先在 app.html 填写智慧课程平台账号'
    });
    return triggerVeLoginWithAccount(platform, account, args?.timeoutMs);
  }
});

// 填写 app 页面的 username-input 并触发完整登录流程，随后等待登录结果。
async function triggerVeLoginWithAccount(platform, account, timeoutMs) {
  if (typeof globalThis.isPlatformEnabled !== 'function' || !globalThis.isPlatformEnabled(platform)) {
    if (typeof globalThis.togglePlatformSelection === 'function') {
      try { globalThis.togglePlatformSelection(platform, { interactive: true }); } catch {}
    }
  }
  const input = document?.getElementById?.('username-input');
  if (input instanceof HTMLInputElement) {
    input.value = account;
  }
  if (typeof globalThis.doLoginFlow === 'function') {
    try {
      const result = await globalThis.doLoginFlow();
      const resultAccount = String(result?.userInfo?.loginName || '').trim();
      const accountMatched = result?.ok === true && (!resultAccount || resultAccount === account);
      const sessionLoginState = String(window?.platformLoginState?.[platform] || '');
      if (accountMatched) {
        const readyResult = await waitForVeLoginHomeworkResult(timeoutMs, account, false);
        return { ...result, ...readyResult, account, sessionLoginState };
      }
      return {
        ...result,
        ok: accountMatched,
        loggedIn: accountMatched,
        account,
        loginState: accountMatched ? 'online' : 'offline',
        sessionLoginState,
        message: accountMatched
          ? (result?.message || `账号 ${account} 登录成功`)
          : (result?.message || `账号 ${account} 未登录成功`)
      };
    } catch (error) {
      return {
        ok: false,
        loggedIn: false,
        account,
        loginState: 'offline',
        sessionLoginState: String(window?.platformLoginState?.[platform] || ''),
        reason: 'error',
        message: String(error?.message || error || '登录失败')
      };
    }
  }
  return {
    ok: false,
    loggedIn: false,
    account,
    loginState: 'offline',
    sessionLoginState: String(window?.platformLoginState?.[platform] || ''),
    reason: 'unavailable',
    message: '智慧课程平台登录流程不可用'
  };
}

async function waitForVeLoginHomeworkResult(timeoutMs, account = '', alreadyEnabled = true) {
  // Chrome 扩展消息使用 JSON 序列化，Infinity 跨上下文后会变成 null。
  // VE 登录默认不设超时；只有明确传入正的有限毫秒数时才启用超时。
  const timeout = Number(timeoutMs);
  const effectiveTimeout = timeoutMs != null && timeoutMs !== '' && Number.isFinite(timeout) && timeout > 0
    ? Math.max(1000, timeout)
    : Number.POSITIVE_INFINITY;
  const deadline = Date.now() + effectiveTimeout;
  const ready = typeof globalThis.waitForPlatformDataReady === 'function'
    ? await globalThis.waitForPlatformDataReady('ve', effectiveTimeout)
    : String(window.platformLoginState?.ve || '') === 'online';

  while (ready && Date.now() < deadline) {
    const pendingPromise = window.veHomeworkLoadPromise;
    if (pendingPromise && typeof pendingPromise.then === 'function') {
      if (Number.isFinite(deadline)) {
        const remaining = Math.max(1, deadline - Date.now());
        await Promise.race([
          Promise.resolve(pendingPromise).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, remaining))
        ]);
      } else {
        await Promise.resolve(pendingPromise).catch(() => {});
      }
    }
    const hasPendingTypes = Object.keys(window.veHomeworkPendingTypesByCourse || {}).length > 0;
    if (!hasPendingTypes && window.veHomeworkLoadPromise === pendingPromise) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const loginState = String(window.platformLoginState?.ve || 'checking');
  const homeworkReady = ready
    && loginState === 'online'
    && Object.keys(window.veHomeworkPendingTypesByCourse || {}).length === 0;
  return {
    ok: homeworkReady,
    enabled: true,
    alreadyEnabled,
    loggedIn: loginState === 'online',
    ready: homeworkReady,
    account: String(account || window.currentAccountLoginName || '').trim(),
    loginState,
    message: homeworkReady
      ? '平台已启用，作业已全部加载完毕'
      : (loginState === 'online' ? '已登录，但等待作业加载超时' : '登录失败')
  };
}

if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'PAGE_API' || message?.payload?.module !== 've') return false;
    const api = globalThis.BjtuVePageApi;
    const fn = api && typeof api[String(message.payload?.fn || '')] === 'function' ? api[String(message.payload.fn)] : null;
    if (!fn) {
      sendResponse({ ok: false, error: 'VE 页面接口不存在' });
      return true;
    }
    Promise.resolve(fn(message.payload?.args || {})).then(
      (value) => sendResponse({ ok: true, value }),
      (error) => sendResponse({
        ok: false,
        error: String(error?.message || error),
        code: String(error?.code || (error?.loginRequired ? 'LOGIN_REQUIRED' : ''))
      })
    );
    return true;
  });
}
