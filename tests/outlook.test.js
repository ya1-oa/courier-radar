import test from 'node:test';
import assert from 'node:assert/strict';
import {exposureData,matrix,outlook,waitSpot,MOVE_GAIN} from '../lib-matrix.js';
import {synthesize} from './support/synthetic.js';
const NOW=Date.parse('2026-12-10T03:00:00Z'),M=60000,db=synthesize({now:NOW,days:10,modelDays:0});
const input=now=>{
 const offers=db.offers.filter(o=>Date.parse(o.captured_at)<now).map(o=>['accepted','arrived','picked_up'].includes(o.state)?{...o,state:'delivered'}:o),last=db.presence.filter(p=>Date.parse(p.captured_at)<now).at(-1);
 return {now,offers,events:db.offer_events,pings:db.presence.filter(p=>Date.parse(p.captured_at)<now),shifts:db.shifts.map(s=>s.ended_at?s:s),scans:[],logs:[],heatmaps:[],fix:{lat:last.lat,lng:last.lng},settings:{dispatch_policy:{stopTime:'23:30'}}};
};
const i=input(NOW),data=exposureData(i),r=matrix(i,data),o=outlook(i,data,r);
test('the outlook starts at the live estimate and silence only lowers it',()=>{
 assert.ok(o,'the case must produce an outlook');assert.ok(Math.abs(o.steps[0].p5-r.evidence.current.p5)<1e-4);
 r.evidence.current.models.forEach((m,j)=>assert.ok(Math.abs(o.steps[0].models[j]-m.p5)<1e-4));
 o.steps.slice(1).forEach((s,j)=>assert.ok(s.models[0]<o.steps[j].models[0],'local estimate must fall with more silence'));
});
test('its stay or go agrees with Where should I wait, and the move time is the first step that pays',()=>{
 const s=o.steps[0],go=s.go&&s.go.worth>=s.stay+MOVE_GAIN;assert.equal(waitSpot(i,data).action,go?'GO':'STAY');
 const first=o.steps.find(s=>s.go&&s.go.worth>=s.stay+MOVE_GAIN);assert.equal(o.moveIn,first?first.k:null);
});
test('no outlook without a position or during a delivery',()=>{
 assert.equal(outlook(i,data,{...r,pos:null}),null);
 const busy={...i,offers:[...i.offers,{id:'x',state:'accepted',payout:8,eta_minutes:20,captured_at:new Date(NOW-M).toISOString(),lat:i.fix.lat,lng:i.fix.lng}]};assert.equal(outlook(busy,data,r),null);
});

test('pay is learned from every readable offer, but how often they come only from idle time',async()=>{
 const {pricedOffers,exposureData:exposure,estimator,calibration}=await import('../lib-matrix.js');
 const iso=m=>new Date(NOW-m*60000).toISOString(),o=(id,m,payout,x={})=>({id,captured_at:iso(m),payout,eta_minutes:20,lat:34,lng:-118.4,state:'passed',...x});
 const list=[o('a',50,8),o('b',49,8),o('c',5000,20),o('d',40,9,{offer_kind:'addon'}),o('e',30,0)];
 assert.deepEqual(pricedOffers(list).map(x=>x.id),['c','a']);
 const pings=Array.from({length:61},(_,i)=>({captured_at:iso(60-i),lat:34,lng:-118.4,event:'heartbeat'}));
 const d=exposure({now:NOW,offers:list,events:[],pings,shifts:[{started_at:iso(60),ended_at:null}],scans:[]});
 const m=estimator({data:d,learning:calibration([]),now:NOW,block:'LUNCH'})({lat:34,lng:-118.4});
 assert.equal(m.count,2);assert.equal(m.avg,14);
});
