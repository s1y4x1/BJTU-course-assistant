/* QR presentation only. QR-Art code stays in its own origin. */
(function(global){
  'use strict';
  const origin='https://s1y4x1.github.io';
  const glyphs={
    // 19×19 coverage masks + one-module border. Tencent TDesign Icons (MIT):
    // https://github.com/Tencent/tdesign-icons/tree/main/svg
    // logo-wechat-stroke-filled.svg
    wechatLarge:[
      '0000000000000000000',
      '0000000000000000000',
      '0000111111000000000',
      '0011111111110000000',
      '0111111111111000000',
      '0111001100111000000',
      '1111111111100000000',
      '1111111110001110000',
      '1111111100111111100',
      '1111111011111111110',
      '0111111011101110111',
      '0011110011111111111',
      '0011110011111111111',
      '0011000011111111111',
      '0000000011111111110',
      '0000000001111111110',
      '0000000000011111100',
      '0000000000000000100',
      '0000000000000000000'
    ],
    // logo-wechatpay-filled.svg
    wechatPay:[
      '0000000000000000000',
      '0000000000000000000',
      '0000011111111100000',
      '0000111111111110000',
      '0001111111111111000',
      '0011111111111110000',
      '0111111111110001110',
      '0111101111000011110',
      '0111100100001111110',
      '0111110000111111110',
      '0111110001111111110',
      '0111111111111111110',
      '0011111111111111100',
      '0001111111111111000',
      '0000111111111110000',
      '0000111111111000000',
      '0000100000000000000',
      '0000000000000000000',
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
/* Tencent TDesign Icons (WeChat and WeChat Pay masks)
MIT License

Copyright (c) 2021-present TDesign

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
