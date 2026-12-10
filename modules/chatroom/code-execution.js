(function initChatroomCodeExecution(global) {
  'use strict';
  let runtimeReady;
  async function executionRuntime() {
    if (global.parent !== global) {
      try {
        if (global.parent.location.origin === location.origin) {
          await global.parent.__bjtuApiReady;
          if (global.parent.BjtuApiPage) return global.parent;
        }
      } catch { /* Standalone/cross-origin hosts use this page's execution bridge. */ }
    }
    if (global.BjtuApiPage) return global;
    if (!runtimeReady) runtimeReady = (async () => {
      if (!global.BjtuModuleRegistry) await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('core/module-registry.js');
        script.onload = resolve; script.onerror = () => reject(new Error('无法加载扩展模块注册表'));
        document.head.append(script);
      });
      await global.BjtuModuleRegistry.loadScript('core/loaders/api-loader.js');
      if (!await global.__bjtuApiReady || !global.BjtuApiPage) throw new Error('请先安装扩展接口模块');
      return global;
    })().catch(error => { runtimeReady = null; throw error; });
    return runtimeReady;
  }
  function confirmCode({ code, mode, senderName }) {
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'chatroom-code-confirm';
      const title = document.createElement('h2'), warning = document.createElement('p'), preview = document.createElement('pre');
      title.textContent = `执行「${senderName}」发送的 ${mode} 代码？`;
      warning.textContent = '代码可能读取账号数据、修改页面或设置，请先核对内容。执行结果仅在本机显示，不会自动发送给对方';
      preview.textContent = code;
      const actions = document.createElement('div'), cancel = document.createElement('button'), accept = document.createElement('button');
      actions.className = 'actions';cancel.type = accept.type = 'button';
      cancel.className = 'secondary';cancel.textContent = '取消';accept.textContent = '执行';
      const finish = allowed => { dialog.close(); dialog.remove(); resolve(allowed); };
      cancel.addEventListener('click', () => finish(false));accept.addEventListener('click', () => finish(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) finish(false);
      });
      actions.append(cancel, accept);dialog.append(title, warning, preview, actions);document.body.append(dialog);dialog.showModal();cancel.focus();
    });
  }
  function bind(root, { senderName, senderId, messageId } = {}) {
    for (const block of root.querySelectorAll('.bjtu-md-codeblock-wrap[data-language]')) {
      const mode = String(block.dataset.language || '').toLowerCase();
      if (!['app', 'background', 'sandbox'].includes(mode) || block.querySelector('.chatroom-code-execute')) continue;
      const code = block.querySelector(':scope > pre > code')?.textContent;
      const toolbar = block.querySelector('.bjtu-md-codeblock-toolbar');
      if (!code?.trim() || !toolbar) continue;
      let result;
      const button = document.createElement('button');
      button.type = 'button';button.className = 'chatroom-code-execute';button.textContent = '执行';button.title = `确认后在 ${mode} 环境执行`;
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        try {
          if (!await confirmCode({ code, mode, senderName: senderName || '对方' })) return;
          button.textContent = '执行中…';
          if (!result) {
            result = document.createElement('div');result.className = 'chatroom-code-result';result.dataset.codeMode = mode;
            const heading = document.createElement('div'), label = document.createElement('span'), body = document.createElement('pre');
            heading.className = 'chatroom-code-result-heading';label.textContent = '执行结果';body.className = 'chatroom-code-result-body';body.setAttribute('role', 'status');
            heading.append(label, global.BjtuMarkdown.createCopyButton(() => body.textContent || '', undefined, {title:'复制执行结果'}));
            result.append(heading, body);block.after(result);
          }
          const body = result.querySelector('.chatroom-code-result-body');body.textContent = '执行中…';
          let runtime, outcome;
          try {
            runtime = await executionRuntime();
            const value = await runtime.BjtuApiPage.executeCode(code, mode);
            outcome = { ok: true, name: `code.${mode}`, result: value };
          } catch (error) { outcome = { ok: false, name: `code.${mode}`, error: String(error?.message || error) }; }
          const value = outcome.ok ? outcome.result : outcome.error;
          try { body.textContent = global.BjtuFormatResult(value); } catch { body.textContent = String(value); }
          result.classList.toggle('error', !outcome.ok);
          runtime?.BjtuExecutionHistory?.append({ mode, code, outcome, source: 'chatroom', senderId, senderName, messageId });
        } catch (error) {
          global.BjtuOptionsMessage?.show(String(error?.message || error), false);
        } finally { button.disabled = false;button.textContent = '执行'; }
      });
      block.querySelector(':scope > pre').after(button);
    }
  }
  global.BjtuChatroomCodeExecution = { bind };
})(globalThis);
