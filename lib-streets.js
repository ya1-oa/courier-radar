// Street corners near the rider, kept in the database so a drop-off is on the map before the verdict, not a minute after.
// Built once from the US Census street map, a few small squares at a time.
import {usualArea} from './lib-bar.js';
const suffix={dr:'drive',blvd:'boulevard',st:'street',ln:'lane',ave:'avenue',av:'avenue',rd:'road',pl:'place',ct:'court',pkwy:'parkway',hwy:'highway',ter:'terrace',cir:'circle'};
export function streetKey(name){
 const w=String(name||'').normalize('NFKD').replace(/[\u0300-\u036f.'’]/g,'').trim().replace(/^([NSEW])(?=[A-Z][a-z])/,'$1 ').toLowerCase().replace(/([a-z0-9])-(?=[a-z0-9])/g,'$1 ').split(/[^a-z0-9]+/).filter(Boolean);
 if(w.length>1&&/^(n|s|e|w|north|south|east|west)$/.test(w[0]))w.shift();
 if(w.length)w[w.length-1]=suffix[w.at(-1)]||w.at(-1);
 return w.join('');
}
export const pairOf=text=>{const p=String(text||'').split(/\s*&\s*/).map(streetKey);return p.length===2&&p.every(x=>x.length>2)&&p[0]!==p[1]?p.sort():null};
// Corners among the streets given, inside the box: a point that two streets with different names share.
export function corners(features,[west,south,east,north]){
 const names=new Map(),out=[];
 for(const f of features||[]){
  const k=streetKey(f.attributes?.NAME);if(k.length<3)continue;
  for(const path of f.geometry?.paths||[])for(const [x,y] of path){if(x<west||x>=east||y<south||y>=north)continue;const id=x.toFixed(5)+','+y.toFixed(5);if(!names.has(id))names.set(id,new Set());names.get(id).add(k)}
 }
 for(const [id,set] of names){if(set.size<2)continue;const [lng,lat]=id.split(',').map(Number),l=[...set].sort();for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++)out.push({a:l[i],b:l[j],lat,lng})}
 return out;
}
const MAP='https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer/',EACH=2;
export const SIDE={lat:.025,lng:.03},SPAN=3;
// Squares around the usual area, nearest first: about six miles each way.
export function squares(home){
 const y=Math.floor(home.lat/SIDE.lat),x=Math.floor(home.lng/SIDE.lng),out=[];
 for(let i=-SPAN;i<=SPAN;i++)for(let j=-SPAN;j<=SPAN;j++)out.push({id:(y+i)+','+(x+j),far:i*i+j*j,box:[(x+j)*SIDE.lng,(y+i)*SIDE.lat,(x+j+1)*SIDE.lng,(y+i+1)*SIDE.lat].map(v=>+v.toFixed(4))});
 return out.sort((a,b)=>a.far-b.far);
}
export async function buildNext({driver,db,get=fetch}){
 const offers=await db.select('offers?driver_id=eq.'+driver+'&lat=not.is.null&order=captured_at.desc&limit=300&select=lat,lng'),home=usualArea(offers);
 if(!home)return {ready:false,left:0};
 const have=new Set((await db.select('street_squares?driver_id=eq.'+driver+'&select=square&limit=500')).map(r=>r.square)),todo=squares(home).filter(s=>!have.has(s.id));
 if(!todo.length)return {ready:true,left:0};
 let added=0,done=0;
 for(const s of todo.slice(0,EACH)){
  // Main, secondary and local roads. All three must answer, or the square is tried again.
  const parts=await Promise.all([2,6,8].map(async layer=>{
   const q=new URLSearchParams({where:'1=1',geometry:s.box.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',outSR:'4326',spatialRel:'esriSpatialRelIntersects',outFields:'NAME',returnGeometry:'true',geometryPrecision:'6',f:'json'});
   const res=await get(MAP+layer+'/query?'+q,{signal:AbortSignal.timeout(20000)}),body=res.ok?await res.json():null;
   return Array.isArray(body?.features)&&!body.exceededTransferLimit?body.features:null;
  }).map(p=>p.catch(()=>null)));
  if(parts.some(p=>!p))break;
  const rows=corners(parts.flat(),s.box).map(r=>({driver_id:driver,...r}));
  for(let i=0;i<rows.length;i+=500)await db.upsert('street_corners',rows.slice(i,i+500),'driver_id,a,b,lat,lng');
  await db.upsert('street_squares',{driver_id:driver,square:s.id,corners:rows.length},'driver_id,square');added+=rows.length;done++;
 }
 return {ready:true,left:todo.length-done,added,...done?{}:{wait:true}};
}
