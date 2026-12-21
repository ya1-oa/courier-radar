import { inspectUberScreen } from '../lib-screen.js';
import { cors, requireToken, dbConfigured, bodyOf, radarOrder, select, readGPS, acceptanceFloor } from './_shared.js';

export function simpleDecision(parsed,body={},target=35){
 const payout=Number(parsed.payout), minutes=Number(parsed.etaMinutes);
 if(!(payout>0&&minutes>0))return null;
 const rate={effectiveMinutes:minutes,dollarsPerHour:Number((60*payout/minutes).toFixed(2))};
 const raw=body.acceptanceRate,ar=raw==null||raw===''?null:Number(String(raw).replace('%',''));
 const acceptanceRate=Number.isFinite(ar)&&ar>=0&&ar<=100?ar:null;
 const counted=body.countsTowardAcceptanceRate!==false,minimumAcceptanceRate=acceptanceFloor(body.acceptanceRateFloor);
 const protect=counted&&acceptanceRate!==null&&acceptanceRate<=minimumAcceptanceRate+1;
 const baseFloor=Number((Math.max(1,Number(target)||35)*.8).toFixed(2));
 const floor=protect?Math.min(baseFloor,20):baseFloor;
 const verdict=rate.dollarsPerHour>=floor?'TAKE':'SKIP';
 const decision={verdict,action:verdict==='TAKE'?'TAKE':'DECLINE',acceptanceRate,minimumAcceptanceRate,countsTowardAcceptanceRate:counted,protected:protect,floor,reason:(rate.dollarsPerHour>=floor?'Offer meets hourly floor.':'Offer below hourly floor.')+(protect?` Acceptance rate near/below ${minimumAcceptanceRate}%; reduced floor, not forced acceptance.`:''),requiresManualSafetyCheck:true};
 return {rate,decision};
}

export default async function handler(req,res){
 cors(res); if(req.method==='OPTIONS')return res.status(204).end(); if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 const body=await bodyOf(req),screen=inspectUberScreen(body.text||body.rawText||'');
 const explicit=String(body.state||body.event||body.action||'').toLowerCase();
 const action=explicit&&['next','accept','accepted','skip','decline','rejected','finish','finished','delivered','cancelled'].includes(explicit)?explicit:screen.kind==='lifecycle'?(screen.stage==='delivered'?'delivered':'accepted'):null;
 if(action){
   if(!dbConfigured())return res.status(503).json({ok:false,persisted:false,error:'Database unavailable'});
   try{let chosen=action,id=body.offerId||body.id||null;
   if(action==='next'&&!id){const rows=await select('offers?driver_id=eq.'+driverId+'&order=captured_at.desc&limit=1&select=id,state,captured_at');const last=rows?.[0];if(!last)return res.status(200).json({ok:true,updated:false,label:'NO ACTIVE ORDER'});if(['accepted','arrived','picked_up'].includes(last.state)){id=last.id;chosen='delivered';}else if(last.state==='observed'&&Date.now()-Date.parse(last.captured_at)<=60000){id=last.id;chosen='accepted';}else{return res.status(200).json({ok:true,updated:false,label:'NO FRESH OFFER',reason:'Expired offers remain in market history.'});}}
   const result=await radarOrder(driverId,chosen,readGPS(body),id);
   if(result.error)return res.status(409).json({ok:false,persisted:false,...result});
   return res.status(200).json({ok:true,updated:!result.duplicate,...result,gpsReceived:Object.keys(readGPS(body)).length===2,screen,label:result.state==='delivered'?'FINISHED':result.state==='accepted'?'ACCEPTED':String(result.state).toUpperCase()});}
   catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry in Radar.'});}
 }
 if(screen.kind!=='offer')return res.status(422).json({ok:false,persisted:false,error:'No readable offer; scan the Uber offer or use Radar Next.',screen});
 const parsed=screen.parsed,calc=simpleDecision(parsed,body,process.env.TARGET_DPH);
 if(!calc)return res.status(422).json({ok:false,persisted:false,error:'Unreadable payout or duration',screen});
 const {rate,decision}=calc,response={ok:true,verdict:decision.verdict,action:decision.action,decision,acceptanceRate:decision.acceptanceRate,parsed,rate,uberRate:rate,uberEtaMinutes:parsed.etaMinutes,offerKind:parsed.offerKind,stackCount:parsed.stackCount};
 try{
   if(!dbConfigured())throw new Error('Database unavailable');
   const result=await radarOrder(driverId,'capture',{...readGPS(body),raw_text:parsed.rawText,payout:parsed.payout,miles:parsed.miles,eta_minutes:parsed.etaMinutes,merchant:parsed.merchant,is_shop:parsed.isShop,item_count:parsed.itemCount,parser_confidence:parsed.confidence,vehicle:body.vehicle||'ebike',offer_kind:parsed.offerKind,stack_count:parsed.stackCount});
   if(result.error||!result.persisted)throw new Error('No persistence confirmation');
   return res.status(200).json({...response,...result,gpsReceived:Object.keys(readGPS(body)).length===2});
 }catch(error){
   return res.status(503).json({...response,ok:false,persisted:false,error:'Offer calculated but NOT SAVED. Retry the scan.'});
 }
}
