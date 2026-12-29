import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import worker from '../workers/spv-auth.mjs';

const projectId = 'soppulse-beta-12345';
const now = Math.floor(Date.now()/1000);
const pair = await webcrypto.subtle.generateKey(
  {name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},
  true,['sign','verify']
);
const jwk = await webcrypto.subtle.exportKey('jwk',pair.publicKey);
Object.assign(jwk,{kid:'route-test-key',alg:'RS256',use:'sig'});
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function makeToken(sub='spv-user-12345678',email=null){
  const header=b64({alg:'RS256',typ:'JWT',kid:'route-test-key'});
  const claims={aud:projectId,iss:'https://securetoken.google.com/'+projectId,sub,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'password'}};if(email)claims.email=email;const payload=b64(claims);
  const data=new TextEncoder().encode(header+'.'+payload);
  const sig=await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,data);
  return header+'.'+payload+'.'+Buffer.from(sig).toString('base64url');
}
const token=await makeToken();
const originalFetch=globalThis.fetch;
globalThis.fetch=async (url,init={})=>{
  if(String(url).startsWith('https://www.googleapis.com/service_accounts/'))
    return new Response(JSON.stringify({keys:[jwk]}),{status:200});
  if(String(url).startsWith('https://projector.example/')){
    assert.equal(init.headers['x-ledger-projector-token'],'projector-test-secret');
    return new Response(JSON.stringify({ok:true,status:'reset'}),{status:200});
  }
  if(String(url).startsWith('https://soppulse-beta-12345-default-rtdb.firebaseio.com/')){
    const parsed=new URL(String(url));
    assert.equal(parsed.search,'','Firebase service tokens must never be placed in request URLs');
    assert.match(init.headers.authorization||'',/^Bearer [A-Za-z0-9._-]+$/,'Firebase ID token must be sent in the Authorization header');
    if(parsed.pathname.includes('/soppulse_members_v11/'))return new Response(JSON.stringify(employeeMembership),{status:200});
    if(parsed.pathname.includes('/soppulse_admins/')||parsed.pathname.includes('/soppulse_spv_uids/'))return new Response('true',{status:200});
    return new Response(JSON.stringify({quizPass:7,quizFail:-4}),{status:200});
  }
  return new Response(JSON.stringify({users:[{localId:'spv-user-12345678',disabled:false,validSince:String(now-60)},{localId:'admin-user-12345678',disabled:false,validSince:String(now-60)},{localId:'employee-user-12345678',disabled:false,validSince:String(now-60)}]}),{status:200});
};
let forwarded=null, namespaceUid=null, forwardedCount=0,employeeMembership={status:'approved',empId:'EMP001'};
const env={
  FIREBASE_PROJECT_ID:projectId,FIREBASE_API_KEY:'test-api-key',LEDGER_PROJECTOR_TOKEN:'projector-test-secret',FIREBASE_DATABASE_URL:'https://soppulse-beta-12345-default-rtdb.firebaseio.com',
  SPV_UID_ALLOWLIST:'spv-user-12345678',ADMIN_UID_ALLOWLIST:'',
  APP_ORIGIN:'https://irwnsyh109.github.io',LEDGER_PROJECTOR_URL:'https://projector.example',
  OPERATIONAL_STORE:{
    idFromName(name){namespaceUid=name;return name;},
    get(id){assert.equal(id,'soppulse-single-installation-v1');return {async fetch(_url,init){forwarded=JSON.parse(init.body);forwardedCount++;return new Response(JSON.stringify(JSON.parse(init.body).operation==='employee-assessment-read'?{ok:true,employeeId:'EMP001',assessments:{pop_quiz:{history:[{id:'QUIZ-test-0001',ledgerStatus:'committed'}]},individual_audit:{history:[]}}}:{ok:true,sessionId:'a'.repeat(32),generation:7,expiresAt:Date.now()+300000,active:true}),{status:200});}};}
  }
};
try{
  const missingOriginConfig=await worker.fetch(new Request('https://worker.example/api/spv/session/claim',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),{...env,APP_ORIGIN:''});
  assert.equal(missingOriginConfig.status,503,'SPV routes must fail closed when the exact app origin is not configured');
  const noProjectorSecret=await worker.fetch(new Request('https://worker.example/internal/ledger/outbox/read',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),{...env,LEDGER_PROJECTOR_TOKEN:''});
  assert.equal(noProjectorSecret.status,503,'outbox endpoints must fail closed when projector secret is not configured');
  const badProjectorSecret=await worker.fetch(new Request('https://worker.example/internal/ledger/outbox/read',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'wrong-secret'},body:'{}'}),env);
  assert.equal(badProjectorSecret.status,401,'outbox endpoints must reject unauthorized callers');
  const outboxRead=await worker.fetch(new Request('https://worker.example/internal/ledger/outbox/read',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:'{}'}),env);
  assert.equal(outboxRead.status,200);
  assert.equal(forwarded.operation,'outbox-read','authorized projector must reach the Durable Object outbox');
  const outboxAck=await worker.fetch(new Request('https://worker.example/internal/ledger/outbox/ack',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:JSON.stringify({eventId:'quiz-event-00000001'})}),env);
  assert.equal(outboxAck.status,200);
  assert.equal(forwarded.operation,'outbox-ack');
  assert.equal(forwarded.eventId,'quiz-event-00000001');

  forwarded=null;
  const noAuth=await worker.fetch(new Request('https://worker.example/api/spv/session/claim',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),env);
  assert.equal(noAuth.status,401);
  assert.equal(forwarded,null,'unauthenticated requests must not reach the lease coordinator');

  const ledgerDenied=await worker.fetch(new Request('https://worker.example/api/admin/ledger/status',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(ledgerDenied.status,403,'ordinary SPV must not inspect Admin Ledger queue');
  const adminToken=await makeToken('admin-user-12345678');
  forwarded=null;
  const ledgerAdmin=await worker.fetch(new Request('https://worker.example/api/admin/ledger/status',{method:'POST',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},body:'{}'}),{...env,ADMIN_UID_ALLOWLIST:'admin-user-12345678'});
  assert.equal(ledgerAdmin.status,200);
  assert.equal(forwarded.operation,'ledger-outbox-status','Admin Ledger endpoint must read the Durable Object queue');
  assert.equal(forwarded.uid,'admin-user-12345678');

  forwarded=null;
  const operationsStatusDenied=await worker.fetch(new Request('https://worker.example/api/admin/operations/status',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(operationsStatusDenied.status,403,'ordinary SPV must not inspect Admin operational projection status');
  assert.equal(forwarded,null,'denied SPV Admin-status requests must not reach the Durable Object');
  const operationsStatusAdmin=await worker.fetch(new Request('https://worker.example/api/admin/operations/status',{method:'POST',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},body:'{}'}),{...env,ADMIN_UID_ALLOWLIST:'admin-user-12345678'});
  assert.equal(operationsStatusAdmin.status,200,'verified Admin may inspect operational projection status');
  assert.equal(forwarded.operation,'operations-outbox-status','Admin operational status must read the Durable Object queue');
  assert.equal(forwarded.uid,'admin-user-12345678');
  const preflight=await worker.fetch(new Request('https://worker.example/api/spv/session/claim',{method:'OPTIONS',headers:{origin:env.APP_ORIGIN}}),env);
  assert.equal(preflight.status,204);
  assert.match(preflight.headers.get('access-control-allow-methods'),/POST/);
  const evidencePreflight=await worker.fetch(new Request('https://worker.example/api/spv/audit-evidence/upload',{method:'OPTIONS',headers:{origin:env.APP_ORIGIN}}),env);
  assert.equal(evidencePreflight.status,204);
  assert.match(evidencePreflight.headers.get('access-control-allow-headers'),/X-SOPPulse-Event-Id/);
  const evidenceNoAuth=await worker.fetch(new Request('https://worker.example/api/spv/audit-evidence/upload',{method:'POST',headers:{'content-type':'image/jpeg','x-soppulse-session-id':'a'.repeat(32),'x-soppulse-session-generation':'7','x-soppulse-employee-id':'EMP001','x-soppulse-event-id':'AREA-finding-000001','x-soppulse-evidence-stage':'before'},body:new Uint8Array([0xff,0xd8,0xff])}),env);
  assert.equal(evidenceNoAuth.status,401,'evidence upload must reject unauthenticated callers');
  const employeeEvidenceToken=await makeToken('employee-user-12345678');
  const evidenceWrongRole=await worker.fetch(new Request('https://worker.example/api/spv/audit-evidence/upload',{method:'POST',headers:{authorization:'Bearer '+employeeEvidenceToken,'content-type':'image/jpeg','x-soppulse-session-id':'a'.repeat(32),'x-soppulse-session-generation':'7','x-soppulse-employee-id':'EMP001','x-soppulse-event-id':'AREA-finding-000001','x-soppulse-evidence-stage':'before'},body:new Uint8Array([0xff,0xd8,0xff])}),env);
  assert.equal(evidenceWrongRole.status,403,'employee accounts must not upload SPV audit evidence');
  const evidenceNoBucket=await worker.fetch(new Request('https://worker.example/api/spv/audit-evidence/upload',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'image/jpeg','x-soppulse-session-id':'a'.repeat(32),'x-soppulse-session-generation':'7','x-soppulse-employee-id':'EMP001','x-soppulse-event-id':'AREA-finding-000001','x-soppulse-evidence-stage':'before'},body:new Uint8Array([0xff,0xd8,0xff])}),env);
  assert.equal(evidenceNoBucket.status,503,'evidence upload must fail closed until private R2 storage is configured');

  const claim=await worker.fetch(new Request('https://worker.example/api/spv/session/claim',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(claim.status,200);
  const claimBody=await claim.json();
  assert.equal(claimBody.ok,true);
  assert.equal(claimBody.role,'spv');
  assert.equal(claimBody.sessionId,'a'.repeat(32));
  assert.equal(namespaceUid,'soppulse-single-installation-v1');
  assert.equal(forwarded.uid,'spv-user-12345678');
  assert.equal(forwarded.operation,'claim');

  const heartbeat=await worker.fetch(new Request('https://worker.example/api/spv/session/heartbeat',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7})}),env);
  assert.equal(heartbeat.status,200);
  assert.equal(forwarded.operation,'heartbeat');
  assert.equal(forwarded.generation,7);
  const ledgerEvent={eventId:'quiz-event-00000001',employeeId:'EMP001',type:'pop_quiz_session',passCount:2,failCount:1,question:'SOP kasir'};
  const ledger=await worker.fetch(new Request('https://worker.example/api/spv/ledger/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:{...ledgerEvent,delta:9999},quizRules:{quizPass:99,quizFail:-99}})}),env);
  assert.equal(ledger.status,200,JSON.stringify(await ledger.clone().json()));
  assert.equal(forwarded.operation,'ledger-commit');
  assert.equal(forwarded.uid,'spv-user-12345678');
  assert.equal(forwarded.event.eventId,ledgerEvent.eventId);
  assert.equal(forwarded.event.type,'pop_quiz_session');
  assert.deepEqual(forwarded.quizRules,{quizPass:7,quizFail:0},'server must read Firebase rules but enforce zero deduction for incorrect answers');
  const forwardsBeforeMissingConfig=forwardedCount;
  const noDatabaseConfig=await worker.fetch(new Request('https://worker.example/api/spv/ledger/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:ledgerEvent})}),{...env,FIREBASE_DATABASE_URL:''});
  assert.equal(noDatabaseConfig.status,503,'Pop Quiz commits must fail closed when authoritative Firebase rules cannot be read');
  assert.equal(forwardedCount,forwardsBeforeMissingConfig,'missing rule configuration must not reach the Durable Object');
  const missingEvent=await worker.fetch(new Request('https://worker.example/api/spv/ledger/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7})}),env);
  assert.equal(missingEvent.status,400,'ledger route must require an event payload');

  const nonAdminReset=await worker.fetch(new Request('https://worker.example/api/spv/ledger/reset',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(nonAdminReset.status,403,'SPV role cannot run a destructive score reset');
  const adminEnv={...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'};
  const reset=await worker.fetch(new Request('https://worker.example/api/spv/ledger/reset',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),adminEnv);
  assert.equal(reset.status,200,JSON.stringify(await reset.clone().json()));
  assert.equal(forwarded.operation,'ledger-reset','admin reset must reach the Durable Object');
  const resetComplete=await worker.fetch(new Request('https://worker.example/api/spv/ledger/reset/complete',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),adminEnv);
  assert.equal(resetComplete.status,200);
  assert.equal(forwarded.operation,'ledger-reset-complete','only the admin route may finalize the reset');


  const signupEvent={eventId:'signup-approval-0001',command:'approve_signup',payload:{employeeId:'EMP003',employeeUid:'employee-user-123456',status:'rejected'}};
  const nonAdminSignup=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:signupEvent})}),env);
  assert.equal(nonAdminSignup.status,403,'ordinary SPV must not approve/reject employee signups');
  const adminSignup=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:signupEvent})}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminSignup.status,200);
  assert.equal(forwarded.operation,'operational-commit');
  assert.equal(forwarded.event.command,'approve_signup');
  const deleteEvent={eventId:'delete-profile-0001',command:'delete_employee',payload:{employeeId:'EMP003'}};
  const nonAdminDelete=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:deleteEvent})}),env);
  assert.equal(nonAdminDelete.status,403,'ordinary SPV must not delete employee profiles');
  const adminDelete=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:deleteEvent})}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminDelete.status,200,'verified Admin may queue employee profile deletion');
  assert.equal(forwarded.event.command,'delete_employee');
  const restoreEvent={eventId:'restore-profile-0001',command:'restore_employee',payload:{employeeId:'EMP003',employeeUid:'employee-user-123456'}};
  const nonAdminRestore=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:restoreEvent})}),env);
  assert.equal(nonAdminRestore.status,403,'ordinary SPV must not restore employee profiles');
  const adminRestore=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:restoreEvent})}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminRestore.status,200,'verified Admin may queue employee restoration');
  assert.equal(forwarded.event.command,'restore_employee');
  const reopenEvent={eventId:'reopen-rejected-0001',command:'reopen_rejected_signup',payload:{employeeId:'EMP003',employeeUid:'employee-user-123456',name:'Test User',division:'Kasir'}};
  const nonAdminReopen=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:reopenEvent})}),env);
  assert.equal(nonAdminReopen.status,403,'ordinary SPV must not reopen rejected employee signups');
  const adminReopen=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:reopenEvent})}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminReopen.status,200,'verified Admin may queue rejected signup reopening');
  assert.equal(forwarded.event.command,'reopen_rejected_signup');

  const profileEvent={eventId:'employee-profile-update-0001',command:'update_employee_profile',payload:{employeeId:'EMP003',expectedRevision:0,profile:{name:'Updated User',division:'Display'}}};
  const nonAdminProfile=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:profileEvent})}),env);
  assert.equal(nonAdminProfile.status,403,'ordinary SPV must not edit employee profile data');
  const adminProfile=await worker.fetch(new Request('https://worker.example/api/spv/operations/commit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,event:profileEvent})}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminProfile.status,200,'verified Admin may queue employee profile edits');
  assert.equal(forwarded.event.command,'update_employee_profile');


  const auditStateRead=await worker.fetch(new Request('https://worker.example/api/spv/operations/employee-audit-state',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,employeeIds:['EMP001','EMP002']})}),env);
  assert.equal(auditStateRead.status,200,'authorized SPV may recover employee audit state');
  assert.equal(forwarded.operation,'employee-audit-state-read');
  assert.deepEqual(forwarded.employeeIds,['EMP001','EMP002']);
  const malformedAuditStateRead=await worker.fetch(new Request('https://worker.example/api/spv/operations/employee-audit-state',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'short',generation:0,employeeIds:['EMP001']})}),env);
  assert.equal(malformedAuditStateRead.status,400,'malformed audit recovery tuple must be rejected');
  const oversizedAuditStateRead=await worker.fetch(new Request('https://worker.example/api/spv/operations/employee-audit-state',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'a'.repeat(32),generation:7,employeeIds:Array(201).fill('EMP001')})}),env);
  assert.equal(oversizedAuditStateRead.status,400,'audit recovery batch must be bounded');

  const nonAdminAudit=await worker.fetch(new Request('https://worker.example/api/admin/membership/audit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(nonAdminAudit.status,403,'ordinary SPV must not inspect membership integrity');
  const adminAudit=await worker.fetch(new Request('https://worker.example/api/admin/membership/audit',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminAudit.status,200,'verified Admin may request the read-only membership audit');
  assert.equal(adminAudit.headers.get('cache-control'),'no-store');
  const nonAdminStatus=await worker.fetch(new Request('https://worker.example/api/admin/operations/status',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(nonAdminStatus.status,403,'ordinary SPV must not inspect Admin operational projection status');
  const adminStatus=await worker.fetch(new Request('https://worker.example/api/admin/operations/status',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),{...env,ADMIN_UID_ALLOWLIST:'spv-user-12345678'});
  assert.equal(adminStatus.status,200,'verified Admin may inspect sanitized operational projection status');
  assert.equal(forwarded.operation,'operations-outbox-status','Admin status endpoint must read the Durable Object queue without exposing projector credentials');
  const failureRoute=await worker.fetch(new Request('https://worker.example/internal/operations/outbox/fail',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:JSON.stringify({eventId:'signup-approval-0001',error:'HTTP 503'})}),env);
  assert.equal(failureRoute.status,200,'only the authenticated projector can persist failure diagnostics');
  assert.equal(forwarded.operation,'operations-outbox-fail');
  assert.equal(forwarded.error,'HTTP 503');
  const opsOutboxRead=await worker.fetch(new Request('https://worker.example/internal/operations/outbox/read',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:'{}'}),env);
  assert.equal(opsOutboxRead.status,200);
  assert.equal(forwarded.operation,'operations-outbox-read','operational projector must use the protected outbox route');

  const lockAcquire=await worker.fetch(new Request('https://worker.example/internal/projector/lock/acquire',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:JSON.stringify({lockId:'projector-route-lock-0001'})}),env);
  assert.equal(lockAcquire.status,200);
  assert.equal(forwarded.operation,'projector-lock-acquire');
  assert.equal(forwarded.lockId,'projector-route-lock-0001');
  const lockRelease=await worker.fetch(new Request('https://worker.example/internal/projector/lock/release',{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':'projector-test-secret'},body:JSON.stringify({lockId:'projector-route-lock-0001'})}),env);
  assert.equal(lockRelease.status,200);
  assert.equal(forwarded.operation,'projector-lock-release');
  forwarded=null;
  const forwardsBeforeMalformed=forwardedCount;
  const malformed=await worker.fetch(new Request('https://worker.example/api/spv/session/check',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({sessionId:'short',generation:0})}),env);
  assert.equal(malformed.status,400);
  assert.equal(forwardedCount,forwardsBeforeMalformed,'malformed tuples must not reach the coordinator');

  const employeeToken=await makeToken('employee-user-12345678','EMP001@karyawan.soppulse.app');
  const employeeHistory=await worker.fetch(new Request('https://worker.example/api/employee/assessment-history',{method:'POST',headers:{authorization:'Bearer '+employeeToken,'content-type':'application/json'},body:JSON.stringify({employeeId:'EMP002'})}),env);
  assert.equal(employeeHistory.status,200,'approved employee may read their own assessment history: '+await employeeHistory.clone().text());
  assert.equal(forwarded.operation,'employee-assessment-read','employee history route must use the scoped Durable Object read operation');
  assert.equal(forwarded.employeeId,'EMP001','employee ID must be derived from verified membership, never client input');
  assert.equal(forwarded.uid,'employee-user-12345678','Durable Object request must be bound to the verified employee Firebase UID');
  assert.equal(employeeHistory.status===200?((await employeeHistory.json()).assessments.pop_quiz.history[0].id):'', 'QUIZ-test-0001');
  employeeMembership={status:'pending',empId:'EMP001'};
  const pendingEmployeeHistory=await worker.fetch(new Request('https://worker.example/api/employee/assessment-history',{method:'POST',headers:{authorization:'Bearer '+employeeToken,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(pendingEmployeeHistory.status,403,'pending employee membership must not read assessment history');
  employeeMembership={status:'approved',empId:'EMP001'};
  const spvOnlyToken=await makeToken('spv-user-12345678','spv@example.com');
  const wrongRoleHistory=await worker.fetch(new Request('https://worker.example/api/employee/assessment-history',{method:'POST',headers:{authorization:'Bearer '+spvOnlyToken,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(wrongRoleHistory.status,403,'SPV account must not use employee history endpoint');
  const badOrigin=await worker.fetch(new Request('https://worker.example/api/spv/session/claim',{method:'POST',headers:{origin:'https://evil.example',authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'}),env);
  assert.equal(badOrigin.status,403);
  console.log('SPV auth route tests passed: CORS, authentication gate, UID binding, lease forwarding and tuple validation.');
} finally {
  globalThis.fetch=originalFetch;
}
