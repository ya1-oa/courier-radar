// The live model readout. Every number is the server model's own: its logged estimates for this wait, and its rerun with
// more silent minutes added. Between runs the screen moves along that rerun, because no offer has come in yet.
const M=60000,LINES=[['#3987e5','Here'],['#d95926','Last 45 min'],['#2fb3a3','This time of day']];
const pct=(v,d=1)=>(100*v).toFixed(d)+'%',cash=v=>'$'+v.toFixed(2),clock=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
export const GAIN=.5;
export function at(outlook,now){
 // The estimate at this second, between two of the model's own steps.
 const s=outlook.steps,k=Math.max(0,(now-Date.parse(outlook.asOf))/M),i=Math.min(s.length-1,Math.floor(k/5)),a=s[i],b=s[i+1]||a,f=b===a?0:Math.min(1,(k-a.k)/(b.k-a.k)),mix=(x,y)=>x+(y-x)*f;
 return {k,p5:mix(a.p5,b.p5),models:a.models.map((m,j)=>mix(m,b.models[j])),stay:a.stay==null?null:mix(a.stay,b.stay),go:a.go};
}
export function suggestion(outlook){
 const s=outlook?.steps[0];if(!s||s.stay==null)return null;
 if(outlook.moveIn===0&&s.go.strong)return {advice:'GO',target:s.go,reason:cash(s.go.worth-s.stay)+' better over the next hour, with the '+s.go.trip+' min ride counted.'};
 if(outlook.moveIn>0)return {advice:'STAY',reason:'If nothing comes by '+clock(Date.parse(outlook.asOf)+outlook.moveIn*M)+', moving starts to pay.'};
 return {advice:'STAY',reason:outlook.moveIn===0?'Another spot looks slightly better, but on thin evidence.':'Nothing nearby beats waiting here for the next 30 min.'};
}
function chart(o,history,now){
 const W=308,H=112,L=30,R=6,T=8,B=16,from=-30,to=30,t0=Date.parse(o.asOf);
 const past=history.filter(h=>h.models?.length===3&&h.now!=null).map(h=>({m:(Date.parse(h.at)-now)/M,v:[...h.models,h.now]})).filter(h=>h.m>=from&&h.m<0).sort((a,b)=>a.m-b.m);
 const cur=at(o,now),next=[{m:0,v:[...cur.models,cur.p5]},...o.steps.map(s=>({m:s.k-(now-t0)/M,v:[...s.models,s.p5]})).filter(s=>s.m>0&&s.m<=to)];
 const all=[...past,...next].flatMap(x=>x.v),pad=Math.max(.01,(Math.max(...all)-Math.min(...all))*.2),lo=Math.max(0,Math.min(...all)-pad),hi=Math.max(...all)+pad;
 const X=m=>L+(W-L-R)*(m-from)/(to-from),Y=v=>T+(H-T-B)*(1-(v-lo)/(hi-lo)),line=(pts,j)=>pts.map((p,i)=>(i?'L':'M')+X(p.m).toFixed(1)+' '+Y(p.v[j]).toFixed(1)).join('');
 const joined=past.length?[...past,next[0]]:[],style=j=>j===3?'stroke="#fff" stroke-width="2.2"':'stroke="'+LINES[j][0]+'" stroke-width="1.4"';
 return '<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Chance of an offer within five minutes, last 30 and next 30 minutes">'+
  [lo+(hi-lo)*.1,(lo+hi)/2,hi-(hi-lo)*.1].map(v=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+Y(v)+'" y2="'+Y(v)+'" stroke="#232a2f"/><text x="'+(L-4)+'" y="'+(Y(v)+3)+'" text-anchor="end">'+pct(v,0)+'</text>').join('')+
  '<line x1="'+X(0)+'" x2="'+X(0)+'" y1="'+T+'" y2="'+(H-B)+'" stroke="#8d979f" stroke-dasharray="2 3"/>'+
  [0,1,2,3].map(j=>'<path fill="none" d="'+line(joined,j)+'" '+style(j)+'/><path fill="none" stroke-dasharray="3 3" d="'+line(next,j)+'" '+style(j)+'/><circle cx="'+X(0)+'" cy="'+Y(next[0].v[j])+'" r="'+(j===3?3.5:2.4)+'" fill="'+(j===3?'#fff':LINES[j][0])+'"/>').join('')+
  '<text x="'+L+'" y="'+(H-4)+'">30 min ago</text><text x="'+X(0)+'" y="'+(H-4)+'" text-anchor="middle">now</text><text x="'+(W-R)+'" y="'+(H-4)+'" text-anchor="end">if quiet</text></svg>';
}
const bar=(name,v,top,best)=>'<div class="worth'+(best?' best':'')+'"><span>'+name+'</span><i><b style="width:'+Math.max(2,100*v/top)+'%"></b></i><em>'+cash(v)+'</em></div>';
export function liveHtml(o,history,now,safe){
 const c=at(o,now),go=c.go,top=Math.max(c.stay||0,go?.worth||0,1);
 return '<div class="big"><b>'+pct(c.p5,3)+'</b><span>chance of an offer in the next 5 min</span></div>'+chart(o,history,now)+
  '<div class="keys">'+LINES.map(([color,name],j)=>'<span><i style="background:'+color+'"></i>'+name+' <b>'+pct(c.models[j])+'</b></span>').join('')+'<span><i style="background:#fff"></i>Combined</span></div>'+
  (c.stay==null?'':'<div class="worths"><small>Expected in the next hour</small>'+bar('Stay here',c.stay,top,!go||c.stay>=go.worth)+(go?bar('Go to '+safe(go.zone)+', '+go.trip+' min',go.worth,top,go.worth>c.stay):'')+'</div>')+(()=>{const age=Math.max(0,Math.round((now-Date.parse(o.asOf))/1000)),wait=Math.max(0,60-age);return '<div class="run"><i><b style="width:'+Math.min(100,age/.6)+'%"></b></i><small>'+(wait?'Model reruns in '+wait+' s':'Rerunning')+'</small></div>'})()+(o.strong?'':'<small>Few offers recorded here, so this leans on your overall history.</small>');
}
