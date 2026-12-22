import {milesBetween,dispatchZone,remainingBatteryMiles,dispatchBlock} from './lib-dispatch.js';
import {finished,working,periods,idleClock,finalTime,workday,shiftClock} from './lib-shift.js';
import {forecastEarnings} from './lib-forecast.js';
const M=60000,at=o=>Date.parse(o?.captured_at),sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
const dist=(a,b)=>milesBetween(a?.lat,a?.lng,b?.lat,b?.lng);
const names=['Local','Last 45 min','Same time block'];
const valid=o=>Number(o.payout)>0&&Number(o.eta_minutes)>0;
const money=x=>Math.round(x*100)/100;
export function calibration(logs){
 // Brier losses on non-overlapping, prospectively logged five-minute windows.
 const scores=[0,0,0];let n=0,loss=0,until=0;
 for(const l of [...logs].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))){
  const t=Date.parse(l.created_at),e=l.evidence;
  if(!l.outcome_evaluated_at||t<until||e?.version!=='matrix-3'||e.models?.length!==3||e.next5Probability==null||l.outcome_qualified_offer==null)continue;
  const y=Number(l.outcome_qualified_offer);
  e.models.forEach((m,i)=>scores[i]+=(m.p5-y)**2);
  loss+=(e.next5Probability-y)**2;n++;until=t+5*M;
 }
 const raw=scores.map(x=>Math.exp(-2*x/Math.sqrt(n+1)));
 return {n,brier:n?loss/n:null,weights:raw.map(x=>x/sum(raw,v=>v)),scores:scores.map(x=>n?x/n:null)};
}
export function exposureData({offers,events,pings,shifts,now}){
 const windows=offers.flatMap(o=>periods(events.filter(e=>e.offer_id===o.id),now));
 const spans=[];
 for(let i=1;i<pings.length;i++){
  const a=pings[i-1],b=pings[i],x=at(a),y=at(b);
  if(y<=x||y-x>150000||dist(a,b)>.5||!shifts.some(s=>Date.parse(s.started_at)<=x&&(!s.ended_at||Date.parse(s.ended_at)>=y)))continue;
  let parts=[[x,y]];
  for(const w of windows)parts=parts.flatMap(([l,r])=>w.a>=r||w.b<=l?[[l,r]]:[[l,w.a],[w.b,r]].filter(([u,v])=>u<v));
  for(const [l,r] of parts)spans.push({l,r,a,b,block:dispatchBlock(l)});
 }
 const arrivals=offers.filter(o=>valid(o)&&o.offer_kind!=='addon'&&!windows.some(w=>at(o)>=w.a&&at(o)<w.b));
 const sample=(point,after=0,block=null)=>{
  const segments=spans.filter(s=>s.r>after&&(!block||block===s.block)&&(!point||dist(s.a,point)<.5&&dist(s.b,point)<.5));
  const minutes=sum(segments,s=>s.r-Math.max(s.l,after))/M;
  const rows=arrivals.filter(o=>at(o)>=after&&(!point||dist(o,point)<.5)&&segments.some(s=>at(o)>=s.l&&at(o)<=s.r));
  return {minutes,count:rows.length,rows};
 };
 return {sample,spans,arrivals};
}
export function evaluateWindow(log,data,now){
 const a=Date.parse(log.created_at),b=a+5*M,origin={lat:log.origin_lat,lng:log.origin_lng};
 if(now<b||log.outcome_evaluated_at||log.evidence?.version!=='matrix-3'||log.evidence?.next5Probability==null)return;
 const hit=data.arrivals.find(o=>at(o)>a&&at(o)<=b&&dist(o,origin)<.5);
 let covered=a;
 for(const s of data.spans){
  if(s.l<=covered&&s.r>covered&&dist(s.a,origin)<.5&&dist(s.b,origin)<.5)covered=s.r;
 }
 if(covered<(hit?at(hit):b))return;
 return {outcome_evaluated_at:new Date(now).toISOString(),outcome_offer_id:hit?.id??null,
  outcome_qualified_offer:!!hit,outcome_offer_minutes:hit?(at(hit)-a)/M:null,
  outcome_offer_payout:hit?Number(hit.payout):null,calibration_error:Number(!!hit)-log.evidence.next5Probability};
}
// The decision model's own estimator. matrix() calls it at the rider's position; the operations
// terminal calls the same function at each cell centre, so the map never shows a second formula.
export function estimator({data,learning,now,block}){
 return point=>{
  const local=data.sample(point),recent=data.sample(point,now-45*M),same=data.sample(point,0,block);
  const models=[local,recent,same].map(({minutes,count},i)=>{
   // Gamma(1,60 minutes) prior, Gamma-Poisson posterior predictive survival.
   const shape=count+1,beta=minutes+60;
   return {name:names[i],minutes,count,perHour:60*shape/beta,p5:1-(beta/(beta+5))**shape,weight:learning.weights[i],brier:learning.scores[i]};
  });
  const lambda=models.reduce((v,m)=>v+m.weight*m.perHour,0);
  const avg=local.count?sum(local.rows,o=>+o.payout)/local.count:null;
  const eta=local.count?sum(local.rows,o=>+o.eta_minutes)/local.count:null;
  return {minutes:local.minutes,count:local.count,lambda,wait:60/lambda,avg,eta,
   p5:sum(models,m=>m.weight*m.p5),rate:avg?60*avg/(60/lambda+eta):null,models};
 };
}
export function matrix(input,data=exposureData(input)){
 const {offers,events,pings,shifts,settings={},logs=[],heatmaps=[],now,fix}=input;
 const policy=settings.dispatch_policy||{},clock=shiftClock(now,policy.stopTime),h=clock.remainingMinutes;
 const shift=shifts.find(s=>!s.ended_at),start=Date.parse(shift?.started_at);
 const orders=offers.filter(o=>at(o)>=start),idle=idleClock(shift?.started_at,orders,events,now);
 const pos=fix?.lat!=null?{...fix,captured_at:new Date(now).toISOString()}:pings.at(-1);
 const fresh=!!shift&&at(pos)>=start&&now-at(pos)<150000&&now>=at(pos)&&dist(pos,pos)===0;
 const day=workday(now),goal=Number(policy.dailyGoal)||200;
 const todayEarned=money(sum(offers.filter(o=>finished(o)&&workday(finalTime(o,events))===day),o=>Number(o.final_payout??o.payout??0)));
 const remaining=money(Math.max(0,goal-todayEarned)),learning=calibration(logs);
 const block=dispatchBlock(now),pooled=data.sample(null),baseline=data.sample(null,0,block);
 const speed=Number(settings['speed_'+settings.active_speed_level+'_mph'])||12;
 const travel=d=>Math.ceil(60*d*1.25/Math.max(3,speed));
 const estimate=estimator({data,learning,now,block});
 const current=fresh?estimate(pos):null;
 const reliable=m=>m?.minutes>=30&&m.count>=3;
 const range=remainingBatteryMiles(policy,offers),horizon=Math.min(h,60);
 const candidates=[];
 if(fresh&&!idle.busy)for(const o of [...data.arrivals].reverse()){
  const d=dist(pos,o);
  if(d>1.5||d<.5||candidates.some(c=>dist(c,o)<.35))continue;
  const m=estimate(o),trip=travel(d);
  if(!reliable(m)||trip>=horizon||(range!=null&&range<d*1.25+1))continue;
  candidates.push({lat:o.lat,lng:o.lng,zone:dispatchZone(o.lat,o.lng),distance:d,travel:trip,rate:m.rate,minutes:m.minutes,count:m.count,
   advantage:reliable(current)?money((m.rate*(horizon-trip)-current.rate*horizon)/60):null});
  if(candidates.length===10)break;
 }
 candidates.sort((a,b)=>b.advantage-a.advantage);
 const best=candidates[0],move=best?.advantage>0&&idle.minutes>=10;
 const heat=heatmaps.find(l=>now-Date.parse(l.created_at)<15*M&&Date.parse(l.created_at)>=start&&dist(pos,{lat:l.origin_lat,lng:l.origin_lng})<.6);
 const pin=heat?.evidence?.matches?.filter(p=>p.red&&dist(pos,p)<=1&&dist(pos,p)>.15).sort((a,b)=>dist(pos,a)-dist(pos,b))[0];
 let action='WAIT',reason='Stay available. No measured gain from moving.',target=null;
 if(!shift){action='OFFLINE';reason='Start a shift to resume location guidance.'}
 else if(idle.busy){action='ON_DELIVERY';reason='Finish the current delivery before repositioning.'}
 else if(!h){action='STOP_TIME';reason='Planned stop reached. Update your stop time to continue.'}
 else if(!fresh){action='GPS_STALE';reason='Open Radar and refresh your location.'}
 else if(range!=null&&range<=1){action='CHARGE';reason='Estimated remaining range is at reserve.'}
 else if(move){action='REPOSITION';target=best;reason='Estimated +$'+best.advantage.toFixed(2)+' over '+horizon+' min including '+best.travel+' min travel.'}
 else if(!reliable(current)&&!heat){action='SCAN_HEATMAP';reason='Too little local data. Tap to scan the Uber map.'}
 else if(!reliable(current)&&pin&&idle.minutes>=10&&travel(dist(pos,pin))<h&&(range==null||range>1+dist(pos,pin)*1.25)){
  action='EXPLORE';target={...pin,distance:dist(pos,pin),zone:pin.name};reason='Nearby red pin in your screenshot. Demand unverified.';
 }else if(!reliable(current)){reason='Map received. No verified benefit from moving.'}
 else if(idle.minutes>=10){action='REVIEW_POSITION';reason='No better measured area. Check Uber availability and scan the map.'}
 const sample=pooled.rows.map(o=>{
  if(!finished(o))return o;
  const w=periods(events.filter(e=>e.offer_id===o.id),now)[0];
  return w?{...o,eta_minutes:Math.max(1,(w.b-w.a)/M)}:o;
 });
 const completed=sample.filter(finished),completion=(completed.length+1)/(sample.length+2);
 const forecastInput={orders:sample,earned:todayEarned,target:goal,minutes:h,
  model:{verifiedAvailableMinutes:pooled.minutes,pooled:{rate:(pooled.count+1)/(pooled.minutes+60)*completion}}};
 const forecast=forecastEarnings(forecastInput);
 const evidence={version:'matrix-3',minuteKey:Math.floor(now/M),...clock,goal,todayEarned,remaining,requiredRate:h?remaining*60/h:null,
  forecast,learning,current,models:current?.models||[],candidates,target,idleMinutes:idle.minutes,gpsFresh:fresh,
  next5Probability:!idle.busy&&reliable(current)&&h>=5?current.p5:null,block,blockSamples:baseline.count,range,
  heatmap:heat?{capturedAt:heat.created_at,matches:heat.evidence.matches||[]}:null,exposureMinutes:pooled.minutes,
  coverage:'Captured offers in verified available intervals. No Uber queue access.'};
 return {action,reason,evidence,pos:fresh?pos:null,travel,forecastInput};
}
