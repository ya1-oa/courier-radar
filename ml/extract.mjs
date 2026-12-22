// Read-only dataset extraction: node ml/extract.mjs [out.json]
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY in the environment of the machine that runs it. Sends GET requests only.
// Screen text, addresses and tokens are never selected.
import {writeFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {buildDataset} from '../lib-dataset.js';
const {SUPABASE_URL:url,SUPABASE_SECRET_KEY:key}=process.env;
if(!url||!key){console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY.');process.exit(1)}
async function all(path,order){
 const rows=[];
 for(let offset=0;;offset+=1000){
  const r=await fetch(url+'/rest/v1/'+path+'&order='+order+'.asc,id.asc&limit=1000&offset='+offset,{headers:{apikey:key,Authorization:'Bearer '+key}});
  if(!r.ok)throw Error(path.split('?')[0]+' '+r.status);
  const page=await r.json();rows.push(...page);if(page.length<1000)return rows;
 }
}
const [offers,events,presence,shifts,scans]=await Promise.all([
 all('offers?select=id,state,merchant,payout,miles,eta_minutes,final_payout,captured_at,lat,lng,offer_kind,stack_count,is_shop,vehicle','captured_at'),
 all('offer_events?select=id,offer_id,event,captured_at,lat,lng','captured_at'),
 all('presence?select=id,captured_at,lat,lng,event,vehicle','captured_at'),
 all('shifts?select=id,started_at,ended_at,vehicle','started_at'),
 all('recommendation_logs?context=in.(heatmap_observation,zone_scan)&select=id,created_at,origin_lat,origin_lng','created_at')]);
const data=buildDataset({now:Date.now(),offers,events,shifts,scans,pings:presence.filter(p=>!['offline','shift_end'].includes(p.event))});
const out=process.argv[2]||'ml/data/dataset.json';mkdirSync(dirname(out),{recursive:true});writeFileSync(out,JSON.stringify(data));
console.log(JSON.stringify(data.quality,null,1));
