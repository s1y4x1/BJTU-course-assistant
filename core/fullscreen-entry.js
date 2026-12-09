(function(global){
  'use strict';
  const bound=new WeakSet();
  async function bind(root=document){
    for(const group of root.querySelectorAll('[data-fullscreen-entry]')){
      if(bound.has(group))continue;
      bound.add(group);
      const key=group.dataset.fullscreenEntry+'FullscreenEntry';
      const iconKey=group.dataset.fullscreenEntry+'FullscreenButtonIcon',icon=group.querySelector('select');
      const apply=value=>{group.querySelectorAll('input[type="radio"]').forEach(input=>{input.checked=input.value===(value==='button'?'button':'follow');});if(icon)icon.disabled=value!=='button';};
      const stored=await chrome.storage.local.get([key,iconKey]);apply(stored[key]);
      if(icon)icon.value=[...icon.options].some(option=>option.value===stored[iconKey])?stored[iconKey]:'svg';
      group.addEventListener('change',event=>{
        if(event.target.matches('input[type="radio"]')){apply(event.target.value);void chrome.storage.local.set({[key]:event.target.value});}
        else if(event.target===icon)void chrome.storage.local.set({[iconKey]:icon.value});
      });
      chrome.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;if(changes[key])apply(changes[key].newValue);if(icon&&changes[iconKey])icon.value=changes[iconKey].newValue || 'svg';});
    }
  }
  global.BjtuFullscreenEntryOptions={bind};
})(globalThis);
