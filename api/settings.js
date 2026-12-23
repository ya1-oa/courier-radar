import {tick} from '../lib-tick.js';
import {evaluate,loadInputs} from '../lib-intelligence.js';
import {waitSpot} from '../lib-matrix.js';
import { cors, requireToken, dbConfigured, select, upsert, insert, patch, bodyOf, readGPS } from './_shared.js';

const defaults={vehicle:'ebike',target_dph:35,speed_low_mph:12,speed_mid_mph:16,speed_high_mph:20,active_speed_level:'high',service_overhead_minutes:4.5,acceptance_rate_current:null,acceptance_rate_floor:30};

function clean(body={}){
  const vehicle=['ebike','bike','car'].includes(body.vehicle)?body.vehicle:'ebike';
  const target=Math.max(10,Math.min(150,Number(body.target_dph ?? body.target ?? 35)));
  const low=Math.max(3,Math.min(40,Number(body.speed_low_mph ?? 12)));
  const mid=Math.max(3,Math.min(40,Number(body.speed_mid_mph ?? 16)));
  const high=Math.max(3,Math.min(40,Number(body.speed_high_mph ?? 20)));
  const level=['low','mid','high'].includes(body.active_speed_level)?body.active_speed_level:'high';
  const overhead=Math.max(0,Math.min(30,Number(body.service_overhead_minutes ?? 4.5)));
  const arRaw=body.acceptance_rate_current,arCurrent=arRaw==null||arRaw===''?null:Math.max(0,Math.min(100,Number(arRaw))),arFloor=Math.max(0,Math.min(100,Number(body.acceptance_rate_floor ?? 30)));return {vehicle,target_dph:target,speed_low_mph:low,speed_mid_mph:mid,speed_high_mph:high,active_speed_level:level,service_overhead_minutes:overhead,acceptance_rate_current:Number.isFinite(arCurrent)?arCurrent:null,acceptance_rate_floor:arFloor};
}

export default async function handler(req,res){
  cors(res); if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method==='POST'&&req.query?.resource==='minute'){
    try{return await tick(req,res)}catch(e){console.error('Minute evaluation',e.message);return res.status(503).json({error:'Minute evaluation failed'})}
  }
  const driverId=requireToken(req,res); if(!driverId)return;
  if(!dbConfigured())return res.status(503).json({error:'Supabase is not configured'});
  try{
    if(req.method==='GET'&&req.query?.resource==='intelligence')return res.status(200).json(await evaluate(driverId));
    if(req.query?.resource==='wait'){
      if(req.method!=='POST')return res.status(405).json({error:'POST only'});
      const gps=readGPS(await bodyOf(req)),now=Date.now(),near=gps.lat==null?null:'restaurant_merchants?active=eq.true&lat=gte.'+(gps.lat-.05)+'&lat=lte.'+(gps.lat+.05)+'&lng=gte.'+(gps.lng-.06)+'&lng=lte.'+(gps.lng+.06)+'&select=name,lat,lng,amenity&order=id&limit=1000';
      const [input,merchants]=await Promise.all([loadInputs(driverId,now,gps.lat==null?undefined:gps),near?select(near).catch(()=>[]):[]]);
      const answer=waitSpot({...input,merchants});
      // Kept so the answer can be checked against what happened next. A failed save must not hide the answer.
      await insert('recommendation_logs',{driver_id:driverId,context:'wait_request',action:answer.action,reason:answer.reason,origin_lat:gps.lat??null,origin_lng:gps.lng??null,target_lat:answer.target?.lat??null,target_lng:answer.target?.lng??null,evidence:{target:answer.target}}).catch(()=>{});
      return res.status(200).json(answer);
    }
    if(String(req.query?.resource||'')==='dispatch'){
      if(req.method==='GET'){const rows=await select('driver_settings?driver_id=eq.'+driverId+'&limit=1&select=dispatch_policy');return res.status(200).json({policy:rows?.[0]?.dispatch_policy||{}})}
      if(req.method==='POST'){
       const b=await bodyOf(req),date=/^\d{4}-\d{2}-\d{2}$/.test(String(b.calibrationDay||''))?b.calibrationDay:'2026-09-29';
       const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(b.stopTime||''))?b.stopTime:'01:00';
       const battery=b.batteryMiles==null||b.batteryMiles===''?null:Number(b.batteryMiles);
       if(battery!==null&&(!Number.isFinite(battery)||battery<0||battery>100))return res.status(400).json({error:'Battery range must be 0–100 miles or empty'});
       const [old]=await select('driver_settings?driver_id=eq.'+driverId+'&select=dispatch_policy&limit=1');
       const dailyGoal=Number(b.dailyGoal??old?.dispatch_policy?.dailyGoal??200);
       if(!(dailyGoal>0&&dailyGoal<=10000))return res.status(400).json({error:'Invalid daily goal'});
       const policy={...old?.dispatch_policy,dailyGoal,calibrationDay:date,stopTime:time,batteryMiles:battery,batteryRecordedAt:battery==null?null:new Date().toISOString()};
       await upsert('driver_settings',{driver_id:driverId,dispatch_policy:policy,updated_at:new Date().toISOString()},'driver_id');
       return res.status(200).json({ok:true,policy});
      }
      return res.status(405).json({error:'GET or POST only'});
    }
    if(req.method==='GET' && String(req.query?.resource||'')==='recommendations'){
      const result=await evaluate(driverId);
      return res.status(200).json({recommendations:result.history,learning:result.evidence.learning});
    }
    if(req.method==='POST' && String(req.query?.resource||'')==='recommendation'){const b=await bodyOf(req),n=v=>{if(v==null||v==='')return null;const x=Number(v);return Number.isFinite(x)?x:null},row={driver_id:driverId,context:'ui_'+String(b.context||'live').slice(0,29),action:String(b.action||'').slice(0,80)||null,zone_type:String(b.zoneType||'').slice(0,40)||null,target_label:String(b.targetLabel||'').slice(0,180)||null,target_lat:n(b.targetLat),target_lng:n(b.targetLng),origin_lat:n(b.originLat),origin_lng:n(b.originLng),distance_miles:n(b.distanceMiles),confidence:n(b.confidence),score:n(b.score),reason:String(b.reason||'').slice(0,800)||null,idle_minutes:n(b.idleMinutes),time_block:String(b.timeBlock||'').slice(0,40)||null,source:String(b.source||'').slice(0,180)||null,evidence:b.evidence&&typeof b.evidence==='object'?b.evidence:{}};const out=await insert('recommendation_logs',row);return res.status(200).json({ok:true,id:out?.[0]?.id||null})}
    if(req.method==='GET'){
      const rows=await select(`driver_settings?driver_id=eq.${driverId}&limit=1&select=*`);
      return res.status(200).json({settings:{...defaults,...(rows?.[0]||{})}});
    }
    if(req.method==='POST'){
      const body=await bodyOf(req),row={driver_id:driverId,...clean(body),updated_at:new Date().toISOString()};
      const out=await upsert('driver_settings',row,'driver_id');
      return res.status(200).json({ok:true,settings:out?.[0]||row});
    }
    return res.status(405).json({error:'GET/POST only'});
  }catch(error){console.error('Settings '+(req.query?.resource||''),error.message);return res.status(500).json({error:error.message})}
}
