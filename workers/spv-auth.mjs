const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_LENGTH = 12000;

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
  const match = header.match(/^Bearer ([^\\s]+)$/i);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const allowedOrigin = env.APP_ORIGIN || 'https://irwnsyh109.github.io';
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS') {
      if (origin && origin !== allowedOrigin) return json({ok:false,error:'Origin not allowed'},403);
      return new Response(null,{status:204,headers:{
        'access-control-allow-origin': allowedOrigin,
        'access-control-allow-methods':'GET, OPTIONS',
        'access-control-allow-headers':'Authorization, Content-Type',
        'access-control-max-age':'600',
        'vary':'Origin'
      }});
    }
    if (url.pathname !== '/api/spv/auth-check' || request.method !== 'GET') return json({ok:false,error:'Not found'},404);
    if (origin && origin !== allowedOrigin) return json({ok:false,error:'Origin not allowed'},403);
    const result = await authorizeSpvRequest(request,env);
    if (!result.ok) return json({ok:false,error:result.reason},result.status,origin || allowedOrigin);
    return json({ok:true,role:result.role,serverTime:new Date().toISOString(),uid:result.uid},200,origin || allowedOrigin);
  }
};
