import {idleClock,workday,shiftClock} from './lib-shift.js';
import {installScanner} from './scanner.js';
import {liveHtml,suggestion,at} from './live.js';
import {play,unlockSound,soundOn,setSound} from './sound.js';
const safeText=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
import { initRadarMap, updateRadarMap, centerRadarMap, drawDay } from './map.js';
import {watchText,watchMoney,log,hud} from './fx.js';
import { decideDispatchOffer,decideDispatchWait,dispatchZone,remainingBatteryMiles } from './lib-dispatch.js';

const $=id=>document.getElementById(id),TOKEN_KEY='radar_token',PROFILE_KEY='radar_profile',SHIFT_KEY='radar_shift',ONBOARD_KEY='radar_onboard_v1',GOALS_KEY='radar_goals_v1';
let offers=[],statsData=null,clusters=[],position=null,startPlan=null,startPlanAt=0,selectedZone=null,lastLoggedRecommendation='',scanInFlight=false,scanCompleteTimer=null,network={personal:[],market:[],networkCoverage:'learning'},heartbeat=null,onboardStep=0,riderSettings={target_dph:35,speed_low_mph:12,speed_mid_mph:16,speed_high_mph:20,active_speed_level:'high',service_overhead_minutes:4.5,vehicle:'ebike',acceptance_rate_current:69,acceptance_rate_floor:30};
const RADAR_PREFS='radar_week_policy_v1';
const policyPrefs=()=>{try{return {calibrationDay:'2026-09-29',stopTime:'01:00',batteryMiles:null,...JSON.parse(localStorage.getItem(RADAR_PREFS)||'{}')}}catch{return {calibrationDay:'2026-09-29',stopTime:'01:00',batteryMiles:null}}};
const savePolicyPrefs=v=>localStorage.setItem(RADAR_PREFS,JSON.stringify({...policyPrefs(),...v}));
const laDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const trainingDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()-4*3600000))===policyPrefs().calibrationDay;
function workMinutesLeft(){return shiftClock(Date.now(),policyPrefs().stopTime).remainingMinutes}
const model=()=>statsData?.dispatchModel||null;
const batteryRemaining=()=>remainingBatteryMiles(policyPrefs(),offers);
const defaults={vehicle:'ebike',target:35,radius:2.5};const goalDefaults={daily:200,blocks:{BREAKFAST:0,LUNCH:0,AFTERNOON:0,DINNER:0,LATE:0,'OFF-PEAK':0}};const goals=()=>{try{return {...goalDefaults,...JSON.parse(localStorage.getItem(GOALS_KEY)||'{}'),blocks:{...goalDefaults.blocks,...(JSON.parse(localStorage.getItem(GOALS_KEY)||'{}').blocks||{})}}}catch{return goalDefaults}};
const profile=()=>{try{return {...defaults,...JSON.parse(localStorage.getItem(PROFILE_KEY)||'{}')}}catch{return {...defaults}}};
const saveProfile=p=>localStorage.setItem(PROFILE_KEY,JSON.stringify({...profile(),...p}));
const token=()=>localStorage.getItem(TOKEN_KEY)||'';
const shift=()=>{try{return JSON.parse(localStorage.getItem(SHIFT_KEY)||'null')}catch{return null}};
const saveShift=v=>v?localStorage.setItem(SHIFT_KEY,JSON.stringify(v)):localStorage.removeItem(SHIFT_KEY);
const headers=()=>({'Content-Type':'application/json','x-capture-token':token()});
const money=n=>n==null?'—':`$${Number(n).toFixed(2)}`;
const minsSince=iso=>Math.max(0,(Date.now()-new Date(iso).getTime())/60000);
const geoMiles=(a,b,c,d)=>{const R=3958.8,p1=a*Math.PI/180,p2=c*Math.PI/180,dp=(c-a)*Math.PI/180,dl=(d-b)*Math.PI/180,x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*R*Math.asin(Math.sqrt(x))};
function planIsStale(){if(!startPlan||!position)return true;const o=startPlan._origin;if(!o)return true;return Date.now()-startPlanAt>120000||geoMiles(position.lat,position.lng,o.lat,o.lng)>.35}
function blockFor(d=new Date()){const h=d.getHours()+d.getMinutes()/60;if(h>=6&&h<10.5)return'BREAKFAST';if(h>=10.5&&h<14.5)return'LUNCH';if(h>=14.5&&h<16.5)return'AFTERNOON';if(h>=16.5&&h<21)return'DINNER';if(h>=21||h<1)return'LATE';return'OFF-PEAK'}
async function api(path,opt={}){if(!token())throw new Error('Set your capture token first.');const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(path.includes('/feed?')?5500:12000),...opt,headers:{...headers(),...(opt.headers||{})}}),data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);return data}
function getLocation(fresh=false){return new Promise((resolve,reject)=>{if(!navigator.geolocation)return reject(new Error('Location unavailable'));navigator.geolocation.getCurrentPosition(p=>{position={lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy,capturedAt:p.timestamp};resolve(position)},reject,{enableHighAccuracy:true,maximumAge:fresh?0:45000,timeout:8000})})}
let presenceBusy=false,lastPresenceSaved=0,presenceError='';
async function pingPresence(event='heartbeat'){if(!shift()||!token()||presenceBusy)return;presenceBusy=true;try{const p=await getLocation(true);if(p.accuracy>100)throw new Error('GPS accuracy exceeds 100 m');const out=await api('/api/presence',{method:'POST',body:JSON.stringify({...p,event,vehicle:profile().vehicle})});if(!out.persisted)throw new Error('GPS not saved');lastPresenceSaved=Date.now();presenceError='';log('GPS saved, ±'+Math.round(p.accuracy)+' m');}catch(e){presenceError=e.message||'GPS unavailable';}finally{presenceBusy=false;renderTelemetry();}}
function renderTelemetry(){const el=$('gpsTelemetry');if(el)el.textContent=!shift()?'GPS · offline':presenceError?'GPS · '+presenceError:lastPresenceSaved?'GPS · '+Math.round((Date.now()-lastPresenceSaved)/1000)+'s since saved':'GPS · awaiting fix';}
function isOfferSignal(o){if(!o)return false;if(Number(o.payout)>0||Number(o.miles)>0||Number(o.eta_minutes)>0)return true;const t=String(o.raw_text||'').toLowerCase();return /(guaranteed|incl\. tip|includes expected tip|delivery|shop & deliver|add a delivery|accept request|\baccept\b)/.test(t)}
function signalOffers(){return offers.filter(isOfferSignal)}
function recent(minutes=60){const cut=Date.now()-minutes*60000;return signalOffers().filter(o=>new Date(o.captured_at).getTime()>=cut)}
function effectiveDph(o){return Number(o?.payout)>0&&Number(o?.eta_minutes)>0?60*Number(o.payout)/Number(o.eta_minutes):null}
function destinationEvidence(o){const exact=o?.dropoff_lat!=null&&o?.dropoff_lng!=null&&Number.isFinite(Number(o?.dropoff_lat))&&Number.isFinite(Number(o?.dropoff_lng));const text=String(o?.dropoff_text||'').trim();const cell=o?.dropoff_market_cell||null;const heat=heatForCell(cell);const cells=allCells();const destCell=cell?cells.find(f=>f.properties?.cell===cell):null;const dp=destCell?.properties||{};const confidence=Number(o?.destination_confidence||0);const source=o?.destination_source||(exact?'coordinates':text?'ocr_text':'unknown');const lat=Number(o?.dropoff_lat),lng=Number(o?.dropoff_lng);const localMerchants=exact?(startPlan?.merchants||[]).filter(m=>Number.isFinite(Number(m.lat))&&Number.isFinite(Number(m.lng))&&geoMiles(lat,lng,Number(m.lat),Number(m.lng))<=0.6):[];return{exact,text,cell,heat,confidence,source,restaurants:localMerchants.length,restaurantDensity:Number((localMerchants.length/(Math.PI*.6*.6)).toFixed(1)),score:Number(dp.score||0),offersPerHour:Number(dp.offersPerOnlineHour||0),predictedUtilization:Number(dp.predictedUtilization||0),label:o?.dropoff_zone||dp.label||dp.zone||text||'unknown destination'}}
function offerEconomics(o){const gross=effectiveDph(o),miles=Number(o?.miles)||0,payout=Number(o?.payout)||0,dest=destinationEvidence(o),badHeat=['DEAD','COOL'].includes(String(dest.heat||'').toUpperCase()),goodHeat=['HOT','WARM'].includes(String(dest.heat||'').toUpperCase()),dense=dest.restaurants>=12,thin=dest.exact&&dest.restaurants>0&&dest.restaurants<5,unknownPenalty=!dest.cell&&dest.text?Math.min(6,miles*.8):!dest.text&&!dest.cell?Math.min(8,miles):0,returnPenalty=badHeat?Math.min(14,miles/Math.max(8,Number(riderSettings.speed_high_mph)||20)*60):goodHeat||dense?-Math.min(4,Math.max(1,miles*.5)):thin?Math.min(7,Math.max(2,miles*.75)):unknownPenalty,cycle=(payout>0&&gross)?Math.max(1,payout/(gross/60)+returnPenalty):null,net=cycle?payout/cycle*60:gross;return{gross,net,returnPenalty,dropHeat:dest.heat,destination:dest}}
function replacementEconomics(){const now=new Date(),block=blockFor(now),base=signalOffers().filter(o=>Number(o.payout)>0&&Number(o.eta_minutes)>0),cell=signalOffers()[0]?.market_cell||signalOffers()[0]?.dropoff_market_cell||null,near=o=>position&&Number.isFinite(Number(o.lat))&&Number.isFinite(Number(o.lng))?geoMiles(position.lat,position.lng,Number(o.lat),Number(o.lng))<=1.25:false,sameBlock=o=>String(o.time_block||'').toUpperCase()===block,sameCell=o=>cell&&(o.market_cell===cell||o.dropoff_market_cell===cell);let sample=base.filter(o=>minsSince(o.captured_at)<=14*24*60&&(sameCell(o)||near(o))&&sameBlock(o));let scope='LOCAL + TIME';if(sample.length<4){sample=base.filter(o=>minsSince(o.captured_at)<=7*24*60&&(sameCell(o)||near(o)));scope='LOCAL'}if(sample.length<4){sample=recent(180).filter(o=>Number(o.payout)>0&&Number(o.eta_minutes)>0);scope='RECENT'}sample=sample.sort((a,b)=>new Date(b.captured_at)-new Date(a.captured_at)).slice(0,40);const gaps=sample.slice(0,-1).map((o,i)=>Math.abs(new Date(o.captured_at)-new Date(sample[i+1].captured_at))/60000).filter(x=>x>.15&&x<45),planWait=Number(zoneChoice()?.expectedWaitMinutes||startPlan?.expectedWaitMinutes||startPlan?.recommendedLocal?.expectedWaitMinutes),wait=median(gaps)??(Number.isFinite(planWait)&&planWait>0?planWait:8),payout=median(sample.map(o=>Number(o.payout)))??7.5,eta=median(sample.map(o=>Number(o.eta_minutes)))??18,waitDph=payout/Math.max(1,wait+eta)*60,confidence=Math.min(1,sample.length/12);return{wait,payout,eta,waitDph,n:sample.length,scope,confidence,cell,block}}
function decisionForOffer(o){
 const rate=Number(o?.payout)>0&&Number(o?.eta_minutes)>0?60*Number(o.payout)/Number(o.eta_minutes):null;
 const logged=(statsData?.offerDecisions||[]).find(x=>x.evidence?.offerId===o?.id);
 return {verdict:rate==null?'CHECK':logged?.action||'CHECK',rate,cashReason:logged?.reason?(logged.reason+(logged.evidence?.context?.backToOriginMinutes!=null?' Return to origin ≈ '+logged.evidence.context.backToOriginMinutes+' min.':' Destination travel unknown.')):(rate==null?'Check payout and duration.':'Awaiting live evaluation · '+money(rate)+'/hr advertised'),cashFirst:true};
}
function median(arr){const a=arr.filter(Number.isFinite).sort((x,y)=>x-y);if(!a.length)return null;const m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2}
function allCells(){return [...(network.market?.length?network.market:network.personal||[])]}
function renderZoneRankings(){const root=$('zoneRankings');if(!root)return;const rows=allCells().sort((a,b)=>(b.properties?.score||0)-(a.properties?.score||0)).slice(0,4);root.innerHTML=rows.length?rows.map((f,i)=>{const p=f.properties||{},heat=p.heat||'Learning',label=p.label||p.zone||'Learned zone';return `<div class="zone-row"><span class="zone-rank">${i+1}</span><div class="zone-name"><b>${label}</b><small>${heat}</small></div><span class="zone-distance">${p.distanceMiles!=null?Number(p.distanceMiles).toFixed(1)+' mi':''}</span><span class="signal-bars">▂▄▆</span></div>`}).join(''):'<div class="zone-empty">Radar is learning nearby zones.</div>';}
function lifecycleLabel(o){const state=String(o?.state||'observed').toLowerCase(),n=Math.max(1,Number(o?.stack_count||1));if(n>1&&['accepted','arrived','picked_up'].includes(state))return state==='picked_up'?`Delivering ${n} stops`:`${state==='arrived'?'At pickup':'Accepted'}, ${n} deliveries`;return {observed:'Last capture',accepted:'Accepted',arrived:'At pickup',picked_up:'Delivering',delivered:'Delivered',completed:'Delivered',passed:'Passed',rejected:'Skipped'}[state]||state}
function renderOrderMirrors(last){if(!last)return;if($('offerPerMile'))$('offerPerMile').textContent=Number(last.miles)>0?money(Number(last.payout)/Number(last.miles)):'—';if($('lastOrderType'))$('lastOrderType').textContent=last.is_shop?`Shop & Deliver${last.item_count?' ('+last.item_count+')':''}`:(last.offer_kind==='addon'?'Add-on delivery':'Restaurant delivery');if($('mapPay'))$('mapPay').textContent=money(last.payout);if($('lastOrderType')&&Number(last.stack_count||1)>1)$('lastOrderType').textContent=`${last.stack_count} deliveries · ${last.offer_kind==='addon'?'add-on stack':'stack'}`;if($('mapMerchant'))$('mapMerchant').textContent=last.merchant||'Unknown merchant';if($('mapMeta'))$('mapMeta').textContent=`${last.miles?Number(last.miles).toFixed(1)+' mi · ':''}${last.eta_minutes?last.eta_minutes+' min Uber · ':''}${last.dropoff_zone||last.dropoff_text||'destination learning'}`;}function bestCell(){return allCells().sort((a,b)=>(b.properties?.score||0)-(a.properties?.score||0))[0]||null}function heatForCell(cell){return allCells().find(f=>f.properties?.cell===cell)?.properties?.heat||null}
function idleState(){return idleClock(shift()?.startedAt,signalOffers(),statsData?.recentEvents||[],Date.now())}
function utilizationModel(){const target=Number(startPlan?.targetUtilization||.80),active=Number(startPlan?.referenceActiveMinutes||17.5),budget=Number(startPlan?.idleBudgetMinutes||active*(1-target)/target),idle=Number(idleState().minutes||0),remaining=Math.max(0,budget-idle),pressure=budget>0?idle/budget:0;return{target,active,budget,idle,remaining,pressure}}

// The last answer to "where should I wait?". It lapses after 15 minutes, on arrival, or when an order starts.
let spot=null,spotBusy=false;
const spotFresh=()=>!!spot&&Date.now()-Date.parse(spot.asOf)<900000&&!(spot.target&&position&&geoMiles(position.lat,position.lng,spot.target.lat,spot.target.lng)<.12);
async function requestSpot(){
 if(spotBusy||!shift())return;
 spotBusy=true;const b=$('waitSpot');if(b){b.disabled=true;b.textContent='Checking…'}
 try{
  const fix=await getLocation(true);
  pingPresence('wait_request');
  spot=await api('/api/settings?resource=wait',{method:'POST',body:JSON.stringify(fix)});
  adviceKey=spot.target?.zone||'';play(spot.target?'move':'tap');renderIdleCommand();openAdvice(20);
 }catch(e){notice(e.code===1?'Allow location access so Radar can answer.':'Could not check spots. Try again.')}
 finally{spotBusy=false;if(b){b.disabled=false;b.textContent='Where should I wait?'}renderIdleCommand();renderMap()}
}
function recommendation(){
 const s=shift(),work=idleState(),hold={advice:'WAIT',reason:'No verified relocation advantage · '+recent(30).length+' captured offers in the last 30 min',radius:'HOLD POSITION',confidence:'LEARNING'};
 if(!s)return {...hold,advice:'START SHIFT',reason:'Start a shift to enable guidance.'};
 if(work.busy)return {...hold,advice:'ON DELIVERY'};
 if(!liveMatrix||Date.now()-matrixAt>90000||liveMatrix.action==='OFFLINE')
  return {...hold,advice:matrixError?'MODEL OFFLINE':'UPDATING',reason:matrixError||'Checking your current shift.'};
 if(spotFresh()){const t=spot.target;return {...hold,advice:t?spot.action==='TRY'?'EXPLORE':'GO':spot.action==='STAY'?'STAY HERE':'WAIT',reason:spot.reason,target:t?{...t,miles:t.distance.toFixed(1)}:null}}
 const next=['WAIT','REVIEW_POSITION','SCAN_HEATMAP','REPOSITION'].includes(liveMatrix.action)?suggestion(liveMatrix.outlook):null,{action,evidence}=liveMatrix;let {reason}=liveMatrix;
 if(next&&!next.target&&action!=='REPOSITION')return {...hold,advice:next.advice,reason:next.reason};
 const t=next?.target?{...next.target,distance:geoMiles(position?.lat??next.target.lat,position?.lng??next.target.lng,next.target.lat,next.target.lng)}:evidence?.target;if(next?.target)reason=next.reason;
 if(t&&(!position||Date.now()-position.capturedAt>150000||geoMiles(position.lat,position.lng,t.lat,t.lng)<.12))
  return {...hold,reason:'Refresh your location to check this route.'};
 return {...hold,advice:next?.target?'GO':action.replaceAll('_',' '),reason,target:t?{...t,miles:t.distance.toFixed(1)}:null};
}
const SAY={'START SHIFT':'Start your shift',WAIT:'Stay here',STAY:'Stay here','STAY HERE':'Stay here','REVIEW POSITION':'Stay here','ON DELIVERY':'On delivery','GPS STALE':'Location is out of date','SCAN HEATMAP':'Scan the map','STOP TIME':'Past your stop time','MODEL OFFLINE':'Model offline',UPDATING:'Updating',CHARGE:'Charge soon'};
// Closed is one line. A new move opens it, it closes itself, and a tap opens or closes it.
let adviceTimer=0,adviceKey='';
function openAdvice(seconds){
 const chip=$('adviceChip'),body=$('adviceBody');clearTimeout(adviceTimer);
 body.hidden=!seconds;chip.setAttribute('aria-expanded',String(!!seconds));
 if(seconds){adviceTimer=setTimeout(()=>openAdvice(0),seconds*1000);renderLive()}
}
function renderLive(){
 const o=liveMatrix?.outlook,on=!!o&&!!shift()&&!idleState().busy&&Date.now()-matrixAt<=90000;
 $('liveChance').textContent=on?(100*at(o,Date.now()).p5).toFixed(1)+'% in 5 min':'';
 if($('adviceBody').hidden)return;
 $('liveModel').innerHTML=on?liveHtml(o,liveMatrix.history||[],Date.now(),safeText):'';
}
// How the network and the formula are doing against each other, from forecasts scored on real offers.
function renderNet(){
 const e=liveMatrix?.evidence,n=e?.net,t=e?.team,el=$('netState');if(!el||!t)return;
 const busy=!n?'not running':n.times>=1.1?'busier than usual for this hour':n.times<=.9?'slower than usual for this hour':'about usual for this hour',f=t.where?.factor;
 const score=!n?.checks?'':' '+(n.netError<n.mathError?'It is ahead of the math':n.netError>n.mathError?'The math is ahead':'Level with the math')+' after '+n.checks+(n.checks===1?' check':' checks')+(n.checks<30?', and nobody\'s share moves before 30.':'.');
 el.textContent='When: '+busy+(n?', '+Math.round(100*n.say)+'% of the say.':'.')+score+' Where: '+(!t.where?'not running.':f==null?'waiting for your location.':f>=1.05?'a better spot than your usual.':f<=.95?'a weaker spot than your usual.':'about your usual spot.')+' Order time: '+(t.value?'mixed with Uber\'s estimate on every offer.':'not running.')+' The math has the rest.';
}
function renderIdleCommand(){renderNet();
 const box=$('idleCommand'),timer=$('idleTimer'),action=$('moveAction'),why=$('moveReason'),cta=$('idleCTA');
 if(!box||!timer)return;
 const state=idleState();if(state.busy)spot=null;const rec=recommendation();
 $('waitSpot').hidden=state.seconds==null||state.busy||!!freshOffer();cta.hidden=true;box.classList.toggle('go',!!rec.target);
 if(state.seconds==null||state.busy){timer.textContent='00:00';action.textContent=SAY[state.busy?'ON DELIVERY':'START SHIFT'];why.textContent='';adviceKey='';renderLive();return}
 timer.textContent=String(Math.floor(state.seconds/60)).padStart(2,'0')+':'+String(state.seconds%60).padStart(2,'0');
 action.textContent=rec.target?(rec.advice==='EXPLORE'?'Try ':'Go to ')+rec.target.zone:SAY[rec.advice]||rec.advice;why.textContent=rec.reason;
 const scan=rec.advice==='SCAN HEATMAP';
 cta.hidden=!(scan||rec.target||rec.advice==='GPS STALE');cta.textContent=scan?'Scan map':rec.target?'Open route':'Refresh location';
 const key=rec.target?.zone||'';if(key&&key!==adviceKey&&!orderActionBusy){play('move');openAdvice(12)}adviceKey=key;
 renderLive();
}
const bearing=(a,b,c,d)=>{const y=Math.sin((d-b)*Math.PI/180)*Math.cos(c*Math.PI/180),x=Math.cos(a*Math.PI/180)*Math.sin(c*Math.PI/180)-Math.sin(a*Math.PI/180)*Math.cos(c*Math.PI/180)*Math.cos((d-b)*Math.PI/180),deg=(Math.atan2(y,x)*180/Math.PI+360)%360,dirs=['N','NE','E','SE','S','SW','W','NW'];return dirs[Math.round(deg/45)%8]};
function zoneChoice(){const c=selectedZone||startPlan?.recommendedLocal||startPlan?.localCandidates?.[0]||startPlan?.recommended||startPlan?.candidates?.[0];if(!c)return null;const waitName=String(c.waitAt?.name||'').trim(),pocketNames=(c.names||[]).filter(Boolean),label=waitName||pocketNames[0]||'restaurant pocket',pocketLabel=pocketNames.slice(0,2).join(' + ')||label,dir=position&&Number.isFinite(Number(c.lat))?bearing(position.lat,position.lng,Number(c.lat),Number(c.lng)):null,uberObserved=Number(c.uberObservedRestaurantCount||0),confirmed=Number(c.confirmedPickupRestaurantCount||0);return {...c,label,pocketLabel,dir,uberObservedRestaurantCount:uberObserved,confirmedPickupRestaurantCount:confirmed,type:c.zoneType==='known_strong'?'PROVEN RADAR ZONE':'EXPLORING NEARBY'}}
function mapsTarget(){const rec=recommendation();const t=rec.target;if(!t)return null;const c=(startPlan?.localCandidates||[]).find(c=>Math.abs(c.lat-t.lat)<.00001&&Math.abs(c.lng-t.lng)<.00001)||{};return {...c,lat:t.lat,lng:t.lng,label:rec.advice==='EXPLORE'?'Explore near '+t.zone:t.zone,type:rec.advice,reason:rec.reason,confidence:c.confidence??0}}
function renderPocketWhy(c=zoneChoice()){const box=$('pocketWhy');if(!box)return;if(!c){box.classList.add('hidden');return}box.classList.remove('hidden');$('pocketWhyTitle').textContent=c.label||'Restaurant pocket';const event=c.nearEvents?.[0],wait=c.waitAt,parts=[`${Number(c.distanceMiles||0).toFixed(1)} mi away`,`${c.nearbyRestaurantCount||c.venues||0} nearby restaurants`,`${c.uberObservedRestaurantCount||0} Uber-observed restaurants`,`${c.confirmedPickupRestaurantCount||0} confirmed pickups`,`${c.personalOffers||0} Radar offers`,`${c.completed||0} completed`,`external ${Math.round(Number(c.externalScore||0))}/100`,`confidence ${Math.round(Number(c.confidence||0)*100)}%`,`wait ${c.expectedWaitMinutes??'—'}m`,`next 5m ${Math.round(Number(c.next5Probability||0)*100)}%`,`predicted active ${Math.round(Number(c.predictedUtilization||0)*100)}%`];if(wait)parts.unshift(`WAIT AT ${wait.name} · gateway ${Math.round(Number(wait.gatewayScore||0))}`);if(event)parts.push(`event: ${event.name}`);$('pocketWhyEvidence').textContent=parts.join(' · ')}
function openRoute(provider){const c=mapsTarget();if(!c)return;const dest=`${Number(c.lat).toFixed(6)},${Number(c.lng).toFixed(6)}`;const url=provider==='apple'?`https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=b`:`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=bicycling`;window.open(url,'_blank','noopener')}
function renderZonePicker(){
 const el=$('zonePicker');if(!el)return;
 const rows=(model()?.zones||[]).filter(z=>z.block===blockFor()).sort((a,b)=>b.availableMinutes-a.availableMinutes).slice(0,8);
 el.innerHTML=rows.length?rows.map((z,i)=>'<button type="button" data-zone-pick="'+i+'"><b>'+(z.sampled?'OBSERVED':'INSUFFICIENT EXPOSURE')+'</b><span>'+z.zone+'</span><small>'+z.availableMinutes.toFixed(0)+' effective available min · '+z.offers.toFixed(1)+' observed offers · '+Math.round(z.confidence*100)+'% model confidence</small></button>').join(''):'<span>No location observations in this time block yet.</span>';
 el.querySelectorAll('[data-zone-pick]').forEach(btn=>btn.onclick=()=>{const z=rows[Number(btn.dataset.zonePick)];if(!z)return;const box=$('pocketWhy');if(box)box.classList.remove('hidden');if($('pocketWhyTitle'))$('pocketWhyTitle').textContent=z.zone;if($('pocketWhyEvidence'))$('pocketWhyEvidence').textContent='Personal available-time evidence: '+z.availableMinutes.toFixed(0)+' weighted minutes / '+z.offers.toFixed(1)+' observed Uber offers. Confidence '+Math.round(z.confidence*100)+'%. This is an inspection view, not a relocation instruction.'});
}
async function logRecommendation(context='live'){const rec=recommendation(),c=rec.target?(startPlan?.localCandidates||[]).find(x=>x.lat===rec.target.lat&&x.lng===rec.target.lng):null;if(!c||!shift())return;const key=[context,rec.advice,c.lat,c.lng,Math.floor((idleState().minutes||0)/2)].join('|');if(key===lastLoggedRecommendation)return;lastLoggedRecommendation=key;await api('/api/settings?resource=recommendation',{method:'POST',body:JSON.stringify({context,action:rec.advice,zoneType:c.zoneType,targetLabel:c.label,targetLat:c.lat,targetLng:c.lng,originLat:position?.lat,originLng:position?.lng,distanceMiles:c.distanceMiles,confidence:c.confidence,score:c.score,reason:rec.reason,idleMinutes:idleState().minutes,timeBlock:startPlan?.block,source:startPlan?.source,evidence:{personalOffers:c.personalOffers,qualifiedOffers:c.qualifiedOffers,completed:c.completed,venues:c.venues,nearbyRestaurantCount:c.nearbyRestaurantCount,expectedWaitMinutes:c.expectedWaitMinutes,next5Probability:c.next5Probability,predictedUtilization:c.predictedUtilization,arrivalRatePerAvailableHour:c.arrivalRatePerAvailableHour,waitAt:c.waitAt?.name||null,externalScore:c.externalScore,historyScore:c.historyScore,eventScore:c.eventScore,baselineExpectedPayout:Number(c.avgPayout||0),selected:Boolean(selectedZone)}})}).catch(()=>null)}
async function refreshLearning(){
 if(!token())return;
 try{
  const r=await api('/api/settings?resource=recommendations'),l=r?.learning;
  if(!l)return;
  const v=$('advantageValue'),ev=$('advantageEvaluated'),avg=$('advantageAverage');
  if(v)v.textContent=(Number(l.opportunityProfitDelta)>=0?'+':'')+money(Number(l.opportunityProfitDelta||0));
  if(ev)ev.textContent=l.evaluated||0;
  if(avg)avg.textContent=(Number(l.avgOpportunityProfitDelta)>=0?'+':'')+money(Number(l.avgOpportunityProfitDelta||0));
 }catch(e){console.warn('Recommendation learning unavailable',e)}
}
async function refreshStartPlan(force=false){
 if(!token()||scanInFlight)return;
 const active=Boolean(shift());
 if(active&&!force&&!planIsStale())return;
 // Background refreshes never flash the rider-facing recommendation back into SCANNING.
 if(!force&&startPlan)return;
 const box=$('startPlanner'),btn=$('startPlanRefresh'),hadPlan=Boolean(startPlan);
 scanInFlight=true;
 clearTimeout(scanCompleteTimer);
 if(box)box.dataset.state='scanning';
 if(btn){btn.disabled=true;btn.classList.add('is-scanning');btn.setAttribute('aria-busy','true');const label=btn.querySelector('.scan-label');if(label)label.textContent='SCANNING'}
 if(!hadPlan){if($('startPlanType'))$('startPlanType').textContent='SCANNING NEARBY';if($('startPlanTitle'))$('startPlanTitle').textContent='Ranking pickup zones…';if($('startPlanReason'))$('startPlanReason').textContent='Combining nearby restaurants with your observed offer history.'}
 try{
  const p=await getLocation();
  const next=await api(`/api/start-plan?lat=${p.lat}&lng=${p.lng}&block=${encodeURIComponent(blockFor())}`);
  startPlan={...next,_origin:{lat:p.lat,lng:p.lng}};startPlanAt=Date.now();if(force)selectedZone=null;
  if(box)box.dataset.state='complete';
  renderStartPlan();renderIdleCommand();await renderMap();
  
  scanCompleteTimer=setTimeout(()=>{if(box&&box.dataset.state==='complete')box.dataset.state='ready'},1100);
 }catch(e){
  console.warn('Zone planner unavailable',e);
  if(box)box.dataset.state=hadPlan?'ready':'error';
  if(!hadPlan&&$('startPlanTitle'))$('startPlanTitle').textContent='Scan unavailable — tap to retry';
 }finally{
  scanInFlight=false;
  if(btn){btn.disabled=false;btn.classList.remove('is-scanning');btn.removeAttribute('aria-busy');const label=btn.querySelector('.scan-label');if(label)label.textContent=startPlan?'SCAN AGAIN':'SCAN'}
 }
}
function haptic(pattern=20){try{navigator.vibrate?.(pattern)}catch{}}
function renderStartPlan(){
 const box=$('startPlanner');if(!box)return;
 const rec=recommendation(),z=rec.zone||dispatchZone(position?.lat,position?.lng)||'current area';
 box.classList.remove('hidden');$('idleCommand')?.classList.toggle('hidden',!shift());
 if($('routeToTarget'))$('routeToTarget').classList.toggle('hidden',!rec.target);
 if($('scanProviders'))$('scanProviders').textContent='DISPATCH OBSERVATIONS · '+Number(model()?.offersObservedAvailable||0)+' captured while available · '+Number(model()?.verifiedAvailableMinutes||0).toFixed(0)+' GPS minutes';
 if($('idleBudget'))$('idleBudget').textContent='LEARNING';
 if($('startPlanType'))$('startPlanType').textContent=rec.advice;
 if($('startPlanTitle'))$('startPlanTitle').textContent=rec.target?(rec.advice+' → '+rec.target.zone):(rec.advice+' · '+z);
 if($('startPlanReason'))$('startPlanReason').textContent=rec.reason+(rec.target?' '+rec.target.miles+' miles travel.':'')+' Restaurant density alone does not create MOVE instructions.';
 $('pocketWhy')?.classList.add('hidden');
}
let lastFeedSync=0,feedSyncError='',statsError='Loading',matrixError='',liveMatrix=null,matrixAt=0,matrixBusy=false,refreshing=null,again=false;
let lastAdviceKey='';
function recordAdvice(context){
 const m=liveMatrix,t=m?.evidence?.target;
 if(!m||!shift()||document.hidden||m.action==='OFFLINE')return;
 const key=m.evidence.minuteKey+'|'+m.action;
 if(context==='displayed'&&(key===lastAdviceKey||!$('idleCommand')?.offsetHeight))return;
 lastAdviceKey=key;
 api('/api/settings?resource=recommendation',{method:'POST',body:JSON.stringify({context,action:m.action,reason:m.reason,targetLat:t?.lat,targetLng:t?.lng,targetLabel:t?.zone,evidence:{shown:recommendation().advice,minuteKey:m.evidence.minuteKey,displayedAt:new Date().toISOString()}})}).catch(()=>{lastAdviceKey=''});
}
let toastTimer;
function notice(msg,sound){
 if(sound)play(sound);log(msg);
 const el=$('receipt');el.hidden=false;el.textContent=msg;clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>el.hidden=true,4500);
}
async function refreshMatrix(force=false){
 if(matrixBusy||!token()||(!force&&Date.now()-matrixAt<54000))return;
 matrixBusy=true;
 try{
  liveMatrix=await api('/api/settings?resource=intelligence');{const p=liveMatrix?.outlook?.steps?.[0]?.p5;if(p!=null&&shift())log('Model rerun, '+(100*p).toFixed(1)+'% in 5 min')}
  matrixAt=Date.now();matrixError='';renderIdleCommand();renderLiveGoals();renderDispatchControls();renderMap();recordAdvice('displayed');
 }catch(e){matrixError='Model unavailable';liveMatrix=null;console.error(e)}
 finally{matrixBusy=false}
}
async function refreshData(force=true){
 if(refreshing){again=again||force===true;return refreshing}
 refreshing=(async()=>{do{again=false;await refreshCore(force===true);force=true}while(again)})();
 try{await refreshing}finally{refreshing=null}
}
let statsAt=0,settingsAt=0,networkAt=0,statsBusy=false,networkBusy=false,settingsBusy=false,statsAgain=false;
const read=path=>api(path).catch(()=>null);
function reflectShift(active){
 if(shiftChanging)return;
 const resumed=active&&shift()?.startedAt!==active.started_at;
 saveShift(active?{startedAt:active.started_at}:null);
 if(resumed){startHeartbeat();pingPresence('visible').finally(()=>refreshMatrix(true))}
}
async function refreshStats(force){
 if(statsBusy){statsAgain=statsAgain||force;return}
 if(!force&&Date.now()-statsAt<55000)return;
 statsBusy=true;
 const key=token(),stamp=lastFeedSync;
 try{
  const st=await read('/api/stats');
  if(key!==token())return;
  statsError=st?'':'Stats unavailable';
  if(!st)return;
  // A slow aggregate must never overwrite a newer completion.
  if(stamp!==lastFeedSync&&statsData&&
    (st.todayCapturedEarnings!==statsData.todayCapturedEarnings||st.activeShift?.started_at!==statsData.activeShift?.started_at)){
   statsAt=0;return;
  }
  statsData=st;statsAt=Date.now();reflectShift(st.activeShift);
  render();renderStats();renderIdleCommand();renderMap();
 }finally{statsBusy=false;if(statsAgain){statsAgain=false;refreshStats(true)}}
}
async function refreshExtras(force){
 if(!settingsBusy&&(force||Date.now()-settingsAt>120000)){
  settingsBusy=true;
  const data=await read('/api/settings');settingsBusy=false;
  if(data?.settings){
   settingsAt=Date.now();
   if(data.settings.dispatch_policy)savePolicyPrefs(data.settings.dispatch_policy);
   riderSettings={...riderSettings,...data.settings};
   saveProfile({target:Number(riderSettings.target_dph||35),vehicle:riderSettings.vehicle||profile().vehicle});
   if(!document.activeElement?.matches('input,textarea,select'))renderRiderSettings();
   renderLiveGoals();renderDispatchControls();
  }
 }
}
async function refreshNetwork(force){
 if(networkBusy||(!force&&Date.now()-networkAt<120000))return;
 networkBusy=true;
 try{
  const n=await read('/api/network?hours=2880&vehicle='+encodeURIComponent(profile().vehicle)+'&target='+Number(riderSettings.target_dph||35));
  if(n){network=n;networkAt=Date.now();renderMap();renderZoneRankings()}
 }finally{networkBusy=false}
}
// The verdict lands a moment after the offer. Wait for it briefly so the sound says take or skip.
function announceOffer(id,tries=6){
 const v=decisionForOffer(offers.find(o=>o.id===id)).verdict;
 if(v==='TAKE'||v==='SKIP')return play(v==='TAKE'?'take':'skip');
 if(!tries)return play('offer');
 setTimeout(()=>announceOffer(id,tries-1),500);
}
async function refreshCore(force){
 const key=token();
 if(!key){saveShift(null);render();return}
 const first=!lastFeedSync;
 const feed=read('/api/feed?hours=168&compact=1');
 if(first){refreshStats(true);refreshExtras(true);refreshMatrix(true);refreshNetwork(true)}
 const f=await feed;
 if(key!==token())return;
 const fresh=Array.isArray(f?.offers)&&f.configured!==false;
 let changed=false;
 if(fresh){
  const previous=offers;
  offers=f.offers;lastFeedSync=Date.now();feedSyncError='';
  const update=offers.find((o,i)=>o.id!==previous[i]?.id||o.state!==previous[i]?.state||o.final_payout!==previous[i]?.final_payout);
  changed=!!update||previous.length!==offers.length||f.summary?.activeShift?.started_at!==statsData?.activeShift?.started_at;
  if(!first&&update&&previous.some(x=>x.id===update.id&&x.state!==update.state))
   notice(lifecycleLabel(update)+', '+money(update.final_payout??update.payout),orderActionBusy?null:{accepted:'accept',picked_up:'pickup',delivered:'finish'}[update.state]);
  const arrived=!first&&offers.find(o=>o.state==='observed'&&Date.now()-Date.parse(o.captured_at)<60000&&!previous.some(x=>x.id===o.id));
  if(arrived){announceOffer(arrived.id);log('Offer in: '+money(arrived.payout)+' '+(arrived.merchant||''))}
  if(f.summary){
   const summary=f.summary;
   statsData={...statsData,...summary,recentEvents:statsData?.recentEvents&&statsAt&&!changed?statsData.recentEvents:summary.recentEvents};
   if(!statsAt||statsData.todayEarningsSource==='radar_estimated')statsData.todayEarnings=summary.todayCapturedEarnings;
   reflectShift(summary.activeShift);
  }
  render();renderIdleCommand();renderLiveGoals();if(first||changed||force)renderHistoryPages();
  if(first||changed)renderMap();
 }else feedSyncError='Feed unavailable';
 if(!first){
  refreshStats(force||changed);refreshExtras(false);refreshMatrix(force||changed);refreshNetwork(changed);
 }
}
// Finished stops and the order in hand. Finished stops stay until the work day ends.
const corner=o=>String(o?.dropoff_text||'').replace(/^.*\)\s*/,'').split(',')[0].trim();
const pinned=o=>o.dropoff_lat!=null&&o.dropoff_lng!=null&&corner(o).includes('&');
async function renderDay(){
 try{
  const d=statsData?.dayMap,offer=freshOffer(),rows=offer?[offer,...activeRows()]:activeRows(),stacked=carried();
  const orders=rows.map(o=>{const got=o.state==='picked_up',have=stacked.filter(r=>r.o.id===o.id&&r.picked).map(r=>r.name);
   return {id:o.id,pickups:got?[]:(d?.pickups?.[o.id]||[]).filter(p=>!have.includes(p.name)),drop:pinned(o)?{lat:o.dropoff_lat,lng:o.dropoff_lng,label:corner(o)}:null}});
  if(await drawDay({stops:d?.stops||[],orders,position})){play('lock');log('Drop-off on the map: '+corner(rows.find(pinned)))}
 }catch(e){console.warn('Day map',e.message)}
}
function renderHud(){
 const o=freshOffer()||activeRows()[0],d=statsData?.dayMap,drops=(d?.stops||[]).filter(s=>s.kind==='dropoff').length,age=position?.capturedAt?Math.max(0,Math.round((Date.now()-position.capturedAt)/1000)):null;
 let head='';
 if(o){const c=corner(o),known=c.length>5&&!/^(Dr|Rd|St|Ave|Blvd|Blva|Pl)$/i.test(c),away=pinned(o)&&position?geoMiles(position.lat,position.lng,o.dropoff_lat,o.dropoff_lng):null;
  head=known?'Drop-off '+c+(away!=null?', '+away.toFixed(1)+' mi':c.includes('&')?', finding it':', street only'):'Drop-off not on the card'}
 else if(position)head=position.lat.toFixed(5)+' '+position.lng.toFixed(5)+(position.accuracy?' ±'+Math.round(position.accuracy)+' m':'');
 hud(head,shift()&&d?.points?d.miles.toFixed(1)+' mi tracked, '+drops+(drops===1?' drop-off':' drop-offs')+(age!=null?', GPS '+(age<120?age+' s':Math.round(age/60)+' min')+' ago':''):'');
}
async function renderMap(){renderDay();try{await initRadarMap();const shared=network.market?.length?network.market:null,base=shared||network.personal||[],clusterByCell=new Map(clusters.map(x=>[x.properties?.cell,x.properties])),features=base.map(f=>({...f,properties:{...f.properties,...(clusterByCell.get(f.properties?.cell)||{})}}));for(const cl of clusters){if(!features.some(f=>f.properties?.cell===cl.properties?.cell))features.push(cl)};const last=freshOffer()||activeRows()[0],destination=null,best=bestCell(),coords=best?.geometry?.type==='Polygon'?best.geometry.coordinates?.[0]:null,planned=mapsTarget(),target=planned?{...planned,lat:Number(planned.lat),lng:Number(planned.lng)}:null;await updateRadarMap({features,position,destination,target,history:statsData?.recentEvents||[],origins:signalOffers(),pickupEstimates:statsData?.pickupEstimates||[],merchantFlows:statsData?.merchantFlows||[],destinationCells:(statsData?.destinationCells||[]).filter(c=>c.block===blockFor()),restaurants:startPlan?.merchants||[],fit:false});$('networkBadge').textContent=shared?'NETWORK':'PERSONAL';$('networkBadge').classList.toggle('live',Boolean(shared));if($('currentCellLabel')){$('currentCellLabel').textContent=last?.market_cell||last?.dropoff_market_cell||'CELL LEARNING'}if($('homeMapStatus'))$('homeMapStatus').textContent=features.length?`${features.length} learned cells · tap a cell for offer flow, confidence, $/hr and merchants`:'Capture offers while online to train cells.';$('mapStatus').textContent=features.length?`${features.length} learned restaurant-flow cell${features.length===1?'':'s'} · HOT/WARM/COOL/DEAD is based on observed offer flow, payout quality, recency, and confidence.`:'Capture offers while online. Unknown Uber supply is inferred from the market response you observe: offers per online exposure-hour.';}catch(e){$('mapStatus').textContent=`Map unavailable: ${e.message}`}}
function activeRows(){const start=Date.parse(shift()?.startedAt||statsData?.activeShift?.started_at);return signalOffers().filter(o=>['accepted','arrived','picked_up'].includes(o.state)&&Date.parse(o.captured_at)>= (Number.isFinite(start)?start:Date.now()-43200000));}
function freshOffer(){return signalOffers().find(o=>o.state==='observed'&&Date.now()-Date.parse(o.captured_at)<=60000);}
function renderActiveDelivery(){const drawer=$('orderDrawer');if(!drawer)return;let el=$('activeDeliveryStatus');if(!el){el=document.createElement('div');el.id='activeDeliveryStatus';el.style.cssText='font-size:12px;padding:8px 13px;color:#c8d4d1;overflow-wrap:anywhere';(drawer.querySelector('.order-detail')||drawer).prepend(el);}const rows=activeRows();const badge=$('activeOrderBadge');if(badge){badge.hidden=!rows.length;badge.style.pointerEvents='auto';badge.style.cursor='pointer';badge.setAttribute('role','button');badge.tabIndex=0;badge.onclick=async()=>{if(orderActionBusy)return;orderActionBusy=true;try{const selected=await chooseDelivery(activeRows());if(selected)await finishSelected(selected)}catch(e){alert(e.message)}finally{orderActionBusy=false}};badge.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();badge.click()}};badge.textContent=rows.length?'ON DELIVERY · '+money(rows.reduce((n,o)=>n+Number(o.payout||0),0))+' · '+rows.map(o=>o.merchant||'Order').join(' + '):'';}el.hidden=!rows.length;el.textContent=rows.map(o=>(o.merchant||'Unknown merchant')+' · '+money(o.payout)+' · '+(o.stack_count||1)+' delivery(s)').join(' / ');}
function renderUndo(){const drawer=$('orderDrawer');if(!drawer)return;let btn=$('undoOrderControl');if(!btn){btn=document.createElement('button');btn.id='undoOrderControl';btn.type='button';btn.className='ghost';btn.style.cssText='width:100%;margin-top:8px;min-height:40px';(drawer.querySelector('.order-detail')||drawer).append(btn);}const events=(statsData?.recentEvents||[]).filter(e=>['accepted','picked_up','dropoff','delivered','undo_picked_up','undo_dropoff','undo_accepted','undo_delivered','rejected','undo_rejected'].includes(e.event)).sort((a,b)=>Date.parse(b.captured_at)-Date.parse(a.captured_at));const e=events[0],o=signalOffers().find(x=>x.id===e?.offer_id);const eligible=o&&['accepted','picked_up','dropoff','delivered'].includes(e.event)&&(o.state===e.event||(o.stack_count>1&&['accepted','picked_up'].includes(o.state)))&&Date.now()-Date.parse(e.captured_at)<120000;btn.hidden=!eligible;btn.textContent=e?.event==='delivered'?'Undo finish':e?.event==='picked_up'?'Undo pickup':e?.event==='dropoff'?'Undo drop-off':'Undo acceptance';btn.onclick=async()=>{if(!eligible||!confirm('Reverse this order action?'))return;btn.disabled=true;try{const out=await api('/api/action',{method:'POST',body:JSON.stringify({state:'undo',offerId:o.id})});if(!out.persisted||out.error)throw Error(out.error||'Undo not confirmed');offers=offers.map(x=>x.id===o.id?{...x,state:out.state,final_payout:null,...(out.picked?{picked_stops:out.picked,dropped_stops:out.dropped}:{})}:x);await refreshData();}catch(err){alert(err.message)}finally{btn.disabled=false;}};}

function render(){renderActiveDelivery();renderUndo();document.body.classList.toggle('shift-active',Boolean(shift()));const s=shift(),p=profile(),rec=recommendation(),last=freshOffer()||activeRows().at(-1)||signalOffers()[0];const work=idleState(),active=Boolean(work.busy),lastState=String(last?.state||'').toLowerCase(),actionable=Boolean(freshOffer()||activeRows().length);
 document.body.classList.toggle('has-actionable-offer',actionable);
 const quick=$('quickNext'),toPickUp=activeRows().some(o=>o.state!=='picked_up');if(quick){quick.classList.toggle('hidden',!actionable);quick.textContent=freshOffer()?'Accept':toPickUp?'I picked it up':'I dropped it off';}
 if($('finishOrder')){$('finishOrder').hidden=!!freshOffer()||!toPickUp||!$('orderDrawer').open;$('finishOrder').textContent='Finish without a pickup time'}renderStops();
if($('moveCard'))$('moveCard').classList.add('hidden');if($('acceptBtn'))$('acceptBtn').hidden=!freshOffer();if($('rejectBtn')){$('rejectBtn').hidden=!freshOffer();$('rejectBtn').textContent='Skip';}if($('cancelOrderBtn'))$('cancelOrderBtn').hidden=!['accepted','arrived','picked_up'].includes(lastState);if($('orderDrawer')){$('orderDrawer').classList.toggle('active-delivery',active);if(!actionable&&$('undoOrderControl')?.hidden)$('orderDrawer').open=false;document.body.classList.toggle('has-recent-undo',!$('undoOrderControl')?.hidden);}if($('orderSummary'))$('orderSummary').textContent=last?(freshOffer()?`${decisionForOffer(last).verdict} ${money(last.payout)} ${last.merchant||'Offer'}`:active?(activeRows().length>1?`${activeRows().length} orders, ${money(activeRows().reduce((n,o)=>n+Number(o.payout||0),0))}`:`${lastState==='picked_up'?'On the way':'Go pick up'}, ${money(last.payout)} ${last.merchant||'Delivery'}`):`${money(last.payout)} · last order`):'No active order';if(!last&&$('lastDestination'))$('lastDestination').textContent='Destination unknown';{const badge=$('blockBadge'),label=badge?.querySelector('.status-label');if(label)label.textContent=String(s?'● Online':'● Offline').replace(/^●\s*/, '');}$('blockBadge').classList.toggle('live',!!s);$('advice').textContent=rec.advice;$('reason').textContent=rec.reason;if($('relocationReason'))$('relocationReason').textContent=rec.reason;if($('relocationType'))$('relocationType').textContent=active?'ACTIVE DELIVERY':rec.advice;$('radius').textContent=rec.radius;$('confidence').textContent=rec.confidence;$('targetMetric').textContent=`$${p.target}`;$('zone').textContent=last?.zone||'—';const idle=s?idleState().minutes:null;$('idle').textContent=idle==null?'—':`${Math.round(idle)}m`;const r=recent(60);$('pingsHr').textContent=r.length?r.length.toFixed(1):'—';const md=median(r.map(effectiveDph));const decisions=signalOffers().filter(o=>['accepted','completed','delivered','rejected'].includes(o.state)),taken=decisions.filter(o=>['accepted','completed','delivered'].includes(o.state)).length;$('takeRate').textContent=decisions.length?`${Math.round(taken/decisions.length*100)}%`:'—';if(last){renderOrderMirrors(last);const lastDph=effectiveDph(last);if($('offerDph'))$('offerDph').textContent=lastDph?`${Math.round(lastDph)}`:'—';$('lastMerchant').textContent=last.merchant||'Unknown merchant';$('lastPay').textContent=money(last.payout);$('lastMiles').textContent=last.miles?`${Number(last.miles).toFixed(1)} mi`:'—';$('lastEta').textContent=last.eta_minutes?`${last.eta_minutes}m Uber`:last.radar_eta_minutes?`${Math.round(Number(last.radar_eta_minutes))}m Radar`:'—';const dropHeat=heatForCell(last.dropoff_market_cell);$('lastDestination').textContent=last.dropoff_zone?`→ ${last.dropoff_zone}${dropHeat?` · ${dropHeat}`:''}`:last.dropoff_text?`Destination hint: ${last.dropoff_text}`:'Destination unknown';const d=effectiveDph(last),state=String(last.state||'observed').toLowerCase(),idleNow=idleState().minutes??0,mode=idleNow>=15?'escape':idleNow>=8?'slow':'normal',strategicReturn=!last.is_shop&&Number(last.payout)>=7&&Number(last.miles)>0&&Number(last.miles)<=2.5&&['HOT','WARM'].includes(String(dropHeat||'').toUpperCase())&&d>=18,arRaw=riderSettings.acceptance_rate_current,arCurrent=arRaw==null||arRaw===''?null:Number(arRaw),arFloor=Number(riderSettings.acceptance_rate_floor??30),arProtected=Number.isFinite(arCurrent)&&arCurrent<=arFloor+2,factor=mode==='escape'?.62:mode==='slow'?.72:.80,borderFactor=Math.max(.50,factor-.10),decision=decisionForOffer(last),econ=decision,decisionDph=decision.rate||d,v=decision.verdict,actionable=Boolean(freshOffer());if($('decisionWhy'))$('decisionWhy').textContent=actionable?(decision.cashReason||`Bank ${money(last.payout)} toward today's goal.`):`${lifecycleLabel(last)} · Radar records the completed cash and next offer.`;if($('queueTitle'))$('queueTitle').textContent=actionable?'New offer':['delivered','completed','rejected','passed'].includes(state)?'Last order':lifecycleLabel(last);$('lastVerdict').textContent=actionable?v:lifecycleLabel(last);$('lastVerdict').className=`pill ${actionable?v.toLowerCase():'state-'+state}`}{const b=$('shiftBtn'),label=b?.querySelector('.shift-label');if(label)label.textContent=s?'End shift':'Start shift';b?.classList.toggle('live',!!s);b?.setAttribute('aria-label',s?'End shift':'Start shift');}if(document.activeElement!==$('token'))$('token').value=token();updateClock();}
function renderLiveGoals(){if(!statsData)return;const g=goals(),block=blockFor(),dayEarned=Number(statsData?.todayCapturedEarnings??0),blockEarned=Number(statsData?.blockEarnings??0),dayGoal=Number(policyPrefs().dailyGoal||g.daily||200),blockGoal=Number(g.blocks?.[block]||0);if($('dailyRemaining'))$('dailyRemaining').textContent=`${money(Math.max(0,dayGoal-dayEarned))} left`;if($('blockPace'))$('blockPace').textContent=blockGoal?`${Math.round(blockEarned/blockGoal*100)}%`:'Flex';if($('todayEarned'))$('todayEarned').textContent=(statsData?.todayEarningsConfirmed?'':'~')+money(dayEarned);if($('homeGoalRemaining'))$('homeGoalRemaining').textContent=money(Math.max(0,dayGoal-dayEarned));$('goalCaption').textContent='To $'+dayGoal;
 const minutes=workMinutesLeft();
 $('activityRate').textContent=minutes?money(Math.max(0,dayGoal-dayEarned)*60/minutes):'—';
 if($('dailyGoal'))$('dailyGoal').textContent=money(dayGoal);if($('dailyGoalBar'))$('dailyGoalBar').style.width=`${Math.min(100,dayGoal?dayEarned/dayGoal*100:0)}%`;if($('liveBlockName'))$('liveBlockName').textContent=block;if($('blockEarned'))$('blockEarned').textContent=money(blockEarned);if($('blockGoal'))$('blockGoal').textContent=money(blockGoal);if($('blockGoalBar'))$('blockGoalBar').style.width=`${Math.min(100,blockGoal?blockEarned/blockGoal*100:0)}%`;}
function renderDispatchControls(){
 const p=policyPrefs(),health=$('dispatchModelHealth'),status=$('uberSyncStatus');
 for(const [id,value] of [['calibrationDay',p.calibrationDay],['radarStopTime',p.stopTime],['radarGoal',p.dailyGoal||200],['batteryMilesLeft',p.batteryMiles??'']]){const input=$(id);if(input&&document.activeElement!==input)input.value=value}
 const m=model();
 if(health)health.textContent=m?'Model v'+m.version+' · '+m.offersObservedAvailable+' distinct offers matched to '+Math.round(m.verifiedAvailableMinutes)+' GPS-verified zone minutes / '+Math.round(m.shiftAvailableMinutes||0)+' total observed shift minutes · '+m.completedWindows+' delivery windows · '+(trainingDay()?'CALIBRATION TODAY':'LIVE POLICY')+' · '+(batteryRemaining()==null?'battery estimate missing':'estimated '+batteryRemaining()+' miles left')+'.':'Waiting for GPS/exposure telemetry. Default policy: bank feasible orders.';
 const f=liveMatrix?.evidence?.forecast;
 if(health&&f)health.textContent+=f.status==='estimated'?' Forecast '+money(f.median)+' median, '+money(f.p10)+' to '+money(f.p90)+' (10th–90th percentile).':' Forecast needs more verified observations.';
 if($('earningsSourceLabel'))$('earningsSourceLabel').textContent=statsData?.todayEarningsSource==='uber_manual_total'?'Uber daily total (manual)':statsData?.todayEarningsSource==='uber_csv'?'Uber imported trips (may be partial)':'Estimated';
 if(status&&statsData?.todayEarningsUpdatedAt)status.textContent='Latest manual Uber total: '+money(statsData.todayEarnings)+' · '+new Date(statsData.todayEarningsUpdatedAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'. Update whenever Uber total changes.';
 if($('uberTodayTotal')&&document.activeElement!==$('uberTodayTotal')&&statsData?.todayEarningsSource==='uber_manual_total')$('uberTodayTotal').value=Number(statsData.todayEarnings).toFixed(2);
}
function renderHistoryPages(){if(!statsData)return;const tm=v=>v?new Date(v).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'—';if($('statsTodayEarned'))$('statsTodayEarned').textContent=(statsData.todayEarningsConfirmed?'':'~')+money(statsData.todayEarnings||0);if($('statsTodayOrders'))$('statsTodayOrders').textContent=statsData.todayOrders||0;if($('statsTodayRate'))$('statsTodayRate').textContent=statsData.todayOnlineMinutes>0?money(statsData.todayOnlineDph||0):statsData.todayCompletedDph==null?'—':money(statsData.todayCompletedDph);if($('statsTotalEarned'))$('statsTotalEarned').textContent=money(statsData.totalEarnings||0);if($('historyTodayTotal'))$('historyTodayTotal').textContent=money(statsData.todayCapturedEarnings??statsData.todayEarnings??0);if($('historyTotalLabel'))$('historyTotalLabel').textContent='captured today';if($('completedHistory'))$('completedHistory').innerHTML=(statsData.editableDeliveries||[...(statsData.todayCompleted||[])].reverse()).map(o=>{const start=o.accepted_at||o.captured_at,end=o.delivered_at;const day=start?new Date(start).toLocaleDateString():'',today=day===new Date().toLocaleDateString();return `<article class="delivery-history-row"><div class="history-main"><b>${safeText(o.merchant||'Unknown merchant')}</b><span>${today?'':day+' '}${tm(start)} to ${tm(end)}${o.miles?', '+Number(o.miles).toFixed(1)+' mi':''}</span></div><button type="button" class="history-payout-edit" data-payout-id="${o.id}" aria-label="Edit payout, ${money(o.payout)}">${money(o.payout)}<small>Edit</small></button></article>`}).join('')||'<p class="hint">No completed deliveries yet today.</p>';if($('captureHistory'))$('captureHistory').innerHTML=signalOffers().filter(o=>!['delivered','completed'].includes(String(o.state))).slice(0,20).map(o=>{const state=String(o.state||'observed').toLowerCase(),label=lifecycleLabel(o),miles=o.miles?`${Number(o.miles).toFixed(1)} mi`:'Distance —';return `<article class="capture-history-row state-${state}"><div class="capture-offer-main"><b>${safeText(o.merchant||'Unknown capture')}</b><div class="capture-meta"><span class="capture-state">${label}</span><span>${miles}</span></div></div><div class="capture-offer-value"><strong>${money(o.payout)}</strong><time>${tm(o.captured_at)}</time></div></article>`}).join('')||'<p class="hint">No other offers yet.</p>';}
function renderStats(){if(!statsData)return;const adv=statsData.radarAdvantage||{};if($('advantageValue'))$('advantageValue').textContent=(Number(adv.estimatedValue||0)>=0?'+':'')+money(Number(adv.estimatedValue||0));if($('advantageEvaluated'))$('advantageEvaluated').textContent=adv.evaluated||0;if($('advantageRecord'))$('advantageRecord').textContent=`${adv.wins||0}–${adv.losses||0}`;if($('advantageAverage'))$('advantageAverage').textContent=(Number(adv.avgPerDecision||0)>=0?'+':'')+money(Number(adv.avgPerDecision||0));const goal=Number(statsData.monthlyGoal||4000),earned=Number(statsData.totalEarnings||0),pct=Math.max(0,Math.min(100,earned/goal*100));if($('goalTitle'))$('goalTitle').textContent=`${goal.toLocaleString()} monthly goal`;if($('goalPct'))$('goalPct').textContent=`${Math.round(pct)}%`;if($('goalBar'))$('goalBar').style.width=`${pct}%`;if($('actualEarnings'))$('actualEarnings').textContent=money(earned);if($('onlineRate'))$('onlineRate').textContent=`${Number(statsData.onlineDph||0).toFixed(0)}`;if($('moneyRateMirror'))$('moneyRateMirror').textContent=`${Number(statsData.onlineDph||0).toFixed(0)}`;if($('completedCount'))$('completedCount').textContent=statsData.completed||0;if($('todayOrders'))$('todayOrders').textContent=statsData.todayOrders||0;if($('todayOnlineRate'))$('todayOnlineRate').textContent=statsData.todayOnlineMinutes>0?Number(statsData.todayOnlineDph||0).toFixed(0):statsData.todayCompletedDph==null?'—':Number(statsData.todayCompletedDph).toFixed(0);if($('trueIdle'))$('trueIdle').textContent=statsData.activeShift?`${Math.round(statsData.idleMinutes||0)}m`:'—';if($('blockOffers'))$('blockOffers').textContent=statsData.offers||0;if($('blockZone'))$('blockZone').textContent=statsData.recentEvents?.at(-1)?.zone||signalOffers()[0]?.zone||'—';if($('blockTitle'))$('blockTitle').textContent=statsData.activeShift?`${blockFor()} · LIVE`:'Not working';if($('paceText')){const hours=Number(statsData.onlineMinutes||0)/60;$('paceText').textContent=hours?`${hours.toFixed(1)} online hours tracked · ${money(Math.max(0,goal-earned))} remaining toward goal.`:'Start a shift to build your earnings pace.'}if($('merchantStats')){$('merchantStats').innerHTML=(statsData.merchantStats||[]).slice(0,6).map(m=>`<div class="merchant-row"><b>${safeText(m.merchant)}</b><span>${m.offers} offers · ${m.completed} done · ${m.avgPickupMinutes==null?'pickup time learning':m.avgPickupMinutes+'m to get the food'}</span></div>`).join('')||'<p class="hint">Complete deliveries to build restaurant stats.</p>'}renderLiveGoals();renderZoneRankings();renderHistoryPages();renderDispatchControls();renderStartPlan();updateServerClock()}
function updateServerClock(){if(!$('serverShiftClock'))return;const total=Math.max(0,Number(statsData?.todayOnlineMinutes||0)),h=Math.floor(total/60),m=Math.floor(total%60);$('serverShiftClock').textContent=`${h}h ${String(m).padStart(2,'0')}m`}
function renderRiderSettings(){if(!$('speedLow'))return;$('speedLow').value=Number(riderSettings.speed_low_mph||12);$('speedMid').value=Number(riderSettings.speed_mid_mph||16);$('speedHigh').value=Number(riderSettings.speed_high_mph||20);$('serviceOverhead').value=Number(riderSettings.service_overhead_minutes??4.5);$('profileTarget').value=Number(riderSettings.target_dph||35);if($('acceptanceRateCurrent'))$('acceptanceRateCurrent').value=riderSettings.acceptance_rate_current??'';if($('acceptanceRateFloor'))$('acceptanceRateFloor').value=Number(riderSettings.acceptance_rate_floor??30);$('activeSpeedBadge').textContent=String(riderSettings.active_speed_level||'high').toUpperCase();document.querySelectorAll('[data-speed-level]').forEach(b=>b.classList.toggle('selected',b.dataset.speedLevel===riderSettings.active_speed_level));}
async function saveRiderSettings(overrides={}){const payload={vehicle:profile().vehicle,target_dph:Number($('profileTarget')?.value||riderSettings.target_dph||35),speed_low_mph:Number($('speedLow')?.value||riderSettings.speed_low_mph||12),speed_mid_mph:Number($('speedMid')?.value||riderSettings.speed_mid_mph||16),speed_high_mph:Number($('speedHigh')?.value||riderSettings.speed_high_mph||20),active_speed_level:overrides.active_speed_level||riderSettings.active_speed_level||'high',service_overhead_minutes:Number($('serviceOverhead')?.value??riderSettings.service_overhead_minutes??4.5),acceptance_rate_current:$('acceptanceRateCurrent')?.value===''?null:Number($('acceptanceRateCurrent')?.value??riderSettings.acceptance_rate_current),acceptance_rate_floor:Number($('acceptanceRateFloor')?.value??riderSettings.acceptance_rate_floor??30)};const out=await api('/api/settings',{method:'POST',body:JSON.stringify(payload)});riderSettings={...riderSettings,...(out.settings||payload)};saveProfile({target:Number(riderSettings.target_dph||35),vehicle:riderSettings.vehicle||profile().vehicle});renderRiderSettings();render();return riderSettings;}
let orderActionBusy=false;
async function actionFix(){
 if(position?.accuracy<=100&&Date.now()-position.capturedAt<30000)return position;
 const fix=await Promise.race([getLocation(true).catch(()=>null),new Promise(r=>setTimeout(()=>r(null),1300))]);
 return fix?.accuracy<=100?fix:null;
}
function chooseDelivery(rows,question='Which delivery did you finish?'){
 return new Promise(resolve=>{
 const dialog=document.createElement('dialog');dialog.style.cssText='background:#10191e;color:#edf5f1;border:1px solid #8ebd62;border-radius:18px;padding:20px;width:min(90vw,420px);max-height:80vh;overflow:auto';
 const title=document.createElement('h2');title.textContent=question;dialog.append(title);
 let settled=false;const done=value=>{if(settled)return;settled=true;dialog.close();dialog.remove();resolve(value)};
 for(const row of rows){const button=document.createElement('button');button.type='button';button.className='ghost full';button.style.cssText='display:block;width:100%;min-height:56px;margin:10px 0;text-align:left;white-space:normal';button.textContent=(row.merchant||'Order')+' · '+money(row.payout);button.onclick=()=>done(row);dialog.append(button)}
 const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost full';cancel.textContent='Cancel';cancel.onclick=()=>done(null);dialog.append(cancel);dialog.addEventListener('cancel',e=>{e.preventDefault();done(null)});document.body.append(dialog);dialog.showModal();
 });
}
async function finishSelected(order){
 const fix=await actionFix();
 const r=await api('/api/action',{method:'POST',body:JSON.stringify({state:'delivered',offerId:order.id,...fix})});
 if(!r.persisted)throw Error('Finish not confirmed');
 notice('Finished, '+money(order.payout),'finish');await refreshData(true);if(!activeRows().length)await requestSpot();
}
// Every order the rider is carrying, one row each, whether Uber sent them as one stacked offer or as separate offers.
function carried(){
 return activeRows().slice().reverse().flatMap(o=>{
  const n=Math.max(1,Number(o.stack_count)||1);
  if(n<2)return [{o,stop:null,name:o.merchant||'Order',picked:o.state==='picked_up',dropped:false}];
  const names=o.merchants||[],same=names.length<n;
  return Array.from({length:n},(_,i)=>({o,stop:i+1,name:same?(o.merchant||'Order')+', order '+(i+1):names[i],picked:(o.picked_stops||[]).includes(i+1),dropped:(o.dropped_stops||[]).includes(i+1)}));
 });
}
// Offers Radar saw this shift that were neither accepted nor skipped. The Accept button lasts a minute, and an order can be
// taken in Uber without it, so for a while they can still be added.
const NOT_TAKEN='radar_not_taken',notTaken=()=>{try{return JSON.parse(localStorage.getItem(NOT_TAKEN))||[]}catch{return []}};
function unanswered(now=Date.now()){
 const start=Date.parse(shift()?.startedAt||statsData?.activeShift?.started_at),no=notTaken();if(!Number.isFinite(start))return [];
 return signalOffers().filter(o=>['observed','passed'].includes(o.state)&&Date.parse(o.captured_at)>=start&&now-Date.parse(o.captured_at)>60000&&now-Date.parse(o.captured_at)<2700000&&!no.includes(o.id)).slice(0,2);
}
async function answerOffer(id,took){
 const o=offers.find(x=>x.id===id);if(!o||orderActionBusy)return;
 if(!took){localStorage.setItem(NOT_TAKEN,JSON.stringify([...notTaken(),id].slice(-60)));stopHtml='';return render()}
 orderActionBusy=true;
 try{const r=await api('/api/action',{method:'POST',body:JSON.stringify({state:'took',offerId:id})});if(r.error||!r.persisted)throw Error(r.error||'Not saved. Try again.');
  offers=offers.map(x=>x.id===id?{...x,state:'accepted'}:x);notice('Added, '+money(o.payout),'accept');render();await refreshData(true)}
 catch(e){play('error');alert(e.message)}finally{orderActionBusy=false;stopHtml='';render()}
}
async function addMissed(){
 if(orderActionBusy)return;const typed=prompt('What did the order pay?');if(typed==null)return;
 const payout=Number(String(typed).replace(/[^0-9.]/g,''));if(!(payout>0&&payout<=300))return alert('Enter the pay, like 5.25');
 const merchant=prompt('Which restaurant? You can leave this empty.')||'';orderActionBusy=true;
 try{const r=await api('/api/action',{method:'POST',body:JSON.stringify({state:'missed',payout,merchant})});if(r.error||!r.persisted)throw Error(r.error||'Not saved. Try again.');notice('Added, '+money(payout),'accept');await refreshData(true)}
 catch(e){play('error');alert(e.message)}finally{orderActionBusy=false;stopHtml='';render()}
}
let stopHtml='';
function renderStops(){
 const box=$('stopList'),rows=carried(),many=rows.length>1,one=activeRows().length===1;
 const asked=unanswered();document.body.classList.toggle('many-stops',many);box.hidden=!many&&!asked.length;
 const ask=asked.map(o=>'<div class="stop ask"><b>?</b><span>'+money(o.payout)+' '+safeText(o.merchant||'Offer')+'<small>'+new Date(o.captured_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+(o.offer_kind==='addon'?' add-on':'')+'. Did you take it?</small></span><button type="button" data-took="'+o.id+'">I took it</button><button type="button" class="no" data-nottaken="'+o.id+'">No</button></div>').join('');
 const html=ask+(!many?'':rows.map((r,i)=>'<div class="stop'+(r.dropped?' done':'')+'"><b>'+(i+1)+'</b><span>'+safeText(r.name)+'<small>'+(r.dropped?'Dropped off':r.picked?'You have it':'Not picked up yet')+'</small></span>'+(r.dropped?'':'<button type="button" data-stop="'+i+'">'+(r.picked?'Dropped it':'Got it')+'</button>')+'</div>').join(''));
 if(html!==stopHtml){stopHtml=html;box.innerHTML=html}
 if(!many)return;
 $('quickNext').classList.toggle('hidden',!freshOffer());
 // One tap for all of them, when they are all at the same step.
 const left=rows.filter(r=>!r.dropped),same=left.every(r=>r.picked)||left.every(r=>!r.picked),button=$('finishOrder');
 button.hidden=!!freshOffer()||!one||left.length<2||!same;button.textContent=(left[0]?.picked?'Dropped':'Got')+(left.length===2?' both':' all '+left.length);
}
async function stepOrder(o,action,extra={}){
 if(orderActionBusy)return;orderActionBusy=true;
 document.querySelectorAll('#stopList button').forEach(b=>b.disabled=true);
 try{
  const fix=await actionFix(),result=await api('/api/action',{method:'POST',body:JSON.stringify({state:action,offerId:o.id,...extra,...(fix||{})})});
  if(result.error||!result.persisted)throw Error(result.error||'Not saved. Try again.');
  offers=offers.map(x=>x.id===o.id?{...x,state:result.state,...(result.picked?{picked_stops:result.picked,dropped_stops:result.dropped}:{})}:x);
  const done=result.state==='delivered';
  notice(done?'Finished, '+money(o.payout):action==='picked_up'?'Picked up':'Dropped off',done?'finish':action==='picked_up'?'pickup':'accept');
  render();await refreshData(true);if(!activeRows().length)await requestSpot();
 }catch(e){play('error');alert(e.message)}
 finally{orderActionBusy=false;stopHtml='';render()}
}
// Accept, picked up, finished. Finishing without a pickup is allowed: that order then counts for its total time only.
async function mark(state){if(orderActionBusy)return;orderActionBusy=true;try{
const waiting=activeRows().filter(o=>o.state!=='picked_up'),chosen=state!=='next'?state:freshOffer()?'accepted':waiting.length?'picked_up':'delivered';
let last=['accepted','rejected'].includes(chosen)?freshOffer():chosen==='picked_up'?waiting.at(-1):activeRows().at(-1);if(!last)return;
if(chosen==='picked_up'&&waiting.length>1){last=await chooseDelivery(waiting,'Which order did you pick up?');if(!last)return}
if(chosen==='delivered'&&activeRows().length>1){const selected=await chooseDelivery(activeRows());if(!selected)return;return await finishSelected(selected)}
const fix=await actionFix();const result=await api('/api/action',{method:'POST',body:JSON.stringify({state:chosen,offerId:last.id,...(fix||{})})});if(result.error||!result.persisted)throw Error(result.error||'Order not confirmed');offers=offers.map(o=>o.id===last.id?{...o,state:result.state}:o);notice({accepted:'Accepted',picked_up:'Picked up',delivered:'Finished, '+money(last.payout),rejected:'Skipped'}[result.state]||result.state,{accepted:'accept',picked_up:'pickup',delivered:'finish',rejected:'tap'}[result.state]);render();await refreshData(true);if(result.state==='delivered'&&!activeRows().length)await requestSpot();}catch(e){play('error');alert(e.message)}finally{orderActionBusy=false;}}
async function cancelActiveOrder(){const rows=activeRows();let last=rows[0];if(rows.length>1){const n=prompt('Select the order you cancelled in Uber\\n'+rows.map((x,i)=>(i+1)+' · '+(x.merchant||'Order')).join('\\n'));last=rows[Number(n)-1]}const state=String(last?.state||'').toLowerCase();if(!last||!['accepted','arrived','picked_up'].includes(state))return alert('There is no active Radar order to cancel.');if(!confirm(`Cancel ${last.merchant||'this order'} in Radar?\n\nThis only updates Radar. You still need to cancel/unassign it in Uber.`))return;try{await api('/api/action',{method:'POST',body:JSON.stringify({state:'cancelled',offerId:last.id})});await refreshData()}catch(e){alert(e.message)}}
function buildShiftRecap(endedShift){const started=new Date(endedShift?.started_at||endedShift?.startedAt||Date.now()),ended=new Date(endedShift?.ended_at||Date.now()),duration=Math.max(0,(ended-started)/60000),orders=(statsData?.todayCompleted||[]).filter(o=>{const t=new Date(o.delivered_at||o.captured_at);return t>=started&&t<=ended}),earned=orders.reduce((a,o)=>a+Number(o.payout||0),0),rate=duration?earned/(duration/60):0,goal=Number(goals().daily||175),idle=Math.max(0,Number(statsData?.idleMinutes||0)),adv=statsData?.radarAdvantage||{},blocks=[['BREAKFAST',6,10.5],['LUNCH',10.5,14.5],['DINNER',16.5,21],['LATE',21,24]],worked=new Set(orders.map(o=>blockFor(new Date(o.accepted_at||o.captured_at)))),missed=blocks.filter(([b])=>Number(goals().blocks?.[b]||0)>0&&!worked.has(b)).map(([b])=>b),longest=orders.length?orders.reduce((best,o)=>{const mins=(new Date(o.delivered_at)-new Date(o.accepted_at||o.captured_at))/60000;return mins>(best.mins||0)?{merchant:o.merchant,mins}:best},{}):null,leaks=[];if(missed.length)leaks.push(`No completed orders in ${missed.join(' / ')}. Those goal blocks were missed or produced no completions.`);if(idle>=15)leaks.push(`Shift ended with ${Math.round(idle)} minutes idle; review the last waiting pocket and reposition timing.`);if(rate<Number(riderSettings.target_dph||35))leaks.push(`Actual shift pace was ${money(rate)}/online hr versus your ${money(riderSettings.target_dph||35)} target.`);if(longest?.mins>40)leaks.push(`${longest.merchant||'One delivery'} occupied about ${Math.round(longest.mins)} minutes — check whether merchant wait or distance caused it.`);if(!leaks.length)leaks.push('No major execution leak is obvious from the tracked data. Keep collecting location and lifecycle data.');return{earned,duration,orders:orders.length,rate,goal,missed,leaks,adv};}
function showShiftRecap(endedShift){const r=buildShiftRecap(endedShift);$('recapTitle').textContent='Session complete';$('recapHero').innerHTML='<div style="display:grid;gap:12px"><strong style="font-size:2rem">'+money(r.earned)+'</strong><span>'+Math.round(r.duration)+' min online · '+r.orders+' deliveries</span><span>'+money(r.rate)+'/hr</span></div>';$('recapLeaks').textContent='';$('recapDecisions').textContent='';$('recapNext').textContent='';$('shiftRecap').classList.remove('hidden');}
let shiftChanging=false;
async function toggleShift(){if(shiftChanging)return;shiftChanging=true;const btn=$('shiftBtn');if(btn)btn.disabled=true;try{if(shift()){const out=await api('/api/shift',{method:'POST',body:JSON.stringify({action:'end'})});if(!out.shift?.ended_at)throw new Error('Shift end was not confirmed');await pingPresence('shift_end');saveShift(null);matrixAt=0;liveMatrix=null;if(heartbeat)clearInterval(heartbeat);heartbeat=null;await refreshData().catch(()=>null);render();showShiftRecap(out.shift);return}const out=await api('/api/shift',{method:'POST',body:JSON.stringify({action:'start',vehicle:profile().vehicle})});if(!out.shift?.started_at)throw new Error('Shift start was not confirmed');saveShift({startedAt:out.shift.started_at});liveMatrix=null;matrixAt=0;await pingPresence('shift_start');startHeartbeat();render();renderMap();refreshData(true);}catch(e){alert(e.message)}finally{shiftChanging=false;if(btn)btn.disabled=false}}
function startHeartbeat(){if(heartbeat)clearInterval(heartbeat);heartbeat=setInterval(()=>{if(shift()&&document.visibilityState==='visible')pingPresence('heartbeat').then(()=>renderMap());renderTelemetry()},30000)}
function updateClock(){const s=shift();if(!s){$('shiftClock').textContent='0:00';return}const sec=Math.floor((Date.now()-new Date(s.startedAt))/1000),h=Math.floor(sec/3600),m=Math.floor((sec%3600)/60);$('shiftClock').textContent=`${h}:${String(m).padStart(2,'0')}`}
async function testCapture(){try{const p=await getLocation(true).catch(()=>({})),last=offers[0],idleMinutes=last?minsSince(last.captured_at):0,out=await api('/api/capture',{method:'POST',body:JSON.stringify({text:$('testText').value,...p,idleMinutes,vehicle:profile().vehicle,acceptanceRate:riderSettings.acceptance_rate_current,acceptanceRateFloor:riderSettings.acceptance_rate_floor})});alert(`${out.verdict} · ${out.parsed.merchant||'merchant?'} · ${out.rate?`$${Math.round(out.rate.dollarsPerHour)}/hr`:'rate?'}`);await refreshData()}catch(e){alert(e.message)}}
const onboardSteps=[
 ()=>`<div class="kicker">COURIER RADAR</div><h2>Earn more across the whole day.</h2><p>One cash-first decision system for Uber offers, waiting, and post-dropoff positioning.</p><div class="preview"><span class="eyebrow">DAILY CASH TARGET</span><strong>$170–$200</strong><p>Maximize total earnings, not an artificial minimum hourly rate per order.</p></div>`,
 ()=>`<div class="kicker">OBSERVED, NOT IMAGINED</div><h2>Learn from real dispatch.</h2><p>Radar measures offers received while online and available, actual delivery time, and whether waiting really pays off.</p><div class="preview"><strong>TAKE · WAIT · RETURN</strong><p>No restaurant-density guesses or automatic wandering.</p></div>`,
 ()=>`<div class="kicker">YOUR EQUIPMENT</div><h2>Keep your range available.</h2><p>Use Settings to record a battery range estimate and your planned stop time. Radar protects against trips that exceed the known reserve.</p><div class="choices"><button class="choice" data-vehicle="ebike">E-bike</button><button class="choice" data-vehicle="bike">Bike</button><button class="choice" data-vehicle="car">Car</button></div>`,
 ()=>`<div class="kicker">WAITING ZONES</div><h2>Hold until moving is justified.</h2><p>Locations only earn a recommendation after enough actual Uber offers and available GPS time. Unknown markets are marked as uncertain.</p><div class="trust"><b>No fake certainty.</b><p>Uber's internal supply and ranking rules are not public to Radar.</p></div>`,
 ()=>`<div class="kicker">ONE-TAP SCREEN CAPTURE</div><h2>Use iPhone Back Tap.</h2><p>Configure the Shortcut in Settings: screenshot → OCR → Radar. Repeat on pickup or dropoff screens to update lifecycle automatically when recognized.</p><div class="trust"><b>One capture endpoint.</b><p>When OCR cannot verify a state, use the in-app Next Stage button.</p></div>`,
 ()=>`<div class="kicker">READY</div><h2>Start the shift.</h2><p>The first day calibrates. Later decisions learn from observed outcomes. Keep Uber's actual earnings total synced for accurate goal tracking.</p><div class="preview"><strong>CASH FIRST.</strong><p>Every accepted order and observed wait improves the model.</p></div>`
];
function showOnboard(){const root=$('onboarding');if(localStorage.getItem(ONBOARD_KEY)){root.classList.add('hidden');return}root.classList.remove('hidden');renderOnboard()}
function renderOnboard(){const p=profile();$('onboardBody').innerHTML=onboardSteps[onboardStep]();$('dots').innerHTML=onboardSteps.map((_,i)=>`<i class="${i===onboardStep?'active':''}"></i>`).join('');$('backBtn').classList.toggle('hidden',onboardStep===0);$('skipBtn').classList.toggle('hidden',onboardStep===onboardSteps.length-1);$('nextBtn').textContent=onboardStep===onboardSteps.length-1?'Launch Radar':'Continue';document.querySelectorAll('[data-vehicle]').forEach(btn=>{btn.classList.toggle('selected',btn.dataset.vehicle===p.vehicle);btn.onclick=()=>{saveProfile({vehicle:btn.dataset.vehicle});renderOnboard()}});const t=$('targetInput');if(t)t.onchange=()=>saveProfile({target:Math.max(15,Math.min(100,Number(t.value)||35))});}
function nextOnboard(){if(onboardStep<onboardSteps.length-1){onboardStep++;renderOnboard()}else{localStorage.setItem(ONBOARD_KEY,'1');$('onboarding').classList.add('hidden');getLocation().catch(()=>null).finally(()=>{render();renderMap()})}}
if($('saveDispatchSettings'))$('saveDispatchSettings').onclick=async()=>{
 const value=$('batteryMilesLeft')?.value.trim()||'',miles=value===''?null:Number(value);
 if(miles!==null&&(!Number.isFinite(miles)||miles<0||miles>100))return alert('Enter a valid bike remaining range in miles.');
 const dailyGoal=Number($('radarGoal').value);if(!(dailyGoal>0&&dailyGoal<=10000))return alert('Check daily goal');
 const prefs={dailyGoal,calibrationDay:$('calibrationDay')?.value||'2026-09-29',stopTime:$('radarStopTime')?.value||'01:00',batteryMiles:miles,batteryRecordedAt:miles==null?null:new Date().toISOString()};
 savePolicyPrefs(prefs);
 $('saveDispatchSettings').disabled=true;
 try{
  const result=await api('/api/settings?resource=dispatch',{method:'POST',body:JSON.stringify(prefs)});
  if(result.policy)savePolicyPrefs(result.policy);renderLiveGoals();refreshMatrix(true);
  if($('dispatchPrefsStatus'))$('dispatchPrefsStatus').textContent='Saved on server: Shortcut and Radar now share this policy.';
 }catch(err){if($('dispatchPrefsStatus'))$('dispatchPrefsStatus').textContent='Saved on phone only; server sync failed: '+err.message}
 finally{$('saveDispatchSettings').disabled=false}
 render();renderIdleCommand();renderDispatchControls();
};
if($('saveUberToday'))$('saveUberToday').onclick=async()=>{
 const input=$('uberTodayTotal'),v=Number(input?.value);
 if(!input?.value.trim()||!Number.isFinite(v)||v<0||v>5000)return alert('Enter the Uber daily earnings total shown in your app.');
 $('saveUberToday').disabled=true;if($('uberSyncStatus'))$('uberSyncStatus').textContent='Recording total...';
 try{await api('/api/earnings',{method:'POST',body:JSON.stringify({dailyTotal:v})});await refreshData();if($('uberSyncStatus'))$('uberSyncStatus').textContent='Uber daily total recorded: '+money(v)+'.'}catch(e){if($('uberSyncStatus'))$('uberSyncStatus').textContent='Sync failed: '+e.message}
 finally{$('saveUberToday').disabled=false}
};
if($('saveRiderSettings'))$('saveRiderSettings').onclick=()=>saveRiderSettings().then(()=>refreshData()).catch(e=>alert(e.message));document.querySelectorAll('[data-speed-level]').forEach(btn=>btn.onclick=()=>saveRiderSettings({active_speed_level:btn.dataset.speedLevel}).catch(e=>alert(e.message)));if($('nextBtn'))$('nextBtn').onclick=nextOnboard;if($('backBtn'))$('backBtn').onclick=()=>{if(onboardStep>0){onboardStep--;renderOnboard()}};if($('skipBtn'))$('skipBtn').onclick=()=>{localStorage.setItem(ONBOARD_KEY,'1');$('onboarding').classList.add('hidden')};if($('captureEndpoint'))$('captureEndpoint').value=location.origin+'/api/capture';
if($('copyCaptureEndpoint'))$('copyCaptureEndpoint').onclick=async()=>{
 const url=location.origin+'/api/capture';
 try{await navigator.clipboard.writeText(url);$('copyCaptureEndpoint').textContent='Endpoint copied ✓'}
 catch{const el=$('captureEndpoint');el?.focus();el?.select();$('copyCaptureEndpoint').textContent='Select URL above and copy'}
 setTimeout(()=>{if($('copyCaptureEndpoint'))$('copyCaptureEndpoint').textContent='Copy endpoint'},1800);
};
if($('revealToken'))$('revealToken').onclick=()=>{
 const input=$('token'),button=$('revealToken');
 if(!input||!button)return;
 const visible=input.type==='text';
 input.type=visible?'password':'text';
 button.textContent=visible?'Show token':'Hide token';
 button.setAttribute('aria-pressed',String(!visible));
};
for(const button of [$('copyToken'),$('copyAccess')])if(button)button.onclick=async()=>{
 const value=token();
 if(!value){button.textContent='No saved token';setTimeout(()=>button.textContent='Copy token',1800);return;}
 try{
  await navigator.clipboard.writeText(value);
  button.textContent='Copied ✓';
 }catch{
  const input=$('token');
  if(input){input.type='text';input.value=value;input.focus();input.select();}
  button.textContent='Select and copy';
 }
 setTimeout(()=>{button.textContent='Copy token';},2200);
};
installScanner({api,getLocation,refresh:()=>refreshData(true),notice});
$('waitSpot').onclick=requestSpot;
$('idleCTA').onclick=async()=>{
 if(mapsTarget()){recordAdvice('route_opened');openRoute('apple');return}
 if(recommendation().advice==='GPS STALE'){await pingPresence('manual_sync');await refreshMatrix(true);return}
 $('scanOpen').click();
};
if($('saveToken'))$('saveToken').onclick=async()=>{const value=$('token').value.trim();if(!value){alert('Paste your capture token first.');return}localStorage.setItem(TOKEN_KEY,value);statsAt=settingsAt=matrixAt=lastFeedSync=networkAt=0;liveMatrix=statsData=null;offers=[];$('saveToken').textContent='Saved ✓';$('saveToken').disabled=true;try{await refreshData();$('saveToken').textContent=feedSyncError?'Check token':'Saved ✓'}catch{}setTimeout(()=>{$('saveToken').textContent='Save token';$('saveToken').disabled=false},1800)};if($('testBtn'))$('testBtn').onclick=testCapture;if($('quickNext'))$('quickNext').onclick=async()=>{const btn=$('quickNext');if(btn?.disabled)return;btn.disabled=true;try{await mark('next')}finally{btn.disabled=false}};if($('finishOrder'))$('finishOrder').onclick=()=>{const rows=carried();if(rows.length<2)return mark('delivered');const left=rows.filter(r=>!r.dropped);stepOrder(left[0].o,left[0].picked?'delivered':'picked_up',{all:true})};
$('orderDrawer').addEventListener('toggle',render);
$('stopList').onclick=e=>{const q=e.target.closest('[data-took],[data-nottaken]');if(q)return answerOffer(q.dataset.took||q.dataset.nottaken,!!q.dataset.took);const b=e.target.closest('[data-stop]'),r=b&&carried()[Number(b.dataset.stop)];if(r)stepOrder(r.o,r.picked?'delivered':'picked_up',r.stop?{stop:r.stop}:{})};if($('acceptBtn'))$('acceptBtn').onclick=()=>mark('accepted');if($('rejectBtn'))$('rejectBtn').onclick=()=>mark('rejected');if($('cancelOrderBtn'))$('cancelOrderBtn').onclick=cancelActiveOrder;if($('shiftBtn'))$('shiftBtn').onclick=()=>{haptic([25,35,25]);toggleShift()};if($('closeRecap'))$('closeRecap').onclick=()=>$('shiftRecap').classList.add('hidden');if($('recapDone'))$('recapDone').onclick=()=>$('shiftRecap').classList.add('hidden');if($('startPlanRefresh'))$('startPlanRefresh').onclick=async()=>{haptic(18);await pingPresence('manual_sync');await refreshData();renderStartPlan()};if($('routeToTarget'))$('routeToTarget').onclick=()=>{logRecommendation('route_learned');openRoute('apple')};if($('routeApple'))$('routeApple').onclick=()=>{logRecommendation('route_apple');openRoute('apple')};if($('routeGoogle'))$('routeGoogle').onclick=()=>{logRecommendation('route_google');openRoute('google')};if($('chooseZone'))$('chooseZone').onclick=()=>{renderZonePicker();$('zonePicker')?.classList.toggle('hidden')};if($('locateBtn'))$('locateBtn').onclick=async()=>{await getLocation();await centerRadarMap(position);await renderMap()};if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){pingPresence('visible').finally(()=>refreshData(true))}});setInterval(()=>{updateClock();updateServerClock();renderIdleCommand()},1000);setInterval(()=>{if(!document.hidden&&token())refreshData(false)},8000);startHeartbeat();showOnboard();refreshData();getLocation().then(()=>renderMap()).catch(()=>null);render();renderIdleCommand();
async function importUber(){
 const list=[...($('uberFile').files||[])],say=t=>$('importStatus').textContent=t,b=$('uberImport');if(!list.length)return say('Choose the zip file from Uber first.');
 b.disabled=true;
 try{
  const u=await import('./lib-uber.js'),files={};say('Reading your archive');
  for(const f of list)Object.assign(files,/\.zip$/i.test(f.name)?await u.unzip(await f.arrayBuffer()):{[f.name]:await f.text()});
  const h=u.readHistory(files),summary=u.summarize(h),send=b=>api('/api/earnings?resource=uber',{method:'POST',body:JSON.stringify(b)});
  if(!u.curve(summary)||!h.online.length)throw Error('The online time file is missing from this archive');
  const total=h.trips.length+h.online.length+h.extra.length;let done=0;
  for(const k of ['trips','online','extra'])for(let i=0;i<h[k].length;i+=400){const part=h[k].slice(i,i+400);await send({[k]:part});done+=part.length;say('Saving '+Math.round(100*done/total)+'%')}
  await send({summary});say('Loaded '+summary.trips+' deliveries and '+Math.round(summary.openHours+summary.activeHours)+' online hours.');play('finish');await refreshStats(true);
 }catch(e){say('Not loaded: '+e.message)}finally{b.disabled=false}
}
$('uberImport').onclick=importUber;
async function loadBusy(){
 const say=t=>$('busyStatus').textContent=t,b=$('busyLoad'),ask=run=>api('/api/heat?resource=busyness',{method:'POST',body:JSON.stringify({run})});
 b.disabled=true;say('Checking');
 try{
  let r=await ask(false);
  if(!r.total)return say('No restaurants are saved yet.');
  if(!r.ready)return say('Add BESTTIME_API_KEY_PRIVATE in Vercel and redeploy, then try again.');
  while(r.waiting&&!r.stopped){say('Loading '+(r.done+r.failed+1)+' of '+r.total);r=await ask(true)}
  say(r.done+' of '+r.total+' restaurants loaded.'+(r.failed?' BestTime has nothing for '+r.failed+'.':'')+(r.stopped?' Stopped: '+r.stopped:''));if(!r.stopped)play('finish');
 }catch(e){say('Not loaded: '+e.message)}finally{b.disabled=false}
}
document.querySelectorAll('.add-missed').forEach(b=>b.onclick=addMissed);
$('busyLoad').onclick=loadBusy;
// Fetches the street corners around the usual area once, a square at a time, while the app is open. Says nothing unless asked.
async function loadStreets(tries=0){
 if(!token()||localStorage.getItem('radar_streets')==='1')return;
 if(document.hidden)return setTimeout(()=>loadStreets(tries),30000);
 try{const r=await api('/api/heat?resource=streets',{method:'POST',body:'{}'});if(r.ready&&!r.left){localStorage.setItem('radar_streets','1');log('Streets saved');return}if(r.ready)setTimeout(()=>loadStreets(r.wait?tries+1:0),r.wait?60000:1500)}
 catch{if(tries<5)setTimeout(()=>loadStreets(tries+1),60000)}
}
setTimeout(loadStreets,15000);
function setTab(name){play('tap');const current=document.querySelector('.view.active'),next=document.querySelector(`.view[data-view="${name}"]`);if(current===next)return;const order=['live','history','money','plan'],dir=order.indexOf(name)>=order.indexOf(current?.dataset.view)?1:-1;document.documentElement.style.setProperty('--swipe-dir',dir);document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));current?.classList.add('view-leaving');next?.classList.add('view-entering');requestAnimationFrame(()=>{current?.classList.remove('active','view-leaving');next?.classList.add('active');next?.classList.remove('view-entering')});if(name==='live')setTimeout(()=>renderMap(),260);window.scrollTo({top:0,behavior:'instant'});}
document.querySelectorAll('.nav-btn').forEach(btn=>btn.onclick=()=>{haptic(12);setTab(btn.dataset.tab)});
// The top bar: money today, what is left, the pace that needs, and one mark for online. Trouble replaces the second line.
function renderTop(){
 const uh=statsData?.uber;if(uh&&!$('uberImport').disabled)$('uberState').textContent=uh.trips.toLocaleString()+' deliveries loaded, through '+new Date(uh.to).toLocaleDateString([],{month:'short',day:'numeric'})+'. Load a newer zip any time.';
 const earned=Number(statsData?.todayCapturedEarnings??0),goal=Number(policyPrefs().dailyGoal||goals().daily||200),extra=Number(statsData?.topUpToday||0),left=Math.max(0,goal-earned-extra),minutes=workMinutesLeft(),on=!!shift(),plus=extra>=1?'+~$'+Math.round(extra)+' Prop 22, ':'';
 const trouble=!token()?'Add your token in History':feedSyncError||(statsError&&statsError!=='Loading'?statsError:'')||(on&&matrixError)||(on&&presenceError?'Location not saving':'')||(lastFeedSync&&Date.now()-lastFeedSync>90000?'Not updating':'');
 document.body.classList.toggle('online',on);document.body.classList.toggle('trouble',!!trouble);
 $('topLine').textContent=trouble||(!lastFeedSync?'Connecting':!on?(plus||'Offline, ')+(left?money(left)+' to go':'goal reached'):left?plus+money(left)+' to go'+(minutes&&!plus?', needs '+money(left*60/minutes)+'/hr':''):'Goal reached, '+money(earned-goal)+' over');
 $('goalLine').firstElementChild.style.width=Math.min(100,goal?100*(earned+extra)/goal:0)+'%';
}
setInterval(()=>{renderTop();renderLive();renderHud()},1000);
watchText($('moveAction'));watchText($('orderSummary'));watchMoney($('todayEarned'));
$('moneyTop').onclick=()=>setTab('money');
$('adviceChip').onclick=()=>{play('tap');openAdvice($('adviceBody').hidden?30:0)};
$('adviceBody').addEventListener('pointerdown',()=>openAdvice(30));
{const root=document.documentElement;$('pixelToggle').checked=root.classList.contains('pixel');$('pixelToggle').onchange=e=>{root.classList.toggle('pixel',e.target.checked);try{localStorage.setItem('radar_retro',e.target.checked?'1':'0')}catch{}play('accept')}}
unlockSound();$('soundToggle').checked=soundOn();$('soundToggle').onchange=e=>{setSound(e.target.checked);play('accept')};
document.querySelectorAll('[data-sound]').forEach(b=>b.onclick=()=>play(b.dataset.sound));

document.querySelectorAll('[data-tab-jump]').forEach(b=>b.onclick=()=>setTab(b.dataset.tabJump));

// Delegate once so periodic history rendering does not remove the edit handler.
document.addEventListener('click',async e=>{
 const btn=e.target.closest?.('[data-payout-id]');if(!btn||btn.disabled)return;
 const o=(statsData?.editableDeliveries||statsData?.todayCompleted||[]).find(x=>String(x.id)===btn.dataset.payoutId);if(!o)return;
 const raw=prompt('Actual Uber payout ($) · original '+money(o.originalPayout??o.payout),Number(o.payout||0).toFixed(2));if(raw===null)return;
 const value=Number(raw.trim().replace(/^\$/,''));if(!raw.trim()||!Number.isFinite(value)||value<0||value>1000){alert('Enter a valid payout between $0 and $1,000.');return;}
 btn.disabled=true;try{await api('/api/earnings',{method:'POST',body:JSON.stringify({offerId:o.id,finalPayout:value})});await refreshData();}catch(err){alert('Unable to save payout: '+err.message);}finally{btn.disabled=false;}
});
