// Rendering only. MapLibre draws the basemap and cell polygons; one canvas above it draws numbers, flows and markers.
// Changing a metric updates feature-state on existing polygons. Geometry is rebuilt only when the set of cells changes.
import {darkBase} from '../dark-map.js';
import {cellFeature,marketCellFor} from '../lib-network.js';
const V='6.10.0',SOURCES=['https://unpkg.com/maplibre-gl@'+V+'/dist/maplibre-gl.mjs','https://cdn.jsdelivr.net/npm/maplibre-gl@'+V+'/+esm'];
async function library(){
 let last;for(const src of SOURCES){try{const m=await import(src),lib=m.Map?m:m.default;if(lib?.Map)return lib}catch(e){last=e}}
 throw last||Error('Map library unavailable');
}
// The rider basemap, pulled back to graphite so that colour belongs to the data.
function graphite(style){
 const layers=style.layers.filter(l=>!(l.type==='symbol'&&/poi|housenumber|transit|airport|shield/.test(l.id+(l['source-layer']||'')))).map(l=>{
  const p={...l.paint},src=l['source-layer']||'';
  if(l.type==='background')p['background-color']='#0c0f11';
  if(l.type==='fill')p['fill-color']=src==='water'?'#050709':src==='building'?'#14181b':'#0e1214',delete p['fill-outline-color'];
  if(l.type==='line')p['line-color']=src==='waterway'?'#0a0d0f':/motorway|trunk|primary|major/.test(l.id)?'#343c42':'#22282d';
  if(l.type==='symbol'){p['text-color']=src==='place'?'#9aa4ab':'#69737a';p['text-halo-color']='#0c0f11';p['text-halo-width']=1.2}
  return {...l,paint:p};
 });
 return {...style,layers};
}
const fc=features=>({type:'FeatureCollection',features});
export async function createMap({container,overlay,onSelect,onHover,vehicle=()=>'ebike'}){
 const [lib,base]=await Promise.all([library(),darkBase()]);
 const map=new lib.Map({container,style:graphite(base),center:[-118.4,34.03],zoom:12.4,attributionControl:false,dragRotate:false,pitchWithRotate:false,fadeDuration:0});
 map.addControl(new lib.AttributionControl({compact:true}),'bottom-right');
 map.touchZoomRotate?.disableRotation?.();
 // Do not wait for tiles: the cells must appear even when the basemap provider is down.
 await new Promise(done=>{const go=()=>map.isStyleLoaded()||map.style?._loaded?done():setTimeout(go,40);map.once('style.load',done);setTimeout(go,200)});
 const label=map.getStyle().layers.find(l=>l.type==='symbol')?.id;
 map.addSource('lattice',{type:'geojson',data:fc([])});
 map.addSource('cells',{type:'geojson',data:fc([]),promoteId:'cell'});
 map.addLayer({id:'lattice',type:'line',source:'lattice',paint:{'line-color':'#8d99a1','line-opacity':['interpolate',['linear'],['zoom'],11.8,0,13,.13],'line-width':.7}},label);
 map.addLayer({id:'cells-fill',type:'fill',source:'cells',paint:{'fill-color':['to-color',['feature-state','color'],'#000'],'fill-opacity':['coalesce',['feature-state','opacity'],0]}},label);
 map.addLayer({id:'cells-line',type:'line',source:'cells',paint:{'line-color':['to-color',['feature-state','line'],'#4c565d'],'line-width':['coalesce',['feature-state','width'],0]}},label);

 const ctx=overlay.getContext('2d');
 let cells=new Map(),marks=new Map(),numbers=new Map(),scene={},selected=null,hovered=null,geometry='',pulses=[],frame=0;
 const outline=id=>cellFeature(id).geometry.coordinates[0].map(c=>map.project(c));
 const trace=pts=>{ctx.beginPath();pts.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath()};
 const at=p=>map.project([p.lng,p.lat]);
 function arrow(a,b,width,color){
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);if(d<8)return;
  const cx=(a.x+b.x)/2-dy*.18,cy=(a.y+b.y)/2+dx*.18,t=Math.atan2(b.y-cy,b.x-cx);
  ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=width;
  ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(cx,cy,b.x,b.y);ctx.stroke();
  const s=5+width;ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-s*Math.cos(t-.42),b.y-s*Math.sin(t-.42));ctx.lineTo(b.x-s*Math.cos(t+.42),b.y-s*Math.sin(t+.42));ctx.fill();
 }
 function tag(text,x,y,color='#e3e8eb'){
  ctx.font='600 11px '+mono;const w=ctx.measureText(text).width+8;
  ctx.fillStyle='rgba(12,15,17,.92)';ctx.fillRect(x,y-8,w,16);ctx.fillStyle=color;ctx.fillText(text,x+4,y+4);
 }
 const mono=getComputedStyle(document.documentElement).getPropertyValue('--mono')||'monospace';
 function draw(){
  const dpr=devicePixelRatio||1,w=container.clientWidth,h=container.clientHeight;
  if(overlay.width!==Math.round(w*dpr)||overlay.height!==Math.round(h*dpr)){overlay.width=Math.round(w*dpr);overlay.height=Math.round(h*dpr)}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);ctx.textAlign='center';
  const one=cells.values().next().value,radius=one?Math.abs(outline(one.id)[1].y-at(one).y):0;
  ctx.font='600 '+Math.min(13,Math.max(9.5,radius*.36))+'px '+mono;
  if(radius>=17)for(const [id,n] of numbers){
   const c=cells.get(id);if(!c||!n)continue;const p=at(c);if(p.x<-40||p.y<-40||p.x>w+40||p.y>h+40)continue;
   ctx.lineWidth=2.5;ctx.strokeStyle=n.dark?'rgba(255,255,255,.35)':'rgba(8,10,12,.8)';if(!n.dark)ctx.strokeText(n.text,p.x,p.y+4);ctx.fillStyle=n.dark?'#0c0f11':'#f3f6f7';ctx.fillText(n.text,p.x,p.y+4);
  }
  ctx.textAlign='left';
  const top=Math.max(1,...(scene.flows||[]).map(f=>f.count));
  for(const f of scene.flows||[]){const a=cells.get(f.from),b=cells.get(f.to);if(a&&b)arrow(at(a),at(b),1+1.8*f.count/top,f.color)}
  const ring=(id,color,width)=>{if(!id)return;trace(outline(id));ctx.lineWidth=width+2.5;ctx.strokeStyle='#0c0f11';ctx.stroke();ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke()};
  for(const id of scene.linked||[])ring(id,'#aab4ba',1.25);
  if(hovered&&hovered!==selected)ring(hovered,'#aab4ba',1);
  ring(selected,'#fff',2);
  (scene.candidates||[]).forEach(c=>{const p=at(c);ctx.strokeStyle='#ffd2ae';ctx.lineWidth=1.5;ctx.strokeRect(p.x-4.5,p.y-4.5,9,9);if(c.best)tag(c.label,p.x+9,p.y,'#ffd2ae')});
  if(scene.position){
   const p=at(scene.position),stale=scene.position.stale;ctx.strokeStyle=ctx.fillStyle=stale?'#fbb315':'#fff';ctx.lineWidth=1.5;
   ctx.beginPath();ctx.arc(p.x,p.y,8,0,7);ctx.stroke();if(!stale){ctx.beginPath();ctx.arc(p.x,p.y,3,0,7);ctx.fill()}
   for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]){ctx.beginPath();ctx.moveTo(p.x+x*8,p.y+y*8);ctx.lineTo(p.x+x*15,p.y+y*15);ctx.stroke()}
   tag(scene.position.label,p.x+18,p.y-12,stale?'#fbb315':'#fff');
  }
  const now=performance.now();pulses=pulses.filter(p=>now-p.t<1800);
  for(const p of pulses){const k=(now-p.t)/1800;trace(outline(p.id));ctx.lineWidth=1+7*k;ctx.strokeStyle='rgba(255,255,255,'+(1-k)+')';ctx.stroke()}
  if(pulses.length&&!frame)frame=requestAnimationFrame(()=>{frame=0;draw()});
 }
 // The lattice is the real cell grid. Cells with only an outline have never been observed.
 function lattice(){
  if(map.getZoom()<11.8){map.getSource('lattice').setData(fc([]));return}
  const b=map.getBounds(),[res,q0,r0]=marketCellFor(b.getNorth(),b.getWest(),vehicle()).slice(1).split(':').map(Number),ids=new Set(),
   [,q1,r1]=marketCellFor(b.getSouth(),b.getEast(),vehicle()).slice(1).split(':').map(Number);
  // Centre x = q + r/2, so each row's q range shifts by half a cell.
  const x0=q0+r0/2,x1=q1+r1/2;
  for(let r=Math.min(r0,r1)-1;r<=Math.max(r0,r1)+1;r++)for(let q=Math.floor(x0-r/2)-1;q<=Math.ceil(x1-r/2)+1;q++){ids.add('r'+res+':'+q+':'+r);if(ids.size>6000)return}
  map.getSource('lattice').setData(fc([...ids].map(id=>cellFeature(id))));
 }
 const pick=e=>marketCellFor(e.lngLat.lat,e.lngLat.lng,vehicle());
 map.on('render',draw);map.on('moveend',lattice);
 map.on('click',e=>onSelect(pick(e)));
 map.on('mousemove',e=>{const id=pick(e);if(id!==hovered){hovered=id;draw()}onHover(id,e.point)});
 map.on('mouseout',()=>{hovered=null;onHover(null);draw()});
 map.on('error',()=>{});
 const observer=new ResizeObserver(()=>{map.resize();draw()});observer.observe(container);
 lattice();
 return {
  setCells(next){
   cells=next;const key=[...next.keys()].sort().join();
   if(key!==geometry){geometry=key;marks=new Map();map.getSource('cells').setData(fc([...next.keys()].map(id=>cellFeature(id))))}
  },
  paint(states){
   for(const [id,s] of states){const k=JSON.stringify(s);if(marks.get(id)!==k){marks.set(id,k);map.setFeatureState({source:'cells',id},{color:s.color,opacity:s.opacity,line:s.line,width:s.width})}}
   numbers=new Map([...states].filter(([,s])=>s.text).map(([id,s])=>[id,{text:s.text,dark:s.dark}]));draw();
  },
  scene(next){scene=next;draw()},
  select(id,move=false){selected=id;if(id&&move){const p=cellFeature(id).properties;map.easeTo({center:[p.centerLng,p.centerLat],duration:350})}draw()},
  pulse(id){if(!id||matchMedia('(prefers-reduced-motion: reduce)').matches)return;pulses.push({id,t:performance.now()});draw()},
  fit(points,animate=true){
   if(!points.length)return;const xs=points.map(p=>p.lng),ys=points.map(p=>p.lat);
   map.fitBounds([[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]],{padding:container.clientWidth>1100?{top:60,bottom:50,left:300,right:60}:container.clientWidth>800?60:{top:110,bottom:30,left:20,right:20},maxZoom:13.6,duration:animate?500:0});
  },
  zoom:d=>map.easeTo({zoom:map.getZoom()+d,duration:200}),raw:map
 };
}
