import {bodyOf,claimTick,requireToken} from './api/_shared.js';
import {evaluate} from './lib-intelligence.js';
import {locate,locateMissed} from './lib-location.js';
import feed from './api/feed.js';
import stats from './api/stats.js';

export async function tick(req,res){
 const {ticket}=await bodyOf(req);
 if(!/^[0-9a-f-]{36}$/i.test(ticket||''))return res.status(401).end();
 const claim=await claimTick(ticket);
 if(!claim)return res.status(401).end();
 // Use the same single-rider scope as authenticated requests. No driver override.
 const internal={method:'GET',headers:{'x-capture-token':process.env.CAPTURE_TOKEN}};
 const driver=requireToken(internal,res);if(!driver)return;
 const r=await evaluate(driver,Date.now(),'scheduler');
 if(!claim.probe)await locateMissed(driver).catch(e=>console.error('Drop-off retry',e.message));
 if(!claim.probe)return res.status(200).json({action:r.action,logged:r.logged});
 let status=0,orders=null,captured=null,feedStatus=0,quickPay,quickCount;
 const then=Date.now();
 await feed({...internal,query:{hours:'168',compact:'1'}},{setHeader(){},status(n){feedStatus=n;return this},json(d){quickPay=d.summary?.todayCapturedEarnings;quickCount=d.summary?.todayOrders}});
 const feedMs=Date.now()-then;
 await stats(internal,{setHeader(){},status(n){status=n;return this},json(d){orders=d.todayOrders;captured=d.todayCapturedEarnings}});
 // Fixed public intersection for a read-only provider check. Never write a synthetic GPS fix.
 const intersection=await locate('Westwood Blvd & Wilshire Blvd, Los Angeles',{lat:34.06,lng:-118.44},[],2);
 return res.status(status===200&&feedStatus===200&&quickPay===captured&&quickCount===orders?200:503).json({status,orders,captured,feedStatus,feedMs,quickPay,quickCount,intersectionLookup:!!intersection,action:r.action,version:r.evidence.version,goal:r.evidence.goal,forecast:r.evidence.forecast.status});
}
