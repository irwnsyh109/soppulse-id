// Testable transaction primitives for a future store-scoped OperationalStore Durable Object.
// Not imported by the deployed Worker and not a production endpoint.
const UID_RE=/^[A-Za-z0-9_-]{8,128}$/;
const SESSION_RE=/^[A-Za-z0-9_-]{20,128}$/;
export const OPERATIONAL_LEASE_TTL_MS=5*60*1000;
export async function claimSpvSession(txn,uid,sessionId,now=Date.now()){
  const actorUid=String(uid||''),id=String(sessionId||'');
  if(!UID_RE.test(actorUid))throw Object.assign(new Error('Invalid SPV UID'),{status:400});
  if(!SESSION_RE.test(id))throw Object.assign(new Error('Invalid session id'),{status:400});
  const key='lease:'+actorUid,current=await txn.get(key);
  const generation=Math.max(0,Number(current?.generation)||0)+1;
  const lease={status:'active',uid:actorUid,sessionId:id,generation,createdAt:now,lastSeenAt:now,expiresAt:now+OPERATIONAL_LEASE_TTL_MS};
  await txn.put(key,lease);
  return lease;
}
export async function heartbeatSpvSession(txn,uid,sessionId,generation,now=Date.now()){
  const actorUid=String(uid||''),key='lease:'+actorUid,current=await txn.get(key);
  if(!current||current.status!=='active'||current.sessionId!==sessionId||Number(current.generation)!==Number(generation)||Number(current.expiresAt)<=now)
    throw Object.assign(new Error('SPV session is no longer active'),{status:409});
  const next={...current,lastSeenAt:now,expiresAt:now+OPERATIONAL_LEASE_TTL_MS};
  await txn.put(key,next);return next;
}
