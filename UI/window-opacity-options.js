globalThis.initWindowOpacityOptions = async function initWindowOpacityOptions() {
  const container = document.getElementById('windowOpacity');
  if (!container || container.querySelector('input')) return;
  const { defaults, surfaces, effectMax, normalize } = globalThis.BjtuWindowOpacity;
  const keys = Object.keys(defaults);
  const values = {...defaults};
  const controls = [];
  function addRow(parent, name, ids, group = '') {
    const row = document.createElement('div');
    row.className = 'window-opacity-row';
    const title = document.createElement('span');
    title.textContent = name;
    row.append(title);
    const rowKeys = [];
    for (const kind of ['transparency','blur']) {
      const targets = ids.map(id => kind + '_' + id);
      rowKeys.push(...targets);
      const label = document.createElement('label');
      const blur = kind === 'blur';
      label.textContent = blur ? '高斯模糊' : '透明度';
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.id = kind + '_' + (group || ids[0]);
      slider.min = 0;
      slider.max = effectMax(targets[0]);
      slider.setAttribute('aria-label', name + label.textContent);
      const output = document.createElement('output');
      output.htmlFor.add(slider.id);
      controls.push(() => {
        const first = values[targets[0]];
        const mixed = targets.some(key => values[key] !== first);
        slider.value = mixed ? Math.round(targets.reduce((sum,key) => sum + values[key],0) / targets.length) : first;
        output.value = mixed ? '不同' : first + (blur ? 'px' : '%');
        slider.setAttribute('aria-valuetext', output.value);
      });
      slider.addEventListener('input', () => {
        const value = slider.valueAsNumber;
        void chrome.storage.local.set(Object.fromEntries(targets.map(key => [key,value])));
      });
      label.append(slider,output);
      row.append(label);
    }
    const reset = document.createElement('button');
    reset.className = 'option-default-btn';
    reset.type = 'button';
    reset.textContent = '默认';
    reset.setAttribute('aria-label', name + '恢复默认');
    controls.push(() => { reset.hidden = rowKeys.every(key => values[key] === defaults[key]); });
    reset.addEventListener('click', () => chrome.storage.local.remove(rowKeys));
    row.append(reset);
    parent.append(row);
  }
  for (const app of [false,true]) {
    const parent = document.getElementById(app ? 'appOpacityRows' : 'backgroundOpacityRows');
    const ids = Object.keys(surfaces).filter(id => id.startsWith('app') === app);
    const addSurface = (name, members, group) => {
      addRow(parent, name + (app ? ' · 标题栏' : ''), members, group);
      if (app) addRow(parent, name + ' · 页面', members.map(id => id + 'Page'), group && group + 'Page');
    };
    addSurface(app ? '全部应用' : '全部浮窗', ids, app ? 'app' : 'popup');
    for (const id of ids) addSurface(surfaces[id],[id]);
  }
  const stored = await chrome.storage.local.get(keys);
  for (const key of keys) values[key] = normalize(key,stored[key]);
  controls.forEach(render => render());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !keys.some(key => changes[key])) return;
    for (const key of keys) if (changes[key]) values[key] = normalize(key, changes[key].newValue);
    controls.forEach(render => render());
  });
};
