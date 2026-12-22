(function loadOptionsModules(global) {
  'use strict';

  const controllers = new Map();
  const loadingModules = new Set();
  const initializingModules = new Set();
  const loadingListeners = new Set();
  const staticSectionElements = new Map();
  const notifyLoadingChange = () => {
    for (const listener of [...loadingListeners]) {
      try { listener(); } catch {}
    }
  };
  const setModuleLoading = (id, loading) => {
    let changed = false;
    if (loading) {
      if (!loadingModules.has(id) && !initializingModules.has(id)) {
        loadingModules.add(id);
        changed = true;
      }
    } else {
      changed = loadingModules.delete(id);
    }
    if (changed) notifyLoadingChange();
  };
  global.BjtuOptionsModules = {
    register(id, controller) {
      if (id && controller) controllers.set(String(id), controller);
    },
    isLoading(id) {
      const key = String(id || '');
      return loadingModules.has(key) || initializingModules.has(key);
    },
    revealSection(id) {
      const entry = staticSectionElements.get(String(id || ''));
      if (entry?.available) entry.element.hidden = false;
    },
    onLoadingChange(listener) {
      if (typeof listener !== 'function') return () => {};
      loadingListeners.add(listener);
      return () => loadingListeners.delete(listener);
    },
    async initAll(context) {
      await global.__bjtuOptionsModulesReady;
      await global.BjtuModuleRegistry.loadScript('core/fullscreen-entry.js');
      await global.BjtuFullscreenEntryOptions.bind();
      await Promise.all([...controllers.entries()].map(async ([id,controller]) => {
        const host = document.querySelector(`[data-options-module="${id}"]`);
        initializingModules.add(id);
        loadingModules.delete(id);
        notifyLoadingChange();
        host?.setAttribute('aria-busy','true');
        try { await controller.init?.(context); }
        catch (error) {
          const label = global.BjtuModuleRegistry.definitions[id]?.label || id;
          console.error(`[bjtu] ${id} options initialization failed:`,error);
          context?.setMessage?.(`${label}选项初始化失败：${String(error?.message || error)}`,false);
        } finally {
          if (host instanceof HTMLElement) {
            host.hidden = false;
            host.removeAttribute('aria-busy');
          }
          initializingModules.delete(id);
          notifyLoadingChange();
        }
      }));
    },
    async resetAll(options) {
      const selected = options?.modules;
      await chrome.storage.local.remove(['sso','campusnet','ecard'].filter(id=>!selected||selected.has(id))
        .flatMap(id=>[id+'FullscreenEntry',id+'FullscreenButtonIcon']));
      await Promise.all([...controllers.entries()].filter(([id])=>!selected||selected.has(id)).map(([,controller]) => controller.reset?.(options)));
    }
  };

  const STATIC_OPTIONS_FRAGMENTS = [
    { path: 'UI/options.html', placement: 'start', sectionId: 'appearance' },
    { path: 'modules/updater/options.html', placement: 'before-module-slots', sectionId: 'updater' }
  ];
  const PLATFORM_OPTIONS_MODULES = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];
  const loadPlatformOptions = async (available) => {
    const host = document.querySelector('[data-options-section="platforms"]');
    if (!(host instanceof HTMLElement)) return;
    const anchor = host.querySelector(':scope > .tip[data-tip-target="#platform-options-title"]');
    const loaded = await Promise.all(PLATFORM_OPTIONS_MODULES.map(async (id) => {
      try {
        const response = await fetch(global.chrome.runtime.getURL(`modules/${id}/options.html`), { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
        const root = parsed.querySelector('[data-options-fragment]') || parsed.body;
        return { id, nodes: [...root.children] };
      } catch (error) {
        console.warn(`[bjtu] platform options unavailable: ${id}`, String(error?.message || error));
        return { id, nodes: [] };
      }
    }));
    for (const { nodes } of loaded) {
      for (const node of nodes) {
        const ids = String(node.getAttribute('data-module') || '').split(/\s+/).filter(Boolean);
        if (ids.length) {
          const missing = ids.some((id) => !available[id]);
          node.hidden = missing;
          if (missing) node.style.setProperty('display', 'none', 'important');
          else node.style.removeProperty('display');
        }
        if (anchor) anchor.before(node);
        else host.appendChild(node);
      }
    }
  };
  const loadStaticFragment = async (path) => {
    try {
      const response = await fetch(global.chrome.runtime.getURL(path), { cache: 'no-store' });
      if (!response.ok) throw new Error(`${path} HTTP ${response.status}`);
      const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
      const fragment = parsed.querySelector('[data-options-fragment], [data-options-section]');
      if (!fragment) throw new Error(`${path} 缺少选项片段`);
      return fragment;
    } catch (error) {
      console.warn(`[bjtu] options fragment unavailable: ${path}`, String(error?.message || error));
      return null;
    }
  };
  global.__bjtuOptionsFragmentsReady = (async () => {
    const availablePromise = global.BjtuModuleRegistry.ready;
    const loaded = await Promise.all(STATIC_OPTIONS_FRAGMENTS.map(async (entry) => ({
      ...entry, element: await loadStaticFragment(entry.path)
    })));
    const available = await availablePromise;
    await loadPlatformOptions(available);
    const host = document.getElementById('options-controlled-content');
    for (const entry of loaded) {
      if (!entry.element) continue;
      const element = entry.element;
      const ids = String(element.getAttribute('data-module') || '').split(/\s+/).filter(Boolean);
      let sectionAvailable = true;
      if (ids.length) {
        const missing = ids.some((id) => !available[id]);
        sectionAvailable = !missing;
        element.hidden = missing;
        if (missing) element.style.setProperty('display', 'none', 'important');
        else element.style.removeProperty('display');
      }
      if (entry.sectionId) {
        element.hidden = true;
        staticSectionElements.set(entry.sectionId, { element, available: sectionAvailable });
      }
      element.querySelectorAll('[data-module-options-link]').forEach((link) => {
        if (!(link instanceof HTMLAnchorElement)) return;
        link.href = global.chrome.runtime.getURL(entry.path);
        link.removeAttribute('target');
        link.removeAttribute('rel');
      });
      if (!(host instanceof HTMLElement)) continue;
      if (entry.placement === 'start') host.prepend(element);
      else {
        const slots = host.querySelector('#options-module-slots');
        if (slots) slots.before(element);
        else host.append(element);
      }
    }
    try {
      document.dispatchEvent(new CustomEvent('bjtu-options-fragments-ready'));
    } catch {}
    return loaded.map((entry) => entry.path);
  })();

  global.__bjtuOptionsModulesReady = (async () => {
    const available = await global.BjtuModuleRegistry.ready;
    await global.__bjtuOptionsFragmentsReady;
    const activationKeys = Object.values(global.BjtuModuleRegistry.definitions)
      .map((definition) => String(definition?.activationKey || ''))
      .filter(Boolean);
    const activationState = activationKeys.length
      ? await chrome.storage.local.get(activationKeys)
      : {};
    const host = document.getElementById('options-module-slots');
    if (!(host instanceof HTMLElement)) return [];
    const loaded = [];
    for (const [id, definition] of Object.entries(global.BjtuModuleRegistry.definitions)) {
      const options = definition?.options;
      if (!available[id] || !options) continue;
      if (definition.activationKey && activationState[definition.activationKey] !== true) continue;
      setModuleLoading(id, true);
      const response = await fetch(chrome.runtime.getURL(`modules/${id}/${options.fragment}`), {
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`${definition.label}选项片段 HTTP ${response.status}`);
      const slot = document.createElement('div');
      slot.dataset.optionsModule = id;
      slot.dataset.optionsSection = `module:${id}`;
      slot.dataset.optionsLabel = definition.label || id;
      slot.hidden = true;
      slot.setAttribute('aria-busy', 'true');
      slot.classList.toggle('options-wide-card', options.wide === true);
      const source = await response.text();
      const parsed = new DOMParser().parseFromString(source, 'text/html');
      const fragment = parsed.querySelector('[data-options-fragment]');
      slot.innerHTML = fragment ? fragment.outerHTML : source;
      slot.querySelectorAll('[data-module-options-link]').forEach((link) => {
        if (!(link instanceof HTMLAnchorElement)) return;
        link.href = chrome.runtime.getURL(`modules/${id}/${options.fragment}`);
        link.removeAttribute('target');
        link.removeAttribute('rel');
      });
      slot.querySelectorAll('[data-module-page-link]').forEach((link) => {
        link.href = chrome.runtime.getURL(`modules/${id}/${definition.page.fragment}`);
      });
      host.before(slot);
      if (options.style) await global.BjtuModuleRegistry.loadStyle(`modules/${id}/${options.style}`);
      for (const extraStyle of options.styles || []) {
        await global.BjtuModuleRegistry.loadStyle(`modules/${id}/${extraStyle}`);
      }
      for (const extraScript of options.scripts || []) {
        await global.BjtuModuleRegistry.loadScript(`modules/${id}/${extraScript}`);
      }
      if (options.script) await global.BjtuModuleRegistry.loadScript(`modules/${id}/${options.script}`);
      loaded.push(id);
      // Controllers register while their scripts execute; modules without a
      // controller are fully ready as soon as their fragment and scripts load.
      if (!controllers.has(id)) {
        slot.hidden = false;
        slot.removeAttribute('aria-busy');
        setModuleLoading(id, false);
      }
    }
    host.remove();
    return loaded;
  })().catch((error) => {
    console.warn('[bjtu] options modules unavailable:', String(error?.message || error));
    for (const id of [...loadingModules]) if (!controllers.has(id)) setModuleLoading(id, false);
    return [];
  });
})(globalThis);
