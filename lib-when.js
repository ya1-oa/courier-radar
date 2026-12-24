// The small network that says how busy this moment is against the usual for the hour. Trained in Rust, run here: a few
// hundred multiplications. It shares the forecast with the formula, and its share follows how each has scored live.
import {workday} from './lib-shift.js';
const M=60000,HOUR=3600000,at=o=>Date.parse(o.captured_at);
// Fewer checks than this say nothing, so until then nobody's share moves.
export const PROOF=30;
export const VERSION=1,INPUTS=26,SHARE=[.1,.9];
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hourCycle:'h23',weekday:'short',hour:'2-digit',minute:'2-digit'});
const local=t=>{const p=Object.fromEntries(clock.formatToParts(t).map(x=>[x.type,x.value]));return {dow:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(p.weekday),hour:+p.hour+p.minute/60}};
export function run(net,x){
 const n=net.inputs,h=net.hidden,p=net.p,out=h*(n+1),line=out+h;let y=p.at(-1);
 for(let j=0;j<h;j++){let s=p[j*(n+1)+n];for(let i=0;i<n;i++)s+=p[j*(n+1)+i]*x[i];y+=p[out+j]*Math.tanh(s)}
 for(let i=0;i<n;i++)y+=p[line+i]*x[i];
 return y;
}
// Times the usual rate.
export function times(model,x){
 const z=model.at.map((i,k)=>Math.max(-4,Math.min(4,(x[i]-model.mean[k])/model.std[k])));
 return Math.exp(model.nets.reduce((s,n)=>s+Math.max(-3,Math.min(3,run(n,z))),0)/model.nets.length);
}
export const numbers=text=>{const b=Buffer.from(text,'base64');return Array.from({length:b.length/2},(_,i)=>b.readInt16LE(2*i)/4096)};
export function prepare(row){
 const raw=row?.artifact;if(!raw||raw.version!==VERSION||!raw.nets?.length)return null;
 const week=t=>{const v=numbers(t);return Array.from({length:7},(_,d)=>v.slice(24*d,24*d+24))};
 const a={...raw,nets:raw.nets.map(t=>({inputs:raw.at.length,hidden:raw.hidden,p:numbers(t)})),tables:raw.tables.map(([i,t])=>[i,week(t)])};
 // It must give the same answers here as where it was trained.
 for(const [x,want] of a.probe)if(!(Math.abs(times(a,x)-want)<.01*want))throw Error('When model failed its self-check');
 return {...a,id:row.version};
}
export function inputs(model,data,{now,offers,idleMinutes}){
 const {dow,hour}=local(now),a=hour*Math.PI/12,x=Array(INPUTS).fill(0),yes=b=>b?1:0;
 [Math.sin(a),Math.cos(a),Math.sin(2*a),Math.cos(2*a),Math.sin(3*a),Math.cos(3*a),yes(dow>=4),yes(dow===6)].forEach((v,i)=>x[i]=v);
 const idle=Math.max(0,idleMinutes||0);x[8]=Math.log1p(idle/10);x[9]=yes(idle<3);
 x[10]=offers.filter(o=>['accepted','arrived','picked_up','delivered','completed'].includes(o.state)&&at(o)<=now&&now-at(o)<HOUR).length/2;
 // Offers seen against the usual, today and over the last four workdays.
 const all=data.sample(null),scale=(all.count+10)/((all.usual||0)+10),by={},g=k=>by[k]??=[0,0];
 for(const s of data.spans)g(workday(s.l))[1]+=(s.usual||0)*scale;
 for(const o of data.arrivals)g(workday(at(o)))[0]++;
 const today=workday(now),ratio=([n,e],k)=>Math.log((n+k)/(e+k)),last=Object.keys(by).filter(k=>k<today).sort().slice(-4).reduce((v,k)=>[v[0]+by[k][0],v[1]+by[k][1]],[0,0]);
 x[20]=ratio(by[today]||[0,0],3);x[21]=ratio(last,6);
 (model.tables||[]).forEach(([i,t])=>x[i]=t[dow][Math.floor(hour)]);
 return x;
}
// Both forecasts are logged before each five minutes and scored after it. Even at the start; a clear lead takes most of the say.
export function share(logs,id){
 let n=0,lead=0,until=0,net=0,math=0;
 for(const l of [...logs].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))){
  const e=l.evidence?.net,t=Date.parse(l.created_at);
  if(!e||e.id!==id||!l.outcome_evaluated_at||l.outcome_qualified_offer==null||e.mathP5==null||t<until)continue;
  const y=l.outcome_qualified_offer?1:0,ll=p=>Math.log(Math.max(1e-6,y?p:1-p));
  lead+=ll(e.netP5)-ll(e.mathP5);net+=(e.netP5-y)**2;math+=(e.mathP5-y)**2;n++;until=t+5*M;
 }
 return {n,lead,say:n<PROOF?.5:Math.max(SHARE[0],Math.min(SHARE[1],1/(1+Math.exp(-lead)))),netError:n?net/n:null,mathError:n?math/n:null};
}
export function blend(model,data,input,{current,idleMinutes,logs}){
 const now=input.now,s=share(logs,model.id),m=Math.max(.4,Math.min(2.5,times(model,inputs(model,data,{now,offers:input.offers,idleMinutes}))));
 const all=data.sample(null),scale=(all.count+10)/((all.usual||0)+10),perHour=scale*data.rate(now)*m,r=v=>+v.toFixed(4);
 const boost=current?.lambda>0?(perHour/current.lambda)**s.say:1;
 return {boost,level:m**s.say,evidence:{id:model.id,times:r(m),say:r(s.say),checks:s.n,netError:s.netError==null?null:r(s.netError),mathError:s.mathError==null?null:r(s.mathError),
  netPerHour:r(perHour),mathPerHour:current?r(current.lambda):null,netP5:r(1-Math.exp(-perHour/12)),mathP5:current?r(current.p5):null}};
}
