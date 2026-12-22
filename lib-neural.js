// Runs the small network trained by ml/radar_ml. Inference is a few hundred multiplications, so it needs no ML runtime.
import {select} from './api/_shared.js';
import {TASKS,decode,forward} from './lib-net.js';
import {FEATURES,SCHEMA,featuresAt,historyOf} from './lib-dataset.js';
export function prepare(a){
 if(a.schema!==SCHEMA)throw Error('Model expects '+a.schema);
 for(const k of TASKS)if(a.arch.inputs[k]!==FEATURES[k].length)throw Error('Feature count changed for '+k);
 const members=a.members.map(m=>({...m,layers:decode(a.arch,m.weights)})),model={...a,members};
 // The artefact carries its own answers. A model that cannot reproduce them here is not used.
 for(const k of TASKS)a.probe[k].x.forEach((x,i)=>{const got=correction(model,k,x).mean;if(!(Math.abs(got-a.probe[k].out[i])<1e-3))throw Error('Self-check failed for '+k)});
 return model;
}
export const scale=(model,kind,x)=>x.map((v,i)=>Math.max(-4,Math.min(4,(v-model.mean[kind][i])/model.std[kind][i])));
export function correction(model,kind,x){
 const z=scale(model,kind,x),o=model.members.map(m=>forward(m.layers,model.arch,kind,z)),mean=o.reduce((s,v)=>s+v,0)/o.length;
 return {mean,spread:Math.sqrt(o.reduce((s,v)=>s+(v-mean)**2,0)/o.length)};
}
// Inputs outside what training covered, with a tenth of the range as slack. Any one means: use the statistics.
export function unfamiliar(model,kind,x){
 const [lo,hi]=model.range[kind];
 return FEATURES[kind].filter((n,i)=>{const slack=.1*(hi[i]-lo[i])+1e-6;return x[i]<lo[i]-slack||x[i]>hi[i]+slack});
}
export function predict(model,kind,x){
 const f=FEATURES[kind],base=kind==='arrival'?x[f.indexOf('localRate')]:kind==='offer'?x[f.indexOf('localPayout')]:x[f.indexOf('quotedMinutes')]*x[f.indexOf('paceHistory')];
 const c=correction(model,kind,x),outside=unfamiliar(model,kind,x),raw=base*Math.exp(c.mean);
 const sigma=kind==='arrival'?null:model.members.reduce((s,m)=>s+m.sigma[kind],0)/model.members.length;
 return {base,neural:raw,value:outside.length?base:raw,spread:c.spread,outside,...sigma?{low:raw*Math.exp(-1.28155*sigma),high:raw*Math.exp(1.28155*sigma)}:{}};
}
// One position, now. Shadow mode: the result is recorded beside the decision and never read by it.
export function shadow(model,input,{pos,runStart},h=historyOf(input)){
 const t=input.now,rate=predict(model,'arrival',featuresAt('arrival',{t,pos,runStart},h)),pay=predict(model,'offer',featuresAt('offer',{t,pos},h));
 const p=r=>1-Math.exp(-r/12),round=v=>Math.round(v*1e4)/1e4;
 return {version:model.version,mode:'shadow',rate:round(rate.neural),statistical:round(rate.base),p5:round(p(rate.neural)),statisticalP5:round(p(rate.base)),spread:round(rate.spread),
  payout:round(pay.neural),payoutLow:round(pay.low),payoutHigh:round(pay.high),payoutStatistical:round(pay.base),outside:[...new Set([...rate.outside,...pay.outside])]};
}
let cache={at:0,rows:null};
export async function activeModels(driver,now=Date.now()){
 if(cache.rows&&cache.driver===driver&&now-cache.at<600000)return cache.rows;
 const rows=await select('ml_models?driver_id=eq.'+driver+'&status=in.(champion,challenger)&select=version,status,passed,created_at,promoted_at,artifact');
 const get=s=>rows.find(r=>r.status===s)||null;cache={at:now,driver,rows:{champion:get('champion'),challenger:get('challenger')}};return cache.rows;
}
// Scores what was logged live, against what then happened. Same windows for both, never overlapping.
export function shadowScore(logs){
 let until=0;const rows=[];
 for(const l of [...logs].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))){
  const t=Date.parse(l.created_at);if(!l.scored||l.y==null||l.np==null||t<until)continue;rows.push({y:Number(l.y),n:+l.np,s:+l.sp,v:l.nv});until=t+300000;
 }
 const mean=f=>rows.length?rows.reduce((s,r)=>s+f(r),0)/rows.length:null;
 return {windows:rows.length,neural:mean(r=>(r.n-r.y)**2),statistical:mean(r=>(r.s-r.y)**2)};
}
