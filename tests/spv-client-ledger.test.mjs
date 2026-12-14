import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../soppulse-v13.html', import.meta.url), 'utf8');
const checks = [
  ['Ledger endpoint', '/api/spv/ledger/commit'],
  ['Ledger uses active session id', 'sessionId:spvLease.sessionId'],
  ['Ledger uses fencing generation', 'generation:spvLease.generation'],
  ['Ledger request uses Firebase ID token', "'Bearer ' + await user.getIdToken()"],
  ['Pop Quiz session event type', "type:'pop_quiz_session'"],
  ['Pop Quiz outcome counts sent to server', 'passCount:pass,failCount:fail'],
  ['Server response delta retained', 'quizEntry.ledgerDelta'],
  ['Stable quiz event id', 'eventId:quizSessionId'],
  ['Pending ledger state retained', "quizEntry.ledgerStatus='pending'"],
  ['Pending Ledger retry action', 'async function retryPendingPopQuizLedger(eventId)'],
  ['Retry action exported to the UI', 'retryPendingPopQuizLedger, retryPendingIndividualAuditLedger, approveAppeal'],
  ['Individual Audit session event type', "type:'individual_audit_session'"],
  ['Individual Audit sends previous baseline', 'previousValues,values,reasons'],
  ['Individual Audit retry action', 'async function retryPendingIndividualAuditLedger(eventId)'],
  ['Individual Audit pending retry button', 'retryPendingIndividualAuditLedger(&quot;'],
  ['Committed ledger state retained', "quizEntry.ledgerStatus='committed'"]
];
for (const [label, needle] of checks) {
  assert.ok(html.includes(needle), 'Missing SPV ledger integration: ' + label);
}

// Client employee writes must never replace server-owned Ledger projection fields.
const patchStart = html.indexOf('function employeeOperationalPatch(emp) {');
const patchEnd = html.indexOf('\n}', patchStart);
assert.ok(patchStart >= 0 && patchEnd > patchStart, 'employee operational patch helper must exist');
const patchCode = html.slice(patchStart, patchEnd);
for (const field of ['ledgerBalance','ledgerDailyScore','ledgerScoreDate','ledgerVersion',
  'baseScore','finalScore','liveScore','closingScore','manualAdj','dailySnapshots']) {
  assert.ok(patchCode.includes("'" + field + "'"), 'client patch must exclude server-owned field ' + field);
}
assert.ok(patchCode.includes('delete patch.pwHash') && patchCode.includes('delete patch.firebaseEmail'),
  'employee patch must continue stripping authentication secrets');
assert.ok(patchCode.includes('patch.pointlog = null') && patchCode.includes('patch.history = null'),
  'employee patch must retire legacy score history');
assert.ok(!html.includes("firebaseDb.ref(P_EMP + '/' + emp.id).update(patch)") &&
  !html.includes('function saveEmp('),
  'generic browser employee profile writes must remain removed; typed server commands own privileged mutations');
assert.ok(html.includes("queueAssessmentHistory(emp,'pop_quiz')"),
  'Pop Quiz assessment history must use the lease-fenced mutation queue');
assert.ok(html.includes("queueAssessmentHistory(e,'individual_audit')"),
  'Individual Audit history must use the lease-fenced mutation queue');
assert.ok(!html.includes('.set(pub)'), 'full employee set(pub) writes must be removed');


const monthAggregateStart = html.indexOf('function monthAggregate(mon) {');
const monthAggregateEnd = html.indexOf('\nfunction renderMonthly()', monthAggregateStart);
assert.ok(monthAggregateStart >= 0 && monthAggregateEnd > monthAggregateStart,
  'monthly aggregate function must exist');
const monthAggregateCode = html.slice(monthAggregateStart, monthAggregateEnd);
assert.ok(monthAggregateCode.includes("userRole === 'guest' ? lsGet(LS_MONTH(mon), {}) : {}"),
  'synthetic local monthly demo data must be isolated to guest mode');
assert.ok(!monthAggregateCode.includes('legacy_average'),
  'legacy monthly average archives must never be used in net-point ranking');
assert.ok(monthAggregateCode.includes("source: 'daily_snapshots'"),
  'operational monthly net ranking must be sourced from verified daily snapshots');


// Daily leaderboard must rank only committed Ledger daily points for the active WIB date.
const scoreStart = html.indexOf('function scoreBreakdown(emp) {');
const scoreEnd = html.indexOf('\nfunction syncEmp(emp)', scoreStart);
assert.ok(scoreStart >= 0 && scoreEnd > scoreStart, 'Ledger score breakdown must exist');
const scoreCode = html.slice(scoreStart, scoreEnd);
assert.ok(scoreCode.includes("String(emp.ledgerScoreDate||'')"),
  'daily score must be tied to the projected Ledger score date');
assert.ok(scoreCode.includes('safeNumber(emp.ledgerDailyScore,0)'),
  'daily score must come from the server-projected Ledger daily balance');
assert.ok(scoreCode.includes('ledgerScoreDate===effectiveDate'),
  'a Ledger score from another WIB date must not enter today ranking');
const sortedStart = html.indexOf('function getSortedEmployees() {');
const sortedEnd = html.indexOf('\n/* ---------- toast', sortedStart);
assert.ok(sortedStart >= 0 && sortedEnd > sortedStart, 'daily leaderboard sorter must exist');
const sortedCode = html.slice(sortedStart, sortedEnd);
assert.ok(sortedCode.includes('activeScore(b) - activeScore(a)'),
  'daily leaderboard must sort by net active Ledger score, not averages or legacy fields');

// A cached Admin identity must never bypass live Firebase verification and Session Lease acquisition.
const authStateStart = html.indexOf('async function handleAuthState(u, epoch) {');
const authStateEnd = html.indexOf('\nfunction reverifyAuth()', authStateStart);
assert.ok(authStateStart >= 0 && authStateEnd > authStateStart, 'serialized Firebase auth handler must exist');
const authStateCode = html.slice(authStateStart, authStateEnd);
assert.ok(authStateCode.includes("else if (res.status === 'unreachable')"), 'offline Admin verification must be handled explicitly');
assert.ok(authStateCode.includes('isAdminSession = false; adminProvisional = false;'), 'offline verification must fail closed without Admin privileges');
assert.ok(!authStateCode.includes("recallAdminUid() === u.uid"), 'remembered Admin UID must not restore privileged access offline');
assert.ok(authStateCode.includes('await acquireSpvLease(u)'), 'verified Admin login must acquire the server Session Lease before becoming active');

// Lease ownership is fail-closed: a heartbeat/check network error must not leave
// a locally authenticated SPV session active without server confirmation.
const heartbeatStart = html.indexOf('async function heartbeatSpvLease() {');
const heartbeatEnd = html.indexOf('\nasync function validateSpvLease()', heartbeatStart);
assert.ok(heartbeatStart >= 0 && heartbeatEnd > heartbeatStart, 'heartbeat function must exist');
const heartbeatCode = html.slice(heartbeatStart, heartbeatEnd);
assert.ok(heartbeatCode.includes('await expireSpvLease('), 'heartbeat failures must close the local SPV session');
assert.ok(!heartbeatCode.includes("else console.warn('SPV lease heartbeat'"), 'heartbeat network errors must not silently retain the SPV session');
const leaseCheckStart = html.indexOf('async function validateSpvLease() {');
const leaseCheckEnd = html.indexOf('\nasync function releaseSpvLease()', leaseCheckStart);
assert.ok(leaseCheckStart >= 0 && leaseCheckEnd > leaseCheckStart, 'lease validation function must exist');
assert.ok(html.slice(leaseCheckStart, leaseCheckEnd).includes('await expireSpvLease('),
  'lease check failures must fail closed instead of retaining privileged local state');



const auditStateHelperStart=html.indexOf('async function commitEmployeeAuditState(emp, previousChecks)');
const auditStateHelperEnd=html.indexOf('\n}',auditStateHelperStart);
assert.ok(auditStateHelperStart>=0&&auditStateHelperEnd>auditStateHelperStart,'employee Audit Area must use a typed state command');
const auditStateHelper=html.slice(auditStateHelperStart,auditStateHelperEnd);
assert.ok(auditStateHelper.includes("command: 'update_employee_audit_state'"),'Audit Area state must be lease-fenced by the server');
assert.ok(auditStateHelper.includes('expectedRevision')&&auditStateHelper.includes('state'),'Audit Area command must send optimistic revision and complete state');
assert.ok(auditStateHelper.includes('emp.checks = previousChecks'),'Audit Area UI must roll back local state when server rejects a mutation');
const dirtyHandlerStart=html.indexOf('async function adjustDirtyCount(delta)');
const dirtyHandlerEnd=html.indexOf('function adjustQuizPassCount',dirtyHandlerStart);
assert.ok(dirtyHandlerStart>=0&&dirtyHandlerEnd>dirtyHandlerStart,'dirty count handler must exist');
assert.ok(html.slice(dirtyHandlerStart,dirtyHandlerEnd).includes('commitEmployeeAuditState'),'dirty count must use the lease-fenced audit command');
for(const handler of ['async function addAreaFinding()','async function addAreaImprovement()']){
  const at=html.indexOf(handler);
  assert.ok(at>=0,handler+' must exist');
  const end=html.indexOf('\n',at);
  assert.ok(html.slice(at,end<0?html.length:end).includes('commitEmployeeAuditState'),handler+' must use the lease-fenced audit command');
}
assert.ok(!html.includes('async function removeAreaImprovement(id)'),'committed Area Improvement history must not be deletable from the client');
assert.ok(!html.includes('async function removeAreaFinding(id)'),'committed Audit Area history must not be deletable from the client');
const operationalPatchStart=html.indexOf('function employeeOperationalPatch(emp)');
const operationalPatchEnd=html.indexOf('\n}',operationalPatchStart);
assert.ok(operationalPatchStart>=0&&operationalPatchEnd>operationalPatchStart);
assert.ok(html.slice(operationalPatchStart,operationalPatchEnd).includes('delete patch.checks'),'generic employee writes must not overwrite command-owned checks');
assert.ok(html.includes('retain its server-projected records'),'syncEmp must preserve operational Audit Area state');
const quizPendingPointCheckStart=html.indexOf('async function submitPopQuiz()');
const quizPendingPointCheckEnd=html.indexOf('async function retryPendingPopQuizLedger',quizPendingPointCheckStart);
assert.ok(quizPendingPointCheckStart>=0&&quizPendingPointCheckEnd>quizPendingPointCheckStart,'Pop Quiz submit and retry handlers must exist');
const quizPendingPointCheckCode=html.slice(quizPendingPointCheckStart,quizPendingPointCheckEnd);
assert.ok(!quizPendingPointCheckCode.includes('getRules().pts'),'Pop Quiz client must not calculate authoritative points from local rules');
assert.ok(quizPendingPointCheckCode.includes('points:null'),'pending Pop Quiz history must not display an unverified client-side point estimate');
assert.ok(quizPendingPointCheckCode.includes('ledgerResult.event?.delta'),'Pop Quiz displayed points must come from the committed server Ledger event');
assert.ok(html.includes('Menunggu validasi poin'),'pending Pop Quiz history must clearly distinguish unverified points from committed points');
const areaUiStart=html.indexOf('id="area-attribution"');
const areaUiEnd=html.indexOf('</select>',areaUiStart);
assert.ok(areaUiStart>=0&&areaUiEnd>areaUiStart,'Audit Area attribution selector must exist');
assert.match(html.slice(areaUiStart,areaUiEnd),/<option value="individual">Bagikan ke Individu<\/option>/,'Audit Area must default to individual attribution');
assert.match(html.slice(areaUiStart,areaUiEnd),/<option value="brand">Bagikan ke Brand\/Tim<\/option>/,'Audit Area must offer Brand/Tim attribution');
const improveUiStart=html.indexOf('id="improve-attribution"');
const improveUiEnd=html.indexOf('</select>',improveUiStart);
assert.ok(improveUiStart>=0&&improveUiEnd>improveUiStart,'Area Improvement attribution selector must exist');
assert.match(html.slice(improveUiStart,improveUiEnd),/<option value="individual">Bagikan ke Individu<\/option>/,'Area Improvement must default to individual attribution');
assert.match(html.slice(improveUiStart,improveUiEnd),/<option value="brand">Bagikan ke Brand\/Tim<\/option>/,'Area Improvement must offer Brand/Tim attribution');
for(const [name,fn,type] of [['Audit Area','addAreaFinding','audit_area'],['Perbaikan Area','addAreaImprovement','area_improvement']]){
  const start=html.indexOf('async function '+fn+'()');
  const end=html.indexOf('\n}',start);
  const code=html.slice(start,end<0?html.length:end);
  assert.ok(code.includes('attributionScope'),name+' must read the SPV attribution choice');
  assert.ok(code.includes("type:'"+type+"'"),name+' must use its typed server Ledger event');
  assert.ok(code.includes('attributionScope});'),name+' must send attribution to the server Ledger');
}
const retryAreaStart=html.indexOf('async function retryAreaLedger(kind,id)');
const retryAreaEnd=html.indexOf('function removeAreaImprovement',retryAreaStart);
assert.ok(retryAreaStart>=0&&retryAreaEnd>retryAreaStart,'pending Area Ledger retry must exist');
const retryAreaCode=html.slice(retryAreaStart,retryAreaEnd);
assert.ok(retryAreaCode.includes('eventId:row.id'),'Area retry must reuse the stable event ID to prevent duplicate points');
assert.ok(retryAreaCode.includes("row.attributionScope||'individual'"),'Area retry must preserve the original attribution scope');
assert.ok(retryAreaCode.includes('e.checks=pendingState'),'failed retry must restore pending state for safe recovery');

const operationalHelperStart=html.indexOf('async function commitSpvOperationalMutation(event)');
const operationalHelperEnd=html.indexOf('async function commitSpvLedgerEvent(event)',operationalHelperStart);
assert.ok(operationalHelperStart>=0&&operationalHelperEnd>operationalHelperStart,'client must expose a dedicated server mutation helper');
assert.ok(html.slice(operationalHelperStart,operationalHelperEnd).includes('/api/spv/operations/commit'),'operational writes must be sent to the lease-fenced Worker endpoint');
const saveRulesStart=html.indexOf('async function saveRules() {');
const saveRulesEnd=html.indexOf('\n}',saveRulesStart);
assert.ok(saveRulesStart>=0&&saveRulesEnd>saveRulesStart,'point-rule save handler must exist');
const saveRulesCode=html.slice(saveRulesStart,saveRulesEnd);
assert.ok(saveRulesCode.includes('commitSpvOperationalMutation'),'point-rule changes must pass through the server mutation queue');
assert.ok(!saveRulesCode.includes('saveMeta()'),'point-rule save must not bypass the lease through generic Firebase metadata writes');


const deleteEmployeeStart=html.indexOf('async function deleteEmployee(id) {');
const deleteEmployeeEnd=html.indexOf('\nfunction resetEmployeePassword',deleteEmployeeStart);
assert.ok(deleteEmployeeStart>=0&&deleteEmployeeEnd>deleteEmployeeStart,'employee deletion handler must exist');
const deleteEmployeeCode=html.slice(deleteEmployeeStart,deleteEmployeeEnd);
assert.ok(deleteEmployeeCode.includes("command:'delete_employee'"),'employee roster deletion must use the lease-fenced server command');
assert.ok(!deleteEmployeeCode.includes("firebaseDb.ref(P_EMP + '/' + id).remove()"),'employee roster deletion must not directly remove the Firebase record from the browser');


const decideAppealStart=html.indexOf('async function decideAppeal(id, ok) {');
const decideAppealEnd=html.indexOf('\n/* ---------- signup queue',decideAppealStart);
assert.ok(decideAppealStart>=0&&decideAppealEnd>decideAppealStart,'employee request decision handler must exist');
const decideAppealCode=html.slice(decideAppealStart,decideAppealEnd);
assert.ok(decideAppealCode.includes("command:'decide_employee_request'"),'UID-bound employee request decisions must use the lease-fenced command');
const uidDecisionBranch=decideAppealCode.slice(decideAppealCode.indexOf('if (a.uid)'),decideAppealCode.indexOf('} else {'));
assert.ok(uidDecisionBranch.includes('commitSpvOperationalMutation'),'UID-bound employee request decisions must not use the browser root update path');
assert.ok(!uidDecisionBranch.includes('firebaseDb.ref().update(updates)'),'root RTDB updates may remain only for the legacy non-UID appeal branch');


const approveSignupStart=html.indexOf('async function approveSignup(empId, ok) {');
const approveSignupEnd=html.indexOf('\nasync function approveAllSignups',approveSignupStart);
assert.ok(approveSignupStart>=0&&approveSignupEnd>approveSignupStart,'signup approval handler must exist');
const approveSignupCode=html.slice(approveSignupStart,approveSignupEnd);
assert.ok(approveSignupCode.includes("command:'approve_signup'"),'signup approval must use the typed server mutation');
assert.ok(!approveSignupCode.includes('firebaseDb.ref(P_MEMBERS'),'signup approval must not directly write membership records from the browser');
assert.ok(!approveSignupCode.includes('firebaseDb.ref(P_PENDING'),'signup approval must not directly delete pending registration from the browser');


const quizPendingDisplayStart=html.indexOf('async function submitPopQuiz() {');
const quizPendingDisplayEnd=html.indexOf('\nasync function retryPendingPopQuizLedger',quizPendingDisplayStart);
assert.ok(quizPendingDisplayStart>=0&&quizPendingDisplayEnd>quizPendingDisplayStart,'Pop Quiz submit handler must exist');
const quizPendingDisplayCode=html.slice(quizPendingDisplayStart,quizPendingDisplayEnd);
assert.ok(quizPendingDisplayCode.includes("queueAssessmentHistory(emp,'pop_quiz')"),'Pop Quiz history must use the lease-fenced assessment mutation');
assert.ok(!quizPendingDisplayCode.includes('firebaseDb.ref('),'Pop Quiz submit must not write employee assessment data directly from the browser');

const auditSaveStart=html.indexOf('async function saveIndividualAuditDraft(){');
const auditSaveEnd=html.indexOf('\nasync function retryPendingIndividualAuditLedger',auditSaveStart);
assert.ok(auditSaveStart>=0&&auditSaveEnd>auditSaveStart,'Individual Audit save handler must exist');
const auditSaveCode=html.slice(auditSaveStart,auditSaveEnd);
assert.ok(auditSaveCode.includes("queueAssessmentHistory(e,'individual_audit')"),'Individual Audit history must use the lease-fenced assessment mutation');
assert.ok(!auditSaveCode.includes('firebaseDb.ref('),'Individual Audit save must not write employee assessment data directly from the browser');


const saveLogsStart=html.indexOf('function saveLogs() {');
const saveLogsEnd=html.indexOf('\nasync function queueOperationalLog',saveLogsStart);
assert.ok(saveLogsStart>=0&&saveLogsEnd>saveLogsStart,'daily log persistence helper must exist');
assert.ok(!html.slice(saveLogsStart,saveLogsEnd).includes('firebaseDb.ref('),'daily log cache helper must not write directly to Firebase');
assert.ok(html.includes("command:'append_operational_log'"),'SPV audit log entries must use the lease-fenced mutation route');


const saveMetaStart=html.indexOf('async function saveMeta(broadcast = true) {');
const saveMetaEnd=html.indexOf('\nfunction employeeOperationalPatch',saveMetaStart);
assert.ok(saveMetaStart>=0&&saveMetaEnd>saveMetaStart,'store metadata persistence helper must exist');
const saveMetaCode=html.slice(saveMetaStart,saveMetaEnd);
assert.ok(saveMetaCode.includes("command:'update_store_meta'"),'store closing state must use the lease-fenced metadata mutation');
assert.ok(!saveMetaCode.includes('firebaseDb.ref('),'store metadata helper must not write directly to Firebase');
assert.ok(html.includes('try { await saveMeta(); } catch(error)'), 'store close/open actions must wait for server acceptance');


const appealDecisionStart=html.indexOf('async function decideAppeal(id, ok) {');
const appealDecisionEnd=html.indexOf('\n/* ---------- signup queue',appealDecisionStart);
assert.ok(appealDecisionStart>=0&&appealDecisionEnd>appealDecisionStart,'appeal decision handler must exist');
const appealDecisionCode=html.slice(appealDecisionStart,appealDecisionEnd);
assert.ok(appealDecisionCode.includes("command:'decide_legacy_appeal'"),'legacy appeals must use the lease-fenced decision command');
assert.ok(!appealDecisionCode.includes('firebaseDb.ref('),'appeal decision handler must not write directly to Firebase');



// Daily rollover is owned by the scheduled Worker; browser code only observes meta.
const rolloverStart = html.indexOf('async function maybeRolloverDay() {');
const rolloverEnd = html.indexOf('\n/* ---------- monthly net snapshots ---------- */', rolloverStart);
assert.ok(rolloverStart >= 0 && rolloverEnd > rolloverStart, 'daily rollover observer must exist');
const rolloverCode = html.slice(rolloverStart, rolloverEnd);
assert.ok(rolloverCode.includes('firebaseDb.ref(P_META).get()'), 'browser must read server rollover metadata');
assert.ok(!rolloverCode.includes('.transaction('), 'browser must not acquire or mutate the rollover lock');
assert.ok(!rolloverCode.includes('firebaseDb.ref().update('), 'browser must not write rollover employee or metadata batches');
assert.ok(!rolloverCode.includes('saveEmp('), 'browser rollover observer must not write employee profiles');

// Month close uses the typed global store metadata command, not per-employee legacy writes.
const monthCloseStart = html.indexOf('async function closeMonth() {');
const monthCloseEnd = html.indexOf('\nfunction generateDemoMonthly()', monthCloseStart);
assert.ok(monthCloseStart >= 0 && monthCloseEnd > monthCloseStart, 'month close handler must exist');
const monthCloseCode = html.slice(monthCloseStart, monthCloseEnd);
assert.ok(monthCloseCode.includes("command:'close_month'"), 'month close must use the lease-fenced monthly archive command');
assert.ok(!monthCloseCode.includes('saveMeta()'), 'month close must not bypass the server-owned archive command');
assert.ok(!monthCloseCode.includes('saveEmp('), 'month close must not write employee profiles directly');
assert.ok(!monthCloseCode.includes('upsertDailySnapshot('), 'month close must not pretend local snapshots are server persisted');
assert.ok(html.includes('on(P_MONTHS,'), 'admin UI must subscribe to immutable server monthly archives');
assert.ok(html.includes("source:'server_archive'"), 'monthly ranking must prefer immutable server archive after month close');

// Store closing is server-enforced; it must not fan out stale employee profile writes.
const storeCloseStart = html.indexOf('async function toggleStoreClosing() {');
const storeCloseEnd = html.indexOf('\n/* ---------- refresh ---------- */', storeCloseStart);
assert.ok(storeCloseStart >= 0 && storeCloseEnd > storeCloseStart, 'store close handler must exist');
const storeCloseCode = html.slice(storeCloseStart, storeCloseEnd);
assert.ok(storeCloseCode.includes('await saveMeta()'), 'store close state must use the typed store metadata command');
assert.ok(!storeCloseCode.includes('saveEmp('), 'store close must not write employee profiles directly');
assert.ok(!storeCloseCode.includes('upsertDailySnapshot('), 'store close must not pretend local snapshots are server persisted');

// Manual point corrections are additive Ledger events, never employee profile writes.
const correctionStart = html.indexOf('async function applyPointCorrection() {');
const correctionEnd = html.indexOf('\nfunction openPointHistory()', correctionStart);
assert.ok(correctionStart >= 0 && correctionEnd > correctionStart, 'point correction handler must exist');
const correctionCode = html.slice(correctionStart, correctionEnd);
assert.ok(correctionCode.includes("type: 'point_adjustment'"), 'manual correction must use the server Ledger');
assert.ok(correctionCode.includes('delta, scoreDate: todayKey(), reason'), 'manual correction must carry an additive delta, WIB date, and reason');
assert.ok(correctionCode.includes('await commitSpvLedgerEvent('), 'manual correction must await lease-fenced Ledger acceptance');
assert.ok(!correctionCode.includes('saveEmp('), 'manual correction must not write employee profile state directly');
assert.ok(!correctionCode.includes('manualAdj ='), 'manual correction must not mutate legacy manual adjustment field');
assert.ok(correctionCode.includes("if (!reason)"), 'manual correction must require a reason');

console.log('SPV client ledger integration checks passed.');
