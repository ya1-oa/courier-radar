import test from 'node:test';import assert from 'node:assert/strict';
import {orderMinutes,prepareValue,prepareWhere,pull,spotFactor} from '../lib-team.js';import {share} from '../lib-when.js';import {simpleDecision} from '../api/capture.js';
const pack=v=>Buffer.from(new Int16Array(v.map(x=>Math.round(x*4096))).buffer).toString('base64'),tiny=v=>Buffer.from(new Int8Array(v.map(x=>x*32)).buffer).toString('base64'),now=Date.parse('2026-12-23T20:00:00Z');
const grid=Array.from({length:9},(_,i)=>i%3-1),where={version:1,home:[34,-118],side:1,step:[.01,.01],times:[12],usual:0,grid:tiny(grid)};
const value={version:1,at:[1],hidden:0,nets:[pack([1,0])],mean:[2],std:[1],middle:20,table:pack(Array(168).fill(0)),probe:[[[0,3],30]]};
test('a spot is compared with the usual one, smoothly, and never moves the rate by more than a fifth',()=>{
 const m=prepareWhere({version:'a',artifact:where});assert.ok(Math.abs(pull(m,{lat:34,lng:-117.995},now)-.5)<.01);assert.equal(pull(m,{lat:35,lng:-118},now),null);
 assert.equal(spotFactor(m,{lat:35,lng:-118},now),1);assert.ok(Math.abs(spotFactor(m,{lat:34,lng:-117.9901},now,9)-Math.exp(.2))<1e-9);assert.equal(spotFactor(null,{lat:34,lng:-118},now),1);
 assert.throws(()=>prepareWhere({version:'a',artifact:{...where,grid:tiny([1])}}),/wrong size/);
});
test('order time mixes both estimates and leaves unusual orders to Uber',()=>{
 const m=prepareValue({version:'a',artifact:value}),o={payout:8,miles:3,etaMinutes:20};
 assert.deepEqual(orderMinutes(m,o,now),{minutes:23,net:30,say:.3});assert.equal(orderMinutes(m,{...o,etaMinutes:10},now).minutes,11.8);
 assert.equal(orderMinutes(m,{...o,isShop:true},now).minutes,20);assert.equal(orderMinutes(null,o,now).minutes,20);
 assert.throws(()=>prepareValue({version:'a',artifact:{...value,probe:[[[0,3],50]]}}),/self-check/);
 const c={bar:{dollarsPerHour:22,ordersPerHour:4},pay:null,remainingMinutes:300},go=t=>simpleDecision({payout:8,miles:3,etaMinutes:20},{optimizerContext:{...c,time:t}}).decision;
 assert.equal(go(undefined).verdict,'TAKE');assert.equal(go({minutes:23,net:30}).verdict,'SKIP');
});
test('a few checks move nobody',()=>{
 const l=n=>Array.from({length:n},(_,i)=>({created_at:new Date(now+i*6e5).toISOString(),outcome_evaluated_at:'x',outcome_qualified_offer:false,evidence:{net:{id:'a',netP5:.4,mathP5:.2}}}));
 assert.equal(share(l(29),'a').say,.5);assert.ok(share(l(30),'a').say<.5);
});
