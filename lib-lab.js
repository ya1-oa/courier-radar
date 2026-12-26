// The terminal's command line. Each command reads the same orders and online time and returns plain blocks to draw.
// Nothing here writes. A figure that cannot be worked out from the records is left out and said to be missing.
import {select,newest} from './api/_shared.js';
import {workday} from './lib-shift.js';
import {build,hourly,bestHours,spread,income,online,perHour,hourOf,DOW,dowOf,M} from './lib-labdata.js';
import {sum,mean,quantile,range,regress,difference,survivors,ranks,pearson} from './lib-stats.js';

const usd=(v,d=2)=>v==null||!Number.isFinite(v)?'—':(v<0?'−\u2060$':'$')+Math.abs(v).toFixed(d),n1=(v,d=1)=>v==null||!Number.isFinite(v)?'—':v.toFixed(d),pc=v=>v==null?'—':Math.round(100*v)+'%';
const hr=h=>{h=(h+24)%24;return (h%12||12)+(h<12?' AM':' PM')},span=([a,n])=>hr(a)+' to '+hr(a+n),mdy=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const at=t=>new Date(t).toLocaleTimeString('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',minute:'2-digit'}),ci=(r,f)=>r?f(r.lo)+' to '+f(r.hi):'too few days';
const text=(v,tone)=>({t:'text',v,tone}),kv=(title,rows)=>({t:'kv',title,rows:rows.filter(Boolean)}),table=(title,head,rows,note)=>({t:'table',title,head,rows,note}),bars=(title,unit,rows,note)=>({t:'bars',title,unit,rows,note}),steps=(title,items)=>({t:'steps',title,items:items.filter(Boolean)});
export class Ask extends Error{}
const has=(o,k)=>k!=null&&Object.hasOwn(o,k);

// Words a question can use.
export const METRICS={
 pay:['Pay with tip','usd',o=>o.pay],base:['Base pay','usd',o=>o.base],tip:['Tip','usd',o=>o.tip],worth:['Real worth','usd',o=>o.worth],minutes:['Minutes, accept to drop-off','min',o=>o.minutes],miles:['Miles, pickup leg included','mi',o=>o.miles],
 wait:['Minutes at the restaurant','min',o=>o.wait],after:['Minutes from drop-off to next order','min',o=>o.after],lag:['Minutes from restaurant asked to you asked','min',o=>o.lag],rate:['Pay per hour on the order','usd',o=>o.rate],to:['Miles to pickup','mi',o=>o.to],notip:['Orders with no tip','pct',o=>o.tip==null?null:+(o.tip===0)]};
const band=(f,cuts,unit)=>o=>{const v=f(o);if(v==null)return null;const i=cuts.findIndex(c=>v<c);return i===0?'under '+cuts[0]+unit:i<0?cuts.at(-1)+unit+' or more':cuts[i-1]+' to '+cuts[i]+unit};
export const GROUPS={hour:[o=>hr(o.hour),o=>o.hour<4?o.hour+24:o.hour],day:[o=>DOW[o.dow],o=>(o.dow+6)%7],month:[o=>o.day.slice(0,7),o=>o.day],place:[o=>o.place],restaurant:[o=>o.merchant||null],
 distance:[band(o=>o.ride,[.5,1,1.5,2,3],' mi'),o=>o.ride],late:[band(o=>o.lag,[.5,1,2,4,8],' min'),o=>o.lag],wait:[band(o=>o.wait,[2,5,10,20],' min'),o=>o.wait],stacked:[o=>o.stacked?'with another order':'alone'],weekend:[o=>o.weekend?'weekend':'weekday']};
const fmt={usd,min:v=>n1(v),mi:v=>n1(v,2),pct:pc};
const FIELDS={...Object.fromEntries(Object.entries(METRICS).map(([k,m])=>[k,m[2]])),hour:o=>o.hour,distance:o=>o.ride,late:o=>o.lag,ride:o=>o.ride};
const WORDS={breakfast:o=>o.clock>=6&&o.clock<10.5,lunch:o=>o.clock>=10.5&&o.clock<14.5,afternoon:o=>o.clock>=14.5&&o.clock<16.5,dinner:o=>o.clock>=16.5&&o.clock<21,night:o=>o.clock>=21||o.clock<4,weekend:o=>o.weekend,weekday:o=>!o.weekend,stacked:o=>o.stacked,alone:o=>!o.stacked,...Object.fromEntries(DOW.map((d,i)=>[d,o=>o.dow===i]))};
export function filter(words){
 return words.filter(w=>w!=='and').map(w=>{
  if(has(WORDS,w))return WORDS[w];
  const m=/^([a-z]+)(<=|>=|<|>|=)(\d+(?:\.\d+)?)$/.exec(w);
  if(!m||!has(FIELDS,m[1]))throw new Ask('I do not know "'+w+'". Filters look like miles<2, hour>=17, lunch or fri.');
  const f=FIELDS[m[1]],v=+m[3];return o=>{const x=f(o);return x!=null&&Number.isFinite(x)&&({'<':x<v,'>':x>v,'<=':x<=v,'>=':x>=v,'=':x===v})[m[2]]};
 });
}
const metric=k=>{if(!has(METRICS,k))throw new Ask((k?'I do not know "'+k+'". ':'')+'I can measure '+Object.keys(METRICS).join(', ')+'.');return METRICS[k]};
const keep=(rows,fs)=>rows.filter(o=>fs.every(f=>f(o)));
const when=rows=>rows.length?mdy(rows[0].day)+' to '+mdy(rows.at(-1).day):'none';

// ---------- the day ----------
export function dayFor(d,words){
 const w=words.find(x=>/^\d{4}-\d\d-\d\d$/.test(x)||/^\d{1,2}\/\d{1,2}$/.test(x)||['today','yesterday',...DOW].includes(x)),today=workday(d.now);
 if(!w)return d.days.at(-1);if(w==='today')return today;if(w==='yesterday')return workday(d.now-864e5);
 if(DOW.includes(w))return [...d.days].reverse().find(x=>dowOf(x)===DOW.indexOf(w))||today;
 if(w.includes('/')){const [m,x]=w.split('/').map(v=>v.padStart(2,'0'));return [...d.days].reverse().find(y=>y.slice(5)===m+'-'+x)||today.slice(0,5)+m+'-'+x}
 return w;
}
export function debrief(d,words=[]){
 const day=dayFor(d,words),g=d.grid.filter(c=>c.day===day),orders=d.orders.filter(o=>o.day===day),hours=hourly(d,{before:day}),on=online(g),title='Debrief, '+(day?mdy(day):'no day');
 if(!g.length||on<.1)return {title,blocks:[text(day?'No time online is recorded for '+mdy(day)+'.':'No day is recorded yet.')],next:d.days.length?['debrief '+d.days.at(-1),'plan']:[]};
 const got=income(g),busy=sum(g,c=>c.busy)/60,idle=on-busy,usual=sum(g,c=>c.online/60*hours[c.hour].rate),usualBusy=sum(g,c=>c.online/60*hours[c.hour].busy),known=orders.filter(o=>o.worth!=null),radar=orders.some(o=>o.source==='radar')||!orders.length;
 const perBusy=usualBusy?usual/usualBusy:0,fromTime=(busy-usualBusy)*perBusy,fromPay=got-usual-fromTime,want=Math.max(1,Math.round(on)),best=bestHours(hours,want),worked=usual/on*want,first=g.length&&d.days.indexOf(day)<20;
 const out=[text(first?'You made about '+usd(got,0)+' in '+n1(on)+' hours online, '+usd(got/on)+' an hour.':'You made about '+usd(got,0)+' in '+n1(on)+' hours online, '+usd(got/on)+' an hour. Those same hours usually bring '+usd(usual,0)+'.',got>=usual?'good':'warn')];
 out.push(kv('The day',[['Orders finished',String(orders.length)],['Pay Uber showed',usd(sum(orders,o=>o.pay||0))],d.floor&&['Real worth, guarantee and mileage counted',usd(got)],['On an order',n1(busy)+' h ('+pc(busy/on)+')'],['Waiting',n1(idle)+' h, usually '+n1(on-usualBusy)+' h'],['Miles on orders',n1(sum(orders,o=>o.miles))]]));
 const leaks=[];
 if(!first){
  leaks.push([fromTime<0?'More waiting than usual':'Less waiting than usual',fromTime,n1(Math.abs(busy-usualBusy)*60,0)+' min '+(fromTime<0?'less':'more')+' on orders than those hours usually give']);
  leaks.push([fromPay<0?'Orders paid less than usual':'Orders paid more than usual',fromPay,usd(busy?got/busy:0)+' an hour on orders, usually '+usd(perBusy)]);
  if(on>=1.5&&worked-best.value<-2)leaks.push(['Hours chosen',worked-best.value,best.blocks.map(span).join(' and ')+' usually brings '+usd(best.value,0)+' for '+want+' h']);
 }
 const weak=known.map(o=>({o,gain:o.worth-hours[o.hour].rate*o.share/60})).filter(x=>x.gain<-2).sort((a,b)=>a.gain-b.gain);
 // The same offer read twice, once passed and once taken, was taken.
 const passes=d.offers.filter(o=>o.day===day&&!o.taken&&o.worth!=null&&!orders.some(x=>x.pay!=null&&Math.abs(x.pay-o.pay)<.02&&Math.abs(x.a-o.t)<20*M)).map(o=>({o,gain:o.worth-hours[hourOf(o.t)].rate*o.quote/60})).filter(x=>x.gain>2).sort((a,b)=>b.gain-a.gain);
 for(const x of passes.slice(0,3))leaks.push(['Passed '+(x.o.merchant||'an offer')+', '+at(x.o.t),-x.gain,usd(x.o.pay)+' for '+x.o.quote+' min was worth more than waiting']);
 for(const x of weak.slice(0,3))leaks.push(['Took '+(x.o.merchant||'an order')+', '+at(x.o.a),x.gain,usd(x.o.pay)+' over '+n1(x.o.share,0)+' min was worth less than waiting']);
 if(leaks.length)out.push(table('Where the money went',['What','About','Why'],leaks.sort((a,b)=>a[1]-b[1]).map(([a,v,c])=>[a,(v>0?'+':'')+usd(v),c]),'Estimates against your own earlier days. They overlap, so do not add them up.'));
 const line=[];for(const s of d.segments.filter(s=>workday(s.a)===day)){if(!s.busy&&(s.b-s.a)>=5*M)line.push([s.a,at(s.a),'Waiting','',n1((s.b-s.a)/M,0)+' min',''])}
 for(const o of orders)line.push([o.a,at(o.a),o.merchant||o.place||'Order',usd(o.pay),n1(o.minutes,0)+' min'+(o.late?' quoted':''),o.worth==null?'—':usd(o.worth)]);
 out.push(table('What happened',['Time','','Pay','Took','Real worth'],line.sort((a,b)=>a[0]-b[0]).map(r=>r.slice(1))));
 const late=orders.filter(o=>o.late).length,gaps=[];
 if(radar)gaps.push('This day comes from Radar taps. Orders Radar missed are not in it, and the split between base pay and tip is estimated.');
 if(late)gaps.push(late+(late===1?' order was':' orders were')+' finished in Radar long after the drop-off, so Uber’s quoted time is used.');
 if(gaps.length)out.push(text(gaps.join(' '),'dim'));
 const todo=[];
 if(!first&&fromTime<-3)todo.push('Waiting cost the most. '+(best.value-worked>2?'Start with '+best.blocks.map(span).join(' and ')+'.':'After 15 quiet minutes, check the Move advice in Radar.'));
 else if(!first&&best.value-worked>5)todo.push('Work '+best.blocks.map(span).join(' and ')+' for the same '+want+' hours.');
 if(passes.length)todo.push('Take offers like the '+usd(passes[0].o.pay)+' one at '+at(passes[0].o.t)+', '+passes[0].o.quote+' min.');
 if(weak.length)todo.push('Pass on orders like the '+usd(weak[0].o.pay)+' one at '+at(weak[0].o.a)+'.');
 if(late)todo.push('Tap picked up and dropped off when they happen, so tomorrow’s debrief is exact.');
 if(todo.length)out.push(steps('Do better next time',todo.slice(0,3)));
 return {title,blocks:out,next:['plan','late','hours','debrief '+(d.days[d.days.indexOf(day)-1]||day)]};
}
// The least a 20-minute, 1.5-mile order should show at an hour for it to beat waiting.
export function least(d,rate,minutes=20,miles=1.5){if(!d.floor||!d.fit)return null;const base=d.fit[0]+d.fit[1]*miles;return base+Math.max(0,(rate-d.floor)*minutes/60-d.mile*miles)}
export function plan(d,words=[]){
 const now=workday(d.now),named=words.find(w=>DOW.includes(w)),tomorrow=workday(d.now+864e5),late=hourOf(d.now)>=20||hourOf(d.now)<4;
 let day=words.includes('today')?now:words.includes('tomorrow')||late?tomorrow:now;if(named)for(let i=0;i<7;i++){const x=workday(d.now+i*864e5);if(dowOf(x)===DOW.indexOf(named)){day=x;break}}
 if(d.days.length<10)return {title:'Plan',blocks:[text('A plan needs at least 10 recorded days. There are '+d.days.length+'.')],next:['help']};
 const hours=hourly(d,{before:day}),ask=words.map(w=>/^(\d{1,2})h$/.exec(w)?.[1]).find(Boolean),goal=words.map(w=>/^\$(\d{2,3})$/.exec(w)?.[1]).find(Boolean),usual=quantile(d.days.slice(-30).map(x=>online(d.grid.filter(c=>c.day===x))).filter(x=>x>=1),.5)||5;
 let want=ask?Math.max(2,Math.min(12,+ask)):Math.max(2,Math.round(usual)),best=bestHours(hours,want);
 if(goal&&!ask)for(want=2;want<=12;want++){best=bestHours(hours,want);if(best.value>=+goal)break}want=Math.min(12,want);
 const s=spread(d,hours),inPlan=h=>best.blocks.some(([a,n])=>h>=a&&h<a+n),top=hours.slice(7,23).filter(x=>x.days>0),mid=quantile(top.map(x=>x.rate),.5),thin=top.filter(x=>x.days<15&&!inPlan(x.hour)&&x.rate>=mid*.9).sort((a,b)=>b.rate-a.rate)[0];
 const out=[text('Work '+best.blocks.map(span).join(', then ')+'. That is '+want+' hours and usually brings about '+usd(best.value*(s?.mid??1),0)+'.','good')];
 out.push(kv(mdy(day),[['Hours',String(want)],s&&['Eight days in ten land between',usd(best.value*s.lo,0)+' and '+usd(best.value*s.hi,0)],goal&&['For '+usd(+goal,0),best.value>=+goal?want+' hours at your usual rate':'Not reached in 12 hours at your usual rate'],['Counted','Pay, tips, the guarantee and mileage']]));
 out.push(bars('Real pay per online hour','usd',top.map(x=>({k:hr(x.hour),v:x.rate,on:inPlan(x.hour),note:x.days+' days'})),'Bright hours are in the plan. Recent weeks count more, and thin hours lean on the hours beside them.'));
 const rows=best.blocks.flatMap(([a,n])=>Array.from({length:n},(_,i)=>a+i)).map(h=>[hr(h),usd(hours[h].rate),usd(least(d,hours[h].rate)),usd(least(d,hours[h].rate,35,3))]);
 if(d.floor&&d.fit)out.push(table('What an order should show',['Hour','Waiting brings','20 min, 1.5 mi','35 min, 3 mi'],rows,'Below this, waiting usually pays more. Radar’s live call also knows where you are, so it wins if they differ.'));
 out.push(steps('Today’s work',[best.blocks[0]&&'Be online near your usual spot by '+hr(best.blocks[0][0])+'.',best.blocks[1]?'Break from '+hr(best.blocks[0][0]+best.blocks[0][1])+' to '+hr(best.blocks[1][0])+'. Those hours pay less.':null,thin?'Test when you can: '+hr(thin.hour)+'. It looks like '+usd(thin.rate,0)+' an hour, but on only '+thin.days+' days.':null,'Run debrief when you finish. It scores the day against this.']));
 return {title:'Plan, '+mdy(day),blocks:out,next:['check','plan 8h','plan $150','hours']};
}
// Would the plan have worked? Every day is judged with only the days before it.
export function check(d){
 const a=[],b=[],real=[];for(const day of d.days.slice(20)){const g=d.grid.filter(c=>c.day===day),t=online(g);if(t<2)continue;const h=hourly(d,{before:day});a.push(sum(g,c=>c.online/60*h[c.hour].rate)/t);b.push(perHour(d.grid.filter(c=>c.day<day)));real.push(perHour(g))}
 if(real.length<10)return {title:'Check',blocks:[text('This needs 30 recorded days.')],next:['plan']};
 const off=x=>mean(x.map((v,i)=>Math.abs(v-real[i]))),r=pearson(ranks(a),ranks(real)),mid=quantile(a,.5),hi=mean(real.filter((_,i)=>a[i]>=mid)),lo=mean(real.filter((_,i)=>a[i]<mid));
 return {title:'Does the plan work?',blocks:[text('On '+real.length+' past days, knowing only the days before, the hours it rated better brought '+usd(hi)+' an hour and the hours it rated worse brought '+usd(lo)+'.',hi>lo?'good':'warn'),kv('Score',[['Hour table, usual miss',usd(off(a))+' an hour'],['One flat average, usual miss',usd(off(b))+' an hour'],['Agreement in order, 1 is perfect',n1(r,2)]]),text('It is good at picking hours and poor at promising a dollar figure for one day.','dim')],next:['plan','hours']};
}

// ---------- how Uber works ----------
const priced=d=>d.orders.filter(o=>o.source==='uber'&&o.base!=null&&o.to!=null&&o.ride!=null);
export function fare(d){
 const rows=priced(d).filter(o=>!o.stacked),xs=[['Every order starts at',null],['Each mile to the restaurant',o=>o.to],['Each mile to the customer',o=>o.ride],['Each minute at the restaurant',o=>o.wait],['Each minute the order was asked late',o=>o.lag==null?null:Math.min(o.lag,20)]],m=regress(rows,o=>o.base,xs.slice(1).map(x=>x[1]));
 if(!m||m.days<20)return {title:'Fare',blocks:[text('This needs more of Uber’s own trip records.')],next:['help']};
 const sure=r=>r&&(r.lo>0||r.hi<0);
 const months=[...new Set(m.rows.map(o=>o.day.slice(0,7)))].map(k=>{const x=m.rows.filter(o=>o.day.startsWith(k));const f=a=>mean(a.map(o=>o.base-m.guess(o))),r=range(x,f);return {k:new Date(k+'-15').toLocaleDateString('en-US',{timeZone:'UTC',month:'short'}),v:f(x),lo:r?.lo,hi:r?.hi,n:x.length,note:x.length+' orders'}}).filter(x=>x.n>=15),last=months.at(-1),shift=last&&(last.hi<0||last.lo>0)?' Lately it has run about '+usd(Math.abs(last.v))+' an order '+(last.v<0?'below':'above')+' that.':'';
 return {title:'How Uber sets base pay',blocks:[text('Base pay is mostly a flat start plus the ride to the customer. '+(sure(m.range[1])?'':'The miles to the restaurant add nothing you can see.')+shift,'good'),
  table('Best fit on '+m.n+' single orders',['Part','Adds','90% range','Real?'],xs.map(([k],i)=>[k,usd(m.coef[i]),ci(m.range[i],usd),i===0?'':sure(m.range[i])?'yes':'not proven'])),
  kv('How good is it',[['Explains',pc(m.r2)+' of the differences'],['Usual miss',usd(m.off)+' an order']]),
  months.length>1?bars('Base pay against this formula, by month','usd',months,'Above zero means Uber paid more than the formula that month.'):null,
  text('Uber’s export keeps pay and trips in separate files. They were matched by time and distance, so the distance part may look a little cleaner than it is. The rest of the price is Uber’s and cannot be seen.','dim')].filter(Boolean),next:['late','guarantee','fit base ~ ride + wait','tips']};
}
export function late(d){
 const rows=priced(d).filter(o=>o.lag!=null),cuts=[[0,.5],[.5,1],[1,2],[2,4],[4,8],[8,1e9]],L=o=>o.lag>2,F=o=>o.lag<=2,b=difference(rows,L,F,o=>o.base),t=difference(rows,L,F,o=>o.tip),z=difference(rows,L,F,o=>o.pay),w=difference(rows.filter(o=>o.worth!=null),L,F,o=>o.worth);
 if(b.diff==null||t.diff==null)return {title:'Late orders',blocks:[text('This needs more of Uber’s own trip records.')],next:['help']};
 const both=b.lo>0&&t.hi<0;
 return {title:'Orders that reach you late',blocks:[text(both?'When Uber takes over 2 minutes to ask you, base pay is '+usd(b.diff)+' higher and the tip is '+usd(-t.diff)+' lower.':'Late orders do not clearly differ from fresh ones.',both?'good':null),
  table('By how long the restaurant’s request waited before you took it',['Waited','Orders','Base','Tip','No tip'],cuts.map(([a,c])=>{const x=rows.filter(o=>o.lag>=a&&o.lag<c);return [c>99?a+'+ min':a+' to '+c+' min',String(x.length),usd(mean(x.map(o=>o.base))),usd(mean(x.map(o=>o.tip))),pc(mean(x.map(o=>+(o.tip===0))))]})),
  kv('Over 2 minutes against under',[['Base pay',usd(b.diff)+' ('+ci(b,usd)+')'],['Tip',usd(t.diff)+' ('+ci(t,usd)+')'],['Together',usd(z.diff)+' ('+ci(z,usd)+')'],w.diff!=null&&['Real worth',usd(w.diff)+' ('+ci(w,usd)+')']]),
  text(both?'This fits Uber raising base pay as other couriers turn an order down for its tip. The records show the pattern, not the reason.':'More orders are needed.','dim'),
  d.floor?text('The raise is mostly not yours to keep: the guarantee tops up base pay anyway, so a dollar of tip is worth more than a dollar of base.','warn'):null].filter(Boolean),next:['guarantee','fare','tip by late','tips']};
}
export function guarantee(d){
 if(!d.floor)return {title:'Guarantee',blocks:[text('Uber’s guarantee payments have not been imported.')],next:['help']};
 const start=x=>Date.parse(x+'T11:00:00Z'),rows=d.extra.filter(x=>x.kind==='prop22'&&x.period_start).map(x=>{const a=start(x.period_start),b=start(x.period_end),O=priced(d).filter(o=>o.a>=a&&o.a<b),act=sum(d.segments.filter(s=>s.busy),s=>Math.max(0,Math.min(b,s.b)-Math.max(a,s.a)))/36e5;return {k:x.period_start,paid:+x.amount,guess:d.floor*act+d.mile*sum(O,o=>o.miles)-sum(O,o=>o.base),act}}).sort((a,b)=>a.k<b.k?-1:1);
 const all=d.extra.filter(x=>x.kind==='prop22'),O=priced(d),base=sum(O,o=>o.base),tips=sum(O,o=>o.tip),paid=sum(all,x=>+x.amount),ex=(tip,min,mi)=>d.floor*min/60+d.mile*mi+tip;
 return {title:'The guarantee is your real base pay',blocks:[text('Uber has topped you up '+all.length+' times, '+usd(paid,0)+' in all. While that goes on, base pay barely matters. You are paid for minutes on an order, plus tips, plus miles.','good'),
  kv('What each order is really worth',[['Each hour on an order',usd(d.floor)],['Each mile',usd(d.mile)],['Tips','all of it, on top']]),
  table('Two orders that look alike',['Order','Uber shows','Real worth'],[['$7 with no tip, 20 min, 1.5 mi',usd(7),usd(ex(0,20,1.5))],['$7 with a $4 tip, 20 min, 1.5 mi',usd(7),usd(ex(4,20,1.5))]]),
  kv('Where the money came from',[['Base pay',usd(base,0)],['Tips',usd(tips,0)],['Guarantee',usd(paid,0)],['Share from the guarantee',pc(paid/(base+tips+paid))]]),
  rows.length?table('Does the formula match what Uber paid?',['Two weeks from','Formula','Uber paid','Off by'],rows.map(r=>[mdy(r.k).slice(5),usd(r.guess,0),usd(r.paid,0),usd(r.guess-r.paid,0)]),'The hourly figure was worked out from the last four payments, so those match partly by design. The older ones are the real test.'):null,
  text('It is settled every two weeks. If base pay ever beats the guarantee over a whole period, base pay starts to count again.','dim')].filter(Boolean),next:['late','tips','debrief','whatif hours 11-14 16-20']};
}
export function dispatch(d){
 const waits=[];for(const s of d.segments){if(s.busy)continue;const l=waits.at(-1);if(l&&s.a-l.b<5000)l.b=s.b;else waits.push({a:s.a,b:s.b,day:workday(s.a)})}
 const starts=d.orders.map(o=>o.a);for(const w of waits){w.min=(w.b-w.a)/M;w.hit=starts.some(t=>Math.abs(t-w.b)<=25000)}
 const cuts=[[0,5],[5,10],[10,20],[20,40],[40,1e9]],haz=cuts.map(([a,b])=>{const f=x=>{const t=sum(x,w=>Math.max(0,Math.min(b,w.min)-a));return t>=60?60*x.filter(w=>w.hit&&w.min>=a&&w.min<b).length/t:null},r=range(waits,f);return {k:b>99?a+'+ min':a+' to '+b+' min',v:f(waits),lo:r?.lo,hi:r?.hi}}).filter(x=>x.v!=null);
 const O=d.orders.filter(o=>o.source==='uber'),to=O.map(o=>o.to).filter(x=>x!=null),far=difference(O.filter(o=>!o.stacked&&o.after!=null),o=>o.ride>2,o=>o.ride<=1,o=>o.after),hits=waits.filter(w=>w.hit).map(w=>w.min),passes=d.offers.filter(o=>!o.taken&&o.passedAt);
 const next=t=>d.offers.find(o=>o.t>t+5000)?.t,afterPass=passes.map(o=>{const n=next(o.passedAt);return n&&n-o.passedAt<2*36e5?{day:o.day,v:(n-o.passedAt)/M,p:1}:null}).filter(Boolean),afterDrop=d.orders.filter(o=>o.offerId).map(o=>{const n=next(o.b);return n&&n-o.b<2*36e5?{day:o.day,v:(n-o.b)/M,p:0}:null}).filter(Boolean),pass=difference([...afterPass,...afterDrop],r=>r.p,r=>!r.p,r=>r.v);
 return {title:'How orders reach you',blocks:[text('Half your waits end within '+n1(quantile(hits,.5),0)+' minutes. '+(haz.length>3&&haz.at(-1).v<haz[0].v*.6?'The longer a wait runs, the slower orders come.':''),'good'),
  kv('Reach',[['Half of pickups are within',n1(quantile(to,.5),2)+' mi of you'],['Nine in ten are within',n1(quantile(to,.9),2)+' mi'],['Orders that overlapped another',pc(mean(O.map(o=>+o.stacked)))]]),
  bars('Orders an hour, by how long you have waited','n',haz,'Slow places and slow hours fill the long waits, so this does not prove Uber pushes you down a list.'),
  far.diff!=null?kv('Does a far drop-off cost you?',[['Next order after a ride over 2 mi',n1(far.a,0)+' min'],['After a ride under 1 mi',n1(far.b,0)+' min'],['Extra wait',n1(far.diff,0)+' min ('+ci(far,v=>n1(v,0))+')']]):null,
  kv('Does passing slow you down?',pass.diff!=null?[['Next offer after a pass',n1(pass.a,0)+' min, '+pass.na+' times'],['After a drop-off',n1(pass.b,0)+' min, '+pass.nb+' times'],['Answer',pass.lo>0?'Yes, on this data':pass.hi<0?'No, offers came sooner':'Not proven either way']]:[['Answer','Needs at least 8 passes that Radar saw. There are '+afterPass.length+'.']]),
  text('Uber’s own ranking, other couriers and offers you never saw are not in any record here.','dim')].filter(Boolean),next:['after by distance','after by place','places','hours']};
}
export function tips(d){
 const rows=priced(d),by=k=>grouped(d,'tip',k,[],rows,6);
 return {title:'What brings tips',blocks:[text('Your average tip is '+usd(mean(rows.map(o=>o.tip)))+', and '+pc(mean(rows.map(o=>+(o.tip===0))))+' of orders have none. Tips are paid on top of the guarantee, so they are the part you can grow.','good'),by('distance'),by('late'),by('hour'),by('place')].filter(Boolean),next:['late','compare tip lunch vs dinner','tip by restaurant','notip by hour']};
}
export function hoursReport(d){
 const h=hourly(d),row=h.slice(7).concat(h.slice(0,2)).map(x=>{const g=d.grid.filter(c=>c.hour===x.hour&&c.online>0),r=range(g,perHour);return {k:hr(x.hour),v:perHour(g),lo:r?.lo,hi:r?.hi,note:x.days+' days',busy:sum(g,c=>c.busy)/Math.max(1,sum(g,c=>c.online))}}).filter(x=>x.v!=null&&parseInt(x.note)>=3);
 return {title:'What each hour pays',blocks:[text('Pay, tips, guarantee and mileage, per hour online, waiting included. All days count the same here, and hours seen on under 3 days are left out.'),bars('Real pay per online hour','usd',row,'The thin line is the 90% range. A wide line means few days.'),bars('Share of the hour on an order','pct',row.map(x=>({k:x.k,v:x.busy})))],next:['plan','pay by hour','dispatch','compare after lunch vs dinner']};
}
export function places(d){
 const rows=d.orders.filter(o=>o.place),m=[...new Set(rows.map(o=>o.place))].map(k=>{const x=rows.filter(o=>o.place===k);return [k,x]}).filter(([,x])=>x.length>=8).sort((a,b)=>b[1].length-a[1].length).slice(0,10);
 return {title:'Where orders are picked up',blocks:[table('Places with 8 orders or more',['Place','Orders','Pay','Tip','Restaurant wait','Next order after'],m.map(([k,x])=>[k,String(x.length),usd(mean(x.map(o=>o.pay).filter(v=>v!=null))),usd(mean(x.map(o=>o.tip).filter(v=>v!=null))),n1(mean(x.map(o=>o.wait).filter(v=>v!=null)),0)+' min',n1(mean(x.map(o=>o.after).filter(v=>v!=null)),0)+' min']),'This is where you already go, not where demand is best. A place you never wait in is unknown.')],next:['tip by place','wait by restaurant','dispatch']};
}
const QUESTIONS=[
 ['Late orders have higher base pay','base',o=>o.lag>2,o=>o.lag!=null&&o.lag<=2],['Late orders have lower tips','tip',o=>o.lag>2,o=>o.lag!=null&&o.lag<=2],['Long rides tip more','tip',o=>o.ride>2,o=>o.ride<=1],['Far drop-offs mean a longer wait after','after',o=>o.ride>2,o=>o.ride<=1],
 ['Dinner tips beat lunch','tip',WORDS.dinner,WORDS.lunch],['Weekends tip more','tip',WORDS.weekend,WORDS.weekday],['Weekends have more base pay','base',WORDS.weekend,WORDS.weekday],['Restaurants are slower at dinner','wait',WORDS.dinner,WORDS.lunch],['Fridays pay more','pay',WORDS.fri,o=>o.dow!==5],
 ['Double orders tip less each','tip',WORDS.stacked,WORDS.alone],['Double orders have less base each','base',WORDS.stacked,WORDS.alone],['A far pickup has more base pay','base',o=>o.to>.5,o=>o.to<=.2],['A long restaurant wait has more base pay','base',o=>o.wait>10,o=>o.wait!=null&&o.wait<=5],['The last 60 days tip more than before','tip',null,null]];
export function scan(d){
 const rows=d.orders.filter(o=>o.source==='uber'),cut=new Date(d.seenTo-60*864e5).toISOString().slice(0,10),T=QUESTIONS.map(([q,k,a,b])=>{const r=difference(rows,a||(o=>o.day>=cut),b||(o=>o.day<cut),METRICS[k][2]);return {q,k,...r}}).filter(t=>t.p!=null),ok=survivors(T);
 if(!T.length)return {title:'Scan',blocks:[text('There are not enough orders yet.')],next:['help']};
 return {title:'Every question at once',blocks:[text(ok.size+' of '+T.length+' patterns hold up after allowing for asking many questions together.','good'),table('Results',['Question','Answer','Difference','90% range','Groups'],T.sort((a,b)=>a.p-b.p).map(t=>{const f=fmt[METRICS[t.k][1]];return [t.q,!ok.has(t)?'not proven':/\b(less|lower)\b/.test(t.q)===t.diff<0?'yes':'no, the opposite',f(t.diff),ci(t,f),f(t.a)+' and '+f(t.b)]}),'Ranges resample whole days. "Yes" means the pattern is in your records, not that one thing causes the other.')],next:['late','dispatch','compare tip fri vs sun']};
}
export function quote(d){
 const o=d.offers.filter(o=>o.quote>0&&o.miles>0&&!o.shop&&o.kind==='single'),m=regress(o,x=>x.quote,[x=>x.miles]),p=regress(o,x=>x.pay,[x=>x.miles,x=>x.quote]),r=d.orders.filter(x=>x.quote>0&&!x.shop&&!x.stacked&&!x.late),e=r.map(x=>x.minutes-x.quote);
 if(!m||m.n<30)return {title:'Quoted time',blocks:[text('This needs 30 captured offers with miles and minutes.')],next:['help']};
 return {title:'How Uber quotes time',blocks:[text('Uber seems to quote about '+n1(m.coef[0],0)+' minutes for the stops, then '+n1(m.coef[1])+' minutes a mile. That is a riding speed of about '+n1(60/m.coef[1],0)+' mph.','good'),
  kv('On '+m.n+' offers Radar saw',[['Fixed minutes',n1(m.coef[0])+' ('+ci(m.range[0],n1)+')'],['Minutes a mile',n1(m.coef[1])+' ('+ci(m.range[1],n1)+')'],['Usual miss',n1(m.off)+' min'],['Explains',pc(m.r2)]]),
  r.length>=10?kv('Against your real time, '+r.length+' orders',[['Usual difference',(quantile(e,.5)>0?n1(quantile(e,.5),0)+' min slower':n1(-quantile(e,.5),0)+' min faster')+' than quoted'],['Within 5 minutes',pc(mean(e.map(x=>+(Math.abs(x)<=5))))]]):null,
  p?kv('What the shown pay follows',[['Each quoted minute',usd(p.coef[2])+' ('+ci(p.range[2],usd)+')'],['Each mile on top',usd(p.coef[1])+' ('+ci(p.range[1],usd)+')']]):null].filter(Boolean),next:['fare','late','guarantee']};
}

// ---------- free questions ----------
function grouped(d,k,by,fs,rows=d.orders,min=by==='restaurant'?3:5){
 const [name,unit,f]=metric(k);if(!has(GROUPS,by))throw new Ask('I can split by '+Object.keys(GROUPS).join(', ')+'.');const [g,order]=GROUPS[by],use=keep(rows,fs).filter(o=>Number.isFinite(f(o))&&f(o)!=null&&g(o)!=null),m=new Map();
 for(const o of use){const x=g(o);m.has(x)?m.get(x).push(o):m.set(x,[o])}
 let list=[...m].filter(([,x])=>x.length>=min).map(([key,x])=>{const r=range(x,a=>mean(a.map(f)));return {k:key,v:mean(x.map(f)),lo:r?.lo,hi:r?.hi,note:x.length+' orders',s:order?Math.min(...x.map(order).filter(v=>typeof v==='number')):0,o:order?order(x[0]):0}});
 list.sort((a,b)=>order?(typeof a.o==='string'?(a.o<b.o?-1:1):a.s-b.s):b.v-a.v);if(!order)list=list.slice(0,15);
 return list.length?bars(name+' by '+by,unit,list.map(({s,o,...x})=>x),m.size>list.length?'Groups with under '+min+' orders are left out.':null):null;
}
export function run(d,line){
 const q=String(line||'').toLowerCase().replace(/\s+/g,' ').replace(/\s*(<=|>=|<|>|=)\s*/g,'$1').trim().slice(0,200),w=q.split(' '),c=w[0]||'help',rest=w.slice(1);
 const named={debrief,plan,check,fare,late,guarantee,dispatch,tips,hours:hoursReport,places,scan,quote,help,uber,brief:()=>d.days.at(-1)===workday(d.now)?debrief(d):plan(d)};if(has(named,c))return named[c](d,rest);
 if(c==='whatif')return whatif(d,rest);
 if(c==='compare'){
  const i=rest.indexOf('vs'),wh=rest.indexOf('where');if(i<2)throw new Ask('Try: compare tip lunch vs dinner');const [name,unit,f]=metric(rest[0]),A=filter(rest.slice(1,i)),B=filter(rest.slice(i+1,wh<0?undefined:wh)),both=wh<0?[]:filter(rest.slice(wh+1)),is=x=>o=>x.every(t=>t(o));if(!B.length)throw new Ask('Try: compare tip lunch vs dinner');
  const rows=keep(d.orders,both).filter(o=>!(is(A)(o)&&is(B)(o))),r=difference(rows,is(A),is(B),f),F=fmt[unit],a=rest.slice(1,i).join(' '),b=rest.slice(i+1,wh<0?undefined:wh).join(' ');
  return {title:name+': '+a+' vs '+b,blocks:[text(r.diff==null?'Each side needs 8 orders. There are '+r.na+' and '+r.nb+'.':r.lo==null?'Too few days to say.':r.lo>0?'Higher for '+a+', and the gap is real on this data.':r.hi<0?'Higher for '+b+', and the gap is real on this data.':'No clear difference. The gap could be luck.',r.lo>0||r.hi<0?'good':null),kv('',[[a,F(r.a)+', '+r.na+' orders'],[b,F(r.b)+', '+r.nb+' orders'],r.diff!=null&&['Difference',F(r.diff)],r.lo!=null&&['90% range',ci(r,F)]])],next:['scan',rest[0]+' by hour']};
 }
 if(c==='fit'){
  const m=/^fit ([a-z]+) ~ ?([a-z+ ]+?)(?: where (.+))?$/.exec(q);if(!m)throw new Ask('Try: fit tip ~ ride + hour');const y=has(FIELDS,m[1])?FIELDS[m[1]]:null,names=[...new Set(m[2].split('+').map(x=>x.trim()).filter(Boolean))];if(!y)metric(m[1]);const bad=names.find(x=>!has(FIELDS,x));if(bad||!names.length||names.length>5)throw new Ask(bad?'I do not know "'+bad+'". Use '+Object.keys(FIELDS).join(', ')+'.':'Use one to five inputs.');
  const r=regress(keep(d.orders,m[3]?filter(m[3].split(' ')):[]).map(o=>o),o=>y(o)??NaN,names.map(x=>o=>FIELDS[x](o)??NaN));if(!r)return {title:q,blocks:[text('No fit. There are too few orders, or two inputs say the same thing.')],next:['help']};
  return {title:m[1]+' explained by '+names.join(', '),blocks:[table('On '+r.n+' orders, '+r.days+' days',['Input','One more adds','90% range','Real?'],['start',...names].map((x,i)=>[x,n1(r.coef[i],3),ci(r.range[i],v=>n1(v,3)),i===0?'':r.range[i]&&(r.range[i].lo>0||r.range[i].hi<0)?'yes':'not proven'])),kv('',[['Explains',pc(r.r2)],['Usual miss',n1(r.off,2)]]),{t:'scatter',title:'Guess against real',x:'Guess',y:'Real',pts:r.rows.filter((_,i)=>i%Math.ceil(r.rows.length/300)===0).map(o=>[+r.guess(o).toFixed(2),+y(o).toFixed(2)])}],next:['fare','scan']};
 }
 if(has(METRICS,c)){
  const by=rest[0]==='by'?rest[1]:null,wh=rest.indexOf('where'),fs=wh<0?[]:filter(rest.slice(wh+1));
  if(rest.length&&!by&&wh!==0)throw new Ask('Try: '+c+' by hour where miles<2');
  if(by){const b=grouped(d,c,by,fs);return {title:METRICS[c][0]+' by '+by,blocks:[b||text('No group has enough orders.')],next:['compare '+c+' lunch vs dinner',c]}}
  const [name,unit,f]=METRICS[c],v=keep(d.orders,fs).map(f).filter(x=>x!=null&&Number.isFinite(x)),F=fmt[unit];if(!v.length)return {title:name,blocks:[text('No order matches.')],next:['help']};
  const lo=quantile(v,.01),hi=quantile(v,.99),n=12,step=(hi-lo)/n||1;
  return {title:name,blocks:[kv(v.length+' orders',[['Average',F(mean(v))],['Middle',F(quantile(v,.5))],['Lowest tenth',F(quantile(v,.1))],['Highest tenth',F(quantile(v,.9))]]),unit!=='pct'?bars('How they spread','n',Array.from({length:n},(_,i)=>{const a=lo+i*step,b=a+step;return {k:F(a),v:v.filter(x=>(i===0||x>=a)&&(i===n-1||x<b)).length}}),'Each bar counts orders from that value up.'):null].filter(Boolean),next:[c+' by hour',c+' by place',c+' by late']};
 }
 throw new Ask('I do not know "'+c+'". Type help.');
}
export function whatif(d,w){
 const at=w.indexOf('hours'),parts=at<0?[]:w.slice(at+1).map(x=>/^(\d{1,2})-(\d{1,2})$/.exec(x)).filter(Boolean).map(m=>[+m[1],+m[2]]),h=hourly(d),s=spread(d,h);
 if(parts.length){
  const bad=parts.find(([a,b])=>a>=b||b>28);if(bad)throw new Ask('Use 24-hour times, like whatif hours 11-14 17-20');const list=[...new Set(parts.flatMap(([a,b])=>Array.from({length:b-a},(_,i)=>a+i)))],v=sum(list,x=>h[x%24].rate),best=bestHours(h,Math.max(2,Math.min(12,list.length)));
  return {title:'What if you worked '+parts.map(([a,b])=>hr(a)+' to '+hr(b)).join(' and ')+'?',blocks:[text('About '+usd(v*(s?.mid??1),0)+' for '+list.length+' hours, '+usd(v*(s?.mid??1)/list.length)+' an hour.','good'),kv('',[s&&['Eight days in ten',usd(v*s.lo,0)+' to '+usd(v*s.hi,0)],list.length>=2&&['Best '+Math.min(12,list.length)+' hours instead',best.blocks.map(span).join(' and ')+', '+usd(best.value*(s?.mid??1),0)]])],next:['plan '+Math.max(2,Math.min(12,list.length))+'h','check']};
 }
 if(w[0]==='skip'&&w.length>1){
  const fs=filter(w.slice(1)),rows=d.orders.filter(o=>o.worth!=null),out=keep(rows,fs),on=online(d.grid),all=income(d.grid);if(!out.length||out.length>rows.length*.6)throw new Ask(out.length?'That skips over 60% of your orders, which is too far from real life to work out.':'No order matches.');
  const lost=sum(out,o=>o.worth),free=sum(out,o=>o.share)/60,rate=(all-lost)/(on-free),after=all-lost+free*rate;
  return {title:'What if you had skipped '+w.slice(1).join(' ')+'?',blocks:[text(after>all+1?'You would have made about '+usd(after-all,0)+' more over '+d.days.length+' days.':after<all-1?'You would have made about '+usd(all-after,0)+' less over '+d.days.length+' days.':'No real change.',after>all?'good':'warn'),kv('',[['Orders skipped',out.length+' of '+rows.length],['They were worth',usd(lost,0)+' for '+n1(free)+' h'],['The rest bring',usd(rate)+' per online hour']]),text('This assumes the freed time earns what your other time earned, and that skipping changes nothing about what Uber sends. Both are guesses.','dim')],next:['whatif skip notip=1','whatif skip ride>2.5']};
 }
 throw new Ask('Try: whatif hours 11-14 17-20, or whatif skip tip<1');
}
export function uber(d){
 const f=fare(d),l=late(d),g=guarantee(d),q=quote(d),p=dispatch(d),first=x=>x.blocks[0].v;
 return {title:'What we know about Uber’s system',blocks:[table('Worked out from your own records',['Part','Finding','Command'],[['Price',first(f),'fare'],['Declined orders',first(l),'late'],['Guarantee',first(g),'guarantee'],['Quoted time',first(q),'quote'],['Sending orders',first(p),'dispatch']]),steps('Still unknown',['How Uber ranks you against other couriers.','Whether passing slows your next offer. Radar needs more passes recorded to tell.','How the tip shown up front is worked out when a customer changes it later.'])],next:['fare','late','guarantee','dispatch','scan']};
}
export function help(d){
 return {title:'Commands',blocks:[table('Your day',['Type','What you get'],[['debrief','What happened, what it cost, what to do better. Add a date: debrief 12/21'],['plan','The best hours for the next day. Also: plan 6h, plan sat, plan $150'],['check','Whether the plan would have worked on past days'],['whatif hours 11-14 17-20','What those hours usually bring'],['whatif skip tip<1','What skipping those orders would have done']]),
  table('Uber’s system',['Type','What you get'],[['uber','Everything found so far on one screen'],['fare','How base pay is set'],['late','What it means when an order took a while to reach you'],['guarantee','What an order is really worth'],['dispatch','How orders are sent and what makes you wait'],['quote','How Uber works out the minutes'],['scan','Tests '+QUESTIONS.length+' patterns together and keeps the real ones']]),
  table('Ask your own',['Type','What you get'],[['tip by hour','Any measure split any way'],['pay by place where miles<2','Same, on some orders only'],['compare tip lunch vs dinner','Whether a gap is real or luck'],['fit tip ~ ride + hour','A formula with ranges']]),
  kv('Words',[['Measures',Object.keys(METRICS).join(', ')],['Splits',Object.keys(GROUPS).join(', ')],['Filters',Object.keys(WORDS).join(', ')+', or miles<2']])],next:['debrief','plan','uber','scan']};
}

export async function load(driver,now=Date.now()){
 const f='?driver_id=eq.'+driver,page=(t,by,fields,limit)=>newest(t+f+'&order='+by+'&select='+fields,limit);
 const [trips,online,extra,offers,events,shifts,profile]=await Promise.all([
  page('uber_trips','accepted_at.desc,seq.desc','accepted_at,seq,requested_at,arrived_pickup_at,picked_up_at,dropped_at,pickup_lat,pickup_lng,to_pickup_miles,delivery_miles,base,tip',20000),
  page('uber_online','started_at.desc,state.desc','started_at,ended_at,state',40000),select('uber_extra_pay'+f+'&order=paid_on.asc&limit=500&select=paid_on,kind,amount,period_start,period_end'),
  page('offers','captured_at.desc,id.desc','id,state,merchant,payout,final_payout,miles,eta_minutes,captured_at,lat,lng,offer_kind,stack_count,is_shop',5000),page('offer_events','captured_at.desc,id.desc','offer_id,event,captured_at',15000),
  select('shifts'+f+'&order=started_at.asc&limit=1000&select=started_at,ended_at'),select('uber_profile'+f+'&select=summary&limit=1')]);
 return build({trips,online,extra,offers,events,shifts,summary:profile[0]?.summary,now});
}
const store=new Map();
export async function lab(driver,line,fresh=false){
 const t=performance.now();let hit=store.get(driver);if(fresh||!hit||Date.now()-hit.at>4*M){hit={at:Date.now(),data:await load(driver)};store.set(driver,hit)}
 const d=hit.data,loaded=performance.now()-t;let out;try{out=run(d,line)}catch(e){if(!(e instanceof Ask))throw e;out={title:'Not understood',blocks:[text(e.message,'warn')],next:['help']}}
 return {...out,command:line,ms:Math.round(performance.now()-t-loaded),loadMs:Math.round(loaded),orders:d.orders.length,days:d.days.length,from:d.days[0]||null,to:d.days.at(-1)||null,uberTo:d.seenTo?new Date(d.seenTo).toISOString():null};
}
