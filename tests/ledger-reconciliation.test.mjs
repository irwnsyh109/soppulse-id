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
          '2026-12-12': {date:'2026-12-12',netScore:-5,countedDay:true,schemaVersion:2,source:'daily_ledger_v3'},
          '2026-12-11': {date:'2026-12-11',netScore:7,countedDay:true,schemaVersion:2,source:'qr_attendance_v2'}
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
assert.equal(employee.dailySnapshots.length,1,'only current daily_ledger_v3 snapshots must be included in reconciliation');
assert.equal(employee.dailySnapshots[0].netScore,-5);
assert.ok(!employee.dailySnapshots.some(snapshot=>snapshot.date==='2026-12-11'),'retired QR attendance snapshots must be excluded from reconciliation');
assert.equal(employee.dailySnapshots[0].ledgerKnownDelta,-10);
assert.equal(employee.dailySnapshots[0].unexplainedVsKnownLedger,5);
assert.deepEqual(employee.legacyAverageArchiveMonths,['2026-11']);
assert.ok(report.warnings.some(x=>x.message.includes('Do not add Ledger delta')));
const archiveOnly=analyze({employees:{EMP002:{}}});
assert.equal(archiveOnly.summary.ledgerProjectionIncluded,false);
assert.ok(archiveOnly.warnings.some(x=>x.message.includes('ledgerProjection is absent')));
const resetBoundaryReport=analyze({soppulse_v11:{
  employees:{EMP003:{id:'EMP003',ledgerBalance:4,ledgerVersion:4}},
  ledgerProjection:{EMP003:{events:{
    'PRE_RESET_EVENT_0001':{eventId:'PRE_RESET_EVENT_0001',employeeId:'EMP003',type:'point_adjustment',scoreDate:'2026-12-13',delta:12,balanceAfter:12,dailyBalanceAfter:12,ledgerVersion:1},
    'PRE_RESET_EVENT_0002':{eventId:'PRE_RESET_EVENT_0002',employeeId:'EMP003',type:'point_adjustment',scoreDate:'2026-12-13',delta:-2,balanceAfter:10,dailyBalanceAfter:10,ledgerVersion:2},
    'EMPLOYEE_RESET_0001':{eventId:'EMPLOYEE_RESET_0001',employeeId:'EMP003',type:'employee_ledger_reset',scoreDate:'2026-12-13',delta:0,balanceAfter:0,dailyBalanceAfter:0,ledgerVersion:3},
    'POST_RESET_EVENT_01':{eventId:'POST_RESET_EVENT_01',employeeId:'EMP003',type:'point_adjustment',scoreDate:'2026-12-13',delta:4,balanceAfter:4,dailyBalanceAfter:4,ledgerVersion:4}
  }}}
}});
const resetEmployee=resetBoundaryReport.employees[0];
assert.equal(resetEmployee.ledger.projectedMaxVersion,4);
assert.equal(resetEmployee.ledger.employeeLedgerBalance,4);
assert.equal(resetEmployee.ledger.latestProjectedBalance,4);
assert.ok(!resetEmployee.warnings.some(x=>x.includes('does not reconcile')),
  'reconciliation must recognize an explicit employee reset as a new zero-balance Ledger epoch');

const teamFixture=analyze({soppulse_v11:{
  employees:{
    EMP004:{ledgerVersion:0,ledgerBalance:0},
    EMP005:{ledgerVersion:0,ledgerBalance:0}
  },
  ledgerProjection:{
    EMP004:{events:{
      'TEAM_EVENT_A_000001':{eventId:'TEAM_EVENT_A_000001',employeeId:'EMP004',type:'audit_area',attributionScope:'brand',teamId:'team-fashion',division:'Retail',brand:'Fashion',scoreDate:'2026-12-01',delta:-3,teamLedgerVersion:1,teamBalanceAfter:-3,teamDailyBalanceAfter:-3,createdAt:1796080000000}
    }},
    EMP005:{events:{
      'TEAM_EVENT_B_000001':{eventId:'TEAM_EVENT_B_000001',employeeId:'EMP005',type:'area_improvement',attributionScope:'brand',teamId:'team-fashion',division:'Retail',brand:'Fashion',scoreDate:'2026-12-02',delta:8,teamLedgerVersion:2,teamBalanceAfter:5,teamDailyBalanceAfter:8,createdAt:1796166400000}
    }}
  },
  teamLedgerProjection:{
    'team-fashion':{teamId:'team-fashion',ledgerVersion:2,ledgerBalance:5,dailyBalances:{'2026-12-01':-3,'2026-12-02':8},monthlyBalances:{'2026-12':5}}
  }
}});
assert.equal(teamFixture.summary.teamProjections,1);
assert.equal(teamFixture.summary.teamLedgerEvents,2);
assert.equal(teamFixture.teams[0].latestProjectedBalance,5);
assert.deepEqual(teamFixture.teams[0].warnings,[]);
const driftedTeam=analyze({soppulse_v11:{
  employees:{EMP006:{}},
  ledgerProjection:{EMP006:{events:{
    'TEAM_EVENT_C_000001':{eventId:'TEAM_EVENT_C_000001',employeeId:'EMP006',type:'area_improvement',attributionScope:'brand',teamId:'team-shoes',division:'Retail',brand:'Shoes',scoreDate:'2026-12-03',delta:6,teamLedgerVersion:1,teamBalanceAfter:6,teamDailyBalanceAfter:6}
  }}},
  teamLedgerProjection:{'team-shoes':{teamId:'team-shoes',ledgerVersion:1,ledgerBalance:6,dailyBalances:{'2026-12-03':6},monthlyBalances:{'2026-12':99}}}
}});
assert.ok(driftedTeam.teams[0].warnings.some(x=>x.includes('Team monthly rollup does not reconcile')));
assert.ok(driftedTeam.warnings.some(x=>x.message.includes('Team monthly rollup does not reconcile')));

console.log('Ledger reconciliation tests passed');
