import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {parseCsv,unzip,pair,readHistory,summarize,curve,realPay,topUp} from '../lib-uber.js';
import {exposureData,estimator,calibration} from '../lib-matrix.js';
import {topUpFor} from '../lib-shift.js';
// All people, places and amounts here are invented.
const head='courier_accept_timestamp_local,courier_accept_timestamp_utc,courier_accept_to_pickup_distance_miles,courier_accept_trip_lat,courier_accept_trip_lng,courier_arrival_pickup_timestamp_local,courier_begintrip_lat,courier_begintrip_lng,courier_begintrip_timestamp_local,courier_begintrip_to_dropoff_miles,courier_dropoff_timestamp_local,delivery_status,restaurant_request_timestamp_local';
const row=(d,h,m,mi=1)=>{const p=x=>String(x).padStart(2,'0'),l=(a,b)=>`2026-01-${p(d+(a>23?1:0))} ${p(a%24)}:${p(b)}:00`;return `${l(h,m)},${l(h+8,m)},0.3,34.0,-118.4,${l(h,m+3)},34.0,-118.4,${l(h,m+5)},${mi},${l(h,m+20)},completed,${l(h,m-1)}`};
const files={'courier_trip_details-0.csv':'\ufeff'+[head,row(10,12,10),row(10,12,33,3),row(11,17,5)].join('\n'),
 'driver_payments-0.csv':'amount_local,classification,recognize_timestamp_local,trip_uuid\n3.00,delivery.fare.upfront_base,2026-01-10 12:08:30,a\n4.00,transport.misc.tip,2026-01-10 14:00:00,a\n5.00,delivery.fare.upfront_base,2026-01-10 12:30:00,b\n2.50,delivery.fare.upfront_base,2026-01-11 17:03:00,c\n7.49,eats.fee,2026-01-10 12:00:00,a\n',
 'driver_online_offline-0.csv':'earner_state,begin_timestamp_utc,end_timestamp_utc\nopen,2026-01-10T20:00:00.000Z,2026-01-10T20:10:00.000Z\nenroute,2026-01-10T20:10:00.000Z,2026-01-10T20:30:00.000Z\noffline,2026-01-10T20:53:00.000Z,2026-01-12T01:00:00.000Z\nopen,2026-01-12T01:00:00.000Z,2026-01-12T01:05:00.000Z\nopen,2026-01-12T05:00:00.000Z,2026-01-12T07:00:00.000Z\n',
 'miscellaneous_payments-0.csv':'Date Created,Amount,TYPE,Description\n2026-01-20,50.5,Earnings guarantee,Prop 22 Earnings Guarantees payments for earnings period Dec 29 - Jan 12\n'};
function zip(entries){const parts=[],dir=[];let at=0;for(const [n,t] of Object.entries(entries)){const name=Buffer.from(n),data=deflateRawSync(Buffer.from(t)),l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(8,8);l.writeUInt32LE(data.length,18);l.writeUInt16LE(name.length,26);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(8,10);c.writeUInt32LE(data.length,20);c.writeUInt16LE(name.length,28);c.writeUInt32LE(at,42);parts.push(l,name,data);dir.push(c,name);at+=30+name.length+data.length}const d=Buffer.concat(dir),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(entries).length,10);e.writeUInt32LE(at,16);const b=Buffer.concat([...parts,d,e]);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length)}
test('csv cells keep commas, quotes and line breaks',()=>assert.deepEqual(parseCsv('a,b\r\n"x, ""y""","1\n2"\r\n'),[{a:'x, "y"',b:'1\n2'}]));
test('only trip, pay and online files are opened',async()=>{const o=await unzip(zip({...Object.fromEntries(Object.entries(files).map(([k,v])=>['Uber Data/x/'+k,v])),'Uber Data/Account/profile.csv':'secret'}));assert.deepEqual(Object.keys(o).sort(),Object.keys(files).sort());assert.equal(o['courier_trip_details-0.csv'].replace(/^\ufeff/,''),files['courier_trip_details-0.csv'].slice(1));await assert.rejects(unzip(new ArrayBuffer(40)),/not a zip/)});
test('pairing takes the lowest total, not the first match',()=>assert.deepEqual(pair([[1,2],[1,9]]),[1,0]));
test('payments land on their own trips, local times become real ones, and extra pay keeps its period',()=>{
 const h=readHistory(files);assert.deepEqual(h.trips.map(t=>[t.base,t.tip]),[[3,4],[5,0],[2.5,0]]);assert.equal(h.trips[0].accepted_at,'2026-01-10T20:10:00.000Z');assert.equal(h.trips[0].dropped_at,'2026-01-10T20:30:00.000Z');
 assert.equal(h.online.length,4);assert.deepEqual([h.extra[0].period_start,h.extra[0].period_end,h.extra[0].kind],['2025-12-29','2026-01-12','prop22']);assert.throws(()=>readHistory({}),/missing/);
});
test('the hour curve is higher where waits ended in orders, and real pay adds tips to the guarantee',()=>{
 const s=summarize(readHistory(files)),c=curve(s);assert.equal(s.hours.length,24);assert.ok(c(Date.parse('2026-01-15T20:30:00Z'))>c(Date.parse('2026-01-15T05:30:00Z')));assert.equal(curve({hours:[1]}),null);
 const u={floor:20,tipShare:.5,mile:.37};assert.equal(realPay(6,30,u),13);assert.equal(realPay(40,30,u),40);assert.equal(realPay(6,30,null),6);assert.equal(topUp({payout:6,miles:0,minutes:30},u),7);assert.equal(topUp({payout:100,miles:0,minutes:30},u),0);
});
test('the estimate follows the clock once history is loaded, and is unchanged without it',()=>{
 const NOW=Date.parse('2026-01-15T20:30:00Z'),iso=m=>new Date(NOW-m*60000).toISOString(),hours=Array(24).fill(2);hours[12]=6;const base={now:NOW,offers:[],events:[],scans:[],shifts:[{started_at:iso(60),ended_at:null}],pings:Array.from({length:61},(_,i)=>({captured_at:iso(60-i),lat:34,lng:-118.4,event:'heartbeat'}))};
 const at=(uber,now)=>estimator({data:exposureData({...base,uber}),learning:calibration([]),now,block:'LUNCH'})({lat:34,lng:-118.4}).lambda;
 const lunch=at({hours},NOW),evening=at({hours},NOW+5*3600000);assert.ok(lunch>2.5*evening&&lunch<6);assert.equal(at(null,NOW),at(undefined,NOW));
});
test("today's top-up counts overlapping orders once",()=>{
 const NOW=Date.parse('2026-01-15T23:00:00Z'),iso=m=>new Date(NOW-m*60000).toISOString(),o=(id,p)=>({id,state:'delivered',payout:p,miles:1,eta_minutes:20,captured_at:iso(100)}),e=(id,a,b)=>[{offer_id:id,event:'accepted',captured_at:iso(a)},{offer_id:id,event:'delivered',captured_at:iso(b)}];
 assert.equal(topUpFor([o('a',6),o('b',4)],[...e('a',90,60),...e('b',80,30)],{floor:20,tipShare:.5,mile:.4},NOW),15.8);assert.equal(topUpFor([],[],{floor:20,tipShare:.5,mile:.4},NOW),null);
});
