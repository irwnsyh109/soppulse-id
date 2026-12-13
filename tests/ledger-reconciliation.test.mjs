import assert from 'node:assert/strict';
import { analyze } from '../scripts/ledger-reconciliation.mjs';

const fixture = {
  soppulse_v11: {
    meta: {},
    employees: {
      EMP001: {
        name: 'Test Employee', scoreDate: '2026-12-12',
        finalScore: -5, liveScore: -5, closingScore: -5, ledgerBalance:-10, ledgerVersion:2,
        pointlog: {
          QUIZ_EVENT_00000001: {id:'QUIZ_EVENT_00000001',delta:-5,category:'Pop-Quiz',ts:1797037200000},
          LEGACY_TX_00000002: {id:'LEGACY_TX_00000002',delta:3,category:'Penyesuaian',ts:1797037200000}
        },
        checks: {
          quizSessions: [{id:'QUIZ_EVENT_00000001',ledgerStatus:'pending'}],
          individualAuditHistory: [{id:'AUDIT_EVENT_0000001',ledgerStatus:'pending'}]
        },
        dailySnapshots: {
          '2026-12-12': {date:'2026-12-12',netScore:-5,countedDay:true,schemaVersion:2,source:'qr_attendance_v2'}
        }
      }
    },
    ledgerProjection: {
      EMP001: {events: {
        QUIZ_EVENT_00000001: {eventId:'QUIZ_EVENT_00000001',employeeId:'EMP001',type:'pop_quiz_session',scoreDate:'2026-12-12',delta:-5,createdAt:1797037200000,balanceAfter:-5,dailyBalanceAfter:-5,ledgerVersion:1},
        AUDIT_EVENT_0000001: {eventId:'AUDIT_EVENT_0000001',employeeId:'EMP001',type:'individual_audit_session',scoreDate:'2026-12-12',delta:-5,createdAt:1797037300000,balanceAfter:-10,dailyBalanceAfter:-10,ledgerVersion:2}
      }}
    },
    monthlyArchives: {'2026-11': {EMP001:{avg:-2,days:4}}}
  }
};

const report=analyze(fixture);
assert.equal(report.mode,'READ_ONLY');
assert.equal(report.summary.employees,1);
assert.equal(report.summary.ledgerProjectionIncluded,true);
assert.equal(report.summary.ledgerEvents,2);
assert.equal(report.summary.ledgerDelta,-10);
assert.equal(report.summary.pointlogEntries,2);
assert.equal(report.summary.matchedLedgerPointlogIds,1);
assert.equal(report.summary.pendingQuiz,1);
assert.equal(report.summary.pendingIndividualAudit,1);
const employee=report.employees[0];
assert.equal(employee.ledger.deltaByWibDate['2026-12-12'],-10);
assert.equal(employee.ledger.projectedMaxVersion,2);
assert.equal(employee.ledger.employeeLedgerVersion,2);
assert.equal(employee.ledger.employeeLedgerBalance,-10);
assert.equal(employee.ledger.latestProjectedBalance,-10);
assert.ok(!employee.warnings.some(x=>x.includes('does not reconcile')));
assert.equal(employee.dailySnapshots[0].netScore,-5);
assert.equal(employee.dailySnapshots[0].ledgerKnownDelta,-10);
assert.equal(employee.dailySnapshots[0].unexplainedVsKnownLedger,5);
assert.deepEqual(employee.legacyAverageArchiveMonths,['2026-11']);
assert.ok(report.warnings.some(x=>x.message.includes('Do not add Ledger delta')));
const archiveOnly=analyze({employees:{EMP002:{}}});
assert.equal(archiveOnly.summary.ledgerProjectionIncluded,false);
assert.ok(archiveOnly.warnings.some(x=>x.message.includes('ledgerProjection is absent')));
console.log('Ledger reconciliation tests passed');
