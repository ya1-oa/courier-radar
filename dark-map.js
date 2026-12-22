// Only style the base tiles. Radar data layers are added later with their original colours.
export function nightStyle(style){
 const layers=style.layers.flatMap(l=>{
  const paint={...l.paint},id=l.id.toLowerCase(),source=l['source-layer']||'';
  if(l.type==='background')paint['background-color']='#10181f';
  else if(l.type==='fill'){
   delete paint['fill-pattern'];
   paint['fill-color']=source==='water'?'#072337':source==='building'?'#232e38':
    /park|wood|grass|forest|green/.test(id)?'#142c27':'#151e26';
   if('fill-outline-color' in paint)paint['fill-outline-color']='#283641';
  }else if(l.type==='line'){
   paint['line-color']=source==='waterway'?'#184562':/casing|case|outline/.test(id)?'#101820':
    /motorway|trunk|primary/.test(id)?'#586471':/secondary|tertiary/.test(id)?'#435566':'#334250';
   delete paint['line-pattern'];
  }else if(l.type==='symbol'){
   if(!l.layout?.['text-field'])return [];
   paint['text-color']=source==='place'?'#edf3f7':'#bccbd5';paint['text-halo-color']='#111b23';paint['text-halo-width']=1.6;
  }else return [];
  return [{...l,paint}];
 });
 return {...style,layers};
}
export async function darkBase(){
 try{
  const response=await fetch('https://tiles.openfreemap.org/styles/positron',{signal:AbortSignal.timeout(4000)});
  if(!response.ok)throw Error();
  const style=await response.json();
  if(!style.layers?.length)throw Error();
  return nightStyle(style);
 }catch{
  // The base style document can fail separately from the vector tile service.
  return {version:8,sources:{base:{type:'vector',url:'https://tiles.openfreemap.org/planet'}},layers:[
   {id:'night',type:'background',paint:{'background-color':'#10181f'}},
   {id:'water',type:'fill',source:'base','source-layer':'water',paint:{'fill-color':'#072337'}},
   {id:'roads',type:'line',source:'base','source-layer':'transportation',paint:{'line-color':'#435566','line-width':1.5}}
  ]};
 }
}
