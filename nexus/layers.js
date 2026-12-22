// Map layers. kind decides the colour family everywhere in the terminal:
// observed = blue, inferred = orange, external = teal, signed error = blue/red around grey.
import {MIN_RATE_MINUTES} from './model.js';
import {money,fix,int,pct,signed} from './format.js';
export const RAMPS={
 observed:['#12325c','#17549f','#257de0','#6aabf1','#cce3fd'],
 inferred:['#4b2411','#87401a','#c75a20','#ee8d58','#fcdac6'],
 external:['#0c3a36','#0f6259','#148f82','#59bdb0','#cdeee9'],
 signed:['#3b93f0','#2f6ba8','#4b5359','#a64a4b','#ee6a6b']
};
export const KIND={observed:'Observed',inferred:'Inferred',external:'External'};
const hex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
export function ramp(name,t){
 const stops=RAMPS[name],x=Math.max(0,Math.min(1,t))*(stops.length-1),i=Math.min(stops.length-2,Math.floor(x)),a=hex(stops[i]),b=hex(stops[i+1]);
 return 'rgb('+a.map((v,k)=>Math.round(v+(b[k]-v)*(x-i))).join(',')+')';
}
const seen=(c,v)=>c.observed?v:null;
export const LAYERS=[
 {id:'exposure',name:'Idle time',unit:'min',kind:'observed',filtered:true,value:c=>seen(c,c.minutes),format:v=>int(v),about:'Minutes on shift and not delivering, where fixes on both sides of the wait are within 0.5 miles.'},
 {id:'arrivals',name:'Offer arrivals',unit:'offers/hr',kind:'observed',filtered:true,value:c=>c.perHour,format:v=>fix(v,1),about:'Offers captured while idle, divided by that idle time. Needs '+MIN_RATE_MINUTES+' minutes.'},
 {id:'samples',name:'Sample size',unit:'offers',kind:'observed',filtered:true,value:c=>seen(c,c.arrivals),format:int,about:'Offers that ended a wait in this cell. These are the counts the arrival models use.'},
 {id:'payout',name:'Offered payout',unit:'$/offer',kind:'observed',filtered:true,value:c=>c.payout,format:v=>money(v,1),about:'Mean payout of offers received here while idle.'},
 {id:'realised',name:'Realised payout',unit:'$/order',kind:'observed',filtered:true,value:c=>c.realised,format:v=>money(v,1),about:'Mean final payout of completed orders whose offer arrived here.'},
 {id:'dropoffs',name:'Drop-offs',unit:'deliveries',kind:'observed',filtered:true,value:c=>c.dropoffs||null,format:int,about:'Deliveries completed here, from the GPS fix saved with the completion.'},
 {id:'posterior',name:'Arrival posterior',unit:'offers/hr',kind:'inferred',filtered:true,value:c=>c.posterior?.mean,format:v=>fix(v,1),about:'Gamma-Poisson posterior mean using only this cell and a weak prior of 1 offer in 60 minutes. The decision model leans on the overall rate instead.'},
 {id:'uncertainty',name:'Uncertainty',unit:'± % of mean',kind:'inferred',filtered:true,value:c=>c.posterior&&100*c.posterior.relativeHalfWidth,format:v=>fix(v,0),about:'Half-width of the 90% credible interval for arrivals, relative to the mean. Lower is better.'},
 {id:'lambda',name:'Decision-model arrivals',unit:'offers/hr',kind:'inferred',value:c=>c.model?.lambda,format:v=>fix(v,1),about:'The matrix-4 estimator evaluated at the cell centre: three weighted models within 0.5 miles, last 90 days.'},
 {id:'rate',name:'Expected earnings',unit:'$/hr',kind:'inferred',value:c=>c.model?.rate,format:v=>money(v,0),about:'matrix-4 renewal-reward rate: mean payout over expected wait plus mean quoted minutes. Before travel.'},
 {id:'p5',name:'Offer within 5 min',unit:'%',kind:'inferred',value:c=>c.model&&100*c.model.p5,format:v=>fix(v,0),about:'matrix-4 posterior predictive probability of at least one offer in five minutes.'},
 {id:'destination',name:'Drop-off value',unit:'$/hr',kind:'inferred',value:c=>c.dropoffs?c.model?.rate:null,format:v=>money(v,0),about:'Expected earnings at cells where deliveries have ended. Blank where the model has no local offers.'},
 {id:'score',name:'Opportunity score',unit:'0–100',kind:'inferred',value:c=>c.opportunity?.score,format:int,about:'The rider map score for the current time block: hourly rate, offer flow and recency, combined by fixed weights.'},
 {id:'confidence',name:'Evidence index',unit:'0–1',kind:'inferred',value:c=>c.opportunity?.confidence,format:v=>fix(v,2),about:'The rider map’s confidence value. A sample-size index, not a probability.'},
 {id:'neural',name:'Neural arrivals, shadow',unit:'offers/hr',kind:'inferred',value:c=>c.neural&&!c.neural.outside.length?c.neural.neural:null,format:v=>fix(v,1),about:'The network’s arrival rate on reaching this cell now. Recorded for comparison; it does not affect advice. Blank where its inputs fall outside what it was trained on.'},
 {id:'disagreement',name:'Neural minus statistical',unit:'offers/hr',kind:'inferred',signed:true,value:c=>c.neural&&!c.neural.outside.length?c.neural.neural-c.neural.statistical:null,format:v=>signed(v,2),about:'Where the network and the local Gamma-Poisson estimate differ, for the same moment and place.'},
 {id:'reposition',name:'Repositioning gain',unit:'$ vs staying',kind:'inferred',signed:true,value:c=>c.candidate?.advantage,format:v=>signed(v,1),about:'Net gain of moving now, after travel time. Exists only for cells the decision model is comparing.'},
 {id:'residual',name:'Forecast error',unit:'hit rate − predicted',kind:'inferred',signed:true,value:c=>c.residual?.mean,format:v=>signed(v,2),about:'Mean of outcome minus predicted five-minute probability, at the cell each forecast was made in.'},
 {id:'merchants',name:'Merchant density',unit:'venues',kind:'external',value:c=>c.merchants,format:int,about:'Restaurants in the merchant catalogue. Location only: it is not order demand.'}
];
export const layer=id=>LAYERS.find(l=>l.id===id)||LAYERS[0];
export const rampFor=l=>l.signed?'signed':l.kind;
export function scale(l,cells){
 const v=[...cells.values()].map(l.value).filter(x=>x!=null&&Number.isFinite(x)).sort((a,b)=>a-b);
 if(!v.length)return {n:0,lo:0,hi:0,at:()=>0};
 if(l.signed){const m=Math.max(Math.abs(v[0]),Math.abs(v.at(-1)))||1;return {n:v.length,lo:-m,hi:m,at:x=>(x+m)/(2*m)}}
 // The top of the scale is the 95th percentile, so one extreme cell cannot flatten the rest. The legend marks it with ≥.
 const lo=['payout','realised','uncertainty'].includes(l.id)?v[0]:0,p95=v[Math.min(v.length-1,Math.ceil(.95*v.length)-1)],hi=p95>lo?p95:v.at(-1);
 return {n:v.length,lo,hi,capped:v.at(-1)>hi,at:x=>hi>lo?(x-lo)/(hi-lo):.5};
}
export {pct};
