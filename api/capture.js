import {loadInputs,opportunity} from '../lib-intelligence.js';
import {heatMatches,locate,destinationFields} from '../lib-location.js';
import {receipt} from './_shared.js';
import {worth} from '../lib-bar.js';
import { inspectUberScreen } from '../lib-screen.js';
import { cors, requireToken, dbConfigured, bodyOf, radarOrder, select, insert, patch, readGPS, acceptanceFloor } from './_shared.js';

export function simpleDecision(parsed,body={},target=35){
 const payout=Number(parsed.payout), minutes=Number(parsed.etaMinutes);
 if(!(payout>0&&minutes>0))return null;
 const c=body.optimizerContext||{},alternatives=c.alternatives||[],busy=c.time?.net!=null&&c.time.minutes>0?c.time.minutes:minutes,cycle=busy+(c.returnMinutes||0);
 const rate={effectiveMinutes:cycle,dollarsPerHour:Number((60*payout/cycle).toFixed(2)),advertised:60*payout/minutes};
 const raw=body.acceptanceRate,ar=raw==null||raw===''?null:Number(String(raw).replace('%',''));
 const acceptanceRate=Number.isFinite(ar)&&ar>=0&&ar<=100?ar:null;
 const counted=body.countsTowardAcceptanceRate!==false,minimumAcceptanceRate=acceptanceFloor(body.acceptanceRateFloor);
 const protect=counted&&acceptanceRate!==null&&acceptanceRate<=minimumAcceptanceRate+1;
 // Compare a renewal-cycle alternative with the immediate offer, not a target wage.
 const wait=Number(c.expectedWaitMinutes), known=c.expectedWaitMinutes!=null&&Number.isFinite(wait)&&wait>0&&alternatives.length>=3;
 const alternativeRate=known?alternatives.reduce((sum,o)=>sum+Number(o.payout),0)*60/(alternatives.reduce((sum,o)=>sum+Number(o.eta_minutes),0)+wait*alternatives.length):null;
 const horizon=c.remainingMinutes??null;
 const replacementCycle=known?wait+alternatives.reduce((s,o)=>s+Number(o.eta_minutes),0)/alternatives.length:null;
 const check=(horizon!=null&&minutes>horizon)||(c.range!=null&&Number(parsed.miles)*1.2+1>c.range);
 const canWait=known&&(horizon==null||replacementCycle<=horizon)&&!parsed.isAddOn;
 const margin=.15+Math.min(.35,(c.idleMinutes||0)/120);
 const bank=c.goal!=null&&c.earned+payout>=c.goal&&c.earned<c.goal;
 // With enough history, both sides count the guarantee. A tie is a take: a skip also costs acceptance. The older rule is only for a rider without it.
 const line=c.bar?.dollarsPerHour,real=line!=null?60*worth({payout,miles:parsed.miles,minutes:busy,stack:parsed.stackCount},c.pay)/cycle:null;
 const room=horizon==null||horizon>=minutes+60/(c.bar?.ordersPerHour||1);
 const skip=!protect&&!bank&&(line!=null?(parsed.isAddOn||room)&&real<line-1:!parsed.isAddOn&&canWait&&alternativeRate>rate.dollarsPerHour*(1+margin));
 const why=line==null?null:(parsed.isAddOn?'For the time it adds, worth about $':'Worth about $')+real.toFixed(0)+'/h with your top-up'+(c.returnMinutes?' and '+(c.returnGuessed?'about ':'')+c.returnMinutes+' min back':'')+'. Waiting is worth about $'+line.toFixed(0)+'/h.';
 const verdict=check?'CHECK':skip?'SKIP':'TAKE';
 const reason=check?'Check remaining range or stop time before taking this offer.':protect?'Protect your configured acceptance floor.':bank?'This offer covers the remaining goal.':why||(parsed.isAddOn?'Incremental offer. Confirm the extra distance and remaining stops.':null)||(skip?'Better observed offers cover the estimated wait and delivery time.':'No reliable better use of this time after waiting.');
 const decision={verdict,action:skip&&!check?'DECLINE':verdict,acceptanceRate,minimumAcceptanceRate,countsTowardAcceptanceRate:counted,protected:protect,floor:null,reason,requiresManualSafetyCheck:true,model:line!=null?'bar-1':'renewal-3',realRate:real==null?null:+real.toFixed(2),waitRate:line??null,alternativeRate,margin,context:c};
 return {rate,decision};
}

export default async function handler(req,res){
 cors(res); if(req.method==='OPTIONS')return res.status(204).end(); if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 const body=await bodyOf(req),screen=inspectUberScreen(body.text||body.rawText||'');
 const raw=String(body.text||body.rawText||'');
 const explicit=String(body.state||body.event||body.action||'').toLowerCase();
 const action=explicit&&['next','accept','accepted','skip','decline','rejected','finish','finished','delivered','cancelled'].includes(explicit)?explicit:screen.kind==='lifecycle'?(screen.stage==='delivered'?'delivered':'accepted'):null;
 if(action&&!(body.heatmap===true&&!explicit)){
   if(!dbConfigured())return res.status(503).json({ok:false,persisted:false,error:'Database unavailable'});
   try{let chosen=action,id=body.offerId||body.id||null;
   const result=await radarOrder(driverId,chosen,readGPS(body),id);
   if(result.error||!result.persisted)return res.status(409).json({ok:false,persisted:false,...result});
   return res.status(200).json({ok:true,updated:!result.duplicate,...receipt(result),gpsReceived:Object.keys(readGPS(body)).length===2,screen});}
   catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry in Radar.'});}
 }
 const gps=readGPS(body);
 if(body.heatmap===true||(screen.kind==='unknown'&&/finding (trips|deliveries)|you['’]re online/i.test(raw))){
  if(!raw.trim())return res.status(422).json({error:'No readable map labels'});
  const labels=Array.isArray(body.redLabels)?body.redLabels.filter(x=>typeof x==='string').slice(0,40):[];
  try{
   const matches=await heatMatches(raw,labels,gps);
   const [row]=await insert('recommendation_logs',{driver_id:driverId,context:'heatmap_observation',action:'SCAN',reason:'User heatmap. Pin colours require image confirmation.',origin_lat:gps.lat??null,origin_lng:gps.lng??null,
    evidence:{matches,visual:body.visual===true,source:'user_screenshot',matchedCount:matches.length}});
   if(!row)throw Error();
   const label=gps.lat==null?'MAP SAVED · GPS NEEDED':matches.length?'MAP SAVED · '+matches.length+' LOCAL MATCHES':'MAP SAVED · NO LOCAL MATCH';
   return res.status(200).json({ok:true,persisted:true,kind:'heatmap',label,verdict:label,message:label,matches,requiresVisualAnalysis:!body.visual});
  }catch{return res.status(503).json({ok:false,persisted:false,error:'Heatmap not saved'})}
 }
 if(screen.kind!=='offer')return res.status(422).json({ok:false,persisted:false,label:'CHECK OFFER',error:'Check payout, miles and minutes in Radar.',screen});
 const parsed=screen.parsed;
 const destination=String(body.destinationText||parsed.destinationText||'').trim().slice(0,240);
 let context={alternatives:[],expectedWaitMinutes:null},input,drop;
 try{
  input=await loadInputs(driverId,Date.now(),gps);
  const recent=input.pings.at(-1);
  const origin=gps.lat!=null?gps:recent&&input.shifts.some(s=>!s.ended_at&&Date.parse(s.started_at)<=Date.parse(recent.captured_at))&&Date.now()-Date.parse(recent.captured_at)<90000?recent:null;
  drop=await locate(destination,origin,input.offers,parsed.miles,2500,driverId,parsed.isAddOn);
  context=opportunity(input,parsed,drop);
 }catch{context.dataUnavailable=true}
 const settings=input?.settings||{};
 const calc=simpleDecision(parsed,{...body,acceptanceRate:body.acceptanceRate??settings.acceptance_rate_current,acceptanceRateFloor:body.acceptanceRateFloor??settings.acceptance_rate_floor,optimizerContext:context});
 if(!calc)return res.status(422).json({ok:false,persisted:false,error:'Unreadable payout or duration',screen});
 const {rate,decision}=calc,response={ok:true,label:decision.verdict,message:decision.verdict+' · '+decision.reason,verdict:decision.verdict,action:decision.action,decision,acceptanceRate:decision.acceptanceRate,parsed,rate,uberRate:{dollarsPerHour:rate.advertised,effectiveMinutes:parsed.etaMinutes},uberEtaMinutes:parsed.etaMinutes,offerKind:parsed.offerKind,stackCount:parsed.stackCount};
 try{
   if(!dbConfigured())throw new Error('Database unavailable');
   const result=await radarOrder(driverId,'capture',{...readGPS(body),raw_text:parsed.rawText,payout:parsed.payout,miles:parsed.miles,eta_minutes:parsed.etaMinutes,merchant:parsed.merchant,is_shop:parsed.isShop,item_count:parsed.itemCount,parser_confidence:parsed.confidence,vehicle:body.vehicle||'ebike',offer_kind:parsed.offerKind,stack_count:parsed.stackCount});
   if(result.error||!result.persisted)throw new Error('No persistence confirmation');
   if(parsed.merchants&&result.id&&!result.duplicate)await patch('offers?id=eq.'+result.id+'&driver_id=eq.'+driverId,{merchants:parsed.merchants}).catch(()=>console.error('Stack names not saved'));
   let destinationSaved=false;
   if(destination&&result.id){try{
    const rows=await patch('offers?id=eq.'+result.id+'&driver_id=eq.'+driverId,destinationFields(destination,drop,body.vehicle));
    destinationSaved=rows?.length===1&&rows[0].dropoff_text===destination;
   }catch{console.error('Destination persistence failed')}}
   let decisionLogged=false;
   try{await insert('recommendation_logs',{driver_id:driverId,context:'offer_evaluation',action:decision.verdict,reason:decision.reason,origin_lat:readGPS(body).lat??null,origin_lng:readGPS(body).lng??null,evidence:{...decision,offerId:result.id,payout:parsed.payout,etaMinutes:parsed.etaMinutes}});decisionLogged=true}catch{}
   return res.status(200).json({...response,...result,destinationLocated:!!drop&&destinationSaved,destinationSaved,destinationText:destination||null,decisionLogged,gpsReceived:Object.keys(readGPS(body)).length===2});
 }catch(error){
   return res.status(503).json({...response,ok:false,label:'NOT SAVED',verdict:'CHECK',message:'NOT SAVED · RETRY',persisted:false,error:'Offer calculated but NOT SAVED. Retry the scan.'});
 }
}
