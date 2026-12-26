import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {build,hourly,bestHours,named,income,online} from '../lib-labdata.js';
import {run,filter,least,Ask} from '../lib-lab.js';
import {solve,range,regress,difference,survivors,quantile,random} from '../lib-stats.js';
import {postgrest} from './support/synthetic.js';

const M=60000,iso=t=>new Date(t).toISOString(),near=(a,b,e)=>assert.ok(Math.abs(a-b)<=e,a+' is not within '+e+' of '+b);
const summary={floor:20,mile:.4,basePay:[2,1]},start=Date.parse('2026-10-01T18:00:00Z');
// Invented days with known rules: base is $2 plus $1 a mile, plus $1.50 when the order is asked late, and late orders tip $2 less.
function world(days=40){
 const r=random(3),trips=[],online=[];
 for(let d=0;d<days;d++){let t=start+d*864e5;const end=t+6*36e5;
  while(t<end){const wait=(4+r()*12)*M,a=t+wait,ride=.4+r()*2.4,to=r()*.5,late=r()<.35,b=a+(9+ride*6+r()*3)*M;online.push({started_at:iso(t),ended_at:iso(a),state:'open'},{started_at:iso(a),ended_at:iso(b),state:'ontrip'});
   trips.push({accepted_at:iso(a),seq:0,requested_at:iso(a-(late?3+r()*4:r())*M),arrived_pickup_at:iso(a+3*M),picked_up_at:iso(a+6*M),dropped_at:iso(b),pickup_lat:34.02,pickup_lng:-118.4,to_pickup_miles:to,delivery_miles:ride,base:2+ride+(late?1.5:0)+(r()-.5)*.2,tip:Math.max(0,4-(late?2:0)+(r()-.5)*2)});t=b}}
 return {trips,online,extra:[],offers:[],events:[],shifts:[],summary,now:start+days*864e5};
}
const input=world(),d=build(input);

test('least squares recovers known numbers and refuses two inputs that say the same thing',()=>{
 const X=[[1,1,2],[1,2,1],[1,3,5],[1,4,2]],c=solve(X,X.map(x=>3+2*x[1]-x[2]));[3,2,-1].forEach((v,i)=>near(c[i],v,1e-9));
 assert.equal(solve([[1,2,4],[1,3,6],[1,5,10]],[1,2,3]),null);
});
test('ranges resample days, repeat exactly, and are withheld when days are few',()=>{
 const rows=Array.from({length:60},(_,i)=>({day:'d'+i%12,v:i%7})),f=a=>a.reduce((s,x)=>s+x.v,0)/a.length;
 assert.deepEqual(range(rows,f),range(rows,f));assert.equal(range(rows.filter(r=>['d1','d2'].includes(r.day)),f),null);
});
test('chance findings are held back when many questions are asked',()=>{
 const t=[.001,.2,.04,.6,.9,.5,.7,.3,.8,.95].map(p=>({p}));assert.deepEqual([...survivors(t)].map(x=>x.p),[.001]);
});
test('order time is shared when two are carried, and the day adds up',()=>{
 const t=start,two=build({...input,trips:[{...input.trips[0],accepted_at:iso(t),dropped_at:iso(t+20*M),to_pickup_miles:0,delivery_miles:1,tip:3},{...input.trips[0],accepted_at:iso(t+10*M),dropped_at:iso(t+30*M),to_pickup_miles:0,delivery_miles:1,tip:0}],online:[{started_at:iso(t),ended_at:iso(t+30*M),state:'ontrip'}]});
 assert.deepEqual(two.orders.map(o=>o.share),[15,15]);assert.ok(two.orders.every(o=>o.stacked));near(two.orders[0].worth,20*15/60+.4+3,1e-9);
 near(two.orders.reduce((s,o)=>s+o.worth,0),income(two.grid),1e-9);near(online(two.grid),.5,1e-9);
});
test('the fare and late reports find the rules the days were made with',()=>{
 const rows=d.orders.filter(o=>!o.stacked),m=regress(rows,o=>o.base,[o=>o.ride,o=>+(o.lag>2)]);near(m.coef[0],2,.1);near(m.coef[1],1,.05);near(m.coef[2],1.5,.1);
 const t=difference(rows,o=>o.lag>2,o=>o.lag<=2,o=>o.tip);assert.ok(t.lo<-2&&t.hi>-2.2&&t.hi<-1.5);
 assert.match(run(d,'late').blocks[0].v,/base pay is \$1\.\d\d higher/);
});
test('a radar order finished long after the ride uses the quoted time and says so',()=>{
 const t=input.now+36e5,x=build({...input,now:t+5*36e5,shifts:[{started_at:iso(t),ended_at:iso(t+2*36e5)}],offers:[{id:'a',state:'delivered',merchant:'Test Cafe',payout:9,miles:1,eta_minutes:20,captured_at:iso(t+M),lat:34.02,lng:-118.4,offer_kind:'single',stack_count:1}],events:[{offer_id:'a',event:'accepted',captured_at:iso(t+M)},{offer_id:'a',event:'delivered',captured_at:iso(t+3*36e5)}]}),o=x.orders.at(-1);
 assert.equal(o.late,true);near(o.minutes,20,1e-6);const r=run(x,'debrief');assert.match(JSON.stringify(r),/Uber’s quoted time is used/);assert.match(JSON.stringify(r),/20 min quoted/);
});
test('an offer read twice and taken once is not reported as passed',()=>{
 const t=input.now+36e5,base={merchant:'Test Cafe',payout:19,miles:1,eta_minutes:20,lat:34.02,lng:-118.4,offer_kind:'single',stack_count:1},go=pay=>JSON.stringify(run(build({...input,now:t+5*36e5,shifts:[{started_at:iso(t),ended_at:iso(t+2*36e5)}],offers:[{...base,id:'a',state:'delivered',captured_at:iso(t+M)},{...base,id:'b',payout:pay,state:'passed',captured_at:iso(t+2*M)}],events:[{offer_id:'a',event:'accepted',captured_at:iso(t+M)},{offer_id:'a',event:'delivered',captured_at:iso(t+21*M)}]}),'debrief'));
 assert.doesNotMatch(go(19),/Passed Test Cafe/);assert.match(go(25),/Passed Test Cafe/);
});
test('the plan never promises an hour with under five days, and a past day is judged without itself',()=>{
 const h=hourly(d);for(const [a,n] of bestHours(h,4).blocks)for(let i=0;i<n;i++)assert.ok(h[a+i].days>=5,'hour '+(a+i));
 const day=d.days[20],rich={...d,grid:d.grid.map(c=>c.day>=day?{...c,income:9999}:c)};assert.deepEqual(hourly(rich,{before:day}),hourly(d,{before:day}));
 assert.ok(least(d,40)>least(d,10));
});
test('questions are parsed strictly and nothing odd reaches an object',()=>{
 assert.equal(filter(['miles<2'])[0]({miles:1}),true);assert.equal(filter(['late>2'])[0]({lag:null}),false);
 for(const q of ['constructor','tip by constructor','tip where constructor<2','fit __proto__ ~ ride','compare tip','whatif','whatif hours 9-5','plans','tip hour','fit tip ~ ride + nope','compare tostring a vs b'])assert.throws(()=>run(d,q),Ask,q);
 for(const q of ['help','brief','plan 6h','plan $90','plan sat','check','fare','late','guarantee','dispatch','tips','hours','places','scan','quote','uber','tip','tip by hour','PAY by distance where miles < 2','compare tip lunch vs afternoon','fit tip ~ ride + late','whatif hours 11-14','whatif skip ride>2.5','debrief 1/2'])assert.ok(run(d,q).title,q);
});
test('an empty account gets plain answers, not errors or invented figures',()=>{
 const none=build({trips:[],online:[],extra:[],offers:[],events:[],shifts:[],summary:null,now:start});
 for(const q of ['debrief','plan','check','fare','late','guarantee','dispatch','tips','hours','places','scan','quote','uber','tip','tip by hour','help'])assert.doesNotMatch(JSON.stringify(run(none,q)),/NaN|undefined|Infinity/,q);
 assert.doesNotMatch(JSON.stringify(['uber','plan','debrief','hours'].map(q=>run(d,q))),/NaN|undefined|Infinity/);
});
test('a status bar read as a restaurant is dropped',()=>{
 for(const s of ['2:1521% phone battery','.11 5G5 68','•ll 5Gc','10 E','IVIl',''])assert.equal(named(s),null,s);for(const s of ["Lenny's Casita",'CAVA','Carl\'s Jr. (5800 Obama Blvd)'])assert.equal(named(s),s);
});
test('the lab answers only with a token, writes nothing, and adds no server function',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'x',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});const {fetcher,calls}=postgrest({uber_trips:input.trips,uber_online:input.online,uber_profile:[{summary}]});t.mock.method(globalThis,'fetch',fetcher);
 const {default:network}=await import('../api/network.js'),ask=async h=>{let code=0,body;const res={setHeader(){},status(c){code=c;return res},json(b){body=b;return res},end(){return res}};await network({method:'GET',headers:h,query:{resource:'lab',q:'fare'}},res);return {code,body}};
 assert.equal((await ask({})).code,401);const ok=await ask({'x-capture-token':'x'});assert.equal(ok.code,200);assert.equal(ok.body.orders,input.trips.length);assert.ok(calls.length&&calls.every(c=>c.method==='GET'));
 assert.ok(readdirSync(new URL('../api/',import.meta.url)).filter(f=>!f.startsWith('_')).length<=12);
});
