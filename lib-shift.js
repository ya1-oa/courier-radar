import {topUp} from './lib-uber.js';
const la=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',minute:'2-digit'});
function parts(at){
 const p=Object.fromEntries(la.formatToParts(new Date(at)).map(x=>[x.type,+x.value]));
 return {date:Date.UTC(p.year,p.month-1,p.day),minute:p.hour*60+p.minute};
}
export function workday(at){
 const {date,minute}=parts(at);
 return new Date(date-(minute<240?86400000:0)).toISOString().slice(0,10);
}
export function shiftClock(at,stop='01:00'){
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(stop))stop='01:00';
 const [h,m]=stop.split(':').map(Number),end=h*60+m,now=parts(at).minute;
 const clock=t=>t<240?t+1440:t;
 return {stopTime:stop,remainingMinutes:Math.max(0,clock(end)-clock(now))};
}
export const finished=o=>['delivered','completed'].includes(o.state);
export const working=o=>['accepted','arrived','picked_up'].includes(o.state);
export const finalTime=(o,events)=>events.filter(e=>e.offer_id===o.id&&['delivered','completed','cancelled'].includes(e.event)).at(-1)?.captured_at||o.captured_at;
export function idleClock(start,orders,events,now){
 if(!start)return {seconds:null,minutes:null};
 const rows=orders.filter(o=>Date.parse(o.captured_at)>=Date.parse(start));
 if(rows.some(working))return {seconds:0,minutes:0,busy:true};
 const terminal=rows.filter(o=>finished(o)||o.state==='cancelled');
 const last=Math.max(Date.parse(start),...terminal.map(o=>Date.parse(finalTime(o,events))));
 const seconds=Math.max(0,Math.floor((now-last)/1000));
 return {start:new Date(last).toISOString(),seconds,minutes:seconds/60,busy:false};
}
// Undo retracts the mistaken event. Do not invent free minutes inside a delivery.
export function periods(events,now){
 let start=null,end=null;
 for(const e of events){
  if(e.event==='accepted'){start=Date.parse(e.captured_at);end=null}
  if(e.event==='undo_accepted')start=null;
  if(e.event==='undo_delivered')end=null;
  if(['delivered','completed','cancelled'].includes(e.event))end=Date.parse(e.captured_at);
 }
 return start!==null&&start<(end??now)?[{a:start,b:end??now}]:[];
}
// Accept to food in hand, and food in hand to finished. Null when the pickup tap is missing, undone, or tapped together with another step.
export function pickupLegs(events){
 const w=periods(events,NaN)[0];let picked=null;
 for(const e of events){if(e.event==='picked_up')picked=e;if(e.event==='undo_picked_up'||e.event==='undo_accepted')picked=null}
 if(!w||!Number.isFinite(w.b)||!picked)return null;
 const t=Date.parse(picked.captured_at),pickup=(t-w.a)/60000,ride=(w.b-t)/60000;
 return pickup>=2&&ride>=1&&w.b-w.a<=180*60000?{pickup,ride,lat:picked.lat??null,lng:picked.lng??null}:null;
}
export function unionMinutes(windows){
 let t=0,end=0;
 for(const w of windows.slice().sort((a,b)=>a.a-b.a)){
  t+=Math.max(0,w.b-Math.max(end,w.a));
  end=Math.max(end,w.b);
 }
 return t/60000;
}

// About what the Prop 22 guarantee adds for today: time with at least one order, against the base pay of those orders.
// Uber settles it over two weeks, so this is an estimate until it is paid.
export function topUpFor(offers,events,summary,now){
 const day=workday(now),done=offers.filter(o=>finished(o)&&Number(o.payout)>0&&workday(finalTime(o,events))===day);if(!summary||!done.length)return null;
 const times=done.flatMap(o=>periods(events.filter(e=>e.offer_id===o.id),now).slice(0,1)).sort((a,b)=>a.a-b.a);let minutes=0,end=0;
 for(const t of times){minutes+=Math.max(0,t.b-Math.max(t.a,end))/60000;end=Math.max(end,t.b)}
 const n=f=>done.reduce((s,o)=>s+(Number(f(o))||0),0),x=topUp({payout:n(o=>o.final_payout??o.payout),miles:n(o=>o.miles),minutes},summary);
 return x==null?null:Math.round(x*100)/100;
}
