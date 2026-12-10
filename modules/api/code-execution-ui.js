(function initCodeExecutionUI(global) {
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
      dialog.className = 'api-code-confirm';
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
  function formatOutcome(outcome) {
    if (outcome && typeof outcome === 'object' && typeof outcome.ok === 'boolean') {
      if (outcome.ok) return global.BjtuFormatResult(outcome.result);
      return [outcome.code ? `错误代码：${outcome.code}` : '', String(outcome.error || '操作失败')].filter(Boolean).join('\n');
    }
    return global.BjtuFormatResult(outcome);
  }
  function createResultCard({ title = '操作结果', loading = true } = {}) {
    const card = document.createElement('div'), heading = document.createElement('div'), label = document.createElement('span'), body = document.createElement('div');
    card.className = 'execution-result-card';heading.className = 'execution-result-heading';label.textContent = title;
    body.className = 'execution-result-body';body.setAttribute('role', 'status');heading.append(label);card.append(heading, body);
    if (loading) {
      body.classList.add('execution-result-loading');
      const spinner = document.createElement('span');spinner.className = 'execution-result-spinner';spinner.setAttribute('aria-hidden', 'true');
      body.append(spinner, document.createTextNode('执行中…'));
    }
    return card;
  }
  function completeResultCard(card, { heading = card.querySelector(':scope > .execution-result-heading'), body = card.querySelector(':scope > .execution-result-body') } = {}) {
    if (!heading || !body) return;
    card.classList.add('execution-result-card');heading.classList.add('execution-result-heading');body.classList.add('execution-result-body');body.classList.remove('execution-result-loading');
    let actions = heading.querySelector('.execution-result-actions');
    if (!actions) { actions = document.createElement('span');actions.className = 'execution-result-actions';heading.append(actions); }
    actions.replaceChildren();
    if (global.BjtuFileSizeEmphasis) {
      const bytes = new TextEncoder().encode(body.textContent || '').byteLength, size = document.createElement('span');
      size.className = 'execution-result-size file-size-emphasis';size.dataset.fileSizeBytes = String(bytes);
      size.textContent = global.BjtuFileSizeEmphasis.formatBytes(bytes);global.BjtuFileSizeEmphasis.applyBytes(size, bytes);actions.append(size);
    }
    actions.append(global.BjtuMarkdown.createCopyButton(() => body.textContent || '', undefined, {title:'复制执行结果'}));
  }
  function setResult(card, outcome, { text } = {}) {
    const body = card.querySelector(':scope > .execution-result-body');
    try { body.textContent = text === undefined ? formatOutcome(outcome) : text; }
    catch { body.textContent = String(outcome?.ok ? outcome.result : outcome?.error || outcome); }
    card.classList.toggle('error', outcome?.ok === false);completeResultCard(card);
  }
  function rememberExecution(outcome, {code,mode,runtime = global,...metadata} = {}) {
    try {
      const recorded = runtime?.BjtuApiPage.serializeValue ? runtime.BjtuApiPage.serializeValue(outcome) : outcome;
      runtime?.BjtuExecutionHistory?.append({mode,code,outcome:recorded,...metadata});
    } catch (error) { console.warn('[bjtu] 保存执行历史失败：', error); }
  }
  async function execute({ code, mode = 'sandbox', runtime, remember = true, ...metadata }) {
    let outcome;
    try {
      runtime ||= await executionRuntime();
      outcome = {ok:true,name:`code.${mode}`,result:await runtime.BjtuApiPage.executeCode(code, mode)};
    } catch (error) { outcome = {ok:false,name:`code.${mode}`,code:String(error?.code || 'CODE_EXECUTION_FAILED'),error:String(error?.message || error)}; }
    if (remember) rememberExecution(outcome, {code,mode,runtime,...metadata});
    return outcome;
  }
  function createExecuteButton({ code, mode, senderName, confirmation = true, onExecute, className = '' }) {
    const button = document.createElement('button');button.type = 'button';button.className = `code-execute-button ${className}`.trim();button.textContent = '执行';
    button.title = `${confirmation && mode !== 'sandbox' ? '确认后' : ''}在 ${mode} 环境执行`;
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        if (confirmation && mode !== 'sandbox' && !await confirmCode({code,mode,senderName:senderName || '对方'})) return;
        button.textContent = '执行中…';await onExecute();
      } catch (error) { global.BjtuOptionsMessage?.show(String(error?.message || error), false); }
      finally { button.disabled = false;button.textContent = '执行'; }
    });
    return button;
  }
  function bindCodeBlocks(root, { senderName, senderId, messageId, source = 'message' } = {}) {
    for (const block of root.querySelectorAll('.bjtu-md-codeblock-wrap[data-language]')) {
      const mode = String(block.dataset.language || '').toLowerCase();
      if (!['app', 'background', 'sandbox'].includes(mode) || block.querySelector('.code-execute-button')) continue;
      const code = block.querySelector(':scope > pre > code')?.textContent;
      const toolbar = block.querySelector('.bjtu-md-codeblock-toolbar');
      if (!code?.trim() || !toolbar) continue;
      let result;
      const button = createExecuteButton({code,mode,senderName,onExecute:async () => {
          if (!result) {
            result = createResultCard({title:'执行结果'});result.dataset.codeMode = mode;block.after(result);
          }
          result.querySelector('.execution-result-body').textContent = '执行中…';
          setResult(result, await execute({code,mode,source,senderId,senderName,messageId}));
      }});
      block.querySelector(':scope > pre').after(button);
    }
  }
  global.BjtuCodeExecutionUI = { bindCodeBlocks, createExecuteButton, createResultCard, completeResultCard, setResult, execute, formatOutcome, rememberExecution };
})(globalThis);
