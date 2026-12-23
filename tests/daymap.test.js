import test from 'node:test';
import assert from 'node:assert/strict';
import {trail,stops,pickupFor,dayMap} from '../lib-daymap.js';
import {crossing,locate,locateMissed} from '../lib-location.js';
import {arc,trailFeatures,joinHere} from '../map.js';
const T=Date.parse('2026-01-10T20:00:00Z'),at=m=>new Date(T+m*60000).toISOString(),p=(m,dy=0,event='heartbeat')=>({captured_at:at(m),lat:34+dy,lng:-118.4,event});
test('the trail joins close readings, breaks at gaps and drops a jump there and back',()=>{
 const t=trail([p(-5),p(0),p(1,.002),p(2,.004),p(30,.005),p(31,.007)],T);
 assert.equal(t.lines.length,2);assert.equal(t.lines[0].length,3);assert.equal(t.points,5);assert.ok(Math.abs(t.miles-.41)<.03,t.miles);
 const jump=trail([p(0),p(1,.002),p(1.2,.5),p(1.4,.003)],T);assert.ok(jump.lines.flat().every(q=>q[1]<34.1));
 const f=trailFeatures(t.lines);assert.equal(f.filter(x=>x.properties.gap).length,1);assert.equal(f.at(-1).properties.age,1);assert.deepEqual(trailFeatures([]),[]);
});
test('finished stops stay, an undone one goes, and one without GPS is not placed',()=>{
 const o=[{id:'a',merchant:'Green Bowl',payout:9,state:'delivered'},{id:'b',merchant:'X',merchants:['One','Two'],stack_count:2,payout:18,state:'delivered'}];
 const e=(offer_id,event,m,x={})=>({offer_id,event,captured_at:at(m),lat:34,lng:-118.4,...x});
 const s=stops(o,[e('a','picked_up',1),e('a','delivered',2),e('a','undo_delivered',3,{lat:null}),e('a','delivered',9),e('b','dropoff',11,{stop:2}),e('b','delivered',12,{stop:1,lng:null})],T);
 assert.deepEqual(s.map(x=>[x.id,x.kind,x.at,x.merchant]),[['a','pickup',at(1),'Green Bowl'],['a','dropoff',at(9),'Green Bowl'],['b','dropoff',at(11),'Two']]);
});
test('a pickup is the nearest branch, and only within the trip',()=>{
 const m=[{name:'Green Bowl',lat:34.01,lng:-118.4},{name:'Green Bowl',lat:34.3,lng:-118.4}],o={lat:34,lng:-118.4,miles:2};
 assert.equal(pickupFor('Green Bowl (Downtown)',o,m).lat,34.01);assert.equal(pickupFor('Green Bowl',{...o,lat:35},m),null);assert.equal(pickupFor(null,o,m),null);
 const d=dayMap({offers:[{id:'a',state:'accepted',merchant:'Green Bowl',captured_at:at(0),...o}],events:[],presence:[],merchants:m,since:T,now:T});assert.equal(d.pickups.a.length,1);assert.deepEqual(d.lines,[]);
});
test('screen reader slips in a cross street are repaired before the lookup',()=>{
 assert.equal(crossing('Oak Ave & Elm Blva, Los Angeles'),'Oak Ave & Elm Blvd');assert.equal(crossing('Maple PI & Ash Ave, Los Angeles'),'Maple Pl & Ash Ave');
 assert.equal(crossing('Green Bowl (Downtown) Oak St & S Elm Blvd, Los Angeles'),'Oak St & S Elm Blvd');assert.equal(crossing('Oak St & W llth St, Los'),'Oak St & W 11th St');
});
test('a corner seen before is found without asking anyone, and a missed one is retried and saved',async t=>{
 let calls=0;const f=t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json([])});
 const seen=[{dropoff_text:'Oak Ave & Elm St, Los Angeles',dropoff_lat:34.01,dropoff_lng:-118.4}];
 assert.equal((await locate('Oak Ave & Elm St,',{lat:34,lng:-118.4},seen,2)).source,'prior_match');assert.equal(calls,0);
 Object.assign(process.env,{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});const sent=[];
 f.mock.mockImplementation(async(u,o={})=>{u=String(u);sent.push([o.method||'GET',u,o.body]);
  if(u.includes('overpass'))return Response.json({elements:[{lat:34.012,lon:-118.401}]});
  if(o.method==='PATCH')return Response.json([{id:'n'}]);
  return Response.json(u.includes('dropoff_lat=is.null')?[{id:'n',state:'accepted',lat:34,lng:-118.4,miles:2,vehicle:'ebike',dropoff_text:'Pine Rd & Ash Ave, Los Angeles'}]:[])});
 assert.equal(await locateMissed('d',T),true);const q=decodeURIComponent(sent.find(x=>x[1].includes('overpass'))[2]);assert.match(q,/Pi\[nñ\]e Road/);assert.doesNotMatch(q,/34\.000|118\.400/);
 assert.equal(JSON.parse(sent.find(x=>x[0]==='PATCH')[2]).dropoff_lat,34.012);
});
test('the planned path starts and ends exactly on its points',()=>{const a=arc([0,0],[1,1]);assert.deepEqual(a[0],[0,0]);assert.deepEqual(a.at(-1),[1,1])});
test('the newest reading does not bridge a gap with a solid line',()=>{const l=[[[-118.4,34,T],[-118.4,34.002,T+6e4]]];assert.equal(joinHere(l,[-118.4,34.003],T+9e4).length,1);assert.equal(joinHere(l,[-118.4,34.05],T+9e4).length,2);assert.equal(joinHere(l,[-118.4,34.003],T+36e5).length,2);assert.deepEqual(joinHere([],[0,0]),[])});
