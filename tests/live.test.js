import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {at,suggestion,liveHtml,GAIN} from '../live.js';
import {MOVE_GAIN} from '../lib-matrix.js';
import {TONES,play} from '../sound.js';
const T=Date.parse('2026-12-22T20:00:00Z'),go=(worth,strong=true)=>({lat:34,lng:-118,zone:'Culver <City>',worth,trip:4,strong});
const o=(moveIn,worth,strong)=>({asOf:new Date(T).toISOString(),strong:true,moveIn,steps:[0,5,10].map(k=>({k,p5:.2-k*.001,models:[.2,.19,.18].map(v=>v-k*.001),stay:12-k*.01,go:go(worth,strong)}))});
test('between model runs the readout follows the rerun, and stops at its end',()=>{
 assert.equal(at(o(null,11),T).p5,.2);assert.ok(Math.abs(at(o(null,11),T+150000).p5-.1975)<1e-9);assert.ok(Math.abs(at(o(null,11),T+9e6).p5-.19)<1e-9);
});
test('it says go only when going pays by the shared margin on real evidence',()=>{
 assert.equal(GAIN,MOVE_GAIN);const g=suggestion(o(0,13.25));assert.equal(g.advice,'GO');assert.match(g.reason,/\$1\.25 better/);
 assert.equal(suggestion(o(0,13.25,false)).advice,'STAY');assert.match(suggestion(o(10,12.2)).reason,/If nothing comes by/);assert.equal(suggestion(o(null,11)).advice,'STAY');assert.equal(suggestion(null),null);
});
test('the panel draws from the model, escapes place names, and marks the better choice',()=>{
 const html=liveHtml(o(0,13.25),[{at:new Date(T-6e5).toISOString(),models:[.2,.19,.18],now:.19}],T,s=>s.replaceAll('<','&lt;'));
 assert.match(html,/20\.000%/);assert.ok(!html.includes('<City>'));assert.match(html,/worth best"><span>Go to/);
});
test('sounds stay silent without a touch or a browser, and every file is cached',()=>{
 globalThis.document??={hidden:false};assert.equal(play('take'),false);assert.ok(TONES.take.at(-1)[0]>TONES.take[0][0]&&TONES.skip.at(-1)[0]<TONES.skip[0][0]);
 const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8');for(const f of ['/theme.css','/live.js','/sound.js'])assert.ok(sw.includes("'"+f+"'"));
});
