(function initHtmlDocumentViewer() {
  'use strict';

  const frame = document.getElementById('html-document-frame');
  let token = '';

  function postToParent(message) {
    try {
      window.parent.postMessage(message, '*');
    } catch {
      // The preview can be detached while a document is still settling.
    }
  }

  function measurementScript(tokenValue) {
    const serializedToken = JSON.stringify(String(tokenValue || ''));
    const source = `(function(){
      var token=${serializedToken};
      function measure(){
        var root=document.documentElement;if(!root)return 0;
        var body=document.body;
        var height=Math.max(root.offsetHeight||0,root.getBoundingClientRect?root.getBoundingClientRect().height:0);
        if(body){
          height=Math.max(height,body.scrollHeight||0,body.offsetHeight||0);
          var bodyRect=body.getBoundingClientRect&&body.getBoundingClientRect();
          if(bodyRect)height=Math.max(height,bodyRect.bottom);
          var elements=body.querySelectorAll('*');
          for(var i=0;i<elements.length;i++){
            var rect=elements[i].getBoundingClientRect();
            if(rect.width||rect.height)height=Math.max(height,rect.bottom);
          }
        }
        return Math.ceil(height);
      }
      function send(){
        try{
          var height=measure();
          if(height>0)parent.postMessage({type:'bjtu-chatroom-html-height',token:token,height:height},'*');
        }catch(e){}
      }
      var frameId=0;
      function schedule(){
        if(frameId)cancelAnimationFrame(frameId);
        frameId=requestAnimationFrame(function(){frameId=0;send();});
      }
      function observe(){
        if(typeof ResizeObserver!=='function')return;
        try{
          var observer=new ResizeObserver(schedule);
          observer.observe(document.documentElement);
          if(document.body)observer.observe(document.body);
        }catch(e){}
      }
      try{
        if(typeof MutationObserver==='function'){
          new MutationObserver(schedule).observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
        }
      }catch(e){}
      observe();
      document.addEventListener('DOMContentLoaded',function(){observe();schedule();},{once:true});
      addEventListener('load',schedule);
      addEventListener('resize',schedule);
      document.addEventListener('load',schedule,true);
      document.addEventListener('transitionend',schedule,true);
      document.addEventListener('animationend',schedule,true);
      if(document.fonts&&document.fonts.ready)document.fonts.ready.then(schedule,function(){});
      schedule();
      setTimeout(schedule,80);
      setTimeout(schedule,400);
      setTimeout(schedule,1200);
    })();`;
    return `<script data-bjtu-html-viewer-measure>${source}<\/script>`;
  }

  function injectMeasurementScript(html, tokenValue) {
    const tag = measurementScript(tokenValue);
    for (const pattern of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<body\b[^>]*>/i]) {
      const match = pattern.exec(html);
      if (match) {
        const index = match.index + match[0].length;
        return html.slice(0, index) + tag + html.slice(index);
      }
    }
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
    const index = doctype ? doctype[0].length : 0;
    return html.slice(0, index) + tag + html.slice(index);
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (event.source === window.parent) {
      if (data.type !== 'bjtu-html-viewer-init') return;
      const html = typeof data.html === 'string' ? data.html : '';
      token = String(data.token || '');
      const measure = data.measure === true && token;
      frame.srcdoc = measure ? injectMeasurementScript(html, token) : html;
      return;
    }
    if (event.source === frame.contentWindow && data.type === 'bjtu-chatroom-html-height') {
      if (!token || data.token !== token) return;
      const height = Number(data.height);
      if (Number.isFinite(height) && height > 0) {
        postToParent({ type: 'bjtu-chatroom-html-height', token, height });
      }
    }
  });

  postToParent({ type: 'bjtu-html-viewer-ready' });
})();
