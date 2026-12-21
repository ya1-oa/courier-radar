import {select,insert,patch} from './api/_shared.js';
const minute=60000, active=o=>['accepted','arrived','picked_up'].includes(o.state), done=o=>['delivered','completed'].includes(o.state), time=x=>Date.parse(x), near=(a,b,r=.5)=>a?.lat!=null&&a?.lng!=null&&b?.lat!=null&&b?.lng!=null&&Math.hypot((a.lat-b.lat)*69,(a.lng-b.lng)*57)<=r;
export async function evaluate(driver,now=Date.now()){
 const f='driver_id=eq.'+driver, since=new Date(now-86400000).toISOString();
 const [shifts,offers,events,pings,settings,logs]=await Promise.all([
 select('shifts?'+f+'&ended_at=is.null&order=started_at.desc&limit=1'),
 select('offers?'+f+'&captured_at=gte.'+since+'&order=captured_at.asc&limit=1000'),
 select('offer_events?'+f+'&captured_at=gte.'+since+'&order=captured_at.asc&limit=3000'),
 select('presence?'+f+'&captured_at=gte.'+since+'&order=captured_at.asc&limit=5000'),
 select('driver_settings?'+f+'&limit=1'),
 select('recommendation_logs?'+f+'&context=eq.minute_model&order=created_at.desc&limit=180')]);
 if(!shifts.length)return {status:'OFFLINE'};
 const start=time(shifts[0].started_at), rows=offers.filter(o=>time(o.captured_at)>=start), busy=rows.some(active), pos=pings.at(-1), fresh=pos&&now-time(pos.captured_at)<5*minute;
 const windows=rows.flatMap(o=>{let a=null,w=[];for(const e of events.filter(e=>e.offer_id===o.id)){const t=time(e.captured_at);if(['accepted','undo_delivered'].includes(e.event)&&a===null)a=t;if(['delivered','cancelled','undo_accepted'].includes(e.event)&&a!==null){w.push([a,t]);a=null}}if(a!==null)w.push([a,now]);return w});
 const available=(a,b)=>!windows.some(([x,y])=>x<b&&y>a);
 const exposure=(point)=>{let mins=0,segments=[];for(let i=1;i<pings.length;i++){const a=pings[i-1],b=pings[i],x=time(a.captured_at),y=time(b.captured_at);if(x>=start&&y>x&&y-x<=5*minute&&near(a,point)&&near(b,point)&&available(x,y)){mins+=(y-x)/minute;segments.push([x,y])}}const samples=rows.filter(o=>near(o,point)&&segments.some(([x,y])=>time(o.captured_at)>=x&&time(o.captured_at)<=y)&&Number(o.payout)>0&&Number(o.eta_minutes)>0);const lambda=(samples.length+1)/(mins/60+1),avg=samples.length?samples.reduce((s,o)=>s+Number(o.payout),0)/samples.length:null,eta=samples.length?samples.reduce((s,o)=>s+Number(o.eta_minutes),0)/samples.length:null;return {minutes:mins,count:samples.length,lambda,wait:60/lambda,p5:1-Math.exp(-lambda/12),avg,eta,rate:avg===null?null:60*avg/(60/lambda+eta)}};
 const current=exposure(pos), earned=rows.filter(done).reduce((s,o)=>s+Number(o.final_payout??o.payout),0), last=Math.max(start,...events.filter(e=>['delivered','cancelled'].includes(e.event)&&rows.some(o=>o.id===e.offer_id&&done(o))).map(e=>time(e.captured_at))),idle=busy?0:(now-last)/minute;
 const candidates=[];if(fresh)for(const o of rows){if(!near(o,pos,1)||near(o,pos,.15)||candidates.some(c=>near(c,o,.15)))continue;const m=exposure(o);if(m.minutes>=15&&m.count>=2){const distance=Math.hypot((o.lat-pos.lat)*69,(o.lng-pos.lng)*57),travel=distance*6+1;candidates.push({...m,lat:o.lat,lng:o.lng,distance,travel,value:m.rate*(60-travel)/60})}}
 candidates.sort((a,b)=>b.value-a.value);const best=candidates[0],move=!busy&&fresh&&idle>=10&&best&&current.rate!=null&&best.value>current.rate;
 const action=busy?'ON_DELIVERY':!fresh?'GPS_STALE':move?'REPOSITION':idle>=10?'REVIEW_POSITION':'WAIT';
 const evidence={version:'matrix-1',current,candidates:candidates.slice(0,8),earned,elapsedMinutes:(now-start)/minute,idleMinutes:idle,next5Probability:current.p5,gpsFresh:!!fresh,stopTime:settings[0]?.dispatch_policy?.stopTime??null,coverage:'captured offers only; no Uber queue access'};
 // Evaluate only observed, available five-minute windows at the forecast origin.
 for(const l of logs.filter(l=>!l.outcome_evaluated_at&&now-time(l.created_at)>=5*minute)){const a=time(l.created_at),b=a+5*minute;if(!available(a,b)||l.action!=='WAIT'&&l.action!=='REVIEW_POSITION')continue;const pp=pings.filter(p=>time(p.captured_at)>=a&&time(p.captured_at)<=b&&near(p,{lat:l.origin_lat,lng:l.origin_lng}));if(pp.length<2||time(pp.at(-1).captured_at)-time(pp[0].captured_at)<3*minute)continue;const o=rows.find(o=>time(o.captured_at)>=a&&time(o.captured_at)<=b&&near(o,{lat:l.origin_lat,lng:l.origin_lng}));await patch('recommendation_logs?id=eq.'+l.id,{outcome_evaluated_at:new Date(now).toISOString(),outcome_offer_id:o?.id??null,outcome_offer_minutes:o?(time(o.captured_at)-a)/minute:null,outcome_offer_payout:o?Number(o.payout):null,calibration_error:(o?1:0)-Number(l.evidence.next5Probability)});}
 const reason=busy?'Delivery in progress':!fresh?'Location evidence stale':move?'Measured alternative exceeds current expected cycle earnings':idle>=10?'Idle: no measured superior position; review local evidence':'Remain available';
 if(!logs[0]||Math.floor(time(logs[0].created_at)/minute)!==Math.floor(now/minute))await insert('recommendation_logs',{driver_id:driver,context:'minute_model',action,reason,origin_lat:pos?.lat??null,origin_lng:pos?.lng??null,target_lat:move?best.lat:null,target_lng:move?best.lng:null,idle_minutes:idle,evidence});
 return {action,reason,evidence,history:logs.slice(0,60)};
}
