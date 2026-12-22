// Gamma-Poisson arithmetic for single cells and the pooled rate. Pure; shared by server, browser and tests.
// Weak prior: Gamma(shape 1, rate 60 minutes). lib-matrix.js uses this for the overall rate and leans local estimates on it.
export const PRIOR={shape:1,minutes:60};

function logGamma(x){
 const c=[76.18009172947146,-86.50532032941677,24.01409824083091,-1.231739572450155,.001208650973866179,-.000005395239384953];
 let y=x,t=x+5.5,s=1.000000000190015;t-=(x+.5)*Math.log(t);
 for(const k of c)s+=k/++y;
 return -t+Math.log(2.5066282746310005*s/x);
}
// Regularised lower incomplete gamma P(a,x): series below a+1, continued fraction above.
export function gammaCdf(a,x){
 if(!(x>0))return 0;
 const front=Math.exp(-x+a*Math.log(x)-logGamma(a));
 if(x<a+1){
  let term=1/a,sum=term;
  for(let k=a+1,i=0;i<1000;i++,k++){term*=x/k;sum+=term;if(term<sum*1e-13)break}
  return Math.min(1,sum*front);
 }
 let b=x+1-a,c=1e300,d=1/b,h=d;
 for(let i=1;i<1000;i++){
  const an=-i*(i-a);b+=2;
  d=an*d+b;if(Math.abs(d)<1e-300)d=1e-300;
  c=b+an/c;if(Math.abs(c)<1e-300)c=1e-300;
  d=1/d;const step=d*c;h*=step;if(Math.abs(step-1)<1e-13)break;
 }
 return Math.max(0,1-front*h);
}
export function gammaQuantile(p,a){
 let lo=0,hi=a+10*Math.sqrt(a)+10;
 while(gammaCdf(a,hi)<p)hi*=2;
 for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(gammaCdf(a,mid)<p)lo=mid;else hi=mid}
 return (lo+hi)/2;
}
// Offers per hour after observing `count` arrivals in `minutes` of verified availability.
export function arrivalPosterior(count,minutes,level=.9){
 const shape=PRIOR.shape+count,beta=PRIOR.minutes+minutes,tail=(1-level)/2;
 const mean=60*shape/beta,lo=60*gammaQuantile(tail,shape)/beta,hi=60*gammaQuantile(1-tail,shape)/beta;
 // The interval scales with the mean, so its relative half-width depends only on the count.
 return {shape,beta,mean,lo,hi,relativeHalfWidth:(hi-lo)/(2*mean),priorShare:PRIOR.minutes/beta};
}
// Smallest arrival count whose interval half-width is at most `target` of the mean.
const cache=new Map();
export function countForPrecision(target,level=.9){
 const key=target+'|'+level;if(cache.has(key))return cache.get(key);
 const wide=n=>arrivalPosterior(n,0,level).relativeHalfWidth>target;
 let hi=1;while(wide(hi)&&hi<1e6)hi*=2;
 let lo=Math.floor(hi/2);
 while(hi-lo>1){const mid=(lo+hi)>>1;if(wide(mid))lo=mid;else hi=mid}
 cache.set(key,hi);return hi;
}
export function evidenceRequired(count,minutes,target,level=.9){
 const need=countForPrecision(target,level),offers=Math.max(0,need-count),{mean}=arrivalPosterior(count,minutes,level);
 return {need,offers,hours:offers/mean};
}
export function wilson(hits,n,z=1.645){
 if(!n)return null;
 const p=hits/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;
 return {lo:Math.max(0,c-h),hi:Math.min(1,c+h)};
}
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
export function covariance(rows){
 const n=rows.length;if(n<2)return null;
 const k=rows[0].length,m=Array.from({length:k},(_,i)=>avg(rows.map(r=>r[i])));
 return m.map((_,i)=>m.map((_,j)=>rows.reduce((s,r)=>s+(r[i]-m[i])*(r[j]-m[j]),0)/(n-1)));
}
// Pearson r with pairwise deletion. A constant feature or fewer than three pairs has no correlation.
export function correlation(rows){
 const k=rows[0]?.length||0,r=[],n=[];
 for(let i=0;i<k;i++){r.push([]);n.push([]);for(let j=0;j<k;j++){
  const pairs=rows.filter(x=>x[i]!=null&&x[j]!=null).map(x=>[x[i],x[j]]);n[i].push(pairs.length);
  const c=pairs.length>=3?covariance(pairs):null,d=c&&Math.sqrt(c[0][0]*c[1][1]);
  r[i].push(d>1e-12?Math.max(-1,Math.min(1,c[0][1]/d)):null);
 }}
 return {r,n};
}
// Prospective scoring on identical windows. rows: {p, models:[p1,p2,p3], y}
export function scoreWindows(rows){
 const n=rows.length;if(!n)return {n:0};
 const base=avg(rows.map(r=>r.y)),names=['Combined','Local','Last 45 min','Same time block'];
 const loss=i=>rows.map(r=>((i?r.models[i-1]:r.p)-r.y)**2),reference=rows.map(r=>(base-r.y)**2),ref=avg(reference);
 const models=names.map((name,i)=>{
  const l=loss(i),brier=avg(l),diff=l.map((x,j)=>x-reference[j]),d=avg(diff);
  const se=n>1?Math.sqrt(diff.reduce((s,x)=>s+(x-d)**2,0)/(n-1)/n):null;
  return {name,brier,skill:ref>0?1-brier/ref:null,difference:d,se};
 });
 const bins=Array.from({length:5},(_,i)=>{
  const r=rows.filter(x=>Math.min(4,Math.floor(x.p*5))===i),hits=r.filter(x=>x.y).length;
  return {lo:i/5,hi:(i+1)/5,n:r.length,predicted:r.length?avg(r.map(x=>x.p)):null,observed:r.length?hits/r.length:null,interval:wilson(hits,r.length)};
 });
 return {n,base,reference:ref,models,bins,covariance:covariance(rows.map(r=>r.models.map(p=>p-r.y)))};
}
