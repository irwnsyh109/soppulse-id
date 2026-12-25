// Corrective Action transaction primitives. This module is intentionally isolated
// until the authenticated Worker route and source-finding adapter are integrated.
const ID_RE=/^[A-Za-z0-9_-]{16,128}$/;
const EMP_RE=/^[A-Za-z0-9_-]{3,20}$/;
const TEAM_RE=/^[A-Za-z0-9_-]{1,128}$/;
const STATUSES=new Set(['open','in_progress','submitted','verified','rejected']);
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function clean(value,max){return String(value??'').trim().slice(0,max);}
function canonical(value){return JSON.stringify(value,Object.keys(value||{}).sort());}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
export async function createCorrectiveAction(txn,input,now=Date.now()){
  const eventId=clean(input?.eventId,128),actionId=clean(input?.actionId,128);
  const sourceFindingId=clean(input?.sourceFindingId,128),teamId=clean(input?.teamId,128);
  const actorUid=clean(input?.actorUid,128),actorRole=clean(input?.actorRole,16);
  const assignedEmployeeId=clean(input?.assignedEmployeeId,20);
  const title=clean(input?.title,120),description=clean(input?.description,1200);
  const priority=clean(input?.priority,16),dueAt=Number(input?.dueAt);
  if(!ID_RE.test(eventId)||!ID_RE.test(actionId)||!ID_RE.test(sourceFindingId))fail('Invalid corrective action identity');
  if(!TEAM_RE.test(teamId)||!actorUid||actorRole!=='spv'||!EMP_RE.test(assignedEmployeeId))fail('Invalid corrective action assignment');
  if(title.length<3||description.length<5||!['low','medium','high','critical'].includes(priority))fail('Corrective action details are incomplete');
  if(!Number.isSafeInteger(dueAt)||dueAt<=now||dueAt>now+366*24*60*60*1000)fail('Due date must be in the future and within one year');
  const existingEvent=await txn.get('operation:corrective-event:'+eventId);
  const payload={eventId,actionId,sourceFindingId,teamId,assignedEmployeeId,title,description,priority,dueAt,actorUid,actorRole};
  if(existingEvent){if(!same(existingEvent.payload,payload))fail('Event ID already used with a different payload',409);return {duplicate:true,action:await txn.get('operation:corrective-action:'+actionId)};}
  const finding=await txn.get('operation:audit-finding:'+sourceFindingId);
  if(!finding||finding.status==='archived'||String(finding.teamId||'')!==teamId)fail('Source audit finding not found in the assigned team',404);
  if(await txn.get('operation:corrective-action:'+actionId))fail('Corrective action ID already exists',409);
  const action={id:actionId,sourceFindingId,teamId,assignedEmployeeId,title,description,priority,dueAt,status:'open',createdAt:now,createdBy:actorUid,updatedAt:now,version:1,evidence:[],history:[{eventId,from:null,to:'open',actorUid,actorRole,at:now,note:'Corrective action created'}]};
  await txn.put('operation:corrective-action:'+actionId,action);
  await txn.put('operation:corrective-event:'+eventId,{eventId,actionId,command:'create',payload,createdAt:now});
  return {duplicate:false,action};
}
export async function transitionCorrectiveAction(txn,input,now=Date.now()){
  const eventId=clean(input?.eventId,128),actionId=clean(input?.actionId,128);
  const actorUid=clean(input?.actorUid,128),actorRole=clean(input?.actorRole,16);
  const target=clean(input?.status,20),note=clean(input?.note,500);
  const evidence=input?.evidence;
  if(!ID_RE.test(eventId)||!ID_RE.test(actionId)||!actorUid||!STATUSES.has(target))fail('Invalid corrective action transition');
  if(!note)fail('A transition note is required');
  if(evidence!==undefined&&(!evidence||typeof evidence!=='object'||Array.isArray(evidence)))fail('Invalid evidence metadata');
  const priorEvent=await txn.get('operation:corrective-event:'+eventId);
  if(priorEvent){if(priorEvent.actionId!==actionId||priorEvent.status!==target||priorEvent.actorUid!==actorUid)fail('Event ID already used with a different payload',409);return {duplicate:true,action:await txn.get('operation:corrective-action:'+actionId)};}
  const action=await txn.get('operation:corrective-action:'+actionId);
  if(!action)fail('Corrective action not found',404);
  const from=action.status;
  const allowed=(actorRole==='employee'&&action.assignedEmployeeId===input.employeeId&&from==='open'&&target==='in_progress')||
    (actorRole==='employee'&&action.assignedEmployeeId===input.employeeId&&from==='in_progress'&&target==='submitted')||
    (actorRole==='spv'&&String(input.teamId||'')===action.teamId&&from==='submitted'&&['verified','rejected'].includes(target))||
    (actorRole==='spv'&&String(input.teamId||'')===action.teamId&&from==='open'&&target==='in_progress');
  if(!allowed)fail('Role, assignment, team, or status transition is not authorized',403);
  let nextEvidence=action.evidence||[];
  if(target==='submitted'){
    if(!evidence)fail('Evidence metadata is required before submission');
    const label=clean(evidence.label,100),locator=clean(evidence.locator,500),mimeType=clean(evidence.mimeType,100),size=Number(evidence.size);
    if(label.length<2||!/^https:\/\//i.test(locator)||!mimeType||!Number.isSafeInteger(size)||size<1||size>10*1024*1024)fail('Evidence metadata is invalid');
    nextEvidence=[...nextEvidence,{id:eventId,label,locator,mimeType,size,uploadedBy:actorUid,uploadedAt:now}];
  }else if(evidence!==undefined)fail('Evidence can only be attached when submitting work');
  const updated={...action,status:target,evidence:nextEvidence,updatedAt:now,version:Number(action.version||0)+1,history:[...(action.history||[]),{eventId,from,to:target,actorUid,actorRole,at:now,note}]};
  await txn.put('operation:corrective-action:'+actionId,updated);
  await txn.put('operation:corrective-event:'+eventId,{eventId,actionId,status:target,actorUid,actorRole,createdAt:now});
  return {duplicate:false,action:updated};
}
export async function listCorrectiveActions(txn,{teamId,employeeId,limit=100}={}){
  const prefix='operation:corrective-action:',rows=await txn.list({prefix,limit:Math.min(200,Math.max(1,Number(limit)||100))});
  return [...rows.values()].filter(row=>(!teamId||row.teamId===teamId)&&(!employeeId||row.assignedEmployeeId===employeeId)).sort((a,b)=>Number(b.updatedAt)-Number(a.updatedAt));
}
