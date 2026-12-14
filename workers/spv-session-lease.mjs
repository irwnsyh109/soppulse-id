const LEASE_TTL_MS = 5 * 60 * 1000;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{20,128}$/;
function response(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});}
function sameLease(lease,input,now){return !!lease&&lease.status==='active'&&lease.sessionId===input.sessionId&&Number(lease.generation)===Number(input.generation)&&Number(lease.expiresAt)>now;}
export class SpvSessionLease {
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  async fetch(request){
    if(request.method!=='POST')return response({ok:false,error:'Method not allowed'},405);
    let input;
    try{const raw=await request.text();if(raw.length>2048)return response({ok:false,error:'Payload too large'},413);input=JSON.parse(raw||'{}');}
    catch(_){return response({ok:false,error:'Invalid JSON'},400);}
    const operation=String(input.operation||''),now=Date.now();
    if(operation==='claim'){
      const result=await this.ctx.storage.transaction(async txn=>{
        const current=await txn.get('lease'),generation=Math.max(0,Number(current?.generation)||0)+1;
        const next={status:'active',sessionId:crypto.randomUUID().replace(/-/g,''),generation,createdAt:now,lastSeenAt:now,expiresAt:now+LEASE_TTL_MS};
        await txn.put('lease',next);return next;
      });
      return response({ok:true,sessionId:result.sessionId,generation:result.generation,expiresAt:result.expiresAt,serverTime:now});
    }
    if(!SESSION_ID_RE.test(String(input.sessionId||''))||!Number.isSafeInteger(Number(input.generation))||Number(input.generation)<1)return response({ok:false,error:'Invalid session tuple'},400);
    if(['heartbeat','check','release'].includes(operation)){
      const result=await this.ctx.storage.transaction(async txn=>{
        const current=await txn.get('lease');if(!sameLease(current,input,now))return {active:false};
        if(operation==='heartbeat'){const next={...current,lastSeenAt:now,expiresAt:now+LEASE_TTL_MS};await txn.put('lease',next);return {active:true,expiresAt:next.expiresAt};}
        if(operation==='release'){await txn.put('lease',{...current,status:'released',releasedAt:now,expiresAt:now});return {active:false,released:true};}
        return {active:true,expiresAt:current.expiresAt};
      });
      if(!result.active&&operation!=='release')return response({ok:false,active:false,error:'SPV session is no longer active'},409);
      return response({ok:true,...result,serverTime:now});
    }
    return response({ok:false,error:'Unknown operation'},404);
  }
}
