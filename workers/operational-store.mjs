import {deriveQuizDelta,normalizeQuizRules,normalizeOnlineQuiz} from './quiz-scoring.mjs';
import {normalizeAuditEvidence} from './audit-evidence-model.mjs';
const LEASE_TTL_MS=5*60*1000;
const UID_RE=/^[A-Za-z0-9_-]{8,128}$/;
const SESSION_RE=/^[A-Za-z0-9_-]{20,128}$/;
const AUDIT_KEYS=['grooming','uniform','hygiene','posture'];
async function teamLedgerId(division,brand){const normalized=[division,brand].map(value=>String(value||'').trim().toLocaleLowerCase('id-ID'));const bytes=new TextEncoder().encode(JSON.stringify(normalized));const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));return 'team-'+[...digest].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
function currentWibScoreDate(now=Date.now()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));}
function isWibStoreClosedByClock(now=Date.now()){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now));const hour=Number(parts.find(part=>part.type==='hour')?.value),minute=Number(parts.find(part=>part.type==='minute')?.value);return Number.isInteger(hour)&&Number.isInteger(minute)&&hour*60+minute>=23*60+59;}
function normalizeIndividualAudit(rawPrevious,rawValues,rawReasons){
  if(!rawPrevious||typeof rawPrevious!=='object'||Array.isArray(rawPrevious)||!rawValues||typeof rawValues!=='object'||Array.isArray(rawValues)||!rawReasons||typeof rawReasons!=='object'||Array.isArray(rawReasons))throw Object.assign(new Error('Individual Audit requires previous values, changed values and reasons'),{status:400});
  const previous={};
  for(const key of AUDIT_KEYS){const value=Number(rawPrevious[key]);if(!Number.isInteger(value)||![0,-5,-10,-15].includes(value))throw Object.assign(new Error('Invalid previous Individual Audit value: '+key),{status:400});previous[key]=value;}
  if(Object.keys(rawPrevious).some(k=>!AUDIT_KEYS.includes(k)))throw Object.assign(new Error('Unknown previous Individual Audit aspect'),{status:400});
  const values={},reasons={};
  const changed=Object.keys(rawValues);
  if(!changed.length||changed.some(k=>!AUDIT_KEYS.includes(k)))throw Object.assign(new Error('Invalid Individual Audit changed aspects'),{status:400});
  for(const key of changed){
    const value=Number(rawValues[key]),reason=String(rawReasons[key]||'').trim().slice(0,240);
    if(!Number.isInteger(value)||![0,-5,-10,-15].includes(value))throw Object.assign(new Error('Invalid Individual Audit value: '+key),{status:400});
    if(value===previous[key])throw Object.assign(new Error('Individual Audit event contains an unchanged aspect'),{status:400});
    if(!reason)throw Object.assign(new Error('Individual Audit reason required: '+key),{status:400});
    values[key]=value;reasons[key]=reason;
  }
  if(Object.keys(rawReasons).length!==changed.length||Object.keys(rawReasons).some(k=>!changed.includes(k)))throw Object.assign(new Error('Individual Audit reasons must match changed aspects'),{status:400});
  const delta=changed.reduce((sum,key)=>sum+(values[key]-previous[key]),0);
  return {previous,values,reasons,delta};
}
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});}
function validTuple(current,input,now){return !!current&&current.status==='active'&&current.sessionId===input.sessionId&&Number(current.generation)===Number(input.generation)&&Number(current.expiresAt)>now;}
export class OperationalStore {
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  async fetch(request){
    if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
    let input;try{const raw=await request.text();if(raw.length>2048)return json({ok:false,error:'Payload too large'},413);input=JSON.parse(raw||'{}');}catch(_){return json({ok:false,error:'Invalid JSON'},400);}
    const uid=String(input.uid||''),operation=String(input.operation||''),now=Date.now();
    // Projector-only operations are reachable solely through the parent Worker
    // after its dedicated secret check. Never expose the DO binding directly.
    if(operation==='projector-lock-acquire'){
      const lockId=String(input.lockId||'');
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(lockId))return json({ok:false,error:'Invalid projector lock identity'},400);
      const ttl=Math.min(20*60*1000,Math.max(60*1000,Number(input.ttlMs)||16*60*1000));
      const result=await this.ctx.storage.transaction(async txn=>{
        const reset=await txn.get('ledger:reset:zero-baseline:v1');
        if(reset?.status==='in_progress')return {resetInProgress:true};
        const current=await txn.get('projector:coordinator-lock');
        if(current&&Number(current.expiresAt)>now)return {locked:true,expiresAt:current.expiresAt};
        const lock={lockId,acquiredAt:now,expiresAt:now+ttl};
        await txn.put('projector:coordinator-lock',lock);
        return {acquired:true,lock};
      });
      if(result.resetInProgress)return json({ok:false,error:'Score reset is in progress; projector is paused'},423);
      if(result.locked)return json({ok:false,error:'Another projector run owns the coordinator lock',lockExpiresAt:result.expiresAt},409);
      return json({ok:true,lock:result.lock,serverTime:now});
    }
    if(operation==='projector-lock-release'){
      const lockId=String(input.lockId||'');
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(lockId))return json({ok:false,error:'Invalid projector lock identity'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const current=await txn.get('projector:coordinator-lock');
        if(!current)return {released:true,alreadyReleased:true};
        if(current.lockId!==lockId)return {conflict:true};
        await txn.delete('projector:coordinator-lock');
        return {released:true,alreadyReleased:false};
      });
      if(result.conflict)return json({ok:false,error:'Projector lock is owned by another run'},409);
      return json({ok:true,...result,serverTime:now});
    }
    if(operation==='ledger-reset'){
      const result=await this.ctx.storage.transaction(async txn=>{
        const markerKey='ledger:reset:zero-baseline:v1',marker=await txn.get(markerKey);
         if(marker?.status==='completed')return {alreadyReset:true,marker};
         const projectorLock=await txn.get('projector:coordinator-lock');
         if(projectorLock&&Number(projectorLock.expiresAt)>now)return {projectorRunning:true,lockExpiresAt:projectorLock.expiresAt};
         const hasPendingOutbox=async prefix=>{
           let cursor;
           while(true){
             const options={prefix,limit:1000};if(cursor)options.startAfter=cursor;
             const rows=await txn.list(options);
             for(const row of rows.values())if(row?.status==='pending')return true;
             if(rows.size<1000)return false;
             cursor=[...rows.keys()].at(-1);
           }
         };
         const pendingLedger=await hasPendingOutbox('ledger:outbox:');
         const pendingOperations=await hasPendingOutbox('operation:outbox:');
         if(pendingLedger||pendingOperations)return {projectionPending:true,pendingLedger,pendingOperations};
        
        let deletedLedgerKeys=0,ledgerCursor;
        while(true){
          const options={prefix:'ledger:',limit:1000};
          if(ledgerCursor)options.startAfter=ledgerCursor;
          const ledgerRows=await txn.list(options);
          if(!ledgerRows.size)break;
          const keys=[...ledgerRows.keys()];
          for(const ledgerKey of keys){
            if(ledgerKey!==markerKey){await txn.delete(ledgerKey);deletedLedgerKeys++;}
          }
          ledgerCursor=keys[keys.length-1];
          if(ledgerRows.size<1000)break;
        }
        let deletedLeaseKeys=0,leaseCursor;
        while(true){
          const options={prefix:'lease:',limit:1000};
          if(leaseCursor)options.startAfter=leaseCursor;
          const leaseRows=await txn.list(options);
          if(!leaseRows.size)break;
          const keys=[...leaseRows.keys()];
          for(const leaseKey of keys){await txn.delete(leaseKey);deletedLeaseKeys++;}
          leaseCursor=keys[keys.length-1];
          if(leaseRows.size<1000)break;
        }
        const resetMarker={version:1,status:'in_progress',baseline:0,startedAt:marker?.startedAt||now,lastAttemptAt:now,actorUid:uid,deletedLedgerKeys,deletedLeaseKeys};
        await txn.put(markerKey,resetMarker);
        return {alreadyReset:false,marker:resetMarker};
      });
      if(result.projectorRunning)return json({ok:false,error:'A scheduled projector run is active; retry the zero-score reset after it releases the coordinator lock',lockExpiresAt:result.lockExpiresAt},423);
      if(result.projectionPending)return json({ok:false,error:'Pending server projections must finish before zero-score reset can start',pendingLedger:result.pendingLedger,pendingOperations:result.pendingOperations},423);
      return json({ok:true,alreadyReset:result.alreadyReset===true,reset:result.marker,serverTime:now});
    }
    if(operation==='ledger-reset-complete'){
      const result=await this.ctx.storage.transaction(async txn=>{
        const markerKey='ledger:reset:zero-baseline:v1',marker=await txn.get(markerKey);
        if(!marker)return {missing:true};
        if(marker.status==='completed')return {alreadyCompleted:true,marker};
        if(marker.status!=='in_progress')return {conflict:true};
        const completed={...marker,status:'completed',completedAt:now,completedBy:uid};
        await txn.put(markerKey,completed);
        return {alreadyCompleted:false,marker:completed};
      });
      if(result.missing)return json({ok:false,error:'Zero-baseline reset has not started'},409);
      if(result.conflict)return json({ok:false,error:'Zero-baseline reset state is invalid'},409);
      return json({ok:true,alreadyCompleted:result.alreadyCompleted===true,reset:result.marker,serverTime:now});
    }
    if(operation==='operations-outbox-status'){
      const pending=[];
      let pendingCount=0,pendingApprovalCount=0,failedApprovalCount=0,acknowledgedCount=0,cursor;
      while(true){
        const options={prefix:'operation:outbox:',limit:1000};
        if(cursor)options.startAfter=cursor;
        const rows=await this.ctx.storage.list(options);
        for(const [key,row] of rows){
          if(row?.status==='acknowledged'){acknowledgedCount++;continue;}
          if(row?.status!=='pending')continue;
          pendingCount++;
          const event=await this.ctx.storage.get('operation:event:'+row.eventId);
          if(!event||event.command!=='approve_signup')continue;
          pendingApprovalCount++;
          if(pending.length<100){
            const payload=event.payload||{};
            pending.push({eventId:String(event.eventId||row.eventId||''),command:'approve_signup',createdAt:Number(event.createdAt||row.createdAt||0),sequence:Number(row.sequence||event.operationSequence||0),employeeId:String(payload.employeeId||''),requestedStatus:String(payload.status||''),failureCount:Number(row.failureCount||0),lastFailedAt:Number(row.lastFailedAt||0),nextAttemptAt:Number(row.nextAttemptAt||0),retryDue:Number(row.nextAttemptAt||0)<=now,lastError:String(row.lastError||'').slice(0,200)});
          }
          if(Number(row.failureCount||0)>0)failedApprovalCount++;
        }
        if(rows.size<1000)break;
        cursor=[...rows.keys()].at(-1);
      }
      pending.sort((a,b)=>a.sequence-b.sequence||a.createdAt-b.createdAt||a.eventId.localeCompare(b.eventId));
      return json({ok:true,pendingCount,pendingApprovalCount,failedApprovalCount,pending,acknowledgedCount,serverTime:now});
    }
    if(operation==='operations-outbox-read'){
      const items=[];
      let cursor='';
      while(true){
        const options={prefix:'operation:outbox:',limit:1000};
        if(cursor)options.startAfter=cursor;
        const rows=await this.ctx.storage.list(options);
        for(const row of rows.values()){
          if(row?.status!=='pending')continue;
          const event=await this.ctx.storage.get('operation:event:'+row.eventId);
          if(event)items.push({outbox:row,event});
        }
        if(rows.size<1000)break;
        cursor=[...rows.keys()].at(-1);
      }
      items.sort((a,b)=>Number(a.outbox.sequence||a.event.operationSequence||0)-Number(b.outbox.sequence||b.event.operationSequence||0)||Number(a.event.createdAt)-Number(b.event.createdAt)||String(a.event.eventId).localeCompare(String(b.event.eventId)));
      // Preserve global acceptance order: a delayed earlier mutation blocks later
      // mutations until it is eligible, preventing profile/audit revisions overtaking it.
      const firstDeferred=items.findIndex(item=>Number(item.outbox.nextAttemptAt||0)>now);
      if(firstDeferred>=0)items.splice(firstDeferred);
      return json({ok:true,items,hasMore:false,nextCursor:null,serverTime:now});
    }
    if(operation==='operations-outbox-fail'){
      const eventId=String(input.eventId||''),error=String(input.error||'').replace(/\s+/g,' ').slice(0,200);
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(eventId)||!error)return json({ok:false,error:'Invalid mutation failure details'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const key='operation:outbox:'+eventId,row=await txn.get(key);
        if(!row)return {missing:true};
        if(row.status==='acknowledged')return {acknowledged:true,row};
        if(row.status!=='pending')return {conflict:true};
        const failureCount=Number(row.failureCount||0)+1;
        const retryDelays=[60_000,5*60_000,15*60_000,60*60_000,6*60*60_000];
        const retryDelay=retryDelays[Math.min(failureCount-1,retryDelays.length-1)];
        const next={...row,failureCount,lastFailedAt:now,nextAttemptAt:now+retryDelay,lastError:error};
        await txn.put(key,next);return {row:next};
      });
      if(result.missing)return json({ok:false,error:'Mutation outbox event not found'},404);
      if(result.acknowledged)return json({ok:true,alreadyAcknowledged:true,row:result.row});
      if(result.conflict)return json({ok:false,error:'Mutation outbox event is not pending'},409);
      return json({ok:true,row:result.row,serverTime:now});
    }
    if(operation==='operations-outbox-ack'){
      const eventId=String(input.eventId||'');
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(eventId))return json({ok:false,error:'Invalid mutation event id'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const key='operation:outbox:'+eventId,row=await txn.get(key);
        if(!row)return {missing:true};
        if(row.status==='acknowledged')return {duplicate:true,row};
        if(row.status!=='pending')return {conflict:true};
        const event=await txn.get('operation:event:'+eventId);
        if(event?.command==='delete_employee'){
          const employeeId=String(event.payload?.employeeId||'');
          if(employeeId)await txn.put('ledger:employee-disabled:'+employeeId,{status:'disabled',disabledAt:Number(event.createdAt)||now,eventId});
        }else if(event?.command==='restore_employee'){
          const employeeId=String(event.payload?.employeeId||'');
          if(employeeId)await txn.delete('ledger:employee-disabled:'+employeeId);
        }
        const next={...row,status:'acknowledged',acknowledgedAt:now};
        await txn.put(key,next);return {duplicate:false,row:next};
      });
      if(result.missing)return json({ok:false,error:'Mutation outbox event not found'},404);
      if(result.conflict)return json({ok:false,error:'Mutation outbox event is not pending'},409);
      return json({ok:true,...result,serverTime:now});
    }
    if(operation==='ledger-outbox-status'){
      const pending=[];let pendingCount=0,acknowledgedCount=0,cursor='';
      while(true){
        const options={prefix:'ledger:outbox:',limit:1000};if(cursor)options.startAfter=cursor;
        const rows=await this.ctx.storage.list(options);
        for(const [key,row] of rows){
          if(row?.status==='acknowledged'){acknowledgedCount++;continue;}
          if(row?.status!=='pending')continue;
          pendingCount++;
          const event=await this.ctx.storage.get('ledger:event:'+row.eventId);
          if(event&&pending.length<50)pending.push({
            eventId:String(event.eventId||row.eventId||''),employeeId:String(event.employeeId||''),
            type:String(event.type||''),delta:Number(event.delta||0),scoreDate:String(event.scoreDate||''),
            attributionScope:String(event.attributionScope||'individual'),
            division:String(event.division||''),brand:String(event.brand||''),
            createdAt:Number(event.createdAt||row.createdAt||0),
            ledgerVersion:Number(event.ledgerVersion||0)
          });
        }
        if(rows.size<1000)break;cursor=[...rows.keys()].at(-1);
      }
      pending.sort((a,b)=>a.createdAt-b.createdAt||a.eventId.localeCompare(b.eventId));
      return json({ok:true,pendingCount,acknowledgedCount,pending,hasMore:pendingCount>pending.length,serverTime:now});
    }
    if(operation==='outbox-read'){
      const cursor=input.cursor?String(input.cursor):'';
      const cursorMatch=cursor.match(/^ledger:outbox:([A-Za-z0-9_-]{1,64}):(\\d{16}):([A-Za-z0-9_-]{16,128})$/);
      if(cursor&&!cursorMatch)return json({ok:false,error:'Invalid outbox cursor'},400);
      const after=cursorMatch?{employeeId:cursorMatch[1],version:Number(cursorMatch[2]),eventId:cursorMatch[3]}:null;
      const pending=[];
      let scanCursor='';
      while(true){
        const options={prefix:'ledger:outbox:',limit:1000};
        if(scanCursor)options.startAfter=scanCursor;
        const rows=await this.ctx.storage.list(options);
        if(!rows.size)break;
        for(const row of rows.values()){
          if(row?.status!=='pending')continue;
          const event=await this.ctx.storage.get('ledger:event:'+row.eventId);
          if(event)pending.push({outbox:row,event});
        }
        const keys=[...rows.keys()];
        scanCursor=keys[keys.length-1];
        if(rows.size<1000)break;
      }
      pending.sort((a,b)=>String(a.event.employeeId).localeCompare(String(b.event.employeeId))||Number(a.event.ledgerVersion||0)-Number(b.event.ledgerVersion||0)||String(a.event.eventId).localeCompare(String(b.event.eventId)));
      const remaining=after?pending.filter(item=>String(item.event.employeeId)>after.employeeId||(String(item.event.employeeId)===after.employeeId&&(Number(item.event.ledgerVersion||0)>after.version||(Number(item.event.ledgerVersion||0)===after.version&&String(item.event.eventId)>after.eventId)))):pending;
      const items=remaining.slice(0,100),hasMore=remaining.length>100,last=items[items.length-1];
      const nextCursor=hasMore&&last?'ledger:outbox:'+last.event.employeeId+':'+String(last.event.ledgerVersion).padStart(16,'0')+':'+last.event.eventId:null;
      return json({ok:true,items,hasMore,nextCursor,serverTime:now});
    }
    if(operation==='outbox-ack'){
      const eventId=String(input.eventId||'');
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(eventId))return json({ok:false,error:'Invalid event id'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const outboxKey='ledger:outbox:'+eventId, row=await txn.get(outboxKey);
        if(!row)return {missing:true};
        if(row.status==='acknowledged')return {duplicate:true,row};
        if(row.status!=='pending')return {conflict:true};
        const next={...row,status:'acknowledged',acknowledgedAt:now};
        await txn.put(outboxKey,next);return {duplicate:false,row:next};
      });
      if(result.missing)return json({ok:false,error:'Outbox event not found'},404);
      if(result.conflict)return json({ok:false,error:'Outbox event is not pending'},409);
      return json({ok:true,...result,serverTime:now});
    }
    if(!UID_RE.test(uid))return json({ok:false,error:'Invalid verified UID'},400);
    const key='lease:'+uid;
    if(['audit-evidence-reserve','audit-evidence-release','audit-evidence-attach','audit-evidence-read'].includes(operation)){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation),employeeId=String(input.employeeId||''),eventId=String(input.eventId||''),stage=String(input.stage||''),reservationId=String(input.reservationId||'');
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1||!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!/^[A-Za-z0-9_-]{8,128}$/.test(eventId)||!['before','after'].includes(stage))return json({ok:false,error:'Invalid audit evidence identity or session tuple'},400);
      if(['audit-evidence-reserve','audit-evidence-release','audit-evidence-attach'].includes(operation)&&!/^[A-Za-z0-9_-]{20,80}$/.test(reservationId))return json({ok:false,error:'Invalid evidence reservation identity'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const lease=await txn.get(key);if(!validTuple(lease,{sessionId,generation},now))return {conflict:true};
        const historyKey='operation:employee-audit-state:'+employeeId,state=await txn.get(historyKey);
        let target=null,targetField='',targetStoreKey=historyKey,targetCollection='state',assessment=null;
        if(state){
          for(const field of ['areaFindings','areaImprovements']){
            const rows=Array.isArray(state[field])?state[field]:[];
            const found=rows.find(row=>row.id===eventId);
            if(found){target=found;targetField=field;break;}
          }
        }
        if(!target){
          targetStoreKey='operation:employee-assessment:'+employeeId+':individual_audit';
          assessment=await txn.get(targetStoreKey);
          const rows=Array.isArray(assessment?.history)?assessment.history:[];
          const found=rows.find(row=>row.id===eventId);
          if(found){target=found;targetField='history';targetCollection='assessment';}
        }
        if(!target)return {missing:true};
        const reservationKey='audit-evidence-reservation:'+employeeId+':'+eventId+':'+stage;
        const currentReservation=await txn.get(reservationKey);
        if(operation==='audit-evidence-read')return {evidence:target.evidence?.[stage]||null,uploadedAt:target.evidenceUploadedAt||null,uploadedByUid:target.evidenceUploadedByUid||null};
        if(operation==='audit-evidence-reserve'){
          if(target.evidence?.[stage])return {evidenceConflict:true};
          if(currentReservation&&currentReservation.expiresAt>now)return {reservationConflict:true};
          const reservation={reservationId,uid,expiresAt:now+120000};
          await txn.put(reservationKey,reservation);
          return {reserved:true,expiresAt:reservation.expiresAt};
        }
        if(operation==='audit-evidence-release'){
          if(currentReservation?.reservationId===reservationId)await txn.delete(reservationKey);
          return {released:true};
        }
        if(!currentReservation||currentReservation.reservationId!==reservationId||currentReservation.uid!==uid||currentReservation.expiresAt<=now)return {reservationConflict:true};
        let normalized;
        try{normalized=normalizeAuditEvidence({...((target.evidence&&typeof target.evidence==='object')?target.evidence:{}),[stage]:input.evidence},employeeId,eventId);}catch(error){return {invalid:error.message};}
        if(target.evidence?.[stage]&&JSON.stringify(target.evidence[stage])!==JSON.stringify(normalized[stage]))return {evidenceConflict:true};
        target.evidence=normalized;
        if(!target.evidenceUploadedAt){target.evidenceUploadedAt=now;target.evidenceUploadedByUid=uid;}
        if(targetCollection==='assessment'){
          assessment.history=assessment.history.map(row=>row.id===eventId?target:row);
          await txn.put(targetStoreKey,assessment);
        }else{
          state[targetField]=state[targetField].map(row=>row.id===eventId?target:row);
          await txn.put(targetStoreKey,state);
        }
        await txn.delete(reservationKey);
        return {evidence:normalized[stage],uploadedAt:target.evidenceUploadedAt,uploadedByUid:target.evidenceUploadedByUid};
      });
      if(result.conflict)return json({ok:false,error:'SPV session lease is no longer active'},409);
      if(result.missing)return json({ok:false,error:'Audit event not found for this employee'},404);
      if(result.invalid)return json({ok:false,error:result.invalid},400);
      if(result.evidenceConflict)return json({ok:false,error:'Evidence stage is immutable once attached'},409);
      if(result.reservationConflict)return json({ok:false,error:'Evidence stage is already reserved or reservation expired'},409);
      return json({ok:true,...result,serverTime:now});
    }
    if(operation==='claim'){
      const lease=await this.ctx.storage.transaction(async txn=>{
        const current=await txn.get(key),generation=Math.max(0,Number(current?.generation)||0)+1;
        const next={status:'active',uid,sessionId:crypto.randomUUID().replace(/-/g,''),generation,createdAt:now,lastSeenAt:now,expiresAt:now+LEASE_TTL_MS};
        await txn.put(key,next);return next;
      });
      return json({ok:true,sessionId:lease.sessionId,generation:lease.generation,expiresAt:lease.expiresAt,serverTime:now});
    }
    if(operation==='employee-assessment-read'){
      const employeeId=String(input.employeeId||'');
      if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId))return json({ok:false,error:'Invalid employee assessment identity'},400);
      const assessments={};
      for(const kind of ['pop_quiz','individual_audit']){
        const assessment=await this.ctx.storage.get('operation:employee-assessment:'+employeeId+':'+kind);
        if(assessment)assessments[kind]=assessment;
      }
      return json({ok:true,employeeId,assessments,serverTime:Date.now()});
    }
    if(operation==='online-quiz-publish'){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation);
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1)return json({ok:false,error:'Invalid SPV session tuple'},400);
      let quiz;try{quiz=normalizeOnlineQuiz(input.quiz);}catch(error){return json({ok:false,error:error.message||'Invalid quiz'},error.status||400);}
      const day=currentWibScoreDate(),storeKey='operation:online-quiz:'+day;
      const result=await this.ctx.storage.transaction(async txn=>{
        const reset=await txn.get('ledger:reset:zero-baseline:v1');
        if(reset?.status==='in_progress')return {resetPending:true};
        const lease=await txn.get(key);if(!validTuple(lease,{sessionId,generation},now))return {conflict:true};
        const meta=await txn.get('operation:store-meta');if(meta?.isClosed===true||isWibStoreClosedByClock(now))return {storeClosed:true};
        const previous=await txn.get(storeKey);
        if(previous&&previous.id!==quiz.id)return {conflict:true,existingQuiz:true};
        if(previous){
          const attempts=await txn.list({prefix:'operation:online-quiz-attempt:'+day+':'+quiz.id+':',limit:500});
          if(attempts.size>0)return {conflict:true,quizAlreadyAttempted:true};
        }
        const published={...quiz,scoreDate:day,publishedAt:now,publishedBy:uid,active:true};
        await txn.put(storeKey,published);
        return {quiz:published,updated:!!previous};
      });
      if(result.resetPending)return json({ok:false,error:'Score reset is in progress'},423);
      if(result.storeClosed)return json({ok:false,error:'Toko sedang tutup; kuis tidak dapat diterbitkan'},423);
      if(result.conflict)return json({ok:false,error:result.quizAlreadyAttempted?'Kuis sudah dikerjakan karyawan dan tidak dapat diubah lagi hari ini.':result.existingQuiz?'Kuis harian sudah memiliki identitas berbeda.':'Sesi SPV tidak aktif'},409);
      return json({ok:true,quiz:result.quiz,updated:result.updated,serverTime:now});
    }
    if(operation==='online-quiz-admin-read'){
      const day=currentWibScoreDate(),meta=await this.ctx.storage.get('operation:store-meta'),quiz=await this.ctx.storage.get('operation:online-quiz:'+day);
      if(meta?.isClosed===true||isWibStoreClosedByClock(now)||!quiz||quiz.active!==true)return json({ok:true,quiz:null,serverTime:now});
      return json({ok:true,quiz,serverTime:now});
    }
    if(operation==='online-quiz-read'){
      const day=currentWibScoreDate(),meta=await this.ctx.storage.get('operation:store-meta'),quiz=await this.ctx.storage.get('operation:online-quiz:'+day);
      if(meta?.isClosed===true||isWibStoreClosedByClock(now)||!quiz||quiz.active!==true)return json({ok:true,quiz:null,serverTime:now});
      return json({ok:true,quiz:{id:quiz.id,title:quiz.title,question:quiz.question,options:quiz.options,scoreDate:quiz.scoreDate,publishedAt:quiz.publishedAt,points:5},serverTime:now});
    }
    if(operation==='employee-online-quiz-read'){
      const employeeId=String(input.employeeId||'');
      if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId))return json({ok:false,error:'Invalid employee quiz identity'},400);
      const day=currentWibScoreDate(),meta=await this.ctx.storage.get('operation:store-meta'),quiz=await this.ctx.storage.get('operation:online-quiz:'+day);
      const activeQuiz=meta?.isClosed===true||isWibStoreClosedByClock(now)?null:quiz;
      const storedAttempt=quiz?await this.ctx.storage.get('operation:online-quiz-attempt:'+day+':'+quiz.id+':'+employeeId):null;
      let attempt=storedAttempt;
      if(storedAttempt?.correct===true){
        const eventId='ONLINEQUIZ_'+day.replace(/-/g,'')+'_'+quiz.id+'_'+employeeId;
        const outbox=await this.ctx.storage.get('ledger:outbox:'+eventId);
        if(outbox?.status==='acknowledged')attempt={...storedAttempt,ledgerStatus:'committed'};
      }
      const publicQuiz=activeQuiz?.active===true?{id:activeQuiz.id,title:activeQuiz.title,question:activeQuiz.question,options:activeQuiz.options,scoreDate:activeQuiz.scoreDate,publishedAt:activeQuiz.publishedAt,points:5}:null;
      return json({ok:true,quiz:publicQuiz,attempt:attempt?{selectedOptionIndex:attempt.selectedOptionIndex,correct:attempt.correct,points:attempt.points,ledgerStatus:attempt.ledgerStatus,submittedAt:attempt.submittedAt}:null,serverTime:now});
    }
    if(operation==='employee-online-quiz-submit'){
      const employeeId=String(input.employeeId||''),selectedOptionIndex=Number(input.selectedOptionIndex);
      if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!Number.isInteger(selectedOptionIndex)||selectedOptionIndex<0||selectedOptionIndex>3)return json({ok:false,error:'Invalid employee quiz answer'},400);
      const day=currentWibScoreDate(),quizKey='operation:online-quiz:'+day;
      const result=await this.ctx.storage.transaction(async txn=>{
        const reset=await txn.get('ledger:reset:zero-baseline:v1');
        if(reset?.status==='in_progress')return {resetPending:true};
        const meta=await txn.get('operation:store-meta');if(meta?.isClosed===true||isWibStoreClosedByClock(now))return {storeClosed:true};
        if(await txn.get('ledger:employee-disabled:'+employeeId))return {employeeDisabled:true};
        const quiz=await txn.get(quizKey);
        if(!quiz||quiz.active!==true||quiz.scoreDate!==day)return {quizUnavailable:true};
        if(isWibStoreClosedByClock(now))return {storeClosed:true};
        if(selectedOptionIndex>=quiz.options.length)return {invalidOption:true};
        const attemptKey='operation:online-quiz-attempt:'+day+':'+quiz.id+':'+employeeId;
        const prior=await txn.get(attemptKey);if(prior)return {duplicate:true,attempt:prior};
        const correct=selectedOptionIndex===quiz.correctOptionIndex,points=correct?5:0;
        const attempt={quizId:quiz.id,employeeId,scoreDate:day,selectedOptionIndex,correct,points,submittedAt:now,ledgerStatus:correct?'pending':'not_applicable'};
        if(correct){
          const eventId='ONLINEQUIZ_'+day.replace(/-/g,'')+'_'+quiz.id+'_'+employeeId;
          const sequenceKey='ledger:sequence:'+employeeId,previousSequence=Number(await txn.get(sequenceKey)||0);
          const balanceKey='ledger:balance:'+employeeId,previousBalance=Number(await txn.get(balanceKey)||0);
          const dailyKey='ledger:daily-balance:'+employeeId+':'+day,previousDaily=Number(await txn.get(dailyKey)||0);
          if(!Number.isSafeInteger(previousSequence)||previousSequence<0||previousSequence>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(previousBalance)||!Number.isSafeInteger(previousDaily))throw new Error('Employee Ledger state is invalid');
          if(await txn.get('ledger:event:'+eventId))return {duplicate:true,attempt:prior||null};
          const ledgerVersion=previousSequence+1,balanceAfter=previousBalance+5,dailyBalanceAfter=previousDaily+5;
          if(!Number.isSafeInteger(balanceAfter)||!Number.isSafeInteger(dailyBalanceAfter))throw new Error('Employee Ledger balance overflow');
          const event={eventId,employeeId,delta:5,type:'online_quiz_answer',actorUid:uid,scoreDate:day,attributionScope:'individual',teamId:null,division:null,brand:null,reason:'Pop Quiz Online: '+quiz.title,quizId:quiz.id,quizTitle:quiz.title,question:quiz.question,selectedOptionIndex,correctOptionIndex:quiz.correctOptionIndex,ledgerVersion,createdAt:now,balanceAfter,dailyBalanceAfter};
          await txn.put('ledger:sequence:'+employeeId,ledgerVersion);await txn.put(balanceKey,balanceAfter);await txn.put(dailyKey,dailyBalanceAfter);
          await txn.put('ledger:event:'+eventId,event);await txn.put('ledger:outbox:'+eventId,{eventId,status:'pending',createdAt:now});
          attempt.ledgerVersion=ledgerVersion;attempt.balanceAfter=balanceAfter;attempt.dailyBalanceAfter=dailyBalanceAfter;
        }
        await txn.put(attemptKey,attempt);
        return {attempt};
      });
      if(result.resetPending)return json({ok:false,error:'Score reset migration is in progress'},423);
      if(result.storeClosed)return json({ok:false,error:'Toko sudah tutup; kuis telah berakhir'},423);
      if(result.employeeDisabled)return json({ok:false,error:'Akun karyawan tidak aktif'},403);
      if(result.quizUnavailable)return json({ok:false,error:'Kuis hari ini belum tersedia atau sudah kedaluwarsa'},404);
      if(result.invalidOption)return json({ok:false,error:'Pilihan jawaban tidak valid'},400);
      if(result.duplicate)return json({ok:true,alreadySubmitted:true,attempt:result.attempt,serverTime:now});
      return json({ok:true,alreadySubmitted:false,attempt:result.attempt,serverTime:now});
    }
    if(operation==='online-quiz-results-read'){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation),quizId=String(input.quizId||''),day=currentWibScoreDate();
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1||!/^[A-Za-z0-9_-]{16,64}$/.test(quizId))return json({ok:false,error:'Invalid quiz result request'},400);
      const valid=await this.ctx.storage.get(key);
      if(!validTuple(valid,{sessionId,generation},now))return json({ok:false,error:'SPV session lease is no longer active'},409);
      const quiz=await this.ctx.storage.get('operation:online-quiz:'+day);
      if(!quiz||quiz.id!==quizId)return json({ok:false,error:'Quiz not found'},404);
      const rows=await this.ctx.storage.list({prefix:'operation:online-quiz-attempt:'+day+':'+quizId+':',limit:500});
      const attempts=[];
      for(const row of rows.values()){
        let ledgerStatus=row.ledgerStatus;
        if(row.correct===true){
          const eventId='ONLINEQUIZ_'+day.replace(/-/g,'')+'_'+quizId+'_'+row.employeeId;
          const outbox=await this.ctx.storage.get('ledger:outbox:'+eventId);
          if(outbox?.status==='acknowledged')ledgerStatus='committed';
        }
        attempts.push({employeeId:row.employeeId,correct:row.correct,points:row.points,submittedAt:row.submittedAt,ledgerStatus});
      }
      return json({ok:true,quiz:{id:quiz.id,title:quiz.title,question:quiz.question,scoreDate:day,points:5},attempts,serverTime:now});
    }
    if(operation==='employee-audit-state-read'){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation),employeeIds=input.employeeIds;
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1||!Array.isArray(employeeIds)||employeeIds.length>200||employeeIds.some(id=>!/^[A-Za-z0-9_-]{3,20}$/.test(String(id))))return json({ok:false,error:'Invalid employee audit-state read request'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const lease=await txn.get(key);if(!validTuple(lease,{sessionId,generation},now))return {conflict:true};
        const records={};
        for(const employeeId of [...new Set(employeeIds.map(String))]){
          const state=await txn.get('operation:employee-audit-state:'+employeeId);
          const revision=Number(await txn.get('operation:employee-audit-revision:'+employeeId)||0);
          const assessments={};
          for(const kind of ['pop_quiz','individual_audit']){
            const assessment=await txn.get('operation:employee-assessment:'+employeeId+':'+kind);
            if(assessment)assessments[kind]=assessment;
          }
          if(state||Object.keys(assessments).length)records[employeeId]={state:state||null,revision:Number.isSafeInteger(revision)&&revision>=0?revision:0,assessments};
        }
        return {records};
      });
      if(result.conflict)return json({ok:false,error:'SPV session lease is no longer active'},409);
      return json({ok:true,records:result.records,serverTime:now});
    }
    if(operation==='operational-commit'){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation),raw=input.event||{};
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1)return json({ok:false,error:'Invalid session tuple'},400);
      const eventId=String(raw.eventId||''),command=String(raw.command||''),payload=raw.payload;
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(eventId))return json({ok:false,error:'Invalid mutation event id'},400);
      let normalizedPayload=null;
      if(command==='update_point_rules'){
        const pts=payload?.pts,keys=['dirtyLight','dirtyMedium','dirtyHeavy','remedial','quizPass','quizFail'];
        if(!pts||typeof pts!=='object'||Array.isArray(pts)||Object.keys(pts).length!==keys.length||keys.some(k=>!Object.hasOwn(pts,k)))return json({ok:false,error:'Point rules payload is incomplete'},400);
        const normalized={};
        for(const field of keys){const value=Number(pts[field]);if(!Number.isSafeInteger(value)||Math.abs(value)>100)return json({ok:false,error:'Invalid point rule: '+field},400);normalized[field]=value;}
        if(normalized.dirtyLight>0||normalized.dirtyMedium>normalized.dirtyLight||normalized.dirtyHeavy>normalized.dirtyMedium||normalized.remedial<0||normalized.quizPass<0||normalized.quizFail!==0)return json({ok:false,error:'Invalid point rules: failed Pop Quiz answers must be worth exactly 0 points'},400);
        normalizedPayload={pts:normalized};
      }else if(command==='delete_employee'){
        const employeeId=String(payload?.employeeId||'');
        if(!/^[A-Za-z0-9_-]{1,64}$/.test(employeeId))return json({ok:false,error:'Invalid employee ID'},400);
        normalizedPayload={employeeId};
      }else if(command==='decide_employee_request'){
        const request=payload?.request,notification=payload?.notification;
        const uidTarget=String(request?.uid||''),requestId=String(request?.id||''),notificationId=String(notification?.id||'');
        if(!UID_RE.test(uidTarget)||!/^[A-Za-z0-9_-]{1,64}$/.test(requestId)||!/^[A-Za-z0-9_-]{16,128}$/.test(notificationId))return json({ok:false,error:'Invalid employee request or notification identity'},400);
        if(!['approved','rejected'].includes(String(request?.status||''))||requestId!==String(payload?.requestId||''))return json({ok:false,error:'Invalid employee request decision'},400);
        if(notification?.uid!==uidTarget||notification.read!==false||typeof notification.title!=='string'||typeof notification.body!=='string'||notification.title.length>100||notification.body.length>500)return json({ok:false,error:'Invalid employee notification'},400);
        if(typeof request.empId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(request.empId)||typeof request.type!=='string'||request.type.length>80||typeof request.note!=='string'||request.note.length>500||!Number.isFinite(Number(request.ts))||typeof request.reviewedAt!=='string'||!Number.isFinite(Date.parse(request.reviewedAt))||typeof request.reviewedBy!=='string'||request.reviewedBy.length>60)return json({ok:false,error:'Employee request payload is invalid'},400);
        normalizedPayload={request:{...request,uid:uidTarget,id:requestId},notification:{...notification,id:notificationId,uid:uidTarget}};
      }else if(command==='restore_employee'){
        const employeeId=String(payload?.employeeId||''),employeeUid=String(payload?.employeeUid||'');
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!UID_RE.test(employeeUid))return json({ok:false,error:'Invalid employee restoration identity'},400);
        normalizedPayload={employeeId,employeeUid};
      }else if(command==='reopen_rejected_signup'){
        const employeeId=String(payload?.employeeId||''),employeeUid=String(payload?.employeeUid||''),name=String(payload?.name||'').trim(),division=String(payload?.division||'').trim();
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!UID_RE.test(employeeUid)||name.length<2||name.length>60||division.length<2||division.length>80)return json({ok:false,error:'Invalid rejected signup reopening details'},400);
        normalizedPayload={employeeId,employeeUid,name,division};
      }else if(command==='update_employee_profile'){
        const employeeId=String(payload?.employeeId||''),expectedRevision=Number(payload?.expectedRevision),profile=payload?.profile;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!profile||typeof profile!=='object'||Array.isArray(profile))return json({ok:false,error:'Invalid employee profile identity or revision'},400);
        const allowed=['name','division'];
        if(Object.keys(profile).length!==allowed.length||allowed.some(key=>!Object.hasOwn(profile,key)))return json({ok:false,error:'Employee profile must include only name and division'},400);
        const name=String(profile.name||'').trim(),division=String(profile.division||'').trim();
        if(name.length<2||name.length>60||division.length<2||division.length>80)return json({ok:false,error:'Employee name or division is invalid'},400);
        normalizedPayload={employeeId,expectedRevision,revision:expectedRevision+1,profile:{name,division}};
      }else if(command==='approve_signup'){
        const employeeId=String(payload?.employeeId||''),employeeUid=String(payload?.employeeUid||''),status=String(payload?.status||'');
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!UID_RE.test(employeeUid)||!['approved','rejected'].includes(status))return json({ok:false,error:'Invalid signup approval identity or status'},400);
        if(status==='approved'){
          const employee=payload?.employee;
          if(!employee||typeof employee!=='object'||Array.isArray(employee)||String(employee.id||'')!==employeeId||typeof employee.name!=='string'||employee.name.length<2||employee.name.length>60||typeof employee.division!=='string'||employee.division.length>80)return json({ok:false,error:'Approved employee profile is invalid'},400);
          normalizedPayload={employeeId,employeeUid,status,employee};
        }else normalizedPayload={employeeId,employeeUid,status};
      }else if(command==='save_assessment_history'){
        const employeeId=String(payload?.employeeId||''),kind=String(payload?.kind||''),assessment=payload?.assessment;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!['pop_quiz','individual_audit'].includes(kind)||!assessment||typeof assessment!=='object'||Array.isArray(assessment))return json({ok:false,error:'Invalid assessment history identity'},400);
        const rows=assessment.history;
        if(!Array.isArray(rows)||rows.length>100||rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)||!/^[A-Za-z0-9_-]{8,128}$/.test(String(row.id||''))||!/^\d{4}-\d{2}-\d{2}$/.test(String(row.scoreDate||''))||!Number.isFinite(Number(row.ts))||!['pending','committed'].includes(String(row.ledgerStatus||''))))return json({ok:false,error:'Assessment history rows are invalid'},400);
        if(kind==='pop_quiz'){
          if(!Number.isSafeInteger(Number(assessment.passCount))||Number(assessment.passCount)<0||Number(assessment.passCount)>50||!Number.isSafeInteger(Number(assessment.failCount))||Number(assessment.failCount)<0||Number(assessment.failCount)>50||typeof assessment.locked!=='boolean'||typeof assessment.question!=='string'||assessment.question.length>300)return json({ok:false,error:'Pop Quiz assessment state is invalid'},400);
          if(rows.some(row=>typeof row.question!=='string'||row.question.length>300||!Number.isSafeInteger(Number(row.passCount))||!Number.isSafeInteger(Number(row.failCount))||!Number.isSafeInteger(Number(row.points))))return json({ok:false,error:'Pop Quiz history row is invalid'},400);
          normalizedPayload={employeeId,kind,assessment:{history:rows,passCount:Number(assessment.passCount),failCount:Number(assessment.failCount),locked:assessment.locked,question:assessment.question}};
        }else{
          const values=assessment.values;
          const keys=['grooming','uniform','hygiene','posture'];
          if(!values||typeof values!=='object'||Array.isArray(values)||keys.some(key=>!Number.isSafeInteger(Number(values[key]))||Number(values[key])>0||Number(values[key])< -15||Number(values[key])%5!==0))return json({ok:false,error:'Individual Audit values are invalid'},400);
          if(rows.some(row=>!row.previousValues||!row.values||!row.reasons||keys.some(key=>!Number.isSafeInteger(Number(row.values[key]))||Number(row.values[key])>0||Number(row.values[key])< -15||Number(row.values[key])%5!==0||typeof row.reasons[key]!=='string'||row.reasons[key].length>240)))return json({ok:false,error:'Individual Audit history row is invalid'},400);
          const history=rows.map(row=>{const clean={...row};delete clean.evidence;delete clean.evidenceUploadedAt;delete clean.evidenceUploadedByUid;return clean;});
          normalizedPayload={employeeId,kind,assessment:{history,values:Object.fromEntries(keys.map(key=>[key,Number(values[key])]))}};
        }
      }else if(command==='decide_legacy_appeal'){
        const day=String(payload?.day||''),request=payload?.request||{};
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[A-Za-z0-9_-]{8,128}$/.test(String(request.id||''))||!/^[A-Za-z0-9_-]{1,64}$/.test(String(request.empId||''))||typeof request.type!=='string'||!request.type.trim()||request.type.length>80||typeof request.note!=='string'||request.note.length>500||!['approved','rejected'].includes(String(request.status||''))||!Number.isFinite(Number(request.ts))||typeof request.reviewedAt!=='string'||!Number.isFinite(Date.parse(request.reviewedAt))||typeof request.reviewedBy!=='string'||!request.reviewedBy.trim()||request.reviewedBy.length>60)return json({ok:false,error:'Legacy appeal decision payload is invalid'},400);
        normalizedPayload={day,request:{id:String(request.id),empId:String(request.empId),type:request.type,note:request.note,status:request.status,ts:Number(request.ts),reviewedAt:request.reviewedAt,reviewedBy:request.reviewedBy}};
      }else if(command==='update_employee_audit_state'){
        const employeeId=String(payload?.employeeId||''),expectedRevision=Number(payload?.expectedRevision),state=payload?.state;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!state||typeof state!=='object'||Array.isArray(state))return json({ok:false,error:'Invalid employee audit-state identity or revision'},400);
        const allowed=['dirtyCount','areaFindings','areaImprovements'];
        if(Object.keys(state).length!==allowed.length||allowed.some(key=>!Object.hasOwn(state,key)))return json({ok:false,error:'Employee audit-state fields must be complete and explicit'},400);
        const dirtyCount=Number(state.dirtyCount);
        if(!Number.isSafeInteger(dirtyCount)||dirtyCount<0||dirtyCount>50)return json({ok:false,error:'Employee dirty count is invalid'},400);
        const normalizeRows=(rows,kind)=>{
          if(!Array.isArray(rows)||rows.length>200)throw Object.assign(new Error('Employee '+kind+' rows are invalid'),{status:400});
          return rows.map(row=>{
            if(!row||typeof row!=='object'||Array.isArray(row)||!/^[A-Za-z0-9_-]{8,128}$/.test(String(row.id||''))||typeof row.division!=='string'||!row.division.trim()||row.division.length>80||typeof row.brand!=='string'||!row.brand.trim()||row.brand.length>80||typeof row.note!=='string'||row.note.length>240||!Number.isSafeInteger(Number(row.ts))||Number(row.ts)<0)throw Object.assign(new Error('Employee '+kind+' row is invalid'),{status:400});
            if(kind==='areaFindings'&&!['ringan','sedang','berat'].includes(String(row.severity||'')))throw Object.assign(new Error('Employee area finding severity is invalid'),{status:400});
            const attributionScope=row.attributionScope==='brand'?'brand':'individual',ledgerStatus=row.ledgerStatus==='committed'?'committed':'pending',ledgerDelta=row.ledgerDelta==null?null:Number(row.ledgerDelta);if(ledgerDelta!==null&&!Number.isSafeInteger(ledgerDelta))throw Object.assign(new Error('Employee '+kind+' Ledger delta is invalid'),{status:400});let evidence;try{evidence=normalizeAuditEvidence(row.evidence,employeeId,String(row.id));}catch(error){throw Object.assign(new Error('Employee '+kind+' evidence is invalid: '+(error.message||'invalid metadata')),{status:400});}const normalized=kind==='areaFindings'?{id:String(row.id),division:row.division.trim(),brand:row.brand.trim(),note:row.note,severity:row.severity,attributionScope,ledgerStatus,ledgerDelta,ts:Number(row.ts)}:{id:String(row.id),division:row.division.trim(),brand:row.brand.trim(),note:row.note,attributionScope,ledgerStatus,ledgerDelta,ts:Number(row.ts)};if(evidence)normalized.evidence=evidence;return normalized;
          });
        };
        let areaFindings,areaImprovements;
        try{areaFindings=normalizeRows(state.areaFindings,'areaFindings');areaImprovements=normalizeRows(state.areaImprovements,'areaImprovements');}
        catch(error){return json({ok:false,error:error.message||'Invalid employee audit state'},error.status||400);}
        normalizedPayload={employeeId,expectedRevision,revision:expectedRevision+1,state:{dirtyCount,areaFindings,areaImprovements}};
      }else if(command==='update_store_meta'){
        const isClosed=payload?.isClosed,lastUpdated=Number(payload?.lastUpdated);
        if(typeof isClosed!=='boolean'||!Number.isSafeInteger(lastUpdated)||lastUpdated<0)return json({ok:false,error:'Store metadata payload is invalid'},400);
        normalizedPayload={isClosed,lastUpdated};
      }else if(command==='append_operational_log'){
        const day=String(payload?.day||''),entry=payload?.entry;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!entry||typeof entry!=='object'||Array.isArray(entry)||!/^[A-Za-z0-9_-]{8,128}$/.test(String(entry.id||'')))return json({ok:false,error:'Invalid operational log identity'},400);
        if(!Number.isFinite(Number(entry.ts))||typeof entry.time!=='string'||entry.time.length>16||typeof entry.actor!=='string'||!entry.actor.trim()||entry.actor.length>60||typeof entry.action!=='string'||!entry.action.trim()||entry.action.length>60||typeof entry.target!=='string'||entry.target.length>80||typeof entry.detail!=='string'||entry.detail.length>200)return json({ok:false,error:'Operational log entry is invalid'},400);
        normalizedPayload={day,entry:{id:String(entry.id),ts:Number(entry.ts),time:entry.time,actor:entry.actor,action:entry.action,target:entry.target,detail:entry.detail}};
      }else return json({ok:false,error:'Unsupported operational mutation command'},400);
      const event={eventId,command,actorUid:uid,payload:normalizedPayload,createdAt:now,sessionId,generation};
      const result=await this.ctx.storage.transaction(async txn=>{
        const resetMarker=await txn.get('ledger:reset:zero-baseline:v1');
        if(resetMarker?.status==='in_progress')return {resetPending:true};
        const lease=await txn.get(key);if(!validTuple(lease,{sessionId,generation},now))return {conflict:true};
        const eventKey='operation:event:'+eventId,prior=await txn.get(eventKey);
        if(prior){
          const priorPayload={...(prior.payload||{})};
          // Server-owned audit actor/time fields must not make an identical client retry look different.
          if(command==='update_employee_audit_state'&&priorPayload.state){
            for(const field of ['areaFindings','areaImprovements'])for(const row of Array.isArray(priorPayload.state[field])?priorPayload.state[field]:[]){
              delete row.createdAt;delete row.createdByUid;delete row.evidenceUploadedAt;delete row.evidenceUploadedByUid;
            }
          }
          // Ledger reset metadata is server-derived; compare restore retries against the caller's original identity only.
          if(command==='restore_employee')delete priorPayload.ledgerReset;
          const same=prior.command===event.command&&prior.actorUid===uid&&JSON.stringify(priorPayload)===JSON.stringify(normalizedPayload);
          return same?{duplicate:true,event:prior}:{conflict:true,duplicateConflict:true};
        }
        if(command==='delete_employee'){
          const employeeId=normalizedPayload.employeeId;
          if(await txn.get('ledger:employee-disabled:'+employeeId))return {conflict:true,employeeTransitionPending:true};
          const pendingRows=await txn.list({prefix:'ledger:outbox:',limit:1000});
          for(const row of pendingRows.values()){
            if(row?.status!=='pending')continue;
            const pendingEvent=await txn.get('ledger:event:'+row.eventId);
            if(pendingEvent?.employeeId===employeeId)return {conflict:true,pendingEmployeeLedger:true};
          }
          await txn.put('ledger:employee-disabled:'+employeeId,{status:'pending_delete',disabledAt:now,eventId});
        }
        if(command==='restore_employee'){
          const employeeId=normalizedPayload.employeeId,disabled=await txn.get('ledger:employee-disabled:'+employeeId);
          if(!disabled||disabled.status!=='disabled')return {conflict:true,employeeTransitionPending:true};
          const pendingRows=await txn.list({prefix:'ledger:outbox:',limit:1000});
          for(const row of pendingRows.values()){
            if(row?.status!=='pending')continue;
            const pendingEvent=await txn.get('ledger:event:'+row.eventId);
            if(pendingEvent?.employeeId===employeeId)return {conflict:true,pendingEmployeeLedger:true};
          }
          const sequenceKey='ledger:sequence:'+employeeId,previousSequence=Number(await txn.get(sequenceKey)||0);
          const balanceKey='ledger:balance:'+employeeId,previousBalance=Number(await txn.get(balanceKey)||0);
          if(!Number.isSafeInteger(previousSequence)||previousSequence<0||previousSequence>=Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(previousBalance))throw new Error('Employee Ledger reset state is invalid');
          if(await txn.get('ledger:event:'+eventId))return {conflict:true,duplicateConflict:true};
          const ledgerVersion=previousSequence+1,scoreDate=currentWibScoreDate();
          const resetEvent={eventId,employeeId,delta:0,type:'employee_ledger_reset',actorUid:uid,sessionId,generation,scoreDate,reason:'employee_restored',ledgerVersion,createdAt:now,balanceAfter:0,dailyBalanceAfter:0};
          await txn.put('ledger:event:'+eventId,resetEvent);
          await txn.put('ledger:outbox:'+eventId,{eventId,status:'pending',createdAt:now});
          await txn.put(sequenceKey,ledgerVersion);
          await txn.put(balanceKey,0);
          await txn.put('ledger:daily-balance:'+employeeId+':'+scoreDate,0);
          for(const row of (await txn.list({prefix:'ledger:individual-audit:'+employeeId+':',limit:1000})).keys())await txn.delete(row);
          normalizedPayload.ledgerReset={eventId,employeeId,scoreDate,ledgerVersion};
          await txn.put('ledger:employee-disabled:'+employeeId,{status:'pending_restore',eventId,requestedAt:now,ledgerVersion});
        }
        if(command==='update_employee_profile'){
          const revisionKey='operation:employee-profile-revision:'+normalizedPayload.employeeId;
          const currentRevision=Number(await txn.get(revisionKey)||0);
          if(currentRevision!==normalizedPayload.expectedRevision)return {conflict:true,profileRevisionConflict:true,currentRevision};
          await txn.put(revisionKey,normalizedPayload.revision);
        }
        if(command==='update_employee_audit_state'){
          const revisionKey='operation:employee-audit-revision:'+normalizedPayload.employeeId;
          const currentRevision=Number(await txn.get(revisionKey)||0);
          if(currentRevision!==normalizedPayload.expectedRevision)return {conflict:true,revisionConflict:true,currentRevision};
          const historyKey='operation:employee-audit-state:'+normalizedPayload.employeeId;
          const previousState=await txn.get(historyKey);
          {
            for(const field of ['areaFindings','areaImprovements']){
              const priorRows=Array.isArray(previousState?.[field])?previousState[field]:[],nextRows=normalizedPayload.state[field];
              const nextById=new Map(nextRows.map(row=>[row.id,row]));
              const priorById=new Map(priorRows.map(row=>[row.id,row]));
              for(const prior of priorRows)if(!nextById.has(prior.id))return {conflict:true,auditHistoryConflict:true};
              for(const next of nextRows){
                const prior=priorById.get(next.id);
                if(!prior){
                  if(next.ledgerStatus!=='pending'||next.ledgerDelta!==null)return {conflict:true,auditHistoryConflict:true};
                  next.createdAt=now;next.createdByUid=uid;
                  if(next.evidence){next.evidenceUploadedAt=now;next.evidenceUploadedByUid=uid;}
                  continue;
                }
                for(const immutableField of ['id','division','brand','note','severity','attributionScope','ts'])if((prior[immutableField]??null)!==(next[immutableField]??null))return {conflict:true,auditHistoryConflict:true};
                if(prior.evidence&&JSON.stringify(prior.evidence)!==JSON.stringify(next.evidence))return {conflict:true,auditEvidenceConflict:true};
                if(prior.createdAt!=null){next.createdAt=prior.createdAt;next.createdByUid=prior.createdByUid||null;}
                if(prior.evidence){next.evidenceUploadedAt=prior.evidenceUploadedAt||null;next.evidenceUploadedByUid=prior.evidenceUploadedByUid||null;}else if(next.evidence){next.evidenceUploadedAt=now;next.evidenceUploadedByUid=uid;}
                if(prior.ledgerStatus==='committed'&&(next.ledgerStatus!=='committed'||next.ledgerDelta!==prior.ledgerDelta))return {conflict:true,auditHistoryConflict:true};
                if(prior.ledgerStatus==='pending'&&next.ledgerStatus==='committed'){
                  const ledgerEvent=await txn.get('ledger:event:'+prior.id);
                  const expectedType=field==='areaFindings'?'audit_area':'area_improvement';
                  if(!Number.isSafeInteger(next.ledgerDelta)||!ledgerEvent||ledgerEvent.employeeId!==normalizedPayload.employeeId||ledgerEvent.type!==expectedType||ledgerEvent.delta!==next.ledgerDelta||ledgerEvent.attributionScope!==prior.attributionScope||ledgerEvent.division!==prior.division||ledgerEvent.brand!==prior.brand||(expectedType==='audit_area'&&ledgerEvent.severity!==prior.severity))return {conflict:true,auditHistoryConflict:true};
                }
                if(prior.ledgerStatus==='pending'&&next.ledgerStatus==='pending'&&next.ledgerDelta!==prior.ledgerDelta)return {conflict:true,auditHistoryConflict:true};
              }
            }
          }
          await txn.put(historyKey,normalizedPayload.state);
          await txn.put(revisionKey,normalizedPayload.revision);
        }
        if(command==='save_assessment_history'){
          const historyKey='operation:employee-assessment:'+normalizedPayload.employeeId+':'+normalizedPayload.kind;
          const previous=await txn.get(historyKey);
          const priorRows=Array.isArray(previous?.history)?previous.history:[];
          const nextRows=normalizedPayload.assessment.history;
          const priorById=new Map(priorRows.map(row=>[row.id,row]));
          const nextById=new Map(nextRows.map(row=>[row.id,row]));
          for(const prior of priorRows){
            const next=nextById.get(prior.id);
            if(!next)return {assessmentConflict:'Assessment history is immutable; rows cannot be deleted'};
            // Evidence is server-owned: preserve it from the prior row, never trust client-supplied metadata.
            if(normalizedPayload.kind==='individual_audit'&&prior.evidence){
              next.evidence=prior.evidence;
              if(prior.evidenceUploadedAt!=null)next.evidenceUploadedAt=prior.evidenceUploadedAt;
              if(prior.evidenceUploadedByUid!=null)next.evidenceUploadedByUid=prior.evidenceUploadedByUid;
            }
            if(prior.ledgerStatus==='committed'&&JSON.stringify(prior)!==JSON.stringify(next))return {assessmentConflict:'Committed assessment history cannot be changed'};
            if(prior.ledgerStatus==='pending'&&next.ledgerStatus==='committed'){
              const ledgerEvent=await txn.get('ledger:event:'+prior.id);
              const expectedType=normalizedPayload.kind==='pop_quiz'?'pop_quiz_session':'individual_audit_session';
              if(!ledgerEvent||ledgerEvent.employeeId!==normalizedPayload.employeeId||ledgerEvent.type!==expectedType||!Number.isSafeInteger(Number(next.ledgerDelta))||ledgerEvent.delta!==Number(next.ledgerDelta))return {assessmentConflict:'Assessment history cannot be committed without its matching Ledger event'};
            }else if(prior.ledgerStatus!==next.ledgerStatus||JSON.stringify(prior)!==JSON.stringify(next))return {assessmentConflict:'Pending assessment history may only transition to a verified committed state'};
          }
          for(const next of nextRows)if(!priorById.has(next.id)&&next.ledgerStatus!=='pending')return {assessmentConflict:'New assessment history must begin pending'};
          await txn.put(historyKey,{...normalizedPayload.assessment,history:nextRows});
        }
        if(command==='update_store_meta')await txn.put('operation:store-meta',{isClosed:normalizedPayload.isClosed,lastUpdated:normalizedPayload.lastUpdated,updatedAt:now,closeReason:normalizedPayload.isClosed?'store':'open'});
        if(command==='update_point_rules')await txn.put('operation:point-rules',normalizedPayload.pts);
        const sequence=Number(await txn.get('operation:sequence')||0)+1;
        await txn.put('operation:sequence',sequence);
        const acceptedEvent={...event,operationSequence:sequence};
        await txn.put(eventKey,acceptedEvent);
        await txn.put('operation:outbox:'+eventId,{eventId,status:'pending',createdAt:now,sequence});
        return {duplicate:false,event:acceptedEvent};
      });
      if(result.resetPending)return json({ok:false,error:'Score reset migration is in progress; operational mutations are temporarily locked'},423);
      if(result.assessmentConflict)return json({ok:false,error:result.assessmentConflict},409);
      if(result.conflict)return json({ok:false,error:result.duplicateConflict?'Mutation event ID already used with a different payload':result.pendingEmployeeLedger?'Employee Ledger projections must finish before deactivation or restoration':result.employeeTransitionPending?'Employee deactivation or restoration is already pending; wait for its Firebase projection':result.employeeNotDisabled?'Employee must be deactivated before restoration':result.revisionConflict?'Employee audit state changed; refresh before retrying':result.auditHistoryConflict?'Audit Area and Perbaikan Area Plus history is immutable':result.profileRevisionConflict?'Employee profile changed; refresh before retrying':'SPV session is no longer active'},409);
      return json({ok:true,...result,serverTime:now});
    }
    if(operation==='ledger-commit'){
      const sessionId=String(input.sessionId||''),generation=Number(input.generation),raw=input.event||{};
      if(!SESSION_RE.test(sessionId)||!Number.isSafeInteger(generation)||generation<1)return json({ok:false,error:'Invalid session tuple'},400);
      const type=String(raw.type||'');
      let delta=raw.delta,quizFields={},auditFields={},areaFields={};
      if(type==='audit_area'||type==='area_improvement'){
        const attributionScope=String(raw.attributionScope||'');
        const division=String(raw.division||'').trim().slice(0,80),brand=String(raw.brand||'').trim().slice(0,80);
        if(!['brand','individual'].includes(attributionScope)||!division||!brand)return json({ok:false,error:'Area points require an explicit Brand/Tim attribution and valid division and brand'},400);
        if(type==='audit_area'){
          const severity=String(raw.severity||'');
          if(!['ringan','sedang','berat'].includes(severity))return json({ok:false,error:'Invalid Area Audit severity'},400);
          const rules=await this.ctx.storage.get('operation:point-rules')||{dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:5,quizFail:0};
          delta=severity==='ringan'?Number(rules.dirtyLight):severity==='sedang'?Number(rules.dirtyMedium):Number(rules.dirtyHeavy);
          areaFields={severity};
        }else{
          const rules=await this.ctx.storage.get('operation:point-rules')||{dirtyLight:-5,dirtyMedium:-10,dirtyHeavy:-15,remedial:5,quizPass:5,quizFail:0};
          delta=Number(rules.remedial);
        }
        if(!Number.isSafeInteger(delta)||Math.abs(delta)>100|| (type==='audit_area'&&delta>0)||(type==='area_improvement'&&delta<0))return json({ok:false,error:'Configured area point rule is invalid'},400);
        areaFields={...areaFields,attributionScope,division,brand,teamId:await teamLedgerId(division,brand)};
      }
      if(type==='pop_quiz_session'){
        try{
          // Point rules are server-owned Durable Object state. Never trust quizRules from the browser.
          const serverQuizRules=await this.ctx.storage.get('operation:point-rules')||{quizPass:5,quizFail:0};
          const derived=deriveQuizDelta(Number(raw.passCount),Number(raw.failCount),serverQuizRules);
          delta=derived.delta;
          quizFields={passCount:Number(raw.passCount),failCount:Number(raw.failCount),question:String(raw.question||'').trim().slice(0,200),quizPassPoints:derived.rules.quizPass,quizFailPoints:derived.rules.quizFail,correctDelta:derived.correctDelta,wrongDelta:derived.wrongDelta};
        }catch(error){return json({ok:false,error:error.message||'Invalid Pop Quiz session'},error.status||400);}
        if(!quizFields.question)return json({ok:false,error:'Pop Quiz question is required'},400);
      }
      if(type==='individual_audit_session'){
        try{auditFields=normalizeIndividualAudit(raw.previousValues,raw.values,raw.reasons);delta=auditFields.delta;}
        catch(error){return json({ok:false,error:error.message||'Invalid Individual Audit session'},error.status||400);}
      }
      const event={eventId:String(raw.eventId||''),employeeId:String(raw.employeeId||''),delta,type,actorUid:uid,sessionId,generation,scoreDate:raw.scoreDate?String(raw.scoreDate):null,teamId:areaFields.teamId||null,attributionScope:areaFields.attributionScope||'individual',division:areaFields.division||null,brand:areaFields.brand||null,severity:areaFields.severity||null,auditSessionId:raw.auditSessionId?String(raw.auditSessionId):null,reason:raw.reason?String(raw.reason).trim():null,evidenceRef:raw.evidenceRef?String(raw.evidenceRef).trim():null,...quizFields,...(type==='individual_audit_session'?{auditPreviousValues:auditFields.previous,auditValues:auditFields.values,auditReasons:auditFields.reasons}: {})};
      if(!/^[A-Za-z0-9_-]{16,128}$/.test(event.eventId)||!/^[A-Za-z0-9_-]{1,64}$/.test(event.employeeId))return json({ok:false,error:'Invalid event or employee id'},400);
      if(!Number.isSafeInteger(event.delta)||Math.abs(event.delta)>10000||(event.delta===0&&!['pop_quiz_session','individual_audit_session'].includes(type)))return json({ok:false,error:'Invalid point delta'},400);
      if(!new Set(['pop_quiz_session','individual_audit_session','audit_area','area_improvement','point_adjustment']).has(event.type))return json({ok:false,error:'Unsupported ledger event type'},400);
      if(['audit_area','area_improvement'].includes(event.type)&&(!event.teamId||!['brand','individual'].includes(event.attributionScope)))return json({ok:false,error:'Area events require a valid attribution target'},400);
      if(event.type==='point_adjustment'&&!event.reason)return json({ok:false,error:'Point adjustment requires a reason'},400);
      const result=await this.ctx.storage.transaction(async txn=>{
        const resetMarker=await txn.get('ledger:reset:zero-baseline:v1');
        if(resetMarker?.status==='in_progress')return {resetPending:true};
        const lease=await txn.get(key);if(!validTuple(lease,{sessionId,generation},now))return {conflict:true};
        const eventKey='ledger:event:'+event.eventId,prior=await txn.get(eventKey);
        if(prior){const same=prior.employeeId===event.employeeId&&prior.delta===event.delta&&prior.type===event.type&&prior.actorUid===uid&&(prior.attributionScope||'individual')===event.attributionScope&&(prior.teamId||null)===(event.teamId||null)&&(prior.division||null)===(event.division||null)&&(prior.brand||null)===(event.brand||null)&&(prior.severity||null)===(event.severity||null)&&(prior.teamId||null)===(event.teamId||null)&&(prior.auditSessionId||null)===(event.auditSessionId||null)&&(prior.reason||null)===(event.reason||null)&&(prior.evidenceRef||null)===(event.evidenceRef||null)&&prior.passCount===event.passCount&&prior.failCount===event.failCount&&(prior.question||null)===(event.question||null)&&prior.quizPassPoints===event.quizPassPoints&&prior.quizFailPoints===event.quizFailPoints&&JSON.stringify(prior.auditPreviousValues||null)===JSON.stringify(event.auditPreviousValues||null)&&JSON.stringify(prior.auditValues||null)===JSON.stringify(event.auditValues||null)&&JSON.stringify(prior.auditReasons||null)===JSON.stringify(event.auditReasons||null);return same?{duplicate:true,event:prior,balance:await txn.get('ledger:balance:'+event.employeeId)||0}:{conflict:true,duplicateConflict:true};}
        // A new event's accounting date is always assigned by the server in WIB. The client date is ignored.
        event.scoreDate=currentWibScoreDate(now);
        if(await txn.get('ledger:employee-disabled:'+event.employeeId))return {employeeDisabled:true};
        const storeMeta=await txn.get('operation:store-meta');if(storeMeta?.isClosed===true)return {storeClosed:true};
        if(type==='individual_audit_session'){
          const auditKey='ledger:individual-audit:'+event.employeeId+':'+event.scoreDate;
          const currentAudit=await txn.get(auditKey);
          const baseline=currentAudit?.values||Object.fromEntries(AUDIT_KEYS.map(key=>[key,0]));
          if(AUDIT_KEYS.some(key=>Number(baseline?.[key])!==Number(event.auditPreviousValues[key])))return {conflict:true,auditConflict:true};
          const nextValues={...baseline,...event.auditValues};
          await txn.put(auditKey,{values:nextValues,updatedAt:now,lastEventId:event.eventId});
        }
        let balance=null,dailyBalanceAfter=null,teamBalanceAfter=null,teamDailyBalanceAfter=null,teamLedgerVersion=null;
        const sequenceKey='ledger:sequence:'+event.employeeId,previousSequence=Number(await txn.get(sequenceKey)||0);
        if(!Number.isSafeInteger(previousSequence)||previousSequence<0||previousSequence>=Number.MAX_SAFE_INTEGER)throw new Error('Ledger employee sequence is invalid or exhausted');
        const ledgerVersion=previousSequence+1;
        if(event.attributionScope==='brand'){
          // Advance the selected employee's event cursor without changing their score,
          // so later individual projections remain contiguous and idempotent.
          balance=Number(await txn.get('ledger:balance:'+event.employeeId)||0);
          if(!Number.isSafeInteger(balance))throw new Error('Stored employee Ledger balance is invalid');
          const employeeDailyKey='ledger:daily-balance:'+event.employeeId+':'+event.scoreDate;
          dailyBalanceAfter=Number(await txn.get(employeeDailyKey)||0);
          if(!Number.isSafeInteger(dailyBalanceAfter))throw new Error('Stored employee daily Ledger balance is invalid');
          const teamSequenceKey='ledger:team:sequence:'+event.teamId,teamPreviousSequence=Number(await txn.get(teamSequenceKey)||0);
          if(!Number.isSafeInteger(teamPreviousSequence)||teamPreviousSequence<0||teamPreviousSequence>=Number.MAX_SAFE_INTEGER)throw new Error('Team Ledger sequence is invalid or exhausted');
          teamLedgerVersion=teamPreviousSequence+1;
          const teamBalanceKey='ledger:team:balance:'+event.teamId,teamPrevious=Number(await txn.get(teamBalanceKey)||0);
          if(!Number.isSafeInteger(teamPrevious))throw new Error('Stored team Ledger balance is invalid');
          teamBalanceAfter=teamPrevious+event.delta;if(!Number.isSafeInteger(teamBalanceAfter))throw new Error('Team Ledger balance overflow');
          const teamDailyKey='ledger:team:daily-balance:'+event.teamId+':'+event.scoreDate,teamDailyPrevious=Number(await txn.get(teamDailyKey)||0);
          if(!Number.isSafeInteger(teamDailyPrevious))throw new Error('Stored team daily Ledger balance is invalid');
          teamDailyBalanceAfter=teamDailyPrevious+event.delta;if(!Number.isSafeInteger(teamDailyBalanceAfter))throw new Error('Team daily Ledger balance overflow');
          await txn.put(teamSequenceKey,teamLedgerVersion);await txn.put(teamBalanceKey,teamBalanceAfter);await txn.put(teamDailyKey,teamDailyBalanceAfter);
        }else{
          const balanceKey='ledger:balance:'+event.employeeId,previous=Number(await txn.get(balanceKey)||0);
          if(!Number.isSafeInteger(previous))throw new Error('Stored ledger balance is invalid');
          balance=previous+event.delta;if(!Number.isSafeInteger(balance))throw new Error('Ledger balance overflow');
          if(event.scoreDate){const dailyKey='ledger:daily-balance:'+event.employeeId+':'+event.scoreDate;const dailyPrevious=Number(await txn.get(dailyKey)||0);if(!Number.isSafeInteger(dailyPrevious))throw new Error('Stored daily Ledger balance is invalid');dailyBalanceAfter=dailyPrevious+event.delta;if(!Number.isSafeInteger(dailyBalanceAfter))throw new Error('Daily Ledger balance overflow');await txn.put(dailyKey,dailyBalanceAfter);}
          await txn.put('ledger:balance:'+event.employeeId,balance);
        }
        await txn.put(sequenceKey,ledgerVersion);
        const committed={...event,ledgerVersion,teamLedgerVersion,createdAt:now,balanceAfter:balance,dailyBalanceAfter,teamBalanceAfter,teamDailyBalanceAfter};
        await txn.put(eventKey,committed);await txn.put('ledger:outbox:'+event.eventId,{eventId:event.eventId,status:'pending',createdAt:now});
        return {duplicate:false,event:committed,balance,teamBalance:teamBalanceAfter,dailyBalance:dailyBalanceAfter};
      });
      if(result.resetPending)return json({ok:false,error:'Score reset migration is in progress; new point transactions are temporarily locked'},423);
      if(result.storeClosed)return json({ok:false,error:'Store is closed; new point transactions are locked'},423);
      if(result.employeeDisabled)return json({ok:false,error:'Employee account is disabled or being restored; point transactions are locked'},423);
      if(result.conflict)return json({ok:false,error:result.duplicateConflict?'Event id already used with a different payload':result.auditConflict?'Individual Audit baseline differs from the last committed session':'SPV session is no longer active'},409);
      return json({ok:true,...result,serverTime:now});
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
