import test from 'node:test';
import assert from 'node:assert/strict';
import capture,{simpleDecision} from '../api/capture.js';
import action from '../api/action.js';

test('hourly calculation is payout divided by Uber minutes, no invented time',()=>{
 const r=simpleDecision({payout:12,etaMinutes:24,miles:4},{acceptanceRate:80});
 assert.equal(r.rate.dollarsPerHour,30);assert.equal(r.rate.effectiveMinutes,24);assert.equal(r.decision.verdict,'TAKE');
 assert.equal(simpleDecision({payout:3,etaMinutes:30},{acceptanceRate:58}).decision.verdict,'SKIP');
});
function response(){return {code:200,result:null,setHeader(){},status(n){this.code=n;return this},json(r){this.result=r;return this},end(){return this}}}
test('old shortcut decisionOnly actually calls persistence, then actual acceptance and completion',async t=>{
 process.env.CAPTURE_TOKEN='test-token'; process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SECRET_KEY='fake-key';
 const requests=[];t.mock.method(globalThis,'fetch',async(url,opt)=>{const b=JSON.parse(opt.body);requests.push(b);assert.match(url,/rpc\/radar_order$/);return new Response(JSON.stringify({id:'test-order',persisted:true,state:b.p_action==='capture'?'observed':b.p_action==='accepted'?'accepted':'delivered'}),{status:200})});
 const req=body=>({method:'POST',headers:{'x-capture-token':'test-token'},body});
 let res=response();await capture(req({text:'$12.00\n24 min (4 mi) total\nMendocino Farms\nAccept',decisionOnly:true,acceptanceRate:58,lat:'34.01',lng:'-118.4'}),res);assert.equal(res.code,200);assert.equal(res.result.persisted,true);assert.equal(requests[0].p_action,'capture');assert.equal(requests[0].p_offer.eta_minutes,24);assert.equal(requests[0].p_offer.lat,34.01);assert.equal(res.result.gpsReceived,true);
 res=response();await capture(req({text:'Navigate to pickup location',acceptanceRate:58}),res);assert.equal(res.result.state,'accepted');
 res=response();await action(req({state:'finished',offerId:'test-order',lat:34.02,lng:-118.41}),res);assert.equal(res.result.state,'delivered');assert.equal(requests[2].p_id,'test-order');assert.equal(requests[2].p_offer.lng,-118.41);
});
test('database failure cannot masquerade as saved',async t=>{
 process.env.CAPTURE_TOKEN='test-token';process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SECRET_KEY='fake-key';
 t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503}));
 const res=response();await capture({method:'POST',headers:{'x-capture-token':'test-token'},body:{text:'$12.00\n24 min (4 mi) total\nMendocino Farms\nAccept',acceptanceRate:58}},res);
 assert.equal(res.code,503);assert.equal(res.result.persisted,false);assert.equal(res.result.rate.dollarsPerHour,30);
});
import {readGPS} from '../api/_shared.js';
test('shortcut GPS accepts numeric text but rejects blank, null, zero pair, out of range and stale fixes',()=>{
 assert.deepEqual(readGPS({latitude:'34.01',longitude:'-118.4'}),{lat:34.01,lng:-118.4});
 for(const body of [{lat:null,lng:null},{lat:' ',lng:'-118'},{lat:0,lng:0},{lat:91,lng:4},{lat:34,lng:-118,capturedAt:Date.now()-180000}])assert.deepEqual(readGPS(body),{});
});
test('configurable acceptance floor uses 30 by default, not hard-coded 60',()=>{
 const parsed={payout:11,etaMinutes:30};
 assert.equal(simpleDecision(parsed,{acceptanceRate:58}).decision.verdict,'SKIP');
 assert.equal(simpleDecision(parsed,{acceptanceRate:30}).decision.verdict,'TAKE');
 assert.equal(simpleDecision(parsed,{acceptanceRate:58,acceptanceRateFloor:60}).decision.verdict,'TAKE');
});
