import assert from 'node:assert/strict';
import { SpvSessionLease } from '../workers/spv-session-lease.mjs';

class MemoryStorage {
  data = new Map();
  lock = Promise.resolve();
  async get(key){return this.data.get(key);}
  async put(key,value){this.data.set(key,structuredClone(value));}
  async transaction(fn){
    let release;
    const previous=this.lock;
    this.lock=new Promise(resolve=>{release=resolve;});
    await previous;
    try {
      const tx={get:async k=>this.data.has(k)?structuredClone(this.data.get(k)):undefined,put:async(k,v)=>this.data.set(k,structuredClone(v))};
      return await fn(tx);
    } finally {release();}
  }
}
const storage=new MemoryStorage();
const object=new SpvSessionLease({storage},{});
const call=async payload=>{
  const res=await object.fetch(new Request('https://lease.internal',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}));
  return {status:res.status,body:await res.json()};
};

const [a,b]=await Promise.all([call({operation:'claim'}),call({operation:'claim'})]);
assert.equal(a.status,200);assert.equal(b.status,200);
assert.notEqual(a.body.sessionId,b.body.sessionId);
assert.notEqual(a.body.generation,b.body.generation);
const older=a.body.generation<b.body.generation?a.body:b.body;
const newer=a.body.generation>b.body.generation?a.body:b.body;
assert.equal((await call({operation:'check',...older})).status,409);
assert.equal((await call({operation:'heartbeat',...older})).status,409);
assert.equal((await call({operation:'release',...older})).status,200);
assert.equal((await call({operation:'check',...newer})).status,200);
assert.equal((await call({operation:'heartbeat',...newer})).status,200);
assert.equal((await call({operation:'release',...newer})).body.released,true);
assert.equal((await call({operation:'check',...newer})).status,409);
assert.equal((await call({operation:'claim',sessionId:'bad'})).status,200);
assert.equal((await call({operation:'heartbeat',sessionId:'x',generation:1})).status,400);
assert.equal((await object.fetch(new Request('https://lease.internal',{method:'GET'}))).status,405);
console.log('SPV session lease tests passed: concurrent claims, fencing generations, stale heartbeat/release rejection, active check and release.');
