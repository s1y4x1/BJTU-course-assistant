globalThis.initWindowOpacityOptions = async function initWindowOpacityOptions() {
  const container = document.getElementById('windowOpacity');
  if (!container || container.querySelector('input')) return;
  const labels = {
    veStudent: '课程学生名单', veTeacher: '课程教师名单', veNotice: '课程通知',
    veQr: '课程二维码', portalOnline: '登录页在线名单', portalLogin: '登录窗口',
    academicSchedule: '教务课表浮窗',
    academicExam: '教务考试浮窗', mailPanel: '邮件系统面板',
    mailPreview: '邮件预览浮窗', balanceQr: '余额二维码',
    appAcademic: '教务系统', appChatroom: '聊天室', appLepao: '步道乐跑',
    appSso: '统一身份认证', appEcard: '一卡通', appCampusnet: '校园网',
    appMail: '邮件系统', appLlm: 'AI 对话'
  };
  const { defaults, normalize } = globalThis.BjtuWindowOpacity;
  const keys = Object.keys(defaults);
  const controls = new Map();
  for (const key of keys) {
    const row = document.createElement('div');
    row.className = 'window-opacity-row';
    const label = document.createElement('label');
    label.htmlFor = key;
    label.textContent = labels[key.slice('transparency_'.length)];
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = key;
    slider.min = '0';
    slider.max = normalize(key, 100);
    const output = document.createElement('output');
    output.htmlFor.add(key);
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '恢复默认';
    reset.setAttribute('aria-label', label.textContent + '恢复默认');
    const render = value => {
      const percent = normalize(key, value);
      slider.value = percent;
      output.value = percent + '%';
      reset.disabled = percent === defaults[key];
    };
    controls.set(key, render);
    render(defaults[key]);
    slider.addEventListener('input', () => {
      const value = slider.valueAsNumber;
      render(value);
      void chrome.storage.local.set({ [key]: value });
    });
    reset.addEventListener('click', () => chrome.storage.local.remove(key));
    row.append(label, slider, output, reset);
    container.querySelector(key.startsWith('transparency_app') ? '#appOpacityRows' : '#backgroundOpacityRows').append(row);
  }
  document.getElementById('resetWindowOpacity').addEventListener('click', () => chrome.storage.local.remove(keys));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key of keys) {
      if (changes[key]) controls.get(key)(changes[key].newValue);
    }
  });
  const stored = await chrome.storage.local.get(keys);
  for (const key of keys) controls.get(key)(stored[key]);
};
