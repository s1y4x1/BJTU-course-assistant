(function(global){
  'use strict';
  async function request(action,payload={},signal){
    signal?.throwIfAborted();
    const requestId=crypto.randomUUID();
    const cancel=()=>void chrome.runtime.sendMessage({type:'LEPAO_HOST',action:'cancel',requestId}).catch(()=>{});
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      const response=await chrome.runtime.sendMessage({type:'LEPAO_HOST',action,payload,requestId});
      signal?.throwIfAborted();
      if(!response)throw new Error('乐跑后台未响应，请重新加载扩展后重试');
      if(!response.ok)throw Object.assign(new Error(response.message),{code:response.code,details:response.details});
      return response.result;
    }finally{signal?.removeEventListener('abort',cancel);}
  }
  async function start(drawn,ip,signal){
    const payload={drawn,ip};
    for(;;){
      try{return await request('start',payload,signal);}catch(error){
        let field,text;
        if(error.code==='CONFIRM_TODAY'){field='confirmToday';text=`今天已有 ${error.details.count} 条乐跑记录，是否仍要继续开始本次任务？`;}
        else if(error.code==='CONFIRM_TARGET'){field='confirmTarget';text=`本学期目标已完成（${error.details.count}/${error.details.target} 次），是否仍要继续开始本次任务？`;}
        else if(error.code==='CONFIRM_FREE_RUN'){field='confirmFreeRun';text='当前不在有效时段内，或里程、配速不符合规则。开始自由跑？本次不按有效校园跑申报，可能不计入学期次数，以平台判定为准。';}
        else throw error;
        if(!global.confirm(text))throw new DOMException('已取消开始任务','AbortError');
        payload[field]=true;
      }
    }
  }
  global.BjtuLepaoHost={request,start};
})(globalThis);
