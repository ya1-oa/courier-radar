import {select,insert,patch,newest} from './api/_shared.js';
import {exposureData,matrix,evaluateWindow,outlook} from './lib-matrix.js';
import {activeModels,prepare,shadow} from './lib-neural.js';
import {finished,periods} from './lib-shift.js';
import {milesBetween} from './lib-dispatch.js';
import {prepare as prepareWhen} from './lib-when.js';
import {prepareWhere,prepareValue,orderMinutes} from './lib-team.js';
import {bar,usualArea,outBy,EDGE} from './lib-bar.js';

let kept={at:0};
const NETS={when:prepareWhen,where:prepareWhere,value:prepareValue};
// The three networks travel in one row. One that fails its self-check sits out and the rest carry on.
async function networks(filter,now){
 if(kept.filter===filter&&now-kept.at>=0&&now-kept.at<600000)return kept.models;
 const models={};
 try{
  const [row]=await select('when_models?'+filter+'&active=is.true&select=version,artifact&limit=1');
  for(const [kind,ready] of Object.entries(NETS))try{models[kind]=row?ready(kind==='when'?row:{version:row.version+'-'+kind,artifact:row.artifact?.[kind]}):null}catch(err){console.error('Network',kind,err.message)}
  kept={at:now,filter,models};
 }catch(err){console.error('Networks',err.message)}
 return models;
}
export async function loadInputs(driver,now=Date.now(),fix){
 const filter='driver_id=eq.'+driver, since=new Date(now-90*86400000).toISOString();
 const read=(table,fields,limit)=>newest(table+'?'+filter+'&captured_at=gte.'+since+'&order=captured_at.desc,id.desc&select='+fields,limit);
 const history=(context,n,extra='')=>select('recommendation_logs?'+filter+'&context=eq.'+context+extra+'&order=created_at.desc&limit='+n);
 const [shifts,offers,events,pings,settings,latest,trained,heatmaps,decisions,profile,nets]=await Promise.all([

  select('shifts?'+filter+'&started_at=gte.'+since+'&order=started_at.desc&limit=100'),
  read('offers','id,state,merchant,payout,miles,eta_minutes,final_payout,captured_at,lat,lng,offer_kind,stack_count,dropoff_text,dropoff_lat,dropoff_lng',1000),
  read('offer_events','offer_id,event,captured_at,lat,lng',3000),
  read('presence','captured_at,lat,lng,event,vehicle',5000),
  select('driver_settings?'+filter+'&limit=1'),
  history('minute_model',90),history('minute_model',250,'&outcome_evaluated_at=not.is.null'),
  history('heatmap_observation',100,'&created_at=gte.'+since),history('offer_evaluation',40),
  // Without an imported Uber history the model works as it did before.
  select('uber_profile?'+filter+'&select=summary&limit=1').catch(()=>[]),
  // Without a trained network the formula works alone.
  networks(filter,now)]);
 const logs=[...new Map([...latest,...trained].map(l=>[l.id,l])).values()];
 const vehicle=shifts[0]?.vehicle||settings[0]?.vehicle;
 return {driver,now,fix,shifts,offers,events,pings:pings.filter(p=>!['offline','shift_end'].includes(p.event)&&(!vehicle||!p.vehicle||p.vehicle===vehicle)),settings:settings[0],logs,heatmaps:heatmaps.slice(0,3),scans:heatmaps,decisions,when:nets.when||null,where:nets.where||null,value:nets.value||null,uber:profile?.[0]?.summary||null};
}

export function outcomeHistory(input){
 return input.decisions.map(l=>{
  const o=input.offers.find(o=>o.id===l.evidence?.offerId);
  const actual=o&&finished(o)?periods(input.events.filter(e=>e.offer_id===o.id),input.now)[0]:null;
  const next=o?.state==='rejected'?input.offers.find(x=>Date.parse(x.captured_at)>Date.parse(o.captured_at)&&Date.parse(x.captured_at)<=Date.parse(o.captured_at)+o.eta_minutes*60000):null;
  return {at:l.created_at,action:l.action,reason:l.reason,payout:l.evidence?.payout,eta:l.evidence?.etaMinutes,
   state:o?.state||'unknown',actual:actual?(actual.b-actual.a)/60000:null,paid:o&&finished(o)?Number(o.final_payout??o.payout):null,
   nextOffer:next?.payout??null,logged:!!l.id,returnMinutes:l.evidence?.context?.returnMinutes??null};
 });
}

export async function evaluate(driver,now=Date.now(),source='foreground'){
 const input=await loadInputs(driver,now),data=exposureData(input);
 const {logs}=input;
 const ui=source==='foreground'?await select('recommendation_logs?driver_id=eq.'+driver+'&context=in.(ui_displayed,ui_route_opened)&order=created_at.desc&limit=150&select=context,action,evidence').catch(()=>[]):[];
 const pending=logs.map(l=>[l,evaluateWindow(l,data,now)]).filter(([,out])=>out).slice(0,12);
 await Promise.all(pending.map(async ([l,out])=>{
  // Scoring an old forecast must never stop the current one. An unsaved score is tried again next minute.
  try{await patch('recommendation_logs?id=eq.'+l.id+'&driver_id=eq.'+driver+'&outcome_evaluated_at=is.null',out);Object.assign(l,out)}
  catch(err){console.error('Forecast score not saved',err.message)}
 }));
 const result=matrix(input,data),{action,reason,evidence,pos}=result;
 const next=source==='foreground'?outlook(input,data,result):null;
 const {target}=evidence;
 // Shadow only: recorded after the decision is made, so it cannot change it. Any failure is dropped here.
 if(evidence.next5Probability!=null)try{
  const {champion,challenger}=await activeModels(driver,now),row=champion||challenger,run=data.spans.at(-1)?.run;
  if(row&&run)evidence.neural=shadow(prepare(row.artifact),input,{pos,runStart:run});
 }catch(err){console.error('Shadow model',err.message)}
 let logged=logs.some(l=>l.evidence?.minuteKey===evidence.minuteKey);
 if(action!=='OFFLINE'&&!logged){
  try{
   const [saved]=await insert('recommendation_logs',{driver_id:driver,context:'minute_model',source,action,reason,
    origin_lat:pos?.lat??null,origin_lng:pos?.lng??null,target_lat:target?.lat??null,target_lng:target?.lng??null,
    idle_minutes:Math.floor(evidence.idleMinutes),evidence});
   logged=!!saved; if(saved)logs.unshift(saved);
  }catch(err){if(/23505|minute_model_once/.test(err.message))logged=true;else throw err}
 }
 return {action,reason,evidence,outlook:next,logged,asOf:new Date(now).toISOString(),decisions:outcomeHistory(input),history:logs.slice(0,90).map(l=>({
  at:l.created_at,action:l.action,reason:l.reason,
  display:ui.find(j=>j.evidence?.minuteKey===l.evidence?.minuteKey&&j.action===l.action)?.context?.slice(3),p5:l.evidence?.next5Probability,now:l.evidence?.current?.p5,models:l.evidence?.models?.map(x=>x.p5),
  outcome:l.outcome_evaluated_at?l.outcome_qualified_offer:null,source:l.source}))};
}

export function opportunity(input,offer,drop){
 const data=exposureData(input),{pos,evidence:e,travel}=matrix(input,data);
 const context={goal:e.goal,earned:e.todayEarned,remainingMinutes:e.remainingMinutes,idleMinutes:e.idleMinutes,
  range:e.range,destinationKnown:!!drop,returnMinutes:null,expectedWaitMinutes:null,alternatives:[],localSamples:0,time:orderMinutes(input.value,offer,input.now),team:e.team};
 // What waiting is worth right now, from the usual orders for this hour. It needs no position.
 const perHour=data.rate?data.rate(input.now)*(data.level||1):e.current?.lambda;
 context.bar=bar(perHour,data.priced,input.uber);context.pay=input.uber?{floor:input.uber.floor,tipShare:input.uber.tipShare,basePay:input.uber.basePay}:null;
 const home=usualArea(data.arrivals),from=(d)=>milesBetween(d.lat,d.lng,home.lat,home.lng);
 // Only the distance this order adds counts. Someone already out there rides back either way.
 // The same goes for an add-on when an order already in hand ends out there.
 const carried=home&&offer.isAddOn?input.offers.filter(o=>['accepted','arrived','picked_up'].includes(o.state)&&o.dropoff_lat!=null&&input.now-Date.parse(o.captured_at)<3*3600000).map(o=>from({lat:+o.dropoff_lat,lng:+o.dropoff_lng})):[];
 const start=home?Math.max(pos?from(pos):0,...carried):0,extra=away=>travel(Math.max(0,away-Math.max(EDGE,start))),far=20;
 if(home&&drop&&from(drop)<far){const there=data.sample(drop);context.awayMiles=+from(drop).toFixed(1);context.returnMinutes=there.minutes>=30&&there.count>=3?0:extra(from(drop))}
 // The street was not found. How far out a trip of this length usually ends, from the rider's own drop-offs.
 else if(home&&pos&&start<far&&offer.miles>0&&!offer.isAddOn){const away=outBy(offer.miles,start);context.awayMiles=+away.toFixed(1);context.returnMinutes=extra(away);context.returnGuessed=true}
 if(!pos)return context;
 const local=data.sample(pos);
 let back=0;
 if(drop){
  const there=data.sample(drop);
  const d=milesBetween(pos.lat,pos.lng,drop.lat,drop.lng);
  context.backToOriginMinutes=travel(d);
  if(there.minutes>=30&&there.count>=3)context.returnMinutes=0;
  else if(context.returnMinutes==null&&there.minutes>=30&&there.count===0&&local.count>=3&&local.minutes>=30)context.returnMinutes=travel(d);
  back=context.returnMinutes??0;
  context.destinationSamples=there.count;
 }
 const rate=offer.payout/(offer.etaMinutes+back);
 const better=local.rows.filter(o=>o.payout/o.eta_minutes>rate);
 context.localSamples=local.count;context.availableMinutes=local.minutes;
 if(local.minutes>=30&&better.length>=3&&e.current?.lambda>0){
  // Thin the measured arrival process by the fraction that actually improves this offer.
  context.expectedWaitMinutes=Math.max(local.minutes/better.length,60*local.count/(e.current.lambda*better.length));
  context.alternatives=better.map(o=>({payout:o.payout,eta_minutes:o.eta_minutes}));
 }
 return context;
}
