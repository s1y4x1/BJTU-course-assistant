// Geometry/timeline port of 10086mea/autolepao (MIT).
(function (global) {
  'use strict';
  const rad = n => n*Math.PI/180;
  const round = (n,p=8) => Number(n.toFixed(p));
  function number(value,label,min,max) {
    const n = Number(value);
    if (value === '' || value == null || typeof value === 'boolean' || !Number.isFinite(n) || n<min || n>max) throw new Error(`${label}需要在 ${min} 到 ${max} 之间`);
    return n;
  }
  function distance(a,b) {
    const d = Math.sin(rad(b.a-a.a)/2)**2 + Math.cos(rad(a.a))*Math.cos(rad(b.a))*Math.sin(rad(b.o-a.o)/2)**2;
    return 6371000*2*Math.asin(Math.min(1,Math.sqrt(d)));
  }
  function gcj(lat,lng) {
    if (lng<72.004||lng>137.8347||lat<.8293||lat>55.8271) return {a:lat,o:lng};
    const x=lng-105,y=lat-35,pi=Math.PI;
    let dy=-100+2*x+3*y+.2*y*y+.1*x*y+.2*Math.sqrt(Math.abs(x));
    dy+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
    dy+=(20*Math.sin(y*pi)+40*Math.sin(y/3*pi))*2/3;
    dy+=(160*Math.sin(y/12*pi)+320*Math.sin(y*pi/30))*2/3;
    let dx=300+x+2*y+.1*x*x+.1*x*y+.1*Math.sqrt(Math.abs(x));
    dx+=(20*Math.sin(6*x*pi)+20*Math.sin(2*x*pi))*2/3;
    dx+=(20*Math.sin(x*pi)+40*Math.sin(x/3*pi))*2/3;
    dx+=(150*Math.sin(x/12*pi)+300*Math.sin(x/30*pi))*2/3;
    const r=rad(lat),magic=1-.006693421622965943*Math.sin(r)**2;
    return {a:lat+dy*180/(6378245*(1-.006693421622965943)/(magic*Math.sqrt(magic))*pi),o:lng+dx*180/(6378245/Math.sqrt(magic)*Math.cos(r)*pi)};
  }
  function wgs(lat,lng) {
    let a=lat,o=lng;
    for(let i=0;i<6;i++){const p=gcj(a,o);a-=p.a-lat;o-=p.o-lng;}
    return [a,o];
  }
  function normalize(drawn) {
    if (!Array.isArray(drawn.points)||drawn.points.length<2||drawn.points.length>512) throw new Error('请在地图上画出 2 至 512 个点');
    const controls=[];let length=0;
    for(const pair of drawn.points){
      if(!Array.isArray(pair)||pair.length!==2)throw new Error('路线格式无效');
      const p=gcj(number(pair[0],'纬度',-85,85),number(pair[1],'经度',-180,180));
      if(controls.length){const gap=distance(controls.at(-1),p);if(gap<.5||gap>5000)throw new Error('相邻点应相距 0.5 米至 5 公里');length+=gap;}
      controls.push(p);
    }
    if(drawn.closed)length+=distance(controls.at(-1),controls[0]);
    if(length<20||length>50000)throw new Error('路线长度应为 20 米至 50 公里');
    return {control_points:controls,closed:!!drawn.closed,distance_km:number(drawn.distance_km,'里程',.2,100),pace_s_per_km:number(drawn.pace_s_per_km,'配速（秒/公里）',60,3600),sample_m:4.4,trajectory_seed:crypto.getRandomValues(new Uint32Array(1))[0]&0x7fffffff,game_id:String(drawn.game_id)};
  }
  function circuit(config){
    const ring=[...config.control_points];if(!config.closed)ring.push(...ring.slice(1,-1).reverse());ring.push(ring[0]);
    const lengths=[0];for(let i=1;i<ring.length;i++)lengths.push(lengths.at(-1)+distance(ring[i-1],ring[i]));
    if(lengths.at(-1)<1)throw new Error('路线长度不足');return {ring,lengths};
  }
  async function track(config,duration){
    const total=config.distance_km*1000,spacing=config.sample_m;
    if(duration<=0||spacing<=0||total/spacing<1||total/spacing>25000)throw new Error('轨迹参数无效');
    const {ring,lengths}=circuit(config);
    const position=at=>{
      const offset=at%lengths.at(-1);let lo=1,hi=lengths.length-1;
      while(lo<hi){const mid=(lo+hi)>>1;if(lengths[mid]<offset)lo=mid+1;else hi=mid;}
      const f=(offset-lengths[lo-1])/Math.max(1e-12,lengths[lo]-lengths[lo-1]);
      return {a:round(ring[lo-1].a+(ring[lo].a-ring[lo-1].a)*f),o:round(ring[lo-1].o+(ring[lo].o-ring[lo-1].o)*f)};
    };
    const points=[{...position(0),distance_m:0}];let covered=0,base=0;
    while(covered<total-1e-5){
      if(points.length>30000)throw new Error('路线采样过密');base+=spacing;
      let next=position(base);const previous=points.at(-1);let step=distance(previous,next);
      if(step<1e-6)throw new Error('路线存在重合采样点，请调整路线');
      if(covered+step>total){const f=(total-covered)/step;next={a:previous.a+(next.a-previous.a)*f,o:previous.o+(next.o-previous.o)*f};step=distance(previous,next);}
      covered+=step;points.push({...next,distance_m:covered});
    }
    const mean=total/duration,low=1000/3600,high=1000/60,targets=[];
    if(mean<low||mean>high)throw new Error('配速超出支持范围');
    for(let i=0;i<Math.ceil(covered/100)+2;i++){
      const hash=await global.BjtuLepaoProtocol.digest(`${config.trajectory_seed}:${i}`,'SHA-256');
      targets.push(mean*(1+.12*(2*parseInt(hash.slice(0,8),16)/4294967295-1)));
    }
    const steps=[],raw=[];
    for(let i=1;i<points.length;i++){
      steps.push(points[i].distance_m-points[i-1].distance_m);
      const x=(points[i].distance_m+points[i-1].distance_m)/200,k=Math.floor(x);let f=x-k;f=f*f*(3-2*f);
      raw.push(targets[k]+(targets[k+1]-targets[k])*f);
    }
    let a=.001,b=1000;
    for(let iteration=0;iteration<70;iteration++){
      const scale=(a+b)/2,elapsed=steps.reduce((sum,d,i)=>sum+d/Math.max(low,Math.min(high,raw[i]*scale)),0);
      if(elapsed>duration)a=scale;else b=scale;
    }
    let elapsed=0,markTime=0,markDistance=0,nextKm=1000;
    Object.assign(points[0],{elapsed:0,s:0,l:1});
    for(let i=1;i<points.length;i++){
      const speed=Math.max(low,Math.min(high,raw[i-1]*(a+b)/2)),before=elapsed;elapsed+=steps[i-1]/speed;
      Object.assign(points[i],{elapsed,s:speed,l:1});
      if(points[i].distance_m>=nextKm-1e-5){const hit=before+(nextKm-points[i-1].distance_m)/speed;Object.assign(points[i],{b:1,c:Math.round(hit-markTime)});markDistance=nextKm;markTime=hit;nextKm+=1000;}
    }
    points[0].s=points[1].s;points.at(-2).p=1;
    const remainder=covered-markDistance;if(remainder>1e-4)Object.assign(points.at(-1),{b:remainder/1000,c:Math.round((elapsed-markTime)*1000/remainder)});
    return points;
  }
  function progress(points,elapsed){
    if(!points?.length)return null;let lo=0,hi=points.length-1;
    while(lo<hi){const m=Math.ceil((lo+hi)/2);if(points[m].elapsed<=elapsed)lo=m;else hi=m-1;}
    const a=points[lo],b=points[Math.min(lo+1,points.length-1)],f=Math.max(0,Math.min(1,(elapsed-a.elapsed)/Math.max(1e-9,b.elapsed-a.elapsed)));
    return {a:a.a+(b.a-a.a)*f,o:a.o+(b.o-a.o)*f,distance_m:a.distance_m+(b.distance_m-a.distance_m)*f};
  }
  // Exact Euclidean travelling-salesman cycle: uncrossing any crossing shortens
  // the cycle, so a non-degenerate minimum is a simple polygon (not a hull).
  async function shortestPolygon(input,signal){
    const points=[...new Map(input.map(p=>[p.join(','),[...p]])).values()];
    if(points.length<3)return points;
    if(points.length>18)throw new Error('打卡点超过 18 个，精确计算最小周长路线开销过大，请手动画线');
    const scale=Math.cos(points.reduce((s,p)=>s+p[0],0)/points.length*Math.PI/180);
    const xy=points.map(p=>[(p[1]-points[0][1])*scale,p[0]-points[0][0]]);
    if(!xy.some(p=>Math.abs(xy[1][0]*p[1]-xy[1][1]*p[0])>1e-12))throw new Error('打卡点共线，无法构成简单多边形，请手动画线');
    const n=points.length,m=n-1,size=1<<m;
    const dist=xy.map(a=>xy.map(b=>Math.hypot(a[0]-b[0],a[1]-b[1])));
    const cost=new Float64Array(size*m);cost.fill(Infinity);
    const parent=new Int8Array(size*m);parent.fill(-1);
    for(let j=0;j<m;j++)cost[(1<<j)*m+j]=dist[0][j+1];
    for(let mask=1;mask<size;mask++){
      if(mask%1024===1){await new Promise(resolve=>setTimeout(resolve,0));signal?.throwIfAborted();}
      for(let j=0;j<m;j++)if(mask&(1<<j)){
        const prev=mask^(1<<j);if(!prev)continue;
        const at=mask*m+j;
        for(let k=0;k<m;k++)if(prev&(1<<k)){
          const candidate=cost[prev*m+k]+dist[k+1][j+1];
          if(candidate<cost[at]){cost[at]=candidate;parent[at]=k;}
        }
      }
    }
    let mask=size-1,last=0;
    for(let j=1;j<m;j++)if(cost[mask*m+j]+dist[j+1][0]<cost[mask*m+last]+dist[last+1][0])last=j;
    const order=[];
    while(mask){order.push(last+1);const next=parent[mask*m+last];mask^=1<<last;last=next;}
    signal?.throwIfAborted();return [points[0],...order.reverse().map(i=>points[i])];
  }
  global.BjtuLepaoRoute=Object.freeze({number,distance,gcj,wgs,normalize,circuit,track,progress,shortestPolygon});
})(globalThis);
