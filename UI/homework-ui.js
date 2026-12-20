(function initBjtuHomeworkUi(global) {
  'use strict';

  const PLATFORM_NAMES = Object.freeze({
    ve: '智慧课程平台',
    ykt: '雨课堂',
    mrjzy: '每日交作业',
    jlgj: '接龙管家',
    mooc: '中国大学MOOC',
    xuetangx: '学堂在线',
    citel: 'CITEL',
    phyvlab: '物理在线'
  });
  const ACTION_NAMES = Object.freeze({
    view: '查看',
    submit: '提交',
    learn: '学习',
    quiz: '测验',
    exam: '考试'
  });
  const copyMenuPrefix = 'homework-copy-' + Math.random().toString(36).slice(2);
  let copyMenuCount = 0;
  const text = Object.freeze({
    detailExpand: '展开作业详情',
    detailCollapse: '收起作业详情',
    detailLoading: '正在获取作业详情…',
    detailQueued: '正在排队等待…',
    detailFailed: '作业详情获取失败，可稍后重试',
    detailEmpty: '无作业详情'
  });

  function detailOptions(options = {}) {
    return {
      expandText: text.detailExpand,
      collapseText: text.detailCollapse,
      ...options
    };
  }

  function spinnerPhaseStyle(periodMs = 1000) {
    const period = Math.max(1, Number(periodMs) || 1000);
    return `animation-delay:-${Date.now() % period}ms;`;
  }

  function typeLoadingHtml(typeLabels, {
    escape = (value) => String(value ?? ''),
    className = ''
  } = {}) {
    const labels = [...new Set((Array.isArray(typeLabels) ? typeLabels : [])
      .map((item) => String(item || '').trim()).filter(Boolean))];
    if (!labels.length) return '';
    const extraClass = String(className || '').trim();
    return `<div class="homework-type-loading${extraClass ? ` ${escape(extraClass)}` : ''}"><span class="spinner" style="border-color:#2196F3;border-top-color:transparent;display:inline-block;${spinnerPhaseStyle()}"></span> 正在获取${escape(labels.join('、'))}…</div>`;
  }

  function sanitizeRichHtml(value, { preserveAppearance = false, baseUrl } = {}) {
    const fragment = global.BjtuInertHtml.parseFragment(value);
    fragment
      .querySelectorAll('script,style,iframe,object,embed,form,input,button,textarea,select,meta,link')
      .forEach((node) => node.remove());
    fragment.querySelectorAll('*').forEach((node) => {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        const raw = String(attr.value || '').trim();
        if (name.startsWith('on') || ['id', 'srcdoc'].includes(name)
          || (!preserveAppearance && ['style', 'class'].includes(name))) {
          node.removeAttribute(attr.name);
          continue;
        }
        if (['href', 'src'].includes(name)) {
          if (preserveAppearance) {
            try {
              const url = new URL(raw, baseUrl);
              if (['http:', 'https:'].includes(url.protocol) || /^data:image\//i.test(raw)) node.setAttribute(attr.name, url.href);
              else node.removeAttribute(attr.name);
            } catch { node.removeAttribute(attr.name); }
          } else if (!/^(?:https?:|data:image\/|\/)/i.test(raw)) node.removeAttribute(attr.name);
        }
      }
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
    const container = fragment.ownerDocument.createElement('div');
    container.appendChild(fragment);
    return preserveAppearance ? container.innerHTML : container.innerHTML.trim();
  }

  function actionLabel(platform, action, { lead } = {}) {
    const platformName = PLATFORM_NAMES[String(platform || '')] || '';
    const actionName = ACTION_NAMES[String(action || '')] || String(action || '');
    if (!platformName || lead === '') return actionName;
    return `${lead === undefined ? '去' : String(lead)}${platformName}${actionName}`;
  }

  function renderActionLink({
    href,
    label,
    color,
    className = 'btn',
    padding = '2px 6px',
    escape = (value) => String(value || '')
  } = {}) {
    return `<a class="${escape(className)}" href="${escape(href)}" target="_blank" rel="noopener noreferrer" style="background:${escape(color)}; padding:${escape(padding)}; font-size:12px; text-decoration:none; color:#fff;">${escape(label)}</a>`;
  }

  function homeworkPalette({ done = false, overdue = false } = {}) {
    if (done) return { background: '#e8f5e9', border: '#4caf50', foreground: '#2e7d32', action: '#2E7D32' };
    if (overdue) return { background: '#ffebee', border: '#ef4444', foreground: '#b91c1c', action: '#b91c1c' };
    return { background: '#fff3e0', border: '#ff9800', foreground: '#e65100', action: '#E65100' };
  }

  function deadlineMetaHtml({
    deadline,
    formatted,
    label = '截止',
    startTime = '',
    startFormatted = '',
    done = false,
    overdue = false,
    loading = false,
    showCountdown = true,
    suffixHtml = '',
    tailHtml = '',
    extraTimes = [],
    escape = (value) => String(value ?? '')
  } = {}) {
    const countdown = showCountdown && !done && !overdue && !loading && deadline
      ? global.renderDeadlineCountdownHtml(deadline)
      : '';
    const isVisibleTime = (raw, text) => {
      if (raw !== null && raw !== undefined && String(raw).trim() && Number(raw) !== 0) return true;
      const normalized = String(text ?? '').trim();
      return !!normalized && !['无', '无期限', '-'].includes(normalized);
    };
    const hasDeadline = loading || isVisibleTime(deadline, formatted);
    const hasStart = isVisibleTime(startTime, startFormatted);
    const dateHtml = value => global.BjtuDateTime.html(value);
    const deadlineHtml = hasDeadline
      ? `<span class="homework-time-item homework-time-deadline">${escape(label)}：<span class="homework-deadline-value">${dateHtml(formatted || deadline)}</span>${suffixHtml}${countdown}</span>`
      : '';
    const startHtml = hasStart
      ? `<span class="homework-time-item homework-time-start">开始：<span class="homework-deadline-value">${dateHtml(startFormatted || startTime)}</span></span>`
      : '';
    const extraTimeHtml = extraTimes.filter((item) => isVisibleTime(item.value, item.formatted))
      .map((item) => `<span class="homework-time-item homework-time-extra">${escape(item.label)}：<span class="homework-deadline-value">${dateHtml(item.formatted || item.value)}</span></span>`);
    const times = [deadlineHtml, startHtml, ...extraTimeHtml].filter(Boolean);
    const timeHtml = times.length
      ? `<span class="homework-time-group">${times.join(' ')}</span>`
      : '';
    const otherHtml = tailHtml
      ? `<span class="homework-meta-tail">${tailHtml}</span>`
      : '';
    if (!timeHtml && !otherHtml) return '';
    return `<div class="homework-deadline-meta">${timeHtml}${otherHtml}</div>`;
  }

  function scoreBadgeHtml({ userScore = null, totalScore = null, visible = true, escape = (value) => String(value ?? ''), className = '' } = {}) {
    if (!visible || userScore === null || userScore === undefined || String(userScore) === '') return '';
    const total = totalScore === null || totalScore === undefined || String(totalScore) === '' ? '' : `/${escape(totalScore)}`;
    return `<span class="homework-score-badge ${escape(className)}">[${escape(userScore)}${total}]</span>`;
  }

  function questionDetailHtml({
    index,
    typeText = '题目',
    score = null,
    metaItems = [],
    bodyHtml = '',
    options = [],
    extraLinesHtml = '',
    emptyBodyHtml = '',
    escape = (value) => String(value ?? '')
  } = {}) {
    const scoreText = score === null || score === undefined || String(score) === ''
      ? ''
      : `${String(score).replace(/分$/, '')}分`;
    const title = [`第${Number(index) || 1}题`, String(typeText || '题目').trim(), scoreText]
      .filter(Boolean)
      .map(escape)
      .join(' · ');
    const meta = (Array.isArray(metaItems) ? metaItems : [])
      .filter((item) => item !== null && item !== undefined && String(item) !== '')
      .map(escape)
      .join(' · ');
    const optionHtml = (Array.isArray(options) ? options : []).map((option) => {
      const key = option?.key === null || option?.key === undefined ? '' : String(option.key);
      return `<div class="homework-question-option">${key ? `<span class="homework-question-option-key">${escape(key)}.</span>` : ''}<span class="homework-question-option-value">${String(option?.valueHtml || '')}</span></div>`;
    }).join('');
    const renderedBody = String(bodyHtml || '') || String(emptyBodyHtml || '');
    return `<div class="homework-question-detail">
      <div class="homework-question-title">${title}</div>
      ${meta ? `<div class="homework-question-meta">${meta}</div>` : ''}
      ${renderedBody ? `<div class="homework-question-body">${renderedBody}</div>` : ''}
      ${(optionHtml || extraLinesHtml) ? `<div class="homework-question-lines">${optionHtml}${String(extraLinesHtml || '')}</div>` : ''}
    </div>`;
  }

  function progressHtml({ ratio = 0, label = '进度', loading = false, escape = (value) => String(value ?? ''), color = '#1769fe', className = '' } = {}) {
    const normalized = Math.max(0, Math.min(1, Number(ratio) || 0));
    const percentNumber = normalized * 100;
    const percent = percentNumber >= 99.95
      ? '100%'
      : `${percentNumber.toFixed(percentNumber < 10 ? 1 : 0).replace(/\.0$/, '')}%`;
    const value = loading
      ? `<span class="spinner homework-progress-spinner" style="${spinnerPhaseStyle()}"></span>`
      : `<span class="homework-progress-value">${escape(percent)}</span>`;
    return `<div class="homework-progress-row ${escape(className)}"><span class="homework-progress-label">${escape(label)} ${value}</span><span class="homework-progress-track"><span style="width:${percentNumber}%;background:${escape(color)}"></span></span></div>`;
  }

  function toggleLabels(kind) {
    return kind === 'done'
      ? { collapsed: '查看已交作业', expanded: '收起已交作业' }
      : { collapsed: '查看逾期作业', expanded: '收起逾期作业' };
  }

  function titleHtml({ typeLabel = '', typeHref = '', title = '', color = 'inherit', href = '', escape = (value) => String(value ?? ''), className = '' } = {}) {
    const typeContent = escape(typeLabel);
    const type = typeLabel
      ? (typeHref
        ? `<a class="homework-type-badge" href="${escape(typeHref)}" target="_blank" rel="noopener noreferrer">${typeContent}</a>`
        : `<span class="homework-type-badge">${typeContent}</span>`)
      : '';
    const text = href
      ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(title)}</a>`
      : escape(title);
    return `<div class="homework-card-title ${escape(className)}" data-homework-title="${escape(title)}" style="color:${escape(color)};">${type}${text}</div>`;
  }

  function renderHomeworkCard({
    done = false,
    overdue = false,
    deadline = '',
    deadlineGradient = true,
    teacher = false,
    className = '',
    background = '#fff',
    border = '#d1d5db',
    titleHtml = '',
    metaHtml = '',
    scoreHtml = '',
    comment = '',
    escape = (value) => String(value ?? ''),
    actionsHtml = '',
    detailHtml = '',
    copyDescriptionHtml = '',
    extraHtml = '',
    headClass = '',
    mainClass = '',
    actionsClass = '',
    attributes = ''
  } = {}) {
    const classes = ['hw-card-item', className].filter(Boolean).join(' ');
    const headClasses = ['homework-card-head', headClass].filter(Boolean).join(' ');
    const mainClasses = ['homework-card-main', mainClass].filter(Boolean).join(' ');
    const actionClasses = ['homework-card-actions', actionsClass].filter(Boolean).join(' ');
    const copyMenuId = detailHtml.trim() || copyDescriptionHtml.trim() ? `${copyMenuPrefix}-${++copyMenuCount}` : '';
    const copyControl = copyMenuId ? `
      <div class="homework-copy-control">
        ${global.BjtuHomeworkCopy.mainButtonHtml()}
        <button type="button" class="btn homework-copy-btn homework-copy-more" data-action="toggle-homework-copy" popovertarget="${copyMenuId}" aria-label="选择复制格式">▾</button>
        <div class="homework-copy-menu" id="${copyMenuId}" popover="auto" role="group" aria-label="复制格式">
          ${global.BjtuHomeworkCopy.menuButtonsHtml()}
        </div>
      </div>` : '';
    const deadlineAttribute = String(deadline ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<div class="${classes}" data-homework-done="${done ? '1' : '0'}" data-homework-overdue="${overdue ? '1' : '0'}" data-homework-teacher="${teacher ? '1' : '0'}" data-homework-deadline="${deadlineAttribute}" data-homework-gradient="${deadlineGradient ? '1' : '0'}" data-homework-base-background="${background}" ${attributes} style="--homework-base-background:${background};--homework-base-border:${border};background:var(--homework-card-background, var(--homework-base-background));border:1px solid var(--homework-card-border, var(--homework-base-border));border-radius:6px;padding:8px;margin-top:8px;">
      <div class="${headClasses}">
        ${actionsHtml || copyControl ? `<div class="${actionClasses}">${actionsHtml}${copyControl}</div>` : ''}
        <div class="${mainClasses}">
          ${titleHtml}
          ${metaHtml || copyDescriptionHtml ? `<div class="homework-card-meta">${metaHtml}${copyDescriptionHtml ? `<div data-homework-copy-description>${copyDescriptionHtml}</div>` : ''}</div>` : ''}
          ${scoreHtml || comment ? `<div class="homework-feedback">${scoreHtml}${comment ? `<span class="homework-feedback-comment">${escape(comment)}</span>` : ''}</div>` : ''}
        </div>
      </div>
      ${detailHtml ? `<div class="homework-card-detail">${detailHtml}</div>` : ''}
      ${extraHtml}
      <span class="homework-marquee-border" aria-hidden="true"><span class="homework-marquee-top"></span><span class="homework-marquee-right"></span><span class="homework-marquee-bottom"></span><span class="homework-marquee-left"></span></span>
    </div>`;
  }

  global.BjtuHomeworkUi = Object.freeze({
    text,
    detailOptions,
    spinnerPhaseStyle,
    typeLoadingHtml,
    sanitizeRichHtml,
    actionLabel,
    renderActionLink,
    homeworkPalette,
    deadlineMetaHtml,
    scoreBadgeHtml,
    questionDetailHtml,
    progressHtml,
    toggleLabels,
    titleHtml,
    renderHomeworkCard
  });
})(globalThis);
