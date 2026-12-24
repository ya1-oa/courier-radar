// Take or skip. An offer is worth its real pay over the minutes it uses, the ride back included. Skipping is worth what
// waiting for the next good one brings in. Skip only when waiting is worth more.
const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0);
// Uber shows base pay and tip as one number. The guarantee tops up only the base, so the two are told apart by distance first.
export function worth({payout,miles,minutes,stack=1},s){
 payout=Number(payout);if(!(s?.floor>0))return payout;
 const fit=Array.isArray(s.basePay)&&s.basePay.every(Number.isFinite)?s.basePay:null;
 const base=fit?Math.min(payout,Math.max(1,stack||1)*fit[0]+fit[1]*(miles==null||!Number.isFinite(+miles)?1.5:+miles)):payout*(1-(s.tipShare??0));
 return Math.max(base,s.floor*minutes/60)+payout-base;
}
export const ENOUGH=20;
// Dollars an hour that make taking and waiting equal: arrivals an hour times the average gain over that rate.
export function bar(perHour,offers,s){
 const rows=offers.map(o=>({pay:worth({payout:o.payout,miles:o.miles,minutes:+o.eta_minutes,stack:o.stack_count},s),h:+o.eta_minutes/60})).filter(o=>o.pay>0&&o.h>=.05);
 if(!(perHour>0)||rows.length<ENOUGH)return null;
 let lo=0,hi=300;
 for(let i=0;i<40;i++){const m=(lo+hi)/2;if(perHour*sum(rows,o=>Math.max(0,o.pay-m*o.h))/rows.length>m)lo=m;else hi=m}
 return {dollarsPerHour:+lo.toFixed(2),ordersPerHour:+perHour.toFixed(2),offers:rows.length};
}
// Where the rider usually gets orders, and the minutes to ride back to it. The first mile out is still the usual area.
export const EDGE=1;
export function usualArea(rows){
 const mid=k=>{const v=rows.map(o=>+o[k]).filter(Number.isFinite).sort((a,b)=>a-b);return v[v.length>>1]},at={lat:mid('lat'),lng:mid('lng')};
 return rows.length>=ENOUGH&&at.lat!=null&&at.lng!=null?at:null;
}
// Miles from the usual area where a trip tends to end, from its length and where it starts. Half were within 0.4 mi.
export const outBy=(miles,start)=>.2+.33*miles+.89*start;
