const META_PATH='soppulse_v11/meta';
const MAX_PAGES=20;
const MAX_EVENTS=500;
const ID_RE=/^[A-Za-z0-9_-]{16,128}$/;
const EMP_RE=/^[A-Za-z0-9_-]{1,64}$/;

function pemBytes(pem){
  const base64=String(pem||'').replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\\s/g,'');
  const binary=atob(base64),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function base64Url(value){
  const bytes=value instanceof Uint8Array?value:new TextEncoder().encode(String(value));
  let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
async function serviceAccessToken(account){
  const now=Math.floor(Date.now()/1000);
  const header=base64Url(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claim=base64Url(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/firebase.database',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600}));
  const unsigned=header+'.'+claim;
  const key=await crypto.subtle.importKey('pkcs8',pemBytes(account.private_key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned)));
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+base64Url(signature)})});
  if(!response.ok)throw new Error('Google OAuth token request failed: HTTP '+response.status);
  const data=await response.json();if(!data.access_token)throw new Error('Google OAuth returned no access token');
  return data.access_token;
}
function databaseRoot(value){
  let url;try{url=new URL(String(value||''));}catch(_){throw new Error('FIREBASE_DATABASE_URL is missing or invalid');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!(url.hostname.endsWith('.firebaseio.com')||url.hostname.endsWith('.firebasedatabase.app')))throw new Error('FIREBASE_DATABASE_URL must be an HTTPS Firebase RTDB root URL');
  return url.origin;
}
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
function projectionPath(event){
  if(!EMP_RE.test(String(event.employeeId||''))||!ID_RE.test(String(event.eventId||'')))throw new Error('Outbox event has an invalid employee or event ID');
  return 'soppulse_v11/ledgerProjection/'+encodeURIComponent(event.employeeId)+'/events/'+encodeURIComponent(event.eventId);
}
export function summarizeMembershipIntegrity({members={},claims={},employees={},pending={},archives={},approvalEvents=null}={}){
  const issues=[],membershipByEmployee=new Map();
  const add=(code,employeeId,uid,detail)=>issues.push({code,employeeId:String(employeeId||''),uid:String(uid||''),detail});
  for(const [uid,row] of Object.entries(members||{})){
    if(!row||typeof row!=='object'||Array.isArray(row)||!row.empId){
      add('malformed_membership_record','',uid,'Membership record is empty, malformed, or missing its Employee ID.');
      continue;
    }
    const employeeId=String(row.empId);
    const rows=membershipByEmployee.get(employeeId)||[];rows.push([uid,row]);membershipByEmployee.set(employeeId,rows);
    if(!['pending','approved','rejected','disabled'].includes(String(row.status||'')))add('unknown_membership_status',employeeId,uid,'Membership status is not recognized.');
    const claim=claims?.[employeeId];
    if(!claim)add('membership_without_employee_id_claim',employeeId,uid,'Membership has no Employee ID claim; the identity reservation cannot be verified.');
    else if(String(claim.uid||'')!==uid||String(claim.empId||'')!==employeeId)add('membership_employee_id_claim_owner_mismatch',employeeId,uid,'Employee ID claim is not owned by this membership UID.');
    if(row.status==='approved'&&(!employees?.[employeeId]||String(employees[employeeId]?.id||'')!==employeeId))add('approved_without_profile',employeeId,uid,'Approved membership has no matching employee profile.');
    if(row.status==='pending'&&(!pending?.[employeeId]||String(pending[employeeId]?.uid||'')!==uid||String(pending[employeeId]?.empId||'')!==employeeId))add('pending_without_signup',employeeId,uid,'Pending membership has no matching pending signup.');
    if(row.status==='rejected'&&pending?.[employeeId]&&String(pending[employeeId]?.uid||'')===uid)add('rejected_with_pending_signup',employeeId,uid,'Rejected membership still has a pending signup row.');
    if(row.status==='disabled'&&row.disabledReason==='profile_removed'){
      const archive=archives?.[employeeId];
      if(!archive||String(archive.uid||'')!==uid||String(archive.employee?.id||'')!==employeeId)add('disabled_without_matching_archive',employeeId,uid,'Disabled membership has no recovery archive bound to the same UID and Employee ID.');
    }
  }
  for(const [employeeId,rows] of membershipByEmployee)if(rows.length>1)add('duplicate_membership_employee_id',employeeId,'','More than one Firebase UID has this Employee ID.');
  for(const [employeeId,profile] of Object.entries(employees||{})){
    if(!profile||typeof profile!=='object'||Array.isArray(profile)){
      add('malformed_employee_profile',employeeId,'','Employee profile is empty or malformed.');
      continue;
    }
    const owners=membershipByEmployee.get(employeeId)||[];
    if(owners.length===0)add('profile_without_membership',employeeId,'','Employee profile has no membership record.');
    else if(!owners.some(([,row])=>row.status==='approved'&&String(row.empId||'')===employeeId))add('profile_membership_not_approved',employeeId,'','Employee profile exists but no matching membership is approved.');
    if(String(profile.id||'')!==employeeId)add('profile_id_mismatch',employeeId,'','Employee profile key and internal ID do not match.');
  }
  for(const [employeeId,archive] of Object.entries(archives||{})){
    if(!archive||typeof archive!=='object'||Array.isArray(archive)){
      add('malformed_recovery_archive',employeeId,'','Recovery archive is empty or malformed.');
      continue;
    }
    const member=members?.[String(archive.uid||'')];
    if(!member||member.status!=='disabled'||member.disabledReason!=='profile_removed'||String(member.empId||'')!==employeeId||String(archive.employee?.id||'')!==employeeId)add('orphan_recovery_archive',employeeId,String(archive.uid||''),'Recovery archive is not bound to a matching disabled membership.');
  }
  for(const [employeeId,claim] of Object.entries(claims||{})){
    if(!claim||typeof claim!=='object'||Array.isArray(claim)){
      add('malformed_employee_id_claim',employeeId,'','Employee ID claim is empty or malformed.');
      continue;
    }
    const uid=String(claim.uid||''),member=members?.[uid];
    if(String(claim.empId||'')!==employeeId)add('claim_employee_id_mismatch',employeeId,uid,'Claim key and Employee ID do not match.');
    if(!member||String(member.empId||'')!==employeeId)add('claim_without_membership',employeeId,uid,'Employee ID claim has no matching membership owner.');
    else if(!['disabled'].includes(String(member.status||''))&&String(claim.status||'')!==String(member.status||''))add('claim_status_mismatch',employeeId,uid,'Claim and membership lifecycle statuses differ.');
    if((membershipByEmployee.get(employeeId)||[]).some(([otherUid])=>otherUid!==uid))add('claim_owner_conflict',employeeId,uid,'Another UID also has a membership for this Employee ID.');
  }
  for(const [employeeId,row] of Object.entries(pending||{})){
    if(!row||typeof row!=='object'||Array.isArray(row)){
      add('malformed_pending_signup',employeeId,'','Pending signup record is empty or malformed.');
      continue;
    }
    const uid=String(row.uid||''),member=members?.[uid];
    if(String(row.empId||'')!==employeeId||!member||member.status!=='pending'||String(member.empId||'')!==employeeId)add('orphan_pending_signup',employeeId,uid,'Pending signup has no matching pending membership.');
  }
  const counts={};for(const issue of issues)counts[issue.code]=(counts[issue.code]||0)+1;
  // Missing profiles are only safe to retry through the durable approval outbox when
  // membership, claim ownership and Employee ID are all unambiguous. This audit never
  // creates or overwrites profiles; it only identifies records eligible for replay.
  const duplicateEmployeeIds=new Set([...membershipByEmployee].filter(([,rows])=>rows.length>1).map(([employeeId])=>employeeId));
  const recoveryHints=issues.filter(issue=>issue.code==='approved_without_profile').map(issue=>{
    const member=members?.[issue.uid],claim=claims?.[issue.employeeId];
    const identityMatches=!!member&&member.status==='approved'&&String(member.empId||'')===issue.employeeId&&
      !!claim&&String(claim.uid||'')===issue.uid&&String(claim.empId||'')===issue.employeeId&&String(claim.status||'')==='approved'&&
      !duplicateEmployeeIds.has(issue.employeeId)&&!employees?.[issue.employeeId]&&!pending?.[issue.employeeId]&&!archives?.[issue.employeeId];
    const matchingApproval=(Array.isArray(approvalEvents)?approvalEvents:[]).filter(event=>{
      const payload=event?.payload||{};
      return event?.command==='approve_signup'&&payload.status==='approved'&&
        String(payload.employeeId||'')===issue.employeeId&&String(payload.employeeUid||'')===issue.uid&&
        payload.employee&&typeof payload.employee==='object'&&!Array.isArray(payload.employee)&&
        String(payload.employee.id||'')===issue.employeeId&&typeof payload.employee.name==='string'&&
        payload.employee.name.trim().length>=2&&typeof payload.employee.division==='string'&&
        payload.employee.division.trim().length>=2;
    });
    const event=matchingApproval.length===1?matchingApproval[0]:null;
    const sourceVerified=identityMatches&&event;
    return {employeeId:issue.employeeId,uid:issue.uid,identityVerified:identityMatches,status:!identityMatches?'manual_review':event?'approval_event_pending':'manual_review',eventId:event?String(event.eventId||''):null,approvalEventCount:matchingApproval.length,nextStep:!identityMatches?'Resolve membership/claim conflicts before recovery.':event?'A matching durable approval event exists; let the scheduled projector retry it. Do not create a profile manually.':'No unique matching pending approval event was found; use manual review and an authoritative source.',automaticRepair:false};
  });
  return {ok:true,checked:{memberships:Object.keys(members||{}).length,claims:Object.keys(claims||{}).length,employees:Object.keys(employees||{}).length,pending:Object.keys(pending||{}).length,archives:Object.keys(archives||{}).length},issueCount:issues.length,counts,issues:issues.slice(0,200),truncated:issues.length>200,recovery:{profileRecoveryHints:recoveryHints,automaticWrites:0,readOnly:true},readOnly:true};
}
export async function runMembershipIntegrityAudit(env){
  const base=databaseRoot(env.FIREBASE_DATABASE_URL);
  if(!env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error('Firebase service account is not configured');
  const account=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if(!account.client_email||!account.private_key)throw new Error('Firebase service account JSON is invalid');
  const token=await serviceAccessToken(account);
  const paths=['soppulse_members_v11','soppulse_employee_id_claims','soppulse_v11/employees','soppulse_pending_v11','soppulse_disabled_employees_v1'];
  const responses=await Promise.all(paths.map(path=>firebaseRequest(base,path,token)));
  if(responses.some(response=>!response.ok))throw new Error('Membership integrity audit could not read all required Firebase paths');
  const [members,claims,employees,pending,archives]=await Promise.all(responses.map(response=>response.json()));
  let approvalEvents=null,approvalOutboxStatus='unavailable';
  try{
    const apiRoot=String(env.LEDGER_OUTBOX_API_URL||'').trim(),apiToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
    if(apiRoot&&apiToken){
      const apiUrl=new URL(apiRoot);
      if(apiUrl.protocol==='https:'&&!apiUrl.username&&!apiUrl.password&&!apiUrl.search&&!apiUrl.hash){
        const page=await callOutbox(apiUrl.toString(),'/internal/operations/outbox/read',apiToken,{});
        approvalEvents=(page.items||[]).map(item=>item?.event).filter(Boolean);
        approvalOutboxStatus='read';
      }
    }
  }catch(_){approvalEvents=null;approvalOutboxStatus='unavailable';}
  const audit=summarizeMembershipIntegrity({members,claims,employees,pending,archives,approvalEvents});
  if(approvalOutboxStatus!=='read'){
    audit.recovery.approvalOutboxStatus=approvalOutboxStatus;
    audit.recovery.profileRecoveryHints=audit.recovery.profileRecoveryHints.map(hint=>hint.identityVerified?{...hint,status:'source_check_unavailable',eventId:null,nextStep:'Approval outbox could not be checked; do not replay or create a profile. Retry the audit later or use manual review.'}:hint);
  }else audit.recovery.approvalOutboxStatus='read';
  return {...audit,auditedAt:new Date().toISOString()};
}
async function firebaseRequest(base,path,token,init={}){
  const normalized=String(path||'').replace(/^\/+|\/+$/g,'');
  return fetch(base+'/'+(normalized?normalized:'')+'.json?access_token='+encodeURIComponent(token),init);
}
function todayWib(){
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}
export async function projectEmployeeBalance(base,token,event){
  const day=String(event.scoreDate||''),daily=Number(event.dailyBalanceAfter),lifetime=Number(event.balanceAfter),version=Number(event.ledgerVersion);
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day)||!Number.isSafeInteger(daily)||!Number.isSafeInteger(lifetime)||!Number.isSafeInteger(version)||version<1)return {status:'skipped'};
  if(!['pop_quiz_session','online_quiz_answer','individual_audit_session','audit_area','area_improvement','point_adjustment','employee_ledger_reset'].includes(String(event.type)))return {status:'skipped'};
  const path='soppulse_v11/employees/'+encodeURIComponent(String(event.employeeId));
  for(let attempt=0;attempt<5;attempt++){
    const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
    if(!read.ok)throw new Error('Firebase employee score read failed: HTTP '+read.status);
    const employee=await read.json();
    if(!employee||String(employee.id||'')!==String(event.employeeId))throw new Error('Ledger event references an employee profile that does not exist');
    const currentVersion=Number(employee.ledgerVersion||0);
    if(!Number.isSafeInteger(currentVersion)||currentVersion<0)throw new Error('Employee Ledger projection version is invalid');
    if(version<currentVersion)return {status:'already-current',employeeId:event.employeeId,ledgerVersion:currentVersion};
    if(version===currentVersion){
      if(Number(employee.ledgerBalance)!==lifetime)throw new Error('Employee Ledger projection version collision: lifetime balance differs');
      if(String(employee.ledgerScoreDate||'')===day&&Number(employee.ledgerDailyScore)!==daily)throw new Error('Employee Ledger projection version collision: daily balance differs');
      return {status:'already-current',employeeId:event.employeeId,ledgerVersion:currentVersion};
    }
    if(version!==currentVersion+1)throw new Error('Ledger projection sequence gap for '+event.employeeId+': expected '+(currentVersion+1)+' but received '+version);
    const patch={ledgerBalance:lifetime,ledgerVersion:version};
    const snapshot=employee.dailySnapshots?.[day];
    if(snapshot&&Number(snapshot.schemaVersion)>=2&&snapshot.date===day&&['daily_ledger_v3'].includes(String(snapshot.source||'')))patch['dailySnapshots/'+day+'/netScore']=daily;
    if(day===todayWib())Object.assign(patch,{ledgerScoreDate:day,ledgerDailyScore:daily,baseScore:0,finalScore:daily,liveScore:daily,closingScore:daily,manualAdj:0});
    const etag=read.headers.get('etag');
    const update=await firebaseRequest(base,path,token,{method:'PATCH',headers:{'content-type':'application/json',...(etag?{'if-match':etag}:{})},body:JSON.stringify(patch)});
    if(update.status===412)continue;
    if(!update.ok)throw new Error('Firebase employee Ledger balance projection failed: HTTP '+update.status);
    return {status:'updated',employeeId:event.employeeId,scoreDate:day,dailyBalance:daily,lifetimeBalance:lifetime,ledgerVersion:version};
  }
  throw new Error('Employee Ledger projection remained contended after five compare-and-set attempts');
}
async function projectTeamBalance(base,token,event){
  const day=String(event.scoreDate||''),daily=Number(event.teamDailyBalanceAfter),lifetime=Number(event.teamBalanceAfter),version=Number(event.teamLedgerVersion),teamId=String(event.teamId||''),type=String(event.type||''),delta=Number(event.delta),severity=String(event.severity||''),division=String(event.division||'').trim(),brand=String(event.brand||'').trim();
  const validAreaType=type==='audit_area'?delta<0&&['ringan','sedang','berat'].includes(severity):type==='area_improvement'?delta>0:true;
  if(event.attributionScope!=='brand'||!['audit_area','area_improvement'].includes(type)||!validAreaType||!division||!brand||!Number.isSafeInteger(delta)||!ID_RE.test(String(event.eventId||''))||!EMP_RE.test(String(event.employeeId||''))||! /^[A-Za-z0-9_-]{1,128}$/.test(teamId)||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||!Number.isSafeInteger(daily)||!Number.isSafeInteger(lifetime)||!Number.isSafeInteger(version)||version<1)throw new Error('Brand Ledger projection payload is invalid');
  const path='soppulse_v11/teamLedgerProjection/'+encodeURIComponent(teamId);
  for(let attempt=0;attempt<5;attempt++){
    const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
    if(!read.ok)throw new Error('Firebase team Ledger read failed: HTTP '+read.status);
    const current=await read.json()||{};
    if(!current||typeof current!=='object'||Array.isArray(current))throw new Error('Team Ledger projection record is invalid');
    if(current.dailyBalances!==undefined&&current.dailyBalances!==null&&(typeof current.dailyBalances!=='object'||Array.isArray(current.dailyBalances)))throw new Error('Team Ledger daily balance map is invalid');
    const dailyBalances={...(current.dailyBalances||{})};
    for(const [key,value] of Object.entries(dailyBalances))if(!/^\d{4}-\d{2}-\d{2}$/.test(key)||!Number.isSafeInteger(value)||!Number.isFinite(Date.parse(key+'T00:00:00Z'))||new Date(key+'T00:00:00Z').toISOString().slice(0,10)!==key)throw new Error('Team Ledger daily balance entry is invalid');
    if(current.recentEvents!==undefined&&current.recentEvents!==null&&!Array.isArray(current.recentEvents))throw new Error('Team Ledger recent event history is invalid');
    if(current.monthlyBalances!==undefined&&current.monthlyBalances!==null&&(typeof current.monthlyBalances!=='object'||Array.isArray(current.monthlyBalances)))throw new Error('Team Ledger monthly balance map is invalid');
    const monthlyBalances={...(current.monthlyBalances||{})};
    for(const [key,value] of Object.entries(monthlyBalances))if(!/^\d{4}-\d{2}$/.test(key)||!Number.isSafeInteger(value))throw new Error('Team Ledger monthly balance entry is invalid');
    const currentVersion=Number(current.ledgerVersion||0);
    if(!Number.isSafeInteger(currentVersion)||currentVersion<0)throw new Error('Team Ledger projection version is invalid');
    if(version<=currentVersion){
      if(version===currentVersion&&(Number(current.ledgerBalance)!==lifetime||Number(current.dailyBalances?.[day])!==daily))throw new Error('Team Ledger projection version collision');
      return {status:'already-current',teamId,ledgerVersion:currentVersion};
    }
    if(version!==currentVersion+1)throw new Error('Team Ledger projection sequence gap for '+teamId);
    const etag=read.headers.get('etag');if(!etag)throw new Error('Team Ledger compare-and-set token is missing');
    const historyEntry={eventId:String(event.eventId||''),type:String(event.type||''),delta:Number(event.delta),severity:String(event.severity||''),employeeId:String(event.employeeId||''),scoreDate:day,createdAt:Number(event.createdAt)||Date.now(),attributionScope:'brand'};
    if(!/^[A-Za-z0-9_-]{16,128}$/.test(historyEntry.eventId)||!Number.isSafeInteger(historyEntry.delta))throw new Error('Team Ledger history event is invalid');
    const month=day.slice(0,7);
    const previousMonth=Number(monthlyBalances[month]||0);
    if(!Number.isSafeInteger(previousMonth)||!Number.isSafeInteger(previousMonth+historyEntry.delta))throw new Error('Team Ledger monthly balance is invalid');
    monthlyBalances[month]=previousMonth+historyEntry.delta;
    const recentEvents=[...(Array.isArray(current.recentEvents)?current.recentEvents:[]).filter(item=>item&&item.eventId!==historyEntry.eventId),historyEntry].slice(-100);
    const next={...current,teamId,division:String(event.division||''),brand:String(event.brand||''),ledgerBalance:lifetime,ledgerVersion:version,dailyBalances:{...dailyBalances,[day]:daily},monthlyBalances,recentEvents,updatedAt:Number(event.createdAt)||Date.now()};
    const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
    if(write.status===412)continue;
    if(!write.ok)throw new Error('Firebase team Ledger projection failed: HTTP '+write.status);
    return {status:'updated',teamId,scoreDate:day,dailyBalance:daily,lifetimeBalance:lifetime,ledgerVersion:version};
  }
  throw new Error('Team Ledger projection remained contended after five compare-and-set attempts');
}
async function projectEmployeeLedgerNotification(base,token,event){
  const type=String(event.type||''),scope=String(event.attributionScope||'individual');
  const eligible=new Set(['pop_quiz_session','online_quiz_answer','individual_audit_session','point_adjustment','audit_area','area_improvement']);
  if(!eligible.has(type)||(['audit_area','area_improvement'].includes(type)&&scope!=='individual'))return {status:'skipped'};
  const employeeId=String(event.employeeId||'');
  if(!EMP_RE.test(employeeId)||!ID_RE.test(String(event.eventId||'')))throw new Error('Ledger notification identity is invalid');
  const claimRead=await firebaseRequest(base,'soppulse_employee_id_claims/'+encodeURIComponent(employeeId),token);
  if(!claimRead.ok)throw new Error('Employee notification identity lookup failed: HTTP '+claimRead.status);
  const claim=await claimRead.json();
  const targetUid=String(claim?.uid||'');
  if(claim?.status!=='approved'||String(claim?.empId||'')!==employeeId||!/^[-A-Za-z0-9_]{8,128}$/.test(targetUid))throw new Error('Ledger notification target is not a uniquely approved employee membership');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(event.eventId))));
  const id='LEDGER_'+Array.from(digest.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  const delta=Number(event.delta)||0;
  let title='Poin diperbarui',body='';
  if(type==='individual_audit_session'){
    title='Audit individu selesai';
    body=delta>0?'Hasil audit meningkatkan skor Anda '+delta+' poin.':delta<0?'Hasil audit mengurangi skor Anda '+Math.abs(delta)+' poin.':'Audit individu selesai. Total poin Anda tidak berubah.';
  }else if(type==='audit_area'||type==='area_improvement'){
    title=type==='audit_area'?'Audit area memengaruhi poin':'Perbaikan area mendapat poin';
    body=delta>0?'Poin Anda bertambah '+delta+'.':'Poin Anda berkurang '+Math.abs(delta)+'.';
  }else if(delta>0)body='Poin Anda bertambah '+delta+' dari '+(type==='online_quiz_answer'?'Pop Quiz Online':'aktivitas operasional')+'.';
  else if(delta<0)body='Poin Anda berkurang '+Math.abs(delta)+' dari aktivitas operasional.';
  else body='Aktivitas operasional selesai. Total poin Anda tidak berubah.';
  const notification={id,uid:targetUid,title,body:body.slice(0,500),ts:Number(event.createdAt)||Date.now(),read:false,source:'ledger_event',sourceId:String(event.eventId)};
  const path='soppulse_notifications_v1/'+encodeURIComponent(targetUid)+'/'+id;
  const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(notification)});
  if(write.ok)return {status:'written',uid:targetUid,notificationId:id};
  if(write.status!==412)throw new Error('Employee Ledger notification write failed: HTTP '+write.status);
  const verify=await firebaseRequest(base,path,token);
  if(!verify.ok)throw new Error('Employee Ledger notification replay verification failed: HTTP '+verify.status);
  if(canonical(await verify.json())!==canonical(notification))throw new Error('Employee Ledger notification ID collision');
  return {status:'already-written',uid:targetUid,notificationId:id};
}
export const OPERATIONAL_FAILURE_NOTIFICATION_THRESHOLD=3;
export async function projectOperationalFailureNotification(base,token,event,outboxRow){
  const failureCount=Number(outboxRow?.failureCount||0);
  if(failureCount<OPERATIONAL_FAILURE_NOTIFICATION_THRESHOLD)return {status:'below-threshold',failureCount};
  const uid=String(event?.actorUid||'');
  if(!/^[-A-Za-z0-9_]{8,128}$/.test(uid))return {status:'skipped-invalid-recipient'};
  const eventId=String(event?.eventId||'');
  if(!ID_RE.test(eventId))throw new Error('Operational failure notification event ID is invalid');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(eventId)));
  const id='SYNC_FAIL_'+Array.from(digest.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  const commandLabels={approve_signup:'persetujuan pendaftaran',delete_employee:'penonaktifan akun',restore_employee:'pemulihan akun',update_employee_profile:'pembaruan profil',update_employee_audit_state:'pembaruan audit karyawan',update_point_rules:'perubahan aturan poin',decide_employee_request:'keputusan pengajuan',reopen_rejected_signup:'pembukaan ulang pendaftaran',write_operational_log:'pencatatan operasional'};
  const workflow=commandLabels[String(event.command||'')]||'operasi administrasi';
  const notification={id,uid,title:'Sinkronisasi perlu perhatian',body:'Proses '+workflow+' belum berhasil disinkronkan setelah beberapa percobaan. Periksa koneksi dan status proses di Laporan/operasional, lalu hubungi Admin jika masih tertahan.',ts:Number(outboxRow.lastFailedAt)||Number(event.createdAt)||Date.now(),read:false,source:'operations',sourceId:eventId,target:'inbox'};
  const path='soppulse_notifications_v1/'+encodeURIComponent(uid)+'/'+id;
  const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(notification)});
  if(write.ok)return {status:'written',uid,notificationId:id,failureCount};
  if(write.status!==412)throw new Error('Operational sync failure notification write failed: HTTP '+write.status);
  const verify=await firebaseRequest(base,path,token);
  if(!verify.ok)throw new Error('Operational sync failure notification replay verification failed: HTTP '+verify.status);
  const existing=await verify.json();
  if(!existing||existing.id!==id||existing.uid!==uid||existing.title!==notification.title||existing.body!==notification.body||existing.source!==notification.source||existing.sourceId!==eventId||existing.target!=='inbox'||typeof existing.read!=='boolean')throw new Error('Operational sync failure notification ID collision');
  return {status:existing.read?'already-read':'already-written',uid,notificationId:id,failureCount};
}
export async function projectSpvAuditNotification(base,token,event){
  const type=String(event.type||'');
  if(!['individual_audit_session','audit_area','area_improvement'].includes(type))return {status:'skipped'};
  const targetUid=String(event.actorUid||'');
  if(!/^[-A-Za-z0-9_]{8,128}$/.test(targetUid))throw new Error('SPV audit notification actor UID is invalid');
  const scope=String(event.attributionScope||'individual');
  if(!['individual','brand'].includes(scope))throw new Error('SPV audit notification attribution scope is invalid');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(event.eventId||''))));
  const id='SPV_AUDIT_'+Array.from(digest.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  const delta=Number(event.delta)||0;
  const employeeLabel=scope==='individual'?' untuk karyawan '+String(event.employeeId||''):'';
  let title,body;
  if(type==='individual_audit_session'){
    title='Audit individu selesai';
    body='Audit individu'+employeeLabel+' selesai. '+(delta>0?'Skor berubah naik '+delta+' poin.':delta<0?'Skor berubah turun '+Math.abs(delta)+' poin.':'Tidak ada perubahan poin.');
  }else if(type==='audit_area'){
    title='Temuan Audit Area';
    body='Temuan area '+String(event.brand||'')+' — '+String(event.division||'')+'. Tingkat '+String(event.severity||'')+'.'+(scope==='individual'?' Poin terkait karyawan '+String(event.employeeId||'')+'.':'');
  }else{
    title='Perbaikan Area selesai';
    body='Perbaikan area '+String(event.brand||'')+' — '+String(event.division||'')+' telah dicatat.'+(scope==='individual'?' Poin terkait karyawan '+String(event.employeeId||'')+'.':'');
  }
  const notification={id,uid:targetUid,title,body:body.slice(0,500),ts:Number(event.createdAt)||Date.now(),read:false,source:'ledger_event',sourceId:String(event.eventId),target:'spv'};
  const path='soppulse_notifications_v1/'+encodeURIComponent(targetUid)+'/'+id;
  const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(notification)});
  if(write.ok)return {status:'written',uid:targetUid,notificationId:id};
  if(write.status!==412)throw new Error('SPV audit notification write failed: HTTP '+write.status);
  const verify=await firebaseRequest(base,path,token);
  if(!verify.ok)throw new Error('SPV audit notification replay verification failed: HTTP '+verify.status);
  const existing=await verify.json();
  if(!existing||existing.id!==id||existing.uid!==targetUid||existing.title!==notification.title||existing.body!==notification.body||existing.ts!==notification.ts||existing.source!==notification.source||existing.sourceId!==notification.sourceId||existing.target!=='spv'||typeof existing.read!=='boolean')throw new Error('SPV audit notification ID collision');
  return {status:existing.read?'already-read':'already-written',uid:targetUid,notificationId:id};
}
async function projectSignupDecisionNotification(base,token,event,uid,status){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(event.eventId))));
  const id='SIGNUP_'+Array.from(digest.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  const approved=status==='approved';
  const notification={
    id,uid,title:approved?'Pendaftaran disetujui':'Pendaftaran ditolak',
    body:approved?'Pendaftaran Anda telah disetujui. Akun SOPPulse Anda sudah aktif.':'Pendaftaran Anda belum dapat disetujui. Silakan hubungi Admin untuk informasi lebih lanjut.',
    ts:Number(event.createdAt)||Date.now(),read:false,source:'operations',sourceId:String(event.eventId),target:'inbox'
  };
  const path='soppulse_notifications_v1/'+encodeURIComponent(uid)+'/'+id;
  const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(notification)});
  if(write.ok)return {status:'written',uid,notificationId:id};
  if(write.status!==412)throw new Error('Employee signup decision notification write failed: HTTP '+write.status);
  const verify=await firebaseRequest(base,path,token);
  if(!verify.ok)throw new Error('Employee signup decision notification replay verification failed: HTTP '+verify.status);
  const existing=await verify.json();
  if(!existing||existing.id!==id||existing.uid!==uid||existing.title!==notification.title||existing.body!==notification.body||existing.ts!==notification.ts||existing.source!==notification.source||existing.sourceId!==notification.sourceId||existing.target!=='inbox'||typeof existing.read!=='boolean')throw new Error('Employee signup decision notification ID collision');
  return {status:existing.read?'already-read':'already-written',uid,notificationId:id};
}
async function projectEmployeeAccountNotification(base,token,event,uid,title,body){
  if(!/^[-A-Za-z0-9_]{8,128}$/.test(String(uid||'')))throw new Error('Employee account notification target UID is invalid');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(event.eventId))));
  const id='ACCOUNT_'+Array.from(digest.slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('');
  const notification={id,uid,title:String(title).slice(0,120),body:String(body).slice(0,500),ts:Number(event.createdAt)||Date.now(),read:false,source:'operations',sourceId:String(event.eventId),target:'inbox'};
  const path='soppulse_notifications_v1/'+encodeURIComponent(uid)+'/'+id;
  const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(notification)});
  if(write.ok)return {status:'written',uid,notificationId:id};
  if(write.status!==412)throw new Error('Employee account notification write failed: HTTP '+write.status);
  const verify=await firebaseRequest(base,path,token);
  if(!verify.ok)throw new Error('Employee account notification replay verification failed: HTTP '+verify.status);
  const existing=await verify.json();
  if(!existing||existing.id!==id||existing.uid!==uid||existing.title!==notification.title||existing.body!==notification.body||existing.ts!==notification.ts||existing.source!==notification.source||existing.sourceId!==notification.sourceId||existing.target!=='inbox'||typeof existing.read!=='boolean')throw new Error('Employee account notification ID collision');
  return {status:existing.read?'already-read':'already-written',uid,notificationId:id};
}
async function projectEvent(base,token,event,env={}){
  const path=projectionPath(event),headers={'content-type':'application/json'};
  const put=await firebaseRequest(base,path,token,{method:'PUT',headers:{...headers,'if-match':'null_etag'},body:JSON.stringify(event)});
  let status='written';
  if(!put.ok){
    if(put.status!==412)throw new Error('Firebase projection write failed: HTTP '+put.status);
    const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
    if(!read.ok)throw new Error('Firebase projection verification failed: HTTP '+read.status);
    const existing=await read.json();
    if(canonical(existing)!==canonical(event))throw new Error('Projection event ID collision: existing Firebase event differs from Ledger payload');
    status='already-projected';
  }
  const employeeProjection=await projectEmployeeBalance(base,token,event);
  const teamProjection=event.attributionScope==='brand'?await projectTeamBalance(base,token,event):{status:'skipped'};
  const notificationsEnabled=String(env.ENABLE_LEDGER_NOTIFICATIONS||'').toLowerCase()==='true';
  const notificationProjection=notificationsEnabled?await projectEmployeeLedgerNotification(base,token,event):{status:'disabled'};
  const spvNotificationProjection=notificationsEnabled?await projectSpvAuditNotification(base,token,event):{status:'disabled'};
  return {status,employeeProjection,teamProjection,notificationProjection,spvNotificationProjection};
}
async function callOutbox(apiRoot,route,token,payload={}){
  const url=new URL(route,apiRoot.endsWith('/')?apiRoot:apiRoot+'/');
  const response=await fetch(url.toString(),{method:'POST',headers:{'content-type':'application/json','x-ledger-projector-token':token},body:JSON.stringify(payload)});
  let data;try{data=await response.json();}catch(_){throw new Error('Outbox API returned invalid JSON');}
  if(!response.ok||data.ok!==true)throw new Error(data.error||'Outbox API failed: HTTP '+response.status);
  return data;
}
const ZERO_SCORE_LOG_ACTIONS=new Set(['POP_QUIZ_SUBMIT','AUDIT_AREA','AUDIT_INDIVIDU','AREA_IMPROVEMENT','POINT_CORRECTION']);
function zeroScoreProjectionEmployee(raw,id){
  const next={...(raw||{}),id:String(raw?.id||id)};
  Object.assign(next,{baseScore:0,finalScore:0,liveScore:0,closingScore:0,manualAdj:0,ledgerBalance:0,ledgerDailyScore:0,ledgerScoreDate:'',ledgerVersion:0,scoreDate:''});
  const checks=next.checks&&typeof next.checks==='object'&&!Array.isArray(next.checks)?next.checks:{};
  next.checks={...checks,individualAudit:{grooming:0,uniform:0,hygiene:0,posture:0},individualAuditHistory:[],quizDraftPassCount:0,quizDraftFailCount:0,quizLocked:false,quizSessions:[],areaFindings:[],areaImprovements:[],dirtyCount:0,remedialFixed:false,quizPassCount:0,quizFailCount:0,quizQuestion:''};
  const snapshots=next.dailySnapshots&&typeof next.dailySnapshots==='object'&&!Array.isArray(next.dailySnapshots)?next.dailySnapshots:{};
  next.dailySnapshots=Object.fromEntries(Object.entries(snapshots).map(([day,row])=>[day,{...(row&&typeof row==='object'?row:{}),netScore:0}]));
  // Retired score/history aliases must never be restored from a pre-Ledger profile.
  // Strip retired attendance/shift artifacts from archived legacy profiles; these are data-sanitization keys only, not active features.
  for(const key of ['pointlog','history','score','points','totalScore','totalPoints','scoreHistory','assessmentHistory','attendancePoints','latePoints','attendanceHistory','checkOut','shift','lateWaivedOn'])delete next[key];
  next.attendanceStatus='off';next.checkIn='';
  delete next.pwHash;delete next.firebaseEmail;
  next.updatedAt=Date.now();
  return next;
}
async function projectorFirebaseContext(env){
  const base=databaseRoot(env.FIREBASE_DATABASE_URL);
  if(!env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error('Firebase service account is not configured');
  const account=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if(!account.client_email||!account.private_key)throw new Error('Firebase service account JSON is invalid');
  return {base,token:await serviceAccessToken(account)};
}
async function writeRootPatch(base,token,patch,label){
  if(!Object.keys(patch).length)return;
  const response=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(patch)});
  if(!response.ok)throw new Error(label+' failed: HTTP '+response.status);
}
export async function resetLedgerProjection(env){
  const {base,token}=await projectorFirebaseContext(env);
  const [employeeRead,monthRead,logRead]=await Promise.all([
    firebaseRequest(base,'soppulse_v11/employees',token),
    firebaseRequest(base,'soppulse_v11/months',token),
    firebaseRequest(base,'soppulse_v11/logs',token)
  ]);
  for(const [label,response] of [['employee',employeeRead],['monthly archive',monthRead],['operational log',logRead]])if(!response.ok)throw new Error('Firebase '+label+' reset read failed: HTTP '+response.status);
  const employees=await employeeRead.json()||{},months=await monthRead.json()||{},logs=await logRead.json()||{};
  if(!employees||typeof employees!=='object'||Array.isArray(employees))throw new Error('Firebase employee roster is malformed');
  const updates={};
  let employeesReset=0,monthlyArchivesRemoved=0,scoringLogsRemoved=0;
  for(const [id,raw] of Object.entries(employees)){
    if(!/^[A-Za-z0-9_-]{3,20}$/.test(id)||!raw||typeof raw!=='object'||Array.isArray(raw))continue;
    updates['soppulse_v11/employees/'+id]=zeroScoreProjectionEmployee(raw,id);employeesReset++;
  }
  for(const month of Object.keys(months||{})){updates['soppulse_v11/months/'+month]=null;monthlyArchivesRemoved++;}
  for(const [day,rawRows] of Object.entries(logs||{})){
    const rows=Array.isArray(rawRows)?rawRows:Object.values(rawRows||{});
    const kept=rows.filter(row=>!ZERO_SCORE_LOG_ACTIONS.has(String(row?.action||'')));
    scoringLogsRemoved+=rows.length-kept.length;
    if(kept.length!==rows.length)updates['soppulse_v11/logs/'+day]=kept.length?kept:null;
  }
  const keys=Object.keys(updates);
  for(let offset=0;offset<keys.length;offset+=100){
    const batch={};for(const key of keys.slice(offset,offset+100))batch[key]=updates[key];
    await writeRootPatch(base,token,batch,'Firebase zero-score migration batch '+(Math.floor(offset/100)+1));
  }
  const cleanup={ 'soppulse_v11/ledgerProjection':null,'soppulse_v11/pointlog':null,
    'soppulse_v11/meta/scoreReset':{version:1,status:'running',baseline:0,startedAt:Date.now(),employeesReset,monthlyArchivesRemoved,scoringLogsRemoved} };
  await writeRootPatch(base,token,cleanup,'Firebase Ledger and reset marker cleanup');
  return {status:'reset',employeesReset,monthlyArchivesRemoved,scoringLogsRemoved,at:new Date().toISOString()};
}
export async function completeScoreResetProjection(env){
  const {base,token}=await projectorFirebaseContext(env),now=Date.now();
  const read=await firebaseRequest(base,'soppulse_v11/meta/scoreReset',token);
  if(!read.ok)throw new Error('Firebase score reset marker read failed: HTTP '+read.status);
  const marker=await read.json();
  if(!marker||Number(marker.version)!==1||!['running','completed'].includes(String(marker.status||'')))throw new Error('Firebase score reset marker is missing or invalid');
  if(marker.status==='completed')return {status:'already-completed',completedAt:marker.completedAt||now};
  const completed={...marker,status:'completed',baseline:0,completedAt:now};
  const write=await firebaseRequest(base,'soppulse_v11/meta/scoreReset',token,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(completed)});
  if(!write.ok)throw new Error('Firebase score reset completion marker write failed: HTTP '+write.status);
  const meta=await firebaseRequest(base,'soppulse_v11/meta',token);
  if(!meta.ok)throw new Error('Firebase metadata read failed after score reset: HTTP '+meta.status);
  const current=await meta.json()||{};
  const metaWrite=await firebaseRequest(base,'soppulse_v11/meta',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({lastUpdated:now,scoreReset:completed})});
  if(!metaWrite.ok)throw new Error('Firebase metadata completion projection failed: HTTP '+metaWrite.status);
  return {status:'completed',completedAt:now,employeesReset:marker.employeesReset||0,monthlyArchivesRemoved:marker.monthlyArchivesRemoved||0,scoringLogsRemoved:marker.scoringLogsRemoved||0};
}
async function secretMatches(provided,expected){
  if(typeof provided!=='string'||typeof expected!=='string'||!expected)return false;
  const a=new TextEncoder().encode(provided),b=new TextEncoder().encode(expected);
  let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a[i]||0)^(b[i]||0);
  return diff===0;
}
export async function runLedgerProjection(env){
  const base=databaseRoot(env.FIREBASE_DATABASE_URL);
  const apiRoot=String(env.LEDGER_OUTBOX_API_URL||'').trim();
  const apiToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
  if(!apiRoot||!apiToken||!env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error('Set LEDGER_OUTBOX_API_URL, LEDGER_PROJECTOR_TOKEN and FIREBASE_SERVICE_ACCOUNT_JSON Worker secrets/vars');
  const apiUrl=new URL(apiRoot);
  if(apiUrl.protocol!=='https:'||apiUrl.username||apiUrl.password||apiUrl.search||apiUrl.hash)throw new Error('LEDGER_OUTBOX_API_URL must be a clean HTTPS Worker origin/base URL');
  const account=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if(!account.client_email||!account.private_key)throw new Error('Firebase service account JSON is invalid');
  const firebaseToken=await serviceAccessToken(account);
  let cursor='',processed=0,duplicates=0,acknowledged=0,failed=0,pages=0;
  const failures=[];
  while(pages<MAX_PAGES&&processed+failed<MAX_EVENTS){
    const page=await callOutbox(apiUrl.toString(),'/internal/ledger/outbox/read',apiToken,cursor?{cursor}:{});
    pages++;
    for(const item of page.items||[]){
      if(processed+failed>=MAX_EVENTS)break;
      const event=item?.event;
      try{
        if(!event||!ID_RE.test(String(event.eventId||'')))throw new Error('Outbox returned an invalid event');
        const result=await projectEvent(base,firebaseToken,event,env);
        if(result.status==='already-projected')duplicates++;
        await callOutbox(apiUrl.toString(),'/internal/ledger/outbox/ack',apiToken,{eventId:event.eventId});
        processed++;acknowledged++;
      }catch(error){
        failed++;
        failures.push({eventId:String(event?.eventId||'unknown').slice(0,128),error:String(error?.message||error).slice(0,200)});
      }
    }
    if(!page.hasMore||!page.nextCursor)break;
    cursor=String(page.nextCursor);
  }
  return {status:failed?'processed_with_errors':'processed',processed,duplicates,acknowledged,failed,failures,pages,at:new Date().toISOString()};
}

export async function runOperationalProjection(env){
  const base=databaseRoot(env.FIREBASE_DATABASE_URL);
  const apiRoot=String(env.LEDGER_OUTBOX_API_URL||'').trim();
  const apiToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
  if(!apiRoot||!apiToken||!env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error('Set operational projector credentials and Firebase service account');
  const apiUrl=new URL(apiRoot);
  if(apiUrl.protocol!=='https:'||apiUrl.username||apiUrl.password||apiUrl.search||apiUrl.hash)throw new Error('LEDGER_OUTBOX_API_URL must be a clean HTTPS Worker origin/base URL');
  const account=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if(!account.client_email||!account.private_key)throw new Error('Firebase service account JSON is invalid');
  const token=await serviceAccessToken(account);
  const page=await callOutbox(apiUrl.toString(),'/internal/operations/outbox/read',apiToken,{});
  let processed=0,failed=0,acknowledged=0;
  const failures=[];
  for(const item of page.items||[]){
    const event=item?.event;
    try{
      if(!event||!ID_RE.test(String(event.eventId||'')))throw new Error('Unsupported operational mutation event');
      const auditPath='soppulse_v11/operationalMutationLog/'+encodeURIComponent(event.eventId);
      const auditWrite=await firebaseRequest(base,auditPath,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify(event)});
      if(!auditWrite.ok){
        if(auditWrite.status!==412)throw new Error('Operational mutation audit write failed: HTTP '+auditWrite.status);
        const auditRead=await firebaseRequest(base,auditPath,token);
        if(!auditRead.ok)throw new Error('Operational mutation replay verification failed: HTTP '+auditRead.status);
        if(canonical(await auditRead.json())!==canonical(event))throw new Error('Operational mutation event ID collision');
      }
      let target,employeeAccountNotification=null;
      if(event.command==='update_point_rules'){
        const pts=event.payload?.pts,keys=['dirtyLight','dirtyMedium','dirtyHeavy','remedial','quizPass','quizFail'];
        if(!pts||typeof pts!=='object'||Array.isArray(pts)||Object.keys(pts).length!==keys.length||keys.some(key=>!Number.isSafeInteger(pts[key])||Math.abs(pts[key])>100))throw new Error('Invalid point-rules mutation payload');
        if(pts.dirtyLight>0||pts.dirtyMedium>0||pts.dirtyHeavy>0||pts.remedial<0)throw new Error('Point-rules mutation violates deduction/reward bounds');
        target=await firebaseRequest(base,'soppulse_v11/meta/rules/pts',token,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(pts)});
        if(!target.ok)throw new Error('Point-rules Firebase write failed: HTTP '+target.status);
      }else if(event.command==='delete_employee'){
        const employeeId=String(event.payload?.employeeId||'');
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId))throw new Error('Invalid employee deletion target');
        const claimPath='soppulse_employee_id_claims/'+encodeURIComponent(employeeId);
        const [employeeRead,membersRead,pendingRead,archiveRead,claimRead]=await Promise.all([
          firebaseRequest(base,'soppulse_v11/employees/'+encodeURIComponent(employeeId),token),
          firebaseRequest(base,'soppulse_members_v11',token),
          firebaseRequest(base,'soppulse_pending_v11/'+encodeURIComponent(employeeId),token),
          firebaseRequest(base,'soppulse_disabled_employees_v1/'+encodeURIComponent(employeeId),token),
          firebaseRequest(base,claimPath,token)
        ]);
        if(!employeeRead.ok||!membersRead.ok||!pendingRead.ok||!archiveRead.ok||!claimRead.ok)throw new Error('Employee deactivation precondition read failed');
        const [employee,members,pending,existingArchive,claim]=await Promise.all([employeeRead.json(),membersRead.json(),pendingRead.json(),archiveRead.json(),claimRead.json()]);
        const matches=Object.entries(members||{}).filter(([,member])=>member&&String(member.empId||'').toUpperCase()===employeeId);
        let notificationUid=String(existingArchive?.uid||'');
        if(matches.length>1)throw new Error('Employee deactivation conflict: multiple Firebase memberships use this employee ID');
        const memberEntry=matches[0]||null;
        const archivedUid=String(existingArchive?.uid||'');
        const archiveMatches=!!existingArchive&&!!existingArchive.employee&&String(existingArchive.employee.id||'')===employeeId&&!!memberEntry&&archivedUid===String(memberEntry[0])&&memberEntry[1].status==='disabled'&&memberEntry[1].disabledReason==='profile_removed'&&!!claim&&String(claim.uid||'')===archivedUid&&String(claim.empId||'')===employeeId&&claim.status==='approved';
        if(!employee&&!pending&&archiveMatches)target={ok:true};
        else if(!employee&&!memberEntry&&!pending&&!existingArchive)target={ok:true};
        else{
          if(existingArchive)throw new Error('Employee deactivation conflict: a recovery archive already exists or is not bound to the disabled membership');
          if(!employee||typeof employee!=='object'||Array.isArray(employee)||String(employee.id||'')!==employeeId)throw new Error('Employee deactivation conflict: active employee profile is missing or malformed');
          if(!memberEntry||! /^[A-Za-z0-9_-]{8,128}$/.test(String(memberEntry[0]))||memberEntry[1].status!=='approved')throw new Error('Employee deactivation conflict: no unique approved Firebase membership owns this employee ID');
          if(!claim||String(claim.uid||'')!==String(memberEntry[0])||String(claim.empId||'')!==employeeId||claim.status!=='approved')throw new Error('Employee deactivation conflict: Employee ID claim does not match the approved membership');
          notificationUid=String(memberEntry[0]);
          const updates={['soppulse_v11/employees/'+employeeId]:null};
          updates['soppulse_disabled_employees_v1/'+employeeId]={employee:zeroScoreProjectionEmployee(employee,employeeId),uid:memberEntry[0],archivedAt:Number(event.createdAt)||Date.now(),reason:'profile_removed'};
          updates['soppulse_members_v11/'+memberEntry[0]]={...memberEntry[1],status:'disabled',disabledAt:Number(event.createdAt)||Date.now(),disabledReason:'profile_removed'};
          if(pending&&String(pending.uid||'')===String(memberEntry[0]))updates['soppulse_pending_v11/'+employeeId]=null;
          target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(updates)});
          if(!target.ok)throw new Error('Employee profile archive and membership deactivation failed: HTTP '+target.status);
        }
        if(notificationUid)employeeAccountNotification={uid:notificationUid,title:'Akun dinonaktifkan',body:'Akun SOPPulse Anda telah dinonaktifkan. Hubungi Admin apabila Anda memerlukan informasi lebih lanjut.'};
      }else if(event.command==='reopen_rejected_signup'){
        const employeeId=String(event.payload?.employeeId||''),uid=String(event.payload?.employeeUid||''),name=String(event.payload?.name||'').trim(),division=String(event.payload?.division||'').trim();
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!/^[A-Za-z0-9_-]{8,128}$/.test(uid)||name.length<2||name.length>60||division.length<2||division.length>80)throw new Error('Invalid rejected signup reopening identity');
        const pendingPath='soppulse_pending_v11/'+encodeURIComponent(employeeId),memberPath='soppulse_members_v11/'+encodeURIComponent(uid),employeePath='soppulse_v11/employees/'+encodeURIComponent(employeeId),claimPath='soppulse_employee_id_claims/'+encodeURIComponent(employeeId);
        const [pendingRead,memberRead,employeeRead,membersRead,claimRead]=await Promise.all([firebaseRequest(base,pendingPath,token),firebaseRequest(base,memberPath,token),firebaseRequest(base,employeePath,token),firebaseRequest(base,'soppulse_members_v11',token),firebaseRequest(base,claimPath,token)]);
        if(!pendingRead.ok||!memberRead.ok||!employeeRead.ok||!membersRead.ok||!claimRead.ok)throw new Error('Rejected signup reopening precondition read failed');
        const [pending,member,existingEmployee,members,claim]=await Promise.all([pendingRead.json(),memberRead.json(),employeeRead.json(),membersRead.json(),claimRead.json()]);
        const duplicates=Object.entries(members||{}).filter(([memberUid,row])=>row&&String(row.empId||'').toUpperCase()===employeeId.toUpperCase()&&memberUid!==uid);
        if(duplicates.length)throw new Error('Another Firebase UID already uses this Employee ID');
        if(existingEmployee!==null&&existingEmployee!==undefined)throw new Error('An active employee profile already exists for this Employee ID');
        const alreadyReopened=!!member&&member.status==='pending'&&String(member.empId||'').toUpperCase()===employeeId.toUpperCase()&&!!pending&&String(pending.uid||'')===uid&&String(pending.empId||'').toUpperCase()===employeeId.toUpperCase()&&String(pending.name||'')===name&&String(pending.division||'')===division&&!!claim&&String(claim.uid||'')===uid&&String(claim.empId||'').toUpperCase()===employeeId.toUpperCase()&&claim.status==='pending';
        if(alreadyReopened){target={ok:true};}
        else{
        if(!member||member.status!=='rejected'||String(member.empId||'').toUpperCase()!==employeeId.toUpperCase())throw new Error('Only the matching rejected membership can be reopened');
        if(!claim||String(claim.uid||'')!==uid||String(claim.empId||'').toUpperCase()!==employeeId.toUpperCase()||claim.status!=='rejected')throw new Error('Rejected Employee ID claim does not authorize reopening');
        if(pending)throw new Error('A pending signup already exists for this Employee ID');
        const now=Number(event.createdAt)||Date.now();
        const updates={
          [memberPath]:{...member,status:'pending',ts:now},
          [pendingPath]:{uid,empId:employeeId,name,division,ts:now},
          [claimPath]:{...claim,status:'pending',name,division,reopenedAt:now}
        };
        target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(updates)});
        if(!target.ok)throw new Error('Rejected signup reopening projection failed: HTTP '+target.status);
        }
      }else if(event.command==='restore_employee'){
        const employeeId=String(event.payload?.employeeId||''),uid=String(event.payload?.employeeUid||'');
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!/^[A-Za-z0-9_-]{8,128}$/.test(uid))throw new Error('Invalid employee restoration identity');
        const archivePath='soppulse_disabled_employees_v1/'+encodeURIComponent(employeeId),memberPath='soppulse_members_v11/'+encodeURIComponent(uid),employeePath='soppulse_v11/employees/'+encodeURIComponent(employeeId),claimPath='soppulse_employee_id_claims/'+encodeURIComponent(employeeId);
        const [archiveRead,memberRead,employeeRead,membersRead,claimRead]=await Promise.all([
          firebaseRequest(base,archivePath,token),firebaseRequest(base,memberPath,token),firebaseRequest(base,employeePath,token),
          firebaseRequest(base,'soppulse_members_v11',token),firebaseRequest(base,claimPath,token)
        ]);
        if(!archiveRead.ok||!memberRead.ok||!employeeRead.ok||!membersRead.ok||!claimRead.ok)throw new Error('Employee restoration precondition read failed');
        const [archive,member,existingEmployee,members,claim]=await Promise.all([archiveRead.json(),memberRead.json(),employeeRead.json(),membersRead.json(),claimRead.json()]);
        const ledgerReset=event.payload?.ledgerReset;
        if(!ledgerReset||String(ledgerReset.eventId||'')!==String(event.eventId)||String(ledgerReset.employeeId||'')!==employeeId||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(ledgerReset.scoreDate||''))||!Number.isSafeInteger(Number(ledgerReset.ledgerVersion))||Number(ledgerReset.ledgerVersion)<1)throw new Error('Employee restoration is missing its authoritative Ledger reset marker');
        const duplicateMemberships=Object.entries(members||{}).filter(([memberUid,row])=>row&&String(row.empId||'')===employeeId&&memberUid!==uid);
        if(duplicateMemberships.length)throw new Error('Employee restoration conflict: another Firebase UID uses this employee ID');
        const existingVersion=Number(existingEmployee?.ledgerVersion||0),resetVersion=Number(ledgerReset.ledgerVersion);
        const alreadyRestored=!!existingEmployee&&String(existingEmployee.id||'')===employeeId&&existingVersion>=resetVersion&&(existingVersion>resetVersion||Number(existingEmployee.ledgerBalance||0)===0);
        if(!archive&&alreadyRestored&&member?.status==='approved'&&String(member.empId||'')===employeeId&&claim&&String(claim.uid||'')===uid&&String(claim.empId||'')===employeeId&&claim.status==='approved'){
          target={ok:true};
        }else{
          if(!archive||String(archive.uid||'')!==uid||!archive.employee||String(archive.employee.id||'')!==employeeId)throw new Error('Employee restoration archive is missing or belongs to another account');
          if(!member||member.status!=='disabled'||String(member.empId||'')!==employeeId||member.disabledReason!=='profile_removed')throw new Error('Only a previously removed employee membership can be restored');
          if(!claim||String(claim.uid||'')!==uid||String(claim.empId||'')!==employeeId||claim.status!=='approved')throw new Error('Employee ID claim does not authorize restoration');
          if(existingEmployee)throw new Error('Employee restoration conflict: active employee profile already exists');
          const restoredMember={...member,status:'approved'};
          delete restoredMember.disabledAt;delete restoredMember.disabledReason;
          const restoredEmployee=zeroScoreProjectionEmployee(archive.employee,employeeId);
          Object.assign(restoredEmployee,{ledgerBalance:0,ledgerVersion:Number(ledgerReset.ledgerVersion),ledgerScoreDate:String(ledgerReset.scoreDate),ledgerDailyScore:0,ledgerEpochStartedAt:Number(event.createdAt)||Date.now(),ledgerEpochStartDate:String(ledgerReset.scoreDate)});
          target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({
            [employeePath]:restoredEmployee,[memberPath]:restoredMember,[archivePath]:null
          })});
          if(!target.ok)throw new Error('Employee profile restoration failed: HTTP '+target.status);
        }
        employeeAccountNotification={uid,title:'Akun dipulihkan',body:'Akun SOPPulse Anda telah diaktifkan kembali. Skor dimulai dari nol sesuai proses pemulihan akun.'};
      }else if(event.command==='decide_employee_request'){
        const request=event.payload?.request,notification=event.payload?.notification;
        const uid=String(request?.uid||''),requestId=String(request?.id||''),notificationId=String(notification?.id||'');
        if(!/^[A-Za-z0-9_-]{8,128}$/.test(uid)||!/^[A-Za-z0-9_-]{1,64}$/.test(requestId)||!/^[A-Za-z0-9_-]{16,128}$/.test(notificationId)||notification?.uid!==uid||requestId!==String(event.payload?.requestId||''))throw new Error('Invalid employee request projection identity');
        if(!request||!['approved','rejected'].includes(String(request.status||''))||request.id!==requestId||request.uid!==uid||!request.empId||!notification||notification.read!==false||typeof notification.title!=='string'||typeof notification.body!=='string')throw new Error('Invalid employee request decision payload');
        const updates={
          ['soppulse_employee_requests_v11/'+uid+'/'+requestId]:request,
          ['soppulse_notifications_v1/'+uid+'/'+notificationId]:notification
        };
        target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(updates)});
        if(!target.ok)throw new Error('Employee request decision projection failed: HTTP '+target.status);
      }else if(event.command==='update_employee_profile'){
        const payload=event.payload||{},employeeId=String(payload.employeeId||''),expectedRevision=Number(payload.expectedRevision),revision=Number(payload.revision),profile=payload.profile;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!Number.isSafeInteger(expectedRevision)||!Number.isSafeInteger(revision)||revision!==expectedRevision+1||!profile||typeof profile!=='object'||Array.isArray(profile)||typeof profile.name!=='string'||typeof profile.division!=='string')throw new Error('Invalid employee profile projection payload');
        const path='soppulse_v11/employees/'+encodeURIComponent(employeeId);
        let saved=false;
        for(let attempt=0;attempt<5;attempt++){
          const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
          if(!read.ok)throw new Error('Employee profile read failed: HTTP '+read.status);
          const current=await read.json();
          if(!current||typeof current!=='object'||Array.isArray(current)||String(current.id||'')!==employeeId)throw new Error('Employee profile target is missing or malformed');
          const currentRevision=Number(current.profileRevision||0);
          if(!Number.isSafeInteger(currentRevision)||currentRevision<0)throw new Error('Employee profile revision is invalid');
          if(currentRevision===revision){
            if(String(current.name||'')!==profile.name||String(current.division||'')!==profile.division)throw new Error('Employee profile revision collision');
            saved=true;break;
          }
          if(currentRevision!==expectedRevision)throw new Error('Employee profile revision gap; refresh before retrying');
          const etag=read.headers.get('etag');
          if(!etag)throw new Error('Employee profile compare-and-set token is missing');
          const next={...current,name:profile.name,division:profile.division,profileRevision:revision,profileUpdatedAt:Number(event.createdAt)||Date.now(),profileUpdatedBy:String(event.actorUid||'')};
          const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
          if(write.status===412)continue;
          if(!write.ok)throw new Error('Employee profile projection failed: HTTP '+write.status);
          saved=true;break;
        }
        if(!saved)throw new Error('Employee profile remained contended after five compare-and-set attempts');
        const [membersRead,claimRead]=await Promise.all([
          firebaseRequest(base,'soppulse_members_v11',token),
          firebaseRequest(base,'soppulse_employee_id_claims/'+encodeURIComponent(employeeId),token)
        ]);
        if(!membersRead.ok||!claimRead.ok)throw new Error('Employee profile notification ownership lookup failed');
        const [members,claim]=await Promise.all([membersRead.json(),claimRead.json()]);
        const owners=Object.entries(members||{}).filter(([,member])=>member&&member.status==='approved'&&String(member.empId||'')===employeeId);
        if(owners.length!==1||!claim||String(claim.uid||'')!==String(owners[0][0])||String(claim.empId||'')!==employeeId||claim.status!=='approved')throw new Error('Employee profile notification target is not a uniquely approved membership');
        employeeAccountNotification={uid:owners[0][0],title:'Profil diperbarui',body:'Data profil SOPPulse Anda telah diperbarui oleh Admin.'};
      }else if(event.command==='approve_signup'){
        const employeeId=String(event.payload?.employeeId||''),uid=String(event.payload?.employeeUid||''),status=String(event.payload?.status||'');
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!/^[A-Za-z0-9_-]{8,128}$/.test(uid)||!['approved','rejected'].includes(status))throw new Error('Invalid signup approval projection identity');
        const pendingPath='soppulse_pending_v11/'+employeeId,memberPath='soppulse_members_v11/'+uid,employeePath='soppulse_v11/employees/'+employeeId,claimPath='soppulse_employee_id_claims/'+employeeId;
        const [pendingRead,memberRead,employeeRead,membersRead,claimRead]=await Promise.all([
          firebaseRequest(base,pendingPath,token),firebaseRequest(base,memberPath,token),firebaseRequest(base,employeePath,token),
          firebaseRequest(base,'soppulse_members_v11',token),firebaseRequest(base,claimPath,token)
        ]);
        if(!pendingRead.ok||!memberRead.ok||!employeeRead.ok||!membersRead.ok||!claimRead.ok)throw new Error('Signup approval precondition read failed');
        const [pending,member,existingEmployee,members,claim]=await Promise.all([pendingRead.json(),memberRead.json(),employeeRead.json(),membersRead.json(),claimRead.json()]);
        const employee=status==='approved'?event.payload?.employee:null;
        if(status==='approved'&&(!employee||typeof employee!=='object'||employee.id!==employeeId||typeof employee.name!=='string'||typeof employee.division!=='string'))throw new Error('Invalid approved employee profile');
        const duplicateMemberships=Object.entries(members||{}).filter(([memberUid,row])=>row&&String(row.empId||'')===employeeId&&memberUid!==uid);
        if(duplicateMemberships.length)throw new Error('Signup approval conflict: another Firebase UID already owns this employee ID');
        if(claim&&(String(claim.uid||'')!==uid||String(claim.empId||'')!==employeeId||String(claim.status||'')!==status))throw new Error('Signup approval conflict: employee ID is already claimed by another account or lifecycle state');
        const projectionAt=Number(event.createdAt)||0;
        const memberAlreadyApplied=member?.status===status&&String(member?.empId||'')===employeeId&&Number(member?.ts||0)===projectionAt&&!pending;
        const claimAlreadyApplied=!!claim&&String(claim.uid||'')===uid&&String(claim.empId||'')===employeeId&&String(claim.status||'')===status&&Number(claim.createdAt||0)===projectionAt;
        const employeeAlreadyApplied=status==='rejected'?!existingEmployee:(!!existingEmployee&&String(existingEmployee.id||'')===employeeId);
        if(memberAlreadyApplied&&employeeAlreadyApplied&&claimAlreadyApplied){
          target={ok:true};
        }else{
          if(!pending||String(pending.uid||'')!==uid||String(pending.empId||'')!==employeeId)throw new Error('Signup approval conflict: pending registration is missing or belongs to another account');
          if(member&&(member.status!=='pending'||String(member.empId||'')!==employeeId))throw new Error('Signup approval conflict: membership is not pending for this employee ID');
          if(existingEmployee)throw new Error('Signup approval conflict: employee ID already has a profile');
          if(!claim){
            const reservation=await firebaseRequest(base,claimPath,token,{method:'PUT',headers:{'content-type':'application/json','if-match':'null_etag'},body:JSON.stringify({uid,empId:employeeId,status,createdAt:Number(event.createdAt)||Date.now()})});
            if(!reservation.ok){
              if(reservation.status!==412)throw new Error('Employee ID reservation failed: HTTP '+reservation.status);
              const verify=await firebaseRequest(base,claimPath,token);
              if(!verify.ok)throw new Error('Employee ID reservation could not be verified');
              const currentClaim=await verify.json();
              if(String(currentClaim?.uid||'')!==uid||String(currentClaim?.empId||'')!==employeeId||String(currentClaim?.status||'')!==status)throw new Error('Signup approval conflict: employee ID was reserved by another account');
            }
          }
          const updates={
            [memberPath]:{status,empId:employeeId,ts:Number(event.createdAt)||Date.now()},
            [pendingPath]:null
          };
          if(status==='approved')updates[employeePath]=employee;
          target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(updates)});
          if(!target.ok)throw new Error('Employee signup approval projection failed: HTTP '+target.status);
        }
        await projectSignupDecisionNotification(base,token,event,uid,status);
      }else if(event.command==='save_assessment_history'){
        const employeeId=String(event.payload?.employeeId||''),kind=String(event.payload?.kind||''),assessment=event.payload?.assessment;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!['pop_quiz','individual_audit'].includes(kind)||!assessment||typeof assessment!=='object')throw new Error('Invalid assessment history projection identity');
        const basePath='soppulse_v11/employees/'+employeeId+'/checks/';
        const updates={};
        if(kind==='pop_quiz'){
          if(!Array.isArray(assessment.history)||assessment.history.length>100||!Number.isSafeInteger(assessment.passCount)||!Number.isSafeInteger(assessment.failCount)||typeof assessment.locked!=='boolean'||typeof assessment.question!=='string'||assessment.question.length>300)throw new Error('Invalid Pop Quiz history projection');
          updates[basePath+'quizSessions']=assessment.history;
          updates[basePath+'quizPassCount']=assessment.passCount;
          updates[basePath+'quizFailCount']=assessment.failCount;
          updates[basePath+'quizLocked']=assessment.locked;
          updates[basePath+'quizQuestion']=assessment.question;
        }else{
          const keys=['grooming','uniform','hygiene','posture'];
          if(!Array.isArray(assessment.history)||assessment.history.length>100||!assessment.values||keys.some(key=>!Number.isSafeInteger(assessment.values[key])||assessment.values[key]>0||assessment.values[key]<-15||assessment.values[key]%5!==0))throw new Error('Invalid Individual Audit history projection');
          updates[basePath+'individualAudit']=assessment.values;
          updates[basePath+'individualAuditHistory']=assessment.history;
        }
        target=await firebaseRequest(base,'',token,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(updates)});
        if(!target.ok)throw new Error('Assessment history projection failed: HTTP '+target.status);
      }else if(event.command==='update_employee_audit_state'){
        const payload=event.payload||{},employeeId=String(payload.employeeId||''),expectedRevision=Number(payload.expectedRevision),revision=Number(payload.revision),state=payload.state;
        if(!/^[A-Za-z0-9_-]{3,20}$/.test(employeeId)||!Number.isSafeInteger(expectedRevision)||!Number.isSafeInteger(revision)||revision!==expectedRevision+1||!state||typeof state!=='object')throw new Error('Invalid employee audit-state projection payload');
        const path='soppulse_v11/employees/'+encodeURIComponent(employeeId);
        let saved=false;
        for(let attempt=0;attempt<5;attempt++){
          const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
          if(!read.ok)throw new Error('Employee audit-state read failed: HTTP '+read.status);
          const current=await read.json();
          if(!current||typeof current!=='object'||Array.isArray(current))throw new Error('Employee audit-state target is missing or malformed');
          const currentRevision=Number(current.operationalAuditRevision||0);
          const currentChecks=current.checks&&typeof current.checks==='object'&&!Array.isArray(current.checks)?current.checks:{};
          if(currentRevision===revision){
            const matches=Number(currentChecks.dirtyCount)===Number(state.dirtyCount)&&canonical(currentChecks.areaFindings||[])===canonical(state.areaFindings)&&canonical(currentChecks.areaImprovements||[])===canonical(state.areaImprovements);
            if(!matches)throw new Error('Employee audit-state revision collision');
            saved=true;break;
          }
          if(currentRevision!==expectedRevision)throw new Error('Employee audit-state revision gap; prior mutation must project first');
          const etag=read.headers.get('etag');
          if(!etag)throw new Error('Employee audit-state compare-and-set token is missing');
          const next={...current,checks:{...currentChecks,dirtyCount:state.dirtyCount,areaFindings:state.areaFindings,areaImprovements:state.areaImprovements},operationalAuditRevision:revision};
          const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
          if(write.status===412)continue;
          if(!write.ok)throw new Error('Employee audit-state projection failed: HTTP '+write.status);
          saved=true;break;
        }
        if(!saved)throw new Error('Employee audit-state remained contended after five compare-and-set attempts');
      }else if(event.command==='decide_legacy_appeal'){
        const day=String(event.payload?.day||''),request=event.payload?.request;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!request?.id||!['approved','rejected'].includes(String(request.status||'')))throw new Error('Invalid legacy appeal projection');
        const path='soppulse_v11/appeals/'+day;
        let saved=false;
        for(let attempt=0;attempt<5;attempt++){
          const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
          if(!read.ok)throw new Error('Legacy appeal read failed: HTTP '+read.status);
          const current=await read.json(),rows=Array.isArray(current)?current:[];
          const index=rows.findIndex(row=>String(row?.id||'')===String(request.id));
          if(index<0)throw new Error('Legacy appeal no longer exists');
          if(rows[index].status===request.status){
            if(canonical(rows[index])!==canonical(request))throw new Error('Legacy appeal decision collision');
            saved=true;break;
          }
          if(rows[index].status!=='pending')throw new Error('Legacy appeal was already decided');
          const next=rows.slice();next[index]=request;
          const etag=read.headers.get('etag');
          if(!etag)throw new Error('Legacy appeal compare-and-set token is missing');
          const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
          if(write.status===412)continue;
          if(!write.ok)throw new Error('Legacy appeal decision projection failed: HTTP '+write.status);
          saved=true;break;
        }
        if(!saved)throw new Error('Legacy appeal remained contended after five compare-and-set attempts');
      }else if(event.command==='update_store_meta'){
        const patch=event.payload||{};
        if(typeof patch.isClosed!=='boolean'||!Number.isSafeInteger(Number(patch.lastUpdated)))throw new Error('Invalid store metadata projection');
        let saved=false;
        for(let attempt=0;attempt<5;attempt++){
          const read=await firebaseRequest(base,'soppulse_v11/meta',token,{headers:{'X-Firebase-ETag':'true'}});
          if(!read.ok)throw new Error('Store metadata read failed: HTTP '+read.status);
          const current=await read.json()||{};
          if(typeof current!=='object'||Array.isArray(current))throw new Error('Store metadata record is malformed');
          const etag=read.headers.get('etag');
          if(!etag)throw new Error('Store metadata compare-and-set token is missing');
          const next={...current,isClosed:patch.isClosed,lastUpdated:Number(patch.lastUpdated),closeReason:patch.isClosed?'store':'open'};
          const write=await firebaseRequest(base,'soppulse_v11/meta',token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
          if(write.status===412)continue;
          if(!write.ok)throw new Error('Store metadata projection failed: HTTP '+write.status);
          saved=true;break;
        }
        if(!saved)throw new Error('Store metadata remained contended after five compare-and-set attempts');
      }else if(event.command==='append_operational_log'){
        const day=String(event.payload?.day||''),entry=event.payload?.entry;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!entry||typeof entry!=='object'||!/^[A-Za-z0-9_-]{8,128}$/.test(String(entry.id||'')))throw new Error('Invalid operational log projection identity');
        const path='soppulse_v11/logs/'+day;
        let appended=false;
        for(let attempt=0;attempt<5;attempt++){
          const read=await firebaseRequest(base,path,token,{headers:{'X-Firebase-ETag':'true'}});
          if(!read.ok)throw new Error('Operational log read failed: HTTP '+read.status);
          const current=await read.json(),rows=Array.isArray(current)?current:[];
          const prior=rows.find(row=>row?.id===entry.id);
          if(prior){
            if(canonical(prior)!==canonical(entry))throw new Error('Operational log ID collision');
            appended=true;break;
          }
          const next=[entry,...rows].slice(0,1000),etag=read.headers.get('etag');
          if(!etag)throw new Error('Operational log compare-and-set token is missing');
          const write=await firebaseRequest(base,path,token,{method:'PUT',headers:{'content-type':'application/json','if-match':etag},body:JSON.stringify(next)});
          if(write.status===412)continue;
          if(!write.ok)throw new Error('Operational log append failed: HTTP '+write.status);
          appended=true;break;
        }
        if(!appended)throw new Error('Operational log remained contended after five compare-and-set attempts');
      }else throw new Error('Unsupported operational mutation command');
      if(employeeAccountNotification)await projectEmployeeAccountNotification(base,token,event,employeeAccountNotification.uid,employeeAccountNotification.title,employeeAccountNotification.body);
      await callOutbox(apiUrl.toString(),'/internal/operations/outbox/ack',apiToken,{eventId:event.eventId});
      processed++;acknowledged++;
    }catch(error){
      failed++;
      const message=String(error?.message||error).replace(/[\\r\\n\\t]+/g,' ').slice(0,200);
      failures.push({eventId:String(event?.eventId||'unknown').slice(0,128),error:message});
      try{
        const failureResult=await callOutbox(apiUrl.toString(),'/internal/operations/outbox/fail',apiToken,{eventId:event?.eventId,error:message});
        if(failureResult.row&&Number(failureResult.row.failureCount)>=OPERATIONAL_FAILURE_NOTIFICATION_THRESHOLD){
          try{await projectOperationalFailureNotification(base,token,event,failureResult.row);}
          catch(notificationError){failures.push({eventId:String(event?.eventId||'unknown').slice(0,128),error:'Actionable sync-failure notification could not be persisted: '+String(notificationError?.message||notificationError).slice(0,140)});}
        }
      }catch(reportError){failures.push({eventId:String(event?.eventId||'unknown').slice(0,128),error:'Failure diagnostic could not be persisted: '+String(reportError?.message||reportError).slice(0,140)});}
    }
  }
  return {status:failed?'processed_with_errors':'processed',processed,failed,acknowledged,at:new Date().toISOString()};
}


export async function runScheduledProjection(env){
  const apiRoot=String(env.LEDGER_OUTBOX_API_URL||'').trim();
  const apiToken=String(env.LEDGER_PROJECTOR_TOKEN||'');
  if(!apiRoot||!apiToken)throw new Error('Projector coordinator credentials are not configured');
  const apiUrl=new URL(apiRoot);
  if(apiUrl.protocol!=='https:'||apiUrl.username||apiUrl.password||apiUrl.search||apiUrl.hash)throw new Error('LEDGER_OUTBOX_API_URL must be a clean HTTPS Worker origin/base URL');
  const lockId=crypto.randomUUID().replace(/-/g,'');
  await callOutbox(apiUrl.toString(),'/internal/projector/lock/acquire',apiToken,{lockId,ttlMs:16*60*1000});
  let ledger=null,operations=null;
  const errors=[];
  try{ledger=await runLedgerProjection(env);}catch(error){errors.push({projector:'ledger',error:String(error?.message||error).slice(0,200)});}
  try{operations=await runOperationalProjection(env);}catch(error){errors.push({projector:'operations',error:String(error?.message||error).slice(0,200)});}
  let lockReleased=false;
  try{await callOutbox(apiUrl.toString(),'/internal/projector/lock/release',apiToken,{lockId});lockReleased=true;}
  catch(error){errors.push({projector:'coordinator',error:String(error?.message||error).slice(0,200)});}
  return {status:errors.length||ledger?.failed||operations?.failed?'processed_with_errors':'processed',ledger,operations,errors,lockReleased,at:new Date().toISOString()};
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(!['/internal/ledger/reset','/internal/ledger/reset/complete','/internal/membership/audit'].includes(url.pathname))return new Response('Not found',{status:404});
    if(request.method!=='POST')return new Response('Method not allowed',{status:405});
    if(!await secretMatches(request.headers.get('x-ledger-projector-token')||'',String(env.LEDGER_PROJECTOR_TOKEN||'')))return new Response(JSON.stringify({ok:false,error:'Projector authorization required'}),{status:401,headers:{'content-type':'application/json','cache-control':'no-store'}});
    try{
      const result=url.pathname==='/internal/membership/audit'?await runMembershipIntegrityAudit(env):url.pathname==='/internal/ledger/reset'?await resetLedgerProjection(env):await completeScoreResetProjection(env);
      return new Response(JSON.stringify({ok:true,...result}),{status:200,headers:{'content-type':'application/json','cache-control':'no-store'}});
    }catch(error){
      return new Response(JSON.stringify({ok:false,error:String(error?.message||error).slice(0,240)}),{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});
    }
  },
  async scheduled(controller,env,ctx){
    ctx.waitUntil(runScheduledProjection(env).then(result=>console.log('SOPPulse coordinated projection:',JSON.stringify(result))).catch(error=>console.error('SOPPulse projection failed:',error?.message||error)));
  }
};

export { projectTeamBalance };
