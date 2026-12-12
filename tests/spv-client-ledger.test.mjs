import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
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
assert.ok(html.includes("firebaseDb.ref(P_EMP + '/' + emp.id).update(patch)"),
  'normal employee saves must merge operational fields without replacing Ledger projections');
assert.ok(html.includes("firebaseDb.ref(P_EMP+'/'+emp.id).update(patch)"),
  'Pop Quiz employee writes must preserve server-owned Ledger projections');
assert.ok(html.includes("firebaseDb.ref(P_EMP+'/'+e.id).update(patch)"),
  'Individual Audit employee writes must preserve server-owned Ledger projections');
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

console.log('SPV client ledger integration checks passed.');
