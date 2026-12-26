// Interaction state and wiring. Data arrives through data.js, is shaped by model.js, and is drawn by map.js and panels.js.
import {$,h,fill,chip,showTip,hideTip} from './dom.js';
import {createClient,token,RESOURCES} from './data.js';
import {buildCells,GATE} from './model.js';
import {LAYERS,layer,scale,ramp,rampFor,RAMPS,KIND} from './layers.js';
import {createMap} from './map.js';
import {MATRICES,missing} from './matrices.js';
import {matrixView} from './matrix-view.js';
import {ALGORITHMS,STATUS} from './registry.js';
import {system,inspector,algorithmPane,maturityPane,forecastPane,decisionPane,telemetryPane} from './panels.js';
import {neuralPane} from './neural.js';
import {createConsole} from './console.js';
import {marketCellFor} from '../lib-network.js';
import {money,fix,int,age,clock,title,cellName,dayLabel,stamp} from './format.js';

const PREFS='radar_nexus';
const saved=(()=>{try{return JSON.parse(localStorage.getItem(PREFS))||{}}catch{return {}}})();
const tall=innerHeight>=1200,phone=innerWidth<=900;
const ui={layer:LAYERS.some(l=>l.id===saved.layer)?saved.layer:'arrivals',block:null,days:null,selected:null,algorithm:null,matrix:saved.matrix||'features',tab:saved.v===2&&saved.tab||'console',target:saved.target||.3,task:'arrival',member:0,flows:false,moves:false,
 dock:phone||saved.v!==2||(saved.dock??tall),left:saved.left??true,right:saved.right??true,full:false,sizes:saved.sizes||{}};
const data={pulse:null,live:null,history:null,stats:null,neural:null};
let map=null,cells=new Map(),allCells=new Map(),fitted=false,scaleNow=null;
const save=()=>{try{localStorage.setItem(PREFS,JSON.stringify({v:2,layer:ui.layer,matrix:ui.matrix,tab:ui.tab,target:ui.target,dock:ui.dock,left:ui.left,right:ui.right,sizes:ui.sizes}))}catch{}};

const client=createClient({onUnauthorised:()=>gate('That token was not accepted. Check it in the rider app and try again.'),onStatus:name=>{strip();if(ui.tab==='telemetry')later('pane');else if(client.state[name].error&&!data[name])later('pane','right')},
 onData(name,value){
  const before=data[name];data[name]=value;
  if(name==='pulse'){announce(before,value);later('strip','scene');return}
  if(name==='stats'){later('pane','left');return}
  later('cells','left','right','pane','time','strip');
 }});

// Work is batched per animation frame, and a hidden pane is not rebuilt.
const dirty=new Set();
function later(...what){if(!dirty.size)requestAnimationFrame(flush);what.forEach(x=>dirty.add(x))}
function flush(){
 const d=new Set(dirty);dirty.clear();
 if(d.has('cells')){rebuild();d.add('paint');d.add('scene')}
 if(d.has('paint'))paint();if(d.has('scene'))scene();
 if(d.has('strip'))strip();if(d.has('left'))left();if(d.has('right'))right();if(d.has('time'))time();if(d.has('pane'))pane();
}
const filterText=()=>[ui.block?title(ui.block):'All blocks',ui.days&&data.history?(ui.days[0]===ui.days[1]?dayLabel(data.history.days[ui.days[0]].day):dayLabel(data.history.days[ui.days[0]].day)+' to '+dayLabel(data.history.days[ui.days[1]].day)):'90 days'].join(', ');
const view=()=>({...data,...ui,layer:layer(ui.layer),cells,allCells,client,resources:RESOURCES,filterText:filterText(),filtered:!!(ui.block||ui.days),wait:name=>client.state[name].error?RESOURCES[name].label+' unavailable: '+client.state[name].error+'. Retrying automatically.':'Loading '+RESOURCES[name].label.toLowerCase()+'.',select,setNet:x=>{Object.assign(ui,x);later('pane')},setTarget:t=>{ui.target=t;save();later('pane','right')},pickAlgorithm});

function rebuild(){
 const src={history:data.history,live:data.live};allCells=buildCells(src,{});
 cells=ui.block||ui.days?buildCells(src,{block:ui.block,days:ui.days}):allCells;
 for(const n of data.neural?.cells||[])for(const m of new Set([cells,allCells]))if(m.has(n.id))m.get(n.id).neural=n;
 map?.setCells(cells);
 if(map&&!fitted){const seen=[...allCells.values()].filter(c=>c.observed).sort((a,b)=>b.minutes-a.minutes);if(seen.length){fitted=true;fit(false)}}
}
function fit(animate=true){
 // Frame the cells that hold 95% of verified time, so one stray ride does not shrink the map.
 const seen=[...allCells.values()].filter(c=>c.observed).sort((a,b)=>b.minutes-a.minutes),total=seen.reduce((s,c)=>s+c.minutes,0);let t=0;
 map?.fit(seen.filter(c=>(t+=c.minutes)-c.minutes<total*.95),animate);
}
function paint(){
 const l=layer(ui.layer),sc=scaleNow=scale(l,cells),name=rampFor(l),states=new Map();
 for(const [id,c] of cells){
  const v=l.value(c),has=v!=null&&Number.isFinite(v),gate=c.gate||(c.model?.minutes>=GATE.minutes&&c.model.count>=GATE.offers),t=has?sc.at(v):0;
  states.set(id,has?{color:ramp(name,t),opacity:.86,line:gate?'#f3f6f7':'#0c0f11',width:gate?1.4:.8,text:l.format(v),dark:!l.signed&&t>.6}
   :{color:'#0c0f11',opacity:0,line:'#6f7a82',width:c.observed||c.captures||c.dropoffs?.9:0});
 }
 map?.paint(states);legend(l,sc,name);
}
function legend(l,sc,name){
 const c=h('canvas',{width:240,height:9}),x=c.getContext('2d');for(let i=0;i<240;i++){x.fillStyle=ramp(name,i/239);x.fillRect(i,0,1,9)}
 fill($('legend'),h('h2',chip(l.kind),l.name,h('small',l.unit)),sc.n?[c,h('div.ends',h('span',l.format(sc.lo)),h('span',int(sc.n)+' cells'),h('span',(sc.capped?'≥ ':'')+l.format(sc.hi)))]:h('p.empty',data.history||data.live?'No cell has a value for this layer.':'Waiting for data.'),
  h('p.note',l.filtered?filterText():l.kind==='external'?'Catalogue, not demand':['neural','disagreement'].includes(l.id)?'Shadow only: not used for advice':['lambda','rate','p5','destination'].includes(l.id)?'90 days. The time filter does not apply.':['score','confidence'].includes(l.id)?'90 days, current time block':'Time filter does not apply'),
  h('div.keys',h('span',h('i.gate'),'Passes gate: 30 min and 3 offers'),h('span',h('i.low',{style:'border-style:solid;border-color:#6f7a82'}),'Seen, no value for this layer'),h('span',h('i',{style:'border-color:#2b3338'}),'Never observed: demand unknown'),data.live?.evidence.candidates.length?h('span',h('i',{style:'border-color:#ffd2ae'}),'Area compared for repositioning'):null));
}
function scene(){
 if(!map)return;const {live,history,pulse}=data,e=live?.evidence,p=pulse?.ping?.lat!=null?{lat:pulse.ping.lat,lng:pulse.ping.lng,at:pulse.ping.captured_at}:live?.ping;
 let flows=[];
 if(history&&(ui.flows||ui.moves)){const i=ui.selected?history.cells.indexOf(ui.selected):-1,name=k=>history.cells[k],mine=f=>i<0||f[0]===i||f[1]===i;
  if(ui.moves)flows.push(...history.transitions.filter(f=>f[0]!==f[1]&&mine(f)).sort((a,b)=>b[2]-a[2]).slice(0,60).map(f=>({from:name(f[0]),to:name(f[1]),count:f[2],color:'rgba(204,227,253,.45)'})));
  if(ui.flows)flows.push(...history.flows.filter(f=>f[0]!==f[1]&&mine(f)).slice(0,60).map(f=>({from:name(f[0]),to:name(f[1]),count:f[2],color:'rgba(255,255,255,.55)'})));}
 map.scene({flows,linked:ui.linked,candidates:(e?.candidates||[]).map((c,i)=>({lat:c.lat,lng:c.lng,best:i===0&&live.action==='REPOSITION',label:'Move: '+money(c.advantage)+' gain'})),
  position:p&&{lat:p.lat,lng:p.lng,stale:Date.now()-Date.parse(p.at)>150000,label:'Rider, '+age(p.at)}});
}
// A cell pulses only when the database returned a row that was not there on the previous read.
function announce(before,now){
 if(!before)return;const v=vehicle(),at=x=>x?.lat!=null?marketCellFor(x.lat,x.lng,v):null;
 if(now.ping&&now.ping.id!==before.ping?.id)map?.pulse(at(now.ping));
 if(now.offer&&now.offer.id!==before.offer?.id)map?.pulse(at(now.offer));
}
const vehicle=()=>data.history?.vehicle||data.live?.vehicle||'ebike';

let stripKey='';
function strip(){
 const {pulse,live,history}=data,now=Date.now(),e=live?.evidence,none=pulse||live?'None':'—',shift=pulse?!!pulse.shift&&!pulse.shift.ended_at:live?!!live.shift:null,ping=pulse?.ping?.captured_at||live?.ping?.at,offer=pulse?.offer?.captured_at||live?.offer?.at,run=pulse?.run?.created_at||live?.runs.latest?.at,locked=document.body.classList.contains('locked'),
  late=(t,s)=>shift&&t&&now-Date.parse(t)>s*1000?'warn':'',broken=Object.keys(RESOURCES).filter(k=>['failed','stale'].includes(client.freshness(k))||client.state[k].error);
 const items=locked?[]:[['state','',shift==null?'Connecting':shift?live?title(live.action):'On shift':'Off shift',''],['gps','GPS',ping?age(ping):none,late(ping,150)],['cell','Cell',live?.ping?.cell?cellName(live.ping.cell):'—',''],['offer','Last offer',offer?age(offer):none,''],
  ['active','Delivering',live?live.active.length||'No':'—',''],['run','Model run',run?age(run):none,late(run,180)],['lambda','Offers/hr here',e?.current?fix(e.current.lambda,1):'—',''],['db','Database',client.state.pulse.error?'No answer':pulse?fix(pulse.databaseMs,0)+' ms':'—',client.state.pulse.error?'bad':''],['api','API',client.state.pulse.ms!=null?fix(client.state.pulse.ms,0)+' ms':'—',''],
  ['data','Data',broken.length===Object.keys(RESOURCES).length&&broken.every(k=>!client.state[k].at)?'No source answers':broken.length?broken.map(k=>RESOURCES[k].label+(client.state[k].at?' '+age(client.state[k].at)+' old':' failed')).join(', '):live&&history?'Current':'Loading',broken.length?'warn':'']];
 const key=locked+items.map(i=>i[0]).join();
 if(key!==stripKey){stripKey=key;fill($('strip'),h('div.name','Courier Radar'),items.map(([id,name])=>h('div.'+id,{id:'t-'+id},name&&h('span',name),h('b'))),h('div.gap'),h('div',h('b',{id:'clock'}),h('span','PT')),
  h('div.act',!locked&&[h('button',{type:'button',onclick:()=>{for(const k of Object.keys(RESOURCES))client.load(k,true)}},'Refresh'),h('button',{type:'button',id:'full',title:'Shortcut: F',onclick:immersive},ui.full?'Show panels':'Full map')],h('a',{href:'/'},'Rider view'),!locked&&h('button',{type:'button',onclick:()=>{token.clear();location.reload()}},'Disconnect')))}
 for(const [id,,value,cls] of items){const el=$('t-'+id),b=el.querySelector('b');if(b.textContent!==String(value))b.textContent=value;el.className=id+(cls?' '+cls:'')}
 $('clock').textContent=clock(now);
}
function left(){
 const v=view(),a=ALGORITHMS.find(x=>x.id===ui.algorithm);
 fill($('layers'),['observed','inferred','external'].map(k=>[h('h2',chip(k),KIND[k]),LAYERS.filter(l=>l.kind===k).map(l=>h('button.pickrow'+(a?.layers.includes(l.id)?'.linked':''),{type:'button','aria-pressed':String(l.id===ui.layer),title:l.about,onclick:()=>{ui.layer=l.id;save();later('paint','left','right')}},h('span',l.name),h('small',l.unit)))]),
  h('h2','Movement'),[['flows','Offer to drop-off'],['moves','GPS between cells']].map(([k,n])=>h('button.pickrow',{type:'button','aria-pressed':String(ui[k]),onclick:()=>{ui[k]=!ui[k];later('scene','left')}},h('span',n),h('small',ui[k]?'on':'off'))));
 fill($('algorithms'),h('h2','Algorithms'),ALGORITHMS.map(x=>{const st=x.read(v).status;return h('button.pickrow',{type:'button','aria-pressed':String(x.id===ui.algorithm),title:x.purpose+' '+(STATUS[st]||'Waiting for data'),onclick:()=>pickAlgorithm(x.id)},h('span',x.name),h('small.st.'+st,{running:'running',ready:'ready',gated:'gated',rule:'rule',remote:'phone',none:'no run'}[st]||'…'))}));
}
function pickAlgorithm(id){
 const off=ui.algorithm===id&&ui.tab==='algorithms';ui.algorithm=off?null:id;
 if(!off){const a=ALGORITHMS.find(x=>x.id===id);ui.layer=a.layer;ui.matrix=a.matrix;ui.tab='algorithms';dock(true)}
 save();later('left','paint','pane','right');
}
function right(){const v=view(),el=$('right'),top=el.scrollTop,same=el.dataset.cell===String(ui.selected);fill(el,...(ui.selected?inspector(v):system(v)));el.dataset.cell=ui.selected;el.scrollTop=same?top:0}
function select(id,move=false){
 ui.selected=id===ui.selected&&!move?null:id;ui.linked=null;if(ui.selected&&!ui.right&&!ui.full){ui.right=true;layout()}
 map?.select(ui.selected,move);lab?.view.focus(ui.selected);later('right','scene');if(ui.tab==='neural')later('pane');
}
function time(){
 const his=data.history;if(!his)return;const top=Math.max(1,...his.days.map(d=>d.minutes));
 fill($('time'),h('div.blocks',{role:'group','aria-label':'Time block'},[null,...his.blocks].map(b=>h('button',{type:'button','aria-pressed':String(ui.block===b),onclick:()=>{ui.block=b;later('cells','time','right')}},b?title(b):'All day'))),
  h('div',{id:'days',role:'group','aria-label':'Workdays. Bar height is idle time.'},his.days.map((d,i)=>{const on=!ui.days||i>=ui.days[0]&&i<=ui.days[1];return h('button',{type:'button',class:on?'':'off','aria-label':dayLabel(d.day)+', '+fix(d.minutes,0)+' idle minutes','aria-pressed':String(!!ui.days&&on),
   onclick:e=>{ui.days=e.shiftKey&&ui.days?[Math.min(ui.days[0],i),Math.max(ui.days[1],i)]:ui.days&&ui.days[0]===i&&ui.days[1]===i?null:[i,i];later('cells','time','right')},
   onmousemove:e=>showTip(e.clientX,e.clientY-90,h('b',dayLabel(d.day)),h('div',fix(d.minutes,0)+' idle min, '+d.arrivals+' offers'),h('div',d.completed+' completed, '+money(d.paid))),onmouseleave:hideTip},h('i',{style:'height:'+(100*d.minutes/top)+'%'}))})),
  ui.days||ui.block?h('button',{type:'button',style:'align-self:center',onclick:()=>{ui.days=ui.block=null;later('cells','time','right')}},'Clear'):null,h('span.range',{title:'Click a bar for one workday. Shift-click extends the range.'},ui.days?filterText().split(', ').slice(1).join(', '):'Last 90 days'));
}
const TABS=[['console','Console'],['matrices','Matrices'],['algorithms','Algorithms'],['maturity','Evidence and maturity'],['forecasts','Forecasts'],['decisions','Decisions'],['neural','Neural network'],['telemetry','Telemetry']];
let lab=null;
const shell=createConsole({onUnauthorised:()=>gate('That token was not accepted. Check it in the rider app and try again.')});
function matrixPane(){
 const ctx={...data,cells:allCells},def=MATRICES.find(m=>m.id===ui.matrix)||MATRICES[0],alg=ALGORITHMS.find(a=>a.id===ui.algorithm),m=data[def.needs]?def.build(ctx):null;
 if(!lab){const list=h('div'),meta=h('div.meta');lab={list,meta,view:matrixView(p=>{const x=lab.view.matrix,r=x.rowCells?.[p[0]],c=x.colCells?.[p[1]];ui.linked=[r,c].filter(Boolean);if(r)select2(r,ui.linked);readout()}),root:null};lab.root=h('div.split',list,lab.view.el,meta)}
 const keep=lab.id===def.id;lab.id=def.id;lab.def=def;
 fill(lab.list,MATRICES.map(x=>h('button.pickrow'+(alg?.matrices.includes(x.id)?'.linked':''),{type:'button','aria-pressed':String(x.id===def.id),onclick:()=>{ui.matrix=x.id;save();later('pane')}},chip(x.kind),h('span',x.name))));
 lab.view.set(m,def.kind,keep);readout();return lab.root;
}
// Matrix selection drives the map and inspector without toggling the cell off.
function select2(id,linked){ui.selected=id;ui.linked=linked;if(!ui.right&&!ui.full){ui.right=true;layout()}map?.select(id,true);later('right','scene')}
function readout(){
 const m=lab.view.matrix,p=lab.view.selected,def=lab.def;
 if(!m)return fill(lab.meta,h('h2',def.name),h('p.empty',!data[def.needs]?client.state[def.needs].error?'Unavailable: '+client.state[def.needs].error+'.':'Loading.':'The data for this matrix does not exist yet.'));
 const v=p&&p[0]<m.rows.length&&p[1]<m.cols.length?m.value(...p):undefined,gone=missing(m),all=m.rows.length*m.cols.length;
 fill(lab.meta,v!==undefined?[h('h2','Selected element'),h('div.lead',v==null?'No observation':m.format?m.format(v):m.text(p[0],p[1],v)),h('div.mono',m.rows[p[0]]+' × '+m.cols[p[1]]),m.describe&&h('p.note',m.describe(...p))]:h('p.note','Select an element to read it. Cell rows also select on the map.'),
  h('h3',def.name),h('div.row',h('span','Dimensions'),h('b',m.rows.length+' × '+m.cols.length)),h('div.row',h('span','Missing'),h('b',int(gone)+' ('+fix(all?100*gone/all:0,0)+'%)')),h('div.row',h('span','Updated'),h('b',stamp(m.asOf))),
  [['Rows',m.rowName],['Columns',m.colName],['Unit',m.unit],['Normalisation',m.norm],['Source',m.source]].map(([k,x])=>h('div.row.long',h('span',k),h('b',x))),m.note&&h('p.note',m.note));
}
function pane(){
 hideTip();
 $('tabs').querySelectorAll('[role=tab]').forEach(b=>b.setAttribute('aria-selected',String(ui.dock&&b.dataset.tab===ui.tab)));
 if(!ui.dock||ui.full)return;
 const el=$('pane'),v=view(),same=el.dataset.tab===ui.tab,top=el.scrollTop,left=el.scrollLeft;
 const next={console:()=>shell.open(),matrices:matrixPane,algorithms:()=>algorithmPane(v),maturity:()=>maturityPane(v),forecasts:()=>forecastPane(v),decisions:()=>decisionPane(v),neural:()=>neuralPane(v),telemetry:()=>telemetryPane(v)}[ui.tab]();
 if(el.firstChild!==next)fill(el,next);el.dataset.tab=ui.tab;if(same){el.scrollTop=top;el.scrollLeft=left}else el.scrollTop=0;
 if(ui.tab==='console')shell.shown();
 if(ui.tab==='matrices'){lab.view.set(lab.view.matrix,lab.def.kind,true);lab.view.focus(ui.selected)}
}
function dock(open){if(open)leaveFull();ui.dock=open;layout();later('pane')}
function layout(){
 const b=document.body,narrow=innerWidth<=900,max={left:Math.min(360,innerWidth*.28),right:Math.min(480,innerWidth*.34),dock:innerHeight*.72};
 b.classList.toggle('nodock',!ui.dock||ui.full);b.classList.toggle('console',ui.tab==='console'&&ui.dock&&!ui.full);b.classList.toggle('noleft',(!ui.left||ui.full)&&!narrow);b.classList.toggle('noright',(!ui.right||ui.full)&&!narrow);
 for(const k of ['left','right','dock'])if(ui.sizes[k]&&!narrow)b.style.setProperty('--'+k,Math.round(Math.min(max[k],ui.sizes[k]))+'px');else b.style.removeProperty('--'+k);
 if(ui.dock&&!ui.sizes.dock&&!narrow&&!ui.full)b.style.setProperty('--dock',Math.round(Math.max(250,Math.min(420,innerHeight*(tall?.17:.36))))+'px');
 if(!ui.dock||ui.full)b.style.removeProperty('--dock');
 const f=$('full');if(f)f.textContent=ui.full?'Show panels':'Full map';
 $('foldL')?.setAttribute('aria-pressed',String(ui.left));$('foldR')?.setAttribute('aria-pressed',String(ui.right));
 const t=document.querySelector('#tabs .toggle');if(t)t.textContent=ui.dock?'Close':'Open';
}
function leaveFull(){if(!ui.full)return;ui.full=false;if(document.fullscreenElement)document.exitFullscreen()}
function immersive(){ui.full=!ui.full;if(ui.full)document.documentElement.requestFullscreen?.().catch(()=>{});else if(document.fullscreenElement)document.exitFullscreen();layout();later('pane')}
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&ui.full){ui.full=false;layout();later('pane')}});

function grips(){
 for(const [id,key,read] of [['gripL','left',e=>e.clientX],['gripR','right',e=>innerWidth-e.clientX],['gripD','dock',e=>innerHeight-e.clientY]]){
  const el=$(id),min={left:160,right:220,dock:120}[key],set=v=>{ui.sizes[key]=Math.max(min,v);layout()};
  el.addEventListener('pointerdown',e=>{e.preventDefault();el.setPointerCapture(e.pointerId);const move=x=>set(read(x)),up=()=>{el.removeEventListener('pointermove',move);save()};el.addEventListener('pointermove',move);el.addEventListener('pointerup',up,{once:true})});
  el.addEventListener('dblclick',()=>{delete ui.sizes[key];layout();save()});
  el.addEventListener('keydown',e=>{const d={ArrowLeft:key==='right'?16:-16,ArrowRight:key==='right'?-16:16,ArrowUp:16,ArrowDown:-16}[e.key];if(!d||key==='dock'!==['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const r=$(key).getBoundingClientRect();set((key==='dock'?r.height:r.width)+d);save()});
 }
}
function gate(message){document.body.classList.add('locked');$('auth').hidden=false;if(message)$('authmsg').textContent=message;stripKey='';strip()}
function open(){document.body.classList.remove('locked');$('auth').hidden=true;client.start();strip();later('left','right','pane','paint')}

$('auth').onsubmit=e=>{e.preventDefault();const v=$('key').value.trim();$('key').value='';if(v){token.set(v);open()}};
fill($('tabs'),TABS.map(([id,n])=>h('button',{type:'button',role:'tab','data-tab':id,onclick:()=>{const close=id!=='console'&&ui.dock&&!ui.full&&ui.tab===id&&innerWidth>900;ui.tab=id;save();dock(!close);save()}},n)),h('button.toggle',{type:'button',onclick:()=>{dock(ui.full||!ui.dock);save()}},'Open'));
fill($('mapctl'),h('button',{type:'button',id:'foldL',onclick:()=>{ui.left=ui.full||!ui.left;leaveFull();layout();save()}},'Layers'),h('button',{type:'button',id:'foldR',onclick:()=>{ui.right=ui.full||!ui.right;leaveFull();layout();save()}},'Inspector'),h('button',{type:'button',onclick:()=>fit()},'Fit data'),h('button',{type:'button','aria-label':'Zoom out',onclick:()=>map?.zoom(-1)},'−'),h('button',{type:'button','aria-label':'Zoom in',onclick:()=>map?.zoom(1)},'+'));
addEventListener('keydown',e=>{
 if(e.target.matches('input')||e.metaKey||e.ctrlKey||e.altKey||document.body.classList.contains('locked'))return;
 if(e.key==='f'||e.key==='F')immersive();else if(e.key==='Escape'&&ui.selected)select(null);else if(TABS[e.key-1]){ui.tab=TABS[e.key-1][0];save();dock(true)}
});
addEventListener('resize',layout);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){client.tick();strip()}});
setInterval(()=>{if(!document.hidden){strip();if(new Date().getSeconds()%15===0)scene()}},1000);
grips();layout();
if(token.get())open();else gate();
createMap({container:$('map'),overlay:$('overlay'),vehicle,onSelect:select,onHover(id,p){
 if(!id||document.body.classList.contains('locked'))return hideTip();const c=cells.get(id),l=layer(ui.layer),v=c&&l.value(c),r=$('map').getBoundingClientRect();
 showTip(r.left+p.x,r.top+p.y,h('b',v!=null?l.format(v)+' '+l.unit:c?.observed?'Seen, no value for this layer':'Never observed'),h('div',cellName(id)),c?.observed&&l.kind!=='external'?h('div',fix(c.minutes,0)+' min, '+c.arrivals+' offers'):null)}})
 .then(m=>{map=m;map.setCells(cells);if(data.history||data.live)rebuild();paint();scene()})
 .catch(error=>{console.warn('Map unavailable',error);$('mapmsg').hidden=false;$('mapmsg').textContent=/webgl/i.test(error.name+error.message)?'This browser has WebGL2 turned off, so the map cannot draw. Every other panel still works.':'The map library did not load. Every other panel still works. Reload to retry.'});
