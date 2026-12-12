(() => {
  const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', {month:'numeric',day:'numeric'});
  // Some Chromium ICU versions place 2027 lunar New Year one day late.
  // https://www.hko.gov.hk/en/gts/time/calendar/pdf/files/2027e.pdf
  const newYear = date => date.getFullYear() === 2027
    ? date.getMonth() === 1 && date.getDate() === 6
    : lunar.format(date) === '1/1';
  const entries = [
    {key:'apiStartupScript', title:'启动时执行 JS 代码', hint:'每次打开扩展全屏页面后执行。'},
    {key:'apiOnceScript', title:'临时修复', hint:'下次打开全屏页面时执行一次，执行后自动停用。', once:true},
    {key:'apiGrayScript', title:'12 月 13 日 · 黑白纪念', file:'grayscale.js',
      due:d => d.getMonth() === 11 && d.getDate() === 13},
    {key:'apiChristmasScript', title:'12 月 24、25 日 · 圣诞主题',
      code:"await chrome.storage.local.set({appearanceSkin:'christmas'});",
      due:d => d.getMonth() === 11 && [24,25].includes(d.getDate())},
    {key:'apiSpringScript', title:'除夕、春节 · 新春主题',
      code:"await chrome.storage.local.set({appearanceSkin:'spring'});",
      due:d => newYear(d) || newYear(new Date(d.getFullYear(),d.getMonth(),d.getDate()+1))},
    {key:'apiPaymentScript', title:'每月 1 日 00:00 · 校园网缴费提醒', background:true,
      hint:'后台调用 reminder.send，无需打开页面。可编辑下方 JSON 通知参数。',
      code:JSON.stringify({title:'校园网缴费提醒',message:'新的一月开始了，请记得缴纳校园网费用。'},null,2)}
  ];
  async function source(entry, config) {
    if (typeof config?.code === 'string') return config.code;
    if (!entry.file) return entry.code || '';
    const response = await fetch(chrome.runtime.getURL('modules/api/scripts/'+entry.file));
    if (!response.ok) throw new Error('无法读取脚本：'+entry.file);
    return response.text();
  }
  async function start(run) {
    async function check(startup) {
      const now = new Date();
      const day = now.toDateString();
      for (const entry of entries) {
        if (entry.background || (entry.due ? !entry.due(now) : !startup)) continue;
        const key = entry.key;
        const claim = async () => {
          const config = (await chrome.storage.local.get(key))[key];
          if (!config?.enabled || (entry.due && config.lastDay === day)) return;
          const code = await source(entry, config);
          if (!code.trim()) return;
          if (entry.once || entry.due) await chrome.storage.local.set({[key]:entry.once
            ? {...config,enabled:false} : {...config,lastDay:day}});
          return code;
        };
        const code = navigator.locks ? await navigator.locks.request(key,claim) : await claim();
        if (code) await run(code);
      }
    }
    async function tick(first) {
      try { await check(first); } catch (error) { console.error('[bjtu] 定时脚本', error); }
      const tomorrow = new Date();
      tomorrow.setHours(24,0,0,0);
      setTimeout(() => tick(false), Math.max(1,tomorrow-Date.now()));
    }
    await tick(true);
  }
  globalThis.BjtuScriptLibrary = {entries,source,start};
})();
