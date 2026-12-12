import assert from 'node:assert/strict';
import { OperationalStore } from '../workers/operational-store.mjs';
class MemoryStorage {
  data=new Map();lock=Promise.resolve();
  async get(k){return structuredClone(this.data.get(k));}
  async list({prefix='',limit=100}={}){return new Map([...this.data.entries()].filter(([k])=>k.startsWith(prefix)).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit).map(([k,v])=>[k,structuredClone(v)]));}
  async transaction(fn){let release;const prior=this.lock;this.lock=new Promise(r=>release=r);await prior;const snapshot=new Map(this.data);
    const tx={get:async k=>structuredClone(snapshot.get(k)),put:async(k,v)=>snapshot.set(k,structuredClone(v))};
    try{const value=await fn(tx);this.data=snapshot;return value;}finally{release();}}
}
const storage=new MemoryStorage(),object=new OperationalStore({storage},{});
const call=async payload=>{const res=await object.fetch(new Request('https://operational-store.internal/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}));return {status:res.status,body:await res.json()};};
const uidA='spv-user-12345678',uidB='spv-user-87654321';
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
const event={eventId:'quiz-event-00000001',employeeId:'EMP001',type:'pop_quiz_session',passCount:1,failCount:2,question:'SOP kasir',delta:9999};
const quizRules={quizPass:5,quizFail:-5};
const commit=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event,quizRules});
assert.equal(commit.status,200);assert.equal(commit.body.balance,-5);assert.equal(commit.body.event.delta,-5);assert.equal(commit.body.event.correctDelta,5);assert.equal(commit.body.event.wrongDelta,-10);assert.equal(commit.body.duplicate,false);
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
const invalidQuiz=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'quiz-event-00000004',passCount:51,failCount:0},quizRules});
assert.equal(invalidQuiz.status,400,'Pop Quiz counts must be bounded');
const auditMissingTeam=await call({operation:'ledger-commit',uid:uidA,sessionId:winner.sessionId,generation:winner.generation,event:{...event,eventId:'audit-event-00000001',type:'audit_area',delta:-5}});
assert.equal(auditMissingTeam.status,400,'Audit Area requires team attribution');
assert.equal((await call({operation:'claim',uid:'bad'})).status,400);
assert.equal((await object.fetch(new Request('https://operational-store.internal/session',{method:'GET'}))).status,405);
console.log('OperationalStore Durable Object tests passed: shared coordinator, per-UID leases, simultaneous claims, stale fencing and release isolation.');
