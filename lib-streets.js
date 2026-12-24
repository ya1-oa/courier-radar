// Street corners near the rider, kept in the database so a drop-off is on the map before the verdict, not a minute after.
// Built once from OpenStreetMap, one small square at a time.
import {usualArea} from './lib-bar.js';
const suffix={dr:'drive',blvd:'boulevard',st:'street',ln:'lane',ave:'avenue',av:'avenue',rd:'road',pl:'place',ct:'court',pkwy:'parkway',hwy:'highway',ter:'terrace',cir:'circle'};
export function streetKey(name){
 const w=String(name||'').normalize('NFKD').replace(/[\u0300-\u036f.'’]/g,'').toLowerCase().replace(/([a-z0-9])-(?=[a-z0-9])/g,'$1 ').split(/[^a-z0-9]+/).filter(Boolean);
 if(w.length>1&&/^(n|s|e|w|north|south|east|west)$/.test(w[0]))w.shift();
 if(w.length)w[w.length-1]=suffix[w.at(-1)]||w.at(-1);
 return w.join('');
}
export const pairOf=text=>{const p=String(text||'').split(/\s*&\s*/).map(streetKey);return p.length===2&&p.every(x=>x.length>2)&&p[0]!==p[1]?p.sort():null};
// Corners in one answer from the map: a point that two streets with different names share.
export function corners(elements){
 const at=new Map(),names=new Map();
 for(const e of elements||[])if(e.type==='node')at.set(e.id,e);
 for(const e of elements||[])if(e.type==='way'&&e.tags?.name)for(const n of e.nodes||[]){const k=streetKey(e.tags.name);if(k.length<3)continue;if(!names.has(n))names.set(n,new Set());names.get(n).add(k)}
 const out=new Map();
 for(const [n,set] of names){const p=at.get(n);if(!p||set.size<2)continue;const l=[...set].sort();for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++){const r={a:l[i],b:l[j],lat:+p.lat.toFixed(5),lng:+p.lon.toFixed(5)};out.set([r.a,r.b,r.lat,r.lng].join(),r)}}
 return [...out.values()];
}
export const SIDE={lat:.025,lng:.03},SPAN=3;
// Squares around the usual area, nearest first: about six miles each way.
export function squares(home){
 const y=Math.floor(home.lat/SIDE.lat),x=Math.floor(home.lng/SIDE.lng),out=[];
 for(let i=-SPAN;i<=SPAN;i++)for(let j=-SPAN;j<=SPAN;j++)out.push({id:(y+i)+','+(x+j),far:i*i+j*j,box:[(y+i)*SIDE.lat,(x+j)*SIDE.lng,(y+i+1)*SIDE.lat,(x+j+1)*SIDE.lng].map(v=>v.toFixed(4)).join(',')});
 return out.sort((a,b)=>a.far-b.far);
}
export async function buildNext({driver,db,get=fetch}){
 const offers=await db.select('offers?driver_id=eq.'+driver+'&lat=not.is.null&order=captured_at.desc&limit=300&select=lat,lng'),home=usualArea(offers);
 if(!home)return {ready:false,left:0};
 const have=new Set((await db.select('street_squares?driver_id=eq.'+driver+'&select=square&limit=500')).map(r=>r.square)),todo=squares(home).filter(s=>!have.has(s.id));
 if(!todo.length)return {ready:true,left:0};
 const s=todo[0],q='[out:json][timeout:25];way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"][name]('+s.box+')->.w;.w out body;node(w.w)('+s.box+');out skel;';
 const res=await get('https://overpass-api.de/api/interpreter',{method:'POST',headers:{'user-agent':'CourierRadar/1.0','content-type':'application/x-www-form-urlencoded'},body:'data='+encodeURIComponent(q),signal:AbortSignal.timeout(30000)});
 if(!res.ok)return {ready:true,left:todo.length,wait:true};
 const body=await res.json();if(body.remark)return {ready:true,left:todo.length,wait:true};
 const rows=corners(body.elements).map(r=>({driver_id:driver,...r}));
 for(let i=0;i<rows.length;i+=500)await db.upsert('street_corners',rows.slice(i,i+500),'driver_id,a,b,lat,lng');
 await db.upsert('street_squares',{driver_id:driver,square:s.id,corners:rows.length},'driver_id,square');
 return {ready:true,left:todo.length-1,added:rows.length};
}
