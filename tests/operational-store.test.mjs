import assert from 'node:assert/strict';
import { OperationalStore } from '../workers/operational-store.mjs';
class MemoryStorage {
  data=new Map();lock=Promise.resolve();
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
assert.equal((await call({operation:'claim',uid:'bad'})).status,400);
assert.equal((await object.fetch(new Request('https://operational-store.internal/session',{method:'GET'}))).status,405);
console.log('OperationalStore Durable Object tests passed: shared coordinator, per-UID leases, simultaneous claims, stale fencing and release isolation.');
