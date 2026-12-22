// The learning system. Every number comes from the stored model or from the database; nothing here is animated or assumed.
import {h,s,row,table,showTip,hideTip} from './dom.js';
import {frame,plot,path,dot} from './charts.js';
import {decode,forward,CONTEXT,TASKS} from '../lib-net.js';
import {fix,int,pct,signed,stamp,title,cellName} from './format.js';
const TRAIN='#3987e5',CHECK='#d95926',NET='#d95926',BASE='#3987e5',GREY='#7d878f';
const TASK={arrival:'Offer arrivals',offer:'Next payout',duration:'Delivery time'};
const NAMES={east:'East–west',north:'North–south',placed:'Has a location',hourSin:'Hour (sin)',hourCos:'Hour (cos)',daySin:'Weekday (sin)',dayCos:'Weekday (cos)',minutesIdle:'Minutes waiting',pooledRate:'Overall rate',localRate:'Local rate',localHours:'Local hours seen',blockRate:'Rate this time block',recentOffers:'Offers, last 45 min',recentHours:'Idle hours, last 45 min',
 payoutHistory:'Average payout',localPayout:'Local payout',blockPayout:'Payout this time block',quotedMinutes:'Quoted minutes',miles:'Miles',stack:'Orders in stack',shop:'Shop and pay',payout:'Payout',paceHistory:'Your pace',merchantPace:'Pace at merchant',merchantSeen:'Visits to merchant'};
const NEED={arrival_events:'Offers that ended a wait',offers:'Offers with pay and time',deliveries:'Deliveries with a usable time',workdays:'Workdays'};
const fig=(name,...c)=>h('figure.chart',h('figcaption',name),...c);
const cap=(v,m)=>Math.max(-1,Math.min(1,v/m));
const tone=t=>t>=0?'rgba(238,141,88,'+Math.abs(t).toFixed(3)+')':'rgba(106,171,241,'+Math.abs(t).toFixed(3)+')';

function diagram(v,n,a){
 const {task,member}=v,m=a.members[member],layers=decode(a.arch,m.weights),enc=layers.filter(l=>l.part==='encoder'&&l.name===(a.arch.shared?'shared':task)),head=layers.filter(l=>l.part==='head'&&l.name===task),features=n.features[task];
 // Activations exist only for a real input: the selected cell, or the busiest one, at the moment the server computed it.
 const cell=task==='arrival'?n.cells.find(c=>c.id===v.selected)||n.cells.slice().sort((x,y)=>y.x[10]-x.x[10])[0]:null,trace=[];
 if(cell)forward(layers,a.arch,task,cell.z,trace);
 const W=720,H=Math.max(290,features.length*21+34),X=[168,310,430,560,672],col=(k,x)=>Array.from({length:k},(_,i)=>[x,18+(H-34)*(i+.5)/k]);
 const context=features.slice(0,CONTEXT),extra=features.slice(CONTEXT),all=col(features.length,X[0]),input=all.slice(0,CONTEXT),late=all.slice(CONTEXT),e1=col(enc[0].outputs,X[1]),e2=col(enc[1].outputs,X[2]),h1=col(head[0].outputs,X[3]),out=col(1,X[4]);
 const lines=[],wire=(l,from,to)=>{const top=Math.max(...l.w.map(Math.abs));for(let j=0;j<l.outputs;j++)for(let i=0;i<l.inputs;i++){const w=l.w[j*l.inputs+i],t=cap(w,top);lines.push([Math.abs(t),s('line',{x1:from[i][0],y1:from[i][1],x2:to[j][0],y2:to[j][1],stroke:tone(t>=0?Math.max(.05,t):Math.min(-.05,t)),'stroke-width':.4+1.6*Math.abs(t)})])}};
 wire(enc[0],input,e1);wire(enc[1],e1,e2);wire(head[0],[...e2,...late],h1);wire(head[1],h1,out);
 const node=([x,y],value,label,r=6)=>s('circle',{cx:x,cy:y,r,fill:value==null?'#171c20':'#171c20',stroke:'#7d878f',onmousemove:e=>showTip(e.clientX,e.clientY,h('div',label),h('div',value==null?'No activation: no input chosen':'activation '+fix(value,3))),onmouseleave:hideTip});
 const lit=([x,y],value,m2=1)=>value==null?null:s('circle',{cx:x,cy:y,r:5.4,fill:tone(cap(value,m2)),'pointer-events':'none'});
 const vals=k=>trace[k]?.values,draw=(pts,values,name,m2)=>pts.map((p,i)=>[node(p,values?.[i],name(i)),lit(p,values?.[i],m2)]);
 const svg=s('svg',{viewBox:'0 0 '+W+' '+H,class:'net',role:'img','aria-label':'Network weights'},lines.sort((p,q)=>p[0]-q[0]).map(x=>x[1]),
  draw(all,cell?.z,i=>(NAMES[features[i]]||features[i])+(cell?', value '+fix(cell.x[i],2):''),2.5),draw(e1,vals(0),i=>'Shared layer 1, unit '+(i+1)),draw(e2,vals(1),i=>'Shared layer 2, unit '+(i+1)),draw(h1,vals(2),i=>TASK[task]+' layer, unit '+(i+1)),draw(out,vals(3),()=>'Correction to the baseline'),
  all.map(([x,y],i)=>s('text',{x:x-11,y:y+3.5,'text-anchor':'end'},NAMES[features[i]]||features[i])),
  [['Inputs',0],['Shared '+a.arch.encoder[0],1],['Shared '+a.arch.encoder[1],2],[(a.arch.shared?'Task ':'Own ')+a.arch.head,3],['Output',4]].map(([t,i])=>s('text',{x:X[i],y:10,'text-anchor':'middle',class:'strong'},t)));
 const factor=vals(3)?Math.exp(vals(3)[0]):null;
 return h('figure.chart.wide',h('figcaption','The network, with its stored weights'),h('div.bar',TASKS.map(k=>h('button',{type:'button','aria-pressed':String(k===task),onclick:()=>v.setNet({task:k})},TASK[k])),h('span','Copy'),a.members.map((_,i)=>h('button',{type:'button','aria-pressed':String(i===member),onclick:()=>v.setNet({member:i})},String(i+1)))),
  h('div.netbox',svg),h('p.note','Orange adds, blue subtracts; thicker means a larger weight. '+(cell?'Unit colours are the live activations for cell '+cellName(cell.id)+' at '+stamp(n.asOf)+'. This copy multiplies the baseline rate by '+fix(factor,2)+'.':'Unit colours need a live input, which only offer arrivals has here.')+(task==='arrival'?' Tap a cell on the map to change it.':'')));
}
function losses(a,member){
 const m=a.members[member],L=m.loss,lo=Math.min(...L.flat()),hi=Math.max(...L.flat()),o=a.optimiser;
 return frame({title:'Training loss by epoch, copy '+(member+1),legend:[[TRAIN,'Training days'],[CHECK,'Later days it did not train on']],note:'Stopped after '+L.length+' of up to '+o.epochs+' epochs and kept epoch '+m.best+', where the later days scored best. The gap after it is memorising. Learning rate '+o.lr+', eased down each epoch.'+(hi>1.5?' The line is cut at 1.5.':'')+' Recorded '+stamp(a.created)+'; nothing is training now.'},
  ()=>plot({x:[0,L.length-1],y:[lo,Math.min(hi,1.5)],xFormat:x=>fix(x,0),yFormat:x=>fix(x,1),marks:(X,Y,g)=>[s('line',{x1:X(m.best),x2:X(m.best),y1:g.T,y2:g.hgt-g.B,stroke:'#fff','stroke-dasharray':'3 3'}),path(L.map((x,i)=>[i,Math.min(1.5,x[0])]),X,Y,{stroke:TRAIN}),path(L.map((x,i)=>[i,Math.min(1.5,x[1])]),X,Y,{stroke:CHECK})],hover:L.map((x,i)=>({x:i,text:['epoch '+i,'training '+fix(x[0],3),'later days '+fix(x[1],3)]}))}));
}
const verdict=([mean,lo,hi])=>hi<0?'Better':lo>0?'Worse':'No clear difference';
function accuracy(a,k){
 const r=a.report[k];if(!r.n)return fig(TASK[k],h('p.empty','Not enough data to test.'));
 const rows=Object.entries(r.models).sort((x,y)=>x[1].nll-y[1].nll);
 return fig(TASK[k]+': '+r.n+(k==='arrival'?' five-minute waits, ':' unseen cases, ')+r.workdays+' workdays',table(k==='arrival'?['Model','Error','Brier','Against live']:['Model','Error',k==='offer'?'Avg miss $':'Avg miss min','80% range holds','Against live'],
  rows.map(([name,m])=>[name===r.existing?h('strong',name+' (live)'):name==='Neural network'?h('strong',name):name,fix(m.nll,3),...(k==='arrival'?[fix(m.brier,4)]:[fix(m.mae,2),pct(m.coverage80,0)]),name===r.existing?'—':verdict(m.diff)+', '+signed(m.diff[0],3)+' ['+signed(m.diff[1],3)+', '+signed(m.diff[2],3)+']'])),
  h('p.note','Lower error is better. Each workday was predicted using only earlier days. Brackets are a 90% interval from resampling workdays.'+(k==='offer'?' This score rewards the typical payout; the live method estimates the mean, which earnings need, so it scores lower here.':'')));
}
function curve(a,k){
 const c=a.curves[k],p=c.points;if(!p?.length)return null;const y=p.flatMap(x=>[x[2],x[3]]),pad=(Math.max(...y)-Math.min(...y))*.15||.01;
 return frame({title:TASK[k]+': error as data grew',legend:[[NET,'Network'],[BASE,'Live method']],note:c.conclusion+(c.per_doubling?' Change per doubling '+signed(c.per_doubling[0],3)+' ['+signed(c.per_doubling[1],3)+', '+signed(c.per_doubling[2],3)+']':'')+', tested on the same '+c.test[0]+' cases from '+c.test[1]+' workdays.'},
  ()=>plot({hgt:130,x:[p[0][0],p.at(-1)[0]],y:[Math.min(...y)-pad,Math.max(...y)+pad],xFormat:x=>fix(x,0),yFormat:x=>fix(x,k==='arrival'?3:2),marks:(X,Y)=>[[2,NET],[3,BASE]].map(([i,color])=>[path(p.map(x=>[x[0],x[i]]),X,Y,{stroke:color}),p.map(x=>dot(X(x[0]),Y(x[i]),color,[x[0]+(k==='arrival'?' offers':' cases')+', '+x[1]+' workdays','error '+fix(x[i],3)]))])}));
}
function sensitivity(a,k){
 const e=Object.entries(a.importance[k]).sort((x,y)=>y[1]-x[1]).slice(0,8),top=e[0][1];
 return fig(TASK[k]+': what moves the answer',e.map(([f,v])=>h('div.barrow',h('span',NAMES[f]||f),h('i',h('b',{style:'width:'+100*v/top+'%'})),h('em',pct(Math.exp(v)-1,1)))),h('p.note','Average change in the prediction when this input is shuffled. It shows what the network uses, not what causes offers.'));
}
export function neuralPane(v){
 const n=v.neural;if(!n)return h('div.stack',h('p.empty',v.wait('neural')));
 const q=n.quality,a=n.artifact,sh=n.shadow,need=a?.shortfall,short=need&&Object.entries(need).filter(([,x])=>x.short>0);
 const report=[h('h3','Data it learns from'),h('div.charts',
  fig('Records',row('First record',q.from?stamp(q.from):'—'),row('Offers captured',int(q.captured)),row('Distinct and readable',int(q.distinct)),row('Unreadable, implausible, duplicate',[q.dropped.unreadable,q.dropped.implausible,q.dropped.duplicate].join(', ')),row('Accepted, completed',int(q.accepted)+', '+int(q.completed)),row('Never closed',int(q.neverClosed)),row('Merchants, seen twice or more',int(q.merchants)+', '+int(q.merchantsRepeated)),row('Stacked or add-on',int(q.stacked)),row('Offers with a location',int(q.located))),
  fig('Time',row('Idle on shift',fix(q.idleHours,1)+' h'),row('Idle and placed on the map',fix(q.placedHours,1)+' h'),row('Placed by back-to-back GPS',fix(q.gpsHours,1)+' h'),row('On shift, nothing recorded',int(q.unknownHours)+' h'),q.longShifts?row('Shifts left open past 16 h',int(q.longShifts)):null,row('GPS readings used',int(q.fixes)),row('Cells, workdays with idle time',int(q.cells)+', '+int(q.workdays)),h('p.note','Unrecorded time is treated as unknown, never as a time without offers.')),
  fig('Delivery times',row('Finished',int(q.lifecycle.delivered)),row('Usable',int(q.lifecycle.usable)),row('Tapped too fast to be real',int(q.lifecycle.tooShort)),row('Closed far too late',int(q.lifecycle.tooLong)),row('Overlapped another order',int(q.lifecycle.overlapping)),row('With a real pickup time',int(q.legs.n)),q.legs.n?row('Median to get the food, then to deliver',fix(q.legs.pickup,0)+' + '+fix(q.legs.ride,0)+' min'):null,row('Actual ÷ quoted time, median',fix(q.pace.median,2)+'×'),row('Middle 80%',fix(q.pace.p10,2)+' to '+fix(q.pace.p90,2)+'×')),
  fig('By time block',table(['Block','Idle min','Offers'],Object.entries(q.blocks).map(([b,x])=>[title(b),int(x.minutes),x.offers]))))];
 if(!a)return h('div.stack',h('h2','No model in use'),h('p',n.error?'The stored model failed its self-check and was not used: '+n.error:n.failures.includes('model store')?'The model store did not answer. Advice is unaffected: it uses the statistical models.':'No trained model is stored. Advice uses the statistical models.'),report);
 const live=n.role==='champion',cells=n.cells.slice().sort((x,y)=>Math.abs(y.neural-y.statistical)-Math.abs(x.neural-x.statistical));
 return h('div.stack',h('h2',live?'Champion: this network passed validation':'Learning in the background'),
  h('p.lead2',live?'It passed validation. Its forecasts are recorded beside the statistical ones; advice still comes from the statistical models.':'It makes a forecast each time Radar runs and is scored on what happens next. It does not change any advice, because it has not beaten the simpler models yet.'),
  h('div.charts',fig('What it still needs',table(['','Have','Need','More'],Object.entries(need).map(([k,x])=>[NEED[k],int(x.have),int(x.need),x.short?int(x.short):'Reached'])),h('p.note',(short.length?'Minimums set before training. ':'')+'Reaching them allows a verdict; it does not guarantee that the network will win.')),
   fig('Model',row('Version',a.version),row('Trained',stamp(a.created)+' on '+a.device.toUpperCase()),row('Dataset',a.dataset),row('Parameters',int(a.parameters)+' × '+a.members.length+' copies'),row('Champion',n.champion?.version||'None: statistical models'),row('Challenger',n.challenger?.version||'None'),row('Offers since training',n.sinceTraining?int(n.sinceTraining.offers):'—')),
   fig('Live score since launch',sh.windows?[row('Scored five-minute windows',int(sh.windows)),row('Network, Brier',fix(sh.neural,4)),row('Statistical, Brier',fix(sh.statistical,4))]:h('p.empty','No live forecast has been scored yet. The first ones appear after your next shift.'),h('p.note','Lower is better. Both are scored on the same windows, recorded before the outcome.'))),
  h('div.charts.two',diagram(v,n,a),losses(a,v.member)),
  h('h3','Accuracy on days it had not seen'),h('div.charts.big',TASKS.map(k=>accuracy(a,k)),
   frame({title:'Network calibration: offer within five minutes',legend:[[NET,'Observed'],[GREY,'Perfect']],note:'Five equal groups of waits. Its highest forecasts came true less often than it said.'.replace(/ Its.*/,()=>{const c=a.report.arrival.models['Neural network'].calibration.at(-1);return c[1]<c[0]*.7?' Its highest forecasts came true less often than it said.':''})},()=>{const c=a.report.arrival.models['Neural network'].calibration,hi=Math.max(...c.flatMap(x=>[x[0],x[1]]))*1.15;return plot({x:[0,hi],y:[0,hi],xFormat:x=>pct(x,0),yFormat:x=>pct(x,0),marks:(X,Y)=>[path([[0,0],[hi,hi]],X,Y,{stroke:GREY,'stroke-width':1,'stroke-dasharray':'4 3'}),c.map(x=>dot(X(x[0]),Y(x[1]),NET,['forecast '+pct(x[0]),'observed '+pct(x[1]),x[2]+' waits'],5))]})})),
  h('h3','Does more data help?'),h('div.charts',TASKS.map(k=>curve(a,k))),
  h('h3','What it pays attention to'),h('div.charts',TASKS.map(k=>sensitivity(a,k))),
  h('h3','Network against statistics, by cell now'),table(['Cell','Network /hr','Statistical /hr','Difference','Copies differ by','Inputs'],cells.slice(0,40).map(c=>[cellName(c.id),fix(c.neural,2),fix(c.statistical,2),signed(c.neural-c.statistical,2),'±'+fix(100*c.spread,0)+'%',c.outside.length?'Outside training: '+c.outside.map(f=>NAMES[f]||f).join(', '):'Familiar']),{empty:'No placed idle time yet.',onrow:i=>v.select(cells[i].id,true)}),
  report);
}
