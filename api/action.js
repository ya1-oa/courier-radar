import { cors, requireToken, dbConfigured, bodyOf, radarOrder, readGPS, receipt, select } from './_shared.js';

export default async function handler(req,res){
 cors(res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 if(!dbConfigured())return res.status(503).json({error:'Database unavailable',persisted:false});
 const body=await bodyOf(req);
 try{
   const result=await radarOrder(driverId,String(body.state||body.event||body.action||'next').toLowerCase(),readGPS(body),body.offerId||body.id||null);
   if(result.label==='SELECT ORDER'){
     const choices=await select('offers?driver_id=eq.'+driverId+'&state=in.(accepted,arrived,picked_up)&captured_at=gte.'+encodeURIComponent(new Date(Date.now()-43200000).toISOString())+'&select=id,merchant,payout&order=captured_at.asc');
     return res.status(200).json({ok:true,persisted:false,requiresSelection:true,label:'SELECT ORDER IN RADAR',choices});
   }
   if(result.error||!result.persisted)return res.status(409).json({ok:false,...result,label:result.label||'NOT SAVED',message:result.error||'Retry in Radar'});
   return res.status(200).json({ok:true,...receipt(result),gpsReceived:Object.keys(readGPS(body)).length===2});
 }catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry.'});}
}
