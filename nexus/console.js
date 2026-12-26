// The command line. It sends one line to the lab and draws the blocks that come back. It works nothing out itself.
import {h,s,fill,table} from './dom.js';
import {plot,dot} from './charts.js';
import {token} from './data.js';
import {money,fix,pct} from './format.js';
const QUICK=[['debrief','Debrief'],['plan','Plan'],['uber','Uber’s system'],['guarantee','Real pay'],['late','Late orders'],['dispatch','Waiting'],['hours','Hours'],['tips','Tips'],['scan','Scan'],['help','Help']];
const show={usd:v=>money(v),min:v=>fix(v,1),mi:v=>fix(v,2),pct:v=>pct(v,0),n:v=>fix(v,Number.isInteger(v)?0:1)};
function barChart(b){
 const f=show[b.unit]||show.n,lows=b.rows.flatMap(r=>[r.v,r.lo??r.v]),highs=b.rows.flatMap(r=>[r.v,r.hi??r.v]),lo=Math.min(0,...lows),hi=Math.max(0,...highs)||1,x=v=>100*(v-lo)/(hi-lo||1),picked=b.rows.some(r=>r.on);
 return h('figure.lbars',h('figcaption',b.title),b.rows.map(r=>h('div.lbar'+(picked&&!r.on?'.off':''),h('span',r.k),h('i',h('b',{style:'left:'+x(Math.min(0,r.v))+'%;width:'+Math.abs(x(r.v)-x(0))+'%'}),r.lo!=null&&h('u',{style:'left:'+x(r.lo)+'%;width:'+(x(r.hi)-x(r.lo))+'%'})),h('em',f(r.v)),r.note&&h('small',r.note))),b.note&&h('p.note',b.note));
}
function scatter(b){
 const all=b.pts.flat();if(!all.length)return null;const X=b.pts.map(p=>p[0]),Y=b.pts.map(p=>p[1]),x=[Math.min(...X),Math.max(...X)],y=[Math.min(0,...Y),Math.max(...Y)];
 return h('figure.chart',h('figcaption',b.title),plot({w:440,hgt:200,x,y,xFormat:String,yFormat:String,marks:(px,py)=>b.pts.map(p=>dot(px(p[0]),py(p[1]),'#3987e5',[b.x+' '+p[0],b.y+' '+p[1]],2.5))}),h('p.note',b.x+' runs across, '+b.y.toLowerCase()+' runs up.'));
}
const block=b=>b.t==='text'?h('p.say'+(b.tone?'.'+b.tone:''),b.v):b.t==='kv'?h('div.facts',b.title&&h('h3',b.title),b.rows.map(([k,v])=>h('div.row.long',h('span',k),h('b',v)))):b.t==='table'?h('div',h('h3',b.title),table(b.head,b.rows),b.note&&h('p.note',b.note)):b.t==='bars'?barChart(b):b.t==='steps'?h('div',h('h3',b.title),h('ol',b.items.map(x=>h('li',x)))):b.t==='scatter'?scatter(b):null;
export function createConsole({onUnauthorised,fetcher=(...a)=>fetch(...a)}){
 const out=h('div.out',{'aria-live':'polite'}),input=h('input',{id:'cmd',type:'text',autocomplete:'off',autocapitalize:'none',autocorrect:'off',spellcheck:'false',enterkeyhint:'go','aria-label':'Command',placeholder:'help'}),past=[];let at=0,started=false,busy=false;
 const link=c=>h('button.cmd',{type:'button',onclick:()=>run(c)},c);
 async function run(line,fresh=false){
  line=String(line||'').trim();if(!line||busy)return;
  if(line==='clear'){fill(out);return}
  busy=true;input.value='';if(line!=='brief'&&past.at(-1)!==line)past.push(line);at=past.length;
  const body=h('div',h('p.empty','Working on it…')),entry=h('article',h('h2.typed',h('span','>'),' '+(line==='brief'?'today':line)),body);out.append(entry);while(out.children.length>30)out.firstChild.remove();
  entry.scrollIntoView({block:'start'});
  try{
   const res=await fetcher('/api/network?resource=lab'+(fresh?'&fresh=1':'')+'&q='+encodeURIComponent(line),{headers:{'x-capture-token':token.get()},cache:'no-store',signal:AbortSignal.timeout(45000)});
   if(res.status===401){onUnauthorised();entry.remove();started=false;return}
   const r=await res.json();if(!res.ok)throw Error(r.error||'HTTP '+res.status);
   fill(body,h('h1',r.title),r.blocks.map(block),h('div.next',(r.next||[]).map(link)),h('p.stamp',r.orders+' orders over '+r.days+' days. Worked out in '+r.ms+' ms.'));
  }catch(e){fill(body,h('p.say.warn',e.name==='TimeoutError'?'That took too long.':/^(Failed to fetch|Load failed|NetworkError)/.test(e.message)?'No connection.':e.message+'.'),h('div.next',h('button.cmd',{type:'button',onclick:()=>{entry.remove();run(line,fresh)}},'Try again')))}
  finally{busy=false;if(entry.isConnected)entry.scrollIntoView({block:'start'})}
 }
 input.addEventListener('keydown',e=>{if(e.key!=='ArrowUp'&&e.key!=='ArrowDown'||!past.length)return;e.preventDefault();at=Math.max(0,Math.min(past.length,at+(e.key==='ArrowUp'?-1:1)));input.value=past[at]||''});
 const root=h('div.shell',h('div.quick',{role:'group','aria-label':'Common commands'},QUICK.map(([c,n])=>h('button',{type:'button',title:c,onclick:()=>run(c)},n))),out,h('form.prompt',{onsubmit:e=>{e.preventDefault();run(input.value)}},h('label',{for:'cmd'},'>'),input,h('button',{type:'submit'},'Run')));
 return {root,run,open:()=>root,shown(){if(!started&&token.get()){started=true;run('brief')}}};
}
