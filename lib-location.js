import {milesBetween,dispatchZone} from './lib-dispatch.js';
import {marketCellFor} from './lib-network.js';
import {select} from './api/_shared.js';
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
export async function locate(text,gps,orders=[],miles){
 if(!text||gps?.lat==null)return null;
 const close=p=>distance(gps,p)<Math.min(20,Math.max(2,Number(miles||0)*1.6+1));
 const known=orders.find(o=>norm(o.dropoff_text)===norm(text)&&o.dropoff_lat!=null&&o.dropoff_lng!=null);
 if(known){
  const p={lat:+known.dropoff_lat,lng:+known.dropoff_lng,source:'prior_match'};
  if(close(p))return p;
 }
 // Query public crossing street names only, using a coarse search area. Never send the screenshot or a house number.
 const pair=text.split(',')[0].split(/\s*&\s*/).map(road);
 if(pair.length!==2||!pair.every(Boolean))return null;
 const y=Number(gps.lat.toFixed(1)),x=Number(gps.lng.toFixed(1)),box=[y-.25,x-.30,y+.25,x+.30].join(',');
 const query='[out:json][timeout:4];way[highway][name~"'+pair[0]+'",i]('+box+')->.a;way[highway][name~"'+pair[1]+'",i]('+box+')->.b;node(w.a)(w.b);out 10;';
 try{
  const response=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',headers:{'user-agent':'CourierRadar/1.0','content-type':'application/x-www-form-urlencoded'},body:'data='+encodeURIComponent(query),signal:AbortSignal.timeout(2500)});
  if(!response.ok)return null;
  const r=await response.json();
  if(r.remark)return null;
  const points=(r.elements||[]).map(n=>({lat:n.lat,lng:n.lon,source:'osm_intersection'})).filter(close);
  if(points.length&&points.every(p=>distance(points[0],p)<.05))return points[0];
 }catch{}
 return null;
}
export function destinationFields(text,p,vehicle){
 return {dropoff_text:text,...p?{dropoff_lat:p.lat,dropoff_lng:p.lng,dropoff_zone:dispatchZone(p.lat,p.lng),dropoff_market_cell:marketCellFor(p.lat,p.lng,vehicle),destination_source:p.source}:{}};
}
