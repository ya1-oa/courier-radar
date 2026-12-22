// Local terminal on SYNTHETIC rows: node tests/support/serve.js [port] [scenario]. Scenarios: full, sparse, nogps, empty, down.
import http from 'node:http';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {synthesize,postgrest} from './synthetic.js';
import network from '../../api/network.js';
import stats from '../../api/stats.js';
const port=+process.argv[2]||4173,scenario=process.argv[3]||'full',root=new URL('../../',import.meta.url);
Object.assign(process.env,{CAPTURE_TOKEN:'fixture-token',SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SECRET_KEY:'fixture'});
const now=Date.now(),cache=tmpdir()+'/radar-synthetic-'+Math.floor(now/600000)+'.json';
let db;
if(scenario==='full'){db=existsSync(cache)?JSON.parse(readFileSync(cache)):synthesize({now});writeFileSync(cache,JSON.stringify(db))}
else if(scenario==='nogps'){db=synthesize({now,days:2,every:20});db.presence=db.presence.filter((_,i)=>i%40<3)}
else if(scenario==='sparse')db=synthesize({now,days:0,every:3});
else db={};
// Optional: draw a locally trained model over the synthetic rows. FIXTURE_MODEL=path/to/compact.json
if(process.env.FIXTURE_MODEL){const a=JSON.parse(readFileSync(process.env.FIXTURE_MODEL));db.ml_models=[{driver_id:'*',version:a.version,status:'challenger',passed:false,created_at:a.created,artifact:a}]}
const api=postgrest(db);globalThis.fetch=scenario==='down'?async()=>{throw Error('down')}:api.fetcher;
const types={js:'text/javascript',mjs:'text/javascript',css:'text/css',html:'text/html',svg:'image/svg+xml'};
http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://x');res.status=c=>{res.statusCode=c;return res};res.json=v=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(v))};
 if(u.pathname.startsWith('/api/')){req.query=Object.fromEntries(u.searchParams);const f={network,stats}[u.pathname.slice(5)];return f?f(req,res):res.status(404).json({})}
 const file=new URL('.'+(u.pathname==='/terminal'?'/terminal.html':u.pathname),root);
 if(!file.href.startsWith(root.href)||!existsSync(file)||u.pathname==='/')return res.status(404).end();
 let body=readFileSync(file);res.setHeader('content-type',types[file.pathname.split('.').pop()]||'application/octet-stream');
 if(file.pathname.endsWith('.html'))body=String(body).replace('</body>','<div style="position:fixed;z-index:30;bottom:4px;right:6px;background:#fbb315;color:#000;font:600 11px sans-serif;padding:2px 7px;pointer-events:none">Synthetic test data</div></body>');
 res.end(body);
}).listen(port,()=>console.log('http://localhost:'+port+'/terminal.html  token: fixture-token  scenario: '+scenario));
