import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseOfferText} from '../lib-parser.js';
import {receipt} from '../api/_shared.js';
import action from '../api/action.js';
const card=['Delivery (2)','Exclusive','$18.07','29 min • 2.7 mi','Guaranteed (incl. tip)','X',':','Green Bowl (Culver','City)','La Prueba','1 dropoff','First Ave & Oak St, Los Angeles','Accept'].join('\n');
test('a stacked card gives a name for each pickup',()=>{
 const p=parseOfferText(card);assert.equal(p.stackCount,2);assert.deepEqual(p.merchants,['Green Bowl (Culver City)','La Prueba']);
 const one=parseOfferText('Delivery (2)\n$14.03\n32 min • 2.0 mi\nGuaranteed (incl. tip)\nBurrito Place\n(10250 Main\nBlvd Ste 2)\n1 dropoff\nOak Ave & Elm Ave, Los\nAngeles\nAccept');assert.equal(one.merchants,null);
 assert.equal(parseOfferText('Delivery\n$9.00\n20 min • 1.0 mi\nCafe\nAccept').merchants,null);
});
test('each order in a stack is sent on its own, and a plain order still takes the old path',async t=>{
 Object.assign(process.env,{CAPTURE_TOKEN:'t',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});const calls=[];
 t.mock.method(globalThis,'fetch',async(u,o)=>{calls.push([String(u).split('/').pop(),JSON.parse(o.body)]);return Response.json({id:'a',state:'picked_up',event:'dropoff',persisted:true,stops:2,picked:[1,2],dropped:[2]})});
 const send=async body=>{let out;await action({method:'POST',headers:{'x-capture-token':'t'},query:{},body},{setHeader(){},status(){return this},json(v){out=v},end(){}});return out};
 const r=await send({state:'delivered',offerId:'a',stop:2,lat:34,lng:-118});assert.equal(r.label,'DROPPED OFF 1 OF 2');
 await send({state:'picked_up',offerId:'a',all:true});await send({state:'undo',offerId:'a'});await send({state:'delivered',offerId:'a'});await send({action:'next'});
 assert.deepEqual(calls.map(([n,b])=>[n,b.p_action,b.p_stop??null]),[['radar_stop','dropoff',2],['radar_stop','picked_up',null],['radar_stop','undo',null],['radar_order','delivered',null],['radar_order','next',null]]);
 assert.equal(calls[1][1].p_offer.all,true);assert.equal(receipt({state:'delivered',event:'delivered',stops:2}).label,'FINISHED');
});
test('one offer with two orders shows two rows, and the store is server only',()=>{
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8'),sql=readFileSync(new URL('../supabase/migrations/20261222234500_stack_stops.sql',import.meta.url),'utf8');
 assert.match(app,/Array\.from\(\{length:n\}/);assert.match(app,/data-stop=/);assert.match(sql,/revoke execute on function public\.radar_stop/);
});
test('an offer over an hour counts the hour, and a two-order shop is a stack',()=>{
 const p=parseOfferText('Shop & Deliver (2)\nExclusive\n$29.08\n1 hr 15 min • 4.1 mi\nIncludes expected tip\nX\nK\nstr\nal\n• 15 items (21 units)\nBig Shop (Los Angeles)\n1 dropoff\nOak Blvd & Elm Ave, Los Angeles\nAccept');
 assert.equal(p.etaMinutes,75);assert.equal(p.miles,4.1);assert.equal(p.stackCount,2);assert.equal(p.merchant,'Big Shop (Los Angeles)');assert.match(p.rawText,/1 hr 15 min/);
 assert.equal(parseOfferText('Delivery\n$9.00\n1 hr • 5.0 mi\nCafe\nAccept').etaMinutes,60);assert.equal(parseOfferText('Delivery\n$9.00\n20 min • 1.0 mi\nCafe\nAccept').etaMinutes,20);
});
