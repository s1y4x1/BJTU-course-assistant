/* Page-independent API data/cache operations. Never create tabs or bypass confirmation. */
(function (global) {
  'use strict';

  const cacheFields = {
    mrjzy: 'mrjzyCourseGroupsSnapshot', jlgj: 'jlgjCourseGroupsSnapshot',
    mooc: 'moocCourses', xuetangx: 'xuetangxCourses', ykt: 'yktCourseGroupsSnapshot', citel: 'citelCourses', phyvlab: 'phyvlabCourses'
  };
  const cachedMethods = {
    mrjzy: ['courseList', 'homework_of_'], jlgj: ['courseList', 'homework_of_'],
    xuetangx: ['courseList', 'homework_of_'],
    mooc: ['courseList', 'assignments', 'assignments_of_', 'teachers_of_'],
    ykt: ['courseHomework', 'assignmentSnapshot'], citel: ['courseList', 'homework_of_'],
    phyvlab: ['courseList', 'homework_of_', 'grades_of_']
  };
  const directMethods = { ve: ['students', 'resourceSpaceList', 'assignmentSnapshot', 'coursewareItems', 'archiveItems'], ykt: ['courseList'], mooc: ['status'] };
  const list = value => Array.isArray(value) ? value : [];
  const text = value => String(value ?? '');
  const failure = (message, code = 'DATA_NOT_READY') => Object.assign(new Error(message), { code });

  function veCacheLoaded(cache) {
    if (!cache || typeof cache !== 'object' || !Array.isArray(cache.currentVeCourseList)) return false;
    if (cache.currentVeCourseList.length) return true;
    // An empty list is a valid loaded snapshot only when the logged-in platform
    // finished loading (including a semester with no courses). An empty array
    // left by a reset/disabled platform must still require login.
    return cache.platformLoadedOnce?.ve === true && cache.platformLoginState?.ve === 'online';
  }

  async function veCoursesCache() {
    const stored = await chrome.storage.local.get('popupFullscreenCourseCache');
    const cache = stored.popupFullscreenCourseCache;
    // Queries read the saved snapshot's own account/semester. Editing the login
    // input or selecting another term does not invalidate data already saved.
    return veCacheLoaded(cache) ? cache : null;
  }

  async function veAssignmentCache(courseId = '') {
    const cache = await veCoursesCache();
    if (!cache) return null;
    const core = global.BjtuVeHomeworkCore;
    const courses = courseId ? cache.currentVeCourseList.filter(c => core.getCourseId(c) === courseId) : cache.currentVeCourseList;
    // A loaded snapshot with zero courses is a valid empty result, not a login
    // failure. A non-empty snapshot still requires the requested course to exist.
    if (courseId && !courses.length && cache.currentVeCourseList.length) return null;
    const entries = courses.map(course => ({ course, homework: cache.courseHomeworkData?.[core.getCourseId(course)]?.list }))
      .filter(entry => Array.isArray(entry.homework));
    if (courses.length && !entries.length) return null;
    return { courses: entries, xqCode: cache.xqSelectValue || '', attachmentCache: cache.homeworkNoteAttachmentCacheByKey || {} };
  }

  async function readCourses(module) {
    const { popupFullscreenCourseCache: cache = {} } = await chrome.storage.local.get('popupFullscreenCourseCache');
    const field = cacheFields[module];
    if (!Array.isArray(cache[field]) || (!cache[field].length && cache.platformLoadedOnce?.[module] !== true)) {
      throw failure(`没有可用的 ${module} 课程缓存，请先调用 ${module}.login({refresh:true}) 加载课程和作业`);
    }
    // This is the same persisted snapshot restored by app.html, not a fabricated
    // successful empty result when the platform has never been loaded.
    return cache[field];
  }

  async function hasCached(module, fn, args = {}) {
    if (module === 've') {
      if (fn === 'courseList') {
        const cache = await veCoursesCache();
        return !!cache && (!args?.xqCode || text(args.xqCode).trim() === cache.xqSelectValue);
      }
      if (['assignments', 'assignments_of_'].includes(fn)) return !!await veAssignmentCache(fn === 'assignments_of_' ? text(args.courseId) : '');
      return false;
    }
    if (!cacheFields[module] || (!['courseList', 'assignments', 'assignments_of_', 'teachers_of_'].includes(fn) && !cachedMethods[module]?.includes(fn))) return false;
    try { await readCourses(module); return true; } catch { return false; }
  }

  async function cacheInfo(module) {
    const stored = await chrome.storage.local.get('popupFullscreenCourseCache');
    const cache = module === 've' ? await veCoursesCache() : stored.popupFullscreenCourseCache;
    const courses = module === 've' ? cache?.currentVeCourseList : cache?.[cacheFields[module]];
    const present = Array.isArray(courses) && (courses.length > 0 || cache.platformLoadedOnce?.[module] === true);
    return { cacheUpdatedAt: present ? Number(cache[`${module}SnapshotUpdatedAt`] || cache.savedAt) || null : null,
      complete: present && cache.platformLoadedOnce?.[module] === true };
  }

  function findCourse(courses, key, getKey) {
    const course = courses.find(item => getKey(item).some(value => text(value) === text(key)));
    if (!key || !course) throw failure(`课程ID无效：${key}，请先调用 courseList 获取有效ID`, 'INVALID_ARGUMENTS');
    return course;
  }

  function moocItem(course, task) {
    const types = { video: '视频', document: '文档', discussion: '讨论', hw: '单元作业', quiz: '单元测试', exam: '考试' };
    let hash;
    if (['hw', 'quiz', 'exam'].includes(task.type)) {
      const section = { hw: 'hw', quiz: 'quiz', exam: 'examObject' }[task.type];
      hash = `#/learn/${section}?id=${task.id}`;
    } else {
      const params = new URLSearchParams({ type: text(task.contentType), id: text(task.id) });
      if (task.contentId != null) params.set('cid', text(task.contentId));
      hash = `#/learn/content?${params}`;
    }
    return {
      id: text(task.id), title: text(task.title), type: types[task.type] || text(task.type),
      chapterName: text(task.chapterName), startTime: Number(task.startTime || 0),
      contentType: task.contentType, contentId: task.contentId,
      scoreReleaseTime: Number(task.scoreReleaseTime || 0), deadline: Number(task.deadline || 0),
      status: task.done ? 'submitted' : task.overdue || Number(task.deadline) > 0 && Number(task.deadline) < Date.now() ? 'overdue' : 'pending',
      userScore: task.userScore ?? null, totalScore: task.totalScore ?? null,
      details: task.detail || null, actionUrl: text(course.url) + hash
    };
  }

  async function cached(module, fn, args) {
    const courses = await readCourses(module);
    if (module === 'citel') {
      if (fn === 'courseList') return courses.map(c => ({ courseId: c.id, name: c.name, url: c.url, taskCount: list(c.tasks).length, loadError: c.loadError }));
      const course = findCourse(courses, args.courseId, c => [c.id]);
      return { courseId: course.id, name: course.name, loadError: course.loadError, homework: list(course.tasks).map(task => {
        const status = !task.actionable ? 'resource' : !task.statusKnown ? 'unknown' : task.done ? 'submitted'
          : task.deadline && task.deadline <= Date.now() ? 'overdue' : 'pending';
        return { ...task, status, overdue: status === 'overdue', actionUrl: task.url };
      }) };
    }
    if (module === 'phyvlab') {
      const taskStatus = task => task.statusKnown === false ? 'unknown' : task.done ? 'submitted'
        : task.deadline && task.deadline <= Date.now() ? 'overdue' : 'pending';
      if (fn === 'courseList') return courses.map(c => ({
        courseId: c.id, name: c.name, url: c.url, courseCategory: c.courseCategory,
        hasProgress: !!c.hasProgress, progress: Number(c.progress || 0),
        taskCount: list(c.tasks).length, gradeTotal: c.gradeTotal || null,
        quizError: text(c.quizError), gradeError: text(c.gradeError), loadError: text(c.loadError)
      }));
      const course = findCourse(courses, args.courseId, c => [c.id]);
      if (fn === 'grades_of_') return {
        courseId: course.id, name: course.name, loadError: text(course.loadError),
        gradeError: text(course.gradeError), categories: list(course.gradeCategories),
        total: course.gradeTotal || null, items: list(course.grades)
      };
      return {
        courseId: course.id, name: course.name, url: course.url, loadError: text(course.loadError),
        quizError: text(course.quizError), gradeError: text(course.gradeError), gradeTotal: course.gradeTotal || null,
        homework: list(course.tasks).map(task => {
          const status = taskStatus(task);
          return { ...task, status, overdue: status === 'overdue', actionUrl: task.url };
        })
      };
    }
    if (module === 'ykt') {
      if (typeof isYktHomeworkDone !== 'function') throw failure('雨课堂模块未就绪', 'MODULE_UNAVAILABLE');
      const strip = value => {
        if (Array.isArray(value)) return value.map(strip);
        if (value === null || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).filter(([key]) => !['leaf_id', 'leafId'].includes(key)).map(([key, child]) => [key, strip(child)]));
      };
      const homework = course => list(course.homeworks).map(hw => {
        const item = { ...strip(hw), done: isYktHomeworkDone(hw), overdue: isYktHomeworkOverdue(hw) };
        const type = Number(hw.__actype ?? hw.actype);
        if (type === 5) item.progress = getYktExamProgress(hw)?.completed ?? null;
        if (type === 15) {
          const ratio = hw.video_progress_ratio == null ? NaN : Number(hw.video_progress_ratio);
          item.progress = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : Number(hw.video_total_done) === 1 ? 1 : 0));
          delete item.video_progress_ratio; delete item.video_total_done; delete item.video_progress_loading;
        }
        return item;
      });
      if (fn === 'courseHomework') {
        const c = findCourse(courses, args.classroomId, c => [c.classroom_id]);
        return { ok: true, loggedIn: true, ready: true, classroomId: text(c.classroom_id), homework: homework(c) };
      }
      return { courses: courses.map(c => ({ classroomId: text(c.classroom_id).trim(), courseName: text(c.course_name || c.name).trim(),
        teacher: text(c.teacher_name).trim(), homework: homework(c) })) };
    }
    if (module === 'mooc') {
      const selected = ['assignments_of_', 'teachers_of_'].includes(fn)
        ? [findCourse(courses, args.courseId, c => [c.id])] : courses;
      if (fn === 'courseList') return courses.map(c => ({
        id: text(c.id), name: text(c.name), schoolName: text(c.schoolName), url: text(c.url),
        taskCount: list(c.tasks).length, loaded: c.detailLoaded === true
      }));
      if (fn === 'teachers_of_') return list(selected[0].teachers).map(teacher => {
        let url = '';
        try { if (teacher?.href) url = new URL(text(teacher.href), 'https://www.icourse163.org/').href; } catch {}
        return { name: text(typeof teacher === 'string' ? teacher : teacher?.name).trim(), url };
      }).filter(teacher => teacher.name);
      const items = selected.slice(0, fn === 'assignments' ? 60 : selected.length).flatMap(course => list(course.tasks).map(task => {
        const item = moocItem(course, task);
        return fn === 'assignments_of_' ? item : { key: `mooc:${course.id}:${task.id}`, courseName: text(course.name), ...item };
      })).filter(item => (text(args.status || 'all').toLowerCase() === 'all' || item.status === text(args.status).trim().toLowerCase())
        && (text(args.type || 'all').trim() === 'all' || item.type === text(args.type).trim()));
      return fn === 'assignments_of_' ? items : { total: items.length, items: items.slice(0, 300) };
    }
    const login = { loaded: courses.length > 0, loginState: 'online', loggedIn: true };
    if (module === 'mrjzy') {
      if (fn === 'courseList') return { ...login, courses: courses.map(c => ({
        classNum: text(c.classNum), divClass: text(c.divClass), teacherName: text(c.teacherName), homeworkCount: list(c.homeworks).length
      })) };
      const c = findCourse(courses, args.classNum || args.courseId, c => [c.classNum, c.divClass]);
      return { ok: true, classNum: text(c.classNum), divClass: text(c.divClass), teacherName: text(c.teacherName),
        homework: list(c.homeworks).map(hw => ({ workId: hw.workId, title: hw.title, end: hw.end, workTime: hw.start,
          submit: Number(hw.submit || 0), isSubmit: Number(hw.isSubmit || 0), done: !!hw.done, details: hw.details ?? null, link: hw.link })) };
    }
    if (module === 'jlgj') {
      if (fn === 'courseList') return { ...login, enabled: true, courses: courses.map(c => ({
        groupId: text(c.groupId), name: text(c.name), teacherName: text(c.teacherName), homeworkCount: list(c.homeworks).length
      })) };
      const c = findCourse(courses, args.groupId || args.courseId, c => [c.groupId]);
      return { ok: true, groupId: text(c.groupId), name: text(c.name), teacherName: text(c.teacherName),
        homework: list(c.homeworks).map(hw => ({ threadId: hw.threadId, title: hw.title, end: hw.end,
          content: hw.content, done: !!hw.done, link: hw.link })) };
    }
    if (fn === 'courseList') return { ...login, ready: true, courses: courses.map(c => ({
      classroomId: text(c.classroomId || c.id), name: text(c.name), sign: text(c.sign || c.courseSign), courseSign: text(c.courseSign || c.sign),
      teachers: list(c.teachers), status: Number(c.status || 0), totalSchedule: Number(c.totalSchedule || 0),
      score: Number(c.score || 0), taskCount: list(c.tasks).length
    })) };
    const c = findCourse(courses, args.classroomId || args.courseId, c => [c.classroomId || c.id]);
    return { ok: true, classroomId: text(c.classroomId || c.id), name: text(c.name), teachers: list(c.teachers),
      totalSchedule: Number(c.totalSchedule || 0), score: Number(c.score || 0),
      homework: list(c.tasks).map(task => ({ id: task.id, chapterLeafId: task.chapterLeafId, title: task.title,
        typeId: Number(task.typeId || 0), typeLabel: text(task.typeLabel), startTime: task.startTime, deadline: task.deadline,
        schedule: Number(task.schedule || 0), done: !!task.done, overdue: !!task.overdue, userScore: Number(task.userScore || 0),
        totalScore: Number(task.totalScore || 0), locked: !!task.locked,
        details: Array.isArray(task.exerciseProblems) ? { problems: task.exerciseProblems } : null, action: task.action })) };
  }

  async function veJson(path, options = {}) {
    const core = global.BjtuVeHomeworkCore;
    if (!core) throw failure('智慧课程平台模块未安装或未就绪', 'MODULE_UNAVAILABLE');
    const { text, response } = await core.requestText(core.BASE_VE + path, options);
    if (core.isLoginResponse(text, response)) throw failure('智慧课程平台未登录，请先调用 ve.login()', 'LOGIN_REQUIRED');
    if (!response.ok) throw new Error(`智慧课程平台请求失败：HTTP ${response.status}`);
    return core.parseJson(text);
  }

  function resourceUrl(value) {
    const url = text(value).trim(), core = global.BjtuVeHomeworkCore;
    if (!url || /^https?:\/\//i.test(url)) return url;
    return url.startsWith('/rp/') ? 'http://123.121.147.7:8081' + url
      : url.startsWith('/') ? core.BASE + url : core.BASE_VE + url;
  }

  async function withResourceLinks(items) {
    return Promise.all(items.map(async item => {
      if (item.url || !item.rpId) return item;
      const data = await veJson('back/resourceSpace.shtml', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
        body: new URLSearchParams({ method: 'rpinfoDownloadUrl', rpId: item.rpId }).toString()
      });
      if (data.flag === false) throw failure('资源链接获取失败，请检查登录状态和资源权限', 'RESOURCE_UNAVAILABLE');
      return { ...item, url: resourceUrl(data.rpUrl || data.html) };
    }));
  }

  async function direct(module, fn, args) {
    if (module === 'mooc') {
      if (!global.BjtuMoocBackground) throw failure('中国大学MOOC模块未就绪', 'MODULE_UNAVAILABLE');
      const status = await global.BjtuMoocBackground.status();
      const { popupFullscreenCourseCache: cache = {} } = await chrome.storage.local.get('popupFullscreenCourseCache');
      return { ...status, loaded: status.loggedIn === true && cache.platformLoadedOnce?.mooc === true };
    }
    if (module === 'ykt') {
      if (await hasCached('ykt', 'courseList')) {
        const courses = await readCourses('ykt');
        return { ok: true, loggedIn: true, courses: courses.map(c => ({ classroomId: text(c.classroom_id), name: text(c.name),
          courseName: text(c.course_name || c.name), teacher: text(c.teacher_name), universityId: c.university_id || '' })) };
      }
      if (typeof fetchYktJson !== 'function') throw failure('雨课堂模块未就绪', 'MODULE_UNAVAILABLE');
      await ensureYktDirectRequestHeaders();
      const data = await fetchYktJson(YKT_COURSE_LIST_API);
      if (Number(data?.errcode) !== 0) throw failure(data?.errmsg || '雨课堂未登录，请先调用 ykt.login()', 'LOGIN_REQUIRED');
      return { ok: true, loggedIn: true, courses: list(data?.data?.list).map(c => ({
        classroomId: text(c.classroom_id).trim(), name: text(c.name).trim(), courseName: text(c.course?.name || c.name).trim(),
        teacher: text(c.teacher?.name).trim(), universityId: pickYktUniversityId(c, data.data) || ''
      })).filter(c => c.classroomId) };
    }
    const core = global.BjtuVeHomeworkCore;
    if (!core) throw failure('智慧课程平台模块未就绪', 'MODULE_UNAVAILABLE');
    if (fn === 'coursewareItems') {
      const { selectedXqCode } = await chrome.storage.local.get('selectedXqCode');
      const term = core.chooseTermCode(await core.fetchTerms(), selectedXqCode);
      const types = [['1', '电子课件'], ['5', '教案设计'], ['10', '实验'], ['12', '教材教辅'], ['13', 'MOOC资源']];
      const groups = await Promise.all(types.map(async ([docType, resourceCategory]) => {
        const query = new URLSearchParams({ method: 'queryMyUploadResourceForCourseList', courseId: args.courseNum,
          cId: args.courseNum, xkhId: args.xkhId, xqCode: term, docType });
        const data = await veJson(`back/coursePlatform/courseResource.shtml?${query}`);
        const response = data.response && typeof data.response === 'object' ? data.response : data;
        if (response.STATUS != null && text(response.STATUS) !== '0') throw new Error(response.MSG || response.message || '获取课程资源失败');
        return list(response.resList).map((item, index) => {
          const rpId = text(item.rpId).trim(), extName = text(item.extName).trim().replace(/^\./, '').toLowerCase();
          const rpName = text(item.rpName || `${resourceCategory}-${index + 1}`).trim();
          const bytes = item.rpSize == null || item.rpSize === '' ? NaN : Number(item.rpSize);
          const size = Number.isFinite(bytes) && bytes >= 0 ? bytes / (1024 * 1024) : null;
          return { id: `cw-${docType}-${rpId || `${args.courseNum}-${args.xkhId}-${index}`}`, rpId, docType, resourceCategory,
            courseId: text(args.courseNum), extName, name: extName && !/\.[a-zA-Z0-9_-]{1,16}$/.test(rpName) ? `${rpName}.${extName}` : rpName,
            url: resourceUrl(item.res_url || item.resUrl), rpSize: size, sizeMbRaw: size, sizeMb: size === null ? '未知' : `${size.toFixed(2)}MB` };
        });
      }));
      return { loginRequired: false, items: await withResourceLinks(groups.flat()) };
    }
    if (fn === 'archiveItems') {
      const cid = text(args.courseId).trim();
      const data = await veJson(`back/materialArchiving/MaterialArchivingIndex.shtml?method=queryMaterialArchivingByCourseId&course_id=${encodeURIComponent(cid)}`, { method: 'POST' });
      if (text(data.STATUS) === '3') throw failure(data.message || '无权查看归档资源', 'ACCESS_DENIED');
      if (data.STATUS != null && text(data.STATUS) !== '0') throw new Error(data.MSG || data.message || '获取归档资源失败');
      const items = list(data.result?.[0]?.resList).map((raw, index) => ({ id: `archive-${cid}-${text(raw.id ?? index)}`, sourceId: raw.id,
        courseId: cid, name: text(raw.name || `归档资源-${index + 1}`).trim(), rpName: text(raw.name).trim(),
        extName: text(raw.res_ext_name).trim(), rpId: text(raw.uuid).trim(), examineStatus: raw.examine_status, resNo: raw.res_no, url: '' }));
      return { loginRequired: false, items: await withResourceLinks(items) };
    }
    if (fn === 'assignmentSnapshot') {
      const cached = args.forceRefresh === true ? null : await veAssignmentCache();
      if (cached) return cached;
      const { selectedXqCode } = await chrome.storage.local.get('selectedXqCode');
      const term = core.chooseTermCode(await core.fetchTerms(), selectedXqCode);
      if (!term) throw new Error('未获取到有效学期，无法刷新智慧课程平台课程');
      const user = args.userInfo || await core.fetchCurrentUserInfo();
      if (!user) throw failure('智慧课程平台未登录，请先调用 ve.login()', 'LOGIN_REQUIRED');
      const courses = await core.fetchAccountCourses(term, user);
      const results = new Array(courses.length);
      let index = 0;
      await Promise.all(Array.from({ length: Math.min(6, courses.length) }, async () => {
        while (index < courses.length) {
          const position = index++, course = courses[position];
          results[position] = { course, homework: await core.fetchCourseHomework(core.getCourseId(course), { requireComplete: true }) };
        }
      }));
      return { courses: results, xqCode: term };
    }
    if (fn === 'students') {
      const cid = text(args.courseId).trim();
      if (!cid) throw failure('缺少参数 courseId', 'INVALID_ARGUMENTS');
      const data = await veJson(`back/coursePlatform/studentCourse.shtml?method=getStudentCourse&cId=${encodeURIComponent(cid)}&pageSize=0`);
      if (text(data.STATUS ?? '0') !== '0') throw new Error(data.MSG || data.ERRMSG || data.message || '获取学生列表失败');
      const students = list(data.result).map(raw => ({ groupName: text(raw.groupName).trim(),
        stuNo: text(raw.STU_NO || raw.stuNo || raw.stu_no).trim(), stuId: text(raw.stu_id ?? raw.stuId ?? raw.STU_ID).trim(),
        stuName: text(raw.STU_NAME || raw.stuName || raw.stu_name).trim(), className: text(raw.CLASS_NAME || raw.className || raw.class_name).trim()
      })).filter(item => item.stuNo || item.stuName || item.className || item.groupName);
      return { students, total: Math.max(Number(data.total) || 0, students.length) };
    }
    const search = encodeURIComponent(encodeURIComponent(text(args.searchName).trim()));
    const fetchRows = rows => veJson('back/resourceSpace.shtml?method=resourceSpaceList', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: `type=1&rows=${rows}&searchName=${search}`
    });
    let data = await fetchRows(10);
    if (Number(data.total) > 10) data = await fetchRows(Number(data.total));
    if (data.STATUS != null && text(data.STATUS) !== '0') throw new Error(data.MSG || data.message || '获取资源空间失败');
    const items = list(data.result).map((item, index) => ({
      id: text(item.rpId || item.id || `${index}-${item.rpName || ''}`).trim(), name: text(item.rpName || item.name || '未命名文件').trim(),
      extName: text(item.extName || item.rpPrix).trim(), url: resourceUrl(item.resUrl || item.downloadUrl), inputTime: text(item.inputTime || item.createTime).trim(),
      sizeMb: item.rpSize == null || item.rpSize === '' || !Number.isFinite(Number(item.rpSize)) || Number(item.rpSize) < 0 ? '未知' : `${Number(item.rpSize).toFixed(2)}MB`,
      sizeMbRaw: Number(item.rpSize)
    })).filter(item => item.url);
    if (!items.length) {
      const user = await core.fetchCurrentUserInfo();
      if (user?.roleName === '学生') return { items: [], total: 0, error: '请先登录教师账号' };
    }
    return { items, total: items.length };
  }

  async function refreshVe() {
    const service = global.BjtuVeLoginService;
    const user = await service.fetchCurrentUserInfo();
    const account = text(user?.loginName).trim();
    if (!account) throw failure('智慧课程平台未登录，请先调用 ve.login()', 'LOGIN_REQUIRED');
    const core = global.BjtuVeHomeworkCore;
    // Reusing authenticated cookies does not restore the navigation permission
    // header after a worker restart. Read it from the real course homepage first.
    await core.initializePlatformSession(core.BASE_VE + 'back/core/main/index.shtml?method=index&type=qxkt');
    const snapshot = await direct('ve', 'assignmentSnapshot', { forceRefresh: true, userInfo: user });
    // A concurrent account switch must never label another session's results
    // as this account's cache.
    const verified = await service.fetchCurrentUserInfo();
    if (text(verified?.loginName).trim() !== account) throw failure('刷新期间智慧课程平台账号已切换，请重试', 'ACCOUNT_CHANGED');
    const update = async state => {
      const stored = await chrome.storage.local.get(['popupFullscreenCourseCache', 'username', 'selectedXqCode']);
      if (text(stored.username).trim() !== account) throw failure('刷新期间所选账号已切换，请重试', 'ACCOUNT_CHANGED');
      const previous = stored.popupFullscreenCourseCache || {};
      const sameAccount = text(previous.currentAccountLoginName).trim() === account;
      const data = Object.fromEntries(snapshot.courses.map(entry => [core.getCourseId(entry.course), { list: entry.homework, showOverdue: false, showDone: false }]));
      await chrome.storage.local.set({ popupFullscreenCourseCache: {
        ...previous, version: 1, structuredCourseCache: true, backgroundStructuredVe: true, savedAt: Date.now(),
        currentAccountLoginName: account, isTeacherAccount: user.roleName !== '学生',
        currentVeCourseList: snapshot.courses.map(entry => entry.course), courseHomeworkData: data,
        homeworkNoteAttachmentCacheByKey: sameAccount ? previous.homeworkNoteAttachmentCacheByKey || {} : {},
        homeworkScoreCacheByKey: sameAccount ? previous.homeworkScoreCacheByKey || {} : {},
        veTeacherMetaByCourseId: {}, veCourseTeachersMetaByCourseId: {}, courseCardStateById: {},
        videoReplayCacheByCourseId: {}, coursewareCacheByCourseId: {}, courseListHtml: '', xqSelectHtml: '',
        xqSelectValue: snapshot.xqCode,
        platformLoginState: { ...previous.platformLoginState, ve: 'online' },
        platformLoadedOnce: { ...previous.platformLoadedOnce, ve: true },
        platformLoginChecked: { ...previous.platformLoginChecked, ve: true },
        platformNeedLogin: { ...previous.platformNeedLogin, ve: false }
      }, selectedXqCode: snapshot.xqCode });
      if (state && typeof core.collectPendingAssignments === 'function') {
        global.BjtuHomeworkReminders.replaceSnapshot(state.snapshot, 've', account,
          core.collectPendingAssignments(snapshot.courses.map(entry => entry.course), data, { futureOnly: true }), Date.now());
      }
    };
    if (global.BjtuHomeworkReminders?.update) await global.BjtuHomeworkReminders.update(update);
    else await update();
    return { ok: true };
  }

  global.BjtuApiDataQueries = Object.freeze({
    veAssignmentCache,
    veCoursesCache,
    hasCached,
    cacheInfo,
    refreshVe,
    kind: (module, fn) => directMethods[module]?.includes(fn) ? 'direct' : cachedMethods[module]?.includes(fn) ? 'cache' : '',
    invoke: (module, fn, args = {}) => directMethods[module]?.includes(fn) ? direct(module, fn, args) : cached(module, fn, args)
  });
})(globalThis);
