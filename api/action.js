import { cors, requireToken, dbConfigured, bodyOf, radarOrder, radarStop, radarTook, radarMissed, readGPS, receipt, select } from './_shared.js';

export default async function handler(req,res){
 cors(res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 if(!dbConfigured())return res.status(503).json({error:'Database unavailable',persisted:false});
 const body=await bodyOf(req);
 try{
   const action=String(body.state||body.event||body.action||'next').toLowerCase(),id=body.offerId||body.id||null,stop=Number(body.stop)||null;
   const inStack=id&&(action==='undo'||((stop||body.all===true)&&['picked_up','dropoff','delivered'].includes(action)));
   const pay=Number(body.payout);
   if(action==='took'&&!id||action==='missed'&&!(pay>0&&pay<=300))return res.status(400).json({ok:false,persisted:false,error:action==='took'?'Pick the offer you took':'Enter what it paid'});
   const result=action==='took'?await radarTook(driverId,id):action==='missed'?await radarMissed(driverId,Math.round(pay*100)/100,String(body.merchant||'').slice(0,60)):inStack?await radarStop(driverId,id,action==='delivered'?'dropoff':action,stop,{...readGPS(body),...(body.all===true?{all:true}:{})}):await radarOrder(driverId,action,readGPS(body),id);
   if(result.label==='SELECT ORDER'){
     const choices=await select('offers?driver_id=eq.'+driverId+'&state=in.(accepted,arrived,picked_up)&captured_at=gte.'+encodeURIComponent(new Date(Date.now()-43200000).toISOString())+'&select=id,merchant,payout&order=captured_at.asc');
     return res.status(200).json({ok:true,persisted:false,requiresSelection:true,label:'SELECT ORDER IN RADAR',choices});
   }
   if(result.error||!result.persisted)return res.status(409).json({ok:false,...result,label:result.label||'NOT SAVED',message:result.error||'Retry in Radar'});
   return res.status(200).json({ok:true,...receipt(result),gpsReceived:Object.keys(readGPS(body)).length===2});
 }catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry.'});}
}
