(function loadOptionsModules(global) {
  'use strict';

  const controllers = new Map();
  const loadingModules = new Set();
  const loadingListeners = new Set();
  const staticSectionElements = new Map();
  const notifyLoadingChange = () => {
    for (const listener of [...loadingListeners]) {
      try { listener(); } catch {}
    }
  };
  global.BjtuOptionsModules = {
    register(id, controller) {
      if (id && controller) controllers.set(String(id), controller);
    },
    isLoading(id) {
      const key = String(id || '');
      return loadingModules.has(key);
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
      const jobs = await global.__bjtuOptionsModulesReady;
      await Promise.all(jobs.map(start => start(context)));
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
    const activationKeys = Object.values(global.BjtuModuleRegistry.definitions)
      .map((definition) => String(definition?.activationKey || ''))
      .filter(Boolean);
    const activationState = activationKeys.length
      ? await chrome.storage.local.get(activationKeys)
      : {};
    const host = document.getElementById('options-module-slots');
    if (!(host instanceof HTMLElement)) return [];
    const jobs = [];
    for (const [id, definition] of Object.entries(global.BjtuModuleRegistry.definitions)) {
      const options = definition?.options;
      if (!available[id] || !options) continue;
      if (definition.activationKey && activationState[definition.activationKey] !== true) continue;
      loadingModules.add(id);
      const slot = document.createElement('div');
      slot.dataset.optionsModule = id;
      slot.dataset.optionsSection = `module:${id}`;
      slot.dataset.optionsLabel = definition.label || id;
      slot.hidden = true;
      slot.setAttribute('aria-busy', 'true');
      slot.classList.toggle('options-wide-card', options.wide === true);
      host.before(slot);
      jobs.push(async context => {
        try {
          await loadModule(slot, id, definition);
          global.BjtuOptionTips?.setup?.();
          if (slot.querySelector('[data-fullscreen-entry]')) {
            await global.BjtuModuleRegistry.loadScript('core/fullscreen-entry.js');
            await global.BjtuFullscreenEntryOptions.bind(slot);
          }
          await controllers.get(id)?.init?.(context);
          slot.hidden = false;
        } catch (error) {
          slot.remove();
          console.error('[bjtu] options initialization failed:', id, error);
          context.setMessage(definition.label + '选项初始化失败：' + String(error?.message || error), false);
        } finally {
          slot.removeAttribute('aria-busy');
          loadingModules.delete(id);
          notifyLoadingChange();
        }
      });
    }
    host.remove();
    return jobs;
  })();

  async function loadModule(slot, id, definition) {
    const { options } = definition;
    const response = await fetch(chrome.runtime.getURL(`modules/${id}/${options.fragment}`), { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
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
    if (options.style) await global.BjtuModuleRegistry.loadStyle(`modules/${id}/${options.style}`);
    for (const extraStyle of options.styles || []) {
      await global.BjtuModuleRegistry.loadStyle(`modules/${id}/${extraStyle}`);
    }
    for (const extraScript of options.scripts || []) {
      await global.BjtuModuleRegistry.loadScript(`modules/${id}/${extraScript}`);
    }
    if (options.script) await global.BjtuModuleRegistry.loadScript(`modules/${id}/${options.script}`);
  }
})(globalThis);
