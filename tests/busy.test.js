import test from 'node:test';
import assert from 'node:assert/strict';
import {toWeek,lookUp,step,BATCH} from '../lib-busy.js';
import handler from '../api/heat.js';
const days=(f=(d,i)=>i)=>Array.from({length:7},(_,d)=>({day_info:{day_int:d},day_raw:Array.from({length:24},(_,i)=>f(d,i))}));
const good=(o={})=>Response.json({status:'OK',analysis:days(),venue_info:{venue_id:'v1',venue_name:'Place',venue_lat:1,venue_lng:1,...o}});
const place={name:'Place',address:'Somewhere',lat:1,lng:1};
test('a BestTime day starts at 6 AM and ends the next morning',()=>{
 const w=toWeek(days((d,i)=>d*10+(i>=18?5:0)));
 assert.equal(w[0][6],0);assert.equal(w[0][23],0);assert.equal(w[1][0],5,'Monday 24:00 is Tuesday 00:00');assert.equal(w[0][5],65,'Monday 5 AM comes from Sunday');assert.ok(w.flat().every(v=>v!==null));
 assert.equal(toWeek(days().slice(1)),null);assert.equal(toWeek([{day_info:{day_int:0},day_raw:[1]}]),null);assert.equal(toWeek(undefined),null);
});
test('either spelling of longitude is read, and another branch is not accepted',async()=>{
 assert.equal((await lookUp(place,'k',async()=>good({venue_lng:undefined,venue_lon:1}))).row.status,'done');
 const far=(await lookUp(place,'k',async()=>good({venue_lat:2}))).row;assert.equal(far.status,'failed');assert.match(far.note,/different branch/);assert.equal(far.week,undefined);
});
test('it stops, without marking the place as failed, when the next one would fail too',async()=>{
 for(const r of [new Response('{}',{status:401}),new Response('{}',{status:429}),new Response('x',{status:503}),Response.json({status:'Error',message:'Not enough credits'},{status:400})])assert.ok((await lookUp(place,'k',async()=>r)).stop);
 assert.ok((await lookUp(place,'k',async()=>{throw Error('no network')})).stop);
 assert.equal((await lookUp(place,'k',async()=>Response.json({status:'Error',message:'Venue not found'},{status:404}))).row.status,'failed');
});
const store=n=>{const rows=Array.from({length:n},(_,i)=>({...place,rank:i+1,status:'waiting'}));return {rows,select:async()=>rows.map(r=>({...r})),patch:async(q,b)=>Object.assign(rows[Number(/rank=eq\.(\d+)/.exec(q)[1])-1],b)}};
test('it works through the list in small steps, and never pays for the same place twice',async()=>{
 const db=store(BATCH+2);let calls=0;const get=async()=>{calls++;return good()},go=()=>step({key:'k',driver:'d',db,get});
 let r=await go();assert.deepEqual([r.done,r.waiting],[BATCH,2]);r=await go();r=await go();assert.deepEqual([r.done,r.waiting,calls],[BATCH+2,0,BATCH+2]);
});
test('without a key, or when only asked how it stands, nothing is bought',async()=>{
 const db=store(2),get=()=>assert.fail('called BestTime');
 assert.deepEqual(await step({key:'',driver:'d',db,get}),{ready:false,total:2,done:0,failed:0,waiting:2,stopped:null});
 assert.equal((await step({key:'k',driver:'d',db,run:false,get})).waiting,2);
});
test('the address needs the capture token',async()=>{
 process.env.CAPTURE_TOKEN='t';const res={setHeader(){},status(c){this.code=c;return this},json(b){this.body=b;return this}};
 await handler({method:'POST',headers:{},query:{resource:'busyness'},body:{run:true}},res);assert.equal(res.code,401);
});
