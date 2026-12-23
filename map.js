import {darkBase} from './dark-map.js';
let maplibregl=null;
async function loadMapLibre(){
 if(maplibregl)return maplibregl;
 const sources=['https://cdn.jsdelivr.net/npm/maplibre-gl@6.10.0/+esm','https://unpkg.com/maplibre-gl@6.10.0/dist/maplibre-gl.mjs'];
 let last;
 for(const src of sources){try{const mod=await import(src);maplibregl=mod.default||mod;if(maplibregl.Map)return maplibregl;maplibregl=null}catch(e){last=e;console.warn('Radar map library source failed',src,e)}}
 throw last||new Error('Map library unavailable');
}

let map=null;
let ready=null;
let centeredOnce=false;let resizeObserver=null;
const DEFAULT_CENTER=[-118.3965,34.0211];
const fc=(features=[])=>({type:'FeatureCollection',features});
const validPoint=p=>p&&p.lat!=null&&p.lng!=null&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lng))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lng))<=180&&(Number(p.lat)!==0||Number(p.lng)!==0);
const escapeHtml=(value='')=>String(value).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));

export function initRadarMap(){
 if(ready)return ready;
 ready=(async()=>{const [,style]=await Promise.all([loadMapLibre(),darkBase()]);return new Promise((resolve,reject)=>{
  try{
   const container=document.getElementById('radarMap');
   if(!container)throw new Error('radarMap container missing');
   map=new maplibregl.Map({
    container,
    style,
    center:DEFAULT_CENTER,
    zoom:14.1,
    attributionControl:false
   });
   map.addControl(new maplibregl.AttributionControl({compact:true}),'bottom-right');
   map.on('load',()=>{
    map.addSource('radar-cells',{type:'geojson',data:fc()});
    map.addLayer({id:'radar-cells-fill',type:'fill',source:'radar-cells',paint:{'fill-color':['interpolate',['linear'],['coalesce',['get','score'],0],0,'#ff625e',45,'#ffb341',70,'#c8e84d',100,'#5df28f'],'fill-opacity':['interpolate',['linear'],['coalesce',['get','confidence'],.1],0,.17,1,.44]}});
    map.addLayer({id:'radar-cells-line',type:'line',source:'radar-cells',paint:{'line-color':['interpolate',['linear'],['coalesce',['get','score'],0],0,'#ff625e',55,'#ffb341',100,'#5df28f'],'line-width':1.6,'line-opacity':.85}});
    const firstLabel=style.layers.find(l=>l.type==='symbol')?.id;
    if(firstLabel){map.moveLayer('radar-cells-fill',firstLabel);map.moveLayer('radar-cells-line',firstLabel)}
    map.addSource('radar-pickups',{type:'geojson',data:fc(),cluster:true,clusterMaxZoom:16,clusterRadius:34});
    map.addLayer({id:'pickup-clusters',type:'circle',source:'radar-pickups',filter:['has','point_count'],paint:{'circle-color':'#00dca0','circle-radius':['step',['get','point_count'],14,4,18,10,22,25,27],'circle-opacity':.92,'circle-stroke-color':'#d9fff3','circle-stroke-width':1.5}});
    map.addLayer({id:'pickup-cluster-count',type:'symbol',source:'radar-pickups',filter:['has','point_count'],layout:{'text-field':['get','point_count_abbreviated'],'text-size':11},paint:{'text-color':'#001d16'}});
    map.addLayer({id:'pickup-dot',type:'circle',source:'radar-pickups',filter:['!',['has','point_count']],paint:{'circle-radius':7,'circle-color':'#00f58a','circle-opacity':.95,'circle-stroke-color':'#e4fff5','circle-stroke-width':1.5}});
    map.addSource('radar-restaurants',{type:'geojson',data:fc(),cluster:true,clusterMaxZoom:16,clusterRadius:26});
    map.addLayer({id:'restaurant-clusters',type:'circle',source:'radar-restaurants',filter:['has','point_count'],paint:{'circle-color':'#00bfff','circle-radius':['step',['get','point_count'],10,10,14,30,18],'circle-opacity':.72}});
    map.addLayer({id:'restaurant-count',type:'symbol',source:'radar-restaurants',filter:['has','point_count'],layout:{'text-field':['get','point_count_abbreviated'],'text-size':9},paint:{'text-color':'#fff'}});
    map.addLayer({id:'restaurant-dot',type:'circle',source:'radar-restaurants',filter:['!',['has','point_count']],paint:{'circle-radius':4,'circle-color':'#00bfff','circle-opacity':.78,'circle-stroke-color':'#03111b','circle-stroke-width':1}});
    map.on('click','restaurant-clusters',async e=>{const feature=e.features?.[0];if(!feature)return;const source=map.getSource('radar-restaurants');const leaves=await source.getClusterLeaves(feature.properties.cluster_id,100,0);const counts={};for(const leaf of leaves){const kind=leaf.properties?.amenity||'food';counts[kind]=(counts[kind]||0)+1}const categories=Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([kind,count])=>`${count} ${kind.replaceAll('_',' ')}`).join(' · ');new maplibregl.Popup({closeButton:false,offset:12}).setLngLat(e.lngLat).setHTML(`<div class="radar-popup"><b>${leaves.length} nearby food venues</b><div>${escapeHtml(categories)}</div><div>Map density only · live Uber order demand unverified</div><div>Do not reposition on density alone.</div></div>`).addTo(map)});
    map.on('click','restaurant-dot',e=>{const f=e.features?.[0];if(!f)return;const p=f.properties||{};new maplibregl.Popup({closeButton:false,offset:8}).setLngLat(e.lngLat).setHTML(`<div class="radar-popup"><b>${escapeHtml(p.name||'Restaurant')}</b><div>${escapeHtml(p.amenity||'food')} · Location only; live orders unverified</div></div>`).addTo(map)});
    map.addSource('radar-inferred-pickups',{type:'geojson',data:fc()});
    map.addLayer({id:'inferred-pickups',type:'circle',source:'radar-inferred-pickups',paint:{'circle-radius':8,'circle-color':'#00dca0','circle-opacity':.35,'circle-stroke-color':'#00dca0','circle-stroke-width':2}});
    map.on('click','inferred-pickups',e=>{const p=e.features?.[0]?.properties||{};new maplibregl.Popup({closeButton:false}).setLngLat(e.lngLat).setHTML('<b>'+escapeHtml(p.merchant)+'</b><div>Estimated arrival · first nearby GPS reading</div>').addTo(map)});
    map.addSource('radar-origins',{type:'geojson',data:fc(),cluster:true,clusterRadius:30});
    map.addLayer({id:'origin-clusters',type:'circle',source:'radar-origins',filter:['has','point_count'],paint:{'circle-radius':12,'circle-color':'#a3ff55','circle-opacity':.75}});
    map.addLayer({id:'origin-count',type:'symbol',source:'radar-origins',filter:['has','point_count'],layout:{'text-field':['get','point_count_abbreviated'],'text-size':11}});
    map.addLayer({id:'origin-dot',type:'circle',source:'radar-origins',filter:['!',['has','point_count']],paint:{'circle-radius':5,'circle-color':'#a3ff55','circle-stroke-color':'#183b23','circle-stroke-width':1}});
    map.on('click','origin-dot',e=>{const p=e.features?.[0]?.properties||{};new maplibregl.Popup({closeButton:false}).setLngLat(e.lngLat).setHTML('<b>Offer received</b><div>'+escapeHtml(p.merchant||'Unknown merchant')+'</div>').addTo(map)});
    map.addSource('radar-destination-cells',{type:'geojson',data:fc()});
    map.addLayer({id:'destination-cells',type:'circle',source:'radar-destination-cells',paint:{'circle-color':'#ffb341','circle-opacity':.35,'circle-radius':['interpolate',['linear'],['get','count'],1,9,10,23,30,36]}});
    map.on('click','destination-cells',e=>{const p=e.features?.[0]?.properties||{};new maplibregl.Popup({closeButton:false}).setLngLat(e.lngLat).setHTML('<b>Completion area</b><div>'+Number(p.count)+' recorded deliveries · '+escapeHtml(p.block)+'</div>'+ (p.merchants?'<div>'+escapeHtml(p.merchants)+'</div>':'')).addTo(map)});
    // Today's ride and the order in hand. Older parts of the trail are fainter.
    for(const name of ['day-trail','day-plan'])map.addSource(name,{type:'geojson',data:fc()});
    const age=(a,b)=>['interpolate',['linear'],['get','age'],0,a,1,b],round={'line-cap':'round','line-join':'round'};
    map.addLayer({id:'day-trail-gap',type:'line',source:'day-trail',filter:['==',['get','gap'],1],paint:{'line-color':'#7fb4ee','line-width':1,'line-opacity':.35,'line-dasharray':[2,4]}});
    map.addLayer({id:'day-trail-glow',type:'line',source:'day-trail',filter:['==',['get','gap'],0],layout:round,paint:{'line-color':'#3987e5','line-width':11,'line-blur':8,'line-opacity':age(.12,.55)}});
    map.addLayer({id:'day-trail-line',type:'line',source:'day-trail',filter:['==',['get','gap'],0],layout:round,paint:{'line-color':['interpolate',['linear'],['get','age'],0,'#2f6cb5',1,'#d6ecff'],'line-width':age(1.6,3),'line-opacity':age(.55,1)}});
    map.addLayer({id:'day-plan-glow',type:'line',source:'day-plan',layout:round,paint:{'line-color':'#fbb315','line-width':10,'line-blur':8,'line-opacity':.35}});
    map.addLayer({id:'day-plan-line',type:'line',source:'day-plan',layout:{'line-join':'round'},paint:{'line-color':'#ffd57a','line-width':2.2,'line-dasharray':[2.5,1.8]}});
    for(const name of ['radar-user','radar-destination','radar-target','radar-route'])map.addSource(name,{type:'geojson',data:fc()});
    map.addLayer({id:'radar-user-halo',type:'circle',source:'radar-user',paint:{'circle-radius':18,'circle-color':'#147cff','circle-opacity':.18}});
    map.addLayer({id:'radar-user-dot',type:'circle',source:'radar-user',paint:{'circle-radius':7,'circle-color':'#147cff','circle-stroke-color':'#fff','circle-stroke-width':2.5}});
    map.addLayer({id:'radar-destination-halo',type:'circle',source:'radar-destination',paint:{'circle-radius':17,'circle-color':'#ffb341','circle-opacity':.18}});
    map.addLayer({id:'radar-destination-dot',type:'circle',source:'radar-destination',paint:{'circle-radius':8,'circle-color':'#ffb341','circle-stroke-color':'#fff','circle-stroke-width':2}});
    map.addLayer({id:'radar-target-halo',type:'circle',source:'radar-target',paint:{'circle-radius':22,'circle-color':'#a3ff55','circle-opacity':.14}});
    map.addLayer({id:'radar-route-line',type:'line',source:'radar-route',paint:{'line-color':'#a3ff55','line-width':3,'line-opacity':.72,'line-dasharray':[2,2]}});
    map.addLayer({id:'radar-target-halo-2',type:'circle',source:'radar-target',paint:{'circle-radius':28,'circle-color':'#a3ff55','circle-opacity':.08,'circle-stroke-color':'#a3ff55','circle-stroke-width':1,'circle-stroke-opacity':.3}});map.addLayer({id:'radar-target-dot',type:'circle',source:'radar-target',paint:{'circle-radius':13,'circle-color':'#a3ff55','circle-stroke-color':'#07131b','circle-stroke-width':3}});
    map.addLayer({id:'radar-target-label',type:'symbol',source:'radar-target',layout:{'text-field':['coalesce',['get','label'],'MOVE TARGET'],'text-size':11,'text-offset':[0,1.8],'text-max-width':12},paint:{'text-color':'#07131b','text-halo-color':'#a3ff55','text-halo-width':2}});
    map.on('click','radar-target-dot',e=>{const p=e.features?.[0]?.properties||{};new maplibregl.Popup({closeButton:false,offset:14}).setLngLat(e.lngLat).setHTML(`<div class="radar-popup"><b>${escapeHtml(p.label||'MOVE TARGET')}</b><div>${escapeHtml(p.type||'Radar recommendation')}</div><div>${escapeHtml(p.reason||'Exploration only; demand unverified.')}</div><div>${p.distanceMiles?Number(p.distanceMiles).toFixed(1)+' mi · ':''}${p.restaurants||0} restaurants · ${p.offers||0} observed offers</div><div>${p.expectedWait?Number(p.expectedWait).toFixed(0)+'m expected wait · ':''}${Math.round(Number(p.confidence||0)*100)}% confidence</div><div><a href="https://maps.apple.com/?daddr=${encodeURIComponent(e.features[0].geometry.coordinates.slice().reverse().join(','))}&amp;dirflg=b" target="_blank" rel="noopener">Directions in Apple Maps</a></div></div>`).addTo(map)});
    let targetHold=null;const openTargetDirections=e=>{const f=e.features?.[0];if(!f)return;const [lng,lat]=f.geometry.coordinates;window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=bicycling`,'_blank','noopener')};
    map.on('touchstart','radar-target-dot',e=>{clearTimeout(targetHold);targetHold=setTimeout(()=>openTargetDirections(e),650)});
    map.on('touchend','radar-target-dot',()=>clearTimeout(targetHold));map.on('touchcancel','radar-target-dot',()=>clearTimeout(targetHold));

    map.on('click','pickup-clusters',async e=>{const feature=e.features?.[0];if(!feature)return;const zoom=await map.getSource('radar-pickups').getClusterExpansionZoom(feature.properties.cluster_id);map.easeTo({center:feature.geometry.coordinates,zoom,duration:450})});
    map.on('click','pickup-dot',e=>{const feature=e.features?.[0];if(!feature)return;const p=feature.properties||{};new maplibregl.Popup({closeButton:false,offset:10}).setLngLat(e.lngLat).setHTML(`<div class="radar-popup"><b>${escapeHtml(p.merchant||'Pickup')}</b><div>Pickup arrival${p.payout?` · $${Number(p.payout).toFixed(2)}`:''}</div><div>${escapeHtml(p.zone||'')}</div></div>`).addTo(map)});
    map.on('click','radar-cells-fill',e=>{const feature=e.features?.[0];if(!feature)return;const p=feature.properties||{};const dph=p.onlineDph!=null?` · $${Number(p.onlineDph).toFixed(0)}/hr`:'';new maplibregl.Popup({closeButton:false,offset:8}).setLngLat(e.lngLat).setHTML(`<div class="radar-popup"><b>${escapeHtml(p.label||p.zone||'Demand cell')}</b><div>${escapeHtml(p.heat||'LEARNING')} · ${p.offers??0} offers</div><div>${p.offersPerOnlineHour??'—'} observed offers/hr${dph} · ${Math.round(Number(p.confidence||0)*100)}% confidence</div>${p.merchants?`<div>${escapeHtml(p.merchants)}</div>`:''}</div>`).addTo(map)});
    map.resize();
    if('ResizeObserver'in window){resizeObserver?.disconnect();resizeObserver=new ResizeObserver(()=>map?.resize());resizeObserver.observe(container)}
    requestAnimationFrame(()=>map?.resize());setTimeout(()=>map?.resize(),250);
    resolve(map);
   });
   map.on('error',event=>{const message=event?.error?.message||'';if(message&&!message.includes('404'))console.warn('Map error:',message)});
  }catch(error){ready=null;reject(error)}
 });})().catch(error=>{ready=null;const el=document.getElementById('radarMap');if(el)el.dataset.mapError='true';throw error});
 return ready;
}

export async function updateRadarMap({features=[],position=null,destination=null,target=null,history=[],restaurants=[],origins=[],destinationCells=[],pickupEstimates=[],merchantFlows=[],fit=false}={}){
 await initRadarMap();
 if(map._radarCells!==features){map.getSource('radar-cells')?.setData(fc(features));map._radarCells=features}
 map.getSource('radar-inferred-pickups')?.setData(fc(pickupEstimates.filter(validPoint).map(p=>({type:'Feature',properties:{merchant:p.merchant},geometry:{type:'Point',coordinates:[Number(p.lng),Number(p.lat)]}}))));
 map.getSource('radar-destination-cells')?.setData(fc(destinationCells.filter(validPoint).map(p=>({type:'Feature',properties:{count:p.count,block:p.block,merchants:merchantFlows.filter(f=>f.lat===p.lat&&f.lng===p.lng&&f.block===p.block).slice(0,5).map(f=>f.merchant+' ('+f.count+')').join(' · ')},geometry:{type:'Point',coordinates:[Number(p.lng),Number(p.lat)]}}))));
 const restaurantFeatures=(restaurants||[]).filter(validPoint).map(r=>({type:'Feature',properties:{name:r.name||'Restaurant',amenity:r.amenity||'food'},geometry:{type:'Point',coordinates:[Number(r.lng),Number(r.lat)]}}));
 map.getSource('radar-restaurants')?.setData(fc(restaurantFeatures));
 map.getSource('radar-origins')?.setData(fc(origins.filter(validPoint).map(p=>({type:'Feature',properties:{merchant:p.merchant||''},geometry:{type:'Point',coordinates:[Number(p.lng),Number(p.lat)]}}))));
 const pickups=(history||[]).filter(p=>p.event==='arrived'&&validPoint(p)).map(p=>({type:'Feature',properties:{zone:p.zone||'',merchant:p.merchant||'',payout:p.payout||null},geometry:{type:'Point',coordinates:[Number(p.lng),Number(p.lat)]}}));
 map.getSource('radar-pickups')?.setData(fc(pickups));
 map.getSource('radar-user')?.setData(validPoint(position)?fc([{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[Number(position.lng),Number(position.lat)]}}]):fc());
 if(validPoint(position)&&(fit||!centeredOnce)){centeredOnce=true;map.easeTo({center:[Number(position.lng),Number(position.lat)],zoom:14.6,duration:650})}
 map.getSource('radar-destination')?.setData(validPoint(destination)?fc([{type:'Feature',properties:{zone:destination.zone||''},geometry:{type:'Point',coordinates:[Number(destination.lng),Number(destination.lat)]}}]):fc());
 if(validPoint(target)){
  map.getSource('radar-target')?.setData(fc([{type:'Feature',properties:{label:target.label||'STAGE HERE',type:target.type||'',reason:target.reason||'',distanceMiles:target.distanceMiles||0,restaurants:target.nearbyRestaurantCount||target.venues||0,offers:target.personalOffers||0,expectedWait:target.expectedWaitMinutes||0,confidence:target.confidence||0},geometry:{type:'Point',coordinates:[Number(target.lng),Number(target.lat)]}}]));
  map.getSource('radar-route')?.setData(validPoint(position)?fc([{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[Number(position.lng),Number(position.lat)],[Number(target.lng),Number(target.lat)]]}}]):fc());
 }else{
  map.getSource('radar-target')?.setData(fc());
  map.getSource('radar-route')?.setData(fc());
 }

}

export async function centerRadarMap(position){
 await initRadarMap();
 if(validPoint(position))map.easeTo({center:[Number(position.lng),Number(position.lat)],zoom:Math.max(map.getZoom(),14.6),duration:500});
}

// Pins are page elements, so their motion runs on the phone's compositor and the map itself only redraws when data changes.
const pins=new Map();let planKey='',planFrame=0,framed='';
const clean=()=>globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches;
function pin(key,point,cls,html,about){
 let p=pins.get(key);
 if(!p){
  const el=document.createElement('div');el.className='pin '+cls;el.innerHTML=html;
  p={el,html,marker:new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([point.lng,point.lat]).addTo(map)};
  if(about){el.setAttribute('role','button');el.setAttribute('aria-label',about.join(', '));el.onclick=e=>{e.stopPropagation();new maplibregl.Popup({closeButton:false,offset:14}).setLngLat([point.lng,point.lat]).setHTML('<div class="radar-popup"><b>'+escapeHtml(about[0])+'</b>'+about.slice(1).map(x=>'<div>'+escapeHtml(x)+'</div>').join('')+'</div>').addTo(map)}}
  pins.set(key,p);
 }else{p.marker.setLngLat([point.lng,point.lat]);if(p.html!==html){p.html=html;p.el.innerHTML=html}}
 return key;
}
// A curve, so it reads as "from here to there" and not as streets to follow.
export function arc(a,b,n=28){
 const dx=b[0]-a[0],dy=b[1]-a[1],c=[(a[0]+b[0])/2-dy*.18,(a[1]+b[1])/2+dx*.18];
 return Array.from({length:n+1},(_,i)=>{const t=i/n,u=1-t;return [u*u*a[0]+2*u*t*c[0]+t*t*b[0],u*u*a[1]+2*u*t*c[1]+t*t*b[1]]});
}
export function trailFeatures(lines=[],pieces=24){
 const all=lines.flat();if(all.length<2)return [];
 const t0=all[0][2],span=Math.max(1,all.at(-1)[2]-t0),line=(coordinates,at,gap)=>({type:'Feature',properties:{gap,age:(at-t0)/span},geometry:{type:'LineString',coordinates:coordinates.map(p=>[p[0],p[1]])}}),size=Math.max(1,Math.ceil(all.length/pieces)),out=[];
 lines.forEach((l,i)=>{if(i)out.push(line([lines[i-1].at(-1),l[0]],l[0][2],1));for(let k=0;k<l.length-1;k+=size){const part=l.slice(k,k+size+1);out.push(line(part,part.at(-1)[2],0))}});
 return out;
}
// The newest reading extends the trail only when it is close to the last one in place and time.
export function joinHere(lines,here,now=Date.now()){
 const last=lines.at(-1)?.at(-1);if(!last)return lines;
 const miles=Math.hypot((here[1]-last[1])*69,(here[0]-last[0])*57),near=miles<=.75&&now-last[2]<=600000,end=[...here,now];
 return near?[...lines.slice(0,-1),[...lines.at(-1),end]]:[...lines,[end]];
}
// Labels sit to the right of a pin, and move to its left near the right edge.
function flipLabels(){const w=map.getContainer().clientWidth;for(const p of pins.values()){const s=p.el.querySelector('span');if(s)p.el.classList.toggle('left',map.project(p.marker.getLngLat()).x+s.offsetWidth+22>w)}}
export async function drawDay({lines=[],stops=[],orders=[],position=null}={}){
 await initRadarMap();
 const here=validPoint(position)?[Number(position.lng),Number(position.lat)]:null,live=new Set();
 map.getSource('day-trail')?.setData(fc(trailFeatures(here?joinHere(lines,here):lines)));
 if(here)live.add(pin('me',{lng:here[0],lat:here[1]},'pin-me','<i></i><b></b>'));
 const time=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}),cash=v=>'$'+Number(v).toFixed(2);
 for(const s of stops)if(validPoint(s)){
  const drop=s.kind==='dropoff';
  live.add(pin(s.kind+s.id+s.at,s,drop?'pin-done':'pin-got',drop?'<b></b>'+(s.payout&&!s.stacked?'<span>'+cash(s.payout)+'</span>':''):'<b></b>',[(drop?'Dropped off ':'Picked up ')+time(s.at),s.merchant||'Order',...(s.payout?[cash(s.payout)+(s.stacked?' for the stack':'')]:[])]));
 }
 // The order in hand: you, then any pickup still to make, then the drop-off.
 const route=here?[here]:[],points=[];
 for(const o of orders){
  for(const p of o.pickups||[])if(validPoint(p)){points.push([p.lng,p.lat]);live.add(pin('up'+o.id+p.name,p,'pin-pickup','<b></b><span>'+escapeHtml(p.name)+'</span>',[p.name,'Pickup, nearest saved location']))}
 }
 for(const o of orders)if(validPoint(o.drop)){points.push([Number(o.drop.lng),Number(o.drop.lat)]);live.add(pin('to'+o.id,{lat:Number(o.drop.lat),lng:Number(o.drop.lng)},'pin-drop','<i></i><b></b><span>'+escapeHtml(o.drop.label)+'</span>',['Drop-off',o.drop.label,'Nearest corner from the offer. Uber has the exact door.']))}
 if(!map._labels){map._labels=true;map.on('move',flipLabels)}flipLabels();
 for(const [k,p] of pins)if(!live.has(k)){p.marker.remove();pins.delete(k)}
 route.push(...points);
 const key=orders.map(o=>o.id+(o.pickups||[]).length+!!validPoint(o.drop)).join(),path=points.length&&route.length>1?route.slice(1).flatMap((b,i)=>arc(route[i],b)):[],source=map.getSource('day-plan');
 const put=n=>source?.setData(path.length?fc([{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:path.slice(0,Math.max(2,n))}}]):fc());
 const fresh=path.length&&key!==planKey;planKey=path.length?key:'';
 cancelAnimationFrame(planFrame);
 if(fresh&&!clean()){const t0=performance.now(),step=t=>{const f=Math.min(1,(t-t0)/900);put(Math.ceil(path.length*(1-(1-f)**3)));if(f<1)planFrame=requestAnimationFrame(step)};planFrame=requestAnimationFrame(step)}else put(path.length);
 // Show the whole trip once per step, then leave the map where the rider puts it.
 if(fresh&&framed!==key){framed=key;const b=new maplibregl.LngLatBounds();route.forEach(p=>b.extend(p));map.fitBounds(b,{padding:{top:80,bottom:210,left:60,right:70},maxZoom:15.5,duration:clean()?0:900})}
 return fresh&&orders.some(o=>validPoint(o.drop));
}
