// Conditional on observed completed-order rewards and available-time arrival estimates.
export function forecastEarnings({model,orders=[],earned=0,target=200,minutes=120,seed=42,runs=2000,detail=false}={}){
 const sample=orders.filter(o=>['delivered','completed'].includes(o.state)&&Number(o.final_payout??o.payout)>0&&Number(o.eta_minutes)>0);
 const rate=Number(model?.pooled?.rate);
 if(sample.length<5||!(model?.verifiedAvailableMinutes>=60)||!(rate>0))return {status:'insufficient_data',samples:sample.length,verifiedMinutes:model?.verifiedAvailableMinutes??0};
 if(!Number.isFinite(minutes)||minutes<0||minutes>1440||!Number.isFinite(earned)||!Number.isFinite(target))return {status:'invalid_input'};
 let state=seed>>>0;const random=()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return (state+.5)/4294967296};
 const n=Math.max(100,Math.min(10000,Math.floor(runs)||2000)),results=[];
 for(let i=0;i<n;i++){let t=0,cash=earned;while(t<minutes){t+=-Math.log(random())/rate;const o=sample[Math.floor(random()*sample.length)];t+=Number(o.eta_minutes);if(t<=minutes)cash+=Number(o.final_payout??o.payout);}results.push(cash);}
 results.sort((a,b)=>a-b);const q=p=>+results[Math.floor(p*(n-1))].toFixed(2);
 // Bins of the same simulated outcomes the quantiles come from. Off by default, so logged evidence is unchanged.
 const histogram=()=>{const lo=results[0],hi=results[n-1],k=hi>lo?24:1,w=(hi-lo)/k||1,bins=Array(k).fill(0);for(const x of results)bins[Math.min(k-1,Math.floor((x-lo)/w))]++;return {lo,width:w,bins}};
 return {status:'estimated',samples:sample.length,runs:n,minutes,earned,target,p10:q(.1),median:q(.5),p90:q(.9),probabilityOfTarget:results.filter(x=>x>=target).length/n,basis:'Observed completed payouts and duration (quoted if missing), pooled completed cycles, exponential waits, active orders excluded',...detail?{histogram:histogram()}:{}};
}
