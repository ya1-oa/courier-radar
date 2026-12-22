// Small SVG charts. One axis each, units in the title, hover values on every mark.
import {h,s,showTip,hideTip} from './dom.js';
export const SERIES=['#3987e5','#d95926','#199e70','#c98500'];
const nice=(lo,hi,n=4)=>{const raw=(hi-lo)/n||1,p=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].find(k=>k*p>=raw)*p,out=[];for(let v=Math.ceil(lo/step-1e-9)*step;v<=hi+step*1e-6;v+=step)out.push(Math.abs(v)<step*1e-6?0:v);return out};
export function frame({title,note,legend,empty,wide},draw){
 const box=h('figure.chart'+(wide?'.wide':''),h('figcaption',title),legend&&h('div.legend',legend.map(([c,n,shape])=>h('span',h('i'+(shape?'.'+shape:''),{style:'--c:'+c}),n))));
 if(empty)box.append(h('p.empty',empty));else{const plot=h('div.plot');box.append(plot);plot.append(draw());}
 if(note)box.append(h('p.note',note));return box;
}
export function plot({w=440,hgt=170,x,y,xTicks,xFormat=String,yFormat=String,marks,hover}){
 const L=44,R=10,T=8,B=20,X=v=>L+(w-L-R)*(v-x[0])/((x[1]-x[0])||1),Y=v=>T+(hgt-T-B)*(1-(v-y[0])/((y[1]-y[0])||1));
 const svg=s('svg',{viewBox:'0 0 '+w+' '+hgt,role:'img'});
 for(const v of nice(...y))svg.append(s('line',{x1:L,x2:w-R,y1:Y(v),y2:Y(v),class:'grid'}),s('text',{x:L-6,y:Y(v)+3.5,'text-anchor':'end'},yFormat(v)));
 const ticks=xTicks||nice(...x,5);
 ticks.forEach((v,i)=>svg.append(s('text',{x:X(v),y:hgt-5,'text-anchor':X(v)>w-40?'end':i===0&&X(v)<L+14?'start':'middle'},xFormat(v))));
 svg.append(...[marks(X,Y,{L,R,T,B,w,hgt})].flat(9).filter(Boolean));
 if(hover?.length){
  const line=s('line',{y1:T,y2:hgt-B,class:'cross',visibility:'hidden'});svg.append(line);
  svg.addEventListener('mousemove',e=>{const r=svg.getBoundingClientRect(),px=(e.clientX-r.left)*w/r.width;let best=hover[0];for(const p of hover)if(Math.abs(X(p.x)-px)<Math.abs(X(best.x)-px))best=p;
   line.setAttribute('x1',X(best.x));line.setAttribute('x2',X(best.x));line.setAttribute('visibility','visible');showTip(e.clientX,e.clientY,best.text.map(t=>h('div',t)))});
  svg.addEventListener('mouseleave',()=>{line.setAttribute('visibility','hidden');hideTip()});
 }
 return svg;
}
export const path=(pts,X,Y,attrs)=>s('path',{d:pts.map((p,i)=>(i&&!p.gap?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join(''),fill:'none','stroke-width':2,...attrs});
export const band=(pts,X,Y,color)=>s('path',{d:pts.map((p,i)=>(i?'L':'M')+X(p[0])+' '+Y(p[1])).join('')+pts.slice().reverse().map(p=>'L'+X(p[0])+' '+Y(p[2])).join('')+'Z',fill:color,'fill-opacity':.22});
export const dot=(x,y,color,lines,r=4)=>s('circle',{cx:x,cy:y,r,fill:color,stroke:'#101417','stroke-width':1.5,onmousemove:e=>{e.stopPropagation();showTip(e.clientX,e.clientY,lines.map(t=>h('div',t)))},onmouseleave:hideTip});
