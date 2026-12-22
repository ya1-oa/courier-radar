// Virtualised canvas heatmap: draws only the visible elements, so a 300 × 300 matrix costs the same as a 30 × 30 one.
import {h,fill,showTip,hideTip} from './dom.js';
import {ramp} from './layers.js';
const RH=17;
export function matrixView(onPick){
 const canvas=h('canvas',{tabindex:0,role:'img'}),space=h('div'),box=h('div.matrix',{},space,canvas);
 let m=null,sel=null,kind='observed',hover=null;
 const geo=()=>({L:m.rowWidth||(m.rowCells?104:96),T:m.vertical?90:20,W:m.width});
 function draw(){
  if(!m||!box.isConnected)return;
  const {L,T,W}=geo(),w=box.clientWidth,hgt=box.clientHeight,dpr=devicePixelRatio||1,sx=box.scrollLeft,sy=box.scrollTop,c=canvas.getContext('2d'),css=getComputedStyle(document.documentElement),mono=css.getPropertyValue('--mono');
  canvas.width=w*dpr;canvas.height=hgt*dpr;canvas.style.width=w+'px';canvas.style.height=hgt+'px';c.setTransform(dpr,0,0,dpr,0,0);
  const j0=Math.floor(sx/W),j1=Math.min(m.cols.length-1,Math.floor((sx+w-L)/W)),i0=Math.floor(sy/RH),i1=Math.min(m.rows.length-1,Math.floor((sy+hgt-T)/RH));
  c.save();c.beginPath();c.rect(L,T,w-L,hgt-T);c.clip();c.font='10.5px '+mono;c.textAlign='center';
  for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
   const x=L+j*W-sx,y=T+i*RH-sy,v=m.value(i,j);
   if(v==null||v===0&&m.sparse){c.fillStyle='#3a434a';c.fillRect(x+W/2-1,y+RH/2-1,2,2);continue}
   const t=Math.max(0,Math.min(1,m.shade(i,j,v))),k=m.signed?'signed':m.colKind?.(j)||kind;
   c.fillStyle=ramp(k,t);c.fillRect(x,y,W-1,RH-1);
   const text=W>=30&&m.text(i,j,v);if(text){c.fillStyle=!m.signed&&t>.6?'#0c0f11':'#f3f6f7';c.fillText(text,x+W/2,y+12)}
  }
  const mark=(p,color)=>{if(!p)return;c.strokeStyle=color;c.lineWidth=1.5;c.strokeRect(L+p[1]*W-sx,T+p[0]*RH-sy,W-1,RH-1)};mark(hover,'#aab4ba');mark(sel,'#fff');c.restore();
  c.fillStyle='#8d979f';c.font='10.5px '+mono;c.textAlign='right';
  c.save();c.beginPath();c.rect(0,T,L,hgt-T);c.clip();
  for(let i=i0;i<=i1;i++){c.fillStyle=sel?.[0]===i||m.rowCells&&m.rowCells[i]===m.focus?'#fff':'#8d979f';c.fillText(m.rows[i],L-6,T+i*RH-sy+12)}c.restore();
  c.save();c.beginPath();c.rect(L,0,w-L,T);c.clip();
  for(let j=j0;j<=j1;j++){c.fillStyle=sel?.[1]===j||m.colCells&&m.colCells[j]===m.focus?'#fff':'#8d979f';const x=L+j*W-sx+W/2;
   if(m.vertical){if(W<24&&j%4)continue;c.save();c.translate(x+4,T-5);c.rotate(-Math.PI/2);c.textAlign='left';c.fillText(m.cols[j],0,0);c.restore()}else{c.textAlign='center';c.fillText(m.cols[j],x,13)}}
  c.restore();
 }
 const hit=e=>{if(!m)return null;const r=box.getBoundingClientRect(),{L,T,W}=geo(),x=e.clientX-r.left-L,y=e.clientY-r.top-T;if(x<0||y<0)return null;const j=Math.floor((x+box.scrollLeft)/W),i=Math.floor((y+box.scrollTop)/RH);return i<m.rows.length&&j<m.cols.length?[i,j]:null};
 box.addEventListener('scroll',draw,{passive:true});
 canvas.addEventListener('mousemove',e=>{const p=hit(e);if(String(p)!==String(hover)){hover=p;draw()}
  if(!p)return hideTip();const v=m.value(...p);showTip(e.clientX,e.clientY,h('b',v==null?'No observation':m.format?m.format(v):m.text(p[0],p[1],v)),h('div',m.rows[p[0]]+'  ×  '+m.cols[p[1]]))});
 canvas.addEventListener('mouseleave',()=>{hover=null;hideTip();draw()});
 const pick=p=>{if(!p)return;sel=p;const {W}=geo();
  if(p[0]*RH<box.scrollTop)box.scrollTop=p[0]*RH;if(p[1]*W<box.scrollLeft)box.scrollLeft=p[1]*W;draw();onPick(p)};
 canvas.addEventListener('click',e=>pick(hit(e)));
 canvas.addEventListener('keydown',e=>{const d={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[e.key];if(!d||!m)return;e.preventDefault();e.stopPropagation();
  const s=sel||[0,0];pick([Math.max(0,Math.min(m.rows.length-1,s[0]+d[0])),Math.max(0,Math.min(m.cols.length-1,s[1]+d[1]))])});
 new ResizeObserver(draw).observe(box);
 return {el:box,draw,set(next,k,keep){m=next;kind=k;if(!keep){sel=null;hover=null}if(!m)return;const {L,T,W}=geo();space.style.width=L+m.cols.length*W+'px';space.style.height=T+m.rows.length*RH+4+'px';canvas.setAttribute('aria-label',m.rows.length+' by '+m.cols.length+' matrix. Use arrow keys to read elements.');draw()},
  focus(cell){if(!m)return;m.focus=cell;const i=m.rowCells?.indexOf(cell)??-1;if(i>=0&&(i*RH<box.scrollTop||i*RH>box.scrollTop+box.clientHeight-100))box.scrollTop=Math.max(0,i*RH-40);draw()},get selected(){return sel},get matrix(){return m}};
}
