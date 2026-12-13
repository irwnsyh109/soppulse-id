import assert from 'node:assert/strict';
import { OperationalStore } from '../workers/operational-store.mjs';
class MemoryStorage {
  data=new Map();lock=Promise.resolve();
  async get(k){return structuredClone(this.data.get(k));}
  async list({prefix='',startAfter='',limit=100}={}){return new Map([...this.data.entries()].filter(([k])=>k.startsWith(prefix)&&(!startAfter||k>startAfter)).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit).map(([k,v])=>[k,structuredClone(v)]));}
  async transaction(fn){let release;const prior=this.lock;this.lock=new Promise(r=>release=r);await prior;const snapshot=new Map(this.data);
    const tx={get:async k=>structuredClone(snapshot.get(k)),put:async(k,v)=>snapshot.set(k,structuredClone(v)),delete:async k=>snapshot.delete(k),list:async({prefix='',startAfter='',limit=100}={})=>new Map([...snapshot.entries()].filter(([k])=>k.startsWith(prefix)&&(!startAfter||k>startAfter)).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit).map(([k,v])=>[k,structuredClone(v)]))};
    try{const value=await fn(tx);this.data=snapshot;return value;}finally{release();}}
}
const storage=new MemoryStorage(),object=new OperationalStore({storage},{});
const call=async payload=>{const res=await object.fetch(new Request('https://operational-store.internal/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}));return {status:res.status,body:await res.json()};};
const uidA='spv-user-12345678',uidB='spv-user-87654321';
const scoreDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
for(let i=0;i<1001;i++)storage.data.set('operation:outbox:archived-'+String(i).padStart(4,'0'),{eventId:'archived-operation-'+i,status:'acknowledged',createdAt:i});
storage.data.set('operation:outbox:signup-event-000001',{eventId:'signup-event-000001',status:'pending',createdAt:2000,sequence:1002});
storage.data.set('operation:event:signup-event-000001',{eventId:'signup-event-000001',command:'approve_signup',createdAt:2000,operationSequence:1002,payload:{employeeId:'EMP009',status:'approved',employeeUid:'private-uid-must-not-leak'}});
const adminStatus=await call({operation:'operations-outbox-status'});
assert.equal(adminStatus.status,200);
assert.equal(adminStatus.body.pendingCount,1,'Admin status must scan past the first 1000 acknowledged outbox rows');
assert.equal(adminStatus.body.pendingApprovalCount,1,'Admin status must count pending signup approvals exactly');
assert.equal(adminStatus.body.pending[0].employeeId,'EMP009');
assert.equal(adminStatus.body.pending[0].command,'approve_signup');
assert.equal(JSON.stringify(adminStatus.body).includes('private-uid-must-not-leak'),false,'Admin status must not expose Firebase UID or full mutation payload');
const failureReported=await call({operation:'operations-outbox-fail',eventId:'signup-event-000001',error:'Firebase signup projection HTTP 503'});
assert.equal(failureReported.status,200);
assert.equal(failureReported.body.row.failureCount,1);
const failureRepeated=await call({operation:'operations-outbox-fail',eventId:'signup-event-000001',error:'Firebase signup projection HTTP 503 again'});
assert.equal(failureRepeated.body.row.failureCount,2,'each failed scheduled attempt must increment diagnostics');
const statusAfterFailure=await call({operation:'operations-outbox-status'});
assert.equal(statusAfterFailure.body.failedApprovalCount,1);
assert.equal(statusAfterFailure.body.pending[0].failureCount,2);
assert.equal(statusAfterFailure.body.pending[0].lastError,'Firebase signup projection HTTP 503 again');
assert.equal(JSON.stringify(statusAfterFailure.body).includes('private-uid-must-not-leak'),false);
const ackFailedEvent=await call({operation:'operations-outbox-ack',eventId:'signup-event-000001'});
assert.equal(ackFailedEvent.status,200,'a later successful projection can acknowledge a previously failed event');
for(let i=0;i<1001;i++)storage.data.delete('operation:outbox:archived-'+String(i).padStart(4,'0'));
storage.data.delete('operation:event:signup-event-000001');
const lockA='projector-run-lock-0001',lockB='projector-run-lock-0002';
assert.equal((await call({operation:'projector-lock-acquire',lockId:lockA,ttlMs:60000})).status,200);
assert.equal((await call({operation:'projector-lock-acquire',lockId:lockB,ttlMs:60000})).status,409);
assert.equal((await call({operation:'projector-lock-release',lockId:lockB})).status,409);
assert.equal((await call({operation:'projector-lock-release',lockId:lockA})).status,200);
assert.equal((await call({operation:'projector-lock-release',lockId:lockA})).status,200);

const [a,b]=await Promise.all([call({operation:'claim',uid:uidA}),call({operation:'claim',uid:uidB})]);
assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(a.body.generation,1);assert.equal(b.body.generation,1);
const [a2,a3]=await Promise.all([call({operation:'claim',uid:uidA}),call({operation:'claim',uid:uidA})]);
assert.equal(a2.status,200);assert.equal(a3.status,200);
const winner=a2.body.generation>a3.body.generation?a2.body:a3.body;
const stale=a2.body.generation<a3.body.generation?a2.body:a3.body;
assert.equal(winner.generation,3);assert.equal(stale.generation,2);
assert.equal((await call({operation:'check',uid:uidA,sessionId:stale.sessionId,generation:stale.generation})).status,409);
assert.equal((await call({operation:'heartbeat',uid:uidA,sessionId:winner.sessionId,generation:winner.generation})).status,200);
assert.equal((await call({operation:'release',uid:uidA,sessionId:stale.sessionId,generation:stale.generation})).status,200);
assert.equal((await call({operation:'check',uid:uidA,sessionId:winner.sessionId,generation:winner.generation})).status,200,'stale release must not release the newer session');
assert.equal((await call({operation:'check',uid:uidB,sessionId:b.body.sessionId,generation:b.body.generation})).status,200,'one SPV claim must not revoke another UID');
const event={eventId:'quiz-event-00000001',employeeId:'EMP001',type:'pop_quiz_session',scoreDate:'2026-12-12',passCount:1,failCount:2,question:'SOP kasir',delta:9999};
const quizRules={quizPass:5,quizFail:-5};
const commit=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event,quizRules});
assert.equal(commit.status,200);assert.equal(commit.body.balance,-5);assert.equal(commit.body.event.delta,-5);assert.equal(commit.body.event.correctDelta,5);assert.equal(commit.body.event.wrongDelta,-10);
assert.equal(commit.body.event.dailyBalanceAfter,-5,'dated quiz points must update the daily balance');assert.equal(commit.body.event.ledgerVersion,1,'first employee event must receive projection version one');assert.equal(commit.body.duplicate,false);
const outboxRead=await call({operation:'outbox-read'});
assert.equal(outboxRead.status,200);
assert.equal(outboxRead.body.items.length,1,'committed ledger event must appear in the durable outbox');
assert.equal(outboxRead.body.items[0].event.eventId,event.eventId);
const outboxAck=await call({operation:'outbox-ack',eventId:event.eventId});
assert.equal(outboxAck.status,200);
assert.equal(outboxAck.body.row.status,'acknowledged');
const outboxAckAgain=await call({operation:'outbox-ack',eventId:event.eventId});
assert.equal(outboxAckAgain.status,200);
assert.equal(outboxAckAgain.body.duplicate,true,'acknowledgement must be idempotent');
assert.equal((await call({operation:'outbox-read'})).body.items.length,0,'acknowledged events must not be returned as pending');
const duplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event,quizRules});
assert.equal(duplicate.status,200);assert.equal(duplicate.body.duplicate,true);assert.equal(duplicate.body.balance,-5,'duplicate event must not double-apply points');
const collision=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,failCount:3},quizRules});
assert.equal(collision.status,409,'same event id with a different outcome must be rejected');
const staleCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...event,eventId:'quiz-event-00000002'},quizRules});
assert.equal(staleCommit.status,409,'stale SPV session cannot commit ledger events');
const renewed=await call({operation:'claim',uid:uidA});
const replayAfterRenewal=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event,quizRules});
assert.equal(replayAfterRenewal.status,200);assert.equal(replayAfterRenewal.body.duplicate,true,'same actor and payload must be idempotent after session renewal');
const zeroNet=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{...event,eventId:'quiz-event-00000003',passCount:1,failCount:1},quizRules});
assert.equal(zeroNet.status,200);assert.equal(zeroNet.body.event.delta,0);assert.equal(zeroNet.body.balance,-5,'zero-net quiz session must be recorded without changing balance');
assert.equal(zeroNet.body.event.dailyBalanceAfter,-5,'zero-net quiz must preserve the daily balance');assert.equal(zeroNet.body.event.ledgerVersion,2,'each new event advances the employee projection version once');
const nextDayQuiz=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{...event,eventId:'quiz-event-nextday01',scoreDate:'2026-12-13',passCount:2,failCount:0},quizRules});
assert.equal(nextDayQuiz.status,200);
assert.equal(nextDayQuiz.body.event.dailyBalanceAfter,10,'next-day quiz points must start a fresh daily balance');
const quizWithoutDate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{...event,eventId:'quiz-event-nodate01',scoreDate:null},quizRules});
assert.equal(quizWithoutDate.status,400,'dated point events must reject missing WIB dates');
for(let i=0;i<100;i++)storage.data.set('ledger:outbox:000000000000'+String(i).padStart(4,'0'),{eventId:'archived-'+i,status:'acknowledged',createdAt:i});
const firstOutboxPage=await call({operation:'outbox-read'});
assert.equal(firstOutboxPage.status,200);
assert.equal(firstOutboxPage.body.items.length,2,'outbox scan must skip acknowledged history and return every pending event');
assert.equal(firstOutboxPage.body.hasMore,false);
assert.deepEqual(firstOutboxPage.body.items.map(x=>x.event.eventId),['quiz-event-00000003','quiz-event-nextday01'],'pending events must be globally ordered by employee and ledger version, not random event ID keys');
assert.equal((await call({operation:'outbox-read',cursor:'ledger:outbox:bad'})).status,400,'outbox cursor must be a valid employee/version tuple');

const pointAdjustment={eventId:'point-adjustment-0001',employeeId:'EMP005',type:'point_adjustment',scoreDate:'2026-12-13',delta:-3,reason:'Koreksi hasil verifikasi'};
const adjustmentCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:pointAdjustment});
assert.equal(adjustmentCommit.status,200,'reasoned manual point adjustment must be accepted by the Ledger');
assert.equal(adjustmentCommit.body.event.delta,-3,'manual adjustment must preserve the signed delta');
assert.equal(adjustmentCommit.body.event.dailyBalanceAfter,-3,'manual adjustment must update the dated balance');
assert.equal(adjustmentCommit.body.event.ledgerVersion,1,'manual adjustment must receive the first employee projection version');
const adjustmentDuplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:pointAdjustment});
assert.equal(adjustmentDuplicate.status,200);
assert.equal(adjustmentDuplicate.body.duplicate,true,'manual adjustment retries must be idempotent');
assert.equal(adjustmentDuplicate.body.balance,-3,'manual adjustment retry must not apply the delta twice');
const adjustmentWithoutReason=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{...pointAdjustment,eventId:'point-adjustment-0002',reason:''}});
assert.equal(adjustmentWithoutReason.status,400,'manual point adjustments must require a reason');

const auditBaseline={grooming:0,uniform:0,hygiene:0,posture:0};
const auditFirst=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000001',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{grooming:-10,uniform:-5},reasons:{grooming:'Rambut tidak rapi',uniform:'Name tag tidak dipakai'}}});
assert.equal(auditFirst.status,200);
assert.equal(auditFirst.body.event.delta,-15,'Individual Audit session delta must be derived from the previous and new values');
assert.equal(auditFirst.body.balance,-15);
assert.equal(auditFirst.body.event.dailyBalanceAfter,-15,'daily Ledger balance must start from zero for the WIB score date');
assert.deepEqual(auditFirst.body.event.auditValues,{grooming:-10,uniform:-5});
const auditDuplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000001',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{grooming:-10,uniform:-5},reasons:{grooming:'Rambut tidak rapi',uniform:'Name tag tidak dipakai'}}});
assert.equal(auditDuplicate.status,200);
assert.equal(auditDuplicate.body.duplicate,true,'Individual Audit retries must be idempotent');
const auditImprovement=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000002',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:-10,uniform:-5,hygiene:0,posture:0},values:{grooming:0},reasons:{grooming:'Perbaikan grooming'}}});
assert.equal(auditImprovement.status,200);
assert.equal(auditImprovement.body.event.delta,10,'improvement must return positive points per session');
const auditStaleBaseline=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000003',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{hygiene:-5},reasons:{hygiene:'Hygiene kurang'}}});
assert.equal(auditStaleBaseline.status,409,'stale audit baseline must be rejected');
const auditNextDay=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-nextday01',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-13',previousValues:auditBaseline,values:{uniform:-5},reasons:{uniform:'Uniform belum lengkap'}}});
assert.equal(auditNextDay.status,200,'a new WIB score date must start from its own daily audit baseline');
assert.equal(auditNextDay.body.event.delta,-5,'next-day audit delta must be calculated from the new-day baseline');
const auditZeroNet=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000004',employeeId:'EMP003',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:-5,uniform:0,hygiene:0,posture:0},values:{grooming:0,uniform:-5},reasons:{grooming:'Perbaikan grooming',uniform:'Temuan uniform'}}});
assert.equal(auditZeroNet.body.event.delta,0,'offsetting changes are retained as a zero-net session');
const badAuditReason=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000005',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:0,uniform:-5,hygiene:0,posture:0},values:{grooming:-5},reasons:{grooming:''}}});
assert.equal(badAuditReason.status,400,'every changed Individual Audit aspect must include a reason');
const auditNoDelta=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{eventId:'audit-event-00000006',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:0,uniform:-5,hygiene:0,posture:0},values:{grooming:0},reasons:{grooming:'Tidak berubah'}}});
assert.equal(auditNoDelta.status,400,'unchanged aspects must not be submitted as an audit change');
const invalidQuiz=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'quiz-event-00000004',passCount:51,failCount:0},quizRules});
assert.equal(invalidQuiz.status,400,'Pop Quiz counts must be bounded');
const auditMissingTeam=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'audit-event-00000001',type:'audit_area',delta:-5}});
assert.equal(auditMissingTeam.status,400,'Audit Area is not accepted as an employee Ledger transaction');
const auditAreaWithTeam=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'audit-area-team-000001',type:'audit_area',teamId:'TEAM001',delta:-5}});
assert.equal(auditAreaWithTeam.status,400,'team attribution alone must not route Audit Area points into an employee balance');
const undatedReward=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{eventId:'audit-reward-000001',employeeId:'EMP004',type:'individual_audit_reward',delta:5,auditSessionId:'audit-session-000001'}});
assert.equal(undatedReward.status,400,'every employee point event must carry a WIB score date so the projector cannot silently skip its balance');
assert.equal((await call({operation:'claim',uid:'bad'})).status,400);
assert.equal((await object.fetch(new Request('https://operational-store.internal/session',{method:'GET'}))).status,405);
// One-time zero-baseline reset clears old state, blocks commits until completion,
// then opens the new ledger at zero and refuses a destructive second reset.
// Seed more than one storage page to prove cleanup is not capped at 1,000 keys.
for(let i=0;i<1005;i++){
  storage.data.set('ledger:legacy:'+String(i).padStart(4,'0'),{legacy:true});
  storage.data.set('lease:legacy:'+String(i).padStart(4,'0'),{status:'active'});
}
assert.equal((await call({operation:'projector-lock-acquire',lockId:'projector-reset-lock-0001',ttlMs:60000})).status,200);
assert.equal((await call({operation:'ledger-reset',uid:uidA})).status,423,'reset cannot overlap projector run');
assert.equal((await call({operation:'projector-lock-release',lockId:'projector-reset-lock-0001'})).status,200);
const pendingBeforeReset=await call({operation:'outbox-read'});
for(const item of pendingBeforeReset.body.items)assert.equal((await call({operation:'outbox-ack',eventId:item.event.eventId})).status,200,'all pre-reset Ledger events must be projected before migration');
storage.data.set('ledger:outbox:pending-before-reset',{eventId:'pending-ledger-reset',status:'pending'});
storage.data.set('operation:outbox:pending-before-reset',{eventId:'pending-operation-reset',status:'pending'});
const blockedResetByProjection=await call({operation:'ledger-reset',uid:uidA});
assert.equal(blockedResetByProjection.status,423,'zero-score reset must wait for every in-flight ledger and operational projection to finish');
assert.equal(storage.data.has('ledger:reset:zero-baseline:v1'),false,'reset must not start while projector outbox rows are pending');
storage.data.delete('ledger:outbox:pending-before-reset');
storage.data.delete('operation:outbox:pending-before-reset');
const reset=await call({operation:'ledger-reset',uid:uidA});
assert.equal(reset.status,200);
assert.equal(reset.body.reset.baseline,0);
assert.equal(reset.body.reset.status,'in_progress');
assert.equal((await call({operation:'outbox-read'})).body.items.length,0);
assert.equal([...storage.data.keys()].filter(k=>k.startsWith('ledger:')&&k!=='ledger:reset:zero-baseline:v1').length,0,'reset must delete every ledger key across multiple storage pages');
assert.equal([...storage.data.keys()].filter(k=>k.startsWith('lease:')).length,0,'reset must delete every lease key across multiple storage pages');
assert.equal(reset.body.reset.deletedLedgerKeys>=1000,true,'reset should report complete multi-page ledger cleanup');
assert.equal(reset.body.reset.deletedLeaseKeys,1007,'reset should report all removed leases');
assert.equal((await call({operation:'check',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation})).status,409);
const afterResetLease=await call({operation:'claim',uid:uidA});
const blockedCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...event,eventId:'quiz-event-after-reset1',passCount:1,failCount:0},quizRules});
assert.equal(blockedCommit.status,423,'new score transactions stay locked until the data migration is complete');
const finalized=await call({operation:'ledger-reset-complete',uid:uidA});
assert.equal(finalized.status,200);
assert.equal(finalized.body.reset.status,'completed');
const afterResetCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...event,eventId:'quiz-event-after-reset1',passCount:1,failCount:0},quizRules});
assert.equal(afterResetCommit.status,200);
assert.equal(afterResetCommit.body.balance,5,'first post-reset transaction must start from zero');assert.equal(afterResetCommit.body.event.ledgerVersion,1,'projection version must restart at one after reset');
const repeatedReset=await call({operation:'ledger-reset',uid:uidA});
assert.equal(repeatedReset.status,200);
assert.equal(repeatedReset.body.alreadyReset,true,'reset is one-time and idempotent');
assert.equal((await call({operation:'outbox-read'})).body.items.length,1,'repeated reset must preserve new transactions');


const operationEvent={eventId:'rules-update-0000001',command:'update_point_rules',payload:{pts:{dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:5,quizFail:-5}}};
const queuedRules=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:operationEvent});
assert.equal(queuedRules.status,200,'active SPV lease may enqueue an allowlisted point-rule mutation');
assert.equal(queuedRules.body.event.command,'update_point_rules');
const queuedRulesReplay=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:operationEvent});
assert.equal(queuedRulesReplay.status,200);
assert.equal(queuedRulesReplay.body.duplicate,true,'same mutation retry must be idempotent');
const rulesCollision=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,payload:{pts:{...operationEvent.payload.pts,quizPass:9}}}});
assert.equal(rulesCollision.status,409,'reused mutation ID with changed rules must be rejected');
const badRules=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,eventId:'rules-update-0000002',payload:{pts:{...operationEvent.payload.pts,dirtyLight:5}}}});
assert.equal(badRules.status,400,'positive area deductions must be rejected');
const staleRules=await call({operation:'operational-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...operationEvent,eventId:'rules-update-0000003'}});
assert.equal(staleRules.status,409,'replaced SPV device cannot enqueue operational mutations');
const operationsPage=await call({operation:'operations-outbox-read'});
assert.equal(operationsPage.status,200);
assert.equal(operationsPage.body.items.length,1,'only accepted mutation must appear in the operational outbox');
assert.equal(operationsPage.body.items[0].event.eventId,operationEvent.eventId);

const preDeleteScore=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'employee-predelete-0001',employeeId:'EMP009',type:'point_adjustment',delta:14,reason:'pre-disable test',scoreDate:scoreDate}});
assert.equal(preDeleteScore.status,200);
assert.equal(preDeleteScore.body.balance,14);
assert.equal((await call({operation:'outbox-ack',eventId:'employee-predelete-0001'})).status,200);
const deleteMutation={eventId:'employee-delete-00001',command:'delete_employee',payload:{employeeId:'EMP009'}};
const deleteQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:deleteMutation});
assert.equal(deleteQueued.status,200,'active lease may enqueue an allowlisted roster deletion');
assert.equal(deleteQueued.body.event.payload.employeeId,'EMP009');
const blockedWhileDeleting=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'employee-disabled-0001',employeeId:'EMP009',type:'point_adjustment',delta:3,reason:'must be blocked',scoreDate:scoreDate}});
assert.equal(blockedWhileDeleting.status,423,'employee Ledger must be fenced as soon as deactivation is queued');
assert.equal((await call({operation:'operations-outbox-ack',eventId:deleteMutation.eventId})).status,200,'successful deactivation projection must finalize the disabled Ledger state');
const restoreMutation={eventId:'employee-restore-0001',command:'restore_employee',payload:{employeeId:'EMP009',employeeUid:'employee-user-123456'}};
const restoreQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:restoreMutation});
assert.equal(restoreQueued.status,200,'a disabled employee may be restored with a new zero-baseline Ledger epoch');
assert.deepEqual(restoreQueued.body.event.payload.ledgerReset,{eventId:restoreMutation.eventId,employeeId:'EMP009',scoreDate,ledgerVersion:2});
const resetOutbox=await call({operation:'outbox-read'});
const resetEvent=resetOutbox.body.items.find(item=>item.event.eventId===restoreMutation.eventId)?.event;
assert.equal(resetEvent?.type,'employee_ledger_reset');
assert.equal(resetEvent?.balanceAfter,0);
assert.equal(resetEvent?.ledgerVersion,2);
const blockedWhileRestoring=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'employee-restoring-0001',employeeId:'EMP009',type:'point_adjustment',delta:3,reason:'must wait for restore projection',scoreDate:scoreDate}});
assert.equal(blockedWhileRestoring.status,423,'employee Ledger remains fenced until Firebase restoration is acknowledged');
assert.equal((await call({operation:'operations-outbox-ack',eventId:restoreMutation.eventId})).status,200,'successful restoration projection may reopen Ledger commits');
const postRestoreScore=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'employee-postrestore-0001',employeeId:'EMP009',type:'point_adjustment',delta:4,reason:'new baseline test',scoreDate:scoreDate}});
assert.equal(postRestoreScore.status,200);
assert.equal(postRestoreScore.body.balance,4,'restored employee must start at zero rather than revive the pre-disable balance');
assert.equal(postRestoreScore.body.event.ledgerVersion,3,'Ledger version must remain monotonic across the reset boundary');
const badDelete=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...deleteMutation,eventId:'employee-delete-00002',payload:{employeeId:'../admins'}}});
assert.equal(badDelete.status,400,'roster deletion command must reject path traversal targets');
const reopenRejected={eventId:'reopen-rejected-0001',command:'reopen_rejected_signup',payload:{employeeId:'EMP009',employeeUid:'employee-user-123456',name:'Test User',division:'Kasir'}};
const reopenQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:reopenRejected});
assert.equal(reopenQueued.status,200,'active lease may enqueue a well-formed Admin rejected-signup reopening command');
assert.deepEqual(reopenQueued.body.event.payload,reopenRejected.payload);
const badReopen=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...reopenRejected,eventId:'reopen-rejected-0002',payload:{...reopenRejected.payload,employeeUid:'bad uid'}}});
assert.equal(badReopen.status,400,'rejected-signup reopening must validate the original Firebase UID');
const badReopenName=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...reopenRejected,eventId:'reopen-rejected-0003',payload:{...reopenRejected.payload,name:'x'}}});
assert.equal(badReopenName.status,400,'rejected-signup reopening must validate employee name');


const requestDecision={eventId:'request-decision-0001',command:'decide_employee_request',payload:{
  requestId:'APP0001',
  request:{id:'APP0001',uid:'employee-user-123456',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'approved',ts:Date.now(),reviewedAt:new Date().toISOString(),reviewedBy:'SPV'},
  notification:{id:'NOTIF-000000000001',uid:'employee-user-123456',title:'Pengajuan disetujui',body:'Pengajuan izin Anda telah disetujui.',ts:Date.now(),read:false}
}};
const requestDecisionQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:requestDecision});
assert.equal(requestDecisionQueued.status,200,'active SPV lease may enqueue employee request decisions');
const badRequestDecision=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...requestDecision,eventId:'request-decision-0002',payload:{...requestDecision.payload,request:{...requestDecision.payload.request,uid:'../admins'}}}});
assert.equal(badRequestDecision.status,400,'employee request decision must reject unsafe UID path components');


const signupApproval={eventId:'signup-approval-0001',command:'approve_signup',payload:{employeeId:'EMP003',employeeUid:'employee-user-123456',status:'rejected'}};
const signupQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:signupApproval});
assert.equal(signupQueued.status,200,'authorized caller lease may queue validated signup approval command');
const badSignup=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...signupApproval,eventId:'signup-approval-0002',payload:{...signupApproval.payload,employeeUid:'../admins'}}});
assert.equal(badSignup.status,400,'signup approval must reject unsafe Firebase UID path components');


const quizHistoryMutation={eventId:'quiz-history-save-0001',command:'save_assessment_history',payload:{employeeId:'EMP001',kind:'pop_quiz',assessment:{history:[{id:'QUIZ-session-00001',scoreDate:'2026-12-13',question:'SOP greeting',passCount:2,failCount:1,points:5,ts:Date.now(),ledgerStatus:'pending'}],passCount:2,failCount:1,locked:true,question:'SOP greeting'}}};
const quizHistoryQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:quizHistoryMutation});
assert.equal(quizHistoryQueued.status,200,'active lease may enqueue validated Pop Quiz history');
const badQuizHistory=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...quizHistoryMutation,eventId:'quiz-history-save-0002',payload:{...quizHistoryMutation.payload,assessment:{...quizHistoryMutation.payload.assessment,history:[{...quizHistoryMutation.payload.assessment.history[0],scoreDate:'not-a-date'}]}}}});
assert.equal(badQuizHistory.status,400,'assessment history must reject malformed WIB score dates');
const auditHistoryMutation={eventId:'audit-history-save-0001',command:'save_assessment_history',payload:{employeeId:'EMP001',kind:'individual_audit',assessment:{history:[{id:'IAUD-session-0001',scoreDate:'2026-12-13',previousValues:{grooming:0,uniform:0,hygiene:0,posture:0},values:{grooming:-5,uniform:0,hygiene:0,posture:0},reasons:{grooming:'Kerapian kurang',uniform:'',hygiene:'',posture:''},ts:Date.now(),ledgerStatus:'pending'}],values:{grooming:-5,uniform:0,hygiene:0,posture:0}}}};
const auditHistoryQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditHistoryMutation});
assert.equal(auditHistoryQueued.status,200,'active lease may enqueue validated Individual Audit history');

const operationalLogMutation={eventId:'operational-log-save-0001',command:'append_operational_log',payload:{day:'2026-12-13',entry:{id:'LOG-entry-00000001',ts:Date.now(),time:'18:30',actor:'SPV',action:'AUDIT_INDIVIDU',target:'EMP001',detail:'Pemeriksaan selesai'}}};
const operationalLogQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:operationalLogMutation});
assert.equal(operationalLogQueued.status,200,'active lease may enqueue a validated operational log entry');
const badOperationalLog=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationalLogMutation,eventId:'operational-log-save-0002',payload:{...operationalLogMutation.payload,entry:{...operationalLogMutation.payload.entry,detail:'x'.repeat(201)}}}});
assert.equal(badOperationalLog.status,400,'operational log detail must respect the bounded schema');

const storeMetaMutation={eventId:'store-meta-save-0001',command:'update_store_meta',payload:{isClosed:true,lastUpdated:Date.now()}};
const storeMetaQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:storeMetaMutation});
assert.equal(storeMetaQueued.status,200,'active lease may enqueue store metadata changes');
const badStoreMeta=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...storeMetaMutation,eventId:'store-meta-save-0002',payload:{isClosed:'true',lastUpdated:Date.now()}}});
const blockedWhileClosed=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'closed-store-point-0001',employeeId:'EMP001',type:'point_adjustment',scoreDate:'2026-12-13',delta:2,reason:'Uji penutupan'}});
assert.equal(blockedWhileClosed.status,423,'server must block new point events after store closure is accepted');
const reopenMutation={eventId:'store-meta-reopen-0001',command:'update_store_meta',payload:{isClosed:false,lastUpdated:Date.now()}};
const reopened=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:reopenMutation});
assert.equal(reopened.status,200,'active lease may reopen the store');
const allowedAfterReopen=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'open-store-point-0001',employeeId:'EMP001',type:'point_adjustment',scoreDate:'2026-12-13',delta:2,reason:'Uji pembukaan'}});
assert.equal(allowedAfterReopen.status,200,'server must accept new point events after store reopening');
const closeMonthMutation={eventId:'close-month-save-0001',command:'close_month',payload:{month:'2026-11'}};
const closeMonthQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:closeMonthMutation});
assert.equal(closeMonthQueued.status,200,'active lease may queue a validated monthly archive and close command');
const badCloseMonth=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...closeMonthMutation,eventId:'close-month-save-0002',payload:{month:'2026-13'}}});
assert.equal(badCloseMonth.status,400,'monthly archive command must reject invalid month keys');
const blockedAfterMonthClose=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'closed-month-point-0001',employeeId:'EMP001',type:'point_adjustment',scoreDate:'2026-11-13',delta:1,reason:'Harus terkunci'}});
assert.equal(blockedAfterMonthClose.status,423,'monthly close command must atomically lock further point commits');
const reopenAfterMonthClose={eventId:'reopen-month-store-0001',command:'update_store_meta',payload:{isClosed:false,lastUpdated:Date.now()}};
assert.equal((await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:reopenAfterMonthClose})).status,200,'store may reopen without removing its immutable month-close marker');
const stillClosedMonth=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'closed-month-point-0002',employeeId:'EMP001',type:'point_adjustment',scoreDate:'2026-11-14',delta:1,reason:'Arsip sudah final'}});
assert.equal(stillClosedMonth.status,423,'reopening the daily store must not reopen an archived month');
const nextMonthAllowed=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'next-month-point-0001',employeeId:'EMP001',type:'point_adjustment',scoreDate:'2026-12-01',delta:1,reason:'Bulan baru'}});
assert.equal(nextMonthAllowed.status,200,'a closed prior month must not block the next month');

assert.equal(badStoreMeta.status,400,'store metadata must reject non-boolean close state');

const legacyAppealMutation={eventId:'legacy-appeal-save-0001',command:'decide_legacy_appeal',payload:{day:'2026-12-13',request:{id:'APP-legacy-0001',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'approved',ts:Date.now(),reviewedAt:new Date().toISOString(),reviewedBy:'SPV'}}};
const legacyAppealQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:legacyAppealMutation});
assert.equal(legacyAppealQueued.status,200,'active lease may enqueue a validated legacy appeal decision');
const badLegacyAppeal=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...legacyAppealMutation,eventId:'legacy-appeal-save-0002',payload:{...legacyAppealMutation.payload,request:{...legacyAppealMutation.payload.request,status:'pending'}}}});
assert.equal(badLegacyAppeal.status,400,'legacy appeal command must reject non-final decision statuses');

const operationsAfterDelete=await call({operation:'operations-outbox-read'});
assert.equal(operationsAfterDelete.body.items.length,12,'all unacknowledged operational commands must remain durable; deactivation and restoration were already projected');

const operationAck=await call({operation:'operations-outbox-ack',eventId:operationEvent.eventId});
assert.equal(operationAck.status,200);
assert.equal(operationAck.body.row.status,'acknowledged');
const deleteAck=await call({operation:'operations-outbox-ack',eventId:deleteMutation.eventId});
assert.equal(deleteAck.status,200);
const requestDecisionAck=await call({operation:'operations-outbox-ack',eventId:requestDecision.eventId});
assert.equal(requestDecisionAck.status,200);
const signupAck=await call({operation:'operations-outbox-ack',eventId:signupApproval.eventId});
assert.equal(signupAck.status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:quizHistoryMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:auditHistoryMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:operationalLogMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:storeMetaMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:legacyAppealMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:reopenMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:reopenRejected.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:closeMonthMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:reopenAfterMonthClose.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-read'})).body.items.length,0,'acknowledged operational mutations must not be replayed');

console.log('OperationalStore Durable Object tests passed: shared coordinator, per-UID leases, simultaneous claims, stale fencing and release isolation.');

const auditStateMutation={eventId:'employee-audit-state-0001',command:'update_employee_audit_state',payload:{employeeId:'EMP001',expectedRevision:0,state:{dirtyCount:2,areaFindings:[{id:'AREA-finding-000001',division:'Fashion',brand:'Brand A',note:'Rak berantakan',severity:'sedang',ts:Date.now()}],areaImprovements:[{id:'FIX-improve-000001',division:'Fashion',brand:'Brand B',note:'Display dirapikan',ts:Date.now()}]}}};
const auditStateQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation});
assert.equal(auditStateQueued.status,200,'active lease may enqueue a revisioned employee audit-state mutation');
assert.equal(auditStateQueued.body.event.payload.revision,1,'server must assign the next audit-state revision');
const auditStateReplay=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation});
assert.equal(auditStateReplay.status,200,'identical employee audit-state retry must be idempotent');
assert.equal(auditStateReplay.body.duplicate,true);

const staleAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0002',payload:{...auditStateMutation.payload,expectedRevision:0}}});
assert.equal(staleAuditState.status,409,'stale employee audit-state revisions must be rejected');
const badAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0003',payload:{...auditStateMutation.payload,state:{...auditStateMutation.payload.state,unexpectedField:true}}}});
assert.equal(badAuditState.status,400,'employee audit-state command must reject unknown fields');
const staleLeaseAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0004'}});
assert.equal(staleLeaseAuditState.status,409,'stale SPV session must not enqueue employee audit-state mutations');
const auditStateMutation2={...auditStateMutation,eventId:'employee-audit-state-0005',payload:{...auditStateMutation.payload,expectedRevision:1,state:{...auditStateMutation.payload.state,dirtyCount:3}}};
const auditStateQueued2=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation2});
assert.equal(auditStateQueued2.status,200,'next audit-state revision may queue before the previous projection is acknowledged');
const pendingAuditItems=(await call({operation:'operations-outbox-read'})).body.items;
assert.equal(pendingAuditItems.length,2,'both accepted employee audit-state revisions must remain durable until projected');
assert.deepEqual(pendingAuditItems.map(item=>item.event.payload.revision),[1,2],'operational outbox must preserve accepted revision order for consecutive employee audit mutations');
assert.ok(pendingAuditItems[0].outbox.sequence<pendingAuditItems[1].outbox.sequence,'operational outbox must expose monotonically increasing acceptance sequence');
assert.equal((await call({operation:'operations-outbox-ack',eventId:auditStateMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:auditStateMutation2.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-read'})).body.items.length,0,'employee audit-state mutation must leave outbox after acknowledgement');

const profileMutation={eventId:'employee-profile-update-0001',command:'update_employee_profile',payload:{employeeId:'EMP001',expectedRevision:0,profile:{name:'Ayu Updated',division:'Display Baru'}}};
const profileQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:profileMutation});
assert.equal(profileQueued.status,200,'active lease may enqueue a revisioned employee profile mutation');
assert.equal(profileQueued.body.event.payload.revision,1,'server must assign the next profile revision');
const profileReplay=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:profileMutation});
assert.equal(profileReplay.status,200,'identical employee profile retry must be idempotent');
assert.equal(profileReplay.body.duplicate,true);
const staleProfile=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...profileMutation,eventId:'employee-profile-update-0002'}});
assert.equal(staleProfile.status,409,'stale employee profile revisions must be rejected');
const badProfile=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...profileMutation,eventId:'employee-profile-update-0003',payload:{...profileMutation.payload,profile:{...profileMutation.payload.profile,ledgerBalance:999}}}});
assert.equal(badProfile.status,400,'employee profile command must reject Ledger and unknown fields');
const staleLeaseProfile=await call({operation:'operational-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...profileMutation,eventId:'employee-profile-update-0004'}});
assert.equal(staleLeaseProfile.status,409,'stale SPV session must not enqueue employee profile mutations');
const pendingProfileItems=(await call({operation:'operations-outbox-read'})).body.items.filter(item=>item.event.command==='update_employee_profile');
assert.equal(pendingProfileItems.length,1,'only accepted employee profile event may remain in the outbox');
assert.equal(pendingProfileItems[0].event.payload.revision,1);

