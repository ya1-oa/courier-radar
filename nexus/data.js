// Data acquisition. Each resource has one request in flight at most, its own cadence, and an explicit age.
const TOKEN='radar_token';
export const token={get:()=>localStorage.getItem(TOKEN),set:v=>localStorage.setItem(TOKEN,v),clear:()=>localStorage.removeItem(TOKEN)};
export const RESOURCES={
 pulse:{path:'network?resource=pulse',timeout:8000,every:()=>15000,stale:60000,label:'Pulse'},
 live:{path:'network?resource=live',timeout:20000,every:s=>s.shift?60000:300000,stale:180000,label:'Decision model'},
 history:{path:'network?resource=history',timeout:45000,every:()=>300000,stale:900000,label:'90-day history'},
 neural:{path:'network?resource=neural',timeout:45000,every:()=>1800000,stale:5400000,label:'Neural network'},
 stats:{path:'stats',timeout:30000,every:()=>600000,stale:1800000,label:'Statistics'}
};
export function createClient({onData,onStatus,onUnauthorised,fetcher=(...a)=>fetch(...a)}){
 const state=Object.fromEntries(Object.keys(RESOURCES).map(k=>[k,{busy:false,at:null,tried:0,ms:null,error:null,failures:0,count:0}])),log=[];
 let shift=false,timer=null,last=null,stopped=true,epoch=0;
 async function load(name,fresh=false){
  const s=state[name],r=RESOURCES[name],key=token.get(),run=epoch;
  if(s.busy||!key||stopped)return;
  s.busy=true;s.tried=Date.now();onStatus(name);
  const start=performance.now();let bytes=null;
  try{
   const res=await fetcher('/api/'+r.path+(fresh&&name==='history'?'&fresh=1':''),{headers:{'x-capture-token':key},cache:'no-store',signal:AbortSignal.timeout(r.timeout)});
   if(run!==epoch)return;
   if(res.status===401){stop();onUnauthorised();return}
   if(!res.ok)throw Error('HTTP '+res.status);
   const text=await res.text();bytes=text.length;const data=JSON.parse(text);
   if(run!==epoch)return;
   s.at=Date.now();s.error=null;s.count++;s.failures=0;
   if(name==='live')shift=!!data.shift;
   if(name==='pulse')react(data);
   onData(name,data);
  }catch(error){
   if(run!==epoch)return;
   s.error=error.name==='TimeoutError'?'Timed out':/^HTTP/.test(error.message)?error.message:'Unreachable';s.failures++;
  }finally{
   if(run===epoch){s.busy=false;s.ms=performance.now()-start;log.push({name,at:Date.now(),ms:s.ms,bytes,error:s.error});if(log.length>60)log.shift();onStatus(name)}
  }
 }
 // The pulse is five one-row reads. The model is re-read early only when a new row really exists.
 function react(p){
  shift=!!p.shift&&!p.shift.ended_at;
  const key=[p.offer?.id,p.offer?.state,p.event?.id,p.shift?.id,p.shift?.ended_at,p.run?.id].join('|');
  if(last!==null&&key!==last&&Date.now()-state.live.tried>10000)load('live');
  last=key;
 }
 function tick(){
  if(document.hidden)return;
  for(const [name,r] of Object.entries(RESOURCES)){
   const s=state[name],wait=s.error?Math.min(300000,15000*2**Math.min(4,s.failures)):r.every({shift});
   if(!s.busy&&Date.now()-s.tried>=wait)load(name);
  }
 }
 function start(){if(!stopped)return;stopped=false;epoch++;last=null;for(const s of Object.values(state))Object.assign(s,{busy:false,tried:0,at:null,error:null,failures:0});state.stats.tried=Date.now()-RESOURCES.stats.every()+4000;tick();timer=setInterval(tick,1000)}
 function stop(){stopped=true;epoch++;clearInterval(timer);for(const s of Object.values(state))s.busy=false}
 return {state,log,start,stop,load,tick,freshness:(name,now=Date.now())=>{const s=state[name];return s.at==null?s.error?'failed':'waiting':now-s.at>RESOURCES[name].stale?'stale':'current'}};
}
