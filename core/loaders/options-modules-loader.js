(function loadOptionsModules(global) {
  'use strict';

  const controllers = new Map();
  const loadingModules = new Set();
  const readyPlatforms = new Set();
  const platformEntries = new Map();
  const loadingListeners = new Set();
  const staticSectionElements = new Map();
  let resolveStaticFragments;
  const staticFragmentsPromise = new Promise((resolve) => { resolveStaticFragments = resolve; });
  const PLATFORM_OPTIONS_MODULES = ['ve', 'ykt', 'mrjzy', 'jlgj', 'mooc', 'xuetangx', 'citel', 'phyvlab'];
  const notifyLoadingChange = () => {
    for (const listener of [...loadingListeners]) {
      try { listener(); } catch {}
    }
  };
  const revealPlatformEntry = (entry) => {
    if (!entry) return;
    for (const { node, missing } of entry.nodes) {
      if (missing) continue;
      node.hidden = false;
      node.style.removeProperty('display');
    }
  };
  const revealPlatformRows = (entry) => {
    if (!entry) return;
    for (const node of entry.rowNodes) {
      node.hidden = false;
      node.style.removeProperty('display');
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
    getPlatformIds() {
      return [...PLATFORM_OPTIONS_MODULES];
    },
    isPlatformAvailable(id) {
      const key = String(id || '');
      const entry = platformEntries.get(key);
      if (!entry) return PLATFORM_OPTIONS_MODULES.includes(key);
      return !entry.inserted || entry.available;
    },
    isPlatformLoading(id) {
      const key = String(id || '');
      return PLATFORM_OPTIONS_MODULES.includes(key) && !readyPlatforms.has(key);
    },
    hasPendingPlatforms() {
      return PLATFORM_OPTIONS_MODULES.some((id) => !readyPlatforms.has(id));
    },
    markPlatformReady(id) {
      const key = String(id || '');
      if (!PLATFORM_OPTIONS_MODULES.includes(key)) return;
      const entry = platformEntries.get(key);
      readyPlatforms.add(key);
      if (entry?.inserted) {
        if (entry.available) revealPlatformEntry(entry);
        else revealPlatformRows(entry);
      }
      notifyLoadingChange();
    },
    whenPlatformInserted(id) {
      const entry = platformEntries.get(String(id || ''));
      return entry ? entry.insertedPromise : Promise.resolve({ available: false, nodes: [] });
    },
    whenStaticFragmentsInserted() {
      return staticFragmentsPromise;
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
  const loadPlatformOptions = async (availablePromise) => {
    const host = document.querySelector('[data-options-section="platforms"]');
    if (!(host instanceof HTMLElement)) return;
    const anchor = host.querySelector(':scope > .tip[data-tip-target="#platform-options-title"]');
    // Reserve stable positions synchronously, then fetch all platform fragments
    // concurrently. A platform's row and nav entry become available as soon as
    // its own fragment is inserted, while its detail stays hidden and its nav
    // button disabled until options.js applies that platform's saved options.
    const placeholders = new Map(PLATFORM_OPTIONS_MODULES.map((id) => {
      const placeholder = document.createComment(`platform-options:${id}`);
      if (anchor) anchor.before(placeholder);
      else host.appendChild(placeholder);
      let resolveInserted;
      const insertedPromise = new Promise((resolve) => { resolveInserted = resolve; });
      platformEntries.set(id, {
        id, available: false, inserted: false, nodes: [], rowNodes: [],
        insertedPromise, resolveInserted
      });
      return [id, placeholder];
    }));
    await Promise.all(PLATFORM_OPTIONS_MODULES.map(async (id) => {
      const placeholder = placeholders.get(id);
      const entry = platformEntries.get(id);
      try {
        const response = await fetch(global.chrome.runtime.getURL(`modules/${id}/options.html`), { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
        const root = parsed.querySelector('[data-options-fragment]') || parsed.body;
        const nodes = [...root.children];
        const available = await availablePromise;
        let platformAvailable = false;
        for (const node of nodes) {
          const ids = String(node.getAttribute('data-module') || '').split(/\s+/).filter(Boolean);
          const missing = ids.length > 0 && ids.some((moduleId) => !available[moduleId]);
          if (!missing) platformAvailable = true;
          node.hidden = true;
          node.style.setProperty('display', 'none', 'important');
          if (!missing && node.classList.contains('platform-option')) entry.rowNodes.push(node);
          entry.nodes.push({ node, missing });
          if (placeholder?.parentNode) placeholder.before(node);
          else if (anchor?.parentNode) anchor.before(node);
          else host.appendChild(node);
        }
        entry.available = platformAvailable;
      } catch (error) {
        console.warn(`[bjtu] platform options unavailable: ${id}`, String(error?.message || error));
        entry.available = false;
      } finally {
        placeholder?.remove();
        entry.inserted = true;
        if (!entry.available) {
          readyPlatforms.add(id);
        } else if (readyPlatforms.has(id)) {
          revealPlatformEntry(entry);
        } else {
          revealPlatformRows(entry);
        }
        entry.resolveInserted({ available: entry.available, nodes: entry.nodes.map(({ node }) => node) });
        notifyLoadingChange();
      }
    }));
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
    const platformReady = loadPlatformOptions(availablePromise);
    const loaded = await Promise.all(STATIC_OPTIONS_FRAGMENTS.map(async (entry) => ({
      ...entry, element: await loadStaticFragment(entry.path)
    })));
    const available = await availablePromise;
    const host = document.getElementById('options-content-columns') || document.getElementById('options-controlled-content');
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
    resolveStaticFragments();
    await platformReady;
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
        const finish = context.beginTask('module:' + id);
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
          finish();
          notifyLoadingChange();
        }
      });
    }
    host.remove();
    return jobs;
  })();

  async function loadModule(slot, id, definition) {
    const { options } = definition;
    const url = chrome.runtime.getURL(`modules/${id}/${options.fragment}`);
    const dialog = global.frameElement?.closest('#app-options-dialog');
    const template = dialog && [...dialog.ownerDocument.querySelectorAll('.window-options > iframe')]
      .find(frame => frame.src === url)?.optionsTemplate;
    if (template) {
      slot.innerHTML = template;
    } else {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const source = await response.text();
      const parsed = new DOMParser().parseFromString(source, 'text/html');
      const fragment = parsed.querySelector('[data-options-fragment]');
      slot.innerHTML = fragment ? fragment.outerHTML : source;
    }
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
