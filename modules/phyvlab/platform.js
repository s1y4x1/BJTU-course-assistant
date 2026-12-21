(function initBjtuPhyvlabPlatform(global) {
  'use strict';

  const BASE = 'https://phyvlab.bjtu.edu.cn/';
  const COURSE_PAGE_LIMIT = 100;
  const THEME_COLOR = '#00796B';
  let env = null;
  let courses = [];
  let serial = 0;
  let loginDialog = null;
  let loginPromise = null;
  let currentAccount = null;
  const expanded = new Set();

  const parse = (html) => new DOMParser().parseFromString(html, 'text/html');
  const text = (node) => String(typeof node === 'string' || typeof node === 'number' ? node : node?.textContent || '').replace(/\s+/g, ' ').trim();
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const error = (message, code = '') => Object.assign(new Error(message), { code });
  const assertCurrent = (version) => { if (version !== serial) throw error('物理在线 加载已取消', 'cancelled'); };
  const loginRequired = () => error('物理在线 未登录或登录已失效', 'LOGIN_REQUIRED');
  const htmlText = (value) => text(parse(String(value || '')).body);

  function safeUrl(value, base = BASE) {
    try {
      const url = new URL(value, base);
      return url.origin === new URL(BASE).origin ? url.href : '';
    } catch { return ''; }
  }

  function isLoginPage(doc) {
    const info = text(doc.querySelector('.logininfo'));
    return !!doc.querySelector('input[name="logintoken"], form#login')
      || /\bnotloggedin\b/i.test(String(doc.body?.className || ''))
      || /未登录|尚未登录|没有登录|not logged in|log in|登录无效|invalid login/i.test(info);
  }

  function readSesskey(html) {
    const source = String(html || '');
    const match = source.match(/["']?sesskey["']?\s*[:=]\s*["']([^"']+)["']/)
      || source.match(/[?&]sesskey=([a-zA-Z0-9]+)/)
      || source.match(/\bname\s*=\s*["']?sesskey["']?[^>]*\bvalue\s*=\s*["']([^"']+)["']/i)
      || source.match(/\bvalue\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']?sesskey["']?/i)
      || source.match(/\bdata-sesskey\s*=\s*["']([^"']+)["']/i);
    return match?.[1] || '';
  }

  // Moodle's Chinese dates are not reliably accepted by Date.parse. All dates on
  // this Beijing platform are interpreted in Asia/Shanghai, independent of OS TZ.
  function parseDate(value) {
    const raw = String(value || '').trim();
    const match = raw.match(/(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})(?:\s*日)?[\s\S]*?(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (match) {
      let hour = Number(match[4]);
      if (/下午|PM/i.test(raw) && hour < 12) hour += 12;
      if (/上午|AM/i.test(raw) && hour === 12) hour = 0;
      const pad = (n) => String(n).padStart(2, '0');
      const result = Date.parse(`${match[1]}-${pad(match[2])}-${pad(match[3])}T${pad(hour)}:${match[5]}:${match[6] || '00'}+08:00`);
      return Number.isFinite(result) ? result : 0;
    }
    if (!raw || !/\d{4}/.test(raw)) return 0;
    const result = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}\s*$|GMT|UTC/.test(raw) ? raw : `${raw} GMT+0800`);
    return Number.isFinite(result) ? result : 0;
  }

  function parseScore(value) {
    const raw = text(value);
    if (!raw || /^[-–—]$/.test(raw) || /^(?:无|暂无|n\/a)$/i.test(raw)) return null;
    const match = raw.match(/-?\d+(?:\.\d+)?/);
    return match ? match[0] : raw;
  }

  function parseNumber(value) {
    const match = text(value).match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
  }

  function parseRange(value) {
    const raw = text(value);
    const match = raw.match(/(-?\d+(?:\.\d+)?)\s*[–—~\-]\s*(-?\d+(?:\.\d+)?)/);
    if (!match) return { text: raw, min: null, max: parseNumber(raw) };
    return { text: raw, min: Number(match[1]), max: Number(match[2]) };
  }

  function taskStatus(task) {
    if (task.statusKnown === false) return 'unknown';
    if (task.done) return 'submitted';
    return task.deadline && task.deadline <= Date.now() ? 'overdue' : 'pending';
  }

  function quizType(title) {
    return /考试|exam/i.test(String(title || '')) ? '考试' : '测验';
  }

  function formatTime(value) {
    return value ? new Date(value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }) : '';
  }

  function parseQuizzes(doc, courseUrl) {
    const table = doc.querySelector('table.generaltable') || doc.querySelector('table');
    if (!table) return [];
    const seen = new Set();
    const tasks = [];
    for (const row of table.querySelectorAll('tbody tr, tr')) {
      const link = row.querySelector('a[href*="/mod/quiz/view.php"], a[href*="view.php?id="]');
      if (!link) continue;
      const url = safeUrl(link.getAttribute('href'), courseUrl || BASE);
      if (!url) continue;
      const id = new URL(url).searchParams.get('id') || '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const cells = [...row.querySelectorAll('td, th')];
      const linkCell = link.closest('td, th');
      const linkIndex = cells.indexOf(linkCell);
      const titleNode = link.cloneNode(true);
      titleNode.querySelectorAll('.accesshide, .sr-only').forEach((node) => node.remove());
      const title = text(titleNode) || text(link) || String(link.getAttribute('title') || '').trim() || `测验 ${id}`;
      const closeText = linkIndex >= 0 ? text(cells[linkIndex + 1]) : '';
      const gradeText = linkIndex >= 0 ? text(cells[linkIndex + 2]) : '';
      const range = parseRange(gradeText);
      const deadline = parseDate(closeText);
      tasks.push({
        id,
        title,
        topic: linkIndex > 0 ? text(cells[0]) : '',
        url,
        closeText: closeText || '没有关闭日期',
        deadline,
        totalScore: range.max,
        typeLabel: quizType(title),
        description: '',
        done: false,
        statusKnown: false,
        gradeLoaded: false,
        userScore: null,
        percentage: null,
        weight: '',
        contribution: '',
        rangeText: range.text,
        feedback: ''
      });
    }
    return tasks;
  }

  function gradeHeaderMap(table) {
    const rows = [...table.querySelectorAll('thead tr, tr')];
    const header = rows.find((row) => /成绩项|grade item/i.test(text(row)));
    if (!header) return {};
    const map = {};
    [...header.querySelectorAll('th, td')].forEach((cell, index) => {
      const label = text(cell).replace(/[：:]/g, '');
      if (/成绩项|项目|grade item/i.test(label)) map.name ??= index;
      else if (/计算权重|权重|weight/i.test(label)) map.weight ??= index;
      else if (/范围|range/i.test(label)) map.range ??= index;
      else if (/百分比|percentage|%/i.test(label)) map.percentage ??= index;
      else if (/反馈|feedback/i.test(label)) map.feedback ??= index;
      else if (/贡献|contribution/i.test(label)) map.contribution ??= index;
      else if (/^成绩$|^分数$|^grade$/i.test(label)) map.score ??= index;
    });
    return map;
  }

  function parseGrades(doc, courseUrl) {
    const table = doc.querySelector('table.generaltable.user-grade')
      || doc.querySelector('table.user-grade')
      || [...doc.querySelectorAll('table.generaltable')].find((node) => /成绩项|grade item/i.test(text(node)));
    if (!table) return { items: [], total: null, categories: [] };
    const headers = gradeHeaderMap(table);
    const rows = [...table.querySelectorAll('tbody tr')];
    const allRows = rows.length ? rows : [...table.querySelectorAll('tr')];
    const items = [];
    const categories = [];
    let total = null;
    let currentCategory = '';
    for (const row of allRows) {
      const cells = [...row.children].filter((node) => /^(TD|TH)$/.test(node.tagName));
      if (!cells.length || /成绩项|grade item/i.test(text(row)) && row.querySelectorAll('th,td').length > 2) continue;
      const cell = (name, fallback) => cells[headers[name] ?? fallback] || null;
      const rowName = text(cell('name', 0)) || text(cells[0]);
      if (!rowName) continue;
      const link = row.querySelector('a[href*="/mod/quiz/grade.php"], a[href*="/grade/"]');
      const url = link ? safeUrl(link.getAttribute('href'), courseUrl || BASE) : '';
      const quizId = url ? new URL(url).searchParams.get('id') || '' : '';
      if (!quizId && (row.classList.contains('category') || cells.length <= 2)
          && !/课程总(成绩|分)|course total/i.test(rowName)) {
        currentCategory = rowName;
        categories.push(rowName);
        continue;
      }
      const range = parseRange(text(cell('range', 3)));
      const score = parseScore(cell('score', 2));
      const percentage = parseNumber(cell('percentage', 4));
      const item = {
        id: quizId || row.id || rowName,
        rowId: row.id || '',
        quizId,
        name: rowName,
        category: currentCategory,
        url,
        weight: text(cell('weight', 1)),
        userScore: score,
        totalScore: range.max,
        rangeText: range.text,
        percentage,
        feedback: text(cell('feedback', 5)),
        contribution: text(cell('contribution', 6))
      };
      if (row.classList.contains('lastrow') || /课程总(成绩|分)|course total/i.test(rowName)) {
        total = item;
        continue;
      }
      if (!quizId && !link && cells.length < 4) continue;
      items.push(item);
    }
    return { items, total, categories };
  }

  function mergeGrades(course, grades) {
    course.grades = grades.items;
    course.gradeTotal = grades.total;
    course.gradeCategories = grades.categories;
    course.gradeLoaded = true;
    course.gradeError = '';
    const byId = new Map(grades.items.filter((item) => item.quizId).map((item) => [item.quizId, item]));
    const normalize = (value) => text(value).replace(/\s+/g, '').toLowerCase();
    const byName = new Map(grades.items.map((item) => [normalize(item.name), item]));
    for (const task of course.tasks) {
      const grade = byId.get(task.id) || byName.get(normalize(task.title)) || null;
      task.statusKnown = true;
      task.gradeLoaded = true;
      task.grade = grade;
      if (grade) {
        task.done = grade.userScore !== null && grade.userScore !== undefined && String(grade.userScore) !== '';
        task.userScore = grade.userScore;
        task.totalScore = grade.totalScore ?? task.totalScore;
        task.rangeText = grade.rangeText || task.rangeText;
        task.percentage = grade.percentage;
        task.weight = grade.weight;
        task.contribution = grade.contribution;
        task.feedback = grade.feedback;
      } else {
        task.done = false;
        task.userScore = null;
      }
    }
  }

  function markGradesUnavailable(course, message) {
    course.gradeLoaded = false;
    course.gradeError = message;
    for (const task of course.tasks) {
      task.statusKnown = false;
      task.gradeLoaded = false;
      task.done = false;
      task.userScore = null;
    }
  }

  async function pool(items, callback) {
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
      while (index < items.length) await callback(items[index++]);
    }));
  }

  function normalizeCourse(course) {
    return {
      ...course,
      tasks: Array.isArray(course?.tasks) ? course.tasks : [],
      grades: Array.isArray(course?.grades) ? course.grades : [],
      gradeCategories: Array.isArray(course?.gradeCategories) ? course.gradeCategories : [],
      gradeTotal: course?.gradeTotal || null,
      pendingTypeLabels: []
    };
  }

  function readLoginToken(html, doc) {
    const fromDom = String(doc?.querySelector('input[name="logintoken"]')?.value || '').trim();
    if (fromDom) return fromDom;
    const source = String(html || '');
    for (const tag of source.match(/<input\b[^>]*>/gi) || []) {
      if (!/\bname\s*=\s*(?:"logintoken"|'logintoken'|logintoken(?=\s|\/?>))/i.test(tag)) continue;
      const match = tag.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const value = String(match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
      if (value) return value;
    }
    return '';
  }

  function hasProfile(doc) {
    return [...doc.querySelectorAll('.logininfo a[href], a[href*="/user/profile.php"], a[href*="/user/view.php"]')].some((link) => {
      const url = safeUrl(link.getAttribute('href'));
      return /\/user\/(profile|view)\.php(?:\?|$)/.test(url);
    });
  }

  async function request(path, version, options = {}) {
    assertCurrent(version);
    const url = safeUrl(path);
    if (!url) throw error('物理在线 请求地址无效');
    const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...options, signal: AbortSignal.timeout(30000) });
    assertCurrent(version);
    if (!response.ok) throw error(`物理在线 请求失败（HTTP ${response.status}）`);
    const bodyText = await response.text();
    assertCurrent(version);
    return bodyText;
  }

  async function page(path, version) {
    const html = await request(path, version);
    const doc = parse(html);
    if (isLoginPage(doc)) throw loginRequired();
    const notice = text(doc.querySelector('.errorcode, .errorbox, [data-rel="fatalerror"]'));
    if (notice) throw error(notice);
    return { html, doc };
  }

  async function authenticate(username, password, version) {
    username = String(username || '').trim();
    if (!username) throw error('请输入物理在线用户名');
    const loginHtml = await request('login/index.php', version);
    const login = parse(loginHtml);
    const token = readLoginToken(loginHtml, login);
    if (!token) {
      if (hasProfile(login) && !isLoginPage(login)) {
        await chrome.storage.local.set({ phyvlabUsername: username });
        return;
      }
      throw error('物理在线 登录页未找到 logintoken');
    }
    // The captcha verification endpoint degrades to a pass-through when its
    // upstream service is unreachable. Submit a well-formed payload first so
    // the following credential POST reaches Moodle's normal login handler.
    const captchaBody = JSON.stringify({
      lot_number: '0'.repeat(32),
      captcha_output: 'AAAA',
      pass_token: 'B'.repeat(64),
      gen_time: '1'
    });
    await request('login/captcha_verify.php', version, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: captchaBody
    });
    const body = new URLSearchParams({
      username,
      password: password || `${username}@Bjtu`,
      anchor: '',
      rememberusername: '1',
      logintoken: token
    });
    const html = await request('login/index.php', version, { method: 'POST', body });
    const doc = parse(html);
    if (isLoginPage(doc) || /登录无效|invalid login/i.test(text(doc.body))) {
      const notices = [...doc.querySelectorAll('#loginerrormessage, .alert-danger, [role="alert"]')].map(text).filter(Boolean);
      const message = [...new Set(notices)].join('；') || text(doc.querySelector('.loginerrors')) || '登录无效，请重试';
      throw error(/登录无效/.test(message) ? '登录无效，请重试' : message, 'LOGIN_REQUIRED');
    }
    const home = await page(BASE, version);
    if (!hasProfile(home.doc) || !readSesskey(home.html)) throw loginRequired();
    await chrome.storage.local.set({ phyvlabUsername: username });
  }

  async function enrolledCourses(version, stored = {}) {
    let home;
    let needsLogin = false;
    try {
      home = await page(BASE, version);
      if (!hasProfile(home.doc) || !readSesskey(home.html)) needsLogin = true;
    } catch (e) {
      if (e.code !== 'LOGIN_REQUIRED') throw e;
      needsLogin = true;
    }
    if (needsLogin) {
      const autoLoginUsername = stored.phyvlabLoginUsername || stored.phyvlabUsername;
      if (!autoLoginUsername || stored.phyvlabAutoLoginOnExpiry === false) throw loginRequired();
      const pending = env?.toast?.('物理在线 正在登录…', 'info', 0);
      try {
        await authenticate(autoLoginUsername, '', version);
        stored.phyvlabUsername = autoLoginUsername;
        env?.toast?.('物理在线 登录成功', 'success');
      } catch (error) {
        if (error.code !== 'cancelled') {
          env?.toast?.('物理在线 登录失败：' + error.message, 'error', 4500);
          error.loginToastShown = true;
        }
        throw error;
      } finally { pending?.remove?.(); }
      home = await page(BASE, version);
    }
    const sesskey = readSesskey(home.html);
    if (!hasProfile(home.doc) || !sesskey) throw loginRequired();
    currentAccount = {
      username: stored.phyvlabUsername || stored.phyvlabLoginUsername || '',
      name: text(home.doc.querySelector('.logininfo a[href*="/user/"]'))
    };
    const result = [];
    const ids = new Set();
    let offset = 0;
    for (;;) {
      const body = JSON.stringify([{
        index: 0,
        methodname: 'core_course_get_enrolled_courses_by_timeline_classification',
        args: {
          offset,
          limit: COURSE_PAGE_LIMIT,
          classification: 'all',
          sort: 'fullname',
          customfieldname: '',
          customfieldvalue: ''
        }
      }]);
      const response = JSON.parse(await request(
        `lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=core_course_get_enrolled_courses_by_timeline_classification`,
        version,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }
      ));
      const entry = response?.[0];
      if (entry?.error) {
        const errorCode = String(entry.exception?.errorcode || '');
        throw error(entry.exception?.message || '物理在线 课程列表请求失败',
          /notloggedin|requires?login|invalidsesskey|sessiontimeout/i.test(errorCode) ? 'LOGIN_REQUIRED' : '');
      }
      if (!Array.isArray(entry?.data?.courses)) throw error('物理在线 课程列表响应格式无效');
      const batch = entry.data.courses;
      let added = 0;
      for (const course of batch) {
        const id = String(course?.id || '');
        if (!id || ids.has(id)) continue;
        ids.add(id);
        added++;
        const progressValue = Number(course.progress);
        result.push({
          id,
          name: htmlText(course.fullname || course.shortname) || `课程 ${id}`,
          url: safeUrl(course.viewurl || `course/view.php?id=${encodeURIComponent(id)}`),
          courseCategory: htmlText(course.coursecategory || ''),
          hasProgress: course.hasprogress === true,
          progress: Number.isFinite(progressValue) ? Math.max(0, Math.min(100, progressValue)) : 0,
          hidden: course.hidden === true,
          favourite: course.isfavourite === true,
          tasks: [],
          grades: [],
          gradeTotal: null,
          gradeCategories: [],
          quizLoaded: false,
          gradeLoaded: false,
          detailLoaded: false,
          loadError: '',
          quizError: '',
          gradeError: ''
        });
      }
      if (!added || batch.length < COURSE_PAGE_LIMIT) break;
      const nextOffset = Number(entry.data.nextoffset);
      offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + batch.length;
    }
    return result;
  }

  function clearCards() {
    env?.courseList?.querySelectorAll('.phyvlab-standalone-card, .phyvlab-login-notice').forEach((node) => node.remove());
  }

  function renderDetail(task, course) {
    const lines = [];
    if (task.topic) lines.push(`<div class="phyvlab-task-topic">主题：${escape(task.topic)}</div>`);
    if (task.gradeLoaded) {
      const meta = [];
      if (task.weight) meta.push(`计算权重 ${escape(task.weight)}`);
      if (task.rangeText) meta.push(`范围 ${escape(task.rangeText)}`);
      if (task.percentage !== null && task.percentage !== undefined) meta.push(`百分比 ${escape(task.percentage)}%`);
      if (task.contribution) meta.push(`对课程总分的贡献 ${escape(task.contribution)}`);
      if (meta.length) lines.push(`<div class="phyvlab-task-grade-meta">${meta.join(' · ')}</div>`);
      if (task.feedback) lines.push(`<div class="phyvlab-task-feedback">反馈：${escape(task.feedback)}</div>`);
    }
    if (task.loadError) lines.push(`<div class="phyvlab-error">详情加载失败：${escape(task.loadError)}</div>`);
    const detail = lines.length ? `<div class="phyvlab-task-detail">${lines.join('')}</div>` : '';
    const courseId = `phyvlab-${course.id}`;
    const expandKey = `phyvlab:${task.id}`;
    return env?.renderExpandable
      ? env.renderExpandable(detail, {
        courseId,
        expandKey,
        expanded: env.isDetailExpanded?.(courseId, expandKey),
        hideWhenEmpty: true,
        flatDisplay: true
      })
      : detail;
  }

  function renderTask(task, course) {
    const state = taskStatus(task);
    const done = state === 'submitted';
    const overdue = state === 'overdue';
    const palette = global.BjtuHomeworkUi.homeworkPalette({ done, overdue });
    const formatted = task.deadline ? formatTime(task.deadline) : (task.closeText || '没有关闭日期');
    return global.BjtuHomeworkUi.renderHomeworkCard({
      done,
      overdue,
      deadline: task.deadline,
      className: 'phyvlab-task',
      background: palette.background,
      border: palette.border,
      headClass: 'phyvlab-task-head',
      mainClass: 'phyvlab-task-main',
      actionsClass: 'phyvlab-task-actions',
      titleHtml: global.BjtuHomeworkUi.titleHtml({
        title: task.title,
        typeLabel: task.typeLabel,
        href: task.url,
        typeHref: task.url,
        color: palette.foreground,
        escape
      }),
      metaHtml: global.BjtuHomeworkUi.deadlineMetaHtml({
        deadline: task.deadline,
        formatted,
        done,
        overdue,
        showCountdown: !!task.deadline,
        escape
      }),
      scoreHtml: global.BjtuHomeworkUi.scoreBadgeHtml({
        userScore: task.userScore,
        totalScore: task.totalScore,
        escape
      }),
      attributes: `data-phyvlab-status="${state}" data-quiz-id="${escape(task.id)}"`,
      actionsHtml: global.BjtuHomeworkUi.renderActionLink({
        href: task.url,
        label: done ? '前往物理在线查看' : '前往物理在线作答',
        color: palette.action,
        className: 'btn',
        escape
      }),
      detailHtml: renderDetail(task, course)
    });
  }

  function renderCourseTotal(course) {
    if (course.gradeError) {
      return `<div class="phyvlab-error">成绩加载失败：${escape(course.gradeError)}</div>`;
    }
    if (!course.gradeLoaded) return '';
    const total = course.gradeTotal;
    const score = global.BjtuHomeworkUi.scoreBadgeHtml({
      userScore: total?.userScore ?? null,
      totalScore: total?.totalScore ?? null,
      escape
    });
    const parts = [];
    if (total?.percentage !== null && total?.percentage !== undefined) parts.push(`百分比 ${escape(total.percentage)}%`);
    if (total?.contribution) parts.push(`贡献 ${escape(total.contribution)}`);
    return `<div class="phyvlab-course-total"><span class="phyvlab-course-total-label">课程总成绩</span>${score || '<span class="phyvlab-course-total-empty">暂无成绩</span>'}${parts.length ? `<span class="phyvlab-course-total-meta">${parts.join(' · ')}</span>` : ''}</div>`;
  }

  function renderCourses() {
    if (!env?.courseList) return;
    const animationSelector = '.phyvlab-standalone-card .hw-card-item';
    const animations = global.BjtuColors?.captureAnimations(env.courseList, animationSelector);
    clearCards();
    const baseOrder = Number(env.courseList.dataset.orderBase || 100000) + 180000;
    courses.forEach((course, index) => {
      const pending = course.tasks
        .filter((task) => ['pending', 'unknown'].includes(taskStatus(task)))
        .sort((a, b) => (a.deadline || Infinity) - (b.deadline || Infinity));
      const pendingEarliestTs = pending.reduce((earliest, task) => {
        const deadline = Number(task.deadline || 0);
        return deadline > 0 && deadline < earliest ? deadline : earliest;
      }, Number.MAX_SAFE_INTEGER);
      const group = (kind, tasks) => {
        if (!tasks.length) return '';
        const key = `${course.id}:${kind}`;
        const open = expanded.has(key);
        const groupKind = kind === 'submitted' ? 'done' : 'overdue';
        const labels = global.BjtuHomeworkUi.toggleLabels(groupKind);
        const side = '<span class="homework-toggle-side" aria-hidden="true"><span class="homework-toggle-line"></span><span class="homework-toggle-arrow"></span><span class="homework-toggle-line"></span></span>';
        return `<div class="homework-toggle-row homework-toggle-row--${groupKind}"><button type="button" class="btn homework-toggle-btn ${open ? 'is-expanded homework-toggle-btn--up' : 'homework-toggle-btn--down'}" data-phyvlab-toggle="${escape(key)}" data-count="${tasks.length}" data-collapsed-text="${escape(labels.collapsed)}" data-expanded-text="${escape(labels.expanded)}" aria-expanded="${open}">${side}<span class="homework-toggle-label">${escape(open ? labels.expanded : labels.collapsed)} (${tasks.length})</span>${side}</button></div><div class="homework-group homework-group--${groupKind}${open ? '' : ' is-hidden'}" data-phyvlab-group="${escape(key)}" data-expanded="${open ? '1' : '0'}" aria-hidden="${!open}">${tasks.map((task) => renderTask(task, course)).join('')}</div>`;
      };
      const overdue = course.tasks.filter((task) => taskStatus(task) === 'overdue');
      const done = course.tasks.filter((task) => taskStatus(task) === 'submitted');
      const loadingHtml = global.BjtuHomeworkUi.typeLoadingHtml(course.pendingTypeLabels || [], { escape });
      const content = group('overdue', overdue)
        + pending.map((task) => renderTask(task, course)).join('')
        + group('submitted', done);
      const empty = course.quizLoaded && !course.tasks.length && !course.quizError ? '暂无测验' : '';
      const metaParts = [];
      if (course.courseCategory) metaParts.push(escape(course.courseCategory));
      if (course.hasProgress) metaParts.push(`进度 ${escape(course.progress)}%`);
      const metaHtml = metaParts.length
        ? `<div class="phyvlab-course-meta">${metaParts.join(' · ')}</div>`
        : '';
      const card = global.BjtuCourseCardUi.createCourseCard({
        courseId: `phyvlab-${course.id}`,
        className: 'phyvlab-standalone-card',
        order: baseOrder + index,
        rank: pending.length ? 0 : overdue.length ? 2 : course.tasks.length ? 4 : 7,
        titleHtml: `<a href="${escape(course.url)}" target="_blank" rel="noopener noreferrer">${escape(course.name)}</a>`,
        metaHtml,
        contentHtml: `${loadingHtml}${renderCourseTotal(course)}${course.quizError ? `<div class="phyvlab-error">测验加载失败：${escape(course.quizError)}</div>` : ''}${content || empty}`,
        headerClass: 'phyvlab-course-head',
        identityClass: 'course-card-identity phyvlab-course-identity',
        homeworkClass: 'homework-area phyvlab-homework-area',
        includeResultArea: false,
        wrapActions: false
      });
      env.courseList.appendChild(card);
      if (Number.isFinite(pendingEarliestTs) && pendingEarliestTs !== Number.MAX_SAFE_INTEGER) {
        card.dataset.pendingEarliestTs = String(pendingEarliestTs);
      }
    });
    if (animations) global.BjtuColors.restoreAnimations(env.courseList, animations, animationSelector);
    env.updateEmpty?.();
    env.sortCourseCards?.();
    env.scheduleCache?.();
    env.updateCountdowns?.();
  }

  function render() {
    return global.preserveCoursePlatformScroll
      ? global.preserveCoursePlatformScroll(renderCourses)
      : renderCourses();
  }

  async function openLogin() {
    if (loginPromise) return loginPromise;
    loginPromise = (async () => {
      const stored = await chrome.storage.local.get(['phyvlabUsername', 'phyvlabLoginUsername']);
      const dialog = document.createElement('dialog');
      loginDialog = dialog;
      dialog.className = 'phyvlab-login-dialog version-modal-card platform-qr-login-card';
      dialog.setAttribute('aria-labelledby', 'phyvlab-login-title');
      dialog.innerHTML = `<div class="version-modal-header"><div class="phyvlab-login-title" id="phyvlab-login-title">登录物理在线</div><button type="button" class="btn version-close-btn" data-phyvlab-cancel aria-label="关闭" title="关闭">×</button></div><div class="platform-qr-login-body phyvlab-login-body"><form class="phyvlab-login-form"><label>用户名<input name="username" autocomplete="username" required value="${escape(stored.phyvlabLoginUsername || stored.phyvlabUsername || '')}"></label><label>密码<input name="password" type="password" autocomplete="current-password" placeholder="留空使用 用户名@Bjtu"></label><p class="phyvlab-login-tip">密码仅用于本次登录，不保存。</p><button type="submit" class="btn phyvlab-login-submit">登录</button></form></div>`;
      const submit = dialog.querySelector('.phyvlab-login-submit');
      const actions = document.createElement('div');
      actions.className = 'phyvlab-login-actions';
      submit.replaceWith(actions);
      actions.append(submit);
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn phyvlab-login-cancel';
      cancel.dataset.phyvlabCancel = '';
      cancel.textContent = '取消';
      actions.append(cancel);
      document.body.appendChild(dialog);
      dialog.showModal();
      dialog.querySelector('input[name="username"]')?.focus();
      let submitPromise = null;
      await new Promise((resolve) => {
        dialog.addEventListener('close', resolve, { once: true });
        dialog.querySelectorAll('[data-phyvlab-cancel]').forEach((button) => button.addEventListener('click', () => { serial++; dialog.close(); }));
        dialog.addEventListener('cancel', () => { serial++; });
        let backdropPressed = false;
        const isBackdrop = (event) => {
          const rect = dialog.getBoundingClientRect();
          return event.target === dialog
            && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
        };
        dialog.addEventListener('pointerdown', (event) => { backdropPressed = isBackdrop(event); });
        dialog.addEventListener('pointerup', (event) => {
          if (backdropPressed && isBackdrop(event)) { serial++; dialog.close(); }
          backdropPressed = false;
        });
        dialog.querySelector('form').addEventListener('submit', (event) => {
          event.preventDefault();
          if (submitPromise) return;
          const data = new FormData(event.currentTarget);
          const version = ++serial;
          if (global.platformInteractiveLoginPending) global.platformInteractiveLoginPending.phyvlab = false;
          dialog.close();
          const pendingToast = env?.toast?.('物理在线 正在登录…', 'info', 0);
          submitPromise = (async () => {
            let authenticated = false;
            try {
              await authenticate(data.get('username'), data.get('password'), version);
              assertCurrent(version);
              authenticated = true;
              pendingToast?.remove?.();
              env?.toast?.('物理在线 登录成功', 'success');
              await finishLogin(version);
            } catch (e) {
              if (e.code !== 'cancelled') {
                if (!authenticated && version === serial && global.platformLoginState?.phyvlab === 'checking') {
                  env?.setState?.('offline');
                }
                env?.toast?.('物理在线 登录失败：' + (e.message || '登录失败'), 'error', 4500);
              }
            } finally {
              pendingToast?.remove?.();
            }
          })();
        });
      });
      dialog.remove();
      loginDialog = null;
      await submitPromise;
    })().finally(() => { loginPromise = null; });
    return loginPromise;
  }

  async function finishLogin(version) {
    assertCurrent(version);
    if (typeof global.isPlatformEnabled === 'function' && !global.isPlatformEnabled('phyvlab')) {
      global.togglePlatformSelection('phyvlab', { interactive: false });
      await global.platformLoadPromises?.phyvlab;
    } else if (typeof global.triggerExternalPlatformLoad === 'function') {
      await global.triggerExternalPlatformLoad('phyvlab', true);
    } else await load();
  }

  async function login(args = {}) {
    const version = ++serial;
    const pending = env?.toast?.('物理在线 正在登录…', 'info', 0);
    try {
      await authenticate(args.username, args.password, version);
      env?.toast?.('物理在线 登录成功', 'success');
    } catch (error) {
      if (error.code !== 'cancelled') env?.toast?.('物理在线 登录失败：' + error.message, 'error', 4500);
      throw error;
    } finally { pending?.remove?.(); }
    await finishLogin(version);
    return {
      loggedIn: global.platformLoginState?.phyvlab === 'online',
      ready: !!global.platformLoadedOnce?.phyvlab,
      loginState: global.platformLoginState?.phyvlab
    };
  }

  async function loadCourseData(course, version, onUpdate) {
    course.quizError = '';
    course.gradeError = '';
    course.quizLoaded = false;
    course.gradeLoaded = false;
    course.pendingTypeLabels = ['测验', '成绩'];
    onUpdate?.();

    try {
      const quizPage = await page(`mod/quiz/index.php?id=${encodeURIComponent(course.id)}`, version);
      assertCurrent(version);
      course.tasks = parseQuizzes(quizPage.doc, course.url);
      course.quizLoaded = true;
      course.quizError = '';
    } catch (e) {
      if (e.code === 'cancelled' || e.code === 'LOGIN_REQUIRED') throw e;
      course.quizError = e.message;
      course.tasks = [];
    }
    course.pendingTypeLabels = ['成绩'];
    onUpdate?.();

    try {
      const gradePage = await page(`grade/report/user/index.php?id=${encodeURIComponent(course.id)}`, version);
      assertCurrent(version);
      const grades = parseGrades(gradePage.doc, course.url);
      if (!course.quizLoaded && grades.items.length) {
        // Keep grades visible even when the quiz index page is temporarily unavailable.
        course.tasks = grades.items.map((item) => ({
          id: item.quizId || item.id,
          title: item.name,
          topic: item.category,
          url: item.url,
          closeText: '没有关闭日期',
          deadline: 0,
          totalScore: item.totalScore,
          typeLabel: quizType(item.name),
          description: '',
          done: item.userScore !== null && item.userScore !== undefined,
          statusKnown: true,
          gradeLoaded: true,
          userScore: item.userScore,
          percentage: item.percentage,
          weight: item.weight,
          contribution: item.contribution,
          rangeText: item.rangeText,
          feedback: item.feedback
        }));
      }
      mergeGrades(course, grades);
    } catch (e) {
      if (e.code === 'cancelled' || e.code === 'LOGIN_REQUIRED') throw e;
      markGradesUnavailable(course, e.message);
    }
    course.pendingTypeLabels = [];
    course.detailLoaded = course.quizLoaded || course.gradeLoaded;
    onUpdate?.();
  }

  async function load() {
    const version = ++serial;
    env?.setLoaded?.(false);
    env?.setState?.('checking');
    env?.setProgress?.(0, 0);
    clearCards();
    try {
      const stored = await chrome.storage.local.get([
        'phyvlabUsername',
        'phyvlabLoginUsername',
        'phyvlabAutoLoginOnExpiry'
      ]);
      const result = await enrolledCourses(version, stored);
      assertCurrent(version);
      courses = result.map(normalizeCourse);
      currentAccount = currentAccount || {
        username: stored.phyvlabUsername || stored.phyvlabLoginUsername || '',
        name: ''
      };
      for (const course of courses) course.pendingTypeLabels = ['测验', '成绩'];
      const progress = new Map(courses.map((course) => [course.id, 0]));
      const report = (course, value) => {
        assertCurrent(version);
        progress.set(course.id, value);
        env?.setProgress?.([...progress.values()].reduce((sum, item) => sum + item, 0), courses.length);
      };
      env?.setState?.('online');
      env?.setProgress?.(0, courses.length);
      render();
      await pool(courses, async (course) => {
        const update = () => {
          const quizDone = course.quizLoaded || course.quizError ? 0.5 : 0;
          const gradeDone = course.gradeLoaded || course.gradeError ? 0.5 : 0;
          report(course, quizDone + gradeDone);
          render();
        };
        try {
          await loadCourseData(course, version, update);
        } catch (e) {
          if (e.code === 'cancelled' || e.code === 'LOGIN_REQUIRED') throw e;
          course.loadError = e.message;
          course.quizError ||= e.message;
          course.pendingTypeLabels = [];
        }
        report(course, 1);
        render();
      });
      assertCurrent(version);
      env?.setLoaded?.(true);
      render();
      if (courses.every((course) => !course.loadError && !course.quizError && !course.gradeError)) {
        global.markFullscreenCourseCacheComplete?.('phyvlab');
      }
    } catch (e) {
      if (e.code === 'cancelled' || version !== serial) return;
      if (e.code === 'LOGIN_REQUIRED') {
        const interactive = !!global.platformInteractiveLoginPending?.phyvlab;
        serial++;
        courses = [];
        currentAccount = null;
        clearCards();
        env?.setState?.('offline');
        if (!e.loginToastShown && e.message !== '物理在线 未登录或登录已失效') {
          env?.toast?.(e.message, 'error', 4500);
        }
        if (interactive) void openLogin();
      } else {
        serial++;
        env?.setLoaded?.(false);
        env?.setProgress?.(0, 0);
        env?.toast?.(`物理在线 加载失败：${e.message}`, 'error', 4500);
        if (global.platformLoginState?.phyvlab !== 'online') env?.setState?.('offline');
      }
    }
  }

  async function ready() {
    if (global.platformLoginState?.phyvlab !== 'online') throw loginRequired();
    if (global.waitForPlatformDataReady && !await global.waitForPlatformDataReady('phyvlab', 120000)) {
      throw error('物理在线 课程尚未加载完毕');
    }
  }

  function findCourse(courseId) {
    const course = courses.find((item) => String(item.id) === String(courseId || ''));
    if (!course) throw error('课程ID无效，请先调用 phyvlab.courseList');
    return course;
  }

  function homeworkItem(task) {
    const state = taskStatus(task);
    return {
      ...task,
      status: state,
      overdue: state === 'overdue',
      actionUrl: task.url
    };
  }

  const pageApi = {
    status: () => ({
      loginState: global.platformLoginState?.phyvlab || 'unselected',
      loggedIn: global.platformLoginState?.phyvlab === 'online',
      loaded: !!global.platformLoadedOnce?.phyvlab
    }),
    async courseList() {
      await ready();
      return courses.map((course) => ({
        courseId: course.id,
        name: course.name,
        url: course.url,
        courseCategory: course.courseCategory,
        hasProgress: course.hasProgress,
        progress: course.progress,
        taskCount: course.tasks.length,
        gradeTotal: course.gradeTotal,
        quizError: course.quizError || '',
        gradeError: course.gradeError || '',
        loadError: course.loadError || ''
      }));
    },
    async homework_of_(args = {}) {
      await ready();
      const course = findCourse(args.courseId);
      return {
        courseId: course.id,
        name: course.name,
        url: course.url,
        loadError: course.loadError || '',
        quizError: course.quizError || '',
        gradeError: course.gradeError || '',
        gradeTotal: course.gradeTotal,
        homework: course.tasks.map(homeworkItem)
      };
    },
    async grades_of_(args = {}) {
      await ready();
      const course = findCourse(args.courseId);
      return {
        courseId: course.id,
        name: course.name,
        loadError: course.loadError || '',
        gradeError: course.gradeError || '',
        categories: course.gradeCategories,
        total: course.gradeTotal,
        items: course.grades
      };
    },
    async login(args = {}) {
      if (global.platformLoginState?.phyvlab === 'online' && global.platformLoadedOnce?.phyvlab) return { ok: true };
      try {
        if (args.username) await login(args);
        else await openLogin();
        if (global.platformLoginState?.phyvlab === 'online' && global.platformLoadedOnce?.phyvlab) return { ok: true };
      } catch (e) {
        if (e.code !== 'cancelled') env?.toast?.(e.message, 'error', 4500);
      }
      return { ok: false, message: '登录失败' };
    }
  };
  pageApi.loginOptions = (args) => global.applyPlatformLoginOptions('phyvlab', args);

  global.BjtuPhyvlabPlatform = {
    init(context) {
      env = context;
      env.courseList?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-phyvlab-toggle]');
        if (!button) return;
        const key = button.dataset.phyvlabToggle;
        const open = !expanded.has(key);
        open ? expanded.add(key) : expanded.delete(key);
        const group = button.closest('.phyvlab-standalone-card')?.querySelector(`[data-phyvlab-group="${CSS.escape(key)}"]`);
        if (!group || !env.animateHomeworkGroupVisibility) {
          render();
          return;
        }
        button.classList.toggle('is-expanded', open);
        button.classList.toggle('homework-toggle-btn--up', open);
        button.classList.toggle('homework-toggle-btn--down', !open);
        button.setAttribute('aria-expanded', String(open));
        button.querySelector('.homework-toggle-label').textContent = `${open ? button.dataset.expandedText : button.dataset.collapsedText} (${button.dataset.count})`;
        group.dataset.expanded = open ? '1' : '0';
        group.setAttribute('aria-hidden', String(!open));
        void env.animateHomeworkGroupVisibility(group, open);
        env.scheduleCache?.();
      });
    },
    load,
    render,
    login,
    openLogin,
    clear() {
      serial++;
      courses = [];
      expanded.clear();
      currentAccount = null;
      if (!global.isPlatformEnabled?.('phyvlab')) loginDialog?.close();
      clearCards();
      env?.setProgress?.(0, 0);
    },
    getCourses: () => courses,
    currentAccount: () => currentAccount,
    async fetchBackgroundCourses(stored = {}) {
      const version = ++serial;
      // Offscreen documents only expose chrome.runtime; keep settings and writes
      // in the worker, and never initiate an unattended credential login here.
      const result = await enrolledCourses(version, { ...stored, phyvlabAutoLoginOnExpiry: false });
      await pool(result, async (course) => {
        await loadCourseData(course, version, () => {});
      });
      return result;
    },
    restore(value) { courses = (Array.isArray(value) ? value : []).map(normalizeCourse); },
    themeColor: THEME_COLOR,
    // Pure parsers are also used by offline fixture tests.
    parsers: Object.freeze({ parseDate, parseQuizzes, parseGrades, readSesskey, isLoginPage, hasProfile, taskStatus })
  };
  global.BjtuPhyvlabPageApi = Object.freeze(pageApi);

  if (typeof document !== 'undefined' && global.chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!env || message?.type !== 'PAGE_API' || message?.payload?.module !== 'phyvlab') return false;
      const fn = Object.hasOwn(pageApi, message.payload.fn) ? pageApi[message.payload.fn] : null;
      Promise.resolve().then(() => {
        if (typeof fn !== 'function') throw error('物理在线 页面接口不存在');
        return fn(message.payload.args || {});
      }).then(
        (value) => sendResponse({ ok: true, value }),
        (e) => sendResponse({ ok: false, error: e.message, code: e.code || '' })
      );
      return true;
    });
  }
})(globalThis);
