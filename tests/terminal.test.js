import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync,existsSync} from 'node:fs';
import {synthesize,postgrest} from './support/synthetic.js';
import {gammaCdf,gammaQuantile,arrivalPosterior,countForPrecision,evidenceRequired,correlation,scoreWindows,wilson} from '../lib-posterior.js';
import {matrix,exposureData,estimator,calibration,waitSpot} from '../lib-matrix.js';
import {forecastEarnings} from '../lib-forecast.js';
import {marketCellFor,cellFeature} from '../lib-network.js';
import {buildLive,buildHistory,independentWindows,terminal,gpsAudit,BLOCKS} from '../lib-terminal.js';
import {aggregate,buildCells,coverage,stability} from '../nexus/model.js';
import {LAYERS,scale} from '../nexus/layers.js';
import {MATRICES,missing} from '../nexus/matrices.js';
import {ALGORITHMS,SOURCES} from '../nexus/registry.js';
import {createClient} from '../nexus/data.js';
import network from '../api/network.js';

const M=60000,near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,a+' is not within '+e+' of '+b),url=p=>new URL('../'+p,import.meta.url);
const now=Date.parse('2026-12-22T02:00:00Z'),iso=t=>new Date(t).toISOString();
const db=synthesize({now,days:3,modelDays:2,every:5}),at=o=>Date.parse(o.captured_at),byTime=(a,b)=>at(a)-at(b);
const input=()=>({now,offers:[...db.offers].sort(byTime),events:[...db.offer_events].sort(byTime),pings:[...db.presence].sort(byTime),shifts:[...db.shifts].reverse(),settings:db.driver_settings[0],vehicle:'ebike',
 merchants:db.restaurant_merchants,heatmaps:[],decisions:db.recommendation_logs.filter(l=>l.context==='offer_evaluation')});
const modelLogs=db.recommendation_logs.filter(l=>l.context==='minute_model');
const flat=modelLogs.map(l=>{const e=l.evidence,f=e.forecast;return {created_at:l.created_at,action:l.action,y:l.outcome_qualified_offer,scored:l.outcome_evaluated_at,origin_lat:l.origin_lat,origin_lng:l.origin_lng,v:e.version,p:e.next5Probability,m0:e.models[0]?.p5,m1:e.models[1]?.p5,m2:e.models[2]?.p5,w0:e.models[0]?.weight,w1:e.models[1]?.weight,w2:e.models[2]?.weight,earned:e.todayEarned,minutes:f.minutes,p10:f.p10,median:f.median,p90:f.p90}});
const history={...buildHistory({...input(),logs:flat}),gps:gpsAudit({...input(),scans:[],rawPings:0})},live=buildLive({...input(),logs:modelLogs});

test('gamma arithmetic matches closed forms and tables',()=>{
 near(gammaCdf(1,2),1-Math.exp(-2),1e-9);near(gammaQuantile(.95,1),-Math.log(.05),1e-8);
 near(2*gammaQuantile(.95,5),18.307,1e-3);near(gammaCdf(200,200),.5094,1e-3); // chi-square 0.95 with 10 degrees of freedom
 for(const [n,T] of [[0,0],[3,45],[40,900]]){const p=arrivalPosterior(n,T);near(p.mean,60*(n+1)/(T+60));near(gammaCdf(n+1,p.hi*(T+60)/60)-gammaCdf(n+1,p.lo*(T+60)/60),.9,1e-6)}
});
test('evidence required is the smallest count that meets the target',()=>{
 for(const t of [.2,.3,.5]){const n=countForPrecision(t);assert.ok(arrivalPosterior(n,1).relativeHalfWidth<=t);assert.ok(arrivalPosterior(n-1,1).relativeHalfWidth>t)}
 assert.equal(evidenceRequired(1000,100,.3).offers,0);
 const e=evidenceRequired(4,120,.3);near(e.hours,e.offers/arrivalPosterior(4,120).mean);
});
test('map cells use the decision model estimator, not a second formula',()=>{
 const i={...input(),logs:modelLogs},data=exposureData(i),m=matrix(i,data);
 assert.ok(m.evidence.current,'fixture has a fresh position');
 assert.deepEqual(estimator({data,learning:m.evidence.learning,now,block:m.evidence.block})(m.pos),m.evidence.current);
 const c=live.cells[0],p=cellFeature(c.id).properties,e=estimator({data,learning:m.evidence.learning,now,block:m.evidence.block})({lat:p.centerLat,lng:p.centerLng});
 near(c.lambda,e.lambda,1e-4);assert.equal(c.count,e.count);
 assert.ok(live.cells.every(x=>x.minutes>0),'a cell with no exposure is omitted, never shown at the prior');
});
test('simulation histogram holds every run and stays out of logged evidence',()=>{
 const o={orders:Array(10).fill({state:'delivered',payout:10,eta_minutes:12}),model:{verifiedAvailableMinutes:100,pooled:{rate:.04}}},plain=forecastEarnings(o),{histogram,...rest}=forecastEarnings({...o,detail:true});
 assert.deepEqual(rest,plain);assert.equal(histogram.bins.reduce((a,b)=>a+b),plain.runs);
 assert.equal(matrix({...input(),logs:[]}).evidence.forecast.histogram,undefined);
});
test('the cell tensor conserves verified minutes and places offers in their own cell',()=>{
 const i=input(),{idle}=exposureData(i),spans=idle.minutes.located,sum=history.cube.reduce((s,r)=>s+r[3],0);
 near(sum,spans,history.cube.length*.01);near(history.days.reduce((s,d)=>s+d.minutes,0),idle.minutes.idle,.1);
 const counts=new Map();for(const o of i.offers)if(o.lat!=null){const c=marketCellFor(o.lat,o.lng,'ebike');counts.set(c,(counts.get(c)||0)+1)}
 const all=aggregate(history);for(const [id,n] of counts)assert.equal(all.get(id).captures,n);
 const split=BLOCKS.map(block=>[...aggregate(history,{block}).values()].reduce((s,c)=>s+c.minutes,0)).reduce((a,b)=>a+b);near(split,sum,1e-6);
 const days=history.days.map(d=>d.day);assert.deepEqual(days,[...days].sort());
});
test('a wait that crosses a boundary is shared by both cells',()=>{
 const a={lat:34.02,lng:-118.4},id=marketCellFor(a.lat,a.lng);let lng=a.lng;while(marketCellFor(a.lat,lng)===id)lng+=.0002;
 const h=buildHistory({now,vehicle:'ebike',offers:[],events:[],shifts:[{started_at:iso(now-3*M),ended_at:iso(now-M)}],logs:[],merchants:[],pings:[{...a,captured_at:iso(now-3*M)},{lat:a.lat,lng,captured_at:iso(now-M)}]});
 assert.deepEqual(h.cube.map(r=>r[3]),[1,1]);assert.deepEqual(h.transitions,[[0,1,1]]);
});
test('unobserved, observed-without-offers and too-brief cells stay distinct',()=>{
 const cells=buildCells({history,live},{}),arrivals=LAYERS.find(l=>l.id==='arrivals'),list=[...cells.values()];
 const zero=list.find(c=>c.minutes>=10&&!c.arrivals),brief=list.find(c=>c.observed&&c.minutes<10);
 assert.equal(arrivals.value(zero),0);assert.equal(arrivals.value(brief),null);
 const catalogue=buildCells({history:{...history,cube:[],opportunity:[],residuals:[]},live:null},{});assert.ok(catalogue.size);
 for(const c of catalogue.values())for(const l of LAYERS)if(l.kind!=='external')assert.equal(l.value(c)??null,null,l.id+' must not invent a value');
 assert.equal(scale(arrivals,new Map()).n,0);
});
test('time filters select the same rows on the map and in the matrices',()=>{
 const block='DINNER',m=MATRICES.find(x=>x.id==='blocktime').build({history,cells:buildCells({history,live},{})}),only=buildCells({history,live},{block}),j=history.blocks.indexOf(block);
 m.rowCells.forEach((id,i)=>assert.equal(m.value(i,j),only.get(id)?.minutes||null));
});
test('matrix rows correspond to the cells they select',()=>{
 const cells=buildCells({history,live},{}),ctx={history,live,stats:{dispatchModel:{zones:[]},learning:null},cells},f=MATRICES[0].build(ctx);
 f.rowCells.forEach((id,i)=>assert.equal(f.value(i,0),LAYERS[0].value(cells.get(id))??null));
 const t=MATRICES.find(x=>x.id==='transitions').build(ctx);
 t.rows.forEach((_,i)=>{const row=t.cols.map((_,j)=>t.value(i,j));if(row[0]!=null)near(row.reduce((a,b)=>a+b),1,1e-9)});
 for(const d of MATRICES){const m=d.build(ctx);if(!m)continue;assert.ok(m.source&&m.unit&&m.norm&&m.rowName&&m.colName&&m.asOf,d.id+' is documented');assert.ok(missing(m)<=m.rows.length*m.cols.length)}
});
test('terminal scoring agrees with the production calibration rule',()=>{
 const w=independentWindows(flat),c=calibration(modelLogs),s=scoreWindows(w);
 assert.ok(w.length>3);assert.equal(w.length,c.n);near(s.models[0].brier,c.brier,1e-12);s.models.slice(1).forEach((m,i)=>near(m.brier,c.scores[i],1e-12));
 near(history.days.reduce((n,d)=>n+(d.scored||0),0),w.length);
});
test('correlation refuses constant or thin features',()=>{
 const c=correlation([[1,2,5],[2,4,5],[3,6,5],[4,null,5]]);near(c.r[0][1],1);assert.equal(c.n[0][1],3);assert.equal(c.r[0][2],null);assert.equal(wilson(0,0),null);
 assert.equal(stability([{arrivals:0,minutes:50},{arrivals:2,minutes:50}]),null);
});
test('a forgotten order is reported because it hides later idle time',()=>{
 const i=input(),o=i.offers.find(x=>x.state==='delivered'),events=i.events.filter(e=>e.offer_id!==o.id||e.event!=='delivered');
 const h=buildHistory({...i,events,offers:i.offers.map(x=>x===o?{...x,state:'accepted'}:x),logs:flat});
 assert.equal(h.quality.unclosed.length,1);assert.ok(coverage(h).minutes<coverage(history).minutes);assert.equal(history.quality.unclosed.length,0);
});
const spotA={lat:34.0236,lng:-118.3945},spotB={lat:34.0554,lng:-118.4174},mark=m=>iso(now-300*M+m*M);
const waitCase=x=>({now,settings:{dispatch_policy:{stopTime:'01:00'}},logs:[],heatmaps:[],pings:[],events:[],offers:[],shifts:[{started_at:mark(0)}],...x});
test('idle time comes from the shift clock, and capture GPS says where',()=>{
 const o={id:'a',state:'delivered',payout:9,eta_minutes:15,captured_at:mark(40),...spotA},events=[{offer_id:'a',event:'accepted',captured_at:mark(41),...spotA},{offer_id:'a',event:'delivered',captured_at:mark(60),...spotB}];
 const d=exposureData(waitCase({offers:[o],events,scans:[{created_at:mark(10),origin_lat:spotA.lat,origin_lng:spotA.lng}],shifts:[{started_at:mark(0),ended_at:mark(100)}]}));
 near(d.idle.minutes.idle,81);assert.equal(d.idle.minutes.unknown,0); // 41 before the accept, 40 after the finish, with no background GPS
 near(d.idle.minutes.located,31); // scan at 10 to accept at 41; the first ten minutes and the wait after the drop-off have one side only
 const s=d.sample(spotA);assert.deepEqual([Math.round(s.minutes),s.count],[31,1]);assert.equal(d.sample(spotB).minutes,0);assert.equal(d.sample(null).count,1);
});
test('silence, far-apart fixes and forgotten orders stay unknown',()=>{
 const quiet=exposureData(waitCase({shifts:[{started_at:mark(0),ended_at:mark(200)}]}));near(quiet.idle.minutes.idle,0);near(quiet.idle.minutes.unknown,200);
 const moved=exposureData(waitCase({shifts:[{started_at:mark(0),ended_at:mark(30)}],pings:[{captured_at:mark(0),...spotA},{captured_at:mark(30),...spotB}]}));near(moved.idle.minutes.idle,30);near(moved.idle.minutes.located,0);
 const o={id:'a',state:'accepted',payout:9,eta_minutes:15,captured_at:mark(5),...spotA},later=m=>({id:'b'+m,state:'observed',payout:9,eta_minutes:15,captured_at:mark(m),...spotA});
 const lost=exposureData(waitCase({offers:[o,later(230),later(250)],events:[{offer_id:'a',event:'accepted',captured_at:mark(6),...spotA}],shifts:[{started_at:mark(0),ended_at:mark(260)}]}));
 assert.equal(lost.idle.forgotten,1);near(lost.idle.minutes.unknown,230-36);near(lost.idle.minutes.idle,6+30); // a 15-minute quote is given at most 30 minutes
 assert.deepEqual(lost.arrivals.map(x=>x.id),['a','b250']); // the offer that ended an unknown stretch is dropped with it
});
test('where to wait: answers from idle time, admits thin evidence, and holds without a gain',()=>{
 const offers=[],events=[],near07={lat:spotA.lat+.0076,lng:spotA.lng};
 // Forty offers at A after two-minute waits, then over three hours at a spot half a mile away with nothing.
 for(let i=0;i<40;i++){const t=-480+i*12;offers.push({id:'a'+i,state:'delivered',payout:10,eta_minutes:10,captured_at:mark(t),...spotA});events.push({offer_id:'a'+i,event:'accepted',captured_at:mark(t),...spotA},{offer_id:'a'+i,event:'delivered',captured_at:mark(t+10),...spotA})}
 const quiet=[0,60,120,180,199].map(m=>({captured_at:mark(m),...near07}));
 const base=waitCase({now:Date.parse(mark(200)),shifts:[{started_at:mark(-490)}],settings:{dispatch_policy:{stopTime:'03:59'},active_speed_level:'high',speed_high_mph:20},offers,events,pings:quiet}),fix={...near07};
 const go=waitSpot({...base,fix});assert.equal(go.action,'GO',go.reason);near(go.target.lat,spotA.lat,1e-9);assert.ok(go.target.gain>=.5);assert.match(go.reason,/idle min there/);
 assert.equal(waitSpot({...base,fix:{...spotA}}).action,'STAY');
 assert.match(waitSpot({...base,offers:offers.slice(-2),events:events.slice(-4),fix:{...spotA}}).reason,/Thin evidence/);
 assert.equal(waitSpot({...base,offers:[],events:[],fix}).action,'NO_DATA');assert.equal(waitSpot({...base,shifts:[]}).action,'OFFLINE');assert.equal(waitSpot({...base,pings:[]}).action,'GPS_STALE');
});
test('the GPS audit counts every source once',()=>{
 const i=input(),g=gpsAudit({...i,scans:[{created_at:iso(now-M*7+1),origin_lat:34,origin_lng:-118}],rawPings:i.pings.length+2}),d=exposureData(i);
 assert.equal(g.background+g.captures+g.taps+g.scans,g.total);assert.equal(g.scans,1);assert.equal(g.otherVehicle,2);assert.ok(g.captures>0&&g.taps>0);
 assert.ok(g.exact<=g.placed&&g.placed<=g.idle);near(g.idle+g.unknown+g.delivering,g.online,.1);near(gpsAudit({...i,scans:null,rawPings:0}).idle,d.idle.minutes.idle,.01);
});
test('the registry is a closed graph over real layers, matrices and files',()=>{
 const ids=new Set([...ALGORITHMS,...SOURCES].map(x=>x.id));
 for(const a of ALGORITHMS){for(const f of a.from)assert.ok(ids.has(f),f);for(const l of [a.layer,...a.layers])assert.ok(LAYERS.some(x=>x.id===l),l);for(const m of [a.matrix,...a.matrices])assert.ok(MATRICES.some(x=>x.id===m),m);
  const file=a.file.split(/[ ,]/)[0];if(!file.startsWith('ios'))assert.ok(existsSync(url(file)),file);
  assert.equal(typeof a.read({history,live,stats:null}).validation,'string');
  assert.ok(!['running','ready'].includes(a.read({history:null,live:null,stats:null}).status),a.id+' claims to run without evidence')}
});
test('terminal endpoints require the token, never write, and name failed sources',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'fixture',SUPABASE_SECRET_KEY:'fixture',SUPABASE_URL:'https://example.invalid'});
 const api=postgrest(synthesize({now:Date.now(),days:0,every:15}));let broken=false;
 t.mock.method(globalThis,'fetch',(u,o)=>broken&&u.includes('context=eq.minute_model')?Promise.resolve(new Response('no',{status:500})):api.fetcher(u,o));
 const send=async(resource,token='fixture',extra={})=>{let code,out;await network({method:'GET',headers:{'x-capture-token':token},query:{resource,...extra}},{setHeader(){},status(c){code=c;return this},json(v){out=v}});return {code,out}};
 assert.equal((await send('live','wrong')).code,401);
 for(const r of ['pulse','live','history'])assert.equal((await send(r)).code,200,r);
 assert.equal((await send('history')).out.cached,true);
 assert.ok(api.calls.length>10&&api.calls.every(c=>c.method==='GET'));
 broken=true;const h=await send('history','fixture',{fresh:'1'});
 assert.equal(h.code,200);assert.deepEqual(h.out.failures,['model log']);assert.equal(h.out.validation,null);
 const l=await send('live');assert.equal(l.code,503);assert.doesNotMatch(l.out.error,/Supabase/);
 broken=false;assert.equal(typeof (await terminal('x','pulse')).databaseMs,'number');
});
test('client never overlaps requests, backs off, marks age and stops on 401',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:1e12});
 globalThis.localStorage={getItem:()=>'k'};globalThis.document={hidden:false};t.after(()=>{delete globalThis.localStorage;delete globalThis.document});
 let open=0,peak=0,sent=0,reply=()=>new Response('{"shift":null}'),denied=0;const settle=()=>new Promise(r=>setImmediate(()=>setImmediate(r)));
 const c=createClient({onData(){},onStatus(){},onUnauthorised:()=>denied++,fetcher:async u=>{if(!u.includes('pulse'))return new Response('{}');sent++;open++;peak=Math.max(peak,open);await new Promise(setImmediate);open--;return reply()}});
 c.start();c.load('pulse');c.load('pulse');await settle();await settle();assert.equal(peak,1);assert.equal(sent,1);assert.equal(c.freshness('pulse'),'current');
 document.hidden=true;t.mock.timers.tick(61000);await settle();assert.equal(sent,1,'a hidden tab does not poll');assert.equal(c.freshness('pulse'),'stale');
 reply=()=>new Response('',{status:503});document.hidden=false;t.mock.timers.tick(1000);await settle();await settle();assert.equal(c.state.pulse.failures,1);const n=sent;t.mock.timers.tick(20000);await settle();assert.equal(sent,n,'backs off after a failure');
 reply=()=>new Response('',{status:401});t.mock.timers.tick(20000);await settle();await settle();assert.equal(denied,1);const m=sent;t.mock.timers.tick(120000);await settle();assert.equal(sent,m);
});
test('every terminal file is cached offline and the function limit holds',()=>{
 const sw=readFileSync(url('sw.js'),'utf8'),list=[...sw.matchAll(/'(\/[^']+)'/g)].map(m=>m[1]);
 for(const f of readdirSync(url('nexus')))assert.ok(list.includes('/nexus/'+f),f);
 for(const f of list)if(f!=='/api/')assert.ok(existsSync(url(f.slice(1))),f);
 assert.ok(readdirSync(url('api')).filter(f=>!f.startsWith('_')).length<=12,'Vercel Hobby allows 12 functions');
});
