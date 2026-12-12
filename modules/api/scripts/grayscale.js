// @bjtu {"title":"黑白纪念","enabled":true,"schedule":{"type":"date","from":"12-13","to":"12-13"}}
// 在 app 执行器中运行，不改变用户保存的主题。
(async () => {
  if (await dom.query('#bjtu-grayscale')) return;
  await dom.call('body', 'insertAdjacentHTML', 'beforeend',
    '<div id="bjtu-grayscale" aria-hidden="true" style="position:fixed;inset:0;pointer-events:none;z-index:2147483647;backdrop-filter:grayscale(1)"></div>');
  await dom.call('#bjtu-grayscale', 'animate', [{opacity:0},{opacity:1}], {duration:3500,easing:'ease-in-out'});
  await showToast('页面正在变为黑白，刷新页面即可恢复色彩。', 'info', 6000);
})()
