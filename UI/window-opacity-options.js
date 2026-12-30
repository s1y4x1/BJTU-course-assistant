(() => {
  'use strict';

  function requirementForSurface(id) {
    if (id.startsWith('app')) return [id.slice(3).replace(/Page$/, '').toLowerCase()];
    if (/^(ve|portal)/.test(id)) return ['ve'];
    if (id.startsWith('academic')) return ['academic'];
    if (id === 'balanceQr') return ['ecard', 'campusnet'];
    if (id === 'mailPreview') return ['mail'];
    if (id === 'chatroomEditor') return ['chatroom'];
    if (id === 'llmOpsPopover') return ['llm'];
    return [];
  }

  function setRowHidden(row, hidden) {
    row.hidden = hidden;
    if (hidden) row.style.setProperty('display', 'none', 'important');
    else row.style.removeProperty('display');
  }

  globalThis.initWindowOpacityOptions = async function initWindowOpacityOptions() {
    const container = document.getElementById('windowOpacity');
    if (!container || container.querySelector('input')) return;
    const { defaults, surfaces, effectMax, normalize } = globalThis.BjtuWindowOpacity;
    const keys = Object.keys(defaults);
    const values = {...defaults};
    const controls = [];
    const records = [];
    const surfaceRecords = new Map();

    function addRow(parent, name, idsOrGetter, group = '', meta = {}) {
      const isAggregate = typeof idsOrGetter === 'function';
      const getTargets = isAggregate ? idsOrGetter : () => idsOrGetter;
      const firstTargets = isAggregate ? [] : idsOrGetter;
      const sliderBase = group || (isAggregate ? meta.sliderKey : firstTargets[0]);
      const requirement = meta.requirement || [];
      const getRowKeys = () => getTargets().flatMap((id) => [
        'transparency_' + id,
        'blur_' + id
      ]);
      const row = document.createElement('div');
      setRowHidden(row, true);
      row.className = 'window-opacity-row';
      row.dataset.requiredModules = requirement.join(' ');
      if (meta.surfaceId) row.dataset.surfaceId = meta.surfaceId;
      if (meta.aggregate) row.dataset.aggregate = meta.aggregate;
      const record = {
        row,
        requirement,
        getTargets,
        isAggregate,
        visible: true
      };
      records.push(record);
      if (meta.surfaceId && !isAggregate) surfaceRecords.set(meta.surfaceId, record);

      const title = document.createElement('span');
      title.textContent = name;
      row.append(title);
      for (const kind of ['transparency', 'blur']) {
        const blur = kind === 'blur';
        const label = document.createElement('label');
        label.textContent = blur ? '高斯模糊' : '透明度';
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.id = kind + '_' + sliderBase;
        slider.min = 0;
        slider.max = effectMax(kind + '_' + sliderBase);
        slider.setAttribute('aria-label', name + label.textContent);
        const output = document.createElement('output');
        output.htmlFor.add(slider.id);
        controls.push(() => {
          const targets = getTargets().map((id) => kind + '_' + id);
          if (!targets.length) {
            slider.disabled = true;
            output.value = '—';
            slider.setAttribute('aria-valuetext', output.value);
            return;
          }
          slider.disabled = false;
          const first = values[targets[0]];
          const mixed = targets.some((key) => values[key] !== first);
          slider.value = mixed
            ? Math.round(targets.reduce((sum, key) => sum + values[key], 0) / targets.length)
            : first;
          output.value = mixed ? '不同' : first + (blur ? 'px' : '%');
          slider.setAttribute('aria-valuetext', output.value);
        });
        slider.addEventListener('input', () => {
          const targets = getTargets();
          if (!targets.length) return;
          const value = slider.valueAsNumber;
          if (!Number.isFinite(value)) return;
          void chrome.storage.local.set(Object.fromEntries(targets.map((id) => [kind + '_' + id, value])));
        });
        label.append(slider, output);
        row.append(label);
      }
      const reset = document.createElement('button');
      reset.className = 'option-default-btn';
      reset.type = 'button';
      reset.textContent = '默认';
      reset.setAttribute('aria-label', name + '恢复默认');
      controls.push(() => {
        const rowKeys = getRowKeys();
        reset.hidden = !rowKeys.length || rowKeys.every((key) => values[key] === defaults[key]);
      });
      reset.addEventListener('click', () => {
        const rowKeys = getRowKeys();
        if (rowKeys.length) void chrome.storage.local.remove(rowKeys);
      });
      row.append(reset);
      parent.append(row);
    }

    for (const app of [false, true]) {
      const parent = document.getElementById(app ? 'appOpacityRows' : 'backgroundOpacityRows');
      if (!parent) continue;
      const ids = Object.keys(surfaces).filter((id) => id.startsWith('app') === app);
      const visibleTargets = (suffix = '') => () => ids
        .filter((id) => surfaceRecords.get(id + suffix)?.visible === true)
        .map((id) => id + suffix);
      if (app) {
        addRow(parent, '全部应用 · 标题栏', visibleTargets(), 'app', {
          aggregate: 'app',
          sliderKey: 'app'
        });
        addRow(parent, '全部应用 · 页面', visibleTargets('Page'), 'appPage', {
          aggregate: 'appPage',
          sliderKey: 'appPage'
        });
      } else {
        addRow(parent, '全部浮窗', visibleTargets(), 'popup', {
          aggregate: 'popup',
          sliderKey: 'popup'
        });
      }
      for (const id of ids) {
        const name = surfaces[id];
        addRow(parent, name + (app ? ' · 标题栏' : ''), [id], '', {
          surfaceId: id,
          requirement: requirementForSurface(id)
        });
        if (app) {
          const pageId = id + 'Page';
          addRow(parent, name + ' · 页面', [pageId], '', {
            surfaceId: pageId,
            requirement: requirementForSurface(pageId)
          });
        }
      }
    }

    function applyAvailability(available) {
      for (const record of records) {
        if (record.isAggregate) continue;
        record.visible = !record.requirement.length || record.requirement.some(id => available[id]);
        setRowHidden(record.row, !record.visible);
      }
      for (const record of records) {
        if (!record.isAggregate) continue;
        record.visible = record.getTargets().length > 0;
        setRowHidden(record.row, !record.visible);
      }
      controls.forEach((render) => render());
    }

    const stored = await chrome.storage.local.get(keys);
    for (const key of keys) values[key] = normalize(key, stored[key]);
    const available = await globalThis.BjtuModuleRegistry.ready;
    applyAvailability(available);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      let changed = false;
      for (const key of keys) {
        if (!changes[key]) continue;
        values[key] = normalize(key, changes[key].newValue);
        changed = true;
      }
      if (changed) controls.forEach((render) => render());
    });

    globalThis.addEventListener('bjtu-modules-changed', (event) => {
      const available = event?.detail?.available;
      if (available && typeof available === 'object') applyAvailability(available);
    });
  };
})();
