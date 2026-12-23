// Where to wait next when a spot has gone quiet. This is a search plan, not a prediction: on the recorded history no spot
// reliably beat another, so instead of sitting on one, the rider works through the dense restaurant clusters nearby and
// each stop adds evidence. Clusters come from the saved OpenStreetMap restaurants.
import {milesBetween} from './lib-dispatch.js';
const M=60000,far=(a,b)=>milesBetween(+a.lat,+a.lng,+b.lat,+b.lng);
export const QUIET=12,SAT=10,DENSE=20,REACH=2.5,CLUSTER=.4,APART=.5,RECENT=45,TRUST_HOURS=2;
const food=m=>m.lat!=null&&m.lng!=null&&m.active!==false&&(!m.amenity||/^(restaurant|fast_food|cafe|food_court)$/.test(m.amenity));
export function clusters(merchants,pos,reach=REACH){
 const all=merchants.filter(food),near=all.filter(m=>far(m,pos)<=reach);
 const ranked=near.map(m=>({lat:+m.lat,lng:+m.lng,zone:m.name,restaurants:all.filter(x=>far(x,m)<CLUSTER).length})).filter(c=>c.restaurants>=DENSE).sort((a,b)=>b.restaurants-a.restaurants),out=[];
 for(const c of ranked)if(!out.some(o=>far(o,c)<APART))out.push(c);
 return out;
}
// Minutes the rider has been at this spot without leaving it, from saved GPS.
export function satFor(pings,pos,now){
 let since=now;for(const p of [...pings].sort((a,b)=>Date.parse(b.captured_at)-Date.parse(a.captured_at))){if(p.lat==null||p.lng==null)continue;if(far(p,pos)>.25)break;since=Date.parse(p.captured_at)}
 return (now-since)/M;
}
export function nextStop({pos,pings=[],merchants=[],idleMinutes,data,now,travel,remaining=60,range=null}){
 if(!merchants.length||!pos)return null;
 const here=merchants.filter(m=>food(m)&&far(m,pos)<CLUSTER).length,empty=here<DENSE/2,sat=satFor(pings,pos,now);
 if(!empty&&!(idleMinutes>=QUIET&&sat>=SAT))return null;
 const pooled=data.sample(null),base=(pooled.count+1)/(pooled.minutes+60);
 const visited=c=>pings.some(p=>p.lat!=null&&p.lng!=null&&now-Date.parse(p.captured_at)<RECENT*M&&far(p,c)<.25);
 const options=clusters(merchants,pos).map(c=>{
  const distance=far(c,pos),trip=travel(distance),s=data.sample(c);
  return {...c,distance,travel:trip,count:s.count,minutes:s.minutes,score:(s.count+TRUST_HOURS*60*base)/(s.minutes+TRUST_HOURS*60)*(60-trip)};
 }).filter(c=>c.distance>.35&&c.travel<Math.min(20,remaining)&&!(range!=null&&range<c.distance*1.25+1)&&!visited(c)).sort((a,b)=>b.score-a.score);
 const best=options[0];if(!best)return null;
 const why=empty?'Few restaurants around here.':'Quiet for '+Math.round(idleMinutes)+' min here.';
 return {action:'TRY',target:{...best,gain:null,strong:false},
  reason:why+' '+best.restaurants+' restaurants sit within 0.4 mi of this stop, '+best.travel+' min away. '+(best.minutes>=1?'So far '+best.count+(best.count===1?' offer':' offers')+' in '+Math.round(best.minutes)+' idle min there.':'You have not waited there yet.')+' A test, not a sure thing.'};
}
