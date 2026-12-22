import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pickupLegs,periods} from '../lib-shift.js';
import {receipt} from '../api/_shared.js';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8'),e=(event,m,x={})=>({event,captured_at:new Date(Date.UTC(2026,11,22,20)+m*60000).toISOString(),...x});
test('a pickup splits the delivery and keeps the restaurant position',()=>{
 assert.deepEqual(pickupLegs([e('accepted',0),e('picked_up',10,{lat:34,lng:-118}),e('delivered',23)]),{pickup:10,ride:13,lat:34,lng:-118});
});
test('a missing, undone or bunched pickup gives no split, and the total time still counts',()=>{
 for(const events of [[e('accepted',0),e('delivered',23)],[e('accepted',0),e('picked_up',5),e('undo_picked_up',6),e('delivered',23)],[e('accepted',0),e('picked_up',22.8),e('delivered',23)],[e('accepted',0),e('picked_up',.2),e('delivered',23)]]){
  assert.equal(pickupLegs(events),null);assert.equal(periods(events,0).length,1);
 }
 assert.equal(pickupLegs([e('accepted',0),e('picked_up',5)]),null);
 assert.equal(pickupLegs([e('accepted',0),e('picked_up',5),e('undo_picked_up',6),e('picked_up',9),e('delivered',23)]).pickup,9);
});
test('the step has a label, a fallback button, an undo and a database rule',()=>{
 assert.equal(receipt({state:'picked_up'}).label,'PICKED UP');
 const html=src('index.html'),app=src('app.js'),sql=src('supabase/migrations/20261222230000_picked_up_step.sql');
 assert.equal(html.split('id="finishOrder"').length,2);assert.match(app,/\$\('finishOrder'\)\.onclick=\(\)=>mark\('delivered'\)/);assert.match(app,/Undo pickup/);
 assert.match(sql,/prev in \('accepted','arrived'\) and target='picked_up'/);assert.match(sql,/A double tap on Picked up must not also finish/);
});
