// Short tones made on the phone, so there is nothing to download. They only play while Radar is open.
const KEY='radar_sound';let ctx=null;
export const soundOn=()=>{try{return localStorage.getItem(KEY)!=='0'}catch{return true}};
export const setSound=on=>{try{localStorage.setItem(KEY,on?'1':'0')}catch{}};
// [frequency Hz, start s, length s, wave]. Rising is good news, falling is a skip, two even pulses ask for a move.
export const TONES={
 tap:[[880,0,.035,'triangle']],
 offer:[[660,0,.09],[660,.13,.09]],
 take:[[587,0,.09],[784,.1,.09],[1175,.2,.18]],
 skip:[[523,0,.12],[349,.14,.2]],
 accept:[[659,0,.08],[988,.09,.14]],
 pickup:[[784,0,.06],[784,.09,.1]],
 finish:[[784,0,.08],[988,.08,.08],[1175,.16,.08],[1568,.24,.26]],
 lock:[[1319,0,.05],[1760,.07,.05],[1319,.14,.05],[2093,.21,.22]],
 move:[[494,0,.11,'triangle'],[494,.2,.11,'triangle'],[740,.4,.2,'triangle']],
 error:[[196,0,.12,'square'],[165,.15,.2,'square']]};
function context(){
 const C=globalThis.AudioContext||globalThis.webkitAudioContext;if(!C)return null;
 // Ambient: mixes with music and navigation, and follows the iPhone's silent switch.
 if(!ctx){try{if(navigator.audioSession)navigator.audioSession.type='ambient'}catch{}ctx=new C()}
 return ctx;
}
// Two short echoes and a soft top end, so the tones sound like one instrument in a room.
let room=null;
function output(c){
 if(room)return room;
 room=c.createGain();const soft=c.createBiquadFilter(),wait=c.createDelay(.5),back=c.createGain(),wet=c.createGain();
 soft.type='lowpass';soft.frequency.value=5200;wait.delayTime.value=.11;back.gain.value=.32;wet.gain.value=.3;
 room.connect(soft);soft.connect(c.destination);soft.connect(wait);wait.connect(back);back.connect(wait);wait.connect(wet);wet.connect(c.destination);
 return room;
}
// iPhone only allows sound after a touch, and suspends it in the background.
export function unlockSound(){const wake=()=>{if(soundOn()&&context()?.state!=='running')ctx?.resume?.().catch(()=>{})};document.addEventListener('pointerdown',wake,{passive:true});document.addEventListener('click',wake)}
export function play(name){
 if(!soundOn()||!TONES[name]||document.hidden)return false;
 const c=ctx;if(!c||c.state!=='running')return false;
 // Pixel style plays the same notes on a game console's square wave.
 const retro=globalThis.document?.documentElement?.classList?.contains('pixel');
 for(const [hz,start,length,tone='sine'] of TONES[name]){
  const wave=retro?'square':tone;
  const o=c.createOscillator(),g=c.createGain(),t=c.currentTime+.01+start,peak=name==='tap'?.05:wave==='square'?.07:.22;
  o.type=wave;o.frequency.value=hz;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(peak,t+.008);g.gain.exponentialRampToValueAtTime(.0008,t+length);
  o.connect(g).connect(name==='tap'?c.destination:output(c));o.start(t);o.stop(t+length+.02);
  // A quiet copy an octave up, slightly off pitch, gives the glassy edge.
  if(name!=='tap'&&wave==='sine'){const s=c.createOscillator(),q=c.createGain();s.type='triangle';s.frequency.value=hz*2.006;q.gain.setValueAtTime(0,t);q.gain.linearRampToValueAtTime(peak*.22,t+.005);q.gain.exponentialRampToValueAtTime(.0008,t+length*.7);s.connect(q).connect(output(c));s.start(t);s.stop(t+length+.02)}
 }
 return true;
}
