// Matrix definitions. Each one is a view of values the API returned or the documented aggregation of them.
import {aggregate,describe,MIN_RATE_MINUTES} from './model.js';
import {LAYERS} from './layers.js';
import {fix,int,money,pct,signed,title,dayLabel,cellName,stamp} from './format.js';
const order=cells=>[...cells.values()].filter(c=>c.observed||c.model||c.dropoffs).sort((a,b)=>b.minutes-a.minutes||b.dropoffs-a.dropoffs);
const COLUMNS=['exposure','samples','arrivals','posterior','uncertainty','payout','realised','dropoffs','lambda','rate','p5','score'];
const SHORT={exposure:'exposure',samples:'offers',arrivals:'offers/hr',posterior:'posterior',uncertainty:'± %',payout:'payout',realised:'realised',dropoffs:'drop-offs',lambda:'matrix λ',rate:'$/hr',p5:'P 5 min',score:'score'};
export const MATRICES=[
 {id:'features',name:'Cell × feature',kind:'inferred',needs:'history',build:({cells,history,live})=>{
  const rows=order(cells),cols=COLUMNS.map(id=>LAYERS.find(l=>l.id===id)),v=cols.map(l=>rows.map(l.value).filter(x=>x!=null)),
   lo=v.map(a=>a.length?Math.min(...a):0),hi=v.map(a=>a.length?Math.max(...a):1);
  return {rows:rows.map(c=>cellName(c.id)),cols:cols.map(l=>SHORT[l.id]),rowCells:rows.map(c=>c.id),rowName:'geographical cell',colName:'feature',
   value:(i,j)=>cols[j].value(rows[i])??null,text:(i,j,x)=>cols[j].format(x),unit:'varies by column',shade:(i,j,x)=>hi[j]>lo[j]?(x-lo[j])/(hi[j]-lo[j]):.5,
   describe:(i,j)=>cols[j].about+' Unit: '+cols[j].unit+'.',colKind:j=>cols[j].kind,width:66,
   norm:'Colour only: min–max within each column. Numbers are unscaled.',source:'offers, presence, offer_events (30 d); matrix-3 estimator (7 d)',asOf:live?.asOf||history.asOf};
 }},
 {id:'blockrate',name:'Cell × time block, arrivals',kind:'observed',needs:'history',build:ctx=>blocks(ctx,'rate')},
 {id:'blocktime',name:'Cell × time block, exposure',kind:'observed',needs:'history',build:ctx=>blocks(ctx,'time')},
 {id:'coverage',name:'Workday × time block, exposure',kind:'observed',needs:'history',build:({history})=>{
  const at=new Map();for(const r of history.cube){const k=r[1]+','+r[2];at.set(k,(at.get(k)||0)+r[3])}
  const top=Math.max(1,...at.values());
  return {rows:history.days.map(d=>dayLabel(d.day)),cols:history.blocks.map(title),rowName:'workday (starts 04:00 PT)',colName:'time block',width:78,
   value:(i,j)=>at.get(i+','+j)||null,text:(i,j,x)=>int(x),unit:'verified minutes',shade:(i,j,x)=>x/top,norm:'None',source:'presence, shifts, offer_events (30 d)',asOf:history.asOf};
 }},
 {id:'transitions',name:'GPS transition probability',kind:'observed',needs:'history',build:({history})=>{
  const total=new Map(),n=new Map();for(const [i,j,c] of history.transitions){total.set(i,(total.get(i)||0)+c);total.set(j,total.get(j)||0);n.set(i+','+j,c)}
  const ids=[...total].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  return {rows:ids.map(i=>cellName(history.cells[i])),cols:ids.map(i=>cellName(history.cells[i])),rowCells:ids.map(i=>history.cells[i]),colCells:ids.map(i=>history.cells[i]),rowName:'cell at one GPS fix',colName:'cell at the next fix',vertical:true,width:34,
   value:(i,j)=>{const c=n.get(ids[i]+','+ids[j]);return total.get(ids[i])?(c||0)/total.get(ids[i]):null},sparse:true,text:(i,j,x)=>x===0?'0':x<.005?'<.01':x>=.995?'1.0':x.toFixed(2).slice(1),unit:'probability',shade:(i,j,x)=>Math.sqrt(x),
   describe:(i,j)=>(n.get(ids[i]+','+ids[j])||0)+' of '+total.get(ids[i])+' moves from this cell, while available.',
   norm:'Each row sums to 1. Colour uses a square-root scale.',source:'consecutive presence fixes ≤ 150 s apart (30 d)',asOf:history.asOf,note:'Descriptive. No current model reads this matrix.'};
 }},
 {id:'flows',name:'Offer cell → drop-off cell',kind:'observed',needs:'history',build:({history})=>{
  const rows=[...new Set(history.flows.map(f=>f[0]))],cols=[...new Set(history.flows.map(f=>f[1]))],at=new Map(history.flows.map(f=>[f[0]+','+f[1],f])),top=Math.max(1,...history.flows.map(f=>f[2]));
  return {rows:rows.map(i=>cellName(history.cells[i])),cols:cols.map(i=>cellName(history.cells[i])),rowCells:rows.map(i=>history.cells[i]),colCells:cols.map(i=>history.cells[i]),rowName:'cell where the offer arrived',colName:'cell where it was completed',vertical:true,width:34,
   value:(i,j)=>at.get(rows[i]+','+cols[j])?.[2]??0,sparse:true,text:(i,j,x)=>int(x),unit:'completed deliveries',shade:(i,j,x)=>x/top,
   describe:(i,j)=>{const f=at.get(rows[i]+','+cols[j]);return f?money(f[3]/f[2])+' mean payout. Merchants: '+(f[4].join(', ')||'not recorded')+'.':'No delivery recorded between these cells.'},
   norm:'None',source:'offers and completion GPS (30 d)',asOf:history.asOf,note:'The row is the rider’s cell when the offer arrived, not the restaurant.'};
 }},
 {id:'correlation',name:'Offer feature correlation',kind:'observed',needs:'history',build:({history})=>{const {names,r,n,rows}=history.features;
  return {rows:names,cols:names,rowName:'offer feature',colName:'offer feature',width:98,rowWidth:104,signed:true,value:(i,j)=>r[i]?.[j]??null,text:(i,j,x)=>signed(x,2),unit:'Pearson r',shade:(i,j,x)=>(x+1)/2,
   describe:(i,j)=>(n[i]?.[j]||0)+' offers have both values.',norm:'Pearson. Pairs with a missing value are dropped.',source:rows+' captured offers (30 d)',asOf:history.asOf,note:'Quoted $/hr and $/mile are computed from the other columns, so their correlations are partly built in.'}}},
 {id:'weights',name:'Model weights over time',kind:'inferred',needs:'history',build:({history})=>{const w=history.weights;if(!w?.length)return null;
  return {rows:['Local','Last 45 min','Same time block'],cols:w.map(x=>stamp(x[0])),rowName:'ensemble member',colName:'model run',rowWidth:112,vertical:true,width:20,value:(i,j)=>w[j][i+1],text:()=>'',unit:'weight',shade:(i,j,x)=>x,
   format:x=>fix(x,4),norm:'Weights sum to 1 in each run.',source:'recommendation_logs.evidence.models'+(w.length>=100?', evenly thinned':''),asOf:history.asOf}}},
 {id:'covariance',name:'Forecast error covariance',kind:'inferred',needs:'history',build:({history})=>{const c=history.validation?.covariance;if(!c)return null;const names=['Local','Last 45 min','Same time block'],m=Math.max(...c.flat().map(Math.abs))||1;
  return {rows:names,cols:names,rowName:'ensemble member',colName:'ensemble member',width:116,rowWidth:112,signed:true,value:(i,j)=>c[i][j],text:(i,j,x)=>signed(x,4),unit:'probability²',shade:(i,j,x)=>(x/m+1)/2,
   describe:(i,j)=>'Correlation '+fix(c[i][j]/Math.sqrt(c[i][i]*c[j][j]),3)+'.',norm:'Sample covariance (n − 1)',source:history.validation.n+' independent scored windows',asOf:history.asOf,note:'High values mean the members fail together, so blending them removes little error.'}}},
 {id:'zones',name:'Zone × time block, rider app model',kind:'inferred',needs:'stats',build:({stats})=>{const z=stats.dispatchModel?.zones||[];if(!z.length)return null;
  const rows=[...new Set(z.map(x=>x.zone))],cols=['BREAKFAST','LUNCH','AFTERNOON','DINNER','LATE','OFF-PEAK'],at=new Map(z.map(x=>[x.zone+'|'+x.block,x])),top=Math.max(...z.map(x=>x.offersPerHour));
  return {rows,cols:cols.map(title),rowName:'named zone',colName:'time block',width:78,rowWidth:128,value:(i,j)=>at.get(rows[i]+'|'+cols[j])?.offersPerHour??null,text:(i,j,x)=>fix(x,1),unit:'offers/hr',shade:(i,j,x)=>x/top,
   describe:(i,j)=>{const x=at.get(rows[i]+'|'+cols[j]);return x?fix(x.offers,1)+' weighted offers in '+fix(x.availableMinutes,0)+' weighted min. Index '+fix(x.confidence,2)+'.':''},
   norm:'None',source:'dispatch model v4 (30 d, 10-day decay)',asOf:stats.dispatchModel.trainedAt}}},
 {id:'multipliers',name:'Daily-review multipliers',kind:'inferred',needs:'stats',build:({stats})=>{const e=Object.entries(stats.learning?.multipliers||{});if(!e.length)return null;
  const rows=[...new Set(e.map(([k])=>k.split('|')[0]))],cols=[...new Set(e.map(([k])=>k.split('|')[1]))],at=new Map(e);
  return {rows,cols:cols.map(title),rowName:'named zone',colName:'time block',width:78,rowWidth:128,signed:true,value:(i,j)=>at.get(rows[i]+'|'+cols[j])??null,text:(i,j,x)=>'×'+fix(x,2),unit:'multiplier on arrival rate',shade:(i,j,x)=>.5+(x-1)/.6,
   norm:'Bounded to 0.70–1.30',source:stats.learning.days+' daily reviews',asOf:stats.learning.lastDay&&stats.learning.lastDay+'T12:00:00Z',note:'Read by the iPhone planner only.'}}}
];
function blocks({history,cells},mode){
 const rows=order(cells).filter(c=>c.observed),per=history.blocks.map(block=>aggregate(history,{block,days:null}));
 const get=(i,j)=>per[j].get(rows[i].id),val=(i,j)=>{const c=get(i,j);return !c?.minutes?null:mode==='time'?c.minutes:describe(c).perHour};
 let top=1e-9;rows.forEach((_,i)=>per.forEach((_,j)=>{top=Math.max(top,val(i,j)||0)}));
 return {rows:rows.map(c=>cellName(c.id)),cols:history.blocks.map(title),rowCells:rows.map(c=>c.id),rowName:'geographical cell',colName:'time block',width:78,
  value:val,text:(i,j,x)=>mode==='time'?int(x):fix(x,1),unit:mode==='time'?'verified minutes':'offers/hr',shade:(i,j,x)=>x/top,
  describe:(i,j)=>{const c=get(i,j);return c?.minutes?c.arrivals+' offers in '+fix(c.minutes,0)+' verified min.'+(c.minutes<MIN_RATE_MINUTES?' Too short for a rate.':''):''},
  norm:'None',source:'offers, presence, offer_events (30 d)',asOf:history.asOf};
}
export function missing(m){let n=0;for(let i=0;i<m.rows.length;i++)for(let j=0;j<m.cols.length;j++)if(m.value(i,j)==null)n++;return n}
export {pct};
