// Motion and the readout over the map. It only ever shows text the app already has, and it stands still when the phone asks for less motion.
const still=()=>globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches||document.hidden,GLYPHS='01<>/\\|=+*#%$ABCDEF';
// Text resolves left to right when it changes. The real text is always the last thing written.
export function watchText(el){
 if(!el)return;let shown=el.textContent,frame=0,own='';
 new MutationObserver(()=>{
  const next=el.textContent;if(next===own||next===shown)return;
  shown=next;cancelAnimationFrame(frame);if(still()||!next)return;
  const t0=performance.now(),step=t=>{const f=Math.min(1,(t-t0)/320),n=Math.floor(next.length*f);
   own=f<1?next.slice(0,n)+[...next.slice(n)].map((c,i)=>c===' '||i>7?c:GLYPHS[Math.random()*GLYPHS.length|0]).join(''):next;el.textContent=own;if(f<1)frame=requestAnimationFrame(step)};
  frame=requestAnimationFrame(step);
 }).observe(el,{childList:true,characterData:true,subtree:true});
}
// Money rolls from the old total to the new one.
export function watchMoney(el){
 if(!el)return;const read=t=>{const m=/^(\D*)([\d,]+\.\d\d)$/.exec(t);return m?[m[1],Number(m[2].replace(/,/g,''))]:null};let last=read(el.textContent),frame=0,own='',goal=el.textContent;
 new MutationObserver(()=>{
  const text=el.textContent;if(text===own||text===goal)return;
  const from=last,to=read(text);goal=text;last=to;cancelAnimationFrame(frame);if(!from||!to||from[1]===to[1]||still())return;
  const t0=performance.now(),step=t=>{const f=Math.min(1,(t-t0)/800),e=1-(1-f)**3;own=f<1?to[0]+(from[1]+(to[1]-from[1])*e).toFixed(2):text;el.textContent=own;if(f<1)frame=requestAnimationFrame(step)};
  frame=requestAnimationFrame(step);el.classList.add('up');setTimeout(()=>el.classList.remove('up'),1200);
 }).observe(el,{childList:true,characterData:true,subtree:true});
}
const lines=[];
// The last two things Radar really did, with the time it did them.
export function log(text){
 const box=document.querySelector('#hud ol');if(!box||!text||lines[0]?.text===text&&Date.now()-lines[0].at<2000)return;
 lines.unshift({text,at:Date.now()});lines.length=Math.min(lines.length,2);
 box.replaceChildren(...lines.map((l,i)=>{const li=document.createElement('li'),t=document.createElement('time');t.textContent=new Date(l.at).toLocaleTimeString([],{hour12:false});li.append(t,' '+l.text);if(!i)li.className='new';return li}));
}
export function hud(head,sub){
 const box=document.getElementById('hud');if(!box)return;const [b,s]=box.children;
 if(b.textContent!==head)b.textContent=head;if(s.textContent!==sub)s.textContent=sub;
}
// One band of light across the top bar and the main button when something happened.
export function sheen(){
 if(still())return;for(const el of document.querySelectorAll('.app-header,.quick-next')){el.classList.remove('sheen');void el.offsetWidth;el.classList.add('sheen');setTimeout(()=>el.classList.remove('sheen'),1100)}
}
