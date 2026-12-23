const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_LENGTH = 12000;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{20,128}$/;

async function jsonBody(request,maxBytes=2048){const raw=await request.text();if(raw.length>maxBytes)throw Object.assign(new Error('Payload too large'),{status:413});try{return JSON.parse(raw||'{}');}catch(_){throw Object.assign(new Error('Invalid JSON'),{status:400});}}
async function sessionRequest(env,uid,input){if(!env.OPERATIONAL_STORE)return {ok:false,status:503,error:'OperationalStore is not configured'};const id=env.OPERATIONAL_STORE.idFromName('soppulse-single-installation-v1'),stub=env.OPERATIONAL_STORE.get(id);const res=await stub.fetch('https://operational-store.internal/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...input,uid})});let data;try{data=await res.json();}catch(_){return {ok:false,status:503,error:'OperationalStore returned an invalid response'};}return {...data,status:res.status};}
async function projectorSecretMatches(provided,expected){
  if(typeof provided!=='string'||typeof expected!=='string'||!expected)return false;
  const a=new TextEncoder().encode(provided),b=new TextEncoder().encode(expected);
  let diff=a.length^b.length;const length=Math.max(a.length,b.length);
  for(let i=0;i<length;i++)diff|=(a[i]||0)^(b[i]||0);
  return diff===0;
}

async function readQuizRules(env,token){
  let databaseUrl;
  try{databaseUrl=new URL(String(env.FIREBASE_DATABASE_URL||''));}catch(_){throw Object.assign(new Error('Firebase Database URL is not configured'),{status:503});}
  if(databaseUrl.protocol!=='https:'||databaseUrl.username||databaseUrl.password||databaseUrl.search||databaseUrl.hash||databaseUrl.pathname!=='/'||!(databaseUrl.hostname.toLowerCase().endsWith('.firebaseio.com')||databaseUrl.hostname.toLowerCase().endsWith('.firebasedatabase.app'))){
    throw Object.assign(new Error('Firebase Database URL is invalid'),{status:503});
  }
  const url=databaseUrl.origin+'/soppulse_v11/meta/rules/pts.json';
  const response=await fetch(url,{headers:{accept:'application/json',authorization:'Bearer '+token}});
  if(!response.ok)throw Object.assign(new Error('Unable to read authoritative Pop Quiz rules from Firebase'),{status:503});
  return normalizeQuizRules(await response.json());
}


function attendanceDatabaseOrigin(env){
  let parsed;
  try{parsed=new URL(String(env.FIREBASE_DATABASE_URL||''));}catch(_){throw Object.assign(new Error('Firebase Database URL is not configured'),{status:503});}
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash||parsed.pathname!=='/'||!(parsed.hostname.toLowerCase().endsWith('.firebaseio.com')||parsed.hostname.toLowerCase().endsWith('.firebasedatabase.app')))throw Object.assign(new Error('Firebase Database URL is invalid'),{status:503});
  return parsed.origin;
}
function attendancePemBytes(pem){
  // Normalize real and literal escaped line breaks from copied Cloudflare secrets.
  const normalized=String(pem||'').trim().replace(/\\r\\n/g,'\n').replace(/\\n/g,'\n').replace(/\r/g,'');
  if(!normalized.startsWith('-----BEGIN PRIVATE KEY-----')||!normalized.includes('-----END PRIVATE KEY-----')) {
    throw Object.assign(new Error('Attendance service-account key must be an unencrypted PKCS#8 PRIVATE KEY PEM'),{status:503});
  }
  const encoded=normalized.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
  if(!encoded||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw Object.assign(new Error('Attendance service-account private key PEM is malformed'),{status:503});
  let binary;
  try{binary=atob(encoded);}catch(_){throw Object.assign(new Error('Attendance service-account private key PEM is malformed'),{status:503});}
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function attendanceBase64Url(value){
  const bytes=value instanceof Uint8Array?value:new TextEncoder().encode(String(value));
  let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function attendanceServiceToken(env){
  let account;
  try{account=JSON.parse(String(env.FIREBASE_ATTENDANCE_SERVICE_ACCOUNT_JSON||''));}catch(_){throw Object.assign(new Error('Dedicated attendance service account is not configured'),{status:503});}
  if(!account||account.project_id!==String(env.FIREBASE_PROJECT_ID||'')||typeof account.client_email!=='string'||typeof account.private_key!=='string')throw Object.assign(new Error('Dedicated attendance service account is invalid'),{status:503});
  const now=Math.floor(Date.now()/1000);
  const header=attendanceBase64Url(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claim=attendanceBase64Url(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600}));
  const unsigned=header+'.'+claim;
  const key=await crypto.subtle.importKey('pkcs8',attendancePemBytes(account.private_key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned)));
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+attendanceBase64Url(signature)})});
  if(!response.ok)throw Object.assign(new Error('Google service-account authorization failed'),{status:503});
  const data=await response.json();
  if(typeof data.access_token!=='string'||!data.access_token)throw Object.assign(new Error('Google did not return a Firebase access token'),{status:503});
  return data.access_token;
}
function jakartaAttendanceClock(timestamp=Date.now()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(timestamp));
  const values=Object.fromEntries(parts.filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  return {date:values.year+'-'+values.month+'-'+values.day,checkIn:values.hour+':'+values.minute};
}
function validServerAttendance(record,employeeId,date){
  return !!(record&&record.date===date&&record.status==='present'&&String(record.empId||'').toUpperCase()===employeeId&&/^[A-Z0-9_-]{3,20}$/.test(employeeId)&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(record.checkIn||''))&&Number.isFinite(Number(record.updatedAt))&&Number(record.updatedAt)>0);
}

function json(body, status=200, origin=null) {
  const headers = { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', 'x-content-type-options':'nosniff', 'vary':'Origin' };
  if (origin) headers['access-control-allow-origin'] = origin;
  return new Response(JSON.stringify(body), { status, headers });
}

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error('Malformed JWT encoding');
  const padded = part.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-part.length%4)%4);
  return JSON.parse(atob(padded));
}

function allowedUids(value) {
  return new Set(String(value || '').split(',').map(x=>x.trim()).filter(x=>/^[A-Za-z0-9_-]{8,128}$/.test(x)));
}

async function verifyFirebaseIdToken(token, env, fetchImpl=fetch, nowSeconds=Math.floor(Date.now()/1000)) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) throw new Error('Missing or oversized bearer token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed bearer token');
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('Unsupported token algorithm');
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) throw new Error('Worker Firebase project is not configured');
  if (claims.aud !== projectId || claims.iss !== 'https://securetoken.google.com/' + projectId) throw new Error('Token audience or issuer mismatch');
  if (typeof claims.sub !== 'string' || claims.sub.length < 1 || claims.sub.length > 128) throw new Error('Invalid token subject');
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSeconds - CLOCK_SKEW_SECONDS) throw new Error('Expired token');
  if (!Number.isFinite(claims.iat) || claims.iat > nowSeconds + CLOCK_SKEW_SECONDS || claims.iat < nowSeconds - 3600 - CLOCK_SKEW_SECONDS) throw new Error('Invalid token issue time');
  if (!Number.isFinite(claims.auth_time) || claims.auth_time > nowSeconds + CLOCK_SKEW_SECONDS) throw new Error('Invalid authentication time');

  const response = await fetchImpl(JWKS_URL, { headers:{accept:'application/json'} });
  if (!response.ok) throw new Error('Unable to retrieve Firebase signing keys');
  const keys = await response.json();
  const jwk = Array.isArray(keys.keys) ? keys.keys.find(k=>k.kid===header.kid && k.kty==='RSA' && k.alg==='RS256') : null;
  if (!jwk) throw new Error('Unknown Firebase signing key');
  const publicKey = await crypto.subtle.importKey('jwk', jwk, {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}, false, ['verify']);
  const signature = Uint8Array.from(atob(parts[2].replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-parts[2].length%4)%4)), c=>c.charCodeAt(0));
  const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature, signed)) throw new Error('Invalid token signature');
  return claims;
}

async function verifyAccountStatus(token, claims, env, fetchImpl=fetch) {
  const apiKey = String(env.FIREBASE_API_KEY || '').trim();
  if (!apiKey) {
    const error = new Error('Worker Firebase API key is not configured for account-status verification');
    error.status = 503;
    throw error;
  }
  const response = await fetchImpl('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey), {
    method:'POST',
    headers:{'content-type':'application/json',accept:'application/json'},
    body:JSON.stringify({idToken:token})
  });
  if (!response.ok) {
    const error = new Error('Firebase account-status verification failed');
    error.status = 503;
    throw error;
  }
  const data = await response.json();
  const user = Array.isArray(data.users) ? data.users.find(x=>x.localId===claims.sub) : null;
  if (!user) {
    const error = new Error('Firebase account is unavailable');
    error.status = 401;
    throw error;
  }
  if (user.disabled === true) {
    const error = new Error('Firebase account is disabled');
    error.status = 403;
    throw error;
  }
  const validSince = Number(user.validSince);
  if (!Number.isFinite(validSince) || validSince < 0) {
    const error = new Error('Firebase account validity could not be confirmed');
    error.status = 503;
    throw error;
  }
  if (claims.auth_time < validSince) {
    const error = new Error('Firebase session has been revoked; sign in again');
    error.status = 401;
    throw error;
  }
}

export async function authorizeSpvRequest(request, env, fetchImpl=fetch) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer ([^\s]+)$/i);
  if (!match) return {ok:false,status:401,reason:'Bearer token required'};
  try {
    const token = match[1];
    const claims = await verifyFirebaseIdToken(token,env,fetchImpl);
    if (claims.firebase?.sign_in_provider === 'anonymous') return {ok:false,status:403,reason:'Anonymous accounts cannot use SPV endpoints'};
    await verifyAccountStatus(token,claims,env,fetchImpl);
    const adminUids = allowedUids(env.ADMIN_UID_ALLOWLIST);
    const spvUids = allowedUids(env.SPV_UID_ALLOWLIST);
    const role = adminUids.has(claims.sub) ? 'admin' : spvUids.has(claims.sub) ? 'spv' : null;
    if (!role) return {ok:false,status:403,reason:'This Firebase UID is not authorized for SPV operations'};
    return {ok:true,uid:claims.sub,role,authTime:claims.auth_time};
  } catch (error) {
    return {ok:false,status:error?.status || 401,reason:error?.message || 'Token verification failed'};
  }
}

import { normalizeQuizRules } from './quiz-scoring.mjs';
import { OperationalStore } from './operational-store.mjs';
import { SpvSessionLease } from './spv-session-lease.mjs'; // retained for the historical v1 DO migration
export { OperationalStore, SpvSessionLease };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const configuredOrigin = String(env.APP_ORIGIN || '').trim();
    let allowedOrigin = '';
    try {
      const parsedOrigin = new URL(configuredOrigin);
      if (parsedOrigin.protocol === 'https:' && parsedOrigin.origin === configuredOrigin &&
          !parsedOrigin.username && !parsedOrigin.password && !parsedOrigin.search && !parsedOrigin.hash) {
        allowedOrigin = parsedOrigin.origin;
      }
    } catch (_) {}
    if (!allowedOrigin) return json({ok:false,error:'APP_ORIGIN must be configured as an exact HTTPS origin'},503);
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS') {
      if (origin && origin !== allowedOrigin) return json({ok:false,error:'Origin not allowed'},403);
      return new Response(null,{status:204,headers:{
        'access-control-allow-origin': allowedOrigin,
        'access-control-allow-methods':'GET, POST, OPTIONS',
        'access-control-allow-headers':'Authorization, Content-Type',
        'access-control-max-age':'600',
        'vary':'Origin'
      }});
    }
    if (origin && origin !== allowedOrigin) return json({ok:false,error:'Origin not allowed'},403);
    // Firebase Web configuration is public client configuration, never a service-account secret.
    // This endpoint lets a first-time employee device connect without opening/scanning an SPV QR.
    if (url.pathname === '/api/public/firebase-config') {
      if (request.method !== 'GET') return json({ok:false,error:'Method not allowed'},405,origin || allowedOrigin);
      const apiKey = String(env.FIREBASE_API_KEY || '').trim();
      const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
      const databaseURL = String(env.FIREBASE_DATABASE_URL || '').trim();
      let parsedDatabase;
      try { parsedDatabase = new URL(databaseURL); } catch (_) { return json({ok:false,error:'Firebase Database URL is not configured'},503,origin || allowedOrigin); }
      const validDatabase = parsedDatabase.protocol === 'https:' && !parsedDatabase.username && !parsedDatabase.password && !parsedDatabase.search && !parsedDatabase.hash && parsedDatabase.pathname === '/' && (parsedDatabase.hostname.toLowerCase().endsWith('.firebaseio.com') || parsedDatabase.hostname.toLowerCase().endsWith('.firebasedatabase.app'));
      if (!apiKey || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || !validDatabase) return json({ok:false,error:'Firebase public configuration is incomplete or invalid'},503,origin || allowedOrigin);
      return json({ok:true,config:{apiKey,projectId,databaseURL:parsedDatabase.origin,storageBucket:String(env.FIREBASE_STORAGE_BUCKET || '')}},200,origin || allowedOrigin);
    }
    const projectorRoutes=new Map([
      ['/internal/ledger/outbox/read','outbox-read'],
      ['/internal/ledger/outbox/ack','outbox-ack'],
      ['/internal/operations/outbox/read','operations-outbox-read'],
      ['/internal/operations/outbox/ack','operations-outbox-ack'],
      ['/internal/operations/outbox/fail','operations-outbox-fail'],
      ['/internal/projector/lock/acquire','projector-lock-acquire'],
      ['/internal/projector/lock/release','projector-lock-release']
    ]);
    if(projectorRoutes.has(url.pathname)){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
      if(!env.LEDGER_PROJECTOR_TOKEN)return json({ok:false,error:'Ledger projector secret is not configured'},503);
      if(!await projectorSecretMatches(request.headers.get('x-ledger-projector-token')||'',String(env.LEDGER_PROJECTOR_TOKEN)))return json({ok:false,error:'Projector authorization required'},401);
      if(!env.OPERATIONAL_STORE)return json({ok:false,error:'OperationalStore is not configured'},503);
      let payload;try{payload=await jsonBody(request,1024);}catch(error){return json({ok:false,error:error.message},error.status||400);}
      const operation=projectorRoutes.get(url.pathname);
      const id=env.OPERATIONAL_STORE.idFromName('soppulse-single-installation-v1');
      const stub=env.OPERATIONAL_STORE.get(id);
      const response=await stub.fetch('https://operational-store.internal/outbox',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation,eventId:payload.eventId,cursor:payload.cursor,lockId:payload.lockId,ttlMs:payload.ttlMs,error:payload.error})});
      let data;try{data=await response.json();}catch(_){return json({ok:false,error:'OperationalStore returned an invalid response'},503);}
      return json(data,response.status);
    }
    if (url.pathname === '/api/spv/auth-check' && request.method === 'GET') {
      const result = await authorizeSpvRequest(request,env);
      if (!result.ok) return json({ok:false,error:result.reason},result.status,origin || allowedOrigin);
      return json({ok:true,role:result.role,serverTime:new Date().toISOString(),uid:result.uid},200,origin || allowedOrigin);
    }
    if(url.pathname==='/api/admin/membership/audit'){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405,origin||allowedOrigin);
      const auth=await authorizeSpvRequest(request,env);
      if(!auth.ok)return json({ok:false,error:auth.reason},auth.status,origin||allowedOrigin);
      if(auth.role!=='admin')return json({ok:false,error:'Only an authorized Firebase admin may inspect membership integrity'},403,origin||allowedOrigin);
      let projectorUrl;
      try{projectorUrl=new URL(String(env.LEDGER_PROJECTOR_URL||''));}catch(_){return json({ok:false,error:'LEDGER_PROJECTOR_URL is not configured'},503,origin||allowedOrigin);}
      const projectorToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
      if(projectorUrl.protocol!=='https:'||projectorUrl.username||projectorUrl.password||projectorUrl.search||projectorUrl.hash||projectorUrl.pathname!=='/'||!projectorToken)return json({ok:false,error:'Membership audit service is not configured securely'},503,origin||allowedOrigin);
      try{
        const response=await fetch(new URL('/internal/membership/audit',projectorUrl.origin),{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':projectorToken},body:'{}'});
        let data={};try{data=await response.json();}catch(_){}
        if(!response.ok||data.ok!==true)return json({ok:false,error:data.error||'Membership audit unavailable'},503,origin||allowedOrigin);
        return json(data,200,origin||allowedOrigin);
      }catch(error){return json({ok:false,error:'Membership audit failed: '+String(error?.message||error).slice(0,160)},503,origin||allowedOrigin);}
    }
    if(url.pathname==='/api/admin/operations/status'){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405,origin||allowedOrigin);
      const auth=await authorizeSpvRequest(request,env);
      if(!auth.ok)return json({ok:false,error:auth.reason},auth.status,origin||allowedOrigin);
      if(auth.role!=='admin')return json({ok:false,error:'Only an authorized Firebase admin may inspect operational projection status'},403,origin||allowedOrigin);
      if(!env.OPERATIONAL_STORE)return json({ok:false,error:'OperationalStore is not configured'},503,origin||allowedOrigin);
      try{await jsonBody(request,256);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const id=env.OPERATIONAL_STORE.idFromName('soppulse-single-installation-v1');
      const stub=env.OPERATIONAL_STORE.get(id);
      const response=await stub.fetch('https://operational-store.internal/outbox',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation:'operations-outbox-status',uid:auth.uid})});
      let data;try{data=await response.json();}catch(_){return json({ok:false,error:'OperationalStore returned an invalid status response'},503,origin||allowedOrigin);}
      return json(data,response.status,origin||allowedOrigin);
    }
    if(url.pathname==='/api/admin/ledger/status'){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405,origin||allowedOrigin);
      const auth=await authorizeSpvRequest(request,env);
      if(!auth.ok)return json({ok:false,error:auth.reason},auth.status,origin||allowedOrigin);
      if(auth.role!=='admin')return json({ok:false,error:'Only an authorized Firebase admin may inspect the Ledger queue'},403,origin||allowedOrigin);
      if(!env.OPERATIONAL_STORE)return json({ok:false,error:'OperationalStore is not configured'},503,origin||allowedOrigin);
      try{await jsonBody(request,256);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const id=env.OPERATIONAL_STORE.idFromName('soppulse-single-installation-v1');
      const stub=env.OPERATIONAL_STORE.get(id);
      const response=await stub.fetch('https://operational-store.internal/outbox',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation:'ledger-outbox-status',uid:auth.uid})});
      let data;try{data=await response.json();}catch(_){return json({ok:false,error:'OperationalStore returned an invalid Ledger status response'},503,origin||allowedOrigin);}
      return json(data,response.status,origin||allowedOrigin);
    }


    if(url.pathname==='/api/employee/qr/validate'){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405,origin||allowedOrigin);
      let input;try{input=await jsonBody(request,512);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const qrToken=String(input.qrToken||'');
      if(!/^[A-Za-z0-9_-]{12,64}$/.test(qrToken))return json({ok:false,error:'QR karyawan tidak valid'},400,origin||allowedOrigin);
      let databaseOrigin,serviceToken;
      try{databaseOrigin=attendanceDatabaseOrigin(env);serviceToken=await attendanceServiceToken(env);}catch(error){return json({ok:false,error:error?.message||'QR validation service is not configured'},error?.status||503,origin||allowedOrigin);}
      try{
        const response=await fetch(databaseOrigin+'/soppulse_employee_qr/current.json',{headers:{accept:'application/json',authorization:'Bearer '+serviceToken},redirect:'error'});
        if(!response.ok)return json({ok:false,error:'QR aktif tidak dapat diverifikasi'},503,origin||allowedOrigin);
        const activeQr=await response.json();
        if(!activeQr||activeQr.token!==qrToken)return json({ok:false,error:'QR sudah kedaluwarsa. Pindai QR terbaru dari SPV.'},403,origin||allowedOrigin);
        return json({ok:true,valid:true},200,origin||allowedOrigin);
      }catch(_){return json({ok:false,error:'Gagal memverifikasi QR ke Firebase'},503,origin||allowedOrigin);}
    }

    if(url.pathname==='/api/employee/attendance/check-in'){
      if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405,origin||allowedOrigin);
      const header=request.headers.get('authorization')||'',match=header.match(/^Bearer ([A-Za-z0-9._-]+)$/i);
      if(!match)return json({ok:false,error:'Bearer token required'},401,origin||allowedOrigin);
      let claims;
      try{
        claims=await verifyFirebaseIdToken(match[1],env);
        if(claims.firebase?.sign_in_provider==='anonymous'||typeof claims.email!=='string'||!claims.email.toLowerCase().endsWith('@karyawan.soppulse.app'))return json({ok:false,error:'Employee account required'},403,origin||allowedOrigin);
        await verifyAccountStatus(match[1],claims,env);
      }catch(error){return json({ok:false,error:error?.message||'Employee authentication failed'},error?.status||401,origin||allowedOrigin);}
      let input;try{input=await jsonBody(request,512);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const qrToken=String(input.qrToken||'');
      if(!/^[A-Za-z0-9_-]{12,64}$/.test(qrToken))return json({ok:false,error:'QR karyawan tidak valid'},400,origin||allowedOrigin);
      let databaseOrigin;
      try{databaseOrigin=attendanceDatabaseOrigin(env);}catch(error){return json({ok:false,error:error.message},error.status||503,origin||allowedOrigin);}
      let member;
      try{
        const memberResponse=await fetch(databaseOrigin+'/soppulse_members_v11/'+encodeURIComponent(claims.sub)+'.json',{headers:{accept:'application/json',authorization:'Bearer '+match[1]},redirect:'error'});
        if(!memberResponse.ok)return json({ok:false,error:'Keanggotaan karyawan tidak dapat diverifikasi'},503,origin||allowedOrigin);
        member=await memberResponse.json();
      }catch(_){return json({ok:false,error:'Gagal memverifikasi keanggotaan karyawan'},503,origin||allowedOrigin);}
      const employeeId=String(member?.empId||'').toUpperCase();
      if(member?.status!=='approved'||!/^[A-Z0-9_-]{3,20}$/.test(employeeId))return json({ok:false,error:'Keanggotaan karyawan belum disetujui atau tidak valid'},403,origin||allowedOrigin);
      const emailEmployeeId=String(claims.email||'').split('@')[0].toUpperCase();
      if(emailEmployeeId!==employeeId)return json({ok:false,error:'Email akun tidak cocok dengan ID keanggotaan karyawan'},403,origin||allowedOrigin);
      let serviceToken,activeQr;
      try{
        serviceToken=await attendanceServiceToken(env);
        const qrResponse=await fetch(databaseOrigin+'/soppulse_employee_qr/current.json',{headers:{accept:'application/json',authorization:'Bearer '+serviceToken},redirect:'error'});
        if(!qrResponse.ok)return json({ok:false,error:'QR aktif tidak dapat diverifikasi'},503,origin||allowedOrigin);
        activeQr=await qrResponse.json();
      }catch(error){return json({ok:false,error:error?.message||'Attendance service is not configured'},error?.status||503,origin||allowedOrigin);}
      if(!activeQr||activeQr.token!==qrToken)return json({ok:false,error:'QR sudah kedaluwarsa. Pindai QR terbaru dari SPV.'},403,origin||allowedOrigin);
      const clock=jakartaAttendanceClock(),attendancePath='soppulse_attendance_v11/'+encodeURIComponent(claims.sub)+'/'+clock.date;
      const attendanceUrl=databaseOrigin+'/'+attendancePath+'.json';
      let existingResponse,existing;
      try{
        existingResponse=await fetch(attendanceUrl,{headers:{accept:'application/json',authorization:'Bearer '+serviceToken,'X-Firebase-ETag':'true'},redirect:'error'});
        if(!existingResponse.ok)return json({ok:false,error:'Catatan absensi tidak dapat diperiksa'},503,origin||allowedOrigin);
        existing=await existingResponse.json();
      }catch(_){return json({ok:false,error:'Gagal memeriksa catatan absensi'},503,origin||allowedOrigin);}
      if(existing!==null){
        if(!validServerAttendance(existing,employeeId,clock.date))return json({ok:false,error:'Catatan absensi hari ini perlu diperiksa Admin'},409,origin||allowedOrigin);
        return json({ok:true,attendance:existing,alreadyCheckedIn:true,serverTime:new Date().toISOString()},200,origin||allowedOrigin);
      }
      const payload={empId:employeeId,date:clock.date,checkIn:clock.checkIn,status:'present',updatedAt:Date.now(),source:'spv_qr_login'};
      let writeResponse;
      try{
        writeResponse=await fetch(attendanceUrl,{method:'PUT',headers:{'content-type':'application/json',authorization:'Bearer '+serviceToken,'If-Match':'null_etag'},body:JSON.stringify(payload),redirect:'error'});
      }catch(_){return json({ok:false,error:'Gagal menyimpan absensi ke Firebase'},503,origin||allowedOrigin);}
      if(writeResponse.status===412){
        try{
          const retry=await fetch(attendanceUrl,{headers:{accept:'application/json',authorization:'Bearer '+serviceToken},redirect:'error'});
          const raced=retry.ok?await retry.json():null;
          if(validServerAttendance(raced,employeeId,clock.date))return json({ok:true,attendance:raced,alreadyCheckedIn:true,serverTime:new Date().toISOString()},200,origin||allowedOrigin);
        }catch(_){}
        return json({ok:false,error:'Absensi baru saja tercatat dari sesi lain. Muat ulang dan coba lagi.'},409,origin||allowedOrigin);
      }
      if(!writeResponse.ok)return json({ok:false,error:'Firebase menolak penyimpanan absensi'},503,origin||allowedOrigin);
      return json({ok:true,attendance:payload,alreadyCheckedIn:false,serverTime:new Date().toISOString()},200,origin||allowedOrigin);
    }

    if(url.pathname==='/api/employee/assessment-history'&&request.method==='POST'){
      const header=request.headers.get('authorization')||'',match=header.match(/^Bearer ([^\s]+)$/i);
      if(!match)return json({ok:false,error:'Bearer token required'},401,origin||allowedOrigin);
      let claims;
      try{
        claims=await verifyFirebaseIdToken(match[1],env);
        if(claims.firebase?.sign_in_provider==='anonymous'||typeof claims.email!=='string'||!claims.email.toLowerCase().endsWith('@karyawan.soppulse.app'))return json({ok:false,error:'Employee account required'},403,origin||allowedOrigin);
        await verifyAccountStatus(match[1],claims,env);
      }catch(error){return json({ok:false,error:error?.message||'Employee authentication failed'},error?.status||401,origin||allowedOrigin);}
      let databaseUrl;
      try{databaseUrl=new URL(String(env.FIREBASE_DATABASE_URL||''));}catch(_){return json({ok:false,error:'Firebase Database URL is not configured'},503,origin||allowedOrigin);}
      if(databaseUrl.protocol!=='https:'||databaseUrl.username||databaseUrl.password||databaseUrl.search||databaseUrl.hash||databaseUrl.pathname!=='/'||!(databaseUrl.hostname.toLowerCase().endsWith('.firebaseio.com')||databaseUrl.hostname.toLowerCase().endsWith('.firebasedatabase.app')))return json({ok:false,error:'Firebase Database URL is invalid'},503,origin||allowedOrigin);
      let memberResponse,member;
      try{
        memberResponse=await fetch(databaseUrl.origin+'/soppulse_members_v11/'+encodeURIComponent(claims.sub)+'.json',{headers:{accept:'application/json',authorization:'Bearer '+match[1]}});
        if(!memberResponse.ok)return json({ok:false,error:'Employee membership could not be verified'},503,origin||allowedOrigin);
        member=await memberResponse.json();
      }catch(_){return json({ok:false,error:'Employee membership could not be verified'},503,origin||allowedOrigin);}
      const employeeId=String(member?.empId||'').toUpperCase();
      if(member?.status!=='approved'||!/^[A-Z0-9_-]{3,20}$/.test(employeeId))return json({ok:false,error:'Active approved employee membership required'},403,origin||allowedOrigin);
      if(!env.OPERATIONAL_STORE)return json({ok:false,error:'OperationalStore is not configured'},503,origin||allowedOrigin);
      const id=env.OPERATIONAL_STORE.idFromName('soppulse-single-installation-v1'),stub=env.OPERATIONAL_STORE.get(id);
      const response=await stub.fetch('https://operational-store.internal/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation:'employee-assessment-read',uid:claims.sub,employeeId})});
      let data;try{data=await response.json();}catch(_){return json({ok:false,error:'Assessment history service returned an invalid response'},503,origin||allowedOrigin);}
      if(!response.ok||data.ok!==true)return json({ok:false,error:data.error||'Assessment history unavailable'},response.status||503,origin||allowedOrigin);
      return json({ok:true,employeeId,assessments:data.assessments||{},serverTime:data.serverTime},200,origin||allowedOrigin);
    }
    if(url.pathname==='/api/employee/online-quiz'&&request.method==='POST'){
      const header=request.headers.get('authorization')||'',match=header.match(/^Bearer ([^\\s]+)$/i);
      if(!match)return json({ok:false,error:'Bearer token required'},401,origin||allowedOrigin);
      let claims;
      try{
        claims=await verifyFirebaseIdToken(match[1],env);
        if(claims.firebase?.sign_in_provider==='anonymous'||typeof claims.email!=='string'||!claims.email.toLowerCase().endsWith('@karyawan.soppulse.app'))return json({ok:false,error:'Employee account required'},403,origin||allowedOrigin);
        await verifyAccountStatus(match[1],claims,env);
      }catch(error){return json({ok:false,error:error?.message||'Employee authentication failed'},error?.status||401,origin||allowedOrigin);}
      let databaseUrl;
      try{databaseUrl=new URL(String(env.FIREBASE_DATABASE_URL||''));}catch(_){return json({ok:false,error:'Firebase Database URL is not configured'},503,origin||allowedOrigin);}
      if(databaseUrl.protocol!=='https:'||databaseUrl.username||databaseUrl.password||databaseUrl.search||databaseUrl.hash||databaseUrl.pathname!=='/'||!(databaseUrl.hostname.toLowerCase().endsWith('.firebaseio.com')||databaseUrl.hostname.toLowerCase().endsWith('.firebasedatabase.app')))return json({ok:false,error:'Firebase Database URL is invalid'},503,origin||allowedOrigin);
      let member;
      try{
        const response=await fetch(databaseUrl.origin+'/soppulse_members_v11/'+encodeURIComponent(claims.sub)+'.json',{headers:{accept:'application/json',authorization:'Bearer '+match[1]}});
        if(!response.ok)return json({ok:false,error:'Employee membership could not be verified'},503,origin||allowedOrigin);
        member=await response.json();
      }catch(_){return json({ok:false,error:'Employee membership could not be verified'},503,origin||allowedOrigin);}
      const employeeId=String(member?.empId||'').toUpperCase();
      if(member?.status!=='approved'||!/^[A-Z0-9_-]{3,20}$/.test(employeeId))return json({ok:false,error:'Active approved employee membership required'},403,origin||allowedOrigin);
      let input;try{input=await jsonBody(request,1024);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const action=String(input.action||'read');
      if(!['read','submit'].includes(action))return json({ok:false,error:'Unknown employee quiz action'},400,origin||allowedOrigin);
      const result=await sessionRequest(env,claims.sub,{operation:action==='read'?'employee-online-quiz-read':'employee-online-quiz-submit',employeeId,...(action==='submit'?{selectedOptionIndex:input.selectedOptionIndex}:{})});
      if(!result.ok)return json({ok:false,error:result.error||'Online quiz unavailable'},result.status||503,origin||allowedOrigin);
      return json({ok:true,quiz:result.quiz??null,attempt:result.attempt??null,alreadySubmitted:result.alreadySubmitted===true,serverTime:result.serverTime},200,origin||allowedOrigin);
    }
    if(url.pathname==='/api/spv/online-quiz'&&request.method==='POST'){
      const auth=await authorizeSpvRequest(request,env);
      if(!auth.ok)return json({ok:false,error:auth.reason},auth.status,origin||allowedOrigin);
      let input;try{input=await jsonBody(request,4096);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      const action=String(input.action||'read');
      let result;
      if(action==='read')result=await sessionRequest(env,auth.uid,{operation:'online-quiz-admin-read'});
      else if(action==='publish')result=await sessionRequest(env,auth.uid,{operation:'online-quiz-publish',sessionId:input.sessionId,generation:input.generation,quiz:input.quiz});
      else if(action==='results')result=await sessionRequest(env,auth.uid,{operation:'online-quiz-results-read',sessionId:input.sessionId,generation:input.generation,quizId:input.quizId});
      else return json({ok:false,error:'Unknown SPV quiz action'},400,origin||allowedOrigin);
      if(!result.ok)return json({ok:false,error:result.error||'Online quiz unavailable'},result.status||503,origin||allowedOrigin);
      return json({ok:true,quiz:result.quiz??null,attempts:result.attempts??[],updated:result.updated===true,serverTime:result.serverTime},200,origin||allowedOrigin);
    }
    if(url.pathname==='/api/spv/operations/employee-audit-state'&&request.method==='POST'){
      const auth=await authorizeSpvRequest(request,env);
      if(!auth.ok)return json({ok:false,error:auth.reason},auth.status,origin||allowedOrigin);
      let input;try{input=await jsonBody(request,8192);}catch(error){return json({ok:false,error:error.message},error.status||400,origin||allowedOrigin);}
      if(!SESSION_ID_RE.test(String(input.sessionId||''))||!Number.isSafeInteger(Number(input.generation))||Number(input.generation)<1||!Array.isArray(input.employeeIds)||input.employeeIds.length>200||input.employeeIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9_-]{3,20}$/.test(id)))return json({ok:false,error:'Invalid employee audit-state read request'},400,origin||allowedOrigin);
      const result=await sessionRequest(env,auth.uid,{operation:'employee-audit-state-read',sessionId:input.sessionId,generation:Number(input.generation),employeeIds:input.employeeIds});
      if(!result.ok)return json({ok:false,error:result.error||'Employee audit state unavailable'},result.status||503,origin||allowedOrigin);
      return json({ok:true,records:result.records||{},serverTime:result.serverTime},200,origin||allowedOrigin);
    }
    const routes = new Set(['/api/spv/session/claim','/api/spv/session/heartbeat','/api/spv/session/check','/api/spv/session/release','/api/spv/ledger/commit','/api/spv/ledger/reset','/api/spv/ledger/reset/complete','/api/spv/operations/commit']);
    if (!routes.has(url.pathname) || request.method !== 'POST') return json({ok:false,error:'Not found'},404);
    const auth = await authorizeSpvRequest(request,env);
    if (!auth.ok) return json({ok:false,error:auth.reason},auth.status,origin || allowedOrigin);
    const bearerToken=(request.headers.get('authorization')||'').slice(7).trim();
    let input;
    try { input = await jsonBody(request); } catch(error) { return json({ok:false,error:error.message},error.status || 400,origin || allowedOrigin); }
    const isLedgerReset=url.pathname==='/api/spv/ledger/reset';
    const isLedgerResetComplete=url.pathname==='/api/spv/ledger/reset/complete';
    if(isLedgerReset||isLedgerResetComplete){
      if(auth.role!=='admin')return json({ok:false,error:'Only an authorized Firebase admin may reset the Ledger'},403,origin||allowedOrigin);
      const projectorToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
      let projectorUrl;
      try{projectorUrl=new URL(String(env.LEDGER_PROJECTOR_URL||''));}catch(_){return json({ok:false,error:'LEDGER_PROJECTOR_URL is not configured'},503,origin||allowedOrigin);}
      if(projectorUrl.protocol!=='https:'||projectorUrl.username||projectorUrl.password||projectorUrl.search||projectorUrl.hash||projectorUrl.pathname!=='/'||!projectorToken)return json({ok:false,error:'Ledger projection reset is not configured securely'},503,origin||allowedOrigin);
      if(isLedgerResetComplete){
        try{
          const projectionResponse=await fetch(new URL('/internal/ledger/reset/complete',projectorUrl.origin),{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':projectorToken},body:'{}'});
          let projectionBody={};try{projectionBody=await projectionResponse.json();}catch(_){}
          if(!projectionResponse.ok||projectionBody.ok!==true)return json({ok:false,error:projectionBody.error||'Firebase score reset completion failed; retry safely'},503,origin||allowedOrigin);
          const completed=await sessionRequest(env,auth.uid,{operation:'ledger-reset-complete'});
          if(!completed.ok)return json({ok:false,error:completed.error||'Unable to finalize score reset'},completed.status||503,origin||allowedOrigin);
          return json({ok:true,resetCompleted:true,alreadyCompleted:completed.alreadyCompleted===true,projection:projectionBody,serverTime:completed.serverTime},200,origin||allowedOrigin);
        }catch(error){return json({ok:false,error:'Score reset completion failed: '+String(error?.message||error).slice(0,160)},503,origin||allowedOrigin);}
      }
      const reset=await sessionRequest(env,auth.uid,{operation:'ledger-reset'});
      if(!reset.ok)return json({ok:false,error:reset.error||'Ledger reset failed'},reset.status||503,origin||allowedOrigin);
      if(reset.reset?.status==='completed')return json({ok:true,alreadyReset:true,ledgerStoreReset:true,projectionReset:true,serverTime:reset.serverTime},200,origin||allowedOrigin);
      try{
        const projectionResponse=await fetch(new URL('/internal/ledger/reset',projectorUrl.origin),{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':projectorToken},body:'{}'});
        let projectionBody={};try{projectionBody=await projectionResponse.json();}catch(_){}
        if(!projectionResponse.ok||projectionBody.ok!==true)return json({ok:false,error:projectionBody.error||'Ledger reset migration failed; safely retry after signing in again',ledgerStoreReset:true},503,origin||allowedOrigin);
        return json({ok:true,ledgerStoreReset:true,projectionReset:true,projection:projectionBody,alreadyReset:reset.alreadyReset===true,serverTime:reset.serverTime},200,origin||allowedOrigin);
      }catch(error){
        return json({ok:false,error:'Ledger store reset started but Firebase migration failed: '+String(error?.message||error).slice(0,160),ledgerStoreReset:true},503,origin||allowedOrigin);
      }
    }
    const operation = url.pathname === '/api/spv/ledger/commit' ? 'ledger-commit' : url.pathname === '/api/spv/operations/commit' ? 'operational-commit' : url.pathname.split('/').pop();
    if (operation !== 'claim' && (!SESSION_ID_RE.test(String(input.sessionId || '')) || !Number.isSafeInteger(Number(input.generation)) || Number(input.generation) < 1)) return json({ok:false,error:'Valid sessionId and generation required'},400,origin || allowedOrigin);
    if (['ledger-commit','operational-commit'].includes(operation) && (!input.event || typeof input.event !== 'object' || Array.isArray(input.event))) return json({ok:false,error:'Mutation event object required'},400,origin || allowedOrigin);
    if(operation==='operational-commit'&&['approve_signup','delete_employee','restore_employee','reopen_rejected_signup','update_employee_profile'].includes(String(input.event?.command||''))&&auth.role!=='admin')return json({ok:false,error:'Only an authorized Firebase admin may perform this employee account or profile mutation'},403,origin||allowedOrigin);
    let quizRules=null;
    if(operation==='ledger-commit'&&input.event?.type==='pop_quiz_session'){
      try{quizRules=await readQuizRules(env,bearerToken);}catch(error){return json({ok:false,error:error.message||'Pop Quiz rules unavailable'},error.status||503,origin||allowedOrigin);}
    }
    const result = await sessionRequest(env,auth.uid,{operation,sessionId:input.sessionId,generation:input.generation,event:input.event,quizRules});
    if (!result.ok) return json({ok:false,error:result.error || 'Session operation failed',active:result.active === true},result.status || 503,origin || allowedOrigin);
    return json({ok:true,uid:auth.uid,role:auth.role,sessionId:result.sessionId,generation:result.generation,expiresAt:result.expiresAt,active:result.active,serverTime:result.serverTime,event:result.event||null,balance:result.balance,duplicate:result.duplicate===true},200,origin || allowedOrigin);
  }
};
