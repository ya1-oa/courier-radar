import crypto from 'node:crypto';

export function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-capture-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}
export function tokenFrom(req) { return req.headers['x-capture-token'] || req.query?.token || null; }
export function requireToken(req, res) {
  const expected = process.env.CAPTURE_TOKEN, provided = tokenFrom(req);
  if (!expected) { res.status(500).json({ error: 'CAPTURE_TOKEN is not configured.' }); return null; }
  if (!provided || provided !== expected) { res.status(401).json({ error: 'Unauthorized' }); return null; }
  return crypto.createHash('sha256').update(provided).digest('hex').slice(0, 24);
}
function supabaseServerKey() {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}
export function dbConfigured() { return Boolean(process.env.SUPABASE_URL && supabaseServerKey()); }

async function sbFetch(path, options = {}, tries = 2) {
  const base = process.env.SUPABASE_URL?.replace(/\/$/, ''), key = supabaseServerKey();
  if (!base || !key) throw new Error('Supabase is not configured');
  const authHeaders = key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {};
  const res = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      ...authHeaders,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const detail = await res.text();
    // Supabase's clocks can disagree by a second. It refuses before running anything, so writes are safe to repeat.
    if (tries > 0 && res.status === 401 && detail.includes('JWT issued at future')) {
      await new Promise(done => setTimeout(done, 700));
      return sbFetch(path, options, tries - 1);
    }
    throw new Error(`Supabase ${res.status}: ${detail}`);
  }
  const text = await res.text(); return text ? JSON.parse(text) : null;
}
export async function insert(table, row) { return sbFetch(table, { method: 'POST', body: JSON.stringify(row) }); }
export async function select(path) { return sbFetch(path, { method: 'GET', prefer: 'return=minimal' }); }
export async function patch(path, body) { return sbFetch(path, { method: 'PATCH', body: JSON.stringify(body) }); }
export async function upsert(table, row, onConflict) { return sbFetch(`${table}${onConflict?`?on_conflict=${encodeURIComponent(onConflict)}`:''}`, { method: 'POST', body: JSON.stringify(row), headers: { Prefer: 'resolution=merge-duplicates,return=representation' } }); }

export async function bodyOf(req) {
  const existing = req?.body;
  if (existing && typeof existing === 'object' && !Buffer.isBuffer(existing) && !(existing instanceof Uint8Array)) return existing;
  if (typeof existing === 'string') {
    try { return JSON.parse(existing); } catch { return {}; }
  }
  if (Buffer.isBuffer(existing) || existing instanceof Uint8Array) {
    try { return JSON.parse(Buffer.from(existing).toString('utf8')); } catch { return {}; }
  }
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') return {};
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

export function zoneHintFromText(text='') {
  const value=String(text||'').toLowerCase();
  const hints=[
    ['Downtown Culver',/(downtown\s+culver|culver\s+city)/i],
    ['Palms / Venice',/(\bpalms\b|\bvenice\b)/i],
    ['Fox Hills',/(fox\s+hills|westfield\s+culver)/i],
    ['Koreatown',/(koreatown|\bktown\b)/i],
    ['USC',/(\busc\b|university\s+park)/i],
    ['DTLA',/(\bdtla\b|downtown\s+los\s+angeles)/i]
  ];
  return hints.find(([,re])=>re.test(value))?.[0]||null;
}

export function zoneFor(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'Unknown';
  const zones = [['Downtown Culver',34.0211,-118.3965],['Palms / Venice',34.0228,-118.4200],['Fox Hills',33.9895,-118.3910],['Koreatown',34.0638,-118.3008],['USC',34.0224,-118.2851],['DTLA',34.0467,-118.2500]];
  let best=['Learning zone',Infinity];
  for (const [name,zlat,zlng] of zones) { const d=haversine(lat,lng,zlat,zlng); if (d<best[1]) best=[name,d]; }
  return best[1] <= 2.2 ? best[0] : 'Learning zone';
}
function haversine(lat1,lon1,lat2,lon2){const r=3958.8,p1=lat1*Math.PI/180,p2=lat2*Math.PI/180,dp=(lat2-lat1)*Math.PI/180,dl=(lon2-lon1)*Math.PI/180,a=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*r*Math.asin(Math.sqrt(a));}

export async function radarOrder(driverId,action,offer={},id=null){return sbFetch('rpc/radar_order',{method:'POST',body:JSON.stringify({p_driver:driverId,p_action:action,p_offer:offer,p_id:id})});}

// One order inside a stacked offer: action picked_up, dropoff or undo.
export async function radarStop(driverId,id,action,stop=null,offer={}){return sbFetch('rpc/radar_stop',{method:'POST',body:JSON.stringify({p_driver:driverId,p_id:id,p_action:action,p_stop:stop,p_offer:offer})});}

// An offer Radar saw that was taken after its Accept button went, and an order Radar never saw at all.
export async function radarTook(driverId,id){return sbFetch('rpc/radar_took',{method:'POST',body:JSON.stringify({p_driver:driverId,p_id:id})});}
export async function radarMissed(driverId,payout,merchant){return sbFetch('rpc/radar_missed',{method:'POST',body:JSON.stringify({p_driver:driverId,p_payout:payout,p_merchant:merchant||null})});}

// iOS Shortcuts may serialise coordinate dictionary values as text. Never coerce null/blank to zero.
export function readGPS(body={},now=Date.now()){
 const value=v=>typeof v==='number'?v:typeof v==='string'&&v.trim()!==''?Number(v):NaN;
 const lat=value(body.lat??body.latitude??body.location?.latitude??body.location?.lat),lng=value(body.lng??body.longitude??body.location?.longitude??body.location?.lng);
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||(lat===0&&lng===0))return {};
 const stamp=body.capturedAt??body.captured_at??body.location?.capturedAt;
 if(stamp!=null){const t=typeof stamp==='number'||/^\d{13}$/.test(String(stamp))?Number(stamp):Date.parse(stamp);if(!Number.isFinite(t)||t>now+10000||t<now-120000)return {};}
 return {lat,lng};
}
export function acceptanceFloor(value){const n=value==null||value===''?30:Number(value);return Number.isFinite(n)&&n>=0&&n<=100?n:30;}

export async function newest(path,limit=5000){
 const rows=[];
 for(let offset=0;offset<limit;offset+=500){
  const n=Math.min(500,limit-offset);
  const page=await select(path+'&limit='+n+'&offset='+offset);
  rows.push(...page);
  if(page.length<n)break;
 }
 return rows.reverse();
}
export const claimTick=ticket=>sbFetch('rpc/radar_claim_tick',{method:'POST',body:JSON.stringify({p_ticket:ticket})});
export function receipt(result){
 const label=({accepted:'ACCEPTED',picked_up:'PICKED UP',delivered:'FINISHED',completed:'FINISHED',rejected:'SKIPPED',cancelled:'CANCELLED'})[result.state]||String(result.state).toUpperCase(),part=result.stops>1&&(result.event==='dropoff'&&'DROPPED OFF '+result.dropped?.length||result.event==='picked_up'&&'PICKED UP '+result.picked?.length);
 if(part){const text=part+' OF '+result.stops;return {...result,label:text,verdict:text,message:text,notification:text}}
 const then=result.state==='accepted'?'. Next: picked up':result.state==='picked_up'?'. Next: finished':'';
 return {...result,label,verdict:label,message:label+then,notification:label+then};
}
