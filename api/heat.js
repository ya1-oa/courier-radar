import { cors,requireToken,dbConfigured,insert,select,patch,upsert,bodyOf,zoneFor } from './_shared.js';
import { step } from '../lib-busy.js';
import { buildNext } from '../lib-streets.js';
import { marketCellFor } from '../lib-network.js';
export default async function handler(req,res){
 cors(res);if(req.method==='OPTIONS')return res.status(204).end();if(req.method!=='POST')return res.status(405).json({error:'POST only'});
 const driverId=requireToken(req,res);if(!driverId)return;
 if(req.query?.resource==='busyness'){try{const {run}=await bodyOf(req);return res.status(200).json(await step({key:process.env.BESTTIME_API_KEY_PRIVATE||'',driver:driverId,db:{select,patch},run:run===true}))}catch(e){console.error('Busyness',e.message);return res.status(503).json({error:'Restaurant hours could not be saved'})}}
 if(req.query?.resource==='streets'){try{return res.status(200).json(await buildNext({driver:driverId,db:{select,upsert}}))}catch(e){console.error('Street corners',e.name,e.message);return res.status(503).json({error:'Streets could not be saved'})}}
 const b=await bodyOf(req),lat=Number(b.lat),lng=Number(b.lng),text=String(b.text||b.rawText||'').trim();
 if(b.lat==null||b.lng==null||b.lat===''||b.lng===''||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||(lat===0&&lng===0))return res.status(400).json({error:'Valid capture GPS required'});
 const heat=/\b(?:very busy|high demand|hotspot)\b/i.test(text)?'HOT':/\b(?:not busy|low demand)\b/i.test(text)?'COOL':/\b(?:busy|moderate demand)\b/i.test(text)?'WARM':'OBSERVED';
 const zone=zoneFor(lat,lng),marketCell=marketCellFor(lat,lng,b.vehicle||'ebike');
 try{const out=await insert('heat_snapshots',{driver_id:driverId,lat,lng,zone,market_cell:marketCell,raw_text:text,heat_level:heat});return res.status(200).json({ok:true,id:out?.[0]?.id,zone,marketCell,heatLevel:heat,locationReceived:true,spatialBasis:'capture_location_only',demandVerified:false})}catch(e){return res.status(500).json({error:e.message})}
}
