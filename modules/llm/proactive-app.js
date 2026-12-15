(function(global){
  'use strict';
  if(!/\/app\/app\.html$/i.test(location.pathname)||new URLSearchParams(location.search).has('autoUpdate')||global.__bjtuLlmProactiveStarted)return;
  global.__bjtuLlmProactiveStarted=true;
  let closed=false,busy=false;
  const inactive=()=>closed;
  const pause=()=>new Promise(resolve=>setTimeout(resolve,500));
  async function generate(reason){
    if(closed||busy)return {skipped:true};
    busy=true;
    try{
      await global.__bjtuAppInitialization;
      let stable=0;
      while(!inactive()&&stable<2){
        const pending=Object.entries(global.platformLoadPending||{}).some(([id,value])=>global.platformEnabled?.[id]&&value);
        const checking=Object.entries(global.platformLoginState||{}).some(([id,state])=>global.platformEnabled?.[id]&&state==='checking');
        stable=checking||pending?0:stable+1;
        await pause();
      }
      if(inactive())return;
      const snapshot=global.BjtuLlmProactive.sanitize(await global.__bjtuLlmPageSnapshot?.());
      let response=await chrome.runtime.sendMessage({type:'LLM_PROACTIVE',payload:{id:crypto.randomUUID(),snapshot,reason}});
      if(response?.localPrompt&&!inactive()){
        const text=await global.BjtuLlmLocalModel.generateText(response.localPrompt,response.systemPrompt);
        if(!inactive())response=await chrome.runtime.sendMessage({type:'LLM_PROACTIVE_RESULT',payload:{id:response.requestId,text}});
      }
      if(!response?.ok)throw new Error(response?.message||'主动消息生成失败');
      return {sent:!response.skipped};
    }finally{busy=false;}
  }
  global.addEventListener('pagehide',()=>{closed=true;},{once:true});
  global.BjtuGenerateProactive=generate;
})(globalThis);
