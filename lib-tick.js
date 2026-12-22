import {bodyOf,claimTick,requireToken} from './api/_shared.js';
import {evaluate} from './lib-intelligence.js';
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
 if(!claim.probe)return res.status(200).json({action:r.action,logged:r.logged});
 let status=0,orders=null,captured=null;
 await stats(internal,{setHeader(){},status(n){status=n;return this},json(d){orders=d.todayOrders;captured=d.todayCapturedEarnings}});
 return res.status(status===200?200:503).json({status,orders,captured,action:r.action,version:r.evidence.version,goal:r.evidence.goal,forecast:r.evidence.forecast.status});
}
