// Reference transaction model for tests only. Not imported by the deployed Worker.
// Production adoption requires the same Durable Object transaction boundary and a
// separately reviewed authoritative scoring/authorization policy.
const ID_RE = /^[A-Za-z0-9_-]{16,128}$/;
const EMP_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT_TYPES = new Set([
  'pop_quiz_wrong',
  'audit_area',
  'individual_audit_reward',
  'spv_appreciation',
  'point_adjustment'
]);

function fail(message, status=400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function samePayload(a, b) {
  return a.eventId===b.eventId &&
    a.employeeId===b.employeeId &&
    a.delta===b.delta &&
    a.type===b.type &&
    a.actorUid===b.actorUid &&
    a.sessionId===b.sessionId &&
    a.generation===b.generation &&
    (a.teamId||null)===(b.teamId||null) &&
    (a.auditSessionId||null)===(b.auditSessionId||null) &&
    (a.reason||null)===(b.reason||null) &&
    (a.evidenceRef||null)===(b.evidenceRef||null);
}

export async function applyLedgerTransaction(txn, input, now=Date.now()) {
  if (!input || typeof input!=='object') fail('Ledger event required');
  const event = {
    eventId:String(input.eventId||''),
    employeeId:String(input.employeeId||''),
    delta:input.delta,
    type:String(input.type||''),
    actorUid:String(input.actorUid||''),
    sessionId:String(input.sessionId||''),
    generation:Number(input.generation),
    teamId:input.teamId ? String(input.teamId) : null,
    auditSessionId:input.auditSessionId ? String(input.auditSessionId) : null,
    reason:input.reason ? String(input.reason).trim() : null,
    evidenceRef:input.evidenceRef ? String(input.evidenceRef).trim() : null
  };
  if (!ID_RE.test(event.eventId)) fail('Invalid event id');
  if (!EMP_RE.test(event.employeeId)) fail('Invalid employee id');
  if (!Number.isSafeInteger(event.delta) || event.delta===0 || Math.abs(event.delta)>1000) fail('Invalid point delta');
  if (!EVENT_TYPES.has(event.type)) fail('Unsupported ledger event type');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(event.actorUid)) fail('Invalid actor UID');
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(event.sessionId) || !Number.isSafeInteger(event.generation) || event.generation<1) fail('Invalid session tuple');
  if (event.type==='pop_quiz_wrong' && event.delta>=0) fail('Wrong Pop Quiz answers must be negative');
  if (event.type==='audit_area' && !event.teamId) fail('Audit Area events require team attribution');
  if (event.type==='individual_audit_reward' && (event.delta<=0 || !event.auditSessionId)) fail('Individual audit reward requires a positive per-session event');
  if (event.type==='spv_appreciation' && (event.delta<=0 || !event.reason || !event.evidenceRef)) fail('SPV appreciation requires positive points, reason and evidence');
  if (event.type==='point_adjustment' && !event.reason) fail('Point adjustment requires a reason');

  const lease=await txn.get('lease:'+event.actorUid);
  if (!lease || lease.status!=='active' || lease.sessionId!==event.sessionId ||
      Number(lease.generation)!==event.generation || Number(lease.expiresAt)<=now) {
    fail('SPV session is no longer active',409);
  }

  const eventKey='ledger:event:'+event.eventId;
  const prior=await txn.get(eventKey);
  if (prior) {
    if (!samePayload(prior,event)) fail('Event id already used with a different payload',409);
    return {ok:true,duplicate:true,event:prior,balance:await txn.get('ledger:balance:'+event.employeeId)||0};
  }

  const balanceKey='ledger:balance:'+event.employeeId;
  const previous=Number(await txn.get(balanceKey)||0);
  if (!Number.isSafeInteger(previous)) fail('Stored ledger balance is invalid',500);
  const balance=previous+event.delta;
  if (!Number.isSafeInteger(balance)) fail('Ledger balance overflow',422);
  const committed={...event,createdAt:now,balanceAfter:balance};
  await txn.put(eventKey,committed);
  await txn.put(balanceKey,balance);
  // The outbox is written in the same transaction. A separate projector can
  // retry RTDB projection without applying the point event twice.
  await txn.put('ledger:outbox:'+event.eventId,{eventId:event.eventId,status:'pending',createdAt:now});
  return {ok:true,duplicate:false,event:committed,balance};
}
