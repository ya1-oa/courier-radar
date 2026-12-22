// Idle time: on shift and not on a delivery. The shift clock and order taps say how long; GPS only says where.
import {milesBetween,dispatchBlock} from './lib-dispatch.js';
import {periods} from './lib-shift.js';
const M=60000,HALF=30*M;
export const LIMITS={
 // Longer without a tap, capture or fix could be a break, so that stretch is unknown: neither idle time nor zero demand.
 silentMinutes:90,
 // An order still open after this was forgotten. Time past it is unknown until the next piece of evidence.
 // An unclosed order is assumed to have taken at most twice its quote, so it cannot swallow the rest of the day.
 deliveryMinutes:180,quoteMultiple:2,
 // A shift open longer than this was left on. Activity after it does not prove the rider was online in Uber.
 shiftMinutes:960,
 // Two fixes further apart than this do not show where the rider waited between them.
 sameAreaMiles:.5,
 // Fixes this close together prove the position directly.
 gpsSeconds:150
};
export const milesApart=(a,b)=>milesBetween(a?.lat,a?.lng,b?.lat,b?.lng);
const time=x=>Date.parse(x);
// Both halves must be present: a missing longitude read as 0 is a point off Africa.
export const located=x=>!!x&&x.lat!=null&&x.lng!=null&&Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)&&!!(+x.lat||+x.lng);
// Every GPS reading Radar stores, whichever tap or screen produced it.
export function allFixes({pings=[],offers=[],events=[],scans=[]}){
 const rows=[];
 const add=(list,source,t=x=>x.captured_at,p=x=>x)=>{for(const x of list||[]){const g=p(x);if(located(g)&&Number.isFinite(time(t(x))))rows.push({captured_at:t(x),lat:+g.lat,lng:+g.lng,source})}};
 add(pings,'background');add(offers,'capture');add(events.filter(e=>e.event!=='observed'),'tap');
 add(scans,'scan',x=>x.created_at,x=>({lat:x.origin_lat,lng:x.origin_lng}));
 rows.sort((a,b)=>time(a.captured_at)-time(b.captured_at));
 return rows.filter((x,i)=>!i||time(x.captured_at)!==time(rows[i-1].captured_at));
}
function union(list){const out=[];for(const w of list.filter(w=>w.b>w.a).sort((a,b)=>a.a-b.a)){const l=out.at(-1);if(l&&w.a<=l.b){if(w.b>=l.b){l.b=w.b;l.open=w.open}}else out.push({...w})}return out}
export function idleTime({offers,events,pings,shifts,scans=[],now}){
 const byOffer=new Map();for(const e of events){if(!byOffer.has(e.offer_id))byOffer.set(e.offer_id,[]);byOffer.get(e.offer_id).push(e)}
 const limit=LIMITS.deliveryMinutes*M,silent=LIMITS.silentMinutes*M;
 let forgottenOrders=0;
 const busy=union(offers.flatMap(o=>periods(byOffer.get(o.id)||[],now).map(w=>{
  if(w.b-w.a<=limit)return w;
  forgottenOrders++;const cap=Math.min(limit,Math.max(30*M,LIMITS.quoteMultiple*(+o.eta_minutes||30)*M));return {a:w.a,b:w.a+cap,open:true};
 }))),forgotten=busy.filter(w=>w.open);
 let shiftUnknown=0;
 const open=union(shifts.map(s=>{const a=time(s.started_at),b=s.ended_at?time(s.ended_at):now,cap=a+LIMITS.shiftMinutes*M;if(b>cap)shiftUnknown+=(b-cap)/M;return {a,b:Math.min(b,cap)}}));
 const fixes=allFixes({pings,offers,events,scans}),ft=fixes.map(f=>time(f.captured_at));
 const evidence=[...new Set([...ft,...offers.map(o=>time(o.captured_at)),...events.map(e=>time(e.captured_at)),...(scans||[]).map(s=>time(s.created_at))])].filter(Number.isFinite).sort((a,b)=>a-b);
 const runs=[];
 for(const w of open){let l=w.a;for(const b of busy){if(b.b<=l||b.a>=w.b)continue;if(b.a>l)runs.push([l,b.a]);l=Math.max(l,b.b)}if(l<w.b)runs.push([l,w.b])}
 const from=(a,t)=>{let lo=0,hi=a.length;while(lo<hi){const m=(lo+hi)>>1;if(a[m]<t)lo=m+1;else hi=m}return lo};
 const spans=[],hops=[];let unknown=shiftUnknown;
 for(const [L,R] of runs){
  const marks=[L,...evidence.slice(from(evidence,L+1),from(evidence,R)),R],i0=from(ft,L),i1=from(ft,R+1);
  for(let i=i0+1;i<i1;i++)if(ft[i]-ft[i-1]<=LIMITS.gpsSeconds*1000&&milesApart(fixes[i-1],fixes[i])<=LIMITS.sameAreaMiles)hops.push([fixes[i-1],fixes[i]]);
  for(let k=1;k<marks.length;k++){
   const x=marks[k-1],y=marks[k];
   const cut=forgotten.some(w=>w.b===x);
   if(y-x>silent||cut){unknown+=(y-x)/M;continue}
   // The nearest fixes inside this same wait. A fix from before the last delivery says nothing about this one.
   const ia=from(ft,x+1)-1,ib=from(ft,y),a=ia>=i0?fixes[ia]:null,b=ib<i1?fixes[ib]:null;
   const near=!!a&&!!b&&ft[ib]-ft[ia]<=silent&&milesApart(a,b)<=LIMITS.sameAreaMiles;
   const gps=near&&ft[ib]-ft[ia]<=LIMITS.gpsSeconds*1000;
   for(let l=x;l<y;){const r=Math.min(y,(Math.floor(l/HALF)+1)*HALF);spans.push({l,r,a:near?a:null,b:near?b:null,last:a,located:near,gps,run:L,block:dispatchBlock(l)});l=r}
  }
 }
 const total=f=>spans.reduce((s,x)=>s+(f(x)?(x.r-x.l)/M:0),0);
 return {spans,hops,windows:busy,fixes,forgotten:forgottenOrders,open,minutes:{idle:total(()=>true),located:total(s=>s.located),gps:total(s=>s.gps),unknown}};
}
