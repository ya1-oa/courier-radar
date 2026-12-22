import {cors,requireToken,dbConfigured,select} from './_shared.js';
import {finalTime,finished,workday} from '../lib-shift.js';

export default async function handler(req,res){
 cors(res);
 res.setHeader('Cache-Control','private, no-store');
 if(req.method==='OPTIONS')return res.status(204).end();
 if(req.method!=='GET')return res.status(405).json({error:'GET only'});
 const driver=requireToken(req,res);if(!driver)return;
 if(!dbConfigured())return res.status(503).json({configured:false,error:'Database unavailable'});
 const hours=Math.max(1,Math.min(168,Number(req.query?.hours)||48));
 const since=new Date(Date.now()-hours*3600000).toISOString();
 const compact=req.query?.compact==='1';
 const fields=compact?'id,captured_at,payout,final_payout,merchant,lat,lng,state,miles,eta_minutes,dropoff_text,dropoff_lat,dropoff_lng,dropoff_zone,dropoff_market_cell,zone,market_cell,vehicle,stack_count,offer_kind,is_shop,item_count,picked_stops,dropped_stops,merchants':'*';
 const f='driver_id=eq.'+driver;
 try{
  const [offers,events,shifts,decisions]=await Promise.all([
   select('offers?'+f+'&captured_at=gte.'+since+'&order=captured_at.desc&limit=500&select='+fields),
   compact?select('offer_events?'+f+'&captured_at=gte.'+since+'&order=captured_at.desc&limit=300&select=offer_id,event,captured_at'):null,
   compact?select('shifts?'+f+'&ended_at=is.null&limit=1&select=started_at'):null,
   compact?select('recommendation_logs?'+f+'&context=eq.offer_evaluation&order=created_at.desc&limit=4&select=action,reason,evidence,created_at').catch(()=>[]):null
  ]);
  if(!compact)return res.status(200).json({offers,configured:true});
  const recentEvents=events.reverse(),date=workday(Date.now());
  const done=offers.filter(o=>finished(o)&&workday(finalTime(o,recentEvents))===date&&Number(o.final_payout??o.payout)>0);
  const pay=done.reduce((n,o)=>n+Math.round(Number(o.final_payout??o.payout)*100),0)/100;
  return res.status(200).json({configured:true,offers,summary:{activeShift:shifts[0]||null,todayCapturedEarnings:pay,todayOrders:done.length,recentEvents,offerDecisions:decisions,todayCompleted:done}});
 }catch{return res.status(503).json({error:'Offer feed unavailable'})}
}
