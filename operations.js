import {darkBase} from './dark-map.js';
const $=id=>document.getElementById(id);
const show=(id,text)=>$(id).textContent=text;
const token=()=>localStorage.getItem('radar_token');
const money=v=>v==null?'—':'$'+Number(v).toFixed(2);
const pct=v=>v==null?'—':(100*v).toFixed(1)+'%';
const mins=v=>v==null?'—':Math.round(v)+'m';
const time=v=>new Date(v).toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const label=v=>(v||'Unavailable').replaceAll('_',' ');
function add(parent,tag,text,cls){
 const el=document.createElement(tag);
 if(text!=null)el.textContent=text;if(cls)el.className=cls;
 parent.append(el);return el;
}
function clear(id){$(id).replaceChildren();return $(id)}
function empty(id,text){add(clear(id),'p',text,'empty')}
function table(id,head,rows,message='No observations yet.'){
 if(!rows?.length)return empty(id,message);
 const t=add(add(clear(id),'div',null,'scroll'),'table'),tr=add(add(t,'thead'),'tr');
 head.forEach(v=>add(tr,'th',v));const body=add(t,'tbody');
 rows.forEach(r=>{const row=add(body,'tr');r.forEach(v=>add(row,'td',v??'—'))});
}
function numbers(id,items){
 const panel=clear(id);if(id!=='metrics')panel.className='numbers';
 for(const [name,value] of items){const item=add(panel,'div');add(item,'small',name);add(item,'b',value)}
}
const colours=['#c1f98e','#69c7ff','#ffbd85','#f2f1ef'];
let timeline=[];
function plot(){
 clear('legend');
 if(!timeline.some(t=>t.models?.length))return empty('trend','Waiting for a shift with fresh GPS. Missing intervals stay blank.');
 ['Local','Last 45 min','Same time block','Combined'].forEach((name,i)=>add($('legend'),'span','● '+name).style.color=colours[i]);
 const canvas=add(clear('trend'),'canvas'),w=canvas.clientWidth,h=172;
 canvas.width=w*2;canvas.height=h*2;const ctx=canvas.getContext('2d');ctx.scale(2,2);ctx.font='11px system-ui';
 for(const v of [0,.5,1]){const y=143-v*130;ctx.fillStyle='#a1b8b1';ctx.fillText(Math.round(100*v)+'%',0,y+4);ctx.fillStyle='#294137';ctx.fillRect(38,y,w-40,1)}
 const first=Date.parse(timeline[0].at),last=Date.parse(timeline.at(-1).at);
 colours.forEach((color,i)=>{
  ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=i===3?2.5:1.5;let before;
  for(const t of timeline){
   const value=i===3?t.p5:t.models?.[i];
   if(value==null){before=null;continue}
   const stamp=Date.parse(t.at),x=40+(w-46)*(stamp-first)/Math.max(60000,last-first),y=143-value*130;
   if(before&&stamp-before.stamp<100000){ctx.beginPath();ctx.moveTo(before.x,before.y);ctx.lineTo(x,y);ctx.stroke()}
   ctx.fillRect(x-1.5,y-1.5,3,3);before={x,y,stamp};
  }
 });
 ctx.fillText(time(first),38,165);if(last!==first&&w>260)ctx.fillText(time(last),w-106,165);
}
let map,features=[],loading=false;
const cells=()=>({type:'FeatureCollection',features});
async function renderMap(n){
 features=n?.personal||[];
 if(map?.getSource('cells'))map.getSource('cells').setData(cells());
 show('mapnote',n?features.length+' historical cells · '+(n.block||'current period'):'Location history unavailable.');
 if(!features.length||map||loading)return;
 loading=true;
 try{
  const link=add(document.head,'link');link.rel='stylesheet';link.href='https://unpkg.com/maplibre-gl@5.6.1/dist/maplibre-gl.css';
  const {default:lib}=await import('https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/+esm');
  map=new lib.Map({container:'map',style:await darkBase(),center:[-118.4,34.03],zoom:11});
  map.addControl(new lib.NavigationControl());
  map.on('load',()=>{
   map.addSource('cells',{type:'geojson',data:cells()});
   map.addLayer({id:'cells',type:'fill',source:'cells',paint:{'fill-color':'#bffc8e','fill-opacity':.4,'fill-outline-color':'#c1f98e'}});
   map.on('click','cells',e=>{const p=e.features[0].properties;new lib.Popup().setLngLat(e.lngLat).setText([p.label||p.zone||p.cell,p.heat].filter(Boolean).join(' · ')).addTo(map)});
  });
 }catch{show('mapnote','Map unavailable. Other panels remain connected.')}
 finally{loading=false}
}
function render(s,d,f,n){
 const e=d?.evidence,c=e?.current,forecast=e?.forecast,learning=e?.learning;
 show('shift',d?d.action==='OFFLINE'?'SHIFT CLOSED':'SHIFT · '+e.block:'MODEL UNAVAILABLE');
 show('command',label(d?.action));show('why',d?.reason||'Retry to restore guidance.');
 const goal=clear('goal'),cash=s?.todayCapturedEarnings??e?.todayEarned;
 add(goal,'strong',money(cash));add(goal,'span',' captured'+(e?' of '+money(e.goal):''));
 if(e){
  const bar=add(goal,'progress');bar.max=e.goal;bar.value=e.todayEarned;bar.setAttribute('aria-label','Goal progress');
  add(goal,'p',money(e.remaining)+' left · planned stop '+e.stopTime+' PT');
 }
 numbers('metrics',[['Needed per hour',money(e?.requiredRate)],['Captured per online hr',s?.todayOnlineMinutes?money(60*cash/s.todayOnlineMinutes):'—'],['Online today',mins(s?.todayOnlineMinutes)],['Completed',s?.todayOrders??'—'],['Idle',mins(e?.idleMinutes)]]);
 show('basis',c?c.count+' local offers · '+mins(c.minutes)+' available · '+money(c.rate)+'/hr incl. waiting':'No current GPS estimate.');
 table('models',['Model','Offers','Exposure','5 min','Weight','Brier'],e?.models?.map(m=>[m.name,m.count,mins(m.minutes),pct(m.p5),pct(m.weight),m.brier?.toFixed(3)]),'Model weights appear with fresh location evidence.');
 show('calibration',learning?.n?learning.n+' independent windows · combined Brier '+learning.brier.toFixed(3)+' · lower is better':'No complete calibration windows yet.');
 if(forecast?.status==='estimated'){
  numbers('forecast',[['10th percentile',money(forecast.p10)],['Median',money(forecast.median)],['90th percentile',money(forecast.p90)]]);
  show('forecastNote',pct(forecast.probabilityOfTarget)+' simulated goal attainment over '+mins(forecast.minutes)+' if working. '+forecast.runs+' runs. '+forecast.basis+'.');
 }else{
  empty('forecast',forecast?'Insufficient observations':'Forecast unavailable');
  show('forecastNote',forecast?(forecast.samples||0)+' of 5 eligible completions · '+Math.round(forecast.verifiedMinutes||0)+' of 60 observed available minutes.':'');
 }
 const history=d?.history||[];timeline=history.slice().reverse();plot();
 table('audit',['Time','Advice','5 min','Offer seen','Display','Source','Reason'],history.map(l=>[time(l.at),label(l.action),pct(l.p5),l.outcome==null?'Unscored':l.outcome?'Yes':'No',l.display||'Unconfirmed',l.source,l.reason]));
 table('decisions',['Time','Advice','Offer','ETA','Return','State','Recorded pay','Actual time','Next offer¹','Reason'],d?.decisions?.map(l=>[time(l.at),l.action,money(l.payout),mins(l.eta),mins(l.returnMinutes),l.state,money(l.paid),mins(l.actual),money(l.nextOffer),l.reason]));
 if(d?.decisions?.length)add($('decisions'),'p','¹ First captured offer during a skipped trip’s quoted duration. It cannot establish what you would have earned.');
 table('zones',['Area','Travel','Exposure','Est. gain'],e?.candidates?.map(z=>[z.zone,mins(z.travel),mins(z.minutes),money(z.advantage)]),'No measured relocation candidate.');
 if(e?.heatmap)add($('zones'),'p','Map scan · '+time(e.heatmap.capturedAt)+' · '+e.heatmap.matches.length+' local matches');
 const merchants=clear('merchants'),ms=s?.merchantStats||[];
 if(!ms.length)add(merchants,'p','No merchant data.');
 for(const m of ms.slice(0,7)){add(merchants,'small',m.merchant+' · '+m.offers+' offers');add(add(merchants,'div',null,'meter'),'i').style.width=100*m.offers/ms[0].offers+'%'}
 table('feed',['Time','Merchant','Pay','State'],f?.offers?.slice(0,30).map(o=>[time(o.captured_at),o.merchant,money(o.payout),o.state]));
 table('chart',['Finished','Merchant','Pay'],s?.editableDeliveries?.slice(0,30).map(o=>[time(o.delivered_at||o.captured_at),o.merchant,money(o.payout)]));
 renderMap(n);
}
let busy=false;
async function refresh(){
 if(busy)return;
 const key=token();$('auth').hidden=!!key;$('exit').hidden=!key;
 if(!key){show('status','Use the same token as the rider app.');$('dash').hidden=true;return}
 busy=true;$('sync').disabled=true;
 try{
  const paths=['stats','settings?resource=intelligence','feed?hours=168','network?hours=2880'];
  const results=await Promise.allSettled(paths.map(async p=>{
   const r=await fetch('/api/'+p,{headers:{'x-capture-token':key},cache:'no-store',signal:AbortSignal.timeout(p.startsWith('network')?4000:10000)});
   if(!r.ok)throw Error(String(r.status));return r.json();
  }));
  if(results.some(x=>x.reason?.message==='401')){$('auth').hidden=false;$('dash').hidden=true;show('status','Check your Radar token.');return}
  const errors=['statistics','models','offers','map'].filter((x,i)=>results[i].status==='rejected');
  $('dash').hidden=false;
  render(...results.map(x=>x.value));
  show('status',(errors.length?'Unavailable · '+errors.join(', ')+' · ':'Updated · ')+time(Date.now())+' PT');
 }catch{show('status','Display error. Data may be stale.')}
 finally{busy=false;$('sync').disabled=false}
}
$('auth').onsubmit=ev=>{ev.preventDefault();localStorage.setItem('radar_token',$('key').value.trim());$('key').value='';refresh()};
$('exit').onclick=()=>{localStorage.removeItem('radar_token');location.reload()};
$('sync').onclick=refresh;
addEventListener('resize',plot);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
refresh();setInterval(()=>{if(!document.hidden)refresh()},30000);
