import test from 'node:test';import assert from 'node:assert/strict';
import {bar,worth,usualArea} from '../lib-bar.js';import {simpleDecision} from '../api/capture.js';
const s={floor:20,tipShare:.5,basePay:[2,1]},offers=Array.from({length:30},(_,i)=>({payout:6+i%5*2,miles:1+i%3,eta_minutes:15+i%4*5,lat:1,lng:1}));
test('the guarantee lifts base pay, never the tip',()=>{
 assert.equal(worth({payout:5,miles:2,minutes:30},s),11);          // base 4 becomes 10, tip 1
 assert.equal(worth({payout:20,miles:2,minutes:6},s),20);
 assert.equal(worth({payout:5,miles:2,minutes:30},null),5);
});
test('the bar is where taking and waiting are worth the same, and rises with demand',()=>{
 const b=bar(4,offers,s),gain=offers.reduce((n,o)=>n+Math.max(0,worth({payout:o.payout,miles:o.miles,minutes:o.eta_minutes},s)-b.dollarsPerHour*o.eta_minutes/60),0)/30*4;
 assert.ok(Math.abs(gain-b.dollarsPerHour)<.05);assert.ok(bar(6,offers,s).dollarsPerHour>b.dollarsPerHour);
 assert.equal(bar(4,offers.slice(0,10),s),null);assert.equal(bar(0,offers,s),null);
});
test('a poor offer is a skip, a long idle wait does not change that, and the ride back counts',()=>{
 const c={bar:{dollarsPerHour:24,ordersPerHour:4},pay:s,remainingMinutes:300,idleMinutes:0,range:null},go=(p,x={})=>simpleDecision(p,{optimizerContext:{...c,...x}}).decision;
 const poor={payout:5,miles:3,etaMinutes:26},fine={payout:9,miles:2,etaMinutes:20};
 assert.equal(go(poor).verdict,'SKIP');assert.equal(go(poor,{idleMinutes:60}).verdict,'SKIP');
 assert.equal(go(fine).verdict,'TAKE');assert.equal(go(fine,{returnMinutes:12}).verdict,'SKIP');
 assert.equal(go({...poor,isAddOn:true}).verdict,'SKIP');assert.equal(go({payout:8,miles:.3,etaMinutes:9,isAddOn:true}).verdict,'TAKE');assert.equal(simpleDecision({...poor,isAddOn:true},{}).decision.verdict,'TAKE');assert.equal(go(poor,{remainingMinutes:30}).verdict,'TAKE');
 assert.equal(simpleDecision(poor,{acceptanceRate:30,optimizerContext:c}).decision.verdict,'TAKE');
 assert.match(go(poor).reason,/Waiting is worth about \$24/);
});
test('the usual area needs enough offers',()=>{assert.deepEqual(usualArea(offers),{lat:1,lng:1});assert.equal(usualArea(offers.slice(0,5)),null)});
import {opportunity} from '../lib-intelligence.js';
test('the ride back counts only the distance an order adds, and is estimated when the street is unknown',()=>{
 const now=Date.parse('2026-12-23T22:00:00Z'),iso=m=>new Date(now-m*6e4).toISOString(),shift={started_at:iso(600),ended_at:null};
 const offers=Array.from({length:30},(_,i)=>({id:i+1,state:'passed',payout:8,miles:1.5,eta_minutes:18,captured_at:iso(590-i*19),lat:34,lng:-118,offer_kind:'single'}));
 const at=(lat,drop,miles=3)=>opportunity({now,offers,events:[],pings:offers.map(o=>({captured_at:o.captured_at,lat:34,lng:-118,event:'x'})),shifts:[shift],scans:[],logs:[],heatmaps:[],decisions:[],settings:{speed_mid_mph:20,active_speed_level:'mid'},uber:null,fix:{lat,lng:-118}},{payout:8,etaMinutes:18,miles},drop);
 const far={lat:34+3/69,lng:-118},c=at(34,far);assert.ok(c.returnMinutes>=7&&c.returnMinutes<=9);assert.ok(!c.returnGuessed);
 assert.equal(at(34+4/69,far).returnMinutes,0);assert.equal(at(34,{lat:34.005,lng:-118}).returnMinutes,0);
 const g=at(34,null,6);assert.ok(g.returnGuessed&&g.returnMinutes>=4);assert.equal(at(34,null,1).returnMinutes,0);
});
test('an add-on toward an order already in hand is not charged the same ride back',()=>{
 const now=Date.parse('2026-12-23T22:00:00Z'),iso=m=>new Date(now-m*6e4).toISOString(),far={lat:34+3/69,lng:-118};
 const seen=Array.from({length:30},(_,i)=>({id:i+1,state:'passed',payout:8,miles:1.5,eta_minutes:18,captured_at:iso(590-i*19),lat:34,lng:-118,offer_kind:'single'}));
 const go=held=>opportunity({now,offers:[...seen,...held],events:held.map(o=>({offer_id:o.id,event:'accepted',captured_at:o.captured_at})),pings:seen.map(o=>({captured_at:o.captured_at,lat:34,lng:-118,event:'x'})),shifts:[{started_at:iso(600),ended_at:null}],scans:[],logs:[],heatmaps:[],decisions:[],settings:{speed_mid_mph:20,active_speed_level:'mid'},uber:null,fix:{lat:34,lng:-118}},{payout:8,etaMinutes:9,miles:.3,isAddOn:true},far).returnMinutes;
 assert.ok(go([])>=7);assert.equal(go([{id:99,state:'accepted',payout:9,miles:3,eta_minutes:25,captured_at:iso(3),lat:34,lng:-118,dropoff_lat:far.lat,dropoff_lng:far.lng,offer_kind:'single'}]),0);
});
