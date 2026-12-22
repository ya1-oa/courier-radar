// SYNTHETIC rows for tests and local layout checks. Never deployed (.vercelignore) and never imported by application code.
// The simulated rider's rows go through the real model code, so the terminal is exercised end to end without production data.
import {matrix,exposureData,evaluateWindow} from '../../lib-matrix.js';
const M=60000,H=60*M,DAY=24*H;
export function synthesize({now,days=16,modelDays=7,every=6,seed=7}){
 let state=seed;const rnd=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296},gauss=()=>Math.sqrt(-2*Math.log(rnd()+1e-9))*Math.cos(6.283*rnd());
 const spots=[[34.0236,-118.3945,4.6],[34.0282,-118.3880,3.4],[34.0211,-118.4040,2.4],[34.0262,-118.4212,1.6],[34.0060,-118.4310,.9],[34.0554,-118.4174,2.9]],names=['Harbor Grill','Noor Kitchen','Blue Plate Deli','Tomo Ramen','Casa Lupe','Fern & Rye','Slow Oven Pizza','Corner Greens'];
 const offers=[],offer_events=[],presence=[],shifts=[],recommendation_logs=[],iso=t=>new Date(t).toISOString();let id=0;const next=()=>'00000000-0000-4000-8000-'+String(++id).padStart(12,'0');
 const driver_id='*',base=Math.floor(now/DAY)*DAY;
 for(let d=days;d>=0;d--){
  if(d&&rnd()<.15)continue;
  if(d&&base-d*DAY+29.6*H>now-7*H)continue;
  const start=d?base-d*DAY+(18+rnd()*2)*H:now-5.4*H,planned=start+(7+rnd()*2.5)*H,end=d?planned:now;
  shifts.push({id:next(),driver_id,started_at:iso(start),ended_at:d?iso(end):null,vehicle:'ebike'});
  let spot=spots[Math.floor(rnd()*4)],pos=[spot[0],spot[1]],free=start,job=null;
  for(let t=start+(end-start)%M;t<=end;t+=M){
   if(!job&&rnd()<.006){spot=spots[Math.floor(rnd()*spots.length)];}
   const goal=job?job.drop:spot,k=job?.12:.18;pos=[pos[0]+(goal[0]-pos[0])*k+gauss()*.0004,pos[1]+(goal[1]-pos[1])*k+gauss()*.0005];
   if(rnd()>.04)presence.push({id:next(),driver_id,captured_at:iso(t),lat:pos[0],lng:pos[1],event:'heartbeat',vehicle:'ebike',zone:null,market_cell:null});
   if(job&&t>=job.end){
    offer_events.push({id:next(),driver_id,offer_id:job.o.id,event:'delivered',captured_at:iso(t),lat:pos[0],lng:pos[1]});job.o.state='delivered';job.o.final_payout=+(job.o.payout+(rnd()<.15?rnd()*3:0)).toFixed(2);job=null;free=t;spot=spots.map(s=>[...s,Math.hypot(s[0]-pos[0],s[1]-pos[1])]).sort((a,b)=>a[3]-b[3])[0];
   }
   const hour=(t/H-8+48)%24,peak=(hour>=11&&hour<14)||(hour>=17&&hour<21)?1.35:.7,near=Math.hypot(pos[0]-spot[0],pos[1]-spot[1])<.006;
   if(!job&&(d===0||t<end-50*M)&&rnd()<(near?spot[2]:.5)*peak/60){
    const eta=Math.round(10+rnd()*22),payout=+(4+eta*.28+rnd()*5).toFixed(2),located=rnd()>.06,o={id:next(),driver_id,captured_at:iso(t+20000),payout,miles:+(eta*.11+rnd()).toFixed(1),eta_minutes:eta,merchant:names[Math.floor(rnd()*names.length)],lat:located?pos[0]:null,lng:located?pos[1]:null,state:'observed',final_payout:null,offer_kind:'single',stack_count:rnd()<.18?2:1,is_shop:false,item_count:null,vehicle:'ebike',raw_text:null,zone:null};
    offers.push(o);offer_events.push({id:next(),driver_id,offer_id:o.id,event:'observed',captured_at:o.captured_at,lat:o.lat,lng:o.lng});
    const take=payout/eta>.5||rnd()<.12,at=iso(t+45000);
    offer_events.push({id:next(),driver_id,offer_id:o.id,event:take?'accepted':'rejected',captured_at:at,lat:o.lat,lng:o.lng});o.state=take?'accepted':'rejected';
    if(take)job={o,end:t+45000+eta*M*(.75+rnd()*.6),drop:[pos[0]+gauss()*.009,pos[1]+gauss()*.011]};
    recommendation_logs.push({id:next(),driver_id,context:'offer_evaluation',created_at:o.captured_at,action:payout/eta>.45?'TAKE':'SKIP',reason:payout/eta>.45?'No reliable better use of this time after waiting.':'Better observed offers cover the estimated wait and delivery time.',evidence:{offerId:o.id,payout,etaMinutes:eta,context:{}}});
   }
  }
 }
 const at=x=>Date.parse(x.captured_at),logs=[],settings={dispatch_policy:{dailyGoal:200,stopTime:'01:00'}};
 for(const s of shifts){
  const a=Date.parse(s.started_at),b=s.ended_at?Date.parse(s.ended_at):now;if(a<now-modelDays*DAY)continue;
  for(let t=a+2*M;t<=b;t+=every*M){
   const since=t-7*DAY,cut=x=>at(x)>=since&&at(x)<=t,events=offer_events.filter(cut),last=new Map();for(const e of events)last.set(e.offer_id,e.event);
   const seen=offers.filter(cut).map(o=>({...o,state:last.get(o.id)||o.state})),input={now:t,offers:seen,events,pings:presence.filter(cut),shifts:shifts.filter(x=>Date.parse(x.started_at)<=t).map(x=>({...x,ended_at:x.ended_at&&Date.parse(x.ended_at)<=t?x.ended_at:null})),settings,logs};
   const data=exposureData(input);for(const l of logs.slice(-6)){const r=evaluateWindow(l,data,t);if(r)Object.assign(l,r)}
   const r=matrix(input,data);if(r.action!=='OFFLINE')logs.push({id:next(),driver_id,context:'minute_model',source:rnd()<.9?'scheduler':'foreground',created_at:iso(t),action:r.action,reason:r.reason,origin_lat:r.pos?.lat??null,origin_lng:r.pos?.lng??null,outcome_evaluated_at:null,outcome_qualified_offer:null,evidence:JSON.parse(JSON.stringify(r.evidence))});
  }
 }
 recommendation_logs.push(...logs);
 const restaurant_merchants=Array.from({length:240},(_,i)=>{const s=spots[Math.floor(rnd()*spots.length)];return {id:i,name:names[i%8]+' '+i,active:true,lat:s[0]+gauss()*.006,lng:s[1]+gauss()*.007}});
 return {offers,offer_events,presence,shifts,recommendation_logs,restaurant_merchants,driver_settings:[{driver_id,vehicle:'ebike',active_speed_level:'high',speed_high_mph:16,...settings}],driver_goals:[],earnings_imports:[],daily_reviews:[{driver_id,day:iso(now-DAY).slice(0,10),tier:'B',score:71,adjustments:{'Culver City|DINNER':1.05,'Palms|LUNCH':.95}}]};
}
// Enough PostgREST to serve this application's own queries: filters, order, limit, offset, aliases and JSON paths.
export function postgrest(db){
 const calls=[];
 const fetcher=async(url,opt={})=>{
  const u=new URL(url),table=u.pathname.split('/').pop();calls.push({table,method:opt.method||'GET',search:u.search});
  if((opt.method||'GET')!=='GET')return Response.json([{id:'write'}]);
  let rows=db[table]||[];
  for(const [k,v] of u.searchParams){
   if(['select','order','limit','offset'].includes(k)||k==='driver_id'||k==='active')continue;
   const test=v.startsWith('not.is.null')?x=>x!=null:v.startsWith('is.null')?x=>x==null:v.startsWith('in.(')?x=>v.slice(4,-1).split(',').includes(String(x)):v.startsWith('eq.')?x=>String(x)===v.slice(3):v.startsWith('gte.')?x=>typeof x==='number'?x>=+v.slice(4):String(x)>=v.slice(4):v.startsWith('lte.')?x=>typeof x==='number'?x<=+v.slice(4):String(x)<=v.slice(4):()=>{throw Error('Unsupported filter '+v)};
   rows=rows.filter(r=>test(r[k]));
  }
  const order=u.searchParams.get('order')?.split(',')[0].split('.');if(order)rows=[...rows].sort((a,b)=>(a[order[0]]<b[order[0]]?-1:a[order[0]]>b[order[0]]?1:0)*(order[1]==='desc'?-1:1));
  const off=+u.searchParams.get('offset')||0;rows=rows.slice(off,off+(+u.searchParams.get('limit')||1000));
  const sel=u.searchParams.get('select');
  if(sel&&sel!=='*')rows=rows.map(r=>Object.fromEntries(sel.split(',').map(f=>{const [name,expr]=f.includes(':')?f.split(':'):[null,f],path=expr.split(/->>?/);if(!(path[0] in r)&&(db[table]||[]).length)return [name||path.at(-1),undefined];return [name||path.at(-1),path.slice(1).reduce((v,k)=>v?.[k],r[path[0]])??null]})));
  return Response.json(rows);
 };
 return {fetcher,calls};
}
