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
 assert.equal(go({...poor,isAddOn:true}).verdict,'TAKE');assert.equal(go(poor,{remainingMinutes:30}).verdict,'TAKE');
 assert.equal(simpleDecision(poor,{acceptanceRate:30,optimizerContext:c}).decision.verdict,'TAKE');
 assert.match(go(poor).reason,/Waiting is worth about \$24/);
});
test('the usual area needs enough offers',()=>{assert.deepEqual(usualArea(offers),{lat:1,lng:1});assert.equal(usualArea(offers.slice(0,5)),null)});
