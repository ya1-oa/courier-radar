import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluate} from '../lib-intelligence.js';
import {synthesize,postgrest} from './support/synthetic.js';
const NOW=Date.parse('2026-12-10T03:00:00Z');
test('a forecast followed by an offer is scored with the offer uuid, and a refused save never stops the model',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'x',SUPABASE_SECRET_KEY:'x',SUPABASE_URL:'https://synthetic.invalid'});t.mock.timers.enable({apis:['Date'],now:NOW});
 const db=synthesize({now:NOW,days:4,modelDays:0}),plain=postgrest(db);
 // One forecast five seconds before each recorded offer, made where that offer arrived.
 db.recommendation_logs=db.offers.filter(o=>o.lat!=null).map((o,i)=>({id:i+1,driver_id:o.driver_id,context:'minute_model',action:'STAY',created_at:new Date(Date.parse(o.captured_at)-5000).toISOString(),origin_lat:o.lat,origin_lng:o.lng,outcome_evaluated_at:null,evidence:{version:'matrix-4',next5Probability:.2,minuteKey:'k'+i}}));
 const patches=[];t.mock.method(console,'error',()=>{});
 t.mock.method(globalThis,'fetch',async(u,o={})=>{if(o.method!=='PATCH')return plain.fetcher(u,o);patches.push(JSON.parse(o.body));return new Response('{"code":"22P02"}',{status:400})});
 const out=await evaluate('d',NOW);
 assert.ok(patches.some(p=>p.outcome_offer_id&&p.outcome_qualified_offer),'the case must include a real match');
 assert.ok(out.action);assert.ok(out.history.every(h=>h.outcome===undefined||h.outcome===null));
 assert.match(readFileSync(new URL('../supabase/migrations/20261222225000_outcome_offer_id_uuid.sql',import.meta.url),'utf8'),/outcome_offer_id type uuid/);
});
