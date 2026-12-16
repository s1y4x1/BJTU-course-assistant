const origin = 'https://aa.bjtu.edu.cn';
const list = origin + '/teaching_assessment/stu/list/';
const COMMENTS_KEY = 'academicAssessmentComments';
const DEFAULT_COMMENTS = Object.freeze([
  '老师讲解清晰，重点突出，对学生很有耐心。',
  '课程安排合理，内容充实，受益良多。',
  '课堂氛围活跃，老师教学认真，效果显著。',
  '讲授内容贴合实际，提升了我的理解与应用能力。',
  '教学严谨，课件内容详实，帮助很大。',
  '老师风趣幽默，激发了我对课程的兴趣。',
  '知识点讲解透彻，解答问题耐心细致。',
  '课程内容系统完整，对今后学习有重要帮助。',
  '通过本课程提升了自学能力和思考能力。',
  '老师关注学生反馈，善于调整教学方法。'
]);

function normalizeComments(value) {
  const source = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
  const result = [];
  const seen = new Set();
  for (const item of source) {
    const text = String(item || '').replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result.length ? result : DEFAULT_COMMENTS.slice();
}

async function loadComments() {
  try {
    const stored = await chrome.storage.local.get(COMMENTS_KEY);
    return normalizeComments(stored[COMMENTS_KEY]);
  } catch {
    return DEFAULT_COMMENTS.slice();
  }
}

async function assessmentRequest(selected) {
  const result = await chrome.runtime.sendMessage({type:'ACADEMIC_ASSESSMENT', selected});
  if (!result?.ok) throw new Error(result?.error || '评教请求失败');
  return result.items;
}

const ASSESSMENT_PORT = 'bjtu-academic-assessment';

function submitAssessment(selected, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('已取消', 'AbortError'));
      return;
    }
    const port = chrome.runtime.connect({ name: ASSESSMENT_PORT });
    let settled = false;
    const finish = (error, items) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      try { port.disconnect(); } catch { /* 已断开 */ }
      if (error) reject(error); else resolve(items);
    };
    const abort = () => finish(new DOMException('已取消', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    port.onMessage.addListener((message) => {
      if (settled) return;
      if (message?.type === 'progress') {
        if (!signal?.aborted) onProgress?.(message);
        return;
      }
      if (message?.type !== 'done') return;
      if (!message.ok) finish(new Error(message.error || '评教请求失败'));
      else finish(null, message.items || []);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(new Error('与后台的连接已断开'));
    });
    port.postMessage({ type: 'start', selected });
  });
}

function courses(doc) {
  const table = Array.from(doc.querySelectorAll('table.table-bordered')).find(t =>
    Array.from(t.rows[0]?.cells || [], c => c.textContent.trim()).join('|') ===
      '课程号|课序号|课程名|任课教师|评教类型|操作');
  if (!table) throw new Error('未找到课程评教列表，请检查登录状态');
  const result = [];
  for (const row of table.rows) {
    if (row.cells.length !== 6) continue;
    const link = Array.from(row.cells[5].querySelectorAll('a[href]'))
      .find(a => ['查看', '评教'].includes(a.textContent.trim()));
    if (!link) continue;
    const url = new URL(link.getAttribute('href'), list);
    const match = url.pathname.match(/^(\/teaching_assessment\/stu\/\d+\/)(update\/)?$/);
    if (url.origin !== origin || !match) throw new Error('评教链接异常');
    const view = origin + match[1];
    result.push({
      view, update: match[2] ? url.href : view + 'update/',
      done: link.textContent.trim() === '查看',
      fields: [0, 2, 3, 4].map(i => row.cells[i].textContent.trim())
    });
  }
  return result;
}

function answers(doc, commentList = DEFAULT_COMMENTS) {
  const form = doc.querySelector('input[name="csrfmiddlewaretoken"]')?.form;
  if (!form) throw new Error('未找到评教表单');
  const data = new URLSearchParams();
  for (const input of form.querySelectorAll('input[type=hidden][name]')) {
    data.append(input.name, input.value);
  }
  const count = type => {
    const raw = data.get(type + '-TOTAL_FORMS');
    if (!/^\d+$/.test(raw) || Number(raw) > form.elements.length) throw new Error('题目数量异常');
    return Number(raw);
  };
  const singles = count('select');
  const texts = count('comment');
  if (!data.get('csrfmiddlewaretoken') || !singles || count('multi')) throw new Error('表单不完整或含不支持的题型');
  for (let i = 0; i < singles; i++) {
    const key = 'select-' + i;
    const name = key + '-select_result';
    const options = Array.from(form.querySelectorAll('input[type=radio]:enabled')).filter(r => r.name === name);
    const best = options.find(r => Array.from(r.labels).some(label =>
      ['非常符合', '优秀', '非常满意'].includes(label.textContent.trim())));
    if (!best?.value || !data.get(key + '-id')) throw new Error('无法识别单选题 ' + (i + 1));
    data.set(name, best.value);
  }
  for (let i = 0; i < texts; i++) {
    const key = 'comment-' + i;
    const name = key + '-comment_result';
    if (!data.get(key + '-id') || !form.elements.namedItem(name)) throw new Error('主观题不完整');
    data.set(name, commentList[Math.floor(Math.random() * commentList.length)]);
  }
  return data;
}

if (location.pathname.endsWith('/assessment-parser.html')) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'ACADEMIC_PARSE' || sender.id !== chrome.runtime.id || sender.tab) return;
    void (async () => {
      try {
        const doc = new DOMParser().parseFromString(message.html, 'text/html');
        if (message.mode === 'answers') {
          const commentList = Object.hasOwn(message, 'comments')
            ? normalizeComments(message.comments)
            : await loadComments();
          respond({data:answers(doc, commentList).toString()});
        } else if (message.mode === 'result') {
          const error = doc.querySelector('.errorlist, .alert-danger, .alert-error');
          if (error || doc.querySelector('input[name="select-TOTAL_FORMS"]'))
            throw new Error(error?.textContent.trim() || '服务器返回评教表单');
          if (!doc.querySelector('.alert-success') &&
              !courses(doc).some(item => item.view === message.view && item.done))
            throw new Error('未确认提交结果，请查看教务系统');
          respond({data:true});
        } else respond({data:courses(doc)});
      } catch (error) { respond({error:error.message}); }
    })();
    return true;
  });
}

export function createAssessment() {
  const rows = document.getElementById('academicAssessmentRows');
  const status = document.getElementById('academicAssessmentStatus');

  const submit = document.getElementById('academicAssessmentSubmit');
  let controller = new AbortController();
  let items = [];

  function clear() {
    controller.abort();
    controller = new AbortController();
    rows.replaceChildren();
    items = [];
    submit.disabled = true;

    status.textContent = '';
  }

  function showView(item) {
    item.box.checked = false;
    if (item.cell.querySelector('a')) return;
    const link = document.createElement('a');
    link.href = item.view;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = '查看';
    item.cell.append(link);
  }

  async function refresh() {
    clear();
    const { signal } = controller;

    status.textContent = '正在读取课程评教…';
    try {
      const data = await assessmentRequest();
      if (signal.aborted) return;
      for (const item of data) {
        const row = rows.insertRow();
        for (const field of item.fields) row.insertCell().textContent = field;
        item.cell = row.insertCell();
        item.box = document.createElement('input');
        item.box.type = 'checkbox';
        item.box.checked = !item.done;
        item.box.setAttribute('aria-label', '评教 ' + item.fields.slice(1, 3).join(' '));
        item.cell.append(item.box);
        if (item.done) showView(item);
      }
      items = data;
      submit.disabled = !items.length;
      status.textContent = items.length ? '将选择非常符合或优秀等最高评价并填写正面意见，勾选已评课程会重新提交。' : '暂无课程评教';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;

    }
  }


  submit.addEventListener('click', async () => {
    const selected = items.filter(item => item.box.checked);
    if (!selected.length) {
      status.textContent = '请先勾选课程';
      return;
    }
    const { signal } = controller;
    submit.disabled = true;
    for (const item of items) item.box.disabled = true;
    status.textContent = '正在读取评教列表…';
    const byView = new Map(selected.map(item => [item.view, item]));
    const applyResult = (view, result) => {
      const item = byView.get(view);
      if (!item) return;
      item.cell.querySelector('small')?.remove();
      if (result?.ok) { showView(item); return; }
      const reason = document.createElement('small');
      reason.textContent = ' ' + (result?.error || '课程已变更');
      item.cell.append(reason);
    };
    try {
      const results = await submitAssessment(selected.map(item => item.view), progress => {
        if (signal.aborted) return;
        if (progress.phase === 'listing') {
          status.textContent = '正在读取评教列表…';
          return;
        }
        if (progress.phase !== 'submitting') return;
        const total = Math.max(0, Number(progress.total) || 0);
        const completed = Math.max(0, Number(progress.completed) || 0);
        if (!total) {
          status.textContent = '暂无待评教课程';
          return;
        }
        const name = progress.current?.name || '';
        if (progress.result) {
          applyResult(progress.result.view, progress.result);
          status.textContent = `已提交 ${completed}/${total} 门，最近：${name}`
            + (progress.result.ok ? '' : `（提交失败：${progress.result.error || '未确认'}）`);
        } else {
          status.textContent = `正在评教 ${completed + 1}/${total}：${name}`;
        }
      }, signal);
      if (signal.aborted) return;
      let success = 0;
      for (const item of selected) {
        const result = results.find(entry => entry.view === item.view);
        applyResult(item.view, result);
        if (result?.ok) success++;
      }
      status.textContent = results.length
        ? '已确认成功 ' + success + ' 门，失败或未确认 ' + (selected.length - success) + ' 门'
        : '暂无待评教课程';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      if (!signal.aborted) {
        for (const item of items) item.box.disabled = false;
        submit.disabled = false;
      }
    }
  });
  return { refresh, clear };
}
