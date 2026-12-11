/* Shared persistent updater state. Configuration remains in its original keys. */
(function(global) {
  'use strict';
  if (global.BjtuUpdateState || !global.chrome?.storage?.local) return;
  const local = chrome.storage.local;
  // Dotted paths are API views, not additional storage keys. Only the three
  // root records are persisted; installed-version views share their metadata.
  const fields = {
    'updateTask.progress':['updateTask','progress'],
    'updateTask.pendingReload':['updateTask','pendingReload'],
    'updateTask.reloadCompleted':['updateTask','reloadCompleted'],
    'installedRelease.description':['installedRelease','description'],
    'installedRelease.applied':['installedRelease','applied'],
    'updateNotifications.detectedVersion':['updateNotifications','detectedVersion'],
    'updateNotifications.issues':['updateNotifications','issues']
  };
  const legacy = {
    backgroundAutoUpdateStatus:'updateTask.progress', pendingUpdateReload:'updateTask.pendingReload',
    versionAutoReloadCompleted:'updateTask.reloadCompleted', installedReleaseDescription:'installedRelease.description',
    appliedUpdateWithoutReload:'installedRelease.applied', backgroundUpdateDetectedNotifiedVersion:'updateNotifications.detectedVersion',
    backgroundUpdateIssueNotifications:'updateNotifications.issues'
  };
  function valueAt(stored,key) {
    const [root,field] = fields[key], record = stored[root];
    if (root !== 'installedRelease') return record?.[field];
    if (!record) return undefined;
    if (field === 'applied') return record.applied ? record : null;
    return {version:record.ver,desc:record.description,updatedAt:record.updatedAt};
  }
  function assign(record,key,value,removing=false) {
    const [root,field] = fields[key];
    if (root !== 'installedRelease') { if(removing)delete record[field];else record[field]=value; return; }
    if (field === 'applied') {
      if (value && !removing) Object.assign(record,value,{applied:true});
      else record.applied=false;
    } else if (value && !removing) Object.assign(record,{ver:value.version,description:value.desc,updatedAt:value.updatedAt});
  }
  let queue = Promise.resolve();
  function exclusive(fn) {
    if (global.navigator?.locks) return navigator.locks.request('bjtu-update-state', fn);
    const next = queue.then(fn); queue = next.catch(()=>{}); return next;
  }
  const ready = exclusive(async()=>{
    const stored = await local.get([...Object.keys(legacy),...new Set(Object.values(fields).map(([root])=>root))]);
    const patch = {}, obsolete = [];
    for (const [oldKey,key] of Object.entries(legacy)) {
      if (!Object.hasOwn(stored,oldKey)) continue;
      const [root,field] = fields[key];
      const record = patch[root] ||= {...stored[root]};
      if (!stored[root] || (root !== 'installedRelease' && !Object.hasOwn(record,field))) assign(record,key,stored[oldKey]);
      obsolete.push(oldKey);
    }
    if (Object.keys(patch).length) await local.set(patch);
    if (obsolete.length) await local.remove(obsolete);
  });
  async function get(keys) {
    await ready;
    if (keys == null) return local.get(keys);
    const names = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const stored = await local.get([...new Set(names.map(key=>fields[key]?.[0] || key))]);
    const result = {};
    for (const key of names) {
      const path = fields[key], value = path ? valueAt(stored,key) : stored[key];
      if (value !== undefined) result[key] = value;
      else if (typeof keys === 'object' && !Array.isArray(keys)) result[key] = keys[key];
    }
    return result;
  }
  async function mutate(values, removing=false) {
    await ready;
    if (!Object.keys(values).some(key=>fields[key])) return removing ? local.remove(Object.keys(values)) : local.set(values);
    return exclusive(async()=>{
      const roots = [...new Set(Object.keys(values).filter(key=>fields[key]).map(key=>fields[key][0]))];
      const stored = await local.get(roots), patch = {}, removed = [];
      for (const [key,value] of Object.entries(values)) {
        const path = fields[key];
        if (!path) { if (removing) removed.push(key); else patch[key] = value; continue; }
        const record = patch[path[0]] ||= {...stored[path[0]]};
        assign(record,key,value,removing);
      }
      if (Object.keys(patch).length) await local.set(patch);
      if (removed.length) await local.remove(removed);
    });
  }
  const listeners = new Map();
  const onChanged = {
    addListener(fn) {
      if (listeners.has(fn)) return;
      const wrapped = (changes,area)=>{
        const translated = {...changes};
        if (area === 'local') for (const [key,[root]] of Object.entries(fields)) {
          if (!changes[root]) continue;
          const oldValue = valueAt({[root]:changes[root].oldValue},key), newValue = valueAt({[root]:changes[root].newValue},key);
          if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) translated[key] = {oldValue,newValue};
        }
        fn(translated,area);
      };
      listeners.set(fn,wrapped); chrome.storage.onChanged.addListener(wrapped);
    },
    removeListener(fn) { const wrapped=listeners.get(fn); if(wrapped)chrome.storage.onChanged.removeListener(wrapped); listeners.delete(fn); }
  };
  global.BjtuUpdateState = Object.freeze({ready,storage:{get,set:values=>mutate(values),remove:keys=>mutate(Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(key=>[key,null])),true),clear:async()=>{await ready;return exclusive(()=>local.clear());}},onChanged});
})(globalThis);
