// Read-only data for the operations terminal. Nothing here writes, so watching the terminal never changes the model.
// Three resources, by cost: pulse (latest rows), live (decision model), history (aggregates), both over 90 days.
import {select,newest} from './api/_shared.js';
import {loadInputs,outcomeHistory} from './lib-intelligence.js';
import {matrix,exposureData,estimator} from './lib-matrix.js';
import {forecastEarnings} from './lib-forecast.js';
import {marketCellFor,cellFeature,buildOpportunityCells,normalizeVehicle} from './lib-network.js';
import {idleTime} from './lib-exposure.js';
import {dispatchBlock,dispatchZone} from './lib-dispatch.js';
import {finished,working,periods,workday,finalTime,unionMinutes} from './lib-shift.js';
import {quality,historyOf,featuresAt,FEATURES as INPUTS} from './lib-dataset.js';
import {activeModels,prepare,predict,scale,shadowScore} from './lib-neural.js';
import {correlation,scoreWindows,arrivalPosterior} from './lib-posterior.js';

const M=60000,DAY=86400000,at=o=>Date.parse(o?.captured_at);
export const BLOCKS=['BREAKFAST','LUNCH','AFTERNOON','DINNER','LATE','OFF-PEAK'];
export const FEATURES=['payout','miles','quoted minutes','quoted $/hr','$/mile','stack size','hour of day'];
const laHour=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',hourCycle:'h23'});
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const r4=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10000)/10000;
const num=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const point=o=>num(o?.lat)!=null&&num(o?.lng)!=null&&(+o.lat||+o.lng)?{lat:+o.lat,lng:+o.lng}:null;
const clock=()=>{const marks={};return {marks,run(name,f){const t=performance.now(),v=f();marks[name]=r2(performance.now()-t);return v}}};

export async function pulse(driver,now=Date.now()){
 const t=performance.now(),f='?driver_id=eq.'+driver;
 const [ping,offer,event,shift,run]=await Promise.all([
  select('presence'+f+'&order=captured_at.desc&limit=1&select=id,captured_at,lat,lng,event'),
  select('offers'+f+'&order=captured_at.desc&limit=1&select=id,captured_at,state,payout,merchant,lat,lng'),
  select('offer_events'+f+'&order=captured_at.desc&limit=1&select=id,offer_id,event,captured_at'),
  select('shifts'+f+'&order=started_at.desc&limit=1&select=id,started_at,ended_at'),
  select('recommendation_logs'+f+'&context=eq.minute_model&order=created_at.desc&limit=1&select=id,created_at,source,action')
 ]);
 return {asOf:new Date(now).toISOString(),databaseMs:r2(performance.now()-t),ping:ping[0]||null,offer:offer[0]||null,event:event[0]||null,shift:shift[0]||null,run:run[0]||null};
}

export function buildLive(input){
 const {now,offers,events,pings,shifts,logs}=input,{marks,run}=clock();
 const data=run('exposure',()=>exposureData(input));
 const {action,reason,evidence:e,forecastInput}=run('decision',()=>matrix(input,data));
 const forecast=run('monteCarlo',()=>forecastEarnings({...forecastInput,detail:true}));
 const vehicle=normalizeVehicle(shifts[0]?.vehicle||input.settings?.vehicle);
 const ids=new Set();
 for(const p of [...pings,...offers]){const g=point(p);if(g)ids.add(marketCellFor(g.lat,g.lng,vehicle))}
 const estimate=estimator({data,learning:e.learning,now,block:e.block});
 // The estimator at each cell centre. Cells it has no evidence for are omitted, not reported as the prior.
 const cells=run('cellEstimates',()=>[...ids].map(id=>{
  const c=cellFeature(id).properties,m=estimate({lat:c.centerLat,lng:c.centerLng});
  if(!m.minutes)return null;
  return {id,minutes:r2(m.minutes),count:m.count,lambda:r4(m.lambda),wait:r2(m.wait),payout:r2(m.avg),eta:r2(m.eta),rate:r2(m.rate),p5:r4(m.p5),models:m.models.map(x=>r4(x.p5))};
 }).filter(Boolean));
 const shift=shifts.find(s=>!s.ended_at)||null,ping=pings.at(-1),g=point(ping),last=offers.at(-1);
 const runs=logs.slice().sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const eligible=runs.filter(l=>l.evidence?.next5Probability!=null&&!l.outcome_evaluated_at);
 return {
  asOf:new Date(now).toISOString(),windowDays:90,timings:marks,vehicle,action,reason,
  evidence:{...e,candidates:e.candidates.map(c=>({...c,cell:marketCellFor(c.lat,c.lng,vehicle)})),forecast,heatmap:e.heatmap&&{capturedAt:e.heatmap.capturedAt,matches:e.heatmap.matches.length}},
  cells,shift:shift&&{startedAt:shift.started_at,vehicle:shift.vehicle},
  ping:ping&&{at:ping.captured_at,...g,cell:g&&marketCellFor(g.lat,g.lng,vehicle),zone:g&&dispatchZone(g.lat,g.lng)},
  offer:last&&{at:last.captured_at,merchant:last.merchant,payout:num(last.payout),eta:num(last.eta_minutes),state:last.state,located:!!point(last)},
  active:offers.filter(o=>working(o)&&now-at(o)<12*3600000).map(o=>({id:o.id,merchant:o.merchant,payout:num(o.payout),eta:num(o.eta_minutes),state:o.state,addon:o.offer_kind==='addon',
   acceptedAt:events.filter(x=>x.offer_id===o.id&&x.event==='accepted').at(-1)?.captured_at||null})),
  runs:{latest:runs[0]&&{at:runs[0].created_at,source:runs[0].source,action:runs[0].action},
   lastHour:runs.filter(l=>now-Date.parse(l.created_at)<60*M).length,
   pending:eligible.filter(l=>now-Date.parse(l.created_at)<5*M).length,
   unscorable:eligible.filter(l=>now-Date.parse(l.created_at)>=10*M).length},
  decisions:outcomeHistory(input).map(d=>({...d,actual:r2(d.actual)}))
 };
}

const HISTORY_FIELDS={
 offers:'id,state,merchant,payout,miles,eta_minutes,final_payout,captured_at,lat,lng,offer_kind,stack_count,is_shop,item_count,vehicle',
 events:'offer_id,event,captured_at,lat,lng',pings:'captured_at,lat,lng,event,vehicle',
 logs:'created_at,action,y:outcome_qualified_offer,scored:outcome_evaluated_at,origin_lat,origin_lng,v:evidence->>version,p:evidence->next5Probability,m0:evidence->models->0->p5,m1:evidence->models->1->p5,m2:evidence->models->2->p5,w0:evidence->models->0->weight,w1:evidence->models->1->weight,w2:evidence->models->2->weight,earned:evidence->todayEarned,minutes:evidence->forecast->minutes,np:evidence->neural->p5,sp:evidence->neural->statisticalP5,nv:evidence->neural->>version,p10:evidence->forecast->p10,median:evidence->forecast->median,p90:evidence->forecast->p90'
};
export async function loadHistory(driver,now=Date.now(),days=90){
 const since=new Date(now-days*DAY).toISOString(),f='?driver_id=eq.'+driver,failures=[];
 // A failed source is reported by name. Its panel says unavailable instead of showing an empty result.
 const guard=(source,p)=>p.catch(()=>{failures.push(source);return null});
 const read=(table,fields,limit)=>newest(table+f+'&captured_at=gte.'+since+'&order=captured_at.desc,id.desc&select='+fields,limit);
 const [offers,events,pings,shifts,logs,merchants,scans]=await Promise.all([
  read('offers',HISTORY_FIELDS.offers,2000),read('offer_events',HISTORY_FIELDS.events,5000),read('presence',HISTORY_FIELDS.pings,10000),
  select('shifts'+f+'&started_at=gte.'+since+'&order=started_at.desc&limit=100'),
  guard('model log',newest('recommendation_logs'+f+'&context=eq.minute_model&created_at=gte.'+since+'&order=created_at.desc,id.desc&select='+HISTORY_FIELDS.logs,4000)),
  guard('merchant catalogue',select('restaurant_merchants?active=eq.true&limit=2000&select=lat,lng')),
  guard('map scans',select('recommendation_logs'+f+'&context=eq.heatmap_observation&created_at=gte.'+since+'&order=created_at.desc&limit=1000&select=created_at,origin_lat,origin_lng'))
 ]);
 const vehicle=normalizeVehicle(shifts[0]?.vehicle);
 return {now,offers,events,shifts,logs,merchants,scans,rawPings:pings.filter(p=>!['offline','shift_end'].includes(p.event)).length,failures,vehicle,
  limits:{offers:offers.length===2000,events:events.length===5000,pings:pings.length===10000,logs:logs?.length===4000},
  pings:pings.filter(p=>!['offline','shift_end'].includes(p.event)&&(!p.vehicle||p.vehicle===vehicle))};
}

// Same non-overlapping rule as calibration(): one five-minute window at a time, prospectively logged.
export function independentWindows(logs){
 let until=0;const rows=[];
 for(const l of [...logs].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))){
  const t=Date.parse(l.created_at);
  if(!l.scored||t<until||l.v!=='matrix-4'||l.p==null||l.y==null||[l.m0,l.m1,l.m2].some(x=>x==null))continue;
  rows.push({at:t,p:+l.p,models:[+l.m0,+l.m1,+l.m2],y:Number(l.y),origin:{lat:l.origin_lat,lng:l.origin_lng}});until=t+5*M;
 }
 return rows;
}

export function buildHistory({now,offers,events,pings,shifts,logs,merchants,vehicle,failures=[],limits={}}){
 const {marks,run}=clock(),cellOf=o=>{const g=point(o);return g&&marketCellFor(g.lat,g.lng,vehicle)};
 const data=run('exposure',()=>exposureData({offers,events,pings,shifts,now}));
 const cells=[],cellIndex=new Map(),index=id=>{if(!cellIndex.has(id)){cellIndex.set(id,cells.length);cells.push(id)}return cellIndex.get(id)};
 const days=[],dayIndex=new Map(),dayOf=t=>{const d=workday(t);if(!dayIndex.has(d)){dayIndex.set(d,days.length);days.push({day:d,minutes:0,unplaced:0,arrivals:0,captures:0,completed:0,paid:0,online:0})}return dayIndex.get(d)};
 for(const x of [...shifts.flatMap(s=>[s.started_at,s.ended_at].filter(Boolean).map(Date.parse)),...offers.map(at),...events.map(at),...pings.map(at)].sort((a,b)=>a-b))dayOf(x);
 const byOffer=new Map();for(const e of events){if(!byOffer.has(e.offer_id))byOffer.set(e.offer_id,[]);byOffer.get(e.offer_id).push(e)}
 // Sparse cell x workday x time-block tensor. A missing entry is unobserved; it is never written as zero.
 const cube=new Map(),slot=(cell,t)=>{
  const k=[index(cell),dayOf(t),BLOCKS.indexOf(dispatchBlock(t))],key=k.join();
  if(!cube.has(key))cube.set(key,{k,minutes:0,arrivals:0,pay:0,eta:0,captures:0,completed:0,paid:0,dropoffs:0,dropPaid:0});
  return cube.get(key);
 };
 const transitions=new Map(),flows=new Map();
 run('tensor',()=>{
  for(const s of data.spans){
   days[dayOf(s.l)].minutes+=(s.r-s.l)/M;
   // Idle time without a known place counts for the day but belongs to no cell.
   if(!s.located){days[dayOf(s.l)].unplaced+=(s.r-s.l)/M;continue}
   const a=cellOf(s.a),b=cellOf(s.b),mid=a===b?s.r:Math.max(s.l,Math.min(s.r,(at(s.a)+at(s.b))/2));
   // A wait that crosses a boundary is split halfway between its two fixes: GPS does not say where the crossing was.
   for(const [cell,l,r] of [[a,s.l,mid],[b,mid,s.r]])if(r>l)slot(cell,l).minutes+=(r-l)/M;
  }
  for(const [a,b] of data.idle.hops){const k=index(cellOf(a))+','+index(cellOf(b));transitions.set(k,(transitions.get(k)||0)+1)}
  const arrivals=new Set(data.arrivals),placed=o=>data.spans.some(s=>s.located&&at(o)>s.l&&at(o)<=s.r);
  for(const o of offers){
   const t=at(o),cell=cellOf(o),d=days[dayOf(t)];d.captures++;
   const counted=arrivals.has(o),matched=counted&&placed(o);if(counted)d.arrivals++;
   if(!cell)continue;
   const c=slot(cell,t);c.captures++;
   if(matched){c.arrivals++;c.pay+=+o.payout;c.eta+=+o.eta_minutes}
  }
 });
 const orders=[],busy=new Map(offers.map(o=>[o.id,periods(byOffer.get(o.id)||[],now)[0]]));
 for(const o of offers){
  if(!finished(o))continue;
  const list=byOffer.get(o.id)||[],end=Date.parse(finalTime(o,list)),paid=num(o.final_payout??o.payout),d=days[dayOf(end)],w=busy.get(o.id);
  if(paid==null)continue;
  d.completed++;d.paid+=paid;
  const from=cellOf(o),to=cellOf([...list].reverse().find(e=>['delivered','completed'].includes(e.event)));
  if(from){const c=slot(from,at(o));c.completed++;c.paid+=paid}
  if(to){const c=slot(to,end);c.dropoffs++;c.dropPaid+=paid}
  if(from&&to){const k=index(from)+','+index(to),f=flows.get(k)||{k:[index(from),index(to)],count:0,paid:0,merchants:{}};f.count++;f.paid+=paid;if(o.merchant)f.merchants[o.merchant]=(f.merchants[o.merchant]||0)+1;flows.set(k,f)}
  const actual=w&&(w.b-w.a)/M,eta=num(o.eta_minutes);
  if(actual>=1&&eta>0)orders.push({at:o.captured_at,merchant:o.merchant,quoted:r2(60*o.payout/eta),realised:r2(60*paid/actual),eta,actual:r2(actual),paid,
   stacked:offers.some(x=>{const v=x!==o&&busy.get(x.id);return v&&v.a<w.b&&v.b>w.a})});
 }
 for(const d of days){
  const mine=shifts.map(s=>({a:Date.parse(s.started_at),b:s.ended_at?Date.parse(s.ended_at):now})).filter(w=>workday(w.a)===d.day);
  d.online=unionMinutes(mine);
 }
 // The posterior as it stood at the end of each workday, recomputed from stored observations.
 let n=0,T=0;const seen=new Set(),firstDay=new Map();
 for(const {k,minutes} of cube.values())if(minutes>0)firstDay.set(k[0],Math.min(firstDay.get(k[0])??1e9,k[1]));
 days.forEach((d,i)=>{n+=d.arrivals;T+=d.minutes;for(const [c,x] of firstDay)if(x===i)seen.add(c);const p=arrivalPosterior(n,T);
  Object.assign(d,{online:r2(d.online),minutes:r2(d.minutes),unplaced:r2(d.unplaced),paid:r2(d.paid),cumulative:{arrivals:n,minutes:r2(T),mean:r4(p.mean),lo:r4(p.lo),hi:r4(p.hi),cells:seen.size}})});
 const windows=logs?independentWindows(logs):[],validation=logs?run('validation',()=>scoreWindows(windows)):null;
 for(const w of windows){const d=days[dayOf(w.at)];d.scored=(d.scored||0)+1;d.expected=(d.expected||0)+w.p;d.hits=(d.hits||0)+w.y}
 for(const d of days)if(d.scored)d.expected=r2(d.expected);
 const residuals=new Map();for(const w of windows){const c=cellOf(w.origin);if(!c)continue;const r=residuals.get(c)||{n:0,sum:0};r.n++;r.sum+=w.y-w.p;residuals.set(c,r)}
 // First earnings forecast of each finished workday against what that day captured.
 const forecasts=[],today=workday(now);
 for(const d of days){
  if(d.day===today||!logs)continue;
  const first=logs.find(l=>l.median!=null&&workday(Date.parse(l.created_at))===d.day);if(!first)continue;
  const issued=Date.parse(first.created_at),planned=issued+first.minutes*M;
  const ended=Math.max(0,...shifts.filter(s=>s.ended_at&&workday(Date.parse(s.started_at))===d.day).map(s=>Date.parse(s.ended_at)));
  forecasts.push({day:d.day,at:first.created_at,minutes:first.minutes,p10:first.p10,median:first.median,p90:first.p90,realised:d.paid,completeHorizon:ended>=planned-15*M});
 }
 const thin=(a,k)=>a.length<=k?a:a.filter((_,i)=>i%Math.ceil(a.length/k)===0||i===a.length-1);
 const actions={};for(const l of logs||[]){const a=actions[l.action]||={action:l.action,runs:0,scored:0,hits:0};a.runs++;if(l.scored&&l.y!=null){a.scored++;a.hits+=Number(l.y)}}
 const age=offers.filter(o=>num(o.payout)>0).map(o=>Math.exp(-(now-at(o))/(10*DAY)));
 const rows=offers.filter(o=>num(o.payout)>0).map(o=>{const p=num(o.payout),mi=num(o.miles),t=num(o.eta_minutes);
  const hour=Number(laHour.format(new Date(at(o))));
  return [p,mi,t,t>0?60*p/t:null,mi>0?p/mi:null,num(o.stack_count),hour]});
 const opportunity=run('opportunity',()=>buildOpportunityCells({offers,presence:pings,vehicle,now:new Date(now)}));
 const density=new Map();for(const m of merchants||[]){const c=cellOf(m);if(c)density.set(c,(density.get(c)||0)+1)}
 const located=o=>!!point(o);
 return {
  asOf:new Date(now).toISOString(),windowDays:90,vehicle,timings:marks,failures,truncated:Object.keys(limits).filter(k=>limits[k]),
  blocks:BLOCKS,cells,days,
  cube:[...cube.values()].map(c=>[...c.k,r2(c.minutes),c.arrivals,r2(c.pay),r2(c.eta),c.captures,c.completed,r2(c.paid),c.dropoffs,r2(c.dropPaid)]),
  transitions:[...transitions].map(([k,v])=>[...k.split(',').map(Number),v]),
  flows:[...flows.values()].map(f=>[...f.k,f.count,r2(f.paid),Object.entries(f.merchants).sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>x[0])]).sort((a,b)=>b[2]-a[2]),
  merchants:merchants?[...density]:null,
  opportunity:opportunity.map(f=>{const p=f.properties;return {id:p.cell,block:p.timeBlock,score:p.score,confidence:p.confidence,medianDph:p.medianDph,perHour:p.offersPerOnlineHour,offers:p.offers,exposureHours:p.exposureHours}}),
  orders:orders.slice(-200),features:{names:FEATURES,...correlation(rows),rows:rows.length},
  validation,windows:thin(windows,400).map(w=>[w.at,r4(w.p),...w.models.map(r4),w.y]),
  residuals:[...residuals].map(([id,r])=>({id,n:r.n,mean:r4(r.sum/r.n)})),
  weights:logs?thin(logs.filter(l=>l.w0!=null),120).map(l=>[Date.parse(l.created_at),r4(+l.w0),r4(+l.w1),r4(+l.w2)]):null,
  track:logs?thin(logs.filter(l=>workday(Date.parse(l.created_at))===today&&l.median!=null),200).map(l=>[Date.parse(l.created_at),l.p10,l.median,l.p90,l.earned]):null,
  forecasts,actions:Object.values(actions).sort((a,b)=>b.runs-a.runs),
  quality:{captures:offers.length,
   // idleTime() cuts a forgotten order off after three hours. The time after it stays unknown until the next evidence.
   unclosed:offers.filter(o=>{const w=busy.get(o.id);return w&&now-w.a>12*3600000&&w.b===now}).map(o=>({at:o.captured_at,merchant:o.merchant})),
   offersLocated:offers.filter(located).length,offersTimed:offers.filter(o=>num(o.eta_minutes)>0).length,
   completed:offers.filter(finished).length,dropoffsLocated:[...cube.values()].reduce((s,c)=>s+c.dropoffs,0),pings:pings.length,
   modelRuns:logs?.length??null,runsWithProbability:logs?.filter(l=>l.p!=null).length??null,scoredRuns:logs?.filter(l=>l.scored&&l.y!=null).length??null,
   effectiveOffers:age.length?r2(age.reduce((s,x)=>s+x,0)**2/age.reduce((s,x)=>s+x*x,0)):0}
 };
}

// Where every GPS reading went, and how much idle time it placed.
export function gpsAudit({now,offers,events,pings,shifts,scans,rawPings}){
 const {fixes,minutes,forgotten,windows,open}=idleTime({offers,events,pings,shifts,scans:scans||[],now}),by=k=>fixes.filter(f=>f.source===k).length;
 const gaps=fixes.slice(1).map((p,i)=>(at(p)-at(fixes[i]))/1000).filter(g=>g>0&&g<6*3600).sort((a,b)=>a-b),online=unionMinutes(open);
 return {background:by('background'),captures:by('capture'),taps:by('tap'),scans:scans?by('scan'):null,total:fixes.length,
  otherVehicle:Math.max(0,rawPings-pings.length),offShift:fixes.filter(p=>!open.some(w=>at(p)>=w.a&&at(p)<=w.b)).length,
  medianGap:gaps.length?r2(gaps[Math.floor(gaps.length/2)]):null,forgotten,online:r2(online),delivering:r2(online+unionMinutes(windows)-unionMinutes([...open,...windows])),
  idle:r2(minutes.idle),placed:r2(minutes.located),exact:r2(minutes.gps),unknown:r2(minutes.unknown)};
}

// The learning system: every record for data quality, and the stored model run at each cell next to the live estimator.
export async function neural(driver,now=Date.now()){
 const failures=[],input=await loadHistory(driver,now,1000),models=await activeModels(driver,now).catch(()=>{failures.push('model store');return {champion:null,challenger:null}});
 const data={...input,scans:input.scans||[]},h=historyOf(data),report=quality(data,h),row=models.champion||models.challenger;
 let model=null,cells=[],error=null;
 if(row)try{
  model=prepare(row.artifact);const ids=new Set(h.spans.filter(s=>s.located).map(s=>marketCellFor(s.a.lat,s.a.lng,input.vehicle)));
  for(const id of ids){const c=cellFeature(id).properties,x=featuresAt('arrival',{t:now,pos:{lat:c.centerLat,lng:c.centerLng},runStart:now},h),p=predict(model,'arrival',x);
   cells.push({id,neural:r4(p.neural),statistical:r4(p.base),spread:r4(p.spread),outside:p.outside,x,z:scale(model,'arrival',x).map(r4)})}
 }catch(e){error=e.message;model=null}
 return {asOf:new Date(now).toISOString(),quality:report,failures:[...input.failures,...failures],error,champion:models.champion&&{version:models.champion.version,promotedAt:models.champion.promoted_at},challenger:models.challenger&&{version:models.challenger.version,createdAt:models.challenger.created_at,passed:models.challenger.passed},
  features:INPUTS,sinceTraining:row&&!error?{offers:report.distinct-row.artifact.shortfall.offers.have,arrivals:report.arrivals-row.artifact.shortfall.arrival_events.have}:null,role:models.champion?'champion':models.challenger?'challenger':null,artifact:row&&!error?row.artifact:null,cells,shadow:shadowScore(input.logs||[])};
}

const store=new Map();
export async function terminal(driver,resource,fresh=false){
 if(resource==='pulse')return pulse(driver);
 const start=performance.now();
 if(resource==='live'){const input=await loadInputs(driver),loadMs=r2(performance.now()-start);return {loadMs,...buildLive(input)}}
 if(resource==='neural')return neural(driver);
 // 90 days of GPS is the expensive read. Warm instances reuse it for four minutes; asOf always shows its true age.
 const hit=store.get(driver);
 if(!fresh&&hit&&Date.now()-Date.parse(hit.asOf)<4*M)return {...hit,cached:true};
 const input=await loadHistory(driver),loadMs=r2(performance.now()-start),result={loadMs,...buildHistory(input),gps:gpsAudit(input)};
 store.set(driver,result);return result;
}
