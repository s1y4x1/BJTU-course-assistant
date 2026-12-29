/* AI 助手代理：解析最后一个 sandbox/app/background 代码块并循环执行。 */
(function initBjtuLlmAgent(global) {
  'use strict';

  const EXECUTION_BLOCK_PATTERN = /```(sandbox|app|background)\s*\n?([\s\S]*?)```/gi;
  const SYSTEM_PROMPT_PATH = 'modules/llm/SystemPrompt.md';
  const SYSTEM_PROMPT_DOCS_PLACEHOLDER = '{{LLM_DOCS}}';
  let systemPromptTemplatePromise = null;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function abortable(promise, signal) {
    if (!signal) return Promise.resolve(promise);
    if (signal.aborted) return Promise.reject(signal.reason || new DOMException('生成中止', 'AbortError'));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason || new DOMException('生成中止', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(promise).then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', onAbort);
      });
    });
  }

  function formatOutcomeError(outcome) {
    const parts = [];
    if (outcome?.code) parts.push(`错误代码：${outcome.code}`);
    parts.push(String(outcome?.error || '操作失败'));
    return parts.join('\n');
  }

  function limitOperationResult(text, limit, isString) {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length <= limit) return { text, notice: '' };
    let end = limit;
    while ((bytes[end] & 0xc0) === 0x80) end--;
    const prefix = new TextDecoder('utf-8',{ignoreBOM:true}).decode(bytes.subarray(0, end));
    const hint = isString
      ? `对相同字符串使用 .slice(本段起点 + ${prefix.length}) 续读（首次起点为 0，按 UTF-16 码元计，不是字节）。`
      : '可先用 JSON.stringify 将原结果转为字符串，从头分段读取，再按各段提示续读。';
    return {
      text: prefix,
      notice: `操作结果已截断：仅返回前 ${end} 字节（原结果 ${bytes.length} 字节）。未显示的数据不代表不存在。可缩小查询范围或只返回所需字段。对只读查询，${hint}不要重复执行有副作用的操作。`
    };
  }

  function parseExecutionBlocks(reply) {
    const originalText = String(reply || '');
    const suggestions = /(?:^|\n)[ \t]*```suggestions[ \t]*\n[\s\S]*?```[ \t]*$/i.exec(originalText);
    const text = suggestions ? originalText.slice(0, suggestions.index).trimEnd() : originalText;
    EXECUTION_BLOCK_PATTERN.lastIndex = 0;
    let match;
    const matches = [];
    while ((match = EXECUTION_BLOCK_PATTERN.exec(text))) {
      matches.push({
        index: match.index,
        end: match.index + match[0].length,
        mode: String(match[1] || '').toLowerCase(),
        code: String(match[2] || '')
      });
    }
    const item = matches.at(-1);
    if (!item) return null;
    return {
      cleanText: text.slice(0, item.index).trimEnd(),
      executions: [{
        mode: item.mode,
        code: item.code,
        name: `code.${item.mode}`,
        description: text.slice(item.end).trim()
      }]
    };
  }

  function parseTrailingExecution(reply) {
    return parseExecutionBlocks(reply)?.executions?.at(-1) || null;
  }

  function operationNamesInCode(code, operations, groups = []) {
    const source = String(code || '');
    const availableNames = new Set((groups || []).flatMap((group) => group?.operations || []).map((entry) => String(entry?.name ?? entry ?? '')));
    return (typeof operations?.operationList === 'function' ? operations.operationList() : [])
      .map((operation) => String(operation?.name || ''))
      .filter(Boolean)
      .filter((name) => availableNames.size === 0 || availableNames.has(name))
      .filter((name) => {
        const [namespace, method] = name.split('.');
        if (!namespace || !method) return false;
        const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(?:^|[^\\w$])${escapePattern(namespace)}\\s*\\.\\s*${escapePattern(method)}\\s*\\(`).test(source);
      });
  }

  function loadSystemPromptTemplate() {
    if (!systemPromptTemplatePromise) {
      const url = chrome.runtime.getURL(SYSTEM_PROMPT_PATH);
      systemPromptTemplatePromise = fetch(url).then(async (response) => {
        if (!response.ok) throw new Error(`系统提示词加载失败：HTTP ${response.status}`);
        const template = (await response.text()).trim();
        if (!template.includes(SYSTEM_PROMPT_DOCS_PLACEHOLDER)) {
          throw new Error(`系统提示词缺少占位符 ${SYSTEM_PROMPT_DOCS_PLACEHOLDER}`);
        }
        return template;
      });
    }
    return systemPromptTemplatePromise;
  }

  async function buildSystemPrompt({ llmDocs = '' } = {}) {
    const template = await loadSystemPromptTemplate();
    return template.replace(SYSTEM_PROMPT_DOCS_PLACEHOLDER, String(llmDocs || '').trim());
  }

  async function ensureLoggedIn(client) {
    if (!client) throw new Error('AI 助手客户端未就绪');
    if (await client.isLoggedIn()) return;
    throw Object.assign(new Error('尚未登录通义千问，请先打开 https://chat.qwen.ai/ 登录'), { code: 'NOT_LOGGED_IN' });
  }

  async function runTurn(options) {
    const {
      modelId,
      userText,
      systemPrompt = '',
      chatId,
      parentId: previousParentId = '',
      enabledOps,
      groups,
      onDelta,
      onEvent,
      signal,
      turnRef,
      maxIterations = 6,
      operationResultLimitBytes = 16384,
      thinking = false,
      getThinking,
      askUser,
      onRetryRequest,
      sessionRef,
      alwaysAllowedOperations = [],
      onAlwaysAllowOperations,
      alwaysAllow = false,
      parentIdExplicit = false
    } = options || {};
    const client = options?.client || global.BjtuQwenClient;
    const operations = global.BJTUCA;
    if (!client || !operations) throw new Error('AI 助手模块未就绪');
    await ensureLoggedIn(client);

    const providedChatId = String(chatId || '');
    let effectiveChatId = providedChatId;
    let fetchedHistory = [];
    if (providedChatId && typeof client.fetchChatHistory === 'function') {
      try {
        fetchedHistory = await client.fetchChatHistory(providedChatId);
      } catch {
        // 拉取失败：保守按已有会话处理
      }
    }
    if (!effectiveChatId) throw new Error('未提供共享会话 ID');
    if (turnRef) turnRef.chatId = effectiveChatId;

    let parentId = String(previousParentId || '');
    if (!parentIdExplicit && fetchedHistory.length && !parentId) {
      const list = Array.isArray(fetchedHistory) ? fetchedHistory : [];
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const msg = list[i];
        if (String(msg?.role || '') === 'assistant') {
          const id = String(msg?.response_id || msg?.id || '');
          if (id) {
            parentId = id;
            break;
          }
        }
      }
    }
    let fullText = '';
    let lastResultText = '';
    let lastCleanReply = '';
    let pendingOperationResult;
    let hasPendingOperationResult = false;

    const loopSession = options.sessionRef || {};
    const turnAllowedModes = new Set();
    const persistentAllowedOperations = new Set((alwaysAllowedOperations || []).map(String));
    if (alwaysAllow === true) loopSession.alwaysAllow = true;
    const iterationLimit = maxIterations === null || maxIterations === '' ? Infinity : Number(maxIterations) > 0 ? Number(maxIterations) : 6;
    let effectiveLimit = loopSession.alwaysAllow === true ? Infinity : iterationLimit;
    let iteration = 0;

    while (true) {
      if (signal?.aborted) throw signal.reason || new DOMException('生成中止', 'AbortError');

      if (iteration >= effectiveLimit) {
        const decision = typeof askUser === 'function'
          ? await askUser({ message: '操作调用次数过多，是否继续？', mode: 'iterate', count: iterationLimit })
          : null;
        if (!decision || decision.action === 'stop') {
          onEvent?.({ stoppedByLimit: true, iteration });
          return {
            chatId: effectiveChatId,
            responseId: parentId,
            modelId,
            text: lastCleanReply,
            fullText,
            operations: [],
            final: lastCleanReply,
            stoppedByLimit: true
          };
        }
        if (decision.action === 'always') {
          loopSession.alwaysAllow = true;
          effectiveLimit = Infinity;
          continue;
        }
        const extra = Math.max(1, Number(decision.count) || 0);
        effectiveLimit = iteration + extra;
        continue;
      }

      const systemText = String(systemPrompt || '');
      const content = iteration === 0
        ? (systemText ? `${systemText}\n\n---\n\n${userText}` : userText)
        : lastResultText;
      if (turnRef) {
        turnRef.retryText = content;
        turnRef.retryParentId = parentId;
      }
      const requestThinking = typeof getThinking === 'function'
        ? (await getThinking()) === true
        : thinking === true;
      const files=iteration===0 && Array.isArray(options.attachments)?options.attachments:[];
      const attachments=files.length && client.prepareAttachments?await client.prepareAttachments(files,{modelId}):[];
      const message = client.buildUserMessage({ modelId, content, thinking: requestThinking, attachments });
      message.parent_id = parentId || null;
      message.parentId = parentId || null;

      let response;
      const fullTextBeforeRequest = fullText;
      try {
        response = await client.streamCompletions({
          chatId: effectiveChatId,
          modelId,
          parentId,
          messages: [message],
          onEvent: (event) => {
            if (event?.responseId && turnRef) {
              turnRef.responseId = String(event.responseId);
            }
            if (event?.responseParentId && turnRef) {
              turnRef.lastMessageId = String(event.responseParentId);
            }
            if (event?.streamRestart) {
              fullText = fullTextBeforeRequest;
              onEvent?.({ streamRestart: true, iteration });
            } else if (event?.thinking) {
              onEvent?.({ thinking: event.thinking, iteration });
            } else if (event?.text) {
              fullText += event.text;
              onDelta?.(event.text);
            } else if (event?.functionCall) {
              onEvent?.({ functionCall: event.functionCall, iteration });
            } else if (event?.functionResult) {
              onEvent?.({ functionResult: event.functionResult, iteration });
            } else if (event?.finished) {
              onEvent?.({ finished: true, iteration });
            } else if (event?.meta) {
              onEvent?.({ meta: event.meta, iteration });
            }
          },
          signal
        });
      } catch (error) {
        if (error?.name === 'AbortError' || signal?.aborted) throw error;
        const code = String(error?.code || '');
        if (code === 'REQUEST_ENDED') {
          return {
            chatId: effectiveChatId,
            responseId: String(error?.responseId || turnRef?.responseId || parentId || ''),
            modelId,
            text: '',
            fullText: fullTextBeforeRequest,
            operations: [],
            final: '',
            historyReloadRequired: true
          };
        }
        if (code === 'NOT_LOGGED_IN' || code === 'DISABLED') throw error;
        const decision = typeof onRetryRequest === 'function'
          ? await onRetryRequest({
            message: String(error?.message || error),
            code,
            validationUrl: String(error?.validationUrl || ''),
            chatId: effectiveChatId,
            afterOperationResult: hasPendingOperationResult,
            operationResult: hasPendingOperationResult ? pendingOperationResult : undefined
          })
          : null;
        if (decision !== 'retry') throw error;
        continue;
      }
      hasPendingOperationResult = false;
      pendingOperationResult = undefined;
      parentId = String(response?.responseId || parentId);
      if (turnRef) turnRef.responseId = parentId;
      if (turnRef) turnRef.lastMessageId = String(response?.responseParentId || turnRef.lastMessageId || '');
      const replyText = String(response?.text || '');
      const parsedExecution = parseExecutionBlocks(replyText);
      if (!parsedExecution) {
        return {
          chatId: effectiveChatId,
          responseId: parentId,
          modelId,
          text: replyText,
          fullText,
          operations: [],
          final: replyText
        };
      }

      lastCleanReply = parsedExecution.cleanText;
      const outcomes = [];
      for (const execution of parsedExecution.executions) {
        const operationNames = operationNamesInCode(execution.code, operations, groups);
        onEvent?.({ operation: { name: execution.name, mode: execution.mode, code: execution.code, description: execution.description, operationNames }, iteration });
        let outcome;
        if (execution.mode !== 'sandbox') {
          const sessionAllowedModes = loopSession.alwaysAllowedModes || (loopSession.alwaysAllowedModes = {});
          const operationsAllowed = operationNames.length > 0
            && operationNames.every((name) => persistentAllowedOperations.has(name));
          let allowed = turnAllowedModes.has(execution.mode)
            || sessionAllowedModes[execution.mode] === true
            || operationsAllowed;
          if (!allowed && typeof askUser === 'function') {
            const preview = execution.code.trim().slice(0, 500);
            const explanation = String(execution.description || '').trim();
            const decision = await askUser({
              mode: 'operation-permission',
              executionMode: execution.mode,
              operationNames,
              message: [
                `AI 助手请求在 ${execution.mode} 环境执行 JavaScript，是否允许？`,
                explanation ? `操作说明：${explanation}` : '',
                preview ? `代码：\n${preview}` : ''
              ].filter(Boolean).join('\n\n'),
              count: 1
            });
            if (decision?.action === 'always-turn') {
              turnAllowedModes.add(execution.mode);
              allowed = true;
            } else if (decision?.action === 'always-session') {
              sessionAllowedModes[execution.mode] = true;
              allowed = true;
            } else if (decision?.action === 'always-operations' && operationNames.length) {
              operationNames.forEach((name) => persistentAllowedOperations.add(name));
              await onAlwaysAllowOperations?.([...persistentAllowedOperations]);
              allowed = true;
            } else {
              allowed = decision?.action === 'continue';
            }
          }
          outcome = allowed
            ? await abortable(operations.executeCode(execution.mode, execution.code), signal)
            : { ok: false, name: execution.name, code: 'USER_DENIED', error: `用户拒绝在 ${execution.mode} 环境执行 JavaScript` };
        } else {
          outcome = await abortable(operations.executeCode(execution.mode, execution.code), signal);
        }
        outcomes.push({ execution, outcome });
        onEvent?.({ operationResult: outcome, iteration });
      }
      pendingOperationResult = outcomes.map(({ outcome }) => outcome);
      hasPendingOperationResult = true;

      const { execution, outcome } = outcomes[0];
      const result = limitOperationResult(outcome.ok ? operations.formatResult(outcome.result) : formatOutcomeError(outcome), operationResultLimitBytes, outcome.ok && typeof outcome.result === 'string');
      lastResultText = [
        `\`\`\`res: ${execution.mode}`,
        result.text,
        '```',
        result.notice,
        outcome.ok ? '' : '若该操作无法成功（例如需要用户先登录、操作不可用，或修正后仍失败），请直接给出最终答复，不要再重复调用。'
      ].filter(Boolean).join('\n');
      iteration += 1;
    }
  }

  global.BjtuLlmAgent = {
    parseTrailingExecution,
    parseExecutionBlocks,
    operationNamesInCode,
    buildSystemPrompt,
    runTurn
  };
})(globalThis);
