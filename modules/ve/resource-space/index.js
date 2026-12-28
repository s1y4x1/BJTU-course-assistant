// Resource-space loading and interaction. The page owns shared account/cache state.

let resourceSpaceSearchKeyword = '';
let veResourceSpaceInitialized = false;

function getResourceSpaceSelectableIds() {
  const list = Array.isArray(window.resourceSpaceItems) ? window.resourceSpaceItems : [];
  return list
    .map((it) => String(it?.id || '').trim())
    .filter((id) => id && !isResourceDownloadActive(id));
}

function invertResourceSpaceSelectionByVisibleItems() {
  const ids = getResourceSpaceSelectableIds();
  ids.forEach((id) => {
    if (window.resourceSpaceSelected.has(id)) window.resourceSpaceSelected.delete(id);
    else window.resourceSpaceSelected.add(id);
  });

  if (resourceSpaceList instanceof HTMLElement) {
    const cbs = resourceSpaceList.querySelectorAll('input[data-action="resource-check"][data-resource-id]');
    cbs.forEach((el) => {
      if (!(el instanceof HTMLInputElement)) return;
      const id = String(el.dataset.resourceId || '').trim();
      if (!id || isResourceDownloadActive(id)) return;
      el.checked = window.resourceSpaceSelected.has(id);
    });
  }
  refreshResourceInvertButton();
}

async function loadResourceSpaceForCurrentAccount(searchName = resourceSpaceSearchKeyword, options = {}) {
  if (!resourceSpaceSection || !resourceSpaceList) return;
  const keyword = normalizeResourceSearchKeyword(searchName);
  resourceSpaceSearchKeyword = keyword;
  if (resourceSearchInput instanceof HTMLInputElement && resourceSearchInput.value !== keyword) {
    resourceSearchInput.value = keyword;
  }
  const loadVersion = ++window.resourceSpaceLoadVersion;
  const resourcesDone = globalThis.BjtuAppSplash?.start('veResources', '资源空间', 'network');
  const isStale = () => loadVersion !== window.resourceSpaceLoadVersion;

  setResourceSpaceStatus(keyword ? `资源空间加载中（搜索：${keyword}）…` : '资源空间加载中…');
  resourceSpaceList.innerHTML = '';
  window.resourceDownloadTasks = {};
  resetResourceDownloadBatch();
  updateResourceDownloadTotals();

  try {
    const firstRows = 10;
    let payload = await fetchResourceSpaceListRaw(firstRows, keyword);
    if (isStale()) return;

    if (payload.loginRequired) {
      resourcesDone?.('未登录或登录已失效');
      window.resourceSpaceItems = [];
      window.resourceSpaceSelected = new Set();
      window.resourceDownloadTasks = {};
      resetResourceDownloadBatch();
      setResourceSpaceCount(0);
      setResourceSpaceStatus('未登录或登录已失效，请先登录智慧课程平台', 'warning');
      renderResourceSpaceList();
      if (options.suppressLoginPrompt !== true) {
        handleLoginRequired(() => {
          loadResourceSpaceForCurrentAccount(searchName);
        }, null, '登录已失效，请输入账号登录');
      }
      return;
    }

    let normalized = normalizeVeResourceItems(payload.result);

    if (payload.total > firstRows) {
      window.resourceSpaceItems = normalized;
      window.resourceSpaceSelected = new Set();
      window.resourceDownloadTasks = {};
      resetResourceDownloadBatch();
      setResourceSpaceCount(normalized.length, 'loaded');
      setResourceSpaceStatus(`已加载 ${normalized.length} 个资源文件，正在继续加载…`);
      renderResourceSpaceList();

      payload = await fetchResourceSpaceListRaw(payload.total, keyword);
      if (isStale()) return;
      normalized = normalizeVeResourceItems(payload.result);
    }

    window.resourceSpaceItems = normalized;
    window.resourceSpaceSelected = new Set();
    window.resourceDownloadTasks = {};
    resetResourceDownloadBatch();
    setResourceSpaceCount(normalized.length);
    setResourceSpaceStatus('');
    renderResourceSpaceList();
  } catch (err) {
    resourcesDone?.(err);
    if (isStale()) return;
    window.resourceSpaceItems = [];
    window.resourceSpaceSelected = new Set();
    window.resourceDownloadTasks = {};
    resetResourceDownloadBatch();
    setResourceSpaceCount(0);
    setResourceSpaceStatus(`资源空间加载失败：${String(err?.message || err)}`, 'error');
    renderResourceSpaceList();
  } finally {
    resourcesDone?.();
  }
}

function initializeVeResourceSpace() {
  if (veResourceSpaceInitialized) return;
  veResourceSpaceInitialized = true;
  if (resourceCopySelectedBtn) {
    resourceCopySelectedBtn.addEventListener('click', () => {
      const selected = getSelectableDownloadItems().filter((it) => window.resourceSpaceSelected.has(String(it.id || '')));
      if (!selected.length) {
        return;
      }
      let text = '';
      if (selected.length === 1) {
        text = String(selected[0]?.url || '').trim();
      } else {
        text = selected
          .map((it) => {
            const name = String(it?.name || '未命名文件').trim();
            const link = String(it?.url || '').trim();
            if (!link) return '';
            return `${name}\n${link}`;
          })
          .filter(Boolean)
          .join('\n\n');
      }
      if (!text) {
        showToast('选中项没有可复制链接', 'warning', 1200);
        return;
      }
      navigator.clipboard.writeText(text).then(() => {
        showToast('已复制选中链接', 'success', 1200);
      });
    });
  }

  if (resourceInvertBtn) {
    resourceInvertBtn.addEventListener('click', () => {
      const ids = getResourceSpaceSelectableIds();
      if (!ids.length) {
        return;
      }
      invertResourceSpaceSelectionByVisibleItems();
    });
  }

  if (resourceSearchInput instanceof HTMLInputElement) {
    const submitSearch = () => {
      const keyword = normalizeResourceSearchKeyword(resourceSearchInput.value);
      if (keyword === resourceSpaceSearchKeyword) return;
      loadResourceSpaceForCurrentAccount(keyword).catch(() => { });
    };
    resourceSearchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      submitSearch();
    });
    resourceSearchInput.addEventListener('blur', () => {
      submitSearch();
    });
  }

  if (resourceDownloadSelectedBtn) {
    resourceDownloadSelectedBtn.addEventListener('click', () => {
      const selected = getSelectableDownloadItems().filter((it) => {
        const rid = String(it.id || '').trim();
        return window.resourceSpaceSelected.has(rid) && !isResourceDownloadActive(rid);
      });
      if (!selected.length) {
        return;
      }

      const hasActiveOrQueued = Object.values(window.resourceDownloadTasks || {}).some((t) => !!t?.active)
        || (window.resourceDownloadQueue || []).some((q) => q && !q.cancelled);
      if (!hasActiveOrQueued) {
        window.resourceDownloadCompletedContribution = { loadedBytes: 0, totalBytes: 0 };
        window.resourceDownloadQueueStatus = { totalFiles: 0, savedFiles: 0 };
      }

      let queuedCount = 0;
      selected.forEach((item, idx) => {
        const rid = String(item?.id || '').trim();
        if (!rid) return;
        queuedCount++;
        setResourceSpaceStatus(`下载队列 ${Math.min(selected.length, idx + 1)}/${selected.length}: ${String(item?.name || '未命名文件')}`);
        enqueueResourceDownload(item).then(() => {
          window.resourceDownloadQueueStatus.savedFiles = Math.max(0, Number(window.resourceDownloadQueueStatus?.savedFiles || 0) + 1);
          refreshResourceQueueStatusText();
        }).catch((err) => {
          const msg = String(err?.message || err || '');
          if (msg.includes('下载已取消')) {
            refreshResourceQueueStatusText();
            return;
          }
          showToast(`下载失败：${String(item?.name || '未命名文件')} (${msg})`, 'error', 2200);
          refreshResourceQueueStatusText();
        });
        window.resourceSpaceSelected.delete(rid);
      });

      refreshResourceInvertButton();
      if (queuedCount > 0) {
        const prevTotal = Math.max(0, Number(window.resourceDownloadQueueStatus?.totalFiles || 0));
        window.resourceDownloadQueueStatus.totalFiles = prevTotal + queuedCount;
        refreshResourceQueueStatusText();
        showToast(`已加入队列 ${queuedCount} 个文件`, 'success', 1200);
      }
    });
  }

  if (resourceSpaceList) {
    resourceSpaceList.addEventListener('click', async (e) => {
      const rawTarget = e.target;
      const t = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement;
      if (!(t instanceof HTMLElement)) return;

      const titleRow = t.closest('.resource-row-title');
      if (titleRow instanceof HTMLElement && !t.closest('a,button,input,textarea,select,label')) {
        const rowScope = titleRow.closest('.file-item') || titleRow;
        const cb = rowScope.querySelector('input[data-action="resource-check"][data-resource-id]');
        if (cb instanceof HTMLInputElement) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }

      const action = String(t.dataset.action || '').trim();
      const id = String(t.dataset.resourceId || '').trim();
      if (!action || !id) return;
      const item = findSelectableDownloadItemById(id);
      if (!item) return;

      if (action === 'resource-check' && t instanceof HTMLInputElement) {
        if (t.checked) window.resourceSpaceSelected.add(id);
        else window.resourceSpaceSelected.delete(id);
        return;
      }

      if (action === 'resource-copy') {
        navigator.clipboard.writeText(cleanRpUrl(String(item.url || ''), { keepG: true })).then(() => {
          showToast('链接已复制', 'success', 1200);
        });
        return;
      }

      if (action === 'resource-cancel-download') {
        const cancelled = cancelResourceDownload(id);
        if (cancelled) {
          showToast('已取消下载', 'warning', 1000);
        }
        return;
      }

      if (action === 'resource-download') {
        try {
          if (!item.url && item.rpId) {
            const result = await fetchCoursewareRpUrl(item.rpId);
            const rpUrl = String(result?.url || '').trim();
            if (rpUrl) {
              item.url = rpUrl;
            } else if (result?.loginExpired) {
              await restartVePlatformForLoginExpired('资源下载链接获取失败，正在重启智慧课程平台…');
              showToast('获取下载链接失败', 'error', 1800);
              return;
            } else {
              showToast('获取下载链接失败', 'error', 1800);
              return;
            }
          }
          await enqueueResourceDownload(item);
          showToast('下载完成', 'success', 1200);
        } catch (err) {
          const msg = String(err?.message || err || '');
          if (msg.includes('下载已取消')) {
            // 取消操作的点击分支已经即时提示，异步任务结束时不再重复显示。
          } else {
            showToast(`下载失败：${msg}`, 'error', 1800);
          }
        }
        return;
      }
    });

    resourceSpaceList.addEventListener('change', (e) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement)) return;
      if (String(t.dataset.action || '') !== 'resource-check') return;
      const id = String(t.dataset.resourceId || '').trim();
      if (!id) return;
      if (isResourceDownloadActive(id)) {
        t.checked = false;
        refreshResourceInvertButton();
        return;
      }
      if (t.checked) window.resourceSpaceSelected.add(id);
      else window.resourceSpaceSelected.delete(id);
      refreshResourceInvertButton();
    });
  }
}

globalThis.BjtuVeResourceSpace = Object.freeze({ initialize: initializeVeResourceSpace });
