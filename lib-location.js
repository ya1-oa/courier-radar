import {milesBetween,dispatchZone} from './lib-dispatch.js';
import {marketCellFor} from './lib-network.js';
import {select,patch} from './api/_shared.js';
import {pairOf} from './lib-streets.js';
const norm=x=>String(x||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g,'').replace(/[^a-z0-9]/g,'');
const distance=(a,b)=>milesBetween(a?.lat,a?.lng,b?.lat,b?.lng);
export function matchHeat(text,redLabels,merchants,gps){
 const raw=norm(text),red=redLabels.map(norm);
 const found=new Map();
 for(const m of merchants){
  const name=norm(m.name);
  if(name.length<5||!raw.includes(name)||distance(gps,m)>2)continue;
  const p={name:m.name,lat:+m.lat,lng:+m.lng,red:red.some(x=>x.includes(name))};
  if(!found.has(name))found.set(name,p);
  else if(distance(found.get(name),p)>.04)found.set(name,null);
 }
 return [...found.values()].filter(Boolean).sort((a,b)=>Number(b.red)-Number(a.red)).slice(0,12);
}
export async function heatMatches(text,labels,gps){
 if(gps.lat==null)return [];
 const where='restaurant_merchants?active=eq.true&lat=gte.'+(gps.lat-.04)+'&lat=lte.'+(gps.lat+.04)+'&lng=gte.'+(gps.lng-.06)+'&lng=lte.'+(gps.lng+.06);
 const merchants=await select(where+'&order=id.asc&select=name,lat,lng&limit=1000');
 return matchHeat(text,labels,merchants,gps);
}
const suffix={dr:'Drive',blvd:'Boulevard',st:'Street',ln:'Lane',ave:'Avenue',rd:'Road',pl:'Place',ct:'Court',pkwy:'Parkway',hwy:'Highway',ter:'Terrace'};
function road(s){
 s=s.replace(/^([NSEW])(?=[A-Z][a-z])/,'$1 ').replace(/[.']/g,'').trim();
 if(!/^[\p{L}0-9 -]{3,52}$/u.test(s)||/^\d+\s/.test(s))return null;
 const dir=s.match(/^([NSEW])\s+/i);
 s=s.replace(/^(?:N|S|E|W)\s+/i,'').replace(/\b([a-z]+)$/i,t=>suffix[t.toLowerCase()]||t).normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 if(!/\s(Drive|Street|Boulevard|Lane|Avenue|Road|Place|Court|Parkway|Highway|Way|Terrace)$/i.test(s))return null;
 const d=dir?({N:'North',S:'South',E:'East',W:'West'})[dir[1].toUpperCase()]:'North|East|South|West';
 return '^(('+d+') )?'+s.replace(/n/ig,'[nñ]')+'$';
}
// Undo what the screen reader gets wrong, and anything printed before the address.
export function crossing(text){
 return String(text||'').replace(/^.*\)\s*/,'').split(',')[0].replace(/\bBlva\b/g,'Blvd').replace(/\bPI\b/g,'Pl').replace(/\bll(?=th\b)/g,'11').replace(/\bCalifornia State Route 187\b/i,'Venice Blvd').trim();
}
export async function locate(text,gps,orders=[],miles,wait=2500,driver=null,addOn=false){
 if(!text||gps?.lat==null)return null;
 const here=crossing(text),same=o=>norm(o.dropoff_text)===norm(text)||(here.includes('&')&&norm(crossing(o.dropoff_text))===norm(here));
 // An add-on prints only the miles it adds, so they say nothing about how far away it ends.
 const reach=addOn?8:Math.min(20,Math.max(2,Number(miles||0)*1.6+1)),close=p=>distance(gps,p)<reach;
 const known=orders.find(o=>same(o)&&o.dropoff_lat!=null&&o.dropoff_lng!=null);
 if(known){
  const p={lat:+known.dropoff_lat,lng:+known.dropoff_lng,source:'prior_match'};
  if(close(p))return p;
 }
 // The corners kept in the database answer at once. Two far-apart corners with the same names are left alone.
 const names=driver&&pairOf(here);
 if(names)try{
  const rows=(await select('street_corners?driver_id=eq.'+driver+'&a=eq.'+encodeURIComponent(names[0])+'&b=eq.'+encodeURIComponent(names[1])+'&select=lat,lng&limit=40')).filter(close);
  if(rows.length&&rows.every(p=>distance(rows[0],p)<.1))return {lat:+rows[0].lat,lng:+rows[0].lng,source:'osm_intersection'};
 }catch(e){console.error('Corner lookup failed',e.message)}
 // Query public crossing street names only, using a coarse search area. Never send the screenshot or a house number.
 const pair=here.split(/\s*&\s*/).map(road);
 if(pair.length!==2||!pair.every(Boolean))return null;
 const y=Number(gps.lat.toFixed(1)),x=Number(gps.lng.toFixed(1)),r=.05+reach/69,box=[y-r,x-r*1.2,y+r,x+r*1.2].map(v=>v.toFixed(3)).join(',');
 const query='[out:json][timeout:'+Math.ceil(wait/1000)+'];way[highway][name~"'+pair[0]+'"]('+box+')->.a;way[highway][name~"'+pair[1]+'"]('+box+')->.b;node(w.a)(w.b);out 10;';
 try{
  const response=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',headers:{'user-agent':'CourierRadar/1.0','content-type':'application/x-www-form-urlencoded'},body:'data='+encodeURIComponent(query),signal:AbortSignal.timeout(wait)});
  if(!response.ok){console.error('Street lookup refused',response.status);return null}
  const r=await response.json();
  if(r.remark){console.error('Street lookup incomplete',String(r.remark).slice(0,120));return null}
  const points=(r.elements||[]).map(n=>({lat:n.lat,lng:n.lon,source:'osm_intersection'})).filter(close);
  if(points.length&&points.every(p=>distance(points[0],p)<.05))return points[0];
 }catch(e){console.error('Street lookup failed',e.name)}
 return null;
}
export function destinationFields(text,p,vehicle){
 return {dropoff_text:text,...p?{dropoff_lat:p.lat,dropoff_lng:p.lng,dropoff_zone:dispatchZone(p.lat,p.lng),dropoff_market_cell:marketCellFor(p.lat,p.lng,vehicle),destination_source:p.source}:{}};
}

// The lookup has 2.5 seconds while an offer is on screen. Any it missed today is tried again, one a minute.
export async function locateMissed(driver,now=Date.now()){
 const f='offers?driver_id=eq.'+driver,since=new Date(now-18*3600000).toISOString();
 const missed=(await select(f+'&captured_at=gte.'+since+'&dropoff_lat=is.null&lat=not.is.null&state=in.(observed,accepted,arrived,picked_up,delivered)&order=captured_at.desc&limit=12&select=id,state,lat,lng,miles,vehicle,offer_kind,dropoff_text')).filter(o=>crossing(o.dropoff_text).includes('&'));
 if(!missed.length)return null;
 const o=missed.find(o=>['accepted','arrived','picked_up'].includes(o.state))||missed[Math.floor(now/60000)%missed.length];
 const known=await select(f+'&destination_source=in.(osm_intersection,prior_match)&order=captured_at.desc&limit=300&select=dropoff_text,dropoff_lat,dropoff_lng');
 const p=await locate(o.dropoff_text,{lat:+o.lat,lng:+o.lng},known,o.miles,9000,driver,o.offer_kind==='addon');if(!p)return false;
 await patch('offers?id=eq.'+o.id+'&driver_id=eq.'+driver+'&dropoff_lat=is.null',destinationFields(o.dropoff_text,p,o.vehicle));
 return true;
}
