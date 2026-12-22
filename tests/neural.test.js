import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepare,predict,shadow,shadowScore,unfamiliar} from '../lib-neural.js';
import {buildDataset,clean,featuresAt,historyOf,FEATURES} from '../lib-dataset.js';
import {located} from '../lib-exposure.js';
import {evaluate} from '../lib-intelligence.js';
import {neural} from '../lib-terminal.js';
import {synthesize,postgrest} from './support/synthetic.js';
import {fakeModel} from './support/model.js';
const NOW=Date.parse('2026-12-10T03:00:00Z'),M=60000,db=synthesize({now:NOW,days:4,modelDays:0});
const input=(now=NOW)=>({now,offers:db.offers,events:db.offer_events,pings:db.presence,shifts:db.shifts,scans:[]});
test('a stored network must reproduce its own answers and match the feature schema',()=>{
 const a=fakeModel();assert.equal(prepare(a).members.length,3);
 const bent=structuredClone(a);bent.probe.offer.out[0]+=.01;assert.throws(()=>prepare(bent),/Self-check failed for offer/);
 assert.throws(()=>prepare({...a,schema:'other'}),/expects/);
 const short=structuredClone(a);short.members[0].weights=short.members[0].weights.slice(0,-8);assert.throws(()=>prepare(short));
});
test('inputs outside training fall back to the statistical value',()=>{
 const a=fakeModel(),h=historyOf(input()),x=featuresAt('arrival',{t:NOW,pos:db.presence.at(-1),runStart:NOW-10*M},h);
 a.range.arrival=[x.map(v=>v-1),x.map(v=>v+1)];const m=prepare(a),near=predict(m,'arrival',x);
 assert.deepEqual(near.outside,[]);assert.equal(near.value,near.neural);assert.notEqual(near.neural,near.base);
 const far=[...x];far[0]+=100;assert.deepEqual(unfamiliar(m,'arrival',far),['east']);const p=predict(m,'arrival',far);assert.equal(p.value,p.base);
});
test('features use nothing at or after the prediction time',()=>{
 const t=NOW-26*60*M,full=historyOf(input()),cut=l=>l.filter(x=>Date.parse(x.captured_at)<t),past=historyOf({now:t,offers:cut(db.offers),events:cut(db.offer_events),pings:cut(db.presence),scans:[],shifts:db.shifts.filter(s=>Date.parse(s.started_at)<t).map(s=>({...s,ended_at:s.ended_at&&Date.parse(s.ended_at)<t?s.ended_at:null}))});
 for(const kind of ['arrival','offer']){const c={t,pos:db.presence[0],runStart:t-5*M};assert.deepEqual(featuresAt(kind,c,full),featuresAt(kind,c,past),kind)}
});
test('dataset rows are ordered, grouped by workday, and never call unknown time quiet',()=>{
 const d=buildDataset(input()),q=d.quality;
 for(const k of Object.keys(FEATURES)){assert.ok(d.rows[k].length,k);d.rows[k].forEach((r,i)=>{assert.equal(r.x.length,FEATURES[k].length);assert.ok(r.x.every(Number.isFinite));if(i)assert.ok(r.t>=d.rows[k][i-1].t)})}
 const minutes=d.rows.arrival.reduce((s,r)=>s+r.minutes,0);assert.ok(Math.abs(minutes-q.idleHours*60)<q.idleHours);assert.equal(d.rows.arrival.reduce((s,r)=>s+r.y,0),q.arrivals);
});
test('cleaning drops misreads and repeats, and half a coordinate is no location',()=>{
 const o=(id,m,x={})=>({id,captured_at:new Date(NOW-m*M).toISOString(),payout:9,eta_minutes:20,state:'observed',offer_kind:'single',merchant:'A',...x});
 const c=clean({now:NOW,events:[],offers:[o(1,60),o(2,55,{state:'delivered'}),o(3,50,{payout:null}),o(4,45,{payout:140,eta_minutes:10})]});
 assert.deepEqual([c.offers.map(x=>x.id),c.dropped],[[2],{unreadable:1,implausible:1,duplicate:1}]);
 assert.equal(located({lat:34.01,lng:null}),false);const x=featuresAt('offer',{t:NOW,pos:{lat:34.01,lng:null}},historyOf(input()));assert.deepEqual(x.slice(0,3),[0,0,0]);
});
test('shadow mode records a forecast and cannot change the decision',async t=>{
 const keys={CAPTURE_TOKEN:'x',SUPABASE_SECRET_KEY:'x',SUPABASE_URL:'https://synthetic.invalid'};Object.assign(process.env,keys);
 t.mock.timers.enable({apis:['Date'],now:NOW});const plain=await run(postgrest(db),'a');
 const row={driver_id:'*',version:'v',status:'challenger',passed:false,created_at:'2026-01-01',artifact:fakeModel()},withModel=await run(postgrest({...db,ml_models:[row]}),'b');
 const broken=await run(postgrest({...db,ml_models:[{...row,artifact:{...row.artifact,schema:'old'}}]}),'c');
 assert.equal(plain.evidence.neural,undefined);assert.equal(broken.evidence.neural,undefined);
 assert.notEqual(withModel.evidence.next5Probability,null,'the case must reach the model');assert.equal(withModel.evidence.neural.mode,'shadow');
 delete withModel.evidence.neural;const same=r=>JSON.stringify([r.action,r.reason,r.evidence]);assert.equal(same(withModel),same(plain));assert.equal(same(broken),same(plain));
 async function run(api,driver){const f=t.mock.method(globalThis,'fetch',api.fetcher);t.mock.method(console,'error',()=>{});try{return await evaluate(driver,NOW)}finally{f.mock.restore()}}
});
test('live scoring counts each window once and needs a real outcome',()=>{
 const at=m=>new Date(NOW+m*M).toISOString(),s=shadowScore([{created_at:at(0),scored:at(6),y:true,np:.5,sp:.2},{created_at:at(2),scored:at(8),y:true,np:.9,sp:.2},{created_at:at(6),scored:null,y:null,np:.5,sp:.2},{created_at:at(7),scored:at(13),y:false,np:.1,sp:.2}]);
 assert.equal(s.windows,2);assert.ok(Math.abs(s.neural-.13)<1e-9);assert.ok(Math.abs(s.statistical-.34)<1e-9);assert.equal(shadowScore([]).neural,null);
});
test('the neural endpoint reports quality with no model and refuses a damaged one',async t=>{
 const a=fakeModel(),row={driver_id:'*',version:a.version,status:'challenger',passed:false,created_at:'2026-01-01',artifact:a};
 const get=async(d,id)=>{const api=postgrest(d),f=t.mock.method(globalThis,'fetch',api.fetcher);try{return [await neural(id,NOW),api.calls]}finally{f.mock.restore()}};
 const [none,calls]=await get(db,'n1');assert.equal(none.artifact,null);assert.ok(none.quality.distinct>0);assert.ok(calls.every(c=>c.method==='GET'));
 const [ok]=await get({...db,ml_models:[row]},'n2');assert.equal(ok.role,'challenger');assert.ok(ok.cells.length&&ok.cells.every(c=>c.z.length===FEATURES.arrival.length));
 const [bad]=await get({...db,ml_models:[{...row,artifact:{...a,schema:'old'}}]},'n3');assert.equal(bad.artifact,null);assert.match(bad.error,/expects/);
});
test('the database refuses to promote a failed model and hides the store',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261222110000_ml_models.sql',import.meta.url),'utf8');
 assert.match(sql,/check \(status<>'champion' or passed\)/);assert.match(sql,/enable row level security/);assert.match(sql,/revoke all on public\.ml_models from public,anon,authenticated/);assert.match(sql,/revoke execute[^;]+from public,anon,authenticated/);
});
