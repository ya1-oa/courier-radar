// The other two networks. "Where" says how strongly a spot draws orders, "value" how long an order will take. Both were
// trained in Rust and work beside the math with a minority say. On past days "where" made the forecast better; "value" has
// not been shown to beat Uber's own estimate yet.
import {numbers,run} from './lib-when.js';
export const WHERE_SAY=.25,WHERE_LIMIT=.2,VALUE_SAY=.3;
export function prepareWhere(row){
 const a=row?.artifact;if(!a||a.version!==1||!a.grid)return null;
 const b=Buffer.from(a.grid,'base64'),grid=Array.from(b,(_,i)=>b.readInt8(i)/32),n=2*a.side+1;if(grid.length!==a.times.length*n*n)throw Error('Where grid has the wrong size');
 return {...a,grid,n,id:row.version};
}
const hourOf=t=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).formatToParts(t).map(x=>[x.type,x.value]));return +p.hour+p.minute/60};
// Pull of a spot against where the rider usually is, on a log scale. Null off the grid.
export function pull(m,point,now){
 if(!m||point?.lat==null||point?.lng==null)return null;
 const y=(point.lat-m.home[0])/m.step[0]+m.side,x=(point.lng-m.home[1])/m.step[1]+m.side;if(!(y>=0&&x>=0&&y<=m.n-1&&x<=m.n-1))return null;
 const h=hourOf(now),t=m.times.reduce((b,v,i)=>Math.abs(v-h)<Math.abs(m.times[b]-h)?i:b,0),i=Math.min(m.n-2,Math.floor(y)),j=Math.min(m.n-2,Math.floor(x)),v=y-i,u=x-j,g=(a,b)=>m.grid[(t*m.n+a)*m.n+b];
 return (1-v)*((1-u)*g(i,j)+u*g(i,j+1))+v*((1-u)*g(i+1,j)+u*g(i+1,j+1))-m.usual;
}
// Times the rate everywhere else. Never more than a fifth either way.
export const spotFactor=(m,point,now,say=WHERE_SAY)=>{const p=pull(m,point,now);return p==null?1:Math.exp(Math.max(-WHERE_LIMIT,Math.min(WHERE_LIMIT,say*p)))};
export function prepareValue(row){
 const a=row?.artifact;if(!a||a.version!==1||!a.nets?.length)return null;
 const t=numbers(a.table),m={...a,id:row.version,table:Array.from({length:7},(_,d)=>t.slice(24*d,24*d+24)),nets:a.nets.map(p=>({inputs:a.at.length,hidden:a.hidden,p:numbers(p)}))};
 for(const [x,want] of a.probe)if(!(Math.abs(minutesOf(m,x)-want)<.3))throw Error('Value model failed its self-check');
 return m;
}
export function minutesOf(m,x){
 const z=m.at.map((i,k)=>Math.max(-4,Math.min(4,(x[i]-m.mean[k])/m.std[k])));
 return m.middle+10*m.nets.reduce((s,n)=>s+run(n,z),0)/m.nets.length;
}
// Uber's minutes and the network's, mixed. An unusual card, such as shopping, keeps Uber's.
export function orderMinutes(m,{payout,miles,etaMinutes,stackCount=1,isShop},now,say=VALUE_SAY){
 const quote=Number(etaMinutes);if(!m||!(quote>0)||!(payout>0)||miles==null||!Number.isFinite(+miles)||isShop||+miles>8)return {minutes:quote,net:null,say:0};
 const h=hourOf(now),a=h*Math.PI/12,day=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',weekday:'short'}).format(now));
 const net=minutesOf(m,[0,+miles,Math.max(1,stackCount||1)-1,Math.log(payout),0,Math.sin(a),Math.cos(a),Math.sin(2*a),Math.cos(2*a),day>=4?1:0,m.table[day][Math.floor(h)],0]);
 // Far from Uber's own number, the network is the one more likely to be wrong.
 const kept=Math.max(quote*.6,Math.min(quote*1.6,net));
 return {minutes:+(quote+say*(kept-quote)).toFixed(1),net:+net.toFixed(1),say};
}
