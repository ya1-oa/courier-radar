// What the map keeps for the day: where each order was picked up and dropped off, and the miles ridden.
// Every point is a saved GPS reading. Nothing is filled in between readings that are far apart.
import {milesBetween} from './lib-dispatch.js';
const M=60000,ok=p=>p&&p.lat!=null&&p.lng!=null&&Number.isFinite(+p.lat)&&Number.isFinite(+p.lng)&&Math.abs(+p.lat)<=90&&Math.abs(+p.lng)<=180&&(+p.lat!==0||+p.lng!==0);
const norm=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/\([^)]*\)/g,'').replace(/[^a-z0-9]/g,'');
export function trail(points,since,{gapMinutes=10,gapMiles=.75,maxMph=45}={}){
 const rows=points.filter(p=>ok(p)&&Date.parse(p.captured_at)>=since&&!['offline','shift_end'].includes(p.event)).map(p=>({lat:+p.lat,lng:+p.lng,t:Date.parse(p.captured_at)})).sort((a,b)=>a.t-b.t);
 const mph=(a,b)=>milesBetween(a.lat,a.lng,b.lat,b.lng)/Math.max(5000,b.t-a.t)*3600000;
 // One reading that jumps away and straight back is a bad fix, not a ride.
 const clean=rows.filter((p,i)=>!(i&&rows[i+1]&&mph(rows[i-1],p)>maxMph&&mph(p,rows[i+1])>maxMph));
 const lines=[];let miles=0;
 for(const p of clean){
  const line=lines.at(-1),last=line?.at(-1),d=last?milesBetween(last.lat,last.lng,p.lat,p.lng):0;
  if(!last||p.t-last.t>gapMinutes*M||d>gapMiles)lines.push([p]);
  else if(d>.008){line.push(p);miles+=d}else last.t=p.t;
 }
 return {lines:lines.map(l=>l.map(p=>[+p.lng.toFixed(6),+p.lat.toFixed(6),p.t])),miles:+miles.toFixed(2),points:rows.length};
}
// The taps that still stand, in order. An undo takes back the last one of its kind.
function standing(events){
 const kept=[];
 for(const e of [...events].sort((a,b)=>Date.parse(a.captured_at)-Date.parse(b.captured_at))){
  const undo=/^undo_(picked_up|dropoff|delivered)$/.exec(e.event);
  if(undo){const i=kept.findLastIndex(x=>x.event===undo[1]);if(i>=0)kept.splice(i,1)}
  else if(['picked_up','dropoff','delivered'].includes(e.event))kept.push(e);
 }
 return kept;
}
export function stops(offers,events,since){
 const byId=new Map(offers.map(o=>[o.id,o])),groups=new Map();
 for(const e of events)if(byId.has(e.offer_id))groups.set(e.offer_id,[...(groups.get(e.offer_id)||[]),e]);
 return [...groups].flatMap(([id,list])=>{
  const o=byId.get(id),n=Number(o.stack_count)||1;
  return standing(list).filter(e=>ok(e)&&Date.parse(e.captured_at)>=since).map(e=>({id,kind:e.event==='picked_up'?'pickup':'dropoff',lat:+e.lat,lng:+e.lng,at:e.captured_at,
   merchant:(e.stop&&o.merchants?.[e.stop-1])||o.merchant||null,payout:Number(o.final_payout??o.payout)||null,stacked:n>1}));
 }).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
}
// The nearest saved restaurant with this name, within the distance of the trip. Uber's own pin stays the authority.
export function pickupFor(name,offer,merchants){
 const key=norm(name);if(key.length<4||!ok(offer))return null;
 const near=merchants.filter(m=>ok(m)&&(k=>k.length>=4&&(k===key||k.startsWith(key)||key.startsWith(k)))(norm(m.name))).map(m=>({m,d:milesBetween(offer.lat,offer.lng,m.lat,m.lng)})).filter(x=>x.d<=Math.min(4,Number(offer.miles||2)+.5)).sort((a,b)=>a.d-b.d)[0];
 return near?{name,lat:+near.m.lat,lng:+near.m.lng}:null;
}
export function dayMap({offers,events,presence,merchants,since,now=Date.now()}){
 const active=offers.filter(o=>['accepted','arrived','picked_up'].includes(o.state)||(o.state==='observed'&&now-Date.parse(o.captured_at)<90000));
 const {miles,points}=trail([...presence,...events],since);
 return {miles,points,stops:stops(offers,events,since),
  pickups:Object.fromEntries(active.map(o=>[o.id,[...new Set(o.merchants?.length?o.merchants:[o.merchant])].map(n=>pickupFor(n,o,merchants)).filter(Boolean)]))};
}
