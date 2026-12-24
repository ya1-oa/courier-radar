import test from 'node:test';import assert from 'node:assert/strict';
import {buildNext,corners,pairOf,squares,streetKey} from '../lib-streets.js';
test('a card and the map name the same street the same way',()=>{
 assert.equal(streetKey('S La Cienega Blvd'),streetKey('South La Cienega Boulevard'));assert.equal(streetKey('Lafayette Pl'),streetKey('Lafayette Place'));
 assert.deepEqual(pairOf('Motor Ave & Regent St'),['motoravenue','regentstreet']);assert.equal(pairOf('Main St'),null);assert.equal(pairOf('A St & A Street'),null);
});
const map=[{type:'way',id:1,nodes:[1,2,3],tags:{name:'Oak Street'}},{type:'way',id:2,nodes:[4,2],tags:{name:'Elm Avenue'}},{type:'way',id:3,nodes:[3,5],tags:{name:'Oak Street'}},...[1,2,3,4].map(id=>({type:'node',id,lat:34+id/1000,lon:-118.4}))];
test('a corner is a point two differently named streets share',()=>assert.deepEqual(corners(map),[{a:'elmavenue',b:'oakstreet',lat:34.002,lng:-118.4}]));
test('squares are loaded nearest first, once each',async()=>{
 const saved={street_corners:[],street_squares:[]},home=Array.from({length:25},()=>({lat:34.02,lng:-118.4}));let body='';
 const db={select:async p=>p.startsWith('offers')?home:saved.street_squares,upsert:async(t,r)=>{saved[t].push(...[r].flat())}},get=async(u,o)=>{body=decodeURIComponent(o.body);return {ok:true,json:async()=>({elements:map})}};
 const a=await buildNext({driver:'d',db,get});assert.equal(a.left,48);assert.equal(saved.street_squares[0].square,squares(home[0])[0].id);assert.match(body,/34\.0000,-118\.4100,34\.0250,-118\.3800/);
 assert.equal((await buildNext({driver:'d',db,get})).left,47);
 const busy=await buildNext({driver:'d',db,get:async()=>({ok:false})});assert.ok(busy.wait);assert.equal(saved.street_squares.length,2);
});
