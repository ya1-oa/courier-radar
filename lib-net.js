// The network itself, in plain arithmetic. The server predicts with it and the terminal draws it, so the picture is the model.
export const CONTEXT=7,TASKS=['arrival','offer','duration'],STEP=1/4096;
export function layout(arch){
 // Same order as layers() in ml/radar_ml/train.py.
 const out=[],dense=(part,name,i,n,k)=>out.push({part,name,index:i,inputs:n,outputs:k});
 for(const e of arch.shared?['shared']:TASKS){let n=CONTEXT;arch.encoder.forEach((k,i)=>{dense('encoder',e,i,n,k);n=k})}
 for(const t of TASKS){const n=arch.encoder.at(-1)+arch.inputs[t]-CONTEXT;dense('head',t,0,n,arch.head);dense('head',t,1,arch.head,1)}
 return out;
}
export function decode(arch,text){
 const bytes=typeof Buffer!=='undefined'?Buffer.from(text,'base64'):Uint8Array.from(atob(text),c=>c.charCodeAt(0)),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let at=0;const take=n=>Float64Array.from({length:n},()=>{const v=view.getInt16(at,true)*STEP;at+=2;return v});
 const layers=layout(arch).map(l=>({...l,w:take(l.inputs*l.outputs),b:take(l.outputs)}));
 if(at!==bytes.byteLength)throw Error('Weight count does not match the architecture');
 return layers;
}
const dense=(l,x,tanh)=>Array.from({length:l.outputs},(_,j)=>{let s=l.b[j];for(let i=0;i<l.inputs;i++)s+=l.w[j*l.inputs+i]*x[i];return tanh?Math.tanh(s):s});
export function forward(layers,arch,kind,z,trace=null){
 let h=z.slice(0,CONTEXT);
 for(const l of layers.filter(l=>l.part==='encoder'&&l.name===(arch.shared?'shared':kind))){h=dense(l,h,true);trace?.push({layer:l,values:h})}
 const [a,b]=layers.filter(l=>l.part==='head'&&l.name===kind);
 h=dense(a,[...h,...z.slice(CONTEXT)],true);trace?.push({layer:a,values:h});
 const out=dense(b,h,false);trace?.push({layer:b,values:out});return out[0];
}
