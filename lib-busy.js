// How busy each restaurant usually is, hour by hour, from BestTime. It counts visits, not delivery orders, so nothing in
// Radar acts on it: it is saved to test whether it helps predict offers. The restaurants live in the database, because
// this repository is public and the list shows where the rider works.
import {milesBetween} from './lib-dispatch.js';
const URL_='https://besttime.app/api/v1/forecasts';
export const BATCH=4,ANOTHER_PLACE=.4;
// BestTime's day starts at 6 AM, so its last six hours belong to the next date. Out: week[0 Monday .. 6 Sunday][hour 0..23].
export function toWeek(analysis){
 const week=Array.from({length:7},()=>Array(24).fill(null));let filled=0;
 for(const d of Array.isArray(analysis)?analysis:[]){
  const day=d?.day_info?.day_int;if(!Number.isInteger(day)||day<0||day>6||!Array.isArray(d.day_raw)||d.day_raw.length!==24)return null;
  d.day_raw.forEach((v,i)=>{const n=Number(v);if(v==null||!Number.isFinite(n))return;const next=i>=18;week[(day+(next?1:0))%7][(i+6)%24]=Math.max(0,Math.min(100,n));filled++});
 }
 return filled===168?week:null;
}
// One restaurant. `stop` means the next one would fail too, so no more credits should be spent.
export async function lookUp(venue,key,get=fetch){
 let res,body;
 try{
  res=await get(URL_+'?'+new URLSearchParams({api_key_private:key,venue_name:venue.name,venue_address:venue.address}),{method:'POST',signal:AbortSignal.timeout(30000)});
  body=await res.json().catch(()=>null);
 }catch{return {stop:'BestTime did not answer. Try again later.'}}
 if(res.status===401||res.status===403)return {stop:'BestTime refused the key, or it has no credits left.'};
 if(res.status===402)return {stop:'No BestTime credits left.'};
 if(res.status===429||res.status>=500)return {stop:'BestTime is busy. Try again later.'};
 const said=typeof body?.message==='string'?body.message:'';
 if(/credit|api.?key|subscription/i.test(said)&&body?.status!=='OK')return {stop:'BestTime refused the key, or it has no credits left.'};
 const info=body?.venue_info,week=body?.status==='OK'?toWeek(body.analysis):null;
 if(!week)return {row:{status:'failed',note:'No forecast for this place'}};
 const lat=Number(info?.venue_lat),lng=Number(info?.venue_lng??info?.venue_lon),off=milesBetween(venue.lat,venue.lng,info?.venue_lat,info?.venue_lng??info?.venue_lon);
 if(Number.isFinite(off)&&off>ANOTHER_PLACE)return {row:{status:'failed',note:'BestTime found a different branch, '+off.toFixed(1)+' mi away'}};
 return {row:{status:'done',note:null,week,venue_id:String(info?.venue_id||'')||null,found_name:String(info?.venue_name||'').slice(0,120)||null,...Number.isFinite(off)?{found_lat:lat,found_lng:lng}:{}}};
}
// A few at a time, best restaurants first. The phone calls again until nothing is left.
export async function step({key,driver,db,run=true,now=new Date(),get}){
 const q='venue_busyness?driver_id=eq.'+driver,all=await db.select(q+'&order=rank.asc&select=rank,name,address,lat,lng,status');
 const waiting=all.filter(v=>v.status==='waiting');let stopped=null;
 if(run&&key)for(const v of waiting.slice(0,BATCH)){
  const r=await lookUp(v,key,get);if(r.stop){stopped=r.stop;break}
  await db.patch(q+'&rank=eq.'+v.rank,{...r.row,fetched_at:now.toISOString()});v.status=r.row.status;
 }
 const n=s=>all.filter(v=>v.status===s).length;
 return {ready:!!key,total:all.length,done:n('done'),failed:n('failed'),waiting:n('waiting'),stopped};
}
