import assert from 'node:assert/strict';
import {createCorrectiveAction,transitionCorrectiveAction,listCorrectiveActions} from '../workers/corrective-action-model.mjs';
class Txn{
  data=new Map();
  async get(k){return structuredClone(this.data.get(k));}
  async put(k,v){this.data.set(k,structuredClone(v));}
  async list({prefix='',limit=100}={}){return new Map([...this.data.entries()].filter(([k])=>k.startsWith(prefix)).slice(0,limit).map(([k,v])=>[k,structuredClone(v)]));}
}
const txn=new Txn(),now=Date.parse('2026-12-25T03:00:00Z');
const sourceFindingId='finding-source-0001',actionId='corrective-action-0001',teamId='team-fashion';
txn.data.set('operation:audit-finding:'+sourceFindingId,{id:sourceFindingId,teamId,status:'open'});
const create={eventId:'create-action-event-0001',actionId,sourceFindingId,teamId,assignedEmployeeId:'EMP001',title:'Perbaiki display meja depan',description:'Susun ulang produk sesuai standar visual merchandising.',priority:'high',dueAt:now+86400000,actorUid:'spv-user-12345678',actorRole:'spv'};
const created=await createCorrectiveAction(txn,create,now);
assert.equal(created.action.status,'open');
assert.equal((await createCorrectiveAction(txn,create,now)).duplicate,true,'creation retries must be idempotent');
await assert.rejects(()=>createCorrectiveAction(txn,{...create,eventId:'create-action-event-0002',teamId:'team-other'},now),{status:404});
const start=await transitionCorrectiveAction(txn,{eventId:'start-action-event-0001',actionId,status:'in_progress',actorUid:'employee-user-12345678',actorRole:'employee',employeeId:'EMP001',note:'Mulai perbaikan'},now+1000);
assert.equal(start.action.status,'in_progress');
await assert.rejects(()=>transitionCorrectiveAction(txn,{eventId:'wrong-owner-event-0001',actionId,status:'submitted',actorUid:'employee-user-87654321',actorRole:'employee',employeeId:'EMP002',note:'Selesai',evidence:{label:'Foto',locator:'https://example.com/evidence.jpg',mimeType:'image/jpeg',size:1000}},now+2000),{status:403});
const submitted=await transitionCorrectiveAction(txn,{eventId:'submit-action-event-0001',actionId,status:'submitted',actorUid:'employee-user-12345678',actorRole:'employee',employeeId:'EMP001',note:'Perbaikan selesai',evidence:{label:'Foto display',locator:'https://example.com/evidence.jpg',mimeType:'image/jpeg',size:1000}},now+3000);
assert.equal(submitted.action.evidence.length,1);
const verified=await transitionCorrectiveAction(txn,{eventId:'verify-action-event-0001',actionId,status:'verified',actorUid:'spv-user-12345678',actorRole:'spv',teamId,note:'Hasil sesuai standar'},now+4000);
assert.equal(verified.action.status,'verified');
assert.equal(verified.action.history.length,4,'every lifecycle transition must append immutable history');
assert.equal((await transitionCorrectiveAction(txn,{eventId:'verify-action-event-0001',actionId,status:'verified',actorUid:'spv-user-12345678',actorRole:'spv',teamId,note:'Hasil sesuai standar'},now+5000)).duplicate,true);
assert.equal((await listCorrectiveActions(txn,{teamId})).length,1);
await assert.rejects(()=>transitionCorrectiveAction(txn,{eventId:'reopen-action-event-0001',actionId,status:'in_progress',actorUid:'employee-user-12345678',actorRole:'employee',employeeId:'EMP001',note:'Ubah lagi'},now+6000),{status:403});
console.log('Corrective Action model tests passed: source linkage, assignment, evidence metadata, role-bound lifecycle, idempotency and append-only history.');
