(() => {
  const base='modules/api/scripts/';
  const names=new Set(['黑白纪念.js','圣诞主题.js','新春主题.js','校园网缴费提醒.js','AI 助手主动消息.js']);
  function filename(title){
    const stem=typeof title==='string'?title.trim().replace(/\.js$/i,'').trim():'';
    if(!stem||/[<>:"/\\|?*\x00-\x1f]/.test(stem)||/\.$/.test(stem)||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem))throw Error('请输入有效的脚本文件名');
    return stem+'.js';
  }
  const prefix='// @bjtu ';
  const eventKey='apiScriptFilesChanged';
  const denied='请先在「更新」中授权扩展安装目录，才能编辑本地脚本。';
  const missing=e=>{if(e.name!=='NotFoundError')throw e;return null;};
  async function directories(write=false){
    const root=await globalThis.BjtuUpdateFileSystem?.readDirectoryHandle?.();
    let scripts;
    if(root?.getDirectoryHandle){
      try{
        scripts=root;
        for(const name of ['modules','api','scripts'])scripts=await scripts.getDirectoryHandle(name);
      }catch(error){
        if(!['NotFoundError','NotAllowedError'].includes(error.name))throw error;
        scripts=null;
      }
    }
    if(write&&!scripts)throw Error(denied);
    // Without directory access we can read known extension paths, but cannot enumerate them.
    const known=scripts?[]:(await chrome.storage.local.get('apiLocalScriptNames')).apiLocalScriptNames||[];
    return {scripts,known};
  }
  async function read(dir,name){
    const handle=await dir?.getFileHandle(name).catch(missing);
    if(!handle)return null;
    return (await handle.getFile()).text();
  }
  function parse(text,key,path){
    const [head,...body]=text.replace(/^\uFEFF/,'').split(/\r?\n/);
    if(!head.startsWith(prefix))throw Error(path+' 缺少 // @bjtu 配置');
    const data=JSON.parse(head.slice(prefix.length));
    if(!data.deleted&&!data.schedule?.type)throw Error(path+' 缺少执行时机');
    if(data.schedule?.type==='interval'&&!data.created)data.created=0;
    return {...data,key,title:key.slice(0,-3),path,enabled:data.enabled!==false,code:body.join('\n').replace(/\n$/,'')};
  }
  async function get(key,dirs){
    if(!key.endsWith('.js')||/[/\\]/.test(key))return null;
    const path=base+key;
    let text=await read(dirs.scripts,key);
    if(text===null){
      if(!names.has(key)&&!dirs.known.includes(key))return null;
      const r=await fetch(chrome.runtime.getURL(base+encodeURIComponent(key)),{cache:'no-store'});
      if(!r.ok)throw Error('无法读取 '+path);
      text=await r.text();
    }
    return parse(text,key,path);
  }
  async function keys({scripts,known}){
    const keys=new Set(names);
    const custom=[];
    if(scripts)for await(const [name,handle] of scripts.entries()){
      if(handle.kind!=='file'||!name.endsWith('.js'))continue;
      keys.add(name);
      if(!names.has(name))custom.push(name);
    }
    if(scripts){
      custom.sort();
      const previous=(await chrome.storage.local.get('apiLocalScriptNames')).apiLocalScriptNames||[];
      if(JSON.stringify(previous)!==JSON.stringify(custom))await chrome.storage.local.set({apiLocalScriptNames:custom});
    }else for(const key of known)keys.add(key);
    return [...keys];
  }
  async function write(dir,name,text){
    const handle=await dir.getFileHandle(name,{create:true});
    const writer=await handle.createWritable();
    try{
      await writer.write(text);
      await writer.close();
    }catch(e){await writer.abort().catch(()=>{});throw e;}
  }
  async function save(name,item,create=false){
    const {scripts}=await directories(true);
    const {schedule,enabled,created,code}=item;
    const data=item.deleted?{deleted:true}:{schedule,enabled,created};
    if(create){
      const existing=await read(scripts,name);
      if(existing!==null&&!(names.has(name)&&parse(existing,name,base+name).deleted))
        throw Error('脚本文件已存在：'+name);
    }
    if(names.has(name)&&await read(scripts,name+'.default')===null){
      const original=await read(scripts,name);
      if(original!==null)await write(scripts,name+'.default',original);
    }
    await write(scripts,name,prefix+JSON.stringify(data)+'\n'+(code||'')+'\n');
    await chrome.storage.local.set({[eventKey]:crypto.randomUUID()});
    return base+name;
  }
  async function remove(name,reset=false){
    const {scripts}=await directories(true);
    if(names.has(name)){
      if(!reset)return save(name,{deleted:true});
      const original=await read(scripts,name+'.default');
      if(original===null)return;
      await write(scripts,name,original);
      await scripts.removeEntry(name+'.default');
    }else{
      const text=await read(scripts,name);
      if(!text?.replace(/^\uFEFF/,'').startsWith(prefix))return;
      await scripts.removeEntry(name);
    }
    await chrome.storage.local.set({[eventKey]:crypto.randomUUID()});
  }
  function watch(refresh){
    let observer,previous,checking=false;
    const notify=()=>chrome.storage.local.set({[eventKey]:crypto.randomUUID()}).catch(console.warn);
    async function poll(){
      if(checking)return;
      checking=true;
      try{
        const {scripts}=await directories();
        if(scripts&&globalThis.FileSystemObserver&&!observer){
          const candidate=new FileSystemObserver(notify);
          await candidate.observe(scripts).then(()=>{observer=candidate;},()=>{});
          if(observer&&previous!==undefined)refresh();
        }
        if(observer)return;
        const entries=[];
        if(scripts)for await(const [name,handle] of scripts.entries()){
          if(handle.kind!=='file'||!name.endsWith('.js'))continue;
          const file=await handle.getFile();
          entries.push([name,file.lastModified,file.size].join(':'));
        }
        const signature=entries.sort().join('|');
        if(previous!==undefined&&signature!==previous)notify();
        previous=signature;
      }finally{checking=false;}
    }
    const check=()=>poll().catch(console.warn);
    check();
    const timer=setInterval(()=>{if(!observer)check();},1500);
    window.addEventListener('pagehide',()=>{clearInterval(timer);observer?.disconnect();},{once:true});
  }
  globalThis.BjtuScriptFiles={directories,get,keys,save,remove,eventKey,filename,watch};
})();
