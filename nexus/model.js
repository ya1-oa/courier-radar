// Turns API payloads into per-cell state. Pure: no DOM, no network, no clock.
import {arrivalPosterior,PRIOR} from '../lib-posterior.js';
import {cellFeature} from '../lib-network.js';

// The decision model's own gate in lib-matrix.js: 30 verified minutes and 3 offers.
export const GATE={minutes:30,offers:3};
export const MIN_RATE_MINUTES=10;
const FIELDS=['minutes','arrivals','pay','eta','captures','completed','paid','dropoffs','dropPaid'];
const div=(a,b)=>b>0?a/b:null;

export function aggregate(history,{block=null,days=null}={}){
 const out=new Map(),b=block?history.blocks.indexOf(block):-1;
 for(const row of history.cube){
  if(b>=0&&row[2]!==b)continue;
  if(days&&!(row[1]>=days[0]&&row[1]<=days[1]))continue;
  const id=history.cells[row[0]];let c=out.get(id);
  if(!c)out.set(id,c=Object.fromEntries(FIELDS.map(f=>[f,0])));
  FIELDS.forEach((f,i)=>c[f]+=row[i+3]);
 }
 return out;
}
export function describe(sum){
 const s=sum||Object.fromEntries(FIELDS.map(f=>[f,0])),seen=s.minutes>0;
 const post=seen?arrivalPosterior(s.arrivals,s.minutes):null;
 return {...s,observed:seen,
  // Too little exposure gives no rate. It is not a rate of zero.
  perHour:s.minutes>=MIN_RATE_MINUTES?60*s.arrivals/s.minutes:null,
  payout:div(s.pay,s.arrivals),quoted:div(s.eta,s.arrivals),
  realised:div(s.paid,s.completed),dropPayout:div(s.dropPaid,s.dropoffs),
  posterior:post,gate:s.minutes>=GATE.minutes&&s.arrivals>=GATE.offers};
}
export function buildCells({history,live},filter){
 const cells=new Map(),put=(id,extra)=>{if(!id)return;if(!cells.has(id)){const p=cellFeature(id)?.properties;if(!p)return;cells.set(id,{id,lat:p.centerLat,lng:p.centerLng,...describe()})}Object.assign(cells.get(id),extra)};
 if(history){
  for(const [id,sum] of aggregate(history,filter))put(id,describe(sum));
  for(const o of history.opportunity)put(o.id,{opportunity:o});
  for(const r of history.residuals)put(r.id,{residual:r});
  for(const [id,n] of history.merchants||[])put(id,{merchants:n});
 }
 for(const c of live?.cells||[])put(c.id,{model:c});
 for(const c of live?.evidence?.candidates||[])if(c.cell)put(c.cell,{candidate:c});
 return cells;
}
export function coverage(history){
 const all=[...aggregate(history).values()],per=history.blocks.map(block=>{
  const cells=[...aggregate(history,{block}).values()].filter(c=>c.minutes>0);
  return {block,cells:cells.length,gated:cells.filter(c=>c.minutes>=GATE.minutes&&c.arrivals>=GATE.offers).length,
   minutes:cells.reduce((s,c)=>s+c.minutes,0),arrivals:cells.reduce((s,c)=>s+c.arrivals,0)};
 });
 const seen=all.filter(c=>c.minutes>0);
 return {cells:seen.length,gated:seen.filter(c=>c.minutes>=GATE.minutes&&c.arrivals>=GATE.offers).length,
  silent:seen.filter(c=>c.minutes>=GATE.minutes&&!c.arrivals).length,
  minutes:seen.reduce((s,c)=>s+c.minutes,0),arrivals:seen.reduce((s,c)=>s+c.arrivals,0),blocks:per};
}
// Arrival rate in the first and second half of verified exposure, as a rate ratio with a 90% interval.
export function stability(days){
 const total=days.reduce((s,d)=>s+d.minutes,0),half=[{n:0,T:0},{n:0,T:0}];let t=0;
 for(const d of days){const h=half[t<total/2?0:1];h.n+=d.arrivals;h.T+=d.minutes;t+=d.minutes}
 const [a,b]=half;if(!a.n||!b.n||!a.T||!b.T)return null;
 const ratio=(b.n/b.T)/(a.n/a.T),se=Math.sqrt(1/a.n+1/b.n);
 return {ratio,lo:ratio*Math.exp(-1.645*se),hi:ratio*Math.exp(1.645*se),first:a,second:b};
}
export const gammaDensity=(x,shape,beta)=>{
 // Density of offers per hour under Gamma(shape, beta minutes), normalised to its own peak for drawing.
 const rate=beta/60,mode=Math.max(0,(shape-1)/rate),log=v=>(shape-1)*Math.log(v)-rate*v;
 if(x<=0)return shape===1?1:0;
 return Math.exp(log(x)-(mode>0?log(mode):0));
};
export {PRIOR};
