(function initVeHomeworkCore(global) {
  'use strict';

  const BASE = 'http://123.121.147.7:88';
  const BASE_VE = `${BASE}/ve/`;
  const FILE_BASE = 'http://123.121.147.7:8081';
  const DEFAULT_SESSION_ID = 'D571D57D255EA0BECF299C45D4C0468A';
  let runtimeSessionId = DEFAULT_SESSION_ID;

  function normalizeSessionId(value) {
    return String(value || '').trim();
  }

  function getSessionId() {
    return runtimeSessionId || DEFAULT_SESSION_ID;
  }

  function setSessionId(value) {
    const next = normalizeSessionId(value);
    if (next) runtimeSessionId = next;
    return getSessionId();
  }

  function updateSessionIdFromResponse(response) {
    try {
      return setSessionId(response?.headers?.get?.('sessionId') || response?.headers?.get?.('sessionid') || '');
    } catch {
      return getSessionId();
    }
  }

  function decodeResponseBuffer(buffer, contentType = '') {
    const type = String(contentType || '').toLowerCase();
    if (type.includes('gbk') || type.includes('gb2312')) return new TextDecoder('gbk').decode(buffer);
    const utf8 = new TextDecoder('utf-8').decode(buffer);
    if (!utf8.includes('\uFFFD')) return utf8;
    try {
      const gbk = new TextDecoder('gbk').decode(buffer);
      return gbk.includes('\uFFFD') ? utf8 : gbk;
    } catch {
      return utf8;
    }
  }

  function parseJson(text) {
    const source = String(text || '').trim();
    if (!source || source === '{}') return {};
    return JSON.parse(source.startsWith('{}') && source.length > 2 ? source.slice(2) : source);
  }

  function isLoginResponse(text, response) {
    const source = String(text || '');
    const url = String(response?.url || '');
    return /\/ve\/(?:Timeout|Login_2)\.jsp/i.test(url)
      || /<title>\s*一体化智慧教学平台\s*<\/title>/i.test(source)
      || /<title>\s*会话结束\s*<\/title>/i.test(source)
      || /会话结束[\s\S]*重新登录/i.test(source);
  }

  function isEmptyListResponse(data, list, requireTotal = false) {
    const message = String(data?.ERRMSG || data?.message || data?.MSG || '').trim();
    const emptyList = list == null || list === '' || Array.isArray(list) && list.length === 0;
    const noTotal = data?.total == null || data.total === '';
    return message === '没有数据' && emptyList && (noTotal ? !requireTotal : Number(data.total) === 0);
  }

  function retryableRead(url) {
    if (!String(url).startsWith(BASE_VE)) return false;
    const method = new URL(url).searchParams.get('method') || '';
    return /^(?:query|get(?!UserInfo$)|piGaiDiv$)/i.test(method);
  }

  async function requestText(url, options = {}) {
    const { recoverSession = global.reauthenticateVeSessionOnly, ...request } = options;
    let result = await requestOnce(url, request);
    if (request.omitSessionId || !retryableRead(url)) return result;
    if (result.response.status === 500 && !isLoginResponse(result.text, result.response)) {
      request.signal?.throwIfAborted();
      result = await requestOnce(url, request);
    }
    if (isLoginResponse(result.text, result.response) && recoverSession) {
      request.signal?.throwIfAborted();
      if (await recoverSession()) return requestOnce(url, request);
    }
    return result;
  }

  async function requestOnce(url, options) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abort = () => controller.abort(externalSignal?.reason);
    if (externalSignal) {
      if (externalSignal.aborted) abort();
      else externalSignal.addEventListener('abort', abort, { once: true });
    }
    const timer = setTimeout(() => controller.abort('timeout'), Math.max(1000, Number(options.timeoutMs) || 30000));
    const requestOptions = { ...options };
    delete requestOptions.timeoutMs;
    const omitSessionId = requestOptions.omitSessionId === true;
    delete requestOptions.omitSessionId;
    const decodeHtml = requestOptions.decodeHtml === true;
    delete requestOptions.decodeHtml;
    const headers = {
      'Upgrade-Insecure-Requests': '1',
      ...(requestOptions.headers || {})
    };
    if (!omitSessionId) headers.sessionId = getSessionId();
    delete requestOptions.headers;
    try {
      const response = await fetch(url, {
        ...requestOptions,
        credentials: 'include',
        cache: 'no-store',
        headers,
        signal: controller.signal
      });
      updateSessionIdFromResponse(response);
      const text = decodeHtml
        ? decodeResponseBuffer(await response.arrayBuffer(), response.headers.get('content-type'))
        : await response.text();
      return { text, response };
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener?.('abort', abort);
    }
  }

  function loginError() {
    return Object.assign(new Error('LOGIN_REQUIRED'), { loginRequired: true });
  }

  async function initializePlatformSession(redirectUrl) {
    let initial;
    try {
      if (typeof redirectUrl !== 'string' || !redirectUrl.trim()) throw new Error();
      initial = new URL(redirectUrl);
    } catch {
      throw new Error('登录响应未包含有效的智慧课程平台跳转地址');
    }
    if (initial.origin !== BASE || !initial.pathname.startsWith('/ve/')) throw new Error('智慧课程平台登录跳转地址无效');
    let url = initial.href;
    const visited = new Set();
    while (!visited.has(url)) {
      visited.add(url);
      const { text, response } = await requestText(url, { omitSessionId: true });
      if (!response.ok) throw new Error(`初始化智慧课程平台会话失败：HTTP ${response.status}`);
      const destination = new URL(response.url || url);
      const source = text.replace(/<!--[\s\S]*?-->/g, '');
      if (destination.searchParams.get('sessionId')) {
        // The URL identifies the navigation module, not the sessionId header
        // used by course APIs. Read the header from the homepage's own request.
        const start = source.search(/function\s+getCourseList\s*\(/);
        const courseScript = start < 0 ? '' : source.slice(start);
        const header = /setRequestHeader\s*\(\s*(['"])sessionId\1\s*,\s*(['"])([^'"]+)\2\s*\)/i.exec(courseScript);
        if (header) return setSessionId(header[3]);
        if (destination.searchParams.get('method') === 'toCoursePlatformIndex') {
          throw new Error('智慧课程平台首页未返回课程接口需要的 sessionId 请求头');
        }
        // Some administrative accounts open a different homepage with no course API.
        return '';
      }
      const redirect = /location(?:\.href)?\s*=\s*(['"])([^'"]+)\1/i.exec(source)
        || /location\.(?:replace|assign)\s*\(\s*(['"])([^'"]+)\1/i.exec(source);
      if (!redirect) break;
      const next = new URL(redirect[2].replace(/&amp;/g, '&'), destination);
      if (next.origin !== BASE || !next.pathname.startsWith('/ve/')) break;
      url = next.href;
    }
    throw new Error('登录成功，但未获取到智慧课程平台 sessionId');
  }

  async function fetchCurrentUserInfo(options = {}) {
    const { text, response } = await requestText(
      `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=getUserInfo`,
      { ...options, headers: { Accept: 'application/json, text/javascript, */*; q=0.01', ...(options.headers || {}) } }
    );
    if (Number(response?.status || 0) >= 500) return null;
    if (isLoginResponse(text, response)) return null;
    const data = parseJson(text);
    return String(data?.STATUS) === '0' && data?.result ? data.result : null;
  }

  function decodeHtmlText(value) {
    return String(value || '')
      .replace(/<[^>]*>/g, '')
      .replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos);/gi, (match, entity) => {
        const name = entity.toLowerCase();
        if (name === 'nbsp') return ' ';
        if (name === 'amp') return '&';
        if (name === 'lt') return '<';
        if (name === 'gt') return '>';
        if (name === 'quot') return '"';
        if (name === 'apos') return "'";
        const code = name.startsWith('#x')
          ? parseInt(name.slice(2), 16)
          : name.startsWith('#') ? parseInt(name.slice(1), 10) : NaN;
        return Number.isFinite(code) && code >= 0 ? String.fromCodePoint(code) : match;
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseOnlineUserTable(html, type) {
    const source = String(html || '');
    const table = /<table\b[^>]*\bid\s*=\s*["']tab["'][^>]*>([\s\S]*?)<\/table>/i.exec(source);
    if (!table) return null;
    const tableHtml = table[1];
    const theadMatch = /<thead\b[^>]*>([\s\S]*?)<\/thead>/i.exec(tableHtml);
    const headerHtml = theadMatch ? theadMatch[1] : tableHtml;
    const headerRow = /<tr\b[^>]*>([\s\S]*?)<\/tr>/i.exec(headerHtml);
    if (!headerRow) return null;
    const headers = [...headerRow[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map((match) => decodeHtmlText(match[1]));
    const keys = new Map([
      ['姓名', 'name'],
      ['学号', 'loginName'],
      ['登录名', 'loginName'],
      ['校区', 'campus'],
      ['年级', 'grade'],
      ['班级', 'className']
    ]);
    const defs = headers.map((label, index) => ({
      label,
      index,
      key: keys.get(label) || label
    })).filter((item) => item.label && item.label !== '序号');
    const bodyHtml = theadMatch
      ? tableHtml.replace(theadMatch[0], '')
      : tableHtml.replace(headerRow[0], '');
    const rows = [];
    for (const rowMatch of bodyHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((match) => decodeHtmlText(match[1]));
      if (!cells.length || cells.every((cell) => !cell)) continue;
      const row = {};
      for (const def of defs) {
        const value = cells[def.index] ?? '';
        const normalized = /^null$/i.test(value) ? '' : value;
        if (!Object.hasOwn(row, def.key) || (!row[def.key] && normalized)) row[def.key] = normalized;
      }
      rows.push(row);
    }
    return {
      type: String(type || ''),
      columns: defs.map(({ label, key }) => ({ label, key })),
      rows
    };
  }

  function isOnlineUserAccount(data, account) {
    const target = String(account || '').trim().toLowerCase();
    if (!target) return false;
    const teachers = Array.isArray(data?.teachers) ? data.teachers : [];
    const students = Array.isArray(data?.students) ? data.students : [];
    return teachers.some((item) => String(item?.loginName || '').trim().toLowerCase() === target)
      || students.some((item) => String(item?.loginName || '').trim().toLowerCase() === target);
  }

  async function fetchOnlineUsers(options = {}) {
    const role = options.role === 'student' || options.role === 'teacher' ? options.role : '';
    const requestOptions = {
      ...options,
      decodeHtml: true,
      headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', ...(options.headers || {}) }
    };
    delete requestOptions.role;
    const labels = { student: '学生', teacher: '老师' };
    const roles = role ? [role] : ['student', 'teacher'];
    const results = await Promise.all(roles.map((item) => requestText(
      `${BASE_VE}back/core/main/index.shtml?method=onlineUser&usertype=${item === 'student' ? 1 : 2}`,
      requestOptions
    )));
    for (let index = 0; index < roles.length; index += 1) {
      const item = roles[index];
      const result = results[index];
      const label = labels[item];
      if (isLoginResponse(result.text, result.response)) throw loginError();
      if (!result.response.ok) throw new Error(`在线${label}列表获取失败：HTTP ${result.response.status}`);
      if (!parseOnlineUserTable(result.text, item)) throw new Error(`在线${label}列表解析失败`);
    }
    const data = { fetchedAt: Date.now() };
    roles.forEach((item, index) => {
      const rows = parseOnlineUserTable(results[index].text, item).rows;
      data[`${item}s`] = rows;
      data[`${item}Count`] = rows.length;
    });
    return data;
  }

  function normalizeTerms(rawList) {
    return (Array.isArray(rawList) ? rawList : []).map((item) => {
      const xqCode = String(item?.xqCode || item?.xq_code || item?.XQ_CODE || item?.XQCODE || '').trim();
      if (!xqCode) return null;
      return {
        xqId: String(item?.xqId || item?.xq_id || '').trim(),
        xqCode,
        xqName: String(item?.xqName || item?.CNAME || item?.xq_name || item?.name || xqCode).trim() || xqCode,
        currentFlag: Number(item?.currentFlag || item?.current_flag || 0) || 0,
        beginDate: String(item?.beginDate || item?.begin_date || '').trim(),
        endDate: String(item?.endDate || item?.end_date || '').trim()
      };
    }).filter(Boolean);
  }

  function chooseTermCode(terms, preferredCode = '') {
    const list = Array.isArray(terms) ? terms : [];
    const preferred = String(preferredCode || '').trim();
    if (preferred && list.some((item) => item.xqCode === preferred)) return preferred;
    return String(list.find((item) => Number(item.currentFlag) === 2)?.xqCode || list[0]?.xqCode || '').trim();
  }

  async function fetchTerms(options = {}) {
    const { text, response } = await requestText(
      `${BASE_VE}back/rp/common/teachCalendar.shtml?method=queryCurrentXq`,
      { ...options, headers: { Accept: 'application/json, text/javascript, */*; q=0.01', ...(options.headers || {}) } }
    );
    if (isLoginResponse(text, response)) throw loginError();
    const data = parseJson(text);
    return normalizeTerms(Array.isArray(data?.result) ? data.result : data?.RESULT);
  }

  async function fetchCourses(xqCode, options = {}) {
    const requestOptions = { ...options };
    const boy = String(requestOptions.boy || '').trim();
    delete requestOptions.boy;
    const params = new URLSearchParams({ method: 'getCourseList', pagesize: '100' });
    params.set('xqCode', String(xqCode || ''));
    if (boy) params.set('boy', boy);
    const fetchPage = async (pageSize) => {
      params.set('pagesize', String(pageSize));
      const url = `${BASE_VE}back/coursePlatform/course.shtml?${params.toString()}`;
      const { text, response } = await requestText(url, {
        ...requestOptions,
        headers: { Accept: 'application/json, text/javascript, */*; q=0.01', ...(requestOptions.headers || {}) }
      });
      const httpStatus = Number(response?.status || 0);
      if (httpStatus >= 500) {
        const error = httpStatus === 500 ? loginError() : new Error(`HTTP ${httpStatus}`);
        error.httpStatus = httpStatus;
        throw error;
      }
      if (isLoginResponse(text, response)) throw loginError();
      if (!response.ok) throw new Error(`课程列表加载失败：HTTP ${response.status}`);
      let data;
      try { data = parseJson(text); } catch { throw loginError(); }
      if (isEmptyListResponse(data, data?.courseList, true)) return { ...data, STATUS: '0', total: 0, courseList: [] };
      if (String(data?.STATUS) !== '0') {
        const message = String(data?.ERRMSG || data?.message || data?.MSG || '课程接口返回异常');
        if (/登录|不合法/.test(message)) throw loginError();
        throw new Error(`课程列表获取失败：${message}`);
      }
      return data;
    };
    let data = await fetchPage(100);
    const total = Number(data?.total || 0);
    if (Number.isFinite(total) && total > 100) data = await fetchPage(total);
    if (Array.isArray(data?.courseList) && data.courseList.length >= total) return data.courseList;
    if (data?.total != null && Number(data.total) === 0) return [];
    throw new Error('课程列表响应缺少完整数据');
  }

  async function fetchAccountCourses(xqCode, userInfo, options = {}) {
    const teacher = String(userInfo?.roleName || '').trim() !== '学生';
    const [base, related] = await Promise.all([
      fetchCourses(xqCode, options),
      teacher ? fetchCourses(xqCode, { ...options, boy: '2' }) : []
    ]);
    const merged = new Map();
    for (const course of [...base, ...related]) {
      const id = getCourseId(course);
      if (!id) throw new Error('课程列表包含缺少课程ID的条目');
      merged.set(id, { ...merged.get(id), ...course });
    }
    return [...merged.values()];
  }

  function homeworkKey(homework) {
    return String(homework?.id ?? homework?.noteId ?? homework?.courseNoteId
      ?? homework?.upId ?? homework?.UPID ?? homework?.snId ?? homework?.noteSnId
      ?? homework?.workId ?? homework?.homeworkId ?? '').trim();
  }

  // 作业类型 0~5 分别对应课程平台 courseToPage 10460~10465。
  function courseToPageForSubType(subType) {
    const type = Number(subType);
    return Number.isInteger(type) && type >= 0 && type <= 5 ? 10460 + type : 10460;
  }

  function homeworkDetailUrl(homework, { courseId, courseNum, fzId, xqCode, teacherId }) {
    const homeworkId = homework.homeworkId ?? homework.homework_id ?? homework.id ?? homework.noteId ?? homework.courseNoteId;
    if (!String(homeworkId ?? '').trim()) return '';
    const query = new URLSearchParams({
      method: 'toCoursePlatform',
      courseToPage: String(courseToPageForSubType(homework.subType ?? homework.sub_type)),
      subPage: '5',
      courseId: courseNum, dataSource: '1', cId: courseId, xkhId: fzId, xqCode,
      teacherId: homework.teacherId ?? homework.teacher_id ?? teacherId ?? '',
      homeworkId,
      canEdit: homework.canEdit ?? homework.can_edit ?? '',
      publishAnswer: homework.publishAnswer ?? homework.publish_answer ?? '',
      teacherIdNum: homework.user_id ?? ''
    });
    return `${BASE_VE}back/coursePlatform/coursePlatform.shtml?${query}`;
  }

  async function fetchCourseHomework(courseId, { previousList = [], signal, recoverSession, onTypeLoaded, requireComplete = false } = {}) {
    const cid = String(courseId || '').trim();
    const previousByKey = new Map((Array.isArray(previousList) ? previousList : [])
      .map((item) => [homeworkKey(item), item]).filter(([key]) => key));
    const merged = [];
    const seen = new Set();
    for (const subType of [0, 1, 2]) {
      const fetchPage = async (pageSize) => {
        const url = `${BASE_VE}back/coursePlatform/homeWork.shtml?method=getHomeWorkList&cId=${encodeURIComponent(cid)}&subType=${subType}&page=1&pagesize=${pageSize}`;
        const { text, response } = await requestText(url, {
          signal, recoverSession,
          headers: { Accept: 'application/json, text/javascript, */*; q=0.01' }
        });
        if (isLoginResponse(text, response)) throw loginError();
        if (!response.ok) throw new Error(`作业列表加载失败：HTTP ${response.status}`);
        return parseJson(text);
      };
      let succeeded = false;
      try {
        let data = await fetchPage(10);
        const total = Number(data?.total || 0);
        if (Number.isFinite(total) && total > 10) data = await fetchPage(total);
        if (isEmptyListResponse(data, data?.courseNoteList ?? data?.list)) data = { ...data, STATUS: '0', total: 0, courseNoteList: [] };
        if (String(data?.STATUS) !== '0') throw new Error(data?.ERRMSG || data?.message || data?.MSG || '作业列表加载失败');
        const list = data?.courseNoteList ?? data?.list;
        if (!Array.isArray(list) && !(data?.total != null && Number(data.total) === 0)) throw new Error('作业列表响应无效');
        if (Array.isArray(list) && list.length < total) throw new Error('作业列表响应不完整');
        (list || []).forEach((homework) => {
          const key = homeworkKey(homework);
          if (key && seen.has(key)) return;
          if (key) seen.add(key);
          const previous = key ? previousByKey.get(key) : null;
          merged.push({
            ...homework,
            subType: homework?.subType ?? subType,
            ...(previous?.__attachmentKey ? { __attachmentKey: previous.__attachmentKey } : {})
          });
        });
        succeeded = true;
      } catch (error) {
        if (error?.loginRequired || error?.message === 'LOGIN_REQUIRED') throw error;
        if (requireComplete) {
          error.message = `${['作业', '课程报告', '实验'][subType]}列表获取失败：${error.message}`;
          throw error;
        }
      } finally {
        if (typeof onTypeLoaded === 'function') {
          await onTypeLoaded({
            subType,
            succeeded,
            typeList: merged.filter((homework) => Number(homework?.subType ?? homework?.sub_type) === subType),
            list: [...merged]
          });
        }
      }
    }
    return merged;
  }

  async function fetchCourseTeachers(courseId, options = {}) {
    const { text, response } = await requestText(
      `${BASE_VE}back/course/courseAssistantInfo.shtml?method=getAssistantForCourse`,
      {
        ...options,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json, text/javascript, */*; q=0.01',
          ...(options.headers || {})
        },
        body: new URLSearchParams({ courseId: String(courseId || '') }).toString()
      }
    );
    if (isLoginResponse(text, response)) throw loginError();
    const data = parseJson(text);
    return Array.isArray(data?.result) ? data.result : [];
  }

  function normalizeAttachmentUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    const path = raw.startsWith('/') ? raw : `/${raw}`;
    return path.startsWith('/rp/') ? `${FILE_BASE}${path}` : `${BASE}${path}`;
  }

  async function fetchHomeworkAttachments(course, homeworkList, options = {}) {
    const courseId = getCourseId(course);
    if (!courseId) return {};
    const teacherId = String(course?.teacher_id || course?.teacherId || course?.teacherid || '').trim();

    const cache = {};
    const list = Array.isArray(homeworkList) ? homeworkList : [];
    let cursor = 0;
    const workers = Array.from({ length: Math.min(6, Math.max(1, list.length)) }, async () => {
      while (cursor < list.length) {
        const homework = list[cursor++];
        const noteId = String(homework?.id ?? homework?.noteId ?? homework?.courseNoteId ?? '').trim();
        const noteCourseId = String(homework?.course_id ?? homework?.courseId ?? homework?.cId ?? courseId).trim();
        const noteTeacherId = String(homework?.teacher_id ?? homework?.teacherId ?? teacherId).trim();
        if (!noteId || !noteCourseId || !noteTeacherId) continue;
        const key = `${noteId}|${noteCourseId}|${noteTeacherId}`;
        homework.__attachmentKey = key;
        const url = `${BASE_VE}back/coursePlatform/homeWork.shtml?method=queryStudentCourseNote&id=${encodeURIComponent(noteId)}&courseId=${encodeURIComponent(noteCourseId)}&teacherId=${encodeURIComponent(noteTeacherId)}`;
        try {
          const { text, response } = await requestText(url, {
            signal: options.signal,
            recoverSession: options.recoverSession,
            headers: { Accept: 'application/json, text/javascript, */*; q=0.01' }
          });
          if (isLoginResponse(text, response)) throw loginError();
          const data = parseJson(text);
          const picList = (Array.isArray(data?.picList) ? data.picList : []).map((item) => {
            const fileName = String(item?.file_name || item?.name || '').trim();
            const dot = fileName.lastIndexOf('.');
            return {
              fileName: fileName || '附件',
              fileNameNoExt: dot > 0 ? fileName.slice(0, dot) : (fileName || '附件'),
              sizeBytes: Math.max(0, Number(item?.pic_size || 0) || 0),
              url: normalizeAttachmentUrl(item?.url)
            };
          }).filter((item) => item.url);
          const content = typeof homework.content === 'string' && homework.content.trim() ? undefined : data?.homeWork?.content;
          cache[key] = { loading: false, loaded: true, picList, content };
        } catch (error) {
          if (error?.loginRequired) throw error;
          cache[key] = { loading: false, loaded: true, picList: [] };
        }
      }
    });
    await Promise.all(workers);
    return cache;
  }

  function getCourseId(course) {
    return String(course?.id || course?.cId || course?.courseId || course?.course_id || '').trim();
  }

  function getCourseName(course) {
    return String(course?.name || course?.NAME || course?.courseName || course?.title || '未知课程').trim();
  }

  function parseDeadline(value) {
    if (value == null || value === '') return 0;
    if (typeof value === 'number' || /^\d+$/.test(String(value).trim())) {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? (number < 1e12 ? number * 1000 : number) : 0;
    }
    const timestamp = Date.parse(String(value).trim().replace(/\//g, '-').replace(/\./g, '-').replace('T', ' '));
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function isHomeworkDone(homework) {
    const status = String(homework?.subStatus ?? homework?.sub_status ?? '').trim();
    const time = String(homework?.subTime ?? homework?.sub_time ?? '').trim();
    return (status && status !== '未提交') || !!time;
  }

  function getHomeworkPublishScoreId(homework) {
    return String(homework?.id ?? homework?.noteId ?? homework?.courseNoteId
      ?? homework?.snId ?? homework?.noteSnId ?? homework?.upId ?? '').trim();
  }

  function isHomeworkScoreUnpublished(homework) {
    const text = `${String(homework?.lastScore ?? homework?.last_score ?? '')} ${String(homework?.scoreStatus ?? homework?.score_status ?? '')}`;
    return /暂未公布/.test(text);
  }

  function getUnpublishedDoneScoreHomeworkIds(homeworkList) {
    const seen = new Set();
    const ids = [];
    for (const homework of Array.isArray(homeworkList) ? homeworkList : []) {
      if (!isHomeworkDone(homework) || !isHomeworkScoreUnpublished(homework)) continue;
      const id = getHomeworkPublishScoreId(homework);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }

  async function setHomeworkScoreDisplayStatus(homeworkId, isOpen, { signal } = {}) {
    const id = String(homeworkId || '').trim();
    if (!id) throw new Error('缺少作业 ID');
    const url = `${BASE_VE}back/rp/common/courseTeachTask.shtml?method=updateWorkScoreDisplyStatus&id=${encodeURIComponent(id)}&isOpen=${encodeURIComponent(String(isOpen))}`;
    const { text, response } = await requestText(url, {
      signal,
      headers: { Accept: 'application/json, text/javascript, */*; q=0.01' }
    });
    if (isLoginResponse(text, response)) throw loginError();
  }

  function splitUploadFileName(value) {
    const name = String(value || '').trim();
    const dot = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1) return { fileNameNoExt: name, fileExtName: '' };
    return { fileNameNoExt: name.slice(0, dot), fileExtName: name.slice(dot + 1) };
  }

  function buildHomeworkUploadFile(entry) {
    const visitName = String(entry?.visitName || '').trim();
    if (!visitName) return null;
    const suppliedNameNoExt = String(entry?.fileNameNoExt || '').trim();
    if (entry?.__homeworkFileListReady === true && suppliedNameNoExt) {
      return {
        fileNameNoExt: suppliedNameNoExt,
        fileExtName: String(entry?.fileExtName || '').trim(),
        fileSize: String(Math.max(0, Number(entry?.fileSize || 0) || 0)),
        visitName,
        pid: '',
        ftype: 'insert'
      };
    }
    const parts = splitUploadFileName(entry?.fileName || entry?.name || '');
    return {
      fileNameNoExt: encodeURIComponent(parts.fileNameNoExt),
      fileExtName: parts.fileExtName,
      fileSize: String(Math.max(0, Number(entry?.fileSize || 0) || 0)),
      visitName,
      pid: '',
      ftype: 'insert'
    };
  }

  const NON_REPEAT_SUBMISSION_CONFIRM_MESSAGE = '该作业不允许重复提交，提交后可能无法再次修改。确定继续提交吗？';

  function requiresNonRepeatSubmissionConfirmation(homework) {
    const value = homework?.is_repeat ?? homework?.isRepeat;
    return value !== undefined && value !== null && String(value).trim() === '0';
  }

  function confirmHomeworkSubmission(homework, options = {}) {
    if (!requiresNonRepeatSubmissionConfirmation(homework) || options.confirmedNonRepeat === true) return true;
    const confirmFn = typeof options.confirm === 'function'
      ? options.confirm
      : (typeof global.confirm === 'function' ? global.confirm.bind(global) : null);
    if (!confirmFn) throw new Error('该作业不允许重复提交，需要用户确认后才能提交');
    return confirmFn(NON_REPEAT_SUBMISSION_CONFIRM_MESSAGE) === true;
  }

  function parseHomeworkSubmissionResponse(text) {
    const source = String(text || '').trim();
    let data = null;
    try { data = parseJson(source); } catch {}
    const ok = String(data?.STATUS) === '0'
      || String(data?.flag || '').toLowerCase() === 'success';
    return {
      ok,
      data,
      message: ok ? '' : String(data?.ERRMSG || data?.message || source || '提交失败')
    };
  }

  async function submitHomework(courseId, homework, content, uploadedFiles, options = {}) {
    const cid = String(courseId || '').trim();
    const upId = String(homework?.id ?? homework?.upId ?? homework?.upid ?? homework?.UPID ?? homework?.up_id ?? '').trim();
    if (!cid) throw new Error('缺少课程 ID');
    if (!upId) throw new Error('缺少作业 ID');
    if (!confirmHomeworkSubmission(homework, options)) {
      return { submitted: false, cancelled: true };
    }
    const fileList = (Array.isArray(uploadedFiles) ? uploadedFiles : [])
      .map(buildHomeworkUploadFile)
      .filter(Boolean);
    await global.BjtuVeUploadCommon.verifyAttachments(fileList, upId);
    const body = new URLSearchParams({
      method: 'sendStuHomeWorks',
      content: encodeURIComponent(String(content || '')),
      groupName: '',
      groupId: '',
      courseId: cid,
      contentType: '0',
      fz: String(homework?.is_fz ?? '0'),
      jxrl_id: '',
      fileList: JSON.stringify(fileList),
      upId,
      return_num: '0',
      isTeacher: '0'
    });
    const { text, response } = await requestText(`${BASE_VE}back/course/courseWorkInfo.shtml`, {
      signal: options.signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body.toString()
    });
    if (isLoginResponse(text, response) || (response?.redirected && String(response.url || '').includes('/ve/s.shtml'))) {
      throw loginError();
    }
    const result = parseHomeworkSubmissionResponse(text);
    if (result.ok) {
      await global.BjtuVeUploadCommon.clearSubmittedAttachments(fileList, upId);
      return { submitted: true, courseId: cid, assignmentId: upId, fileCount: fileList.length, response: result.data };
    }
    throw new Error(result.message);
  }

  function collectPendingAssignments(courses, courseHomeworkData, { futureOnly = false } = {}) {
    const now = Date.now();
    const output = [];
    const seen = new Set();
    (Array.isArray(courses) ? courses : []).forEach((course) => {
      const courseId = getCourseId(course);
      const courseName = getCourseName(course);
      const courseNum = course?.course_num || course?.courseNum || course?.courseNo || course?.course_id || courseId;
      const fzId = course?.fz_id || course?.fzId || course?.xkhId || course?.xkh_id || '';
      const xqCode = course?.xq_code || course?.xqCode || '';
      const list = courseHomeworkData?.[courseId]?.list || [];
      list.forEach((homework) => {
        if (isHomeworkDone(homework)) return;
        const deadline = parseDeadline(homework?.end_time ?? homework?.endTime ?? '');
        if (deadline && deadline <= now) return;
        if (futureOnly && !deadline) return;
        const title = String(homework?.title || homework?.workTitle || homework?.courseNoteTitle || '未命名作业').trim();
        const subType = Number(homework?.subType ?? homework?.sub_type);
        const courseToPage = courseToPageForSubType(subType);
        const actionUrl = `${BASE_VE}back/coursePlatform/coursePlatform.shtml?method=toCoursePlatform&courseToPage=${courseToPage}&courseId=${encodeURIComponent(courseNum)}&cId=${encodeURIComponent(courseId)}&xknId=${encodeURIComponent(fzId)}&xkhId=${encodeURIComponent(fzId)}&xqCode=${encodeURIComponent(xqCode)}`;
        const key = `${courseName}|${title}|${deadline}`;
        if (seen.has(key)) return;
        seen.add(key);
        const detail = global.BjtuHomeworkReminders.plainText(homework.content || homework.content_clean || homework.workContent || '');
        output.push({ key, platform: '智慧课程平台', courseName, title, deadline, actionUrl, detail });
      });
    });
    return output;
  }

  global.BjtuVeHomeworkCore = Object.freeze({
    BASE,
    BASE_VE,
    DEFAULT_SESSION_ID,
    normalizeSessionId,
    getSessionId,
    setSessionId,
    updateSessionIdFromResponse,
    parseJson,
    isLoginResponse,
    retryableRead,
    requestText,
    initializePlatformSession,
    fetchCurrentUserInfo,
    parseOnlineUserTable,
    isOnlineUserAccount,
    fetchOnlineUsers,
    normalizeTerms,
    chooseTermCode,
    fetchTerms,
    fetchCourses,
    fetchAccountCourses,
    homeworkKey,
    courseToPageForSubType,
    homeworkDetailUrl,
    fetchCourseHomework,
    fetchCourseTeachers,
    fetchHomeworkAttachments,
    getCourseId,
    getCourseName,
    parseDeadline,
    isHomeworkDone,
    getUnpublishedDoneScoreHomeworkIds,
    setHomeworkScoreDisplayStatus,
    buildHomeworkUploadFile,
    NON_REPEAT_SUBMISSION_CONFIRM_MESSAGE,
    requiresNonRepeatSubmissionConfirmation,
    confirmHomeworkSubmission,
    parseHomeworkSubmissionResponse,
    submitHomework,
    collectPendingAssignments
  });
})(globalThis);
