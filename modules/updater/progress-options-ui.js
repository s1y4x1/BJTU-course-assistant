(function initBjtuUpdaterProgressOptionsUi(global) {
  'use strict';

  const SPECS = Object.freeze({
    download: Object.freeze({
      stage: 'download',
      enabledKey: 'updaterDownloadProgressNotificationEnabled',
      modeKey: 'updaterDownloadProgressNotificationMode',
      label: '下载进度通知方式'
    }),
    install: Object.freeze({
      stage: 'install',
      enabledKey: 'updaterInstallProgressNotificationEnabled',
      modeKey: 'updaterInstallProgressNotificationMode',
      label: '安装进度通知方式'
    })
  });
  const MODES = Object.freeze(['system', 'window']);
  const DEFAULT_MODE = 'window';

  function normalizeMode(value, fallback = DEFAULT_MODE) {
    const text = String(value ?? '').trim();
    if (MODES.includes(text)) return text;
    return MODES.includes(fallback) ? fallback : DEFAULT_MODE;
  }

  function resolveMode(rawMode, enabled, fallback = DEFAULT_MODE) {
    return normalizeMode(rawMode, fallback);
  }

  function specFor(stageOrSpec) {
    if (stageOrSpec && typeof stageOrSpec === 'object') return stageOrSpec;
    const stage = String(stageOrSpec || '');
    if (stage === 'extract' || stage === 'install') return SPECS.install;
    return SPECS[stage] || SPECS.download;
  }

  function resolveSettings() {
    return { enabled: true, mode: DEFAULT_MODE };
  }

  function init(options = {}) {
    const root = options.root || (typeof document !== 'undefined' ? document.getElementById('updaterProgressNotificationOptions') : null);
    if (!root || typeof root.querySelectorAll !== 'function') return null;
    const area = options.storage || global.chrome?.storage?.local;
    if (!area) return null;
    const setMessage = typeof options.setMessage === 'function' ? options.setMessage : () => {};
    let parentDisabled = false;
    let disposed = false;

    const entries = {};
    for (const spec of Object.values(SPECS)) {
      const checkbox = root.querySelector(`#${spec.enabledKey}`)
        || root.querySelector(`[data-progress-notification="${spec.stage}"] input[type="checkbox"]`);
      const item = checkbox?.closest?.('[data-progress-notification]')
        || root.querySelector(`[data-progress-notification="${spec.stage}"]`);
      const radios = item
        ? [...item.querySelectorAll('input[type="radio"]')]
        : [];
      entries[spec.stage] = {
        spec,
        checkbox,
        item,
        radios,
        state: { enabled: true, rawMode: undefined, mode: DEFAULT_MODE }
      };
    }

    const applyDisabled = (stage) => {
      const entry = entries[stage];
      if (!entry) return;
      const { checkbox, radios, state } = entry;
      if (checkbox) {
        checkbox.disabled = parentDisabled;
        checkbox.closest('label')?.classList.toggle('is-disabled', parentDisabled);
      }
      for (const radio of radios) {
        radio.disabled = parentDisabled || !state.enabled;
        radio.closest('label')?.classList.toggle('is-disabled', radio.disabled);
      }
    };

    const render = (stage) => {
      if (disposed) return;
      const entry = entries[stage];
      if (!entry) return;
      const { checkbox, item, radios, state } = entry;
      if (checkbox) checkbox.checked = state.enabled === true;
      const mode = normalizeMode(state.mode, DEFAULT_MODE);
      state.mode = mode;
      for (const radio of radios) radio.checked = radio.value === mode;
      if (item) {
        item.dataset.mode = mode;
        item.dataset.enabled = state.enabled === true ? 'true' : 'false';
      }
      applyDisabled(stage);
    };

    const save = async (patch, successMessage) => {
      try {
        await area.set(patch);
        if (successMessage) setMessage(successMessage);
      } catch (error) {
        setMessage(`保存更新进度通知设置失败：${String(error?.message || error)}`, false);
      }
    };

    const forcedPatch = () => Object.fromEntries(Object.values(SPECS).flatMap((spec) => [
      [spec.enabledKey, true],
      [spec.modeKey, DEFAULT_MODE]
    ]));

    const applyForced = (stage) => {
      const entry = entries[stage];
      if (!entry) return;
      entry.state.enabled = true;
      entry.state.rawMode = DEFAULT_MODE;
      entry.state.mode = DEFAULT_MODE;
      render(stage);
    };

    for (const entry of Object.values(entries)) {
      const { spec, checkbox, radios } = entry;
      checkbox?.addEventListener?.('change', () => {
        if (disposed) return;
        applyForced(spec.stage);
        void save(forcedPatch(), '已应用更改');
      });
      for (const radio of radios) {
        radio.addEventListener?.('change', () => {
          if (disposed) return;
          applyForced(spec.stage);
          void save(forcedPatch(), '已应用更改');
        });
      }
    }

    const storageListener = (changes, areaName) => {
      if (disposed || (areaName && areaName !== 'local')) return;
      let needsNormalize = false;
      for (const entry of Object.values(entries)) {
        const { spec } = entry;
        const enabledChanged = Boolean(changes?.[spec.enabledKey]);
        const modeChanged = Boolean(changes?.[spec.modeKey]);
        if (!enabledChanged && !modeChanged) continue;
        if (enabledChanged && changes[spec.enabledKey].newValue !== true) needsNormalize = true;
        if (modeChanged && changes[spec.modeKey].newValue !== DEFAULT_MODE) needsNormalize = true;
        applyForced(spec.stage);
      }
      if (needsNormalize) void save(forcedPatch());
    };
    global.chrome?.storage?.onChanged?.addListener?.(storageListener);

    const ready = (async () => {
      try {
        const keys = Object.values(SPECS).flatMap((spec) => [spec.enabledKey, spec.modeKey]);
        const stored = await area.get(keys);
        if (disposed) return;
        const needsNormalize = Object.values(SPECS).some((spec) => (
          stored?.[spec.enabledKey] !== true || stored?.[spec.modeKey] !== DEFAULT_MODE
        ));
        for (const stage of Object.keys(entries)) applyForced(stage);
        if (needsNormalize) void save(forcedPatch());
      } catch {
        for (const stage of Object.keys(entries)) applyForced(stage);
      }
    })();

    const setDisabled = (disabled) => {
      parentDisabled = disabled === true;
      root.classList.toggle('is-disabled', parentDisabled);
      root.setAttribute('aria-disabled', parentDisabled ? 'true' : 'false');
      for (const stage of Object.keys(entries)) applyDisabled(stage);
    };
    const getState = () => Object.fromEntries(Object.entries(entries).map(([stage, entry]) => [
      stage,
      { enabled: entry.state.enabled === true, mode: normalizeMode(entry.state.mode, DEFAULT_MODE) }
    ]));

    return {
      ready,
      setDisabled,
      getState,
      render: () => {
        for (const stage of Object.keys(entries)) render(stage);
      },
      dispose() {
        disposed = true;
        global.chrome?.storage?.onChanged?.removeListener?.(storageListener);
      }
    };
  }

  global.BjtuUpdaterProgressOptions = Object.freeze({
    SPECS,
    MODES,
    DEFAULT_MODE,
    normalizeMode,
    resolveMode,
    specFor,
    resolveSettings,
    init
  });
})(globalThis);
