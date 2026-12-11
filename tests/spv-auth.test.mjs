import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { authorizeSpvRequest } from '../workers/spv-auth.mjs';

const projectId = 'soppulse-beta-12345';
const now = Math.floor(Date.now()/1000);
const pair = await webcrypto.subtle.generateKey(
  {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
  true,['sign','verify']
);
const jwk = await webcrypto.subtle.exportKey('jwk',pair.publicKey);
jwk.kid = 'test-key';
jwk.alg = 'RS256';
jwk.use = 'sig';

const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(overrides={}, signingKey=pair.privateKey) {
  const header = b64({alg:'RS256',typ:'JWT',kid:'test-key'});
  const payload = b64({
    aud:projectId,iss:'https://securetoken.google.com/'+projectId,
    sub:'spv-user-12345678',iat:now,exp:now+3600,auth_time:now,
    firebase:{sign_in_provider:'password'},...overrides
  });
  const data = new TextEncoder().encode(header+'.'+payload);
  const signature = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',signingKey,data);
  return header+'.'+payload+'.'+Buffer.from(signature).toString('base64url');
}
const env = {
  FIREBASE_PROJECT_ID:projectId,
  FIREBASE_API_KEY:'test-api-key',
  SPV_UID_ALLOWLIST:'spv-user-12345678',
  ADMIN_UID_ALLOWLIST:'admin-user-12345678'
};
const req = async value => new Request('https://worker.example/api/spv/auth-check',{
  method:'GET',headers:value?{authorization:'Bearer '+value}:{}
});
const mockFetch = (account={localId:'spv-user-12345678',disabled:false,validSince:String(now-100)}) =>
  async url => {
    if (String(url).startsWith('https://www.googleapis.com/service_accounts/')) {
      return new Response(JSON.stringify({keys:[jwk]}),{status:200,headers:{'content-type':'application/json'}});
    }
    return new Response(JSON.stringify({users:[account]}),{status:200,headers:{'content-type':'application/json'}});
  };

assert.equal((await authorizeSpvRequest(await req(null),env,mockFetch())).status,401);
assert.equal((await authorizeSpvRequest(await req('bad.token.value'),env,mockFetch())).status,401);
assert.equal((await authorizeSpvRequest(await req(await token({aud:'another-project'})),env,mockFetch())).status,401);
assert.equal((await authorizeSpvRequest(await req(await token({exp:now-120})),env,mockFetch())).status,401);
assert.equal((await authorizeSpvRequest(await req(await token({firebase:{sign_in_provider:'anonymous'}})),env,mockFetch())).status,403);
assert.equal((await authorizeSpvRequest(await req(await token({sub:'unknown-user-123456'})),env,mockFetch({localId:'unknown-user-123456',disabled:false,validSince:String(now-100)}))).status,403);

const disabled = await authorizeSpvRequest(await req(await token()),env,mockFetch({localId:'spv-user-12345678',disabled:true,validSince:String(now-100)}));
assert.equal(disabled.ok,false);
assert.equal(disabled.status,403);

const revoked = await authorizeSpvRequest(await req(await token()),env,mockFetch({localId:'spv-user-12345678',disabled:false,validSince:String(now+10)}));
assert.equal(revoked.ok,false);
assert.equal(revoked.status,401);

const valid = await authorizeSpvRequest(await req(await token()),env,mockFetch());
assert.equal(valid.ok,true);
assert.equal(valid.role,'spv');
assert.equal(valid.uid,'spv-user-12345678');

const adminToken = await token({sub:'admin-user-12345678'});
const adminFetch = async url => {
  if (String(url).startsWith('https://www.googleapis.com/service_accounts/')) {
    return new Response(JSON.stringify({keys:[jwk]}),{status:200});
  }
  return new Response(JSON.stringify({users:[{localId:'admin-user-12345678',disabled:false,validSince:String(now-100)}]}),{status:200});
};
const admin = await authorizeSpvRequest(await req(adminToken),env,adminFetch);
assert.equal(admin.ok,true);
assert.equal(admin.role,'admin');

const missingApiKey = await authorizeSpvRequest(await req(await token()),{...env,FIREBASE_API_KEY:''},mockFetch());
assert.equal(missingApiKey.status,503);

console.log('SPV auth gate tests passed: signature, issuer/audience, expiry, anonymous, UID allowlist, disabled accounts and revoked sessions.');
