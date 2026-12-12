import assert from 'node:assert/strict';
import { claimSpvSession, heartbeatSpvSession } from '../workers/operational-store-model.mjs';
import { applyLedgerTransaction } from '../workers/ledger-transaction-model.mjs';
class MemoryStorage {
  data=new Map();lock=Promise.resolve();
  async transaction(fn){let release;const prior=this.lock;this.lock=new Promise(r=>release=r);await prior;const snapshot=new Map(this.data);
    const tx={get:async k=>structuredClone(snapshot.get(k)),put:async(k,v)=>snapshot.set(k,structuredClone(v))};
    try{const result=await fn(tx);this.data=snapshot;return result;}finally{release();}}
}
const store=new MemoryStorage(),now=Date.now();
const [spvA,spvB]=await Promise.all([
  store.transaction(tx=>claimSpvSession(tx,'spv-user-12345678','a'.repeat(32),now)),
  store.transaction(tx=>claimSpvSession(tx,'spv-user-87654321','b'.repeat(32),now))
]);
assert.equal(spvA.generation,1);assert.equal(spvB.generation,1);
const [spvANext,spvAStale]=await Promise.all([
  store.transaction(tx=>claimSpvSession(tx,'spv-user-12345678','c'.repeat(32),now+1)),
  Promise.resolve(spvA)
]);
assert.equal(spvANext.generation,2);
await assert.rejects(()=>store.transaction(tx=>heartbeatSpvSession(tx,spvAStale.uid,spvAStale.sessionId,spvAStale.generation,now+2)),{status:409});
const event=(uid,sessionId,eventId,delta)=>({eventId,employeeId:'EMP-SHARED',delta,type:delta<0?'pop_quiz_wrong':'point_adjustment',actorUid:uid,sessionId,generation:uid==='spv-user-12345678'?2:1,reason:'uji konkurensi'});
const apply=input=>store.transaction(tx=>applyLedgerTransaction(tx,input,now+10));
const [one,two]=await Promise.all([
  apply(event(spvANext.uid,spvANext.sessionId,'event_concurrent_0001',7)),
  apply(event(spvB.uid,spvB.sessionId,'event_concurrent_0002',-4))
]);
assert.deepEqual([one.balance,two.balance].sort((a,b)=>a-b),[3,7]);
assert.equal(store.data.get('ledger:balance:EMP-SHARED'),3);
await assert.rejects(()=>apply({...event(spvAStale.uid,spvAStale.sessionId,'event_stale_000001',5),generation:spvAStale.generation}),{status:409});
console.log('OperationalStore model tests passed: separate SPV leases, same-employee concurrent ledger writes, generation fencing and shared balance serialization.');
