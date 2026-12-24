import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import action from '../api/action.js';
test('an offer taken late and an order never seen are each saved, and a stack still goes the old way',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'t',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});const calls=[];
 t.mock.method(globalThis,'fetch',async(u,o)=>{calls.push([String(u).split('/').pop(),JSON.parse(o.body)]);return Response.json({id:'a',state:'accepted',event:'accepted',persisted:true})});
 const send=async body=>{let out,code;await action({method:'POST',headers:{'x-capture-token':'t'},query:{},body},{setHeader(){},status(c){code=c;return this},json(v){out=v},end(){}});return {code,...out}};
 assert.equal((await send({state:'took',offerId:'a'})).label,'ACCEPTED');assert.equal((await send({state:'missed',payout:'5.255',merchant:'Cafe'})).persisted,true);
 assert.equal((await send({state:'took'})).code,400);assert.equal((await send({state:'missed',payout:'abc'})).code,400);assert.equal((await send({state:'missed',payout:900})).code,400);
 await send({state:'delivered',offerId:'a',stop:2});
 assert.deepEqual(calls.map(c=>c[0]),['radar_took','radar_missed','radar_stop']);assert.equal(calls[1][1].p_payout,5.26);
});
test('the list asks about unanswered offers without touching the rows of a stack',()=>{
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');assert.match(app,/data-took=/);assert.match(app,/data-stop=/);
 const sql=readFileSync(new URL('../supabase/migrations/20261224223000_late_and_missed_orders.sql',import.meta.url),'utf8');assert.match(sql,/revoke all on function public\.radar_missed/);
});
