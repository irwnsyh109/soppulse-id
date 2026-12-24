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
const originalClock=Date.now;
Date.now=()=>Date.parse('2026-12-12T04:00:00.000Z'); // Fixed WIB date for deterministic Ledger tests.
const storage=new MemoryStorage(),object=new OperationalStore({storage},{});
const call=async payload=>{const res=await object.fetch(new Request('https://operational-store.internal/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}));return {status:res.status,body:await res.json()};};
const uidA='spv-user-12345678',uidB='spv-user-87654321';
const scoreDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()));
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
for(let i=0;i<1001;i++)storage.data.delete('operation:outbox:archived-'+String(i).padStart(4,'0'));
const failureReported=await call({operation:'operations-outbox-fail',eventId:'signup-event-000001',error:'Firebase signup projection HTTP 503'});
assert.equal(failureReported.status,200);
assert.equal(failureReported.body.row.failureCount,1);
assert.equal(failureReported.body.row.nextAttemptAt,failureReported.body.row.lastFailedAt+60_000,'first failure schedules a one-minute retry');
assert.equal((await call({operation:'operations-outbox-read'})).body.items.length,0,'a failed mutation is not retried before its backoff expires');
const originalNow=Date.now;
Date.now=()=>failureReported.body.row.nextAttemptAt;
assert.equal((await call({operation:'operations-outbox-read'})).body.items.length,1,'scheduled retry becomes eligible after the backoff expires');
Date.now=originalNow;
const failureRepeated=await call({operation:'operations-outbox-fail',eventId:'signup-event-000001',error:'Firebase signup projection HTTP 503 again'});
assert.equal(failureRepeated.body.row.failureCount,2,'each failed scheduled attempt must increment diagnostics');
assert.equal(failureRepeated.body.row.nextAttemptAt,failureRepeated.body.row.lastFailedAt+5*60_000,'second failure uses the five-minute backoff');
const statusAfterFailure=await call({operation:'operations-outbox-status'});
assert.equal(statusAfterFailure.body.failedApprovalCount,1);
assert.equal(statusAfterFailure.body.pending[0].failureCount,2);
assert.equal(statusAfterFailure.body.pending[0].nextAttemptAt,failureRepeated.body.row.nextAttemptAt);
assert.equal(statusAfterFailure.body.pending[0].retryDue,false);
assert.equal(statusAfterFailure.body.pending[0].lastError,'Firebase signup projection HTTP 503 again');
assert.equal(JSON.stringify(statusAfterFailure.body).includes('private-uid-must-not-leak'),false);
const ackFailedEvent=await call({operation:'operations-outbox-ack',eventId:'signup-event-000001'});
assert.equal(ackFailedEvent.status,200,'a later successful projection can acknowledge a previously failed event');
storage.data.delete('operation:event:signup-event-000001');
const lockA='projector-run-lock-0001',lockB='projector-run-lock-0002';
assert.equal((await call({operation:'projector-lock-acquire',lockId:lockA,ttlMs:60000})).status,200);
assert.equal((await call({operation:'projector-lock-acquire',lockId:lockB,ttlMs:60000})).status,409);
assert.equal((await call({operation:'projector-lock-release',lockId:lockB})).status,409);
assert.equal((await call({operation:'projector-lock-release',lockId:lockA})).status,200);
assert.equal((await call({operation:'projector-lock-release',lockId:lockA})).status,200);

storage.data.set('ledger:outbox:ledger-pending-00000001',{eventId:'ledger-pending-00000001',status:'pending',createdAt:3000});
storage.data.set('ledger:event:ledger-pending-00000001',{eventId:'ledger-pending-00000001',employeeId:'EMP010',type:'audit_area',delta:-10,scoreDate:'2026-12-14',attributionScope:'brand',division:'Fashion',brand:'Brand A',createdAt:3000,ledgerVersion:4,actorUid:'must-not-leak'});
storage.data.set('ledger:outbox:ledger-acked-000000001',{eventId:'ledger-acked-000000001',status:'acknowledged',createdAt:2000});
storage.data.set('ledger:event:ledger-acked-000000001',{eventId:'ledger-acked-000000001',employeeId:'EMP011',type:'audit_area',delta:-5,createdAt:2000});
const ledgerStatus=await call({operation:'ledger-outbox-status'});
assert.equal(ledgerStatus.status,200);
assert.equal(ledgerStatus.body.pendingCount,1);
assert.equal(ledgerStatus.body.acknowledgedCount,1);
assert.equal(ledgerStatus.body.pending[0].eventId,'ledger-pending-00000001');
assert.equal(ledgerStatus.body.pending[0].attributionScope,'brand');
assert.equal(ledgerStatus.body.pending[0].delta,-10);
assert.equal(JSON.stringify(ledgerStatus.body).includes('must-not-leak'),false,'Ledger status must not expose actor identity or full event payload');
storage.data.delete('ledger:outbox:ledger-pending-00000001');
storage.data.delete('ledger:event:ledger-pending-00000001');
storage.data.delete('ledger:outbox:ledger-acked-000000001');
storage.data.delete('ledger:event:ledger-acked-000000001');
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
const todayWib=scoreDate;
const onlineQuiz={id:'daily-quiz-20261214-0001',title:'SOP Hari Ini',question:'Apa yang dicek sebelum toko buka?',options:['Kebersihan dan kesiapan area','Langsung mulai transaksi'],correctOptionIndex:0};
storage.data.set('operation:store-meta',{isClosed:false});
const publishedQuiz=await call({operation:'online-quiz-publish',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,quiz:onlineQuiz});
assert.equal(publishedQuiz.status,200,'active SPV can publish a daily multiple-choice quiz');
assert.equal(publishedQuiz.body.quiz.points,5);
const publicQuiz=await call({operation:'employee-online-quiz-read',uid:uidB,employeeId:'EMP002'});
assert.equal(publicQuiz.status,200);
assert.equal(publicQuiz.body.quiz.correctOptionIndex,undefined,'employee quiz read must never reveal the correct answer');
assert.equal(publicQuiz.body.quiz.options.length,2);
const wrongAnswer=await call({operation:'employee-online-quiz-submit',uid:uidB,employeeId:'EMP002',selectedOptionIndex:1});
assert.equal(wrongAnswer.status,200);
assert.equal(wrongAnswer.body.attempt.correct,false);
assert.equal(wrongAnswer.body.attempt.points,0,'wrong online quiz answers must not deduct points');
assert.equal(storage.data.get('ledger:sequence:EMP002'),undefined,'wrong answer must not create a Ledger event');
const correctAnswer=await call({operation:'employee-online-quiz-submit',uid:uidB,employeeId:'EMP003',selectedOptionIndex:0});
assert.equal(correctAnswer.status,200);
assert.equal(correctAnswer.body.attempt.correct,true);
assert.equal(correctAnswer.body.attempt.points,5,'correct online quiz answer earns exactly five points');
assert.equal(storage.data.get('ledger:balance:EMP003'),5,'correct online quiz reward adds five to the employee balance');
assert.equal(storage.data.get('ledger:daily-balance:EMP003:'+todayWib),5,'correct online quiz reward is recorded in the current WIB daily balance');
assert.equal(storage.data.get('ledger:event:ONLINEQUIZ_'+todayWib.replace(/-/g,'')+'_'+onlineQuiz.id+'_EMP003').type,'online_quiz_answer');
const repeatedAnswer=await call({operation:'employee-online-quiz-submit',uid:uidB,employeeId:'EMP003',selectedOptionIndex:0});
assert.equal(repeatedAnswer.status,200);
assert.equal(repeatedAnswer.body.alreadySubmitted,true,'an employee can submit only once for a daily quiz');
assert.equal(storage.data.get('ledger:sequence:EMP003'),1,'repeat submissions cannot issue duplicate Ledger events');
const quizResults=await call({operation:'online-quiz-results-read',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,quizId:onlineQuiz.id});
assert.equal(quizResults.status,200);
assert.equal(quizResults.body.attempts.length,2,'SPV can inspect the daily quiz participation list');
const onlineQuizEventId='ONLINEQUIZ_'+todayWib.replace(/-/g,'')+'_'+onlineQuiz.id+'_EMP003';
assert.equal((await call({operation:'outbox-ack',eventId:onlineQuizEventId})).status,200,'online quiz award must enter the durable Ledger outbox');


const event={eventId:'quiz-event-00000001',employeeId:'EMP001',type:'pop_quiz_session',scoreDate:'2099-12-31',passCount:1,failCount:2,question:'SOP kasir',delta:9999};
const quizRules={quizPass:5,quizFail:0};
const commit=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event,quizRules});
assert.equal(commit.status,200);assert.equal(commit.body.balance,5);assert.equal(commit.body.event.delta,5);assert.equal(commit.body.event.scoreDate,todayWib,'Ledger must ignore client-supplied future dates and assign the server WIB date');assert.equal(commit.body.event.correctDelta,5);assert.equal(commit.body.event.wrongDelta,0);
assert.equal(commit.body.event.dailyBalanceAfter,5,'dated quiz points must update the daily balance');assert.equal(commit.body.event.ledgerVersion,1,'first employee event must receive projection version one');assert.equal(commit.body.duplicate,false);
// Simulate a lost HTTP response: the server commits once, the browser retries after a fresh SPV session.
const beforeRetryClock=Date.now;Date.now=()=>Date.parse('2026-12-13T04:00:00.000Z');
const recoverySession=await call({operation:'claim',uid:uidA});
assert.equal(recoverySession.status,200);
const replayAfterLostResponse=await call({operation:'ledger-commit',uid:uidA,sessionId:recoverySession.body.sessionId,generation:recoverySession.body.generation,event,quizRules});
Date.now=beforeRetryClock;
assert.equal(replayAfterLostResponse.status,200);
assert.equal(replayAfterLostResponse.body.duplicate,true,'retry after a lost commit response must return the original Ledger event');
assert.equal(replayAfterLostResponse.body.event.ledgerVersion,1,'lost-response retry must preserve the original event version');
assert.equal(replayAfterLostResponse.body.event.delta,5,'lost-response retry must return the original authoritative delta');
assert.equal(storage.data.get('ledger:sequence:EMP001'),1,'lost-response retry must not advance the employee sequence twice');
assert.equal(storage.data.get('ledger:balance:EMP001'),5,'lost-response retry must not apply points twice');
assert.equal(storage.data.get('ledger:daily-balance:EMP001:2026-12-12'),5,'lost-response retry must not apply daily points twice');
assert.equal([...storage.data.keys()].filter(key=>key==='ledger:event:'+event.eventId).length,1,'exactly one immutable Ledger event must exist');
assert.equal([...storage.data.keys()].filter(key=>key==='ledger:outbox:'+event.eventId).length,1,'exactly one outbox row must exist after retry');
const replayOutbox=await call({operation:'outbox-read'});
assert.equal(replayOutbox.status,200);
assert.equal(replayOutbox.body.items.length,1,'outbox must still expose one pending event after a lost-response retry');
assert.equal(replayOutbox.body.items[0].event.ledgerVersion,1,'outbox replay must retain the original projection version');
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
const duplicateSession=await call({operation:'claim',uid:uidA});
const duplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:duplicateSession.body.sessionId,generation:duplicateSession.body.generation,event,quizRules});
assert.equal(duplicate.status,200);assert.equal(duplicate.body.duplicate,true);assert.equal(duplicate.body.balance,5,'duplicate event must not double-apply points even after outbox acknowledgement');
const collision=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,failCount:3},quizRules});
assert.equal(collision.status,409,'same event id with a different outcome must be rejected');
const staleCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...event,eventId:'quiz-event-00000002'},quizRules});
assert.equal(staleCommit.status,409,'stale SPV session cannot commit ledger events');
const renewed=await call({operation:'claim',uid:uidA});
const replayAfterRenewal=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event,quizRules});
assert.equal(replayAfterRenewal.status,200);assert.equal(replayAfterRenewal.body.duplicate,true,'same actor and payload must be idempotent after session renewal');
const zeroNet=await call({operation:'ledger-commit',uid:uidA,sessionId:renewed.body.sessionId,generation:renewed.body.generation,event:{...event,eventId:'quiz-event-00000003',passCount:1,failCount:1},quizRules});
assert.equal(zeroNet.status,200);assert.equal(zeroNet.body.event.delta,5);assert.equal(zeroNet.body.balance,10,'wrong answers must be recorded without deducting points');
assert.equal(zeroNet.body.event.dailyBalanceAfter,10,'wrong answers must not reduce the daily balance');assert.equal(zeroNet.body.event.ledgerVersion,2,'each new event advances the employee projection version once');
const beforeNextDayClock=Date.now;Date.now=()=>Date.parse('2026-12-13T04:00:00.000Z');
const nextDaySession=await call({operation:'claim',uid:uidA});
const nextDayQuiz=await call({operation:'ledger-commit',uid:uidA,sessionId:nextDaySession.body.sessionId,generation:nextDaySession.body.generation,event:{...event,eventId:'quiz-event-nextday01',scoreDate:'2099-12-31',passCount:2,failCount:0},quizRules});
Date.now=beforeNextDayClock;
const renewedAfterDateTest=await call({operation:'claim',uid:uidA});
assert.equal(nextDayQuiz.status,200);
assert.equal(nextDayQuiz.body.event.dailyBalanceAfter,10,'next-day quiz points must start a fresh daily balance');
const tamperedQuizRules=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{...event,eventId:'quiz-event-tamper001',scoreDate:'2026-12-13',passCount:1,failCount:0},quizRules:{quizPass:100,quizFail:0}});
assert.equal(tamperedQuizRules.status,200);
assert.equal(tamperedQuizRules.body.event.delta,5,'browser-supplied quiz rules must never increase server-calculated points');
assert.equal(tamperedQuizRules.body.event.quizPassPoints,5,'server default quiz pass rule must be authoritative');
await call({operation:'outbox-ack',eventId:'quiz-event-tamper001'});
const quizWithoutDate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{...event,eventId:'quiz-event-nodate01',scoreDate:null},quizRules});
assert.equal(quizWithoutDate.status,200,'server must assign a WIB score date when the client omits it');
assert.equal(quizWithoutDate.body.event.scoreDate,todayWib);
await call({operation:'outbox-ack',eventId:'quiz-event-nodate01'});
for(let i=0;i<100;i++)storage.data.set('ledger:outbox:000000000000'+String(i).padStart(4,'0'),{eventId:'archived-'+i,status:'acknowledged',createdAt:i});
const firstOutboxPage=await call({operation:'outbox-read'});
assert.equal(firstOutboxPage.status,200);
assert.equal(firstOutboxPage.body.items.length,2,'outbox scan must skip acknowledged history and return every pending event');
assert.equal(firstOutboxPage.body.hasMore,false);
assert.deepEqual(firstOutboxPage.body.items.map(x=>x.event.eventId),['quiz-event-00000003','quiz-event-nextday01'],'pending events must be globally ordered by employee and ledger version, not random event ID keys');
assert.equal((await call({operation:'outbox-read',cursor:'ledger:outbox:bad'})).status,400,'outbox cursor must be a valid employee/version tuple');

const pointAdjustment={eventId:'point-adjustment-0001',employeeId:'EMP005',type:'point_adjustment',scoreDate:'2026-12-13',delta:-3,reason:'Koreksi hasil verifikasi'};
const adjustmentCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:pointAdjustment});
assert.equal(adjustmentCommit.status,200,'reasoned manual point adjustment must be accepted by the Ledger');
assert.equal(adjustmentCommit.body.event.delta,-3,'manual adjustment must preserve the signed delta');
assert.equal(adjustmentCommit.body.event.dailyBalanceAfter,-3,'manual adjustment must update the dated balance');
assert.equal(adjustmentCommit.body.event.ledgerVersion,1,'manual adjustment must receive the first employee projection version');
const adjustmentDuplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:pointAdjustment});
assert.equal(adjustmentDuplicate.status,200);
assert.equal(adjustmentDuplicate.body.duplicate,true,'manual adjustment retries must be idempotent');
assert.equal(adjustmentDuplicate.body.balance,-3,'manual adjustment retry must not apply the delta twice');
const adjustmentWithoutReason=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{...pointAdjustment,eventId:'point-adjustment-0002',reason:''}});
assert.equal(adjustmentWithoutReason.status,400,'manual point adjustments must require a reason');

const auditBaseline={grooming:0,uniform:0,hygiene:0,posture:0};
const forgedInitialAudit=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{eventId:'audit-forged-base001',employeeId:'EMP006',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:-15,uniform:0,hygiene:0,posture:0},values:{grooming:-10},reasons:{grooming:'Poin awal palsu'}}});
assert.equal(forgedInitialAudit.status,409,'first audit must start from the zero baseline, not a browser-supplied previous score');
const auditFirst=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{eventId:'audit-event-00000001',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',delta:999,previousValues:auditBaseline,values:{grooming:-10,uniform:-5},reasons:{grooming:'Rambut tidak rapi',uniform:'Name tag tidak dipakai'}}});
assert.equal(auditFirst.status,200);
assert.equal(auditFirst.body.event.delta,-15,'Individual Audit session delta must be derived from the previous and new values');
assert.notEqual(auditFirst.body.event.delta,999,'browser-supplied Individual Audit delta must be ignored in favor of server calculation');
assert.equal(auditFirst.body.balance,-15);
assert.equal(auditFirst.body.event.dailyBalanceAfter,-15,'daily Ledger balance must start from zero for the WIB score date');
assert.deepEqual(auditFirst.body.event.auditValues,{grooming:-10,uniform:-5});
const auditDuplicate=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{eventId:'audit-event-00000001',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{grooming:-10,uniform:-5},reasons:{grooming:'Rambut tidak rapi',uniform:'Name tag tidak dipakai'}}});
assert.equal(auditDuplicate.status,200);
assert.equal(auditDuplicate.body.duplicate,true,'Individual Audit retries must be idempotent');
const auditImprovement=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{eventId:'audit-event-00000002',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:-10,uniform:-5,hygiene:0,posture:0},values:{grooming:0},reasons:{grooming:'Perbaikan grooming'}}});
assert.equal(auditImprovement.status,200);
assert.equal(auditImprovement.body.event.delta,10,'improvement must return positive points per session');
const auditStaleBaseline=await call({operation:'ledger-commit',uid:uidA,sessionId:renewedAfterDateTest.body.sessionId,generation:renewedAfterDateTest.body.generation,event:{eventId:'audit-event-00000003',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{hygiene:-5},reasons:{hygiene:'Hygiene kurang'}}});
assert.equal(auditStaleBaseline.status,409,'stale audit baseline must be rejected');
const beforeAuditNextDayClock=Date.now;Date.now=()=>Date.parse('2026-12-13T04:00:00.000Z');
const auditNextDaySession=await call({operation:'claim',uid:uidA});
const auditNextDay=await call({operation:'ledger-commit',uid:uidA,sessionId:auditNextDaySession.body.sessionId,generation:auditNextDaySession.body.generation,event:{eventId:'audit-event-nextday01',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2099-12-31',previousValues:auditBaseline,values:{uniform:-5},reasons:{uniform:'Uniform belum lengkap'}}});
Date.now=beforeAuditNextDayClock;
const auditSessionAfterDate=await call({operation:'claim',uid:uidA});
assert.equal(auditNextDay.status,200,'a new server WIB score date must start from its own daily audit baseline');
assert.equal(auditNextDay.body.event.delta,-5,'next-day audit delta must be calculated from the new-day baseline');
const auditSeedEmployee3=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-seed-employee3',employeeId:'EMP003',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{grooming:-5},reasons:{grooming:'Temuan awal grooming'}}});
assert.equal(auditSeedEmployee3.status,200);
const auditZeroNet=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-event-00000004',employeeId:'EMP003',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:-5,uniform:0,hygiene:0,posture:0},values:{grooming:0,uniform:-5},reasons:{grooming:'Perbaikan grooming',uniform:'Temuan uniform'}}});
assert.equal(auditZeroNet.body.event.delta,0,'offsetting changes are retained as a zero-net session');
const badAuditReason=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-event-00000005',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:0,uniform:-5,hygiene:0,posture:0},values:{grooming:-5},reasons:{grooming:''}}});
assert.equal(badAuditReason.status,400,'every changed Individual Audit aspect must include a reason');
const auditExtraReason=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-event-extra001',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:auditBaseline,values:{grooming:-5},reasons:{grooming:'Rambut kurang rapi',uniform:'Alasan tidak relevan'}}});
assert.equal(auditExtraReason.status,400,'Individual Audit reasons must match the changed aspects exactly');
const auditUnknownAspect=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-event-unknown01',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{...auditBaseline,attendance:0},values:{grooming:-5},reasons:{grooming:'Rambut kurang rapi'}}});
assert.equal(auditUnknownAspect.status,400,'unknown Individual Audit aspects must be rejected');
const auditNoDelta=await call({operation:'ledger-commit',uid:uidA,sessionId:auditSessionAfterDate.body.sessionId,generation:auditSessionAfterDate.body.generation,event:{eventId:'audit-event-00000006',employeeId:'EMP002',type:'individual_audit_session',scoreDate:'2026-12-12',previousValues:{grooming:0,uniform:-5,hygiene:0,posture:0},values:{grooming:0},reasons:{grooming:'Tidak berubah'}}});
assert.equal(auditNoDelta.status,400,'unchanged aspects must not be submitted as an audit change');
const invalidQuiz=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'quiz-event-00000004',passCount:51,failCount:0},quizRules});
assert.equal(invalidQuiz.status,400,'Pop Quiz counts must be bounded');
const auditMissingTeam=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'audit-event-00000001',type:'audit_area',delta:-5}});
assert.equal(auditMissingTeam.status,400,'Audit Area is not accepted as an employee Ledger transaction');
const auditAreaWithTeam=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'audit-area-team-000001',type:'audit_area',teamId:'TEAM001',delta:-5}});
assert.equal(auditAreaWithTeam.status,400,'team attribution alone must not route Audit Area points into an employee balance');
const retiredReward=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{eventId:'audit-reward-000001',employeeId:'EMP004',type:'individual_audit_reward',scoreDate:todayWib,delta:5,auditSessionId:'audit-session-000001'}});
assert.equal(retiredReward.status,400,'retired client-controlled reward events must be rejected');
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


const operationEvent={eventId:'rules-update-0000001',command:'update_point_rules',payload:{pts:{dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:5,quizFail:0}}};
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
const reversedSeverityRules=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,eventId:'rules-update-0000003',payload:{pts:{...operationEvent.payload.pts,dirtyMedium:-3}}}});
assert.equal(reversedSeverityRules.status,400,'medium area deduction cannot be milder than light');
const positiveQuizFail=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,eventId:'rules-update-0000004',payload:{pts:{...operationEvent.payload.pts,quizFail:5}}}});
assert.equal(positiveQuizFail.status,400,'failed quiz rule cannot award positive points');
const negativeQuizFail=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,eventId:'rules-update-0000006',payload:{pts:{...operationEvent.payload.pts,quizFail:-5}}}});
assert.equal(negativeQuizFail.status,400,'failed quiz rule must be exactly zero; no penalty is allowed');
const negativeQuizPass=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...operationEvent,eventId:'rules-update-0000005',payload:{pts:{...operationEvent.payload.pts,quizPass:-5}}}});
assert.equal(negativeQuizPass.status,400,'passed quiz rule cannot deduct points');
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
const duplicateDelete=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...deleteMutation,eventId:'employee-delete-00003'}});
assert.equal(duplicateDelete.status,409,'a second deactivation must not reopen an already disabled employee transition');
const restoreMutation={eventId:'employee-restore-0001',command:'restore_employee',payload:{employeeId:'EMP009',employeeUid:'employee-user-123456'}};
const restoreQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:restoreMutation});
assert.equal(restoreQueued.status,200,'a disabled employee may be restored with a new zero-baseline Ledger epoch');
assert.deepEqual(restoreQueued.body.event.payload.ledgerReset,{eventId:restoreMutation.eventId,employeeId:'EMP009',scoreDate,ledgerVersion:2});
const restoreReplay=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:restoreMutation});
assert.equal(restoreReplay.status,200);
assert.equal(restoreReplay.body.duplicate,true,'restore retries must remain idempotent even though the server added reset metadata');
assert.equal(restoreReplay.body.event.payload.ledgerReset.ledgerVersion,2,'restore replay must not create a second Ledger reset boundary');
const overlappingRestore=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...restoreMutation,eventId:'employee-restore-0002'}});
assert.equal(overlappingRestore.status,409,'a second restore event must be blocked while the first Firebase projection is pending');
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


assert.equal(badStoreMeta.status,400,'store metadata must reject non-boolean close state');

const legacyAppealMutation={eventId:'legacy-appeal-save-0001',command:'decide_legacy_appeal',payload:{day:'2026-12-13',request:{id:'APP-legacy-0001',empId:'EMP001',type:'izin',note:'Keperluan keluarga',status:'approved',ts:Date.now(),reviewedAt:new Date().toISOString(),reviewedBy:'SPV'}}};
const legacyAppealQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:legacyAppealMutation});
assert.equal(legacyAppealQueued.status,200,'active lease may enqueue a validated legacy appeal decision');
const badLegacyAppeal=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...legacyAppealMutation,eventId:'legacy-appeal-save-0002',payload:{...legacyAppealMutation.payload,request:{...legacyAppealMutation.payload.request,status:'pending'}}}});
assert.equal(badLegacyAppeal.status,400,'legacy appeal command must reject non-final decision statuses');

const operationsAfterDelete=await call({operation:'operations-outbox-read'});
assert.equal(operationsAfterDelete.body.items.length,10,'all unacknowledged operational commands must remain durable; deactivation and restoration were already projected');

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
assert.equal((await call({operation:'operations-outbox-read'})).body.items.length,0,'acknowledged operational mutations must not be replayed');



console.log('OperationalStore Durable Object tests passed: shared coordinator, per-UID leases, simultaneous claims, stale fencing and release isolation.');

const auditStateMutation={eventId:'employee-audit-state-0001',command:'update_employee_audit_state',payload:{employeeId:'EMP001',expectedRevision:0,state:{dirtyCount:2,areaFindings:[{id:'AREA-finding-000001',division:'Fashion',brand:'Brand A',note:'Rak berantakan',severity:'sedang',ts:Date.now()}],areaImprovements:[{id:'FIX-improve-000001',division:'Fashion',brand:'Brand B',note:'Display dirapikan',ts:Date.now()}]}}};
const auditStateQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation});
assert.equal(auditStateQueued.status,200,'active lease may enqueue a revisioned employee audit-state mutation');
assert.equal(auditStateQueued.body.event.payload.revision,1,'server must assign the next audit-state revision');
const recoveredAuditState=await call({operation:'employee-audit-state-read',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,employeeIds:['EMP001','EMP002']});
assert.equal(recoveredAuditState.status,200,'active SPV lease may recover authoritative employee audit state');
assert.equal(recoveredAuditState.body.records.EMP001.revision,1);
assert.equal(recoveredAuditState.body.records.EMP001.state.areaFindings[0].id,auditStateMutation.payload.state.areaFindings[0].id);
assert.equal(recoveredAuditState.body.records.EMP001.state.areaFindings[0].ledgerStatus,'pending','pending Ledger retry state must survive a new client session');
assert.equal(recoveredAuditState.body.records.EMP001.state.areaImprovements[0].ledgerStatus,'pending');
assert.equal(recoveredAuditState.body.records.EMP002,undefined,'unknown employee IDs must not disclose another record');
const assessmentPending={id:'QUIZcrossdevice0001',scoreDate:'2026-12-14',question:'Standar display?',passCount:3,failCount:1,points:0,ts:Date.now(),ledgerStatus:'pending'};
const assessmentMutation={eventId:'assessment-history-write-0001',command:'save_assessment_history',payload:{employeeId:'EMP001',kind:'pop_quiz',assessment:{history:[quizHistoryMutation.payload.assessment.history[0],assessmentPending],passCount:0,failCount:0,locked:true,question:''}}};
const assessmentQueued=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:assessmentMutation});
assert.equal(assessmentQueued.status,200,'active SPV lease may persist authoritative Pop Quiz history: '+JSON.stringify(assessmentQueued.body));
const assessmentRecovered=await call({operation:'employee-audit-state-read',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,employeeIds:['EMP001']});
assert.equal(assessmentRecovered.body.records.EMP001.assessments.pop_quiz.history[1].id,assessmentPending.id,'Pop Quiz history must be recoverable from the server on another device');
assert.equal(assessmentRecovered.body.records.EMP001.assessments.pop_quiz.history[1].ledgerStatus,'pending','pending Pop Quiz state must survive cross-device recovery');
assert.equal(assessmentRecovered.body.records.EMP001.assessments.individual_audit.history[0].id,'IAUD-session-0001','Individual Audit history must also be recoverable from the server on another device');
const employeeScopedAssessmentRead=await call({operation:'employee-assessment-read',uid:uidA,employeeId:'EMP001'});
assert.equal(employeeScopedAssessmentRead.status,200,'employee-scoped read operation must expose only the requested employee assessment snapshot: '+JSON.stringify(employeeScopedAssessmentRead.body));
assert.equal(employeeScopedAssessmentRead.body.assessments.pop_quiz.history[1].id,assessmentPending.id);
const invalidEmployeeScopedRead=await call({operation:'employee-assessment-read',uid:uidA,employeeId:'x'});
assert.equal(invalidEmployeeScopedRead.status,400,'employee-scoped assessment read must reject malformed employee IDs');

const assessmentDelete={...assessmentMutation,eventId:'assessment-history-delete-0001',payload:{...assessmentMutation.payload,assessment:{...assessmentMutation.payload.assessment,history:[]}}};
const assessmentDeleteRejected=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:assessmentDelete});
assert.equal(assessmentDeleteRejected.status,409,'server must reject deletion of an existing assessment history row');
assert.equal((await call({operation:'operations-outbox-ack',eventId:assessmentMutation.eventId})).status,200,'assessment snapshot mutation must be acknowledged after server recovery verification');

const staleAuditStateRead=await call({operation:'employee-audit-state-read',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,employeeIds:['EMP001']});
assert.equal(staleAuditStateRead.status,409,'stale SPV session cannot read employee audit state');
const badAuditStateRead=await call({operation:'employee-audit-state-read',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,employeeIds:Array(201).fill('EMP001')});
assert.equal(badAuditStateRead.status,400,'audit-state recovery must enforce a bounded employee batch');
const auditStateReplay=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation});
assert.equal(auditStateReplay.status,200,'identical employee audit-state retry must be idempotent');
assert.equal(auditStateReplay.body.duplicate,true);

const forgedCommittedTransition=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-forge-0001',payload:{...auditStateMutation.payload,expectedRevision:1,state:{...auditStateMutation.payload.state,areaFindings:[{...auditStateMutation.payload.state.areaFindings[0],ledgerStatus:'committed',ledgerDelta:-10}]}}}});
assert.equal(forgedCommittedTransition.status,409,'client must not mark an audit row committed without its authoritative Ledger event');
const forgedInitialCommit=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-forge-0002',payload:{employeeId:'EMP002',expectedRevision:0,state:{dirtyCount:0,areaFindings:[{id:'AREA-forged-000001',division:'Fashion',brand:'Brand A',note:'Forged',severity:'sedang',ledgerStatus:'committed',ledgerDelta:-10,ts:Date.now()}],areaImprovements:[]}}}});
assert.equal(forgedInitialCommit.status,409,'new audit rows must start pending and cannot be inserted as already committed');

const actualAreaLedger=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'AREA-finding-000001',employeeId:'EMP001',type:'audit_area',scoreDate:'2026-12-14',division:'Fashion',brand:'Brand A',severity:'sedang',attributionScope:'individual'}});
assert.equal(actualAreaLedger.status,200,'real server-owned Audit Area transaction must be accepted');
assert.equal(actualAreaLedger.body.event.delta,-10);
const actualImprovementLedger=await call({operation:'ledger-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{eventId:'FIX-improve-000001',employeeId:'EMP001',type:'area_improvement',scoreDate:'2026-12-14',division:'Fashion',brand:'Brand B',attributionScope:'individual'}});
assert.equal(actualImprovementLedger.status,200,'real server-owned Area Improvement transaction must be accepted');
assert.equal(actualImprovementLedger.body.event.delta,5,'Area Improvement reward must be derived by the server');
const committedAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-commit-0001',payload:{...auditStateMutation.payload,expectedRevision:1,state:{...auditStateMutation.payload.state,areaFindings:[{...auditStateMutation.payload.state.areaFindings[0],ledgerStatus:'committed',ledgerDelta:-10}],areaImprovements:[{...auditStateMutation.payload.state.areaImprovements[0],ledgerStatus:'committed',ledgerDelta:5}]}}}});
assert.equal(committedAuditState.status,200,'pending Audit Area and Area Improvement rows may be reconciled only after their exact Ledger events exist');
assert.equal(committedAuditState.body.event.payload.revision,2);
assert.equal(committedAuditState.body.event.payload.state.areaImprovements[0].ledgerDelta,5);

const removedAuditHistory=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0003',payload:{...auditStateMutation.payload,expectedRevision:2,state:{...auditStateMutation.payload.state,areaFindings:[]}}}});
assert.equal(removedAuditHistory.status,409,'server must reject deletion of an existing Audit Area record');
const editedAuditHistory=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0004',payload:{...auditStateMutation.payload,expectedRevision:2,state:{...auditStateMutation.payload.state,areaFindings:[{...auditStateMutation.payload.state.areaFindings[0],note:'edited'}]}}}});
assert.equal(editedAuditHistory.status,409,'server must reject edits to an existing Audit Area record');

const staleAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0002',payload:{...auditStateMutation.payload,expectedRevision:0}}});
assert.equal(staleAuditState.status,409,'stale employee audit-state revisions must be rejected');
const badAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0003',payload:{...auditStateMutation.payload,state:{...auditStateMutation.payload.state,unexpectedField:true}}}});
assert.equal(badAuditState.status,400,'employee audit-state command must reject unknown fields');
const staleLeaseAuditState=await call({operation:'operational-commit',uid:uidA,sessionId:stale.sessionId,generation:stale.generation,event:{...auditStateMutation,eventId:'employee-audit-state-0004'}});
assert.equal(staleLeaseAuditState.status,409,'stale SPV session must not enqueue employee audit-state mutations');
const auditStateMutation2={...auditStateMutation,eventId:'employee-audit-state-0005',payload:{...auditStateMutation.payload,expectedRevision:2,state:{...auditStateMutation.payload.state,dirtyCount:3,areaFindings:[{...auditStateMutation.payload.state.areaFindings[0],ledgerStatus:'committed',ledgerDelta:-10}],areaImprovements:[{...auditStateMutation.payload.state.areaImprovements[0],ledgerStatus:'committed',ledgerDelta:5}]}}};
const auditStateQueued2=await call({operation:'operational-commit',uid:uidA,sessionId:afterResetLease.body.sessionId,generation:afterResetLease.body.generation,event:auditStateMutation2});
assert.equal(auditStateQueued2.status,200,'next audit-state revision may queue before the previous projection is acknowledged');
const pendingAuditItems=(await call({operation:'operations-outbox-read'})).body.items;
assert.equal(pendingAuditItems.length,3,'all accepted employee audit-state revisions must remain durable until projected');
assert.deepEqual(pendingAuditItems.map(item=>item.event.payload.revision),[1,2,3],'operational outbox must preserve accepted revision order for consecutive employee audit mutations');
assert.ok(pendingAuditItems[0].outbox.sequence<pendingAuditItems[1].outbox.sequence,'operational outbox must expose monotonically increasing acceptance sequence');
assert.equal((await call({operation:'operations-outbox-ack',eventId:auditStateMutation.eventId})).status,200);
assert.equal((await call({operation:'operations-outbox-ack',eventId:'employee-audit-commit-0001'})).status,200);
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

const areaLease=await call({operation:'claim',uid:uidA});
const employeeBalanceBeforeArea=Number(await storage.get('ledger:balance:EMP001')||0);
const areaBrandEvent={eventId:'area-audit-brand-0001',employeeId:'EMP001',type:'audit_area',scoreDate,division:'Fashion',brand:'Brand A',severity:'ringan',attributionScope:'brand',delta:999};
const brandAreaCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:areaLease.body.sessionId,generation:areaLease.body.generation,event:areaBrandEvent});
assert.equal(brandAreaCommit.status,200,'brand-attributed Area Audit must be accepted');
assert.ok(brandAreaCommit.body.event.delta<0,'Area Audit deduction must be derived by the server, not the browser');
assert.equal(brandAreaCommit.body.event.attributionScope,'brand');
assert.match(brandAreaCommit.body.event.teamId,/^team-[a-f0-9]{64}$/);
assert.equal(brandAreaCommit.body.event.balanceAfter,employeeBalanceBeforeArea,'brand attribution must retain the employee balance unchanged');
assert.equal(brandAreaCommit.body.teamBalance,brandAreaCommit.body.event.delta,'brand attribution must update the independent team balance');
assert.equal(await storage.get('ledger:balance:EMP001'),employeeBalanceBeforeArea,'brand attribution must leave employee balance unchanged');
assert.equal(await storage.get('ledger:team:balance:'+brandAreaCommit.body.event.teamId),brandAreaCommit.body.event.delta);
assert.equal(brandAreaCommit.body.event.teamLedgerVersion,1,'first Brand/Team event must receive team sequence 1');
assert.equal(brandAreaCommit.body.event.teamBalanceAfter,brandAreaCommit.body.event.delta,'committed event must carry the authoritative lifetime team balance');
assert.equal(brandAreaCommit.body.event.teamDailyBalanceAfter,brandAreaCommit.body.event.delta,'committed event must carry the authoritative daily team balance');
const areaBrandImprovement={eventId:'area-improve-brand-0001',employeeId:'EMP001',type:'area_improvement',scoreDate,division:'Fashion',brand:'Brand A',attributionScope:'brand',delta:-999};
const brandImprovementCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:areaLease.body.sessionId,generation:areaLease.body.generation,event:areaBrandImprovement});
assert.equal(brandImprovementCommit.status,200,'brand-attributed Area Improvement must be accepted');
assert.equal(brandImprovementCommit.body.event.delta,5,'Brand/Team Area Improvement must use the server-owned reward');
assert.equal(brandImprovementCommit.body.event.teamId,brandAreaCommit.body.event.teamId,'same division and brand must resolve to the same team ledger');
assert.equal(brandImprovementCommit.body.event.teamLedgerVersion,2,'second Brand/Team event must advance the team sequence');
assert.equal(brandImprovementCommit.body.event.teamBalanceAfter,brandAreaCommit.body.event.delta+5,'team lifetime balance must include both committed events');
assert.equal(brandImprovementCommit.body.event.teamDailyBalanceAfter,brandAreaCommit.body.event.delta+5,'team daily balance must include both committed events');
assert.equal(await storage.get('ledger:team:sequence:'+brandAreaCommit.body.event.teamId),2,'team sequence must be persisted atomically');
assert.equal(await storage.get('ledger:team:balance:'+brandAreaCommit.body.event.teamId),brandImprovementCommit.body.event.teamBalanceAfter);
assert.equal(await storage.get('ledger:team:daily-balance:'+brandAreaCommit.body.event.teamId+':'+scoreDate),brandImprovementCommit.body.event.teamDailyBalanceAfter);
const brandOutbox=(await call({operation:'outbox-read'})).body.items.filter(item=>[areaBrandEvent.eventId,areaBrandImprovement.eventId].includes(item.event.eventId));
assert.equal(brandOutbox.length,2,'both Brand/Team events must be durably queued for the Firebase projector');
assert.deepEqual(brandOutbox.map(item=>item.event.teamLedgerVersion),[1,2],'projector outbox must preserve authoritative team sequence');
assert.deepEqual(brandOutbox.map(item=>item.event.teamBalanceAfter),[brandAreaCommit.body.event.delta,brandImprovementCommit.body.event.teamBalanceAfter],'outbox must carry the exact committed team balances');
const brandImprovementReplay=await call({operation:'ledger-commit',uid:uidA,sessionId:areaLease.body.sessionId,generation:areaLease.body.generation,event:areaBrandImprovement});
assert.equal(brandImprovementReplay.status,200,'identical Brand/Team improvement retry must be idempotent');
assert.equal(brandImprovementReplay.body.duplicate,true);
assert.equal(brandImprovementReplay.body.event.teamLedgerVersion,2,'replay must not allocate another team sequence');
assert.equal(await storage.get('ledger:team:sequence:'+brandAreaCommit.body.event.teamId),2,'replay must not increment the team sequence');
const areaIndividualReward={eventId:'area-improve-indiv-0001',employeeId:'EMP001',type:'area_improvement',scoreDate,division:'Fashion',brand:'Brand A',attributionScope:'individual',delta:-999};
const individualAreaCommit=await call({operation:'ledger-commit',uid:uidA,sessionId:areaLease.body.sessionId,generation:areaLease.body.generation,event:areaIndividualReward});
assert.equal(individualAreaCommit.status,200,'individual-attributed Area Improvement must be accepted');
assert.equal(individualAreaCommit.body.event.delta,5,'Area Improvement reward must be derived by the server');
assert.equal(individualAreaCommit.body.balance,employeeBalanceBeforeArea+5,'individual attribution must update only employee balance');
assert.equal(individualAreaCommit.body.teamBalance,null,'individual attribution must not update team balance');
assert.equal(await storage.get('ledger:team:balance:'+brandAreaCommit.body.event.teamId),brandImprovementCommit.body.event.teamBalanceAfter,'individual attribution must leave the latest Brand/Team balance unchanged');
const missingAreaAttribution=await call({operation:'ledger-commit',uid:uidA,sessionId:areaLease.body.sessionId,generation:areaLease.body.generation,event:{...areaBrandEvent,eventId:'area-audit-missing-0001',attributionScope:''}});
assert.equal(missingAreaAttribution.status,400,'Area events must require explicit attribution choice');


// Operational projector reads must scan every page, not silently strand rows after 1,000.
for(let i=0;i<1005;i++){
  const eventId='bulk-operation-'+String(i).padStart(4,'0');
  storage.data.set('operation:outbox:'+eventId,{eventId,status:'pending',createdAt:3000+i,sequence:2000+i});
  storage.data.set('operation:event:'+eventId,{eventId,command:'append_operational_log',createdAt:3000+i,operationSequence:2000+i,payload:{}});
}
const bulkOperations=await call({operation:'operations-outbox-read'});
assert.equal(bulkOperations.status,200);
assert.equal(bulkOperations.body.items.filter(item=>item.event.eventId.startsWith('bulk-operation-')).length,1005,
  'operational projector read must include pending events beyond the first 1,000 storage rows');
assert.equal(bulkOperations.body.hasMore,false,'full operational outbox scan must not report an unprocessed page');


// A delayed earlier mutation must block later ready mutations to preserve global revision order.
const orderedDeferredId='ordered-operation-deferred-0001';
const orderedLaterId='ordered-operation-ready-0001';
const orderedNow=Date.now();
storage.data.set('operation:outbox:'+orderedDeferredId,{eventId:orderedDeferredId,status:'pending',createdAt:orderedNow,sequence:1,nextAttemptAt:orderedNow+60_000});
storage.data.set('operation:event:'+orderedDeferredId,{eventId:orderedDeferredId,command:'append_operational_log',createdAt:orderedNow,operationSequence:1,payload:{}});
storage.data.set('operation:outbox:'+orderedLaterId,{eventId:orderedLaterId,status:'pending',createdAt:orderedNow+1,sequence:2});
storage.data.set('operation:event:'+orderedLaterId,{eventId:orderedLaterId,command:'append_operational_log',createdAt:orderedNow+1,operationSequence:2,payload:{}});
const blockedOrderedRead=await call({operation:'operations-outbox-read'});
assert.equal(blockedOrderedRead.body.items.some(item=>item.event.eventId===orderedLaterId),false,
  'a later ready mutation must not overtake an earlier mutation in retry backoff');
const restoreClock=Date.now;
Date.now=()=>orderedNow+60_000;
const resumedOrderedRead=await call({operation:'operations-outbox-read'});
Date.now=restoreClock;
const orderedIds=resumedOrderedRead.body.items.filter(item=>[orderedDeferredId,orderedLaterId].includes(item.event.eventId)).map(item=>item.event.eventId);
assert.deepEqual(orderedIds,[orderedDeferredId,orderedLaterId],
  'deferred mutation and later mutation must resume in global acceptance order');

Date.now=originalClock;
