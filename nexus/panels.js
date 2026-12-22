// Inspector and dock contents. Each function takes the current view and returns DOM; none of them fetch or keep state.
import {h,s,row,chip,table,showTip,hideTip} from './dom.js';
import {LAYERS,layer,ramp,KIND} from './layers.js';
import {ALGORITHMS,STATUS,SOURCES,STAGES,sourceState} from './registry.js';
import {frame,plot,path,band,dot,SERIES} from './charts.js';
import {aggregate,describe,coverage,stability,gammaDensity,GATE,PRIOR} from './model.js';
import {dispatchZone} from '../lib-dispatch.js';
import {arrivalPosterior,evidenceRequired,countForPrecision} from '../lib-posterior.js';
import {money,signed,pct,fix,int,mins,title,stamp,hhmm,dayLabel,cellName,age} from './format.js';
const OBS='#3987e5',INF='#d95926';
const part=(name,...c)=>h('section',h('h2',name),...c);
const waiting=text=>h('p.empty',text||'Waiting for data.');

export function skillText(v){
 if(!v?.n)return 'No forecast has been scored yet.';
 const m=v.models[0];if(m.se==null||v.n<5||v.reference===0)return v.n+' scored windows. Too few to compare with the base rate.';
 const clear=Math.abs(m.difference)>1.645*m.se;
 return !clear?'Not distinguishable from always predicting the base rate, over '+v.n+' windows.':m.difference<0?'Beats always predicting the base rate, over '+v.n+' windows.':'Worse than always predicting the base rate, over '+v.n+' windows.';
}
const spark=(values,color,w=220,hgt=34)=>{const hi=Math.max(...values),lo=Math.min(...values);return s('svg',{viewBox:'0 0 '+w+' '+hgt,class:'spark','aria-hidden':'true'},path(values.map((v,i)=>[i,v]),i=>2+(w-4)*i/Math.max(1,values.length-1),v=>3+(hgt-6)*(1-(v-lo)/((hi-lo)||1)),{stroke:color,'stroke-width':1.5}))};

export function system(v){
 const {history,live,cells}=v,out=[];
 if(!history&&!live)return [part('No data yet',waiting(v.wait('history')),waiting(v.wait('live')))];
 if(live)out.push(part('Decision model',h('p.lead',title(live.action)),h('p',live.reason),
  row('Captured today',money(live.evidence.todayEarned)+' of '+money(live.evidence.goal,0)),
  live.evidence.forecast.status==='estimated'?row('Shift forecast, 80% range',money(live.evidence.forecast.p10,0)+' to '+money(live.evidence.forecast.p90,0)):row('Shift forecast','Not enough evidence')));
 const best=[...cells.values()].filter(c=>c.model&&c.model.minutes>=GATE.minutes&&c.model.count>=GATE.offers&&c.model.rate!=null).sort((a,b)=>b.model.rate-a.model.rate).slice(0,4);
 out.push(part('Best measured areas',best.length?best.map(c=>h('button.area',{type:'button',onclick:()=>v.select(c.id,true)},h('b',money(c.model.rate,0)+'/hr'),h('span',{class:'zone'},dispatchZone(c.lat,c.lng),h('small',cellName(c.id)+', '+c.model.count+' offers in '+fix(c.model.minutes,0)+' min'))))
  :h('p.empty',live?'No area passes the gate of '+GATE.minutes+' verified minutes and '+GATE.offers+' offers in 7 days.':v.wait('live'))));
 if(history){
  const c=coverage(history),q=history.quality,g=history.gps,last=history.days.at(-1)?.cumulative,week=history.days.at(-8)?.cumulative,half=x=>x?100*(x.hi-x.lo)/(2*x.mean):null,quiet=c.blocks.filter(b=>!b.minutes).map(b=>title(b.block).toLowerCase());
  out.push(part('Known, last 30 days',row('Verified availability',fix(c.minutes/60,1)+' h'),row('Offers inside it',int(c.arrivals)),row('Cells observed',int(c.cells)),row('Cells passing the gate',int(c.gated)),row('Completed orders',int(q.completed))),
   q.unclosed.length?h('section.alert',h('h2','Unfinished orders hide data'),h('p',q.unclosed.length+' accepted '+(q.unclosed.length===1?'order was':'orders were')+' never finished or cancelled. All time after '+stamp(q.unclosed[0].at)+' counts as delivering, so it adds no verified exposure. Close '+(q.unclosed.length===1?'it':'them')+' in the rider view.')):null,
   g?part('Where your GPS readings went',row('Background fixes',int(g.background)),row('From screen captures',int(g.captures)),row('From accept and finish taps',int(g.taps)),row('From map scans',g.scans==null?'Unavailable':int(g.scans)),row('Distinct readings',int(g.distinct)),
     row('Online, not delivering',mins(g.waiting)),row('Of that, verified',mins(g.verified)),row('If captures counted too',mins(g.withCaptures)+', '+int(g.withCapturesOffers)+' offers'),
     g.medianGap!=null?row('Usual gap between fixes',g.medianGap<120?fix(g.medianGap,0)+' s':fix(g.medianGap/60,1)+' min'):null,row('Gaps over 150 s',int(g.longGaps)+' of '+int(g.gaps)),g.offShift?row('Fixes outside a shift',int(g.offShift)):null,g.otherVehicle?row('Skipped, other vehicle',int(g.otherVehicle)):null,
     h('p.note','Waiting time is verified only between two background fixes at most 150 seconds apart. Capture, tap and scan fixes place offers on the map but do not count as waiting time today. Counting them as they are would overstate demand: a capture happens because an offer arrived, so quiet waits would stay invisible.')):null,
   part('Not known',row('Cells below the gate',int(c.cells-c.gated)),row('Offers with no location',int(q.captures-q.offersLocated)),row('Offers outside verified time',int(q.captures-c.arrivals)),
    row('Runs that could not be scored',live?int(live.runs.unscorable)+' of latest logs':'—'),h('p.note',(quiet.length?'No exposure at all in '+quiet.join(', ')+'. ':'')+'Uber’s queue, other couriers and unobserved cells are not visible to any model.')),
   part('Reliability',h('p',history.validation?skillText(history.validation):'Model log unavailable.'),history.validation?.n?[row('Brier score, combined',fix(history.validation.models[0].brier,3)),row('Brier score, base rate',fix(history.validation.reference,3))]:null),
   part('Learning',last?[row('Pooled arrivals',fix(last.mean,2)+' offers/hr'),row('90% interval',fix(last.lo,2)+' to '+fix(last.hi,2)),row('Interval half-width',fix(half(last),0)+'% of mean'),week?row('7 workdays earlier',fix(half(week),0)+'%'):null,
    history.days.length>2?spark(history.days.map(d=>half(d.cumulative)),INF):null,h('p.note','A falling line means arrivals are known more precisely.')]:waiting()));
 }
 return out;
}

function posteriorPlot(c){
 const p=c.posterior,hi=Math.max(p.hi*1.35,3),n=90,xs=Array.from({length:n+1},(_,i)=>hi*i/n);
 return frame({title:'Arrival rate at this cell, offers/hr',legend:[[INF,'Posterior'],['#7d878f','Prior']]},()=>plot({w:300,hgt:112,x:[0,hi],y:[0,1.05],yFormat:()=>'',marks:(X,Y,g)=>[
  s('rect',{x:X(p.lo),width:Math.max(1,X(p.hi)-X(p.lo)),y:g.T,height:g.hgt-g.T-g.B,fill:INF,'fill-opacity':.16}),
  path(xs.map(x=>[x,gammaDensity(x,PRIOR.shape,PRIOR.minutes)]),X,Y,{stroke:'#7d878f','stroke-width':1.5}),path(xs.map(x=>[x,gammaDensity(x,p.shape,p.beta)]),X,Y,{stroke:INF}),
  s('line',{x1:X(p.mean),x2:X(p.mean),y1:g.T,y2:g.hgt-g.B,stroke:'#fff','stroke-width':1})]}));
}
export function inspector(v){
 const {selected,cells,history,live,filter}=v,c=cells.get(selected),head=h('div.head',h('div',h('h1',cellName(selected)),h('small',c?dispatchZone(c.lat,c.lng)+', '+fix(c.lat,4)+' '+fix(c.lng,4):selected)),h('button',{type:'button',onclick:()=>v.select(null),'aria-label':'Close cell'},'Close'));
 if(!c||!(c.observed||c.captures||c.dropoffs||c.model||c.merchants||c.opportunity))return [head,part('Unobserved',h('p','No GPS time, offer or delivery is recorded in this cell'+(v.filtered?' for the current time filter':'')+'. Demand here is unknown, not zero.'))];
 const out=[head,part('Selected layer',h('div.lead',v.layer.value(c)!=null?v.layer.format(v.layer.value(c))+' ':'No value',v.layer.value(c)!=null?h('small',v.layer.unit):null),h('p.note',v.layer.about))];
 out.push(part([chip('observed'),'Observed',h('small',v.filterText)],row('Verified exposure',c.observed?fix(c.minutes,1)+' min':'None'),row('Offers in that time',c.observed?int(c.arrivals):'—'),row('All captures',int(c.captures)),row('Arrival rate',c.perHour!=null?fix(c.perHour,2)+' offers/hr':c.observed?'Under 10 min observed':'—'),
  row('Mean offered payout',money(c.payout)),row('Completed from here',int(c.completed)),row('Mean realised payout',money(c.realised)),row('Drop-offs here',int(c.dropoffs))));
 if(c.posterior){const need=evidenceRequired(c.arrivals,c.minutes,v.target);
  out.push(part([chip('inferred'),'Cell posterior'],posteriorPlot(c),row('Mean',fix(c.posterior.mean,2)+' offers/hr'),row('90% credible interval',fix(c.posterior.lo,2)+' to '+fix(c.posterior.hi,2)),row('Share of evidence from prior',pct(c.posterior.priorShare,0)),
   row('To reach ±'+Math.round(v.target*100)+'%',need.offers?need.offers+' more offers':'Reached'),need.offers?row('At the current mean',fix(need.hours,1)+' h available here'):null));}
 if(c.model){const m=c.model,w=live.evidence.learning.weights,names=['Local','Last 45 min','Same time block'],gate=m.minutes>=GATE.minutes&&m.count>=GATE.offers;
  out.push(part([chip('inferred'),'matrix-3 at cell centre',h('small','7 days, 0.5 mi')],row('Evidence in radius',m.count+' offers, '+fix(m.minutes,0)+' min'),row('Decision gate',gate?'Passed':'Not passed'),row('Arrivals',fix(m.lambda,2)+' offers/hr'),row('Expected wait',fix(m.wait,1)+' min'),row('Expected earnings',m.rate!=null?money(m.rate)+'/hr':'No local offers'),row('Offer within 5 min',pct(m.p5)),
   table(['Member','P(5 min)','Weight'],m.models.map((p,i)=>[names[i],pct(p),pct(w[i],0)]))));}
 if(c.residual||c.candidate||c.opportunity||c.merchants)out.push(part('Other evidence',c.residual?row('Forecast error',signed(c.residual.mean,3)+' over '+c.residual.n+' windows'):null,c.candidate?row('Move gain',c.candidate.advantage==null?'Current position below gate':money(c.candidate.advantage)+' after '+c.candidate.travel+' min'):null,
  c.opportunity?row('Rider map score',c.opportunity.score+' of 100, '+title(c.opportunity.block).toLowerCase()):null,c.merchants?row([chip('external'),' Catalogued venues'],int(c.merchants)):null));
 if(history){
  out.push(part('By time block, 30 days',table(['Block','Min','Offers','Per hr'],history.blocks.map(block=>{const x=describe(aggregate(history,{block}).get(selected));return [title(block),x.observed?fix(x.minutes,0):'—',x.observed?x.arrivals:'—',x.perHour!=null?fix(x.perHour,1):'—']}))));
  const i=history.cells.indexOf(selected),flows=history.flows.filter(f=>f[0]===i||f[1]===i).slice(0,6);
  if(flows.length)out.push(part('Deliveries through this cell',flows.map(f=>h('button.area',{type:'button',onclick:()=>v.select(history.cells[f[0]===i?f[1]:f[0]],true)},h('b',f[2]+'×'),h('span',(f[0]===i?'To ':'From ')+cellName(history.cells[f[0]===i?f[1]:f[0]])),h('small',money(f[3]/f[2])+' mean')))));
 }
 return out;
}

export function algorithmPane(v){
 const a=ALGORITHMS.find(x=>x.id===v.algorithm)||ALGORITHMS[0],r=a.read(v),W=1000,H=300,cols=[75,262,470,690,910],pos=new Map(),bw=158;
 SOURCES.forEach((x,i)=>pos.set(x.id,[cols[0],24+i*50]));
 STAGES.forEach((_,k)=>{const g=ALGORITHMS.filter(x=>x.stage===k);g.forEach((x,i)=>pos.set(x.id,[cols[k+1],k===0?150:H/2-(g.length-1)*33+i*66+(k===3?0:0)]))});
 const up=new Set([a.id]),down=new Set([a.id]);let grew=true;
 while(grew){grew=false;for(const x of ALGORITHMS)for(const f of x.from){if(up.has(x.id)&&!up.has(f)){up.add(f);grew=true}if(down.has(f)&&!down.has(x.id)){down.add(x.id);grew=true}}}
 const lit=(f,x)=>up.has(f)&&up.has(x)||down.has(f)&&down.has(x);
 const box=(id,name,sub,on,click)=>{const [x,y]=pos.get(id),w=id in {gps:1,offers:1,events:1,shifts:1,orders:1,outcomes:1}?112:bw;return s('g',{class:'node'+(id===a.id?' sel':on?' lit':''),tabindex:click?0:null,role:click?'button':null,onclick:click,onkeydown:e=>{if(click&&(e.key==='Enter'||e.key===' ')){e.preventDefault();click()}}},s('rect',{x:x-w/2,y:y-15,width:w,height:30}),s('text',{x,y:y-2,'text-anchor':'middle'},name),s('text',{x,y:y+10,'text-anchor':'middle',class:'sub'},sub))};
 const edges=ALGORITHMS.flatMap(x=>x.from.map(f=>{const [x0,y0]=pos.get(f),[x1,y1]=pos.get(x.id),sw=pos.get(f)[0]===cols[0]?56:bw/2,same=x0===x1;
  return s('path',{class:'edge'+(lit(f,x.id)?' lit':''),d:same?'M'+(x0+bw/2)+' '+y0+'C'+(x0+bw/2+18)+' '+y0+' '+(x1+bw/2+18)+' '+y1+' '+(x1+bw/2)+' '+y1:'M'+(x0+sw)+' '+y0+'C'+((x0+sw+x1-bw/2)/2)+' '+y0+' '+((x0+sw+x1-bw/2)/2)+' '+y1+' '+(x1-bw/2)+' '+y1})})).sort((p,q)=>p.classList.contains('lit')-q.classList.contains('lit'));
 const graph=s('svg',{viewBox:'0 0 '+W+' '+(H+16),class:'graph'},['Observations',...STAGES].map((t,i)=>s('text',{x:cols[i],y:H+12,'text-anchor':'middle',class:'stage'},t)),edges,
  SOURCES.map(x=>{const [n,at]=sourceState(x.id,v);return box(x.id,x.name,n!=null?n+' in 30 d':at?'since '+stamp(at):'recorded',up.has(x.id))}),ALGORITHMS.map(x=>box(x.id,x.name,STATUS[x.read(v).status]||'Waiting for data',up.has(x.id)||down.has(x.id),()=>v.pickAlgorithm(x.id))));
 return h('div.split.algo',h('div.graphbox',graph),h('div.detail',h('h2',a.name,h('small.st.'+r.status,STATUS[r.status]||'Waiting for data')),h('p',a.purpose),h('pre',a.formula),
  h('div.cols',h('div',h('h3','Inputs now'),r.inputs.length?r.inputs.map(x=>row(...x)):waiting('No live input.'),h('h3','Parameters'),r.params.length?r.params.map(x=>row(...x)):waiting('None.')),
   h('div',h('h3','Latest output'),r.outputs.length?r.outputs.map(x=>row(...x)):waiting('No output.'),h('h3','Execution'),row('Sample',r.n),row('Uncertainty',r.uncertainty,'long'),row('Computed',r.at?stamp(r.at):'Not recorded'),row('Compute time',r.ms!=null?fix(r.ms,1)+' ms':'Not instrumented'),row('Validation',r.validation,'long'),row('Source',a.file,'long')))));
}

export function maturityPane(v){
 const {history,live,target}=v;if(!history)return h('div.stack',waiting(v.wait('history')));
 const c=coverage(history),q=history.quality,last=history.days.at(-1)?.cumulative||{arrivals:0,minutes:0},pooled=arrivalPosterior(last.arrivals,last.minutes),need=evidenceRequired(last.arrivals,last.minutes,target),val=history.validation,st=stability(history.days),T=Math.round(target*100);
 const p=val?.n?val.base:null,binom=p!=null?Math.ceil(1.645**2*Math.max(.05,p*(1-p))/.05**2):null,m=val?.models?.[0],sd=m?.se!=null?m.se*Math.sqrt(val.n):null,detect=sd&&m.difference<0?Math.ceil((1.645*sd/m.difference)**2):null;
 const f=live?.evidence.forecast,done=history.forecasts.filter(x=>x.completeHorizon),inside=done.filter(x=>x.realised>=x.p10&&x.realised<=x.p90).length;
 const stages=[
  ['Data collection',c.minutes?'Active':'Not started',fix(c.minutes/60,1)+' verified h, '+int(c.arrivals)+' offers in it, '+int(c.cells)+' cells','No fixed end','Location on '+pct(q.captures?q.offersLocated/q.captures:null,0)+' of offers; '+int(q.captures-c.arrivals)+' offers fall outside verified time'],
  ['Statistical estimation',need.offers?'Below target':'Target reached','Pooled arrivals '+fix(pooled.mean,2)+' offers/hr, ±'+fix(100*pooled.relativeHalfWidth,0)+'%','±'+T+'% needs '+need.need+' offers',need.offers?need.offers+' offers, about '+fix(need.hours,1)+' h':'None for the pooled rate'],
  ['Calibration',!val?'Log unavailable':!val.n?'Not started':val.n>=binom?'Target reached':'Below target',val?int(val.n)+' independent windows from '+int(q.scoredRuns)+' scored runs':'—',binom?binom+' windows give hit rate ±5 points':'Needs a first scored window',binom?Math.max(0,binom-val.n)+' windows':'—'],
  ['Model training','Does not apply','No model here is fitted by training. Ensemble weights follow a closed formula.','—','—'],
  ['Validation: arrivals',!val?'Log unavailable':!val.n?'Not started':m.se!=null&&val.n>=5&&Math.abs(m.difference)>1.645*m.se?m.difference<0?'Better than base rate':'Worse than base rate':'Inconclusive',val?.n?'Brier '+fix(m.brier,3)+' against '+fix(val.reference,3)+' for the base rate':'—','90% interval of the difference excludes 0',detect!=null?Math.max(0,detect-val.n)+' windows, if the current difference holds':val?.n?'No advantage to confirm yet':'—'],
  ['Validation: earnings',done.length?'Measured':'Not started',done.length?inside+' of '+done.length+' full shifts ended inside the 80% range':(f?.samples||0)+' completed orders available','80% of full shifts inside the range','More full shifts; '+(history.forecasts.length-done.length)+' ended early and do not count']];
 const cells=[...v.allCells.values()].filter(x=>x.observed).sort((a,b)=>b.minutes-a.minutes);
 const pts=history.days.map((d,i)=>[i,d.cumulative]),hi=Math.max(...pts.map(x=>x[1].hi).slice(2),...pts.slice(-1).map(x=>x[1].hi),1),tick=pts.filter((_,i)=>i%Math.ceil(pts.length/5)===0).map(x=>x[0]);
 return h('div.stack',h('div.bar',h('span','Precision target for arrival rates'),[.2,.3,.5].map(t=>h('button',{type:'button','aria-pressed':String(t===target),onclick:()=>v.setTarget(t)},'±'+t*100+'%')),h('small','90% credible interval, relative half-width')),
  table(['Process','State','Evidence so far','Gate','Still needed'],stages),
  h('div.charts',frame({title:'Pooled arrival rate after each workday, offers/hr',legend:[[INF,'Posterior mean'],[INF,'90% interval','area']],note:'Recomputed from stored observations with the current formula.'},()=>plot({x:[0,Math.max(1,pts.length-1)],y:[0,hi*1.05],xTicks:tick,xFormat:i=>dayLabel(history.days[i].day),yFormat:x=>fix(x,1),marks:(X,Y)=>[band(pts.map(([i,x])=>[i,Math.min(x.lo,hi*1.05),Math.min(x.hi,hi*1.05)]),X,Y,INF),path(pts.map(([i,x])=>[i,x.mean]),X,Y,{stroke:INF})],hover:pts.map(([i,x])=>({x:i,text:[dayLabel(history.days[i].day),fix(x.mean,2)+' ('+fix(x.lo,2)+' to '+fix(x.hi,2)+')',x.arrivals+' offers, '+fix(x.minutes/60,1)+' h']}))})),
   frame({title:'Cells observed, cumulative'},()=>plot({x:[0,Math.max(1,pts.length-1)],y:[0,Math.max(4,c.cells*1.1)],xTicks:tick,xFormat:i=>dayLabel(history.days[i].day),yFormat:x=>fix(x,0),marks:(X,Y)=>path(pts.map(([i,x])=>[i,x.cells]),X,Y,{stroke:OBS}),hover:pts.map(([i,x])=>({x:i,text:[dayLabel(history.days[i].day),x.cells+' cells']}))})),
   h('figure.chart',h('figcaption','Coverage and stability'),table(['Block','Hours','Offers','Cells','Pass gate'],c.blocks.map(b=>[title(b.block),b.minutes?fix(b.minutes/60,1):'None',b.minutes?b.arrivals:'—',b.cells||'—',b.gated])),h('p.note',st?'Second half of exposure against first half: arrival rate ×'+fix(st.ratio,2)+', 90% interval '+fix(st.lo,2)+' to '+fix(st.hi,2)+'. '+(st.lo<=1&&st.hi>=1?'Consistent with a stable rate.':'The rate has shifted.'):'Stability needs offers in both halves of exposure.'),h('p.note','With 10-day decay, '+int(q.captures)+' offers carry the weight of '+fix(q.effectiveOffers,0)+'.'))),
  h('h3','Evidence needed per cell'),table(['Cell','Verified min','Offers','Mean/hr','Half-width','More offers for ±'+T+'%','Hours at current mean'],cells.slice(0,40).map(x=>{const e=evidenceRequired(x.arrivals,x.minutes,target);return [cellName(x.id),fix(x.minutes,0),x.arrivals,fix(x.posterior.mean,2),'±'+fix(100*x.posterior.relativeHalfWidth,0)+'%',e.offers||'Reached',e.offers?fix(e.hours,1):'—']}),{onrow:i=>v.select(cells[i].id,true)}),
  h('p.note','Assumptions: arrivals in a cell are Poisson with a constant rate; the prior is 1 offer in 60 minutes; target needs '+countForPrecision(target)+' offers in total because relative width depends only on the count. Real demand varies by hour and day, so treat these as minimums. Calibration targets assume independent windows.'));
}

export function forecastPane(v){
 const {history,live}=v,out=[],f=live?.evidence.forecast;
 out.push(frame({title:'Simulated earnings at planned stop, runs per bin',empty:!live?v.wait('live'):f.status!=='estimated'?'Not enough evidence: '+(f.samples||0)+' of 5 completed orders and '+fix(f.verifiedMinutes||0,0)+' of 60 verified minutes.':null,note:f?.status==='estimated'?pct(f.probabilityOfTarget,0)+' of runs reach '+money(f.target,0)+'. Assumes work continues for '+mins(f.minutes)+'.':null},()=>{const g=f.histogram,top=Math.max(...g.bins),hi=g.lo+g.width*g.bins.length,x0=Math.min(g.lo,f.target),x1=Math.max(hi,f.target);
  return plot({x:[x0,x1],y:[0,top*1.12],xFormat:x=>money(x,0),yFormat:x=>fix(x,0),marks:(X,Y,b)=>[g.bins.map((n,i)=>n?s('rect',{x:X(g.lo+i*g.width)+.7,width:Math.max(1,X(g.lo+g.width)-X(g.lo)-1.4),y:Y(n),height:Y(0)-Y(n),fill:INF,'fill-opacity':g.lo+(i+.5)*g.width<f.p10||g.lo+(i+.5)*g.width>f.p90?.45:1,onmousemove:e=>showTip(e.clientX,e.clientY,h('div',money(g.lo+i*g.width,0)+' to '+money(g.lo+(i+1)*g.width,0)),h('div',n+' runs')),onmouseleave:hideTip}):null),
   s('line',{x1:X(f.median),x2:X(f.median),y1:b.T,y2:Y(0),stroke:'#fff'}),s('text',{x:X(f.median)+4,y:b.T+8,class:'strong'},'median '+money(f.median,0)),s('line',{x1:X(f.target),x2:X(f.target),y1:b.T,y2:Y(0),stroke:'#fbb315','stroke-dasharray':'3 3'}),s('text',{x:X(f.target)+(X(f.target)>b.w-70?-4:4),y:b.T+20,'text-anchor':X(f.target)>b.w-70?'end':'start',class:'strong'},'goal')]})}));
 if(!history)return h('div.charts',out,h('figure.chart',waiting(v.wait('history'))));
 const tr=history.track,val=history.validation;
 out.push(frame({title:'Today: forecast at each model run, $',legend:[[INF,'Median'],[INF,'80% range','area'],[OBS,'Captured so far']],empty:!tr?'Model log unavailable.':tr.length<2?'No forecasts issued yet this workday.':null},()=>{const hi=Math.max(...tr.map(x=>x[3]))*1.06;return plot({x:[tr[0][0],tr.at(-1)[0]],y:[0,hi],xFormat:hhmm,yFormat:x=>money(x,0),xTicks:[0,.33,.66,1].map(k=>tr[0][0]+k*(tr.at(-1)[0]-tr[0][0])),marks:(X,Y)=>[band(tr.map(x=>[x[0],x[1],x[3]]),X,Y,INF),path(tr.map(x=>[x[0],x[2]]),X,Y,{stroke:INF}),path(tr.filter(x=>x[4]!=null).map(x=>[x[0],x[4]]),X,Y,{stroke:OBS})],hover:tr.map(x=>({x:x[0],text:[hhmm(x[0]),'median '+money(x[2],0)+' ('+money(x[1],0)+' to '+money(x[3],0)+')','captured '+money(x[4])]}))})}));
 const fc=history.forecasts;
 out.push(frame({title:'First forecast of the day against captured earnings, $',legend:[[INF,'80% range','area'],[OBS,'Captured'],['#7d878f','Captured, stopped early']],empty:fc.length?null:'No finished workday has a logged forecast.',note:'A shift that ends before the planned stop cannot test the forecast.'},()=>{const hi=Math.max(...fc.map(x=>Math.max(x.p90,x.realised)))*1.08;return plot({x:[-.6,fc.length-.4],y:[0,hi],xTicks:fc.map((_,i)=>i).filter(i=>i%Math.ceil(fc.length/6)===0),xFormat:i=>dayLabel(fc[i].day),yFormat:x=>money(x,0),marks:(X,Y)=>fc.map((x,i)=>[s('line',{x1:X(i),x2:X(i),y1:Y(x.p10),y2:Y(x.p90),stroke:INF,'stroke-width':6,'stroke-opacity':.55}),s('line',{x1:X(i)-6,x2:X(i)+6,y1:Y(x.median),y2:Y(x.median),stroke:INF,'stroke-width':2}),dot(X(i),Y(x.realised),x.completeHorizon?OBS:'#7d878f',[dayLabel(x.day),'captured '+money(x.realised),'forecast '+money(x.p10,0)+' to '+money(x.p90,0),x.completeHorizon?'Worked to planned stop':'Stopped early'])])})}));
 out.push(frame({title:'Offer within 5 min: predicted against observed',legend:[[OBS,'Observed, 90% interval'],['#7d878f','Perfect calibration']],empty:!val?'Model log unavailable.':val.n?null:'No scored windows yet.',note:val?.n?val.n+' windows. Base rate '+pct(val.base,0)+'.':null},()=>plot({x:[0,1],y:[0,1],xFormat:x=>fix(100*x,0)+'%',yFormat:x=>fix(100*x,0)+'%',marks:(X,Y)=>[path([[0,0],[1,1]],X,Y,{stroke:'#7d878f','stroke-width':1,'stroke-dasharray':'4 3'}),val.bins.filter(b=>b.n).map(b=>[s('line',{x1:X(b.predicted),x2:X(b.predicted),y1:Y(b.interval.lo),y2:Y(b.interval.hi),stroke:OBS,'stroke-width':1.5}),dot(X(b.predicted),Y(b.observed),OBS,['predicted '+pct(b.predicted,0),'observed '+pct(b.observed,0),b.n+' windows'],5)])]})));
 out.push(h('figure.chart',h('figcaption','Competing arrival models on identical windows'),val?.n?[table(['Model','Brier','Skill','Difference from base rate'],[...val.models.map(m=>[m.name,fix(m.brier,4),m.skill!=null?pct(m.skill,1):'—',m.se!=null?signed(m.difference,4)+' ± '+fix(1.645*m.se,4):'—']),['Base rate, in-sample',fix(val.reference,4),'0','—']]),h('p.note','Lower Brier is better. '+skillText(val)+' The base rate is computed from the same windows, which slightly favours it.')]:h('p.empty',val?'No scored windows yet.':'Model log unavailable.')));
 const sd=history.days.map((d,i)=>({...d,i})).filter(d=>d.scored);
 out.push(frame({title:'Windows with an offer, by workday',legend:[[INF,'Predicted'],[OBS,'Observed']],empty:sd.length?null:'No scored windows yet.'},()=>{const hi=Math.max(1,...sd.map(d=>Math.max(d.expected,d.hits)))*1.12;return plot({x:[-.6,sd.length-.4],y:[0,hi],xTicks:sd.map((_,i)=>i).filter(i=>i%Math.ceil(sd.length/6)===0),xFormat:i=>dayLabel(sd[i].day),yFormat:x=>fix(x,hi<4?1:0),marks:(X,Y)=>{const w=Math.min(16,(X(1)-X(0))*.36);return sd.map((d,i)=>[[d.expected,INF,-w],[d.hits,OBS,1]].map(([n,c,o])=>s('rect',{x:X(i)+o,width:w-1,y:Y(n),height:Y(0)-Y(n),fill:c,onmousemove:e=>showTip(e.clientX,e.clientY,h('div',dayLabel(d.day)),h('div',fix(d.expected,1)+' predicted, '+d.hits+' observed'),h('div',d.scored+' windows')),onmouseleave:hideTip})))}})}));
 const o=history.orders;
 out.push(frame({title:'Order $/hr: quoted against realised',legend:[[OBS,'Single delivery'],[SERIES[3],'Overlapped another']],empty:o.length?null:'No completed order has both start and finish times.',note:'Below the line: slower or lower-paid than Uber quoted. Overlapped orders understate combined $/hr.'},()=>{const hi=Math.min(150,Math.max(...o.map(x=>Math.max(x.quoted,x.realised))))*1.05;return plot({x:[0,hi],y:[0,hi],xFormat:x=>money(x,0),yFormat:x=>money(x,0),marks:(X,Y)=>[path([[0,0],[hi,hi]],X,Y,{stroke:'#7d878f','stroke-width':1,'stroke-dasharray':'4 3'}),o.map(x=>dot(X(Math.min(hi,x.quoted)),Y(Math.min(hi,x.realised)),x.stacked?SERIES[3]:OBS,[x.merchant||'Unknown merchant',stamp(x.at),money(x.quoted)+'/hr quoted, '+money(x.realised)+'/hr realised',x.eta+' min quoted, '+fix(x.actual,0)+' min taken']))]})}));
 const dd=history.days.map((d,i)=>({...d,rate:d.online>=30?60*d.paid/d.online:null})).filter(d=>d.rate!=null);
 out.push(frame({title:'Captured earnings per online hour, by workday',empty:dd.length?null:'No workday has 30 online minutes.',note:'Days with under 30 online minutes are left out.'},()=>{const hi=Math.max(...dd.map(d=>d.rate),5)*1.1;return plot({x:[-.6,dd.length-.4],y:[0,hi],xTicks:dd.map((_,i)=>i).filter(i=>i%Math.ceil(dd.length/6)===0),xFormat:i=>dayLabel(dd[i].day),yFormat:x=>money(x,0),marks:(X,Y)=>{const w=Math.min(18,(X(1)-X(0))*.7);return dd.map((d,i)=>s('rect',{x:X(i)-w/2,width:w,y:Y(d.rate),height:Y(0)-Y(d.rate),fill:OBS,onmousemove:e=>showTip(e.clientX,e.clientY,h('div',dayLabel(d.day)),h('div',money(d.rate)+'/hr online'),h('div',money(d.paid)+' in '+fix(d.online/60,1)+' h')),onmouseleave:hideTip}))}})}));
 return h('div.charts',out);
}

export function decisionPane(v){
 const {history,live,stats}=v,adv=stats?.radarAdvantage,d=live?.decisions||[],taken=d.filter(x=>x.actual&&x.paid!=null),skipped=d.filter(x=>x.state==='rejected'),agree=d.filter(x=>['TAKE','SKIP'].includes(x.action)&&['accepted','arrived','picked_up','delivered','completed','rejected'].includes(x.state)),same=agree.filter(x=>(x.action==='TAKE')===(x.state!=='rejected'));
 return h('div.stack',h('div.charts',
  h('figure.chart',h('figcaption','Repositioning advice, 30 days'),table(['Action','Runs','Scored','Offer in 5 min'],(history?.actions||[]).map(a=>[title(a.action),int(a.runs),a.scored||'—',a.scored?pct(a.hits/a.scored,0):'—']),{empty:history&&!history.weights?'Model log unavailable.':'No model runs recorded.'}),h('p.note','Descriptive. Actions are chosen in different conditions, so hit rates do not show that an action caused an offer.')),
  h('figure.chart',h('figcaption','Offer advice, last '+d.length+' decisions'),row('Rider followed TAKE or SKIP',agree.length?same.length+' of '+agree.length:'—'),row('Finished with timing',int(taken.length)),row('Realised on those',taken.length?money(60*taken.reduce((a,x)=>a+x.paid,0)/taken.reduce((a,x)=>a+x.actual,0))+'/hr':'—'),row('Skipped offers',int(skipped.length)),row('A later offer came within the trip time',skipped.length?skipped.filter(x=>x.nextOffer!=null).length+' of '+skipped.length:'—')),
  h('figure.chart',h('figcaption','Opportunity cost of skips, 30 days'),adv?[row('Skips evaluated',int(adv.evaluated)),row('Excluded as unreliable',int(adv.excluded)),row('Earned instead, minus skipped pay',money(adv.estimatedValue)),row('Skips that paid off',adv.wins+' of '+adv.evaluated),h('p.note','Completed replacement pay inside the skipped trip’s quoted time. Assumes the skipped trip would have paid its quote.')]:waiting(v.wait('stats')))),
  h('h3','Offer decisions'),table(['Time','Advice','Offer','Quoted','Result','Paid','Actual time','Next offer','Reason'],d.map(x=>[stamp(x.at),title(x.action),money(x.payout),x.eta!=null?x.eta+' min':'—',title(x.state),money(x.paid),x.actual!=null?fix(x.actual,0)+' min':'—',money(x.nextOffer),x.reason])),
  h('p.note','Next offer: the first offer captured during a skipped trip’s quoted time. It does not show what the rider would have earned.'));
}

export function telemetryPane(v){
 const {client,resources,live,history,pulse}=v,q=history?.quality;
 return h('div.stack',table(['Source','State','Age','Round trip','Database read','Size','Failures in a row'],Object.entries(resources).map(([k,r])=>{const x=client.state[k],l=client.log.filter(e=>e.name===k&&!e.error).at(-1),d={pulse:pulse?.databaseMs,live:live?.loadMs,history:history?.loadMs}[k];return [r.label,x.busy?'Requesting':x.error?x.error:title(client.freshness(k)),x.at?age(x.at):'—',x.ms!=null?fix(x.ms,0)+' ms':'—',d!=null?fix(d,0)+' ms':'—',l?.bytes!=null?fix(l.bytes/1024,1)+' KB':'—',x.failures]})),
  h('div.charts',h('figure.chart',h('figcaption','Model execution'),row('Latest logged run',live?.runs.latest?stamp(live.runs.latest.at)+', '+live.runs.latest.source:'None in 7 days'),row('Runs in the last hour',live?int(live.runs.lastHour)+(live.shift?' of 60 expected':''):'—'),row('Windows waiting for an outcome',live?int(live.runs.pending):'—'),row('Windows that could not be scored',live?int(live.runs.unscorable)+' in latest logs':'—'),row('Unavailable sources',history?history.failures.join(', ')||'None':'—'),row('Reads that hit a row limit',history?history.truncated.join(', ')||'None':'—')),
   h('figure.chart',h('figcaption','Server compute time, ms'),[...Object.entries(live?.timings||{}).map(([k,x])=>row('Live: '+k.replace(/[A-Z]/g,c=>' '+c.toLowerCase()),fix(x,1))),...Object.entries(history?.timings||{}).map(([k,x])=>row('History: '+k,fix(x,1)))]),
   h('figure.chart',h('figcaption','Data quality, 30 days'),q?[row('Offers with location',q.offersLocated+' of '+q.captures),row('Completions with location',q.dropoffsLocated+' of '+q.completed),row('Model runs with a probability',q.modelRuns==null?'—':int(q.runsWithProbability)+' of '+int(q.modelRuns)),row('GPS fixes',int(q.pings)),row('Orders never closed',int(q.unclosed.length))]:waiting(),h('p.note','Not recorded anywhere yet: GPS accuracy, compute time of scheduled model runs, and pickup arrival times.'))),
  h('h3','Recent requests'),table(['Time','Source','Duration','Size','Result'],client.log.slice(-20).reverse().map(e=>[hhmm(e.at),resources[e.name].label,fix(e.ms,0)+' ms',e.bytes!=null?fix(e.bytes/1024,1)+' KB':'—',e.error||'OK'])));
}
export {LAYERS,layer,ramp,KIND};
