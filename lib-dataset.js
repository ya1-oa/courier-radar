// Cleans stored records and turns them into model rows. Training and live inference both call featuresAt(),
// so a feature cannot mean one thing offline and another in production.
import {idleTime,milesApart,located} from './lib-exposure.js';
import {dispatchBlock} from './lib-dispatch.js';
import {PRIOR_HOURS,PRIOR_OFFERS} from './lib-matrix.js';
import {periods,workday,finished,working,pickupLegs} from './lib-shift.js';
import {marketCellFor} from './lib-network.js';
const M=60000,DAY=86400000,at=o=>Date.parse(o.captured_at);
export const SCHEMA='radar-features-1';
// Local plane in miles around Culver City. Fixed, so coordinates mean the same in every dataset version.
const ORIGIN={lat:34.0211,lng:-118.3965};
export const FEATURES={
 arrival:['east','north','placed','hourSin','hourCos','daySin','dayCos','minutesIdle','pooledRate','localRate','localHours','blockRate','recentOffers','recentHours'],
 // The next offer's payout, predicted before it appears. Its quoted minutes, miles and merchant arrive with the payout, so they are not inputs.
 offer:['east','north','placed','hourSin','hourCos','daySin','dayCos','payoutHistory','localPayout','blockPayout'],
 duration:['east','north','placed','hourSin','hourCos','daySin','dayCos','quotedMinutes','miles','stack','shop','payout','paceHistory','merchantPace','merchantSeen']
};
export const HISTORY_DAYS=90;
const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const WEEK=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function clock(t){const p=Object.fromEntries(parts.formatToParts(new Date(t)).map(x=>[x.type,x.value])),h=2*Math.PI*(+p.hour+ +p.minute/60)/24,d=2*Math.PI*WEEK.indexOf(p.weekday)/7;return {hourSin:Math.sin(h),hourCos:Math.cos(h),daySin:Math.sin(d),dayCos:Math.cos(d)}}
function place(p){return located(p)?{east:(p.lng-ORIGIN.lng)*57.34,north:(p.lat-ORIGIN.lat)*69.0,placed:1}:{east:0,north:0,placed:0}}
const LIFE={observed:0,passed:1,rejected:1,cancelled:2,accepted:3,arrived:4,picked_up:5,delivered:6,completed:6};

export function clean({offers,events,now}){
 const dropped={unreadable:0,implausible:0,duplicate:0},kept=[];
 const byOffer=new Map();for(const e of events){if(!byOffer.has(e.offer_id))byOffer.set(e.offer_id,[]);byOffer.get(e.offer_id).push(e)}
 for(const o of [...offers].sort((a,b)=>at(a)-at(b))){
  const pay=+o.payout,eta=+o.eta_minutes;
  if(!(pay>0)||!(eta>0)){dropped.unreadable++;continue}
  // Misread screens: no Uber Eats trip quotes under 3 minutes, over 2 hours, or above $150 an hour for 10+ minutes.
  if(eta<3||eta>120||pay<2||(60*pay/eta>150)){dropped.implausible++;continue}
  // The same quote captured again within 20 minutes is one offer. Keep the copy that got furthest.
  const twin=kept.findIndex(k=>at(o)-at(k)<20*M&&+k.payout===pay&&+k.eta_minutes===eta&&(!k.merchant||!o.merchant||k.merchant===o.merchant));
  if(twin>=0){dropped.duplicate++;if((LIFE[o.state]??0)>(LIFE[kept[twin].state]??0))kept[twin]={...o,first:kept[twin].first||kept[twin].captured_at};continue}
  kept.push(o);
 }
 const windows=new Map(kept.map(o=>[o.id,periods(byOffer.get(o.id)||[],now)[0]]));
 const lifecycle={delivered:0,tooShort:0,tooLong:0,untimed:0,overlapping:0,usable:0},deliveries=[];
 for(const o of kept){
  if(!finished(o))continue;lifecycle.delivered++;
  const w=windows.get(o.id),minutes=w&&(w.b-w.a)/M;
  if(!w){lifecycle.untimed++;continue}
  // Accept and finish tapped together, or finish tapped hours later, are bookkeeping and not a delivery time.
  if(minutes<3||minutes<.25*o.eta_minutes){lifecycle.tooShort++;continue}
  if(minutes>180||minutes>4*o.eta_minutes){lifecycle.tooLong++;continue}
  // Durations inside a stack describe the batch, so they are kept out of the single-delivery target.
  if(o.offer_kind==='addon'||kept.some(x=>{const v=x!==o&&windows.get(x.id);return v&&v.b-v.a<180*M&&v.a<w.b&&v.b>w.a})){lifecycle.overlapping++;continue}
  lifecycle.usable++;deliveries.push({offer:o,minutes,end:w.b,legs:pickupLegs(byOffer.get(o.id)||[])});
 }
 return {offers:kept,deliveries,dropped,lifecycle};
}
// Everything known strictly before time t. Nothing at or after t may reach a feature.
export function featuresAt(kind,{t,pos,offer,runStart},h){
 const base={...place(pos),...clock(t)},since=t-HISTORY_DAYS*DAY;
 const num=(v,d)=>v==null||!Number.isFinite(+v)?d:+v;let f;
 if(kind==='arrival'){
  let n=0,T=0,ln=0,lT=0,bn=0,bT=0,rn=0,rT=0;const block=dispatchBlock(t),recent=t-45*M;
  for(const s of h.spans){
   if(s.l>=t)break;if(s.r<=since)continue;const m=(Math.min(s.r,t)-Math.max(s.l,since))/M;T+=m;if(s.block===block)bT+=m;
   if(s.r>recent)rT+=(Math.min(s.r,t)-Math.max(s.l,recent))/M;
   if(pos&&s.located&&milesApart(s.a,pos)<.5&&(s.b===s.a||milesApart(s.b,pos)<.5)&&s.known<=t)lT+=m;
  }
  for(const o of h.arrivals){const u=at(o);if(u>=t)break;if(u<since)continue;n++;if(dispatchBlock(u)===block)bn++;if(u>recent)rn++;if(pos&&milesApart(o,pos)<.5&&h.placed.has(o.id))ln++}
  const rate=(a,b)=>60*(a+1)/(b+60),pooled=rate(n,T);
  // Same priors as the live estimator in lib-matrix.js.
  f={minutesIdle:Math.min(120,(t-runStart)/M),pooledRate:pooled,localRate:(ln+PRIOR_HOURS[0]*pooled)/(lT/60+PRIOR_HOURS[0]),localHours:lT/60,blockRate:(bn+PRIOR_HOURS[2]*pooled)/(bT/60+PRIOR_HOURS[2]),recentOffers:rn,recentHours:rT/60};
 }else if(kind==='offer'){
  const past=h.offers.filter(o=>at(o)<t&&at(o)>=since),total=a=>a.reduce((s,o)=>s+ +o.payout,0),all=(total(past)+9*3)/(past.length+3);
  const lean=a=>(total(a)+all*PRIOR_OFFERS)/(a.length+PRIOR_OFFERS),block=dispatchBlock(t);
  f={payoutHistory:all,localPayout:lean(pos?past.filter(o=>milesApart(o,pos)<.5):[]),blockPayout:lean(past.filter(o=>dispatchBlock(at(o))===block))};
 }else{
  const same=x=>offer.merchant&&x.merchant===offer.merchant,done=h.deliveries.filter(d=>d.end<t&&d.end>=since),pace=d=>d.minutes/d.offer.eta_minutes;
  const all=(done.reduce((s,d)=>s+pace(d),0)+3)/(done.length+3),m=done.filter(d=>same(d.offer));
  f={quotedMinutes:num(offer.eta_minutes,0),miles:num(offer.miles,0),stack:Math.min(4,num(offer.stack_count,1)),shop:offer.is_shop?1:0,
   payout:+offer.payout,paceHistory:all,merchantPace:(m.reduce((s,d)=>s+pace(d),0)+all*3)/(m.length+3),merchantSeen:Math.min(10,m.length)};
 }
 Object.assign(f,base);return FEATURES[kind].map(k=>Math.round(f[k]*1e6)/1e6);
}
// History in the form featuresAt() reads.
export function historyOf(input){
 const c=clean(input),kept=new Set(c.offers.map(o=>o.id)),idle=idleTime({...input,offers:input.offers});
 const spans=idle.spans.map(s=>({...s,known:s.b?Date.parse(s.b.captured_at):s.r}));
 const arrivals=c.offers.filter(o=>o.offer_kind!=='addon'&&spans.some(s=>at(o)>s.l&&at(o)<=s.r));
 const placed=new Set(arrivals.filter(o=>spans.some(s=>s.located&&at(o)>s.l&&at(o)<=s.r)).map(o=>o.id));
 return {...c,idle,spans,arrivals,placed,kept};
}
const SLOT=5*M;
export function buildDataset(input){
 const h=historyOf(input),rows={arrival:[],offer:[],duration:[]};
 const row=(kind,t,ctx,y,extra={})=>({t:new Date(t).toISOString(),group:workday(t),cell:ctx.pos?marketCellFor(+ctx.pos.lat,+ctx.pos.lng):null,block:dispatchBlock(t),x:featuresAt(kind,{t,...ctx},h),y,...extra});
 for(const s of h.spans)for(let l=s.l;l<s.r;){
  const r=Math.min(s.r,(Math.floor(l/SLOT)+1)*SLOT);
  // Position known when the slot starts: the last fix of this wait. Whether the next fix is near is not known yet.
  const pos=s.last&&l-Date.parse(s.last.captured_at)<=90*M?s.last:null;
  if(r-l>1000)rows.arrival.push(row('arrival',l,{pos,runStart:s.run},h.arrivals.filter(o=>at(o)>l&&at(o)<=r).length,{minutes:Math.round((r-l)/600)/100}));
  l=r;
 }
 const spot=o=>located(o)?o:null;
 for(const o of h.offers)rows.offer.push(row('offer',at(o),{pos:spot(o)},+o.payout));
 for(const d of h.deliveries)rows.duration.push(row('duration',at(d.offer),{pos:spot(d.offer),offer:d.offer},Math.round(d.minutes*100)/100,{quoted:+d.offer.eta_minutes,...d.legs?{pickup:Math.round(d.legs.pickup*100)/100}:{},end:new Date(d.end).toISOString()}));
 rows.duration.sort((a,b)=>a.t<b.t?-1:1);
 return {schema:SCHEMA,features:FEATURES,rows,quality:quality(input,h,rows)};
}
export function quality(input,h=historyOf(input),rows=null){
 const {offers,events,now,shifts}=input,m=h.idle.minutes,cells=new Set(),blocks={},days=new Set();
 for(const s of h.spans){const b=blocks[s.block]||={minutes:0,offers:0};b.minutes+=(s.r-s.l)/M;days.add(workday(s.l));if(s.located)cells.add(marketCellFor(s.a.lat,s.a.lng))}
 for(const o of h.arrivals)blocks[dispatchBlock(at(o))].offers++;
 for(const b of Object.values(blocks))b.minutes=Math.round(b.minutes);
 const pace=h.deliveries.map(d=>d.minutes/d.offer.eta_minutes).sort((a,b)=>a-b),q=p=>pace.length?Math.round(100*pace[Math.min(pace.length-1,Math.floor(p*pace.length))])/100:null;
 const split=h.deliveries.map(d=>d.legs).filter(Boolean),mid=k=>{const v=split.map(l=>l[k]).sort((a,b)=>a-b);return v.length?Math.round(v[v.length>>1]*10)/10:null};
 const times=offers.map(at).filter(Number.isFinite),seen={};for(const o of h.offers)if(o.merchant)seen[o.merchant]=(seen[o.merchant]||0)+1;
 return {asOf:new Date(now).toISOString(),from:times.length?new Date(Math.min(...times)).toISOString():null,captured:offers.length,distinct:h.offers.length,dropped:h.dropped,
  accepted:offers.filter(o=>working(o)||finished(o)).length,completed:offers.filter(finished).length,neverClosed:offers.filter(working).length,lifecycle:h.lifecycle,
  stacked:offers.filter(o=>o.offer_kind!=='single'||+o.stack_count>1).length,merchants:Object.keys(seen).length,merchantsRepeated:Object.values(seen).filter(n=>n>1).length,
  located:offers.filter(located).length,fixes:h.idle.fixes.length,
  idleHours:m.idle/60,placedHours:m.located/60,gpsHours:m.gps/60,unknownHours:m.unknown/60,longShifts:shifts.filter(s=>(s.ended_at?Date.parse(s.ended_at):now)-Date.parse(s.started_at)>960*M).length,
  arrivals:h.arrivals.length,cells:cells.size,workdays:days.size,blocks,legs:{n:split.length,pickup:mid('pickup'),ride:mid('ride')},pace:{median:q(.5),p10:q(.1),p90:q(.9)},
  rows:rows&&{arrival:rows.arrival.length,arrivalEvents:rows.arrival.reduce((s,r)=>s+r.y,0),offer:rows.offer.length,duration:rows.duration.length}};
}
