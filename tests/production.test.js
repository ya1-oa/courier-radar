import test from 'node:test';
import assert from 'node:assert/strict';
import stats from '../api/stats.js';
import settings from '../api/settings.js';
import capture,{simpleDecision} from '../api/capture.js';
import action from '../api/action.js';
import {inspectUberScreen} from '../lib-screen.js';
import {workday,shiftClock,idleClock,unionMinutes,periods} from '../lib-shift.js';
import {matrix,calibration,exposureData,evaluateWindow} from '../lib-matrix.js';
import {opportunity} from '../lib-intelligence.js';
import {matchHeat,locate} from '../lib-location.js';
import {forecastEarnings} from '../lib-forecast.js';

const now=Date.parse('2026-12-22T00:00:00Z'),ts=m=>new Date(now-m*60000).toISOString();
const gps={lat:34.06,lng:-118.4};
const sample=()=>({now,shifts:[{started_at:ts(90)}],pings:Array.from({length:91},(_,i)=>({...gps,captured_at:ts(90-i)})),events:[],offers:[80,60,48,15].map((m,i)=>({id:i,captured_at:ts(m),payout:10,miles:2,eta_minutes:13,...gps,state:'rejected'}))});
test('cross-midnight horizon expires until the next LA workday',()=>{
 assert.equal(shiftClock(now).remainingMinutes,540);
 assert.equal(shiftClock(now+10*3600000).remainingMinutes,0);
 assert.equal(workday(now+10*3600000),'2026-12-21');
 assert.equal(workday(now+12*3600000),'2026-12-22');
});
test('stack overlap, cancellation, skip and undo preserve idle clock',()=>{
 assert.equal(unionMinutes([{a:0,b:120000},{a:60000,b:180000}]),3);
 const d=sample();d.offers[0].state='cancelled';d.events.push({offer_id:0,event:'cancelled',captured_at:ts(30)});
 assert.equal(matrix(d).evidence.idleMinutes,30);
 d.offers[1].state='accepted';
 assert.equal(idleClock(ts(90),d.offers,d.events,now).seconds,0);
 assert.equal(periods(['accepted','delivered','undo_delivered'].map((event,i)=>({event,captured_at:ts(30-i*5)})),now)[0].b,now);
});
test('wrapped OCR, competing amounts, elapsed time, extra stop and malformed money',()=>{
 const text='$28.08\nAdd a delivery\n+$4.05\n+ 11 min • + 1.2 mi\nGuaranteed (incl. tip)\nAlfred Coffee\nClifton Way & N Maple\nDr, Beverly Hills\nAccept';
 const o=inspectUberScreen(text).parsed;
 assert.equal(o.destinationText,'Clifton Way & N Maple Dr, Beverly Hills');assert.equal(o.payout,4.05);assert.equal(o.offerKind,'addon');
 assert.equal(inspectUberScreen('$6$\n9 min • 0.3 mi\nAccept').kind,'unknown');
 assert.equal(inspectUberScreen('$5.00\n$28.08\n12 min 1 mi\nAccept').kind,'unknown');
 assert.equal(inspectUberScreen('4 min\n$9\n19 min (2 mi) total\nAccept').parsed.etaMinutes,19);
});
test('no fixed hourly floor or null wait coercion, honour stop time and range',()=>{
 const o={payout:6,etaMinutes:16,miles:1.5};
 assert.equal(simpleDecision(o,{optimizerContext:{alternatives:sample().offers,expectedWaitMinutes:null}},100).decision.verdict,'TAKE');
 assert.equal(simpleDecision(o,{optimizerContext:{remainingMinutes:5}}).decision.verdict,'CHECK');
 assert.equal(simpleDecision(o,{optimizerContext:{range:1}}).decision.verdict,'CHECK');
 const d=sample();d.offers[0].payout=1;
 const c=opportunity(d,o,null);assert.equal(c.alternatives.length,3);assert.ok(c.expectedWaitMinutes>=30);
});
test('availability requires continuous GPS and excludes active time and add-ons',()=>{
 const d=sample();d.events=[{offer_id:0,event:'accepted',captured_at:ts(79)},{offer_id:0,event:'delivered',captured_at:ts(49)}];d.offers[3].offer_kind='addon';
 const x=exposureData(d).sample(gps);assert.equal(x.minutes,60);assert.equal(x.count,2);
 d.pings=d.pings.slice(0,2);assert.equal(matrix(d).action,'GPS_STALE');
 d.pings=sample().pings.slice(-4);assert.equal(matrix(d).action,'SCAN_HEATMAP');
 d.shifts[0].ended_at=ts(1);assert.equal(matrix(d).action,'OFFLINE');
});
test('score only observed windows, count non-overlapping outcomes once',()=>{
 const d=sample(),log={origin_lat:gps.lat,origin_lng:gps.lng,created_at:ts(6),evidence:matrix(d).evidence};
 const scored=evaluateWindow(log,exposureData(d),now);assert.equal(scored.outcome_qualified_offer,false);
 const item={...log,...scored};const c=calibration([item,item]);assert.equal(c.n,1);assert.ok(c.brier>0);assert.notEqual(c.weights[0],c.weights[1]);
 d.pings=d.pings.slice(0,-5);assert.equal(evaluateWindow(log,exposureData(d),now),undefined);
});
test('Monte Carlo is deterministic and refuses sparse evidence',()=>{
 assert.equal(forecastEarnings().status,'insufficient_data');
 const options={orders:Array(10).fill({state:'delivered',payout:10,eta_minutes:12}),model:{verifiedAvailableMinutes:100,pooled:{rate:.04}}};
 const f=forecastEarnings(options);assert.deepEqual(f,forecastEarnings(options));assert.ok(f.p10<=f.median&&f.median<=f.p90);
});
test('unique merchant match only, ambiguous cross streets are withheld',async t=>{
 const m={name:'Red Kitchen',...gps};
 assert.equal(matchHeat(m.name,[],[m],gps)[0].red,false);
 assert.deepEqual(matchHeat(m.name,[m.name],[m,{...m,lat:m.lat+.01}],gps),[]);
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({elements:[{lat:34.06,lon:-118.4},{lat:34.07,lon:-118.4}]})});
 assert.equal(await locate('10 Private St',gps),null);assert.equal(calls,0);
 assert.equal(await locate('Sample St & Maple Ave, Los Angeles',gps),null);assert.equal(calls,1);
});
test('authenticated handlers and persistence with a local transport only',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'fixture',SUPABASE_SECRET_KEY:'fixture',SUPABASE_URL:'https://example.invalid'});
 const rows=sample().offers.map((o,i)=>({...o,captured_at:new Date().toISOString(),state:'delivered',final_payout:[8.04,8.01,5.08,12.03][i]}));
 const calls=[];t.mock.method(globalThis,'fetch',async(url,opt)=>{
  const table=new URL(url).pathname.split('/').pop();calls.push(table);
  if(table==='radar_order')return Response.json({id:'a',state:'delivered',persisted:true});
  if(table==='offers')return Response.json(rows);
  if(table==='recommendation_logs'&&opt.method==='POST')return Response.json([{id:'test'}]);
  return Response.json([]);
 });
 async function send(handler,body,query={}){
  let code,out;
  await handler({headers:{'x-capture-token':'fixture'},method:body?'POST':'GET',body,query},{setHeader(){},status(c){code=c;return this},json(v){out=v},end(){}});
  assert.equal(code,200,JSON.stringify(out));return out;
 }
 assert.equal((await send(stats)).todayCapturedEarnings,33.16);
 assert.equal((await send(settings,null,{resource:'intelligence'})).action,'OFFLINE');
 assert.equal((await send(action,{action:'next'})).verdict,'FINISHED');
 assert.equal((await send(capture,{text:'Finding trips\nCafe',action:'next'})).label,'FINISHED');
 assert.equal((await send(capture,{text:'Finding trips\nCafe'})).kind,'heatmap');
 assert.equal(calls.filter(x=>x==='radar_order').length,2);
});

import feed from '../api/feed.js';
import {nightStyle} from '../dark-map.js';
import {redNearLabel} from '../scanner.js';
import {marketCellFor} from '../lib-network.js';
test('dark base leaves the overlay palette independent and retains readable labels',()=>{
 const style=nightStyle({layers:[{type:'background',id:'bg'},{id:'water',type:'fill','source-layer':'water'},{id:'label',type:'symbol',layout:{'text-field':'{name}'}}]});
 assert.equal(style.layers[0].paint['background-color'],'#10181f');
 assert.equal(style.layers[2].paint['text-halo-color'],'#111b23');
 assert.equal(marketCellFor(null,null),null);
});
test('separate a red Uber pin from an orange pin or background',()=>{
 const box={x0:40,y0:40,x1:90,y1:50};
 const make=(r,g,b)=>new Uint8Array(Array(10000).fill([r,g,b,255]).flat());
 assert.equal(redNearLabel(make(220,88,10),100,100,box),false);
 assert.equal(redNearLabel(make(217,8,54),100,100,box),true);
});
test('compact feed agrees with stats on completed money, no duplicate or open orders',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'fixture',SUPABASE_SECRET_KEY:'fixture',SUPABASE_URL:'https://example.invalid'});
 const orders=[8.04,8.01,5.08,12.03,9,9.54].map((payout,id)=>({id,captured_at:new Date().toISOString(),payout,state:id===5?'observed':'delivered'}));
 t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('/offers?')?orders:[]));
 const request={method:'GET',query:{hours:'168',compact:'1'},headers:{'x-capture-token':'fixture'}};
 const run=async handler=>{let v;await handler(request,{setHeader(){},status(n){assert.equal(n,200);return this},json(d){v=d}});return v};
 const [{summary},s]=await Promise.all([run(feed),run(stats)]);
 assert.equal(summary.todayCapturedEarnings,42.16);assert.equal(summary.todayOrders,5);
 assert.equal(summary.todayCapturedEarnings,s.todayCapturedEarnings);
});
