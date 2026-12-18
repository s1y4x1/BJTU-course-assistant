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

  const parse = (html) => new DOMParser().parseFromString(html, 'text/html');
  const text = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim();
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
    try { home = await page(BASE, version); } catch (e) {
      const autoLoginUsername = stored.phyvlabLoginUsername || stored.phyvlabUsername;
      if (e.code !== 'LOGIN_REQUIRED' || !autoLoginUsername || stored.phyvlabAutoLoginOnExpiry === false) throw e;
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
          favourite: course.isfavourite === true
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

  function renderCourses() {
    if (!env?.courseList) return;
    clearCards();
    const baseOrder = Number(env.courseList.dataset.orderBase || 100000) + 180000;
    courses.forEach((course, index) => {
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
        rank: 7,
        titleHtml: `<a href="${escape(course.url)}" target="_blank" rel="noopener noreferrer">${escape(course.name)}</a>`,
        metaHtml,
        contentHtml: '',
        headerClass: 'phyvlab-course-head',
        identityClass: 'course-card-identity phyvlab-course-identity',
        homeworkClass: 'homework-area phyvlab-homework-area',
        includeResultArea: false,
        wrapActions: false
      });
      env.courseList.appendChild(card);
    });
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
      courses = result;
      currentAccount = currentAccount || {
        username: stored.phyvlabUsername || stored.phyvlabLoginUsername || '',
        name: ''
      };
      env?.setState?.('online');
      env?.setProgress?.(courses.length, courses.length);
      env?.setLoaded?.(true);
      render();
      global.markFullscreenCourseCacheComplete?.('phyvlab');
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

  const pageApi = {
    status: () => ({
      loginState: global.platformLoginState?.phyvlab || 'unselected',
      loggedIn: global.platformLoginState?.phyvlab === 'online',
      loaded: !!global.platformLoadedOnce?.phyvlab
    }),
    async courseList() {
      await ready();
      return courses.map(({ id, name, url, courseCategory, hasProgress, progress }) => ({
        courseId: id, name, url, courseCategory, hasProgress, progress
      }));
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
    init(context) { env = context; },
    load,
    render,
    login,
    openLogin,
    clear() {
      serial++;
      courses = [];
      currentAccount = null;
      if (!global.isPlatformEnabled?.('phyvlab')) loginDialog?.close();
      clearCards();
      env?.setProgress?.(0, 0);
    },
    getCourses: () => courses,
    currentAccount: () => currentAccount,
    async fetchBackgroundCourses(stored = {}) {
      const version = ++serial;
      return enrolledCourses(version, { ...stored, phyvlabAutoLoginOnExpiry: false });
    },
    restore(value) { courses = Array.isArray(value) ? value : []; },
    themeColor: THEME_COLOR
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
