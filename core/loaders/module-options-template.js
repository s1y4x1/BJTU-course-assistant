(function (global) {
  'use strict';

  // Native elements remain in place: controllers, tips and cached fragments
  // all rely on their IDs, sibling order and checked/disabled attributes.
  function render(root, directory) {
    const url = file => global.chrome?.runtime?.getURL
      ? chrome.runtime.getURL(directory + file) : file;
    const title = root.querySelector('[data-module-options-link]');
    if (title) {
      title.classList.add('module-options-page-link');
      title.href = url('options.html');
      if (!title.title) title.title = '在当前页面打开' + title.textContent.trim() + '选项';
    }
    // Shorthand: <label data-checkbox="settingId">说明</label>.
    for (const label of root.querySelectorAll('label[data-checkbox]')) {
      if (label.querySelector('input')) continue;
      const input = root.ownerDocument.createElement('input');
      input.type = 'checkbox';
      input.id = label.dataset.checkbox;
      input.defaultChecked = label.hasAttribute('data-checked');
      label.prepend(input);
    }
    for (const link of root.querySelectorAll('a[data-module-page-link]')) {
      link.href = url(link.dataset.page || 'page.html');
      if (!link.className) link.className = 'option-action-link';
    }
  }

  global.BjtuModuleOptionsTemplate = { render };
  const id = document.body?.dataset.optionsModule;
  if (id) render(document.body, 'modules/' + id + '/');
})(globalThis);
