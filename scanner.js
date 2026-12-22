import {inspectUberScreen} from './lib-screen.js';
const $=id=>document.getElementById(id);
export function redNearLabel(data,width,height,{x0,y0,x1,y1}){
 // A red restaurant pin can sit beside, above or below its label. Reject orange fields.
 const r=width*.075,mid=(x0+x1)/2,step=Math.max(1,Math.floor(width/500));
 const boxes=[[x0-r,y0-r*.45,x0,y1+r*.45],[x1,y0-r*.45,x1+r,y1+r*.45],
  [mid-r*.65,y1,mid+r*.65,y1+r*1.4],[mid-r*.65,y0-r*1.4,mid+r*.65,y0]];
 for(const [l,t,right,bottom] of boxes){
  let n=0;
  for(let y=Math.max(0,t|0);y<Math.min(height,bottom);y+=step){
   for(let x=Math.max(0,l|0);x<Math.min(width,right);x+=step){
    const i=(y*width+x)*4;
    if(data[i]>155&&data[i+1]<60&&data[i+2]>28&&data[i+2]<115&&data[i+2]>data[i+1]+20)n++;
   }
  }
  if(n*step*step>width*width*.00065)return true;
 }
 return false;
}

async function recognise(file){
 const iframe=$('ocrFrame'),id=crypto.randomUUID();
 const result=await new Promise((resolve,reject)=>{
  const end=(r)=>{clearTimeout(timer);removeEventListener('message',receive);iframe.src='about:blank';r?.text?resolve(r):reject(Error('Reader unavailable. Paste text from Photos or use your Shortcut.'))};
  const timer=setTimeout(()=>end(),40000);
  function receive(ev){if(ev.source===iframe.contentWindow&&ev.data?.id===id)end(ev.data)}
  addEventListener('message',receive);
  iframe.onload=()=>{iframe.onload=null;iframe.contentWindow.postMessage({file,id},'*')};
  iframe.src='/ocr.html';
 });
 const image=await createImageBitmap(file);
 const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
 const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);image.close();
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
 return {...result,red:result.lines.filter(l=>l.bbox&&redNearLabel(pixels,canvas.width,canvas.height,l.bbox)).map(l=>l.text.trim())};
}
export function installScanner({api,getLocation,refresh,notice}){
 const reader=$('reader'),field=$('screenText'),kind=$('screenType'),btn=$('saveScan'),status=$('scanNotice'),file=$('screenFile');
 let reading=false,consumed=false;
 function preview(){
  const map=kind.value==='heatmap',screen=inspectUberScreen(field.value),o=screen.parsed;
  $('pinList').hidden=!map;
  btn.textContent=map?'Save map':'Save offer';
  btn.disabled=consumed||reading||!(map?field.value.trim():screen.kind==='offer');
  $('scanPreview').textContent=map?'Check any red pins against your map.':o?
    '$'+o.payout.toFixed(2)+' · '+o.miles+' mi · '+o.etaMinutes+' min · '+(o.merchant||'Unknown merchant')+' → '+(o.destinationText||'Unknown drop-off'):
    'Include the offer amount, minutes, miles and Accept label.';
 }
 $('scanOpen').onclick=()=>{
  if(!reading){consumed=false;field.value='';status.textContent='';file.value='';$('pinList').replaceChildren();kind.value=$('idleCTA').textContent==='Scan map'&&!$('idleCTA').hidden?'heatmap':'offer'}
  preview();reader.showModal();
 };
 field.oninput=()=>{if(/finding (trips|deliveries)|you['’]re online/i.test(field.value)&&inspectUberScreen(field.value).kind==='unknown')kind.value='heatmap';preview()};
 kind.onchange=preview;
 file.onchange=async()=>{
  const f=file.files[0];if(!f)return;
  field.value='';$('pinList').replaceChildren();reading=true;file.disabled=true;field.disabled=true;preview();
  status.textContent='Reading on this device…';
  try{
   if(f.size>16000000)throw Error('Choose a screenshot under 16 MB.');
   const r=await recognise(f);field.value=r.text;
   if(/finding (trips|deliveries)|you['’]re online/i.test(r.text))kind.value='heatmap';
   else if(inspectUberScreen(r.text).kind==='offer')kind.value='offer';
   for(const label of r.red.slice(0,14)){
    const el=document.createElement('label'),c=document.createElement('input');
    c.type='checkbox';c.value=label;el.append(c,' Red pin · '+label);$('pinList').append(el);
   }
   status.textContent='Review the text, then save.';
  }catch(e){status.textContent=e.message}
  finally{file.disabled=false;field.disabled=false;reading=false;preview()}
 };
 btn.onclick=async()=>{
  if(btn.disabled)return;if(!localStorage.getItem('radar_token')){status.textContent='Add your capture token in Settings before saving.';return}
  btn.disabled=true;reading=true;status.textContent='Saving…';
  const map=kind.value==='heatmap',text=field.value,redLabels=[...$('pinList').querySelectorAll(':checked')].map(x=>x.value);
  try{
   const fix=await getLocation(true).catch(()=>null);
   const result=await api('/api/capture',{method:'POST',body:JSON.stringify({text,heatmap:map,redLabels,visual:!!file.files.length,...(fix?.accuracy<=100?fix:{})})});
   if(!result.persisted)throw Error('Save unconfirmed. Check history.');
   consumed=true;reader.close();notice(result.message||result.label);await refresh();
  }catch(e){status.textContent=e.message}
  finally{reading=false;preview()}
 };
}
