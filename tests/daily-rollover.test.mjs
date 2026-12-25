import assert from 'node:assert/strict';
import { wibDateKey, calculateNetScore, buildRolloverEmployee, buildRolloverEmployees } from '../workers/daily-rollover.mjs';
import { readFileSync } from 'node:fs';
const workerSource = readFileSync(new URL('../workers/daily-rollover.mjs', import.meta.url), 'utf8');

assert.equal(wibDateKey(Date.UTC(2026,11,10,16,59,59)), '2026-12-10',
  'one second before midnight WIB must remain on the prior date');
assert.equal(wibDateKey(Date.UTC(2026,11,10,17,0,0)), '2026-12-11',
  '17:00 UTC must be midnight WIB on the next date');

const employee = {
  ledgerScoreDate:'2026-12-10',
  ledgerDailyScore:-8,
  manualAdj:2,
  checks:{
    individualAudit:{grooming:-5},
    areaFindings:[{severity:'berat'}],
    areaImprovements:[{note:'legacy reward'}],
    quizPassCount:2,
    quizFailCount:1
  }
};
assert.equal(calculateNetScore(employee,'2026-12-10'),-8,
  'rollover snapshot must use the committed server Ledger daily balance only');
assert.equal(calculateNetScore(employee,'2026-12-11'),0,
  'a prior date Ledger projection must never leak into the next WIB day');
assert.equal(calculateNetScore({...employee,ledgerDailyScore:'invalid'},'2026-12-10'),0,
  'invalid projected values must fail closed');
assert.equal(calculateNetScore({...employee,ledgerScoreDate:''},'2026-12-10'),0,
  'missing Ledger date must produce a zero snapshot');

assert(workerSource.includes("String(emp.ledgerScoreDate || '') === priorDate"), 'previous-day snapshot must use the employee Ledger score date');
assert(workerSource.includes('calculateNetScore(emp,priorDate)'), 'rollover must snapshot the Ledger value for the exact WIB date');
assert(workerSource.includes('emp.scoreDate=today'), 'rollover must stamp the new WIB score date');
assert(workerSource.includes("source:'daily_ledger_v3'"), 'server snapshots must be tagged as daily Ledger v3');
assert(!workerSource.includes('soppulse_attendance_v11') && !workerSource.includes('attendanceRead'), 'daily rollover must not read or depend on attendance data');
assert(workerSource.includes('schemaVersion:2'), 'server rollover must not create legacy-version snapshots');
assert(!workerSource.includes('function pointRules') && !workerSource.includes('function normalizeChecks'),
  'rollover must not retain the legacy client assessment scoring calculator');


const sourceForRollover = {
  scoreDate:'2026-12-10',ledgerScoreDate:'2026-12-10',ledgerDailyScore:12,
  ledgerBalance:30,ledgerVersion:4,checks:{quizPassCount:99,areaFindings:[{severity:'berat'}]}
};
const rolled = buildRolloverEmployee(sourceForRollover,'EMP1','2026-12-10','2026-12-11',1234);
assert.equal(rolled.dailySnapshots['2026-12-10'].netScore,12,
  'rollover must snapshot the Ledger daily balance');
assert.equal(rolled.ledgerBalance,30,'rollover must preserve lifetime Ledger balance');
assert.equal(rolled.ledgerVersion,4,'rollover must preserve Ledger sequence');
assert.equal(rolled.finalScore,0,'new-day compatibility score must reset to zero');
const retried = buildRolloverEmployee({...rolled,ledgerDailyScore:18,ledgerScoreDate:'2026-12-10'},
  'EMP1','2026-12-10','2026-12-11',5678);
assert.equal(retried.dailySnapshots['2026-12-10'].netScore,12,
  'partial rollover retry must not replace an already-created prior-day snapshot');
assert(workerSource.includes('getJson(base,EMP_PATH,token,true)'),
  'rollover must read the employee collection with one ETag snapshot');
assert(workerSource.includes('putJson(base,EMP_PATH,token,batch.employees,employeesRead.etag'),
  'the whole employee collection must use one conditional PUT to stay under Free subrequest limits');
assert(!workerSource.includes('getJson(base,EMP_PATH+\'/\'+id,token,true)'),
  'rollover must not issue one Firebase read per employee');
assert(workerSource.includes('if (!alreadyRolled)'),
  'rollover must document and preserve partial-run retry safety');

const roster = Object.fromEntries(Array.from({length:300},(_,i)=>['EMP'+String(i+1).padStart(3,'0'),{
  ledgerScoreDate:'2026-12-10',ledgerDailyScore:i-150,ledgerBalance:i,ledgerVersion:i+1
}]));
const rosterBatch = buildRolloverEmployees(roster,'2026-12-10','2026-12-11',4321);
assert.equal(rosterBatch.processed,300,'a 300-employee roster must be transformed in one in-memory batch');
assert.equal(Object.keys(rosterBatch.employees).length,300,'batch rollover must preserve every employee record');
assert.equal(rosterBatch.employees.EMP001.dailySnapshots['2026-12-10'].netScore,-150,
  'batch rollover must snapshot each employee Ledger daily score');
assert.equal(rosterBatch.employees.EMP300.ledgerBalance,299,
  'batch rollover must preserve every lifetime Ledger balance');

console.log('WIB clock and Ledger-based daily rollover tests passed.');
