// Resource-space list UI. Shared transfer progress stays in resource-download.js.

function setResourceSpaceStatus(text = '', tone = 'normal') {
  if (!resourceSpaceStatus) return;
  resourceSpaceStatus.textContent = String(text || '');
  if (tone === 'error') {
    resourceSpaceStatus.style.color = '#b91c1c';
  } else if (tone === 'success') {
    resourceSpaceStatus.style.color = '#166534';
  } else if (tone === 'warning') {
    resourceSpaceStatus.style.color = '#92400e';
  } else {
    resourceSpaceStatus.style.color = '#64748b';
  }
}

function setResourceSpaceCount(count = 0, mode = 'total') {
  if (!resourceSpaceCount) return;
  const n = Math.max(0, Number(count) || 0);
  if (String(mode) === 'loaded') {
    resourceSpaceCount.textContent = `已加载 ${n} 个资源文件`;
    return;
  }
  resourceSpaceCount.textContent = `共 ${n} 个资源文件`;
}

function refreshResourceSelectedActions() {
  if (resourceSelectAllBtn) resourceSelectAllBtn.disabled = typeof getResourceSpaceSelectableIds !== 'function' || getResourceSpaceSelectableIds().length === 0;
  const selected = typeof getSelectableDownloadItems === 'function'
    ? getSelectableDownloadItems().filter((item) => window.resourceSpaceSelected.has(String(item.id || '')))
    : [];
  if (resourceCopySelectedBtn) resourceCopySelectedBtn.disabled = selected.length === 0;
  if (resourceDownloadSelectedBtn) {
    resourceDownloadSelectedBtn.disabled = !selected.some((item) => !isResourceDownloadActive(String(item.id || '').trim()));
  }
}

function refreshResourceSelectAllButton() {
  refreshResourceSelectedActions();
  if (!(resourceSelectAllBtn instanceof HTMLButtonElement)) return;
  const ids = getResourceSpaceSelectableIds();
  resourceSelectAllBtn.textContent = '反选';
  if (!ids.length) {
    resourceSelectAllBtn.disabled = true;
    return;
  }
  resourceSelectAllBtn.disabled = false;
}

function renderResourceSpaceList() {
  if (!resourceSpaceList) return;
  const list = Array.isArray(window.resourceSpaceItems) ? window.resourceSpaceItems : [];
  if (!list.length) {
    resourceSpaceList.replaceChildren();
    if (!String(resourceSpaceStatus?.textContent || '').trim()) setResourceSpaceStatus('暂无资源文件');
    refreshResourceSelectAllButton();
    return;
  }
  if (resourceSpaceStatus?.textContent === '暂无资源文件') setResourceSpaceStatus('');

  resourceSpaceList.innerHTML = list.map((it) => {
    const id = String(it.id || '').trim();
    const checked = window.resourceSpaceSelected.has(id) ? 'checked' : '';
    const name = String(it.name || '未命名文件').trim();
    const uploadTime = String(it.inputTime || '未知').trim();
    const sizeMb = String(it.sizeMb || '未知').trim();
    const sizeStyle = buildResourceSizeEmphasisStyle(it?.sizeMbRaw);
    const url = String(it.url || '').trim();
    return `
      <div class="file-item" data-resource-id="${escapeHtml(id)}">
              <div class="resource-row-title">
                <input type="checkbox" data-action="resource-check" data-resource-id="${escapeHtml(id)}" ${checked}>
                <span class="resource-name">${escapeHtml(name)}</span>
                <span class="resource-time-inline file-size-emphasis" data-file-size-mb="${escapeHtml(String(Number(it?.sizeMbRaw) || 0))}" style="${sizeStyle}">${escapeHtml(sizeMb)}</span>
                <span class="resource-time-inline">上传时间: ${BjtuDateTime.html(uploadTime)}</span>
              </div>
              <div class="resource-link-row">
                <a class="resource-url" data-filename="${escapeHtml(ensureResourceDownloadFileName(it, url))}" href="${escapeHtml(url || '#')}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>
                <button class="btn resource-copy-btn" data-action="resource-copy" data-resource-id="${escapeHtml(id)}">复制</button>
                <button class="btn resource-download-btn" data-action="resource-download" data-resource-id="${escapeHtml(id)}">下载</button>
              </div>
        <div class="resource-download-progress" style="display:none;">
          <div class="progress-bar-container"><div class="progress-bar"></div></div>
          <div class="resource-download-meta">
            <span class="resource-dl-status"></span>
            <span class="resource-dl-size"></span>
            <span class="resource-dl-speed"></span>
            <span class="resource-dl-eta"></span>
          </div>
        </div>
      </div>
    `;
  }).join('');
  refreshResourceSelectAllButton();
  updateResourceDownloadTotals();
}
