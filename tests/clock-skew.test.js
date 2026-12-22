import test from 'node:test';
import assert from 'node:assert/strict';
import {select,insert} from '../api/_shared.js';
Object.assign(process.env,{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});
const skew=()=>new Response('{"code":"PGRST303","message":"JWT issued at future"}',{status:401}),reply=(t,list)=>t.mock.method(globalThis,'fetch',async()=>list.shift()());
test('a clock mismatch is retried and then succeeds, for reads and writes',async t=>{
 const f=reply(t,[skew,()=>Response.json([1]),skew,skew,()=>Response.json([2])]);
 assert.deepEqual(await select('offers'),[1]);assert.deepEqual(await insert('offers',{}),[2]);assert.equal(f.mock.callCount(),5);
});
test('it gives up after two retries, and never retries other errors',async t=>{
 let f=reply(t,[skew,skew,skew]);await assert.rejects(select('offers'),/issued at future/);assert.equal(f.mock.callCount(),3);f.mock.restore();
 f=reply(t,[()=>new Response('bad key',{status:401})]);await assert.rejects(insert('offers',{}),/bad key/);assert.equal(f.mock.callCount(),1);
});
