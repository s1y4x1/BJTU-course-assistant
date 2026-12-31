(function initBjtuChatroomReconcile(global) {
  'use strict';

  function reconcile(parent, cache, items, keyOf, build, place) {
    const keep = new Set();
    let previous = null;
    for (const item of items) {
      const key = keyOf(item), signature = JSON.stringify(item);
      keep.add(key);
      const old = cache.get(key);
      let el = old?.el;
      if (old?.signature !== signature) {
        el = build(item);
        if (old) old.el.replaceWith(el);
        cache.set(key, { signature, el });
      }
      if (place) {
        place(item, el);
        continue;
      }
      const expected = previous ? previous.nextSibling : parent.firstChild;
      if (el !== expected) parent.insertBefore(el, expected);
      previous = el;
    }
    for (const [key, item] of cache) if (!keep.has(key)) { item.el.remove(); cache.delete(key); }
  }

  global.BjtuChatroomReconcile = reconcile;
})(globalThis);
