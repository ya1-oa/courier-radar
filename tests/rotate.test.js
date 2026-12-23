import test from 'node:test';
import assert from 'node:assert/strict';
import {clusters,satFor,nextStop} from '../lib-rotate.js';
const NOW=Date.parse('2026-01-10T20:00:00Z'),ago=m=>new Date(NOW-m*60000).toISOString(),A={lat:34,lng:-118.4},B={lat:34.015,lng:-118.4},C={lat:34,lng:-118.38};
const block=(p,n,name)=>Array.from({length:n},(_,i)=>({name:name+i,lat:p.lat+(i%5)*.0004,lng:p.lng+Math.floor(i/5)*.0004,amenity:'restaurant'}));
const merchants=[...block(A,40,'a'),...block(B,30,'b'),...block(C,25,'c'),...block({lat:34.03,lng:-118.4},6,'few')];
const data=(rows={})=>({sample:p=>!p?{count:20,minutes:600}:Math.abs(p.lat-B.lat)<.005?rows.b||{count:0,minutes:0}:rows.c||{count:0,minutes:0}});
const at=(p,...m)=>m.map(x=>({captured_at:ago(x),...p})),base={pos:A,merchants,data:data(),now:NOW,travel:d=>Math.ceil(60*d*1.25/16)};
test('clusters are dense, apart and named',()=>{const c=clusters(merchants,A);assert.deepEqual(c.map(x=>x.zone[0]),['a','b','c']);assert.ok(c.every(x=>x.restaurants>=20))});
test('time at a spot stops at the last reading away from it',()=>{assert.equal(satFor([...at(A,1,8,14),...at(B,20)],A,NOW),14);assert.equal(satFor([],A,NOW),0)});
test('it stays put until the spot has really been quiet',()=>{
 assert.equal(nextStop({...base,idleMinutes:8,pings:at(A,1,14)}),null);assert.equal(nextStop({...base,idleMinutes:30,pings:[...at(A,1,4),...at(B,9)]}),null);
 const n=nextStop({...base,idleMinutes:15,pings:at(A,1,14)});assert.equal(n.action,'TRY');assert.match(n.reason,/Quiet for 15 min.*not waited there yet.*not a sure thing/);assert.equal(n.target.zone[0],'b');
});
test('a better record moves a cluster up, a recent visit takes it out, and no restaurants list means no answer',()=>{
 const quiet={...base,idleMinutes:15,pings:at(A,1,14)};
 assert.equal(nextStop({...quiet,data:data({c:{count:9,minutes:60}})}).target.zone[0],'c');
 assert.equal(nextStop({...quiet,pings:[...at(A,1,14),...at(B,30)]}).target.zone[0],'c');assert.equal(nextStop({...quiet,merchants:[]}),null);
});
test('somewhere with almost no restaurants is left at once',()=>{const n=nextStop({...base,pos:{lat:34.02,lng:-118.375},idleMinutes:0,pings:[]});assert.match(n.reason,/^Few restaurants/);assert.ok(n.target.distance>.35)});
