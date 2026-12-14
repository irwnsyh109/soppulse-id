import assert from 'node:assert/strict';
import { applyLedgerTransaction } from '../workers/ledger-transaction-model.mjs';

class MemoryStorage {
  data=new Map(); lock=Promise.resolve();
  async transaction(fn){
    let release; const previous=this.lock;
    this.lock=new Promise(resolve=>{release=resolve;}); await previous;
    const snapshot=new Map(this.data);
    const tx={get:async k=>structuredClone(snapshot.get(k)),put:async(k,v)=>snapshot.set(k,structuredClone(v))};
    try { const result=await fn(tx); this.data=snapshot; return result; }
    finally { release(); }
  }
}
const storage=new MemoryStorage(), now=Date.now();
const lease={status:'active',sessionId:'s'.repeat(32),generation:4,expiresAt:now+60000};
await storage.transaction(tx=>tx.put('lease:spv-user-12345678',lease));
const base={eventId:'event_000000000001',employeeId:'EMP001',delta:5,type:'individual_audit_reward',actorUid:'spv-user-12345678',sessionId:lease.sessionId,generation:4,auditSessionId:'audit_session_001'};
const apply=input=>storage.transaction(tx=>applyLedgerTransaction(tx,input,now));

const first=await apply(base);
assert.equal(first.balance,5); assert.equal(first.duplicate,false);
const duplicate=await apply(base);
assert.equal(duplicate.balance,5); assert.equal(duplicate.duplicate,true);
await assert.rejects(()=>apply({...base,delta:6}),{status:409});
assert.equal(storage.data.get('ledger:balance:EMP001'),5);
assert.ok(storage.data.has('ledger:outbox:'+base.eventId));

const negative={...base,eventId:'event_000000000002',type:'pop_quiz_wrong',delta:-8,auditSessionId:null};
const area={...base,eventId:'event_000000000003',type:'audit_area',delta:-3,teamId:'TEAM-A',auditSessionId:null};
const [n,a]=await Promise.all([apply(negative),apply(area)]);
assert.equal(n.balance,-3); assert.equal(a.balance,-6);
assert.equal(storage.data.get('ledger:balance:EMP001'),-6,'net balance includes negative values');

await assert.rejects(()=>apply({...base,eventId:'event_000000000004',type:'spv_appreciation',delta:2,auditSessionId:null}),/reason and evidence/);
await assert.rejects(()=>apply({...base,eventId:'event_000000000005',type:'audit_area',teamId:null}),/team attribution/);

await storage.transaction(tx=>tx.put('lease:spv-user-12345678',{...lease,generation:5,sessionId:'n'.repeat(32)}));
await assert.rejects(()=>apply({...base,eventId:'event_000000000006'}),{status:409});
console.log('Ledger transaction model tests passed: idempotency, payload conflict, concurrent net updates, negative balances, type constraints, outbox and stale-session fencing.');
