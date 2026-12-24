import test from 'node:test';import assert from 'node:assert/strict';
import {blend,prepare,share,times} from '../lib-when.js';
const N=26,at=Array.from({length:N},(_,i)=>i),pack=v=>Buffer.from(new Int16Array(v.map(x=>Math.round(x*4096))).buffer).toString('base64'),art=(b,probe=[[Array(N).fill(0),Math.exp(b)]])=>({version:1,at,hidden:0,nets:[pack([...Array(N).fill(0),b])],mean:Array(N).fill(0),std:Array(N).fill(1),tables:[],probe});
const now=Date.parse('2026-12-23T20:00:00Z'),data={rate:()=>4,sample:()=>({count:10,usual:10}),spans:[{l:now-36e5,usual:3}],arrivals:[{captured_at:new Date(now-18e5).toISOString()}]};
test('a copy that answers differently from the trainer is refused',()=>{
 assert.equal(prepare(null),null);assert.ok(prepare({version:'a',artifact:art(.5)}));
 assert.throws(()=>prepare({version:'a',artifact:art(.5,[[Array(N).fill(0),9]])}),/self-check/);
});
test('the network and the formula share the forecast evenly until one is ahead',()=>{
 const m=prepare({version:'a',artifact:art(Math.log(1.44))}),b=blend(m,data,{now,offers:[]},{current:{lambda:4,p5:.28},idleMinutes:5,logs:[]});
 assert.equal(b.evidence.say,.5);assert.ok(Math.abs(b.boost-1.2)<1e-3);assert.ok(Math.abs(b.level-1.2)<1e-3);assert.equal(b.evidence.mathPerHour,4);
 assert.ok(Math.abs(times(m,Array(N).fill(0))-1.44)<1e-3);
});
test('winning moves the share, slowly, and never to all of it',()=>{
 const log=(i,y,p,q,id='a')=>({created_at:new Date(now+i*6e5).toISOString(),outcome_evaluated_at:'x',outcome_qualified_offer:y,evidence:{net:{id,netP5:p,mathP5:q}}});
 const good=n=>Array.from({length:n},(_,i)=>log(i,i%2===0,i%2?.2:.5,i%2?.3:.4));
 const a=share(good(2),'a'),b=share(good(12),'a'),c=share(good(200),'a');
 assert.ok(a.say>.5&&a.say<b.say&&b.say<.95&&c.say===.9);assert.equal(c.n,200);assert.ok(c.netError<c.mathError);
 assert.equal(share(good(50).map(l=>({...l,evidence:{net:{id:'a',netP5:l.evidence.net.mathP5,mathP5:l.evidence.net.netP5}}})),'a').say<.5,true);
 assert.equal(share(good(5),'other').n,0);
});
