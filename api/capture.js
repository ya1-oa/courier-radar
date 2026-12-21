import { buildDispatchModel, dispatchZone, dispatchBlock } from '../lib-dispatch.js';
import { inspectUberScreen } from '../lib-screen.js';
import { cors, requireToken, dbConfigured, bodyOf, radarOrder, select, insert, patch, readGPS, acceptanceFloor } from './_shared.js';

export function simpleDecision(parsed,body={},target=35){
 const payout=Number(parsed.payout), minutes=Number(parsed.etaMinutes);
 if(!(payout>0&&minutes>0))return null;
 const rate={effectiveMinutes:minutes,dollarsPerHour:Number((60*payout/minutes).toFixed(2))};
 const raw=body.acceptanceRate,ar=raw==null||raw===''?null:Number(String(raw).replace('%',''));
 const acceptanceRate=Number.isFinite(ar)&&ar>=0&&ar<=100?ar:null;
 const counted=body.countsTowardAcceptanceRate!==false,minimumAcceptanceRate=acceptanceFloor(body.acceptanceRateFloor);
 const protect=counted&&acceptanceRate!==null&&acceptanceRate<=minimumAcceptanceRate+1;
 const c=body.optimizerContext||{}, alternatives=c.alternatives||[];
 // Compare a renewal-cycle alternative with the immediate offer, not a target wage.
 const wait=Number(c.expectedWaitMinutes), known=Number.isFinite(wait)&&wait>=0&&alternatives.length>=3;
 const alternativeRate=known?alternatives.reduce((sum,o)=>sum+Number(o.payout),0)*60/(alternatives.reduce((sum,o)=>sum+Number(o.eta_minutes),0)+wait*alternatives.length):null;
 const verdict=!protect&&known&&alternativeRate>rate.dollarsPerHour*1.15?'SKIP':'TAKE';
 const decision={verdict,action:verdict==='TAKE'?'TAKE':'DECLINE',acceptanceRate,minimumAcceptanceRate,countsTowardAcceptanceRate:counted,protected:protect,floor:null,reason:verdict==='SKIP'?'Observed alternative cycle exceeds this offer by 15% or more.':known?'Immediate offer competitive with observed waiting alternative.':'No reliable superior waiting alternative; prefer productive time.',requiresManualSafetyCheck:true,model:'renewal-v1',alternativeRate,context:c};
 return {rate,decision};
}

export default async function handler(req,res){
 cors(res); if(req.method==='OPTIONS')return res.status(204).end(); if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 const body=await bodyOf(req),screen=inspectUberScreen(body.text||body.rawText||'');
 const raw=String(body.text||body.rawText||'');
 if(body.heatmap===true||(screen.kind!=='offer'&&/finding trips|finding deliveries|you're online/i.test(raw)&&/\b(?:cafe|kitchen|restaurant|grill|pizza|subs|sushi|burger)\b/i.test(raw))){
  const gps=readGPS(body);
  try{await insert('recommendation_logs',{driver_id:driverId,context:'heatmap_observation',action:'EXPLORE',reason:'Uber heatmap OCR received; colour and pin coordinates unverified',origin_lat:gps.lat??null,origin_lng:gps.lng??null,evidence:{rawText:raw.slice(0,12000),capturedAt:new Date().toISOString(),source:'user screenshot OCR',colourVerified:false}});return res.status(200).json({ok:true,persisted:true,kind:'heatmap',label:'HEATMAP SAVED',requiresVisualAnalysis:true})}catch{return res.status(503).json({ok:false,persisted:false,error:'Heatmap not saved'})}
 }
 const explicit=String(body.state||body.event||body.action||'').toLowerCase();
 const action=explicit&&['next','accept','accepted','skip','decline','rejected','finish','finished','delivered','cancelled'].includes(explicit)?explicit:screen.kind==='lifecycle'?(screen.stage==='delivered'?'delivered':'accepted'):null;
 if(action){
   if(!dbConfigured())return res.status(503).json({ok:false,persisted:false,error:'Database unavailable'});
   try{let chosen=action,id=body.offerId||body.id||null;
   const result=await radarOrder(driverId,chosen,readGPS(body),id);
   if(result.error)return res.status(409).json({ok:false,persisted:false,...result});
   return res.status(200).json({ok:true,updated:!result.duplicate,...result,gpsReceived:Object.keys(readGPS(body)).length===2,screen,label:result.state==='delivered'?'FINISHED':result.state==='accepted'?'ACCEPTED':String(result.state).toUpperCase()});}
   catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry in Radar.'});}
 }
 if(screen.kind!=='offer')return res.status(422).json({ok:false,persisted:false,error:'No readable offer; scan the Uber offer or use Radar Next.',screen});
 const parsed=screen.parsed;
 let context={alternatives:[],expectedWaitMinutes:null};
 try{
 const now=Date.now(), since=new Date(now-3*3600000).toISOString();
 const [rows,shifts,events,presence]=await Promise.all([select(`offers?driver_id=eq.${driverId}&captured_at=gte.${encodeURIComponent(since)}&order=captured_at.desc&limit=100&select=id,payout,eta_minutes,state,captured_at,lat,lng,final_payout`),select(`shifts?driver_id=eq.${driverId}&ended_at=is.null&order=started_at.desc&limit=1&select=started_at`),select(`offer_events?driver_id=eq.${driverId}&captured_at=gte.${encodeURIComponent(since)}&limit=2000&select=*`),select(`presence?driver_id=eq.${driverId}&captured_at=gte.${encodeURIComponent(since)}&limit=2000&select=*`)]);
 const start=Date.parse(shifts[0]?.started_at),gps=readGPS(body);
 const shiftRows=rows.filter(o=>Date.parse(o.captured_at)>=start);
 const local=shiftRows.filter(o=>gps.lat!=null&&o.lat!=null&&o.lng!=null&&Math.hypot((o.lat-gps.lat)*69,(o.lng-gps.lng)*57)<.5&&Number(o.payout)>0&&Number(o.eta_minutes)>0);
 const elapsed=Number.isFinite(start)?(now-start)/60000:null;
 // Use the shared availability model; never substitute total shift time.
 const model=buildDispatchModel({offers:rows,events,presence,shifts,now,vehicle:body.vehicle||'ebike'});
 const zone=dispatchZone(gps.lat,gps.lng),block=dispatchBlock(now);
 const estimate=model.zones.find(z=>z.zone===zone&&z.block===block);
 const expectedWaitMinutes=estimate?.sampled&&estimate.rate>0?1/estimate.rate:null;
 context={alternatives:local.filter(o=>Number(o.payout)/Number(o.eta_minutes)>Number(parsed.payout)/Number(parsed.etaMinutes)).map(o=>({payout:o.payout,eta_minutes:o.eta_minutes})),expectedWaitMinutes,elapsedMinutes:elapsed,earned:shiftRows.filter(o=>['delivered','completed'].includes(o.state)).reduce((n,o)=>n+Number(o.final_payout??o.payout),0),localSamples:local.length,exposureBasis:'dispatch availability model; weighted observed and inferred exposure',verifiedAvailableMinutes:model.verifiedAvailableMinutes,localConfidence:estimate?.confidence??0,destinationKnown:false};
 }catch{context.dataUnavailable=true}
 const calc=simpleDecision(parsed,{...body,optimizerContext:context},process.env.TARGET_DPH);
 if(!calc)return res.status(422).json({ok:false,persisted:false,error:'Unreadable payout or duration',screen});
 const {rate,decision}=calc,response={ok:true,verdict:decision.verdict,action:decision.action,decision,acceptanceRate:decision.acceptanceRate,parsed,rate,uberRate:rate,uberEtaMinutes:parsed.etaMinutes,offerKind:parsed.offerKind,stackCount:parsed.stackCount};
 try{
   if(!dbConfigured())throw new Error('Database unavailable');
   const result=await radarOrder(driverId,'capture',{...readGPS(body),raw_text:parsed.rawText,payout:parsed.payout,miles:parsed.miles,eta_minutes:parsed.etaMinutes,merchant:parsed.merchant,is_shop:parsed.isShop,item_count:parsed.itemCount,parser_confidence:parsed.confidence,vehicle:body.vehicle||'ebike',offer_kind:parsed.offerKind,stack_count:parsed.stackCount});
   if(result.error||!result.persisted)throw new Error('No persistence confirmation');
   let destinationSaved=false;
   const destination=String(body.destinationText||parsed.destinationText||'').trim();
   if(destination){try{await patch(`offers?id=eq.${result.id}&driver_id=eq.${driverId}`,{dropoff_text:destination});destinationSaved=true}catch(error){console.error('Destination persistence failed',error.message)}}
   let decisionLogged=false;
   try{await insert('recommendation_logs',{driver_id:driverId,context:'offer_evaluation',action:decision.verdict,reason:decision.reason,origin_lat:readGPS(body).lat??null,origin_lng:readGPS(body).lng??null,evidence:{...decision,offerId:result.id,payout:parsed.payout,etaMinutes:parsed.etaMinutes}});decisionLogged=true}catch{}
   return res.status(200).json({...response,...result,destinationSaved,destinationText:destination||null,decisionLogged,gpsReceived:Object.keys(readGPS(body)).length===2});
 }catch(error){
   return res.status(503).json({...response,ok:false,persisted:false,error:'Offer calculated but NOT SAVED. Retry the scan.'});
 }
}
