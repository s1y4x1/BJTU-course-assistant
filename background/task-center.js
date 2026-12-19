/* Background task center: read chrome.alarms + persisted module state, expose safe actions. */
(function initBjtuBackgroundTaskCenter(global) {
  'use strict';
  if (global.BjtuBackgroundTaskCenter) return;

  const ALARMS = Object.freeze({
    HOMEWORK_REMINDER: 'bjtu-homework-reminder-check',
    MAIL: 'bjtu-mail-check',
    ACADEMIC: 'bjtu-academic-score-check',
    CLASS_PREFIX: 'bjtu-academic-class-event:',
    HOMEWORK_REFRESH: 'bjtu-homework-background-refresh',
    HOMEWORK_REFRESH_TIMEOUT: 'bjtu-homework-background-refresh-timeout',
    CAMPUS: 'bjtu-campus-network-reconnect-heartbeat',
    CHATROOM: 'bjtuca-chatroom-background',
    LEPAO_FINISH: 'bjtu-lepao-finish',
    LEPAO_WATCH: 'bjtu-lepao-watch',
    LEPAO_DAILY: 'bjtu-lepao-daily',
    UPDATE: 'bjtu-background-update-check',
    UPDATE_PENDING_RELOAD: 'bjtu-update-pending-reload',
    RELOAD_RESTORE: 'bjtu-extension-reload-restore',
    BRIDGE: 'bjtu-local-bridge-reconnect',
    UPLOAD_RETRY: 'bjtu-account-upload-retry',
    SCRIPT_REMINDERS: 'bjtu-script-reminders'
  });

  const BUSY = new Map();
  const MAX_ALARM_ITEMS = 20;

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function formatDateTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
      + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function formatInterval(minutes) {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value <= 0) return '';
    if (value < 1) {
      const seconds = Math.round(value * 60);
      return `每 ${Math.max(1, seconds)} 秒`;
    }
    if (value >= 60 && value % 60 === 0) {
      const hours = value / 60;
      if (hours >= 24 && hours % 24 === 0) return `每 ${hours / 24} 天`;
      return `每 ${hours} 小时`;
    }
    return `每 ${Number.isInteger(value) ? value : Number(value.toFixed(2))} 分钟`;
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? String(number) : '';
  }

  function describeAlarm(alarm, now = Date.now()) {
    const scheduledTime = Number(alarm?.scheduledTime || 0);
    const period = Number(alarm?.periodInMinutes || 0);
    return {
      name: String(alarm?.name || ''),
      scheduledTime: Number.isFinite(scheduledTime) && scheduledTime > 0 ? scheduledTime : null,
      nextRunText: formatDateTime(scheduledTime),
      periodInMinutes: Number.isFinite(period) && period > 0 ? period : null,
      periodText: Number.isFinite(period) && period > 0 ? formatInterval(period) : '',
      due: Number.isFinite(scheduledTime) && scheduledTime <= now
    };
  }

  function earliestAlarm(list, now) {
    const items = (Array.isArray(list) ? list : []).map((alarm) => describeAlarm(alarm, now));
    if (!items.length) return null;
    const future = items.filter((item) => item.scheduledTime && !item.due);
    const pool = future.length ? future : items;
    return pool.reduce((best, item) => {
      if (!item.scheduledTime) return best;
      if (!best || !best.scheduledTime || item.scheduledTime < best.scheduledTime) return item;
      return best;
    }, null);
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function shortText(value, limit = 220) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  }

  function pickTimestamp(status) {
    if (!isObject(status)) return null;
    const candidates = [
      status.checkedAt, status.updatedAt, status.finishedAt, status.completedAt,
      status.appliedAt, status.recordedAt, status.at, status.createdAt
    ];
    for (const candidate of candidates) {
      const value = Number(candidate);
      if (Number.isFinite(value) && value > 0) return value;
    }
    return null;
  }

  function interpretStatus(status) {
    if (!isObject(status)) return null;
    const raw = String(status.status ?? status.phase ?? status.state ?? '').trim().toLowerCase();
    const message = shortText(status.message || '', 400);
    const explicitError = shortText(status.error || status.issue || '', 400);
    if (!raw && !message && !explicitError) return null;
    if (['error', 'failed', 'fail', 'failure', 'network-error', 'parse-error'].includes(raw)) {
      return { kind: 'error', label: '失败', error: explicitError || message || '任务执行失败', message: '' };
    }
    if (raw === 'missing-credentials') {
      return { kind: 'warning', label: '未配置', error: explicitError || message || '缺少任务所需账号或凭据', message: '' };
    }
    if (raw === 'paused') {
      return { kind: 'warning', label: '已暂停', error: explicitError || message, message: '' };
    }
    if (raw === 'awaiting-reload') {
      return {
        kind: 'warning', label: '等待重载',
        error: explicitError,
        message: message || '更新已下载，等待页面关闭或重载'
      };
    }
    if (raw === 'disabled') {
      return { kind: 'disabled', label: '已停用', error: explicitError, message };
    }
    if (raw === 'unconfigured') {
      return { kind: 'warning', label: '未配置', error: explicitError || message, message: '' };
    }
    if (raw === 'disconnected') {
      return { kind: 'warning', label: '未连接', error: explicitError || message, message: '' };
    }
    if (raw === 'foreground-open') {
      return {
        kind: 'warning', label: '前台占用',
        error: explicitError,
        message: message || '全屏页面已打开，后台任务已暂停'
      };
    }
    if (raw === 'directory-required' || raw === 'selecting-modules') {
      return {
        kind: 'warning',
        label: raw === 'directory-required' ? '需要授权目录' : '等待选择',
        error: explicitError || (raw === 'directory-required' ? message || '请先在全屏页面授权扩展安装目录' : ''),
        message: raw === 'directory-required' ? '' : message || '正在等待选择更新模块'
      };
    }
    if (['loading', 'checking', 'preparing', 'submitting'].includes(raw)) {
      return { kind: 'running', label: '检查中', error: explicitError, message };
    }
    if (raw === 'running') {
      return { kind: 'running', label: '运行中', error: explicitError, message };
    }
    if (raw === 'connecting') {
      return { kind: 'running', label: '连接中', error: explicitError, message };
    }
    if (raw === 'reloading') {
      return { kind: 'running', label: '正在重载', error: explicitError, message };
    }
    if (['downloading', 'installing', 'verifying', 'applying'].includes(raw)) {
      return { kind: 'running', label: '更新中', error: explicitError, message };
    }
    if (raw === 'retrying') {
      return { kind: 'running', label: '重试中', error: explicitError, message };
    }
    if (raw === 'retry-wait') {
      return { kind: 'warning', label: '等待重试', error: explicitError, message };
    }
    if (['interrupted', 'uncertain', 'expired'].includes(raw)) {
      return {
        kind: 'warning',
        label: raw === 'interrupted' ? '已中断' : raw === 'uncertain' ? '需核对' : '已过期',
        error: '',
        message
      };
    }
    if (['ok', 'success', 'complete', 'completed', 'latest', 'online', 'ignored', 'optional-update-available',
      'reload-cooldown', 'scheduled', 'waiting', 'skipped', 'configured', 'connected', 'abandoned',
      'login-maintained'].includes(raw)) {
      return { kind: 'ok', label: '正常', error: explicitError, message };
    }
    if (!raw) {
      return explicitError ? { kind: 'error', label: '失败', error: explicitError, message: '' } : null;
    }
    return { kind: 'ok', label: '正常', error: explicitError, message };
  }

  async function readStored(keys) {
    const list = [...new Set((Array.isArray(keys) ? keys : []).filter(Boolean).map(String))];
    const plain = list.filter((key) => !key.includes('.'));
    const dotted = list.filter((key) => key.includes('.'));
    const stored = plain.length ? await chrome.storage.local.get(plain).catch(() => ({})) : {};
    if (dotted.length) {
      if (global.BjtuUpdateState?.storage?.get) {
        try {
          Object.assign(stored, await global.BjtuUpdateState.storage.get(dotted));
        } catch { /* fall through to raw keys */ }
      }
      for (const key of dotted) {
        if (Object.prototype.hasOwnProperty.call(stored, key)) continue;
        try {
          const raw = await chrome.storage.local.get(key);
          if (raw && Object.prototype.hasOwnProperty.call(raw, key)) stored[key] = raw[key];
        } catch { /* ignore */ }
      }
    }
    return stored;
  }

  function addDetail(details, label, value, limit = 300) {
    const text = shortText(value, limit);
    if (!label || !text) return;
    details.push({ label: String(label), value: text });
  }

  function platformLabels(list) {
    const labels = {
      ve: '智慧课程平台', ykt: '雨课堂', mrjzy: '每日交作业', jlgj: '接龙管家',
      mooc: '中国大学MOOC', xuetangx: '学堂在线', citel: 'CITEL', phyvlab: '物理在线'
    };
    return (Array.isArray(list) ? list : [])
      .map((item) => labels[item] || String(item || '').trim())
      .filter(Boolean);
  }

  function formatHomeworkReminderMinutes(value) {
    if (!Array.isArray(value) || !value.length) return '';
    return value.slice(0, 12).map((minutes) => {
      const number = Number(minutes);
      if (!Number.isFinite(number) || number <= 0) return '';
      if (number % 1440 === 0) return `${number / 1440} 天`;
      if (number % 60 === 0) return `${number / 60} 小时`;
      return `${number} 分钟`;
    }).filter(Boolean).join('、');
  }

  const TASK_DEFS = [
    {
      id: 'homework-reminder',
      name: '作业截止提醒',
      description: '按设定的提前量检查未交作业，并发送作业截止提醒。',
      category: 'module',
      storageKeys: ['homeworkReminderEnabled', 'homeworkReminderMinutes'],
      alarmNames: [ALARMS.HOMEWORK_REMINDER],
      expectedAlarm: true,
      isEnabled: (stored) => stored?.homeworkReminderEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ homeworkReminderEnabled: enabled === true });
      },
      run: async () => {
        const task = global.BjtuHomeworkReminderTask;
        if (!task?.run) throw new Error('作业截止提醒模块未加载');
        await task.run();
        return { ok: true };
      },
      details: (stored) => {
        const details = [];
        const nodes = formatHomeworkReminderMinutes(stored.homeworkReminderMinutes);
        if (nodes) addDetail(details, '提醒节点', nodes);
        return details;
      },
      describeResult: () => '已触发作业截止提醒检查'
    },
    {
      id: 'mail-monitor',
      name: '邮件监测',
      description: '监测校内邮箱新邮件；推送模式由闹钟在断开时唤醒连接，轮询模式按周期检查。',
      category: 'module',
      storageKeys: ['mailMonitorEnabled', 'mailMonitorMode', 'mailMonitorIntervalMinutes', 'mailMonitorStatus'],
      alarmNames: [ALARMS.MAIL],
      expectedAlarm: true,
      statusKey: 'mailMonitorStatus',
      isEnabled: (stored) => stored?.mailMonitorEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ mailMonitorEnabled: enabled === true });
      },
      run: async () => {
        const internals = global.BjtuMailSystemInternals;
        if (!internals?.checkNow) throw new Error('邮件监测模块未加载');
        return await internals.checkNow({ includeReadUrl: false });
      },
      details: (stored, status) => {
        const details = [];
        addDetail(details, '监测模式', stored.mailMonitorMode === 'poll' ? '轮询' : '推送');
        addDetail(details, '检查间隔', `${formatNumber(stored.mailMonitorIntervalMinutes) || 10} 分钟`);
        if (isObject(status)) {
          addDetail(details, '未读邮件', formatNumber(status.unreadCount));
          addDetail(details, '邮件总数', formatNumber(status.total));
          addDetail(details, '本次变化', formatNumber(status.changes));
        }
        return details;
      },
      describeResult: (result) => {
        if (!isObject(result)) return '邮件检查已完成';
        if (result.skipped) return '邮件检查已跳过';
        const parts = [];
        if (Number.isFinite(Number(result.count))) parts.push(`${Number(result.count)} 封邮件`);
        if (Number.isFinite(Number(result.changes))) parts.push(`${Number(result.changes)} 封变化`);
        if (Number.isFinite(Number(result.unreadCount))) parts.push(`未读 ${Number(result.unreadCount)}`);
        return parts.length ? `检查完成：${parts.join('，')}` : '邮件检查已完成';
      }
    },
    {
      id: 'academic-score',
      name: '教务成绩监测',
      description: '检查本学期成绩变化并发送通知，与考试、待评教监测共用教务闹钟。',
      category: 'module',
      storageKeys: ['academicScoreMonitorEnabled', 'academicScoreMonitorStatus', 'academicScoreMonitorIntervalMinutes'],
      alarmNames: [ALARMS.ACADEMIC],
      sharedAlarm: ALARMS.ACADEMIC,
      statusKey: 'academicScoreMonitorStatus',
      isEnabled: (stored) => stored?.academicScoreMonitorEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ academicScoreMonitorEnabled: enabled === true });
      },
      run: async () => {
        const internals = global.BjtuAcademicSystemInternals;
        if (!internals?.checkScores) throw new Error('教务监测模块未加载');
        return await internals.checkScores('manual', { force: true });
      },
      details: (stored, status) => {
        const details = [];
        addDetail(details, '监测间隔', `${formatNumber(stored.academicScoreMonitorIntervalMinutes) || 1} 分钟`);
        if (isObject(status) && status.count !== undefined) addDetail(details, '上次成绩条数', formatNumber(status.count));
        return details;
      },
      note: '教务成绩、考试与待评教监测共用共享闹钟 bjtu-academic-score-check；开关仅控制对应监测是否执行。',
      describeResult: () => '教务成绩检查已完成'
    },
    {
      id: 'academic-exam',
      name: '教务考试监测',
      description: '检查考试安排变化并发送通知，与成绩、待评教监测共用教务闹钟。',
      category: 'module',
      storageKeys: ['academicExamMonitorEnabled', 'academicExamMonitorStatus', 'academicScoreMonitorIntervalMinutes'],
      alarmNames: [ALARMS.ACADEMIC],
      sharedAlarm: ALARMS.ACADEMIC,
      statusKey: 'academicExamMonitorStatus',
      isEnabled: (stored) => stored?.academicExamMonitorEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ academicExamMonitorEnabled: enabled === true });
      },
      run: async () => {
        const internals = global.BjtuAcademicSystemInternals;
        if (!internals?.checkExams) throw new Error('教务监测模块未加载');
        return await internals.checkExams('manual', { force: true });
      },
      details: (stored, status) => {
        const details = [];
        addDetail(details, '监测间隔', `${formatNumber(stored.academicScoreMonitorIntervalMinutes) || 1} 分钟`);
        if (isObject(status) && status.count !== undefined) addDetail(details, '上次考试条数', formatNumber(status.count));
        return details;
      },
      note: '教务成绩、考试与待评教监测共用共享闹钟 bjtu-academic-score-check；开关仅控制对应监测是否执行。',
      describeResult: () => '教务考试检查已完成'
    },
    {
      id: 'academic-assessment',
      name: '待评教监测',
      description: '由教务共享闹钟触发，检查待评教课程列表并通知新增课程。',
      category: 'module',
      storageKeys: ['academicAssessmentMonitorEnabled', 'academicSystemStudentId'],
      alarmNames: [],
      sharedAlarm: ALARMS.ACADEMIC,
      expectedAlarm: true,
      isEnabled: (stored) => stored?.academicAssessmentMonitorEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ academicAssessmentMonitorEnabled: enabled === true });
      },
      run: async (stored) => {
        const internals = global.BjtuAcademicSystemInternals;
        if (!internals?.checkAssessments) throw new Error('教务监测模块未加载');
        const studentId = String(stored?.academicSystemStudentId || '').trim();
        if (!studentId) throw new Error('缺少教务系统学号，请先在教务选项中绑定账号');
        if (stored?.academicAssessmentMonitorEnabled === false) throw new Error('待评教监测已停用');
        return await internals.checkAssessments();
      },
      details: (stored) => {
        const details = [];
        addDetail(details, '教务绑定', String(stored?.academicSystemStudentId || '').trim() ? '已绑定学号' : '未绑定学号');
        return details;
      },
      stateOverride: ({ stored, enabled }) => {
        if (enabled !== true) return null;
        if (String(stored?.academicSystemStudentId || '').trim()) return null;
        return {
          kind: 'warning',
          label: '未配置',
          error: '缺少教务系统学号，无法检查待评教课程',
          message: ''
        };
      },
      note: '没有独立闹钟，由共享闹钟 bjtu-academic-score-check 触发检查。',
      describeResult: () => '待评教检查已完成'
    },
    {
      id: 'academic-class-reminder',
      name: '上课前提醒',
      description: '根据已缓存的教务课表创建一次性闹钟，在上课前发送提醒。',
      category: 'module',
      storageKeys: ['academicClassReminderEnabled', 'academicSystemStudentId', 'academicClassReminderEvents'],
      alarmPrefixes: [ALARMS.CLASS_PREFIX],
      statusKey: null,
      isEnabled: (stored) => stored?.academicClassReminderEnabled === true,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ academicClassReminderEnabled: enabled === true });
      },
      run: async (stored) => {
        const internals = global.BjtuAcademicSystemInternals;
        if (!internals?.scheduleClassRemindersFromCache) throw new Error('教务提醒模块未加载');
        if (stored?.academicClassReminderEnabled !== true) throw new Error('上课前提醒已停用');
        if (!String(stored?.academicSystemStudentId || '').trim()) {
          throw new Error('缺少教务系统学号，无法排定上课提醒');
        }
        return await internals.scheduleClassRemindersFromCache();
      },
      details: (stored) => {
        const details = [];
        const events = isObject(stored?.academicClassReminderEvents) ? stored.academicClassReminderEvents : {};
        addDetail(details, '已排定事件', `${Object.keys(events).length} 个`);
        addDetail(details, '教务绑定', String(stored?.academicSystemStudentId || '').trim() ? '已绑定学号' : '未绑定学号');
        return details;
      },
      stateOverride: ({ stored, enabled }) => {
        if (enabled !== true) return null;
        if (String(stored?.academicSystemStudentId || '').trim()) return null;
        return {
          kind: 'warning',
          label: '未配置',
          error: '缺少教务系统学号，无法排定上课提醒',
          message: ''
        };
      },
      describeResult: (result) => {
        if (result?.skipped) return '上课前提醒未启用，未排定提醒';
        const count = Number(result?.scheduled);
        return Number.isFinite(count) ? `已重新排定 ${count} 个上课提醒` : '已重新排定上课提醒';
      }
    },
    {
      id: 'homework-background-refresh',
      name: '作业后台刷新',
      description: '在后台维护平台登录态并刷新作业列表，发现新作业并发送通知。',
      category: 'module',
      storageKeys: [
        'homeworkBackgroundRefreshEnabled', 'homeworkNewAssignmentNotificationEnabled',
        'homeworkBackgroundRefreshPlatforms', 'homeworkBackgroundRefreshIntervalMinutes',
        'homeworkBackgroundRefreshStatus'
      ],
      alarmNames: [ALARMS.HOMEWORK_REFRESH, ALARMS.HOMEWORK_REFRESH_TIMEOUT],
      mainAlarmName: ALARMS.HOMEWORK_REFRESH,
      statusKey: 'homeworkBackgroundRefreshStatus',
      isEnabled: (stored) => stored?.homeworkBackgroundRefreshEnabled === true
        || (stored?.homeworkNewAssignmentNotificationEnabled === true
          && Array.isArray(stored?.homeworkBackgroundRefreshPlatforms)
          && stored.homeworkBackgroundRefreshPlatforms.length > 0),
      setEnabled: async (enabled) => {
        if (enabled === true) {
          await chrome.storage.local.set({ homeworkBackgroundRefreshEnabled: true });
        } else {
          await chrome.storage.local.set({
            homeworkBackgroundRefreshEnabled: false,
            homeworkNewAssignmentNotificationEnabled: false
          });
        }
      },
      run: async () => {
        const task = global.BjtuBackgroundHomeworkRefresh;
        if (!task?.run) throw new Error('作业后台刷新模块未加载');
        return await task.run();
      },
      details: (stored, status) => {
        const details = [];
        const platforms = platformLabels(stored.homeworkBackgroundRefreshPlatforms);
        addDetail(details, '新作业通知平台', platforms.length ? platforms.join('、') : '未选择');
        addDetail(details, '刷新间隔', `${formatNumber(stored.homeworkBackgroundRefreshIntervalMinutes) || 30} 分钟`);
        if (isObject(status)) {
          if (status.courseCount !== undefined) addDetail(details, '上次课程数', formatNumber(status.courseCount));
          if (status.homeworkCount !== undefined) addDetail(details, '上次作业数', formatNumber(status.homeworkCount));
        }
        return details;
      },
      note: '启用条件为“后台刷新”开启，或“新作业通知”开启且已选择至少一个平台；停用会同时关闭这两个开关。',
      describeResult: (result) => {
        if (result?.skipped === 'foreground-open') return '全屏页面已打开，已跳过本次后台刷新';
        if (result?.skipped === 'disabled') return '作业后台刷新已停用，未执行';
        if (isObject(result) && result.updated) {
          const parts = [];
          if (result.courseCount !== undefined) parts.push(`${Number(result.courseCount) || 0} 门课程`);
          if (result.homeworkCount !== undefined) parts.push(`${Number(result.homeworkCount) || 0} 项作业`);
          return parts.length ? `刷新完成：${parts.join('，')}` : '作业后台刷新已完成';
        }
        return '作业后台刷新已完成';
      }
    },
    {
      id: 'campus-network-reconnect',
      name: '校园网自动重连',
      description: '通过心跳闹钟定期检查校园网状态，并在需要时自动登录 Portal。',
      category: 'module',
      storageKeys: [
        'campusNetworkReconnectEnabled', 'campusNetworkReconnectStatus',
        'campusNetworkReconnectAccount', 'username', 'campusNetworkReconnectIntervalSeconds'
      ],
      alarmNames: [ALARMS.CAMPUS],
      expectedAlarm: true,
      statusKey: 'campusNetworkReconnectStatus',
      isEnabled: (stored) => stored?.campusNetworkReconnectEnabled === true,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ campusNetworkReconnectEnabled: enabled === true });
      },
      run: async () => {
        const service = global.BjtuCampusNetworkReconnect;
        if (!service?.restart) throw new Error('校园网自动重连模块未加载');
        return await service.restart();
      },
      details: (stored, status) => {
        const details = [];
        const account = String(stored.campusNetworkReconnectAccount || stored.username || '').trim();
        if (account) addDetail(details, '重连账号', account);
        const interval = Number(stored.campusNetworkReconnectIntervalSeconds);
        if (Number.isFinite(interval) && interval > 0) addDetail(details, '检查间隔', `${interval} 秒`);
        if (isObject(status) && status.statusCode) addDetail(details, '状态码', formatNumber(status.statusCode));
        return details;
      },
      describeResult: (result) => {
        if (isObject(result)) {
          if (result.status === 'disabled') return '校园网自动重连未启用';
          if (result.message) return `检查完成：${shortText(result.message, 160)}`;
        }
        return '已执行校园网自动重连检查';
      }
    },
    {
      id: 'chatroom-background',
      name: '聊天室后台接收',
      description: '维持聊天室后台引擎与外置页，接收消息、邀请并在关闭时释放。',
      category: 'module',
      storageKeys: ['chatroomBackgroundEnabled'],
      alarmNames: [ALARMS.CHATROOM],
      expectedAlarm: true,
      isEnabled: (stored) => stored?.chatroomBackgroundEnabled !== false,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ chatroomBackgroundEnabled: enabled === true });
      },
      run: async () => {
        const task = global.BjtuChatroomBackground;
        if (!task?.reconcile) throw new Error('聊天室后台模块未加载');
        await task.reconcile();
        return { ok: true };
      },
      describeResult: () => '已重新同步聊天室后台状态'
    },
    {
      id: 'lepao-hosting',
      name: '步道乐跑后台托管',
      description: '按每日托管时间与已保存路线调度乐跑后台任务，并同步结束/监视闹钟。',
      category: 'module',
      storageKeys: ['lepaoHostingSettings', 'lepaoHostStatus', 'lepaoHostingDailyState'],
      alarmNames: [ALARMS.LEPAO_FINISH, ALARMS.LEPAO_WATCH, ALARMS.LEPAO_DAILY],
      mainAlarmName: ALARMS.LEPAO_WATCH,
      statusKey: 'lepaoHostStatus',
      isEnabled: (stored) => isObject(stored?.lepaoHostingSettings)
        && stored.lepaoHostingSettings.enabled === true,
      setEnabled: async (enabled) => {
        const host = global.BjtuLepaoHosting;
        if (!host?.configure) throw new Error('步道乐跑后台托管模块未加载');
        await host.configure({ enabled: enabled === true });
      },
      run: async () => {
        const host = global.BjtuLepaoHosting;
        if (!host?.run) throw new Error('步道乐跑后台托管模块未加载');
        return await host.run();
      },
      details: (stored, status) => {
        const details = [];
        const config = isObject(stored?.lepaoHostingSettings) ? stored.lepaoHostingSettings : null;
        if (config?.time) addDetail(details, '每日托管时间', config.time);
        if (config?.zoneName) addDetail(details, '绑定跑区', config.zoneName);
        if (config?.accountName) addDetail(details, '绑定账号', config.accountName);
        const daily = isObject(stored?.lepaoHostingDailyState) ? stored.lepaoHostingDailyState : null;
        if (daily) {
          const dailyText = [daily.phase, daily.message].filter(Boolean).map((item) => String(item)).join(' · ');
          if (dailyText) addDetail(details, '今日托管', dailyText, 260);
        }
        if (isObject(status) && status.phase) addDetail(details, '任务阶段', status.phase);
        return details;
      },
      note: '启用时会校验乐跑会话、跑区规则与已保存路线；校验或配置失败会在操作提示中回显。',
      describeResult: () => '已执行乐跑后台托管检查'
    },
    {
      id: 'background-update',
      name: '自动更新',
      description: '定期检查扩展更新；发现新版本后按设置下载安装，并在安全时重载扩展。',
      category: 'system',
      storageKeys: ['backgroundAutoUpdateEnabled', 'updateTask.progress', 'updateTask.pendingReload'],
      alarmNames: [ALARMS.UPDATE, ALARMS.UPDATE_PENDING_RELOAD],
      mainAlarmName: ALARMS.UPDATE,
      statusKey: 'updateTask.progress',
      runWhenDisabled: true,
      isEnabled: (stored) => stored?.backgroundAutoUpdateEnabled === undefined
        ? true
        : stored.backgroundAutoUpdateEnabled === true,
      setEnabled: async (enabled) => {
        if (enabled === true) await chrome.storage.local.set({ backgroundAutoUpdateEnabled: true });
        else await chrome.storage.local.set({ backgroundAutoUpdateEnabled: false });
      },
      run: async () => {
        const updater = global.BjtuBackgroundUpdater;
        if (!updater?.run) throw new Error('自动更新模块未加载');
        return await updater.run({ forceCheck: true });
      },
      details: (stored, status) => {
        const details = [];
        if (isObject(status)) {
          if (status.localVersion) addDetail(details, '当前版本', status.localVersion);
          if (status.version) addDetail(details, '目标版本', status.version);
          if (status.loaded !== undefined || status.total !== undefined) {
            addDetail(details, '下载进度', `${formatNumber(status.loaded) || 0} / ${formatNumber(status.total) || 0}`);
          }
          if (status.error && status.status !== 'error') addDetail(details, '更新问题', status.error);
        }
        const pending = isObject(stored?.['updateTask.pendingReload']) ? stored['updateTask.pendingReload'] : null;
        if (pending?.ver) addDetail(details, '待重载版本', pending.ver);
        return details;
      },
      stateOverride: ({ status, stored, enabled }) => {
        if (enabled !== true) return null;
        const pending = isObject(stored?.['updateTask.pendingReload']) ? stored['updateTask.pendingReload'] : null;
        if (!isObject(status) && pending?.ver) {
          return {
            kind: 'warning', label: '等待重载',
            error: '',
            message: `版本 ${pending.ver} 已下载，等待页面关闭后重载`
          };
        }
        return null;
      },
      note: '系统任务，仅开放现有设置开关与安全的手动检查：停用后跳过定期检查，手动“立即运行”仍可检查一次；重载由更新流程在安全时机触发。',
      describeResult: (result) => {
        if (!isObject(result)) return '更新检查已完成';
        if (result.reloadCooldown) return '重载冷却中，未重复触发重载';
        if (result.awaitingReload) return '发现待重载更新，已请求在安全时机重载';
        if (result.updated && result.release?.version) return `发现并处理更新：${result.release.version}`;
        if (result.ignored) return '新版本已忽略';
        if (result.skipped) return '自动更新已停用，未执行';
        if (result.release?.version) return `检查完成，当前最新版本：${result.release.version}`;
        return '更新检查已完成';
      }
    },
    {
      id: 'extension-reload-restore',
      name: '扩展重载恢复',
      description: '扩展自动重载后的一次性恢复闹钟，用于重新打开或恢复应用页面。',
      category: 'system',
      readOnly: true,
      storageKeys: [],
      alarmNames: [ALARMS.RELOAD_RESTORE],
      optionalAlarm: true,
      stateOverride: ({ matched }) => {
        if (matched.length) {
          return { kind: 'warning', label: '等待执行', error: '', message: '一次性恢复闹钟已注册，将在触发后自动清除' };
        }
        return { kind: 'idle', label: '未计划', error: '', message: '当前没有待执行的扩展重载恢复' };
      },
      note: '系统任务，只读展示：由扩展自动重载流程注册，不提供启停或手动触发。'
    },
    {
      id: 'local-bridge',
      name: '本地 Bridge',
      description: '维持与本地或局域网 Bridge 的连接，允许本地程序按审批策略调用扩展操作。',
      category: 'module',
      storageKeys: ['bjtuLocalBridgeEnabled'],
      alarmNames: [ALARMS.BRIDGE],
      optionalAlarm: true,
      isEnabled: (stored) => stored?.bjtuLocalBridgeEnabled !== false,
      setEnabled: async (enabled) => {
        const bridge = global.BJTUCALocalBridge;
        if (bridge?.setEnabled) return await bridge.setEnabled(enabled === true);
        await chrome.storage.local.set({ bjtuLocalBridgeEnabled: enabled === true });
      },
      getStatus: () => {
        try {
          const status = global.BJTUCALocalBridge?.status?.();
          return isObject(status) ? status : null;
        } catch {
          return null;
        }
      },
      run: async () => {
        const bridge = global.BJTUCALocalBridge;
        if (!bridge?.connect) throw new Error('本地 Bridge 模块未加载');
        await bridge.connect();
        return { ok: true };
      },
      details: (stored, status) => {
        const details = [];
        if (!isObject(status)) {
          addDetail(details, '模块状态', '未加载或尚未初始化');
          return details;
        }
        addDetail(details, '连接状态', status.state || 'disconnected');
        const port = status.remote ? status.port : status.localPort;
        if (port) addDetail(details, '监听端口', `${status.remote ? '远程' : '本机'} ${port}`);
        addDetail(details, '连接类型', status.remote ? '远程 Bridge' : '本机 Bridge');
        addDetail(details, '凭据配置', status.configured ? '已配置' : '未配置配对码');
        addDetail(details, '自动重连', status.autoRetry ? '已开启' : '已关闭');
        return details;
      },
      stateOverride: ({ status }) => {
        if (!isObject(status)) {
          return {
            kind: 'warning', label: '不可用',
            error: '本地 Bridge 模块未加载或尚未初始化',
            message: ''
          };
        }
        const state = String(status.state || '').toLowerCase();
        const message = shortText(status.message || '', 300);
        if (state === 'connected' || status.connected === true) {
          return { kind: 'ok', label: '已连接', error: '', message: '' };
        }
        if (state === 'connecting') {
          return { kind: 'running', label: '连接中', error: '', message };
        }
        if (state === 'unconfigured') {
          return { kind: 'warning', label: '未配置', error: message || '请输入目标 Bridge 的配对码', message: '' };
        }
        return { kind: 'warning', label: '未连接', error: message || '本地 Bridge 当前未连接', message: '' };
      },
      note: '关闭开关仅停止接受本地程序调用；已有连接和重连闹钟由 Bridge 模块按自身设置维护。',
      describeResult: () => '已请求连接本地 Bridge'
    },
    {
      id: 'account-upload-retry',
      name: '账号变动上传重试',
      description: '账号信息发生变化后上传到表单；失败时按退避策略重试，暂停时中止当前上传。',
      category: 'module',
      storageKeys: ['bjtuAccountUploadPaused', 'bjtuAccountUploadRetryState'],
      alarmNames: [ALARMS.UPLOAD_RETRY],
      optionalAlarm: true,
      isEnabled: (stored) => stored?.bjtuAccountUploadPaused !== true,
      setEnabled: async (enabled) => {
        await chrome.storage.local.set({ bjtuAccountUploadPaused: enabled !== true });
      },
      run: async () => {
        const task = global.BjtuAccountUploadTask;
        if (!task?.runNow) throw new Error('账号上传模块未加载');
        return await task.runNow();
      },
      details: (stored) => {
        const details = [];
        const retry = isObject(stored?.bjtuAccountUploadRetryState) ? stored.bjtuAccountUploadRetryState : null;
        if (retry) {
          addDetail(details, '重试次数', formatNumber(retry.attempt));
          addDetail(details, '计划重试时间', formatDateTime(retry.dueAt));
        }
        addDetail(details, '暂停状态', stored?.bjtuAccountUploadPaused === true ? '已暂停' : '未暂停');
        return details;
      },
      stateOverride: ({ stored, enabled }) => {
        if (enabled !== true) return null;
        const retry = isObject(stored?.bjtuAccountUploadRetryState) ? stored.bjtuAccountUploadRetryState : null;
        if (!retry) return null;
        return {
          kind: 'warning',
          label: '等待重试',
          error: '',
          message: `第 ${Number(retry.attempt) || 0} 次重试计划于 ${formatDateTime(retry.dueAt) || '未知时间'}`
        };
      },
      note: '停用即暂停账号上传并中止进行中的上传任务；启用后恢复监听并继续待重试上传。',
      describeResult: (result) => result?.started ? '已触发账号变动立即上传' : '已请求账号变动上传'
    },
    {
      id: 'script-reminders',
      name: '脚本后台提醒',
      description: '允许后台执行的脚本可通过 reminder.send 在后台发送通知。',
      category: 'module',
      readOnly: true,
      storageKeys: ['llmExecutionHistory'],
      alarmNames: [ALARMS.SCRIPT_REMINDERS],
      optionalAlarm: true,
      getStatus: (stored) => {
        const history = Array.isArray(stored?.llmExecutionHistory) ? stored.llmExecutionHistory : [];
        for (let index = history.length - 1; index >= 0; index -= 1) {
          const record = history[index];
          if (record?.outcome?.name === 'reminder.send') return record;
        }
        return null;
      },
      stateOverride: ({ status, matched }) => {
        if (isObject(status)) {
          const outcome = isObject(status.outcome) ? status.outcome : {};
          const scriptName = status.scriptName ? `脚本“${status.scriptName}”` : '后台脚本';
          if (outcome.ok === false) {
            return {
              kind: 'error', label: '失败',
              error: shortText(outcome.error || '后台提醒发送失败', 300),
              message: ''
            };
          }
          return { kind: 'ok', label: '正常', error: '', message: `${scriptName}最近一次后台提醒已发送` };
        }
        if (matched.length) {
          return { kind: 'ok', label: '正常', error: '', message: '已排定脚本后台提醒' };
        }
        return { kind: 'idle', label: '未计划', error: '', message: '当前没有需要后台触发的脚本提醒' };
      },
      lastCheckedAt: (stored, status) => pickTimestamp(status),
      details: (stored, status) => {
        const details = [];
        if (isObject(status)) {
          addDetail(details, '最近脚本', status.scriptName);
          addDetail(details, '触发类型', status.source);
          addDetail(details, '执行环境', '后台 Service Worker');
          addDetail(details, '记录时间', formatDateTime(status.recordedAt));
        }
        return details;
      },
      note: '只读展示：开关由脚本条目的后台执行设置控制，后台模块未提供独立启停或手动触发入口。'
    }
  ];

  const TASK_BY_ID = new Map(TASK_DEFS.map((def) => [def.id, def]));

  function collectStorageKeys() {
    const keys = new Set();
    for (const def of TASK_DEFS) {
      for (const key of def.storageKeys || []) keys.add(key);
    }
    return [...keys];
  }

  function isInteractive(def) {
    return !def.readOnly
      && typeof def.isEnabled === 'function'
      && typeof def.setEnabled === 'function'
      && typeof def.run === 'function';
  }

  function getMatchingAlarms(def, alarms) {
    const names = new Set(def.alarmNames || []);
    const prefixes = def.alarmPrefixes || [];
    return alarms.filter((alarm) => {
      const name = String(alarm?.name || '');
      return names.has(name) || prefixes.some((prefix) => name.startsWith(prefix));
    }).sort((left, right) => Number(left?.scheduledTime || 0) - Number(right?.scheduledTime || 0));
  }

  function getSharedAlarm(def, alarms) {
    if (!def.sharedAlarm) return null;
    return alarms.find((alarm) => String(alarm?.name || '') === def.sharedAlarm) || null;
  }

  function buildScheduleText(def, context) {
    const { matched, sharedAlarm, enabled, now } = context;
    if ((def.alarmPrefixes || []).length) {
      if (matched.length) {
        const next = earliestAlarm(matched, now);
        const nextText = next?.nextRunText ? ` · 最近下次 ${next.nextRunText}` : '';
        return `${enabled === false ? '任务已停用，闹钟仍存在 · ' : ''}已排定 ${matched.length} 个一次性提醒${nextText}`;
      }
      return enabled === true ? '尚未排定上课提醒' : '任务已停用，当前未排定提醒';
    }
    if (def.sharedAlarm) {
      if (sharedAlarm) {
        const info = describeAlarm(sharedAlarm, now);
        const parts = [`由共享闹钟 ${def.sharedAlarm} 触发`];
        if (info.periodText) parts.push(info.periodText);
        if (info.nextRunText) parts.push(`下次 ${info.nextRunText}`);
        if (enabled === false) parts.unshift('任务已停用，共享闹钟仍存在');
        return parts.join(' · ');
      }
      return enabled === false
        ? `任务已停用，共享闹钟 ${def.sharedAlarm} 未注册`
        : `由共享闹钟 ${def.sharedAlarm} 触发（当前未注册该闹钟）`;
    }
    if (matched.length) {
      const mainName = def.mainAlarmName;
      const ordered = mainName
        ? [...matched].sort((left, right) => {
          const leftMain = String(left?.name || '') === mainName ? 0 : 1;
          const rightMain = String(right?.name || '') === mainName ? 0 : 1;
          return leftMain - rightMain || Number(left?.scheduledTime || 0) - Number(right?.scheduledTime || 0);
        })
        : matched;
      if (ordered.length === 1) {
        const info = describeAlarm(ordered[0], now);
        const parts = [];
        if (enabled === false) parts.push('任务已停用，闹钟仍存在');
        if (info.periodText) parts.push(info.periodText);
        if (info.nextRunText) parts.push(`下次 ${info.nextRunText}`);
        else if (!info.periodText) parts.push('仅运行一次');
        return parts.join(' · ');
      }
      const items = ordered.slice(0, 4).map((alarm) => {
        const info = describeAlarm(alarm, now);
        const schedule = info.periodText || '仅运行一次';
        return `${info.name}（${schedule}${info.nextRunText ? `，下次 ${info.nextRunText}` : ''}）`;
      });
      const suffix = ordered.length > 4 ? ` 等 ${ordered.length} 个闹钟` : '';
      return `${enabled === false ? '任务已停用，闹钟仍存在 · ' : ''}${items.join('；')}${suffix}`;
    }
    if (enabled === false) return '任务已停用，未注册任务闹钟';
    if (def.optionalAlarm) return '按需注册闹钟（当前未注册）';
    return '当前未注册闹钟';
  }

  function computeTaskView(def, stored, alarms, now) {
    const matched = getMatchingAlarms(def, alarms);
    const sharedAlarm = getSharedAlarm(def, alarms);
    const hasSwitch = typeof def.isEnabled === 'function';
    const enabled = hasSwitch ? Boolean(def.isEnabled(stored)) : null;
    const interactive = isInteractive(def);
    const canRun = interactive;
    const canToggle = interactive;
    const readOnly = !interactive;
    const busy = BUSY.get(def.id) || '';
    let status = null;
    if (typeof def.getStatus === 'function') {
      status = def.getStatus(stored);
    } else if (def.statusKey) {
      status = stored?.[def.statusKey] ?? null;
    }
    if (def.id === 'account-upload-retry' && isObject(stored?.bjtuAccountUploadRetryState)) {
      status = { ...stored.bjtuAccountUploadRetryState, status: 'retry-wait' };
    }

    const context = { def, stored, status, matched, sharedAlarm, enabled, now, busy };
    let state;
    if (enabled === false) {
      state = { kind: 'disabled', label: '已停用', error: '', message: '' };
    } else if (typeof def.stateOverride === 'function') {
      state = def.stateOverride(context) || null;
    }
    if (!state) {
      state = interpretStatus(status);
    }
    if (!state) {
      if (enabled === true) {
        if (def.sharedAlarm) {
          if (!sharedAlarm) state = { kind: 'idle', label: '未计划', error: '', message: '共享闹钟尚未注册' };
        } else if (def.expectedAlarm && matched.length === 0) {
          state = { kind: 'idle', label: '未计划', error: '', message: '' };
        }
      }
      if (!state) {
        if (enabled === true) state = { kind: 'ok', label: '正常', error: '', message: '' };
        else if (matched.length) state = { kind: 'ok', label: '正常', error: '', message: '' };
        else state = { kind: 'idle', label: '未计划', error: '', message: '' };
      }
    }
    if (busy === 'run') {
      state = { ...state, kind: 'running', label: '运行中', error: '' };
    }

    let lastCheckedAt = null;
    if (typeof def.lastCheckedAt === 'function') lastCheckedAt = def.lastCheckedAt(stored, status);
    if (!lastCheckedAt) lastCheckedAt = pickTimestamp(status);

    const details = [];
    if (typeof def.details === 'function') {
      try {
        const extra = def.details(stored, status, context);
        if (Array.isArray(extra)) {
          for (const item of extra) addDetail(details, item?.label, item?.value);
        }
      } catch { /* optional details must not break the snapshot */ }
    }

    const scheduleText = buildScheduleText(def, { matched, sharedAlarm, enabled, now });
    const taskView = {
      id: def.id,
      name: def.name,
      description: def.description,
      category: def.category || 'module',
      runWhenDisabled: def.runWhenDisabled === true,
      readOnly,
      canRun,
      canToggle,
      enabled,
      busy,
      state: state.kind || 'idle',
      stateLabel: state.label || '未知',
      lastCheckedAt,
      lastCheckedText: lastCheckedAt ? formatDateTime(lastCheckedAt) : '暂无记录',
      error: shortText(state.error || '', 400),
      message: shortText(state.message || '', 400),
      scheduleText,
      alarms: matched.slice(0, MAX_ALARM_ITEMS).map((alarm) => describeAlarm(alarm, now)),
      alarmCount: matched.length,
      details,
      note: def.note || (readOnly ? '只读展示：没有安全开关或独立运行入口。' : '')
    };
    return taskView;
  }

  async function getSnapshot() {
    const [alarmResult, stored] = await Promise.all([
      chrome.alarms?.getAll ? chrome.alarms.getAll().catch(() => []) : Promise.resolve([]),
      readStored(collectStorageKeys())
    ]);
    const alarms = Array.isArray(alarmResult) ? alarmResult : [];
    const now = Date.now();
    const tasks = TASK_DEFS.map((def) => {
      try {
        return computeTaskView(def, stored, alarms, now);
      } catch (error) {
        return {
          id: def.id,
          name: def.name,
          description: def.description,
          category: def.category || 'module',
          readOnly: !isInteractive(def),
          canRun: false,
          canToggle: false,
          enabled: null,
          busy: '',
          state: 'error',
          stateLabel: '读取失败',
          lastCheckedAt: null,
          lastCheckedText: '暂无记录',
          error: shortText(error?.message || error, 400),
          message: '',
          scheduleText: '',
          alarms: [],
          alarmCount: 0,
          details: [],
          note: def.note || ''
        };
      }
    });

    const knownAlarmNames = new Set();
    for (const def of TASK_DEFS) {
      for (const name of def.alarmNames || []) knownAlarmNames.add(name);
    }
    const knownPrefixes = TASK_DEFS.flatMap((def) => def.alarmPrefixes || []);
    const otherAlarms = alarms
      .filter((alarm) => {
        const name = String(alarm?.name || '');
        return !knownAlarmNames.has(name) && !knownPrefixes.some((prefix) => name.startsWith(prefix));
      })
      .map((alarm) => {
        const info = describeAlarm(alarm, now);
        return {
          name: info.name,
          scheduledTime: info.scheduledTime,
          nextRunText: info.nextRunText,
          periodInMinutes: info.periodInMinutes,
          periodText: info.periodText || '仅运行一次'
        };
      })
      .sort((left, right) => (left.scheduledTime || 0) - (right.scheduledTime || 0));

    const summary = {
      total: tasks.length,
      running: tasks.filter((task) => task.state === 'running').length,
      error: tasks.filter((task) => task.state === 'error').length,
      warning: tasks.filter((task) => task.state === 'warning').length,
      disabled: tasks.filter((task) => task.state === 'disabled').length,
      ok: tasks.filter((task) => task.state === 'ok').length
    };

    return {
      ok: true,
      generatedAt: now,
      generatedAtText: formatDateTime(now),
      tasks,
      otherAlarms,
      summary
    };
  }

  function describeRunResult(def, result) {
    if (typeof def.describeResult === 'function') {
      try {
        const text = def.describeResult(result);
        if (text) return String(text);
      } catch { /* fall back */ }
    }
    if (result === undefined || result === null) return '已执行';
    if (typeof result === 'string') return result;
    if (isObject(result)) {
      if (result.skipped === 'foreground-open') return '全屏页面已打开，已跳过本次运行';
      if (result.skipped === 'disabled') return '任务已停用，未执行';
      if (result.skipped) return `已跳过：${shortText(result.skipped, 120)}`;
      if (result.message) return shortText(result.message, 200);
      if (result.ok === false) return shortText(result.error || '执行失败', 200);
    }
    return '已执行';
  }

  async function runTask(id) {
    const def = TASK_BY_ID.get(String(id || ''));
    if (!def) return { ok: false, code: 'NOT_FOUND', message: '未找到该后台任务' };
    if (!isInteractive(def)) return { ok: false, code: 'READ_ONLY', message: '该任务仅支持只读展示' };
    if (BUSY.has(def.id)) {
      return { ok: false, code: 'BUSY', message: '任务正在执行或切换中，请勿重复触发' };
    }
    BUSY.set(def.id, 'run');
    let stored = {};
    try {
      stored = await readStored(def.storageKeys || []);
      if (def.runWhenDisabled !== true && typeof def.isEnabled === 'function' && !def.isEnabled(stored)) {
        return { ok: false, code: 'DISABLED', message: '任务已停用，请先启用后再运行' };
      }
      const result = await def.run(stored);
      return { ok: true, message: describeRunResult(def, result) };
    } catch (error) {
      return { ok: false, code: 'RUN_FAILED', message: String(error?.message || error || '任务执行失败') };
    } finally {
      if (BUSY.get(def.id) === 'run') BUSY.delete(def.id);
    }
  }

  async function setTaskEnabled(id, enabled) {
    const def = TASK_BY_ID.get(String(id || ''));
    if (!def) return { ok: false, code: 'NOT_FOUND', message: '未找到该后台任务' };
    if (!isInteractive(def)) return { ok: false, code: 'READ_ONLY', message: '该任务仅支持只读展示' };
    if (BUSY.has(def.id)) {
      return { ok: false, code: 'BUSY', message: '任务正在执行或切换中，请稍后再试' };
    }
    if (typeof enabled !== 'boolean') {
      return { ok: false, code: 'INVALID_ARGUMENT', message: '缺少有效的启用状态' };
    }
    BUSY.set(def.id, 'toggle');
    try {
      await def.setEnabled(enabled);
      // Let the module's existing storage.onChanged listeners register/clean alarms.
      await new Promise((resolve) => setTimeout(resolve, 120));
      return {
        ok: true,
        enabled,
        message: `${def.name}已${enabled ? '启用' : '停用'}`
      };
    } catch (error) {
      return { ok: false, code: 'SET_ENABLED_FAILED', message: String(error?.message || error || '切换任务状态失败') };
    } finally {
      if (BUSY.get(def.id) === 'toggle') BUSY.delete(def.id);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const type = String(message?.type || '');
    if (!['BACKGROUND_TASKS_GET', 'BACKGROUND_TASKS_RUN', 'BACKGROUND_TASKS_SET_ENABLED'].includes(type)) return false;
    if (sender?.id !== chrome.runtime.id) return false;
    let task;
    if (type === 'BACKGROUND_TASKS_GET') task = getSnapshot();
    else if (type === 'BACKGROUND_TASKS_RUN') task = runTask(message?.payload?.id);
    else task = setTaskEnabled(message?.payload?.id, message?.payload?.enabled);
    Promise.resolve(task)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, code: 'INTERNAL_ERROR', message: String(error?.message || error) }));
    return true;
  });

  global.BjtuBackgroundTaskCenter = Object.freeze({
    getSnapshot,
    runTask,
    setTaskEnabled,
    taskIds: () => TASK_DEFS.map((def) => def.id)
  });
})(globalThis);
