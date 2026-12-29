(function initBjtuAppSplash(global) {
  'use strict';

  const root = document.documentElement;
  let enabled = false;
  let finished = false;
  let hideTimer = 0;
  let activeOverlay = null;
  let activeTransitionEnd = null;
  let documentDismissBound = false;

  const getOverlay = () => document.getElementById('app-splash');
  const tasks = new Map();
  const skipped = new Set();
  const updateOnly = ['1','2'].includes(new URLSearchParams(global.location.search).get('autoUpdate'));
  let modulesDetected = false;
  let history = {};
  let ready = false;
  let completed = false;
  let displayedProgress = 0;
  let targetProgress = 0;
  let progressFrame = 0;
  let progressLastFrameTime = 0;
  const PROGRESS_TIME_CONSTANT_MS = 180;
  const PROGRESS_EPSILON = 0.001;

  function applyProgress(value) {
    const progressEl = document.getElementById('app-splash-progress');
    if (progressEl) progressEl.value = value;
    getOverlay()?.style.setProperty('--splash-progress', value);
  }

  function cancelProgressAnimation() {
    if (progressFrame) cancelAnimationFrame(progressFrame);
    progressFrame = 0;
    progressLastFrameTime = 0;
  }

  function stepProgress(now) {
    progressFrame = 0;
    const dt = Math.max(0, now - progressLastFrameTime);
    progressLastFrameTime = now;
    const alpha = 1 - Math.exp(-dt / PROGRESS_TIME_CONSTANT_MS);
    displayedProgress += (targetProgress - displayedProgress) * alpha;
    if (targetProgress - displayedProgress <= PROGRESS_EPSILON) {
      displayedProgress = targetProgress;
      progressLastFrameTime = 0;
      applyProgress(displayedProgress);
      return;
    }
    applyProgress(displayedProgress);
    progressFrame = requestAnimationFrame(stepProgress);
  }

  function updateProgress(target) {
    targetProgress = target;
    if (globalThis.BjtuMotion?.isEnabled?.() === false) {
      cancelProgressAnimation();
      displayedProgress = target;
      applyProgress(displayedProgress);
      return;
    }
    if (target <= displayedProgress) {
      cancelProgressAnimation();
      displayedProgress = target;
      applyProgress(displayedProgress);
      return;
    }
    if (!progressFrame) {
      progressLastFrameTime = performance.now();
      progressFrame = requestAnimationFrame(stepProgress);
    }
  }

  function render() {
    if (!ready || !enabled || finished) return;
    const list = document.getElementById('app-splash-tasks');
    if (!list) return;
    let total = 0, done = 0;
    for (const [id, task] of tasks) {
      if (!task.node) {
        const node = task.node = document.createElement('span');
        node.textContent = task.label;
        if (task.group === 'module') {
          node.style.setProperty('--accent', 'var(--bjtu-color-platform' + id[0].toUpperCase() + id.slice(1) + ',#1976d2)');
        }
        list.append(node);
      }
      if (task.node.dataset.state !== task.state) {
        task.node.dataset.state = task.state;
        task.node.title = task.error || task.label;
      }
      // Freeze weights for this launch, including the fallback for new tasks.
      if (!task.weight) {
        const samples = Object.values(history).filter(item => Number.isFinite(item?.ms) && item.ms > 0);
        const peers = samples.filter(item => item.group === task.group);
        const pool = peers.length ? peers : samples;
        const previous = history[id]?.ms;
        task.weight = Number.isFinite(previous) && previous > 0 ? previous
          : pool.length ? pool.reduce((sum,item) => sum + item.ms, 0) / pool.length : 1;
      }
      total += task.weight;
      if (task.state === 'done' || task.state === 'failed') done += task.weight;
    }
    const progress = total ? done / total : 0;
    updateProgress(progress);
  }

  function plan(labels, group = 'setup') {
    if (completed) return;
    for (const [id,label] of Object.entries(labels)) {
      const task = tasks.get(id);
      if (!task) tasks.set(id, {label, group, state:'waiting'});
      else if (task.label !== label) {
        task.label = label;
        if (task.node) task.node.textContent = label;
      }
    }
    render();
  }

  function skip(...ids) {
    for (const id of ids) {
      skipped.add(id);
      const task = tasks.get(id);
      if (task?.state !== 'waiting') continue;
      task.node?.remove();
      tasks.delete(id);
    }
    render();
  }

  function detectModules(labels) {
    modulesDetected = true;
    const missing = [];
    for (const [id, task] of tasks) {
      if (task.group === 'module' && !Object.hasOwn(labels,id)) missing.push(id);
    }
    if (!labels.ve) missing.push('veSession','veCourses','veResources');
    skip(...missing);
    plan(labels, 'module');
  }

  function start(id, label, group) {
    if (completed) return;
    if (!tasks.has(id)) plan({[id]:label}, group);
    const task = tasks.get(id);
    if (task?.state !== 'waiting') return;
    task.state = 'running';
    const before = performance.now();
    render();
    return error => {
      if (completed || task.state !== 'running') return;
      if (error) task.error = String(error.message || error);
      else task.ms = Math.max(1, performance.now() - before);
      task.state = error ? 'failed' : 'done';
      render();
    };
  }

  function track(id, promise, label, group) {
    const end = start(id, label, group);
    if (end) Promise.resolve(promise).then(() => end(), error => end(error || '加载失败'));
    return promise;
  }

  function saveTimings() {
    if (!enabled || updateOnly || !global.chrome?.storage?.local) return;
    const next = {...history};
    for (const [id,task] of tasks) {
      if (!task.ms) continue;
      const previous = history[id]?.ms;
      next[id] = {group:task.group, ms:previous ? previous * .7 + task.ms * .3 : task.ms};
    }
    const splashLastTasks = Array.from(tasks, ([id,{label,group}]) => ({id,label,group}));
    void global.chrome.storage.local.set({splashTaskTimings:next, splashLastTasks}).catch(console.warn);
  }

  function removeOverlay() {
    clearTimeout(hideTimer);
    hideTimer = 0;
    cancelProgressAnimation();
    if (completed && targetProgress >= 1 && displayedProgress !== targetProgress) {
      displayedProgress = targetProgress;
      applyProgress(displayedProgress);
    }
    if (activeOverlay && activeTransitionEnd) {
      activeOverlay.removeEventListener('transitionend', activeTransitionEnd);
    }
    activeOverlay = null;
    activeTransitionEnd = null;
    root.classList.remove('app-splash-enabled', 'app-splash-leaving');
  }

  function bindOverlayClick() {
    const overlay = getOverlay();
    if (!overlay) return;
    if (!documentDismissBound) {
      documentDismissBound = true;
      // 淡出阶段浮层不拦截鼠标事件；在捕获阶段监听点击，只提前移除浮层，
      // 不阻止事件继续传给下方页面，保持鼠标穿透。
      document.addEventListener('click', () => {
        if (root.classList.contains('app-splash-leaving')) removeOverlay();
      }, true);
    }
    if (overlay.dataset.splashDismissBound === '1') return;
    overlay.dataset.splashDismissBound = '1';
    overlay.addEventListener('click', () => {
      finished = true;
      removeOverlay();
    });
  }

  function setVersionInfo() {
    const versionEl = document.getElementById('app-splash-version');
    if (!versionEl) return;
    try {
      const manifest = global.chrome?.runtime?.getManifest?.();
      const version = String(manifest?.version_name || manifest?.version || '').trim();
      versionEl.textContent = version ? `版本 ${version}` : '';
    } catch {
      versionEl.textContent = '';
    }
  }

  function show() {
    if (!enabled || finished) return;
    bindOverlayClick();
    setVersionInfo();
    root.classList.remove('app-splash-leaving');
    root.classList.add('app-splash-enabled');
  }

  function finish() {
    if (completed) return;
    for (const [id, task] of tasks) {
      if (task.state === 'waiting') {
        task.node?.remove();
        tasks.delete(id);
      } else if (task.state === 'running') {
        task.state = 'failed';
        task.error = '启动任务未正常完成';
      }
    }
    render();
    completed = true;
    void initialized.then(saveTimings);
    if (finished) return;
    finished = true;
    if (!enabled) return;
    const overlay = getOverlay();
    if (!overlay) {
      removeOverlay();
      return;
    }
    if (globalThis.BjtuMotion?.isEnabled?.() === false) {
      removeOverlay();
      return;
    }
    root.classList.add('app-splash-leaving');
    activeOverlay = overlay;
    activeTransitionEnd = (event) => {
      if (event.target === overlay && !event.pseudoElement && event.propertyName === 'opacity') removeOverlay();
    };
    overlay.addEventListener('transitionend', activeTransitionEnd);
    hideTimer = setTimeout(removeOverlay, (globalThis.BjtuMotion?.duration?.(450) ?? 450) + 100);
  }

  async function init() {
    setVersionInfo();
    let stored = {};
    try {
      if (global.chrome?.storage?.local?.get) {
        stored = await global.chrome.storage.local.get(['splashScreenEnabled','splashTaskTimings','splashLastTasks']);
      }
    } catch {
      stored = {};
    }
    enabled = stored?.splashScreenEnabled !== false;
    history = stored?.splashTaskTimings || {};
    // Storage can resolve after module discovery or a cache hit. Never resurrect skipped tasks.
    if (!completed && !updateOnly && Array.isArray(stored?.splashLastTasks)) {
      for (const item of stored.splashLastTasks) {
        if (typeof item?.id !== 'string' || typeof item.label !== 'string') continue;
        const {id,label,group} = item;
        if (tasks.has(id) || skipped.has(id) || (modulesDetected && group === 'module')) continue;
        tasks.set(id, {label,group,state:'waiting'});
      }
    }
    ready = true;
    render();
    if (enabled) show();
    else bindOverlayClick();
  }

  global.BjtuAppSplash = Object.freeze({
    plan, start, track, skip, detectModules,
    finish,
    isEnabled: () => enabled
  });
  const initialized = init();
  const scriptsDone = start('scripts', '页面脚本');
  const scriptError = event => {
    if (event.target instanceof HTMLScriptElement && !event.target.async) {
      scriptsDone('加载失败：' + event.target.getAttribute('src'));
    }
  };
  document.addEventListener('error', scriptError, true);
  plan({registry:'模块检测', platformSettings:'平台设置', layout:'页面布局', uploads:'上传记录', cache:'缓存恢复'});
  document.addEventListener('DOMContentLoaded', () => {
    document.removeEventListener('error', scriptError, true);
    scriptsDone();
    render();
    setVersionInfo();
    bindOverlayClick();
  }, { once: true });
})(globalThis);
