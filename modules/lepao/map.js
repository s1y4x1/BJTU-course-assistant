(function(global){
  'use strict';
  const R=global.BjtuLepaoRoute,NS='http://www.w3.org/2000/svg';
  const project=([lat,lng])=>{const phi=Math.max(-85,Math.min(85,lat))*Math.PI/180;return [(lng+180)/360,(1-Math.log(Math.tan(phi)+1/Math.cos(phi))/Math.PI)/2];};
  const unproject=([x,y])=>[Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI,x*360-180];
  class MapView{
    constructor(root,onChange){
      this.root=root;this.onChange=onChange;this.center=project([39.952,116.339]);this.zoom=16;this.points=[];this.checkpoints=[];this.assigned=[];this.current=null;this.closed=false;this.readonly=false;
      this.frame=document.createElement('iframe');this.frame.title='OpenStreetMap 路线底图';this.frame.loading='lazy';this.frame.tabIndex=-1;this.frame.setAttribute('aria-hidden','true');
      this.svg=document.createElementNS(NS,'svg');this.svg.setAttribute('aria-label','路线绘制区，点击添加点，拖动平移');
      root.append(this.frame,this.svg);
      let drag;
      this.svg.addEventListener('pointerdown',event=>{if(event.button!==0)return;drag={x:event.clientX,y:event.clientY,center:[...this.center],moved:false};this.svg.setPointerCapture(event.pointerId);});
      this.svg.addEventListener('pointermove',event=>{
        if(!drag)return;const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
        if(!drag.moved&&Math.hypot(dx,dy)<6)return;drag.moved=true;
        const scale=256*2**this.zoom;this.center=[drag.center[0]-dx/scale,Math.max(.001,Math.min(.999,drag.center[1]-dy/scale))];
        this.frame.style.transform=`translate(${dx}px,${dy}px)`;this.draw();
      });
      this.svg.addEventListener('pointerup',event=>{
        if(!drag)return;const moved=drag.moved;drag=null;this.frame.style.transform='';
        if(!moved&&!this.readonly&&this.points.length<512){const rect=this.svg.getBoundingClientRect();const point=this.geo(event.clientX-rect.left,event.clientY-rect.top);this.points.push(point);this.onChange([...this.points]);}
        this.render();
      });
      this.svg.addEventListener('lostpointercapture',()=>{if(drag){drag=null;this.frame.style.transform='';this.render();}});
      this.resize=new ResizeObserver(()=>this.render());this.resize.observe(root);
    }
    geo(x,y){const scale=256*2**this.zoom;return unproject([this.center[0]+(x-this.root.clientWidth/2)/scale,this.center[1]+(y-this.root.clientHeight/2)/scale]);}
    pixel(point){const p=project(point),scale=256*2**this.zoom;return [(p[0]-this.center[0])*scale+this.root.clientWidth/2,(p[1]-this.center[1])*scale+this.root.clientHeight/2];}
    setCenter(lat,lng){this.center=project([R.number(lat,'纬度',-85,85),R.number(lng,'经度',-180,180)]);this.render();}
    setZoom(delta){this.zoom=Math.max(3,Math.min(19,this.zoom+delta));this.render();}
    fit(){
      const positions=this.points.length?this.points:this.checkpoints.map(p=>R.wgs(p.a,p.o));if(!positions.length)return;
      const projected=positions.map(project),xs=projected.map(p=>p[0]),ys=projected.map(p=>p[1]),dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
      this.center=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
      this.zoom=Math.max(3,Math.min(18,Math.floor(Math.log2(Math.min((this.root.clientWidth-60)/(256*Math.max(dx,1e-6)),(this.root.clientHeight-60)/(256*Math.max(dy,1e-6)))))));this.render();
    }
    render(){
      if(!this.root.clientWidth)return;const a=this.geo(0,this.root.clientHeight),b=this.geo(this.root.clientWidth,0);
      const src='https://www.openstreetmap.org/export/embed.html?'+new URLSearchParams({bbox:`${a[1]},${a[0]},${b[1]},${b[0]}`,layer:'mapnik'});
      if(this.frame.src!==src)this.frame.src=src;this.draw();
    }
    draw(){
      const w=this.root.clientWidth,h=this.root.clientHeight;this.svg.setAttribute('viewBox',`0 0 ${w} ${h}`);this.svg.replaceChildren();
      const create=(tag,attrs)=>{const el=document.createElementNS(NS,tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,String(value));this.svg.append(el);return el;};
      const path=this.closed&&this.points.length>1?[...this.points,this.points[0]]:this.points;
      if(path.length)create('polyline',{points:path.map(p=>this.pixel(p).join(',')).join(' '),fill:'none',stroke:'#1565c0','stroke-width':4,'stroke-linejoin':'round'});
      for(const [index,p]of this.points.entries()){const [x,y]=this.pixel(p);create('circle',{cx:x,cy:y,r:index===0?6:4,fill:index===0?'#16a34a':'#1565c0',stroke:'#fff','stroke-width':2});}
      const assigned=new Set(this.assigned.map(p=>p.id));
      for(const p of this.checkpoints){const [x,y]=this.pixel(R.wgs(p.a,p.o));const dot=create('circle',{cx:x,cy:y,r:assigned.has(p.id)?9:6,fill:assigned.has(p.id)?'#dc2626':'#f59e0b',stroke:'#fff','stroke-width':2});const title=document.createElementNS(NS,'title');title.textContent=p.name||p.id;dot.append(title);}
      if(this.current){const [x,y]=this.pixel(R.wgs(this.current.a,this.current.o));create('circle',{cx:x,cy:y,r:9,fill:'#7c3aed',stroke:'#fff','stroke-width':3});}
    }
    destroy(){this.resize.disconnect();this.frame.src='about:blank';this.root.replaceChildren();}
  }
  global.BjtuLepaoMap=MapView;
})(globalThis);
