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
console.log('SPV client ledger integration checks passed.');
