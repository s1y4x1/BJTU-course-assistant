(function initBjtuAppSplash(global) {
  'use strict';

  const root = document.documentElement;
  let enabled = false;
  let finished = false;
  let hideTimer = 0;
  let activeOverlay = null;
  let activeTransitionEnd = null;

  const getOverlay = () => document.getElementById('app-splash');
  const tasks = new Map();
  let history = {};
  let ready = false;
  let completed = false;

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
    document.getElementById('app-splash-progress').value = total ? done / total : 0;
  }

  function plan(labels, group = 'setup') {
    if (completed) return;
    for (const [id,label] of Object.entries(labels)) {
      if (!tasks.has(id)) tasks.set(id, {label, group, state:'waiting'});
    }
    render();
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
    if (!enabled || !global.chrome?.storage?.local) return;
    const next = {...history};
    for (const [id,task] of tasks) {
      if (!task.ms) continue;
      const previous = history[id]?.ms;
      next[id] = {group:task.group, ms:previous ? previous * .7 + task.ms * .3 : task.ms};
    }
    void global.chrome.storage.local.set({splashTaskTimings:next}).catch(console.warn);
  }

  function removeOverlay() {
    clearTimeout(hideTimer);
    hideTimer = 0;
    if (activeOverlay && activeTransitionEnd) {
      activeOverlay.removeEventListener('transitionend', activeTransitionEnd);
    }
    activeOverlay = null;
    activeTransitionEnd = null;
    root.classList.remove('app-splash-enabled', 'app-splash-leaving');
  }

  function bindOverlayClick() {
    const overlay = getOverlay();
    if (!overlay || overlay.dataset.splashDismissBound === '1') return;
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
      if (event.target === overlay) removeOverlay();
    };
    overlay.addEventListener('transitionend', activeTransitionEnd);
    hideTimer = setTimeout(removeOverlay, (globalThis.BjtuMotion?.duration?.(450) ?? 450) + 100);
  }

  async function init() {
    setVersionInfo();
    let stored = {};
    try {
      if (global.chrome?.storage?.local?.get) {
        stored = await global.chrome.storage.local.get(['splashScreenEnabled','splashTaskTimings']);
      }
    } catch {
      stored = {};
    }
    enabled = stored?.splashScreenEnabled !== false;
    history = stored?.splashTaskTimings || {};
    ready = true;
    render();
    if (enabled) show();
    else bindOverlayClick();
  }

  global.BjtuAppSplash = Object.freeze({
    plan, start, track,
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
