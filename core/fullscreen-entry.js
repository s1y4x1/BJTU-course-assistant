(function(global){
  'use strict';
  const bound=new WeakSet();
  let modules;
  global.addEventListener('bjtu-modules-changed', event => {
    modules = event.detail.available;
  });

  async function bind(root=document){
    const available = await global.BjtuModuleRegistry.ready;
    modules ??= available;
    for(const group of root.querySelectorAll('[data-fullscreen-entry]')){
      if(bound.has(group))continue;
      bound.add(group);
      const key=group.dataset.fullscreenEntry+'FullscreenEntry';
      const iconKey=group.dataset.fullscreenEntry+'FullscreenButtonIcon';
      const icon=group.querySelector('select');
      const followInput=group.querySelector('input[type="radio"][value="follow"]');
      const followLabel=followInput?.closest('label')||null;
      followInput.disabled=true;
      const stored=await chrome.storage.local.get([key,iconKey]);
      let storedValue=stored[key];
      function render(){
        const supported=!!(modules.mail || modules.academic);
        followInput.disabled=!supported;
        followLabel.title=supported?'':'邮件系统和教务系统均未安装，无法跟随打开';
        const effective=supported && storedValue!=='button'?'follow':'button';
        for(const input of group.querySelectorAll('input[type="radio"]')) input.checked=input.value===effective;
        if(icon)icon.disabled=effective!=='button';
      }
      global.addEventListener('bjtu-modules-changed',render);
      render();
      if(icon)icon.value=[...icon.options].some(option=>option.value===stored[iconKey])?stored[iconKey]:'svg';
      group.addEventListener('change',event=>{
        if(event.target.matches('input[type="radio"]')){
          const value=event.target.value==='button'?'button':'follow';
          if(value==='follow'&&followInput.disabled){render();return;}
          storedValue=value;
          render();
          void chrome.storage.local.set({[key]:value});
        }else if(event.target===icon){
          void chrome.storage.local.set({[iconKey]:icon.value});
        }
      });
      chrome.storage.onChanged.addListener((changes,area)=>{
        if(area!=='local')return;
        if(changes[key]){
          storedValue=changes[key].newValue;
          render();
        }
        if(icon&&changes[iconKey])icon.value=changes[iconKey].newValue||'svg';
      });
    }
    return root;
  }

  global.BjtuFullscreenEntryOptions={bind};
})(globalThis);
