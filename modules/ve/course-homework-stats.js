(function injectVeCourseHomeworkStats() {
  'use strict';

  if (globalThis.__bjtuVeCourseHomeworkStatsInstalled) return;
  globalThis.__bjtuVeCourseHomeworkStatsInstalled = true;

  const pageUrl = new URL(location.href);
  if (pageUrl.pathname !== '/ve/back/coursePlatform/coursePlatform.shtml'
      || pageUrl.searchParams.get('method') !== 'toCoursePlatformIndex') return;

  const TYPES = [
    { subType: 0, label: '作业' },
    { subType: 1, label: '课程报告' },
    { subType: 2, label: '实验' }
  ];
  const STATS_CLASS = 'bjtu-course-homework-stats';
  const LIST_FLOW_CLASS = 'bjtu-course-list-flow';
  const STYLE_ID = 'bjtu-course-homework-stats-style';
  const LAYOUT_STYLE = `
.bjtu-course-list-flow {
  display: flex !important;
  flex-flow: row wrap !important;
  justify-content: flex-start !important;
  align-items: flex-start !important;
  align-content: flex-start !important;
  columns: auto !important;
}
.bjtu-course-list-flow > .courseItem {
  float: none !important;
  clear: none !important;
  align-self: flex-start !important;
  break-inside: auto !important;
  -webkit-column-break-inside: auto !important;
  page-break-inside: auto !important;
}
`;
  const LOADING_TEXT = 'Loading…';
  const COURSE_CONCURRENCY = 4;

  function ensureLayoutStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = LAYOUT_STYLE;
    (document.head || document.documentElement).appendChild(style);
  }

  function alignCourseList(item) {
    if (item.parentElement instanceof HTMLElement) item.parentElement.classList.add(LIST_FLOW_CLASS);
  }

  let sessionIdPromise = null;
  const courseResults = new Map();
  const courseQueue = [];
  let activeCourses = 0;

  function extractSessionId(source) {
    const start = String(source || '').search(/function\s+getCourseList\s*\(/);
    if (start < 0) return '';
    return /setRequestHeader\s*\(\s*(['"])sessionId\1\s*,\s*(['"])([^'"]+)\2\s*\)/i
      .exec(String(source).slice(start))?.[3] || '';
  }

  function readInlineSessionId() {
    for (const script of document.scripts) {
      const value = extractSessionId(script.textContent || '');
      if (value) return value;
    }
    return '';
  }

  function resolveSessionId() {
    const inline = readInlineSessionId();
    if (inline) return Promise.resolve(inline);
    if (sessionIdPromise) return sessionIdPromise;
    sessionIdPromise = (async () => {
      const response = await fetch(location.href, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error(`读取课程页失败：HTTP ${response.status}`);
      const encoding = /gbk|gb2312/i.test(response.headers.get('content-type') || '') ? 'gbk' : 'utf-8';
      const source = new TextDecoder(encoding).decode(await response.arrayBuffer()).replace(/<!--[\s\S]*?-->/g, '');
      if (/\/ve\/(?:Timeout|Login_2)\.jsp/i.test(response.url) || /会话结束[\s\S]*重新登录/.test(source)) {
        throw new Error('智慧课程平台登录已失效，请重新登录');
      }
      const value = extractSessionId(source);
      if (!value) throw new Error('未找到课程接口需要的 sessionId');
      return value;
    })().catch((error) => {
      sessionIdPromise = null;
      throw error;
    });
    return sessionIdPromise;
  }

  function parseJson(text) {
    const source = String(text || '').trim();
    if (!source || source === '{}') return {};
    return JSON.parse(source.startsWith('{}') && source.length > 2 ? source.slice(2) : source);
  }

  async function fetchPage(url, signal) {
    const sessionId = await resolveSessionId();
    signal?.throwIfAborted();
    const headers = {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      sessionId
    };
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      signal
    });
    signal?.throwIfAborted();
    const text = await response.text();
    if (/\/ve\/(?:Timeout|Login_2)\.jsp/i.test(response.url) || /会话结束[\s\S]*重新登录|<title>\s*会话结束\s*<\/title>/i.test(text)) {
      throw new Error('智慧课程平台登录已失效，请重新登录');
    }
    if (!response.ok) throw new Error(`作业列表加载失败：HTTP ${response.status}`);
    return parseJson(text);
  }

  async function fetchHomeworkType(courseId, subType, signal) {
    const base = `${location.origin}/ve/back/coursePlatform/homeWork.shtml?method=getHomeWorkList&cId=${encodeURIComponent(courseId)}&subType=${subType}&page=1`;
    const fetchList = pageSize => fetchPage(`${base}&pagesize=${pageSize}`, signal);
    let data = await fetchList(10);
    const total = Number(data?.total || 0);
    if (Number.isFinite(total) && total > 10) data = await fetchList(total);
    const list = data?.courseNoteList ?? data?.list;
    const message = String(data?.ERRMSG || data?.message || data?.MSG || '').trim();
    const emptyList = list == null || list === '' || (Array.isArray(list) && list.length === 0);
    const emptyMessage = message === '没有数据' && emptyList
      && (data?.total == null || data?.total === '' || Number(data.total) === 0);
    if (emptyMessage) return [];
    if (String(data?.STATUS) !== '0') throw new Error(message || '作业列表加载失败');
    if (!Array.isArray(list)) {
      if (data?.total != null && Number(data.total) === 0) return [];
      throw new Error('作业列表响应无效');
    }
    if (Number.isFinite(total) && list.length < total) throw new Error('作业列表响应不完整');
    return list;
  }

  function isHomeworkDone(homework) {
    const status = String(homework?.subStatus ?? homework?.sub_status ?? '').trim();
    const time = String(homework?.subTime ?? homework?.sub_time ?? '').trim();
    return (status && status !== '未提交') || !!time;
  }

  async function loadCourseHomework(courseId, signal) {
    const counts = await Promise.all(TYPES.map(async (type) => {
      try {
        const list = await fetchHomeworkType(courseId, type.subType, signal);
        return {
          label: type.label,
          total: list.length,
          submitted: list.filter(isHomeworkDone).length,
          failed: false
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn(`[bjtu] 获取课程 ${courseId} 的${type.label}数量失败：`, error);
        return { label: type.label, total: 0, submitted: 0, failed: true };
      }
    }));
    return {
      counts,
      failed: counts.some((item) => item.failed)
    };
  }

  function enqueueCourse(courseId) {
    if (courseResults.has(courseId)) return courseResults.get(courseId);
    const promise = new Promise((resolve) => {
      courseQueue.push({ courseId, resolve });
    });
    courseResults.set(courseId, promise);
    pumpCourseQueue();
    return promise;
  }

  function pumpCourseQueue() {
    while (activeCourses < COURSE_CONCURRENCY && courseQueue.length) {
      const job = courseQueue.shift();
      activeCourses += 1;
      loadCourseHomework(job.courseId, null)
        .then(job.resolve, (error) => {
          console.warn('[bjtu] 获取课程作业数量失败：', error);
          job.resolve({ counts: [], failed: true });
        })
        .finally(() => {
          activeCourses -= 1;
          pumpCourseQueue();
        });
    }
  }

  function parseCourseId(item) {
    const onclick = item.getAttribute('onclick') || '';
    const match = /goPage\s*\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/.exec(onclick);
    return match ? match[2].replace(/\\(['"\\])/g, '$1').trim() : '';
  }

  function createStatsElement() {
    const stats = document.createElement('span');
    stats.className = STATS_CLASS;
    stats.textContent = LOADING_TEXT;
    stats.style.cssText = 'font-weight:normal;margin-left:8px;font-size:12px;color:#333333;white-space:normal;overflow-wrap:anywhere;word-break:break-word;';
    return stats;
  }

  function renderStats(stats, result) {
    if (!stats.isConnected) return;
    const parts = (result?.counts || [])
      .filter((item) => item.total > 0)
      .map((item) => `${item.label} ${item.submitted}/${item.total}`);
    stats.style.fontWeight = 'normal';
    if (!parts.length) {
      if (result?.failed) stats.textContent = '获取失败';
      else stats.remove();
      return;
    }
    stats.textContent = parts.join(' · ');
    if (result?.failed) stats.title = '部分作业类型获取失败';
  }

  function processCourseItem(item) {
    if (!(item instanceof HTMLElement)) return;
    alignCourseList(item);
    const courseId = parseCourseId(item);
    if (!courseId) return;
    if (item.dataset.bjtuCourseHomeworkId === courseId) return;
    const nameLine = item.querySelector('.courseInfoItem .course-text');
    if (!(nameLine instanceof HTMLElement)) return;
    const existing = nameLine.querySelector(`.${STATS_CLASS}`);
    if (existing) existing.remove();
    item.dataset.bjtuCourseHomeworkId = courseId;
    nameLine.style.whiteSpace = 'normal';
    nameLine.style.overflow = 'visible';
    nameLine.style.textOverflow = 'clip';
    nameLine.style.overflowWrap = 'anywhere';
    nameLine.style.wordBreak = 'break-word';
    nameLine.style.height = 'auto';
    const stats = createStatsElement();
    nameLine.appendChild(stats);
    enqueueCourse(courseId).then((result) => renderStats(stats, result));
  }

  function processNode(node) {
    if (!(node instanceof Element)) return;
    if (node.matches('.courseItem')) processCourseItem(node);
    node.querySelectorAll?.('.courseItem').forEach(processCourseItem);
  }

  function scanCourseItems() {
    document.querySelectorAll('.courseItem').forEach(processCourseItem);
  }

  function start() {
    ensureLayoutStyle();
    scanCourseItems();
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) processNode(node);
      }
    });
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
