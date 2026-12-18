(function initBackgroundTasksPage() {
  'use strict';

  const taskListContainer = document.getElementById('taskList');
  const otherAlarmsContainer = document.getElementById('otherAlarms');
  const summaryContainer = document.getElementById('tasksSummary');
  const messageEl = document.getElementById('tasksMessage');
  const updatedAtEl = document.getElementById('tasksUpdatedAt');
  const refreshBtn = document.getElementById('refreshTasks');

  const STATUS_ORDER = {
    running: 0,
    error: 1,
    warning: 2,
    disabled: 3,
    ok: 4,
    idle: 5
  };
  const STATUS_LABELS = {
    running: '运行中',
    error: '失败',
    warning: '需关注',
    disabled: '已停用',
    ok: '正常',
    idle: '未计划'
  };

  let snapshot = null;
  let refreshing = false;
  let refreshQueued = false;
  let localBusy = new Set();
  let messageTimer = null;
  let refreshDebounceTimer = null;
  let pollTimer = null;
  let highlightedCard = null;
  let highlightTimer = null;

  function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message || '无法连接后台服务'));
            return;
          }
          if (!response) {
            reject(new Error('后台服务未返回结果'));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setMessage(text, ok = true) {
    if (!messageEl) return;
    if (messageTimer) {
      clearTimeout(messageTimer);
      messageTimer = null;
    }
    const value = String(text || '').trim();
    if (!value) {
      messageEl.hidden = true;
      messageEl.textContent = '';
      messageEl.removeAttribute('data-kind');
      return;
    }
    messageEl.hidden = false;
    messageEl.textContent = value;
    messageEl.dataset.kind = ok ? 'ok' : 'error';
    messageEl.title = '点击关闭提示';
    messageTimer = setTimeout(() => {
      messageTimer = null;
      messageEl.hidden = true;
      messageEl.textContent = '';
      messageEl.removeAttribute('data-kind');
    }, ok ? 6000 : 10000);
  }

  function stateKind(task) {
    const kind = String(task?.state || 'idle');
    return ['ok', 'running', 'warning', 'error', 'disabled', 'idle'].includes(kind) ? kind : 'idle';
  }

  function effectiveBusy(task) {
    return Boolean(task?.busy) || localBusy.has(String(task?.id || ''));
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function formatAlarmLine(alarm) {
    const parts = [];
    if (alarm?.periodText) parts.push(alarm.periodText);
    if (alarm?.nextRunText) parts.push(`下次 ${alarm.nextRunText}`);
    if (!parts.length) parts.push('仅运行一次');
    return `${alarm?.name || '未命名闹钟'}（${parts.join(' · ')}）`;
  }

  function createMetaRow(label, value, className) {
    const row = document.createElement('div');
    row.className = 'task-meta-row';
    const dt = createElement('dt', '', label);
    const dd = createElement('dd', className || '', value);
    row.append(dt, dd);
    return row;
  }

  function renderSummary(data) {
    if (!summaryContainer) return;
    summaryContainer.replaceChildren();
    const summary = data?.summary || {};
    const items = [
      { kind: 'total', label: '全部任务', value: Number(summary.total) || 0 },
      { kind: 'running', label: '运行中', value: Number(summary.running) || 0 },
      { kind: 'error', label: '失败', value: Number(summary.error) || 0 },
      { kind: 'warning', label: '需关注', value: Number(summary.warning) || 0 },
      { kind: 'disabled', label: '已停用', value: Number(summary.disabled) || 0 },
      { kind: 'ok', label: '正常', value: Number(summary.ok) || 0 }
    ];
    for (const item of items) {
      const chip = createElement('button', 'tasks-summary-chip');
      chip.type = 'button';
      chip.dataset.kind = item.kind;
      chip.append(createElement('strong', '', String(item.value)), document.createTextNode(item.label));
      if (item.kind !== 'total' && item.value === 0) {
        chip.disabled = true;
        chip.title = `当前没有${STATUS_LABELS[item.kind] || item.label}的任务`;
      } else {
        const targetLabel = item.kind === 'total' ? '全部任务列表' : `${STATUS_LABELS[item.kind] || item.label}任务位置`;
        chip.title = `跳转到${targetLabel}`;
        chip.setAttribute('aria-label', `${item.label} ${item.value}，跳转到${targetLabel}`);
      }
      summaryContainer.append(chip);
    }
  }

  function highlightCard(card) {
    if (highlightedCard) highlightedCard.classList.remove('task-card--highlight');
    if (highlightTimer) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    highlightedCard = card || null;
    if (!card) return;
    card.classList.add('task-card--highlight');
    highlightTimer = setTimeout(() => {
      highlightTimer = null;
      if (highlightedCard === card) highlightedCard = null;
      if (card.isConnected) card.classList.remove('task-card--highlight');
    }, 1800);
  }

  function jumpToKind(kind) {
    if (!taskListContainer) return;
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    if (kind === 'total') {
      highlightCard(null);
      taskListContainer.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, kind)) return;
    const card = taskListContainer.querySelector(`.task-card[data-state="${kind}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    highlightCard(card);
  }

  function renderCard(task) {
    const state = stateKind(task);
    const busy = effectiveBusy(task);
    const card = createElement('article', 'task-card');
    card.dataset.taskId = String(task?.id || '');
    card.dataset.state = state;
    card.dataset.busy = busy ? 'true' : 'false';

    const head = createElement('div', 'task-card-head');
    const title = createElement('h3', 'task-card-title', task?.name || '未命名任务');
    const tags = createElement('div', 'task-card-tags');
    tags.append(createElement('span', 'task-badge', task?.stateLabel || '未知'));
    tags.lastElementChild.dataset.state = state;
    if (task?.readOnly) tags.append(createElement('span', 'task-badge task-badge--readonly', '只读'));
    head.append(title, tags);

    const desc = createElement('p', 'task-card-desc', task?.description || '');

    const meta = document.createElement('dl');
    meta.className = 'task-meta';
    meta.append(createMetaRow('最近检查', task?.lastCheckedText || '暂无记录'));
    meta.append(createMetaRow('周期 / 下次运行', task?.scheduleText || '暂无计划'));
    if (task?.error) meta.append(createMetaRow('错误信息', task.error, 'task-error'));
    if (task?.message) meta.append(createMetaRow('状态说明', task.message, 'task-message'));
    for (const detail of Array.isArray(task?.details) ? task.details : []) {
      if (!detail?.label || !detail?.value) continue;
      meta.append(createMetaRow(detail.label, detail.value));
    }

    card.append(head, desc, meta);

    const alarms = Array.isArray(task?.alarms) ? task.alarms : [];
    if (alarms.length) {
      const alarmBox = createElement('div', 'task-alarms');
      alarmBox.append(createElement('p', 'task-alarms-title', `关联闹钟（${task.alarmCount || alarms.length}）`));
      const list = document.createElement('ul');
      for (const alarm of alarms.slice(0, 6)) {
        list.append(createElement('li', '', formatAlarmLine(alarm)));
      }
      if ((task.alarmCount || alarms.length) > 6) {
        list.append(createElement('li', '', `另有 ${(task.alarmCount || alarms.length) - 6} 个同类闹钟`));
      }
      alarmBox.append(list);
      card.append(alarmBox);
    }

    if (task?.note) card.append(createElement('p', 'task-note', task.note));

    if (!task?.readOnly) {
      const actions = createElement('div', 'task-actions');
      const runBtn = createElement('button', 'task-btn task-btn--run', busy ? '处理中…' : '立即运行');
      runBtn.type = 'button';
      runBtn.dataset.taskAction = 'run';
      runBtn.dataset.taskId = String(task?.id || '');
      runBtn.disabled = busy || task?.canRun === false
        || (task?.enabled !== true && task?.runWhenDisabled !== true);
      if (task?.enabled !== true && task?.runWhenDisabled === true) {
        runBtn.title = '任务已停用，仍可手动执行一次检查';
      } else if (task?.enabled !== true) {
        runBtn.title = '任务已停用，请先启用后再运行';
      }

      const toggleLabel = task?.enabled ? '停用' : '启用';
      const toggleBtn = createElement(
        'button',
        `task-btn ${task?.enabled ? 'task-btn--disable' : 'task-btn--enable'}`,
        toggleLabel
      );
      toggleBtn.type = 'button';
      toggleBtn.dataset.taskAction = 'toggle';
      toggleBtn.dataset.taskId = String(task?.id || '');
      toggleBtn.disabled = busy || task?.canToggle === false;
      toggleBtn.title = task?.enabled ? '停用后由模块现有监听清理或停止执行' : '启用后由模块现有监听重新注册闹钟';

      actions.append(runBtn, toggleBtn);
      card.append(actions);
    }

    return card;
  }

  function renderTaskGroup(container, tasks, emptyText) {
    if (!container) return;
    container.replaceChildren();
    if (!tasks.length) {
      container.append(createElement('div', 'tasks-empty', emptyText));
      return;
    }
    for (const task of tasks) container.append(renderCard(task));
  }

  function renderOtherAlarms(alarms) {
    if (!otherAlarmsContainer) return;
    otherAlarmsContainer.replaceChildren();
    if (!alarms.length) {
      otherAlarmsContainer.append(createElement('div', 'tasks-empty', '当前没有未识别的闹钟'));
      return;
    }
    for (const alarm of alarms) {
      const item = createElement('div', 'other-alarm-item');
      item.append(createElement('span', 'other-alarm-name', alarm?.name || '未命名闹钟'));
      const parts = [];
      if (alarm?.periodText) parts.push(alarm.periodText);
      if (alarm?.nextRunText) parts.push(`下次 ${alarm.nextRunText}`);
      if (!parts.length) parts.push('仅运行一次');
      item.append(createElement('span', 'other-alarm-meta', parts.join(' · ')));
      otherAlarmsContainer.append(item);
    }
  }

  function sortTasks(tasks) {
    return tasks
      .map((task, index) => ({ task, index }))
      .sort((left, right) => {
        const leftOrder = STATUS_ORDER[stateKind(left.task)] ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = STATUS_ORDER[stateKind(right.task)] ?? Number.MAX_SAFE_INTEGER;
        return leftOrder - rightOrder || left.index - right.index;
      })
      .map((entry) => entry.task);
  }

  function render() {
    if (!snapshot) return;
    const tasks = sortTasks(Array.isArray(snapshot.tasks) ? snapshot.tasks : []);
    if (highlightedCard && !highlightedCard.isConnected) highlightedCard = null;
    renderSummary(snapshot);
    renderTaskGroup(taskListContainer, tasks, '暂无已登记的后台任务');
    renderOtherAlarms(Array.isArray(snapshot.otherAlarms) ? snapshot.otherAlarms : []);
    if (updatedAtEl) {
      updatedAtEl.textContent = snapshot.generatedAtText ? `最近刷新：${snapshot.generatedAtText}` : '已刷新';
    }
  }

  async function refresh(options = {}) {
    if (refreshing) {
      refreshQueued = true;
      return;
    }
    refreshing = true;
    try {
      let response = null;
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          response = await sendRuntimeMessage({ type: 'BACKGROUND_TASKS_GET' });
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          if (attempt === 0) await sleep(350);
        }
      }
      if (!response || response.ok !== true) {
        throw new Error(String(lastError?.message || response?.message || '读取后台任务失败'));
      }
      snapshot = response;
      render();
      if (!options.silent && !options.keepMessage) setMessage('');
    } catch (error) {
      if (!options.silent) {
        setMessage(`读取后台任务失败：${String(error?.message || error)}`, false);
      }
      if (!snapshot) {
        renderTaskGroup(taskListContainer, [], '无法读取后台任务');
        renderOtherAlarms([]);
      }
    } finally {
      refreshing = false;
      if (refreshQueued) {
        refreshQueued = false;
        void refresh({ silent: true });
      }
    }
  }

  function scheduleRefresh() {
    if (refreshDebounceTimer) clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = setTimeout(() => {
      refreshDebounceTimer = null;
      void refresh({ silent: true });
    }, 180);
  }

  async function performAction(action, taskId) {
    if (!taskId || localBusy.has(taskId)) return;
    localBusy.add(taskId);
    render();
    try {
      let response;
      if (action === 'run') {
        setMessage('正在执行任务，请稍候…', true);
        response = await sendRuntimeMessage({
          type: 'BACKGROUND_TASKS_RUN',
          payload: { id: taskId }
        });
      } else {
        const task = (snapshot?.tasks || []).find((item) => item?.id === taskId);
        if (!task) throw new Error('未找到该后台任务');
        const nextEnabled = task.enabled !== true;
        setMessage(nextEnabled ? '正在启用任务…' : '正在停用任务…', true);
        response = await sendRuntimeMessage({
          type: 'BACKGROUND_TASKS_SET_ENABLED',
          payload: { id: taskId, enabled: nextEnabled }
        });
      }
      if (!response || response.ok !== true) {
        throw new Error(String(response?.message || '操作失败'));
      }
      setMessage(String(response.message || '操作完成'), true);
      await refresh({ silent: true, keepMessage: true });
    } catch (error) {
      setMessage(String(error?.message || error || '操作失败'), false);
      await refresh({ silent: true, keepMessage: true });
    } finally {
      localBusy.delete(taskId);
      render();
    }
  }

  function handleGridClick(event) {
    const button = event.target instanceof Element
      ? event.target.closest('button[data-task-action][data-task-id]')
      : null;
    if (!button || button.disabled) return;
    const action = button.dataset.taskAction;
    const taskId = button.dataset.taskId;
    if (action !== 'run' && action !== 'toggle') return;
    void performAction(action, taskId);
  }

  taskListContainer?.addEventListener('click', handleGridClick);
  summaryContainer?.addEventListener('click', (event) => {
    const chip = event.target instanceof Element
      ? event.target.closest('button.tasks-summary-chip[data-kind]')
      : null;
    if (!chip || chip.disabled) return;
    jumpToKind(chip.dataset.kind);
  });

  refreshBtn?.addEventListener('click', () => {
    void refresh({ silent: false });
  });

  messageEl?.addEventListener('click', () => setMessage(''));

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      scheduleRefresh();
    });
  } catch { /* storage listeners are optional */ }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleRefresh();
  });

  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void refresh({ silent: true });
  }, 30000);
  window.addEventListener('pagehide', () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  });

  void refresh({ silent: false });
})();
