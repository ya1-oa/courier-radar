import test from 'node:test';import assert from 'node:assert/strict';
import {buildNext,corners,pairOf,squares,streetKey} from '../lib-streets.js';
test('a card and the map name the same street the same way',()=>{
 assert.equal(streetKey('S La Cienega Blvd'),streetKey('South La Cienega Boulevard'));assert.equal(streetKey('Lafayette Pl'),streetKey('Lafayette Place'));
 assert.deepEqual(pairOf('Motor Ave & Regent St'),['motoravenue','regentstreet']);assert.equal(pairOf('Main St'),null);assert.equal(pairOf('A St & A Street'),null);
});
const map=[['Oak St',[[-118.4,34.001],[-118.4,34.002],[-118.4,34.09]]],['Elm Ave',[[-118.41,34.002],[-118.4,34.002]]],['Far Ave',[[-118.41,34.09],[-118.4,34.09]]],[null,[[-118.4,34.001]]]].map(([NAME,p])=>({attributes:{NAME},geometry:{paths:[p]}}));
test('a corner is a point two named streets share, inside the square',()=>{assert.deepEqual(corners(map,[-118.41,34,-118.38,34.025]),[{a:'elmavenue',b:'oakstreet',lat:34.002,lng:-118.4}]);assert.equal(streetKey('SHamel Rd'),streetKey('S Hamel Rd'))});
test('squares are loaded nearest first, once each, and a failed one is kept for later',async()=>{
 const saved={street_corners:[],street_squares:[]},home=Array.from({length:25},()=>({lat:34.02,lng:-118.4})),urls=[];
 const db={select:async p=>p.startsWith('offers')?home:saved.street_squares,upsert:async(t,r)=>{saved[t].push(...[r].flat())}},get=async u=>{urls.push(u);return {ok:true,json:async()=>({features:u.includes('/8/')?map:[]})}};
 const a=await buildNext({driver:'d',db,get});assert.equal(a.left,47);assert.equal(saved.street_squares[0].square,squares(home[0])[0].id);assert.equal(urls.length,6);assert.match(decodeURIComponent(urls[0]),/geometry=-118\.41,34,-118\.38,34\.025/);
 assert.ok((await buildNext({driver:'d',db,get:async()=>({ok:false})})).wait);
 assert.ok((await buildNext({driver:'d',db,get:async()=>{throw Error('down')}})).wait);assert.equal(saved.street_squares.length,2);
});
test('an add-on is found however few miles it adds',async t=>{
 Object.assign(process.env,{SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'x'});const {locate}=await import('../lib-location.js');
 t.mock.method(globalThis,'fetch',async u=>String(u).includes('street_corners')?Response.json([{lat:34.05,lng:-118.4}]):Response.json({elements:[]}));
 const gps={lat:34,lng:-118.4},go=a=>locate('Oak St & Elm Ave, City',gps,[],.3,50,'d',a);assert.equal(await go(false),null);assert.equal((await go(true)).lat,34.05);
});
