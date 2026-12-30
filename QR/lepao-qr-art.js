/* QR presentation only. QR-Art code stays in its own origin. */
(function(global){
  'use strict';
  const origin='https://s1y4x1.github.io';
  const glyphs={
    wechatLarge:[
      '0000000000000000000',
      '0000111110000000000',
      '0011111111100000000',
      '0111111111110000000',
      '1110011100111000000',
      '1110011100111000000',
      '1111111111111000000',
      '1111111111000000000',
      '0111111100011111000',
      '0011111001111111110',
      '0011111011111111111',
      '0011000011001110011',
      '0100000011001110011',
      '0000000011111111111',
      '0000000001111111110',
      '0000000000111111100',
      '0000000000001111100',
      '0000000000000000110',
      '0000000000000000000'
    ],
    wechatPay:[
      '0000000000000000000',
      '0000001111111000000',
      '0000111111111110000',
      '0011111111111111100',
      '0111111111111111110',
      '0111111111111111000',
      '1111111111111000011',
      '1110011111100001111',
      '1111001110000111111',
      '1111000000111111111',
      '1111100001111111111',
      '0111110011111111110',
      '0111111111111111110',
      '0011111111111111100',
      '0000111111111110000',
      '0000111011111000000',
      '0001110000000000000',
      '0001100000000000000',
      '0000000000000000000'
    ],
    wechat:['10001','10001','10001','10001','01010','01010','00100'],
    qq:['01110','10001','10001','10001','10101','10010','01101']
  };
  async function decode(blob){
    if(blob.size>2*1024*1024)throw new Error('二维码图片过大');
    const bitmap=await createImageBitmap(blob);
    try{
      if(bitmap.width>2048||bitmap.height>2048)throw new Error('二维码图片尺寸过大');
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);
      const image=ctx.getImageData(0,0,canvas.width,canvas.height);
      const code=global.jsQR(image.data,image.width,image.height,{inversionAttempts:'attemptBoth'});
      if(!code?.data)throw new Error('无法识别二维码');
      return code.data;
    }finally{bitmap.close();}
  }
  function config(text,provider,{version=0}={}){
    const glyph=glyphs[provider];if(!glyph)throw new Error('未知扫码方式');
    let pixels='';
    const size=glyph.length+2, left=(size-glyph[0].length)/2;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)pixels+=glyph[y-1]?.[x-left] || '0';
    return {text,version,ecc:'H',encoding:'Byte',moduleSize:8,margin:32,
      foreground:'#000000',background:'#ffffff',paddingBackground:'original',animate:false,exportImage:true,
      overlay:{x:'center',y:'center',width:size,height:size,pixels}};
  }
  function enhance(image,input,provider,{onState=()=>{},...artwork}={}){
    const requestId=crypto.randomUUID(),original=image.src;
    let alive=true,text='',frame=null,timeout=null,verifying=false;
    image.dataset.qrArt='loading';
    onState('loading');
    const dispose=()=>{
      alive=false;clearTimeout(timeout);window.removeEventListener('message',message);frame?.remove();frame=null;
    };
    const fail=()=>{if(alive){image.dataset.qrArt='original';onState('original');dispose();}};
    const message=async event=>{
      if(!alive||event.origin!==origin||event.source!==frame?.contentWindow||event.data?.protocol!==2)return;
      if(event.data.type==='QR_ART_READY'){
        if(!['bitmap-overlay','image-export'].every(cap=>event.data.capabilities?.includes(cap))){fail();return;}
        frame.contentWindow.postMessage({protocol:2,requestId,type:'QR_ART_RENDER',config:config(text,provider,artwork)},origin);
      }else if(event.data.requestId===requestId&&event.data.type==='QR_ART_ERROR')fail();
      else if(event.data.requestId===requestId&&event.data.type==='QR_ART_RENDERED'&&!verifying){
        verifying=true;
        try{
          const png=event.data.image;
          if(typeof png!=='string'||png.length>3*1024*1024||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png))throw new Error('导出图片无效');
          const result=await decode(await (await fetch(png)).blob());
          if(alive&&image.isConnected&&image.src===original){
            if(result!==text)throw new Error('二维码内容校验失败');
            image.src=png;image.dataset.qrArt='ready';onState('ready');dispose();
          }else dispose();
        }catch{fail();}
      }
    };
    timeout=setTimeout(fail,12000);
    void (async()=>{
      try{
        text=typeof input==='string'?input:await decode(input);if(!alive)return;
        frame=document.createElement('iframe');frame.title='QR-Art 二维码绘制';frame.className='lepao-qr-art-renderer';
        frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin');
        frame.addEventListener('error',fail,{once:true});window.addEventListener('message',message);
        frame.src=origin+'/QR-Art/embed.html';image.parentElement.appendChild(frame);
      }catch{fail();}
    })();
    return dispose;
  }
  global.BjtuLepaoQrArt=Object.freeze({decode,config,enhance});
})(globalThis);
