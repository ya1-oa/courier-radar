// Text always goes through textContent, so merchant names can never become markup.
export const $=id=>document.getElementById(id);
export function h(tag,props,...children){
 const [name,...cls]=tag.split('.'),el=document.createElement(name||'div');if(cls.length)el.className=cls.join(' ');
 if(props!=null&&(typeof props!=='object'||props instanceof Node||Array.isArray(props))){children.unshift(props);props=null}
 for(const [k,v] of Object.entries(props||{})){
  if(v==null||v===false)continue;
  if(k.startsWith('on'))el.addEventListener(k.slice(2),v);else if(k==='style')el.style.cssText=v;else el.setAttribute(k,v===true?'':v);
 }
 el.append(...children.flat(9).filter(c=>c!=null&&c!==false));return el;
}
const NS='http://www.w3.org/2000/svg';
export function s(tag,attrs={},...children){
 const el=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))if(v!=null){if(k.startsWith('on'))el.addEventListener(k.slice(2),v);else el.setAttribute(k,v)}
 el.append(...children.flat(9).filter(c=>c!=null&&c!==false));return el;
}
export const fill=(el,...c)=>{el.replaceChildren(...c.flat(9).filter(x=>x!=null&&x!==false));return el};
export const row=(k,v,cls)=>h('div.row'+(cls?'.'+cls:''),h('span',k),h('b',v??'—'));
export const chip=kind=>h('i.kind.'+kind,{title:kind});
export function table(head,rows,{empty='Nothing recorded yet.',onrow,selected}={}){
 if(!rows.length)return h('p.empty',empty);
 return h('div.tablewrap',h('table',h('thead',h('tr',head.map(x=>h('th',x)))),h('tbody',rows.map((r,i)=>h('tr',{class:(onrow?'pick ':'')+(selected===i?'on':''),onclick:onrow&&(()=>onrow(i))},r.map(c=>h('td',c??'—')))))));
}
const tip=()=>$('tip');
export function showTip(x,y,...content){
 const el=fill(tip(),...content);el.hidden=false;const r=el.getBoundingClientRect();
 el.style.left=Math.max(4,Math.min(innerWidth-r.width-6,x+14))+'px';el.style.top=(y+18+r.height>innerHeight?Math.max(4,y-r.height-12):y+16)+'px';
}
export const hideTip=()=>{tip().hidden=true};
