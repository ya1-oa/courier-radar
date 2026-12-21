import { cors, requireToken, dbConfigured, bodyOf, radarOrder, readGPS } from './_shared.js';

export default async function handler(req,res){
 cors(res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 if(!dbConfigured())return res.status(503).json({error:'Database unavailable',persisted:false});
 const body=await bodyOf(req);
 try{
   const result=await radarOrder(driverId,String(body.state||body.event||body.action||'next').toLowerCase(),readGPS(body),body.offerId||body.id||null);
   if(result.error)return res.status(409).json({ok:false,...result});
   return res.status(200).json({ok:true,...result,gpsReceived:Object.keys(readGPS(body)).length===2,label:result.state==='delivered'?'FINISHED':String(result.state).toUpperCase()});
 }catch(error){return res.status(503).json({ok:false,persisted:false,error:'Order update was not confirmed; retry.'});}
}
