import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {runLedgerProjection,resetLedgerProjection,completeScoreResetProjection,runOperationalProjection,runScheduledProjection,summarizeMembershipIntegrity,projectTeamBalance,projectEmployeeBalance,projectSpvAuditNotification,projectOperationalFailureNotification,OPERATIONAL_FAILURE_NOTIFICATION_THRESHOLD} from '../workers/ledger-projector.mjs';

// Repeated operational projection failures notify only the responsible actor and remain idempotent.
{
  const original=globalThis.fetch;
  const event={eventId:'sync-failure-event-00000001',command:'approve_signup',actorUid:'admin-user-12345678',createdAt:1700000000000};
  let stored=null,writes=0;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    assert.ok(target.pathname.startsWith('/soppulse_notifications_v1/admin-user-12345678/'));
    assert.match(target.pathname,/SYNC_FAIL_[a-f0-9]{32}\\.json$/);
    if(init.method==='PUT'){
      writes++;const next=JSON.parse(init.body);
      assert.equal(init.headers['if-match'],'null_etag');
      if(stored)return new Response('precondition failed',{status:412});
      stored=next;return new Response('null',{status:200});
    }
    return new Response(JSON.stringify({...stored,read:true}),{status:200});
  };
  try{
    assert.equal((await projectOperationalFailureNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',event,{failureCount:2,lastFailedAt:1700000001000})).status,'below-threshold');
    assert.equal(writes,0,'transient failures must not notify');
    assert.equal(OPERATIONAL_FAILURE_NOTIFICATION_THRESHOLD,3);
    const first=await projectOperationalFailureNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',event,{failureCount:3,lastFailedAt:1700000002000});
    assert.equal(first.status,'written');
    assert.equal(stored.uid,event.actorUid);
    assert.equal(stored.target,'inbox');
    assert.equal(stored.source,'operations');
    assert.match(stored.title,/Sinkronisasi/);
    assert.match(stored.body,/beberapa percobaan/);
    assert.doesNotMatch(stored.body,/token|secret|private.?key/i,'notification must not expose credentials');
    const replay=await projectOperationalFailureNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',event,{failureCount:4,lastFailedAt:1700000003000});
    assert.equal(replay.status,'already-read','retries must preserve read state');
    assert.equal(writes,2);
    assert.equal((await projectOperationalFailureNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',{...event,actorUid:'invalid'},{failureCount:3})).status,'skipped-invalid-recipient');
  }finally{globalThis.fetch=original;}
}
const originalSpvNotificationFetch=globalThis.fetch;
const spvAuditWrites=[];
const spvAuditEvent={eventId:'spv-area-audit-event-0001',employeeId:'EMP021',actorUid:'spv-user-12345678',type:'audit_area',delta:-10,attributionScope:'brand',division:'Fashion',brand:'Brand A',severity:'sedang',createdAt:1700000000000};
let storedSpvAuditNotice=null;
globalThis.fetch=async(url,init={})=>{
  const target=new URL(String(url));
  assert.ok(target.pathname.startsWith('/soppulse_notifications_v1/spv-user-12345678/'),'notification must be written only to the acting SPV inbox');
  assert.match(target.pathname,/SPV_AUDIT_[a-f0-9]{32}\.json$/,'notification ID must be deterministic and namespaced');
  if(init.method==='PUT'){
    spvAuditWrites.push(JSON.parse(init.body));
    if(storedSpvAuditNotice)return new Response('precondition failed',{status:412});
    storedSpvAuditNotice=JSON.parse(init.body);
    return new Response('null',{status:200});
  }
  return new Response(JSON.stringify({...storedSpvAuditNotice,read:true}),{status:200});
};
try{
  const firstSpvNotice=await projectSpvAuditNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',spvAuditEvent);
  assert.equal(firstSpvNotice.status,'written');
  assert.equal(storedSpvAuditNotice.uid,spvAuditEvent.actorUid);
  assert.equal(storedSpvAuditNotice.target,'spv');
  assert.equal(storedSpvAuditNotice.source,'ledger_event');
  assert.match(storedSpvAuditNotice.title,/Audit Area/);
  assert.match(storedSpvAuditNotice.body,/Brand A/);
  assert.doesNotMatch(storedSpvAuditNotice.body,/EMP021/,'brand-scoped SPV notice must not expose individual employee identity');
  const replaySpvNotice=await projectSpvAuditNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',spvAuditEvent);
  assert.equal(replaySpvNotice.status,'already-read','replay must preserve an SPV notification that has already been read');
  assert.equal(spvAuditWrites.length,2);
  assert.equal(spvAuditWrites[0].id,spvAuditWrites[1].id,'SPV audit notification ID must be deterministic');
  await assert.rejects(()=>projectSpvAuditNotification('https://soppulse-test-default-rtdb.firebaseio.com','firebase-token',{...spvAuditEvent,actorUid:'invalid'}),/actor UID is invalid/);
}finally{globalThis.fetch=originalSpvNotificationFetch;}
const membershipAudit=summarizeMembershipIntegrity({
  members:{uidApproved123:{empId:'EMP001',status:'approved'},uidPending123:{empId:'EMP002',status:'pending'},uidRejected123:{empId:'EMP003',status:'rejected'}},
  claims:{EMP001:{uid:'uidApproved123',empId:'EMP001',status:'approved'},EMP002:{uid:'uidPending123',empId:'EMP002',status:'pending'},EMP003:{uid:'uidRejected123',empId:'EMP003',status:'rejected'}},
  employees:{EMP001:{id:'EMP001',name:'Ayu'},EMP004:{id:'EMP004',name:'Bima'}},
  pending:{EMP002:{uid:'uidPending123',empId:'EMP002',name:'Cici'},EMP005:{uid:'uidMissing123',empId:'EMP005'}}
});
assert.equal(membershipAudit.readOnly,true);
assert.equal(membershipAudit.issueCount,2,'audit must detect approved membership without profile and orphan pending signup');
assert.ok(membershipAudit.issues.some(row=>row.code==='profile_without_membership'));
assert.ok(membershipAudit.issues.some(row=>row.code==='orphan_pending_signup'));
assert.equal(membershipAudit.recovery.automaticWrites,0,'membership audit must never mutate Firebase');
const verifiedMissingProfileAudit=summarizeMembershipIntegrity({
  members:{uidVerified123:{empId:'EMP014',status:'approved'}},
  claims:{EMP014:{uid:'uidVerified123',empId:'EMP014',status:'approved'}},
  employees:{}
});
assert.deepEqual(verifiedMissingProfileAudit.recovery.profileRecoveryHints,[{employeeId:'EMP014',uid:'uidVerified123',identityVerified:true,status:'manual_review',eventId:null,approvalEventCount:0,nextStep:'No unique matching pending approval event was found; use manual review and an authoritative source.',automaticRepair:false}],'matching membership and claim without a durable approval event must remain manual review');
const matchingApprovalRecoveryAudit=summarizeMembershipIntegrity({
  members:{uidSource123:{empId:'EMP018',status:'approved'}},
  claims:{EMP018:{uid:'uidSource123',empId:'EMP018',status:'approved'}},
  employees:{},
  approvalEvents:[{eventId:'approval-event-000018',command:'approve_signup',payload:{employeeId:'EMP018',employeeUid:'uidSource123',status:'approved',employee:{id:'EMP018',name:'Dina',division:'Fashion'}}}]
});
assert.equal(matchingApprovalRecoveryAudit.recovery.profileRecoveryHints[0].status,'approval_event_pending','only a unique durable matching approval event may be recommended for scheduled retry');
assert.equal(matchingApprovalRecoveryAudit.recovery.profileRecoveryHints[0].eventId,'approval-event-000018');
const mismatchedApprovalRecoveryAudit=summarizeMembershipIntegrity({
  members:{uidSource124:{empId:'EMP019',status:'approved'}},
  claims:{EMP019:{uid:'uidSource124',empId:'EMP019',status:'approved'}},
  employees:{},
  approvalEvents:[{eventId:'approval-event-000019',command:'approve_signup',payload:{employeeId:'EMP019',employeeUid:'uidOther124',status:'approved',employee:{id:'EMP019',name:'Dina',division:'Fashion'}}}]
});
assert.equal(mismatchedApprovalRecoveryAudit.recovery.profileRecoveryHints[0].status,'manual_review','approval event UID mismatch must block retry recommendation');
const duplicateApprovalRecoveryAudit=summarizeMembershipIntegrity({
  members:{uidSource125:{empId:'EMP020',status:'approved'}},
  claims:{EMP020:{uid:'uidSource125',empId:'EMP020',status:'approved'}},
  employees:{},
  approvalEvents:[
    {eventId:'approval-event-000020',command:'approve_signup',payload:{employeeId:'EMP020',employeeUid:'uidSource125',status:'approved',employee:{id:'EMP020',name:'Dina',division:'Fashion'}}},
    {eventId:'approval-event-000021',command:'approve_signup',payload:{employeeId:'EMP020',employeeUid:'uidSource125',status:'approved',employee:{id:'EMP020',name:'Dina',division:'Fashion'}}}
  ]
});
assert.equal(duplicateApprovalRecoveryAudit.recovery.profileRecoveryHints[0].status,'manual_review','multiple matching approval events must not be selected ambiguously');
const conflictingMissingProfileAudit=summarizeMembershipIntegrity({
  members:{uidA123456:{empId:'EMP015',status:'approved'},uidB123456:{empId:'EMP015',status:'approved'}},
  claims:{EMP015:{uid:'uidA123456',empId:'EMP015',status:'approved'}},
  employees:{}
});
assert.equal(conflictingMissingProfileAudit.recovery.profileRecoveryHints[0].status,'manual_review','duplicate membership ownership must block replay recommendation');
const pendingConflictRecoveryAudit=summarizeMembershipIntegrity({
  members:{uidPendingConflict:{empId:'EMP016',status:'approved'}},
  claims:{EMP016:{uid:'uidPendingConflict',empId:'EMP016',status:'approved'}},
  employees:{},
  pending:{EMP016:{uid:'uidPendingConflict',empId:'EMP016'}}
});
assert.equal(pendingConflictRecoveryAudit.recovery.profileRecoveryHints[0].status,'manual_review','stale pending signup must block recovery recommendation');
const archiveConflictRecoveryAudit=summarizeMembershipIntegrity({
  members:{uidArchiveConflict:{empId:'EMP017',status:'approved'}},
  claims:{EMP017:{uid:'uidArchiveConflict',empId:'EMP017',status:'approved'}},
  employees:{},
  archives:{EMP017:{uid:'uidArchiveConflict',employee:{id:'EMP017'}}}
});
assert.equal(archiveConflictRecoveryAudit.recovery.profileRecoveryHints[0].status,'manual_review','recovery archive conflict must block recovery recommendation');
assert.ok(!membershipAudit.issues.some(row=>row.code==='claim_status_mismatch'),'valid approved/rejected claim states must not be flagged');
const missingClaimAudit=summarizeMembershipIntegrity({members:{uidNoClaim123:{empId:'EMP011',status:'approved'}},employees:{}});
assert.deepEqual(missingClaimAudit.recovery.profileRecoveryHints,[{employeeId:'EMP011',uid:'uidNoClaim123',identityVerified:false,status:'manual_review',eventId:null,approvalEventCount:0,nextStep:'Resolve membership/claim conflicts before recovery.',automaticRepair:false}],'missing claim must block profile recovery recommendation');
assert.ok(missingClaimAudit.issues.some(row=>row.code==='membership_without_employee_id_claim'),'membership without an ID claim must be visible to Admin');
const wrongClaimOwnerAudit=summarizeMembershipIntegrity({members:{uidOwner123:{empId:'EMP012',status:'approved'}},claims:{EMP012:{uid:'uidOther123',empId:'EMP012',status:'approved'}},employees:{EMP012:{id:'EMP012',name:'Eka'}}});
assert.ok(wrongClaimOwnerAudit.issues.some(row=>row.code==='membership_employee_id_claim_owner_mismatch'),'claim owned by another UID must be detected');
const malformedAudit=summarizeMembershipIntegrity({
  members:{badMembership:null,missingEmployeeId:{status:'pending'}},
  claims:{EMP006:null},pending:{EMP007:[]},archives:{EMP008:'broken'}
});
assert.equal(malformedAudit.issueCount,5,'audit must report malformed membership, claim, pending, and archive records');
for(const code of ['malformed_membership_record','malformed_employee_id_claim','malformed_pending_signup','malformed_recovery_archive'])
  assert.ok(malformedAudit.issues.some(row=>row.code===code),code+' must be visible to Admin');
const malformedProfileAudit=summarizeMembershipIntegrity({employees:{EMP009:null,EMP010:[]}});
assert.equal(malformedProfileAudit.issueCount,2,'audit must not silently skip malformed employee profiles');
assert.ok(malformedProfileAudit.issues.every(row=>row.code==='malformed_employee_profile'));
const pair=await webcrypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const der=new Uint8Array(await webcrypto.subtle.exportKey('pkcs8',pair.privateKey));
const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')+'\n-----END PRIVATE KEY-----';
const serviceAccount={client_email:'ledger-projector@soppulse-beta-12345.iam.gserviceaccount.com',private_key:pem};
const env={FIREBASE_DATABASE_URL:'https://soppulse-beta-12345-default-rtdb.firebaseio.com',LEDGER_OUTBOX_API_URL:'https://worker.example',LEDGER_PROJECTOR_TOKEN:'projector-secret',FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify(serviceAccount),ENABLE_LEDGER_NOTIFICATIONS:'true'};
const scoreDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const events=[
  {eventId:'quiz-event-00000001',employeeId:'EMP001',type:'pop_quiz_session',delta:5,scoreDate,dailyBalanceAfter:5,createdAt:1000,balanceAfter:5,ledgerVersion:1},
  {eventId:'quiz-event-00000002',employeeId:'EMP001',type:'pop_quiz_session',delta:-5,scoreDate,dailyBalanceAfter:0,createdAt:2000,balanceAfter:0,ledgerVersion:2}
];
const originalFetch=globalThis.fetch;
let acked=[],writes=0,duplicateReads=0,employeePatches=[],coordinatorCalls=[],ledgerNotifications=[];
let employeeRecord={id:'EMP001',name:'Test Employee',division:'Kasir',ledgerVersion:0,dailySnapshots:{[scoreDate]:{date:scoreDate,netScore:0,countedDay:true,attendanceStatus:'present',schemaVersion:2,source:'daily_ledger_v3'}}};
globalThis.fetch=async(url,init={})=>{
  const target=new URL(String(url));
  if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
  if(target.hostname==='worker.example'){
    assert.equal(init.headers['x-ledger-projector-token'],'projector-secret');
    const body=JSON.parse(init.body||'{}');
    if(target.pathname.endsWith('/lock/acquire')){coordinatorCalls.push('acquire');return new Response(JSON.stringify({ok:true}),{status:200});}
    if(target.pathname.endsWith('/lock/release')){coordinatorCalls.push('release');return new Response(JSON.stringify({ok:true}),{status:200});}
    if(target.pathname==='/internal/operations/outbox/read'){coordinatorCalls.push('operations-read');return new Response(JSON.stringify({ok:true,items:[],hasMore:false,nextCursor:null}),{status:200});}

    if(target.pathname==='/internal/ledger/outbox/read')return new Response(JSON.stringify({ok:true,items:events.map(event=>({outbox:{eventId:event.eventId,status:'pending'},event})),hasMore:false,nextCursor:null}),{status:200});
    if(target.pathname.endsWith('/ack')){acked.push(body.eventId);return new Response(JSON.stringify({ok:true}),{status:200});}
  }
  if(target.hostname.endsWith('firebaseio.com')){
    assert.equal(target.searchParams.get('access_token'),'firebase-oauth-token');
    if(target.pathname==='/soppulse_employee_id_claims/EMP001.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-uid-000001',empId:'EMP001',status:'approved'}),{status:200});
    if(target.pathname.startsWith('/soppulse_notifications_v1/employee-uid-000001/')&&init.method==='PUT'){
      ledgerNotifications.push(JSON.parse(init.body));return new Response('null',{status:200});
    }
    if(target.pathname.endsWith('/employees/EMP001.json')&&init.method==='PATCH'){
      const patch=JSON.parse(init.body);employeePatches.push(patch);
      for(const [key,value] of Object.entries(patch)){
        const parts=key.split('/');let targetRecord=employeeRecord;
        for(const part of parts.slice(0,-1))targetRecord=targetRecord[part]||(targetRecord[part]={});
        targetRecord[parts[parts.length-1]]=value;
      }
      return new Response('null',{status:200});
    }
    if(target.pathname.endsWith('/employees/EMP001.json')&&!init.method){
      return new Response(JSON.stringify(employeeRecord),{status:200});
    }
    if(init.method==='PUT'){
      writes++;
      if(target.pathname.endsWith('/quiz-event-00000002.json'))return new Response('precondition failed',{status:412});
      return new Response('null',{status:200});
    }
    if(!init.method&&target.pathname.endsWith('/quiz-event-00000002.json')){
      duplicateReads++;
      return new Response(JSON.stringify(events[1]),{status:200});
    }
  }
  throw new Error('Unexpected fetch: '+url);
};
try{
  const result=await runLedgerProjection(env);
  assert.equal(result.processed,2);
  assert.equal(result.duplicates,1);
  assert.equal(result.acknowledged,2);
  assert.deepEqual(acked,['quiz-event-00000001','quiz-event-00000002']);
  assert.equal(writes,2);
  assert.equal(duplicateReads,1);
  assert.equal(employeePatches.length,2,'each projected score event must update the employee score projection');
  assert.equal(employeePatches[0].ledgerDailyScore,5);
  assert.equal(employeePatches[0].finalScore,5);
  assert.equal(employeePatches[1].ledgerDailyScore,0,'net-zero daily result must be projected as zero');
  assert.equal(employeePatches[1].ledgerBalance,0);
  assert.equal(employeePatches[0].ledgerVersion,1);
  assert.equal(employeePatches[1].ledgerVersion,2);
  assert.equal(employeeRecord.dailySnapshots[scoreDate].netScore,0,'daily snapshot net score must follow the committed Ledger balance');
  assert.equal(ledgerNotifications.length,2,'each committed employee Ledger event must create one notification');
  assert.equal(new Set(ledgerNotifications.map(row=>row.id)).size,2,'Ledger notification IDs must be unique per event');
  assert.ok(ledgerNotifications.every(row=>row.uid==='employee-uid-000001'&&row.read===false&&row.source==='ledger_event'),'Ledger notifications must target the approved employee UID');
  assert.match(ledgerNotifications[0].body,/bertambah 5/);
  env.ENABLE_LEDGER_NOTIFICATIONS='false';
  await assert.rejects(()=>runLedgerProjection({...env,FIREBASE_DATABASE_URL:'http://insecure.example'}),/HTTPS Firebase RTDB root/);
  const badEvent={...events[0],eventId:'quiz-event-00000003'};
  acked=[];
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      if(target.pathname.endsWith('/read'))return new Response(JSON.stringify({ok:true,items:[{event:badEvent}],hasMore:false}),{status:200});
      if(target.pathname.endsWith('/read'))return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:rulesEvent.eventId,status:'pending'},event:rulesEvent},{outbox:{eventId:deleteEvent.eventId,status:'pending'},event:deleteEvent},{outbox:{eventId:restoreEvent.eventId,status:'pending'},event:restoreEvent},{outbox:{eventId:requestDecisionEvent.eventId,status:'pending'},event:requestDecisionEvent},{outbox:{eventId:signupEvent.eventId,status:'pending'},event:signupEvent},{outbox:{eventId:assessmentEvent.eventId,status:'pending'},event:assessmentEvent},{outbox:{eventId:operationalLogEvent.eventId,status:'pending'},event:operationalLogEvent},{outbox:{eventId:storeMetaEvent.eventId,status:'pending'},event:storeMetaEvent},{outbox:{eventId:legacyAppealEvent.eventId,status:'pending'},event:legacyAppealEvent},{outbox:{eventId:profileEvent.eventId,status:'pending'},event:profileEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname.endsWith('/ack')){acked.push(JSON.parse(init.body).eventId);return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      if(init.method==='PUT')return new Response('precondition failed',{status:412});
      return new Response(JSON.stringify({...badEvent,delta:999}),{status:200});
    }
    throw new Error('Unexpected fetch: '+url);
  };
  const collisionResult=await runLedgerProjection(env);
  assert.equal(collisionResult.status,'processed_with_errors');
  assert.equal(collisionResult.failed,1,'a mismatched existing projection must be reported as failed');
  assert.deepEqual(acked,[],'a mismatched existing projection must never be acknowledged');
  // Recovery after Firebase projection succeeds but the outbox acknowledgement fails.
  async function verifyReplayAndConcurrency({concurrent=false,failFirstAck=false,eventId}){
    const event={eventId,employeeId:'EMP002',type:'pop_quiz_session',delta:7,scoreDate,dailyBalanceAfter:7,createdAt:3000,balanceAfter:7,ledgerVersion:1};
    let storedEvent=null,employee={id:'EMP002',ledgerVersion:0,ledgerBalance:0,ledgerDailyScore:0,finalScore:0,liveScore:0,closingScore:0,manualAdj:0,dailySnapshots:{}};
    let etagVersion=0,employeePatchCount=0,ackCount=0,failAck=failFirstAck;
    const pending=true;
    globalThis.fetch=async(url,init={})=>{
      const target=new URL(String(url));
      if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
      if(target.hostname==='worker.example'){
        const body=JSON.parse(init.body||'{}');
        if(target.pathname.endsWith('/read'))return new Response(JSON.stringify({ok:true,items:pending?[{outbox:{eventId,status:'pending'},event}]:[],hasMore:false,nextCursor:null}),{status:200});
        if(target.pathname.endsWith('/ack')){
          ackCount++;
          if(failAck){failAck=false;return new Response(JSON.stringify({ok:false,error:'simulated ack outage'}),{status:503});}
          return new Response(JSON.stringify({ok:true}),{status:200});
        }
      }
      if(target.hostname.endsWith('firebaseio.com')){
        if(target.pathname.endsWith('/events/'+eventId+'.json')&&init.method==='PUT'){
          if(storedEvent!==null)return new Response('precondition failed',{status:412});
          storedEvent=JSON.parse(init.body);return new Response('null',{status:200});
        }
        if(target.pathname.endsWith('/events/'+eventId+'.json')&&!init.method){
          return new Response(JSON.stringify(storedEvent),{status:200});
        }
        if(target.pathname.endsWith('/employees/EMP002.json')&&init.method==='PATCH'){
          if(init.headers['if-match']!=='"v'+etagVersion+'"')return new Response('precondition failed',{status:412});
          const patch=JSON.parse(init.body);
          for(const [key,value] of Object.entries(patch)){
            const parts=key.split('/');let node=employee;
            for(const part of parts.slice(0,-1))node=node[part]||(node[part]={});
            node[parts.at(-1)]=value;
          }
          etagVersion++;employeePatchCount++;
          return new Response('null',{status:200});
        }
        if(target.pathname.endsWith('/employees/EMP002.json')&&!init.method){
          return new Response(JSON.stringify(employee),{status:200,headers:{etag:'"v' + etagVersion + '"'}});
        }
      }
      throw new Error('Unexpected recovery/concurrency fetch: '+url);
    };
    if(failFirstAck){
      const firstAttempt=await runLedgerProjection(env);
      assert.equal(firstAttempt.status,'processed_with_errors');
      assert.equal(firstAttempt.failed,1,'failed acknowledgement must remain pending and be reported');
      assert.equal(firstAttempt.acknowledged,0);
      assert.equal(employee.ledgerVersion,1,'Firebase projection must have committed before the failed acknowledgement');
      assert.equal(employee.ledgerBalance,7);
      assert.equal(employeePatchCount,1);
      const retry=await runLedgerProjection(env);
      assert.equal(retry.processed,1);
      assert.equal(retry.duplicates,1);
      assert.equal(employee.ledgerVersion,1,'retry must not advance the same Ledger version twice');
      assert.equal(employee.ledgerBalance,7,'retry must not double-count the employee balance');
      assert.equal(employeePatchCount,1,'already-current replay must not patch the employee twice');
      assert.equal(ackCount,2);
    }else{
      const results=await Promise.all([runLedgerProjection(env),runLedgerProjection(env)]);
      assert(results.every(result=>result.processed===1&&result.acknowledged===1));
      assert.equal(employee.ledgerVersion,1,'concurrent projectors must advance the employee projection once');
      assert.equal(employee.ledgerBalance,7,'concurrent projectors must not double-count the employee balance');
      assert.equal(employeePatchCount,1,'ETag compare-and-set must allow only one employee balance patch');
      assert.equal(ackCount,2,'both concurrent projector attempts may safely acknowledge the same event');
    }
  }
  await verifyReplayAndConcurrency({failFirstAck:true,eventId:'quiz-event-retry00001'});
  await verifyReplayAndConcurrency({concurrent:true,eventId:'quiz-event-race000001'});
  const resetEmployee={id:'EMP001',name:'Ayu',division:'Display',ledgerBalance:99,ledgerDailyScore:12,ledgerScoreDate:'2026-12-13',ledgerVersion:4,baseScore:20,finalScore:32,manualAdj:8,pointlog:[{delta:8}],history:[{score:12}],checks:{individualAudit:{grooming:-10,uniform:0,hygiene:0,posture:0},individualAuditHistory:[{id:'AUDIT-00000001'}],quizSessions:[{id:'QUIZ-00000001'}],areaFindings:[{id:'FINDING-0001'}],areaImprovements:[{id:'IMPROVE-0001'}],dirtyCount:3,otherOperationalFlag:true},dailySnapshots:{'2026-12-12':{date:'2026-12-12',netScore:25,countedDay:true,attendanceStatus:'present'}}};
  const resetEmployees={EMP001:structuredClone(resetEmployee),EMP002:{id:'EMP002',name:'Budi',division:'Kasir',ledgerBalance:-3}};
  const resetMonths={'2026-11':{EMP001:{net:99}}};
  const resetLogs={'2026-12-12':[{id:'LOG-00000001',action:'POP_QUIZ_SUBMIT'},{id:'LOG-00000002',action:'LOGIN_SPV'}]};
  let resetPatch=null,resetMarker={version:1,status:'running',baseline:0,employeesReset:2,monthlyArchivesRemoved:1,scoringLogsRemoved:1};
  const deletedPaths=[];
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname.endsWith('firebaseio.com')){
      assert.equal(target.searchParams.get('access_token'),'firebase-oauth-token');
      if(!init.method&&target.pathname==='/soppulse_v11/employees.json')return new Response(JSON.stringify(resetEmployees),{status:200});
      if(!init.method&&target.pathname==='/soppulse_v11/months.json')return new Response(JSON.stringify(resetMonths),{status:200});
      if(!init.method&&target.pathname==='/soppulse_v11/logs.json')return new Response(JSON.stringify(resetLogs),{status:200});
      if(init.method==='PATCH'&&target.pathname==='/.json'){resetPatch={...(resetPatch||{}),...JSON.parse(init.body)};return new Response('null',{status:200});}
      if(!init.method&&target.pathname==='/soppulse_v11/meta/scoreReset.json')return new Response(JSON.stringify(resetMarker),{status:200});
      if(init.method==='PUT'&&target.pathname==='/soppulse_v11/meta/scoreReset.json'){resetMarker=JSON.parse(init.body);return new Response('null',{status:200});}
      if(!init.method&&target.pathname==='/soppulse_v11/meta.json')return new Response(JSON.stringify({date:'2026-12-13'}),{status:200});
      if(init.method==='PATCH'&&target.pathname==='/soppulse_v11/meta.json')return new Response('null',{status:200});
    }
    throw new Error('Unexpected reset fetch: '+url);
  };
  const resetResult=await resetLedgerProjection(env);
  assert.equal(resetResult.status,'reset');
  assert.equal(resetResult.employeesReset,2);
  assert.equal(resetPatch['soppulse_v11/employees/EMP001'].ledgerBalance,0);
  assert.equal(resetPatch['soppulse_v11/employees/EMP001'].checks.areaFindings.length,0);
  assert.equal(resetPatch['soppulse_v11/employees/EMP001'].checks.otherOperationalFlag,true,'unrelated employee check state must survive the scoring reset');
  assert.equal(resetPatch['soppulse_v11/employees/EMP001'].dailySnapshots['2026-12-12'].netScore,0);
  assert.equal(resetPatch['soppulse_v11/employees/EMP001'].dailySnapshots['2026-12-12'].countedDay,true,'attendance snapshot metadata must be preserved');
  assert.equal('history' in resetPatch['soppulse_v11/employees/EMP001'],false);
  assert.equal(resetPatch['soppulse_v11/months/2026-11'],null);
  assert.deepEqual(resetPatch['soppulse_v11/logs/2026-12-12'],[{id:'LOG-00000002',action:'LOGIN_SPV'}],'non-scoring operational log must survive');
  assert.equal(resetPatch['soppulse_v11/ledgerProjection'],null);
  assert.equal(resetPatch['soppulse_v11/pointlog'],null);
  const completeResult=await completeScoreResetProjection(env);
  assert.equal(completeResult.status,'completed');
  assert.equal(resetMarker.status,'completed');

  const rulesEvent={eventId:'rules-project-000001',command:'update_point_rules',actorUid:'spv-user-12345678',payload:{pts:{dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:7,quizFail:-3}},createdAt:5000,sessionId:'session-id-placeholder',generation:4};
  let projectedRules=null,operationalAck=[],employeeDeactivationUpdates=null,restoreUpdates=null,requestDecisionUpdates=null,signupUpdates=null,signupClaim=null,assessmentUpdates=null,accountNotifications=[],projectedLogs=[],projectedAppeals=[{id:'APP-legacy-0001',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'pending',ts:5000}],projectedMeta={date:'2026-12-13',scoreReset:{version:1,status:'completed'}};
  const signupEvent={eventId:'signup-approval-0001',command:'approve_signup',actorUid:'admin-user-12345678',payload:{employeeId:'EMP003',employeeUid:'employee-user-123456',status:'rejected'},createdAt:8000,sessionId:'session-id-placeholder',generation:4};
  const requestDecisionEvent={eventId:'request-decision-0001',command:'decide_employee_request',actorUid:'spv-user-12345678',payload:{requestId:'APP0001',request:{id:'APP0001',uid:'employee-user-123456',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'approved',ts:1000,reviewedAt:'2026-12-13T03:15:00.000Z',reviewedBy:'SPV'},notification:{id:'NOTIF-000000000001',uid:'employee-user-123456',title:'Pengajuan disetujui',body:'Pengajuan izin Anda telah disetujui.',ts:2000,read:false}},createdAt:7000,sessionId:'session-id-placeholder',generation:4};
  const deleteEvent={eventId:'employee-delete-00001',command:'delete_employee',actorUid:'spv-user-12345678',payload:{employeeId:'EMP009'},createdAt:6000,sessionId:'session-id-placeholder',generation:4};
  const restoreEvent={eventId:'employee-restore-0001',command:'restore_employee',actorUid:'admin-user-12345678',payload:{employeeId:'EMP010',employeeUid:'employee-user-010',ledgerReset:{eventId:'employee-restore-0001',employeeId:'EMP010',scoreDate:'2026-12-13',ledgerVersion:2}},createdAt:6500,sessionId:'session-id-placeholder',generation:4};
  const assessmentEvent={eventId:'quiz-history-save-0001',command:'save_assessment_history',actorUid:'spv-user-12345678',payload:{employeeId:'EMP001',kind:'pop_quiz',assessment:{history:[{id:'QUIZ-session-00001',scoreDate:'2026-12-13',question:'SOP greeting',passCount:2,failCount:1,points:5,ts:5000,ledgerStatus:'pending'}],passCount:2,failCount:1,locked:true,question:'SOP greeting'}},createdAt:9000,sessionId:'session-id-placeholder',generation:4};
  const operationalLogEvent={eventId:'operational-log-save-0001',command:'append_operational_log',actorUid:'spv-user-12345678',payload:{day:'2026-12-13',entry:{id:'LOG-entry-00000001',ts:10000,time:'18:30',actor:'SPV',action:'AUDIT_INDIVIDU',target:'EMP001',detail:'Pemeriksaan selesai'}},createdAt:10000,sessionId:'session-id-placeholder',generation:4};
  const storeMetaEvent={eventId:'store-meta-save-0001',command:'update_store_meta',actorUid:'spv-user-12345678',payload:{isClosed:true,lastUpdated:11000},createdAt:11000,sessionId:'session-id-placeholder',generation:4};
  const legacyAppealEvent={eventId:'legacy-appeal-save-0001',command:'decide_legacy_appeal',actorUid:'spv-user-12345678',payload:{day:'2026-12-13',request:{id:'APP-legacy-0001',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'approved',ts:5000,reviewedAt:'2026-12-13T03:30:00.000Z',reviewedBy:'SPV'}},createdAt:12000,sessionId:'session-id-placeholder',generation:4};
  const profileEvent={eventId:'employee-profile-save-0001',command:'update_employee_profile',actorUid:'admin-user-12345678',payload:{employeeId:'EMP001',expectedRevision:0,revision:1,profile:{name:'Ayu Updated',division:'Display Baru'}},createdAt:14000,sessionId:'session-id-placeholder',generation:4};
  let profileRecord={id:'EMP001',name:'Ayu',division:'Display',profileRevision:0,ledgerBalance:42,ledgerVersion:7,checks:{individualAudit:{grooming:-5},areaFindings:[{id:'FINDING-1'}]},dailySnapshots:{'2026-12-13':{netScore:12,countedDay:true}},attendanceStatus:'present'};
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      assert.equal(init.headers['x-ledger-projector-token'],'projector-secret');
      if(target.pathname.endsWith('/read'))return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:rulesEvent.eventId,status:'pending'},event:rulesEvent},{outbox:{eventId:deleteEvent.eventId,status:'pending'},event:deleteEvent},{outbox:{eventId:restoreEvent.eventId,status:'pending'},event:restoreEvent},{outbox:{eventId:requestDecisionEvent.eventId,status:'pending'},event:requestDecisionEvent},{outbox:{eventId:signupEvent.eventId,status:'pending'},event:signupEvent},{outbox:{eventId:assessmentEvent.eventId,status:'pending'},event:assessmentEvent},{outbox:{eventId:operationalLogEvent.eventId,status:'pending'},event:operationalLogEvent},{outbox:{eventId:storeMetaEvent.eventId,status:'pending'},event:storeMetaEvent},{outbox:{eventId:legacyAppealEvent.eventId,status:'pending'},event:legacyAppealEvent},{outbox:{eventId:profileEvent.eventId,status:'pending'},event:profileEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname.endsWith('/ack')){operationalAck.push(JSON.parse(init.body).eventId);return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      assert.equal(target.searchParams.get('access_token'),'firebase-oauth-token');
      if(target.pathname==='/soppulse_v11/employees/EMP001.json'&&!init.method)return new Response(JSON.stringify(profileRecord),{status:200,headers:{etag:'"profile-v1"'}});
      if(target.pathname==='/soppulse_v11/employees/EMP001.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'"profile-v1"','employee profile updates must use Firebase ETag compare-and-set');
        profileRecord=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/soppulse_v11/appeals/2026-12-13.json'&&!init.method)return new Response(JSON.stringify(projectedAppeals),{status:200,headers:{etag:'"appeal-v1"'}});
      if(target.pathname==='/soppulse_v11/appeals/2026-12-13.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'"appeal-v1"','legacy appeal decisions must use Firebase ETag compare-and-set');
        projectedAppeals=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/soppulse_v11/meta.json'&&!init.method)return new Response(JSON.stringify(projectedMeta),{status:200,headers:{etag:'"meta-v1"'}});
      if(target.pathname==='/soppulse_v11/meta.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'"meta-v1"','store metadata must use Firebase ETag compare-and-set');
        projectedMeta=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/soppulse_v11/logs/2026-12-13.json'&&!init.method)return new Response(JSON.stringify(projectedLogs),{status:200,headers:{etag:'"log-v1"'}});
      if(target.pathname==='/soppulse_v11/logs/2026-12-13.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'"log-v1"','log append must use Firebase ETag compare-and-set');
        projectedLogs=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/soppulse_pending_v11/EMP003.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-123456',empId:'EMP003',name:'Test User',division:'Kasir',ts:7000}),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP009.json'&&!init.method)return new Response(JSON.stringify({id:'EMP009',name:'Deleted User',division:'Kasir',baseScore:80,finalScore:75,ledgerBalance:120,ledgerDailyScore:15,ledgerVersion:9,score:99,points:88,totalScore:77,attendancePoints:12,latePoints:-3,attendanceStatus:'present',checkIn:'08:00',scoreDate:'2026-12-13',pointlog:[{points:5}],history:[{score:9}],scoreHistory:[{score:10}],assessmentHistory:[{score:11}],attendanceHistory:[{date:'2026-12-13'}],dailySnapshots:{'2026-12-13':{netScore:15,countedDay:true}},checks:{individualAudit:{grooming:-5},individualAuditHistory:[{id:'AUD-1'}],quizSessions:[{id:'QUIZ-1'}],areaFindings:[{id:'AREA-1'}],areaImprovements:[{id:'FIX-1'}],quizPassCount:3,quizFailCount:2,dirtyCount:4}}),{status:200});
      if(target.pathname==='/soppulse_members_v11.json'&&!init.method)return new Response(JSON.stringify({'employee-user-009':{status:'approved',empId:'EMP009',ts:5000},'employee-user-001':{status:'approved',empId:'EMP001',ts:5000},'employee-user-010':{status:'disabled',empId:'EMP010',disabledReason:'profile_removed'}}),{status:200});
      if(target.pathname==='/soppulse_pending_v11/EMP009.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-other',empId:'EMP009',name:'Unrelated pending signup'}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP009.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-009',empId:'EMP009',status:'approved'}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP001.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-001',empId:'EMP001',status:'approved'}),{status:200});
      if(target.pathname==='/soppulse_disabled_employees_v1/EMP009.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname==='/soppulse_disabled_employees_v1/EMP010.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-010',employee:{id:'EMP010',name:'Restored User',division:'Kasir',ledgerBalance:0},reason:'profile_removed'}),{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-010.json'&&!init.method)return new Response(JSON.stringify({status:'disabled',empId:'EMP010',disabledReason:'profile_removed'}),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP010.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP010.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-010',empId:'EMP010',status:'approved'}),{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-123456.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP003.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname.startsWith('/soppulse_notifications_v1/')&&init.method==='PUT'){accountNotifications.push(JSON.parse(init.body));return new Response('null',{status:200});}
      if(target.pathname==='/soppulse_employee_id_claims/EMP003.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'null_etag','employee ID claim must be created conditionally');
        signupClaim=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/soppulse_v11/employees/EMP003.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname.includes('/operationalMutationLog/')&&init.method==='PUT')return new Response('null',{status:200});
      if(target.pathname.endsWith('/meta/rules/pts.json')&&init.method==='PUT'){projectedRules=JSON.parse(init.body);return new Response('null',{status:200});}
      if(target.pathname==='/.json'&&init.method==='PATCH'){const patch=JSON.parse(init.body);if(patch['soppulse_members_v11/employee-user-009'])employeeDeactivationUpdates=patch;else if(patch['soppulse_v11/employees/EMP010'])restoreUpdates=patch;else if(patch['soppulse_members_v11/employee-user-123456'])signupUpdates=patch;else if(patch['soppulse_v11/employees/EMP001/checks/quizSessions'])assessmentUpdates=patch;else requestDecisionUpdates=patch;return new Response('null',{status:200});}
    }
    throw new Error('Unexpected operational projection fetch: '+url);
  };
  const operationalResult=await runOperationalProjection(env);
  assert.equal(operationalResult.processed,10,JSON.stringify(operationalResult.failures));
  assert.equal(operationalResult.acknowledged,10);
  assert.deepEqual(operationalAck,[rulesEvent.eventId,deleteEvent.eventId,restoreEvent.eventId,requestDecisionEvent.eventId,signupEvent.eventId,assessmentEvent.eventId,operationalLogEvent.eventId,storeMetaEvent.eventId,legacyAppealEvent.eventId,profileEvent.eventId],'mutations are acknowledged only after Firebase projection succeeds');
  assert.equal(profileRecord.name,'Ayu Updated');
  assert.equal(profileRecord.division,'Display Baru');
  assert.equal(profileRecord.profileRevision,1);
  assert.equal(profileRecord.ledgerBalance,42,'profile edits must preserve Ledger balance');
  assert.equal(profileRecord.ledgerVersion,7,'profile edits must preserve Ledger version');
  assert.ok(accountNotifications.some(row=>row.uid==='employee-user-009'&&row.title==='Akun dinonaktifkan'&&row.sourceId===deleteEvent.eventId),'employee deactivation must create a notice in the exact disabled account inbox');
  assert.ok(accountNotifications.some(row=>row.uid==='employee-user-001'&&row.title==='Profil diperbarui'&&row.sourceId===profileEvent.eventId),'profile changes must notify the uniquely verified employee membership');
  assert.ok(accountNotifications.some(row=>row.uid==='employee-user-010'&&row.title==='Akun dipulihkan'&&row.sourceId===restoreEvent.eventId),'account restoration must notify the exact restored employee inbox');
  assert.equal(restoreUpdates['soppulse_members_v11/employee-user-010'].status,'approved');
  assert.equal(restoreUpdates['soppulse_disabled_employees_v1/EMP010'],null);
  assert.equal(restoreUpdates['soppulse_v11/employees/EMP010'].ledgerBalance,0,'restored account notification must not revive old scores');
  assert.deepEqual(profileRecord.checks.areaFindings,[{id:'FINDING-1'}],'profile edits must preserve audit history and area findings');
  assert.equal(profileRecord.dailySnapshots['2026-12-13'].netScore,12,'profile edits must preserve daily score snapshots');
  assert.deepEqual(projectedRules,rulesEvent.payload.pts,'only the validated point-rules payload is written to its fixed RTDB path');
  assert.equal(employeeDeactivationUpdates['soppulse_v11/employees/EMP009'],null,'employee profile removal must be atomic with membership deactivation');
  assert.equal(employeeDeactivationUpdates['soppulse_disabled_employees_v1/EMP009'].uid,'employee-user-009','recovery archive must remain bound to the disabled membership UID');
  const archivedEmployee=employeeDeactivationUpdates['soppulse_disabled_employees_v1/EMP009'].employee;
  for(const key of ['baseScore','finalScore','liveScore','closingScore','manualAdj','ledgerBalance','ledgerDailyScore','ledgerVersion'])assert.equal(archivedEmployee[key],0,'recovery archive must reset '+key);
  for(const key of ['score','points','totalScore','attendancePoints','latePoints','pointlog','history','scoreHistory','assessmentHistory','attendanceHistory','checkOut','shift','lateWaivedOn'])assert.equal(Object.hasOwn(archivedEmployee,key),false,'recovery archive must remove retired score/history field '+key);
  assert.equal(archivedEmployee.attendanceStatus,'off','restoration must not revive prior attendance state');
  assert.equal(archivedEmployee.checkIn,'','restoration must not revive prior check-in');
  assert.equal(archivedEmployee.scoreDate,'','restoration must not revive prior score date');
  assert.equal(archivedEmployee.dailySnapshots['2026-12-13'].netScore,0,'all retained daily snapshots must have zero net score');
  assert.deepEqual(archivedEmployee.checks.individualAuditHistory,[],'assessment history must be cleared');
  assert.deepEqual(archivedEmployee.checks.quizSessions,[],'quiz sessions must be cleared');
  assert.deepEqual(archivedEmployee.checks.areaFindings,[],'legacy area findings must not be restored');
  assert.deepEqual(archivedEmployee.checks.areaImprovements,[],'legacy area improvements must not be restored');
  assert.equal(archivedEmployee.checks.quizPassCount,0);
  assert.equal(archivedEmployee.checks.quizFailCount,0);
  assert.equal(archivedEmployee.checks.dirtyCount,0);
  assert.equal(archivedEmployee.id,'EMP009','recovery archive must preserve the employee profile identity');
  assert.equal(employeeDeactivationUpdates['soppulse_members_v11/employee-user-009'].status,'disabled','deactivation must disable the exact approved membership');
  assert.equal(employeeDeactivationUpdates['soppulse_pending_v11/EMP009'],undefined,'an unrelated pending signup must not be removed while deactivating a different account');
  assert.equal(employeeDeactivationUpdates['soppulse_members_v11/employee-user-009'].status,'disabled','employee membership must be disabled when profile is removed');
  assert.equal(employeeDeactivationUpdates['soppulse_members_v11/employee-user-009'].empId,'EMP009','membership must retain the employee ID binding');
  assert.equal(employeeDeactivationUpdates['soppulse_pending_v11/EMP009'],undefined,'profile removal must not delete a pending signup owned by another UID');
  assert.equal(requestDecisionUpdates['soppulse_employee_requests_v11/employee-user-123456/APP0001'].status,'approved');
  assert.equal(requestDecisionUpdates['soppulse_notifications_v1/employee-user-123456/NOTIF-000000000001'].read,false,'request decision and employee notification must project atomically');
  assert.equal(signupUpdates['soppulse_members_v11/employee-user-123456'].status,'rejected');
  assert.deepEqual(signupClaim,{uid:'employee-user-123456',empId:'EMP003',status:'rejected',createdAt:8000},'rejected signup must reserve the employee ID for the reviewed UID and prevent re-registration with another UID');
  assert.equal(signupUpdates['soppulse_pending_v11/EMP003'],null,'signup rejection must atomically update membership and remove pending registration');
  assert.equal(signupUpdates['soppulse_members_v11/employee-user-123456'].empId,'EMP003','signup approval must bind membership to the exact pending employee ID');
  assert.equal(assessmentUpdates['soppulse_v11/employees/EMP001/checks/quizSessions'][0].ledgerStatus,'pending');
  assert.equal(assessmentUpdates['soppulse_v11/employees/EMP001/checks/quizLocked'],true);
  assert.equal(assessmentUpdates['soppulse_v11/employees/EMP001/checks/quizQuestion'],'SOP greeting');
  assert.equal(projectedLogs[0].id,'LOG-entry-00000001','operational logs append to the existing daily array using ETag protection');
  assert.equal(projectedMeta.isClosed,true,'store close state must project through the lease-fenced metadata command');
  assert.equal(projectedMeta.date,'2026-12-13','metadata projection must preserve the active WIB date');
  assert.deepEqual(projectedMeta.scoreReset,{version:1,status:'completed'},'metadata projection must preserve reset markers');
  assert.equal(projectedAppeals[0].status,'approved','legacy appeal decision must update only the matching pending request');
  assert.equal(projectedAppeals[0].reviewedBy,'SPV');

  coordinatorCalls=[];
  let failLedgerRead=false;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      const body=JSON.parse(init.body||'{}');
      if(target.pathname.endsWith('/lock/acquire')){coordinatorCalls.push('acquire');return new Response(JSON.stringify({ok:true}),{status:200});}
      if(target.pathname==='/internal/ledger/outbox/read'){coordinatorCalls.push('ledger-read');return failLedgerRead?new Response(JSON.stringify({ok:false,error:'simulated Ledger outbox outage'}),{status:503}):new Response(JSON.stringify({ok:true,items:[],hasMore:false,nextCursor:null}),{status:200});}
      if(target.pathname==='/internal/operations/outbox/read'){coordinatorCalls.push('operations-read');return new Response(JSON.stringify({ok:true,items:[],hasMore:false,nextCursor:null}),{status:200});}
      if(target.pathname.endsWith('/lock/release')){coordinatorCalls.push('release');return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    throw new Error('Unexpected coordinator test fetch: '+url);
  };
  const scheduledResult=await runScheduledProjection(env);
  assert.equal(scheduledResult.lockReleased,true,'scheduled projector releases coordinator after both queues finish');
  assert.deepEqual(coordinatorCalls,['acquire','ledger-read','operations-read','release'],'one coordinator lock serializes both scheduled projectors');
  failLedgerRead=true;coordinatorCalls=[];
  const isolatedFailure=await runScheduledProjection(env);
  assert.equal(isolatedFailure.status,'processed_with_errors');
  assert.equal(isolatedFailure.lockReleased,true,'coordinator must release even when one projection queue fails');
  assert.equal(isolatedFailure.errors[0].projector,'ledger');
  assert.deepEqual(coordinatorCalls,['acquire','ledger-read','operations-read','release'],'operational queue still runs and lock releases after Ledger outbox outage');


  // A rejected signup replay is not complete if an employee profile exists.
  // Do not acknowledge the event: surface the inconsistency for Admin repair.
  const rejectedConflictEvent={eventId:'signup-rejected-conflict-0001',command:'approve_signup',actorUid:'admin-user-12345678',payload:{employeeId:'EMP014',employeeUid:'employee-user-123456',status:'rejected'},createdAt:15000,sessionId:'session-id-placeholder',generation:5};
  let rejectedConflictAck=0,rejectedConflictFailure=0;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      if(target.pathname==='/internal/operations/outbox/read')return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:rejectedConflictEvent.eventId,status:'pending'},event:rejectedConflictEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname==='/internal/operations/outbox/ack'){rejectedConflictAck++;return new Response(JSON.stringify({ok:true}),{status:200});}
      if(target.pathname==='/internal/operations/outbox/fail'){rejectedConflictFailure++;return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      if(target.pathname==='/soppulse_v11/operationalMutationLog/signup-rejected-conflict-0001.json'&&init.method==='PUT')return new Response('null',{status:200});
      if(target.pathname==='/soppulse_pending_v11/EMP014.json')return new Response('null',{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-123456.json')return new Response(JSON.stringify({status:'rejected',empId:'EMP014'}),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP014.json')return new Response(JSON.stringify({id:'EMP014',name:'Conflict User',division:'Kasir'}),{status:200});
      if(target.pathname==='/soppulse_members_v11.json')return new Response(JSON.stringify({'employee-user-123456':{status:'rejected',empId:'EMP014'}}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP014.json')return new Response(JSON.stringify({uid:'employee-user-123456',empId:'EMP014',status:'rejected'}),{status:200});
    }
    throw new Error('Unexpected rejected-signup replay test fetch: '+url);
  };
  const rejectedConflictResult=await runOperationalProjection(env);
  assert.equal(rejectedConflictResult.status,'processed_with_errors','rejected signup with an employee profile must be treated as inconsistent');
  assert.equal(rejectedConflictResult.processed,0);
  assert.equal(rejectedConflictResult.failed,1);
  assert.equal(rejectedConflictResult.acknowledged,0,'inconsistent rejected signup must remain unacknowledged');
  assert.equal(rejectedConflictAck,0,'inconsistent rejected signup must not be acknowledged');
  assert.equal(rejectedConflictFailure,1,'inconsistent rejected signup must be recorded for retry and Admin diagnostics');


  // Replaying an already-applied approval must remain idempotent after an Admin profile edit.
  const approvedReplayEvent={eventId:'signup-approved-replay-0001',command:'approve_signup',actorUid:'admin-user-12345678',payload:{employeeId:'EMP015',employeeUid:'employee-user-654321',status:'approved',employee:{id:'EMP015',name:'Original Name',division:'Kasir'}},createdAt:16000,sessionId:'session-id-placeholder',generation:6};
  let approvedReplayAck=0,approvedReplayFailure=0,approvedReplayWrites=0,approvedReplayNotice=null;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      if(target.pathname==='/internal/operations/outbox/read')return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:approvedReplayEvent.eventId,status:'pending'},event:approvedReplayEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname==='/internal/operations/outbox/ack'){approvedReplayAck++;return new Response(JSON.stringify({ok:true}),{status:200});}
      if(target.pathname==='/internal/operations/outbox/fail'){approvedReplayFailure++;return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      if(target.pathname==='/soppulse_v11/operationalMutationLog/signup-approved-replay-0001.json'&&init.method==='PUT')return new Response('null',{status:200});
      if(target.pathname==='/soppulse_pending_v11/EMP015.json')return new Response('null',{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-654321.json')return new Response(JSON.stringify({status:'approved',empId:'EMP015',ts:16000}),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP015.json')return new Response(JSON.stringify({id:'EMP015',name:'Admin Edited Name',division:'Display'}),{status:200});
      if(target.pathname==='/soppulse_members_v11.json')return new Response(JSON.stringify({'employee-user-654321':{status:'approved',empId:'EMP015',ts:16000}}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP015.json')return new Response(JSON.stringify({uid:'employee-user-654321',empId:'EMP015',status:'approved',createdAt:16000}),{status:200});
      if(target.pathname.startsWith('/soppulse_notifications_v1/')&&init.method==='PUT'){approvedReplayWrites++;approvedReplayNotice={...JSON.parse(init.body),read:true};return new Response('null',{status:412});}
      if(target.pathname.startsWith('/soppulse_notifications_v1/')&&!init.method)return new Response(JSON.stringify(approvedReplayNotice),{status:200});
      if(init.method==='PATCH')approvedReplayWrites++;
    }
    throw new Error('Unexpected approved-signup replay test fetch: '+url);
  };
  const approvedReplayResult=await runOperationalProjection(env);
  assert.equal(approvedReplayResult.status,'processed','an already-applied approval must remain successful after profile edits');
  assert.equal(approvedReplayResult.processed,1);
  assert.equal(approvedReplayResult.acknowledged,1);
  assert.equal(approvedReplayAck,1,'completed approval replay must be acknowledged');
  assert.equal(approvedReplayFailure,0,'profile edits must not turn a completed approval into a projection failure');
  assert.equal(approvedReplayWrites,1,'approval replay must ensure its deterministic notification exists without rewriting the newer employee profile');
  assert.equal(approvedReplayNotice.read,true,'replayed signup decision must preserve an employee notification already marked as read');

  // A fresh Admin approval must atomically publish the approved membership and employee profile.
  const freshApprovalEvent={eventId:'signup-approved-live-0001',command:'approve_signup',actorUid:'admin-user-12345678',payload:{employeeId:'EMP016',employeeUid:'employee-user-abcdef',status:'approved',employee:{id:'EMP016',name:'Fresh Employee',division:'Kasir',ledgerBalance:0,ledgerVersion:0}},createdAt:17000,sessionId:'session-id-placeholder',generation:7};
  let freshApprovalAck=0,freshApprovalFailure=0,freshApprovalClaim=null,freshApprovalPatch=null,freshApprovalNotice=null;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      if(target.pathname==='/internal/operations/outbox/read')return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:freshApprovalEvent.eventId,status:'pending'},event:freshApprovalEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname==='/internal/operations/outbox/ack'){freshApprovalAck++;return new Response(JSON.stringify({ok:true}),{status:200});}
      if(target.pathname==='/internal/operations/outbox/fail'){freshApprovalFailure++;return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      if(target.pathname==='/soppulse_v11/operationalMutationLog/signup-approved-live-0001.json'&&init.method==='PUT')return new Response('null',{status:200});
      if(target.pathname==='/soppulse_pending_v11/EMP016.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-abcdef',empId:'EMP016',name:'Fresh Employee',division:'Kasir',ts:16000}),{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-abcdef.json'&&!init.method)return new Response(JSON.stringify({status:'pending',empId:'EMP016',ts:16000}),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP016.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname==='/soppulse_members_v11.json'&&!init.method)return new Response(JSON.stringify({'employee-user-abcdef':{status:'pending',empId:'EMP016',ts:16000}}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP016.json'&&!init.method)return new Response('null',{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP016.json'&&init.method==='PUT'){
        assert.equal(init.headers['if-match'],'null_etag','fresh approval must reserve an unused Employee ID claim');
        freshApprovalClaim=JSON.parse(init.body);return new Response('null',{status:200});
      }
      if(target.pathname==='/.json'&&init.method==='PATCH'){freshApprovalPatch=JSON.parse(init.body);return new Response('null',{status:200});}
      if(target.pathname.startsWith('/soppulse_notifications_v1/')&&init.method==='PUT'){freshApprovalNotice=JSON.parse(init.body);return new Response('null',{status:200});}
    }
    throw new Error('Unexpected fresh approval test fetch: '+url);
  };
  const freshApprovalResult=await runOperationalProjection(env);
  assert.equal(freshApprovalResult.status,'processed','fresh Admin approval must project successfully');
  assert.equal(freshApprovalResult.processed,1);
  assert.equal(freshApprovalResult.acknowledged,1);
  assert.equal(freshApprovalAck,1,'successful approval must be acknowledged only after Firebase projection');
  assert.equal(freshApprovalFailure,0,'valid pending membership must not be reported as a projection failure');
  assert.deepEqual(freshApprovalClaim,{uid:'employee-user-abcdef',empId:'EMP016',status:'approved',createdAt:17000});
  assert.equal(freshApprovalPatch['soppulse_members_v11/employee-user-abcdef'].status,'approved');
  assert.equal(freshApprovalPatch['soppulse_pending_v11/EMP016'],null);
  assert.equal(freshApprovalPatch['soppulse_v11/employees/EMP016'].name,'Fresh Employee','approved employee profile must be published from the trusted projection');
  assert.equal(freshApprovalNotice.uid,'employee-user-abcdef');
  assert.equal(freshApprovalNotice.title,'Pendaftaran disetujui');
  assert.equal(freshApprovalNotice.sourceId,freshApprovalEvent.eventId);
  assert.equal(freshApprovalNotice.target,'inbox');

  // Approval recovery: Employee ID reservation succeeds, the atomic membership/profile
  // publish fails once, and the scheduled replay completes without reserving the ID twice.
  const retryApprovalEvent={eventId:'signup-approved-retry-0001',command:'approve_signup',actorUid:'admin-user-12345678',payload:{employeeId:'EMP017',employeeUid:'employee-user-retry1',status:'approved',employee:{id:'EMP017',name:'Retry Employee',division:'Kasir',ledgerBalance:0,ledgerVersion:0}},createdAt:18000,sessionId:'session-id-placeholder',generation:8};
  let retryApprovalClaim={uid:'',empId:'',status:'',createdAt:0},retryApprovalPending={uid:'employee-user-retry1',empId:'EMP017',name:'Retry Employee',division:'Kasir',ts:17000},retryApprovalMember={status:'pending',empId:'EMP017',ts:17000},retryApprovalProfile=null;
  let retryClaimWrites=0,retryAtomicWrites=0,retryAcks=0,retryFailures=0,retryAuditWrites=0;
  globalThis.fetch=async(url,init={})=>{
    const target=new URL(String(url));
    if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
    if(target.hostname==='worker.example'){
      if(target.pathname==='/internal/operations/outbox/read')return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:retryApprovalEvent.eventId,status:'pending'},event:retryApprovalEvent}],hasMore:false,nextCursor:null}),{status:200});
      if(target.pathname==='/internal/operations/outbox/ack'){retryAcks++;return new Response(JSON.stringify({ok:true}),{status:200});}
      if(target.pathname==='/internal/operations/outbox/fail'){retryFailures++;return new Response(JSON.stringify({ok:true}),{status:200});}
    }
    if(target.hostname.endsWith('firebaseio.com')){
      if(target.pathname==='/soppulse_v11/operationalMutationLog/signup-approved-retry-0001.json'&&init.method==='PUT'){
        retryAuditWrites++;
        if(retryAuditWrites===1)return new Response('null',{status:200});
        return new Response('null',{status:412});
      }
      if(target.pathname==='/soppulse_v11/operationalMutationLog/signup-approved-retry-0001.json'&&!init.method)return new Response(JSON.stringify(retryApprovalEvent),{status:200});
      if(target.pathname==='/soppulse_pending_v11/EMP017.json'&&!init.method)return new Response(JSON.stringify(retryApprovalPending),{status:200});
      if(target.pathname==='/soppulse_members_v11/employee-user-retry1.json'&&!init.method)return new Response(JSON.stringify(retryApprovalMember),{status:200});
      if(target.pathname==='/soppulse_v11/employees/EMP017.json'&&!init.method)return new Response(JSON.stringify(retryApprovalProfile),{status:200});
      if(target.pathname==='/soppulse_members_v11.json'&&!init.method)return new Response(JSON.stringify({'employee-user-retry1':retryApprovalMember}),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP017.json'&&!init.method)return new Response(JSON.stringify(retryApprovalClaim.uid?retryApprovalClaim:null),{status:200});
      if(target.pathname==='/soppulse_employee_id_claims/EMP017.json'&&init.method==='PUT'){
        retryClaimWrites++;
        assert.equal(init.headers['if-match'],'null_etag');
        retryApprovalClaim=JSON.parse(init.body);
        return new Response('null',{status:200});
      }
      if(target.pathname.startsWith('/soppulse_notifications_v1/')&&init.method==='PUT')return new Response('null',{status:200});
      if(target.pathname==='/.json'&&init.method==='PATCH'){
        retryAtomicWrites++;
        if(retryAtomicWrites===1)return new Response(JSON.stringify({error:'simulated transient Firebase outage'}),{status:503});
        const patch=JSON.parse(init.body);
        retryApprovalMember=patch['soppulse_members_v11/employee-user-retry1'];
        retryApprovalPending=patch['soppulse_pending_v11/EMP017'];
        retryApprovalProfile=patch['soppulse_v11/employees/EMP017'];
        return new Response('null',{status:200});
      }
    }
    throw new Error('Unexpected approval retry recovery fetch: '+url);
  };
  const retryFirst=await runOperationalProjection(env);
  assert.equal(retryFirst.failed,1,'transient failure after claim reservation must remain retryable');
  assert.equal(retryFirst.acknowledged,0,'approval must not be acknowledged before the profile and membership publish succeeds');
  assert.equal(retryAcks,0);
  assert.equal(retryFailures,1,'first projection failure must be recorded for scheduled retry');
  assert.equal(retryClaimWrites,1,'the first attempt reserves the Employee ID exactly once');
  assert.equal(retryAtomicWrites,1);
  assert.equal(retryApprovalClaim.status,'approved','claim reservation survives the interrupted projection');
  const retrySecond=await runOperationalProjection(env);
  assert.equal(retrySecond.status,'processed','scheduled replay must complete the partially applied approval');
  assert.equal(retrySecond.acknowledged,1);
  assert.equal(retryAcks,1,'event is acknowledged after the recovery publish succeeds');
  assert.equal(retryClaimWrites,1,'replay must reuse the existing matching claim rather than reserve again');
  assert.equal(retryAtomicWrites,2,'replay must retry the atomic profile and membership publish');
  assert.equal(retryApprovalMember.status,'approved');
  assert.equal(retryApprovalPending,null);
  assert.equal(retryApprovalProfile.name,'Retry Employee');


  // Employee projection must fail closed when the same version carries a different balance.
  {
    const original=globalThis.fetch;
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    globalThis.fetch=async(url,init={})=>{
      assert.ok(String(url).includes('/soppulse_v11/employees/EMP777.json'));
      if(!init.method)return new Response(JSON.stringify({id:'EMP777',ledgerVersion:3,ledgerBalance:20,ledgerScoreDate:today,ledgerDailyScore:4}),{status:200,headers:{etag:'"employee-etag-3"'}});
      throw new Error('A same-version collision must not write Firebase');
    };
    try{
      await assert.rejects(()=>projectEmployeeBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',{
        eventId:'employee-collision-00001',employeeId:'EMP777',type:'pop_quiz_session',scoreDate:today,
        dailyBalanceAfter:4,balanceAfter:19,ledgerVersion:3
      }),/lifetime balance differs/);
      await assert.rejects(()=>projectEmployeeBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',{
        eventId:'employee-collision-00002',employeeId:'EMP777',type:'pop_quiz_session',scoreDate:today,
        dailyBalanceAfter:5,balanceAfter:20,ledgerVersion:3
      }),/daily balance differs/);
    }finally{globalThis.fetch=original;}
  }

  // Brand monthly rollups: positive/negative events, month boundary and replay idempotency.
  {
    const original=globalThis.fetch;
    let stored={teamId:'team-fashion',ledgerBalance:10,ledgerVersion:1,dailyBalances:{'2026-12-01':10},monthlyBalances:{'2026-12':10},recentEvents:[]};
    let writes=0;
    globalThis.fetch=async(url,init={})=>{
      const target=new URL(String(url));
      assert.ok(target.pathname.endsWith('/soppulse_v11/teamLedgerProjection/team-fashion.json'));
      if(!init.method)return new Response(JSON.stringify(stored),{status:200,headers:{etag:'"team-etag-'+stored.ledgerVersion}});
      assert.equal(init.method,'PUT');
      assert.equal(init.headers['if-match'],'"team-etag-'+stored.ledgerVersion);
      stored=JSON.parse(init.body);writes++;
      return new Response('null',{status:200});
    };
    try{
      const event=(eventId,day,delta,version,balance,daily)=>({eventId,employeeId:'EMP001',type:delta<0?'audit_area':'area_improvement',delta,scoreDate:day,createdAt:Date.parse(day+'T12:00:00Z'),teamId:'team-fashion',teamLedgerVersion:version,teamBalanceAfter:balance,teamDailyBalanceAfter:daily,brand:'Fashion',division:'Retail',attributionScope:'brand',severity:delta<0?'ringan':''});
      let result=await projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-dec-000002','2026-12-02',-4,2,6,6));
      assert.equal(result.status,'updated');
      assert.equal(stored.monthlyBalances['2026-12'],6,'negative area audit must reduce the current month');
      result=await projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7));
      assert.equal(result.status,'updated');
      assert.equal(stored.monthlyBalances['2026-12'],6,'month boundary must preserve the previous month');
      assert.equal(stored.monthlyBalances['2027-01'],7,'positive improvement must start a new monthly total');
      const beforeReplay=writes;
      result=await projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7));
      assert.equal(result.status,'already-current');
      assert.equal(stored.monthlyBalances['2027-01'],7,'replayed event must not be counted twice');
      assert.equal(writes,beforeReplay,'replay must not write a second time');
      stored={...stored,ledgerBalance:12};
      await assert.rejects(()=>projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7)),/version collision/,'same team version with a different lifetime balance must fail closed');
      stored={...stored,ledgerBalance:13,dailyBalances:{...stored.dailyBalances,'2027-01-01':8}};
      await assert.rejects(()=>projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7)),/version collision/,'same team version with a different daily balance must fail closed');
      stored={...stored,ledgerBalance:13,dailyBalances:{...stored.dailyBalances,'2027-01-01':7},monthlyBalances:{'2027-01':'corrupt'}};
      await assert.rejects(()=>projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7)),/monthly balance entry is invalid/,'same-version replay must not hide a malformed monthly rollup');
      stored={...stored,monthlyBalances:{'2027-01':7},dailyBalances:[]};
      await assert.rejects(()=>projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7)),/daily balance map is invalid/,'same-version replay must not hide a malformed daily rollup');
      stored={...stored,dailyBalances:{'2027-01-01':7},recentEvents:{}};
      await assert.rejects(()=>projectTeamBalance('https://soppulse-beta-12345-default-rtdb.firebaseio.com','firebase-oauth-token',event('team-event-jan-000003','2027-01-01',7,3,13,7)),/recent event history is invalid/,'projection must not silently erase malformed history');
      await assert.rejects(()=>projectTeamBalance('https://x.firebaseio.com','firebase-oauth-token',{...event('team-event-jan-000004','2027-01-02',1,4,14,8),scoreDate:'2027-13-02'}),/payload is invalid/);
      await assert.rejects(()=>projectTeamBalance('https://x.firebaseio.com','firebase-oauth-token',{...event('team-event-jan-000004','2027-01-02',1,4,14,8),attributionScope:'individual'}),/payload is invalid/);
      await assert.rejects(()=>projectTeamBalance('https://x.firebaseio.com','firebase-oauth-token',{...event('team-event-jan-000004','2027-01-02',1,4,14,8),type:'pop_quiz_session'}),/payload is invalid/);
      await assert.rejects(()=>projectTeamBalance('https://x.firebaseio.com','firebase-oauth-token',{...event('team-event-jan-000004','2027-01-02',-1,4,12,6),type:'area_improvement'}),/payload is invalid/);
      await assert.rejects(()=>projectTeamBalance('https://x.firebaseio.com','firebase-oauth-token',{...event('team-event-jan-000004','2027-01-02',-1,4,12,6),severity:'unknown'}),/payload is invalid/);
    }finally{globalThis.fetch=original;}
  }


  // End-to-end approved signup projection: pending registration -> reserved ID ->
  // approved membership + employee profile -> outbox acknowledgement.
  {
    const approvalEvent={eventId:'signup-approved-e2e-0001',command:'approve_signup',actorUid:'admin-user-12345678',
      payload:{employeeId:'EMP021',employeeUid:'employee-user-021',status:'approved',
        employee:{id:'EMP021',name:'Nadia Test',division:'Fashion',attendanceStatus:'off',checks:{},history:[]}},
      createdAt:19000,sessionId:'session-id-placeholder',generation:4};
    const approvalAcks=[],writes=[];
    const approvalEnv={...env};
    const restoreFetch=globalThis.fetch;
    globalThis.fetch=async(url,init={})=>{
      const target=new URL(String(url));
      if(target.hostname==='oauth2.googleapis.com')return new Response(JSON.stringify({access_token:'firebase-oauth-token'}),{status:200});
      if(target.hostname==='worker.example'){
        assert.equal(init.headers['x-ledger-projector-token'],'projector-secret');
        if(target.pathname.endsWith('/read'))return new Response(JSON.stringify({ok:true,items:[{outbox:{eventId:approvalEvent.eventId,status:'pending'},event:approvalEvent}],hasMore:false,nextCursor:null}),{status:200});
        if(target.pathname.endsWith('/ack')){approvalAcks.push(JSON.parse(init.body).eventId);return new Response(JSON.stringify({ok:true}),{status:200});}
      }
      if(target.hostname.endsWith('firebaseio.com')){
        assert.equal(target.searchParams.get('access_token'),'firebase-oauth-token');
        if(target.pathname.includes('/operationalMutationLog/')&&init.method==='PUT')return new Response('null',{status:200});
        if(target.pathname==='/soppulse_pending_v11/EMP021.json'&&!init.method)return new Response(JSON.stringify({uid:'employee-user-021',empId:'EMP021',name:'Nadia Test',division:'Fashion'}),{status:200});
        if(target.pathname==='/soppulse_members_v11/employee-user-021.json'&&!init.method)return new Response(JSON.stringify({status:'pending',empId:'EMP021'}),{status:200});
        if(target.pathname==='/soppulse_v11/employees/EMP021.json'&&!init.method)return new Response('null',{status:200});
        if(target.pathname==='/soppulse_members_v11.json'&&!init.method)return new Response(JSON.stringify({'employee-user-021':{status:'pending',empId:'EMP021'}}),{status:200});
        if(target.pathname==='/soppulse_employee_id_claims/EMP021.json'&&!init.method)return new Response('null',{status:200});
        if(target.pathname==='/soppulse_employee_id_claims/EMP021.json'&&init.method==='PUT'){
          assert.equal(init.headers['if-match'],'null_etag','approved signup must reserve the employee ID before publishing membership');
          writes.push({kind:'claim',value:JSON.parse(init.body)});
          return new Response('null',{status:200});
        }
        if(target.pathname.startsWith('/soppulse_notifications_v1/')&&init.method==='PUT'){writes.push({kind:'notification',value:JSON.parse(init.body)});return new Response('null',{status:200});}
        if(target.pathname==='/.json'&&init.method==='PATCH'){
          const patch=JSON.parse(init.body);writes.push({kind:'patch',value:patch});
          return new Response('null',{status:200});
        }
      }
      throw new Error('Unexpected approved signup E2E request: '+url);
    };
    try{
      const result=await runOperationalProjection(approvalEnv);
      assert.equal(result.processed,1,JSON.stringify(result.failures));
      assert.equal(result.acknowledged,1);
      assert.deepEqual(approvalAcks,[approvalEvent.eventId],'approval outbox item must be acknowledged after Firebase projection succeeds');
      assert.deepEqual(writes[0],{kind:'claim',value:{uid:'employee-user-021',empId:'EMP021',status:'approved',createdAt:19000}});
      assert.equal(writes[1].kind,'patch');
      assert.deepEqual(writes[1].value['soppulse_members_v11/employee-user-021'],{status:'approved',empId:'EMP021',ts:19000});
      assert.equal(writes[1].value['soppulse_pending_v11/EMP021'],null);
      assert.deepEqual(writes[1].value['soppulse_v11/employees/EMP021'],approvalEvent.payload.employee);
      const signupNoticeWrite=writes.find(row=>row.kind==='notification');
      assert.ok(signupNoticeWrite,'successful signup approval must write an employee notification');
    }finally{globalThis.fetch=restoreFetch;}
  }

  console.log('Ledger projector tests passed: Firebase event idempotency, duplicate replay, failed-ack recovery, concurrent projector CAS and fail-closed collision isolation.');
}finally{globalThis.fetch=originalFetch;}
