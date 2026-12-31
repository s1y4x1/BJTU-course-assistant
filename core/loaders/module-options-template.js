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
    const card = title?.closest('[data-open-page]');
    if (card) {
      const link = card.querySelector(':scope > a[data-module-page-link]') || card.ownerDocument.createElement('a');
      link.dataset.modulePageLink = title.dataset.moduleOptionsLink;
      link.href = url(card.dataset.openPage);
      link.className = 'module-functional-page-link';
      const name = card.dataset.pageLabel || title.textContent.trim();
      link.textContent = '打开' + (/^[a-z]/i.test(name) ? ' ' : '') + name;
      card.append(link);
    }
  }

  global.BjtuModuleOptionsTemplate = { render };
  const id = document.body?.dataset.optionsModule;
  if (id) render(document.body, 'modules/' + id + '/');
})(globalThis);
