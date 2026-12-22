// SYNTHETIC network with seeded random weights, for tests. It has learned nothing and is never deployed.
import {FEATURES,SCHEMA} from '../../lib-dataset.js';
import {layout,TASKS} from '../../lib-net.js';
import {correction} from '../../lib-neural.js';
import {decode} from '../../lib-net.js';
export function fakeModel(seed=3){
 let n=seed;const rnd=()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296-.5};
 const by=f=>Object.fromEntries(TASKS.map(k=>[k,f(k)])),arch={encoder:[12,8],head:8,shared:true,inputs:by(k=>FEATURES[k].length)};
 const size=layout(arch).reduce((s,l)=>s+(l.inputs+1)*l.outputs,0),weights=()=>Buffer.from(Int16Array.from({length:size},()=>Math.round(rnd()*4096)).buffer).toString('base64');
 const a={version:'synthetic-'+seed,schema:SCHEMA,arch,parameters:size+2,created:'2026-01-01T00:00:00Z',members:[1,2,3].map(s=>({seed:s,best:1,weights:weights(),sigma:{offer:.5,duration:.4},loss:[[1,1],[.9,.95]]})),
  mean:by(k=>FEATURES[k].map(()=>0)),std:by(k=>FEATURES[k].map(()=>1)),range:by(k=>[FEATURES[k].map(()=>-1e6),FEATURES[k].map(()=>1e6)]),shortfall:{offers:{have:1,need:2,short:1},arrival_events:{have:1,need:2,short:1}}};
 const m={...a,members:a.members.map(x=>({...x,layers:decode(arch,x.weights)}))};
 a.probe=by(k=>{const x=[0,1].map(()=>FEATURES[k].map(()=>Math.round(rnd()*4e6)/1e6));return {x,out:x.map(v=>correction(m,k,v).mean)}});
 return a;
}
