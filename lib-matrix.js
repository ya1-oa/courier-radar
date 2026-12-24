import {idleTime} from './lib-exposure.js';
import {milesBetween,dispatchZone,remainingBatteryMiles,dispatchBlock} from './lib-dispatch.js';
import {finished,working,periods,idleClock,finalTime,workday,shiftClock} from './lib-shift.js';
import {forecastEarnings} from './lib-forecast.js';
import {nextStop} from './lib-rotate.js';
import {curve as hourCurve,realPay} from './lib-uber.js';
import {blend} from './lib-when.js';
import {pull,spotFactor} from './lib-team.js';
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
  if(!l.outcome_evaluated_at||t<until||e?.version!=='matrix-4'||e.models?.length!==3||e.next5Probability==null||l.outcome_qualified_offer==null)continue;
  const y=Number(l.outcome_qualified_offer);
  e.models.forEach((m,i)=>scores[i]+=(m.p5-y)**2);
  loss+=(e.next5Probability-y)**2;n++;until=t+5*M;
 }
 const raw=scores.map(x=>Math.exp(-2*x/Math.sqrt(n+1)));
 return {n,brier:n?loss/n:null,weights:raw.map(x=>x/sum(raw,v=>v)),scores:scores.map(x=>n?x/n:null)};
}
const inside=(o,list)=>list.some(s=>at(o)>s.l&&at(o)<=s.r);
const sampler=(spans,arrivals)=>(point,after=0,block=null)=>{
 const segments=spans.filter(s=>s.r>after&&(!block||block===s.block)&&(!point||s.located&&dist(s.a,point)<.5&&dist(s.b,point)<.5));
 const minutes=sum(segments,s=>s.r-Math.max(s.l,after))/M;
 const rows=arrivals.filter(o=>at(o)>after&&(!point||dist(o,point)<.5)&&inside(o,segments));
 const due=sum(segments,s=>s.usual?s.usual*(s.r-Math.max(s.l,after))/(s.r-s.l):0);
 return {minutes,count:rows.length,rows,usual:due};
};
// Pay and trip length come from every readable offer, whenever it arrived. An offer that came mid-delivery or before a
// shift still shows what orders pay. Only how often offers come needs idle time. On the recorded history
// this was clearly better while data was scarce and slightly better for pay after that. The same card seen twice counts once.
export function pricedOffers(offers){
 const kept=[];
 for(const o of offers.filter(o=>valid(o)&&o.offer_kind!=='addon'&&Number.isFinite(at(o))).sort((a,b)=>at(a)-at(b))){
  if(!kept.some(x=>at(o)-at(x)<15*M&&+x.payout===+o.payout&&+x.eta_minutes===+o.eta_minutes))kept.push(o);
 }
 return kept;
}
function usual(rate,l,r){let n=0;for(let a=l;a<r;){const b=Math.min(r,(Math.floor(a/3600000)+1)*3600000);n+=rate(a)*(b-a)/3600000;a=b}return n}
// Offers that arrived while idle, over all idle time. An offer counts in the wait it ended, so a long quiet wait and the
// offer that broke it are always counted together.
export function exposureData(input){
 const idle=idleTime(input),{spans}=idle;
 const arrivals=input.offers.filter(o=>valid(o)&&o.offer_kind!=='addon'&&inside(o,spans));
 const rate=hourCurve(input.uber),history=rate?input.uber:null;
 // With the rider's Uber history, each wait also carries how many offers that time of day normally brings.
 if(rate)for(const s of spans)s.usual=usual(rate,s.l,s.r);
 return {sample:sampler(spans,arrivals),spans,arrivals,idle,priced:pricedOffers(input.offers),rate,history};
}
export function evaluateWindow(log,data,now){
 const a=Date.parse(log.created_at),b=a+5*M,origin={lat:log.origin_lat,lng:log.origin_lng};
 if(now<b||log.outcome_evaluated_at||log.evidence?.version!=='matrix-4'||log.evidence?.next5Probability==null)return;
 const hit=data.arrivals.find(o=>at(o)>a&&at(o)<=b&&dist(o,origin)<.5);
 let covered=a;
 for(const s of data.spans){
  if(s.located&&s.l<=covered&&s.r>covered&&dist(s.a,origin)<.5&&dist(s.b,origin)<.5)covered=s.r;
 }
 if(covered<(hit?at(hit):b))return;
 return {outcome_evaluated_at:new Date(now).toISOString(),outcome_offer_id:hit?.id??null,
  outcome_qualified_offer:!!hit,outcome_offer_minutes:hit?(at(hit)-a)/M:null,
  outcome_offer_payout:hit?Number(hit.payout):null,calibration_error:Number(!!hit)-log.evidence.next5Probability};
}
// The decision model's own estimator. matrix() calls it at the rider's position; the operations
// terminal calls the same function at each cell centre, so the map never shows a second formula.
// Hours of overall experience each member starts from. Chosen by prospective error on the recorded history: with the
// old prior of one offer in one hour, thin local counts predicted worse than the overall rate did.
export const PRIOR_HOURS=[16,8,8],PRIOR_OFFERS=10,PRIOR_USUAL=[60,30,60],PRIOR_SCALE=10;
export function estimator({data,learning,now,block}){
 const all=data.sample(null),priced=data.priced||all.rows,overall=(all.count+1)/(all.minutes+60),same=data.sample(null,0,block);
 // Radar sees offers, the history counts accepted orders, so the two are put on one scale first.
 const scale=data.rate?(all.count+PRIOR_SCALE)/((all.usual||0)+PRIOR_SCALE):1;
 const now5=data.rate?scale*data.rate(now)/12:null;
 const boost=data.boost||1;
 return point=>{
  const local=data.sample(point),recent=data.sample(point,now-45*M);
  const models=[local,recent,same].map(({minutes,count,usual},i)=>{
   if(now5!=null){
    // Same idea, measured against the usual count for those hours: the clock sets the level, this evidence moves it up or down.
    const k=PRIOR_USUAL[i],seen=(count/scale+k),due=usual+k;
    return {name:names[i],minutes,count,perHour:12*now5*seen/due,p5:1-(due/(due+now5))**seen,weight:learning.weights[i],brier:learning.scores[i]};
   }
   // Gamma prior centred on the overall rate, Gamma-Poisson posterior predictive survival.
   const shape=count+PRIOR_HOURS[i]*60*overall,beta=minutes+PRIOR_HOURS[i]*60;
   return {name:names[i],minutes,count,perHour:60*shape/beta,p5:1-(beta/(beta+5))**shape,weight:learning.weights[i],brier:learning.scores[i]};
  });
  // One network says how busy the moment is, everywhere alike. The other says how well this spot draws orders.
  const spot=spotFactor(data.where,point,now),lift=boost*spot,lambda=lift*models.reduce((v,m)=>v+m.weight*m.perHour,0);
  // A few local offers say little about pay or trip length, so they lean on all offers with the weight of ten.
  const paid=data.priced?priced.filter(o=>dist(o,point)<.5):local.rows;
  const lean=f=>local.count?(sum(paid,f)+PRIOR_OFFERS*sum(priced,f)/priced.length)/(paid.length+PRIOR_OFFERS):null;
  const avg=lean(o=>+o.payout),eta=lean(o=>+o.eta_minutes),worth=avg==null?null:realPay(avg,eta,data.history);
  return {minutes:local.minutes,count:local.count,lambda,wait:60/lambda,avg,eta,worth,
   p5:lift===1?sum(models,m=>m.weight*m.p5):1-(1-sum(models,m=>m.weight*m.p5))**lift,spot,rate:avg?60*worth/(60/lambda+eta):null,models};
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
 data.boost=1;data.level=1;data.where=null;
 let estimate=estimator({data,learning,now,block}),current=fresh?estimate(pos):null,net=null;
 if(input.when&&data.rate&&shift)try{
  const b=blend(input.when,data,input,{current,idleMinutes:idle.busy?0:idle.minutes,logs});
  net=b.evidence;data.boost=b.boost;data.level=b.level;
  estimate=estimator({data,learning,now,block});if(current)current=estimate(pos);
 }catch(err){console.error('When network',err.message)}
 if(input.where){data.where=input.where;estimate=estimator({data,learning,now,block});if(current)current=estimate(pos)}
 const team={when:net?{id:net.id,say:net.say}:null,where:input.where?{id:input.where.id,pull:current?pull(input.where,pos,now):null,factor:current?.spot??null}:null,value:input.value?{id:input.value.id}:null};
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
 const evidence={version:'matrix-4',minuteKey:Math.floor(now/M),...clock,goal,todayEarned,remaining,requiredRate:h?remaining*60/h:null,
  forecast,learning,net,team,current,models:current?.models||[],candidates,target,idleMinutes:idle.minutes,gpsFresh:fresh,
  next5Probability:!idle.busy&&reliable(current)&&h>=5?current.p5:null,block,blockSamples:baseline.count,range,
  heatmap:heat?{capturedAt:heat.created_at,matches:heat.evidence.matches||[]}:null,exposureMinutes:pooled.minutes,
  idle:data.idle.minutes,coverage:'Captured offers over idle time on shift. No Uber queue access.'};
 return {action,reason,evidence,pos:fresh?pos:null,travel,forecastInput};
}

// What the next hour is worth at the rider's position and at each recorded spot within three miles, travel included.
function options(input,data,{evidence:e,pos,travel},ahead=0){
 const now=input.now+ahead*M,pooled=data.sample(null),priced=data.priced?.length?data.priced:pooled.rows,H=Math.min(60,e.remainingMinutes-ahead);
 const pay=pooled.count?sum(priced,o=>+o.payout)/priced.length:null,eta=pooled.count?sum(priced,o=>+o.eta_minutes)/priced.length:null;
 const estimate=estimator({data,learning:e.learning,now,block:dispatchBlock(now)});
 const value=(p,d)=>{const m=estimate(p),trip=d?travel(d):0;return {...m,trip,distance:d,worth:pooled.count?60*(m.worth??realPay(pay,eta,data.history))/(m.wait+(m.eta??eta))*Math.max(0,H-trip)/60:null}};
 const spots=[];
 if(pooled.count)for(const o of [...data.arrivals].reverse()){
  const d=dist(pos,o);
  if(!(d<=3)||d<.25||spots.some(s=>dist(s,o)<.35)||(e.range!=null&&e.range<d*1.25+1))continue;
  spots.push({lat:+o.lat,lng:+o.lng,zone:dispatchZone(o.lat,o.lng),...value(o,d)});
  if(spots.length===20)break;
 }
 return {H,here:value(pos,0),spots:spots.sort((a,b)=>b.worth-a.worth)};
}
export const MOVE_GAIN=.5;
const strong=m=>m.minutes>=30&&m.count>=3;
// Where the same model goes from here if no offer arrives: it is rerun with the extra idle time added at this spot.
// Not a guess at the future, only the arithmetic of continued silence. moveIn is when moving would first pay.
export function outlook(input,data,result){
 const {evidence:e,pos}=result;
 if(!pos||e.idleMinutes==null||e.current==null||e.remainingMinutes<=0||input.offers.some(o=>working(o)&&at(o)>=Date.parse(input.shifts.find(s=>!s.ended_at)?.started_at)))return null;
 const p=m=>Math.round(m*1e5)/1e5,steps=[];let moveIn=null;
 for(let k=0;k<=30&&k<e.remainingMinutes;k+=5){
  const more=k?{...data,spans:[...data.spans,{l:input.now,r:input.now+k*M,a:pos,b:pos,located:true,block:dispatchBlock(input.now),usual:data.rate?usual(data.rate,input.now,input.now+k*M):0}]}:data;
  const view=k?{...more,sample:sampler(more.spans,data.arrivals)}:data,{here,spots}=options(input,view,result,k),best=spots[0];
  steps.push({k,p5:p(here.p5),models:here.models.map(m=>p(m.p5)),perHour:p(here.lambda),stay:here.worth==null?null:money(here.worth),
   go:best?{lat:best.lat,lng:best.lng,zone:best.zone,worth:money(best.worth),trip:best.trip,strong:strong(best)}:null});
  if(moveIn==null&&best&&best.worth>=here.worth+MOVE_GAIN)moveIn=k;
 }
 return {asOf:new Date(input.now).toISOString(),names,weights:e.learning.weights.map(p),strong:strong(e.current),steps,moveIn};
}
// Answers "where should I wait?" on request. Unlike the automatic advice it always answers, so it says how strong the
// evidence is. The overall-rate prior keeps one lucky offer from looking like a proven spot.
export function waitSpot(input,data=exposureData(input)){
 const {evidence:e,pos,travel}=matrix(input,data),shift=input.shifts.find(s=>!s.ended_at);
 const answer=(action,reason,target=null)=>({action,reason,target,asOf:new Date(input.now).toISOString()});
 if(!shift)return answer('OFFLINE','Start a shift first.');
 if(!pos)return answer('GPS_STALE','Radar needs a fresh location. Allow location access and try again.');
 if(e.idleMinutes===0&&input.offers.some(o=>['accepted','arrived','picked_up'].includes(o.state)))return answer('ON_DELIVERY','Finish your current order first.');
 if(e.remainingMinutes<=0)return answer('STOP_TIME','Your planned stop time has passed.');
 // A quiet spot, or one with almost no restaurants, sends the rider to the next cluster instead of saying stay.
 const next=nextStop({pos,pings:input.pings,merchants:input.merchants,idleMinutes:e.idleMinutes,data,now:input.now,travel,remaining:e.remainingMinutes,range:e.range});
 if(next)return answer(next.action,next.reason,next.target);
 const {here,spots}=options(input,data,{evidence:e,pos,travel});
 if(here.worth==null)return answer('NO_DATA','No offers recorded on shift in the last 90 days, so no spot is better than another yet.');
 const best=spots[0];
 const facts=m=>m.count+(m.count===1?' offer':' offers')+' in '+Math.round(m.minutes)+' idle min there';
 if(!best||best.worth<here.worth+MOVE_GAIN){
  const known=spots.filter(s=>s.count).sort((a,b)=>b.lambda-a.lambda)[0];
  return answer('STAY','Stay here. No recorded spot is worth the ride.'+(here.count?' '+here.count+(here.count===1?' offer':' offers')+' in '+Math.round(here.minutes)+' idle min at this spot.':'')+(known?' Best record nearby: '+known.zone+', '+facts(known)+'.':'')+(strong(here)?'':' Thin evidence.'));
 }
 return answer('GO','About '+best.trip+' min away. '+facts(best)+'.'+(strong(best)?'':' Thin evidence, so treat it as a hunch.'),
  {lat:best.lat,lng:best.lng,zone:best.zone,distance:best.distance,travel:best.trip,count:best.count,minutes:best.minutes,gain:money(best.worth-here.worth),strong:strong(best)});
}
