(function initBjtuPlatformLoadRuntime(global) {
  'use strict';

  const jobs = new Map();
  const tails = new Map();
  let host;

  function configure(callbacks) { host = callbacks; }
  function cancel(platform) {
    const job = jobs.get(platform);
    if (!job) return;
    job.controller.abort();
    clearTimeout(job.timer);
    job.renders.clear();
  }

  function run(platform, version, load) {
    const activeVersion = version || host.getVersion(platform);
    const previous = jobs.get(platform);
    if (previous && !previous.isStale() && previous.version === activeVersion) return previous.promise;
    cancel(platform);
    const controller = new AbortController();
    const job = {
      version: activeVersion, controller, renders: new Map(), timer: null, complete: false,
      isStale: () => controller.signal.aborted || jobs.get(platform) !== job
        || !host.isEnabled(platform) || activeVersion !== host.getVersion(platform)
    };
    const flush = () => {
      clearTimeout(job.timer);
      job.timer = null;
      if (job.isStale()) { job.renders.clear(); return; }
      const renders = [...job.renders.values()];
      job.renders.clear();
      if (renders.length) {
        host.preserveScroll(() => { for (const render of renders) { if (!job.isStale()) render(); } });
        if (!job.isStale()) host.savePartial(platform);
      }
    };
    const task = Object.freeze({
      controller, signal: controller.signal, isStale: job.isStale,
      setState: (state) => { if (!job.isStale()) host.setState(platform, state); },
      setProgress: (completed, total) => { if (!job.isStale()) host.setProgress(platform, completed, total); },
      render(key, callback) {
        if (job.isStale()) return;
        job.renders.set(key, callback);
        if (job.timer === null) job.timer = setTimeout(() => {
          try { flush(); } catch (error) { job.renderError = error; }
        }, 0);
      },
      savePartial: () => { if (!job.isStale()) host.savePartial(platform); },
      markComplete: () => { if (!job.isStale()) job.complete = true; },
      flush
    });
    jobs.set(platform, job);
    const promise = Promise.resolve(tails.get(platform)).catch(() => {}).then(async () => {
      try {
        if (job.isStale()) return;
        const result = await load(task);
        if (job.renderError) throw job.renderError;
        flush();
        if (!job.isStale()) {
          if (job.complete) host.markComplete(platform);
          else host.savePartial(platform);
        }
        return result;
      } catch (error) {
        if (!job.isStale()) { flush(); host.savePartial(platform); throw error; }
      } finally {
        clearTimeout(job.timer);
        job.renders.clear();
        if (jobs.get(platform) === job) jobs.delete(platform);
      }
    });
    job.promise = promise;
    tails.set(platform, promise);
    // Observe failures without converting the promise returned to the caller.
    void promise.then(() => {
      if (tails.get(platform) === promise) tails.delete(platform);
    }, () => {
      if (tails.get(platform) === promise) tails.delete(platform);
    });
    return promise;
  }

  global.BjtuPlatformLoadRuntime = Object.freeze({ configure, run, cancel });
})(globalThis);
