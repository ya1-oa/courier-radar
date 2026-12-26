// One set of orders and online time for the lab: Uber's own export as far as it goes, then what Radar recorded after it.
import {workday,periods,finished} from './lib-shift.js';
import {marketZone} from './lib-review.js';
import {sum,quantile} from './lib-stats.js';
export const M=60000,H=3600000,ms=Date.parse;
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const clockOf=t=>{const p=fmt.formatToParts(t);return +p.find(x=>x.type==='hour').value+ +p.find(x=>x.type==='minute').value/60};
export const hourOf=t=>Math.floor(clockOf(t));
export const DOW=['sun','mon','tue','wed','thu','fri','sat'],dowOf=day=>new Date(day+'T12:00:00Z').getUTCDay();
const num=v=>v==null||v===''||!Number.isFinite(+v)?null:+v,gap=(a,b)=>a&&b?(ms(b)-ms(a))/M:null;
const place=(lat,lng)=>lat==null||lng==null?null:marketZone(+lat,+lng)?.replace(/^Area (-?[\d.]+),(-?[\d.]+)$/,(_,a,b)=>'Near '+(+a).toFixed(2)+', '+(+b).toFixed(2))||null;
// Screen reading sometimes takes the phone's status bar for a restaurant. A name like that is dropped, not shown.
export const named=s=>{s=String(s||'').trim();return !s||/%|battery|\b[45]G|^[\d.:]|[•|]/i.test(s)||(s.match(/[a-z]/gi)||[]).length<4||/^I[VIl]+$/.test(s)?null:s};

export function build({trips,online,extra,offers,events,shifts,summary,now}){
 const floor=summary?.floor||null,mile=summary?.mile??.37,fit=summary?.basePay||null;
 const seenTo=Math.max(0,...online.map(s=>ms(s.ended_at))),byOffer=new Map();for(const e of events)byOffer.has(e.offer_id)?byOffer.get(e.offer_id).push(e):byOffer.set(e.offer_id,[e]);
 const orders=trips.filter(t=>t.dropped_at&&ms(t.accepted_at)<=seenTo).map(t=>({source:'uber',a:ms(t.accepted_at),b:ms(t.dropped_at),asked:t.requested_at?ms(t.requested_at):null,to:num(t.to_pickup_miles),ride:num(t.delivery_miles),
  base:num(t.base),tip:num(t.tip),pay:t.base==null?null:+t.base+ +t.tip,go:gap(t.accepted_at,t.arrived_pickup_at),wait:gap(t.arrived_pickup_at,t.picked_up_at),carry:gap(t.picked_up_at,t.dropped_at),place:place(t.pickup_lat,t.pickup_lng)}));
 const open=shifts.map(s=>({a:ms(s.started_at),b:s.ended_at?ms(s.ended_at):now})).filter(s=>s.a>=seenTo&&s.b>s.a);
 for(const o of offers){
  if(!finished(o)||ms(o.captured_at)<=seenTo)continue;
  const w=periods(byOffer.get(o.id)||[],now)[0],pay=num(o.final_payout??o.payout);if(!w||pay==null)continue;
  // A finish tapped long after the drop-off says nothing about the ride. Uber's quoted time stands in for it, and it is marked.
  const eta=num(o.eta_minutes),shift=open.find(s=>w.a>=s.a-5*M&&w.a<=s.b),late=eta>0&&((w.b-w.a)/M>2.5*eta||shift&&w.b>shift.b+10*M),b=late?Math.min(w.a+eta*M,shift?.b??Infinity):w.b,miles=num(o.miles);
  const base=fit&&miles!=null?Math.min(pay,Math.max(1,o.stack_count||1)*fit[0]+fit[1]*miles):null;
  orders.push({source:'radar',a:w.a,b,late,asked:null,to:null,ride:miles,pay,baseGuess:base,tipGuess:base==null?null:pay-base,base:null,tip:null,go:null,wait:null,carry:null,merchant:named(o.merchant),quote:eta,place:place(o.lat,o.lng),shop:!!o.is_shop,offerId:o.id});
 }
 orders.sort((x,y)=>x.a-y.a);
 // Offers Radar saw on screen tell the restaurant and the quoted minutes of the Uber record that starts with them.
 for(const o of offers){const w=periods(byOffer.get(o.id)||[],now)[0],t=w?.a??ms(o.captured_at);if(t>seenTo||!(+o.payout>0)||['passed','rejected'].includes(o.state))continue;
  const m=orders.filter(x=>x.source==='uber'&&!x.offerId&&Math.abs(x.a-t)<3*M&&(x.pay==null||Math.abs(x.pay-(o.final_payout??o.payout))<=Math.max(1.5,.25*o.payout))).sort((x,y)=>Math.abs(x.a-t)-Math.abs(y.a-t))[0];
  if(m&&(o.stack_count||1)===1){m.merchant=named(o.merchant);m.quote=num(o.eta_minutes);m.shop=!!o.is_shop;m.offerId=o.id}}
 const segments=online.filter(s=>ms(s.ended_at)>ms(s.started_at)).map(s=>({a:ms(s.started_at),b:ms(s.ended_at),busy:s.state!=='open'}));
 for(const s of open){let t=s.a;for(const o of orders.filter(o=>o.source==='radar'&&o.b>s.a&&o.a<s.b).sort((x,y)=>x.a-y.a)){const a=Math.max(t,o.a),b=Math.min(s.b,o.b);if(a>t)segments.push({a:t,b:a,busy:false});if(b>a){segments.push({a,b,busy:true});t=b}}if(t<s.b)segments.push({a:t,b:s.b,busy:false})}
 segments.sort((x,y)=>x.a-y.a);
 let reach=0;
 orders.forEach((o,i)=>{
  const next=orders.find((x,k)=>k>i&&x.a>=o.a);
  Object.assign(o,{day:workday(o.a),clock:clockOf(o.a),hour:hourOf(o.a),miles:(o.to||0)+(o.ride||0),minutes:(o.b-o.a)/M,lag:o.asked!=null?Math.max(0,(o.a-o.asked)/M):null,stacked:o.a<reach-20000||!!next&&next.a<o.b-20000,after:next&&next.a>=o.b-20000&&next.a-o.b<90*M?Math.max(0,(next.a-o.b)/M):null});
  reach=Math.max(reach,o.b);o.dow=dowOf(o.day);o.weekend=[0,6].includes(o.dow);o.rate=o.pay!=null&&o.minutes>=3?60*o.pay/o.minutes:null;
 });
 // Time carrying two orders is shared between them, so no minute is paid for twice.
 const edges=[...new Set(orders.flatMap(o=>[o.a,o.b]))].sort((x,y)=>x-y);for(const o of orders)o.share=0;let from=0;
 for(let i=0;i<edges.length-1;i++){const a=edges[i],b=edges[i+1];while(from<orders.length&&orders[from].b<=a&&orders[from].a<a-6*H)from++;const on=[];for(let k=from;k<orders.length&&orders[k].a<=a;k++)if(orders[k].b>a)on.push(orders[k]);for(const o of on)o.share+=(b-a)/M/on.length}
 for(const o of orders){const tip=o.tip??o.tipGuess;o.worth=tip==null?null:floor?floor*o.share/60+mile*o.miles+tip:o.pay}
 // Each workday split by clock hour: minutes online, minutes on an order, and what those came to.
 const cells=new Map(),cell=(day,hour)=>{const k=day+'|'+hour;if(!cells.has(k))cells.set(k,{day,hour,online:0,busy:0,orders:0,tips:0,miles:0,pay:0});return cells.get(k)};
 for(const s of segments){for(let a=s.a;a<s.b;){const n=Math.min(s.b,(Math.floor(a/H)+1)*H),c=cell(workday(a),hourOf(a));c.online+=(n-a)/M;if(s.busy)c.busy+=(n-a)/M;a=n}}
 for(const o of orders){const c=cell(o.day,o.hour);c.orders++;c.miles+=o.miles;c.pay+=o.pay||0;c.tips+=o.tip??o.tipGuess??0}
 const grid=[...cells.values()];for(const c of grid){c.income=floor?floor*c.busy/60+mile*c.miles+c.tips:c.pay;c.dow=dowOf(c.day);c.weekend=[0,6].includes(c.dow)}
 const days=[...new Set(grid.filter(c=>c.online>0||c.orders).map(c=>c.day))].sort();
 return {now,orders,segments,grid,days,extra,floor,mile,fit,seenTo,
  offers:offers.filter(o=>+o.payout>0).map(o=>{const w=periods(byOffer.get(o.id)||[],now)[0],e=num(o.eta_minutes),p=+o.payout,mi=num(o.miles),base=fit&&mi!=null?Math.min(p,Math.max(1,o.stack_count||1)*fit[0]+fit[1]*mi):null;
   return {id:o.id,t:ms(o.captured_at),day:workday(ms(o.captured_at)),merchant:named(o.merchant),pay:p,miles:mi,quote:e,state:o.state,shop:!!o.is_shop,kind:o.offer_kind,taken:!!w||!['passed','rejected','observed'].includes(o.state),passedAt:ms((byOffer.get(o.id)||[]).findLast(x=>['passed','rejected'].includes(x.event))?.captured_at)||null,worth:base!=null&&e>0&&floor?floor*e/60+mile*mi+p-base:null}}).sort((a,b)=>a.t-b.t)};
}
export const income=g=>sum(g,c=>c.income),online=g=>sum(g,c=>c.online)/60;
export const perHour=g=>{const h=online(g);return h>0?income(g)/h:null};
// What an online hour has brought at each clock hour. Thin hours lean on their neighbours, and recent weeks count more.
// Weekday against weekend was tried and did not predict better, so it is left out.
export function hourly(data,{before=null,memory=60}={}){
 const g=data.grid.filter(c=>(!before||c.day<before)&&c.online>0),last=Date.parse(before||data.days.at(-1)||'2000-01-01'),K=3;
 const at=Array.from({length:24},()=>({i:0,o:0,b:0,days:new Set()}));for(const c of g){const w=Math.exp((Date.parse(c.day)-last)/864e5/memory),x=at[c.hour];x.i+=w*c.income;x.o+=w*c.online/60;x.b+=w*c.busy/60;if(c.online>=10)x.days.add(c.day)}
 const o=sum(at,x=>x.o),all=o?sum(at,x=>x.i)/o:0,share=o?sum(at,x=>x.b)/o:0;
 return at.map((c,h)=>{const near=[-1,1].map(k=>at[(h+k+24)%24]),n=sum(near,x=>x.o)+K,lean=(f,base)=>(c[f]+K*(sum(near,x=>x[f])+K*base)/n)/(c.o+K);return {hour:h,rate:lean('i',all),busy:lean('b',share),days:c.days.size}});
}
// The best hours to work: at most two blocks of two hours or more. An hour seen on fewer than five days is never promised.
export function bestHours(hours,want,{from=7,to=23}={}){
 const at=h=>hours[h%24].days>=5?hours[h%24].rate:0,block=(a,n)=>{let s=0;for(let i=0;i<n;i++)s+=at(a+i);return s};let best=null;
 const put=(blocks)=>{const v=sum(blocks,([a,n])=>block(a,n));if(!best||v>best.value+1e-9)best={blocks,value:v}};
 for(let a=from;a+want<=to;a++)put([[a,want]]);
 for(let n=2;n<=want-2;n++)for(let a=from;a+n<=to;a++)for(let b=a+n+1;b+want-n<=to;b++)put([[a,n],[b,want-n]]);
 return best;
}
// How far real days have landed from what their hours usually bring.
export function spread(data,hours,before=null){
 const out=[];for(const d of data.days){if(before&&d>=before)continue;const g=data.grid.filter(c=>c.day===d),o=online(g);if(o<2)continue;const e=sum(g,c=>c.online/60*hours[c.hour].rate);if(e>0)out.push(income(g)/e)}
 return out.length>=10?{n:out.length,lo:quantile(out,.1),mid:quantile(out,.5),hi:quantile(out,.9)}:null;
}
