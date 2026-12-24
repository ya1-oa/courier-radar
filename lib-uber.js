// Reads the archive Uber sends when a courier asks for their data. Runs in the browser, so only the rows below leave the
// phone: deliveries, online time and extra pay. Nothing is read from the account, rider, eater or document files.
const MIN=60000,HOUR=3600000;
export const FILES={trips:/courier_trip_details.*\.csv$/i,online:/driver_online_offline.*\.csv$/i,pay:/driver_payments.*\.csv$/i,extra:/miscellaneous_payments.*\.csv$/i};
export function parseCsv(text){
 const rows=[];let row=[],cell='',quoted=false;text=text.replace(/^\ufeff/,'');
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else quoted=false}else cell+=c}
  else if(c==='"')quoted=true;else if(c===','){row.push(cell);cell=''}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);cell='';if(row.length>1||row[0])rows.push(row);row=[]}
  else cell+=c;
 }
 if(cell||row.length){row.push(cell);rows.push(row)}
 const head=rows.shift()||[];return rows.map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}
// Opens only the wanted files inside the zip.
export async function unzip(buffer,wanted=Object.values(FILES)){
 const v=new DataView(buffer),u=new Uint8Array(buffer),out={};let e=buffer.byteLength-22;
 while(e>=0&&v.getUint32(e,true)!==0x06054b50)e--;if(e<0)throw Error('This is not a zip file');
 let p=v.getUint32(e+16,true);
 for(let n=v.getUint16(e+10,true);n>0;n--){
  if(v.getUint32(p,true)!==0x02014b50)throw Error('This zip could not be read');
  const method=v.getUint16(p+10,true),size=v.getUint32(p+20,true),nl=v.getUint16(p+28,true),skip=v.getUint16(p+30,true)+v.getUint16(p+32,true),at=v.getUint32(p+42,true),name=new TextDecoder().decode(u.subarray(p+46,p+46+nl));
  if(wanted.some(w=>w.test(name))){
   const from=at+30+v.getUint16(at+26,true)+v.getUint16(at+28,true),data=u.subarray(from,from+size);
   out[name.split('/').pop()]=method===0?new TextDecoder().decode(data):await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  p+=46+nl+skip;
 }
 return out;
}
const num=s=>{if(s==null||s===''||s==='\\N')return null;const n=Number(s);return Number.isFinite(n)?n:null};
// Wall-clock times are compared with each other as if they were UTC. They become real times through each trip's own offset.
const wall=s=>/^20\d\d-/.test(s||'')?Date.parse(s.slice(0,19).replace(' ','T')+'Z'):null;
// Lowest-cost pairing (Hungarian method). Rows must not outnumber columns.
export function pair(cost){
 const n=cost.length,m=cost[0]?.length||0,u=Array(n+1).fill(0),v=Array(m+1).fill(0),p=Array(m+1).fill(0),way=Array(m+1).fill(0);
 for(let i=1;i<=n;i++){p[0]=i;let j0=0;const min=Array(m+1).fill(Infinity),used=Array(m+1).fill(false);
  do{used[j0]=true;const i0=p[j0];let d=Infinity,j1=0;
   for(let j=1;j<=m;j++)if(!used[j]){const c=cost[i0-1][j-1]-u[i0]-v[j];if(c<min[j]){min[j]=c;way[j]=j0}if(min[j]<d){d=min[j];j1=j}}
   for(let j=0;j<=m;j++)if(used[j]){u[p[j]]+=d;v[j]-=d}else min[j]-=d;j0=j1}while(p[j0]!==0);
  do{const j1=way[j0];p[j0]=p[j1];j0=j1}while(j0)}
 const out=Array(n).fill(-1);for(let j=1;j<=m;j++)if(p[j])out[p[j]-1]=j-1;return out;
}
// Uber's trip file has no pay and its pay file has no trip details. A payment is stamped when the customer orders, a little
// before the courier is asked, so each payment goes to the nearest following request, helped by how base pay grows with distance.
export function matchPay(trips,pays){
 const LIMIT=2*HOUR,EARLY=20000,x=trips.map(t=>[1,t.delivery_miles||0,t.to_pickup_miles||0]);let coef=null,sd=1.5,got=[];
 const order=[...trips.keys()].sort((a,b)=>trips[a].req-trips[b].req),paid=[...pays.keys()].sort((a,b)=>pays[a].t-pays[b].t),groups=[];
 for(const k of [...order.map(i=>({t:trips[i].req,i})),...paid.map(j=>({t:pays[j].t,j}))].sort((a,b)=>a.t-b.t)){let g=groups.at(-1);if(!g||k.t-g.last>LIMIT)groups.push(g={t:[],p:[]});g.last=k.t;k.i!=null?g.t.push(k.i):g.p.push(k.j)}
 const cost=(j,i)=>{const d=trips[i].req-pays[j].t;if(d<-EARLY||d>LIMIT)return 1e6+Math.abs(d)/1000;const fit=coef?Math.min(6,Math.abs(pays[j].base-coef[0]-coef[1]*x[i][1]-coef[2]*x[i][2])/sd)*.8:0;return Math.log1p(Math.max(0,d)/MIN)*1.2+fit};
 const run=()=>{got=[];for(const g of groups){if(!g.t.length||!g.p.length)continue;const flip=g.p.length>g.t.length,c=flip?g.t.map(i=>g.p.map(j=>cost(j,i))):g.p.map(j=>g.t.map(i=>cost(j,i)));pair(c).forEach((k,r)=>{if(k<0||c[r][k]>=1e6)return;got.push(flip?[g.p[k],g.t[r]]:[g.p[r],g.t[k]])})}};
 run();
 for(let round=0;round<3&&got.length>30;round++){
  const w=Array(got.length).fill(1);
  for(let it=0;it<12;it++){const A=[[0,0,0,0],[0,0,0,0],[0,0,0,0]];got.forEach(([j,i],k)=>{for(let a=0;a<3;a++){for(let b=0;b<3;b++)A[a][b]+=w[k]*x[i][a]*x[i][b];A[a][3]+=w[k]*x[i][a]*pays[j].base}});
   for(let a=0;a<3;a++){A[a][a]+=1e-6;for(let b=0;b<3;b++)if(b!==a){const f=A[b][a]/A[a][a];for(let c=0;c<4;c++)A[b][c]-=f*A[a][c]}}
   coef=A.map((r,a)=>r[3]/r[a]);got.forEach(([j,i],k)=>{w[k]=1/Math.max(.3,Math.abs(pays[j].base-coef[0]-coef[1]*x[i][1]-coef[2]*x[i][2]))})}
  const res=got.map(([j,i])=>Math.abs(pays[j].base-coef[0]-coef[1]*x[i][1]-coef[2]*x[i][2])).sort((a,b)=>a-b);sd=Math.max(.2,1.5*res[res.length>>1]);run();
 }
 return got;
}
const iso=t=>new Date(t).toISOString();
export function readHistory(files){
 const find=k=>{const n=Object.keys(files).find(n=>FILES[k].test(n));return n?parseCsv(files[n]):null},raw=find('trips'),log=find('online');
 if(!raw)throw Error('courier_trip_details is missing from this archive');
 const trips=raw.map(r=>{const a=wall(r.courier_accept_timestamp_local),utc=wall(r.courier_accept_timestamp_utc);if(a==null||utc==null)return null;const off=utc-a,real=s=>{const t=wall(s);return t==null?null:iso(t+off)};
  return {req:wall(r.restaurant_request_timestamp_local)??a,accepted_at:iso(utc),seq:0,requested_at:real(r.restaurant_request_timestamp_local),arrived_pickup_at:real(r.courier_arrival_pickup_timestamp_local),picked_up_at:real(r.courier_begintrip_timestamp_local),dropped_at:real(r.courier_dropoff_timestamp_local),
   accept_lat:num(r.courier_accept_trip_lat),accept_lng:num(r.courier_accept_trip_lng),pickup_lat:num(r.courier_begintrip_lat),pickup_lng:num(r.courier_begintrip_lng),to_pickup_miles:num(r.courier_accept_to_pickup_distance_miles),delivery_miles:num(r.courier_begintrip_to_dropoff_miles),base:null,tip:null,status:r.delivery_status||null}}).filter(Boolean).sort((a,b)=>a.accepted_at<b.accepted_at?-1:a.accepted_at>b.accepted_at?1:0);
 trips.forEach((t,i)=>{if(i&&trips[i-1].accepted_at===t.accepted_at)t.seq=trips[i-1].seq+1});
 const pays=new Map();for(const r of find('pay')||[]){const t=wall(r.recognize_timestamp_local),a=num(r.amount_local);if(t==null||a==null)continue;const p=pays.get(r.trip_uuid)||{t,base:0,tip:0,fare:false};pays.set(r.trip_uuid,p);
  if(r.classification==='delivery.fare.upfront_base'){p.t=p.fare?Math.min(p.t,t):t;p.fare=true;p.base+=a}else if(!p.fare)p.t=Math.min(p.t,t);if(/tip/i.test(r.classification))p.tip+=a}
 const list=[...pays.values()];for(const [j,i] of matchPay(trips,list)){trips[i].base=+list[j].base.toFixed(2);trips[i].tip=+list[j].tip.toFixed(2)}
 const from=trips[0]?.accepted_at||'9',seen=new Set(),online=(log||[]).filter(r=>['open','enroute','ontrip'].includes(r.earner_state)&&Date.parse(r.end_timestamp_utc)>Date.parse(r.begin_timestamp_utc)&&r.end_timestamp_utc>=from)
  .map(r=>({started_at:iso(Date.parse(r.begin_timestamp_utc)),ended_at:iso(Date.parse(r.end_timestamp_utc)),state:r.earner_state})).filter(r=>{const k=r.started_at+r.state;return !seen.has(k)&&seen.add(k)});
 const count={},extra=(find('extra')||[]).map(r=>{const amount=num(r.Amount),kind=/guarantee/i.test(r.TYPE)?'prop22':'other',paid=r['Date Created'];if(amount==null||!/^\d{4}-\d\d-\d\d$/.test(paid))return null;
  const m=/period (\w{3} \d+)(?:, \d{4})? - (\w{3} \d+)/.exec(r.Description||''),y=+paid.slice(0,4),day=s=>{let d=new Date(s+' '+y+' UTC');if(d>new Date(paid))d=new Date(s+' '+(y-1)+' UTC');return d.toISOString().slice(0,10)},k=paid+kind;count[k]=(count[k]??-1)+1;
  return {paid_on:paid,kind,seq:count[k],amount:+amount.toFixed(2),period_start:m?day(m[1]):null,period_end:m?day(m[2]):null}}).filter(Boolean);
 return {trips:trips.map(({req,...t})=>t),online,extra};
}
const hourOf=t=>Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',hourCycle:'h23'}).format(t));
const dayStart=d=>{for(const h of [7,8]){const t=Date.parse(d+'T'+String(h+4).padStart(2,'0')+':00:00Z');if(hourOf(t)===4)return t}return Date.parse(d+'T12:00:00Z')};
const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0);
export const MILE=.37,MEMORY=60;
// The few numbers the model reads. Recent weeks count more: a day's weight falls to about a third after two months.
export function summarize({trips,online,extra},{skip=()=>false}={}){
 const done=trips.filter(t=>t.dropped_at&&!skip(Date.parse(t.accepted_at))),to=Math.max(...online.map(s=>Date.parse(s.ended_at)),...done.map(t=>Date.parse(t.accepted_at))),age=t=>Math.exp((t-to)/86400000/MEMORY);
 const open=Array(24).fill(0),orders=Array(24).fill(0),raw={open:0,engaged:0};
 for(const s of online){let a=Date.parse(s.started_at);const b=Date.parse(s.ended_at);while(a<b){const n=Math.min(b,(Math.floor(a/HOUR)+1)*HOUR);if(!skip(a)){if(s.state==='open'){open[hourOf(a)]+=age(a)*(n-a)/HOUR;raw.open+=(n-a)/HOUR}else raw.engaged+=(n-a)/HOUR}a=n}}
 // Only an order that ended a wait says how long waits are. One accepted while carrying another does not.
 const ends=online.filter(s=>s.state==='open').map(s=>Date.parse(s.ended_at)).sort((a,b)=>a-b);let e=0;
 for(const t of done){const at=Date.parse(t.accepted_at);while(e<ends.length&&ends[e]<at-25000)e++;if(e<ends.length&&Math.abs(ends[e]-at)<=25000){orders[hourOf(at)]+=age(at);e++}}
 const all=(sum(orders,x=>x)+1)/(sum(open,x=>x)+1),K=1.5;
 const near=h=>{let o=0,n=0;for(const k of [-1,0,1]){o+=open[(h+k+24)%24];n+=orders[(h+k+24)%24]}return (n+K*all)/(o+K)};
 const hours=open.map((o,h)=>+((orders[h]+K*near(h))/(o+K)).toFixed(3));
 const paid=done.filter(t=>t.base!=null),base=sum(paid,t=>t.base),tips=sum(paid,t=>t.tip);
 // Base pay grows with distance. The fit leans on the ordinary orders, so a few odd ones do not move it.
 let basePay=null;const lone=paid.filter(t=>t.base>0&&t.delivery_miles!=null).map(t=>[(t.delivery_miles||0)+(t.to_pickup_miles||0),t.base]);
 if(lone.length>=50){let w=lone.map(()=>1);for(let i=0;i<20;i++){let n=0,x=0,y=0,xx=0,xy=0;lone.forEach(([a,b],k)=>{const v=w[k];n+=v;x+=v*a;y+=v*b;xx+=v*a*a;xy+=v*a*b});const m=(n*xy-x*y)/(n*xx-x*x),c=(y-m*x)/n;if(!Number.isFinite(m+c))break;basePay=[+c.toFixed(2),+m.toFixed(2)];w=lone.map(([a,b])=>1/Math.max(.3,Math.abs(b-c-m*a)))}}
 // What the guarantee has really come to per active hour, from the payments themselves.
 const floors=extra.filter(x=>x.kind==='prop22'&&x.period_start&&x.amount>0).map(x=>{const a=dayStart(x.period_start),b=dayStart(x.period_end),T=paid.filter(t=>{const u=Date.parse(t.accepted_at);return u>=a&&u<b}),eng=sum(online.filter(s=>s.state!=='open'),s=>Math.max(0,Math.min(b,Date.parse(s.ended_at))-Math.max(a,Date.parse(s.started_at))))/HOUR;return eng>10?{at:x.paid_on,rate:(x.amount+sum(T,t=>t.base)-MILE*sum(T,t=>(t.to_pickup_miles||0)+(t.delivery_miles||0)))/eng}:null}).filter(Boolean).sort((a,b)=>a.at<b.at?1:-1).slice(0,4).map(x=>x.rate).sort((a,b)=>a-b);
 return {version:1,basePay,from:done[0]?.accepted_at||null,to:iso(to),trips:done.length,openHours:+raw.open.toFixed(1),activeHours:+raw.engaged.toFixed(1),hours,floor:floors.length?+((floors[(floors.length-1)>>1]+floors[floors.length>>1])/2).toFixed(2):null,mile:MILE,
  tipShare:base+tips?+(tips/(base+tips)).toFixed(3):null,base:+base.toFixed(2),tips:+tips.toFixed(2),extra:+sum(extra,x=>x.amount).toFixed(2)};
}
export const curve=summary=>Array.isArray(summary?.hours)&&summary.hours.length===24&&summary.hours.every(x=>x>0)?t=>summary.hours[hourOf(t)]:null;
// What an order is really worth: the guarantee covers base pay for the time it takes, and tips come on top.
export const realPay=(payout,minutes,s)=>s?.floor&&s.tipShare!=null?Math.max(payout*(1-s.tipShare),s.floor*minutes/60)+payout*s.tipShare:payout;
export function topUp({payout,miles,minutes},s){return s?.floor&&s.tipShare!=null?Math.max(0,s.floor*minutes/60+s.mile*miles-payout*(1-s.tipShare)):null}
