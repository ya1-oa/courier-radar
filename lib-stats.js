// Small statistics for the lab. Orders on one day are alike, so every range resamples whole days, never single orders.
export const sum=(a,f=x=>x)=>a.reduce((n,x)=>n+f(x),0);
export const mean=a=>a.length?sum(a)/a.length:null;
export const quantile=(a,q)=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),k=(s.length-1)*q,i=Math.floor(k);return s[i]+(s[Math.min(i+1,s.length-1)]-s[i])*(k-i)};
// A fixed seed, so the same question on the same data always prints the same range.
export function random(seed=7){let a=seed>>>0;return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export function byDay(rows){const m=new Map();for(const r of rows)m.has(r.day)?m.get(r.day).push(r):m.set(r.day,[r]);return [...m.values()]}
export const DAYS=5;
// 90% range of any figure worked out from rows. Null when fewer than five days could be drawn from.
export function range(rows,stat,runs=400){
 const days=byDay(rows);if(days.length<DAYS)return null;
 const r=random(),out=[];
 for(let k=0;k<runs;k++){const pick=[];for(let i=0;i<days.length;i++)pick.push(...days[Math.floor(r()*days.length)]);const v=stat(pick);if(v!=null&&Number.isFinite(v))out.push(v)}
 return out.length<runs*.8?null:{lo:quantile(out,.05),hi:quantile(out,.95),sd:Math.sqrt(sum(out,v=>(v-mean(out))**2)/(out.length-1))};
}
// Least squares by elimination. Null when two inputs say the same thing.
export function solve(X,y){
 const p=X[0].length,A=Array.from({length:p},()=>Array(p+1).fill(0));
 X.forEach((x,i)=>{for(let a=0;a<p;a++){for(let b=0;b<p;b++)A[a][b]+=x[a]*x[b];A[a][p]+=x[a]*y[i]}});
 const size=A.map((r,i)=>Math.abs(r[i])||1);
 for(let c=0;c<p;c++){let m=c;for(let r=c+1;r<p;r++)if(Math.abs(A[r][c])>Math.abs(A[m][c]))m=r;if(Math.abs(A[m][c])<1e-9*size[c])return null;[A[c],A[m]]=[A[m],A[c]];for(let r=0;r<p;r++)if(r!==c){const f=A[r][c]/A[c][c];for(let k=c;k<=p;k++)A[r][k]-=f*A[c][k]}}
 return A.map((r,i)=>r[p]/r[i]);
}
export function regress(rows,y,xs,runs=300){
 const use=rows.filter(r=>[y,...xs].every(f=>Number.isFinite(f(r)))),row=r=>[1,...xs.map(f=>f(r))],fit=a=>a.length>xs.length+2?solve(a.map(row),a.map(y)):null,coef=fit(use);if(!coef)return null;
 const guess=r=>sum(row(r).map((v,i)=>v*coef[i])),m=mean(use.map(y)),days=byDay(use),r=random(),draws=[];
 if(days.length>=DAYS)for(let k=0;k<runs;k++){const c=fit(days.flatMap(()=>days[Math.floor(r()*days.length)]));if(c)draws.push(c)}
 const total=sum(use,o=>(y(o)-m)**2);
 return {coef,guess,n:use.length,days:days.length,r2:total?1-sum(use,o=>(y(o)-guess(o))**2)/total:null,off:mean(use.map(o=>Math.abs(y(o)-guess(o)))),rows:use,
  range:coef.map((_,i)=>draws.length>runs*.8?{lo:quantile(draws.map(c=>c[i]),.05),hi:quantile(draws.map(c=>c[i]),.95)}:null)};
}
const erf=x=>{const t=1/(1+.3275911*Math.abs(x)),v=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);return x<0?-v:v};
export const twoSided=z=>Math.max(1e-6,1-erf(Math.abs(z)/Math.SQRT2));
// Difference of two groups, resampling days that hold both.
export function difference(rows,isA,isB,value){
 const use=rows.filter(r=>(isA(r)||isB(r))&&Number.isFinite(value(r))),a=use.filter(isA),b=use.filter(isB);if(a.length<8||b.length<8)return {a:mean(a.map(value)),b:mean(b.map(value)),na:a.length,nb:b.length};
 const d=x=>{const p=x.filter(isA),q=x.filter(isB);return p.length&&q.length?mean(p.map(value))-mean(q.map(value)):null},v=range(use,d);
 return {a:mean(a.map(value)),b:mean(b.map(value)),na:a.length,nb:b.length,diff:d(use),...(v||{}),p:v?.sd>0?twoSided(d(use)/v.sd):null};
}
// Many questions asked at once throw up lucky answers. Keeps the share of false finds near the level (Benjamini-Hochberg).
export function survivors(tests,level=.1){
 const s=tests.filter(t=>t.p!=null).sort((a,b)=>a.p-b.p);let k=-1;s.forEach((t,i)=>{if(t.p<=level*(i+1)/s.length)k=i});return new Set(s.slice(0,k+1));
}
export function ranks(a){const o=a.map((v,i)=>[v,i]).sort((x,y)=>x[0]-y[0]),r=[];for(let i=0;i<o.length;){let j=i;while(j<o.length&&o[j][0]===o[i][0])j++;for(let k=i;k<j;k++)r[o[k][1]]=(i+j-1)/2;i=j}return r}
export function pearson(a,b){const x=mean(a),y=mean(b),p=sum(a,v=>(v-x)**2),q=sum(b,v=>(v-y)**2);return p&&q?sum(a.map((v,i)=>(v-x)*(b[i]-y)))/Math.sqrt(p*q):null}
