const LEASE_TTL_MS=5*60*1000;
const UID_RE=/^[A-Za-z0-9_-]{8,128}$/;
const SESSION_RE=/^[A-Za-z0-9_-]{20,128}$/;
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});}
function validTuple(current,input,now){return !!current&&current.status==='active'&&current.sessionId===input.sessionId&&Number(current.generation)===Number(input.generation)&&Number(current.expiresAt)>now;}
export class OperationalStore {
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  async fetch(request){
    if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
    let input;try{const raw=await request.text();if(raw.length>2048)return json({ok:false,error:'Payload too large'},413);input=JSON.parse(raw||'{}');}catch(_){return json({ok:false,error:'Invalid JSON'},400);}
    const uid=String(input.uid||''),operation=String(input.operation||''),now=Date.now();
    if(!UID_RE.test(uid))return json({ok:false,error:'Invalid verified UID'},400);
    const key='lease:'+uid;
    if(operation==='claim'){
      const lease=await this.ctx.storage.transaction(async txn=>{
        const current=await txn.get(key),generation=Math.max(0,Number(current?.generation)||0)+1;
        const next={status:'active',uid,sessionId:crypto.randomUUID().replace(/-/g,''),generation,createdAt:now,lastSeenAt:now,expiresAt:now+LEASE_TTL_MS};
        await txn.put(key,next);return next;
      });
      return json({ok:true,sessionId:lease.sessionId,generation:lease.generation,expiresAt:lease.expiresAt,serverTime:now});
    }
    const sessionId=String(input.sessionId||''),generation=Number(input.generation);
    if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1)return json({ok:false,error:'Invalid session tuple'},400);
    if(!['heartbeat','check','release'].includes(operation))return json({ok:false,error:'Unknown operation'},404);
    const result=await this.ctx.storage.transaction(async txn=>{
      const current=await txn.get(key);if(!validTuple(current,{sessionId,generation},now))return {active:false};
      if(operation==='heartbeat'){const next={...current,lastSeenAt:now,expiresAt:now+LEASE_TTL_MS};await txn.put(key,next);return {active:true,expiresAt:next.expiresAt};}
      if(operation==='release'){await txn.put(key,{...current,status:'released',releasedAt:now,expiresAt:now});return {active:false,released:true};}
      return {active:true,expiresAt:current.expiresAt};
    });
    if(!result.active&&operation!=='release')return json({ok:false,active:false,error:'SPV session is no longer active'},409);
    return json({ok:true,...result,serverTime:now});
  }
}
