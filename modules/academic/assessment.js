const origin = 'https://aa.bjtu.edu.cn';
const list = origin + '/teaching_assessment/stu/list/';
const comments = ['老师讲解清晰，重点突出，对学生很有耐心。', '课程安排合理，内容充实，受益良多。'];

async function request(url, body) {
  const response = await fetch(url, {
    credentials: 'include', method: body ? 'POST' : 'GET', body,
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('请求失败：' + response.status);
  if (response.url.includes('/login')) throw new Error('请先登录教务系统');
  return new DOMParser().parseFromString(await response.text(), 'text/html');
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

function answers(doc) {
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
    data.set(name, comments[Math.floor(Math.random() * comments.length)]);
  }
  return data;
}

async function submitCourse(course, signal) {
  const body = answers(await request(course.update));
  const id = crypto.getRandomValues(new Uint32Array(1))[0] % 2147483646 + 1;
  const rules = chrome.declarativeNetRequest;
  await rules.updateSessionRules({ addRules: [{
    id, priority: 1,
    condition: {
      urlFilter: '|' + course.update + '|', initiatorDomains: [chrome.runtime.id],
      resourceTypes: ['xmlhttprequest'], requestMethods: ['post']
    },
    action: { type: 'modifyHeaders', requestHeaders: [
      { header: 'Origin', operation: 'set', value: origin },
      { header: 'Referer', operation: 'set', value: course.update }
    ] }
  }] });
  try {
    signal.throwIfAborted();
    const doc = await request(course.update, body);
    const error = doc.querySelector('.errorlist, .alert-danger, .alert-error');
    if (error || doc.querySelector('input[name="select-TOTAL_FORMS"]')) {
      throw new Error(error?.textContent.trim() || '服务器返回评教表单');
    }
    if (!doc.querySelector('.alert-success') &&
        !courses(doc).some(item => item.view === course.view && item.done)) {
      throw new Error('未确认提交结果，请查看教务系统');
    }
  } finally {
    await rules.updateSessionRules({ removeRuleIds: [id] });
  }
}

export function createAssessment() {
  const rows = document.getElementById('academicAssessmentRows');
  const status = document.getElementById('academicAssessmentStatus');
  const reload = document.getElementById('academicAssessmentRefresh');
  const submit = document.getElementById('academicAssessmentSubmit');
  let controller = new AbortController();
  let items = [];

  function clear() {
    controller.abort();
    controller = new AbortController();
    rows.replaceChildren();
    items = [];
    submit.disabled = true;
    reload.disabled = false;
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
    reload.disabled = true;
    status.textContent = '正在读取课程评教…';
    try {
      const data = courses(await request(list));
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
    } finally {
      if (!signal.aborted) reload.disabled = false;
    }
  }

  reload.addEventListener('click', refresh);
  submit.addEventListener('click', async () => {
    const selected = items.filter(item => item.box.checked);
    if (!selected.length) {
      status.textContent = '请先勾选课程';
      return;
    }
    const { signal } = controller;
    reload.disabled = submit.disabled = true;
    for (const item of items) item.box.disabled = true;
    let success = 0;
    for (const item of selected) {
      status.textContent = '正在提交：' + item.fields[1];
      item.cell.querySelector('small')?.remove();
      try {
        await submitCourse(item, signal);
        if (signal.aborted) return;
        showView(item);
        success++;
      } catch (error) {
        if (signal.aborted) return;
        const reason = document.createElement('small');
        reason.textContent = ' ' + error.message;
        item.cell.append(reason);
      }
    }
    status.textContent = '已确认成功 ' + success + ' 门，失败或未确认 ' + (selected.length - success) + ' 门';
    for (const item of items) item.box.disabled = false;
    reload.disabled = submit.disabled = false;
  });
  return { refresh, clear };
}
