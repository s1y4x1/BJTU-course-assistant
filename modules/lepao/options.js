(function (global) {
  'use strict';
  function init() {
    const link = document.getElementById('lepaoOpenPage');
    if (link) link.href = chrome.runtime.getURL('modules/lepao/page.html');
  }
  global.BjtuLepaoOptions = {init};
  global.BjtuOptionsModules?.register('lepao',global.BjtuLepaoOptions);
})(globalThis);
